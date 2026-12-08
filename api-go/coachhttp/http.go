/*
	One adapter shape for every provider that is just an HTTPS endpoint.

The return shape is the one the pipeline already classifies for the runtime-backed adapters —
{ code, text, stderr, timedOut, spawnError } — and the mapping is deliberate:

	2xx with text            → code 0, text
	non-2xx                  → code 1, stderr "<status> <message>"   the leading 401/403 is what
	                                                                  the pipeline's auth regex
	                                                                  keys on
	cut off at max tokens    → code 1                                 a half JSON object would
	                                                                  burn the single repair round
	fetch threw / aborted    → code 1 with the host / timedOut
	no key and one required  → spawnError                             "missing", like an absent CLI

A provider is described by a Spec (see the per-provider adapter units); this file owns the
transport. Outbound calls go through an *http.Client the caller supplies, so the server can hand
in its SSRF-guarded one and the phone its native HTTP layer.

Ported from api/coach/core/adapters/http.js.
*/
package coachhttp

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"app/core"
)

// MaxOutputTokens is MAX_OUTPUT_TOKENS.
const MaxOutputTokens = 16000

// DefaultTimeoutMs is DEFAULT_TIMEOUT_MS.
const DefaultTimeoutMs = 5 * 60000

// RetryStatuses is RETRY_STATUSES: a hosted API answers 429 (rate limit) and 529/503 (overloaded)
// routinely and briefly, so those statuses get two more tries with a short pause, and only then
// become the job's failure. Never on a 4xx that means "the request is wrong".
var RetryStatuses = map[int]bool{429: true, 500: true, 502: true, 503: true, 504: true, 529: true}

var retryDelaysMs = []int{2000, 5000}

// CompatSteps is COMPAT_STEPS: the compatibility ladder (#804), each rung one change to the
// request a server that refuses it is known to want, in the order that gives up least.
var CompatSteps = []string{"strict", "json_object", "tokens", "temperature", "plain", "non_reasoning"}

// A native thinking toggle is not portable: use it only after an explicit refusal, never as a
// guess while walking a generic gateway's compatibility ladder.
var genericCompatSteps = []string{"strict", "json_object", "tokens", "temperature", "plain"}

var (
	// A connection that broke before any answer came back, fast: iOS drops a reused connection with
	// "The network connection was lost", Node and Android with a reset. A refused connection, an
	// unknown host or a bad certificate is a setup problem and is not asked again. "Forcibly
	// closed" is the Windows wording of the same reset.
	dropped = regexp.MustCompile(`(?i)network connection was lost|connection (was )?reset|econnreset|socket hang up|epipe|other side closed|connection closed|forcibly closed`)

	// A base that already names its API version (OpenRouter's …/api/v1, Zhipu's …/paas/v4) is the
	// whole prefix, so the spec's own leading version is dropped instead of doubled (#437).
	versionSegment = regexp.MustCompile(`(?i)/v\d+(?:(?:alpha|beta)\d*)?(?:/|$)`)
	leadingVersion = regexp.MustCompile(`(?i)^/v\d+(?:(?:alpha|beta)\d*)?`)
	schemeAndHost  = regexp.MustCompile(`(?i)^[a-z][a-z0-9+.-]*://[^/]*`)

	// A model the key cannot call (#758). Google retires names for new keys while old keys keep
	// them, so a default that worked for one person 404s for the next.
	modelWord    = regexp.MustCompile(`(?i)\bmodel`)
	modelRefused = regexp.MustCompile(`(?i)\bmodels?\b.*(not found|does not exist|no longer available|not available|not supported|not a valid|invalid|unknown)|(unknown|invalid|no such|not a valid) model`)

	// What a substitute must not be: speech, image and embedding models.
	notText = regexp.MustCompile(`(?i)embed|tts|audio|image|imagen|veo|lyria|live|transcri|robotics|aqa|banana|omni|computer-use|deep-research|whisper|dall-e|moderation|realtime|guard`)

	sseStart        = regexp.MustCompile(`^\s*(?:data|event|id|retry|:)`)
	sseSplit        = regexp.MustCompile(`\r?\n`)
	familySlash     = regexp.MustCompile(`^[^/]+/`)
	familyPrefix    = regexp.MustCompile(`^[^-:]+`)
	reasoningEnv    = regexp.MustCompile(`(?i)JSON schema.*active reasoning envelope`)
	streamWord      = regexp.MustCompile(`(?i)\bstream`)
	namedProps      = regexp.MustCompile(`(?i)additionalProperties|must be explicitly set`)
	namedTokens     = regexp.MustCompile(`(?i)max_(?:completion_)?tokens`)
	namedTemp       = regexp.MustCompile(`(?i)temperature`)
	namedFormat     = regexp.MustCompile(`(?i)response_format|json_schema|json_object|json mode|structured|\bschema\b|mismatch(?:ed)? type`)
	wrongPath       = map[int]bool{404: true, 405: true}
	webPagePrefixes = " \t\r\n"
)

