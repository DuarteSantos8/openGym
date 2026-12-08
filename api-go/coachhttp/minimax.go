/* MiniMax Chat Completions API.
 *
 * Ported from api/coach/core/adapters/minimax.js.
 */
package coachhttp

// MinimaxSpec is minimaxSpec.
var MinimaxSpec = ChatCompletionsSpec("minimax", &ChatSpecOptions{
	MaxTokensField: fixedTokensField("max_tokens"),
})

// MinimaxAdapter is minimax.js's default export.
var MinimaxAdapter = New(MinimaxSpec)
