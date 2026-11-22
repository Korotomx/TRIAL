import type { GraphData, GraphNode, Lens } from '../types/graph'
import type { MasteryState } from '../graph/visibility'
import { getFinalChain } from '../graph/derivation.ts'
// dev/export-check.mjs 由 Node 直接运行，需显式 .ts 扩展名
import { confidenceLine } from './confidence.ts'

const lensLabels: Record<Lens, string> = {
  argument: 'argument',
  concept: 'concept',
  method: 'method',
  chronology: 'chronology',
  theme: 'theme',
  critique: 'critique',
}

function today(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

const trustLabels = { high: 'high', medium: 'medium', low: 'low' } as const

function mermaidLabel(title: string): string {
  const short = title.length > 18 ? `${title.slice(0, 18)}…` : title
  return short.replace(/"/g, "'").replace(/\[/g, '［').replace(/\]/g, '］')
}

export function planFilename(target: string, date = today()): string {
  const safe = target.replace(/[/\\:*?"<>|]/g, '-')
  return `backward-plan-${safe}-${date}.md`
}

export function buildLearningPlanMarkdown(
  graph: GraphData,
  mastery: Record<string, MasteryState>,
  derivation: Record<string, boolean> = {},
  edgeChecks: Record<string, boolean> = {},
  contradictionAcks: Record<string, boolean> = {},
): string {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]))
  const stateOf = (n: GraphNode): MasteryState => mastery[n.id] ?? n.mastery
  const prereqs = new Map<string, string[]>()
  for (const e of graph.edges) {
    if (e.type !== 'requires') continue
    const list = prereqs.get(e.to) ?? []
    list.push(e.from)
    prereqs.set(e.to, list)
  }

  const path: GraphNode[] = []
  const visited = new Set<string>()
  const knownStop = new Set<string>()
  const dfs = (id: string) => {
    if (visited.has(id)) return
    visited.add(id)
    const node = byId.get(id)
    if (!node) return
    const state = stateOf(node)
    if (state === 'skip') return
    if (state === 'known') {
      knownStop.add(id)
      return
    }
    for (const p of prereqs.get(id) ?? []) dfs(p)
    path.push(node)
  }
  const root = graph.nodes.find((n) => n.type === 'goal')
  if (root) dfs(root.id)

  const knownNodes = graph.nodes.filter((n) => stateOf(n) === 'known')
  const skipNodes = graph.nodes.filter((n) => stateOf(n) === 'skip')

  const lines: string[] = []
  lines.push(`# Backward learning plan: ${graph.target}`)
  lines.push('')
  const goalNode = graph.nodes.find((n) => n.type === 'goal')
  if (goalNode) {
    lines.push(goalNode.oneLine)
    lines.push('')
  }
  lines.push(
    `> Lens: ${lensLabels[graph.lens]} · generated ${today()} · skipped ${skipNodes.length}`,
  )
  lines.push('')
  lines.push('## Critical path (prerequisite order)')
  path.forEach((n, i) => {
    const effort = n.effortMin !== undefined ? ` (~${n.effortMin} min)` : ''
    lines.push(`${i + 1}. **${n.title}**${effort}`)
    lines.push(`   - One line: ${n.oneLine}`)
    lines.push(`   - Why needed: ${n.whyNeeded}`)
    if (n.micro?.caption) {
      lines.push(`   - Diagram: ${n.micro.caption}`)
    }
    if (n.micro?.kind === 'figure' && n.micro.figureId) {
      const figure = graph.figures?.find((f) => f.id === n.micro?.figureId)
      if (figure) {
        lines.push(`   - Figure: arXiv — ${figure.url}`)
      }
    }
    if (n.external) {
      lines.push(
        `   - External knowledge (not in source${n.illustrative ? ' · illustrative' : ''})${n.illustrative ? '（外部知识·示意，非原文数据，仅辅助理解）' : ''}: ${n.sourceNote ?? ''}`,
      )
      for (const ref of n.externalSources ?? []) {
        lines.push(
          `   - Reference: ${ref.title} — ${ref.url} (trust: ${trustLabels[ref.trust]})`,
        )
      }
      lines.push(
        `   - Model self-rating ${(n.confidence * 100).toFixed(0)}% (external${n.illustrative ? ' · illustrative' : ''}, not verified against source)`,
      )
    } else {
      if (n.source) {
        lines.push(
          `   - Source: ${n.source.section ?? n.source.docId} — "${n.source.quote}"`,
        )
      }
      lines.push(`   - ${confidenceLine(n.confidence, n.source)}`)
      if (n.source?.supportReason) {
        lines.push(`   - Reason: ${n.source.supportReason}`)
      }
    }
  })
  lines.push('')
  const chain = getFinalChain(graph, derivation)
  lines.push('## Derivation')
  if (chain.edges.length === 0) {
    lines.push('- (none yet)')
  } else {
    for (const edge of chain.edges) {
      const from = byId.get(edge.from)
      const to = byId.get(edge.to)
      if (!from || !to) continue
      const box = edgeChecks[edge.id] === true ? '[x]' : '[ ]'
      const source = from.external ? 'external' : 'source'
      lines.push(
        `- ${box} ${from.title} → ${to.title}: ${edge.warrant} (${source})`,
      )
    }
  }
  lines.push('')
  lines.push('## Contradictions')
  const contradictions = graph.edges.filter((e) => e.type === 'contradicts')
  if (contradictions.length === 0) {
    lines.push('- (none)')
  } else {
    for (const edge of contradictions) {
      const from = byId.get(edge.from)
      const to = byId.get(edge.to)
      if (!from || !to) continue
      const acked = contradictionAcks[edge.id] === true
      lines.push(
        `- ${acked ? '[x]' : '[ ]'} ${from.title} → ${to.title}: ${edge.warrant} (${acked ? 'acknowledged' : 'not acknowledged'})`,
      )
    }
  }
  lines.push('')
  lines.push('## Marked understood directly')
  const directKnown = graph.nodes.filter(
    (n) => stateOf(n) === 'known' && derivation[n.id] !== true,
  )
  if (directKnown.length === 0) {
    lines.push('- (none)')
  } else {
    for (const n of directKnown) lines.push(`- ${n.title}`)
  }
  lines.push('')
  lines.push('## Understood')
  for (const n of knownNodes) lines.push(`- ${n.title}`)
  lines.push('')
  lines.push('## Skipped')
  for (const n of skipNodes) lines.push(`- ${n.title}`)
  lines.push('')
  lines.push('## Dependency graph')
  lines.push('```mermaid')
  lines.push('flowchart BT')

  const mermaidIds = new Set<string>([...path.map((n) => n.id), ...knownStop])
  for (const e of graph.edges) {
    if (e.type !== 'supports' && e.type !== 'contradicts') continue
    if (!mermaidIds.has(e.to)) continue
    const from = byId.get(e.from)
    if (from && stateOf(from) !== 'skip') mermaidIds.add(e.from)
  }
  const mid = new Map<string, string>()
  let mi = 0
  for (const id of mermaidIds) {
    const node = byId.get(id)
    if (!node) continue
    const key = `n${mi++}`
    mid.set(id, key)
    lines.push(`  ${key}["${mermaidLabel(node.title)}"]`)
  }
  const redLinks: number[] = []
  let li = 0
  for (const e of graph.edges) {
    const a = mid.get(e.from)
    const b = mid.get(e.to)
    if (!a || !b) continue
    if (e.type === 'requires') lines.push(`  ${a} --> ${b}`)
    else if (e.type === 'supports') lines.push(`  ${a} -.-> ${b}`)
    else if (e.type === 'contradicts') {
      lines.push(`  ${a} -.-> ${b}`)
      redLinks.push(li)
    } else continue
    li += 1
  }
  for (const idx of redLinks) {
    lines.push(`  linkStyle ${idx} stroke:#ef4444,stroke-dasharray:6 4`)
  }
  if (knownStop.size > 0) {
    lines.push('  classDef known fill:#14532d,stroke:#22c55e,color:#bbf7d0')
    lines.push(
      `  class ${[...knownStop].map((id) => mid.get(id)).join(',')} known`,
    )
  }
  lines.push('```')
  lines.push('')
  return lines.join('\n')
}

export function downloadMarkdown(filename: string, text: string): void {
  const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}