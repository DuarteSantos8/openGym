import Icon from './Icon.jsx'

/**
 * The bar on top of every page off a tab, the same one as in Settings (index.css .sp-nav): back with
 * the name of where it goes, the title in the middle, what the page can do at the end, and a line
 * under all of it. `back` is the path a swipe from the edge shows underneath (App.jsx data-back).
 */
export default function SubHead({ back, onBack, label, title, sub, live, actions, tour }) {
  return <div className="sp-nav">
    {onBack && <button type="button" className="sp-back" data-back={back} data-tour={tour} onClick={onBack}><Icon name="chevronLeft" /><span>{label}</span></button>}
    {title && <h1 className="sp-title">{title}</h1>}
    {actions && <div className="sp-acts">{actions}</div>}
    {sub && <div className="sp-sub" aria-live={live}>{sub}</div>}
  </div>
}
