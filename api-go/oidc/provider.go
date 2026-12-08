package oidc

// provider.go talks to the identity provider: discovery (.well-known/openid-configuration), its
// key set, the token endpoint and userinfo. Each answer is size-capped and time-boxed, the
// discovery document and the keys are cached for an hour, and the last error is kept for the
// admin page. Outbound calls go through the *http.Client the caller hands in, so a later unit can
// swap in the SSRF-guarded one.

import (
	"context"
	"encoding/base64"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"app/core"
)

const (
	hourMs       = 3600000
	maxBytes     = 256 * 1024
	timeoutMs    = 10000
	refetchMinMs = 30000
)

// errRedirect is fetch's `redirect: 'error'`: an answer that wants us elsewhere is a network error.
var errRedirect = errors.New("redirect not allowed")

// ProviderConfig is the part of the OIDC settings (config.js) provider.go reads. TokenAuth is
// "post" to send the secret in the form, anything else (the default) uses Basic.
type ProviderConfig struct {
	Issuer       string
	ClientId     string
	ClientSecret string
	TokenAuth    string
	RedirectUri  string
}

// ProviderOptions lets a caller swap the HTTP client (the SSRF-guarded one) and the clock. Both
// zero values mean the defaults: http.DefaultClient and core.NowMs.
type ProviderOptions struct {
	Client *http.Client
	Now    func() float64
}

// ProviderStatus is what the admin page shows: the last answer that worked, and the last error.
type ProviderStatus struct {
	LastOk      *float64
	LastError   *string
	LastErrorAt *float64
}

// Provider is createProvider's record: the cache, the status and the calls.
type Provider struct {
	cfg    ProviderConfig
	client *http.Client
	now    func() float64

	meta        core.Obj
	metaAt      float64
	keys        core.Obj
	keysAt      float64
	keysTriedAt float64

	Status ProviderStatus
}

// CreateProvider builds the provider client for cfg, keeping its answers in memory.
func CreateProvider(cfg ProviderConfig, opts ProviderOptions) *Provider {
	p := &Provider{cfg: cfg, client: opts.Client, now: opts.Now}
	if p.client == nil {
		p.client = http.DefaultClient
	}
	if p.now == nil {
		p.now = core.NowMs
	}
	// A copy, so the caller's client keeps its own redirect rule.
	c := *p.client
	c.CheckRedirect = func(*http.Request, []*http.Request) error { return errRedirect }
	p.client = &c
	return p
}

// Meta is the cached discovery document (nil before the first successful discovery).
func (p *Provider) Meta() core.Obj { return p.meta }

// KeyCount is how many keys the cached key set holds.
func (p *Provider) KeyCount() int {
	keys, _ := p.keys["keys"].(core.Arr)
	return len(keys)
}

func (p *Provider) fail(err error) {
	msg := err.Error()
	at := p.now()
	p.Status.LastError = &msg
	p.Status.LastErrorAt = &at
}

func (p *Provider) ok() {
	at := p.now()
	p.Status.LastOk = &at
}

// call is one capped, time-boxed JSON request. A non-2xx answer with a JSON body is an error:
// its `error` field, or the status when it has none.
func (p *Provider) call(endpoint, method string, header map[string]string, form, what string) (core.Obj, error) {
	ctx, cancel := context.WithTimeout(context.Background(), timeoutMs*time.Millisecond)
	defer cancel()
	var body io.Reader
	if method != http.MethodGet {
		body = strings.NewReader(form)
	}
	req, err := http.NewRequestWithContext(ctx, method, endpoint, body)
	if err != nil {
		return nil, oidcRefuse("provider", "the "+what+" could not be reached (network)")
	}
	for k, v := range header {
		req.Header.Set(k, v)
	}
	res, err := p.client.Do(req)
	if err != nil {
		var timed interface{ Timeout() bool }
		why := "network"
		if errors.Is(err, context.DeadlineExceeded) || errors.As(err, &timed) && timed.Timeout() {
			why = "timeout"
		}
		return nil, oidcRefuse("provider", "the "+what+" could not be reached ("+why+")")
	}
	defer res.Body.Close()
	text, err := io.ReadAll(io.LimitReader(res.Body, maxBytes+1))
	if err != nil || len(text) > maxBytes {
		if err != nil {
			return nil, oidcRefuse("provider", "the "+what+" could not be reached (network)")
		}
		return nil, oidcRefuse("provider", "the "+what+" answer is too large")
	}
	var v any
	if err := core.Unmarshal(text, &v); err != nil {
		return nil, oidcRefuse("provider", "the "+what+" answer is not JSON")
	}
	doc, _ := v.(core.Obj)
	if res.StatusCode < 200 || res.StatusCode > 299 {
		why := "HTTP " + strconv.Itoa(res.StatusCode)
		if e, ok := doc["error"].(string); ok {
			why = providerClip(e, 60)
		}
		return nil, oidcRefuse("provider", "the "+what+" said no ("+why+")")
	}
	return doc, nil
}

func providerClip(s string, n int) string {
	r := []rune(s)
	if len(r) > n {
		return string(r[:n])
	}
	return s
}

// providerSameSecurity refuses endpoints that are not http(s), and plain http when the issuer is
// https: an https issuer must not hand us plain-http endpoints.
func providerSameSecurity(issuer, endpoint string) bool {
	u, err := url.Parse(endpoint)
	if err != nil || !u.IsAbs() || u.Host == "" {
		return false
	}
	https := strings.EqualFold(u.Scheme, "https")
	if !https && !strings.EqualFold(u.Scheme, "http") {
		return false
	}
	return https || !strings.HasPrefix(issuer, "https:")
}

