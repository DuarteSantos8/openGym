/*
	OpenRouter: one key (or one sign-in, coachkit's openrouter-oauth) for Claude, GPT, Gemini and
	many more, over the Chat Completions shape. Web research is OpenRouter's own web plugin, which
	works with every model it routes to and returns url_citation annotations.

Ported from api/coach/core/adapters/openrouter.js.
*/
package coachhttp

import "app/core"

// OpenRouterSpec is openrouterSpec.
var OpenRouterSpec = func() *Spec {
	spec := ChatCompletionsSpec("openrouter", &ChatSpecOptions{
		MaxTokensField: fixedTokensField("max_tokens"),
	})
	chatBody := spec.Body
	spec.Body = func(b BodyArgs) core.Obj {
		body := chatBody(b)
		if b.Web {
			body["plugins"] = core.Arr{core.Obj{"id": "web", "max_results": float64(5)}}
		}
		return body
	}
	// App attribution, as OpenRouter asks apps to send it. No user data in either.
	chatHeaders := spec.Headers
	spec.Headers = func(key string) map[string]string {
		out := map[string]string{}
		for k, v := range chatHeaders(key) {
			out[k] = v
		}
		out["http-referer"] = "https://opengym.ch"
		out["x-title"] = "openGym"
		return out
	}
	// The listing carries USD prices per token, which the model picker shows as a hint.
	spec.ReadPrices = func(data any) (core.Obj, error) {
		out := core.Obj{}
		o, _ := data.(core.Obj)
		for _, m := range core.List(o, "data") {
			mo, ok := m.(core.Obj)
			if !ok {
				continue
			}
			id, isString := mo["id"].(string)
			pricing := core.Sub(mo, "pricing")
			if !isString || pricing == nil {
				continue
			}
			price := core.Obj{}
			if n, ok := jsNumber(pricing["prompt"]); ok {
				price["prompt"] = n
			}
			if n, ok := jsNumber(pricing["completion"]); ok {
				price["completion"] = n
			}
			out[id] = price
		}
		return out, nil
	}
	return spec
}()

// OpenRouterAdapter is openrouter.js's default export.
var OpenRouterAdapter = New(OpenRouterSpec)
