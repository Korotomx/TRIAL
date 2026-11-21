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
  return <BaseEdge path={path} style={style} markerEnd={markerEnd} />
}