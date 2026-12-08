package coachpayload

import (
	"strings"
	"testing"

	"app/core"
)

// A review follow-up keeps the suggested replacement after a long training summary: 240 characters
// lost what "swap it for what you suggested" referred to. The prompt half of this lives in
// coachkit; the payload half is pinned here.

func TestAReviewFollowupKeepsTheSuggestedReplacement(t *testing.T) {
	recommendation := "For the exercise you want to replace, consider cable curls instead."
	reading := strings.Repeat("Your logged sessions show steady progress. ", 8) + recommendation
	if strings.Index(reading, recommendation) <= 240 {
		t.Fatal("the old cut lost the recommendation")
	}
	note := "Replace it with what you suggested."
	S := sampleState(nil)
	S["coach"] = core.Obj{"chat": core.Arr{
		core.Obj{"role": "coach", "kind": "nochange", "text": reading},
		core.Obj{"role": "user", "kind": "text", "text": note},
	}}
	p := buildOK(t, S, Options{Kind: "review", Note: note})
	eq(t, p["userNote"], note)
	eq(t, p["conversation"], core.Arr{core.Obj{"who": "coach", "text": reading}})
	// A prompt built from the payload carries the alternative the user refers to.
	parts, err := core.Marshal(p["conversation"])
	if err != nil || !strings.Contains(string(parts), recommendation) {
		t.Fatal("the model must receive the alternative the user refers to")
	}
}

func TestLongConversationsRemainBoundedAndExcludeProposalAndErrors(t *testing.T) {
	S := sampleState(nil)
	chat := core.Arr{}
	for i := 0; i < 20; i++ {
		role, kind := "user", "text"
		if i%2 == 1 {
			role, kind = "coach", "nochange"
		}
		chat = append(chat, core.Obj{
			"role": role, "kind": kind,
			"text":         itoa(i) + ":" + strings.Repeat("x", ConversationChars+500),
			"privateField": "not coaching context",
		})
	}
	chat = append(chat,
		core.Obj{"role": "coach", "kind": "proposal", "text": "proposal details"},
		core.Obj{"role": "coach", "kind": "error", "text": "provider error details"},
	)
	S["coach"] = core.Obj{"chat": chat}
	p := buildOK(t, S, Options{Kind: "review", Note: "Review my training."})
	conv := core.List(p, "conversation")
	eq(t, len(conv), ConversationLines)
	if !strings.HasPrefix(core.Str(obj(conv[0]), "text"), "14:") {
		t.Fatalf("first line %q", core.Str(obj(conv[0]), "text"))
	}
	for _, line := range conv {
		l := obj(line)
		eq(t, len(core.Str(l, "text")), ConversationChars)
		if len(l) != 2 {
			t.Fatalf("keys %#v", l)
		}
		if _, ok := l["who"]; !ok {
			t.Fatal("no who")
		}
		if _, ok := l["text"]; !ok {
			t.Fatal("no text")
		}
	}
	b, _ := core.Marshal(conv)
	if strings.Contains(string(b), "details") {
		t.Fatal("proposals and errors are noise")
	}
}
