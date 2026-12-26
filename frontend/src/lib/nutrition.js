// Daily calories, macros, and optional AI photo/text meal analysis.
// Pure helpers (no React/store imports) so views, Home cards, and tests share one source of truth.

export const DEFAULT_NUTRITION_GOALS = {
  kcal: 2200,
  protein: 160,
  carbs: 220,
  fat: 70,
}

export const MEAL_TYPES = ['breakfast', 'lunch', 'dinner', 'snack']

const pos = (v, fallback = 0) => {
  const n = Number(v)
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 10) / 10 : fallback
}

export function nutritionGoalsOf(S) {
  const g = S?.nutritionGoals
  if (!g || typeof g !== 'object') return { ...DEFAULT_NUTRITION_GOALS }
  return {
    kcal: Math.round(pos(g.kcal, DEFAULT_NUTRITION_GOALS.kcal)) || DEFAULT_NUTRITION_GOALS.kcal,
    protein: pos(g.protein, DEFAULT_NUTRITION_GOALS.protein),
    carbs: pos(g.carbs, DEFAULT_NUTRITION_GOALS.carbs),
    fat: pos(g.fat, DEFAULT_NUTRITION_GOALS.fat),
  }
}

export function mealsOnDate(S, iso) {
  const list = Array.isArray(S?.meals) ? S.meals : []
  return list
    .filter(m => m && m.d === iso)
    .slice()
    .sort((a, b) => (b.t || 0) - (a.t || 0))
}

export function dayTotals(S, iso) {
  const meals = mealsOnDate(S, iso)
  let kcal = 0, protein = 0, carbs = 0, fat = 0
  for (const m of meals) {
    kcal += pos(m.kcal)
    protein += pos(m.protein)
    carbs += pos(m.carbs)
    fat += pos(m.fat)
  }
  return {
    kcal: Math.round(kcal),
    protein: Math.round(protein * 10) / 10,
    carbs: Math.round(carbs * 10) / 10,
    fat: Math.round(fat * 10) / 10,
    count: meals.length,
  }
}

export function addMeal(s, entry) {
  if (!Array.isArray(s.meals)) s.meals = []
  const meal = {
    id: String(entry.id || `m_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`),
    d: String(entry.d || '').slice(0, 10),
    t: Number.isFinite(entry.t) ? entry.t : Date.now(),
    mealType: MEAL_TYPES.includes(entry.mealType) ? entry.mealType : 'meal',
    desc: String(entry.desc || '').trim().slice(0, 500),
    kcal: Math.round(pos(entry.kcal)),
    protein: pos(entry.protein),
    carbs: pos(entry.carbs),
    fat: pos(entry.fat),
    source: entry.source === 'llm' ? 'llm' : 'manual',
  }
  if (Array.isArray(entry.items) && entry.items.length) {
    meal.items = entry.items.slice(0, 20).map(it => ({
      name: String(it.name || '').slice(0, 120),
      portion: String(it.portion || '').slice(0, 80),
      calories: Math.round(pos(it.calories)),
    }))
  }
  s.meals.push(meal)
  return meal
}

export function removeMeal(s, id) {
  if (!Array.isArray(s.meals)) return
  s.meals = s.meals.filter(m => m?.id !== id)
}

export function setNutritionGoals(s, goals) {
  const cur = nutritionGoalsOf(s)
  s.nutritionGoals = {
    kcal: Math.max(100, Math.round(pos(goals.kcal, cur.kcal))),
    protein: pos(goals.protein, cur.protein),
    carbs: pos(goals.carbs, cur.carbs),
    fat: pos(goals.fat, cur.fat),
  }
}

/**
 * Resize and JPEG-compress a selected camera/gallery image in the browser so mobile
 * uploads to /api/nutrition/analyze stay small (~100-250 KB) and fast.
 */
export function compressMealPhoto(file, maxDim = 1024, quality = 0.82) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('Could not read photo'))
    reader.onload = () => {
      const img = new Image()
      img.onerror = () => reject(new Error('Unsupported image format'))
      img.onload = () => {
        let { width, height } = img
        if (width > maxDim || height > maxDim) {
          const scale = maxDim / Math.max(width, height)
          width = Math.max(1, Math.round(width * scale))
          height = Math.max(1, Math.round(height * scale))
        }
        const canvas = document.createElement('canvas')
        canvas.width = width
        canvas.height = height
        const ctx = canvas.getContext('2d')
        if (!ctx) { reject(new Error('Canvas unavailable')); return }
        ctx.drawImage(img, 0, 0, width, height)
        const dataUrl = canvas.toDataURL('image/jpeg', quality)
        const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl
        resolve({ base64, mimeType: 'image/jpeg', previewUrl: dataUrl })
      }
      img.src = String(reader.result || '')
    }
    reader.readAsDataURL(file)
  })
}
