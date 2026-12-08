/*
tokens.go on its own: making, finding (constant time, every rule that ends a token), what a

	scope reads and what it may write. The routes are in server-tokens.test.js.
*/
package tokens

import (
	"crypto/sha256"
	"encoding/hex"
	"maps"
	"os"
	"regexp"
	"strings"
	"testing"

	"app/core"
)

var tokenRe = regexp.MustCompile(`^ogt_[A-Za-z0-9_-]{43}$`)

func user() core.Obj { return core.Obj{"id": "u1", "name": "Ana", "sv": 0.0} }

func ownerOf(users []core.Obj) func(string) core.Obj {
	return func(uid string) core.Obj {
		for _, u := range users {
			if core.Str(u, "id") == uid {
				return u
			}
		}
		return nil
	}
}

func mustCreate(t *testing.T, db, u core.Obj, opts CreateOptions, now ...float64) (string, core.Obj) {
	t.Helper()
	token, row, err := CreateToken(db, u, opts, now...)
	if err != nil {
		t.Fatalf("createToken: %v", err)
	}
	return token, row
}

func wantScope(t *testing.T, err error, status int, code string) {
	t.Helper()
	se, ok := err.(*ScopeError)
	if !ok {
		t.Fatalf("want a *ScopeError, got %v", err)
	}
	if status != 0 && se.Status != status {
		t.Fatalf("status %d, want %d", se.Status, status)
	}
	if se.Code != code {
		t.Fatalf("code %q, want %q", se.Code, code)
	}
}

func sameJSON(a, b any) bool {
	x, err1 := core.Marshal(a)
	y, err2 := core.Marshal(b)
	return err1 == nil && err2 == nil && string(x) == string(y)
}

func eq(t *testing.T, got, want any, what string) {
	t.Helper()
	if !sameJSON(got, want) {
		t.Fatalf("%s: got %v, want %v", what, got, want)
	}
}

func TestTokenShownOnceAndStoredHashed(t *testing.T) {
	db := core.Obj{}
	token, row := mustCreate(t, db, user(), CreateOptions{Name: "Claude", Scopes: core.Obj{"workouts": "view"}})
	if !tokenRe.MatchString(token) {
		t.Fatalf("token %q is not ogt_ and 43 base64url characters", token)
	}
	if n := len(core.Records(db["apiTokens"])); n != 1 {
		t.Fatalf("db holds %d tokens, want 1", n)
	}
	dump, _ := core.Marshal(db)
	if strings.Contains(string(dump), token[4:]) {
		t.Fatal("db.json never holds the token")
	}
	if h := core.Str(row, "h"); !hashRe.MatchString(h) {
		t.Fatalf("hash %q is not a sha-256 hex digest", h)
	}
	if hint := core.Str(row, "hint"); hint != token[4:10] {
		t.Fatalf("hint %q, want %q", hint, token[4:10])
	}
	eq(t, row["scopes"], core.Obj{"workouts": "view", "plans": "off", "bodyweight": "off",
		"measurements": "off", "notes": "off"}, "scopes")
	listed := ListTokens(db, user())
	if len(listed) != 1 {
		t.Fatalf("listed %d tokens, want 1", len(listed))
	}
	if _, has := listed[0]["h"]; has {
		t.Fatal("the list carries no hash")
	}
}

func TestScopesCappedAndNothingRefused(t *testing.T) {
	eq(t, CleanTokenScopes(core.Obj{"notes": "apply", "workouts": "suggest", "plans": "apply", "admin": "apply"}),
		core.Obj{"workouts": "off", "plans": "apply", "bodyweight": "off", "measurements": "off", "notes": "view"},
		"capped scopes")
	_, _, err := CreateToken(core.Obj{}, user(), CreateOptions{Scopes: core.Obj{}})
	wantScope(t, err, 0, "nothing-granted")
	_, _, err = CreateToken(core.Obj{}, user(), CreateOptions{Scopes: core.Obj{"workouts": "view"}, Days: 5.0})
	wantScope(t, err, 0, "bad-days")
	db := core.Obj{}
	for i := 0; i < TokensMax; i++ {
		mustCreate(t, db, user(), CreateOptions{Scopes: core.Obj{"workouts": "view"}})
	}
	_, _, err = CreateToken(db, user(), CreateOptions{Scopes: core.Obj{"workouts": "view"}})
	wantScope(t, err, 0, "too-many")
}

