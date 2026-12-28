import assert from 'node:assert/strict'
import { beforeEach, afterEach, test } from 'node:test'
import { ApiError, apiErrorMessage, expandNode } from '../src/lib/api.ts'

const env = new Map()
globalThis.Deno = { env: { get: key => env.get(key) } }
const { handler } = await import('../functions/app/handler.ts')
const { limiter } = await import('../functions/app/rateLimit.ts')
const llm = await import('../functions/app/llm.ts')

const site = 'https://example.test'
const paperText = 'A source sentence with at least 24 chars.'
const expand = {
  target: 'A', paperText, lens: 'concept',
  node: { id: 'r', title: 'T', oneLine: 'L', whyNeeded: 'W', type: 'goal', status: 'unknown' },
}
const target = {
  candidates: [{ title: 'A', kind: 'fact', decomposable: false, decomposeReason: 'x', reason: 'y', confidence: 1 }],
  recommended: 0,
}
const atomic = { status: 'atomic_fact', children: [], edges: [] }
const stopped = { status: 'ill_structured', children: [], edges: [] }
function completion(value = target, tokens) {
  const content = typeof value === 'string' ? value : JSON.stringify(value)
  return Response.json({ choices: [{ message: { content } }], usage: { total_tokens: tokens } })
}

const calls = []
let reply, expectedMax
globalThis.fetch = async (url, init) => {
  const body = init?.body && JSON.parse(init.body)
  calls.push({ url, body })
  return reply(body, calls.length)
}
beforeEach(() => {
  env.clear()
  env.set('LLM_API_KEY', 'stub')
  env.set('LLM_MODEL', 'model')
  env.set('LLM_BASE_URL', 'https://llm.test')
  limiter.resetForTests()
  llm.resetBudgetForTests()
  calls.length = 0
  expectedMax = 3000
  reply = () => completion()
})
afterEach(() => {
  for (const { url, body } of calls) {
    assert.equal(url, 'https://llm.test/chat/completions')
    assert.equal(body.max_tokens, expectedMax)
    assert.ok(Number.isSafeInteger(body.max_tokens) && body.max_tokens > 0)
  }
})

function post(route = 'targets', headers = {}, body, base = site) {
  return handler(new Request(base + '/' + route, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers },
    body: body ?? JSON.stringify(route === 'expand' ? expand : route === 'figures' ? { arxivId: '1706.03762' } : { paperText }),
    duplex: 'half',
  }))
}
async function denied(request, status, error, count = 0) {
  const response = await request
  assert.equal(response.status, status)
  assert.deepEqual(await response.json(), { ok: false, error })
  if (status === 429) assert.match(response.headers.get('retry-after'), /^[1-9]\d*$/)
  assert.equal(calls.length, count)
}

test('invalid output limits fall back to a positive default', async () => {
  for (const cap of ['0', '-1', '1.5', 'Infinity']) {
    env.set('LLM_MAX_TOKENS', cap)
    assert.equal((await post()).status, 200)
  }
  assert.equal(calls.length, 4)
})

test('mode fallback counts and repair cannot swallow budget denial', async () => {
  env.set('LLM_MAX_TOKENS', '777')
  expectedMax = 777
  env.set('LLM_MAX_ATTEMPTS_PER_REQUEST', '2')
  reply = (_, n) => n === 1 ? new Response(null, { status: 422 }) : completion('{')
  await denied(post(), 429, 'budget_exhausted', 2)
  assert.deepEqual(calls.map(c => !!c.body.response_format), [true, false])
})

test('repair, frame and forced external spend attempts from the same request', async () => {
  env.set('LLM_MAX_ATTEMPTS_PER_REQUEST', '3')
  reply = (_, n) => completion(['{', atomic, { children: [] }, atomic][n - 1])
  await denied(post('expand'), 429, 'budget_exhausted', 3)
  assert.equal(calls[1].body.temperature, 0)
  assert.match(calls[2].body.messages[0].content, /理解框架/)
  env.set('LLM_MAX_ATTEMPTS_PER_REQUEST', '4')
  calls.length = 0
  assert.equal((await post('expand')).status, 200)
  assert.equal(calls.length, 4)
  assert.equal(JSON.parse(calls[3].body.messages[1].content).forceExternal, true)
})

