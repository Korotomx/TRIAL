import type {
  DecompositionStatus,
  ExternalSource,
  FigureRef,
  GraphEdge,
  Lens,
  MicroData,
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
  mode?: 'plan' | 'children'
  maxChildren: number
  paperText: string
  allowExternal?: boolean
  externalUsed?: number
  externalDepth?: number
  figureCaptions?: { id: string; caption: string }[]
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
    support?: 'yes' | 'partial' | 'no' | 'unchecked'
    supportReason?: string
  } | null
  external?: boolean
  sourceNote?: string
  externalSources?: ExternalSource[]
  illustrative?: boolean
  micro?: MicroData
  main?: boolean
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

export interface FiguresResponse {
  ok: true
  arxivId: string
  figures: FigureRef[]
}

export function fetchFigures(arxivUrl: string): Promise<FiguresResponse> {
  return postJson<FiguresResponse>('/functions/v1/app/figures', { arxivUrl })
}

const ERROR_MESSAGES: Record<string, string> = {
  service_not_configured: 'Service is not configured; the model is unavailable.',
  upstream_error: 'The model service is temporarily unavailable. Try again.',
  invalid_input: 'Invalid input. Check the material and try again.',
  invalid_json: 'The model returned malformed JSON. Try again.',
  network_error: 'Network request failed or timed out. Try again.',
  rate_limited: '请求太频繁，请稍后再试',
  busy: '服务繁忙，请稍后再试',
  http_400: 'Request rejected by the server (HTTP 400).',
  http_401: 'Invalid key or missing permission (HTTP 401).',
  http_403: 'Request rejected — possibly Origin or permission (HTTP 403).',
  http_404: 'Endpoint not found. Local dev does not host Functions; use the published site or the dev proxy (HTTP 404).',
  http_413: 'Material is too large for the server limit (HTTP 413).',
  http_429: 'Too many requests or out of quota (HTTP 429).',
  http_500: 'Internal server error (HTTP 500).',
  http_502: 'Upstream model failure (HTTP 502).',
  http_503: 'Service is not configured or unavailable (HTTP 503).',
  http_504: 'Model response timed out (HTTP 504).',
}

export function apiErrorMessage(err: unknown): string {
  const code = err instanceof ApiError ? err.code : 'unknown'
  return ERROR_MESSAGES[code] ?? 'Request failed. Try again.'
}