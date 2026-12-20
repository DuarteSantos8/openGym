# IronVane release decision | 2026-12-19

## A. Executive summary

Main had working local training and prior CI, but a unit switch could erase cached historical volume. Development tooling had critical advisories. Desktop Progress could render counts one character per line. Local fixes and their limits are in the [register](RISK_REGISTER.md). No production, billing, database or existing PR change. The approved scope was gap closure, not a fresh audit of every control.

## B. Before and after

[Baseline](BASELINE_REPORT.md) and [final tests](TEST_MATRIX.md). Frontend 12,452 → 12,474 passing; API 1,714 → 1,715; MCP 231 before and after. [Score](RELEASE_SCORECARD.md): 38.75 → 63.25/100, +24.5 points, including increased test coverage. [Mobile lab](PERFORMANCE_REPORT.md): performance 56 → 62, SEO 91 → 100, LCP 9.33 → 7.29 s, still misses target. Development audits dropped from two advisories in each affected package to zero.

## C. Feature completion

| Boundary | Original → current | What remains |
|---|---|---|
| Guest discovery, plan, train, log, history | Partial → Verified passing for selected first-workout journey | Real devices, full route matrix |
| Progress, units, automatic loads, estimates | Present with issues → Verified passing for IV02–04 and IV06 | No reconstruction of lost history; no medical guarantee |
| Account, offline sync and logout | Partial → Verified passing on synthetic Cloud fixtures | Live email, OIDC and two-user access |
| API and MCP | Verified passing locally → Verified passing locally | Deployed versions differ; confirm scopes and identity |
| Cloud billing and rights | Partial → Partial | Live grants, payment provider test mode, export/deletion and retention proof |
| Rep Buddy, KineLab, Coach | Partial → Partial | Physical and model-provider evidence, human review |
| Accessibility, performance, preview | Present with issues → Partial | Human AT, field metrics and hosted rollout |
| Legal, consent and support | Blocked → Blocked | Operator facts, approval and operational testing |

## D. Complete 20-point legal audit

[Ordered audit, official references and non-operative drafts](LEGAL_COMPLIANCE.md), [data](DATA_INVENTORY.md), [rights and preferences](PRIVACY_MATRIX.md). Not legal advice or permission to publish policy.

## E. Engineering verification

[Exact commands, pass counts, failures, environment limits and skipped gates](TEST_MATRIX.md). Local results do not establish hosted acceptance.

The independent review reproduced two P1 issues with the first conversion fix: History and Finish expected an array, and restore discarded rows without one. [The follow-up](https://github.com/sorensadrgit-art/openGym/commit/dde3be937) preserves summary volume while keeping those contracts. The reviewer independently confirmed both synthetic scenarios and rechecked the stronger layout assertions and billing freeze. This does not certify older clients or a production restore.

Automated reviewers on PR #319 then found four more defects, all fixed test-first: a float-residue miss in the 0.05-grid check, unit switches that zeroed emptied rows still carrying a saved volume, a server snapshot conversion that dropped summary volume, and cards that showed 0 for summaries with warm-ups counted (IV18–IV21), plus History totals for unmarked summary rows, a stale total when the statistics exclusion emptied a workout whose volume was saved as text, a parallel-build test flake (IV22, IV23), and the same text shape left on a partly filtered workout in the counted log (IV24, no screen showed it). Older clients still read summary rows as zero (IV14).

## F. Visual evidence

[14 before/after pairs](ACCESSIBILITY_AUDIT.md), especially [desktop before](evidence/before-1280-stats.png) and [desktop after](evidence/after-1280-stats.png).

## G. Changed files and commits

Review follow-ups: [legacy summaries](https://github.com/sorensadrgit-art/openGym/commit/dde3be937), [unpinned loads](https://github.com/sorensadrgit-art/openGym/commit/c669803e1), [visible counts](https://github.com/sorensadrgit-art/openGym/commit/520e65b0d), [tenths reversal](https://github.com/sorensadrgit-art/openGym/commit/184ea14ab). Release records and synthetic evidence are under `docs/release/`; handoff in `docs/next/NEXT-STEPS.md`.

See [risk register](RISK_REGISTER.md) for paths. [Dependency locks](https://github.com/sorensadrgit-art/openGym/commit/90ef5a2ca), [workout helpers and tests](https://github.com/sorensadrgit-art/openGym/commit/86950002d), [crawler and Worker](https://github.com/sorensadrgit-art/openGym/commit/df32eaac5), [Progress CSS and browser test](https://github.com/sorensadrgit-art/openGym/commit/db5686b9a), [managed Cloud previews](https://github.com/sorensadrgit-art/openGym/commit/749fa00ec). No migrations. [Overview](https://github.com/sorensadrgit-art/openGym/pull/310) overlaps `frontend/src/adaptive.css` and the handoff. [Coach/MCP](https://github.com/sorensadrgit-art/openGym/pull/287) overlaps `mcp/package-lock.json` and the handoff. Both had auto-merge enabled when checked; one and zero unresolved threads respectively. Rechecked on 2026-12-20 after #320 merged: #310 has auto-merge off and is behind main without conflicts; #287 still has auto-merge on and conflicts with main in 47 files, the same 47 as before this work. Recheck before integration.

## H. Owner decisions

[O1–O4](OWNER_DECISIONS.md): infrastructure access and restore, human review, legal/business and content rights, competing work and final approval.

## I. Deployment and rollback

[Gated operator runbook](DEPLOYMENT_RUNBOOK.md). No hosted exercise, migration, rollout or rollback performed.

## J. Final verdict

**BLOCKED — critical requirements remain unresolved.**
