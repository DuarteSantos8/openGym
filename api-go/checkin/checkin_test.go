package checkin

import (
	"os/exec"
	"reflect"
	"strings"
	"testing"

	"app/core"
)

// The cases are the ones frontend/src/lib/checkin-reminder.test.js runs on the app's copy, and
// api/test/checkin-reminder.test.js runs on the server's: the two must agree.

func photo() core.Obj {
	return core.Obj{"kind": "image", "hash": strings.Repeat("a", 64), "mime": "image/jpeg", "size": float64(10), "width": float64(10), "height": float64(10)}
}

func TestItemDue(t *testing.T) {
	item := core.Obj{"every": float64(14)}
	cases := []struct {
		item core.Obj
		last string
		iso  string
		want bool
	}{
		{item, "2026-11-01", "2026-11-14", false},
		{item, "2026-11-01", "2026-11-15", true},
		{item, "2026-11-01", "2026-11-16", false},
		{item, "2026-11-01", "2026-11-18", true},
		{core.Obj{"every": float64(2)}, "2026-11-01", "2026-11-05", true},
		{core.Obj{"every": float64(14), "since": "2026-11-10"}, "", "2026-11-24", true},
		{core.Obj{"every": float64(14), "since": "2026-11-10"}, "", "2026-11-20", false},
		{core.Obj{"every": float64(7)}, "", "2026-11-20", true},
	}
	for _, c := range cases {
		if got := ItemDue(c.item, c.last, c.iso); got != c.want {
			t.Errorf("ItemDue(%v, %q, %q) = %v, want %v", c.item, c.last, c.iso, got, c.want)
		}
	}
}

func state() core.Obj {
	return core.Obj{
		"checkinReminder": core.Obj{"on": true, "time": "07:30", "items": core.Obj{
			"weight":  core.Obj{"every": float64(7)},
			"waist":   core.Obj{"every": float64(14)},
			"pair:bp": core.Obj{"every": float64(7)},
			"photos":  core.Obj{"every": float64(28)},
			"other:x": core.Obj{"every": float64(7)},
		}},
		"bodyweight": core.Arr{core.Obj{"d": "2026-11-01", "w": float64(80)}},
		"measurements": core.Arr{core.Obj{
			"d": "2026-10-25", "waist": float64(82), "bpSys": float64(120), "bpDia": float64(80),
			"other": core.Arr{core.Obj{"id": "x", "value": float64(0)}},
		}},
		"workouts": core.Arr{core.Obj{"d": "2026-10-11", "media": core.Arr{photo()}}},
	}
}

func TestDueKeys(t *testing.T) {
	S := state()
	// weight 7 days on, waist 14, photos 28: due. Blood pressure and the custom field are 14 days
	// past a 7-day item: they came back on days 10 and 13 and do again on day 16.
	if got, want := DueKeys(S, "2026-11-08"), []string{"photos", "waist", "weight"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("due 11-08 = %v, want %v", got, want)
	}
	if got, want := DueKeys(S, "2026-11-10"), []string{"other:x", "pair:bp"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("due 11-10 = %v, want %v", got, want)
	}
	off := core.Obj{}
	for k, v := range S {
		off[k] = v
	}
	off["checkinReminder"] = core.Obj{"on": false, "time": "07:30", "items": core.Obj{}}
	if got := DueKeys(off, "2026-11-08"); len(got) != 0 {
		t.Fatalf("switched off still due: %v", got)
	}

	if got := DueKind([]string{"photos"}); got != "photos" {
		t.Fatalf("dueKind photos = %q", got)
	}
	if got := DueKind([]string{"waist"}); got != "measure" {
		t.Fatalf("dueKind measure = %q", got)
	}
	if got := DueKind([]string{"waist", "photos"}); got != "both" {
		t.Fatalf("dueKind both = %q", got)
	}
	if got := DueKind([]string{}); got != "" {
		t.Fatalf("dueKind none = %q", got)
	}
}

func TestReminderOfDefaults(t *testing.T) {
	got := ReminderOf(core.Obj{"checkinReminder": core.Obj{
		"on": true, "time": "25:00",
		"items": core.Obj{"waist": core.Obj{"every": float64(0)}, "hips": core.Obj{"every": float64(500)}},
	}})
	want := core.Obj{"on": true, "time": "07:30", "items": core.Obj{
		"hips": core.Obj{"every": float64(90)},
	}}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("reminderOf = %#v, want %#v", got, want)
	}
}

func TestCheckinPushSpeaksProfileLanguage(t *testing.T) {
	if got := core.Str(CheckinPush("en", "photos"), "tag"); got != "checkin" {
		t.Fatalf("tag %q", got)
	}
	if body := core.Str(CheckinPush("xx", "both"), "body"); body == "" {
		t.Fatal("an unknown language should fall back to English")
	}
	de := CheckinPush("de-CH", "measure")
	if strings.Contains(core.Str(de, "body")+core.Str(de, "title"), "ß") {
		t.Fatalf("de-CH keeps ß: %v", de)
	}
	if got := core.Str(CheckinPush("en", ""), "body"); got != copyByLang["en"]["measure"] {
		t.Fatal("no kind should read measure")
	}
}

func TestCopyMatchesAPI(t *testing.T) {
	node, err := exec.LookPath("node")
	if err != nil {
		t.Skip("node not installed")
	}
	if out, err := exec.Command(node, "gen.mjs", "--check").CombinedOutput(); err != nil {
		t.Fatalf("copy.json is out of date (go generate ./checkin): %v\n%s", err, out)
	}
}
