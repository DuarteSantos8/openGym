// The watch relay's bookkeeping (watch-relay.js): codes, links and the mailbox.
package watchrelay

import (
	"reflect"
	"regexp"
	"strings"
	"testing"

	"app/core"
)

func eq(t *testing.T, what string, got, want any) {
	t.Helper()
	if !reflect.DeepEqual(got, want) {
		t.Errorf("%s: got %#v, want %#v", what, got, want)
	}
}

func TestWatchCode(t *testing.T) {
	codes := Codes{}
	code, _ := CreateWatchCode(codes, "u1", 1000)
	if !regexp.MustCompile(`^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$`).MatchString(code) {
		t.Fatalf("code %q is not XXXX-XXXX-XXXX", code)
	}
	if uid, ok := TakeWatchCode(codes, strings.ToLower(strings.ReplaceAll(code, "-", " ")), 2000); !ok || uid != "u1" {
		t.Errorf("typed any which way: got %q %v", uid, ok)
	}
	if _, ok := TakeWatchCode(codes, code, 2000); ok {
		t.Error("a used code worked again")
	}

	late, _ := CreateWatchCode(codes, "u1", 0)
	if _, ok := TakeWatchCode(codes, late, WatchCodeTTLMs+1); ok {
		t.Error("an expired code worked")
	}

	first, _ := CreateWatchCode(codes, "u1", 0)
	second, _ := CreateWatchCode(codes, "u1", 0)
	if _, ok := TakeWatchCode(codes, first, 1); ok {
		t.Error("the replaced code worked")
	}
	other, _ := CreateWatchCode(codes, "u2", 0)
	DropWatchCodes(codes, "u1")
	if _, ok := TakeWatchCode(codes, second, 1); ok {
		t.Error("a dropped code worked")
	}
	if uid, ok := TakeWatchCode(codes, other, 1); !ok || uid != "u2" {
		t.Error("another profile lost its code")
	}
	if _, ok := TakeWatchCode(codes, "short", 1); ok {
		t.Error("a short code worked")
	}
	// only a hash is kept
	for k := range codes {
		if !regexp.MustCompile(`^[0-9a-f]{64}$`).MatchString(k) {
			t.Errorf("key %q is not a sha256", k)
		}
	}
}

func TestWatchLink(t *testing.T) {
	db := core.Obj{"watchLinks": core.Arr{}}
	token, link := CreateWatchLink(db, "u1", 3, "Amazfit Balance", 1000)
	if !regexp.MustCompile(`^ogw_[A-Za-z0-9_-]{43}$`).MatchString(token) {
		t.Fatalf("token %q is not ogw_ plus 43 base64url characters", token)
	}
	stored, _ := core.Marshal(db)
	if strings.Contains(string(stored), token) {
		t.Error("the token is stored in db")
	}
	sv := map[string]float64{"u1": 3}
	svOf := func(uid string) (float64, bool) { v, ok := sv[uid]; return v, ok }
	found := FindWatchLink(db, token, svOf, 2000)
	if found == nil || core.Str(found, "id") != core.Str(link, "id") {
		t.Error("the link did not verify")
	}
	for _, bad := range []string{token + "x", "Bearer " + token, ""} {
		if FindWatchLink(db, bad, svOf, 2000) != nil {
			t.Errorf("%q verified", bad)
		}
	}
	// "sign out everywhere" moves the session version on
	sv["u1"] = 4
	if FindWatchLink(db, token, svOf, 2000) != nil {
		t.Error("a link outlived the session version")
	}
	sv["u1"] = 3
	// a disabled or deleted account
	delete(sv, "u1")
	if FindWatchLink(db, token, svOf, 2000) != nil {
		t.Error("a link outlived its account")
	}
	sv["u1"] = 3
	// idle
	if FindWatchLink(db, token, svOf, 1000+WatchIdleMs) != nil {
		t.Error("an idle link verified")
	}
	if TouchWatchLink(link, 1000+60e3) {
		t.Error("every request was saved")
	}
	if !TouchWatchLink(link, 1000+3600e3) {
		t.Error("an hour later was not saved")
	}
	found = FindWatchLink(db, token, svOf, 1000+WatchIdleMs)
	if found == nil || core.Str(found, "id") != core.Str(link, "id") {
		t.Error("a link used since still expired")
	}

	eq(t, "list", ListWatchLinks(db, "u1"), core.Arr{core.Obj{
		"id": link["id"], "name": "Amazfit Balance", "created": 1000.0, "seen": 1000.0 + 3600e3,
	}})
	if DropWatchLinks(db, "u1", "nope") {
		t.Error("a link that is not there was dropped")
	}
	if !DropWatchLinks(db, "u1", core.Str(link, "id")) {
		t.Error("the link was not dropped")
	}
	if FindWatchLink(db, token, svOf, 2000) != nil {
		t.Error("a dropped link verified")
	}
}

