// What a shared item may carry, per type (library design 2.3). The server keeps the shape small
// and harmless: plain JSON, short strings without control or bidi characters, bounded lists, no
// prototype keys, media only as refs to files the item names. The field-by-field healing of a
// routine or an exercise happens again in the app that imports it, through the same sanitizers a
// plan file goes through, so a copy can never be more than a file someone could have sent anyway.
package library

import (
	"math"
	"net/url"
	"regexp"
	"strings"

	"app/core"
	"app/media"

	"golang.org/x/text/unicode/norm"
)

// LibraryError is LibraryError: a refusal the routes answer as
// json(status, { error: message, code, ...extra }).
type LibraryError struct {
	Status  int
	Code    string
	Message string
	Extra   core.Obj
}

func (e *LibraryError) Error() string {
	if e.Message != "" {
		return e.Message
	}
	return e.Code
}

func bad(code, message string) *LibraryError {
	return &LibraryError{Status: 400, Code: code, Message: message}
}

// Control characters, bidi overrides and isolates out; Unicode normalised so two looks of one
// name are one name.
var stripRe = regexp.MustCompile("[\x00-\x08\x0b-\x1f\x7f\u200e\u200f\u202a-\u202e\u2066-\u2069]")
var crlfRe = regexp.MustCompile("\r\n?")
var blankRe = regexp.MustCompile("\n{3,}")

// jsSpace is the JS \s: ECMAScript's WhiteSpace plus LineTerminator, which is not exactly
// unicode.IsSpace (that one has U+0085, and the JS does not).
func jsSpace(r rune) bool {
	switch r {
	case '\t', '\n', '\v', '\f', '\r', ' ', '\u00a0', '\u1680', '\u2028', '\u2029', '\u202f', '\u205f', '\u3000', '\ufeff':
		return true
	}
	return r >= '\u2000' && r <= '\u200a'
}

// CleanText is cleanText(v, max, { lines }).
func CleanText(v any, max int, lines bool) string {
	s, ok := v.(string)
	if !ok {
		return ""
	}
	s = stripRe.ReplaceAllString(norm.NFC.String(s), "")
	if lines {
		s = crlfRe.ReplaceAllString(s, "\n")
		s = blankRe.ReplaceAllString(s, "\n\n")
	} else {
		s = oneSpace(s)
	}
	return jsSlice(strings.TrimFunc(s, jsSpace), max)
}

// oneSpace is s.replace(/\s+/g, ' ').
func oneSpace(s string) string {
	var b strings.Builder
	space := false
	for _, r := range s {
		if jsSpace(r) {
			space = true
			continue
		}
		if space {
			b.WriteByte(' ')
			space = false
		}
		b.WriteRune(r)
	}
	return b.String()
}

var langRe = regexp.MustCompile(`^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$`)

// CleanLang is cleanLang(v).
func CleanLang(v any) string {
	if s, ok := v.(string); ok && langRe.MatchString(s) {
		return s
	}
	return "en"
}

// CleanURL is cleanUrl(v): http(s) only, no user:password, at most 2048 characters. Anything else
// is no link.
func CleanURL(v any) string {
	s, ok := v.(string)
	if !ok {
		return ""
	}
	s = strings.TrimFunc(s, jsSpace)
	if s == "" {
		return ""
	}
	u, err := url.Parse(s)
	if err != nil || u.Host == "" || u.User != nil {
		return ""
	}
	u.Scheme = strings.ToLower(u.Scheme)
	if u.Scheme != "http" && u.Scheme != "https" {
		return ""
	}
	// shortcut: scheme, host, port and path are re-spelled the way a browser writes them, not
	// every detail of WHATWG normalisation (IDN hosts, dot segments); upgrade if a link's exact
	// spelling ever matters.
	host := strings.ToLower(u.Hostname())
	if port := u.Port(); port != "" && !((u.Scheme == "http" && port == "80") || (u.Scheme == "https" && port == "443")) {
		host += ":" + port
	}
	path := u.EscapedPath()
	if path == "" {
		path = "/"
	}
	path = removeDotSegments(path)
	out := u.Scheme + "://" + host + path
	if u.RawQuery != "" || u.ForceQuery {
		out += "?" + u.RawQuery
	}
	if u.Fragment != "" {
		out += "#" + u.EscapedFragment()
	}
	if len(out) > 2048 {
		return ""
	}
	return out
}