// The module maps of http.js. Invoke waits on the network with core.Mu released (core.Yield), so
// these take a lock of their own rather than borrow the event loop's.
var (
	cacheMu          sync.Mutex
	versionlessBases = map[string]bool{}
	substitutes      = map[string]string{}
	compatProfiles   = map[string][]string{}
	noStream         = map[string]bool{}
)

// nowMs is Date.now(), replaceable in tests that fake a long wait.
var nowMs = func() int64 { return int64(core.NowMs()) }

// Longer than this without any answer, and a transport error is the connection giving up while
// the model was thinking, not an endpoint that was never there.
const waitedMs int64 = 20000

// BodyArgs is what a Spec's Body sees: the same object the JS body({ ... }) receives. An empty
// System or nil Schema is the JS null.
type BodyArgs struct {
	Model     string
	Prompt    string
	System    string
	Schema    any
	MaxTokens int
	Base      string
	Web       bool
}

// Text is what a Spec's ReadText answers.
type Text struct {
	Text      string
	Truncated bool
	Sources   []Source
	Error     string
}

// Source is one web page an answer cited.
type Source struct {
	URL   string `json:"url"`
	Title string `json:"title"`
}

// Event is one server-sent event. Name is nil until an `event:` line names it.
type Event struct {
	Name any
	Data any
}

// Stream is the streaming half of a Spec: how to ask for a stream, and how the events fold back
// into the shape its one-shot answer has.
type Stream struct {
	Path func(model string) string // nil keeps Spec.Path
	Body func(core.Obj) core.Obj
	Fold func(events []Event) any
}

// Spec describes one provider, field for field with the JS spec object. Schema, ReadText and
// friends may answer an error where JS throws; the caller maps it to the same message.
type Spec struct {
	ID                  string
	ModelsPath          string
	VersionlessFallback bool
	CompatLadder        bool
	Path                func(model string) string
	Headers             func(key string) map[string]string
	Body                func(BodyArgs) core.Obj
	ErrorMessage        func(data any) string
	ReadText            func(data any) (Text, error)
	ReadModels          func(data any) ([]string, error)
	ReadPrices          func(data any) (core.Obj, error)
	PreferModel         func(models []string) string
	Stream              *Stream
	Compat              map[string]func(core.Obj) core.Obj
}

// HTTPOpts is the injected transport for Check and Models.
type HTTPOpts struct {
	Client    *http.Client // nil is http.DefaultClient
	TimeoutMs int          // 0 is 20000
	Ctx       context.Context
}

// InvokeOpts is one question to Invoke.
type InvokeOpts struct {
	Cfg          core.Obj
	Prompt       string
	System       string
	Schema       any
	Env          core.Obj // the provider's key under its declared variable
	Model        string
	TimeoutMs    int
	MaxTokens    int
	Client       *http.Client
	Ctx          context.Context
	RetryDelayMs *int // test seam for the pause between transient retries
	NoStream     bool // JS `stream: false`
	Web          bool
}

// Result is what Invoke answers: { code, text, stderr, timedOut, spawnError, model, sources }.
type Result struct {
	Code       int
	Text       string
	Stderr     string
	TimedOut   bool
	SpawnError bool
	Model      string
	Sources    []Source
}

// ModelsResult is what Models answers.
type ModelsResult struct {
	OK     bool
	Error  string
	Models []string
	Prices core.Obj
}

// CheckResult is what Check answers.
type CheckResult struct {
	OK       bool
	Error    string
	Version  string
	Models   []string
	NeedsKey bool
}

// Adapter is what New(spec) answers: the same fields and methods the JS httpAdapter returns.
type Adapter struct {
	ID           string
	Runtime      string
	Spawns       bool
	NeedsRuntime bool
	spec         *Spec
	meta         *Provider
}

// New is httpAdapter. It panics for an unknown provider id, as the JS module throws on import.
func New(spec *Spec) *Adapter {
	meta := HTTPProviders[spec.ID]
	if meta == nil {
		panic(`httpAdapter: unknown provider "` + spec.ID + `"`)
	}
	return &Adapter{ID: spec.ID, Runtime: meta.Runtime, spec: spec, meta: meta}
}

// BaseURL is baseUrl: the configured override, else the default.
func (a *Adapter) BaseURL(cfg core.Obj) string { return BaseURLFor(a.ID, cfg) }

// Check is check: can this provider be reached? Without a key there is nothing to ask the
// provider, so the runtime is "ready" and the credential tile says what is missing; with a key,
// listing the models is the cheapest real round trip and doubles as the auth check.
func (a *Adapter) Check(cfg, env core.Obj, opts HTTPOpts) CheckResult {
	base := a.BaseURL(cfg)
	if base == "" {
		return CheckResult{Error: "no endpoint configured"}
	}
	if keyOf(a.meta, env) == "" && !a.meta.KeyOptional {
		return CheckResult{OK: true, Version: schemeOf(base) + " · " + hostOf(base), NeedsKey: true}
	}
	r := a.Models(cfg, env, opts)
	if !r.OK {
		return CheckResult{Error: r.Error}
	}
	return CheckResult{
		OK:      true,
		Version: fmt.Sprintf("%s · %s · %d models", schemeOf(base), hostOf(base), len(r.Models)),
		Models:  r.Models,
	}
}

