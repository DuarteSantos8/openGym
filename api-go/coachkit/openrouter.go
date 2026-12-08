// "Sign in with OpenRouter": OpenRouter's official OAuth PKCE flow
// (https://openrouter.ai/docs/guides/overview/auth/oauth). The person approves openGym on
// openrouter.ai and comes back with a one-time code; that code plus the verifier made here buys an
// API key of their own, billed to their OpenRouter credits. No client secret exists, nothing goes
// through an openGym server, and the code is worthless without the verifier.
package coachkit

import (
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
)

const (
	// OpenRouterAuth is where the person approves openGym.
	OpenRouterAuth = "https://openrouter.ai/auth"
	// OpenRouterKeys is where the code buys a key.
	OpenRouterKeys = "https://openrouter.ai/api/v1/auth/keys"
	// PhoneCallback is the phone's way back: an https page on opengym.ch hands the code on to
	// AppReturn, which the system browser session catches.
	PhoneCallback = "https://opengym.ch/openrouter/"
	// AppReturn is the deep link the phone catches.
	AppReturn = "opengym://openrouter"
)

// Pkce is a fresh verifier (43 characters, RFC 7636), its S256 challenge, and a state for CSRF.
type Pkce struct {
	Verifier  string
	Challenge string
	State     string
}

func b64u(b []byte) string { return base64.RawURLEncoding.EncodeToString(b) }

// MakePkce makes a fresh pair. r may be nil (crypto/rand).
func MakePkce(r io.Reader) (Pkce, error) {
	if r == nil {
		r = rand.Reader
	}
	var verifierBytes [32]byte
	if _, err := io.ReadFull(r, verifierBytes[:]); err != nil {
		return Pkce{}, err
	}
	var stateBytes [16]byte
	if _, err := io.ReadFull(r, stateBytes[:]); err != nil {
		return Pkce{}, err
	}
	verifier := b64u(verifierBytes[:])
	sum := sha256.Sum256([]byte(verifier))
	return Pkce{Verifier: verifier, Challenge: b64u(sum[:]), State: b64u(stateBytes[:])}, nil
}

// AuthURLParams is authUrl's argument. CallbackURL empty is OpenRouter's headless mode: the code
// is shown on screen for the person to paste back, and the challenge is required. KeyLabel empty
// takes the default label; nobody signs in with no label at all.
type AuthURLParams struct {
	CallbackURL string
	Challenge   string
	State       string
	KeyLabel    string
}

// AuthURL is the address to send the person to.
func AuthURL(p AuthURLParams) string {
	label := p.KeyLabel
	if label == "" {
		label = "openGym Coach"
	}
	q := []string{}
	add := func(k, v string) { q = append(q, formEscape(k)+"="+formEscape(v)) }
	if p.CallbackURL != "" {
		add("callback_url", p.CallbackURL)
	}
	add("code_challenge", p.Challenge)
	add("code_challenge_method", "S256")
	if label != "" {
		add("key_label", label)
	}
	if p.State != "" && p.CallbackURL != "" {
		add("state", p.State)
	}
	return OpenRouterAuth + "?" + strings.Join(q, "&")
}

// formEscape is URLSearchParams' serializer: everything but ASCII alphanumerics and *-._ is
// percent-encoded, a space becomes '+'.
func formEscape(s string) string {
	var b strings.Builder
	for i := 0; i < len(s); i++ {
		c := s[i]
		switch {
		case c == ' ':
			b.WriteByte('+')
		case c >= 'a' && c <= 'z', c >= 'A' && c <= 'Z', c >= '0' && c <= '9', c == '*', c == '-', c == '.', c == '_':
			b.WriteByte(c)
		default:
			fmt.Fprintf(&b, "%%%02X", c)
		}
	}
	return b.String()
}

// Callback is what came back on the callback: Code when it is the answer to our own request, else
// Error ("state", "denied" or "nocode").
type Callback struct {
	Code  string
	Error string
}

// ReadCallback reads a callback address. The state is checked when the redirect carries one;
// OpenRouter leaves it off a denial, so expectedState empty skips the check.
func ReadCallback(address, expectedState string) Callback {
	u, err := url.Parse(address)
	if err != nil || u.Scheme == "" {
		return Callback{Error: "nocode"}
	}
	q := u.Query()
	if q.Get("error") != "" {
		return Callback{Error: "denied"}
	}
	code := q.Get("code")
	if code == "" {
		return Callback{Error: "nocode"}
	}
	if expectedState != "" && q.Get("state") != expectedState {
		return Callback{Error: "state"}
	}
	return Callback{Code: code}
}

var (
	addressRe = regexp.MustCompile(`(?i)^https?:|^opengym:`)
	codeRe    = regexp.MustCompile(`^[A-Za-z0-9._~-]{8,512}$`)
)

// PastedCode reads a pasted code from headless mode: the bare code, or the whole callback
// address. ok=false when it is neither.
func PastedCode(raw string) (string, bool) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return "", false
	}
	if addressRe.MatchString(s) {
		if c := ReadCallback(s, ""); c.Code != "" {
			return c.Code, true
		}
		return "", false
	}
	if codeRe.MatchString(s) {
		return s, true
	}
	return "", false
}

// Doer is the HTTP client a caller hands in (the tests hand in their own).
type Doer interface {
	Do(*http.Request) (*http.Response, error)
}

// ExchangeResult is { ok, key } or { ok: false, error } in words a person can act on.
type ExchangeResult struct {
	OK    bool
	Key   string
	Error string
}

// exchangeBody keeps the field order exchangeCode sends.
type exchangeBody struct {
	Code     string `json:"code"`
	Verifier string `json:"code_verifier"`
	Method   string `json:"code_challenge_method"`
}

// ExchangeCode trades the code for the key. do may be nil (http.DefaultClient).
func ExchangeCode(code, verifier string, do Doer) ExchangeResult {
	body, err := json.Marshal(exchangeBody{Code: code, Verifier: verifier, Method: "S256"})
	if err != nil {
		return ExchangeResult{Error: err.Error()}
	}
	req, err := http.NewRequest("POST", OpenRouterKeys, bytes.NewReader(body))
	if err != nil {
		return ExchangeResult{Error: err.Error()}
	}
	req.Header.Set("content-type", "application/json")
	if do == nil {
		do = http.DefaultClient
	}
	res, err := do.Do(req)
	if err != nil {
		return ExchangeResult{Error: "could not reach openrouter.ai: " + sliceRunes(err.Error(), 120)}
	}
	defer res.Body.Close()
	var data any
	if b, err := io.ReadAll(res.Body); err == nil {
		_ = json.Unmarshal(b, &data)
	}
	obj := asObj(data)
	status := res.StatusCode
	if status >= 200 && status < 300 {
		if key, isString := obj["key"].(string); isString && key != "" {
			return ExchangeResult{OK: true, Key: key}
		}
	}
	if status == 403 {
		return ExchangeResult{Error: "the sign-in code was refused or has expired (codes last 10 minutes); start again"}
	}
	msg := "from openrouter.ai"
	if e, present := obj["error"]; present {
		var text any = e
		if o, isObj := e.(map[string]any); isObj {
			text = o["message"]
		}
		if s, isString := text.(string); isString {
			msg = sliceRunes(s, 160)
		}
	}
	shown := "no answer"
	if status != 0 {
		shown = fmt.Sprintf("%d", status)
	}
	return ExchangeResult{Error: shown + " " + msg}
}
