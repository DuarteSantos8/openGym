# IronVane | release gap closure

Scope: [main at 30acc1100](https://github.com/sorensadrgit-art/openGym/commit/30acc1100835e29587075b5867f63f9973baefbb), default local-first web application and review of the opt-in Cloud boundaries. Not a re-certification of the [78 historical capabilities](../acceptance/ironvane-capabilities.json) or [earlier gates](../acceptance/RELEASE_BLOCKERS.md). No production, provider, schema, billing, credential or existing PR changes. No training media in evidence.

1. [x] Pin a clean worktree; compare [security evidence](../acceptance/SECURITY_AUDIT.md), [drafts](../legal/REVIEW-DRAFTS-2026-12-09.md), ADRs and live public responses. See [baseline](BASELINE_REPORT.md).
2. [x] Close reproducible local gaps and preserve failing examples as regressions.
3. [x] Recheck the builds, calculation suites, browser journeys and audit gates.
4. [x] Record [risks](RISK_REGISTER.md), [evidence](TEST_MATRIX.md), [decisions](OWNER_DECISIONS.md) and [score](RELEASE_SCORECARD.md); obtain independent diff review.
5. [ ] Require candidate CI, isolated staging, restore drill, device, human and legal acceptance before considering owner promotion.

The public contracts under test are profile unit conversion → historical volume, stepped load → next prescription, and logged set → estimated maximum. They cover calculations, not server persistence. Guest browser tests cover login → synthetic local profile → active set → local save → reload, not hosted identity. Audit the resolved lockfile graphs with npm, not just the runtime subset. Use the production build for browser checks. A successful probe is not a deployed-revision check.
