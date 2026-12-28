import {
  DEAD_END_STATUSES, EDGE_TYPES, LENSES, STATUSES, TARGET_TYPES, TARGET_KINDS, MAX_TITLE_CHARS,
  MAX_TARGET_DETAIL_CHARS, MAX_REASON_CHARS, MAX_CANDIDATES, MAX_SUGGESTIONS, MAX_QUESTION_CHARS,
  MAX_CHILDREN, PREFERRED_CHILDREN, MAX_EXTERNAL_TOTAL, MAX_EXTERNAL_DEPTH, MAX_EXTERNAL_CHILDREN,
  MAX_FIGURES, MAX_FIGURE_ID_CHARS, MAX_CAPTION_CHARS, FRAME_SLOTS, FRAME_LABELS,
  type FrameSlot, type ExpandChild, type GraphEdge, isVerificationSummary, verifiedSides,
  includes, isConfidence, isCount, isExpandChild, isGraphEdge, isNonEmptyString, isRecord, withinLimit,
  type ExpandInput, type ExpandResponse, type FigureRef, type TargetsResponse,
} from '../../functions/app/contract.ts'
import type { GraphData, GraphNode } from '../types/graph.ts'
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
  path: string, body: unknown, valid: (value: unknown) => value is T, signal?: AbortSignal,
): Promise<T> {
  const timeout = AbortSignal.timeout(TIMEOUT_MS)
  const cancellation = signal ? AbortSignal.any([signal, timeout]) : timeout
  let response: Response
  try {
    response = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: cancellation,
    })
  } catch {
    throw new ApiError(signal?.aborted ? 'cancelled' : 'network_error')
  }

  let data: unknown = null
  try {
    data = await response.json()
  } catch {
    data = null
  }
  if (cancellation.aborted) throw new ApiError(signal?.aborted ? 'cancelled' : 'network_error')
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

export function isExpandResponse(data: unknown, input: ExpandInput): data is ExpandResponse {
  if (!isRecord(data) || data.ok !== true || !isNonEmptyString(data.parentId) || data.parentId !== input.node.id ||
      !includes(STATUSES, data.status) || !Array.isArray(data.children) ||
      !Array.isArray(data.edges) || !isVerificationSummary(data.verification)) return false
  const { children, edges, status, verification: v } = data
  if (data.externalDropped !== v.externalDropped) return false
  const max = input.mode === 'plan'
    ? MAX_CHILDREN
    : Math.min(MAX_CHILDREN, input.maxChildren ?? PREFERRED_CHILDREN)
  if (children.length > max || edges.length > children.length ** 2 * EDGE_TYPES.length ||
      !children.every(isExpandChild) || !edges.every(isGraphEdge)) return false
  if (status === 'contested' && verifiedSides(data.parentId, children, edges).size < 2 && !data.stopReason) return false
  if (children.some(c => c.frame) && (!DEAD_END_STATUSES.has(status) || !children.every(c => c.frame))) return false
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
  if (external.length > Math.max(0, MAX_EXTERNAL_TOTAL - (input.externalUsed ?? 0)) ||
      external.length > MAX_EXTERNAL_CHILDREN || (input.allowExternal === false && external.length) ||
      (data.externalOnly && (!external.length || external.length !== children.length))) return false
  const originals = children.filter(c => !c.external && !c.frame)
  if (DEAD_END_STATUSES.has(status) && originals.length) return false
  // checked counts all originals before allocation. A verified candidate can
  // still lose its place to a required parent or the opposite contested side.
  const surviving = v.checked - v.substringDropped - v.semanticDropped
  if (v.external !== external.length || v.externalRefs !== external.reduce((n, c) => n + (c.externalSources?.length ?? 0), 0) ||
      surviving < originals.length || surviving > originals.length + v.budgetSkipped ||
      v.partial + v.unchecked > surviving) return false
  try {
    const order = validateBatch(data.parentId, children, edges, input.mode ?? 'children')
    return validRelations(order.reverse(), children, edges, input.externalDepth ?? 0)
  } catch (error) {
    if (error instanceof GraphValidationError) return false
    throw error
  }
}

export function extractTargets(paperText: string, signal?: AbortSignal): Promise<TargetsResponse> {
  return postJson('/functions/v1/app/targets', { paperText }, isTargetsResponse, signal)
}

