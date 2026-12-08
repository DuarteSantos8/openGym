// Package nutrition ports api/sources/nutrition.js (docs/TRAINERS.md, "Nutrition"): where a
// trainer's "nutrition" category gets its numbers from. An interface with one built-in source that
// knows nothing, so the category is wired through consent, permissions and the dashboard today,
// and openNutrition (or Apple Health, Health Connect) can plug in later without touching any of
// that.
//
//	source.Status(memberId)                     -> "not-linked" | "ok" | "error"
//	source.GetSummary(memberId, from, to)       -> nil | {
//	  source: "opennutrition", days: [{ date, kcal, protein, carbs, fat, fibre?, target?: { kcal, protein }, logged }],
//	  checkin?: { trend, expenditure, note } }
//
// The member's token for the outside app never reaches a trainer: the server asks on the member's
// behalf, only when a trainer with nutrition at "See" opens the member, and caches the answer.
// openNutrition already speaks scoped tokens (summary:read, coach:read); this side asks for
// summary:read and nothing else.
package nutrition

import (
	"context"
	"io"
	"math"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"app/core"
)

// Source is a nutrition source. `from` and `to` are "YYYY-MM-DD"; "" means unset.
type Source interface {
	ID() string
	Status(memberID string) string
	GetSummary(memberID, from, to string) core.Obj
}

type nullSource struct{}

// NullSource is nullSource: nobody is linked, every summary is empty.
var NullSource Source = nullSource{}

func (nullSource) ID() string                                 { return "none" }
func (nullSource) Status(string) string                       { return "not-linked" }
func (nullSource) GetSummary(string, string, string) core.Obj { return nil }

const dayMs = 86400000

var dateRe = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)

func iso(t int64) string { return time.UnixMilli(t).UTC().Format("2006-01-02") }

// number is JavaScript's unary +: a number as is, a numeric string parsed, "" and nil 0,
// anything unreadable NaN.
func number(v any) float64 {
	switch x := v.(type) {
	case nil:
		return 0
	case float64:
		return x
	case string:
		n, err := strconv.ParseFloat(strings.TrimSpace(x), 64)
		if err != nil {
			if strings.TrimSpace(x) == "" {
				return 0
			}
			return math.NaN()
		}
		return n
	case bool:
		if x {
			return 1
		}
		return 0
	}
	return math.NaN()
}

// num is num(v): a missing value stays missing (+null is 0, which read an unlogged macro as zero).
func num(v any) any {
	if v == nil {
		return nil
	}
	if s, ok := v.(string); ok && s == "" {
		return nil
	}
	n := number(v)
	if math.IsNaN(n) || math.IsInf(n, 0) {
		return nil
	}
	return math.Round(n*10) / 10
}

// first is `a ?? b`: the first value that is not null or undefined.
func first(d core.Obj, a, b string) any {
	if v, ok := d[a]; ok && v != nil {
		return v
	}
	return d[b]
}

// CleanDay is cleanDay(d): one day of whatever an outside app answered, in the shape above
// (unknown fields dropped). openNutrition's own contract (opennutrition.summary.v1) names them
// energy / carbohydrate / targets.energy; both spellings are read, so a linked member's days are
// not all nulls.
func CleanDay(d core.Obj) core.Obj {
	if d == nil || !dateRe.MatchString(core.Str(d, "date")) {
		return nil
	}
	var src core.Obj
	if t := core.Sub(d, "target"); t != nil {
		src = t
	} else if t := core.Sub(d, "targets"); t != nil {
		src = t
	}
	out := core.Obj{
		"date":    d["date"],
		"kcal":    num(first(d, "kcal", "energy")),
		"protein": num(d["protein"]),
		"carbs":   num(first(d, "carbs", "carbohydrate")),
		"fat":     num(d["fat"]),
	}
	if src != nil {
		out["target"] = core.Obj{"kcal": num(first(src, "kcal", "energy")), "protein": num(src["protein"])}
	}
	out["logged"] = true
	if v, ok := d["logged"]; ok && v == false {
		out["logged"] = false
	}
	if v, ok := d["fibre"]; ok && v != nil {
		out["fibre"] = num(v)
	}
	if pm, ok := d["proteinMeals"].(float64); ok && pm == math.Trunc(pm) && pm >= 0 && pm <= 12 {
		out["proteinMeals"] = pm
	}
	return out
}

// Options is openNutritionSource({ url, tokenFor, fetch, cacheMs, now }): `url` is the instance
// (NUTRITION_URL), `tokenFor(memberId)` the member's sealed summary:read token or "" (not linked),
// and answers are cached `cacheMs`.
type Options struct {
	URL      string
	TokenFor func(memberID string) string
	HTTP     *http.Client
	CacheMs  int64
	Now      func() int64
}

