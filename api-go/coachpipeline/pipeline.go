/*
	From a payload to a validated proposal, or a classified failure.

This is the loop the server's job runner used to own inline. It lives here so the phone — which
has no server when it brings its own API key — runs literally the same code: the same prompt, the
same transport classification, the same parser, the same validator, and the same single repair
round. Two copies of this loop would be two places for "what the model is allowed to say" to
disagree, and the validator is the security boundary of the feature.

Nothing here touches a file, a clock or an environment. The caller supplies the adapter, the
config it needs, and whatever the adapter's invoke wants passed through (jobDir, env, a fetch),
and gets back a plain value.

Locking: Run and AttemptOnce read no shared state (the payload is theirs, the validators and the
prompt builder are pure), so call them with core.Mu released — the adapter call inside is the
`await` that releases it in Node. The adapter's own closure carries jobDir, env and the client.

Ported from api/coach/core/pipeline.js.
*/
package coachpipeline

import (
	"fmt"
	"math"

	"app/coachkit"
	"app/coachpayload"
	"app/coachvalidate"
	"app/core"
)

// Adapter is the pipeline's whole view of a provider: the two fields of the JS adapter object it
// reads. Spawns decides whether the provider gets the rules/payload split — a runtime CLI has no
// message roles to split over, so it gets one flat prompt — and the caller's Invoke closes over
// the job dir, the job env and the transport.
type Adapter struct {
	Spawns bool
	Invoke func(Request) Result
}

// Request is one question to Invoke: the object the JS spreads into adapter.invoke().
// Cfg and TimeoutMs 0 and Model "" are the JS null/undefined.
type Request struct {
	Cfg       core.Obj
	Prompt    string
	System    string // the rules half, for HTTPS adapters only
	Schema    any    // the task's answer schema, for HTTPS adapters only
	Model     string
	TimeoutMs float64
}

// Result is what Invoke answers: the object both adapter families return.
type Result struct {
	Code       int
	Text       string
	Stderr     string
	TimedOut   bool
	SpawnError bool
	// Sources are the pages a web-researched answer read (an ask), if the provider cited any.
	Sources core.Arr
}

// Options is runPipeline's opts object.
type Options struct {
	Adapter   Adapter
	Cfg       core.Obj
	Kind      string
	Payload   core.Obj
	Model     string
	TimeoutMs float64
}

// Attempt is one attempt's outcome: {ok:true, nochange?, reading?, result?, kind?} or
// {ok:false, errorClass, detail?, repairable?, errors?, raw?}. Kind is "" when the answer stayed
// the kind that was asked for.
type Attempt struct {
	OK       bool
	NoChange bool
	Reading  string
	Result   core.Obj
	Kind     string

	ErrorClass string
	Detail     string
	Repairable bool
	Errors     []string
	Raw        string
}

