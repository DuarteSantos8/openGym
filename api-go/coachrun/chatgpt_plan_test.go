// ChatGPT plan usage (preview, COACH_CHATGPT_PLAN=on): the sign-in request as OpenAI's
// open-source guide spells it, the pasted callback, the ID token check and the Responses stream.
// Ported from the chatgpt-plan.js cases of api/test/chatgpt-plan.test.js (the adapter and config
// cases belong to another unit).
package coachrun

import (
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"math/big"
	"net/url"
	"reflect"
	"regexp"
	"strings"
	"testing"

	"app/core"
)

func TestTheFirstSignInRegistersADynamicAgentWithPKCE(t *testing.T) {
	raw, pending, err := StartSignIn(core.Obj{"hostId": "urn:uuid:1"})
	if err != nil {
		t.Fatal(err)
	}
	u, err := url.Parse(raw)
	if err != nil {
		t.Fatal(err)
	}
	if got := u.Scheme + "://" + u.Host + u.Path; got != "https://auth.openai.com/api/accounts/authorize" {
		t.Fatalf("got %q", got)
	}
	q := u.Query()
	want := map[string]string{
		"client_id":             "dynamic_agent_client",
		"agent_name_hint":       "openGym",
		"ext_agent_host_id":     "urn:uuid:1",
		"redirect_uri":          "http://127.0.0.1:1455/auth/callback",
		"scope":                 "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct",
		"resource":              "https://api.openai.com/v1",
		"code_challenge_method": "S256",
	}
	for k, v := range want {
		if got := q.Get(k); got != v {
			t.Fatalf("%s: got %q, want %q", k, got, v)
		}
	}
	sum := sha256.Sum256([]byte(core.Str(pending, "verifier")))
	if got, want := q.Get("code_challenge"), base64.RawURLEncoding.EncodeToString(sum[:]); got != want {
		t.Fatalf("code_challenge: got %q, want %q", got, want)
	}

	// Again with the saved registration: no name hint, the issued id, the old ID token as a hint.
	againRaw, _, err := StartSignIn(core.Obj{"hostId": "urn:uuid:1", "clientId": "oaiapp_x", "idTokenHint": "h"})
	if err != nil {
		t.Fatal(err)
	}
	again, _ := url.Parse(againRaw)
	aq := again.Query()
	if aq.Get("client_id") != "oaiapp_x" {
		t.Fatalf("got %q", aq.Get("client_id"))
	}
	if _, present := aq["agent_name_hint"]; present {
		t.Fatal("a saved registration was named again")
	}
	if aq.Get("id_token_hint") != "h" {
		t.Fatalf("got %q", aq.Get("id_token_hint"))
	}
	if !regexp.MustCompile(`^urn:uuid:[0-9a-f-]{36}$`).MatchString(NewHostID()) {
		t.Fatalf("got %q", NewHostID())
	}
}

func TestThePastedCallbackChecksTheStateAndKeepsTheIssuedClientID(t *testing.T) {
	_, pending, err := StartSignIn(core.Obj{"hostId": "h"})
	if err != nil {
		t.Fatal(err)
	}
	at := func(q url.Values) string {
		return "http://127.0.0.1:1455/auth/callback?" + q.Encode()
	}
	state := core.Str(pending, "state")
	good := parseCallback(t, at(url.Values{"code": {"c"}, "state": {state}, "client_id": {"oaiapp_1"}}), pending)
	if want := (core.Obj{"ok": true, "code": "c", "clientId": "oaiapp_1"}); !reflect.DeepEqual(good, want) {
		t.Fatalf("got %v", good)
	}
	if parseCallback(t, at(url.Values{"code": {"c"}, "state": {"other"}, "client_id": {"oaiapp_1"}}), pending)["ok"] != false {
		t.Fatal("a state from another sign-in was accepted")
	}
	if e := core.Str(parseCallback(t, at(url.Values{"error": {"access_denied"}, "state": {state}}), pending), "error"); !strings.Contains(e, "not allowed") {
		t.Fatalf("got %q", e)
	}
	if e := core.Str(parseCallback(t, at(url.Values{"code": {"c"}, "state": {state}}), pending), "error"); !strings.Contains(e, "did not finish") {
		t.Fatalf("got %q", e)
	}
	if parseCallback(t, "code=c&state="+state+"&client_id=oaiapp_1", pending)["ok"] != true {
		t.Fatal("the query alone works too")
	}
	expired := core.Num(pending, "at") + PendingTTLMs + 1
	if parseCallback(t, at(url.Values{"code": {"c"}, "state": {state}, "client_id": {"x"}}), pending, expired)["ok"] != false {
		t.Fatal("an expired sign-in was accepted")
	}
}

