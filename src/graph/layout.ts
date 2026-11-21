import ELK from 'elkjs/lib/elk.bundled.js'
import type { Edge, MarkerType, Node } from '@xyflow/react'
import type { CSSProperties } from 'react'
import type { FigureRef, GraphData, GraphEdge, GraphNode } from '../types/graph'
import type { MasteryState } from './visibility'

export interface RoutePoint {
  x: number
  y: number
}

interface RoutedElkEdge {
  id: string
  sections?: {
    startPoint: RoutePoint
    bendPoints?: RoutePoint[]
    endPoint: RoutePoint
  }[]
}

export type GraphNodeFlow = Node<
  {
    node: GraphNode
    masteryState?: MasteryState
    derived?: boolean
    directKnown?: boolean
    chainHighlight?: boolean
    canFetchExpand?: boolean
    expanding?: boolean
    onFetchExpand?: () => void
    onOpenEvidence?: () => void
    canExplainExternal?: boolean
    onExplainExternal?: () => void
    figures?: FigureRef[]
    showMicroOverlay?: boolean
    justExpanded?: boolean
  },
  'graphNode'
>

export const NODE_WIDTH = 220
export const NODE_HEIGHT = 96

const elk = new ELK()

function edgeStyle(e: GraphEdge): CSSProperties {
  const style: CSSProperties = {}
  let dash: string | undefined
  if (!e.required) dash = '6 4'
  if (e.type === 'thematic') dash = '2 4'
  if (e.type === 'contradicts') {
    style.stroke = '#ef4444'
    dash = '6 4'
  } else if (e.confidence < 0.5) {
    style.stroke = '#6b7280'
    dash = '6 4'
  }
  if (dash) style.strokeDasharray = dash
  if (e.confidence < 0.3) style.opacity = 0.35
  return style
}

export async function layoutGraph(
  graph: GraphData,
): Promise<{ nodes: GraphNodeFlow[]; edges: Edge[] }> {
  const result = await elk.layout({
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'UP',
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.layered.spacing.nodeNodeBetweenLayers': '110',
      'elk.spacing.nodeNode': '60',
      'elk.spacing.edgeNode': '30',
      'elk.spacing.edgeEdge': '20',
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

  const edges: Edge[] = graph.edges.map((e) => {
    const style = edgeStyle(e)
    const laidOut = (result.edges as unknown as RoutedElkEdge[] | undefined)?.find(
      (x) => x.id === e.id,
    )
    const routePoints: RoutePoint[] = []
    for (const section of laidOut?.sections ?? []) {
      const points = [
        section.startPoint,
        ...(section.bendPoints ?? []),
        section.endPoint,
      ]
      for (const p of points) {
        const last = routePoints.at(-1)
        if (!last || last.x !== p.x || last.y !== p.y) {
          routePoints.push({ x: p.x, y: p.y })
        }
      }
    }
    return {
      id: e.id,
      source: e.from,
      target: e.to,
      type: 'routedEdge',
      style,
      data: routePoints.length > 1 ? { routePoints } : undefined,
      markerEnd: {
        type: 'arrowclosed' as MarkerType,
        ...(style.stroke ? { color: style.stroke } : {}),
      },
    }
  })

  return { nodes, edges }
}