// Bookkeeping for more than one passkey on a profile (#95). The routes are in the HTTP tests;
// this is the part that decides without a WebAuthn ceremony.
package passkeys

import (
	"reflect"
	"strings"
	"testing"

	"app/core"
)

func cred(id, userID string) core.Obj {
	return core.Obj{
		"id": id, "userId": userID, "publicKey": "pk-" + id,
		"counter": float64(0), "transports": core.Arr{"internal"},
	}
}

func row(t *testing.T, db core.Obj, i int) core.Obj {
	t.Helper()
	creds := core.List(db, "creds")
	if len(creds) <= i {
		t.Fatalf("db.creds has %d rows, wanted index %d", len(creds), i)
	}
	r, ok := creds[i].(core.Obj)
	if !ok {
		t.Fatalf("db.creds[%d] is not a record", i)
	}
	return r
}

func TestAddPasskeyRecordAttachesToExistingUser(t *testing.T) {
	db := core.Obj{"creds": core.Arr{cred("hello", "u1")}}
	c := cred("phone", "u1")
	c["name"] = "  Work   phone "
	r := AddPasskeyRecord(db, "u1", c)
	if !core.Bool(r, "ok") {
		t.Fatalf("not ok: %v", r)
	}
	if n := len(core.List(db, "creds")); n != 2 {
		t.Fatalf("db.creds has %d rows, want 2", n)
	}
	got := row(t, db, 1)
	if core.Str(got, "id") != "phone" || core.Str(got, "userId") != "u1" {
		t.Fatalf("row is %v", got)
	}
	if core.Str(got, "name") != "Work phone" {
		t.Fatalf("name is %q", core.Str(got, "name"))
	}
	if !core.Truthy(got["created"]) {
		t.Fatal("created is empty")
	}
}

func TestAddPasskeyRecordRefusesExistingID(t *testing.T) {
	db := core.Obj{"creds": core.Arr{cred("hello", "u1")}}
	r := AddPasskeyRecord(db, "u2", cred("hello", "u2"))
	want := core.Obj{"error": "credential already registered", "code": "credential-exists"}
	if !reflect.DeepEqual(r, want) {
		t.Fatalf("got %v, want %v", r, want)
	}
	if n := len(core.List(db, "creds")); n != 1 {
		t.Fatalf("db.creds has %d rows, want 1", n)
	}
}

func TestAddPasskeyRecordKeepsShortTransports(t *testing.T) {
	db := core.Obj{"creds": core.Arr{}}
	transports := core.Arr{"usb", float64(42), strings.Repeat("x", 100)}
	for i := 0; i < 20; i++ {
		transports = append(transports, "nfc")
	}
	c := cred("a", "u1")
	c["transports"] = transports
	AddPasskeyRecord(db, "u1", c)
	want := []string{"usb"}
	for i := 0; i < 7; i++ {
		want = append(want, "nfc")
	}
	if got := row(t, db, 0)["transports"]; !reflect.DeepEqual(got, want) {
		t.Fatalf("got %v, want %v", got, want)
	}
	c = cred("b", "u1")
	c["transports"] = "internal"
	AddPasskeyRecord(db, "u1", c)
	if got := row(t, db, 1)["transports"]; !reflect.DeepEqual(got, []string{}) {
		t.Fatalf("got %v, want []", got)
	}
}

func TestAddPasskeyRecordStopsAtLimit(t *testing.T) {
	creds := core.Arr{}
	for i := 0; i < MaxPasskeys; i++ {
		creds = append(creds, cred("k"+core.JSNumber(float64(i)), "u1"))
	}
	db := core.Obj{"creds": creds}
	if code := core.Str(AddPasskeyRecord(db, "u1", cred("one-more", "u1")), "code"); code != "passkey-limit" {
		t.Fatalf("code is %q", code)
	}
	if !core.Bool(AddPasskeyRecord(db, "u2", cred("theirs", "u2")), "ok") {
		t.Fatal("another profile could not add one")
	}
}

func TestListPasskeysHidesPublicKey(t *testing.T) {
	c := cred("c", "u1")
	c["name"], c["created"], c["lastUsed"] = "Laptop", "x", "y"
	db := core.Obj{"creds": core.Arr{cred("a", "u1"), cred("b", "u2"), c}}
	list := ListPasskeys(db, "u1")
	if len(list) != 2 || core.Str(list[0], "id") != "a" || core.Str(list[1], "id") != "c" {
		t.Fatalf("list is %v", list)
	}
	for _, c := range list {
		if _, has := c["publicKey"]; has {
			t.Fatalf("public key in %v", c)
		}
	}
	want := core.Obj{
		"id": "a", "name": nil, "created": nil, "lastUsed": nil,
		"transports": []string{"internal"},
	}
	if !reflect.DeepEqual(list[0], want) {
		t.Fatalf("got %v, want %v", list[0], want)
	}
	want = core.Obj{
		"id": "c", "name": "Laptop", "created": "x", "lastUsed": "y",
		"transports": []string{"internal"},
	}
	if !reflect.DeepEqual(list[1], want) {
		t.Fatalf("got %v, want %v", list[1], want)
	}
}

func TestRenamePasskeyRecord(t *testing.T) {
	db := core.Obj{"creds": core.Arr{cred("a", "u1")}}
	if !core.Bool(RenamePasskeyRecord(db, "u1", "a", "Security key\n"), "ok") {
		t.Fatal("rename failed")
	}
	if got := core.Str(row(t, db, 0), "name"); got != "Security key" {
		t.Fatalf("name is %q", got)
	}
	RenamePasskeyRecord(db, "u1", "a", "   ")
	if _, has := row(t, db, 0)["name"]; has {
		t.Fatal("empty name did not clear it")
	}
}

