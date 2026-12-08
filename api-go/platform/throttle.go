// The sign-in throttle (server.js 1187-1322).
//
// Three counts:
//
//	AUTH_BURST     every request to a counted route, 60 a minute per address.
//	ADDR_FAILS     wrong answers per address and per kind: 20 free, then a pause of 30 s that
//	               doubles up to 15 min.
//	ACCOUNT_FAILS  wrong passwords per account, whoever sends them: 5 free, then 1 min doubling
//	               up to 1 h, forgotten after a day without one or on the next success. This is
//	               the one that protects a password: an address is cheap to change, an account is
//	               not.
//
// Passkey sign-in, passkey registration and phone pairing stay out of it: nothing there is worth
// guessing, and behind a proxy that hands the API one address for every visitor a per-address
// count on them would let one stranger pause everybody's way in. Their failures are still
// audited, but only a few per address a minute (AuditFail), so a flood of junk cannot push
// everything else out of the log.

package platform

import (
	"fmt"
	"strconv"
	"strings"

	"go.laravel.com/web"

	"app/core"
	"app/netguard"
	"app/ratelimit"
)

// The counters are built at start (initThrottles), fresh for each app a test builds.
var (
	AUTH_BURST     *ratelimit.Window
	ADDR_FAILS     *ratelimit.Backoff
	ACCOUNT_FAILS  *ratelimit.Backoff
	FAIL_AUDIT     *ratelimit.Window
	FAIL_AUDIT_ALL *ratelimit.Window
)

func initThrottles() {
	AUTH_BURST = ratelimit.NewWindow(ratelimit.WindowOptions{Max: 60, WindowMs: 60000})
	ADDR_FAILS = ratelimit.NewBackoff(ratelimit.BackoffOptions{Free: 20, BaseMs: 30000, MaxMs: 15 * 60000, ForgetMs: 3600000})
	ACCOUNT_FAILS = ratelimit.NewBackoff(ratelimit.BackoffOptions{
		Free: 5, BaseMs: 60000, MaxMs: 3600000, ForgetMs: 24 * 3600000,
		// At most one per profile with a password, so this cannot grow without bound.
		Keep: func(k string) bool {
			return strings.HasPrefix(k, "acct:") && HasPassword(core.UserByID(strings.TrimPrefix(k, "acct:")))
		},
	})
	// A failure on a route anyone can call without a session is audited, but only the first few
	// per address and event a minute, and only so many from everybody together.
	FAIL_AUDIT = ratelimit.NewWindow(ratelimit.WindowOptions{Max: 10, WindowMs: 60000})
	FAIL_AUDIT_ALL = ratelimit.NewWindow(ratelimit.WindowOptions{Max: 120, WindowMs: 60000})
}

// Throttled maps a route to the kind of failure it can count. An empty kind spends only the burst
// budget (the JS `null`).
var Throttled = map[string]string{
	"POST /api/login/password": "password", "POST /api/login/password-reset": "password",
	"POST /api/register/password": "signup",
	"POST /api/account/password":  "password", "DELETE /api/account/password": "",
	// Setting an e-mail only spends the budget and asks the address's e-mail pause; an address
	// already in use counts against it (POST /api/account/email).
	"POST /api/account/email": "email", "DELETE /api/account/email": "",
	// Redeeming a device link. Adding or removing a passkey and making a link only spend the
	// budget: the password that may prove them counts its own failures (PasswordAttempt).
	"POST /api/device-link/options": "link", "POST /api/device-link/verify": "link",
	"POST /api/account/passkeys/options": "", "POST /api/account/device-link": "",
	// Pairing a phone: the same, for the password that may prove it.
	"POST /api/pair/create": "",
	// A watch's pairing code: a wrong one counts like a wrong device link.
	"POST /api/watch/redeem": "watch", "POST /api/watch/pair": "",
	"DELETE /api/account/passkeys": "",
	// Deleting the account: the same, for the password that may prove it.
	"POST /api/account/delete": "",
}

