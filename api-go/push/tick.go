package push

import (
	"fmt"
	"log"
	"time"

	"app/checkin"
	"app/coachkit"
	"app/core"
	"app/datasync"
	"app/nudge"
	"app/platform"
	"app/pushmessages"
	"app/queue"
	"app/wrapped"
)

// nudgeTick is the missed-workout nudge (nudge.js): owed from 20:00 - or 2 h after the reminder -
// until 21:30 on the user's clock, once per local date (`user.lastNudge`), never while a workout is
// on screen, and nudgeFor decides the day and the back-off.
func nudgeTick(user, S core.Obj, now *coachkit.WallClock) error {
	id := core.Str(user, "id")
	rem := core.Sub(S, "reminder")
	if !core.Bool(rem, "nudge") || core.Str(user, "lastNudge") == now.Date {
		return nil
	}
	if !nudge.NudgeWindowOpen(core.Str(rem, "time"), now.Hhmm) {
		return nil
	}
	if platform.LivePresence(id) != nil {
		return nil // a session is under way, today's workout in the making
	}
	rid := nudge.NudgeFor(S, now.Date)
	if rid == "" {
		return nil
	}
	log.Printf("nudge firing %s %s", id, rid)
	user["lastNudge"] = now.Date
	if err := core.SaveDB(); err != nil {
		return err
	}
	sendPush(id, pushmessages.NudgePush(core.Str(S, "lang"), nudge.ToneOf(rem), routineOf(S, rid), now.Date), "")
	return nil
}

// checkinTick is the check-in reminder (checkin-reminder.js): one push on a day where a
// measurement, a weigh-in or a progress photo is due, at its own time on the user's clock, with the
// same catch-up window and once-per-date rule as the workout reminder (`user.lastCheckin`). Its own
// switch: it goes out with the workout reminder off too.
func checkinTick(user, sum core.Obj) error {
	id := core.Str(user, "id")
	chk := core.Sub(sum, "chk")
	now := platform.UserNow(zoneOf(chk["tz"]))
	if now == nil || core.Str(user, "lastCheckin") == now.Date || core.Str(sum, "chkSettled") == now.Date {
		return nil
	}
	late := platform.MinutesLate(core.Str(chk, "time"), now)
	if !(late >= 0 && late <= platform.ReminderWindowMin) {
		return nil
	}
	S := core.ReadStateCached(id)
	kind := checkin.DueKind(checkin.DueKeys(S, now.Date))
	if kind == "" {
		sum["chkSettled"] = now.Date
		return nil
	}
	log.Printf("checkin reminder firing %s %s", id, kind)
	user["lastCheckin"] = now.Date
	if err := core.SaveDB(); err != nil {
		return err
	}
	sendPush(id, checkin.CheckinPush(core.Str(S, "lang"), kind), "")
	return nil
}

// wrappedTick is "Your year in openGym" (wrapped.js): once per user and year, on Dec 1 from 18:00
// server time. The year it went out for is written to db.json before the send, so a crash after it,
// a restart or the next tick cannot send it twice. Read from the summary only: no state is parsed.
func wrappedTick(user, sum core.Obj, year int) error {
	ws := core.Sub(sum, "wrapped")
	if !wrapped.WrappedPushOwed(user, ws, year) {
		return nil
	}
	id := core.Str(user, "id")
	log.Printf("wrapped push firing %s %d", id, year)
	user["wrappedPush"] = float64(year)
	if err := core.SaveDB(); err != nil {
		return err
	}
	sendPush(id, wrapped.WrappedPush(core.Str(ws, "lang"), year), "")
	return nil
}

