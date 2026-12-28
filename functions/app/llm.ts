import { UPSTREAM_TIMEOUT_MS, type LlmConfig } from './config.ts'

const DAY_MS = 86_400_000
let daily: { start: number, calls: number, tokens: number } | undefined

export function resetBudgetForTests() {
  daily = undefined
}

export class BudgetExhausted extends Error {
  retryAfter: number

  constructor(retryAfter: number) {
    super('budget_exhausted')
    this.retryAfter = retryAfter
  }
}

function positiveInt(key: string, fallback: number) {
  const n = Number(Deno.env.get(key))
  return Number.isSafeInteger(n) && n > 0 ? n : fallback
}

function reserve({ attempts }: LlmConfig, estimate: number) {
  if (attempts.used >= positiveInt('LLM_MAX_ATTEMPTS_PER_REQUEST', 12)) {
    throw new BudgetExhausted(1)
  }
  const now = Date.now()
  const window = daily && now - daily.start < DAY_MS ? daily : { start: now, calls: 0, tokens: 0 }
  if (window.calls >= positiveInt('LLM_DAILY_CALL_BUDGET', 300) ||
      window.tokens + estimate > positiveInt('LLM_DAILY_TOKEN_BUDGET', 500_000)) {
    throw new BudgetExhausted(Math.ceil((window.start + DAY_MS - now) / 1000))
  }
  // Reserve synchronously. Transport failures and missing usage keep the estimate.
  attempts.used++
  window.calls++
  window.tokens += estimate
  daily = window
  return window
}

async function callLlm(
  config: LlmConfig,
  systemPrompt: string, userPayload: string, useJsonMode: boolean, temperature = 0.2,
  timeoutMs = UPSTREAM_TIMEOUT_MS,
) {
  const { baseUrl, apiKey, model } = config
  const maxTokens = positiveInt('LLM_MAX_TOKENS', 3000)
  const body: Record<string, unknown> = {
    model,
    max_tokens: maxTokens,
    temperature,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPayload },
    ],
  }
  if (useJsonMode) body.response_format = { type: 'json_object' }
  const estimate = systemPrompt.length + userPayload.length + maxTokens
  const budget = reserve(config, estimate)
  const response = await fetch(`${baseUrl.replace(/\/+$/, '')}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  })
  const data = await response.json().catch(() => null) as {
    usage?: { total_tokens?: unknown }
    choices?: { message?: { content?: unknown } }[]
  } | null
  const actual = data?.usage?.total_tokens
  if (typeof actual === 'number' && Number.isSafeInteger(actual) && actual > 0) {
    // Settle against the original window even if the day rolled over mid-fetch.
    budget.tokens += actual - estimate
  }
  const content = data?.choices?.[0]?.message?.content
  return { ok: response.ok, status: response.status, content: typeof content === 'string' ? content : null }
}

function parseJsonLoose(raw: string): unknown {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  try {
    return JSON.parse(cleaned)
  } catch {
    const start = cleaned.indexOf('{')
    const end = cleaned.lastIndexOf('}')
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1))
      } catch {
        return null
      }
    }
    return null
  }
}

// A transport failure is distinct from malformed content. Only syntax errors
// warrant a second generation, never a conflicting graph or invalid schema.
export async function generate(
  config: LlmConfig, system: string, payload: string,
  { temperature = 0.2, timeout = UPSTREAM_TIMEOUT_MS, repair = false } = {},
): Promise<{ value: unknown } | null> {
  try {
    let useJsonMode = true
    let response = await callLlm(config, system, payload, useJsonMode, temperature, timeout)
    if ([400, 404, 422].includes(response.status)) {
      useJsonMode = false
      response = await callLlm(config, system, payload, useJsonMode, temperature, timeout)
    }
    if (!response.ok) return null
    const { content } = response
    const value = content === null ? null : parseJsonLoose(content)
    if (value !== null || !repair || content?.trim() === 'null') return { value }
    try {
      const retry = await callLlm(config,
        system + '\n上一次输出不是合法 JSON。这次只输出一个合法 JSON 对象，不要 Markdown、不要解释。',
        payload, useJsonMode, 0, timeout)
      const fixed = retry.ok ? retry.content : null
      return { value: fixed === null ? null : parseJsonLoose(fixed) }
    } catch (err) {
      if (err instanceof BudgetExhausted) throw err
      return { value: null }
    }
  } catch (err) {
    if (err instanceof BudgetExhausted) throw err
    return null
  }
}
