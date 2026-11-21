import {
  BaseEdge,
  getSmoothStepPath,
  type EdgeProps,
} from '@xyflow/react'
import type { RoutePoint } from '../graph/layout'

export default function RoutedEdge({
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
  style,
  markerEnd,
}: EdgeProps) {
  const routePoints = (data as { routePoints?: RoutePoint[] } | undefined)
    ?.routePoints
  const flow = (data as { flow?: 'active' | 'slow' } | undefined)?.flow
  const flowDepth =
    (data as { flowDepth?: number } | undefined)?.flowDepth ?? 0
  const path =
    routePoints && routePoints.length > 1
      ? routePoints
          .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x},${p.y}`)
          .join(' ')
      : getSmoothStepPath({
          sourceX,
          sourceY,
          sourcePosition,
          targetX,
          targetY,
          targetPosition,
        })[0]
  return (
    <>
      <BaseEdge path={path} style={style} markerEnd={markerEnd} />
      {flow && (
        <path
          d={path}
          fill="none"
          stroke="#d6b4ff"
          strokeWidth={1.6}
          strokeDasharray="4 10"
          strokeLinecap="round"
          className={flow === 'active' ? 'edge-flow-active' : 'edge-flow-slow'}
          style={{
            pointerEvents: 'none',
            animationDelay: `-${flowDepth * 0.4}s`,
          }}
        />
      )}
    </>
  )
}