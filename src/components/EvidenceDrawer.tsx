import { useEffect } from 'react'
import type { GraphNode, NodeType, SourceSpan } from '../types/graph'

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

interface SupportInfo {
  label: string
  cls: string
  defaultReason: string
}

export function supportInfo(support: SourceSpan['support']): SupportInfo {
  switch (support) {
    case 'yes':
      return {
        label: '支持',
        cls: 'border-green-700 bg-green-950 text-green-300',
        defaultReason: '语义核验判定引文直接支持该节点主张。',
      }
    case 'partial':
      return {
        label: '部分支持',
        cls: 'border-yellow-700 bg-yellow-950 text-yellow-300',
        defaultReason: '引文只支持主张的一部分，置信度已下调。',
      }
    case 'unchecked':
      return {
        label: '未完成语义核验',
        cls: 'border-slate-600 bg-slate-800 text-slate-400',
        defaultReason: '语义核验未完成，仅通过原文子串检查，请自行判断引文是否支持主张。',
      }
    default:
      return {
        label: '未核验（示例/手工数据）',
        cls: 'border-slate-600 bg-slate-800 text-slate-400',
        defaultReason: '示例或手工数据，未经过核验流程。',
      }
  }
}

interface EvidenceDrawerProps {
  node: GraphNode | null
  onClose: () => void
}

export default function EvidenceDrawer({ node, onClose }: EvidenceDrawerProps) {
  useEffect(() => {
    if (!node) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [node, onClose])

  if (!node || !node.source) return null
  const source = node.source
  const info = supportInfo(source.support)

  return (
    <div className="absolute inset-0 z-30" onClick={onClose}>
      <div className="absolute inset-0 bg-slate-950/60" />
      <aside
        className="absolute right-0 top-0 flex h-full w-96 max-w-full flex-col overflow-y-auto border-l border-slate-700 bg-slate-900 p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="rounded bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300">
              {typeLabels[node.type]}
            </span>
            <span className="text-[11px] text-slate-500">证据抽屉</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭证据抽屉"
            className="rounded px-1.5 text-lg leading-none text-slate-500 hover:bg-slate-800 hover:text-slate-200"
          >
            ×
          </button>
        </div>

        <h2 className="mt-3 text-base font-semibold leading-6 text-slate-100">
          {node.title}
        </h2>

        <section className="mt-4">
          <h3 className="text-xs font-medium text-slate-500">节点主张</h3>
          <p className="mt-1 text-sm leading-5 text-slate-300">{node.oneLine}</p>
        </section>

        <section className="mt-4">
          <h3 className="text-xs font-medium text-slate-500">
            原文引文 · {source.section ?? source.docId}
          </h3>
          <blockquote className="mt-1 select-text whitespace-pre-wrap border-l-2 border-slate-600 bg-slate-800/50 pl-3 pr-2 py-2 font-mono text-xs leading-5 text-slate-200">
            {source.quote}
          </blockquote>
        </section>

        <section className="mt-4">
          <h3 className="text-xs font-medium text-slate-500">核验结论</h3>
          <span
            className={`mt-1 inline-block rounded-full border px-2.5 py-0.5 text-xs ${info.cls}`}
          >
            {info.label}
          </span>
        </section>

        <section className="mt-4">
          <h3 className="text-xs font-medium text-slate-500">理由</h3>
          <p className="mt-1 text-sm leading-5 text-slate-300">
            {source.supportReason || info.defaultReason}
          </p>
        </section>

        <section className="mt-4 flex items-center gap-3 text-xs text-slate-400">
          <span>置信度 {(node.confidence * 100).toFixed(0)}%</span>
          <span
            className={
              source.verified ? 'text-green-400' : 'text-slate-500'
            }
          >
            {source.verified ? '已核验' : '未核验'}
          </span>
        </section>
      </aside>
    </div>
  )
}