test('judge model uses the same attempt budget', async () => {
  env.set('LLM_MAX_ATTEMPTS_PER_REQUEST', '1')
  env.set('LLM_JUDGE_MODEL', 'judge')
  reply = () => completion({
    status: 'structured',
    children: [{ title: 't', oneLine: 'l', whyNeeded: 'w', type: 'concept', source: { quote: paperText }, confidence: 1 }],
    edges: [{ from: 'child-1', to: 'r', type: 'requires', required: true, warrant: 'w', confidence: 1 }],
  })
  await denied(post('expand'), 429, 'budget_exhausted', 1)
  env.set('LLM_MAX_ATTEMPTS_PER_REQUEST', '2')
  assert.equal((await post('expand')).status, 200)
  assert.deepEqual(calls.map(c => c.body.model), ['model', 'model', 'judge'])
})

test('interleaved expands each have two attempts', async () => {
  env.set('LLM_MAX_ATTEMPTS_PER_REQUEST', '2')
  const first = Promise.withResolvers()
  const resume = Promise.withResolvers()
  reply = async (body, n) => {
    if (n === 1) {
      first.resolve()
      await resume.promise
    }
    return body.response_format ? new Response(null, { status: 400 }) : completion(stopped)
  }
  const a = post('expand')
  await first.promise
  const b = await post('expand')
  resume.resolve()
  assert.equal((await a).status, 200)
  assert.equal(b.status, 200)
  assert.deepEqual(calls.map(c => !!c.body.response_format), [true, true, false, false])
})

test('daily calls include HTTP failures and reset only after 24 hours', async t => {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  env.set('LLM_DAILY_CALL_BUDGET', '2')
  reply = (_, n) => n === 1 ? new Response(null, { status: 404 }) : completion()
  assert.equal((await post()).status, 200)
  now += 86_399_999
  await denied(post('expand'), 429, 'budget_exhausted', 2)
  now++
  assert.equal((await post()).status, 200)
  assert.equal(calls.length, 3)
})

test('usage replaces the estimate and tokens are reserved during pending fetches', async () => {
  env.set('LLM_DAILY_TOKEN_BUDGET', '6000')
  const pending = Promise.withResolvers()
  const resume = Promise.withResolvers()
  reply = async (_, n) => {
    if (n === 1) {
      pending.resolve()
      await resume.promise
      return completion(target, 25)
    }
    return completion(target, 5975)
  }
  const first = post()
  await pending.promise
  await denied(post(), 429, 'budget_exhausted', 1)
  resume.resolve()
  assert.equal((await first).status, 200)
  assert.equal((await post()).status, 200)
  await denied(post(), 429, 'budget_exhausted', 2)
})

test('without usage the estimated prompt and maximum completion remain charged', async () => {
  env.set('LLM_DAILY_TOKEN_BUDGET', '6000')
  assert.equal((await post()).status, 200)
  await denied(post(), 429, 'budget_exhausted', 1)
})

test('an oversized estimate is refused even on the first attempt', async () => {
  env.set('LLM_DAILY_TOKEN_BUDGET', '1')
  await denied(post(), 429, 'budget_exhausted')
})

test('health exposes only readiness flags and disabled routes never fetch', async () => {
  async function health(llmConfigured, llmEnabled) {
    const response = await handler(new Request(site + '/health'))
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), {
      ok: true, service: 'prereq', mode: 'sites-function', llmConfigured, llmEnabled,
    })
  }
  await health(true, true)
  for (const value of ['1', 'true']) {
    env.set('LLM_DISABLED', value)
    await health(true, false)
    for (const route of ['targets', 'expand', 'figures']) await denied(post(route), 503, 'service_disabled')
  }
  env.set('LLM_DISABLED', 'false')
  env.delete('LLM_API_KEY')
  await health(false, true)
  await denied(post(), 503, 'service_not_configured')
})

test('only JSON media type passes, including charset parameters', async () => {
  for (const type of ['text/plain', 'application/jsonp', 'application/json+foo']) {
    await denied(post('targets', { 'content-type': type }), 415, 'unsupported_media_type')
  }
  await denied(handler(new Request(site + '/expand', { method: 'POST' })), 415, 'unsupported_media_type')
  assert.equal((await post('targets', { 'content-type': 'Application/JSON; charset=utf-8' })).status, 200)
  assert.equal(calls.length, 1)
})

