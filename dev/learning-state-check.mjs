import assert from 'node:assert/strict'
import { createLearningController } from '../src/graph/learningState.ts'
import { availableActions } from '../src/state/availableActions.ts'
import { computeNeededIds } from '../src/graph/visibility.ts'
import { stateFixtureGraph as graph } from '../src/graph/stateFixtures.ts'

const p = 's-contested', child = 's-pro', proof = 'e-pro', objection = 'e-con'
const c = createLearningController({})
const read = c.getSnapshot
const check = id => c.toggle('edgeChecks', id)
const ack = id => c.toggle('contradictionAcks', id)

c.open(graph, '')
c.mark(p, 'known')
c.mark(child, 'known')
check(proof)
assert.ok(!read().derived[p])
c.mark(child, 'unknown')
assert.equal(read().mastery[p], 'known')
assert.equal(read().manualMastery[p], 'known')

c.open(graph, '')
c.mark(child, 'known')
check(proof)
assert.ok(read().derived[p])
const before = read()
c.mark(child, 'unknown')
assert.equal(read().mastery[p], 'unknown')
assert.ok(!read().edgeChecks[proof])
assert.ok(before.edgeChecks[proof])
c.undo()
assert.equal(read().mastery[p], 'known')
assert.ok(read().derived[p] && read().edgeChecks[proof])
c.mark(p, 'unknown', objection)
assert.ok(read().derived[p], 'a contradiction cannot be withdrawn as proof')
c.mark(p, 'unknown', proof)
assert.ok(!read().edgeChecks[proof])
assert.equal(read().mastery[p], 'unknown')
c.undo()
assert.ok(read().derived[p] && read().edgeChecks[proof])
ack(objection)
c.reset()
c.reset() // An accidental repeat must not destroy the recovery point.
assert.deepEqual(read().manualMastery, {})
assert.deepEqual(read().edgeChecks, {})
assert.deepEqual(read().contradictionAcks, {})
c.undo()
assert.ok(read().contradictionAcks[objection] && read().edgeChecks[proof] && read().derived[p])
c.undo()
assert.equal(read().canUndo, false, 'Reset discarded earlier history')

const node = (id, extra) => ({
  id, title: id, oneLine: 'Summary', whyNeeded: 'Reason', confidence: 1,
  type: id === 'goal' ? 'goal' : 'concept', status: 'structured',
  source: { docId: 'paper', section: 'A', quote: 'Source text' },
  mastery: 'unknown', childrenLoaded: false, ...extra,
})
const edge = (from, to, type = 'requires', required = true) => ({
  id: from + to, from, to, type, required, confidence: 1, warrant: from + ' explains ' + to,
})
const root = { nodes: [node('goal')], edges: [], target: 'G', lens: 'concept' }
const plan = {
  ...root, nodes: [node('goal'), node('A'), node('B')],
  edges: [edge('A', 'goal'), edge('B', 'A')],
}
c.open(plan, '')
c.draft('A', 'More?')
c.setStrict(true)
assert.ok(!read().canUndo)
c.mark('B', 'learning')
check('BA')
assert.ok(!read().edgeChecks.BA && !read().derived.A)
c.mark('B', 'known')
check('BA')
assert.ok(read().derived.A && !read().graph.nodes[1].childrenLoaded)
check('Agoal')
assert.ok(read().derived.goal)
c.mark('A', 'skip')
assert.ok(!read().derived.A && !read().derived.goal)
c.mark('A', 'unknown')
assert.ok(read().derived.A, 'recover restores proof from intact incoming steps')
assert.ok(!read().edgeChecks.Agoal)
c.undo()
assert.equal(read().mastery.A, 'skip')
c.undo()
assert.ok(read().derived.A && read().derived.goal)
c.mark('B', 'unknown')
assert.deepEqual(read().edgeChecks, {})
assert.equal(read().mastery.goal, 'unknown')
c.undo()
assert.ok(read().derived.goal && read().edgeChecks.Agoal && read().edgeChecks.BA)
c.undo()
assert.ok(read().derived.A && !read().derived.goal)
c.undo()
assert.ok(!read().derived.A && !read().edgeChecks.BA)
c.undo()
assert.equal(read().mastery.B, 'learning')
c.undo()
assert.ok(!read().canUndo)

c.open(plan, '')
c.mark('A', 'skip')
c.mark('B', 'known')
check('BA')
assert.ok(!read().edgeChecks.BA, 'skipped parent does not accept new confirmations')
c.mark('A', 'unknown')
check('BA')
assert.ok(read().derived.A)

// Even a checked path cannot use a node explicitly marked as still learning.
c.open(plan, '')
c.mark('A', 'learning')
c.mark('B', 'known')
check('BA')
check('Agoal')
assert.equal(read().mastery.A, 'learning')
assert.ok(!read().derived.A && !read().derived.goal)
c.mark('A', 'unknown')
assert.ok(read().derived.A)
c.undo()
assert.equal(read().mastery.A, 'learning')

