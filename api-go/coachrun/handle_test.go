// The per-profile coach handle: stable, instance-keyed and never the uid. api/coach/handle.js has
// no test of its own, so this pins the properties its callers rely on.
package coachrun

import (
	"os"
	"path/filepath"
	"regexp"
	"testing"
)

func writeSecret(t *testing.T, dir, secret string) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(dir, "secret"), []byte(secret), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("DATA_DIR", dir)
}

func TestHandleForIsStableInstanceKeyedAndNeverTheUID(t *testing.T) {
	dir := t.TempDir()
	writeSecret(t, dir, "s3cret\n")
	handle, err := HandleFor("u-1")
	if err != nil {
		t.Fatal(err)
	}
	if len(handle) != HandleLength || !regexp.MustCompile(`^[A-Za-z0-9_-]+$`).MatchString(handle) {
		t.Fatalf("got %q", handle)
	}
	if again, _ := HandleFor("u-1"); again != handle {
		t.Fatal("the same uid got a different handle")
	}
	if other, _ := HandleFor("u-2"); other == handle {
		t.Fatal("two profiles share a handle")
	}
	writeSecret(t, dir, "another-instance\n")
	if moved, _ := HandleFor("u-1"); moved == handle {
		t.Fatal("a handle survived a change of instance secret")
	}
}

func TestHandleForRefusesWithoutTheInstanceSecret(t *testing.T) {
	t.Setenv("DATA_DIR", t.TempDir())
	if handle, err := HandleFor("u-1"); err == nil {
		t.Fatalf("minted %q from no secret", handle)
	}
}
