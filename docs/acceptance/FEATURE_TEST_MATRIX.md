# Feature-to-test matrix

This is an interim traceability index, not a pass per component. `NOT RUN` means the full stated acceptance case has not been established even if relevant local tests pass. `BLOCKED` means an external prerequisite is missing. Source inventory below is lexical; feature flags determine actual route visibility.

| Feature | Surface | Existing tests | Status | Open evidence |
|---|---|---|---|---|
| First workout, sign-out, sign-in and restore with AI off | Onboarding → Plan/Library → Workout → History/Progress → Account | `starter-cards.e2e.mjs`, `guided-workout.e2e.mjs`, `cloud/account.e2e.mjs` exercise distinct slices | NOT RUN | No continuous fresh-user journey established across signed-in desktop and mobile; hosted BLOCKED |
| Initial navigation, Tour, Help, Learn | Home, Start, Learn, App Help | `beginner-tour.e2e.mjs`, `app-help.e2e.mjs`, `learn-ladders.e2e.mjs` | NOT RUN | Final browser shard totals pending |
| Identity and consent | Account, OIDC linking, signup, confirm, recovery, sign-in, sign-out, expiration, revocation | `cloud/account.e2e.mjs`, `cloud/logout-order.e2e.mjs`, API tests for OIDC/email/password/passkeys/refresh | BLOCKED | Actual hosted IdP, redirects and email delivery need a separate QA project; local tests do not substitute |
| Profiles, admin, deletion and preferences | Account, Settings, admin and session routes | `server-account-delete`, `server-config-session`, `server-admin-delete`, `server-first-user-admin` | NOT RUN | Local API suite exercises paths; UI/profile matrix and hosted isolation not complete |
| Exercise library | Library, muscle/equipment filters, detail guides, pictures, videos and demos | `exercise-guide.e2e.mjs`, `pictures.e2e.mjs`, `mannequin-demo.e2e.mjs`, catalogue checks | NOT RUN | No exhaustive media/fallback and performance result |
| Workout lifecycle | Workout, History, rest/timer, guided/superset modes, editing, repeated sessions, recovery and PRs | `guided-workout.e2e.mjs`, `workout-control-labels.e2e.mjs`, `workout-feedback.e2e.mjs`, workout model/finish/store tests | NOT RUN | Full create→save→edit/delete→reload and persistence journey not established |
| Plans and programmes | Plan, Routines, Programme edit, weekly schedules and substitution | `starter-cards.e2e.mjs`, `find-my-plan.e2e.mjs`, `routine-weekly-sets.e2e.mjs`, routine-library tests | NOT RUN | Fresh authenticated cross-device follow-through not established |
| Progress calculations | Stats, History, journal, check-in, body weight, measurement and media | progression, PR/1RM, measurements and history tests; `body-focus.e2e.mjs` | NOT RUN | Full independent fixture parity across dashboard, records, units and time zones not established |
| Optional add-ons and settings | Activity import, Nutrition/Hydration, Labs, sharing, Community, integrations | `ont-import.e2e.mjs`, `labs.e2e.mjs`, activity ownership tests, API library/trainers/integrations tests | NOT RUN | Feature flags and configured editions vary; not every mode has acceptance proof |
| Optional Coach | App guidance, fitness answers, consent, context, quota and failure states | `coach-recovery.e2e.mjs`, adapter and Coach API tests using local fixtures | BLOCKED | Real configured-provider answer on isolated exact candidate not obtained |
| MCP scopes and transports | Stdio, optional Streamable HTTP, OAuth and token lifecycle | MCP `http.e2e`, `oauth.e2e`, `log-workout.e2e`, `remote`, `write-tools` | BLOCKED | Hosted isolated authenticated contract verification remains open; local MCP suite passed |
| Sync and persistence | State revisions, conflict handling, offline recovery, restart, redeploy and backup restore | API `server-data-rev`, `server-data-wid`, `durable`, cloud account and logout-order browser tests | BLOCKED | Isolated hosted cross-device, service restart and restore proof missing |
| Accessibility and responsive controls | Hash navigation, back/forward, keyboard, labels, overflow and reduced motion | `a11y.e2e.mjs`, viewport, axe and label assertions | NOT RUN | Part of browser suite; complete desktop/tablet/PWA/device checks not established |
| Native client runtime and billing | Native releases, physical phones and Stripe transactions | Separate owner-gated work | NOT APPLICABLE | Excluded from web acceptance; native localization check can still run |

## Hash route declarations

- `/home`
- `/checkin`
- `/plan`
- `/plan/r/:id`
- `/plan/programmes`
- `/plan/prog/:id`
- `/workout`
- `/stats`
- `/history`
- `/library`
- `/muscles`
- `/community`
- `/structural-balance`
- `/tools`
- `/start`
- `/learn`
- `/journal`
- `/progress-photos`
- `/measurements`
- `/nutrition`
- `/addons`
- `/connect/:id`
- `/assistants`
- `/settings`
- `/app-help`
- `/settings/:page`
- `/coach`
- `/coach/intake`
- `/coach/proposal`
- `/coach/setup`
- `/admin`
- `/trainer`
- `/trainer/m/:id`
- `*`

## Endpoint index

See [API coverage](API_COVERAGE.md), [MCP permissions](FRONTEND_INTEGRATION_CONTRACT.md#mcp-tool-scopes), and [release blockers](RELEASE_BLOCKERS.md).
