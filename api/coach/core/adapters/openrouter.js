/* OpenRouter: one key (or one sign-in, core/openrouter-oauth.js) for Claude, GPT, Gemini and many
 * more, over the Chat Completions shape. Web research is OpenRouter's own web plugin, which works
 * with every model it routes to and returns url_citation annotations. */
import { httpAdapter } from './http.js';
import { chatCompletionsSpec } from './openai.js';

export const openrouterSpec = chatCompletionsSpec('openrouter', { maxTokensField: 'max_tokens', toolLoop: true });
const chatBody = openrouterSpec.body;
openrouterSpec.body = args => ({
  ...chatBody(args),
  ...(args.web ? { plugins: [{ id: 'web', max_results: 5 }] } : {})
});
// App attribution, as OpenRouter asks apps to send it. No user data in either.
const chatHeaders = openrouterSpec.headers;
openrouterSpec.headers = key => ({ ...chatHeaders(key), 'http-referer': 'https://opengym.ch', 'x-title': 'openGym' });
// The listing carries USD prices per token, which the model picker shows as a hint.
openrouterSpec.readPrices = data => {
  const out = {};
  for (const m of (data && data.data) || []) {
    const p = m && m.pricing;
    if (m && typeof m.id === 'string' && p) out[m.id] = { prompt: Number(p.prompt), completion: Number(p.completion) };
  }
  return out;
};
// OpenRouter's model list carries each routed model's context_length.
openrouterSpec.readLimits = data => {
  const out = {};
  for (const m of (data && data.data) || []) {
    if (!m || typeof m.id !== 'string') continue;
    const maxOut = Number(m.top_provider && m.top_provider.max_completion_tokens);
    out[m.id] = { context: Number(m.context_length) || 0, ...(maxOut > 0 ? { output: maxOut } : {}) };
  }
  return out;
};
export default httpAdapter(openrouterSpec);
