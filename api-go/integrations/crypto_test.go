package integrations

import (
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

const testSecret = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" // 'b' x 64

// Sealed by Node's api/integrations/crypto.js with testSecret (see TestNodeInterop for the live
// side): an existing file must still open after the swap.
const nodeSealed = "v1.OjeR_8iiTbeUY-Jg.4a7bjGYeHNOc6mEKr3Hv9g.b5cIGMOZxwSodW35k4-3arcDndOkddl5D4RA44nkXrLqCl-CeVc"
const nodePlain = "https://ha.example.com/api/webhook/abc"

func TestASealedValueOpensWithTheSameKeyAndPlaceOnly(t *testing.T) {
	key, err := DeriveKey(testSecret)
	if err != nil {
		t.Fatal(err)
	}
	s := Seal(key, nodePlain, "u1:c1:url")
	if !strings.HasPrefix(s, "v1.") {
		t.Errorf("prefix: %q", s)
	}
	if strings.Contains(s, "ha.example.com") {
		t.Error("nothing of the plain text on disk")
	}
	if got, ok := Open(key, s, "u1:c1:url"); !ok || got != nodePlain {
		t.Errorf("opens: %q %v", got, ok)
	}
	if _, ok := Open(key, s, "u2:c1:url"); ok {
		t.Error("moved to another profile")
	}
	if _, ok := Open(key, s, "u1:c1:secret"); ok {
		t.Error("moved to another field")
	}
	other, _ := DeriveKey(strings.Repeat("c", 64))
	if _, ok := Open(other, s, "u1:c1:url"); ok {
		t.Error("another server secret")
	}
	parts := strings.Split(s, ".")
	parts[3] = b64.EncodeToString([]byte("tampered"))
	if _, ok := Open(key, strings.Join(parts, "."), "u1:c1:url"); ok {
		t.Error("tampered")
	}
	if Seal(key, "x", "a") == Seal(key, "x", "a") {
		t.Error("a fresh nonce every time")
	}
	if _, ok := Open(key, Seal(key, "", ""), ""); !ok {
		t.Error("an empty plain text round-trips (empty ciphertext part)")
	}
	if _, err := DeriveKey(""); err == nil {
		t.Error("a missing secret must not derive a key")
	}
	if _, err := DeriveKey("short"); err == nil {
		t.Error("a short secret must not derive a key")
	}
}

// TestANodeSealedValueOpensInGo is the "existing connections still open" proof: the vector above
// was produced by Node from the same secret.
func TestANodeSealedValueOpensInGo(t *testing.T) {
	key, _ := DeriveKey(testSecret)
	if got, ok := Open(key, nodeSealed, "u1:c1:url"); !ok || got != nodePlain {
		t.Fatalf("got %q %v", got, ok)
	}
	if _, ok := Open(key, nodeSealed, "u1:c1:other"); ok {
		t.Fatal("the aad must be part of what is checked")
	}
}

func TestTheSignatureVerifiesAndRefusesAnotherBodySecretOrAnOldTimestamp(t *testing.T) {
	sec := NewSecret()
	if !regexp.MustCompile(`^ogwh_[A-Za-z0-9_-]{32}$`).MatchString(sec) {
		t.Errorf("newSecret: %q", sec)
	}
	if id := NewID(); !regexp.MustCompile(`^c_[A-Za-z0-9_-]{12}$`).MatchString(id) {
		t.Errorf("newId: %q", id)
	}
	if id := NewID("evt"); !strings.HasPrefix(id, "evt_") {
		t.Errorf("newId prefix: %q", id)
	}
	body := `{"version":1,"type":"workout.finished"}`
	ts := int64(1793000000)
	h := Signature(sec, body, ts)
	if !regexp.MustCompile(`^t=\d+,v1=[0-9a-f]{64}$`).MatchString(h) {
		t.Errorf("signature format: %q", h)
	}
	now := float64(ts) * 1000
	if !VerifySignature(sec, body, h, VerifyOpts{Now: now}) {
		t.Error("the signature must verify")
	}
	if VerifySignature(sec, body+" ", h, VerifyOpts{Now: now}) {
		t.Error("another body")
	}
	if VerifySignature(NewSecret(), body, h, VerifyOpts{Now: now}) {
		t.Error("another secret")
	}
	if VerifySignature(sec, body, Signature(sec, body, ts-3600), VerifyOpts{Now: now}) {
		t.Error("replayed an hour later")
	}
	// The same HMAC Node computes for the fixed secret and timestamp.
	if got, want := Signature("ogwh_0123456789abcdefghijklmnopqrstuv", `{"version":1}`, 1793000000),
		"t=1793000000,v1=579087cf05044edd2ba6446f76fd77cbea43158fe4dd3e7aaadc5d8dc0488424"; got != want {
		t.Errorf("Node's signature vector: got %q", got)
	}
}

// TestNodeInterop seals with the real api/integrations/crypto.js and opens in Go, then the
// reverse, so the key derivation, cipher, nonce and encoding stay byte-compatible.
func TestNodeInterop(t *testing.T) {
	node, err := exec.LookPath("node")
	if err != nil {
		t.Skip("node not installed")
	}
	js, err := filepath.Abs(filepath.Join("..", "..", "api", "integrations", "crypto.js"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(js); err != nil {
		t.Skip("api/integrations/crypto.js not found")
	}
	script := strings.Join([]string{
		"const { pathToFileURL } = await import('node:url');",
		"const m = await import(pathToFileURL(process.argv[1]).href);",
		"const mode = process.argv[2], secret = process.argv[3], a = process.argv[4], b = process.argv[5];",
		"if (mode === 'seal') process.stdout.write(m.seal(m.deriveKey(secret), a, b));",
		"else process.stdout.write(m.open(m.deriveKey(secret), a, b) ?? 'NULL');",
	}, "\n")
	nodeRun := func(mode, a, b string) string {
		t.Helper()
		out, err := exec.Command(node, "--input-type=module", "-e", script, js, mode, testSecret, a, b).Output()
		if err != nil {
			t.Fatalf("node %s: %v", mode, err)
		}
		return string(out)
	}

	key, _ := DeriveKey(testSecret)
	fromNode := nodeRun("seal", "https://ha.example.com/api/webhook/abc", "u1:c1:url")
	if got, ok := Open(key, fromNode, "u1:c1:url"); !ok || got != nodePlain {
		t.Fatalf("node sealed, go must open: %q %v", got, ok)
	}
	fromGo := Seal(key, "https://ntfy.sh/secret-topic", "u1:c1:url")
	if got := nodeRun("open", fromGo, "u1:c1:url"); got != "https://ntfy.sh/secret-topic" {
		t.Fatalf("go sealed, node must open: %q", got)
	}
	if got := nodeRun("open", fromGo, "u1:c1:other"); got != "NULL" {
		t.Fatalf("node must refuse the wrong aad: %q", got)
	}
}