// Throttle is the dispatcher check, after the origin check so a forged request spends nobody's
// budget. It is a core.BeforeHandler: a non-nil answer is sent instead of the handler's.
func Throttle(r *web.Request, key string) *web.Response {
	kind, counted := Throttled[key]
	if !counted || AUTH_BURST == nil {
		return nil
	}
	addr := LimitAddress(r)
	wait := AUTH_BURST.Take(addr)
	if wait == 0 && kind != "" {
		wait = ADDR_FAILS.RetryAfter(kind + "|" + addr)
	}
	if wait > 0 {
		return TooMany(wait)
	}
	return nil
}

// LimitAddress is which address the throttle counts against. Unlike ClientIP, which only labels a
// log line, this decides who is refused, so a header is believed only when TRUST_PROXY says the
// API sits behind a proxy that sets it. An IPv6 client is counted by its /64, which is what one
// household or one VPS is handed.
func LimitAddress(r *web.Request) string {
	sock := ""
	if r != nil {
		sock = socketHost(r)
	}
	raw := sock
	if core.TrustProxy && r != nil {
		var xff []string
		for _, v := range strings.Split(r.Header.Get("X-Forwarded-For"), ",") {
			if v = strings.TrimSpace(v); v != "" {
				xff = append(xff, v)
			}
		}
		raw = strings.TrimSpace(r.Header.Get("Cf-Connecting-Ip"))
		if raw == "" && len(xff) > 0 {
			raw = xff[len(xff)-1] // the trusted proxy's own entry; before it is what the client claimed
		}
		if raw == "" {
			raw = strings.TrimSpace(r.Header.Get("X-Real-Ip"))
		}
		if raw == "" {
			raw = sock
		}
	}
	raw = strings.Trim(raw, "[]")
	if g := netguard.IPv6Groups(strings.ToLower(raw)); g != nil {
		if g[0] == 0 && g[1] == 0 && g[2] == 0 && g[3] == 0 && g[4] == 0 && g[5] == 0xffff {
			return fmt.Sprintf("%d.%d.%d.%d", g[6]>>8, g[6]&255, g[7]>>8, g[7]&255)
		}
		return fmt.Sprintf("%x:%x:%x:%x::/64", g[0], g[1], g[2], g[3])
	}
	if ipv4Shape.MatchString(raw) {
		return raw
	}
	return "unknown"
}

// TooMany is the 429 with the pause in Retry-After and in the body.
func TooMany(secs int) *web.Response {
	return core.JSON(429,
		core.Obj{"error": "too many attempts, try again later", "code": "locked", "retryAfter": float64(secs)},
		map[string]string{"Retry-After": strconv.Itoa(secs)})
}

// AddressPaused answers 429 when the caller's address is paused for kind, else nil. A route asks
// this again right before the check it guards, with no await in between: the dispatcher asked
// before the body was read, and requests sent at once all pass that one together.
func AddressPaused(r *web.Request, kind string) *web.Response {
	if ADDR_FAILS == nil {
		return nil
	}
	if wait := ADDR_FAILS.RetryAfter(kind + "|" + LimitAddress(r)); wait > 0 {
		return TooMany(wait)
	}
	return nil
}

// StrikeAddress is one wrong answer against the caller's address. The pause it starts, if any, is
// recorded once, not every refused request after it.
func StrikeAddress(r *web.Request, kind string) {
	if ADDR_FAILS == nil {
		return
	}
	if ADDR_FAILS.Fail(kind+"|"+LimitAddress(r)) > 0 {
		Audit(r, "auth.throttled", core.Obj{"ok": false, "msg": kind})
	}
}

// AuditFail drops a log row that says the same thing as the ten before it. Nobody is refused
// anything here: what is dropped is a row.
func AuditFail(r *web.Request, ev string, f core.Obj) {
	if FAIL_AUDIT == nil {
		Audit(r, ev, f)
		return
	}
	if FAIL_AUDIT.Take(ev+"|"+LimitAddress(r)) != 0 || FAIL_AUDIT_ALL.Take(ev) != 0 {
		return
	}
	Audit(r, ev, f)
}

func sweepThrottles() {
	if AUTH_BURST == nil {
		return
	}
	AUTH_BURST.Sweep()
	ADDR_FAILS.Sweep()
	ACCOUNT_FAILS.Sweep()
	FAIL_AUDIT.Sweep()
	FAIL_AUDIT_ALL.Sweep()
}
