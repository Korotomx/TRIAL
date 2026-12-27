import {
  TARGET_KINDS, TARGET_TYPES, LENS_BY_TARGET_TYPE, MAX_CANDIDATES, MAX_PAPER_CHARS,
  MAX_TITLE_CHARS, MAX_REASON_CHARS, MAX_TARGET_DETAIL_CHARS, isNonEmptyString,
  isConfidence, includes, withinLimit, type TargetCandidate,
} from './contract.ts'
import { llmConfig, MAX_BODY_CHARS } from './config.ts'
import { generate } from './llm.ts'
import { buildTargetsSystemPrompt, targetsContext } from './prompts.ts'
import { normalizeForMatch } from './verify.ts'

const ATOMIC_KINDS: ReadonlySet<string> = new Set(['definition', 'fact'])
const EXPLICIT_DECOMPOSITION = /多步|步骤|阶段|→|先.{0,12}(?:再|然后)|首先.{0,12}然后|比较维度|判断标准|机制差异|多个前提|子判断/
const SPECULATIVE_DECOMPOSITION = /隐含|推测/
const NO_DECOMPOSABLE_NOTE = '这些目标都无法进一步拆解，已推荐置信度最高的一项。你可以选择任一目标继续，进入解释路径。'
const TYPE_BY_KIND: Record<(typeof TARGET_KINDS)[number], (typeof TARGET_TYPES)[number]> = {
  mechanism: 'concept', claim: 'conclusion', comparison: 'conclusion',
  definition: 'concept', fact: 'conclusion', phenomenon: 'conclusion', question: 'concept',
}

interface TargetsOutput {
  candidates: TargetCandidate[]
  recommended: number
  note?: string
}

const CLAIM_KEYWORDS = /替代|优于|可以|能够|无需|不再/
const DEFINITIONAL_ZH = /是一种|是一个|指的是|定义为|被定义为|^[^，。]{0,30}是[^，。]{0,10}架构/
const DEFINITIONAL_EN = /refers to|is defined as|is an? [a-z]+ architecture/i

/** Definitional titles ("X 是一种……架构") are not arguable goal claims. */
function isDefinitionalTitle(title: string): boolean {
  if (CLAIM_KEYWORDS.test(title)) return false
  return DEFINITIONAL_ZH.test(title) || DEFINITIONAL_EN.test(title)
}

function validateTargetsOutput(raw: unknown): TargetsOutput | null {
  if (typeof raw !== 'object' || raw === null) return null
  const o = raw as Record<string, unknown>
  if (!Array.isArray(o.candidates)) return null

  const candidates: TargetCandidate[] = []
  const seenTitles = new Set<string>()
  let requested = -1
  for (const [rawIndex, rawCandidate] of o.candidates.entries()) {
    if (candidates.length >= MAX_CANDIDATES) break
    if (typeof rawCandidate !== 'object' || rawCandidate === null) continue
    const c = rawCandidate as Record<string, unknown>
    if (
      !isNonEmptyString(c.title) || c.title.length > MAX_TITLE_CHARS ||
      !includes(TARGET_KINDS, c.kind) ||
      typeof c.decomposable !== 'boolean' ||
      !isNonEmptyString(c.decomposeReason) ||
      !isNonEmptyString(c.reason) || c.reason.length > MAX_REASON_CHARS ||
      !isConfidence(c.confidence)
    ) continue
    const type = c.type === undefined ? TYPE_BY_KIND[c.kind] : c.type
    if (!includes(TARGET_TYPES, type)) continue
    const key = normalizeForMatch(c.title)
    if (seenTitles.has(key)) continue
    seenTitles.add(key)
    const gloss = isNonEmptyString(c.gloss)
      ? c.gloss.slice(0, MAX_TARGET_DETAIL_CHARS)
      : c.reason.slice(0, 80)
    const explicitDecomposition =
      EXPLICIT_DECOMPOSITION.test(c.decomposeReason) &&
      !SPECULATIVE_DECOMPOSITION.test(c.decomposeReason)
    const decomposable = ATOMIC_KINDS.has(c.kind)
      ? false
      : c.decomposable && explicitDecomposition
    if (rawIndex === o.recommended) requested = candidates.length
    candidates.push({
      title: c.title, gloss, type, kind: c.kind,
      decomposable, decomposeReason: c.decomposeReason.slice(0, MAX_TARGET_DETAIL_CHARS),
      reason: c.reason, confidence: c.confidence,
      lens: LENS_BY_TARGET_TYPE[type],
    })
  }
  if (candidates.length === 0) return null

  let recommended = requested >= 0 && candidates[requested].decomposable
    ? requested
    : candidates.findIndex((c) => c.decomposable)

  if (recommended >= 0) {
    const rec = candidates[recommended]
    if (rec.type === 'conclusion' && isDefinitionalTitle(rec.title)) {
      const alt = candidates.findIndex((c, i) =>
        i !== recommended && c.decomposable && c.type === 'conclusion' && !isDefinitionalTitle(c.title))
      if (alt >= 0) recommended = alt
    }
  }
  if (recommended < 0 && candidates.length > 0) {
    // Still let the user proceed: pick the most confident candidate and rely on
    // the explanation-frame fallback to grow the graph.
    recommended = candidates.reduce(
      (best, c, i) => (c.confidence > candidates[best].confidence ? i : best),
      0,
    )
    return { candidates, recommended, note: NO_DECOMPOSABLE_NOTE }
  }
  if (recommended !== requested) {
    return { candidates, recommended, note: '已调整推荐，优先选择可拆解的目标。' }
  }
  return { candidates, recommended }
}

export async function extractTargetsResponse(request: Request, headers: Record<string, string>): Promise<Response> {
  const config = llmConfig()
  if (!config) {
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

  const output = await generate(config, buildTargetsSystemPrompt(),
    JSON.stringify({ paperText: targetsContext(paperText) }), { repair: true })
  if (!output) return Response.json({ ok: false, error: 'upstream_error' }, { status: 502, headers })
  const result = validateTargetsOutput(output.value)
  if (!result) return Response.json({ ok: false, error: 'invalid_json' }, { status: 400, headers })
  return Response.json({ ok: true, ...result }, { headers })
}
