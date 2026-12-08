package oidc

// provider.go against a local provider, the way api/test/mock-oidc.mjs stands one up: discovery,
// a key set, a token endpoint and userinfo, plus the ways it can answer badly.

import (
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"app/core"
)

// provServer is an httptest server whose handler is told its own issuer address.
func provServer(t *testing.T, h func(w http.ResponseWriter, r *http.Request, issuer string)) *httptest.Server {
	t.Helper()
	var issuer string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h(w, r, issuer)
	}))
	issuer = srv.URL
	t.Cleanup(srv.Close)
	return srv
}

func provDoc(issuer string) core.Obj {
	return core.Obj{
		"issuer":                           issuer,
		"authorization_endpoint":           issuer + "/authorize",
		"token_endpoint":                   issuer + "/token",
		"jwks_uri":                         issuer + "/jwks",
		"userinfo_endpoint":                issuer + "/userinfo",
		"code_challenge_methods_supported": []any{"S256"},
	}
}

func provWriteJSON(w http.ResponseWriter, obj core.Obj) {
	body, err := json.Marshal(obj)
	if err != nil {
		panic(err)
	}
	w.Header().Set("Content-Type", "application/json")
	w.Write(body)
}

func TestDiscoverAndKeysAreCached(t *testing.T) {
	var metaHits, keyHits int
	srv := provServer(t, func(w http.ResponseWriter, r *http.Request, issuer string) {
		switch r.URL.Path {
		case "/.well-known/openid-configuration":
			metaHits++
			provWriteJSON(w, provDoc(issuer))
		case "/jwks":
			keyHits++
			io.WriteString(w, `{"keys":[{"kty":"RSA","n":"AQAB","e":"AQAB","kid":"k1","use":"sig","alg":"RS256"}]}`)
		default:
			w.WriteHeader(http.StatusNotFound)
			io.WriteString(w, `{"error":"nope"}`)
		}
	})
	p := CreateProvider(ProviderConfig{Issuer: srv.URL, ClientId: "og"}, ProviderOptions{})

	meta, err := p.Discover(false)
	if err != nil {
		t.Fatalf("discover: %v", err)
	}
	if core.Str(meta, "issuer") != srv.URL || p.Meta() == nil {
		t.Fatalf("meta = %v", meta)
	}
	if p.Status.LastOk == nil {
		t.Fatal("a good discovery is not remembered as the last ok")
	}
	if _, err := p.Discover(false); err != nil {
		t.Fatal(err)
	}
	if metaHits != 1 {
		t.Fatalf("the discovery document was fetched %d times", metaHits)
	}
	if _, err := p.Discover(true); err != nil {
		t.Fatal(err)
	}
	if metaHits != 2 {
		t.Fatalf("force did not refetch (%d)", metaHits)
	}

	set, err := p.Jwks(false)
	if err != nil {
		t.Fatalf("jwks: %v", err)
	}
	if len(core.Records(set["keys"])) != 1 || p.KeyCount() != 1 {
		t.Fatalf("key set = %v", set)
	}
	if _, err := p.Jwks(false); err != nil {
		t.Fatal(err)
	}
	if keyHits != 1 {
		t.Fatalf("the key set was fetched %d times", keyHits)
	}
}

func TestDiscoveryRefusals(t *testing.T) {
	cases := []struct {
		name   string
		mutate func(doc core.Obj, issuer string)
		want   string
	}{
		{"the document names another issuer", func(doc core.Obj, _ string) {
			doc["issuer"] = "https://evil.example.com"
		}, "another issuer"},
		{"a relative token endpoint", func(doc core.Obj, _ string) {
			doc["token_endpoint"] = "/token"
		}, "no usable token_endpoint"},
		{"no PKCE with S256", func(doc core.Obj, _ string) {
			doc["code_challenge_methods_supported"] = []any{"plain"}
		}, "PKCE with S256"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			srv := provServer(t, func(w http.ResponseWriter, r *http.Request, issuer string) {
				doc := provDoc(issuer)
				c.mutate(doc, issuer)
				provWriteJSON(w, doc)
			})
			p := CreateProvider(ProviderConfig{Issuer: srv.URL, ClientId: "og"}, ProviderOptions{})
			_, err := p.Discover(false)
			if err == nil || jwtCode(t, err) != "provider" || !strings.Contains(err.Error(), c.want) {
				t.Fatalf("want a provider error about %q, got %v", c.want, err)
			}
			if p.Status.LastError == nil || *p.Status.LastError == "" || p.Status.LastErrorAt == nil {
				t.Fatalf("the error was not kept for the admin page: %+v", p.Status)
			}
		})
	}
}

