// Optional AI meal & photo nutrition estimator for openGym.
// Zero third-party dependencies: uses Node's built-in fetch against either
// Google Gemini (default) or any OpenAI-compatible vision endpoint.

const PLACEHOLDER_KEYS = new Set([
  '', 'changeme', 'your-api-key', 'your_api_key', 'replace-me', 'placeholder',
]);

const MAX_TEXT_LEN = 2000;
const MAX_IMAGE_B64_LEN = 7_000_000; // ~5 MB binary image
const ALLOWED_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']);

const SYSTEM_PROMPT = `You are a precise sports nutrition & calorie estimation assistant.
Given a meal description and/or photo, estimate calories and macronutrients realistically based on standard USDA nutrition portions.
Return ONLY valid JSON matching this exact schema (no markdown, no extra text):
{
  "items": [
    {
      "name": "string",
      "portion": "string",
      "calories": number,
      "protein_g": number,
      "carbs_g": number,
      "fat_g": number
    }
  ],
  "calories": number,
  "protein_g": number,
  "carbs_g": number,
  "fat_g": number,
  "notes": "brief assumptions on portion sizes or cooking method"
}
Ensure top-level calories, protein_g, carbs_g, and fat_g are non-negative numbers equal to the sum of items.`;

export class NutritionConfigError extends Error {
  constructor(message) { super(message); this.name = 'NutritionConfigError'; this.status = 503; }
}

export class NutritionInputError extends Error {
  constructor(message) { super(message); this.name = 'NutritionInputError'; this.status = 400; }
}

export class NutritionUpstreamError extends Error {
  constructor(message) { super(message); this.name = 'NutritionUpstreamError'; this.status = 502; }
}

export function getNutritionConfig(env = process.env) {
  const provider = (env.NUTRITION_LLM_PROVIDER || env.LLM_PROVIDER || 'gemini').trim().toLowerCase() || 'gemini';
  const apiKey = (env.NUTRITION_LLM_API_KEY || env.LLM_API_KEY || env.GEMINI_API_KEY || '').trim();
  const defaultUrl = provider === 'gemini'
    ? 'https://generativelanguage.googleapis.com/v1beta'
    : 'https://openrouter.ai/api/v1';
  const apiUrl = (env.NUTRITION_LLM_API_URL || env.LLM_API_URL || defaultUrl).trim().replace(/\/+$/, '');
  const defaultModel = provider === 'gemini' ? 'gemini-2.5-flash' : 'gpt-4o-mini';
  const model = (env.NUTRITION_LLM_MODEL || env.LLM_MODEL || env.GEMINI_MODEL || defaultModel).trim();
  return { provider, apiKey, apiUrl, model };
}

export function nutritionAiConfigured(env = process.env) {
  const cfg = getNutritionConfig(env);
  if (!cfg.apiKey || PLACEHOLDER_KEYS.has(cfg.apiKey.toLowerCase())) return false;
  if (cfg.apiKey.startsWith('${') || cfg.apiKey.startsWith('<')) return false;
  return cfg.provider === 'gemini' || cfg.provider === 'openai_compatible';
}

function round1(val) {
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n * 10) / 10;
}

export function extractJsonObject(rawText) {
  let text = String(rawText || '').trim();
  if (text.startsWith('```')) {
    text = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  }
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  } catch { /* fall through to brace extraction */ }
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start !== -1 && end > start) {
    try {
      const parsed = JSON.parse(text.slice(start, end + 1));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch { /* fall through */ }
  }
  throw new NutritionUpstreamError('AI provider returned non-JSON nutrition response');
}

