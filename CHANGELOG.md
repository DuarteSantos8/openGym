# Changelog

Newest first. Each release is a `## vX.Y.Z (YYYY-MM-DD)` section, and the release notes on
GitHub and GitLab are that section, word for word. New work goes under `## Unreleased` until the
tag. Write it for the people using the app: what changed for them, short, no em dashes.

## Unreleased

- Unfolded phones, small tablets, wide windows and phones held sideways: during a workout the animation and the exercise's details sit on one side and the sets on the other, also with the rest timer open. In Focus the animation shows beside the set there. Folding or unfolding in the middle of a set keeps what you were typing, the timer and your place. A phone held upright looks as before (part of #1654, thanks @Brandon168 in #2309 for the idea).
- Exercises you split by gym: best weight, records, estimated 1RM, charts, rep records, badges, the report, the deload hint and what the Coach reads now compare a gym only with itself. Stats and the exercise history open on the gym you are at, with "All gyms" one tap away, and the first time at a gym is a starting point, not a record. Switch gyms during a workout and exercises you have not touched reopen at that gym's numbers (#2014, first version by @lsopenad in #2235).
- Android widget: the "Done" button on its setup screen is in your language now, like the rest of that screen (found by @RodiAda in #2308).
- Stats opens faster on a long training log, and going back and forth between Home and Stats is quicker too.
- A running rest is easier on the battery: the thin bar on top moves in tiny steps instead of redrawing all the time, and "Ready" stops counting behind a dark screen. Your rest alert comes at the same moment as before.
- Large text on a small phone: the words in the tab bar no longer run into each other or off the edge, in any language.

## v1.4.10 (unreleased)

**Weights and today's plan**
- Loadable dumbbells: a lift with two of them now counts your plates for both. A weight on your dumbbell list that there are plates for only once is no longer suggested or stepped to, and the plate line says what is short. A one-arm row still gets it. Works on exercises with Plate loading set to "Per side" and the handle as the base weight (#2304, thanks @Adventurousdonut).
- A programme's %1RM shows the weight you will really get when you listed your dumbbells or the machine's stack.
- "Edit for today": changing only the rest, the sets or a note no longer makes the day count as another plan, so the session moves your progression on. A rep ceiling from the Coach also survives any edit of the exercise (#2287, thanks @kurktchiev).

**Coach**
- When the Coach finds nothing to change, a plan or suggestion that still waits for your answer stays where it is, and the reply shows up next to it (#2288, thanks @Amantux and @S0CloseYetS0Far).
- "Remember" only says saved when the note really was saved. When the notes are full, it tells you and opens your answers instead of quietly dropping the oldest ones (#2289, thanks @Amantux and @bettercallcaleb).

**Watches**
- Amazfit and other Zepp OS watches: opening openGym on a second device (the web app at home, say) no longer tells the watch that the phone ended your workout, and the sets from the wrist go to the device the workout runs on. Your server needs this version for it (reported by thedeadhead on Discord).
- Training by the watch with the phone in your pocket: the phone looks for sets waiting from the wrist before it wraps up a workout it thinks you forgot (reported by thedeadhead on Discord).
- Amazfit and other Zepp OS watches: on a rest day every routine is in the list by its name, also the one Quick start would start (#2299, thanks @or1is1).
- Wear OS: the crown turns the Metrics pages (#2268).

**Workout**
- "Reorder exercises" in the workout's menu: the whole workout as a short list, from any layout. Hold a row or grab its handle and drag it as far as you like (#1957).
- Add an exercise above the one you are holding, and the seconds still land on the right one. They used to go to the exercise that had moved into its place. The 3-2-1 before a hold that starts by itself also follows a move, a swap or a copied set (#2250, thanks @kurktchiev).
- A YouTube link that says where to start or stop plays from there: `?t=1m30s`, `start=` and `end=` all work, and one note can hold several parts of the same video. The iPhone app opens YouTube at the start; YouTube itself does not stop at the end (#1430, thanks @kozobrod).
- The list view starts an animation only once the page has stopped scrolling. Jumping from the first exercise to the last used to wake up every clip in between, which cost battery for nothing (#2258, thanks @dpatrongomez).
- List view with small animations: tap one to see it big and that exercise stays on the screen. All the others grow too, and that used to push it out of sight. Jumping to an exercise from the row at the top no longer lights up everything on the way (#2253, thanks @dpatrongomez).

**Fixes**
- Android phones with an older system browser: long lists like the languages and the exercise picker scroll again instead of jumping back, and their top is on the screen (#2208, #1688).
- Pairing the phone with a server profile you just made: "Add them" now brings your rotation or running programme, units, birth year and other settings along, not only the routines and workouts (discussion 1336, thanks @machinemuddles).
- Plan, the Today widget and the printed plan show the weight Start opens at, not the one the exercise began with. Open an exercise in Plan and it says "Next time" when that isn't the weight you typed (#1985, thanks @triplebrocode).
- AI Coach on the phone: plain http:// is also accepted for names ending in .internal and .home.arpa, which only exist on home networks. iPhones may still refuse these two; the server's IP address or a .local name works there (#2079, thanks @dmasiero).
- Share with a friend: the web app on your own server makes an opengym.ch/r link again, like the phone apps. Anyone can open it without an account, and the routine still stays inside the link (#1978, thanks @rodrigobrancaglion).
- A phone that started without a connection learns what your server offers once it is reachable. API tokens, the shared library and the Coach used to stay missing until the next start (#2038, thanks @TheJotra).
- Circuits, AMRAPs and EMOMs: an exercise with a left and a right side counts again. Its reps and volume went missing from the saved workout, although the clock had ticked its rounds (#2249, thanks @leocalmeida).
- "All done this week" no longer waits for a day you already did when a Coach week starts next week with the same routine (thanks @himanshujain112 in #2241).
- CSV import: one date like 12/25/24 now settles day and month for the whole file, so 12/05/24 in it is 5 December and not 12 May. A file that never says stays day first (#2188, #2199, thanks @tuandinh0801).
- Dumbbells switched between "each" and "both together": back-off sets and a training max move over with the weights, so the next session no longer starts from half or double the plan (thanks @Creatgame in #2312).

- 33 animations (165 in the Plus and HD builds) froze on one picture, some of them for minutes. They move again (#2384, thanks @fraatti).
- The workout reminder leaves your phone's notifications by itself once today's workout is logged (#2311, thanks @xwr3).
- Coach: when an answer fails, a Retry button asks the same thing again (#2335, thanks @pgavrilov).
- Stats: a deload week counts as training done, and a deload routine's workouts stay in when you turn its switch off later (#2326, thanks @vnm-antidote, and @TheABvolt who worked it out in #2329).
- A run typed in afterwards counts its calories in full, up to 3 hours. It used to count only as long as the workout was open (#2367, reported by @fraatti).
- A set ticked with 0 reps is no record any more, and it no longer sets your next weight (#2350, thanks @fraatti).
- Deleting a workout with a mistyped weight takes that weight out of "Best" and out of your next session too (#2348, thanks @fraatti).
- Workouts from a trip keep their day and time when you change their date or bring them back from a CSV file (#2377, #2379, thanks @fraatti).
- Circuits: every round keeps its own reps and weight, and progression no longer adds a set the clock has no round for. An EMOM whose minutes don't divide evenly no longer looks like missed sets (#2370, #2371, #2376, thanks @fraatti).
- Records shows the most reps you did at your best weight, and a sprint gets a chart in metres (#2372, #2373, thanks @fraatti).
- Finish summary: no more "0 kg, lighter" after a first session, and bodyweight reps are compared with the plan (#2364, #2365, thanks @fraatti).
- Landmine, plate and sandbag exercises ask for a weight when you log them at 0 (#2343, thanks @fraatti).
- Rotation: deleting the last routine left in a round starts the next round (#2349, thanks @fraatti).
- Switching between kg and lb converts the plan of a backup exercise too (#2347, thanks @fraatti).
- Typing "31:20" into a minutes field means 31 minutes, not 3120 (#2366, thanks @fraatti).
- A double tap on the bin deletes one weigh-in, not two (#2357, thanks @fraatti).
- The tour, a seasonal theme or Your year can fail to load without taking the whole screen with it (#2356, thanks @fraatti).
- Long gym names stay on the screen (#2385), and two exercises show what they describe (#2333, thanks @fraatti).
- Body weight: a change towards your goal is green in every accent colour (#2381, thanks @lajawi).
- Trainer view and webhook: volume and estimated 1RM match the app, drop sets and pairs of dumbbells included. The webhook lists the drops, and only the side you did (#2374, reported by @fraatti).

**Look and feel**
- Home: Start is a real button now, and so is Resume. It is the one thing on the page that shouts; "Show me my year" uses its indoor voice.
- Home: a finished or running workout keeps its plain name. The tag beside it already says Done or Resume.
- Never logged a workout? The starter plans open with Full Body on top, marked "Good first plan".
- "Full Body loaded · Undo" goes away when you start training, instead of lying over your first set.
- Your first workout comes without the swipe tip. It shows up in the second one, when you know what a tick does.
- Hit Finish too early? "Keep going" is right there, between saving and discarding.
- A run or a plank session no longer brags about its 0 kg: not in the lists, on the finish screen, on the share picture or in the copied text.
- A new routine has its Add exercise button in the empty list, and explains supersets once there are two exercises to link.
- The Journal shows its search and filters once there is a note to find.
- Buttons in blue, purple, pink or red have black lettering now, which is much easier to read. The colour you picked stays exactly that colour, and one of your own gets black or white, whichever reads better. Watches, widgets and the rest timer follow.
- Stats on a new profile is one friendly card instead of a column of empty ones: what will be there, when it comes, and the button to get going. The real cards move in after your first workout, and your body weight as soon as you log it. If you already have workouts, or arranged the page yourself, nothing changes.
- No weigh-in yet? The body weight card is one line with its Log button now, not a range to pick for an empty chart.
- Progress photos: with large text, Add photos and Take photo stand under each other instead of spilling over their edges.
- Arabic: the gym check-in no longer calls itself "Sign in".
- History, Journal, Tools, Programmes and every other page behind a tab have the same bar as Settings now: back says where it goes, the title sits in the middle, the actions at the end.
- Finish the last planned workout of the week and its dots fill up one by one, with one dry line. On a day with a record, the record gets the stage.
- Settings: "Use your subscription" says which ones (Claude, ChatGPT, Gemini).
- Undo and the × on a message are easier to hit, and with large text the message no longer gets squeezed to four letters a line.

**Languages**
- Catalan: toe and foot touches, tiptoe squats, seated ankle work and getting up from your knees are named right, they said "standing" before (#2261, thanks @crazyserver).

**Self-hosting**
- MCP container: set `TZ` in `.env` and an assistant reads and logs times in your time zone (#2380, reported by @fraatti).
- The guide shows how to try openGym on your own computer without Docker (#2298, thanks @sharmao07).
- MCP server: an assistant now reads the note on a routine's exercise, sees a superset or circuit as one block with its name and rounds, and knows whether the week is a planner's or your own rotation. Recent workouts say which have notes (#1350, thanks @kurktchiev).

**Health**
- Health Connect: treadmill runs and stationary bike rides come in as activities, like on the iPhone. One that lies inside a workout you log here is left out, and the same session from two apps counts once (#1846, thanks @cbao97).

**Reminders**
- The workout reminder can come on the evening before instead of on the day, with a time of its own (#201, thanks @Exzellius).
- "Pause workout reminders" keeps the reminder and the nudge quiet until a date you pick, and those days do not count as missed. On your own server this needs the server on this version (#2276, thanks @Skoot99).

## v1.4.9 (2026-12-26)

**From an empty app to your first workout**
- Tap a starter plan and you see its days and exercises first. One button, "Use this plan", loads it.
- Pick the weekdays you train right there. The plan begins today or tomorrow with its first routine, instead of somewhere in the middle.
- Say what you have (gym, dumbbells, bands, nothing or one of your equipment profiles) and the plans that fit come first.
- Changed your mind? Undo takes the plan back, and days before you loaded it no longer count as missed.
- No plan yet? Home and Start say so and offer a starter plan, an open workout or building your own.
- The weigh-in before a workout is asked once a day: with a weight for today, Start goes straight to the workout (first step for #1299).

**A calmer start**
- The first screen of the phone app says what openGym does and has one clear button to get started. Your own server is one quiet link below.
- The first start asks one thing at a time: take the tour or skip it.
- A new profile on a phone without a server starts in the phone's language. Existing profiles keep theirs.
- A new profile starts with your week and your plan. The other cards come once you have trained, and how strict your streak should be is asked after your third workout. Existing profiles keep every card.
- The gym check-in card shows on a new Home once you saved a code. Until then it is in Settings under Look & Home.
- With a rotation, Home shows today's workout first and then one line with what comes next; tap it for the whole round (#1975, thanks @andrew-manger).
- Your year in openGym comes up once the year has at least ten workouts.

**Exercises and routines**
- The exercise page starts with your last time, your best and the first steps. Everything you set up once is in one row, "Set up this exercise".
- The routine editor shows the name and the exercises first; folder, progression, type and note are in "Routine settings". Long names wrap to a second line.
- Adding an exercise has the same single filter row as the Exercises tab, so the list starts much higher up.
- Building a routine: add as many exercises as you like, the Done button counts them.
- Can't find an exercise? Create it right from the search, the name you typed is already filled in.
- The list says when you last did an exercise, or which routine it is in.

**How long, how heavy, how it went**
- The start preview says how long this workout usually takes you, or about how long if it is new.
- Log a past workout starts with your usual time and length, has the full routine list with folders and search, and is on the Start sheet too.
- Stats, Lifts has a Records list: the heaviest set and best estimated 1RM of every lift, one tap from its history.
- Recent workouts sit right under the numbers in Stats.
- Dumbbells logged as each when you meant both? Edit the saved workout and correct it with "Weight means" in the exercise's menu. The numbers you typed stay.

**Tidier settings and menus**
- Settings, Workout keeps the eight things you change most. Rest, Set rows and Fine-tuning have their own pages, and the search finds every row in its new place.
- Everything about your streak is on one page, under Look & Home.
- Plan and History have one menu with words instead of bare icons. Programmes and starter plans are a row under your routines.
- RIR and RPE are explained where you rate a set.
- Customize shows one row per card, and the grip to move it is there on phones too (#1980, thanks @andrew-manger).

**Small phones, large text, phone held sideways**
- Long words, values and names no longer run out of their buttons and rows.
- Held sideways, the tab bar is lower and nothing hides behind the notch.
- Filter chips and the Stats tabs are easier to hit.

**Watches**
- Apple Watch, Wear OS and Zepp write weights the way your language does (62,5 kg in German).
- Apple Watch: a long exercise name shows in full on "All sets done", and with the largest text the buttons keep their place.
- In Arabic and Persian the weigh-in number and the keypad on Apple Watch and Wear OS are no longer mirrored.

**Search**
- On Exercises, the search and the filters stay at the top while you scroll, and the tab bar is out of the way while you type (#2272 by @cubetes, first version in #2273).
- Exercise cards: the plus sits in the corner of the picture, and the smallest phones show two cards side by side (#2272).
- Exercise search understands gym words in your language, like KH Bankdrücken, supino reto or rowing barre, and plurals too.
- Routine search knows short forms like rdl and db.
- The History filter also finds workouts by name and by your notes.
- Settings search finds plurals and words typed together, and shows the closest settings when nothing matches exactly.

**During the workout**
- An exercise you have never done tells you in plain words how to pick a first weight.
- Ticked a set without a weight? A small line lets you add it with one tap. The set is logged either way.
- When an exercise is done, Next lights up and says what comes next. After the last one it says Finish workout.
- A planned backup shows as a Swap button on the exercise until you tick the first set, with Undo (asked for on Discord).
- The tick and the set numbers are bigger and easier to hit.
- The device button in the workout header only shows once a watch or a sensor is set up.
- Enter a weight by tapping plates: tap the plate line under a set and put on what is on the bar. Typing works as before (asked for on Discord).
- The finish screen names your next workout, and your very first one shows starting numbers instead of records.

**Faster**
- With years of workouts: the Exercises tab opens in about half the time, a new time range on Stats responds right away, and History scrolls smoother (ideas from #2149 and #2151).
- Ticking a set no longer makes the phone set up all your reminders again.
- The app loads less when it starts, and muscle recovery is worked out once instead of on every screen (ideas from #2149 and #2165).
- A paused circuit rests too, and the Christmas snow hangs still while you train. Both save a little battery.
- Your own server behind another proxy now sends compressed files (idea from #2152).
- On a slow connection the app switches to your language sooner.

**Fixed**
- A hold that comes back after the phone closed the app keeps its alert: Cancel takes it back, and a paused one still rings after Resume (thanks @SanzarRehman in #2270).
- A workout note from the watch no longer gets lost while that workout is open for editing on the phone.
- The exercise history estimates your 1RM with the formula you chose, like the exercise page.
- Editing a saved workout no longer takes away a record badge when dumbbell weights were logged both ways.
- A screen that cannot be loaded says so instead of staying empty.
- A routine named with one very long word no longer pushes the list past the edge.
- iPhone: the time field in "Log body weight" no longer runs off the screen.
- Undoing a Coach change that removed a routine puts it back in its place in the rotation, and names the planned dates it clears before you confirm.
- The tour: back goes back a step or closes the card, and a quick double tap no longer skips one.
- Garmin on iPhone: when openGym may not use Bluetooth, the Garmin page says so and takes you to the settings.
- English notes and descriptions read correctly when the app is in Arabic, Hebrew or Persian, and the words for left and right no longer touch the minus button of a set.
- The "First time" badge on the finish screen stays on one line.
- Back on the check-in screen returns to where you opened it.
- In Arabic, Hebrew and Persian plus and minus stand in front of the number, and a chosen filter chip stays in view.

### Also new since 1.4.7 (tested as 1.4.8)

**Security: if you run your own server, update it**
- The server now runs on Node 26.15.1 or newer. Older Node 26 versions have a critical security hole (CVE-2026-143945) that a request can use without signing in. Building the image yourself? A cached older Node now stops the build and tells you to use `--pull` (thanks @Drawmonster for #2265).

**Styles: a whole new look in one tap**
- Settings, Look & Home, Style: Classic as before, plus four new ones. Midnight (true black for OLED, the most contrast), Paper (warm and light, like a notebook page), Hazard (a control room at night: violet panels, mono labels, a warning stripe on the tab bar) and Quest (the blue framed menu windows of an old console RPG).
- Each style shows a little picture of itself with your accent on it. Your accent colour stays yours in every style, and seasonal themes still decorate on top.
- A style brings its own light or dark; Classic follows the Theme switch as before. Synced like the accent.
- Want to make one? A style is one small file, see docs/dev/THEMES.md.
- Thanks @Alex-Keyes for the first theme in #1996, and captainkeyes, zkssyth and seconds21ive on Discord for the mockups that started it.

**Dark animations**
- Settings, Look & Home, Dark animations: the exercise pictures on dark instead of a bright white box, always or only in dark mode. The highlighted muscles stay red, and your own photos and videos are left as they are (asked by dooglak on Discord).

**Edit today's workout, not the routine**
- Swap, add, drop or reorder exercises and change their sets, reps and weights for one date only: "Edit for today" in the preview before you start, on Home, and in the day sheet of any date from today on. The day says it was edited, "Reset to routine" takes it back, and the routine stays exactly as it was. Phones, watches and widgets start the edited version (an older app version starts the plain routine).

**Rest-pause on the last set only**
- Rest-pause can now be just your last set, the way drop-sets already could: Exercise settings, Set type, Rest-pause, Last set only. Your sets stay straight and the last one gets the short bursts after it, warm-ups in front as usual. "One long set" is still there and still the default.
- Progression reads that last set by the reps you did before the bursts, so the bursts are a bonus, not a reason to add weight.
- Saving a workout as a routine plans a rest-pause set at the reps you started with, not the whole total with the bursts.
- An older app version sees such an exercise as one long rest-pause set and keeps the setting when you edit it there.
- MCP: get_routine says how each exercise's sets are done (drop-set, rest-pause, clusters, last set only), and update_routine takes warm-ups for a last-set rest-pause.

**Stretching and mobility routines**
- A routine can be a stretching routine: routine settings, Stretching & mobility. Plan lists those under their own heading (one you put in a folder stays in its folder).
- End any workout with a stretch block: when the last set is done, or from the workout menu, pick a stretching routine and its holds go after your last exercise.
- An older app version shows them as ordinary routines and keeps the setting.

**Start a workout your way**
- Train at more than one gym? Switch on "Ask which gym when I start" (Settings, Equipment, Your gym) and openGym asks before the preview, so weights, plates and dumbbells fit the place you are in (#2014 by @toaksoy, first version by @lsopenad in #2236).
- Every list of routines looks like Plan now: favourites first, your folders, and Archive folded away at the end. From six routines on there is a search by name, folder or exercise (#2091, #1973, #2108, thanks @kusk, @andrew-manger and @xwr3, first versions by @skrillmurray in #2226 and #2225).
- Started by accident? "Discard workout" sits in the workout's menu as long as nothing is ticked (#2070 by @soulblxde, first version by @skrillmurray in #2224).
- Locker number: write it down when you check in. It stays on this device and is gone the next day (#1096 by @johannes1984, first version by @skrillmurray in #2218).
- While picking an exercise you can add it to another routine too: tap its picture (#123, thanks @xcw3 and @xwr3).

**Find it faster, type in peace**
- Exercise lists open on your favourites, then what you train, then the everyday lifts, instead of plain A to Z.
- Search knows gym short forms like bss, cgbp, ghr and hex bar, and typing just squat, curls or ohp puts the lift you mean on top. The first letter reacts about twice as fast (with ideas by @cubetes in #2149).
- Save stays above the keyboard while you type a weight, a note, an activity or your sign-in, and Enter saves your weight.
- Exercise settings open on sets, reps and weight; tap the picture to make it bigger. On small phones the large picture in a workout leaves room for your sets.
- The app tour is down to seven quick stops, and the main button always takes you to the next step. The Export & import tutorial no longer closes halfway through.

**During the workout**
- Next exercise: off, when the rest ends, or right away with the last set. Settings, Workout (#1360 by @tinny77, first version by @Creatgame in #1379).
- Number wheel, if you like: Settings, Workout, Number wheel. Tap a weight or reps and spin, or type as before. And the minus and plus buttons are bigger for everyone (#1722 by @xwr3, #2194 by @comod).
- Collapse all but the current exercise, in the workout's layout menu (idea by serlox on Discord).
- Superset warm-ups run on their own, with their rest, and then the rounds begin. Phone and watches agree on it (#2051 by @Ozzbert, first version by @lumpen-mya in #2054).
- Later sets follow a weight only if they had the same weight when you started changing it, and you can switch following off (#2156 by @ryandobsonz, #2168 by @THEclaudi1).
- A rest-pause set says what was the first part and what is the total, and + Burst is one tap away (#2129 by @chapmangj, #2071 by @iantrich).
- With progression off you can still aim for a rep range (#2125 by @seba300, #2119 by @kewinn132).
- A rest you changed during the workout is offered at the end, so the routine can keep it (#2057 by @can1flix). The counter after a rest can be switched off (#2063 by @Mufdi).
- Per side: each side keeps its own weight when a session starts (thanks @JoeRoc13 in #2046).
- New rule for weighted holds: Add time, then weight. The seconds climb through a range, then the weight goes up and the time starts at the bottom again (#1621 by @Brandon168, first version in #1622).

**iPhone**
- Auto-backup into a folder you pick, iCloud Drive or anywhere in Files. Settings, Data & backup (#1542 by @YYXXYYZZ, first version by @cubetes in #1072).
- Technique videos and your own sounds now reach your server and the ZIP backup, and a video the app cannot read is never deleted (#2204, found by @Ignacio-Ortiz).
- openGym asks before it downloads several hundred MB of sharper animations, and packs nothing uses can be deleted (#2203 by @nashole, first version by @cubetes in #2211).
- The workout no longer jumps while you scroll (thanks @cubetes in #2127).

**Watches**
- Apple Watch and Wear OS: a logged set shows its RIR or RPE when you step back, the choices go to 4+ like on the phone, and there is no RIR question after a timed set (#1603 by @cubetes, #1864 by @heller-adrian, #1582 by @alienpoop03, #2090 by @TheJotra).
- Supersets are grouped in a tinted band on the Overview, and the watch stays on your superset exercise when the phone answers late (thanks @cubetes in #2039 and #2124).
- A weighted hold shows its load (#2195 by @MatanRubin). A hold per side does both sides before the partner's turn.
- Wear OS: the buzz at the end of a rest counts as an alarm (#2122 by @victorjagu).
- Garmin: draws faster (idea by @chaos634 in #2202), one wrong "not installed" no longer stops the updates (#2144 by @mavproductions, with @seals187), and on iPhone a lost update is sent again (#2167 by @nothinqZ).
- The Apple Watch app does less work in the background (thanks @cubetes in #2162).
- Ending or discarding a workout on the iPhone or the Apple Watch ends it on the other one too, even if an app was closed or out of reach in between.
- "Check the connection" on every watch page: what works, what doesn't, the next step, and details to copy into a bug report.
- Apple Watch: "Last time" shows on every watch size when you have it switched on (#2142 by @gutegeschmack), long exercise names leave the countdown and the buttons alone (#1584 by @alienpoop03), and there is an option that keeps the crown off your numbers until you tap one (#1557 by @escobarj).
- Apple Watch: finish there, carry on with the workout on the phone, and the animations come back.
- Workouts saved from the iPhone include resting energy, so Total Energy in Apple Health is no longer the same as Active Energy (#2109 by @Mcxpay).
- Wear OS: some watches showed as "openGym isn't on it yet" although it was (#1870 by @jrgnhlvt). New and changed routines reach the watch without opening openGym there first.
- Wear OS: the buzz at the end of a rest works with the screen off even without the heart rate permission, as long as physical activity is allowed. No heart rate? The Metrics page says which permission is missing and takes you there (#2047 by @arun4sirmor).
- Garmin: rests on the phone and the watch end together on a slow connection too, and the watch catches up much faster (#2167 by @nothinqZ).
- Garmin: long workouts need less memory, so the app should no longer close itself on smaller watches like the Forerunner 245. Watches without a touchscreen show at the edge which button does what (#1592 by @patrezp). Warm-ups and sets with their own rest use it.
- Garmin: a watch that Garmin Connect wrongly calls "not installed" is now also tried before a workout starts (#2144 by @mavproductions).
- Zepp OS: a watch that is syncing no longer shows as offline.
- A set from the watch that arrives while you edit that workout on the phone is no longer lost.

**Android: Health Connect**
- Finished workouts go to Health Connect with heart rate and total calories, if you allow it. If Samsung Health skips your workouts, turn "Send sets as segments" off (#1370 by @loaspra and @adamburgoyne, with @NGroens in #1703).

**History, calendar and Stats**
- Narrow the history to one exercise, to some days, or both (idea and first version by @nicogarrr in #2024).
- The month calendar can show workout names instead of dots (#1713 by @yicho001107-alt, first version by @skrillmurray in #2227).
- Progress photos show that day's body weight and body fat. Pictures you share keep only their dates (#2015 by @Horizon8Art, first version by @ErickTorresBrownU in #2186).
- A match or a run shows on Home and in the heatmap (thanks @skrillmurray in #2221).
- "Don't count for progression" sets no records either (#2138, thanks @skrillmurray in #2220).
- Split by gym: last time, opening weights and trends stay with their own gym (first version by @lsopenad in #2235).
- The week on Home counts training days, not workouts (#2205 by @pauljura). Cardio by distance counts for the week and the challenge (#2196, thanks @tuandinh0801 in #2200).

**Fixed**
- Assisted machines: "10% lighter" gives you more help, not less, your own warm-ups go the right way, and the finish summary knows that less help is progress (#2048 and #2066 by @elmakus, #2028 by @DyskoPL, with @cxroop, @aksbhaskar and @lumpen-mya).
- Finish summary: reps per side, the right "Last time", a "Next time" that knows your deload week, and no more "lighter" when a set was added (#2065, #2095, #2098, #2099 by @elmakus, with @slvs26). Bands count too (thanks @Borgna02 in #2062).
- Unticked sets and sides no longer count as lifted (thanks @ErickTorresBrownU in #2176).
- Going from 12 to 13 reps no longer suggests a deload (#2064 by @elmakus).
- 275 exercises done with one dumbbell or kettlebell count it once. Live volume of past "Each side" sessions of these goes down, the volume saved with a workout stays (#2097 by @elmakus).
- Timed holds: pausing past the target keeps your time, Resume stays after Stop auto, and the right side starts next (#2094, #2106, #2104, #2073, #2085, #2100 by @elmakus, with @akshatgarg333).
- A pinned note stays with its exercise after a swap (#2093 by @elmakus), and "Show this next time" shows once (thanks @himanshujain112 in #2140).
- Typing 0.5 as a cardio distance works (georgeantonios on Discord).
- The "Offline" line goes away once a sync has landed.
- A 401 or 403 from your own proxy is not blamed on Cloudflare any more and never signs you out (#2078 by @seals187, with @cubetes and @ErickTorresBrownU).
- The Advent calendar's big door opens on a tap that drifts (#1653 by @shefinjose), and Rudolph stays in front (thanks @Semag in #2040).
- Exercises whose text or picture did not match: 0368, 0369, 0472, 0486, 1987, 2202 (#1912 by @0x1917, #1699 by @NoHandsCoder, #2170 by @StevenPurn, #2030 by @lenamanh410, #2052 by @wbb1225).
- Timed exercises show weight before seconds, like the others (#2210 by @0x1917). Set rows fit on narrow phones (thanks @kurktchiev in #2174, who also gave custom copies their small picture in #2058).
- CSV import reads two-digit years (#2188, thanks @tuandinh0801 in #2199). The Trainer's member search works again (thanks @ErickTorresBrownU in #2184). The Plan PDF leaves archived routines out (thanks @skrillmurray in #2222).
- An exercise that folds when it is done no longer scrolls the workout past the next one, and the next open set stays clear of the rest timer.
- Focus: a saved workout can be edited, warm-ups and sides are named, and "Last time" is the same session as in the other layouts.
- Restoring a backup asks again if a new workout arrived while you were deciding.
- What's new speaks your language from the first start.
- Small phones, large text and right-to-left languages: buttons, dates, set lines and month calendar no longer get cut or mixed up.
- Exercise settings show every number in full on small phones, also for cardio, rep ranges and Steady double progression (#2247 by @zhouxingxing49).
- History shows every record that the workout itself shows (#2259 by @duenni).
- A weight you saved in a routine without progression opens as saved, even if your dumbbell or stack list stops below it (#2197 by @duenni).
- Focus: both sides of a timed hold count as one set.
- A copy of your data set aside at sign-in shows its last workout and can be added to your profile with one tap (#1730 by @snird).
- Watch and health settings say that they stay on this device (#2037 by @TheJotra).
- When sync fails, the app names the request that failed and lets you copy the details.
- Recovery scores each side of a per-side set (thanks @cubetes in #1875). Finished things follow your own accent colour (#1628 by @tapanmeena).

**Coach**
- "Undo" takes back only what the Coach changed. Routines you made or edited since then stay (#2262, found by @alfredayeye).
- Shorter answers in the chat, and it searches the web only as much as it needs.
- A swap you accept during a workout reaches the running workout too, as long as nothing is logged for it (#1930 by @viswavishu).
- Fairer about deload weeks, calendar weeks and supersets (thanks @cubetes in #1889). A new routine no longer fails for a missing name (#2077 by @moexius), and answers from Mistral are complete (#2214 by @alexis-morain).

**MCP and self-hosting**
- Sync gets through firewalls like CrowdSec that refused longer training logs. Server and app both need this version (#1947 by @svillar).
- `log_workout` logs supersets and `get_workout` shows them (#2082 by @citizenharris). The notes you keep for an exercise are readable (#2209 by @radu781, with @skrillmurray). Carries come in metres (thanks @toaksoy in #2011).
- The calendar feed shows your next rotation session today only, not on past days (#2008 by @MpBrando, with @cxroop in #2049).
- Sign-in: linking a provider works with SESSION_SAMESITE=strict, a correct password after a pause starts no new one, and failed sign-ups cannot flood the audit log (#1798 by @cubetes).
- A short Get started page and a compose file that needs no clone (thanks @ErickTorresBrownU in #2181).
- Screens load faster (thanks @cubetes in #2148, #2150 and #2153).

**Languages**
- Many small wording fixes in every language (#2042 by @fraatti). Bangla reworked by @mrjohndoel (#2217), Finnish by @fraatti (#2035, #2041), Russian by @unabomberlive (#1697). The language list goes A to Z (@fraatti in #2031).

**Thanks**
@Alex-Keyes and everyone named above, and on Discord captainkeyes, can1flix, daviron26, dooglak, georgeantonios, kodaqi, seconds21ive, serlox, void_walker736 and zkssyth.

## v1.4.7 (2026-12-13)

**Training max, top sets and sets to failure** (ported from @giulioleuci's engine v2, #823 to #825, thanks @giulioleuci)
- New progression rules for an exercise: 5/3/1 and accumulation / intensification, both on a training max. Exercise settings has a Training max stepper (leave it empty and it starts from 90% of your best estimated 1RM) and Add each cycle; the accumulation range and the heavy phase numbers sit behind More.
- The week, the phase and the training max are read off your last session of that rule, never kept as a counter, so nothing drifts. A 5/3/1 session opens with each set on its own weight and its AMRAP sets marked to failure.
- They are per exercise only: a training max belongs to one lift, so a whole routine or the profile default cannot pick them.
- The plan line reads the week the next session opens at and the training max ("3 × 5+ · TM 100 kg", "5 · 3 · 1+"), on the routine and in the workout, failure mark included.
- Back-off sets: one step lighter as before, or a top set and then a share of it (say 85%, with its own reps). Only the top set decides how the next session goes.
- Sets to failure: No sets, Last set, All sets, or Choose sets with a chip per set. "3 × 5+" means every set goes to failure, "3 × 5(+)" some of them.
- 1RM range: your estimate now has its spread beside it (112.5–119), how far the formulas disagree at those reps. Muted next to Best in the exercise chart, on the strength rows and under the % table in Tools. A single to failure is a measurement, so it has no range. The default formula is still Epley.
- The kg/lb switch converts a training max and its step, plan files and the printout carry all of it, the Coach knows both rules, and a Coach swap leaves the old lift's training max behind. Watches get ordinary sets for now.

**Update the routine after a workout** (#1705)
- Did the workout drift from its routine? The finish summary lists the differences under "Different from <routine>": exercises swapped, dropped, added or reordered, sets added or removed, reps changed, and typed weights where the routine fixes its numbers. Tick what to keep, "Not now" changes nothing, Undo puts it back.
- Where progression sets the numbers, today's numbers are left out of it. A routine edited or deleted on another device in the meantime is not overwritten.
- Idea by @cdkooistra (#1705) and @schklom (#1581), first version by @Alex-Keyes (#1408).

**Several routines on one date**
- A future date in the day sheet can hold more than one routine now: tick each one, like the weekday sheet, then Done. Legs in the morning and a run at night both stay on the plan, the calendar feed and the reminders. An older app version still sees the first one (an idea from Discord).

**Share every set: "All sets"**
- A fifth picture on the workout share sheet: one long image with the routine, the date, the numbers and then every finished set, supersets together, records with their trophy. Warm-ups only if you switch them on. Very long workouts stop at "and N more" (idea and first version by @jiekun in #1698).

**MCP, filling the gaps**
- A write now lists the fields it did not understand (`ignored_fields`) instead of answering "saved" with nothing applied (#1613, thanks @sreich).
- `get_workout` returns the session note, each exercise's note and pin, a count of attached photos and videos (#1585, idea and first version by @elmerpc), and each set's tick time and heart rate, plus the session's start, end and heart rate (#1837, idea and first version by @diegobnx).
- Routines: per side, bodyweight and the weight step (#1614, idea by @sreich), folders (#1740, idea and first version by @KrisWragg in #1740 and #1748), warm-up sets (#1631, idea and first version by @toaksoy; the same idea by @javiclaude25-ai in #1652), and the routine note.
- Your own exercises without logging a session: `create_custom` on the routine tools and a new `create_exercise` tool, which refuses a name you already have and points at the right one (#1595, #1596, idea and first version by @enriqueqs).
- `list_favourites`: the exercises you starred, in your order, so an assistant can build a routine around what you already like. Read-only, for any token that may see workouts or plans (#1577, idea and first version by @mark-major).
- `log_bodyweight`: a weigh-in through the API, with the same "more than 15% off, sure?" question as the app (#1736, idea by @cestivan).
- The training-max rules, % back-off and sets to failure on the routine tools; `estimate_1rm` uses your chosen formula and returns the low and high of the range.
- A routine setting cleared through the MCP stays cleared instead of coming back on the next read (#1746, thanks @ege-arhan in #1827).
- Your own exercises are found by every routine and read tool, and `preview_session` uses your speed unit (thanks @cubetes in #1823).

**Stats: key lifts and sections in your order**
- Pin up to 8 key lifts on Exercise progress. The card opens on the first one, lists them first in the picker and offers them as chips, instead of opening on whatever is heaviest (idea by captainkeyes on Discord, with @cubetes and others asking too).
- Customize → Stats moves whole sections (Overview, Body, Lifts, Effort), not only the cards inside them. Hold and drag like the cards (#1833, idea and first version by @THEclaudi1 in #1835).
- Exercise progress remembers its exercise, chart and period while the app runs, instead of resetting every time you leave Stats (thanks @sharishtht in #1767).

**Routine notes**
- A routine can have a note for the whole thing, like "strict rests" or "drop the last set if short on time", up to 1000 characters. The workout shows it at the top, folded to three lines if it is long. It travels with duplicates, backups, shared plans and the printout (#1742, idea and first version by @cubetes in #1743).

**Supersets: a breather between exercises**
- An optional short rest between the exercises of a round: A, 15 s, B, then the round's rest. Off by default, under the superset's settings as Rest between exercises. Circuits keep their own station rest. Watches do not do it yet (#1656, idea and first version by @Th0masL).

**More new things**
- Rest timer: once the rest is over it counts on (+0:23) under Ready, so you can see how long you have been chatting (#1979).
- Share as image in a workout's options no longer needs the Motivation module. With it off the picture just has no streak (asked on Discord).
- Community: a routine or exercise someone else shared, and a community routine opened from opengym.ch, says it was made by someone in the community, not by a coach (an idea from Discord).
- Search: "single arm", "one arm" and "unilateral" find each other (and the same for legs). The catalogue uses both words about evenly, so half the one-sided exercises used to hide (asked by mail).
- Preview before starting shows each exercise's picture beside its name (#1856, thanks @sharishtht in #1862).
- Hold each rep: for rehab and control work, a rep exercise can hold every rep for a few seconds ("3 × 10 · hold 5 s"), and the workout has a guide that counts it. An idea from a physio user.
- Calendar: every past day offers Log a past workout, rest days and days already logged too, and opens on that date. A missed planned day keeps its Log this workout with its routines picked (asked by starraider and captainkeyes on Discord).
- Home: a body measurements card with up to four of the measurements you track, their last reading and a small trend line. Tap it for the measurements screen, Log for the check-in. Hide or move it in Customize Home (asked by tatito786891 on Discord).
- Exercises: Duplicate one of your own, or Make a custom copy of a catalogue one. Same body part, equipment, muscles and picture, a fresh history, and the form opens ready for its new name (asked by reeverm and hatsflyingcel on Discord).
- Bands: 27 colours (nine hues, each light, middle and dark) and the system colour picker for any other. Three greens you cannot tell apart are history (asked by .cognative on Discord).
- Bands count in the set arrows and in the volume when every band has a resistance, so a heavier band for fewer reps no longer gets a red arrow. On an assisted exercise more band means more help, so it reads as a step down (idea by .cognative on Discord).
- Start: the start picker can log an activity or recovery for today, the way in from Home when a rotation leaves no week strip (#1545, idea and first version by @Alex-Keyes).
- Start: once today's plan is logged, a tap asks what to train instead of starting the same routine again.
- Weigh-ins say where each one came from (Apple Health, Health Connect, an import or Manual) and how long ago. The pre-workout check-in lists the recent ones too, so a stale reading stands out (#1647, idea and first version by @dagov42 in #1728).
- Swap: any exercise you swap in keeps the slot's sets, reps or range and rest when the kind of work matches, instead of a generic 3 × 10. The weight stays the new exercise's own (thanks Discord).
- Exercise settings: the Weight stepper walks the dumbbells you own or the machine's stack, instead of adding 2.5 to land on a weight you do not have (thanks @KrisWragg in #1724).
- Progress photos, the rest of it: the camera with its self-timer (5, 10 or 20 s) and a portrait frame shared by the live view, the overlay and the picture, the overlay picker, and a tidier gallery (thanks @Borgna02 in #1316).
- Widget, Siri, shortcut and NFC starts respect "Preview before starting", and a start never replaces a workout that is already running (thanks @sharishtht in #1765).
- Coach: ask for yoga, pilates or another type and you get those exercises. The library has 109 yoga and 62 pilates exercises, and the Coach used to say it had none (#1737, thanks @skrillmurray in #1770).
- Timed holds can be rated too: How hard it felt (RPE) is in a hold's set menu, like on cardio.

**Android: the watch APK no longer fits on a phone** (#1687)
- Until 1.4.6 the Wear OS APK had a higher version number than the phone app. Installed on a phone by mistake, it replaced the phone app, and the real phone APK was then refused as a downgrade.
- From 1.4.7 the numbers are the other way round: a phone simply refuses the watch APK.
- Installed the watch app on your phone? Install this 1.4.7 phone APK over it and you get the phone app back, with your data.

**Fixes: data and sync**
- Rejoining the same account keeps local deletions and edits that had not synced yet (thanks @cubetes in #1784).
- A gym switch no longer puts a stale equipment list over an edit made on another device. Plates, dumbbells, stacks and bars remember when and at which gym they were edited, and a restored backup counts as an edit at the restore (#1723, thanks @KrisWragg in #1797).
- Bands per exercise sync and merge like every other setting, and body weight and measurements compare their newest change the same way everywhere (thanks @cubetes in #1813).
- Newer data on this device is kept at start-up, a restored backup remembers its units, and timers stop when you switch accounts (thanks @cubetes in #1807).
- A workout whose end was forgotten counts the pauses after the last set, and its end can no longer land before its start (thanks @cubetes in #1786).
- A reset no longer fails on a copy that has no workouts list.
- Editing an exercise in a routine keeps fields a newer app version added (a training max, sets to failure) instead of dropping them the first time an older phone changes the reps.
- Sync gets through a firewall that refuses gzipped uploads (ModSecurity, CrowdSec): the push goes plain instead (#1947, thanks @cubetes in #1949).

**Fixes: workout, plan and stats**
- The kneeling iliopsoas stretch no longer asks you to raise an arm the drawing never raises.
- Removing the last open set finishes the exercise and moves on, like a tick would, with Undo (thanks @bash-hike in #1676).
- A swapped-out exercise is no longer offered as one you did not get to (thanks @bash-hike in #1675).
- A session of only last time's leftovers is saved under their own routine, so the rotation moves on (#1648, thanks @umi008 in #1684).
- In a superset, ticking a member again mid-round no longer starts the round's rest (#1623, fix by @kurktchiev).
- Rotation: a routine changed for today can be changed back. Home has Change today’s plan under the today row, since a rotation has no week strip to tap (#1974).
- Rotation: its routines no longer turn up on the weekdays they had in the old fixed week, on Home, in Plan → Routines, on the streak card and in the calendar feed. Routines outside the loop keep their days (#1913, idea and first version by @skrillmurray in #1956).
- Stats: a section with nothing left to show (every card hidden in Customize, the More rows switched off) goes away with its tab, instead of leaving an empty heading (#1914, idea and first version by @faizan200991 in #1940).
- Per-side timed holds: the other side starts by itself when the switch pause ends (or is skipped), since it is the same set. The next set still waits for Play unless Timed holds start by themselves is on, and then the other side counts in once, as before (#1854, thanks @dagov42 in #1936).
- Finish summary: after a heavier top set of your own (with back-offs), "Next time" at that weight for more reps reads as a step up, not "same again" (#1964).
- Effort picker: Done and Clear rating are there from the start, so tapping + never slides Done under your thumb (#1841).
- "Planned sessions start from: Your last session" opens every set of a pyramid at last time's weight too (#1581).
- Plan → Routines: a pyramid's line shows its per-set weights instead of the old flat weight (thanks @sharishtht in #1766).
- Dumbbells logged as both bells and per bell compare correctly in the set arrows (#1657), dumbbell and kettlebell leg lifts take the small 2.5 kg step (#1659), and a goblet lift is one bell in both hands. Thanks @kewinn132 in #1715 and #1716.
- A backup exercise without its own plan leaves the original's note behind (thanks @kewinn132 in #1717).
- A one-side timed hold counts as half a muscle set, live and in Stats (thanks @THEclaudi1 in #1836).
- An exercise with zero sets shows Add set instead of crashing Focus view (thanks @cubetes in #1788).
- %1RM fields stay in step, Replace keeps a superset's fields, Repeat weigh-in is guarded and Focus view shows its label (thanks @cubetes in #1815).
- Choose measurements: on a profile that never chose, the switches show the fields the screen shows, and turning one off no longer hides all the others (thanks @thimothe-das in #1830).
- The monthly challenge shows its real progress after a workout is deleted (thanks @qrkks in #1635).
- Catalogue: seven static stretches start as timed holds, six of them per side (#1537, thanks @RClaudiuM in #1551), and the seated leg curl curls down and back, not up (thanks @bash-hike in #1674).
- Catalogue: the body-up's steps describe a body-up (forearm plank, press up onto your hands), not a bench dip, in English and the 18 languages that had steps for it (#1849).
- Home: Done badge has better contrast (thanks @THEclaudi1 in #1828), and an opened folded card is one card instead of two boxes (#1831, reported with the CSS fix by @loewe312).
- Charts: scrubbing no longer selects text or pops up the touch callout (thanks @Alex-Keyes in #1598).
- The language chip stays put in the top corner of the welcome and sign-in screens (thanks @Dhruvone8 in #1744).
- Christmas: the rest bar's star sits on the bar, not under it, right to left too (thanks @Abdaishere in #1690). Advent doors open on a tap with Reduce Motion on (thanks @THEclaudi1 in #1772).
- Settings search finds the advent calendar and Shake for a snow globe (thanks @ege-arhan).
- Rest-pause can have warm-ups again: since 1.4.6 the first set is part of the rest-pause set, so the warm-up it used to bring was gone with no way to plan one. The exercise settings offer warm-ups for it now, and say it is one set.
- Add to my plan: Next stays pinned at the bottom, so a long list of routines no longer hides it (#1967, thanks @cubetes in #2006).
- Progression: one-side lifts step by even reps, and an odd total splits 5 and 4 instead of 4.5 a side (thanks @cubetes in #1873). Triple progression holds at your heaviest dumbbell instead of starting over at the same weight, and deloads onto bells you own (thanks @cubetes in #1874).
- Per-side timed holds keep their set count in a freestyle session instead of doubling every time (thanks @cubetes in #1876).
- Programmes: %1RM targets follow a routine's dumbbell setting (per bell or both), so they are no longer half or double (thanks @cubetes in #1872).
- Stats: Planned muscle volume of a rotation counts the whole loop, not only the part that is running (#1418, thanks @Creatgame in #1902).
- Stats: the muscles Show more arrow points the right way when it is open (thanks @KuanKan410 in #1991).
- Home: the week strip shows activity and recovery dots, like the month calendar (thanks @iamteedoh in #1898).
- Circuits: the countdown fits its ring on a phone in landscape (#1911, thanks @faizan200991 in #1941).
- % back-off sets open at a weight you can load (70 kg from a 77.5 kg top set, not 69.8), on your own plates or rack when the profile lists them.
- Finish summary: under 5/3/1 or accumulation, "Next time" compares top set with top set, so the heaviest week reads as a step up instead of "lighter", and shows that set ("95 kg × 1+").
- Share image: the volume matches the finish summary, bands and counted body weight included.
- "Most reps at this weight" counts a rest-pause set's first set, not every burst, and a cluster's biggest mini-set. Volume records still count every rep.
- Finish summary: Today and Last time show rest-pause sets as "60 kg × 8+4+2+1+1" and drop sets with their drops.
- Different from: switching an exercise to rest-pause mid-workout no longer offers "3 → 1 sets".
- Preview: a hold of 3 × 0:45 per side says 3 sets, not 6, and a superset's exercises are marked.
- Tags and chips are in sentence case ("Already in", not "Already In").
- Hold each rep: the gap between holds says Get set, not Rest. Add to my plan: no strip of the list peeks out under Next.
- A % back-off reads the same on the routine and the printout as in the workout: "1 × 5 + 2 × 8 · 100 → 85 → 85 kg", not the old one-step-lighter weights.
- 5/3/1 and accumulation with an empty Training max: the routine and the printout show the training max the workout uses ("3 × 5+ · TM 85 kg") instead of the slot's old "3 × 12".
- Search: "single", "one" and "unilateral" find only names with those words, not "prone", "peroneal" or the Spanish "elevaciones".
- Search: "single-arm", "one-arm" and "one-leg" with a hyphen find the other spelling too.
- Rotation: the printout lists the loop in its order with its rest days, instead of the loop's routines on their old weekdays, and a plan file keeps the loop beside the week.
- After a reload or a link straight into a screen like a routine, the first letter you type no longer resets the screen (a routine note saved as "S").
- Start tab: starred routines come first, like on the Start sheet.
- Rotation: a day's sheet names the loop's next routine instead of "Weekly plan", and the routines outside the loop get their own heading.
- Home: "rescheduled" sits next to Today instead of being cut off after two long routine names.
- Training max hint: "90% of your best e1RM: 85 kg", since 85 is the training max, not the e1RM.
- 5/3/1 and accumulation settings no longer show a Weight stepper the training max overrides anyway.
- Superset settings: "Rest after each round" fits on one line on a phone; the default (longest exercise rest) sits under it.
- Exercise names in running text ("Replacing Barbell Bench Press", the import's "Becomes …") are capitalised like everywhere else.
- Spanish and Catalan: the body-up is called body-up, not a bench raise, and the Spanish barbell squat and body-up have Spanish descriptions.
- Importing a plan file with a "Leg Day" you already have adds it as "Leg Day 2", like a share link does.
- Bands: a screen reader names each colour swatch ("Dark Green") instead of reading out its hex code.

**Fixes: Apple Watch**
- The hidden long press no longer blocks Start. On a Series 5 with watchOS 10 Start did nothing at all (thanks @VRamses in #1587).
- Rate the last set of the workout on the done panel (thanks @cubetes in #1642).
- No more sync pill flashing after every logged set (thanks @shillbom in #1696).
- In a superset, ‹ and › cross to the partner's sets (thanks @cubetes in #1605, Wear OS too).
- The rest after a warm-up, a pyramid step or a set with its own rest is that rest, not the work rest (#1839, Wear OS too).
- The clock offset ignores replayed old messages (#1754, in #1755), and a tall list of records no longer pushes the summary's medal off the top (#1757, in #1758). Thanks @cubetes.
- An ended Apple Health workout is saved when the phone moves on to the next one, and Next or a finished rest leaves the set you were fixing (thanks @cubetes in #1792 and #1794).
- Heart rate for an early rest, widget set and side labels, the auto-hold and check-in guards (thanks @cubetes in #1819).
- The rest's effort chips rate both sides of a per-side set, not only the second (#1929, thanks @viswavishu in #1932).

**Fixes: Wear OS**
- The phone's rest alarm no longer takes over the screen while the watch app is open (thanks @cubetes in #1617).
- Rate the last set of the workout on the done panel (#1637, thanks @cubetes in #1739).
- "All sets done" is readable: bigger and white (#1638, thanks @cubetes in #1738).
- A timed hold that runs out buzzes like the end of a rest, not with a light tick.
- The heart rate clock offset is converted correctly, and disabled gyms are skipped in the gym scan (thanks @cubetes in #1821).

**Fixes: Garmin and Zepp OS**
- Garmin: a set ticked on the phone on an exercise behind the one shown brings the watch back to it, instead of the next Done landing on the wrong exercise (#1692, report, analysis and test by @KristapsBerzins).
- Garmin: the workout sent to the watch leaves out the session note, which the watch never shows, so there is more room for sets (#1729).
- Zepp OS: no more duplicate sets and per-side sets sync correctly (thanks @cubetes in #1821).
- Garmin: the buttons keep working after about 25 days without a watch restart (#1928, thanks @cubetes in #2007).
- Garmin: the Instinct Crossover opens again instead of crashing on its first screen (thanks @triplebrocode in #1918).
- Zepp OS: a server behind Cloudflare Access works, with its service token in the Zepp app's settings (thanks @nathanredblur in #1910).

**Fixes: Android**
- A rest end rung by the countdown, or by a moved end, uses your saved sound and tone instead of the defaults (#1709).
- The pre-reminder check no longer spins in a loop during the 30 minutes before a reminder (thanks @cubetes in #1796).
- Health Connect switches survive an app update. A half-written settings file used to read as "off" (#1694, reported with a code analysis by @seals187).
- A timed hold started by hand books its end with the phone, so a locked phone rings when the plank is done (#1824, iPhone too).

**Fixes: iPhone**
- An exercise animation that iOS would not start by itself (Low Power Mode) now says "tap to play", and the tap starts it.
- Lock Screen rest and hold alerts, Live Activity order, the audio session let go after use, the Apple Health weight permission and the watch's picture cache (thanks @cubetes in #1817 and #1790).
- Live Activity: the workout clock is right after a pause and resume (#1915, thanks @pvnpll in #1977).

**Fixes: Coach**
- Exercise names in plans, swaps, reviews and chat cards are in the app's language, keeping a language's own casing (thanks @tonihoohoo in #1578).
- A provider that caps a schema's optional fields (OpenRouter auto) gets its answer in JSON mode instead of failing.
- MiniMax regional endpoints work in the phone's Coach setup (thanks @octo-patch in #1650).
- With the Coach off, the subscription setup links lead to Modules instead of back to Home (thanks @Be-Woodw in #1680).
- Chat errors show even while a suggestion card waits (#1778), a streamed answer keeps its timeout and Cancel (#1780), a half-finished one-side set survives a mid-workout swap (#1782), and forgetting a local run stops it (#1803). Thanks @cubetes.
- Ollama Cloud on Android: requests say they come from openGym, so its firewall no longer answers 403 (#1948, thanks @cubetes in #1951).
- The weekday chips of the Coach's questions show each day's own short name. In Chinese all seven read 星期 (#1988, thanks @KuanKan410 in #1989).

**Fixes: import**
- Hevy: imperial exports bring their distance (thanks @jayhemnani9910 in #1589), body measurements come in, also from kg exports with inch measurements (thanks @jokinzengotita in #1666), and timed holds come in as holds (thanks @cubetes in #1809).
- A lift repeated in another superset, or done again later, stays its own entry instead of folding into the first (#1689, idea and first version by @zy19940510 in #1749).
- An unknown exercise from a CSV, Hevy or another app comes in without a body part, so wall slides and dead hangs stop counting as leg volume (#1618, thanks @jokinzengotita in #1664).
- CSV round trip keeps one-side bands and hold sides, and mixed units fall back correctly (thanks @cubetes in #1809).
- Shared plans keep the rest before the next exercise (thanks @Th0masL in #1669), and a custom exercise in one is matched with its equipment in mind (thanks @Th0masL in #1842).
- Strava: an activity starts at the phone's local time, not UTC, and keeps its time zone when the workout is moved (thanks @rafatio in #1725).

**Fixes: self-hosting**
- `REAL_IP_FROM`: nginx can trust X-Forwarded-For from a proxy on the same host (Caddy, Traefik, Tailscale Funnel), so one visitor's wrong passwords no longer pause sign-in for everybody (thanks @esantos01-lang in #1554).
- `BASE_PATH` is in the calendar feed, the Strava callback and trainer invite links (thanks @cubetes in #1776).
- The `/coach-auth` folder gets the right owner at start-up (thanks @cubetes in #1805).
- Trainer dashboard: members that tie in the sort no longer break the page (#1611, thanks @cyphx13 in #1633).
- Library quota, sound file checks, calendar icons, reminder dates, trainer logs and the summary cache (thanks @cubetes in #1801).
- `docker stop` stops the api at once with exit code 0. It used to ignore the signal, wait 10 seconds and get killed (137). It now finishes the requests in flight, saves and exits (asked on Discord).
- The compose file points at 1.4.6 images (thanks @i-yevtushenko in #1734).
- MCP connector: a sign-in that hit the token limit can be approved after you revoke a token, instead of starting over (thanks @cubetes in #1880).
- Passkey recovery on a full profile keeps the oldest passkey when adding the new one fails (thanks @cubetes in #1881).
- `GET /mcp/health` reaches the mcp container through nginx (thanks @duketopceo in #1971).
- The web app no longer tries to precache files the build deleted (#1962, thanks @pvnpll in #1968).
- The admin dashboard follows the app's language, with a Simplified Chinese pack, the identity provider and Community cards included (thanks @KuanKan410 in #1966 and #1987).
- The api tests pass on Windows (thanks @Creatgame in #1900).

**New languages**
- Hebrew, the whole interface, right to left, set lists with their failure marks included. Exercise names stay English until the catalogue has Hebrew (thanks @yosef-chai in #1718).
- Finnish, everywhere: the app, all 5,632 exercises, the watches, widgets, Siri and notifications, checked by two native speakers (thanks @tonihoohoo and @fraatti in #1593).
- Catalan, with most exercise names and steps (thanks @crazyserver in #1668).
- Japanese exercise catalogue: names, descriptions and steps for every exercise (thanks @00ReI0 in #1885).
- That makes 29 languages.

**Under the hood**
- TypeScript: the migration keeps going. The workout model, progression, sync, the watch link, imports and more shared code are typed now. Nothing you should notice, which is the point.
- NOTICE: the app store exception covers only the builds Duarte Santos publishes on the App Store and Google Play. Forks and other stores are not covered.

- The estimated 1RM no longer counts a rest-pause set's bursts as one long straight set: 60 kg x 8+4+2+1+1 now reads as the 8 it is, and a cluster set as its biggest mini-set. Records and the strength curve follow.

**Thanks**
@00ReI0, @Abdaishere, @Alex-Keyes, @bash-hike, @Be-Woodw, @Borgna02, @casungo, @cdkooistra, @cestivan, @crazyserver, @Creatgame, @cubetes, @cyphx13, @dagov42, @Dhruvone8, @diegobnx, @duketopceo, @ege-arhan, @elmakus, @elmerpc, @enriqueqs, @esantos01-lang, @faizan200991, @fraatti, @giulioleuci, @i-yevtushenko, @iamteedoh, @javiclaude25-ai, @jayhemnani9910, @jiekun, @jokinzengotita, @kewinn132, @KristapsBerzins, @KrisWragg, @KuanKan410, @kurktchiev, @lodepav, @loewe312, @mark-major, @nathanredblur, @octo-patch, @oudommeng, @pvnpll, @qrkks, @rafatio, @RClaudiuM, @schklom, @seals187, @sharishtht, @shillbom, @skrillmurray, @sreich, @Th0masL, @TheBlackSide243, @THEclaudi1, @thimothe-das, @toaksoy, @tonihoohoo, @triplebrocode, @umi008, @viswavishu, @VRamses, @yosef-chai, @zy19940510 and on Discord captainkeyes, .cognative, hatsflyingcel, reeverm, starraider and tatito786891.

## v1.4.6.1 (2026-12-07)

Google Play only, the watch app (Wear OS 10058). The phone app is 1.4.6.

- Wear OS: lists show a scroll bar while you scroll, the summary medal too. The app icon shows on black while the app starts. On round watches rows shrink at the top and bottom edge and fade out under the clock, and long workout names stay clear of the bezel.

## v1.4.6 (2026-11-30)

- Advent calendar: a present every Saturday. On 5 December openGym's little sister, openNutrition, says hello, with the way to the openGym Discord, where its news lands in #announcements. On the 12th the Christmas 2026 app icon, only for whoever opens that door, and theirs to keep. On the 19th the festive flame for your streak, a flame in a Santa hat. Door 24 is a thank-you to everyone who helped openGym along this year.
- What's new: after an update the app shows the version's top five changes once, and Settings → About has them to read again. The APK from GitHub or opengym.ch also says when a newer version is out (at most once a day, once per version), with Update one tap away. Play, F-Droid and the App Store update their own copies, so nothing there.
- Christmas: the snow on the cards' top edges comes in five shapes instead of one, so no two cards next to each other look alike.
- Coach: automatic reviews switched on before 1.4.6 keep running after the update. They waited for the Coach to be opened first; the app now carries over the yes this device already gave. The server log says why someone's automatic review was held back.
- Coach: a connection that drops before the AI answers is tried again, up to twice. On an iPhone, Gemini could fail at once with "The network connection was lost" (Discord).
- Coach: local models that refuse a JSON answer while thinking now get asked again with thinking off, and that is remembered for the model (thanks @nathancashion for #1546).
- Dumbbells you own: a workout now opens on the bells your gym has. A lift seeded from your confirmed working weight, from last time or from another gym could open at 30 kg total on a rack of 14s and 16s, and only switching gyms fixed it. It now opens at the heaviest load your rack makes at or under that number (28 kg), in planned sessions, freestyle and repeated workouts alike. (Discord, thanks unodostresteban)
- Christmas: shake your phone hard and the snow goes wild, like a snow globe. It swirls, drifts back down and melts. Shaking again stirs it up some more. There is a switch for it in Settings → Seasonal themes, and nothing happens with reduced motion on.
- Stats → Effort: with enough sets rated (five or more, and at least a quarter of your sets), the card now shows only your own ratings. The estimate for unrated sets assumes your best set of the last 90 days went to failure, so it read every set too hard: 1.5 RIR rated came out as 0.8 and "100% hard". With fewer ratings the estimate still stands in, and the card now says so. Cardio no longer counts as an unrated set.
- Strength levels: graded by your body weight on the day of the lift, not today's. With no weigh-in that day, it takes the line between the last weigh-in before and the next one after, or the nearest one if there is only one side, up to a month away. The session with the best lift for its body weight sets the level, the next step is worked out for your weight today, and the exercise details say which lift and which day it was graded from.
- Body weight on a given day now follows one rule everywhere (relative strength, strength levels, volume with body weight counted, the calorie estimate): the line between the weigh-ins before and after. Volume used to take only the nearest one.
- Sets per muscle: a one-arm or one-leg set with only one side ticked counts as half a set instead of none, in Stats and on the live session map.
- Stats → Customize: the More list (Journal, Tools, Body measurements and the rest) can be hidden as a whole, folded, or trimmed row by row with a switch each. Hide Body weight too and the Body part leaves the index.
- Stats → Exercise progress: the Top set chart now includes old workouts that were saved with only a date and no start time. The Est. 1RM chart already counted them.
- New here? Your first workout asks how it should look: one exercise per page, or the whole workout as a list with its ticks, each with a tiny picture. The app tour's ⋯ stop now says where the layouts live too (thanks Discord).
- First launch: the language sits in the top corner of the very first screen (the welcome screen in the apps, sign-in on the web), already set to your phone's, one tap to pick another. Handy if your phone speaks the language you are learning and you would rather lift in your own (#1037).
- Warm-ups: set your own warm-up ramp once in Settings → Workout (say bar × 10, 50% × 5, 75% × 3) and every automatic warm-up uses it instead of ours. An exercise switched to My own starts from it too, so no more typing the same rows into every exercise (#1423).
- Share with a friend: on your own server the link now points to that server, so a friend on the same server lands straight in it. The phone apps keep the opengym.ch link, which opens the app and has a box for your own server. A hand-made yourserver/r#... link opens too (#1337).
- Daily check-in on the watch: start a workout on your Apple Watch or Wear OS watch and it asks sleep, energy and soreness first, three taps or one to skip, once a day. The answers land in your check-in history, journal and insights like the phone's. On for everyone who uses the check-in, off with "Ask on the watch too" under Settings → Workout (#1535, thanks @loewe312).
- VoiceOver and TalkBack: a choice like Off / RIR / RPE in a settings row is named by its row ("Effort per set"), and a titled group by its heading. At Larger and Largest text a row's value wraps instead of ending in "…", the biggest phones get long values under the title too, and the accent dots have a full 44 pt tap area (thanks @cubetes, from #1127).
- Android: Settings → Alerts → Light up the screen at rest end. On, as before; switch it off and a locked phone in your pocket stays dark at the end of each rest while the buzz and the sound still come (#1475, thanks @cubetes, whose #1476 had the idea).
- Machine weight stacks are quicker to set up: the sheet says which field adds one weight and which fills a whole run, and the run goes from the lightest plate to the heaviest ("Up to") instead of asking you to count them (#1163).
- Import: the activities.csv from your Strava archive brings years of runs, rides, swims and matches in as activities, without the gym sessions and walks. A run that Health Connect or Apple Health already brought in is not counted twice (#1313, thanks @christophercuongkim, whose PR had the idea).
- Import: Anneal's CSV export comes in as it is, warm-ups, timed sets and pounds included (thanks @BisonMeatMan, #1061).
- Exercise videos: a tap pauses the built-in animation right where it is, so you can study the bottom of the squat, and a second tap carries on from there. Scrolling it out of view and back no longer starts a paused one again (thanks @m-ridha, #1271).
- Settings → Workout: Rate warm-ups too. Switch it off and warm-up rows lose their RIR or RPE cell in every layout and in Focus, so you only rate the sets that count. Ratings you already logged stay (#1374, thanks @lodepav, whose PR had the idea).
- Russian and Ukrainian exercise names read in sentence case: "Подъём на носки с гирей" instead of every word in capitals, which nobody writes in those languages (#1247).
- Settings → Plan & schedule: the week can start on Saturday too, not only Monday or Sunday. The Plan list, the Home strip, the calendar and every "this week" number follow it (#1216).
- Log a past workout: Type it out instead. Write the session the way it sits in your notes, one exercise per line ("Bench press 60x8, 60x8, 62,5x6", "Squat 100kg 5x5", "Plank 3x60s", "Treadmill 20 min 3 km"), and each line shows what it was read as while you type. A line it cannot read says why, a tap picks another exercise, and nothing is saved until every line makes sense. Kilos, pounds, body weight and decimal commas all welcome (thanks @mtahle, whose #1541 had the idea).
- Self-hosting docs: how to run both containers without root, capabilities or a writable filesystem, and the three things that break if you get them wrong (thanks @jtravesi for #1540).
- Home: two workouts on one day both show. Each gets its own row under the week, in the order you did them, and opens its own details; the row used to name only the last one (#1538, thanks @kusk).
- Fixed: the week and month recap comes back too. Its × used to keep it away even after switching Week and month recap off and on; now the switch brings it back, and Customize Home lists it as hidden until the next recap with Show (thanks Discord).
- Fixed: moving things around a superset by press and hold. In the routine editor a row that slid past a superset could not be taken back, and the rows jumped; in a running workout an exercise could not get below a superset at the end, a superset not above a short exercise at the top, and a card you had opened could fold up after the move. They all follow your finger now.
- Check-in reminders: the shortcut row on Photos and Measurements can be switched off in the reminder sheet ("Shortcut on Photos and Measurements"). Settings → Notifications keeps it either way.
- Webhooks: a new Workout started event, sent once when you start a session, so your smart home can dim the lights or your status can say you are at the gym. The same id comes back when the workout finishes (#1152).
- MCP: a new get_measurements tool reads your body measurements, with each field's change and unit, for a token allowed to see Measurements. muscle_balance takes any dates now, not only this week or month, so "what did I neglect in October" has an answer (#1205, thanks @aleixalonso, and #1099, thanks @danpetrv, whose PRs had the ideas).
- MCP: create_routine and update_routine can set a progression rule (for the routine or one exercise), a rep range like 8 to 12, supersets of two, three or a whole circuit, and the bands a band exercise starts with. A weight on a band exercise is turned down with a reason now, instead of quietly stopping its bands from ever going up (#1258, #1257, #1371).
- Sync: the phone sends your profile gzipped to a server that takes it, so each set uploads about a tenth of what it did. Older servers and older apps keep sending and taking it plain, and the server caps what a gzipped upload may grow to (#1489, thanks @cubetes, whose #1490 had the idea).
- Progression: adding or dropping a set under double or steady progression no longer starts the exercise over with "Plan changed". A set more or less does not move where your rep range stands, so a raise you earned still comes (#1530, thanks @Brandon168 for #1533).
- Ladder rule: a per-side rung climbs two reps at a time, so each side gets whole reps instead of 3.5 (#1441, thanks @cubetes).
- Fixed: the live Calories tile counted every workout as weight training, so an hour's walk read 300 kcal live and 188 once saved. It now uses the same estimate the saved workout gets, and a finished workout's detail shows that number too (#1368, thanks @sharishtht for #1369).
- Save as routine from a session you did not plan (or one you imported) keeps its drop-sets and its per side, instead of leaving them for you to set again on every exercise (#1261, thanks @CodeInIA).
- Stats: every year you trained in gets its Your year row, not only the newest four. Long-time lifters, this one is for you (#1116, thanks @felixr234).
- Body map: the slips on the side of your ribs are the serratus now, so an oblique exercise no longer lights them up (#1263, thanks @Ituking for #1522).
- Library: the two "lever chest press" entries are told apart. The one with plate horns is "lever chest press (plate loaded)" (#1502, thanks @Ituking for #1519).
- Fixed: two progression reasons ("Stuck for ... sessions. Hold ..." and the Epley deload one) showed in English in every language (#1318, thanks @RodiAda).
- Fixed: ChatGPT can add openGym as an MCP connector. Its sign-in said it preferred a key and was turned away, even though it also signs in without one (#1251, thanks @christophercuongkim for #1305).
- MCP: create_routine and update_routine can set a cardio exercise's minutes, speed and incline (#1270, thanks @FerrumLogic for #1520).
- API tokens: a token allowed to change plans can now also change how an exercise is loaded (per side or one stack, the bar or machine weight), instead of getting refused (#1425, thanks @joeshipssw for #1528).
- Reduce Motion: an exercise's animation opens on its still picture, and a tap still plays it. The "tap to pause" hint is a real button for the keyboard and screen readers too (thanks @lodepav, #1513).
- Reduce Transparency: the timer, toasts and the other frosted bars really go opaque now. The opaque look was written in the wrong spot and lost to the see-through one (#1372, thanks @TheBlackSide243).
- Effort picker: an unset exact value says "Not set" instead of a dash that read like a third minus, and the - and + buttons say which scale they step, RIR or RPE, to a screen reader (thanks @lodepav, #1511, #1512).
- Fixed: closing a sheet that was opened over another sheet no longer forgets where the page underneath came from (thanks @lodepav, #1510).
- Android and iPhone builds made straight from the source tree (F-Droid's, for one) include the splash screen plugin the app already uses (thanks @lodepav, #1508).
- Progress photos: the camera fills the screen again instead of a square in the middle, comparing lets you pinch a photo to zoom in (the shared picture shows the same crop), and Compare moved under Take photo and Add photos, with its buttons pinned to the top while you pick (#1315, thanks @Borgna02, whose #1316 showed the way).
- Android gym reminder: the arrival check is much easier on the battery. Far from the gym it uses cheap Wi-Fi and cell location and only turns to GPS for the last few hundred metres, and it stops after 5 minutes of not getting any closer, so living or working near your gym no longer costs up to 45 minutes of GPS a day (#1477, thanks @cubetes, whose #1478 had the idea).
- Coach: exercises it creates for you keep their equipment, main and supporting muscles and other names, instead of arriving as a bare name. Give it a table of your own exercises and the muscle map and equipment filters get it right (#1250).
- Coach with your own key: an answer cut off because you switched apps or locked the phone is no longer lost. The phone asks again, once, when you are back, and says it picked up where it left off; you still get one reply, not two (#1290).
- Cloudflare Access: a phone that could not read its service token at start (an iPhone opening the app in the background while locked, say) no longer quietly sends every request without it until you save it again. It keeps what it had, reads it again on its own, when you come back to the app and when you tap Try again, and the token is now readable once the phone has been unlocked after a restart. When Cloudflare Access itself says no, the app says so instead of "server unreachable" (#1529).
- Exercise list: leg presses and hack squats no longer name the calves as a muscle they work. The body map already left them out since 1.4.5; the list of muscles under the exercise said otherwise (#1034).
- Static stretches start as timed holds: picking a hamstring stretch, child's pose or one of 434 others now opens it as 3 × 30 seconds instead of 3 × 10 reps. Stretches you move through (toy soldiers, neck circles, cat cow) stay on reps, and routines you already have keep what they are (#1537).
- Exercise list: "dumbbell incline breeding" (0316) is now the dumbbell incline fly (palms forward), with fly steps to match. Its name had turned into a press or even a curl in several languages (#1302, thanks @Ituking).
- Fixed: the cable assisted inverse leg curl counts its weight as help, so progression asks for less of it, not more. The exercise list can now mark any exercise as assisted, not just the machines (#1220).
- Fixed: rest-pause's first set is a work set now, not a warm-up. It counts in your volume and records, the set reads like 60×8+4+2+1+1, and a planned rest-pause finally moves up when you get every rep (#1252, thanks @jclainezr for the report and #1253).
- Fixed: changing one set's weight only carries on to the later sets that had the same weight. A pyramid of 70, 85, 100, 110 with set 2 made 95 stays 70, 95, 100, 110 instead of flattening to 95 (#1166).
- Fixed: "Leave body weight out of my year" can be taken back. The story offers Undo right away, and Settings → Look & Home has a Body weight in my year switch for later (thanks Discord).
- Fixed: a workout you kept out of progression shows on Stats again, in the Activity heatmap, Recent workouts and the streak. It still stays out of volume, records and muscle balance, as promised (thanks Discord).
- Workout in the List layout: hold an exercise's top line (or drag its grip with a mouse) to move it, a superset as one block, the same way as every other list. Move up and Move down stay in the exercise's ⋯ menu for the keyboard and screen readers, and the Cards layout keeps them too (thanks Discord).
- Fixed: Challenges and the recovery tip come back once you ask for them. After their × they used to stay away even with the switch back on; now Customize Home lists them as hidden until next month or for today, Show brings them back, and so does switching Monthly challenges on again (thanks Discord).
- Apple Watch: with the same exercise twice in a workout (back-off sets, say), skipping or rating a set on one no longer skips or rates the same set on the other (#1455, the fix from @cubetes' #1139).
- Devices: a small link sign in the workout bar says whether your watch and sync server are there, and a tap opens a Devices sheet with each one's state and what to do when it is not answering (thanks @cubetes for #1160).
- Wear OS: the calories your watch measured go to Health Connect with the workout, less what your body burns at rest anyway, instead of the phone's estimate. A workout that ended by itself still gets the estimate (#724, thanks @cubetes for #1173).
- Apple Watch: the start screen shows an iPhone sign beside the clock, green while the phone is in reach and an orange crossed-out one with "Phone away" when it is not (thanks @cubetes for #1198).
- Wear OS: the start screen says along its bottom edge whether your phone is connected or away, in words and with a phone sign, checked every 30 seconds while it is up (thanks @cubetes for #1199).
- Watches: every routine now travels to the watch as its own file, so none drop off however many you have, and Settings → Apple Watch and → Wear OS watch show one status pill that says whether the watch has them all and what to do when it doesn't (thanks @cubetes for #1329).
- Watches: your routines show under their folders like on the phone's Plan, and archived ones stay on the phone (thanks @cubetes for #1276).
- Wear OS: the same medal for your workout summary, turned with the crown or a swipe (thanks @cubetes for #1328).
- Apple Watch: the workout summary is a medal now. Your time on the front, turn it with the crown or a swipe for sets, volume, records, heart rate and calories (thanks @cubetes for #1314).
- Watches: write the workout's note from the Overview, under Finish. If you changed the note on the phone in the meantime, the phone's version wins (thanks @cubetes for #1330).
- Watches: tap +15 or -15 during a rest and a small circle next to the countdown shows the net change, "+30" or "-15" (thanks @cubetes for #1319).
- Watches: "Up next" on the rest screen says which set out of how many, "Bench Press, set 2/4", like the set count at the top. A long name gives way before the count does (thanks @cubetes for #1435).
- Android: the Wear OS watch APK is now called openGym-WearOS-watch-only on the release page, and if it lands on a phone anyway it says it is the watch app instead of quietly replacing the phone app. The phone's own updater never picks the watch, Offline or F-Droid APK, whatever order GitHub lists them in (#1359).
- Apple Watch: the rest page's back button and the keypad's cross and check sit in from the rounded corners, where an Ultra cut them off, and the set count beside the heart rate shows "2/4" again instead of "..." (#1414).
- Watches: the last three seconds of a rest tap your wrist once each, like a timed hold's count-in, so you know it is time without looking (thanks @cubetes for #1287).
- Wear OS: a quarter of the screen is enough to swipe to the next metrics page. Half a screen on a small watch kept springing back to the numbers (#1288, thanks @cubetes for #1289).
- Apple Watch: the workout summary scrolls with the crown straight away, no touch needed first (#1308, thanks @cubetes for #1310).
- iPhone: +15, -15 and Skip on the watch move the phone's rest alarm and Live Activity countdown even while the phone is locked in your pocket, so it no longer rings at the old time (#1405, thanks @cubetes for #1406).
- Apple Watch: the iPhone sends the watch its workout as plain ASCII. One "×" in a history line made the whole message count double, and a big workout could go over the limit and lose its "last time" lines (#1469, thanks @cubetes for #1470).
- Fixed: finishing on the watch while the phone showed "That's the whole workout!" left that sheet under the summary, so closing the summary asked you to finish a workout already saved (#1278, thanks @cubetes for #1279).
- iPhone: a workout you forgot to finish no longer keeps the phone's own heart-rate session running all night. It ends and saves by itself once "Still training?" goes unanswered, even with the phone locked. A long hold also pushes that question back instead of asking mid-plank (#1464, thanks @cubetes for #1465).
- Fixed: "Still training?" no longer turns up on the phone after you finished the workout on the watch (#1280, thanks @cubetes for #1281).
- Apple Watch and Wear OS: every routine reaches the watch, not only the first eight besides today's. When the message gets too big, the last ones wait on the phone instead of all of them (#1273, thanks @cubetes for #1274).
- Watches: the weight wheel moves 1.25 kg (2.5 lb) a notch at most, so a squat no longer jumps from 100 to 105 kg. A finer step you set for an exercise is kept, and a weighted hold gets the same wheel (#1284, thanks @cubetes for #1285).
- Watches: the keypad's check mark closes it with nothing typed, keeping the number you had, instead of sitting there looking broken. Both its buttons take a tap anywhere on their shape (#1282, thanks @cubetes for #1283).
- Wear OS: the same for timed holds. One that the phone logged first ends on the watch, unlogged, instead of logging the next set too (#1427, thanks @cubetes for #1428).
- Apple Watch: with "Timed holds start by themselves" on, a hold that ends on the phone first now ends on the watch too, without logging the next set as well (#1409, thanks @cubetes for #1410).
- Apple Watch and Garmin: a workout you paused on the phone is never ended as forgotten, and on the Apple Watch the heart-rate session rests with it. One sat paused for 50 minutes and was ended for you (#1449, #1467, thanks @cubetes for #1450).
- Fixed: on Android, a rest that was already over by the time its countdown started could crash the app. The countdown card now always shows up before it goes away again (#1453, thanks @cubetes for #1454).
- Garmin: two ways the watch app could quit in the middle of a workout are gone: the effort screen after the phone changed that exercise's sets, and a workout or routine without a name at its summary or on the start screen. If your Forerunner 255 still closes on you, tell us which button you pressed (#1294).
- Garmin: supersets no longer stall on "Next exercise is on its way from your phone". The watch gets the next superset before you reach it, and when it does have to wait, it asks the phone again within seconds instead of minutes (#1295).
- Garmin: long circuits fit on the watch. Six exercises used to be too much for one message, and the exercise you were on could be the one left out (#1471).
- Garmin: with "Timed holds start by themselves" on, a hold that ends on the phone first now ends on the watch too. One hold, one rest, one set in your log; the watch used to log the next set as well (#1403, thanks Mircuz for the video and @cubetes for #1404).
- Fixed: Back closes Your month and Your year, on Android and in a browser. It used to change the page underneath (or, on Android, offer to leave the app) while the story stayed open.
- Smoother on slower phones: the first letter typed in Library or the exercise picker no longer stalls (the search is prepared while the phone is idle), the first set you tick no longer waits for the sound to get ready, and Stats opens without a forced layout pass.
- Zepp OS: "Phone out of reach" shows again when your routines come in pages; it takes the place of the streak's caption.
- Battery: the ring around the Start button pings three times when a workout begins and then rests, instead of pulsing for the whole workout. On Android it alone kept the screen redrawing the whole time.
- Coach: automatic reviews only go to the AI provider you said yes to. If you switched them on before this version, open the Coach once after updating and confirm: until then they pause, since the server cannot tell which provider you agreed to back then (#1500).
- Customize Home and Stats: hold a card and drag it where you want it, or drag it by its grip. The others make room as it passes and it glides into its slot, with a light buzz on the way. The list only offers the cards that have something to show today (Your week, for one, shows after a week ends), plus the ones you hid; one you turn on that has nothing yet says it will show up when there is something.
- Moving things works the same on every list now: hold a row until it lifts (a light buzz), drag it, and the others make room; let go and it glides into place. That is Plan's routines (no need to tap Edit first, Edit stays for deleting), the rotation's loop, a routine's exercises, Customize Home and Stats, your resistance bands and a ladder's rungs. With a mouse, the grip on the left picks a row up at once. The move arrows are gone from sight; a keyboard and a screen reader still have them.
- Plan and workout swipes: the Delete and Duplicate side is its colour all the way to the row, with no paler strip in between.
- Your motion and text size choices and the voice for spoken cues are saved with your profile, so a second phone or the web app signed in to the same server uses them too. The Live Activity switch stays per phone.
- Fixed: switching on Per side for an exercise logged with bands no longer hides the band chips in its settings or drops the planned bands. Each L and R pair starts with them, and the set reads "L 12 · R 12 · Red" (#1351).
- Photos: a HEIF photo whose file names a newer brand first is read by the brands listed after it, instead of being refused as "That file type isn't supported". A likely cause of iPhone photos being refused in a workout (#1268); not yet confirmed on an iPhone.
- Fixed: Gemini can add openGym as an MCP connector. It registers six return addresses and the server took at most five (#1297).
- Zepp OS: the start screen offers every routine. With more than fit, they come in pages with ‹ and › at the bottom; before, only two more besides today's could be started from the wrist (#1479).
- Fixed: on Android the file with what openGym read from Health Connect (sleep, heart rate variability, body composition and so on) no longer goes into the phone's Google backup or a transfer to a new phone. It was meant to stay on this phone.
- Garmin: the watch app now runs on older Garmins too: fēnix 5, 5S, 5X and Chronos, Forerunner 645 and 935, D2 Charlie and Delta (S, PX), Descent Mk1 and Approach S62. That is 12 more models, 130 in all, checked in Garmin's simulator and not yet on a real wrist, so tell us if yours looks off.
- Fixed: on Android the end of a rest made no sound while the app was open. The beeps for the last seconds played, the final sound only came with the app in the background. It plays on screen again, and still only once (thanks Santiago, by mail).
- Apple Watch: on the rest screen the effort chips and the workout time sit a little in from the edges. On a 42 mm Series 12 the outer chips and the time ran under the display's rounded edge (thanks Karim, by mail).
- NixOS module (contrib/nix): it no longer switches off nginx when its own nginx option is off. On a server where nginx runs other sites, enabling openGym shut them all down (thanks Lumine, by mail).
- Routines library: a submission can no longer get lost on the way to review. If the message to the reviewer fails, it is sent again until it arrives (a mod's routine sat unseen on 2026-11-15, thanks @seals187). And a routine written in a language you do not read comes after the others in the list.
- Home and Stats are yours to arrange: Customize at the end of either page (or Settings → Look & Home) shows, collapses or hides each card and moves it up or down. A collapsed card is one line that opens on a tap. On Stats a card stays in its own part (Overview, Body, Lifts, Effort), and a part with nothing left in it disappears. It syncs with your profile (#1119, thanks @seals187 and Drakwen on Discord).
- Fixed: "Add several at once" for a weight stack or your dumbbells opens the full keyboard on the phone. The number pad had no Return and no space, so on an iPhone a list could not be typed, only pasted (#926, thanks @johannes1984).
- Android: when pairing cannot reach your server, the message now ends with what the phone itself said (no such host, an untrusted certificate, connection refused), so "my browser opens it" has an answer (#870).
- Fixed: a timed exercise done per side no longer runs off the right edge of the phone. Left and Right are the short L and R badge there, as on a reps exercise (#1239, thanks @DomHeadroom).
- F-Droid build: the app's own code is shrunk with R8 now (about 12 MB down to 2.4 MB), as F-Droid asked. The other Android builds are unchanged.
- Android updater: when a release has no checksum file next to its APK, the app reads the hash from the release's combined SHA256SUMS instead of stopping with "Checksum not available" (#1223, thanks @dagov42; #1256). That is what blocked the in-app update to 1.4.5 for a day. The release itself is checked for its checksum files before and after publishing now.
- Fixed: a FitNotes export with an inch mark in an exercise name (Step Ups 16") imports whole. The mark used to swallow the rows after it, so hundreds of sets went missing (#1106, #1227, thanks @ivenos).
- Spoken cues: the first set of a workout is announced as it begins, and in a superset or circuit every exercise is announced as you move to it, not only the first one (#1210, #1241, thanks @dagov42).
- Fixed: importing a body CSV no longer skips a day that already has data. A weigh-in with a different weight joins the day as another reading, and measurements fill the fields the day did not have. What is already there is never overwritten (#1206, #1246, thanks @dagov42).
- Phone: typing a weight or reps no longer writes your whole profile to storage on every keystroke. It waits a moment like any other change, and a ticked set is still saved at once (#1089, #1201, thanks @cubetes).
- Calendar feed: building it is much faster on a big profile, so a calendar app fetching it no longer holds up the server (#1203, thanks @liluzigrt).
- Fixed: the Coach showed raw JSON under a superset or cardio suggestion. It says it in words now (#1147, #1145, thanks @cubetes).
- Fixed: Got it, Apply and Dismiss on a Coach card work on the first tap, and the reply no longer shows up twice (#1148, #1146, thanks @cubetes).
- API tokens: your gym check-in cards are never part of what a token can read (#1179, thanks @liluzigrt).
- For forks: a build can name the repository its updates come from (VITE_UPDATE_REPO), so a fork's APK finds the fork's releases (#1254, thanks @dagov42).
- Android: pulling past the top or bottom of a page no longer stretches the whole app, tab bar included, and the page's scrollbar is gone (#1177, thanks @RodiAda).
- Screen readers: a chart has a name and says where its line starts and ends, and the goal if there is one (#1228, thanks @Creatgame).
- Screen readers: a body map you cannot tap says which muscles it shows instead of reading out every shape (#1230, thanks @Creatgame).
- Indonesian: more natural wording across the app, the watch and the trainer notifications (#1238, thanks @m-ridha).
- Bengali: the newer strings say আপনি and use everyday wording like the rest (#1234, thanks @mrjohndoel).
- Fixed: with a rotation and Workouts per week set, Planned sets in Stats follow your week instead of one turn of the loop. A loop of six sessions at four a week plans four sixths of its sets, and a routine the loop names twice counts twice (#1249, thanks @avikl).
- Fixed: on an exercise's page, "Your photo or video" and the description under it no longer touch. There is a gap between the two cards now (#1260, thanks @unabomberlive).
- Garmin: the watch app now runs on the fēnix 9 line (fēnix 9, 9 Pro and 9 Pro Solar, every size), the Forerunner 70 and 170, Enduro 4, MARQ (Gen 3), Approach S50 and S72 and the D2 Air X10. Some older watches it had skipped are in too: fēnix 5 Plus, Forerunner 645 Music, the first MARQ, Descent G1, D2 Air, Venu Sq Music and the Legacy Hero and Legacy Saga watches. That is 36 more models, checked in Garmin's simulator and not yet on a real wrist, so tell us if yours looks off.
- Logging a workout after you trained? Mark all sets done is now in a live workout too, under ⋯ More. It asks first, starts no rest timers and the toast has Undo (thanks Discord, #1345).
- Start workout: the other routines sit under their folders like on Plan, so two Leg Days from different blocks are no longer twins. A folder folds here too, and the Archive starts folded (#1347, thanks Discord).
- Home: tapping today's row once the workout is done opens what you did, instead of starting the same routine again. Up for round two? Start another session is right there (thanks Discord).
- Plan: Edit keeps your folders. Each one has its header while you delete or drag, and a drag moves a routine inside its folder. You don't need Edit to reorder any more, by the way: hold a routine to move it (#1534).
- Add to my plan: tick as many routines as you like, set the sets and reps once, and the exercise lands in all of them (#1466, thanks @devcoons, whose #1134 had the idea).
- Library and the exercise picker: pick more than one equipment or type. Cables and dumbbells together, say, and each pick gets its own chip to clear. The muscle map's list works the same (thanks Discord).
- Your own exercise's photo: tap it to see it full screen, pinch to zoom in on the details and drag to look around. A tap or Back closes it (thanks Discord).
- Body weight: a weigh-in more than 15% off your last one asks before it is saved, so 7.8 for 78 does not wreck your curve. Fix it goes back to the number, Save as typed keeps it, and editing a weigh-in never asks (thanks @lodepav, whose #1514 had the idea).
- Exercise settings in a workout keep what you changed however you close them: swipe them away, tap outside or go Back, and the new rest time or per-side switch stays. Its button says Done now (#1079, thanks @lodepav, whose #1213 had the idea).
- Changes kept for a server that is never coming back can go now: Settings, the Changes kept row, Remove. It warns first that they are gone for good, with Save as a backup file right above it (#1269).
- Search: type a machine brand you set for an exercise at your gym, like Technogym or "life fit", and that exercise comes up first. Other words still narrow by name, so "life fitness press" keeps the presses (#1082, thanks @lodepav, whose #1211 had the idea).
- History: with two gyms or more, each workout says which gym it was done at, on its row and in its details. A gym you renamed shows its new name (#1097, thanks @lodepav).
- Settings → About: Report a problem opens the bug form on GitHub with your app version and device already filled in. It is only a link, the app itself sends nothing (#1482).

## v1.4.5 (2026-11-14)

**Apple Watch, redesigned and in step with the phone**
- Watch redesign: idea and first versions by @cubetes (#832 to #966), and so is most of the last round (#1066, #1068, #1069, #1076, #1100, #1107, #1108, #1187, thanks @cubetes).
- The watch wears openGym's look: the app's greys, its rounded type and its accent colour (your own, if you picked one on the phone). On watchOS 26 every button is Liquid Glass. The start screen says Today beside the clock, tells you how big the routine is (exercises and sets) and has one big Start, with the other routines as rows under it.
- The watch speaks all 26 of openGym's languages: Czech, Danish, Persian, Indonesian, Lithuanian, Swedish and Vietnamese are new.
- One session screen instead of a stack of pages: the set in the middle, the rest on the same page after it, and a swipe right for the Overview with every exercise, its sets and supersets grouped. Tap a row to jump there. Finish is a one-second hold at the bottom of the Overview, so a workout never ends on a stray tap, and the Overview comes up by itself after the last set.
- The set page reads like Apple's Workout: which set it is on a pill beside the clock, the exercise big under it (warm-up, left or right beside it), the numbers in boxes with their names on top, last time, and one wide Done. The Digital Crown turns the outlined number one step per click, in the exercise's own steps, and never flips exercises again; tap the other box to hand it the crown, tap an outlined box again for a keypad when you need 62.25 kg.
- Fix a set you already logged: ‹ goes back to it with what you logged, change a number and Save. › goes forward, past the set up next too.
- The rest: a big countdown beside the clock, your heart rate and the workout's time, and Up next with the next set's weight and reps, so you can load the bar while you breathe (#1100; #911, thanks @rhjensen79 for the idea). Rate the effort while you rest: four chips (RIR 0, 1, 2, 3+ or RPE 10, 9, 8, ≤7, whichever the phone logs), one tap and it's on the set. −15 s, Skip and +15 s wait a second before they take a tap, and ‹ opens the set you just did to fix it while the clock keeps running.
- Timed holds: a big countdown with a bar that turns orange for the last five seconds and a click for each of the last three. Finishing the workout mid-hold logs the seconds you held instead of dropping the set. Per-side sets say Left or Right on the set, the hold and Up next, and supersets name their partner under the exercise.
- Metrics is a stack now: the summary the way Apple's Workout draws it, then Heart rate (average, max, min and a line of the whole workout), Effort (how hard each exercise was), Zones (time in each heart-rate zone) and Muscles (sets per muscle today) (#1068, #1108, #1187). Zones works from your date of birth in Apple Health and only asks for it once you switch on Settings → Integrations → Apple Health → Birth date, for heart-rate zones. Apple's own music controls are one more swipe away, and lowering your wrist on the Overview or the music takes the watch back to the set.
- The Overview shows each exercise's picture, the still of the animation the phone already sends for the workout, greyed once it's done.
- The weigh-in, the summary and "All done?" got the new look. "All done?" is a card instead of a system alert, says how long nothing happened, sends Finish to the Overview's hold, and goes away by itself when you log a set on the phone. The summary shows the time big, and its Done ignores taps for its first second.
- It follows the phone: a set ticked on the iPhone moves the watch to the next one, on that exercise or another, and the last set of an exercise takes it to the next exercise instead of leaving it on "All sets done" (#1066, thanks @cubetes). A rest paused on the phone stands still on the wrist, with only Skip live.
- A rest that ran out while the screen was off goes back to the set page when you raise your wrist, and never starts a timed hold nobody saw (#1101, #884).
- The watch says plainly whether your sets reached the iPhone: a small orange arrow with a count beside the clock while sets are on their way (a crossed-out phone when it is out of reach), "Waiting to sync 3" or "All synced" on the Overview and the summary, and the count on the complication and in the Smart Stack, even after the workout ended. It comes straight from the outbox, so it is right after a relaunch too.
- Calmer, clearer motion: screens fade into each other instead of cutting, ‹ and › slide the set in from the side you went to while the arrows and Done stay put, and the 3-2-1 before a workout (or a hold that starts by itself) drains its ring smoothly, springs each number in and ends on GO! in the full ring. With Reduce Motion on it's short fades only, and in Always On nothing moves.
- Long names fit: workout and routine names keep clear of the round corners on every case size, a long exercise name gets smaller or takes another line instead of ending in "…", and Skip shows its symbol where the word does not fit. Checked in the simulator on 40, 42, 46 and 49 mm, in German and Russian and at the largest text size.
- Fixed: the end of a rest or a timed set keeps you in the app instead of dropping you on the watch face, and the rest countdown no longer crashes at 0:00 (#936, #883, thanks @cubetes in #955). With Apple Health off, watchOS can still go back to the clock, and the Overview now says how to avoid that.
- Fixed: a snapshot from the phone no longer undoes a ±15 s on the watch or brings back a rest you skipped there, and the summary keeps its heart rate when watchOS ended the workout session itself (thanks @cubetes in #1073).
- On the iPhone, Settings → Watches → Apple Watch says for each state of the link what to do next and keeps itself up to date while it's open. Apple Health opens the Apple Health page straight away (#1069), the rest timer is picked from two pictures of the watch, Calories works and the "Time so far" switch that did nothing is gone (#1076, thanks @cubetes).

**Wear OS, the same watch on every Wear OS wrist**
- Wear OS gets the watch redesign, idea and first versions by @cubetes, and so is most of the last round (#1024, #1027, #1029, #1030, #1031, #1033, #1165, #1168 to #1172, #1174, #1175, #1180 to #1184, #1188, #1189, thanks @cubetes). Pixel Watch, Galaxy Watch and every other Wear OS watch now look and work like the Apple Watch: one design on every wrist.
- openGym's look on Wear OS: the app's dark greys and your accent colour from the phone. Start says Today beside the clock, shows the routine's exercises and sets, one wide Start and the build number at the bottom.
- The Wear OS watch speaks all 26 of openGym's languages: Czech, Danish, Persian, Indonesian, Lithuanian and Vietnamese are new there.
- One session screen: swipe between the Overview, the set, Metrics and music controls. The rest and holds run on the set page, Finish is a one-second hold, and the Overview shows up by itself after your last set.
- The set page: weight and reps in big boxes in Apple Workout's style (#1175), and the exercise's animation beside them like on the Apple Watch, held still with Remove animations and left out in Always On (#1170; where the phone app has the standard animations). The crown (or the rotating bezel) turns the outlined number, tap it again for a keypad, and ‹ › take you back to a logged set to fix it, with your heart rate for the set kept.
- The rest like the Apple Watch's (#1174, #1184): a big countdown whose last three seconds turn orange, a +15 s pill that adds up your taps (#1181), Up next with the next set's weight and reps (#911), and the effort chips while you rest (RIR or RPE, whichever the phone logs). −15 s, Skip and +15 s wait a second after Done, a hold's bar goes orange for the last five seconds, the superset partner is named, and finishing mid-hold keeps the seconds you held.
- Metrics: time, heart rate with its max and min, sets, volume and calories, on Metrics and on the summary (#1171, #1180). Under it Heart rate, Effort, Zones and Muscles pages like on the Apple Watch (#1172, #1188, #1189). Zones works from the birth year you gave openGym on the phone and says how to add one when it is missing. Calories need the physical activity permission, which the watch asks for once.
- Buzzes you can feel: Wear OS 3 watches vibrate at all now, and logging a set there no longer stops the app (found by @cubetes in #1168). The watch buzzes where the Apple Watch does, and "rest's over" comes once more after 5 seconds unless you touch the watch first.
- Readable on every watch: no text under 12 sp (#1183), every screen fits a 40/41 mm watch at the largest text size (buttons shrink their word or show just the icon, the set page measures what fits), the clock line at the top stays on its curve instead of running into the exercise name, and "Still training?" says its whole sentence. The first sync after installing opens the start screen at the top, and the page dots follow a page you jumped to from the Overview. TalkBack can change the numbers with More and Less, and Always On shifts its pixels so the screen does not burn in (#1169).
- A long-text complication for the wide slots on a watch face (#1182), next to the Tile and the small complication, all with the sync count.
- The weigh-in before a watch start, "All done?" after 20 quiet minutes (it asks, it never ends a workout on its own), a summary with the time big, and a Now playing remote for music on the watch, with one tap to the system's Media Controls for music on your phone.
- It follows the phone: Skip, +15 s or a pause on the phone moves the watch's rest too, and a set ticked on the phone moves the watch along, to the next set, the superset partner or the exercise you ticked it on (#1165, thanks @cubetes; #1149). The effort chips then rate that set. Moving, adding or removing an exercise on the phone leaves the watch on the one you are doing, and a weight changed on the phone for your next set shows on the watch, unless you already turned the crown.
- Wear OS catches up with the Apple Watch, thanks @cubetes (#1030, #1031, #1033): a set you tick on the phone gets the watch's heart rate, each rest's heart rate lands on the set before it, a run or yoga session is recorded as one instead of strength training, and a workout left open on the charger rests the heart-rate sensor after 3 quiet hours instead of draining the battery.
- Samsung Health or another app already recording a workout? openGym leaves it running and only reads your heart rate.
- Sync you can see: an orange arrow with a count beside the clock while sets wait for the phone, "Waiting to sync 3" or "All synced" in words, and the count on the Tile and the complications. "Waiting to sync" clears as soon as the phone has stored a set, app open or not, and "All synced" waits until the phone has actually answered once.
- The watch keeps itself awake through a rest so its buzz is not late with the screen off, "Phone out of reach" follows the phone within half a minute, and a phone reachable over Wi-Fi counts as in reach.
- Fixing a weight on the phone half an hour after your last set counts as the workout going on, so the watch no longer asks "All done?" a minute later. And when the phone sees you walk out of the gym, "Looks like you left the gym" shows up on the watch too, and the phone no longer overrules a watch that ended the workout for that reason.
- Calm motion: screens fade, ‹ › slide the set in from the side you went, and a 3-2-1 ring ends on Go!. Remove animations means short fades only, and in Always On the watch draws outlines and nothing moves.
- New on Android: Settings → Watches → Wear OS watch. It says whether a watch is connected, whether openGym is on it, whether it is in reach and when it last checked in, and what to do next in each case. Until now Android had no watch page at all.
- Fixed: a snapshot from the phone could undo a ±15 s or bring back a rest you skipped on the watch; the summary's heart rate ran into the round edge ("164 max" cut off); the rest screen's "Next: …" line was in English in every language; and the app crashed when a workout ended while it was still starting.

**Garmin, talking to the phone at last**
- The phone apps now talk to the openGym Garmin watch app (Connect IQ): your workout shows on the wrist, sets, starts, finishes and discards logged there land on the phone, and the Garmin can start today's routine by itself. On Android it goes through Garmin Connect; on the iPhone you pick your watch once. The watch side needs openGym 1.4.5 on your phone.
- Get it from the Connect IQ Store: Settings → Watches → Garmin → Get openGym for Garmin opens its store page. The same page lists which Garmins the phone knows, whether openGym is on them, and the watch switches (send workouts, open on the watch when a workout starts). A watch out of reach is asked to come closer instead of being offered the app, and Look again works after a Garmin Connect that was too old or got stuck.
- Garmin gets the watch redesign, idea and first versions by @cubetes. Forerunner, fēnix, Venu, vívoactive, Instinct and the rest now look and work like the Apple Watch and Wear OS, fitted to what each Garmin can do.
- openGym's look on Garmin: black, your accent colour from the phone, numbers in boxes. Start says Today, shows the routine's exercises and sets and one Start. Black-and-white screens (Instinct) get outlines, and the number you are changing turns white on black.
- One session screen: the Overview, the set and Metrics side by side. Swipe on touch watches, or pick them from the menu on watches with buttons. The rest and holds run on the set page, and the Overview shows up by itself after your last set. Touch and hold its Finish to end the workout, or confirm from the menu.
- The set page like Apple Workout: UP and DOWN (or a swipe) change the outlined number, BACK switches weight and reps like before. Previous set in the menu (or ‹ beside Done) opens a logged set to fix it, and your heart rate for it stays.
- Rest and holds: RIR or RPE while you rest (chips on touch watches, in the menu on the others), −15 s, Skip and +15 s that wait a second after Done, a hold with its own 3-2-1 and a bar that goes orange for the last five seconds, the superset partner by name, and finishing mid-hold keeps the seconds you held.
- It follows the phone: Skip, +15 s or a pause on the phone shows on the wrist ("Paused", with the time standing still), and the watch's own +15, −15 and Skip move the phone's rest. On the bigger Garmins a set ticked on the phone moves the watch along too; the smallest ones (Forerunner 55 and 245, Venu Sq, fēnix 6, enduro, Instinct) don't have the memory for that.
- Metrics (time, heart rate, sets, volume, calories), a summary with the time big, and "Still training?" after 20 quiet minutes or as soon as the phone saw you leave the gym. Keep going tells the phone too. Music stays with Garmin's own controls.
- Sync you can see: an orange arrow with a count beside the clock while sets wait for the phone, and "Waiting to sync 3" or "All synced" on the Overview and the summary. It counts sets, not messages.
- The Garmin keeps every event until the phone confirms it applied it, like the other watches, so a set logged while openGym on the phone was closed is not lost. A whole workout logged with the phone away drains in one go without the watch jumping back, an event sent again long after the phone applied it is confirmed again, so a watch that was away for a whole workout lets go of all of it, and the link no longer stops for good: it comes back after Garmin Connect was updated or restarted, and keeps quiet while the phone does.
- A watch that never heard from the phone says where to go: Settings, then Garmin, in openGym on your phone. Android runs nothing of Garmin's until you open that page once, and never without Garmin Connect installed (the page says so). On the iPhone it says when Garmin Connect is missing.
- Small watches, big workouts: on the Instinct 2 family (96 KB for an app) the watch keeps the first 16 sets of today's routine (the rest arrives from the phone) and holds 6 sets for the phone at a time; the others wait their turn and go out as soon as there is room. The 128 KB watches hold new sets back the same way once memory runs low, so a long workout with the phone at home no longer runs them out of memory. To fit at all, those smallest watches leave out Metrics, the effort chips, "Still training?" and the hold timer (Done logs a hold's seconds on the set).
- A 3-2-1 that ends on Go! before a workout started on the watch. It drains smoothly on AMOLED screens and steps once a second on the others, which stay still otherwise.
- The Garmin speaks 22 of openGym's languages now: Czech, Danish, Indonesian, Lithuanian and Vietnamese are new. (Connect IQ has no Hindi, Bengali or Persian, and only one Portuguese.)
- The Garmin app ran in Garmin's simulator on ten watches, Forerunner 55 to fēnix 8: every screen sizes its big numbers to the watch, so nothing overlaps on the small ones, and nothing hides under the Instinct's little round window anymore.
- Fixed: on the Venu Sq 2 the top button did nothing. It starts, logs a set and skips the rest like START on the other watches.
- Fixed: on the Forerunner 55 and the Instinct 2 the summary's title and long exercise names were cut off. They wrap onto a second line and get a smaller font before anything is cut. "Not synced yet" reads whole on the Instinct too.
- Fixed: a snapshot from the phone could undo a ±15 s or bring back a rest you skipped on the watch, and on the small watches "Timed holds start by themselves" logged a hold as done the moment the rest ended.
- The F-Droid build stays free of Garmin's closed SDK, so it has no Garmin link; its Garmin page says so.

**Watch sync: one rest timer, every set once**
- One rest for the phone and every watch: a rest started anywhere ends at the same second everywhere, +15 s, −15 s and Skip on any of them move the others, a pause on the phone holds the watch, and opening the phone app no longer restarts the watch's rest. A watch whose clock is a little off is allowed for (#882, #936, #1149).
- Every set of a running workout has an id now, shared by the phone and all three watches. A tick lands on the right set even after sets moved, the same exercise twice keeps its sets apart, and a set you make a warm-up on the phone stays the same set (#1162).
- Apple Watch and Wear OS keep every set, start, finish and discard in an outbox of their own and send it again until the phone confirms it applied it. A failed transfer, a killed app or a phone that was off all day no longer eats a set.
- A set logged at the wrist is never dropped, even when the phone took that exercise out or the routine was edited or deleted since the watch last heard. A workout finished on the watch ends at the moment you tapped Finish, not when the phone heard of it.
- The phone sends a change to the watches at once instead of waiting, and whatever waits goes out when you lock the phone. Apple Watch sets reach the iPhone in a moment while it is near, so logging on both devices back and forth stays in step (#882).
- iPhone: the watch link starts with the app, even when iOS wakes it in the background, so sets land while the phone sleeps in your pocket. One limit stays for now: with the iPhone app in the background, what you do on the watch shows on the phone when you open the app. Nothing is lost on the way.
- A set unticked or edited on the phone stays that way on the watch, instead of the watch insisting on its own copy, and an older fix from the wrist no longer undoes a newer one from the phone.
- The rest after a set ticked on the watch counts on the phone from the tick, so both ring together, and a phone that had been away no longer runs rests for sets done long ago.
- A workout started on the watch and ended on the phone before the watch heard about it no longer keeps running on the wrist. Sets logged on the watch after you saved the workout on the phone join the saved workout, even for an exercise the phone had left empty.
- A late copy of a watch workout's start no longer starts it all over again, and a watch workout started while another one ran on the phone waits its turn, however long that takes, instead of being thrown away.
- Fixed: a phone clock set back a little made the watch ignore the phone until the clock caught up, and on Wear OS and Garmin a +15 or Skip pressed right after Done could be undone a few seconds later by the phone's copy of that same rest.
- Settings → Watches → Apple Watch and Wear OS watch: "Last heard from the watch" counts the newest set, rest or status that reached the phone, not only when the watch app started (#1151).
- How we know: the sync has a simulator and a random test that plays thousands of lost, doubled and late messages, killed apps and clocks apart (docs/WATCH_SYNC.md), and each watch's own sync code has tests of its own. Not on real wrists yet, so tell us what you see.

**Your workout at a glance: the live widget**
- The Lock Screen, the Dynamic Island, the Android notification (a Live Update on Android 16) and the Home Screen widget show what matters for the set you are on, with Log set right there.
- It follows the exercise and the moment by itself: weight × reps for a lift, the band for band work, the clock for a timed hold, time and speed or distance for cardio, metres and load for a carry, the partner in a superset. During a rest you get a big countdown with "Up next", or "Next exercise" before a new one. Nothing to set up.
- Settings → Workout → Live widget opens on a status card: a switch for this phone, a plain warning with one tap to fix it when Live Activities or notifications are off, and Try it on this phone, which puts a sample on your real Lock Screen or notification for two minutes. Turn Live Activities on in the iPhone's Settings and they work without restarting the app.
- Under it a pinned preview of your own phone's screens in three moments (a set, a rest, all done), and the switches grouped by moment: During a set, During a rest, The whole workout and In the app. Flip one and the preview goes where it shows; one that cannot show says why. The choices: heart rate, what's next, time since start, effort, record hints, calories, the exercise picture, and the buttons − + for weight and reps, +15 s on rests (iPhone), Next exercise and Pause. Pick a Clean or a Detailed look.
- For power users: Per exercise type gives strength, bands, holds, cardio and carries an own setup, with Warm-up and Add set among the buttons. And an optional strip in the workout shows only what the screen does not already: the exercise after this one, heart rate and calories.
- Not showing up? A row at the bottom lists the usual reasons on your phone and what to do about each.
- The buttons work from the Lock Screen and the notification without opening the app (on a locked iPhone, iOS may ask for Face ID or your passcode first), and a tap there and one in the app can never log the same set twice. On the iPhone the card changes the moment you tap and only the numbers roll, and Warm-up and Add set answer from the Lock Screen too. Finish opens the app, since saving asks what to keep.
- Heart rate shows only when something measures it: headphones or the phone's workout, or the last set your watch measured.
- The Android notification builds on the one whose idea (and first version) is by @Andrew-A-A (#874).

**Circuits, AMRAP, EMOM, Tabata and run/walk** (ideas by @Seexelas #560, @dodo-rieder and @yogainalift #725, @maku #765, @Space-Hermes #626, @rubenixnagios #507)
- A routine can run on the clock now: Plan → a routine → Routine type → Circuit, AMRAP, EMOM, Intervals (Tabata 20/10 × 8 is one tap) or Run/walk program. A superset can do the same from its name above the exercises (How it runs), so a finisher can sit after your strength work, and a one-exercise EMOM is fine.
- A full-screen player with a big clock, the station you are on with its animation, what comes next, Pause, Done and Skip. Beeps, a buzz and 3-2-1 at the end of each interval, the voice says "Go! Burpees" when Spoken cues are on (the speaker in the player switches them), the screen stays on, and a locked phone still rings every interval. The Lock Screen and the workout notification count it down too.
- Every station lands in the workout as a normal set as it happens, so history, stats, records and progression just work. The workout keeps the rounds, the AMRAP score (rounds + reps), the round times and how that compares with last time ("Round 3 today: 12 s faster").
- After a finished run: one more rep or five more seconds per station for next time, one tap to put it in the routine. The run/walk program moves up a level after three finished runs.
- Apple Watch, Wear OS and Garmin show the station you are on and count down the circuit's rests.
- Fixed: the + and − buttons of a number field told a screen reader "Increase" and "Decrease" in English whatever the app's language.

**The AI Coach, easier and handier**
- Setting up the Coach is a few taps: big cards for OpenRouter, Claude, GPT, Gemini and a model on your own network. Sign in with OpenRouter and one login covers Claude, GPT, Gemini and more, billed to your own OpenRouter credits.
- For Claude, GPT and Gemini: a link straight to the provider's key page, paste the key (a key of another provider switches over by itself), Test it, pick a model with a rough price hint. "On my network" finds Ollama, LM Studio or llama.cpp for you.
- Ask the Coach to do things, not just answer: "make me 3 full-body routines with only bodyweight and a pull-up bar", "a quick workout for today", "swap the leg press", "put Legs on Thursday", "remember my left knee is sensitive". Every change shows up as a preview you say yes to, and plan changes can be undone.
- The Coach reads more of what you track: strength trends, body measurements and, only if you switch it on, sleep, heart rate, steps and how you feel. Coach menu → What the Coach sees lists all of it, with a switch for each.
- Web research, if you want it: the Coach can look things up with your provider's own search and links the pages it read. Off until the admin and you both switch it on.
- A routines library the Coach can pick from: the starter plans now, community routines from opengym.ch later.
- Claude and ChatGPT can use your openGym as a connector: add the address from Settings → Integrations → API tokens as a custom connector and sign in with openGym. You pick what it may see and change, and you can revoke it any time.
- Fixed: long-thinking models died as "could not reach" on mobile data (#1035). Answers stream now, and a dropped connection says so.

**Use the AI you already pay for**
- Settings → Use your subscription: add openGym to Claude, ChatGPT or Gemini as a connector and let the assistant you already pay for read your training and write routines. No API key, no second bill. Three steps per app, a Copy button and a QR code for the address, a link straight to the right settings page, and a status that turns green with "Connected via Claude" once it has used openGym. Disconnect any of them there too.
- Gemini works where Google has custom apps (some plans and countries for now), and the screen says so instead of pretending.
- No server, just the phone? The screen says honestly why a connector cannot reach it and shows what works instead: OpenRouter, an API key or a model on your network.
- Got Claude Max, Ultra or Team? Your plan includes monthly API credits, and the Anthropic card in the Coach setup links straight to the key page. Gemini's free key is a one-minute job now: open AI Studio, copy, paste, and openGym tests it by itself.
- The connector sign-in got sturdier: refresh tokens so Claude and ChatGPT stay connected, Claude's and ChatGPT's own client identity (no registration needed), the checks ChatGPT asks for, and it works under a subpath (BASE_PATH) too. Assistants can search the exercise library by name, muscle or equipment, so a routine they write uses exactly the exercise you meant.
- Admins: the Claude Code setup token stays, with a plain warning that Anthropic only allows it in Claude Code. For your own instance there is a preview to run the Coach on your ChatGPT plan (COACH_CHATGPT_PLAN=on, Sign in with ChatGPT).

**Trainers and gyms (self-hosted, `TRAINERS=on`, off by default)**
- Gyms, gym leads and trainers on one server. An admin creates a gym and gives people the lead or trainer role, or lets someone train freely without a gym (#119, ideas by Alex Marin (trapy on GitLab) and @hcke).
- A trainer hands you a code or a QR. You see who they are, which gym and who answers for your data, and pick per category what they may see, suggest or change. Nothing is shared until you say yes and they confirm.
- With a gym trainer, the gym lead gets a row of their own: pre-filled with what your trainer sees, never more than see, and you can switch any of it off (`TRAINERS_LEAD_ACCESS` picks `row`, `mirror` or `none`).
- Settings → Account → Trainer & gym shows exactly what each side sees, lets you change it or disconnect, and it counts on their next tap. Your sharing log lists every connection, change and look, only you read it, and it comes along in "Download my sharing record" and goes with your account.
- Groundwork for the trainer dashboard, the shared library and sign-in with OIDC: one permission check for every new route, versioned consent records, per-account limits. See docs/TRAINERS.md.
- The trainer dashboard: the people you train in one list with their last workout, streak, this week as dots and what needs you (missed plan days, new PRs, quiet for a week, weight on the move, a suggestion still waiting), with search, filters and sort. On a phone it is a list, on a wide screen the list and the person sit side by side. Idea and first version by @alexandreviolamelo (#974).
- One member shows only what they shared: an overview with sessions per week, best lifts and weight, their workouts (without photos, and without notes unless they shared those), their plan and body weight. Anything not shared says so, and every look lands in their sharing log.
- Assign one of your routines to one person or a whole selection, onto a weekday if you like, with a word for the road. Before you send it, the sheet says per person whether it goes in directly, waits as a suggestion or is skipped because they do not share plans. Their copy says it came from you; send it again and it replaces that copy.
- Comment on a workout, log a weigh-in from the gym's scale: comments go to the member's inbox, never into their data.
- What a member allows decides the rest: "Change directly" writes on the server through the same sync stamps a second device uses, so their phones merge it without losing a thing; "Suggest" waits in their inbox to be taken or left. Every change carries the trainer's name and the member can undo it, one change at a time, for 30 days, from Trainer & gym.
- Members get a line on Home and a push when a trainer connects, when their sharing changes (not you? have a look), when a trainer changes or suggests something and when one leaves a note.
- Gym leads see their gym: its trainers, every member who joined, their trainers and only what each member's lead row lets through. They add and remove trainers by account id and hand out a join code (GY-…) for the front desk, which joins the gym without any trainer.
- A trainer leaving a gym (or a member leaving it) no longer just cuts things off: each member gets 30 days to keep that trainer privately, with the same sharing and without the gym lead, or the connection ends by itself.
- Nutrition is a category you can share already; it stays empty until a nutrition app is linked. openNutrition plugs in with its read-only `summary:read` token (`NUTRITION_SOURCE`, `NUTRITION_URL`), and a trainer never sees the token.
- "See what Marco sees" in Trainer & gym shows you the very screen your trainer gets.
- Progress photos you share with a trainer they can now actually see: your day photos and workout photos, newest first, each file checked against your sharing on every look and logged. Your form videos, exercise pictures and profile picture stay yours. The photo count no longer said 0 either.
- Trainers can fix a typo in a logged workout (Correct, on the workout): the weight, reps or name, never adding or removing sets. Like every other trainer change it is labelled with their name, waits for a yes at "Suggest", shows in your sharing log and is one tap to undo. Logging a whole workout and a body check-in for you now have buttons too.
- "Keep training privately?" only shows up when that trainer may train people outside a gym on your server. Otherwise the connection just waits, in case they come back.
- The streak in a trainer's list counts with the member's own phone's rules, freeze history included, so it is never a week off what the member sees.

**Sign in with your identity provider (OIDC)**
- Self-hosting with Authentik, Authelia, Keycloak, voidAuth or Pocket ID? openGym signs people in through it now, next to passkeys: set OIDC_ISSUER and OIDC_CLIENT_ID and the sign-in screen gets a "Sign in with ..." button (#130, idea and first version by @melduarmir (#391), testing by @austinwilcox).
- The phone app signs in the same way from "Connect to my server", in the system browser, and comes straight back to the app. No pairing code needed.
- Accounts make themselves: being in the right group at your provider is the invite (OIDC_ALLOWED_GROUPS), and leaving it ends that profile's sessions. FIRST_USER_ADMIN works for the first provider sign-in too.
- Groups can hand out roles (OIDC_ROLE_MAP): admin, trainer, gym lead and member per studio. A role you gave by hand stays put.
- Already have a passkey profile? Settings → Account → Sign in with ... links it, after the usual passkey check. Linking by e-mail is opt-in and only for addresses the provider says are verified.
- OIDC_ONLY makes the provider the one way in (admins keep their passkeys for a rainy day), OIDC_LOGOUT signs you out at the provider as well, and Admin → Identity provider shows whether it all works.
- Recipes for each provider are in docs/SELF_HOSTING.md.

**From the community**
- Danish: the app speaks Dansk now, exercise names too (thanks @jonasdkgit in #1039). Everything added since it was written is translated too.
- Fixed: 75 exercises whose steps described a different movement, like scapula push-ups that bent the elbows or reverse-grip rows done with a normal grip (#1053, thanks @6801318d8d in #1056). Where a translation followed the old steps, it shows the corrected English until it is redone.
- Easier to read: small notes in dialogs, the light "Sign in" pill, ticked sets and the search fields' hints all have more contrast, and the weigh-in nudges get a proper tap height (thanks @cubetes in #1040).
- Self-hosting: the Docker images run on Node 26 and pick up the newest Node 26 and nginx 1.x fixes each time they are built (thanks @vkentta in #1059).
- Fixed: planks, hangs and wall sits from FitNotes came in as cardio at 0 km/h. They are timed holds now, to the second.
- Fixed: reloading the admin dashboard dropped you on Home.

**From TestFlight**
- Fixed: spoken cues and your own voice clips are heard even with the end-of-rest sound off and the iPhone on silent. Music still only turns down for them.
- Fixed: the back-to-top button did nothing on iPhone when you were all the way at the bottom of a long page.
- Fixed: on a photo share card the logo sits on its own dark badge, and nothing runs over it any more. A card that is too full shortens the list or shrinks the map instead.
- Fixed: "Next time: 0 kg, lighter" under every lift on the finish screen with pyramid sets or progression off. It now shows the set you will open with, or nothing.
- Fixed: Apple Watch workouts could land in Apple Health with 0 kcal. The watch asks for the calorie permission an older version never asked for, and a watch workout without any energy gets the phone's estimate.
- Share card colours: pick the background (openGym dark, black, white, your accent, any colour or see-through), the text and the highlights. The logo stays the logo.
- "On the card" says what fits: the muscle map and the exercise list share the room now, and when something still does not fit on that size, its chip is marked and the sheet tells you.
- Colour tags for sets: give any set one of six colours, each with its own shape and name. They show by the set number and in History, and go into the CSV export.
- Bands in the Focus view and on per-side sets too, and a band can have a level or strength ("Heavy", "Level 3") beside or instead of its colour.
- Voice: the moment sheets say up front that you can record your own voice or pick an audio file (MP3, M4A, WAV, AAC, OGG).
- More room around the title and description fields when you share with your server, and under a custom exercise's description.

**From the Reddit thread**
- Fixed: on iPhone the rest alerts could stop Spotify or leave it quiet. Every tone, clip and spoken line now only turns your music down for a moment and hands it back at full volume after the last one, also when you lock the phone mid-cue or a call comes in. Android gives the music back too when the voice engine drops a line.
- Resistance bands: add your own (name, colour, resistance if you know it) under Settings → Equipment, then tap the band under each set. History reads "15 × Red + Yellow", the next session starts with last time's bands and hands you the next band once every set hit the top of its reps. Band exercises get the chips by themselves, any other exercise with Log with bands in its settings. The CSV has a bands column.
- Carries and sleds by distance: an exercise can be tracked in Reps, Time or Distance now. Farmer's carries, yoke walks, sled pushes, pulls and drags and sprints start at metres per set with a load (#1011, #1012, idea and first version also by @baron-de-ropp in #177).
- Drop-sets in the plan: on every set or only the last one, with how many drops and how much lighter, so the workout sets them up for you.

**Text your size, forgotten workouts**
- Text size has six steps now, Smallest to Largest, with a preview right in the picker (Settings → Look & Home → Text size). Default follows your phone's own text size (Android font size, iPhone Dynamic Type) without doubling it, and a size of your own replaces the phone's instead of stacking on it.
- Text that ignored the size now follows it, and the screens hold up at Smallest and Largest. Search finds it under "font", "text", "size" or "bigger" in every language.
- Forgotten workouts: after a quiet spell (45 minutes unless you pick 30, 60, 90 or Off) the phone and your watch ask "Still training?" with Keep going or Finish (Settings → Workout → Forgotten workouts; idea and first version by @lodepav in #906).
- Walked out of the gym with a workout running? With the gym reminder set up, the phone asks right away: finish now, keep going or discard. The places stay on your phone.
- Nobody answers within 5 minutes (or 2, or 10), and the workout finishes by itself. It never throws anything away, and it ends at your last set plus its rest, so a forgotten evening still reads as the 52 minutes it was. Reopen it from the summary or History for 24 hours.
- Apple Watch and Wear OS ask the same question and follow the same choices, Keep going on the wrist tells the phone too, and Wear OS now ends a forgotten workout as well (#904) once the phone is on 1.4.5.
- Fixed: Android scaled only the letters with a big system font, not the rows and buttons around them, so set rows clipped. The whole layout grows now.

**Fresh from the tracker**
- Plan → Routine from a past workout: pick something you did (imported histories too) and its exercises and sets become a routine to tweak. Also on the empty Plan once you have workouts (idea by @alexgrandasoto, #1010).
- Body measurements: a custom field can be renamed now, and every reading stays with it (#1009, thanks @claire-puppylove).
- Health Connect: body water from your scale (Renpho and friends) shows next to body fat, lean and bone mass (#1014, thanks @elmillgoa).
- Android 16: the workout chip by the clock has its own text, the sets done of all or the paused rest's time, so it shows up where a bare timer did not (#874, thanks @radu781 for chasing the Samsung chip).
- Fixed: on Android a rest could chime twice, once from the alarm and once more when the app thawed and caught up. Each end rings once now (#1007, thanks @sgoendoer).
- Fixed: the star was missing in the sheet an exercise opens in when you add it mid-workout, so you could not favourite it there (#1006, thanks @xwr3).
- Fixed: a workout with a long break in the middle (25 minutes on a bike you didn't log, a queue for the rack) was saved as only the part before the break, so 107 minutes became 7. Everything you did after a break counts now; only a burst of sets ticked seconds apart after the fact, or a set ticked hours later, still leaves the clock alone. A pause no longer counts as a break either (#1021, thanks @bondeabhijeet).
- Next exercise when the rest ends: Settings → Workout. Once the rest after an exercise's last set runs out, Cards and Focus bring up the next one by themselves, the way a timed hold already did. Off by default, and a superset still waits for its whole round (idea by @Creatgame, #1017).
- Bengali: everyday Bangla that addresses you as আপনি, app terms the way people actually say them (#1023, thanks @mrjohndoel).
- Self-hosting: `COACH_EFFORT` (low to max) sets how hard the Claude provider's model thinks on Coach jobs; unset changes nothing (#1018, #1019, thanks @Brandon168).

**Voice for the spoken cues**
- Pick the voice that says your cues: Settings → Timer alerts → Voice. Every voice your phone or browser has for the app's language, with a preview, plus speed and pitch sliders.
- Styles: Just the facts (as before), Calm coach, Drill sergeant, Hype man (LET'S GO! ONE MORE, CHAMP!) and Deadpan, in every language, with new lines as a rest starts, at 10 seconds, when it ends, before your last set and on a new record.
- Your own lines: edit any style's lines per moment, or write your own from scratch.
- Your own clips: record a friend shouting "you can do it" (or pick a file), up to three per moment, played instead of the line. They sync to your own devices and are never shared to the community library.

**Sister apps: openNutrition, runs and matches**
- Link openNutrition, read-only: Settings → Integrations → Sister apps → openNutrition, its address and the code it shows (or a token with summary access). openGym never changes anything there, and the link stays on this device.
- With it linked: calories, protein and protein meals a day in the performance report (a Nutrition section) and a Fuel card in Your month, each with its own switch on the openNutrition sheet.
- Your fasting window on Home, under today's session: "Fasting until 12:00" or "Eating window open until 20:00", when openNutrition sends it.
- Runs, rides and matches from other apps: Strava, your watch, Runna and friends save them to Apple Health or Health Connect, and openGym now reads them as activities (Settings → Integrations → Apple Health / Health Connect → Runs, rides and matches from other apps). No sets, no volume, no records.
- Activities show in History, as a blue dot in the calendar and on a day's sheet, where you can also log one by hand (a padel match, a climbing night).
- They tire the muscles they used: 90 minutes of football leaves your legs recovering in the muscle map and the Home hint, a yoga class barely registers.
- Sport counts for the streak, if you want it to: Settings → Look & Home → Sport counts for the streak. Off by default, like recovery.
- Imports keep your sport: the workouts in an Apple Health export (runs, tennis, swims) come in as activities instead of being dropped, and a Hevy or Strong session that was only sport (Padel, Football, minutes and nothing else) becomes an activity instead of an empty workout.
- Fixed: the trainer's nutrition card read openNutrition's days as all empty (it looked for kcal and carbs where openNutrition says energy and carbohydrate), and an unlogged macro read as zero.
- Fixed: the Apple Health / Health Connect card said Off while only body composition or vitals were being read, and Disconnect on it left those two reads running.

**openGym Offline, network log, reminder sounds**
- openGym Offline: a second Android app without the internet permission, so Android itself makes sure it never talks to anyone. Everything that works on the phone alone, 180 px animations, no sync, Coach, YouTube, update check, webhooks, Strava, WebDAV, calendar feed, API tokens, community library or gym search. Its own name and package, so it sits next to the normal app.
- Network log in the phone app (Settings → About & updates → Network log): every request this session, by host, with the time. A phone on its own shows 0.
- A sound for each reminder (Android, Settings → Reminders → Sounds): workout days and the nudge, the check-in and the gym reminder can each ring with the phone's default, any phone sound, one of openGym's tones, your own sound or nothing.
- Less motion (Settings → Look & Home) turns every slide, bounce and snowflake off on this device.
- Themed app icon on Android 13 and up (#311), and the widget picker shows a preview with numbers instead of the app icon.

**Daily form, vitals and your month as a story**
- Daily check-in before a workout: sleep, energy, soreness and stress, 1 to 5, four taps, every one optional. Off until you switch it on (Settings → Workout → Before and during → Daily check-in, or the Daily form card in Stats asks once).
- A run of rough check-ins now counts towards the automatic deload-week suggestion, together with lifts that stopped climbing.
- On a rough day the check-in offers to go lighter: 10% off the open sets (rounded to your plates) or one set fewer per exercise. Today only, never picked for you, and the session sits out of progression so your next targets stay put.
- Stats → Overview → Daily form: what your check-ins and your sleep say about how the workouts went (estimated strength, volume, reps in reserve), only once there is enough to compare, with the number of workouts on each side and a plain word on how sure it is.
- Vitals from Health Connect and Apple Health: last night's sleep, resting heart rate, HRV and steps next to your usual, on the Daily form card. Settings → Integrations → Health Connect (or Apple Health) → Sleep, resting heart rate, HRV and steps. Read on the phone only, never synced. The check-in fills its sleep from it.
- Your month in openGym: the year's stories for one month (workouts, hours, volume, weeks with a workout, records, exercise of the month on the muscle map, what was new, one line to go out on), every card shareable. Stats → More → Your month, or Play your month on the recap card on the 1st.

**Build a session, skill ladders, deload weeks and streak levels**
- Build a session from the muscle map: tap muscles or groups, pick 20, 40 or 60 minutes, and get a session that fits the active gym (bench, dumbbells, machines, your own kit), leaves out muscles still recovering and puts what you already do and your favourites first, each with a line on why. Swap one, shuffle, start it or save it as a routine (Exercises → By muscle → Build a session).
- Skill ladders: push-up, pull-up, dip, single-leg squat, hinge, core and handstand chains from easy to hard, with the rungs you reached. Train it puts the next rung in a routine on the new Skill ladder rule: a rep more each clean session, and at the top of the range in every set the workout offers the next rung with Swap in routine. Make your own ladders too (Exercises → Ladders; #223, idea by @yavuzselim313, sketch by @pascalplr).
- Starter plans for away from the gym: no equipment, dumbbells only, resistance bands and a hotel room (Plan → Load starter plan → Away from the gym).
- Your own kit: name equipment the list has no word for (a sandbag, rings) on a gym's profile, tag your own exercises with it, and they show only at gyms that have it (Settings → Equipment → a profile → Your own kit; #323).
- Deload weeks without a programme: every 4, 5, 6 or 8 weeks, or suggested when your numbers dip two weeks running (and your check-ins say tired, once you log them). A deload week trains 40% fewer sets at the same weights and stays out of progression. Home shows it coming with Push it back a week and Skip this one (Settings → Advanced → Deload weeks).
- Cluster as a set type: every set cut into mini-sets at the same weight with a short rest between them, like 3+3+3 with 20 s (exercise settings → Set type → Cluster).
- Favourite routines: a star in the routine editor, and the starred ones lead Plan and the Start sheet (#327).
- Sick and travel weeks keep the streak: a day note saying sick, travelling or injured on any day of a missed week excuses it, no freeze spent, up to 4 weeks a year by default. The calendar marks the week and says why, and a trainer sees the same number (Settings → Look & Home → Sick and travel weeks).
- Levels: points from the weeks you trained, streak badges and finished challenges, with the bar to the next level on Stats → Week streak and in the widgets. Pin up to three badges next to your profile picture (tap the level, or Settings → Account → Badges on your profile).

**Journal, check-in reminders, blood pressure and recovery**
- Journal: every note in one feed (workout, exercise and set notes, the always-on ones, routine tips, check-in notes, day notes, sauna notes), filtered by kind, exercise, dates, words or "with photos". Save a filter as a folder, open a note whole, jump to its workout, or pin it at a gym (Stats → More → Journal).
- Notes per gym: "seat 4, pad 2" pinned at one gym shows on that exercise only while that gym is active, and a pin without an exercise sits at the top of every workout there. Pin from the journal or write it in the exercise's note (⋯ → Add note → Only at …).
- Check-in reminders: how often for each measurement, the weigh-in, blood pressure and progress photos, at one morning time, bundled into one notification on the day anything is due. On the phone as a local notification, in the browser as a web push (Body measurements → Check-in reminders, also in Progress photos and Settings → Notifications).
- Blood pressure and pulse (#313): systolic over diastolic in one field, charted as two lines, in the CSV export and back in on import (Body measurements → Fields → Blood pressure and pulse). A check-in can carry a note too.
- Recovery sessions: sauna, ice bath, massage, mobility or an easy walk with how long it took, in History and the calendar. Not a workout, so the streak leaves it alone unless you say so (Settings → Look & Home → Recovery counts for the streak; #313).
- Delete workouts only: clears the training log, or only what came before a date, and keeps routines, settings, gyms and body data. Offers a backup first and an Undo after (Settings → Data & backup).

**Tempo, rest sounds, backups, calendar and Strava**
- Tempo per exercise or per set, like 3-1-1-0: set it in the exercise's settings or for one set from its menu. The workout shows it on the exercise, and a tap starts a guide that counts every rep through lower, pause, lift and squeeze, with a tone and a buzz per phase you can hear from the floor. It goes along in the CSV export and import, shared plans and the sync (#572, idea by @WENeko).
- A sound for each kind of rest: after a warm-up, between working sets, between superset rounds and before the next exercise can each end with their own sound, built-in or one of yours, on the phone's lock-screen alarm too (Settings → Timer alerts → Sound; #165, idea by @kurktchiev).
- Backup to WebDAV: a copy of everything once a day in your own Nextcloud, NAS or any WebDAV folder, Back up now, and Restore on a new phone with the same replace-or-merge question as a backup file. The password stays in the phone's secure storage. Works without a server; in a browser your WebDAV server has to allow it (docs/WEBDAV_BACKUP.md; #582, idea by @Mahaveer1013).
- Calendar feed: your planned sessions, and finished workouts if you like, in Apple, Google or Outlook calendar through a private link. Make a new link or turn it off any time (Settings → Integrations → Calendar feed, docs/CALENDAR.md).
- Strava: finished runs, rides and rows go up to Strava as what they were, strength sessions as Weight Training if you switch it on. For servers that register their own Strava app (`INTEGRATIONS=strava`, `STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET`; docs/INTEGRATIONS.md; #478, idea by @workhardbekind).
- Webhooks: a cardio set logged by distance now carries `distanceKm`.

**Records on the set, and a Tools page**
- A trophy on the set the moment you tick it, with a buzz and two happy notes: heaviest yet, most reps at this weight, best e1RM or biggest set, each said apart. History and the day's workout show the same trophy. Settings → Workout → Record trophies.
- Before a set, a quiet line says how close it is: "97% of your best e1RM · 2 more reps for a record at this weight". Settings → Workout → How close to a record.
- Rep records in an exercise's history (also from the workout's ⋯ → History): the heaviest you did for 1 to 12 reps with the date, and greyed what your best e1RM says is possible.
- Recovery in hours: Stats → Muscles → Fatigue lists every tired muscle and when it is ready again, like "Chest ~18h, Thu 7:00", with the split shoulder and the lats.
- Stats → More → Tools: % of 1RM rounded to your plates, load for reps at an RPE, DOTS, Wilks and IPF GL, BMI, FFMI, Navy body fat and a pace calculator, filled in from your log.

**Things we promised and finally built**
- Three new progression rules (exercise settings → Progression → Rule): Steady double progression (one rep at a time, every set has to hit it first), Undulating days (medium, heavy and light days in turn, weights from your estimated max) and Shorter rests (same weight, less rest each clean session, then more weight). Idea and first version by @giulioleuci (#823, #824, #825).
- The shoulder is three muscles now: front, side and rear delts, and the lats are their own muscle apart from the upper back, in every muscle map, the balance, Weekly sets per muscle, recovery and the muscle filter (#638). Your custom exercises tagged "Shoulders" still count, for all three heads.
- Bench: flat or adjustable (Settings → Equipment → Bench, or the gym's equipment profile). A flat bench keeps incline and decline work out of the library, the picker and the Coach's picks; no bench keeps bench work out.
- Your own photo or video on any built-in exercise (exercise page → Your photo or video): it shows instead of the animation, with a switch on the picture to flip back. Private, synced with your account, never shared (#259, #534).
- Fixed: incline push-ups, wall push-ups and cable pushdowns no longer need a bench to show up.
- Fixed: the Coach did not see a routine's triple progression rule.

**API tokens and MCP over HTTPS**
- API tokens: in Settings → Integrations, make a key for one program (an AI assistant, a planner, a script). Pick per category what it may see and what it may change, and when it ends. It never gets more than you have, only your own profile, it is shown once and stored only as a hash, and revoking it stops it on the next request. Every look and change shows in your sharing log (#480, idea by @rkj; #566, idea by @kurktchiev).
- MCP over HTTPS: an optional container serves openGym's MCP tools at https://your-server/mcp, so assistants on the web, a phone or another machine can use them with a token. Turn it on with `COMPOSE_PROFILES=mcp` and `MCP=on` (docs/MCP_REMOTE.md; #781, idea by @czepter; #314, idea by @mzspicoli).
- The MCP server can read through your server instead of the data folder, so it runs anywhere and never sees other profiles (#880, idea by @krapnixvitu).
- New MCP tools: create_routine, update_routine and delete_routine. Edits keep every setting you did not mention, and a confirmed change or a delete lands on exactly the version you saw or not at all (#960, idea by @sajlx; #310, idea by @ameer-khan-ashraf).
- log_workout logs cardio: minutes, speed or distance, incline, in mph or km/h (#942, idea by @matthewjablack).
- Fixed: log_workout's dry run said no PRs even when the save then gave PR badges (#942).
- Fixed: the MCP's workout labels showed cardio in km/h on a profile that uses mph.

**Progress photos, grown up** (ideas by @Borgna02, #939)
- Every photo you add at once gets its own day: one at a time, with a preview and "2 of 5". The day comes from the photo's own date (JPEG, PNG, WebP and HEIC now), else the file name, else the file date, and the sheet says which, so a guess is easy to spot (#940, idea by @Borgna02).
- Wrong day? Tap the date in the full-size view and pick the right one. The photo moves there, onto that day's workout if it has one (#940, idea by @Borgna02).
- The gallery is one grid cut into months with the date on every photo, a line on top that says how long since the last one, and a chart of your photo days. Tap a day to jump to it (#949, idea by @Borgna02).
- Take photo: an in-app camera with your previous photo laid faintly over the live view, so you stand in the same spot every time. Pick another photo for the overlay or switch it off, set how strong it is, flip between front and rear. Where the live camera is not allowed, the phone's camera app takes over (#951, idea by @Borgna02).
- Compare two to nine photos: side by side in tidy rows, every photo the same height (drag one to choose what shows), or the before/after slider for two. Share sends exactly what is on the screen as one picture, made on your phone (#950, idea by @Borgna02).
- Progress photos stay yours: none of this shares them anywhere. Trainers still need your photos permission, and the community library still only shows a photo you share yourself.
- Fixed: Progress photos could not be opened before your first workout, so there was no way to add the very first one.
- Fixed: the before/after slider had lost its round grip, leaving only a thin line to aim for.

**Importing, with a say in it**
- Check and choose: the import summary lists every exercise in the file and what it becomes. Tap one to pick the right library exercise or keep it as your own, and the pick is remembered for the next import (#931, idea by @lodepav).
- Untick exercises you don't want, narrow the dates, or leave the notes and RPE/RIR behind; the counts follow before anything is written (#849, idea by @Suslicke).
- Hevy API import keeps workout and exercise notes, routine rest timers and rep ranges, which become double progression (#815, idea by @lodepav).
- Fixed: Strong's "Lat Pulldown (Cable)" and "Lat Pulldown (Machine)" arrived as new exercises of your own instead of the lat pulldown.

**Backups, coach tips, gyms and planned sessions**
- Fixed: the iPhone UI test looked for "Next set" in the rest-over notification, which now names the set waiting ("Rest’s over: Barbell Full Squat, 8 reps"). The notification was arriving all along; the test now reads its title, and a retry picks up the workout the first try left running.
- Coach plans keep their tips and backups: a cue per exercise ("Brace before each rep") lands in the routine and shows under the exercise in every workout, and up to three backups per exercise come along for when the machine is taken. Reviews and revisions see the notes and backups you already have and keep them (#1003, idea by @SANCLA).
- The swap picker in a workout has "Ask the Coach for a swap" at the top when the Coach is set up, opening straight on "Machine’s taken" (#1003).
- No Coach? The Backups sheet suggests a few in one tap: the same movement or muscle, on other kit your gym has (#1003).
- Numbers per gym: an exercise can keep separate numbers for each gym (exercise settings → Per gym), so last time, the rows a session opens with and the next weight come from the gym you are at. Add the machine's brand and the same brand at another gym shares the numbers. The exercise history gets an All gyms chooser (#988, idea by @RobinRHL, brand-as-label design from @lodepav, idea also by @xXSharpyXx in #946).
- Session targets: a coach or planner can set the exact rows for one routine on one day (warm-ups, load, reps and rest per row) through the synced profile. The workout opens at them, your routine and its progression stay untouched, and a target that does not fit is refused with a reason instead of half applied. Format in docs/dev/SESSION_TARGETS.md (#972, idea by @soshiforehead-spec).

**New**
- Android: Settings → Workout → Screen orientation keeps openGym upright (or sideways) while the rest of your phone rotates as it likes (#821, thanks @snike79 for the idea).
- A machine's weight stack and your dumbbells take a whole list at once: type one per line or paste "5, 11.3, 18.1". The quick fill stays around after the first block, so a stack with a finer run on top is two fills (#926, thanks @johannes1984 for the idea).
- Plates: add the sizes your gym really has (3 and 4 kg, 0.25 kg micro plates, anything on a quarter step) and take them out again, per gym. Plate loading and the "X kg short" hint only reach for what is on your list (#886, thanks @rt-oliveira for the idea, idea and first version also by @temperatio in #542).
- An exercise can go by one of its other names everywhere: give it "Pec deck" under Other names, pick it under Shown as, and the workout, routines, history and stats say Pec deck. Exports and the API keep the catalogue title (#903, thanks @lodepav for the idea).
- Start picks: hold the Start button (or set Settings → Workout → Start button to "Let me pick") for today's plan on top and every other routine below it, unscheduled ones too, plus freestyle. No more calendar detour (#930, thanks @Nour-hash for the idea). Home's "Choose a different workout" opens the same picker.
- Preview before starting: switch it on in Settings → Workout and a routine opens on its exercises, sets and weights first, with Start at the bottom (#976, thanks @b225ccc for the idea, idea also by @bedirhanKC in #569).
- Two routines on one weekday can stay apart: in Plan, tap the day and pick Separately, and Home shows each with its own Start and its own Done, a run in the morning and ankle work at night (#908, thanks @wintersrd for the idea).
- Pause a workout: ⋯ → Pause workout stops the clock, the rest and a hold, with their alerts, until you tap Resume (or log a set). The pause stays through a reload, the Apple Watch clock stands still with it, and the time paused is not counted in the workout's length (#976, thanks @b225ccc for the idea).
- Muscles (Exercises → Muscles, and By muscle when adding one): pick several muscles and see what trains all of them, or any of them, and pick a whole group (Chest, Back, Shoulders, Arms, Core, Legs) that opens into its muscles (#885, thanks @rt-oliveira, and #900, thanks @lodepav, for the ideas).
- Cardio by distance: tap the Speed heading on a cardio exercise to log the distance instead (km, or miles with mph). The speed and the pace are worked out from the distance and the time, and the history, the CSV and FIT exports and the Health Connect notes carry the distance you typed (#887, thanks @rt-oliveira for the idea).
- Machines per gym: tell a profile which machines your gym really has (leg press yes, leg extension no) in Settings → Equipment → the profile → Machines, or just tap "Not at my gym" on a machine exercise in the picker, a swap, the Library or a Coach suggestion and it is gone, with Undo. The library, swaps, routine flags, starter plans and the Coach all stick to it; a profile you never touch keeps working exactly as before (#923, thanks @hamidrezahanafi for the idea and the research).
- Selected text and the typing cursor wear your accent colour now, also the little selection handles on Android (#980).
- One weight step for everything: Settings → Units → Weight step sets it for every exercise at once (0.1 up to 5 kg or 10 lb), and Apply to all exercises tells you how many own steps it replaces before it does. Any exercise can still have its own, now down to 0.1, and fine steps stay clean numbers (52.3, never 52.300000001).
- Log a set from the Home Screen widget, on Android and iPhone: during a workout it shows the set you're on with − and + for the weight and reps (or seconds), stepping the way that exercise does (its own step, your dumbbells, twos per side), and a Log set button. The app picks the set up the next time it runs, or right away when it's open, never twice, and the Lock Screen's Live Activity moves on with it (idea also by @parthpatyl in #299).
- Our own icons instead of the phone's emoji, wherever the app still had some: the warm-up flame in Focus view, the trophy on share cards and in Wrapped, the advent calendar's doors and medals, the heart rate. They take your accent and look the same on every phone. Prefer the emoji? Settings → Look & Home → Icons → Emoji brings them back, also for the streak flame, the freezes and the medals.
- Form and exercise videos can be bigger: a clip over 12 MB is shrunk on your phone first (to 1280 px, the button counts up while it works), and the server takes up to 100 MB instead of 40. Self-hosting? MEDIA_VIDEO_MAX_MB and MEDIA_UPLOAD_MAX (now 112m) set it, see docs/SELF_HOSTING.md.
- Your own sounds: Settings → Sound → Add a sound takes an MP3, M4A, WAV or OGG, trims the silence, keeps up to 30 seconds and plays it at the end of a rest, or of a hold (each can have its own). It rings in the app, on the locked phone and in the iPhone notification, and comes along to your other devices.
- A profile picture: Settings → Account → Profile picture takes a photo from the camera or your library (drag and zoom to frame it) or one of a dozen icons. It is shrunk to a small square on your phone with the location and camera details stripped, follows your account to your other devices, and nobody else sees it, admins included. No picture, no problem: your initial stays (thanks dreeper999 for the idea).
- Finished early? The next Start asks once whether to begin with the exercises you didn't get to, then today's plan as usual. The start picker offers it on top too, and "Just today's plan" lets them go for good (#985, thanks @xwr3 for the idea).
- New exercises start with your numbers: Settings → Workout → New exercises start with sets the sets, reps and hold seconds an exercise gets when you add it (2 × 8 if that is your thing, instead of 3 × 10). Thanks thedyude for asking.
- The "rest's over" notification names the set waiting: "Rest's over: Bench press, 80 kg × 8" (or "Plank, 45 s", "Treadmill, 20 min"), on Android, iPhone and in the browser's push, so you can load the bar before you even look (thanks ayeeebroham and mattiaoinzz for the idea).
- Check-in: when a scan or a photo can't read your gym card, you can now type the number instead. EAN and UPC numbers have to pass their check digit, the others you type twice, and the code is drawn big so you can hold it next to the card. A typed card reminds you once to give it a test run at the turnstile (#550).
- Cardio: how hard it felt is now a little chip right under the row (and on the Focus card): "Rate it", then "RPE 7" in its effort colour. It used to hide in the set menu where nobody found it (thanks thehypetrainhobo for saying so). Switch Effort off in Modules and the chip goes too.

**One green, the real logo, routine links**
- New installs start in openGym green, the same green as the logo, and "openGym green" leads the colour picker. Already picked a colour, or kept the old default? Nothing changes for you, on the watches, widgets and the Live Activity either. The old one is still there as Classic green.
- The openGym logo is the real one everywhere: the web app, iPhone, Apple Watch, Android, Wear OS, Garmin, Zepp and the share cards.
- Routine links like on Spotify: a routine page from opengym.ch/routines (tapped, or its QR scanned with the camera) opens openGym, ready to import with the author's name on it. Plan → Scan a QR code reads routine and sticker codes right in the app.

**Share your workout, your way**
- The share card is new: Classic now fills the whole picture instead of sitting in a rounded box on black, Photo puts the numbers on a photo of yours, Lifts lists your best set of each exercise, and Sticker is a see-through PNG to lay over a picture you already have in Instagram (thanks Sharan for the idea, and w3ndo, ayeeebroham and seals187 for asking).
- Your photo: pick one from the workout, the gallery or the camera, drag and pinch it into place. It stays on your device, and the picture that leaves carries no location or camera data.
- Switch each part on or off: title, date, duration, volume, sets, PRs, exercises, muscle map, streak, heart rate and the logo. Stories keep clear of Instagram's own buttons, and there is a 4:5 size for the feed next to the 9:16 story and the square.

**Small things you asked for**
- Bikes, rowers, cross trainers and steppers get a resistance level (1 to 30) where a treadmill has its incline: in the set row, the focus view, the routine as a starting point, and in the history as "Level 8" (thanks mimesis_98178 and shadowzgz on Discord).
- The resistance level travels in the CSV export too (a resistance_level column), and the import reads it back, from our file or any other that has a "Resistance level" column.
- The compact workout layout shows a small still of each exercise beside its name, so you can tell the machines apart at a glance; a tap opens How to do it (thanks imacrackers on Discord).
- Rest before the next exercise: give the walk to the next machine its own break, for every exercise in Settings → Workout → Rest, or per exercise in its settings. Untouched, it rests like the work sets, as before (D#487, thanks @YannLoreth).
- Folders for routines: give a routine a folder in its settings (a block, a goal, or Archive) and Plan lists it under a header that folds away. Archive starts folded, and each folder stays open or shut the way you left it (thanks adam934912, zkssyth, krakenkitty88 and @spantelis03).
- Google Play: the app offers the sharper exercise animations once, at the first start on Wi-Fi with room to spare, in the quality that fits your screen and with its size. Later means later, nothing downloads unasked, and Settings has it any time.
- Stats: under Lifted in total you now get your all-time workouts, sets and hours, plus a sense of scale ("About 8× a blue whale", thanks seconds21ive on Discord).
- Stats: Cardio this week adds up your cardio, with the seven weeks before it. Sport you log or bring in from Apple Health, Health Connect or an import counts too. Set your own weekly goals, as many as you like: any cardio or one activity (running, cycling, swimming, walking, the rower, the stairs and more), in minutes, distance or sessions. 150 minutes is still the suggestion, and a goal you already set stays (D#84, thanks @turdutra).
- Searching "plank" opens on the front plank instead of jack plank and five cousins, and "crunch" and "row" open on the everyday one too (thanks ad08008 on Discord).
- Notes come over whole when you import from Hevy, Strong, FitNotes and friends: no more cut at 280 characters, and any note in the app can now run to 2,000 (D#876, thanks @MiquelAlvarez).

**Advent calendar, reworked**
- The advent calendar is now a gym thing: every door is something to do (or a number from your own year), each open door hangs a bauble on a little tree, and training that day lights it up. Swipe the doors open. What is behind them stays a surprise until 1 December.
- Christmas shows up only in December now, every year, and it brought friends: a lot more to spot around the app, and someone with a shiny nose who likes hide and seek.

**The streak, explained (and yours to style)**
- The calendar now shows how your streak counted, week by week: a flame for a week that counts, a freeze for a missed week a freeze covered (that week gets a frosty wash too), a ring for a missed one and a dashed ring for this week, still open. Tap a mark and it tells you why.
- A planned day that went by without a workout gets a hollow dot (Missed plan) instead of looking like a day still to come. Tap it and it says what that meant for the week, which still counts if you trained another day. A trained day that was moved keeps a little orange ring.
- Pick how forgiving your streak is: No freezes (miss a week, start over), Gentle (one freeze, so two missed weeks in a row end it) or Generous (up to two, the rule so far). New profiles choose on Home, with Gentle ready; everyone else keeps Generous until they change it in Settings → Look & Home → Streak freezes. A new rule counts from the week you save it, the weeks already counted stay as they were, and the calendar says from when. The watches, widgets and recaps show the same number.
- On top of the calendar: what the number counts (weeks in a row with at least one workout), your freezes and how the next one is earned, and the first time, four short lines on how it all works. Stats → Week streak says it too, with How streaks work one tap away.
- Settings → Look & Home → Icons: pick your own streak flame and freeze, from openGym's icons or any emoji. The colors around it (the flame's glow and bar, the frozen week, the freeze chips) follow its color in light and dark mode, and Reset to default is right there. Syncs like the rest of your settings; the watches and widgets keep their own flame.

**Android and Health**
- Android: the workout you are doing lives in one notification now. It shows the exercise, the set and its target, the time since you started and how far along you are, with Log set and Next exercise right there. Log set works with the app closed and starts the rest, the rest counts down in that same notification with the next set on top, and finishing or discarding the workout takes it away. On Android 16 it is a Live Update, the little chip by the clock (#760, idea and first version by @Andrew-A-A (#874)).
- Health Connect gets your sets, not just the session: each set is its own segment with the move (bench press, squat, lat pulldown and a few dozen more, the rest as weightlifting) and its reps, so other apps can show what you actually did. Workouts already written are rewritten once with them (#654, idea and first version by @finngrr in #816).
- Body composition from your scale: switch on Settings → Health → "Body composition from your scale" and Body measurements shows the latest body fat, lean mass, bone mass and BMR your scale saved to Health Connect, with the change over the last month. On the iPhone it reads body fat and lean mass from Apple Health. Read-only and on this phone only, so it never fights with what you log yourself (idea by @baron-de-ropp (#197) and @TheBlackSide243 (#589)).

**The last round of polish**
- Settings opens on headed groups (Training, Set once, Connections, then data and About), the watches share one Watches row, the Apple Health links land where the switches are, and search finds every row, the WebDAV backup and six more included (#1109, #1120, #1122, thanks @cubetes).
- Your own exercise names show exactly as you typed them, in every language and on a friend's routine link ("am Turm" stays "am Turm"), and Home shows today's routine name as typed too.
- Number fields use your language's decimal separator, comma or point, like the text next to them.
- New cardio starts at a pace that fits: a walk at 5 km/h (3 mph), a bike at 20. Running stays at 8.
- The finish summary lists timed holds under "Last time and next time" ("0:45, 0:45, 0:45"), and names band colours ("12 × Red") the way History does. A carry's plan line shows its own distance instead of 20 m.
- The workout's chips fill as you tick sets, with room under the chip row, and the steppers, ticks, Finish and Add set got 44 px tap targets (thanks @cubetes in #1075).
- A paused workout lets the screen sleep.
- Exercise settings stop Sets at 50 and Reps at 1000, so a typo can no longer build a 999-row workout.
- Plan with no routines offers New routine next to the starter plan, and Explore muscles opens without a freeze.
- "How much app do you want?" waits until you are not in the middle of something, so it never lands on top of a sheet you just opened.
- Screen readers: sheets are real dialogs (named, focus inside, back where you were after), set fields, settings switches and the rest's 15 s buttons say what they are, buttons that repeat down a list say what they act on, and the body map has one button per muscle.
- Light theme: the heatmap's months, the done green and the orange status words are readable.
- Arabic and Persian: sets, weights and volumes keep their order ("25 kg × 10"), and line charts keep their labels beside the plot.
- Run/walk moves up a level when the workout is saved, so a run you discard no longer counts, and the tempo guide counts one side's reps on a per-side set.
- Fixed: routines asked for in the Coach chat wiped the weekly schedule.
- Fixed: a backup file with a broken row imported fine and then took Home, History and Stats down.
- Fixed: on Android, starting a workout or ticking a set could throw you into "Alarms & reminders", Scan a QR code did nothing without Google's scanner module, and Log set from the notification on a per-side exercise left the other side open. Danish says "Forrige" for Prev.
- Fixed at the largest text size: a per-side weight clipped on narrow phones, the cardio speed did not fit at 360 px, and the Tools steppers lost their numbers.
- iPhone: Animation quality names the iOS switch that pauses every animated image (Auto-Play Animated Images).
- Exercise history counts Best and PR the right way round on assisted machines, and self-hosters get a Coach that survives a failed disk write and an MCP server that answers a too-big request properly (thanks @cubetes in #1073).
- Catalogue: the leg press and hack squat no longer count the calves (#1034, thanks @cubetes in #1063), and the ab tuck's steps describe the captain's chair its picture shows (#958, thanks @cubetes in #1064).
- Brazilian Portuguese reads Brazilian now: no more Portugal's words and forms, and real Brazilian gym words (thanks @lukol01 in #1067).
- The APK's updater falls back to GitHub's API link when the download link on github.com fails, so an update no longer gets stuck there (thanks @lodepav in #1084).
- The week and month recap picture keeps a long volume inside its tile (#1195), Your year pauses its glow while the Share sheet is open, so the phone has less to draw while it makes the picture (#1196, for #1103), and the tests pass in any timezone and in any order (#1197). Thanks @cubetes.
- Rather not run a server? ElfHosted sponsors openGym and runs it for you, built from our tagged releases with no changes and a 7-day trial (README and docs/SELF_HOSTING.md). Your own server stays the first-class way.
- opengym.ch/brand has the brand kit: the logo, icons, colours, banners and the brand guide to download.

**Fixes from your reports**
- Cardio on a 320 px phone: a row with the incline pushed its tick off the card. Below 360 px the incline now takes a typed number without the − and +, and the tick is back.
- Your own sounds come back from a backup with photos and videos too. They went into the zip, but the import left them out.
- A routine's backup exercise gets its own plan: tap it under Backups to set its sets, reps, weight, rest and progression, and a swap mid-workout opens it at that plan (#978).
- Android widget: it loads at every size again instead of "Unable to load widget" when stretched, and its "What to show" screen is wide enough to read (#981).
- Body measurements: lengths in cm or inches whatever your weight unit (#932), and a custom measurement can be deleted.
- iPhone: no more surprise "Undo" alert after carrying the phone around (shake to undo is off, #921).
- Workout: Set current keeps the List view you picked instead of flipping back to Cards (#641).
- Sheets close on a real pull down from the very top, not while you scroll a how-to back up (#897, thanks @ilirhushi in #1002).
- Starter plans can have timed exercises: `[id, sets, seconds, 'time']` (#964, thanks @navid24601 and @mvanhorn in #996).
- iPhone release: the build check now counts the animations themselves, so an App Store build can no longer ship with stills only (#962).
- iPhone and Android release: the build now checks every animation and picture by name against what the app will ask for, both figures, right size, so a package missing even one refuses to be built instead of reaching your phone frozen (#962).
- Android: a self-hosted server the app's web view cannot reach (home network, private certificate) is paired and synced through the app's own connection (#870).
- The APK's Animation quality says sharper animations come through the stores, instead of "not on this device yet" (#863, thanks @TheBlackSide243 in #878).
- Apple Health and Health Connect: workouts imported from Hevy, Strong and friends are no longer written a second time, and the copies written before are taken out (#881).
- Sync: saving a workout without changing anything no longer brings back one deleted on another device (thanks @cubetes in #925).
- Admin: the back arrow steps back the way you came instead of looping (thanks @cubetes in #924).
- Italian: Pause fits next to Skip again (thanks @DomHeadroom in #969).
- Warm-ups on an assistance machine explain themselves the right way round (thanks @radu781 in #864).
- Workout: swapping an exercise while you rest keeps the countdown and its Skip on screen, instead of making them vanish until the next set.
- Workout: a drop set ticked done greys out its drops (and a rest-pause set its bursts) along with it.
- Week streak: when a freeze covers a missed week, the streak card on Stats now says which week it was, so a streak running across a gap you can see no longer looks like a counting error.
- Zepp OS watch: the page is there on a phone without a server too, says why the watch needs one and connects you, the pairing code and the server address each get a copy button, and the page says plainly that openGym is not in the Zepp App Store yet, with the install guide.
- AI Coach: a question in the chat sees your weigh-ins of the last four weeks, the ones from Apple Health or Health Connect included, instead of answering that it does not know your weight.
- Apple Health and Health Connect: workouts logged on the phone now come with their active calories, an estimate from what you did, how long and your body weight (a sane 75 kg until you weigh in). If a watch measured the workout on the iPhone (any watch that saves to Apple Health), its calories go on instead. If you turned Health on before, openGym asks once for the calories permission (#724, D#917, thanks @justteshi and @mips6904; measured energy idea and first version by @davoloko in #434).
- "Your last session" keeps the warm-ups you marked, also with progression off (#993, #1001, thanks @ilirhushi).
- Windows: the bundle size script and the coach tests find their files again (#999, #998, #1000, thanks @lintuo and @fromcodetogold).
- Android: the tab bar no longer slides under the navigation bar after a page load (#997, thanks @FrancescoDeSimone).
- Android: "Rest's over" no longer rings a minute early with the phone locked, and the countdown card stays until the real end. Some phones hand the alarm over early; openGym now books it again for the right time (#995, thanks @ukizet).
- Android: Create PDF no longer closes the app on phones without a print service. It says what is missing instead (#991, thanks @dagov42 for tracking it down).
- Plates: the first plate line of a lift names the bar it counts with ("5 per side on a 20 kg bar"), and a weight under the bar says so instead of "Bar only". Logging without the bar? Set your bar under Equipment (thanks vitoralves9629 on Discord).
- Home: the recovery card put away with its × comes back when you switch Recovery tips on again, and the × now says it is only for today, with Undo (thanks dnys8445 on Discord).
- AI Coach: a self-hosted endpoint without /v1 that is briefly busy is tried again instead of failing as "not found" (#520, thanks @Bortlesboat).
- AI Coach: a slow reasoning model behind a CDN (DeepSeek and friends) no longer fails at the 60 second mark. When an answer is cut off mid-wait, openGym asks again as a stream and keeps doing so for that endpoint (#546, idea and first version by @jijichen).
- AI Coach: the time of a chat message follows the app's language, not the browser's (#515, thanks @casungo).
- Stats: an exercise kept out of progression is kept out of the statistics too, while a deload's workouts still count (#813, thanks @lodepav).
- iPhone and Android: the tab bar names are 11 px, the smallest size Apple's guidelines allow (#710, thanks @olestrr).
- Rotation and day reminders: a routine named "Push + Pull" counts as done by its whole name, a workout dated in the future has not happened yet, a week without a date is not read as finished, and an old state file with an empty workout no longer stops the day reminder (#567, thanks @kurktchiev).
- Import from Hevy: 429 of Hevy's templates now land on the exercise their own artwork shows, up from 297, so far fewer come in as custom exercises (#807, thanks @lodepav).
- AI Coach: a scheduled review that fails for a reason trying again will not fix (a refused key, a missing runtime) no longer gets queued every minute until the day's limit is gone. A passing hiccup waits a quarter of an hour, so the real slot still finds room (thanks adam934912 on Discord, idea and first version by @radu781 in #983).
- Calendar: on the 1st of a month west of UTC it opens on that month, not the one before (thanks @TheViniAlmeida in #497).
- AI Coach: a running programme's week follows the job's clock, not the machine's (thanks @TheBlackSide243 and @kurktchiev in #975).

**Shared devices and small fixes**
- WebDAV backup belongs to the account that set it up: when someone else signs in on the same phone or browser (or uses it as a guest), nothing goes to the first person's folder and nothing of theirs can be restored. The sheet says "This backup belongs to another account" and offers Disconnect.
- Signing out on a phone drops the Coach's waiting proposal, a plan made from the signed-out account's log. The Coach's setup and key stay.
- Delete workouts only says that activities (runs, rides, matches) stay, like recovery sessions. They always did.
- Indonesian and Vietnamese: equipment, badges, "Per gym", Mini-set, Pace and friends are translated instead of left in English.
- Home no longer says "All done this week" while today's planned routine is still waiting, even when extra workouts earlier in the week reached the count.
- Settings: a worded value next to a long title and subtitle ("Wie die Arbeitssätze") sits under the text on a phone, instead of squeezing the title into a narrow column.

**Thanks we owed**
- Timed holds that run themselves (1.4.4): idea and first version by @kurktchiev (#490).
- Ask the Coach mid-workout (1.4.4): idea and first version by @bbolinger (#852).

**Community: share with your server, if you like (self-hosted, `LIBRARY=on`, off by default)**
- Exercises, plans and routines, sounds, gym equipment profiles, tips, looks and measurement fields you made can be shared with everyone on your server. Nothing is shared unless you pick it and say yes, one item at a time, after a short consent: it is public to everyone on this server, and it is yours to share.
- Exercises → Community (or Settings → Account → Community): a tab per kind, search, New and Popular, a preview (play a sound, see the picture, the routines of a plan) and Get, which copies it into your profile. Every card says who shared it and when, always. Your copy is yours: it stays when the original stops being shared, and a new version shows up next to it instead of over it.
- Tips from your gym: the exercise sheet shows what others on your server wrote about it, one tap from your own note. Your profile picture can sit next to your name on what you share, if you switch it on.
- Report anything that does not belong there. Three reports, or one about licensed material, take it out of sight until an admin looks. Admins get a Community card to approve, hide, restore or remove (which takes the copies' files too) and to pause sharing for a person, every step with a reason in the activity log. `SHARE_REVIEW=on` makes every new item wait for an admin first.
- The exercise pictures and animations of the built-in library are licensed and can never be shared: the server knows every one of them by its checksum. Shared photos lose their location and camera details, videos go up to 25 MB, sounds up to 30 seconds. Workout and progress photos have a switch of their own (`SHARE_PERSONAL_MEDIA=on`, off by default) and always wait for an admin.
- Idea and first version by @davoloko (#441, sharing custom exercises with everyone on a server), rebuilt here into the wider library.

**Admins see counts, not your training**
- Behaviour change: the admin dashboard no longer opens anyone's workouts and weigh-ins. A person's detail shows counts, storage and last sync, and the list no longer says when someone last trained or what they are training right now. The data is still readable on disk by whoever runs the server, just not in the app.
- `ADMIN_DATA_VIEW=on` brings the old view back for small instances that want it, and then every look is written to the activity log and to that person's own sharing log.

**Security**
- Sync: an answer from the server for the account you just left (another sign-in, a sign-out, a new server) can no longer land in the account you switched to, or be sent on in its name (GHSA-656w-p99j-x8hf, thanks Tiestow for the report).
- Media sync: a photo or video still uploading from the account you just left can no longer land in the one you switched to (GHSA-699c-6p5r-q574, thanks @natgreenwood for the report).
- Deleting your account takes everything with it now: the Coach's own notes on you (plans waiting for a yes, its history) stayed on the server before, and what you shared with the community library lingered for two weeks. Copies other people took stay theirs.
- The connector sign-in for Claude and ChatGPT counts how often one address registers or starts a sign-in, so nobody can flood the server with them.

**Community: new languages, a sharper catalogue and a calmer Coach**
- Four new languages: Bahasa Indonesia (thanks @m-ridha in #965), Vietnamese (thanks @langpn in #606), Czech with exercise names and steps (thanks @LiberaFatum in #576) and Persian, right to left, with exercise names and steps (thanks @SeyedHashtag in #856, and @iarash84 for the first Persian draft in #399). What the app learnt since they were written is translated too.
- Lithuanian: the whole app speaks Lietuvių now (thanks @evaldass in #535). Everything added since it was written is translated too.
- Chinese: every exercise has its Chinese name, description and steps now (thanks @nine-orders in #959), and no two exercises share a name any more (thanks @daoshi818-crypto in #629).
- French: descriptions and steps for 40 everyday gym exercises (thanks @Neoko-First in #935).
- Exercise details show each muscle's share in percent, the rest folded into a tappable Other (thanks @sg41 in #954).
- An exercise you pick starts the way you logged it last time: as a timed hold, per side, or both (thanks @lodepav in #902).
- A search filtered by your gym says how many matches it hid, with one tap to show all equipment (thanks @lodepav in #905).
- Catalogue: the dumbbell neutral grip bench press is the triceps press its drawing shows (#918), and half knee bends are the cardio knee lift their drawing shows, not a squat (#559).
- Coach: MiniMax is one of the providers you can pick (thanks @octo-patch in #912).
- Coach: a failed job says what actually failed: the key, the quota, the request format, an outage or the network, each with its own line (thanks @omeliorator in #971).
- Coach: OpenRouter with Claude works again instead of "the answer had no choices": an error that arrives inside a 200 answer now gets the same fallbacks as any other (#973).
- Coach: a plan's week is spelled out day by day, so strict JSON Schema endpoints (Codex OAuth gateways, #828) no longer hand back an empty week, and Gemini gets a schema it can read (thanks @omeliorator in #970, and @TheViniAlmeida, who had the idea first in #537).
- Coach: an endpoint with a key is never pinged to keep warm, since that costs money and warms nothing (thanks @omeliorator in #968).
- Coach: exercise ids sent as 24 or "24" are read as "0024" (thanks @dagov42 in #963), reasoning models' <think> blocks are skipped (thanks @polidisio in #929), and MiniMax's schema complaint falls back to plain JSON (thanks @polidisio in #928).
- Coach: longer answers before a cut, and a cut lands on a sentence or a word (thanks @maliv2 in #937).
- Coach: "swap it for what you suggested" finds what was suggested, and a clear request is acted on even without a stall (thanks @joshiparth1000 in #819).
- Italian: every exercise has its steps in Italian now, a few app texts read more naturally, and the Android rest channels and the iPhone's camera and microphone prompts speak Italian too (#513, #517, thanks @casungo).

## v1.4.4 (2026-11-03)

**Modules: as much app as you want.** Settings → Modules switches whole parts of openGym on and
off: Effort, Plates and warm-ups, Strength levels, Form videos, Watch, Gym check-in, Body, Health,
Motivation, the AI Coach, Integrations and Seasonal themes. Pick Just training, Training and body or
Everything, or flip them one by one. A module that's off is gone from Home, Stats, Settings and the
search, and stops its notifications; health sync, the watch, webhooks and Coach reviews pause until
it's back. Nothing is ever deleted, and everything stays on after the update. New profiles get the
choice on their first screen. The idea came from seals187 and Shadowbyte on Discord.

**Integrations, all in one place.** Settings → Integrations is a short list of what openGym can
talk to, each with whether it's on and the one thing to do next: Apple Health or Health Connect
(their switches moved here from Data & backup, which still has a way in), the Hevy and file imports,
the CSV export, the Coach and the MCP server. Nothing new talks to anything until you switch it on,
and a card only shows where it can do something. Garmin, COROS, Polar, Fitbit, Samsung Health, Oura,
Withings and Renpho get an honest "works with": they reach openGym through Apple Health or Health
Connect, no fake Connect button.

**Webhooks** (self-hosted, `INTEGRATIONS=webhook`). Tell Home Assistant, n8n, ntfy or Node-RED when
you finish a workout, set a record or weigh in, from whichever device you logged it on. Each message
is signed, retried for about an hour if the other side is down, never sent twice, and a test event
is one tap away. Home Assistant on your home network needs `INTEGRATIONS_ALLOW_LAN=1` from your
admin. Payloads and a signature checker are in docs/INTEGRATIONS.md.

**On its way to F-Droid.** A new Android build without anything from Google, made to be built by
F-Droid from the source: the gym card scanner uses the camera in the app instead of Google's,
updates come from F-Droid, and Wear OS watches (they need Google Play services) are left out,
which the app says in Settings → About. Everything else is the same app.

**openGym on Amazfit watches** (Zepp OS 3 and later: Balance, GTR 4, GTS 4, Active, T-Rex, Cheetah,
Bip 5 and friends). Same deal as Wear OS: start a routine on the wrist, turn the crown (or tap + and
-) for weight and reps, Done, a rest ring that buzzes, heart rate on every set, a summary, and a
shortcut card with your streak. It talks to openGym through your own server, so pair it in
Settings → Zepp OS watch and type the code into the Zepp app. Works with the web app too.

**A fresh coat of paint.** The whole app got a proper look-and-feel pass, the kind where nobody
can point at what changed but everything sits better. Home's cards all introduce themselves the
same way now (a small line, a title, one button), so the screen stops sounding like five apps
talking at once. Stats is in four parts, Overview, Body, Lifts and Effort, with an index that
sticks to the top and jumps you there; `#/stats?section=lifts` links straight to one. The Library
keeps its filters in one row: Filters opens a sheet with the type and the equipment, and tapping
the chosen body part again shows them all. The end of a workout is one tidy list (Add exercise,
the session note) with Finish under it, the routine editor's Copy, Share and Print sit together
with Delete on its own and saying what it removes, and an exercise's Delete waits at the bottom
of its sheet instead of shouting next to Edit. Empty screens put their first button right where
your stuff will appear. Under the hood: one type scale in rem (your browser's text size and zoom
now grow the layout too), pinch zoom in the browser and the installed web app (the phone apps
stay as they were), lifted surfaces for things that float, a readable text shade for your own
accent colour, and one press feel per kind of control. Same app, better posture.
The new bits of this release got the same treatment: the set-vs-last arrows sit in a little
raised chip and stay readable on ticked sets, green and orange have proper light-mode shades,
the weekly sets and strength cards line up like every other Stats card, Merge into… lives at
the end of an exercise's sheet (Delete still last), and narrow phones no longer squash the
muscle names in the ranges sheet.

**openGym on Garmin, almost.** A Connect IQ app for Garmin watches is built and waiting for its
store listing: Forerunner, fēnix, epix, Venu, vívoactive, Instinct and friends, round or square,
colour or the sunlight-proof black and white. The same deal as the other watches: today's routine
with one press, big numbers you nudge with the buttons or a swipe, Done, a rest that buzzes, heart
rate on every set and a summary at the end. It can also save the workout to Garmin Connect as
strength training, so Garmin's own training load counts it too. It reaches the Connect IQ Store
and talks to the phone app in a later update; docs/GARMIN.md has the plan.

**Every set against last time** (#907, thanks @lodepav for the idea and the first version). A
finished set now wears a small ↑, = or ↓ on its number: the same set last time, weight first and
then reps, and when those pull apart (heavier but fewer) the estimated 1RM settles it. On an
assisted machine less help counts as more, holds go by seconds and cardio by minutes. Saved
workouts in History get the arrows too, held against the workout before them, never a later one.
Screen readers hear it in words ("2.5 kg more than last time"). Settings → Workout → Compare sets
with last time switches it off.

**Workouts left this week** (#753, thanks @unabomberlive). Home now counts the week down under the
week strip: "2 of 4 left this week", and "All done this week. Nice." once it is. A fixed week
counts its planned days, the same numbers as the streak card. A rotation has no week of its own,
so Settings → Plan & schedule → Workouts per week gives it a target to count against (off says
nothing). The widget snapshot carries it too, for the widgets to pick up.

**Spoken cues.** Settings → Timer alerts → Spoken cues (off until you want it) gives the timer a
voice, so the phone can stay on the bench: it says your next set as the rest starts ("Set 3, 80
kilos, 8 reps", with the exercise's name when it changes), "10 seconds" before a rest ends, "Rest
is over", and counts holds down, 3, 2, 1, go, the ones that start by themselves included. In the
app's language, slow, normal or fast, with a Try it button. The apps use the phone's own voice
and your music only turns down for a moment, it never stops; a browser uses its built-in voice.
Only while the app is on screen: a locked phone still gets the end tone and the notification.

**Merge two exercises into one** (#656, thanks @dbanno). Imported "Bench Press (Barbell)" from
FitNotes and now have two bench presses? An exercise's details have Merge into…: pick the one it
should be, see what moves ("38 workouts, 3 routines move"), confirm. Every logged set, note, form
video and record goes over, and so do routine slots (with their warm-ups and backups), programme
targets, the kept working weight, the standing note, aliases, the favourite star and its bar and
plate settings. Your own exercise is then deleted; a catalogue one is hidden from your lists, and
searching for its name finds the one you merged it into. Undo on the toast puts everything back.
Another device that still logged against the old one is brought in line when it syncs, and the
MCP bridge reads it the same way.

**A note on any set.** Tap a set's number and pick Note: "grip slipped", "a little twinge", "felt
easy". It shows as a quiet line under the row (tap it to change it), sticks with the set when the
workout is saved, and appears in History under that exercise's sets. It goes into the CSV export
(a new set_note column) and the MCP bridge's get_workout, and it reaches the Coach the way your
workout notes already do.

**Weekly sets per muscle, against a target range.** A new Stats card lists this week's working
sets for each main muscle next to the range it aims for, "Chest 14 / 10–20", with a bar that shows
the range: room for more, in range or above range, never a telling-off. A set counts fully for the
muscles it mainly trains and a bit under half for the ones that help (the same weights as the
muscle map and the fatigue model), warm-ups don't count. The ranges start from hypertrophy
research (roughly the minimum that grows a muscle to the most you can recover from) and each one
is yours to change under Settings → Plan & schedule → Weekly sets per muscle. Settings → Look &
Home → Weekly sets on Home adds one line under your streak: the muscle with the most room left.

**Strength level per lift.** Bench, squat, deadlift, overhead press, rows, curls and a few more
now say where you stand: Beginner, Novice, Intermediate, Advanced or Elite, from your best
estimated 1RM against your latest weigh-in, graded on published strength standards (bodyweight
ratios, dumbbells per bell). It sits in the exercise's details with what the next level takes,
and a Stats card lists every lift you have one for. Add your sex and year of birth under Settings
→ Units & language → About you for a fairer read (from 40 on, the masters age coefficients ease
the lines). Worked out on your device, and hidden until you have weighed in.

**Your week, your month.** When a new week starts (your first weekday) Home shows a small "Your
week" card about the one that just ended, and on the 1st a "Your month": workouts, volume, new
bests, the streak and the muscle that did the most work. Tap it for the numbers, share them as a
picture (story or square, dark or light) or save that stretch as the performance report PDF. A week
off gets no card, nobody needs a recap of the sofa. The × puts it away, and Settings → Look & Home →
Week and month recap switches it off.

**openGym on your Wear OS watch, as a beta** (thanks @vampireJSV for the idea and the first take in #673).
Galaxy Watch, Pixel Watch, TicWatch, OnePlus and friends now get what the Apple Watch has: the
workout follows you to the wrist, big numbers you turn with the crown, Done, a rest ring that buzzes
you back to the bar, heart rate on every set, a summary at the end, and a Tile with your streak and
today's plan. Start today's routine right from the watch. Your phone stays in charge, the watch just
saves you the walk to the bench where you left it. It's a beta: it shows up as "openGym Beta" on
the watch and hasn't met many real wrists yet, so tell us on Discord or GitHub what breaks.

**Warm-ups that build themselves** (#156, thanks @giulioleuci). Settings → Workout → Automatic
warm-ups: Off (the default, nothing changes), Compound lifts or Every loaded lift. The ramp comes
from your work weight, the way a coach would scribble it: a heavy squat gets the bar for ten and
then 40, 60 and 80 percent, a medium press two sets, a light curl one, a 6 kg raise none, and a
pull-up none until you hang weight on it. Every rung is rounded down to what this gym can load
(its plates, its dumbbells, the machine's stack), never under the bar. Bump the first work set
from 100 to 110 mid-workout and the warm-ups you have not done yet follow it. Rest between
warm-ups and per-side sets work as before.

**Your own warm-ups, kept** (#525, thanks @inchigor). Each exercise's settings have Warm-ups:
Default, Auto, My own, A number of ramp sets (the old stepper) or None. My own is a few rows as a
share of the work weight (or the bare bar), so 20 × 12, 30 × 8, 40 × 5 on a 60 kg bench stays
yours and grows when the bench does. Did them your way today? The exercise's ⋯ menu has Keep these
warm-ups, and Update routine offers it too. A routine's own warm-ups win over Your last session.

**Ask the Coach mid-workout.** The exercise's ⋯ menu has Ask the Coach: say it hurts, the machine
is taken, you are short on time, feeling great or running on empty, and the Coach suggests up to
six changes to what is left of the workout (swap, fewer or more sets, reps, a lighter or slightly
heavier weight, add, skip, do it next or last, rest), as cards you tick. Logged sets and your
routine are never touched, and the suggestion only applies to the workout you asked in. Works with
your server's Coach and with your own key on the phone.

**The Coach does more.** A review can now set an exercise's warm-ups and write or revise a
multi-week programme (saved under Plan → Programmes, it starts when you start it), and Undo takes
both back. It reads more of you too: weekly sets and recovery per muscle, the plates and dumbbells
of the gym you are at, this month's challenges and the weigh-in that stands for each day. Every
change to how something progresses now says what you will notice at the gym, in plain words,
next to the Coach's reason.

**Film a set and check your form.** Tap a set's number and pick Film this set (or Film a set under
More in the exercise's ⋯ menu) to record a short video with the phone's camera or pick one from
your videos. It sticks to that set: a little camera badge under the row plays it right there, muted
and looping, at 0.5x if you want to see the bottom of your squat, or full screen. Every exercise's
history and details now have Your form videos, newest first, and Compare two dates puts two
side by side (so, deeper than in August?). In local mode the videos stay on the phone. Signed in,
they go to your server like your workout photos, inside the same size, length and space limits,
unless you switch on Keep videos on this phone only. They are yours alone: never sent to the Coach
or MCP (it only learns how many), never in share cards, Wrapped or PDFs. Remove the set or the
workout and the video goes with it.

**Each gym keeps its own equipment** (#808, thanks @hoechstleistungshaartrockner). Plates, dumbbells,
your bars and machine weight stacks now belong to an equipment profile instead of being one list
for everywhere, so the home setup with one pair of 20s and the big gym down the street each get the
plate math, dumbbell steps, warm-ups and progression that fit. Settings → Equipment shows the active
gym at the top with a switcher, the Plates, Dumbbells and Your bars pages say which gym they are
for and can copy another gym's list. During a workout the gym sits small next to the clock: tap it
to switch, and the sets you have not done yet move onto that gym's plates and dumbbells. Saved
workouts remember where they were done. On the phone, a gym reminder place can say "Equipment
here": arrive, tap a check-in sticker or start a workout there and openGym switches by itself, with
a little "Using Home gym equipment" so you know (only with location already allowed, it never asks).
Nothing changes when you update: every profile starts with the lists you have today.

**Christmas, with an advent calendar.** From 1 December to the end of the year the app gets
cosy: a little snow drifting behind the cards when you open it, fairy lights along the top of Home
and Stats, a Santa hat on your streak flame, holly in a corner, a snowman and a gingerbread person
peeking around Stats, and once a day a sleigh flying past. There is a present hiding on the streak
card, tap it. On Home, from the 1st to the 24th, the advent calendar: 24 doors, today's one glows,
a door you missed waits for you, and the ones still to come stay shut (no peeking). Behind them: fun
facts, small challenges you tick off for a badge, training tips, a joke or two, a cosy stretch
routine to add, a number from your own year, and something special on the 24th. Opened doors sync
between your devices. It all works like Halloween: Settings → Look & Home → Seasonal themes has
Auto, On and Off, optional berry red colors, a switch for the workout screen (never on your sets),
and the calendar for all of December. Nothing moves with reduced motion, nothing shows during the
app tour, and none of it is downloaded outside the season. On the phones there is a festive app
icon too, the barbell in a Santa hat, and Home asks once whether you fancy it.

**Weigh in as often as you like, with the time** (#859, thanks @Borgna02). A day can now hold several weigh-ins, each with
its time: the weigh-in sheet has a time field (now for today, the day's first time or 08:00 for an
earlier day), All weigh-ins lists every one of them under its day, and a tap on one changes its
weight, time or day. Delete still has Undo. The chart, the trend, the goal, widgets, Your year and
the Coach use one value per day, and Settings → Units & language → Daily weigh-in value says which:
the morning one (the default, it is the one worth comparing), the day's average or the last.
Apple Health and Health Connect bring in every reading with its time, an Apple Health export keeps
all of its records instead of one a day, and the body CSV has a row per weigh-in. Your old weigh-ins
stay exactly as they were, and an older app on another device keeps the extra ones when it syncs.

**Monthly challenges.** Every month Home has three small goals for you, picked from how you have
trained the last few months and set a little above your usual: 14 workouts this month, lift 50 t,
train every week, hit 3 new PRs, 100 pull-ups (only if you do pull-ups), 60 minutes of cardio (only
if you do cardio), log your weight on 10 days, try 3 exercises you have never done, or every muscle
group at least once. The bars move as soon as you finish a workout, and each challenge you make
earns a badge with a small party (it stays put with reduced motion). All three is a gold month.
Stats → Challenges shows this month and a trophy shelf of every badge so far, and the widgets can
show them too. A challenge you do not make simply ends with its month: new month, new challenges.
The card folds away, its × hides it until next month, and Settings → Look & Home → Monthly
challenges turns it off. It is all worked out on your device from your own workouts, phone-only or
with a server, and nothing new is sent anywhere; the badges sync with your profile.

**A kind word about recovery on Home.** Now and then a small card tells you what has rested and what
has not, from the same recovery data as the muscle map: "Your legs are still recovering from
yesterday. Upper body today?", or that your back has had a week off. If today's plan leans on
something still recovering, it suggests going a bit lighter or swapping the session, never skipping
it, and a rest day only ever hears that the timing is good. One hint at a time, × hides it for the
day, and Settings → Look & Home → Recovery tips turns it off.

**Your year in openGym.** From 1 December to the end of January, Home has a card: your year is ready.
Tap it and your year plays as full-screen stories, tap or swipe through: how many workouts, the hours,
the tonnes you moved (in blue whales, pianos or house cats, whatever fits), your longest streak, your
signature move and the muscle it built, your records and the biggest one, your favourite day and time,
your best month, your body weight if you logged it (one tap leaves it out for good, and it never
judges), a training personality from your habits (Early bird, Leg-day loyalist, Night owl and friends)
and a summary. Every card shares as a picture, 9:16 for Stories or 1:1, dark or light, with a small
openGym logo. It is all worked out on your phone from your own data and nothing is sent anywhere.
Stats → Your year plays it for any year with workouts, the current one too. On 1 December there is
one notification at 18:00: the phone plans it for itself when you open the app in November (only if
notifications are already allowed, it never asks), and your server sends a web push to the browsers
that get notifications. Once per year, and Settings → Notifications has a switch for it.

**Share a workout as a picture, right after it.** The "Workout complete!" summary has Share next to
the way out: a card with the routine, date, duration, volume, sets, records, the muscle map and your
week streak, as a Story (9:16) or a square, dark or light. History's Share as image makes the same card.

**Widgets you set up yourself, and a streak with backup.** Long press the Home Screen, add the
openGym widget and pick what it shows: your week streak, the weight goal (how many kg or lb to go,
with a little curve of your last weigh-ins), this week, the next workout, records this month or this
week's volume against last week. The wide one shows two side by side. On the iPhone it also comes for
the Lock Screen, round, wide or as one line. A tap takes you where it makes sense: Stats, the weigh-in,
or straight into the next workout. Android gets it too, small or wide, light or dark with the phone.
The streak itself grew up: it remembers your best run, and every 4 weeks with a workout earn a
freeze (two at most). Miss a week for a holiday or a cold and a freeze covers it by itself, shown as a
snowflake, no switch to remember. Badges at 4, 12, 26, 52 and 104 weeks, a small party on Home when
you finish a week or reach one, and Stats shows it all. Points to the next level come later.

**Share a routine with a friend.** A routine's page and a past workout's options now have Share
with a friend: one link through your phone's share sheet ("Here's my Push Day on openGym 💪"). Your
friend taps it, sees the exercises and sets, and Add to my routines puts it next to theirs, never
over one they already have. A workout goes as a routine, so "do what I just did" is one tap. Your
weights and your name only go along if you switch them on. The routine rides inside the link
itself (the part after the #), so no server, not even opengym.ch, ever sees it. No openGym yet? The
link opens a page that shows the routine and where to get the app, or opens it in your own web app
or the demo. A really long routine goes as a plan file instead.

**Watch on YouTube, for every exercise.** An exercise's details (and the More group of its ⋯ in a
workout) have a quiet Watch on YouTube button that searches for the exercise plus "form" in the
YouTube app or your browser. Nothing goes to YouTube before you tap it, and a video link of your
own still comes first.

**Tidier menus** (thanks seals). An exercise's ⋯ now opens with the five things you reach for
mid-workout: note, swap, warm-up set, rest and history. Settings, plate loading, the how-to, moving
and supersets wait under one More row, Remove is still last. The set menu and the workout's ⋯ got
the same trim. A past workout in History shows the workout, the note, Edit and Repeat today; date
and time, duration, save as routine, sharing, export and Delete sit behind one Workout options row
instead of a long column of buttons.

**Timed holds that run themselves.** Planche, L-sit, front lever, plank: your hands are busy, so the
app now keeps going without them. Switch on Settings → Workout → Timed holds start by themselves and
the rest ends with a 3, 2, 1 (beeps and buzzes the way your timer alerts are set, also with the phone
locked), the hold starts, at zero the set is logged with the planned time, the rest starts, and round
again. Per-side holds still get their short switch pause, and supersets keep their order. Big buttons
under the clock let you pause for a breather, restart a hold that went wobbly, or stop auto for the
rest of the workout; +15 s and Skip still work on the rest. Tap Done early and it logs what you
actually held. It never starts a hold while a sheet is open, and an exercise can opt in or out in its
own settings. The Lock Screen counts the hold down with a Stop auto button, and the Apple Watch counts
in by itself too. Thanks Mirco for the idea and the perfect description, and to our calisthenics friend
on Discord who was tired of tapping play between every plank.

**A 1-minute tour, and four tutorials.** Right after the first setup, openGym asks if you want a quick
look around. Say yes and it points at the real thing, screen by screen: today's session, week or
rotation, the Library, a practice workout (tick a set, meet the rest timer, swipe, the ⋯ menu, Finish),
Stats and Settings. It never just teleports you: to get to the next screen it points at the real tab,
the gear or the back button and waits for your tap (or taps it for you with Show me), so you learn the
way. Scroll, turn the phone or open the keyboard and the spotlight sticks to what it's pointing at. The
practice session is pretend: never saved, never synced, gone when the tour moves on. At the end it
offers four short tutorials, each its own little guided run: **Build your first plan** (a real routine:
name it, add exercises, set sets, reps and weight, give it a day; quit before Save and nothing is left
behind), **Create your own exercise** (the real form, nothing made until you tap Create), **Edit your
data** (fixing workouts, weigh-ins and the rest, on a pretend copy so your own data stays untouched)
and **Export & import** (backups, spreadsheets, imports from other apps and syncing, pointed at, never
run for you). Back, Next and Skip whenever you like; close the app halfway through the tour and it
offers to pick up once. It works with a screen reader and reduced motion, and the Halloween guests
take a break while it runs. Settings → About & updates → Tutorials runs any of them again.

**Pictures on the printed plan** (#817, thanks @Teo230). Print / Save as PDF asks one thing first:
With pictures. On, every exercise gets a small picture next to its sets, rest and note, two to a
row, like the paper plan your gym hands out. It's on by default and this device remembers your
choice; off gives you the plain list. Your own exercises print their own photo, and one without a
picture simply prints as text.

**Programmes** (#159, thanks Giulio Leuci; #679, thanks @peteh and @Gthbacc). Plan → Programmes runs
your routines as a block of 1 to 16 weeks, and each week can say how hard: a %1RM per lift, an RPE for
the week, or a deload. Start one and its schedule takes over your plan (Home says "Week 2 of 6"), end it
and your old plan comes back as it was. A %1RM opens the session at that share of your best estimated
1RM, rounded to plates, dumbbells or a machine's stack you own, and beats your progression while it
runs. Pause it for a holiday, run it again a bit heavier when it's done, share it as a plan file. Three
starters to try: a 4-week strength block, 6 weeks of upper/lower by effort, and 12 weeks of 5×5-style
linear with a deload every fourth week. The MCP server can read it too (`get_programme`).

**kg and lb in the same gym** (#657, thanks @ifrankerem, and @connor-johnstone, @XinwangTao and
@youssmohmail-create for the use cases). Any exercise can have its own weight unit: lb dumbbells and
kg plates, or kg free weights next to the lb machines. Pick it under the exercise's settings, in a
workout or in the routine editor. That exercise is then shown and typed in its unit everywhere: the
rows, + and −, plates and bar, your dumbbell and stack lists, steps, warm-ups, last time, records,
history and its chart. Type 45 lb and you'll see 45 lb again, no 44.9 creeping in. Totals like
volume and Lifted in total stay in your profile's unit, and so do backups, the CSV, the Coach and
the MCP server. The Apple Watch shows and edits it in its unit too, and shared plans carry it.

**Your own app icon on Android too.** The picker from 1.4.3 leaves the iPhone: Settings → Look &
Home → App icon has all nine on Android, Halloween included. It's per phone, so your iPhone and
your Android can disagree. On Android the new icon moves in once you leave the app, and some
launchers need a second to notice. The Halloween one pulled its cobweb in from the corner, so round
launchers no longer snip the spider's home in half.

**Back to the top, fast.** Deep in Exercises and want the search again? Tap the tab you're on and
the page glides back up, and tap Exercises once more at the top to land in the search field. Every
tab does it, like on the iPhone. Long pages (Exercises, History and friends) also grow a small
arrow button once you're a few screens down: one tap and you're back at the top. It stays out of
your workout, and with Reduce Motion on it jumps instead of gliding.

**Adding your gym works like a maps app now** (#614). Tap Add a gym and you get a search, the
same field as everywhere else in openGym: start typing and gyms show up as you go, with their
address (and how far away they are, when the phone knows), or tap Current location if you're
standing in it. Pick one and a small map opens with the pin in the middle: drag the map, not the
pin, to nudge it onto the door, and pick Small, Medium or Large for the circle around it. Name,
notification text and an on/off switch are plain rows like the rest of Settings, with Remove at the
bottom. Your gyms are a simple list again. On the iPhone the search is Apple Maps, the one you
already know; on Android it's OpenStreetMap, dark in dark mode, with "Open in Google Maps" for a
second opinion. Your gyms still never leave the phone; only what you type goes to Apple or
OpenStreetMap, and the app says so right under the search field.

**AI Coach works with picky OpenAI-compatible gateways** (#804). Some endpoints answer the Coach
with a plain 400 "please check the request parameters" and no hint why. The Coach now tries a
simpler request on its own (a looser JSON mode, the other token-limit field, no temperature, and
as a last resort JSON asked for in the prompt only), remembers what that endpoint and model
accepted so the next run asks right away, and if nothing works shows you the endpoint's own words.

**"Is that right?" before a likely typo** (#811, thanks @lodepav). Tick a set at 300 kg when your
best is 30 and openGym asks first, because whatever you tick becomes last time, the next target and
maybe a shiny fake PR. Fix it leaves the set open, Log as typed means you really did. Only on a tick
by hand: never an untick, a hold's timer, the watch, a first time or an assisted lift's weight.

**Dates pick like the rest of openGym** (#809, thanks @lajawi). On iOS 27 the date in Log body weight
stuck out past the edge and the whole sheet scrolled sideways. Every date field (body weight,
measurements, progress photos, a workout's date, a past workout, the PDF report and CSV export) is
now openGym's own: it shows the date the way the app writes it and opens a month grid like the
calendar's, with Today one tap away, days after today greyed out, and a tap on the month to jump
years. Same look on every phone, light or dark, in your accent colour. And no sheet scrolls sideways
any more, whatever ends up in it.

**The installed iPhone web app fills the screen** (#810, thanks @kurktchiev). On iOS 26 a Home
Screen app could leave the tab bar floating a status bar's height above the bottom edge until you
dragged the page. WebKit's bug, our workaround. The App Store app and Safari tabs were never affected.

**Tap the picture in a past workout for the how-to** (#805, thanks @sg41). The thumbnail opens the
exercise's description, the rest of the row still opens its history.

**Discarded means discarded, also in Apple Health** (#776). A workout you discard on the iPhone or
the Apple Watch no longer shows up in Apple Health anyway. A watch that was away when you discarded
it drops it as soon as it hears, and takes out any copy it saved in the meantime.

**Server dependencies patched** (#806, thanks @lodepav). body-parser, fast-uri, qs and zod move to
their fixed versions in the API and the MCP server, nothing you'll notice except fewer CVEs.

**How long each exercise takes** (#812, thanks @lodepav). A past workout shows a little timer under
every exercise, and Stats has a Time per exercise card (1M, 3M, 1Y, All), longest first. It's read from
when you ticked the sets, rest and setup included, so it's what an exercise really costs you.
Imported history has no tick times, so it stays quiet there.

**Pull-ups count your body weight, if you want** (#794, thanks @theatosam). A session of pull-ups
read 0 kg of volume, however many you did. Settings → Units & language → "Count body weight in
bodyweight lifts" adds your nearest weigh-in to every rep: all of it for pull-ups, chin-ups and dips
(a belt goes on top), about two thirds for a push-up (less on your knees or hands raised, more with
feet up), and your weight minus the help on an assisted machine. It's off by default and only moves
volume and Lifted in total. Records, e1RM and progression stay as you logged them, so a weigh-in never
hands you a PR.

**Every exercise under the muscle it's known for** (#788, thanks @lodepav). The catalogue filed
every squat and leg press under glutes, a Romanian deadlift under glutes, a Russian twist under abs
and a tibialis raise under calves. 668 exercises now have the main muscle you'd expect: squats,
leg presses and hack squats → quads, lunges, step-ups and hip thrusts → glutes, Romanian and
stiff-leg deadlifts and leg curls → hamstrings, most rows → upper back, pulldowns and high rows →
lats, twists and side bends → obliques, knee raises → hip flexors, tibialis work → shins. No muscle
falls off an exercise's map (the old one stays as a secondary), but the full weight moves, so
**your recovery, fatigue and muscle balance numbers will shift** after the update, with your history
recounted the new way. Your quads will suddenly look a lot busier on squat day. That's the fix.

**"Your last session" brings your warm-ups too** (#525, #658, thanks @ifrankerem). With Settings →
During a workout → Planned sessions start from → Your last session, the warm-ups you set up yourself
(typed, stepped, added by hand, from the phone or the watch) come back next time just as you left
them. The ramp the routine builds for you stays automatic and follows today's work weight, so a
50 % rung from your 60 kg days doesn't stay stuck at 30 kg once you bench 100.

**YouTube demos play right in the app** (#613, thanks @Space-Hermes). A YouTube link on an exercise
you added, or in a routine's notes, becomes a "Watch video" card. Nothing talks to YouTube until you
tap it; then it plays in place from youtube-nocookie.com, YouTube's privacy-enhanced player, with
Close and Open link underneath. On the iPhone the tap opens YouTube instead, because Apple's web view
and YouTube's player don't get along there yet. Self-hosting with your own `CONTENT_SECURITY_POLICY`?
Add `frame-src https://www.youtube-nocookie.com` to it, or the card can only open the link.

**Swap suggestions** (#674, thanks @Space-Hermes). Swapping an exercise now leads with up to three
suggested substitutes that fit your equipment, right under your planned backups: the same movement
when there's a close match, else the same muscle and type, and it tells you when a pick is a
different kind of exercise. The list still opens on the same muscle. Got more than one gym set up?
A Gym row at the top filters the list for another one, just for this swap: your gym in Settings
stays put. A dead hang now needs a pull-up bar, as it always did in real life.

**AirPods Pro 3 count your heart rate, no Apple Watch needed** (#818, iPhone on iOS 26). With Apple
Health on and no Apple Watch taking the workout, the iPhone now runs the workout session itself, so
AirPods Pro 3 and Powerbeats Pro 2 measure along. Every set and rest gets its heart rate just like
with the watch, a little ♥ in the workout header shows the latest beat, and the workout lands in
Apple Health once, with its heart rate. Take the buds out and the readings simply pause; pop them
back in and they carry on. Wearing the watch? It keeps the job, so there's never a second workout.
No new switch: the Apple Health one covers it.
- **Self-hosting: containers report healthy in half a minute**, not after five. TrueNAS and friends
  wait for that before they call openGym running (#844, thanks @andi242 for spotting it).

**Tap your phone on a sticker** (NFC, phone app and Chrome on Android). Settings → Look & Home → Set
up an NFC sticker writes a cheap blank NTAG sticker for your locker, bag or the gym door: tap it and
today's workout starts (or the one already running opens), or have it just show your membership code
at the turnstile. Stick one on a machine too (an exercise's details → Write NFC sticker): tapped during
a workout it jumps to that exercise, or offers to add it; outside a workout it opens the exercise. On
iPhone (XS and newer) a tap shows a banner that leads into the app. openGym only writes and reads its
own stickers: it never reads, copies or imitates your gym's access card.

**Hey Siri, log my weight.** On the iPhone (iOS 16 and up) say "Start my workout in openGym" and
today's plan starts (or the workout already running opens, never a second one), or "Log my weight
in openGym": Siri asks for the number, in your kg or lb, and logs it without opening the app. It
lands in openGym the next time you open it, with a small "logged by Siri" note, and syncs like any
weigh-in. "What's my workout today in openGym" and "How's my streak in openGym" get an answer
right there. All four are in the Shortcuts app and Spotlight too, ready for an automation or the
Action button, and Siri understands them in the app's languages. On Android, touch and hold the
openGym icon for Start workout, Log weight and Stats, and Google Assistant can open them by voice.
Settings → Look & Home → Siri & Shortcuts lists what to say.

**Exercise names in European Portuguese and Swedish.** All 5,632 exercises now have their own name in
Portuguese (Portugal) and Swedish, the way people say them in the gym: supino com barra and
elevação de gémeos, bänkpress, marklyft and chins. The search finds them with or without the
accents, and the English name still works too. Brazilian Portuguese keeps its own names.

**Safer servers.** Two hardening fixes for self-hosted servers, found in our own security review: push subscriptions are capped in size and checked before they are kept (an oversized one already saved is dropped once at start), and the workout nudge no longer stalls a server on a very large saved state. Update your server when you can; details follow in the security advisories.

**Fixes**

- The rest timer starts after the last set of an exercise again, also when the next exercise opens with warm-ups (#853).
- A per-side set with its own "Rest after this set" now takes that break between its sides too (#853).
- Ask the Coach for more core (or arms, legs, glutes...) and its review gets a real choice of those exercises, not the same four, plus room for new ones beside your plan (#829).
- iPhone app: the rest sound no longer pauses your music. It turns it down for a moment and lets it play on, also with Play even on silent.
- **Searching a muscle shows the lifts people do**: "chest" opens on the bench press, flyes and dips, "back" on rows and pulldowns. Stretches only lead when you search for a stretch.
- Apple Watch: the forgotten-workout check no longer ends a workout you are logging on the iPhone (#904, thanks @gkitayama). Ticks, edits and opening the app on the phone count as the workout going on, the watch asks the phone before it ends anything (and only asks "All done?" when it can't reach it), and the phone keeps a workout running when the watch's finish is older than its own sets.
- Freestyle tells the truth about progression (#910, thanks @soldsawn): adding an exercise says it repeats what you did last time instead of offering "Follow the routine (Linear progression)", and a freestyle exercise's settings mid-workout say No rule and keep your numbers instead of quietly adding a linear step. Pick a rule there and it applies to that workout.
- AI Coach with newer OpenAI models and Azure OpenAI: no more "400 Unsupported parameter: 'max_tokens'" (#869, thanks @tapanmeena). The OpenAI-compatible endpoint sends max_completion_tokens to OpenAI's reasoning models and Azure, switches field once if an endpoint says otherwise and remembers it, and an Azure Responses URL gets told the base URL that works.
- The phone's own Coach can talk plain http:// to a model on your home network (#913, thanks @pgavrilov): 192.168.x.x, 10.x, 172.16 to 31.x, Tailscale's 100.x, .local names, localhost and private IPv6. Anything on the internet still needs https://.
- Cards and rows with a button of their own (the × on Your week, Add to my plan in the exercise list, the picker's quick add) stop fighting it: a tap on or near the × only puts the card away, the rest of the card opens it, the card no longer squishes when you press the ×, and screen readers hear two clear buttons instead of one tucked inside the other.

**Bring your history from more apps** (#862, thanks @Gitoffomalawn). Import from another app now
reads Liftosaur (the history CSV, or the JSON export, whose programs arrive as routines with their
Liftoscript progression as a note), Liftoff (the JSON from the unofficial liftoff-export-cli),
StrongLifts 5×5, Fitbod and JEFIT. Warm-ups, RPE, notes, cardio and timed sets come along, each in
its own unit, on the day you trained, and importing a file twice still adds nothing twice. A file that
looks like one of these but doesn't read right is turned away with a message instead of half
imported. How to export from each app is in docs/DATA_IMPORTS.md.
- **Done is right under the numbers** when a workout ends, no scrolling past the body map and the photo corner to leave.

## v1.4.3 (2026-10-26)

The community release. Most of what's below was asked for on GitHub and Discord or sent in as a
pull request, the Apple Watch learned a whole bag of tricks, and openGym starts again on iPhones
that 1.4.2 left staring at the logo. Sorry about that one.

**openGym starts again on iOS 15.5 to 16.3** (P1). 1.4.2 and the web demo sat on the splash
forever there, because one tiny link check used regex syntax Safari only learned in 16.4.
Rewritten, the build now targets Safari 15 like the app does, and a test reads every built file
for syntax older iPhones can't handle. Should a browser still choke, openGym says so on screen
with the error and a Reload button instead of lifting the logo forever. Thanks h097327 for the
excellent report. Once it starts, iOS 15.5 to 16.1 also gets its missing tints back (the Coach's
header and error bubbles, the admin pills, the focus card's badges, the tinted buttons, the body
map's shades): plain stand-ins close enough that you'd need a colour picker to tell, and a test
makes sure every new tint brings one.

**Gym reminder** (#614, phone app). Walk into your gym and openGym nudges you to hit Start. Add
your gyms in Settings → Reminders → Gym reminder: "I'm at the gym right now" or a pin on an
OpenStreetMap map, each with its own radius and text. Once a day at most, never after you trained,
never mid-workout, optionally only between certain hours. Off by default, and your gyms stay on
the phone (not on your server, not in backups). Android uses the system's own proximity alerts,
so no Google services are needed. Android can be slow to notice you arrived (up to half an hour),
so near a gym the phone can take a short GPS look and nudge you at the door; that needs openGym's
battery use on Unrestricted (Settings shows it as "Quick arrival check"). And if you logged a
workout on your laptop that your phone hasn't synced yet, the phone asks your server first (3
seconds at most) instead of nagging you anyway.

**See what a session hits before you start it.** Every routine on the Plan page (the week, the
rotation and the routine list) and today's session on Home carry a tiny body, front and back,
with the muscles it works lit up. No more opening Leg Day to remember it is, in fact, legs. It
keeps going once you start: the exercise chips at the top of a workout end in the same tiny body,
faint where the session is headed and lit where you've already ticked sets, in every layout and
without moving a single set row (#670). Tap it for the big map and done/planned sets per muscle.
Settings → Workout → Fine-tuning turns it off.

**Export as a spreadsheet** (#647). Settings → Data & backup → Export as spreadsheet (CSV): your
workouts with one row per set (date, workout, exercise, set, weight, reps, RPE or RIR, warm-ups,
drops, supersets, cardio distance and time) and, as a second file, body weight and measurements.
Pick everything or a stretch of days. Opens in Excel or Sheets, makes your coach happy, and openGym
reads it straight back in without losing a set. The importer also learned GymMane's CSV.

**Keep what you added** (#592). Threw an extra exercise into a routine's workout? The finish
summary lists it under "New in this workout" with one button to add it to the routine, sets, reps
and weight as you did them. Ignore it and the routine stays exactly as it was.

**Halloween.** Until the end of October a small spider drops in whenever you open openGym (tap
it and it runs), bats cross the header now and then, cobwebs gather in a few corners and a shy
pumpkin hides somewhere on Home. Find it for a little surprise, once a day. Stats gets a skeleton
hanging off the activity card, spiders on threads, a moon with a tiny witch and two pumpkins
peeking out. Rarely, a bigger witch. Workouts get a quiet version that never sits on a set, a
button or a timer: a cobweb and a spider in the header's corner, two bats along the rest bar and
pumpkins on the finish screen (Also during workouts turns that off). Gone on 1 November by
itself, and Settings → Look & Home → Seasonal themes has Auto, On (all year, we won't judge) and
Off, plus Spooky colors for a pumpkin orange accent. Reduce motion gets a still version, and with
the theme off nothing of it is even loaded.

**Pick your own app icon** (iPhone). Settings → Look & Home → App icon swaps the icon on your
home screen: the original, Light, Mono, one in green, blue, orange, pink or purple, or Halloween,
a pumpkin orange dumbbell with jack-o'-lantern faces under a moon, with a spider in the corner. The
Halloween one stays all year, and while the theme is on, Seasonal themes has a shortcut to it. It's
per phone and iOS asks you to confirm. Android gets the picker in the next version.

**In the workout**
- **Machine taken? One tap to your backup** (#649). A routine exercise with planned backups lists
  each one in its ⋯ menu during a workout. Tap it and the backup takes over with the slot's own
  sets, reps, rest and warm-ups, and the exercise it replaced becomes its backup, so going back
  when the bench frees up is one tap too. Your routine stays exactly as it was.
- **Machines with odd weight steps** (#688). A machine or cable exercise has a Weight stack under
  Plate loading: type in the weights its pin really picks (5, 11.3, 18.1, the LifeFitness special)
  or fill an even stack and fix the odd ones. Progression, deloads, warm-ups, drops and the + and −
  buttons then land only on those, and at the top of the stack it holds and says so.
- **Volume while you lift.** The progress bar at the top of a workout ends in the session's volume,
  adding up every set you tick, in all four layouts. Handy for deciding whether today was enough
  or you've got one more in you (#774).
- **"No timer" for a single exercise.** Rest for this exercise has the same three choices as the
  warm-ups: your default, No timer, or a time of its own. Stretches and carries can finally skip
  the countdown while your squats keep theirs. Saved in routines, shared plans and backups.
- **Rest after this set**: tap a set's number and give just that set its own rest for today, a
  long one before the top set or none after a light one (#609, thanks @Space-Hermes).
- **The rest wheel starts where your rest is.** Pick a time opens on the rest that applies right
  now (the exercise's, the warm-ups', or your default) instead of sitting at 0:00 (#735, thanks
  @lodepav).
- A timed per-side hold can drop its 10 second switch-sides pause without losing the set's rest
  (Rest between sides → No timer), and changing an exercise's settings mid-set no longer forgets
  a side you already ticked (#636, thanks @Space-Hermes).
- **Rate your cardio** (Discord). A cardio set's menu (tap the set number) has How hard it felt,
  in RPE whatever your sets use, worded for a run instead of reps left. An easy walk then loads
  your fatigue map less than a hard run; unrated cardio counts as it always did.
- **Exercises start the way you do them.** A plank, a wall sit or a dead hang starts as a timed
  hold (#694, thanks @lodepav), a one-arm row or a single-leg press per side (#736, thanks
  @lodepav). Jumping jacks, burpees, star jumps and tuck jumps start as sets × reps instead of
  minutes and speed (#717, thanks @zykll18), and so does jump rope, double unders included (#796,
  thanks @sc962). Only fresh picks: what's already in your routines and history stays as it is.
  Those cardio moves can also be switched between Cardio, Reps and Time in their settings (#678).
- **"No automatic progression" remembers what you did** (#217, thanks @iggaM23). With Settings →
  Workout → Fine-tuning → Planned sessions start from → Your last session, an exercise with
  progression off opens at last time's weight and reps, the way Strong does it, and the card says
  so. "Your plan" (the default) still opens at the routine's own numbers, and deload routines keep
  theirs.
- **"Last time" can mean any workout** (#770). Bench on Monday and Thursday? Settings → Workout →
  Fine-tuning → Last time means → Any workout lets Thursday start from Monday, for the rows, the
  "last time" line and progression alike. The default stays per routine, so a heavy day and a
  light day keep their own numbers.
- **Count warm-ups in volume**, if you like (#719). A switch in Settings → Units & language adds
  your done warm-ups to every volume the app shows: the workout, the summary, history, Stats, the
  report and the Coach. Off by default, and records ignore warm-ups either way.
- **Discard workout is harder to hit by accident.** It lived at the bottom of the workout's ⋯ menu
  as a red trash, exactly where an exercise's ⋯ keeps Remove exercise. Now it's only in the Finish
  sheet, next to Finish and save, still with its "are you sure" (#751).
- **Rest days in the rotation**, and the same routine more than once (A → B → C → B → D): Add
  offers a rest day and every routine, including the ones already in the loop (#536).
- A treadmill's incline can be set in the routine, not only mid-workout. The session opens at it
  unless last time had a grade of its own, and it travels in shared plans.
- Focus mode: the exercise's ⋯ menu has Add set and Add warm-up set, and Focus stays on the screen
  with lots of sets or a long exercise name (#655).
- In the Compact and List layouts the exercise chips at the top follow along: the one you tap lights
  up, and so does the one you scroll to (#323, thanks @Space-Hermes).
- Collapse completed exercises: a finished exercise folds up and the ones after it move up with it,
  no more black gap, the last one in the list included (#642, thanks @dpatrongomez).
- Add exercise → By muscle has the Favourites chip too, for the muscle you picked (#669).

**Apple Watch and the Lock Screen**
- **Next exercise and Skip rest on the Lock Screen** (iPhone, Discord). The Live Activity and the
  Dynamic Island get a small button next to the big one: Skip rest while you rest, Next exercise
  the rest of the time, so a machine somebody grabbed no longer means unlocking the phone. Works
  with openGym asleep. The big button now says Log set, because "Done" sounded a lot like "I'm
  going home".
- **RPE and RIR on the watch.** If you rate your sets, the set page has a little effort disc next
  to Done. Tap it, turn the crown, and it goes in with the weight and reps. Leave it alone and
  nothing is logged.
- **A 3-2-1 before a watch workout** (#789, thanks @cubetes) while the heart-rate sensor warms up,
  so set 1 has a heart rate too. Tap to skip the wait.
- **Forgot to hit Finish?** (#790, thanks @cubetes). After 20 minutes without a set the watch taps
  you and asks "All done?". No answer by 45 minutes and the workout ends on its own, at your last
  set, so Apple Health doesn't count your drive home as a workout.
- **Discard, properly** (#776, #783, thanks @cubetes). Finish workout? on the wrist offers Discard
  workout, and discarding on the phone while the watch follows no longer saves it to Apple Health
  anyway. Gone on both, nothing in Apple Health.
- **No more ghost sets in supersets** (#791, thanks @cubetes). When the watch flips to the partner
  exercise by itself, taps are ignored for a second, so a slow double tap on Done no longer logs a
  set you never did.
- **Lock the watch mid-workout** (Water Lock, like Apple's Workout), so a sleeve or a bent wrist
  can't press the crown out of your workout. Turn the crown to unlock.
- **Bigger numbers and a calmer crown.** Weight and reps are larger, Done is easier to spot, the
  page dims properly with the wrist down, and the weigh-in crown turns whole kilos (or pounds):
  tap the digit after the point for the tenth.
- **The watch keeps up.** It could miss the phone right after launch, a fresh install could wait
  for your next change before it got your routines, and one odd routine could hide all of them.
  All fixed. Until the phone has sent anything the watch says "Not synced yet" and what to do, and
  Settings → Apple Watch on the phone tells you when it last heard from the watch.
- A set ticked on the phone while the watch runs the session gets its heart rate from the watch too.
- Exercise names on the Lock Screen, in the Dynamic Island, on the watch and in the widgets are
  title-cased like in the app, instead of whispering "barbell bench press".
- After a long run of Lock Screen taps with the app asleep, the Live Activity said "All sets done"
  with sets still to go. It now says "Open openGym for the next set".
- One "Rest's over" on iOS: the end of a rest could leave two identical banners stacked (#728,
  thanks @2baek2).

**Apple Health and Health Connect**
- **Your watch's heart rate and other apps' weigh-ins come in** (#544, #127). Two new switches next
  to Write to Apple Health / Health Connect: Heart rate from your watch fills in the heart rate of
  every set from workouts of the last day, whatever watch recorded it, and Weigh-ins from other
  apps brings in your scale's weigh-ins from the last 30 days. Both off until you turn them on,
  read only while openGym is open, and they never overwrite a heart rate the Apple Watch already
  logged or a weigh-in you typed.
- **A year of weigh-ins from Health Connect** (Android, idea from #801, thanks @antoni-heredia).
  Turning on Weigh-ins from other apps also asks for Health Connect's history permission where
  your phone has it, so the last year comes in. Say no and it reads the 30 days as before.
- **A run is a run** (#799, thanks @svillar). A workout that was only running used to land as
  strength training. Now runs, walks, rows, rides, jump rope, HIIT, yoga and stretching each get
  their own type, on the iPhone, the Apple Watch and in Health Connect. Lift anything at all and
  it's strength training, as before.
- **Imported weigh-ins stay put.** Weigh-ins you import (an Apple Health export, a Google Health or
  Health Connect CSV, Strong, Hevy) are no longer written back to Apple Health or Health Connect,
  where they landed a second time. Only weigh-ins you enter in openGym go out.

**Your body and your stats**
- **Lifts against your body weight** (#729, thanks @radu781). Exercise progress in Stats and an
  exercise's History have a Bodyweight view: your estimated 1RM or heaviest set as a % of what you
  weighed then, so the line only climbs when you got stronger for your size. Pull-ups and dips count
  you plus the belt, assisted machines you minus the help.
- **Your weekly rate, with a corridor** (#759). Under the body-weight chart on Home and in Stats:
  the trend through the last three weeks of weigh-ins, in kg or lb and in % of body weight a week,
  so one salty dinner can't fool it. Tap it to set what you aim for and the card tells you whether
  you're on pace, too fast or too slow.
- **Fatigue, in numbers.** Tap a muscle on Stats → Fatigue for its fatigue in percent on a little
  Ready / Recovering / Fatigued bar, plus when it drops back to Recovering and to Ready if you
  leave it alone (thanks @sg41).
- **Custom measurements get their own unit** (#699, #718, thanks @zykll18): %, kg or lb, cm or in,
  or none at all for a visceral fat score. The body CSV export names each field's unit, and
  importing that file brings the measurements back too, not just the weigh-ins.
- **Lifted in total.** A new Stats tile with everything you've ever lifted, imports included.
  Spoiler: it's a lot.
- **Deleted a weigh-in by mistake? Undo**, on the log sheet and in All weigh-ins (#756).
- **Muscle balance**: tap a muscle you haven't trained right on the map and its row offers the
  exercises for it (#553). Stats' Week rows lose a stray line over each done/planned figure.
- Chart dates say each day once over a short span, and months get their year once a chart covers
  more than twelve of them (thanks @lodepav). A weight change too small to show reads 0, not "-0".

**The Coach**
- **It answers questions.** "How many sets of dips is that?" in the chat gets an answer in words
  instead of a whole revised plan (#660, thanks @TheBlackSide243).
- **It remembers both devices** (#779, thanks @Klein225). With the Coach open on two devices the
  one that synced last could wipe the other's chat, log and Undo. Now they merge message by
  message, and a plan applied on your phone no longer gets "nothing I would change" on your laptop.
- **A Coach plan goes into your rotation** (#778, thanks @Klein225) instead of the weekly schedule
  a rotation ignores. The rotation starts over with the Coach's routines, and Undo puts yours back.
- **Automatic reviews on a phone with its own key finally happen**, while the app is open: right
  after the workout that completes the count, or the first time you open it after your weekly
  slot. And a phone connected to your server now hears about a suggestion the server's review left.
- **One tap away for admins** (#683, thanks TheBlackSide243): an AI Coach row in Settings opens
  the admin dashboard straight at the Coach card.
- Gemini works with a fresh AI Studio key again: the default is Gemini 3.8 Flash, and a model your
  key can't use any more is swapped once for one it lists. If nothing fits, the error names the
  model (#758).
- OpenRouter and other hosts that insist on strict JSON schemas stop failing with
  "additionalProperties must be explicitly set to false" (#701, thanks @choksi2212; #577, thanks
  @funkypenguin).
- A phone with your own key gets Advanced: the daily runs (0 for no limit, handy with a model on
  your own network), the output-token ceiling a reasoning model needs raised, and the message
  length (#527, thanks @xueyang-dev).
- Cardio the Coach prescribes on a non-cardio exercise (kettlebell swings for 15 minutes) stays 15
  minutes (#640), and a review that adds a routine with an empty slot gets a second try instead of
  failing (thanks @rudycelekli for both).
- The questionnaire's weekdays follow the number of training days, and days you picked yourself
  stay put (#620, thanks @Jul11us).

**Exercises and equipment**
- **Call an exercise what you call it** (#624, thanks Space-Hermes). "Add another name" gives it
  other names, like OHP for the overhead press, and the search finds it by those too. They sync and
  travel with your own exercises in shared plans.
- **"I own no dumbbells"** (Discord). Settings → Equipment → Dumbbells has a switch for it, since
  an empty list only ever meant "any weight". On, dumbbell lifts leave the library, the picker and
  the Coach's plans, even if the Coach was once told you have some. Your list waits for the day
  you buy a pair.
- Equipment profiles know more: an inverted row needs a bar (unless it's the under-the-table kind),
  a dumbbell fly or a pullover needs a bench, and the massage ball is no longer a foam roller.
  Profiles you already had keep showing what they did.
- Your lats show up as "Lats & upper back" in Stats, on the body map and in the muscle picker (#607,
  thanks @Parth-Vasave). The kettlebell suitcase deadlift and the plate deadlift lunge press remember
  your lower back (#693, #700, thanks @JeromeTDev and @choksi2212), and the knee-to-chest push-up
  moved from cardio to chest.
- German step-by-step instructions for 1,213 more exercises, so everything from before v1.4 explains
  itself in German (#645, thanks @junkerderprovinz), and the lever leg curls say Beinbeugen, not
  Beinstrecken (#631, thanks @AkashBhat14 and @choksi2212).

**Getting around**
- **Back means back.** A page's own back button returns you where you were scrolled, like the edge
  swipe, Body measurements goes back to Stats, and the titles all sit the same distance from their
  back buttons (#704, #763, #764, thanks @kurktchiev and @lajawi).
- **Android back stops touring your tabs.** On a tab, Back goes straight to "press again to exit"
  (#705, thanks @chang0022).
- **Settings slides like Settings**: in from the right, back from the left. The tabs keep their fade.
- **iPhone first start**: the permission screens have one Continue that leads straight to the
  iPhone's own question, so the yes or no is yours to give there, once.
- **Faster on long histories.** Home and Stats do far less work per open (Stats about a third less
  on 800 workouts), the main script is a quarter smaller, the installed web app stops asking the
  server about every file on each launch, and other languages load their words in one go.
- **Increase Contrast and Reduce Transparency are honoured** (#707, #708, thanks @olestrr): firmer
  colours and hairlines (every button label at 4.5:1 or better), and solid bars instead of frosted.
- **"Where's my code?"** (#551, thanks @Maximrabd). Signing a computer in with a code from your
  phone needs the phone connected to your server. A phone app that keeps everything to itself now
  says so under Settings → Account and on the sign-in screen.
- **Support openGym.** Settings → About & updates has the coffee jar: Buy Me a Coffee, Ko-fi and
  GitHub Sponsors, and on the iPhone a straight line to writing an App Store review. No pop-ups
  asking for anything, promise.
- The install tip in About on a Windows or Linux browser points at Chrome's install icon, not at an
  iPhone's Share menu you don't have. Admin → AI Coach: the Remove button for the stored key is red,
  like every other button that deletes something for good.

**Languages**
- **Hej, Sverige!** openGym speaks Swedish, from Settings → Units & language or straight from a
  Swedish phone (#721, thanks @Grizzly163). Exercise names and instructions stay English for now.
- **Spanish that sounds like Spain** (#786, thanks @cubetes): over 60 strings reworded, Objetivo
  instead of Meta, Entrenador instead of Coach, and holds that no longer say "sostén".
- Arabic exercise names keep their English brackets the right way round when they wrap (#780,
  thanks @kurktchiev).
- The plate hint says plates, not reps, in Chinese and Korean (#689, #698, thanks @xueyang-dev),
  and the Korean exercise names got a native speaker's review (#500, thanks @ianlyoo).

**Import and the MCP server**
- **Log a workout by telling your AI about it** (#739, thanks @matthewjablack). The MCP server gets
  `log_workout`: "curls, 12 kg, 12/12/10" lands in your history on every device, saved through your
  own server like a paired phone. It asks back when a name could mean two exercises, never logs the
  same thing twice, and takes 20 workouts an hour at most.
- MCP: `sets_planned` counts per-side sets like `sets_done` (102/102, not 102/54; #691, thanks
  @davidjorgensen), and a profile whose data was deleted stops showing, also where the system can't
  watch files (thanks @rudycelekli).
- Hevy import: 55 built-in exercises (Seated Leg Curl, Plank, Air Bike, Triceps Dip and friends)
  land on the right openGym exercise, 12 more titles find theirs (from Lu Raises to the Bayesian
  curl), and Side Plank, Squat (Machine) and the cable rear delt fly stay themselves with your Hevy
  API key too. The summary counts an exercise once (thanks @lodepav, and #784, #785, #793, thanks
  @cubetes and @theatosam).
- Imports keep converted weights to the hundredth (45 lb comes in as 20.41 kg and reads back as 45),
  Hevy notes keep their line breaks (thanks @lodepav), and Strong's measurements export comes in as
  body weight (#591, thanks @ConalMullan).

**Android**
- **The update actually installs.** Switch apps while the new APK comes down and Android quietly
  refused to open the installer. Now the installer waits until you're back in openGym, a second tap
  after a hiccup reuses the APK it already has instead of fetching 300 MB twice, and the leftover is
  cleaned up once you're on the new version. (The fix lives in the updater itself, so it helps from
  the update after 1.4.3 on: for this one, keep openGym open while it downloads.)
- **Which APK is this?** Settings → About tells you whether you have Standard (180 px), Plus (240
  px) or HD (360 px), no guessing from the file size.

**From the community** (thanks!)
- A superset in List and Compact scrolls to its next member, one-sided exercises included (#574,
  @sgoendoer).
- The workout summary uses the width of the phone and has a close button at the top (#597,
  @dpatrongomez).
- Pairing the app with a server under a sub-path such as `/gym` keeps the sub-path (#601,
  @phaninderg).
- One builder for an exercise added to or swapped into a running session (#608, @bbolinger).
- Tailscale Serve as an HTTPS option in the self-hosting docs (#615, @tanishvbuk).
- German exercise names and steps (#619, #623, @junkerderprovinz).
- Tests that pass east of UTC+6 (#732, @NaufalDzz).

**Self-hosting**
- **Wrong address, clear answer.** When your api service's ORIGIN isn't the address in your browser,
  the app says which address the server expects and what to change, instead of a bare "cross-origin
  request refused". The server log names the exact `ORIGIN=` and `RP_ID=` to set (thanks tcmac, who
  lost a morning to this one).
- **Set your own `CONTENT_SECURITY_POLICY`?** The inline start script changed (it now shows an error
  instead of an endless splash), so its hash did too. If you copied the old hash, take the new one
  from `web/Dockerfile`; with the old one the app still runs, but loses that message and the
  first-paint right-to-left layout.
- New docs for what Discord asked: from zero to a working AI Coach (it starts with making yourself
  admin), nginx under `/gym` in both flavours with the three mistakes that break it, passkeys without
  a fingerprint reader or on plain http, the iPhone web app, and moving your phone's data onto your
  own server. A NAS section (Synology, QNAP, Unraid, TrueNAS, with a two-service compose to paste),
  password sign-in (`PASSWORD_LOGIN`) and guest mode (`ALLOW_GUEST`) explained, including why a stack
  without its api quietly turns you into a guest, and a Mac at home with Colima and Tailscale Serve
  (#787, thanks @cubetes).

**Security.** Follow-ups to v1.4.2's audit. Self-hosters: please update.
- **Pairing the phone app asks you to confirm it's you** (passkey, or your password where that
  counts), like adding another device does. A copied browser session can no longer mint a phone
  sign-in that renews itself.
- On iPhone the paired server's sign-in is no longer part of iCloud or computer backups. A restored
  iPhone pairs again.
- The Android updater (direct APK only) installs nothing without its checksum and only its own
  download, and the backup folder is only written to while the app still has your permission.
- Self-hosted images run on this month's patched Node (22.23.4) and nginx (1.30.6), and the server
  and the MCP bridge pick up a fixed `ip-address`. Thanks to MohamedAfrash and lodepav (#766, #769).

## v1.4.2 (2026-10-23)

openGym comes to the App Store, with an Apple Watch app in tow. Plus everything you asked for
since v1.4.1, five reported security holes closed and a fresh look at the animations.

**openGym on the iPhone.** The App Store app is the same openGym: use it on the phone alone, or
connect it to your own server. Your data stays where it is (no account with us, nothing collected).
Get it on the App Store: https://apps.apple.com/app/id6822275400

- **Apple Watch.** Start a workout on the wrist, or on the phone and the watch app opens with it,
  then tick off sets with a big Done button and the Digital Crown for reps and weight. Rest is a
  full-screen countdown with +15 s and Skip, holds count down, sides say Left or Right, supersets
  go in turns. Heart rate per set, a summary at the end, a Smart Stack widget and complications
  for your watch face. It speaks the app's language, asks for a weigh-in at the start if you like,
  makes weights quick to change, and you pick what the set screen shows. No phone in reach? Your
  ticks wait on the watch and catch up later.
- **Widgets and a Live Activity.** Today's workout on the Home Screen and the Lock Screen, your
  streak too. A running workout sits on the Lock Screen and in the Dynamic Island, with a Done
  button that logs the set and starts the rest without opening the app.
- **Apple Health.** Finished workouts and weigh-ins go to Apple Health, the same switch Android
  has for Health Connect, offered once at the start. Delete a workout in openGym (on any of your
  devices) and it leaves Apple Health too.
- **Sharper animations, your choice.** Settings → Workout → Animation quality: Still only, built in
  (180 px), or 240, 360, 480, 720 and 1080 px, downloaded from the App Store when you pick them.
  Auto takes 360 on a phone and 720 on an iPad, over Wi-Fi. Female and male figures download
  separately, so you only get the one you use.
- **No more boxes.** The animations in the app showed faint rectangles around the moving parts.
  They are re-made from the original files, frame by frame, and look like the originals now. The
  APKs get the same fix (180, 240 or 360 px built in, see Android below).
- **Swipe from the left edge to go back**, with the page you came from sliding in underneath.
- **Notifications are asked for at the start**, not in the middle of your first rest.
- The Vibrate switch works on the iPhone, and a server or Coach on your home network works over
  plain http, like on Android (#428).
- **A logo instead of a black screen** while the app starts, loading its plates.

**Android.** The app now targets Android 16 and needs Android 7.0 or newer (6.0 is out). The APK
you know stays and updates itself, now in three sizes: **Standard** (`openGym-1.4.2.apk`,
animations built in at 180 px, the small one), **Plus** (`openGym-Plus-1.4.2.apk`, 240 px) and
**HD** (`openGym-HD-1.4.2.apk`, 360 px, sharp and hungry). Each one updates to its own kind, so
nobody gets a surprise download twice the size. Phones on v1.4.1 update to Standard; want Plus or
HD? Install it on top, your data stays (same goes for going back). A Google Play version is ready for the store too: it updates through Play and gets
the sharper animations as Play downloads, like the iPhone, and an APK phone can move to it later
without losing anything.

**Your account, your call.**
- **Delete your account** from Settings → Account. It offers your backup first, asks you to type
  your name, and then a passkey or password (on the phone: Face ID, Touch ID or the passcode).
  The server's last admin hears straight away why they can't, instead of after all that.
- **The Coach asks before anything leaves.** The first time the Coach would send your training to
  an AI service, it says which one and what goes there. You can take it back in the Coach menu.
  A model on your home network doesn't ask; it's yours.
- **Sign in on a computer from the phone app** (#551): Settings → Account → Add another device
  makes the same one-time code a browser does.

**Reminders that know you trained.** Logged a workout on another device? Before the missed-day
nudge goes out, the phone checks with your server and keeps quiet. (On the iPhone, iOS decides
when the app may check in the background; opening the app always catches up.)

**Your data, safer**
- A running workout is saved the moment it changes and again when the app goes to the background,
  so a crash or a dead battery costs you nothing.
- Taps from the watch or the Lock Screen wait until your saved data is loaded, and offline changes
  count as sent only once they're safely on disk. Saving swaps the file in one go, never half.
- Importing a backup without an account now offers "Merge them in" instead of wiping what's there.

**In the workout**
- **Backups for an exercise** (Discord): in the routine editor, up to five exercises to do instead
  when the machine is taken. A swap lists them first.
- **Rest between warm-ups** (Discord): Settings → Workout sets it for every exercise (no timer,
  or a time of its own). One exercise can still do its own thing, and get a rest between sides.
- **Your bars** (Discord): Settings → Equipment sets your bar weight once per bar type, say the
  15 kg women's Olympic bar, and every exercise on it loads plates from that. The plate editor
  gets quick picks (20/15/10/7.5 kg, 45/35/25/15 lb).
- **Skip finished exercises** in Cards and Focus, a new switch next to Collapse completed (#523).
- **Timed exercises move on by themselves**: when the last rest after a plank runs out, the next
  exercise comes up (#532).
- **Per-side sets can be warm-ups** and back again (#575).
- **Bodyweight exercises** stop asking for a weight step (#583).
- **Change plates** of 2, 1.5 and 1 kg, and 1 and 0.5 lb, for gyms that stock them (#510).

**Small things**
- **Progress photos for any day**, several at once, each on the day it was taken (#557), and a
  photo can be removed from the gallery, with Undo (#558).
- **Muscle balance**: tap an untrained muscle to see its exercises (#553), and the Week view lines
  up. The status bar no longer covers the page on more Android phones (#573).
- The Coach's questionnaire has a clearer days screen and the same time wheels for session length.
- The Coach's message box grows with your text and opens into a tall editor for long ones. A
  reload on the intake no longer sends you home, and dates follow your day, not UTC's.
- The Undo after a delete has an × to send it away, on the far side from Undo.
- Day notes (sick, travelling...) show icon and word on one line.
- The swipe hint no longer swallows a quick tap on the first set (found by the new iPhone tests).
- The pairing code field no longer hides behind the keyboard on iPhone.

**From the community** (thanks!)
- Body weight for an earlier day, like measurements (#570, @smist37).
- Warm-ups on assisted machines ramp down from more help (#581, @lntvan166).
- Effort stats average the whole training, and your logged RIR tunes the anchor (#539, @sg41).
- 15 rowing exercises stop counting as chest and triceps (#503, @sg41).
- German exercise texts (#578, @ThatsMeGIT).
- A shared plan keeps a superset's name and rest (#564, @pawell67).
- Push reminders show the routine's emoji (#548, @mzspicoli).
- The swap icon shows on picker rows (#579, @Totopo27).
- `.env.example`: CF_CONNECTING_IP quoted so Compose keeps it (#565, @APN-Carmine).
- Skip finished exercises, the change plates and the untrained-muscle shortcut were first sent as
  pull requests by @anshuman83-40 (#526, #530) and @tfdmendes (#543). The CLA wasn't signed yet,
  so we built our own take for this release, but the ideas are theirs. Thank you!

**Security.** Five private reports, all fixed, plus our own audit. Thanks to Boris Kurktchiev
for the reports, each with a patch and a test. Self-hosters: please update.

- **A crafted link could send your sign-in to another server** (GHSA-375x-wfvj-jf7q). A link to
  your own instance with an odd path made the app talk to a host named in that path. It can't
  leave your instance any more.
- **Another site could sign you into its account** (GHSA-48ff-v63h-99xr). The passkey sign-in
  routes now check where a request comes from like every other route, and the API only takes JSON.
- **Push notifications could be taken over** by someone who knew your device's push address
  (GHSA-568g-hg5j-h53q). The address now only moves to another account with its own keys.
- **The Coach's sandbox check was skipped** on the admin's test button, the status card and jobs
  queued before a provider switch (GHSA-w724-p4hx-jfv9).
- **One profile could slow the server down for everyone** with a huge queue (GHSA-69j8-85pp-mf8j),
  or with many accounts and large saved states. The reminder check now reads a state only when a
  reminder could actually go out.
- Rest timers and test pushes are limited per account, disabled accounts get no reminders and no
  Coach reviews, and signing up with someone's e-mail as the name counts against your address
  like the e-mail field does.
- A browser's sign-in cookie can no longer be turned into a phone token that renews forever.
- Deleting your account from a paired phone only skips the passkey for a real phone sign-in, not
  for a browser session sent along as one.
- Push addresses that hide a private IPv4 address inside an IPv6 one are refused like the plain
  ones.
- The Coach forgets a stored API key when its server address moves to another host. Enter it again.
- Request paths the server would have to tidy up (`..`, backslashes) are refused, nginx stops
  naming its version, and Android backups no longer include the paired server's sign-in.
- **One owner, many admins.** Any admin could delete every other admin and then clear the activity
  log. Now one admin is the owner: only they make or remove admins, delete an admin, clear the log
  or hand the role on (Admin, tap a user). Existing instances: the oldest admin is the owner.
- **The web container sends a real Content-Security-Policy.** Scripts only run from your own
  instance, so an injected one does nothing. If your proxy adds analytics, see
  `CONTENT_SECURITY_POLICY` in docs/SELF_HOSTING.md.

## v1.4.1 (2026-10-10)

Bug fixes for v1.4.0, mostly the things you told us about on Discord and GitHub.

- **Smooth animations in the app.** They lagged and stuttered on real phones (the phone's video
  player stalled at every loop). The app now shows them as animated images, the way the old GIFs
  worked, with the original timing. The web and self-hosted servers keep their clips.
- **The update check finds new versions again.** It asked the GitLab mirror, which never got
  v1.4.0. It asks GitHub now, and the 300 MB download goes straight to storage instead of into
  memory, checked against its checksum before the installer opens.
- **The rest bell rings over music.** With the app open, the end tone now plays like the
  screen-off alarm does: your music turns down for a moment instead of drowning it.
- **The Coach has its own button** on the Plan page, no more hunting in the share menu.
- **Search**: the exercises you have done come right after your favourites, and "leg press"
  finds the plain 45° leg press first.
- **Add exercise** gets the Type row the library has (#521).
- **Exercise progress** gets 1M / 3M / 1Y / All, like the body weight chart (#511).
- **Imports**: two workouts on the same day stay two (#505).
- **Coach**: an OpenAI-compatible server without /v1 in its address works, e.g. Open WebUI (#508).

## v1.4.0 (2026-10-09)

The biggest update openGym has had: a new exercise database with 5,632 exercises and new
animations, everything that was planned for v1.3.11 and v1.3.12, and the features you asked for
most. Forty-seven community pull requests from twenty contributors. Web bundle, APK and API image.

**Nothing you logged changes.** Every exercise that ever shipped keeps its id, name and muscles,
so workouts, routines, records and backups stay exactly as they are. A phone still on v1.3.x keeps
working with a v1.4.0 server, and shows the new exercises it doesn't know yet without losing them.

**The new exercise database**

- **5,632 exercises instead of 1,324**: bands and kettlebells, suspension trainers and landmines,
  machines of every kind, plus stretching, mobility, yoga and pilates. Each one with a short
  description, steps, body part, equipment and muscles, and its name in every app language
  (German names for the new exercises are machine-made and waiting for a review).
- **New animations**, licensed from Gym visual: sharp 360 px loops inside the app, 180 px on the
  web and on your own server, and a still for every exercise.
- **Male or female drawings**: about 940 exercises are drawn on both figures. Settings, Look,
  "Exercise drawings" picks which one you see. Only the picture changes, never your data.
- **A type filter** in the library: strength, calisthenics, olympic, stretching, mobility, yoga
  and more.
- **Search rebuilt** (#192): best matches first, typos forgiven ("sqat", "dumbel curl"), gym
  shorthand understood ("db", "rdl", "ohp"), plurals too ("pull ups"), and "Similar exercises"
  under the results, so a search almost never ends on nothing.
- **Swap suggests the same muscle first** (#473), same equipment at the top.
- **The catalogue lives in the repository**, one file per exercise, open to fixes and translations
  by pull request (`catalogue/README.md`). "Suggest a fix for this exercise" in the app opens an
  issue for that one exercise.

**Training**

- **Sets to failure**: mark any set as taken to failure from its set menu and it gets a little
  purple "F". It counts as RIR 0 in your effort stats and the fatigue map (unless you rated it
  yourself) and stays a normal work set for volume and records. "Last set to failure" in an
  exercise's settings plans the final set as an all-out one.
- **Triple progression** (#179): reps climb to the top of the range, then a set is added, up to
  the most sets you allow; when every set sits at the top, the weight goes up and you start over.
- **Back-off sets** (dennismstfc, #475): every set one step lighter than the one before.
- **Per dumbbell or both together** (#474): say what a dumbbell weight means, and volume and
  records count it right. Your old entries stay as you typed them.
- **Your dumbbell rack** (#376): list the dumbbells you own, and progression, deloads, warm-ups and
  the + and − buttons only land on those.
- **Treadmill incline**: an incline in % next to speed on walking, running and stair machines.
- **A fairer fatigue map** (sg41, #436): counted in hard sets with its own recovery time per
  muscle, so a split no longer looks fatigued forever.
- **Pyramid sets with a weight per set** (akram1089, #446, #445), **1RM from seven formulas** with
  your pick of one (giulioleuci, #195, #155), **per-set progress lines** (iamtechnoana, #450, #145).

**During a workout**

- **Exercise chips** (#323): a numbered dot per exercise at the top, filled as you go. Tap one to
  jump there.
- **Collapse completed exercises** (helgehelge123, #241; Discord): in the list view a finished
  exercise folds into one line the moment you tick its last set, and a tap opens it again. Turn it
  on for good in Settings, Workout.
- **Focus view** (giulioleuci, #222): one exercise at a time, nothing else on screen.
- **Pick your rest-end sound** (#306): chime, classic, bell, beep-beep, whistle or soft, with a
  preview, on Android with the screen off too.
- **Superset names and their own rest** after each round.

**After a workout and around it**

- **Last time and next time** on the finish screen (#324): up, same or down, and what's next.
- **Share a workout as an image** (anihothur, #455, #453).
- **Export to Garmin** (#447): any finished workout as a .fit file, sets included.
- **Body measurements** (robertgeica, #82): waist, arms, body fat and anything else, each with its
  own curve.
- **A note for a missed day** (#261): sick, travelling, injured or your own words. The missed-day
  reminder leaves that day alone.
- **Health Connect on Android** (DrDamnation, #371, #200): finished workouts and weigh-ins go to
  Health Connect.

**Equipment and languages**

- **Bench and pull-up bar** as equipment (pawell67, #464), starter plans fitted to your equipment
  (#469), **clubbell and macebell** (akram1089, #425).
- 🇧🇩 **Bengali** (mrjohndoel, #465), **Polish exercise names** and a full Polish review
  (pawell67, #467), French says tu and Russian says вы throughout (kurktchiev, #413, #414), plainer
  Turkish (iamtechnoana, #451).

**Coach**

- The Coach sticks to your equipment and never sneaks in a machine you don't have.
- A follow-up question in the chat no longer comes back as "something the app couldn't use" (#471).
- Extra headers and an adjustable output limit for OpenAI-compatible endpoints (janviernine, #386;
  danifuuu, #390), bases that carry their own version (iamtechnoana, #449, #437), consent and intake
  in your language (kurktchiev, #415).

**The app and your server**

- **Cloudflare Access** (EthanetXYZ, #439): pair with a server behind Zero Trust using a service
  token, which only ever goes to that one server.
- Plain `http://` servers at home can be paired (#428); the "not connected" line is gone on a phone
  kept local and can be closed by a guest (anshuman83-40, #462, #454).
- **The web image runs without root** (mvanhorn, #466). Kubernetes and Helm now use port 8080.
- **Self-hosting got simpler**: the exercise media ship inside the web image, nothing is downloaded
  on first start. An old `media` service or folder is no longer used and can go.
- **Helm chart** (aphisitworachorch, #418), **Nix flake and NixOS module** (gerrydoro, #452), push
  to private addresses with `ALLOWED_PRIVATE_IPS` (ViktorShapoval, #448).

**Fixes**

- In the Android app the exercise animations play by themselves (they sat on their first frame),
  and the rest-end tone plays with the screen off on phones that refused it before.
- Warm-ups: unilateral ones count (sgoendoer, #388), a barbell warm-up is never lighter than the
  bar (#409), editing one leaves the rest of the ramp alone (#442).
- Superset Move up/down stays inside the superset (#443), swipes land where they should (#457),
  zero added weight stays editable (ac1982, #461), Apple Health imports read each record's unit
  (ac1982, #432), plate targets stay loadable (ac1982, #433), big media exports stay importable
  (agammann, #430), the rest bar keeps its scale (aitordiaz, #423), a failed Sign out says what
  failed (#456), and a re-import from Strong or Hevy no longer splits one exercise into two.
- Many small fixes from kurktchiev (#401 to #410, #412).

**Licence**

The exercise stills and animations are © Aliaksandr Makatserchyk, Gym visual, licensed for use in
openGym only and not covered by the AGPL. Details in NOTICE.md.

## v1.3.10 (2026-10-07)

This one grew. The plan was a queue and a rotation; along the way the whole app got a calmer look,
swipe actions arrived, you can pick any accent colour you like, and sync was taken apart and put
back together so that no device can quietly lose your training again. Thirty-five community pull
requests from twelve contributors, fifteen issues closed, and a long night of testing behind it.
Web bundle, APK and API image.

**Please update the app on every device that syncs** (phone, browser tabs, the Android app). An
older phone keeps working, but only a fully updated set of devices gets all of the new safety
nets. Before you update, open each device once with internet so everything it owes the server has
arrived.

**A new design**

- **Settings on one screen**, with search at the top, your account on a card, and everything else
  on sub-pages: Workout, Reminders, Units & language, Data & backup and friends. Nothing was taken
  away, it just has a home now. Type "rest", "swipe" or "vibrate" and you are there.
- **Plan is two tabs, Schedule and Routines.** One switch between a fixed week and a rotation, a
  menu for export, print, import and starter plans, and the weekly muscle volume moved to Stats.
- **A workout screen that gets out of your way.** The tab bar steps aside while you train, a
  labelled Finish, grouped ⋯ menus, a small thumbnail of the exercise, and the rest timer docked
  as one row at the bottom. Tap its clock to set the time left.
- **A rest-time wheel**, iPhone style, for anything from 0:00 to 15:00, in Settings, in the new
  in-workout settings sheet and per exercise. Done without scrolling leaves your rest alone.
- **The in-workout settings sheet**: rest timer, sound, vibrate, flash, screen awake, layout and
  effort without leaving the session.
- **Finish opens a small sheet**: finish and save, or discard. And any set's menu can turn it into
  a warm-up set on the spot (or back).
- **One icon per idea.** The shuffle icon used to mean twelve different things. Not any more.
- New profiles start with smaller exercise animations and "weigh in before workouts" off. Your
  existing profile keeps whatever you had.

**Rotation and the session queue**

- **A rotation beside the fixed week** (#158, #69; kurktchiev's #167 and giulioleuci's kurktchiev/openGym#1).
  A, B, C, A, ...: the next session is the next one you haven't done, whatever the weekday, so a
  missed Tuesday no longer shoves the plan around. Build the loop in Plan, reorder it, start a new
  pass whenever you like. Switching back to a fixed week asks first and leaves your weekdays as
  they were.
- Home shows what is next, how much of the pass is done, and when the next one starts. A coach
  app that writes your week through the API is marked "Externally managed".
- **Planned vs completed weekly volume per muscle** (EmilZapata, #333, #327), now on Stats, with
  each queue or rotation session counted once.

**Swipe actions**

- **Swipe a set** left to delete it, with Undo, or right to copy it. In cards, list and compact,
  mirrored in Arabic. The last set stays put ("Keep at least one set, champ"). A timed per-side
  hold slides its left and right rows together.
- **Swipe in Plan**: a routine left to delete (with Undo), right to duplicate; an exercise out of
  the routine editor or a routine out of the loop, with Undo too.
- One switch for all of it, "Swipe actions" (Settings → Workout → Fine-tuning, or the in-workout
  settings sheet), on by default.

**Your own colour**

- **Any accent colour you like**, from the rainbow swatch after the presets. openGym checks it
  against light and dark and nudges it until text on it stays readable. It syncs like the presets.

**Safer sync, and no more lost data**

This is the part we are proudest of, and the part you will hopefully never notice. Most of these
could already happen in v1.3.9:

- **Every change carries its own stamp**, down to a single setting, plan day or routine field. Two
  devices editing the same routine now merge field by field instead of one copy winning whole.
- **A phone whose clock runs late** no longer loses its edits and deletions.
- **A deletion stays deleted**, even when another device changes something unrelated afterwards,
  and the order of your routines survives a conflict.
- **Two tabs in one browser** no longer overwrite each other or the running workout, and signing
  out or switching accounts with a second tab open leaves nothing behind.
- **Signing out during a workout** no longer deletes it, and signing in with a guest plan asks
  first. Anything that does not fit lands under Settings as kept changes, with "Save as a backup
  file", instead of disappearing.
- **A server that falls back** to an older copy (say, from a backup) is merged with, not trusted
  blindly. A full disk or a slow answer can no longer hand a device an old state.
- **Importing a backup keeps the workout you are in the middle of**, whether it replaces or merges.
- On the server: every write is flushed to disk before openGym says "saved", a copy of the last
  good `db.json` is kept as `db.json.bak`, and the server starts from that copy if the main file
  is damaged. We killed it eighty times mid-write; every confirmed save was on disk.

**Reminders and alerts**

- **The missed-workout nudge** (opt-in): one push on the evening of a planned day you skipped, in
  the tone you pick: Friendly, Guilt trip or Drill sergeant. It backs off after three missed days
  in a row and never bothers you on a rest day.
- **Vibrate on silent too** (noname-nan, #375), Android: the end of a rest or a hold buzzes like
  an alarm even when the phone is on silent. Off by default.
- The rest alarm on Android rings even when the notification permission dialog is still open, and
  a killed app brings its rest bar and countdown back.
- **"Rest over" rings only the device that rested** (kurktchiev, #348).
- **Classic beeps** (tomlongfield, #372): the quieter three-beep sound from before 1.3.9 is back as
  a choice.

**More in the workout and history**

- **Repeat today** (Space-Hermes, #58): open a past workout in History and start it again today.
- **Pyramid sets** (NtsCiccio, #367, #362): one rep target per set (12 · 8 · 6 · Max), a rest per
  set, and a "Max reps" chart in Stats.
- **Per side on timed holds** (horusglez, #322): left and right each run the full hold, with a
  10-second "switch sides" pause in between.
- **Progress photos** (horusglez, #361): every photo kept with a workout on one timeline, with a
  before/after slider.
- **Update routine from the session** (FranciscoFavela, #336): copy an exercise's warm-ups, rest and
  note back into its routine.
- **"Last time" in days, weeks or months** (xwr3, #363) instead of a date. Hover for the full one.
- **Pick your own backup folder** on Android (#161), for example a sync app's folder.

**Community pull requests**

Thank you, all of you. This release is half yours.

- **@kurktchiev**: the session queue (#167), × to clear search (#338), the Coach card in the admin (#341), the workout menu's screen-reader label (#343),
  check-in edits on a removed card (#344), the API under `BASE_PATH` (#346), rating a superset set
  scrolls to the partner (#347), "rest over" on one device (#348), imported sessions graded on all
  sets (#349), hardened importers (#350), Coach messages in your language (#351), Coach consent
  that names notes (#352), the muscle chip keeps the equipment filter (#353), the plate load kind
  is kept (#354), MCP tools that answer the question asked (#355) and explain a broken data folder
  (#356), plus tests and tidying (#337, #339, #340, #342).
- **@giulioleuci**: rotation mode, on top of the queue (kurktchiev/openGym#1).
- **@EmilZapata**: planned vs completed weekly volume (#333) and zero-credit muscle mappings (#359).
- **@horusglez**: per side on timed holds (#322) and progress photos (#361).
- **@NtsCiccio**: pyramid sets (#367).
- **@FranciscoFavela**: update routine from the session (#336).
- **@dima-po**: three-form plurals for Russian (#365), and a steadier media test (#366).
- **@nauish**: Traditional Chinese, a whole new language (#368).
- **@tomlongfield**: the classic timer sound (#372).
- **@alessandromoretti90**: a workout finished hours later ends at its last set (#317).
- **@olivierbbommel**: Safari no longer turns 62.5 into 6265.5 (#320), and Finish stops a running
  plank timer (#321).
- **@tfdmendes**: neatly aligned routine cards on desktop (#374).

**Bug fixes**

- Custom exercises can be edited and deleted again, including older ones and ones from a shared
  or Coach plan (Teo230, #358; svillar, #378).
- The up and down arrows move an exercise within a superset, and out of it at the edge (svillar,
  #377).
- Strong's current export, the one with semicolons, imports again (davidjorgensen, #394).
- Pairing the phone app says why it failed: a proxy or CORS rule in the way, a login page answering
  in openGym's place, or a server that can't be reached (#329).
- A cardio block or a long hold at the end no longer shortens the workout's duration.
- 8.5 in a reps field no longer becomes 85, a running plank survives a reload, and the rest timer
  stops when you sign out.
- Loading the same starter plan twice no longer doubles your routines; a custom exercise can share
  a name with a catalogue one; an equipment profile no longer hides imported custom exercises.
- Plates: a single stack counts each pair properly.
- Imports refuse impossible dates and numbers (year 9999, negative, 1e308 kg), a Hevy session over
  midnight keeps its length, a zip's photos upload straight away, and the summary says how many
  rows it skipped.
- Workouts dated later today are no longer in the future, durations and body weight have sane
  limits, and the weight axis never says "-0".
- Passkey, pairing and import errors speak your language instead of developer English.
- Polish and Ukrainian plurals are right everywhere (#365), "Drop {0}" means a drop set in every
  language, and long labels no longer get cut off in Russian, Portuguese, Hungarian or German.
- Android: status bar icons readable in the light theme, Back works after "All settings" and from
  the Start menu, and no tab bar on the very first screen.
- Without an account, nobody can flood the admin log with junk sign-ins or fill the server with
  pairing codes.

**For self-hosters**

- **`FIRST_USER_ADMIN=1`** (seals187, #328), opt-in: the first profile on an empty instance becomes
  its admin. Off by default; if you turn it on, register yourself before you share the address.
- **`BASE_PATH`** (#346): serve openGym under a sub-path such as `/gym`. The web container checks
  the value at start-up.
- **Phone app and CORS** (#329): a new section in [SELF_HOSTING.md](docs/SELF_HOSTING.md) on proxies
  that answer or change the CORS preflight (Traefik `headers` middleware, a second
  `Access-Control-Allow-Origin`, SSO in front of `/api/`), with a one-line `curl` check. openGym
  handles CORS itself, so leave it alone on the openGym route.
- **Show connection status** (seals187, #330; xwr3, #369): Settings → Look & Home can hide the
  sync line at the top. A dot on Home still warns when sync is stuck.
- **Durable writes**: every file the API keeps is flushed before it is renamed into place, and
  `./data/db.json.bak` holds a copy of the last good `db.json`. Back up `./data` as before.
- If you build your own API image from a copy of the Dockerfile: it now also needs `queue.js`,
  `nudge.js`, `nudge-copy.js`, `durable.js` and `sync-stamps.js`.
- `PASSWORD_LOGIN` is unchanged and still off by default.
- `build-api-docs --check` runs in CI (#342).

**Known limit while old phones are around**

The server stamps what a v1.3.9 phone sends, so most things just work. Until every device is
updated, though, an old phone can't always say what it has seen: if it sets something back to
exactly what it was before, after another device changed it, the other device's change loses.
Workouts that v1.3.9 deleted offline and never uploaded may come back once; delete them again and
they stay gone. Anything the update had to set aside is under Settings as "This device, before the
update". Once everything is on 1.3.10, none of this applies.

**Languages**

- 🇹🇼 **Traditional Chinese** (nauish, #368): eighteen languages now. Browsers set to zh-Hant,
  zh-HK or zh-MO open in it.
- Every string reworded to sound more human, with fewer long dashes and a bit more fun.

## v1.3.9 (2026-09-28)

The milestone was "edit your history", and it is in: fix a saved workout after the fact, move it to
another day, change how long it took, attach photos and videos to it. Around it, the two reports
from Discord that mattered most — a paired phone that quietly stopped syncing and lost a week, and
a routine planned at 2 × 10 that opened at 2 × 15 — are fixed at the root. Password sign-in for
instances that want it, more than one passkey per profile, your own picture on your own exercises,
Structural Balance, plate loading per set, the rest countdown in an Android notification, Ukrainian
and Arabic. Thirty-nine community pull requests from eighteen contributors, plus five more taken
in part. Web bundle, APK and API image.

**The two reports from Discord**

- **A paired phone can no longer lose your workouts without telling you** (andi242). After the
  server refused a phone's sign-in once — "Sign out everywhere" does that, so does an expired
  token — the next start of the app unpaired it silently but kept you on screen, every sync after
  that went nowhere and was counted as done, and Disconnect then wiped the phone. Every paired
  phone since v1.2.10 could get there. Now:
  - The app says when it is not connected, always: a line at the top for offline, a server that
    cannot be reached, a server that refuses this phone, an answer that is not the server's, and
    phone-only or guest use.
  - A refused phone keeps its pairing and its data and offers **Pair again**. Phones already stuck
    in that state from an earlier version are healed when they start, and their unsynced workouts
    reach the server once they are paired again.
  - **Settings → Server & sync** shows the host, the account, the status, the last sync, what is
    still waiting, and a **Sync now** button.
  - Disconnect and Sign out ask first when something has not reached the server yet — try again,
    export it, or go ahead anyway. Going ahead keeps a copy on the device, and it is merged back
    the next time you connect to the same account.
  - Pairing again or signing in to the same account merges, instead of replacing the phone's copy
    with the server's. A phone in use renews its sign-in on its own.
  - Signing in or pairing waits for your answer to "add this device's workouts?" before it touches
    anything, and a kg ↔ lb conversion, a reset or a backup import now reaches every device.
  - Tip if you were hit by this: the phone's daily backup files (`Documents/openGym/`, or
    `Documents/opengym-backup-….json` from before this version) may still hold the lost days —
    Settings → Import.
- **The plan owns the reps** (seals187, Supportlik, #275, #216). A session copied its reps from
  the last time you did that exercise in *any* routine, so a 2 × 10 day opened at the 2 × 15 you
  had done somewhere else. Now a planned session starts from the plan (Settings → "Planned sessions
  start from": your plan, or your last session), progression runs per routine slot and falls back
  to the exercise's history only when the slot has none, an edited plan restarts progression with
  its new weight, and the card says "Plan: 2 × 10" (or "2 × 10–15" for a range).
- **Double progression waits for the top of the range** (Diego-Sanchez2000, #278, bluzername's
  #297) before it adds weight.
- **A stale second tab can no longer overwrite the server** (danielkleinert, #283). Each tab
  tracks the revision it last saw, and a conflict keeps the latest edit of every routine and
  workout instead of whole copies.
- **The iPhone home-screen app opens offline again** (tpodolak, #274, bluzername's #298) — and a
  slow connection no longer cuts a download off halfway.

**Editing your history**

- **Edit a saved workout** (Space-Hermes, #203, #143, #229) — weights, reps, sets and exercises,
  in the same screen you logged it on; progression and records re-read the corrected session. A
  workout emptied in the editor offers to delete it instead of saving nothing.
- **Date, start time and duration** (Parth-Vasave, #263, expressiveminute, #218), without
  touching what you lifted.
- **Photos and videos on a workout** — attach them on the finish screen or in the workout's
  detail. They live on your server and the device, never in the synced data.
- **Log a missed day** (svillar, #284) — mark a planned routine from a past day as done; its
  rows only look at the history from before that day.
- Drop sets and supersets show in History, an exercise's history opens from a past workout, a
  workout copies as text, a finished session saves as a routine of its own (Space-Hermes, #211),
  and every weigh-in has a history with weekly averages.
- **"Don't count for progression"** for one exercise or a whole workout (the ⋯ and ⋮ menus) —
  an injury day stays out of the next session's numbers.

**Accounts and sign-in**

- **Password sign-in, if you want it** (#118). Off by default; an instance switches it on with
  `PASSWORD_LOGIN=1`, and each profile opts in by setting a password in Settings. Sign in with the
  profile's name or an e-mail address you add (no mail is ever sent). Passwords are stored with
  scrypt, repeated wrong guesses pause sign-in for that name, and an admin can hand out a one-time
  reset code. Removing a passkey or the password asks for proof first.
- **More than one passkey, and a new device by code** (AlexanderVott, #95). Settings lists a
  profile's passkeys to add, rename or remove, and **Add another device** shows a one-time code and
  QR; the code creates a passkey on the new device, never a session by itself.

**During a workout**

- **Pause the rest timer** — paused time does not count, and the alert moves with it.
- **The rest countdown in an Android notification** (vitox013, #296, #122), with Pause, ±15 s and
  Skip, on time with the screen off. A louder chime, and a Vibrate switch of its own.
- **Plate loading per set** (kurktchiev, #194) — each row shows the plates for its weight, from
  the plates you own; "No bar" Smith machines count from zero, and drop sets land on a weight you
  can actually load.
- ⌨️ **Keyboard shortcuts** (#133) — Space or Enter ticks the next set, the arrow keys switch
  exercise, for a keyboard or a Bluetooth button.
- Rest timers stay on **Ready** when they run out, and a timed hold may run into overtime
  (Space-Hermes, #204). The rest timer and a hold can no longer run at once (kurktchiev, #251).
- The line under each exercise can show your **best set** instead of last time (Flxp49, #173); the
  next workout card peeks in while you swipe (Space-Hermes, #202, sgoendoer, #113); "Set current"
  goes straight to card view (bluzername, #262, xwr3, #260); typing an exact RIR/RPE no longer
  ticks the set on the first keystroke (kurktchiev, #288).

**Plan, library and stats**

- **Structural Balance** (Josevi, !140) — Stats compares your lifts with each other against the
  Poliquin, Thibaudeau and ATG ratios and names the weakest one.
- **Your own picture on your own exercises** (#126, #170; based on horusglez's #295 and
  Vaibhav159's #246) — one photo, GIF or short video (up to 40 MB and 60 s) and one link per custom
  exercise. The file is stripped of its location data, kept on your server and on the device, never
  in the synced data, and works offline once seen; a YouTube link makes no request until you tap
  it. Shared plans carry the link, never the file.
- **Replace an exercise in the routine editor** (codedmind, #110) and keep its sets, reps, weight
  and rule; **print a single routine or save it as PDF** (Teo230, #282); swipe left to delete a
  routine in Plan (Agripa22, #286); a drag handle on computers (seals187, #277, sgoendoer, #114).
- A compact "+" on a day that already has a routine (seals187, #276), a live result count in
  exercise search (GitLab !31), "benchpress" finds "bench press", cardio speed in mph for imperial
  users, the activity heatmap by time or by volume (Space-Hermes, #205), repeated exercises add up
  the same way in History and Stats (Space-Hermes, #212), a changed load cascades down the sets
  without overwriting the ones you set by hand (Space-Hermes, #209), and the Home body-weight card
  can be hidden (sacgsxr, #279).

**Languages**

- 🇺🇦 **Ukrainian** (illinoiseeee, #285) and 🇸🇦 **Arabic, laid out right to left** (smsmy, GitLab
  !36) — seventeen languages in all.
- **Exercise names in seven languages**: German (mkoester, #290), Spanish (AlexRomero12, #245),
  Russian (dima-po, #266), Italian and French (giulioleuci, #254), next to Brazilian Portuguese and
  Hungarian — each with a switch to show the English name beside it, or only the English name.
- **DEFAULT_LANG** (edgardjnr, #303) — an instance can pick the language of its sign-in screen and
  of profiles that never chose one; otherwise a new visitor starts in their browser's language.
- Russian demo strings (dima-po, #265), untranslated Coach equipment chips (dima-po, #264), and CSV
  imports that read localized month names (sTOrM2202, #273).
- "1 workout and 1 weigh-in" instead of "1 workouts and 1 weigh-ins" when signing in finds entries
  from while you were signed out.

**The AI Coach**

- A review that swaps in an exercise the routine already has is told the rule and keeps the rest of
  its proposal, instead of failing as "unusable" (fama-lama, #313).
- Routine icons from the Coach work, and its plans pick more varied exercises (ameer-khan-ashraf,
  #311).
- The maximum message length is an admin setting (bluzername, #280, SSamDav, #267, #268).
- A bonus set no longer reads as a stall you never had (kurktchiev, #287); Save in the Coach setup,
  the demo Coach's failure state and the intake line are fixed (kurktchiev, #289); a weekly review
  is due until it has run, not for one minute a week (kurktchiev, #249).
- On an iPhone the Coach waits out a slow local model instead of giving up after 30 seconds
  (thedandano, part of #187), and the phone refuses a plain `http://` endpoint with a reason.
- A run that fails before its first status check still answers in the chat.

**Imports**

- Strong: a workout's Duration is its length and its Workout Notes the session note, and timed
  holds come in as seconds. Hevy: supersets come in as supersets. The import summary shows the year
  when the range is not this year.

**Android and iPhone**

- **Android 15**: sheets sit on top of the keyboard with the field you are typing in above it,
  and with three-button navigation the tab bar sits above the navigation bar, so a tap on a tab no
  longer lands on Home or Recents.
- **iPhone**: large photos and videos are kept in a form Safari can read back, so they play and
  upload. The iOS build targets iOS 15.5 (clown-doing-code, #270).
- The release APK carries only the ARM builds and is about 12 MB smaller (#136). Automatic
  backups go to `Documents/openGym/` and only the newest 14 are kept (#161).
- Exercise pictures stay available offline in the installed web app (xwr3, #281).

**Self-hosting**

- **Kubernetes** (chriscowley, #304) — manifests in `kubernetes/` and a guide,
  `docs/SELF_HOSTING_KUBERNETES.md`, with both images pinned to the same release.
- Settings shows your account id, for an admin who needs to find your data (ItzEarthy, #219); the
  admin's "last sync" counts pulls as well as pushes.

**Security and robustness**

- **Coach hardening**: everything that goes into a Coach prompt — what you typed, the plan, the
  log, every id, and the "compare with others" figures — is bounded field by field before it is
  sent, so no text from another account can reach your prompt and an oversized request is never
  made.
- A sign-in throttle in front of the password routes, counted before the check.
- The API answers a client's mistake as a client error and keeps its state cache bounded
  (kurktchiev, #249); a push that carries nothing of the profile can no longer empty it on the
  server; the admin's activity log names what each pause was for.

**Community pull requests**

- Space-Hermes: edit saved workouts (#203), Ready rest timers and hold overtime (#204), the heatmap
  by time or volume (#205), load cascades that keep manual edits (#209), save a session as a routine
  (#211), consistent totals for repeated exercises (#212), the swipe preview (#202).
- kurktchiev: plate loading per set (#194), a build that names itself (#244), API hardening (#249),
  the part of #250 this release took, the timer and hold fixes (#251), the API reference with the
  Coach routes (#255), check-locales that reads the translations (#256), sheet pinning (#257), a
  lighter tab bar (#258), and three Coach and effort fixes (#287, #288, #289).
- bluzername: Set current to card view (#262), the Coach message length (#280), double progression
  (#297), the service-worker timeout (#298).
- dima-po: Coach equipment chips (#264), Russian demo strings (#265), Russian exercise names (#266).
- Parth-Vasave (#263), vitox013 (#296), chriscowley (#304), ameer-khan-ashraf (#311), AlexRomero12
  (#245), giulioleuci (#254), mkoester (#290), illinoiseeee (#285), clown-doing-code (#270),
  sTOrM2202 (#273), sacgsxr (#279), Agripa22 (#286); on GitLab smsmy (!36) and Josevi (!140).
- Taken in part, with thanks: AlexanderVott (#95), thedandano (#187), horusglez (#295),
  Vaibhav159 (#246).

**Thank you** to everyone who reported, tested and wrote code for this one: andi242, seals187,
Supportlik, Diego-Sanchez2000, danielkleinert, tpodolak, svillar, expressiveminute, ncbachh,
codedmind, Teo230, Flxp49, xwr3, sgoendoer, fama-lama, SSamDav, edgardjnr, ItzEarthy, asierlama,
Space-Hermes, kurktchiev, bluzername, dima-po, Parth-Vasave, vitox013, chriscowley,
ameer-khan-ashraf, AlexRomero12, giulioleuci, mkoester, illinoiseeee, clown-doing-code, sTOrM2202,
sacgsxr, Agripa22, smsmy, Josevi, AlexanderVott, thedandano, horusglez and Vaibhav159.

**Upgrading**

- Nothing to migrate: v1.3.8 data opens as it is.
- **Update paired phones.** The fixes for silently unpaired phones are in the app, not the server;
  a phone still on v1.3.8 can still get stuck.
- **"Sign out everywhere" unpairs phones too** — each one then shows Pair again, and keeps its data.
- New, all optional, in `.env` (see `.env.example` and `docs/SELF_HOSTING.md`):
  - `PASSWORD_LOGIN=1` switches password sign-in on. It is off by default. Give the api container
    at least 256 MB of memory when it is on.
  - `TRUST_PROXY` lets the sign-in throttle read the client's address from `X-Forwarded-For`. The
    bundled `docker-compose.yml` now sets it, because there the api is reachable only through the
    web container. Running the api any other way, turn it on only when whatever sits in front
    overwrites that header.
  - `MEDIA_*` for exercise and workout photos and videos: `MEDIA_UPLOADS=0` turns uploads off,
    `MEDIA_QUOTA_MB` (200 per profile by default), `MEDIA_MIN_FREE_MB` (uploads stop below that much
    free disk), and the per-type size limits. **Media needs disk space** — on a small disk or with
    open signup, lower `MEDIA_QUOTA_MB`. Keep the web container's `MEDIA_UPLOAD_MAX` above
    `MEDIA_VIDEO_MAX_MB`.
  - `DEFAULT_LANG` for the instance's default language.
- The api image carries new files (`password.js`, `rate-limit.js`, `passkeys-store.js`,
  `device-link.js`, `media.js`). If you build your own image with an explicit file list, add them.
- A reverse proxy with a short read timeout can cut off a slow video upload; photos are unaffected.

**Known and not fixed**: counts in Russian, Ukrainian and Polish still use the English two-form
plural rule ("2 дней" where it should read "2 дня"). The Ukrainian, Arabic, Hindi, Korean, Thai and
Chinese packs have not been read by a native speaker yet — corrections are very welcome.

## v1.3.8 (2026-09-20)

Twenty-four reports closed: the keyboard that would not stay open on iPhone and iPad, notifications
that arrived with notifications switched off, reps you could not read on a narrow phone, and
assisted pull-ups that recorded your progress backwards. Plus the four things this milestone
promised — reorder your routines, a Smith machine with no bar, two-decimal weights, and deleting an
account for real. Eleven community pull requests from six contributors. Web bundle, APK and API image.

**The fixes people actually hit**

- ⌨️ **The keyboard stays open** (FabianReitz, hectorroaz, #242). On iPhone and iPad, tapping a field
  threw the keyboard straight back out about four times in five — worst on "Create new profile",
  where a new user could not type a name. The page-alignment guard blurred the field you had just
  tapped, because its "is the keyboard open?" check compares two numbers that *both* move while the
  keyboard animates in. Measured on iOS 26.6: `innerHeight` fell 684 → 374 while the visual viewport
  sat at 158, so the keyboard read as closed ~100 ms after every tap. Nothing acts on that check
  while a text field has focus now.
- **Notifications respect the switch** (shibbrich1, #239). The rest-timer alert asked for the
  browser permission itself and then fired whether or not Push was on — and a permission cannot be
  handed back. Off is off.
- **Reps are readable again on a narrow phone** (seals187, #235). A row with weight, reps, an
  effort column and the +/− buttons left the number nothing: at 320 px the reps field was empty and
  102.5 kg showed as "102". Every number field now reserves the widest value it shows and the
  buttons give way first — checked across 108 combinations of width, layout, effort mode and
  per-side rows.
- **Assisted pull-ups and dips count the right way** (dpatrongomez, kvalev, #232, #176). The
  stack carries part of your weight, so less assistance is the harder set — but 30 kg stayed the
  record over 20 kg, and progression answered a clean session by offering *more* help. Eight
  catalogue exercises are affected, and `assisted` on a custom exercise marks any other.
- **List view keeps your place** (xwr3, #224) — it opens at the exercise you are on, not at the
  top of the session.
- **Extra sets stay out of the plan** (kvalev, #233). A heavier bonus set used to raise next
  session's weight, and a hard one taken short reported the whole session as missed.
- **Subpath deployments work** (leon332157, #238). Behind a proxy that strips its prefix there is
  nothing to configure; one that passes the prefix through takes `BASE_PATH=/gym`.

**The four this milestone promised**

- ↕️ **Reorder your routines** (hjeroen-git, #142) — arrows in Plan, and the Start screen, the
  day sheets and every picker follow the same order.
- **"No bar"** (Aoto Ideguchi, #138) — a Smith machine that carries its own carriage now counts
  plates from zero instead of snapping back to a 9 kg bar.
- **Two-decimal weights** (Aoto Ideguchi, #139) — Settings → Weight decimals, for quarter plates
  and microplates. 62.75 stays 62.75 instead of rounding to 62.8.
- **Delete an account** (shibbrich1, #107) — the admin dashboard can remove a profile and
  everything attached to it, not just disable it. It asks twice and offers their data as a download
  first; it refuses to delete you or the last admin.

**Community pull requests**

- kurktchiev: the iOS Home Screen icon behind an auth proxy (#184), an unknown path no longer serves
  a shell that cannot load (#185), and a way back to the Start screen on a day that already has a
  plan (#237).
- Space-Hermes: typo-tolerant exercise search (#206), Olympic-lift muscle groups (#207), shared plans
  keep their kg/lb unit (#210), and a Coach test that no longer fails around midnight (#208).
- aaron-rai: the activity heatmap follows your week-start setting (#220).
- ncbachh: rename a workout while it is running (#228).
- Strazdonis: the big weight read-out can be typed into (#234).
- mkoester: standard ß in the German pack (#190).

**Found by a QA sweep of every screen, and fixed**

- Search: "wrist" returned 200 abdominal exercises, because the typo tolerance matched body parts
  and equipment as well as names. Fuzzy matching is now name-only, and only for words with no exact
  hit anywhere.
- Switching kg ↔ lb left each workout's stored total and session body weight in the old unit, so
  History, the calendar and the heatmap showed kilo totals under a pound label. Body weight also
  converts at 0.1 now, not in plate steps, so a round trip comes home.
- Sharing a plan stripped a custom exercise down to its name and body part: it arrived with no
  equipment, no muscles, and no way to edit or delete it.
- Importing a second export re-created the custom exercises the first one had made, splitting the
  history in two; imported volume counted warm-up sets; hyphenated names ("Stiff-Legged Deadlift")
  were filed under the wrong body part.
- Tapping an exercise in Stats → Strength threw instead of opening its history.
- Admin: a profile whose stored file held a malformed entry blanked the whole dashboard, and that
  account could then not be disabled. The API answers 400 (or 413) for a request the client got
  wrong instead of 500 with a stack trace, and refuses an array as the state document — which used
  to wipe the profile and silently reset its revision.
- Phone-width layout: the double-progression row wraps into pairs, list-row titles keep their
  width, page headers give way before their button, drop-set rows and cardio speeds are readable,
  and the column header lines up over per-side rows.
- 🇷🇺 Muscle names no longer leak internal ids ("gluteal", "hip-flexors") into the picker, the config
  sheet or the Muscles list, and a day with one routine says "1 routine".

**Known and not fixed**: counts in Russian and the other Slavic packs use the English two-form plural
rule, so "2 дней" where it should read "2 дня". It affects every counter in the app and is being
done properly rather than patched here.

## v1.3.7 (2026-09-12)

The v1.3.6 tag's Android build failed on a double dash inside an XML comment, so the APK for everything in v1.3.6 is this one — plus the iPhone timer-sound fix that landed an hour later. Web bundle, APK and API image; v1.3.6 and v1.3.7 are the same code apart from the two items below.

- **The Android build builds again**: a comment in `styles.xml` (from the safe-area work in v1.3.6) contained `--`, which XML forbids inside comments.
- **Timer sounds on iOS** (kurktchiev, #183, #152): every tone resumes the audio context first
  (a lock or app switch leaves it suspended and silent), the context is unlocked from the taps that
  lead to a timer, and Settings → Sounds gains **Play sounds when the phone is on silent** (off by
  default, iOS 17+), which switches the page's audio session to playback so the ring/silent switch
  no longer mutes the beep — at the cost of pausing whatever else the phone was playing.

## v1.3.6 (2026-09-12)

Sync you can trust and a phone that behaves: signed in, the server's profile is always the truth, two devices merge instead of overwriting each other, the app polls for changes and works offline with a banner; reminders and push subscriptions heal themselves; chip rows, sheets under the notch and the tab bar are fixed on iOS; the twelve Astra findings, eleven community merges and a headless QA sweep of every screen. Web bundle, APK and API image.

**The Coach reports after v1.3.5 had one thing in common: it failed and nobody could see why.**

**Bug round (2026-09-12) — the reports from the owner's own phone:** push late or missing, desktop and
phone out of step, the Exercises chip rows scrolling the page, sheets under the Dynamic Island, the
tab bar mid-screen during a workout. Web bundle, APK and API image.

- **Two devices no longer overwrite each other.** Sync was "whichever copy was saved last wins,
  whole document": a desktop tab left open for a day and then touched — one setting — pushed its
  stale copy over the workouts the phone had logged meanwhile, and the phone adopted the loss at
  its next start (issues #128, #124; GitLab #33, #25). The server now keeps a revision on every
  profile (`_rev`, `GET /api/data` hands it out) and refuses a write that is not based on the
  current one (`409`, with the current document attached). The app merges the two copies — every
  workout, routine, weigh-in, custom exercise and favourite from both sides is kept; settings follow
  the newer copy — and pushes once more. It also asks the server what changed whenever the tab,
  window, app or network comes back (throttled to once per 15 s), one push and one pull at a time,
  and nothing pushes before the first pull of a session has landed. Older clients that send no
  revision keep overwriting as before, so a paired phone on an old build still syncs.
  Import and "Reset everything" are deliberate replacements and skip the merge.
- **Signed in, the server's profile is the truth — always.** Signing in used to keep whatever
  copy had the newer timestamp, and anything tracked while signed out is always newer: the owner
  signed out, logged a session as a guest, signed back in and kept seeing the guest copy while the
  desktop showed the real profile. Sign-in (and pairing a phone) now adopts the server's profile —
  settings, plan, history, everything — and asks one question when the device holds workouts or
  weigh-ins the profile does not have: **Add them** (only those entries join the profile) or
  **Keep profile as is**. A profile that has no state yet still takes the device's data, as
  creating one always did.
- **The newest copy is fetched every chance it gets.** While the app is open and signed in it
  asks the server for its revision every 30 seconds (one tiny request, `GET /api/data/rev`) and on
  every return to the tab, window, app or network, and fetches the document only when the number
  moved. A desktop tab left open all day now shows the phone's session within half a minute.
- **Offline mode says so.** A signed-in user who cannot reach the server sees one line under the
  header — "Offline — your changes are saved on this device and sync when you are back online" —
  or "Not synced yet — tap to retry" when the server refused a push. The changes stay on the device,
  are retried by the poll and the moment the network is back, and a toast confirms "Back online —
  synced with the server". The app also flushes a pending change on `pagehide`, since Safari can
  kill the home-screen app without a visibility event. Guests and the standalone Android build have
  no server and see none of this.
- **The home-screen app comes back without a network.** The service worker cloned each
  response for its cache a moment too late — after the page had started reading it — so the
  clone failed silently and nothing but exercise media was ever cached: a reload of the installed
  app without a connection gave the browser's "you're offline" page. The worker now caches the
  shell and every script, style and icon the built index.html references at install, keeps them
  fresh network-first, and serves them when the network is gone. Its cache is named after the
  build, so a deploy is a new worker with its own cache and the previous build's files are
  dropped. Starting the app offline also raises the offline line at once, and the in-progress
  workout, stored on the device, is exactly where it was.
- **Reminders that were due still arrive.** The workout-day reminder wanted its exact minute:
  an API restart, a redeploy or a stalled tick across those 60 seconds lost the whole day's
  reminder. A reminder is now sent for up to 15 minutes after its time, once per day, never later.
  The tick also stops re-reading every account's state every 10 seconds (it re-reads only files
  that changed).
- **A push subscription the server lost comes back on its own.** The browser keeps its
  subscription through anything that happens on the server — a row pruned after a dead send, a
  rebuilt `db.json`, a regenerated VAPID key — and Settings said "on" while nothing would ever
  arrive. On every signed-in start the app hands the server its subscription again
  (`POST /api/push/subscribe` is an upsert, `GET /api/push/status` is what the switch shows),
  a subscription made for a key the instance no longer has is replaced, the service worker answers
  the push service's own key rotation (`pushsubscriptionchange`), a payload that fails to parse
  still shows a notification instead of counting as a silent push, and a send refused with 403 is
  pruned like a dead endpoint. Off https the row says push is not supported instead of hanging.
- **A rest-timer alert belongs to the device that started the rest.** The server held one timer
  per account, so a desktop tab finishing its rest on screen cancelled the alert the phone in the
  gym was waiting for. Each browser now carries its own token; older clients keep the old behaviour.
  (The Android APK has no Web Push: its reminders are local notifications scheduled on the phone.)
- **The Exercises chip rows scroll sideways only.** Revealing the active chip used
  `scrollIntoView`, which also scrolls every ancestor: with the row above the fold a tap made the
  whole page jump. The row now moves only its own scroll position, it contains overscroll on
  both axes, and the chips' enlarged tap area no longer gives the row a 4 px vertical scroll range
  of its own (a diagonal swipe or a wheel tick used to shift the whole row up and leave it there). On a desktop browser a chip row can be dragged with the mouse (HenryByte, !119, #147).
- **Sheets stop short of the notch / Dynamic Island.** Every bottom sheet's height now subtracts
  the top safe-area inset (and so does the exercise picker when the keyboard is up); centred
  dialogs scroll inside themselves instead of growing past the screen. On Android the app declares
  the cutout mode and `adjustResize`, so the same insets are real there.
- **The tab bar stays at the bottom after the keyboard.** On iOS a weight field kept its focus
  when you tapped the tick (WebKit does not blur on button taps), the keyboard went away, and the
  viewport stayed displaced — tab bar and rest timer mid-screen. Ticking a set and opening a sheet
  now blur the field, and the correction also works while a sheet has the page pinned. The mobile
  workout screen keeps less blank space under the last set (mflova, !121).
- **Weigh in before workouts is a switch** (kurktchiev, #174, #137): off, Start goes straight into
  the session; body weight can still be logged from Home and Stats.
- 🇨🇭 **Swiss German** (mkoester, #171): `de-CH` derived from the German pack (ss for ß, Swiss
  number formatting), no second pack to maintain.
- **iOS shell builds with Xcode 26 / iOS 26** (shailantani, #117; thedandano, !125): UIScene
  lifecycle, deployment target 15.5.
- **Rest between warm-up ramp sets** (kurktchiev, #164): a per-exercise `warmupRestSec` for
  plan files; the break into the first work set stays the working rest.
- **Custom exercises** (LuckaPow, #162): equipment is chosen (and required), muscle names read
  like the built-in ones, cardio gets its target, a chip's focus outline is no longer clipped in
  a sheet.
- **nginx resolver is configurable** (T13o, !110, #148): `RESOLVER` env (default Docker's
  127.0.0.11) so /api resolves under Podman and Kubernetes.
- **Plan as PDF on the phone** (HenryByte, !118, #149): "Print as PDF" opens the OS print
  dialog, which saves to Files / Drive.
- **The equipment filter survives a body-part change** in the exercise picker
  (ErrorUsernameAlreadyTaken, !120, #150), and per-side (L/R) data is preserved through progression
  and session flows (!133).
- **Coach job directory** (T13o, !135): permissions set with chmod instead of chown, so the
  built-in Coach runs on a container without CAP_DAC_OVERRIDE.
- **The twelve Astra findings** (kurktchiev, #166, #160): a request target that does not parse
  answers 400 instead of an unhandled rejection; a stored state the reminder tick cannot read is
  skipped instead of taking the API down, and `PUT /api/data` refuses non-array `workouts` /
  `routines`; the push-endpoint address rule judges every IPv6 spelling; "sign out everywhere"
  voids unredeemed pairing codes; the built-in Coach's daily and instance limits cannot be reset by
  "forget", queued jobs hold budget and are dropped on forget, scheduled reviews do not bill the
  same workout twice; the local copy remembers its owner and is wiped when another profile signs
  in; a copy adopted from the server keeps the server's timestamp; "Reset everything" says what it
  deletes and where; a 413 on sync is shown instead of swallowed; nginx allows 5 MiB on `/api/`.
- Seven strings that arrived with combine routines, the layout switch and the 1RM deload were in
  no locale pack and showed in English in every language.
- **From a headless sweep of every screen after the above** (phone and desktop, all 14
  languages): the set number in front of a per-side (L/R) set was an unstyled 11-px button; a
  unilateral set's volume was max-weight × total reps (14×10 left and 12.5×6 right read 224 kg,
  not 215); timed and cardio sets saved by older builds read "0" in history and on the workout
  card; the finish summary's tiles cramped into four columns inside the dialog on desktop;
  exercise names in menu titles and "added to" toasts were lower-case and the 1RM line said
  "Kg"; in German, Russian, Spanish, French, Italian, Portuguese, Polish and Hungarian the
  segmented controls in Settings painted over their row titles (the control now wraps under the
  title when both do not fit); the Home "today" title can take two lines before the ellipsis
  ("Leg Day — in progress" in Hungarian); the Language row shows the full pack name; the routine
  editor's rows showed a red sliver of the swipe-to-delete button at their corners; FitNotes'
  stock "Flat Barbell Bench Press" now matches on import.
- **A weight off the increment grid keeps its offset when progression raises it** (#175): a sled
  logged as its own 167 lb plus plates — 397 — with a 10 lb step now goes to 407, the way a stepper
  tap does, instead of snapping to the grid's 410. Linear, Greyskull and double progression.
- **Rest-timer pushes no longer pile up in the tray on iOS** (#172): the service worker closes the
  previous notification of the same kind before showing the next one.

- **A failed Coach run on the phone says what the provider said.** With your own API key there
  is no admin card and no instance owner, so "the instance owner needs to check its setup" was the
  wrong sentence and hid the one thing that mattered — OpenAI's "you exceeded your current quota",
  Gemini's "model not found", the validator's "unknown exercise id". The chat line and the toast
  now carry that reason, and the phone wording no longer points at an owner who does not exist.
  (issue #58; Discord reports of "the OpenAI API is bugging")
- **You can no longer get stuck after a plan fails.** A message typed with no plan on the board
  used to become a review, which answered "there is no workout to look at" forever. It now asks
  for a fresh plan with your message as the brief, and the Coach menu has **Start a new plan**
  — a new plan from your intake answers; workouts, history and body weight stay.
  (Discord "Coach reset" thread; install-help reports)
- **The Coach remembers the last few lines of the chat.** "Shorter, like you said" and "the same
  thing as before" had nothing to point at: every message was a fresh request. The last six lines
  — what you wrote and what the Coach concluded, never proposals or errors — now travel with the
  request as context (`conversation`, documented in the prompt as data, not instruction).
- CI: every push to `main` now builds the signed APK as well, not only tags (the project
  runner pays for it, not shared minutes), so a broken Android build shows up before the release
  tag and the newest build is always downloadable from the `build:apk` job. A `build:ios` job
  (unsigned `.ipa` for AltStore/Sideloadly) is in the pipeline too, waiting for a Mac runner
  — `docs/MOBILE.md` says what to register.
- **Updates are the last thing in Settings.** On Android a permanent row checks gitlab.com on
  demand and installs a newer release with one tap (the download is verified against its checksum
  first); on the web the same spot links to the APK. The row no longer hides inside "Data" and no
  longer disappears when there is nothing new.
- **Combine routines** (HenryByte, !102, #59): a weekday can hold several routines, and a running
  session can pull another routine in from the header ⋮ — a rehab routine on top of push day. The
  layout switch moved into that menu. Older data with one routine per day reads unchanged.
- **Compact layout** (HenryByte, !100, #57): a third workout view with only the sets you are
  logging, and a per-session ⋮ switcher between cards, list and compact.
- **One-sided exercises log each side** (ErrorUsernameAlreadyTaken, !107, #60): weight, reps,
  effort and the done tick per side, drop-sets and rest-pause per side too; history reads
  "L 15×8 · R 15×7". Totals, volume, PRs and progression keep reading the combined row.
- **Rating a set completes it** (ErrorUsernameAlreadyTaken, !106, #64): picking RIR/RPE ticks the
  set and starts the rest timer.
- **Check-in cards** (ErrorUsernameAlreadyTaken, !105): edit a card's photo and label, the last
  card used opens first, manual code entry removed.
- **Deloads aim at an estimated 1RM** (mflova, !103): linear and double progression deload to
  90 % of the Epley estimate of the target, on the exercise's weight grid, never above the load
  that stalled — a 5 kg lift keeps 5 kg and drops reps instead of falling to 2.5 kg. The factor is
  per exercise.
- **A climb through the rep range is progress, not a stall** (arhx91, !101): under double
  progression a session that beat its best at the current weight no longer counts toward a deload.
- **Swipe to remove** (surohsusej, !73): swipe a routine exercise or warm-up set left to remove it.
- **The OpenAI model list only shows models this request shape can use.** The account's full
  list — speech, embeddings, image models, realtime and Responses-only variants — made it easy to
  pick one Chat Completions refuses with a 400 or a 404. Compatible endpoints (Ollama, LM Studio,
  OpenRouter) stay unfiltered. The Gemini key field also names the new `AQ.` key prefix.
- **openGym is back on GitHub, and GitHub is home again.** The account suspension that took
  `github.com/DuarteSantos8/openGym` offline on 2026-08-19 is lifted. Everything that happened on
  GitLab in the meantime is there again: history, tags, the releases v1.2.9 to v1.3.5 with their
  APKs, the GHCR images and the GitHub Pages demo. GitLab is now a mirror, pushed by a GitHub
  Actions workflow on every push to `main` and every `v*` tag; it keeps running the CI that builds
  the signed APK and the images. Issues and pull requests go to GitHub; the merge requests still
  open on GitLab are reviewed and land on `main` from there. The site follows suit.

## v1.3.5 (2026-09-06)

One bug, and the one everybody with the Android app and their own API key ran into. Web bundle and
APK; the API only carries the version number.

- **"Bring my own API key" works on the phone.** Since v1.3.0 every key-store call on Android
  hung before it started: the secure-storage plugin was handed to the app as the value of a promise,
  and a Capacitor plugin object answers *any* property name with a native method — `then`
  included — so the promise took it for a thenable, called a native `SecureStorage.then()` that does
  not exist, and never settled. That one stuck `await` was all three reports at once: "Save and use
  the Coach" greyed out forever, the key "not saved" when you came back, and a Coach that sat on
  "thinking…" without end because the job read the key first. The plugin now travels inside a plain
  object, a test drives the store through a Capacitor-style proxy so it cannot come back, and the
  whole flow — save, intake, plan, restart with the key still there — was run on an emulator before
  tagging. The web app and the "use my self-hosted openGym" mode were never affected.
  (issues #42, #58; reported by many on Discord)

## v1.3.4 (2026-09-05)

Two things noticed on the phone right after v1.3.3. Web bundle and APK; the API only carries the
version number.

- **The effort picker looks like the rest of the app.** The v1.3.3 sheet was a grid of colour-edged
  tiles that matched nothing else on screen. It is now the same list the ⋯ menus use: a tinted
  square with the value where the icon sits, the sentence as the row, a tick on the current one, and
  an "Exact RIR" row carrying the app's own stepper, tinted like the logged cell. Same six levels, same
  colours, same free value.
- **Animations that fail to load fall back instead of breaking.** If the animation cannot be
  fetched (dropped connection, CDN hiccup, an instance that gates media behind a session) the still
  picture takes its place; if that fails too, a neutral tile does, and a tap tries again. No more
  broken-image glyph on a white block.

## v1.3.3 (2026-09-05)

The workout screen gets out of the way, and the bug round from the board. Same day as v1.3.2 on
purpose: that one is the contributors' batch, this one is the redesign and the fixes on top of it.
Self-hosters need the new web bundle and images; the API is unchanged. This is the release to
install on Android — it is the first APK that can update itself.

### The workout screen

- ⋯ **One menu per exercise.** Note, details, progression settings, bar weight, add a warm-up set,
  make a superset with the previous or next exercise, swap, move up, move down, remove — all behind
  one button next to the exercise name, acting on exactly that exercise, also inside a superset. The
  rows of buttons that used to sit in the header, under the sets and under the card are gone; a
  pencil still appears once an exercise has a note. (issue #20)
- **The set number is the set's menu**: drop set, rest-pause burst, remove this set. No more
  "+ Drop / + Burst" chips on every row and no per-row X on warm-ups.
- **List view keeps the header pinned** — name, clock, set counter, discard and finish stay at the
  top while the session scrolls.
- **Settings → During a workout → Workout controls.** Four switches bring any of the old groups
  back: weight and reps +/− buttons (off: tap the number and type it), drop/burst shortcuts on every
  set, superset buttons in the header, move/swap/remove buttons below the exercise. Existing profiles
  read as the lean default.
- **Colour-coded RIR / RPE.** An unrated set shows one "RIR" (or "RPE") button; tapping it opens
  a picker with six levels, each with a sentence — "Nothing left, went to failure" through "Easy,
  warm-up territory" — and a field for an exact value. A logged rating tints its cell by how close
  to failure it was, the same colour whether you think in RIR or RPE; the +/− on it follow the
  Workout-controls switch. (ErrorUsernameAlreadyTaken, !91 — issue #32)
- **History without leaving the workout.** ⋯ → History: a line of your best set (or estimated
  1RM, longest hold, minutes) over time and the last ten sessions with every set, the volume and a
  PR marker. Also reachable from an exercise's details in the library. (issue #43)
- ▶️ On the workout screen the centre tab button reads "Workout" and stays lit instead of an idle
  "Resume"; Resume from anywhere else returns to the exercise you marked, which no longer moves on
  its own. (issues #29, #21)

### Planning and library

- **Favourite exercises.** Star an exercise in its details; favourites sort first in the picker,
  the library and the muscle explorer, and the picker gets a Favourites chip. (issue #6)
- **Switching kg ↔ lb converts your numbers** — or keeps them and only changes the label, your
  choice in a sheet: logged sets and drops, working weights, routine targets and increments, warm-up
  configs, body weight, goal and bar weights; lb rounded to 0.5, kg to 0.25. (issue #22)
- **Resistance bands count as bodyweight equipment**: one reps stepper and the reps-then-sets
  progression, unless you switch Bodyweight off for that exercise. (issue #39)
- Warm-up ramps snap to the exercise's own increment (1.25 kg plates) instead of the unit default.
- Copying a copy of a routine gives "Name (Copy 2)"; the swap picker's "+" quick-adds like every
  other picker; a weekday whose routine no longer exists no longer triggers the starter-plan prompt.

### Android

- **In-app update.** Settings → Data shows "openGym vX available" when a newer release exists; one
  tap downloads the signed APK, verifies its SHA-256 against the published checksum and opens the
  installer. No checksum, no install. Needs the "install unknown apps" permission the first time.
  (ErrorUsernameAlreadyTaken, !40 — issues #38, #9)
- **Saving the Coach with your own API key** no longer hangs on a greyed-out button: the mode is
  written before the key, the secure store gets a timeout, and every failure says what went wrong
  in a toast. (issue #42)
- The APK carries version code 17 (v1.3.2: 16). Two releases had reused 15; the update check
  compares the version name, so nothing changes for you, but Android's own "newer" check is honest again.

## v1.3.2 (2026-09-05)

Seventeen community merge requests from twelve contributors, each read, rebased onto a staging
instance and put through a tester round before landing, plus the fixes that round turned up. The
web bundle and the images change; the API only gains the Coach schema tightening. The Android APK
ships with a real version code again (16 — the last two releases had reused 15).

### Active workout

- **List view.** Settings → During a workout → Workout view: Cards (as before) or List, the
  whole session stacked and scrollable, the current exercise outlined, "Set current" to move the
  marker, supersets grouped with their own Unpair. (dpatrongomez, !96 — issues #28, #44, #50)
- **The working weight is captured, not asked.** Finishing an exercise no longer opens the
  "confirm your working weight" sheet: the heaviest completed work set becomes the working weight,
  for both members of a superset, and the current marker stays where you are until you press Next.
  Working weights are stored when the workout is finished, so a typo corrected before that, or a
  discarded session, never becomes your "Best". (mflova, !92 — issue #18)
- **One tap, one step — in supersets too.** The +/− on weight, reps and RIR moved two steps
  per tap on the second member of a superset. (ErrorUsernameAlreadyTaken, !97 — issue #41)
- **The weight stepper uses the exercise's own increment** (1.25 kg plates, 5 lb, whatever you
  set), with progression's rounding, on set rows and drop-set rows; timed sets keep their seconds.
  A value off the increment grid steps by exactly one increment rather than snapping. (mflova, !84)
- **Routines with progression off keep their targets.** The same exercise as 2×15 in one routine
  and 4×8 in another no longer opens the second with the first's reps — also when adding or swapping
  an exercise mid-session and when saving the progression sheet. (mflova, !71)
- **No deload spiral.** A weight change starts a new stall streak, so one bad day at the lighter
  weight after a deload cannot trigger the next one. (arhx91, !93)
- **The progression sheet cannot save into the wrong exercise** after the list shifted under it
  or the workout was replaced. (Space-Hermes, !77)
- **Timer flash blinks the theme** instead of a black/white overlay and settles back on your
  theme. A timer that ended while the app was in the background no longer replays the beep and
  flash when you come back; a quiet toast still says the rest is over. (mzspicoli, !89)

### Planning and library

- **Four starter plans.** Home, Plan and Settings → Load starter plan open a chooser: Push/Pull/Legs,
  Upper/Lower, Full Body, 5×5. Free weekdays load at once, occupied ones ask first; existing
  routines are never touched. (lordlukem, !94)
- **Muscle explorer.** Library → "By muscle" (and "By muscle" inside Add exercise): tap a muscle
  on the body map or its chip, filter by search, body part and equipment, open details or plan it.
  Follows your equipment profile like the library does. (prasad_gade05, !87)
- **Copy routine** at the bottom of the routine editor. (ErrorUsernameAlreadyTaken, !85)
- **The "+" in the exercise picker adds immediately** with the default config (freestyle: last
  session's) and says so in a toast; tapping the row still opens the config sheet. (surohsusej, !72)
- Stats → Exercise progress: long exercise names use the full width. (mflova, !80)

### MCP and Coach

- **`preview_session`** — a ninth MCP tool: what a routine will actually open with after the
  progression policy, the confirmed weight and history have had their say, with the source of every
  number and a list of exercises where plan and screen disagree. Built on the app's own session
  builder, so progression-off and deload routines preview exactly what the screen shows.
  (koyosan, !90)
- `get_routine` reports each exercise's own rest as `rest_sec`. (TheophileDiot, !81 — issue #36)
- The Coach's create schema requires a routine id and a week and caps the arrays, so a small
  local model cannot answer with a plan the validator can only reject. (subdee, !99)
- BodyMap tests import the geometry before the first render — no more one-off failures on a
  slow runner. (TheophileDiot, !82 — issue #35)

### Self-hosting and infrastructure

- **nginx re-resolves the api container per request.** Recreating only `api` (new IP) no longer
  leaves `web` answering 502 until it is restarted too. (issue #16)
- The published `api` image drops npm and both images take alpine's package fixes at build time;
  the image scan reports nothing.
- CI: JUnit and coverage in every merge request, a bundle-size diff against main, a compose smoke
  test of the pushed images, a Trivy scan with SBOMs attached to the release, a tag preflight
  (versions and changelog checked before anything builds), and pipelines for contributors' fork MRs
  started automatically for returning contributors.
- Renovate runs again: its configuration had two unknown keys and had stopped opening MRs. (issue #37)

## v1.3.1 (2026-09-04)

- **"Use my self-hosted openGym" works on a paired phone.** The phone app never fetched the
  server's `/api/config` after boot or after pairing, so the Coach setup screen told everyone
  "your server has no Coach enabled" — while the admin was looking at a passed test. The screen
  now asks the server afresh every time it opens, and the boot and pairing paths load the config
  like the web app always did. Reported on Discord.

## v1.3.0 (2026-09-03)

The AI Coach gets the version number it deserves. v1.2.16, earlier today, was the release that
got it out of the door; v1.3.0 is the same app with one more fix, and the number that says
"something new is in here" to everyone who reads a changelog. If you are on v1.2.16, this is
a small update. If you are on anything older, read the v1.2.15/v1.2.16 notes below — the Coach,
bar weights, the rest-day line and the rewritten admin dashboard are all new to you.

- **The Strength map's list makes sense again.** Below the map, every detrained muscle
  showed its set count of the last 90 days — which, for a muscle that is on that list precisely
  because it has not been trained lately, was a column of "0 sets", and where it was not zero it
  printed as `1.2000000000000002`. Each row now says how many weeks ago the muscle was last
  trained (or "not trained"), with the rounded 90-day sets on top only when there are any.

## v1.2.16 (2026-09-03)

- **The web image builds again.** v1.2.15's tag pipeline published the API image and the APK
  but the web image failed to build: the frontend imports the Coach's core from `api/coach/core`,
  and `web/Dockerfile` copied only `frontend/`. The image now carries that directory at the same
  relative position it has in the repository, and a new `build:web-check` job builds the web
  image on every merge request that touches the frontend, the Dockerfile or the core — the API
  image had that check, the web image did not. Nothing else changed; v1.2.15's notes below are
  this release's notes.

## v1.2.15 (2026-09-03)

The AI Coach. An optional coach that designs a training plan from a few answers and reviews
what you actually log — off by default, switched on by the admin, consented to by each user,
and driven by whatever AI you bring: an Anthropic, OpenAI or Gemini API key, any
OpenAI-compatible endpoint (Ollama, LM Studio, vLLM, OpenRouter), or a Claude Code / Codex
runtime inside the container. Nothing it proposes is applied on its own; every change carries
its reason and can be undone. Details in [docs/AI_COACH.md](docs/AI_COACH.md). Also in this
release: per-exercise bar weight, a rest-day line on the home screen, and the admin dashboard
rewritten in plain language — those three shipped to main earlier and are here for everyone.

### AI Coach

- **One API key serves the whole instance.** A pasted Anthropic, OpenAI, Gemini or
  OpenAI-compatible key is shared by every profile, bounded by the daily limits in the admin
  card — it is metered and issued for exactly this use. Only a *personal* credential (a Claude
  Code setup token) still binds to the first profile that spends it, and that binding now
  actually happens when a job runs rather than only existing in the tests.
- **A rate limit or an overloaded provider is not a failed job.** 429, 529 and 5xx get two
  more tries a few seconds apart before the status becomes the job's failure; a 4xx that means
  the request is wrong is never retried.
- **Warm-up sets no longer read as work.** They were counted into stalls (a light ramp set
  below the rep target looked like a miss), into done/planned sets and into the top set of a
  session. They are now filtered the way the app's own progression engine filters them, and
  the few that still travel in full sessions are flagged `warmup: true` so the model reads
  them as prep.
- **Admin card fields are visible again.** The base-URL and model fields shared the card's
  background and the two daily-limit numbers were the browser's white default box; both are
  real fields now, sized so a phone does not zoom into them.
- **An API key is proven end to end in CI**: a local stand-in for each provider's API
  receives the pasted key on the right header, the cached rules block, the schema, and answers
  a review that lands as a proposal — the test that says "paste a key and it works".

- **A local model answers in a fraction of the time.** The prompt is split so the rules —
  identical for every job of a task — ride as the system message and only the payload changes:
  a llama.cpp/Ollama endpoint reuses its KV prefix cache instead of re-reading ~2.7k tokens of
  rules per job, and Anthropic caches the same block server-side at a tenth of the input price.
  The payload itself shrank by more than half: compact JSON, full set-by-set detail only for
  the five most recent sessions (older ones become one line per exercise — `aggregates`
  already counts stalls over the whole window), and a library slice of `{id, name, bodypart}`.
  ~14,600 tokens processed per review before; ~5,900 now, plus a cached prefix.
- **The answer cannot leave its shape.** Providers that support schema-constrained decoding
  (Ollama, LM Studio, vLLM, OpenAI) get a JSON schema with the request; the repair round is
  for content now, not syntax. Endpoints that reject it fall back to JSON mode, then to plain
  text, exactly as before — and the validator stays the only judge either way. The
  OpenAI-compatible endpoint also runs at temperature 0: a plan diff wants determinism.

- **A debrief of one workout.** "Review my last workout" hands the Coach a single session —
  with the last three of the same routine, the stall picture and four weeks of weigh-ins — and
  gets back a score out of ten, what went well, what to watch and what to do next time, each
  item citing the session's own numbers. It cannot carry a plan change: the validator refuses
  one rather than trimming it. Kept in the Coach history like everything else.
- **Compare with others on your instance — if the admin allows it.** A new switch under
  Advanced turns on anonymous medians across profiles that opt in (each person flips *Include
  me* in the chat; a profile that does not share sees nothing). Sessions per week and the best
  estimated 1RM per exercise, you against the median, plus a rank — only where three or more
  people train it, and nothing at all until three people share. The same medians (in kg) go to
  the model on a review or a debrief, for perspective only. The opt-in lives server-side, not in
  synced state, so a stale device cannot flip it back on.
- **The Coach is a conversation now.** The first visit is an intake in the style of a phone
  setup — one question per screen, 1–7 days a week, session length as hours:minutes, the consent
  text with room to read it. After that it is a chat: your answers are the first message, a
  typing bubble counts the seconds while the job runs, the plan lands as a card with a tab per
  routine and the reason under every change, free text asks for a refinement, one button
  applies it. Coming back, asking for a review, changing an answer — same chat. The per-user
  off switch is gone; only the admin turns the Coach off.
- **Admin card in numbered steps** — provider → endpoint → access → model → test — with a
  status pill and plain-language state; limits, account and isolation under *Advanced*, the job
  log under *Activity*.
- **A local model gets the time it needs.** `COACH_JOB_TIMEOUT_MS` raises the five-minute job
  budget for a CPU-bound Ollama or LM Studio; the api's HTTP client now waits as long as the job
  does instead of hanging up after undici's 300 s while the model was still typing; the phone's
  own-key mode gives a local endpoint 25 minutes and never lets the native transport cut first;
  and the chat stops promising "a minute or two" when the endpoint is local.
- **The exercise catalogue in the payload is capped at 160** — round-robin across body
  parts, deterministic, with everything in your plan and your history always included so a
  review can name what it is talking about. All 1,324 used to go along: 10k+ tokens a job
  against a metered API, and more than a small local model's context holds.
- **A single session is not a trend.** The review prompt now refuses structural changes on
  fewer than three sessions or less than a week of data — a small model used to remove a leg
  exercise because "the one session had no leg work".
- **Four providers that only need an API key.** Anthropic, OpenAI, Google Gemini, and any
  OpenAI-compatible endpoint — Ollama, LM Studio, vLLM, OpenRouter, a gateway of your own — can
  now drive the Coach. They speak plain HTTPS from the api process, so they need no AI runtime
  in the image and no unprivileged user: **they work on the default `api` image.** The `coach`
  image is now only for the Claude Agent SDK and the Codex CLI. Setup is a chip and a pasted key
  in Settings → Admin → AI Coach; **List models** fills the model picker from what the endpoint
  actually serves. A model on your LAN is the compatible endpoint with no key.
- **Keys, models and account bindings are kept per provider.** Switching chips used to clear
  the stored credential; now each provider keeps its own, and the chip shows when one is held.
  `./data/coach.json` changed shape for this: an existing file's one flat credential, model and
  binding are lifted onto the provider they belonged to on first load. **One-way** — downgrading
  to an earlier build will not read them back, which costs one paste of the key.
- **The Anthropic API-key path was unreachable.** The admin card hid "Use an API key" for
  any provider that also took a setup token, which was exactly the Claude one. Both buttons
  render now.
- **The Coach on the App-Store build**, chosen in Settings → AI Coach: pair the phone with
  your self-hosted instance and the Coach runs there, or bring your own API key and the phone
  calls the provider directly with the same allowlist, validator and repair round as the server.
  Nothing AI-related is loaded until one of the two is chosen; a BYOK key lives in the
  platform's secure storage, never in the app's state; a local daily cap bounds what you spend.
- The Coach's core — payload builder, validator, parser, prompts, plan fingerprint and the
  invoke → parse → validate → repair loop — moved to `api/coach/core/`, runtime-neutral, so the
  phone imports the same code the server runs. The exercise catalogue and the prompts are
  generated ES modules (`scripts/build-coach-assets.mjs --check` in CI), and
  `api/scripts/check-core-loadable.mjs` proves the core still loads under bare node.
- Validator hardening: the lifter's own custom exercises are now accepted when the model
  names them (they were offered to it and then refused, burning the one repair round); ids that
  are object keys downstream (`__proto__`, `constructor`) are refused; weight and speed have
  ceilings; an exercise cannot be added twice to a routine; two changes cannot share an id; a
  weight for an exercise never lifted is dropped rather than guessed.

## v1.2.14 (2026-08-30)

The largest community release so far: twenty merge requests from ten contributors, read and
tried one by one on a staging instance, plus two features of our own and a pass over how the
app feels under a thumb. Nothing changes on the server — a self-hosted instance only needs the
new web bundle; the APK carries the new reminder scheduling.

### New

- **Log a past workout.** History → "Log a past workout": pick date, start time, duration
  and a routine (or freestyle), then log it on the normal workout screen — weights, reps,
  RIR/RPE, timed sets, everything. A day that already has a workout asks: replace it, add a
  second one, or cancel. Backfilled sessions are filed in chronological order, claim no PRs
  against later history, and don't touch the weights your next session starts from.
- **Import straight from Hevy.** Settings → Import from Hevy with a Hevy Pro API key pulls
  workouts, routines and weigh-ins directly — no CSV export needed. The key is used for the
  one import and never stored; importing again updates the routines it created instead of
  duplicating them. (JuliusHaring, !30)
- **Rest per exercise.** Any exercise can carry its own rest time; a superset rests once,
  with the longest of the group. The global timer stays the default, and "Off" is overridden
  only by an explicit per-exercise rest. Shared plans carry it. (trapy, !34 — issue #10)
- **Planned deloads.** A routine can be excluded from automatic progression: its sessions
  open on the routine's own targets, stay in history and statistics, and are skipped when the
  next regular session computes its prescription — reps and durations included.
  (tokyo_underworld, !28)
- **Timer flash.** Opt-in screen flash when a rest or work timer ends — for loud gyms and
  headphones. (mzspicoli, !29)
- **Thai and Hungarian.** Full UI translation in both; Hungarian also localizes all 1,326
  exercise names and instructions. That makes 14 languages. (tomzt, !64 · kecskemethy, !68)

### Active workout

- Adding an exercise mid-session now also **moves and swaps** cleanly: move the current
  exercise or superset up/down (the rest countdown follows it), or swap it for another —
  logged sets stay with the original, the replacement arrives with your usual weights, and a
  grouped exercise asks whether the replacement stays in the group. (Space-Hermes, !41, !43)
- **Swipe between exercises** on the workout card — left/right moves through the session,
  buttons and inputs stay untouched. (Space-Hermes, !48)
- **Supersets keep the next set centered** on screen, not just in view. (Space-Hermes, !52)
- **The progression line is now a button**: tap "Linear · +2.5 kg…" mid-workout to open the
  exercise's settings; changed rules rebuild the open rows and keep everything you already
  logged. (Space-Hermes, !54)

### Routines and progression

- **Reorder by long-press.** Hold a routine row and drag it; superset groups move as one
  block. The arrow buttons stay, now group-aware and disabled at the ends.
  (Space-Hermes, !45, !47)
- **The double-progression rep range is visible**: "Reps from" and "Reps up to" side by
  side, per-side exercises stepping in twos — and a progression step of zero can no longer be
  saved by accident. (mflova, !69 and !60 follow-up)

### Stats and the rest

- **The Stats exercise picker is searchable**, and the results stay above the mobile
  keyboard. (mflova, !27)
- **The muscle map works from the keyboard** and ranks ties in body order. (Space-Hermes, !46)
- **Android reminders follow the calendar**: scheduled per date instead of per weekday, so
  a rescheduled day reminds you and a day you already trained stays quiet. (mflova, !66)
- **The MCP coach reads what the app shows**: custom exercises resolve in every tool,
  warm-ups no longer count as PRs, and progression policies report the value the UI uses.
  (TheophileDiot, !38)
- **A self-hosting HTTPS guide** for valid certificates on a LAN-only address — wildcard
  cert via DNS challenge, Caddy in front, no ports opened. (andi242, !67)

### Feel

A pass over touch, scroll and tap across the whole app: chip rows keep a slightly diagonal
swipe instead of handing it to the page; sheets decide an axis before following the finger,
snap back cleanly and close on a quick flick; the body-weight slider drags relative to the
knob instead of jumping to it; steppers repeat while held; going back restores your scroll
position; a just-dropped routine row is tappable immediately; the exercise picker's search
stays above the keyboard; set-row inputs, checkboxes and small icon buttons all got bigger
touch targets; and rows everywhere can be driven from a keyboard.

With thanks to Space-Hermes, mflova, JuliusHaring, trapy, tokyo_underworld, mzspicoli,
TheophileDiot, tomzt, kecskemethy and andi242 — ten contributors in one release.

## v1.2.13 (2026-08-30)

One follow-up that arrived on !60 minutes after v1.2.12 was tagged, and belongs with it.

- **An empty or zero progression step can no longer be saved.** With a progression rule on,
  leaving the step field empty or at `0` marks it red, explains why, and holds the save — a step
  that cannot progress anything is no longer stored by accident. Nothing else changed; a
  self-hosted instance only needs the new web bundle. (mflova, !60)

## v1.2.12 (2026-08-30)

Six small fixes from the community, each read and tried on staging before it went in. All of
them are in the active workout or the exercise settings; nothing changes on the server, so a
self-hosted instance only needs the new web bundle.

### Active workout

- **Adding an exercise mid-session puts it right after the one you are on**, not at the end
  of the list, and the flow carries on from there: "next" takes you to the next *unfinished*
  exercise and the finish prompt only appears once nothing is left open. Before, a set added
  late could leave you looking at a completion prompt with work still pending.
  (Space-Hermes, !42)
- **Removing an exercise no longer leaves a timer behind.** A rest countdown that belonged to
  the removed exercise stops with it — but a rest you are in the middle of for a *different*
  exercise keeps running and simply follows that exercise. (Space-Hermes, !51, narrowed here)
- **Discarding a workout stops a running timed set.** The countdown used to keep going, and
  beep, on a session that no longer existed. Cancelling the confirmation leaves it running.
  (Space-Hermes, !59)
- **A custom exercise you delete still counts in recovery.** The muscle map and the recovery
  view read the snapshot saved with each finished workout, so deleting the exercise afterwards
  no longer blanks the muscles it trained. (Space-Hermes, !58)

### Exercise settings

- **Progression steps below one can be typed.** Entering `0.5` used to snap back to the
  default halfway through, because the field rejected the intermediate `0`. A cleared field
  still means "use the default". (mflova, !60)
- **Long values in routine rows no longer squash the title.** The value column is capped
  instead of reserving space, so a "3 × 12 @ 102.5 kg" row keeps its exercise name readable on a
  narrow phone. (MokshManral, !37)

With thanks to Space-Hermes, mflova and MokshManral.

## v1.2.11 (2026-08-25)

A correction release. v1.2.10 landed planned warm-ups and notes, and reviewing that release
afterwards turned up six defects it had either introduced or made matter — three of them in the
warm-up work itself. None of them broke a test, which is the point: they were gaps beside the
tests rather than failures in them.

### Warm-ups

- **Warm-ups were counted in your session volume.** Every other part of the app leaves them
  out — records, progression, the muscle map — and the routine screen says so in as many words
  ("left out of volume, records and progression"). Volume was the one place it was not true.
  Three planned warm-ups on a 3×5 at 100 kg reported 2562.5 instead of 1500, and that number is
  written into the finished workout, so it would have stayed wrong for good.
- **On a deload, the last warm-up came out heavier than the work sets.** The ramp was built
  before progression had its say and nothing recalculated it, so a plan dropping from 100 kg to
  50 kg gave you warm-ups of 50 and 75 under work sets of 50. The ramp is now derived after the
  prescription, so it always aims at the weight you are actually about to lift. A warm-up you
  have already logged keeps its weight — it happened.
- **One too-heavy warm-up spread to the rest.** Editing a warm-up above the working weight
  made every warm-up added after it inherit that number. Your own edit stays as you typed it;
  what stops is the inheritance.

### Notes

- **The session note now exists.** v1.2.10 described three kinds of note and shipped two: the
  code that saves a whole-session note was there, and tested, but nothing in the app ever wrote
  one. There is a note field next to the finish button now — wrapping up is when you know how
  the session went.
- **The session note stopped being thrown away.** In a past workout it only saved when the
  field lost focus, and Escape, the Android back gesture and swipe-to-dismiss all close a sheet
  without that ever happening. Type a note, press Escape, gone. It now saves on the way out too.

### Sharing, stats and settings

- **Shared plans carry drop-sets and rest-pause.** A routine built as "3×5 with a double
  drop" arrived at the other end as a plain 3×5, silently. Both the intensifier and the planned
  warm-up count are now clamped in both directions, so a hand-edited plan file cannot put a
  nonsense number in front of you either.
- **The version is visible again**, at the bottom of Settings — which is where the support
  template has been telling people to look for it. On the phone there is no address bar, so
  there was no way to tell which build you had or whether an update installed. (issue #7)
- **The rest timer can be turned off.** v1.2.10 made this worse before it made it better: it
  started resting after every set instead of finishing an exercise quietly, and there was still
  no way out. "Off" now sits with the other durations.
- **The exercise picker in Stats no longer runs long names into the label** (mflova, !24), and
  **a chart tooltip no longer lingers from the previous exercise** (mflova, !25). The estimated-1RM
  series is memoised as well, so the tooltip stops vanishing under your finger while you read it.

### Website

- **opengym.duarte-santos.ch has been rebuilt** — a bento layout with real device frames, a
  mobile menu that opens instead of hiding, scroll reveals that respect `prefers-reduced-motion`,
  and a section collecting where the project actually lives. It had been live for a while without
  ever being committed, so the repository and the site had drifted apart.

## v1.2.10 (2026-08-25)

The first release since the move to GitLab that is mostly **other people's work**. Nine
contributors, thirteen merge requests: Brazilian Portuguese in full — interface, all 1,324
exercise names and all 7,710 instruction steps — equipment profiles for people who train in more
than one gym, drop-sets and rest-pause, a way to pair the mobile app with your own server, and a
round of security hardening on the API and the reverse proxy.

Alongside that, the bugs you reported in #bugs-and-ideas and on the issue tracker, several of
which turned out to be worse than they looked from the outside.

### Training

- **"Add warm-up set" gave you a warm-up at your full working weight.** It looked for the row
  to ramp from at the position *before* the first work set — which for the first warm-up is
  index −1, so it fell through to the last row instead: your heaviest set. Every warm-up you
  added had to be corrected by hand. Warm-ups now ramp toward the work weight, each one closing
  half the remaining gap (50% → 75% → 87.5%), rounded down to what you can actually load.
- **Warm-ups can be planned in the routine.** Set how many an exercise gets and the session
  starts with them already in place, ramped, instead of you adding them every time. They stay
  out of volume, records and progression, and they travel with a shared plan.
- **The rest timer skipped the last set of every exercise.** It was written as "final sets
  finish quietly", but another exercise follows that set and you rest before it too — so a
  two-set exercise timed one rest instead of two. It now rests after every completed set except
  the last one of the session. (issue #3, and zkssyth arrived at the same rule independently)
- **Notes you can write during a workout**, in three kinds, because they have three different
  lifetimes: what happened today, on the exercise; what is always true about the movement (seat
  height, pin position); and how the session went as a whole. The per-session note carries a
  **pin** — the app cannot know whether "shoulder twinged" is a diary line or "go narrower" is a
  message to your next self, but you do, at the moment you write it. Pinned notes come back the
  next time that exercise comes up.
- **Drop-sets and rest-pause / myo-reps**, planned per exercise and extending the set row
  itself rather than adding new sets.

### Equipment, and training in more than one gym

- **Equipment profiles.** Build a "Home" and a "Gym" list of what you actually own, and the
  library, the exercise picker and your routines filter to it — with a warning on any routine
  exercise that needs something the active profile does not have. Body-weight exercises are
  always available.

### Brazilian Portuguese

- 🇧🇷 **pt-BR is complete**: the interface, every built-in exercise name, and every instruction
  step. It is defined as a layer over pt-PT rather than a copy, so a string added to Portuguese
  can never silently go missing here — with tests that fingerprint every inherited entry and
  refuse European vocabulary (*ficheiro*, *telemóvel*, *ecrã*, «guillemets»).
- Server-sent notifications — rest-timer alerts, test pushes, workout-day reminders — follow
  the profile's language instead of always arriving in English.

### Fixes

- **Home kept asking you to do the workout you had just done.** The week strip knew the day was
  finished; the row underneath did not, and went on showing the routine behind a green Start tag.
  (issue #4)
- **"Exercise progress" was empty for bodyweight exercises.** Pull-ups and push-ups carry no
  weight, and every point without one was dropped, so a full history read as "No data yet". When
  nothing in an exercise's history was ever loaded, the reps are the progress — so that is what
  is plotted now. Add a weighted set later and it switches back to weight. (issue #5)
- **The tab bar was see-through.** At 72% opacity the page read straight through it and the
  labels competed with whatever was scrolling behind them — nobody needs to read the content
  under a navigation bar. It is 94% now in both themes, and blurs less, which is also faster on
  Android, where a blur behind a fixed element is recomposited on every scroll frame. Where
  `backdrop-filter` is unavailable at all — old Android WebViews, "reduce transparency" — the
  blurred surfaces now go fully opaque instead of leaving just the alpha, which was the worst of
  both. (reported by mflova, seconded by seals187)
- **No Smith-machine exercise could ever match on import.** The `machine → lever` rule ran
  before `smith machine → smith`, so the generic one ate the word first. Hevy's vocabulary is
  now mapped as well, and exercises it cannot match take their body part from the name instead of
  defaulting to "upper legs" — which had been attributing a third of an imported history to the
  legs. (diagnosed by rubik_97, fixed by koyosan)
- **Charts show the calendar year** when the data spans more than one, so a point from
  November 2025 is not confused with February 2026. (mflova)
- **Exercise search matches whole words in any order**, ignores accents, and searches the
  translated names too — "bench barbell" finds the barbell bench press, "elevacao" finds
  "elevação". The haystack is now built once per exercise instead of on every keystroke.
- **Passkeys work in Chrome on iOS**, which was excluded by a user-agent test rather than by
  asking the browser what it supports.
- The reps field in a superset is no longer squeezed on narrow phones, and secondary muscles
  are visible while building a plan, not only in the Exercises tab.

### Self-hosting

- **Security hardening on the API and the proxy**: SSRF and an unbounded handler in push
  delivery, CSRF from a sibling subdomain, session-cookie shadowing, and non-forgeable proxy
  headers. Details in SECURITY.md.
- **When a passkey fails, the error now says what is misconfigured.** "Unexpected RP ID hash"
  told you nothing about your own `.env`; it now names the `RP_ID` and `ORIGIN` the server is
  actually running with. `docs/SELF_HOSTING.md` gained a section that works through the usual
  causes in order — including that `docker compose restart` does not re-read `.env`, and that on
  a LAN without certificates there is nothing you can configure to make passkeys work.
- **"Connect to my server"** pairs the standalone mobile app to a self-hosted instance with a
  one-time code, no passkey ceremony needed inside the app's WebView.
- **Optional local auto-backup** on the mobile app after finishing a workout or editing a
  routine, and a **System** theme option that follows the OS.

With thanks to mzspicoli, Josevi, andi242, Space_Hermes, Horus Gonzalez, wagenheimer, koyosan,
mflova and Aaron Sachs — and to everyone who reported one of the bugs above.

## v1.2.9 (2026-08-23)

If you run openGym for other people, you have had no way to answer "who signed in, and when?" —
the server kept no record of anything. It does now: an **activity log** in the admin dashboard,
covering sign-ins, sign-outs, the attempts that failed, and every admin action. The other half of
this release is that **the live demo is back**, self-hosted this time, after two months offline.
And the project has a working home again: openGym now lives on **GitLab**, where CI builds the
container images and the signed Android APK for every release — the thing that has been missing
since the GitHub account went.

### Activity log

- **The admin dashboard has an activity log.** Successful and failed sign-ins, profile
  creations and refused signups, sign-outs (including "sign out everywhere"), and every admin
  action: disabling or re-enabling an account, creating or revoking an invite code, and clearing
  the log itself. Filter it by sign-ins, admin actions or failures, and page back through it.
- **It is a plain file.** `./data/audit.log`, one JSON object per line — `tail -f` and `jq`
  read it directly, which also means it is its own export format. Deliberately *not* part of
  `db.json`: that file is rewritten in full on every save, and the sign-in handshake is
  unauthenticated, so a log living in there would have turned one junk request into a full
  rewrite. Retention is a cap rather than an archive — the last `AUDIT_MAX` events (5,000) or
  `AUDIT_DAYS` days (90), whichever runs out first.
- **It records less than you might expect, on purpose.** No IP addresses unless you turn them
  on (`AUDIT_IP=net` keeps only the network, `full` keeps the address); never the browser's
  user-agent; and never the passkey id behind a failed sign-in, because that id is a stable handle
  for one device and storing it would let an admin follow an unknown device from one attempt to
  the next. A rejected invite code is not stored either — a near-miss guess sitting in a log file
  helps nobody.
- **Clearing it is itself logged**, and the event ids keep counting, so an erased stretch always
  leaves a visible gap.
- **On by default when you update, and one variable turns it off.** It records strictly less
  than your instance already holds — every profile is in `db.json`, every workout is in
  `state-<uid>.json`, and any admin can already read both — and a log that ships switched off
  tells you nothing on the day you need it. `AUDIT_LOG=0` disables it completely; no file is
  written. Nothing leaves your server either way: this is a local file, not telemetry.
- Guests still never appear anywhere — guest mode does not talk to the server at all.

### The live demo is back

- ▶️ **<https://opengym.duarte-santos.ch/demo/>** — the in-browser demo, running on the project's
  own site instead of GitHub Pages, which went down in August with the suspended account. Same
  build as before: no backend, no account, seeded example history, and a reset button in its
  settings. The embedded demo on the landing page works again too.

### openGym moved to GitLab

- **<https://gitlab.com/DuarteSantos8/opengym>** is the home of the project. Same history,
  same tags, same AGPL. gitea.com was the stopgap after the GitHub suspension and stays as a
  mirror; it never had a CI runner, which is why releases there had no images.
- **Prebuilt images are back.** `docker compose pull` now fetches
  `registry.gitlab.com/duartesantos8/opengym/api` and `/web`, built for **amd64 and arm64** on
  every release. Pulling is anonymous — the project is public, no login, no token.
- **The APK is built by CI now, not by hand.** Every `vX.Y.Z` tag produces a `zipalign`ed,
  signed APK, attached to the GitLab release and mirrored onto the download page. The signing
  key sits in protected CI variables, so it exists only on `main` and on version tags — a
  merge request from a fork builds an unsigned APK and never touches the key.
- **Every merge request is tested again.** The frontend suite (346 tests), the locale checks,
  the fatigue probe and the MCP suite all run on GitLab CI. The GitHub Actions workflows stay
  in `.github/` for the day that account comes back.
- The in-browser demo also builds to GitLab Pages
  (<https://opengym-bc111a.gitlab.io/>, which <https://duartesantos8.gitlab.io/opengym/>
  redirects to); <https://opengym.duarte-santos.ch/demo/> remains the copy the landing page
  embeds.
- Security reports have a private channel again: a **confidential issue** on GitLab. See
  `SECURITY.md`.
- **Dependency updates continue.** GitLab has no Dependabot, so Renovate runs from a monthly
  scheduled pipeline with the same deliberately quiet policy the Dependabot config had:
  grouped per ecosystem, majors on their own, odd-numbered Node images skipped, and the
  generated `android/`/`ios/` projects left to follow their `@capacitor/*` packages. Security
  advisories ignore the schedule and land on their own.

### Housekeeping

- The self-hosting docs, `SECURITY.md` and `.env.example` cover the activity log, and the
  `api/server.js` line references in `SECURITY.md` are accurate again.
- Every repository link in the README, the docs, the app and the website points at GitLab, and
  the website's live star/release numbers come from GitLab's API.

## v1.2.8 (2026-08-22)

A housekeeping release, and two things worth reading even if you skip the rest. openGym has moved
to **gitea.com** — the GitHub account it lived on was suspended, and everything you click to
self-host pointed there. And the exercise media's licence is now stated correctly: the images and
animations are © Gym visual, not CC, which matters if you redistribute them.

### The project moved to gitea.com

- **openGym now lives at <https://gitea.com/DuarteSantos/openGym>.** The GitHub account
  was suspended on 2026-08-19 and took the repository, the GHCR images, the Pages demo and
  Discussions with it. `docker compose` now pulls `gitea.com/duartesantos/opengym-{api,web}`; the
  README, `SECURITY.md`, `CONTRIBUTING.md` and the self-hosting docs point at the new home; issue
  forms, tests and the image publish run as Gitea Actions. **If you self-host, re-pull:** the old
  `ghcr.io` images are gone and will not update again.
- Gitea has no Discussions, so questions and ideas are labelled issues — or the Discord, which
  is where most of it happens now: <https://discord.gg/e62jY6fwVb>.
- Old issue and PR numbers in the entries below stay as plain text. They point at a dead repo and
  do not match the numbering here.

### The exercise media is © Gym visual — not CC

- **openGym described the exercise dataset as "CC". That was wrong**, and it is now
  corrected everywhere it appeared (README, `NOTICE.md`, the website, the in-app credit, the
  compose file and `scripts/fetch-media.sh`). Upstream
  [hasaneyldrm/exercises-dataset](https://github.com/hasaneyldrm/exercises-dataset) licenses its two
  halves differently: the exercise **metadata and instruction text are MIT**, while the **images and
  animations are © [Gym visual](https://gymvisual.com/)**, used under that dataset's terms with
  permission that is not transferable.
- **Nothing changes for using openGym.** It never shipped that media — not in the repository,
  not in its history, not in the images or the APK; your instance downloads it from upstream on
  first run, and the media step now prints where it comes from and under what terms.
- **It does change what you may do with the media.** Reusing the images or animations — in
  openGym or anywhere else, commercially or not — needs your own licence from Gym visual. See
  [NOTICE.md](NOTICE.md).

### Features

- 🇧🇷 **Brazilian Portuguese UI** — Portuguese now has separate Portugal and
  Brazil options, with Brazilian terminology, date formatting and localized
  instructions for all 1,324 exercises. Built-in exercise titles show the
  Brazilian Portuguese name followed by the canonical English name, so both
  vocabularies remain recognizable and searchable.

### Fixes

- **Server-generated notifications follow Brazilian Portuguese** — rest-timer
  alerts, test notifications and workout-day reminders now use the profile's
  `pt-BR` language instead of always arriving in English.

- **The back gesture no longer quits the app** (Android). The packaged app never listened for
  the system back event at all — Capacitor leaves that to `@capacitor/app`, which was not
  installed — so a back swipe went straight past the WebView and finished the activity from
  wherever you were. The per-sheet history entries added in [#63] only ever did anything in a
  browser tab. Back now dismisses the open sheet, then walks back through the screens you came
  from, and only leaves the app after a second press at the root ("Press back again to exit").
  A sheet that is locked mid-task still swallows back, as it does in the browser.

### The website counts visits; the app still counts nothing

- **<https://opengym.duarte-santos.ch> now runs self-hosted, cookieless
  [Umami](https://umami.is/)** — page views for the landing, about and docs pages, no cookies,
  no third-party service.
- **Your instance does not.** The frontend only gets an analytics tag when
  `VITE_UMAMI_SRC` *and* `VITE_UMAMI_ID` are set at build time, which they are not in any published
  image or in a plain `npm run build`. A self-hosted openGym remains telemetry-free, as advertised.

## v1.2.7 (2026-08-18)

The muscle map answers a third question. Balance showed where the volume went and Fatigue what was
still recovering; Strength now names the exercises behind a muscle and what each one is worth in
estimated 1RM. Fatigue itself got harder to fool — a set counts for more the closer it is to your
maximum, and it can no longer creep upward across a rest week. In a session, supersets finally
behave: pair them as you go, rest once per round, and drop an exercise you have decided against.

### The muscle map, read as strength

- **A per-muscle exercise breakdown** behind the muscle card — estimated 1RM per exercise, decay
  bars, and primary/secondary tags, with a best-weight fallback for holds and carries that have no
  reps to work from. Contributed by [@Space-Hermes](https://github.com/Space-Hermes) in
  [#92](https://github.com/DuarteSantos8/openGym/pull/92),
  [#93](https://github.com/DuarteSantos8/openGym/pull/93) and
  [#94](https://github.com/DuarteSantos8/openGym/pull/94).
- **Fatigue is now intensity-weighted**, not volume alone: a set counts for more the closer it is
  to your estimated maximum. It also reads against a stable historical reference, so fatigue can no
  longer *rise* across a rest week, and bodyweight movements no longer register as zero load. A
  property probe over 108,000 comparisons runs in CI to keep it that way. Contributed by
  [@Space-Hermes](https://github.com/Space-Hermes) in
  [#55](https://github.com/DuarteSantos8/openGym/pull/55).

### In a session

- **Supersets advance properly.** Completing a set moves to the next member of the group, the
  active exercise scrolls into view, and rest starts once the whole round is done rather than after
  each set. Contributed by [@Space-Hermes](https://github.com/Space-Hermes) in
  [#80](https://github.com/DuarteSantos8/openGym/pull/80).
- **Remove an exercise from a running session**, with a superset-aware picker and a confirmation.
  Contributed by [@Space-Hermes](https://github.com/Space-Hermes) in
  [#83](https://github.com/DuarteSantos8/openGym/pull/83).
- **The Android back button closes the open sheet** instead of leaving the screen or the app
  ([#63]). Each open sheet gets its own history entry, so stacked sheets unwind one at a time.
  Contributed by [@Space-Hermes](https://github.com/Space-Hermes) in
  [#85](https://github.com/DuarteSantos8/openGym/pull/85).

### Self-hosting

- **The API service no longer has to be called `api`** ([#99]). The web image builds its nginx
  config at startup from `BACKEND`, `PORT` and `NGINX_PORT`, all defaulted to today's values, so
  existing compose files are unaffected. Reported and fixed by
  [@GAS85](https://github.com/GAS85) in [#100](https://github.com/DuarteSantos8/openGym/pull/100).
- **…and the shipped `docker-compose.yml` now actually passes those through.** The `web` service
  had no environment of its own and published a hardcoded `:80`, so setting `BACKEND` or
  `NGINX_PORT` in `.env` did nothing at all on the stock stack — the setting existed, the wiring
  did not. Both services now read `PORT` from the same place, so nginx cannot end up proxying to a
  port the API is not listening on. Defaults are unchanged, so an existing `.env` behaves exactly
  as before.
- **Health checks and OCI image labels** on both images — source, licence, version, revision and
  build date, so image tooling can tell what it is holding. Contributed by
  [@GAS85](https://github.com/GAS85) in [#98](https://github.com/DuarteSantos8/openGym/pull/98).
- **Images are published from a release, not from any tag** ([#87]). A tag that gets consolidated
  away before it becomes a release used to leave its image tags behind in the registry, where
  dependency bots read them as newer versions.

### Fixes

- **Imported warm-up sets were counted as work.** The importer marks them with `phase`, but several
  places still read the older boolean, so warm-ups from FitNotes/Strong/Hevy history inflated set
  counts, progression and the fatigue map.

[#63]: https://github.com/DuarteSantos8/openGym/issues/63
[#87]: https://github.com/DuarteSantos8/openGym/issues/87
[#99]: https://github.com/DuarteSantos8/openGym/issues/99

## v1.2.6 (2026-08-11)

The muscle map learned to answer a second question — not just where the volume went, but what is
still recovering from it. Plus: a freestyle session no longer starts from blanks, the rest timer
can reach you in another app, and a self-hosted instance can insist that everyone using it has an
account.

### The muscle map, read as recovery (#44)

- **A `Balance | Fatigue | Strength` switch on the Stats muscle card.** Balance is the map you
  already had and is untouched. Fatigue shades each muscle by how much of the recent training it
  is still carrying; Strength shades it by how long it has been since you trained it at all, with
  the weeks-since count spelled out underneath.
- **Fatigue is volume-sensitive and fades smoothly.** A hard twelve-set chest day starts near the
  top and takes about six days to read ready again; a single set barely registers and is gone in
  two. It decays continuously on a 36-hour half-life rather than expiring at a window edge, so the
  map never flips from "fatigued" to "ready" between one look and the next.
- **Strength holds for two weeks, then decays toward a floor.** A muscle you have not trained in
  months reads detrained rather than absent, which is the state that actually tells you something.
- Both views are pure functions over your existing history — no new stored data, no schema change,
  nothing sent anywhere.

### The rest timer can reach you in another app (#49)

- **A system notification when rest is over**, on top of the beep, for when you have switched to
  another tab or app mid-session. Permission is asked the first time a rest starts, and everything
  degrades quietly where notifications are unsupported or refused.
- It goes through the service worker where the browser requires that — which is most phones — and
  falls back to the direct API elsewhere. No new dependencies; the existing server push path is
  untouched.

### Rows now strain the rear delts (#51)

- **Four row variations gained rear-deltoid secondaries** — barbell, dumbbell, inverted and cable
  seated rows — so the muscle map spreads their load the way the lift actually does. The overrides
  live in a small table that survives a regeneration of the exercise dataset rather than being
  edited into the generated data.

### An instance can require an account (#42)

- **`ALLOW_GUEST=0` removes the "Continue without account" button.** Guest mode keeps everything
  in the browser and never touches the server — no account, no sync, nothing the admin dashboard
  can see — so on an instance meant for a known set of people it was a door leading nowhere
  useful, and until now there was no way to close it.
- **It also ends guest sessions that already exist.** Guests never authenticate, so there is no
  request for the server to start refusing; the switch reaches someone already inside on their
  next visit, when the app checks the config and returns them to the login screen. Their data is
  not deleted — it stays in that browser, and moves into a real profile if they create one on the
  same device.
- **A server it cannot reach is not a server that said no.** The button is only withdrawn on an
  explicit `allow_guest: false`; a failed config request, or a server too old to send the flag at
  all, leaves guest mode exactly as it was. An instance that is merely offline for a moment does
  not lock out everyone who never made an account.
- **Default is on, so nothing changes for existing instances.** Set it alongside `INVITE_ONLY=1`:
  invite-only governs who may *create a profile* and says nothing about the guest button, which
  never creates one.

### Freestyle sessions start where you left off

- **Adding an exercise to an empty workout now prefills it from the last time you trained
  it** — the same number of sets, with each row's reps and weight carried across by position.
  Cardio brings its duration and speed, a hold brings its seconds. Until now every row opened on
  the config-sheet defaults, so the first thing a freestyle session asked of you was to retype
  what you already did last week.
- **The config sheet agrees with the rows it is about to create.** It opens on the last target you
  actually trained rather than the generic default, so the set count you confirm is the set count
  you get.
- **Planned sessions are untouched.** A routine-driven workout still runs the progression logic and
  still applies its prescription; only the freestyle path — which has no prescription to apply —
  reads from history instead.

Contributed by [@Space-Hermes](https://github.com/Space-Hermes) in
[#50](https://github.com/DuarteSantos8/openGym/pull/50).

### Pair exercises into a superset mid-session (#64)

- **"Make superset with previous / next" on each exercise card.** Two exercises paired in the
  session collapse into a single *Superset* card — do them back-to-back, rest once at the end —
  with an **Unpair** button in the header. No planning ahead required; pair them when you decide
  to, in the workout.
- **Groups are any size.** Pairing the end of one group to the start of another merges them, and
  the header wording stays correct past two exercises.
- **Unpairing cleans up after itself.** A group reduced to one exercise is dissolved rather than
  left as a superset of one, and the pairing helpers never mutate the running session.
- Session-only by design: pairings drive the workout, and history stores the sets.

Contributed by [@Space-Hermes](https://github.com/Space-Hermes) in
[#64](https://github.com/DuarteSantos8/openGym/pull/64).

### The muscle map stops rewriting the catalogue (#67)

- **The curated secondary-muscle additions are now an overlay, not a mutation.** The four row
  exercises that strain the rear delts used to get that written into the shared exercise dataset
  at import time, which meant export, print and import saw a catalogue that had been edited
  underneath them. They are derived at the read points instead, so the dataset stays pristine.
- The detail sheet's tag row reads through the same overlay, so those muscles still show where
  they always did.

Contributed by [@Space-Hermes](https://github.com/Space-Hermes) in
[#67](https://github.com/DuarteSantos8/openGym/pull/67).

### Fixes

- **Exercise images and animations were blank on the routine screen** ([#79]). The media paths
  were relative, and `/plan/r/:id` is the app's only two-segment route — so the browser asked for
  `/plan/r/img/…` and got a 404 with nothing in the console to say why. Every other screen was
  fine, which is what made it look like a one-screen mystery. Reported with the root cause already
  found, by [@lemi1000](https://github.com/lemi1000).
- **Imports mapped more of what other apps export** ([#74]). Treadmill, Goblet Squat, Cycling and
  Cable Core Pallof Press arrived as *custom* exercises rather than catalogue ones — no word
  overlap could reach the names openGym stores them under. Those and their neighbours are now in
  the alias table. Already-imported history stays custom; new imports resolve. Reported by
  [@KiloOscarSix](https://github.com/KiloOscarSix).
- **A progression edge case that could loop forever** ([#60]). An entry left with nothing but
  warm-up rows seeded the set-growth loop from a warm-up, which could never satisfy its own exit
  condition. It leaves the entry alone instead. Contributed by
  [@Space-Hermes](https://github.com/Space-Hermes).
- Documented that `VITE_IMG_BASE` / `VITE_GIF_BASE` are build-time values, so setting them next to
  `docker compose` does nothing on a prebuilt image.

[#79]: https://github.com/DuarteSantos8/openGym/issues/79
[#74]: https://github.com/DuarteSantos8/openGym/issues/74
[#60]: https://github.com/DuarteSantos8/openGym/pull/60

## v1.2.5 (2026-08-04)

Nothing in the app itself changed. This release adds an optional side door: a small server that
lets an AI assistant you already run — Claude Desktop, Cursor, Cline — answer questions about
your own training, off the same files your instance already writes. If you don't use one, this
release is invisible to you.

### Ask an AI about your training, without the data leaving your box (#19)

- **An MCP server (`mcp/`)** — opt-in, read-only, and not part of the Docker build. Your LLM
  client spawns it as a local process, it reads `./data` directly, and it exits when the client
  disconnects. No new container, no extra auth on the api, no third-party service, nothing over
  the network. *"What did I bench last week?", "what's my estimated 1RM on deadlift?", "which
  muscles have I been neglecting?"*
- **The answers match the Stats screen because they are the same numbers.** The server calls the
  very functions in `frontend/src/lib/` the app already computes with, rather than reimplementing
  them. Eight tools: routines, the week plan, workouts, one session in detail, body weight,
  estimated 1RM and muscle balance.
- **Read-only on purpose.** Logging a workout from an assistant needs a long-lived token the api
  does not have yet, plus a lock against the web UI's read-modify-write. Until both exist, the
  server answers questions and does nothing else. It never reads passkey material, VAPID keys or
  session state — only the profile it was pointed at.
- `docker-compose.yml` is untouched and nothing new enters the image, so an instance that ignores
  this ships exactly what it shipped before. Setup is in [mcp/README.md](mcp/README.md).

### Under the hood

- The pure half of `i18n.js` — the language state, the constants, the readers — moved into
  `i18n-core.js`, so the helpers under `frontend/src/lib/` can be loaded by a plain Node process
  and not only by Vite. `i18n.js` keeps the Vite-only parts (the locale-pack loader, the React
  hook) and re-exports the rest, so nothing that imports it had to change.
- The shared lib modules that only need `t` now take it from the core directly. A Vite-only
  import inside a shared module is invisible under vitest, which transforms it, and fatal to the
  MCP server, which does not — so the shared half stays clear of the bundler half by
  construction rather than by remembering to.
- `npm run check:node-loadable` in `mcp/` walks the server's import graph under a bare `node`,
  which is the one thing the test suite cannot do from inside Vite. CI runs it, alongside the
  MCP tests — neither had ever run there before.

The MCP server was contributed by [@Pengboi](https://github.com/Pengboi) — the first feature in
openGym written by someone other than me. Thank you.

## v1.2.4 (2026-08-01)

The effort ratings you have been recording since v1.2.3 now answer questions, and bodyweight
training stops being treated as barbell training with the weight left at zero. Plus: creating a
profile from Settings works on an invite-only instance, which it never has.

### The effort ratings, read back as statistics

v1.2.3 let you rate how hard a set was. Nothing then read that rating back — it lived in the set
label and nowhere else. Stats now answers the question the number was recorded for.

- **An Effort card in Stats** over 30d / 90d / 1Y / all time: average effort, the share of sets
  taken close to failure, and — always alongside them — how much of your training was rated at
  all. Rating is optional and off by default, so a partly rated history is normal; an average
  without its denominator would quietly speak for sets you never rated.
- **Week by week.** The weekly average with that week's set count in the tooltip, because the
  pair is the reading: volume up with effort up is fatigue accumulating, volume up with effort
  flat is the adaptation you were training for. Weeks resting on a single rated set are dropped
  rather than drawn.
- **Where the sets land.** The spread across the scale, not just the middle of it. Half your sets
  at failure and half in warm-up territory average out to a healthy-looking number; this is the
  chart that shows it.
- **Hard-sets mode on the muscle map.** The same body diagram, counting only sets taken near
  failure — "where did the stimulus go" rather than "where did the volume go". A muscle can lead
  on set count and still never be trained hard.
- **Effort on the exercise curve.** Each session's dot on the top-set chart fills in as less is
  left in the tank, so the same weight moved with more in reserve stops reading as a flat line.
  Exercises with enough ratings also get an Effort curve of their own.
- **One history, whichever scale you use.** Everything aggregates internally in RIR and converts
  back for display, so a history that mixes your own RIR logs with imported RPE averages as one
  series instead of two half-empty ones. RIR charts count downward on the axis, so harder sets
  sit higher.
- Translated into all 12 UI languages.

### Bodyweight training, logged the way it is done

A push-up has no weight to type, and the app asked for one anyway — every set, on a quarter of
the catalogue. Three reports (#31, #32, #33) turned out to be the same gap: the app assumed
progress lived in the load. It doesn't, for the exercises most people actually start with.

- **Exercises know they are bodyweight.** Seeded from the equipment the dataset already
  records, so push-ups, pull-ups, dips and 300-odd others arrive marked. The weight column is
  not shown, the set row is one stepper instead of two, and the "confirm your working weight"
  prompt at the end of an exercise stops asking about a weight that was never there. (#32)
- **Added weight when there is any.** A dip belt or a weighted vest is entered once in the
  exercise settings and reads as an addition — "+10 × 8", not "10×8" — everywhere it is shown
  back. With load on the belt the normal progression rules take over again, because now there
  is something to add.
- **Reps and sets are the progression.** Clean session, one more rep. Set a top of the range
  and reaching it adds a set and starts the reps over instead of climbing forever; at six sets
  it says what it should have said all along, which is that it is time for weight or a harder
  variation. No ceiling set keeps the old behaviour exactly. (#33)
- **Reps per side.** For lunges, single-arm rows and every other unilateral movement. You
  log what you did — 16, the total — and the app shows the split, "8 per side", so the set in
  front of you is unambiguous without the rep count meaning one thing here and another there.
  The target steps in twos, 16 → 18 → 20, because half of an odd total is a rep one side never
  gets. (#31)
- Both settings travel with a shared plan, and are written to a plan file only when they
  disagree with the catalogue — every existing plan, workout and backup is read unchanged and
  none of it needs migrating.
- Translated into all 12 UI languages.

### Fixed

- **Creating a profile from Settings on an invite-only instance.** The sign-in screen asks for
  the invite code when the server needs one; the same registration reached from Settings never
  did, so it was refused with nothing on screen explaining why. It now asks on the same terms.
- **A long value no longer runs through its own label** in a settings row — "Follow the routine
  (Linear progression)" overlapped "Rule" rather than shortening itself.

## v1.2.3 (2026-07-31)

How hard a set was, in whichever of the two scales you already think in — and the ratings your
old app recorded come across with the rest of your history. Plus: the phone stops locking itself
mid-workout, the rest timer can hand time back as well as take it, and Settings is grouped by
what each thing actually affects.

### The screen stays on while you train

- **Keep screen awake — Settings → *During a workout*, on by default.** Locking, unlocking
  and finding your place again between every set was the single most annoying thing about
  logging on a phone. The screen now stays lit for as long as a workout is running and lets go
  the moment you finish it, so nothing is held while you are not training.
- **It survives a tab switch.** Browsers release the lock whenever the page stops being visible,
  which is exactly what happens when you glance at a message. The lock is taken again each time
  the app comes back, rather than dying the first time you look away.
- **It follows the workout, not the screen you are on.** Checking Stats mid-session keeps the
  screen awake.
- **Where it isn't available, it says so.** iOS grants no wake lock in Low Power Mode, and older
  browsers have no Wake Lock API at all — the first is silent, the second shows the row disabled
  rather than offering a switch that does nothing. Needs HTTPS, like every other modern browser
  capability.

### Rest timer: take 15 seconds off, too

- **A −15s button next to +15s.** The timer could only ever be extended or skipped outright;
  now it goes both ways. Taking off more than is left finishes the rest rather than counting
  into the negative — the same thing Skip does.
- **Rearranged so three controls fit.** The clock and the progress bar take the top row and the
  controls sit underneath: −15 and +15 together in number-line order, Skip pushed to the far
  edge so the button that ends the rest is not next to the one you tap to buy more time. On a
  wide screen it stays on one line. Tap targets are bigger than they were.
- **The bar is nearly opaque.** The set rows underneath were reading through it and making the
  clock hard to pick out.

### Settings, grouped by what it affects

- **General** (language, units) · **During a workout** (rest timer, keep screen awake, sounds,
  effort per set) · **Notifications** · **Appearance** (theme, body diagram, accent) · **Data**.
- The old grouping mixed axes: "Units & timer" put a display preference next to two workout
  behaviours, language sat under Appearance, and *Load starter plan* was buried between the
  backup actions and the destructive reset. Data now reads in the order you would use it — fill
  the plan, bring history over from another app, restore a backup, export one, wipe everything.
- Nothing was removed and no setting changed its meaning.

### Effort per set: RIR or RPE (#21)

- **A third column on a working set, off by default.** Settings → *Effort per set* switches
  it between **Off**, **RIR** and **RPE**. It only appears on weighted rep sets: a plank or a
  treadmill row has nowhere to put it.
- **Two names for the same judgement.** RIR counts the reps you left in the tank; RPE reads the
  same effort off a 10-point scale, so RPE ≈ 10 − RIR. The setting has an (i) that lays the two
  scales side by side in a conversion table rather than explaining them in a paragraph.
- **Each set keeps the scale it was logged with.** Switching the setting changes what new sets
  ask for and nothing else — history is never silently rewritten, and a set logged as RIR 2
  still reads back as RIR 2 years later.
- **An unrated set stays unrated.** Blank and 0 are different things: RIR 0 says the set went to
  failure. So `−` on an untouched cell leaves it empty, `+` starts at the bottom of the scale
  and walks up in even steps, and stepping back off the bottom clears the cell again — a mistap
  is always undoable.
- **Nothing else reads the value.** Progression rules and estimated 1RM are unaffected; the
  rating is yours to look at, not an input to the maths.
- Upgrading keeps the column you had: a profile still carrying the old `showRir` flag — from
  this device, a sync, or a backup restored later — comes across as RIR.

### Import brings your ratings with it

- **The RPE Hevy and Strong export is no longer dropped.** An `RPE` column is read into the
  set, as is an `RIR` column if a file has one, and the import summary says how many sets
  arrived with a rating — plus where to switch the column on if it's off.
- A blank cell stays unrated rather than becoming 0. A written-out `0` counts as a rating on the
  RIR scale (a set to failure) but not on RPE, which starts at 1 — apps write 0 there to mean
  "nothing here", and reading it as an effort would stamp one on every unrated set in the file.
- Ratings above the scale are capped instead of thrown away, and junk in the column is ignored
  without losing the set.
- Backups already carried both fields and the setting, since a backup is the whole state — there
  are now tests pinning that, so it can't quietly stop being true.

## v1.2.2 (2026-07-25)

Training that moves on its own: an exercise can now be logged by time instead of reps, the
next weight follows a progression rule you choose rather than a single hard-coded hint, and
every lift carries an estimated 1RM. Plus a standalone mobile app, a shareable plan, and an
importer for your history from other apps.

### Timed sets and a timer for the set itself (#16)

- **Reps or time, per exercise.** Planks, hangs, wall sits, dead hangs and loaded
  carries no longer have to be filed under cardio to be timed. Each exercise in a routine
  picks its own mode, and a timed set can still carry weight for a weighted plank or a
  farmer's walk.
- ▶️ **A work timer, separate from the rest timer.** Start a timed set and it counts the
  hold down, beeping and buzzing at zero exactly as the rest timer does, then checks the
  set off itself. The two timers can never run at once — they mean opposite things.
- Finishing a hold early logs **the time you actually held**, not the target. A 38-second
  hold against a 45-second target is recorded as 38 seconds.
- The mode travels everywhere it should: routine editor, workout, history, exercise
  statistics (timed exercises chart their longest hold), the printable plan and the shared
  plan file.
- Plans made before this release are read exactly as they always were — nothing to migrate.

### Progression rules you can read (#17)

- **Pick a rule per routine, override it per exercise.** Linear progression, **Greyskull
  LP** (two straight sets plus an AMRAP final set, with double jumps and a 10 % reset),
  double progression through a rep range, or adding time for timed work. Or none at all.
- **Every target explains itself.** "Every rep last time — 2.5 kg more." "Missed reps
  3 sessions running — reset to 55 kg and work back up." The rule is visible before you
  train, not after.
- The session opens with the right weights already in the rows, instead of suggesting them
  once you are standing at the bar.
- **A bad session can't look like a good one.** Short reps count as a miss even when you
  checked the set off; a set you never checked counts as a miss because you did not do it.
  Nothing advances the load on a session that fell apart.
- Stalls and deloads are worked out from your log every time they are needed. Nothing is
  written back into a finished workout and no counters are stored, so fixing a mistyped set
  immediately produces the right next target.
- Lower-body lifts step up in larger jumps than upper-body ones by default, and any
  exercise can set its own step.
- Bodyweight exercises progress in **reps**, because there is no load to add to a push-up
  and no load to take off it either.

### Estimated 1RM (#18)

- **An estimated one-rep max for every lift**, in the exercise progress card (with its
  own curve you can switch to) and in the exercise detail sheet.
- It always names the set it came from — "from 90 kg × 5 on 15 Jul" — because an estimate
  off a heavy triple and one off a set of ten are very different claims.
- **A calculator** for a set you have not done yet, so the number is reachable before
  there is any history.
- Epley by default, and it **refuses to guess above 12 reps**, where the common formulas
  disagree by double digits.
- A new best estimate is reported at the end of a workout separately from a weight PR —
  same weight for more reps is real progress, but it is not a heavier lift.

### Share a plan

- **Send someone your plan.** Plan → *Share your plan* writes a small file with your
  routines, the week schedule and any custom exercises they use — and nothing else. No
  workouts, no weigh-ins, no settings.
- Importing **merges**: shared routines arrive as new ones with fresh ids, custom exercises
  are matched by name so they are not duplicated, and your own plan is never overwritten.
  Taking the week schedule with it is optional.
- **A printable plan** (Save as PDF) laid out so a single exercise never breaks across
  a page.

### Fixes

- A shared plan file naming an exercise this build doesn't have can no longer take the app
  down. Unknown ids are dropped on import, anything that slips through renders as a
  placeholder you can delete, and an error boundary around the screens means a bad state is
  recoverable by switching tabs instead of reloading.
- Importing from another app converts weights **per row**, not per file. FitNotes writes the
  unit on each set, so a mixed export used to land 185 lb as 185 kg.
- Numbers follow the UI language instead of a hardcoded locale, which was putting Swiss
  apostrophes ("7'535 kg") in front of everyone. Volume stays in your own unit rather than
  switching to tonnes, which was wrong for pound profiles.
- Taking over a week schedule from a shared plan now really replaces Monday–Sunday instead
  of only the days the shared file happened to fill.
- The body-weight slider's ceiling follows your unit (300 kg / 660 lb).
- "Best: 85 Kg" is capitalised correctly again.

### One codebase, two flavors

openGym is also a standalone mobile app — and it ships as a direct APK download, not
through app stores.

- **Standalone mobile app.** The same frontend now also builds as a native iPhone /
  Android app (Capacitor) — the install-and-done flavor of openGym: no account, no server,
  no sync. Everything stays on the phone.
  - State is mirrored into a file in the app's private storage on every change, so your
    log survives even when the OS evicts WebView storage (iOS does).
  - The workout-day reminder becomes a **native notification** scheduled on the weekdays
    your plan actually has a routine — no push server involved.
  - Backups go out through the OS **share sheet** (Files, AirDrop, mail…).
  - Exercise images/animations load from the same CDN as the live demo.
  - `npm run build:mobile`, then open `android/` in Android Studio or `ios/` in Xcode —
    see **docs/MOBILE.md**. `NOTICE.md` now carries an AGPL §7 app-store exception.
- **Android APK, no Play Store.** The official build is a signed, sideloadable APK
  (~4.5 MB) from [opengym.duarte-santos.ch](https://opengym.duarte-santos.ch) — deliberately
  store-free. docs/MOBILE.md covers building and signing your own.
- **iOS reality check.** Apple permits no installs outside the App Store, so there is no
  iOS download; the docs explain the free options (self-hosted PWA on the home screen, or
  running the native app onto your own iPhone from Xcode).

- **Import your history from another app.** Settings → Data → *Import from another app*
  reads an export from **FitNotes** (both the Android and the FitNotes 2 iOS format),
  **Strong** and **Hevy**, and pulls body-weight history out of an **Apple Health** export.
  Anything else with a date, an exercise name and weight/reps columns is read too.
  - Every row becomes a set, grouped into workouts by date, so your history arrives with
    its real dates rather than as one lump. Hevy and Strong also carry session length, so
    the activity heatmap fills in properly.
  - Exercise names are matched against the 1,324-exercise library — parenthetical
    qualifiers like "(Barbell)" and shorthand like BB/DB are normalised, and a curated
    table covers the plain names people actually log ("Bench Press", "Squat", "RDL").
    Where a name is genuinely ambiguous it is *not* guessed at: it becomes one of your own
    exercises instead, because filing years of training under the wrong lift is worse than
    an unmatched name you can see and fix.
  - A summary shows what will happen — workouts, sets, how many exercises matched, which
    ones didn't, and whether weights need converting — before anything is written.
  - Importing is idempotent: days you already have data for are left alone, so running it
    twice, or importing from two apps, never duplicates a workout.

## v1.2.1 (2026-07-23)

A muscle map across the app, and a live demo you can try without installing anything.

- **Muscle map.** Three places now show which muscles your training actually reaches, drawn on a
  front-and-back body diagram shaded like the activity heatmap — more accent means more work.
  - **Stats → Muscle balance** aggregates a week, 30 days, 90 days or everything, lists your
    hardest-worked muscles with their set counts, and names the ones that got *nothing* in that
    period. That last list is the point of the card: the gaps are what you'd otherwise never notice.
    Tap any muscle to read its name and volume.
  - **Routine editor** previews what a session hits as you build it, so a hole in the plan shows up
    before you train around it for a month.
  - **The finish screen** shows what you just trained.
  - Load is counted in *effective sets* — a set counts fully for the exercise's target muscle and
    partially for its supporting ones — not in kilograms, because 100 kg of leg press and 12 kg of
    lateral raise say nothing about which muscle worked harder. Shading is relative within the
    period you're looking at, so the map always reads as a balance rather than an absolute.
  - Settings → Appearance → **Body diagram** switches between a male and female figure.
  - The exercise dataset spells muscles inconsistently ("delts", "deltoids" and "shoulders" are one
    muscle); all 50 spellings it uses are normalised onto the 18 the diagram can draw. Custom
    exercises, which only carry a body part, fall back to it. The geometry is ~90 kB and loads on
    demand, so the initial bundle is unchanged.
- **Fixed: finishing a workout from its last exercise could blank the whole app.** The
  per-exercise weight sheet read the running workout without checking it was still there, and
  finishing clears it while that sheet is still on screen.
- ▶️ **Live demo** at [duartesantos8.github.io/openGym](https://duartesantos8.github.io/openGym/) —
  a browser-only build (`VITE_DEMO=1`) published to GitHub Pages on every push to `main`. It boots
  into guest mode with a seeded example profile (12 weeks of Push/Pull/Legs, weigh-ins, PRs) so
  every screen has something to show, and it never talks to a server. Passkeys, sync and the admin
  dashboard stay exclusive to self-hosted instances, which is where the backend lives.
- Builds can point the exercise media elsewhere via `VITE_IMG_BASE` / `VITE_GIF_BASE` — the demo
  serves the ~140 MB dataset from a CDN instead of shipping it. The default (`img/` and `gif/` next
  to the app) is unchanged.

## v1.2.0 (2026-07-23)

A complete visual redesign. Same app, same data — every screen redrawn.

### A designed interface, not an assembled one

- **Rebuilt design system.** One type scale carrying hierarchy through size instead of making
  everything bold, a neutral surface ramp instead of saturated blue-greys, hairline separators
  instead of outlined boxes, and motion that acknowledges a press rather than animating for
  decoration. Light and dark are both first-class, and the eight accent colours now pick their
  label colour by measured contrast — the default green in light mode was failing WCAG AA on
  every primary button before.
- **A hand-drawn icon set** (77 icons, single stroke weight, drawn on one 24×24 grid) replaces
  every emoji in the interface. Emoji render differently on each platform, sit on their own
  baseline and can't take a theme colour, which is what made the old UI feel stitched together.
  Icons inherit the surrounding text colour and optical size.
- **Routine icons.** Picking an icon for a routine now offers a grouped set — strength,
  equipment, cardio, recovery — instead of an emoji keyboard. Routines you already made keep
  their look: the old emoji are mapped forward automatically, so nothing to migrate and nothing
  to redo.
- ▶️ **New tab bar** with a raised Start button that turns into a pulsing orange Resume while a
  workout is running.
- **Home reads as a plan for today** — week strip, today's session as one tappable row, body
  weight, and your streak.

### Charts

- **Axis labels, gridlines and the target-weight line are visible again** in dark mode. They
  were painted with colour variables that no longer existed, which silently fell back to black
  on black — and to no stroke at all for the lines.
- **The hover readout stays on screen.** It used to be positioned with a fixed offset that
  assumed one label width, so the first and last point pushed it under the chart's clip; it's now
  placed from its measured size and kept inside the frame, dropping below the point when the
  point sits high enough that the label would cover the value it reports.
- **It also goes away again** — moving off the chart now clears the readout, crosshair and
  marker, which previously stayed until you hovered somewhere else.

## v1.1.3 (2026-07-22)

Admin dashboard for self-hosters (opt-in — off by default), equipment filtering, and
workout-screen fixes.

### Admin dashboard

- **Admin dashboard** (Settings → Admin dashboard) for whoever runs the instance: a users
  overview with workout counts and last-active times, plus a per-user drill-down into their full
  workout history and body-weight log.
- **Live "training now"** — see who's mid-workout in real time, with their current exercise and
  set progress, updated by a lightweight heartbeat while a workout is on screen.
- **Disable / enable accounts** — a disabled account is signed out and locked out everywhere
  until you re-enable it.
- **Invite-only signup** (optional) — require an invite code to create a profile; generate and
  revoke codes from the dashboard. Existing accounts are unaffected.
- Configured via environment: `ADMIN_UIDS` (comma-separated user ids who are admins) and
  `INVITE_ONLY=1`; both default off, so a fresh instance stays open with no admin. See
  `.env.example`. Admin access is gated by your passkey and enforced server-side.

### Exercises & workout

- **Filter exercises by equipment** (#6). A second filter row under the body parts lets you
  narrow the list to what you actually have — body weight, dumbbell, barbell, cable, band, and so
  on — in both the Exercises library and the exercise picker. The options adapt to what you've
  already selected and are ordered by how many exercises use them, so every combination on screen
  has results behind it and the row stays short. Building a bodyweight-only plan is now two taps
  per body part.
- **Minimize the exercise animation during a workout** (#12). A ⤡ Minimize / ⤢ Expand button
  on the animation shrinks it to a thin strip so the set rows sit right under your thumb — no more
  scrolling past a big GIF to tick off a set. Your choice is remembered and applied to every
  exercise and future workout until you change it, so you set it once. Tapping the animation still
  pauses/plays it as before.
- **Fixed: the rest timer froze at 0:01** (#14) instead of counting down to the end. It also
  meant the timer could only be cleared with Skip, and a redundant "rest over" push notification
  could still fire.

## v1.1.2 (2026-07-22)

Custom exercises, full localization, and input fixes.

### Custom exercises (#11)

- **Create your own exercise** from the exercise picker or the Exercises tab: a name and a
  body part is all it takes. Your search text is pre-filled as the name, so "no match" flows
  straight into "create it".
- **Optional description** — setup, cues, anything you want to remember. It shows on the
  exercise's detail and config sheets (where a built-in exercise would show its animation),
  and it's searchable, so you can find your own exercises by their cues too.
- Custom exercises behave like built-in ones everywhere — routines, supersets, workout
  logging, weight suggestions, PRs, stats and history. The animation stays blank by design.
- Pick the *cardio* body part and it logs time + speed instead of weight × reps, like the
  built-in cardio exercises.
- Edit (rename, change body part or description) or delete your custom exercises — from
  their detail sheet in the Exercises tab, or straight from the exercise inside a routine via
  "Edit or delete this exercise". Deleting removes them from your routines; already-logged
  workouts keep their sets and still show the exercise name. (The routine sheet's old "Remove
  exercise" button is now labelled "Remove from routine", so the two are no longer confusable.)

### Localization (#7)

- **12 UI languages**: English, Deutsch, Español, Français, Italiano, Português, Polski,
  Türkçe, Русский, 中文, 한국어, हिन्दी. Pick yours under Settings → Appearance → Language;
  the choice syncs with your profile like the theme does.
- **Localized exercise instructions** for 10 of those languages (all except German and
  Portuguese, which the upstream dataset doesn't cover yet — those fall back to English),
  covering all 1,324 exercises. Body-part filters, equipment and muscle tags are translated
  too; exercise *names* stay English (upstream limitation). Custom exercises are translated too.
- Dates, weekday and month labels follow the selected language.
- Zero cost when unused: the app still ships English-only by default. Each UI language is a
  ~7 kB chunk and each instruction pack ~80–120 kB (gzipped), downloaded only when you switch —
  the initial bundle size is unchanged.
- New `scripts/build-instructions.mjs` regenerates the instruction packs from the upstream
  dataset; translations live in `frontend/src/locales/` (PRs welcome — it's one flat
  English-string → translation map per language).
- Known gaps: push notification texts (sent by the server) and plural forms in some languages
  are approximated; happy to take corrections from native speakers.

### Fixes

- ⌨️ Weight and other numeric fields now accept a comma as decimal separator ("33,5") — iOS
  decimal keyboards in many locales only offer a comma, which previously reset the field to 0.
  Partial input like "33," no longer snaps to 0 while typing. (#13)
- Fixed the exercise-config sheet (Sets / Reps / Weight, and the cardio variant) overflowing the
  screen edge on narrow phones — the Weight stepper was clipped and could make the whole page pan
  sideways in iOS Safari. Steppers now shrink to fit the viewport. (#10)
- Added a global horizontal-overflow guard so a single too-wide element can no longer knock the
  page layout off-scale.

## v1.1.1 (2026-07-21)

Reliability fixes for the push notifications shipped in v1.1.0, found through live testing:

- Workout day reminder now fires by each user's own browser-detected timezone instead of a
  single server-wide one — works correctly regardless of where the server runs, and follows you
  automatically if you travel.
- Settings changes (like the reminder time) are flushed to the server immediately when the tab
  backgrounds or closes, instead of relying solely on a 1.5s debounce that could get cut short.
- Reminder check tightened from a 60s to a 10s interval, and pushes are now marked
  `urgency: 'high'` — cuts avoidable delay on top of it, though delivery time is ultimately up to
  Apple/Google's push relay.
- Push send failures are now logged instead of silently swallowed.

## v1.1.0 (2026-07-21)

- Prebuilt Docker images published to `ghcr.io/duartesantos8/opengym-{api,web}` (amd64 + arm64)
  via GitHub Actions, so self-hosting no longer requires building from source. `docker compose pull`
  grabs them; `docker compose up -d --build` still builds locally if you'd rather.
- Push notifications: rest-timer-over alert (fires even if the app is closed) and an optional
  daily reminder on days you have a workout planned but haven't logged one yet. Opt in per-profile
  in Settings — requires a signed-in passkey profile. Backend gains one dependency (`web-push`);
  VAPID keys are generated on first run.
- Fixed the rest timer stalling when the tab/app is backgrounded — it's now anchored to a real
  timestamp instead of a plain per-second counter, so it stays accurate after you come back.

## v1.0.0 (2026-07-20)

First public release. A complete, self-hostable gym & body-weight tracker.

**Highlights**
- Body-weight tracking with an interactive chart + goal line
- Weekly routine planner over 1,324 exercises with animated demos
- ▶️ Guided workouts: body-weight check-in, pre-filled weights, rest timer, PR detection, per-exercise weight tracking
- Supersets and cardio (time + speed) logging
- Per-day rescheduling without touching your weekly plan
- GitHub-style activity heatmap (by time trained)
- Passkey (WebAuthn) login with per-profile data that syncs across devices
- Light/dark themes + 8 accent colors, synced to your profile
- JSON export/import, guest mode, PWA install, no telemetry

**Stack**
- React 19 + Vite (React Router, Zustand)
- Node backend, no framework, single dependency (`@simplewebauthn/server`), JSON-file storage
- nginx + multi-stage Docker so `docker compose up` builds and serves everything

**Notes**
- Exercise media (~140 MB) is fetched from [hasaneyldrm/exercises-dataset](https://github.com/hasaneyldrm/exercises-dataset) on first run.
- Licensed under GNU AGPL v3.0.
