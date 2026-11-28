import { useEffect, useRef, useState } from 'react'
import { registerSwarmController, swarmStats } from '../lib/swarm'
import {
  drawCrosshair,
  drawFlashRect,
  drawRipple,
  drawScheduledTask,
} from '../lib/swarmDraw'
import { clamp01, samplePolyline, schedulePlan } from '../lib/swarmSchedule'
import { SWARM_TIMING } from '../lib/swarmTiming'
import type {
  BuildPlan,
  BuildPoint,
  BuildRect,
  ScheduledTask,
} from '../lib/swarmTypes'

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

// A small prerequisite-shaped constellation, relative to the hero art center.
const FORMATION = [
  { x: 0, y: -78 },
  { x: -104, y: -32 },
  { x: 104, y: -32 },
  { x: -160, y: 44 },
  { x: -54, y: 34 },
  { x: 54, y: 34 },
  { x: 160, y: 44 },
  { x: 0, y: 96 },
]

const EDGES: Array<[number, number]> = [
  [0, 1], [0, 2], [1, 3], [2, 4], [3, 5], [4, 5], [5, 6], [6, 7], [1, 6],
]

const IDLE_START_MS = SWARM_TIMING.IDLE_START_MS
const IDLE_FULL_MS = SWARM_TIMING.IDLE_FULL_MS
const RIPPLE_MS = 450
const TEXT_ZONE_SELECTOR = '.hero-title, .hero-slogan, textarea, input'

interface AgentState {
  x: number
  y: number
  vx: number
  vy: number
}

interface PointerPoint {
  x: number
  y: number
  t: number
}

type ZoneKind = 'text' | 'control'

interface Zone {
  left: number
  top: number
  right: number
  bottom: number
  kind: ZoneKind
}

function zoneOf(el: Element, kind: ZoneKind): Zone {
  const r = el.getBoundingClientRect()
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, kind }
}

function insideZone(x: number, y: number, z: Zone, pad: number) {
  return x > z.left - pad && x < z.right + pad && y > z.top - pad && y < z.bottom + pad
}

function taskForAgent(
  tasks: ScheduledTask[],
  agent: number,
  nowMs: number,
): ScheduledTask | null {
  let active: ScheduledTask | null = null
  let upcoming: ScheduledTask | null = null
  let past: ScheduledTask | null = null
  for (const task of tasks) {
    if (task.agent !== agent) continue
    if (nowMs < task.startMs) {
      if (!upcoming || task.startMs < upcoming.startMs) upcoming = task
    } else if (nowMs <= task.endMs) {
      active = task
    } else if (!past || task.endMs > past.endMs) {
      past = task
    }
  }
  return active ?? upcoming ?? past
}

interface BuildRuntime {
  plan: BuildPlan
  tasks: ScheduledTask[]
  startedAt: number
  totalMs: number
  holdMs: number
  resolved: boolean
  releasedAt: number | null
  resolve: () => void
}

interface FlashRect {
  rect: BuildRect
  createdAt: number
  durationMs: number
}

