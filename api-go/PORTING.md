# Porting api/ (Node) to api-go/ (Laravel for Go)

Read this whole file before writing code. Many agents port modules at the same time in one
checkout, so the rules about which files you may touch are strict.

## The goal

`api-go/` is a drop-in replacement for `api/`: same HTTP contract, same environment variables,
same files under `DATA_DIR`. The web app, the Android and iPhone apps, the watches and every
existing `./data` folder must keep working when the Node server is swapped for this one. So:

- **The JavaScript is the specification.** Port behaviour exactly: status codes, error strings,
  JSON field names, header names, cookie formats, file names and file formats, timing rules,
  limits, env var names and defaults. When unsure, read the JS again and its tests in `api/test/`.
- Keep the important "why" comments, shortened. Code reads like its source: same function names
  (PascalCase when exported), same order, so a reviewer can put the two side by side.
- Do not add features, options, abstractions or "improvements". Do not drop behaviour either; if
  something truly cannot be ported (a Node-only API), say so in your report.

## Layout

```
api-go/
  core/        shared: env, DATA_DIR, db.json, state files, sessions, origin check, JSON helpers
  routes/      routes.All wires every package's Routes (the coordinator edits this, not you)
  bootstrap/   Laravel options (coordinator only)
  serve/       serve.Run(routes...) starts a server; used by main.go and by your dev server
  tests/       tests.New / tests.NewWith build the app for Go feature tests
  <package>/   one directory per ported unit (yours is named in your task)
```

Go module name: `app` (imports look like `app/core`, `app/syncstamps`). Go 1.27 (downloaded
automatically by the go command). Framework: Laravel for Go, `go.laravel.com` v0.2.0. Its docs are
in the module cache: `go list -m -f '{{.Dir}}/docs' go.laravel.com` (routing.md, requests.md,
responses.md, middleware.md, testing.md). The `.agents/skills/` folder has Laravel's own notes.

## What you may touch

- **Only files inside your own package directory** (named in your task), plus a dev server under
  `<yourpkg>/devserver/main.go` if your task has routes.
- **Never edit** `core/`, `routes/`, `bootstrap/`, `serve/`, `tests/tests.go`, `go.mod`, `go.sum`,
  another agent's package, or anything under `api/` or `frontend/`.
- **No new dependencies, no `go get`, no `go mod tidy`.** Use the standard library, `go.laravel.com`
  and the pinned libraries in `deps/deps.go`: `github.com/go-webauthn/webauthn` (passkeys),
  `github.com/SherClockHolmes/webpush-go` (Web Push), `github.com/anthropics/anthropic-sdk-go`
  (the Claude API), `golang.org/x/crypto` (scrypt and friends), `golang.org/x/text` (Unicode
  normalization, NFKC/NFD).
- If you need something in `core/` or another package that is not there, or a dependency, do not
  work around it with a copy: write it under **NEEDS** in your final report, and if you must,
  keep a small private stand-in in your package marked `// shortcut: stand-in for <what>, until <who> lands`.
- Build and test **only your own package**: `go build ./yourpkg/... && go vet ./yourpkg/... &&
  go test ./yourpkg/...`. `go build ./...` may fail because of another agent's half-done work;
  that is not yours to fix. Run `gofmt -w yourpkg/` before you finish.

## How the code looks

- **Data is decoded JSON**, as Node holds it: `core.Obj` (map[string]any), `core.Arr` ([]any),
  float64, string, bool, nil. Read with `core.Str`, `core.Num`, `core.Bool`, `core.Sub`,
  `core.List`, `core.Records`, `core.Truthy`, `core.Text`; write with `core.Marshal` (JSON.stringify:
  no HTML escaping) or `core.MarshalIndent`; deep copy with `core.Clone`. Typed structs are fine
  for a module's own internal values, but anything that is read from or written to a file or the
  wire stays `core.Obj`, so unknown fields survive.
- **The event loop is `core.Mu`.** Node runs one handler at a time between awaits, and the JS
  relies on it everywhere. Every route registered with `core.Handle` already runs holding `core.Mu`.
  Do not add your own mutex for `core.DB`, state files or module maps. Where the JS `await`s
  something slow (an outbound HTTP call, a child process, a long disk stream), wrap that wait in
  `core.Yield(func(){ ... })`, and re-read anything shared afterwards. A timer or goroutine that
  starts outside a request takes the lock with `core.Locked(func(){ ... })` (`setInterval` becomes
  a `time.Ticker` goroutine started from `core.OnStart`).
- **Time**: `core.NowMs()` is `Date.now()`.
- **db.json** is `core.DB`: `core.Users()`, `core.UserByID`, `core.Table("creds")`, `core.SetTable`,
  `core.Append`, then `core.SaveDB()`. Admin and owner: `core.IsAdmin`, `core.IsOwner`, `core.OwnerID`.
