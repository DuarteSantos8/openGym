# Mobile sign-in | lab proxy only

Windows, Chromium 159, Lighthouse 13.9.1, one fresh navigation per build to the anonymous `/` of the default production bundle served by Vite preview and a local API. Simulated Moto G Power 412×823, DPR 1.75, 4× CPU slowdown, RTT 150 ms, throughput 1,638.4 kbps. Not a hosted Cloud build, native phone, field percentile or statistical speedup.

| Metric | Baseline | Candidate | Gate |
|---|---:|---:|---|
| Performance | 56 | 62 | below 90 |
| Accessibility / best practices / SEO | 100 / 100 / 91 | 100 / 100 / 100 | lab scores ≥95 |
| LCP | 9.33 s | 7.29 s | above 2.5 s |
| CLS | 0 | 0 | ≤0.1 in lab |
| Total blocking time | 653 ms | 512 ms | not INP |
| Initial script / CSS gzip | 878.5 / 61.6 kB | 835.4 / 60.2 kB | both within repository budget |
| Script and style files in entry HTML | 84 | 5 | not total requests |

Method: run `npm run build`, `node scripts/check-bundle-budget.mjs` and `npx vite preview --host 127.0.0.1 --port 25173 --strictPort` in frontend with local API on 3000. Point `CHROME_PATH` at Playwright Chromium. Run the isolated Lighthouse CLI `lighthouse http://127.0.0.1:25173/ --chrome-flags="--headless" --quiet --output=json --output-path=report.json`. No production package added. Compare `categories`, LCP, CLS, TBT and `robots-txt` audit. Intermediate pre-layout run: 62, LCP 7.31 s, TBT 513 ms. The original local response for robots was SPA HTML (183 errors); the static text passes. Cloudflare may add its own rules.

Bundler resolution changed with the security update. Initial HTML is not a waterfall: the baseline also requested exercise data, sheets and Three.js. Preserve deferred scene loading and accessibility, and profile boot dependencies before splitting core state and sheets. No field p75 LCP/CLS or INP ≤200 ms evidence, no tracking added. No device battery, sustained camera or production latency claim.
