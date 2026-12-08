// Package mediaroutes is server.js's media routes (server.js ~2200-2339): the upload, the
// download, what the server is missing and "reset everything". The store itself is app/media; this
// package only adds the session, the per-profile budgets, the account header check and the
// headers a stored file is served with (library.SendMediaFile, shared with the community library).
package mediaroutes

import (
	"math"
	"strconv"
	"strings"
	"time"

	"go.laravel.com/routing"
	"go.laravel.com/web"

	"app/core"
	"app/library"
	"app/media"
	"app/ratelimit"
	"app/services"
)

const hourMs = 3600000.0

// accountHeader is GHSA-699c-6p5r-q574: the account a device means a media request for. A sync
// started under A that is still sending after this browser signed in as B (another tab) must not
// land in B's folder. Without the header (an older app) the session alone decides.
const accountHeader = "X-OpenGym-Account"

var (
	// The hourly budgets: per profile, not per address (every upload is signed in, and behind a
	// proxy one address can be a whole household).
	burst  *ratelimit.Window
	sweeps *ratelimit.Window
	// Uid -> until when its throttle has already been recorded, so a client hammering a closed
	// window writes one audit line per window, not one per request.
	noted = map[string]float64{}
)

func init() {
	core.OnStart(func() error {
		l := media.MediaLimits(nil)
		// The hourly budget is generous (an import of a backup re-uploads everything at once);
		// the two-in-flight cap in media.Store is what keeps one phone from holding many sockets.
		burst = ratelimit.NewWindow(ratelimit.WindowOptions{Max: l.UploadsPerHour, WindowMs: hourMs})
		// Deleting everything unreferenced is what "Reset everything" does; ten an hour is plenty.
		sweeps = ratelimit.NewWindow(ratelimit.WindowOptions{Max: 10, WindowMs: hourMs})
		noted = map[string]float64{}
		// server.js hands libraryRoutes the same one-of-each this instance built for the trainers.
		// services imports library, so library cannot import services: this package wires it, and
		// its start runs after services' (import order).
		library.Wire(services.Perms, services.Budgets, services.ShareLog)
		go func() {
			t := time.NewTicker(10 * time.Minute)
			defer t.Stop()
			for range t.C {
				core.Locked(func() {
					burst.Sweep()
					sweeps.Sweep()
					now := core.NowMs()
					for k, until := range noted {
						if until < now {
							delete(noted, k)
						}
					}
				})
			}
		}()
		return nil
	})
}

// Routes registers the media routes. MEDIA_UPLOADS=0 takes them all away, as server.js does.
func Routes(route *routing.Router) {
	if !media.Enabled() {
		return
	}
	core.Handle(route, "PUT /api/media/{hash}", upload)
	core.Handle(route, "GET /api/media/{hash}", download)
	core.Handle(route, "POST /api/media/missing", missing)
	core.Handle(route, "POST /api/media/sweep", sweep)
}

// wrongAccount is wrongAccount(req, user): a header that names an account that is not the session.
// Node joins repeated headers with ", ", which can never equal an id either.
func wrongAccount(r *web.Request, user core.Obj) bool {
	vals := r.Header.Values(accountHeader)
	if len(vals) == 0 {
		return false
	}
	want := strings.Join(vals, ", ")
	return want != "" && want != core.Str(user, "id")
}

var accountMismatch = core.Obj{"error": "signed in as another account now", "code": "account-mismatch"}

// mediaThrottle is mediaThrottle(req, user, win): the wait in seconds, or 0. It records one audit
// line per window rather than one per refused request.
func mediaThrottle(r *web.Request, user core.Obj, win *ratelimit.Window, msg string) *core.APIError {
	wait := win.Take(core.Str(user, "id"))
	if wait == 0 {
		return nil
	}
	uid := core.Str(user, "id")
	now := core.NowMs()
	if noted[uid] < now {
		noted[uid] = now + float64(wait)*1000
		core.Audit(r, "media.throttled", core.Obj{"ok": false, "user": user, "msg": msg})
	}
	return media.NewError(429, "locked", core.Obj{"retryAfter": wait}, map[string]string{"Retry-After": strconv.Itoa(wait)})
}

