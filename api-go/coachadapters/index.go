/*
	 Provider adapters. Everything above this layer speaks one interface:

		Check(cfg, env)                                   -> { ok, version?, error? }
		Invoke({ prompt, jobDir, env, model, timeoutMs }) -> { code, text, stderr, timedOut, spawnError }
		Spawns()                                           true when a job runs a child process

`spawns` decides whether the privilege drop is required before a job may run. The
runtime-backed adapters say true; the HTTPS ones say false, because a fetch has no process to
drop privileges on and must not be refused for lacking one.

Adding a provider is a row here plus a row in config.PROVIDERS. Nothing else in the codebase —
routes, jobs, payload, validation, UI — knows which one is configured.

Ported from api/coach/adapters/index.js.
*/
package coachadapters

import (
	"net/http"
	"time"

	"app/coachhttp"
	"app/coachrun"
	"app/core"
)

// AdapterFor is adapterFor(provider): the adapter this build can drive for that provider, or nil.
func AdapterFor(provider string) Adapter { return Adapters()[provider] }

// Adapters is ADAPTERS: every adapter this build can drive, keyed by provider id.
//
// claude is registered unconditionally, and that is safe because claude.go resolves the SDK
// lazily: on an image without it, Check reports the runtime as absent and isConnected() keeps
// the Coach out of /api/config entirely. Codex is here too, and unlike the SDK its runtime is a
// CLI binary, so its absence shows up as a spawn error from Check.
//
// chatgpt is here exactly when config.PROVIDERS has its row (COACH_CHATGPT_PLAN=on, a preview).
func Adapters() map[string]Adapter {
	all := map[string]Adapter{
		"fixture": Fixture{},
		"claude":  Claude{},
		"codex":   Codex{},
		// The HTTPS family, wrapped so the registry answers for every provider config offers.
		// A caller that needs coachhttp's fuller options (a scripted transport, model prices)
		// uses that adapter directly.
		"anthropic":  HTTPS{A: coachhttp.AnthropicAdapter},
		"openai":     HTTPS{A: coachhttp.OpenAIAdapter},
		"gemini":     HTTPS{A: coachhttp.GeminiAdapter},
		"minimax":    HTTPS{A: coachhttp.MinimaxAdapter},
		"openrouter": HTTPS{A: coachhttp.OpenRouterAdapter},
		"compatible": HTTPS{A: coachhttp.CompatibleAdapter},
	}
	if coachrun.On() {
		all[ChatGPTProvider] = ChatGPT{}
	}
	return all
}

// HTTPS is one coachhttp provider behind this package's two calls.
type HTTPS struct {
	A *coachhttp.Adapter
}

// Spawns is the coachhttp adapter's own answer: every one of those fetches, none of them spawns.
func (h HTTPS) Spawns() bool { return h.A.Spawns }

// Check is check() with the server's outbound client.
func (h HTTPS) Check(cfg, env core.Obj) CheckResult {
	r := h.A.Check(cfg, env, coachhttp.HTTPOpts{Client: outboundClient(20000), TimeoutMs: 20000})
	return CheckResult{OK: r.OK, Error: r.Error, Version: r.Version, Models: r.Models, NeedsKey: r.NeedsKey}
}

// Invoke is invoke(): the pipeline's two halves and the job's env into the wire request.
func (h HTTPS) Invoke(opts InvokeOpts) Result {
	client := outboundClient(int(opts.TimeoutMs))
	if opts.Fetch != nil {
		client = &http.Client{Transport: fetchTransport(opts.Fetch)}
	}
	r := h.A.Invoke(coachhttp.InvokeOpts{
		Cfg:       opts.Cfg,
		Prompt:    opts.Prompt,
		System:    opts.System,
		Schema:    opts.Schema,
		Env:       opts.Env,
		Model:     opts.Model,
		TimeoutMs: int(opts.TimeoutMs),
		MaxTokens: opts.MaxTokens,
		Client:    client,
		Ctx:       opts.Ctx,
		Web:       opts.Web,
	})
	var sources core.Arr
	for _, s := range r.Sources {
		sources = append(sources, core.Obj{"url": s.URL, "title": s.Title})
	}
	return Result{Code: r.Code, Text: r.Text, Stderr: r.Stderr, TimedOut: r.TimedOut, SpawnError: r.SpawnError, Sources: sources}
}

// fetchTransport lets the job's fetch (coachrun.FetchFor, with its patience) carry the request.
type fetchTransport coachrun.Fetch

func (f fetchTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

// Models is models(): the list the admin card offers.
func (h HTTPS) Models(cfg, env core.Obj) ModelsResult {
	r := h.A.Models(cfg, env, coachhttp.HTTPOpts{Client: outboundClient(20000), TimeoutMs: 20000})
	return ModelsResult{OK: r.OK, Error: r.Error, Models: r.Models, Prices: r.Prices}
}

// outboundClient is the transport when no fetch was given: node's plain fetch, unguarded as in the
// JS, because an admin's compatible endpoint (Ollama on a NAS) is usually plain http on the LAN.
// A test pins it, which is how these wrappers are driven without a network.
var outboundClient = func(timeoutMs int) *http.Client {
	if timeoutMs <= 0 {
		timeoutMs = 300000
	}
	return &http.Client{Timeout: time.Duration(timeoutMs) * time.Millisecond}
}
