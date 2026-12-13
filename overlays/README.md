# Structural overlays

The runner integrates the committed fork base with Git in an isolated upstream
worktree, then applies the downstream layers with ast-grep. The PR badge has a
handwritten rule. The Worker, PWA and training layers contain generated AST
anchors and replacement expressions. Added feature modules are ordinary
application source files and are copied into the candidate.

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

To update a layer, edit its application files in the source checkout and capture
those files against the pinned fork base:

```sh
node overlays/capture.mjs pwa frontend/public/sw.js frontend/src/lib/sw.test.js
```

Use `worker`, `pwa`, or `training` for the corresponding layer. Capture verifies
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
