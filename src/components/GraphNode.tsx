import { Handle, Position, type NodeProps } from '@xyflow/react'
import type { GraphNodeFlow } from '../graph/layout'
import type { NodeType } from '../types/graph'

const typeBarColors: Partial<Record<NodeType, string>> = {
  goal: '#a855f7',
  concept: '#3b82f6',
  claim: '#f97316',
  evidence: '#22c55e',
}

function confidenceDotClass(confidence: number): string {
  if (confidence >= 0.7) return 'bg-green-500'
  if (confidence >= 0.4) return 'bg-yellow-500'
  return 'bg-gray-500'
}

export default function GraphNodeCard({ data, selected }: NodeProps<GraphNodeFlow>) {
  const {
    node,
    hiddenPrereqCount = 0,
    onExpand,
    masteryState,
    canFetchExpand = false,
    expanding = false,
    onFetchExpand,
  } = data
  const barColor = typeBarColors[node.type] ?? '#64748b'
  const isKnown = masteryState === 'known'
  const showExpand =
    hiddenPrereqCount > 0 && node.status === 'structured' && !isKnown
  const showFetch = canFetchExpand && !isKnown

  return (
    <div
      className={`fade-in relative flex h-24 w-[220px] flex-col rounded-lg border border-slate-700 bg-slate-900 shadow-lg ${
        selected ? 'ring-2 ring-sky-400' : ''
      } ${isKnown ? 'opacity-60' : ''}`}
    >
      {isKnown && (
        <span className="absolute -right-1.5 -top-1.5 z-10 flex h-4 w-4 items-center justify-center rounded-full bg-green-500 text-[10px] leading-none text-white">
          ✓
        </span>
      )}
      <Handle type="target" position={Position.Bottom} />
      <div className="h-1 shrink-0 rounded-t-lg" style={{ backgroundColor: barColor }} />
      <div className="flex min-h-0 flex-1 flex-col px-3 py-1.5">
        <p className="line-clamp-2 text-sm font-medium leading-5 text-slate-100">
          {node.title}
        </p>
        <p className="line-clamp-2 text-xs leading-4 text-slate-400">
          {node.oneLine}
        </p>
        <div className="mt-auto flex items-center justify-between">
          <span className="text-[10px] text-slate-500">
            {node.source?.section ?? ''}
          </span>
          <span
            className={`h-2 w-2 rounded-full ${confidenceDotClass(node.confidence)}`}
            title={`置信度 ${node.confidence}`}
          />
        </div>
      </div>
      <Handle type="source" position={Position.Top} />
      {(showExpand || showFetch) && (
        <div className="absolute -bottom-3 left-1/2 z-10 flex -translate-x-1/2 gap-1.5">
          {showExpand && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onExpand?.()
              }}
              className="whitespace-nowrap rounded-full border border-slate-600 bg-slate-800 px-2 py-0.5 text-[10px] leading-4 text-slate-300 hover:bg-slate-700"
            >
              ＋{hiddenPrereqCount} 前置
            </button>
          )}
          {showFetch && (
            <button
              type="button"
              disabled={expanding}
              onClick={(e) => {
                e.stopPropagation()
                onFetchExpand?.()
              }}
              className="whitespace-nowrap rounded-full border border-sky-700 bg-slate-800 px-2 py-0.5 text-[10px] leading-4 text-sky-300 hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {expanding ? '展开中…' : '＋ 展开前置'}
            </button>
          )}
        </div>
      )}
    </div>
  )
}