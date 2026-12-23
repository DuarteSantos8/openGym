// The ranking in the languages people use the app in: the plain name before its bracketed variations
// (the translated and the English name run together used to hide which was which), and a lift that
// means something else in another language stays that. Measured on 16 languages for 1.4.8.
import { afterEach, expect, it } from 'vitest'
import { CATALOGUE, searchExercises } from './exercises.ts'
import { _setLangState } from './i18n-core.ts'

const names = import.meta.glob('../exercise-names/*.js', { import: 'default' })
const locales = import.meta.glob('../locales/*.js', { import: 'default' })
const use = async lang => _setLangState(lang, await locales[`../locales/${lang}.js`](), null, await names[`../exercise-names/${lang}.js`]())
const top = (q, n) => searchExercises(CATALOGUE, q).slice(0, n).map(e => e.id)
afterEach(() => { _setLangState('en', {}, null, null) })

it.each([
  ['de', [['kniebeuge', '1197'], ['liegestütz', '0662'], ['klimmzug', '0652'], ['kreuzheben', '0032'], ['beinpresse', '0739'], ['bankdrücken', '0025'], ['squat', '0043']]],
  ['fr', [['développé couché', '0025'], ['soulevé de terre', '0032'], ['pompes', '0662'], ['tractions', '0652'], ['course', '0685'], ['curl', '0031']]],
  ['es', [['press de banca', '0025'], ['sentadilla', '1197'], ['dominadas', '0652'], ['flexiones', '0662'], ['remo con barra', '0027'], ['correr', '0685']]],
  ['ru', [['приседание', '1197'], ['становая тяга', '0032'], ['жим лежа', '0025'], ['планка', '0463'], ['бег', '0685']]],
  ['ja', [['スクワット', '1197'], ['ベンチプレス', '0025'], ['サイドレイズ', '0334'], ['プランク', '0463'], ['ランニング', '0685']]],
])('%s opens on the plain, common lift', async (lang, wanted) => {
  await use(lang)
  for (const [q, id] of wanted) expect(top(q, 1), q).toEqual([id])
})

it('keeps the German plural close: "kurzhantel bankdrücken" has the dumbbell bench press', async () => {
  await use('de')
  expect(top('kurzhantel bankdrücken', 3)).toContain('0289')
})

it('"rower" is the bike in Polish, not the rowing machine', async () => {
  await use('pl')
  expect(top('rower', 3)).not.toContain('1161')
})
