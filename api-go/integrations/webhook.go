// The outbound webhook: one HTTPS POST per event to a URL of the user's choosing, signed with a
// secret only they and openGym know. It is what makes Home Assistant, n8n, Node-RED, ntfy and
// Zapier-style tools work without openGym knowing any of them.
//
// The URL is a request this server makes on the user's behalf, so it gets the push endpoint's
// rules (netguard): https only, no private addresses, judged in the connection's own lookup and
// again right before every send for a literal address. INTEGRATIONS_ALLOW_LAN=1 opens the home
// network, never loopback or link-local. Redirects are not followed (a 30x is a refusal), the
// request gives up after TIMEOUT_MS, and the answer is read for at most READ_MAX bytes.
//
// Payload reference: docs/INTEGRATIONS.md.

package integrations

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"io"
	"math"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"syscall"
	"time"

	"app/core"
	"app/netguard"
)

const (
	TimeoutMs   = 10_000
	ReadMax     = 2048
	MaxWebhooks = 10
)

// Transport is one POST: the status and headers it answered, or the error that stopped it. The
// network in the tests, node's own http(s) with the guarded lookup in production.
type Transport func(rawURL, body string, headers map[string]string) (status int, header http.Header, err error)

// MaskURL is "https://ha.example.com/api/webhook/…x7Qk": enough to recognise, not enough to call.
func MaskURL(raw string) string {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme == "" {
		return ""
	}
	p := u.EscapedPath()
	if p == "" {
		p = "/"
	}
	seg := []string{}
	for _, s := range strings.Split(p, "/") {
		if s != "" {
			seg = append(seg, s)
		}
	}
	shown := p
	if len(p) > 16 {
		prefix := ""
		if len(seg) > 1 {
			prefix = cutRunes(strings.Join(seg[:len(seg)-1], "/"), 24) + "/"
		}
		tail := p
		if len(tail) > 4 {
			tail = tail[len(tail)-4:]
		}
		shown = "/" + prefix + "…" + tail
	}
	if shown == "/" {
		shown = ""
	}
	query := ""
	if u.RawQuery != "" || u.ForceQuery {
		query = "?…"
	}
	return cutRunes(u.Scheme+"://"+u.Host+shown+query, 200)
}

// RetryAfterMs is a Retry-After header in ms (seconds or an HTTP date), 0 when it says nothing.
func RetryAfterMs(h string, now float64) float64 {
	v := strings.TrimSpace(h)
	if v == "" {
		return 0
	}
	if n, err := strconv.Atoi(v); err == nil {
		return float64(n) * 1000
	}
	t, err := http.ParseTime(v)
	if err != nil {
		return 0
	}
	return math.Max(0, float64(t.UnixMilli())-now)
}

// NewTransport is makeTransport({ allowLan }): the guarded outbound client, POST only, no
// redirects followed, the answer read for at most READ_MAX bytes.
func NewTransport(allowLan bool) Transport {
	client := netguard.NewOutboundClient(TimeoutMs*time.Millisecond, allowLan)
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	return func(rawURL, body string, headers map[string]string) (int, http.Header, error) {
		req, err := http.NewRequest(http.MethodPost, rawURL, strings.NewReader(body))
		if err != nil {
			return 0, nil, err
		}
		for k, v := range headers {
			req.Header.Set(k, v)
		}
		res, err := client.Do(req)
		if err != nil {
			return 0, nil, err
		}
		_, _ = io.CopyN(io.Discard, res.Body, ReadMax)
		_ = res.Body.Close()
		return res.StatusCode, res.Header, nil
	}
}

var tlsWords = regexp.MustCompile(`(?i)certificate|SSL|TLS|self.signed`)

