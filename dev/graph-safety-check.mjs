import assert from 'node:assert/strict'
import { ApiError, expandNode, extractTargets } from '../src/lib/api.ts'

globalThis.Deno = { env: { get: () => 'mock' } }
const { handler } = await import('../functions/app/handler.ts')
const goal = {
  id: 'goal', title: 'G', type: 'goal', oneLine: 'Goal', whyNeeded: 'Anchor',
  status: 'structured', source: null, confidence: 1, childrenLoaded: false, mastery: 'unknown',
}
const graph = { nodes: [goal], edges: [], target: goal.title, lens: 'concept' }
const quote = 'Each layer has two sub-layers.'
const request = {
  target: graph.target, lens: graph.lens, node: goal, mode: 'plan',
  maxChildren: 5, paperText: quote, allowExternal: false,
}
const invalid = (error) => error instanceof ApiError && error.code === 'invalid_response'
const original = structuredClone(graph)
globalThis.fetch = async () => Response.json({ ok: true })
let present = graph
await assert.rejects(async () => { present = await expandNode(request) }, invalid)
assert.deepEqual(present, original)
await assert.rejects(extractTargets(quote), invalid)

const { buildRequest } = await import('../src/graph/state/expand.ts')
const { merge, invalidateChecks } = await import('../src/graph/state/merge.ts')
const { depthFromGoal, nextTopUp } = await import('../src/graph/state/depth.ts')
const { validateGraph } = await import('../functions/app/validateGraph.ts')
const { isPrerequisiteEdge } = await import('../functions/app/contract.ts')

// Mock the HTTP boundary and the model separately, including the quote judge.
let model
globalThis.fetch = async (url, init) => {
  if (url.startsWith('/functions/')) return handler(new Request('https://local.test' + url, init))
  const { messages } = JSON.parse(init.body)
  if (messages[1].content.includes('F'.repeat(180))) {
    assert.equal(messages.map(m => m.content).join(' ').split('F'.repeat(180)).length, 2)
  }
  const output = messages[0].content.includes('引文核验器')
    ? { items: JSON.parse(messages[1].content).items.map(({ id }) => ({ id, support: 'yes', reason: 'OK' })) }
    : model
  return Response.json({ choices: [{ message: { content: JSON.stringify(output) } }] })
}
const child = (title) => ({
  title, type: 'concept', oneLine: 'Summary', whyNeeded: 'Reason', confidence: 0.8,
  source: { section: '3', quote },
})
const plan = (a, b) => ({
  status: 'structured',
  nodes: [{ ...child(a), key: 'a', parent: null }, { ...child(b), key: 'b', parent: 'a' }],
})
model = plan('A', 'B')
const batch = await expandNode(request)
const chain = merge(graph, batch).graph
assert.deepEqual([...depthFromGoal(chain).values()], [0, 1, 2])
assert.equal(nextTopUp(chain).node.title, 'B')
assert.equal(nextTopUp(chain, 0).reason, 'budget')

model = plan('X', ' x ')
const collapse = await expandNode(request)
assert.throws(() => merge(graph, collapse), /self_loop/)
assert.deepEqual(graph, original)
const loop = { ...chain, edges: [...chain.edges, { ...chain.edges[0], id: 'loop', to: chain.nodes[1].id }] }
assert.throws(() => depthFromGoal(loop), /self_loop/)
assert.throws(() => nextTopUp(loop), /self_loop/)

async function expand(title, focus) {
  model = {
    status: 'structured', children: [child(title)],
    edges: [{ from: 'child-1', to: goal.id, type: 'requires', confidence: 0.8, required: true, warrant: 'Needed' }],
  }
  return expandNode({ ...request, mode: 'children', focus })
}
const focused = buildRequest({
  ...graph, nodes: [{ ...goal, whyNeeded: 'R'.repeat(900) }],
}, 'goal', quote, false, { focus: 'F'.repeat(180) })
assert.equal(focused.node.whyNeeded.length, 900)
assert.equal(focused.focus.length, 180)
assert.equal(buildRequest(graph, 'goal', quote, true, { mode: 'plan' }).maxChildren, 5)
const x = await expand('X')
assert.equal((await expandNode(focused)).children.length, 1)
const y = await expand('Y', 'What else?')
assert.equal(x.children[0].id, y.children[0].id)
const first = merge(graph, x).graph
first.nodes[1].mastery = 'known'
const second = merge(first, y).graph
assert.deepEqual(second.nodes.slice(1).map(n => [n.id, n.mastery]), [['goal-c1', 'known'], ['goal-c2', 'unknown']])
assert.deepEqual(second.edges.map(e => e.from), ['goal-c1', 'goal-c2'])
assert.deepEqual(graph, original)

