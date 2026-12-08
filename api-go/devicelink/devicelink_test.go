/* The device-link bookkeeping (#95): one code per profile, hashed at rest, good once and for a few
 * minutes. The routes around it are in server-passkeys.test.js.
 */
package devicelink

import (
	"math"
	"regexp"
	"strings"
	"testing"

	"app/core"
)

func TestCreateDeviceLink(t *testing.T) {
	t.Run("issues a code bound to the user, with an expiry, and keeps only its hash", func(t *testing.T) {
		db := core.Obj{"deviceLinks": core.Arr{}}
		now := float64(1_700_000_000_000)
		code, link := CreateDeviceLink(db, "user-a", now, 10*60*1000, nil)
		if core.Str(link, "userId") != "user-a" {
			t.Errorf("userId = %q", core.Str(link, "userId"))
		}
		if core.Num(link, "exp") != now+10*60*1000 {
			t.Errorf("exp = %v", core.Num(link, "exp"))
		}
		if !regexp.MustCompile(`^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$`).MatchString(code) {
			t.Errorf("code = %q", code)
		}
		if n := len(core.List(db, "deviceLinks")); n != 1 {
			t.Fatalf("deviceLinks = %d", n)
		}
		stored := core.List(db, "deviceLinks")[0].(core.Obj)
		if core.Str(stored, "h") != HashLinkCode(code) {
			t.Errorf("stored h = %q", core.Str(stored, "h"))
		}
		// Nowhere in what is stored does the code itself appear.
		raw, _ := core.Marshal(db)
		if strings.Contains(string(raw), code) || strings.Contains(string(raw), strings.ReplaceAll(code, "-", "")) {
			t.Errorf("db holds the code: %s", raw)
		}
	})

	t.Run("lasts ten minutes unless told otherwise", func(t *testing.T) {
		db := core.Obj{}
		_, link := CreateDeviceLink(db, "user-a", 1000, DeviceLinkTTLMs, nil)
		if core.Num(link, "exp") != 1000+DeviceLinkTTLMs {
			t.Errorf("exp = %v", core.Num(link, "exp"))
		}
		if DeviceLinkTTLMs != 10*60*1000 {
			t.Errorf("DeviceLinkTTLMs = %v", DeviceLinkTTLMs)
		}
	})

	t.Run("replaces any unused link for the same user", func(t *testing.T) {
		db := core.Obj{"deviceLinks": core.Arr{}}
		firstCode, _ := CreateDeviceLink(db, "user-a", 1000, 60_000, nil)
		secondCode, second := CreateDeviceLink(db, "user-a", 2000, 60_000, nil)
		if n := len(core.List(db, "deviceLinks")); n != 1 {
			t.Fatalf("deviceLinks = %d", n)
		}
		if FindDeviceLink(db, firstCode, 2500) != nil {
			t.Error("the first code still finds a link")
		}
		if got := FindDeviceLink(db, secondCode, 2500); !SameLink(got, second) {
			t.Error("the second code does not find its own link")
		}
	})

	t.Run("leaves another user's unused link alone", func(t *testing.T) {
		db := core.Obj{"deviceLinks": core.Arr{}}
		CreateDeviceLink(db, "user-a", 1000, 60_000, nil)
		CreateDeviceLink(db, "user-b", 1000, 60_000, nil)
		if n := len(core.List(db, "deviceLinks")); n != 2 {
			t.Errorf("deviceLinks = %d", n)
		}
	})

	t.Run("hashes the cleaned code the way the Node module does", func(t *testing.T) {
		// The hash of one code typed every way, as api/device-link.js computes it.
		const want = "2a842f7853cf69bdfce998b37be57741d848765a7538775166ebd74f5d53f607"
		for _, typed := range []string{"AAAA-AAAA-AAAA", "aaaa aaaa aaaa", " Aaaa-aaaa-aaaa "} {
			if got := HashLinkCode(typed); got != want {
				t.Errorf("HashLinkCode(%q) = %s", typed, got)
			}
		}
	})

	t.Run("makes codes that differ", func(t *testing.T) {
		seen := map[string]bool{}
		for range 200 {
			seen[MakeLinkCode()] = true
		}
		if len(seen) != 200 {
			t.Errorf("only %d different codes", len(seen))
		}
	})
}

