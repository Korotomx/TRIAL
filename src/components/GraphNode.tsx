import { Handle, Position, type NodeProps } from '@xyflow/react'
import type { GraphNodeFlow } from '../graph/layout'
import type { DecompositionStatus, NodeType } from '../types/graph'
import { evidenceLabel } from '../lib/confidence'
import { supportInfo } from './EvidenceDrawer'

const typeBarColors: Partial<Record<NodeType, string>> = {
  goal: '#8b5cf6',
  concept: '#3b82f6',
  claim: '#f97316',
  evidence: '#22c55e',
}

const statusBadgeLabels: Partial<Record<DecompositionStatus, string>> = {
  atomic_definition: '定义',
  atomic_fact: '事实',
  atomic_skill: '技能',
  ill_structured: '结构不良',
  contested: '争议',
  insufficient_source: '源不足',
  unknown: '未知',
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
    canFetchExpand = false,
    expanding = false,
    onFetchExpand,
    onOpenEvidence,
    canExplainExternal = false,
    onExplainExternal,
    onChangeTarget,
  } = data as GraphNodeCardData
  const barColor = typeBarColors[node.type] ?? '#7c8ba1'
  const isKnown = masteryState === 'known'
  const showFetch = canFetchExpand && !isKnown
  const showExplain =
    canExplainExternal && !isKnown && !node.externalExplainError
  const externalRefCount = node.externalSources?.length ?? 0

  return (
    <div
      className={`fade-in relative flex h-24 w-[220px] flex-col rounded-lg border ${
        node.external
          ? 'border-dashed border-info-400/60'
          : cardBorderClass(node.status)
      } ${
        node.status === 'unknown' ? 'bg-ink-900' : 'bg-ink-850'
      } shadow-lg ${selected ? 'ring-2 ring-accent-400' : chainHighlight ? 'ring-1 ring-success-400/50' : ''} ${
        directKnown ? 'opacity-60' : ''
      }`}
    >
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
          className={`badge absolute -top-2 left-4 z-10 whitespace-nowrap rounded-full px-1.5 text-[9px] leading-4 hover:brightness-125 after:absolute after:content-[''] after:-inset-1.5 md:after:hidden ${
            supportInfo(node.source.support).cls
          }`}
        >
          证据
        </button>
      )}
      {node.external && (
        <span className="badge absolute -top-2 right-4 z-10 whitespace-nowrap rounded-full bg-info-400/15 px-1.5 text-[9px] leading-4 text-info-400">
          外部知识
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
          推导完成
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
            {node.external
              ? externalRefCount > 0
                ? `参考 ${externalRefCount}`
                : ''
              : (node.source?.section ?? '')}
          </span>
          {directKnown && (
            <span className="shrink-0 text-[9px] leading-4 text-success-400">
              直接懂了
            </span>
          )}
          <span
            className={`h-2 w-2 rounded-full ${confidenceDotClass(node.confidence)}`}
            title={`模型自评 ${Math.round(node.confidence * 100)}% · ${
              node.external ? '外部知识（未核验）' : evidenceLabel(node.source)
            }`}
          />
        </div>
      </div>
      <Handle type="source" position={Position.Top} />
      {(showFetch || showExplain) && (
        <div className="absolute -bottom-3 left-1/2 z-10 flex gap-1.5 [transform:translateX(-50%)]">
          {showFetch && (
            <button
              type="button"
              disabled={expanding}
              onClick={(e) => {
                e.stopPropagation()
                onFetchExpand?.()
              }}
              className="btn relative h-auto whitespace-nowrap rounded-full border-accent-600 bg-ink-800 px-2 py-0.5 text-[10px] leading-4 text-accent-400 hover:bg-ink-700 after:absolute after:content-[''] after:-inset-1.5 md:after:hidden"
            >
              {expanding ? '展开中…' : '还不懂，拆一层'}
            </button>
          )}
          {showExplain && (
            <button
              type="button"
              disabled={expanding}
              onClick={(e) => {
                e.stopPropagation()
                onExplainExternal?.()
              }}
              className="btn relative h-auto whitespace-nowrap rounded-full border-info-400/60 bg-ink-800 px-2 py-0.5 text-[10px] leading-4 text-info-400 hover:bg-ink-700 after:absolute after:content-[''] after:-inset-1.5 md:after:hidden"
            >
              {expanding ? '正在补外部解释…（约 10–20 秒）' : '还不懂，补外部解释'}
            </button>
          )}
        </div>
      )}
      {showExplain && expanding && (
        <div className="absolute left-1/2 top-full z-10 mt-3 w-max max-w-[220px] -translate-x-1/2 rounded-md border border-info-400/50 bg-ink-800 px-2 py-1 text-[10px] leading-4 text-info-400 shadow-lg">
          正在补外部解释…（约 10–20 秒）
        </div>
      )}
      {node.externalExplainError && (
        <div className="absolute left-1/2 top-full z-20 mt-2 w-[220px] -translate-x-1/2 rounded-md border border-danger-400/50 bg-ink-800 p-2 text-[10px] leading-4 text-mist-300 shadow-lg">
          <p className="text-danger-400">
            模型这次没补出解释：{node.externalExplainError}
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
              重试
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onChangeTarget?.()
              }}
              className="btn h-6 flex-1 rounded px-1.5 text-[10px] leading-4"
            >
              换目标 / 自定义目标
            </button>
          </div>
        </div>
      )}
    </div>
  )
}