// "Sign in with OpenRouter": the PKCE pair, the addresses, the callback checks and the exchange.
// Ported from api/test/openrouter-oauth.test.js.
package coachkit

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"testing"
)

func TestTheVerifierIsFreshAndTheChallengeIsItsSHA256(t *testing.T) {
	a, err := MakePkce(nil)
	if err != nil {
		t.Fatal(err)
	}
	b, err := MakePkce(nil)
	if err != nil {
		t.Fatal(err)
	}
	truth(t, regexp.MustCompile(`^[A-Za-z0-9_-]{43}$`).MatchString(a.Verifier), "43 base64url characters: "+a.Verifier)
	truth(t, a.Verifier != b.Verifier, "a fresh verifier each time")
	truth(t, a.State != b.State, "a fresh state each time")
	sum := sha256.Sum256([]byte(a.Verifier))
	eq(t, a.Challenge, base64.RawURLEncoding.EncodeToString(sum[:]), "the S256 challenge")
}

func TestTheAuthAddressCarriesTheCallbackS256AndTheState(t *testing.T) {
	u, err := url.Parse(AuthURL(AuthURLParams{CallbackURL: "https://gym.example/", Challenge: "C", State: "S"}))
	if err != nil {
		t.Fatal(err)
	}
	eq(t, u.Scheme+"://"+u.Host+u.Path, OpenRouterAuth, "OpenRouter's page")
	eq(t, u.Query().Get("callback_url"), "https://gym.example/", "the callback")
	eq(t, u.Query().Get("code_challenge"), "C", "the challenge")
	eq(t, u.Query().Get("code_challenge_method"), "S256", "S256")
	eq(t, u.Query().Get("state"), "S", "the state")
	eq(t, u.Query().Get("key_label"), "openGym Coach", "the default label")

	// Headless mode: no callback, so no state either, and the code is shown on screen.
	h, err := url.Parse(AuthURL(AuthURLParams{Challenge: "C", State: "S"}))
	if err != nil {
		t.Fatal(err)
	}
	eq(t, h.Query().Get("callback_url"), "", "no callback")
	eq(t, h.Query().Get("state"), "", "no state")
	eq(t, h.Query().Get("code_challenge"), "C", "the challenge is required")
	truth(t, !strings.Contains(h.String(), "state"), "the parameter is absent, not empty")
}

func TestACallbackIsOursOnlyWithTheStateWeSent(t *testing.T) {
	eq(t, ReadCallback("https://gym.example/?code=abc&state=S", "S"), Callback{Code: "abc"}, "ours")
	eq(t, ReadCallback("https://gym.example/?code=abc&state=X", "S"), Callback{Error: "state"}, "another state")
	eq(t, ReadCallback("https://gym.example/?error=access_denied", "S"), Callback{Error: "denied"}, "a denial")
	eq(t, ReadCallback("https://gym.example/", "S"), Callback{Error: "nocode"}, "no code")
	eq(t, ReadCallback("not a url", "S"), Callback{Error: "nocode"}, "not an address")
}

func TestAPastedCodeIsTakenBareOrOutOfAWholeAddress(t *testing.T) {
	if code, ok := PastedCode("  abcDEF123456  "); !ok || code != "abcDEF123456" {
		t.Fatalf("bare code: %q %v", code, ok)
	}
	if code, ok := PastedCode("opengym://openrouter?code=zz9988776655"); !ok || code != "zz9988776655" {
		t.Fatalf("from the deep link: %q %v", code, ok)
	}
	if _, ok := PastedCode("two words"); ok {
		t.Fatal("junk is not a code")
	}
	if _, ok := PastedCode(""); ok {
		t.Fatal("nothing is not a code")
	}
}

type fakeDoer func(*http.Request) (*http.Response, error)

func (f fakeDoer) Do(r *http.Request) (*http.Response, error) { return f(r) }

func TestTheExchangePostsCodeVerifierAndMethodAndReadsTheKey(t *testing.T) {
	var got *http.Request
	var body map[string]any
	do := fakeDoer(func(r *http.Request) (*http.Response, error) {
		got = r
		b, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(b, &body)
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"key":"sk-or-v1-abc"}`))}, nil
	})
	r := ExchangeCode("c1", "v1", do)
	eq(t, r, ExchangeResult{OK: true, Key: "sk-or-v1-abc"}, "the key")
	eq(t, got.URL.String(), OpenRouterKeys, "the keys endpoint")
	eq(t, got.Header.Get("content-type"), "application/json", "a JSON body")
	eq(t, body, map[string]any{"code": "c1", "code_verifier": "v1", "code_challenge_method": "S256"}, "what it posts")

	bad := ExchangeCode("c", "v", fakeDoer(func(*http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: 403, Body: io.NopCloser(strings.NewReader(`{"error":{"message":"Invalid code"}}`))}, nil
	}))
	eq(t, bad.OK, false, "refused")
	truth(t, regexp.MustCompile(`expired|refused`).MatchString(bad.Error), bad.Error)

	down := ExchangeCode("c", "v", fakeDoer(func(*http.Request) (*http.Response, error) {
		return nil, errors.New("offline")
	}))
	truth(t, strings.Contains(down.Error, "could not reach openrouter.ai"), down.Error)
}

func TestAnErrorBodyWithNoMessageStillSaysSomething(t *testing.T) {
	r := ExchangeCode("c", "v", fakeDoer(func(*http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: 500, Body: io.NopCloser(strings.NewReader(`<html>down</html>`))}, nil
	}))
	eq(t, r.Error, "500 from openrouter.ai", "not JSON: the status and where it came from")
}
