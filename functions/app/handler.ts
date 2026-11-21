import {
  applyVerdicts,
  buildJudgePayload,
  buildJudgeSystemPrompt,
  isVerbatimQuote,
  normalizeForMatch,
  parseJudgeOutput,
  type JudgeVerdict,
} from './verify.ts'

const NODE_TYPES = [
  'goal', 'claim', 'concept', 'skill', 'evidence',
  'definition', 'example', 'counterexample', 'question', 'external',
] as const
const EDGE_TYPES = [
  'requires', 'supports', 'contradicts', 'defines',
  'exemplifies', 'assumes', 'derives', 'precedes', 'thematic',
] as const
const STATUSES = [
  'structured', 'atomic_definition', 'atomic_fact', 'atomic_skill',
  'ill_structured', 'contested', 'insufficient_source', 'unknown',
] as const
const LENSES = ['argument', 'concept', 'method', 'chronology', 'theme', 'critique'] as const
const TARGET_TYPES = ['conclusion', 'method', 'concept', 'section'] as const
const LENS_BY_TARGET_TYPE: Record<(typeof TARGET_TYPES)[number], string> = {
  conclusion: 'concept', method: 'method', concept: 'concept', section: 'argument',
}

const MAX_BODY_CHARS = 64_000
const MAX_PAPER_CHARS = 40_000
const MAX_FIELD_CHARS = 1_000
const UPSTREAM_TIMEOUT_MS = 60_000

function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0
}

function isConfidence(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1
}

function includes<T extends string>(list: readonly T[], v: unknown): v is T {
  return typeof v === 'string' && (list as readonly string[]).includes(v)
}

interface ExpandInput {
  target: string
  node: { id: string; title: string; oneLine: string; whyNeeded: string; type: string; status: string }
  lens: string
  maxChildren: number
  paperText: string
}

function withinLimit(v: unknown, max: number): v is string {
  return typeof v === 'string' && v.trim().length > 0 && v.length <= max
}

function parseExpandInput(raw: unknown): ExpandInput | null {
  if (typeof raw !== 'object' || raw === null) return null
  const o = raw as Record<string, unknown>
  if (!isNonEmptyString(o.target) || o.target.length > 500) return null
  if (!includes(LENSES, o.lens)) return null
  const n = o.node
  if (typeof n !== 'object' || n === null) return null
  const node = n as Record<string, unknown>
  if (
    !isNonEmptyString(node.id) || !isNonEmptyString(node.title) ||
    !isNonEmptyString(node.oneLine) || !isNonEmptyString(node.whyNeeded) ||
    !includes(NODE_TYPES, node.type) || !includes(STATUSES, node.status)
  ) return null
  if (
    node.title.length > 200 || node.oneLine.length > MAX_FIELD_CHARS ||
    node.whyNeeded.length > MAX_FIELD_CHARS || node.id.length > 200
  ) return null
  if (!withinLimit(o.paperText, MAX_PAPER_CHARS)) return null
  let maxChildren = 3
  if (o.maxChildren !== undefined) {
    if (typeof o.maxChildren !== 'number' || !Number.isInteger(o.maxChildren) || o.maxChildren < 1 || o.maxChildren > 5) return null
    maxChildren = o.maxChildren
  }
  return {
    target: o.target,
    node: {
      id: node.id, title: node.title, oneLine: node.oneLine,
      whyNeeded: node.whyNeeded, type: node.type, status: node.status,
    },
    lens: o.lens,
    maxChildren,
    paperText: o.paperText,
  }
}