test('reject declared or streamed excess bytes before draining or parsing the body', async () => {
  const oversized = 'payload_too_large'
  const declared = new Request(site + '/figures', {
    method: 'POST', headers: { 'content-type': 'application/json', 'content-length': '2000001' }, body: '{}',
  })
  await denied(handler(declared), 413, oversized)
  assert.equal(declared.bodyUsed, false)
  let cancelled = false
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(2_000_000))
      controller.enqueue(Uint8Array.of(1))
    },
    pull() { throw new Error('read beyond limit') },
    cancel() { cancelled = true },
  }, { highWaterMark: 0 })
  await denied(post('expand', { 'content-length': '10' }, stream), 413, oversized)
  assert.ok(cancelled)
  // Keep the JSON below the old character limit while exceeding the byte limit.
  const exact = JSON.stringify({ paperText, padding: '界'.repeat(666_600) })
  const padded = exact + ' '.repeat(2_000_000 - Buffer.byteLength(exact))
  await denied(post('targets', {}, padded + ' '), 413, oversized)
  assert.equal((await post('targets', {}, padded)).status, 200)
  assert.equal(calls.length, 1)
})

test('origin validation is exact and loopback exceptions require a local host', async () => {
  env.set('ALLOWED_ORIGINS', 'https://a.test, https://b.test ')
  for (const origin of ['', 'null', site + '.other', 'https://a.test.evil', 'http://localhost:5173']) {
    await denied(post('targets', { origin }), 403, 'forbidden_origin')
  }
  const local = 'http://127.0.0.1:8787'
  for (const origin of ['http://localhost.evil', 'http://localhost:5173/path', 'bad']) {
    await denied(post('expand', { origin }, undefined, local), 403, 'forbidden_origin')
  }
  for (const headers of [{}, { origin: site }, { origin: 'https://b.test' }]) {
    assert.equal((await post('targets', headers)).status, 200)
  }
  assert.equal((await post('targets', { origin: 'http://localhost:5173' }, undefined, local)).status, 200)
  assert.equal((await post('targets', { origin: local }, undefined, 'http://localhost:8080')).status, 200)
  assert.equal(calls.length, 5)
})

test('legacy internal header never bypasses limits or avoids accounting', async () => {
  env.set('RATE_LIMIT_BYPASS', 'old')
  env.set('RATE_TARGETS_PER_HOUR', '1')
  const headers = { 'x-internal-key': 'old' }
  assert.equal((await post('targets', headers)).status, 200)
  await denied(post('targets', headers), 429, 'rate_limited', 1)
  await denied(post(), 429, 'rate_limited', 1)
})

test('frontend shows a specific message for each rejection', () => {
  const fallback = apiErrorMessage(new ApiError('unknown'))
  const codes = ['budget_exhausted', 'service_disabled', 'forbidden_origin', 'unsupported_media_type', 'payload_too_large']
  const messages = codes.map(code => apiErrorMessage(new ApiError(code)))
  assert.ok(messages.every(message => message.trim() && message !== fallback))
  assert.equal(new Set(messages).size, codes.length)
})

test('denial before the first fetch does not start the 24 hour window', async t => {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  env.set('LLM_DAILY_CALL_BUDGET', '1')
  env.set('LLM_DAILY_TOKEN_BUDGET', '6000')
  await denied(post('targets', {}, JSON.stringify({ paperText: 'x'.repeat(8000) })), 429, 'budget_exhausted')
  now += 23 * 3_600_000
  assert.equal((await post()).status, 200)
  now += 3_600_000
  await denied(post(), 429, 'budget_exhausted', 1)
})

test('late usage from the previous day cannot refund the new window', async t => {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  env.set('LLM_DAILY_TOKEN_BUDGET', '6000')
  const pending = Promise.withResolvers()
  const resume = Promise.withResolvers()
  reply = async (_, n) => {
    if (n === 1) {
      pending.resolve()
      await resume.promise
      return completion(target, 10)
    }
    return completion()
  }
  const old = post()
  await pending.promise
  now += 86_400_000
  assert.equal((await post()).status, 200)
  resume.resolve()
  assert.equal((await old).status, 200)
  await denied(post(), 429, 'budget_exhausted', 2)
})

test('transport failures spend attempts and cannot trigger extra fetches', async () => {
  env.set('LLM_DAILY_CALL_BUDGET', '1')
  reply = () => { throw new Error('offline fixture') }
  await denied(post(), 502, 'upstream_error', 1)
  await denied(post(), 429, 'budget_exhausted', 1)
})

test('client rejects a budget denial without changing the expansion input', async t => {
  env.set('LLM_DAILY_TOKEN_BUDGET', '1')
  const before = structuredClone(expand)
  const upstream = globalThis.fetch
  t.mock.method(globalThis, 'fetch', (url, init) => url.startsWith('/')
    ? handler(new Request(site + url, init))
    : upstream(url, init))
  await assert.rejects(expandNode(expand), err => err instanceof ApiError && err.code === 'budget_exhausted')
  assert.deepEqual(expand, before)
  assert.equal(calls.length, 0)
})
