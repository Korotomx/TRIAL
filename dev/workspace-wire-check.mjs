import assert from 'node:assert/strict'
import { workspaces } from '../src/lib/persistence.ts'

const data = new Map()
let full = false
globalThis.window = {
  localStorage: {
    get length() { return data.size },
    key: i => [...data.keys()][i],
    getItem: key => data.get(key) ?? null,
    setItem(key, value) {
      if (full) throw new DOMException('full', 'QuotaExceededError')
      data.set(key, value)
    },
    removeItem: key => data.delete(key),
  },
}
assert.equal(workspaces.readView(), 'plan')
data.set('backward-view', 'invalid')
assert.equal(workspaces.readView(), 'plan')
workspaces.saveView('graph')
assert.equal(workspaces.readView(), 'graph')
full = true
workspaces.saveView('plan')
assert.deepEqual(workspaces.getStatus(), { warnings: ['quota'], unsaved: true })
full = false
assert(workspaces.retry())
assert.equal(workspaces.readView(), 'plan')

// Exercise Canvas's public component callbacks in Node. Keep the controller,
// selectors, export and repository real. Stub browser rendering and transport.
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import ts from 'typescript'
import * as persistence from '../src/lib/persistence.ts'
import * as learning from '../src/graph/learningState.ts'
import * as actions from '../src/state/availableActions.ts'
import * as frontier from '../src/graph/frontier.ts'
import * as visibility from '../src/graph/visibility.ts'
import * as derivation from '../src/graph/derivation.ts'
import * as markdown from '../src/lib/exportMarkdown.ts'
import * as contract from '../functions/app/contract.ts'
import { stateFixtureGraph } from '../src/graph/stateFixtures.ts'

