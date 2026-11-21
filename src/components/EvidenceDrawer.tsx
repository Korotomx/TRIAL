import { useEffect } from 'react'
import type { GraphNode, NodeType, SourceSpan } from '../types/graph'
import ExternalRefs from './ExternalRefs'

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
        cls: 'badge-success',
        defaultReason: '语义核验判定引文直接支持该节点主张。',
      }
    case 'partial':
      return {
        label: '部分支持',
        cls: 'badge-warning',
        defaultReason: '引文只支持主张的一部分，置信度已下调。',
      }
    case 'unchecked':
      return {
        label: '未完成语义核验',
        cls: 'badge-neutral',
        defaultReason: '语义核验未完成，仅通过原文子串检查，请自行判断引文是否支持主张。',
      }
    default:
      return {
        label: '未核验（示例/手工数据）',
        cls: 'badge-neutral',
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

  if (!node || (!node.source && !node.external)) return null
  const source = node.source
  const info = source ? supportInfo(source.support) : null

  return (
    <div className="absolute inset-0 z-30 max-md:fixed max-md:z-[60]" onClick={onClose}>
      <div className="absolute inset-0 bg-ink-950/60" />
      <aside
        className="panel absolute right-0 top-0 flex h-full w-96 max-w-full flex-col overflow-y-auto border-l border-ink-700 p-5 shadow-2xl max-md:inset-x-0 max-md:right-auto max-md:top-auto max-md:bottom-0 max-md:h-auto max-md:max-h-[80vh] max-md:w-full max-md:rounded-t-2xl max-md:rounded-b-none max-md:border-t max-md:border-l-0 max-md:bg-ink-900 max-md:pb-[calc(1.25rem+env(safe-area-inset-bottom))]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 -mx-5 -mt-5 flex items-start justify-between gap-2 border-b border-ink-800 bg-ink-900 px-5 py-3 md:static md:mx-0 md:mt-0 md:border-0 md:bg-transparent md:p-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="badge badge-neutral">
              {typeLabels[node.type]}
            </span>
            {node.external && (
              <span className="badge badge-neutral">外部</span>
            )}
            <span className="text-[11px] text-mist-500">证据抽屉</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭证据抽屉"
            className="btn btn-ghost h-10 w-10 shrink-0 px-0 text-lg leading-none hover:text-mist-100 md:h-7 md:w-auto md:px-1.5"
          >
            ×
          </button>
        </div>

        <h2 className="mt-3 break-words text-base font-semibold leading-6 text-mist-100">
          {node.title}
        </h2>

        <section className="mt-4">
          <h3 className="text-xs font-medium text-mist-500">节点主张</h3>
          <p className="mt-1 break-words text-sm leading-5 text-mist-300">{node.oneLine}</p>
        </section>

        {node.external && (
          <>
            <section className="mt-4">
              <h3 className="text-xs font-medium text-info-400">
                外部知识说明（非原文）
              </h3>
              <p className="mt-1 break-words text-sm leading-5 text-mist-300">
                {node.sourceNote}
              </p>
            </section>

            <section className="mt-4">
              <h3 className="text-xs font-medium text-mist-500">参考来源</h3>
              <p className="mt-1 text-xs leading-5 text-mist-500">
                这是模型常识，未通过原文核验，建议自行核对
              </p>
              <div className="mt-2">
                <ExternalRefs sources={node.externalSources ?? []} />
              </div>
              {(node.externalSources?.length ?? 0) === 0 && (
                <p className="mt-1 text-xs leading-5 text-mist-500">
                  这次没有给出可验证的参考链接
                </p>
              )}
            </section>
          </>
        )}

        {source && (
          <>
            <section className="mt-4">
              <h3 className="text-xs font-medium text-mist-500">
                原文引文 · {source.section ?? source.docId}
              </h3>
              <blockquote className="mt-1 select-text whitespace-pre-wrap break-words border-l-2 border-ink-600 bg-ink-800/50 pl-3 pr-2 py-2 font-mono text-xs leading-5 text-mist-100">
                {source.quote}
              </blockquote>
            </section>

            <section className="mt-4">
              <h3 className="text-xs font-medium text-mist-500">核验结论</h3>
              <span className={`badge mt-1 ${info?.cls}`}>
                {info?.label}
              </span>
            </section>

            <section className="mt-4">
              <h3 className="text-xs font-medium text-mist-500">理由</h3>
              <p className="mt-1 break-words text-sm leading-5 text-mist-300">
                {source.supportReason || info?.defaultReason}
              </p>
            </section>
          </>
        )}

        <section className="mt-4 flex items-center gap-3 text-xs text-mist-500">
          <span>置信度 {(node.confidence * 100).toFixed(0)}%</span>
          <span
            className={
              source?.verified ? 'text-success-400' : 'text-mist-500'
            }
          >
            {node.external ? '未核验' : source?.verified ? '已核验' : '未核验'}
          </span>
        </section>
      </aside>
    </div>
  )
}