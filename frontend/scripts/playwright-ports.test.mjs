// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
})

async function config(offset) {
  vi.stubEnv('E2E_BASE_URL', '')
  vi.stubEnv('E2E_CLOUD_BASE_URL', '')
  vi.stubEnv('E2E_PORT_OFFSET', offset)
  return (await import('../playwright.config.mjs')).default
}

it.each(['0', '24000'])('keeps every local project on its own servers with offset %s', async value => {
  const offset = Number(value)
  const { webServer, projects, use } = await config(value)
  expect(webServer.map(s => s.port)).toEqual([3000, 4173, 4174, 4176].map(p => p + offset))
  expect(webServer.every(s => s.reuseExistingServer === false)).toBe(true)
  const [api, web, chromium, webkit] = webServer
  expect(api.env.PORT).toBe(String(api.port))
  expect(web.env.API_TARGET).toBe('http://127.0.0.1:' + api.port)
  expect(use.baseURL).toBe('http://localhost:' + web.port)
  for (const s of [web, chromium, webkit]) expect(s.command).toContain('--port ' + s.port + ' --strictPort')
  for (const [name, s] of [['cloud-chromium', chromium], ['cloud-iphone-webkit', webkit]]) {
    expect(projects.find(p => p.name === name).use.baseURL).toBe('http://localhost:' + s.port)
  }
})

it('allows only the separate Cloud previews to coexist with the default Vite preview', async () => {
  const { webServer: [, web, chromium, webkit] } = await config('0')
  expect(web.command).not.toContain('--bypass-lock')
  for (const [server, folder] of [[chromium, 'chromium'], [webkit, 'webkit']]) {
    const [build, preview] = server.command.split(' && ')
    expect(build).not.toContain('--bypass-lock')
    expect(preview).toContain(`--outDir dist-cloud/${folder}`)
    expect(preview).toContain('--host 127.0.0.1')
    expect(preview).toContain('--bypass-lock')
  }
})

it('rejects an offset which would put a preview outside the port range', async () => {
  await expect(config('62000')).rejects.toThrow('E2E_PORT_OFFSET')
})
