import type {
  DecompositionStatus,
  EdgeType,
  GraphData,
  GraphEdge,
  GraphNode,
} from '../types/graph'
import type { MasteryState } from './visibility'

export type DerivationState = Record<string, boolean>
export type EdgeCheckState = Record<string, boolean>

const STEP_TYPES: EdgeType[] = ['requires', 'supports']

const INELIGIBLE_STATUSES: ReadonlySet<DecompositionStatus> = new Set([
  'atomic_definition',
  'atomic_fact',
  'atomic_skill',
  'unknown',
])

export interface ParentEligibility {
  eligible: boolean
  missing: GraphNode[]
  skipped: GraphNode[]
  reason:
    | 'ok'
    | 'derived'
    | 'not_found'
    | 'not_loaded'
    | 'ineligible_status'
    | 'no_steps'
    | 'missing_prereqs'
}

export function getIncoming(
  graph: GraphData,
  nodeId: string,
  types?: EdgeType[],
): GraphEdge[] {
  return graph.edges.filter(
    (e) => e.to === nodeId && (!types || types.includes(e.type)),
  )
}

function stepEdges(graph: GraphData, nodeId: string): GraphEdge[] {
  return getIncoming(graph, nodeId, STEP_TYPES)
}

function checkParent(
  graph: GraphData,
  nodeId: string,
  mastery: Record<string, MasteryState>,
): ParentEligibility {
  const parent = graph.nodes.find((n) => n.id === nodeId)
  if (!parent) {
    return { eligible: false, missing: [], skipped: [], reason: 'not_found' }
  }
  if (!parent.childrenLoaded) {
    return { eligible: false, missing: [], skipped: [], reason: 'not_loaded' }
  }
  if (INELIGIBLE_STATUSES.has(parent.status)) {
    return {
      eligible: false,
      missing: [],
      skipped: [],
      reason: 'ineligible_status',
    }
  }
  const steps = stepEdges(graph, nodeId)
  if (steps.length === 0) {
    return { eligible: false, missing: [], skipped: [], reason: 'no_steps' }
  }
  const missing: GraphNode[] = []
  const skipped: GraphNode[] = []
  for (const edge of steps) {
    const child = graph.nodes.find((n) => n.id === edge.from)
    if (!child) continue
    if (mastery[child.id] === 'known') continue
    missing.push(child)
    if (mastery[child.id] === 'skip') skipped.push(child)
  }
  return {
    eligible: missing.length === 0,
    missing,
    skipped,
    reason: missing.length === 0 ? 'ok' : 'missing_prereqs',
  }
}

export function isParentEligible(
  graph: GraphData,
  nodeId: string,
  mastery: Record<string, MasteryState>,
  derived: DerivationState = {},
): ParentEligibility {
  if (derived[nodeId]) {
    return { eligible: false, missing: [], skipped: [], reason: 'derived' }
  }
  return checkParent(graph, nodeId, mastery)
}

export function isParentComplete(
  graph: GraphData,
  nodeId: string,
  edgeChecks: EdgeCheckState,
): boolean {
  const steps = stepEdges(graph, nodeId)
  return steps.length > 0 && steps.every((e) => edgeChecks[e.id] === true)
}

export interface ParentSteps {
  requiredSteps: GraphEdge[]
  supportSteps: GraphEdge[]
  contradictions: GraphEdge[]
}

export function getSteps(graph: GraphData, nodeId: string): ParentSteps {
  const incoming = getIncoming(graph, nodeId)
  return {
    requiredSteps: incoming.filter((e) => e.type === 'requires'),
    supportSteps: incoming.filter((e) => e.type === 'supports'),
    contradictions: incoming.filter((e) => e.type === 'contradicts'),
  }
}

export interface FinalChain {
  nodes: GraphNode[]
  edges: GraphEdge[]
  contradictions: GraphEdge[]
}

