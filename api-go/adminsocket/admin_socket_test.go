package adminsocket

import (
	"bytes"
	"io"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"app/core"
)

// start listens on a private socket under the test's temp dir and stops it after the test.
func start(t *testing.T, handle func(core.Obj) core.Obj) string {
	t.Helper()
	dir := filepath.Join(t.TempDir(), "admin")
	t.Setenv("ADMIN_SOCKET_DIR", dir)
	windowsForTests = true
	t.Cleanup(func() { windowsForTests = false })
	if err := Start(handle); err != nil {
		t.Fatalf("Start: %v", err)
	}
	t.Cleanup(Stop)
	return dir
}

func dialLine(t *testing.T, request string) string {
	t.Helper()
	conn, err := net.Dial("unix", SocketPath())
	if err != nil {
		t.Fatalf("dial: %v", err)
	}
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(5 * time.Second))
	if _, err := conn.Write([]byte(request)); err != nil {
		t.Fatalf("write: %v", err)
	}
	data, err := io.ReadAll(conn)
	if err != nil {
		t.Fatalf("read: %v", err)
	}
	return strings.TrimSuffix(string(data), "\n")
}

func TestAdminSocketProtocol(t *testing.T) {
	dir := start(t, func(msg core.Obj) core.Obj {
		if core.Str(msg, "cmd") == "boom" {
			panic("boom")
		}
		return core.Obj{"cmd": core.Str(msg, "cmd"), "ok": true}
	})

	res, err := Ask(core.Obj{"cmd": "recover"}, 0)
	if err != nil {
		t.Fatalf("Ask: %v", err)
	}
	if core.Str(res, "cmd") != "recover" || !core.Bool(res, "ok") {
		t.Errorf("answer: %v", res)
	}
	if got := dialLine(t, "not json\n"); got != `{"error":"not JSON"}` {
		t.Errorf("bad JSON: %s", got)
	}
	if got := dialLine(t, `{"cmd":"boom"}`+"\n"); got != `{"error":"server error"}` {
		t.Errorf("panicking handler: %s", got)
	}
	if got := dialLine(t, strings.Repeat("x", 5000)); !strings.Contains(got, "request too long") {
		t.Errorf("long request: %s", got)
	}
	if runtime.GOOS != "windows" {
		if st, err := os.Stat(SocketPath()); err != nil || st.Mode().Perm() != 0o600 {
			t.Errorf("socket mode: %v %v", st, err)
		}
		if st, err := os.Stat(dir); err != nil || st.Mode().Perm() != 0o700 {
			t.Errorf("directory mode: %v %v", st, err)
		}
	}
}

func TestAdminSocketTimeout(t *testing.T) {
	start(t, func(core.Obj) core.Obj {
		time.Sleep(300 * time.Millisecond)
		return core.Obj{"ok": true}
	})
	if _, err := Ask(core.Obj{"cmd": "slow"}, 40); err == nil || err.Error() != "no answer" {
		t.Fatalf("want no answer, got %v", err)
	}
}

func TestPrivateDirRefusesOpenDirectory(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("no Unix mode bits")
	}
	dir := filepath.Join(t.TempDir(), "open")
	if err := os.Mkdir(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("ADMIN_SOCKET_DIR", dir)
	if err := Start(func(core.Obj) core.Obj { return core.Obj{} }); err == nil {
		Stop()
		t.Fatal("started in a directory open to others")
	}
}

func TestSocketDirRules(t *testing.T) {
	t.Setenv("ADMIN_SOCKET_DIR", "")
	t.Setenv("DATA_DIR", filepath.Join(t.TempDir(), "data"))
	p := SocketPath()
	base := filepath.Base(filepath.Dir(p))
	if filepath.Base(p) != "admin.sock" || !strings.HasPrefix(base, "opengym-admin-") {
		t.Errorf("default socket path: %s", p)
	}
	if filepath.Dir(filepath.Dir(p)) != os.TempDir() {
		t.Errorf("socket directory is not under the temp dir: %s", p)
	}
	if SocketPath() != p {
		t.Error("the default path is not stable")
	}
	t.Setenv("DATA_DIR", filepath.Join(t.TempDir(), "other"))
	if SocketPath() == p {
		t.Error("two data directories share one socket")
	}
}

func TestRecoverRun(t *testing.T) {
	expires := time.Date(2026, 11, 6, 10, 0, 0, 0, time.UTC).UnixMilli()
	start(t, func(msg core.Obj) core.Obj {
		if core.Str(msg, "name") == "Many" {
			return core.Obj{"error": "more than one profile has that name", "matches": core.Arr{
				core.Obj{"id": "u1", "name": "Many", "owner": true, "created": "2026-01-02"},
				core.Obj{"id": "u2", "name": "Many", "admin": true},
			}}
		}
		return core.Obj{"code": "TR-ABCDE-FGHIJ", "name": "Marco", "id": "u1", "owner": true, "expires": float64(expires)}
	})

	var out, errb bytes.Buffer
	if code := Run([]string{"Marco"}, &out, &errb); code != 0 {
		t.Fatalf("Run: exit %d, stderr %q", code, errb.String())
	}
	want := "Recovery code for \"Marco\" (u1, owner):\n\n    TR-ABCDE-FGHIJ\n\n" +
		"Valid once, until 2026-11-06T10:00:00.000Z. Every session of the profile has been signed out.\n" +
		"On the sign-in screen: \"Lost access?\" -> \"I have a code\". The device gets a new passkey and is signed in.\n"
	if out.String() != want {
		t.Errorf("output:\n%q\nwant:\n%q", out.String(), want)
	}

	out.Reset()
	errb.Reset()
	if code := Run([]string{"--id", "", "Many"}, &out, &errb); code != 1 {
		t.Fatalf("ambiguous name: exit %d", code)
	}
	wantErr := "more than one profile has that name\n" +
		"  --id u1   \"Many\" (owner), created 2026-01-02\n" +
		"  --id u2   \"Many\" (admin), created unknown\n"
	if errb.String() != wantErr {
		t.Errorf("stderr:\n%q\nwant:\n%q", errb.String(), wantErr)
	}
}

func TestRecoverUsageAndNotRunning(t *testing.T) {
	var out, errb bytes.Buffer
	if code := Run(nil, &out, &errb); code != 2 || !strings.Contains(out.String(), "usage: ") {
		t.Errorf("no args: exit %d, out %q", code, out.String())
	}
	out.Reset()
	if code := Run([]string{"--help"}, &out, &errb); code != 2 || !strings.Contains(out.String(), "usage: ") {
		t.Errorf("--help alone: exit %d, out %q", code, out.String())
	}
	out.Reset()
	if code := Run([]string{"--help", "Marco"}, &out, &errb); code != 0 || !strings.Contains(out.String(), "usage: ") {
		t.Errorf("--help with a name: exit %d, out %q", code, out.String())
	}

	t.Setenv("ADMIN_SOCKET_DIR", filepath.Join(t.TempDir(), "none"))
	out.Reset()
	errb.Reset()
	if code := Run([]string{"Marco"}, &out, &errb); code != 1 {
		t.Fatalf("not running: exit %d, stderr %q", code, errb.String())
	}
	if !strings.Contains(errb.String(), "The openGym server is not running here (no ") {
		t.Errorf("not running message: %q", errb.String())
	}
}
