import assert from 'node:assert/strict'
import { isExpandResponse } from '../src/lib/api.ts'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const paperText = readFileSync(join(root, 'PAPER_TEXT.md'), 'utf8')

globalThis.Deno = { env: { get: () => 'test-key' } }

const parent = {
  id: 'layer',
  title: 'Transformer encoder-decoder layer',
  oneLine: '每层由自注意力子层、前馈子层、残差连接和 layer norm 组成',
  whyNeeded: '它是替代 recurrence 的实现载体',
  type: 'concept',
  status: 'structured',
}

const validQuote =
  'The encoder is composed of a stack of N = 6 identical layers.'
const fabricatedQuote =
  'The Transformer does not use recurrence or convolution at all in any layer.'
const mismatchedQuote =
  'Multi-head attention allows the model to jointly attend to information from different representation subspaces at different positions.'

let judgeCalls = 0
const originalFetch = globalThis.fetch
globalThis.fetch = async (_url, init) => {
  const body = JSON.parse(init.body)
  if (body.messages[0].content.includes('引文核验器')) {
    judgeCalls += 1
    return jsonResponse({
      items: [
        { id: 'layer-c1', support: 'yes', reason: '直接支撑' },
        { id: 'layer-c3', support: 'no', reason: '引文讲 multi-head，未支撑 self-attention' },
      ],
    })
  }
  return jsonResponse({
    status: 'structured',
    children: [
      {
        title: 'stack of N = 6 layers', type: 'concept',
        oneLine: 'encoder 由 6 个相同层堆叠',
        whyNeeded: '理解层结构才能理解替代 recurrence 的载体',
        source: { section: '3.1', quote: validQuote }, confidence: 0.9,
      },
      {
        title: 'no recurrence', type: 'concept',
        oneLine: '模型完全不用循环',
        whyNeeded: '这是目标主张',
        source: { section: 'Abstract', quote: fabricatedQuote }, confidence: 0.8,
      },
      {
        title: 'self-attention 计算', type: 'concept',
        oneLine: 'self-attention 用 QK^T 计算权重',
        whyNeeded: '它是替代 recurrence 的核心计算',
        source: { section: '3.2.2', quote: mismatchedQuote }, confidence: 0.85,
      },
    ],
    edges: [
      { from: 'child-1', to: 'layer', type: 'requires', warrant: '层结构是载体', confidence: 0.9, required: true },
      { from: 'child-2', to: 'layer', type: 'requires', warrant: '目标主张', confidence: 0.8, required: true },
      { from: 'child-3', to: 'layer', type: 'requires', warrant: '核心计算', confidence: 0.85, required: true },
    ],
  })
}

function jsonResponse(payload) {
  return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(payload) } }] }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

const { handler } = await import('../functions/app/handler.ts')
const response = await handler(new Request('https://example.qoder.zone/functions/v1/app/expand', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    target: 'self-attention 可以替代 recurrence 做序列转换',
    node: parent, lens: 'concept', maxChildren: 3, paperText,
  }),
}))
const data = await response.json()

assert.equal(response.status, 200)
assert.equal(data.ok, true)
assert.ok(isExpandResponse(data, { node: parent, maxChildren: 3 }))
assert.equal(isExpandResponse(data, { node: { id: 'wrong' }, maxChildren: 3 }), false)
assert.equal(data.status, 'structured')
assert.equal(judgeCalls, 1)
assert.equal(data.children.length, 1, 'only the verified child survives')
assert.equal(data.children[0].title, 'stack of N = 6 layers')
assert.equal(data.children[0].source.verified, true)
assert.equal(data.children[0].source.support, 'yes')
assert.equal(data.edges.length, 1)
assert.equal(data.edges[0].from, 'layer-c1')
assert.deepEqual(data.verification, {
  checked: 3, substringDropped: 1, semanticDropped: 1, partial: 0, unchecked: 0,
  external: 0, externalRefs: 0, externalDropped: 0, droppedExternalNodes: 0, droppedRefs: 0, budgetSkipped: 0,
})

// Missing paperText is rejected.
const rejected = await handler(new Request('https://example.qoder.zone/functions/v1/app/expand', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    target: 't', node: parent, lens: 'concept', maxChildren: 3,
  }),
}))
assert.equal(rejected.status, 400)

globalThis.fetch = originalFetch
console.log('handler: integration checks passed')
