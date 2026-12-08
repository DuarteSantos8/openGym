package coachpayload

import (
	"testing"
	"time"

	"app/core"
)

// The review window starts at the last review (stored as epoch ms by lib/coach.js), but always
// keeps enough sessions to judge a trend. Before, the ms timestamp was sliced into "1761…" and
// never matched a date, so every review read the whole 12 weeks.

func dayAgoN(n int) string {
	return time.Now().UTC().AddDate(0, 0, -n).Format("2006-01-02")
}

func windowState() core.Obj {
	workouts := core.Arr{}
	for i := 0; i < 40; i++ {
		workouts = append(workouts, core.Obj{"d": dayAgoN(80 - i*2)})
	}
	return core.Obj{"workouts": workouts}
}

func TestSinceDayReadsEpochMsDigitStringsAndISOStrings(t *testing.T) {
	tt := time.Date(2026, 10, 20, 12, 0, 0, 0, time.UTC).UnixMilli()
	eq(t, SinceDay(float64(tt)), "2026-10-20")
	eq(t, SinceDay(itoa(int(tt))), "2026-10-20")
	eq(t, SinceDay("2026-10-20T08:00:00Z"), "2026-10-20")
	eq(t, SinceDay(nil), nil)
	eq(t, SinceDay("nonsense"), nil)
}

func TestAReviewLongAfterTheLastOneReadsFromItOn(t *testing.T) {
	w := ReviewWindow(windowState(), float64(time.Now().UnixMilli()-40*864e5))
	if len(w) < MinReviewSessions {
		t.Fatalf("only %d sessions", len(w))
	}
	for _, x := range w {
		if d := core.Str(obj(x), "d"); d < dayAgoN(40) {
			t.Fatalf("a session before the last review: %s", d)
		}
	}
}

func TestAReviewRightAfterTheLastOneStillGetsEnoughSessions(t *testing.T) {
	w := ReviewWindow(windowState(), float64(time.Now().UnixMilli()-864e5))
	eq(t, len(w), MinReviewSessions)
}

func TestNoLastReviewTheWholeWindowAsBefore(t *testing.T) {
	eq(t, len(ReviewWindow(windowState(), nil)), 40)
}
