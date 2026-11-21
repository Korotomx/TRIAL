import type {
  DecompositionStatus,
  GraphNode,
  NodeType,
} from '../types/graph'
import type { MasteryState } from '../graph/visibility'

const typeLabels: Record<NodeType, string> = {
  goal: '目标',
  claim: '主张',
  concept: '概念',
  skill: '技能',
  evidence: '证据',
  definition: '定义',
  example: '示例',
  counterexample: '反例',
  question: '问题',
  external: '外部知识',
}

const statusLabels: Record<DecompositionStatus, string> = {
  structured: '可拆解',
  atomic_definition: '原子定义',
  atomic_fact: '原子事实',
  atomic_skill: '原子技能',
  ill_structured: '结构不良',
  contested: '有争议',
  insufficient_source: '源文不足',
  unknown: '未知',
}

interface InspectorProps {
  node: GraphNode | null
  onClose: () => void
  masteryState: MasteryState
  onToggleKnown: () => void
  onMarkSkip: () => void
  canFetchExpand?: boolean
  expanding?: boolean
  expandError?: string | null
  emptyExpand?: boolean
  onFetchExpand?: () => void
}

export default function Inspector({
  node,
  onClose,
  masteryState,
  onToggleKnown,
  onMarkSkip,
  canFetchExpand = false,
  expanding = false,
  expandError = null,
  emptyExpand = false,
  onFetchExpand,
}: InspectorProps) {
  if (!node) {
    return (
      <aside className="w-80 shrink-0 rounded-xl border border-slate-800 bg-slate-900/60 p-5">
        <h2 className="text-sm font-semibold text-slate-200">节点检查器</h2>
        <p className="mt-3 text-sm text-slate-400">
          点击任意节点，查看它为什么在这里
        </p>
        <ol className="mt-4 list-decimal space-y-2 pl-5 text-xs leading-5 text-slate-500">
          <li>在画布中点击一个节点卡片</li>
          <li>这里会显示它的一句话解释、为什么需要、原文出处</li>
          <li>点击画布空白处或右上角 × 关闭</li>
        </ol>
      </aside>
    )
  }

  return (
    <aside className="flex w-80 shrink-0 flex-col overflow-y-auto rounded-xl border border-slate-800 bg-slate-900/60 p-5">
      <div className="flex items-start justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          <span className="rounded bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300">
            {typeLabels[node.type]}
          </span>
          <span className="rounded bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300">
            {statusLabels[node.status]}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭检查器"
          className="rounded px-1.5 text-lg leading-none text-slate-500 hover:bg-slate-800 hover:text-slate-200"
        >
          ×
        </button>
      </div>

      <h2 className="mt-3 text-base font-semibold leading-6 text-slate-100">
        {node.title}
      </h2>
      <p className="mt-1 text-sm leading-5 text-slate-400">{node.oneLine}</p>

      <section className="mt-4">
        <h3 className="text-xs font-medium text-slate-500">为什么需要</h3>
        <p className="mt-1 text-sm leading-5 text-slate-300">{node.whyNeeded}</p>
      </section>

      {node.source && (
        <section className="mt-4">
          <h3 className="text-xs font-medium text-slate-500">
            原文 · {node.source.section ?? node.source.docId}
          </h3>
          <blockquote className="mt-1 select-text border-l-2 border-slate-700 pl-3 text-sm italic leading-5 text-slate-300">
            {node.source.quote}
          </blockquote>
        </section>
      )}

      <section className="mt-4 flex items-center gap-4 text-xs text-slate-400">
        <span>置信度 {(node.confidence * 100).toFixed(0)}%</span>
        {node.effortMin !== undefined && <span>预计 {node.effortMin} 分钟</span>}
      </section>

      {node.stopReason && (
        <section className="mt-4 rounded-lg border border-slate-700 bg-slate-800/50 p-3">
          <h3 className="text-xs font-medium text-slate-400">为什么到此为止</h3>
          <p className="mt-1 text-sm leading-5 text-slate-300">
            {node.stopReason}
          </p>
        </section>
      )}

      {canFetchExpand && (
        <button
          type="button"
          disabled={expanding}
          onClick={onFetchExpand}
          className="mt-5 w-full rounded-lg border border-sky-700 bg-sky-950/40 px-3 py-1.5 text-sm text-sky-300 hover:bg-sky-900/40 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {expanding ? '展开中…' : '展开前置'}
        </button>
      )}

      {expandError && (
        <div className="mt-3 rounded-lg border border-red-900 bg-red-950/40 p-3">
          <p className="text-sm leading-5 text-red-300">展开失败：{expandError}</p>
          <button
            type="button"
            disabled={expanding}
            onClick={onFetchExpand}
            className="mt-2 rounded border border-red-800 px-3 py-1 text-xs text-red-200 hover:bg-red-900/40 disabled:cursor-not-allowed disabled:opacity-50"
          >
            重试
          </button>
        </div>
      )}

      {emptyExpand && (
        <p className="mt-3 text-sm text-slate-400">这次没拆出前置</p>
      )}

      <div className="mt-5 flex gap-2 border-t border-slate-800 pt-4">
        <button
          type="button"
          disabled={node.type === 'goal'}
          onClick={onToggleKnown}
          className={`flex-1 rounded-lg border px-3 py-1.5 text-sm disabled:cursor-not-allowed disabled:opacity-40 ${
            masteryState === 'known'
              ? 'border-green-600 bg-green-900/40 text-green-300 hover:bg-green-900/60'
              : 'border-slate-600 text-slate-300 hover:bg-slate-800'
          }`}
        >
          {masteryState === 'known' ? '取消已掌握' : '已掌握'}
        </button>
        <button
          type="button"
          disabled={node.type === 'goal'}
          onClick={onMarkSkip}
          className="flex-1 rounded-lg border border-slate-600 px-3 py-1.5 text-sm text-slate-300 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
        >
          不学
        </button>
      </div>
    </aside>
  )
}