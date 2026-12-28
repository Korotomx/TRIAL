import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MAX_FOCUS_CHARS } from '../functions/app/contract.ts'
import { generate, resetBudgetForTests } from '../functions/app/llm.ts'
import { buildRequest } from '../src/graph/state/expand.ts'
import { selectFrontier } from '../src/graph/frontier.ts'
import { nextTopUp } from '../src/graph/state/depth.ts'
import { createLearningController } from '../src/graph/learningState.ts'
import { stateFixtureGraph } from '../src/graph/stateFixtures.ts'
import { createRepository } from '../src/lib/persistence.ts'
import { createController } from '../src/state/controller.ts'

const parent = 's-contested'
const graph = {
  ...stateFixtureGraph,
  edges: stateFixtureGraph.edges.map(e => e.id === 'e-pro' ? { ...e, required: false } : e),
}
const insufficient = {
  ok: true, parentId: parent, status: 'insufficient_source', stopReason: 'No source', children: [], edges: [],
}

test('a focus merge withdraws stale support, saves and restores, and is undoable', async () => {
  const c = createLearningController({ expandNode: async () => insufficient })
  c.open(graph, 'paper')
  c.mark('s-pro', 'known')
  c.toggle('edgeChecks', 'e-pro')
  c.toggle('contradictionAcks', 'e-con')
  const before = c.getSnapshot()
  assert.equal(before.edgeChecks['e-pro'], true)
  assert.equal(before.derived[parent], true)

  assert.equal(await c.ask(parent, 'More?'), true)
  const { initial, present } = c.getSnapshot()
  assert.equal(present.graph.nodes.find(n => n.id === parent).status, 'insufficient_source')
  assert.deepEqual(present.edgeChecks, {})
  assert.deepEqual(present.contradictionAcks, { 'e-con': true })
  assert.ok(!c.getSnapshot().derived[parent])

  const data = new Map()
  const storage = {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: key => data.delete(key),
  }
  const repo = createRepository(() => storage)
  const session = repo.create()
  assert.equal(session.save({
    graphMode: 'live', paperText: 'paper', initial, present, strictSource: false, onlyMainline: false,
  }), true)
  assert.deepEqual(repo.load(session.key).present, JSON.parse(JSON.stringify(present)))

  c.toggle('edgeChecks', 'e-pro')
  c.undo()
  assert.deepEqual(c.getSnapshot().present, before.present)
  assert.equal(c.getSnapshot().derived[parent], true)
})

test('undo after an initial batch cannot resurrect a check invalidated by that batch', async () => {
  const initial = {
    ...graph,
    nodes: graph.nodes.filter(n => ['goal', 's-pro', 's-con'].includes(n.id)),
    edges: graph.edges.filter(e => e.to === parent).map(e => ({ ...e, to: 'goal' })),
  }
  const c = createLearningController({ expandNode: async () => ({ ...insufficient, parentId: 'goal' }) })
  const flight = c.start(initial, 'paper', false)
  c.mark('s-pro', 'known')
  c.toggle('edgeChecks', 'e-pro')
  c.toggle('contradictionAcks', 'e-con')
  assert.equal(c.getSnapshot().edgeChecks['e-pro'], true)
  await flight
  assert.deepEqual(c.getSnapshot().contradictionAcks, { 'e-con': true })
  c.undo()
  const { present } = c.getSnapshot()
  assert.equal(present.graph.nodes.find(n => n.id === 'goal').status, 'insufficient_source')
  assert.deepEqual(present.edgeChecks, {})
  assert.deepEqual(present.contradictionAcks, {})
})

test('transport checkpoints reject invalid toggles and retain only valid checks after merge', async () => {
  const c = createController({ expandNode: async () => insufficient })
  c.open(graph, 'paper')
  c.toggle('edgeChecks', 'e-con')
  c.toggle('contradictionAcks', 'e-pro')
  c.toggle('contradictionAcks', 'missing')
  assert.equal(c.getSnapshot().canUndo, false)
  c.mark('s-pro', 'known')
  c.toggle('edgeChecks', 'e-pro')
  c.toggle('contradictionAcks', 'e-con')
  await c.expand(parent, { focus: 'More?' })
  c.toggle('edgeChecks', 'e-pro')
  assert.deepEqual(c.getSnapshot().edgeChecks, {})
  assert.deepEqual(c.getSnapshot().contradictionAcks, { 'e-con': true })
  c.undo()
  assert.deepEqual(c.getSnapshot().edgeChecks, { 'e-pro': true })
})

