export type NodeType =
  | 'goal' | 'claim' | 'concept' | 'skill'
  | 'evidence' | 'definition' | 'example'
  | 'counterexample' | 'question' | 'external'

export type EdgeType =
  | 'requires' | 'supports' | 'contradicts' | 'defines'
  | 'exemplifies' | 'assumes' | 'derives' | 'precedes' | 'thematic'

export type DecompositionStatus =
  | 'structured' | 'atomic_definition' | 'atomic_fact'
  | 'atomic_skill' | 'ill_structured' | 'contested'
  | 'insufficient_source' | 'unknown'

export type Lens = 'argument' | 'concept' | 'method' | 'chronology' | 'theme' | 'critique'

export interface SourceSpan {
  docId: string
  page?: number
  section?: string
  quote: string
  /** Expand 返回：quote 已通过 paperText 子串 + 语义核验 */
  verified?: boolean
  support?: 'yes' | 'partial' | 'no' | 'unchecked'
  supportReason?: string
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
  kind: 'paper' | 'blog' | 'textbook' | 'docs'
  trust: 'high' | 'medium' | 'low'
  trustReason: string
  reachable?: boolean
  status?: number
  checkedAt?: string
}

export interface GraphNode {
  id: string
  type: NodeType
  title: string
  oneLine: string
  whyNeeded: string
  source: SourceSpan | null
  external?: boolean
  sourceNote?: string
  externalSources?: ExternalSource[]
  externalDepth?: number
  /** 外部例子/数值为示意，非原文数据 */
  illustrative?: boolean
  /** 由 expand 返回的结构化微图解 */
  micro?: MicroData
  status: DecompositionStatus
  confidence: number
  mastery: 'unknown' | 'known' | 'learning' | 'skip'
  /** plan 模式标注的主线节点 */
  main?: boolean
  /** 由推导链自动完成；为 true 时 mastery 必为 known */
  derived?: boolean
  effortMin?: number
  childrenLoaded: boolean
  stopReason?: string
  lenses?: Lens[]
  questions?: string[]
  /** 目标由外部知识补全，原文未覆盖 */
  externalOnly?: boolean
  /** 「补外部解释」失败时的常驻提示 */
  externalExplainError?: string
}

export interface GraphEdge {
  id: string
  from: string
  to: string
  type: EdgeType
  warrant: string
  confidence: number
  required: boolean
}

export interface GraphData {
  nodes: GraphNode[]
  edges: GraphEdge[]
  target: string
  lens: Lens
  figures?: FigureRef[]
}