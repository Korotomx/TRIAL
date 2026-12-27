import {
  includes, isConfidence, isCount, isExternalSource, isMicroData, isNonEmptyString,
  isRecord, LENSES, MAX_PAPER_CHARS, MAX_TARGET_CHARS, NODE_TYPES, STATUSES,
  SUPPORT_VALUES, withinLimit,
} from '../../functions/app/contract.ts'
import { validateGraph } from '../../functions/app/validateGraph.ts'
import { deriveReadyParents, getSteps } from '../graph/derivation.ts'
import type { GraphData, GraphNode, Lens } from '../types/graph.ts'
import { sameDocument, workspaceRepository, type WorkspaceSession } from '../state/repository.ts'

type Mastery = Record<string, GraphNode['mastery']>
type Flags = Record<string, boolean>
export interface LearningState {
  graph: GraphData
  manualMastery: Mastery
  edgeChecks: Flags
  contradictionAcks: Flags
}

export interface WorkspaceDraft {
  graphMode: 'sample' | 'live'
  paperText: string
  initial: GraphData
  present: LearningState
  strictSource: boolean
  onlyMainline: boolean
}

export interface SnapshotMeta {
  version: 1 | 2
  key: string
  graphMode: WorkspaceDraft['graphMode']
  digest: string
  target: string
  lens: Lens
  title: string
  nodeCount: number
  updatedAt: number
}

// Read model. effective mastery and derived are recomputed, never authoritative on disk.
export interface WorkspaceSnapshot extends WorkspaceDraft {
  version: 1 | 2
  key: string
  updatedAt: number
  mastery: Mastery
  derived: Flags
}

const PREFIX = 'prereq:v1:'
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

function check(condition: unknown): asserts condition {
  if (!condition) throw new Error('Invalid workspace')
}

const masteryValues = ['unknown', 'known', 'learning', 'skip'] as const

function validNode(n: unknown) {
  if (!isRecord(n) || !includes(NODE_TYPES, n.type) || !includes(STATUSES, n.status) ||
    !isConfidence(n.confidence) || !isNonEmptyString(n.title) ||
    typeof n.oneLine !== 'string' || typeof n.whyNeeded !== 'string' ||
    typeof n.childrenLoaded !== 'boolean') return false
  const s = n.source
  if (s !== null && !(isRecord(s) && isNonEmptyString(s.docId) && typeof s.quote === 'string' &&
    (s.section === undefined || typeof s.section === 'string') &&
    (s.page === undefined || isCount(s.page)) &&
    (s.verified === undefined || typeof s.verified === 'boolean') &&
    (s.support === undefined || includes(SUPPORT_VALUES, s.support)) &&
    (s.supportReason === undefined || typeof s.supportReason === 'string'))) return false
  return (n.mastery === undefined || includes(masteryValues, n.mastery)) &&
    [n.main, n.frame, n.external, n.illustrative, n.externalOnly, n.derived]
      .every(v => v === undefined || typeof v === 'boolean') &&
    [n.stopReason, n.externalExplainError, n.sourceNote].every(v => v === undefined || typeof v === 'string') &&
    (n.effortMin === undefined || Number.isFinite(n.effortMin)) &&
    (n.externalDepth === undefined || isCount(n.externalDepth)) &&
    (n.externalSources === undefined || (Array.isArray(n.externalSources) && n.externalSources.every(isExternalSource))) &&
    (n.micro === undefined || isMicroData(n.micro)) &&
    (n.lenses === undefined || (Array.isArray(n.lenses) && n.lenses.every(l => includes(LENSES, l)))) &&
    (n.questions === undefined || (Array.isArray(n.questions) && n.questions.every(isNonEmptyString)))
}

function checkGraph(g: unknown, target: string): asserts g is GraphData {
  check(isRecord(g) && g.target === target && includes(LENSES, g.lens) &&
    Array.isArray(g.nodes) && g.nodes.every(validNode) && Array.isArray(g.edges))
  check(g.figures === undefined || (Array.isArray(g.figures) && g.figures.every(f =>
    isRecord(f) && isNonEmptyString(f.id) && isNonEmptyString(f.url) && typeof f.caption === 'string')))
  validateGraph({ nodes: g.nodes, edges: g.edges })
}

