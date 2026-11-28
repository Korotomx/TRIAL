/**
 * Per-instance in-memory API rate limiter.
 *
 * Fixed windows are anchored at the first counted request, not natural
 * hour/day boundaries. Counters and active calls reset when the Function
 * instance restarts. The Qoder Sites Function runtime exposes no KV or
 * database binding, so there is no durable shared store to prefer here.
 */

export type LimitKind = 'targets' | 'expand' | 'figures'
export type LimitReason = 'rate_limited' | 'busy'

export interface LimitPass {
  ok: true
  release: () => void
}

export interface LimitDeny {
  ok: false
  reason: LimitReason
  retryAfter: number
}

export type LimitDecision = LimitPass | LimitDeny

interface Counter {
  hourStart: number
  hourCount: number
  dayStart: number
  dayCount: number
}

interface KindLimits {
  perHour: number
  perDay?: number
  globalPerDay?: number
}

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS
const MAX_TRACKED_IPS = 4_096

const counters = new Map<string, Counter>()
const globals: Record<'targets' | 'expand', Counter> = {
  targets: newCounter(0),
  expand: newCounter(0),
}

let activeCalls = 0

function newCounter(now: number): Counter {
  return { hourStart: now, hourCount: 0, dayStart: now, dayCount: 0 }
}

function envInt(name: string, fallback: number): number {
  const raw = Deno.env.get(name)?.trim()
  if (!raw) return fallback
  const value = Number(raw)
  return Number.isInteger(value) && value > 0 ? value : fallback
}

function limitsFor(kind: LimitKind): KindLimits {
  if (kind === 'targets') {
    return {
      perHour: envInt('RATE_TARGETS_PER_HOUR', 10),
      perDay: envInt('RATE_TARGETS_PER_DAY', 30),
      globalPerDay: envInt('GLOBAL_TARGETS_PER_DAY', 150),
    }
  }
  if (kind === 'expand') {
    return {
      perHour: envInt('RATE_EXPAND_PER_HOUR', 60),
      perDay: envInt('RATE_EXPAND_PER_DAY', 200),
      globalPerDay: envInt('GLOBAL_EXPAND_PER_DAY', 600),
    }
  }
  return { perHour: envInt('RATE_FIGURES_PER_HOUR', 20) }
}

function refresh(counter: Counter, now: number): void {
  if (now - counter.hourStart >= HOUR_MS) {
    counter.hourStart = now
    counter.hourCount = 0
  }
  if (now - counter.dayStart >= DAY_MS) {
    counter.dayStart = now
    counter.dayCount = 0
  }
}

function retryAfter(start: number, windowMs: number, now: number): number {
  return Math.max(1, Math.ceil((start + windowMs - now) / 1_000))
}

function prune(now: number): void {
  if (counters.size < MAX_TRACKED_IPS) return
  for (const [key, counter] of counters) {
    if (now - counter.dayStart >= DAY_MS && now - counter.hourStart >= HOUR_MS) {
      counters.delete(key)
    }
  }
}

export function clientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for')
  const first = forwarded?.split(',')[0]?.trim()
  if (first) return first
  const real = request.headers.get('x-real-ip')?.trim()
  return real || 'unknown'
}

/**
 * Counts one request under the per-IP and global limits, and reserves one of
 * the per-instance concurrency slots for the lifetime of the HTTP request.
 * Internal judge / forced-external model calls belong to the same slot.
 */
function check(kind: LimitKind, ip: string): LimitDecision {
  const now = Date.now()
  const limits = limitsFor(kind)
  const maxConcurrency = envInt('RATE_MAX_CONCURRENCY', 4)

  if (activeCalls >= maxConcurrency) {
    return { ok: false, reason: 'busy', retryAfter: 1 }
  }

  prune(now)
  const key = `${kind}:${ip || 'unknown'}`
  let counter = counters.get(key)
  if (!counter) {
    counter = newCounter(now)
    counters.set(key, counter)
  }
  refresh(counter, now)

  if (counter.hourCount >= limits.perHour) {
    return {
      ok: false,
      reason: 'rate_limited',
      retryAfter: retryAfter(counter.hourStart, HOUR_MS, now),
    }
  }
  if (limits.perDay !== undefined && counter.dayCount >= limits.perDay) {
    return {
      ok: false,
      reason: 'rate_limited',
      retryAfter: retryAfter(counter.dayStart, DAY_MS, now),
    }
  }

  const global = kind === 'targets' || kind === 'expand' ? globals[kind] : null
  if (global) refresh(global, now)
  if (global && limits.globalPerDay !== undefined && global.dayCount >= limits.globalPerDay) {
    return {
      ok: false,
      reason: 'rate_limited',
      retryAfter: retryAfter(global.dayStart, DAY_MS, now),
    }
  }

  counter.hourCount += 1
  counter.dayCount += 1
  if (global) global.dayCount += 1
  activeCalls += 1

  let released = false
  return {
    ok: true,
    release: () => {
      if (released) return
      released = true
      activeCalls = Math.max(0, activeCalls - 1)
    },
  }
}

function isBypass(request: Request): boolean {
  const configured = Deno.env.get('RATE_LIMIT_BYPASS')
  if (!configured) return false
  const supplied = request.headers.get('x-internal-key')
  return supplied !== null && supplied.length === configured.length && supplied === configured
}

function checkRequest(kind: LimitKind, request: Request): LimitDecision {
  if (isBypass(request)) {
    return { ok: true, release: () => {} }
  }
  return check(kind, clientIp(request))
}

function resetForTests(): void {
  counters.clear()
  const now = Date.now()
  globals.targets = newCounter(now)
  globals.expand = newCounter(now)
  activeCalls = 0
}

export const limiter = { check, checkRequest, resetForTests }