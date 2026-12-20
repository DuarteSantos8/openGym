import { createHash } from 'node:crypto'

function bootHash(html) {
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/gi)]
    .filter(([, body]) => body.includes("getElementById('boot')"))
  if (scripts.length !== 1) throw new Error('Expected exactly one inline boot script')
  return 'sha256-' + createHash('sha256').update(scripts[0][1].replace(/\r\n?/g, '\n')).digest('base64')
}

export function updateBootCsp(dockerfile, before, after) {
  const old = "'" + bootHash(before) + "'"
  const policies = dockerfile.match(/^ENV CONTENT_SECURITY_POLICY="[^"\n]*"/gm) ?? []
  const sources = policies[0]?.match(/(?:^|[;"])\s*script-src\s+[^;"]+/g) ?? []
  if (policies.length !== 1 || sources.length !== 1 || sources[0].split(old).length !== 2) {
    throw new Error('web/Dockerfile: expected one matching boot hash in script-src')
  }
  const updated = sources[0].replace(old, "'" + bootHash(after) + "'")
  return dockerfile.replace(policies[0], () => policies[0].replace(sources[0], updated))
}