// Shared premise, independent parent sources and non-topological confirmation order.
const shared = { ...plan, nodes: [...plan.nodes, node('C')],
  edges: [edge('C', 'B', 'supports'), edge('A', 'goal'), edge('C', 'A'), edge('B', 'goal')] }
c.open(shared, '')
for (const id of ['B', 'C']) c.mark(id, 'known')
for (const id of ['Bgoal', 'CA', 'CB', 'Agoal']) check(id)
assert.ok(read().derived.goal && read().derived.A && !read().derived.B)
c.mark('C', 'unknown')
assert.deepEqual(read().edgeChecks, { Bgoal: true, CB: true })
assert.equal(read().mastery.B, 'known')
assert.equal(read().mastery.A, 'unknown')
c.undo()
assert.ok(read().derived.goal && read().edgeChecks.CA && read().edgeChecks.Agoal)

// Hand example from the spec. Skip removes a learning blocker but never supplies proof.
const worked = {
  ...root,
  nodes: ['goal','A','B','C','D','E','S','R'].map(id =>
    node(id, { main: id === 'C', external: id === 'E' })),
  edges: [
    edge('A', 'goal'), edge('B', 'goal'), edge('C', 'A'), edge('D', 'A'),
    edge('E', 'D'), edge('S', 'A', 'supports'), edge('R', 'A', 'contradicts', false),
  ],
}
c.open(worked, '')
c.mark('E', 'skip')
const needed = computeNeededIds(worked, read().mastery, read().derived)
assert.ok(needed.has('D') && !needed.has('E'))
check('ED')
assert.ok(!read().derived.D)
for (const id of ['C', 'D']) c.mark(id, 'known')
check('DA')
check('CA')
assert.ok(!read().derived.A, 'missing support')
for (const id of ['A', 'B']) c.mark(id, 'known')
assert.equal(read().mastery.goal, 'unknown')
assert.deepEqual(read().derived, {})
ack('RA')
assert.ok(read().contradictionAcks.RA)
c.undo()
assert.ok(!read().contradictionAcks.RA)
c.mark('S', 'known')
check('SA')
assert.ok(!read().derived.A)
c.mark('A', 'unknown', 'DA')
assert.deepEqual(read().edgeChecks, { CA: true, SA: true })
check('DA')
assert.ok(read().derived.A)
c.mark('A', 'learning', 'CA')
assert.equal(read().mastery.A, 'learning')
assert.ok(!read().edgeChecks.CA && read().edgeChecks.DA && read().edgeChecks.SA)
c.undo()
assert.ok(read().derived.A)
c.mark('C', 'skip')
assert.ok(!read().derived.A && !read().edgeChecks.CA)
c.undo()
assert.ok(read().derived.A)
const saved = JSON.parse(JSON.stringify(read()))
assert.deepEqual(saved.present.manualMastery, read().manualMastery)
c.open(worked, '', false, 'live', { initial: root, present: saved.present })
assert.ok(read().derived.A && !read().manualMastery.A)
assert.equal(read().manualMastery.D, 'known')
c.reset()
assert.deepEqual(read().graph, root)
c.undo()
assert.deepEqual(read().graph, worked)
assert.ok(read().derived.A)
c.reset()
const cleared = JSON.parse(JSON.stringify(read()))
c.open(cleared.graph, '', false, 'live', cleared)
assert.deepEqual(read().derived, {})
assert.deepEqual(read().manualMastery, {})
assert.deepEqual(read().edgeChecks, {})

for (const [status, frame, frameNode] of [
  ['insufficient_source', false, false], ['structured', true, false], ['structured', false, true],
]) {
  c.open({ ...root, nodes: [node('goal', { status }), node('X', { frame: frameNode })],
    edges: [{ ...edge('X', 'goal', 'supports', false), frame }] }, '')
  c.mark('X', 'known')
  check('Xgoal')
  assert.ok(!read().derived.goal && !read().edgeChecks.Xgoal)
}

c.open(worked, '')
for (let i = 0; i < 21; i++) ack('RA')
for (let i = 0; i < 20; i++) {
  assert.ok(read().canUndo)
  c.undo()
}
assert.ok(!read().canUndo && read().contradictionAcks.RA)
c.undo()
c.undo()
assert.ok(read().contradictionAcks.RA)