func TestFindToken(t *testing.T) {
	u1, u2 := user(), core.Obj{"id": "u2", "name": "Bo", "sv": 0.0}
	users := []core.Obj{u1, u2}
	db := core.Obj{}
	a, aRow := mustCreate(t, db, u1, CreateOptions{Scopes: core.Obj{"workouts": "view"}, Days: 7.0}, 1000)
	b, _ := mustCreate(t, db, u2, CreateOptions{Scopes: core.Obj{"plans": "apply"}}, 1000)
	if got := FindToken(db, a, ownerOf(users), 2000); core.Str(got, "userId") != "u1" {
		t.Fatal("a's token does not find u1")
	}
	if got := FindToken(db, b, ownerOf(users), 2000); core.Str(got, "userId") != "u2" {
		t.Fatal("b's token does not find u2")
	}
	// One character off, a session-shaped value, junk.
	last := "A"
	if strings.HasSuffix(a, "A") {
		last = "B"
	}
	bad := []string{a[:len(a)-1] + last, a + "x", "ogt_", "", "u1:9999:0.mac", a[4:]}
	for _, v := range bad {
		if FindToken(db, v, ownerOf(users), 2000) != nil {
			t.Fatalf("%q was taken for a token", v)
		}
	}
	// Expired (7 days).
	if FindToken(db, a, ownerOf(users), 1000+7*86400000) != nil {
		t.Fatal("an expired token was found")
	}
	// Signed out everywhere: the session version moved.
	signedOut := core.Obj{"id": "u1", "name": "Ana", "sv": 1.0}
	if FindToken(db, a, ownerOf([]core.Obj{signedOut, u2}), 2000) != nil {
		t.Fatal("a token of an earlier session version was found")
	}
	if n := len(ListTokens(db, signedOut, 2000)); n != 0 {
		t.Fatalf("an ended token is listed (%d)", n)
	}
	// Disabled, or deleted.
	disabled := core.Obj{"id": "u1", "name": "Ana", "sv": 0.0, "disabled": true}
	if FindToken(db, a, ownerOf([]core.Obj{disabled, u2}), 2000) != nil {
		t.Fatal("a disabled account's token was found")
	}
	if FindToken(db, a, ownerOf([]core.Obj{u2}), 2000) != nil {
		t.Fatal("a deleted account's token was found")
	}
	// Revoked: one, then the rest of a profile's, never another profile's.
	if gone := RevokeTokens(db, "u1", core.Str(aRow, "id")); len(gone) != 1 {
		t.Fatalf("revoked %d tokens, want 1", len(gone))
	}
	if FindToken(db, a, ownerOf(users), 2000) != nil {
		t.Fatal("a revoked token was found")
	}
	if gone := RevokeTokens(db, "u1", ""); len(gone) != 0 {
		t.Fatalf("revoked %d tokens, want 0", len(gone))
	}
	if got := FindToken(db, b, ownerOf(users), 2000); core.Str(got, "userId") != "u2" {
		t.Fatal("u1's revoke took u2's token")
	}
}

func TestCompareIsConstantTime(t *testing.T) {
	src, err := os.ReadFile("tokens.go")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(src), "subtle.ConstantTimeCompare") {
		t.Fatal("SameHash does not use subtle.ConstantTimeCompare")
	}
	text := string(src)
	start, end := strings.Index(text, "func FindToken("), strings.Index(text, "func RotateToken(")
	if start < 0 || end < start {
		t.Fatal("FindToken is not where the test looks for it")
	}
	body := text[start:end]
	if !strings.Contains(body, "SameHash(") {
		t.Fatal("FindToken does not compare through SameHash")
	}
	if strings.Contains(body, "== h") || strings.Contains(body, "!= h") {
		t.Fatal("FindToken compares hashes with ==")
	}
	if strings.Contains(body, "break") {
		t.Fatal("every row is compared, no early exit")
	}
	sum := sha256.Sum256([]byte("x"))
	h := hex.EncodeToString(sum[:])
	if !SameHash(h, h) {
		t.Fatal("a digest does not equal itself")
	}
	if SameHash(h, h[:62]+"00") {
		t.Fatal("a near miss was taken for a match")
	}
	if SameHash(h, "zz") {
		t.Fatal("junk was taken for a match")
	}
	if SameHash("", h) {
		t.Fatal("nothing was taken for a match")
	}
}

