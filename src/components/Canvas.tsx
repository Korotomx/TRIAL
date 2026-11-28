import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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
  fetchFigures,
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
import EvidenceDrawer, { EvidencePopover } from './EvidenceDrawer'
import NodeActionMenu from './NodeActionMenu'
import DetailBar from './DetailBar'
import TargetPicker from './TargetPicker'
import GraphBuildScaffold from './GraphBuildScaffold'
import { swarm } from '../lib/swarm'
import { planFromContainer, toBuildRect } from '../lib/swarmPlan'
import { SWARM_TIMING } from '../lib/swarmTiming'

const nodeTypes = { graphNode: GraphNodeCard }
const edgeTypes = { routedEdge: RoutedEdge }

const INITIAL_NODE_CAP = 20

const DEAD_END_STATUSES: ReadonlySet<DecompositionStatus> = new Set([
  'atomic_definition',
  'atomic_fact',
  'atomic_skill',
  'unknown',
  'insufficient_source',
])

const DEAD_END_REASONS: Partial<Record<DecompositionStatus, string>> = {
  atomic_definition: 'A definition or term. Splitting it further would only restate it.',
  atomic_fact: 'A single fact with no prerequisite structure to split.',
  atomic_skill: 'A single operation. Practice the steps rather than split it.',
  unknown: 'No reliable basis found; not forcing a split.',
  insufficient_source: 'The material does not cover this goal.',
}

