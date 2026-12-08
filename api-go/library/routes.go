// /api/shared: the community library of one server (docs/dev/SHARED-LIBRARY-API.md). Share an item
// of your own after a per-item consent, browse what others shared, copy it into your own profile,
// report what does not belong. This file is api/library/routes.js.
//
// With LIBRARY off (the default) every route answers 404 { code: 'sharing-off' }; every decision
// about who may see or change an item is permissions.js; every route spends an account budget.
package library

import (
	"errors"
	"io"
	"math"
	"os"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"go.laravel.com/routing"
	"go.laravel.com/web"

	"app/consent"
	"app/core"
	"app/media"
	"app/origin"
	"app/permissions"
	"app/ratelimit"
	"app/sharelog"
)

const (
	// page is PAGE: how many items one browse answers.
	page = 50
	mb   = 1024 * 1024
)

// Perms, Budgets and ShareLog are the instance's one of each, which server.js builds and hands to
// libraryRoutes. services imports this package, so it cannot be imported here; the wiring package
// (mediaroutes, whose start runs after services') sets them with Wire.
var (
	Perms    *permissions.Permissions
	Budgets  *ratelimit.Budgets
	ShareLog *sharelog.Log
)

// Wire sets the shared permissions check, budget table and sharing log.
func Wire(p *permissions.Permissions, b *ratelimit.Budgets, l *sharelog.Log) {
	Perms, Budgets, ShareLog = p, b, l
}

// can is perms.can; a missing wire is a server bug, not a caller mistake, so it is loud.
func can(user core.Obj, action string, subject core.Obj) permissions.Result {
	if Perms == nil {
		panic("library: Perms not wired (call library.Wire from the package that imports services)")
	}
	return Perms.Can(user, action, subject, "")
}

// take is budgets.take(name, user.id).
func take(name string, user core.Obj) int {
	if Budgets == nil {
		panic("library: Budgets not wired (call library.Wire from the package that imports services)")
	}
	return Budgets.Take(name, core.Str(user, "id"))
}

// Routes registers the community library's routes: the shared items, one report, and the admin's
// moderation (moderation_routes.go).
func Routes(route *routing.Router) {
	// The ids and hashes are part of the route, as server.js's dispatcher regexes are: anything
	// else is no shared-library route at all (the JSON 404, before the switch, CSRF or a session).
	itemID := func(v string) bool { return ItemIDRe.MatchString(v) }
	hash64 := func(v string) bool { return media.HashRe.MatchString(v) }
	core.Handle(route, "GET /api/shared", guard("library.list", listShared))
	core.Handle(route, "GET /api/shared/media/{hash}",
		byPath("hash", hash64, guard("library.list", sharedMedia)))
	core.Handle(route, "GET /api/shared/{id}", byPath("id", itemID, guard("library.list", getShared)))
	core.Handle(route, "POST /api/shared", guard("library.publish", publish))
	core.Handle(route, "PATCH /api/shared/{id}", byPath("id", itemID, guard("library.edit", edit)))
	core.Handle(route, "DELETE /api/shared/{id}", byPath("id", itemID, guard("library.edit", withdraw)))
	core.Handle(route, "POST /api/shared/{id}/import", byPath("id", itemID, guard("library.import", importItem)))
	core.Handle(route, "POST /api/shared/{id}/report", byPath("id", itemID, guard("library.report", report)))
	moderationRoutes(route)
}

// byPath is the dispatcher's regex for one path value: a value that does not fit means the path
// is not a route at all, which is the same JSON 404 as an unknown one.
func byPath(name string, fits func(string) bool, next web.Handler) web.Handler {
	return func(r *web.Request) *web.Response {
		if !fits(r.PathValue(name)) {
			return core.NotFound(r)
		}
		return next(r)
	}
}

// sharedHandler is one route's work after the guard: the library is on, there is a session and the
// budget allowed it.
type sharedHandler func(r *web.Request, user core.Obj, cfg Config) (*web.Response, error)

// guard is guard(budget, fn): off, then the session, then the account budget, then fn; a
// LibraryError becomes its own JSON answer.
func guard(budget string, fn sharedHandler) web.Handler {
	return func(r *web.Request) *web.Response {
		cfg := LibraryConfig()
		if !cfg.On {
			return sharingOff()
		}
		user := core.ReadSession(r)
		if user == nil {
			return core.Err(401, "not signed in")
		}
		if wait := take(budget, user); wait > 0 {
			return rateLimited(wait)
		}
		res, err := fn(r, user, cfg)
		if err != nil {
			return libraryAnswer(err)
		}
		return res
	}
}

func sharingOff() *web.Response {
	return core.JSON(404, core.Obj{"error": "the community library is off on this server", "code": "sharing-off"})
}

// rateLimited is the routes' common 429: a spend the budget refused.
func rateLimited(wait int) *web.Response {
	return core.JSON(429, core.Obj{"error": "slow down a little", "code": "rate-limited", "retryAfter": wait},
		map[string]string{"Retry-After": strconv.Itoa(wait)})
}