func TestProviderAnswerCaps(t *testing.T) {
	raw := func(status int, body string, header map[string]string) *Provider {
		srv := provServer(t, func(w http.ResponseWriter, r *http.Request, _ string) {
			for k, v := range header {
				w.Header().Set(k, v)
			}
			w.WriteHeader(status)
			io.WriteString(w, body)
		})
		return CreateProvider(ProviderConfig{Issuer: srv.URL}, ProviderOptions{})
	}

	t.Run("too large", func(t *testing.T) {
		_, err := raw(200, `{"issuer":"`+strings.Repeat("x", maxBytes)+`"}`, nil).Discover(false)
		if err == nil || !strings.Contains(err.Error(), "answer is too large") {
			t.Fatalf("got %v", err)
		}
	})
	t.Run("not JSON", func(t *testing.T) {
		_, err := raw(200, "<html>nope</html>", nil).Discover(false)
		if err == nil || !strings.Contains(err.Error(), "answer is not JSON") {
			t.Fatalf("got %v", err)
		}
	})
	t.Run("a redirect is a network error", func(t *testing.T) {
		p := raw(302, `{}`, map[string]string{"Location": "https://elsewhere.example.com/"})
		_, err := p.Discover(false)
		if err == nil || !strings.Contains(err.Error(), "(network)") {
			t.Fatalf("got %v", err)
		}
	})
	t.Run("a refusing provider says why", func(t *testing.T) {
		_, err := raw(500, `{"error":"boom"}`, nil).Discover(false)
		if err == nil || !strings.Contains(err.Error(), "said no (boom)") {
			t.Fatalf("got %v", err)
		}
	})
}

// provExchangeServer answers discovery and the token endpoint, keeping what the token call sent.
func provExchangeServer(t *testing.T, token func(w http.ResponseWriter, form url.Values, auth string)) *httptest.Server {
	t.Helper()
	return provServer(t, func(w http.ResponseWriter, r *http.Request, issuer string) {
		switch r.URL.Path {
		case "/.well-known/openid-configuration":
			provWriteJSON(w, provDoc(issuer))
		case "/token":
			if err := r.ParseForm(); err != nil {
				t.Errorf("token form: %v", err)
			}
			token(w, r.PostForm, r.Header.Get("Authorization"))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	})
}

func TestExchange(t *testing.T) {
	good := func(w http.ResponseWriter, _ url.Values, _ string) {
		io.WriteString(w, `{"access_token":"at","id_token":"it","token_type":"Bearer"}`)
	}
	check := func(t *testing.T, form url.Values) {
		t.Helper()
		want := map[string]string{
			"grant_type":    "authorization_code",
			"code":          "the-code",
			"code_verifier": "the-verifier",
			"redirect_uri":  "https://gym.x/api/oidc/callback",
		}
		for k, v := range want {
			if got := form.Get(k); got != v {
				t.Fatalf("%s = %q, want %q", k, got, v)
			}
		}
	}

	t.Run("basic", func(t *testing.T) {
		var form url.Values
		var auth string
		srv := provExchangeServer(t, func(w http.ResponseWriter, f url.Values, a string) {
			form, auth = f, a
			good(w, f, a)
		})
		p := CreateProvider(ProviderConfig{Issuer: srv.URL, ClientId: "og", ClientSecret: "s3cret",
			RedirectUri: "https://gym.x/api/oidc/callback"}, ProviderOptions{})
		tok, err := p.Exchange("the-code", "the-verifier")
		if err != nil {
			t.Fatalf("exchange: %v", err)
		}
		if core.Str(tok, "id_token") != "it" || p.Status.LastOk == nil {
			t.Fatalf("token = %v", tok)
		}
		check(t, form)
		raw, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(auth, "Basic "))
		if err != nil || string(raw) != "og:s3cret" {
			t.Fatalf("authorization %q decodes to %q (%v)", auth, raw, err)
		}
		if form.Get("client_secret") != "" {
			t.Fatal("the secret is in the form as well as the header")
		}
	})

	t.Run("post", func(t *testing.T) {
		var form url.Values
		var auth string
		srv := provExchangeServer(t, func(w http.ResponseWriter, f url.Values, a string) {
			form, auth = f, a
			good(w, f, a)
		})
		p := CreateProvider(ProviderConfig{Issuer: srv.URL, ClientId: "og", ClientSecret: "s3cret",
			TokenAuth: "post", RedirectUri: "https://gym.x/api/oidc/callback"}, ProviderOptions{})
		if _, err := p.Exchange("the-code", "the-verifier"); err != nil {
			t.Fatalf("exchange: %v", err)
		}
		check(t, form)
		if auth != "" {
			t.Fatalf("authorization = %q, want none", auth)
		}
		if form.Get("client_id") != "og" || form.Get("client_secret") != "s3cret" {
			t.Fatalf("client fields = %v", form)
		}
	})

	t.Run("the provider refuses", func(t *testing.T) {
		srv := provExchangeServer(t, func(w http.ResponseWriter, f url.Values, a string) {
			w.WriteHeader(http.StatusBadRequest)
			io.WriteString(w, `{"error":"invalid_grant","error_description":"pkce"}`)
		})
		p := CreateProvider(ProviderConfig{Issuer: srv.URL, ClientId: "og",
			RedirectUri: "https://gym.x/api/oidc/callback"}, ProviderOptions{})
		_, err := p.Exchange("the-code", "the-verifier")
		if err == nil || jwtCode(t, err) != "provider" || !strings.Contains(err.Error(), "said no (invalid_grant)") {
			t.Fatalf("got %v", err)
		}
		if p.Status.LastError == nil || !strings.Contains(*p.Status.LastError, "invalid_grant") {
			t.Fatalf("last error = %v", p.Status.LastError)
		}
	})

	t.Run("no ID token", func(t *testing.T) {
		srv := provExchangeServer(t, func(w http.ResponseWriter, f url.Values, a string) {
			io.WriteString(w, `{"access_token":"at"}`)
		})
		p := CreateProvider(ProviderConfig{Issuer: srv.URL, ClientId: "og",
			RedirectUri: "https://gym.x/api/oidc/callback"}, ProviderOptions{})
		_, err := p.Exchange("the-code", "the-verifier")
		if err == nil || !strings.Contains(err.Error(), "no ID token") {
			t.Fatalf("got %v", err)
		}
	})
}

