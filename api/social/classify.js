/* Which standard an exercise is graded on (docs/SOCIAL.md, "Every exercise"). Pure, no imports
 * but the standards, so the server, the app and the build script all read the same answer.
 *
 * classify(ex) takes the exercise's name, equipment, category, body part and target muscle (a
 * catalogue row or one of your own exercises) and answers one of:
 *
 *   { std, k, conf, share?, assisted?, uni? }   graded on the row `std` of standards.js
 *   { none }                                    not rankable, `none` says why
 *
 *   std    a row of SOURCED (loads, reps, holds) or 'run' / 'row' / 'walk' (ENDURANCE)
 *   k      a load row scaled for this exercise (a dumbbell version, one side of a cable...). For a
 *          hold, how much harder a second of it is than a second of the row's own hold.
 *   share  your body is the load: how much of it one rep moves. A logged weight adds to it (a belt,
 *          a vest) or, on an assistance machine (`assisted`), takes off it.
 *   uni    one arm or leg at a time: the weight is per side.
 *   conf   's' the row is this exercise (Strength Level graded it); 'd' derived, from a row of the
 *          same movement with a factor read off two Strength Level rows (dumbbell against barbell,
 *          incline against flat...); 'e' estimated, the same movement on other equipment, or the
 *          nearest movement, with a factor from the literature or judgement; 'g' guessed from
 *          the muscle and equipment alone, for what no rule names. Ranks say which, and a guess
 *          ranks only itself: it never moves a muscle or the overall rank (rank.js CONF_WEIGHT).
 *
 * Rules are tried in order: what an exercise is not (stretches, drills), then the movement by its
 * name, then, for a strength exercise no rule names, its target muscle on its equipment. */
import { SOURCED } from './standards.js';

const I = slug => SOURCED[slug].m[2]; // Intermediate, men, kg: the level the factors are read at
const f2 = x => Math.round(x * 1000) / 1000;
/** Factors read off pairs of Strength Level rows (Intermediate, men). */
export const F = {
  incline: f2(I('incline-bench-press') / I('bench-press')), // 0.888
  decline: f2(I('decline-bench-press') / I('bench-press')), // 1.061
  smith: f2(I('smith-machine-bench-press') / I('bench-press')), // 0.969
  floor: f2(I('floor-press') / I('bench-press')), // 0.929
  dbPress: f2(I('dumbbell-bench-press') / I('bench-press')), // 0.408 per bell
  dbOhp: f2(I('dumbbell-shoulder-press') / I('shoulder-press')), // 0.5 per bell
  dbCurl: f2(I('dumbbell-curl') / I('barbell-curl')), // 0.478 per bell
  dbRow: f2(I('dumbbell-row') / I('bent-over-row')), // 0.489 one arm
  dbShrug: f2(I('dumbbell-shrug') / I('barbell-shrug')), // 0.349 per bell
  dbLeg: f2(I('dumbbell-bulgarian-split-squat') / I('barbell-lunge')), // 0.402 per bell
  machineOhp: f2(I('machine-shoulder-press') / I('shoulder-press')), // 1.226
  seatedOhp: f2(I('seated-shoulder-press') / I('shoulder-press')), // 1.145
  /* One arm or leg of a machine or cable that is graded two-sided: half, plus the bilateral
   * deficit (one limb alone makes about 10% more than its half of a two-limb effort; Škarabot,
   * Cronin and Strojnik 2016, "Bilateral deficit in maximal force production", Eur J Appl Physiol). */
  uni: 0.55,
};

const has = (n, re) => re.test(n);
const EQ = {
  'barbell': 'bar', 'olympic barbell': 'bar', 'ez barbell': 'ez', 'trap bar': 'trap', 'landmine': 'landmine',
  'dumbbell': 'db', 'kettlebell': 'kb', 'cable': 'cable', 'leverage machine': 'machine', 'sled machine': 'machine',
  'smith machine': 'smith', 'body weight': 'bw', 'weighted': 'weighted', 'suspension trainer': 'bw', 'assisted': 'bw',
  'stability ball': 'bw', 'bosu ball': 'bw', 'medicine ball': 'held', 'weight plate': 'held', 'sandbag': 'held',
  'band': 'band', 'resistance band': 'band', 'roller': 'roller', 'massage ball': 'roller', 'wheel roller': 'wheel',
  'rope': 'rope', 'stationary bike': 'cardio-machine', 'elliptical machine': 'cardio-machine', 'stepmill machine': 'cardio-machine',
  'upper body ergometer': 'cardio-machine', 'skierg machine': 'cardio-machine', 'tire': 'tire', 'hammer': 'drill', 'macebell': 'drill',
};

const S = (std, k = 1, conf = 'd', extra = {}) => ({ std, k: f2(k), conf, ...extra });
const BW = (std, share, conf = 'd', extra = {}) => ({ std, k: 1, conf, share, ...extra });
const NONE = none => ({ none });

// One arm or leg at a time, by name (lib/exercises.js isOneLimb, without its exceptions).
const ONE = /\b(single|one)[\s-]+(arm|leg|hand)\b|\bunilateral\b|\b(alternat(e|ing))\b/;
const isOne = n => ONE.test(n) && !/two to one|single leg (push|plank)|leg push up/.test(n);
// The exercise's eq class, with "weighted" (a vest, a belt, a bottle) read by what it is used for.
function eqOf(ex) {
  return EQ[String(ex.eq || '').toLowerCase()] || (ex.eq ? 'other' : 'bw');
}

/* ---------------- what is not a strength test ---------------- */
const STRETCHY = new Set(['stretching', 'mobility', 'yoga', 'pilates', 'rehab']);
function notRankable(n, e, ex) {
  const cat = String(ex.cat || ex.category || '').toLowerCase();
  if (e === 'roller' || has(n, /\b(foam roll|massage|smr)\b/)) return 'stretch';
  if (STRETCHY.has(cat) && !has(n, /plank|hollow|wall sit|dead hang|hang\b|l-sit/)) return 'stretch';
  if (has(n, /stretch|\bmobility\b|rotation drill|\bcircles?\b|\bfoam\b|\bpose\b|form check/) && !has(n, /stretch(ed)? (push|pull)/)) return 'stretch';
  if (cat === 'combat' || has(n, /\b(boxing|kick|punch|jab|uppercut|hook)\b/) && !has(n, /hook grip/)) return 'drill';
  if (e === 'drill') return 'drill';
  if (e === 'cardio-machine') return has(n, /\brow(ing|er)?\b/) ? null : 'machine';
  if (has(n, /\bbalance\b|single leg stand\b|stand on bosu/)) return 'balance';
  return null;
}