func TestRenamePasskeyRecordLeavesOtherProfiles(t *testing.T) {
	db := core.Obj{"creds": core.Arr{cred("a", "u1")}}
	if code := core.Str(RenamePasskeyRecord(db, "u2", "a", "mine now"), "code"); code != "not-found" {
		t.Fatalf("code is %q", code)
	}
	if _, has := row(t, db, 0)["name"]; has {
		t.Fatal("another profile's passkey was renamed")
	}
}

func TestPasskeyName(t *testing.T) {
	cases := []struct {
		in   any
		want string
	}{
		{"a\x00b\tc", "a b c"},
		{strings.Repeat("x", 100), strings.Repeat("x", 40)},
		{42, ""},
		{map[string]any{"toString": "x"}, ""},
		// Right-to-left override and isolates, zero-width space, word joiner, byte-order mark, soft hyphen.
		{"Phone\u202Egnp.exe", "Phonegnp.exe"},
		{"\u2066Lap\u200Btop\u2069 \u2060\uFEFFkey\u00AD", "Laptop key"},
		{"\u200E\u200F\u061C", ""},
		// An emoji sequence and a Devanagari conjunct keep their joiners.
		{"👨\u200D👩\u200D👧 iPad", "👨\u200D👩\u200D👧 iPad"},
		{"क्\u200Dष फ़ोन", "क्\u200Dष फ़ोन"},
	}
	for _, c := range cases {
		if got := PasskeyName(c.in); got != c.want {
			t.Errorf("PasskeyName(%q) = %q, want %q", c.in, got, c.want)
		}
	}
}

func TestRemovePasskeyRecord(t *testing.T) {
	db := core.Obj{"creds": core.Arr{cred("hello", "u1"), cred("phone", "u1")}}
	r := RemovePasskeyRecord(db, "u1", "hello", 0)
	if !core.Bool(r, "ok") {
		t.Fatalf("not ok: %v", r)
	}
	got, _ := r["row"].(core.Obj)
	if core.Str(got, "id") != "hello" {
		t.Fatalf("row is %v", got)
	}
	left := core.List(db, "creds")
	if len(left) != 1 || core.Str(left[0].(core.Obj), "id") != "phone" {
		t.Fatalf("db.creds is %v", left)
	}
}

func TestRemovePasskeyRecordRefusesLastWayIn(t *testing.T) {
	db := core.Obj{"creds": core.Arr{cred("hello", "u1"), cred("other", "u2")}}
	r := RemovePasskeyRecord(db, "u1", "hello", 0)
	want := core.Obj{"error": "this passkey is the only way into this profile", "code": "last-way-in"}
	if !reflect.DeepEqual(r, want) {
		t.Fatalf("got %v, want %v", r, want)
	}
	if n := len(core.List(db, "creds")); n != 2 {
		t.Fatalf("db.creds has %d rows, want 2", n)
	}
}

func TestRemovePasskeyRecordAllowsLastWithPassword(t *testing.T) {
	db := core.Obj{"creds": core.Arr{cred("hello", "u1")}}
	if !core.Bool(RemovePasskeyRecord(db, "u1", "hello", 1), "ok") {
		t.Fatal("removal refused with a password way in")
	}
	if n := len(core.List(db, "creds")); n != 0 {
		t.Fatalf("db.creds has %d rows, want 0", n)
	}
}

func TestRemovePasskeyRecordLeavesOtherProfiles(t *testing.T) {
	db := core.Obj{"creds": core.Arr{cred("hello", "u1"), cred("other", "u2")}}
	r := RemovePasskeyRecord(db, "u2", "hello", 0)
	want := core.Obj{"error": "passkey not found", "code": "not-found"}
	if !reflect.DeepEqual(r, want) {
		t.Fatalf("got %v, want %v", r, want)
	}
	if n := len(core.List(db, "creds")); n != 2 {
		t.Fatalf("db.creds has %d rows, want 2", n)
	}
}

// Asked before the route asks the owner for proof, so it must answer as the removal would — and
// change nothing.
func TestPasskeyRemovalRefusedAnswersWithoutRemoving(t *testing.T) {
	db := core.Obj{"creds": core.Arr{cred("hello", "u1"), cred("phone", "u1"), cred("other", "u2")}}
	if r := PasskeyRemovalRefused(db, "u1", "hello", 0); r != nil {
		t.Fatalf("got %v, want none", r)
	}
	want := core.Obj{"error": "passkey not found", "code": "not-found"}
	if r := PasskeyRemovalRefused(db, "u1", "other", 0); !reflect.DeepEqual(r, want) {
		t.Fatalf("got %v, want %v", r, want)
	}
	want = core.Obj{"error": "this passkey is the only way into this profile", "code": "last-way-in"}
	if r := PasskeyRemovalRefused(db, "u2", "other", 0); !reflect.DeepEqual(r, want) {
		t.Fatalf("got %v, want %v", r, want)
	}
	if r := PasskeyRemovalRefused(db, "u2", "other", 1); r != nil {
		t.Fatalf("got %v, want none", r)
	}
	if code := core.Str(PasskeyRemovalRefused(core.Obj{}, "u1", "hello", 0), "code"); code != "not-found" {
		t.Fatalf("code is %q", code)
	}
	if n := len(core.List(db, "creds")); n != 3 {
		t.Fatalf("db.creds has %d rows, want 3", n)
	}
}
