// The lifts by the words people use in their own language (lib/search-words.ts): ten searches and
// more per language, each with the lift that has to be among the first three. An id is the one
// exercise meant, a pattern goes over the catalogue's English names.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CATALOGUE, EXIDX, matchExercise, normalizeStr, searchExercises } from './exercises.ts'
import { LOCAL_WORDS, endingsOf, readLocalWords } from './search-words.ts'
import { WANTED as ENGLISH } from './search-rank.queries.js'
import { registerExerciseAliases } from './exercise-aliases.js'
import { _setLangState, exerciseNamesSearched } from './i18n-core.ts'

const names = import.meta.glob('../exercise-names/*.js', { import: 'default' })
const locales = import.meta.glob('../locales/*.js', { import: 'default' })
const use = async lang => _setLangState(lang, lang === 'en' ? {} : await locales[`../locales/${lang}.js`](), null, await names[`../exercise-names/${lang}.js`]?.() || null)
const top = (q, n = 3) => searchExercises(CATALOGUE, q).slice(0, n)
// Dozens of searches over the whole catalogue in one test: a busy machine needs more than 5 seconds.
vi.setConfig({ testTimeout: 60000 })
afterEach(() => { _setLangState('en', {}, null, null) })

const SQUAT = '0043', BENCH = '0025', DEAD = '0032', PULL = '0652', PUSH = '0662', ROW = '0027', SIDE = '0334'
const LATS = '0198', LEGPRESS = '0739', LEGEXT = '0585', LEGCURL = '0586', PLANK = '0463', THRUST = '1060', DBBENCH = '0289', ONEARM = '0292'
const CALF = /calf (raise|press)/, LUNGE = /lunge/, CURL = /^(barbell|dumbbell) (biceps )?curl$/, OHP = /(shoulder|military|overhead) press/, ABS = /crunch|plank/, DIP = /\bdip/
const GLUTES = /hip thrust|bridge/, FLY = /fly/, TREAD = /treadmill/, BIKE = /bike|cycl/, ROPE = /jump rope|skipping|rope/, SITUP = /sit.?up/

