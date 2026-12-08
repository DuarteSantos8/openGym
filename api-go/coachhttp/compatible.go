/*
	Any OpenAI-compatible endpoint: Ollama, LM Studio, vLLM, OpenRouter, a gateway of your own.
	Same wire shape as openai.go; the base URL comes from configuration and the key is optional.
	`max_tokens` rather than `max_completion_tokens` because that is the field every one of those
	servers understands, except OpenAI's own reasoning models and Azure OpenAI, which want the
	newer one (#869, openai.go WantsCompletionTokens).

Ported from api/coach/core/adapters/compatible.js.
*/
package coachhttp

// temperature 0: a plan diff wants determinism, and greedy decoding is also what grammar-
// constrained sampling on a local server handles fastest. A gateway that mounts the API under a
// path without a version (Open WebUI's /openai) is reached by the 404 fallback in http.go (#508).
// A gateway that refuses with a 400 that names nothing gets the compatibility ladder (#804).
//
// CompatibleSpec is compatibleSpec.
var CompatibleSpec = ChatCompletionsSpec("compatible", &ChatSpecOptions{
	MaxTokensField: func(b BodyArgs) string {
		if WantsCompletionTokens(b.Model, b.Base) {
			return "max_completion_tokens"
		}
		return "max_tokens"
	},
	// A reasoning model takes only its default temperature: not sent, rather than refused first.
	Temperature: func(b BodyArgs) any {
		if IsReasoningModel(b.Model) {
			return nil
		}
		return float64(0)
	},
	VersionlessFallback: true,
	CompatLadder:        true,
})

// CompatibleAdapter is compatible.js's default export.
var CompatibleAdapter = New(CompatibleSpec)
