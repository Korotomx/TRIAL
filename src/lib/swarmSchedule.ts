import { SWARM_TIMING } from './swarmTiming'
import type {
  BuildPlan,
  BuildPoint,
  BuildRect,
  BuildTask,
  BuildTaskKind,
  ScheduledTask,
} from './swarmTypes'

const PHASE: Record<BuildTaskKind, number> = {
  box: 0,
  ruler: 1,
  line: 2,
  text: 3,
  dot: 4,
}

export function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value))
}

export function taskDurationMs(task: BuildTask): number {
  switch (task.kind) {
    case 'box': {
      if (!task.rect) return SWARM_TIMING.BOX_BASE_MS
      const perimeter = 2 * (task.rect.width + task.rect.height)
      return Math.min(
        SWARM_TIMING.BOX_MAX_MS,
        SWARM_TIMING.BOX_BASE_MS +
          (perimeter / 1000) * SWARM_TIMING.BOX_PER_1000PX_MS,
      )
    }
    case 'text': {
      const chars = Math.min(60, (task.text ?? '').length)
      return Math.max(
        SWARM_TIMING.TEXT_MIN_MS,
        Math.min(SWARM_TIMING.TEXT_MAX_MS, chars * SWARM_TIMING.TEXT_MS_PER_CHAR),
      )
    }
    case 'ruler':
      return SWARM_TIMING.RULER_MS
    case 'dot':
      return SWARM_TIMING.DOT_MS
    case 'line':
    default:
      return SWARM_TIMING.LINE_MS
  }
}

export function rectPolyline(rect: BuildRect, from: BuildPoint): BuildPoint[] {
  const corners: BuildPoint[] = [
    { x: rect.left, y: rect.top },
    { x: rect.left + rect.width, y: rect.top },
    { x: rect.left + rect.width, y: rect.top + rect.height },
    { x: rect.left, y: rect.top + rect.height },
  ]
  let nearest = 0
  let nearestDist = Number.POSITIVE_INFINITY
  corners.forEach((corner, index) => {
    const d = (corner.x - from.x) ** 2 + (corner.y - from.y) ** 2
    if (d < nearestDist) {
      nearestDist = d
      nearest = index
    }
  })
  const rotated = [...corners.slice(nearest), ...corners.slice(0, nearest)]
  return [...rotated, rotated[0]]
}

export function polylineLength(path: BuildPoint[]): number {
  let total = 0
  for (let i = 1; i < path.length; i += 1) {
    total += Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y)
  }
  return total
}

export function samplePolyline(path: BuildPoint[], progress: number): BuildPoint {
  if (path.length === 0) return { x: 0, y: 0 }
  if (path.length === 1) return path[0]
  const target = clamp01(progress) * polylineLength(path)
  let walked = 0
  for (let i = 1; i < path.length; i += 1) {
    const a = path[i - 1]
    const b = path[i]
    const segment = Math.hypot(b.x - a.x, b.y - a.y)
    if (walked + segment >= target) {
      const t = segment === 0 ? 0 : (target - walked) / segment
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
    }
    walked += segment
  }
  return path[path.length - 1]
}

function pathFor(task: BuildTask, agentStart: BuildPoint): BuildPoint[] {
  if (task.kind === 'box' && task.rect) {
    return rectPolyline(task.rect, agentStart)
  }
  if (task.kind === 'text' && task.rect) {
    const y = task.rect.top + task.rect.height / 2
    return [
      { x: task.rect.left, y },
      { x: task.rect.left + Math.min(task.rect.width, 260), y },
    ]
  }
  if (task.rect) {
    const y = task.rect.top
    return [
      { x: task.rect.left, y },
      { x: task.rect.left + task.rect.width, y },
    ]
  }
  const from = task.from ?? agentStart
  const to = task.to ?? from
  return [from, to]
}

export interface ScheduledPlan {
  tasks: ScheduledTask[]
  totalMs: number
}

export function schedulePlan(
  plan: BuildPlan,
  agentStarts: BuildPoint[],
): ScheduledPlan {
  const free = agentStarts.map(() => 0)
  const tasks: ScheduledTask[] = []
  const ordered = [...plan.tasks].sort((a, b) => PHASE[a.kind] - PHASE[b.kind])

  for (const task of ordered) {
    const duration = taskDurationMs(task)
    let agent = 0
    for (let i = 1; i < free.length; i += 1) {
      if (free[i] < free[agent]) agent = i
    }
    const startMs = Math.max(free[agent], task.delayMs ?? 0)
    const endMs = startMs + duration
    free[agent] = endMs + SWARM_TIMING.AGENT_GAP_MS
    tasks.push({
      ...task,
      agent,
      startMs,
      endMs,
      path: pathFor(task, agentStarts[agent] ?? { x: 0, y: 0 }),
    })
  }

  const lastEnd = tasks.reduce((max, task) => Math.max(max, task.endMs), 0)
  const totalMs = Math.max(
    SWARM_TIMING.ENGINE_MIN_BUILD_MS,
    plan.minDurationMs ?? 0,
    lastEnd + 160,
  )

  return { tasks, totalMs }
}
