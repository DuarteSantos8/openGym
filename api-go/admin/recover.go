package admin

import (
	"log"

	"app/adminsocket"
	"app/core"
	"app/password"
	"app/platform"
)

// The server's own command for a locked-out owner or admin (#584, recover.js): asked over the
// local admin socket. One command: a recovery code for a profile named, or picked by id when
// several share the name.
func init() {
	core.OnStart(func() error {
		if err := adminsocket.Start(func(msg core.Obj) (out core.Obj) {
			core.Locked(func() { out = recoverCmd(msg) })
			return out
		}); err != nil {
			log.Printf("admin socket: %v (the recover command is unavailable)", err)
		}
		return nil
	})
}

func recoverCmd(msg core.Obj) core.Obj {
	if msg == nil || core.Str(msg, "cmd") != "recover" {
		return core.Obj{"error": "unknown command"}
	}
	id, _ := msg["id"].(string)
	name, _ := msg["name"].(string)
	k := password.NameKey(name)
	var found []core.Obj
	for _, u := range core.Records(core.Table("users")) {
		if (id != "" && core.Str(u, "id") == id) || (id == "" && k != "" && (password.NameKey(core.Str(u, "name")) == k || core.Str(u, "email") == k)) {
			found = append(found, u)
		}
	}
	row := func(u core.Obj) core.Obj {
		created := u["created"]
		if !core.Truthy(created) {
			created = nil
		}
		return core.Obj{"id": u["id"], "name": u["name"], "created": created, "admin": core.IsAdmin(u), "owner": core.IsOwner(u)}
	}
	switch {
	case len(found) == 0 && id != "":
		return core.Obj{"error": "no profile with that id"}
	case len(found) == 0:
		return core.Obj{"error": "no profile with that name"}
	case len(found) > 1:
		matches := core.Arr{}
		for _, u := range found {
			matches = append(matches, row(u))
		}
		return core.Obj{"error": "several profiles have that name: pick one with --id", "matches": matches}
	}
	u := found[0]
	if core.Truthy(u["disabled"]) {
		return core.Obj{"error": "that profile is disabled: enable it in the admin dashboard first"}
	}
	code, link := platform.IssueRecovery(nil, u, nil)
	out := row(u)
	out["code"], out["expires"] = code, link["exp"]
	return out
}