// upload is the raw bytes of one file, named by the sha256 the client computed. media.Store
// checks the hash, the magic bytes, the caps, the quota and the free disk; this route only adds
// the session and the hourly budget.
func upload(r *web.Request) *web.Response {
	store := media.Default()
	// A path that is not a hash is no media route at all, as server.js's dispatcher has it.
	hash := r.PathValue("hash")
	if !media.HashRe.MatchString(hash) {
		store.Discard(r)
		return core.NotFound(r)
	}
	user := core.ReadSession(r)
	if user == nil {
		store.Discard(r)
		return core.Err(401, "not signed in")
	}
	if wrongAccount(r, user) {
		store.Discard(r)
		return core.JSON(409, accountMismatch)
	}
	if err := mediaThrottle(r, user, burst, "upload"); err != nil {
		store.Discard(r)
		return core.Fail(err)
	}
	core.AllowSlowBody(r) // signed in and within its budget: the half hour, not BODY_TIMEOUT_MS
	// Receive streams a body, so it runs without core.Mu; it takes the lock around the shared
	// state itself.
	var rec media.Received
	var err error
	core.Yield(func() { rec, err = store.Receive(core.Str(user, "id"), hash, r) })
	if err != nil {
		return core.Fail(err)
	}
	return core.JSON(rec.Status, rec.Body)
}

// download is the bytes of one of the caller's own files. Another profile's file is exactly as
// missing as one that was never uploaded.
func download(r *web.Request) *web.Response {
	// A path that is not a hash is no media route at all, as server.js's dispatcher has it.
	hash := r.PathValue("hash")
	if !media.HashRe.MatchString(hash) {
		return core.NotFound(r)
	}
	user := core.ReadSession(r)
	if user == nil {
		return core.Err(401, "not signed in")
	}
	f := media.Default().File(core.Str(user, "id"), hash)
	if f == nil {
		return core.Fail(media.NewError(404, "media-missing", nil, nil))
	}
	return library.SendMediaFile(f.Path, f.Ext, f.Mime, hash)
}

// missing answers which of these the server does not have, so a device uploads only those.
func missing(r *web.Request) *web.Response {
	user := core.ReadSession(r)
	if user == nil {
		return core.Err(401, "not signed in")
	}
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	if wrongAccount(r, user) {
		return core.JSON(409, accountMismatch)
	}
	hashes, ok := body["hashes"].([]any)
	if !ok || len(hashes) > 1000 {
		return core.Fail(badHashes())
	}
	list := make([]string, 0, len(hashes))
	for _, h := range hashes {
		s, ok := h.(string)
		if !ok || !media.HashRe.MatchString(s) {
			return core.Fail(badHashes())
		}
		list = append(list, s)
	}
	return core.JSON(200, media.Default().Missing(core.Str(user, "id"), list))
}

func badHashes() *core.APIError {
	return media.NewError(400, "bad-request",
		core.Obj{"error": "hashes must be a list of at most 1000 lowercase sha256 hex strings"}, nil)
}

// sweep is "Reset everything": every file the caller's current state does not reference goes now,
// without the grace. A state that cannot be read removes nothing.
func sweep(r *web.Request) *web.Response {
	user := core.ReadSession(r)
	if user == nil {
		return core.Err(401, "not signed in")
	}
	if _, err := core.ReadBody(r, false); err != nil {
		return core.Fail(err)
	}
	if err := mediaThrottle(r, user, sweeps, "sweep"); err != nil {
		return core.Fail(err)
	}
	store := media.Default()
	uid := core.Str(user, "id")
	grace := 0.0
	res := store.Sweep(uid, &grace)
	msg := strconv.Itoa(res.Removed) + " file(s), " + fixed1(float64(res.FreedBytes)/1048576) + " MB"
	if res.Skipped {
		msg += ", state unreadable"
	}
	core.Audit(r, "media.sweep", core.Obj{"user": user, "msg": msg})
	return core.JSON(200, core.Obj{
		"removed": res.Removed, "freedBytes": res.FreedBytes, "usage": store.Usage(uid),
	})
}

// fixed1 is Number.toFixed(1).
func fixed1(n float64) string { return strconv.FormatFloat(math.Round(n*10)/10, 'f', 1, 64) }
