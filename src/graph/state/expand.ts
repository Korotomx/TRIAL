import {
  MAX_CAPTION_CHARS, MAX_CHILDREN, MAX_FIGURES, MAX_FOCUS_CHARS, PREFERRED_CHILDREN,
  type ExpandInput, type ExpandMode, type Lens,
} from '../../../functions/app/contract.ts'
import type { GraphData } from '../../types/graph.ts'

export interface ExpansionOptions {
  lens?: Lens
  focus?: string
  mode?: ExpandMode
  remaining?: number
}

export function buildRequest(
  graph: GraphData, id: string, paperText: string, allowExternal: boolean,
  { lens, focus, mode = 'children', remaining = MAX_CHILDREN }: ExpansionOptions = {},
): ExpandInput {
  const node = graph.nodes.find(n => n.id === id)
  if (!node) throw new Error('node_not_found')
  return {
    target: graph.target,
    node: {
      id, title: node.title, oneLine: node.oneLine, whyNeeded: node.whyNeeded,
      type: node.type, status: node.status,
    },
    lens: lens ?? graph.lens,
    mode,
    maxChildren: Math.min(remaining, mode === 'plan' ? MAX_CHILDREN : PREFERRED_CHILDREN),
    paperText,
    allowExternal,
    externalUsed: graph.nodes.filter(n => n.external).length,
    externalDepth: node.externalDepth ?? 0,
    figureCaptions: (graph.figures ?? []).slice(0, MAX_FIGURES)
      .map(f => ({ id: f.id, caption: f.caption.slice(0, MAX_CAPTION_CHARS) })),
    focus: focus?.trim().slice(0, MAX_FOCUS_CHARS) || undefined,
  }
}
