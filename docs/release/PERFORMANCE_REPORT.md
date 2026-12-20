# Mobile sign-in | lab proxy only

Windows, Chromium 159, Lighthouse 13.9.1, one fresh navigation per build to the anonymous `/` of the default production bundle served by Vite preview and a local API. Simulated Moto G Power 412×823, DPR 1.75, 4× CPU slowdown, RTT 150 ms, throughput 1,638.4 kbps. Not a hosted Cloud build, native phone, field percentile or statistical speedup.

| Metric | Baseline | Candidate | Gate |
|---|---:|---:|---|
| Performance | 56 | 62 | below 90 |
| Accessibility / best practices / SEO | 100 / 100 / 91 | 100 / 100 / 100 | lab scores ≥95 |
| LCP | 9.33 s | 7.29 s | above 2.5 s |
| CLS | 0 | 0 | ≤0.1 in lab |
| Total blocking time | 653 ms | 512 ms | not INP |
| Initial script / CSS gzip | 878.5 / 61.6 kB | 835.4 / 60.2 kB | both within repository budget |
| Script and style files in entry HTML | 84 | 5 | not total requests |

Method: run `npm run build`, `node scripts/check-bundle-budget.mjs` and `npx vite preview --host 127.0.0.1 --port 25173 --strictPort` in frontend with local API on 3000. Point `CHROME_PATH` at Playwright Chromium. Run the isolated Lighthouse CLI `lighthouse http://127.0.0.1:25173/ --chrome-flags="--headless" --quiet --output=json --output-path=report.json`. No production package added. Compare `categories`, LCP, CLS, TBT and `robots-txt` audit. Intermediate pre-layout run: 62, LCP 7.31 s, TBT 513 ms. The original local response for robots was SPA HTML (183 errors); the static text passes. Cloudflare may add its own rules.

Bundler resolution changed with the security update. Initial HTML is not a waterfall: the baseline also requested exercise data, sheets and Three.js. Preserve deferred scene loading and accessibility, and profile boot dependencies before splitting core state and sheets. No field p75 LCP/CLS or INP ≤200 ms evidence, no tracking added. No device battery, sustained camera or production latency claim.

## 2026-12-20 · Current `main`: what the cold start is made of

Same lab, current `main` code (this branch differs from `439301272` in documentation only), build `dist/assets/index-DaM5und9.js` 3,323.67 kB raw / 825.11 kB gzip; first load 5 files, script 824.0 kB gzip, styles 56.2 kB gzip, bundle budget passed. Lighthouse 13.9.1 on Playwright Chromium build 1259 (HeadlessChrome 160), one run, local API on 3000 and Vite preview on 25173:

| Metric | This run | Gate |
|---|---:|---|
| Performance | 60 | below 90 |
| Accessibility / best practices / SEO | 100 / 100 / 100 | lab scores ≥95 |
| LCP (simulated) | 7,328 ms | above 2.5 s |
| CLS | 0 | ≤0.1 in lab |
| TBT (simulated) | 602 ms | not INP |
| FCP (simulated) | 1,059 ms | not a gate here |
| Speed Index | 3,506 ms | not a gate here |

One run against the earlier candidate (62 / 7.29 s / 512 ms) is not a regression proof: the browser build and the run differ.

- **LCP element.** `<strong>Drag up to lift</strong>` inside `.rep-instruction`. Observed breakdown: TTFB 5.652 ms, element render delay 1,589.549 ms.
- **Why it is late.** `frontend/src/first-rep/FirstRep.jsx` renders the meter, the grip and the instruction only while `ready` is true, and `ready` is set after `import('./scene.js')` resolves and `createScene` returns; the styles of those three elements are in `frontend/src/first-rep/stage.css`, which ships with the scene chunk. `frontend/src/App.jsx` imports `FirstRep` statically and wraps the unauthenticated entrance in it.
- **The title is not the LCP element, and that is a Chrome detail.** `<h1 class="rep-title">THE FIRST REP</h1>` is painted and visible early (57.68 px, inside the viewport, opacity 1, `Rep` loaded), yet Chrome records no LCP candidate for it. Three probes that removed its web font, its transform and its transition and pointer-events before first paint each left it uncounted. Do not treat "make the title count" as a fix.
- **First-order cost.** At the lab's simulated throughput (1,638.4 kbps, RTT 150 ms) transferring the 824.0 kB gzip entry script alone comes to roughly four seconds; that is arithmetic from the lab's parameters, not a measured breakdown. The scene chain (`scene-*.js` 4,177 bytes, `three.module-*.js` 129,246 bytes, `gsap-*.js` 27,478 bytes, scene CSS 1,782 bytes, Anton font 18,933 bytes) starts only after React mounts. Bootup time: `scene-BGk3_6XG.js` about 1,419 ms, unattributable 286 ms, document 270 ms, entry `index-DaM5und9.js` 246 ms, `gsap-8PePzs2U.js` 189 ms; main-thread script evaluation about 1,621 ms. Render-blocking CSS `assets/index-TzT6d8ab.css` 56,598 bytes, estimated saving about 450 ms.