- **State files**: `core.StateFile`, `core.ReadState`, `core.ReadStateStrict` (returns
  `core.ErrUnreadable`), `core.ReadStateCached`, `core.ForClient`, `core.WriteState`,
  `core.EvictState`, `core.RunStateWriteHooks`. Other files: `core.Path(...)` under DATA_DIR and
  `core.AtomicWrite` (durable.js) for every write.
- **Env**: `core.Env`, `core.EnvOn` (`/^(1|true|yes|on)$/i`), `core.EnvNotOff`, `core.EnvOr`,
  `core.EnvNum`; the server.js settings are already read into `core.DataDir`, `core.Origin`,
  `core.RPID`, `core.SessionDays`, `core.Trainers`, ... (core/config.go). Read env at start
  (`core.OnStart`) or per call, never at package init (tests set it per test).
- **Startup**: work that server.js does at boot (load a file, start a timer) goes in
  `func init() { core.OnStart(func() error { ... }) }` in your package.

## Routes (packages with HTTP routes)

```go
package watch

func Routes(route *routing.Router) {
	core.Handle(route, "POST /api/watch/pair", pair)
	core.Handle(route, "GET /api/watch/box", box)
}

func pair(r *web.Request) *web.Response {
	u, res := core.RequireUser(r) // 401 {"error":"not signed in"}
	if res != nil {
		return res
	}
	body, err := core.ReadBody(r, false) // server.js readBody: 413/415/400 exactly as Node
	if err != nil {
		return core.Fail(err)
	}
	...
	return core.JSON(200, core.Obj{"ok": true})
}
```

- `core.Handle(route, "METHOD /path", h)`: the route key is server.js's table key. Path values use
  Laravel's `{name}` syntax, read with `r.PathValue("name")`; check their format in the handler
  exactly as server.js's regexes do (a mismatch is the JSON 404 `core.NotFound(r)`).
- `core.Handle` already does the origin check (CSRF), `core.BeforeHandler` hooks, the lock, and
  turns a panic or `core.Fail(err)` into the right answer. Return `&core.HttpError{Status, Message}`
  for a caller mistake, `&core.APIError{Status, Body, Headers}` for an error with its own body.
- Answers: `core.JSON(status, obj, headers...)` (always `Cache-Control: no-store`, like server.js
  json()), `core.Err(status, msg)`, `core.WithCookies(res, core.SessionCookie(u, 0))`.
  For a non-JSON answer build `&web.Response{Status, Header, Body}`.
- Sessions: `core.SessionOf(r)`, `core.ReadSession(r)`, `core.RequireUser`, `core.RequireAdmin`,
  `core.RequireOwner`, `core.MakeSession`, `core.SessionCookie`, `core.ClearCookie`.
  Add a CSRF-exempt key in `init()` with `core.CSRFExempt["POST /api/x"] = true` only if
  server.js lists it.
- Do not edit `routes/routes.go`; the coordinator wires your `Routes` in when you are done.

## Tests

- **Library packages**: port the JS unit tests of your module from `api/test/` to Go `_test.go`
  files in your package. Same cases, same expectations. Table-driven is fine.
