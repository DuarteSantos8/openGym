/* The published standards the strength ranks grade against (docs/SOCIAL.md, "Where the numbers
 * come from"). Pure data and a few helpers, no node imports: the app imports it too.
 *
 * STRENGTH LEVEL. Most rows come from strengthlevel.com/strength-standards/<slug>/kg, the "by
 * bodyweight" tables (one-rep maxes or reps from tens of millions of logged lifts; Beginner is
 * stronger than about 5% of lifters, Novice 20%, Intermediate 50%, Advanced 80%, Elite 95%). Each
 * row is the table's line at the reference body weight, a man of 80 kg and a woman of 60 kg,
 * read on 7 December 2026: [Beginner, Novice, Intermediate, Advanced, Elite]. Dumbbell rows are
 * per dumbbell, as Strength Level gives them (a goblet squat is one bell).
 *
 * BODY WEIGHT. Strength does not grow in step with body weight: in the same tables a heavier lifter
 * needs a lower multiple of their weight for the same level, and the curve is different at each
 * level. BW_EXP is that curve, fitted by least squares to the bench press, squat, deadlift and
 * shoulder press tables at 60, 80, 100 and 120 kg (men) and 50, 60, 80 and 100 kg (women):
 * load ∝ body weight ^ b. The pull-up tables give nearly the same exponents, so the one curve is
 * used for every exercise, loads and reps alike. A threshold at body weight W is the reference
 * ratio × (W / reference) ^ (b − 1), with W / reference held between 0.6 and 1.75.
 *
 * RUNNING AND ROWING come from the same company's runninglevel.com (1 mile, 5 km, 10 km, half and
 * full marathon) and rowinglevel.com (500 m, 2000 m, 5000 m and 10,000 m ergometer) all-ages
 * tables, kept as times in seconds. Walking has no such table: ours is an estimate built on
 * walking speed studies (see ENDURANCE.walk). */

export const REF_BW = { m: 80, f: 60 };
export const BW_EXP = {
  m: [1.275, 1.09, 0.95, 0.84, 0.765],
  f: [1.035, 0.845, 0.685, 0.595, 0.52],
};
const BW_SPAN = [0.6, 1.75];

/* Body share: how much of your own weight one rep of a bodyweight exercise moves, so added weight
 * (a belt, a vest) or an assistance machine can be counted against it. Push-ups: Ebben et al.
 * 2011, J Strength Cond Res 25(10), 64% of body weight on the hands. Hanging and dipping: the
 * whole body, the convention lib/bw-load.js and other trackers use. The rest are rounded body
 * segment shares (Plagenhoef 1983: head, arms and trunk about 68%, the body above the knees
 * about 88%), good enough to weigh a vest against the body that carries it. */

