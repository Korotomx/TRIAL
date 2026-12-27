import assert from 'node:assert/strict'
import { isExpandResponse } from '../src/lib/api.ts'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const paperText = readFileSync(join(root, 'PAPER_TEXT.md'), 'utf8')

globalThis.Deno = { env: { get: () => 'test-key' } }

const parent = {
  id: 'goal',
  title: 'self-attention 可以替代 recurrence 做序列转换',
  oneLine: '目标节点',
  whyNeeded: 'This is the anchor of the graph.',
  type: 'goal',
  status: 'structured',
}

const Q1 = 'The encoder is composed of a stack of N = 6 identical layers.'
const Q2 = 'Each layer has two sub-layers.'
const Q3 =
  'The first is a multi-head self-attention mechanism, and the second is a simple, position-wise fully connected feed-forward network.'
const Q4 =
  'we must inject some information about the relative or absolute position of the tokens in the sequence.'
const Q_BAD = 'The Transformer uses recurrence to process sequences.'

const PLAN = {
  status: 'structured',
  nodes: [
    {
      key: 'n1', parent: null, main: true,
      title: 'encoder 的 6 层堆叠', type: 'concept',
      oneLine: '把序列表示重复过 6 个相同子层，逐步抽象',
      whyNeeded: '没有层堆叠就没有可替换 recurrence 的深度结构',
      source: { section: '3.1', quote: Q1 }, confidence: 0.9,
    },
    {
      key: 'n2', parent: 'n1', main: true,
      title: '每层的两个子层', type: 'concept',
      oneLine: '每层拆成注意力子层与前馈子层，各自负责不同的变换',
      whyNeeded: '不知道子层分工就无法理解每层如何组合',
      source: { section: '3.1', quote: Q2 }, confidence: 0.85,
    },
    {
      key: 'n3', parent: 'n2', main: true,
      title: 'self-attention 与前馈子层', type: 'concept',
      oneLine: '自注意力混合位置之间的信息，前馈子层逐位置变换',
      whyNeeded: '缺少它就无法解释每层对序列做了什么',
      source: { section: '3.1', quote: Q3 }, confidence: 0.88,
    },
    {
      key: 'n4', parent: null,
      title: '位置编码', type: 'concept',
      oneLine: '把位置信息注入 embedding，弥补没有 recurrence 的缺陷',
      whyNeeded: '没有位置编码，模型无法区分顺序',
      source: { section: '3.5', quote: Q4 }, confidence: 0.8,
    },
  ],
}

let judgeCalls = 0
let planPayload = PLAN
const originalFetch = globalThis.fetch
globalThis.fetch = async (_url, init) => {
  const body = JSON.parse(init.body)
  if (body.messages[0].content.includes('引文核验器')) {
    judgeCalls += 1
    const items = JSON.parse(body.messages[1].content).items ?? []
    return jsonResponse({
      items: items.map((item) => ({ id: item.id, support: 'yes', reason: '直接支撑' })),
    })
  }
  return jsonResponse(planPayload)
}

function jsonResponse(payload) {
  return new Response(
    JSON.stringify({ choices: [{ message: { content: JSON.stringify(payload) } }] }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  )
}

function request(extra = {}) {
  return new Request('https://example.qoder.zone/functions/v1/app/expand', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      target: parent.title,
      node: parent,
      lens: 'concept',
      mode: 'plan',
      maxChildren: 5,
      paperText,
      ...extra,
    }),
  })
}

const { handler } = await import('../functions/app/handler.ts')

// 1. 3-level plan survives verification and is wired as a chain.
const response = await handler(request())
const data = await response.json()
assert.equal(response.status, 200)
assert.equal(data.ok, true)
assert.ok(isExpandResponse(data, { node: parent, mode: 'plan', maxChildren: 5 }))
assert.equal(data.children.length, 4, 'all four plan nodes survive')
assert.equal(data.edges.length, 4)
const byTitle = new Map(data.children.map((c) => [c.title, c]))
const n1 = byTitle.get('encoder 的 6 层堆叠')
const n2 = byTitle.get('每层的两个子层')
const n3 = byTitle.get('self-attention 与前馈子层')
assert.ok(n1.main && n2.main && n3.main, 'main flags survive')
const edgeByFrom = new Map(data.edges.map((e) => [e.from, e]))
assert.equal(edgeByFrom.get(n1.id).to, 'goal')
assert.equal(edgeByFrom.get(n2.id).to, n1.id)
assert.equal(edgeByFrom.get(n3.id).to, n2.id)
assert.equal(data.verification.checked, 4)
assert.equal(data.verification.substringDropped, 0)

// 2. A fabricated quote drops its node. Keep descendants as background only.
planPayload = {
  ...PLAN,
  nodes: PLAN.nodes.map((n) =>
    n.key === 'n2' ? { ...n, source: { section: '3.1', quote: Q_BAD } } : n,
  ),
}
const dropped = await (await handler(request())).json()
assert.equal(dropped.children.length, 3, 'only the node with the bad quote is removed')
assert.deepEqual(
  dropped.children.map((c) => c.title).sort(),
  ['encoder 的 6 层堆叠', 'self-attention 与前馈子层', '位置编码'].sort(),
)
assert.equal(dropped.edges.length, 3)
const droppedByTitle = new Map(dropped.children.map((c) => [c.title, c]))
const reattached = dropped.edges.find(
  (e) => e.from === droppedByTitle.get('self-attention 与前馈子层').id,
)
assert.equal(reattached.to, droppedByTitle.get('encoder 的 6 层堆叠').id, 'orphan reattaches to nearest survivor')

