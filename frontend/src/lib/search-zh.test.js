import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { _setLangState } from './i18n-core.ts'
import { EXDB, searchExercises } from './exercises.ts'
import { ZH_SYNONYMS, splitZh, zhReadings } from './search-zh.ts'
import ZH_NAMES from '../exercise-names/zh.js'
import ZH_TW_NAMES from '../exercise-names/zh-TW.js'

const NAMES = { zh: ZH_NAMES, 'zh-TW': ZH_TW_NAMES }

describe('splitZh', () => {
  it('cuts a Chinese query word around the gym-speak in it, longest first', () => {
    expect(splitZh('坐姿器械推肩', 'zh')).toEqual(['坐姿', '器械', '推肩'])
    expect(splitZh('单臂高位下拉', 'zh')).toEqual(['单臂', '高位下拉'])
    expect(splitZh('小燕飞', 'zh')).toEqual(['小燕飞'])
    expect(splitZh('坐姿器械推肩', 'zh-TW')).toEqual(['坐姿', '器械', '推肩'])
    expect(splitZh('雙槓臂屈伸', 'zh-TW')).toEqual(['雙槓', '臂屈伸'])
  })

  it('leaves a word without gym-speak, and every non-Chinese word, whole', () => {
    expect(splitZh('哈克深蹲', 'zh')).toEqual(['哈克深蹲'])
    expect(splitZh('bench', 'zh')).toEqual(['bench'])
    expect(splitZh('t杆', 'zh')).toEqual(['t杆'])
  })

  it('cuts by the list of the language in use', () => {
    expect(splitZh('龙门架夹胸', 'zh')).toEqual(['龙门架', '夹胸'])
    expect(splitZh('龙门架夹胸', 'zh-TW')).toEqual(['龙门架夹胸'])
  })
})

// The two scripts read the same word differently: "斜板" is an incline in zh and the sled in zh-TW,
// where the catalogue already says it.
it('reads gym-speak by the language in use', () => {
  expect(zhReadings('斜板', 'zh')).toEqual(['上斜'])
  expect(zhReadings('斜板', 'zh-TW')).toEqual([])
  expect(zhReadings('高位下拉', 'en')).toEqual(zhReadings('高位下拉', 'zh'))
})

// Every reading has to be a word its own catalogue uses, or the entry finds nothing.
it.each(Object.keys(ZH_SYNONYMS))('reads %s gym-speak only as words its catalogue names contain', lang => {
  const names = Object.values(NAMES[lang]).map(n => n.toLowerCase())
  for (const [word, readings] of Object.entries(ZH_SYNONYMS[lang])) {
    expect(word, word).toBe(word.toLowerCase())
    for (const r of readings) expect(names.some(n => n.includes(r)), `${word} → ${r}`).toBe(true)
  }
})

const ids = query => searchExercises(EXDB, query).map(e => e.id)

describe('the exercise search in simplified Chinese', () => {
  beforeAll(() => { _setLangState('zh', {}, null, ZH_NAMES) })
  afterAll(() => { _setLangState('en', null, null, null) })

  it.each([
    ['器械推肩', '1454'],      // 杠杆坐姿肩部推举
    ['坐姿器械推肩', '1454'],
    ['倒蹬', '2267'],          // 杠杆坐姿腿举
    ['高位下拉', '0198'],      // 绳索下拉
    ['T杆划船', '0606'],       // 杠杆T杠划船
    ['坐式推胸', '10671'],     // 杠杆配重片坐姿推胸
    ['两头起', '3622'],        // V字起
    ['燕式', '3436'],          // 超人式
    ['器械 腿屈伸', '0585'],   // 杠杆腿屈伸, with a space typed
  ])('finds %s', (query, id) => {
    expect(ids(query)).toContain(id)
  })

  it('still finds a Chinese word inside a name as typed', () => {
    expect(ids('哈克深蹲')).toContain('0743')   // 滑车哈克深蹲
  })

  it('reads 推肩 as the shoulder presses, not every press', () => {
    const names = searchExercises(EXDB, '推肩').map(e => ZH_NAMES[e.id])
    expect(names.length).toBeGreaterThan(0)
    for (const n of names) expect(n).not.toContain('小腿')
    for (const id of ids('器械推肩').slice(0, 3)) expect(ZH_NAMES[id]).toMatch(/^杠杆.*(肩部|军事)推举/)
  })

  it('keeps a reading to the exercises that say it', () => {
    const names = searchExercises(EXDB, '倒蹬').map(e => ZH_NAMES[e.id])
    expect(names.length).toBeGreaterThan(0)
    for (const n of names) expect(n).toContain('腿举')
  })
})

describe('the exercise search in traditional Chinese', () => {
  beforeAll(() => { _setLangState('zh-TW', {}, null, ZH_TW_NAMES) })
  afterAll(() => { _setLangState('en', null, null, null) })

  it.each([
    ['器械推肩', '1454'],      // 槓桿式坐姿肩推
    ['倒蹬', '2267'],          // 槓桿式坐姿腿推舉
    ['高位下拉', '0198'],      // 滑輪下拉
    ['T桿划船', '0606'],       // 槓桿式T槓划船
    ['兩頭起', '3622'],        // V字上舉
    ['器械腿屈伸', '0585'],    // 槓桿式腿伸展
    ['俯臥撐', '0662'],        // 伏地挺身
    ['硬拉', '0032'],          // 槓鈴硬舉
    ['平板支撐', '0463'],      // 前棒式
    ['坐式推胸', '10671'],     // 槓桿式配重片坐姿胸推
  ])('finds %s', (query, id) => {
    expect(ids(query)).toContain(id)
  })

  it('does not read 斜板 as an incline, the zh-TW name of the sled', () => {
    expect(ids('斜板哈克深蹲')).toContain('0743')   // 斜板哈克深蹲
    for (const id of ids('斜板')) expect(ZH_TW_NAMES[id]).toContain('斜板')
  })
})
