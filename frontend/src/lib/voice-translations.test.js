import { afterEach, describe, expect, test } from 'vitest'
import { _setLangState, t, tn } from './i18n-core.js'
import { BRIEF, FACT_LINES } from './voice-styles.js'
import { durationWords, weightWords } from './voice-lines.js'

// The lines the voice speaks must read right aloud in every pack, not only in English (#1393).
const say = async lang => _setLangState(lang, (await import(`../locales/${lang}.js`)).default, null, null)

describe('voice lines in the packs', () => {
  afterEach(() => _setLangState('en', {}, null, null))

  test('Spanish and Portuguese say "one left" for one, and "afternoon" before 22:00', async () => {
    await say('es')
    expect(tn(FACT_LINES.weekMore, FACT_LINES.weekMore, 1)).toMatch(/^Falta 1 /)
    expect(tn(FACT_LINES.weekMore, FACT_LINES.weekMore, 2)).toMatch(/^Faltan 2 /)
    expect(t(FACT_LINES.evening)).toBe('Buenas tardes. A trabajar.')
    expect(t(FACT_LINES.weekCount, 3)).toBe('Entreno número 3 de la semana.')
    expect(durationWords(90)).toBe('1 minuto y 30 segundos')
    await say('pt')
    expect(tn(FACT_LINES.weekMore, FACT_LINES.weekMore, 1)).toMatch(/^Falta 1 /)
    expect(t(FACT_LINES.eveningBare)).toBe('Boa tarde.')
    await say('pt-BR')
    expect(t(FACT_LINES.evening)).toBe('Boa noite. Vamos treinar.')
    expect(t(FACT_LINES.eveningBare)).toBe('Boa noite.')
    expect(tn('Last week at this point, it was {0} workout.', 'Last week at this point, it was {0} workouts.', 2)).toContain('você tinha 2 treinos')
    await say('de')
    expect(t(FACT_LINES.nightBare)).toBe('Späte Einheit.')
    await say('fa')
    expect(t(FACT_LINES.weekTotal, '5')).not.toContain('نقطه')
    await say('it')
    expect(tn(FACT_LINES.weekMore, FACT_LINES.weekMore, 1)).toMatch(/^Ne manca 1 /)
  })

  test('"sets left" and the extra-rep invite take the count in the form of the language', async () => {
    const left = n => tn('{0} set left.', '{0} sets left.', n)
    const rep = n => tn('{0} rep would be a new best at this weight. Only if it’s there.', '{0} reps would be a new best at this weight. Only if it’s there.', n)
    await say('de')
    expect([left(1), left(3)]).toEqual(['Noch 1 Satz.', 'Noch 3 Sätze.'])
    await say('ru')
    expect([left(1), left(2), left(5)]).toEqual(['Остался 1 подход.', 'Осталось 2 подхода.', 'Осталось 5 подходов.'])
    expect([rep(9), rep(11)]).toEqual(['9 повторений стали бы новым рекордом на этом весе. Только если получится.', '11 повторений стали бы новым рекордом на этом весе. Только если получится.'])
    await say('pl')
    expect([left(1), left(2), left(5)]).toEqual(['Została 1 seria.', 'Zostały 2 serie.', 'Zostało 5 serii.'])
    await say('ar')
    expect([left(2), left(3)]).toEqual(['المتبقي 2 مجموعتان.', 'المتبقي 3 مجموعات.'])
    await say('es')
    expect([left(1), left(2)]).toEqual(['Queda 1 serie.', 'Quedan 2 series.'])
    await say('pt-BR')
    expect(t('A longer rest is there if you want it.')).toBe('Se quiser, pode descansar um pouco mais.')
  })

  test('the rest line keeps the count in its own case: no "1 minuta" after a verb', async () => {
    await say('pl')
    expect(t(BRIEF.rest, durationWords(60))).toBe('Odpoczynek: 1 minuta. Przygotuj wszystko.')
    await say('cs')
    expect(t(BRIEF.rest, durationWords(60))).toBe('Odpočinek: 1 minuta. Připrav si všechno.')
    await say('fr')
    expect(t(BRIEF.rest, durationWords(60))).toBe('Tu as 1 minute de repos. Prépare tout.')
  })

  test('a weight after "starting with" or "up to" is never glued to a case ending', async () => {
    await say('ru')
    expect(tn('{0} sets, starting with {1}.', '{0} sets, starting with {1}.', 3, weightWords(22))).toBe('3 подхода, первый: 22 килограмма.')
    expect(tn('{0} warm-up sets, building up to {1}.', '{0} warm-up sets, building up to {1}.', 3, weightWords(22))).toContain('максимум: 22 килограмма')
    await say('lt')
    expect(tn('{0} warm-up sets, building up to {1}.', '{0} warm-up sets, building up to {1}.', 3, weightWords(45))).toContain('didžiausias svoris: 45')
    await say('hu')
    expect(tn('{0} warm-up set, up to {1}.', '{0} warm-up sets, building up to {1}.', 3, weightWords(45))).not.toMatch(/-ig/)
  })

  test('Korean puts "로" after a weight, and the East Asian packs end a name with their own stop', async () => {
    await say('ko')
    expect(tn('{0} sets of {1} at {2}.', '{0} sets of {1} at {2}.', 3, '8회', weightWords(80))).toBe('80킬로로 8회씩 3세트.')
    await say('ja')
    expect(t('{0}.', 'ベンチプレス')).toBe('ベンチプレス。')
    await say('zh')
    expect(t('{0}.', '卧推')).toBe('卧推。')
    _setLangState('en', {}, null, null)
    expect(t('{0}.', 'Bench Press')).toBe('Bench Press.')
  })

  test('a two-part time has no "and" in ja, ko, zh and th, and keeps it elsewhere', async () => {
    expect(durationWords(90)).toBe('1 minute and 30 seconds')
    await say('ko'); expect(durationWords(90)).toBe('1분 30초')
    expect(t('{0}, at {1}', '벤치', '80kg')).toBe('벤치, 80kg')
    await say('ja'); expect(durationWords(90)).toBe('1分30秒')
    await say('zh'); expect(durationWords(90)).toBe('1 分钟30 秒')
  })

  test('Arabic says two and eleven with their own forms', async () => {
    await say('ar')
    expect(tn('{0} round.', '{0} rounds.', 2)).toBe('2 جولتان.')
    expect(tn('{0} round.', '{0} rounds.', 11)).toBe('11 جولة.')
    expect(tn('{0} metre', '{0} metres', 2)).toBe('2 متران')
    expect(tn('{0} metre', '{0} metres', 22)).toBe('22 متر')
  })
})