let cursor, slots, effects, pageHide, downloaded, expand
const hooks = {
  useState(initial) {
    const i = cursor++
    if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial
    return [slots[i], next => { slots[i] = typeof next === 'function' ? next(slots[i]) : next }]
  },
  useRef: current => hooks.useState({ current })[0],
  useCallback: fn => fn,
  useMemo: compute => compute(),
  useSyncExternalStore: (_, read) => read(),
  useEffect(fn, deps) {
    const i = cursor++
    if (deps?.every((v, j) => v === slots[i]?.deps[j]) && slots[i]) return
    effects.push(() => {
      slots[i]?.cleanup?.()
      slots[i] = { deps, cleanup: fn() }
    })
  },
  useLayoutEffect: (...args) => hooks.useEffect(...args),
}
globalThis.requestAnimationFrame = fn => fn()
Object.assign(window, {
  location: { search: '' }, setTimeout, clearTimeout,
  addEventListener(name, fn) { if (name === 'pagehide') pageHide = fn },
  removeEventListener(name, fn) { if (name === 'pagehide' && pageHide === fn) pageHide = null },
})
const modules = {
  react: hooks, 'react/jsx-runtime': createRequire(import.meta.url)('react/jsx-runtime'),
  '../../functions/app/contract': contract,
  '../graph/sample': { sampleGraph: stateFixtureGraph },
  '../graph/encoderSample': { encoderSample: stateFixtureGraph },
  '../../functions/app/contract.ts': contract, '../lib/persistence': persistence,
  '../graph/learningState': learning, '../state/availableActions': actions,
  '../graph/frontier': frontier, '../graph/visibility': visibility, '../graph/derivation': derivation,
  '../lib/exportMarkdown': { ...markdown, downloadMarkdown: (_, md) => { downloaded = md } },
  '../lib/paperText': { defaultPaperText: 'sample' },
  '../lib/api': {
    includeContext: (_, ids) => ids, explanations: () => [], explanationMarkdown: () => '',
    apiErrorMessage: e => e.message, expandNode: (...args) => expand(...args),
  },
  '@xyflow/react': { ReactFlow: 'ReactFlow' },
  '../graph/layout': { layoutGraph: async graph => ({
    nodes: graph.nodes.map(node => ({ id: node.id, data: { node } })), edges: [],
  }) },
  './StudyPlan': { StudyPlan: 'StudyPlan', PlanSwitch: 'PlanSwitch' },
}
function component(name) {
  const source = readFileSync(new URL('../src/components/' + name + '.tsx', import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
  } })
  const exports = {}
  new Function('exports', 'require', outputText)(exports, id => modules[id] ?? { default: id })
  return exports
}
const Canvas = component('Canvas').default
function render(component = Canvas) {
  cursor = 0
  effects = []
  const elements = []
  function visit(value) {
    if (Array.isArray(value)) return value.forEach(visit)
    if (!value?.props) return
    elements.push(value)
    visit(value.props.children)
  }
  visit(component())
  effects.forEach(run => run())
  return (type, label) => elements.find(el =>
    (el.type === type || el.type?.name === type) && (!label || el.props.children === label))?.props
}
function unmount() {
  slots.forEach(slot => slot?.cleanup?.())
  slots = []
}
slots = []
render()('./TargetPicker').onLoadSample(stateFixtureGraph)
const plan = () => render()('StudyPlan')
const bar = () => render()('./DetailBar')
assert.equal(plan().plan.goal.node.id, 'goal')
assert(workspaces.getStatus().unsaved)
pageHide()
assert.equal(workspaces.list().length, 1)
const sample = workspaces.list()[0].key
const back = () => render()('button', 'Back to goal selection').onClick()
const switchView = () => render()('PlanSwitch')
bar().onOnlyMainlineChange(true)
const count = bar().visibleCount
plan().onView('graph', 's-con')
assert.equal(render()('./Inspector').node.id, 's-con')
assert.equal(bar().visibleCount, count + 1)
await Promise.resolve()
let fit
render()('ReactFlow').onInit({ fitView: options => { fit = options } })
assert.deepEqual(fit.nodes.map(node => node.id), ['s-con'])
assert.equal(switchView().view, 'graph')
back()
assert(workspaces.load(sample).onlyMainline)
render()('./TargetPicker').onLoadSample(stateFixtureGraph)
assert.ok(plan().plan)
plan().onView('graph')
assert.equal(render()('PlanSwitch').view, 'graph')
const { PlanSwitch, StudyPlan } = component('StudyPlan')
const nav = render()('PlanSwitch')
render(() => PlanSwitch(nav))('button', 'Study Plan').onClick()
assert.equal(workspaces.readView(), 'plan')
assert.ok(plan().plan)
back()
assert.equal(workspaces.list().length, 2)
render()('./TargetPicker').onResume(workspaces.resume(sample))
assert.equal(bar().visibleCount, count)
assert(bar().onlyMainline)
plan().onMastery('s-pro', 'known')
for (let i = 0; i < 2; i++) {
  plan().onCheck('e-pro', true)
  plan().onAcknowledge('e-con', true)
}
const derived = plan()
assert.equal(derived.plan.satisfied.find(r => r.node.id === 's-contested').derived, true)
pageHide()
const raw = JSON.parse(data.get(sample))
assert.deepEqual(raw.present.manualMastery, { 's-pro': 'known' })
assert.deepEqual(raw.present.edgeChecks, { 'e-pro': true })
assert.deepEqual(raw.present.contradictionAcks, { 'e-con': true })
assert.deepEqual(raw.initial, raw.present.graph)
assert.deepEqual(Object.keys(raw.present).sort(), ['contradictionAcks', 'edgeChecks', 'graph', 'manualMastery'])

// Exercise the actual row, including the intermediate state before selecting a step.
const canvasSlots = slots
slots = []
const item = StudyPlan(derived).props.children.flat(Infinity).find(el => el?.props?.row?.node.id === 's-contested')
const row = () => render(() => item.type(item.props))
row()('button', '学习').onClick()
assert.equal(derived.withdrawalSteps('s-contested')[0].id, 'e-pro')
row()('select').onChange({ target: { value: 'e-pro' } })
slots = canvasSlots
assert.equal(plan().plan.now.find(r => r.node.id === 's-contested').mastery, 'learning')
bar().onUndo()
assert.equal(plan().withdrawalSteps('s-contested').length, 1)
full = true
pageHide()
assert.deepEqual(workspaces.getStatus(), { warnings: ['quota'], unsaved: true })
const { StorageNotice } = component('TargetPicker')
full = false
render(() => StorageNotice({}))('button', 'Retry').onClick()
assert.deepEqual(workspaces.getStatus(), { warnings: [], unsaved: false })
back()
assert.equal(workspaces.list().length, 2)

