// The settings of the live tests (live.test.mjs, live-account.test.mjs), checked before any of them
// runs. With none set the tests skip. With some set, or one mistyped, they fail and say which: a
// skipped run reads as a pass, and a wrong key as a broken sign-in. No message contains a value.

/** The project these tests are for. They sign in, change profile rows and can delete an account. */
export const STAGING_REF = 'bdcxmnjcohvufgzweuzt'
const NEEDED = ['LIVE_SUPABASE_URL', 'LIVE_SUPABASE_KEY', 'LIVE_USER_A', 'LIVE_USER_B']
const OPTIONAL = ['LIVE_USER_DISPOSABLE', 'LIVE_OTHER_PROJECT']

const pair = v => { const i = v.indexOf(':'); return i > 0 && i < v.length - 1 && v.slice(0, i).includes('@') ? { email: v.slice(0, i), password: v.slice(i + 1) } : null }

export function liveEnv(env = process.env) {
  const problems = []
  const set = Object.keys(env).filter(k => k.startsWith('LIVE_') && env[k])
  if (!set.length) return { skip: `set ${NEEDED.join(', ')} to run`, problems }
  for (const k of set) if (![...NEEDED, ...OPTIONAL].includes(k)) problems.push(`${k} is not a name these tests read`)
  for (const k of NEEDED) if (!env[k]) problems.push(`${k} is not set`)

  const url = env.LIVE_SUPABASE_URL || '', key = env.LIVE_SUPABASE_KEY || ''
  const ref = /^https:\/\/([a-z0-9]+)\.supabase\.co$/.exec(url)?.[1]
  if (url && !ref) problems.push('LIVE_SUPABASE_URL must be https://<project-ref>.supabase.co with nothing after it')
  if (ref && ref !== STAGING_REF && env.LIVE_OTHER_PROJECT !== ref)
    problems.push('LIVE_SUPABASE_URL is not the staging project; to use another one on purpose, set LIVE_OTHER_PROJECT to its reference')
  if (key && !/^sb_publishable_[A-Za-z0-9_-]+$/.test(key))
    problems.push('LIVE_SUPABASE_KEY must be the publishable key (sb_publishable_...), never a secret or service_role key')

  const users = {}
  for (const k of ['LIVE_USER_A', 'LIVE_USER_B', 'LIVE_USER_DISPOSABLE']) {
    if (!env[k]) continue
    users[k] = pair(env[k])
    if (!users[k]) problems.push(`${k} must be email:password`)
  }
  const emails = Object.values(users).filter(Boolean).map(u => u.email.toLowerCase())
  if (new Set(emails).size !== emails.length) problems.push('the LIVE_USER_ accounts must be different people')
  return { url, key, A: users.LIVE_USER_A, B: users.LIVE_USER_B, D: users.LIVE_USER_DISPOSABLE, skip: false, problems }
}

/** For the test files: stops them on a bad setting. */
export function requireLiveEnv(env = process.env) {
  const live = liveEnv(env)
  if (live.problems.length) throw new Error(`live test settings:\n- ${live.problems.join('\n- ')}`)
  return live
}