assert.equal(reattached.type, 'thematic')
assert.equal(reattached.required, false)
assert.match(reattached.warrant, /待核查/)

// 2b. External descendants of a dropped node survive and reattach.
planPayload = {
  status: 'structured',
  nodes: [
    {
      key: 'p1', parent: null, main: true,
      title: '未核验的原文节点', type: 'concept', oneLine: 'p1', whyNeeded: 'p1',
      source: { section: '3.1', quote: Q_BAD }, confidence: 0.8,
    },
    {
      key: 'e1', parent: 'p1', main: true, external: true, source: null,
      title: '外部子层数据流', type: 'concept', oneLine: 'e1', whyNeeded: 'e1',
      sourceNote: '深度学习：层结构', externalSources: [], confidence: 0.7,
    },
    {
      key: 'e2', parent: 'e1', external: true, source: null,
      title: '外部残差连接', type: 'concept', oneLine: 'e2', whyNeeded: 'e2',
      sourceNote: '深度学习：残差连接', externalSources: [], confidence: 0.7,
    },
  ],
}
const orphaned = await (await handler(request())).json()
assert.equal(orphaned.status, 'structured')
assert.equal(orphaned.children.length, 2, 'external descendants survive and reattach')
const orphanByTitle = new Map(orphaned.children.map((c) => [c.title, c]))
const e1 = orphanByTitle.get('外部子层数据流')
const e2 = orphanByTitle.get('外部残差连接')
assert.ok(e1 && e2)
const orphanEdge = new Map(orphaned.edges.map((e) => [e.from, e.to]))
assert.equal(orphanEdge.get(e1.id), 'goal', 'first orphan reattaches to the goal')
assert.equal(orphanEdge.get(e2.id), e1.id, 'deeper orphan keeps its surviving parent')

// 2c. A non-string parent invalidates the plan instead of creating a root.
planPayload = {
  status: 'structured',
  nodes: [
    {
      key: 'bad-parent', parent: 42,
      title: '坏 parent 节点', type: 'concept', oneLine: 'bad', whyNeeded: 'bad',
      source: { section: '3.1', quote: Q1 }, confidence: 0.8,
    },
    {
      key: 'ok', parent: null,
      title: '合法根节点', type: 'concept', oneLine: 'ok', whyNeeded: 'ok',
      source: { section: '3.1', quote: Q2 }, confidence: 0.8,
    },
  ],
}
const badParent = await (await handler(request())).json()
assert.deepEqual(badParent, { ok: false, error: 'invalid_json' })

// 3. Cyclic parent pointers are rejected.
planPayload = {
  status: 'structured',
  nodes: [
    {
      key: 'a', parent: 'b', title: 'A', type: 'concept', oneLine: 'a', whyNeeded: 'a',
      source: { section: '3.1', quote: Q1 }, confidence: 0.8,
    },
    {
      key: 'b', parent: 'a', title: 'B', type: 'concept', oneLine: 'b', whyNeeded: 'b',
      source: { section: '3.1', quote: Q2 }, confidence: 0.8,
    },
  ],
}
const cyclic = await handler(request())
assert.equal(cyclic.status, 400)

// 4. External knowledge nodes are accepted when the material has no quote.
planPayload = {
  status: 'structured',
  nodes: [
    {
      key: 'x1', parent: null, main: true,
      title: 'encoder 的 6 层堆叠', type: 'concept',
      oneLine: '把序列表示重复过 6 个相同子层', whyNeeded: '没有层堆叠就没有深度结构',
      source: { section: '3.1', quote: Q1 }, confidence: 0.9,
    },
    {
      key: 'x2', parent: 'x1', main: true, external: true, source: null,
      title: '子层之间的数据流', type: 'concept',
      oneLine: '外部知识：每个子层输出先残差相加再 layer norm',
      whyNeeded: '不知道数据流就无法理解层如何组合',
      sourceNote: '深度学习：Transformer 层结构', externalSources: [], confidence: 0.7,
    },
  ],
}
const external = await (await handler(request())).json()
assert.equal(external.children.length, 2)
const externalNode = external.children.find((c) => c.title === '子层之间的数据流')
assert.equal(externalNode.external, true)
assert.equal(externalNode.source, null)

// 5. External nodes are dropped when allowExternal is false.
const blocked = await (await handler(request({ allowExternal: false }))).json()
assert.equal(blocked.children.length, 1)
assert.equal(blocked.children[0].external, false)

// 6. Unknown model shape in plan mode: if it falls back to children, accept it.
planPayload = {
  status: 'structured',
  children: [
    {
      title: 'stack of N = 6 layers', type: 'concept', oneLine: 'encoder 由 6 个相同层堆叠',
      whyNeeded: '理解层结构才能理解替代 recurrence 的载体',
      source: { section: '3.1', quote: Q1 }, confidence: 0.9,
    },
  ],
  edges: [
    { from: 'child-1', to: 'goal', type: 'requires', warrant: '层结构', confidence: 0.9, required: true },
  ],
}
const fallback = await handler(request())
const fallbackData = await fallback.json()
assert.equal(fallback.status, 200)
assert.equal(fallbackData.children.length, 1)

// A malformed plan cannot escape validation through a parallel children payload.
planPayload = { ...planPayload, nodes: [PLAN.nodes[0], PLAN.nodes[0]] }
assert.equal((await handler(request())).status, 400)

globalThis.fetch = originalFetch
console.log(`plan: all checks passed (judge calls: ${judgeCalls})`)
