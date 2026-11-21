import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const paperText = readFileSync(join(root, 'PAPER_TEXT.md'), 'utf8')

globalThis.Deno = { env: { get: () => 'test-key' } }

let mockPayload = {}
const originalFetch = globalThis.fetch
globalThis.fetch = async () => new Response(
  JSON.stringify({ choices: [{ message: { content: JSON.stringify(mockPayload) } }] }),
  { status: 200, headers: { 'content-type': 'application/json' } },
)

const { handler } = await import('../functions/app/handler.ts')

function post(body) {
  return handler(new Request('https://example.qoder.zone/functions/v1/app/targets', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }))
}

const candidate = (title, type, extra = {}) => ({
  title, type, reason: '推荐理由', confidence: 0.9, ...extra,
})

// 1. Four candidates: one illegal type, one duplicate title (of the dropped
//    illegal one) -> three legal, unique candidates survive; lens derived.
mockPayload = {
  candidates: [
    candidate('self-attention 可以替代 recurrence 做序列转换', 'conclusion'),
    candidate('重复标题候选', 'claim'),
    candidate('重复标题候选', 'method'),
    candidate('Transformer 的编码器-解码器层结构', 'section'),
  ],
  recommended: 0,
}
let response = await post({ paperText })
let data = await response.json()
assert.equal(response.status, 200)
assert.equal(data.ok, true)
assert.equal(data.candidates.length, 3)
assert.deepEqual(data.candidates.map((c) => c.type), ['conclusion', 'method', 'section'])
assert.deepEqual(data.candidates.map((c) => c.lens), ['concept', 'method', 'argument'])
assert.equal(data.recommended, 0)
assert.equal(data.candidates[0].gloss, '推荐理由')

// 1b. Normalized dedup keeps the first occurrence (case/whitespace variants).
mockPayload = {
  candidates: [
    candidate('Self-Attention 替代 Recurrence', 'conclusion'),
    candidate('  self-attention   替代 recurrence ', 'concept'),
    candidate('位置编码注入序列顺序信息', 'concept'),
  ],
  recommended: 0,
}
response = await post({ paperText })
data = await response.json()
assert.equal(data.candidates.length, 2)
assert.equal(data.candidates[0].title, 'Self-Attention 替代 Recurrence')
assert.equal(data.candidates[1].lens, 'concept')
assert.equal(data.candidates[0].gloss, '推荐理由')

// 1c. gloss: model value kept (<=80), long value truncated to 120,
//     missing/blank value falls back to reason sliced to 80.
const shortGloss = '让模型一次看到整句，而不是像 RNN 那样一个词一个词往后传'
mockPayload = {
  candidates: [candidate('候选甲', 'conclusion', { gloss: shortGloss })],
  recommended: 0,
}
response = await post({ paperText })
data = await response.json()
assert.equal(data.candidates[0].gloss, shortGloss)
assert.ok(data.candidates[0].gloss.length <= 80)

mockPayload = {
  candidates: [candidate('候选乙', 'concept', { gloss: '这'.repeat(130) })],
  recommended: 0,
}
response = await post({ paperText })
data = await response.json()
assert.equal(data.candidates[0].gloss.length, 120)

const longReason = '理'.repeat(100)
mockPayload = {
  candidates: [
    candidate('候选丙', 'method', { reason: longReason, gloss: '   ' }),
    candidate('候选丁', 'section', { reason: longReason }),
  ],
  recommended: 0,
}
response = await post({ paperText })
data = await response.json()
assert.equal(data.candidates[0].gloss, longReason.slice(0, 80))
assert.equal(data.candidates[0].gloss.length, 80)
assert.equal(data.candidates[1].gloss, longReason.slice(0, 80))

// 2. Out-of-range or non-integer recommended falls back to 0; valid one kept.
mockPayload = {
  candidates: [candidate('主结论', 'conclusion'), candidate('核心方法', 'method')],
  recommended: 9,
}
response = await post({ paperText })
data = await response.json()
assert.equal(data.recommended, 0)

mockPayload.recommended = 1.5
response = await post({ paperText })
data = await response.json()
assert.equal(data.recommended, 0)

mockPayload.recommended = 1
response = await post({ paperText })
data = await response.json()
assert.equal(data.recommended, 1)

// 3. Missing paperText -> 400 invalid_input.
response = await post({})
assert.equal(response.status, 400)
assert.equal((await response.json()).error, 'invalid_input')

// 4. Empty candidates -> 400 invalid_json.
mockPayload = { candidates: [], recommended: 0 }
response = await post({ paperText })
assert.equal(response.status, 400)
assert.equal((await response.json()).error, 'invalid_json')

// 5. Definitional recommended falls back to the first arguable conclusion;
//    candidate order and types stay unchanged.
mockPayload = {
  candidates: [
    candidate('Transformer 是一种仅基于注意力机制的架构', 'conclusion'),
    candidate('self-attention 可以替代 recurrence 完成序列转换', 'conclusion'),
  ],
  recommended: 0,
}
response = await post({ paperText })
data = await response.json()
assert.equal(response.status, 200)
assert.equal(data.recommended, 1)
assert.deepEqual(data.candidates.map((c) => c.title), [
  'Transformer 是一种仅基于注意力机制的架构',
  'self-attention 可以替代 recurrence 完成序列转换',
])
assert.deepEqual(data.candidates.map((c) => c.type), ['conclusion', 'conclusion'])

// Non-POST -> 405.
response = await handler(new Request('https://example.qoder.zone/functions/v1/app/targets'))
assert.equal(response.status, 405)

globalThis.fetch = originalFetch
console.log('targets: all checks passed')