/* ---------------- endurance ---------------- */
// k on a pace standard scales the distance into the standard's terms. Concept2 pegs a BikeErg metre
// at half a RowErg metre for the same power ("pegged at 2X", concept2.com, Benefits of Cycling: The
// BikeErg for Rowers), and SkiErg records run about 6% slower than RowErg records from 500 m to 5 km
// (c2forum, "Are your skierg results similar to your rower results?"): a SkiErg kilometre counts 1.06.
const BIKE = 0.5, SKI = 1.06;
const RUN_NOT = /in place|on (the )?spot|drill|butt kick|high knee|walk|hop|jump|skip|shuffle|bound|backwards|carioca|push to run|semi squat|lunge|squat|\band\b|quick|feet|band|sprinter|knee|arm|stair|tire|sled|place|wall|wheel|figure|hurdle|release|runner|pilates|lying/;
const WALK_NOT = /crab|bear|duck|monster|lunge|kick|knee|farmer|suitcase|carry|plank|hand|toe|heel|lateral|side|band|spot|place|renegade|butt|walkout|walk out|inchworm|lunge|squat|stilt|hydro/;
function endurance(n, e, ex) {
  const cardio = String(ex.bp || '').toLowerCase() === 'cardio' || String(ex.cat || ex.category || '').toLowerCase() === 'cardio';
  const eq = String(ex.eq || '').toLowerCase();
  if (has(n, /stretch|\bpose\b|yoga|pilates|mobility|boat/)) return null;
  if (has(n, /\browing\b|\browing machine\b|\berg(ometer)?\b|\brower\b|row ?erg/) && !has(n, /ski|upper body|bike/) && (cardio || e === 'machine' || e === 'cardio-machine')) return S('row', 1, 's');
  if (!cardio && e !== 'cardio-machine' && !has(n, /treadmill/)) return null;
  if (has(n, /ski ?erg|ski ergometer/) || eq === 'skierg machine') return S('row', SKI, 'e');
  if (has(n, /bike ?erg/)) return S('row', BIKE, 'e');
  // Arm cranks, stair machines and bikes in a pool show no distance that means anything.
  if (eq === 'upper body ergometer' || has(n, /hands? bike|arm (bike|crank)|aqua|stair|step ?mill|stepper/) || eq === 'stepmill machine') return null;
  // A cross trainer's distance differs from one maker to the next: graded as a run, ranked on its own.
  if (has(n, /elliptic|cross trainer|wave machine/) || eq === 'elliptical machine') return S('run', 1, 'g');
  if (has(n, /\bbike\b|bicycl|cycl|\bspin(ning)?\b|\bride\b|riding/) && !has(n, /air bike|air cycl|crunch|lying|reverse|band/)) {
    // A road bike's distance is real; a gym bike's, an air bike's or a recumbent's is the machine's guess.
    return S('row', BIKE, has(n, /outdoor|road|riding/) ? 'e' : 'g');
  }
  if (has(n, /treadmill/) && has(n, /walk/)) return has(n, /backward/) ? null : S('walk', 1, 'g');
  if (has(n, /\b(walk|walking|hike|hiking)\b/) && !has(n, WALK_NOT)) return S('walk', 1, 'g');
  if (has(n, /treadmill/)) return S('run', 1, 'd');
  // A curved, self-driven treadmill and a run with a pack: graded as a run, without extra credit.
  if (has(n, /assault run|backpack run|weighted backpack running/)) return S('run', 1, 'e');
  if (has(n, /\b(run|running|jog|jogging|sprint)\b/) && !has(n, RUN_NOT)) return S('run', 1, 's');
  return null;
}

/* ---------------- holds (seconds) ---------------- */
const LOADED = new Set(['bar', 'ez', 'trap', 'landmine', 'db', 'kb', 'cable', 'machine', 'smith', 'held', 'band']);
function hold(n, e, ex) {
  const dynamic = /jack|climber|tap|walk|rotation|clam|march|reach|\brow\b|up and down|up-down|to push|jump|rock|kick|twist|pull through|saw|knee to|toe touch|reps|raise|negative|pull|lift|hop|hit|step|slide|roll|tuck to/;
  const named = has(n, /\bhold\b|plank|dead hang|\bhang\b|wall sit|isometric|l-sit|\bl sit\b|\bv sit\b|hollow|.\blever\b|planche|human flag|static/) && !has(n, dynamic) && !has(n, /\d ?sec(ond)? hold|with (an )?(isometric )?hold|static lunge|\bpause/);
  if (!ex.hd && !named) return null;
  if (has(n, /hang(ing)? (clean|snatch|power|leg|knee|raise|pull)|hanging (leg|knee|straight)/)) return null;
  if (has(n, /wall sit|wall squat|chair pose|squat hold|holding squat/)) return S('wall-sit', has(n, /single leg|one leg/) ? 1 : 0.5, has(n, /single leg|one leg/) ? 's' : 'e');
  if (has(n, /dead hang|\bhang\b|bar hang|hanging hold|flexed arm|bent arm hang|hangboard|handboard/)) {
    return S('dead-hang', has(n, /one arm|single arm/) ? 3 : has(n, /flexed|bent arm|chin/) ? 1.5 : 1, has(n, /one arm|flexed|bent|scap/) ? 'e' : 's', { share: 1 });
  }
  // Holding a weight still (a flye hold, a mid-thigh pull) has no table: not graded.
  if (LOADED.has(e) && !has(n, /plank|bridge|hollow|l-sit|wall sit/)) return NONE('hold');
  if (has(n, /front lever|planche|human flag/)) return S('plank', 12, 'e', { share: 0.7 });
  if (has(n, /back lever|tuck lever|tucked .*lever/)) return S('plank', 6, 'e', { share: 0.7 });
  if (has(n, /l-sit|\bl sit\b|\bv sit\b/)) return S('plank', 4, 'e', { share: 0.7 });
  if (has(n, /side plank|side bridge|copenhagen/)) return S('plank', has(n, /copenhagen/) ? 2.5 : 1.6, 'e', { share: 0.7 });
  if (has(n, /hollow|dish|boat|v up hold|6 inch|six inch|crunch hold/)) return S('plank', 1.5, 'e', { share: 0.7 });
  if (has(n, /handstand/)) return S('plank', 2, 'e', { share: 0.7 });
  if (has(n, /plank/)) {
    if (has(n, /one arm|single arm|one leg|single leg|three point|3 point/)) return S('plank', 1.4, 'e', { share: 0.7 });
    if (has(n, /knee|wall|incline/)) return S('plank', 0.6, 'e', { share: 0.7 });
    return S('plank', 1, has(n, /^(front )?plank( on (hands|elbows))?$/) ? 's' : 'd', { share: 0.7 });
  }
  // Any other hold the catalogue marks (bridges, supermen, isometric presses): as a plank, an
  // estimate at 60% of its difficulty.
  return S('plank', 0.6, 'e', { share: 0.7 });
}

