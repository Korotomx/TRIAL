import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const paperText = readFileSync(join(root, 'PAPER_TEXT.md'), 'utf8')
const QUOTE = 'The encoder is composed of a stack of N = 6 identical layers.'

const env = {
  LLM_API_KEY: 'test-key',
  LLM_BASE_URL: 'https://llm.test',
  LLM_MODEL: 'main-model',
  LLM_JUDGE_MODEL: 'judge-model',
}
globalThis.Deno = { env: { get: (key) => env[key] } }

const parent = {
  id: 'goal',
  title: '理解 Gamer 如何在长时序游戏中实时控制角色',
  oneLine: '目标节点',
  whyNeeded: 'anchor',
  type: 'goal',
  status: 'atomic_fact',
}

const FRAME = {
  children: [
    {
      title: '是什么：统一键鼠动作接口', type: 'definition',
      oneLine: '定义模型与游戏之间交换动作的格式', whyNeeded: '没有它就无法描述控制输出',
      source: { section: '3.1', quote: QUOTE }, confidence: 0.85,
    },
    {
      external: true, source: null,
      title: '为什么：跨游戏泛化的价值', type: 'claim',
      oneLine: '解释统一接口为什么能迁移到未见游戏', whyNeeded: '缺了它不理解这样做的意义',
      sourceNote: '智能体：跨环境泛化', externalSources: [], confidence: 0.7,
    },
    {
      external: true, source: null,
      title: '怎么实现：稀疏思考与多轮 RL', type: 'skill',
      oneLine: '给出训练与推理的关键步骤', whyNeeded: '缺了它不知道系统如何运转',
      sourceNote: '强化学习：多轮训练', externalSources: [], confidence: 0.7,
    },
  ],
  edges: [
    { from: 'child-1', to: 'goal', type: 'requires', warrant: '错误示范：模型可能写成 requires', confidence: 0.8, required: true },
  ],
}

const ATOMIC = { status: 'atomic_fact', children: [], edges: [], stopReason: '单一事实' }
const STRUCTURED = {
  status: 'structured',
  children: [{
    title: '子层结构', type: 'concept', oneLine: 'encoder 由相同子层堆叠', whyNeeded: '理解层才能理解整体',
    source: { section: '3.1', quote: QUOTE }, confidence: 0.8,
  }],
  edges: [{ from: 'child-1', to: 'goal', type: 'requires', warrant: '层结构是载体', confidence: 0.8, required: true }],
}
let normalOutput = ATOMIC

let frameCalls = 0
let judgeModel = null
const originalFetch = globalThis.fetch
globalThis.fetch = async (_url, init) => {
  const body = JSON.parse(init.body)
  const system = body.messages[0].content
  if (system.includes('理解框架')) {
    frameCalls += 1
    return jsonResponse(FRAME)
  }
  if (system.includes('引文核验器')) {
    judgeModel = body.model
    const items = JSON.parse(body.messages[1].content).items ?? []
    return jsonResponse({ items: items.map((i) => ({ id: i.id, support: 'yes', reason: '直接支撑' })) })
  }
  return jsonResponse(normalOutput)
}

function jsonResponse(payload) {
  return new Response(
    JSON.stringify({ choices: [{ message: { content: JSON.stringify(payload) } }] }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  )
}

const { handler } = await import('../functions/app/handler.ts')

const response = await handler(new Request('https://x.qoder.zone/functions/v1/app/expand', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    target: parent.title, node: parent, lens: 'concept', maxChildren: 3, paperText,
  }),
}))
const data = await response.json()
assert.equal(response.status, 200)
assert.equal(data.ok, true)
assert.equal(frameCalls, 1, 'frame prompt is called once')
assert.equal(data.status, 'atomic_fact', 'parent keeps its atomic status')
assert.equal(data.children.length, 3, 'what / why / how are all present')
assert.deepEqual(
  data.edges.map((e) => e.type).sort(),
  ['defines', 'derives', 'supports'],
  'frame edges use explanatory types',
)
assert.deepEqual(data.children.map(c => c.frameSlot), ['defines', 'supports', 'derives'])
assert.ok(data.edges.every(e => e.frame && data.children.find(c => c.id === e.from).frameSlot === e.type))
assert.ok(data.edges.every((e) => e.required === false), 'frame edges are not required')
assert.ok(data.edges.every((e) => e.to === 'goal'))
assert.equal(frameCalls, 1, 'frame originals skip the judge call')

// Judge model env applies to ordinary expansions.
normalOutput = STRUCTURED
judgeModel = null
const structured = await handler(new Request('https://x.qoder.zone/functions/v1/app/expand', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    target: parent.title,
    node: { ...parent, status: 'structured' },
    lens: 'concept', maxChildren: 3, paperText,
  }),
}))
assert.equal(structured.status, 200)
assert.equal(judgeModel, 'judge-model', 'judge uses LLM_JUDGE_MODEL')

// Recommended index is never -1 when candidates exist.
globalThis.fetch = async () =>
  jsonResponse({
    candidates: [
      {
        title: '事实 A', gloss: 'a', type: 'conclusion', kind: 'fact', decomposable: false,
        decomposeReason: '单一事实', reason: '直接陈述', confidence: 0.5, lens: 'concept',
      },
      {
        title: '事实 B', gloss: 'b', type: 'conclusion', kind: 'fact', decomposable: false,
        decomposeReason: '单一事实', reason: '直接陈述', confidence: 0.8, lens: 'concept',
      },
    ],
    recommended: -1,
  })
const targets = await handler(new Request('https://x.qoder.zone/functions/v1/app/targets', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ paperText }),
}))
const targetData = await targets.json()
assert.equal(targets.status, 200)
assert.equal(targetData.recommended, 1, 'falls back to the most confident candidate')
assert.match(targetData.note, /继续.*解释/)

globalThis.fetch = originalFetch
console.log('frame: all checks passed')
