// Ported from api/test/library-unit.test.js: the "config: ..." and "auto-hide: ..." cases.
package library

import (
	"reflect"
	"testing"

	"app/core"
)

func envOf(m map[string]string) func(string) string {
	return func(k string) string { return m[k] }
}

func truth(t *testing.T, cond bool, what string) {
	t.Helper()
	if !cond {
		t.Fatalf("%s", what)
	}
}

func TestConfigOffUnlessLibraryOnSharingOffWinsPersonalMediaNeedTheirOwnSwitch(t *testing.T) {
	truth(t, !configFrom(envOf(nil)).On, "off unless LIBRARY=on")
	truth(t, configFrom(envOf(map[string]string{"LIBRARY": "on"})).On, "LIBRARY=on")
	truth(t, !configFrom(envOf(map[string]string{"LIBRARY": "on", "SHARING": "off"})).On, "SHARING=off wins")

	truth(t, !has(configFrom(envOf(map[string]string{"LIBRARY": "on"})).Types, "photo"), "no photo without SHARE_PERSONAL_MEDIA")
	truth(t, !has(configFrom(envOf(map[string]string{"LIBRARY": "on", "SHARE_TYPES": "sound,photo"})).Types, "photo"), "a listed photo still needs the switch")
	if got, want := configFrom(envOf(map[string]string{"LIBRARY": "on", "SHARE_TYPES": "sound,tip"})).Types, []string{"sound", "tip"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("SHARE_TYPES sound,tip: got %v, want %v", got, want)
	}
	truth(t, has(configFrom(envOf(map[string]string{"LIBRARY": "on", "SHARE_PERSONAL_MEDIA": "on"})).Types, "progress"), "personal media with its switch")
	if got := configFrom(envOf(map[string]string{"SHARE_VIDEO_MAX_MB": "oops"})).VideoMB; got != 25 {
		t.Fatalf("unparsable video cap: got %v, want 25", got)
	}
	truth(t, configFrom(envOf(map[string]string{"SHARE_REVIEW": "on"})).Review, "SHARE_REVIEW=on")

	// A list that names nothing leaves an empty list, which the wire writes as [], not null.
	if b, err := core.Marshal(configFrom(envOf(map[string]string{"LIBRARY": "on", "SHARE_TYPES": "nope"})).Types); err != nil || string(b) != "[]" {
		t.Fatalf("types naming nothing: got %s (%v), want []", b, err)
	}
}

func TestConfigNumbersAreFiniteAtTheFloorOrTheDefault(t *testing.T) {
	c := configFrom(envOf(map[string]string{
		"SHARE_QUOTA_MB":         "0",   // 0 = no cap, and min is 0
		"SHARE_VIDEO_MAX_MB":     " 7 ", // Number() trims
		"SHARE_AUTOHIDE_REPORTS": "2.9", // Math.floor
		"SHARE_ITEMS_PER_TYPE":   "0",   // under min 1
		"SHARE_SOUND_MAX_SEC":    "-5",
	}))
	if c.QuotaMB != 0 {
		t.Fatalf("quota 0: got %v", c.QuotaMB)
	}
	if c.VideoMB != 7 {
		t.Fatalf("padded 7: got %v", c.VideoMB)
	}
	if c.Autohide != 2 {
		t.Fatalf("floor of 2.9: got %v", c.Autohide)
	}
	if c.PerType != 50 {
		t.Fatalf("under the floor: got %v, want 50", c.PerType)
	}
	if c.SoundSec != 30 {
		t.Fatalf("negative: got %v, want 30", c.SoundSec)
	}
}

func TestAutoHideThreeDifferentPeopleOrOneLicenceReport(t *testing.T) {
	cfg := Config{Autohide: 3}
	it := core.Obj{
		"status": "live",
		"reports": core.Arr{
			core.Obj{"by": "a", "reason": "spam", "at": float64(1)},
			core.Obj{"by": "b", "reason": "spam", "at": float64(2)},
		},
	}
	truth(t, !AutoHide(it, cfg), "two people are not enough")
	it["reports"] = append(core.List(it, "reports"), core.Obj{"by": "c", "reason": "other", "at": float64(3)})
	truth(t, AutoHide(it, cfg), "a third person")
	if got := core.Str(it, "status"); got != "pending" {
		t.Fatalf("status: got %q, want pending", got)
	}
	mod := core.Sub(it, "mod")
	if got := core.Str(mod, "action"); got != "auto-hide" {
		t.Fatalf("action: got %q", got)
	}
	if got := core.Str(mod, "reason"); got != "reports" {
		t.Fatalf("reason: got %q, want reports", got)
	}
	if by, ok := mod["by"]; !ok || by != nil {
		t.Fatalf("by: got %v, want null", by)
	}
	if core.Num(mod, "at") <= 0 {
		t.Fatalf("at: got %v", mod["at"])
	}

	ok := core.Obj{
		"status": "live",
		"mod":    core.Obj{"action": "approve", "at": float64(10)},
		"reports": core.Arr{
			core.Obj{"by": "a", "at": float64(1)},
			core.Obj{"by": "b", "at": float64(2)},
			core.Obj{"by": "c", "at": float64(3)},
			core.Obj{"by": "d", "reason": "spam", "at": float64(11)},
		},
	}
	truth(t, !AutoHide(ok, cfg), "reports before an approval do not count again")

	lic := core.Obj{
		"status":  "live",
		"reports": core.Arr{core.Obj{"by": "a", "reason": "licensed", "at": float64(1)}},
	}
	truth(t, AutoHide(lic, cfg), "one licence report")
	if got := core.Str(core.Sub(lic, "mod"), "reason"); got != "licensed" {
		t.Fatalf("reason: got %q, want licensed", got)
	}

	hidden := core.Obj{"status": "hidden", "reports": core.Arr{core.Obj{"by": "a", "reason": "licensed"}}}
	truth(t, !AutoHide(hidden, cfg), "only a live item steps out of sight")
}
