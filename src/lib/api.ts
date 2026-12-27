import {
  DEAD_END_STATUSES, EDGE_TYPES, LENSES, STATUSES, TARGET_TYPES, TARGET_KINDS, MAX_TITLE_CHARS,
  MAX_TARGET_DETAIL_CHARS, MAX_REASON_CHARS, MAX_CANDIDATES, MAX_SUGGESTIONS, MAX_QUESTION_CHARS,
  MAX_CHILDREN, MAX_EXTERNAL_CHILDREN, MAX_FIGURES, MAX_FIGURE_ID_CHARS, MAX_CAPTION_CHARS,
  includes, isConfidence, isCount, isExpandChild, isGraphEdge, isNonEmptyString, isRecord, withinLimit,
  type ExpandInput, type ExpandResponse, type FigureRef, type TargetsResponse, type VerificationSummary,
} from '../../functions/app/contract.ts'
import { GraphValidationError, validateBatch } from '../../functions/app/validateGraph.ts'

export type {
  ExpandChild, ExpandInput, ExpandResponse, TargetCandidate, TargetKind, TargetsResponse, TargetType,
} from '../../functions/app/contract.ts'

export class ApiError extends Error {
  code: string

  constructor(code: string) {
    super(code)
    this.name = 'ApiError'
    this.code = code
  }
}

const TIMEOUT_MS = 60_000

async function postJson<T>(
  path: string, body: unknown, valid: (value: unknown) => value is T,
): Promise<T> {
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
  if (!response.ok) {
    const code = isRecord(data) && typeof data.error === 'string' ? data.error : `http_${response.status}`
    throw new ApiError(code)
  }
  if (!isRecord(data) || data.ok !== true || !valid(data)) throw new ApiError('invalid_response')
  return data
}

export function isTargetsResponse(data: unknown): data is TargetsResponse {
  if (!isRecord(data) || data.ok !== true || !Array.isArray(data.candidates) ||
      data.candidates.length > MAX_CANDIDATES || (data.note !== undefined && !isNonEmptyString(data.note))) return false
  if (data.candidates.length === 0) return data.recommended === -1 && isNonEmptyString(data.note)
  return isCount(data.recommended) && data.recommended < data.candidates.length &&
    data.candidates.every(c => isRecord(c) && withinLimit(c.title, MAX_TITLE_CHARS) &&
      withinLimit(c.gloss, MAX_TARGET_DETAIL_CHARS) && includes(TARGET_TYPES, c.type) &&
      includes(TARGET_KINDS, c.kind) && typeof c.decomposable === 'boolean' &&
      withinLimit(c.decomposeReason, MAX_TARGET_DETAIL_CHARS) && withinLimit(c.reason, MAX_REASON_CHARS) &&
      isConfidence(c.confidence) && includes(LENSES, c.lens))
}

function isVerification(v: unknown): v is VerificationSummary {
  return isRecord(v) && [v.checked, v.substringDropped, v.semanticDropped, v.partial,
    v.unchecked, v.external, v.externalRefs, v.externalDropped].every(isCount)
}

export function isExpandResponse(data: unknown, input: ExpandInput): data is ExpandResponse {
  if (!isRecord(data) || data.ok !== true || !isNonEmptyString(data.parentId) || data.parentId !== input.node.id ||
      !includes(STATUSES, data.status) || !Array.isArray(data.children) ||
      !Array.isArray(data.edges) || !isVerification(data.verification)) return false
  const { children, edges, status, verification: v } = data
  const max = input.mode === 'plan' ? MAX_CHILDREN : Math.min(MAX_CHILDREN, input.maxChildren)
  if (children.length > max || edges.length > children.length ** 2 * EDGE_TYPES.length ||
      !children.every(isExpandChild) || !edges.every(isGraphEdge)) return false
  if (data.stopReason !== undefined && !withinLimit(data.stopReason, MAX_REASON_CHARS)) return false
  if (!children.length && !data.stopReason) return false
  if (status === 'ill_structured' && children.length) return false
  if (status !== 'ill_structured' && (data.lenses !== undefined || data.questions !== undefined)) return false
  if (data.lenses !== undefined && (!Array.isArray(data.lenses) || data.lenses.length > MAX_SUGGESTIONS ||
      !data.lenses.every(l => includes(LENSES, l)))) return false
  if (data.questions !== undefined && (!Array.isArray(data.questions) || data.questions.length > MAX_SUGGESTIONS ||
      !data.questions.every(q => withinLimit(q, MAX_QUESTION_CHARS)))) return false
  if (data.externalFallback !== undefined && (data.externalFallback !== 'empty' || children.length)) return false
  if (data.externalOnly !== undefined && typeof data.externalOnly !== 'boolean') return false
  const external = children.filter(c => c.external)
  if (external.length > MAX_EXTERNAL_CHILDREN || (input.allowExternal === false && external.length) ||
      (data.externalOnly && (!external.length || external.length !== children.length))) return false
  const originals = children.filter(c => !c.external && !c.frame)
  if (DEAD_END_STATUSES.has(status) && originals.length) return false
  if (v.external !== external.length || v.externalRefs !== external.reduce((n, c) => n + (c.externalSources?.length ?? 0), 0) ||
      v.checked !== originals.length + v.substringDropped + v.semanticDropped ||
      v.partial + v.unchecked > originals.length) return false
  try {
    validateBatch(data.parentId, children, edges, input.mode ?? 'children')
    return true
  } catch (error) {
    if (error instanceof GraphValidationError) return false
    throw error
  }
}

export function extractTargets(paperText: string): Promise<TargetsResponse> {
  return postJson('/functions/v1/app/targets', { paperText }, isTargetsResponse)
}

export function expandNode(input: ExpandInput): Promise<ExpandResponse> {
  return postJson('/functions/v1/app/expand', input,
    (data): data is ExpandResponse => isExpandResponse(data, input))
}

export interface FiguresResponse {
  ok: true
  arxivId: string
  figures: FigureRef[]
}

export function fetchFigures(arxivUrl: string): Promise<FiguresResponse> {
  return postJson('/functions/v1/app/figures', { arxivUrl }, (data): data is FiguresResponse =>
    isRecord(data) && isNonEmptyString(data.arxivId) && Array.isArray(data.figures) &&
    data.figures.length <= MAX_FIGURES && data.figures.every(f => isRecord(f) &&
      withinLimit(f.id, MAX_FIGURE_ID_CHARS) && typeof f.url === 'string' && /^https?:\/\//i.test(f.url) &&
      typeof f.caption === 'string' && f.caption.length <= MAX_CAPTION_CHARS))
}

const ERROR_MESSAGES: Record<string, string> = {
  service_not_configured: 'Service is not configured; the model is unavailable.',
  upstream_error: 'The model service is temporarily unavailable. Try again.',
  invalid_response: 'The response was invalid. Your graph is unchanged.',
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
  if (err instanceof GraphValidationError) {
    return err.message === 'budget' ? 'Expansion exceeds the graph budget.' : 'Invalid graph. Expansion discarded.'
  }
  const code = err instanceof ApiError ? err.code : 'unknown'
  return ERROR_MESSAGES[code] ?? 'Request failed. Try again.'
}
