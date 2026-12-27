import {
  isGraphEdge, MAX_ID_CHARS, withinLimit, type GraphEdge, type ExpandMode,
} from './contract.ts'

export class GraphValidationError extends Error {}

interface Graph {
  nodes: readonly { id: string; type: string }[]
  edges: readonly GraphEdge[]
}

/** Kahn over all relations, including context. Returns prerequisite-first order. */
export function topologicalOrder({ nodes, edges }: Graph): string[] {
  const degree = new Map<string, number>()
  const outgoing = new Map<string, string[]>()
  for (const { id } of nodes) {
    if (!withinLimit(id, MAX_ID_CHARS)) throw new GraphValidationError('invalid_id')
    if (degree.has(id)) throw new GraphValidationError('duplicate_node')
    degree.set(id, 0)
    outgoing.set(id, [])
  }
  const ids = new Set<string>()
  for (const edge of edges) {
    if (!isGraphEdge(edge)) throw new GraphValidationError('invalid_edge')
    const { id, from, to } = edge
    if (ids.has(id)) throw new GraphValidationError('duplicate_edge')
    ids.add(id)
    if (from === to) throw new GraphValidationError('self_loop')
    if (!degree.has(from) || !degree.has(to)) throw new GraphValidationError('missing_endpoint')
    outgoing.get(from)!.push(to)
    degree.set(to, degree.get(to)! + 1)
  }
  const queue = nodes.filter(n => degree.get(n.id) === 0).map(n => n.id)
  for (let i = 0; i < queue.length; i++) {
    for (const to of outgoing.get(queue[i])!) {
      const next = degree.get(to)! - 1
      degree.set(to, next)
      if (next === 0) queue.push(to)
    }
  }
  if (queue.length !== nodes.length) throw new GraphValidationError('cycle')
  return queue
}

/** In a finite DAG every path reaches the root iff it is the only sink. */
export function validateGraph(graph: Graph): string[] {
  const order = topologicalOrder(graph)
  const goals = graph.nodes.filter(n => n.type === 'goal')
  if (goals.length !== 1) throw new GraphValidationError('invalid_goal')
  const sources = new Set(graph.edges.map(e => e.from))
  if (sources.has(goals[0].id) || sources.size !== order.length - 1) {
    throw new GraphValidationError('wrong_direction_or_orphan')
  }
  return order
}

export function validateBatch(
  parentId: string, children: Graph['nodes'], edges: Graph['edges'], mode: ExpandMode,
) {
  const order = validateGraph({ nodes: [{ id: parentId, type: 'goal' }, ...children], edges })
  if (mode === 'children' && edges.some(e => e.to !== parentId)) {
    throw new GraphValidationError('wrong_parent')
  }
  return order
}
