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
let forcedOutput = null
let forcedShouldFail = false
let normalCalls = 0
let forcedCalls = 0
let frameCalls = 0
let lastForcedBody = null
let judgeIds = []
const linkMethods = new Map()

const originalFetch = globalThis.fetch
globalThis.fetch = async (url, init = {}) => {
  const u = String(url)
  if (u.includes('/chat/completions')) {
    const body = JSON.parse(init.body)
    const systemPrompt = body.messages[0].content
    if (systemPrompt.includes('引文核验器')) {
      return jsonResponse({
        items: judgeIds.map((id) => ({ id, support: 'yes', reason: '直接支撑' })),
      })
    }
    if (systemPrompt.includes('理解框架')) {
      frameCalls += 1
      return jsonResponse({ children: [], edges: [] })
    }
    if (systemPrompt.includes('外部知识补全器')) {
      forcedCalls += 1
      lastForcedBody = body
      if (forcedShouldFail) return new Response('', { status: 500 })
      return jsonResponse(forcedOutput)
    }
    normalCalls += 1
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

async function expand(output, {
  judge = [], extra = {}, node = {}, forced = null, forcedFail = false,
} = {}) {
  modelOutput = output
  forcedOutput = forced
  forcedShouldFail = forcedFail
  normalCalls = 0
  forcedCalls = 0
  lastForcedBody = null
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
    external: 1, externalRefs: 1, externalDropped: 0, droppedExternalNodes: 0, droppedRefs: 0, budgetSkipped: 0,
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
        { ...validRef, url: 'http://169.254.169.254/latest/meta-data/' },
        { ...validRef, url: 'http://100.64.0.1/internal' },
        { ...validRef, url: 'http://[::ffff:127.0.0.1]/' },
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
  assert.equal(data.verification.externalDropped, 6)
  assert.equal(data.verification.droppedRefs, 6)
  assert.equal(data.verification.droppedExternalNodes, 0)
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
    edges: many.map((_, i) => ({ ...requiresEdge, from: 'child-' + (i + 1) })),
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

const emptyInsufficient = {
  status: 'insufficient_source',
  children: [],
  edges: [],
  stopReason: '材料没有覆盖这个目标',
}
const emptyAtomicFact = {
  status: 'atomic_fact',
  children: [],
  edges: [],
  stopReason: '这是一个单一事实，没有可拆的前置逻辑',
}
const emptyAtomicSkill = {
  status: 'atomic_skill',
  children: [],
  edges: [],
  stopReason: '这是一个单一操作，按步骤练即可',
}
const secondEdge = {
  ...requiresEdge,
  from: 'child-2',
  warrant: '第二个外部前置也必要',
}

// r4.6 a) insufficient_source 空 → 强制 external → structured + externalOnly
{
  const data = await expand(emptyInsufficient, {
    node: { status: 'insufficient_source' },
    forced: {
      status: 'insufficient_source',
      children: [
        externalChild({ title: '外部前置一' }),
        externalChild({ title: '外部前置二' }),
      ],
      edges: [requiresEdge, secondEdge],
      stopReason: '原文未覆盖，使用外部知识补全',
    },
  })
  assert.equal(normalCalls, 1)
  assert.equal(forcedCalls, 1)
  assert.equal(data.status, 'structured')
  assert.equal(data.externalOnly, true)
  assert.equal(data.children.length, 2)
  assert.equal(data.verification.external, 2)
  assert.equal(data.edges.length, 2)
  assert.ok(data.children.every((c) => c.external === true && c.source === null))
  console.log('r4.6 a) insufficient_source forced to structured + externalOnly ✓')
}

// r4.6 b) atomic_fact 空 → 强制 1 个 external 解释 → 保持 atomic_fact
{
  const data = await expand(emptyAtomicFact, {
    node: { status: 'atomic_fact' },
    forced: {
      status: 'atomic_fact',
      children: [externalChild({ type: 'example', title: '事实的直观例子' })],
      edges: [requiresEdge],
      stopReason: '这是单一事实',
    },
  })
  assert.equal(normalCalls, 1)
  assert.equal(forcedCalls, 1)
  assert.equal(data.status, 'atomic_fact')
  assert.equal(data.externalOnly, undefined)
  assert.equal(data.children.length, 1)
  assert.equal(data.children[0].external, true)
  assert.equal(data.verification.external, 1)
  assert.equal(data.stopReason, emptyAtomicFact.stopReason)
  console.log('r4.6 b) atomic_fact forced explanation keeps atomic status ✓')
}

// r4.6 c) allowExternal=false → 只调用一次，不进入兜底
{
  const data = await expand(emptyAtomicFact, {
    node: { status: 'atomic_fact' },
    extra: { allowExternal: false },
    forced: {
      status: 'atomic_fact',
      children: [externalChild()],
      edges: [requiresEdge],
    },
  })
  assert.equal(normalCalls, 1)
  assert.equal(forcedCalls, 0)
  assert.equal(data.status, 'atomic_fact')
  assert.equal(data.children.length, 0)
  console.log('r4.6 c) allowExternal=false skips forced external ✓')
}

// r4.6 d) ill_structured → 不进入兜底
{
  const data = await expand({
    status: 'ill_structured',
    children: [],
    edges: [],
    lenses: ['concept', 'argument'],
    questions: ['目标具体指什么？'],
  }, {
    node: { status: 'ill_structured' },
    forced: {
      status: 'ill_structured',
      children: [externalChild()],
      edges: [requiresEdge],
    },
  })
  assert.equal(normalCalls, 1)
  assert.equal(forcedCalls, 0)
  assert.equal(data.status, 'ill_structured')
  assert.equal(data.children.length, 0)
  assert.deepEqual(data.lenses, ['concept', 'argument'])
  console.log('r4.6 d) ill_structured skips forced external ✓')
}

// r4.6 e) 第二次也返回空 → 保留第一次 insufficient_source
{
  const data = await expand(emptyInsufficient, {
    node: { status: 'insufficient_source' },
    forced: {
      status: 'insufficient_source',
      children: [],
      edges: [],
      stopReason: '确实无法给出可靠外部补全',
    },
  })
  assert.equal(normalCalls, 1)
  assert.equal(forcedCalls, 1)
  assert.equal(data.status, 'insufficient_source')
  assert.equal(data.externalOnly, undefined)
  assert.equal(data.children.length, 0)
  assert.equal(data.stopReason, emptyInsufficient.stopReason)
  console.log('r4.6 e) empty forced result keeps first insufficient_source ✓')
}

// r4.6 f) 第二次调用失败 → 保留第一次结果
{
  const data = await expand(emptyInsufficient, {
    node: { status: 'insufficient_source' },
    forcedFail: true,
  })
  assert.equal(normalCalls, 1)
  assert.equal(forcedCalls, 1)
  assert.equal(data.status, 'insufficient_source')
  assert.equal(data.externalOnly, undefined)
  assert.equal(data.children.length, 0)
  console.log('r4.6 f) forced call failure keeps first result ✓')
}

// r4.7 a) atomic_skill 空 → forced 返回 1 个示例，自动补 exemplifies 边
{
  const data = await expand(emptyAtomicSkill, {
    node: { status: 'atomic_skill' },
    extra: { paperText: '材料'.repeat(3_000) },
    forced: {
      status: 'atomic_skill',
      children: [externalChild({
        type: 'example',
        title: '手算一次梯度下降',
        oneLine: '取一个二次函数，按步骤更新三次参数',
        whyNeeded: '用具体数值演示操作步骤',
        sourceNote: '机器学习：梯度下降',
      })],
      edges: [],
      stopReason: '外部示例补全操作步骤',
    },
  })
  assert.equal(normalCalls, 1)
  assert.equal(forcedCalls, 1)
  assert.equal(data.status, 'atomic_skill')
  assert.equal(data.children.length, 1)
  assert.equal(data.children[0].external, true)
  assert.equal(data.verification.external, 1)
  assert.equal(data.externalFallback, undefined)
  assert.equal(data.edges.length, 1)
  assert.equal(data.edges[0].type, 'exemplifies')
  assert.equal(data.edges[0].required, false)
  assert.equal(data.stopReason, emptyAtomicSkill.stopReason)
  assert.equal(lastForcedBody.temperature, 0.4)
  const payload = JSON.parse(lastForcedBody.messages[1].content)
  assert.equal(payload.forceExternal, true)
  assert.equal(payload.paperText.length, 2_000)
  console.log('r4.7 a) atomic_skill forced example + exemplifies edge + 2000-char context ✓')
}

// r4.7a) 外部数值示例未显式标 illustrative → 服务端自动标 true
{
  const data = await expand({
    status: 'structured',
    children: [externalChild({ oneLine: '示例：取 α=0.5、输入 2.0，手算一次更新' })],
    edges: [requiresEdge],
  })
  assert.equal(data.children.length, 1)
  assert.equal(data.children[0].illustrative, true)
  assert.equal(data.children[0].external, true)
  console.log('r4.7a) numeric external example auto-marked illustrative ✓')
}

// r4.7a) external 显式 illustrative=true（无数字）→ 保留
{
  const data = await expand({
    status: 'structured',
    children: [externalChild({
      title: '指数遗忘的直观解释',
      oneLine: '旧状态按比例保留，再叠加新输入',
      whyNeeded: '用类比理解状态如何随新输入更新',
      sourceNote: '序列模型：指数遗忘',
      illustrative: true,
    })],
    edges: [requiresEdge],
  })
  assert.equal(data.children.length, 1)
  assert.equal(data.children[0].illustrative, true)
  assert.equal(data.children[0].external, true)
  console.log('r4.7a) explicit illustrative=true preserved ✓')
}

// r4.7a) 非 external 带数字 → 不受 illustrative 兜底影响
{
  const data = await expand({
    status: 'structured',
    children: [{
      title: '编码器有 6 层',
      type: 'concept',
      oneLine: '每层包含两个子层，共 6 层相同结构',
      whyNeeded: '层数决定堆叠深度与参数规模',
      source: {
        section: '3',
        quote: 'The encoder is composed of a stack of N = 6 identical layers.',
      },
      confidence: 0.9,
    }],
    edges: [{ from: 'child-1', to: 'node-x', type: 'requires', warrant: '层数是必要前提', confidence: 0.9, required: true }],
  })
  assert.equal(data.children.length, 1)
  assert.equal(data.children[0].external, false)
  assert.equal(data.children[0].illustrative, undefined)
  console.log('r4.7a) numeric non-external child unaffected ✓')
}

// r4.7 b) forced 返回空 → externalFallback=empty，保留首次结果
{
  const data = await expand(emptyInsufficient, {
    node: { status: 'insufficient_source' },
    forced: {
      status: 'insufficient_source',
      children: [],
      edges: [],
      stopReason: '确实无法给出可靠外部补全',
    },
  })
  assert.equal(normalCalls, 1)
  assert.equal(forcedCalls, 1)
  assert.equal(data.status, 'insufficient_source')
  assert.equal(data.children.length, 0)
  assert.equal(data.externalFallback, 'empty')
  assert.equal(data.stopReason, emptyInsufficient.stopReason)
  console.log('r4.7 b) empty forced result signals externalFallback=empty ✓')
}

// r4.7 c) unknown 空 → forced 2 个 external → structured + externalOnly
{
  const data = await expand({
    status: 'unknown',
    children: [],
    edges: [],
    stopReason: '找不到可靠依据',
  }, {
    node: { status: 'unknown' },
    forced: {
      status: 'unknown',
      children: [
        externalChild({ title: '外部前置一' }),
        externalChild({ title: '外部前置二' }),
      ],
      edges: [requiresEdge, secondEdge],
      stopReason: '外部知识补全',
    },
  })
  assert.equal(normalCalls, 1)
  assert.equal(forcedCalls, 1)
  assert.equal(data.status, 'structured')
  assert.equal(data.externalOnly, true)
  assert.equal(data.children.length, 2)
  assert.equal(data.externalFallback, undefined)
  console.log('r4.7 c) unknown forced to structured + externalOnly ✓')
}

// r4.7 d) allowExternal=false / ill_structured 不进入 forced
{
  const noExternal = await expand(emptyAtomicSkill, {
    node: { status: 'atomic_skill' },
    extra: { allowExternal: false },
    forced: {
      status: 'atomic_skill',
      children: [externalChild({ type: 'example' })],
      edges: [],
    },
  })
  assert.equal(forcedCalls, 0)
  assert.equal(noExternal.externalFallback, undefined)
  assert.equal(noExternal.children.length, 0)

  const ill = await expand({
    status: 'ill_structured',
    children: [],
    edges: [],
    lenses: ['concept'],
    questions: ['目标具体指什么？'],
  }, {
    node: { status: 'ill_structured' },
    forced: {
      status: 'ill_structured',
      children: [externalChild()],
      edges: [requiresEdge],
    },
  })
  assert.equal(forcedCalls, 0)
  assert.equal(ill.externalFallback, undefined)
  assert.deepEqual(ill.lenses, ['concept'])
  console.log('r4.7 d) allowExternal=false and ill_structured skip forced external ✓')
}

globalThis.fetch = originalFetch
console.log('external: all checks passed')