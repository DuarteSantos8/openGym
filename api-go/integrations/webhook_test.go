package integrations

import (
	"net/http"
	"reflect"
	"testing"

	"app/core"
	"app/netguard"
)

type timeoutErr struct{}

func (timeoutErr) Error() string   { return "i/o timeout" }
func (timeoutErr) Timeout() bool   { return true }
func (timeoutErr) Temporary() bool { return true }

func TestReceiverAnswersInTheOutboxsWordsAndTheURLIsShownMasked(t *testing.T) {
	h := http.Header{}
	if !core.Truthy(Judge(204, h, nil)["ok"]) {
		t.Error("204 is ok")
	}
	if !core.Truthy(Judge(500, h, nil)["retry"]) {
		t.Error("500 is retried")
	}
	if got := core.Num(Judge(429, http.Header{"Retry-After": {"120"}}, nil), "retryAfterMs"); got != 120000 {
		t.Errorf("retry-after: %v", got)
	}
	if core.Truthy(Judge(404, h, nil)["retry"]) {
		t.Error("404 is not retried")
	}
	if core.Truthy(Judge(302, h, nil)["retry"]) {
		t.Error("302 is not retried")
	}
	if !core.Truthy(Judge(410, h, nil)["gone"]) {
		t.Error("410 is gone")
	}
	if core.Truthy(Judge(0, nil, netguard.ErrBlocked)["retry"]) {
		t.Error("blocked is not retried")
	}
	if !core.Truthy(Judge(0, nil, timeoutErr{})["retry"]) {
		t.Error("a timeout is retried")
	}
	for _, c := range []struct{ in, want string }{
		{"https://ha.example.com/api/webhook/opengym-9f8e7d6c5b4a", "https://ha.example.com/api/webhook/…5b4a"},
		{"https://ntfy.sh/mytopic", "https://ntfy.sh/mytopic"},
		{"https://n8n.example.com/webhook/x?token=abc", "https://n8n.example.com/webhook/x?…"},
	} {
		if got := MaskURL(c.in); got != c.want {
			t.Errorf("mask %q: %q", c.in, got)
		}
	}
}

func TestPickEventsKeepsTheKnownOnesOnceAndRefusesAnEmptyPick(t *testing.T) {
	if got, err := PickEvents(nil); err != nil || !reflect.DeepEqual(got, []string{"workout.finished"}) {
		t.Fatalf("no pick: %v %v", got, err)
	}
	got, err := PickEvents(core.Arr{"workout.finished", "weighin.logged", "workout.finished", "nope", 5.0})
	if err != nil || !reflect.DeepEqual(got, []string{"workout.finished", "weighin.logged"}) {
		t.Fatalf("picks: %v %v", got, err)
	}
	_, err = PickEvents(core.Arr{"nope"})
	e, ok := err.(*Error)
	if !ok || e.Status != 400 || e.Code != "events" {
		t.Fatalf("an empty pick: %v", err)
	}
}
