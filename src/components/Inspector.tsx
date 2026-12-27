import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import type {
  DecompositionStatus,
  GraphData,
  GraphEdge,
  GraphNode,
  Lens,
  MicroData,
  NodeType,
} from '../types/graph'
import type { Actions } from '../state/availableActions'
import { expansionState } from '../graph/derivation'
import type { MasteryState } from '../graph/visibility'
import { evidenceLabel } from '../lib/confidence'
import ExternalRefs from './ExternalRefs'
import MicroDiagram from './MicroDiagram'

const typeLabels: Record<NodeType, string> = {
  goal: 'Goal',
  claim: 'Claim',
  concept: 'Concept',
  skill: 'Skill',
  evidence: 'Evidence',
  definition: 'Definition',
  example: 'Example',
  counterexample: 'Counterexample',
  question: 'Question',
  external: 'External',
}

const statusLabels: Record<DecompositionStatus, string> = {
  structured: 'Structured',
  atomic_definition: 'Atomic definition',
  atomic_fact: 'Atomic fact',
  atomic_skill: 'Atomic skill',
  ill_structured: 'Ill-structured',
  contested: 'Contested',
  insufficient_source: 'Insufficient source',
  unknown: 'Unknown',
}

const lensLabels: Record<Lens, string> = {
  argument: 'Argument',
  concept: 'Concept',
  method: 'Method',
  chronology: 'Chronology',
  theme: 'Theme',
  critique: 'Critique',
}

const atomicStopDefaults: Partial<Record<DecompositionStatus, string>> = {
  atomic_definition: 'A definition or term. Splitting it further would only restate it.',
  atomic_fact: 'A single fact with no prerequisite structure.',
  atomic_skill: 'A single operation. Practice the steps rather than split it.',
}

export function MasteryButtons({ node, graph, value, derived, steps, onMark }: {
  node: GraphNode
  graph: GraphData
  value: MasteryState
  derived: boolean
  steps: GraphEdge[]
  onMark: (value: MasteryState, step?: string) => void
}) {
  const [selected, setSelected] = useState('')
  const step = steps.find(edge => edge.id === selected)?.id
  const needsStep = steps.length > 0 && !step
  const known = value === 'known'
  const goal = node.type === 'goal'
  if (goal && !known && value !== 'skip') return null
  return (
    <div className="flex flex-wrap gap-2 border-t border-ink-800 pt-3">
      <span className="w-full text-xs text-mist-300">
        {derived ? 'Derived' : known ? 'Understood directly' : value === 'skip' ? 'Skipped' :
          value === 'learning' ? 'Learning' : 'Not yet understood'}
      </span>
      {steps.length > 0 && (
        <select aria-label="Step to withdraw" className="field w-full text-xs"
          value={step ?? ''} onChange={event => setSelected(event.target.value)}>
          <option value="">Choose a step to withdraw…</option>
          {steps.map(edge => (
            <option key={edge.id} value={edge.id}>
              {graph.nodes.find(n => n.id === edge.from)?.title} · {edge.warrant}
            </option>
          ))}
        </select>
      )}
      {value === 'skip' ? (
        <button type="button" className="btn btn-secondary" onClick={() => onMark('unknown')}>Recover</button>
      ) : (
        <>
          <button type="button" className="btn btn-secondary h-9" disabled={needsStep}
            onClick={() => onMark(known ? 'unknown' : 'known', step)}>
            {known ? 'Mark as unclear' : 'I understand this'}
          </button>
          {!goal && (
            <>
              <button type="button" className="btn btn-secondary h-9" disabled={needsStep}
                onClick={() => onMark(value === 'learning' ? 'unknown' : 'learning', step)}>
                {value === 'learning' ? 'Stop learning' : 'Learning'}
              </button>
              <button type="button" className="btn btn-secondary h-9" onClick={() => onMark('skip')}>Skip</button>
            </>
          )}
        </>
      )}
    </div>
  )
}

