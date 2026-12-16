# IronVane 2.0 · The Kinetic Experience

16 December 2026 · Frontend implementation and local acceptance

## Audit and priorities

The baseline was main immediately after The First Rep merged. The original routes, conditional modules, device-only data, settings search, three workout views, gesture navigation, tour anchors and offline shell were worth retaining. The most costly decisions were finding an alternate workout, reaching a programme, knowing where a secondary feature lived, and getting back to a set after leaving the logger.

The implementation followed four steps. First, separate the five destinations from the two workout actions and share the entrance design language across signed-in views. Second, keep editing and completion local to the set, with feedback based on logged data. Third, shorten paths to exercise discovery, planning, progress and account tools. Fourth, test navigation, accessibility, offline use and rendering in production builds, then correct regressions and review the changes.

## Where things live

| Section | Primary route | What to look for |
| --- | --- | --- |
| Home | `/home` | Today's session, a separate picker, KineLab Motion, calendar, weekly total, nutrition when enabled, check-in and getting started |
| Train | `/plan` | Schedule, routines, programmes, plan finder, session editing and Coach when configured |
| Explore | `/library` | Exercises, filters, 3D and 2D anatomy, the muscle list, Learn, community and add-ons |
| Progress | `/stats` | Month and week totals, consistency, exercise trends, records, history, journal, measurements, photos, structural balance and tools |
| You | `/settings` | Profile, module controls, settings search, integrations, backups, help and authorized member or operator tools |

Start and Resume remain available separately from the five destinations. A long press on Start and a separate picker both work. The compact phone control uses a play symbol. Very narrow screens give the two actions a row of their own. The bar grows to a rail and then a contextual sidebar on wider screens. Opening a section again preserves the established scroll-to-top or search shortcut.

Search opens from the toolbar or Ctrl/⌘ K. Section names are searchable alongside existing page titles. Arrow keys move through results and Enter can open the best match. The directory and desktop shortcuts share capability checks. The launcher doesn't create workouts or grant access to disabled modules.

## Design and interactions

The First Rep preset is the default for new profiles. Saved accents and the existing legacy fallback remain available. The bold display style uses Rep with script fallbacks. The refined option, theme, display size and contrast preferences remain intact. The signed-in styles live in `frontend/src/kinetic`. Essential navigation layout is in `frontend/src/components/TabBar.css` so a delayed visual stylesheet does not hide navigation.

Home uses a 53,728-byte WebP rendered from the original procedural dumbbell with studio lighting. No second WebGL context runs on Home. The interactive muscle viewer renders on demand, with a flat map and a named muscle list for people who prefer taps, keyboard input or assistive technology.

The moving tab indicator carries position between pages with the lift's spring response. Existing page transitions and interactive Back previews remain in charge of routing. Horizontal dragging adjusts a load or count, and typing, keyboard arrows and step buttons remain available. A focused input owns the gesture. Changing the active set cancels an unfinished drag. Set feedback, rest timing and personal-record sequences use the workout's actual state. The record animation uses GSAP and respects reduced motion. No scores or streaks are invented.

Progress exposes monthly totals and reachable week bars. Recaps open in place without a temporary navigation and incoming recap URLs are still supported. The routine editor shows workload. Train links directly to Programmes. Learn and tools have focused shortcuts. Day controls simplify Nutrition. The gallery exposes comparison state, membership cards can be switched without swiping, and Community categories support keyboard navigation. The member and gym-lead filters handle typed input. Operator controls, account disclosures, local help and Coach history keep the existing authorization boundaries.

## Measured journeys

Each row counts visible taps in a local Chromium browser at 390 px using the same synthetic profile. Counts start on the named page and exclude opening the app. These measurements cover specific paths. They do not measure completion times or satisfaction.

| Task | Before | After | Conditions |
| --- | ---: | ---: | --- |
| Plan to Programmes | 3 | 1 | No programme running. Previously More, Plan options, Programmes. |
| Home to History | 2 | 1 | Existing workout history. Previously Progress, All Workouts. Now tap the weekly total. |
| Library to interactive 3D | 2 | 1 | Previously More ways to train, Show in 3D. Now open the muscle map directly. |

## Verification and scope

The frontend suite covered 12,194 tests across 1,044 files. The production build passed all eight Safari-target bundle syntax tests, the existing entry budgets and the source translation checks. All 25 locale packs have matching keys. Translation coverage does not constitute a native-speaker review.

| Initial compressed resources | First Rep | Kinetic |
| --- | ---: | ---: |
| Script | 862.7 kB | 866.0 kB |
| CSS | 62.0 kB | 61.3 kB |

The table measures the entry graph. Signed-in Kinetic styles add about 6.9 kB compressed after entry. A Chrome DevTools trace of local guest Home at 390 × 844 measured 807 ms for largest contentful paint and 0.00 cumulative layout shift. This was one development-machine run before the final in-place recap change. It does not predict field performance.

For the navigation benchmark, a local Chromium browser alternated between builds at 390 px with reduced motion enabled. After warming each route, the harness measured 20 Home and Plan switches per version, from triggering the tab through the animation frame after the destination heading appeared. Median latency was 23 ms before and 21 ms after. The 95th percentile was 33 ms for both. The small difference is within normal frame scheduling variation.

The final local browser run passed 642 checks with zero failures. The suite skipped five project combinations by design. Coach recovery runs in desktop Chromium. Camera, recording and recording-on-exit cases use Chromium fake media and are skipped on WebKit. The production build includes the fixes for the seasonal heading shift, interactive chart labels, enlarged controls, gesture cancellation and recap navigation.

The checks included Chromium, Pixel touch emulation, iPhone WebKit, local cloud fixtures, keyboard navigation, automated accessibility checks, RTL, enlarged text, reduced motion, a foldable layout, landscape and widths from 320 to 2560 px. Visual inspection used synthetic guest data. Catalogue images were replaced with test placeholders. OCR was an additional check on ten phone screenshots. The interactive comparison and screenshot originals accompany the report outside the public repository.

The implementation stays within the frontend and documentation. Authentication and authorization, API contracts, storage schemas, database, MCP, deployment and hosting were unchanged. No live identities, real recordings or hosted staging data were used. The existing unverified staging volume remains outside acceptance. Physical iPhone and Android checks of this revision, real camera use, TalkBack, VoiceOver, and hosted identity-provider acceptance are outstanding. No merge or deployment is included.
