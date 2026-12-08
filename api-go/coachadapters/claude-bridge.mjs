#!/usr/bin/env node
/* The Claude Agent SDK, on the other side of a pipe.
 *
 * The SDK is a Node library and this server is a Go process, so the adapter runs this script
 * with node, as the same unprivileged coach user every other provider runtime gets. One JSON
 * object in on stdin — { prompt, model, effort, systemPrompt, sdkDir } — one JSON line out:
 * { text } | { failure } | { error, missing?, spawnError? }. The server maps those to the same
 * Result values claude.js returns, so a job cannot tell this bridge from a direct import.
 *
 * The four lockdown options are the reason the adapter can sit next to somebody's ./data. They
 * are stated here, by value, because this file is what actually calls the SDK:
 *
 *   tools: []          - "Disable all built-in tools" (SDK Options). No Read, no Bash, no Grep;
 *                        the model has no filesystem tool at all, however it is prompted.
 *   settingSources: [] - no user/project/local settings file is loaded, so nothing on the host
 *                        can widen the line above after the fact.
 *   skills: []         - same reasoning, for skills.
 *   strictMcpConfig    - no MCP server can arrive from ambient config.
 *
 * The server's own timeout is the enforcement (it kills this process); there is no AbortController
 * here. No spawnClaudeCodeProcess either: this process already is the unprivileged user, so the
 * SDK's runtime inherits exactly the uid the job was given.
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const PKG = '@anthropic-ai/claude-agent-sdk';
const OUTPUT_CAP = 4 * 1024 * 1024;

const LOCKDOWN = Object.freeze({
  tools: [],
  settingSources: [],
  skills: [],
  strictMcpConfig: true,
  persistSession: false,
  permissionMode: 'dontAsk',
  maxTurns: 1
});

const read = () => new Promise(resolve => {
  let buf = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', d => { buf += d; });
  process.stdin.on('end', () => resolve(buf));
});

const say = o => process.stdout.write(JSON.stringify(o) + '\n');

// The package does not expose ./package.json through its exports map, so resolve the entry point
// from the manifest and import it by file URL. A failure here is the "not installed" answer the
// server classifies as a spawn error, exactly as claude.js does when its lazy import fails.
function entryOf(manifest) {
  const e = manifest.exports;
  if (typeof e === 'string') return e;
  if (e && typeof e === 'object') {
    const dot = Object.prototype.hasOwnProperty.call(e, '.') ? e['.'] : null;
    if (typeof dot === 'string') return dot;
    if (dot && typeof dot === 'object') return dot.import || dot.default || dot.require || null;
  }
  return manifest.main || 'index.js';
}

async function sdk(dir) {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    return await import(pathToFileURL(path.resolve(dir, entryOf(manifest))).href);
  } catch {
    return null;
  }
}

const job = JSON.parse(await read());
const mod = await sdk(job.sdkDir);
if (!mod || typeof mod.query !== 'function') {
  say({ error: `${PKG} is not installed`, missing: true });
  process.exit(0);
}

let text = '';
let stderr = '';
let failure = '';
try {
  for await (const message of mod.query({
    prompt: job.prompt,
    options: {
      ...LOCKDOWN,
      // The SDK replaces the child's environment with this one rather than extending it, which
      // is exactly what the job env was built for: nothing of the server's leaks in by inheritance.
      cwd: process.cwd(),
      env: process.env,
      ...(job.model ? { model: job.model } : {}),
      ...(job.effort ? { effort: job.effort } : {}),
      systemPrompt: job.systemPrompt,
      stderr: data => { if (stderr.length < OUTPUT_CAP) stderr += data; }
    }
  })) {
    if (message.type !== 'result') continue;
    if (message.subtype === 'success') text = message.result;
    // A non-success result carries its reason in `subtype` and `stop_reason`; there is no
    // error list on it, so none is invented.
    else failure = `the Agent SDK stopped: ${message.subtype}${message.stop_reason ? ` (${message.stop_reason})` : ''}`;
  }
} catch (e) {
  say({ error: stderr || (e instanceof Error ? e.message : String(e)), spawnError: true });
  process.exit(0);
}

if (failure) say({ failure });
else if (!text) say({ error: stderr || 'the Agent SDK returned no result' });
else say({ text });