func TestUserinfo(t *testing.T) {
	srv := provServer(t, func(w http.ResponseWriter, r *http.Request, issuer string) {
		switch r.URL.Path {
		case "/.well-known/openid-configuration":
			provWriteJSON(w, provDoc(issuer))
		case "/userinfo":
			if r.Header.Get("Authorization") != "Bearer good" {
				w.WriteHeader(http.StatusUnauthorized)
				io.WriteString(w, `{"error":"invalid_token"}`)
				return
			}
			io.WriteString(w, `{"sub":"s1","groups":["gym"]}`)
		}
	})
	p := CreateProvider(ProviderConfig{Issuer: srv.URL, ClientId: "og"}, ProviderOptions{})

	ui, err := p.Userinfo("good")
	if err != nil || ui == nil || core.Str(ui, "sub") != "s1" {
		t.Fatalf("userinfo = %v (%v)", ui, err)
	}
	ui, err = p.Userinfo("bad")
	if err != nil || ui != nil {
		t.Fatalf("a refusing userinfo is null, got %v (%v)", ui, err)
	}
	if p.Status.LastError == nil || !strings.Contains(*p.Status.LastError, "invalid_token") {
		t.Fatalf("last error = %v", p.Status.LastError)
	}
}

func TestJwksRefetchWindow(t *testing.T) {
	clock := float64(1000000)
	var keyHits int
	srv := provServer(t, func(w http.ResponseWriter, r *http.Request, issuer string) {
		switch r.URL.Path {
		case "/.well-known/openid-configuration":
			provWriteJSON(w, provDoc(issuer))
		case "/jwks":
			keyHits++
			io.WriteString(w, `{"keys":[{"kty":"RSA","n":"AQAB","e":"AQAB","kid":"k1"}]}`)
		}
	})
	p := CreateProvider(ProviderConfig{Issuer: srv.URL, ClientId: "og"}, ProviderOptions{
		Now: func() float64 { return clock },
	})
	if _, err := p.Jwks(false); err != nil {
		t.Fatal(err)
	}
	if _, err := p.Jwks(true); err != nil {
		t.Fatal(err)
	}
	if keyHits != 1 {
		t.Fatalf("a forced refetch inside the window fetched %d times", keyHits)
	}
	clock += refetchMinMs + 1
	if _, err := p.Jwks(true); err != nil {
		t.Fatal(err)
	}
	if keyHits != 2 {
		t.Fatalf("a forced refetch after the window fetched %d times", keyHits)
	}
}

func TestSameSecurity(t *testing.T) {
	cases := []struct {
		issuer, endpoint string
		ok               bool
	}{
		{"https://id.example.com", "https://id.example.com/token", true},
		{"https://id.example.com", "http://id.example.com/token", false},
		{"https://id.example.com", "ftp://id.example.com/token", false},
		{"https://id.example.com", "/token", false},
		{"https://id.example.com", "not a url", false},
		{"http://127.0.0.1:1", "http://127.0.0.1:1/token", true},
	}
	for _, c := range cases {
		if got := providerSameSecurity(c.issuer, c.endpoint); got != c.ok {
			t.Fatalf("sameSecurity(%q, %q) = %v", c.issuer, c.endpoint, got)
		}
	}
}
