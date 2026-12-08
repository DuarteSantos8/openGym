package orgstore

import (
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"app/core"
	"app/roleclaims"
	"app/scopes"
)

// The org-store cases of api/test/trainers-core.test.js.

func newStore(t *testing.T, opts Options) *Store {
	t.Helper()
	s, err := Create(opts)
	if err != nil {
		t.Fatalf("create: %v", err)
	}
	return s
}

func readOrg(t *testing.T, file string) core.Obj {
	t.Helper()
	raw, err := os.ReadFile(file)
	if err != nil {
		t.Fatalf("read %s: %v", file, err)
	}
	var v any
	if err := core.Unmarshal(raw, &v); err != nil {
		t.Fatalf("org.json is not JSON: %v", err)
	}
	o, ok := v.(core.Obj)
	if !ok {
		t.Fatalf("org.json is not an object: %v", v)
	}
	return o
}

func orgFailure(t *testing.T, err error) *OrgError {
	t.Helper()
	var oe *OrgError
	if !errors.As(err, &oe) {
		t.Fatalf("want an OrgError, got %v", err)
	}
	return oe
}

// codes: 50 random bits, typed any way, only the hash stored, used up and expired.
func TestCodes(t *testing.T) {
	code := MakeCode()
	if !regexp.MustCompile(`^TR-[A-Z2-9]{5}-[A-Z2-9]{5}$`).MatchString(code) {
		t.Fatalf("code shape: %q", code)
	}
	if got := NormalizeCode(strings.ToLower(strings.ReplaceAll(code, "-", " "))); got != code[3:8]+code[9:] {
		t.Errorf("normalize: got %q", got)
	}
	if NormalizeCode("short") != "" {
		t.Error("a short code normalized")
	}

	now := 1000.0
	org := newStore(t, Options{Now: func() float64 { return now }})
	if _, err := org.SetFreeTrainer("tr", true, ""); err != nil {
		t.Fatal(err)
	}
	made, err := org.CreateCode(CodeInput{OwnerID: "tr", MaxUses: 2, Days: 1})
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := core.Marshal(org.Get())
	if strings.Contains(string(raw), made.Code[3:8]) {
		t.Error("the code itself is stored")
	}
	if c := org.FindCode(made.Code); c == nil || core.Str(c, "id") != core.Str(made.Row, "id") {
		t.Fatalf("find a fresh code: %v", c)
	}
	for _, member := range []string{"a", "b"} {
		if _, err := org.Connect(ConnectInput{MemberID: member, Code: org.FindCode(made.Code), Scopes: core.Clone(scopes.TrainerDefaults)}); err != nil {
			t.Fatalf("connect %s: %v", member, err)
		}
	}
	if org.FindCode(made.Code) != nil {
		t.Error("a used-up code still works")
	}
	second, err := org.CreateCode(CodeInput{OwnerID: "tr", Days: 1})
	if err != nil {
		t.Fatal(err)
	}
	now += 86400001
	if org.FindCode(second.Code) != nil {
		t.Error("an expired code still works")
	}
	third, err := org.CreateCode(CodeInput{OwnerID: "tr"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := org.RevokeCode("tr", core.Str(third.Row, "id")); err != nil {
		t.Fatal(err)
	}
	if org.FindCode(third.Code) != nil {
		t.Error("a revoked code still works")
	}
	if _, err := org.RevokeCode("someone-else", core.Str(third.Row, "id")); orgFailure(t, err).Code != "no-code" {
		t.Errorf("revoking someone else's code: %v", err)
	}
}

// connect: never to yourself, never twice, never sharing nothing; a failed change writes nothing.
func TestConnect(t *testing.T) {
	file := filepath.Join(t.TempDir(), "org.json")
	org := newStore(t, Options{File: file})
	g, err := org.CreateGym("FitBox", "")
	if err != nil {
		t.Fatal(err)
	}
	gid := core.Str(g, "id")
	if _, err := org.SetStaff(gid, "tr", "trainer", true, ""); err != nil {
		t.Fatal(err)
	}
	code := func() core.Obj {
		made, err := org.CreateCode(CodeInput{OwnerID: "tr", GymID: gid})
		if err != nil {
			t.Fatal(err)
		}
		return org.FindCode(made.Code)
	}
	if _, err := org.Connect(ConnectInput{MemberID: "tr", Code: code(), Scopes: core.Clone(scopes.TrainerDefaults)}); orgFailure(t, err).Code != "self" {
		t.Errorf("own code: %v", err)
	}
	if _, err := org.Connect(ConnectInput{MemberID: "m", Code: code(), Scopes: core.Obj{}}); orgFailure(t, err).Code != "nothing-shared" {
		t.Errorf("nothing shared: %v", err)
	}
	if n := len(core.Records(readOrg(t, file)["grants"])); n != 0 {
		t.Fatalf("the refused ones left %d grants behind", n)
	}
	out, err := org.Connect(ConnectInput{MemberID: "m", Code: code(), Scopes: core.Clone(scopes.TrainerDefaults), Lang: "de"})
	if err != nil {
		t.Fatal(err)
	}
	grant := core.Sub(out, "grant")
	lead := core.Sub(out, "lead")
	if core.Str(grant, "status") != "pending" || core.Str(lead, "status") != "pending" {
		t.Fatalf("a new connection: %v / %v", grant, lead)
	}
	if c := core.Str(grant, "consentId"); c == "" {
		t.Error("the trainer row has no consent")
	}
	if org.Membership(gid, "m") == nil {
		t.Error("a studio trainer brings the studio membership")
	}
	_, err = org.Connect(ConnectInput{MemberID: "m", Code: code(), Scopes: core.Clone(scopes.TrainerDefaults)})
	oe := orgFailure(t, err)
	if oe.Code != "already-connected" {
		t.Fatalf("connecting twice: %v", err)
	}
	if oe.APIError().Body["grantId"] != core.Str(grant, "id") {
		t.Errorf("the refusal does not name the grant: %v", oe.APIError().Body)
	}

	// Two consent records, one per row, with the scopes as agreed.
	rec := org.MemberRecord("m")
	consents := core.Records(rec["consents"])
	if len(consents) != 2 {
		t.Fatalf("got %d consents, want 2", len(consents))
	}
	found := false
	for _, c := range consents {
		if core.Str(c, "subjectId") == core.Str(lead, "id") {
			found = core.Str(core.Sub(c, "scopes"), "plans") == "view"
		}
	}
	if !found {
		t.Errorf("the lead consent does not carry the scopes as agreed: %v", consents)
	}

	// On disk, and the .bak beside it; a fresh store reads it back.
	again := newStore(t, Options{File: file})
	if got := again.Grant(core.Str(grant, "id")); core.Str(got, "memberId") != "m" {
		t.Fatalf("read back: %v", got)
	}
	if _, err := os.Stat(file + ".bak"); err != nil {
		t.Errorf("no org.json.bak: %v", err)
	}
	// A damaged org.json falls back to the .bak.
	if err := os.WriteFile(file, []byte("{ not json"), 0o600); err != nil {
		t.Fatal(err)
	}
	if got := newStore(t, Options{File: file}).Grant(core.Str(grant, "id")); core.Str(got, "memberId") != "m" {
		t.Errorf("the .bak fallback lost the grant: %v", got)
	}
}

// answer, update, end: the lead row follows the trainer down, consents are re-recorded.
func TestAnswerUpdateEnd(t *testing.T) {
	org := newStore(t, Options{})
	g, _ := org.CreateGym("FitBox", "")
	gid := core.Str(g, "id")
	org.SetStaff(gid, "tr", "trainer", true, "")
	made, _ := org.CreateCode(CodeInput{OwnerID: "tr", GymID: gid})
	out, err := org.Connect(ConnectInput{MemberID: "m", Code: org.FindCode(made.Code),
		Scopes: core.Obj{"metrics": "view", "workouts": "view", "plans": "apply"}})
	if err != nil {
		t.Fatal(err)
	}
	grant := core.Sub(out, "grant")
	lead := core.Sub(out, "lead")
	grantID, leadID := core.Str(grant, "id"), core.Str(lead, "id")
	if _, err := org.Answer("other", grantID, true); orgFailure(t, err).Status != 404 {
		t.Error("a stranger answered a request")
	}
	if _, err := org.Answer("tr", grantID, true); err != nil {
		t.Fatal(err)
	}
	if s := core.Str(org.Grant(leadID), "status"); s != "active" {
		t.Fatalf("the lead row after yes: %q", s)
	}
	if _, err := org.Answer("tr", grantID, true); orgFailure(t, err).Code != "no-request" {
		t.Error("a request was answered twice")
	}

	if _, err := org.UpdateScopes("m", grantID, core.Obj{"metrics": "view", "workouts": "off", "plans": "suggest"}, ""); err != nil {
		t.Fatal(err)
	}
	leadScopes := core.Sub(org.Grant(leadID), "scopes")
	if core.Str(leadScopes, "workouts") != "off" {
		t.Errorf("the lead row did not follow the trainer down: %v", leadScopes)
	}
	if core.Str(leadScopes, "plans") != "view" {
		t.Errorf("the lead row plans: %v", leadScopes)
	}
	if _, err := org.UpdateScopes("m", leadID, core.Obj{"metrics": "off", "plans": "view"}, ""); err != nil {
		t.Fatal(err)
	}
	if core.Str(core.Sub(org.Grant(leadID), "scopes"), "metrics") != "off" {
		t.Error("the member's own untick did not stick")
	}
	if _, err := org.UpdateScopes("m", grantID, core.Obj{"metrics": "view", "workouts": "view", "plans": "suggest"}, ""); err != nil {
		t.Fatal(err)
	}
	leadScopes = core.Sub(org.Grant(leadID), "scopes")
	if core.Str(leadScopes, "metrics") != "off" {
		t.Errorf("what the member took from the lead came back: %v", leadScopes)
	}
	if core.Str(leadScopes, "workouts") != "off" {
		t.Errorf("the lead never climbs back up on its own: %v", leadScopes)
	}
	live := 0
	for _, c := range core.Records(org.MemberRecord("m")["consents"]) {
		if !core.Truthy(c["revokedAt"]) {
			live++
		}
	}
	if live != 2 {
		t.Errorf("got %d live consents, want one per row", live)
	}
	if _, err := org.UpdateScopes("intruder", grantID, core.Obj{}, ""); orgFailure(t, err).Status != 404 {
		t.Error("a stranger changed a grant")
	}

	if _, err := org.EndGrant(grantID, "member"); err != nil {
		t.Fatal(err)
	}
	if s := core.Str(org.Grant(leadID), "status"); s != "ended" {
		t.Errorf("the lead row stayed %q", s)
	}
	liveConsents := 0
	for _, c := range core.Records(org.MemberRecord("m")["consents"]) {
		if !core.Truthy(c["revokedAt"]) {
			liveConsents++
		}
	}
	if liveConsents != 0 {
		t.Errorf("a live consent survived the disconnect: %d", liveConsents)
	}

	// Declining a request ends it too.
	made2, _ := org.CreateCode(CodeInput{OwnerID: "tr", GymID: gid})
	second, err := org.Connect(ConnectInput{MemberID: "n", Code: org.FindCode(made2.Code), Scopes: core.Clone(scopes.TrainerDefaults)})
	if err != nil {
		t.Fatal(err)
	}
	id := core.Str(core.Sub(second, "grant"), "id")
	org.Answer("tr", id, false)
	if s := core.Str(org.Grant(id), "status"); s != "ended" {
		t.Errorf("a declined request is %q", s)
	}
}

// removeUser: a member leaves no trace, a trainer leaves ended grants and the members to anonymize.
func TestRemoveUser(t *testing.T) {
	org := newStore(t, Options{})
	org.SetFreeTrainer("tr", true, "")
	var first core.Obj
	for _, member := range []string{"a", "b"} {
		made, _ := org.CreateCode(CodeInput{OwnerID: "tr"})
		out, err := org.Connect(ConnectInput{MemberID: member, Code: org.FindCode(made.Code), Scopes: core.Clone(scopes.TrainerDefaults)})
		if err != nil {
			t.Fatal(err)
		}
		if member == "a" {
			first = core.Sub(out, "grant")
		}
	}
	org.Answer("tr", core.Str(first, "id"), true)

	if _, err := org.RemoveUser("a"); err != nil {
		t.Fatal(err)
	}
	rec := org.MemberRecord("a")
	if len(core.List(rec, "memberships"))+len(core.List(rec, "grants"))+len(core.List(rec, "consents")) != 0 {
		t.Errorf("a deleted member left rows: %v", rec)
	}
	touched, err := org.RemoveUser("tr")
	if err != nil {
		t.Fatal(err)
	}
	if len(touched) != 1 || touched[0] != "b" {
		t.Fatalf("members to anonymize: %v", touched)
	}
	for _, g := range core.Records(org.Get()["grants"]) {
		if core.Str(g, "status") != "ended" {
			t.Errorf("a grant stayed open: %v", g)
		}
	}
	if org.IsFreeTrainer("tr") {
		t.Error("the deleted trainer kept the role")
	}
	if n := len(core.Records(org.Get()["codes"])); n != 0 {
		t.Errorf("the deleted trainer's codes stayed: %d", n)
	}
}

// OIDC claims: syncing only what claims gave (the role map itself is roleclaims' case).
func TestSyncClaimRoles(t *testing.T) {
	org := newStore(t, Options{})
	g, _ := org.CreateGym("FitBox", "")
	gid := core.Str(g, "id")
	rules := roleclaims.ParseRoleMap("access=opengym, admin=ops, trainer=pt, lead@" + gid + "=fb-leads, trainer@" + gid + "=fb-staff, member@" + gid + "=fb, lead=bad, member=bad, wizard@x=bad, junk")
	if len(rules) != 6 {
		t.Fatalf("got %d rules", len(rules))
	}
	r := roleclaims.RolesFromGroups(core.Arr{"fb-staff", "fb", "pt"}, rules)

	// A lead role given by hand stays when the claims say nothing about it.
	if _, err := org.SetStaff(gid, "u", "lead", true, ""); err != nil {
		t.Fatal(err)
	}
	roles, err := org.SyncClaimRoles("u", r, "")
	if err != nil {
		t.Fatal(err)
	}
	if !core.Bool(roles, "freeTrainer") {
		t.Errorf("free trainer: %v", roles)
	}
	got := []string{}
	for _, s := range core.Records(roles["staff"]) {
		got = append(got, core.Str(s, "role"))
	}
	if len(got) != 2 {
		t.Fatalf("staff roles: %v", got)
	}
	if n := len(core.List(roles, "memberOf")); n != 1 {
		t.Errorf("memberOf: %v", roles["memberOf"])
	}

	roles, err = org.SyncClaimRoles("u", roleclaims.RolesFromGroups(core.Arr{}, rules), "")
	if err != nil {
		t.Fatal(err)
	}
	got = got[:0]
	for _, s := range core.Records(roles["staff"]) {
		got = append(got, core.Str(s, "role"))
	}
	if len(got) != 1 || got[0] != "lead" {
		t.Errorf("the claimed trainer role should go and the manual lead stay: %v", got)
	}
	if core.Bool(roles, "freeTrainer") {
		t.Error("the claimed free-trainer role stayed")
	}
}

func TestOffersAndStayPrivate(t *testing.T) {
	now := 1000.0
	org := newStore(t, Options{Now: func() float64 { return now }})
	g, _ := org.CreateGym("FitBox", "")
	gid := core.Str(g, "id")
	org.SetStaff(gid, "tr", "trainer", true, "")
	made, _ := org.CreateCode(CodeInput{OwnerID: "tr", GymID: gid})
	out, err := org.Connect(ConnectInput{MemberID: "m", Code: org.FindCode(made.Code), Scopes: core.Clone(scopes.TrainerDefaults)})
	if err != nil {
		t.Fatal(err)
	}
	grantID := core.Str(core.Sub(out, "grant"), "id")
	leadID := core.Str(core.Sub(out, "lead"), "id")
	org.Answer("tr", grantID, true)

	left, err := org.TrainerLeft(gid, "tr")
	if err != nil {
		t.Fatal(err)
	}
	if len(left) != 1 || core.Num(left[0], "offerUntil") != now+OfferDays*86400000 {
		t.Fatalf("the offer: %v", left)
	}
	// Back before anyone answered: the offer lapses.
	if err := org.TrainerBack(gid, "tr"); err != nil {
		t.Fatal(err)
	}
	if core.Truthy(org.Grant(grantID)["offerUntil"]) {
		t.Error("the offer stayed after the trainer came back")
	}

	// A studio grant the member keeps privately: a new row without the gym, the old one ended.
	p, err := org.StayPrivate(PrivateInput{MemberID: "m", GrantID: grantID, Lang: "de"})
	if err != nil {
		t.Fatal(err)
	}
	if core.Str(p, "gymId") != "" || core.Str(p, "status") != "active" || core.Str(p, "kind") != "trainer" {
		t.Fatalf("the private grant: %v", p)
	}
	old := org.Grant(grantID)
	if core.Str(old, "status") != "ended" || core.Str(old, "endedBy") != "member" {
		t.Errorf("the studio grant: %v", old)
	}
	if pid := core.Str(org.Grant(leadID), "pairId"); pid != "" {
		t.Errorf("the lead row still follows the ended trainer row: %q", pid)
	}
	if _, err := org.StayPrivate(PrivateInput{MemberID: "m", GrantID: grantID}); orgFailure(t, err).Code != "already-connected" {
		t.Error("a second private grant for the same trainer was made")
	}

	// An offer nobody answered ends the paused studio grant, and its lead row with it.
	made2, _ := org.CreateCode(CodeInput{OwnerID: "tr", GymID: gid})
	out, _ = org.Connect(ConnectInput{MemberID: "n", Code: org.FindCode(made2.Code), Scopes: core.Clone(scopes.TrainerDefaults)})
	grant2 := core.Str(core.Sub(out, "grant"), "id")
	org.Answer("tr", grant2, true)
	org.TrainerLeft(gid, "tr")
	now += OfferDays*86400000 + 1
	ended, err := org.ExpireOffers()
	if err != nil {
		t.Fatal(err)
	}
	if len(ended) != 1 || core.Str(ended[0], "id") != grant2 || core.Str(org.Grant(grant2), "endedBy") != "expired" {
		t.Fatalf("the expired offer: %v", ended)
	}
	again, err := org.ExpireOffers()
	if err != nil || len(again) != 0 {
		t.Errorf("a second sweep: %v %v", again, err)
	}
}

// An OrgError answers as its status and {error, code, ...extra}, and core.Fail understands it.
func TestOrgErrorAnswer(t *testing.T) {
	org := newStore(t, Options{})
	_, err := org.UpdateGym("nope", core.Obj{})
	oe := orgFailure(t, err)
	ae := oe.APIError()
	if ae.Status != 404 || ae.Body["error"] != "no such gym" || ae.Body["code"] != "no-gym" {
		t.Fatalf("the answer: %d %v", ae.Status, ae.Body)
	}
	if res := core.Fail(err); res == nil || res.Status != 404 {
		t.Errorf("core.Fail: %+v", res)
	}
	if !strings.Contains(err.Error(), "no such gym") {
		t.Errorf("the error's text: %q", err.Error())
	}
}