func TestTouchTokenSavesAtMostOnceAMinute(t *testing.T) {
	row := core.Obj{"used": nil}
	if !TouchToken(row, 1000) {
		t.Fatal("the first use is worth a save")
	}
	if TouchToken(row, 30000) {
		t.Fatal("a second use within a minute is not worth a save")
	}
	if !TouchToken(row, 70000) {
		t.Fatal("a use after a minute is worth a save")
	}
}

func doc() core.Obj {
	var o core.Obj
	if err := core.Unmarshal([]byte(`{
		"_rev": 4, "_wid": "w4", "unit": "kg", "weekStart": 1,
		"workouts": [{"id": "w1", "d": "2026-11-01", "entries": []}],
		"exWeights": {"0001": {"w": 20}},
		"routines": [{"id": "r1", "name": "A", "ex": []}], "week": {"1": "r1"}, "queue": null,
		"bodyweight": [{"d": "2026-11-01", "w": 80}], "targetW": 78,
		"measurements": [{"d": "2026-11-01", "waist": 80}], "dayNotes": {"2026-11-02": {"text": "sick"}},
		"customEx": [{"id": "c1", "n": "Mine"}],
		"dayPhotos": {"abc": {}}, "avatar": {"hash": "x"}, "coach": {"chat": []}, "active": {"started": 1},
		"deleted": {"workouts": {"w0": 1}}, "edited": {"unit": 1}, "_unstamped": {}, "integrationsSeen": 1
	}`), &o); err != nil {
		panic(err)
	}
	return o
}

func TestScopedState(t *testing.T) {
	S := doc()
	w := ScopedState(S, core.Obj{"workouts": "view"})
	for _, k := range []string{"workouts", "exWeights", "customEx"} {
		if _, ok := w[k]; !ok {
			t.Fatalf("%s is missing from a workouts token's read", k)
		}
	}
	if w["unit"] != "kg" || core.Num(w, "_rev") != 4 {
		t.Fatal("a setting or a bookkeeping key did not ride along")
	}
	for _, k := range []string{"routines", "week", "bodyweight", "targetW", "measurements", "dayNotes"} {
		if _, ok := w[k]; ok {
			t.Fatalf("%s leaked into a workouts token's read", k)
		}
	}
	for _, k := range []string{"dayPhotos", "avatar", "coach", "active", "deleted", "edited", "_unstamped", "integrationsSeen"} {
		if _, ok := w[k]; ok {
			t.Fatalf("%s leaked into a token's read", k)
		}
	}
	p := ScopedState(S, core.Obj{"plans": "apply"})
	if _, ok := p["routines"]; !ok {
		t.Fatal("routines is missing from a plans token's read")
	}
	if _, ok := p["week"]; !ok {
		t.Fatal("week is missing from a plans token's read")
	}
	if _, ok := p["customEx"]; !ok {
		t.Fatal("customEx is missing from a plans token's read")
	}
	if _, ok := p["workouts"]; ok {
		t.Fatal("workouts leaked into a plans token's read")
	}
	all := ScopedState(S, core.Obj{"workouts": "apply", "plans": "apply", "bodyweight": "apply",
		"measurements": "apply", "notes": "view"})
	for _, k := range []string{"dayPhotos", "avatar", "coach", "active"} {
		if _, ok := all[k]; ok {
			t.Fatalf("%s leaked into an all-categories token's read", k)
		}
	}
	eq(t, ScopedState(S, core.Obj{}), core.Obj{}, "a token that holds nothing reads nothing, settings included")
	eq(t, ReadCategories(core.Obj{"workouts": "view", "plans": "apply", "notes": "off"}),
		[]string{"workouts", "plans"}, "readCategories")
}

