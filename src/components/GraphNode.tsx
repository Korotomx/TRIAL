import { Handle, Position, type NodeProps } from '@xyflow/react'
import type { GraphNodeFlow } from '../graph/layout'
import type { DecompositionStatus, NodeType } from '../types/graph'
import { evidenceLabel } from '../lib/confidence'
import { supportInfo } from './EvidenceDrawer'
import MicroDiagram from './MicroDiagram'

const typeBarColors: Partial<Record<NodeType, string>> = {
  goal: '#b57bff',
  concept: '#e6c45a',
  claim: '#c0553d',
  evidence: '#9fbf73',
}

const typeLabels: Partial<Record<NodeType, string>> = {
  goal: 'Goal',
  concept: 'Concept',
  claim: 'Claim',
  evidence: 'Evidence',
  skill: 'Skill',
  definition: 'Definition',
  example: 'Example',
  counterexample: 'Counterexample',
  question: 'Question',
  external: 'External',
}

const statusBadgeLabels: Partial<Record<DecompositionStatus, string>> = {
  atomic_definition: 'Definition',
  atomic_fact: 'Fact',
  atomic_skill: 'Skill',
  ill_structured: 'Ill-structured',
  contested: 'Contested',
  insufficient_source: 'No source',
  unknown: 'Unknown',
}

const statusBadgeClasses: Partial<Record<DecompositionStatus, string>> = {
  atomic_definition: 'badge-neutral',
  atomic_fact: 'badge-neutral',
  atomic_skill: 'badge-neutral',
  ill_structured: 'badge-warning',
  contested: 'badge-danger',
  insufficient_source: 'badge-neutral border border-dashed border-ink-600',
  unknown: 'badge-neutral',
}

function cardBorderClass(status: DecompositionStatus): string {
  if (status === 'insufficient_source') return 'border-dashed border-ink-600'
  if (status === 'contested') return 'border-danger-400/70'
  if (status === 'unknown') return 'border-ink-600'
  return 'border-ink-700'
}

function confidenceDotClass(confidence: number): string {
  if (confidence >= 0.7) return 'bg-success-400'
  if (confidence >= 0.4) return 'bg-warning-400'
  return 'bg-mist-600'
}

type GraphNodeCardData = GraphNodeFlow['data'] & {
  onChangeTarget?: () => void
}

