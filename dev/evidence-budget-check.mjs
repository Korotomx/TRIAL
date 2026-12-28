import assert from 'node:assert/strict'
import test from 'node:test'
import { handler } from '../functions/app/handler.ts'
import { limiter } from '../functions/app/rateLimit.ts'
import { isPrerequisiteEdge } from '../functions/app/contract.ts'
import * as api from '../src/lib/api.ts'
import { merge } from '../src/graph/state/merge.ts'
import { computeNeededIds } from '../src/graph/visibility.ts'
import { getFinalChain, getSteps, isParentEligible } from '../src/graph/derivation.ts'

globalThis.Deno = { env: { get: () => 'mock' } }
const quote = 'The source describes two independent perspectives on this problem.'
const goal = { id: 'goal', type: 'goal', title: 'Target', status: 'structured', oneLine: 'Goal', whyNeeded: 'Anchor' }
const graph = { nodes: [goal], edges: [], target: goal.title, lens: 'concept' }
const input = { node: goal, target: goal.title, lens: 'concept', paperText: quote, maxChildren: 5 }
const child = title => ({ title, type: 'concept', oneLine: title, whyNeeded: 'Needed', confidence: 0.9, source: { quote, section: 'I' } })
const ext = title => ({ ...child(title), external: true, source: null, sourceNote: 'Background', externalSources: [] })
const relation = type => ({ type, required: type === 'requires', warrant: 'Reason for ' + type })
const batch = children => ({
  status: 'structured', children,
  edges: children.map((_, i) => ({ from: 'child-' + (i + 1), to: goal.id, confidence: 0.8, ...relation('requires') })),
})
const plan = (nodes, status = 'structured') => ({
  nodes: nodes.map((n, i) => ({ key: String(i), parent: null, ...n })), status,
})
const atomic = { ...batch([]), status: 'atomic_skill' }
async function run(first, extra = {}, frame = [], forced = batch([])) {
  limiter.resetForTests()
  const body = { ...input, ...('nodes' in first ? { mode: 'plan' } : {}), ...extra }
  globalThis.fetch = async (_, init) => {
    const { messages } = JSON.parse(init.body)
    const prompt = messages[0].content
    const payload = JSON.parse(messages[1].content)
    const answer = prompt.includes('引文核验器')
      ? { items: payload.items.map(({ id }) => ({ id, support: 'yes', reason: 'OK' })) }
      : prompt.includes('理解框架') ? { children: frame }
      : payload.forceExternal ? forced : first
    return Response.json({ choices: [{ message: { content: JSON.stringify(answer) } }] })
  }
  const response = await handler(new Request('https://local.test/app/expand', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }))
  const data = await response.json()
  if (data.ok) assert.ok(api.isExpandResponse(data, body), 'client must accept server response')
  return data
}
const original = ['a', 'b', 'c', 'd'].map(child)
const external = ['u', 'v', 'w'].map(ext)
const bad = { ...child('bad'), source: { quote: 'This made-up quotation does not occur anywhere.' } }
for (const maxChildren of [5, 4]) test('four originals take priority within ' + maxChildren, async () => {
  const res = await run(batch([...external, ...original]), { maxChildren })
  assert.equal(res.children.length, maxChildren)
  assert.equal(res.verification.external, maxChildren - 4)
  assert.equal(res.verification.budgetSkipped, 7 - maxChildren)
})
test('plan uses the hard cap of five regardless of smaller legacy maxChildren', async () => {
  const full = await run(plan([...original, ...external]), { maxChildren: 4 })
  assert.deepEqual(full.children.map(c => c.title), ['a', 'b', 'c', 'd', 'u'])
  const legacy = await run(plan(original), { maxChildren: 3 })
  assert.deepEqual(legacy.children.map(c => c.title), ['a', 'b', 'c', 'd'])
})
for (const [options, count] of [[{ externalUsed: 11 }, 1], [{ externalUsed: 12 }, 0],
  [{ externalDepth: 2 }, 0], [{ allowExternal: false }, 0]]) {
  test('frame budget ' + JSON.stringify(options), async () => {
    const res = await run(atomic, options, external)
    assert.equal(res.children.length, count)
    assert.equal(res.verification.droppedExternalNodes, 3 - count)
  })
  test('plan budget ' + JSON.stringify(options), async () => {
    const res = await run(plan([child('a'), ...external]), options)
    assert.equal(res.verification.external, count)
    assert.equal(res.verification.externalDropped, 3 - count)
  })
}
test('external depth accumulates through originals in a plan', async () => {
  const res = await run(plan([ext('A'), { ...child('B'), parent: '0' }, { ...ext('C'), parent: '1' }]), { externalDepth: 1 })
  assert.deepEqual(res.children.map(c => c.title), ['A', 'B'])
})
const pro = { ...child('pro'), relation: relation('supports') }
const con = { ...child('con'), edgeType: 'contradicts', required: false, warrant: 'Exception' }
test('contested reserves both surviving sides', async () => {
  const res = await run(plan(['p1', 'p2', 'p3', 'p4'].map(child).concat(pro, con), 'contested'))
  assert.equal(res.children.length, 5)
  assert.deepEqual(res.edges.map(e => e.type).filter(t => t !== 'requires'), ['supports', 'contradicts'])
  assert.equal(res.edges.find(e => e.type === 'contradicts').warrant, 'Exception')
})
test('lost side is marked, survivor keeps type', async () => {
  const res = await run(plan([{ ...pro, source: bad.source }, con], 'contested'))
  assert.deepEqual(res.edges.map(e => e.type), ['contradicts'])
  assert.match(res.stopReason, /另一侧未核实/)
})
test('reattachment cannot recycle the old warrant', async () => {
  const res = await run(plan([bad, { ...child('descendant'), parent: '0' }]))
  assert.equal(res.edges[0].required, false)
  assert.equal(isPrerequisiteEdge(res.edges[0]), false)
  assert.match(res.edges[0].warrant, /待核查/)
})
test('reject disconnected children', async () => {
  assert.equal((await run({ ...batch(original), edges: [] })).error, 'invalid_json')
})
test('reject ambiguous plans, conflicting edges and bad enums', async () => {
  for (const first of [{ ...batch(original), nodes: null }, plan([pro, { ...con, key: '0' }]),
    plan([{ ...pro, edgeType: 'requires' }]), plan([{ ...pro, relation: relation('typo') }]),
    plan([{ ...pro, parent: 'missing' }]), plan([{ ...con, to: 'wrong' }])]) {
    assert.equal((await run(first)).error, 'invalid_json')
  }
})
test('frame retains slots across filtering', async () => {
  const res = await run(atomic, { allowExternal: false }, [bad, ...original.slice(1, 3)])
  assert.deepEqual(res.edges.map(e => e.type), ['supports', 'derives'])
  assert.ok(res.edges.every(e => e.frame && !e.required && !isPrerequisiteEdge(e)))
})
test('frame is visible in graph and exported explanation', async () => {
  const res = await run(atomic, {}, original.slice(0, 3))
  const g = merge(graph, res).graph
  const ids = api.includeContext(g, computeNeededIds(g, {}), {})
  assert.equal(ids.size, 4)
  assert.match(api.explanationMarkdown(g), /defines.*a/s)
  assert.match(api.explanationMarkdown(g), /derives.*c/s)
})
for (const frame of [true, false]) test(frame ? 'frame does not derive' : 'insufficient optional support does not derive', () => {
  const g = { nodes: [{ ...goal, childrenLoaded: true, status: frame ? 'structured' : 'insufficient_source' }, { id: 'x', frame }],
    edges: [{ id: 'e', from: 'x', to: 'goal', ...relation('supports'), frame }] }
  assert.equal(isParentEligible(g, 'goal', { x: 'known' }).eligible, false)
  assert.equal(getSteps(g, 'goal').supportSteps.length, 0)
  assert.equal(getFinalChain(g, { goal: true }).edges.length, 0)
})
test('forced uses first answer status even for missing edge', async () => {
  const res = await run(atomic, {}, [], { ...atomic, children: [ext('example')] })
  assert.equal(res.edges[0].type, 'exemplifies')
  assert.equal(res.edges[0].required, false)
})
test('count each discarded node or reference once across fallback attempts', async () => {
  const invalid = { ...ext('broken'), sourceNote: '' }
  const first = { ...batch([invalid]), status: 'unknown' }
  const forced = batch([{ ...ext('ok'), externalSources: [{}] }, ext('excess')])
  const res = await run(first, { externalUsed: 11 }, [invalid], forced)
  const v = res.verification
  assert.deepEqual([v.external, v.droppedExternalNodes, v.droppedRefs, v.budgetSkipped, v.externalDropped], [1, 3, 1, 1, 4])
})