// libraryAnswer is fail(res, e): { error, code, ...extra } with the refusal's status.
func libraryAnswer(err error) *web.Response {
	var le *LibraryError
	if errors.As(err, &le) {
		body := core.Obj{"error": le.Message, "code": le.Code}
		for k, v := range le.Extra {
			body[k] = v
		}
		return core.JSON(le.Status, body)
	}
	return core.Fail(err)
}

// refuse is refuse(res, r): the permissions refusal, worded without saying whether an item exists.
func refuse(r permissions.Result) *web.Response {
	code := r.Reason
	switch code {
	case "off":
		code = "sharing-off"
	case "not-found":
		code = "not-found"
	}
	msg := "not allowed"
	switch code {
	case "banned":
		msg = "sharing is paused for your account on this server"
	case "not-found":
		msg = "no such item"
	}
	return core.JSON(r.Status, core.Obj{"error": msg, "code": code})
}

var noSuchItem = core.Obj{"error": "no such item", "code": "not-found"}

// avatarOf is avatarOf(owner): the hash of the person's live profile picture, read fresh.
func avatarOf(owner string) any {
	for _, iv := range Default().All() {
		it, ok := iv.(core.Obj)
		if !ok {
			continue
		}
		if core.Str(it, "owner") == owner && core.Str(it, "type") == "avatar" && core.Str(it, "status") == "live" {
			if l := core.List(it, "media"); len(l) > 0 {
				return l[0]
			}
		}
	}
	return nil
}

// forClient is forClient(it, viewer, {full}): what one viewer may see of an item.
func forClient(it core.Obj, viewer core.Obj, full bool) core.Obj {
	owner := core.UserByID(core.Str(it, "owner"))
	removed := core.Str(it, "status") == "removed"
	mine := core.Str(it, "owner") == core.Str(viewer, "id")
	gymID := any(nil)
	if g := core.Str(it, "gymId"); g != "" {
		gymID = g
	}
	mediaList := core.Arr{}
	if !removed {
		if l := core.List(it, "media"); l != nil {
			mediaList = l
		}
	}
	var consentID any
	if c := core.Sub(it, "consent"); c != nil {
		if id := core.Str(c, "id"); id != "" {
			consentID = id
		}
	}
	name := ""
	var avatar any
	if owner != nil {
		name = core.Str(owner, "name")
		avatar = avatarOf(core.Str(it, "owner"))
	}
	out := core.Obj{
		"id": it["id"], "type": it["type"], "gymId": gymID, "title": it["title"], "desc": it["desc"],
		"lang": it["lang"], "media": mediaList, "version": it["version"], "rev": it["rev"],
		"status": it["status"], "createdAt": it["createdAt"], "updatedAt": it["updatedAt"],
		"consentId": consentID,
		"stats":     core.Obj{"imports": core.Num(core.Sub(it, "stats"), "imports")},
		"by":        core.Obj{"id": it["owner"], "name": name, "avatar": avatar},
		"at":        it["createdAt"],
	}
	if mine {
		out["mine"] = true
		// `src`: which of the owner's own things this is (`sound:<id>`), so their app can show
		// "Shared" on it without a marker in the synced state. Only ever sent to the owner.
		if s := it["src"]; core.Truthy(s) {
			out["src"] = s
		}
		if mod := core.Sub(it, "mod"); mine && mod != nil {
			if st := core.Str(it, "status"); st == "hidden" || st == "removed" || st == "pending" {
				out["mod"] = core.Obj{"action": mod["action"], "at": mod["at"]}
			}
		}
	}
	if removed {
		return out
	}
	if full || core.Str(it, "type") != "plan" {
		out["payload"] = it["payload"]
	} else {
		out["summary"] = planSummary(core.Sub(it, "payload"))
	}
	return out
}

// planSummary is planSummary(p): a plan's routines and counts, never its bundle.
func planSummary(p core.Obj) core.Obj {
	b := core.Sub(p, "bundle")
	if b == nil {
		b = core.Obj{}
	}
	routines := core.Arr{}
	for i, rv := range core.List(b, "routines") {
		if i >= 20 {
			break
		}
		r, _ := rv.(core.Obj)
		name := core.Str(r, "name")
		if n := utf16Len(name); n > 60 {
			name = jsSlice(name, 60)
		}
		routines = append(routines, core.Obj{"name": name, "n": len(core.List(r, "ex"))})
	}
	exIDs := core.Arr{}
	for _, rv := range core.List(b, "routines") {
		r, _ := rv.(core.Obj)
		for _, ev := range core.List(r, "ex") {
			e, _ := ev.(core.Obj)
			id, ok := e["id"].(string)
			if !ok || containsAny(exIDs, id) || len(exIDs) >= 80 {
				continue
			}
			exIDs = append(exIDs, id)
		}
	}
	days := 0
	if week, ok := b["week"].(map[string]any); ok {
		days = len(week)
	}
	return core.Obj{
		"routines":   routines,
		"programmes": len(core.List(b, "programmes")),
		"days":       days,
		"exIds":      exIDs,
		"customEx":   len(core.List(b, "customEx")),
	}
}

