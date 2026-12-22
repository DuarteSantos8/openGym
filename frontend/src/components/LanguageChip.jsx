// The language, right on the first screen (#1037): the phone apps' welcome screen and the web's
// sign-in screen. Preselected from the device (the language already on screen), one tap opens the
// same list as Settings → Language. The pick belongs to this device until a profile picks its own
// in Settings (lib/default-lang.js rememberLangPick), so a guest's choice never overwrites the
// language of an account that signs in afterwards.
import { useStore } from '../store/useStore.js'
import { t, LANGS, INSTR_LANGS, getLang, setLang, baseLang, useLang } from '../lib/i18n.js'
import { rememberLangPick } from '../lib/default-lang.js'
import { openSelectSheet, Button } from './ui.jsx'

// LANGS is in the order the languages were added; the list a person reads is in alphabetical order
// of each language's own name, the way phone settings show it: Latin script A to Z, then the other
// scripts. One fixed collator, so the order is the same on every device and in every UI language,
// and a new language lands in its place without anyone sorting LANGS by hand.
const byName = new Intl.Collator('en').compare

/** Settings → Language's choices: every pack by its own name, A to Z, and a note where instructions stay English. */
export const languageOptions = () => Object.entries(LANGS).sort(([, a], [, b]) => byName(a, b)).map(([k, name]) => ({
  value: k, label: name,
  subtitle: INSTR_LANGS.includes(k) ? null : t("Exercise instructions aren't translated into this language yet, so they stay in English."),
}))

export default function LanguageChip() {
  useLang()
  const S = useStore(s => s.S)
  const cur = getLang()
  const pick = v => {
    rememberLangPick(v)
    setLang(v, S?.enParens?.[baseLang(v)] ?? true, S?.enOnly?.[baseLang(v)] === true)
  }
  return <Button size="sm" icon="globe" trailingIcon="chevronDown" className="lang-chip"
    aria-haspopup="dialog" aria-label={t('Language') + ': ' + (LANGS[cur] || cur)}
    onClick={() => openSelectSheet({ title: t('Language'), value: cur, options: languageOptions(), onChange: pick })}>
    {LANGS[cur] || cur}
  </Button>
}
