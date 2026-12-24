// Left and right are a letter on a set row ("L", "G"), but Arabic and Persian have no short form and
// write the word, wider than the 20 px badge. The row then lets the word reach back under the set
// number instead of over the minus button (index.css .long). Vowel signs add no width, so only
// letters count.
import { t } from './i18n-core.ts'

export const isLongSide = (word: string): boolean => (word.match(/\p{L}/gu) || []).length > 1
/** Whether this language needs the wider badge; both sides wear the same one. */
export const longSides = (): boolean => isLongSide(t('L')) || isLongSide(t('R'))
