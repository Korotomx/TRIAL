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
import { stateFixtureGraph } from '../graph/stateFixtures'
import {
  computeLevels,
  computeNeededIds,
  getHiddenPrereqCount,
  getVisibleIds,
  type DetailLevel,
  type MasteryState,
} from '../graph/visibility'
import type { GraphData, GraphEdge, GraphNode, Lens } from '../types/graph'
import {
  apiErrorMessage,
  expandNode,
  type TargetCandidate,
} from '../lib/api'
import { defaultPaperText } from '../lib/paperText'
import {
  buildLearningPlanMarkdown,
  downloadMarkdown,
  planFilename,
} from '../lib/exportMarkdown'
import GraphNodeCard from './GraphNode'
import Inspector from './Inspector'
import EvidenceDrawer from './EvidenceDrawer'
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

function normalizeTitle(title: string): string {
  return title.trim().toLowerCase().replace(/\s+/g, ' ')
}

export default function Canvas() {
  const [graph, setGraph] = useState<GraphData | null>(null)
  const [graphMode, setGraphMode] = useState<'sample' | 'live'>('live')
  const [paperText, setPaperText] = useState(defaultPaperText)
  const [expandingId, setExpandingId] = useState<string | null>(null)
  const [expandError, setExpandError] = useState<
    { nodeId: string; message: string } | null
  >(null)
  const [emptyExpandIds, setEmptyExpandIds] = useState<Set<string>>(new Set())
  const [refineLens, setRefineLens] = useState<Record<string, Lens>>({})
  const [toast, setToast] = useState<{ key: number; message: string } | null>(
    null,
  )
  const inflightRef = useRef<string | null>(null)

  const [allNodes, setAllNodes] = useState<GraphNodeFlow[]>([])
  const [allEdges, setAllEdges] = useState<Edge[]>([])
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [evidenceNodeId, setEvidenceNodeId] = useState<string | null>(null)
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

  useEffect(() => {
    if (evidenceNodeId && !visibleIds.has(evidenceNodeId)) {
      setEvidenceNodeId(null)
    }
  }, [visibleIds, evidenceNodeId])

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(null), 3000)
    return () => clearTimeout(timer)
  }, [toast])

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('states') !== '1') return
    setGraphMode('sample')
    setGraph(stateFixtureGraph)
    setMastery(
      Object.fromEntries(stateFixtureGraph.nodes.map((n) => [n.id, n.mastery])),
    )
  }, [])

  const showToast = (message: string) =>
    setToast({ key: Date.now(), message })

  const handleExpandNode = async (
    id: string,
    lensOverride?: Lens,
    baseGraph?: GraphData,
  ) => {
    const g = baseGraph ?? graph
    if (!g || graphMode !== 'live') return
    if (inflightRef.current || expandingId) return
    const parent = g.nodes.find((n) => n.id === id)
    if (!parent) return
    const refining = lensOverride !== undefined && parent.status === 'ill_structured'
    if (!refining && (parent.childrenLoaded || parent.status !== 'structured')) return

    inflightRef.current = id
    setExpandingId(id)
    setExpandError(null)
    try {
      const res = await expandNode({
        target: g.target,
        node: {
          id: parent.id,
          title: parent.title,
          oneLine: parent.oneLine,
          whyNeeded: parent.whyNeeded,
          type: parent.type,
          status: parent.status,
        },
        lens: lensOverride ?? g.lens,
        maxChildren: 3,
        paperText,
      })

      if (res.children.length === 0) {
        setGraph((prev) =>
          prev
            ? {
                ...prev,
                nodes: prev.nodes.map((n) =>
                  n.id === id
                    ? {
                        ...n,
                        status: res.status,
                        childrenLoaded: true,
                        stopReason: res.stopReason,
                        lenses: res.lenses,
                        questions: res.questions,
                      }
                    : n,
                ),
              }
            : prev,
        )
        if (res.status === 'structured') {
          setEmptyExpandIds((prev) => new Set(prev).add(id))
        }
        showToast('这次没拆出前置')
        return
      }

      const existingByTitle = new Map(
        g.nodes.map((n) => [normalizeTitle(n.title), n.id]),
      )
      const idRemap = new Map<string, string>()
      const newNodes: GraphNode[] = []
      for (const child of res.children) {
        const key = normalizeTitle(child.title)
        const existingId = existingByTitle.get(key)
        if (existingId) {
          idRemap.set(child.id, existingId)
          continue
        }
        const newNode: GraphNode = {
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
            supportReason: child.source.supportReason,
          },
          status: 'structured',
          confidence: child.confidence,
          mastery: 'unknown',
          childrenLoaded: false,
        }
        newNodes.push(newNode)
        existingByTitle.set(key, newNode.id)
        idRemap.set(child.id, newNode.id)
      }

      const edgeKeys = new Set(
        g.edges.map((e) => `${e.from}|${e.to}|${e.type}`),
      )
      const edgeIds = new Set(g.edges.map((e) => e.id))
      const newEdges: GraphEdge[] = []
      for (const edge of res.edges) {
        const from = idRemap.get(edge.from) ?? edge.from
        const key = `${from}|${edge.to}|${edge.type}`
        if (edgeKeys.has(key)) continue
        edgeKeys.add(key)
        let edgeId = edge.id
        for (let suffix = 2; edgeIds.has(edgeId); suffix += 1) {
          edgeId = `${edge.id}-${suffix}`
        }
        edgeIds.add(edgeId)
        newEdges.push({ ...edge, id: edgeId, from })
      }

      setGraph({
        ...g,
        nodes: [
          ...g.nodes.map((n) =>
            n.id === id
              ? {
                  ...n,
                  status: res.status,
                  childrenLoaded: true,
                  stopReason: res.stopReason,
                  lenses: res.lenses,
                  questions: res.questions,
                }
              : n,
          ),
          ...newNodes,
        ],
        edges: [...g.edges, ...newEdges],
      })
      setMastery((prev) => ({
        ...Object.fromEntries(newNodes.map((n) => [n.id, 'unknown' as const])),
        ...prev,
      }))
      showToast(
        newNodes.length > 0
          ? `本次展开 +${newNodes.length} 前置`
          : '这次没拆出前置',
      )
    } catch (err) {
      setExpandError({ nodeId: id, message: apiErrorMessage(err) })
    } finally {
      inflightRef.current = null
      setExpandingId(null)
    }
  }

  const handleRefineLens = (id: string, lens: Lens) => {
    setRefineLens((prev) => ({ ...prev, [id]: lens }))
    if (graphMode !== 'live') {
      showToast('示例模式：正式流程会按该 lens 重新请求')
      return
    }
    void handleExpandNode(id, lens)
  }

  const handleRetryExpand = (id: string) => {
    const node = graph?.nodes.find((n) => n.id === id)
    const lens = node?.status === 'ill_structured' ? refineLens[id] : undefined
    void handleExpandNode(id, lens)
  }

  const handleTargetConfirm = (target: TargetCandidate, text: string) => {
    const goal = buildGoalNode(target)
    const nextGraph: GraphData = {
      nodes: [goal],
      edges: [],
      target: target.title,
      lens: target.lens,
    }
    setGraphMode('live')
    setGraph(nextGraph)
    setPaperText(text)
    setMastery({ goal: 'unknown' })
    setHistory([])
    setSelectedNodeId(null)
    setManuallyExpanded(new Set())
    setDetailLevel('standard')
    setOnlyMainline(false)
    setExpandError(null)
    setEmptyExpandIds(new Set())
    setRefineLens({})
    setToast(null)
    void handleExpandNode('goal', undefined, nextGraph)
  }

  const handleLoadSample = () => {
    setGraphMode('sample')
    setGraph(sampleGraph)
    setPaperText(defaultPaperText)
    setMastery(
      Object.fromEntries(sampleGraph.nodes.map((n) => [n.id, n.mastery])),
    )
    setHistory([])
    setSelectedNodeId(null)
    setManuallyExpanded(new Set())
    setDetailLevel('standard')
    setOnlyMainline(false)
    setExpandError(null)
    setEmptyExpandIds(new Set())
    setRefineLens({})
    setToast(null)
  }

  if (!graph) {
    return (
      <TargetPicker
        onConfirm={handleTargetConfirm}
        onLoadSample={handleLoadSample}
      />
    )
  }

  const canFetchExpandFor = (node: GraphNode) =>
    graphMode === 'live' &&
    node.status === 'structured' &&
    !node.childrenLoaded &&
    mastery[node.id] !== 'known'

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
        canFetchExpand: canFetchExpandFor(n.data.node),
        expanding: expandingId === n.id,
        onFetchExpand: () => void handleExpandNode(n.id),
        onOpenEvidence: () => setEvidenceNodeId(n.id),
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

  const handleExport = () => {
    if (!graph) return
    downloadMarkdown(
      planFilename(graph.target),
      buildLearningPlanMarkdown(graph, mastery),
    )
  }

  return (
    <div className="flex h-full flex-col gap-3">
      {expandingId && (
        <div className="rounded-lg border border-slate-700 bg-slate-900/60 px-4 py-2 text-sm text-slate-300">
          正在展开前置…
        </div>
      )}
      {expandError && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-red-900 bg-red-950/40 px-4 py-2 text-sm text-red-300">
          <span>展开失败：{expandError.message}</span>
          <button
            type="button"
            onClick={() => handleRetryExpand(expandError.nodeId)}
            disabled={expandingId !== null}
            className="shrink-0 rounded border border-red-800 px-3 py-1 text-xs text-red-200 hover:bg-red-900/40 disabled:cursor-not-allowed disabled:opacity-50"
          >
            重试
          </button>
        </div>
      )}
      <div className="flex min-h-0 flex-1 gap-4">
        <div className="dark relative min-w-0 flex-1 overflow-hidden rounded-xl border border-slate-800 bg-slate-950">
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
          {toast && (
            <div
              key={toast.key}
              className="fade-in pointer-events-none absolute bottom-3 left-3 z-20 rounded-lg border border-slate-700 bg-slate-900/90 px-3 py-1.5 text-xs text-slate-200"
            >
              {toast.message}
            </div>
          )}
          <EvidenceDrawer
            node={graph.nodes.find((n) => n.id === evidenceNodeId) ?? null}
            onClose={() => setEvidenceNodeId(null)}
          />
        </div>
        <Inspector
          node={selectedNode}
          graph={graph}
          onClose={() => setSelectedNodeId(null)}
          masteryState={selectedNode ? mastery[selectedNode.id] : 'unknown'}
          onToggleKnown={() => selectedNode && handleToggleKnown(selectedNode.id)}
          onMarkSkip={() => selectedNode && handleMarkSkip(selectedNode.id)}
          canFetchExpand={selectedNode ? canFetchExpandFor(selectedNode) : false}
          expanding={selectedNode !== null && expandingId === selectedNode.id}
          expandError={
            selectedNode && expandError?.nodeId === selectedNode.id
              ? expandError.message
              : null
          }
          emptyExpand={selectedNode ? emptyExpandIds.has(selectedNode.id) : false}
          onFetchExpand={() =>
            selectedNode && handleRetryExpand(selectedNode.id)
          }
          onRefineLens={(lens) =>
            selectedNode && handleRefineLens(selectedNode.id, lens)
          }
          selectedLens={selectedNode ? refineLens[selectedNode.id] ?? null : null}
          onOpenEvidence={() =>
            selectedNode && setEvidenceNodeId(selectedNode.id)
          }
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
        canExport={graph !== null}
        onExport={handleExport}
      />
    </div>
  )
}