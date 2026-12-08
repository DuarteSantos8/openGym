package adminsocket

import (
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"strings"
	"syscall"
	"time"

	"app/core"
)

// Run is recover.js: a one-time recovery code for a profile that lost every way in (#584), from
// the server itself. It asks the running server over the admin socket and prints the code; the
// person enters it on the sign-in screen.
//
// It returns the process exit code: 0 a code was made, 1 the server answered with an error or
// could not be reached, 2 usage. The server exposes it as a console command.
func Run(args []string, stdout, stderr io.Writer) int {
	var id string
	words := make([]string, 0)
	help := false
	for i := 0; i < len(args); i++ {
		switch {
		case args[i] == "--id":
			if i+1 < len(args) {
				i++
				id = args[i]
			} else {
				id = ""
			}
		case args[i] == "--help" || args[i] == "-h":
			help = true
		case !strings.HasPrefix(args[i], "-"):
			words = append(words, args[i])
		}
	}
	name := strings.TrimSpace(strings.Join(words, " "))

	if (name == "" && id == "") || help {
		fmt.Fprintln(stdout, `usage: node recover.js "<profile name>"   |   node recover.js --id <profile id>`)
		if name != "" || id != "" {
			return 0
		}
		return 2
	}

	msg := core.Obj{"cmd": "recover"}
	if id != "" {
		msg["id"] = id
	} else {
		msg["name"] = name
	}
	r, err := Ask(msg, 0)
	if err != nil {
		if notRunning(err) {
			fmt.Fprintf(stderr, "The openGym server is not running here (no %s). Start it first (docker compose up -d), then run this again inside it.\n", SocketPath())
		} else {
			fmt.Fprintf(stderr, "Could not ask the server: %s\n", err)
		}
		return 1
	}

	if core.Truthy(r["code"]) {
		who := ""
		if core.Truthy(r["owner"]) {
			who = ", owner"
		} else if core.Truthy(r["admin"]) {
			who = ", admin"
		}
		fmt.Fprintf(stdout, "Recovery code for \"%s\" (%s%s):\n\n", core.Text(r["name"]), core.Text(r["id"]), who)
		fmt.Fprintf(stdout, "    %s\n\n", core.Text(r["code"]))
		fmt.Fprintf(stdout, "Valid once, until %s. Every session of the profile has been signed out.\n", isoTime(core.Num(r, "expires")))
		fmt.Fprintln(stdout, `On the sign-in screen: "Lost access?" -> "I have a code". The device gets a new passkey and is signed in.`)
		return 0
	}

	text := "the server did not make a code"
	if core.Truthy(r["error"]) {
		text = core.Text(r["error"])
	}
	fmt.Fprintln(stderr, text)
	for _, m := range core.Records(r["matches"]) {
		who := ""
		if core.Truthy(m["owner"]) {
			who = " (owner)"
		} else if core.Truthy(m["admin"]) {
			who = " (admin)"
		}
		created := "unknown"
		if core.Truthy(m["created"]) {
			created = core.Text(m["created"])
		}
		fmt.Fprintf(stderr, "  --id %s   \"%s\"%s, created %s\n", core.Text(m["id"]), core.Text(m["name"]), who, created)
	}
	return 1
}

// isoTime is new Date(ms).toISOString().
func isoTime(ms float64) string {
	return time.UnixMilli(int64(ms)).UTC().Format("2006-01-02T15:04:05.000Z")
}

// notRunning is recover.js's ENOENT / ECONNREFUSED. Where the platform reports a missing socket
// differently (Windows says "dead network"), a socket file that is not there tells the same story.
func notRunning(err error) bool {
	if errors.Is(err, fs.ErrNotExist) || errors.Is(err, syscall.ECONNREFUSED) {
		return true
	}
	_, statErr := os.Lstat(SocketPath())
	return errors.Is(statErr, fs.ErrNotExist)
}