/* ---------------- your body is the weight (reps) ---------------- */
function bodyweight(n, e) {
  const bw = e === 'bw' || e === 'weighted' || e === 'other';
  const assisted = e === 'machine' && has(n, /\bassist(ed)?\b/);
  if (!bw && !assisted) return null;
  const A = assisted ? { assisted: true } : {};
  if (has(n, /partner assist|jumping (pull|chin)|kneeling assist/) && !assisted) return NONE('assist');
  // Lowering only (a negative): about 70% of the full rep's effort.
  if (has(n, /negative|eccentric/)) {
    const full = bodyweight(n.replace(/\b(negative|eccentric)\b/g, ' ').replace(/\s+/g, ' ').trim(), e);
    if (full && !full.none && full.share) return { ...full, share: f2(full.share * 0.7), conf: 'e' };
  }
  // Hanging and pulling.
  if (has(n, /muscle[\s-]?up/)) return BW('muscle-ups', 1, 's', A);
  if (has(n, /pull[\s-]?up|chin[\s-]?up|chin up/)) {
    if (has(n, /one arm|single arm/)) return BW('pull-ups', 1.8, 'e', A);
    if (has(n, /archer|typewriter|l-sit|l sit/)) return BW('pull-ups', 1.2, 'e', A);
    if (has(n, /low bar|australian|seated chin|lying/)) return BW('pull-ups', 0.6, 'e', A);
    if (has(n, /scapula|shrug/)) return BW('pull-ups', 0.5, 'e', A);
    if (has(n, /chin/)) return BW('chin-ups', 1, has(n, /^(weighted )?chin[\s-]?ups?$/) ? 's' : 'd', A);
    if (has(n, /neutral|hammer|parallel/)) return BW('neutral-grip-pull-ups', 1, 's', A);
    return BW('pull-ups', 1, has(n, /^(weighted |wide grip )?pull[\s-]?ups?$/) ? 's' : 'd', A);
  }
  if (has(n, /inverted .*row|australian|body ?row|ring .*row|row between|suspen\w* .*row|trx row|table row|row under|doorway/)) return S('bent-over-row', 1, 'e', { share: 0.6 });
  if (has(n, /rope climb/)) return BW('pull-ups', 1.3, 'e');
  // Dips and presses.
  if (has(n, /\bdips?\b/)) {
    if (has(n, /bench|chair|floor|between benches|reverse|seated/)) return BW('dips', 0.6, 'e', A);
    if (has(n, /ring|suspen/)) return BW('dips', 1.1, 'e', A);
    if (has(n, /korean|russian/)) return BW('dips', 1.1, 'e', A);
    return BW('dips', 1, has(n, /^(weighted )?(chest |triceps |parallel bar |straight bar )?dips?$/) ? 's' : 'd', A);
  }
  if (has(n, /handstand push|hspu|wall push[\s-]?up handstand/)) return BW('handstand-push-ups', 0.9, 's');
  if (has(n, /pike push|pike press/)) return BW('handstand-push-ups', 0.55, 'e');
  if (has(n, /push[\s-]?ups?|press[\s-]?ups?/)) {
    if (has(n, /one arm|single arm/) && !has(n, /row|leg/)) return BW('one-arm-push-ups', 0.64, 's');
    if (has(n, /diamond|close grip|triangle|narrow/)) return BW('diamond-push-ups', 0.64, 's');
    if (has(n, /knee/)) return BW('push-ups', 0.49, 'd');
    if (has(n, /wall/)) return BW('push-ups', 0.3, 'e');
    if (has(n, /incline|hands on bench|elevated hands|box push/)) return BW('push-ups', 0.41, 'd');
    if (has(n, /decline|feet elevated|feet on/)) return BW('push-ups', 0.74, 'd');
    if (has(n, /archer|pseudo planche|planche|typewriter/)) return BW('push-ups', 0.85, 'e');
    if (has(n, /clap|plyo|explosive|drop|superman|aztec|jump/)) return BW('push-ups', 0.75, 'e');
    return BW('push-ups', 0.64, has(n, /^(weighted )?push[\s-]?ups?$/) ? 's' : 'd');
  }
  // Legs.
  if (has(n, /pistol/)) return BW('pistol-squat', 0.88, has(n, /^pistol squat$/) ? 's' : 'd');
  if (has(n, /shrimp squat|skater squat/)) return BW('pistol-squat', 0.8, 'e');
  if (has(n, /sissy squat/)) return BW('pistol-squat', 0.6, 'e');
  if (has(n, /nordic|natural leg curl|glute ham|ghr\b/)) return S('lying-leg-curl', 1, 'e', { share: 0.75 });
  if (has(n, /leg curl|hamstring curl/)) return S('lying-leg-curl', 1, 'e', { share: 0.3 });
  if (has(n, /bulgarian|split squat|lunge|step[\s-]?up|step from/)) return BW('bodyweight-squat', 1.25, 'e');
  if (has(n, /jump squat|squat jump/)) return BW('bodyweight-squat', 1.05, 'e');
  if (has(n, /squat/)) return BW('bodyweight-squat', 0.88, has(n, /^(bodyweight |air |body weight )?squat$/) ? 's' : 'd');
  if (has(n, /calf raise|heel raise|calf press/)) return S('machine-calf-raise', 1, 'e', { share: has(n, /single|one leg/) ? 1.6 : 1 });
  if (has(n, /hip thrust|glute bridge|hip raise|bridge|frog pump/) && !has(n, /hanging/)) {
    if (has(n, /single leg|one leg|marching/)) return BW('glute-bridge', 1, 'e');
    if (has(n, /frog/)) return BW('glute-bridge', 0.5, 'e');
    return BW('glute-bridge', 0.6, has(n, /^glute bridge$/) ? 's' : 'd');
  }
  if (has(n, /back extension|hyperextension|hyper extension|reverse hyper|superman|good morning/)) return BW('back-extension', has(n, /reverse hyper|superman/) ? 0.45 : 0.6, has(n, /^back extension$|^hyperextension$/) ? 's' : 'd');
  // Trunk.
  if (has(n, /toes to bar|toe to bar/)) return BW('toes-to-bar', 0.35, 's');
  if (has(n, /hanging (straight )?leg raise|hanging leg lift|hanging windshield/)) return BW('hanging-leg-raise', 0.35, 's');
  if (has(n, /hanging knee|captain|knee raise|hanging .*raise|hip raise/)) return BW('hanging-leg-raise', 0.25, 'd');
  if (has(n, /leg raise|leg lift|flutter|scissor|reverse crunch/)) return BW('hanging-leg-raise', 0.2, 'e');
  if (has(n, /sit[\s-]?ups?|v[\s-]?ups?|jackknife|jack knife|tuck[\s-]?ups?/)) return BW('sit-ups', has(n, /v[\s-]?up|jack/) ? 0.6 : has(n, /decline/) ? 0.6 : 0.5, has(n, /^sit[\s-]?ups?$/) ? 's' : 'd');
  if (has(n, /crunch|curl[\s-]?up|twist|side bend|oblique|russian/)) return BW('crunches', has(n, /decline/) ? 0.5 : has(n, /twist|russian/) ? 0.3 : 0.4, has(n, /^crunch(es)?$/) ? 's' : 'd');
  if (has(n, /rollout|roll out|ab wheel|rollerout|fallout|body saw/)) return BW('hanging-leg-raise', 0.5, 'e');
  if (has(n, /mountain climber|plank jack|plank|bear crawl|crawl/)) return BW('burpees', 0.3, 'e');
  if (has(n, /burpee/)) return BW('burpees', 0.7, has(n, /^burpees?$/) ? 's' : 'd');
  return null;
}

