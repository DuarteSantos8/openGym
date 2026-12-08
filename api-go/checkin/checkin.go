// Package checkin is the check-in reminder's web push (api/checkin-reminder.js): which days owe
// one, read from the profile the way the phone reads it, and the words for the push.
//
// The rule is a hand copy of the frontend's dueKeys and dueKind, since the api image has no
// frontend; change both together. The words come from copy.json, lifted from api/checkin-copy.js
// by gen.mjs (`go generate ./checkin`) and embedded.
package checkin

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

const (
	DefaultTime  = "07:30"
	EveryMax     = 90
	OverdueEvery = 3
)

const bpKey = "pair:bp"

var (
	isoRe  = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)
	timeRe = regexp.MustCompile(`^([01]\d|2[0-3]):[0-5]\d$`)
)

var photoMimes = map[string]bool{"image/jpeg": true, "image/png": true, "image/webp": true}

//go:embed copy.json
var raw []byte

var copyByLang map[string]map[string]string

func init() {
	if err := core.Unmarshal(raw, &copyByLang); err != nil {
		panic("checkin: bad copy.json: " + err.Error())
	}
}

// dayNum is Math.round(Date.parse(iso+"T12:00:00Z")/86400000): calendar arithmetic at UTC noon.
func dayNum(iso string) float64 {
	t, err := time.Parse("2006-01-02", iso)
	if err != nil {
		return 0 // NaN in the JS: every comparison against it is false
	}
	t = t.Add(12 * time.Hour)
	return math.Round(float64(t.UnixMilli()) / 86400000)
}

// jsNum is Number(v) when it is finite, else (0, false). Returned for `num` and `Number(every)`;
// decoded JSON gives numbers and strings.
func jsNum(v any) (float64, bool) {
	switch x := v.(type) {
	case float64:
		if math.IsNaN(x) || math.IsInf(x, 0) {
			return 0, false
		}
		return x, true
	case string:
		// Number(" ") is 0 in JavaScript; only a string with no number at all is NaN.
		if strings.TrimSpace(x) == "" {
			return 0, true
		}
		f, err := strconv.ParseFloat(strings.TrimSpace(x), 64)
		if err != nil || math.IsNaN(f) || math.IsInf(f, 0) {
			return 0, false
		}
		return f, true
	case bool:
		if x {
			return 1, true
		}
		return 0, true
	}
	return 0, false
}

// num is checkin-reminder.js `num`: null for null, empty and anything not finite.
func num(v any) (float64, bool) {
	if s, ok := v.(string); ok && s == "" {
		return 0, false
	}
	if v == nil {
		return 0, false
	}
	return jsNum(v)
}

// ReminderOf is the settings with defaults: { on, time, tz?, items }.
func ReminderOf(S core.Obj) core.Obj {
	r := core.Obj{}
	if m, ok := S["checkinReminder"].(core.Obj); ok {
		r = m
	}
	items := core.Obj{}
	var src core.Obj
	if m, ok := r["items"].(core.Obj); ok {
		src = m
	}
	for k, v := range src {
		every := math.NaN() // Number(undefined)
		if item, ok := v.(core.Obj); ok {
			if n, ok := jsNum(item["every"]); ok {
				every = n
			}
		}
		every = math.Round(every)
		if k == "" || !(every >= 1) {
			continue
		}
		out := core.Obj{"every": math.Min(EveryMax, every)}
		if item, ok := v.(core.Obj); ok {
			if since, ok := item["since"].(string); ok && isoRe.MatchString(since) {
				out["since"] = since
			}
		}
		items[k] = out
	}
	res := core.Obj{"on": r["on"] == true, "time": DefaultTime, "items": items}
	if t, ok := r["time"].(string); ok && timeRe.MatchString(t) {
		res["time"] = t
	}
	if tz, ok := r["tz"].(string); ok && tz != "" {
		res["tz"] = tz
	}
	return res
}

// isPhoto is any picture the profile keeps on a workout or filed under a day; a video is not one.
func isPhoto(m any) bool {
	o, ok := m.(core.Obj)
	if !ok || core.Str(o, "kind") != "image" {
		return false
	}
	if _, ok := o["hash"].(string); !ok {
		return false
	}
	return photoMimes[core.Str(o, "mime")]
}

