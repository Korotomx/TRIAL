import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Background,
  Controls,
  MiniMap,
  ReactFlow,
  type Edge,
  type ReactFlowInstance,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { layoutGraph, type GraphNodeFlow } from '../graph/layout'
import { sampleGraph } from '../graph/sample'
import {
  computeLevels,
  getHiddenPrereqCount,
  getVisibleIds,
  type DetailLevel,
} from '../graph/visibility'
import GraphNodeCard from './GraphNode'
import Inspector from './Inspector'
import DetailBar from './DetailBar'

const nodeTypes = { graphNode: GraphNodeCard }

export default function Canvas() {
  const [allNodes, setAllNodes] = useState<GraphNodeFlow[]>([])
  const [allEdges, setAllEdges] = useState<Edge[]>([])
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [detailLevel, setDetailLevel] = useState<DetailLevel>('standard')
  const [manuallyExpanded, setManuallyExpanded] = useState<Set<string>>(
    new Set(),
  )
  const [onlyMainline, setOnlyMainline] = useState(false)
  const rfInstance = useRef<ReactFlowInstance<GraphNodeFlow, Edge> | null>(null)

  const levels = useMemo(() => computeLevels(sampleGraph), [])
  const visibleIds = useMemo(
    () =>
      getVisibleIds(
        sampleGraph,
        levels,
        detailLevel,
        manuallyExpanded,
        onlyMainline,
      ),
    [levels, detailLevel, manuallyExpanded, onlyMainline],
  )

  useEffect(() => {
    let cancelled = false
    layoutGraph(sampleGraph).then((result) => {
      if (cancelled) return
      setAllNodes(result.nodes)
      setAllEdges(result.edges)
      requestAnimationFrame(() => rfInstance.current?.fitView())
    })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (selectedNodeId && !visibleIds.has(selectedNodeId)) {
      setSelectedNodeId(null)
    }
  }, [visibleIds, selectedNodeId])

  const selectedNode =
    sampleGraph.nodes.find((n) => n.id === selectedNodeId) ?? null
  const displayNodes: GraphNodeFlow[] = allNodes
    .filter((n) => visibleIds.has(n.id))
    .map((n) => ({
      ...n,
      selected: n.id === selectedNodeId,
      data: {
        ...n.data,
        hiddenPrereqCount: getHiddenPrereqCount(sampleGraph, n.id, visibleIds),
        onExpand: () =>
          setManuallyExpanded((prev) => new Set(prev).add(n.id)),
      },
    }))
  const displayEdges = allEdges.filter(
    (e) => visibleIds.has(e.source) && visibleIds.has(e.target),
  )

  const handleDetailLevelChange = (level: DetailLevel) => {
    setDetailLevel(level)
    setManuallyExpanded(new Set())
  }

  return (
    <div className="flex h-full flex-col gap-3">
      <div className="flex min-h-0 flex-1 gap-4">
        <div className="dark min-w-0 flex-1 overflow-hidden rounded-xl border border-slate-800 bg-slate-950">
          {allNodes.length === 0 ? (
            <div className="flex h-full items-center justify-center">
              <p className="text-sm text-slate-500">布局计算中…</p>
            </div>
          ) : (
            <ReactFlow
              nodes={displayNodes}
              edges={displayEdges}
              nodeTypes={nodeTypes}
              fitView
              onInit={(instance) => {
                rfInstance.current = instance
                requestAnimationFrame(() => instance.fitView())
              }}
              onNodeClick={(_, node) => setSelectedNodeId(node.data.node.id)}
              onPaneClick={() => setSelectedNodeId(null)}
              minZoom={0.2}
            >
              <Background />
              <Controls />
              <MiniMap pannable zoomable />
            </ReactFlow>
          )}
        </div>
        <Inspector node={selectedNode} onClose={() => setSelectedNodeId(null)} />
      </div>
      <DetailBar
        detailLevel={detailLevel}
        onDetailLevelChange={handleDetailLevelChange}
        onlyMainline={onlyMainline}
        onOnlyMainlineChange={setOnlyMainline}
        visibleCount={visibleIds.size}
      />
    </div>
  )
}