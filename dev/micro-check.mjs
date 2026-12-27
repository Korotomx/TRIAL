import assert from 'node:assert/strict'
import { expandNode } from '../src/lib/api.ts'

globalThis.Deno = { env: { get: () => 'test-key' } }

const paperText = 'The Transformer architecture uses self-attention. ' + 'Additional context. '.repeat(30)
const quote = 'The Transformer architecture uses self-attention.'

const children = [
  {
    title: 'Transformer 架构', type: 'concept',
    oneLine: '编码器-解码器堆叠结构', whyNeeded: '理解后续子层',
    source: { section: '3.1', quote }, confidence: 0.9,
    micro: {
      kind: 'figure', figureId: 'fig-1', caption: '这张图展示整体架构',
      bullets: ['左边编码器', '右边解码器'],
    },
  },
  {
    title: '错误图号', type: 'concept',
    oneLine: '引用了不存在的图', whyNeeded: '测试',
    source: { section: '3.1', quote }, confidence: 0.8,
    micro: { kind: 'figure', figureId: 'fig-99', caption: '无效', bullets: ['a', 'b'] },
  },
  {
    title: 'SVG 图解', type: 'definition',
    oneLine: '用简单图形解释', whyNeeded: '测试',
    source: { section: '3.1', quote }, confidence: 0.8,
    micro: {
      kind: 'svg', caption: '流程示意',
      bullets: ['输入', '输出'],
      svg: '<svg viewBox="0 0 320 180"><rect x="10" y="10" width="100" height="40" fill="#8b5cf6"/><text x="20" y="80">flow</text></svg>',
    },
  },
  {
    title: '危险 SVG', type: 'evidence',
    oneLine: '含脚本', whyNeeded: '测试',
    source: { section: '3.1', quote }, confidence: 0.8,
    micro: {
      kind: 'svg', caption: '危险',
      bullets: ['a', 'b'],
      svg: '<svg viewBox="0 0 10 10"><script>alert(1)</script></svg>',
    },
  },
  {
    title: 'Claim 不应有图解', type: 'claim',
    oneLine: 'claim', whyNeeded: '测试',
    source: { section: '3.1', quote }, confidence: 0.8,
    micro: { kind: 'template', caption: '不该保留', bullets: ['a', 'b'] },
  },
]

globalThis.fetch = async (_url, init) => {
  const body = JSON.parse(init.body)
  const system = body.messages?.[0]?.content ?? ''
  if (system.includes('引文核验器')) {
    return jsonResponse({ items: [] })
  }
  return jsonResponse({
    status: 'structured', children,
    edges: children.map((child, i) => ({
      from: 'child-' + (i + 1), to: 'goal', type: 'requires',
      required: true, confidence: child.confidence, warrant: child.whyNeeded,
    })),
  })
}

function jsonResponse(payload) {
  return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(payload) } }] }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

const { handler } = await import('../functions/app/handler.ts')
const res = await handler(new Request('https://example.qoder.zone/functions/v1/app/expand', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    target: '理解 Transformer',
    node: {
      id: 'goal', title: '理解 Transformer', oneLine: '目标',
      whyNeeded: '落脚点', type: 'goal', status: 'structured',
    },
    lens: 'concept', maxChildren: 5, paperText,
    allowExternal: false, externalUsed: 0, externalDepth: 0,
    figureCaptions: [
      { id: 'fig-1', caption: 'Transformer architecture' },
      { id: 'fig-2', caption: 'Attention' },
    ],
  }),
}))
const data = await res.json()

assert.equal(data.ok, true)
assert.equal(data.children.length, 5)
const byTitle = Object.fromEntries(data.children.map((c) => [c.title, c]))
assert.equal(byTitle['Transformer 架构'].micro.kind, 'figure')
assert.equal(byTitle['Transformer 架构'].micro.figureId, 'fig-1')
assert.equal(byTitle['错误图号'].micro, undefined, 'invalid figureId drops micro')
assert.equal(byTitle['SVG 图解'].micro.kind, 'svg')
assert.equal(byTitle['危险 SVG'].micro, undefined, 'script svg drops micro')
assert.equal(byTitle['Claim 不应有图解'].micro, undefined, 'unsupported type drops micro')

// An arXiv figure may have no caption. It is displayable but not prompt material.
let sent
globalThis.fetch = async (_, init) => {
  sent = JSON.parse(init.body)
  return Response.json(data)
}
await expandNode({
  node: { id: 'goal' }, maxChildren: 5,
  figureCaptions: [{ id: 'fig-1', caption: 'A' }, { id: 'fig-2', caption: '' }],
})
assert.deepEqual(sent.figureCaptions, [{ id: 'fig-1', caption: 'A' }])

console.log('micro: figure/svg validation and type gating ✓')