test('contested grandchild becomes background after losing its parent', async () => {
  const res = await run(plan([pro, { ...con, source: bad.source }, { ...child('context'), parent: '1' }], 'contested'))
  assert.deepEqual(res.edges.map(e => [e.type, e.required, e.to]), [
    ['supports', false, 'goal'], ['thematic', false, 'goal'],
  ])
  assert.match(res.stopReason, /另一侧未核实/)
  assert.equal(res.verification.substringDropped, 1)
})
test('4+3 with one external seat left, depth exhausted or strict source', async () => {
  for (const [options, count] of [[{ externalUsed: 11 }, 1], [{ externalDepth: 2 }, 0], [{ allowExternal: false }, 0]]) {
    const res = await run(batch([...original, ...external]), options)
    assert.equal(res.children.length, 4 + count)
    assert.equal(res.externalDropped, 3 - count)
    assert.equal(res.verification.budgetSkipped, 3 - count)
  }
})
test('frame retains original role when only the last slot fits', async () => {
  const res = await run(atomic, { externalDepth: 2 }, [bad, ext('why'), child('how')])
  const g = merge(graph, res).graph
  assert.deepEqual(api.explanations(g).map(r => r.slot), ['derives'])
  assert.ok(api.includeContext(g, computeNeededIds(g, {}), {}).has(g.nodes[1].id))
  assert.match(api.explanationMarkdown(g), /derives.*how/)
})
test('invalid 200 frame, counters, depth and relation are not committable', async () => {
  const res = await run(atomic, {}, [child('what'), ext('why'), child('how')])
  for (const change of [
    d => { d.children[1].frameSlot = 'defines' },
    d => { d.edges[1].frame = false },
    d => { d.edges[1].required = true },
    d => { d.edges[1].type = 'other' },
    d => { d.externalDropped = 2 },
    d => { d.verification.droppedRefs = -1 },
    d => { d.verification.droppedExternalNodes++ },
    d => { d.verification.budgetSkipped = 0.5 },
  ]) {
    const copy = structuredClone(res)
    change(copy)
    globalThis.fetch = async () => Response.json(copy)
    await assert.rejects(api.expandNode(input), { code: 'invalid_response' })
  }
  assert.equal(api.isExpandResponse(res, { ...input, externalDepth: 2 }), false)
  assert.equal(api.isExpandResponse(res, { ...input, externalUsed: 12 }), false)
})
test('plan and frame keep independent reference counts', async () => {
  const broken = { ...ext('broken'), externalSources: [null, {}] }
  for (const res of [await run(plan([broken])), await run(atomic, {}, [broken])]) {
    assert.equal(res.verification.droppedRefs, 2)
    assert.equal(res.verification.droppedExternalNodes, 0)
    assert.equal(res.externalDropped, 2)
  }
})
test('plan ill_structured retains guidance, filtered empty explains next action', async () => {
  const res = await run({ ...plan([], 'ill_structured'), questions: ['Scope?'], lenses: ['theme'] })
  assert.deepEqual(res.lenses, ['theme'])
  assert.deepEqual(res.questions, ['Scope?'])
  const empty = await run(plan([bad]))
  assert.equal(empty.status, 'insufficient_source')
  assert.match(empty.stopReason, /核验.*补充/)
})
test('omitted child limit defaults to three while plan keeps the hard cap', async () => {
  const res = await run(plan(original), { maxChildren: undefined })
  assert.equal(res.children.length, 4)
  const children = await run(batch(original), { maxChildren: undefined })
  assert.equal(children.children.length, 3)
  for (const extra of [{ mode: null }, { maxChildren: 6 }, { externalDepth: -1 }, { externalUsed: 1.5 },
    { node: { ...goal, status: 'bad' } }, { lens: null }, { allowExternal: null }, { figureCaptions: [null] }]) {
    assert.deepEqual(await run(batch(original), extra), { ok: false, error: 'invalid_input' })
  }
})
test('JSON syntax gets one repair, ambiguous structure gets none, raw output stays private', async () => {
  for (const [content, attempts] of [['private text', 2], [JSON.stringify({ ...plan([]), children: [] }), 1]]) {
    limiter.resetForTests()
    let calls = 0
    globalThis.fetch = async () => {
      calls++
      return Response.json({ choices: [{ message: { content } }] })
    }
    const response = await handler(new Request('https://local.test/app/expand', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...input, mode: 'plan' }),
    }))
    assert.equal(calls, attempts)
    assert.equal(response.status, 400)
    assert.deepEqual(await response.json(), { ok: false, error: 'invalid_json' })
  }
})
test('unchecked external counterpoint cannot replace lost evidence', async () => {
  const res = await run(plan([pro, { ...con, source: bad.source }, {
    ...ext('unverified side'), relation: relation('contradicts'),
  }], 'contested'))
  assert.match(res.stopReason, /另一侧未核实/)
  assert.equal(api.isExpandResponse({ ...res, stopReason: undefined }, { ...input, mode: 'plan' }), false)
})
test('overfull frame counts discarded rows of both kinds', async () => {
  const res = await run(atomic, {}, [...original, ext('extra')])
  assert.equal(res.verification.budgetSkipped, 2)
  assert.equal(res.externalDropped, 1)
})
test('bad reference syntax is pruned before a client can receive it', async () => {
  const ref = { title: 'site', url: 'http:example.test', kind: 'docs', trust: 'low', trustReason: 'ok' }
  const res = await run(batch([{ ...ext('bad url'), externalSources: [ref] }]))
  assert.equal(res.verification.droppedRefs, 1)
})