const WANTED = {
  de: [['kniebeugen', SQUAT], ['liegestütze', PUSH], ['klimmzüge', PULL], ['kh bankdrücken', DBBENCH], ['lh rudern', ROW], ['lh kniebeuge', SQUAT], ['seitheben', SIDE], ['kh seitheben', SIDE],
    ['po', THRUST], ['latziehen', LATS], ['beinbeuger', LEGCURL], ['beinstrecker', LEGEXT], ['ausfallschritte', LUNGE], ['hüftstoß', THRUST], ['schrägbankdrücken', '0047'],
    ['butterfly', /pec deck|seated fly/], ['butterfly reverse', '0602'], ['bizepscurls', CURL], ['einarmiges rudern', /(one|single) arm.*row/], ['klimmzuege', PULL], ['bankdruecken', BENCH], ['laufband', TREAD], ['rudergerät', '1161'], ['trizepsdrücken', /pushdown/]],
  fr: [['rowing barre', ROW], ['rowing haltère', /dumbbell.*row/], ['tractions', PULL], ['pompes', PUSH], ['fentes', LUNGE], ['dc', BENCH], ['sdt', DEAD], ['tirage poitrine', LATS],
    ['élévations latérales', SIDE], ['presse à cuisses', LEGPRESS], ['gainage', PLANK], ['oiseau', /reverse fly/], ['curl marteau', /hammer curl/], ['mollets', CALF], ['rameur', '1161']],
  es: [['sentadillas', SQUAT], ['press banca', BENCH], ['peso muerto', DEAD], ['dominadas', PULL], ['lagartijas', PUSH], ['remo a una mano', ONEARM], ['jalón al pecho', LATS], ['elevaciones laterales', SIDE],
    ['prensa', LEGPRESS], ['zancadas', LUNGE], ['curl predicador', /preacher curl/], ['encogimientos', /shrug/], ['plancha', PLANK], ['gemelos', CALF], ['caminadora', TREAD]],
  ca: [['esquats', SQUAT], ['press banca', BENCH], ['pes mort', DEAD], ['dominades', PULL], ['flexions', PUSH], ['jaló al pit', LATS], ['elevacions laterals', SIDE], ['premsa', LEGPRESS],
    ['gambades', LUNGE], ['planxa', PLANK], ['bessons', CALF], ['abdominals', ABS]],
  pt: [['supino reto', BENCH], ['agachamento', SQUAT], ['levantamento terra', DEAD], ['peso morto', DEAD], ['rosca direta', '0031'], ['rosca martelo', /hammer curl/], ['elevações', PULL], ['barra fixa', PULL],
    ['flexões', PUSH], ['puxada alta', LATS], ['remada unilateral', ONEARM], ['elevações laterais', SIDE], ['cadeira extensora', LEGEXT], ['mesa flexora', LEGCURL], ['gémeos', CALF], ['prancha', PLANK], ['passadeira', TREAD]],
  'pt-BR': [['supino reto', BENCH], ['agachamento', SQUAT], ['levantamento terra', DEAD], ['terra', DEAD], ['peso morto', DEAD], ['rosca direta', '0031'], ['rosca scott', /preacher curl/], ['barra fixa', PULL],
    ['flexões', PUSH], ['puxada frontal', LATS], ['remada serrote', ONEARM], ['remada curvada', ROW], ['elevação lateral', SIDE], ['cadeira flexora', '0599'], ['panturrilha', CALF], ['crucifixo', FLY], ['elevação pélvica', THRUST], ['esteira', TREAD]],
  it: [['panca', BENCH], ['stacchi', DEAD], ['stacchi rumeni', '0085'], ['trazioni', PULL], ['trazione', PULL], ['flessioni', PUSH], ['alzata laterale', SIDE], ['lento avanti', /military press/], ['rematore', ROW],
    ['croci', FLY], ['pressa', LEGPRESS], ['affondi', LUNGE], ['polpacci', CALF], ['addominali', ABS], ['lat machine', LATS], ['tapis roulant', TREAD]],
  sv: [['knäböj', SQUAT], ['bänkpress', BENCH], ['marklyft', DEAD], ['räckhäv', PULL], ['armhävningar', PUSH], ['latsdrag', LATS], ['sidolyft', SIDE], ['utfall', LUNGE], ['stångrodd', ROW], ['planka', PLANK], ['tåhävningar', CALF], ['rumpa', GLUTES], ['löpband', TREAD]],
  da: [['knæbøjninger', SQUAT], ['bænkpres', BENCH], ['dødløft', DEAD], ['kropshævninger', PULL], ['armbøjninger', PUSH], ['armstrækninger', PUSH], ['sideløft', SIDE], ['udfald', LUNGE], ['træk til bryst', LATS], ['tåhævninger', CALF], ['planke', PLANK], ['mavebøjninger', ABS], ['løbebånd', TREAD]],
  fi: [['kyykyt', SQUAT], ['penkki', BENCH], ['maastaveto', DEAD], ['leuanvedot', PULL], ['punnerrukset', PUSH], ['vipunostot', SIDE], ['ylätalja', LATS], ['askelkyykyt', LUNGE], ['pohkeet', CALF], ['vatsat', ABS], ['pakarat', GLUTES], ['jalkaprässi', LEGPRESS], ['juoksumatto', TREAD]],
  hu: [['guggolások', SQUAT], ['fekvenyomás', BENCH], ['felhúzás', DEAD], ['húzódzkodás', PULL], ['fekvőtámaszok', PUSH], ['oldalemelés', SIDE], ['mellhez húzás', LATS], ['lábtoló', LEGPRESS], ['kitörések', LUNGE], ['vádli', CALF], ['felülés', SITUP], ['tárogatás', FLY], ['futópad', TREAD]],
  cs: [['dřepy', SQUAT], ['benčpres', BENCH], ['mrtvý tah', DEAD], ['shyby', PULL], ['kliky', PUSH], ['tlaky na ramena', OHP], ['upažování', SIDE], ['výpady', LUNGE], ['lýtka', CALF], ['sedy lehy', SITUP], ['břicho', ABS], ['legpress', LEGPRESS], ['běžecký pás', TREAD]],
  pl: [['przysiady', SQUAT], ['wyciskanie na ławce', BENCH], ['martwy ciąg', DEAD], ['podciąganie', PULL], ['pompki', PUSH], ['wiosłowanie', ROW], ['wznosy bokiem', SIDE], ['ściąganie drążka', LATS], ['suwnica', LEGPRESS], ['wykroki', LUNGE], ['łydki', CALF], ['lydki', CALF], ['brzuszki', ABS], ['bieżnia', TREAD]],
  lt: [['pritūpimai', SQUAT], ['štangos spaudimas', BENCH], ['mirties trauka', DEAD], ['prisitraukimai', PULL], ['atsispaudimai', PUSH], ['įtūpstai', LUNGE], ['kojų spaudimas', LEGPRESS], ['pečių spaudimas', OHP], ['atsilenkimai', ABS], ['bicepsas', CURL], ['blauzdos', CALF], ['bėgimo takelis', TREAD]],
  tr: [['squat', SQUAT], ['bench', BENCH], ['ölü kaldırma', DEAD], ['barfiks', PULL], ['şınav', PUSH], ['sinav', PUSH], ['yana açış', SIDE], ['omuz presi', OHP], ['bacak presi', LEGPRESS], ['mekik', ABS], ['karın', ABS], ['kalça', GLUTES], ['baldır', CALF], ['koşu bandı', TREAD]],
  ru: [['приседания', SQUAT], ['жим лёжа', BENCH], ['становая', DEAD], ['подтягивания', PULL], ['отжимания', PUSH], ['махи в стороны', SIDE], ['тяга блока к груди', LATS], ['выпады', LUNGE], ['подъем на бицепс', CURL], ['жим ногами', LEGPRESS], ['пресс', ABS], ['икры', CALF], ['румынка', '0085'], ['брусья', DIP], ['беговая дорожка', TREAD]],
  uk: [['присідання', SQUAT], ['жим лежачи', BENCH], ['станова', DEAD], ['підтягування', PULL], ['віджимання', PUSH], ['махи в сторони', SIDE], ['тяга до грудей', LATS], ['випад', LUNGE], ['підйом на біцепс', CURL], ['жим ногами', LEGPRESS], ['прес', ABS], ['литки', CALF], ['бігова доріжка', TREAD]],
  ar: [['سكوات', SQUAT], ['بنش', BENCH], ['رفعة مميتة', DEAD], ['العقلة', PULL], ['تمرين الضغط', PUSH], ['رفرفة جانبي', SIDE], ['ضغط كتف', OHP], ['سحب أمامي', LATS], ['دامبل بنش', DBBENCH], ['لانجز', LUNGE], ['بطن', ABS], ['سمانة', CALF], ['مشاية', TREAD]],
  he: [['סקוואט', SQUAT], ['לחיצת חזה', BENCH], ['דדליפט', DEAD], ['מתח', PULL], ['שכיבות סמיכה', PUSH], ['חתירה', ROW], ['הרחקה לצדדים', SIDE], ['פולי עליון', LATS], ['לחיצת רגליים', LEGPRESS], ['מכרעים', LUNGE], ['כפיפות בטן', ABS], ['ישבן', GLUTES], ['הליכון', TREAD]],
  fa: [['اسکات', SQUAT], ['پرس سینه', BENCH], ['لیفت', DEAD], ['بارفیکس', PULL], ['شنا سوئدی', PUSH], ['زیر بغل', ROW], ['نشر از جانب', SIDE], ['لت', LATS], ['سرشانه', OHP], ['پلانک', PLANK], ['لانژ', LUNGE], ['ساق پا', CALF], ['تردمیل', TREAD]],
  hi: [['स्क्वाट', SQUAT], ['बेंच प्रेस', BENCH], ['डेडलिफ्ट', DEAD], ['पुलअप', PULL], ['दंड', PUSH], ['साइड रेज', SIDE], ['लैट पुलडाउन', LATS], ['डंबल बेंच प्रेस', DBBENCH], ['लंज', LUNGE], ['पेट', ABS], ['ट्रेडमिल', TREAD]],
  bn: [['স্কোয়াট', SQUAT], ['বেঞ্চ প্রেস', BENCH], ['ডেডলিফ্ট', DEAD], ['পুলআপ', PULL], ['বুকডন', PUSH], ['সাইড রেইজ', SIDE], ['ল্যাট পুলডাউন', LATS], ['ডাম্বল বেঞ্চ প্রেস', DBBENCH], ['লাঞ্জ', LUNGE], ['পেট', ABS], ['ট্রেডমিল', TREAD]],
  id: [['jongkok', SQUAT], ['tekan dada', BENCH], ['dumbel curl', CURL], ['dayung', ROW], ['tekan bahu', OHP], ['bisep', CURL], ['trisep', /triceps|pushdown/], ['betis', CALF], ['bokong', GLUTES], ['perut', ABS], ['lari', '0685'], ['sepeda', BIKE], ['lompat tali', ROPE]],
  vi: [['gánh tạ', SQUAT], ['đẩy ngực', BENCH], ['day nguc', BENCH], ['hít đất', PUSH], ['hít xà', PULL], ['đẩy vai', OHP], ['dang tay', SIDE], ['tay trước', CURL], ['kéo xô', LATS], ['đạp đùi', LEGPRESS], ['gập bụng', ABS], ['mông', GLUTES], ['nhón chân', CALF], ['máy chạy bộ', TREAD], ['chạy bộ', '0685']],
  th: [['สควอท', SQUAT], ['เบนช์เพรส', BENCH], ['เดดลิฟท์', DEAD], ['ดึงข้อ', PULL], ['โหนบาร์', PULL], ['วิดพื้น', PUSH], ['ยกข้าง', SIDE], ['แพลงก์', PLANK], ['ซิทอัพ', SITUP], ['หน้าท้อง', ABS], ['ก้น', GLUTES], ['น่อง', CALF], ['ลู่วิ่ง', TREAD]],
  ja: [['スクワット', SQUAT], ['ベンチ', BENCH], ['デッドリフト', DEAD], ['懸垂', PULL], ['腕立て伏せ', PUSH], ['腹筋', ABS], ['ラットプルダウン', LATS], ['アームカール', CURL], ['ワンハンドロウ', ONEARM], ['ベントオーバーロウ', ROW], ['ダンベルベンチプレス', DBBENCH], ['レッグプレス', LEGPRESS], ['お尻', GLUTES], ['ランニングマシン', TREAD]],
  ko: [['스쿼트', SQUAT], ['벤치 프레스', BENCH], ['데드', DEAD], ['턱걸이', PULL], ['팔굽혀펴기', PUSH], ['사레레', SIDE], ['바벨로우', ROW], ['덤벨로우', /dumbbell.*row/], ['랫풀다운', LATS], ['이두', CURL], ['복근', ABS], ['종아리', CALF], ['러닝머신', TREAD]],
  zh: [['深蹲', SQUAT], ['卧推', BENCH], ['硬拉', DEAD], ['引体', PULL], ['俯卧撑', PUSH], ['划船', ROW], ['侧平举', SIDE], ['高位下拉', LATS], ['肩推', OHP], ['倒蹬', LEGPRESS], ['仰卧起坐', SITUP], ['平板支撑', PLANK], ['夹胸', FLY], ['跑步机', TREAD]],
  'zh-TW': [['深蹲', SQUAT], ['臥推', BENCH], ['硬舉', DEAD], ['單槓', PULL], ['伏地挺身', PUSH], ['划船', ROW], ['側平舉', SIDE], ['高位下拉', LATS], ['腿推', LEGPRESS], ['弓箭步', LUNGE], ['仰臥起坐', SITUP], ['棒式', PLANK], ['夾胸', FLY], ['跑步機', TREAD]],
}

