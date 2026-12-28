import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'
import { createController } from '../src/state/controller.ts'
import { availableActions } from '../src/state/availableActions.ts'
import { createMaterial } from '../src/state/material.ts'
import { MAX_FOCUS_CHARS } from '../functions/app/contract.ts'
import { selectFrontier } from '../src/graph/frontier.ts'
import { nextTopUp } from '../src/graph/state/depth.ts'
import { expandNode, fetchFigures } from '../src/lib/api.ts'

const node = (id, extra) => ({
  id, title: id, oneLine: 'Summary', whyNeeded: 'Reason', confidence: 1,
  type: id === 'goal' ? 'goal' : 'concept', status: 'structured',
  source: null, mastery: 'unknown', childrenLoaded: false, ...extra,
})
const edge = (from, to) => ({
  id: 'edge-' + from, from, to, type: 'requires', required: true, confidence: 1, warrant: 'Needed',
})
const root = { nodes: [node('goal')], edges: [], target: 'G', lens: 'concept' }
const peers = {
  ...root, nodes: [node('goal', { childrenLoaded: true }), node('B'), node('A')],
  edges: [edge('B', 'goal'), edge('A', 'goal')],
}
const batch = (parentId, ...titles) => ({
  ok: true, parentId, status: 'structured', externalDropped: 0,
  stopReason: titles.length ? undefined : 'End',
  children: titles.map(title => ({ ...node(title), source: { section: 'A', quote: 'Source text' } })),
  edges: titles.map(title => edge(title, parentId)),
  verification: {
    checked: titles.length, substringDropped: 0, semanticDropped: 0, partial: 0, unchecked: 0,
    external: 0, externalRefs: 0, externalDropped: 0, droppedExternalNodes: 0, droppedRefs: 0, budgetSkipped: 0,
  },
})

// The transport deliberately delivers late responses even after cancellation.
const calls = []
globalThis.fetch = (path, { body, signal }) => {
  const { promise, resolve, reject } = Promise.withResolvers()
  calls.push({ path, body, signal, input: JSON.parse(body), reply: data => resolve(Response.json(data)), reject })
  return promise
}
const last = () => calls.at(-1)
const tick = () => new Promise(resolve => setImmediate(resolve))
const c = createController({ expandNode, fetchFigures })
const read = c.getSnapshot
c.open(peers, 'paper')
const first = c.expand('A')
assert.equal(c.expand('A'), first)
assert.equal(c.expand('B'), 'busy')
assert.equal(calls.length, 1)
c.mark('B', 'known')
c.setMicro('B', { caption: 'new' })
last().reply(batch('A', 'C'))
await first
assert.equal(read().mastery.B, 'known')
assert.equal(read().graph.nodes.find(n => n.id === 'B').micro.caption, 'new')
assert.equal(read().graph.nodes.length, 4)
assert.equal(calls.length, 1) // manual expansion never starts top-ups

const late = c.expand('A', { focus: 'late?' })
const stale = last()
c.open(peers, 'different paper')
const early = c.expand('A')
last().reply(batch('A', 'current'))
await early
const current = read()
assert.ok(stale.signal.aborted)
stale.reply(batch('A', 'obsolete'))
await late
assert.equal(read(), current)
assert.equal(current.graph.nodes.at(-1).title, 'current')

for (const action of ['reset', 'undo', 'leave']) {
  c.open(peers, 'paper')
  c.mark('B', 'skip')
  const pending = c.expand('A')
  c[action]()
  assert.ok(last().signal.aborted)
  const interrupted = read()
  last().reject(new Error('late failure'))
  await pending
  assert.equal(read(), interrupted)
  assert.equal(read().operation.status, 'idle')
  assert.equal(read().graph?.nodes.length, action === 'leave' ? undefined : 3)
}

