import {
  INITIAL_NODE_CAP, MAX_TOP_UPS, MAX_EXTERNAL_DEPTH, MAX_EXTERNAL_TOTAL, MAX_FOCUS_CHARS,
  type ExpandInput, type ExpandResponse, type Lens,
} from '../../functions/app/contract.ts'
import { GraphValidationError } from '../../functions/app/validateGraph.ts'
import { depthFromGoal, externalDepths, nextTopUp } from '../graph/state/depth.ts'
import { buildRequest } from '../graph/state/expand.ts'
import { canDeriveEdge } from '../graph/derivation.ts'
import { merge } from '../graph/state/merge.ts'
import type { GraphData, GraphEdge, GraphNode, MicroData } from '../types/graph.ts'
import type { expandNode, fetchFigures } from '../lib/api.ts'
import { availableActions } from './availableActions.ts'

type Checks = Record<string, boolean>
interface Learning {
  mastery: Record<string, GraphNode['mastery']>
  derived: Checks
  edgeChecks: Checks
  contradictionAcks: Checks
}
interface Present extends Learning { graph: GraphData | null }
interface Intent {
  parent: string
  mode: 'children' | 'plan'
  strict: boolean
  lens: Lens
  focus?: string
  explain?: boolean
  tried: string[]
  remainingTopUps: number
}
type Stage = 'planning' | 'toppingUp' | 'expanding'
interface Step {
  stage: Stage
  intent: Intent
  request?: ExpandInput
}
interface Identity { generation: number; token: number }
interface Initial { graph: GraphData; url?: string; strict: boolean }
type Operation = Identity & (
  | { status: 'idle' }
  | { status: 'fetchingFigures' | Stage; intent: Intent }
  | ({ status: 'failed'; error: unknown } & Step)
)
type Stop = NonNullable<ReturnType<typeof nextTopUp>['reason']>
export interface Workspace extends Present {
  mode: 'sample' | 'live'
  strict: boolean
  operation: Operation
  report: { depth: number; reason: Stop | 'failed' | 'interrupted'; tried: string[] } | null
  drafts: Record<string, string>
  canUndo: boolean
}

export type Outcome = ReturnType<typeof merge> & {
  status: ExpandResponse['status']
  childrenCount: number
  pruned: number
  externalFallback?: 'empty'
}
interface Transport { expandNode: typeof expandNode; fetchFigures: typeof fetchFigures }

function fresh(graph: GraphData | null): Present {
  return {
    graph, mastery: Object.fromEntries(graph?.nodes.map(n => [n.id, n.mastery]) ?? []),
    derived: {}, edgeChecks: {}, contradictionAcks: {},
  }
}

function snapshot({ graph, mastery, derived, edgeChecks, contradictionAcks }: Present): Present {
  return { graph, mastery, derived, edgeChecks, contradictionAcks }
}

type CheckKey = 'edgeChecks' | 'contradictionAcks'

function acceptsCheck(key: CheckKey, edge: GraphEdge | undefined, nodes: Map<string, GraphNode>) {
  if (!edge) return false
  return key === 'contradictionAcks' ? edge.type === 'contradicts' : canDeriveEdge(edge, nodes)
}

/** @internal A parent status change can invalidate a step without changing the edge. */
export function retainChecks(
  graph: GraphData | null, state: Pick<Learning, CheckKey>, changed: readonly string[] = [],
) {
  const nodes = new Map(graph?.nodes.map(n => [n.id, n]))
  const edges = new Map(graph?.edges.map(e => [e.id, e]))
  for (const id of changed) edges.delete(id)
  function retain(key: CheckKey) {
    return Object.fromEntries(Object.entries(state[key]).filter(([id]) => acceptsCheck(key, edges.get(id), nodes)))
  }
  return { edgeChecks: retain('edgeChecks'), contradictionAcks: retain('contradictionAcks') }
}

function applyBatch(present: Present, step: Step, response: ExpandResponse) {
  const graph = present.graph!
  const { intent, stage } = step
  const result = merge(graph, response, {
    mode: intent.mode, allowExternal: !intent.strict,
    remaining: stage === 'expanding' ? undefined : INITIAL_NODE_CAP - graph.nodes.length,
  })
  if (intent.explain) {
    const error = !response.children.length || response.externalFallback === 'empty'
      ? response.stopReason || 'The model did not return a usable external explanation.' : undefined
    result.graph.nodes = result.graph.nodes.map(node =>
      node.id === intent.parent ? { ...node, externalExplainError: error } : node)
  }
  const next: Present = {
    graph: result.graph,
    mastery: { ...present.mastery, ...Object.fromEntries(result.added.map(n => [n.id, n.mastery])) },
    ...retainChecks(result.graph, present, result.changedEdges),
    derived: present.derived,
  }
  return { next, result }
}

