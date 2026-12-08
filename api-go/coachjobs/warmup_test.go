/*
	Ported from api/test/warmup.test.js: the prefix warmup pings only an unkeyed, instance-mode

`compatible` endpoint, once per chat kind, with the real rules prefix.

The JS test injects a fake fetch. Here the endpoint is a real loopback server on the allow-list,
because the provider registry's HTTPS adapters build their own client and do not take one.
*/
package coachjobs

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"app/coachconfig"
	"app/coachkit"
	"app/core"
	"app/netguard"
)

// warmServer answers every chat completion and records the request bodies.
type warmServer struct {
	base string
	mu   sync.Mutex
	seen []core.Obj
}

func newWarmServer(t *testing.T) *warmServer {
	t.Helper()
	w := &warmServer{}
	srv := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, req *http.Request) {
		body, _ := io.ReadAll(req.Body)
		var m core.Obj
		_ = core.Unmarshal(body, &m)
		w.mu.Lock()
		w.seen = append(w.seen, m)
		w.mu.Unlock()
		rw.Header().Set("content-type", "application/json")
		rw.Write([]byte(`{"choices":[{"message":{"content":"{\"coach_contract\":1}"},"finish_reason":"stop"}]}`))
	}))
	t.Cleanup(srv.Close)
	w.base = srv.URL
	return w
}

func (w *warmServer) bodies() []core.Obj {
	w.mu.Lock()
	defer w.mu.Unlock()
	out := make([]core.Obj, len(w.seen))
	copy(out, w.seen)
	return out
}

func compatibleCfg(t *testing.T, base string) {
	t.Helper()
	t.Setenv("INTEGRATIONS_ALLOW_LAN", "1")
	netguard.SetAllowedPrivateIPs("127.0.0.1")
	t.Cleanup(func() { netguard.SetAllowedPrivateIPs("") })
	saveCfg(t, core.Obj{
		"enabled": true, "provider": "compatible",
		"models":          core.Obj{"compatible": "m1"},
		"providerOptions": core.Obj{"compatible": core.Obj{"baseUrl": base}},
	})
}

func TestWarmupPingsTheCompatibleEndpointOncePerChatKind(t *testing.T) {
	tempData(t)
	w := newWarmServer(t)
	compatibleCfg(t, w.base)
	var r core.Obj
	withMu(func() { r = WarmOnce(func(string) {}, nil) })
	if !core.Truthy(r["ok"]) {
		t.Fatalf("WarmOnce = %v", r)
	}
	seen := w.bodies()
	if len(seen) != 2 {
		t.Fatalf("%d requests, want 2", len(seen))
	}
	first := core.Records(core.List(seen[0], "messages"))
	second := core.Records(core.List(seen[1], "messages"))
	review := coachkit.BuildPromptParts("review", core.Obj{}, nil).System
	if !strings.HasSuffix(core.Str(second[0], "content"), review) {
		t.Fatal("review is warmed LAST, so the single live slot ends up holding it")
	}
	debrief := coachkit.BuildPromptParts("debrief", core.Obj{}, nil).System
	if !strings.HasSuffix(core.Str(first[0], "content"), debrief) {
		t.Fatal("debrief is not the first ping")
	}
	if got := core.Str(seen[0], "model"); got != "m1" {
		t.Fatalf("model = %q, want m1", got)
	}

	// Cloud providers are never pinged.
	saveCfg(t, core.Obj{"provider": "anthropic"})
	var after core.Obj
	withMu(func() { after = WarmOnce(func(string) {}, nil) })
	if !core.Truthy(after["skipped"]) {
		t.Fatalf("WarmOnce(anthropic) = %v, want skipped", after)
	}
	if got := len(w.bodies()); got != 2 {
		t.Fatalf("%d requests after the switch, want the two from before", got)
	}
}

func TestAKeyedEndpointIsNeverWarmed(t *testing.T) {
	tempData(t)
	w := newWarmServer(t)
	compatibleCfg(t, w.base)
	blob, err := coachconfig.Encrypt(core.Obj{"token": "sk-test"})
	if err != nil {
		t.Fatal(err)
	}
	withMu(func() { coachconfig.SaveAuth("compatible", core.Obj{"type": "apikey", "data": blob}) })
	var r core.Obj
	withMu(func() { r = WarmOnce(func(string) {}, nil) })
	if !core.Truthy(r["skipped"]) {
		t.Fatalf("WarmOnce = %v, want skipped", r)
	}
	if got := len(w.bodies()); got != 0 {
		t.Fatalf("%d requests left, want none: the endpoint wants a key", got)
	}
}

func TestPerProfileCredentialsAreNeverWarmed(t *testing.T) {
	tempData(t)
	w := newWarmServer(t)
	compatibleCfg(t, w.base)
	saveCfg(t, core.Obj{"authMode": "profile"})
	var r core.Obj
	withMu(func() { r = WarmOnce(func(string) {}, nil) })
	if !core.Truthy(r["skipped"]) {
		t.Fatalf("WarmOnce = %v, want skipped", r)
	}
	if got := len(w.bodies()); got != 0 {
		t.Fatalf("%d requests left, want none", got)
	}
}