test('top-up and frontier keep shared prerequisites demanded by any open path', () => {
  const diamond = {
    target: 'G', lens: 'concept',
    nodes: ['G', 'A', 'B', 'C'].map(id => ({
      id, title: id, oneLine: id, whyNeeded: id, type: id === 'G' ? 'goal' : 'concept',
      status: 'structured', source: { docId: 'paper', quote: id }, confidence: 1,
      childrenLoaded: false, mastery: id === 'A' ? 'known' : 'unknown',
    })),
    edges: ['AG', 'BG', 'CA', 'CB'].map(id => ({
      id, from: id[0], to: id[1], type: 'requires', required: true, confidence: 1, warrant: id,
    })),
  }
  for (const mastery of [{}, { A: 'skip' }, { A: 'unknown', B: 'known' }]) {
    const decision = nextTopUp(diamond, 10, new Set(), mastery)
    assert.equal(decision.node?.id, 'C')
    assert.equal(decision.depth, 2)
    assert.deepEqual(selectFrontier(diamond, { mastery }).now.map(r => r.node.id), ['C'])
  }
  for (const mastery of [{ B: 'known' }, { B: 'skip' }, { G: 'known' }]) {
    assert.equal(nextTopUp(diamond, 10, new Set(), mastery).reason, 'no_eligible')
    assert.ok(selectFrontier(diamond, { mastery }).inactive.some(r => r.node.id === 'C'))
  }
})

test('201 characters are rejected before transport without changing the draft', async () => {
  const requests = []
  const api = { async expandNode(input) { requests.push(input); return insufficient } }
  const draft = '  ' + '问'.repeat(201) + '  '
  const controller = createController(api)
  controller.open(graph, 'paper')
  controller.draft(parent, draft)
  const result = controller.expand(parent, { focus: draft })
  const learning = createLearningController(api)
  learning.open(graph, 'paper')
  learning.draft(parent, draft)
  const accepted = await learning.ask(parent, draft)
  assert.equal(requests.length, 0)
  assert.equal(result, 'unavailable')
  assert.equal(accepted, false)
  assert.equal(controller.getSnapshot().drafts[parent], draft)
  assert.equal(learning.getSnapshot().drafts[parent], draft)
  assert.equal(buildRequest(graph, parent, 'paper', true, { focus: draft }).focus, draft.trim())
})

test('200 characters are sent intact and success only clears the matching draft', async () => {
  assert.equal(MAX_FOCUS_CHARS, 200)
  const requests = []
  const c = createLearningController({ async expandNode(input) { requests.push(input); return insufficient } })
  c.open(graph, 'paper')
  const focus = '问'.repeat(200)
  c.draft(parent, ' ' + focus)
  assert.equal(await c.ask(parent, focus + ' '), true)
  assert.equal(requests.length, 1)
  assert.equal(requests[0].focus, focus)
  assert.equal(c.getSnapshot().drafts[parent], undefined)

  c.draft(parent, 'first')
  const flight = c.ask(parent, 'first')
  c.draft(parent, 'second')
  assert.equal(await flight, true)
  assert.equal(c.getSnapshot().drafts[parent], 'second')
})

test('a failed focus keeps the original draft through retry', async () => {
  let attempts = 0
  const c = createLearningController({ async expandNode() {
    if (++attempts === 1) throw new Error('offline')
    return insufficient
  } })
  c.open(graph, 'paper')
  c.draft(parent, ' why? ')
  assert.equal(await c.ask(parent, 'why?'), false)
  assert.equal(c.getSnapshot().drafts[parent], ' why? ')
  await c.retry()
  assert.equal(c.getSnapshot().drafts[parent], undefined)
})

globalThis.Deno = { env: { get: () => undefined } }
for (const status of [400, 404, 422, 200]) {
  test(`repair reuses the accepted mode after HTTP ${status} and charges each call once`, async t => {
    resetBudgetForTests()
    const attempts = { used: 0 }
    const config = { baseUrl: 'https://llm.test', apiKey: 'stub', model: 'stub', attempts }
    const bodies = []
    const fallback = status !== 200
    t.mock.method(globalThis, 'fetch', async (_, { body }) => {
      bodies.push(JSON.parse(body))
      if (fallback && bodies.length === 1) return new Response(null, { status })
      const content = bodies.length === (fallback ? 2 : 1) ? '{' : '{"ok":true}'
      return Response.json({ choices: [{ message: { content } }] })
    })
    const result = await generate(config, 'system', 'prompt', { repair: true })
    assert.deepEqual(result, { value: { ok: true } })
    assert.equal(bodies.length, fallback ? 3 : 2)
    assert.equal(attempts.used, bodies.length)
    const json = { type: 'json_object' }
    assert.deepEqual(bodies.map(body => body.response_format),
      fallback ? [json, undefined, undefined] : [json, json])
  })
}
