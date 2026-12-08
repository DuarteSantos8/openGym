// The pending slot: one proposal per profile, waiting for a decision. Ported from
// api/coach/core/pending.js and its use in jobs.js.
package coachkit

import "testing"

func TestTheWaitingProposal(t *testing.T) {
	live := obj(t, `{"kind":"create","expiresAt":2000,"name":"plan"}`)
	if got := WaitingProposal(live, 1000); got == nil || got["name"] != "plan" {
		t.Fatal("a live proposal is the waiting one")
	}
	if got := WaitingProposal(obj(t, `{"kind":"create","expiresAt":2000}`), 2000); got == nil {
		t.Fatal("expiring exactly now is still waiting")
	}
	if got := WaitingProposal(obj(t, `{"kind":"create","expiresAt":2000}`), 2001); got != nil {
		t.Fatalf("an expired proposal is not, got %v", got)
	}
	if got := WaitingProposal(obj(t, `{"kind":"create"}`), 1e15); got == nil {
		t.Fatal("no expiry never runs out")
	}
	if got := WaitingProposal(nil, 1); got != nil {
		t.Fatalf("nothing pending, got %v", got)
	}
}

func TestAnAnswerRidesTheProposalAlongAndGivesItBack(t *testing.T) {
	// A question about the suggestion on screen: the proposal rides along on the answer (prev) and
	// comes back once it is read. Never an older answer, never one that has run out.
	answer := obj(t, `{"kind":"ask","expiresAt":3000,"prev":{"kind":"create","expiresAt":5000,"name":"the plan"}}`)
	got := WaitingProposal(answer, 4000)
	if got == nil || got["name"] != "the plan" {
		t.Fatalf("the proposal behind the answer, got %v", got)
	}
	adapt := obj(t, `{"kind":"adapt","prev":{"kind":"ask","prev":{"kind":"create","expiresAt":5000,"name":"older"}}}`)
	got = WaitingProposal(adapt, 4000)
	if got == nil || got["name"] != "older" {
		t.Fatalf("adapt digs through ask, got %v", got)
	}
	if got := WaitingProposal(answer, 6000); got != nil {
		t.Fatalf("the proposal ran out meanwhile, got %v", got)
	}
}