// Models is models(): the models this endpoint serves, sorted, so a UI can offer a list instead
// of a text field.
func (a *Adapter) Models(cfg, env core.Obj, opts HTTPOpts) ModelsResult {
	fail := func(msg string) ModelsResult { return ModelsResult{Error: msg, Models: []string{}} }
	base := a.BaseURL(cfg)
	if base == "" {
		return fail("no endpoint configured")
	}
	key := keyOf(a.meta, env)
	if key == "" && !a.meta.KeyOptional {
		return fail("no API key configured")
	}
	client, timeout, ctx := httpOpts(opts, 20000)
	headers := map[string]string{}
	for k, v := range ExtraHeadersFor(a.ID, cfg) {
		headers[k] = v
	}
	for k, v := range specHeaders(a.spec, key) {
		headers[k] = v
	}
	res, err := reach(a.spec, base, a.spec.ModelsPath, func(u string) (*http.Response, error) {
		return call(client, "GET", u, headers, nil, timeout, ctx)
	})
	if err != nil {
		if errors.Is(err, errAborted) || errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
			return fail("timed out")
		}
		return fail(fmt.Sprintf("could not reach %s: %s", hostOf(base), trimText(err.Error(), 120)))
	}
	data, text, readErr := readJSON(res, &Progress{})
	if readErr != nil {
		return fail(fmt.Sprintf("could not reach %s: %s", hostOf(base), trimText(readErr.Error(), 120)))
	}
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return fail(fmt.Sprintf("%d %s", res.StatusCode, shownError(a.spec, data, 200)))
	}
	var models []string
	if a.spec.ReadModels != nil {
		models, _ = a.spec.ReadModels(data)
	}
	// A web app's HTML under the API path (Open WebUI serves its SPA at /v1/models, #1035).
	if models == nil && strings.HasPrefix(strings.TrimLeft(text, webPagePrefixes), "<") {
		return fail("the endpoint answered with a web page, not a model list: check the base URL (Open WebUI's API is under /api)")
	}
	if models == nil {
		return fail("unexpected model list shape")
	}
	out := make([]string, 0, len(models))
	for _, m := range models {
		if m != "" {
			out = append(out, m)
		}
	}
	sort.Strings(out)
	r := ModelsResult{OK: true, Models: out}
	if a.spec.ReadPrices != nil {
		// JS keeps an empty object (truthy) and drops only null/undefined.
		if prices, err := a.spec.ReadPrices(data); err == nil {
			r.Prices = prices
		}
	}
	return r
}

