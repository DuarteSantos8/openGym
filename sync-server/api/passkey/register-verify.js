import { admin, body, send, handler, bearerUid } from './_lib.js'
import { registerPasskey } from './_methods.js'

// POST { username, challengeId, response } → { token, uid, username }
// The core (registerPasskey in _methods.js) creates the account on first
// registration and refuses to overwrite an existing credential or username.
export default handler(async (req, res) => {
  const { username, challengeId, response } = await body(req)
  const name = typeof username === 'string' ? username.trim() : ''
  if (!name || !response) return send(res, 400, { error: 'Missing username or passkey response' })
  const { auth, db } = admin()
  const bearer = await bearerUid(req, auth)
  const { status, payload } = await registerPasskey({ name, challengeId, response, bearer, db, auth })
  return send(res, status, payload)
})
