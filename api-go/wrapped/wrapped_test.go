package wrapped

import (
	"fmt"
	"os/exec"
	"reflect"
	"strings"
	"testing"
	"time"

	"app/core"
)

func TestWrappedPushYear(t *testing.T) {
	if WrappedHour != 18 {
		t.Fatalf("hour %d", WrappedHour)
	}
	at := func(mo, d, h, min int) int {
		return WrappedPushYear(time.Date(2026, time.Month(mo), d, h, min, 0, 0, time.Local))
	}
	if got := at(12, 1, 17, 59); got != 0 {
		t.Fatalf("17:59 = %d", got)
	}
	if got := at(12, 1, 18, 0); got != 2026 {
		t.Fatalf("18:00 = %d", got)
	}
	if got := at(12, 1, 23, 59); got != 2026 {
		t.Fatalf("23:59 = %d", got)
	}
	if got := at(12, 2, 18, 0); got != 0 {
		t.Fatalf("Dec 2 = %d", got)
	}
	if got := at(11, 30, 20, 0); got != 0 {
		t.Fatalf("Nov 30 = %d", got)
	}
	if got := WrappedPushYear(time.Time{}); got != 0 {
		t.Fatalf("zero time = %d", got)
	}
}

func TestWrappedSummaryIsSmall(t *testing.T) {
	workouts := core.Arr{}
	for i := 0; i < 5000; i++ {
		workouts = append(workouts, core.Obj{"d": fmt.Sprintf("%d-06-01", 2000+i%30)})
	}
	workouts = append(workouts,
		core.Obj{"d": strings.Repeat("x", 100000)},
		nil,
		core.Obj{"d": float64(7)},
	)
	opened := core.Arr{}
	for i := 0; i < 10000; i++ {
		opened = append(opened, float64(1))
	}
	sum := WrappedSummary(core.Obj{
		"workouts": workouts,
		"wrapped":  core.Obj{"phone": float64(2026), "opened": opened},
		"lang":     strings.Repeat("x", 500),
	})
	want := core.Obj{"notify": true, "phone": float64(2026), "lang": "en",
		"years": core.Arr{float64(2029), float64(2028), float64(2027)}}
	if !reflect.DeepEqual(sum, want) {
		t.Fatalf("summary = %#v, want %#v", sum, want)
	}
	if b, _ := core.Marshal(sum); len(b) >= 100 {
		t.Fatalf("summary is %d bytes: %s", len(b), b)
	}
	if got, want := WrappedSummary(nil), (core.Obj{"notify": true, "phone": nil, "lang": "en", "years": core.Arr{}}); !reflect.DeepEqual(got, want) {
		t.Fatalf("empty summary = %#v, want %#v", got, want)
	}
	// Settings → Modules: Motivation off is the push off too; on or unset keeps it.
	if core.Bool(WrappedSummary(core.Obj{"modules": core.Obj{"motivation": false}}), "notify") {
		t.Fatal("motivation off should stop the push")
	}
	if !core.Bool(WrappedSummary(core.Obj{"modules": core.Obj{"motivation": true}}), "notify") {
		t.Fatal("motivation on should keep the push")
	}
	if core.Bool(WrappedSummary(core.Obj{"wrappedNotify": false}), "notify") {
		t.Fatal("wrappedNotify off should stop the push")
	}
	if p := WrappedSummary(core.Obj{"wrapped": core.Obj{"phone": "2026"}})["phone"]; p != nil {
		t.Fatalf("a string phone should read null, got %#v", p)
	}
	if got := core.Str(WrappedSummary(core.Obj{"lang": "pt-BR"}), "lang"); got != "pt-BR" {
		t.Fatalf("lang %q", got)
	}
}

func TestWrappedPushOwed(t *testing.T) {
	baseSum := func() core.Obj {
		return core.Obj{"notify": true, "phone": nil, "lang": "en",
			"years": core.Arr{float64(2026), float64(2025)}}
	}
	sum := func(over core.Obj) core.Obj {
		s := baseSum()
		for k, v := range over {
			s[k] = v
		}
		return s
	}
	user := func(over core.Obj) core.Obj {
		u := core.Obj{"id": "u"}
		for k, v := range over {
			u[k] = v
		}
		return u
	}
	cases := []struct {
		user core.Obj
		sum  core.Obj
		year int
		want bool
		why  string
	}{
		{user(core.Obj{}), sum(core.Obj{}), 2026, true, "owed"},
		{user(core.Obj{"wrappedPush": float64(2026)}), sum(core.Obj{}), 2026, false, "already sent this year"},
		{user(core.Obj{"wrappedPush": float64(2025)}), sum(core.Obj{}), 2026, true, "last year does not count"},
		{user(core.Obj{}), sum(core.Obj{"notify": false}), 2026, false, "switched off"},
		{user(core.Obj{}), sum(core.Obj{"phone": float64(2026)}), 2026, false, "a phone sends its own"},
		{user(core.Obj{}), sum(core.Obj{"phone": float64(2025)}), 2026, true, "an older phone year"},
		{user(core.Obj{}), sum(core.Obj{"years": core.Arr{float64(2025)}}), 2026, false, "nothing logged this year"},
		{user(core.Obj{"disabled": true}), sum(core.Obj{}), 2026, false, "disabled"},
		{user(core.Obj{}), nil, 2026, false, "no summary"},
		{user(core.Obj{}), sum(core.Obj{}), 0, false, "no year"},
	}
	for _, c := range cases {
		if got := WrappedPushOwed(c.user, c.sum, c.year); got != c.want {
			t.Errorf("%s: got %v, want %v", c.why, got, c.want)
		}
	}
}

func TestWrappedPush(t *testing.T) {
	en := WrappedPush("en", 2026)
	want := core.Obj{
		"title": "Your 2026 in openGym is ready 🎉",
		"body":  "Workouts, records and one very honest personality test. Tap to see your year.",
		"tag":   "wrapped",
	}
	if !reflect.DeepEqual(en, want) {
		t.Fatalf("en = %#v", en)
	}
	de := WrappedPush("de", 2026)
	if !strings.Contains(core.Str(de, "title"), "2026") {
		t.Fatalf("de title %q", core.Str(de, "title"))
	}
	if core.Str(de, "title") == core.Str(en, "title") {
		t.Fatal("de should be translated")
	}
	if strings.Contains(core.Str(WrappedPush("de-CH", 2026), "title"), "ß") {
		t.Fatal("de-CH keeps ß")
	}
	if got, want := WrappedPush("xx-nope", 2026), en; !reflect.DeepEqual(got, want) {
		t.Fatal("an unknown language should read English")
	}
	if b, _ := core.Marshal(WrappedPush("ar", 2026)); len(b) >= 600 {
		t.Fatalf("ar push is %d bytes", len(b))
	}
}

func TestCopyMatchesAPI(t *testing.T) {
	node, err := exec.LookPath("node")
	if err != nil {
		t.Skip("node not installed")
	}
	if out, err := exec.Command(node, "gen.mjs", "--check").CombinedOutput(); err != nil {
		t.Fatalf("copy.json is out of date (go generate ./wrapped): %v\n%s", err, out)
	}
}