// Invoke is invoke(): one question, one answer.
func (a *Adapter) Invoke(opts InvokeOpts) Result {
	spec, meta := a.spec, a.meta
	cfg := opts.Cfg
	ctx := opts.Ctx
	if ctx == nil {
		ctx = context.Background()
	}
	client := opts.Client
	if client == nil {
		client = http.DefaultClient
	}
	timeoutMs := opts.TimeoutMs
	if timeoutMs <= 0 {
		timeoutMs = DefaultTimeoutMs
	}
	maxTokens := opts.MaxTokens
	if maxTokens <= 0 {
		maxTokens = MaxOutputTokens
	}
	retryDelay := func(i int) int {
		if opts.RetryDelayMs != nil {
			return *opts.RetryDelayMs
		}
		return retryDelaysMs[i]
	}

	base := a.BaseURL(cfg)
	if base == "" {
		return Result{Code: -1, Stderr: "no endpoint configured for " + a.ID, SpawnError: true}
	}
	key := keyOf(meta, opts.Env)
	if key == "" && !meta.KeyOptional {
		return Result{Code: -1, Stderr: "no API key configured for " + a.ID, SpawnError: true}
	}
	asked := opts.Model
	if asked == "" {
		asked = meta.DefaultModel
	}
	if asked == "" {
		return Result{Code: 1, Stderr: "no model chosen for " + a.ID + " (pick one from the list the endpoint serves)"}
	}
	chosen := ModelSubstitute(a.ID, cfg, asked)
	if chosen == "" {
		chosen = asked
	}

	streamKey := func() string { return a.ID + " " + base + " " + chosen }
	useStream := spec.Stream != nil && !opts.NoStream && !streamRefused(streamKey())
	build := func() core.Obj {
		b := spec.Body(BodyArgs{
			Model: chosen, Prompt: opts.Prompt, System: opts.System, Schema: opts.Schema,
			MaxTokens: maxTokens, Base: base, Web: opts.Web,
		})
		if useStream && spec.Stream != nil && spec.Stream.Body != nil {
			return spec.Stream.Body(b)
		}
		return b
	}
	// Drops the stream for this endpoint and model, remembered; true when that changed anything.
	var steps []string
	if spec.Compat != nil {
		steps = compatProfileOf(a.ID, base, chosen)
	}
	body := build()
	if spec.Compat != nil {
		body = applySteps(spec, body, steps)
	}
	stopStreaming := func() bool {
		if !useStream || ctx.Err() != nil {
			return false
		}
		useStream = false
		rememberNoStream(streamKey())
		if spec.Compat != nil {
			body = applySteps(spec, build(), steps)
		} else {
			body = build()
		}
		return true
	}
	triedOtherModel := false
	transientRetries := 0
	firstRefusal := ""
	// Every request shape sent in this call, so no rung ever asks the same thing twice.
	sent := map[string]bool{}
	// The next rung out of `rungs` that changes the request at all, or nil.
	nextRung := func(rungs []string, undo bool) *rung {
		if spec.Compat == nil {
			return nil
		}
		now := jsonOf(body)
		for _, r := range rungs {
			if contains(steps, r) && !(undo && r == "tokens") {
				continue
			}
			var next []string
			if contains(steps, r) {
				next = without(steps, r)
			} else {
				next = cleanSteps(append(append([]string{}, steps...), r))
			}
			tried := applySteps(spec, build(), next)
			key := jsonOf(tried)
			if key != now && !sent[key] {
				return &rung{steps: next, body: tried}
			}
		}
		return nil
	}

	for {
		sent[jsonOf(body)] = true
		sentAt := nowMs()
		streaming := useStream
		headers := map[string]string{}
		for k, v := range ExtraHeadersFor(a.ID, cfg) {
			headers[k] = v
		}
		headers["content-type"] = "application/json"
		if streaming {
			headers["accept"] = "text/event-stream"
		}
		for k, v := range specHeaders(spec, key) {
			headers[k] = v
		}
		payload, _ := core.Marshal(body)
		path := spec.Path(chosen)
		if streaming && spec.Stream != nil && spec.Stream.Path != nil {
			path = spec.Stream.Path(chosen)
		}
		res, err := reach(spec, base, path, func(u string) (*http.Response, error) {
			return call(client, "POST", u, headers, payload, timeoutMs, ctx)
		})
		if err != nil {
			if errors.Is(err, errAborted) || errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
				return Result{Code: -1, Stderr: "timed out", TimedOut: true}
			}
			now := nowMs()
			waited := int(math.Round(float64(now-sentAt) / 1000))
			if now-sentAt >= waitedMs {
				return Result{Code: 1, Stderr: fmt.Sprintf("the connection to %s dropped while waiting for the answer (after %d s): %s",
					hostOf(base), waited, trimText(err.Error(), 200))}
			}
			if isDropped(err) && transientRetries < len(retryDelaysMs) && ctx.Err() == nil {
				sleepMs(retryDelay(transientRetries), ctx)
				transientRetries++
				continue
			}
			return Result{Code: 1, Stderr: fmt.Sprintf("could not reach %s: %s", hostOf(base), trimText(err.Error(), 200))}
		}
		progress := &Progress{}
		var data any
		var text string
		if streaming && res.StatusCode >= 200 && res.StatusCode < 300 {
			data, text, err = a.readStreamed(res, progress)
		} else {
			data, text, err = readJSON(res, progress)
		}
		if err != nil {
			if errors.Is(err, errAborted) || errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
				return Result{Code: -1, Stderr: "timed out", TimedOut: true}
			}
			got := 0
			if streaming {
				got = answerChars(spec, progress.Partial)
			}
			if got > 0 {
				return Result{Code: 1, Stderr: fmt.Sprintf("the connection to %s dropped after %d characters of the answer: %s",
					hostOf(base), got, trimText(err.Error(), 200))}
			}
			return Result{Code: 1, Stderr: fmt.Sprintf("the connection to %s dropped mid-answer: %s",
				hostOf(base), trimText(err.Error(), 200))}
		}
		status := EmbeddedErrorStatus(res.StatusCode, res.StatusCode >= 200 && res.StatusCode < 300, data)
		if status != 0 {
			msg := errorMessageOf(spec, data)
			if msg == "" {
				msg = trimText(text, 200)
			}
			// Some local runtimes report this deterministic decoding limitation as a 502
			// (including an in-band SSE error), not a 400. Retrying unchanged cannot help.
			reasoningRefusal := a.ID == "compatible" && (status == 400 || status == 502) &&
				core.Truthy(body["response_format"]) && reasoningEnv.MatchString(msg)
			// An endpoint that will not stream after all: back to one answer, and remembered.
			if status == 400 && useStream && (streamWord.MatchString(msg) ||
				(spec.CompatLadder && namedRungs(msg) == nil && !IsModelGone(status, msg))) && stopStreaming() {
				continue
			}
			if !reasoningRefusal && RetryStatuses[status] && transientRetries < len(retryDelaysMs) && ctx.Err() == nil {
				sleepMs(retryDelay(transientRetries), ctx)
				transientRetries++
				continue
			}
			// A 400 that names what it refuses goes to the rung for it.
			var named []string
			if reasoningRefusal {
				named = []string{"non_reasoning"}
			} else if status == 400 {
				named = namedRungs(msg)
			}
			var r *rung
			if named != nil {
				r = nextRung(named, true)
			}
			// A 400 that names nothing walks the ladder, on an endpoint that opted in (#804).
			if r == nil && status == 400 && named == nil && spec.CompatLadder && !IsModelGone(status, msg) {
				r = nextRung(genericCompatSteps, false)
			}
			if r != nil && ctx.Err() == nil {
				if firstRefusal == "" {
					firstRefusal = fmt.Sprintf("%d %s", status, shownError(spec, data, 280))
				}
				steps = r.steps
				body = r.body
				transientRetries = 0
				continue
			}
			// The model is gone for this key: once, with one it can use.
			if IsModelGone(status, msg) && !triedOtherModel && ctx.Err() == nil {
				triedOtherModel = true
				next := a.usableModel(chosen, cfg, opts.Env, client, ctx)
				if next != "" {
					setSubstitute(a.ID, base, asked, next)
					chosen = next
					if _, has := body["model"]; has {
						replaced := core.Obj{}
						for k, v := range body {
							replaced[k] = v
						}
						replaced["model"] = next
						body = replaced
					}
					// What the refused model needed says nothing about this one.
					if spec.Compat != nil {
						steps = compatProfileOf(a.ID, base, next)
						body = applySteps(spec, build(), steps)
					}
					transientRetries = 0
					continue
				}
			}
			if IsModelGone(status, msg) {
				forgetSubstitute(a.ID, base, asked)
				tried := ""
				if chosen != asked {
					tried = fmt.Sprintf(` (and neither is "%s")`, chosen)
				}
				return Result{Code: 1, Stderr: fmt.Sprintf(
					`%d the model "%s" is not available to this key%s: %s. Pick another one in the Coach settings.`,
					status, asked, tried, shownError(spec, data, 200))}
			}
			// Every rung refused too: the gateway's own first words are the ones worth reading.
			if spec.Compat != nil && firstRefusal != "" {
				forgetCompatProfile(a.ID, base, chosen)
				last := fmt.Sprintf("%d %s", status, shownError(spec, data, 200))
				if last == firstRefusal {
					return Result{Code: 1, Stderr: fmt.Sprintf("%s (also tried %d compatibility fallbacks)", firstRefusal, len(steps))}
				}
				return Result{Code: 1, Stderr: trimText(fmt.Sprintf("%s (fallbacks tried: %s; last answer: %s)",
					firstRefusal, strings.Join(steps, ", "), last), 600)}
			}
			return Result{Code: 1, Stderr: fmt.Sprintf("%d %s", status, shownError(spec, data, 280))}
		}
		var out Text
		if spec.ReadText != nil {
			out, err = spec.ReadText(data)
		} else {
			err = errors.New("no reader")
		}
		if err != nil {
			out = Text{Error: "unexpected response shape: " + trimText(err.Error(), 100)}
		}
		if out.Error != "" {
			return Result{Code: 1, Stderr: out.Error}
		}
		if out.Truncated {
			return Result{Code: 1, Stderr: "the answer was cut off at the output limit; try a smaller plan or a bigger model"}
		}
		if spec.Compat != nil {
			RememberCompatProfile(a.ID, cfg, chosen, steps)
		}
		result := Result{Code: 0, Text: strings.TrimSpace(out.Text)}
		if chosen != asked {
			result.Model = chosen
		}
		if len(out.Sources) > 0 {
			result.Sources = out.Sources
		}
		return result
	}
}

