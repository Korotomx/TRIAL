import { UPSTREAM_TIMEOUT_MS, type LlmConfig } from './config.ts'

async function callLlm(
  baseUrl: string, apiKey: string, model: string,
  systemPrompt: string, userPayload: string, useJsonMode: boolean, temperature = 0.2,
  timeoutMs = UPSTREAM_TIMEOUT_MS,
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
    signal: AbortSignal.timeout(timeoutMs),
  })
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

async function readLlmContent(upstream: Response): Promise<string | null> {
  try {
    const data = await upstream.json() as { choices?: { message?: { content?: unknown } }[] }
    const content = data.choices?.[0]?.message?.content
    return typeof content === 'string' ? content : null
  } catch {
    return null
  }
}

// A transport failure is distinct from malformed content. Only syntax errors
// warrant a second generation, never a conflicting graph or invalid schema.
export async function generate(
  config: LlmConfig, system: string, payload: string,
  { temperature = 0.2, timeout = UPSTREAM_TIMEOUT_MS, repair = false } = {},
): Promise<{ value: unknown } | null> {
  const { baseUrl, apiKey, model } = config
  try {
    let response = await callLlm(baseUrl, apiKey, model, system, payload, true, temperature, timeout)
    if ([400, 404, 422].includes(response.status)) {
      response = await callLlm(baseUrl, apiKey, model, system, payload, false, temperature, timeout)
    }
    if (!response.ok) return null
    const content = await readLlmContent(response)
    const value = content === null ? null : parseJsonLoose(content)
    if (value !== null || !repair || content?.trim() === 'null') return { value }
    try {
      const retry = await callLlm(baseUrl, apiKey, model,
        system + '\n上一次输出不是合法 JSON。这次只输出一个合法 JSON 对象，不要 Markdown、不要解释。',
        payload, true, 0, timeout)
      const fixed = retry.ok ? await readLlmContent(retry) : null
      return { value: fixed === null ? null : parseJsonLoose(fixed) }
    } catch {
      return { value: null }
    }
  } catch {
    return null
  }
}