func parseCallback(t *testing.T, raw string, pending core.Obj, now ...float64) core.Obj {
	t.Helper()
	at := core.NowMs()
	if len(now) > 0 {
		at = now[0]
	}
	return ParseCallback(raw, pending, at)
}

func TestTheIDTokenIsCheckedAgainstTheKeySet(t *testing.T) {
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	jwk := core.Obj{
		"kty": "RSA", "kid": "k1", "alg": "RS256",
		"n": b64(key.PublicKey.N.Bytes()),
		"e": b64(big.NewInt(int64(key.PublicKey.E)).Bytes()),
	}
	jwks := core.Obj{"keys": core.Arr{jwk}}
	good := core.Obj{
		"iss": Issuer, "aud": "oaiapp_1", "exp": core.NowMs()/1000 + 600,
		"nonce": "n", "sub": "s", "email": "a@b.c",
	}
	with := func(k string, v any) core.Obj {
		out := core.Clone(good)
		out[k] = v
		return out
	}
	check := func(token string) core.Obj {
		return VerifyIDToken(token, jwks, core.Obj{"audience": "oaiapp_1", "nonce": "n"})
	}
	for name, claims := range map[string]core.Obj{
		"good":     good,
		"audience": with("aud", "other"),
		"issuer":   with("iss", "https://evil"),
		"nonce":    with("nonce", "x"),
		"expired":  with("exp", 1),
	} {
		wantOK := name == "good"
		if got := check(signIDToken(t, key, "k1", claims))["ok"]; got != wantOK {
			t.Fatalf("%s: got %v", name, got)
		}
	}
	if check(signIDToken(t, key, "k2", good))["ok"] != false {
		t.Fatal("a key the set does not carry was accepted")
	}
	bits := strings.Split(signIDToken(t, key, "k1", good), ".")
	forged, _ := core.Marshal(with("email", "x@y.z"))
	bits[1] = base64.RawURLEncoding.EncodeToString(forged)
	if check(strings.Join(bits, "."))["ok"] != false {
		t.Fatal("a forged payload was accepted")
	}
	if !PlanGranted("openid chatgpt.tokens.use.direct") || PlanGranted("openid profile") {
		t.Fatal("planGranted")
	}
}

func signIDToken(t *testing.T, key *rsa.PrivateKey, kid string, claims core.Obj) string {
	t.Helper()
	header, _ := core.Marshal(core.Obj{"alg": "RS256", "kid": kid})
	payload, _ := core.Marshal(claims)
	hp := b64(header) + "." + b64(payload)
	sum := sha256.Sum256([]byte(hp))
	sig, err := rsa.SignPKCS1v15(rand.Reader, key, crypto.SHA256, sum[:])
	if err != nil {
		t.Fatal(err)
	}
	return hp + "." + b64(sig)
}

func TestTheRequestFollowsThePreviewRulesAndTheStreamFolds(t *testing.T) {
	b := ResponsesBody(core.Obj{"model": "m", "prompt": "p", "instructions": "i"})
	if b["store"] != false || b["stream"] != true {
		t.Fatalf("got %v", b)
	}
	if want := (core.Arr{core.Obj{"role": "user", "content": "p"}}); !reflect.DeepEqual(b["input"], want) {
		t.Fatalf("got %v", b["input"])
	}
	for _, k := range []string{"max_output_tokens", "temperature", "metadata", "previous_response_id", "user"} {
		if _, present := b[k]; present {
			t.Fatalf("the preview refuses %s", k)
		}
	}

	ev := func(typ string, extra core.Obj) core.Obj {
		data := core.Obj{"type": typ}
		for k, v := range extra {
			data[k] = v
		}
		return core.Obj{"event": typ, "data": data}
	}
	got := FoldResponses(core.Arr{
		ev("response.output_text.delta", core.Obj{"delta": `{"a"`}),
		ev("response.output_text.delta", core.Obj{"delta": ":1}"}),
		ev("response.completed", nil),
	})
	if got["ok"] != true || got["text"] != `{"a":1}` {
		t.Fatalf("got %v", got)
	}
	lim := FoldResponses(core.Arr{ev("response.failed", core.Obj{
		"response": core.Obj{"error": core.Obj{"code": "subscription_sharing_usage_limit_exceeded"}},
	})})
	if lim["limit"] != true || !strings.Contains(core.Str(lim, "error"), "chatgpt.com/settings/usage") {
		t.Fatalf("got %v", lim)
	}
	if FoldResponses(core.Arr{ev("response.output_text.delta", core.Obj{"delta": "x"})})["ok"] != false {
		t.Fatal("no completed event is not an answer")
	}
}