for (const leave of [true, false]) {
  const old = c.start(root, 'paper', false, 'arxiv')
  const figures = last()
  assert.equal(read().operation.status, 'fetchingFigures')
  assert.equal(c.expand('goal'), 'busy')
  const replacement = leave ? c.leave() : c.start({ ...root, target: 'G2' }, 'paper', true)
  const before = read()
  const count = calls.length
  figures.reply({ ok: true, arxivId: '1', figures: [{ id: 'f', url: 'https://local.test/f', caption: 'late' }] })
  await old
  assert.equal(calls.length, count)
  assert.equal(read(), before)
  if (!leave) {
    assert.equal(last().input.target, 'G2')
    last().reply(batch('goal'))
    await replacement
  }
}

c.open(peers, 'paper')
const same = c.start(root, 'paper', false, 'arxiv')
assert.equal(c.start(root, 'paper', false, 'arxiv'), same)
const abandoned = last()
c.reset()
assert.equal(read().report.reason, 'interrupted')
assert.equal(read().report.depth, 0)
abandoned.reject(new Error('late abort'))
await same
c.open(peers, 'paper', false, 'live', { ...read(), paperText: 'old', key: 'old' })
c.leave()
assert.ok(!('paperText' in read()) && !('key' in read()))
c.open(peers, 'paper')
const previous = read()
c.mark('B', 'known')
c.project(previous, { derived: {}, mastery: { B: 'unknown' } })
assert.equal(read().mastery.B, 'known')
c.open(peers, 'paper')
const question = 'Why “B” ?'
c.draft('goal', question)
const failed = c.expand('goal', { focus: question, lens: 'argument' })
const original = last().body
last().reject(new Error('offline'))
await failed
assert.equal(read().operation.status, 'failed')
assert.equal(read().drafts.goal, question)
c.mark('B', 'known')
c.setStrict(true)
const retry = c.retry()
assert.equal(last().body, original)
assert.equal(last().input.focus, question)
last().reply(batch('goal', 'X'))
await retry
assert.equal(read().drafts.goal, undefined)
assert.equal(read().mastery.B, 'known')

// Simulate expiry of the real API timeout without sleeping for 60 seconds.
const timeout = AbortSignal.timeout
const deadline = new AbortController()
AbortSignal.timeout = () => deadline.signal
const slow = c.expand('A')
AbortSignal.timeout = timeout
deadline.abort(new DOMException('Expired', 'TimeoutError'))
assert.ok(last().signal.aborted)
last().reject(last().signal.reason)
await slow
assert.equal(read().operation.status, 'failed')
assert.equal(read().graph.nodes.length, 4)

// A transport ignoring cancellation must still lose write authority, even
// while a newer operation is pending on the same node.
const ignored = Promise.withResolvers()
const newer = Promise.withResolvers()
let call = 0
const raw = createController({
  expandNode: () => ++call === 1 ? ignored.promise : newer.promise,
  fetchFigures: async () => { throw new Error('unused') },
})
raw.open(peers, 'first')
const oldRequest = raw.expand('A')
raw.undo()
const nextRequest = raw.expand('A')
const active = raw.getSnapshot()
ignored.resolve(batch('A', 'late'))
await oldRequest
assert.equal(raw.getSnapshot(), active)
newer.resolve(batch('A', 'new'))
await nextRequest
assert.equal(raw.getSnapshot().graph.nodes.at(-1).title, 'new')

const fallback = c.start(root, 'paper', false, 'arxiv')
last().reject(new Error('figures unavailable'))
await tick()
const planBody = last().body
assert.equal(last().input.mode, 'plan')
last().reject(new Error('plan failed'))
await fallback
const repaired = c.retry()
assert.equal(last().body, planBody)
last().reply(batch('goal'))
await repaired
assert.equal(read().report.reason, 'no_eligible')
assert.equal(read().report.depth, 0)