function marks<T>(value: unknown, ids: Set<string>, valid: (mark: unknown) => boolean) {
  check(isRecord(value))
  for (const [id, mark] of Object.entries(value)) check(ids.has(id) && valid(mark))
  return value as Record<string, T>
}

function flags(value: unknown, ids: Set<string>) {
  return marks<boolean>(value, ids, mark => typeof mark === 'boolean')
}

function learning(graph: GraphData, data: Record<string, unknown>, legacy: boolean): LearningState {
  const nodes = new Set(graph.nodes.map(n => n.id))
  const steps = new Set<string>()
  const counters = new Set<string>()
  for (const id of nodes) {
    const { requiredSteps, supportSteps, contradictions } = getSteps(graph, id)
    for (const edge of [...requiredSteps, ...supportSteps]) steps.add(edge.id)
    for (const edge of contradictions) counters.add(edge.id)
  }
  const optional = (value: unknown) => legacy && value === undefined ? {} : value
  const edgeChecks = flags(optional(data.edgeChecks), steps)
  const contradictionAcks = flags(optional(data.contradictionAcks), counters)
  const manualMastery = marks<GraphNode['mastery']>(legacy ? optional(data.mastery) : data.manualMastery,
    nodes, value => includes(masteryValues, value))
  if (legacy) {
    const derived = flags(optional(data.derived), nodes)
    for (const node of graph.nodes) {
      const value = Object.hasOwn(manualMastery, node.id) ? manualMastery[node.id] : node.mastery
      check(includes(masteryValues, value))
      // A cached proof is never imported as a manual assertion.
      const automatic = derived[node.id] ?? node.derived
      check(!automatic || value === 'known')
      manualMastery[node.id] = automatic ? 'unknown' : value
      node.mastery = 'unknown'
      delete node.derived
    }
  }
  return { graph, manualMastery, edgeChecks, contradictionAcks }
}

function read(key: string, raw: string): WorkspaceSnapshot {
  const value: unknown = JSON.parse(raw)
  check(isRecord(value) && value.key === key && isCount(value.updatedAt) &&
    value.updatedAt <= 8.64e15 && withinLimit(value.target, MAX_TARGET_CHARS) &&
    withinLimit(value.paperText, MAX_PAPER_CHARS) && typeof value.strictSource === 'boolean' &&
    typeof value.onlyMainline === 'boolean' && (value.graphMode === 'sample' || value.graphMode === 'live'))
  const { graphMode, target, version, updatedAt, strictSource, onlyMainline, paperText } = value
  const legacy = version === 1
  check(legacy ? key === (graphMode === 'live' ? keyForTarget(target) : keyForSample(target))
    : version === 2 && key.startsWith('prereq:v2:'))
  const data = legacy ? value : value.present
  check(isRecord(data))
  const graph = data.graph
  checkGraph(graph, target)
  check(value.nodeCount === graph.nodes.length)
  let initial = graph
  if (!legacy) {
    checkGraph(value.initial, target)
    initial = value.initial
    check(initial.lens === graph.lens)
    // v2 has exactly one source of truth. Reject persisted projection fields.
    for (const record of [value, data]) {
      check(record.mastery === undefined && record.derived === undefined)
    }
    for (const node of [...graph.nodes, ...initial.nodes]) {
      check(node.derived === undefined && node.mastery === undefined)
      node.mastery = 'unknown'
    }
  }
  const present = learning(graph, data, legacy)
  const { manualMastery, edgeChecks } = present
  const { mastery, derived } = deriveReadyParents(graph, manualMastery, {}, edgeChecks)
  for (const id of Object.keys(derived)) if (manualMastery[id] === 'known') delete derived[id]
  return { key, version: legacy ? 1 : 2, updatedAt, graphMode, strictSource, onlyMainline, paperText,
    initial, present, mastery, derived }
}

// Allow only graph fields, including nested source/figure/micro data. Do not serialize
// arbitrary controller properties, credentials, or the legacy per-node projection.
const graphFields = [
  'target', 'lens', 'nodes', 'edges', 'figures', 'id', 'type', 'title', 'oneLine', 'whyNeeded',
  'source', 'docId', 'page', 'section', 'quote', 'verified', 'support', 'supportReason',
  'external', 'sourceNote', 'externalSources', 'externalDepth', 'illustrative', 'micro',
  'status', 'confidence', 'main', 'frame', 'effortMin', 'childrenLoaded', 'stopReason', 'lenses',
  'questions', 'externalOnly', 'externalExplainError', 'from', 'to', 'warrant', 'required',
  'url', 'caption', 'kind', 'figureId', 'bullets', 'svg', 'trust', 'trustReason', 'reachable', 'checkedAt',
]

