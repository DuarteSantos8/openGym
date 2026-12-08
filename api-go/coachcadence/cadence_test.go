/*
The cadence tick end to end, against the real queue and the fixture provider: a profile set up
the way the app sets it gets its review queued, and one held back says why in the server log
(Discord, "Scheduled coach review doesn't trigger": every skip was silent, so nobody could tell
which rule held it back).

Ported from api/test/cadence-tick.test.js.
*/
package coachcadence

import (
	"strings"
	"testing"

	"app/coachconfig"
	"app/coachjobs"
	"app/core"
)

func TestAProfileSetUpAsTheAppDoesItGetsItsScheduledReview(t *testing.T) {
	dir := tempData(t)
	resetWhy()
	S := sampleState()
	coachOf(S)["cadence"] = core.Obj{"everyWorkouts": 1.0}
	coachOf(S)["cadenceFor"] = CadenceTarget(coachconfig.Load())
	writeState(t, dir, "u-due", S)

	logs := tickOnce(t, "u-due")
	if !strings.Contains(logs, "scheduled review queued for u-due") {
		t.Fatalf("the tick did not queue the review; logs:\n%s", logs)
	}
	var job any
	withMu(func() { job = coachjobs.Status("u-due")["job"] })
	if job == nil {
		t.Fatal("no job is running")
	}
}

func TestSwitchedOnForAnotherProviderIsHeldBackAndSaysWhyOnce(t *testing.T) {
	dir := tempData(t)
	resetWhy()
	S := sampleState()
	coachOf(S)["cadence"] = core.Obj{"everyWorkouts": 1.0}
	coachOf(S)["cadenceFor"] = "openai|api.openai.com"
	writeState(t, dir, "u-moved", S)

	first := tickOnce(t, "u-moved")
	if !strings.Contains(first, "u-moved held back") || !strings.Contains(first, "opening the Coach") {
		t.Fatalf("the reason was not logged; logs:\n%s", first)
	}
	var job any
	withMu(func() { job = coachjobs.Status("u-moved")["job"] })
	if job != nil {
		t.Fatal("a review was queued for another provider's yes")
	}
	again := tickOnce(t, "u-moved")
	if strings.Contains(again, "held back") {
		t.Fatalf("the same reason is logged every minute; logs:\n%s", again)
	}
}

func TestSwitchedOnBeforeCadenceForWasKeptIsHeldBack(t *testing.T) {
	dir := tempData(t)
	resetWhy()
	S := sampleState()
	coachOf(S)["cadence"] = core.Obj{"everyWorkouts": 1.0}
	writeState(t, dir, "u-old", S)

	logs := tickOnce(t, "u-old")
	if !strings.Contains(logs, "u-old held back") || !strings.Contains(logs, "an older version") {
		t.Fatalf("the reason was not logged; logs:\n%s", logs)
	}
}

func TestAutomaticReviewsOffLogsNothing(t *testing.T) {
	dir := tempData(t)
	resetWhy()
	writeState(t, dir, "u-off", sampleState())

	logs := tickOnce(t, "u-off")
	if strings.Contains(logs, "u-off") {
		t.Fatalf("a profile with automatic reviews off was logged; logs:\n%s", logs)
	}
}
