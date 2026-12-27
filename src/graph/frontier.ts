import { isFrameRelation, isPrerequisiteEdge } from '../../functions/app/contract.ts'
import { validateGraph } from '../../functions/app/validateGraph.ts'
import { canDeriveEdge, canToggleStep } from './derivation.ts'
import type { GraphData, GraphEdge, GraphNode } from '../types/graph'

type Flags = Readonly<Record<string, boolean>>
export interface LearningProjection {
  mastery?: Readonly<Record<string, GraphNode['mastery']>>
  derived?: Flags
  edgeChecks?: Flags
  contradictionAcks?: Flags
  failedIds?: ReadonlySet<string>
}

export interface PlanRelation {
  edge: GraphEdge
  from: GraphNode
  to: GraphNode
  kind: 'frame' | 'learning' | 'context'
  verification: 'verified' | 'partial' | 'unchecked' | 'external' | 'unsupported'
  checkable: boolean
  toggleable: boolean
  checked: boolean
  acknowledged: boolean
}

export interface PlanRow {
  node: GraphNode
  mastery: GraphNode['mastery']
  derived: boolean
  depth: number
  incoming: PlanRelation[]
  outgoing: PlanRelation[]
  blockers: GraphNode[]
  issue: 'clarify' | 'retry' | 'missing' | null
  canTrace: boolean
}

export interface Frontier {
  goal: PlanRow
  now: PlanRow[]
  next: PlanRow[]
  later: PlanRow[]
  pending: PlanRow[]
  satisfied: PlanRow[]
  inactive: PlanRow[]
  evidence: PlanRow[]
  orderedIds: string[]
  emptyReason: 'satisfied' | 'direct' | 'pending' | 'checks' | PlanRow['issue']
}

const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0
const titleKey = (n: GraphNode) => n.title.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
const satisfied = (row: PlanRow) => row.mastery === 'known' || row.mastery === 'skip'

export function effectiveMastery(node: GraphNode, state: LearningProjection): GraphNode['mastery'] {
  const manual = state.mastery && Object.hasOwn(state.mastery, node.id)
    ? state.mastery[node.id] : node.mastery
  return state.derived?.[node.id] === true && manual !== 'skip' ? 'known' : manual
}

function verification({ external, source }: GraphNode): PlanRelation['verification'] {
  if (external) return 'external'
  if (source?.support === 'partial') return 'partial'
  if (source?.support === 'no') return 'unsupported'
  if (source?.support === 'unchecked' || source?.verified === false) return 'unchecked'
  return source?.verified || source?.support === 'yes' ? 'verified' : 'unchecked'
}

function issueFor(row: PlanRow, state: LearningProjection): PlanRow['issue'] {
  const n = row.node
  if (state.failedIds?.has(n.id) || n.externalExplainError) return 'retry'
  if (n.status === 'ill_structured') return 'clarify'
  // A generated goal is an anchor without its own quote. Its prerequisites supply the material.
  if (n.type === 'goal' && row.incoming.some(r => r.kind === 'learning')) return null
  if (n.external ? n.oneLine.trim() : n.source?.quote.trim()) return null
  if (row.incoming.some(r => r.kind === 'frame' && (r.from.oneLine.trim() || r.from.source?.quote.trim()))) return null
  return 'missing'
}

export function selectFrontier(graph: GraphData, state: LearningProjection = {}): Frontier {
  const order = validateGraph(graph).reverse()
  const rows = new Map<string, PlanRow>()
  for (const node of graph.nodes) {
    const derived = state.derived?.[node.id] === true
    rows.set(node.id, {
      node, derived, mastery: effectiveMastery(node, state),
      depth: -1, incoming: [], outgoing: [], blockers: [], issue: null, canTrace: false,
    })
  }
  const nodeMap = new Map(graph.nodes.map(n => [n.id, n]))
  const masteryMap = Object.fromEntries([...rows].map(([id, row]) => [id, row.mastery]))
  const checks = state.edgeChecks ?? {}
  for (const edge of [...graph.edges].sort((a, b) => compare(a.id, b.id))) {
    const source = rows.get(edge.from)!
    const target = rows.get(edge.to)!
    const from = source.node
    const to = target.node
    const frame = isFrameRelation(edge, from, to)
    const checkable = canDeriveEdge(edge, nodeMap)
    const relation: PlanRelation = {
      edge, from, to, verification: verification(from),
      kind: frame ? 'frame' : isPrerequisiteEdge(edge, from, to) ? 'learning' : 'context',
      checkable,
      toggleable: checkable && canToggleStep(edge, masteryMap, checks),
      checked: state.edgeChecks?.[edge.id] === true,
      acknowledged: state.contradictionAcks?.[edge.id] === true,
    }
    source.outgoing.push(relation)
    target.incoming.push(relation)
  }

  // Static depth survives mastery changes. Demand only propagates through open paths.
  const goal = rows.get(order[0])!
  goal.depth = 0
  const active = new Set([goal])
  for (const id of order) {
    const row = rows.get(id)!
    if (row.depth < 0) continue
    row.issue = issueFor(row, state)
    const blockers = new Set<GraphNode>()
    for (const { kind, from } of row.incoming) {
      if (kind !== 'learning') continue
      const child = rows.get(from.id)!
      child.depth = Math.max(child.depth, row.depth + 1)
      if (!satisfied(child)) blockers.add(from)
      if (active.has(row) && !satisfied(row)) active.add(child)
    }
    row.blockers = [...blockers]
    row.canTrace = !row.issue && !row.node.external && !row.node.childrenLoaded &&
      row.node.status === 'structured' && !row.blockers.length && !satisfied(row)
  }

  const plan: Frontier = {
    goal, now: [], next: [], later: [], pending: [], satisfied: [], inactive: [],
    evidence: [], orderedIds: [], emptyReason: null,
  }
  const blocked: PlanRow[] = []
  const sorted = [...rows.values()].sort((a, b) =>
    b.depth - a.depth || Number(!!b.node.main) - Number(!!a.node.main) ||
    b.node.confidence - a.node.confidence || compare(titleKey(a.node), titleKey(b.node)) ||
    compare(a.node.id, b.node.id))
  for (const row of sorted) {
    if (row === goal) continue
    if (row.depth < 0) plan.evidence.push(row)
    else if (satisfied(row)) plan.satisfied.push(row)
    else if (!active.has(row)) plan.inactive.push(row)
    else if (row.issue) plan.pending.push(row)
    else if (!row.blockers.length) plan.now.push(row)
    else blocked.push(row)
  }
  const ready = new Set(plan.now.map(r => r.node))
  for (const row of blocked) {
    const group = row.blockers.every(n => ready.has(n)) ? plan.next : plan.later
    group.push(row)
  }
  plan.orderedIds = [...plan.now, ...plan.next, ...plan.later].map(r => r.node.id)
  if (!plan.orderedIds.length) {
    if (satisfied(goal)) plan.emptyReason = 'satisfied'
    else if (goal.issue === 'retry' || goal.issue === 'clarify') plan.emptyReason = goal.issue
    else if (plan.pending.length) plan.emptyReason = plan.pending.every(row => row.issue === 'missing') ? 'missing' : 'pending'
    else if (goal.incoming.some(r => r.checkable && !r.checked ||
      r.kind !== 'frame' && r.edge.type === 'contradicts' && !r.acknowledged)) plan.emptyReason = 'checks'
    else plan.emptyReason = goal.issue ? 'missing' : 'direct'
  }
  return plan
}
