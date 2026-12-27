import type {
  DecompositionStatus, ExternalSource, FigureRef, GraphEdge, Lens, MicroData, NodeType, SUPPORT_VALUES,
} from '../../functions/app/contract.ts'

export type {
  DecompositionStatus, EdgeType, ExternalSource, FigureRef, GraphEdge, Lens, MicroData, NodeType,
} from '../../functions/app/contract.ts'

export interface SourceSpan {
  docId: string
  page?: number
  section?: string
  quote: string
  /** Expand 返回：quote 已通过 paperText 子串 + 语义核验 */
  verified?: boolean
  support?: (typeof SUPPORT_VALUES)[number]
  supportReason?: string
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
  frame?: boolean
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

export interface GraphData {
  nodes: GraphNode[]
  edges: GraphEdge[]
  target: string
  lens: Lens
  figures?: FigureRef[]
}