function buildSystemPrompt(maxChildren: number): string {
  return [
    '你是先修知识图谱的分解器。只输出一个 JSON 对象，不要输出任何其他文字、解释或 Markdown 代码块。',
    '输出格式：{"status":"...","children":[...],"edges":[...],"stopReason":"...","lenses":[...],"questions":[...]}',
    `status 取值：${STATUSES.join(' | ')}`,
    'children 每项：{"title":"...","type":"concept","oneLine":"...","whyNeeded":"...","source":{"section":"...","quote":"..."},"confidence":0.8}',
    'edges 每项：{"from":"child-1","to":"父节点id","type":"requires","warrant":"...","confidence":0.8,"required":true}',
    '规则：',
    '1. 只能依据 user 消息里的 paperText 分解。source.quote 必须从 paperText 中逐字连续摘录（不改写、不拼接、不翻译），section 是它所在章节；quote 还必须直接支持该节点的 oneLine。找不到可逐字引用的依据时返回 unknown 或不输出该节点，绝不编造引文。',
    '2. 每条边必须有 warrant（一句话说明为什么该前置是必要的）；没有 warrant 的边不要输出。',
    '3. edges 的 from 用 "child-1"、"child-2"……按 children 数组顺序编号；to 固定为输入父节点的 id。',
    `4. 子节点 type 取值：${NODE_TYPES.filter((t) => t !== 'goal').join('/')}；前置依赖边用 requires。`,
    `5. 边 type 取值：${EDGE_TYPES.join('/')}。`,
    '6. 定义/事实/技能类节点 → status 用对应 atomic_*，children 与 edges 为空数组，stopReason 用一句话说明为什么到此为止。',
    `7. 主题太宽或目标模糊 → ill_structured，children 与 edges 为空数组；lenses 给 2-3 个最合适的视角，取值：${LENSES.join('/')}；questions 给 3 个帮用户收敛目标的问题，每条不超过 200 字。`,
    '8. 来源冲突或学界有争议 → contested，children 至少 2 个，edges 必须同时包含 type=supports 和 type=contradicts，分别表示支持/反对两支。',
    '9. 源文未覆盖 → insufficient_source；找不到依据 → unknown；两者 children 与 edges 均为空数组，stopReason 说明缺什么。',
    `10. children 最多 ${maxChildren} 个，按对目标的重要性排序。`,
    '11. confidence 为 0 到 1 的小数；oneLine/whyNeeded/warrant 用中文，quote 保留论文原文语言。',
    '12. whyNeeded 必须回答「这个前置在整条推导里承担什么、为什么非它不可」，不能只写「需要先学 X」。',
    '13. 对常被当成任意设计选择的定义/函数（如 sigmoid、softmax），oneLine/whyNeeded 要写出约束它的条件（归一化、最小假设等），不要只给定义。',
  ].join('\n')
}

interface RawChild {
  title: string
  type: string
  oneLine: string
  whyNeeded: string
  source: { section: string; quote: string }
  confidence: number
}

function validateChild(raw: unknown): RawChild | null {
  if (typeof raw !== 'object' || raw === null) return null
  const c = raw as Record<string, unknown>
  if (
    !isNonEmptyString(c.title) || !includes(NODE_TYPES, c.type) || c.type === 'goal' ||
    !isNonEmptyString(c.oneLine) || !isNonEmptyString(c.whyNeeded) || !isConfidence(c.confidence)
  ) return null
  const s = c.source
  if (typeof s !== 'object' || s === null) return null
  const src = s as Record<string, unknown>
  if (!isNonEmptyString(src.quote)) return null
  return {
    title: c.title, type: c.type, oneLine: c.oneLine, whyNeeded: c.whyNeeded,
    source: { section: isNonEmptyString(src.section) ? src.section : '', quote: src.quote },
    confidence: c.confidence,
  }
}

interface ValidatedOutput {
  status: string
  children: (RawChild & { id: string })[]
  edges: { id: string; from: string; to: string; type: string; warrant: string; confidence: number; required: boolean }[]
  stopReason?: string
  lenses?: string[]
  questions?: string[]
}

