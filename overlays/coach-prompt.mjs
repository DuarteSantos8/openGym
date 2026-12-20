export const coachPrompt = 'api/coach/prompts/common.md'

function recordsLine(source) {
  const lines = source.match(/^- `records` [^\r\n]+/gm) ?? []
  if (lines.length !== 1) throw new Error('Expected exactly one Coach records entry')
  return lines[0]
}

export function applyCoachPrompt(source, { before, after }) {
  const current = recordsLine(source)
  if (current === after) return source
  if (current !== before) throw new Error('Coach records entry changed upstream, review before replay')
  return source.replace(before, () => after)
}

export function captureCoachPrompt(source, target) {
  const edit = { before: recordsLine(source), after: recordsLine(target) }
  if (applyCoachPrompt(source, edit) !== target) throw new Error('Unexpected edits outside Coach records entry')
  return edit
}
