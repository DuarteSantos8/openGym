package coachpayload

import (
	"testing"

	"app/core"
)

// The transport half of the seam, pinned on its own. "There was no JSON in what the provider
// said" and "there was, and the validator refused it" both feed the same single repair round, but
// only the second can name what was wrong.

func TestJSONIsRecoveredFromWhateverTheModelWrappedItIn(t *testing.T) {
	eq(t, ExtractJSON(`{"a":1}`).Value, core.Obj{"a": 1.0})
	eq(t, ExtractJSON("```json\n{\"a\":1}\n```").Value, core.Obj{"a": 1.0})
	eq(t, ExtractJSON("Here you go:\n```\n{\"a\":1}\n```\nHope that helps!").Value, core.Obj{"a": 1.0})
	eq(t, ExtractJSON("Sure. {\"a\":1} — let me know.").Value, core.Obj{"a": 1.0})
}

func TestAReasoningModelsThinkBlockIsNotPartOfTheAnswer(t *testing.T) {
	eq(t, ExtractJSON("<think>weigh {\"a\": 0} against the other</think>\n{\"a\":1}").Value, core.Obj{"a": 1.0})
	eq(t, ExtractJSON("<THINK>two\nlines</THINK>{\"a\":1}").Value, core.Obj{"a": 1.0})
	// Some servers strip the opening tag and leave only the closing one.
	eq(t, ExtractJSON("reasoning with {braces}</think>{\"a\":1}").Value, core.Obj{"a": 1.0})
	if ExtractJSON("<think>only thinking, no answer</think>").Error == "" {
		t.Fatal("want an error")
	}
}

func TestAnAnswerWithNoJSONInItFailsRatherThanBeingGuessedAt(t *testing.T) {
	for _, s := range []string{"I cannot help with that.", "", `{"a": `} {
		if ExtractJSON(s).Error == "" {
			t.Fatalf("%q: want an error", s)
		}
	}
}

func TestAnAnswerMayOmitTheContractVersionButNotClaimADifferentOne(t *testing.T) {
	eq(t, ContractOK(core.Obj{"ok": true}), true)
	eq(t, ContractOK(core.Obj{"coach_contract": 1.0}), true)
	eq(t, ContractOK(core.Obj{"coach_contract": 0.0}), false)
	eq(t, ContractOK(core.Obj{"coach_contract": 2.0}), false)
	eq(t, ContractOK(core.Obj{"coach_contract": nil}), false)
}