/* ---------------- loads, by movement ---------------- */
// [eq class] -> [std, k, conf]. `bar` stands for barbell and olympic bar. An eq class the table
// does not name is read through the nearest one it does (FALLBACK_EQ, with the factor between them:
// a pair of dumbbells against a barbell is F.dbPress-like 0.45 per bell, a medicine ball or plate is
// one implement in both hands, 1.6 times one bell), and is then an estimate.
const DB_BAR = 0.45;
const FALLBACK_EQ = {
  kb: [['db', 1]], weighted: [['db', 1]], held: [['db', 1.6]], other: [['db', 1]],
  db: [['bar', DB_BAR], ['cable', DB_BAR * 2]], ez: [['bar', 1]], trap: [['bar', 1]], landmine: [['bar', 1]], tire: [['bar', 1]],
  smith: [['bar', F.smith], ['machine', 1]], bar: [['smith', 1 / F.smith], ['db', 1 / DB_BAR], ['machine', 1], ['cable', 1]],
  machine: [['cable', 1], ['bar', 1], ['db', 2]], cable: [['machine', 1], ['bar', 1], ['db', 2]], rope: [['cable', 1]],
};
function resolveEq(e, table) {
  if (table[e]) return [e, 1];
  const seen = new Set([e]);
  let frontier = [[e, 1]];
  for (let depth = 0; depth < 4 && frontier.length; depth++) {
    const next = [];
    for (const [c, k] of frontier) {
      for (const [to, f] of FALLBACK_EQ[c] || []) {
        if (seen.has(to)) continue;
        if (table[to]) return [to, k * f];
        seen.add(to);
        next.push([to, k * f]);
      }
    }
    frontier = next;
  }
  return null;
}
function byEq(e, table) {
  const r = resolveEq(e, table);
  if (!r) return null;
  const [c, f] = r;
  let [std, k = 1, conf = 'd'] = table[c];
  // A dumbbell row is per bell already: a held implement is 1.6 bells, a kettlebell one bell.
  if (c === 'db' && e === 'held' && SOURCED[std]?.bell) return S(std, k * 1.6, 'e');
  if (c !== e) return S(std, k * f, 'e');
  return S(std, k, conf);
}
const per = (e, n) => (isOne(n) && (e === 'cable' || e === 'machine') ? F.uni : 1);
const uniOf = (e, n) => (isOne(n) && (e === 'cable' || e === 'machine' || e === 'bar' || e === 'landmine') ? { uni: true } : {});

