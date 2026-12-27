import { describe, expect, it } from 'vitest'
import { globSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const css = () => readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

describe('the installed app fills the screen', () => {
  // iOS 26 (WebKit bug 301108): a Home Screen app with viewport-fit=cover is laid out one status
  // bar short of the screen it is drawn on, and the tab bar floated 62px above the bottom edge on
  // an iPhone 17 Pro Max until the page was dragged. A body at least as tall as the large viewport
  // keeps the viewport full from the first frame; in a browser tab the body keeps 100dvh.
  it('a Home Screen app floors the body at the large viewport', () => {
    const standalone = css().match(/@media \(display-mode: standalone\)\{([^}]*\}[^}]*)\}/)?.[1] || ''
    expect(standalone).toMatch(/body\{[^}]*min-height:100lvh/)
  })
  it('a browser tab keeps the dynamic viewport height', () => {
    const body = css().match(/\nbody\{([^}]*)\}/)?.[1] || ''
    expect(body).toMatch(/min-height:100dvh/)
    expect(body).not.toMatch(/100lvh/)
  })
})

// An Android WebView before 108 has no dvh/svh/lvh. A plain `100dvh` line is skipped there and the
// line before it counts; beside a var() it is accepted first and thrown away later, fallback
// included. The language list and the exercise picker lost their max-height and could not scroll (#2208).
describe('an old WebView without dvh', () => {
  it('no declaration mixes a new viewport unit with a var()', () => {
    const bad = globSync('src/**/*.css').flatMap(f => readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').split(/[;{}]/)
      .filter(d => /\d[dsl]v(h|w|min|max)\b/.test(d) && /var\(/.test(d)).map(d => f + ': ' + d.trim()))
    expect(bad).toEqual([])
  })
  it('--dvh100 is 100vh there and 100dvh everywhere else', () => {
    expect(css()).toMatch(/:root \{\s*--dvh100:100vh;/)
    expect(css()).toMatch(/@supports \(height:100dvh\)\{:root\{--dvh100:100dvh\}\}/)
  })
})
