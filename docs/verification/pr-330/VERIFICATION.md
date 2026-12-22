# PR #330 — Tier A verification evidence (saved check after logging a set)

- **Repo/branch:** `sorensadrgit-art/openGym` · `feat/pulso-set-saved`
- **Commit verified:** `01b563e8417440e459dcec76b1d4058dd6f83c8f` (branch head at verification time; working tree contained no code changes — see "Code changes" below)
- **Verified by:** Codewhale agent session, 2026-12-22
- **Method:** Emulated journey in a real browser (Playwright Chromium via browser automation), against the **production build** (`vite build` + catalogue media/photoss staging) served by `vite preview`, backed by the real API (`api/server.js`, throwaway `DATA_DIR`) — the same server topology as `frontend/playwright.config.mjs`.
- **Devices:** **EMULATED ONLY — not physical.**
  - Phone: 390×844 portrait and 844×390 landscape (Chromium engine; touch/UA not a real device)
  - Desktop: 1440×900 (Chromium)
- **Honesty notice:** Per `docs/next/NEXT-STEPS.md` and `docs/next/START-HERE.md` §7, the Tier A gate requires **the owner's manual journey on phone and desktop**, and **"emulation does not count for it."** This pack is emulated evidence and does **not** close the Tier A gate. The Sourcery thread is deliberately left **unresolved**. See "What the owner must still do".

## Journey results (phone 390×844, emulated Chromium)

| Step | Check | Result | Evidence |
|---|---|---|---|
| a | Log a set → saved check appears promptly, readable, below top chrome | **PASS** — pill `.iv-set-saved` (text "Saved", `role="status"`, `position:fixed`, `z-index:10000`, `pointer-events:none`) at `top:56px` = `--sat(0) + --conn(44) + 12px` exactly; the 44 px connectivity banner was live, so the offset was exercised, not vacuous | `phone-03a-step-a-saved-check.png` |
| b | Tap Undo → check clears immediately | **PASS** — instrumented inside the pill's 1400 ms window: `pillAfterTick=true` → Undo toast action found ("Undo") → `pillAfterUndo=false` at +60 ms | `phone-03b…`, `phone-03c-step-b-after-undo-cleared.png` |
| c | Log again → delete that saved set → check clears | **PASS** — via the set row's own "Remove this set" menu control: `pillAfterTick=true` → `pillAfterRemove=false` at +120 ms **and** row count 4→3 (row genuinely deleted) | `phone-04a…`, `phone-04b-step-c-after-delete-cleared.png` |
| d | Multiple sets in a row → feedback repeats every save, incl. after automatic advancement | **PASS** — pill appeared on every successful save (repeat-save 1, repeat-save 2, completing save, and the save after the workout advanced to the next exercise; counter advanced 1/15 → 3/13 → 4/13). Pill expiry timeline observed: present t=0–601 ms, gone t≈801 ms (1400 ms timeout). Deleting an **unrelated** set kept the pill visible (thread-5 stability, observed live) | `phone-05a…`–`phone-05d…` |
| e | Reduced motion → check still communicates saved state | **PASS** — with `prefers-reduced-motion: reduce` emulated (`matchMedia` matches), pill shows "Saved" with `animationName: none`, `animationDuration: 0s`; static, no animation | `phone-06-step-e-reduced-motion.png` |
| f | Rotate / resize / scroll → pill stays below top chrome, no fixed-UI overlap | **PASS** — landscape 844×390: pill at `44px` = `0 + --conn(32) + 12px` (banner height changed 44→32 and the pill tracked it). During scroll (`headerTop:-274`, content scrolled away) the pill held its fixed `56px` | `phone-07-step-f-landscape-rotate.png` + geometry logs |

## Journey results (desktop 1440×900, emulated Chromium)