function load(n, e, muscle = null) {
  const u = per(e, n);
  const one = uniOf(e, n);
  const W = spec => spec && (u !== 1 || one.uni ? { ...spec, k: f2(spec.k * u), ...one, conf: spec.conf === 's' ? 'd' : spec.conf } : spec);

  // Olympic lifts.
  if (has(n, /clean (and|&) jerk|clean and press/)) return W(byEq(e, { bar: ['clean-and-jerk', 1, 's'], db: ['clean-and-jerk', 0.35, 'e'] }));
  if (has(n, /\bjerk\b/)) return W(byEq(e, { bar: ['clean-and-jerk', 1.05, 'e'], db: ['clean-and-jerk', 0.35, 'e'] }));
  if (has(n, /thruster/)) return W(byEq(e, { bar: ['front-squat', 0.65, 'e'], db: ['front-squat', 0.27, 'e'] }));
  if (has(n, /snatch/)) {
    if (has(n, /pull|high pull/)) return W(byEq(e, { bar: ['snatch', 1.2, 'e'] }));
    const k = has(n, /muscle/) ? 0.75 : has(n, /power|hang/) ? 0.85 : 1;
    return W(byEq(e, { bar: ['snatch', k, k === 1 ? 's' : 'e'], db: ['snatch', 0.35, 'e'] }));
  }
  if (has(n, /\bclean\b/) && !has(n, /clean[\s-]grip/)) {
    if (has(n, /pull|high pull/)) return W(byEq(e, { bar: ['power-clean', 1.2, 'e'] }));
    const power = has(n, /power/);
    const hang = has(n, /hang/);
    const muscle = has(n, /muscle/);
    const k = muscle ? 0.75 : hang ? 0.9 : 1;
    return W(byEq(e, { bar: [power || hang || muscle ? 'power-clean' : 'clean', k, k === 1 ? 's' : 'e'], db: ['power-clean', 0.4, 'e'] }));
  }
  if (has(n, /high pull/)) return W(byEq(e, { bar: ['power-clean', 0.9, 'e'], db: ['power-clean', 0.35, 'e'] }));
  if (has(n, /swing/) && !has(n, /leg swing|arm swing/)) return W(byEq(e, { db: ['romanian-deadlift', has(n, /one arm|single arm/) ? 0.2 : 0.3, 'e'], bar: ['romanian-deadlift', 0.3, 'e'] }));
  if (has(n, /turkish|get[\s-]?up/)) return W(byEq(e, { db: ['dumbbell-shoulder-press', 0.8, 'e'] }));

  // Squats.
  if (has(n, /good morning/)) return W(byEq(e, { bar: ['good-morning', 1, 's'], db: ['good-morning', F.dbLeg, 'e'], smith: ['good-morning', 1, 'e'], machine: ['good-morning', 1, 'e'] }));
  if (has(n, /overhead squat/)) return W(byEq(e, { bar: ['overhead-squat', 1, 's'], db: ['overhead-squat', 0.35, 'e'] }));
  if (has(n, /goblet/)) return W(byEq(e, { db: ['goblet-squat', 1, 's'], cable: ['goblet-squat', 1, 'e'] }));
  if (has(n, /hack squat|hack calf/) && !has(n, /calf/)) return W(byEq(e, { machine: ['hack-squat', 1, 's'], bar: ['deadlift', 0.55, 'e'], smith: ['hack-squat', 1, 'e'] }));
  if (has(n, /pendulum squat|v[\s-]squat|belt squat|power squat/)) return W(byEq(e, { machine: ['hack-squat', 1, 'e'] }));
  if (has(n, /leg (\w+ )?press|calf press on leg press/) && !has(n, /calf/)) {
    if (has(n, /horizontal|seated/)) return W(byEq(e, { machine: ['horizontal-leg-press', 1, 's'] }));
    if (has(n, /vertical/)) return W(byEq(e, { machine: ['sled-leg-press', 0.6, 'e'] }));
    return W(byEq(e, { machine: ['sled-leg-press', 1, 's'] }));
  }
  if (has(n, /bulgarian|split squat|rear foot elevated/)) return W(byEq(e, { db: ['dumbbell-bulgarian-split-squat', has(n, /bulgarian|rear foot/) ? 1 : 1.15, has(n, /bulgarian/) ? 's' : 'e'], bar: ['dumbbell-bulgarian-split-squat', 2 * (has(n, /bulgarian/) ? 1 : 1.15), 'e'] }));
  if (has(n, /lunge|step[\s-]?up|step from|cossack|lateral squat/)) return W(byEq(e, { bar: ['barbell-lunge', has(n, /step/) ? 0.9 : 1, has(n, /lunge/) ? 's' : 'e'], db: ['barbell-lunge', F.dbLeg * (has(n, /step/) ? 0.9 : 1), 'd'], machine: ['barbell-lunge', 1, 'e'] }));
  if (has(n, /front squat/)) return W(byEq(e, { bar: ['front-squat', 1, 's'], db: ['goblet-squat', 0.75, 'e'], smith: ['front-squat', F.smith, 'e'] }));
  if (has(n, /zercher/)) return W(byEq(e, { bar: ['zercher-squat', 1, 's'] }));
  if (has(n, /box squat/)) return W(byEq(e, { bar: ['box-squat', 1, 's'], db: ['goblet-squat', 0.75, 'e'] }));
  if (has(n, /jump squat|squat jump/)) return W(byEq(e, { bar: ['squat', 0.3, 'e'], db: ['goblet-squat', 0.3, 'e'] }));
  if (has(n, /squat/) && !has(n, /squat (and|to) (press|row|curl)/)) {
    const k = has(n, /pause|pin|anderson/) ? 0.9 : has(n, /quarter|half/) ? 1.2 : 1;
    return W(byEq(e, { bar: ['squat', k, k === 1 ? 's' : 'e'], smith: ['squat', F.smith * k, 'd'], db: ['goblet-squat', 0.75, 'e'], machine: ['hack-squat', 1, 'e'], cable: ['goblet-squat', 1, 'e'] }));
  }

  // Hinges.
  if (has(n, /rack pull|block pull|partial deadlift/)) return W(byEq(e, { bar: ['rack-pull', 1, 's'] }));
  if (has(n, /deficit/) && has(n, /deadlift/)) return W(byEq(e, { bar: ['deficit-deadlift', 1, 's'] }));
  if (has(n, /romanian|rdl|stiff[\s-]?leg/)) {
    const one = isOne(n) || has(n, /single leg|one leg/);
    return W(byEq(e, { bar: ['romanian-deadlift', one ? 0.45 : 1, one ? 'e' : 's'], db: ['romanian-deadlift', (one ? 0.6 : 1) * 0.45, 'e'], cable: ['romanian-deadlift', 0.6, 'e'], smith: ['romanian-deadlift', 1, 'e'] }));
  }
  if (has(n, /sumo/) && has(n, /deadlift/)) return W(byEq(e, { bar: ['sumo-deadlift', 1, 's'], db: ['goblet-squat', 1.2, 'e'] }));
  if (has(n, /deadlift/)) {
    if (e === 'trap' || has(n, /trap bar|hex bar/)) return W(S('hex-bar-deadlift', 1, 's'));
    if (has(n, /single leg|one leg/)) return W(byEq(e, { bar: ['romanian-deadlift', 0.45, 'e'], db: ['romanian-deadlift', 0.27, 'e'] }));
    return W(byEq(e, { bar: ['deadlift', 1, 's'], smith: ['deadlift', 1, 'e'], db: ['deadlift', 0.4, 'e'], machine: ['deadlift', 1, 'e'] }));
  }
  if (has(n, /pull[\s-]?through/)) return W(byEq(e, { cable: ['romanian-deadlift', 0.5, 'e'] }));
  if (has(n, /hip thrust|glute bridge|hip bridge|bridge/) && !has(n, /hanging/)) {
    const k = has(n, /single leg|one leg/) ? 0.4 : has(n, /bridge/) ? 0.8 : 1;
    return W(byEq(e, { bar: ['hip-thrust', k, k === 1 ? 's' : 'e'], machine: ['hip-thrust', k, 'e'], db: ['hip-thrust', 0.45 * k, 'e'], smith: ['hip-thrust', k, 'e'] }));
  }
  if (has(n, /back extension|hyperextension|reverse hyper/)) return S('back-extension', 1, 'd', { share: 0.6 });
  if (has(n, /kickback|donkey kick|glute kick|glute press/) && !has(n, /tricep|triceps/) && muscle !== 'triceps') return W(byEq(e, { cable: ['hip-abduction', 0.3, 'e'], machine: ['hip-abduction', 0.6, 'e'], db: ['hip-abduction', 0.15, 'e'] }));

  // Knee and hip isolation.
  if (has(n, /leg extension|knee extension/)) return W(byEq(e, { machine: ['leg-extension', 1, 's'], cable: ['leg-extension', 0.55, 'e'], db: ['leg-extension', 0.3, 'e'] }));
  if (has(n, /leg curl|hamstring curl|knee flexion/)) {
    if (has(n, /seated|sitting/)) return W(byEq(e, { machine: ['seated-leg-curl', 1, 's'] }));
    return W(byEq(e, { machine: ['lying-leg-curl', has(n, /standing/) ? 0.55 : 1, has(n, /lying|prone/) ? 's' : 'e'], cable: ['lying-leg-curl', 0.55, 'e'], db: ['lying-leg-curl', 0.4, 'e'] }));
  }
  if (has(n, /adduct/)) return W(byEq(e, { machine: ['hip-adduction', 1, 's'], cable: ['hip-adduction', 0.3, 'e'] }));
  if (has(n, /abduct/)) return W(byEq(e, { machine: ['hip-abduction', 1, 's'], cable: ['hip-abduction', 0.3, 'e'] }));
  if (has(n, /calf|heel raise|toe raise|tibialis|donkey/)) {
    if (has(n, /tibialis|toe raise|reverse calf|dorsiflex/)) return W(byEq(e, { machine: ['seated-calf-raise', 0.4, 'e'], db: ['seated-calf-raise', 0.2, 'e'] }));
    if (has(n, /seated|sitting/)) return W(byEq(e, { machine: ['seated-calf-raise', 1, 's'], bar: ['seated-calf-raise', 1, 'e'], db: ['seated-calf-raise', 0.45, 'e'] }));
    return W(byEq(e, { machine: ['machine-calf-raise', 1, has(n, /^(standing )?(machine )?calf raise$|lever standing calf/) ? 's' : 'd'], bar: ['barbell-calf-raise', 1, 's'], smith: ['barbell-calf-raise', 1, 'd'], db: ['barbell-calf-raise', F.dbLeg, 'e'] }));
  }

  // Pushing.
  if (has(n, /shrug/)) return W(byEq(e, { bar: ['barbell-shrug', 1, 's'], db: ['dumbbell-shrug', 1, 's'], machine: ['barbell-shrug', 1, 'e'], smith: ['barbell-shrug', 1, 'd'], cable: ['dumbbell-shrug', 2, 'e'] }));
  if (has(n, /\bfl(y|ye|yes)\b|pec deck|crossover|cross over|squeeze press|svend/) && !has(n, /reverse|rear|butterfly stretch/)) {
    const k = has(n, /incline|decline|low|high/) ? 0.95 : 1;
    return W(byEq(e, { db: ['dumbbell-fly', k, k === 1 ? 's' : 'd'], cable: ['cable-fly', k, k === 1 ? 's' : 'd'], machine: ['machine-chest-fly', 1, 's'], bar: ['dumbbell-fly', 2, 'e'] }));
  }
  if (has(n, /pullover|pull over/)) return W(byEq(e, { db: ['dumbbell-fly', 1.6, 'e'], bar: ['straight-arm-pulldown', 1, 'e'], cable: ['straight-arm-pulldown', 1, 'd'], machine: ['straight-arm-pulldown', 1.2, 'e'] }));
  const bench = has(n, /bench press|chest press|floor press|press on bench|board press|pin press|\bjm press|spoto|larsen|guillotine/) ||
    (has(n, /\bpress\b/) && /pectorals|chest/.test(n)) ||
    (has(n, /(incline|decline|flat|wide[\s-]grip|close[\s-]grip|reverse[\s-]grip) (\w+ )?press/) && !has(n, /shoulder|overhead|military|leg|calf|pallof/));
  if (bench) {
    const close = has(n, /close[\s-]?grip|narrow|jm (bench )?press|triceps press/);
    const inc = has(n, /incline/), dec = has(n, /decline/), floor = has(n, /floor/);
    const pause = has(n, /pause|spoto|larsen|pin press/) ? 0.92 : has(n, /board/) ? 1.1 : has(n, /reverse grip/) ? 0.95 : has(n, /jm (bench )?press/) ? 0.7 : 1;
    if (e === 'machine' || has(n, /chest press/) && e !== 'db' && e !== 'bar') return W(byEq(e, { machine: ['chest-press', inc ? F.incline : 1, inc ? 'd' : 's'], cable: ['chest-press', 0.8, 'e'], db: ['dumbbell-bench-press', 1, 'e'], held: ['dumbbell-bench-press', 1, 'e'] }));
    if (e === 'db' || e === 'kb') {
      if (inc) return W(S('incline-dumbbell-bench-press', pause, pause === 1 ? 's' : 'e'));
      return W(S('dumbbell-bench-press', (dec ? F.decline : floor ? F.floor : close ? 0.9 : 1) * pause, dec || floor || close || pause !== 1 ? 'd' : 's'));
    }
    if (e === 'smith') return W(S('smith-machine-bench-press', (inc ? F.incline : dec ? F.decline : close ? 0.95 : 1) * pause, inc || dec || close || pause !== 1 ? 'd' : 's'));
    if (inc) return W(byEq(e, { bar: ['incline-bench-press', pause, pause === 1 ? 's' : 'e'], cable: ['chest-press', F.incline * 0.8, 'e'] }));
    if (dec) return W(byEq(e, { bar: ['decline-bench-press', pause, pause === 1 ? 's' : 'e'], cable: ['chest-press', 0.8, 'e'] }));
    if (floor) return W(byEq(e, { bar: ['floor-press', 1, 's'] }));
    if (close) return W(byEq(e, { bar: ['close-grip-bench-press', pause, pause === 1 ? 's' : 'e'] }));
    return W(byEq(e, { bar: ['bench-press', pause, pause === 1 ? 's' : 'e'], cable: ['chest-press', 0.8, 'e'], held: ['dumbbell-bench-press', 1.6, 'e'] }));
  }
  if (has(n, /push press|push jerk/)) return W(byEq(e, { bar: ['push-press', 1, 's'], db: ['push-press', F.dbOhp, 'd'] }));
  if (has(n, /arnold/)) return W(byEq(e, { db: ['dumbbell-shoulder-press', 0.85, 'e'] }));
  const ohp = has(n, /shoulder press|overhead press|military|\bohp\b|z press|behind (the )?neck press|landmine press|bradford|press overhead|seated press|standing press|kettlebell press|bottoms up press|viking press|\bpress$/) && !has(n, /leg press|bench|chest|pallof/);
  if (ohp) {
    const seated = has(n, /seated|sitting/);
    const k = has(n, /z press/) ? 0.85 : has(n, /behind/) ? 0.9 : has(n, /bottoms up/) ? 0.7 : 1;
    if (has(n, /landmine/)) return W(S('shoulder-press', isOne(n) || has(n, /one arm|single arm/) ? 0.7 : 1.2, 'e'));
    if (e === 'db' || e === 'kb') return W(S(seated ? 'seated-dumbbell-shoulder-press' : 'dumbbell-shoulder-press', k * (isOne(n) ? 0.95 : 1), k === 1 && !isOne(n) ? 's' : 'e'));
    if (e === 'machine') return W(S('machine-shoulder-press', 1, 's'));
    if (e === 'smith') return W(S('seated-shoulder-press', k, 'e'));
    if (has(n, /military/)) return W(byEq(e, { bar: ['military-press', k, k === 1 ? 's' : 'e'] }));
    return W(byEq(e, { bar: [seated ? 'seated-shoulder-press' : 'shoulder-press', k, k === 1 ? 's' : 'e'], cable: ['machine-shoulder-press', 0.8, 'e'], held: ['dumbbell-shoulder-press', 1.6, 'e'] }));
  }
  if (has(n, /lateral raise|side raise|lateral delt|lateral fly|y raise|lu raise/)) return W(byEq(e, { db: ['dumbbell-lateral-raise', 1, has(n, /^dumbbell lateral raise$/) ? 's' : 'd'], cable: ['cable-lateral-raise', 1, 's'], machine: ['dumbbell-lateral-raise', 2, 'e'], bar: ['dumbbell-lateral-raise', 2, 'e'] }));
  if (has(n, /front raise|front delt raise|plate raise|front lift/)) return W(byEq(e, { db: ['dumbbell-lateral-raise', 1.2, 'e'], cable: ['cable-lateral-raise', 1.2, 'e'], bar: ['dumbbell-lateral-raise', 2.4, 'e'], held: ['dumbbell-lateral-raise', 2.4, 'e'], machine: ['dumbbell-lateral-raise', 2.4, 'e'] }));
  if (has(n, /face pull/)) return W(byEq(e, { cable: ['face-pull', 1, 's'], machine: ['face-pull', 1, 'e'] }));
  if (has(n, /rear delt|reverse fl(y|ye)|rear fl(y|ye)|rear lateral|bent over lateral|bent[\s-]over raise|rear raise|reverse pec/)) return W(byEq(e, { db: ['dumbbell-lateral-raise', 0.9, 'e'], cable: ['cable-lateral-raise', 0.9, 'e'], machine: ['machine-chest-fly', 0.6, 'e'], bar: ['dumbbell-lateral-raise', 1.8, 'e'] }));
  if (has(n, /upright row/)) return W(byEq(e, { bar: ['upright-row', 1, 's'], db: ['upright-row', 0.45, 'e'], cable: ['upright-row', 1, 'e'], smith: ['upright-row', 1, 'e'] }));

  // Pulling.
  if (has(n, /straight[\s-]arm (pull|push)down|stiff arm pulldown|lat push ?down/)) return W(byEq(e, { cable: ['straight-arm-pulldown', 1, 's'], machine: ['straight-arm-pulldown', 1, 'e'] }));
  if (has(n, /pulldown|pull[\s-]down|lat pull/)) {
    const close = has(n, /close|narrow|v[\s-]bar|neutral|underhand|reverse grip|supinated/);
    return W(byEq(e, { cable: [close ? 'close-grip-lat-pulldown' : 'lat-pulldown', 1, (close && has(n, /close/)) || has(n, /^(cable )?(wide grip )?lat pulldown$/) ? 's' : 'd'], machine: ['lat-pulldown', 1, 'd'] }));
  }
  if (has(n, /\brows?\b|\browing\b/) && !has(n, /upright|rowing machine/)) {
    if (has(n, /t[\s-]bar/)) return W(byEq(e, { bar: ['t-bar-row', 1, 's'], machine: ['t-bar-row', 1, 'e'] }));
    if (has(n, /pendlay/)) return W(byEq(e, { bar: ['pendlay-row', 1, 's'] }));
    if (has(n, /landmine|meadows/)) return W(S('t-bar-row', isOne(n) || has(n, /one arm|meadows/) ? 0.5 : 1, 'e'));
    if (e === 'db' || e === 'kb') return W(S('dumbbell-row', isOne(n) || has(n, /one arm|single arm/) ? 1 : 0.85, has(n, /^dumbbell (one arm )?(bent over )?row$/) ? 's' : 'e'));
    if (e === 'cable') return W(S('seated-cable-row', 1, has(n, /seated/) ? 's' : 'd'));
    if (e === 'machine') return W(S('machine-row', 1, 's'));
    return W(byEq(e, { bar: ['bent-over-row', has(n, /seal|chest supported/) ? 0.85 : 1, has(n, /bent over|bent-over/) ? 's' : 'd'], smith: ['bent-over-row', 1, 'e'] }));
  }

  // Arms.
  if (has(n, /wrist curl|wrist flexion|wrist extension|reverse wrist|wrist roller|forearm curl/)) {
    const rev = has(n, /reverse|extension|roller/) ? 0.6 : 1;
    return W(byEq(e, { bar: ['wrist-curl', rev, rev === 1 ? 's' : 'e'], db: ['wrist-curl', 0.45 * rev, 'e'], cable: ['wrist-curl', 0.8 * rev, 'e'] }));
  }
  if (has(n, /farmer|suitcase carry|carry|walk/) && !has(n, /walking lunge/)) return W(byEq(e, { db: ['dumbbell-shrug', 0.9, 'e'], bar: ['hex-bar-deadlift', 0.75, 'e'], held: ['dumbbell-shrug', 1.6, 'e'] }));
  if (has(n, /curl/) && !has(n, /leg curl|hamstring|curl[\s-]?up|nordic/)) {
    if (has(n, /reverse|pronated|overhand/)) return W(byEq(e, { bar: ['reverse-barbell-curl', 1, 's'], db: ['dumbbell-curl', 0.7, 'e'], cable: ['cable-bicep-curl', 0.75, 'e'] }));
    if (has(n, /hammer|neutral|rope/)) return W(byEq(e, { db: ['hammer-curl', 1, 's'], cable: ['cable-bicep-curl', 0.9, 'e'], bar: ['ez-bar-curl', 1, 'e'] }));
    if (has(n, /preacher|scott/)) return W(byEq(e, { bar: ['preacher-curl', 1, 's'], db: ['dumbbell-curl', 0.9, 'e'], machine: ['machine-bicep-curl', 1, 'e'], cable: ['preacher-curl', 1, 'e'] }));
    const k = has(n, /concentration/) ? 0.9 : has(n, /incline|spider|drag|zottman|bayesian|21s/) ? 0.85 : 1;
    if (e === 'ez') return W(S('ez-bar-curl', k, k === 1 ? 's' : 'e'));
    return W(byEq(e, { bar: ['barbell-curl', k, k === 1 ? 's' : 'e'], db: ['dumbbell-curl', k, k === 1 ? 's' : 'd'], cable: ['cable-bicep-curl', k, k === 1 ? 's' : 'e'], machine: ['machine-bicep-curl', 1, 's'] }));
  }
  if (has(n, /pushdown|push[\s-]down|press[\s-]?down/)) {
    if (has(n, /rope/)) return W(byEq(e, { cable: ['tricep-rope-pushdown', 1, 's'] }));
    return W(byEq(e, { cable: ['tricep-pushdown', has(n, /reverse|underhand/) ? 0.75 : 1, has(n, /reverse|underhand/) ? 'e' : 's'], machine: ['tricep-pushdown', 1, 'e'] }));
  }
  if (has(n, /skull|lying tricep|lying triceps|french press|tricep(s)? extension|triceps? press|overhead extension|kickback|tate press|close[\s-]grip press|dip machine|tricep(s)? dip/)) {
    if (has(n, /dip machine|seated dip|tricep(s)? dip/)) return W(byEq(e, { machine: ['tricep-pushdown', 2, 'e'] }));
    if (has(n, /kickback/)) return W(byEq(e, { db: ['lying-tricep-extension', 0.25, 'e'], cable: ['tricep-pushdown', 0.3, 'e'] }));
    const overhead = has(n, /overhead|french|seated/);
    return W(byEq(e, {
      bar: ['lying-tricep-extension', overhead ? 0.85 : 1, overhead ? 'e' : 's'], db: ['lying-tricep-extension', isOne(n) ? 0.35 : has(n, /lying|skull/) ? 0.4 : 0.8, 'e'],
      cable: [overhead ? 'tricep-rope-pushdown' : 'tricep-pushdown', overhead ? 0.9 : 1, 'e'], machine: ['tricep-pushdown', 1.3, 'e'],
    }));
  }
  // Trunk with a load.
  if (has(n, /crunch|sit[\s-]?up|ab |abdominal|twist|woodchop|wood chop|torso rotation|trunk rotation|side bend|oblique|pallof|leg raise|knee raise/) && !has(n, /shoulder|external|internal|wrist/)) {
    if (has(n, /side bend|oblique bend/)) return W(byEq(e, { db: ['dumbbell-row', 0.8, 'e'], cable: ['cable-crunch', 0.6, 'e'], bar: ['dumbbell-row', 1.2, 'e'] }));
    if (has(n, /woodchop|wood chop|rotation|twist|pallof/)) return W(byEq(e, { cable: ['cable-crunch', 0.5, 'e'], machine: ['cable-crunch', 0.7, 'e'], db: ['cable-crunch', 0.25, 'e'], held: ['cable-crunch', 0.25, 'e'] }));
    return W(byEq(e, { cable: ['cable-crunch', 1, has(n, /^(kneeling )?cable crunch$/) ? 's' : 'd'], machine: ['cable-crunch', 1, 'e'], db: ['crunches', 1, 'e'], held: ['crunches', 1, 'e'], bar: ['crunches', 1, 'e'] }));
  }
  return null;
}