export function normalizeAnalysis(data) {
  const items = Array.isArray(data?.items)
    ? data.items
      .filter(it => it && typeof it === 'object')
      .map(it => ({
        name: String(it.name || 'Food item').trim() || 'Food item',
        portion: String(it.portion || '1 serving').trim() || '1 serving',
        calories: Math.round(round1(it.calories)),
        protein_g: round1(it.protein_g),
        carbs_g: round1(it.carbs_g),
        fat_g: round1(it.fat_g),
      }))
    : [];

  const sum = key => round1(items.reduce((acc, it) => acc + (it[key] || 0), 0));
  const calories = Math.round(data?.calories != null ? round1(data.calories) : sum('calories'));
  const protein_g = data?.protein_g != null ? round1(data.protein_g) : sum('protein_g');
  const carbs_g = data?.carbs_g != null ? round1(data.carbs_g) : sum('carbs_g');
  const fat_g = data?.fat_g != null ? round1(data.fat_g) : sum('fat_g');

  if (!items.length && calories === 0 && data?.calories == null) {
    throw new NutritionUpstreamError('AI response missing nutrition fields');
  }

  return {
    items,
    calories,
    protein_g,
    carbs_g,
    fat_g,
    notes: String(data?.notes || '').trim(),
    source: 'llm',
  };
}

export async function analyzeMeal(body, { env = process.env, fetchImpl = globalThis.fetch } = {}) {
  if (!nutritionAiConfigured(env)) {
    throw new NutritionConfigError('Nutrition AI is not configured on this server');
  }
  const text = String(body?.text || '').trim().slice(0, MAX_TEXT_LEN);
  let imageBase64 = typeof body?.image_base64 === 'string' ? body.image_base64.trim() : '';
  if (imageBase64.startsWith('data:')) {
    const comma = imageBase64.indexOf(',');
    if (comma !== -1) imageBase64 = imageBase64.slice(comma + 1).trim();
  }
  if (!text && !imageBase64) {
    throw new NutritionInputError('Provide a meal description or photo');
  }
  if (imageBase64.length > MAX_IMAGE_B64_LEN) {
    throw new NutritionInputError('Meal photo is too large');
  }
  const rawMime = String(body?.mime_type || 'image/jpeg').trim().toLowerCase();
  const mimeType = ALLOWED_MIMES.has(rawMime) ? rawMime : 'image/jpeg';

  const cfg = getNutritionConfig(env);
  const promptText = text
    ? `Analyze this meal and estimate calories and macros: ${text}`
    : 'Analyze the meal shown in this photo and estimate calories and macros.';

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);

  try {
    if (cfg.provider === 'gemini') {
      const parts = [{ text: promptText }];
      if (imageBase64) {
        parts.push({ inline_data: { mime_type: mimeType, data: imageBase64 } });
      }
      const url = `${cfg.apiUrl}/models/${encodeURIComponent(cfg.model)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`;
      const resp = await fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
          contents: [{ role: 'user', parts }],
          generationConfig: { temperature: 0.2, responseMimeType: 'application/json' },
        }),
      });
      if (!resp.ok) throw new NutritionUpstreamError(`Gemini returned HTTP ${resp.status}`);
      const payload = await resp.json();
      const raw = payload?.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
      return normalizeAnalysis(extractJsonObject(raw));
    }

    // OpenAI-compatible vision endpoint (OpenRouter, OpenAI, Ollama, vLLM, etc.)
    const userContent = imageBase64
      ? [
          { type: 'text', text: promptText },
          { type: 'image_url', image_url: { url: `data:${mimeType};base64,${imageBase64}` } },
        ]
      : promptText;
    const url = `${cfg.apiUrl}/chat/completions`;
    const resp = await fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      signal: controller.signal,
      body: JSON.stringify({
        model: cfg.model,
        temperature: 0.2,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: userContent },
        ],
      }),
    });
    if (!resp.ok) throw new NutritionUpstreamError(`AI provider returned HTTP ${resp.status}`);
    const payload = await resp.json();
    const raw = payload?.choices?.[0]?.message?.content || '';
    return normalizeAnalysis(extractJsonObject(raw));
  } catch (err) {
    if (err instanceof NutritionConfigError || err instanceof NutritionInputError || err instanceof NutritionUpstreamError) {
      throw err;
    }
    throw new NutritionUpstreamError('Failed to reach AI nutrition provider');
  } finally {
    clearTimeout(timer);
  }
}
