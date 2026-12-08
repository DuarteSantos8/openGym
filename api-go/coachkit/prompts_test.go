// The generated prompt texts are what both runtimes read; api/coach/prompts/*.md are what people
// edit, and prompts.js is generated from them. A drift here means a prompt change silently never
// reaches the model. Ported from api/test/prompts.test.js and the parts of prompt-split.test.js
// that do not need payload.js.
package coachkit

import (
	"os/exec"
	"strings"
	"testing"
)

func TestPromptsJSONMatchesTheJavaScriptModule(t *testing.T) {
	node, err := exec.LookPath("node")
	if err != nil {
		t.Skip("node is not installed: cannot compare with api/coach/core/prompts.js")
	}
	cmd := exec.Command(node, "gen.mjs", "--check")
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("gen.mjs --check failed (%v):\n%s", err, out)
	}
	for _, name := range []string{"adapt", "ask", "common", "create", "debrief", "refine", "repair", "review"} {
		if Prompts[name] == "" {
			t.Fatalf("prompt %q is missing", name)
		}
	}
}

func TestBuildPromptPicksTheTaskByKindAndRefine(t *testing.T) {
	payload := obj(t, `{"coach_contract":1,"plan":{"routines":[],"week":{}}}`)
	review := BuildPrompt("review", payload, nil)
	truth(t, strings.HasPrefix(review, Prompts["common"]), "the common rules come first")
	truth(t, strings.Contains(review, Prompts["review"]), "the review rules are in it")
	truth(t, !strings.Contains(review, Prompts["repair"][:40]), "no repair block unless asked")

	debrief := BuildPrompt("debrief", payload, nil)
	truth(t, strings.Contains(debrief, Prompts["debrief"]), "debrief rules")
	truth(t, !strings.Contains(debrief, Prompts["review"]) && !strings.Contains(debrief, Prompts["create"]), "only its own")

	create := BuildPrompt("create", payload, nil)
	truth(t, strings.Contains(create, Prompts["create"]) && !strings.Contains(create, Prompts["refine"]), "a create never sees the refine task")
	refine := BuildPrompt("create", obj(t, `{"coach_contract":1,"refine":{"text":"x"}}`), nil)
	// A revision answers in the plan's format, so it carries create.md's rules and Output section
	// ahead of its own (#471).
	truth(t, strings.Contains(refine, Prompts["refine"]) && strings.Contains(refine, Prompts["create"]), "both")
	truth(t, strings.Index(refine, Prompts["create"]) < strings.Index(refine, Prompts["refine"]), "create first")

	repaired := BuildPrompt("review", payload, &Repair{Previous: `{"bad": true}`, Errors: []string{"first", "second"}})
	truth(t, strings.Contains(repaired, `{"bad": true}`), "the previous answer is shown")
	truth(t, strings.Contains(repaired, "- first\n- second"), "the errors are listed")
	truth(t, !strings.Contains(repaired, "{{PREVIOUS}}") && !strings.Contains(repaired, "{{ERRORS}}"), "no placeholders left")
}

func TestTaskOf(t *testing.T) {
	eq(t, TaskOf("review", nil), "review", "review")
	eq(t, TaskOf("debrief", nil), "debrief", "debrief")
	eq(t, TaskOf("ask", nil), "ask", "ask")
	eq(t, TaskOf("adapt", nil), "adapt", "adapt")
	eq(t, TaskOf("create", obj(t, `{"refine":"x"}`)), "refine", "refine by payload")
	eq(t, TaskOf("create", obj(t, `{}`)), "create", "create")
}

// The rules half is what a llama.cpp/Ollama server caches as its KV prefix, so it must be
// byte-identical across jobs of the same task and carry nothing dynamic.
func TestTheRulesHalfIsTheSameForEveryJobOfATask(t *testing.T) {
	a := BuildPromptParts("review", obj(t, `{"plan":{"routines":[],"week":{}},"window":{"workouts":[]}}`), nil)
	b := BuildPromptParts("review", obj(t, `{"plan":{"routines":[{"id":"r1"}],"week":{"1":"r1"}},"window":{"workouts":[{"d":"2026-08-20"}]}}`), nil)
	eq(t, a.System, b.System, "same system")
	truth(t, a.User != b.User, "different payload")
	truth(t, strings.Contains(a.User, "## Payload"), "the payload half")
	truth(t, !strings.Contains(a.System, "Payload"), "nothing dynamic ahead of the payload")
}

func TestARepairRoundChangesOnlyTheUserHalf(t *testing.T) {
	p := obj(t, `{"plan":{"routines":[],"week":{}}}`)
	clean := BuildPromptParts("review", p, nil)
	repaired := BuildPromptParts("review", p, &Repair{Previous: `{"x":1}`, Errors: []string{"bad id"}})
	eq(t, clean.System, repaired.System, "same rules")
	truth(t, strings.Contains(repaired.User, "bad id"), "the error is in the user half")
}

func TestBuildPromptIsExactlyTheTwoPartsJoined(t *testing.T) {
	p := obj(t, `{"plan":{"routines":[],"week":{}}}`)
	parts := BuildPromptParts("review", p, nil)
	eq(t, BuildPrompt("review", p, nil), parts.System+"\n\n---\n\n"+parts.User, "joined")
}

func TestTheLongPreviousAnswerIsCapped(t *testing.T) {
	long := strings.Repeat("x", 5000)
	parts := BuildPromptParts("review", obj(t, `{}`), &Repair{Previous: long, Errors: nil})
	truth(t, strings.Contains(parts.User, strings.Repeat("x", 4000)), "the first 4000 characters")
	truth(t, !strings.Contains(parts.User, strings.Repeat("x", 4001)), "no more")
}