// Reusing both endpoints can create a cycle that was absent in both inputs.
model = plan('B', 'A')
const reversed = await expandNode(request)
const before = structuredClone(chain)
assert.throws(() => merge(chain, reversed), /cycle/)
assert.deepEqual(chain, before)
model = plan('x'.repeat(201), 'B')
await assert.rejects(expandNode(request), { code: 'invalid_json' })

await assert.rejects(expand('长'.repeat(201)), { code: 'invalid_json' })
model.children[0].title = 'Valid'
model.edges[0].to = 'wrong'
await assert.rejects(expandNode({ ...request, mode: 'children' }), { code: 'invalid_json' })
assert.deepEqual(graph, original)

const outside = structuredClone(batch)
for (const item of outside.children) {
  Object.assign(item, { external: true, source: null, sourceNote: 'Book' })
}
const withExternal = merge(graph, outside).graph
assert.deepEqual(withExternal.nodes.slice(1).map(n => n.externalDepth), [1, 2])
const third = structuredClone(outside)
third.children.push({ ...third.children[1], title: 'C', id: 'c' })
third.edges.push({ ...third.edges[1], id: 'third', from: 'c', to: third.children[1].id })
assert.throws(() => merge(graph, third), /budget/)
assert.throws(() => merge(graph, outside, { allowExternal: false }), /budget/)
assert.throws(() => merge(graph, batch, { remaining: 1 }), /budget/)
assert.deepEqual(graph, original)

const stronger = structuredClone(x)
stronger.edges[0].confidence = 0.95
stronger.edges[0].warrant = 'Better reason'
const upgraded = merge(second, stronger)
const [ex, ey] = second.edges
assert.deepEqual(upgraded.changedEdges, [ex.id])
assert.deepEqual(upgraded.reused, [ex.from])
assert.equal(upgraded.graph.edges.length, 2)
assert.equal(upgraded.graph.edges[0].warrant, 'Better reason')
assert.equal(ex.warrant, 'Needed')
const checks = { [ex.id]: true, [ey.id]: true }
assert.deepEqual(invalidateChecks(checks, upgraded.changedEdges), { [ey.id]: true })
assert.equal(checks[ex.id], true)
assert.deepEqual(merge(upgraded.graph, x).changedEdges, [])
assert.equal(merge(upgraded.graph, x).graph.edges[0].warrant, 'Better reason')
const branches = structuredClone(x)
branches.edges = ['supports', 'contradicts'].map(type => ({ ...x.edges[0], id: type, type }))
assert.deepEqual(merge(first, branches).graph.edges.map(e => e.type), ['requires', 'supports', 'contradicts'])

for (const patch of [
  { type: 'claim' }, { source: { section: '3', quote: 'Another source' } },
  { source: null, external: true, sourceNote: 'Book' },
]) {
  const distinct = structuredClone(x)
  Object.assign(distinct.children[0], patch)
  assert.equal(merge(first, distinct).added.length, 1)
}
const ambiguous = structuredClone(second)
ambiguous.nodes[2].title = ' x '
assert.equal(merge(ambiguous, x).added.length, 1)

const long = 'p'.repeat(200)
const deep = structuredClone(second)
deep.nodes[1].id = deep.edges[0].from = long
deep.nodes[2].id = deep.edges[1].from = 'w-c1'
const nested = structuredClone(y)
nested.parentId = nested.edges[0].to = long
nested.children[0].title = 'Z'
assert.equal(merge(deep, nested).added[0].id, 'w-c2')
assert.deepEqual(merge(deep, nested), merge(deep, nested))