func TestScopedStateSoundsAndBodyFacts(t *testing.T) {
	S := doc()
	S["sounds"] = core.Arr{core.Obj{"id": "s1", "name": "mine", "m": core.Obj{"hash": strings.Repeat("a", 64)}}}
	S["heightCm"], S["birthYear"], S["sex"] = 181.0, 1990.0, "female"
	plans := ScopedState(S, core.Obj{"plans": "view"})
	for _, k := range []string{"sounds", "heightCm", "birthYear", "sex"} {
		if _, ok := plans[k]; ok {
			t.Fatalf("%s leaked into a plans token's read", k)
		}
	}
	bw := ScopedState(S, core.Obj{"bodyweight": "view"})
	if core.Num(bw, "heightCm") != 181 || bw["sex"] != "female" {
		t.Fatal("body facts are missing from a bodyweight token's read")
	}
	if _, ok := bw["sounds"]; ok {
		t.Fatal("sounds leaked into a bodyweight token's read")
	}
	if core.Num(ScopedState(S, core.Obj{"measurements": "view"}), "birthYear") != 1990 {
		t.Fatal("body facts are missing from a measurements token's read")
	}
	_, _, err := MergeScoped(S, core.Obj{"sounds": core.Arr{}}, core.Obj{"workouts": "apply"})
	wantScope(t, err, 0, "scope")
}

// An existing db.json holds rows api/tokens.js wrote: the same digest of the same value has to find
// them, or every token made before the port stops working.
func TestNodeMintedTokenVerifies(t *testing.T) {
	// node -e "…createHash('sha256').update('opengym-token:'+t).digest('hex')" over this token.
	token := "ogt_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"
	const h = "453411a1cbb9ec41afc4ccb84f514f3a7cb01976738fb2d5630a72eaffff5a05"
	if got := sha(token); got != h {
		t.Fatalf("sha(%q) = %s, want the digest Node wrote", token, got)
	}
	u := user()
	db := core.Obj{"apiTokens": core.Arr{core.Obj{
		"id": "t_abcdef123456", "userId": "u1", "sv": 0.0, "h": h, "hint": token[4:10],
		"name": "Claude", "scopes": core.Obj{"workouts": "view"}, "created": 1000.0,
		"exp": nil, "used": nil,
	}}}
	if row := FindToken(db, token, ownerOf([]core.Obj{u}), 2000); row == nil {
		t.Fatal("a token minted by the Node server was not found")
	}
}

// A gym card's value is the code that opens the turnstile. It has no category, and it must not
// ride along as a setting either: no program needs it to read the training.
func TestScopedStateGymCards(t *testing.T) {
	S := doc()
	S["gymCards"] = core.Arr{core.Obj{"id": "g1", "label": "My gym", "value": "MEMBER-0001234", "fmt": "code128"}}
	S["lastGymCardId"] = "g1"
	S["checkIn"] = true
	all := core.Obj{"workouts": "apply", "plans": "apply", "bodyweight": "apply",
		"measurements": "apply", "notes": "view"}
	for _, scopes := range []core.Obj{{"notes": "view"}, {"workouts": "view"}, all} {
		got := ScopedState(S, scopes)
		for _, k := range []string{"gymCards", "lastGymCardId"} {
			if _, ok := got[k]; ok {
				t.Fatalf("%s leaked into a token's read", k)
			}
		}
		if got["checkIn"] != true {
			t.Fatal("the switch is a setting like any other")
		}
		dump, _ := core.Marshal(got)
		if strings.Contains(string(dump), "MEMBER-0001234") {
			t.Fatal("the gym code leaked into a token's read")
		}
	}
	_, _, err := MergeScoped(S, core.Obj{"gymCards": core.Arr{}}, all)
	wantScope(t, err, 0, "scope")
}