function write(key: string, draft: WorkspaceDraft) {
  const { graphMode, paperText, initial, strictSource, onlyMainline } = draft
  const { graph, manualMastery, edgeChecks, contradictionAcks } = draft.present
  const clean = (g: GraphData) => JSON.parse(JSON.stringify(g, graphFields))
  return JSON.stringify({
    version: 2, key, updatedAt: Date.now(), graphMode, paperText, strictSource, onlyMainline,
    nodeCount: graph.nodes.length, target: graph.target, initial: clean(initial),
    present: { graph: clean(graph), manualMastery, edgeChecks, contradictionAcks },
  })
}

/**
 * Canvas integration after 07 (immutable drafts):
 *   const session = workspaces.create() // once per new target, including repeats
 *   const resumed = workspaces.resume(key) // restore snapshot.initial + snapshot.present
 *   resumed?.session.schedule({ graphMode, paperText, initial, present, strictSource, onlyMainline })
 *   workspaces.flush() // before Back / switch / unmount; bindPageHide() returns cleanup
 *   useSyncExternalStore(workspaces.subscribe, workspaces.getStatus) // Retry: workspaces.retry()
 */
export function createRepository(storage = () => window.localStorage, digest = stableHash) {
  function meta(value: WorkspaceSnapshot): SnapshotMeta {
    const { version, key, graphMode, paperText, updatedAt, present: { graph } } = value
    return { version, key, graphMode, digest: digest(paperText), updatedAt,
      target: graph.target, lens: graph.lens, nodeCount: graph.nodes.length,
      title: graph.nodes.find(node => node.type === 'goal')!.title.slice(0, 100) }
  }
  return workspaceRepository(storage, { read, write, meta, digest })
}

export const workspaces = createRepository()

// Temporary adapter for Canvas before 07. Its deterministic key identifies only the
// legacy payload format, never the destination. Picker starts a fresh session even
// for the same candidate; a candidate change inside Canvas also rotates the ID.
export interface PrereqSnapshot extends Omit<WorkspaceDraft, 'initial' | 'present'> {
  version: 1
  key: string
  updatedAt: number
  target: string
  nodeCount: number
  graph: GraphData
  mastery: Mastery
  derived: Flags
  edgeChecks: Flags
  contradictionAcks: Flags
}

let active: { session: WorkspaceSession; draft: WorkspaceDraft } | undefined

export function startWorkspace() {
  workspaces.flush()
  active = undefined
}

export function resumeSnapshot(key: string, confirmed = false): PrereqSnapshot | null {
  const result = workspaces.resume(key, confirmed)
  if (!result) return null
  const { session, snapshot } = result
  active = { session, draft: snapshot }
  const { graphMode, paperText, updatedAt, strictSource, onlyMainline, mastery, derived, present } = snapshot
  const { graph, edgeChecks, contradictionAcks } = present
  return { version: 1, key, target: graph.target, nodeCount: graph.nodes.length, graphMode, paperText,
    updatedAt, strictSource, onlyMainline, graph, mastery, derived, edgeChecks, contradictionAcks }
}

export function saveSnapshot(value: PrereqSnapshot): boolean {
  const { graph, graphMode, paperText, strictSource, onlyMainline, edgeChecks, contradictionAcks } = value
  const prior = active?.draft
  const same = prior && sameDocument({ graphMode, paperText, target: graph.target, lens: graph.lens }, prior)
  const session = same && active ? active.session : workspaces.create()
  const manualMastery = { ...value.mastery }
  for (const [id, derived] of Object.entries(value.derived)) {
    if (derived) manualMastery[id] = same ? prior.present.manualMastery[id] ?? 'unknown' : 'unknown'
  }
  const draft = { graphMode, paperText, strictSource, onlyMainline, initial: same ? prior.initial : graph,
    present: { graph, manualMastery, edgeChecks, contradictionAcks } }
  active = { session, draft }
  return session.save(draft)
}