func TestFindDeviceLink(t *testing.T) {
	t.Run("finds the link however the code is typed, without using it up", func(t *testing.T) {
		db := core.Obj{"deviceLinks": core.Arr{}}
		code, link := CreateDeviceLink(db, "user-a", 1000, 60_000, nil)
		if got := FindDeviceLink(db, code, 2000); !SameLink(got, link) {
			t.Error("the code as typed does not find its link")
		}
		typed := " " + strings.ReplaceAll(strings.ToLower(code), "-", " ") + " "
		if got := FindDeviceLink(db, typed, 2000); !SameLink(got, link) {
			t.Errorf("%q does not find its link", typed)
		}
		if n := len(core.List(db, "deviceLinks")); n != 1 {
			t.Errorf("deviceLinks = %d", n)
		}
	})

	t.Run("is single use once burned", func(t *testing.T) {
		db := core.Obj{"deviceLinks": core.Arr{}}
		code, link := CreateDeviceLink(db, "user-a", 1000, 60_000, nil)
		BurnDeviceLink(db, link)
		if got := FindDeviceLink(db, code, 2000); got != nil {
			t.Error("a burned code still finds a link")
		}
		if n := len(core.List(db, "deviceLinks")); n != 0 {
			t.Errorf("deviceLinks = %d", n)
		}
	})

	t.Run("refuses an expired link and drops it", func(t *testing.T) {
		db := core.Obj{"deviceLinks": core.Arr{}}
		code, _ := CreateDeviceLink(db, "user-a", 1000, 60_000, nil)
		if got := FindDeviceLink(db, code, 1000+60_000+1); got != nil {
			t.Error("an expired code still finds a link")
		}
		if n := len(core.List(db, "deviceLinks")); n != 0 {
			t.Errorf("deviceLinks = %d", n)
		}
	})

	t.Run("refuses a wrong code without touching other links, and ignores rows that are not links", func(t *testing.T) {
		// The JS passes a code that is not a string ({toString:1}); Go takes a string, and an empty
		// one is refused the same way.
		db := core.Obj{"deviceLinks": core.Arr{nil, core.Obj{"userId": "x", "exp": math.Inf(1)}}}
		CreateDeviceLink(db, "user-a", 1000, 60_000, nil)
		if got := FindDeviceLink(db, "nope", 1000); got != nil {
			t.Error("a short code found a link")
		}
		if got := FindDeviceLink(db, "AAAA-AAAA-AAAA", 1000); got != nil {
			t.Error("a wrong code found a link")
		}
		if got := FindDeviceLink(db, "", 1000); got != nil {
			t.Error("an empty code found a link")
		}
		if n := len(core.List(db, "deviceLinks")); n != 1 {
			t.Errorf("deviceLinks = %d", n)
		}
	})
}

func TestDropDeviceLinks(t *testing.T) {
	t.Run("drops only that user's links and says whether any went", func(t *testing.T) {
		db := core.Obj{"deviceLinks": core.Arr{}}
		aCode, _ := CreateDeviceLink(db, "user-a", 1000, 60_000, nil)
		bCode, b := CreateDeviceLink(db, "user-b", 1000, 60_000, nil)
		if !DropDeviceLinks(db, "user-a") {
			t.Error("dropping user-a's link said nothing went")
		}
		if DropDeviceLinks(db, "user-a") {
			t.Error("dropping user-a's link again said something went")
		}
		if got := FindDeviceLink(db, aCode, 2000); got != nil {
			t.Error("user-a's code still finds a link")
		}
		if got := FindDeviceLink(db, bCode, 2000); !SameLink(got, b) {
			t.Error("user-b's code lost its link")
		}
	})
}

func TestSameLink(t *testing.T) {
	// The server compares the record FindDeviceLink returned with the one it holds, as `===` does.
	record := core.Obj{"h": "abc", "userId": "user-a"}
	if !SameLink(record, record) {
		t.Error("a record is not the same as itself")
	}
	if SameLink(core.Obj{"h": "abc"}, core.Obj{"h": "abc"}) {
		t.Error("two equal copies were taken for the same record")
	}
}

func TestRecoveryLinks(t *testing.T) {
	db := core.Obj{"deviceLinks": core.Arr{}}
	code, link := CreateDeviceLink(db, "user-a", 1000, RecoveryTTLMs, core.Obj{"kind": "recovery", "by": "a1"})
	if core.Str(link, "kind") != "recovery" || core.Str(link, "by") != "a1" {
		t.Errorf("link = %v", link)
	}
	if len(core.List(db, "deviceLinks")) != 1 {
		t.Fatal("the recovery link is not stored")
	}
	if got := FindDeviceLink(db, code, 2000); !SameLink(got, link) {
		t.Error("the recovery code does not find its link")
	}
	if got := RecoveryLinkOf(db, "user-a", 2000); !SameLink(got, link) {
		t.Error("RecoveryLinkOf did not find the live recovery link")
	}
	if got := RecoveryLinkOf(db, "user-b", 2000); got != nil {
		t.Error("RecoveryLinkOf found another profile's link")
	}
	if got := RecoveryLinkOf(db, "user-a", 1000+RecoveryTTLMs+1); got != nil {
		t.Error("RecoveryLinkOf found an expired recovery link")
	}

	// by defaults to 'server'.
	_, recovery := CreateDeviceLink(db, "user-c", 1000, RecoveryTTLMs, core.Obj{"kind": "recovery"})
	if core.Str(recovery, "by") != "server" {
		t.Errorf("by = %q", core.Str(recovery, "by"))
	}
	if core.Num(recovery, "created") != 1000 {
		t.Error("created is not the time the link was made")
	}
	// A link that is not a recovery code carries neither field.
	_, plainLink := CreateDeviceLink(db, "user-d", 1000, 60_000, nil)
	if _, ok := plainLink["kind"]; ok {
		t.Error("a plain link grew a kind")
	}
	if _, ok := plainLink["by"]; ok {
		t.Error("a plain link grew a by")
	}
	if core.Num(plainLink, "created") != 1000 {
		t.Error("created is not the time the link was made")
	}
}
