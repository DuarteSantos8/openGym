// Package wrapped is "Your year in openGym" on the server (api/wrapped.js): the one December web
// push for people who use openGym in a browser against this server.
//
// THE RULE. On Dec 1, from 18:00 to the end of the day on the server's clock, every user who
//   - has a push subscription (sendPush has somewhere to send it),
//   - has not switched it off (S.wrappedNotify !== false, Settings → Notifications),
//   - has the Motivation module on (S.modules.motivation !== false, Settings → Modules),
//   - logged at least one workout that year,
//   - and has no phone that planned its own for that year,
//
// gets one push, once: `user.wrappedPush` in db.json holds the year it went out for. A server down
// all evening sends none that year; the in-app card on Home is there either way.
//
// The words come from copy.json, lifted from api/wrapped-copy.js by gen.mjs (`go generate
// ./wrapped`) and embedded.
package wrapped

import (
	_ "embed"
	"math"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"app/core"
)

//go:generate node gen.mjs

// WrappedHour is the hour of Dec 1 the push starts at (local server time).
const WrappedHour = 18

// maxYears is the years kept per user in the summary: the newest few are all the push asks about.
const maxYears = 3

var (
	isoRe  = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)
	langRe = regexp.MustCompile(`^[A-Za-z-]{2,10}$`)
)

type copyEntry struct {
	Title string `json:"title"`
	Body  string `json:"body"`
}

//go:embed copy.json
var raw []byte

var copyByLang map[string]copyEntry

func init() {
	if err := core.Unmarshal(raw, &copyByLang); err != nil {
		panic("wrapped: bad copy.json: " + err.Error())
	}
}

// WrappedPushYear is the year the push is due for at `now` (server local time), or 0 outside
// Dec 1 18:00–23:59.
func WrappedPushYear(now time.Time) int {
	if now.Month() == time.December && now.Day() == 1 && now.Hour() >= WrappedHour {
		return now.Year()
	}
	return 0
}

// intVal is v when it is an integral JSON number (Number.isInteger), else (0, false).
func intVal(v any) (int, bool) {
	f, ok := v.(float64)
	if !ok || math.IsNaN(f) || math.IsInf(f, 0) || f != math.Trunc(f) {
		return 0, false
	}
	return int(f), true
}

// WrappedSummary is the few facts about a state the push needs, small whatever the state holds.
// Values are decoded-JSON shaped (core.Arr of float64) so the summary survives a marshal and back.
func WrappedSummary(S core.Obj) core.Obj {
	years := core.Arr{}
	seen := map[int]bool{}
	list := core.List(S, "workouts")
	for i := len(list) - 1; i >= 0; i-- {
		w, ok := list[i].(core.Obj)
		if !ok {
			continue
		}
		d := core.Str(w, "d")
		if !isoRe.MatchString(d) {
			continue
		}
		y, err := strconv.Atoi(d[:4])
		if err != nil || seen[y] {
			continue
		}
		seen[y] = true
		years = append(years, float64(y))
	}
	sort.Slice(years, func(i, j int) bool { return years[i].(float64) > years[j].(float64) })
	if len(years) > maxYears {
		years = years[:maxYears]
	}

	var phone any
	if w, ok := S["wrapped"].(core.Obj); ok {
		if n, ok := intVal(w["phone"]); ok {
			phone = float64(n)
		}
	}

	lang := "en"
	if s, ok := S["lang"].(string); ok && langRe.MatchString(s) {
		lang = s
	}

	// Settings → Modules: with Motivation off, the year in review is not news to push.
	notify := true
	if b, ok := S["wrappedNotify"].(bool); ok && !b {
		notify = false
	}
	if m, ok := S["modules"].(core.Obj); ok {
		if b, ok := m["motivation"].(bool); ok && !b {
			notify = false
		}
	}

	return core.Obj{"notify": notify, "phone": phone, "lang": lang, "years": years}
}

// WrappedPushOwed is whether `user` is owed the push for `year`, given their state's summary.
func WrappedPushOwed(user, sum core.Obj, year int) bool {
	if year == 0 || user == nil || core.Truthy(user["disabled"]) || sum == nil {
		return false
	}
	if y, ok := intVal(user["wrappedPush"]); ok && y == year {
		return false
	}
	if !core.Truthy(sum["notify"]) {
		return false
	}
	if p, ok := intVal(sum["phone"]); ok && p == year {
		return false
	}
	for _, v := range core.List(sum, "years") {
		if y, ok := intVal(v); ok && y == year {
			return true
		}
	}
	return false
}

// copyFor is WRAPPED_COPY[lang] || WRAPPED_COPY.en; de-CH is de (or en) with ß written ss.
func copyFor(lang string) copyEntry {
	if lang == "de-CH" {
		c := copyByLang["de"]
		if c.Title == "" && c.Body == "" {
			c = copyByLang["en"]
		}
		c.Title = strings.ReplaceAll(c.Title, "ß", "ss")
		c.Body = strings.ReplaceAll(c.Body, "ß", "ss")
		return c
	}
	if c, ok := copyByLang[lang]; ok {
		return c
	}
	return copyByLang["en"]
}

// WrappedPush is the push itself: a fixed title and body with the year in, nothing from the
// profile.
func WrappedPush(lang string, year int) core.Obj {
	c := copyFor(lang)
	return core.Obj{
		"title": strings.Replace(c.Title, "{0}", strconv.Itoa(year), 1),
		"body":  c.Body,
		"tag":   "wrapped",
	}
}
