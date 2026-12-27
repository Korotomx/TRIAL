import { DEAD_END_STATUSES, LENSES, MAX_EXTERNAL_DEPTH, MAX_EXTERNAL_TOTAL } from '../../functions/app/contract.ts'
import type { Workspace } from './controller.ts'

export function availableActions(state: Workspace, id: string) {
  const { graph, operation, mastery, strict, mode } = state
  const node = graph?.nodes.find(n => n.id === id)
  const busy = operation.status !== 'idle' && operation.status !== 'failed'
  const expanding = busy && operation.intent.parent === id
  const live = mode === 'live'
  const eligible = !!node && live && !busy && !node.external && !node.frame
  const needsLens = node?.status === 'ill_structured'
  const incoming = graph?.edges.filter(e => e.to === id) ?? []
  const external = graph?.nodes.filter(n => n.external) ?? []
  const canExpand = eligible && node.status === 'structured' && !node.childrenLoaded && mastery[id] !== 'known'
  const canExplain = eligible && !strict && DEAD_END_STATUSES.has(node.status) &&
    external.length < MAX_EXTERNAL_TOTAL && (node.externalDepth ?? 0) < MAX_EXTERNAL_DEPTH &&
    !incoming.some(e => external.some(n => n.id === e.from))
  const hint = !live ? null
    : busy ? 'Expansion in progress…'
    : node?.external ? 'External node: no source-based expansion.'
    : needsLens ? 'Choose a lens in the inspector to retry.'
    : node?.childrenLoaded ? 'Already expanded — target a question below.'
    : node?.status !== 'structured' ? 'Leaf or dead-end — try targeting a question.'
    : incoming.length ? 'This plan already has steps here. You can add more.' : null
  return {
    live, busy, expanding, canExpand, canExplain, canFocus: eligible && !needsLens,
    canRefine: eligible && needsLens, lenses: node?.lenses?.length ? node.lenses : LENSES,
    canRetry: operation.status === 'failed' && operation.intent.parent === id,
    hint, loaded: node?.status === 'structured' && node.childrenLoaded && !node.external,
    hasEvidence: !!node?.source || !!node?.external,
  }
}

export type Actions = ReturnType<typeof availableActions>
