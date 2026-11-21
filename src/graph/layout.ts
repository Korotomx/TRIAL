import ELK from 'elkjs/lib/elk.bundled.js'
import { MarkerType, type Edge, type Node } from '@xyflow/react'
import type { GraphData, GraphNode } from '../types/graph'
import type { MasteryState } from './visibility'

export type GraphNodeFlow = Node<
  {
    node: GraphNode
    hiddenPrereqCount?: number
    onExpand?: () => void
    masteryState?: MasteryState
    canFetchExpand?: boolean
    expanding?: boolean
    onFetchExpand?: () => void
  },
  'graphNode'
>

export const NODE_WIDTH = 220
export const NODE_HEIGHT = 96

const elk = new ELK()

export async function layoutGraph(
  graph: GraphData,
): Promise<{ nodes: GraphNodeFlow[]; edges: Edge[] }> {
  const result = await elk.layout({
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'UP',
      'elk.layered.spacing.nodeNodeBetweenLayers': '90',
      'elk.spacing.nodeNode': '50',
    },
    children: graph.nodes.map((n) => ({
      id: n.id,
      width: NODE_WIDTH,
      height: NODE_HEIGHT,
    })),
    edges: graph.edges.map((e) => ({
      id: e.id,
      sources: [e.from],
      targets: [e.to],
    })),
  })

  const nodes: GraphNodeFlow[] = graph.nodes.map((n) => {
    const laidOut = result.children?.find((c) => c.id === n.id)
    return {
      id: n.id,
      type: 'graphNode',
      position: { x: laidOut?.x ?? 0, y: laidOut?.y ?? 0 },
      width: NODE_WIDTH,
      height: NODE_HEIGHT,
      data: { node: n },
    }
  })

  const edges: Edge[] = graph.edges.map((e) => ({
    id: e.id,
    source: e.from,
    target: e.to,
    type: 'smoothstep',
    markerEnd: { type: MarkerType.ArrowClosed },
  }))

  return { nodes, edges }
}