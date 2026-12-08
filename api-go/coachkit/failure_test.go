// What a failed provider call says, and to whom. The class the status and the provider's words
// add up to, and the short line a person reads, which must name the next step without ever
// repeating the provider's own words (FR-12/42). Ported from api/test/coach-failure.test.js; the
// cases that run a real adapter through pipeline.js are that unit's.
package coachkit

import (
	"regexp"
	"sort"
	"strings"
	"testing"
	"unicode/utf8"

	"app/core"
)

func TestTheStatusDecidesTheClass(t *testing.T) {
	cases := []struct {
		status int
		want   string
	}{
		{401, FailAuth}, {403, FailAuth},
		{429, FailQuota}, {402, FailQuota},
		{500, FailOutage}, {502, FailOutage}, {503, FailOutage}, {504, FailOutage}, {529, FailOutage},
		{400, FailProvider}, {404, FailProvider}, {413, FailProvider},
	}
	for _, c := range cases {
		text := core.Text(float64(c.status)) + " something the provider said"
		eq(t, ClassifyFailure(FailureInput{Text: text}), c.want, text)
	}
	// The status is only read where a status can be: a provider's own words never start with one.
	if n, ok := StatusOf("503 busy"); !ok || n != 503 {
		t.Fatalf("503 busy: got %d, %v", n, ok)
	}
	for _, text := range []string{"the model said 500", ""} {
		if n, ok := StatusOf(text); ok {
			t.Fatalf("%q: got %d, want none", text, n)
		}
	}
}

func TestA400IsReadByItsWords(t *testing.T) {
	cases := []struct{ text, want string }{
		// Google answers a bad key with a 400 (API_KEY_INVALID), not a 401.
		{"400 API key not valid. Please pass a valid API key.", FailAuth},
		{"400 Incorrect API key provided: sk-abc12345.", FailAuth},
		// Anthropic answers an empty balance with a 400 as well, and it is not a schema problem.
		{"400 Your credit balance is too low to access the Anthropic API.", FailQuota},
		// The strict-schema and plain-JSON retries in http.js have already happened by now, so
		// this is an endpoint that cannot serve the shape at all.
		{"400 output_config.format.schema: For 'object' type, 'additionalProperties' must be explicitly set to false", FailSchema},
		{"400 Invalid value for response_format: json_schema is not supported by this model", FailSchema},
		{"400 this model does not support structured output", FailSchema},
		// Everything else the provider refuses is its own words in the detail, not a guess.
		{"400 temperature must be between 0 and 2", FailProvider},
		// The case that made the old word match wrong: a budget error that says "token".
		{"400 The input token count exceeds the maximum number of tokens allowed.", FailProvider},
	}
	for _, c := range cases {
		eq(t, ClassifyFailure(FailureInput{Text: c.text}), c.want, c.text)
	}
}

func TestA403AboutThePlanIsQuotaNotARejectedCredential(t *testing.T) {
	eq(t, ClassifyFailure(FailureInput{Text: "403 You exceeded your current quota, please check your plan and billing details."}), FailQuota, "a 403 about the plan")
	eq(t, ClassifyFailure(FailureInput{Text: "403 Forbidden: the key does not have access to this model."}), FailAuth, "a 403 about the key")
}

func TestNothingAnsweredIsUnreachableABudgetIsATimeoutAndNoKeyIsMissing(t *testing.T) {
	for _, text := range []string{
		"could not reach ollama.lan:11434: fetch failed",
		"could not reach api.openai.com: connect ECONNREFUSED 10.0.0.4:443",
		"Error: getaddrinfo ENOTFOUND api.example.invalid",
		"socket hang up",
		"TLS handshake failed: certificate has expired",
	} {
		eq(t, ClassifyFailure(FailureInput{Text: text}), FailUnreachable, text)
	}
	eq(t, ClassifyFailure(FailureInput{Text: "", TimedOut: true}), FailTimeout, "the pipeline's own timeout")
	eq(t, ClassifyFailure(FailureInput{Text: "the provider timed out after 300s"}), FailTimeout, "a runtime CLI that says it in words")
	// No credential, no endpoint: nothing was called at all, so no provider is being blamed.
	eq(t, ClassifyFailure(FailureInput{Text: "no API key configured for openai", SpawnError: true}), FailMissing, "no key")
	eq(t, ClassifyFailure(FailureInput{}), FailProvider, "nothing to go on")
}

