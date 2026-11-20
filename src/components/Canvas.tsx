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
  computeNeededIds,
  getHiddenPrereqCount,
  getVisibleIds,
  type DetailLevel,
  type MasteryState,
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
  const [mastery, setMastery] = useState<Record<string, MasteryState>>(() =>
    Object.fromEntries(sampleGraph.nodes.map((n) => [n.id, n.mastery])),
  )
  const [history, setHistory] = useState<Array<Record<string, MasteryState>>>(
    [],
  )
  const rfInstance = useRef<ReactFlowInstance<GraphNodeFlow, Edge> | null>(null)

  const levels = useMemo(() => computeLevels(sampleGraph), [])
  const neededIds = useMemo(
    () => computeNeededIds(sampleGraph, mastery),
    [mastery],
  )
  const visibleIds = useMemo(() => {
    const base = getVisibleIds(
      sampleGraph,
      levels,
      detailLevel,
      manuallyExpanded,
      onlyMainline,
    )
    return new Set(
      [...base].filter(
        (id) => neededIds.has(id) && mastery[id] !== 'skip',
      ),
    )
  }, [levels, detailLevel, manuallyExpanded, onlyMainline, neededIds, mastery])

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
        masteryState: mastery[n.id],
      },
    }))
  const displayEdges = allEdges.filter(
    (e) => visibleIds.has(e.source) && visibleIds.has(e.target),
  )

  const handleDetailLevelChange = (level: DetailLevel) => {
    setDetailLevel(level)
    setManuallyExpanded(new Set())
  }

  const pushHistory = () => setHistory((prev) => [...prev, mastery])

  const handleToggleKnown = (id: string) => {
    pushHistory()
    setMastery({
      ...mastery,
      [id]: mastery[id] === 'known' ? 'unknown' : 'known',
    })
  }

  const handleMarkSkip = (id: string) => {
    pushHistory()
    setMastery({ ...mastery, [id]: 'skip' })
  }

  const handleUndo = () => {
    if (history.length === 0) return
    setMastery(history[history.length - 1])
    setHistory(history.slice(0, -1))
  }

  const handleReset = () => {
    pushHistory()
    setMastery(
      Object.fromEntries(sampleGraph.nodes.map((n) => [n.id, 'unknown'])),
    )
  }

  const knownCount = Object.values(mastery).filter((m) => m === 'known').length
  const skipCount = Object.values(mastery).filter((m) => m === 'skip').length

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
        <Inspector
          node={selectedNode}
          onClose={() => setSelectedNodeId(null)}
          masteryState={selectedNode ? mastery[selectedNode.id] : 'unknown'}
          onToggleKnown={() => selectedNode && handleToggleKnown(selectedNode.id)}
          onMarkSkip={() => selectedNode && handleMarkSkip(selectedNode.id)}
        />
      </div>
      <DetailBar
        detailLevel={detailLevel}
        onDetailLevelChange={handleDetailLevelChange}
        onlyMainline={onlyMainline}
        onOnlyMainlineChange={setOnlyMainline}
        knownCount={knownCount}
        skipCount={skipCount}
        visibleCount={visibleIds.size}
        canUndo={history.length > 0}
        onUndo={handleUndo}
        onReset={handleReset}
      />
    </div>
  )
}