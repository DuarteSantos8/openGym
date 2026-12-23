import { Component, createRef } from 'react'

// A layout-effect cleanup is too late to measure the old DOM. React's snapshot lifecycle
// brackets the collapse itself, including changes made while the Layout sheet locks the body.
export default class WorkoutScrollAnchor extends Component {
  root = createRef()
  // The member/unit whose media control (mini still or Minimize) was just tapped. The media size
  // is a global setting, so switching it changes every exercise; anchoring the tapped one keeps
  // the exercise the person is looking at in place instead of jumping to another part of the list.
  mediaAnchor = null

  onClickCapture = e => {
    const btn = e.target?.closest?.('.wthumb, .giftoggle')
    if (!btn || btn.classList.contains('dense')) return
    const anchor = btn.closest?.('.ss-ex') || btn.closest?.('.wl-unit')
    if (anchor) this.mediaAnchor = anchor
  }

  getSnapshotBeforeUpdate(prev) {
    const collapsedChanged = prev.collapsed !== this.props.collapsed
    const mediaChanged = prev.gifSize !== this.props.gifSize
    if (!collapsedChanged && !mediaChanged) return null
    const root = this.root.current
    const top = Math.max(0, root.querySelector('.whdr')?.getBoundingClientRect().bottom || 0)
    if (mediaChanged && !collapsedChanged) {
      const pressed = this.mediaAnchor?.isConnected ? this.mediaAnchor : null
      this.mediaAnchor = null
      const anchor = pressed || [...root.querySelectorAll('.wl-unit')].find(el => {
        const rect = el.getBoundingClientRect()
        return rect.bottom > top && rect.top < window.innerHeight
      })
      if (!anchor) return null
      // Expanding the animation lifts the tapped card under the pinned header, so its media is
      // on screen even when the card sat halfway down (or partly under the header). Minimize
      // keeps the card where it is, only clearing the header if it was hiding under it.
      const expanding = this.props.gifSize === 'full'
      return { anchor, top: expanding ? top : Math.max(top, anchor.getBoundingClientRect().top) }
    }
    const collapsing = new Set(this.props.collapsed.split(',').filter(k => !prev.collapsed.split(',').includes(k)))
    const visible = [...root.querySelectorAll('.wl-unit')].filter(el => {
      const rect = el.getBoundingClientRect()
      return rect.bottom > top && rect.top < window.innerHeight
    })
    // A finished tile that folds on screen keeps its top (or lands just under the header when
    // it started above it), so its summary stays in view and everything after it moves up
    // (#642). Otherwise the first surviving tile holds still; a collapsed summary works too.
    const folding = visible.find(el => collapsing.has(el.dataset.unitKey))
    if (folding) return { anchor: folding, top: Math.max(top, folding.getBoundingClientRect().top), fold: true }
    const anchor = visible.find(el => !collapsing.has(el.dataset.unitKey)) || visible[0]
    return anchor ? { anchor, top: anchor.getBoundingClientRect().top } : null
  }

  componentDidUpdate(prev, state, snapshot) {
    if (!snapshot) return
    const root = this.root.current
    if (!snapshot.anchor.isConnected) { root.style.paddingBottom = ''; return }
    const body = document.body
    const locked = body.style.position === 'fixed'
    const delta = snapshot.anchor.getBoundingClientRect().top - snapshot.top
    const y = locked ? -(parseFloat(body.style.top) || 0) : window.scrollY
    let target = Math.max(0, y + delta)
    // At the page start we cannot scroll to a negative offset: the page simply starts at the
    // top. No spacer before the next tile, that read as a blank gap (#642).
    // Collapsing near the page end can clamp scrollY before we restore it. Keep only the
    // trailing space needed to hold this viewport; a later expansion can reclaim it.
    const oldSpace = parseFloat(root.style.paddingBottom) || 0
    const height = Math.max(body.scrollHeight, document.documentElement.scrollHeight) - oldSpace
    let space = Math.max(0, target + window.innerHeight - height)
    // A folding tile near the page end is the exception: holding its top would need a blank
    // strip under it (Discord, after #642). The page settles at its end instead, and the
    // summary, being the last of what is left, slides down but stays in view.
    if (snapshot.fold && space) { target = Math.max(0, height - window.innerHeight); space = 0 }
    root.style.paddingBottom = space ? `${space}px` : ''
    if (locked) body.style.top = `${-target}px`
    else if (delta || oldSpace !== space || target !== y) {
      // Cancel a sheet's delayed keyboard correction before it can undo this newer anchor.
      window.dispatchEvent(new Event('workout-scroll-anchor'))
      window.scrollTo({ top: target, left: window.scrollX, behavior: 'instant' })
    }
  }

  render() {
    return <div ref={this.root} className="narrow" style={{ overflowAnchor: this.props.enabled ? 'none' : undefined }} onClickCapture={this.onClickCapture}>{this.props.children}</div>
  }
}