type rung struct {
	steps []string
	body  core.Obj
}

// usableModel is a model to try in place of the refused one, or "" when there is nothing better.
func (a *Adapter) usableModel(refused string, cfg, env core.Obj, client *http.Client, ctx context.Context) string {
	listed := a.Models(cfg, env, HTTPOpts{Client: client, Ctx: ctx})
	fallback := ""
	if d := a.meta.DefaultModel; d != "" && d != refused {
		fallback = d
	}
	if !listed.OK {
		return fallback
	}
	if fallback != "" && contains(listed.Models, fallback) {
		return fallback
	}
	var text []string
	for _, m := range listed.Models {
		if m != refused && !notText.MatchString(m) {
			text = append(text, m)
		}
	}
	if a.spec.PreferModel != nil {
		return a.spec.PreferModel(text)
	}
	// Generic: the same family as the refused name (its vendor/ or name- prefix), newest-looking
	// last in the sorted list, so a stale google/gemini-2.5-pro lands on another Gemini.
	family := familySlash.FindString(refused)
	if family == "" {
		family = familyPrefix.FindString(refused)
	}
	var kin []string
	if family != "" {
		for _, m := range text {
			if strings.HasPrefix(m, family) {
				kin = append(kin, m)
			}
		}
	}
	if len(kin) > 0 {
		return kin[len(kin)-1]
	}
	if len(text) > 0 {
		return text[0]
	}
	return ""
}

