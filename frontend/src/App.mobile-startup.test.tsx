// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import App from './App.jsx'
import { useStore } from './store/useStore.js'

vi.hoisted(() => { vi.stubEnv('VITE_MOBILE', '1') })
vi.mock('./lib/api.js', async importOriginal => ({
  ...await importOriginal<typeof import('./lib/api.js')>(), api: vi.fn(async () => ({})), beacon: vi.fn(),
}))
vi.mock('./views/History.jsx', () => ({ default: () => createElement('div', { 'data-history-view': true }) }))

// React's runtime modules in the JavaScript UI do not have type packages yet.
const { act, createElement } = await vi.importActual<{
  act(run: () => void | Promise<void>): PromiseLike<void>
  createElement(component: typeof App | string, props?: Record<string, unknown>): object
}>('react')
type TestRoot = { render(element: object): void; unmount(): void }
const { createRoot } = await vi.importActual<{ createRoot(container: HTMLElement): TestRoot }>('react-dom/client')

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
let host: HTMLDivElement
let splash: HTMLDivElement
let root: TestRoot
let original: ReturnType<typeof useStore.getState>

beforeEach(() => {
  vi.stubGlobal('requestIdleCallback', vi.fn())
  original = useStore.getState()
  useStore.setState({ user: { id: 'cached', name: 'Cached profile' }, ready: false,
    mobileProfileReady: false, mobileRecoveryPending: false, boot: vi.fn(async () => {}) })
  window.location.hash = '#/history'
  window.scrollTo = vi.fn()
  splash = document.createElement('div')
  splash.id = 'boot'
  host = document.createElement('div')
  document.body.append(splash, host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  splash.remove()
  host.remove()
  useStore.setState(original)
  vi.unstubAllGlobals()
})

it('keeps cached mobile account routes behind startup and offers a retry if cleanup is unreadable', async () => {
  await act(async () => root.render(createElement(App)))
  expect(host.querySelector('.page')).toBeNull()
  expect(splash.dataset.leaving).toBeUndefined()

  await act(async () => useStore.setState({ mobileRecoveryPending: true }))
  expect(host.querySelector('[role=alert]')?.textContent).toBe('Could not save')
  expect([...host.querySelectorAll('button')].map(button => button.textContent)).toContain('Try again')
  expect(host.querySelector('.page')).toBeNull()

  await act(async () => useStore.setState({ ready: true, mobileRecoveryPending: false }))
  await vi.waitFor(() => expect(host.querySelector('[data-history-view]')).not.toBeNull())
})

it('opens locally verified history while the server is still starting up', async () => {
  await act(async () => root.render(createElement(App)))
  expect(host.querySelector('[data-history-view]')).toBeNull()

  await act(async () => useStore.setState({ mobileProfileReady: true }))
  await vi.waitFor(() => expect(host.querySelector('[data-history-view]')).not.toBeNull(), { timeout: 500 })
  expect(useStore.getState().ready).toBe(false)
})
