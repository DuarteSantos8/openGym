import { getLang } from './i18n-core.js'
import it from '../admin-locales/it.js'
import zh from '../admin-locales/zh.ts'

// Operator-only dashboard packs. English is the source and remains the fallback for any key a
// pack does not carry.
const PACKS = { it, zh }

/** Whether the selected language has its own admin pack, rather than falling back to English. */
export const adminHasPack = lang => !!PACKS[lang]

export function adminT(source, ...args) {
  const pack = PACKS[getLang()]
  let value = (pack && pack[source]) || source
  for (let i = 0; i < args.length; i++) value = value.replaceAll('{' + i + '}', () => String(args[i]))
  return value
}
