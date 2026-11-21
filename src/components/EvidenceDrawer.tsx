import { useEffect } from 'react'
import type { GraphNode, NodeType, SourceSpan } from '../types/graph'
import ExternalRefs from './ExternalRefs'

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

interface SupportInfo {
  label: string
  cls: string
  defaultReason: string
}

export function supportInfo(support: SourceSpan['support']): SupportInfo {
  switch (support) {
    case 'yes':
      return {
        label: 'Supported',
        cls: 'badge-success',
        defaultReason: 'The semantic check found that the quote directly supports this claim.',
      }
    case 'partial':
      return {
        label: 'Partially supported',
        cls: 'badge-warning',
        defaultReason: 'The quote supports only part of the claim; confidence was lowered.',
      }
    case 'unchecked':
      return {
        label: 'Semantic check incomplete',
        cls: 'badge-neutral',
        defaultReason: 'The quote passed the verbatim substring check, but the semantic check did not finish. Judge it yourself.',
      }
    default:
      return {
        label: 'Unverified (example or manual data)',
        cls: 'badge-neutral',
        defaultReason: 'Example or manually entered data that did not go through verification.',
      }
  }
}

interface EvidenceContentProps {
  node: GraphNode
  onClose: () => void
}

function EvidenceContent({ node, onClose }: EvidenceContentProps) {
  const source = node.source
  const info = source ? supportInfo(source.support) : null

  return (
    <>
      <div className="flex items-start justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="badge badge-neutral">{typeLabels[node.type]}</span>
          {node.external && (
            <span className="badge badge-neutral">External</span>
          )}
          <span className="font-mono text-[9px] uppercase tracking-[0.16em] text-mist-500">
            Evidence
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close evidence"
          className="btn btn-ghost h-7 w-7 shrink-0 px-0 text-lg leading-none hover:text-mist-100"
        >
          ×
        </button>
      </div>

      <h2 className="mt-3 break-words text-base font-semibold leading-6 text-mist-100">
        {node.title}
      </h2>

      <section className="mt-4">
        <h3 className="font-mono text-[10px] uppercase tracking-[0.14em] text-mist-500">
          Claim
        </h3>
        <p className="mt-1 break-words text-sm leading-5 text-mist-300">
          {node.oneLine}
        </p>
      </section>

      {node.external && (
        <>
          <section className="mt-4">
            <h3 className="font-mono text-[10px] uppercase tracking-[0.14em] text-info-400">
              External knowledge (not in source)
            </h3>
            <p className="mt-1 break-words text-sm leading-5 text-mist-300">
              {node.sourceNote}
            </p>
            {node.illustrative && (
              <p className="mt-2 border border-warning-400/40 bg-warning-400/10 px-2 py-1 text-xs leading-5 text-warning-400">
                Illustrative example or numbers, not source data. For intuition
                only.
              </p>
            )}
          </section>

          <section className="mt-4">
            <h3 className="font-mono text-[10px] uppercase tracking-[0.14em] text-mist-500">
              References
            </h3>
            <p className="mt-1 text-xs leading-5 text-mist-500">
              Model background knowledge; not verified against the source.
              Check it yourself.
            </p>
            <div className="mt-2">
              <ExternalRefs sources={node.externalSources ?? []} />
            </div>
            {(node.externalSources?.length ?? 0) === 0 && (
              <p className="mt-1 text-xs leading-5 text-mist-500">
                No verifiable reference links were returned.
              </p>
            )}
          </section>
        </>
      )}

      {source && (
        <>
          <section className="mt-4">
            <h3 className="font-mono text-[10px] uppercase tracking-[0.14em] text-mist-500">
              Source quote · {source.section ?? source.docId}
            </h3>
            <blockquote className="mt-1 select-text whitespace-pre-wrap break-words border-l-2 border-ink-600 bg-ink-800/50 py-2 pl-3 pr-2 font-mono text-xs leading-5 text-mist-100">
              {source.quote}
            </blockquote>
          </section>

          <section className="mt-4">
            <h3 className="font-mono text-[10px] uppercase tracking-[0.14em] text-mist-500">
              Verification
            </h3>
            <span className={`badge mt-1 ${info?.cls}`}>{info?.label}</span>
          </section>

          <section className="mt-4">
            <h3 className="font-mono text-[10px] uppercase tracking-[0.14em] text-mist-500">
              Reason
            </h3>
            <p className="mt-1 break-words text-sm leading-5 text-mist-300">
              {source.supportReason || info?.defaultReason}
            </p>
          </section>
        </>
      )}

      <section className="mt-4 flex items-center gap-3 text-xs text-mist-500">
        <span>Confidence {(node.confidence * 100).toFixed(0)}%</span>
        <span
          className={source?.verified ? 'text-success-400' : 'text-mist-500'}
        >
          {node.external ? 'Unverified' : source?.verified ? 'Verified' : 'Unverified'}
        </span>
      </section>
    </>
  )
}

interface EvidenceDrawerProps {
  node: GraphNode | null
  onClose: () => void
}

/** Mobile bottom sheet. Desktop uses the node-anchored popover. */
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

  return (
    <div
      className="fixed inset-0 z-[60] md:hidden"
      onClick={onClose}
      role="presentation"
    >
      <div className="absolute inset-0 bg-ink-950/70" />
      <aside
        className="panel absolute inset-x-0 bottom-0 max-h-[82vh] overflow-y-auto border-t border-ink-700 bg-ink-900 p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] shadow-2xl fade-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="mx-auto mb-3 h-1 w-10 bg-ink-600"
          aria-hidden="true"
        />
        <EvidenceContent node={node} onClose={onClose} />
      </aside>
    </div>
  )
}

interface EvidencePopoverProps {
  node: GraphNode | null
  left: number
  top: number
  onClose: () => void
}

/** Desktop: floats beside the node, above the inspector. */
export function EvidencePopover({
  node,
  left,
  top,
  onClose,
}: EvidencePopoverProps) {
  if (!node || (!node.source && !node.external)) return null

  return (
    <div
      className="evidence-pop panel absolute z-50 hidden w-[360px] overflow-y-auto p-4 shadow-2xl md:block"
      style={{ left, top, maxHeight: 'min(72vh, 500px)' }}
      onClick={(e) => e.stopPropagation()}
      role="dialog"
      aria-label={`Evidence for ${node.title}`}
    >
      <EvidenceContent node={node} onClose={onClose} />
    </div>
  )
}