function validRelations(order: string[], children: ExpandChild[], edges: GraphEdge[], initialDepth: number) {
  const parent = order[0]
  const slots = new Set<FrameSlot>()
  const ids = new Set([parent, ...children.map(c => c.id)])
  const pairs = new Set<string>()
  for (const edge of edges) {
    const key = JSON.stringify([edge.from, edge.to, edge.type])
    if (ids.has(edge.id) || pairs.has(key)) return false
    pairs.add(key)
  }
  const depths = new Map([[parent, initialDepth]])
  for (const id of order.slice(1)) {
    const child = children.find(c => c.id === id)!
    const links = edges.filter(e => e.from === id)
    if (child.frame) {
      const slot = child.frameSlot
      if (!slot || slots.has(slot) || links.length !== 1 || links[0].to !== parent ||
          !links[0].frame || links[0].required || links[0].type !== slot) return false
      slots.add(slot)
    } else if (links.some(e => e.frame)) return false
    const depth = Math.max(...links.map(e => depths.get(e.to)!)) + Number(!!child.external)
    if (child.external && depth > MAX_EXTERNAL_DEPTH) return false
    depths.set(id, depth)
  }
  return true
}

export function expandNode(input: ExpandInput, signal?: AbortSignal): Promise<ExpandResponse> {
  // Figures without a caption remain displayable but supply no model context.
  const figureCaptions = Array.isArray(input.figureCaptions)
    ? input.figureCaptions.filter(f => typeof f?.caption !== 'string' || f.caption.trim())
    : input.figureCaptions
  return postJson('/functions/v1/app/expand', { ...input, figureCaptions },
    (data): data is ExpandResponse => isExpandResponse(data, input), signal)
}

export interface FiguresResponse {
  ok: true
  arxivId: string
  figures: FigureRef[]
}

export function fetchFigures(arxivUrl: string, signal?: AbortSignal): Promise<FiguresResponse> {
  return postJson('/functions/v1/app/figures', { arxivUrl }, (data): data is FiguresResponse =>
    isRecord(data) && isNonEmptyString(data.arxivId) && Array.isArray(data.figures) &&
    data.figures.length <= MAX_FIGURES && data.figures.every(f => isRecord(f) &&
      withinLimit(f.id, MAX_FIGURE_ID_CHARS) && typeof f.url === 'string' && /^https?:\/\//i.test(f.url) &&
      typeof f.caption === 'string' && f.caption.length <= MAX_CAPTION_CHARS), signal)
}

const ERROR_MESSAGES: Record<string, string> = {
  service_not_configured: 'Service is not configured; the model is unavailable.',
  upstream_error: 'The model service is temporarily unavailable. Try again.',
  invalid_response: 'The response was invalid. Your graph is unchanged.',
  invalid_input: 'Invalid input. Check the material and try again.',
  invalid_json: 'The model returned malformed JSON. Try again.',
  cancelled: 'Request cancelled.',
  network_error: 'Network request failed or timed out. Try again.',
  rate_limited: '请求太频繁，请稍后再试',
  busy: '服务繁忙，请稍后再试',
  budget_exhausted: '模型调用已达预算上限，请缩小材料范围或稍后再试。',
  service_disabled: '服务已暂停，请稍后再试。',
  forbidden_origin: '当前页面来源未获允许，请从站点原址打开。',
  unsupported_media_type: '请求格式不受支持，请使用 JSON 提交。',
  payload_too_large: '请求超过 2,000,000 字节，请缩短材料后重试。',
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

// Keep role information on the edge after workspace IDs have been assigned.
export function explanations(graph: GraphData) {
  const nodes = new Map(graph.nodes.map(n => [n.id, n]))
  return FRAME_SLOTS.flatMap(slot => graph.edges.flatMap(edge => {
    const child = nodes.get(edge.from)
    const parent = nodes.get(edge.to)
    if (edge.type !== slot || !child || !parent || !(edge.frame || child.frame)) return []
    return [{ child, parent, slot, label: FRAME_LABELS[slot], edge }]
  }))
}

export function explanationMarkdown(graph: GraphData) {
  const rows = explanations(graph)
  if (!rows.length) return ''
  return ['', '', '## 解释框架', '', ...rows.map(({ child, parent, slot, label }) =>
    `- ${parent.title} · ${label} (${slot}) — ${child.title} · ${child.oneLine}${child.external ? '（外部，未核验）' : ''}`),
  ].join('\n') + '\n'
}

// Extend the existing visibility traversal without changing the learning graph.
export function includeContext(graph: GraphData, needed: Set<string>, mastery: Record<string, GraphNode['mastery']>) {
  const incoming = new Map<string, GraphEdge[]>()
  for (const edge of graph.edges) {
    const list = incoming.get(edge.to) ?? []
    list.push(edge)
    incoming.set(edge.to, list)
  }
  const visible = new Set(needed)
  for (const id of visible) {
    for (const edge of incoming.get(id) ?? []) {
      if (mastery[edge.from] === 'skip') continue
      if (edge.type === 'requires' && (needed.has(id) || mastery[id] === 'known')) continue
      visible.add(edge.from)
    }
  }
  return visible
}