// readStreamed reads a streamed answer, folded by the spec into the shape of its one-shot
// answer. A server that ignored `stream` answers plain JSON. An error event after the 200 comes
// back as { error }, which EmbeddedErrorStatus treats like any embedded error.
func (a *Adapter) readStreamed(res *http.Response, progress *Progress) (any, string, error) {
	text, err := readBody(res, progress)
	if err != nil {
		return nil, text, err
	}
	if !LooksLikeSSE(text) {
		return parseJSON(text), text, nil
	}
	events := SSEEvents(text)
	for _, e := range events {
		if o, ok := e.Data.(core.Obj); ok && core.Truthy(o["error"]) {
			return core.Obj{"error": o["error"]}, text, nil
		}
	}
	if a.spec.Stream == nil || a.spec.Stream.Fold == nil {
		return nil, text, nil
	}
	return a.spec.Stream.Fold(events), text, nil
}

// answerChars is how much answer text a partial stream had carried, for the "cut off after N
// characters" line.
func answerChars(spec *Spec, partial string) int {
	if spec.Stream == nil || spec.Stream.Fold == nil || spec.ReadText == nil {
		return 0
	}
	out, err := spec.ReadText(spec.Stream.Fold(SSEEvents(partial)))
	if err != nil || out.Error != "" || out.Text == "" {
		return 0
	}
	return utf8.RuneCountInString(out.Text)
}

// Progress is what a body read has carried so far.
type Progress struct {
	Chars   int
	Partial string
}

func readBody(res *http.Response, progress *Progress) (string, error) {
	defer res.Body.Close()
	var b strings.Builder
	buf := make([]byte, 32*1024)
	for {
		n, err := res.Body.Read(buf)
		if n > 0 {
			b.Write(buf[:n])
			s := b.String()
			progress.Chars = utf8.RuneCountInString(s)
			progress.Partial = s
		}
		if err == io.EOF {
			return b.String(), nil
		}
		if err != nil {
			return b.String(), err
		}
	}
}

func readJSON(res *http.Response, progress *Progress) (any, string, error) {
	text, err := readBody(res, progress)
	if err != nil {
		return nil, text, err
	}
	return parseJSON(text), text, nil
}

func parseJSON(text string) any {
	var data any
	if json.Unmarshal([]byte(text), &data) != nil {
		return nil
	}
	return data
}

// EndpointURL is endpointUrl: a base that already names its API version is the whole prefix, so
// the spec's own leading version is dropped instead of doubled.
func EndpointURL(base, path string) string {
	basePath := schemeAndHost.ReplaceAllString(base, "")
	if !versionSegment.MatchString(basePath) {
		return base + path
	}
	return base + leadingVersion.ReplaceAllString(path, "")
}

func candidateURLs(spec *Spec, base, path string) []string {
	primary := EndpointURL(base, path)
	if !spec.VersionlessFallback {
		return []string{primary}
	}
	bare := base + leadingVersion.ReplaceAllString(path, "")
	if bare == primary {
		return []string{primary}
	}
	cacheMu.Lock()
	remembered := versionlessBases[base]
	cacheMu.Unlock()
	if remembered {
		return []string{bare, primary}
	}
	return []string{primary, bare}
}

// reach is `send(url)` with the versionless fallback. When the other form fails as well, the
// first answer is the one returned, so Ollama's "model not found" 404 still reaches the person
// unchanged.
func reach(spec *Spec, base, path string, send func(string) (*http.Response, error)) (*http.Response, error) {
	urls := candidateURLs(spec, base, path)
	first, err := send(urls[0])
	if err != nil {
		return nil, err
	}
	// Open WebUI's frontend answers an unknown path with 405 rather than 404 (#1035).
	if !wrongPath[first.StatusCode] || len(urls) < 2 {
		return first, nil
	}
	second, err := send(urls[1])
	if err != nil {
		drain(first)
		return nil, err
	}
	// Only a second 404 says the other spelling is wrong too. A 429 or a 5xx from it is that
	// endpoint answering, and the caller's retries have to see it (#520).
	if wrongPath[second.StatusCode] {
		drain(second)
		return first, nil
	}
	if second.StatusCode < 200 || second.StatusCode >= 300 {
		drain(first)
		return second, nil
	}
	cacheMu.Lock()
	if urls[1] == EndpointURL(base, path) {
		delete(versionlessBases, base)
	} else {
		versionlessBases[base] = true
	}
	cacheMu.Unlock()
	drain(first)
	return second, nil
}

func drain(res *http.Response) {
	if res == nil || res.Body == nil {
		return
	}
	io.Copy(io.Discard, res.Body)
	res.Body.Close()
}

var errAborted = errors.New("coachhttp: aborted")

