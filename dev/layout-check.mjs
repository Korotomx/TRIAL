import assert from 'node:assert/strict'
import {
  layoutGraph,
  NODE_WIDTH,
  NODE_HEIGHT,
} from '../src/graph/layout.ts'

const node = (id, mastery = 'unknown') => ({
  id,
  type: id === 'goal' ? 'goal' : 'concept',
  title: id,
  oneLine: id,
  whyNeeded: id,
  source: null,
  status: 'structured',
  confidence: 0.8,
  mastery,
  childrenLoaded: false,
})

const edge = (id, from, to, type = 'requires', required = true) => ({
  id,
  from,
  to,
  type,
  warrant: `${from} -> ${to}`,
  confidence: 0.8,
  required,
})

const a = ['a1', 'a2', 'a3', 'a4']
const b = ['b1', 'b2', 'b3', 'b4']
const c = ['c1', 'c2', 'c3', 'c4']
const d = ['d1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7']
const ids = ['goal', ...a, ...b, ...c, ...d]

const edges = [
  ...a.map((x, i) => edge(`r-a${i}`, x, 'goal')),
  ...b.map((x, i) => edge(`r-b${i}`, x, a[i])),
  ...c.map((x, i) => edge(`r-c${i}`, x, b[i])),
  ...d.map((x, i) => edge(`r-d${i}`, x, c[i % c.length])),
  edge('s-1', 'c1', 'a2', 'supports', false),
  edge('s-2', 'c3', 'a4', 'supports', false),
  edge('s-3', 'd2', 'b1', 'supports', false),
  edge('x-1', 'd7', 'a2', 'contradicts', false),
  edge('x-2', 'c4', 'b3', 'contradicts', false),
]

const graph = {
  nodes: ids.map((id) => node(id)),
  edges,
  target: '20-node stress graph',
  lens: 'argument',
}

assert.equal(graph.nodes.length, 20, '20 nodes')
assert.ok(edges.some((e) => e.type === 'requires'), 'has requires edges')
assert.ok(edges.some((e) => e.type === 'supports'), 'has supports edges')
assert.ok(edges.some((e) => e.type === 'contradicts'), 'has contradicts edges')

const { nodes, edges: laidOutEdges } = await layoutGraph(graph)

assert.equal(nodes.length, 20, 'layout returns 20 nodes')
assert.equal(laidOutEdges.length, edges.length, 'layout returns every edge')

const rects = new Map(
  nodes.map((n) => [
    n.id,
    {
      x: n.position.x,
      y: n.position.y,
      width: n.width ?? NODE_WIDTH,
      height: n.height ?? NODE_HEIGHT,
    },
  ]),
)

for (const [id, r] of rects) {
  assert.equal(r.width, NODE_WIDTH, `${id}: node width ${NODE_WIDTH}`)
  assert.equal(r.height, NODE_HEIGHT, `${id}: node height ${NODE_HEIGHT}`)
}

const idsList = [...rects.keys()]
for (let i = 0; i < idsList.length; i++) {
  for (let j = i + 1; j < idsList.length; j++) {
    const A = rects.get(idsList[i])
    const B = rects.get(idsList[j])
    const overlap =
      A.x < B.x + B.width &&
      B.x < A.x + A.width &&
      A.y < B.y + B.height &&
      B.y < A.y + A.height
    assert.ok(!overlap, `bbox overlap: ${idsList[i]} / ${idsList[j]}`)
  }
}

function segmentIntersectsRect(x1, y1, x2, y2, r, pad) {
  const rx = r.x - pad
  const ry = r.y - pad
  const rw = r.width + pad * 2
  const rh = r.height + pad * 2
  const dx = x2 - x1
  const dy = y2 - y1
  let t0 = 0
  let t1 = 1
  const p = [-dx, dx, -dy, dy]
  const q = [x1 - rx, rx + rw - x1, y1 - ry, ry + rh - y1]
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) {
      if (q[i] < 0) return false
    } else {
      const t = q[i] / p[i]
      if (p[i] < 0) {
        if (t > t1) return false
        if (t > t0) t0 = t
      } else {
        if (t < t0) return false
        if (t < t1) t1 = t
      }
    }
  }
  return true
}

for (const e of laidOutEdges) {
  const points = e.data?.routePoints
  assert.ok(
    Array.isArray(points) && points.length > 1,
    `edge ${e.id}: has routePoints`,
  )
  assert.equal(e.type, 'routedEdge', `edge ${e.id}: routedEdge type`)
  assert.ok(e.markerEnd, `edge ${e.id}: keeps markerEnd`)

  for (let i = 1; i < points.length; i++) {
    const p1 = points[i - 1]
    const p2 = points[i]
    for (const [id, r] of rects) {
      if (id === e.source || id === e.target) continue
      assert.ok(
        !segmentIntersectsRect(p1.x, p1.y, p2.x, p2.y, r, 8),
        `edge ${e.id} passes within 8px of node ${id}`,
      )
    }
  }
}

console.log(
  `layout-check: ${nodes.length} nodes, ${laidOutEdges.length} edges, zero bbox overlap, all routes keep 8px node clearance`,
)