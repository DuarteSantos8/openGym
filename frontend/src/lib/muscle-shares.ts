// What an exercise trains, as shares for the settings and its muscle sheet: the hardest-worked muscle
// first, each with its part of the whole. The same numbers as the tags of the exercise page
// (sheets.jsx detailTags), which folds all but the first into "Other".
import { smOf } from './exercises.ts'
import { MUSCLES, MUSCLE_NAME, canonicalMuscle, muscleWeightsOf } from './muscles.ts'

export interface MuscleShare {
  slug: string
  /** The English name, for t(). */
  name: string
  /** Of all the work, rounded; the sum may be a point or two off 100. */
  pct: number
  /** Next to the hardest-worked muscle, 0 to 1: how strong its colour is. */
  tone: number
}

type Ex = Parameters<typeof muscleWeightsOf>[0]

export function muscleShares(ex: Ex): MuscleShare[] {
  const weights = muscleWeightsOf(ex)
  const e = ex as { primaries?: string[]; secondaries?: string[]; tg?: string } | null
  // Where two weigh the same, the order the exercise names them in.
  const named = [...(e?.primaries?.length ? e.primaries : [e?.tg]), ...(e?.secondaries?.length ? e.secondaries : e ? smOf(e as Parameters<typeof smOf>[0]) : [])].map(canonicalMuscle)
  const at = (slug: string): number => { const i = named.indexOf(slug); return i < 0 ? 1000 + MUSCLES.indexOf(slug) : i }
  const list = Object.entries(weights).filter((e): e is [string, number] => Number(e[1]) > 0 && !!MUSCLE_NAME[e[0]])
    .sort((a, b) => b[1] - a[1] || at(a[0]) - at(b[0]))
  const total = list.reduce((sum, [, w]) => sum + w, 0), most = list[0]?.[1] || 1
  return list.map(([slug, w]) => ({ slug, name: MUSCLE_NAME[slug]!, pct: Math.round(w / total * 100), tone: w / most }))
}
