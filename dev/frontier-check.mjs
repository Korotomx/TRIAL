import assert from 'node:assert/strict'
import { selectFrontier } from '../src/graph/frontier.ts'
import { buildLearningPlanMarkdown } from '../src/lib/exportMarkdown.ts'

const node = id => ({
  id, title: id, type: id === 'G' ? 'goal' : 'concept', main: id === 'C',
  confidence: .8, mastery: 'unknown', status: 'structured', childrenLoaded: false,
  oneLine: id, whyNeeded: 'unused', external: id === 'E',
  source: id === 'E' ? null : { docId: 'paper', quote: id },
})
const edge = ([from, to], type = 'requires', required = true) => ({
  id: from + to, from, to, type, required, confidence: .8, warrant: from + ' for ' + to,
})
const graph = {
  target: 'G', lens: 'concept', nodes: Array.from('GABCDESR', node),
  edges: [...['AG','BG','CA','DA','ED'].map(pair => edge(pair)), edge('SA','supports'), edge('RA','contradicts')],
}
const ids = rows => rows.map(r => r.node.id).join('')
const groups = p => [ids(p.now), ids(p.next), ids(p.later)]
const skipped = { E: 'skip' }
const learned = { ...skipped, C: 'known', D: 'known' }
const done = { ...learned, A: 'known', B: 'known' }
for (const [mastery, expected] of [
  [{}, ['ECB','D','A']], [skipped, ['CDB','A','']], [learned, ['AB','','']], [done, ['','','']],
]) {
  const plan = selectFrontier(graph, { mastery })
  assert.deepEqual(groups(plan), expected)
  assert.equal(ids(plan.evidence), 'RS')
  assert.deepEqual(selectFrontier({ ...graph, nodes: graph.nodes.toReversed(), edges: graph.edges.toReversed() }, { mastery }), plan)
  const md = buildLearningPlanMarkdown(graph, mastery)
  assert.deepEqual([...md.matchAll(/^\d+\. \*\*(.*?)\*\*/gm)].map(m => m[1]), plan.orderedIds)
}

const shared = { ...graph, nodes: [...graph.nodes, node('F')], edges: [...graph.edges, edge('CB'), edge('FB')] }
const expanded = selectFrontier(shared)
assert.deepEqual(groups(expanded), ['ECF','DB','A'])
assert.deepEqual(expanded.now[1].outgoing.map(r => r.edge.warrant), ['C for A','C for B'])
assert.equal(expanded.now[0].canTrace, false)
assert.equal(expanded.now[1].canTrace, true)
assert.equal(ids(selectFrontier(shared, { derived: { A: true } }).now), 'CF')
assert.equal(ids(selectFrontier(graph, { mastery: { A: 'known' } }).inactive), 'ECD')
assert.deepEqual(groups(selectFrontier(graph)), ['ECB','D','A'])
assert.deepEqual(groups(selectFrontier({ ...graph, nodes: graph.nodes.map(n =>
  ({ ...n, main: n.id === 'D' })) }, { mastery: skipped })), ['DCB','A',''])

const replaceB = changes => ({ ...graph, nodes: graph.nodes.map(n => n.id === 'B' ? { ...n, ...changes } : n) })
for (const changes of [{ status: 'ill_structured' }, { source: null }, { externalExplainError: 'failed' }]) {
  assert.equal(ids(selectFrontier(replaceB(changes)).pending), 'B')
}
assert.equal(ids(selectFrontier(graph, { failedIds: new Set(['B']) }).pending), 'B')
for (const flagNode of [true, false]) {
  const frame = selectFrontier({
    ...replaceB({ source: null, status: 'insufficient_source' }),
    nodes: [...replaceB({ source: null, status: 'insufficient_source' }).nodes, { ...node('X'), frame: flagNode }],
    edges: [...graph.edges, { ...edge('XB'), frame: !flagNode }],
  })
  assert.equal(ids(frame.now), 'ECB')
  assert.ok(ids(frame.evidence).includes('X'))
}
const solo = { ...graph, nodes: [node('G')], edges: [] }
assert.equal(selectFrontier(solo).emptyReason, 'direct')
assert.equal(selectFrontier(solo, { failedIds: new Set(['G']) }).emptyReason, 'retry')
assert.equal(selectFrontier({ ...solo, nodes: [{ ...node('G'), status: 'ill_structured' }] }).emptyReason, 'clarify')
assert.equal(selectFrontier({ ...graph, nodes: graph.nodes.map(n =>
  n.id === 'G' ? { ...n, source: null } : n) }).goal.issue, null)
const denied = selectFrontier(replaceB({ source: { quote: 'B', support: 'no' } }))
assert.equal(denied.goal.incoming.find(r => r.from.id === 'B').verification, 'unsupported')
assert.equal(denied.goal.incoming.find(r => r.from.id === 'B').toggleable, false)
assert.equal(selectFrontier(graph, { mastery: done }).goal.incoming.find(r => r.from.id === 'B').toggleable, true)
assert.equal(selectFrontier({ ...solo, nodes: [{ ...node('G'), source: null }] }).emptyReason, 'missing')
assert.equal(selectFrontier(graph, { mastery: done }).emptyReason, 'checks')
assert.equal(selectFrontier(graph, { derived: { G: true } }).emptyReason, 'satisfied')
assert.equal(selectFrontier(graph, { mastery: done, edgeChecks: { AG: true, BG: true } }).emptyReason, 'direct')
assert.throws(() => selectFrontier({ ...graph, edges: [edge('GA'), ...graph.edges.slice(1)] }), /wrong_direction_or_orphan/)
assert.throws(() => selectFrontier({ ...graph, edges: [...graph.edges, edge('AS','thematic')] }), /cycle/)
assert.throws(() => selectFrontier({ ...graph, edges: [...graph.edges, edge('XA')] }), /missing_endpoint/)

const failedIds = new Set(['E'])
const failedPlan = selectFrontier(graph, { failedIds })
const failedMd = buildLearningPlanMarkdown(graph, {}, {}, {}, {}, failedIds)
assert.deepEqual([...failedMd.matchAll(/^\d+\. \*\*(.*?)\*\*/gm)].map(m => m[1]), failedPlan.orderedIds)
// Tie-breaks: confidence desc, normalized title, then id.
const tie = (a, b) => ({
  target: 'G', lens: 'concept',
  nodes: [node('G'), { ...node('A'), ...a }, { ...node('B'), ...b }],
  edges: [edge('AG'), edge('BG')],
})
assert.equal(ids(selectFrontier(tie({ title: 'beta', confidence: 0.7 }, { title: 'Alpha', confidence: 0.9 })).now), 'BA')
assert.equal(ids(selectFrontier(tie({ title: ' Beta ', confidence: 0.8 }, { title: 'alpha', confidence: 0.8 })).now), 'BA')
assert.equal(ids(selectFrontier(tie({ title: 'same', confidence: 0.8 }, { title: 'same', confidence: 0.8 })).now), 'AB')
// supports/contradicts stay context even when required; assumes only blocks when required.
const single = (type, required) => selectFrontier({
  target: 'G', lens: 'concept',
  nodes: [node('G'), node('X')], edges: [edge('XG', type, required)],
})
for (const type of ['supports', 'contradicts']) {
  assert.equal(ids(single(type, true).now), '')
  assert.equal(ids(single(type, false).now), '')
}
assert.equal(ids(single('assumes', true).now), 'X')
assert.equal(ids(single('assumes', false).now), '')
console.log('frontier: all checks passed')
