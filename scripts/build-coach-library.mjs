#!/usr/bin/env node
/* Kept as an alias so existing CI steps and habits keep working. The generator lives in
 * build-coach-assets.mjs (the prompt module); the catalogue copy is build-domain-assets.mjs.
 * Both flags pass through. */
await import('./build-coach-assets.mjs');
