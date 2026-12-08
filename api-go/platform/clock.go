// userNow: "now" in a profile's own IANA zone, and the hh:mm arithmetic reminders are judged
// by (server.js 437-470).

package platform

import (
	"math"
	"regexp"
	"strconv"
	"time"
	_ "time/tzdata" // LoadLocation without a zoneinfo database: the images may carry none

	"app/coachkit"
	"app/core"
)

// UserNow is the profile's wall clock, or nil for an unknown/invalid zone (skip this user rather
// than guess). The weekday is derived from the zone's own date, not the server's: a
// Sunday-evening review has to be Sunday where the user is.
func UserNow(tz string) *coachkit.WallClock {
	if tz == "" {
		return nil // Intl.DateTimeFormat throws on an empty zone, and so this does
	}
	loc, err := time.LoadLocation(tz)
	if err != nil {
		return nil
	}
	at := time.Now().In(loc)
	return &coachkit.WallClock{Date: at.Format("2006-01-02"), Hhmm: at.Format("15:04"), Weekday: int(at.Weekday())}
}

// ReminderWindowMin is how late a due reminder is still sent: 15 minutes after its time, once per
// local date.
const ReminderWindowMin = 15

// ReminderTickMs is how often the reminder tick looks: 10 s keeps a reminder within about 9 s of
// its minute; the tests shorten it.
func ReminderTickMs() float64 {
	if n := core.EnvNum("REMINDER_TICK_MS", 10000); n >= 50 {
		return n
	}
	return 50
}

var hhmmRe = regexp.MustCompile(`^(\d{2}):(\d{2})$`)

// HHMMToMin is "HH:MM" as minutes since midnight, or NaN when it does not parse.
func HHMMToMin(v string) float64 {
	m := hhmmRe.FindStringSubmatch(v)
	if m == nil {
		return math.NaN()
	}
	h, _ := strconv.Atoi(m[1])
	min, _ := strconv.Atoi(m[2])
	return float64(h*60 + min)
}

// MinutesLate is how many minutes past its time a reminder is now, on the user's clock: negative
// before it, NaN when either side does not parse. Same-day only: a 23:55 reminder is not owed at
// 00:05 the next day.
func MinutesLate(reminderTime string, now *coachkit.WallClock) float64 {
	if now == nil {
		return math.NaN()
	}
	return HHMMToMin(now.Hhmm) - HHMMToMin(reminderTime)
}