interface InspectorProps {
  node: GraphNode | null
  graph?: GraphData | null
  tab: 'inspector' | 'derivation'
  onTabChange: (tab: 'inspector' | 'derivation') => void
  derivation?: ReactNode
  onClose: () => void
  masteryButtons: ReactNode
  actions: Actions
  onRetry: () => void
  expandError?: string | null
  emptyExpand?: boolean
  onFetchExpand?: () => void
  onRefineLens?: (lens: Lens) => void
  selectedLens?: Lens | null
  onOpenEvidence?: () => void
  onExplainExternal?: () => void
  onChangeTarget?: () => void
  onSetMicro?: (nodeId: string, micro: MicroData | undefined) => void
}

export default function Inspector({
  node,
  graph = null,
  tab,
  onTabChange,
  derivation,
  onClose,
  masteryButtons,
  actions,
  onRetry,
  expandError = null,
  emptyExpand = false,
  onFetchExpand,
  onRefineLens,
  selectedLens = null,
  onOpenEvidence,
  onExplainExternal,
  onChangeTarget,
  onSetMicro,
}: InspectorProps) {
  const { canExpand, canExplain, expanding } = actions
  const [showConfidenceHelp, setShowConfidenceHelp] = useState(false)
  const [figurePickerOpen, setFigurePickerOpen] = useState(false)
  const confidenceHelpRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    setFigurePickerOpen(false)
  }, [node?.id])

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

  const [pos, setPos] = useState<{
    x: number
    y: number
    w: number
    h: number
  } | null>(null)
  const [isDesktop, setIsDesktop] = useState(
    () => window.matchMedia('(min-width: 768px)').matches,
  )
  const panelRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    const mq = window.matchMedia('(min-width: 768px)')
    const sync = () => setIsDesktop(mq.matches)
    mq.addEventListener('change', sync)
    return () => mq.removeEventListener('change', sync)
  }, [])

  const startDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    const el = panelRef.current
    const parent = el?.offsetParent as HTMLElement | null
    if (!el || !parent) return
    e.preventDefault()
    const parentRect = parent.getBoundingClientRect()
    const rect = el.getBoundingClientRect()
    const startX = e.clientX
    const startY = e.clientY
    const baseX = rect.left - parentRect.left
    const baseY = rect.top - parentRect.top
    const w = rect.width
    const h = rect.height
    setPos({ x: baseX, y: baseY, w, h })

    const move = (ev: PointerEvent) => {
      const maxX = Math.max(8, parentRect.width - w - 8)
      const maxY = Math.max(8, parentRect.height - h - 8)
      const nx = Math.max(8, Math.min(baseX + ev.clientX - startX, maxX))
      const ny = Math.max(8, Math.min(baseY + ev.clientY - startY, maxY))
      setPos({ x: nx, y: ny, w, h })
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const dragHandle = (
    <div
      onPointerDown={startDrag}
      className="mb-2 hidden cursor-grab select-none items-center justify-between border border-ink-700 bg-ink-850 px-2 py-1.5 transition-colors hover:border-ink-600 active:cursor-grabbing md:flex"
      title="Drag to move"
    >
      <span className="font-mono text-[9px] uppercase tracking-[0.14em] text-mist-500">
        ⠿ Drag panel
      </span>
      {pos && (
        <button
          type="button"
          onClick={() => setPos(null)}
          onPointerDown={(e) => e.stopPropagation()}
          className="font-mono text-[9px] uppercase tracking-[0.12em] text-mist-500 hover:text-peach-300"
        >
          Reset
        </button>
      )}
    </div>
  )

  const panelStyle = isDesktop && pos
    ? {
        left: pos.x,
        top: pos.y,
        right: 'auto',
        bottom: 'auto',
        width: pos.w,
        height: pos.h,
      }
    : undefined

  const tabBar = (
    <div className="flex items-center gap-1">
      <div
        role="tablist"
        aria-label="Right panel"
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
          Inspector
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
          Derivation
        </button>
      </div>
      {tab === 'derivation' && (
        <button
          type="button"
          onClick={closePanel}
          aria-label="Close derivation panel"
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
        <h2 className="mt-3 text-sm font-semibold text-mist-100">Node inspector</h2>
        <p className="mt-3 text-sm text-mist-500">
          Click any node to see why it is here.
        </p>
        <ol className="mt-4 list-decimal space-y-2 pl-5 text-xs leading-5 text-mist-500">
          <li>Click a node card on the canvas</li>
          <li>You'll see its one-line explanation, why it is needed, and its source</li>
          <li>Click empty canvas or the × in the corner to close</li>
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
        <aside ref={panelRef} style={panelStyle} className="panel flex w-80 shrink-0 flex-col overflow-y-auto p-5 max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:z-50 max-md:max-h-[62vh] max-md:w-auto max-md:shrink max-md:rounded-t-2xl max-md:rounded-b-none max-md:bg-ink-900 max-md:pb-[calc(1.25rem+env(safe-area-inset-bottom))] max-md:shadow-2xl md:absolute md:right-3 md:top-3 md:bottom-3 md:z-40 md:max-h-none md:w-80 md:bg-ink-900/95 md:shadow-2xl md:backdrop-blur">
          <div
            className="mx-auto mb-2 h-1 w-10 shrink-0 rounded-full bg-ink-600 md:hidden"
            aria-hidden="true"
          />
          {dragHandle}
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
      <aside ref={panelRef} style={panelStyle} className="panel flex w-80 shrink-0 flex-col overflow-y-auto p-5 max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:z-50 max-md:max-h-[62vh] max-md:w-auto max-md:shrink max-md:rounded-t-2xl max-md:rounded-b-none max-md:bg-ink-900 max-md:pb-[calc(1.25rem+env(safe-area-inset-bottom))] max-md:shadow-2xl md:absolute md:right-3 md:top-3 md:bottom-3 md:z-40 md:max-h-none md:w-80 md:bg-ink-900/95 md:shadow-2xl md:backdrop-blur">
        <div
          className="mx-auto mb-2 h-1 w-10 shrink-0 rounded-full bg-ink-600 md:hidden"
          aria-hidden="true"
        />
        {dragHandle}
        {tabBar}
        {node.externalOnly && (
          <div className="mt-3 rounded-lg border border-warning-400/40 bg-warning-400/10 p-3 text-sm leading-5 text-warning-400">
            This goal was completed with external knowledge; the source does not cover it.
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
              Leaf
            </span>
          )}
          {node.external && (
            <span className="badge bg-info-400/15 text-info-400">
              External knowledge (not in source)
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close inspector"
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
            External knowledge (not in source)
          </h3>
          <p className="mt-1 break-words text-sm leading-5 text-mist-300">
            {node.sourceNote}
          </p>
          <p className="mt-2 text-xs leading-5 text-mist-500">
            Model background knowledge; not verified against the source. Check it yourself.
          </p>
          {node.illustrative && (
            <p className="mt-2 rounded border border-warning-400/40 bg-warning-400/10 px-2 py-1 text-xs leading-5 text-warning-400">
              Illustrative example or numbers, not source data. For intuition only.
              <span className="mt-1 block">示意例子/数值，非原文数据，仅辅助理解。</span>
            </p>
          )}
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
            View evidence
          </button>
        </section>
      )}

      {['concept', 'skill', 'definition', 'evidence'].includes(node.type) && (
        <section className="mt-4 rounded-lg border border-ink-700 bg-ink-900/50 p-3">
          <MicroDiagram
            key={node.id}
            node={node}
            figures={graph?.figures ?? []}
            onPickFigure={
              onSetMicro && (graph?.figures?.length ?? 0) > 0
                ? () => setFigurePickerOpen((v) => !v)
                : undefined
            }
          />
          {figurePickerOpen && onSetMicro && (
            <div className="mt-3 border-t border-ink-800 pt-2">
              <div className="grid grid-cols-3 gap-2">
                {(graph?.figures ?? []).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => {
                      onSetMicro(node.id, {
                        kind: 'figure',
                        figureId: f.id,
                        caption: (f.caption || node.oneLine).slice(0, 200),
                        bullets: (node.micro?.bullets ?? [node.oneLine, node.whyNeeded].filter(Boolean)).slice(0, 3),
                      })
                      setFigurePickerOpen(false)
                    }}
                    className="overflow-hidden rounded border border-ink-700 bg-ink-950 hover:border-accent-500"
                    title={f.caption}
                  >
                    <img src={f.url} alt="" loading="lazy" className="h-12 w-full object-cover" />
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => {
                  onSetMicro(node.id, undefined)
                  setFigurePickerOpen(false)
                }}
                className="btn btn-ghost mt-2 h-8 w-full text-xs"
              >
                Use template instead
              </button>
            </div>
          )}
        </section>
      )}

      {node.status === 'contested' && (
        <section className="mt-4 grid grid-cols-2 gap-2">
          <div className="rounded-lg border border-ink-700 bg-ink-800/50 p-2">
            <h3 className="text-xs font-medium text-success-400">Supports</h3>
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
            <h3 className="text-xs font-medium text-danger-400">Opposes</h3>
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
        <h3 className="text-xs font-medium text-mist-500">Why it is needed</h3>
        <p className="mt-1 break-words text-sm leading-5 text-mist-300">{node.whyNeeded}</p>
      </section>

      {node.source && (
        <section className="mt-4">
          <h3 className="text-xs font-medium text-mist-500">
            Source · {node.source.section ?? node.source.docId}
          </h3>
          <blockquote className="mt-1 select-text whitespace-pre-wrap break-words border-l-2 border-ink-700 pl-3 text-sm italic leading-5 text-mist-300">
            {node.source.quote}
          </blockquote>
          <button
            type="button"
            onClick={onOpenEvidence}
            className="btn btn-sm btn-secondary mt-2 h-10 md:h-7"
          >
            View evidence
          </button>
        </section>
      )}

      <section className="mt-4 flex items-center gap-4 text-xs text-mist-500">
        <div className="relative flex items-center gap-1" ref={confidenceHelpRef}>
          <span>Confidence {(node.confidence * 100).toFixed(0)}%</span>
          <button
            type="button"
            onClick={() => setShowConfidenceHelp((v) => !v)}
            aria-label="Confidence explanation"
            aria-expanded={showConfidenceHelp}
            className="btn btn-ghost h-10 w-10 shrink-0 px-0 text-xs leading-none text-mist-500 hover:text-mist-100 md:h-6 md:w-6"
          >
            ?
          </button>
          {showConfidenceHelp && (
            <div className="absolute left-0 top-full z-20 mt-1 w-64 rounded-lg border border-ink-600 bg-ink-800 p-3 text-left text-[11px] leading-5 text-mist-300 shadow-xl">
              <p className="font-medium text-mist-100">
                Model self-rating {(node.confidence * 100).toFixed(0)}% (uncalibrated)
              </p>
              <p className="mt-1">
                Evidence: {node.external ? 'external knowledge (unverified)' : evidenceLabel(node.source)}
              </p>
              {node.external && (
                <p className="mt-1">External knowledge is not capped; the model self-rating is kept.</p>
              )}
              <p className="mt-1 text-mist-500">
                Reference: ≥0.7 high, usable; 0.4–0.7 medium, check the source; &lt;0.4 low, treat as unverified.
              </p>
            </div>
          )}
        </div>
        {node.effortMin !== undefined && <span>~{node.effortMin} min</span>}
      </section>

      {node.status === 'ill_structured' && (
        <section className="mt-4 rounded-lg border border-warning-400/40 bg-warning-400/10 p-3">
          <h3 className="text-sm font-medium text-warning-400">
            This goal cannot be split yet
          </h3>
          {actions.lenses.length > 0 && (
            <>
              <p className="mt-2 text-xs text-mist-500">Pick a lens and retry:</p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {actions.lenses.map((lens) => (
                  <button
                    key={lens}
                    type="button"
                    disabled={!actions.canRefine}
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
          The material does not cover this. Add external material or allow external knowledge.
        </p>
      )}

      {node.status === 'unknown' && (
        <p className="mt-4 rounded-lg border border-ink-700 bg-ink-900/60 p-3 text-sm leading-5 text-mist-500">
          No reliable basis found; not forcing a split.
        </p>
      )}

      {(node.stopReason || isAtomic) && (
        <section className="mt-4 rounded-lg border border-ink-700 bg-ink-800/50 p-3">
          <h3 className="text-xs font-medium text-mist-500">Why it stops here</h3>
          <p className="mt-1 text-sm leading-5 text-mist-300">
            {node.stopReason || atomicStopDefaults[node.status]}
          </p>
        </section>
      )}

      {graph && actions.canFocus && !canExpand && expansionState(graph, node) === 'partial' && (
        <p className="mt-3 text-sm text-mist-500">
          This plan already has steps here. Ask another question from the node menu.
        </p>
      )}
      {actions.hint && (
        <p className="mt-3 text-sm text-mist-500">{actions.hint}</p>
      )}
      {canExpand && (
        <button
          type="button"
          onClick={onFetchExpand}
          className="btn mt-5 h-10 w-full border-accent-600 bg-accent-500/15 text-accent-400 hover:bg-accent-500/25 md:h-8"
        >
          Not clear — go one level down
        </button>
      )}

      {expanding && (
        <div className="mt-3 rounded-lg border border-info-400/40 bg-info-400/10 p-2.5 text-xs leading-5 text-info-400">
          Expanding…
        </div>
      )}

      {canExplain && !node.externalExplainError && (
        <button
          type="button"
          onClick={onExplainExternal}
          className="btn mt-5 h-10 w-full border-info-400/60 bg-info-400/10 text-info-400 hover:bg-info-400/20 md:h-8"
        >
          Still unclear — add an explanation
        </button>
      )}

      {node.externalExplainError && (
        <div className="mt-4 rounded-lg border border-danger-400/40 bg-danger-400/10 p-3">
          <p className="text-sm leading-5 text-danger-400">
            No external explanation this time: {node.externalExplainError}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={!canExplain}
              onClick={onExplainExternal}
              className="btn btn-sm btn-danger h-10 md:h-7"
            >
              Retry
            </button>
            <button
              type="button"
              onClick={onChangeTarget}
              className="btn btn-sm btn-secondary h-10 md:h-7"
            >
              Change goal
            </button>
          </div>
        </div>
      )}

      {expandError && (
        <div className="mt-3 rounded-lg border border-danger-400/40 bg-danger-400/10 p-3">
          <p className="text-sm leading-5 text-danger-400">Expansion failed: {expandError}</p>
          <button
            type="button"
            disabled={!actions.canRetry}
            onClick={onRetry}
            className="btn btn-sm btn-danger mt-2 h-10 md:h-7"
          >
            Retry
          </button>
        </div>
      )}

      {emptyExpand && (
        <p className="mt-3 text-sm text-mist-500">No prerequisites found this time.</p>
      )}

      {actions.loaded && !emptyExpand && (
        <p className="mt-3 rounded-lg border border-ink-700 bg-ink-900/60 p-2.5 text-xs leading-5 text-mist-500">
          This layer has already been expanded. You can still ask a question from the node menu.
        </p>
      )}

      <div className="mt-5">{masteryButtons}</div>
    </aside>
    </>
  )
}