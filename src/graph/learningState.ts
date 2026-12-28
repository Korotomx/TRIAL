import { MAX_FOCUS_CHARS } from '../../functions/app/contract.ts'
import { createController, retainChecks, type Workspace } from '../state/controller.ts'
import type { LearningState, WorkspaceDraft } from '../lib/persistence.ts'
import type { GraphData, GraphNode, Lens } from '../types/graph.ts'
import { canToggleStep, getSteps, projectMastery } from './derivation.ts'
import { invalidateChecks } from './state/merge.ts'

type Mark = GraphNode['mastery']
type Saved = Pick<WorkspaceDraft, 'initial' | 'present'>
type Present = Omit<LearningState, 'graph'> & { graph: GraphData | null }
interface Timeline {
  initial: GraphData | null
  present: Present
  past: Present[]
  beforeReset?: Present
}

function empty(graph: GraphData | null): Present {
  return { graph, manualMastery: {}, edgeChecks: {}, contradictionAcks: {} }
}

function begin(graph: GraphData | null, saved?: Saved): Timeline {
  if (saved) {
    const present = { ...saved.present, ...retainChecks(saved.present.graph, saved.present) }
    return { initial: saved.initial, present, past: [] }
  }
  const present = empty(graph)
  if (graph) {
    for (const node of graph.nodes) {
      const mark = node.derived ? undefined : node.mastery
      if (mark && mark !== 'unknown') present.manualMastery[node.id] = mark
    }
  }
  return { initial: graph, present, past: [] }
}

function project({ graph, manualMastery, edgeChecks }: Present) {
  return graph ? projectMastery(graph, manualMastery, edgeChecks) : { mastery: {}, derived: {} }
}

function commit(state: Timeline, present: Present): Timeline {
  if (state.present === present) return state
  const past = [...state.past, state.present].slice(-20)
  return { ...state, present, past, beforeReset: past.length === 20 ? undefined : state.beforeReset }
}

function restore(state: Timeline, reset: boolean): Timeline {
  if (reset) {
    if (state.beforeReset && !state.past.length) return state
    const pristine = state.present.graph === state.initial && !state.past.length &&
      !Object.keys(state.present.manualMastery).length &&
      !Object.keys(state.present.edgeChecks).length &&
      !Object.keys(state.present.contradictionAcks).length
    if (pristine) return state
    return { initial: state.initial, present: empty(state.initial), past: [], beforeReset: state.present }
  }
  const previous = state.past.at(-1) ?? state.beforeReset
  return previous ? {
    ...state, present: previous, past: state.past.slice(0, -1),
    beforeReset: state.past.length ? state.beforeReset : undefined,
  } : state
}

function proofSteps(graph: GraphData, id: string) {
  const steps = getSteps(graph, id)
  return [...steps.requiredSteps, ...steps.supportSteps]
}

export function withdrawalOptions(p: Present, id: string) {
  if (!p.graph || p.manualMastery[id] === 'skip' || p.manualMastery[id] === 'learning') return []
  const manual = { ...p.manualMastery }
  delete manual[id]
  return projectMastery(p.graph, manual, p.edgeChecks).derived[id] ? proofSteps(p.graph, id) : []
}

function markNode(p: Present, id: string, value: Mark, step?: string): Present {
  const { graph } = p
  if (!graph?.nodes.some(n => n.id === id)) return p
  const before = project(p)
  if (before.mastery[id] === value && !before.derived[id]) return p
  const manualMastery = { ...p.manualMastery }
  if (value === 'unknown') delete manualMastery[id]
  else manualMastery[id] = value
  let edgeChecks = p.edgeChecks
  if (value === 'unknown' || (value === 'learning' && step)) {
    const steps = withdrawalOptions(p, id)
    // Removing even a direct mark can reveal a complete proof underneath.
    if (steps.length) {
      if (!step || !steps.some(e => e.id === step)) return p
      edgeChecks = invalidateChecks(edgeChecks, [step])
    }
  }
  return revokeDependents(p, { ...p, manualMastery, edgeChecks })
}

// A lost premise withdraws its own confirmation along each previously proved path.
// Other checked steps and independently marked parents remain intact.
function revokeDependents(previous: Present, next: Present): Present {
  const before = project(previous)
  const after = project(next)
  const lost = previous.graph!.edges.filter(e =>
    before.derived[e.to] && before.mastery[e.from] === 'known' &&
    after.mastery[e.from] !== 'known' && next.edgeChecks[e.id])
  return { ...next, edgeChecks: invalidateChecks(next.edgeChecks, lost.map(e => e.id)) }
}

function toggleCheck(p: Present, key: 'edgeChecks' | 'contradictionAcks', id: string): Present {
  const graph = p.graph
  const edge = graph?.edges.find(e => e.id === id)
  if (!graph || !edge) return p
  if (key === 'contradictionAcks') {
    if (edge.type !== 'contradicts') return p
  } else if (!proofSteps(graph, edge.to).some(e => e.id === id) ||
      !canToggleStep(edge, project(p).mastery, p.edgeChecks)) return p
  const checks = { ...p[key] }
  if (checks[id]) delete checks[id]
  else checks[id] = true
  const next = { ...p, [key]: checks }
  return key === 'edgeChecks' ? revokeDependents(p, next) : next
}

