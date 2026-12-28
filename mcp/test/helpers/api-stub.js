// The api as the write tools see it: whose token, the profile, and PUT over a revision. The first
// `conflicts` PUTs answer 409 with the current document, as the server does; a function instead
// gets the stub's state on each PUT (another device can change `s.doc` there) and answers 409 when
// it returns true. It does not model the server's mergeScoped (keys a writer leaves out are kept)
// or its stamping: planning.e2e.test.js, against the real api, covers those end to end.
export function stub(d, { conflicts = 0 } = {}) {
  const s = { doc: structuredClone(d), rev: 4, puts: [] }
  const json = (status, body) => ({ ok: status < 300, status, json: async () => body })
  const fetchImpl = async (url, opts = {}) => {
    const path = new URL(url).pathname
    if (path === '/api/me') return json(200, { user: { id: 'u1' } })
    if (opts.method === 'PUT') {
      const b = JSON.parse(opts.body)
      s.puts.push(b)
      s.rev++
      if (typeof conflicts === 'function' ? conflicts(s) : s.puts.length <= conflicts) return json(409, { error: 'conflict', state: s.doc, rev: s.rev })
      s.doc = b.state
      return json(200, { ok: true, rev: s.rev })
    }
    return json(200, { state: s.doc, rev: s.rev })
  }
  return { s, env: { OPENGYM_URL: 'http://127.0.0.1:3000', OPENGYM_TOKEN: 'tok.secret' }, fetchImpl }
}
