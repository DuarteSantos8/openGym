# The AI Coach

An optional AI that **designs** a training plan and **revises it from what you actually log**,
running on your own server under your own provider account, off until an admin turns it on.

> This document grows with the feature, which lands across a sequence of PRs. Anything described
> here that has not reached your instance yet is visibly absent rather than broken — the Coach
> only appears at all once an admin has enabled it and a runtime can be reached.

---

## Two kinds of provider

The Coach can be driven by two kinds of thing, and which kind you pick decides how much of the
rest of this document applies to you.

| Provider | What runs | Credential | Image |
| --- | --- | --- | --- |
| **Anthropic API** | plain HTTPS to `api.anthropic.com` | an API key | default |
| **OpenAI API** | plain HTTPS to `api.openai.com` | an API key | default |
| **Google Gemini** | plain HTTPS to `generativelanguage.googleapis.com` | an API key | default |
| **MiniMax API** | plain HTTPS to `api.minimax.io` | an API key | default |
| **OpenAI-compatible endpoint** | plain HTTPS to a URL you give it — Ollama, LM Studio, vLLM, OpenRouter, a gateway of your own | an API key, optional | default |
| **Claude (Anthropic)** | the Claude Agent SDK, inside the container | a `claude setup-token` | `coach` |
| **Codex (OpenAI)** | the Codex CLI, inside the container | Codex's own device sign-in | `coach` |
| **ChatGPT plan (preview)** | plain HTTPS to `api.openai.com`, `COACH_CHATGPT_PLAN=on` | Sign in with ChatGPT | default |

The first four spawn nothing. A job is one HTTPS request from the api process, so there is no
child process to drop privileges on, no runtime to carry in the image, and nothing to install:
**they work on the image every instance already has.** The `coach` image, the unprivileged
`coach` user and the `./coach-auth` mount described further down exist for the last two only.

