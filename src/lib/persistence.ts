import type { GraphData } from '../types/graph'
import type { MasteryState } from '../graph/visibility'

const PREFIX = 'prereq:v1:'

export interface SnapshotMeta {
  key: string
  target: string
  nodeCount: number
  updatedAt: number
}

export interface PrereqSnapshot extends SnapshotMeta {
  version: 1
  graph: GraphData
  mastery: Record<string, MasteryState>
  derived: Record<string, boolean>
  edgeChecks: Record<string, boolean>
  contradictionAcks: Record<string, boolean>
  strictSource: boolean
  onlyMainline: boolean
  paperText: string
  graphMode: 'sample' | 'live'
}

export function stableHash(input: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(36)
}

export function keyForTarget(target: string): string {
  return `${PREFIX}${stableHash(target)}`
}

export function keyForSample(target: string): string {
  return `${PREFIX}sample:${stableHash(target)}`
}

function isSnapshot(value: unknown): value is PrereqSnapshot {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  if (v.version !== 1) return false
  if (typeof v.target !== 'string' || typeof v.key !== 'string') return false
  if (typeof v.updatedAt !== 'number') return false
  if (typeof v.strictSource !== 'boolean') return false
  if (typeof v.onlyMainline !== 'boolean') return false
  if (typeof v.paperText !== 'string') return false
  if (v.graphMode !== 'sample' && v.graphMode !== 'live') return false
  if (typeof v.mastery !== 'object' || v.mastery === null) return false
  if (typeof v.graph !== 'object' || v.graph === null) return false
  const graph = v.graph as Record<string, unknown>
  return Array.isArray(graph.nodes) && Array.isArray(graph.edges)
}

export function saveSnapshot(snapshot: PrereqSnapshot): boolean {
  try {
    window.localStorage.setItem(snapshot.key, JSON.stringify(snapshot))
    return true
  } catch {
    return false
  }
}

function normalizeFlags(value: unknown): Record<string, boolean> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return {}
  }
  const out: Record<string, boolean> = {}
  for (const [key, flag] of Object.entries(value)) {
    if (flag === true) out[key] = true
  }
  return out
}

export function loadSnapshot(key: string): PrereqSnapshot | null {
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    if (!isSnapshot(parsed)) return null
    const snapshot = parsed as PrereqSnapshot & {
      derived?: unknown
      edgeChecks?: unknown
      contradictionAcks?: unknown
    }
    const derived = normalizeFlags(snapshot.derived)
    const mastery = { ...snapshot.mastery }
    for (const id of Object.keys(derived)) mastery[id] = 'known'
    return {
      ...snapshot,
      mastery,
      derived,
      edgeChecks: normalizeFlags(snapshot.edgeChecks),
      contradictionAcks: normalizeFlags(snapshot.contradictionAcks),
    }
  } catch {
    return null
  }
}

export function removeSnapshot(key: string): void {
  try {
    window.localStorage.removeItem(key)
  } catch {
    // storage unavailable or blocked
  }
}

function metas(): SnapshotMeta[] {
  const out: SnapshotMeta[] = []
  try {
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i)
      if (!key?.startsWith(PREFIX)) continue
      const snapshot = loadSnapshot(key)
      if (!snapshot) continue
      out.push({
        key: snapshot.key,
        target: snapshot.target,
        nodeCount: snapshot.graph.nodes.length,
        updatedAt: snapshot.updatedAt,
      })
    }
  } catch {
    return []
  }
  return out
}

export function latestSnapshot(): SnapshotMeta | null {
  const list = metas().sort((a, b) => b.updatedAt - a.updatedAt)
  return list[0] ?? null
}