// LastLogged is the newest date `key` was logged on, at or before iso; "" when never. An empty iso
// is the JS default '9999-12-31' (Go has no optional arguments).
func LastLogged(S core.Obj, key, iso string) string {
	if iso == "" {
		iso = "9999-12-31"
	}

	last := ""
	see := func(d any) {
		s, ok := d.(string)
		if !ok || !isoRe.MatchString(s) {
			return
		}
		if s <= iso && (last == "" || s > last) {
			last = s
		}
	}
	switch key {
	case "weight":
		for _, v := range core.List(S, "bodyweight") {
			if b, ok := v.(core.Obj); ok {
				if w, ok := jsNum(b["w"]); ok && w > 0 {
					see(b["d"])
				}
			}
		}
	case "photos":
		if dp, ok := S["dayPhotos"].(core.Obj); ok {
			for _, v := range dp {
				if p, ok := v.(core.Obj); ok && isPhoto(p["m"]) {
					see(p["d"])
				}
			}
		}
		for _, v := range core.List(S, "workouts") {
			w, ok := v.(core.Obj)
			if !ok {
				continue
			}
			media, ok := w["media"].(core.Arr)
			if !ok {
				continue
			}
			for _, m := range media {
				if isPhoto(m) {
					see(w["d"])
					break
				}
			}
		}
	default:
		k := key
		if k == bpKey {
			k = "bpSys"
		}
		otherID, isOther := strings.CutPrefix(k, "other:")
		for _, v := range core.List(S, "measurements") {
			e, ok := v.(core.Obj)
			if !ok {
				continue
			}
			var val float64
			var has bool
			if isOther {
				for _, o := range core.List(e, "other") {
					if ob, ok := o.(core.Obj); ok && core.Str(ob, "id") == otherID {
						val, has = num(ob["value"])
						break
					}
				}
			} else {
				val, has = num(e[k])
			}
			if has && ((isOther && val >= 0) || (!isOther && val > 0)) {
				see(e["d"])
			}
		}
	}
	return last
}

// ItemDue is true once the item's days have passed, then every few days while undone.
func ItemDue(item core.Obj, last, iso string) bool {
	since := core.Str(item, "since")
	anchor := ""
	if last != "" && (since == "" || last > since) {
		anchor = last
	} else {
		anchor = since
	}
	if anchor == "" {
		return true
	}
	every, ok := jsNum(item["every"])
	if !ok {
		every = math.NaN()
	}
	days := dayNum(iso) - dayNum(anchor)
	if days < every {
		return false
	}
	return math.Mod(days-every, math.Min(every, OverdueEvery)) == 0
}

// DueKeys is the keys due on iso, sorted (the JS keeps the profile's insertion order).
func DueKeys(S core.Obj, iso string) []string {
	r := ReminderOf(S)
	if !core.Bool(r, "on") {
		return []string{}
	}
	keys := []string{}
	items, _ := r["items"].(core.Obj)
	for k, v := range items {
		item, _ := v.(core.Obj)
		if ItemDue(item, LastLogged(S, k, iso), iso) {
			keys = append(keys, k)
		}
	}
	sort.Strings(keys)
	return keys
}

// DueKind is "both", "photos" or "measure" for the due keys, "" when nothing is due.
func DueKind(keys []string) string {
	photos, measure := false, false
	for _, k := range keys {
		if k == "photos" {
			photos = true
		} else {
			measure = true
		}
	}
	switch {
	case photos && measure:
		return "both"
	case photos:
		return "photos"
	case measure:
		return "measure"
	}
	return ""
}

// copyFor is CHECKIN_COPY[lang] || CHECKIN_COPY.en; de-CH is de with ß written ss.
func copyFor(lang string) map[string]string {
	if lang == "de-CH" {
		de := copyByLang["de"]
		out := make(map[string]string, len(de))
		for k, v := range de {
			out[k] = strings.ReplaceAll(v, "ß", "ss")
		}
		return out
	}
	if c, ok := copyByLang[lang]; ok {
		return c
	}
	return copyByLang["en"]
}

// CheckinPush is the push for a day with kind due, in the profile's language.
func CheckinPush(lang, kind string) core.Obj {
	c := copyFor(lang)
	body := c[kind]
	if body == "" {
		body = c["measure"]
	}
	return core.Obj{"title": c["title"], "body": body, "tag": "checkin"}
}