A model on your own LAN is the compatible endpoint with no key: point it at
`http://ollama.lan:11434` and pick a model from the list it serves. That is the whole
configuration. (On the server, that is. The phone app's own-key Coach takes `http://` only for
an address on the home network; see [On the phone](#on-the-phone).)

Azure OpenAI is the compatible endpoint too: the base URL is
`https://<resource>.openai.azure.com/openai/v1` (not the Responses URL with `?api-version=` the
portal shows), the key is the resource's API key, and the model is your deployment's name.
OpenAI's reasoning models (o1, o3, o4, gpt-5) and Azure get `max_completion_tokens` instead of
`max_tokens`; an endpoint that wants the other one says so, and the Coach switches once and
remembers it (#869).

## Turning it on

Nothing here is an environment variable or a restart — the whole point of the admin card is that
enabling the Coach is a decision you make in the app.

### From zero to a working Coach (self-hosted)

The one thing that does need `.env` is being an admin, because the switch lives in the admin
dashboard. If **Settings → Account → Admin dashboard** isn't there for you, that's why the Coach
"isn't showing up".

1. **Be an admin.** Either `FIRST_USER_ADMIN=1` in `.env` *before* you create the very first
   profile, or, if you already have one, copy **Settings → Account → Account ID** into
   `ADMIN_UIDS=<that id>`. Then `docker compose up -d` (not `restart`, which keeps the old
   environment) and reload the app. Details: [SELF_HOSTING.md §4](SELF_HOSTING.md#4-multiple-users).
2. **Connect a provider.** **Settings → Account → Admin dashboard**, the **AI Coach** card:
   **Set up the Coach**, pick a provider, paste its API key (or the endpoint, for a local
   model), **Test the Coach**. Anthropic, OpenAI, Gemini and OpenAI-compatible endpoints work on
   the default image; leave `API_TARGET` alone unless you want the Claude Agent SDK or Codex
   (see [below](#with-a-runtime-in-the-container-claude-agent-sdk-codex-cli)).
3. **Check the switch at the top of the card is on**, and that `COACH_DISABLED` isn't set.
4. **Open it:** the menu at the top right of **Plan**, last entry, **Coach**. Everyone else on
   the instance sees it after they reload.

### Where people find it

The Coach has one door: the **Coach** entry in the **Plan** menu (the button in the top-right
corner of the Plan header, last entry: *Plan design and reviews, from your own training*), which
opens the chat. Up to v1.3.9 it was a card at the top of Plan. The phone app also has
**Settings → AI Coach**, where the phone chooses between your server's Coach and a key of its
own (see [On the phone](#on-the-phone)).

The entry appears only when all of these hold:

- **The master switch is on.** That is **Set up the Coach** on the admin card
  (**Settings → Account → Admin dashboard**, the **AI Coach** card; an admin also finds it as
  **Settings → AI Coach**), and afterwards the toggle at the top
  of the same card. A provider that is connected and passes **Test the Coach** is not enough
  on its own: with the switch off, the server tells every app there is no Coach, and the card
  reads *Off right now — nobody sees it anywhere in the app*.
- **The provider is connected**, so the admin card reads **ready**: a credential saved, or for
  a compatible endpoint without a key, an endpoint.
- **The person is signed in.** A guest in the browser has no Coach, because a job reads a
  profile's synced data.
- **`COACH_DISABLED` is not set** in the server's environment (see
  [Off is really off](#off-is-really-off)).

The admin's own app shows the change as soon as the admin card saves it. Everyone else's app
picks it up the next time it is opened or reloaded.

### Sign in with OpenRouter (one login for Claude, GPT, Gemini and more)

On the admin card pick **OpenRouter**, then **Sign in with OpenRouter**: openrouter.ai asks you to
approve openGym and hands back an API key of your own, billed to your OpenRouter credits (its
official OAuth PKCE flow, https://openrouter.ai/docs/guides/overview/auth/oauth). The key is filed
like a pasted one. The default model is `openrouter/auto`, OpenRouter's router; **List models**
shows the rest with a price hint. On the phone the same button opens the system browser and comes
back through `https://opengym.ch/openrouter/` into the app; "Paste a code instead" uses
OpenRouter's no-callback mode when the way back is blocked.

Anthropic and Google offer third-party apps no sign-in that buys API access, so those stay API
keys: the card links to each provider's key page, a pasted key of the wrong provider's shape
switches to that provider, and **Test it** / **Test the Coach** proves it.

- **Claude Max, Ultra or Team?** Those plans include monthly API credits (Max $100, Ultra $200,
  Team $20 or $100 a seat, pooled; [Anthropic](https://support.claude.com/en/articles/17154008-monthly-api-credits-for-max-ultra-and-team-plans)).
  Link a Console organisation once under Settings → Billing on claude.ai, then
  [create a key](https://platform.claude.com/settings/keys): the Coach's Anthropic card links there.
  Pro and Enterprise plans are not included.
- **Gemini** has a free tier: [Google AI Studio](https://aistudio.google.com/apikey) → Create API
  key, copy, paste. The phone's setup tests a pasted key of the right shape by itself.
- **ChatGPT Plus or Pro**: a preview, below ([Your ChatGPT plan](#your-chatgpt-plan-preview)).

Signing in with a Claude *subscription* is not offered, on purpose: Anthropic's terms do not allow
a third-party app to use claude.ai logins or route requests through Free, Pro or Max plan
credentials ([Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview)). What they
do allow, and what feels the same to the person, is the other direction: **Settings → Use your
subscription** adds openGym to the Claude, ChatGPT or Gemini app as a connector
([MCP_REMOTE.md](MCP_REMOTE.md)), so the assistant on their own plan reads their training and
writes routines with openGym's tools. That needs no Coach provider at all, only `MCP=on` and an
address the internet can reach.

### Your ChatGPT plan (preview)

`COACH_CHATGPT_PLAN=on` in `.env` adds **ChatGPT plan (preview)** to the admin card. It uses
OpenAI's Sign in with ChatGPT with plan usage, which OpenAI documents for open-source and locally
hosted apps ([siwc/token-sharing-open-source](https://developers.openai.com/siwc/token-sharing-open-source)):
the Coach's requests then count against the admin's ChatGPT Plus or Pro plan (Plus shares one
five-hour limit across every app using it) instead of an API key.

1. Admin card → pick **ChatGPT plan (preview)** → **Continue with ChatGPT**. ChatGPT's page opens
   in your browser: sign in, name the agent (openGym), allow plan use.
2. It sends you to `http://127.0.0.1:1455/auth/callback?code=…`, which shows an error page. That is
   expected: the address is for programs on your own computer and your server cannot receive it.
   Copy the whole address from the address bar and paste it into the card, **Finish sign-in**.
3. The server exchanges the code (PKCE, no secret), checks the ID token against OpenAI's keys,
   requires the `chatgpt.tokens.use.direct` scope and files the session encrypted. **List models**
   shows what your plan may use; **Test the Coach**.

The session renews itself (the access token lives about an hour, the refresh token rotates and is
renewed once for jobs running together). Requests follow the preview rules: Responses API,
`store: false`, `stream: true`, no output-token ceiling or temperature, so the admin card's
**Max output tokens** does not apply. A usage limit comes back as a failed job that points at
[chatgpt.com/settings/usage](https://chatgpt.com/settings/usage), where per-app limits are set too.
**Remove** ends the session at OpenAI as well.

It is a personal credential like the setup token: it binds to the first profile that uses it,
and everyone else on the instance is refused rather than spending your plan. And it is meant for
your own instance: OpenAI asks paid or remotely hosted apps offering plan usage to other people
to [apply first](https://openai.com/form/sign-in-with-chatgpt-interest/). A public instance
should leave it off.

**Find Ollama or LM Studio** (Endpoint step) asks a fixed list of nearby addresses (the `ollama`,
`lmstudio` and `llama` compose services, the Docker host, this machine) on ports 11434, 1234 and
8080 for their model list, and offers what answers.

### With an API key (Anthropic, OpenAI, Gemini, compatible)

**1. Get a key** from the provider's own console. For a compatible endpoint, get the URL it
answers on instead, and a key only if it wants one.

**2. Connect it.** In the app: **Settings → Account → Admin dashboard**, the **AI Coach** card.

- Toggle the card on.
- Pick the provider chip.
- For a compatible endpoint, enter the **Endpoint** — `http://` or `https://`, no username or
  password in it, no query string. The host is written into the job log so you can see where
  jobs went. Paste the base the way the provider documents it: a bare host
  (`http://ollama.lan:11434`) gets `/v1` added, and a base that already carries its version
  (`https://openrouter.ai/api/v1`, Zhipu's `…/paas/v4`, Gemini's `…/v1beta/openai`) is used
  as it is. A base whose API has no version at all (Open WebUI's `…/openai` mount) works too:
  when `{base}/v1/…` answers 404, the app tries `{base}/…` and remembers which one answered.
- A gateway that demands extra headers gets them under **Extra headers**: one `Name: value`
  per line (e.g. opencode Go's `x-opencode-session`), sent with the list, test and job
  calls. `Authorization` and `Content-Type` are refused there — auth framing always wins.
- **Use an API key** → paste it. It is encrypted into `./data/coach.json` and is never shown
  again.
- **List models** asks the endpoint what it serves and turns the model field into a picker.
  Each provider has a starting default (it is in `api/coach/core/providers.js`, and it is a
  starting point, not a pin — names go stale, the list does not); the compatible endpoint has
  none, because it serves whatever you put behind it.
- **Test the Coach** — a real round trip with no user data anywhere near it.

The card says two things worth reading: which account is being spent, and — for these
providers — that jobs run no child process at all, so the privilege-drop line reads as not
applicable rather than as a problem.

**3. Use it.** Each person opens **Plan → Coach**, agrees to the consent screen — which lists
exactly what leaves the server, generated from the same module that builds payloads — and
answers a short intake, one question per screen: goal, experience, days per week, session
length, equipment, limitations. From then on the Coach is a chat. The answers are its first
message; while a job runs a typing bubble shows the elapsed time; the proposal arrives as a
card with a tab per routine and a reason under every change; free text below it asks for a
refinement, a button applies it. Coming back later, asking for a review of what was logged
since, or changing an answer all happen in the same conversation. Users cannot switch the
Coach off themselves — only the admin can, from the card above.

A key, a model and the account binding described below belong to the provider they were
entered for. Switching chips does not clear them: the Anthropic key is still there when you
come back from trying Gemini, and each chip shows a mark when it holds one.

#### Picking and changing models

The model field is never a guess: **List models** asks the endpoint what it actually serves.
For an Ollama box that means the admin decides what exists — `ollama pull` anything the
hardware can hold and it appears in the picker on the next refresh; nothing in openGym pins
you to a blessed list. The choice is remembered **per provider**, so trying a cloud model for
a week and coming back to the local one restores exactly what was set before.

#### Performance on a small box

The Coach's rules ride as a byte-identical system prompt, so a llama.cpp/Ollama endpoint can
keep them in its prefix cache and only ever re-process the payload — and the api warms that
cache itself at boot and every half hour, so the expensive first read happens off everyone's
clock. This only applies to a keyless endpoint. Once a credential is saved for the
OpenAI-compatible provider, the api leaves it alone — and a stored credential means the
endpoint is not a model on this machine: it is a hosted API or a gateway in front of one,
whether you point the base URL straight at the vendor or at the gateway. Either way every
request is billed, and the prefix cache is the vendor's, not ours to keep warm, so a ping
there spends money and warms nothing.
Measured on a 4-core, no-GPU VM with `qwen2.5:3b`: a review costs about **a minute**
warm, versus ~8 minutes before the cache and slimmer payload existed. Three things keep it
that way:

- `OLLAMA_KEEP_ALIVE=-1` and `OLLAMA_NUM_PARALLEL=1` on the Ollama side — an unloaded model
  takes its cache with it, and parallel slots split it.
- Give the container room. A ~3B model at Q4 lives happily in 4 GB; a 4B model squeezed into
  the same limit does not fail, it *thrashes* — weights fall out of the page cache and
  generation drops to ~1 token/s. On a 4–6 GB box, smaller and comfortable wins.
- The endpoint is sent a **JSON schema** with each request (structured outputs), so the shape
  of the answer is enforced while it is generated and the repair round is rarely needed.
  Servers that reject schemas get plain JSON mode automatically, then no JSON mode — the
  validator is the gate either way.

#### When a plan comes back cut off

Every answer has a ceiling on how much the provider may write, set on **Settings → Admin
dashboard → AI Coach → Advanced → Max output tokens**. It defaults to **0 = auto**: the
model's own output limit from models.dev (`limit.output`, or the provider's model listing),
capped at 32000 and at half the model's context window, or 16000 when the model is unknown. A
reasoning model — a DeepSeek V3/R1-class endpoint, or a "thinking" Gemini or OpenAI model —
counts its hidden reasoning against that same ceiling, so a `create` or `refine` can be cut off
even though the plan itself is short. If a job still fails with *"the answer was cut off at the
output limit"*, set a number (clamped to 1024–65536; it is also capped by the model's own output
limit so the provider never gets a 400 for asking for more than the model allows).

### With a runtime in the container (Claude Agent SDK, Codex CLI)

**1. Build the image that has an AI runtime in it.** The default image deliberately has none:

```bash
API_TARGET=coach docker compose up -d --build api
```

`--build` matters. With a prebuilt `image:` also set, compose would otherwise pull the default.

**2. Get a credential.** On a trusted machine where you already use Claude Code:

```bash
claude setup-token
```

On Windows, if Claude Code was installed with npm, PowerShell may refuse to run it ("running
scripts is disabled on this system"). Run `claude.cmd setup-token` instead, or use Command Prompt;
there's no need to change the execution policy.

> **Read this first.** Anthropic's terms only allow this token in Claude Code; using it here can get
> your Claude account limited. An API key (with Claude Max, Ultra or Team its monthly API credits
> cover it), or openGym as a connector inside Claude (Settings → Use your subscription), is the
> safe way. The option stays for owners who decide otherwise, and the admin card says the same.

Complete its normal browser sign-in and copy the token it prints. openGym never opens or handles
that flow — it only ever receives the finished token. (Claude also accepts an Anthropic API key
here, under the same chip; the setup token is the route for a Claude subscription.)

**3. Connect it.** In the app: **Settings → Account → Admin dashboard**, the **AI Coach** card.

- Toggle the card on.
- Pick the **Claude (Anthropic)** provider chip.
- **Add CLI token** → paste the token, and optionally label whose account it is (that label is
  what both the admin card and each user's Coach screen show when they name the account).
- **Test the Coach** — a real round trip through the provider with no user data anywhere near it.
  It reports the runtime version on success, and the provider's own error on failure.

The card also states two things worth reading before anyone uses it: whether jobs actually run
unprivileged, and which account is being spent.

**Effort (optional).** `COACH_EFFORT` in `.env` sets how much effort the model puts into each
job: `low`, `medium`, `high`, `xhigh` or `max`, the Agent SDK's `effort` levels. Unset, nothing
is sent and the model's own default applies; a value that is not one of those levels is ignored
the same way. A model that does not support the chosen level is downgraded by the runtime. Higher
levels take longer and spend more of the account, so on a slow model raise
`COACH_JOB_TIMEOUT_MS` with it. Restart with `docker compose up -d`.

**4. Use it** — as above.

> **On a multi-profile instance, read [Whose account pays](#whose-account-pays) first.** An API
> key is shared by every profile under the daily limits. A *personal* credential — a Claude Code
> setup token — binds to the first profile that spends it and **every other profile is refused**,
> by design: that is the right behaviour when one person's personal subscription is behind it.

### A debrief of one workout

**Review my last workout** (in the chat menu, or the chip above the composer) sends the Coach
one session — as logged, with the last three times the same routine was trained, the stall
picture for its exercises and four weeks of weigh-ins — and gets back a reading, not a plan: a
score out of ten, what went well, what to watch, and what to do next time, each item citing the
session's own numbers. A debrief cannot carry a change; an answer that tries is refused by the
validator rather than trimmed. The card is kept in the Coach's history like everything else.

### During a workout

**Ask the Coach** sits in every exercise's ⋯ menu while a workout runs (once the Coach is set up
and agreed to). Pick what is going on (*It hurts*, *Machine's taken*, *Short on time*, *Feeling
great*, *Running on empty*, *Something else*), add a word if you like, and the Coach answers with
up to six changes to the **unfinished part of that session**, as cards you tick:

| Change | What it does |
| --- | --- |
| `swap` | the sets left of the exercise go to another one (like for like: the same muscle first) |
| `sets` | how many sets are left of it: fewer drops the trailing open sets, more copies the last |
| `reps` | the target reps of its open sets |
| `weight` | its open sets −50 % to +10 %, rounded down to the active gym's plates or dumbbells, warm-ups re-aimed |
| `add` | another exercise, built the way an exercise added by hand is built |
| `skip` | drops what is left of it |
| `move` | do it next, or last (only one not started) |
| `rest` | its rest between sets, today |

It is a job kind of its own (`adapt`, `POST /api/coach/adapt`, `api/coach/prompts/adapt.md`) with
its own closed list, checked by `validateAdapt` against the session it was asked about: a change
that names a logged set, an exercise whose sets are all done, an id outside the library slice or
already in the session is refused and goes back for the one repair round. Nothing changes until
you apply; applying (`frontend/src/lib/coach-adapt.js`) touches only rows not yet done, never the
routine, and finds each exercise again first, so a change for an exercise the session has moved
past is greyed out instead of landing on whatever now sits at its index. The proposal names the
session it belongs to; once that workout is finished it can only be dismissed. Every answer keeps
a line in the Coach's history. Changes are flat scalar fields rather than one `after` of many
shapes, so a provider that closes every object for a strict schema (#804) can still write them.

The running session is sent the way a question sends it (`today`): exercise ids, targets and the
sets' numbers, no notes, no media, and never the form videos of a set.

### Warm-ups and programmes

A review can now also:

- set how an exercise warms up (`warmup`: Auto, the app ramping from the work weight by load; a
  block of its own as shares of the work weight; or none), which the app rounds to the gym's
  plates itself;
- write a multi-week **programme** over the plan's routines, or revise the one you have
  (`programme`: per week a deload, a week-wide RPE, or %1RM and RPE targets per exercise). A new
  programme is saved under Plan → Programmes and starts when you start it.

Both are undone by **Undo the Coach's changes** like everything else.

Every `why` on a change to progression or volume is asked for in plain words ("you will add a
rep each session until 12, then the weight goes up"), and the card shows the app's own line for a
progression rule under it, so "double progression" is never the whole explanation.

### What the Coach reads, besides the plan and the log

All built in `api/coach/core/context.js` and `payload.js`, by name, bounded, and small:

- `muscles`: work sets per target muscle over the last 7 days, the 4-week weekly average, the
  last 72 hours and days since it was trained (weekly volume and recovery);
- `gym`: the active gym's equipment, plate sizes and dumbbells (sizes, never the gym's name);
- `challenges`: this month's three goals and which are done;
- the warm-up choice of every exercise and the warm-up setting (`meta.warmups`);
- `plan.programmes`: the six most recent programmes and which one runs, in which week;
- body weight as one value per day, as Settings → Daily weigh-in value picks it, with how many
  weigh-ins the day had;
- `rotation`: the routine loop and what is next, when the plan runs as one.

Three more, each with its own switch under **Coach menu → What the Coach sees** (and on the
consent screen), stored as `S.coach.share`:

| Switch | Default | What goes |
| --- | --- | --- |
| Strength trends (`records`) | on | estimated 1RMs (Epley, work sets of 1-12 reps) of the ten most trained lifts: best, best of the last 4 weeks, of the 8 before, the trend |
| Body measurements (`measurements`) | on | per field, the latest value and the one about eight weeks earlier (not blood pressure) |
| Health (`health`) | **off** | daily check-ins of the last 14 days, the phone's vitals summary (sleep, resting heart rate, HRV, steps: latest and usual; sent with the question, never synced) and the latest blood pressure |

Reviews and chat questions read them; a new plan and a debrief do not. Consent version 3 asks
everyone once more, because these are new.

### What the Coach can do from the chat

A chat answer may carry **actions** (`api/coach/core/ask-actions.js`). Nothing is written until
you say yes, and the plan-shaped ones go through the same validators as everything else:

- new routines (up to four, with weekdays): "make me three full-body routines with only bodyweight
  and a pull-up bar" comes back as the plan card, added next to your routines, the week only if
  you tick it;
- swaps, sets/reps/seconds and weekdays on routines you have come back as the review card, with Undo;
- a one-off workout for today (started on a tap), start a routine now, remember a note (into the
  Coach profile's notes), add an exercise of your own (the app's own form opens, prefilled),
  show an exercise card, import a routine from the library: cards under the answer.

Catalogue ids only, checked against your equipment. A question gets a library slice to pick from
(only exercises that need nothing, when it asks for bodyweight).

### The question's tool loop (ask and adapt)

A `review`, a `create`, a `refine` and a `debrief` stay one prompt and one answer: they read a
bounded payload and answer in one shape. A question in the chat (`ask`) and a mid-workout ask
(`adapt`) can let the model look things up for itself, on the providers with native tool calling
(Anthropic, OpenAI, Gemini, OpenRouter — not the CLI runtimes, MiniMax, a generic compatible
endpoint, or a request with web research on):

- the tools are **read-only** (`api/coach/core/tools.js`) and follow the names and meanings of
  the mcp server's read tools: `list_workouts`, `get_workout`, `estimate_1rm`, `muscle_balance`,
  `list_routines`, `get_routine`, `get_week_plan`, `get_programme`, `get_bodyweight`,
  `get_measurements`, `search_exercises`, `list_favourites`;
- the tools read only inside the consent window: the same **12 weeks or 60 sessions** the
  review payload is built from (and the last 28 days of weigh-ins, with body measurements
  bounded to the same 12 weeks);
- the profile is re-read before every provider request and every tool call: switching a
  category off under "What the Coach sees" stops the running loop before the next request, and
  an unreadable profile stops it rather than using the stale snapshot;
- the model decides which to call and how often, up to **five tool rounds** per answer (up to
  six calls each); at the cap (or when it gives its final answer) the answer is judged by the
  same `validateAsk` / `validateAdapt` as before, with the same single repair round;
- no write tool exists in the loop: a change still reaches the app only as a proposal you
  confirm (`ask-actions.js` / the review change types), and the validator stays the security
  boundary;
- the whole loop shares the job's timeout, and the caps are unchanged (10 runs a day per
  profile, one job at a time, ten minutes). The daily cap counts runs, not provider calls: one
  ask/adapt run can make several provider calls — the conversation summary (one call per
  `SUMMARY_INPUT_TOKENS`-sized group of older turns, usually one), up to five tool rounds, the
  final answer and one repair (so eight calls when the summary takes one group).

### The conversation

A question's chat (`ask` and the mid-workout `adapt`) is read as append-only messages: the
lifter's own turns and the Coach's answers (`text`, `nochange`) travel ahead of the payload, in
order, with no six-line cut. The budget is in estimated tokens and comes from the model's own
context window where it is known — Gemini's `inputTokenLimit` and OpenRouter's `context_length`
from the model list, Anthropic's `max_input_tokens` when its list carries it, then the
models.dev catalog (fetched when the admin switches the Coach's provider in the admin card,
into `./data/models-dev.json`; `COACH_MODELS_URL=off` disables the catalog and ignores any
cached copy), then a static table by
model family, and a conservative 32k default — minus
the configured output ceiling, the rules, the tool definitions and the payload; capped at 10k
tokens for the conversation (`api/coach/core/context-window.js`, `api/coach/models-catalog.js`).
An instance with no internet keeps the last catalog copy, or the built-in table. Only when the
conversation outgrows that budget is the
oldest stretch compressed: in the agent loop the model writes a short summary of it first
(`api/coach/prompts/summary.md`, one call per group of older turns on the same provider inside
the same job, in the lifter's language, each group folding in the summary so far), and the
newest turns stay verbatim (`api/coach/core/conversation.js`). The live consent check runs
before every summary group as it does before every other provider request.
If that call fails, a plain per-line digest stands in so the answer still runs. The synced chat
log keeps the last 200 lines (it was 40);
the 256 KB namespace guard still trims from the oldest if a profile ever outgrows it. Providers
without tool calling (and web research) get the same conversation as text ahead of the payload
in their single prompt, with the plain digest when it is over the default 6k-token budget.
Reviews and plan jobs still carry the short `conversation` list in the payload, as before.

### Routines library

The Coach can suggest routines from a library: the built-in starter plans, and community routines
from an index the **app** reads (default `https://opengym.ch/routines/index.json`, set on the
admin card under Advanced, `off` for none; cached a day, simply absent when it cannot be read).
The few entries that match a question go along with it. Format: [ROUTINES_LIBRARY.md](ROUTINES_LIBRARY.md).

### Web research

Off by default, twice: the admin allows it (Advanced → Web research) and each person switches it on
under **What the Coach sees**; on the phone with your own key only the second. Then a chat question
may use the provider's own search tool: Anthropic's web search server tool (at most three searches
an answer), OpenAI's `web_search` tool through the Responses API, Gemini's Grounding with Google
Search, OpenRouter's web plugin. Compatible endpoints and MiniMax have none. The pages it used are
shown under the answer as links. Most providers bill searches on top of tokens.

### Streaming and time

Every provider is asked for a streamed answer (#1035), so a thinking model keeps bytes flowing
and a NAT, a CDN or a phone on mobile data does not drop the connection while it thinks. An
endpoint that refuses `stream` is asked once more without it, and remembered. A connection that
still drops says so ("dropped while the Coach was thinking", class `cutoff`) instead of
"couldn't reach".

### Comparing with others on the instance

Off unless the admin turns it on (**Settings → Account → Admin dashboard**, the **AI Coach** card →
**Advanced → Let people compare with each other**), and then still off for each person until they
opt in themselves (**Compare with others here → Include me** in the Coach chat). The trade is
symmetric: a profile that does not share sees nothing.

What is shown is coarse on purpose — a median across everyone sharing for sessions per week and
for the best estimated 1RM per exercise, next to the person's own number, plus where they rank.
An exercise appears only when three or more people train it, and nothing appears at all until
three people share. Never a name, a body weight, a date or a single session. The same compact
medians (always in kilograms) ride along in the payload of a review or a debrief when both
switches are on, with the prompt told to use them for perspective only. The opt-in lives in the
server's own per-profile record, not in synced state, so a stale device cannot flip it back on;
switching it off removes the person from the next computation immediately.

## Whose account pays

This is the first thing to settle, because it decides what the rest of the feature is allowed
to be. The Coach spends a real provider account, and there are two shapes:

| Mode | Credential | For |
| --- | --- | --- |
| **instance** | one account, stored encrypted in `coach.json` | the single-profile instance most people run |
| **profile** | one account per profile, in its own `coach-auth-<uid>.json` | anything with more than one profile |

In instance mode it depends on what kind of credential was pasted:

- **An API key** (Anthropic, OpenAI, Gemini, an OpenAI-compatible endpoint) is shared by every
  profile on the instance. It is metered, issued for exactly this kind of use, and the daily
  limits in the admin card are what bound what it can spend. This is the shape a household or a
  small gym wants.
- **A personal credential** — a Claude Code setup token or an OAuth login — **binds to the first
  profile that spends it**. Any other profile is refused:

> This instance is configured with a single shared account. Ask your admin to enable
> per-profile sign-in.

No job runs. That is a refusal, not a warning, on purpose — a warning moves the decision onto
whoever clicks past it, and the decision is about spending somebody else's personal
subscription. It is the same posture the payload allowlist takes.

**The instance owner is responsible for their provider's terms.** openGym does not interpret
them on a self-hoster's behalf; it makes the shape that doesn't need the interpretation
available, and refuses the shape that does.

A profile credential lives in its own file, `0600`, never in `state-<uid>.json` — profile state
syncs across devices and travels in the user's JSON export, and a credential that rides along in
a backup is the same class of mistake as a token inside the directory the README tells you to
archive.

## What actually leaves your server

`api/coach/payload.js` is built as an allowlist: every field is copied in **by name**, nothing
is spread and nothing is passed through, so a field added to the state blob next year cannot
ride along by accident. The five categories it can send — the same list the consent screen
renders from, so the screen cannot drift from the payload — are:

| Category | What it covers |
| --- | --- |
| `plan` | routines, exercises, sets/reps, schedule, progression settings |
| `training` | logged sets, targets, effort ratings, durations, PRs, session notes and the notes on single sets in the review window |
| `bodyweight` | weigh-ins in the window and your goal weight |
| `profile` | the intake answers you gave the Coach, including any limitations |
| `cohort` (optional) | only with comparison on and your own opt-in: anonymous medians from the other people sharing — never their data, and never yours to them beyond the same medians |
| `prefs` | unit, language, effort scale |
| `records`, `measurements`, `health` (switchable) | see "What the Coach reads" above; health is off until switched on |

### Asking before it goes

Before the first request that would send anything to an AI provider, the app asks once: a sheet
that names the provider (OpenAI, Anthropic, Google Gemini, or the host of a compatible endpoint),
lists what goes there (the categories above plus whatever you type to the Coach) and says whether
it goes straight from the phone with your key or through your openGym server to the provider its
admin picked. "Not now" sends nothing. The intake's own consent screen names the same provider
and list, so agreeing there counts as this yes and a first-timer is asked once. The answer is kept on that device, per provider and host
(`frontend/src/lib/coach-consent.js`), so pointing the Coach somewhere else asks again; the Coach
menu's **AI data sharing** (and Settings → AI Coach on the phone) lists what was allowed and takes
it back. Switching on automatic reviews asks too, and withdrawing the server's provider switches
them off. The provider and host they were switched on for is kept in the synced profile
(`coach.cadenceFor`): when the admin points the Coach somewhere else, the server stops running them
for that member, and the app asks again the next time they open the Coach (a no switches them off). The demo, and a model on your own machine or network (localhost, private and Tailscale
addresses, `*.local`/`*.lan`), never ask: nothing goes to a third party. `GET /api/coach/disclosure`
names the host for this, never the rest of the URL.

A review reads a training block, not a training career: the window is capped at **12 weeks or 60
sessions**. Your profile is identified by a stable pseudonym that is never the user id and never
reversible.

Excluded on purpose and permanently: **display name and user id, passkey and credential
material, push subscriptions, invite data, theme and appearance settings, and every other
profile's everything.**

## Bodyweight and per-side work

Upstream v1.2.4 taught the app that a push-up carries no load and a lunge is logged as a total
across both sides. The Coach has to know the same things, because on a bodyweight exercise
`weight` means *added* load and is `0` on a perfectly good session — so every load-shaped signal
reads flat. A Coach that couldn't see this would look at a working push-up progression and
propose adding weight to a push-up.

So the payload carries `bodyweight`, `side` and `repsMax`, the session reader carries the set
count (the dimension bodyweight work grows once reps hit their ceiling), and the prompts say
that reps and then sets are the progression, and that per-side targets step in twos.

The server re-implements three reading rules the frontend owns — `modeOf`, `isBw`, `isPerSide` —
because the api image has no build step in common with the frontend. `coach-parity.test.js`
pins them against the originals over a table of configs, so the copies cannot drift silently.

## What comes back, and what it is allowed to do

The prompt asks for a shape and the model usually obliges. `api/coach/validate.js` is where
"usually" stops mattering, and it — not the prompt — is the security boundary. Nothing reaches
you that has not:

- **matched the closed list of change types.** Twenty of them, each with an apply
  implementation on the client to match. A hostile note in your own free text can talk a model
  into saying anything at all; it cannot invent a change type, and a change type that is not on
  the list does nothing. There is no default case anywhere.
- **resolved against the real exercise library.** An id nobody has invalidates the whole
  proposal rather than being quietly dropped into a plan that renders blank the first time you
  train it.
- **hit something that exists.** Every target names a routine in your plan, and anything about
  an exercise names one that is actually in that routine.
- **cited its evidence.** A change with no `why` is refused.

A rejected answer gets **one** repair round, with the errors handed back verbatim. Two failures
is a provider problem rather than a prompting problem, and a retry loop against a paid account
is a bad way to find that out.

A job is given ten minutes by default, enough for a hosted thinking model (every answer is
streamed, so a long think keeps the connection alive instead of looking idle to a NAT, a CDN or
a phone on mobile data, #1035). A model running
on a CPU behind the compatible endpoint can need more — with a warm cache a 3B model answers
in one to a few minutes depending on the CPU (an old 4-core box manages ~12 prompt tokens/s;
a modern one several times that), but the first job after the model loads pays the full
prompt once — so
`COACH_JOB_TIMEOUT_MS` in `.env` raises the budget (never below one minute); the api's own
HTTP client waits as long as the job, and the chat says "this can take a while" rather than
promising minutes when the endpoint is a local one. The phone's BYOK mode does the same on
its own: a cloud API gets 10 minutes there and a local endpoint 25. An endpoint that refuses a
streamed request is asked once more without `stream` and remembered.

The Coach may only touch **routines, the week and programmes** (and, during a workout, the
unfinished part of that one session, when you apply it). Your training log, your weigh-ins and your
settings are not reachable from any change type that exists.

Applying happens **on the client**, not the server — ordinary local editing, so it works
offline, syncs like everything else, and stays reversible without the server knowing. Every
apply takes a snapshot of `{routines, week}` first, so one tap puts the plan back; workouts are
deliberately untouched by a revert, because the log is what happened. A change-set is
all-or-nothing: a failure part-way through discards the whole draft rather than leaving a
half-applied proposal.

Proposals carry a fingerprint of the plan they were computed against. If the plan has moved
since — you edited it on another device, or changed by hand the exact thing a change is
about — that change is shown greyed out with the reason, and cannot be applied. Silently
overwriting an edit you made yourself would be the worse failure.

## Isolation

This section is about the two providers that run a runtime inside the container. The HTTPS
providers run nothing: a job is one `fetch` from the api process, the adapter says so
(`spawns: false`), and the gate below asks the adapter rather than assuming — so an instance on
a host with no `coach` user still gets the Coach through an API key, and is only refused the
runtime-backed providers. The admin card reports "this provider runs no child process" in the
place it would otherwise report the drop.

For Claude Agent SDK and Codex jobs run as an unprivileged `coach` user that cannot read the files holding secrets, with an
environment built from nothing rather than filtered from the parent — no `RP_ID`, no
`ADMIN_UIDS`, no VAPID material.

That privilege drop **fails closed**: on Linux, if it cannot be performed, no job is enqueued
and the admin card says so. It used to fail open — it only engaged when the server ran as root,
so adding an ordinary `USER` line to the Dockerfile, for unrelated hardening reasons, would have
quietly left the runtime inheriting the server's uid. A control that switches itself off during
somebody else's refactor is one you find out about late.

The secrets are locked file by file — `secret`, `db.json`, `coach.json` at `0600` — rather than
by sealing `./data` with a blanket `0700`. The directory is a host bind mount and the container
runs as root, so sealing it lands on the host as root-owned and unreadable, and anything else
the owner runs against their own data directory gets `EACCES`.

## You only carry the AI runtime if you ask for it

The HTTPS providers need none, and run on the `default` image below — so as of this release
the `coach` target is only for an owner who specifically wants the Claude Agent SDK or the
Codex CLI. Everything else in this section is about those two.

`api/Dockerfile` builds two targets from one file:

- **`default`** — what every instance has always had. `npm ci --omit=optional` skips the Agent
  SDK and its platform runtime entirely, so an owner who never wanted the Coach ships none of it.
  Around 158 MB.
- **`coach`** — the same image plus `@anthropic-ai/claude-agent-sdk`. Around 455 MB.

```
docker build --pull --target coach ./api          # or:
API_TARGET=coach docker compose up --build api
```

The SDK sits in `optionalDependencies`, and its runtime ships as a per-platform package — this
base is Alpine, so the lockfile resolves `linux-x64-musl` / `linux-arm64-musl`. That resolution
is the sort of thing that only fails on somebody else's machine, so CI builds **and runs** both
targets: the default one has to boot and serve `/api/config` with the SDK genuinely unimportable,
and the coach one has to report a runnable SDK through the same `check()` the admin card renders.

An absent runtime is an ordinary state, not a crash: the adapter imports the SDK lazily, `check()`
says it is missing, `isConnected()` goes false, and `/api/config` carries no `coach` key at all.

Both targets create the unprivileged `coach` user. That is not a Claude-specific detail — the
privilege drop fails closed, so without that user *every* job is refused, including the fixture
provider that exists precisely so the loop can be walked before an account is connected.

## What the model is allowed to do

The Claude provider runs through the Agent SDK rather than a hand-rolled CLI call, because the
SDK exposes the switches that matter and brings its own matching runtime. Four of them are the
reason it can be trusted next to your `./data`:

| Option | Effect |
| --- | --- |
| `tools: []` | Disables **all** built-in tools — no Read, no Bash, no Grep. The model has no filesystem tool at all, however it is prompted. |
| `settingSources: []` | No user/project/local settings file is loaded, so nothing on the host can widen the line above afterwards. |
| `skills: []` | Same, for skills. |
| `strictMcpConfig` | No MCP server can arrive from ambient configuration. |

They are exported as one frozen object and asserted by value in `adapters.test.js`, so
re-enabling one is a red build rather than a quiet capability grant.

The credential reaches the model process as an environment variable and by no other route. The
job environment is built from nothing rather than filtered, and the SDK's `env` option *replaces*
the child environment rather than extending it — so `RP_ID`, `ADMIN_UIDS` and the VAPID keys
cannot reach it by inheritance even by accident.

## Where a credential lives

Everything a provider owns — its credential, its model, and in instance mode the profile its
credential bound to — is stored **per provider** in `coach.json`, so switching providers never
throws a key away. An instance upgraded from an earlier build, where the file held one flat
credential and one model for whichever provider was selected, has them lifted onto that
provider the first time the new server reads the file. This is one-way: a downgrade will not
read the maps back, and costs one paste of the key.

Three shapes, because the providers work differently:

- **The HTTPS providers** hold an API key, encrypted with the instance secret into
  `coach.json`, and hand it to the request as a header — `x-api-key`, `Authorization: Bearer`
  or `x-goog-api-key`, never a query parameter, so it stays out of proxy logs and error
  messages. It is inside `./data`, so it *is* in the documented backup; without `./data/secret`
  the blob is undecryptable, which is the same protection every other credential there has.

- **Claude** takes its credential on the environment, so nothing is written to disk beyond the
  encrypted blob in `coach.json` — it reaches the model process as `CLAUDE_CODE_OAUTH_TOKEN` (or
  `ANTHROPIC_API_KEY`) and by no other route.
- **Codex** keeps a refreshable sign-in cache of its own, so it needs somewhere durable to write.
  That is `./coach-auth`, mounted at `/coach-auth`, owned by the `coach` user, mode `0700`.

`./coach-auth` is a **sibling of `./data`, never a folder inside it**, and that placement is the
whole point. §5 of `docs/SELF_HOSTING.md` tells owners to back up with `tar czf … data/`.
Anything under `./data` is therefore in every backup archive people are instructed to produce —
and unlike workout history, a refresh token keeps working after that archive is copied to a
laptop or a cloud drive. Keeping the cache outside `./data` is what lets the backup instructions
stay true about what they capture.

Per-profile credentials follow the same rule for the same reason: they live in
`coach-auth-<uid>.json` at mode `0600`, never in the synced state blob, so they cannot ride along
in a device sync or in a user's own JSON export.

## On the phone

The App-Store build has no server of its own, so the Coach there is a choice made in
**Settings → AI Coach**, and until it is made nothing AI-related is loaded at all:

- **Use my self-hosted openGym.** Pair the phone with your instance (the same pairing flow as
  syncing — **Settings → Account → Pair the mobile app** on the site, then the address and code on the
  phone). A paired phone is an ordinary profile: the Coach runs on your server with whatever
  provider the admin configured, under the rules above, and nothing on the phone changes. The
  one thing the server cannot do is push to the app, so a suggestion its automatic review left
  is announced by the app itself, once, when it next comes to the foreground.
- **Bring my own API key.** The phone calls Anthropic, OpenAI, Gemini or a compatible endpoint
  directly, with a key you paste. It runs the same payload allowlist, the same validator and
  the same single repair round as the server, in the app. The key is kept in the platform's
  secure storage — Keychain on iOS, the Keystore-backed store on Android — and never in the
  app's state, so it cannot ride along in a backup, an export or a sync. You pay: the screen
  says which host each request goes to and what leaves the device before you choose. An
  **Advanced** section on the same screen is the phone's admin card — since there is no
  instance, you are the admin: the daily cap (0 for no limit), the output-token ceiling a
  reasoning model needs raised, and the maximum message length, with the same ranges the
  server clamps to.

  Automatic reviews (weekly, or after every few workouts) run on the phone too, by the server's
  rule (`api/coach/core/due.js`), but only while the app is open: there is no server to run them
  and an app does not run JavaScript while it is closed. So a review that is due runs right after
  the workout that completes the count, or on the first open after the weekly slot, and says
  something only when it has a suggestion. Up to v1.4.2 nothing ran them on a phone at all.

  A compatible endpoint on the **home network** can be plain `http://` here (#913): a private
  IPv4 address (`192.168.x.x`, `10.x.x.x`, `172.16.x.x` to `172.31.x.x`), Tailscale's `100.x`
  addresses, `localhost`, a `.local` name, a single-word host name, and private or link-local
  IPv6 (`fd…`, `fe80…`). Anything else, any address on the internet, has to be `https://`: the
  key and your training data ride in the request. The check is in
  `api/coach/core/providers.js` (`phoneMayCall`) and runs on every request, not only in the
  setup screen, because Android can only allow unencrypted traffic for the whole app
  (`network_security_config.xml`), while iOS allows it for local addresses only
  (`NSAllowsLocalNetworking`). A name like `ollama.lan` is not one of those: use the model's IP
  address or `.local` name, put HTTPS in front of it, or use the first option, whose server
  Coach reaches any `http://` model on its own network. In a browser there is no own-key Coach:
  an `https://` page may not call `http://` addresses, so the web app always uses the server's.

## Off is really off

`COACH_DISABLED=1` forces the Coach off everywhere regardless of what is stored — the fleet
operator's kill switch. With the Coach off, `/api/config` carries no `coach` key at all, so no
Coach UI exists anywhere in the client.

## Health

The Coach programs training; it does not practise medicine. It is told never to diagnose, to
stay conservative when someone describes pain rather than soreness, and to recommend a
professional. **It is not a doctor or a physiotherapist. If something hurts, ask one.**
