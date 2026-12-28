export const MAX_BODY_CHARS = 900_000
export const UPSTREAM_TIMEOUT_MS = 60_000
export const JUDGE_TIMEOUT_MS = 20_000

export function llmConfig() {
  const apiKey = Deno.env.get('LLM_API_KEY')
  const baseUrl = Deno.env.get('LLM_BASE_URL')
  const model = Deno.env.get('LLM_MODEL')
  if (!apiKey || !baseUrl || !model) return null
  const judgeModel = Deno.env.get('LLM_JUDGE_MODEL')?.trim() || model
  // One config per request. The judge's shallow copy shares this counter.
  return { apiKey, baseUrl, model, judgeModel, attempts: { used: 0 } }
}

export type LlmConfig = NonNullable<ReturnType<typeof llmConfig>>
