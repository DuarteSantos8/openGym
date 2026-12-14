#!/usr/bin/env node
/* Does api/domain/ still load under plain node?
 *
 * It is imported by three runtimes: the server and the MCP server under bare node, and the phone
 * under Vite. Vite forgives things node does not — `?raw`, `import.meta.glob`, JSON without an
 * import attribute — so a change made with the frontend in mind can leave vitest green and kill
 * the server at startup. mcp/scripts/check-node-loadable.mjs exists because exactly that happened
 * once. Run by bare `node` on purpose — being outside vitest IS the check.
 */
import { readdirSync } from 'node:fs';

const DOMAIN = new URL('../domain/', import.meta.url);
const js = dir => readdirSync(dir).filter(f => f.endsWith('.js')).sort();
const modules = [
  ...js(DOMAIN).map(f => ['domain/' + f, new URL(f, DOMAIN)]),
  // The server's own users of it, which pull the rest of what it needs transitively.
  ...['trainers/projections.js', 'integrations/events.js', 'integrations/calendar.js']
    .map(f => [f, new URL('../' + f, import.meta.url)]),
];

let failed = 0;
for (const [name, url] of modules) {
  try {
    await import(url);
    console.log(`  ok    ${name}`);
  } catch (e) {
    failed++;
    console.error(`  FAIL  ${name} — ${e.message}`);
  }
}

if (failed) {
  console.error(`\n${failed} module(s) do not load under plain node — the api would not start.`);
  process.exit(1);
}
console.log('\napi/domain loads under plain node.');
