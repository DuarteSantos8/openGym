// Each test gets a real API and OIDC provider with no profiles, sessions, or rate-limit
// history from another test. The compiled Cloud frontend is shared; the loopback proxy
// keeps the browser, its extra contexts, and the API on one web origin per test.
import http from 'node:http'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { boundPort } from '../../../api/test/helpers.mjs'

export async function isolatedBaseURL({ baseURL }, use) {
  let apiOrigin
  // Our own Cloud previews listen on 127.0.0.1 (playwright.config.mjs); a supplied one keeps its host.
  const supplied = baseURL === process.env.E2E_CLOUD_BASE_URL
  const pageOrigin = supplied ? baseURL : baseURL.replace('//localhost:', '//127.0.0.1:')
  const proxy = http.createServer((req, res) => {
    const target = req.url.startsWith('/api/') ? apiOrigin : pageOrigin
    const upstream = http.request(new URL(req.url, target), { method: req.method, headers: req.headers }, reply => {
      res.writeHead(reply.statusCode, reply.headers)
      reply.pipe(res)
    })
    upstream.on('error', () => {
      if (!res.headersSent) res.writeHead(502)
      res.end()
    })
    res.on('close', () => upstream.destroy())
    req.pipe(upstream)
  })
  proxy.listen(0, 'localhost')
  await once(proxy, 'listening')
  const origin = `http://localhost:${proxy.address().port}`
  let server
  try {
    server = fork(new URL('./linked-server.mjs', import.meta.url), ['0', origin], {
      stdio: ['ignore', 'pipe', 'inherit', 'ipc'],
    })
    apiOrigin = `http://localhost:${await boundPort(server)}`
    // A test that calls this itself can say who the identity provider signs in next.
    await use(origin, next => server.send({ next }))
  } finally {
    if (server?.connected) server.disconnect()
    try {
      if (server?.exitCode === null && server.signalCode === null) await once(server, 'exit')
    } finally {
      proxy.closeAllConnections()
      await new Promise(resolve => proxy.close(resolve))
    }
  }
}

// An explicitly supplied deployment retains the existing reuse behavior.
export const linkedApi = {
  baseURL: async ({ baseURL }, use) => {
    if (process.env.E2E_BASE_URL) await use(baseURL)
    else await isolatedBaseURL({ baseURL }, use)
  },
}
