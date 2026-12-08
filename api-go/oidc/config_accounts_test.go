package oidc

// The config and accounts cases of api/test/oidc-jwt.test.js (the ID token cases are in
// jwt_test.go).

import (
	"reflect"
	"strings"
	"testing"

	"app/core"
)

const iss = "https://id.example.com"

func envOf(m map[string]string) func(string) string {
	return func(k string) string { return m[k] }
}

func TestReadConfig(t *testing.T) {
	if ReadConfig(envOf(nil), "https://gym.x").Enabled {
		t.Fatal("off without issuer and client")
	}
	half := ReadConfig(envOf(map[string]string{"OIDC_ISSUER": iss}), "https://gym.x")
	if half.Enabled {
		t.Fatal("half configured is off")
	}
	if len(half.Problems) == 0 || !strings.Contains(half.Problems[0], "OIDC_CLIENT_ID") {
		t.Fatalf("problems: %v", half.Problems)
	}
	c := ReadConfig(envOf(map[string]string{
		"OIDC_ISSUER":         iss + "/",
		"OIDC_CLIENT_ID":      "og",
		"OIDC_SCOPES":         "profile groups",
		"OIDC_ALLOWED_GROUPS": "a, b",
	}), "https://gym.x")
	if !c.Enabled {
		t.Fatalf("not enabled: %v", c.Problems)
	}
	if c.Issuer != iss {
		t.Errorf("issuer %q", c.Issuer)
	}
	if !reflect.DeepEqual(c.Scopes, []string{"openid", "profile", "groups"}) {
		t.Errorf("scopes %v", c.Scopes)
	}
	if c.RedirectUri != "https://gym.x/api/oidc/callback" {
		t.Errorf("redirect %q", c.RedirectUri)
	}
	if c.AppBase != "https://gym.x" {
		t.Errorf("appBase %q", c.AppBase)
	}
	if !reflect.DeepEqual(c.AllowedGroups, []string{"a", "b"}) {
		t.Errorf("allowed groups %v", c.AllowedGroups)
	}
	if c.Label != "SSO" {
		t.Errorf("label %q", c.Label)
	}
	if c.LinkByEmail || c.Only || c.Logout {
		t.Error("flags on by default")
	}
	if c.GroupsClaim != "groups" || c.TokenAuth != "basic" {
		t.Errorf("defaults: %q %q", c.GroupsClaim, c.TokenAuth)
	}
	if !Gated(c) {
		t.Error("allowed groups should gate it")
	}
	sub := ReadConfig(envOf(map[string]string{
		"OIDC_ISSUER": iss, "OIDC_CLIENT_ID": "og",
		"OIDC_REDIRECT_URI": "https://x.y/gym/api/oidc/callback",
	}), "https://x.y")
	if sub.AppBase != "https://x.y/gym" {
		t.Errorf("appBase %q", sub.AppBase)
	}
	elsewhere := ReadConfig(envOf(map[string]string{
		"OIDC_ISSUER": iss, "OIDC_CLIENT_ID": "og",
		"OIDC_REDIRECT_URI": "https://x.y/elsewhere",
	}), "https://x.y")
	if elsewhere.Enabled {
		t.Error("a foreign redirect still enabled it")
	}
	// The role map's access rule gates sign-up like a list of groups does.
	if !Gated(ReadConfig(envOf(map[string]string{"OIDC_ISSUER": iss, "OIDC_CLIENT_ID": "og", "OIDC_ROLE_MAP": "access=gym"}), "https://gym.x")) {
		t.Error("access= did not gate")
	}
	top := ReadConfig(envOf(map[string]string{"OIDC_ISSUER": "ftp://x", "OIDC_CLIENT_ID": "og"}), "https://gym.x")
	if top.Enabled || !strings.Contains(strings.Join(top.Problems, " "), "http(s)") {
		t.Errorf("ftp issuer: %v", top.Problems)
	}
}

func cfg(env map[string]string) Config {
	m := map[string]string{"OIDC_ISSUER": iss, "OIDC_CLIENT_ID": "og"}
	for k, v := range env {
		m[k] = v
	}
	return ReadConfig(envOf(m), "https://gym.x")
}

func claims(over core.Obj) core.Obj {
	c := core.Obj{"iss": iss, "sub": "s1", "name": "Ana", "email": "ana@x.ch",
		"email_verified": true, "groups": core.Arr{"gym"}}
	for k, v := range over {
		c[k] = v
	}
	return c
}

