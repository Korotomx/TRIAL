import type { GraphData, GraphEdge, GraphNode } from '../types/graph'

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

export function computeMainlineIds(graph: GraphData): Set<string> {
  const goalId = goalIdOf(graph)
  if (!goalId) return new Set()
  const incoming = buildIncomingMap(graph)
  const ids = new Set<string>([goalId])
  let queue = [goalId]
  while (queue.length > 0) {
    const next: string[] = []
    for (const id of queue) {
      for (const edge of incoming.get(id) ?? []) {
        if (edge.type !== 'requires') continue
        if (ids.has(edge.from)) continue
        ids.add(edge.from)
        next.push(edge.from)
      }
    }
    queue = next
  }
  return ids
}

export function computeNeededIds(
  graph: GraphData,
  mastery: Record<string, MasteryState>,
  derived: Record<string, boolean> = {},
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
        if (mastery[prereqId] !== 'known' || derived[prereqId] === true) {
          next.push(prereqId)
        }
      }
    }
    queue = next
  }

  const contextTypes = new Set(['supports', 'contradicts', 'exemplifies'])
  const contextAdded: string[] = []
  for (const node of graph.nodes) {
    if (needed.has(node.id)) continue
    if (mastery[node.id] === 'skip') continue
    const supportsNeeded = graph.edges.some(
      (e) =>
        e.from === node.id &&
        contextTypes.has(e.type) &&
        needed.has(e.to),
    )
    if (supportsNeeded) {
      needed.add(node.id)
      contextAdded.push(node.id)
    }
  }

  const contextQueue = contextAdded.filter(
    (id) => mastery[id] !== 'known',
  )
  while (contextQueue.length > 0) {
    const next: string[] = []
    for (const id of contextQueue) {
      for (const edge of incoming.get(id) ?? []) {
        if (edge.type !== 'requires') continue
        const prereqId = edge.from
        if (needed.has(prereqId)) continue
        if (mastery[prereqId] === 'skip') continue
        needed.add(prereqId)
        if (mastery[prereqId] !== 'known' || derived[prereqId] === true) {
          next.push(prereqId)
        }
      }
    }
    contextQueue.splice(0, contextQueue.length, ...next)
  }
  return needed
}