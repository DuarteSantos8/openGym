/*
	Scheduled reviews (Epic E).

A separate tick from the workout reminder's, because the two want different things: the reminder has
to land on the minute someone chose, this only has to happen on the right evening. Sixty seconds is
plenty, and it keeps a loop that reads every user's state file off the ten-second path.

Skips are silent and logged, never pushed (FR-36/E4). Somebody whose provider is down, or who
trained nothing this week, should hear nothing at all — a notification that exists to report the
absence of news is how people turn notifications off.

Locking: the tick runs inside core.Locked, as the JS timer runs on the event loop.

Ported from api/coach/cadence.js.
*/
package coachcadence

import (
	"errors"
	"fmt"
	"log"
	"net/url"
	"strings"
	"time"

	"app/coachconfig"
	"app/coachhttp"
	"app/coachjobs"
	"app/coachkit"
	"app/core"
	"app/datasync"
	"app/platform"
)

const tickMs = 60000

// Deps is startCadence's deps object: the users to look at, their wall clock, and who has no
// consent at all (skipped before their whole state is read).
type Deps struct {
	Users   func() []string
	UserNow func(tz string) *coachkit.WallClock
	Skip    func(uid string) bool
}

// Why someone with automatic reviews on got none is otherwise invisible: every skip is silent
// (FR-36). So the tick says it in the server log, once per person each time the reason changes.
// Not "nothing new to read" or "not due yet", which is most minutes for most people.
var lastWhy = map[string]string{}

func why(uid, reason string) {
	if prev, ok := lastWhy[uid]; ok && prev == reason {
		return
	}
	lastWhy[uid] = reason
	if reason != "" {
		log.Printf("coach: automatic review for %s held back: %s", uid, reason)
	}
}

// CadenceTarget is the provider and host reviews go to, as GET /api/coach/disclosure names them:
// the app keeps the one automatic reviews were switched on for in S.coach.cadenceFor.
func CadenceTarget(cfg core.Obj) string {
	provider := core.Str(cfg, "provider")
	return provider + "|" + hostOf(coachhttp.BaseURLFor(provider, cfg))
}

// hostOf is `new URL(url).host`, or "" when there is no URL to read.
func hostOf(raw string) string {
	if raw == "" {
		return ""
	}
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" {
		return ""
	}
	return strings.ToLower(u.Host)
}

// Start arms the tick. The timer runs for the life of the process, as setInterval + unref does.
func Start(deps Deps) {
	go func() {
		t := time.NewTicker(tickMs * time.Millisecond)
		defer t.Stop()
		for range t.C {
			core.Locked(func() { tick(deps) })
		}
	}()
}

// tick is one pass over every profile.
func tick(deps Deps) {
	if !coachconfig.IsEnabled() || !coachconfig.IsConnected() {
		return
	}
	target := CadenceTarget(coachconfig.Load())
	for _, uid := range deps.Users() {
		tickOne(uid, deps, target)
	}
}

func tickOne(uid string, deps Deps, target string) {
	// A profile that never agreed to the Coach is skipped before its whole state is read.
	if deps.Skip != nil && deps.Skip(uid) {
		return
	}
	S := coachjobs.ReadState(uid)
	coach := core.Sub(S, "coach")
	cadenceRaw := coach["cadence"]
	on := core.Truthy(cadenceRaw)
	if s, ok := cadenceRaw.(string); ok && s == "off" {
		on = false
	}
	// Consent revoked means the cadence stops.
	if !core.Truthy(core.Sub(coach, "consent")["agreedAt"]) {
		if on {
			why(uid, "no Coach consent")
		}
		return
	}
	if !on {
		why(uid, "")
		return
	}
	// Settings → Modules: the AI Coach switched off pauses the reviews; its setup stays.
	if b, ok := core.Sub(S, "modules")["coach"].(bool); ok && !b {
		why(uid, "the Coach module is off")
		return
	}
	// Agreed for another provider or host (the admin changed it since, or it was switched on before
	// this was kept): paused until the app asks the member again.
	if core.Str(coach, "cadenceFor") != target {
		from := core.Str(coach, "cadenceFor")
		if from == "" {
			from = "an older version"
		}
		why(uid, fmt.Sprintf("switched on for %s, the server now uses %s: opening the Coach in the app asks again", from, target))
		return
	}
	// A job still running, or a proposal nobody has answered, is not a reason for another: a
	// second review would only replace the first unread. status also retires an expired proposal,
	// which a phone that stays closed never polls for.
	st := coachjobs.Status(uid)
	if st["job"] != nil {
		return
	}
	if st["pending"] != nil {
		why(uid, "a proposal is still waiting for an answer")
		return
	}
	// Reviewed means the model read those workouts and answered. A call that never reached it is
	// retried; a failure no retry fixes counts too (coachkit.ReviewedAtOf).
	history := core.List(coachjobs.ReadUser(uid), "history")
	reviewedAt := coachkit.ReviewedAtOf(history)
	if coachkit.RetryWaiting(history, core.NowMs()) {
		why(uid, "the last try failed, trying again in a few minutes")
		return
	}
	tz := ""
	var now *coachkit.WallClock
	if cadence, ok := cadenceRaw.(core.Obj); ok && core.Truthy(cadence["weekly"]) {
		tz = core.Str(core.Sub(S, "reminder"), "tz")
		if tz == "" {
			tz = "UTC"
		}
		now = deps.UserNow(tz)
	}
	if !coachkit.IsDue(coach, S, now, reviewedAt, tz) {
		why(uid, "")
		return
	}
	why(uid, "")
	// Caps, an in-flight job, a provider that just went down: all ordinary, all silent.
	if _, err := coachjobs.Enqueue(uid, coachjobs.Options{Kind: "review", Trigger: "scheduled"}); err != nil {
		var ce *coachjobs.CoachError
		if errors.As(err, &ce) {
			why(uid, ce.Code+": "+ce.Message)
		} else {
			log.Printf("coach cadence %s %v", uid, err)
		}
		return
	}
	log.Printf("coach: scheduled review queued for %s", uid)
}

// server.js's boot: the tick over every profile that is not disabled, on their own clock, skipping
// anyone with no Coach consent (read from the state summary, before their whole state is parsed).
func init() {
	core.OnStart(func() error {
		Start(Deps{
			Users: func() []string {
				ids := []string{}
				for _, u := range core.Users() {
					if core.Bool(u, "disabled") {
						continue
					}
					ids = append(ids, core.Str(u, "id"))
				}
				return ids
			},
			UserNow: platform.UserNow,
			Skip: func(uid string) bool {
				sum := datasync.StateSummary(uid)
				return sum == nil || !core.Truthy(sum["consent"])
			},
		})
		return nil
	})
}