func TestDecide(t *testing.T) {
	db := core.Obj{"users": core.Arr{
		core.Obj{"id": "a", "name": "Ana", "oidc": core.Obj{"iss": iss, "sub": "s1"}},
		core.Obj{"id": "b", "name": "Bo", "email": "bo@x.ch"},
	}}
	users := core.Records(db["users"])

	if d := Decide(db, claims(nil), cfg(nil), DecideOptions{}); d.Kind != "existing" {
		t.Errorf("existing: %+v", d)
	}
	d := Decide(db, claims(nil), cfg(map[string]string{"OIDC_ALLOWED_GROUPS": "other"}), DecideOptions{})
	if d.Kind != "refuse" || d.Code != "group" || !reflect.DeepEqual(d.User, users[0]) {
		t.Errorf("group refusal: %+v", d)
	}
	if d := Decide(db, claims(core.Obj{"sub": "s2", "email": "new@x.ch"}), cfg(nil), DecideOptions{}); d.Kind != "create" {
		t.Errorf("create: %+v", d)
	}
	if d := Decide(db, claims(core.Obj{"sub": "s2", "email": "bo@x.ch"}), cfg(nil), DecideOptions{}); d.Code != "link-needed" {
		t.Errorf("linking by e-mail is off by default: %+v", d)
	}
	if d := Decide(db, claims(core.Obj{"sub": "s2", "email": "bo@x.ch", "email_verified": false}), cfg(map[string]string{"OIDC_EMAIL_LINKING": "1"}), DecideOptions{}); d.Code != "link-needed" {
		t.Errorf("unverified linked: %+v", d)
	}
	if d := Decide(db, claims(core.Obj{"sub": "s2", "email": "bo@x.ch", "email_verified": nil}), cfg(map[string]string{"OIDC_EMAIL_LINKING": "1"}), DecideOptions{}); d.Code != "link-needed" {
		t.Errorf("missing verification linked: %+v", d)
	}
	if d := Decide(db, claims(core.Obj{"sub": "s2", "email": "bo@x.ch"}), cfg(map[string]string{"OIDC_EMAIL_LINKING": "1"}), DecideOptions{}); d.Kind != "link" {
		t.Errorf("verified did not link: %+v", d)
	}
	// An address already used by another linked identity is never moved over.
	taken := core.Obj{"users": core.Arr{core.Obj{"id": "c", "email": "c@x.ch", "oidc": core.Obj{"iss": iss, "sub": "old"}}}}
	if d := Decide(taken, claims(core.Obj{"sub": "new", "email": "c@x.ch"}), cfg(map[string]string{"OIDC_EMAIL_LINKING": "1"}), DecideOptions{}); d.Code != "link-needed" {
		t.Errorf("linked identity moved: %+v", d)
	}
	if d := Decide(db, claims(core.Obj{"sub": "s3", "email": "z@x.ch"}), cfg(nil), DecideOptions{InviteOnly: true}); d.Code != "invite" {
		t.Errorf("invite-only: %+v", d)
	}
	if d := Decide(db, claims(core.Obj{"sub": "s3", "email": "z@x.ch"}), cfg(map[string]string{"OIDC_ALLOWED_GROUPS": "gym"}), DecideOptions{InviteOnly: true}); d.Kind != "create" {
		t.Errorf("group is the invite: %+v", d)
	}
	off := core.Obj{"users": core.Arr{core.Obj{"id": "d", "disabled": true, "oidc": core.Obj{"iss": iss, "sub": "dd"}}}}
	if d := Decide(off, claims(core.Obj{"sub": "dd"}), cfg(nil), DecideOptions{}); d.Code != "disabled" {
		t.Errorf("disabled: %+v", d)
	}
}

func TestAccess(t *testing.T) {
	if a := AccessOf(claims(core.Obj{"groups": core.Arr{}}), cfg(nil)); !a.Allowed {
		t.Error("ungated means everyone")
	}
	if a := AccessOf(claims(core.Obj{"groups": core.Arr{"x"}}), cfg(map[string]string{"OIDC_ROLE_MAP": "access=gym"})); a.Allowed {
		t.Error("the access rule let a stranger in")
	}
	a := AccessOf(claims(core.Obj{"groups": core.Arr{"gym", "ops"}}), cfg(map[string]string{"OIDC_ROLE_MAP": "access=gym, admin=ops"}))
	if !a.Allowed || !core.Bool(a.Roles, "admin") {
		t.Errorf("roles: %+v", a)
	}
	kc := cfg(map[string]string{"OIDC_GROUPS_CLAIM": "realm_access.roles", "OIDC_ALLOWED_GROUPS": "gym"})
	if !AccessOf(core.Obj{"realm_access": core.Obj{"roles": core.Arr{"gym"}}}, kc).Allowed {
		t.Error("a nested groups claim did not count")
	}
	if !AccessOf(core.Obj{"groups": "gym"}, cfg(map[string]string{"OIDC_ALLOWED_GROUPS": "gym"})).Allowed {
		t.Error("one group as a string")
	}
	if v := ClaimAt(core.Obj{"a": core.Obj{"b": 1.0}}, "a.b"); v != 1.0 {
		t.Errorf("claimAt path: %v", v)
	}
	arr, _ := ClaimAt(core.Obj{"https://x/groups": core.Arr{"g"}}, "https://x/groups").(core.Arr)
	if len(arr) != 1 || arr[0] != "g" {
		t.Errorf("claimAt literal key: %v", arr)
	}
}

func TestNameFor(t *testing.T) {
	taken := map[string]bool{"Ana": true, "Ana 2": true}
	if name := NameFor(core.Obj{"name": "Ana"}, func(n string) bool { return taken[n] }); name != "Ana 3" {
		t.Errorf("unique name: %q", name)
	}
	if name := NameFor(core.Obj{"preferred_username": "bo"}, func(string) bool { return false }); name != "bo" {
		t.Errorf("username: %q", name)
	}
	if name := NameFor(core.Obj{"email": "cy@x.ch"}, func(string) bool { return false }); name != "cy" {
		t.Errorf("email local part: %q", name)
	}
	if name := NameFor(core.Obj{}, func(string) bool { return false }); name != "Lifter" {
		t.Errorf("empty: %q", name)
	}
	if name := NameFor(core.Obj{"name": strings.Repeat("x", 80)}, func(string) bool { return false }); len([]rune(name)) != 36 {
		t.Errorf("cut to %d", len([]rune(name)))
	}
}