// Judge is a transport result (or error) in the outbox's words.
func Judge(status int, header http.Header, err error) core.Obj {
	if err != nil {
		if errors.Is(err, netguard.ErrBlocked) {
			return core.Obj{"ok": false, "retry": false, "code": "blocked", "msg": "That address is not one openGym calls."}
		}
		var netErr net.Error
		if errors.Is(err, context.DeadlineExceeded) || (errors.As(err, &netErr) && netErr.Timeout()) {
			return core.Obj{"ok": false, "retry": true, "code": "timeout", "msg": "No answer within 10 seconds."}
		}
		var dnsErr *net.DNSError
		if errors.As(err, &dnsErr) {
			return core.Obj{"ok": false, "retry": true, "code": "dns", "msg": "The address could not be found."}
		}
		if errors.Is(err, syscall.ECONNREFUSED) {
			return core.Obj{"ok": false, "retry": true, "code": "refused", "msg": "The receiver refused the connection."}
		}
		var certErr *tls.CertificateVerificationError
		var unknownAuth x509.UnknownAuthorityError
		var hostname x509.HostnameError
		if errors.As(err, &certErr) || errors.As(err, &unknownAuth) || errors.As(err, &hostname) || tlsWords.MatchString(err.Error()) {
			return core.Obj{"ok": false, "retry": false, "code": "tls", "msg": "The receiver's HTTPS certificate is not valid."}
		}
		return core.Obj{"ok": false, "retry": true, "code": "network", "msg": cutRunes(err.Error(), 120)}
	}
	s := status
	if s >= 200 && s < 300 {
		return core.Obj{"ok": true, "status": float64(s)}
	}
	if s == 410 {
		return core.Obj{"ok": false, "retry": false, "gone": true, "status": float64(s), "code": "gone", "msg": "The receiver says this webhook is gone (410)."}
	}
	if s >= 300 && s < 400 {
		return core.Obj{"ok": false, "retry": false, "status": float64(s), "code": "redirect", "msg": "Answered " + strconv.Itoa(s) + ": redirects are not followed, use the final URL."}
	}
	if s == 408 || s == 425 || s == 429 || s >= 500 {
		res := core.Obj{"ok": false, "retry": true, "status": float64(s), "code": "busy", "msg": "The receiver answered " + strconv.Itoa(s) + "."}
		if after := RetryAfterMs(header.Get("Retry-After"), core.NowMs()); after > 0 {
			res["retryAfterMs"] = after
		}
		return res
	}
	return core.Obj{"ok": false, "retry": false, "status": float64(s), "code": "refused", "msg": "The receiver answered " + strconv.Itoa(s) + "."}
}

// WebhookOptions are webhookProvider's options.
type WebhookOptions struct {
	AllowLan  bool
	Transport Transport
	Version   string
	Now       func() float64
}

// WebhookProvider is webhookProvider(): the outbound webhook as the hub drives it.
type WebhookProvider struct {
	AllowLan bool
	Version  string
	Send     Transport
	Now      func() float64
}

// NewWebhookProvider builds the provider; nil Transport is the guarded network, nil Now is
// core.NowMs, "" Version is "dev".
func NewWebhookProvider(o WebhookOptions) *WebhookProvider {
	if o.Now == nil {
		o.Now = core.NowMs
	}
	if o.Version == "" {
		o.Version = "dev"
	}
	if o.Transport == nil {
		o.Transport = NewTransport(o.AllowLan)
	}
	return &WebhookProvider{AllowLan: o.AllowLan, Version: o.Version, Send: o.Transport, Now: o.Now}
}

func (p *WebhookProvider) ID() string       { return "webhook" }
func (p *WebhookProvider) Kind() string     { return "webhook" }
func (p *WebhookProvider) Category() string { return "automation" }
func (p *WebhookProvider) Events() []string { return EVENTS }
func (p *WebhookProvider) Env() []string    { return []string{} }
func (p *WebhookProvider) Configured() bool { return true }
func (p *WebhookProvider) Max() int         { return MaxWebhooks }

// Rate is the instance's limit: 600 a minute.
func (p *WebhookProvider) Rate() Rate { return Rate{Capacity: 600, RefillMs: 100} }

// ConnRate is the webhook's own: 30 a minute.
func (p *WebhookProvider) ConnRate() *Rate { return &Rate{Capacity: 30, RefillMs: 2000} }

