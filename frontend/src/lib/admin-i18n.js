import { getLang } from './i18n-core.js'
import it from '../admin-locales/it.js'
import zh from '../admin-locales/zh.js'

// Operator-only dashboard packs. English is the source and remains the fallback for any key a
// pack does not carry.
const PACKS = { it, zh }

export function adminT(source, ...args) {
  const pack = PACKS[getLang()]
  let value = (pack && pack[source]) || source
  for (let i = 0; i < args.length; i++) value = value.replaceAll('{' + i + '}', () => String(args[i]))
  return value
}
