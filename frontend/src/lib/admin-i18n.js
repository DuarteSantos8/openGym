import { getLang } from './i18n-core.ts'
import fi from '../admin-locales/fi.js'
import it from '../admin-locales/it.js'
import zh from '../admin-locales/zh.ts'

// Operator-only dashboard packs. English is the source and remains the fallback for any key a
// pack does not carry.
const PACKS = { fi, it, zh }

/** Whether the selected language has its own admin pack, rather than falling back to English. */
export const adminHasPack = lang => !!PACKS[lang]

export function adminT(source, ...args) {
  const pack = PACKS[getLang()]
  let value = (pack && pack[source]) || source
  for (let i = 0; i < args.length; i++) value = value.replaceAll('{' + i + '}', () => String(args[i]))
  return value
}

// One sentence from translated parts, with the language's own comma and full stop (QA 12-13: the
// activity log read "23 个事件, 保留 90 天, 不含 IP 地址." with ASCII punctuation in Chinese).
const PUNCT = { zh: ['，', '。'], 'zh-TW': ['，', '。'], ja: ['、', '。'], ar: ['، ', '.'], fa: ['، ', '.'] }
export function adminSentence(parts) {
  const [comma, stop] = PUNCT[getLang()] || [', ', '.']
  return parts.filter(Boolean).join(comma) + stop
}