func containsAny(list core.Arr, want string) bool {
	for _, v := range list {
		if s, ok := v.(string); ok && s == want {
			return true
		}
	}
	return false
}

func hasType(types []string, want string) bool {
	for _, t := range types {
		if t == want {
			return true
		}
	}
	return false
}

// itemOr404 is itemOr404(req, res, user, action): the item, or the answer to send.
func itemOr404(r *web.Request, user core.Obj, action string) (core.Obj, *web.Response) {
	id := r.PathValue("id")
	if !ItemIDRe.MatchString(id) {
		return nil, core.NotFound(r)
	}
	it := Default().Get(id)
	if it == nil {
		return nil, core.JSON(404, noSuchItem)
	}
	if res := can(user, action, core.Obj{"item": it}); !res.OK {
		return nil, refuse(res)
	}
	if core.Str(it, "status") == "removed" && action != "library:read" {
		return nil, core.JSON(404, noSuchItem)
	}
	return it, nil
}

// mediaFile is one file a payload names, as the stored file really is.
type mediaFile struct {
	hash, path, ext string
	size            int64
}

var extMime = map[string]string{
	"jpg": "image/jpeg", "png": "image/png", "webp": "image/webp", "gif": "image/gif",
	"mp4": "video/mp4", "mov": "video/quicktime", "webm": "video/webm", "wav": "audio/wav",
}

var kindOfMime = map[string]string{
	"image/jpeg": "image", "image/png": "image", "image/webp": "image", "image/gif": "gif",
	"video/mp4": "video", "video/quicktime": "video", "video/webm": "video", "audio/wav": "audio",
}

// What one person's item may be shared as, beside the per-kind caps: sounds are sounds, a profile
// picture is one small still, and so on.
var kindsFor = map[string][]string{
	"sound": {"audio"}, "exercise": {"image", "gif", "video"}, "avatar": {"image"},
	"photo": {"image", "gif", "video"}, "progress": {"image"}, "formvideo": {"video", "image"},
}

// checkMedia is checkMedia(res, user, type, payload): every file the payload names, checked against
// the owner's uploads, the type this item may carry, the sharing caps, metadata and the blocklist.
// A non-nil response is the answer to send; a non-nil error is a LibraryError.
func checkMedia(user core.Obj, cfg Config, typ string, payload core.Obj) ([]mediaFile, *web.Response, error) {
	st := Default()
	store := media.Default()
	missing := []string{}
	files := []mediaFile{}
	for _, ref := range RefObjects(payload) {
		hash := core.Str(ref, "hash")
		if st.Blocked(hash) {
			msg := "that file cannot be shared on this server"
			if st.FromCatalogue(hash) {
				msg = "that is part of the built-in exercise library, which is licensed and can never be shared"
			}
			return nil, nil, &LibraryError{Status: 422, Code: "media-blocked", Message: msg}
		}
		f := store.File(core.Str(user, "id"), hash)
		if f == nil {
			if !hasString(missing, hash) {
				missing = append(missing, hash)
			}
			continue
		}
		mime := f.Mime
		kind := kindOfMime[mime]
		sameFamily := core.Str(ref, "mime") == mime ||
			(kindOfMime[core.Str(ref, "mime")] == "video" && kind == "video" && mime != "video/webm")
		if !sameFamily {
			return nil, nil, &LibraryError{Status: 422, Code: "media-type", Message: "that file is not what the item says it is"}
		}
		allowed := kindsFor[typ]
		if allowed == nil {
			allowed = []string{"image", "gif", "video"}
		}
		if !core.Truthy(ref["poster"]) && !hasString(allowed, kind) {
			return nil, nil, &LibraryError{Status: 422, Code: "media-type", Message: "that kind of file does not go with this item"}
		}
		capMB := cfg.ImageMB
		switch {
		case typ == "avatar":
			capMB = cfg.AvatarKB / 1024
		case kind == "video":
			capMB = cfg.VideoMB
		case kind == "gif":
			capMB = cfg.GifMB
		case kind == "audio":
			capMB = cfg.SoundMB
		}
		if float64(f.Size) > capMB*mb {
			return nil, nil, &LibraryError{Status: 413, Code: "media-too-large",
				Message: "that file is too big to share", Extra: core.Obj{"maxMB": capMB}}
		}
		if err := CheckShareable(f.Path, mime, f.Size, cfg.SoundSec); err != nil {
			return nil, nil, err
		}
		ref["size"] = float64(f.Size) // the stored file is the truth, whatever the device said
		files = append(files, mediaFile{hash: hash, path: f.Path, ext: f.Ext, size: f.Size})
	}
	if len(missing) > 0 {
		return nil, core.JSON(409, core.Obj{"error": "upload these files first", "code": "media-missing", "missing": missing}), nil
	}
	return files, nil, nil
}