| Step | Check | Result | Evidence |
|---|---|---|---|
| g | Repeat a–d at desktop width; no header/fixed-chrome overlap | **PASS** — save shows pill at `44px` (= `--sat(0) + --conn(32) + 12px`), horizontally centered (x 668–772), `overlapsHeader:false`; Undo clears at +80 ms; "Remove this set" clears at +120 ms and deletes the row (5→4); repeat saves each show the check; the save after the automatic workout advancement shows the check (counter 8/12) | `desktop-08a…`–`desktop-08g…` |
| h | Keyboard-only: log/undo reachable, saved state announced | **PASS (log/undo/announcement)** — 7 × Tab reached the set control (`button role=checkbox`, "Set 2 done"), Space toggles it; keyboard log shows the pill; keyboard untick clears it: measured `pill gone @528 ms` after the toggle — far inside the 1400 ms timeout, so the clear came from the undo, not the expiry. Saved state announced via `role="status"` (implicit `aria-live="polite"`). The Undo toast action is a native `<button>` (focusable/keyboard-operable); its activation was exercised by click/DOM activation in this session, not by a Tab-walk | `desktop-09-step-h-keyboard-saved.png` |

## Automated verification (all at `01b563e`, unchanged code)

- Baseline before journey: `npx vitest run` → **1049 files / 12132 tests passed**, 0 failures
- Full suite re-run after journey: `npx vitest run` → **1049 files / 12132 tests passed**, 0 failures (identical)
- Focused: `src/views/Workout.saved-feedback.test.jsx` (13 tests), `src/views/Workout.test.jsx` (252 tests), `scripts/check-bundle-syntax.test.mjs` — **273 passed**
- Build: `npm run build` (vite) → success
- PulsoIcon notice gate (general comment): **verified, not assumed** — `dist/pulsoicon-core-license.txt` is byte-identical to `node_modules/pulsoicon-core/LICENSE` (sha256 `ea18dfd4bf100fbf8e1455548912fc61466437942b31e26a129de5d7e1214eaa` on both), emitted by the `opengym-pulsoicon-notice` vite plugin; asserted by both `check-bundle-syntax.test.mjs` (default build) and `check-cloud-bundle-config.test.mjs` (Cloud build). NOTE: the dependency is **ISC-licensed** (`NOTICE.md`, `pulsoicon-core@6.3.0`, © 2026 CityPulso) — some review wording said "Apache-2.0"; the shipped notice is the ISC license, unchanged.

## Code changes

**None.** The saved-check implementation at `01b563e` (`Workout.jsx` `savedSet`/`markSavedRow`/`containsSavedRow` + `lib/saved-set-feedback.js` + `useStore.update(..., { reportDeviceSave: true })` + `views/set-saved.css`) behaved correctly at every verification step. The only files added by this verification are the evidence files in `docs/verification/pr-330/` (non-code). No new dependencies, no refactors.

## Hosted staging / restore / rollback / owner gates (status only)

Not performed and not verified from this session — no deployment access was used and **no production action was taken**, as instructed. These remain owner-held:
- hosted staging verification: **pending owner**
- backup/restore rehearsal: **pending owner**
- rollback rehearsal: **pending owner**
- owner merge approval: **pending owner**

## What the owner must still do to close the Tier A gate (~10 min)

On a **physical phone** (real iPhone/Android, not emulation), against a real deployment or local build:
1. Log a workout set → saved check appears promptly, readable, not clipped by notch/top chrome.
2. Tap Undo → saved check clears immediately.
3. Log again, then delete the saved set → check clears.
4. Log several sets in a row → the check repeats on every successful save, including after automatic workout advancement.
5. Enable reduced motion (OS setting) → check still communicates saved state.
6. Rotate / resize / scroll → pill stays below top chrome, never overlaps fixed UI.
Then repeat 1–4 at desktop width and a keyboard-only pass (log/undo reachable, state announced).

When those pass, the owner can resolve the Sourcery thread (`discussion_r4996089035`). Until then it stays **unresolved** — this document is evidence, not the gate.
