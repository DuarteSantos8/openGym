// Firebase web config for the friends leaderboard. All values come from
// frontend/.env.local (gitignored; see .env.example for the committed template).
// With any value missing, friendsEnabled() is false and the Friends feature
// hides itself: the app then behaves exactly as before this feature existed.
//
// import.meta.env typing follows src/lib/exercises.ts: declared here because
// tsconfig has "types": [], and read through a guard so the module also loads
// under plain Node (vitest, scripts).

declare global {
  interface ImportMeta { readonly env?: Record<string, string | undefined> }
}

type EnvSource = Readonly<Record<string, string | undefined>>

const REQUIRED_KEYS = ['apiKey', 'authDomain', 'projectId', 'storageBucket', 'messagingSenderId', 'appId'] as const

// The web config keys are camelCase, but the env vars Vite exposes are
// SCREAMING_SNAKE_CASE (VITE_FIREBASE_API_KEY), so map one to the other.
const envVarName = (key: string): string =>
  `VITE_FIREBASE_${key.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toUpperCase()}`

export type FirebaseWebConfig = {
  apiKey: string
  authDomain: string
  projectId: string
  storageBucket: string
  messagingSenderId: string
  appId: string
}

/**
 * The web config, or null when any required VITE_FIREBASE_* value is missing.
 * Read at call time (not module load), so tests can pass their own env; the
 * default comes from import.meta.env, which Vite fills from .env.local.
 */
export function firebaseConfig(env: EnvSource = import.meta.env || {}): FirebaseWebConfig | null {
  const out: Record<string, string> = {}
  for (const key of REQUIRED_KEYS) {
    const value = env[envVarName(key)]
    if (!value) return null
    out[key] = value
  }
  return out as FirebaseWebConfig
}

/** True when the env carries a full web config, i.e. the Friends feature can run. */
export function friendsEnabled(env?: EnvSource): boolean {
  return firebaseConfig(env) !== null
}