export default function GraphNodeCard({ data, selected }: NodeProps<GraphNodeFlow>) {
  const {
    node,
    masteryState,
    derived = false,
    directKnown = false,
    chainHighlight = false,
    expanding = false,
    onOpenEvidence,
    onExplainExternal,
    onChangeTarget,
    figures = [],
    showMicroOverlay = false,
    justExpanded = false,
  } = data as GraphNodeCardData
  const barColor = typeBarColors[node.type] ?? '#9b8a74'
  const isKnown = masteryState === 'known'
  const externalRefCount = node.externalSources?.length ?? 0

  return (
    <div
      className={`fade-in relative flex h-24 w-[220px] flex-col rounded-lg border ${
        justExpanded ? 'node-pulse' : ''
      } ${
        node.external
          ? 'border-dashed border-info-400/60'
          : cardBorderClass(node.status)
      } ${
        node.status === 'unknown' ? 'bg-ink-900' : 'bg-ink-850'
      } shadow-lg ${
        node.type === 'goal'
          ? 'ring-1 ring-accent-400/60 shadow-[4px_4px_0_rgba(0,0,0,0.45)]'
          : ''
      } ${selected ? 'ring-2 ring-accent-400' : chainHighlight ? 'ring-1 ring-success-400/50' : ''} ${
        directKnown ? 'opacity-60' : ''
      }`}
    >
      {node.main && !node.external && (
        <span
          className="absolute bottom-2 left-0 top-2 w-[3px] rounded bg-gold-400"
          title="Main line"
          aria-label="Main line"
        />
      )}
      {isKnown && (
        <span className="absolute -right-1.5 -top-1.5 z-10 flex h-4 w-4 items-center justify-center rounded-full bg-success-400 text-[10px] leading-none text-white">
          ✓
        </span>
      )}
      {node.source && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            onOpenEvidence?.()
          }}
          className={`badge evidence-badge absolute -top-2 left-4 z-10 whitespace-nowrap px-1.5 text-[10px] leading-4 hover:brightness-125 after:absolute after:content-[''] after:-inset-1.5 md:after:hidden ${
            supportInfo(node.source.support).cls
          }`}
        >
          Evidence
        </button>
      )}
      {node.external && (
        <span className="absolute -top-2 left-4 z-10 flex items-center gap-1">
          <span
            className="badge whitespace-nowrap rounded-full bg-info-400/15 px-1.5 text-[9px] leading-4 text-info-400"
            title="External knowledge, not from the source"
          >
            External
          </span>
          {node.illustrative && (
            <span
              className="badge whitespace-nowrap rounded-full bg-warning-400/15 px-1.5 text-[9px] leading-4 text-warning-400"
              title="Illustrative example or numbers, not from the source"
            >
              示意
            </span>
          )}
        </span>
      )}
      {node.status !== 'structured' && (
        <span
          className={`badge absolute -top-2 right-4 z-10 whitespace-nowrap rounded-full px-1.5 text-[9px] leading-4 ${
            statusBadgeClasses[node.status] ?? 'badge-neutral'
          }`}
        >
          {statusBadgeLabels[node.status] ?? node.status}
        </span>
      )}
      {node.status === 'unknown' && (
        <span className="pointer-events-none absolute right-2 top-6 text-2xl font-bold leading-none text-ink-700">
          ?
        </span>
      )}
      {derived && (
        <span className="badge absolute -bottom-2 right-3 z-10 whitespace-nowrap rounded-full border border-success-400/40 bg-ink-800 px-1.5 text-[9px] leading-4 text-success-400">
          Derived
        </span>
      )}
      <Handle type="target" position={Position.Bottom} />
      <div className="h-1 shrink-0 rounded-t-lg" style={{ backgroundColor: barColor }} />
      <div className="flex min-h-0 flex-1 flex-col px-3 py-1.5">
        <p className="line-clamp-2 text-sm font-medium leading-5 text-mist-100" title={node.title}>
          {node.title}
        </p>
        <p className="line-clamp-2 text-xs leading-4 text-mist-500" title={node.oneLine}>
          {node.oneLine}
        </p>
        <div className="mt-auto flex items-center justify-between gap-1">
          <span className="truncate text-[10px] text-mist-500">
            <span className="text-mist-600">{typeLabels[node.type] ?? ''}</span>
            {node.external
              ? externalRefCount > 0
                ? ` · ${externalRefCount} refs`
                : ''
              : node.source?.section
                ? ` · ${node.source.section}`
                : ''}
          </span>
          {directKnown && (
            <span className="shrink-0 text-[9px] leading-4 text-success-400">
              Direct
            </span>
          )}
          <span
            className={`h-2 w-2 rounded-full ${confidenceDotClass(node.confidence)}`}
            title={`Model self-rating ${Math.round(node.confidence * 100)}% · ${
              node.external ? 'external knowledge (unverified)' : evidenceLabel(node.source)
            }`}
          />
        </div>
      </div>
      <Handle type="source" position={Position.Top} />
      {showMicroOverlay && node.micro && (
        <div
          className="absolute left-1/2 top-full z-30 mt-4 w-[280px] -translate-x-1/2 rounded-xl border border-ink-700 bg-ink-900/95 p-3 shadow-2xl backdrop-blur"
          onClick={(e) => e.stopPropagation()}
        >
          <MicroDiagram node={node} figures={figures} compact />
        </div>
      )}
      {node.externalExplainError && (
        <div className="absolute left-1/2 top-full z-20 mt-2 w-[220px] -translate-x-1/2 rounded-md border border-danger-400/50 bg-ink-800 p-2 text-[10px] leading-4 text-mist-300 shadow-lg">
          <p className="text-danger-400">
            No external explanation this time: {node.externalExplainError}
          </p>
          <div className="mt-1.5 flex gap-1">
            <button
              type="button"
              disabled={expanding}
              onClick={(e) => {
                e.stopPropagation()
                onExplainExternal?.()
              }}
              className="btn h-6 flex-1 rounded px-1.5 text-[10px] leading-4"
            >
              Retry
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onChangeTarget?.()
              }}
              className="btn h-6 flex-1 rounded px-1.5 text-[10px] leading-4"
            >
              Change goal
            </button>
          </div>
        </div>
      )}
    </div>
  )
}