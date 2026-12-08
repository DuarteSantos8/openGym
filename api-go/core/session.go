package core

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"strconv"
	"strings"
	"time"

	"go.laravel.com/web"
)

// Sign is `payload.mac`, the HMAC-SHA256 of payload under Secret in base64url.
func Sign(payload string) string {
	return payload + "." + mac(payload)
}

func mac(payload string) string {
	h := hmac.New(sha256.New, []byte(Secret))
	h.Write([]byte(payload))
	return base64.RawURLEncoding.EncodeToString(h.Sum(nil))
}

// VerifySig is the payload of a signed token, or ok=false.
func VerifySig(token string) (string, bool) {
	i := strings.LastIndex(token, ".")
	if i < 0 {
		return "", false
	}
	payload, got := token[:i], token[i+1:]
	if !hmac.Equal([]byte(got), []byte(mac(payload))) {
		return "", false
	}
	return payload, true
}

// NowMs is Date.now().
func NowMs() float64 { return float64(time.Now().UnixMilli()) }

// ISO is JavaScript's new Date(ms).toISOString(): UTC, milliseconds, a Z.
func ISO(ms float64) string {
	return time.UnixMilli(int64(ms)).UTC().Format("2006-01-02T15:04:05.000Z")
}

// MakeSession signs `<uid>:<expiry>:<version>:<kind>[:<at base36>]` (server.js makeSession).
// kind is "c" for a browser cookie, "b" for a paired phone's bearer. at 0 leaves the field off.
func MakeSession(u Obj, kind string, at float64) string {
	exp := int64(NowMs() + SessionDays*86400000)
	p := Str(u, "id") + ":" + strconv.FormatInt(exp, 10) + ":" + JSNumber(SessionVersion(u)) + ":" + kind
	if at != 0 {
		p += ":" + strconv.FormatInt(int64(at), 36)
	}
	return Sign(p)
}

// Session is a verified session: the user, when it expires, what it was made for ("c", "b" or
// "" for old tokens), when the provider signed it in (0 when not said), and whether it came as a
// Bearer rather than the cookie.
type Session struct {
	User   Obj
	Exp    float64
	Kind   string
	At     float64
	Bearer bool
}

// CookieName is __Host-gymsid on an https ORIGIN, gymsid otherwise; LegacyCookie is gymsid.
func CookieName() string {
	if Secure {
		return "__Host-gymsid"
	}
	return LegacyCookie
}

const LegacyCookie = "gymsid"

// CookieValues is every value of a cookie name, in the order the browser sent them.
func CookieValues(r *web.Request, name string) []string {
	var out []string
	for _, line := range r.Header.Values("Cookie") {
		for _, c := range strings.Split(line, ";") {
			i := strings.Index(c, "=")
			if i < 0 {
				continue
			}
			if strings.TrimSpace(c[:i]) == name {
				out = append(out, strings.TrimSpace(c[i+1:]))
			}
		}
	}
	return out
}

// CookieToken is the session cookie's value, or "" (none, or two different values under one name).
func CookieToken(r *web.Request) string {
	names := []string{CookieName()}
	if CookieName() != LegacyCookie {
		names = append(names, LegacyCookie)
	}
	for _, name := range names {
		vals := CookieValues(r, name)
		if len(vals) == 0 {
			continue
		}
		for _, v := range vals {
			if v != vals[0] {
				return ""
			}
		}
		return vals[0]
	}
	return ""
}

// BearerToken is what follows "Bearer " in the Authorization header, trimmed, or "".
func BearerToken(r *web.Request) string {
	auth := r.Header.Get("Authorization")
	if !strings.HasPrefix(auth, "Bearer ") {
		return ""
	}
	return strings.TrimSpace(auth[7:])
}

// SessionUser is the session a token stands for, or nil (server.js sessionUser).
func SessionUser(tok string) *Session {
	if tok == "" {
		return nil
	}
	payload, ok := VerifySig(tok)
	if !ok {
		return nil
	}
	parts := strings.Split(payload, ":")
	get := func(i int) (string, bool) {
		if i < len(parts) {
			return parts[i], true
		}
		return "", false
	}
	uid, _ := get(0)
	expS, _ := get(1)
	exp, err := strconv.ParseFloat(expS, 64)
	if uid == "" || err != nil || exp < NowMs() {
		return nil
	}
	u := UserByID(uid)
	if u == nil || Bool(u, "disabled") {
		return nil
	}
	claimed := 0.0
	if ver, has := get(2); has {
		n, err := strconv.ParseFloat(ver, 64)
		if err != nil || n != float64(int64(n)) {
			return nil
		}
		claimed = n
	}
	if claimed != SessionVersion(u) {
		return nil
	}
	kind, _ := get(3)
	s := &Session{User: u, Exp: exp, Kind: kind}
	if at, has := get(4); has && at != "" {
		if n, err := strconv.ParseInt(at, 36, 64); err == nil {
			s.At = float64(n)
		}
	}
	return s
}

// SessionOf is the session behind a request: the cookie first, else a Bearer (server.js sessionOf).
func SessionOf(r *web.Request) *Session {
	cookie := CookieToken(r)
	tok := cookie
	if tok == "" {
		tok = BearerToken(r)
	}
	s := SessionUser(tok)
	if s != nil {
		s.Bearer = cookie == ""
	}
	return s
}

// ReadSession is the signed-in user, or nil.
func ReadSession(r *web.Request) Obj {
	if s := SessionOf(r); s != nil {
		return s.User
	}
	return nil
}

func expireCookie(name string) string {
	return name + "=; Path=/; Max-Age=0; HttpOnly;" + SecureAttr + " SameSite=" + SameSite
}

// SessionCookie is the Set-Cookie values that sign a browser in (at 0: no provider time).
func SessionCookie(u Obj, at float64) []string {
	fresh := CookieName() + "=" + MakeSession(u, "c", at) + "; Path=/; Max-Age=" +
		strconv.FormatInt(int64(SessionDays*86400), 10) + "; HttpOnly;" + SecureAttr + " SameSite=" + SameSite
	if CookieName() == LegacyCookie {
		return []string{fresh}
	}
	return []string{fresh, expireCookie(LegacyCookie)}
}

// ClearCookie is the Set-Cookie values that sign a browser out.
func ClearCookie() []string {
	if CookieName() == LegacyCookie {
		return []string{expireCookie(LegacyCookie)}
	}
	return []string{expireCookie(CookieName()), expireCookie(LegacyCookie)}
}