// Discover is the discovery document, cached for an hour. A provider that blips keeps working on
// what it told us last.
func (p *Provider) Discover(force bool) (core.Obj, error) {
	if p.meta != nil && !force && p.now()-p.metaAt < hourMs {
		return p.meta, nil
	}
	doc, err := p.fetchMeta()
	if err != nil {
		p.fail(err)
		if p.meta != nil && !force {
			return p.meta, nil
		}
		return nil, err
	}
	return doc, nil
}

func (p *Provider) fetchMeta() (core.Obj, error) {
	doc, err := p.call(p.cfg.Issuer+"/.well-known/openid-configuration", http.MethodGet,
		map[string]string{"Accept": "application/json"}, "", "discovery document")
	if err != nil {
		return nil, err
	}
	// The document must be for the issuer we were told to trust (OIDC Discovery 4.3).
	iss, ok := doc["issuer"].(string)
	if !ok || strings.TrimRight(iss, "/") != p.cfg.Issuer {
		return nil, oidcRefuse("provider", "the discovery document names another issuer")
	}
	for _, k := range []string{"authorization_endpoint", "token_endpoint", "jwks_uri"} {
		v, ok := doc[k].(string)
		if !ok || !providerSameSecurity(p.cfg.Issuer, v) {
			return nil, oidcRefuse("provider", "the discovery document has no usable "+k)
		}
	}
	for _, k := range []string{"userinfo_endpoint", "end_session_endpoint"} {
		if v, has := doc[k]; has {
			s, ok := v.(string)
			if !ok || !providerSameSecurity(p.cfg.Issuer, s) {
				delete(doc, k)
			}
		}
	}
	if methods, ok := doc["code_challenge_methods_supported"].(core.Arr); ok && !providerHas(methods, "S256") {
		return nil, oidcRefuse("provider", "the provider does not offer PKCE with S256")
	}
	p.meta, p.metaAt = doc, p.now()
	p.ok()
	return doc, nil
}

func providerHas(list core.Arr, want string) bool {
	for _, v := range list {
		if s, ok := v.(string); ok && s == want {
			return true
		}
	}
	return false
}

// Jwks is the provider's key set, cached for an hour. Keys rotate: a forced fetch is done at most
// once every REFETCH_MIN_MS, so junk tokens cannot turn us into a request amplifier.
func (p *Provider) Jwks(force bool) (core.Obj, error) {
	if p.keys != nil && !force && p.now()-p.keysAt < hourMs {
		return p.keys, nil
	}
	if p.keys != nil && force && p.now()-p.keysTriedAt < refetchMinMs {
		return p.keys, nil
	}
	p.keysTriedAt = p.now()
	m, err := p.Discover(false)
	if err != nil {
		return nil, err
	}
	set, err := p.fetchKeys(m)
	if err != nil {
		p.fail(err)
		if p.keys != nil {
			return p.keys, nil
		}
		return nil, err
	}
	return set, nil
}

func (p *Provider) fetchKeys(m core.Obj) (core.Obj, error) {
	set, err := p.call(core.Str(m, "jwks_uri"), http.MethodGet,
		map[string]string{"Accept": "application/json"}, "", "key set")
	if err != nil {
		return nil, err
	}
	if _, ok := set["keys"].(core.Arr); !ok {
		return nil, oidcRefuse("provider", "the key set has no keys")
	}
	p.keys, p.keysAt = set, p.now()
	return set, nil
}

// Exchange trades an authorization code (and its PKCE verifier) for the provider's tokens.
func (p *Provider) Exchange(code, verifier string) (core.Obj, error) {
	m, err := p.Discover(false)
	if err != nil {
		return nil, err
	}
	tok, err := p.token(m, code, verifier)
	if err != nil {
		p.fail(err)
		return nil, err
	}
	return tok, nil
}

func (p *Provider) token(m core.Obj, code, verifier string) (core.Obj, error) {
	form := url.Values{}
	form.Set("grant_type", "authorization_code")
	form.Set("code", code)
	form.Set("redirect_uri", p.cfg.RedirectUri)
	form.Set("code_verifier", verifier)
	header := map[string]string{
		"Content-Type": "application/x-www-form-urlencoded",
		"Accept":       "application/json",
	}
	if p.cfg.ClientSecret != "" && p.cfg.TokenAuth != "post" {
		// RFC 6749 2.3.1: both halves form-encoded before the base64.
		header["Authorization"] = "Basic " + base64.StdEncoding.EncodeToString(
			[]byte(url.QueryEscape(p.cfg.ClientId)+":"+url.QueryEscape(p.cfg.ClientSecret)))
	} else {
		form.Set("client_id", p.cfg.ClientId)
		if p.cfg.ClientSecret != "" {
			form.Set("client_secret", p.cfg.ClientSecret)
		}
	}
	tok, err := p.call(core.Str(m, "token_endpoint"), http.MethodPost, header, form.Encode(), "token endpoint")
	if err != nil {
		return nil, err
	}
	if _, ok := tok["id_token"].(string); !ok {
		return nil, oidcRefuse("provider", "the token endpoint sent no ID token")
	}
	p.ok()
	return tok, nil
}

// Userinfo asks who the access token belongs to. A provider that will not say, or has no
// userinfo endpoint, is null rather than an error: the ID token's claims are enough.
func (p *Provider) Userinfo(accessToken string) (core.Obj, error) {
	m, err := p.Discover(false)
	if err != nil {
		return nil, err
	}
	endpoint := core.Str(m, "userinfo_endpoint")
	if endpoint == "" {
		return nil, nil
	}
	ui, err := p.call(endpoint, http.MethodGet, map[string]string{
		"Authorization": "Bearer " + accessToken,
		"Accept":        "application/json",
	}, "", "userinfo endpoint")
	if err != nil {
		p.fail(err)
		return nil, nil
	}
	return ui, nil
}