// tick is one pass of the reminder loop (the body of server.js's setInterval). Server time, read
// through core.NowMs() so a test's clock moves it too.
func tick(nowMs float64) {
	year := wrapped.WrappedPushYear(time.UnixMilli(int64(nowMs)))
	subs := core.Records(core.Table("subs"))
	hasSub := map[string]bool{}
	for _, s := range subs {
		hasSub[core.Str(s, "userId")] = true
	}
	for _, user := range core.Users() {
		id := core.Str(user, "id")
		if core.Truthy(user["disabled"]) {
			continue // locked out everywhere, reminders included
		}
		if !hasSub[id] {
			continue
		}
		// One user's state file is one user's problem: a shape this tick cannot read is logged and
		// skipped, not allowed to take the process and everyone else's reminders down with it.
		func() {
			defer func() {
				if p := recover(); p != nil {
					log.Printf("reminder tick %s %v", id, p)
				}
			}()
			if err := tickUser(user, year); err != nil {
				log.Printf("reminder tick %s %v", id, err)
			}
		}()
	}
}

func tickUser(user core.Obj, year int) error {
	id := core.Str(user, "id")
	sum := datasync.StateSummary(id)
	if year > 0 && sum != nil {
		if err := wrappedTick(user, sum, year); err != nil {
			return err
		}
	}
	if sum != nil && core.Bool(core.Sub(sum, "chk"), "on") {
		if err := checkinTick(user, sum); err != nil {
			return err
		}
	}
	rem := core.Sub(sum, "rem")
	if !core.Bool(rem, "on") {
		return nil
	}
	now := platform.UserNow(zoneOf(rem["tz"]))
	if now == nil {
		return nil // unknown/invalid zone: skip this user rather than guess
	}
	late := platform.MinutesLate(core.Str(rem, "time"), now)
	inWindow := late >= 0 && late <= platform.ReminderWindowMin
	reminderOpen := inWindow && core.Str(user, "lastReminder") != now.Date && core.Str(sum, "settled") != now.Date
	nudgeOpen := core.Bool(rem, "nudge") && core.Str(user, "lastNudge") != now.Date &&
		nudge.NudgeWindowOpen(core.Str(rem, "time"), now.Hhmm)
	if !reminderOpen && !nudgeOpen {
		return nil
	}
	S := core.ReadStateCached(id)
	if !core.Bool(core.Sub(S, "reminder"), "on") {
		return nil
	}
	if nudgeOpen {
		if err := nudgeTick(user, S, now); err != nil {
			return err
		}
	}
	if !reminderOpen {
		return nil
	}
	if err := listShape(S, "workouts"); err != nil {
		return err
	}
	for _, w := range core.Records(S["workouts"]) {
		if core.Str(w, "d") == now.Date {
			sum["settled"] = now.Date
			return nil
		}
	}
	if nudge.ExcusedOn(S, now.Date) {
		sum["settled"] = now.Date // noted as sick, away, ... (nudge.js excusedOn)
		return nil
	}
	if err := listShape(S, "routines"); err != nil {
		return err
	}
	rid := queue.EffectiveRoutineID(S, now.Date)
	if rid == "" {
		sum["settled"] = now.Date // rest day: nothing planned
		return nil
	}
	log.Printf("reminder firing %s %s", id, rid)
	user["lastReminder"] = now.Date
	if err := core.SaveDB(); err != nil {
		return err
	}
	sendPush(id, pushmessages.DayReminderPush(core.Str(S, "lang"), routineOf(S, rid)), "")
	return nil
}

// listShape is the TypeError the JS tick throws reading `workouts` or `routines` when it is not an
// array: the file is skipped for this pass, and the words are kept so the log line reads the same.
func listShape(S core.Obj, k string) error {
	if v, ok := S[k]; ok && v != nil {
		if _, isList := v.(core.Arr); !isList {
			return fmt.Errorf("TypeError: %s is not an array", k)
		}
	}
	return nil
}

// zoneOf is the JS `tz || 'UTC'` in front of userNow: a falsy zone is UTC, and a truthy one that
// is not a string is a zone Intl refuses, which UserNow answers with nil.
func zoneOf(v any) string {
	if s, ok := v.(string); ok && s != "" {
		return s
	}
	if core.Truthy(v) {
		return ""
	}
	return "UTC"
}

// routineOf is `(S.routines || []).find(r => r?.id === rid)`.
func routineOf(S core.Obj, rid string) core.Obj {
	for _, r := range core.Records(S["routines"]) {
		if core.Str(r, "id") == rid {
			return r
		}
	}
	return nil
}
