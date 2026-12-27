import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  Background,
  Controls,
  MiniMap,
  ReactFlow,
  type Edge,
  type ReactFlowInstance,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { DEAD_END_STATUSES } from '../../functions/app/contract.ts'
import { createLearningController, withdrawalOptions } from '../graph/learningState'
import type { Outcome } from '../state/controller'
import { availableActions } from '../state/availableActions'
import { layoutGraph, type GraphNodeFlow } from '../graph/layout'
import { stateFixtureGraph } from '../graph/stateFixtures'
import {
  computeMainlineIds,
  computeNeededIds,
} from '../graph/visibility'
import type {
  DecompositionStatus,
  GraphData,
  GraphNode,
  Lens,
} from '../types/graph'
import {
  apiErrorMessage,
  explanations,
  explanationMarkdown,
  includeContext,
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
import { workspaces, type ResumedWorkspace } from '../lib/persistence'
import type { WorkspaceSession } from '../state/repository'
import { selectFrontier } from '../graph/frontier'
import { PlanSwitch, StudyPlan, type PlanView, type StudyPlanProps } from './StudyPlan'
import { getFinalChain } from '../graph/derivation'
import GraphNodeCard from './GraphNode'
import RoutedEdge from './RoutedEdge'
import Inspector, { MasteryButtons } from './Inspector'
import DerivationPanel from './DerivationPanel'
import EvidenceDrawer, { EvidencePopover } from './EvidenceDrawer'
import NodeActionMenu from './NodeActionMenu'
import DetailBar from './DetailBar'
import TargetPicker, { StorageNotice } from './TargetPicker'

const nodeTypes = { graphNode: GraphNodeCard }
const edgeTypes = { routedEdge: RoutedEdge }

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

export default function Canvas() {
  const [controller] = useState(() => createLearningController(
    { expandNode, fetchFigures },
    (outcome, intent) => commitOutcome(outcome, intent.parent, intent.explain),
    count => showToast(count === null
      ? 'Figure fetch failed. Using model-generated diagrams.'
      : count ? `Fetched ${count} figure${count === 1 ? '' : 's'}`
        : 'No figures found. Using model-generated diagrams.'),
  ))
  const workspace = useSyncExternalStore(controller.subscribe, controller.getSnapshot)
  const {
    graph, mode: graphMode, strict: strictSource, mastery, derived, edgeChecks,
    contradictionAcks, operation, report, initial, present,
  } = workspace
  const busy = operation.status !== 'idle' && operation.status !== 'failed'
  const expandError = operation.status === 'failed'
    ? { nodeId: operation.intent.parent, message: apiErrorMessage(operation.error) } : null
  const failedId = expandError?.nodeId
  const failedIds = useMemo(() => failedId ? new Set([failedId]) : undefined, [failedId])
  const [view, setView] = useState<PlanView>(workspaces.readView)
  const plan = useMemo(() => graph && view === 'plan'
    ? selectFrontier(graph, { mastery, derived, edgeChecks, contradictionAcks, failedIds })
    : null, [graph, view, mastery, derived, edgeChecks, contradictionAcks, failedIds])
  const [merge, setMerge] = useState<StudyPlanProps['merge']>()
  const planContainer = useRef<HTMLDivElement>(null)
  const planScroll = useRef(0)
  const [session, setSession] = useState<WorkspaceSession | null>(null)
  const [paperText, setPaperText] = useState(defaultPaperText)
  const [targetCandidates, setTargetCandidates] = useState<TargetCandidate[]>([])
  const [selectedCandidateIndex, setSelectedCandidateIndex] = useState(0)
  const [emptyExpandIds, setEmptyExpandIds] = useState<Set<string>>(new Set())
  const [refineLens, setRefineLens] = useState<Record<string, Lens>>({})
  const [toast, setToast] = useState<{ key: number; message: string } | null>(
    null,
  )
  const [microOverlayId, setMicroOverlayId] = useState<string | null>(null)
  const microTimerRef = useRef<number | null>(null)
  const [justExpandedId, setJustExpandedId] = useState<string | null>(null)
  const justExpandedTimerRef = useRef<number | null>(null)
  const focusAfterLayout = useRef<string[]>([])
  const [revealedId, setRevealedId] = useState<string | null>(null)

  useEffect(() => {
    const unbind = workspaces.bindPageHide()
    return () => {
      unbind()
      workspaces.flush()
      controller.leave()
      if (microTimerRef.current !== null) window.clearTimeout(microTimerRef.current)
      if (justExpandedTimerRef.current !== null) window.clearTimeout(justExpandedTimerRef.current)
    }
  }, [controller])

  const [allNodes, setAllNodes] = useState<GraphNodeFlow[]>([])
  const [allEdges, setAllEdges] = useState<Edge[]>([])
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [evidenceNodeId, setEvidenceNodeId] = useState<string | null>(null)
  const [evidencePos, setEvidencePos] = useState<{ left: number; top: number } | null>(null)
  const [nodeMenu, setNodeMenu] = useState<{ nodeId: string; x: number; y: number } | null>(null)
  const canvasWrapRef = useRef<HTMLDivElement | null>(null)
  const [onlyMainline, setOnlyMainline] = useState(false)
  const [panelTab, setPanelTab] = useState<'inspector' | 'derivation'>(
    'inspector',
  )
  const [focusEdgeId, setFocusEdgeId] = useState<string | null>(null)
  const rfInstance = useRef<ReactFlowInstance<GraphNodeFlow, Edge> | null>(null)

  const neededIds = useMemo(
    () =>
      graph
        ? includeContext(graph, computeNeededIds(graph, mastery, derived), mastery)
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
            !scope || scope.has(id) || mastery[id] === 'skip' || id === revealedId,
        ),
    )
  }, [graph, mastery, onlyMainline, revealedId])

  useLayoutEffect(() => {
    if (view === 'plan' && planContainer.current) planContainer.current.scrollTop = planScroll.current
  }, [view, session])

  function fitLayout(nodes: GraphNodeFlow[]) {
    const flow = rfInstance.current
    if (!flow) return // onInit handles the first layout after Graph mounts.
    const focus = nodes.filter(n => focusAfterLayout.current.includes(n.id))
    focusAfterLayout.current = []
    void flow.fitView(focus.length
      ? { nodes: focus, duration: 300, padding: 0.55, minZoom: 0.9, maxZoom: 1.2 }
      : { padding: 0.22, minZoom: 0.82, maxZoom: 1.1 })
  }

  useEffect(() => {
    if (!graph || view !== 'graph') return
    let cancelled = false
    layoutGraph(graph).then(result => {
      if (cancelled) return
      setAllNodes(result.nodes)
      setAllEdges(result.edges)
      const flow = rfInstance.current
      if (flow) requestAnimationFrame(() => {
        if (!cancelled && flow === rfInstance.current) fitLayout(result.nodes)
      })
    })
    return () => { cancelled = true }
  }, [graph, view])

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
    setView('graph')
    controller.open(stateFixtureGraph, defaultPaperText, false, 'sample')
  }, [controller])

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
      const y = Math.max(8, Math.min(nr.top - wr.top, wr.height - 468))
      setNodeMenu({ nodeId: menu, x, y })
    }
    const timer = window.setTimeout(find, 450)
    return () => window.clearTimeout(timer)
  }, [graph])

  useEffect(() => {
    if (!graph) return
    const goal = graph.nodes.find((n) => n.type === 'goal')
    if (goal && derived[goal.id] === true) setFocusEdgeId(null)
  }, [graph, derived])

  // Queue the immutable checkpoint immediately. The repository owns the 600ms timer.
  useLayoutEffect(() => {
    if (!session || !initial || !present.graph) return
    session.schedule({
      graphMode, paperText, initial, present: { ...present, graph: present.graph },
      strictSource, onlyMainline,
    })
  }, [session, graphMode, paperText, initial, present, strictSource, onlyMainline])

  function showToast(message: string) {
    setToast({ key: Date.now(), message })
  }

  function commitOutcome(outcome: Outcome, nodeId: string, externalExplain = false) {
    setMerge({
      added: outcome.added.length, reused: outcome.reused.length,
      changed: outcome.changedEdges.length, pruned: outcome.pruned,
    })
    if (outcome.childrenCount) {
      setEmptyExpandIds(prev => {
        const next = new Set(prev)
        next.delete(nodeId)
        return next
      })
    }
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
    if (outcome.added.length && rfInstance.current) {
      focusAfterLayout.current = outcome.added.map(n => n.id)
    }
    const explainFailed =
      externalExplain &&
      (outcome.childrenCount === 0 || outcome.externalFallback === 'empty')
    if (outcome.childrenCount && !outcome.added.length) {
      showToast(outcome.changedEdges.length ? 'Updated existing evidence' : 'Reused existing prerequisites')
    } else if (outcome.added.length === 0) {
      if (outcome.status === 'structured' && !explainFailed) {
        setEmptyExpandIds((prev) => new Set(prev).add(nodeId))
      }
      showToast(explainFailed ? 'No external explanation this time' : 'No prerequisites found')
    } else if (outcome.added.every(n => n.frame)) {
      showToast('Added an explanation frame')
    } else {
      showToast(`Added ${outcome.added.length} prerequisite${outcome.added.length === 1 ? '' : 's'}`)
    }
  }

  const handleExpandNode = (id: string, lens?: Lens, focus?: string) => {
    if (controller.expand(id, { lens, focus }) === 'busy') showToast('Expansion in progress…')
  }

  const handleRefineLens = (id: string, lens: Lens) => {
    setRefineLens((prev) => ({ ...prev, [id]: lens }))
    handleExpandNode(id, lens)
  }

  const clearTransient = () => {
    if (microTimerRef.current !== null) window.clearTimeout(microTimerRef.current)
    if (justExpandedTimerRef.current !== null) window.clearTimeout(justExpandedTimerRef.current)
    focusAfterLayout.current = []
    setMerge(undefined)
    setRevealedId(null)
    setMicroOverlayId(null)
    setJustExpandedId(null)
    setNodeMenu(null)
    setFocusEdgeId(null)
    setEvidenceNodeId(null)
    setEmptyExpandIds(new Set())
    setRefineLens({})
    setToast(null)
  }

  const changeWorkspace = (text: string, next: WorkspaceSession | null = workspaces.create()) => {
    workspaces.flush()
    setSession(next)
    planScroll.current = 0
    rfInstance.current = null
    if (next) setView(workspaces.readView())
    clearTransient()
    setAllNodes([])
    setAllEdges([])
    setPanelTab('inspector')
    setSelectedNodeId(null)
    setOnlyMainline(false)
    setTargetCandidates([])
    setSelectedCandidateIndex(0)
    setPaperText(text)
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
    changeWorkspace(text)
    setTargetCandidates(candidates)
    setSelectedCandidateIndex(index)
    void controller.start(nextGraph, text, strictSource, arxivUrl)
  }

  const handleSwitchCandidate = (candidate: TargetCandidate, index: number) => {
    if (graphMode !== 'live') return
    changeWorkspace(paperText)
    setTargetCandidates(targetCandidates)
    setSelectedCandidateIndex(index)
    void controller.start({
      nodes: [buildGoalNode(candidate)], edges: [], target: candidate.title,
      lens: candidate.lens, figures: graph?.figures ?? [],
    }, paperText, strictSource)
  }

  const handleBackToPicker = () => {
    changeWorkspace(defaultPaperText, null)
    controller.leave()
  }

  const handleLoadSample = (nextGraph: GraphData) => {
    changeWorkspace(defaultPaperText)
    controller.open(nextGraph, defaultPaperText, false, 'sample')
  }

  const handleResume = ({ session, snapshot }: ResumedWorkspace) => {
    changeWorkspace(snapshot.paperText, session)
    controller.open(snapshot.present.graph, snapshot.paperText, snapshot.strictSource, snapshot.graphMode, snapshot)
    setOnlyMainline(snapshot.onlyMainline)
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

  const actionsFor = (id: string) => availableActions(workspace, id)

  const handleView = (requested: PlanView, id?: string) => {
    const next = id ? 'graph' : requested
    if (view === next && !id) return
    if (planContainer.current) planScroll.current = planContainer.current.scrollTop
    setNodeMenu(null)
    setEvidenceNodeId(null)
    setFocusEdgeId(null)
    setRevealedId(id ?? null)
    if (id) {
      setSelectedNodeId(id)
      setPanelTab('inspector')
      focusAfterLayout.current = [id]
    }
    if (next === 'plan') {
      rfInstance.current = null
      focusAfterLayout.current = []
      setAllNodes([])
      setAllEdges([])
    }
    setView(next)
    if (!id) workspaces.saveView(next)
  }

  const setChecked = (field: 'edgeChecks' | 'contradictionAcks', id: string, value: boolean) => {
    if (!!controller.getSnapshot()[field][id] !== value) controller.toggle(field, id)
  }

  const openNodeMenu = (
    clientX: number,
    clientY: number,
    nodeId: string,
  ) => {
    const wrap = canvasWrapRef.current
    if (!wrap) return
    const r = wrap.getBoundingClientRect()
    const W = 320
    const H = 460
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
  const goalNode = graph.nodes.find((n) => n.type === 'goal') ?? null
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
      const actions = actionsFor(n.id)
      const node = graph.nodes.find(item => item.id === n.id)!
      const data: GraphNodeFlow['data'] & { onChangeTarget: () => void } = {
        ...n.data,
        node,
        masteryState: mastery[n.id],
        derived: derived[n.id] === true,
        directKnown: mastery[n.id] === 'known' && derived[n.id] !== true,
        chainHighlight: focusEdge
          ? focusNodeIds.has(n.id)
          : goalDerived
            ? chainNodeIds.has(n.id)
            : inSubtree,
        expanding: actions.expanding || (!!node.externalExplainError && !actions.canExplain),
        onFetchExpand: () => void handleExpandNode(n.id),
        onOpenEvidence: () => setEvidenceNodeId(n.id),
        onExplainExternal: () => void handleExpandNode(n.id),
        onChangeTarget: handleBackToPicker,
        figures: graph.figures ?? [],
        showMicroOverlay: microOverlayId === n.id,
        justExpanded: justExpandedId === n.id,
      }
      return {
        ...n,
        selected: n.id === selectedNodeId,
        style: dimmed || !neededIds.has(n.id) || mastery[n.id] === 'skip' ? { opacity: 0.35 } : undefined,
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

  const masteryButtons = (node: GraphNode) => (
    <MasteryButtons
      key={JSON.stringify([node.id, mastery[node.id], derived[node.id]])}
      node={node}
      graph={graph}
      value={mastery[node.id]}
      derived={!!derived[node.id]}
      steps={mastery[node.id] === 'known' ? withdrawalOptions(workspace, node.id) : []}
      onMark={(value, step) => {
        controller.mark(node.id, value, step)
        setNodeMenu(null)
      }}
    />
  )
  const handleToggleCheck = (id: string) => controller.toggle('edgeChecks', id)
  const handleToggleContradiction = (id: string) => controller.toggle('contradictionAcks', id)

  const handleChildUnknown = (id: string) => {
    if (!withdrawalOptions(workspace, id).length) controller.mark(id, 'unknown')
    else showToast('Choose the step to withdraw in the inspector.')
    if (!visibleIds.has(id)) setOnlyMainline(false)
    setPanelTab('inspector')
    setSelectedNodeId(id)
    setFocusEdgeId(null)
  }

  const handleTabChange = (tab: 'inspector' | 'derivation') => {
    setPanelTab(tab)
    if (tab === 'inspector') setFocusEdgeId(null)
  }

  const handleUndo = () => {
    controller.undo()
    clearTransient()
  }

  const handleReset = () => {
    controller.reset()
    clearTransient()
  }

  const knownCount = Object.values(mastery).filter((m) => m === 'known').length
  const skipCount = Object.values(mastery).filter((m) => m === 'skip').length

  const handleExport = () => {
    let markdown = buildLearningPlanMarkdown(
      graph,
      mastery,
      derived,
      edgeChecks,
      contradictionAcks,
      failedIds,
    )
    if (goalNode?.externalOnly) {
      markdown = markdown.replace(
        '\n\n## Critical path',
        '\n\n> Goal completed with external knowledge (the source does not cover it)\n\n## Critical path',
      )
    }
    downloadMarkdown(planFilename(graph.target), markdown + explanationMarkdown(graph))
  }

  const status = operation.status === 'fetchingFigures' ? 'Fetching arXiv figures…'
    : operation.status === 'planning' ? 'Expanding the goal…'
    : operation.status === 'toppingUp' ? 'Building prerequisite layers…'
    : operation.status === 'expanding' ? 'Expanding prerequisites…'
    : report ? `Initial plan · ${report.depth} layer${report.depth === 1 ? '' : 's'} · ${{
      depth: 'Target depth reached', attempts: 'Top-up limit reached', budget: 'Node budget reached',
      no_eligible: 'No eligible prerequisites', failed: 'Expansion failed', interrupted: 'Build interrupted',
    }[report.reason]}` : undefined
  const frames = explanations(graph)
  const unverified = graph.nodes.filter(n => n.status === 'contested' && n.stopReason)
  const goalDeadEnd =
    graphMode === 'live' &&
    goalNode !== null &&
    goalNode.childrenLoaded &&
    DEAD_END_STATUSES.has(goalNode.status)
  const goalExpandFailed =
    !!expandError && expandError.nodeId === goalNode?.id && graph.nodes.length === 1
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
    <div className="workspace flex h-full min-w-0 flex-col gap-2 [overflow-wrap:anywhere]">
      <StorageNotice />
      {view === 'graph' && <PlanSwitch view="graph" onView={handleView} />}
      {view === 'graph' && unverified.map(node => (
        <p key={node.id} className="text-xs text-warning-400">{node.title} · {node.stopReason}</p>
      ))}
      {view === 'graph' && frames.length > 0 && (
        <details className="max-h-40 overflow-auto rounded-xl border border-ink-700 p-3 text-xs text-mist-300">
          <summary className="cursor-pointer font-medium">解释框架（{frames.length}）</summary>
          {frames.map(({ child, parent, edge, label }) => (
            <p key={edge.id} className="mt-2 leading-5">
              <strong>{parent.title} · {label}</strong>　{child.title} · {child.oneLine}
              {child.external && '（外部，未核验）'}
            </p>
          ))}
        </details>
      )}
      {view === 'graph' && goalDerived && (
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
        <div className="max-h-[25vh] overflow-y-auto rounded-xl border border-warning-400/40 bg-warning-400/10 p-4">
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
                onClick={() => controller.retry()}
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
                onClick={() => handleSwitchCandidate(candidate, index)}
                className="btn btn-sm btn-secondary h-auto min-h-10 max-w-full whitespace-normal py-2 md:min-h-7"
              >
                {candidate.title}
              </button>
            ))}
            {isAtomicGoalDeadEnd && !hasDecomposableOther && (
              <button
                type="button"
                onClick={handleBackToPicker}
                className="btn btn-sm btn-secondary ml-auto h-10 md:h-7"
              >
                Custom goal
              </button>
            )}
            <button
              type="button"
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
      {(!showRecovery || (view === 'graph' && status)) && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-ink-700 bg-ink-900/60 px-4 py-2 text-sm text-mist-300">
          {view === 'graph' && status && <span role="status">{status}</span>}
          {!showRecovery && (
            <>
              {otherCandidates.length > 0 && (
                <select
                  aria-label="Change goal"
                  className="field ml-auto h-7 max-w-48 text-xs"
                  value={selectedCandidateIndex}
                  onChange={event => {
                    const index = Number(event.target.value)
                    handleSwitchCandidate(targetCandidates[index], index)
                  }}
                >
                  {targetCandidates.map((candidate, index) => (
                    <option key={index} value={index}>{candidate.title}</option>
                  ))}
                </select>
              )}
              <button type="button" onClick={handleBackToPicker} className="btn btn-sm btn-ghost">
                Back to goal selection
              </button>
            </>
          )}
        </div>
      )}
      {expandError && !goalExpandFailed && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-danger-400/40 bg-danger-400/10 px-4 py-2 text-sm text-danger-400">
          <span>Expansion failed: {expandError.message}</span>
          <button
            type="button"
            onClick={() => controller.retry()}
            className="btn btn-sm btn-danger h-10 shrink-0 md:h-7"
          >
            Retry
          </button>
        </div>
      )}
      {plan ? (
        <div key={session?.key} ref={planContainer} className="min-h-0 min-w-0 flex-1 overflow-y-auto">
          <StudyPlan
            plan={plan}
            actionsFor={actionsFor}
            onView={handleView}
            withdrawalSteps={id => withdrawalOptions(controller.getSnapshot(), id)}
            onMastery={controller.mark}
            onExpand={handleExpandNode}
            onExplain={handleExpandNode}
            drafts={workspace.drafts}
            onDraft={controller.draft}
            onAsk={controller.ask}
            onRetry={id => {
              if (availableActions(controller.getSnapshot(), id).canRetry) void controller.retry()
            }}
            onCheck={(id, checked) => setChecked('edgeChecks', id, checked)}
            onAcknowledge={(id, checked) => setChecked('contradictionAcks', id, checked)}
            status={[status, expandError?.message].filter(Boolean).join(' · ')}
            merge={merge}
          />
        </div>
      ) : <div ref={canvasWrapRef} className="relative min-h-0 flex-1">
        <div className="dark absolute inset-0 overflow-hidden rounded-xl border border-ink-800 bg-ink-950">
          <div
            className="pointer-events-none absolute inset-0 z-0 bg-[radial-gradient(ellipse_70%_50%_at_50%_10%,rgb(232_182_156_/_0.05),transparent_70%)]"
            aria-hidden="true"
          />
          <p className="pointer-events-none absolute left-3 top-3 z-10 text-[11px] text-mist-500 md:hidden">
Pinch to zoom · drag to pan
          </p>
          <div className="pointer-events-auto absolute left-3 top-3 z-20 hidden max-w-[62%] items-center gap-2 rounded-full border border-ink-700 bg-ink-900/85 px-3 py-1.5 shadow-lg backdrop-blur md:flex">
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent-400" />
            <span className="truncate text-xs text-mist-200" title={graph.target}>
              {graph.target}
            </span>
            <span className="badge badge-neutral shrink-0">{graph.lens}</span>
          </div>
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
          {allNodes.length === 0 ? (
            <div className="flex h-full items-center justify-center">
              <p className="text-sm text-mist-500">Laying out the graph…</p>
            </div>
          ) : (
            <ReactFlow
              nodes={displayNodes}
              edges={displayEdges}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              onInit={(instance) => {
                rfInstance.current = instance
                requestAnimationFrame(() => {
                  if (instance === rfInstance.current) fitLayout(displayNodes)
                })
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
              onRecover={id => controller.mark(id, 'unknown')}
              onFocusStep={setFocusEdgeId}
            />
          }
          onClose={() => setSelectedNodeId(null)}
          masteryButtons={selectedNode && masteryButtons(selectedNode)}
          actions={actionsFor(selectedNode?.id ?? '')}
          expandError={
            selectedNode && expandError?.nodeId === selectedNode.id
              ? expandError.message
              : null
          }
          emptyExpand={selectedNode ? emptyExpandIds.has(selectedNode.id) : false}
          onFetchExpand={() => selectedNode && handleExpandNode(selectedNode.id)}
          onRetry={() => controller.retry()}
          onRefineLens={(lens) =>
            selectedNode && handleRefineLens(selectedNode.id, lens)
          }
          selectedLens={selectedNode ? refineLens[selectedNode.id] ?? null : null}
          onOpenEvidence={() =>
            selectedNode && setEvidenceNodeId(selectedNode.id)
          }
          onExplainExternal={() =>
            selectedNode && void handleExpandNode(selectedNode.id)
          }
          onChangeTarget={handleBackToPicker}
          onSetMicro={controller.setMicro}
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
                actions={actionsFor(menuNode.id)}
                masteryButtons={masteryButtons(menuNode)}
                focus={workspace.drafts[menuNode.id] ?? ''}
                setFocus={value => controller.draft(menuNode.id, value)}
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
      </div>}
      <DetailBar
        onlyMainline={onlyMainline}
        onOnlyMainlineChange={setOnlyMainline}
        strictSource={strictSource}
        onStrictSourceChange={controller.setStrict}
        knownCount={knownCount}
        skipCount={skipCount}
        visibleCount={visibleIds.size}
        canUndo={workspace.canUndo || busy}
        onUndo={handleUndo}
        onReset={handleReset}
        canExport
        onExport={handleExport}
        onOpenDerivation={() => {
          handleView('graph')
          handleTabChange('derivation')
        }}
      />
    </div>
  )
}