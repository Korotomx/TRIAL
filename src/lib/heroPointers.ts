// Match the landing page's viewport-based breakpoints.
export const queries = {
  fine: '(pointer: fine)',
  hover: '(hover: hover)',
  wide: '(min-width: 900px)',
  motion: '(prefers-reduced-motion: no-preference)',
}

export function enabled({ fine, hover, wide, motion }: Record<keyof typeof queries, boolean>) {
  return fine && hover && wide && motion
}

// Local SVG coordinates. Leave room around the junction for the arrowheads.
export const routes = [
  { x: 18, y: 32, dx: 76, dy: 42 },
  { x: 28, y: 134, dx: 66, dy: -44 },
  { x: 112, y: 82, dx: 94, dy: -24 },
]

const clamp = (value: number) => Math.max(0, Math.min(1, value))

export function pose(elapsed: number, index: number) {
  const time = elapsed % 8000
  const age = time - index * 1100
  const t = clamp(age / 1000)
  return {
    progress: t * t * (3 - 2 * t),
    opacity: clamp(age / 240) * clamp((5000 - time) / 1000),
  }
}

export function step(previous: number, now: number) {
  return Math.max(0, Math.min(50, now - previous))
}

export function createLoop(clock: AnimationFrameProvider, draw: (elapsed: number) => void) {
  let elapsed = 0
  let previous: number | undefined
  let frame: number | undefined
  let disposed = false

  function tick(now: number) {
    if (frame === undefined || disposed) return
    if (previous !== undefined) elapsed += step(previous, now)
    previous = now
    draw(elapsed)
    frame = clock.requestAnimationFrame(tick)
  }

  function update(visible: boolean, intersecting: boolean) {
    if (disposed || !visible || !intersecting) {
      if (frame !== undefined) clock.cancelAnimationFrame(frame)
      frame = undefined
      previous = undefined
    } else if (frame === undefined) {
      frame = clock.requestAnimationFrame(tick)
    }
  }

  return {
    update,
    dispose() {
      disposed = true
      update(false, false)
    },
  }
}
