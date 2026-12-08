package platform

import (
	"strings"
	"testing"

	"app/core"
	"app/password"
)

// testDB replaces db.json with the profiles a case needs.
func testDB(users ...core.Obj) {
	core.DB = core.Obj{"users": core.Arr{}, "creds": core.Arr{}, "subs": core.Arr{}}
	for _, u := range users {
		core.DB["users"] = append(core.DB["users"].(core.Arr), u)
	}
}

func pwUser(id, name string, extra core.Obj) core.Obj {
	u := core.Obj{"id": id, "name": name, "pw": core.Obj{"h": "scrypt-hash"}}
	for k, v := range extra {
		u[k] = v
	}
	return u
}

func TestNameAndEmailTaken(t *testing.T) {
	testDB(
		pwUser("u1", "Ana", core.Obj{"email": "ana@example.com"}),
		core.Obj{"id": "u2", "name": "Bea"},
		core.Obj{"id": "u3", "name": "Cid", "pwReset": core.Obj{"exp": core.NowMs() + 60000}},
	)
	if !NameTaken("ana", "") {
		t.Error("a password holder's name is taken")
	}
	if NameTaken("bea", "") {
		t.Error("a profile without a password does not hold its name")
	}
	if !NameTaken("cid", "") {
		t.Error("an unused reset code holds the name")
	}
	if NameTaken("ANA", "u1") {
		t.Error("the profile itself is excepted, folded")
	}
	if !NameTaken("ana@example.com", "") {
		t.Error("a name that is another profile's e-mail is taken")
	}
	if !EmailTaken("ana@example.com", "") || EmailTaken("ana@example.com", "u1") {
		t.Error("an address is unique, but not against its own profile")
	}
	if !EmailTaken("ana", "") {
		t.Error("an address may not be another password holder's name")
	}
	if EmailTaken("new@example.com", "") {
		t.Error("a free address is free")
	}
}

func TestLoginTarget(t *testing.T) {
	testDB(
		pwUser("u1", "Ana", core.Obj{"email": "ana@example.com"}),
		core.Obj{"id": "u2", "name": "Bea"},
	)
	l := LoginTarget(core.Obj{"identifier": "ANA"})
	if l == nil || core.Str(l.User, "id") != "u1" || l.Email || l.Key != "acct:u1" {
		t.Fatalf("by name: %+v", l)
	}
	l = LoginTarget(core.Obj{"email": "ana@example.com"})
	if l == nil || core.Str(l.User, "id") != "u1" || !l.Email {
		t.Fatalf("by address: %+v", l)
	}
	l = LoginTarget(core.Obj{"name": "bea"})
	if l == nil || l.User != nil || l.Key != "id:bea" {
		t.Fatalf("an unknown name is counted as typed: %+v", l)
	}
	if LoginTarget(core.Obj{}) != nil {
		t.Fatal("a body that names nobody is nil")
	}
	// The name field works as before, and an address typed there resolves too.
	if l = LoginTarget(core.Obj{"name": "ana@example.com"}); l == nil || core.Str(l.User, "id") != "u1" {
		t.Fatalf("an address in the name field: %+v", l)
	}
}

func TestPolicyErrors(t *testing.T) {
	res := PolicyError("too-common")
	if res.Status != 400 {
		t.Fatalf("status %d", res.Status)
	}
	body := string(res.Body)
	if !strings.Contains(body, "this password is too easy to guess") || !strings.Contains(body, `"code":"too-common"`) {
		t.Fatalf("body %s", body)
	}
	if !strings.Contains(PolicyErrors["too-short"], "at least 10 characters") {
		t.Fatalf("too-short: %s", PolicyErrors["too-short"])
	}
}

func TestClaimFirstAdmin(t *testing.T) {
	t.Setenv("AUDIT_LOG", "0")
	core.FirstUserAdmin = true
	t.Cleanup(func() { core.FirstUserAdmin = false })
	testDB()
	u := core.Obj{"id": "u1", "name": "Ana"}
	ClaimFirstAdmin(nil, u)
	if u["admin"] != true || u["owner"] != true {
		t.Fatalf("first profile: %v", u)
	}
	testDB(core.Obj{"id": "old", "name": "Old"})
	second := core.Obj{"id": "u2", "name": "Bea"}
	ClaimFirstAdmin(nil, second)
	if _, has := second["admin"]; has {
		t.Fatalf("an instance with profiles promotes nobody: %v", second)
	}
	core.FirstUserAdmin = false
	testDB()
	third := core.Obj{"id": "u3", "name": "Cid"}
	ClaimFirstAdmin(nil, third)
	if _, has := third["admin"]; has {
		t.Fatalf("FIRST_USER_ADMIN off: %v", third)
	}
}

