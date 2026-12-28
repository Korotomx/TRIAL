import { llmConfig } from './config.ts'
import { BudgetExhausted } from './llm.ts'
import { limiter } from './rateLimit.ts'
import { expand } from './expand.ts'
import { extractTargetsResponse } from './targets.ts'
import { fetchFiguresResponse } from './figures.ts'

const routes = { expand, targets: extractTargetsResponse, figures: fetchFiguresResponse }
const headers = { 'Cache-Control': 'no-store' }
const MAX_REQUEST_BYTES = 2_000_000
const loopback = new Set(['localhost', '127.0.0.1', '[::1]'])

function errorResponse(status: number, error: string, retryAfter?: number): Response {
  const responseHeaders = new Headers(headers)
  if (retryAfter !== undefined) responseHeaders.set('Retry-After', String(retryAfter))
  return Response.json({ ok: false, error }, { status, headers: responseHeaders })
}

function allowedOrigin(url: URL, origin: string | null): boolean {
  if (origin === null || origin === url.origin) return true
  let source: URL
  try {
    source = new URL(origin)
  } catch {
    return false
  }
  if (source.origin !== origin || !['http:', 'https:'].includes(source.protocol)) return false
  if (loopback.has(url.hostname) && loopback.has(source.hostname)) return true
  return Deno.env.get('ALLOWED_ORIGINS')?.split(',').some(entry => entry.trim() === origin) ?? false
}

async function readBody(request: Request): Promise<string | Response> {
  const reader = request.body?.getReader()
  if (!reader) return ''
  const decoder = new TextDecoder()
  let bytes = 0
  let text = ''
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) return text + decoder.decode()
      bytes += value.byteLength
      if (bytes > MAX_REQUEST_BYTES) {
        void reader.cancel().catch(() => {})
        return errorResponse(413, 'payload_too_large')
      }
      text += decoder.decode(value, { stream: true })
    }
  } catch {
    return errorResponse(400, 'invalid_input')
  } finally {
    reader.releaseLock()
  }
}

export async function handler(request: Request): Promise<Response> {
  const url = new URL(request.url)
  const kind = (['health', 'expand', 'targets', 'figures'] as const).find(k => url.pathname.endsWith('/' + k))
  if (!kind) return errorResponse(404, 'not_found')
  const method = kind === 'health' ? 'GET' : 'POST'
  if (request.method !== method) {
    return Response.json({ ok: false, error: 'method_not_allowed' },
      { status: 405, headers: { ...headers, Allow: method } })
  }
  const disabled = Deno.env.get('LLM_DISABLED')?.trim().toLowerCase()
  const llmEnabled = disabled !== '1' && disabled !== 'true'
  if (kind === 'health') {
    return Response.json({
      ok: true, service: 'prereq', mode: 'sites-function', llmConfigured: !!llmConfig(), llmEnabled,
    }, { headers })
  }
  if (!llmEnabled) return errorResponse(503, 'service_disabled')
  if (!allowedOrigin(url, request.headers.get('origin'))) return errorResponse(403, 'forbidden_origin')
  const mediaType = request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase()
  if (mediaType !== 'application/json') return errorResponse(415, 'unsupported_media_type')
  if (Number(request.headers.get('content-length')) > MAX_REQUEST_BYTES) {
    return errorResponse(413, 'payload_too_large')
  }

  const gate = limiter.checkRequest(kind, request)
  if (!gate.ok) return errorResponse(429, gate.reason, gate.retryAfter)
  try {
    const body = await readBody(request)
    if (body instanceof Response) return body
    return await routes[kind](body, headers)
  } catch (err) {
    if (err instanceof BudgetExhausted) return errorResponse(429, err.message, err.retryAfter)
    throw err
  } finally {
    gate.release()
  }
}