const fillers = Array.from({ length: 17 }, (_, i) => node('n' + i, { childrenLoaded: true }))
const bounded = c.start({
  ...root, nodes: [...root.nodes, ...fillers], edges: fillers.map(n => edge(n.id, 'goal')),
}, 'paper', false)
assert.equal(last().input.maxChildren, 2)
last().reply(batch('goal', 'one'))
await tick()
assert.equal(last().input.maxChildren, 1)
last().reply(batch('goal-c1', 'two'))
await bounded
assert.equal(read().graph.nodes.length, 20)
assert.equal(read().report.reason, 'budget')
assert.equal(read().report.depth, 2)

// A locally valid top-up collapses onto its own parent after remapping.
const collapse = c.start(root, 'paper', false)
last().reply(batch('goal', 'one'))
await tick()
const prefix = read().graph
last().reply(batch('goal-c1', 'one'))
await collapse
assert.equal(read().operation.status, 'failed')
assert.equal(read().graph, prefix)
assert.equal(read().graph.nodes[1].childrenLoaded, false)

const material = createMaterial()
const rev = material.replace('old')
const oldResult = { candidates: [{ title: 'old' }] }
const extraction = material.begin(rev)
const deferred = Promise.withResolvers()
const accepted = deferred.promise.then(result => material.accept(extraction, result))
const revised = material.replace('new')
deferred.resolve(oldResult)
assert.equal(await accepted, false)
assert.ok(extraction.aborted)
assert.equal(material.confirm(rev, oldResult, 0), null)
assert.equal(material.confirm(revised, oldResult, 0), null)
assert.equal(material.confirm(revised, null, { title: ' ' }), null)
assert.equal(material.confirm(revised, null, { title: 'new' }).text, 'new')
const result = { candidates: [{ title: 'new' }] }
assert.ok(material.accept(material.begin(revised), result))
assert.equal(material.confirm(revised, result, 0).candidate.title, 'new')
const cleared = material.replace('  ')
assert.equal(material.confirm(revised, result, 0), null)
assert.equal(material.confirm(cleared, null, { title: 'new' }), null)

assert.equal(nextTopUp(peers).node.id, 'A')
assert.equal(nextTopUp({ ...peers, nodes: peers.nodes.map(n => ({ ...n, main: n.id === 'B' })) }).node.id, 'B')
assert.equal(nextTopUp(peers, 10, new Set(['A'])).node.id, 'B')
assert.equal(nextTopUp(peers, 0).reason, 'budget')
assert.equal(nextTopUp(root).reason, 'no_eligible')
const build = c.start(root, 'paper', true)
assert.equal(last().input.mode, 'plan')
last().reply(batch('goal', 'one', 'other'))
await tick()
assert.equal(last().input.node.title, 'one')
c.mark('goal-c2', 'skip')
last().reply(batch('goal-c1', 'two'))
await tick()
assert.equal(last().input.node.title, 'two')
const topUp = last().body
last().reject(new Error('offline'))
await build
assert.equal(read().graph.nodes.length, 4)
assert.equal(read().operation.status, 'failed')
const resume = c.retry()
assert.equal(last().body, topUp)
last().reply(batch('goal-c1-c1', 'three'))
await resume
assert.equal(read().report.depth, 3)
assert.equal(read().report.reason, 'depth')
assert.equal(read().mastery['goal-c2'], 'skip')
c.undo()
assert.equal(read().graph.nodes.length, 5)
assert.equal(read().mastery['goal-c2'], 'unknown')
const manual = c.expand('goal-c2')
last().reply(batch('goal-c2', 'extra'))
await manual
assert.equal(read().graph.nodes.length, 6)
c.reset()
assert.equal(read().graph.nodes.length, 5)

const shallow = c.start(root, 'paper', false)
last().reply(batch('goal', 'one', 'two', 'three'))
await tick()
last().reply(batch('goal-c1'))
await tick()
last().reply(batch('goal-c2'))
await shallow
assert.equal(read().report.reason, 'attempts')
assert.equal(read().report.depth, 1)
assert.deepEqual(read().report.tried, ['goal-c1', 'goal-c2'])