// removeDotSegments is the WHATWG URL's pathnormalize: "." and ".." segments resolve, a trailing
// one leaves its slash.
func removeDotSegments(p string) string {
	segs := strings.Split(p, "/")
	out := make([]string, 0, len(segs))
	for i, s := range segs {
		last := i == len(segs)-1
		switch s {
		case ".":
			if last {
				out = append(out, "")
			}
		case "..":
			if len(out) > 0 {
				out = out[:len(out)-1]
			}
			if last {
				out = append(out, "")
			}
		default:
			out = append(out, s)
		}
	}
	return strings.Join(out, "/")
}

var forbiddenKeys = map[string]bool{"__proto__": true, "constructor": true, "prototype": true}

// JSONLimits is cleanJson's options; a zero field takes the JS default.
type JSONLimits struct {
	Depth, MaxList, MaxKeys, MaxString int
}

// CleanJSON is cleanJson: plain JSON, rebuilt; strings cleaned, numbers finite, depth, keys and
// list lengths bounded. Throws a LibraryError on anything that is not data.
func CleanJSON(v any, lim JSONLimits) (any, error) {
	if lim.Depth == 0 {
		lim.Depth = 8
	}
	if lim.MaxList == 0 {
		lim.MaxList = 500
	}
	if lim.MaxKeys == 0 {
		lim.MaxKeys = 200
	}
	if lim.MaxString == 0 {
		lim.MaxString = 2000
	}
	return cleanJSON(v, lim, 0)
}

func cleanJSON(v any, lim JSONLimits, d int) (any, error) {
	if d > lim.Depth {
		return nil, bad("bad-payload", "that is nested too deeply")
	}
	switch x := v.(type) {
	case nil:
		return nil, nil
	case bool:
		return x, nil
	case float64:
		if math.IsNaN(x) || math.IsInf(x, 0) {
			return nil, bad("bad-payload", "numbers only")
		}
		return x, nil
	case string:
		return CleanText(x, lim.MaxString, true), nil
	case []any:
		if len(x) > lim.MaxList {
			return nil, bad("bad-payload", "that list is too long")
		}
		out := make(core.Arr, 0, len(x))
		for _, e := range x {
			c, err := cleanJSON(e, lim, d+1)
			if err != nil {
				return nil, err
			}
			out = append(out, c)
		}
		return out, nil
	case map[string]any:
		if len(x) > lim.MaxKeys {
			return nil, bad("bad-payload", "too many fields")
		}
		out := core.Obj{}
		for k, val := range x {
			if forbiddenKeys[k] || utf16Len(k) > 64 {
				continue
			}
			c, err := cleanJSON(val, lim, d+1)
			if err != nil {
				return nil, err
			}
			out[k] = c
		}
		return out, nil
	}
	return nil, bad("bad-payload", "plain data only")
}

// utf16Len and jsSlice are String.prototype.length and slice(0, n), in UTF-16 units.
var utf16Len, jsSlice = core.JSLen, core.JSSlice

var mimeKind = map[string]string{
	"image/jpeg": "image", "image/png": "image", "image/webp": "image", "image/gif": "gif",
	"video/mp4": "video", "video/quicktime": "video", "video/webm": "video", "audio/wav": "audio",
}

// inInt is intIn(v, lo, hi): a whole number within the bounds, as the JS Number.isInteger sees it.
func inInt(v any, lo, hi float64) (float64, bool) {
	n, ok := v.(float64)
	if !ok || n != math.Trunc(n) || math.IsInf(n, 0) || n < lo || n > hi {
		return 0, false
	}
	return n, true
}

var codecRe = regexp.MustCompile(`^[a-z0-9]{2,8}$`)

