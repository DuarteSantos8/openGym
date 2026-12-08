package admin

import (
	"strings"
	"testing"

	"app/core"
)

// server.js's admin-socket handler (recover.js asks it): by name, by id, the ambiguous and the
// refused cases, and a code that was saved.
func TestRecoverCommandAnswersAsServerJS(t *testing.T) {
	w := start(t, nil, `{"users": [
	  {"id": "u1", "name": "Ana", "created": "2026-01-01T00:00:00.000Z", "admin": true},
	  {"id": "u2", "name": "Bo"}, {"id": "u3", "name": "bo "},
	  {"id": "u4", "name": "Off", "disabled": true}
	]}`)
	ask := func(msg core.Obj) (out core.Obj) {
		core.Locked(func() { out = recoverCmd(msg) })
		return out
	}
	for _, c := range []struct {
		msg  core.Obj
		want string
	}{
		{core.Obj{"cmd": "nope"}, "unknown command"},
		{core.Obj{"cmd": "recover", "name": "Nobody"}, "no profile with that name"},
		{core.Obj{"cmd": "recover", "id": "zz"}, "no profile with that id"},
		{core.Obj{"cmd": "recover", "name": "BO"}, "several profiles have that name: pick one with --id"},
		{core.Obj{"cmd": "recover", "name": "off"}, "that profile is disabled: enable it in the admin dashboard first"},
	} {
		if got := core.Str(ask(c.msg), "error"); got != c.want {
			t.Errorf("%v: error %q, want %q", c.msg, got, c.want)
		}
	}
	if m := ask(core.Obj{"cmd": "recover", "name": "bo"}); len(core.List(m, "matches")) != 2 {
		t.Errorf("matches = %v", m["matches"])
	}
	out := ask(core.Obj{"cmd": "recover", "name": "ana"})
	if out["id"] != "u1" || out["owner"] != true || out["admin"] != true || core.Str(out, "code") == "" || out["expires"] == nil {
		t.Fatalf("recover ana = %v", out)
	}
	if by := ask(core.Obj{"cmd": "recover", "id": "u2"}); by["id"] != "u2" || by["created"] != nil {
		t.Fatalf("recover by id = %v", by)
	}
	if !strings.Contains(strings.Join(func() (ev []string) {
		for _, r := range w.audit() {
			ev = append(ev, core.Text(r["ev"]))
		}
		return
	}(), ","), "recovery") {
		t.Errorf("no recovery event in the audit log: %v", w.audit())
	}
}
