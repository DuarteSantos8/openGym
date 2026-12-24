import './plates.css'

// A saved workout as the plate Finish forged from it: one notch in the edge for each record.
export default function SessionPlate({ records = 0, children }) {
  return <svg className="iv-plate" viewBox="0 0 100 100" aria-hidden="true">
    <circle className="rim" cx="50" cy="50" r="47" />
    <path className="light" d="M5.7 56A44.7 44.7 0 0 0 94.3 56Z" />
    <circle className="web" cx="50" cy="50" r="34" />
    {Array.from({ length: Math.min(records, 8) }, (_, i) => <path key={i} d="M50 14 43 2h14z" transform={'rotate(' + (45 + i * 24) + ' 50 50)'} />)}
    {children || <circle className="hub" cx="50" cy="50" r="7" />}
  </svg>
}
