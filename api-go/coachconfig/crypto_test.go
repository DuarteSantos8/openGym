/* The swap's one hard compatibility promise: credentials already filed by the Node server must
   still decrypt here, and credentials filed here must decrypt there. coach.json holds only the
   ciphertext, so nothing but this test can tell whether the key derivation, the cipher, the
   layout (iv || tag || ciphertext) and the encoding (base64) still match. */

package coachconfig

import (
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"app/core"
)

func TestNodeCryptoCompat(t *testing.T) {
	dir := tempData(t)
	node, err := exec.LookPath("node")
	if err != nil {
		t.Skip("node is not installed")
	}
	js, err := filepath.Abs(filepath.Join("..", "..", "api", "coach", "config.js"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(js); err != nil {
		t.Skipf("%s: %v", js, err)
	}

	// Go files a credential, Node decrypts it; Node files one, Go decrypts it.
	goBlob, err := Encrypt(core.Obj{"token": "go-token", "n": 7.0})
	if err != nil {
		t.Fatal(err)
	}
	script := `
const { pathToFileURL } = await import('node:url');
const cfg = await import(pathToFileURL(process.env.COACH_JS).href);
process.stdout.write(JSON.stringify({
  enc: cfg.encrypt({ token: 'node-token', n: 7 }),
  dec: cfg.decrypt(process.env.GO_BLOB)
}));
`
	cmd := exec.Command(node, "--input-type=module", "-e", script)
	cmd.Env = append(os.Environ(), "DATA_DIR="+dir, "COACH_JS="+js, "GO_BLOB="+goBlob)
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("node: %v\n%s", err, out)
	}
	var got struct {
		Enc string   `json:"enc"`
		Dec core.Obj `json:"dec"`
	}
	if err := json.Unmarshal(out, &got); err != nil {
		t.Fatalf("node said %q: %v", out, err)
	}

	fromNode := Decrypt(got.Enc)
	if fromNode == nil {
		t.Fatal("a credential encrypted by the Node server did not decrypt here")
	}
	eq(t, fromNode["token"], "node-token")
	eq(t, fromNode["n"], 7.0)

	if got.Dec == nil {
		t.Fatal("a credential encrypted here did not decrypt in the Node server")
	}
	eq(t, got.Dec["token"], "go-token")
	eq(t, got.Dec["n"], 7.0)
}