// CleanRef is cleanRef(r): a MediaRef as frontend/src/lib/media-refs.js normalizeMediaRef keeps
// it, or nil.
func CleanRef(r any) core.Obj {
	ref, ok := r.(map[string]any)
	if !ok {
		return nil
	}
	hash, _ := ref["hash"].(string)
	if !media.HashRe.MatchString(hash) {
		return nil
	}
	mime, _ := ref["mime"].(string)
	kind, known := mimeKind[mime]
	if !known || core.Str(ref, "kind") != kind {
		return nil
	}
	size, ok1 := inInt(ref["size"], 1, 200*1024*1024)
	width, ok2 := inInt(ref["width"], 1, 16384)
	height, ok3 := inInt(ref["height"], 1, 16384)
	if !ok1 || !ok2 || !ok3 {
		return nil
	}
	out := core.Obj{"kind": kind, "hash": hash, "mime": mime, "size": size, "width": width, "height": height}
	if dur, ok := ref["dur"].(float64); ok && !math.IsNaN(dur) && !math.IsInf(dur, 0) && dur >= 0 && dur <= 3600 {
		out["dur"] = math.Round(dur*10) / 10
	}
	if kind == "video" {
		if c, ok := ref["codec"].(string); ok && codecRe.MatchString(c) {
			out["codec"] = c
		}
	}
	if p, ok := ref["poster"].(map[string]any); ok {
		phash, _ := p["hash"].(string)
		pmime, _ := p["mime"].(string)
		psize, pok1 := inInt(p["size"], 1, 200*1024*1024)
		pwidth, pok2 := inInt(p["width"], 1, 16384)
		pheight, pok3 := inInt(p["height"], 1, 16384)
		if media.HashRe.MatchString(phash) && (pmime == "image/webp" || pmime == "image/jpeg") && pok1 && pok2 && pok3 {
			out["poster"] = core.Obj{"hash": phash, "mime": pmime, "size": psize, "width": pwidth, "height": pheight}
		}
	}
	return out
}

func containsRefs(list []string, want string) bool {
	for _, s := range list {
		if s == want {
			return true
		}
	}
	return false
}

// RefsOf is refsOf(payload): every file hash a cleaned payload refers to (refs and their
// posters), in order, once.
func RefsOf(payload any) []string {
	out := []string{}
	var walk func(v any, d int)
	walk = func(v any, d int) {
		if v == nil || d > 12 {
			return
		}
		switch x := v.(type) {
		case []any:
			for _, e := range x {
				walk(e, d+1)
			}
		case map[string]any:
			hash, _ := x["hash"].(string)
			_, hasMime := x["mime"].(string)
			if media.HashRe.MatchString(hash) && hasMime {
				if !containsRefs(out, hash) {
					out = append(out, hash)
				}
				if p, ok := x["poster"].(map[string]any); ok {
					if ph, ok := p["hash"].(string); ok && media.HashRe.MatchString(ph) && !containsRefs(out, ph) {
						out = append(out, ph)
					}
				}
				return
			}
			for _, e := range x {
				walk(e, d+1)
			}
		}
	}
	walk(payload, 0)
	return out
}

// RefObjects is refObjects(payload): every ref object in a payload, for the size and type checks
// against the stored file.
func RefObjects(payload any) []core.Obj {
	out := []core.Obj{}
	var walk func(v any, d int)
	walk = func(v any, d int) {
		if v == nil || d > 12 {
			return
		}
		switch x := v.(type) {
		case []any:
			for _, e := range x {
				walk(e, d+1)
			}
		case map[string]any:
			hash, _ := x["hash"].(string)
			_, hasMime := x["mime"].(string)
			if media.HashRe.MatchString(hash) && hasMime {
				out = append(out, x)
				if p, ok := x["poster"].(map[string]any); ok {
					if ph, ok := p["hash"].(string); ok && media.HashRe.MatchString(ph) {
						kind := "image"
						if core.Str(p, "mime") == "image/gif" {
							kind = "gif"
						}
						c := core.Clone(p)
						c["kind"] = kind
						c["poster"] = true
						out = append(out, c)
					}
				}
				return
			}
			for _, e := range x {
				walk(e, d+1)
			}
		}
	}
	walk(payload, 0)
	return out
}