function validateModelOutput(raw: unknown, input: ExpandInput): ValidatedOutput | null {
  if (typeof raw !== 'object' || raw === null) return null
  const o = raw as Record<string, unknown>
  if (!includes(STATUSES, o.status)) return null
  if (!Array.isArray(o.children) || !Array.isArray(o.edges)) return null

  if (o.status !== 'structured' && o.status !== 'contested') {
    const out: ValidatedOutput = { status: o.status, children: [], edges: [] }
    if (o.status === 'ill_structured') {
      if (Array.isArray(o.lenses)) {
        const lenses: string[] = []
        for (const v of o.lenses) {
          if (includes(LENSES, v) && !lenses.includes(v)) lenses.push(v)
          if (lenses.length >= 3) break
        }
        if (lenses.length > 0) out.lenses = lenses
      }
      if (Array.isArray(o.questions)) {
        const questions: string[] = []
        for (const v of o.questions) {
          if (isNonEmptyString(v)) questions.push(v.slice(0, 200))
          if (questions.length >= 3) break
        }
        if (questions.length > 0) out.questions = questions
      }
    } else if (isNonEmptyString(o.stopReason)) {
      out.stopReason = o.stopReason.slice(0, 300)
    }
    return out
  }

  const children: (RawChild & { id: string })[] = []
  for (const rawChild of o.children) {
    if (children.length >= input.maxChildren) break
    const child = validateChild(rawChild)
    if (child) children.push({ ...child, id: `${input.node.id}-c${children.length + 1}` })
  }

  const edges: ValidatedOutput['edges'] = []
  for (const rawEdge of o.edges) {
    if (typeof rawEdge !== 'object' || rawEdge === null) continue
    const e = rawEdge as Record<string, unknown>
    if (
      !isNonEmptyString(e.from) || !isNonEmptyString(e.warrant) ||
      !includes(EDGE_TYPES, e.type) || !isConfidence(e.confidence) ||
      typeof e.required !== 'boolean' || e.to !== input.node.id
    ) continue
    const m = /^child-(\d+)$/.exec(e.from)
    if (!m) continue
    const idx = Number(m[1]) - 1
    if (idx < 0 || idx >= children.length) continue
    edges.push({
      id: `${input.node.id}-e${edges.length + 1}`,
      from: children[idx].id, to: input.node.id, type: e.type,
      warrant: e.warrant, confidence: e.confidence, required: e.required,
    })
  }
  return { status: o.status, children, edges }
}

interface VerificationSummary {
  checked: number
  substringDropped: number
  semanticDropped: number
  partial: number
  unchecked: number
}

async function judgeQuotes(
  baseUrl: string, apiKey: string, model: string,
  children: ValidatedOutput['children'],
): Promise<Map<string, JudgeVerdict> | null> {
  const ids = children.map((c) => c.id)
  const systemPrompt = buildJudgeSystemPrompt()
  const payload = buildJudgePayload(children.map((c) => ({
    id: c.id, oneLine: c.oneLine, quote: c.source.quote,
  })))

  try {
    let upstream = await callLlm(baseUrl, apiKey, model, systemPrompt, payload, true, 0)
    if (upstream.status === 400 || upstream.status === 404 || upstream.status === 422) {
      upstream = await callLlm(baseUrl, apiKey, model, systemPrompt, payload, false, 0)
    }
    if (!upstream.ok) {
      console.error('verify_http_status', upstream.status)
      return null
    }
    const data = await upstream.json() as { choices?: { message?: { content?: unknown } }[] }
    const content = data.choices?.[0]?.message?.content
    if (typeof content !== 'string') return null
    const parsed = JSON.parse(content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''))
    const verdicts = parseJudgeOutput(parsed, ids)
    return verdicts.size > 0 ? verdicts : null
  } catch (err) {
    console.error('verify_failed', err instanceof Error ? err.name : 'unknown')
    return null
  }
}

