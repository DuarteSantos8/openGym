// Package coachkit ports the shared, runtime-neutral half of the Coach in api/coach/core/: the
// prompt assembly and its texts, the answer schemas, failure classification, the pending slot,
// the plan fingerprint, the scheduled-review clock, the week streak, local model discovery and
// the OpenRouter sign-in. The phone apps import the same JS modules, so this is the copy that
// has to answer identically to them.
package coachkit

import (
	_ "embed"
	"encoding/json"
	"strings"
)

//go:generate node gen.mjs

//go:embed prompts.json
var promptsJSON []byte

// Prompts is core/prompts.js PROMPTS: the task prompt texts, generated from the .md files. Do not
// mutate it: both runtimes read it, byte for byte. go generate regenerates prompts.json from the
// JS module so the two cannot drift.
var Prompts = mustPrompts()

func mustPrompts() map[string]string {
	var m map[string]string
	if err := json.Unmarshal(promptsJSON, &m); err != nil {
		panic("coachkit: prompts.json: " + err.Error())
	}
	return m
}

// SystemPrompt is the one system prompt every provider gets, so no adapter tells the model
// something different about what it is.
var SystemPrompt = strings.Join([]string{
	"You are the openGym Coach.",
	"Answer only the supplied task and return exactly the requested JSON.",
	"You have no tools, filesystem access, external services, or persistent memory.",
}, " ")
