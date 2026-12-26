import test from 'node:test';
import assert from 'node:assert/strict';
import {
  nutritionAiConfigured,
  extractJsonObject,
  normalizeAnalysis,
  analyzeMeal,
  NutritionConfigError,
  NutritionInputError,
} from '../nutrition.js';

test('nutritionAiConfigured rejects missing or placeholder keys', () => {
  assert.equal(nutritionAiConfigured({}), false);
  assert.equal(nutritionAiConfigured({ LLM_API_KEY: 'changeme' }), false);
  assert.equal(nutritionAiConfigured({ GEMINI_API_KEY: 'AIza-real-key-123' }), true);
  assert.equal(nutritionAiConfigured({ NUTRITION_LLM_PROVIDER: 'openai_compatible', NUTRITION_LLM_API_KEY: 'sk-123' }), true);
});

test('extractJsonObject parses fenced and raw JSON', () => {
  const fenced = '```json\n{"calories": 520, "protein_g": 42, "carbs_g": 55, "fat_g": 12}\n```';
  assert.equal(extractJsonObject(fenced).calories, 520);
  const prose = 'Here is the estimate: {"calories": 300, "protein_g": 20, "carbs_g": 30, "fat_g": 10} enjoy!';
  assert.equal(extractJsonObject(prose).calories, 300);
});

test('normalizeAnalysis clamps negatives and sums items when totals omitted', () => {
  const out = normalizeAnalysis({
    items: [
      { name: 'Chicken breast', portion: '200g', calories: 330, protein_g: 62, carbs_g: 0, fat_g: 7.2 },
      { name: 'White rice', portion: '150g', calories: 195, protein_g: 4, carbs_g: 42, fat_g: 0.4 },
    ],
  });
  assert.equal(out.calories, 525);
  assert.equal(out.protein_g, 66);
  assert.equal(out.carbs_g, 42);
  assert.equal(out.fat_g, 7.6);
  assert.equal(out.items.length, 2);
});

test('analyzeMeal sends Gemini vision inline_data for photo uploads', async () => {
  let capturedBody = null;
  const fakeFetch = async (_url, opts) => {
    capturedBody = JSON.parse(opts.body);
    return {
      ok: true,
      json: async () => ({
        candidates: [{
          content: {
            parts: [{
              text: JSON.stringify({
                items: [{ name: 'Salmon bowl', portion: '1 bowl', calories: 640, protein_g: 44, carbs_g: 52, fat_g: 26 }],
                calories: 640, protein_g: 44, carbs_g: 52, fat_g: 26, notes: 'Estimated from photo',
              }),
            }],
          },
        }],
      }),
    };
  };

  const res = await analyzeMeal(
    { text: 'lunch bowl', image_base64: 'data:image/jpeg;base64,/9j/4AAQ', mime_type: 'image/jpeg' },
    { env: { GEMINI_API_KEY: 'test-key', LLM_PROVIDER: 'gemini' }, fetchImpl: fakeFetch },
  );
  assert.equal(res.calories, 640);
  assert.equal(res.protein_g, 44);
  assert.equal(capturedBody.contents[0].parts[1].inline_data.data, '/9j/4AAQ');
});

test('analyzeMeal rejects unconfigured server and empty input', async () => {
  await assert.rejects(() => analyzeMeal({ text: 'oats' }, { env: {} }), NutritionConfigError);
  await assert.rejects(
    () => analyzeMeal({ text: '   ' }, { env: { GEMINI_API_KEY: 'test-key' } }),
    NutritionInputError,
  );
});
