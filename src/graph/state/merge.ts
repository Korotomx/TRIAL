import {
  MAX_CHILDREN, MAX_EXTERNAL_CHILDREN, MAX_EXTERNAL_DEPTH, MAX_EXTERNAL_TOTAL, MAX_ID_CHARS,
  isExpandChild, isNonEmptyString, type ExpandChild, type ExpandResponse, type ExpandMode,
} from '../../../functions/app/contract.ts'
import { GraphValidationError, validateBatch } from '../../../functions/app/validateGraph.ts'
import { externalDepths } from './depth.ts'
import type { GraphData, GraphEdge, GraphNode } from '../../types/graph.ts'

interface Budget {
  mode?: ExpandMode
  remaining?: number
  allowExternal?: boolean
}

function allocator(parent: string, kind: 'c' | 'e', occupied: Set<string>) {
  let index = 0
  return () => {
    for (;;) {
      const suffix = kind + ++index
      const full = parent + '-' + suffix
      const id = full.length <= MAX_ID_CHARS ? full : 'w-' + suffix
      if (occupied.has(id)) continue
      occupied.add(id)
      return id
    }
  }
}

function normalize(title: string) {
  return title.trim().toLowerCase().replace(/\s+/g, ' ')
}

function sameEvidence(node: GraphNode, child: ExpandChild) {
  if (node.type !== child.type || !!node.external !== !!child.external || !!node.frame !== !!child.frame) return false
  if (child.external) {
    const urls = (item: GraphNode | ExpandChild) => (item.externalSources ?? []).map(s => s.url).sort()
    return node.sourceNote === child.sourceNote && JSON.stringify(urls(node)) === JSON.stringify(urls(child))
  }
  return node.source?.docId === 'paper' && node.source.quote === child.source?.quote &&
    (node.source.section ?? '') === (child.source?.section ?? '')
}

function createNode(child: ExpandChild, id: string): GraphNode {
  return {
    id, title: child.title, type: child.type, oneLine: child.oneLine, whyNeeded: child.whyNeeded,
    confidence: child.confidence, mastery: 'unknown', status: 'structured', childrenLoaded: false,
    main: child.main, micro: child.micro, frame: child.frame,
    source: child.source ? { ...child.source, docId: 'paper' } : null,
    ...(child.external ? {
      external: true, sourceNote: child.sourceNote, externalSources: child.externalSources ?? [],
      illustrative: child.illustrative === true,
    } : {}),
  }
}

function relationKey(edge: GraphEdge) {
  return JSON.stringify([edge.from, edge.to, edge.type])
}

function resolveChildren(graph: GraphData, parent: GraphNode, children: ExpandChild[]) {
  const occupied = new Set([...graph.nodes, ...graph.edges].map(item => item.id))
  const nextNode = allocator(parent.id, 'c', occupied)
  const added: GraphNode[] = []
  const reused = new Set<string>()
  const byTitle = new Map<string, GraphNode[]>()
  function index(node: GraphNode) {
    const key = normalize(node.title)
    const bucket = byTitle.get(key) ?? []
    bucket.push(node)
    byTitle.set(key, bucket)
  }
  graph.nodes.forEach(index)
  const local = new Map([[parent.id, parent]])
  for (const child of children) {
    const matches = byTitle.get(normalize(child.title))?.filter(n => sameEvidence(n, child))
    if (matches?.length === 1) {
      local.set(child.id, matches[0])
      reused.add(matches[0].id)
    } else {
      const node = createNode(child, nextNode())
      added.push(node)
      index(node)
      local.set(child.id, node)
    }
  }
  return { added, reused, local, occupied }
}

function mergeRelations(
  graph: GraphData, edges: GraphEdge[], local: Map<string, GraphNode>, nextEdge: () => string,
) {
  const relations = new Map(graph.edges.map(edge => [relationKey(edge), edge]))
  for (const edge of edges) {
    const from = local.get(edge.from)!
    const to = local.get(edge.to)!
    const mapped = {
      ...edge, from: from.id, to: to.id,
      ...(from.frame ? { frame: true } : {}),
    }
    const key = relationKey(mapped)
    const previous = relations.get(key)
    // Keep previous evidence on ties, and preserve the workspace edge ID on upgrades.
    if (previous && previous.confidence >= edge.confidence) continue
    relations.set(key, { ...mapped, id: previous?.id ?? nextEdge() })
  }
  const changedEdges = graph.edges.filter(old => {
    const winner = relations.get(relationKey(old))!
    return old.warrant !== winner.warrant || old.required !== winner.required
  }).map(e => e.id)
  return { edges: [...relations.values()], changedEdges }
}

export function merge(graph: GraphData, batch: ExpandResponse, budget: Budget = {}) {
  const parent = graph.nodes.find(n => n.id === batch.parentId)
  if (!parent) throw new GraphValidationError('missing_parent')
  const { children, edges } = batch
  if (children.length > MAX_CHILDREN || !children.every(isExpandChild) ||
      (!children.length && !isNonEmptyString(batch.stopReason))) throw new GraphValidationError('invalid_batch')
  validateBatch(parent.id, children, edges, budget.mode ?? 'plan')

  const { added, reused, local, occupied } = resolveChildren(graph, parent, children)
  const total = graph.nodes.filter(n => n.external).length
  const external = added.filter(n => n.external)
  if (added.length > (budget.remaining ?? MAX_CHILDREN) ||
      external.length > MAX_EXTERNAL_CHILDREN || total + external.length > MAX_EXTERNAL_TOTAL ||
      (children.some(c => c.external) && budget.allowExternal === false) ||
      graph.nodes.some(n => (n.externalDepth ?? 0) > MAX_EXTERNAL_DEPTH)) throw new GraphValidationError('budget')

  const merged = mergeRelations(graph, edges, local, allocator(parent.id, 'e', occupied))
  const updated: GraphNode = {
    ...parent, status: batch.status, childrenLoaded: true, stopReason: batch.stopReason,
    lenses: batch.lenses, questions: batch.questions, externalOnly: batch.externalOnly ?? parent.externalOnly,
  }
  const candidate = {
    ...graph, nodes: [...graph.nodes.map(n => n === parent ? updated : n), ...added],
    edges: merged.edges,
  }
  // Validates the final mapped DAG before checking the longest path through external nodes.
  const depths = externalDepths(candidate)
  candidate.nodes = candidate.nodes.map(node => {
    const depth = depths.get(node.id)!
    if (depth > MAX_EXTERNAL_DEPTH) throw new GraphValidationError('budget')
    return (node.externalDepth ?? 0) === depth ? node : { ...node, externalDepth: depth }
  })
  return {
    graph: candidate, added: candidate.nodes.slice(graph.nodes.length),
    reused: [...reused], changedEdges: merged.changedEdges,
  }
}

export function invalidateChecks(checks: Record<string, boolean>, changedEdges: string[]) {
  if (!changedEdges.length) return checks
  const next = { ...checks }
  for (const id of changedEdges) delete next[id]
  return next
}