describe.each(Object.entries(WANTED))('%s', (lang, list) => {
  it('finds the lift behind each word in the first three', async () => {
    await use(lang)
    expect(list.length).toBeGreaterThanOrEqual(10)
    const missed = list.filter(([q, w]) => !top(q).some(e => (typeof w === 'string' ? e.id === w : w.test(e.n))))
      .map(([q]) => q + ' -> ' + top(q).map(e => e.id + ' ' + e.n).join(' ; '))
    expect(missed).toEqual([])
  })
})

const LANGS = Object.keys(WANTED)
const wordsOf = s => s.split(/[\s\-()/,]+/).filter(Boolean)
const lines = text => text.split('\n').map(l => l.trim()).filter(Boolean)

it('has a list and ten searches for every language of the app but English', () => {
  const packs = Object.keys(locales).map(f => /([\w-]+)\.js$/.exec(f)[1]).sort()
  expect([...LANGS].sort()).toEqual(packs)
  expect(Object.keys(LOCAL_WORDS).concat('pt-BR').sort()).toEqual(packs)
})

it('each word is there once per language, and stands for something the catalogue has', () => {
  const said = new Set()
  for (const [lang, text] of Object.entries(LOCAL_WORDS)) {
    const seen = new Set()
    for (const line of lines(text)) {
      const [typed, to, more] = line.split(' = ')
      expect(typed && to && more === undefined, lang + ': ' + line).toBe(true)
      said.add(to)
      for (const w of typed.split(' | ')) { const key = normalizeStr(w); expect(seen.has(key), lang + ': ' + w).toBe(false); seen.add(key) }
    }
  }
  for (const to of said) expect(CATALOGUE.some(e => matchExercise(e, to)), to).toBe(true)
})

