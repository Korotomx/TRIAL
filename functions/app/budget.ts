import {
  MAX_CHILDREN, MAX_EXTERNAL_CHILDREN, MAX_EXTERNAL_TOTAL, MAX_EXTERNAL_DEPTH,
  isPrerequisiteEdge, type GraphEdge,
} from './contract.ts'
import type { Batch, Drops, ExpandInput } from './validate.ts'

// Plan keeps its legacy multi-layer budget up to the hard cap; child
// requests prefer the caller's tighter limit.
export function childLimit(input: ExpandInput) {
  return input.mode === 'plan' ? MAX_CHILDREN : Math.min(MAX_CHILDREN, input.maxChildren)
}

// Hints from the client can only tighten the stateless per-call ceiling.
export function externalLimit(input: ExpandInput) {
  if (!input.allowExternal || input.externalDepth >= MAX_EXTERNAL_DEPTH) return 0
  return Math.max(0, Math.min(childLimit(input), MAX_EXTERNAL_CHILDREN, MAX_EXTERNAL_TOTAL - input.externalUsed))
}

// Every fallback starts only when the previous selection is empty. Count rejected
// candidates once at the end, including descendants of an unaffordable ancestor.
export function allocate(batch: Batch, input: ExpandInput, drops: Drops, contested = false): Batch {
  const limit = childLimit(input)
  const cap = externalLimit(input)
  const outgoing = new Map<string, GraphEdge[]>()
  for (const edge of batch.edges) {
    const list = outgoing.get(edge.from) ?? []
    list.push(edge)
    outgoing.set(edge.from, list)
  }
  const depths = new Map([[input.node.id, input.externalDepth]])
  let external = 0
  const sides = new Set<string>()
  const candidates = batch.children.map(child => {
    const edges = outgoing.get(child.id)!
    const branches = edges.filter(e => e.to === input.node.id &&
      (e.type === 'supports' || e.type === 'contradicts'))
    return { child, edges, branches, necessary: edges.some(isPrerequisiteEdge) }
  })
  // At most five passes. Recompute eligibility after selecting each parent.
  while (depths.size - 1 < limit) {
    let best
    let priority = -1
    for (const candidate of candidates) {
      const { child, edges, branches, necessary } = candidate
      if (depths.has(child.id) || edges.some(e => !depths.has(e.to))) continue
      const depth = Math.max(...edges.map(e => depths.get(e.to)!)) + Number(!!child.external)
      if (child.external && (external >= cap || depth > MAX_EXTERNAL_DEPTH)) continue
      const reserve = contested && branches.some(e => !sides.has(e.type))
      // Lexicographic priority: verified contested side, other side, source,
      // necessary relation, main chain. Preserve model order on exact ties.
      const score = (reserve && child.source?.verified ? 16 : 0) + (reserve ? 8 : 0) +
        (child.external ? 0 : 4) + (necessary ? 2 : 0) + (child.main ? 1 : 0)
      if (score > priority) {
        best = { child, branches, depth }
        priority = score
      }
    }
    if (!best) break
    depths.set(best.child.id, best.depth)
    if (best.child.external) external++
    for (const edge of best.branches) sides.add(edge.type)
  }
  const children = batch.children.filter(c => depths.has(c.id))
  drops.budgetSkipped += batch.children.length - children.length
  drops.droppedExternalNodes += batch.children.filter(c => c.external).length - external
  return { children, edges: batch.edges.filter(e => depths.has(e.from)) }
}