// call is a request bounded by a timer, like the JS AbortController: it never fails for an HTTP
// status, only for transport, and the timer stops once the answer's headers are in.
func call(client *http.Client, method, rawurl string, headers map[string]string, body []byte, timeoutMs int, ctx context.Context) (*http.Response, error) {
	// An abort that already landed (during a retry pause, say) must not let a fresh request leave.
	if ctx.Err() != nil {
		return nil, errAborted
	}
	var reader io.Reader
	if body != nil {
		reader = bytes.NewReader(body)
	}
	req, err := http.NewRequest(method, rawurl, reader)
	if err != nil {
		return nil, err
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	cctx, cancel := context.WithCancel(ctx)
	var mu sync.Mutex
	fired := false
	timer := time.AfterFunc(time.Duration(timeoutMs)*time.Millisecond, func() {
		mu.Lock()
		fired = true
		mu.Unlock()
		cancel()
	})
	res, err := client.Do(req.WithContext(cctx))
	timer.Stop()
	if err != nil {
		cancel()
		mu.Lock()
		timedOut := fired
		mu.Unlock()
		if timedOut || ctx.Err() != nil {
			return nil, errAborted
		}
		return nil, err
	}
	res.Body = &bodyWithCancel{ReadCloser: res.Body, cancel: cancel}
	return res, nil
}

type bodyWithCancel struct {
	io.ReadCloser
	cancel context.CancelFunc
}

func (b *bodyWithCancel) Close() error {
	err := b.ReadCloser.Close()
	b.cancel()
	return err
}

func sleepMs(ms int, ctx context.Context) {
	if ms <= 0 {
		return
	}
	t := time.NewTimer(time.Duration(ms) * time.Millisecond)
	defer t.Stop()
	select {
	case <-t.C:
	case <-ctx.Done():
	}
}

func httpOpts(o HTTPOpts, defaultTimeout int) (*http.Client, int, context.Context) {
	client := o.Client
	if client == nil {
		client = http.DefaultClient
	}
	timeout := o.TimeoutMs
	if timeout <= 0 {
		timeout = defaultTimeout
	}
	ctx := o.Ctx
	if ctx == nil {
		ctx = context.Background()
	}
	return client, timeout, ctx
}

func keyOf(meta *Provider, env core.Obj) string {
	if meta.APIKeyEnv == "" {
		return ""
	}
	return core.Str(env, meta.APIKeyEnv)
}

func specHeaders(spec *Spec, key string) map[string]string {
	if spec.Headers == nil {
		return nil
	}
	return spec.Headers(key)
}

// LooksLikeSSE is looksLikeSse.
func LooksLikeSSE(text string) bool { return sseStart.MatchString(text) }

// SSEEvents is sseEvents: the events of a text/event-stream body, `{ Name, Data }` with Data
// parsed as JSON. A `[DONE]` sentinel and lines that do not parse are skipped. Tolerates servers
// that put one JSON object per `data:` line without the blank line between events.
func SSEEvents(text string) []Event {
	out := []Event{}
	name := ""
	hasName := false
	var data []string
	push := func(raw string) bool {
		if raw == "" || raw == "[DONE]" {
			return true
		}
		var v any
		if json.Unmarshal([]byte(raw), &v) != nil {
			return false
		}
		event := Event{Data: v}
		if hasName {
			event.Name = name
		}
		out = append(out, event)
		return true
	}
	flush := func() {
		if len(data) > 0 && !push(strings.Join(data, "\n")) {
			for _, d := range data {
				push(d)
			}
		}
		name = ""
		hasName = false
		data = nil
	}
	for _, line := range sseSplit.Split(text, -1) {
		if line == "" {
			flush()
			continue
		}
		if strings.HasPrefix(line, ":") {
			continue
		}
		i := strings.Index(line, ":")
		var field, v string
		if i < 0 {
			field = line
		} else {
			field = line[:i]
			v = strings.TrimPrefix(line[i+1:], " ")
		}
		if field == "event" {
			if len(data) > 0 {
				flush()
			}
			name = v
			hasName = true
		} else if field == "data" {
			data = append(data, v)
		}
	}
	flush()
	return out
}

// EmbeddedErrorStatus is embeddedErrorStatus: the status an answer failed with, or 0 when it is
// an answer. A gateway that holds a slow request open has already sent "200 OK" by the time the
// model behind it refuses, so a 200 whose body is { error } and has no answer in it is read as
// the error it names (502 when it names none), and the fallbacks run (#973).
func EmbeddedErrorStatus(status int, ok bool, data any) int {
	if !ok {
		return status
	}
	o, isObj := data.(core.Obj)
	if !isObj {
		return 0
	}
	errVal := o["error"]
	if !core.Truthy(errVal) || core.Truthy(o["choices"]) || core.Truthy(o["candidates"]) || core.Truthy(o["content"]) {
		return 0
	}
	code := 502
	if e, isObj := errVal.(core.Obj); isObj {
		raw, has := e["code"]
		if !has || raw == nil {
			raw = e["status"]
		}
		if n, isNum := jsNumber(raw); isNum && n == math.Trunc(n) && n >= 400 && n < 600 {
			code = int(n)
		}
	}
	return code
}

func jsNumber(v any) (float64, bool) {
	switch x := v.(type) {
	case float64:
		return x, true
	case string:
		n, err := strconv.ParseFloat(strings.TrimSpace(x), 64)
		if err == nil {
			return n, true
		}
	}
	return 0, false
}

// IsModelGone is isModelGone: a model this key cannot call. Every provider says it in its own
// words: 404 with "model" in it, or a 400 that names a model as unknown.
func IsModelGone(status int, msg string) bool {
	return (status == 404 && modelWord.MatchString(msg)) || (status == 400 && modelRefused.MatchString(msg))
}

func namedRungs(msg string) []string {
	if namedProps.MatchString(msg) {
		return []string{"strict", "json_object", "plain"}
	}
	if namedTokens.MatchString(msg) {
		return []string{"tokens"}
	}
	if namedTemp.MatchString(msg) {
		return []string{"temperature"}
	}
	// MiniMax refuses a union type in the schema with "invalid params, Mismatch type string with
	// value array" and never says "schema" (#928).
	if namedFormat.MatchString(msg) {
		return []string{"json_object", "plain"}
	}
	return nil
}

func applySteps(spec *Spec, body core.Obj, steps []string) core.Obj {
	for _, s := range steps {
		if fn := spec.Compat[s]; fn != nil {
			body = fn(body)
		}
	}
	return body
}

func cleanSteps(steps []string) []string {
	var out []string
	for _, s := range CompatSteps {
		if contains(steps, s) {
			out = append(out, s)
		}
	}
	return out
}

func contains(list []string, want string) bool {
	for _, s := range list {
		if s == want {
			return true
		}
	}
	return false
}

func without(list []string, drop string) []string {
	out := make([]string, 0, len(list))
	for _, s := range list {
		if s != drop {
			out = append(out, s)
		}
	}
	return out
}

func jsonOf(v any) string {
	b, err := core.Marshal(v)
	if err != nil {
		return ""
	}
	return string(b)
}

func errorMessageOf(spec *Spec, data any) string {
	if spec.ErrorMessage == nil {
		return ""
	}
	return spec.ErrorMessage(data)
}

// shownError is what an error answer is allowed to say back: the provider's own JSON error
// message, never the raw body.
func shownError(spec *Spec, data any, max int) string {
	if m := errorMessageOf(spec, data); m != "" {
		return trimText(m, max)
	}
	return "(the endpoint sent no error message)"
}

func trimText(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n])
}

