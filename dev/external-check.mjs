import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const paperText = readFileSync(join(root, 'PAPER_TEXT.md'), 'utf8')

globalThis.Deno = { env: { get: () => 'test-key' } }

const baseParent = {
  id: 'node-x',
  title: '测试父节点',
  oneLine: '一句话说明',
  whyNeeded: '为什么需要',
  type: 'concept',
  status: 'structured',
}

let modelOutput = null
let judgeIds = []
const linkMethods = new Map()

const originalFetch = globalThis.fetch
globalThis.fetch = async (url, init = {}) => {
  const u = String(url)
  if (u.includes('/chat/completions')) {
    const body = JSON.parse(init.body)
    if (body.messages[0].content.includes('引文核验器')) {
      return jsonResponse({
        items: judgeIds.map((id) => ({ id, support: 'yes', reason: '直接支撑' })),
      })
    }
    return jsonResponse(modelOutput)
  }

  const method = init.method ?? 'GET'
  linkMethods.set(u, [...(linkMethods.get(u) ?? []), method])
  if (u.startsWith('https://slow.test/')) {
    return new Promise((_, reject) => {
      const abort = () => reject(new DOMException('aborted', 'AbortError'))
      if (init.signal?.aborted) {
        abort()
        return
      }
      init.signal?.addEventListener('abort', abort)
    })
  }
  if (u.startsWith('https://missing.test/')) return new Response('', { status: 404 })
  return new Response('', { status: 200 })
}

function jsonResponse(payload) {
  return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(payload) } }] }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

const { handler } = await import('../functions/app/handler.ts')

async function expand(output, { judge = [], extra = {}, node = {} } = {}) {
  modelOutput = output
  judgeIds = judge
  const response = await handler(new Request('https://example.qoder.zone/functions/v1/app/expand', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      target: '测试目标',
      node: { ...baseParent, ...node },
      lens: 'concept',
      maxChildren: 3,
      paperText,
      ...extra,
    }),
  }))
  const data = await response.json()
  assert.equal(response.status, 200)
  assert.equal(data.ok, true)
  return data
}

const validRef = {
  title: 'MIT 18.06 线性代数讲义',
  url: 'https://ocw.mit.edu/courses/18-06',
  kind: 'docs',
  trust: 'high',
  trustReason: '公开课讲义，同行广泛使用',
}

function externalChild(overrides = {}) {
  return {
    external: true,
    source: null,
    title: '矩阵的秩',
    type: 'concept',
    oneLine: '矩阵列向量张成空间的维数',
    whyNeeded: '理解秩才能理解注意力权重矩阵的有效维度',
    sourceNote: '线性代数：矩阵的秩',
    externalSources: [validRef],
    confidence: 0.95,
    ...overrides,
  }
}

const requiresEdge = {
  from: 'child-1', to: 'node-x', type: 'requires',
  warrant: '矩阵的秩是理解该计算的必要前置', confidence: 0.8, required: true,
}

// a) external + sourceNote + 合法 ref → 保留；source=null、unchecked、置信度不封顶；链接可达
{
  const data = await expand({
    status: 'structured',
    children: [externalChild()],
    edges: [requiresEdge],
  })
  assert.equal(data.status, 'structured')
  assert.equal(data.children.length, 1)
  const child = data.children[0]
  assert.equal(child.external, true)
  assert.equal(child.source, null)
  assert.equal(child.sourceNote, '线性代数：矩阵的秩')
  assert.equal(child.support, 'unchecked')
  assert.equal(child.verified, false)
  assert.equal(child.confidence, 0.95)
  assert.equal(child.externalSources.length, 1)
  assert.equal(child.externalSources[0].reachable, true)
  assert.equal(child.externalSources[0].status, 200)
  assert.equal(typeof child.externalSources[0].checkedAt, 'string')
  assert.equal(data.edges.length, 1)
  assert.equal(data.edges[0].from, child.id)
  assert.deepEqual(data.verification, {
    checked: 0, substringDropped: 0, semanticDropped: 0, partial: 0, unchecked: 0,
    external: 1, externalRefs: 1, externalDropped: 0,
  })
  assert.deepEqual(linkMethods.get(validRef.url), ['HEAD'], 'HEAD first, no GET when reachable')
  console.log('a) external child kept, unverified, link reachable ✓')
}

// b) external 缺 sourceNote → 丢弃
{
  const data = await expand({
    status: 'structured',
    children: [externalChild({ sourceNote: undefined })],
    edges: [requiresEdge],
  })
  assert.equal(data.children.length, 0)
  assert.equal(data.edges.length, 0)
  assert.equal(data.status, 'insufficient_source')
  assert.equal(data.verification.external, 0)
  assert.equal(data.verification.externalDropped, 1)
  console.log('b) external without sourceNote dropped ✓')
}

