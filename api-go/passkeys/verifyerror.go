// Package passkeys holds the passkey credential records kept in db.json and the user-facing
// wording for WebAuthn verification errors.
package passkeys

import (
	"errors"
	"net"
	"net/url"
	"regexp"
	"strings"

	"app/core"

	"github.com/go-webauthn/webauthn/protocol"
)

// @simplewebauthn reports an RP_ID or origin mismatch as an opaque "Unexpected ..." string, and
// whoever reads it in the browser has no way to connect that to their .env. A misconfigured
// RP_ID/ORIGIN is the single most common self-hosting failure (see docs/SELF_HOSTING.md), so
// name both values back. Neither is a secret: one is the address bar, the other its hostname.
var misconfigured = regexp.MustCompile(`(?i)unexpected (rp id|authentication response origin|registration response origin)`)

// go-webauthn says the same thing in its own words; these are its two shapes.
const (
	gwOriginMismatch = "Error validating origin"
	gwRPIDMismatch   = "RP Hash mismatch"
)

// VerifyError is the user-facing sentence for a failed verification.
func VerifyError(e error, rpID, origin string) string {
	msg := messageOf(e)
	if !IsMisconfigured(e) {
		return "verification failed: " + msg
	}
	return msg + ". This server is configured with RP_ID=" + rpID + " and ORIGIN=" + origin +
		", and both must match the address you opened. See docs/SELF_HOSTING.md."
}

// IsMisconfigured: whether a verify error is that misconfiguration, so the route can say so with a
// `code` the app turns into a sentence in the user's language. Matches @simplewebauthn's message
// and the two go-webauthn errors that mean the same thing: the client data's origin
// ("Error validating origin") and the authenticator data's RP ID hash ("RP Hash mismatch").
func IsMisconfigured(e error) bool {
	if e == nil {
		return false
	}
	if misconfigured.MatchString(e.Error()) {
		return true
	}
	var pe *protocol.Error
	if errors.As(e, &pe) {
		return pe.Details == gwOriginMismatch || strings.HasPrefix(pe.DevInfo, gwRPIDMismatch)
	}
	return false
}

// messageOf is `String((e && e.message) || 'verification failed')`. protocol.Error's Error() is
// only its generic Details line, so its debug detail rides along: an RP ID mismatch is told apart
// from every other verification failure by nothing else.
func messageOf(e error) string {
	if e == nil {
		return "verification failed"
	}
	msg := e.Error()
	if msg == "" {
		return "verification failed"
	}
	var pe *protocol.Error
	if errors.As(e, &pe) && pe.DevInfo != "" {
		return msg + " (" + pe.DevInfo + ")"
	}
	return msg
}

// OriginHint is the log line for a write refused by the origin check. The usual cause is not an
// attack but an api service whose ORIGIN is not the address in the browser, so the line says which
// setting fixes it. Over plain http to a LAN address the browser sends no Sec-Fetch-Site (only
// trustworthy origins get one), and Origin is all there is to compare; when it is present the
// browser itself said the page is another site, and no ORIGIN fixes that. The Origin header is the
// caller's to choose, so it is printed escaped and cut short, never as a second line.
//
// An empty origin or site stands for an absent header (Node's undefined).
func OriginHint(key, origin, expected, site string) string {
	shown := "(none)"
	if origin != "" {
		shown = jsonText(cut(origin, 200))
	}
	head := "refused cross-origin " + key + ": origin=" + shown + " expected=" + expected
	if site != "" {
		return head + " (the browser says sec-fetch-site=" + jsonText(cut(site, 20)) +
			": open the app at its own address, where the web service proxies /api, not from another site)"
	}
	o, host, ok := originOf(origin)
	if !ok || o != strings.TrimRight(origin, "/") {
		return head
	}
	return head + ". If " + o + " is where you open openGym, set ORIGIN=" + o + " and RP_ID=" + host +
		" on the api service and restart it (docs/SELF_HOSTING.md)"
}

// originOf is `new URL(raw).origin` and its hostname, when raw is an http(s) address: JS drops a
// default port and lowercases the host, and this does the same. ok is false where new URL throws.
func originOf(raw string) (origin, host string, ok bool) {
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return "", "", false
	}
	host = strings.ToLower(u.Hostname())
	port := u.Port()
	name := host
	switch {
	case port != "" && !((u.Scheme == "http" && port == "80") || (u.Scheme == "https" && port == "443")):
		name = net.JoinHostPort(host, port)
	case strings.Contains(host, ":"):
		name = "[" + host + "]"
	}
	return u.Scheme + "://" + name, host, true
}

// cut is String(s).slice(0, n).
func cut(s string, n int) string {
	if r := []rune(s); len(r) > n {
		return string(r[:n])
	}
	return s
}

// jsonText is JSON.stringify(s): quoted and escaped, no HTML escaping.
func jsonText(s string) string {
	b, err := core.Marshal(s)
	if err != nil {
		return `""`
	}
	return string(b)
}