var (
	idRe   = regexp.MustCompile(`^[A-Za-z0-9_.:-]{1,64}$`)
	hexRe  = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)
	iconRe = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9]{0,23}$`)
)

func sizeOf(v any) int {
	b, err := core.Marshal(v)
	if err != nil {
		return 0
	}
	return len(b)
}

var measureUnits = map[string]bool{"cm": true, "in": true, "%": true, "kg": true, "lb": true, "none": true}

// Fields of a custom exercise that are not the exercise itself: whose it is, where it syncs, how
// it was shared. A copy gets fresh ones.
var exDrop = map[string]bool{"id": true, "_ts": true, "shared": true, "origin": true, "from": true, "custom": true, "media": true, "deleted": true, "hidden": true}

func cleanExercise(ex any) (core.Obj, error) {
	obj, ok := ex.(map[string]any)
	if !ok {
		return nil, bad("bad-payload", "an exercise is needed")
	}
	n := CleanText(obj["n"], 100, false)
	if n == "" {
		return nil, bad("bad-payload", "the exercise needs a name")
	}
	out := core.Obj{"n": n}
	for k, v := range obj {
		if k == "n" || exDrop[k] || !iconRe.MatchString(k) {
			continue
		}
		switch x := v.(type) {
		case string:
			if k == "url" {
				out[k] = CleanURL(x)
			} else {
				lines := k == "desc" || k == "cues"
				max := 120
				if lines {
					max = 2000
				}
				out[k] = CleanText(x, max, lines)
			}
		case float64:
			if !math.IsNaN(x) && !math.IsInf(x, 0) {
				out[k] = x
			}
		case bool:
			out[k] = x
		case []any:
			if len(x) > 40 {
				continue
			}
			list := core.Arr{}
			for _, e := range x {
				switch y := e.(type) {
				case string:
					list = append(list, CleanText(y, 120, true))
				case float64:
					if !math.IsNaN(y) && !math.IsInf(y, 0) {
						list = append(list, y)
					}
				}
			}
			out[k] = list
		}
	}
	if u, ok := out["url"]; ok && u == "" {
		delete(out, "url")
	}
	return out, nil
}

// CleanPayload is cleanPayload(type, p): the cleaned payload of one item, or a LibraryError.
// Media refs are cleaned here; whether each file exists, fits and is free of metadata is the
// route's job (it needs the disk).
func CleanPayload(typ string, p any) (core.Obj, error) {
	obj, ok := p.(map[string]any)
	if !ok {
		return nil, bad("bad-payload", "the item needs a payload")
	}
	switch typ {
	case "sound":
		m := CleanRef(obj["m"])
		if m == nil || core.Str(m, "kind") != "audio" {
			return nil, bad("bad-payload", "a sound needs its WAV file")
		}
		name := CleanText(obj["name"], 40, false)
		if name == "" {
			name = "Sound"
		}
		return core.Obj{"name": name, "m": m}, nil
	case "exercise":
		ex, err := cleanExercise(obj["ex"])
		if err != nil {
			return nil, err
		}
		out := core.Obj{"ex": ex}
		if mv, ok := obj["media"]; ok && core.Truthy(mv) {
			m := CleanRef(mv)
			if m == nil || core.Str(m, "kind") == "audio" {
				return nil, bad("bad-payload", "that is not a picture or a video")
			}
			out["media"] = m
		}
		return out, nil
	case "plan":
		bundle, err := CleanJSON(obj["bundle"], JSONLimits{Depth: 10, MaxList: 500, MaxKeys: 300, MaxString: 4000})
		if err != nil {
			return nil, err
		}
		bo, ok := bundle.(map[string]any)
		if !ok {
			return nil, bad("bad-payload", "a plan file is needed")
		}
		if _, ok := bo["routines"].([]any); !ok {
			if _, ok := bo["programmes"].([]any); !ok {
				return nil, bad("bad-payload", "that plan has no routines")
			}
		}
		if sizeOf(bo) > 512*1024 {
			return nil, &LibraryError{Status: 413, Code: "bad-payload", Message: "that plan is too big"}
		}
		return core.Obj{"bundle": bo}, nil
	case "equipment":
		profile, err := CleanJSON(obj["profile"], JSONLimits{Depth: 6, MaxList: 300, MaxKeys: 60, MaxString: 120})
		if err != nil {
			return nil, err
		}
		po, ok := profile.(map[string]any)
		if !ok {
			return nil, bad("bad-payload", "a gym profile is needed")
		}
		for _, k := range []string{"id", "_ts", "shared", "origin", "from"} {
			delete(po, k)
		}
		if sizeOf(po) > 32*1024 {
			return nil, &LibraryError{Status: 413, Code: "bad-payload", Message: "that gym profile is too big"}
		}
		if len(RefsOf(po)) > 0 {
			return nil, bad("bad-payload", "a gym profile carries no files")
		}
		return core.Obj{"profile": po, "name": CleanText(obj["name"], 60, false)}, nil
	case "tip":
		exID := ""
		if s, ok := obj["exId"].(string); ok && idRe.MatchString(s) {
			exID = s
		}
		text := CleanText(obj["text"], Text.Tip, true)
		if exID == "" || text == "" {
			return nil, bad("bad-payload", "a tip needs an exercise and some words")
		}
		return core.Obj{"exId": exID, "text": text, "exName": CleanText(obj["exName"], 100, false)}, nil
	case "look":
		icon := func(x any) core.Obj {
			o, ok := x.(map[string]any)
			if !ok {
				return nil
			}
			v, _ := o["v"].(string)
			// An icon name, or one emoji (a few code points with joiners and variation selectors).
			okV := iconRe.MatchString(v) || (utf16Len(v) <= 16 && startsPictographic(v) && !hasSpaceOrQuote(v))
			if !okV {
				return nil
			}
			out := core.Obj{"v": v}
			if c, ok := o["c"].(string); ok && hexRe.MatchString(c) {
				out["c"] = strings.ToLower(c)
			}
			return out
		}
		out := core.Obj{}
		if f := icon(obj["flame"]); f != nil {
			out["flame"] = f
		}
		if z := icon(obj["freeze"]); z != nil {
			out["freeze"] = z
		}
		accent, _ := obj["accent"].(string)
		if hexRe.MatchString(accent) || accentRe.MatchString(accent) {
			out["accent"] = strings.ToLower(accent)
		}
		if len(out) == 0 {
			return nil, bad("bad-payload", "a look needs an icon or a colour")
		}
		return out, nil
	case "measures":
		out := core.Arr{}
		for i, f := range core.List(obj, "fields") {
			if i >= 20 {
				break
			}
			fo, _ := f.(map[string]any)
			unit := "cm"
			var name string
			if fo != nil {
				name = CleanText(fo["name"], 40, false)
				if u, ok := fo["unit"].(string); ok && measureUnits[u] {
					unit = u
				}
			}
			if name != "" {
				out = append(out, core.Obj{"name": name, "unit": unit})
			}
		}
		if len(out) == 0 {
			return nil, bad("bad-payload", "a set needs at least one field")
		}
		return core.Obj{"fields": out}, nil
	case "avatar":
		m := CleanRef(obj["m"])
		if m == nil || core.Str(m, "kind") != "image" {
			return nil, bad("bad-payload", "a profile picture is a still image")
		}
		return core.Obj{"m": m}, nil
	case "photo", "progress", "formvideo":
		// A set video kept "only on this phone" was never meant to leave it.
		if local, ok := obj["local"].(bool); ok && local {
			return nil, &LibraryError{Status: 422, Code: "media-local", Message: "that video stays on the phone that filmed it"}
		}
		for _, m := range core.List(obj, "media") {
			if mo, ok := m.(map[string]any); ok {
				if l, ok := mo["local"].(bool); ok && l {
					return nil, &LibraryError{Status: 422, Code: "media-local", Message: "that video stays on the phone that filmed it"}
				}
			}
		}
		list := core.Arr{}
		for _, m := range core.List(obj, "media") {
			if r := CleanRef(m); r != nil {
				list = append(list, r)
			}
		}
		if len(list) == 0 || len(list) > 6 {
			return nil, bad("bad-payload", "one to six photos or videos")
		}
		for _, m := range list {
			if core.Str(m.(core.Obj), "kind") == "audio" {
				return nil, bad("bad-payload", "photos and videos only")
			}
		}
		if typ == "formvideo" {
			for _, m := range list {
				if core.Str(m.(core.Obj), "kind") != "video" {
					return nil, bad("bad-payload", "form checks are videos")
				}
			}
		}
		out := core.Obj{"media": list, "caption": CleanText(obj["caption"], 200, false)}
		if s, ok := obj["exId"].(string); ok && idRe.MatchString(s) {
			out["exId"] = s
		}
		return out, nil
	}
	return nil, bad("type-off", "that kind of item is not shared on this server")
}

// accentRe is /^[a-z]{3,12}$/.
var accentRe = regexp.MustCompile(`^[a-z]{3,12}$`)

// startsPictographic is /^\p{Extended_Pictographic}/u.
func startsPictographic(v string) bool {
	for _, r := range v {
		return extendedPictographic(r)
	}
	return false
}

// SearchTextOf is searchTextOf(item): the words a search looks through, beside title and
// description.
func SearchTextOf(item core.Obj) string {
	p := core.Sub(item, "payload")
	parts := []string{}
	for _, k := range []string{"title", "desc"} {
		if s, ok := item[k].(string); ok {
			parts = append(parts, s)
		}
	}
	add := func(v any) {
		if s, ok := v.(string); ok {
			parts = append(parts, s)
		}
	}
	switch core.Str(item, "type") {
	case "exercise":
		ex := core.Sub(p, "ex")
		add(ex["n"])
		add(ex["eq"])
		add(ex["bp"])
		add(ex["tg"])
	case "sound":
		add(p["name"])
	case "tip":
		add(p["exName"])
		add(p["text"])
	case "equipment":
		add(p["name"])
	case "plan":
		routines := core.List(core.Sub(p, "bundle"), "routines")
		for i, r := range routines {
			if i >= 30 {
				break
			}
			if ro, ok := r.(map[string]any); ok {
				add(ro["name"])
			}
		}
	}
	return strings.ToLower(strings.Join(parts, " "))
}

// hasSpaceOrQuote is /[\s<>"'`]/.test(v).
func hasSpaceOrQuote(v string) bool {
	for _, r := range v {
		if jsSpace(r) || strings.ContainsRune("<>\"'`", r) {
			return true
		}
	}
	return false
}