/* Weighted crunches and sit-ups are graded as the bodyweight movement with the weight added. */
function addedWeight(spec) {
  if (spec?.std === 'crunches' && spec.share == null) return { ...spec, k: 1, share: 0.4 };
  return spec;
}

/* ---------------- by muscle, for what no rule names ---------------- */
const BY_MUSCLE = {
  chest: { db: ['dumbbell-fly', 1], cable: ['cable-fly', 1], machine: ['machine-chest-fly', 1], bar: ['bench-press', 0.8], bw: ['push-ups', 0.64] },
  'front-delts': { db: ['dumbbell-lateral-raise', 1.2], cable: ['cable-lateral-raise', 1.2], machine: ['machine-shoulder-press', 1], bar: ['shoulder-press', 0.8], bw: ['handstand-push-ups', 0.55] },
  'side-delts': { db: ['dumbbell-lateral-raise', 1], cable: ['cable-lateral-raise', 1], machine: ['dumbbell-lateral-raise', 2], bar: ['upright-row', 1] },
  'rear-delts': { db: ['dumbbell-lateral-raise', 0.9], cable: ['face-pull', 0.7], machine: ['machine-chest-fly', 0.6], bar: ['bent-over-row', 0.6], bw: ['bent-over-row', 0.4, true] },
  lats: { db: ['dumbbell-row', 1], cable: ['lat-pulldown', 1], machine: ['lat-pulldown', 1], bar: ['bent-over-row', 1], bw: ['pull-ups', 1] },
  'upper-back': { db: ['dumbbell-row', 1], cable: ['seated-cable-row', 1], machine: ['machine-row', 1], bar: ['bent-over-row', 1], bw: ['bent-over-row', 0.6, true] },
  trapezius: { db: ['dumbbell-shrug', 1], bar: ['barbell-shrug', 1], cable: ['dumbbell-shrug', 2], machine: ['barbell-shrug', 1] },
  biceps: { db: ['dumbbell-curl', 1], bar: ['barbell-curl', 1], cable: ['cable-bicep-curl', 1], machine: ['machine-bicep-curl', 1], bw: ['chin-ups', 1] },
  triceps: { db: ['lying-tricep-extension', 0.4], bar: ['lying-tricep-extension', 1], cable: ['tricep-pushdown', 1], machine: ['tricep-pushdown', 1.3], bw: ['dips', 0.8] },
  forearm: { db: ['wrist-curl', 0.45], bar: ['wrist-curl', 1], cable: ['wrist-curl', 0.8], machine: ['wrist-curl', 1], bw: ['dead-hang', 1] },
  abs: { cable: ['cable-crunch', 1], machine: ['cable-crunch', 1], db: ['crunches', 0.4, true], bar: ['crunches', 0.4, true], bw: ['crunches', 0.4] },
  obliques: { cable: ['cable-crunch', 0.6], machine: ['cable-crunch', 0.6], db: ['dumbbell-row', 0.8], bw: ['crunches', 0.35] },
  'lower-back': { bar: ['good-morning', 1], db: ['good-morning', 0.4], bw: ['back-extension', 0.6], machine: ['back-extension', 0.6, true], cable: ['romanian-deadlift', 0.5] },
  gluteal: { bar: ['hip-thrust', 1], machine: ['hip-thrust', 1], db: ['hip-thrust', 0.45], cable: ['hip-abduction', 0.3], bw: ['glute-bridge', 0.6] },
  quadriceps: { bar: ['squat', 1], smith: ['squat', F.smith], db: ['goblet-squat', 0.75], machine: ['leg-extension', 1], cable: ['leg-extension', 0.55], bw: ['bodyweight-squat', 0.88] },
  hamstring: { bar: ['romanian-deadlift', 1], db: ['romanian-deadlift', 0.45], machine: ['lying-leg-curl', 1], cable: ['lying-leg-curl', 0.55], bw: ['lying-leg-curl', 0.3, true] },
  adductors: { machine: ['hip-adduction', 1], cable: ['hip-adduction', 0.3], bar: ['sumo-deadlift', 0.8], db: ['goblet-squat', 1] },
  'hip-flexors': { machine: ['hip-adduction', 0.6], cable: ['hip-adduction', 0.3], bw: ['hanging-leg-raise', 0.25] },
  calves: { machine: ['machine-calf-raise', 1], bar: ['barbell-calf-raise', 1], db: ['barbell-calf-raise', F.dbLeg], bw: ['machine-calf-raise', 1, true] },
  tibialis: { machine: ['seated-calf-raise', 0.4], db: ['seated-calf-raise', 0.2], bw: ['seated-calf-raise', 0.3, true] },
  serratus: { cable: ['cable-fly', 0.6], db: ['dumbbell-fly', 0.6], bar: ['bench-press', 0.5], bw: ['push-ups', 0.5] },
};
function byMuscle(muscle, e) {
  const t = BY_MUSCLE[muscle];
  if (!t) return null;
  let c = e, seen = 0;
  while (c && !t[c] && seen++ < 4) c = FALLBACK_EQ[c] || (c === 'bw' ? null : 'bw');
  // Your body and no weight, on a muscle with no bodyweight test of its own: reps against the
  // crunch table, the high-rep bodyweight test Strength Level has.
  const hit = t[c] || t.bw || (e === 'bw' || e === 'other' ? ['crunches', 0.4] : null);
  if (!hit) return null;
  const [std, k, bodyShare] = hit;
  const row = SOURCED[std];
  // A bodyweight row, or a load row read with your body as the load.
  if (row.kind === 'reps' || row.kind === 'sec') return { std, k: 1, conf: 'g', ...(row.kind === 'reps' ? { share: k } : {}) };
  if (bodyShare || (c === 'bw' && !t.bw)) return { std, k: 1, conf: 'g', share: k };
  return { std, k: f2(k * (e === 'held' && row.bell ? 1.6 : 1)), conf: 'g' };
}

