import { useEffect, useRef, useState, type ReactNode } from 'react'
import type {
  DecompositionStatus,
  GraphData,
  GraphNode,
  Lens,
  NodeType,
} from '../types/graph'
import type { MasteryState } from '../graph/visibility'
import { evidenceLabel } from '../lib/confidence'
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

const lensLabels: Record<Lens, string> = {
  argument: '论证',
  concept: '概念',
  method: '方法',
  chronology: '时序',
  theme: '主题',
  critique: '批判',
}

const atomicStopDefaults: Partial<Record<DecompositionStatus, string>> = {
  atomic_definition: '这是一个定义/术语，再拆只会变成同义反复',
  atomic_fact: '这是一个单一事实，没有可拆的前置逻辑',
  atomic_skill: '这是一个单一操作，按步骤练即可',
}

interface InspectorProps {
  node: GraphNode | null
  graph?: GraphData | null
  tab: 'inspector' | 'derivation'
  onTabChange: (tab: 'inspector' | 'derivation') => void
  derivation?: ReactNode
  onClose: () => void
  masteryState: MasteryState
  onToggleKnown: () => void
  onMarkSkip: () => void
  canFetchExpand?: boolean
  expanding?: boolean
  expandError?: string | null
  emptyExpand?: boolean
  onFetchExpand?: () => void
  onRefineLens?: (lens: Lens) => void
  selectedLens?: Lens | null
  onOpenEvidence?: () => void
  canExplainExternal?: boolean
  onExplainExternal?: () => void
  onChangeTarget?: () => void
}

