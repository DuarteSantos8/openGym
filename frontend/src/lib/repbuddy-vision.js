// Small local sample, no camera or network. Estimate lower-frame forearm
// coverage for rows/curls. For a pulldown use wide, opposing horizontal
// edges instead of keypoints (a first-person clip may show no whole body).
export function inspectFrame(rgba, w, h, previous) {
  const band = Math.floor(h * 0.4)
  const halves = [[w, h, 0, 0, 0], [w, h, 0, 0, 0]]
  const edges = new Float32Array(h)
  for (let y = 1; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const k = (y * w + x) * 4
      const r = rgba[k], g = rgba[k + 1], b = rgba[k + 2]
      if (x > w * 0.12 && x < w * 0.88) edges[y] += (g - rgba[k + 1 - w * 4]) / w
      if (y < band) continue
      const luma = 0.299 * r + 0.587 * g + 0.114 * b
      const cr = 128 + (r - luma) * 0.713, cb = 128 + (b - luma) * 0.564
      if (cr < 138 || cr > 175 || cb < 80 || cb > 130) continue
      const a = halves[x < w / 2 ? 0 : 1]
      a[0] = Math.min(x, a[0]); a[1] = Math.min(y, a[1])
      a[2] = Math.max(x, a[2]); a[3] = Math.max(y, a[3]); a[4]++
    }
  }
  let best = 10, position = null
  for (let y = 1; y < h; y++) {
    for (let j = y + 2; j < Math.min(h, y + h * 0.12); j++) {
      if (edges[y] * edges[j] >= 0) continue
      const mid = (y + j) / (2 * h)
      const score = Math.min(Math.abs(edges[y]), Math.abs(edges[j])) /
        (1 + (previous == null ? 0 : 3 * Math.abs(mid - previous)))
      if (score > best) { best = score; position = mid }
    }
  }
  const boxes = halves.filter(a => a[4] > w * h * 0.01).map(([x, y, x1, y1]) =>
    ({ cls: -1, box: [x / w, y / h, x1 / w, y1 / h] }))
  return { skin: (halves[0][4] + halves[1][4]) / (w * (h - band)), position, boxes }
}
