import { useEffect, useState } from 'react'
import type { GraphData, GraphEdge, GraphNode } from '../types/graph'
import type { MasteryState } from '../graph/visibility'
import {
  canToggleStep,
  getFinalChain,
  getSteps,
  isParentEligible,
  type DerivationState,
  type EdgeCheckState,
} from '../graph/derivation'

interface DerivationPanelProps {
  graph: GraphData
  mastery: Record<string, MasteryState>
  derived: DerivationState
  edgeChecks: EdgeCheckState
  contradictionAcks: Record<string, boolean>
  focusEdgeId: string | null
  onToggleCheck: (edgeId: string) => void
  onToggleContradiction: (edgeId: string) => void
  onRecover: (id: string) => void
  onChildUnknown: (nodeId: string) => void
  onFocusStep: (edgeId: string | null) => void
}

function sourceLabel(node: GraphNode | undefined): string {
  return node?.external ? 'External' : 'Source'
}

export default function DerivationPanel({
  graph,
  mastery,
  derived,
  edgeChecks,
  contradictionAcks,
  focusEdgeId,
  onToggleCheck,
  onToggleContradiction,
  onChildUnknown,
  onRecover,
  onFocusStep,
}: DerivationPanelProps) {
  const [activeId, setActiveId] = useState<string | null>(null)

  useEffect(() => {
    setActiveId(null)
    onFocusStep(null)
  }, [graph.target, onFocusStep])

  const byId = new Map(graph.nodes.map((n) => [n.id, n]))
  const goal = graph.nodes.find((n) => n.type === 'goal')
  const goalDerived = goal ? derived[goal.id] === true : false
  const derivedCount = graph.nodes.filter((n) => derived[n.id] === true).length
  const activeParent = activeId ? byId.get(activeId) : undefined
  useEffect(() => {
    if (!activeParent) setActiveId(null)
  }, [activeParent])

  const parents = graph.nodes.map(node => ({
    node, info: isParentEligible(graph, node.id, mastery, derived),
  }))
  const eligible = parents.filter(({ node, info }) => info.eligible && mastery[node.id] !== 'known')
  const pending = parents.filter(({ node, info }) =>
    info.reason === 'missing_prereqs' && mastery[node.id] !== 'known')
  const review = graph.nodes.filter(node => {
    const steps = getSteps(graph, node.id)
    return steps.contradictions.length || derived[node.id] ||
      ((mastery[node.id] === 'known' || mastery[node.id] === 'learning') &&
        (steps.requiredSteps.length || steps.supportSteps.length))
  })
  const unacked = graph.edges.filter(
    (e) => e.type === 'contradicts' && contradictionAcks[e.id] !== true,
  ).length

  const missingLabel = (nodes: GraphNode[]) =>
    nodes
      .map((n) => `${n.title}${mastery[n.id] === 'skip' ? ' (skipped)' : ''}`)
      .join(', ')

  const focusRow = (edge: GraphEdge) => {
    onFocusStep(edge.id)
  }

  const renderSteps = (edges: GraphEdge[]) => (
    <ul className="mt-1.5 space-y-1.5">
      {edges.map((edge) => {
        const child = byId.get(edge.from)
        const known = mastery[edge.from] === 'known'
        const skipped = mastery[edge.from] === 'skip'
        const checked = edgeChecks[edge.id] === true
        return (
          <li
            key={edge.id}
            onClick={() => focusRow(edge)}
            className={`cursor-pointer rounded-lg border p-2 text-left transition-colors ${
              focusEdgeId === edge.id
                ? 'border-accent-500 bg-accent-500/10'
                : 'border-ink-700 bg-ink-900/40 hover:border-ink-600'
            }`}
          >
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                checked={checked}
                disabled={!canToggleStep(edge, mastery, edgeChecks)}
                onChange={() => onToggleCheck(edge.id)}
                className="mt-0.5 h-4 w-4 shrink-0 accent-accent-500"
                aria-label={`Confirm prerequisite ${child?.title ?? edge.from}`}
              />
              <span className="min-w-0 flex-1">
                <span className="block break-words text-xs font-medium leading-4 text-mist-100">
                  {child?.title ?? edge.from}
                </span>
                <span className="mt-0.5 block break-words text-[11px] leading-4 text-mist-500">
                  {edge.warrant}
                </span>
              </span>
            </label>
            <div className="mt-1 flex flex-wrap items-center gap-2 pl-6 text-[10px] text-mist-500">
              <span>{sourceLabel(child)}</span>
              {!known && (
                <span className="text-warning-400">
                  {skipped ? 'Skipped — unskip first' : 'Mark it understood first'}
                </span>
              )}
              <button
                type="button"
                disabled={!known && !skipped}
                onClick={(e) => {
                  e.stopPropagation()
                  if (skipped) onRecover(edge.from)
                  else onChildUnknown(edge.from)
                }}
                className="btn h-7 rounded-full border-ink-600 px-2 text-[10px] leading-4 text-mist-300 hover:text-mist-100 disabled:opacity-40"
              >
                {skipped ? 'Recover' : 'Not clear'}
              </button>
            </div>
          </li>
        )
      })}
    </ul>
  )

  const chain = goalDerived ? getFinalChain(graph, derived) : null

  if (activeParent) {
    const steps = getSteps(graph, activeParent.id)
    const allSteps = [...steps.requiredSteps, ...steps.supportSteps]
    const checkedCount = allSteps.filter((e) => edgeChecks[e.id] === true).length
    const parentDerived = derived[activeParent.id] === true
    const eligibility = isParentEligible(
      graph,
      activeParent.id,
      mastery,
      derived,
    )
    return (
      <div className="flex flex-col">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              setActiveId(null)
              onFocusStep(null)
            }}
            className="btn btn-ghost h-8 px-1.5 text-xs text-mist-300 hover:text-mist-100"
          >
            ← Back to list
          </button>
          <span className="text-[11px] text-mist-500">
            {checkedCount}/{allSteps.length} checked
          </span>
        </div>
        <h3 className="mt-2 break-words text-sm font-semibold leading-5 text-mist-100">
          {activeParent.title}
        </h3>
        <p className="mt-1 text-[11px] leading-4 text-mist-500">
Child → parent. Required and supports are all checked before the parent is derived.
        </p>
        {mastery[activeParent.id] === 'learning' && (
          <button type="button" className="btn btn-secondary" onClick={() => onRecover(activeParent.id)}>
            Stop learning and recheck proof
          </button>
        )}
        {mastery[activeParent.id] === 'skip' && (
          <button type="button" className="btn btn-secondary" onClick={() => onRecover(activeParent.id)}>
            Recover skipped node
          </button>
        )}
        {parentDerived ? (
          <p className="mt-2 rounded-lg border border-success-400/40 bg-success-400/10 p-2.5 text-sm text-success-400">
Derived
          </p>
        ) : (
          !eligibility.eligible &&
          eligibility.reason === 'missing_prereqs' && (
            <p className="mt-2 rounded-lg border border-warning-400/40 bg-warning-400/10 p-2.5 text-xs leading-5 text-warning-400">
Missing: {missingLabel(eligibility.missing)}
            </p>
          )
        )}

        <section className="mt-3">
          <h4 className="text-[11px] font-medium text-accent-400">
Required prerequisites · {steps.requiredSteps.length}
          </h4>
          {steps.requiredSteps.length === 0 ? (
            <p className="mt-1 text-xs text-mist-500">—</p>
          ) : (
            renderSteps(steps.requiredSteps)
          )}
        </section>

        <section className="mt-3">
          <h4 className="text-[11px] font-medium text-info-400">
Supporting evidence · {steps.supportSteps.length}
          </h4>
          {steps.supportSteps.length === 0 ? (
            <p className="mt-1 text-xs text-mist-500">—</p>
          ) : (
            renderSteps(steps.supportSteps)
          )}
        </section>

        <section className="mt-3 rounded-lg border border-danger-400/30 bg-danger-400/5 p-2">
          <h4 className="text-[11px] font-medium text-danger-400">
Contradictions · {steps.contradictions.length}
          </h4>
          {steps.contradictions.length === 0 ? (
            <p className="mt-1 text-xs text-mist-500">—</p>
          ) : (
            <ul className="mt-1.5 space-y-1.5">
              {steps.contradictions.map((edge) => {
                const child = byId.get(edge.from)
                const acked = contradictionAcks[edge.id] === true
                return (
                  <li
                    key={edge.id}
                    onClick={() => focusRow(edge)}
                    className={`cursor-pointer rounded-lg border p-2 ${
                      focusEdgeId === edge.id
                        ? 'border-danger-400 bg-danger-400/10'
                        : 'border-ink-700 bg-ink-900/40'
                    }`}
                  >
                    <label className="flex items-start gap-2">
                      <input
                        type="checkbox"
                        checked={acked}
                        onChange={() => onToggleContradiction(edge.id)}
                        className="mt-0.5 h-4 w-4 shrink-0 accent-danger-400"
                        aria-label={`Acknowledge contradiction ${child?.title ?? edge.from}`}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block break-words text-xs font-medium leading-4 text-danger-400">
                          {child?.title ?? edge.from}
                        </span>
                        <span className="mt-0.5 block break-words text-[11px] leading-4 text-mist-500">
                          {edge.warrant}
                        </span>
                      </span>
                    </label>
                    <p className="mt-1 pl-6 text-[10px] text-mist-500">
Contradiction acknowledged: {acked ? 'yes' : 'no'} · does not block derivation
                    </p>
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      </div>
    )
  }

  return (
    <div className="flex flex-col">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-mist-100">Derivation</h2>
          <p className="mt-1 text-[11px] leading-4 text-mist-500">
            {derivedCount} nodes derived · goal {goalDerived ? 'reached' : 'not reached'}
          </p>
        </div>
        <span
          className={`badge shrink-0 rounded-full px-2 text-[10px] leading-5 ${
            goalDerived ? 'badge-success' : 'badge-neutral'
          }`}
        >
          {goalDerived ? 'Goal reached' : 'In progress'}
        </span>
      </div>

      {goalDerived && (
        <div className="mt-3 rounded-lg border border-success-400/40 bg-success-400/10 p-2.5">
          <p className="text-sm font-medium text-success-400">Goal reached</p>
          <p className="mt-1 text-xs leading-5 text-mist-300">
            The full derivation chain is complete.
          </p>
          {unacked > 0 && (
            <p className="mt-1 text-[11px] text-warning-400">
              {unacked} contradiction{unacked === 1 ? '' : 's'} not acknowledged (does not block)
            </p>
          )}
        </div>
      )}

      {!goalDerived && eligible.length === 0 && (
        <p className="mt-4 rounded-lg border border-dashed border-ink-600 bg-ink-900/50 p-3 text-xs leading-5 text-mist-500">
Mark the bottom nodes as understood, then derive upward.
        </p>
      )}

      {eligible.length > 0 && (
        <section className="mt-4">
          <h3 className="text-[11px] font-medium text-mist-500">Ready to derive</h3>
          <div className="mt-1.5 space-y-1.5">
            {eligible.map(({ node }) => {
              const steps = getSteps(graph, node.id)
              const total = steps.requiredSteps.length + steps.supportSteps.length
              const done = [...steps.requiredSteps, ...steps.supportSteps].filter(
                (e) => edgeChecks[e.id] === true,
              ).length
              return (
                <button
                  key={node.id}
                  type="button"
                  onClick={() => setActiveId(node.id)}
                  className="w-full rounded-lg border border-ink-700 bg-ink-800/50 p-2 text-left transition-colors hover:border-accent-600"
                >
                  <span className="flex items-start justify-between gap-2">
                    <span className="min-w-0 break-words text-sm text-mist-100">
                      {node.title}
                    </span>
                    <span className="shrink-0 text-[10px] text-success-400">
                      Ready
                    </span>
                  </span>
                  <span className="mt-1 block text-[10px] text-mist-500">
                    {done}/{total} checked · {total} step{total === 1 ? '' : 's'}
                  </span>
                </button>
              )
            })}
          </div>
        </section>
      )}

      {review.length > 0 && (
        <section className="mt-4">
          <h3 className="text-[11px] font-medium text-mist-500">Review steps and contradictions</h3>
          {review.map(node => (
            <button type="button" key={node.id} onClick={() => setActiveId(node.id)}
              className="mt-1 w-full rounded-lg border border-ink-700 p-2 text-left text-xs text-mist-100">
              {node.title} · {derived[node.id] ? 'Derived' : mastery[node.id]}
            </button>
          ))}
        </section>
      )}

      {pending.length > 0 && (
        <section className="mt-4">
          <h3 className="text-[11px] font-medium text-mist-500">Still missing</h3>
          <ul className="mt-1.5 space-y-1">
            {pending.map(({ node, info }) => (
              <li
                key={node.id}
                className="rounded-lg border border-ink-800 bg-ink-900/40 p-2"
              >
                <button type="button" onClick={() => setActiveId(node.id)}
                  className="break-words text-left text-xs text-mist-300 underline">{node.title}</button>
                <p className="mt-0.5 break-words text-[10px] leading-4 text-mist-500">
Missing: {missingLabel(info.missing)}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}

      {chain && (
        <section className="mt-4">
          <h3 className="text-[11px] font-medium text-mist-500">
Full derivation chain (in order)
          </h3>
          <p className="mt-1 break-words text-[10px] leading-4 text-mist-500">
            {chain.nodes.map((n) => n.title).join(' → ')}
          </p>

          {chain.edges.filter((e) => e.type === 'requires').length > 0 && (
            <div className="mt-2">
              <h4 className="text-[10px] font-medium text-accent-400">Required</h4>
              <ul className="mt-1 space-y-1">
                {chain.edges
                  .filter((e) => e.type === 'requires')
                  .map((edge) => (
                    <li
                      key={edge.id}
                      onClick={() => focusRow(edge)}
                      className={`cursor-pointer rounded border p-1.5 ${
                        focusEdgeId === edge.id
                          ? 'border-accent-500 bg-accent-500/10'
                          : 'border-ink-800'
                      }`}
                    >
                      <p className="break-words text-[11px] leading-4 text-mist-300">
                        <span className="text-success-400">✓</span>{' '}
                        {byId.get(edge.from)?.title ?? edge.from} →{' '}
                        {byId.get(edge.to)?.title ?? edge.to}
                      </p>
                      <p className="text-[10px] leading-4 text-mist-500">
                        {sourceLabel(byId.get(edge.from))}
                      </p>
                    </li>
                  ))}
              </ul>
            </div>
          )}

          {chain.edges.filter((e) => e.type === 'supports').length > 0 && (
            <div className="mt-2">
              <h4 className="text-[10px] font-medium text-info-400">Support</h4>
              <ul className="mt-1 space-y-1">
                {chain.edges
                  .filter((e) => e.type === 'supports')
                  .map((edge) => (
                    <li
                      key={edge.id}
                      onClick={() => focusRow(edge)}
                      className={`cursor-pointer rounded border p-1.5 ${
                        focusEdgeId === edge.id
                          ? 'border-info-400 bg-info-400/10'
                          : 'border-ink-800'
                      }`}
                    >
                      <p className="break-words text-[11px] leading-4 text-mist-300">
                        <span className="text-success-400">✓</span>{' '}
                        {byId.get(edge.from)?.title ?? edge.from} →{' '}
                        {byId.get(edge.to)?.title ?? edge.to}
                      </p>
                      <p className="text-[10px] leading-4 text-mist-500">
                        {sourceLabel(byId.get(edge.from))}
                      </p>
                    </li>
                  ))}
              </ul>
            </div>
          )}

          {chain.contradictions.length > 0 && (
            <div className="mt-2">
              <h4 className="text-[10px] font-medium text-danger-400">Contradiction</h4>
              <ul className="mt-1 space-y-1">
                {chain.contradictions.map((edge) => {
                  const child = byId.get(edge.from)
                  const acked = contradictionAcks[edge.id] === true
                  return (
                    <li
                      key={edge.id}
                      onClick={() => focusRow(edge)}
                      className={`cursor-pointer rounded border p-1.5 ${
                        focusEdgeId === edge.id
                          ? 'border-danger-400 bg-danger-400/10'
                          : 'border-ink-800'
                      }`}
                    >
                      <label className="flex items-start gap-1.5">
                        <input
                          type="checkbox"
                          checked={acked}
                          onChange={() => onToggleContradiction(edge.id)}
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-danger-400"
                          aria-label={`Acknowledge contradiction ${child?.title ?? edge.from}`}
                        />
                        <span className="break-words text-[11px] leading-4 text-mist-300">
                          {child?.title ?? edge.from} →{' '}
                          {byId.get(edge.to)?.title ?? edge.to}
                          <span className="block text-[10px] text-mist-500">
                            Acknowledged: {acked ? 'yes' : 'no'}
                          </span>
                        </span>
                      </label>
                    </li>
                  )
                })}
              </ul>
            </div>
          )}
        </section>
      )}
    </div>
  )
}