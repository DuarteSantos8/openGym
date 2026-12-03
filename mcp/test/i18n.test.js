import { afterEach, describe, expect, test, vi } from 'vitest'
import { buildDemoState } from '../../frontend/src/lib/demoSeed.js'

afterEach(() => vi.unstubAllEnvs())

async function load(locale) {
  vi.resetModules()
  if (locale !== undefined) vi.stubEnv('OPENGYM_LOCALE', locale)
  else vi.stubEnv('OPENGYM_LOCALE', '')
  return Promise.all([
    import('../src/i18n.js'),
    import('../src/labels.js'),
    import('../src/tools.js'),
    import('../src/state.js')
  ])
}

describe('MCP localization', () => {
  test.each([undefined, '', 'it-IT', 'fr-FR', 'not-a-locale'])('%s keeps the English output contract', async locale => {
    const [{ localeCode, t }, , { TOOLS }] = await load(locale)

    expect(localeCode()).toBe('en')
    expect(TOOLS.map(tool => tool.name)).toEqual([
      'list_routines', 'get_routine', 'preview_session', 'get_week_plan', 'list_workouts',
      'get_workout', 'get_bodyweight', 'get_measurements', 'estimate_1rm', 'muscle_balance', 'get_programme', 'search_exercises'
    ])
    expect(TOOLS.find(tool => tool.name === 'list_routines').description).toBe(
      "List the workout routines saved in the user's openGym profile (the same list the Plan screen shows). Each routine is a named set of exercises with set/rep targets. Use this to discover the plan structure before diving into a specific routine or today's workout."
    )
    expect(TOOLS.find(tool => tool.name === 'get_week_plan').description).toContain('the first undone one is today')
    expect(Object.keys(TOOLS.find(tool => tool.name === 'list_workouts').schema)).toEqual(['from', 'to', 'limit'])
    expect(TOOLS.find(tool => tool.name === 'get_workout').description).toContain('the videos are never shared')
    expect(TOOLS.find(tool => tool.name === 'get_bodyweight').description).toContain('`readings`')
    expect(t('source_programme')).toContain("running programme's %1RM target")
    expect(t('no_state')).toContain('no synced state yet')
  })
})