c.open(peers, 'paper')
const actions = (extra = {}, state = {}) => availableActions({
  ...read(), graph: { ...peers, nodes: peers.nodes.map(n => n.id === 'A' ? { ...n, ...extra } : n) }, ...state,
}, 'A')
assert.ok(actions().canExpand)
assert.ok(actions({ childrenLoaded: true }).canFocus)
assert.ok(!actions({ childrenLoaded: true }).canExpand)
assert.ok(!actions({ external: true }).canFocus)
assert.ok(!actions({ status: 'ill_structured' }).canFocus)
assert.ok(actions({ status: 'ill_structured' }).canRefine)
assert.ok(actions({ status: 'atomic_fact' }).canExplain)
assert.ok(!actions({ status: 'atomic_fact' }, { strict: true }).canExplain)
const externalChild = {
  ...peers,
  nodes: [node('goal'), node('A', { status: 'atomic_fact' }), node('B', { external: true })],
  edges: [edge('A', 'goal'), edge('B', 'A')],
}
assert.ok(!actions({}, { graph: externalChild }).canExplain)
const during = c.expand('A')
assert.ok(!actions().canFocus && !actions().canExpand)
assert.ok(!availableActions(read(), 'B').canExpand)
last().reply(batch('A'))
await during
// Load the actual consumers offline. Only TSX needs JSX transformation.
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('.') && context.parentURL?.endsWith('.tsx')) {
      for (const suffix of ['.ts', '.tsx']) {
        const url = new URL(specifier + suffix, context.parentURL)
        if (existsSync(url)) return next(url.href, context)
      }
    }
    return next(specifier, context)
  },
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context)
    const { outputText } = ts.transpileModule(readFileSync(new URL(url), 'utf8'), {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    })
    return { shortCircuit: true, format: 'module', source: outputText }
  },
})
const { default: Menu } = await import('../src/components/NodeActionMenu.tsx')
const { default: Inspector } = await import('../src/components/Inspector.tsx')
const { StudyPlan } = await import('../src/components/StudyPlan.tsx')
hooks.deregister()
globalThis.window = { matchMedia: () => ({ matches: true }) }
const focusLimit = new RegExp(`<input[^>]*maxlength="${MAX_FOCUS_CHARS}"`, 'i')
c.open(peers, 'paper')
const plan = renderToStaticMarkup(createElement(StudyPlan, {
  plan: selectFrontier(peers), actionsFor: id => availableActions(read(), id), drafts: {},
}))
assert.match(plan, focusLimit)
function enabled(html, label) {
  const buttons = [...html.matchAll(/<button([^>]*)>(.*?)<\/button>/gs)]
  return buttons.some(([, attrs, content]) => (label === 'Go' ? content === label : content.includes(label)) && !attrs.includes('disabled'))
}
for (const [extra, strict, expand, explain, focus] of [
  [{}, false, true, false, true],
  [{ childrenLoaded: true }, false, false, false, true],
  [{ status: 'atomic_fact' }, false, false, true, true],
  [{ status: 'atomic_fact' }, true, false, false, true],
  [{ external: true }, false, false, false, false],
  [{ status: 'ill_structured' }, false, false, false, false],
]) {
  const target = node('A', extra)
  const graph = { ...peers, nodes: [peers.nodes[0], peers.nodes[1], target] }
  c.open(graph, 'paper', strict)
  const props = { node: target, graph, actions: availableActions(read(), 'A'), tab: 'inspector', focus: 'why?' }
  const menu = renderToStaticMarkup(createElement(Menu, props))
  const inspector = renderToStaticMarkup(createElement(Inspector, props))
  assert.equal(enabled(menu, 'Go one level down'), expand)
  assert.equal(enabled(inspector, 'go one level down'), expand)
  assert.equal(enabled(menu, 'External explain'), explain)
  assert.equal(enabled(inspector, 'add an explanation'), explain)
  assert.equal(enabled(menu, 'Go'), focus)
  if (focus) assert.match(menu, focusLimit)
}
console.log('controller: session authority, retry, revisions, depth and actions passed')
