// Prompt assembly. The editable source is api/coach/prompts/*.md; Prompts above is generated
// from it so neither the Node server nor the phone reads a file.
package coachkit

import (
	"strings"

	"app/core"
)

// TaskOf is prompt.js taskOf: which prompt text a job is given.
func TaskOf(kind string, payload core.Obj) string {
	switch kind {
	case "review", "debrief", "ask", "adapt":
		return kind
	}
	if core.Truthy(payload["refine"]) {
		return "refine"
	}
	return "create"
}

// Repair is the one repair round: the previous answer and what the validator said about it.
type Repair struct {
	Previous string
	Errors   []string
}

// PromptParts is the prompt in two parts: System is the rules, byte-identical for every job of
// the same task and free of anything user- or day-specific, so a local llama.cpp/Ollama server
// can reuse its KV prefix cache across jobs. User is the payload (and, on a repair, the previous
// answer with its errors).
type PromptParts struct {
	System string
	User   string
	Task   string
}

// BuildPromptParts builds both halves. repair may be nil.
func BuildPromptParts(kind string, payload core.Obj, repair *Repair) PromptParts {
	task := TaskOf(kind, payload)
	// A revision answers in the plan's own format, and refine.md only says "the same schema as
	// before", so create.md's rules and Output section go in front of it (#471).
	rules := Prompts[task]
	if task == "refine" {
		rules = Prompts["create"] + "\n\n---\n\n" + Prompts["refine"]
	}
	system := Prompts["common"] + "\n\n---\n\n" + rules
	// Compact JSON, not pretty-printed: the indentation was ~30% of the payload's tokens.
	body, err := core.Marshal(payload)
	if err != nil {
		body = nil
	}
	user := "## Payload\n\n```json\n" + string(body) + "\n```\n"
	if repair != nil {
		block := strings.ReplaceAll(Prompts["repair"], "{{PREVIOUS}}", sliceRunes(repair.Previous, 4000))
		lines := make([]string, len(repair.Errors))
		for i, e := range repair.Errors {
			lines[i] = "- " + e
		}
		block = strings.ReplaceAll(block, "{{ERRORS}}", strings.Join(lines, "\n"))
		user += "\n\n---\n\n" + block
	}
	return PromptParts{System: system, User: user, Task: task}
}

// BuildPrompt is the two parts as one string, for the runtime-backed (CLI) adapters.
func BuildPrompt(kind string, payload core.Obj, repair *Repair) string {
	p := BuildPromptParts(kind, payload, repair)
	return p.System + "\n\n---\n\n" + p.User
}

// sliceRunes is String(s).slice(0, n) for the text prompts carry: n characters, never half a
// UTF-8 sequence.
func sliceRunes(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n])
}
