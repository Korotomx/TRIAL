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
import { stateFixtureGraph } from '../graph/stateFixtures'
import {
  computeMainlineIds,
  computeNeededIds,
  type MasteryState,
} from '../graph/visibility'
import type {
  DecompositionStatus,
  GraphData,
  GraphEdge,
  GraphNode,
  Lens,
} from '../types/graph'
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
import {
  keyForSample,
  keyForTarget,
  removeSnapshot,
  saveSnapshot,
  type PrereqSnapshot,
} from '../lib/persistence'
import {
  deriveReadyParents,
  getFinalChain,
  type DerivationState,
  type EdgeCheckState,
} from '../graph/derivation'
import GraphNodeCard from './GraphNode'
import RoutedEdge from './RoutedEdge'
import Inspector from './Inspector'
import DerivationPanel from './DerivationPanel'
import EvidenceDrawer from './EvidenceDrawer'
import DetailBar from './DetailBar'
import TargetPicker from './TargetPicker'

const nodeTypes = { graphNode: GraphNodeCard }
const edgeTypes = { routedEdge: RoutedEdge }

const INITIAL_NODE_CAP = 15

const DEAD_END_STATUSES: ReadonlySet<DecompositionStatus> = new Set([
  'atomic_definition',
  'atomic_fact',
  'atomic_skill',
  'unknown',
  'insufficient_source',
])

const DEAD_END_REASONS: Partial<Record<DecompositionStatus, string>> = {
  atomic_definition: '这是一个定义/术语，再拆只会变成同义反复',
  atomic_fact: '这是一个单一事实，没有可拆的前置逻辑',
  atomic_skill: '这是一个单一操作，按步骤练即可',
  unknown: '找不到可靠依据，先不强行拆',
  insufficient_source: '当前材料没有覆盖这个目标',
}