// extPictRanges is \p{Extended_Pictographic}, generated once from Node's own regexp (Unicode 15)
// because Go's unicode tables do not carry that property. Sorted, so a check stops at the first
// range that starts after the rune.
var extPictRanges = [][2]rune{
	{0xA9, 0xA9}, {0xAE, 0xAE}, {0x203C, 0x203C}, {0x2049, 0x2049}, {0x2122, 0x2122}, {0x2139, 0x2139},
	{0x2194, 0x2199}, {0x21A9, 0x21AA}, {0x231A, 0x231B}, {0x2328, 0x2328}, {0x23CF, 0x23CF},
	{0x23E9, 0x23F3}, {0x23F8, 0x23FA}, {0x24C2, 0x24C2}, {0x25AA, 0x25AB}, {0x25B6, 0x25B6},
	{0x25C0, 0x25C0}, {0x25FB, 0x25FE}, {0x2600, 0x2604}, {0x260E, 0x260E}, {0x2611, 0x2611},
	{0x2614, 0x2615}, {0x2618, 0x2618}, {0x261D, 0x261D}, {0x2620, 0x2620}, {0x2622, 0x2623},
	{0x2626, 0x2626}, {0x262A, 0x262A}, {0x262E, 0x262F}, {0x2638, 0x263A}, {0x2640, 0x2640},
	{0x2642, 0x2642}, {0x2648, 0x2653}, {0x265F, 0x2660}, {0x2663, 0x2663}, {0x2665, 0x2666},
	{0x2668, 0x2668}, {0x267B, 0x267B}, {0x267E, 0x267F}, {0x2692, 0x2697}, {0x2699, 0x2699},
	{0x269B, 0x269C}, {0x26A0, 0x26A1}, {0x26A7, 0x26A7}, {0x26AA, 0x26AB}, {0x26B0, 0x26B1},
	{0x26BD, 0x26BE}, {0x26C4, 0x26C5}, {0x26C8, 0x26C8}, {0x26CE, 0x26CF}, {0x26D1, 0x26D1},
	{0x26D3, 0x26D4}, {0x26E9, 0x26EA}, {0x26F0, 0x26F5}, {0x26F7, 0x26FA}, {0x26FD, 0x26FD},
	{0x2702, 0x2702}, {0x2705, 0x2705}, {0x2708, 0x270D}, {0x270F, 0x270F}, {0x2712, 0x2712},
	{0x2714, 0x2714}, {0x2716, 0x2716}, {0x271D, 0x271D}, {0x2721, 0x2721}, {0x2728, 0x2728},
	{0x2733, 0x2734}, {0x2744, 0x2744}, {0x2747, 0x2747}, {0x274C, 0x274C}, {0x274E, 0x274E},
	{0x2753, 0x2755}, {0x2757, 0x2757}, {0x2763, 0x2764}, {0x2795, 0x2797}, {0x27A1, 0x27A1},
	{0x27B0, 0x27B0}, {0x27BF, 0x27BF}, {0x2934, 0x2935}, {0x2B05, 0x2B07}, {0x2B1B, 0x2B1C},
	{0x2B50, 0x2B50}, {0x2B55, 0x2B55}, {0x3030, 0x3030}, {0x303D, 0x303D}, {0x3297, 0x3297},
	{0x3299, 0x3299}, {0x1F004, 0x1F004}, {0x1F02C, 0x1F02F}, {0x1F094, 0x1F09F}, {0x1F0AF, 0x1F0B0},
	{0x1F0C0, 0x1F0C0}, {0x1F0CF, 0x1F0D0}, {0x1F0F6, 0x1F0FF}, {0x1F170, 0x1F171},
	{0x1F17E, 0x1F17F}, {0x1F18E, 0x1F18E}, {0x1F191, 0x1F19A}, {0x1F1AE, 0x1F1E5},
	{0x1F201, 0x1F20F}, {0x1F21A, 0x1F21A}, {0x1F22F, 0x1F22F}, {0x1F232, 0x1F23A},
	{0x1F23C, 0x1F23F}, {0x1F249, 0x1F25F}, {0x1F266, 0x1F321}, {0x1F324, 0x1F393},
	{0x1F396, 0x1F397}, {0x1F399, 0x1F39B}, {0x1F39E, 0x1F3F0}, {0x1F3F3, 0x1F3F5},
	{0x1F3F7, 0x1F3FA}, {0x1F400, 0x1F4FD}, {0x1F4FF, 0x1F53D}, {0x1F549, 0x1F54E},
	{0x1F550, 0x1F567}, {0x1F56F, 0x1F570}, {0x1F573, 0x1F57A}, {0x1F587, 0x1F587},
	{0x1F58A, 0x1F58D}, {0x1F590, 0x1F590}, {0x1F595, 0x1F596}, {0x1F5A4, 0x1F5A5},
	{0x1F5A8, 0x1F5A8}, {0x1F5B1, 0x1F5B2}, {0x1F5BC, 0x1F5BC}, {0x1F5C2, 0x1F5C4},
	{0x1F5D1, 0x1F5D3}, {0x1F5DC, 0x1F5DE}, {0x1F5E1, 0x1F5E1}, {0x1F5E3, 0x1F5E3},
	{0x1F5E8, 0x1F5E8}, {0x1F5EF, 0x1F5EF}, {0x1F5F3, 0x1F5F3}, {0x1F5FA, 0x1F64F},
	{0x1F680, 0x1F6C5}, {0x1F6CB, 0x1F6D2}, {0x1F6D5, 0x1F6E5}, {0x1F6E9, 0x1F6E9},
	{0x1F6EB, 0x1F6F0}, {0x1F6F3, 0x1F6FF}, {0x1F7DA, 0x1F7FF}, {0x1F80C, 0x1F80F},
	{0x1F848, 0x1F84F}, {0x1F85A, 0x1F85F}, {0x1F888, 0x1F88F}, {0x1F8AE, 0x1F8AF},
	{0x1F8BC, 0x1F8BF}, {0x1F8C2, 0x1F8CF}, {0x1F8D9, 0x1F8FF}, {0x1F90C, 0x1F93A},
	{0x1F93C, 0x1F945}, {0x1F947, 0x1F9FF}, {0x1FA58, 0x1FA5F}, {0x1FA6E, 0x1FAFF},
	{0x1FC00, 0x1FFFD},
}

func extendedPictographic(r rune) bool {
	for _, rg := range extPictRanges {
		if r < rg[0] {
			return false
		}
		if r <= rg[1] {
			return true
		}
	}
	return false
}
