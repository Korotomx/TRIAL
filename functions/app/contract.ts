export const NODE_TYPES = [
  'goal', 'claim', 'concept', 'skill', 'evidence',
  'definition', 'example', 'counterexample', 'question', 'external',
] as const
export const EDGE_TYPES = [
  'requires', 'supports', 'contradicts', 'defines',
  'exemplifies', 'assumes', 'derives', 'precedes', 'thematic',
] as const
export const STATUSES = [
  'structured', 'atomic_definition', 'atomic_fact', 'atomic_skill',
  'ill_structured', 'contested', 'insufficient_source', 'unknown',
] as const
export const LENSES = ['argument', 'concept', 'method', 'chronology', 'theme', 'critique'] as const
export const TARGET_TYPES = ['conclusion', 'method', 'concept', 'section'] as const
export const TARGET_KINDS = ['mechanism', 'claim', 'comparison', 'definition', 'fact', 'phenomenon', 'question'] as const

export type NodeType = (typeof NODE_TYPES)[number]
export type EdgeType = (typeof EDGE_TYPES)[number]
export type DecompositionStatus = (typeof STATUSES)[number]
export type Lens = (typeof LENSES)[number]
export type TargetType = (typeof TARGET_TYPES)[number]
export type TargetKind = (typeof TARGET_KINDS)[number]

export type ExpandMode = 'children' | 'plan'
export const LENS_BY_TARGET_TYPE: Record<TargetType, Lens> = {
  conclusion: 'concept', method: 'method', concept: 'concept', section: 'argument',
}

export const MAX_TARGET_CHARS = 500
export const MAX_TITLE_CHARS = 200
export const MAX_ID_CHARS = 200
export const MAX_FOCUS_CHARS = 200
export const MAX_CANDIDATES = 3
export const MAX_FIGURES = 12
export const MAX_CAPTION_CHARS = 300
export const MAX_FIGURE_ID_CHARS = 50
export const PREFERRED_CHILDREN = 3
export const MAX_CHILDREN = 5
export const INITIAL_NODE_CAP = 20
export const INITIAL_DEPTH = 3
export const MAX_TOP_UPS = 2
export const MAX_PAPER_CHARS = 400_000
export const MAX_FIELD_CHARS = 1_000
export const EXTERNAL_KINDS = ['paper', 'blog', 'textbook', 'docs'] as const
export const EXTERNAL_TRUSTS = ['high', 'medium', 'low'] as const
export const MAX_EXTERNAL_CHILDREN = 3
export const MAX_EXTERNAL_TOTAL = 12
export const MAX_EXTERNAL_DEPTH = 2
export const MAX_USED_HINT = 10_000
export const MAX_DEPTH_HINT = 100
export const MAX_PLAN_KEY_CHARS = 20
export const FRAME_SLOTS = ['defines', 'supports', 'derives'] as const
export type FrameSlot = (typeof FRAME_SLOTS)[number]
export const FRAME_LABELS: Record<FrameSlot, string> = {
  defines: '是什么', supports: '为什么', derives: '怎么实现',
}
export const MAX_EXTERNAL_REFS = 3

export const MAX_SUGGESTIONS = 3
export const MAX_QUESTION_CHARS = 200
export const MAX_REASON_CHARS = 300
export const MAX_TARGET_DETAIL_CHARS = 120
export const MAX_REF_CHARS = 200
export const MAX_URL_CHARS = 500
export const MAX_MICRO_CAPTION = 200
export const MAX_BULLET_CHARS = 80
export const MAX_SVG_CHARS = 6000
export const SUPPORT_VALUES = ['yes', 'partial', 'no', 'unchecked'] as const

export const DEAD_END_STATUSES: ReadonlySet<DecompositionStatus> = new Set([
  'atomic_definition', 'atomic_fact', 'atomic_skill', 'unknown', 'insufficient_source',
])

export function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0
}

export function isConfidence(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1
}

export function includes<T extends string>(list: readonly T[], v: unknown): v is T {
  return typeof v === 'string' && (list as readonly string[]).includes(v)
}