/** Two-pass citation check: verbatim substring, then LLM judges quote → oneLine support. */
async function verifyExpansion(
  result: ValidatedOutput,
  input: ExpandInput,
  baseUrl: string, apiKey: string, model: string,
): Promise<ValidatedOutput & { verification: VerificationSummary }> {
  const checked = result.children.length
  if (checked === 0) {
    return {
      ...result,
      verification: { checked, substringDropped: 0, semanticDropped: 0, partial: 0, unchecked: 0 },
    }
  }

  const anchored = result.children.filter((c) => isVerbatimQuote(c.source.quote, input.paperText))
  const substringDropped = checked - anchored.length
  const anchoredIds = new Set(anchored.map((c) => c.id))
  let edges = result.edges.filter((e) => anchoredIds.has(e.from))

  const verdicts = anchored.length > 0
    ? await judgeQuotes(baseUrl, apiKey, model, anchored)
    : null
  const applied = applyVerdicts(anchored, verdicts)
  const finalIds = new Set(applied.children.map((c) => c.id))
  edges = edges.filter((e) => finalIds.has(e.from))

  const status = result.status === 'structured' || result.status === 'contested'
    ? (applied.children.length > 0 ? result.status : 'insufficient_source')
    : result.status

  return {
    status,
    children: applied.children,
    edges,
    verification: {
      checked,
      substringDropped,
      semanticDropped: applied.semanticDropped,
      partial: applied.partial,
      unchecked: applied.unchecked,
    },
  }
}

