import { useEffect, useRef, useState } from 'react'
import { createLoop, enabled, pose, queries, routes } from '../lib/heroPointers'

export function HeroPointers() {
  const [active, setActive] = useState(false)
  const svg = useRef<SVGSVGElement>(null)

  useEffect(() => {
    const fine = window.matchMedia(queries.fine)
    const hover = window.matchMedia(queries.hover)
    const wide = window.matchMedia(queries.wide)
    const motion = window.matchMedia(queries.motion)
    const media = [fine, hover, wide, motion]
    const sync = () => setActive(enabled({
      fine: fine.matches,
      hover: hover.matches,
      wide: wide.matches,
      motion: motion.matches,
    }))
    media.forEach(query => query.addEventListener('change', sync))
    sync()
    return () => media.forEach(query => query.removeEventListener('change', sync))
  }, [])

  useEffect(() => {
    const layer = svg.current
    if (!active || !layer?.parentElement) return
    const tracks = Array.from(layer.querySelectorAll('g'), group => ({
      group,
      line: group.querySelector('line')!,
      pointer: group.querySelector('path')!,
    }))
    const loop = createLoop(window, elapsed => {
      tracks.forEach(({ group, line, pointer }, i) => {
        const { progress, opacity } = pose(elapsed, i)
        group.style.opacity = String(opacity)
        line.style.transform = `scale(${progress})`
        const { dx, dy } = routes[i]
        pointer.style.transform = `translate(${dx * progress}px, ${dy * progress}px)`
      })
    })
    let intersecting = false
    const sync = () => loop.update(!document.hidden, intersecting)
    const observer = new IntersectionObserver(entries => {
      intersecting = entries[entries.length - 1].isIntersecting
      sync()
    })
    observer.observe(layer.parentElement)
    document.addEventListener('visibilitychange', sync)
    return () => {
      document.removeEventListener('visibilitychange', sync)
      observer.disconnect()
      loop.dispose()
    }
  }, [active])

  if (!active) return null
  return (
    <svg ref={svg} className="hero-pointers" viewBox="0 0 230 164" aria-hidden="true" focusable="false">
      {routes.map(({ x, y, dx, dy }) => (
        <g key={x} transform={`translate(${x} ${y})`} opacity="0">
          <line x2={dx} y2={dy} stroke="#0b0a08" strokeWidth="4" opacity=".7" vectorEffect="non-scaling-stroke" />
          <line x2={dx} y2={dy} stroke="currentColor" strokeWidth="1.8" vectorEffect="non-scaling-stroke" />
          <path d="M0 0 7 23 11 13 22 9Z" fill="currentColor" stroke="#0b0a08" strokeWidth="1.5" strokeLinejoin="round" />
        </g>
      ))}
    </svg>
  )
}
