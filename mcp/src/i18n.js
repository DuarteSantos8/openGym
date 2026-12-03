// MCP-owned copy. Locale selection is intentionally independent of the browser's i18n runtime.
// OPENGYM_LOCALE accepts a language tag; unknown or missing locales keep the English contract.
const EN = {
  tool_list_routines: "List the workout routines saved in the user's openGym profile (the same list the Plan screen shows). Each routine is a named set of exercises with set/rep targets. Use this to discover the plan structure before diving into a specific routine or today's workout.",
  tool_get_routine: "Get the full exercise list for a single routine (the same view the routine editor shows). Returns mode (reps/time/cardio); cardio includes `minutes`, `speed` in `speed_unit` (canonical kmh), and `incline` when set; also set/rep/weight targets (a `pyramid` list of per-set rep targets, 'max' meaning as many reps as possible, when the exercise uses pyramid sets, with `pyramid_rest_sec` and `pyramid_weight` per set where planned, 0 meaning the exercise's rest or last time's weight), superset links, any per-exercise custom increment or Epley deload factor, and each exercise's own rest in seconds (absent means it inherits the global rest timer). Use routine_id from list_routines.",
  tool_get_week_plan: 'Show the user\'s training plan. `days` is the authoritative answer to "what is planned when": the next seven dates from today with the routines planned for each (a date can hold several — a combined day) and how each was decided: a coach-week session ("coach"), a session the user pinned to that date ("pinned"), a one-off routine override ("override"), a "rest" override ("rest_override"), the weekday plan ("weekday") or nothing ("rest"). `coach_week` is the current coach week when one is running (a week written by an external planner through the API, never by the app): its sessions are done IN ORDER on whatever days the user trains (no weekday attached), the first undone one is today\'s session, a session can be pinned to a date, and `waiting` means the week starts on `starts_on`. `weekdays` is the user\'s own weekly plan keyed by JS getDay() (Sunday=0 … Saturday=6, the openGym state convention) — in a coach week it holds only the routines the user planned themselves, which ride along beside the coach-week session.',
  tool_list_workouts: 'List recent finished workouts, newest first. Each item summarises the date, exercise count, sets done / planned, total volume (in the user\'s unit), duration and whether PRs were set. Use this before drilling into a specific date with get_workout.',
  tool_get_workout: 'Get the full breakdown of one workout: every exercise, its mode (reps/time/cardio), the target, and per-set labels (e.g. "5 @ 60 kg", "1:30 · 20 kg"), and form_videos: how many sets the user filmed (a count only; the videos are never shared). Identify it by workout_id (from list_workouts) or by date. Use list_workouts first if you don\'t know either.',
  tool_get_bodyweight: 'Get the body-weight log: one entry per day, chronological, with the day\'s weight, current goal, deltas vs goal (signed positive = above goal), and a latest summary. A day can hold several weigh-ins: each entry lists them under `readings` with their local time (HH:MM, null when unknown), and the day\'s `weight` is the one the profile\'s daily-value setting picks (`daily_value`: first = morning, avg = average of the day, last). Useful for "am I trending toward my weight goal?" questions.',
  tool_estimate_1rm: 'Estimate one-rep max using Epley, Brzycki or Lombardi formulas. If an exercise_id is given, returns the all-time best estimate for that exercise with the source set (weight × reps + date) and the trend across history. If no exercise_id is given, returns a PR table across all reps-mode exercises (sorted highest first). Refuses to guess above {cap} reps — above that, formulas diverge past 10% and "work capacity" is read instead of "maximal strength".',
  tool_muscle_balance: 'Show which muscles the user has trained in a period, ranked by "effective sets" (volume in kg is intentionally not used — 100 kg leg press vs 12 kg lateral raise say nothing about which muscle worked harder). Reports worked muscles with a 0-4 relative level (1 = some work, 4 = most worked) and the muscles trained zero times in that period — useful for "what am I neglecting?" questions. Give `period` for a window ending today, or `from` and/or `to` for any dates, e.g. last month or the week before a deload.',
  tool_preview_session: 'Preview the session a routine will actually open with — the numbers the user will see after the progression policy and their training history have overridden the routine\'s own targets. This is NOT the same as get_routine: a routine storing "squat 3x8 @ 60kg" can open at 75kg because the policy progressed or deloaded from that routine\'s last logged session. The reps are the routine\'s own unless a policy that moves reps moved them, or the profile starts planned sessions from the last session (starts_from). Always call this (not get_routine) before telling someone what weight they are about to lift, or before judging whether an edit to a routine had any effect. Returns, per exercise, the planned target, the policy\'s decision and its stated reason, the opening set rows, and where each number came from. Defaults to today\'s scheduled routine.',
  arg_from_workouts: 'Inclusive start date YYYY-MM-DD. Defaults to no lower bound (list most recent).',
  arg_from_bodyweight: 'Inclusive start date YYYY-MM-DD.',
  arg_to: 'Inclusive end date YYYY-MM-DD. Defaults to today.',
  arg_workout_limit: 'Max items to return. Defaults to 25.',
  arg_workout_date: 'The workout date as YYYY-MM-DD. If two sessions share that date, the answer lists them instead and asks for a workout_id.',
  arg_workout_id: 'The id from list_workouts. Preferred: it names one session even on a day with two.',
  arg_estimate_exercise: 'An exercise id from list_routines or get_workout entries. If omitted, returns a full PR table.',
  arg_formula: 'Formula to use. Defaults to {formula}.',
  arg_period: 'window ending today: last 7 days, last 30 days, or all-time. Not with from/to.',
  arg_preview_routine: 'Routine to preview. Defaults to the routine scheduled for `date`.',
  arg_preview_date: 'Date the session would be started on, YYYY-MM-DD. Affects which routine is scheduled and any one-off day override. Defaults to today.',
  date_format: 'must be YYYY-MM-DD',
  invalid_date: 'not a date the calendar has (YYYY-MM-DD)',
  invalid_uid: 'OPENGYM_UID is invalid. Check the server configuration.',
  missing_data_dir: 'The openGym data directory is unavailable. Check OPENGYM_DATA and the server configuration.',
  no_state: 'no synced state yet — sign in at least once from a device so the openGym api can save a state file for this profile',
  no_routine: 'no routine with id {id}',
  no_workout_id: 'no workout with id {id}',
  no_workout_date: 'no workout on {date}',
  need_workout_selector: 'get_workout needs either workout_id or date',
  ambiguous_workouts: '{count} workouts were logged on {date} — call get_workout again with one of these workout_id values.',
  no_routine_scheduled: 'no routine is scheduled for this date (rest day)',
  estimate_note: 'Estimates use the {formula} formula. Cap at {cap} reps applies; r=1 is treated as the measurement, not an estimate.',
  no_qualifying_sets: 'This exercise has logged sets, but none of them qualify: every set was above the {cap}-rep cap, or carried no weight. That is not the same as never having trained it.',
  unknown_exercise: 'No exercise with id {id} exists — not in the catalogue, not among this profile\'s custom exercises, and nothing is logged against it. Check the id against list_routines or a get_workout entry.',
  no_completed_sets: 'No completed sets logged for this exercise.',
  weekday_names: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  policy_names: { off: 'No automatic progression', linear: 'Linear progression', greyskull: 'Greyskull LP', double: 'Double progression', triple: 'Triple progression', time: 'Add time' },
  source_programme: "the running programme's %1RM target for this week, from the best estimated 1RM",
  source_progression: 'the progression policy overrode the routine',
  source_confirmed_weight: 'your confirmed working weight for this exercise',
  source_last_session: 'carried over from the last time this routine had this exercise (or any routine, if this one never has)',
  source_routine_plan: "the routine's own target",
  muscle_names: {},
  tool_get_measurements: 'Get the body measurements logged on the Measurements screen: one entry per day, oldest first, with the fields measured that day (a field not measured is absent, never 0) and the day\'s note, plus `change` per field between its first and last reading in the window and the `latest` entry. Built-in fields use these keys: {keys}; `labels` names every field returned. A custom field is keyed `other:<id>`. `units` says what each value is in, always the stored unit: lengths in cm, masses in kg, body fat in %, blood pressure in mmHg, pulse in bpm, null for a custom field without a unit. Convert for the user if their profile shows inches or pounds.',
  arg_measurement_fields: 'Only these fields, by key ("waist", "other:ab12") or by name ("Waist"). Defaults to every field with a reading in the window.',
  arg_from_balance: 'Inclusive start date YYYY-MM-DD of a window of dates, instead of `period`. Omit with `to` for everything up to `to`.',
  arg_to_balance: 'Inclusive end date YYYY-MM-DD of a window of dates, instead of `period`. Defaults to today when `from` is given.',
  balance_period_or_dates: 'give period or from/to, not both',
  balance_needs_window: 'muscle_balance needs period, or from and/or to',
  from_after_to: 'from ({from}) is after to ({to})',
  no_measurements: 'no measurements logged in this window',
}

export function localeCode() {
  return 'en'
}

export function t(key, params = {}) {
  let value = EN[key] ?? key
  if (Array.isArray(value)) return value
  if (value && typeof value === 'object') return value
  return String(value).replace(/\{(\w+)\}/g, (match, name) => params[name] ?? match)
}