for (const [type, required, expected] of [
  ['requires', false, true], ['supports', true, false], ['contradicts', true, false],
  ['exemplifies', true, false], ['thematic', true, false], ['defines', false, false],
  ['assumes', true, true], ['precedes', false, false], ['derives', true, true],
]) assert.equal(isPrerequisiteEdge({ type, required }), expected)
assert.equal(isPrerequisiteEdge({ type: 'requires', frame: true, required: true }), false)
const shared = structuredClone(chain)
shared.edges.unshift({ ...shared.edges[1], id: 'shortcut', to: goal.id })
shared.nodes.reverse()
assert.equal(depthFromGoal(shared).get(chain.nodes[2].id), 2)
shared.edges.push({ ...chain.edges[0], id: 'context', type: 'supports', to: chain.nodes[2].id })
assert.throws(() => validateGraph(shared), /cycle/)
const context = structuredClone(chain)
context.edges[0].type = 'supports'
assert.deepEqual([...depthFromGoal(context)], [['goal', 0]])
assert.equal(nextTopUp(context).reason, 'no_eligible')
const peers = structuredClone(second)
peers.nodes.reverse()
assert.equal(nextTopUp(peers).node.id, 'goal-c2')
for (const node of peers.nodes) node.mastery = 'unknown'
assert.equal(nextTopUp(peers).node.id, 'goal-c1')
peers.nodes[0].main = true
assert.equal(nextTopUp(peers).node.id, 'goal-c2')
assert.equal(nextTopUp(peers, 10, new Set(['goal-c2'])).node.id, 'goal-c1')
assert.equal(nextTopUp(peers, 10, new Set(['goal-c2', 'goal-c1'])).reason, 'attempts')
// Marked known or skipped branches are not auto-expanded.
const marked = structuredClone(chain)
marked.nodes.find(n => n.id === 'goal-c2').mastery = 'known'
assert.equal(nextTopUp(marked).node.id, 'goal-c1')
marked.nodes.find(n => n.id === 'goal-c1').mastery = 'skip'
assert.equal(nextTopUp(marked).reason, 'no_eligible')
// An external leaf at learning depth 3 must not block a shallower expandable node.
const extChain = structuredClone(chain)
extChain.nodes.push({
  ...chain.nodes[2], id: 'ext', title: 'External', type: 'external', external: true,
  childrenLoaded: true, source: null,
})
extChain.edges.push({ ...chain.edges[1], id: 'ext-edge', from: 'ext', to: chain.nodes[2].id })
assert.equal(depthFromGoal(extChain).get('ext'), 3)
assert.equal(nextTopUp(extChain).node.id, chain.nodes[2].id)
assert.throws(() => validateGraph({ ...chain, nodes: [...chain.nodes, goal] }), /duplicate_node/)
assert.throws(() => validateGraph({ ...chain, nodes: chain.nodes.slice(0, 2) }), /missing_endpoint/)
assert.throws(() => validateGraph({ ...chain, edges: [...chain.edges, chain.edges[0]] }), /duplicate_edge/)

// Malformed successes never reach a commit. Inject NaN/Infinity directly at the JSON boundary.
const reply = data => { globalThis.fetch = async () => ({ ok: true, json: async () => data }) }
for (const mutate of [
  b => { b.status = 'maybe' },
  b => { b.parentId = 'wrong' },
  b => { b.verification.checked = -1 },
  b => { b.children[0].type = 'other' },
  b => { b.children[0].title = '长'.repeat(201) },
  b => { b.children[0].confidence = Infinity },
  b => { b.children[0].source = null },
  b => { b.children[0].source.support = 'other' },
  b => { b.children[0].externalSources = [] },
  b => { b.children[1].id = b.children[0].id },
  b => { b.children[0].id = goal.id },
  b => { b.edges[0].type = 'other' },
  b => { b.edges[0].confidence = NaN },
  b => { b.edges[0].warrant = ' ' },
  b => { b.edges[0].from = goal.id },
  b => { b.edges[0].to = 'missing' },
  b => { b.edges[0].to = b.edges[0].from },
  b => { b.edges[0].to = b.edges[1].from },
  b => { b.edges[0].id = b.edges[1].id },
  b => { b.edges.pop() },
  b => { b.children.push(...b.children, ...b.children) },
]) {
  const bad = structuredClone(batch)
  mutate(bad)
  reply(bad)
  await assert.rejects(async () => { present = merge(present, await expandNode(request)).graph }, invalid)
  assert.deepEqual(present, original)
}
reply({ ...batch, extra: 'future' })
assert.equal((await expandNode(request)).extra, 'future')
await assert.rejects(expandNode({ ...request, mode: 'children' }), invalid)
const empty = { ...batch, children: [], edges: [], verification: { ...batch.verification, checked: 0 } }
reply(empty)
await assert.rejects(expandNode(request), invalid)
reply({ ...empty, stopReason: 'No sources' })
assert.equal(merge(graph, await expandNode(request)).graph.nodes[0].childrenLoaded, true)
const target = {
  title: 'Goal', gloss: 'Summary', kind: 'claim', type: 'conclusion', confidence: 0.9,
  lens: 'concept', decomposable: true, decomposeReason: 'Steps', reason: 'Reason',
}
const targets = { ok: true, recommended: 0, candidates: [target] }
reply(targets)
assert.deepEqual(await extractTargets(quote), targets)
for (const bad of [
  { ...targets, recommended: 1 }, { ...targets, candidates: Array(4).fill(target) },
  ...[{ kind: 'new' }, { type: 'new' }, { lens: 'new' }, { confidence: -0.1 },
    { title: 'T'.repeat(201) }].map(patch => ({ ...targets, candidates: [{ ...target, ...patch }] })),
]) {
  reply(bad)
  await assert.rejects(extractTargets(quote), invalid)
}
console.log('graph safety: handler → API → merge → validation → depth and top-up passed')
