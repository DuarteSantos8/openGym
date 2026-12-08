// The pending slot: one proposal per profile, waiting for a decision. Shared by the server's job
// queue, the phone's own Coach and the demo, so all three hand back the same thing. Kept apart
// from validate.js so the demo can use it without loading the exercise library.
package coachkit

import "app/core"

// WaitingProposal is the proposal still waiting for a decision, or nil.
//
// An answer to a question holds the pending slot only for as long as it takes to read it. A
// question is often about the suggestion on screen ("why one set less?"), so the proposal still
// waiting for a decision rides along on the answer (prev) and comes back once it is read. Never
// an older answer, and never one that has run out meanwhile.
func WaitingProposal(p core.Obj, now float64) core.Obj {
	if p == nil {
		return nil
	}
	// Changes for a workout in progress (adapt) belong to that workout, not to the next question.
	switch core.Str(p, "kind") {
	case "ask", "adapt":
		return WaitingProposal(core.Sub(p, "prev"), now)
	}
	if at := core.Num(p, "expiresAt"); at != 0 && at < now {
		return nil
	}
	return p
}
