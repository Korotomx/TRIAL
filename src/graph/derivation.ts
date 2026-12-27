import { isDerivationEdge } from '../../functions/app/contract.ts'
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
    | 'skipped'
    | 'learning'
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

/** Loading metadata describes what was attempted, independently of proof readiness. */
export function expansionState(graph: GraphData, node: GraphNode) {
  if (node.frame) return 'explanation'
  const incoming = graph.edges.some(edge => edge.to === node.id)
  if (node.childrenLoaded) return incoming ? 'expanded' : 'empty'
  return incoming ? 'partial' : 'unattempted'
}

export function canDeriveEdge(edge: GraphEdge, nodes: Map<string, GraphNode>) {
  const parent = nodes.get(edge.to)
  const child = nodes.get(edge.from)
  return !!parent && !!child && isDerivationEdge(edge, child, parent) &&
    !(parent.status === 'insufficient_source' && edge.type === 'supports' && !edge.required)
}

function stepEdges(graph: GraphData, nodeId: string): GraphEdge[] {
  const nodes = new Map(graph.nodes.map(n => [n.id, n]))
  return getIncoming(graph, nodeId).filter(edge => canDeriveEdge(edge, nodes))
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
  if (mastery[nodeId] === 'skip') {
    return { eligible: false, missing: [], skipped: [], reason: 'skipped' }
  }
  if (mastery[nodeId] === 'learning') {
    return { eligible: false, missing: [], skipped: [], reason: 'learning' }
  }
  if (parent.frame || INELIGIBLE_STATUSES.has(parent.status)) {
    return {
      eligible: false,
      missing: [],
      skipped: [],
      reason: 'ineligible_status',
    }
  }
  const steps = stepEdges(graph, nodeId)
  if (steps.length === 0) {
    // A plan may already supply the steps before this node's own expansion.
    const attempted = expansionState(graph, parent) !== 'unattempted'
    return { eligible: false, missing: [], skipped: [], reason: attempted ? 'no_steps' : 'not_loaded' }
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

/** An existing confirmation can always be withdrawn, even on a skipped path. */
export function canToggleStep(edge: GraphEdge, mastery: Mastery, checks: EdgeCheckState) {
  return checks[edge.id] === true || (mastery[edge.from] === 'known' && mastery[edge.to] !== 'skip')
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
  const incoming = stepEdges(graph, nodeId)
  return {
    requiredSteps: incoming.filter((e) => e.type === 'requires'),
    supportSteps: incoming.filter((e) => e.type === 'supports'),
    contradictions: getIncoming(graph, nodeId, ['contradicts']),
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
    graph.nodes.filter((n) => !n.frame && derived[n.id] === true).map((n) => n.id),
  )
  const incoming = new Map<string, string[]>()
  for (const edge of graph.edges) {
    if (!canDeriveEdge(edge, byId)) continue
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
        canDeriveEdge(e, byId) &&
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

type Mastery = Record<string, MasteryState>

/** Compute from manual seeds only. Unproved cycles cannot bootstrap each other. */
export function projectMastery(graph: GraphData, manual: Mastery, checks: EdgeCheckState) {
  const mastery: Mastery = {}
  const derived: DerivationState = {}
  const byId = new Map(graph.nodes.map(n => [n.id, n]))
  const remaining = new Map<string, number>()
  const outgoing = new Map<string, string[]>()
  const known: string[] = []
  for (const node of graph.nodes) {
    mastery[node.id] = manual[node.id] ?? 'unknown'
    if (mastery[node.id] === 'known') known.push(node.id)
  }
  for (const edge of graph.edges) {
    const parent = byId.get(edge.to)
    if (!parent || !canDeriveEdge(edge, byId) || INELIGIBLE_STATUSES.has(parent.status)) continue
    remaining.set(edge.to, (remaining.get(edge.to) ?? 0) + 1)
    if (checks[edge.id] !== true) continue
    const parents = outgoing.get(edge.from) ?? []
    parents.push(edge.to)
    outgoing.set(edge.from, parents)
  }
  for (const child of known) {
    for (const parent of outgoing.get(child) ?? []) {
      if (mastery[parent] !== 'unknown') continue
      const count = remaining.get(parent)! - 1
      remaining.set(parent, count)
      if (count !== 0) continue
      mastery[parent] = 'known'
      derived[parent] = true
      known.push(parent)
    }
  }
  return { mastery, derived }
}

/** Legacy snapshots store effective mastery. Strip derived marks before replay. */
export function manualFromProjection(mastery: Mastery, derived: DerivationState): Mastery {
  const manual = { ...mastery }
  for (const id of Object.keys(derived)) {
    if (derived[id] && manual[id] === 'known') delete manual[id]
  }
  return manual
}

function replay(graph: GraphData, mastery: Mastery, derived: DerivationState,
  checks: EdgeCheckState, revokeOnly: boolean): RecomputeResult {
  const proof = revokeOnly
    ? { ...graph, edges: graph.edges.filter(e => derived[e.to]) } : graph
  const next = projectMastery(proof, manualFromProjection(mastery, derived), checks)
  let changed = false
  for (const { id } of graph.nodes) {
    if (derived[id] && !next.derived[id]) next.derived[id] = false
    if (!!derived[id] !== !!next.derived[id] || (mastery[id] ?? 'unknown') !== next.mastery[id]) changed = true
  }
  return { ...next, changed }
}

/** Revoke invalid proofs in an effective snapshot, without deriving new parents. */
export function recomputeDerived(graph: GraphData, mastery: Mastery,
  derived: DerivationState, edgeChecks: EdgeCheckState): RecomputeResult {
  return replay(graph, mastery, derived, edgeChecks, true)
}

/** Refresh an effective snapshot, including newly completed proofs. */
export function deriveReadyParents(graph: GraphData, mastery: Mastery,
  derived: DerivationState, edgeChecks: EdgeCheckState): RecomputeResult {
  return replay(graph, mastery, derived, edgeChecks, false)
}
