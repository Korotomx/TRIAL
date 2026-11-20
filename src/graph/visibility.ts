import type { GraphData, GraphEdge, GraphNode } from '../types/graph'

export type DetailLevel = 'overview' | 'standard' | 'deep'
export type MasteryState = GraphNode['mastery']

function buildIncomingMap(graph: GraphData): Map<string, GraphEdge[]> {
  const incoming = new Map<string, GraphEdge[]>()
  for (const edge of graph.edges) {
    const list = incoming.get(edge.to) ?? []
    list.push(edge)
    incoming.set(edge.to, list)
  }
  return incoming
}

function goalIdOf(graph: GraphData): string | null {
  return graph.nodes.find((n) => n.type === 'goal')?.id ?? null
}

function reverseBfs(
  startIds: string[],
  incoming: Map<string, GraphEdge[]>,
  levels: Map<string, number>,
  requiresOnly: boolean,
) {
  let queue = startIds
  while (queue.length > 0) {
    const next: string[] = []
    for (const id of queue) {
      for (const edge of incoming.get(id) ?? []) {
        if (requiresOnly && edge.type !== 'requires') continue
        if (levels.has(edge.from)) continue
        levels.set(edge.from, (levels.get(id) ?? 0) + 1)
        next.push(edge.from)
      }
    }
    queue = next
  }
}

export function computeLevels(graph: GraphData): Map<string, number> {
  const incoming = buildIncomingMap(graph)
  const levels = new Map<string, number>()
  const goalId = goalIdOf(graph)
  if (!goalId) return levels

  levels.set(goalId, 0)
  reverseBfs([goalId], incoming, levels, true)
  reverseBfs([...levels.keys()], incoming, levels, false)

  for (const node of graph.nodes) {
    if (!levels.has(node.id)) levels.set(node.id, Infinity)
  }
  return levels
}

export function getVisibleIds(
  graph: GraphData,
  levels: Map<string, number>,
  detailLevel: DetailLevel,
  manuallyExpanded: Set<string>,
  onlyMainline: boolean,
): Set<string> {
  const maxLevel =
    detailLevel === 'overview' ? 1 : detailLevel === 'standard' ? 2 : Infinity
  const goalId = goalIdOf(graph)
  const visible = new Set<string>()
  if (goalId) visible.add(goalId)

  for (const node of graph.nodes) {
    if ((levels.get(node.id) ?? Infinity) <= maxLevel) visible.add(node.id)
  }

  const incoming = buildIncomingMap(graph)
  for (const id of manuallyExpanded) {
    for (const edge of incoming.get(id) ?? []) visible.add(edge.from)
  }

  if (onlyMainline && goalId) {
    const mainlineLevels = new Map<string, number>([[goalId, 0]])
    reverseBfs([goalId], incoming, mainlineLevels, true)
    return new Set([...visible].filter((id) => mainlineLevels.has(id)))
  }
  return visible
}

export function getHiddenPrereqCount(
  graph: GraphData,
  nodeId: string,
  visibleIds: Set<string>,
): number {
  const prereqs = new Set(
    graph.edges.filter((e) => e.to === nodeId).map((e) => e.from),
  )
  let count = 0
  for (const id of prereqs) {
    if (!visibleIds.has(id)) count += 1
  }
  return count
}

export function computeNeededIds(
  graph: GraphData,
  mastery: Record<string, MasteryState>,
): Set<string> {
  const incoming = buildIncomingMap(graph)
  const needed = new Set<string>()
  const goalId = goalIdOf(graph)
  if (!goalId) return needed

  needed.add(goalId)
  let queue = [goalId]
  while (queue.length > 0) {
    const next: string[] = []
    for (const id of queue) {
      for (const edge of incoming.get(id) ?? []) {
        if (edge.type !== 'requires') continue
        const prereqId = edge.from
        if (needed.has(prereqId)) continue
        if (mastery[prereqId] === 'skip') continue
        needed.add(prereqId)
        if (mastery[prereqId] !== 'known') next.push(prereqId)
      }
    }
    queue = next
  }

  const contextTypes = new Set(['supports', 'contradicts', 'exemplifies'])
  for (const node of graph.nodes) {
    if (needed.has(node.id)) continue
    const hasIncomingRequires = (incoming.get(node.id) ?? []).some(
      (e) => e.type === 'requires',
    )
    if (hasIncomingRequires) continue
    const supportsNeeded = graph.edges.some(
      (e) =>
        e.from === node.id &&
        contextTypes.has(e.type) &&
        needed.has(e.to),
    )
    if (supportsNeeded) needed.add(node.id)
  }
  return needed
}