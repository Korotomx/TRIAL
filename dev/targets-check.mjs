import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const paperText = readFileSync(join(root, 'PAPER_TEXT.md'), 'utf8')

const env = {
  LLM_API_KEY: 'test-key',
  LLM_BASE_URL: 'https://llm.test',
  LLM_MODEL: 'test-model',
  RATE_TARGETS_PER_HOUR: '100',
  RATE_TARGETS_PER_DAY: '100',
  GLOBAL_TARGETS_PER_DAY: '100',
}
globalThis.Deno = { env: { get: (key) => env[key] } }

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
  title,
  type,
  kind: 'mechanism',
  decomposable: true,
  decomposeReason: '包含多步机制，可继续拆成先修目标',
  reason: '推荐理由',
  confidence: 0.9,
  ...extra,
})

// 1. Four candidates: one omitted type (inferred from kind), one duplicate
//    title of that candidate -> three legal, unique candidates survive.
mockPayload = {
  candidates: [
    candidate('self-attention 可以替代 recurrence 做序列转换', 'conclusion'),
    candidate('重复标题候选', undefined),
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
assert.deepEqual(data.candidates.map((c) => c.type), ['conclusion', 'concept', 'section'])
assert.deepEqual(data.candidates.map((c) => c.lens), ['concept', 'concept', 'argument'])
assert.equal(data.recommended, 0)
assert.equal(data.note, undefined)
assert.equal(data.candidates[0].gloss, '推荐理由')
assert.equal(data.candidates[0].kind, 'mechanism')
assert.equal(data.candidates[0].decomposable, true)
assert.equal(data.candidates[0].decomposeReason, '包含多步机制，可继续拆成先修目标')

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

// Filtering an invalid row must preserve the identity of the recommendation.
mockPayload = {
  candidates: [null, candidate('A', 'method'), candidate('B', 'method')],
  recommended: 1,
}
response = await post({ paperText })
data = await response.json()
assert.equal(response.status, 200)
assert.equal(data.candidates[data.recommended].title, 'A')
assert.equal(data.recommended, 0)
assert.equal(data.note, undefined)

// 2. Out-of-range or non-integer recommended falls back to the first
//    decomposable candidate; a valid decomposable index is kept.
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

// An explicit invalid type cannot be inferred from kind.
mockPayload = { candidates: [candidate('invalid', 'claim')], recommended: 0 }
assert.equal((await (await post({ paperText })).json()).error, 'invalid_json')

// 4. Empty candidates -> 400 invalid_json.
mockPayload = { candidates: [], recommended: 0 }
response = await post({ paperText })
assert.equal(response.status, 400)
assert.equal((await response.json()).error, 'invalid_json')

// 5. Recommended fact is rejected; server picks the first decomposable
//    mechanism and keeps candidate order/types unchanged.
mockPayload = {
  candidates: [
    candidate('机制候选', 'conclusion', { kind: 'mechanism', decomposable: true }),
    candidate('单一事实候选', 'conclusion', { kind: 'fact', decomposable: false }),
    candidate('对比候选', 'method', { kind: 'comparison', decomposable: true }),
  ],
  recommended: 1,
}
response = await post({ paperText })
data = await response.json()
assert.equal(response.status, 200)
assert.equal(data.recommended, 0)
assert.deepEqual(data.candidates.map((c) => c.title), ['机制候选', '单一事实候选', '对比候选'])
assert.equal(data.candidates[0].kind, 'mechanism')
assert.equal(data.candidates[0].decomposable, true)
assert.match(data.note, /可拆/)

// 5b. Atomic ties preserve order and the user can continue to an explanation.
mockPayload = {
  candidates: [
    candidate('事实一', 'conclusion', { kind: 'fact', decomposable: false }),
    candidate('定义二', 'concept', { kind: 'definition', decomposable: true }),
    candidate('现象三', 'conclusion', { kind: 'phenomenon', decomposable: false }),
  ],
  recommended: 0,
}
response = await post({ paperText })
data = await response.json()
assert.equal(response.status, 200)
assert.equal(data.recommended, 0)
assert.match(data.note, /继续.*解释/)
assert.equal(data.candidates[1].decomposable, false, 'definition is forced atomic')

// 5c. Missing/invalid kind, decomposable, or decomposeReason drops the
//     candidate; a long reason is clamped to 120.
mockPayload = {
  candidates: [
    candidate('缺 kind', 'conclusion', { kind: undefined }),
    candidate('非法 kind', 'conclusion', { kind: 'architecture' }),
    candidate('缺 decomposable', 'conclusion', { decomposable: undefined }),
    candidate('非法 decomposable', 'conclusion', { decomposable: 'yes' }),
    candidate('缺理由', 'conclusion', { decomposeReason: '   ' }),
    candidate('理由过长', 'method', { decomposeReason: '多步：' + '拆'.repeat(150) }),
  ],
  recommended: 0,
}
response = await post({ paperText })
data = await response.json()
assert.equal(data.candidates.length, 1)
assert.equal(data.candidates[0].title, '理由过长')
assert.equal(data.candidates[0].decomposeReason.length, 120)
assert.equal(data.recommended, 0)

// 5d. Recommended points at a definition that claims to be decomposable:
//     kind=definition forces atomic, so the server moves to the claim.
mockPayload = {
  candidates: [
    candidate('Transformer 是一种仅基于注意力机制的架构', 'conclusion', {
      kind: 'definition', decomposable: true,
    }),
    candidate('self-attention 可以替代 recurrence 完成序列转换', 'conclusion', {
      kind: 'claim', decomposable: true,
    }),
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
assert.deepEqual(data.candidates.map((c) => c.kind), ['definition', 'claim'])

// 5e. A speculative "隐含比较维度" reason cannot make a candidate
//     decomposable; the server falls through to the explicit mechanism.
mockPayload = {
  candidates: [
    candidate('对比候选', 'conclusion', {
      kind: 'comparison', decomposable: true,
      decomposeReason: '材料并列两个结果，并隐含比较维度',
    }),
    candidate('机制候选', 'conclusion', {
      kind: 'mechanism', decomposable: true,
      decomposeReason: '材料明确写出三步：编码 → 重放 → 整合',
    }),
  ],
  recommended: 0,
}
response = await post({ paperText })
data = await response.json()
assert.equal(data.candidates[0].decomposable, false)
assert.equal(data.candidates[1].decomposable, true)
assert.equal(data.recommended, 1)

// Non-POST -> 405.
response = await handler(new Request('https://example.qoder.zone/functions/v1/app/targets'))
assert.equal(response.status, 405)

globalThis.fetch = originalFetch
console.log('targets: all checks passed')