// post is one signed POST. It runs holding core.Mu and releases it around the network wait.
func (p *WebhookProvider) post(rawURL, secret string, envelope core.Obj) core.Obj {
	if bad := netguard.OutboundURLError(rawURL, p.AllowLan); bad != "" {
		return core.Obj{"ok": false, "retry": false, "code": "blocked", "msg": bad}
	}
	body, err := core.Marshal(envelope)
	if err != nil {
		return core.Obj{"ok": false, "retry": true, "code": "network", "msg": err.Error()}
	}
	send := p.Send
	headers := map[string]string{
		"Content-Type":        "application/json",
		"User-Agent":          "openGym-Webhook/" + p.Version,
		"X-OpenGym-Event":     core.Str(envelope, "type"),
		"X-OpenGym-Delivery":  core.Str(envelope, "id"),
		"X-OpenGym-Signature": Signature(secret, string(body)),
	}
	started := p.Now()
	var status int
	var header http.Header
	var sendErr error
	core.Yield(func() { status, header, sendErr = send(rawURL, string(body), headers) })
	res := Judge(status, header, sendErr)
	res["ms"] = p.Now() - started
	return res
}

// Connect checks the form and answers what to store, plus the secret to show once.
func (p *WebhookProvider) Connect(input core.Obj) (core.Obj, error) {
	raw := strings.TrimSpace(jsText(input["url"]))
	if bad := netguard.OutboundURLError(raw, p.AllowLan); bad != "" {
		return nil, &Error{Status: 400, Code: "url", Message: bad}
	}
	events, err := PickEvents(input["events"])
	if err != nil {
		return nil, err
	}
	secret := NewSecret()
	host := ""
	if u, err := url.Parse(raw); err == nil {
		host = u.Host
	}
	label := cutRunes(strings.TrimSpace(jsText(input["label"])), LABEL_MAX)
	if label == "" {
		label = host
	}
	return core.Obj{
		"label":   label,
		"events":  toArr(events),
		"info":    core.Obj{"url": MaskURL(raw)},
		"secrets": core.Obj{"url": raw, "secret": secret},
		"reveal":  core.Obj{"secret": secret},
	}, nil
}

// Update is label and events only: a new URL is a new webhook (and a new secret).
func (p *WebhookProvider) Update(input, rec core.Obj) core.Obj {
	patch := core.Obj{}
	if v, ok := input["label"]; ok && v != nil {
		patch["label"] = cutRunes(strings.TrimSpace(jsText(v)), LABEL_MAX)
	}
	if v, ok := input["events"]; ok && v != nil {
		if events, err := PickEvents(v); err == nil {
			patch["events"] = toArr(events)
		}
	}
	if v, ok := input["paused"]; ok && v != nil {
		patch["paused"] = v == true
	}
	return patch
}

// Deliver is deliver(job, reveal, { reseal, info }): one POST of the job's payload.
func (p *WebhookProvider) Deliver(job core.Obj, reveal func(string) string, reseal func(core.Obj), info core.Obj) core.Obj {
	raw, secret := reveal("url"), reveal("secret")
	if raw == "" || secret == "" {
		return core.Obj{"ok": false, "retry": false, "code": "sealed", "msg": "Its settings cannot be read any more. Add it again."}
	}
	return p.post(raw, secret, asObj(job["payload"]))
}

// PickEvents is pickEvents(raw): the known types asked for, at least one, once each.
func PickEvents(raw any) ([]string, error) {
	list, isList := raw.(core.Arr)
	want := []string{}
	for _, e := range list {
		s, ok := e.(string)
		if !ok || !inStrings(EVENTS, s) {
			continue
		}
		if !inStrings(want, s) {
			want = append(want, s)
		}
	}
	if isList && len(want) == 0 {
		return nil, &Error{Status: 400, Code: "events", Message: "pick at least one event"}
	}
	if len(want) == 0 {
		return []string{"workout.finished"}, nil
	}
	return want, nil
}

func inStrings(list []string, s string) bool {
	for _, x := range list {
		if x == s {
			return true
		}
	}
	return false
}

func toArr(list []string) core.Arr {
	out := core.Arr{}
	for _, s := range list {
		out = append(out, s)
	}
	return out
}