export function getFinalChain(
  graph: GraphData,
  derived: DerivationState,
): FinalChain {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]))
  const derivedIds = new Set(
    graph.nodes.filter((n) => derived[n.id] === true).map((n) => n.id),
  )
  const incoming = new Map<string, string[]>()
  for (const edge of graph.edges) {
    if (edge.type !== 'requires' && edge.type !== 'supports') continue
    if (!derivedIds.has(edge.to)) continue
    const list = incoming.get(edge.to) ?? []
    list.push(edge.from)
    incoming.set(edge.to, list)
  }

  const nodes: GraphNode[] = []
  const seen = new Set<string>()
  const pushNode = (id: string) => {
    if (seen.has(id)) return
    seen.add(id)
    const node = byId.get(id)
    if (node) nodes.push(node)
  }
  const visit = (id: string) => {
    if (seen.has(id)) return
    seen.add(id)
    for (const child of incoming.get(id) ?? []) {
      if (derivedIds.has(child)) visit(child)
      else pushNode(child)
    }
    const node = byId.get(id)
    if (node) nodes.push(node)
  }
  const goal = graph.nodes.find((n) => n.type === 'goal')
  if (goal && derivedIds.has(goal.id)) visit(goal.id)
  for (const node of graph.nodes) {
    if (derivedIds.has(node.id)) visit(node.id)
  }

  const index = new Map(nodes.map((n, i) => [n.id, i]))
  const edges = graph.edges
    .filter(
      (e) =>
        (e.type === 'requires' || e.type === 'supports') &&
        derivedIds.has(e.to) &&
        seen.has(e.from),
    )
    .sort(
      (a, b) =>
        (index.get(a.to) ?? 0) - (index.get(b.to) ?? 0) ||
        (index.get(a.from) ?? 0) - (index.get(b.from) ?? 0),
    )
  const contradictions = graph.edges.filter(
    (e) => e.type === 'contradicts' && derivedIds.has(e.to),
  )

  return { nodes, edges, contradictions }
}

export interface RecomputeResult {
  derived: DerivationState
  mastery: Record<string, MasteryState>
  changed: boolean
}

export function recomputeDerived(
  graph: GraphData,
  mastery: Record<string, MasteryState>,
  derived: DerivationState,
  edgeChecks: EdgeCheckState,
): RecomputeResult {
  const nextDerived = { ...derived }
  const nextMastery = { ...mastery }
  let changed = false
  let loop = true
  while (loop) {
    loop = false
    for (const node of graph.nodes) {
      if (nextDerived[node.id] !== true) continue
      const eligibility = checkParent(graph, node.id, nextMastery)
      if (
        eligibility.eligible &&
        isParentComplete(graph, node.id, edgeChecks)
      ) {
        continue
      }
      nextDerived[node.id] = false
      if (nextMastery[node.id] === 'known') nextMastery[node.id] = 'unknown'
      changed = true
      loop = true
    }
  }
  return { derived: nextDerived, mastery: nextMastery, changed }
}

export function deriveReadyParents(
  graph: GraphData,
  mastery: Record<string, MasteryState>,
  derived: DerivationState,
  edgeChecks: EdgeCheckState,
): RecomputeResult {
  const recomputed = recomputeDerived(graph, mastery, derived, edgeChecks)
  const nextDerived = recomputed.derived
  const nextMastery = recomputed.mastery
  let changed = recomputed.changed
  let loop = true
  while (loop) {
    loop = false
    for (const node of graph.nodes) {
      if (nextDerived[node.id] === true) continue
      if (nextMastery[node.id] === 'skip') continue
      const eligibility = checkParent(graph, node.id, nextMastery)
      if (
        !eligibility.eligible ||
        !isParentComplete(graph, node.id, edgeChecks)
      ) {
        continue
      }
      nextDerived[node.id] = true
      nextMastery[node.id] = 'known'
      changed = true
      loop = true
    }
  }
  return { derived: nextDerived, mastery: nextMastery, changed }
}