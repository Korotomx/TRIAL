import type {
  DecompositionStatus,
  ExternalSource,
  GraphEdge,
  Lens,
  NodeType,
} from '../types/graph'

export type TargetType = 'conclusion' | 'method' | 'concept' | 'section'

export type TargetKind =
  | 'mechanism'
  | 'claim'
  | 'comparison'
  | 'definition'
  | 'fact'
  | 'phenomenon'
  | 'question'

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
  maxChildren: number
  paperText: string
  allowExternal?: boolean
  externalUsed?: number
  externalDepth?: number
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
    support?: 'yes' | 'partial' | 'no' | 'unchecked'
    supportReason?: string
  } | null
  external?: boolean
  sourceNote?: string
  externalSources?: ExternalSource[]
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
  verification: {
    checked: number
    substringDropped: number
    semanticDropped: number
    partial: number
    unchecked: number
    external: number
    externalRefs: number
    externalDropped: number
  }
}

export class ApiError extends Error {
  code: string

  constructor(code: string) {
    super(code)
    this.name = 'ApiError'
    this.code = code
  }
}

const TIMEOUT_MS = 60_000

async function postJson<T>(path: string, body: unknown): Promise<T> {
  let response: Response
  try {
    response = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch {
    throw new ApiError('network_error')
  }

  let data: unknown = null
  try {
    data = await response.json()
  } catch {
    data = null
  }
  const payload = (typeof data === 'object' && data !== null ? data : {}) as {
    ok?: unknown
    error?: unknown
  }
  const code = typeof payload.error === 'string' ? payload.error : `http_${response.status}`

  if (!response.ok) throw new ApiError(code)
  if (payload.ok !== true) throw new ApiError(code)
  return data as T
}

export function extractTargets(paperText: string): Promise<TargetsResponse> {
  return postJson<TargetsResponse>('/functions/v1/app/targets', { paperText })
}

export function expandNode(input: ExpandInput): Promise<ExpandResponse> {
  return postJson<ExpandResponse>('/functions/v1/app/expand', input)
}

const ERROR_MESSAGES: Record<string, string> = {
  service_not_configured: '服务尚未配置，暂时无法调用模型',
  upstream_error: '模型服务暂时不可用，请稍后重试',
  invalid_input: '输入不合法，请检查材料文本后重试',
  invalid_json: '模型返回格式异常，请重试',
  network_error: '网络请求失败或超时，请重试',
}

export function apiErrorMessage(err: unknown): string {
  const code = err instanceof ApiError ? err.code : 'unknown'
  return ERROR_MESSAGES[code] ?? '请求失败，请重试'
}