/* The read-modify-write path the plan and gym tools share (routine-tools.js, gym-tools.js): read
   the profile, change a copy of it, write it back over the revision it was read at. The api's PUT
   /api/data is the one place that compares and saves a document (api/sync-stamps.js stamps what an
   API client changed), so a write goes through it like every other device's.

   `exact` (expected_revision): the write lands on that revision or not at all, a conflict is an
   answer to read again and put to the user. Without it, a conflict is re-read and the change is
   built again on the current document, up to MAX_ATTEMPTS. `dryRun` answers the preview and saves
   nothing. `fetchImpl` is passed to every request so a host that saves in-process (the Cloudflare
   Worker's ProfileDO) does not go over the network.

   `change(S, doc)` gets the copy to change and the document as it was read (for stampChange, which
   stamps the difference). It returns `{ problems }`, `{ unchanged: true }` (nothing to save) or
   `{ what, ...rest }`. `view(S, out)` is the answer shown for the saved (or would-be saved) copy. */
import crypto from 'node:crypto'
import { localUid, invalidate } from './state.js'
import { apiConfig, apiFetch, profilePaths } from './api-client.js'
import { savesOf, WRITE_LIMIT } from './write-tools.js'

const MAX_ATTEMPTS = 3
const fail = (code, message) => Object.assign(new Error(message), { code })

export async function writePlan({ change, view, exact = null, dryRun = false, env, fetchImpl }) {
  const cfg = apiConfig(env)
  const opts = fetchImpl ? { fetchImpl } : {}
  const paths = profilePaths(cfg)
  const now = Date.now()
  const saves = savesOf(crypto.createHash('sha256').update(cfg.token).digest('hex'), now)
  if (!dryRun && saves.length >= WRITE_LIMIT) throw fail('ERATE', `already ${WRITE_LIMIT} saves in the last hour, the most this takes in one go; nothing was saved`)
  const me = await apiFetch(cfg, paths.me, opts)
  const uid = me.body?.user?.id
  if (typeof uid !== 'string' || !uid) throw fail('EAPI', `the openGym server did not say which profile the token belongs to (GET ${paths.me}); nothing was saved`)
  const local = localUid()
  if (local && local !== uid) {
    console.error(`[opengym-mcp] the token is for profile ${uid}, this server reads ${local}`)
    throw fail('EPROFILE', 'the token belongs to another profile than the one this server reads: nothing was saved (the ids are on the server\'s stderr)')
  }
  let got = await apiFetch(cfg, paths.data, opts)
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const doc = got.body?.state
    if (!doc || typeof doc !== 'object') throw fail('ENOSTATE', 'this profile has no synced data on the server yet: open openGym and sign in on a device once, then try again')
    const rev = got.body.rev ?? 0
    if (exact != null && rev !== exact) {
      return { saved: false, conflict: true, revision: rev, message: `The profile changed since revision ${exact} (it is at ${rev} now). Nothing was saved: read it again, show the user what it is now, and ask before trying again.` }
    }
    const S = structuredClone(doc)
    const out = change(S, doc)
    if (out.problems) return { saved: false, problems: out.problems, next: 'Nothing was saved. Settle these with the user (pick a candidate id, fix a number) and call again.' }
    const shown = view(S, out)
    if (dryRun) return { saved: false, dry_run: true, would_save: shown, revision: rev }
    if (out.unchanged) return { saved: false, unchanged: true, ...shown, revision: rev }
    const put = await apiFetch(cfg, paths.data, { ...opts, method: 'PUT', body: { state: S, baseRev: rev, ...(typeof got.body.wid === 'string' ? { baseWid: got.body.wid } : typeof doc._wid === 'string' ? { baseWid: doc._wid } : {}) } })
    if (put.status !== 409) {
      invalidate()
      saves.push(now)
      console.error(`[opengym-mcp] plan saved (${out.what}), rev ${put.body?.rev ?? '?'}`)
      return { saved: true, ...shown, revision: put.body?.rev ?? null }
    }
    if (exact != null) {
      return { saved: false, conflict: true, revision: put.body?.rev ?? null, message: 'Another device saved in between. Nothing was saved: read it again and ask the user before trying again.' }
    }
    if (!put.body?.state || typeof put.body.state !== 'object' || typeof put.body.rev !== 'number') throw fail('EAPI', 'the openGym server answered 409 without the current profile; nothing was saved')
    got = { status: 200, body: { state: put.body.state, rev: put.body.rev, wid: put.body.wid } }
  }
  throw fail('ECONFLICT', `the profile kept changing on the server (${MAX_ATTEMPTS} attempts); nothing was saved, try again in a moment`)
}