// The same word in both languages, so an ending taken off it leads nowhere new.
const SAME_WORD = ['reverse > revers', 'extensions > extensio', 'oblique > obliqua', 'oblique > obliqui', 'rower > row']

// What worked before the lists has to work the same: an English search means the same everywhere.
it.each(LANGS)('%s reads no English search as something else', async lang => {
  await use(lang)
  const read = ENGLISH.map(([q]) => q).filter(q => readLocalWords(normalizeStr(q), lang, normalizeStr))
  expect(read).toEqual(lang === 'id' ? ['barbel squat'] : [])
  const named = new Set(CATALOGUE.flatMap(e => exerciseNamesSearched(e).flatMap(n => wordsOf(normalizeStr(n)))))
  const typed = new Set(ENGLISH.flatMap(([q]) => wordsOf(q)))
  const endings = [...typed].flatMap(w => endingsOf(w, lang).filter(f => named.has(f)).map(f => w + ' > ' + f))
  expect(endings.filter(x => !SAME_WORD.includes(x))).toEqual([])
})

it.each(LANGS)('%s: an exercise called just what was typed stays in front of what the word stands for', async lang => {
  await use(lang)
  const byName = new Map(CATALOGUE.map(e => [normalizeStr(exerciseNamesSearched(e)[0]), e]))
  const words = lines(LOCAL_WORDS[lang === 'pt-BR' ? 'pt' : lang]).flatMap(l => l.split(' = ')[0].split(' | ')).map(w => w.replace(/^\^/, ''))
  const pushed = words.filter(w => byName.has(normalizeStr(w)) && !normalizeStr(exerciseNamesSearched(top(w, 1)[0])[0]).startsWith(normalizeStr(w)))
  expect(pushed).toEqual([])
})

