# IronVane completion: plan and continuation checkpoint

Started 2026-12-15 on `feat/ironvane-completion-20261215`, cut from the head of
[PR #286](https://github.com/sorensadrgit-art/openGym/pull/286), `a45a1fdc3`. This file is the
checkpoint: update it whenever a slice lands. The
[capability manifest](../acceptance/ironvane-capabilities.source.json) stays the record of status.

## Slices and acceptance criteria

| # | Slice | Done when |
|---|---|---|
| 1 | Nutrition favourites and recipes | Saved, found, reused and removed without accidental duplicates; a recipe logs a chosen number of servings; a logged meal never changes when its source does; unknown nutrients stay unknown; reload, backup, sync, account change and reset are covered by tests |
| 2 | Hydration display unit | mL or US fl oz is a synced display choice; stored mL never changes when the unit does; no rounding drift on an edit that changes nothing |
| 3 | Gear life in hours | Distance and hours are separate, explicit bases in the app, CSV and MCP; old distance-only gear reads as before |
| 4 | Admin invites and recovery | The list, create and revoke endpoints have behavioural tests; the recovery contract per platform is stated and tested |
| 5 | Manifest | `/settings` and `/settings/:page` are mapped; every status matches its evidence |
| 6 | Gates | Full suites, builds, checks and browser acceptance on the final candidate; CI on the pushed head |

## Design decisions

- Favourites and recipes share one optional collection, `nutritionFoods`, with a `kind`. It uses
  the same per-field merge and deletion stamps as `nutritionEntries`.
- A recipe holds snapshots of its ingredients and never refers to another recipe, so a recipe
  cannot contain itself.
- A nutrient that any ingredient does not know is unknown for the whole recipe. The sheet can
  show the known part, named as incomplete, but a logged serving does not carry it as a total.
- No density is ever assumed between grams and millilitres.
- The Coach payload does not include the new collection.

## Not in this branch

- Age policy (PR #285) and the removal of the Coach (PR #287) are separate open pull requests.
  PR #287 conflicts with keeping the Coach, which this work was asked to do. The owner decides.
- Paid tiers stay off, and native shells, watch apps and Web Bluetooth stay out (ADR 0011, ADR 0016).
