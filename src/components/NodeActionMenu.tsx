import { useEffect, type ReactNode } from 'react'
import { MAX_FOCUS_CHARS } from '../../functions/app/contract'
import type { Actions } from '../state/availableActions'
import type { GraphNode, NodeType } from '../types/graph'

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

interface NodeActionMenuProps {
  node: GraphNode
  x: number
  y: number
  actions: Actions
  masteryButtons: ReactNode
  focus: string
  setFocus: (value: string) => void
  onExpand: () => void
  onExplain: () => void
  onEvidence: () => void
  onTargetExpand: (focus: string) => void
  onClose: () => void
}

export default function NodeActionMenu({
  node,
  x,
  y,
  actions,
  masteryButtons,
  focus,
  setFocus,
  onExpand,
  onExplain,
  onEvidence,
  onTargetExpand,
  onClose,
}: NodeActionMenuProps) {
  const { canExpand, canExplain, canFocus, hasEvidence, expanding, live, hint: expandHint } = actions

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div
      className="absolute inset-0 z-[54]"
      onPointerDown={onClose}
      role="presentation"
    >
      <div
        className="panel absolute w-[320px] border-ink-600 bg-ink-900 p-0 shadow-2xl"
        style={{ left: x, top: y, maxHeight: `calc(100% - ${y + 8}px)`, overflowY: 'auto' }}
        onPointerDown={(e) => e.stopPropagation()}
        role="dialog"
        aria-label={`Actions for ${node.title}`}
      >
        <div className="flex items-start justify-between gap-2 border-b border-ink-700 px-3 py-2.5">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="badge badge-neutral">
                {typeLabels[node.type]}
              </span>
              <span className="font-mono text-[9px] uppercase tracking-[0.14em] text-mist-500">
                Actions
              </span>
            </div>
            <p
              className="mt-1 truncate text-xs font-medium text-mist-100"
              title={node.title}
            >
              {node.title}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close node actions"
            className="btn btn-ghost h-7 w-7 shrink-0 px-0 text-lg leading-none"
          >
            ×
          </button>
        </div>

        <div className="flex flex-col gap-2 p-3">
          <button
            type="button"
            disabled={!canExpand}
            onClick={onExpand}
            className="btn btn-primary h-9 w-full justify-between px-3"
          >
            <span>{expanding ? 'Expanding…' : 'Go one level down'}</span>
            <span aria-hidden="true">↓</span>
          </button>
          {expandHint && (
            <p className="font-mono text-[9px] leading-4 text-mist-600">
              // {expandHint}
            </p>
          )}
          <div className="flex gap-2">
            {canExplain && (
              <button
                type="button"
                onClick={onExplain}
                className="btn btn-secondary h-8 flex-1"
              >
                External explain
              </button>
            )}
            {hasEvidence && (
              <button
                type="button"
                onClick={onEvidence}
                className="btn btn-secondary h-8 flex-1"
              >
                View evidence
              </button>
            )}
          </div>

          {masteryButtons}
          <div className="mt-1 border-t border-ink-800 pt-3">
            <label
              className="field-label"
              htmlFor={`node-focus-${node.id}`}
            >
              Or target this node
            </label>
            <form
              onSubmit={(e) => {
                e.preventDefault()
                const value = focus.trim()
                if (canFocus && value) onTargetExpand(value)
              }}
              className="flex gap-2"
            >
              <input
                id={`node-focus-${node.id}`}
                value={focus}
                onChange={(e) => setFocus(e.target.value)}
                maxLength={MAX_FOCUS_CHARS}
                placeholder="What do you want to understand?"
                className="field h-9 min-w-0 flex-1 text-[12px]"
              />
              <button
                type="submit"
                disabled={!canFocus || !focus.trim()}
                className="btn btn-secondary h-9 shrink-0 px-2.5"
              >
                {expanding ? '…' : 'Go'}
              </button>
            </form>
            <p className="mt-1.5 font-mono text-[9px] leading-4 text-mist-600">
              {live
                ? '// children are generated around this question, still grounded in the source'
                : '// sample graph — live expansion is off'}
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}