async function callLlm(
  baseUrl: string, apiKey: string, model: string,
  systemPrompt: string, userPayload: string, useJsonMode: boolean, temperature = 0.2,
): Promise<Response> {
  const body: Record<string, unknown> = {
    model,
    temperature,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPayload },
    ],
  }
  if (useJsonMode) body.response_format = { type: 'json_object' }
  return fetch(`${baseUrl.replace(/\/+$/, '')}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
  })
}

async function handleExpand(request: Request, headers: Record<string, string>): Promise<Response> {
  const apiKey = Deno.env.get('LLM_API_KEY')
  const baseUrl = Deno.env.get('LLM_BASE_URL')
  const model = Deno.env.get('LLM_MODEL')
  if (!apiKey || !baseUrl || !model) {
    return Response.json({ ok: false, error: 'service_not_configured' }, { status: 503, headers })
  }

  let input: ExpandInput | null = null
  try {
    const text = await request.text()
    if (text.length <= MAX_BODY_CHARS) input = parseExpandInput(JSON.parse(text))
  } catch {
    input = null
  }
  if (!input) {
    return Response.json({ ok: false, error: 'invalid_input' }, { status: 400, headers })
  }

  const systemPrompt = buildSystemPrompt(input.maxChildren)
  const userPayload = JSON.stringify({
    target: input.target, node: input.node, lens: input.lens,
    maxChildren: input.maxChildren, paperText: input.paperText,
  })

  let upstream: Response
  try {
    upstream = await callLlm(baseUrl, apiKey, model, systemPrompt, userPayload, true)
    if (upstream.status === 400 || upstream.status === 404 || upstream.status === 422) {
      upstream = await callLlm(baseUrl, apiKey, model, systemPrompt, userPayload, false)
    }
  } catch (err) {
    console.error('llm_fetch_failed', err instanceof Error ? err.name : 'unknown')
    return Response.json({ ok: false, error: 'upstream_error' }, { status: 502, headers })
  }
  if (!upstream.ok) {
    console.error('llm_http_status', upstream.status)
    return Response.json({ ok: false, error: 'upstream_error' }, { status: 502, headers })
  }

  let content: unknown = null
  try {
    const data = await upstream.json() as { choices?: { message?: { content?: unknown } }[] }
    content = data.choices?.[0]?.message?.content
  } catch {
    content = null
  }
  if (typeof content !== 'string') {
    return Response.json({ ok: false, error: 'invalid_json' }, { status: 400, headers })
  }

  let parsed: unknown = null
  try {
    parsed = JSON.parse(content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''))
  } catch {
    parsed = null
  }
  const result = parsed === null ? null : validateModelOutput(parsed, input)
  if (!result) {
    return Response.json({ ok: false, error: 'invalid_json' }, { status: 400, headers })
  }

  const verified = await verifyExpansion(result, input, baseUrl, apiKey, model)
  return Response.json({ ok: true, parentId: input.node.id, ...verified }, { headers })
}

function buildTargetsSystemPrompt(): string {
  return [
    '你是论文学习目标抽取器。从 user 消息里的 paperText 抽取最多 3 个候选学习目标。',
    '只输出一个 JSON 对象，不要输出任何其他文字、解释或 Markdown 代码块。',
    '格式：{"candidates":[{"title":"...","gloss":"...","type":"conclusion","reason":"...","confidence":0.92}],"recommended":0}',
    '规则：',
    '1. 按优先级排序：主结论/核心主张 → 关键方法/核心概念 → 某章节的具体主张；不足 3 个就返回实际数量，但至少 1 个。',
    `2. type 只能是 ${TARGET_TYPES.join(' | ')}。`,
    '3. type=conclusion 的 title 必须是可被验证或反驳的主张，推荐句式：「A 可以/能够替代 B」「A 在 R 上优于 B」「去掉 B 后仍能做到 R」；不要把「X 是一种……架构/方法」这类定义句作为 conclusion。',
    '4. 若摘要同时出现「架构是什么」和「它替代了什么/带来了什么能力」，优先后者。',
    '   反例：Transformer 是一种仅基于注意力机制、摒弃循环和卷积的网络架构',
    '   正例：self-attention 可以替代 recurrence 完成序列转换',
    '5. title 用中文一句话、保留关键英文术语，不超过 200 字；reason 用中文说明推荐理由，不超过 300 字；confidence 为 0 到 1 的小数。',
    '6. title 可以保留关键术语，但 gloss 必须用日常中文解释这个目标，不引入新的未解释术语；如果 title 里的术语会挡住理解，先用一句人话说明它是什么。gloss 不超过 80 字。',
    '   正例：title「self-attention 可以替代 recurrence 完成序列转换」gloss「让模型一次看到整句，而不是像 RNN 那样一个词一个词往后传」',
    '7. 候选之间不要重复同一主张。',
    '8. recommended 是主结论候选在 candidates 中的下标（从 0 开始）。',
    '9. 只能依据 paperText 抽取，不要编造论文没有的主张。',
  ].join('\n')
}

interface TargetCandidate {
  title: string
  gloss: string
  type: string
  reason: string
  confidence: number
  lens: string
}

const CLAIM_KEYWORDS = /替代|优于|可以|能够|无需|不再/
const DEFINITIONAL_ZH = /是一种|是一个|指的是|定义为|被定义为|^[^，。]{0,30}是[^，。]{0,10}架构/
const DEFINITIONAL_EN = /refers to|is defined as|is an? [a-z]+ architecture/i

/** Definitional titles ("X 是一种……架构") are not arguable goal claims. */
function isDefinitionalTitle(title: string): boolean {
  if (CLAIM_KEYWORDS.test(title)) return false
  return DEFINITIONAL_ZH.test(title) || DEFINITIONAL_EN.test(title)
}

function validateTargetsOutput(raw: unknown): { candidates: TargetCandidate[]; recommended: number } | null {
  if (typeof raw !== 'object' || raw === null) return null
  const o = raw as Record<string, unknown>
  if (!Array.isArray(o.candidates)) return null

  const candidates: TargetCandidate[] = []
  const seenTitles = new Set<string>()
  for (const rawCandidate of o.candidates) {
    if (candidates.length >= 3) break
    if (typeof rawCandidate !== 'object' || rawCandidate === null) continue
    const c = rawCandidate as Record<string, unknown>
    if (
      !isNonEmptyString(c.title) || c.title.length > 200 ||
      !includes(TARGET_TYPES, c.type) ||
      !isNonEmptyString(c.reason) || c.reason.length > 300 ||
      !isConfidence(c.confidence)
    ) continue
    const key = normalizeForMatch(c.title)
    if (seenTitles.has(key)) continue
    seenTitles.add(key)
    const gloss = isNonEmptyString(c.gloss)
      ? c.gloss.slice(0, 120)
      : c.reason.slice(0, 80)
    candidates.push({
      title: c.title, gloss, type: c.type, reason: c.reason,
      confidence: c.confidence, lens: LENS_BY_TARGET_TYPE[c.type],
    })
  }
  if (candidates.length === 0) return null

  let recommended = typeof o.recommended === 'number' && Number.isInteger(o.recommended) &&
    o.recommended >= 0 && o.recommended < candidates.length
    ? o.recommended
    : 0
  const rec = candidates[recommended]
  if (rec.type === 'conclusion' && isDefinitionalTitle(rec.title)) {
    const alt = candidates.findIndex((c, i) =>
      i !== recommended && c.type === 'conclusion' && !isDefinitionalTitle(c.title))
    if (alt >= 0) recommended = alt
  }
  return { candidates, recommended }
}

async function handleTargets(request: Request, headers: Record<string, string>): Promise<Response> {
  const apiKey = Deno.env.get('LLM_API_KEY')
  const baseUrl = Deno.env.get('LLM_BASE_URL')
  const model = Deno.env.get('LLM_MODEL')
  if (!apiKey || !baseUrl || !model) {
    return Response.json({ ok: false, error: 'service_not_configured' }, { status: 503, headers })
  }

  let paperText: string | null = null
  try {
    const text = await request.text()
    if (text.length <= MAX_BODY_CHARS) {
      const raw = JSON.parse(text) as Record<string, unknown>
      if (typeof raw === 'object' && raw !== null && withinLimit(raw.paperText, MAX_PAPER_CHARS)) {
        paperText = raw.paperText
      }
    }
  } catch {
    paperText = null
  }
  if (paperText === null) {
    return Response.json({ ok: false, error: 'invalid_input' }, { status: 400, headers })
  }

  const systemPrompt = buildTargetsSystemPrompt()
  let upstream: Response
  try {
    upstream = await callLlm(baseUrl, apiKey, model, systemPrompt, JSON.stringify({ paperText }), true)
    if (upstream.status === 400 || upstream.status === 404 || upstream.status === 422) {
      upstream = await callLlm(baseUrl, apiKey, model, systemPrompt, JSON.stringify({ paperText }), false)
    }
  } catch (err) {
    console.error('targets_fetch_failed', err instanceof Error ? err.name : 'unknown')
    return Response.json({ ok: false, error: 'upstream_error' }, { status: 502, headers })
  }
  if (!upstream.ok) {
    console.error('targets_http_status', upstream.status)
    return Response.json({ ok: false, error: 'upstream_error' }, { status: 502, headers })
  }

  let parsed: unknown = null
  try {
    const data = await upstream.json() as { choices?: { message?: { content?: unknown } }[] }
    const content = data.choices?.[0]?.message?.content
    if (typeof content === 'string') {
      parsed = JSON.parse(content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''))
    }
  } catch {
    parsed = null
  }
  const result = parsed === null ? null : validateTargetsOutput(parsed)
  if (!result) {
    return Response.json({ ok: false, error: 'invalid_json' }, { status: 400, headers })
  }
  return Response.json({ ok: true, ...result }, { headers })
}

export async function handler(request: Request): Promise<Response> {
  const headers = { 'Cache-Control': 'no-store' }
  const { pathname } = new URL(request.url)
  if (pathname === '/health' || pathname.endsWith('/health')) {
    if (request.method !== 'GET') {
      return Response.json(
        { ok: false, error: 'method_not_allowed' },
        { status: 405, headers: { ...headers, Allow: 'GET' } },
      )
    }
    return Response.json({ ok: true, service: 'prereq', mode: 'sites-function' }, { headers })
  }
  if (pathname === '/expand' || pathname.endsWith('/expand')) {
    if (request.method !== 'POST') {
      return Response.json(
        { ok: false, error: 'method_not_allowed' },
        { status: 405, headers: { ...headers, Allow: 'POST' } },
      )
    }
    return handleExpand(request, headers)
  }
  if (pathname === '/targets' || pathname.endsWith('/targets')) {
    if (request.method !== 'POST') {
      return Response.json(
        { ok: false, error: 'method_not_allowed' },
        { status: 405, headers: { ...headers, Allow: 'POST' } },
      )
    }
    return handleTargets(request, headers)
  }
  return Response.json({ ok: false, error: 'not_found' }, { status: 404, headers })
}