// A deferred transport exercises the actual t06 token and merge path.
const requests = []
const live = createLearningController({
  expandNode(input, signal) {
    const { resolve, promise } = Promise.withResolvers()
    requests.push({ signal, reply(title) {
      const parentId = input.node.id
      resolve({ parentId, status: 'structured', children: [node(title)], edges: [edge(title, parentId)] })
    } })
    return promise
  },
})
const tick = () => new Promise(resolve => setImmediate(resolve))
const current = live.getSnapshot
const build = live.start(root, 'text', false)
requests[0].reply('first')
await tick()
assert.equal(current().operation.status, 'toppingUp')
const first = current().graph.nodes[1].id
live.mark(first, 'known')
assert.equal(live.start(root, 'text', false), build)
requests[1].reply('second')
await build
assert.equal(current().mastery[first], 'known')
assert.equal(current().graph.nodes.length, 3)
live.undo()
assert.equal(current().mastery[first], 'unknown')
assert.equal(current().graph.nodes.length, 3)
assert.ok(!current().canUndo)
const expansion = live.expand(first, { focus: 'More?' })
live.mark(first, 'learning')
requests.at(-1).reply('extra')
await expansion
assert.equal(current().graph.nodes.length, 4)
assert.equal(current().mastery[first], 'learning')
live.undo()
assert.equal(current().graph.nodes.length, 3)
assert.equal(current().mastery[first], 'learning')
live.undo()
assert.ok(!current().canUndo)
const added = live.expand(first, { focus: 'Other?' })
requests.at(-1).reply('extra')
await added
live.mark(first, 'skip')
live.reset()
assert.equal(current().graph.nodes.length, 3)
assert.equal(current().mastery[first], 'unknown')
live.undo()
assert.equal(current().graph.nodes.length, 4)
assert.equal(current().mastery[first], 'skip')
live.reset()
assert.equal(current().graph.nodes.length, 3)

for (const action of ['undo', 'reset']) {
  const pending = live.start(root, 'text', false)
  requests.at(-1).reply('first')
  await tick()
  live.mark(first, 'known')
  const late = requests.at(-1)
  live[action]()
  assert.ok(late.signal.aborted)
  assert.equal(current().mastery[first], 'unknown')
  assert.equal(current().graph.nodes.length, 2)
  const interrupted = current()
  late.reply('obsolete')
  await pending
  assert.equal(current(), interrupted)
}
// Stronger evidence changes two warrants on existing IDs in one merge.
const upgrade = createLearningController({
  async expandNode() {
    return { parentId: 'A', status: 'structured', children: [node('B'), node('R')],
      edges: [edge('B', 'A'), edge('R', 'A', 'contradicts', false)] }
  },
})
const original = {
  ...plan, nodes: [...plan.nodes, node('R')],
  edges: [plan.edges[0], ...[plan.edges[1], edge('R', 'A', 'contradicts', false)]
    .map(e => ({ ...e, warrant: 'old', confidence: 0.2 }))],
}
upgrade.open(original, '')
upgrade.mark('B', 'known')
upgrade.toggle('edgeChecks', 'BA')
upgrade.toggle('contradictionAcks', 'RA')
assert.ok(upgrade.getSnapshot().derived.A)
await upgrade.expand('A', { focus: 'Stronger evidence?' })
assert.ok(!upgrade.getSnapshot().edgeChecks.BA && !upgrade.getSnapshot().contradictionAcks.RA)
assert.equal(upgrade.getSnapshot().mastery.A, 'unknown')
upgrade.undo()
assert.equal(upgrade.getSnapshot().graph, original)
assert.ok(upgrade.getSnapshot().derived.A && upgrade.getSnapshot().contradictionAcks.RA)

live.open(plan, 'text')
live.mark('B', 'known')
live.toggle('edgeChecks', 'BA')
live.toggle('edgeChecks', 'Agoal')
assert.ok(current().derived.goal)
assert.ok(!availableActions(current(), 'A').canExpand && availableActions(current(), 'A').canFocus)
assert.equal(live.expand('A'), 'unavailable')
const focused = live.expand('A', { focus: 'More prerequisites?' })
requests.at(-1).reply('new premise')
await focused
assert.equal(current().mastery.A, 'unknown')
assert.ok(!current().edgeChecks.Agoal && current().edgeChecks.BA)
live.undo()
assert.ok(current().derived.goal && current().edgeChecks.Agoal)
live.mark('A', 'known')
assert.ok(!current().derived.A && current().derived.goal)
assert.equal(live.expand('A'), 'unavailable')

// Marks made while the initial build is pending suppress that branch's top-up.
{
  const calls = []
  const deferred = createLearningController({
    expandNode(input) {
      const { resolve, promise } = Promise.withResolvers()
      calls.push({ input, resolve })
      return promise
    },
  })
  const building = deferred.start(root, 'text', false)
  calls[0].resolve({
    parentId: 'goal', status: 'structured',
    children: [node('A'), node('B')],
    edges: [edge('A', 'goal'), edge('B', 'goal')],
  })
  await tick()
  assert.equal(calls.length, 2)
  const b = deferred.getSnapshot().graph.nodes.find(n => n.title === 'B').id
  deferred.mark(b, 'known')
  calls[1].resolve({ parentId: calls[1].input.node.id, status: 'structured', children: [], edges: [], stopReason: 'none' })
  await building
  assert.equal(calls.length, 2)
  assert.ok(calls.every(call => call.input.node.id !== b))
}

console.log('learning-state: source separation, proofs, history, baseline and cancellation passed')