export function withinLimit(v: unknown, max: number): v is string {
  return typeof v === 'string' && v.trim().length > 0 && v.length <= max
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

export function validNodeText(node: Record<string, unknown>): node is Record<string, unknown> & {
  title: string; oneLine: string; whyNeeded: string
} {
  return withinLimit(node.title, MAX_TITLE_CHARS) &&
    withinLimit(node.oneLine, MAX_FIELD_CHARS) && withinLimit(node.whyNeeded, MAX_FIELD_CHARS)
}

export interface ErrorResponse {
  ok: false
  error: string
}

export interface FigureRef {
  id: string
  url: string
  caption: string
}

export interface MicroData {
  kind: 'figure' | 'svg' | 'template'
  figureId?: string
  caption: string
  bullets: string[]
  svg?: string
}

export interface ExternalSource {
  title: string
  url: string
  kind: (typeof EXTERNAL_KINDS)[number]
  trust: (typeof EXTERNAL_TRUSTS)[number]
  trustReason: string
  reachable?: boolean
  status?: number
  checkedAt?: string
}

export interface GraphEdge {
  id: string
  from: string
  to: string
  type: EdgeType
  warrant: string
  confidence: number
  required: boolean
  frame?: boolean
}

export type ParentRelation = Pick<GraphEdge, 'type' | 'required' | 'warrant'>

export function isParentRelation(value: unknown): value is ParentRelation & Record<string, unknown> {
  return isRecord(value) && includes(EDGE_TYPES, value.type) &&
    typeof value.required === 'boolean' && isNonEmptyString(value.warrant)
}

type Relation = Pick<GraphEdge, 'type' | 'required' | 'frame'>
type Frameable = { frame?: boolean } | undefined

export function isFrameRelation(edge: Relation, from?: Frameable, to?: Frameable): boolean {
  return edge.frame === true || from?.frame === true || to?.frame === true
}

export function isFreeEdge(edge: Relation, from?: Frameable, to?: Frameable): boolean {
  return isFrameRelation(edge, from, to) || edge.type === 'supports' || edge.type === 'contradicts' ||
    edge.type === 'exemplifies' || edge.type === 'thematic' ||
    (edge.type !== 'requires' && !edge.required)
}

export function isPrerequisiteEdge(edge: Relation, from?: Frameable, to?: Frameable): boolean {
  return !isFreeEdge(edge, from, to)
}

export function isDerivationEdge(edge: Relation, from?: Frameable, to?: Frameable): boolean {
  return !isFrameRelation(edge, from, to) && (edge.type === 'requires' || edge.type === 'supports')
}

export function isGraphEdge(edge: unknown): edge is GraphEdge {
  return isParentRelation(edge) && withinLimit(edge.id, MAX_ID_CHARS) &&
    isNonEmptyString(edge.from) && isNonEmptyString(edge.to) && isConfidence(edge.confidence) &&
    (edge.frame === undefined || typeof edge.frame === 'boolean')
}

export interface FigureCaptionInput {
  id: string
  caption: string
}

export interface TargetCandidate {
  title: string
  gloss: string
  type: TargetType
  kind: TargetKind
  decomposable: boolean
  decomposeReason: string
  reason: string
  confidence: number
  lens: Lens
}

export interface TargetsResponse {
  ok: true
  candidates: TargetCandidate[]
  recommended: number
  note?: string
}

export interface ExpandInput {
  target: string
  node: {
    id: string
    title: string
    oneLine: string
    whyNeeded: string
    type: NodeType
    status: DecompositionStatus
  }
  lens: Lens
  mode?: ExpandMode
  maxChildren?: number
  paperText: string
  allowExternal?: boolean
  externalUsed?: number
  externalDepth?: number
  figureCaptions?: FigureCaptionInput[]
  focus?: string
}

export interface ExpandChild {
  id: string
  title: string
  type: NodeType
  oneLine: string
  whyNeeded: string
  source: {
    section: string
    quote: string
    verified?: boolean
    support?: (typeof SUPPORT_VALUES)[number]
    supportReason?: string
  } | null
  external?: boolean
  sourceNote?: string
  externalSources?: ExternalSource[]
  illustrative?: boolean
  micro?: MicroData
  main?: boolean
  frame?: boolean
  frameSlot?: FrameSlot
  verified?: boolean
  support?: 'unchecked'
  confidence: number
}

export interface ExpandResponse {
  ok: true
  parentId: string
  status: DecompositionStatus
  children: ExpandChild[]
  edges: GraphEdge[]
  stopReason?: string
  lenses?: Lens[]
  questions?: string[]
  externalOnly?: boolean
  externalFallback?: 'empty'
  externalDropped: number
  verification: VerificationSummary
}

export interface VerificationSummary {
  /** All original candidates checked before allocation, excluding explanation frames. */
  checked: number
  substringDropped: number
  semanticDropped: number
  partial: number
  unchecked: number
  external: number
  externalRefs: number
  /** Discarded external nodes plus independently discarded references. */
  externalDropped: number
  droppedExternalNodes: number
  droppedRefs: number
  /** Nodes excluded by any budget, including external nodes counted above. */
  budgetSkipped: number
}

export function isVerificationSummary(v: unknown): v is VerificationSummary {
  return isRecord(v) && isCount(v.droppedExternalNodes) && isCount(v.droppedRefs) &&
    [v.checked, v.substringDropped, v.semanticDropped, v.partial, v.unchecked,
      v.external, v.externalRefs, v.externalDropped, v.budgetSkipped].every(isCount) &&
    v.externalDropped === v.droppedExternalNodes + v.droppedRefs
}

export function verifiedSides(parent: string, children: ExpandChild[], edges: GraphEdge[]) {
  const verified = new Set(children.filter(c => c.source?.verified && !c.frame).map(c => c.id))
  return new Set(edges.filter(e => e.to === parent && verified.has(e.from) &&
    (e.type === 'supports' || e.type === 'contradicts')).map(e => e.type))
}

export function isMicroData(m: unknown): m is MicroData {
  if (!isRecord(m) || !withinLimit(m.caption, MAX_MICRO_CAPTION) ||
      !Array.isArray(m.bullets) || m.bullets.length < 2 || m.bullets.length > 3 ||
      !m.bullets.every(b => withinLimit(b, MAX_BULLET_CHARS))) return false
  if (m.kind === 'figure') return withinLimit(m.figureId, MAX_FIGURE_ID_CHARS)
  if (m.kind === 'template') return true
  return m.kind === 'svg' && withinLimit(m.svg, MAX_SVG_CHARS) &&
    m.svg.trimStart().startsWith('<svg') && /\bviewBox\s*=/.test(m.svg) &&
    !/<script\b|<foreignObject\b|\bon[a-z]+\s*=|href\s*=\s*["']https?:|xlink:href/i.test(m.svg)
}

export function isExternalSource(ref: unknown): ref is ExternalSource {
  return isRecord(ref) && withinLimit(ref.title, MAX_REF_CHARS) &&
    withinLimit(ref.url, MAX_URL_CHARS) && /^https?:\/\/[^\s/]+/i.test(ref.url) &&
    includes(EXTERNAL_KINDS, ref.kind) && includes(EXTERNAL_TRUSTS, ref.trust) &&
    withinLimit(ref.trustReason, MAX_REF_CHARS) &&
    (ref.reachable === undefined || typeof ref.reachable === 'boolean') &&
    (ref.status === undefined || isCount(ref.status)) &&
    (ref.checkedAt === undefined || isNonEmptyString(ref.checkedAt))
}

export function isExpandChild(c: unknown): c is ExpandChild {
  if (!isRecord(c) || !withinLimit(c.id, MAX_ID_CHARS) || !validNodeText(c) ||
      !includes(NODE_TYPES, c.type) || c.type === 'goal' || !isConfidence(c.confidence) ||
      ![c.main, c.frame, c.illustrative, c.external].every(v => v === undefined || typeof v === 'boolean') ||
      (c.micro !== undefined && !isMicroData(c.micro))) return false
  if (c.frameSlot !== undefined && (!c.frame || !includes(FRAME_SLOTS, c.frameSlot))) return false
  if (c.external) {
    return c.source === null && withinLimit(c.sourceNote, MAX_REF_CHARS) &&
      (c.verified === undefined || c.verified === false) &&
      (c.support === undefined || c.support === 'unchecked') &&
      (c.externalSources === undefined || (Array.isArray(c.externalSources) &&
        c.externalSources.length <= MAX_EXTERNAL_REFS && c.externalSources.every(isExternalSource)))
  }
  const s = c.source
  return c.sourceNote === undefined && c.externalSources === undefined &&
    c.verified === undefined && c.support === undefined &&
    isRecord(s) && typeof s.section === 'string' && isNonEmptyString(s.quote) &&
    (s.verified === undefined || typeof s.verified === 'boolean') &&
    (s.support === undefined || includes(SUPPORT_VALUES, s.support)) &&
    (s.supportReason === undefined || typeof s.supportReason === 'string')
}