// slug kind [men 80 kg] [women 60 kg] options. kind: kg (one-rep max), reps, sec.
const SL = `
bench-press kg 56,75,98,124,151 19,31,47,66,88
squat kg 75,101,132,168,206 32,49,72,99,129
deadlift kg 89,119,155,196,239 40,60,86,116,149
shoulder-press kg 33,46,62,81,101 12,20,31,43,57
front-squat kg 59,79,104,133,163 31,44,60,79,99
hex-bar-deadlift kg 99,130,166,207,251 48,68,93,121,152
hip-thrust kg 56,96,149,213,285 35,63,100,147,199
romanian-deadlift kg 65,92,125,163,203 31,47,67,90,116
power-clean kg 52,68,88,111,135 27,38,51,66,82
military-press kg 35,47,63,80,98 15,22,31,42,54
sumo-deadlift kg 102,135,174,218,265 47,68,93,122,154
clean-and-jerk kg 47,67,91,118,148 28,39,53,69,87
ez-bar-curl kg 25,35,46,60,75 11,17,25,35,45
lying-tricep-extension kg 20,30,43,59,76 7,12,20,29,40
close-grip-bench-press kg 55,72,93,116,140 20,31,46,63,82
snatch kg 37,53,74,98,124 21,30,42,55,70
preacher-curl kg 20,31,45,61,78 8,15,23,34,46
seated-shoulder-press kg 36,51,71,93,117 9,18,30,45,62
barbell-shrug kg 53,85,126,175,230 17,35,61,95,134
t-bar-row kg 38,58,82,111,143 15,26,42,62,84
clean kg 56,73,93,116,140 31,42,55,69,85
push-press kg 42,59,79,102,127 22,32,43,57,72
smith-machine-bench-press kg 53,72,95,120,148 16,28,43,62,83
decline-bench-press kg 58,79,104,133,164 19,32,50,71,95
incline-bench-press kg 50,66,87,109,134 14,25,39,56,76
bent-over-row kg 48,66,88,114,141 18,29,43,59,78
barbell-curl kg 22,33,46,63,80 8,14,23,34,47
good-morning kg 30,53,84,122,165 16,28,45,65,89
barbell-lunge kg 34,55,82,116,153 19,32,49,69,92
box-squat kg 82,115,155,201,250 38,58,84,114,148
overhead-squat kg 29,49,75,107,142 18,29,43,59,76
zercher-squat kg 57,82,113,149,188 25,40,59,81,106
rack-pull kg 99,138,185,239,297 52,77,108,145,184
deficit-deadlift kg 96,125,159,198,239 50,68,90,115,142
pendlay-row kg 53,70,91,114,138 25,36,49,65,82
floor-press kg 42,64,91,124,160 15,27,44,64,88
upright-row kg 23,39,59,84,111 11,19,30,42,57
barbell-calf-raise kg 52,85,129,182,241 24,46,75,112,154
wrist-curl kg 7,21,44,74,110 1,8,22,43,68
reverse-barbell-curl kg 15,26,40,57,76 7,13,21,31,42
dumbbell-bench-press kg 19,28,40,53,68 7,12,19,28,38 bell
dumbbell-curl kg 8,14,22,32,42 4,7,12,18,24 bell
incline-dumbbell-bench-press kg 22,29,39,50,62 7,12,19,26,35 bell
dumbbell-shoulder-press kg 15,22,31,42,54 6,10,15,20,27 bell
dumbbell-lateral-raise kg 5,10,16,25,34 3,6,9,13,17 bell
dumbbell-row kg 19,30,43,59,76 9,14,21,29,38
hammer-curl kg 11,16,24,33,42 5,8,12,17,22 bell
seated-dumbbell-shoulder-press kg 18,25,34,44,54 7,11,16,22,28 bell
dumbbell-bulgarian-split-squat kg 13,22,33,47,63 7,12,20,30,41 bell
goblet-squat kg 15,26,41,59,80 10,17,26,37,49
dumbbell-fly kg 8,15,24,35,47 4,7,11,17,23 bell
dumbbell-shrug kg 17,28,44,63,84 6,14,24,37,52 bell
sled-leg-press kg 109,162,230,309,395 49,87,140,204,277
leg-extension kg 48,72,103,140,180 22,38,59,86,115
horizontal-leg-press kg 76,119,175,241,314 39,68,107,155,209
chest-press kg 39,61,89,123,160 11,21,36,54,75
hack-squat kg 63,102,152,213,280 24,50,87,135,190
machine-shoulder-press kg 29,50,76,109,145 8,17,30,47,66
machine-chest-fly kg 42,63,89,119,152 13,23,37,54,74
seated-leg-curl kg 39,58,83,112,144 19,31,47,67,88
lying-leg-curl kg 30,46,66,90,116 15,24,36,51,67
machine-calf-raise kg 49,88,141,207,282 21,47,84,133,190
hip-adduction kg 41,67,102,145,192 22,40,64,94,127
hip-abduction kg 38,63,95,135,179 26,45,69,99,132
lat-pulldown kg 47,64,85,108,133 23,33,46,60,76
close-grip-lat-pulldown kg 54,71,92,115,139 27,37,51,66,82
tricep-pushdown kg 22,36,56,80,107 9,17,28,42,59
tricep-rope-pushdown kg 17,30,46,66,89 8,15,24,35,49
seated-cable-row kg 47,65,87,112,140 21,32,45,62,79
machine-row kg 47,72,104,142,184 21,34,51,72,96
cable-fly kg 8,19,36,58,84 3,9,18,29,43
face-pull kg 15,29,47,69,95 10,19,32,47,65
cable-lateral-raise kg 3,8,16,27,39 2,5,10,17,25
cable-bicep-curl kg 20,33,51,73,98 7,15,24,37,51
cable-crunch kg 26,44,68,97,130 15,29,47,70,95
straight-arm-pulldown kg 20,34,54,77,104 11,19,30,43,58
machine-bicep-curl kg 25,39,57,79,102 8,16,26,38,52
seated-calf-raise kg 31,57,93,138,188 14,34,63,102,147
pull-ups reps 1,7,13,21,29 0,0,6,12,20 share=1
chin-ups reps 1,7,13,21,29 0,1,7,11,17 share=1
neutral-grip-pull-ups reps 1,8,14,22,30 0,2,7,11,17 share=1
muscle-ups reps 0,2,7,11,16 0,0,5,9,14 share=1
dips reps 3,10,20,31,42 0,1,9,19,29 share=1
push-ups reps 6,20,38,60,84 0,7,18,32,47 share=0.64
diamond-push-ups reps 2,11,24,37,52 0,5,13,23,33 share=0.64
one-arm-push-ups reps 0,2,10,21,32 0,0,8,16,25 share=0.64
handstand-push-ups reps 0,3,11,21,32 0,1,9,18,27 share=0.9
bodyweight-squat reps 3,23,53,88,128 0,13,40,75,115 share=0.88
pistol-squat reps 0,5,13,23,34 0,2,9,16,24 share=0.88
crunches reps 3,22,49,82,119 0,15,43,77,116 share=0.4
sit-ups reps 5,24,52,84,121 0,16,43,78,117 share=0.5
hanging-leg-raise reps 1,9,17,28,39 0,7,14,24,33 share=0.35
toes-to-bar reps 0,7,15,26,36 0,5,11,19,27 share=0.35
back-extension reps 5,15,29,46,63 5,14,25,37,50 share=0.6
glute-bridge reps 0,13,38,69,104 0,11,34,61,93 share=0.6
burpees reps 0,10,33,61,92 0,8,28,53,82 share=0.7
plank sec 12,39,76,117,161 15,37,67,100,135 share=0.7
`;

