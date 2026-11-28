import type {
  BuildPlan,
  BuildRect,
  SwarmController,
  SwarmStats,
} from './swarmTypes'

// 2026-11-28: the "cursors rebuild the UI" transition is shelved.
// The decorative swarm still runs; the build/blank-stage choreography is off.
export const SWARM_BUILD_ENABLED = false

let controller: SwarmController | null = null

export const swarmStats: SwarmStats = {
  enabled: false,
  mode: 'free',
  buildsStarted: 0,
  sectionBuilds: 0,
  lastTaskCount: 0,
  lastPlanId: '',
  droppedLowPriority: 0,
  resolved: false,
}

declare global {
  interface Window {
    __swarm?: SwarmStats
  }
}

if (typeof window !== 'undefined') {
  window.__swarm = swarmStats
}

export const swarm = {
  isEnabled(): boolean {
    return SWARM_BUILD_ENABLED && controller !== null
  },
  build(plan: BuildPlan): Promise<void> {
    if (!controller) {
      console.info('[swarm] build skipped: no controller (disabled or not mounted)')
      return Promise.resolve()
    }
    console.info(`[swarm] build ${plan.id} · ${plan.tasks.length} tasks`)
    swarmStats.buildsStarted += 1
    return controller.build(plan)
  },
  release(planId?: string): void {
    controller?.release(planId)
  },
  flash(rects: BuildRect[], durationMs?: number): void {
    controller?.flash(rects, durationMs)
  },
}

export function registerSwarmController(next: SwarmController | null): void {
  controller = next
  swarmStats.enabled = SWARM_BUILD_ENABLED && next !== null
  if (!next) {
    swarmStats.mode = 'free'
    swarmStats.resolved = false
  }
}