- **Packages with routes**: two kinds of check.
  1. Go feature tests in your package: `c := tests.NewWith(t, env, yourpkg.Routes)` then
     `c.PostJSON(...)`, `.AssertStatus(...)`, `.AssertJSON(...)` (see `tests/feature/core_test.go`
     and Laravel's testing.md).
  2. The real acceptance test: the Node HTTP tests in `api/test/server-*.test.js` can start this
     server instead of node. Write `yourpkg/devserver/main.go`:
     ```go
     package main
     import ("app/serve"; "app/yourpkg")
     func main() { serve.Run(yourpkg.Routes) }
     ```
     then `go build -o yourpkg/devserver/devserver.exe ./yourpkg/devserver` and, from `api/`,
     `OPENGYM_SERVER_BIN=<absolute path to devserver.exe> node --test test/server-xyz.test.js`.
     Tests that need routes from other packages will fail on those; report which, and why.
     (`cd api && npm ci` once if `node_modules` is missing; do not edit the tests.)

## Packages that already exist (wave 1)

Read a package's API with `go doc app/<pkg>` (and `go doc app/<pkg>.<Name>`) before using it. Use
these packages; never re-port what they hold. `core.ISO(ms)` is `new Date(ms).toISOString()`, `core.JSNumber(n)` is `String(n)`,
`core.JSLen(s)` / `core.JSSlice(s, n)` are `s.length` / `s.slice(0, n)` in UTF-16 units: use them, never a copy.

| package | holds (JS source) |
|---|---|
| ratelimit | rate-limit.js, budgets.js (`NewBackoff`, `NewWindow`, `NewBudgets`, `BUDGETS`, `NewCodeGuard`) |
| password | password.js (`HashPassword`, `VerifyPassword`, `ErrBusy`, `PasswordProblem`, e-mail, reset codes) |
| passkeys | passkeys-store.js, verify-error.js |
| devicelink, consent, origin | device-link.js, consent.js, origin.js |
| tokens | tokens.js (`ScopeError`, `FindToken`, `MergeScoped`, ...) |
| watchrelay | watch-relay.js plus `ReadBox`/`WriteBox` |
| syncstamps | sync-stamps.js (`StampPut`, `ErrTooDeep`, `HighestStamp`, `StampEntry`) |
| queue, nudge | queue.js, nudge.js |
| nudgecopy, checkin, wrapped | nudge-copy.js, checkin-copy.js + checkin-reminder.js, wrapped-copy.js + wrapped.js |
| trainernotify | trainers/push-copy.js, trainers/notify.js |
| netguard | net-guard.js (`NewClient`, `NewOutboundClient`, `PushEndpointError`, `IPv6Groups`, `ErrBlocked`) |
| media | media.js (`Default()`, `Store`, `Receive`, `NewError`, `ErrClientGone`) |
| sharelog, roleclaims, adminsocket | share-log.js, role-claims.js, admin-socket.js + recover.js |
| scopes, permissions | trainers/scopes.js, permissions.js (`permissions.Org` interface) |
| oidc | oidc/jwt.js, oidc/provider.js |
| integrations | integrations/crypto.js, store.js, outbox.js |
| strava, nutrition | integrations/providers/strava.js, sources/nutrition.js |
| coachlib | coach/core library-data, library, glyphs, categories, starter-plans, routine-library |
| coachkit | coach/core schemas, prompt(s), system-prompt, failure, refine-changes, pending, plan-hash, due, streak, local-discovery, openrouter-oauth |
| coachhttp | coach/core/providers.js, coach/core/adapters/http.js (`Spec`, `New`, `Adapter.Invoke`) |
| coachrun | coach/adapters/spawn.js, coach/node-fetch.js, coach/handle.js, coach/chatgpt-plan.js |
| library | library/config.js, store.js, clean.js, metadata.js, the non-HTTP half of moderation.js (`Default()` store) |
| pushmessages | push-messages.js |
| orgstore | trainers/org-store.js (`OrgError` with `.APIError()`) |
| trainerops | trainers/projections.js, trainers/ops.js |
| oidc (more) | oidc/config.js (`ReadConfig`, `Gated`), oidc/accounts.js (`Decide`, `AccessOf`, `NameFor`) |
| oauth | oauth.js (the OAuth server for MCP clients; not its routes) |
| integrations (more) | integrations/events.js, calendar.js (`BuildICS`), providers/webhook.js, index.js (`Default()` hub, `*integrations.Error`) |
| coachvalidate | coach/core/validate.js, ask-actions.js |
| coachhttp (more) | coach/core/adapters/anthropic, openai, gemini, minimax, openrouter, compatible |
| coachconfig | coach/config.js |
| coachadapters | coach/adapters/: `AdapterFor(provider)` (index.js), claude.js (runs the Agent SDK through the embedded Node bridge claude-bridge.mjs, as the coach user), codex.js, chatgpt.js, the in-process fixture (fixture-cli.mjs). Adapter calls run with `core.Mu` released |
| coachpipeline | coach/core/pipeline.js (`AttemptOnce`, `Run`) |
| route packages | `Routes(route)` each: platform, datasync, devices, admin, oauthroutes, push, passkeyroutes, passwordroutes, session, integrations, trainers (+ routes.js helpers: `RolesOf`, `Guard`, ...), trainerdash, `app/oidc/routes` (package oidcroutes: `Forget`, `LogoutURL`, `ProviderProof`), mediaroutes, library |
| platform | server.js shared auth layer: audit (`core.Audit`, `AuditLines`, `AuditRetention`, `AuditIPMode`, `ClearAudit`), sign-in throttles (a BeforeHandler), presence + POST /api/activity, challenges, pairing codes (`NewPairing`, `TakePairing`, `DropPairings`), `UserNow`, `TokenAuth`, account helpers (`LoginTarget`, `ProveOwner`, `PasswordAttempt`, `NewPasskey`, `PasskeyStepUp`, `IssueRecovery`, `OIDCOnlyRefused`, `DataWritable`, `PublicUser`, ...) |
| datasync | server.js /api/data routes, `Commit` (commitState), `WriteAs` (writeStateAs), `StateSummary`, `NotePull` |
| services | the shared objects server.js builds once: `services.Org`, `ShareLog`, `Perms`, `Budgets`, `CodeGuard`, `Notify`, `Nutrition`, and the `SendPush` hook |
| coachpayload | coach/core/payload.js, context.js, parse.js (`Build`, `CanonicalPlan`, `ExtractJSON`, `ContractOK`, `SizeChars`). "Payload too large" is `SizeChars(p) > MaxPayloadChars` (UTF-16 characters, not bytes) |
| coachroutes, coachcadence | coach/routes.js (`Routes(route)`: the user routes and the admin card) and coach/cadence.js (`Start(deps)`, an `OnStart` tick every 60 s) |

`core.RemoveAccount(uid)` is server.js removeAccount (the users row, every package's part, save):
both delete routes call it.

Contracts these packages set (break one and the server deadlocks, races or leaks):

- **Locking.** Call these *with `core.Mu` released* (inside `core.Yield`): `media.Store.Receive`,
  `coachhttp.Adapter.Invoke/Check/Models`, the `oidc.Provider` methods, `password.HashPassword` /
  `VerifyPassword`, `coachrun.Run`, any outbound HTTP. Every other `media.Store` method, the
  `integrations.Store`/`Outbox` methods and all db/state helpers expect `core.Mu` *held*.
  `integrations.OutboxOptions.Deliver` runs holding `core.Mu` and must `core.Yield` around its
  network wait. `trainernotify.Config.SendPush` and the `adminsocket.Start` handler run on their own
  goroutines: wrap what they touch in `core.Locked`.
- **Outbound HTTP**: never `http.DefaultClient`. Web push uses `netguard.NewClient(timeout)`;
  everything else `netguard.NewOutboundClient(timeout, allowLan)`. `errors.Is(err, netguard.ErrBlocked)`
  means "never retry". Two exceptions keep plain fetch, as the JS does: the coach providers (an
  admin's compatible endpoint is usually plain http on the LAN; jobs pass `coachrun.FetchFor`) and
  the OIDC issuer.
- **Saving**: devicelink, watchrelay, tokens and passkeys change `core.DB` in place and never save;
  call `core.SaveDB()` where server.js calls saveDb().
- **No default arguments in Go**: pass `core.NowMs()` and TTLs explicitly where the JS defaults them.
  In option structs a zero value means the JS default (`sharelog.Options.KeepDays: -1` is "forever",
  which is what `SHARE_LOG_DAYS=0` maps to).
- **One of each**: one shared `ratelimit.Budgets`, one `sharelog.Log`, one `permissions.Permissions`,
  one org store, built at start (`core.OnStart`) and kept in a package variable.
- **Permissions flags**: `Flags()` returns `{"trainers", "adminDataView", "sharing"}`; only
  `sharing: false` turns sharing off.
- **Errors with their own body** are `*core.APIError` (`password.ErrBusy`, `media.NewError`), or
  typed errors you translate (`*tokens.ScopeError`, `*strava.Error`, `oidc.OidcError`).
- **Account removal**: server.js's removeAccount touches every feature. Each package that keeps
  per-user data (files, maps, rows of its own) registers its part in `init()` with
  `core.OnRemoveUser(func(uid string){ ... })`; the delete routes call `core.RemoveUserData(uid)`.
  The coach jobs store (coach/<uid>.json, its in-memory job count) registers its part the same way.
- **State writes**: a package that reacts to every saved profile document (media, integrations)
  appends to `core.StateWriteHooks` from `core.OnStart`; the writers call `core.RunStateWriteHooks`.
- **Hooks around a route**: `core.BeforeOrigin` runs before the origin check (OIDC-only sign-ups),
  `core.BeforeHandler` after it (the sign-in throttle).
- **Bodies**: `core.Handle` routes read their own body (the framework does not parse it first), so
  always go through `core.ReadBody`. A client that hangs up mid-body is `core.ErrClientGone`
  (`media.ErrClientGone` is the same value): just `return core.Fail(err)`, and Handle logs the one
  line server.js logs.
  `core.ReadBody` releases `core.Mu` while the bytes arrive (the `await readBody`), so state read
  before it may have changed after it, exactly as in Node: follow the JS order and re-read after.
  Never call it inside `core.Yield`.
  Every body has BODY_TIMEOUT_MS to arrive (serve). `core.AllowSlowBody(r)` lifts it to the half hour
  (the media upload, after its session and budget checks); `core.IdleBody(r, body, d)` cuts a body
  that goes quiet for d. A path with no route for its method is the JSON 404, never a 405.
- **Typed numbers**: a few config structs use `int` (`library.Config.Autohide`, `PerType`); convert
  before comparing with decoded JSON float64.

## Your final report

End with:

- **Files**: what you wrote.
- **Exported API**: every exported function and type with its signature, one line each. Later
  agents build on this.
- **Tests**: which JS tests you ported or ran, and the result (pass counts, any failure).
- **NEEDS**: changes needed in `core/` or other packages, or dependencies, with why.
- **Not ported**: anything left out, and why.
