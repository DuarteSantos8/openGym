// What went wrong at the provider, in a word an owner can act on.
//
// Every failed provider call used to reach the job runner as one class, `provider`, and the chat
// answered every `provider` with one line. So a spent quota, a revoked key, an endpoint that will
// not serve the request shape and a provider that was simply down all read "The Coach couldn't
// run." The status is the answer when there is one, and the provider's own words are the answer
// when there is not:
//
//	401 403                     → auth        the credential was refused
//	402 429                     → quota       out of quota, or rate limited
//	400 422 + schema words      → schema      it will not serve the request shape we send
//	5xx 529                     → outage      down, and still down after the adapter's retries
//	connection dropped          → cutoff      it was answering (or thinking) and the line went (#1035)
//	no status + network words   → unreachable nothing answered at all (DNS, refused, TLS, proxy)
//	timed out                   → timeout     an answer never came inside the job's budget
//	anything else               → provider    it said no, and its words are in the detail
//
// A 400 is checked for auth and quota words before schema words on purpose: Google answers a bad
// key with a 400 (API_KEY_INVALID) and Anthropic answers an empty balance with one too.
//
// Two rules this file exists to keep:
//   - what a lifter reads is one short line that names the next step; the provider's own words
//     never reach a chat (FR-12/42), they go to the admin card and the server log;
//   - nothing that reaches a log may carry the credential, so Redact is not optional: the detail
//     lands in coach.json and on the container's stderr.
package coachkit

import (
	"regexp"
	"strconv"
	"strings"
)

// statusRe reads the status HTTP adapters put at the front of their stderr. A CLI runtime has none.
var statusRe = regexp.MustCompile(`^(\d{3})\b`)

// StatusOf is the status at the start of text, when there is one.
func StatusOf(text string) (int, bool) {
	m := statusRe.FindStringSubmatch(strings.TrimSpace(text))
	if m == nil {
		return 0, false
	}
	n, err := strconv.Atoi(m[1])
	if err != nil {
		return 0, false
	}
	return n, true
}

var (
	authStatus  = map[int]bool{401: true, 403: true}
	quotaStatus = map[int]bool{402: true, 429: true}
	badRequest  = map[int]bool{400: true, 422: true}
)

// A credential problem, in the words providers actually use. "token" is deliberately not one of
// them: "the input token count exceeds the maximum" is a budget error, not a rejected key. The
// delimiters are spelled out rather than \b because the commonest shape is a variable name:
// "ANTHROPIC_API_KEY is not set" only matches "api key" if the underscore counts as a boundary.
var authWords = regexp.MustCompile(`(?i)(^|[^a-z0-9])(api[-_ ]?key|credential|unauthori[sz]ed|unauthenticated|permission|forbidden|invalid key|login|sign in)([^a-z0-9]|$)`)

// Out of quota, as opposed to merely going too fast. Both are 429s; this only chooses which of
// the two lines the person reads.
var (
	quotaExhausted = regexp.MustCompile(`(?i)\b(insufficient_quota|exceeded your current quota|credit balance|out of credit|billing|payment required|spend limit)\b`)
	quotaWords     = regexp.MustCompile(`(?i)\b(quota|resource_exhausted|rate limit|too many requests|billing)\b`)
	// The shapes a schema-constrained request is refused with. http.js already retried the two
	// softer forms by the time we get here.
	schemaWords  = regexp.MustCompile(`(?i)\b(response_format|json_schema|json_object|json mode|structured output|schema|additionalproperties|grammar|constrained decoding)\b`)
	networkWords = regexp.MustCompile(`(?i)\b(could not reach|fetch failed|econnrefused|econnreset|econnaborted|enotfound|eai_again|etimedout|ehostunreach|enetunreach|epipe|socket hang up|getaddrinfo|network|tls|certificate)\b`)
	// The adapter's own lines for a connection that dropped after the request went out (http.js).
	cutoffWords  = regexp.MustCompile(`(?i)\bdropped (while waiting for the answer|after \d+ characters|mid-answer)`)
	timeoutWords = regexp.MustCompile(`(?i)\b(timed out|timeout|did not answer in time)\b`)
)

// FailureInput is what the adapter returned.
type FailureInput struct {
	Text       string
	TimedOut   bool
	SpawnError bool
}

// The classes a failed provider call belongs to.
const (
	FailAuth        = "auth"
	FailQuota       = "quota"
	FailSchema      = "schema"
	FailOutage      = "outage"
	FailCutoff      = "cutoff"
	FailUnreachable = "unreachable"
	FailTimeout     = "timeout"
	FailMissing     = "missing"
	FailProvider    = "provider"
)