func TestACLIRuntimeWithNoStatusKeepsItsWords(t *testing.T) {
	eq(t, ClassifyFailure(FailureInput{Text: "Error: ANTHROPIC_API_KEY is not set"}), FailAuth, "a key that is not set")
	eq(t, ClassifyFailure(FailureInput{Text: "you are out of quota, upgrade your plan"}), FailQuota, "out of quota")
	eq(t, ClassifyFailure(FailureInput{Text: "the agent runtime crashed: ENOENT"}), FailProvider, "a crash")
}

func TestA429OutOfQuotaReadsDifferentlyFromOneGoingTooFast(t *testing.T) {
	exhausted := "429 You exceeded your current quota, please check your plan and billing details."
	eq(t, ClassifyFailure(FailureInput{Text: exhausted}), FailQuota, "exhausted")
	eq(t, UserMessageFor(FailQuota, exhausted), UserMessage[FailQuota], "the owner's line")

	fast := "429 Rate limit reached for gpt-4 on requests per min."
	eq(t, ClassifyFailure(FailureInput{Text: fast}), FailQuota, "still a quota")
	line := UserMessageFor(FailQuota, fast)
	truth(t, line != UserMessage[FailQuota], "a different line")
	truth(t, regexp.MustCompile(`(?i)rate limited`).MatchString(line), line)
}

func TestEveryProviderClassHasOneShortLine(t *testing.T) {
	want := []string{"auth", "cutoff", "missing", "outage", "provider", "quota", "schema", "timeout", "unreachable"}
	got := make([]string, 0, len(UserMessage))
	for cls := range UserMessage {
		got = append(got, cls)
	}
	sort.Strings(got)
	eq(t, got, want, "every class")
	seen := map[string]string{}
	for _, cls := range want {
		line := UserMessage[cls]
		truth(t, utf8.RuneCountInString(line) > 20 && utf8.RuneCountInString(line) <= 130, cls+" is one line")
		truth(t, !strings.ContainsAny(line, "—–"), cls+" has no em or en dash")
		truth(t, !regexp.MustCompile(`\bsk-|AIza|Bearer `).MatchString(line), cls+" carries no credential")
		if other, dup := seen[line]; dup {
			t.Fatalf("%s repeats %s", cls, other)
		}
		seen[line] = cls
	}
	// Not every failure class is a provider one: a revoked consent, a missing profile and a model
	// that answered outside the contract have their own words in the app already.
	for _, cls := range []string{"unusable", "consent", "nostate", "restart", "toolong", ""} {
		eq(t, UserMessageFor(cls, "anything"), "", cls+" has no server-side line")
	}
}

func TestDetailIsRedacted(t *testing.T) {
	cases := []struct{ in, want string }{
		{"Incorrect API key provided: sk-proj-abcdefgh12345678.", "Incorrect API key provided: sk-…."},
		{"bad key AIzaSyD-1234567890abcdefghijklmnop", "bad key AIza…"},
		{"Authorization: Bearer 0123456789abcdef", "Authorization: …"},
		{"x-api-key: 9f8e7d6c5b4a3f2e1d", "x-api-key: …"},
		{`api_key="a-very-long-value-here"`, "api_key: …"},
		// Ordinary words survive: a message about a model, a plan or a schema is what the owner needs.
		{`400 the model "gpt-4o-mini-tts" is not available to this key`, `400 the model "gpt-4o-mini-tts" is not available to this key`},
		// One line, and never longer than the cap.
		{"line one\nline two\t\tline three", "line one line two line three"},
	}
	for _, c := range cases {
		eq(t, Redact(c.in, 0), c.want, c.in)
	}
	eq(t, utf8.RuneCountInString(Redact(strings.Repeat("x", 400), 0)), 300, "capped")
	eq(t, Redact("", 0), "", "nothing to redact")
}
