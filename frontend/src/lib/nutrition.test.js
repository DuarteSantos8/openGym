import { describe, expect, it } from 'vitest'
import {
  DEFAULT_NUTRITION_GOALS,
  nutritionGoalsOf,
  mealsOnDate,
  dayTotals,
  addMeal,
  removeMeal,
  setNutritionGoals,
} from './nutrition.js'

describe('nutrition helpers', () => {
  it('returns default goals when unset and merges partial updates', () => {
    const s = {}
    expect(nutritionGoalsOf(s)).toEqual(DEFAULT_NUTRITION_GOALS)
    setNutritionGoals(s, { kcal: 2500, protein: 185 })
    expect(nutritionGoalsOf(s)).toEqual({ kcal: 2500, protein: 185, carbs: 220, fat: 70 })
  })

  it('adds, totals, filters by date, and removes meals cleanly', () => {
    const s = { meals: [] }
    const m1 = addMeal(s, { d: '2026-12-26', t: 100, mealType: 'breakfast', desc: 'Oats & whey', kcal: 480, protein: 40, carbs: 55, fat: 9, source: 'llm' })
    addMeal(s, { d: '2026-12-26', t: 200, mealType: 'lunch', desc: 'Chicken & rice', kcal: 620.4, protein: 52.3, carbs: 68.1, fat: 12.2 })
    addMeal(s, { d: '2026-12-25', t: 50, mealType: 'dinner', desc: 'Yesterday', kcal: 800, protein: 50, carbs: 70, fat: 25 })

    expect(mealsOnDate(s, '2026-12-26').map(m => m.desc)).toEqual(['Chicken & rice', 'Oats & whey'])
    expect(dayTotals(s, '2026-12-26')).toEqual({ kcal: 1100, protein: 92.3, carbs: 123.1, fat: 21.2, count: 2 })

    removeMeal(s, m1.id)
    expect(dayTotals(s, '2026-12-26')).toEqual({ kcal: 620, protein: 52.3, carbs: 68.1, fat: 12.2, count: 1 })
  })
})
