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
import type { GraphData, GraphNode } from '../types/graph'
import {
  apiErrorMessage,
  expandNode,
  type TargetCandidate,
} from '../lib/api'
import { defaultPaperText } from '../lib/paperText'
import GraphNodeCard from './GraphNode'
import Inspector from './Inspector'
import DetailBar from './DetailBar'
import TargetPicker from './TargetPicker'

const nodeTypes = { graphNode: GraphNodeCard }

function buildGoalNode(candidate: TargetCandidate): GraphNode {
  return {
    id: 'goal',
    type: 'goal',
    title: candidate.title,
    oneLine: candidate.reason
      ? candidate.reason.slice(0, 80)
      : `目标：${candidate.title}`,
    whyNeeded: '这是整张图的落脚点',
    source: null,
    status: 'structured',
    confidence: candidate.confidence,
    mastery: 'unknown',
    childrenLoaded: false,
  }
}

export default function Canvas() {
  const [graph, setGraph] = useState<GraphData | null>(null)
  const [paperText, setPaperText] = useState(defaultPaperText)
  const [candidate, setCandidate] = useState<TargetCandidate | null>(null)
  const [expanding, setExpanding] = useState(false)
  const [expandError, setExpandError] = useState<string | null>(null)

  const [allNodes, setAllNodes] = useState<GraphNodeFlow[]>([])
  const [allEdges, setAllEdges] = useState<Edge[]>([])
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [detailLevel, setDetailLevel] = useState<DetailLevel>('standard')
  const [manuallyExpanded, setManuallyExpanded] = useState<Set<string>>(
    new Set(),
  )
  const [onlyMainline, setOnlyMainline] = useState(false)
  const [mastery, setMastery] = useState<Record<string, MasteryState>>({})
  const [history, setHistory] = useState<Array<Record<string, MasteryState>>>(
    [],
  )
  const rfInstance = useRef<ReactFlowInstance<GraphNodeFlow, Edge> | null>(null)

  const levels = useMemo(
    () => (graph ? computeLevels(graph) : new Map<string, number>()),
    [graph],
  )
  const neededIds = useMemo(
    () => (graph ? computeNeededIds(graph, mastery) : new Set<string>()),
    [graph, mastery],
  )
  const visibleIds = useMemo(() => {
    if (!graph) return new Set<string>()
    const base = getVisibleIds(
      graph,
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
  }, [graph, levels, detailLevel, manuallyExpanded, onlyMainline, neededIds, mastery])

  useEffect(() => {
    if (!graph) return
    let cancelled = false
    layoutGraph(graph).then((result) => {
      if (cancelled) return
      setAllNodes(result.nodes)
      setAllEdges(result.edges)
      requestAnimationFrame(() => rfInstance.current?.fitView())
    })
    return () => {
      cancelled = true
    }
  }, [graph])

  useEffect(() => {
    if (selectedNodeId && !visibleIds.has(selectedNodeId)) {
      setSelectedNodeId(null)
    }
  }, [visibleIds, selectedNodeId])

  const runExpand = async (
    baseGraph: GraphData,
    target: TargetCandidate,
    text: string,
  ) => {
    setExpanding(true)
    setExpandError(null)
    try {
      const goal = baseGraph.nodes[0]
      const res = await expandNode({
        target: baseGraph.target,
        node: {
          id: goal.id,
          title: goal.title,
          oneLine: goal.oneLine,
          whyNeeded: goal.whyNeeded,
          type: goal.type,
          status: goal.status,
        },
        lens: target.lens,
        maxChildren: 3,
        paperText: text,
      })
      if (res.status === 'structured') {
        const children: GraphNode[] = res.children.map((child) => ({
          id: child.id,
          type: child.type,
          title: child.title,
          oneLine: child.oneLine,
          whyNeeded: child.whyNeeded,
          source: {
            docId: 'paper',
            section: child.source.section || undefined,
            quote: child.source.quote,
            verified: child.source.verified,
            support: child.source.support,
          },
          status: 'structured',
          confidence: child.confidence,
          mastery: 'unknown',
          childrenLoaded: false,
        }))
        setGraph((prev) =>
          prev
            ? {
                ...prev,
                nodes: [
                  ...prev.nodes.map((n) =>
                    n.id === 'goal' ? { ...n, childrenLoaded: true } : n,
                  ),
                  ...children,
                ],
                edges: [...prev.edges, ...res.edges],
              }
            : prev,
        )
        setMastery((prev) => ({
          ...Object.fromEntries(children.map((n) => [n.id, 'unknown' as const])),
          ...prev,
        }))
      } else {
        setGraph((prev) =>
          prev
            ? {
                ...prev,
                nodes: prev.nodes.map((n) =>
                  n.id === 'goal'
                    ? { ...n, status: res.status, childrenLoaded: true }
                    : n,
                ),
              }
            : prev,
        )
      }
    } catch (err) {
      setExpandError(apiErrorMessage(err))
    } finally {
      setExpanding(false)
    }
  }

  const handleTargetConfirm = (target: TargetCandidate, text: string) => {
    const goal = buildGoalNode(target)
    const nextGraph: GraphData = {
      nodes: [goal],
      edges: [],
      target: target.title,
      lens: target.lens,
    }
    setGraph(nextGraph)
    setPaperText(text)
    setCandidate(target)
    setMastery({ goal: 'unknown' })
    setHistory([])
    setSelectedNodeId(null)
    setManuallyExpanded(new Set())
    setDetailLevel('standard')
    setOnlyMainline(false)
    void runExpand(nextGraph, target, text)
  }

  const handleLoadSample = () => {
    setGraph(sampleGraph)
    setPaperText(defaultPaperText)
    setCandidate(null)
    setExpandError(null)
    setMastery(
      Object.fromEntries(sampleGraph.nodes.map((n) => [n.id, n.mastery])),
    )
    setHistory([])
    setSelectedNodeId(null)
    setManuallyExpanded(new Set())
    setDetailLevel('standard')
    setOnlyMainline(false)
  }

  const handleRetryExpand = () => {
    if (!graph || !candidate || expanding) return
    void runExpand(graph, candidate, paperText)
  }

  if (!graph) {
    return (
      <TargetPicker
        onConfirm={handleTargetConfirm}
        onLoadSample={handleLoadSample}
      />
    )
  }

  const selectedNode =
    graph.nodes.find((n) => n.id === selectedNodeId) ?? null
  const displayNodes: GraphNodeFlow[] = allNodes
    .filter((n) => visibleIds.has(n.id))
    .map((n) => ({
      ...n,
      selected: n.id === selectedNodeId,
      data: {
        ...n.data,
        hiddenPrereqCount: getHiddenPrereqCount(graph, n.id, visibleIds),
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
      Object.fromEntries(graph.nodes.map((n) => [n.id, 'unknown'])),
    )
  }

  const knownCount = Object.values(mastery).filter((m) => m === 'known').length
  const skipCount = Object.values(mastery).filter((m) => m === 'skip').length

  return (
    <div className="flex h-full flex-col gap-3">
      {expanding && (
        <div className="rounded-lg border border-slate-700 bg-slate-900/60 px-4 py-2 text-sm text-slate-300">
          正在从目标倒推先修知识…
        </div>
      )}
      {expandError && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-red-900 bg-red-950/40 px-4 py-2 text-sm text-red-300">
          <span>生成先修图失败：{expandError}</span>
          <button
            type="button"
            onClick={handleRetryExpand}
            disabled={expanding}
            className="shrink-0 rounded border border-red-800 px-3 py-1 text-xs text-red-200 hover:bg-red-900/40 disabled:cursor-not-allowed disabled:opacity-50"
          >
            重试
          </button>
        </div>
      )}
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