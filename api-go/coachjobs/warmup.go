/*
	Keeps a local model's prefix cache warm, so nobody pays the cold start.

The rules ride as a byte-identical system message precisely so a llama.cpp/Ollama endpoint can
reuse its KV prefix across jobs — but the cache only exists after something has sent that prefix
once, and it dies with the ollama process. Without this, the first review after a reboot quietly
costs ~8 minutes instead of ~1, and whoever asks it looks unlucky.

So: when the configured provider is a compatible endpoint, send each chat prefix once at boot and
then again every half hour. A warm ping is nearly free (the prefix is cached, one token comes back);
a cold one does the expensive read exactly once, off anyone's clock. Cloud providers are never
pinged — their caches are their problem, and requests cost money.

Locking: WarmOnce expects core.Mu held, as the tick's own core.Locked gives it, and yields around
the endpoint call.

Ported from api/coach/warmup.js.
*/
package coachjobs

import (
	"fmt"
	"log"
	"math"
	"time"

	"app/coachadapters"
	"app/coachconfig"
	"app/coachkit"
	"app/coachrun"
	"app/core"
)

const (
	warmInterval = 30 * 60000
	warmTimeout  = 10 * 60000
)

// The two kinds a chat runs day to day; `create` happens once per user and may pay cold. Review is
// deliberately LAST: with OLLAMA_NUM_PARALLEL=1 there is one live slot, it belongs to whatever ran
// most recently, and the fallback restore from the prompt cache is not reliable for large prompts —
// so the slot must end up holding the kind people actually use.
var warmKinds = []string{"debrief", "review"}

var warming bool

// WarmOnce is warmOnce. logf nil is the server's own log. The answer is {skipped:true}, {ok:false}
// or {ok:true}.
func WarmOnce(logf func(string), fetch coachrun.Fetch) core.Obj {
	cfg := coachconfig.Load()
	if !coachconfig.IsEnabled() || core.Str(cfg, "provider") != "compatible" {
		return core.Obj{"skipped": true}
	}
	adapter := coachadapters.AdapterFor("compatible")
	if adapter == nil || adapter.Spawns() {
		return core.Obj{"skipped": true}
	}
	// A keyed endpoint is not a model on this machine. It is a hosted API, often a gateway in front
	// of one, where the request is billed and the prefix cache is not ours to keep warm. Pinging it
	// costs money and warms nothing, so it is left alone. Per-profile mode has no single credential
	// to spend, so it is skipped for the same reason.
	if core.Str(cfg, "authMode") == "profile" {
		return core.Obj{"skipped": true}
	}
	if stored := coachconfig.AuthFor(cfg, "compatible"); stored != nil && core.Truthy(stored["data"]) {
		return core.Obj{"skipped": true}
	}
	if warming {
		return core.Obj{"skipped": true}
	}
	warming = true
	defer func() { warming = false }()

	logf = orLog(logf)
	if fetch == nil {
		fetch = coachrun.FetchFor(warmTimeout)
	}
	for _, kind := range warmKinds {
		parts := coachkit.BuildPromptParts(kind, core.Obj{}, nil)
		t0 := core.NowMs()
		var r coachadapters.Result
		core.Yield(func() {
			r = adapter.Invoke(coachadapters.InvokeOpts{
				Cfg: cfg, System: parts.System,
				Prompt:    `Reply with exactly {"coach_contract":1} and nothing else.`,
				Model:     coachconfig.ModelFor(cfg, "compatible"),
				TimeoutMs: warmTimeout, Fetch: fetch,
			})
		})
		ms := core.NowMs() - t0
		if r.Code != 0 {
			logf("coach warmup (" + kind + "): endpoint not reachable, will retry later")
			return core.Obj{"ok": false}
		}
		// >5s means the prefix was actually (re)read — worth a line; a warm ping is noise.
		if ms > 5000 {
			logf(fmt.Sprintf("coach warmup (%s): prefix cached in %ds", kind, int(math.Round(ms/1000))))
		}
	}
	return core.Obj{"ok": true}
}

// StartWarmup is boot + every half hour. Never throws; a failed warmup is only a missed
// optimisation.
func StartWarmup(logf func(string)) {
	logf = orLog(logf)
	go func() {
		// Let the container settle first.
		time.Sleep(5 * time.Second)
		tick := func() { core.Locked(func() { WarmOnce(logf, nil) }) }
		tick()
		t := time.NewTicker(time.Duration(warmInterval) * time.Millisecond)
		defer t.Stop()
		for range t.C {
			tick()
		}
	}()
}

func orLog(logf func(string)) func(string) {
	if logf != nil {
		return logf
	}
	return func(s string) { log.Print(s) }
}