Unthrottled probe of the anonymous entrance at 412×823, DPR 1.75, without the local API (`/api/config` and `/api/me` refused): candidates `.rep-meter` 182 at 752 ms, `SPAN` "IRONVANE" 2,116 at 1,096 ms, `STRONG` "Drag up to lift" 3,591 at 1,676 ms. The earlier probe and the Lighthouse run had the API up and recorded the same candidate order, with the instruction at 1,672 ms.

Directions, none implemented and none measured as an improvement:

1. Isolate the sheet and exercise imports behind a tested lazy boundary, the prerequisite already recorded under IV07, then re-measure.
2. Start the scene chunk fetch earlier for a first-time visitor only, still deferred and still gated on `ready`, so the scene chain overlaps entry transfer; keep the reduced-motion and returning-visitor paths free of that download.
3. Render the instruction independently of scene readiness. That changes what a visitor sees before the scene exists and needs the stage styles in the entry CSS; it is an owner and UX decision, not a measurement fix.

Any of these needs the same lab, at least three runs per build compared by median, and the LCP element with its observed breakdown reported. No field p75 LCP, CLS or INP evidence exists, and nothing here is a hosted or device measurement.

## 2026-12-20 · Directions 2 and 3 measured: neither moves the LCP

Same lab, isolated worktree `perf/iv07-first-rep-cold-start` at `main` `439301272`, clean again after the measurements. Two methods: Lighthouse's default simulated throttling (three runs per build, compared by median) and `--throttling-method=devtools`, which applies the same 1,638.4 kbps, 150 ms and 4× CPU throttling for real (two runs per build). No commit, no push and no pull request came out of this; the candidate files are kept only under the ignored `node_modules/.tmp-ci/iv07-candidate/`.

| Build | Simulated LCP, three runs | DevTools LCP, two runs |
|---|---|---|
| `main` `439301272`, unchanged | 7,427 / 7,423 / 7,378 ms, median 7,423 | 8,281 / 8,271 ms, median 8,276 |
| Direction 2: scene chain asked for early | 7,334 / 6,993 / 8,175 ms, median 7,334 | not run |
| Direction 3: instruction before the scene | 7,656 / 7,650 / 9,255 ms, median 7,656 | 8,242 / 8,219 ms, median 8,231 |

The LCP element differs between the methods. The simulated runs name `<strong>Drag up to lift</strong>` in `.rep-instruction`, the DevTools runs name `h1.rep-title` (285×63 px). The section above records that Chrome counted no candidate for the title in its run; the difference between the two methods here is not explained. Under real throttling both elements are painted by the first render, so the choice between them does not change the conclusion.

**Direction 2** was built as a Vite plugin (`frontend/scripts/vite-first-rep-preload.mjs`, 10 unit tests, test-first) that emits a small same-origin script, named `async` in the built `index.html`, and asks for the scene chunk, three.js, gsap and the scene stylesheet only when `iv_first_rep_seen` is not `1`, there is no `gym_owner` and reduced motion is off. It is a separate file because the production CSP allows inline scripts by one hash only. It cannot help: the scene chunk imports back into the entry chunk, so it cannot evaluate before the entry has been transferred and evaluated, and on the lab's bandwidth-bound link overlapping the transfers is a wash (median 89 ms better, one run 750 ms worse).

**Direction 3** was tried in the lab only: `FirstRep.jsx` rendered the meter, the grip and the instruction before `ready`, with `stage.css` in the entry CSS. It cannot help either. Under real throttling the first render is what is late, and it is late upstream of the scene: the entry script takes about 4.1 s to transfer (823 kB at 1,638.4 kbps) and 1.5 to 1.7 s to evaluate at 4× CPU (bootup time: entry 1,673 ms in the baseline run and 1,521 ms with direction 3, against 514 and 531 ms for the scene chunk). The first render lands at about 8.2 s with or without the scene.

The remaining lever is the entry itself, which is direction 1: it is large (`sheets.jsx` is a 5,894-line module that `App.jsx` imports statically, and many components and test files import it too), and nothing here measures how much of the entry it would remove.