function buildGoalNode(candidate: TargetCandidate): GraphNode {
  return {
    id: 'goal',
    type: 'goal',
    title: candidate.title,
    oneLine: candidate.gloss,
    whyNeeded: 'This is the anchor of the graph.',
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

const SUBTREE_EDGE_TYPES = new Set([
  'requires',
  'supports',
  'exemplifies',
  'defines',
  'assumes',
  'derives',
])

interface Subtree {
  nodeIds: Set<string>
  edgeIds: Set<string>
  edgeDepth: Map<string, number>
}

/** Walk incoming prerequisite edges from a node to cover every descendant. */
function collectSubtree(graph: GraphData, rootId: string): Subtree {
  const nodeIds = new Set<string>([rootId])
  const edgeIds = new Set<string>()
  const edgeDepth = new Map<string, number>()
  const depth = new Map<string, number>([[rootId, 0]])
  const queue: string[] = [rootId]

  while (queue.length > 0) {
    const current = queue.shift() as string
    const currentDepth = depth.get(current) ?? 0
    for (const edge of graph.edges) {
      if (edge.to !== current) continue
      if (!SUBTREE_EDGE_TYPES.has(edge.type)) continue
      edgeIds.add(edge.id)
      if (!edgeDepth.has(edge.id)) edgeDepth.set(edge.id, currentDepth + 1)
      if (!nodeIds.has(edge.from)) {
        nodeIds.add(edge.from)
        depth.set(edge.from, currentDepth + 1)
        queue.push(edge.from)
      }
    }
  }

  return { nodeIds, edgeIds, edgeDepth }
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
  const [microOverlayId, setMicroOverlayId] = useState<string | null>(null)
  const microTimerRef = useRef<number | null>(null)
  const [justExpandedId, setJustExpandedId] = useState<string | null>(null)
  const justExpandedTimerRef = useRef<number | null>(null)
  const [focusAfterLayout, setFocusAfterLayout] = useState<string[] | null>(null)
  const [initialStage, setInitialStage] = useState<'goal' | 'child' | null>(
    null,
  )
  const paperTextRef = useRef(defaultPaperText)
  const inflightRef = useRef<string | null>(null)
  const initialRunningRef = useRef(false)
  const suppressSaveRef = useRef<string | null>(null)

  useEffect(() => {
    return () => {
      if (microTimerRef.current !== null) window.clearTimeout(microTimerRef.current)
      if (justExpandedTimerRef.current !== null) window.clearTimeout(justExpandedTimerRef.current)
    }
  }, [])

  const [allNodes, setAllNodes] = useState<GraphNodeFlow[]>([])
  const [graphBuild, setGraphBuild] = useState<'idle' | 'building' | 'done'>('idle')
  const graphScaffoldRef = useRef<HTMLDivElement | null>(null)
  const prevNodeIdsRef = useRef<Set<string>>(new Set())
  const flashArmedRef = useRef(false)
  const allNodesRef = useRef<GraphNodeFlow[]>([])
  const [allEdges, setAllEdges] = useState<Edge[]>([])
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [evidenceNodeId, setEvidenceNodeId] = useState<string | null>(null)
  const [evidencePos, setEvidencePos] = useState<{ left: number; top: number } | null>(null)
  const [nodeMenu, setNodeMenu] = useState<{ nodeId: string; x: number; y: number } | null>(null)
  const canvasWrapRef = useRef<HTMLDivElement | null>(null)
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
      const focusIds = focusAfterLayout
      requestAnimationFrame(() => {
        if (focusIds && focusIds.length > 0) {
          const focusNodes = result.nodes.filter((n) => focusIds.includes(n.id))
          rfInstance.current?.fitView({
            nodes: focusNodes,
            duration: 300,
            padding: 0.55,
            minZoom: 0.9,
            maxZoom: 1.2,
          })
          setFocusAfterLayout(null)
        } else {
          rfInstance.current?.fitView({ padding: 0.22, minZoom: 0.82, maxZoom: 1.1 })
        }
      })
    })
    return () => {
      cancelled = true
    }
  }, [graph])

  useEffect(() => {
    allNodesRef.current = allNodes
  }, [allNodes])

  useEffect(() => {
    if (graphBuild !== 'building') return
    let cancelled = false
    const raf = requestAnimationFrame(() => {
      const el = graphScaffoldRef.current
      if (!el || !swarm.isEnabled()) {
        if (!cancelled) setGraphBuild('done')
        return
      }
      void swarm
        .build(
          planFromContainer(el, {
            id: 'graph',
            label: 'Drawing the prerequisite tree',
            minDurationMs: SWARM_TIMING.GRAPH_REVEAL_MS,
          }),
        )
        .then(() => {
          if (cancelled) return
          setGraphBuild('done')
          requestAnimationFrame(() => {
            swarm.release('graph')
            const nodes = [
              ...document.querySelectorAll<HTMLElement>('.react-flow__node'),
            ]
            if (nodes.length > 0) {
              swarm.flash(
                nodes.map((node) => toBuildRect(node.getBoundingClientRect())),
                SWARM_TIMING.GRAPH_FLASH_MS,
              )
            }
            prevNodeIdsRef.current = new Set(
              allNodesRef.current.map((node) => node.id),
            )
            flashArmedRef.current = true
          })
        })
    })
    return () => {
      cancelled = true
      cancelAnimationFrame(raf)
    }
  }, [graphBuild])

  useEffect(() => {
    if (graphBuild !== 'done' || !flashArmedRef.current || !swarm.isEnabled()) {
      return
    }
    const previous = prevNodeIdsRef.current
    const added = allNodes.filter((node) => !previous.has(node.id))
    prevNodeIdsRef.current = new Set(allNodes.map((node) => node.id))
    if (added.length === 0) return
    const raf = requestAnimationFrame(() => {
      const rects = added.flatMap((node) => {
        const el = document.querySelector<HTMLElement>(
          `.react-flow__node[data-id="${window.CSS.escape(node.id)}"]`,
        )
        return el ? [toBuildRect(el.getBoundingClientRect())] : []
      })
      if (rects.length > 0) swarm.flash(rects, SWARM_TIMING.GRAPH_FLASH_MS)
    })
    return () => cancelAnimationFrame(raf)
  }, [allNodes, graphBuild])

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
    const params = new URLSearchParams(window.location.search)
    const select = params.get('select')
    if (select) setSelectedNodeId(select)
    const evidence = params.get('evidence')
    if (evidence) setEvidenceNodeId(evidence)
    const menu = params.get('menu')
    if (!menu) return
    const find = () => {
      const wrap = canvasWrapRef.current
      if (!wrap) return
      const el = wrap.querySelector<HTMLElement>(
        `.react-flow__node[data-id="${menu}"]`,
      )
      if (!el) return
      const wr = wrap.getBoundingClientRect()
      const nr = el.getBoundingClientRect()
      const x = Math.max(
        8,
        Math.min(nr.right - wr.left + 12, wr.width - 328),
      )
      const y = Math.max(8, Math.min(nr.top - wr.top, wr.height - 308))
      setNodeMenu({ nodeId: menu, x, y })
    }
    const timer = window.setTimeout(find, 450)
    return () => window.clearTimeout(timer)
  }, [graph])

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
    focus?: string,
    mode?: 'plan' | 'children',
  ): Promise<ExpandOutcome> => {
    const parent = g.nodes.find((n) => n.id === id)
    if (!parent) throw new Error('node_not_found')
    const res = await expandNode({
        target: g.target,
        node: {
          id: parent.id,
          title: parent.title,
          oneLine: parent.oneLine,
          whyNeeded: focus
            ? `${parent.whyNeeded} Learner focus: ${focus}`
            : parent.whyNeeded,
          type: parent.type,
          status: parent.status,
        },
        lens: lensOverride ?? g.lens,
        ...(mode ? { mode } : {}),
        maxChildren: 3,
        paperText: paperTextForCall,
        allowExternal: !strictSource,
        externalUsed: g.nodes.filter((n) => n.external).length,
        externalDepth: parent.externalDepth ?? 0,
        figureCaptions: (g.figures ?? []).map((f) => ({ id: f.id, caption: f.caption })),
        focus,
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
          ...(child.micro ? { micro: child.micro } : {}),
          ...(child.main ? { main: true } : {}),
        }
        const newNode: GraphNode = child.external
          ? {
              ...baseNode,
              source: null,
              external: true,
              sourceNote: child.sourceNote,
              externalSources: child.externalSources ?? [],
              externalDepth: (parent.externalDepth ?? 0) + 1,
              illustrative: child.illustrative === true,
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
        const to = idRemap.get(edge.to) ?? edge.to
        const key = `${from}|${to}|${edge.type}`
        if (edgeKeys.has(key)) continue
        edgeKeys.add(key)
        let edgeId = edge.id
        for (let suffix = 2; edgeIds.has(edgeId); suffix += 1) {
          edgeId = `${edge.id}-${suffix}`
        }
        edgeIds.add(edgeId)
        newEdges.push({ ...edge, id: edgeId, from, to })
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
    const firstMicro = outcome.added.find((n) => n.micro)
    if (firstMicro) {
      setMicroOverlayId(firstMicro.id)
      if (microTimerRef.current !== null) window.clearTimeout(microTimerRef.current)
      microTimerRef.current = window.setTimeout(() => {
        setMicroOverlayId(null)
        microTimerRef.current = null
      }, 1800)
    }
    setJustExpandedId(nodeId)
    if (justExpandedTimerRef.current !== null) window.clearTimeout(justExpandedTimerRef.current)
    justExpandedTimerRef.current = window.setTimeout(() => {
      setJustExpandedId(null)
      justExpandedTimerRef.current = null
    }, 700)
    if (outcome.added.length > 0) {
      setFocusAfterLayout(outcome.added.map((n) => n.id))
    }
    if (silent) return
    const explainFailed =
      externalExplain &&
      (outcome.childrenCount === 0 || outcome.externalFallback === 'empty')
    if (outcome.added.length === 0) {
      if (outcome.status === 'structured' && !explainFailed) {
        setEmptyExpandIds((prev) => new Set(prev).add(nodeId))
      }
      showToast(explainFailed ? 'No external explanation this time' : 'No prerequisites found')
    } else {
      showToast(`Added ${outcome.added.length} prerequisite${outcome.added.length === 1 ? '' : 's'}`)
    }
  }

  const handleExpandNode = async (
    id: string,
    lensOverride?: Lens,
    focus?: string,
  ) => {
    if (!graph || graphMode !== 'live') return
    if (inflightRef.current || expandingId) return
    const parent = graph.nodes.find((n) => n.id === id)
    if (!parent) return
    if (parent.external) return
    const targeted = focus?.trim() || undefined
    const refining =
      lensOverride !== undefined && parent.status === 'ill_structured'
    const externalExplain =
      !targeted &&
      !strictSource &&
      DEAD_END_STATUSES.has(parent.status) &&
      !hasExternalChild(graph, parent.id)
    if (
      !targeted &&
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
        targeted,
      )
      let nextGraph = outcome.graph
      if (externalExplain) {
        const failed =
          outcome.childrenCount === 0 || outcome.externalFallback === 'empty'
        const stopReason = nextGraph.nodes.find((n) => n.id === id)?.stopReason
        const errorMessage = failed
          ? stopReason || 'The model did not return a usable external explanation.'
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
    const depthFromGoal = (graph: GraphData) => {
      const depth = new Map<string, number>([['goal', 0]])
      let changed = true
      while (changed) {
        changed = false
        for (const edge of graph.edges) {
          const parentDepth = depth.get(edge.to)
          if (parentDepth === undefined) continue
          const next = parentDepth + 1
          if ((depth.get(edge.from) ?? -1) < next) {
            depth.set(edge.from, next)
            changed = true
          }
        }
      }
      return depth
    }

    try {
      setInitialStage('goal')
      setExpandingId('goal')
      const planOutcome = await expandOnce(
        g,
        m,
        'goal',
        text,
        undefined,
        undefined,
        'plan',
      )
      g = planOutcome.graph
      m = planOutcome.mastery
      setGraph(g)
      setMastery(m)
      if (
        planOutcome.added.length === 0 ||
        LOST_STATUSES.has(planOutcome.status)
      ) {
        return
      }

      // Guarantee at least three layers below the goal: expand the deepest
      // frontier node until depth 3 (max two extra calls).
      let depth = depthFromGoal(g)
      let maxDepth = Math.max(0, ...depth.values())
      let attempts = 0
      while (
        maxDepth < 3 &&
        attempts < 2 &&
        g.nodes.length < INITIAL_NODE_CAP
      ) {
        const deepest = [...g.nodes]
          .filter(
            (n) =>
              !n.external &&
              n.status === 'structured' &&
              !n.childrenLoaded &&
              (depth.get(n.id) ?? -1) === maxDepth,
          )
          .sort((a, b) => Number(b.main ?? false) - Number(a.main ?? false))[0]
        if (!deepest) break
        attempts += 1
        currentId = deepest.id
        setInitialStage('child')
        setExpandingId(deepest.id)
        const outcome = await expandOnce(g, m, deepest.id, text)
        g = outcome.graph
        m = outcome.mastery
        setGraph(g)
        setMastery(m)
        depth = depthFromGoal(g)
        maxDepth = Math.max(0, ...depth.values())
      }
      if (maxDepth < 3) {
        showToast('Only 2 layers found. Expand a node to go deeper.')
      }
    } catch (err) {
      setExpandError({ nodeId: currentId, message: apiErrorMessage(err) })
      if (currentId !== 'goal') {
        showToast('Layer 3 did not resolve. Click a node to retry.')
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
      showToast('Example mode: the live flow would retry with this lens')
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
    arxivUrl?: string,
  ) => {
    const goal = buildGoalNode(target)
    const nextGraph: GraphData = {
      nodes: [goal],
      edges: [],
      target: target.title,
      lens: target.lens,
      figures: [],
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
    prevNodeIdsRef.current = new Set()
    flashArmedRef.current = false
    setGraphBuild(swarm.isEnabled() ? 'building' : 'done')

    const start = async () => {
      let initialGraph = nextGraph
      if (arxivUrl?.trim()) {
        showToast('Fetching arXiv figures…')
        try {
          const result = await fetchFigures(arxivUrl.trim())
          if (result.figures.length > 0) {
            initialGraph = { ...nextGraph, figures: result.figures }
            setGraph(initialGraph)
            showToast(`Fetched ${result.figures.length} figure${result.figures.length === 1 ? '' : 's'}`)
          } else {
            showToast('No figures found. Using model-generated diagrams.')
          }
        } catch {
          showToast('Figure fetch failed. Using model-generated diagrams.')
        }
      }
      void runInitialExpansion(initialGraph, text)
    }
    void start()
  }

  const handleSwitchCandidate = (candidate: TargetCandidate, index: number) => {
    if (graphMode !== 'live' || expandingId !== null) return
    const goal = buildGoalNode(candidate)
    const nextGraph: GraphData = {
      nodes: [goal],
      edges: [],
      target: candidate.title,
      lens: candidate.lens,
      figures: graph?.figures ?? [],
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
    prevNodeIdsRef.current = new Set()
    flashArmedRef.current = false
    setGraphBuild(swarm.isEnabled() ? 'building' : 'done')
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
    prevNodeIdsRef.current = new Set()
    flashArmedRef.current = false
    setGraphBuild('idle')
    swarm.release()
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
    prevNodeIdsRef.current = new Set()
    flashArmedRef.current = false
    setGraphBuild(swarm.isEnabled() ? 'building' : 'done')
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
    prevNodeIdsRef.current = new Set()
    flashArmedRef.current = false
    setGraphBuild(swarm.isEnabled() ? 'building' : 'done')
  }

  const updateEvidencePos = useCallback(() => {
    if (!evidenceNodeId) {
      setEvidencePos(null)
      return
    }
    const wrap = canvasWrapRef.current
    if (!wrap) return
    const el = wrap.querySelector<HTMLElement>(
      `.react-flow__node[data-id="${evidenceNodeId}"]`,
    )
    if (!el) return
    const wr = wrap.getBoundingClientRect()
    const nr = el.getBoundingClientRect()
    const POP_W = 360
    const GAP = 12
    const PAD = 10
    let left = nr.right - wr.left + GAP
    if (left + POP_W > wr.width - PAD) {
      left = nr.left - wr.left - POP_W - GAP
    }
    left = Math.max(PAD, Math.min(left, wr.width - POP_W - PAD))
    const maxTop = Math.max(PAD, wr.height - 500 - PAD)
    const top = Math.max(PAD, Math.min(nr.top - wr.top, maxTop))
    setEvidencePos({ left, top })
  }, [evidenceNodeId])

  useEffect(() => {
    if (!evidenceNodeId) {
      setEvidencePos(null)
      return
    }
    const update = () => updateEvidencePos()
    update()
    const first = window.setTimeout(update, 80)
    const second = window.setTimeout(update, 380)
    window.addEventListener('resize', update)
    return () => {
      window.clearTimeout(first)
      window.clearTimeout(second)
      window.removeEventListener('resize', update)
    }
  }, [evidenceNodeId, updateEvidencePos])

  const selectedSubtree = useMemo(
    () =>
      graph && selectedNodeId
        ? collectSubtree(graph, selectedNodeId)
        : null,
    [graph, selectedNodeId],
  )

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

  const openNodeMenu = (
    clientX: number,
    clientY: number,
    nodeId: string,
  ) => {
    const wrap = canvasWrapRef.current
    if (!wrap) return
    const r = wrap.getBoundingClientRect()
    const W = 320
    const H = 300
    const x = Math.max(
      8,
      Math.min(clientX - r.left + 12, r.width - W - 8),
    )
    const y = Math.max(
      8,
      Math.min(clientY - r.top + 12, r.height - H - 8),
    )
    setNodeMenu({ nodeId, x, y })
  }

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
      const inSubtree = selectedSubtree?.nodeIds.has(n.id) ?? false
      const subtreeHasDescendants =
        (selectedSubtree?.nodeIds.size ?? 0) > 1
      const dimmed = focusEdge
        ? !focusNodeIds.has(n.id)
        : goalDerived
          ? !chainNodeIds.has(n.id)
          : selectedSubtree && subtreeHasDescendants
            ? !inSubtree
            : false
      const data: GraphNodeFlow['data'] & { onChangeTarget: () => void } = {
        ...n.data,
        masteryState: mastery[n.id],
        derived: derived[n.id] === true,
        directKnown: mastery[n.id] === 'known' && derived[n.id] !== true,
        chainHighlight: focusEdge
          ? focusNodeIds.has(n.id)
          : goalDerived
            ? chainNodeIds.has(n.id)
            : inSubtree,
        canFetchExpand: canFetchExpandFor(n.data.node),
        expanding: expandingId === n.id,
        onFetchExpand: () => void handleExpandNode(n.id),
        onOpenEvidence: () => setEvidenceNodeId(n.id),
        canExplainExternal: canExplainExternalFor(n.data.node),
        onExplainExternal: () => void handleExpandNode(n.id),
        onChangeTarget: handleBackToPicker,
        figures: graph.figures ?? [],
        showMicroOverlay: microOverlayId === n.id,
        justExpanded: justExpandedId === n.id,
      }
      return {
        ...n,
        selected: n.id === selectedNodeId,
        style: dimmed ? { opacity: 0.35 } : undefined,
        data,
      }
    })
  const displayEdges: Edge[] = allEdges
    .filter((e) => visibleIds.has(e.source) && visibleIds.has(e.target))
    .map((e) => {
      const inSubtree = selectedSubtree?.edgeIds.has(e.id) ?? false
      const touchesSelected =
        selectedNodeId !== null &&
        (e.source === selectedNodeId || e.target === selectedNodeId)
      const active = focusEdge
        ? e.id === focusEdge.id
        : goalDerived
          ? chainEdgeIds.has(e.id)
          : selectedSubtree
            ? inSubtree ||
              (selectedSubtree.edgeIds.size === 0 && touchesSelected)
            : touchesSelected
      const flow: 'active' | 'slow' = active ? 'active' : 'slow'
      const flowDepth =
        active && selectedSubtree
          ? selectedSubtree.edgeDepth.get(e.id)
          : undefined
      const data = { ...(e.data ?? {}), flow, flowDepth }
      if (focusEdge) {
        if (e.id === focusEdge.id) {
          return {
            ...e,
            data,
            zIndex: 5,
            style: {
              ...e.style,
              stroke: '#e8b69c',
              strokeWidth: 2.5,
              strokeDasharray: undefined,
              opacity: 1,
            },
          }
        }
        return { ...e, data, style: { ...e.style, opacity: 0.12 } }
      }
      if (goalDerived) {
        if (chainEdgeIds.has(e.id)) {
          return {
            ...e,
            data,
            zIndex: 4,
            style: {
              ...e.style,
              stroke: '#9fbf73',
              strokeWidth: 2,
              opacity: 1,
            },
          }
        }
        return { ...e, data, style: { ...e.style, opacity: 0.2 } }
      }
      return { ...e, data }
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
        '\n\n## Critical path',
        '\n\n> Goal completed with external knowledge (the source does not cover it)\n\n## Critical path',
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
            Goal reached: {graph.target}
          </p>
          <p className="mt-1 text-xs leading-5 text-mist-300">
            The full derivation is highlighted on the canvas. Open the Derivation tab to review it.
          </p>
          {unackedContradictions > 0 && (
            <p className="mt-1 text-xs text-warning-400">
              {unackedContradictions} contradiction{unackedContradictions === 1 ? '' : 's'} not acknowledged (does not block derivation)
            </p>
          )}
        </div>
      )}
      {showRecovery && (
        <div className="rounded-xl border border-warning-400/40 bg-warning-400/10 p-4">
          <p className="text-sm font-medium leading-5 text-warning-400">
            {goalExpandFailed
              ? 'Could not decompose this run'
              : `This goal has no prerequisite split: ${recoveryReason}`}
          </p>
          {goalExpandFailed && recoveryReason && (
            <p className="mt-1 text-xs text-mist-500">{recoveryReason}</p>
          )}
          {isAtomicGoalDeadEnd && !hasDecomposableOther && (
            <p className="mt-2 text-xs leading-5 text-mist-300">
              Try a different material or write a custom goal.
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
                Retry
              </button>
            )}
            {orderedOtherCandidates.length > 0 && (
              <span className="text-xs text-mist-500">Try another goal:</span>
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
                Custom goal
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
              Back to goal selection
            </button>
          </div>
        </div>
      )}
      {(expandingId || initialStage) && (
        <div className="rounded-lg border border-ink-700 bg-ink-900/60 px-4 py-2 text-sm text-mist-300">
          {initialStage === 'child'
            ? 'Building layer 2…'
            : initialStage === 'goal'
              ? 'Expanding the goal…'
              : 'Expanding prerequisites…'}
        </div>
      )}
      {expandError && !goalExpandFailed && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-danger-400/40 bg-danger-400/10 px-4 py-2 text-sm text-danger-400">
          <span>Expansion failed: {expandError.message}</span>
          <button
            type="button"
            onClick={() => handleRetryExpand(expandError.nodeId)}
            disabled={expandingId !== null}
            className="btn btn-sm btn-danger h-10 shrink-0 md:h-7"
          >
            Retry
          </button>
        </div>
      )}
      <div ref={canvasWrapRef} className="relative min-h-0 flex-1">
        <div
          className={`dark graph-stage absolute inset-0 overflow-hidden rounded-xl border border-ink-800 bg-ink-950 ${
            graphBuild === 'building' ? 'is-building' : ''
          }`}
          data-graph-build={graphBuild}
        >
          <div
            className="pointer-events-none absolute inset-0 z-0 bg-[radial-gradient(ellipse_70%_50%_at_50%_10%,rgb(232_182_156_/_0.05),transparent_70%)]"
            aria-hidden="true"
          />
          <p className="pointer-events-none absolute left-3 top-3 z-10 text-[11px] text-mist-500 md:hidden">
Pinch to zoom · drag to pan
          </p>
          {graph && (
            <div className="pointer-events-auto absolute left-3 top-3 z-20 hidden max-w-[62%] items-center gap-2 rounded-full border border-ink-700 bg-ink-900/85 px-3 py-1.5 shadow-lg backdrop-blur md:flex">
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent-400" />
              <span className="truncate text-xs text-mist-200" title={graph.target}>
                {graph.target}
              </span>
              <span className="badge badge-neutral shrink-0">{graph.lens}</span>
            </div>
          )}
          <div className="pointer-events-none absolute right-3 top-3 z-20 hidden items-center gap-3 rounded-full border border-ink-700 bg-ink-900/80 px-3 py-1.5 text-[10px] text-mist-500 backdrop-blur md:flex">
            <span className="flex items-center gap-1.5">
              <span className="inline-block h-px w-5 bg-mist-500" /> Required
            </span>
            <span className="flex items-center gap-1.5">
              <span className="inline-block h-px w-5 border-t border-dashed border-mist-500" /> Evidence
            </span>
            <span className="flex items-center gap-1.5">
              <span className="inline-block h-px w-5 border-t border-dotted border-danger-400" /> Contradiction
            </span>
          </div>
          {graphBuild === 'building' && (
            <GraphBuildScaffold containerRef={graphScaffoldRef} />
          )}
          {allNodes.length === 0 ? (
            graphBuild === 'building' ? null : (
              <div className="flex h-full items-center justify-center">
                <p className="text-sm text-mist-500">Laying out the graph…</p>
              </div>
            )
          ) : (
            <ReactFlow
              nodes={displayNodes}
              edges={displayEdges}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              fitView
              fitViewOptions={{ padding: 0.22, minZoom: 0.82, maxZoom: 1.1 }}
              onInit={(instance) => {
                rfInstance.current = instance
                requestAnimationFrame(() =>
                  instance.fitView({ padding: 0.22, minZoom: 0.82, maxZoom: 1.1 }),
                )
              }}
              onNodeClick={(event, node) => {
                setSelectedNodeId(node.data.node.id)
                setPanelTab('inspector')
                setFocusEdgeId(null)
                setEvidenceNodeId(null)
                openNodeMenu(
                  event.clientX,
                  event.clientY,
                  node.data.node.id,
                )
              }}
              onNodeContextMenu={(event, node) => {
                event.preventDefault()
                setSelectedNodeId(node.data.node.id)
                setPanelTab('inspector')
                setFocusEdgeId(null)
                setEvidenceNodeId(null)
                openNodeMenu(
                  event.clientX,
                  event.clientY,
                  node.data.node.id,
                )
              }}
              onMoveStart={() => setNodeMenu(null)}
              onPaneClick={() => {
                setSelectedNodeId(null)
                setPanelTab('inspector')
                setFocusEdgeId(null)
                setEvidenceNodeId(null)
                setNodeMenu(null)
              }}
              onMove={() => {
                if (evidenceNodeId) updateEvidencePos()
              }}
              minZoom={0.2}
            >
              <Background gap={20} color="#2b251d" />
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
        {(selectedNode || panelTab === 'derivation') && (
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
          onSetMicro={(nodeId, micro) =>
            setGraph((current) =>
              current
                ? {
                    ...current,
                    nodes: current.nodes.map((n) =>
                      n.id === nodeId ? { ...n, micro } : n,
                    ),
                  }
                : current,
            )
          }
        />
        )}
        {evidencePos && (
            <EvidencePopover
              node={graph.nodes.find((n) => n.id === evidenceNodeId) ?? null}
              left={evidencePos.left}
              top={evidencePos.top}
              onClose={() => setEvidenceNodeId(null)}
            />
          )}

        {nodeMenu &&
          (() => {
            const menuNode = graph.nodes.find(
              (n) => n.id === nodeMenu.nodeId,
            )
            if (!menuNode) return null
            return (
              <NodeActionMenu
                node={menuNode}
                x={nodeMenu.x}
                y={nodeMenu.y}
                live={graphMode === 'live'}
                canExpand={canFetchExpandFor(menuNode)}
                canExplain={canExplainExternalFor(menuNode)}
                hasEvidence={
                  Boolean(menuNode.source) || menuNode.external === true
                }
                expanding={expandingId === menuNode.id}
                onExpand={() => {
                  setNodeMenu(null)
                  void handleExpandNode(menuNode.id)
                }}
                onExplain={() => {
                  setNodeMenu(null)
                  void handleExpandNode(menuNode.id)
                }}
                onEvidence={() => {
                  setNodeMenu(null)
                  setEvidenceNodeId(menuNode.id)
                }}
                onTargetExpand={(focus) => {
                  setNodeMenu(null)
                  void handleExpandNode(menuNode.id, undefined, focus)
                }}
                onClose={() => setNodeMenu(null)}
              />
            )
          })()}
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