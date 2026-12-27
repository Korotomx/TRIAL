import { selectFrontier } from '../src/graph/frontier.ts'
import assert from 'node:assert/strict'
import { sampleGraph } from '../src/graph/sample.ts'
import { encoderSample } from '../src/graph/encoderSample.ts'

function checkGraph(graph, name) {
  const goals = graph.nodes.filter((n) => n.type === 'goal')
  assert.equal(goals.length, 1, `${name}: exactly one goal`)
  assert.equal(goals[0].id, 'goal', `${name}: goal id`)
  assert.ok(
    graph.nodes.length >= 8 && graph.nodes.length <= 14,
    `${name}: node count ${graph.nodes.length} in 8..14`,
  )

  const plan = selectFrontier(graph)
  assert.ok(plan.now.length, name + ': has a learnable starting point')
  assert.ok(!plan.orderedIds.includes(goals[0].id))
  assert.deepEqual(selectFrontier({
    ...graph, nodes: graph.nodes.toReversed(), edges: graph.edges.toReversed(),
  }).orderedIds, plan.orderedIds)

  const ids = graph.nodes.map((n) => n.id)
  assert.equal(new Set(ids).size, ids.length, `${name}: node ids unique`)

  const idSet = new Set(ids)
  for (const edge of graph.edges) {
    assert.ok(idSet.has(edge.from), `${name}: edge ${edge.id} from exists`)
    assert.ok(idSet.has(edge.to), `${name}: edge ${edge.id} to exists`)
    assert.ok(
      typeof edge.warrant === 'string' && edge.warrant.trim().length > 0,
      `${name}: edge ${edge.id} warrant non-empty`,
    )
  }

  for (const node of graph.nodes) {
    if (node.type === 'goal') continue
    assert.ok(node.source, `${name}: node ${node.id} has source`)
    assert.ok(
      typeof node.source.quote === 'string' && node.source.quote.trim().length > 0,
      `${name}: node ${node.id} quote non-empty`,
    )
  }
}

checkGraph(sampleGraph, 'sampleGraph')
checkGraph(encoderSample, 'encoderSample')

assert.equal(encoderSample.target, '复现 Transformer 编码器层')
assert.equal(encoderSample.lens, 'method')
const requiredEdges = encoderSample.edges.filter((e) => e.required)
assert.ok(
  requiredEdges.length >= 6,
  `encoderSample: ${requiredEdges.length} required edges >= 6`,
)
assert.notEqual(encoderSample.target, sampleGraph.target)
assert.notEqual(encoderSample.lens, sampleGraph.lens)

console.log(
  `examples: all checks passed (sample ${sampleGraph.nodes.length}n/${sampleGraph.edges.length}e, encoder ${encoderSample.nodes.length}n/${encoderSample.edges.length}e, required ${requiredEdges.length})`,
)