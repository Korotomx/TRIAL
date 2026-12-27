import assert from 'node:assert/strict'
import { isExpandResponse } from '../src/lib/api.ts'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const paperText = readFileSync(join(root, 'PAPER_TEXT.md'), 'utf8')

globalThis.Deno = { env: { get: () => 'test-key' } }

const parent = {
  id: 'node-x',
  title: '测试父节点',
  oneLine: '一句话说明',
  whyNeeded: '为什么需要',
  type: 'concept',
  status: 'structured',
}

let modelOutput = null
let judgeIds = []
const originalFetch = globalThis.fetch
globalThis.fetch = async (_url, init) => {
  const body = JSON.parse(init.body)
  if (body.messages[0].content.includes('引文核验器')) {
    return jsonResponse({
      items: judgeIds.map((id) => ({ id, support: 'yes', reason: '直接支撑' })),
    })
  }
  return jsonResponse(modelOutput)
}

function jsonResponse(payload) {
  return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(payload) } }] }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

const { handler } = await import('../functions/app/handler.ts')

async function expand(output, judge = []) {
  modelOutput = output
  judgeIds = judge
  const response = await handler(new Request('https://example.qoder.zone/functions/v1/app/expand', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      target: '测试目标', node: parent, lens: 'concept', maxChildren: 3, paperText,
    }),
  }))
  const data = await response.json()
  assert.equal(response.status, 200)
  assert.equal(data.ok, true)
  assert.ok(isExpandResponse(data, { node: parent, maxChildren: 3 }))
  return data
}

// a) atomic_definition + stopReason → 原样返回
{
  const stopReason = '这是位置编码的定义，再拆只会变成同义反复。'
  const data = await expand({ status: 'atomic_definition', children: [], edges: [], stopReason })
  assert.equal(data.status, 'atomic_definition')
  assert.equal(data.stopReason, stopReason)
  assert.deepEqual(data.children, [])
  assert.deepEqual(data.edges, [])
  assert.equal(data.lenses, undefined)
  assert.equal(data.questions, undefined)
  console.log('a) atomic_definition + stopReason 原样返回 ✓')
}

// a2) stopReason 超过 300 字 → 截断
{
  const data = await expand({ status: 'atomic_fact', children: [], edges: [], stopReason: '长'.repeat(350) })
  assert.equal(data.stopReason.length, 300)
  console.log('a2) stopReason 截断到 300 字 ✓')
}

// b) ill_structured + 4 个 lens（含 1 非法、1 重复）→ 只留合法、去重；超过 3 个合法 → 截断
{
  const data = await expand({
    status: 'ill_structured', children: [], edges: [],
    lenses: ['concept', 'argument', 'concept', 'not_a_lens'],
  })
  assert.deepEqual(data.lenses, ['concept', 'argument'])
  const data2 = await expand({
    status: 'ill_structured', children: [], edges: [],
    lenses: ['argument', 'concept', 'method', 'chronology'],
  })
  assert.deepEqual(data2.lenses, ['argument', 'concept', 'method'])
  console.log('b) lenses 只留合法值、去重、最多 3 个 ✓')
}

// c) ill_structured + 4 个 questions → 只留 3 条；空串丢弃、超长截断 200
{
  const data = await expand({
    status: 'ill_structured', children: [], edges: [],
    questions: ['问题一', '问题二', '问题三', '问题四'],
  })
  assert.deepEqual(data.questions, ['问题一', '问题二', '问题三'])
  const long = '问'.repeat(250)
  const data2 = await expand({
    status: 'ill_structured', children: [], edges: [],
    questions: ['', long, '问题二', '问题三'],
  })
  assert.deepEqual(data2.questions, [long.slice(0, 200), '问题二', '问题三'])
  console.log('c) questions 非空、每条截断 200、最多 3 条 ✓')
}

// d) contested + 2 子节点 + supports/contradicts 各 1 条 → 全部保留
{
  const quote1 = 'The encoder is composed of a stack of N = 6 identical layers.'
  const quote2 = 'Multi-head attention allows the model to jointly attend to information from different representation subspaces at different positions.'
  const data = await expand({
    status: 'contested',
    children: [
      {
        title: '支持证据', type: 'evidence',
        oneLine: 'encoder 由 6 个相同层堆叠',
        whyNeeded: '支持该主张',
        source: { section: '3.1', quote: quote1 }, confidence: 0.9,
      },
      {
        title: '反对证据', type: 'counterexample',
        oneLine: 'multi-head attention 能联合关注不同表征子空间',
        whyNeeded: '反对该主张',
        source: { section: '3.2.2', quote: quote2 }, confidence: 0.8,
      },
    ],
    edges: [
      { from: 'child-1', to: 'node-x', type: 'supports', warrant: '层结构支持该主张', confidence: 0.9, required: true },
      { from: 'child-2', to: 'node-x', type: 'contradicts', warrant: 'multi-head 行为与该主张冲突', confidence: 0.8, required: false },
    ],
  }, ['node-x-c1', 'node-x-c2'])
  assert.equal(data.status, 'contested')
  assert.equal(data.children.length, 2)
  assert.equal(data.edges.length, 2)
  assert.deepEqual(data.edges.map((e) => e.type).sort(), ['contradicts', 'supports'])
  assert.equal(data.children[0].source.verified, true)
  assert.equal(data.children[1].source.verified, true)
  assert.equal(data.stopReason, undefined)
  assert.equal(data.lenses, undefined)
  assert.equal(data.questions, undefined)
  console.log('d) contested 支持/反对两支全部保留 ✓')
}

// e) unknown 空结果由服务端补充停止原因
{
  const data = await expand({ status: 'unknown', children: [], edges: [] })
  assert.equal(data.status, 'unknown')
  assert.match(data.stopReason, /补充原文|解释/)
  assert.deepEqual(data.children, [])
  assert.deepEqual(data.edges, [])
  console.log('e) unknown 空结果带停止原因 ✓')
}

// f) structured 时模型多给的 stopReason/lenses/questions 一律不返回
{
  const quote = 'The encoder is composed of a stack of N = 6 identical layers.'
  const data = await expand({
    status: 'structured',
    children: [{
      title: '子节点', type: 'concept',
      oneLine: 'encoder 由 6 个相同层堆叠',
      whyNeeded: '前置',
      source: { section: '3.1', quote }, confidence: 0.9,
    }],
    edges: [
      { from: 'child-1', to: 'node-x', type: 'requires', warrant: '前置依赖', confidence: 0.9, required: true },
    ],
    stopReason: '不应返回', lenses: ['concept'], questions: ['不应返回'],
  }, ['node-x-c1'])
  assert.equal(data.status, 'structured')
  assert.equal(data.children.length, 1)
  assert.equal(data.stopReason, undefined)
  assert.equal(data.lenses, undefined)
  assert.equal(data.questions, undefined)
  console.log('f) structured 不返回 stopReason/lenses/questions ✓')
}

globalThis.fetch = originalFetch
console.log('handler: state checks passed')