# IronVane · Kinetic UX and interaction intelligence

Local product review · 16 December 2026 · Baseline `49869fc6c` (Kinetic, #299)

The session card now answers the next training question. An active session leads to Resume. A scheduled session starts directly, with a separate Preview when it is useful. A free day offers freestyle logging. A planned beginner rest day keeps its recovery guidance. The five navigation destinations, route addresses, account boundaries and the First Rep experience remain in place.

## Journey and placement audit

I mapped the router, feature directory, setting and help indexes, sheet entry points, module and account predicates, and camera studio entry. The companion static inventory indexes 222 non-test JSX files, including 40 view modules. Import links indicate possible reachability. Transitive imports through shared sheets do not imply a visible link in each view. Verification targeted the flows below. There was no exhaustive human study of every state.

| Person and intent | Previous position or friction | Placement decision | Access requirement | Expected effect |
| --- | --- | --- | --- | --- |
| New user, enter quickly | First Rep, guest, sign-in | Keep Skip and guest, no new mandatory tutorial | Keyboard, motion preference, no WebGL | Keep entry familiar |
| New lifter, pick a plan | Welcome below week and diary | Find my plan beside the session actions. Starter, manual plan and Learn follow | Plain language buttons, dismissible beginner help | Earlier first decision |
| Returning, resume | Today and raised Start compete | Session card with completed set count, fixed resume clock stays reachable | Stable targets, distinct Edit on saved sessions | Resume in one step |
| Scheduled athlete, prepare | Optional preview setting, Start below the list | One-use Preview by today's session, Start above equipment and sets | Explicit button, list, text alternatives | Inspect equipment before committing |
| Multiple sessions, rotating queue | Day rows, coach queue, override sheet | Preserve individual status, schedule, leftovers and picker | Keep order and day names, no automatic advance on preview | Avoid replacing an active session |
| Unscheduled lifter, log directly | Open picker then freestyle | Direct freestyle on open days, picker kept for other routines | Same weigh-in and start policies | One fewer selection |
| Gym entry and food | Check-in and nutrition cards mixed into Home | Home category, sidebar links and searchable food, barcode, water and meal destinations when enabled | Large-text wrap, offline state, no implicit camera request | Recover frequent actions |
| Routine author | Train, Plan, per-routine edit | Keep current schedule and editing hierarchy. Train also contains find-plan, programmes and coach | Descriptive aliases, gated controls | Recognize Plan and Train as one family |
| Programme or coach user | Programme detail, coach chat, intake and proposal | Surface programme directory and eligible coach under Train. Keep details in their parent | Explicit choice for changes, no lost draft from shortcuts | Short path without unexpected mutations |
| Active lifter, change weight | Numeric controls, informational plates, deeper settings | Tap breakdown or next-set Plates. Keep numeric entry, Focus and plate settings | Paired buttons, input and unit labels, keyboard, visible inventory limits | Calculate in place |
| Active lifter, correct a tap | Set can move out of view on completion | Keep ordinary untick. Offer Undo after qualifying auto-advance, folded or superset ticks | Text confirmation, ownership and stale-edit checks | Correct without hunting for the row |
| Resting lifter | Persistent timer and adjust sheet | Stopwatch face and reset inside existing sheet, pause, resume, skip and ±15 seconds on timer | Named controls and numeric readout, no sound dependency | Reset without scrolling wheels |
| Exercise browser | Type and equipment in Filters, star in details | Six illustrated data-backed shortcuts, inline star, guidance and Select retained | Tap or keyboard, full filter sheet, logical RTL scrolling | Faster filtering and saving |
| Muscle-led discovery | 2D, lazy 3D, long gap to results | Both lead to a focused results jump. Existing front, back, rotation, highlights and named muscles retained | No drag required, text route without WebGL | Keep selection and results connected |
| Technique learner | Learn, glossary, ladders and exercise details | Explore, contextual guides, local help index and search | Keep text when media disabled | Advance at own pace |
| KineLab and add-ons | Home and Movement lab, add-ons for analysis and file import | Preserve direct studio link, group studio and add-ons in Explore, allow starring | Camera starts only on request. Recording and replay remain optional | One tap from Home |
| Community browser | Shared library when server permits | Explore with the same membership and configuration checks | Hide unavailable sources, keep share explicit | No dead invitation |
| Reviewing progress | Stats, History, Records and linked detail sheets | Progress includes History, records, calendar, tools, balance, replacements and Journal. Weekly total still opens History | Values alongside charts, links usable without animation | Keep review paths predictable |
| Tracking body changes | Measurements and photos behind body module | Group in Progress when enabled. Keep comparisons and entry in their screens | Text and measurement alternatives, no implicit sharing | Keep sensitive views optional |
| Celebrating a milestone | Live PR feedback and goal display | Retain PR sequence, add deduplicated newly reached exercise goals on save. Quiet the annual recap | Static result with reduced motion, existing motivation switches | Acknowledge real results only |
| Returning to a tool | Long mixed directory, repeated searching | Search groups match the tabs. Star destinations, see up to three recent choices, clear Recent | Keep focus and positions until reopen, arrow keys, Escape and Tab | Faster repeat access |
| Managing a profile | Settings plus conditional cloud account | You includes profile, settings, modules, backup, App help and eligible account and subscription | Keyboard and screen reader labels, existing authorization | Find memberships and device preferences separately |
| Prospective member | Billing buried inside Account | Direct Subscription row and search, authenticated plan comparison and ordinary buttons | No required gesture or visual unlock | Reach actual offers directly |
| Existing member | Checkout return and portal | Explicit pending, cancellation, refresh, recovery, management and portal actions | Live status and errors, no duplicate submission | Distinguish payment intent from access |
| Data owner, trainer or admin | Settings pages, integrations, assistants, Connect, trainer member and admin subviews | Keep token, sync, export, client, moderation and provider details contextual under You | Permission-gated routes, no new server actions from search | Preserve boundaries and existing workflows |

## Interaction choices

[StrengthLog’s active-workout plate calculator](https://www.strengthlog.com/workout-log-app-for-powerlifters/) supports placing load selection beside a real barbell set. [Strong’s training log](https://www.strong.app/) provided a comparison for keeping planning and progress close to the log. Neither comparison establishes that our implementation is faster. The [W3C guidance on dragging](https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements.html) informed the single-pointer alternatives. The [Stripe fulfillment guidance](https://docs.stripe.com/checkout/fulfillment) informed the decision to rely on verified backend status after a return.

| Concept | Value, distinctive choice and friction | Feasibility, device cost and reuse |
| --- | --- | --- |
| Load Bar | Choose a pair or a single stack on the actual inventory. No dragging, no mandatory calculator | Existing solver, Motion on sleeves only, CSS steel, no additional canvas |
| Muscle Explorer | Turn a highlighted region into a jump to results instead of building a second model | Reuse attributed anatomy, lazy 3D and 2D alternative, highest rendering cost only on request |
| Equipment Rack | Recognizable equipment can replace opening and closing a filter sheet. More vertical space is the tradeoff | Six original SVG controls, labels from actual data, existing filters for the long tail |
| Preparation | Short equipment check with no countdown. Shortcuts bypass presentation | Existing session builder, estimates and mini-map. Lightweight sheet |
| Logging | Confirmation and a way back when the row moves. No extra success dialog | Existing training springs, store and Focus paths. No extra press for normal sets |
| Stopwatch | Physical dial as an adjustment readout. Reset the current rest without replacing another timer | Existing duration wheels and clock, CSS dial. No extra recurring timer |
| Records and goals | Reserve celebration for actual work. Skip a heavy trophy scene | Reuse lazy GSAP PR timeline and static summary, brief CSS emphasis on new goals |
| Membership | Locker doors separate the plans. Billing frequency is a normal labeled button | Cloud-only CSS and actual offers. No new renderer, price table or payment logic |

### Behavior contract

Native button activation, focus indication, pointer taps and keyboard controls apply across the family. Essential state is independent of animation completion. Motion controls the spring response, GSAP owns coordinated PR feedback, the current 3D viewer owns spatial inspection and CSS handles small surface changes.

| Interaction | At rest and on focus | Action and completion | Interruption, error and reduced motion |
| --- | --- | --- | --- |
| Load Bar | Show current target and remaining stock, labeled plus and minus | Preview sleeve movement and total. Apply explicitly or use the normal number field | Close discards draft. Changed workout or inventory cannot receive a stale load. Offer reachable weight explicitly, never silently round. Static sleeves when reduced |
| Muscle Explorer | Front/back and named muscles, selection state | Rotate or select directly, then move focus to exercise results | Retain 2D controls without a canvas, existing adaptive rendering and no new continuous motion |
| Rack | Labeled tools with pressed state | Tap, Space or Enter filters or clears. Selection remains in view | Full filter sheet covers unavailable categories. No animated scroll under reduction |
| Preparation | Routine and duration estimate, focused Start | Inspect default rest, profile unit, kit and planned sets. Start uses existing checks | Dismiss without consuming leftovers. Empty preview cannot start. Static list under reduction |
| Set | Editable pending row, stepper focus | Tick once, existing completion light and text. Undo for qualifying moved rows | Reject stale undo, protect newer timer, restore automatically resumed pause. No animation needed to log |
| Stopwatch | Running value, named controls | Pause, resume, adjust, reset or skip | Close keeps clock running. New timer takes precedence. Digits usable without visual sweep |
| Records | No achievement until verified | Live record cue, or on-save goal text for a new crossing | No repeated goal for prior hits, discarded, edited, unchecked or excluded work. Static feedback on reduction |
| Locker | Plan, price and status in reading order | Choose the authenticated offer and continue to hosted checkout. Confirmation follows verified access | Prevent late redirect after leaving. Reconcile explicitly, support cancel and retry, no reveal required under reduced motion |

## Measurements

Seven measured trials per build and task after one warm-up pair. A local Playwright Chromium browser used fresh 390 × 844 touch contexts, reduced motion, a fixed synthetic guest state, media stubs, weigh-in off and blocked service workers. Build order alternated. Timing starts just before the first automated click and ends when the expected UI state is visible. No human reading or decision time was measured. The companion CSV gives every trial. The timing pass preceded a desktop grid adjustment, quieter annual recap and small-screen picker and banner fixes. The controls and completion criteria in the measured flows were unchanged.

| Task and completion criterion | Clicks before → after | Median before → after |
| --- | --- | --- |
| Home picker to freestyle, Add exercise visible | 2 → 1 | 86 → 56 ms |
| Library to Cable filter, sheet dismissed and filter visible | 3 → 1 | 124 → 62 ms |
| Star first Library exercise, favorite state visible | 2 → 1 | 87 → 27 ms |
| Start scheduled workout, set controls visible | 1 → 1 | 117 → 110 ms |
| Complete next set, second check visible | 1 → 1 | 40 → 43 ms |

The fastest repeat-set path remains one click. The two timing ranges for a tick overlap, so this evidence supports no speed claim for that tap. Logging entry, equipment discovery and saving a favorite each removed steps. The previous star path ends in exercise details, so this excludes even the additional tap to close them. Actual conversion and human time savings remain unknown.

On the 390 px fixture with history, the Today banner fell from 158 to 123 CSS px. With no routines, Find my plan moved from y=832 to y=396. KineLab remained one tap, moving down 25 px on that open day and up 33 px on the scheduled day. The first exercise moved down 25 px to accommodate the rack. All of those positions are viewport-specific.

The entry budget check measured 869.3 kB script and 61.3 kB styles compressed, versus 866.0 and 61.3 kB for Kinetic. The deferred Kinetic stylesheet measured 9,731 bytes gzipped versus 6,874 bytes before. The plate and equipment visuals introduced no renderer, new dependency or external image request. These are bundle measurements and local UI timings, with no claim about field latency or device battery use.

## Account and billing boundary

- Discovery is conditional. The default build contains no hosted billing path. A configured Cloud build exposes You → Subscription and the same destination from Search. Ordinary sign-in preserves the comparison destination. New-account and password-reset email callbacks retain existing behavior.
- Comparison uses the authenticated offer list, currency, interval and count. No client price, trial, savings or paid-feature promise has been added. The interface discloses incomplete pricing. Anonymous visitors cannot choose an unverified offer before authentication.
- Only an explicit activation requests Checkout. A short-lived, same-tab choice tied to the user can resume a still-listed offer after cancellation. Only an explicit switch sends the replacement option. Leaving Account invalidates an outstanding redirect.
- A return is a navigation hint. The existing verifier and account subject check determine Pro. Pending, cancellation, overdue, conflict, missing customer and transient failure have distinct paths. Explicit Refresh can request reconciliation. Automatic checks do not repeatedly invoke reconciliation. Access is never inferred from the return URL.
- The general management portal stays available when appropriate. A conflicting reconciliation suppresses targeted actions. Older responses without the new status field retain the original portal path.
- Reviewed the [backend integration handoff](https://github.com/sorensadrgit-art/openGym/blob/f0f67b9e076321becd75826ce224971e6ea2982a/supabase/INTEGRATION.md) on the separate [billing change](https://github.com/sorensadrgit-art/openGym/pull/298), including returnToBilling, paymentPending, reconcile, targeted actions and cancellation replacement. No change to the backend, authentication, database, MCP, deployment, provider configuration or account permissions. Legacy and new payloads were exercised locally with synthetic signed entitlements and redirect stubs.

## Verification

- Frontend Vitest passed 12,252 tests across 1,044 files. The production bundle passed the entry limits and all eight Safari-target syntax checks. Strict source string checks and 25 locale packs passed. Some test files emitted non-failing React act and disabled-iframe warnings. Translation coverage does not certify native fluency.
- The full six-worker Playwright run covered 656 cases, with 636 passes, 15 failures and five platform skips. Twelve picker checks caught a translucent fill on Home. The fix uses an opaque surface with the current accent. Three WebKit timeouts occurred in studio navigation, a movement example and Cloud account entry. All 15 passed in a two-worker rerun on the rebuilt app. A previous WebKit reconnect timeout passed separately. There was no timeout increase or disabled assertion.
- A further 51 production checks passed across desktop Chromium, mobile Chromium and iPhone WebKit emulation, including the picker, discovery, large-text RTL hit testing, keyboard focus and axe checks. The new large-text check was added after the broad run began. A final check on the rebuilt distribution passed 38 cases with one WebKit recording skip. These suites overlap. Results are reported separately and are not a single all-green run.
- Inspected local captures and DOM bounds at 320, 360, 390, 540, 768 and 1440 CSS px. The wider responsive suite also covers landscape and large desktops. At 320 px with Arabic and a 32 px root, a wrapping connection message now keeps the guest controls and Search reachable. German plate loading wraps at 140% text. Existing navigation, studio, offline, camera-fixture, training, shared exercise, Cloud identity and account flows were exercised with local data.
- The companion gallery contains before and after Kinetic views, optional interaction details and isolated WebKit membership renders. The displayed membership prices are synthetic. Exercise-media placeholders intentionally appear in the captures. No protected exercise images are included.
- Remaining validation belongs to real hardware and approved integration environments. No physical phone, screen-reader user session, real camera exercise, live or hosted payment, hosted identity, staging, production or provider change occurred in this pass. Open checkout, webhook, portal and entitlement reconciliation require the backend owner's approved test environment. Unverified staging data remains outside this work.
