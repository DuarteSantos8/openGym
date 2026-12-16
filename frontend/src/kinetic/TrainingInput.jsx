import { useLayoutEffect, useRef, useState } from 'react'
import { NumberField, Stepper } from '../components/ui.jsx'
import { cleanNum } from '../lib/format.js'

// Sample a damped spring at release. Only the visual offset can overshoot.
function settle({ input, pull }) {
  if (!pull || !input.animate || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
  const frames = Array.from({ length: 19 }, (_, i) => {
    const t = i / 60
    const x = pull * Math.exp(-18 * t) * Math.cos(31 * t)
    return { transform: `translateX(${x}px)` }
  })
  const bounce = input.animate(frames, { duration: 300 })
  bounce.finished?.catch(() => {})
  return bounce
}

// A drag previews a single edit, so intermediate values cannot cascade into later
// work sets or warm-ups. Walk the same load increments (or owned bells) as +/-.
function useScrub({ value, step = 1, onStep, onChange, disabled }) {
  const held = useRef(null)
  const animation = useRef(null)
  const [preview, show] = useState(null)
  const advance = count => {
    const direction = Math.sign(count)
    let n = cleanNum(+value || 0, step)
    for (let i = 0; i < Math.abs(count); i++) {
      const next = onStep ? onStep(n, step, direction) : n + step * direction
      n = Math.max(0, Math.round(next * 100) / 100)
    }
    return n
  }
  const stop = () => {
    const drag = held.current
    held.current = null
    if (drag?.input.hasPointerCapture?.(drag.id)) drag.input.releasePointerCapture(drag.id)
    show(null)
  }
  useLayoutEffect(() => {
    if (held.current) stop()
  }, [value, step, disabled])
  useLayoutEffect(() => () => animation.current?.cancel(), [])

  const handlers = {
    onPointerDown(e) {
      if (e.target.tagName !== 'INPUT') return
      // Keep native text selection and secondary touches out of the row's
      // swipe-to-copy/delete recognizer, even when we won't start a drag.
      e.stopPropagation()
      if (document.activeElement === e.target || held.current || e.button !== 0 || e.isPrimary === false) return
      animation.current?.cancel()
      try { e.target.setPointerCapture?.(e.pointerId) } catch { return }
      // WebKit can start a native drag of the just-selected number. Defer
      // mouse focus to release so a plain click still selects it for typing.
      if (e.pointerType === 'mouse') e.preventDefault()
      held.current = { id: e.pointerId, input: e.target, x: e.clientX, y: e.clientY, steps: 0 }
    },
    onPointerMove(e) {
      const drag = held.current
      if (!drag || drag.id !== e.pointerId) return
      const dx = e.clientX - drag.x
      if (!drag.moved && Math.abs(e.clientY - drag.y) > Math.max(7, Math.abs(dx))) return stop()
      if (!drag.moved && Math.abs(dx) < 10) return
      if (!drag.moved) {
        drag.moved = true
        drag.input.blur()
      }
      // Each notch is 20 CSS pixels. The scale stretches between notches,
      // then springs back without changing the logged value after release.
      const steps = Math.round(dx / 20)
      if (steps !== drag.steps) {
        drag.steps = steps
        show(advance(steps))
      }
      drag.pull = 5 * Math.tanh((dx - steps * 20) / 9)
      drag.input.style.setProperty('--pull', drag.pull + 'px')
    },
    onPointerUp(e) {
      const drag = held.current
      if (drag?.id !== e.pointerId) return
      stop()
      if (drag.moved) {
        e.preventDefault()
        animation.current = settle(drag)
        if (drag.steps) onChange(advance(drag.steps))
      } else if (e.pointerType === 'mouse') drag.input.focus()
    },
    onPointerCancel(e) { if (held.current?.id === e.pointerId) stop() },
    onLostPointerCapture(e) { if (held.current?.id === e.pointerId) stop() },
    onKeyDown(e) {
      if (disabled || e.target.tagName !== 'INPUT') return
      if (e.key === 'Escape') return stop()
      if ((e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || e.altKey || e.metaKey || e.ctrlKey) return
      e.preventDefault()
      onChange(advance(e.key === 'ArrowUp' ? 1 : -1))
    },
  }
  return { handlers: disabled ? {} : handlers, value: preview ?? value, active: preview != null }
}

export function TrainingField({ onStep, ...props }) {
  const edit = useScrub({ ...props, onStep })
  return <span className="val training-input" data-pulling={edit.active} {...edit.handlers}>
    <NumberField {...props} value={edit.value} />
  </span>
}

export function TrainingStepper(props) {
  const edit = useScrub(props)
  return <div className="training-input" data-pulling={edit.active} {...edit.handlers}>
    <Stepper {...props} value={edit.value} />
  </div>
}
