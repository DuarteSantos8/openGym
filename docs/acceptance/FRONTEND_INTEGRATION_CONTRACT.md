# Frontend integration contract — acceptance supplement

The existing detailed [API contract](../api/FRONTEND-INTEGRATION-CONTRACT.md) and [endpoint inventory](../api/endpoints.json) are the canonical starting point. This document ties their relevant constraints to [the current acceptance evidence](APP_ACCEPTANCE_FINAL.md). The complete hosted contract is not accepted yet.

- Use the same-origin application `/api` path, preserving `BASE_PATH` behavior. Do not hardcode the Render or Railway backend address into the browser. A successful HTML response from an API path is not API success; preserve the existing JSON transport/error handling.
- Preserve the cookie-based web session boundary, allowed origin rules, logout ordering and account ownership marker. Treat `401` and session changes separately from connectivity. Consent and identity callbacks must remain on the approved origin. Do not infer identities from a local storage snapshot.
- Use the revisioned profile state contract (`GET /api/data`, revision checks and `PUT /api/data`); honor `409` by reconciling/rebasing using the existing sync path rather than discarding unsent state. Never copy one account's cache into another. Preserve guest-import ownership, pending-sync markers and data on navigation or offline reconnect.
- Workout, plan, and progress rendering must not depend on Coach or external agent availability. Handle off/unavailable/rate-limited Coach states separately. Do not grant client-side AI authority to mutate accounts, data sharing or other sensitive settings. Keep credentials out of browser state and public app assets.
- Preserve body/unit/date semantics and the existing media endpoints and fallbacks. A scoped connector read/write permission is not a web cookie or an account-wide privilege. Treat native pairing, billing and any deployment migration as separate scope.
- Public health response on the candidate is `{ok, writable}`. The deployed backend still disclosed an extra field at the time of the read-only check; do not build UI dependencies on it.

## MCP tool scopes

`mcp/src/server.js` declares the following scoped-token minima. The API checks access again; discovery filtering alone is not authorization. `apply` satisfies the corresponding `view` minimum. Stdio can use a local folder or paired session; hosted verification here refers to Streamable HTTP with isolated credentials.

| Minimum | Tools |
|---|---|
| `plans:view` | `list_routines`, `get_routine`, `preview_session`, `get_week_plan`, `get_programme` |
| `workouts:view` | `list_workouts`, `get_workout`, `estimate_1rm`, `muscle_balance` |
| `bodyweight:view` | `get_bodyweight` |
| `plans:view` or `workouts:view` | `search_exercises` |
| `workouts:apply` | `log_workout` |
| `plans:apply` | `create_routine`, `update_routine`, `delete_routine` |

Use MCP dry runs when offered and maintain explicit user confirmation for changes where required; documentation and tool annotations do not themselves constrain a client. Local tests cover MCP startup/protocol, auth and writes; verify actual hosted discovery, grants, expiry, revocation, failure handling and storage isolation before acceptance.