// quotaOk is quotaOk(user, files, except): would these files fit the person's sharing space?
func quotaOk(user core.Obj, cfg Config, files []mediaFile, except string) bool {
	if cfg.QuotaMB == 0 {
		return true
	}
	have := map[string]bool{}
	for _, it := range core.Records(Default().All()) {
		if core.Str(it, "owner") != core.Str(user, "id") || core.Str(it, "id") == except {
			continue
		}
		if st := core.Str(it, "status"); st == "removed" || st == "withdrawn" {
			continue
		}
		for _, h := range core.List(it, "media") {
			if s, ok := h.(string); ok {
				have[s] = true
			}
		}
	}
	extra := int64(0)
	for _, f := range files {
		if !have[f.hash] {
			extra += f.size
		}
	}
	return float64(Default().BytesOf(core.Str(user, "id")))+float64(extra) <= cfg.QuotaMB*mb
}

// startStatus is startStatus(type): whether a new item is visible at once or waits for review.
func startStatus(typ string, cfg Config) string {
	if hasType(PersonalTypes, typ) || cfg.Review {
		return "pending"
	}
	return "live"
}

// logAppend is log.append inside the JS's try/catch: the log is a record, not a gate.
func logAppend(uid string, ev sharelog.Event) {
	if ShareLog == nil {
		return
	}
	ShareLog.Append(uid, ev)
}

// listShared is GET /api/shared: browse, search, page.
func listShared(r *web.Request, user core.Obj, cfg Config) (*web.Response, error) {
	q := r.URL.Query()
	typ := q.Get("type")
	words := []string{}
	for _, w := range strings.Split(strings.ToLower(CleanText(q.Get("q"), 80, false)), " ") {
		if w != "" {
			words = append(words, w)
		}
	}
	langs := []string{}
	for _, s := range strings.Split(q.Get("lang"), ",") {
		if s = strings.TrimSpace(s); langRe.MatchString(s) {
			langs = append(langs, s)
		}
	}
	popular := q.Get("sort") == "popular"
	mineOnly := q.Get("mine") == "1"
	gym := q.Get("gym")
	exID := q.Get("ex")
	cursor := jsParseInt(q.Get("cursor"))

	rows := core.Arr{}
	for _, iv := range Default().All() {
		it, ok := iv.(core.Obj)
		if !ok {
			continue
		}
		owner := core.Str(it, "owner")
		mine := owner == core.Str(user, "id")
		if typ != "" && core.Str(it, "type") != typ {
			continue
		}
		if exID != "" && (core.Str(it, "type") != "tip" || core.Str(core.Sub(it, "payload"), "exId") != exID) {
			continue
		}
		if !hasType(cfg.Types, core.Str(it, "type")) && !mine {
			continue
		}
		if mineOnly {
			if !mine {
				continue
			}
		} else if core.Str(it, "status") != "live" && !mine {
			continue
		}
		if core.Str(it, "status") == "removed" && !mine {
			continue
		}
		if gym != "" {
			want := gym
			if gym == "server" {
				want = ""
			}
			if core.Str(it, "gymId") != want {
				continue
			}
		}
		if len(langs) > 0 && !mine {
			hit := false
			lang := core.Str(it, "lang")
			if lang == "" {
				lang = "en"
			}
			for _, l := range langs {
				if strings.Split(lang, "-")[0] == strings.Split(l, "-")[0] {
					hit = true
					break
				}
			}
			if !hit {
				continue
			}
		}
		if !can(user, "library:read", core.Obj{"item": it}).OK {
			continue
		}
		if len(words) > 0 {
			hay := SearchTextOf(it)
			all := true
			for _, w := range words {
				if !strings.Contains(hay, w) {
					all = false
					break
				}
			}
			if !all {
				continue
			}
		}
		rows = append(rows, it)
	}
	sort.SliceStable(rows, func(i, j int) bool {
		a, b := rows[i].(core.Obj), rows[j].(core.Obj)
		if popular {
			ai, bi := core.Num(core.Sub(a, "stats"), "imports"), core.Num(core.Sub(b, "stats"), "imports")
			if ai != bi {
				return bi < ai
			}
			return core.Num(b, "createdAt") < core.Num(a, "createdAt")
		}
		return stampOf(b) < stampOf(a)
	})
	end := cursor + page
	if end > len(rows) {
		end = len(rows)
	}
	if cursor > len(rows) {
		cursor = len(rows)
	}
	items := core.Arr{}
	for _, iv := range rows[cursor:end] {
		items = append(items, forClient(iv.(core.Obj), user, false))
	}
	var next any
	if cursor+page < len(rows) {
		next = strconv.Itoa(cursor + page)
	}
	return core.JSON(200, core.Obj{"items": items, "next": next, "total": len(rows)}), nil
}