const candidate = { title: 'Goal', gloss: 'A goal', lens: 'concept', confidence: 1 }
const tick = () => new Promise(resolve => setImmediate(resolve))
const batch = (parentId, title) => ({
  parentId, status: 'structured',
  children: [{ id: title, title, type: 'concept', oneLine: title, whyNeeded: 'Needed',
    confidence: 1, source: { section: 'A', quote: 'Source text for ' + title } }],
  edges: [{ id: 'edge-' + title, from: title, to: parentId, type: 'requires', required: true,
    confidence: 1, warrant: 'Needed' }],
  verification: { substringDropped: 1, semanticDropped: 2, budgetSkipped: 3 },
})
const requests = []
expand = async input => {
  requests.push(input)
  return batch(input.node.id, 'Layer' + requests.length)
}
render()('./TargetPicker').onConfirm(candidate, 'paper', [candidate], 0)
assert.match(plan().status, /Expanding/)
await tick()
assert.equal(requests.length, 3)
const leaf = plan().plan.now[0].node.id
bar().onExport()
assert.match(downloaded, /^1\. \*\*Layer3\*\*/m)
const failure = Promise.withResolvers()
expand = input => { requests.push(input); return failure.promise }
plan().onDraft(leaf, 'why?')
const pending = plan().onAsk(leaf, 'why?', 'method')
plan().onView('graph')
failure.reject(Error('offline'))
assert.equal(await pending, false)
switchView().onView('plan')
assert.equal(plan().drafts[leaf], 'why?')
assert.equal(plan().plan.pending[0].node.id, leaf)
bar().onExport()
assert.doesNotMatch(downloaded, /^\d+\. \*\*Layer3\*\*/m)
plan().onRetry('goal')
assert.equal(requests.length, 4)
expand = async input => { requests.push(input); return batch(input.node.id, 'Extra') }
plan().onRetry(leaf)
await tick()
assert.deepEqual(requests[4], requests[3])
assert.equal(plan().drafts[leaf], undefined)
assert.equal(requests[4].focus, 'why?')
assert.equal(requests[4].lens, 'method')
assert.deepEqual(plan().merge, { added: 1, reused: 0, changed: 0, pruned: 6 })
assert.equal(await plan().onAsk(leaf, 'another?'), true)
plan()
unmount()
assert.equal(pageHide, null)
assert.equal(workspaces.getStatus().unsaved, false)
const live = workspaces.list().find(entry => entry.graphMode === 'live')
const resumed = workspaces.resume(live.key)
assert.equal(resumed.snapshot.initial.nodes.length, 4)
assert.equal(resumed.snapshot.present.graph.nodes.length, 5)
render()('./TargetPicker').onResume(resumed)
assert.equal(plan().plan.now[0].node.title, 'Extra')
bar().onReset()
assert.equal(plan().plan.now[0].node.title, 'Layer3')
bar().onUndo()
assert.equal(plan().plan.now[0].node.title, 'Extra')
back()

// A switch flushes the old checkpoint even if its build is still in flight.
// Switching back to an identical target must allocate a third, separate slot.
const other = { ...candidate, title: 'Second goal' }
const oldRequest = Promise.withResolvers()
expand = () => oldRequest.promise
render()('./TargetPicker').onConfirm(candidate, 'another paper', [candidate, other], 0)
const change = index => render()('select').onChange({ target: { value: String(index) } })
plan().onMastery('goal', 'learning')
change(1)
assert.equal(plan().plan.goal.node.title, other.title)
change(0)
assert.equal(plan().plan.goal.mastery, 'unknown')
oldRequest.resolve(batch('goal', 'Stale'))
back()
await tick()
const copies = workspaces.list().filter(entry => entry.graphMode === 'live')
assert.equal(copies.length, 4)
assert.equal(copies.filter(entry => entry.target === candidate.title).length, 3)
assert.equal(copies.filter(entry => entry.nodeCount === 1).length, 3)
assert.equal(copies.filter(entry => workspaces.load(entry.key).present.manualMastery.goal === 'learning').length, 1)
unmount()
console.log('workspace-wire: views, row withdrawal, save/resume, retry, ask and export passed')