// OpenNutrition is the openNutrition source, for when it is public.
type OpenNutrition struct {
	base   string
	opts   Options
	cache  map[string]cacheEntry
	errors map[string]int64
}

type cacheEntry struct {
	at int64
	v  core.Obj
}

// NewOpenNutrition builds the source with the options' defaults filled in.
func NewOpenNutrition(o Options) *OpenNutrition {
	if o.TokenFor == nil {
		o.TokenFor = func(string) string { return "" }
	}
	if o.HTTP == nil {
		o.HTTP = http.DefaultClient
	}
	if o.CacheMs == 0 {
		o.CacheMs = 15 * 60000
	}
	if o.Now == nil {
		o.Now = func() int64 { return int64(core.NowMs()) }
	}
	return &OpenNutrition{
		base:   strings.TrimRight(o.URL, "/"),
		opts:   o,
		cache:  map[string]cacheEntry{},
		errors: map[string]int64{},
	}
}

func (s *OpenNutrition) ID() string { return "opennutrition" }

func (s *OpenNutrition) Status(memberID string) string {
	if s.base == "" || s.opts.TokenFor(memberID) == "" {
		return "not-linked"
	}
	if at, ok := s.errors[memberID]; ok && at > s.opts.Now()-s.opts.CacheMs {
		return "error"
	}
	return "ok"
}

// GetSummary is getSummary(memberId, { from, to }): the member's days, cached, or nil. A failed
// ask is nil too, remembered in Status as "error" for a while.
func (s *OpenNutrition) GetSummary(memberID, from, to string) core.Obj {
	token := ""
	if s.base != "" {
		token = s.opts.TokenFor(memberID)
	}
	if token == "" {
		return nil
	}
	now := s.opts.Now()
	f, t2 := from, to
	if f == "" {
		f = iso(now - 13*dayMs)
	}
	if t2 == "" {
		t2 = iso(now)
	}
	key := memberID + "|" + f + "|" + t2
	if hit, ok := s.cache[key]; ok && hit.at > now-s.opts.CacheMs {
		return hit.v
	}
	body, err := s.fetch(token, f, t2)
	if err != nil {
		s.errors[memberID] = s.opts.Now()
		return nil
	}
	var days core.Arr
	if a, ok := body["days"].(core.Arr); ok {
		for _, d := range a {
			o, ok := d.(core.Obj)
			if !ok {
				continue
			}
			if c := CleanDay(o); c != nil {
				days = append(days, c)
			}
			if len(days) == 62 {
				break
			}
		}
	}
	v := core.Obj{"source": "opennutrition", "days": days}
	if days == nil {
		v["days"] = core.Arr{}
	}
	if c := core.Sub(body, "checkin"); c != nil {
		v["checkin"] = core.Obj{
			"trend":       num(c["trend"]),
			"expenditure": num(c["expenditure"]),
			"note":        cut(core.Str(c, "note"), 300),
		}
	}
	s.cache[key] = cacheEntry{at: s.opts.Now(), v: v}
	delete(s.errors, memberID)
	return v
}

// fetch asks the instance for the window, with the member's token and nothing else.
func (s *OpenNutrition) fetch(token, from, to string) (core.Obj, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, s.base+"/api/v1/integration/summary?from="+from+"&to="+to, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Accept", "application/json")
	res, err := s.opts.HTTP.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode < 200 || res.StatusCode > 299 {
		return nil, &httpError{status: res.StatusCode}
	}
	raw, err := io.ReadAll(res.Body)
	if err != nil {
		return nil, err
	}
	var v any
	if err := core.Unmarshal(raw, &v); err != nil {
		return nil, err
	}
	body, _ := v.(core.Obj)
	return body, nil
}

type httpError struct{ status int }

func (e *httpError) Error() string { return "status " + strconv.Itoa(e.status) }

// cut is String.slice(0, n) in runes. shortcut: counts runes, not UTF-16 units; only a note, which
// is our own text, goes through it.
func cut(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n])
}

// SourceFrom is nutritionSourceFrom(env, deps): the source this server uses (NUTRITION_SOURCE).
// Without one, or an unknown one, NullSource.
func SourceFrom(env func(string) string, deps Options) Source {
	if env == nil {
		env = core.Env
	}
	if env("NUTRITION_SOURCE") == "opennutrition" && env("NUTRITION_URL") != "" {
		if deps.URL == "" {
			deps.URL = env("NUTRITION_URL")
		}
		return NewOpenNutrition(deps)
	}
	return NullSource
}