function buildGoalNode(candidate: TargetCandidate): GraphNode {
  return {
    id: 'goal',
    type: 'goal',
    title: candidate.title,
    oneLine: candidate.gloss,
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

function hasExternalChild(graph: GraphData, id: string): boolean {
  return graph.edges.some(
    (e) =>
      e.to === id &&
      graph.nodes.some((n) => n.id === e.from && n.external === true),
  )
}

interface ExpandOutcome {
  graph: GraphData
  mastery: Record<string, MasteryState>
  status: DecompositionStatus
  added: GraphNode[]
  childrenCount: number
  externalFallback?: 'empty'
}

interface HistoryEntry {
  mastery: Record<string, MasteryState>
  derived: DerivationState
}

const LOST_STATUSES: ReadonlySet<DecompositionStatus> = new Set([
  ...DEAD_END_STATUSES,
  'ill_structured',
])

export default function Canvas() {
  const [graph, setGraph] = useState<GraphData | null>(null)
  const [graphMode, setGraphMode] = useState<'sample' | 'live'>('live')
  const [paperText, setPaperText] = useState(defaultPaperText)
  const [targetCandidates, setTargetCandidates] = useState<TargetCandidate[]>([])
  const [selectedCandidateIndex, setSelectedCandidateIndex] = useState(0)
  const [expandingId, setExpandingId] = useState<string | null>(null)
  const [expandError, setExpandError] = useState<
    { nodeId: string; message: string } | null
  >(null)
  const [emptyExpandIds, setEmptyExpandIds] = useState<Set<string>>(new Set())
  const [refineLens, setRefineLens] = useState<Record<string, Lens>>({})
  const [toast, setToast] = useState<{ key: number; message: string } | null>(
    null,
  )
  const [initialStage, setInitialStage] = useState<'goal' | 'child' | null>(
    null,
  )
  const paperTextRef = useRef(defaultPaperText)
  const inflightRef = useRef<string | null>(null)
  const initialRunningRef = useRef(false)
  const suppressSaveRef = useRef<string | null>(null)

  const [allNodes, setAllNodes] = useState<GraphNodeFlow[]>([])
  const [allEdges, setAllEdges] = useState<Edge[]>([])
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [evidenceNodeId, setEvidenceNodeId] = useState<string | null>(null)
  const [onlyMainline, setOnlyMainline] = useState(false)
  const [strictSource, setStrictSource] = useState(false)
  const [mastery, setMastery] = useState<Record<string, MasteryState>>({})
  const [derived, setDerived] = useState<DerivationState>({})
  const [edgeChecks, setEdgeChecks] = useState<EdgeCheckState>({})
  const [contradictionAcks, setContradictionAcks] = useState<
    Record<string, boolean>
  >({})
  const [panelTab, setPanelTab] = useState<'inspector' | 'derivation'>(
    'inspector',
  )
  const [focusEdgeId, setFocusEdgeId] = useState<string | null>(null)
  const [history, setHistory] = useState<HistoryEntry[]>([])
  const rfInstance = useRef<ReactFlowInstance<GraphNodeFlow, Edge> | null>(null)

  const snapshotKey = graph
    ? graphMode === 'sample'
      ? keyForSample(graph.target)
      : keyForTarget(graph.target)
    : null

  const neededIds = useMemo(
    () =>
      graph
        ? computeNeededIds(graph, mastery, derived)
        : new Set<string>(),
    [graph, mastery, derived],
  )
  const visibleIds = useMemo(() => {
    if (!graph) return new Set<string>()
    const scope = onlyMainline ? computeMainlineIds(graph) : null
    return new Set(
      graph.nodes
        .map((n) => n.id)
        .filter(
          (id) =>
            neededIds.has(id) && mastery[id] !== 'skip' && (!scope || scope.has(id)),
        ),
    )
  }, [graph, mastery, neededIds, onlyMainline])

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

  useEffect(() => {
    if (!graph) return
    const result = deriveReadyParents(graph, mastery, derived, edgeChecks)
    if (!result.changed) return
    setDerived(result.derived)
    setMastery(result.mastery)
  }, [graph, mastery, derived, edgeChecks])

  useEffect(() => {
    if (!graph) return
    const goal = graph.nodes.find((n) => n.type === 'goal')
    if (goal && derived[goal.id] === true) setFocusEdgeId(null)
  }, [graph, derived])

  useEffect(() => {
    if (!graph || !snapshotKey) return
    if (suppressSaveRef.current === snapshotKey) {
      suppressSaveRef.current = null
      return
    }
    const timer = setTimeout(() => {
      saveSnapshot({
        version: 1,
        key: snapshotKey,
        target: graph.target,
        nodeCount: graph.nodes.length,
        updatedAt: Date.now(),
        graph,
        mastery,
        derived,
        edgeChecks,
        contradictionAcks,
        strictSource,
        onlyMainline,
        paperText: paperTextRef.current,
        graphMode,
      })
    }, 600)
    return () => clearTimeout(timer)
  }, [
    graph,
    mastery,
    derived,
    edgeChecks,
    contradictionAcks,
    strictSource,
    onlyMainline,
    paperText,
    graphMode,
    snapshotKey,
  ])

  const showToast = (message: string) =>
    setToast({ key: Date.now(), message })

  const expandOnce = async (
    g: GraphData,
    baseMastery: Record<string, MasteryState>,
    id: string,
    paperTextForCall: string,
    lensOverride?: Lens,
  ): Promise<ExpandOutcome> => {
    const parent = g.nodes.find((n) => n.id === id)
    if (!parent) throw new Error('node_not_found')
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
        paperText: paperTextForCall,
        allowExternal: !strictSource,
        externalUsed: g.nodes.filter((n) => n.external).length,
        externalDepth: parent.externalDepth ?? 0,
      })

      if (res.children.length === 0) {
        return {
          graph: {
            ...g,
            nodes: g.nodes.map((n) =>
              n.id === id
                ? {
                    ...n,
                    status: res.status,
                    childrenLoaded: true,
                    stopReason: res.stopReason,
                    lenses: res.lenses,
                    questions: res.questions,
                    externalOnly: res.externalOnly ?? n.externalOnly,
                  }
                : n,
            ),
          },
          mastery: baseMastery,
          status: res.status,
          added: [],
          childrenCount: 0,
          externalFallback: res.externalFallback,
        }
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
        const baseNode = {
          id: child.id,
          type: child.type,
          title: child.title,
          oneLine: child.oneLine,
          whyNeeded: child.whyNeeded,
          status: 'structured' as const,
          confidence: child.confidence,
          mastery: 'unknown' as const,
          childrenLoaded: false,
        }
        const newNode: GraphNode = child.external
          ? {
              ...baseNode,
              source: null,
              external: true,
              sourceNote: child.sourceNote,
              externalSources: child.externalSources ?? [],
              externalDepth: (parent.externalDepth ?? 0) + 1,
            }
          : {
              ...baseNode,
              source: child.source
                ? {
                    docId: 'paper',
                    section: child.source.section || undefined,
                    quote: child.source.quote,
                    verified: child.source.verified,
                    support: child.source.support,
                    supportReason: child.source.supportReason,
                  }
                : null,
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

      return {
      graph: {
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
                  externalOnly: res.externalOnly ?? n.externalOnly,
                }
              : n,
          ),
          ...newNodes,
        ],
        edges: [...g.edges, ...newEdges],
      },
      mastery: {
        ...Object.fromEntries(newNodes.map((n) => [n.id, 'unknown' as const])),
        ...baseMastery,
      },
      status: res.status,
      added: newNodes,
      childrenCount: res.children.length,
      externalFallback: res.externalFallback,
    }
  }

  const commitOutcome = (
    outcome: ExpandOutcome,
    nodeId: string,
    silent = false,
    externalExplain = false,
  ) => {
    setGraph(outcome.graph)
    setMastery(outcome.mastery)
    if (silent) return
    const explainFailed =
      externalExplain &&
      (outcome.childrenCount === 0 || outcome.externalFallback === 'empty')
    if (outcome.added.length === 0) {
      if (outcome.status === 'structured' && !explainFailed) {
        setEmptyExpandIds((prev) => new Set(prev).add(nodeId))
      }
      showToast(explainFailed ? '模型这次没补出解释' : '这次没拆出前置')
    } else {
      showToast(`本次展开 +${outcome.added.length} 前置`)
    }
  }

  const handleExpandNode = async (id: string, lensOverride?: Lens) => {
    if (!graph || graphMode !== 'live') return
    if (inflightRef.current || expandingId) return
    const parent = graph.nodes.find((n) => n.id === id)
    if (!parent) return
    if (parent.external) return
    const refining =
      lensOverride !== undefined && parent.status === 'ill_structured'
    const externalExplain =
      !strictSource &&
      DEAD_END_STATUSES.has(parent.status) &&
      !hasExternalChild(graph, parent.id)
    if (
      !refining &&
      !externalExplain &&
      (parent.childrenLoaded || parent.status !== 'structured')
    ) {
      return
    }

    inflightRef.current = id
    setExpandingId(id)
    setExpandError(null)
    if (externalExplain) {
      setGraph((prev) =>
        prev
          ? {
              ...prev,
              nodes: prev.nodes.map((n) =>
                n.id === id ? { ...n, externalExplainError: undefined } : n,
              ),
            }
          : prev,
      )
    }
    try {
      const outcome = await expandOnce(
        graph,
        mastery,
        id,
        paperTextRef.current,
        lensOverride,
      )
      let nextGraph = outcome.graph
      if (externalExplain) {
        const failed =
          outcome.childrenCount === 0 || outcome.externalFallback === 'empty'
        const stopReason = nextGraph.nodes.find((n) => n.id === id)?.stopReason
        const errorMessage = failed
          ? stopReason || '模型没有返回可用的外部解释'
          : undefined
        nextGraph = {
          ...nextGraph,
          nodes: nextGraph.nodes.map((n) =>
            n.id === id ? { ...n, externalExplainError: errorMessage } : n,
          ),
        }
      }
      commitOutcome(
        { ...outcome, graph: nextGraph },
        id,
        false,
        externalExplain,
      )
    } catch (err) {
      setExpandError({ nodeId: id, message: apiErrorMessage(err) })
    } finally {
      inflightRef.current = null
      setExpandingId(null)
    }
  }

  const runInitialExpansion = async (startGraph: GraphData, text: string) => {
    if (initialRunningRef.current) return
    initialRunningRef.current = true
    inflightRef.current = 'initial'
    setExpandError(null)
    let g = startGraph
    let m: Record<string, MasteryState> = Object.fromEntries(
      startGraph.nodes.map((n) => [n.id, n.mastery]),
    )
    let currentId = 'goal'
    try {
      setInitialStage('goal')
      setExpandingId('goal')
      const goalOutcome = await expandOnce(g, m, 'goal', text)
      g = goalOutcome.graph
      m = goalOutcome.mastery
      setGraph(g)
      setMastery(m)
      if (
        goalOutcome.added.length === 0 ||
        LOST_STATUSES.has(goalOutcome.status)
      ) {
        return
      }

      const candidates = goalOutcome.added.filter((n) => !n.external)
      if (candidates.length === 0) {
        showToast('第 3 层没拆出来，可点节点重试')
        return
      }

      setInitialStage('child')
      let thirdLayerOk = false
      let attempts = 0
      for (const candidate of candidates) {
        if (attempts >= 2) break
        if (g.nodes.length >= INITIAL_NODE_CAP) break
        attempts += 1
        currentId = candidate.id
        setExpandingId(candidate.id)
        const outcome = await expandOnce(g, m, candidate.id, text)
        g = outcome.graph
        m = outcome.mastery
        setGraph(g)
        setMastery(m)
        if (
          (outcome.status === 'structured' ||
            outcome.status === 'contested') &&
          outcome.added.length > 0
        ) {
          thirdLayerOk = true
          break
        }
      }
      if (!thirdLayerOk) {
        showToast('第 3 层没拆出来，可点节点重试')
      }
    } catch (err) {
      setExpandError({ nodeId: currentId, message: apiErrorMessage(err) })
      if (currentId !== 'goal') {
        showToast('第 3 层没拆出来，可点节点重试')
      }
    } finally {
      initialRunningRef.current = false
      inflightRef.current = null
      setInitialStage(null)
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

  const handleTargetConfirm = (
    target: TargetCandidate,
    text: string,
    candidates: TargetCandidate[],
    index: number,
  ) => {
    const goal = buildGoalNode(target)
    const nextGraph: GraphData = {
      nodes: [goal],
      edges: [],
      target: target.title,
      lens: target.lens,
    }
    setGraphMode('live')
    setTargetCandidates(candidates)
    setSelectedCandidateIndex(index)
    setGraph(nextGraph)
    paperTextRef.current = text
    setPaperText(text)
    setMastery({ goal: 'unknown' })
    setDerived({})
    setEdgeChecks({})
    setContradictionAcks({})
    setPanelTab('inspector')
    setFocusEdgeId(null)
    setHistory([])
    setSelectedNodeId(null)
    setEvidenceNodeId(null)
    setOnlyMainline(false)
    setExpandError(null)
    setEmptyExpandIds(new Set())
    setRefineLens({})
    setToast(null)
    void runInitialExpansion(nextGraph, text)
  }

  const handleSwitchCandidate = (candidate: TargetCandidate, index: number) => {
    if (graphMode !== 'live' || expandingId !== null) return
    const goal = buildGoalNode(candidate)
    const nextGraph: GraphData = {
      nodes: [goal],
      edges: [],
      target: candidate.title,
      lens: candidate.lens,
    }
    setSelectedCandidateIndex(index)
    setGraph(nextGraph)
    setMastery({ goal: 'unknown' })
    setDerived({})
    setEdgeChecks({})
    setContradictionAcks({})
    setPanelTab('inspector')
    setFocusEdgeId(null)
    setHistory([])
    setSelectedNodeId(null)
    setEvidenceNodeId(null)
    setOnlyMainline(false)
    setExpandError(null)
    setEmptyExpandIds(new Set())
    setRefineLens({})
    setToast(null)
    void runInitialExpansion(nextGraph, paperTextRef.current)
  }

  const handleBackToPicker = () => {
    if (expandingId !== null) return
    if (graph && snapshotKey) {
      saveSnapshot({
        version: 1,
        key: snapshotKey,
        target: graph.target,
        nodeCount: graph.nodes.length,
        updatedAt: Date.now(),
        graph,
        mastery,
        derived,
        edgeChecks,
        contradictionAcks,
        strictSource,
        onlyMainline,
        paperText: paperTextRef.current,
        graphMode,
      })
    }
    setGraph(null)
    setMastery({})
    setDerived({})
    setEdgeChecks({})
    setContradictionAcks({})
    setPanelTab('inspector')
    setFocusEdgeId(null)
    setHistory([])
    setSelectedNodeId(null)
    setEvidenceNodeId(null)
    setExpandError(null)
    setEmptyExpandIds(new Set())
    setRefineLens({})
    setToast(null)
  }

  const handleLoadSample = (nextGraph: GraphData) => {
    setGraphMode('sample')
    setGraph(nextGraph)
    paperTextRef.current = defaultPaperText
    setPaperText(defaultPaperText)
    setMastery(
      Object.fromEntries(nextGraph.nodes.map((n) => [n.id, n.mastery])),
    )
    setDerived({})
    setEdgeChecks({})
    setContradictionAcks({})
    setPanelTab('inspector')
    setFocusEdgeId(null)
    setHistory([])
    setSelectedNodeId(null)
    setOnlyMainline(false)
    setExpandError(null)
    setEmptyExpandIds(new Set())
    setRefineLens({})
    setToast(null)
  }

  const handleResume = (snapshot: PrereqSnapshot) => {
    setGraphMode(snapshot.graphMode)
    setGraph(snapshot.graph)
    setMastery(snapshot.mastery)
    setDerived(snapshot.derived)
    setEdgeChecks(snapshot.edgeChecks)
    setContradictionAcks(snapshot.contradictionAcks)
    setPanelTab('inspector')
    setFocusEdgeId(null)
    setStrictSource(snapshot.strictSource)
    setOnlyMainline(snapshot.onlyMainline)
    paperTextRef.current = snapshot.paperText
    setPaperText(snapshot.paperText)
    setTargetCandidates([])
    setSelectedCandidateIndex(0)
    setHistory([])
    setSelectedNodeId(null)
    setEvidenceNodeId(null)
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
        onResume={handleResume}
      />
    )
  }

  const canFetchExpandFor = (node: GraphNode) =>
    graphMode === 'live' &&
    !node.external &&
    node.status === 'structured' &&
    !node.childrenLoaded &&
    mastery[node.id] !== 'known'

  const canExplainExternalFor = (node: GraphNode) =>
    graphMode === 'live' &&
    !strictSource &&
    !node.external &&
    DEAD_END_STATUSES.has(node.status) &&
    !hasExternalChild(graph, node.id)

  const selectedNode =
    graph.nodes.find((n) => n.id === selectedNodeId) ?? null
  const goalNode = graph.nodes.find((n) => n.id === 'goal') ?? null
  const goalDerived = goalNode !== null && derived[goalNode.id] === true
  const unackedContradictions = graph.edges.filter(
    (e) => e.type === 'contradicts' && contradictionAcks[e.id] !== true,
  ).length
  const finalChain = goalDerived ? getFinalChain(graph, derived) : null
  const chainNodeIds = new Set(finalChain?.nodes.map((n) => n.id) ?? [])
  const chainEdgeIds = new Set(finalChain?.edges.map((e) => e.id) ?? [])
  const focusEdge =
    focusEdgeId !== null
      ? (graph.edges.find((e) => e.id === focusEdgeId) ?? null)
      : null
  const focusNodeIds = new Set(
    focusEdge ? [focusEdge.from, focusEdge.to] : [],
  )

  const displayNodes: GraphNodeFlow[] = allNodes
    .filter((n) => visibleIds.has(n.id))
    .map((n) => {
      const dimmed = focusEdge
        ? !focusNodeIds.has(n.id)
        : goalDerived
          ? !chainNodeIds.has(n.id)
          : false
      const data: GraphNodeFlow['data'] & { onChangeTarget: () => void } = {
        ...n.data,
        masteryState: mastery[n.id],
        derived: derived[n.id] === true,
        directKnown: mastery[n.id] === 'known' && derived[n.id] !== true,
        chainHighlight: focusEdge
          ? focusNodeIds.has(n.id)
          : goalDerived && chainNodeIds.has(n.id),
        canFetchExpand: canFetchExpandFor(n.data.node),
        expanding: expandingId === n.id,
        onFetchExpand: () => void handleExpandNode(n.id),
        onOpenEvidence: () => setEvidenceNodeId(n.id),
        canExplainExternal: canExplainExternalFor(n.data.node),
        onExplainExternal: () => void handleExpandNode(n.id),
        onChangeTarget: handleBackToPicker,
      }
      return {
        ...n,
        selected: n.id === selectedNodeId,
        style: dimmed ? { opacity: 0.35 } : undefined,
        data,
      }
    })
  const displayEdges = allEdges
    .filter((e) => visibleIds.has(e.source) && visibleIds.has(e.target))
    .map((e) => {
      if (focusEdge) {
        if (e.id === focusEdge.id) {
          return {
            ...e,
            zIndex: 5,
            style: {
              ...e.style,
              stroke: '#a78bfa',
              strokeWidth: 2.5,
              strokeDasharray: undefined,
              opacity: 1,
            },
          }
        }
        return { ...e, style: { ...e.style, opacity: 0.12 } }
      }
      if (goalDerived) {
        if (chainEdgeIds.has(e.id)) {
          return {
            ...e,
            zIndex: 4,
            style: {
              ...e.style,
              stroke: '#22c55e',
              strokeWidth: 2,
              opacity: 1,
            },
          }
        }
        return { ...e, style: { ...e.style, opacity: 0.2 } }
      }
      return e
    })

  const pushHistory = () =>
    setHistory((prev) => [...prev, { mastery, derived }])

  const clearDerived = (id: string) => {
    setDerived((prev) => {
      if (prev[id] !== true) return prev
      const next = { ...prev }
      delete next[id]
      return next
    })
  }

  const handleToggleKnown = (id: string) => {
    pushHistory()
    clearDerived(id)
    setMastery({
      ...mastery,
      [id]: mastery[id] === 'known' ? 'unknown' : 'known',
    })
  }

  const handleMarkSkip = (id: string) => {
    pushHistory()
    clearDerived(id)
    setMastery({ ...mastery, [id]: 'skip' })
  }

  const handleToggleCheck = (edgeId: string) => {
    setEdgeChecks((prev) => {
      const next = { ...prev }
      if (next[edgeId]) delete next[edgeId]
      else next[edgeId] = true
      return next
    })
  }

  const handleToggleContradiction = (edgeId: string) => {
    setContradictionAcks((prev) => {
      const next = { ...prev }
      if (next[edgeId]) delete next[edgeId]
      else next[edgeId] = true
      return next
    })
  }

  const handleChildUnknown = (id: string) => {
    pushHistory()
    clearDerived(id)
    setMastery({ ...mastery, [id]: 'unknown' })
    setPanelTab('inspector')
    setSelectedNodeId(id)
    setFocusEdgeId(null)
  }

  const handleTabChange = (tab: 'inspector' | 'derivation') => {
    setPanelTab(tab)
    if (tab === 'inspector') setFocusEdgeId(null)
  }

  const handleUndo = () => {
    if (history.length === 0) return
    const previous = history[history.length - 1]
    setMastery(previous.mastery)
    setDerived(previous.derived)
    setHistory(history.slice(0, -1))
    setFocusEdgeId(null)
  }

  const handleReset = () => {
    if (snapshotKey) {
      removeSnapshot(snapshotKey)
      suppressSaveRef.current = snapshotKey
    }
    pushHistory()
    setMastery(
      Object.fromEntries(graph.nodes.map((n) => [n.id, 'unknown'])),
    )
    setDerived({})
    setEdgeChecks({})
    setContradictionAcks({})
    setFocusEdgeId(null)
  }

  const knownCount = Object.values(mastery).filter((m) => m === 'known').length
  const skipCount = Object.values(mastery).filter((m) => m === 'skip').length

  const handleExport = () => {
    if (!graph) return
    let markdown = buildLearningPlanMarkdown(
      graph,
      mastery,
      derived,
      edgeChecks,
      contradictionAcks,
    )
    if (goalNode?.externalOnly) {
      markdown = markdown.replace(
        '\n\n## 关键路径',
        '\n\n> 目标由外部知识补全（原文未覆盖）\n\n## 关键路径',
      )
    }
    downloadMarkdown(planFilename(graph.target), markdown)
  }

  const goalDeadEnd =
    graphMode === 'live' &&
    goalNode !== null &&
    goalNode.childrenLoaded &&
    DEAD_END_STATUSES.has(goalNode.status)
  const goalExpandFailed =
    expandError?.nodeId === 'goal' && graph.nodes.length === 1
  const showRecovery =
    (goalDeadEnd || goalExpandFailed) && goalNode?.externalOnly !== true
  const recoveryReason = goalExpandFailed
    ? (expandError?.message ?? '')
    : (goalNode?.stopReason ??
      DEAD_END_REASONS[goalNode?.status ?? 'unknown'] ??
      '')
  const otherCandidates = targetCandidates
    .map((candidate, index) => ({ candidate, index }))
    .filter(({ index }) => index !== selectedCandidateIndex)
  const isAtomicGoalDeadEnd =
    goalDeadEnd && goalNode !== null && goalNode.status.startsWith('atomic_')
  const orderedOtherCandidates = isAtomicGoalDeadEnd
    ? [...otherCandidates].sort(
        (a, b) =>
          Number(b.candidate.decomposable) - Number(a.candidate.decomposable),
      )
    : otherCandidates
  const hasDecomposableOther = otherCandidates.some(
    ({ candidate }) => candidate.decomposable,
  )

  return (
    <div className="flex h-full flex-col gap-3">
      {goalDerived && (
        <div className="rounded-xl border border-success-400/40 bg-success-400/10 p-3">
          <p className="text-sm font-medium leading-5 text-success-400">
            目标达成：{graph.target}
          </p>
          <p className="mt-1 text-xs leading-5 text-mist-300">
            完整推导链已在画布高亮，可在「推导链」面板查看。
          </p>
          {unackedContradictions > 0 && (
            <p className="mt-1 text-xs text-warning-400">
              有 {unackedContradictions} 条反驳未确认（不阻塞推导）
            </p>
          )}
        </div>
      )}
      {showRecovery && (
        <div className="rounded-xl border border-warning-400/40 bg-warning-400/10 p-4">
          <p className="text-sm font-medium leading-5 text-warning-400">
            {goalExpandFailed
              ? '这次没拆出来'
              : `这个目标拆不出先修：${recoveryReason}`}
          </p>
          {goalExpandFailed && recoveryReason && (
            <p className="mt-1 text-xs text-mist-500">{recoveryReason}</p>
          )}
          {isAtomicGoalDeadEnd && !hasDecomposableOther && (
            <p className="mt-2 text-xs leading-5 text-mist-300">
              换一份材料或自定义目标。
            </p>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {goalExpandFailed && (
              <button
                type="button"
                disabled={expandingId !== null}
                onClick={() => handleRetryExpand('goal')}
                className="btn btn-sm btn-danger h-10 md:h-7"
              >
                重试
              </button>
            )}
            {orderedOtherCandidates.length > 0 && (
              <span className="text-xs text-mist-500">换个目标：</span>
            )}
            {orderedOtherCandidates.map(({ candidate, index }) => (
              <button
                key={`${candidate.title}-${index}`}
                type="button"
                disabled={expandingId !== null}
                onClick={() => handleSwitchCandidate(candidate, index)}
                className="btn btn-sm btn-secondary h-10 md:h-7"
              >
                {candidate.title}
              </button>
            ))}
            {isAtomicGoalDeadEnd && !hasDecomposableOther && (
              <button
                type="button"
                disabled={expandingId !== null}
                onClick={handleBackToPicker}
                className="btn btn-sm btn-secondary ml-auto h-10 md:h-7"
              >
                自定义目标
              </button>
            )}
            <button
              type="button"
              disabled={expandingId !== null}
              onClick={handleBackToPicker}
              className={`btn btn-sm btn-ghost h-10 md:h-7 ${
                isAtomicGoalDeadEnd && !hasDecomposableOther ? '' : 'ml-auto'
              }`}
            >
              返回目标选择
            </button>
          </div>
        </div>
      )}
      {(expandingId || initialStage) && (
        <div className="rounded-lg border border-ink-700 bg-ink-900/60 px-4 py-2 text-sm text-mist-300">
          {initialStage === 'child'
            ? '正在拆第 2 层…'
            : initialStage === 'goal'
              ? '正在展开目标…'
              : '正在展开前置…'}
        </div>
      )}
      {expandError && !goalExpandFailed && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-danger-400/40 bg-danger-400/10 px-4 py-2 text-sm text-danger-400">
          <span>展开失败：{expandError.message}</span>
          <button
            type="button"
            onClick={() => handleRetryExpand(expandError.nodeId)}
            disabled={expandingId !== null}
            className="btn btn-sm btn-danger h-10 shrink-0 md:h-7"
          >
            重试
          </button>
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col gap-3 md:flex-row md:gap-4">
        <div className="dark relative min-h-0 min-w-0 flex-1 overflow-hidden rounded-xl border border-ink-800 bg-ink-950">
          <p className="pointer-events-none absolute left-3 top-3 z-10 text-[11px] text-mist-500 md:hidden">
            双指缩放 · 拖动平移
          </p>
          {allNodes.length === 0 ? (
            <div className="flex h-full items-center justify-center">
              <p className="text-sm text-mist-500">布局计算中…</p>
            </div>
          ) : (
            <ReactFlow
              nodes={displayNodes}
              edges={displayEdges}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              fitView
              onInit={(instance) => {
                rfInstance.current = instance
                requestAnimationFrame(() => instance.fitView())
              }}
              onNodeClick={(_, node) => {
                setSelectedNodeId(node.data.node.id)
                setPanelTab('inspector')
                setFocusEdgeId(null)
              }}
              onPaneClick={() => {
                setSelectedNodeId(null)
                setPanelTab('inspector')
                setFocusEdgeId(null)
              }}
              minZoom={0.2}
            >
              <Background gap={24} color="#1F2A3D" />
              <Controls />
              <MiniMap pannable zoomable className="hidden md:block" />
            </ReactFlow>
          )}
          {toast && (
            <div
              key={toast.key}
              className="fade-in pointer-events-none absolute bottom-3 left-3 z-20 rounded-lg border border-ink-700 bg-ink-900/90 px-3 py-1.5 text-xs text-mist-100"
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
          tab={panelTab}
          onTabChange={handleTabChange}
          derivation={
            <DerivationPanel
              graph={graph}
              mastery={mastery}
              derived={derived}
              edgeChecks={edgeChecks}
              contradictionAcks={contradictionAcks}
              focusEdgeId={focusEdgeId}
              onToggleCheck={handleToggleCheck}
              onToggleContradiction={handleToggleContradiction}
              onChildUnknown={handleChildUnknown}
              onFocusStep={setFocusEdgeId}
            />
          }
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
          canExplainExternal={
            selectedNode ? canExplainExternalFor(selectedNode) : false
          }
          onExplainExternal={() =>
            selectedNode && void handleExpandNode(selectedNode.id)
          }
          onChangeTarget={handleBackToPicker}
        />
      </div>
      <DetailBar
        onlyMainline={onlyMainline}
        onOnlyMainlineChange={setOnlyMainline}
        strictSource={strictSource}
        onStrictSourceChange={setStrictSource}
        knownCount={knownCount}
        skipCount={skipCount}
        visibleCount={visibleIds.size}
        canUndo={history.length > 0}
        onUndo={handleUndo}
        onReset={handleReset}
        canExport={graph !== null}
        onExport={handleExport}
        onOpenDerivation={() => handleTabChange('derivation')}
      />
    </div>
  )
}