// stampOf is (it.updatedAt || it.createdAt), the order the new sort uses.
func stampOf(it core.Obj) float64 {
	if n := core.Num(it, "updatedAt"); n != 0 {
		return n
	}
	return core.Num(it, "createdAt")
}

// jsParseInt is Math.max(0, parseInt(s, 10) || 0): leading whitespace and a sign, then digits.
func jsParseInt(s string) int {
	s = strings.TrimSpace(s)
	i := 0
	negative := false
	if i < len(s) && (s[i] == '+' || s[i] == '-') {
		negative = s[i] == '-'
		i++
	}
	start := i
	for i < len(s) && s[i] >= '0' && s[i] <= '9' {
		i++
	}
	if i == start || negative {
		return 0
	}
	f, err := strconv.ParseFloat(s[start:i], 64)
	if err != nil {
		return 1 << 30 // parseInt of a number too big: slice() answers an empty page
	}
	if f > 1<<30 {
		return 1 << 30
	}
	return int(f)
}

// numFromString is Number(s): "" is 0, anything that is not a whole number is NaN.
func numFromString(s string) float64 {
	s = strings.TrimSpace(s)
	if s == "" {
		return 0
	}
	n, err := strconv.ParseFloat(s, 64)
	if err != nil {
		return math.NaN()
	}
	return n
}

// jsNumberAny is Number(v) for a decoded JSON value.
func jsNumberAny(v any) float64 {
	switch x := v.(type) {
	case float64:
		return x
	case string:
		return numFromString(x)
	case bool:
		if x {
			return 1
		}
		return 0
	case nil:
		return 0
	}
	return math.NaN()
}

// hasString reports whether a []string holds want.
func hasString(list []string, want string) bool {
	for _, s := range list {
		if s == want {
			return true
		}
	}
	return false
}

// getShared is GET /api/shared/{id}: one item, in full.
func getShared(r *web.Request, user core.Obj, cfg Config) (*web.Response, error) {
	it, res := itemOr404(r, user, "library:read")
	if res != nil {
		return res, nil
	}
	return core.JSON(200, core.Obj{"item": forClient(it, user, true)}), nil
}

// publish is POST /api/shared: share one of your own things, after the tick.
func publish(r *web.Request, user core.Obj, cfg Config) (*web.Response, error) {
	body, err := core.ReadBody(r, false)
	if err != nil {
		return nil, err
	}
	var gymID any
	if g := core.Str(body, "gymId"); g != "" {
		gymID = g
	}
	if res := can(user, "library:publish", core.Obj{"gymId": gymID}); !res.OK {
		return refuse(res), nil
	}
	typ := core.Text(body["type"])
	if !hasType(cfg.Types, typ) {
		return core.JSON(400, core.Obj{"error": "that kind of item is not shared on this server", "code": "type-off"}), nil
	}
	c := core.Sub(body, "consent")
	if c == nil || !core.Bool(c, "own") {
		return core.JSON(400, core.Obj{"error": "tick that it is yours to share", "code": "consent-own"}), nil
	}
	if !consent.ConsentCurrent("library", c) {
		return core.JSON(409, core.Obj{"error": "the consent text changed, please read it again",
			"code": "consent-outdated", "consent": consent.CurrentConsent("library")}), nil
	}
	payload, err := CleanPayload(typ, body["payload"])
	if err != nil {
		return nil, err
	}
	mine := 0
	for _, it := range core.Records(Default().All()) {
		if core.Str(it, "owner") == core.Str(user, "id") && core.Str(it, "type") == typ {
			switch core.Str(it, "status") {
			case "live", "pending", "hidden":
				mine++
			}
		}
	}
	if typ != "avatar" && mine >= cfg.PerType {
		return core.JSON(409, core.Obj{"error": "you shared the most this server takes of these",
			"code": "too-many", "max": cfg.PerType}), nil
	}
	files, res, err := checkMedia(user, cfg, typ, payload)
	if err != nil {
		return nil, err
	}
	if res != nil {
		return res, nil
	}
	if !quotaOk(user, cfg, files, "") {
		return core.JSON(413, core.Obj{"error": "your space for shared things is full",
			"code": "quota", "quotaMB": cfg.QuotaMB}), nil
	}
	store := Default()
	for _, f := range files {
		if err := store.Put(f.hash, f.path, f.ext); err != nil {
			return nil, err
		}
	}
	t := core.NowMs()
	id := NewItemId()
	title := CleanText(body["title"], Text.Title, false)
	if title == "" {
		title = CleanText(payload["name"], Text.Title, false)
	}
	if title == "" {
		title = CleanText(core.Sub(payload, "ex")["n"], Text.Title, false)
	}
	if title == "" {
		title = CleanText(payload["exName"], Text.Title, false)
	}
	if title == "" {
		title = "Untitled"
	}
	src := any(nil)
	if s := core.Str(body, "src"); srcRe.MatchString(s) {
		src = s
	}
	item := core.Obj{
		"id": id, "type": typ, "gymId": gymID, "owner": core.Str(user, "id"), "src": src,
		"title": title, "desc": CleanText(body["desc"], Text.Desc, true), "lang": CleanLang(body["lang"]),
		"payload": payload, "media": stringsToArr(RefsOf(payload)), "version": float64(1), "rev": float64(1),
		"status": startStatus(typ, cfg), "createdAt": t, "updatedAt": t,
		"consent": consent.ConsentRecord(consent.RecordInput{
			Kind: "library", MemberID: core.Str(user, "id"), SubjectID: id, Lang: core.Str(body, "lang"), Now: t,
		}),
		"stats": core.Obj{"imports": float64(0)}, "importers": core.Arr{}, "reports": core.Arr{}, "mod": nil,
	}
	// One profile picture per person: a new one replaces the one shared before.
	if typ == "avatar" {
		store.Batch(func(items core.Arr) {
			for _, it := range core.Records(items) {
				if core.Str(it, "owner") == core.Str(user, "id") && core.Str(it, "type") == "avatar" {
					if st := core.Str(it, "status"); st != "removed" && st != "withdrawn" {
						it["status"] = "withdrawn"
						it["updatedAt"] = t
					}
				}
			}
		})
	}
	item = store.Add(item)
	logAppend(core.Str(user, "id"), sharelog.Event{Ev: "library.publish", Msg: typ + ": " + title})
	msg := typ + " " + id
	if core.Str(item, "status") == "pending" {
		msg += " (review)"
	}
	core.Audit(r, "shared.publish", core.Obj{"user": user, "msg": msg})
	return core.JSON(201, core.Obj{"id": id, "status": item["status"], "item": forClient(item, user, true)}), nil
}

