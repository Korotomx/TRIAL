import {
  INITIAL_DEPTH, INITIAL_NODE_CAP, MAX_TOP_UPS, isPrerequisiteEdge,
} from '../../../functions/app/contract.ts'
import { validateGraph } from '../../../functions/app/validateGraph.ts'
import type { GraphData, GraphEdge, GraphNode } from '../../types/graph.ts'

// Use one reverse topological pass for both learning distance and external budget.
function longestPaths(graph: GraphData, weight: (edge: GraphEdge) => number | undefined) {
  const order = validateGraph(graph).reverse()
  const incoming = new Map<string, GraphEdge[]>()
  for (const edge of graph.edges) {
    const list = incoming.get(edge.to) ?? []
    list.push(edge)
    incoming.set(edge.to, list)
  }
  const depth = new Map([[order[0], 0]])
  for (const id of order) {
    const distance = depth.get(id)
    if (distance === undefined) continue
    for (const edge of incoming.get(id) ?? []) {
      const cost = weight(edge)
      if (cost === undefined) continue
      depth.set(edge.from, Math.max(depth.get(edge.from) ?? 0, distance + cost))
    }
  }
  return depth
}

export function depthFromGoal(graph: GraphData) {
  const byId = new Map(graph.nodes.map(n => [n.id, n]))
  return longestPaths(graph, edge =>
    isPrerequisiteEdge(edge, byId.get(edge.from), byId.get(edge.to)) ? 1 : undefined)
}

export function externalDepths(graph: GraphData) {
  const external = new Set(graph.nodes.filter(n => n.external).map(n => n.id))
  return longestPaths(graph, edge => external.has(edge.from) ? 1 : 0)
}

type Decision =
  | { node: GraphNode; reason?: undefined; depth: number }
  | { node?: undefined; reason: 'depth' | 'attempts' | 'budget' | 'no_eligible'; depth: number }

export function nextTopUp(
  graph: GraphData,
  remaining = INITIAL_NODE_CAP - graph.nodes.length,
  tried: ReadonlySet<string> = new Set(),
  mastery: Readonly<Record<string, GraphNode['mastery']>> = {},
): Decision {
  const distances = depthFromGoal(graph)
  const byId = new Map(graph.nodes.map(n => [n.id, n]))
  const suppressed = new Set<string>()
  const queue: string[] = []
  for (const candidate of graph.nodes) {
    const mark = mastery[candidate.id] ?? candidate.mastery
    if (mark === 'known' || mark === 'skip') {
      suppressed.add(candidate.id)
      queue.push(candidate.id)
    }
  }
  while (queue.length) {
    const id = queue.pop()!
    for (const edge of graph.edges) {
      if (edge.to === id && isPrerequisiteEdge(edge, byId.get(edge.from), byId.get(edge.to)) &&
          !suppressed.has(edge.from)) {
        suppressed.add(edge.from)
        queue.push(edge.from)
      }
    }
  }
  let depth = 0
  let node: GraphNode | undefined
  for (const candidate of graph.nodes) {
    const d = distances.get(candidate.id)
    if (d === undefined) continue
    if (candidate.external || candidate.childrenLoaded || candidate.status !== 'structured' ||
        candidate.type === 'goal' || suppressed.has(candidate.id)) continue
    depth = Math.max(depth, d)
    if (tried.has(candidate.id)) continue
    const best = node ? distances.get(node.id)! : -1
    if (!node || d > best || (d === best && (
      !!candidate.main !== !!node.main ? candidate.main : candidate.id < node.id
    ))) node = candidate
  }
  if (depth >= INITIAL_DEPTH) return { reason: 'depth', depth }
  if (tried.size >= MAX_TOP_UPS) return { reason: 'attempts', depth }
  if (remaining <= 0 || graph.nodes.length >= INITIAL_NODE_CAP) return { reason: 'budget', depth }
  return node ? { node, depth } : { reason: 'no_eligible', depth }
}