export default function SwarmCursors() {
  const [enabled, setEnabled] = useState(false)
  const nodes = useRef<Array<HTMLDivElement | null>>([])
  const labels = useRef<Array<HTMLSpanElement | null>>([])
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const layerRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const fine = window.matchMedia('(pointer: fine) and (min-width: 900px)')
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

    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const canvasEl: HTMLCanvasElement = canvas
    const context: CanvasRenderingContext2D = ctx
    const layerEl = layerRef.current

    let disposed = false
    let width = window.innerWidth
    let height = window.innerHeight
    let formationHome = { x: width * 0.84, y: height * 0.38 }
    let textZones: Zone[] = []
    const dpr = Math.min(window.devicePixelRatio || 1, 2)

    function updateZones() {
      if (disposed) return
      textZones = [...document.querySelectorAll<HTMLElement>(TEXT_ZONE_SELECTOR)].map(
        (el) => zoneOf(el, 'text'),
      )
    }

    function resizeCanvas() {
      if (disposed) return
      width = window.innerWidth
      height = window.innerHeight
      canvasEl.width = Math.round(width * dpr)
      canvasEl.height = Math.round(height * dpr)
      canvasEl.style.width = `${width}px`
      canvasEl.style.height = `${height}px`
      context.setTransform(dpr, 0, 0, dpr, 0, 0)
      updateZones()
    }

    resizeCanvas()

    const titleEl = document.querySelector('.hero-title')
    if (titleEl) {
      const titleZone = zoneOf(titleEl, 'text')
      formationHome = {
        x: Math.max(180, Math.min(width - 180, width * 0.84)),
        y: Math.max(150, titleZone.top - 150),
      }
    } else {
      formationHome = {
        x: Math.max(180, Math.min(width - 180, width * 0.78)),
        y: Math.max(150, height * 0.3),
      }
    }

    const state: AgentState[] = AGENTS.map((_, i) => ({
      x: formationHome.x + Math.cos((i / AGENTS.length) * Math.PI * 2) * 70,
      y: formationHome.y + Math.sin((i / AGENTS.length) * Math.PI * 2) * 70,
      vx: 0,
      vy: 0,
    }))

    const history: PointerPoint[] = []
    const pointer = { x: formationHome.x, y: formationHome.y, last: performance.now() }
    const ripples: Array<BuildPoint & { start: number }> = []
    let pressedUntil = 0
    let wasIdle = false
    let last = performance.now()
    let raf = 0
    let scrollVel = 0
    let build: BuildRuntime | null = null
    let flashes: FlashRect[] = []

    const onMove = (event: PointerEvent) => {
      pointer.x = event.clientX
      pointer.y = event.clientY
      pointer.last = performance.now()
      history.push({ x: pointer.x, y: pointer.y, t: pointer.last })
      if (history.length > 48) history.shift()
    }

    const onDown = () => {
      pressedUntil = performance.now() + 130
      ripples.push({ x: pointer.x, y: pointer.y, start: performance.now() })
      if (ripples.length > 6) ripples.shift()
      state.forEach((s) => {
        const dx = s.x - pointer.x
        const dy = s.y - pointer.y
        const d = Math.hypot(dx, dy) || 1
        s.vx += (dx / d) * 120
        s.vy += (dy / d) * 120
      })
    }

    let lastScrollTop = 0
    const onScroll = (event: Event) => {
      updateZones()
      const target = event.target
      if (target instanceof HTMLElement) {
        const delta = target.scrollTop - lastScrollTop
        lastScrollTop = target.scrollTop
        scrollVel = Math.max(
          -SWARM_TIMING.SCROLL_IMPULSE_MAX,
          Math.min(SWARM_TIMING.SCROLL_IMPULSE_MAX, delta * 6),
        )
      }
    }

    document.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', resizeCanvas)
    window.addEventListener('pointermove', onMove, { passive: true })
    window.addEventListener('pointerdown', onDown, { passive: true })
    void document.fonts?.ready.then(updateZones).catch(() => {})

    function beginBuild(plan: BuildPlan): Promise<void> {
      if (build) {
        if (plan.priority === 'low') {
          swarmStats.droppedLowPriority += 1
          return Promise.resolve()
        }
        if (!build.resolved) build.resolve()
      }
      const { tasks, totalMs } = schedulePlan(
        plan,
        state.map((s) => ({ x: s.x, y: s.y })),
      )
      swarmStats.lastTaskCount = tasks.length
      swarmStats.lastPlanId = plan.id
      swarmStats.mode = 'build'
      swarmStats.resolved = false
      layerEl?.setAttribute('data-build', 'active')
      if (plan.priority !== 'low') {
        layerEl?.setAttribute('data-stage', 'on')
      }
      return new Promise<void>((resolve) => {
        build = {
          plan,
          tasks,
          startedAt: performance.now(),
          totalMs,
          holdMs: plan.holdMs ?? SWARM_TIMING.AUTO_RELEASE_MS,
          resolved: false,
          releasedAt: null,
          resolve,
        }
      })
    }

    function releaseBuild(planId?: string): void {
      if (!build) return
      if (planId && build.plan.id !== planId) return
      if (build.releasedAt !== null) return
      build.releasedAt = performance.now()
      swarmStats.mode = 'release'
      swarmStats.resolved = true
      layerEl?.setAttribute('data-build', 'releasing')
      layerEl?.removeAttribute('data-stage')
    }

    function finishBuild(): void {
      if (build && !build.resolved) build.resolve()
      build = null
      flashes = []
      swarmStats.mode = 'free'
      layerEl?.removeAttribute('data-build')
      layerEl?.removeAttribute('data-stage')
    }

    function flashRects(rects: BuildRect[], durationMs = SWARM_TIMING.GRAPH_FLASH_MS) {
      const createdAt = performance.now()
      for (const rect of rects) {
        flashes.push({ rect, createdAt, durationMs })
      }
      if (flashes.length > 40) flashes = flashes.slice(-40)
    }

    registerSwarmController({
      build: beginBuild,
      release: releaseBuild,
      flash: flashRects,
    })

    const tick = (now: number) => {
      if (disposed) return
      const dt = Math.min((now - last) / 1000, 0.05)
      last = now
      const idleFor = now - pointer.last
      const idleBlend = clamp01((idleFor - IDLE_START_MS) / (IDLE_FULL_MS - IDLE_START_MS))
      const moving = idleFor < IDLE_START_MS
      const pressed = now < pressedUntil

      let buildAlpha = 1
      if (build) {
        if (build.releasedAt !== null) {
          buildAlpha = 1 - (now - build.releasedAt) / SWARM_TIMING.STROKE_FADE_MS
          if (buildAlpha <= 0) {
            finishBuild()
            buildAlpha = 0
          }
        } else if (!build.resolved && now - build.startedAt >= build.totalMs) {
          build.resolved = true
          swarmStats.resolved = true
          build.resolve()
        }
        if (
          build &&
          build.releasedAt === null &&
          now - build.startedAt > build.totalMs + build.holdMs
        ) {
          releaseBuild()
        }
      }

      const recent = history[history.length - 1]
      const previous = history[Math.max(0, history.length - 8)]
      const speed =
        recent && previous
          ? Math.hypot(recent.x - previous.x, recent.y - previous.y) /
            Math.max(0.016, (recent.t - previous.t) / 1000)
          : 0
      const speedFactor = Math.min(1, speed / 1200)

      let centerX = pointer.x
      let centerY = pointer.y
      centerX = Math.max(80, Math.min(width - 80, centerX))
      centerY = Math.max(80, Math.min(height - 80, centerY))

      const effectiveIdle = build ? 0 : idleBlend
      scrollVel *= Math.exp(-dt * 3.2)

      if (build) {
        const runtime = build
        state.forEach((s, i) => {
          const task = taskForAgent(runtime.tasks, i, now)
          let tx = s.x
          let ty = s.y
          if (task) {
            const progress =
              now < task.startMs
                ? 0
                : clamp01((now - task.startMs) / (task.endMs - task.startMs))
            const point =
              now < task.startMs
                ? task.path[0]
                : now > task.endMs
                  ? task.path[task.path.length - 1]
                  : samplePolyline(task.path, progress)
            if (point) {
              tx = point.x
              ty = point.y
            }
          }
          const follow = 1 - Math.exp(-dt * 9)
          const nx = s.x + (tx - s.x) * follow
          const ny = s.y + (ty - s.y) * follow
          s.vx = (nx - s.x) / Math.max(dt, 0.001)
          s.vy = (ny - s.y) / Math.max(dt, 0.001)
          s.x = nx
          s.y = ny
        })
      } else {
        if (moving) {
          wasIdle = false
        } else if (!wasIdle && idleFor >= IDLE_START_MS) {
          formationHome = {
            x: Math.max(180, Math.min(width - 180, centerX)),
            y: Math.max(150, Math.min(height - 150, centerY)),
          }
          wasIdle = true
        }

        state.forEach((s, i) => {
          const agent = AGENTS[i]
          const t = now / 1000
          const angle =
            (i / AGENTS.length) * Math.PI * 2 +
            t * (moving ? 0.12 : 0.3) +
            Math.sin(t * 0.8 + i) * 0.14
          const radius = moving ? 22 + (i % 4) * 8 : 52 + (i % 3) * 14
          let tx = centerX + Math.cos(angle) * radius
          let ty = centerY + Math.sin(angle) * radius

          if (history.length > 3) {
            const idx = Math.max(0, history.length - 1 - (3 + i * 4))
            const p = history[idx]
            const q = history[Math.max(0, idx - 2)]
            const dx = p.x - q.x
            const dy = p.y - q.y
            const d = Math.hypot(dx, dy) || 1
            const side = ((i % 3) - 1) * 12
            tx = p.x + (-dy / d) * side
            ty = p.y + (dx / d) * side
          }

          if (effectiveIdle > 0) {
            const fx = formationHome.x + FORMATION[i].x
            const fy = formationHome.y + FORMATION[i].y
            tx += (fx - tx) * effectiveIdle
            ty += (fy - ty) * effectiveIdle
          }

          const stiffness = agent.stiffness * (1 - effectiveIdle * 0.45)
          const damping = agent.damping * (1 + effectiveIdle * 0.25)
          let ax = (tx - s.x) * stiffness - s.vx * damping
          let ay = (ty - s.y) * stiffness - s.vy * damping

          for (let j = 0; j < state.length; j += 1) {
            if (j === i) continue
            const other = state[j]
            const dx = s.x - other.x
            const dy = s.y - other.y
            const d2 = dx * dx + dy * dy
            if (d2 > 0.01 && d2 < 30 * 30) {
              const d = Math.sqrt(d2)
              const force = ((30 - d) / 30) * 150 * (1 - effectiveIdle * 0.6)
              ax += (dx / d) * force
              ay += (dy / d) * force
            }
          }

          const pdx = s.x - centerX
          const pdy = s.y - centerY
          const pd = Math.hypot(pdx, pdy) || 1
          const swirl = (moving ? 5 : 2) * (1 - effectiveIdle)
          ax += (-pdy / pd) * swirl
          ay += (pdx / pd) * swirl + scrollVel * (1 - effectiveIdle)

          const wander = 5 * (1 - effectiveIdle * 0.8)
          ax += Math.sin(t * 1.3 + i * 2.1) * wander
          ay += Math.cos(t * 1.1 + i * 1.7) * wander

          s.vx += ax * dt
          s.vy += ay * dt
          s.x += s.vx * dt
          s.y += s.vy * dt
        })
      }

      state.forEach((s, i) => {
        const el = nodes.current[i]
        if (!el) return
        const overText = textZones.some((zone) => insideZone(s.x, s.y, zone, 0))
        const tilt = Math.max(-16, Math.min(16, s.vx * 0.018))
        const stretch = 1 + speedFactor * 0.16
        const scale = pressed ? 0.86 : 1
        el.style.transform = `translate3d(${s.x}px, ${s.y}px, 0) rotate(${tilt}deg) scale(${stretch * scale}, ${scale})`
        el.style.opacity = build
          ? '1'
          : overText
            ? String(SWARM_TIMING.TEXT_OPACITY)
            : moving
              ? `${0.82 + (1 - speedFactor) * 0.18}`
              : '1'
        const label = labels.current[i]
        if (label) label.style.opacity = overText ? '0' : ''
      })

      context.clearRect(0, 0, width, height)

      if (!build && effectiveIdle > 0.02) {
        context.save()
        EDGES.forEach(([a, b], edgeIndex) => {
          const p = state[a]
          const q = state[b]
          const dist = Math.hypot(p.x - q.x, p.y - q.y)
          if (dist > 300) return

          const alpha = (0.42 - Math.min(0.18, dist / 2200)) * effectiveIdle

          context.globalAlpha = alpha * 0.55
          context.strokeStyle = '#0b0a08'
          context.lineWidth = 3
          context.beginPath()
          context.moveTo(p.x, p.y)
          context.lineTo(q.x, q.y)
          context.stroke()

          context.globalAlpha = alpha
          context.strokeStyle = '#f3ede2'
          context.lineWidth = 1
          context.beginPath()
          context.moveTo(p.x, p.y)
          context.lineTo(q.x, q.y)
          context.stroke()

          const phase = ((now / 1000) * 0.22 + edgeIndex * 0.17) % 1
          const px = p.x + (q.x - p.x) * phase
          const py = p.y + (q.y - p.y) * phase
          context.globalAlpha = 0.7 * effectiveIdle
          context.fillStyle = '#e6c45a'
          context.beginPath()
          context.arc(px, py, 1.5, 0, Math.PI * 2)
          context.fill()
        })
        context.restore()
      }

      if (build) {
        const runtime = build
        const offsetY = runtime.plan.scrollEl
          ? (runtime.plan.scrollTopAtCapture ?? 0) - runtime.plan.scrollEl.scrollTop
          : 0
        for (const task of runtime.tasks) {
          drawScheduledTask(
            context,
            task,
            now,
            offsetY,
            Math.max(0, buildAlpha),
            AGENTS[task.agent]?.color ?? '#f3ede2',
          )
        }
        if (buildAlpha > 0.02) {
          state.forEach((s, i) => {
            drawCrosshair(context, s, AGENTS[i].color, buildAlpha * 0.8)
          })
        }
        if (runtime.resolved && runtime.releasedAt === null) {
          const scanY = ((now / 1100) % 1) * height
          context.save()
          context.globalAlpha = 0.28
          context.strokeStyle = '#e6c45a'
          context.lineWidth = 1
          context.beginPath()
          context.moveTo(0, scanY)
          context.lineTo(width, scanY)
          context.stroke()
          context.restore()
        }
      }

      flashes = flashes.filter((flash) => now - flash.createdAt < flash.durationMs)
      for (const flash of flashes) {
        const alpha = 1 - (now - flash.createdAt) / flash.durationMs
        drawFlashRect(context, flash.rect, alpha)
      }

      ripples.forEach((ripple) => {
        const progress = (now - ripple.start) / RIPPLE_MS
        drawRipple(context, ripple, progress, '#e6c45a')
      })
      while (ripples.length && now - ripples[0].start > RIPPLE_MS) ripples.shift()

      raf = requestAnimationFrame(tick)
    }

    raf = requestAnimationFrame(tick)

    return () => {
      disposed = true
      if (build) {
        build.resolve()
        build = null
      }
      registerSwarmController(null)
      cancelAnimationFrame(raf)
      document.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', resizeCanvas)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerdown', onDown)
    }
  }, [enabled])

  if (!enabled) return null

  return (
    <div ref={layerRef} className="swarm-layer" aria-hidden="true">
      <div className="swarm-stage" />
      <canvas ref={canvasRef} className="swarm-canvas" />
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
            ref={(el) => {
              labels.current[i] = el
            }}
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