// c) 非法 ref 单条丢弃（私网 URL / kind / trust），节点保留
{
  const data = await expand({
    status: 'structured',
    children: [externalChild({
      externalSources: [
        validRef,
        { ...validRef, url: 'http://localhost:8080/notes' },
        { ...validRef, kind: 'wiki' },
        { ...validRef, trust: 'certain' },
      ],
    })],
    edges: [requiresEdge],
  })
  assert.equal(data.children.length, 1)
  assert.equal(data.children[0].externalSources.length, 1)
  assert.equal(data.children[0].externalSources[0].url, validRef.url)
  assert.equal(data.verification.external, 1)
  assert.equal(data.verification.externalRefs, 1)
  assert.equal(data.verification.externalDropped, 3)
  console.log('c) invalid refs dropped individually, node kept ✓')
}

// d) allowExternal=false → external 全丢
{
  const data = await expand({
    status: 'structured',
    children: [externalChild()],
    edges: [requiresEdge],
  }, { extra: { allowExternal: false } })
  assert.equal(data.children.length, 0)
  assert.equal(data.verification.external, 0)
  assert.equal(data.verification.externalDropped, 1)
  console.log('d) allowExternal=false drops all externals ✓')
}

// e) externalDepth=2 / externalUsed=12 → 不再接受 external
{
  const byDepth = await expand({
    status: 'structured',
    children: [externalChild()],
    edges: [requiresEdge],
  }, { extra: { externalDepth: 2 } })
  assert.equal(byDepth.children.length, 0)
  assert.equal(byDepth.verification.externalDropped, 1)

  const byUsed = await expand({
    status: 'structured',
    children: [externalChild()],
    edges: [requiresEdge],
  }, { extra: { externalUsed: 12 } })
  assert.equal(byUsed.children.length, 0)
  assert.equal(byUsed.verification.externalDropped, 1)
  console.log('e) externalDepth=2 / externalUsed=12 block new externals ✓')
}

// f) 单次 5 个 external → 只留前 3 个
{
  const many = Array.from({ length: 5 }, (_, i) => externalChild({ title: `外部前置 ${i + 1}` }))
  const data = await expand({
    status: 'structured',
    children: many,
    edges: [requiresEdge],
  })
  assert.equal(data.children.length, 3)
  assert.deepEqual(data.children.map((c) => c.title), ['外部前置 1', '外部前置 2', '外部前置 3'])
  assert.equal(data.verification.external, 3)
  assert.equal(data.verification.externalDropped, 2)
  console.log('f) max 3 externals per expand ✓')
}

// g) 假 quote 且非 external → 仍被子串核验丢弃
{
  const data = await expand({
    status: 'structured',
    children: [{
      title: '伪造节点', type: 'concept',
      oneLine: '这句引文根本不在材料里',
      whyNeeded: '前置',
      source: { section: '9.9', quote: 'This exact sentence never appears anywhere in the provided material.' },
      confidence: 0.9,
    }],
    edges: [{ from: 'child-1', to: 'node-x', type: 'requires', warrant: '前置', confidence: 0.9, required: true }],
  })
  assert.equal(data.children.length, 0)
  assert.equal(data.verification.checked, 1)
  assert.equal(data.verification.substringDropped, 1)
  console.log('g) fabricated quote still dropped by substring check ✓')
}

// h) atomic 父节点 + external 解释子节点 → 保留，status 不变
{
  const data = await expand({
    status: 'atomic_definition',
    stopReason: '这是定义，再拆只会变成同义反复',
    children: [externalChild({ type: 'example', title: '秩的直观例子', oneLine: '秩就是有效信息的维数' })],
    edges: [requiresEdge],
  }, { node: { status: 'atomic_definition' } })
  assert.equal(data.status, 'atomic_definition')
  assert.equal(data.stopReason, '这是定义，再拆只会变成同义反复')
  assert.equal(data.children.length, 1)
  assert.equal(data.children[0].external, true)
  assert.equal(data.children[0].type, 'example')
  assert.equal(data.verification.checked, 0)
  console.log('h) atomic parent accepts external explanation ✓')
}

// i) 链接验证：200 / 404 / 超时
{
  const data = await expand({
    status: 'structured',
    children: [externalChild({
      externalSources: [
        { ...validRef, title: '可访问', url: 'https://ok.test/guide' },
        { ...validRef, title: '不存在', url: 'https://missing.test/gone' },
        { ...validRef, title: '超时', url: 'https://slow.test/hang' },
      ],
    })],
    edges: [requiresEdge],
  })
  const refs = data.children[0].externalSources
  assert.equal(refs.length, 3)
  assert.equal(refs[0].reachable, true)
  assert.equal(refs[0].status, 200)
  assert.equal(refs[1].reachable, false)
  assert.equal(refs[1].status, 404)
  assert.equal(refs[2].reachable, false)
  assert.equal(refs[2].status, undefined)
  assert.ok(refs.every((r) => typeof r.checkedAt === 'string'))
  console.log('i) link checks: 200 reachable, 404 unreachable, timeout unreachable ✓')
}

globalThis.fetch = originalFetch
console.log('external: all checks passed')