// A link the Node server wrote (api/watch-relay.js) must keep verifying: same token format, same
// hash, same record fields, so swapping the server never unpairs a watch.
func TestNodeLinkVerifies(t *testing.T) {
	const token = "ogw_qexAATKxxjMoFOuK6KYHqqtORaDWfpOE3Uknq6JXEdA"
	const hash = "b880873058d33b4064d676c532bd8bd919000e3ced51cb3b162ebbba4acc8ff8"
	raw := `{"watchLinks":[{"id":"c8d96a294dc3","userId":"u1","sv":3,` +
		`"h":"b880873058d33b4064d676c532bd8bd919000e3ced51cb3b162ebbba4acc8ff8",` +
		`"name":"Amazfit Balance","created":1700000000000,"seen":1700000000000}]}`
	var db core.Obj
	if err := core.Unmarshal([]byte(raw), &db); err != nil {
		t.Fatal(err)
	}
	if sha("opengym-watch:", token) != hash {
		t.Fatal("the hash of a token differs from the Node server's")
	}
	svOf := func(uid string) (float64, bool) { return 3, uid == "u1" }
	if FindWatchLink(db, token, svOf, 1700000000000+1000) == nil {
		t.Fatal("a link written by the Node server did not verify")
	}
}

func TestWatchLinksNewest(t *testing.T) {
	db := core.Obj{}
	made := []core.Obj{}
	for i := 0; i < WatchLinksMax+2; i++ {
		name := ""
		if i == 0 {
			name = strings.Repeat("\u0000 x", 30)
		}
		_, link := CreateWatchLink(db, "u1", 0, name, 1000+float64(i))
		made = append(made, link)
	}
	CreateWatchLink(db, "u2", 0, "other", 1000)
	mine := ListWatchLinks(db, "u1")
	if len(mine) != WatchLinksMax {
		t.Fatalf("kept %d links, want %d", len(mine), WatchLinksMax)
	}
	ids := func(links core.Arr) []any {
		out := []any{}
		for _, l := range links {
			out = append(out, l.(core.Obj)["id"])
		}
		return out
	}
	wantIds := []any{}
	for _, l := range made[2:] {
		wantIds = append(wantIds, l["id"])
	}
	eq(t, "the least recently used went", ids(mine), wantIds)
	eq(t, "empty name", core.Str(mine[0].(core.Obj), "name"), "Zepp OS watch")
	name := core.Str(made[0], "name")
	if len([]rune(name)) > 40 || strings.ContainsRune(name, 0) {
		t.Errorf("name %q was not tidied", name)
	}
	if !DropWatchLinks(db, "u1", "") {
		t.Error("nothing was dropped")
	}
	eq(t, "all of u1", len(ListWatchLinks(db, "u1")), 0)
	eq(t, "u2 keeps its link", len(ListWatchLinks(db, "u2")), 1)
}