// AttemptOnce is one attempt: prompt -> provider -> parse -> validate.
func AttemptOnce(o Options, repair *coachkit.Repair) Attempt {
	// HTTP providers get the rules/payload split (prefix caching, schema-constrained decoding);
	// the runtime-backed CLIs still get one flat prompt.
	parts := coachkit.BuildPromptParts(o.Kind, o.Payload, repair)
	split := !o.Adapter.Spawns
	req := Request{Cfg: o.Cfg, Prompt: parts.User, Model: o.Model, TimeoutMs: o.TimeoutMs}
	if split {
		req.System = parts.System
		if schema, ok := coachkit.Schemas()[parts.Task]; ok {
			req.Schema = schema
		}
	} else {
		req.Prompt = parts.System + "\n\n---\n\n" + parts.User
	}
	var r Result
	if o.Adapter.Invoke != nil {
		r = o.Adapter.Invoke(req)
	}

	if r.TimedOut {
		detail := "no answer within the job budget"
		if o.TimeoutMs != 0 {
			detail = fmt.Sprintf("no answer within %ds", int(math.Round(o.TimeoutMs/1000)))
		}
		return Attempt{ErrorClass: "timeout", Detail: detail}
	}
	if r.SpawnError {
		return Attempt{ErrorClass: "missing", Detail: coachkit.Redact(r.Stderr, 0)}
	}
	if r.Code != 0 {
		// Why this is the provider's own words and not ours: the class is only as good as the
		// status it is read from, and coachkit.ClassifyFailure sorts auth, quota, schema, outage,
		// unreachable and everything else out of the status and the message together. The detail
		// rides along to the job log and the admin card, redacted — a provider that echoes the key
		// it refused must not put it there.
		text := r.Stderr
		if text == "" {
			text = r.Text
		}
		return Attempt{
			ErrorClass: coachkit.ClassifyFailure(coachkit.FailureInput{Text: text}),
			Detail:     coachkit.Redact(text, 0),
		}
	}

	parsed := coachpayload.ExtractJSON(r.Text)
	if parsed.Error != "" {
		return Attempt{Repairable: repair == nil, Errors: []string{parsed.Error}, Raw: r.Text, ErrorClass: "unusable"}
	}
	if !coachpayload.ContractOK(parsed.Value) {
		return Attempt{
			Repairable: repair == nil,
			Errors:     []string{"coach_contract must be " + fmt.Sprint(coachpayload.Contract)},
			Raw:        r.Text, ErrorClass: "unusable",
		}
	}

	// Everything above is transport: did the provider answer, is there a JSON object in what it
	// said, does it claim the contract this build speaks. None of it has judged whether the
	// contents are safe to act on. That judgement is the validator's, and the validator — not the
	// prompt — is the security boundary. Its errors join the parse failures on the same one repair
	// round: a model that named an exercise that does not exist is told which one, and usually
	// gets it right the second time. A model that cannot be told is a failed job, not a retry
	// loop. The user's own exercises are in the library slice the model was given (flagged
	// `custom`), so they are a legitimate thing for it to name back.
	library := recordsOf(o.Payload["library"])
	customIDs := make([]string, 0, len(library))
	// The names the slice already resolved for those ids, so a proposal that names one of them
	// does not show the person null where their own exercise should be.
	customNames := map[string]string{}
	for _, e := range library {
		if !core.Truthy(e["custom"]) {
			continue
		}
		id := core.Str(e, "id")
		customIDs = append(customIDs, id)
		if n, ok := e["n"].(string); ok && n != "" {
			customNames[id] = n
		}
	}
	offered := make(map[string]bool, len(library))
	for _, e := range library {
		offered[core.Str(e, "id")] = true
	}
	// coachProfile and history are objects, but the lists inside them are not: `library`,
	// `equipment` and `workingWeights` are arrays the JS reads off the payload directly.
	coachProfile := core.Sub(o.Payload, "coachProfile")
	ctx := &coachvalidate.Ctx{
		CustomIDs:   customIDs,
		CustomNames: customNames,
		Equipment:   stringsOf(coachProfile["equipment"]),
		Offered:     offered,
		NoDumbbells: o.Payload["noDumbbells"] == true,
		Machines:    machinesOf(o.Payload["machines"]),
	}

	// A revision answered as a review-style change list is laid onto the plan it revises when every
	// change can be placed exactly, and then judged as the plan it now is.
	answer := parsed.Value
	if o.Kind == "create" && coachkit.IsChangeList(parsed.Value) {
		if onto := coachkit.ChangesOntoPlan(core.Sub(core.Sub(o.Payload, "refine"), "previous"), parsed.Value); onto != nil {
			answer = onto
		}
	}

	var checked core.Obj
	switch o.Kind {
	case "review":
		checked = coachvalidate.ValidateReview(parsed.Value, core.Sub(o.Payload, "plan"), ctx)
	case "debrief":
		checked = coachvalidate.ValidateDebrief(parsed.Value)
	case "ask":
		checked = coachvalidate.ValidateAsk(parsed.Value, o.Payload, ctx)
	case "adapt":
		checked = coachvalidate.ValidateAdapt(parsed.Value, core.Sub(o.Payload, "today"), ctx)
	default:
		planCtx := *ctx
		history := core.Sub(o.Payload, "history")
		planCtx.WorkingWeights = recordsOf(history["workingWeights"])
		planCtx.DaysPerWeek = int(core.Num(coachProfile, "daysPerWeek"))
		checked = coachvalidate.ValidatePlan(answer, &planCtx)
	}

	if !core.Truthy(checked["ok"]) {
		return Attempt{Repairable: repair == nil, Errors: stringsOf(checked["errors"]), Raw: r.Text, ErrorClass: "unusable"}
	}
	if core.Truthy(checked["nochange"]) {
		return Attempt{OK: true, NoChange: true, Reading: core.Str(checked, "reading")}
	}
	var result core.Obj
	if proposal, isObj := checked["proposal"].(core.Obj); isObj {
		result = proposal
	} else {
		bundle := core.Sub(checked, "bundle")
		result = core.Obj{"bundle": bundle, "summary": core.Str(bundle, "summary")}
	}
	// The pages a web-researched answer read, shown under it as links.
	if o.Kind == "ask" && len(r.Sources) > 0 {
		sources := r.Sources
		if len(sources) > 8 {
			sources = sources[:8]
		}
		merged := core.Obj{}
		for k, v := range result {
			merged[k] = v
		}
		merged["sources"] = sources
		result = merged
	}
	// An answer that turned into a plan or a change-set is pending as that kind, with its own card.
	a := Attempt{OK: true, Result: result}
	if kind := core.Str(checked, "kind"); kind != "" && kind != o.Kind {
		a.Kind = kind
	}
	return a
}

// Run is the whole loop: one attempt, then one repair round if the answer was fixable (FR-48).
func Run(o Options) Attempt {
	attempt := AttemptOnce(o, nil)
	if !attempt.OK && attempt.Repairable {
		// One repair round, then done. Two failures is a provider problem, not a prompting
		// problem, and a retry loop against a paid API is a bad way to find out.
		attempt = AttemptOnce(o, &coachkit.Repair{Previous: attempt.Raw, Errors: attempt.Errors})
	}
	return attempt
}

// recordsOf is every object of a decoded list. The JS has one array; Go has two spellings of it:
// a payload that came off the wire is core.Arr, while coachpayload.Build stores the slices it
// gets from coachlib as []core.Obj.
//
// shortcut: core.Records sees only core.Arr, until core grows a slice-agnostic Records.
func recordsOf(v any) []core.Obj {
	if list, ok := v.([]core.Obj); ok {
		return list
	}
	return core.Records(v)
}

// stringsOf is the JS value read as a list of its strings: machines and equipment are both
// "an array of strings or nothing", and nothing is nil (the JS null) rather than an empty array.
func stringsOf(v any) []string {
	if list, ok := v.([]string); ok {
		return list
	}
	arr, ok := v.(core.Arr)
	if !ok {
		return nil
	}
	out := make([]string, 0, len(arr))
	for _, x := range arr {
		if s, ok := x.(string); ok {
			out = append(out, s)
		}
	}
	return out
}

// machinesOf is `Array.isArray(payload.machines) ? payload.machines.filter(k => typeof k ===
// "string") : null`. nil when there is no such list at all.
func machinesOf(v any) []string {
	switch v.(type) {
	case []string, core.Arr:
		return stringsOf(v)
	}
	return nil
}
