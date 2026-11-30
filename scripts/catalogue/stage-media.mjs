#!/usr/bin/env node
// Copies the exercise stills and animations next to a built app, as exercise-media/still and /clip:
//
//   node scripts/catalogue/stage-media.mjs frontend/dist                 web demo, 180 px from catalogue/media
//   APP_MEDIA_DIR=/private/app node scripts/catalogue/stage-media.mjs frontend/dist
//                                                                        Android package: larger animations
//   VITE_CLIP_EXT=webp APP_MEDIA_DIR=/private/app-webp ...              ... as animated WebP (the release)
//   node scripts/catalogue/stage-media.mjs frontend/dist --web           a website, demo or e2e run:
//                                                                        refuses APP_MEDIA_DIR
//
// The media are licensed from Gym visual for openGym only (catalogue/media/NOTICE.md). 180 px is
// what may sit in the repository, a website or a self-hosted server; anything larger may only
// ever end up inside a compiled app package, so APP_MEDIA_DIR is set by the release build alone
// and points at the maintainer's private copy, never at anything in this repository.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const out = path.resolve(process.argv[2] || 'frontend/dist')
const media = path.join(ROOT, 'catalogue/media')
const appDir = process.env.APP_MEDIA_DIR
// Anything served from a web origin gets the 180 px copies only, even on the release machine.
if (process.argv.includes('--web') && appDir) {
  console.error('--web build: APP_MEDIA_DIR is set, but the larger animations may only go inside an app package. Unset it for this run.')
  process.exit(1)
}
const clipExt = process.env.VITE_CLIP_EXT === 'webp' ? '.webp' : '.mp4'
if (clipExt === '.webp' && !appDir) {
  console.error('VITE_CLIP_EXT=webp needs APP_MEDIA_DIR: the repository only has the MP4 animations')
  process.exit(1)
}

// A release folder holds one kind of file: asking it for the other copied nothing, and an app
// without a single animation passed every check after (#962). Checked before anything is copied.
const clipFrom = appDir || path.join(media, 'clip')
if (!fs.existsSync(clipFrom) || !fs.readdirSync(clipFrom).some(f => f.endsWith(clipExt))) {
  console.error(`no ${clipExt} animations in ${clipFrom}${appDir && clipExt === '.mp4' ? ': a release folder holds WebP, set VITE_CLIP_EXT=webp' : ''}`)
  process.exit(1)
}

const copyDir = (from, to, ext) => {
  fs.mkdirSync(to, { recursive: true })
  let n = 0
  for (const f of fs.readdirSync(from)) {
    if (!f.endsWith(ext)) continue
    fs.copyFileSync(path.join(from, f), path.join(to, f))
    n++
  }
  return n
}
const dest = path.join(out, 'exercise-media')
const stills = copyDir(path.join(media, 'still'), path.join(dest, 'still'), '.webp')
const clips = copyDir(clipFrom, path.join(dest, 'clip'), clipExt)
fs.copyFileSync(path.join(media, 'NOTICE.md'), path.join(dest, 'NOTICE.md'))
console.log(`media: ${stills} stills, ${clips} animations${appDir ? ' (app size)' : ''} -> ${path.relative(ROOT, out) || out}`)
