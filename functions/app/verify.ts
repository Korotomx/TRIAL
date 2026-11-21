export type Support = 'yes' | 'partial' | 'no' | 'unchecked'

export interface QuotableChild {
  id: string
  oneLine: string
  confidence: number
  source: { section: string; quote: string }
}

export interface JudgeVerdict {
  support: 'yes' | 'partial' | 'no'
  reason: string
}

/** Quotes shorter than this are too easy to match by accident ("the model"). */
export const MIN_QUOTE_CHARS = 24

export function normalizeForMatch(input: string): string {
  let text = input.normalize('NFKC')
  text = text
    .replace(/[‘’′]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—−]/g, '-')
    .replace(/ /g, ' ')
  return text.replace(/\s+/g, ' ').trim().toLowerCase()
}

/** True only when quote appears verbatim (whitespace/case/quote punctuation normalized) in paperText. */
export function isVerbatimQuote(quote: string, paperText: string): boolean {
  const q = normalizeForMatch(quote)
  if (q.length < MIN_QUOTE_CHARS) return false
  return normalizeForMatch(paperText).includes(q)
}

export function buildJudgeSystemPrompt(): string {
  return [
    '你是引文核验器。给定若干条「引文 quote」与「节点一句话 oneLine」。',
    '判断 quote 是否直接支持 oneLine，只依据 quote 文本判断，不要补充论文其他知识。',
    '只输出一个 JSON 对象，不要输出任何其他文字或 Markdown 代码块。',
    '格式：{"items":[{"id":"...","support":"yes|partial|no","reason":"一句话"}]}',
    '- yes：引文直接陈述或明确蕴含 oneLine 的核心主张；',
    '- partial：引文只支持一部分，或需要额外假设才能连到 oneLine；',
    '- no：引文与 oneLine 无关（例如引文讲 multi-head，却用来支撑 self-attention）。',
    '每个输入 id 都要出现一次。',
  ].join('\n')
}

export function buildJudgePayload(items: { id: string; oneLine: string; quote: string }[]): string {
  return JSON.stringify({ items })
}

export function parseJudgeOutput(raw: unknown, ids: readonly string[]): Map<string, JudgeVerdict> {
  const verdicts = new Map<string, JudgeVerdict>()
  if (typeof raw !== 'object' || raw === null) return verdicts
  const items = (raw as Record<string, unknown>).items
  if (!Array.isArray(items)) return verdicts
  const allowed = new Set(ids)
  for (const item of items) {
    if (typeof item !== 'object' || item === null) continue
    const o = item as Record<string, unknown>
    if (typeof o.id !== 'string' || !allowed.has(o.id)) continue
    if (o.support !== 'yes' && o.support !== 'partial' && o.support !== 'no') continue
    verdicts.set(o.id, {
      support: o.support,
      reason: typeof o.reason === 'string' ? o.reason.slice(0, 300) : '',
    })
  }
  return verdicts
}

export interface AppliedVerdicts<T extends QuotableChild> {
  children: T[]
  semanticDropped: number
  partial: number
  unchecked: number
}

/**
 * Drops children the judge marked `no`; lowers confidence and tags `partial`.
 * A null map means the verifier call failed: keep children but mark them `unchecked`.
 */
export function applyVerdicts<T extends QuotableChild>(
  children: T[],
  verdicts: Map<string, JudgeVerdict> | null,
): AppliedVerdicts<T> {
  const kept: T[] = []
  let semanticDropped = 0
  let partial = 0
  let unchecked = 0

  for (const child of children) {
    const verdict = verdicts?.get(child.id)
    if (verdict?.support === 'no') {
      semanticDropped += 1
      continue
    }
    const support: Support = verdict?.support ?? 'unchecked'
    if (support === 'partial') partial += 1
    if (support === 'unchecked') unchecked += 1
    const confidence = support === 'partial'
      ? Math.round(child.confidence * 0.7 * 100) / 100
      : child.confidence
    kept.push({
      ...child,
      confidence,
      source: {
        ...child.source,
        verified: support === 'yes' || support === 'partial',
        support,
        ...(verdict ? { supportReason: verdict.reason.slice(0, 300) } : {}),
      },
    })
  }

  return { children: kept, semanticDropped, partial, unchecked }
}