/* Two holds Strength Level has no table for, from the nearest published guide. Both are coarse
 * rating bands rather than percentiles, so each level sits in the middle of the band that fits it.
 *  - Single-leg wall sit: Topend Sports test norms (Wood 2005, topendsports.com/testing/tests/
 *    wall-sit.htm): men very poor under 25 s, average 50 to 75, excellent over 100; women under
 *    20, 35 to 45, over 60.
 *  - Dead hang: Marathon Handbook's levels (marathonhandbook.com/good-hang-time): beginner 10 to
 *    15 s, intermediate 60 to 90, advanced 2 to 3 min, elite 3 to 5 min, men at the upper end. */
const GUIDES = `
wall-sit sec 25,40,62,87,110 20,28,40,52,65 share=0.88
dead-hang sec 15,35,75,150,240 10,25,60,120,180 share=1
`;
const GUIDE_SRC = { 'wall-sit': 'topendsports.com/testing/tests/wall-sit.htm', 'dead-hang': 'marathonhandbook.com/good-hang-time' };

/** Every Strength Level row: `{ kind, m, f, bell?, share?, src }`, m and f at REF_BW. */
export const SOURCED = {};
for (const line of (SL + GUIDES).split('\n').filter(l => l.trim())) {
  const [slug, kind, m, f, ...opts] = line.trim().split(/\s+/);
  // "<1" in a reps table is 0 here; a level that needs no more than the one before it is read as
  // half a rep more, so the five thresholds always climb.
  const climb = xs => xs.split(',').map(Number).map((v, i, a) => (i && v <= a[i - 1] ? (a[i] = a[i - 1] + 0.5) : v));
  const row = { kind, m: climb(m), f: climb(f), src: 'strengthlevel.com/strength-standards/' + slug };
  for (const o of opts) {
    if (o === 'bell') row.bell = true;
    else if (o.startsWith('share=')) row.share = Number(o.slice(6));
  }
  if (GUIDE_SRC[slug]) row.src = GUIDE_SRC[slug];
  SOURCED[slug] = row;
}

// '1:45:48' or '9:21' or '1:57.4' to seconds.
const hms = s => s.split(',').map(x => x.split(':').map(Number).reduce((a, v) => a * 60 + v, 0));
/**
 * Endurance: for each distance `d` (km, shortest first) the five level times (seconds, slower to
 * faster) per sex. `ref` is the distance a score is told in (a 5 km or a 2000 m time), `min` the
 * shortest session that counts.
 */
export const ENDURANCE = {
  // runninglevel.com/running-times/<distance>-times, all ages, read 7 December 2026.
  run: {
    ref: 5, min: 1, src: 'runninglevel.com/running-times',
    d: [1.609344, 5, 10, 21.0975, 42.195],
    m: [hms('8:39,7:09,6:03,5:16,4:42'), hms('30:38,26:18,22:41,19:46,17:30'), hms('1:05:16,56:14,48:28,42:05,37:00'),
      hms('2:23:33,2:02:41,1:45:48,1:32:30,1:22:14'), hms('5:12:01,4:22:30,3:42:39,3:11:31,2:47:42')],
    f: [hms('10:22,8:34,7:15,6:18,5:37'), hms('37:03,31:48,27:19,23:38,20:42'), hms('1:15:40,1:05:06,56:14,49:04,43:26'),
      hms('2:44:56,2:21:55,2:02:58,1:47:50,1:36:03'), hms('5:54:42,5:02:50,4:19:06,3:43:39,3:15:48')],
  },
  // rowinglevel.com/rowing-times/<distance>m-times, all ages, read 7 December 2026.
  row: {
    ref: 2, min: 0.5, src: 'rowinglevel.com/rowing-times',
    d: [0.5, 2, 5, 10],
    m: [hms('1:57.4,1:45.0,1:35.4,1:28.0,1:22.4'), hms('9:21,8:07,7:19,6:45,6:20'), hms('23:41.3,21:18.6,19:31.4,18:10.0,17:08.0'),
      hms('48:31.3,44:14.9,40:47.0,38:00.8,35:49.8')],
    f: [hms('2:17.0,2:03.2,1:52.0,1:43.2,1:36.3'), hms('10:40,9:16,8:22,7:43,7:16'), hms('27:08.2,24:17.1,22:10.7,20:35.6,19:23.7'),
      hms('56:15.1,50:59.1,46:54.2,43:44.3,41:17.6')],
  },
  // An estimate, not a published table: 5 km at 4.5, 5.2, 6.0, 6.8 and 7.8 km/h for men, 5% slower
  // for women. Everyday walking is about 5 km/h (Bohannon and Williams Andrews 2011, a meta-analysis
  // of 41 studies: 1.34 to 1.43 m/s for adults under 60) and few people hold much over 7 km/h for
  // long, though the fastest walking reaches 2 to 2.5 m/s (Bohannon 1997).
  walk: {
    ref: 5, min: 1, src: 'estimate after Bohannon and Williams Andrews 2011',
    d: [5],
    m: [[4000, 3462, 3000, 2647, 2308]],
    f: [[4200, 3635, 3150, 2779, 2423]],
  },
};
/* Running Level's own age tables (men, Intermediate 5 km: 22:41 at 20, 22:50 at 30, 23:57 at 40,
 * 25:51 at 50, 28:04 at 60, 30:48 at 70), as factors on the time. Endurance keeps more with age
 * than strength, so it has its own curve rather than the masters lifting coefficients. */
