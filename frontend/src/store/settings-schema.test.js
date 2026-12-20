// @vitest-environment happy-dom
// The settings a scoped token may change (api/settings-schema.js, docs/API_TOKENS.md) against the
// app itself: every key the schema lets a token write is one the app has a default for (DEF) or
// says what it reads as when absent, that default passes the schema's own check, and the lists the
// api had to copy (it cannot import the frontend) are the app's lists.
import { describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api.js', () => ({ api: vi.fn() }))

import { DEF } from './useStore.js'
import {
  SETTINGS, READ_ONLY_SETTINGS, validateSetting, LANG_CODES, MODULE_IDS as SCHEMA_MODULES, ACCENT_IDS, WC_KEYS,
  SHARE_ELEMENTS as SCHEMA_SHARE, PROGRESSION_DEFAULTS, NUDGE_TONES as SCHEMA_TONES, BALANCE_TEMPLATES,
  REST_MAX as SCHEMA_REST_MAX, REST_PAUSE_MIN as SCHEMA_PAUSE_MIN, REST_PAUSE_MAX as SCHEMA_PAUSE_MAX,
} from '../../../api/settings-schema.js'
import { LANGS } from '../lib/i18n-core.js'
import { MODULE_IDS } from '../lib/modules.js'
import { ACCENT_NAMES } from '../lib/format.js'
import { WC_DEFAULT } from '../lib/workout-controls.js'
import { SHARE_ELEMENTS } from '../lib/share-card.js'
import { POLICIES_FOR } from '../lib/progression.js'
import { NUDGE_TONES } from '../lib/nudge.js'
import { TEMPLATES } from '../lib/structuralBalanceTemplates.js'
import { REST_MAX, REST_PAUSE_MIN, REST_PAUSE_MAX } from '../lib/duration.js'

describe('api/settings-schema.js against the app', () => {
  it('every writable key is in DEF, or not in DEF and says what absent reads as', () => {
    for (const [k, s] of Object.entries(SETTINGS)) {
      if (Object.hasOwn(DEF, k)) expect(s.absent, `${k} is in DEF: its default is DEF's`).toBeUndefined()
      else expect(s.absent, `${k} is not in DEF: say what absent reads as`).not.toBeUndefined()
    }
  })

  it("DEF's default (or the absent value) passes the key's own check", () => {
    for (const [k, s] of Object.entries(SETTINGS)) {
      const v = Object.hasOwn(DEF, k) ? DEF[k] : s.absent
      expect(validateSetting(k, v, v), `${k} = ${JSON.stringify(v)}`).toEqual({ ok: true })
    }
  })

  it('the read-only list names known keys only, never a writable one', () => {
    for (const k of Object.keys(READ_ONLY_SETTINGS)) expect(Object.hasOwn(SETTINGS, k), k).toBe(false)
    // The DEF keys the schema leaves read-only on purpose are listed with their reason.
    for (const k of ['unit', 'vitalsLocal', 'equipProfiles', 'activeEquipId', 'plates', 'dumbbells', 'favEx', 'gymCards']) {
      expect(Object.hasOwn(DEF, k), k).toBe(true)
      expect(READ_ONLY_SETTINGS[k], k).toBeTruthy()
    }
  })

  it('the copied lists are the app\'s lists', () => {
    expect(LANG_CODES).toEqual(Object.keys(LANGS))
    expect(SCHEMA_MODULES).toEqual(MODULE_IDS)
    expect(SCHEMA_MODULES).not.toContain('coach')
    expect(ACCENT_IDS).toEqual(Object.keys(ACCENT_NAMES))
    expect(WC_KEYS).toEqual(Object.keys(WC_DEFAULT))
    expect(SCHEMA_SHARE).toEqual(SHARE_ELEMENTS)
    expect(PROGRESSION_DEFAULTS).toEqual(POLICIES_FOR.reps)
    expect(SCHEMA_TONES).toEqual(NUDGE_TONES)
    expect(BALANCE_TEMPLATES).toEqual(Object.keys(TEMPLATES))
    expect([SCHEMA_REST_MAX, SCHEMA_PAUSE_MIN, SCHEMA_PAUSE_MAX]).toEqual([REST_MAX, REST_PAUSE_MIN, REST_PAUSE_MAX])
  })
})
