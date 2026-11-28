export type BuildTaskKind = 'box' | 'line' | 'text' | 'ruler' | 'dot'

export interface BuildPoint {
  x: number
  y: number
}

export interface BuildRect {
  left: number
  top: number
  width: number
  height: number
}

export interface BuildTask {
  id: string
  kind: BuildTaskKind
  rect?: BuildRect
  from?: BuildPoint
  to?: BuildPoint
  text?: string
  delayMs?: number
  alpha?: number
  wipe?: boolean
}

export interface BuildPlan {
  id: string
  tasks: BuildTask[]
  label?: string
  minDurationMs?: number
  holdMs?: number
  priority?: 'low' | 'normal'
  scrollEl?: HTMLElement | null
  scrollTopAtCapture?: number
}

export interface ScheduledTask extends BuildTask {
  agent: number
  startMs: number
  endMs: number
  path: BuildPoint[]
}

export interface SwarmController {
  build(plan: BuildPlan): Promise<void>
  release(planId?: string): void
  flash(rects: BuildRect[], durationMs?: number): void
}

export interface SwarmStats {
  enabled: boolean
  mode: 'free' | 'build' | 'release'
  buildsStarted: number
  sectionBuilds: number
  lastTaskCount: number
  lastPlanId: string
  droppedLowPriority: number
  resolved: boolean
}
