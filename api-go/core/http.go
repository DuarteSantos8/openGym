package core

import (
	"bytes"
	"compress/gzip"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strings"
	"time"

	"go.laravel.com/web"
)

// JSON is server.js json(res, code, obj, headers): Content-Type application/json, Cache-Control
// no-store, the body as JSON.stringify writes it.
func JSON(code int, obj any, headers ...map[string]string) *web.Response {
	body, err := Marshal(obj)
	if err != nil {
		code, body = http.StatusInternalServerError, []byte(`{"error":"server error"}`)
	}
	res := &web.Response{Status: code, Header: http.Header{}, Body: body}
	res.Header.Set("Content-Type", "application/json")
	res.Header.Set("Cache-Control", "no-store")
	for _, h := range headers {
		for k, v := range h {
			res.Header.Set(k, v)
		}
	}
	return res
}

// Err is JSON(code, {error: msg}).
func Err(code int, msg string) *web.Response { return JSON(code, Obj{"error": msg}) }

// WithCookies adds Set-Cookie lines to a response.
func WithCookies(res *web.Response, cookies []string) *web.Response {
	for _, c := range cookies {
		res.Header.Add("Set-Cookie", c)
	}
	return res
}

// HttpError is a request the caller got wrong: answered with its status and message, not logged.
// Return it (or panic with it) from a handler; Router turns it into the JSON answer.
type HttpError struct {
	Status  int
	Message string
}

func (e *HttpError) Error() string { return e.Message }

// Fail turns an error into its answer: an *HttpError as itself, an *APIError with its body,
// anything else a logged 500 {"error":"server error"}.
// ErrClientGone is a client that hung up mid-body (server.js clientGone): nobody is left to answer,
// so Handle logs one line for it, never a stack.
var ErrClientGone = errors.New("client went away mid-body")

var goneRes = Err(http.StatusBadRequest, "client went away")

func Fail(err error) *web.Response {
	if errors.Is(err, ErrClientGone) {
		return goneRes
	}
	var he *HttpError
	if errors.As(err, &he) {
		return Err(he.Status, he.Message)
	}
	var ae *APIError
	if errors.As(err, &ae) {
		return JSON(ae.Status, ae.Body, ae.Headers)
	}
	logError("handler", err)
	return Err(http.StatusInternalServerError, "server error")
}

// APIError is an error that carries its own JSON answer (a MediaError, an OrgError, a busy scrypt
// pool): status, body and headers. Feature packages return it so Fail answers exactly.
type APIError struct {
	Status  int
	Body    Obj
	Headers map[string]string
}

func (e *APIError) Error() string { s, _ := e.Body["error"].(string); return s }

var jsonType = regexp.MustCompile(`(?i)^application/json\s*(;|$)`)

// ReadBody reads a JSON object body (server.js readBody): at most MaxBody bytes (413 'body too
// large'), Content-Type application/json (415), with gzip the route accepts a Content-Encoding:
// gzip body unzipped to at most MaxBody. No body is an empty object. Anything but a JSON object
// is 400 'invalid json'.
func ReadBody(r *web.Request, gz bool) (Obj, error) {
	var raw []byte
	var err error
	// The port of `await readBody`: other requests run while a slow client sends, so ReadBody must be
	// called holding Mu (every core.Handle route does).
	Yield(func() { raw, err = io.ReadAll(io.LimitReader(r.Body, MaxBody+1)) })
	if err != nil {
		return nil, fmt.Errorf("%w: %v", ErrClientGone, err)
	}
	if int64(len(raw)) > MaxBody {
		Yield(func() { _, _ = io.Copy(io.Discard, io.LimitReader(r.Body, MaxBody)) }) // drain, so the 413 is read
		return nil, &HttpError{413, "body too large"}
	}
	if len(raw) == 0 {
		return Obj{}, nil
	}
	if !jsonType.MatchString(r.Header.Get("Content-Type")) {
		return nil, &HttpError{415, "content-type must be application/json"}
	}
	if gz {
		enc := strings.ToLower(strings.TrimSpace(r.Header.Get("Content-Encoding")))
		if enc == "gzip" {
			zr, err := gzip.NewReader(bytes.NewReader(raw))
			if err != nil {
				return nil, &HttpError{400, "invalid gzip"}
			}
			out, err := io.ReadAll(io.LimitReader(zr, MaxBody+1))
			if err != nil {
				return nil, &HttpError{400, "invalid gzip"}
			}
			if int64(len(out)) > MaxBody {
				return nil, &HttpError{413, "body too large"}
			}
			raw = out
		} else if enc != "" && enc != "identity" {
			return nil, &HttpError{415, "content-encoding must be gzip or none"}
		}
	}
	var v any
	if err := Unmarshal(raw, &v); err != nil {
		// Node parses any depth and the sync merge then refuses it as `invalid state`; Go's decoder
		// stops at 10,000 levels. shortcut: matched by message, until encoding/json exports the error.
		if strings.Contains(err.Error(), "exceeded max depth") {
			return nil, &HttpError{400, "invalid state"}
		}
		return nil, &HttpError{400, "invalid json"}
	}
	o, ok := v.(Obj)
	if !ok {
		return nil, &HttpError{400, "invalid json"}
	}
	return o, nil
}