it('an exercise of your own with the name comes first, and one word at a time also matches', async () => {
  await use('de')
  const own = { id: 'c1', n: 'Seitheben', bp: 'shoulders', eq: 'dumbbell', custom: true }
  expect(searchExercises([own, ...CATALOGUE], 'seitheben').slice(0, 2).map(e => e.id)).toEqual(['c1', SIDE])
  expect(matchExercise(EXIDX[DBBENCH], 'kh bankdrücken')).toBe(true)
  expect(matchExercise(EXIDX[BENCH], 'kh bankdrücken')).toBe(false)
})

it('a name you gave an exercise yourself stays in front of what the words stand for', async () => {
  await use('de')
  const own = { id: 'c1', n: 'KH Rudern im Stehen', bp: 'back', eq: 'dumbbell', custom: true }
  for (const q of ['kh rud', 'kh rudern']) expect(searchExercises([...CATALOGUE, own], q)[0].id, q).toBe('c1')
  try {
    registerExerciseAliases({ '0095': ['KH Rudern'], '0178': ['Seitheben'] })
    for (const [q, id] of [['kh rudern', '0095'], ['kh rud', '0095'], ['seitheben', '0178']]) expect(top(q, 1).map(e => e.id), q).toEqual([id])
    expect(top('seitheben').map(e => e.id)).toContain(SIDE)
  } finally { registerExerciseAliases({}) }
})

it('a name typed with its brackets is that exercise', async () => {
  await use('hu')
  expect(top(exerciseNamesSearched(EXIDX['2347'])[0], 1).map(e => e.id)).toEqual(['2347'])
})

it('knows the word before it is typed out, and only in its own language', async () => {
  await use('de')
  for (const [q, id] of [['latzie', LATS], ['liegest', PUSH]]) expect(top(q).map(e => e.id), q).toContain(id)
  await use('en')
  expect(top('seitheben')).toEqual([])
})