export function createController(
  api: Transport,
  onManual?: (result: Outcome, intent: Intent) => void,
  onFigures?: (count: number | null) => void,
) {
  let generation = 0
  let token = 0
  let text = ''
  let baseline: GraphData | null = null
  let history: Present[] = []
  let active: {
    abort: AbortController
    promise: Promise<void>
    initial?: Initial
  } | undefined
  const idle = (): Operation => ({ generation, token, status: 'idle' })
  let state: Workspace = {
    ...fresh(null), mode: 'live', strict: false, operation: idle(), drafts: {}, report: null, canUndo: false,
  }
  const listeners = new Set<() => void>()
  function publish(patch: Partial<Workspace>) {
    state = { ...state, ...patch, canUndo: !!history.length }
    listeners.forEach(fn => fn())
  }
  function interrupt() {
    generation++
    const previous = active
    active = undefined
    previous?.abort.abort()
  }
  function open(graph: GraphData | null, body: string, strict = false, mode: Workspace['mode'] = 'live', saved?: Learning) {
    interrupt()
    text = body
    baseline = graph
    history = []
    const present = saved ? snapshot({ ...saved, graph, ...retainChecks(graph, saved) }) : fresh(graph)
    publish({ ...present, mode, strict, operation: idle(), drafts: {}, report: null })
  }
  function remember() {
    history = [...history.slice(-19), snapshot(state)]
  }
  function mark(id: string, value: GraphNode['mastery']) {
    remember()
    const derived = { ...state.derived }
    delete derived[id]
    publish({ mastery: { ...state.mastery, [id]: value }, derived })
  }
  function toggle(key: CheckKey, id: string) {
    const graph = state.graph
    if (!graph) return
    const edge = graph.edges.find(e => e.id === id)
    if (!acceptsCheck(key, edge, new Map(graph.nodes.map(n => [n.id, n])))) return
    remember()
    const checks = { ...state[key] }
    if (checks[id]) delete checks[id]
    else checks[id] = true
    publish({ [key]: checks })
  }
  function setMicro(id: string, micro?: MicroData) {
    const graph = state.graph
    if (!graph) return
    remember()
    publish({ graph: { ...graph, nodes: graph.nodes.map(n => n.id === id ? { ...n, micro } : n) } })
  }
  function interruptedReport() {
    const op = state.operation
    if (op.status !== 'planning' && op.status !== 'fetchingFigures' && op.status !== 'toppingUp') return state.report
    return {
      depth: Math.max(...depthFromGoal(baseline!).values()), reason: 'interrupted' as const, tried: op.intent.tried,
    }
  }
  function undo() {
    interrupt()
    const report = state.operation.status === 'failed' ? null : interruptedReport()
    publish({ ...history.pop(), operation: idle(), report })
  }
  function reset() {
    interrupt()
    history = []
    const report = state.operation.status === 'failed' ? null : interruptedReport()
    publish({ ...fresh(baseline), drafts: {}, operation: idle(), report })
  }

  function makeRequest({ stage, intent }: Step) {
    const graph = state.graph!
    const request = buildRequest(graph, intent.parent, text, !intent.strict, {
      ...intent, remaining: stage === 'expanding' ? undefined : INITIAL_NODE_CAP - graph.nodes.length,
    })
    const depths = externalDepths(graph)
    if ((request.externalUsed ?? 0) > MAX_EXTERNAL_TOTAL ||
        graph.nodes.some(n => Math.max(depths.get(n.id) ?? 0, n.externalDepth ?? 0) > MAX_EXTERNAL_DEPTH)) {
      throw new GraphValidationError('budget')
    }
    request.externalDepth = depths.get(intent.parent)
    return request
  }

  function run(first: Step, initial?: Initial) {
    const url = initial?.url
    const identity = { generation, token: ++token }
    const current = () => identity.generation === generation && identity.token === token
    const abort = new AbortController()
    let step = first
    async function execute() {
      try {
        if (url) {
          publish({ operation: { ...identity, status: 'fetchingFigures', intent: step.intent } })
          if (!current()) return
          try {
            const { figures } = await api.fetchFigures(url, abort.signal)
            if (!current()) return
            baseline = { ...baseline!, figures }
            history = history.map(p => ({ ...p, graph: { ...p.graph!, figures } }))
            publish({ graph: { ...state.graph!, figures } })
            if (current()) onFigures?.(figures.length)
          } catch {
            // Figures are optional. Only the same session may fall back to a plan.
            if (!current()) return
            onFigures?.(null)
          }
        }
        while (current()) {
          const { stage, intent } = step
          publish({ operation: { ...identity, status: stage, intent } })
          if (!current()) return
          step.request ??= makeRequest(step)
          const response = await api.expandNode(step.request, abort.signal)
          if (!current()) return
          const { next, result } = applyBatch(state, step, response)
          if (stage === 'expanding') {
            remember()
            const drafts = { ...state.drafts }
            if (intent.focus && drafts[intent.parent]?.trim() === intent.focus) delete drafts[intent.parent]
            publish({ ...next, drafts, report: null })
            const v = response.verification
            if (current()) onManual?.({
              pruned: v ? v.substringDropped + v.semanticDropped + v.budgetSkipped : 0,
              ...result, status: response.status, childrenCount: response.children.length,
              externalFallback: response.externalFallback,
            }, intent)
            return
          }
          // Initial batches advance every checkpoint without undoing intervening edits.
          const nextBaseline = baseline === state.graph ? result.graph : applyBatch(fresh(baseline), step, response).next.graph
          const past = history.map(p => applyBatch(p, step, response).next)
          const graph = result.graph
          const decision = nextTopUp(
            graph, INITIAL_NODE_CAP - graph.nodes.length, new Set(intent.tried), next.mastery,
          )
          baseline = nextBaseline
          history = past
          if (!decision.node) {
            publish({ ...next, report: {
              depth: Math.max(...depthFromGoal(graph).values()), reason: decision.reason, tried: intent.tried,
            } })
            return
          }
          const parent = decision.node.id
          step = {
            stage: 'toppingUp',
            intent: {
              ...intent, parent, mode: 'children', tried: [...intent.tried, parent],
              remainingTopUps: intent.remainingTopUps - 1,
            },
          }
          publish({ ...next, report: null })
        }
      } catch (error) {
        if (!current()) return
        publish({
          operation: { ...identity, ...step, status: 'failed', error },
          report: step.stage === 'expanding' ? state.report : {
            depth: Math.max(...depthFromGoal(state.graph!).values()), reason: 'failed', tried: step.intent.tried,
          },
        })
      } finally {
        if (current()) {
          active = undefined
          if (state.operation.status !== 'failed') publish({ operation: idle() })
        }
      }
    }
    const flight = { abort, initial, promise: Promise.resolve() }
    active = flight
    flight.promise = execute()
    return flight.promise
  }

  function start(graph: GraphData, body: string, strict: boolean, url?: string) {
    const source = url?.trim()
    if (active?.initial?.graph === graph && body === text &&
        active.initial.strict === strict && active.initial.url === source) return active.promise
    open(graph, body, strict)
    return run({
      stage: 'planning',
      intent: { parent: 'goal', lens: graph.lens, mode: 'plan', strict, tried: [], remainingTopUps: MAX_TOP_UPS },
    }, { graph, url: source, strict })
  }
  function expand(parent: string, options: { lens?: Lens; focus?: string } = {}) {
    const focus = options.focus?.trim() || undefined
    if (focus && focus.length > MAX_FOCUS_CHARS) return 'unavailable'
    const lens = options.lens ?? state.graph?.lens
    const op = state.operation
    if (active) {
      return op.status === 'expanding' && op.intent.parent === parent &&
        op.intent.focus === focus && op.intent.lens === lens && op.intent.strict === state.strict
        ? active.promise : 'busy'
    }
    const actions = availableActions(state, parent)
    const refine = options.lens && actions.canRefine
    if (!lens || !(focus ? actions.canFocus || refine : actions.canExpand || actions.canExplain || refine)) {
      return 'unavailable'
    }
    return run({
      stage: 'expanding',
      intent: {
        parent, focus, lens, mode: 'children', explain: !focus && actions.canExplain,
        strict: state.strict, tried: [], remainingTopUps: 0,
      },
    })
  }
  function retry() {
    const op = state.operation
    if (op.status === 'failed') return run({ stage: op.stage, request: op.request, intent: op.intent })
    return active?.promise
  }
  return {
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    getSnapshot: () => state,
    open, start, expand, retry, undo, reset, mark, toggle, setMicro,
    leave: () => open(null, ''),
    setStrict: (strict: boolean) => publish({ strict }),
    draft: (id: string, value: string) => publish({ drafts: { ...state.drafts, [id]: value } }),
    project: (from: Workspace, learning: Pick<Learning, 'mastery' | 'derived'>) => {
      if (state.graph === from.graph && state.mastery === from.mastery &&
          state.derived === from.derived && state.edgeChecks === from.edgeChecks) publish(learning)
    },
  }
}
