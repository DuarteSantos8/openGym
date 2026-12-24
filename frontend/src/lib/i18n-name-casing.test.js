import { expect, it } from 'vitest'
import { LANGS } from './i18n.js'

/* exerciseOwnName asks for the language's own lower-casing only where that differs from the plain
   one (1.4.9, speed). Every exercise name of every language, both ways: a new language with rules of
   its own shows up here. */
it('plain lower-casing is the language\'s own for every pack but Turkish and Lithuanian', async () => {
  const packs = import.meta.glob('../exercise-names/*.js')
  const own = []
  for (const [path, load] of Object.entries(packs)) {
    const lang = path.match(/([\w-]+)\.js$/)[1]
    expect(LANGS[lang], lang).toBeTruthy()
    const names = Object.values((await load()).default)
    if ('İIÌ'.toLocaleLowerCase(lang) !== 'İIÌ'.toLowerCase()) { own.push(lang); continue }
    expect(names.filter(n => n.toLocaleLowerCase(lang) !== n.toLowerCase()), lang).toEqual([])
  }
  expect(own).toContain('tr')
  expect(own.filter(l => l !== 'tr' && l !== 'lt')).toEqual([])
}, 60000)