/**
 * The standard an exercise is graded on. `ex`: a catalogue row (`n`, `eq`, `cat`, `bp`, `tg`, `hd`)
 * or one of your own exercises (`n` or `name`, `eq`, `bp`, `tg`); `muscle`: its main muscle as a
 * lib/muscles.js slug, for the last rule.
 */
export function classify(ex, muscle = null) {
  const n = String(ex?.n ?? ex?.name ?? '').toLowerCase().replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim();
  const e = eqOf(ex || {});
  const cat = String(ex?.cat || ex?.category || '').toLowerCase();
  if (!n) return NONE('unknown');
  const run = endurance(n, e, ex);
  if (run) return run;
  const why = notRankable(n, e, ex);
  if (why) return NONE(why);
  const cardio = String(ex.bp || '').toLowerCase() === 'cardio' || cat === 'cardio';
  const h = hold(n, e, ex);
  if (h) return h;
  if (cat === 'plyometrics' && !has(n, /push[\s-]?up|burpee|pull[\s-]?up|dip/) && !(e !== 'bw' && has(n, /squat|lunge/))) return NONE('jump');
  // A band: graded like the same movement on a cable, from the resistance of the bands the set was
  // done with (lib/bands.js, kg per band); on a bodyweight movement a band named "assisted" helps.
  if (e === 'band') {
    const bb = bodyweight(n, 'bw');
    if (bb && !bb.none) return { ...addedWeight(bb), conf: 'e', band: has(n, /assist/) ? 'assist' : 'add' };
    const lb = load(n, 'cable', muscle) || byMuscle(muscle, 'cable');
    return lb ? { ...addedWeight(lb), conf: 'e', band: 'load' } : NONE('unknown');
  }
  const b = bodyweight(n, e);
  if (b) return addedWeight(b);
  if (cardio) {
    if (has(n, /walk/)) return NONE('walk');
    return NONE(e === 'machine' ? 'machine' : 'drill');
  }
  if (e === 'wheel') return BW('hanging-leg-raise', 0.5, 'e');
  const l = load(n, e, muscle);
  if (l) return addedWeight(l);
  if (cat === 'plyometrics') return NONE('jump');
  if (e === 'rope' || e === 'tire') return NONE('drill');
  const m = byMuscle(muscle, e);
  if (m) return m;
  return NONE('unknown');
}

/** Why an exercise is not rankable, as English keys for t() (the app shows them). */
export const WHY_NONE = {
  stretch: 'Stretches and mobility work are not a strength test.',
  drill: 'Drills and conditioning have no weight or time that compares between people.',
  assist: 'A partner’s or a jump’s help is not a known weight.',
  machine: 'Cardio machine settings differ from one machine to the next.',
  jump: 'Jumps are scored by height or distance, which the app does not log.',
  walk: 'Walking is not graded.',
  hold: 'Holding a weight still has no published standard.',
  balance: 'Balance work is not a strength test.',
  unknown: 'No standard fits this exercise yet.',
};