func TestMailboxSnapshot(t *testing.T) {
	box := BoxOf(nil)
	eq(t, "empty box", box, core.Obj{"snapshot": nil, "snapAt": 0.0, "events": core.Arr{}})
	snap := `{"v":1,"unit":"kg","active":null,"ready":null}`
	if !PutSnapshot(box, snap, 5) {
		t.Fatal("a good snapshot was refused")
	}
	eq(t, "snapshot", box["snapshot"], snap)
	eq(t, "snapAt", box["snapAt"], 5.0)
	for _, bad := range []any{
		nil, "", "{", "[]", `"x"`, `{"unit":"kg"}`,
		`{"v":1,"pad":"` + strings.Repeat("x", SnapshotMaxBytes) + `"}`,
	} {
		if PutSnapshot(box, bad, 6) {
			t.Errorf("a bad snapshot was taken: %.20v", bad)
		}
	}
	eq(t, "a bad one changes nothing", box["snapshot"], snap)
	eq(t, "bad events are dropped on read", BoxOf(core.Obj{
		"snapshot": 3.0,
		"events": core.Arr{
			nil,
			core.Obj{"id": "a"},
			core.Obj{"id": "b", "ev": core.Obj{"id": "b"}},
		},
	})["events"], core.Arr{core.Obj{"id": "b", "ev": core.Obj{"id": "b"}}})
}

func TestMailboxEvents(t *testing.T) {
	box := BoxOf(nil)
	ev := func(id, typ string, extra core.Obj) core.Obj {
		o := core.Obj{"id": id, "type": typ, "wid": "w-1"}
		for k, v := range extra {
			o[k] = v
		}
		return o
	}
	none := core.Obj{}
	eq(t, "queued", PushEvents(box, core.Arr{
		ev("a", "setDone", none), ev("b", "finish", none), ev("a", "setDone", none),
	}, 100), []string{"a", "b", "a"})
	eq(t, "sent again", PushEvents(box, core.Arr{
		ev("b", "finish", none), ev("c", "start", core.Obj{"routineIds": core.Arr{"r1"}}),
	}, 200), []string{"b", "c"})
	queued := QueuedEvents(box, 300)
	gotIds := []any{}
	for _, e := range queued {
		gotIds = append(gotIds, e.(core.Obj)["id"])
	}
	eq(t, "queue order", gotIds, []any{"a", "b", "c"})
	eq(t, "exactly as the watch sent it", queued[2],
		ev("c", "start", core.Obj{"routineIds": core.Arr{"r1"}}))
	// malformed: forgotten by the watch, never queued
	eq(t, "malformed", PushEvents(box, core.Arr{
		ev("d", "rm -rf", none),
		core.Obj{"id": "e", "type": "setDone", "big": strings.Repeat("x", 5000)},
		nil, "x", core.Obj{"type": "finish"},
	}, 300), []string{"d", "e"})
	eq(t, "queue length", len(box["events"].(core.Arr)), 3)
	if !AckEvents(box, core.Arr{"a", "c", 7.0}) {
		t.Error("the ack took nothing")
	}
	if AckEvents(box, core.Arr{"zzz"}) {
		t.Error("an ack of nothing said something went")
	}
	if AckEvents(box, "a") {
		t.Error("a bare string was taken as a list")
	}
	left := QueuedEvents(box, 300)
	eq(t, "left", len(left), 1)
	eq(t, "left id", left[0].(core.Obj)["id"], "b")
	// too old to matter
	eq(t, "too old", QueuedEvents(box, 100+EventMaxAgeMs), []any{})
}

func TestMailboxFull(t *testing.T) {
	box := BoxOf(nil)
	for i := 0; i < QueueMax; i += 50 {
		batch := core.Arr{}
		for k := 0; k < 50; k++ {
			batch = append(batch, core.Obj{"id": "e" + core.JSNumber(float64(i+k)), "type": "setHr"})
		}
		PushEvents(box, batch, 1)
	}
	eq(t, "queue", len(box["events"].(core.Arr)), QueueMax)
	eq(t, "full", PushEvents(box, core.Arr{
		core.Obj{"id": "e0", "type": "setHr"}, core.Obj{"id": "new", "type": "finish"},
	}, 2), []string{"e0"})
	again := core.Arr{}
	for k := 0; k < 80; k++ {
		again = append(again, core.Obj{"id": "e" + core.JSNumber(float64(k)), "type": "setHr"})
	}
	eq(t, "50 a request", len(PushEvents(box, again, 2)), 50)
}