export const ENDURANCE_AGE = [[30, 1], [40, 1.056], [50, 1.14], [60, 1.237], [70, 1.358], [80, 1.55]];
/** Riegel's formula (Riegel 1981, "Athletic records and human endurance"): T2 = T1 × (D2/D1)^1.06. */
export const RIEGEL = 1.06;

/** The five level times (seconds, no age adjustment) for `km` of endurance `std`: between two
 * table distances along the straight line on a log-log plot, past the ends by Riegel's formula. */
export function levelTimes(std, sex, km) {
  const e = ENDURANCE[std];
  const t = e[sex === 'female' ? 'f' : 'm'], d = e.d;
  if (km <= d[0]) return t[0].map(v => v * Math.pow(km / d[0], RIEGEL));
  const n = d.length - 1;
  if (km >= d[n]) return t[n].map(v => v * Math.pow(km / d[n], RIEGEL));
  let i = 0;
  while (km > d[i + 1]) i++;
  const x = Math.log(km / d[i]) / Math.log(d[i + 1] / d[i]);
  return t[i].map((v, L) => v * Math.pow(t[i + 1][L] / v, x));
}

/**
 * A session (`km` in `sec`) told as the time it is worth over the reference distance, by where it
 * sits between the levels at its own distance: halfway from Intermediate to Advanced over 10 km is
 * halfway from Intermediate to Advanced over 5 km. So a faster time over the same distance and a
 * longer distance at the same pace both come out better, by as much as the tables say.
 */
export function referenceTime(std, sex, km, sec) {
  const t = levelTimes(std, sex, km), r = levelTimes(std, sex, ENDURANCE[std].ref);
  if (sec >= t[0]) return r[0] * sec / t[0];
  for (let i = 1; i < 5; i++) {
    if (sec >= t[i]) {
      const x = Math.log(sec / t[i - 1]) / Math.log(t[i] / t[i - 1]);
      return r[i - 1] * Math.pow(r[i] / r[i - 1], x);
    }
  }
  return r[4] * sec / t[4];
}

/** A body weight's place against the reference, held to the span the tables were fitted on. */
export function bwScale(bw, sex) {
  const ref = REF_BW[sex === 'female' ? 'f' : 'm'];
  const x = Number(bw) / ref;
  if (!(x > 0)) return 1;
  return Math.min(BW_SPAN[1], Math.max(BW_SPAN[0], x));
}

/**
 * The five thresholds of a sourced row as ratios to body weight (load: 1RM ÷ body weight; reps:
 * body share × (1 + reps / 30), the same Epley step a set is read with), for a lifter of body
 * weight `bw` and `sex`, before any age adjustment. `k` scales a load row (an exercise derived
 * from it); a reps row is never scaled, the exercise's own share carries its difficulty.
 */
export function ratioThresholds(row, { sex = null, bw = null, k = 1 } = {}) {
  const s = sex === 'female' ? 'f' : 'm';
  const vals = row[s];
  const ref = REF_BW[s];
  const x = bw > 0 ? bwScale(bw, sex) : 1;
  return vals.map((v, i) => {
    const base = row.kind === 'reps' ? row.share * (1 + v / 30) : row.kind === 'kg' ? (v / ref) * k : v;
    return row.kind === 'sec' ? base : base * Math.pow(x, BW_EXP[s][i] - 1);
  });
}
