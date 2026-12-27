import { limiter, type LimitDeny } from './rateLimit.ts'
import { expand } from './expand.ts'
import { extractTargetsResponse } from './targets.ts'
import { fetchFiguresResponse } from './figures.ts'

const routes = { expand, targets: extractTargetsResponse, figures: fetchFiguresResponse }
const headers = { 'Cache-Control': 'no-store' }

function limitedResponse(decision: LimitDeny, headers: Record<string, string>): Response {
  return Response.json(
    { ok: false, error: decision.reason },
    { status: 429, headers: { ...headers, 'Retry-After': String(decision.retryAfter) } },
  )
}

async function withLimit(kind: keyof typeof routes, request: Request) {
  const gate = limiter.checkRequest(kind, request)
  if (!gate.ok) return limitedResponse(gate, headers)
  try {
    return await routes[kind](request, headers)
  } finally {
    gate.release()
  }
}

export async function handler(request: Request): Promise<Response> {
  const path = new URL(request.url).pathname
  const kind = (['health', 'expand', 'targets', 'figures'] as const).find(k => path.endsWith('/' + k))
  if (!kind) return Response.json({ ok: false, error: 'not_found' }, { status: 404, headers })
  const method = kind === 'health' ? 'GET' : 'POST'
  if (request.method !== method) {
    return Response.json({ ok: false, error: 'method_not_allowed' },
      { status: 405, headers: { ...headers, Allow: method } })
  }
  if (kind === 'health') {
    return Response.json({ ok: true, service: 'prereq', mode: 'sites-function' }, { headers })
  }
  return withLimit(kind, request)
}
