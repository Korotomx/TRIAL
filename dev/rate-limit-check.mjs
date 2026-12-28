import assert from 'node:assert/strict'

const env = new Map([
  ['LLM_API_KEY', 'test-key'],
  ['LLM_BASE_URL', 'https://llm.example'],
  ['LLM_MODEL', 'test-model'],
])
globalThis.Deno = { env: { get: (key) => env.get(key) } }

const TARGETS_PAYLOAD = {
  candidates: [{
    title: 'attention 可以替代 recurrence 完成序列转换',
    gloss: '让模型并行读取整句',
    type: 'conclusion',
    kind: 'mechanism',
    decomposable: true,
    decomposeReason: '材料先描述编码器层，然后描述注意力如何跨位置混合信息',
    reason: '材料给出了完整机制',
    confidence: 0.9,
  }],
  recommended: 0,
}

const EXPAND_PAYLOAD = {
  status: 'ill_structured',
  children: [],
  edges: [],
  stopReason: 'rate limit test',
}

let hangExpand = false
let pendingExpand = []
let upstreamCalls = 0

globalThis.fetch = async (_url, init) => {
  upstreamCalls += 1
  const body = JSON.parse(init.body)
  const system = body.messages[0].content
  if (system.includes('目标抽取器')) return llmResponse(TARGETS_PAYLOAD)
  if (system.includes('引文核验器')) return llmResponse({ items: [] })
  if (hangExpand) {
    return new Promise((resolve) => {
      pendingExpand.push(() => resolve(llmResponse(EXPAND_PAYLOAD)))
    })
  }
  return llmResponse(EXPAND_PAYLOAD)
}

function llmResponse(payload) {
  return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(payload) } }] }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

function targetsRequest(ip, internalKey) {
  const headers = { 'content-type': 'application/json', 'x-forwarded-for': ip }
  if (internalKey) headers['x-internal-key'] = internalKey
  return new Request('https://example.qoder.zone/functions/v1/app/targets', {
    method: 'POST',
    headers,
    body: JSON.stringify({ paperText: 'attention can replace recurrence for sequence transduction.' }),
  })
}

function expandRequest(ip) {
  return new Request('https://example.qoder.zone/functions/v1/app/expand', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify({
      target: 'attention 可以替代 recurrence',
      node: {
        id: 'goal', title: 'attention 可以替代 recurrence', oneLine: '测试目标',
        whyNeeded: '测试', type: 'goal', status: 'structured',
      },
      lens: 'concept',
      maxChildren: 3,
      allowExternal: false,
      paperText: 'attention can replace recurrence for sequence transduction.',
    }),
  })
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const { handler } = await import('../functions/app/handler.ts')
const { limiter } = await import('../functions/app/rateLimit.ts')

async function body(response) {
  return response.json()
}

// 1) 11th /targets from one IP is rejected.
limiter.resetForTests()
for (let i = 1; i <= 10; i += 1) {
  const response = await handler(targetsRequest('198.51.100.10'))
  assert.equal(response.status, 200, `targets call ${i}`)
}
const eleventh = await handler(targetsRequest('198.51.100.10'))
assert.equal(eleventh.status, 429)
assert.equal((await body(eleventh)).error, 'rate_limited')
assert.ok(Number(eleventh.headers.get('retry-after')) > 0, 'Retry-After present')

// 2) A matching legacy header consumes quota and cannot bypass an exhausted limit.
limiter.resetForTests()
env.set('RATE_LIMIT_BYPASS', 'demo-bypass')
const beforeLegacy = upstreamCalls
for (let i = 1; i <= 10; i += 1) {
  const response = await handler(targetsRequest('198.51.100.11', 'demo-bypass'))
  assert.equal(response.status, 200, `legacy header call ${i}`)
}
assert.equal(upstreamCalls, beforeLegacy + 10)
for (const key of ['demo-bypass', undefined]) {
  const rejected = await handler(targetsRequest('198.51.100.11', key))
  assert.equal(rejected.status, 429)
  assert.deepEqual(await body(rejected), { ok: false, error: 'rate_limited' })
  assert.ok(Number(rejected.headers.get('retry-after')) > 0)
  assert.equal(upstreamCalls, beforeLegacy + 10)
}
env.delete('RATE_LIMIT_BYPASS')

// 3) Different IPs have independent buckets.
limiter.resetForTests()
for (const ip of ['198.51.100.20', '198.51.100.21']) {
  for (let i = 1; i <= 10; i += 1) {
    const response = await handler(targetsRequest(ip))
    assert.equal(response.status, 200, `${ip} call ${i}`)
  }
}
assert.equal((await handler(targetsRequest('198.51.100.20'))).status, 429)
assert.equal((await handler(targetsRequest('198.51.100.21'))).status, 429)

// 4) The per-instance concurrency gate rejects overflow immediately.
limiter.resetForTests()
env.set('RATE_MAX_CONCURRENCY', '4')
hangExpand = true
pendingExpand = []
const inFlight = []
const early = []
for (let i = 0; i < 5; i += 1) {
  inFlight.push(
    handler(expandRequest('198.51.100.30')).then(async (response) => {
      early.push({ status: response.status, body: await body(response) })
      return response
    }),
  )
}
await sleep(150)
assert.ok(
  early.some((entry) => entry.status === 429 && entry.body.error === 'busy'),
  'at least one concurrent expand is busy',
)
assert.equal(pendingExpand.length, 4, 'four calls reached the upstream')
for (const release of pendingExpand) release()
await Promise.all(inFlight)
hangExpand = false
env.delete('RATE_MAX_CONCURRENCY')

// 5) The global daily cap applies across different IPs.
limiter.resetForTests()
env.set('GLOBAL_EXPAND_PER_DAY', '2')
const first = await handler(expandRequest('198.51.100.40'))
const second = await handler(expandRequest('198.51.100.41'))
assert.equal(first.status, 200)
assert.equal(second.status, 200)
const third = await handler(expandRequest('198.51.100.42'))
assert.equal(third.status, 429)
assert.equal((await body(third)).error, 'rate_limited')
env.delete('GLOBAL_EXPAND_PER_DAY')

console.log(`rate-limit: all checks passed (upstream calls: ${upstreamCalls})`)