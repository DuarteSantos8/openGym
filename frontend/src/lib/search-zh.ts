// Chinese gym-speak for the exercise search. The Chinese catalogue names lead with the equipment
// and say things the formal way ("杠杆坐姿肩部推举"), while people at the gym say "器械推肩", "倒蹬",
// "高位下拉". The search already finds a Chinese word inside a name, so "哈克深蹲" finds "滑车哈克深蹲";
// what it cannot find is a word no catalogue name uses. Each entry here is such a word, read as the
// words the names do use. A query word matches when it or any of its readings does, the same way
// the English shorthand ("ohp", "rdl") works in exercises.ts.
//
// One list per script, because the two catalogues use different words: zh-TW names a cable
// "滑輪" and the sled "斜板", where zh names them "绳索" and "滑车" and says "斜板" for an incline.
// Keys are lower case, as normalizeStr leaves them.
type Readings = Readonly<Record<string, readonly string[]>>

const HANS: Readings = {
  器械: ['杠杆', '滑车', '蝴蝶机'],
  坐式: ['坐姿'],
  // Every shoulder press, not every "推举": that one is the calf press and the bench press too.
  推肩: ['肩部推举', '肩推', '军事推举', '过头推举', '肩上推举', '坐姿推举', '阿诺德推举'],
  肩推: ['肩部推举', '推肩', '军事推举', '过头推举', '肩上推举', '坐姿推举', '阿诺德推举'],
  倒蹬: ['腿举'],
  蹬腿: ['腿举'],
  // The lat pulldown itself is named "绳索下拉", without "高位".
  高位下拉: ['绳索下拉'],
  夹胸: ['飞鸟'],
  反飞鸟: ['反向飞鸟'],
  龙门架: ['绳索'],
  拉索: ['绳索'],
  t杆: ['t杠'],
  两头起: ['v字起', '折刀'],
  燕式: ['超人'],
  小燕飞: ['超人'],
  箭步蹲: ['弓步蹲'],
  斜板: ['上斜'],
  肱二头: ['二头'],
  肱三头: ['三头'],
  // At the gym "臂屈伸" is the dip and every triceps extension; the catalogue keeps it for the dip.
  臂屈伸: ['三头肌伸展', '后踢'],
  屈腿: ['腿弯举'],
  伸腿: ['腿屈伸'],
  健腹轮: ['腹轮'],
  登山跑: ['登山者'],
  过顶: ['过头', '头上'],
  夹腿: ['髋内收'],
  开腿: ['髋外展'],
  单手: ['单臂'],
  抗旋转: ['帕洛夫'],
  举腿: ['抬腿'],
  牧师椅: ['牧师凳'],
}

// The same gym-speak in traditional characters, plus the mainland words a zh-TW name never uses
// ("俯臥撐" is "伏地挺身" there, "硬拉" is "硬舉", "平板支撐" is "棒式").
const HANT: Readings = {
  器械: ['槓桿式', '斜板', '蝴蝶機'],
  機械: ['槓桿式', '斜板', '蝴蝶機'],
  坐式: ['坐姿'],
  推肩: ['肩推', '軍事推舉', '過頭推舉'],
  肩部推舉: ['肩推', '軍事推舉', '過頭推舉'],
  倒蹬: ['腿推'],
  蹬腿: ['腿推'],
  腿舉: ['腿推'],
  // The lat pulldown is "背闊肌下拉", "側向下拉" or plain "滑輪下拉".
  高位下拉: ['背闊肌下拉', '側向下拉', '滑輪下拉'],
  夾胸: ['飛鳥'],
  反飛鳥: ['反向飛鳥'],
  龍門架: ['滑輪'],
  繩索: ['滑輪'],
  纜繩: ['滑輪'],
  拉索: ['滑輪'],
  滑車: ['斜板'],
  t桿: ['t槓'],
  兩頭起: ['v字上舉', 'v字起', '折刀'],
  燕式: ['超人'],
  小燕飛: ['超人'],
  箭步蹲: ['弓步'],
  弓步蹲: ['弓步'],
  肱二頭: ['二頭'],
  肱三頭: ['三頭'],
  // A dip is "撐體" in zh-TW names, a triceps extension "三頭伸展".
  臂屈伸: ['三頭伸展', '後踢', '撐體'],
  屈腿: ['腿彎舉'],
  腿屈伸: ['腿伸展'],
  伸腿: ['腿伸展'],
  健腹輪: ['腹輪', '滾輪'],
  登山跑: ['登山者'],
  過頂: ['過頭'],
  夾腿: ['髖內收'],
  開腿: ['髖外展'],
  單手: ['單臂'],
  抗旋轉: ['帕洛夫'],
  舉腿: ['抬腿'],
  牧師凳: ['牧師椅'],
  俯臥撐: ['伏地挺身'],
  推胸: ['胸推'],
  卷腹: ['捲腹'],
  硬拉: ['硬舉'],
  平板支撐: ['棒式'],
}

// Every other language reads the simplified list: its catalogue names have no Chinese in them, and
// a custom exercise named in Chinese is far more often simplified.
export const ZH_SYNONYMS: Readonly<Record<'zh' | 'zh-TW', Readings>> = { zh: HANS, 'zh-TW': HANT }
const readingsFor = (lang: string): Readings => (lang === 'zh-TW' ? HANT : HANS)
const byLength = (r: Readings) => Object.keys(r).sort((a, b) => b.length - a.length)
const KEYS = new Map<Readings, string[]>([[HANS, byLength(HANS)], [HANT, byLength(HANT)]])

/** What a gym-speak word stands for in the catalogue names of `lang`, or nothing. */
export const zhReadings = (tok: string, lang: string): readonly string[] => readingsFor(lang)[tok] || []

const HAN = /\p{Script=Han}/u

// Chinese is written without spaces, so "坐姿器械推肩" arrives as one query word, and no name holds
// that string. A word that contains gym-speak is cut around it, longest entry first:
// "坐姿器械推肩" is "坐姿", "器械", "推肩", and every piece then has to match, like words typed with
// spaces between them. A word without any gym-speak stays whole, so it still matches as typed.
export function splitZh(tok: string, lang: string): string[] {
  if (!HAN.test(tok)) return [tok]
  const keys = KEYS.get(readingsFor(lang)) || []
  const parts: string[] = []
  let rest = ''
  for (let i = 0; i < tok.length;) {
    const key = keys.find(k => tok.startsWith(k, i))
    if (!key) { rest += tok.charAt(i); i++; continue }
    if (rest) { parts.push(rest); rest = '' }
    parts.push(key)
    i += key.length
  }
  if (rest) parts.push(rest)
  return parts
}