func hostOf(raw string) string {
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" {
		return raw
	}
	return u.Host
}

// schemeOf is what the admin card's Runtime line names: the scheme the endpoint is actually
// called with. An OpenAI-compatible model on the LAN is usually plain http://.
func schemeOf(raw string) string {
	if u, err := url.Parse(raw); err == nil && u.Scheme == "http" {
		return "HTTP"
	}
	return "HTTPS"
}

func isDropped(err error) bool {
	return dropped.MatchString(err.Error())
}

func substituteKey(id, base, model string) string { return id + " " + base + " " + model }
func compatKey(id, base, model string) string     { return id + " " + base + " " + model }

// ModelSubstitute is modelSubstitute: the model used in place of `model` after the provider
// refused it, or "".
func ModelSubstitute(id string, cfg core.Obj, model string) string {
	cacheMu.Lock()
	defer cacheMu.Unlock()
	return substitutes[substituteKey(id, BaseURLFor(id, cfg), model)]
}

func setSubstitute(id, base, asked, next string) {
	cacheMu.Lock()
	defer cacheMu.Unlock()
	substitutes[substituteKey(id, base, asked)] = next
}

func forgetSubstitute(id, base, asked string) {
	cacheMu.Lock()
	defer cacheMu.Unlock()
	delete(substitutes, substituteKey(id, base, asked))
}

// CompatProfile is compatProfile: the rungs an endpoint and model needed last time, or nil.
func CompatProfile(id string, cfg core.Obj, model string) []string {
	cacheMu.Lock()
	defer cacheMu.Unlock()
	return append([]string(nil), compatProfiles[compatKey(id, BaseURLFor(id, cfg), model)]...)
}

// RememberCompatProfile is rememberCompatProfile: seed (or clear, with an empty list) what an
// endpoint needs, e.g. from the phone's device file.
func RememberCompatProfile(id string, cfg core.Obj, model string, steps []string) {
	cacheMu.Lock()
	defer cacheMu.Unlock()
	key := compatKey(id, BaseURLFor(id, cfg), model)
	if clean := cleanSteps(steps); len(clean) > 0 {
		compatProfiles[key] = clean
	} else {
		delete(compatProfiles, key)
	}
}

func compatProfileOf(id, base, model string) []string {
	cacheMu.Lock()
	defer cacheMu.Unlock()
	return append([]string(nil), compatProfiles[compatKey(id, base, model)]...)
}

func forgetCompatProfile(id, base, model string) {
	cacheMu.Lock()
	defer cacheMu.Unlock()
	delete(compatProfiles, compatKey(id, base, model))
}

func streamRefused(key string) bool {
	cacheMu.Lock()
	defer cacheMu.Unlock()
	return noStream[key]
}

func rememberNoStream(key string) {
	cacheMu.Lock()
	defer cacheMu.Unlock()
	noStream[key] = true
}

// ForgetStreamRefusals is _forgetStreamRefusals: forget which endpoints refused to stream.
func ForgetStreamRefusals() {
	cacheMu.Lock()
	defer cacheMu.Unlock()
	clear(noStream)
}