var srcRe = regexp.MustCompile(`^[A-Za-z0-9_.:-]{1,80}$`)

// edit is PATCH /api/shared/{id}: a new title, description or version, against the rev the editor
// saw (If-Match, or `rev` in the body).
func edit(r *web.Request, user core.Obj, cfg Config) (*web.Response, error) {
	body, err := core.ReadBody(r, false)
	if err != nil {
		return nil, err
	}
	it, res := itemOr404(r, user, "library:edit")
	if res != nil {
		return res, nil
	}
	if core.Str(it, "status") == "withdrawn" {
		return core.JSON(409, core.Obj{"error": "that is not shared any more", "code": "withdrawn"}), nil
	}
	want := math.NaN()
	// Number(header ?? body.rev): a header that is present decides, even when it is empty.
	if vals := r.Header.Values("If-Match"); len(vals) > 0 {
		want = numFromString(strings.Join(vals, ", "))
	} else if v, has := body["rev"]; has {
		want = jsNumberAny(v)
	}
	if math.IsNaN(want) || want != core.Num(it, "rev") {
		return core.JSON(412, core.Obj{"error": "someone changed it in the meantime",
			"code": "rev-mismatch", "rev": it["rev"]}), nil
	}
	var next core.Obj
	files := []mediaFile{}
	if v, has := body["payload"]; has {
		next, err = CleanPayload(core.Str(it, "type"), v)
		if err != nil {
			return nil, err
		}
		files, res, err = checkMedia(user, cfg, core.Str(it, "type"), next)
		if err != nil {
			return nil, err
		}
		if res != nil {
			return res, nil
		}
		if !quotaOk(user, cfg, files, core.Str(it, "id")) {
			return core.JSON(413, core.Obj{"error": "your space for shared things is full",
				"code": "quota", "quotaMB": cfg.QuotaMB}), nil
		}
		for _, f := range files {
			if err := Default().Put(f.hash, f.path, f.ext); err != nil {
				return nil, err
			}
		}
	}
	t := core.NowMs()
	Default().Update(core.Str(it, "id"), func(x core.Obj) {
		if s, ok := body["title"].(string); ok {
			if v := CleanText(s, Text.Title, false); v != "" {
				x["title"] = v
			}
		}
		if s, ok := body["desc"].(string); ok {
			x["desc"] = CleanText(s, Text.Desc, true)
		}
		if s, ok := body["lang"].(string); ok {
			x["lang"] = CleanLang(s)
		}
		if next != nil {
			x["payload"] = next
			x["media"] = stringsToArr(RefsOf(next))
			x["version"] = core.Num(x, "version") + 1
			// A new version on a reviewed server is looked at again; a hidden one stays hidden.
			if core.Str(x, "status") == "live" && startStatus(core.Str(x, "type"), cfg) == "pending" {
				x["status"] = "pending"
			}
		}
		x["rev"] = core.Num(x, "rev") + 1
		x["updatedAt"] = t
	})
	core.Audit(r, "shared.edit", core.Obj{"user": user,
		"msg": core.Str(it, "id") + " v" + strconv.Itoa(int(core.Num(it, "version")))})
	return core.JSON(200, core.Obj{"rev": it["rev"], "version": it["version"],
		"status": it["status"], "item": forClient(it, user, true)}), nil
}

