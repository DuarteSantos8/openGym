# Structural overlays

The fork base (`overlays/fork-base`) is the 1.4.7 sync merge `fbede84dd`. Everything
downstream up to that merge, including the exercise PR badge and the PWA recovery
anchors in `sw.js`, is already part of the base. The runner integrates that base
with Git in an isolated upstream worktree, then applies the downstream layers with
ast-grep. The Worker, PWA and training layers are empty until a fork change is
made after the base; they contain generated AST anchors and replacement
expressions. Added feature modules are ordinary application source files and are
copied into the candidate (`addedFiles` in `stack.mjs` is empty for the same reason).

```sh
npm ci --prefix overlays
git fetch upstream main
node scripts/upstream-overlays.mjs upstream/main ../opengym-next
```

The destination must be new. Git leaves its fork merge staged and the structural
changes appear in the candidate's working tree. The runner resolves every
structural edit before writing the application changes. Missing or ambiguous
anchors stop the run with the file and layer. The source checkout is untouched.
Run the normal build and tests on the candidate.

After each fork change to an upstream file, edit it in the source checkout and capture
it against the pinned fork base:

```sh
node overlays/capture.mjs pwa frontend/public/sw.js frontend/src/lib/sw.test.js
```

When capturing changes to the inline boot script, capture `frontend/index.html`
in the PWA layer. The stack derives the matching `web/Dockerfile` script-src
hash from the original and patched HTML. A missing or ambiguous match stops
the replay. Run `node --test overlays/boot-csp.test.mjs` to check the policy.

Capture the Coach records rule with
`node overlays/capture.mjs training api/coach/prompts/common.md`.
Replay checks the single records bullet and preserves surrounding Markdown.
Review upstream changes to that bullet before recapturing it. Run
`node --test overlays/coach-prompt.test.mjs` to verify the rule.

Use `worker`, `pwa`, or `training` for the corresponding layer. Capture diffs the
base's file against the current one, so a file that matches the base drops out of
the layer. When the fork base is moved to a newer sync merge, the layers and
`addedFiles` are reset to empty and the fork changes are already in the base. Capture verifies
that its AST operations reconstruct the edited source exactly. Review new
operations for overly broad anchors, and move substantial new logic into normal
modules. Runtime matching uses syntax and named scopes. Reformatting can be
tolerated, while changes to matched syntax may require updating the rule. When
upstream adopts a local change, update or retire the related operation and rerun
the regression tests.

Markdown and other non-code documentation stay in the source checkout. The
overlay runner has its own dependency lockfile and does not change ordinary app
installation, CI or deployment.

## Exercise families (downstream catalogue enrichment)

`node overlays/classify-exercises.mjs` refreshes the exercise-family map from
the current catalogue. It skips records without a name/id (e.g. references),
uses ordered movement rules and anatomy/category context, and preserves
reviewed decisions for unchanged exercise fingerprints. Unknown cases are
written to `/tmp/opengym-exercise-review.json` (override with `REVIEW_PATH`).
The review data includes the exercise ID, source name, category, equipment,
target and fingerprint; inspect the original catalogue descriptions for
ambiguous names.

Import reviewed decisions from a JSON document with
`families: { family_id: "Compact label" }` and
`entries: { exercise_id: { family: "family_id", hash: "fingerprint" } }`:

```sh
node overlays/classify-exercises.mjs reviewed.json
CHECK=1 REQUIRE_COMPLETE=1 node overlays/classify-exercises.mjs
```

The importer rejects stale fingerprints, unknown IDs and invalid labels.
`CHECK=1` verifies that the versioned metadata and lean generated runtime
file match the current classification. `REQUIRE_COMPLETE=1` is an explicit
coverage check for a completed catalogue snapshot, not an ordinary build
requirement. New or custom exercises can keep their full display name until
classified. There are no API calls or credentials required at runtime or in
the normal frontend build.

The canonical metadata is `overlays/exercise-family-map.json`; the frontend
consumes only the labels and ID mapping in
`frontend/src/lib/exercise-families.json`. Both files are generated and
versioned; application changes are still captured and replayed using the
structural training layer.