func TestMergeScoped(t *testing.T) {
	S := doc()
	scopes := core.Obj{"workouts": "apply", "plans": "view"}
	sent := ScopedState(S, scopes)
	sent["workouts"] = append(append(core.Arr{}, core.List(sent, "workouts")...),
		core.Obj{"id": "w2", "d": "2026-11-03", "entries": core.Arr{}})
	next, touched, err := MergeScoped(S, sent, scopes)
	if err != nil {
		t.Fatal(err)
	}
	if n := len(core.List(next, "workouts")); n != 2 {
		t.Fatalf("next holds %d workouts, want 2", n)
	}
	eq(t, touched, []string{"workouts"}, "touched")
	eq(t, next["dayPhotos"], S["dayPhotos"], "what the token never saw stays as stored")
	eq(t, next["coach"], S["coach"], "what the token never saw stays as stored")
	if n := len(core.List(S, "workouts")); n != 1 {
		t.Fatal("the stored copy is not touched")
	}
	// A key it may only see, changed: refused.
	changed := core.Obj{}
	maps.Copy(changed, sent)
	changed["routines"] = core.Arr{}
	_, _, err = MergeScoped(S, changed, scopes)
	wantScope(t, err, 403, "scope")
	// A setting: read only.
	_, _, err = MergeScoped(S, core.Obj{"unit": "lb"}, scopes)
	wantScope(t, err, 0, "scope")
	// A key it could never read, even sent "unchanged".
	_, _, err = MergeScoped(S, core.Obj{"dayPhotos": S["dayPhotos"]}, scopes)
	wantScope(t, err, 0, "scope")
	_, _, err = MergeScoped(S, core.Obj{"bodyweight": S["bodyweight"]}, scopes)
	wantScope(t, err, 0, "scope")
	// Bookkeeping is the server's.
	if _, touched, err = MergeScoped(S, core.Obj{"_rev": 99.0, "_wid": "x"}, scopes); err != nil {
		t.Fatal(err)
	}
	eq(t, touched, []string{}, "bookkeeping touched nothing")
	// A view-only token writes nothing at all.
	_, _, err = MergeScoped(S, core.Obj{"workouts": core.Arr{}}, core.Obj{"workouts": "view"})
	wantScope(t, err, 0, "scope")
	// customEx with plans at apply but workouts only at view.
	r, rTouched, err := MergeScoped(S, core.Obj{"customEx": core.Arr{}}, core.Obj{"plans": "apply", "workouts": "view"})
	if err != nil {
		t.Fatal(err)
	}
	eq(t, rTouched, []string{"plans"}, "touched")
	eq(t, r["customEx"], core.Arr{}, "customEx written")
	_, _, err = MergeScoped(S, core.Arr{}, scopes)
	wantScope(t, err, 0, "bad-state")
	// Keys every object inherits name no category: refused like any other, never a crash.
	for _, k := range []string{"__proto__", "constructor", "toString", "hasOwnProperty"} {
		_, _, err = MergeScoped(S, core.Obj{k: core.Obj{"polluted": 1.0}}, scopes)
		wantScope(t, err, 0, "scope")
	}
	if _, ok := ScopedState(core.Obj{"constructor": 1.0, "workouts": core.Arr{}}, scopes)["constructor"]; !ok {
		t.Fatal("an own key named constructor is a setting")
	}
}

func TestEvictAtTheLimit(t *testing.T) {
	db := core.Obj{"apiTokens": core.Arr{}}
	u := core.Obj{"id": "u1", "sv": 0.0}
	for i := 0; i < TokensMax; i++ {
		_, row := mustCreate(t, db, u, CreateOptions{
			Name: "n" + core.JSNumber(float64(i)), Scopes: core.Obj{"workouts": "view"},
		}, 1000+float64(i))
		if i < 3 {
			row["connector"] = core.Obj{"assistant": "claude"}
			row["used"] = 5000.0 - float64(i)
		}
	}
	if _, _, err := CreateToken(db, u, CreateOptions{Name: "x", Scopes: core.Obj{"workouts": "view"}}, 9000); err == nil ||
		!strings.Contains(err.Error(), "at most") {
		t.Fatalf("a token past the limit was made, or refused with %v", err)
	}
	mustCreate(t, db, u, CreateOptions{Name: "x", Scopes: core.Obj{"workouts": "view"},
		Evict: func(r core.Obj) bool { return core.Sub(r, "connector") != nil }}, 9000)
	if n := len(core.Records(db["apiTokens"])); n != TokensMax {
		t.Fatalf("db holds %d tokens, want %d", n, TokensMax)
	}
	for _, r := range core.Records(db["apiTokens"]) {
		if core.Str(r, "name") == "n2" {
			t.Fatal("the connector used longest ago did not go")
		}
	}
}

