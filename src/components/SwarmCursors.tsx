import { useEffect, useRef, useState } from 'react'

interface Agent {
  label: string
  color: string
  ink: string
  stiffness: number
  damping: number
}

const AGENTS: Agent[] = [
  { label: 'plan', color: '#e8b69c', ink: '#0b0a08', stiffness: 62, damping: 12 },
  { label: 'cite', color: '#e6c45a', ink: '#0b0a08', stiffness: 48, damping: 10 },
  { label: 'trace', color: '#b57bff', ink: '#0b0a08', stiffness: 55, damping: 13 },
  { label: 'verify', color: '#9fbf73', ink: '#0b0a08', stiffness: 42, damping: 11 },
  { label: 'map', color: '#c0553d', ink: '#f3ede2', stiffness: 35, damping: 9 },
  { label: 'probe', color: '#8fb0c9', ink: '#0b0a08', stiffness: 50, damping: 14 },
  { label: 'link', color: '#f3ede2', ink: '#0b0a08', stiffness: 30, damping: 8 },
  { label: 'lock', color: '#9b3cf0', ink: '#f3ede2', stiffness: 45, damping: 12 },
]

export default function SwarmCursors() {
  const [enabled, setEnabled] = useState(false)
  const nodes = useRef<Array<HTMLDivElement | null>>([])

  useEffect(() => {
    const fine = window.matchMedia('(pointer: fine)')
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)')
    const sync = () => setEnabled(fine.matches && !reduce.matches)
    sync()
    fine.addEventListener('change', sync)
    reduce.addEventListener('change', sync)
    return () => {
      fine.removeEventListener('change', sync)
      reduce.removeEventListener('change', sync)
    }
  }, [])

  useEffect(() => {
    if (!enabled) return

    const hero = document.querySelector<HTMLElement>('.landing-hero')
    const heroRect = hero?.getBoundingClientRect()
    const narrow = window.innerWidth < 768
    const home = heroRect
      ? {
          x: heroRect.left + heroRect.width * (narrow ? 0.82 : 0.78),
          y:
            heroRect.top +
            heroRect.height * (narrow ? 0.12 : 0.42),
        }
      : { x: window.innerWidth * 0.78, y: window.innerHeight * 0.42 }
    const state = AGENTS.map((_, i) => ({
      x: home.x + Math.cos((i / AGENTS.length) * Math.PI * 2) * 70,
      y: home.y + Math.sin((i / AGENTS.length) * Math.PI * 2) * 70,
      vx: 0,
      vy: 0,
    }))
    const pointer = {
      x: home.x,
      y: home.y,
      last: performance.now(),
    }
    let pressedUntil = 0
    let last = performance.now()
    let raf = 0

    const onMove = (e: PointerEvent) => {
      pointer.x = e.clientX
      pointer.y = e.clientY
      pointer.last = performance.now()
    }
    const onDown = () => {
      pressedUntil = performance.now() + 130
      // scatter on click, then let the springs pull the swarm back
      state.forEach((s) => {
        const dx = s.x - pointer.x
        const dy = s.y - pointer.y
        const d = Math.hypot(dx, dy) || 1
        s.vx += (dx / d) * 120
        s.vy += (dy / d) * 120
      })
    }

    const tick = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.05)
      last = now
      const idle = now - pointer.last > 1100
      const t = now / 1000
      const pressed = now < pressedUntil

      state.forEach((s, i) => {
        const agent = AGENTS[i]
        const angle =
          (i / AGENTS.length) * Math.PI * 2 +
          t * (idle ? 0.42 : 0.12) +
          Math.sin(t * 0.8 + i) * 0.14
        const radius = idle ? 52 + (i % 3) * 14 : 22 + (i % 4) * 8
        const tx = pointer.x + Math.cos(angle) * radius
        const ty = pointer.y + Math.sin(angle) * radius

        let ax = (tx - s.x) * agent.stiffness - s.vx * agent.damping
        let ay = (ty - s.y) * agent.stiffness - s.vy * agent.damping

        // keep the swarm from collapsing into one blob
        for (let j = 0; j < state.length; j += 1) {
          if (j === i) continue
          const other = state[j]
          const dx = s.x - other.x
          const dy = s.y - other.y
          const d2 = dx * dx + dy * dy
          if (d2 > 0.01 && d2 < 30 * 30) {
            const d = Math.sqrt(d2)
            const force = ((30 - d) / 30) * 150
            ax += (dx / d) * force
            ay += (dy / d) * force
          }
        }

        // a little tangential push makes them circle the pointer
        const pdx = s.x - pointer.x
        const pdy = s.y - pointer.y
        const pd = Math.hypot(pdx, pdy) || 1
        const swirl = idle ? 16 : 5
        ax += (-pdy / pd) * swirl
        ay += (pdx / pd) * swirl

        // wander
        ax += Math.sin(t * 1.3 + i * 2.1) * 5
        ay += Math.cos(t * 1.1 + i * 1.7) * 5

        s.vx += ax * dt
        s.vy += ay * dt
        s.x += s.vx * dt
        s.y += s.vy * dt

        const el = nodes.current[i]
        if (!el) return
        const tilt = Math.max(-16, Math.min(16, s.vx * 0.018))
        const scale = pressed ? 0.86 : 1
        el.style.transform = `translate3d(${s.x}px, ${s.y}px, 0) rotate(${tilt}deg) scale(${scale})`
      })

      raf = requestAnimationFrame(tick)
    }

    window.addEventListener('pointermove', onMove, { passive: true })
    window.addEventListener('pointerdown', onDown, { passive: true })
    raf = requestAnimationFrame(tick)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerdown', onDown)
      cancelAnimationFrame(raf)
    }
  }, [enabled])

  if (!enabled) return null

  return (
    <div className="swarm-layer" aria-hidden="true">
      {AGENTS.map((agent, i) => (
        <div
          key={agent.label}
          ref={(el) => {
            nodes.current[i] = el
          }}
          className="swarm-cursor"
        >
          <svg width="14" height="19" viewBox="0 0 14 19" fill="none">
            <path
              d="M1.2 1.2 L1.2 16.2 L5.1 12.5 L7.6 17.9 L10.2 16.6 L7.7 11.3 L12.6 11.3 Z"
              fill={agent.color}
              stroke="#f3ede2"
              strokeWidth="1.1"
              strokeLinejoin="round"
            />
          </svg>
          <span
            className="swarm-label"
            style={{ background: agent.color, color: agent.ink }}
          >
            {agent.label}
          </span>
        </div>
      ))}
    </div>
  )
}