test('deduped graph enforces 12 external nodes and preserves read-only overages', async () => {
  let g = graph
  for (let i = 0; i < 11; i += 3) {
    const items = Array.from({ length: Math.min(3, 11 - i) }, (_, j) => ext('E' + (i + j)))
    g = merge(g, await run(batch(items))).graph
  }
  // A stale advisory count cannot override the actual graph at commit.
  const reused = await run(batch([ext('E0'), ext('last')]))
  const next = merge(g, reused)
  assert.equal(next.added.length, 1)
  assert.equal(next.graph.nodes.filter(n => n.external).length, 12)
  const stale = await run(batch([ext('over')]))
  assert.throws(() => merge(next.graph, stale), /budget/)
  const legacy = {
    ...next.graph,
    nodes: [...next.graph.nodes, { ...next.graph.nodes[1], id: 'extra' }],
    edges: [...next.graph.edges, { ...next.graph.edges[0], from: 'extra', id: 'extra-edge' }],
  }
  const before = structuredClone(legacy)
  const increment = await run(batch([child('more')]))
  assert.throws(() => merge(legacy, increment), /budget/)
  assert.deepEqual(legacy, before)
})
test('a shared external node on a longer parent path cannot hide behind a shortcut', async () => {
  const first = await run(plan([ext('A'), { ...ext('B'), parent: '0' }]))
  const g = merge(graph, first).graph
  const shared = await run(plan([ext('B'), { ...ext('C'), parent: '0' }]))
  assert.throws(() => merge(g, shared), /budget/)
  assert.equal(g.nodes.length, 3)
  const tooDeep = await run(plan([ext('A'), { ...ext('B'), parent: '0' }, child('C')]))
  tooDeep.edges.push({ ...tooDeep.edges[1], id: 'shortcut', to: goal.id })
  assert.equal(api.isExpandResponse(tooDeep, { ...input, mode: 'plan', externalDepth: 1 }), false)
})