// Initial batches only append nodes/relations or update loading and evidence.
// Micro edits are the only manual graph changes allowed during the build.
function advance(state: Timeline, graph: GraphData, initial: boolean): Timeline {
  const old = state.present.graph!
  const edges = new Map(graph.edges.map(e => [e.id, e]))
  const changed = old.edges.filter(e => {
    const updated = edges.get(e.id)
    return !updated || updated.warrant !== e.warrant || updated.required !== e.required
  }).map(e => e.id)
  function rebase(base: GraphData) {
    if (base === old) return graph
    const prior = new Map(base.nodes.map(n => [n.id, n]))
    return { ...graph, nodes: graph.nodes.map(n => {
      const previous = prior.get(n.id)
      return previous && previous.micro !== n.micro ? { ...n, micro: previous.micro } : n
    }) }
  }
  function apply(p: Present): Present {
    return revokeDependents(p, {
      graph: rebase(p.graph!), manualMastery: p.manualMastery,
      ...retainChecks(graph, p, changed),
    })
  }
  const present = apply(state.present)
  if (!initial) return commit(state, present)
  return { initial: rebase(state.initial!), present, past: state.past.map(apply) }
}

/** T06 owns requests, generation and merge. Only this store publishes learning
 * transactions. Never write effective mastery back through a React effect. */
export function createLearningController(...args: Parameters<typeof createController>) {
  const transport = createController(...args)
  let body = ''
  let timeline = begin(null)
  const listeners = new Set<() => void>()
  let view = { ...transport.getSnapshot(), ...timeline.present, initial: timeline.initial, present: timeline.present }
  let syncing = false
  let editingMicro = false
  let importing: Saved | undefined

  function publish(next: Timeline) {
    const state = transport.getSnapshot()
    const effective = timeline.present === next.present
      ? { mastery: view.mastery, derived: view.derived }
      : project(next.present)
    timeline = next
    view = {
      ...state, ...timeline.present, ...effective, initial: timeline.initial, present: timeline.present,
      canUndo: timeline.past.length > 0 || !!timeline.beforeReset,
    }
    syncing = true
    try {
      transport.project(transport.getSnapshot(), effective)
    } finally {
      syncing = false
    }
    listeners.forEach(listener => listener())
  }

  transport.subscribe(() => {
    if (syncing) return
    const { graph, operation } = transport.getSnapshot()
    // Only a new session resets learning. A coalesced start emits no such event.
    if (operation.generation !== view.operation.generation) {
      publish(begin(graph, importing))
      return
    }
    const initial = !editingMicro && (operation.status === 'planning' || operation.status === 'toppingUp' ||
      operation.status === 'fetchingFigures')
    publish(graph && graph !== timeline.present.graph ? advance(timeline, graph, initial) : timeline)
  })

  function open(graph: GraphData | null, text: string, strict = false, mode: Workspace['mode'] = 'live', saved?: Saved) {
    body = text
    importing = saved
    try { transport.open(saved?.present.graph ?? graph, text, strict, mode) } finally { importing = undefined }
  }
  function start(...params: Parameters<typeof transport.start>) {
    body = params[1]
    return transport.start(...params)
  }
  function expand(...params: Parameters<typeof transport.expand>) {
    // The transport rechecks availableActions. Give it the same projection as the UI.
    syncing = true
    try {
      transport.project(transport.getSnapshot(), { mastery: view.mastery, derived: view.derived })
    } finally {
      syncing = false
    }
    return transport.expand(...params)
  }
  async function ask(id: string, focus: string, lens?: Lens) {
    if (focus.trim().length > MAX_FOCUS_CHARS) return false
    const flight = expand(id, { focus, lens })
    if (typeof flight === 'string') return false
    const started = view.operation
    await flight
    const finished = view.operation
    return finished.status === 'idle' && finished.generation === started.generation && finished.token === started.token
  }

  function travel(reset: boolean) {
    const next = restore(timeline, reset)
    // Invalidate in-flight requests before publishing the restored checkpoint.
    syncing = true
    try {
      if (reset) transport.reset()
      else if (view.graph !== next.present.graph || view.operation.status !== 'idle') transport.undo()
      const drafts = Object.keys(view.drafts)
      const staleDraft = drafts.some(id => !next.present.graph?.nodes.some(node => node.id === id))
      if (transport.getSnapshot().graph !== next.present.graph || (!reset && staleDraft)) {
        transport.open(next.present.graph, body, view.strict, view.mode)
        if (!reset) {
          for (const node of next.present.graph?.nodes ?? []) {
            if (view.drafts[node.id]) transport.draft(node.id, view.drafts[node.id])
          }
        }
      }
    } finally {
      syncing = false
    }
    publish(next)
  }
  return {
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    getSnapshot: () => view,
    open, start, leave: () => open(null, ''),
    expand, ask, retry: transport.retry, draft: transport.draft,
    setStrict: transport.setStrict,
    setMicro(...params: Parameters<typeof transport.setMicro>) {
      editingMicro = true
      try { transport.setMicro(...params) } finally { editingMicro = false }
    },
    mark: (id: string, value: Mark, step?: string) =>
      publish(commit(timeline, markNode(timeline.present, id, value, step))),
    toggle: (key: 'edgeChecks' | 'contradictionAcks', id: string) =>
      publish(commit(timeline, toggleCheck(timeline.present, key, id))),
    undo: () => travel(false),
    reset: () => travel(true),
  }
}
