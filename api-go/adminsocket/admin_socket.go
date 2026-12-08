/* The server's local admin socket (#584): how `recover` asks the running server for a recovery
 * code.
 *
 * Why a socket and not the file: the server keeps db.json in memory and writes all of it on
 * every change (saveDb). A second process editing db.json while the server runs would be
 * overwritten by the next save, or overwrite one the server just made. So the command never
 * touches the data: it asks the server, which makes the code through the same code path an
 * admin's request takes, in its own memory, and saves and audits it like any other change.
 *
 * Who may ask: whoever can open the socket. It is a Unix socket in a directory only this
 * process's user can enter (0700, checked: ours, not a symlink, nobody else's bits), the socket
 * itself 0600. In the Docker image that is root, which is who `docker compose exec api` runs as;
 * the Coach's jobs run as their own unprivileged user and cannot reach it, any more than they can
 * read /data. Being able to reach it is being able to read db.json anyway. Nothing listens on the
 * network. (Node refuses to start this on Windows; Go has Unix sockets there since Windows 10,
 * so the checks that make sense without Unix ownership and mode bits are kept and the others
 * are skipped.)
 *
 * The path is derived from the data directory, so two instances on one machine do not meet, and
 * the recover command finds it from the same environment the server has (DATA_DIR, or
 * ADMIN_SOCKET_DIR).
 */
package adminsocket

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"sync"
	"time"

	"app/core"
)

const (
	maxLine      = 4096
	connTimeout  = 5 * time.Second
	askTimeoutMs = 10000
)

// SocketDir is the directory the socket lives in: ADMIN_SOCKET_DIR, else a per-user,
// per-data-dir one in the temp dir (socketDir).
func SocketDir() string {
	if d := core.Env("ADMIN_SOCKET_DIR"); d != "" {
		return d
	}
	data, err := filepath.Abs(core.EnvOr("DATA_DIR", "/data"))
	if err != nil {
		data = core.EnvOr("DATA_DIR", "/data")
	}
	sum := sha256.Sum256([]byte(data))
	tag := hex.EncodeToString(sum[:])[:10]
	return filepath.Join(os.TempDir(), "opengym-admin-"+processUID()+"-"+tag)
}

// SocketPath is SocketDir()/admin.sock (socketPath).
func SocketPath() string { return filepath.Join(SocketDir(), "admin.sock") }

// windowsForTests lets this package's own tests exercise the protocol on a Windows machine.
var windowsForTests bool

var server struct {
	mu       sync.Mutex
	listener net.Listener
	path     string
}

// Start listens on the socket. handle answers one request ({cmd, ...}) with a plain object; each
// connection carries one JSON line in and one out. It returns an error when there is no safe
// place for the socket (the instance then runs without the command, as the JS logs and goes on).
//
// handle runs on the connection's own goroutine, without core.Mu: the boot code that passes it in
// wraps it in core.Locked, the way server.js's handler runs in the event loop.
func Start(handle func(msg core.Obj) core.Obj) error {
	// As server.js: no socket on Windows, where the owner and mode checks below cannot hold.
	if runtime.GOOS == "windows" && !windowsForTests {
		return nil
	}
	if err := privateDir(SocketDir()); err != nil {
		return err
	}
	file := SocketPath()
	// A socket left by the previous process; only ever one of ours, in our private directory.
	if st, err := os.Lstat(file); err == nil && st.Mode()&os.ModeSocket != 0 {
		_ = os.Remove(file)
	}
	ln, err := net.Listen("unix", file)
	if err != nil {
		return err
	}
	_ = os.Chmod(file, 0o600)
	server.mu.Lock()
	server.listener, server.path = ln, file
	server.mu.Unlock()
	go accept(ln, handle)
	return nil
}

// Stop closes the listener and removes the socket file (shutdown).
func Stop() {
	server.mu.Lock()
	ln, file := server.listener, server.path
	server.listener, server.path = nil, ""
	server.mu.Unlock()
	if ln != nil {
		_ = ln.Close()
		_ = os.Remove(file)
	}
}

func accept(ln net.Listener, handle func(core.Obj) core.Obj) {
	for {
		conn, err := ln.Accept()
		if err != nil {
			return
		}
		go serve(conn, handle)
	}
}

func serve(conn net.Conn, handle func(core.Obj) core.Obj) {
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(connTimeout))
	buf := make([]byte, 0, 512)
	chunk := make([]byte, 512)
	for {
		n, err := conn.Read(chunk)
		if n > 0 {
			buf = append(buf, chunk[:n]...)
			if len(buf) > maxLine {
				writeLine(conn, core.Obj{"error": "request too long"})
				drain(conn)
				return
			}
			if nl := bytes.IndexByte(buf, '\n'); nl >= 0 {
				writeLine(conn, answer(handle, buf[:nl]))
				return
			}
		}
		if err != nil {
			return
		}
	}
}

func answer(handle func(core.Obj) core.Obj, line []byte) (out core.Obj) {
	var msg core.Obj
	if core.Unmarshal(line, &msg) != nil {
		return core.Obj{"error": "not JSON"}
	}
	defer func() {
		if r := recover(); r != nil {
			core.LogError("admin socket", r)
			out = core.Obj{"error": "server error"}
		}
	}()
	return handle(msg)
}

func writeLine(conn net.Conn, out core.Obj) {
	b, err := core.Marshal(out)
	if err != nil {
		b = []byte("null")
	}
	_, _ = conn.Write(append(b, '\n'))
}

// drain takes in what the caller already wrote but we stopped reading, so closing the connection
// does not reset it before the caller reads the answer (Windows Unix sockets do).
func drain(conn net.Conn) {
	_ = conn.SetReadDeadline(time.Now().Add(200 * time.Millisecond))
	_, _ = io.Copy(io.Discard, conn)
}

// Ask sends one request to the running server and returns its answer (askAdminSocket). A timeout
// of 0 takes 10 seconds.
func Ask(msg core.Obj, timeoutMs int) (core.Obj, error) {
	if timeoutMs <= 0 {
		timeoutMs = askTimeoutMs
	}
	conn, err := net.DialTimeout("unix", SocketPath(), time.Duration(timeoutMs)*time.Millisecond)
	if err != nil {
		return nil, err
	}
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(time.Duration(timeoutMs) * time.Millisecond))
	payload, err := core.Marshal(msg)
	if err != nil {
		return nil, err
	}
	if _, err := conn.Write(append(payload, '\n')); err != nil {
		if isTimeout(err) {
			return nil, errors.New("no answer")
		}
		return nil, err
	}
	data, err := io.ReadAll(conn)
	if err != nil {
		if isTimeout(err) {
			return nil, errors.New("no answer")
		}
		return nil, err
	}
	var out core.Obj
	if core.Unmarshal(data, &out) != nil {
		return nil, fmt.Errorf("the server sent something unexpected")
	}
	return out, nil
}

func isTimeout(err error) bool {
	var ne net.Error
	return errors.As(err, &ne) && ne.Timeout()
}