// Audit records an event in the activity log. Set by the audit package; a no-op until then.
var Audit = func(r *web.Request, ev string, f Obj) {}

// RequireUser is the signed-in user, or the 401 to answer.
func RequireUser(r *web.Request) (Obj, *web.Response) {
	u := ReadSession(r)
	if u == nil {
		return nil, Err(401, "not signed in")
	}
	return u, nil
}

// RequireAdmin guards /api/admin/*: 401 signed out, 403 (audited) for a non-admin.
func RequireAdmin(r *web.Request) (Obj, *web.Response) {
	u := ReadSession(r)
	if u == nil {
		return nil, Err(401, "not signed in")
	}
	if !IsAdmin(u) {
		Audit(r, "admin.denied", Obj{"ok": false, "user": u})
		return nil, Err(403, "forbidden")
	}
	return u, nil
}

// RequireOwner is RequireAdmin, and the owner.
func RequireOwner(r *web.Request) (Obj, *web.Response) {
	u, res := RequireAdmin(r)
	if res != nil {
		return nil, res
	}
	if !IsOwner(u) {
		Audit(r, "admin.denied", Obj{"ok": false, "user": u})
		return nil, Err(403, "only the owner can do this")
	}
	return u, nil
}

// BodyClock is a request's read deadline, which serve sets: BODY_TIMEOUT_MS from the start
// (server.js bodyDeadline), the half hour once AllowSlowBody lifts it.
type BodyClock struct {
	Set          func(time.Time) error
	Start, Until time.Time
}

type bodyClockKey struct{}

// WithBodyClock attaches the clock to a request's context.
func WithBodyClock(ctx context.Context, c *BodyClock) context.Context {
	return context.WithValue(ctx, bodyClockKey{}, c)
}

func clockOf(r *web.Request) *BodyClock {
	c, _ := r.Context().Value(bodyClockKey{}).(*BodyClock)
	return c
}

// AllowSlowBody is req.allowSlowBody(): a signed-in upload within its budget may take node's
// half-hour requestTimeout instead of BODY_TIMEOUT_MS.
func AllowSlowBody(r *web.Request) {
	if c := clockOf(r); c != nil {
		c.Until = c.Start.Add(30 * time.Minute)
		_ = c.Set(c.Until)
	}
}

// IdleBody cuts a body that stops: each read has to begin within d of the last one, and never
// past the request's own deadline. The failed read is os.ErrDeadlineExceeded. Without a clock (a
// test's request) the body is returned as it is.
func IdleBody(r *web.Request, body io.Reader, d time.Duration) io.Reader {
	c := clockOf(r)
	if c == nil || body == nil {
		return body
	}
	return idleReader{body, c, d}
}

type idleReader struct {
	io.Reader
	c *BodyClock
	d time.Duration
}

func (b idleReader) Read(p []byte) (int, error) {
	t := time.Now().Add(b.d)
	if t.After(b.c.Until) {
		t = b.c.Until
	}
	_ = b.c.Set(t)
	return b.Reader.Read(p)
}