// ClassifyFailure is the class a failed provider call belongs to.
func ClassifyFailure(in FailureInput) string {
	// No credential or no endpoint: nothing was called, so nothing about a provider is being said.
	if in.SpawnError {
		return FailMissing
	}
	raw := in.Text
	status, hasStatus := StatusOf(raw)
	if in.TimedOut || (!hasStatus && timeoutWords.MatchString(raw)) {
		return FailTimeout
	}
	if hasStatus {
		// A 403 that says "quota" is a quota, not a credential: Azure and several gateways answer
		// an exhausted plan that way.
		if authStatus[status] {
			if quotaWords.MatchString(raw) {
				return FailQuota
			}
			return FailAuth
		}
		if quotaStatus[status] {
			return FailQuota
		}
		if status >= 500 {
			return FailOutage
		}
		if badRequest[status] {
			if authWords.MatchString(raw) {
				return FailAuth
			}
			if quotaExhausted.MatchString(raw) {
				return FailQuota
			}
			if schemaWords.MatchString(raw) {
				return FailSchema
			}
		}
		return FailProvider
	}
	// No status at all: a runtime CLI's own stderr, or a fetch that threw before any answer. A
	// connection that went quiet and was dropped is not an endpoint that is not there (#1035).
	if cutoffWords.MatchString(raw) {
		return FailCutoff
	}
	if networkWords.MatchString(raw) {
		return FailUnreachable
	}
	if authWords.MatchString(raw) {
		return FailAuth
	}
	if quotaWords.MatchString(raw) {
		return FailQuota
	}
	return FailProvider
}

// UserMessage is the line a person reads, per class: short, plain, and it names who can do
// something about it. No em dashes.
var UserMessage = map[string]string{
	FailAuth:        "The Coach couldn't sign in to its AI provider. The instance owner needs to check the API key.",
	FailQuota:       "The Coach has run out of AI quota. The instance owner needs to check the provider plan or key.",
	FailSchema:      "The Coach's AI provider rejected the request format. The instance owner needs to try another model.",
	FailOutage:      "The Coach's AI provider is having an outage. Try again in a little while.",
	FailUnreachable: "The Coach couldn't reach its AI provider. The instance owner needs to check the endpoint and the network.",
	FailCutoff:      "The connection to the AI provider dropped while the Coach was thinking. Try again, ideally on Wi-Fi.",
	FailTimeout:     "The Coach took too long and gave up.",
	FailMissing:     "The Coach isn't installed properly on this instance.",
	FailProvider:    "The Coach couldn't run. The instance owner needs to check its setup.",
}

// A 429 is two different problems wearing one status. "Rate limit reached for gpt-4" fixes itself
// in a minute; "You exceeded your current quota" does not, and only the owner can.
const rateLimited = "The Coach is being rate limited by its AI provider. Try again in a few minutes."

// UserMessageFor is the user-facing line for a failure class, or "" when the class is not a
// provider failure (a missing profile, a revoked consent: those have their own words in the app).
func UserMessageFor(class, detail string) string {
	if class == FailQuota && !quotaExhausted.MatchString(detail) {
		return rateLimited
	}
	return UserMessage[class]
}

// Credential-shaped strings, and what each becomes. Order matters: the specific key formats
// first, so "sk-abc…" is masked even when nothing introduces it, then the header forms, whose
// value may itself be "Bearer <token>" and is replaced whole rather than half-masked.
var secrets = []struct {
	re *regexp.Regexp
	to string
}{
	{regexp.MustCompile(`\b(sk|pk|rk|ak)-[A-Za-z0-9_-]{8,}`), "${1}-…"},
	{regexp.MustCompile(`\bAIza[0-9A-Za-z_-]{10,}`), "AIza…"},
	{regexp.MustCompile(`(?i)\b(api[-_ ]?key|x-api-key|x-goog-api-key|authorization|access[-_ ]?token|secret|password)\b\s*[:=]\s*((bearer|basic|token)\s+)?("[^"]*"|'[^']*'|[^\s,;}]+)`), "${1}: …"},
}

var whitespaceRe = regexp.MustCompile(`\s+`)

// Redact is the provider's words, safe to write down: credentials masked, whitespace flattened
// to one line, capped. Never the other way round (a redaction after the cap could miss a key the
// cap cut in half). max 0 means 300.
func Redact(text string, max int) string {
	if max == 0 {
		max = 300
	}
	s := text
	for _, secret := range secrets {
		s = secret.re.ReplaceAllString(s, secret.to)
	}
	return sliceRunes(strings.TrimSpace(whitespaceRe.ReplaceAllString(s, " ")), max)
}