export default function Inspector({
  node,
  graph = null,
  tab,
  onTabChange,
  derivation,
  onClose,
  masteryState,
  onToggleKnown,
  onMarkSkip,
  canFetchExpand = false,
  expanding = false,
  expandError = null,
  emptyExpand = false,
  onFetchExpand,
  onRefineLens,
  selectedLens = null,
  onOpenEvidence,
  canExplainExternal = false,
  onExplainExternal,
  onChangeTarget,
}: InspectorProps) {
  const [showConfidenceHelp, setShowConfidenceHelp] = useState(false)
  const confidenceHelpRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!showConfidenceHelp) return
    const handlePointerDown = (event: PointerEvent) => {
      if (!confidenceHelpRef.current?.contains(event.target as Node)) {
        setShowConfidenceHelp(false)
      }
    }
    document.addEventListener('pointerdown', handlePointerDown)
    return () => document.removeEventListener('pointerdown', handlePointerDown)
  }, [showConfidenceHelp])

  const closePanel = () => {
    if (tab === 'derivation') onTabChange('inspector')
    onClose()
  }

  const tabBar = (
    <div className="flex items-center gap-1">
      <div
        role="tablist"
        aria-label="右侧面板"
        className="flex flex-1 gap-1 rounded-lg bg-ink-900 p-1"
      >
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'inspector'}
          onClick={() => onTabChange('inspector')}
          className={`h-10 flex-1 rounded-md text-xs transition-colors md:h-7 ${
            tab === 'inspector'
              ? 'bg-ink-700 text-mist-100'
              : 'text-mist-500 hover:text-mist-300'
          }`}
        >
          检查器
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'derivation'}
          onClick={() => onTabChange('derivation')}
          className={`h-10 flex-1 rounded-md text-xs transition-colors md:h-7 ${
            tab === 'derivation'
              ? 'bg-ink-700 text-mist-100'
              : 'text-mist-500 hover:text-mist-300'
          }`}
        >
          推导链
        </button>
      </div>
      {tab === 'derivation' && (
        <button
          type="button"
          onClick={closePanel}
          aria-label="关闭推导面板"
          className="btn btn-ghost h-10 w-10 shrink-0 px-0 text-lg leading-none hover:text-mist-100 md:hidden"
        >
          ×
        </button>
      )}
    </div>
  )

  if (!node && tab === 'inspector') {
    return (
      <aside className="panel w-80 shrink-0 p-5 max-md:hidden">
        {tabBar}
        <h2 className="mt-3 text-sm font-semibold text-mist-100">节点检查器</h2>
        <p className="mt-3 text-sm text-mist-500">
          点击任意节点，查看它为什么在这里
        </p>
        <ol className="mt-4 list-decimal space-y-2 pl-5 text-xs leading-5 text-mist-500">
          <li>在画布中点击一个节点卡片</li>
          <li>这里会显示它的一句话解释、为什么需要、原文出处</li>
          <li>点击画布空白处或右上角 × 关闭</li>
        </ol>
      </aside>
    )
  }

  if (tab === 'derivation') {
    return (
      <>
        <div
          className="fixed inset-0 z-40 bg-ink-950/60 md:hidden"
          onClick={closePanel}
          aria-hidden="true"
        />
        <aside className="panel flex w-80 shrink-0 flex-col overflow-y-auto p-5 max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:z-50 max-md:max-h-[62vh] max-md:w-auto max-md:shrink max-md:rounded-t-2xl max-md:rounded-b-none max-md:bg-ink-900 max-md:pb-[calc(1.25rem+env(safe-area-inset-bottom))] max-md:shadow-2xl">
          <div
            className="mx-auto mb-2 h-1 w-10 shrink-0 rounded-full bg-ink-600 md:hidden"
            aria-hidden="true"
          />
          {tabBar}
          <div className="mt-3">{derivation}</div>
        </aside>
      </>
    )
  }

  if (!node) return null

  const isAtomic =
    node.status === 'atomic_definition' ||
    node.status === 'atomic_fact' ||
    node.status === 'atomic_skill'
  const supporters =
    node.status === 'contested' && graph
      ? graph.edges.filter((e) => e.to === node.id && e.type === 'supports')
      : []
  const opposers =
    node.status === 'contested' && graph
      ? graph.edges.filter((e) => e.to === node.id && e.type === 'contradicts')
      : []
  const nodeTitle = (id: string) =>
    graph?.nodes.find((n) => n.id === id)?.title ?? id

  return (
    <>
      <div
        className="fixed inset-0 z-40 bg-ink-950/60 md:hidden"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside className="panel flex w-80 shrink-0 flex-col overflow-y-auto p-5 max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:z-50 max-md:max-h-[62vh] max-md:w-auto max-md:shrink max-md:rounded-t-2xl max-md:rounded-b-none max-md:bg-ink-900 max-md:pb-[calc(1.25rem+env(safe-area-inset-bottom))] max-md:shadow-2xl">
        <div
          className="mx-auto mb-2 h-1 w-10 shrink-0 rounded-full bg-ink-600 md:hidden"
          aria-hidden="true"
        />
        {tabBar}
        {node.externalOnly && (
          <div className="mt-3 rounded-lg border border-warning-400/40 bg-warning-400/10 p-3 text-sm leading-5 text-warning-400">
            该目标由外部知识补全，原文未覆盖
          </div>
        )}
        <div className="mt-3 flex items-start justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          <span className="badge badge-neutral">
            {typeLabels[node.type]}
          </span>
          <span className="badge badge-neutral">
            {statusLabels[node.status]}
          </span>
          {isAtomic && (
            <span className="badge badge-success">
              已到叶子
            </span>
          )}
          {node.external && (
            <span className="badge bg-info-400/15 text-info-400">
              外部知识（非原文）
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭检查器"
          className="btn btn-ghost h-10 w-10 shrink-0 px-0 text-lg leading-none hover:text-mist-100 md:h-7 md:w-auto md:px-1.5"
        >
          ×
        </button>
      </div>

      <h2 className="mt-3 break-words text-base font-semibold leading-6 text-mist-100">
        {node.title}
      </h2>
      <p className="mt-1 break-words text-sm leading-5 text-mist-500">{node.oneLine}</p>

      {node.external && (
        <section className="mt-4 rounded-lg border border-info-400/40 bg-info-400/10 p-3">
          <h3 className="text-xs font-medium text-info-400">
            外部知识（非原文）
          </h3>
          <p className="mt-1 break-words text-sm leading-5 text-mist-300">
            {node.sourceNote}
          </p>
          <p className="mt-2 text-xs leading-5 text-mist-500">
            这是模型常识，未通过原文核验，建议自行核对
          </p>
          {node.externalSources && node.externalSources.length > 0 && (
            <div className="mt-2">
              <ExternalRefs sources={node.externalSources} />
            </div>
          )}
          <button
            type="button"
            onClick={onOpenEvidence}
            className="btn btn-sm btn-secondary mt-2 h-10 md:h-7"
          >
            查看证据
          </button>
        </section>
      )}

      {node.status === 'contested' && (
        <section className="mt-4 grid grid-cols-2 gap-2">
          <div className="rounded-lg border border-ink-700 bg-ink-800/50 p-2">
            <h3 className="text-xs font-medium text-success-400">支持</h3>
            <ul className="mt-1 space-y-1">
              {supporters.length === 0 ? (
                <li className="text-xs text-mist-500">—</li>
              ) : (
                supporters.map((e) => (
                  <li key={e.id} className="text-xs leading-4 text-mist-300">
                    {nodeTitle(e.from)}
                  </li>
                ))
              )}
            </ul>
          </div>
          <div className="rounded-lg border border-danger-400/40 bg-danger-400/10 p-2">
            <h3 className="text-xs font-medium text-danger-400">反对</h3>
            <ul className="mt-1 space-y-1">
              {opposers.length === 0 ? (
                <li className="text-xs text-mist-500">—</li>
              ) : (
                opposers.map((e) => (
                  <li key={e.id} className="text-xs leading-4 text-danger-400">
                    {nodeTitle(e.from)}
                  </li>
                ))
              )}
            </ul>
          </div>
        </section>
      )}

      <section className="mt-4">
        <h3 className="text-xs font-medium text-mist-500">为什么需要</h3>
        <p className="mt-1 break-words text-sm leading-5 text-mist-300">{node.whyNeeded}</p>
      </section>

      {node.source && (
        <section className="mt-4">
          <h3 className="text-xs font-medium text-mist-500">
            原文 · {node.source.section ?? node.source.docId}
          </h3>
          <blockquote className="mt-1 select-text whitespace-pre-wrap break-words border-l-2 border-ink-700 pl-3 text-sm italic leading-5 text-mist-300">
            {node.source.quote}
          </blockquote>
          <button
            type="button"
            onClick={onOpenEvidence}
            className="btn btn-sm btn-secondary mt-2 h-10 md:h-7"
          >
            查看证据
          </button>
        </section>
      )}

      <section className="mt-4 flex items-center gap-4 text-xs text-mist-500">
        <div className="relative flex items-center gap-1" ref={confidenceHelpRef}>
          <span>置信度 {(node.confidence * 100).toFixed(0)}%</span>
          <button
            type="button"
            onClick={() => setShowConfidenceHelp((v) => !v)}
            aria-label="置信度说明"
            aria-expanded={showConfidenceHelp}
            className="btn btn-ghost h-10 w-10 shrink-0 px-0 text-xs leading-none text-mist-500 hover:text-mist-100 md:h-6 md:w-6"
          >
            ?
          </button>
          {showConfidenceHelp && (
            <div className="absolute left-0 top-full z-20 mt-1 w-64 rounded-lg border border-ink-600 bg-ink-800 p-3 text-left text-[11px] leading-5 text-mist-300 shadow-xl">
              <p className="font-medium text-mist-100">
                模型自评 {(node.confidence * 100).toFixed(0)}%（未校准）
              </p>
              <p className="mt-1">
                证据：
                {node.external ? '外部知识（未核验）' : evidenceLabel(node.source)}
              </p>
              {node.external && (
                <p className="mt-1">外部知识不封顶，保留模型自评</p>
              )}
              <p className="mt-1 text-mist-500">
                参考阈值：≥0.7 高，可直接用；0.4–0.7 中，建议对照原文；&lt;0.4
                低，视为待验证
              </p>
            </div>
          )}
        </div>
        {node.effortMin !== undefined && <span>预计 {node.effortMin} 分钟</span>}
      </section>

      {node.status === 'ill_structured' && (
        <section className="mt-4 rounded-lg border border-warning-400/40 bg-warning-400/10 p-3">
          <h3 className="text-sm font-medium text-warning-400">
            这个目标现在拆不动
          </h3>
          {node.lenses && node.lenses.length > 0 && (
            <>
              <p className="mt-2 text-xs text-mist-500">选一个视角重新拆：</p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {node.lenses.map((lens) => (
                  <button
                    key={lens}
                    type="button"
                    disabled={expanding}
                    onClick={() => onRefineLens?.(lens)}
                    className={`btn btn-sm h-10 rounded-full md:h-7 ${
                      selectedLens === lens
                        ? 'border-warning-400 bg-warning-400/15 text-warning-400'
                        : 'btn-secondary'
                    }`}
                  >
                    {lensLabels[lens]}
                  </button>
                ))}
              </div>
            </>
          )}
          {node.questions && node.questions.length > 0 && (
            <ol className="mt-2 list-decimal space-y-1 pl-4 text-xs leading-5 text-mist-300">
              {node.questions.map((q, i) => (
                <li key={i}>{q}</li>
              ))}
            </ol>
          )}
        </section>
      )}

      {node.status === 'insufficient_source' && (
        <p className="mt-4 rounded-lg border border-dashed border-ink-600 bg-ink-800/40 p-3 text-sm leading-5 text-mist-300">
          当前材料没有覆盖，需要补充外部资料
        </p>
      )}

      {node.status === 'unknown' && (
        <p className="mt-4 rounded-lg border border-ink-700 bg-ink-900/60 p-3 text-sm leading-5 text-mist-500">
          找不到可靠依据，先不强行拆
        </p>
      )}

      {(node.stopReason || isAtomic) && (
        <section className="mt-4 rounded-lg border border-ink-700 bg-ink-800/50 p-3">
          <h3 className="text-xs font-medium text-mist-500">为什么到此为止</h3>
          <p className="mt-1 text-sm leading-5 text-mist-300">
            {node.stopReason || atomicStopDefaults[node.status]}
          </p>
        </section>
      )}

      {canFetchExpand && (
        <button
          type="button"
          disabled={expanding}
          onClick={onFetchExpand}
          className="btn mt-5 h-10 w-full border-accent-600 bg-accent-500/15 text-accent-400 hover:bg-accent-500/25 md:h-8"
        >
          {expanding ? '展开中…' : '还不懂，拆一层'}
        </button>
      )}

      {canExplainExternal && expanding && (
        <div className="mt-3 rounded-lg border border-info-400/40 bg-info-400/10 p-2.5 text-xs leading-5 text-info-400">
          正在补外部解释…（约 10–20 秒）
        </div>
      )}

      {canExplainExternal && !node.externalExplainError && (
        <button
          type="button"
          disabled={expanding}
          onClick={onExplainExternal}
          className="btn mt-5 h-10 w-full border-info-400/60 bg-info-400/10 text-info-400 hover:bg-info-400/20 md:h-8"
        >
          {expanding ? '正在补外部解释…（约 10–20 秒）' : '还不懂，补外部解释'}
        </button>
      )}

      {node.externalExplainError && (
        <div className="mt-4 rounded-lg border border-danger-400/40 bg-danger-400/10 p-3">
          <p className="text-sm leading-5 text-danger-400">
            模型这次没补出解释：{node.externalExplainError}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={expanding}
              onClick={onExplainExternal}
              className="btn btn-sm btn-danger h-10 md:h-7"
            >
              重试
            </button>
            <button
              type="button"
              onClick={onChangeTarget}
              className="btn btn-sm btn-secondary h-10 md:h-7"
            >
              换目标 / 自定义目标
            </button>
          </div>
        </div>
      )}

      {expandError && (
        <div className="mt-3 rounded-lg border border-danger-400/40 bg-danger-400/10 p-3">
          <p className="text-sm leading-5 text-danger-400">展开失败：{expandError}</p>
          <button
            type="button"
            disabled={expanding}
            onClick={onFetchExpand}
            className="btn btn-sm btn-danger mt-2 h-10 md:h-7"
          >
            重试
          </button>
        </div>
      )}

      {emptyExpand && (
        <p className="mt-3 text-sm text-mist-500">这次没拆出前置</p>
      )}

      {node.status === 'structured' &&
        node.childrenLoaded &&
        !node.external &&
        !emptyExpand && (
          <p className="mt-3 rounded-lg border border-ink-700 bg-ink-900/60 p-2.5 text-xs leading-5 text-mist-500">
            这一层已经拆过了。如果仍然不懂，点它的具体子节点继续拆。
          </p>
        )}

      <div className="mt-5 flex gap-2 border-t border-ink-800 pt-4">
        <button
          type="button"
          disabled={node.type === 'goal'}
          onClick={onToggleKnown}
          className={`btn h-10 flex-1 md:h-8 ${
            masteryState === 'known'
              ? 'border-success-400/60 bg-success-400/15 text-success-400 hover:bg-success-400/25'
              : 'btn-secondary'
          }`}
        >
          {masteryState === 'known' ? '取消懂了' : '懂了'}
        </button>
        <button
          type="button"
          disabled={node.type === 'goal'}
          onClick={onMarkSkip}
          className="btn btn-secondary h-10 flex-1 md:h-8"
        >
          不学
        </button>
      </div>
    </aside>
    </>
  )
}