func stringsToArr(list []string) core.Arr {
	out := make(core.Arr, 0, len(list))
	for _, s := range list {
		out = append(out, s)
	}
	return out
}

// withdraw is DELETE /api/shared/{id}: stop sharing. Copies people took stay theirs.
func withdraw(r *web.Request, user core.Obj, cfg Config) (*web.Response, error) {
	if _, err := core.ReadBody(r, false); err != nil {
		return nil, err
	}
	it, res := itemOr404(r, user, "library:edit")
	if res != nil {
		return res, nil
	}
	if core.Str(it, "status") != "withdrawn" {
		Default().Update(core.Str(it, "id"), func(x core.Obj) {
			x["status"] = "withdrawn"
			x["updatedAt"] = core.NowMs()
			x["rev"] = core.Num(x, "rev") + 1
		})
		logAppend(core.Str(user, "id"), sharelog.Event{Ev: "library.withdraw",
			Msg: core.Str(it, "type") + ": " + core.Str(it, "title")})
		core.Audit(r, "shared.withdraw", core.Obj{"user": user, "msg": it["id"]})
	}
	return core.JSON(200, core.Obj{"status": "withdrawn"}), nil
}

// importItem is POST /api/shared/{id}/import: the files go into the importer's own folder, against
// their own quota; from then on the copy is theirs, and stays when the original stops being shared.
func importItem(r *web.Request, user core.Obj, cfg Config) (*web.Response, error) {
	if _, err := core.ReadBody(r, false); err != nil {
		return nil, err
	}
	it, res := itemOr404(r, user, "library:import")
	if res != nil {
		return res, nil
	}
	// A face or a body is there to be looked at, never taken home.
	if core.Str(it, "type") == "avatar" || hasType(PersonalTypes, core.Str(it, "type")) {
		return core.JSON(403, core.Obj{"error": "this one is only to look at", "code": "not-importable"}), nil
	}
	store := Default()
	mediaStore := media.Default()
	uid := core.Str(user, "id")
	copied := core.Arr{}
	made := []string{}
	// `copies`: what an import of this item really put in their folder, over every version. An
	// admin removal takes only those, never a file they had already. Older importers have none.
	// Saved before a failed import returns, so a retry still knows which files the import made.
	keep := func() {
		importers := core.List(it, "importers")
		first := !containsAny(importers, uid)
		copies, _ := it["copies"].(core.Obj)
		mine, hasMine := copies[uid].([]any)
		needs := first
		if hasMine && !needs {
			for _, h := range made {
				if !containsAny(core.Arr(mine), h) {
					needs = true
					break
				}
			}
		}
		if core.Str(it, "owner") == uid || !needs {
			return
		}
		store.Update(core.Str(it, "id"), func(x core.Obj) {
			if first {
				x["importers"] = append(core.List(x, "importers"), uid)
				x["stats"] = core.Obj{"imports": core.Num(core.Sub(x, "stats"), "imports") + 1}
			}
			union := core.Arr{}
			for _, h := range mine {
				if !containsAny(union, core.Text(h)) {
					union = append(union, h)
				}
			}
			for _, h := range made {
				if !containsAny(union, h) {
					union = append(union, h)
				}
			}
			all, _ := x["copies"].(core.Obj)
			if all == nil {
				all = core.Obj{}
			}
			all[uid] = union
			x["copies"] = all
		})
	}
	for _, hv := range core.List(it, "media") {
		h, _ := hv.(string)
		if store.Blocked(h) {
			continue
		}
		f, ok := store.File(h)
		if !ok {
			continue
		}
		adopted, err := mediaStore.Adopt(uid, h, f.Path, f.Ext)
		if err != nil {
			if len(made) > 0 {
				keep()
			}
			return nil, err
		}
		if !adopted.Existed {
			made = append(made, h)
		}
		copied = append(copied, h)
	}
	keep()
	owner := core.UserByID(core.Str(it, "owner"))
	orig := origin.OriginFor(origin.OriginInput{
		Kind: "library", ID: core.Str(it, "id"), Version: core.Num(it, "version"),
		By: core.Str(owner, "name"), Server: core.Origin,
	})
	return core.JSON(200, core.Obj{
		"payload": it["payload"], "media": copied, "type": it["type"], "title": it["title"],
		"origin": orig, "item": forClient(it, user, true),
	}), nil
}

