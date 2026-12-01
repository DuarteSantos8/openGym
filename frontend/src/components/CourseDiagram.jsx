// How a test is laid out, drawn (BadgeFit): the Illinois agility course (10 m by 5 m, four cones
// down the middle 3.3 m apart, the route you run) and the beep test's two lines 20 m apart. A
// picture says it faster than a paragraph, in Test day and in the standard's sheet in My PCT.
// Drawn to scale in metres: 1 m is 18 units.
const M = 18

function Illinois() {
  const W = 5 * M, L = 10 * M, x0 = 40, y0 = 26
  const left = x0, right = x0 + W, mid = x0 + W / 2, top = y0, bottom = y0 + L
  const centre = [0, 3.3, 6.6, 9.9].map(m => bottom - m * M)
  const cone = (x, y, k) => <path key={k} d={`M${x - 6} ${y + 5} L${x} ${y - 8} L${x + 6} ${y + 5} Z`} className="cd-cone" />
  // The route: up the left, back down, weave up and back through the middle, up the right, home.
  const s = 16
  const route = [
    `M${left} ${bottom - 4} L${left} ${top + 6}`,
    `Q${left} ${top - 8} ${left + 12} ${top + 10} L${mid - s} ${bottom - 18}`,
    `Q${mid} ${bottom + 12} ${mid + s} ${centre[0] - 18}`,
    `Q${mid - s * 1.6} ${(centre[0] + centre[1]) / 2} ${mid + s} ${centre[1] - 18}`,
    `Q${mid - s * 1.6} ${(centre[1] + centre[2]) / 2} ${mid + s} ${centre[2] - 18}`,
    `Q${mid - s * 1.6} ${(centre[2] + centre[3]) / 2} ${mid} ${centre[3] - 12}`,
    `Q${mid + s * 1.8} ${centre[3] + 6} ${mid - s} ${centre[2] + 18}`,
    `Q${mid + s * 1.6} ${(centre[1] + centre[2]) / 2} ${mid - s} ${centre[1] + 18}`,
    `Q${mid + s * 1.6} ${(centre[0] + centre[1]) / 2} ${mid + s * 0.6} ${centre[0] + 10}`,
    `L${right} ${top + 6}`,
    `Q${right} ${top - 8} ${right - 4} ${top + 14} L${right} ${bottom - 4}`,
  ].join(' ')
  return <svg className="cd" viewBox={`0 0 ${x0 * 2 + W} ${L + 64}`} role="img" aria-label="The Illinois agility course: 10 metres long and 5 wide, four cones down the middle 3.3 metres apart. Start lying face down at the bottom left, run up and back, weave up and back through the middle cones, then up the right side and back to finish.">
    <rect x={left} y={top} width={W} height={L} className="cd-area" />
    <path d={route} className="cd-route" />
    {[[left, top], [right, top], [left, bottom], [right, bottom]].map(([x, y], k) => cone(x, y, 'c' + k))}
    {centre.map((y, k) => cone(mid, y, 'm' + k))}
    <text x={left} y={bottom + 22} className="cd-t" textAnchor="middle">Start</text>
    <text x={right} y={bottom + 22} className="cd-t" textAnchor="middle">Finish</text>
    <text x={x0 - 10} y={(top + bottom) / 2} className="cd-t" textAnchor="middle" transform={`rotate(-90 ${x0 - 10} ${(top + bottom) / 2})`}>10 m</text>
    <text x={mid} y={top - 10} className="cd-t" textAnchor="middle">5 m</text>
  </svg>
}

function Beep() {
  const L = 20 * M * 0.62, x0 = 34, y = 70
  return <svg className="cd" viewBox={`0 0 ${x0 * 2 + L} 128`} role="img" aria-label="The beep test: two lines 20 metres apart. Be at the other line by the beep; three beeps start the next level.">
    <line x1={x0} x2={x0} y1="18" y2="112" className="cd-line" />
    <line x1={x0 + L} x2={x0 + L} y1="18" y2="112" className="cd-line" />
    <path d={`M${x0 + 10} ${y - 12} H${x0 + L - 14} m-8 -7 l8 7 -8 7`} className="cd-route" />
    <path d={`M${x0 + L - 10} ${y + 12} H${x0 + 14} m8 -7 l-8 7 8 7`} className="cd-route back" />
    <text x={x0 + L / 2} y="30" className="cd-t" textAnchor="middle">20 m</text>
    <text x={x0} y="124" className="cd-t" textAnchor="middle">Beep</text>
    <text x={x0 + L} y="124" className="cd-t" textAnchor="middle">Beep</text>
  </svg>
}

/** The drawn course for a test: 'illinois' or 'beep'; nothing for the others. */
export default function CourseDiagram({ id }) {
  if (id === 'illinois') return <Illinois />
  if (id === 'beep') return <Beep />
  return null
}
