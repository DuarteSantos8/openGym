# Frontend integration contract (acceptance supplement)

The [detailed API contract](../api/FRONTEND-INTEGRATION-CONTRACT.md), [endpoint inventory](../api/endpoints.json) and [OpenAPI](../../api/openapi.yaml) define the interface. This supplement records the acceptance boundary, not a new API.

- Keep same-origin application requests under `/api`, preserving `BASE_PATH`. A successful HTML fallback is not JSON API success. Keep cookie session boundaries and origin rules; handle `401` and account changes separately from connectivity. Do not infer identity from local cache and do not move data between accounts.
- Use revisioned `GET /api/data` and `PUT /api/data` with the last seen revision and writer ID where applicable. Reconcile `409` through the existing field-stamp and tombstone logic. A successful reply acknowledges the sent snapshot, not a newer queued edit; preserve the owed copy until it is acknowledged. An unreadable saved profile is `503`, not an empty profile.
- A late request on an already open connection during shutdown can receive JSON `503 {"error":"server is shutting down, try again shortly"}` with `Connection: close` and applicable CORS response headers. Preserve pending writes and use the existing sync retry flow. The form/JSON bodies of `POST /api/oauth/token` and `/api/oauth/revoke` have a 16 KiB cap and return readable JSON `413 {"error":"body too large"}` above it.
- Public `/api/health` on the candidate returns only `ok` and `writable`. Do not depend on the extra `users` field observed in production. Public Cloud builds require a publishable/browser key, not a privileged Supabase key. Approved callback origins and actual hosted identity behavior still need QA.
- Workout, plan and progress must not depend on MCP or assistant availability. Do not grant client-side AI authority over identity, sharing or other sensitive settings. Preserve media, date and unit semantics; a scoped connector grant is not a web session. Native pairing, billing and deployment are separate.

## MCP tool scopes

`mcp/src/server.js` declares these scoped-token minima; the API checks permissions again. `apply` satisfies the corresponding `view` scope. Stdio can use a local folder or paired session. Hosted acceptance refers to Streamable HTTP with isolated credentials.

| Minimum | Tools |
|---|---|
| `plans:view` | `list_routines`, `get_routine`, `preview_session`, `get_week_plan`, `get_programme` |
| `workouts:view` | `list_workouts`, `get_workout`, `estimate_1rm`, `muscle_balance`, `get_recovery`, `get_training_summary`, `list_gear` |
| `bodyweight:view` | `get_bodyweight` |
| `plans:view` or `workouts:view` | `search_exercises` |
| `workouts:apply` | `log_workout` |
| `plans:apply` | `create_routine`, `update_routine`, `delete_routine`, `set_progression`, `create_programme` |
| `bodyweight:apply` | `log_bodyweight`, `set_weight_goal` |

Use MCP dry runs when available and explicit user confirmation for writes where required. Tool annotations are not authorization. Local tests exercise scopes, expiry, denial and unavailable-connector behavior. Hosted discovery and authenticated flows have not been run; see the [release blockers](RELEASE_BLOCKERS.md).