// sharedMedia is GET /api/shared/media/{hash}: the bytes of a file a visible item names, the
// preview before an import.
func sharedMedia(r *web.Request, user core.Obj, cfg Config) (*web.Response, error) {
	h := r.PathValue("hash")
	store := Default()
	if !media.HashRe.MatchString(h) || store.Blocked(h) {
		return core.JSON(404, core.Obj{"error": "no such file", "code": "media-missing"}), nil
	}
	seen := false
	for _, it := range core.Records(store.All()) {
		if !containsString(core.List(it, "media"), h) || core.Str(it, "status") == "removed" {
			continue
		}
		if !can(user, "library:read", core.Obj{"item": it}).OK {
			continue
		}
		if core.Str(it, "status") == "live" || core.Str(it, "owner") == core.Str(user, "id") || core.IsAdmin(user) {
			seen = true
			break
		}
	}
	if !seen {
		return core.JSON(404, core.Obj{"error": "no such file", "code": "media-missing"}), nil
	}
	f, ok := store.File(h)
	if !ok {
		return core.JSON(404, core.Obj{"error": "no such file", "code": "media-missing"}), nil
	}
	return SendMediaFile(f.Path, f.Ext, extMime[f.Ext], h), nil
}

func stringsOf(list core.Arr) []string {
	out := make([]string, 0, len(list))
	for _, v := range list {
		if s, ok := v.(string); ok {
			out = append(out, s)
		}
	}
	return out
}

// report is POST /api/shared/{id}/report: never your own, once per person, a reason from the list.
func report(r *web.Request, user core.Obj, cfg Config) (*web.Response, error) {
	body, err := core.ReadBody(r, false)
	if err != nil {
		return nil, err
	}
	it, res := itemOr404(r, user, "library:read")
	if res != nil {
		return res, nil
	}
	if core.Str(it, "owner") == core.Str(user, "id") {
		return core.JSON(403, core.Obj{"error": "that one is yours", "code": "own-item"}), nil
	}
	if st := core.Str(it, "status"); st == "removed" || st == "withdrawn" {
		return core.JSON(404, noSuchItem), nil
	}
	reason := ""
	if s, ok := body["reason"].(string); ok && hasType(ReportReasons, s) {
		reason = s
	}
	if reason == "" {
		return core.JSON(400, core.Obj{"error": "pick a reason", "code": "bad-reason", "reasons": ReportReasons}), nil
	}
	for _, rv := range core.Records(it["reports"]) {
		if core.Str(rv, "by") == core.Str(user, "id") {
			return core.JSON(409, core.Obj{"error": "you reported this already", "code": "already-reported"}), nil
		}
	}
	note := CleanText(body["note"], Text.Note, true)
	hidden := false
	Default().Update(core.Str(it, "id"), func(x core.Obj) {
		x["reports"] = append(core.List(x, "reports"), core.Obj{
			"by": core.Str(user, "id"), "reason": reason, "note": note, "at": core.NowMs(),
		})
		hidden = AutoHide(x, cfg)
	})
	core.Audit(r, "shared.report", core.Obj{"user": user, "msg": core.Str(it, "id") + " " + reason})
	if hidden {
		core.Audit(r, "shared.autohide", core.Obj{"user": user, "msg": core.Str(it, "id") + " " + reason})
	}
	return core.JSON(200, core.Obj{"ok": true, "status": it["status"]}), nil
}

// SendMediaFile is sendMediaFile(res, f, hash) (server.js keeps it in server.js and hands it to
// both the media routes and the library). It lives here because mediaroutes imports this package
// for Wire, and the other direction would be an import cycle.
//
// The headers are the point: the bytes were chosen by a user, so the answer must never be
// something a browser would run. The Content-Type comes from the sniffed extension (never text/*
// or SVG), nosniff stops a browser second-guessing it, the sandbox CSP neuters it even if opened
// as a page, CORP keeps other sites from embedding it, and no-store keeps a copy out of the HTTP
// cache — the app's own media store is the only client cache, and an HTTP-cache copy would outlive
// the sign-out purge. No Range and no ETag: nothing asks.
func SendMediaFile(path, ext, mime, hash string) *web.Response {
	fd, err := os.Open(path)
	if err != nil {
		// swept between the lookup and here
		return core.Fail(media.NewError(404, "media-missing", nil, nil))
	}
	st, err := fd.Stat()
	if err != nil {
		fd.Close()
		return core.Fail(media.NewError(404, "media-missing", nil, nil))
	}
	res := web.Stream(func(w io.Writer) error {
		defer fd.Close()
		_, _ = io.Copy(w, fd)
		return nil // the client went away mid-download; nothing left to answer
	})
	res.Status = 200
	res.Header.Set("Content-Type", mime)
	res.Header.Set("Content-Length", strconv.FormatInt(st.Size(), 10))
	res.Header.Set("Cache-Control", "private, no-store")
	res.Header.Set("X-Content-Type-Options", "nosniff")
	res.Header.Set("Content-Security-Policy", "default-src 'none'; sandbox")
	res.Header.Set("Cross-Origin-Resource-Policy", "same-origin")
	res.Header.Set("Content-Disposition", `inline; filename="`+hash+"."+ext+`"`)
	res.Header.Set("X-Robots-Tag", "noindex")
	// The paired phone reads the length before the body to refuse an oversized answer; it is
	// CORS-safelisted already, this only spells it out for older WebViews.
	res.Header.Set("Access-Control-Expose-Headers", "Content-Length")
	return res
}