func TestPasswordAttemptCountsAndPauses(t *testing.T) {
	t.Setenv("AUDIT_LOG", "0")
	core.PasswordLogin = true
	t.Cleanup(func() { core.PasswordLogin = false })
	core.TrustProxy = false
	initThrottles()
	user := pwUser("u1", "Ana", nil)
	testDB(user)
	r := req(t, "198.51.100.1:1234")

	// One wrong password, settled as a failure: five are free.
	for i := 0; i < 5; i++ {
		check, res := PasswordAttempt(r, AcctKey(user))
		if res != nil {
			t.Fatalf("attempt %d refused: %d", i, res.Status)
		}
		check.Failed(user, "bad-password", "unknown-name")
	}
	check, res := PasswordAttempt(r, AcctKey(user))
	if res != nil || check.byName.Lock == 0 {
		t.Fatalf("the sixth failure earns a lock: res=%v lock=%d", res, check.byName.Lock)
	}
	if _, res := PasswordAttempt(r, AcctKey(user)); res == nil || res.Status != 429 ||
		!strings.Contains(string(res.Body), `"retryAfter":60`) {
		t.Fatalf("a paused account answers 429, got %v", res)
	}
}

func TestPasswordVerifyLengthGate(t *testing.T) {
	t.Setenv("AUDIT_LOG", "0")
	initThrottles()
	testDB()
	r := req(t, "198.51.100.2:1")
	check, res := PasswordAttempt(r, "id:someone")
	if res != nil {
		t.Fatalf("refused: %d", res.Status)
	}
	ok, err := check.Verify(strings.Repeat("a", password.MaxLength+1), "no-hash")
	if ok || err != nil {
		t.Fatalf("too long is wrong without hashing: ok=%v err=%v", ok, err)
	}
}

func TestProveOwnerWithPassword(t *testing.T) {
	t.Setenv("AUDIT_LOG", "0")
	core.PasswordLogin = true
	core.TrustProxy = false
	t.Cleanup(func() { core.PasswordLogin = false })
	initThrottles()
	h, err := password.HashPassword("correct horse battery")
	if err != nil {
		t.Fatal(err)
	}
	user := core.Obj{"id": "u1", "name": "Ana", "pw": core.Obj{"h": h, "set": "2026-01-01T00:00:00.000Z"}}
	testDB(user)
	r := req(t, "198.51.100.3:1")

	core.Mu.Lock()
	proof, res := ProveOwner(r, user, core.Obj{"current": "wrong horse battery"}, "passkey-add")
	core.Mu.Unlock()
	if proof != "" || res == nil || res.Status != 403 || !strings.Contains(string(res.Body), "current-wrong") {
		t.Fatalf("a wrong current password: proof=%q res=%v", proof, res)
	}

	core.Mu.Lock()
	proof, res = ProveOwner(r, user, core.Obj{"current": "correct horse battery"}, "passkey-add")
	core.Mu.Unlock()
	if proof != "password" || res != nil {
		t.Fatalf("the current password proves it: proof=%q res=%v", proof, res)
	}

	// A profile with no password and no passkey: a passkey is the only proof.
	noPw := core.Obj{"id": "u2", "name": "Bea"}
	testDB(noPw)
	proof, res = ProveOwner(r, noPw, core.Obj{}, "email")
	if proof != "" || res == nil || res.Status != 403 || !strings.Contains(string(res.Body), "passkey-required") {
		t.Fatalf("no way to prove it: proof=%q res=%v", proof, res)
	}
}

func TestSetPasswordEndsSessionsAndPairings(t *testing.T) {
	testDB()
	devicelinkReset()
	user := core.Obj{"id": "u1", "name": "Ana", "sv": 4.0, "pwReset": core.Obj{"exp": 1.0}}
	pairings = map[string]core.Obj{}
	NewPairing("u1")
	SetPassword(user, "new-hash")
	if core.Str(core.Sub(user, "pw"), "h") != "new-hash" || core.SessionVersion(user) != 5 {
		t.Fatalf("password record: %v", user)
	}
	if _, has := user["pwReset"]; has {
		t.Fatal("a set password clears a pending reset")
	}
	for code, p := range pairings {
		if core.Str(p, "uid") == "u1" {
			t.Fatalf("pairing %s survived", code)
		}
	}
	if len(core.List(core.DB, "deviceLinks")) != 0 {
		t.Fatal("device links are dropped")
	}
}

func TestIssueRecoverySignsOutAndRecords(t *testing.T) {
	t.Setenv("AUDIT_LOG", "0")
	core.DataDir = t.TempDir()
	testDB()
	devicelinkReset()
	target := core.Obj{"id": "u1", "name": "Ana", "sv": 0.0}
	admin := core.Obj{"id": "a1", "name": "Admin"}
	code, link := IssueRecovery(nil, target, admin)
	if code == "" || core.Num(link, "exp") <= core.NowMs() {
		t.Fatalf("recovery code %q exp %v", code, link["exp"])
	}
	if core.SessionVersion(target) != 1 {
		t.Fatal("making a recovery code signs the profile out everywhere")
	}
	if link["kind"] != "recovery" || link["by"] != "a1" {
		t.Fatalf("link: %v", link)
	}
}

func devicelinkReset() {
	core.DB["deviceLinks"] = core.Arr{}
}