func TestAccessTokenExpiryAndRotate(t *testing.T) {
	db := core.Obj{"apiTokens": core.Arr{}}
	u := core.Obj{"id": "u1", "sv": 0.0}
	token, row := mustCreate(t, db, u, CreateOptions{Name: "c", Scopes: core.Obj{"workouts": "view"}}, 1000)
	row["aexp"] = 5000.0
	owner := func(string) core.Obj { return u }
	if FindToken(db, token, owner, 4000) == nil {
		t.Fatal("a live access token was not found")
	}
	if FindToken(db, token, owner, 6000) != nil {
		t.Fatal("an access token past aexp was found")
	}
	row["aexp"] = nil
	next := RotateToken(row)
	if FindToken(db, token, owner, 6000) != nil {
		t.Fatal("the value before a rotate was found")
	}
	if got := FindToken(db, next, owner, 6000); got == nil || core.Str(got, "id") != core.Str(row, "id") {
		t.Fatal("the value after a rotate was not found on the same row")
	}
}

func TestMergeScopedLoadKind(t *testing.T) {
	S := doc()
	S["loadKind"] = core.Obj{"0001": core.Obj{"kind": "single", "_ts": 1.0}}
	S["barWeights"] = core.Obj{"0001": 20.0}
	plans := core.Obj{"plans": "apply"}
	a, aTouched, err := MergeScoped(S, core.Obj{"loadKind": core.Obj{"0001": core.Obj{"kind": "pairs", "_ts": 2.0}}}, plans)
	if err != nil {
		t.Fatal(err)
	}
	if core.Str(core.Sub(core.Sub(a, "loadKind"), "0001"), "kind") != "pairs" {
		t.Fatal("a plans token could not set how an exercise is loaded")
	}
	eq(t, aTouched, []string{"plans"}, "touched")
	b, bTouched, err := MergeScoped(S, core.Obj{"barWeights": core.Obj{"0001": 0.0}}, plans)
	if err != nil {
		t.Fatal(err)
	}
	eq(t, core.Sub(b, "barWeights")["0001"], 0.0, "bar weight")
	eq(t, bTouched, []string{"plans"}, "touched")
	if core.Str(core.Sub(core.Sub(S, "loadKind"), "0001"), "kind") != "single" ||
		core.Num(core.Sub(S, "barWeights"), "0001") != 20 {
		t.Fatal("the stored copy is not touched")
	}
	_, _, err = MergeScoped(S, core.Obj{"loadKind": core.Obj{"0001": core.Obj{"kind": "none", "_ts": 3.0}}},
		core.Obj{"workouts": "apply"})
	wantScope(t, err, 0, "scope")
	_, _, err = MergeScoped(S, core.Obj{"barWeights": core.Obj{"0001": 10.0}},
		core.Obj{"workouts": "apply", "plans": "view"})
	wantScope(t, err, 0, "scope")
	p := ScopedState(S, core.Obj{"plans": "view"})
	eq(t, p["loadKind"], S["loadKind"], "loadKind read")
	eq(t, p["barWeights"], S["barWeights"], "barWeights read")
	bw := ScopedState(S, core.Obj{"bodyweight": "view"})
	for _, k := range []string{"loadKind", "barWeights"} {
		if _, ok := bw[k]; ok {
			t.Fatalf("%s leaked into a bodyweight token's read", k)
		}
	}
}
