// Run with node dev/model-output-check.mjs. No credentials or network required.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildSystemPrompt } from '../functions/app/prompts.ts'
import { buildRequest } from '../src/graph/state/expand.ts'
import { nextTopUp } from '../src/graph/state/depth.ts'
import { merge } from '../src/graph/state/merge.ts'
import { selectFrontier } from '../src/graph/frontier.ts'
import { buildLearningPlanMarkdown } from '../src/lib/exportMarkdown.ts'

globalThis.Deno = { env: { get: () => 'mock' } }
const { handler } = await import('../functions/app/handler.ts')
const goal = {
  id: 'goal', type: 'goal', title: 'Weighted sum', oneLine: 'Sum the terms', whyNeeded: 'Target',
  status: 'structured', mastery: 'unknown', childrenLoaded: false,
}
const graph = { target: goal.title, lens: 'concept', nodes: [goal], edges: [] }
const quote = 'Weights scale the values.'
const child = {
  title: 'Weights', type: 'concept', oneLine: quote, whyNeeded: 'Scale each value',
  source: { section: '1', quote }, confidence: 0.8,
}

test('plan prompt distinguishes mandatory prerequisites from supporting evidence', () => {
  const prompt = buildSystemPrompt('plan', 5, true)
  assert.ok(/必要前置.*requires.*required=true/.test(prompt))
  assert.ok(/supports.*required=false.*先修/.test(prompt))
})

test('only plan asks for a chain, including when children has a focus', () => {
  assert.match(buildSystemPrompt('plan', 5, true), /主链必须是一条链/)
  for (const focus of [undefined, 'Which dimensions matter?']) {
    const prompt = buildSystemPrompt('children', 3, true, focus)
    assert.ok(!prompt.includes('主链必须是一条链'))
    assert.ok(/每条边的 to.*node\.id.*禁止.*child-/.test(prompt))
  }
})

async function expand(mode, model) {
  const input = buildRequest(graph, goal.id, quote, false, { mode })
  let generations = 0
  globalThis.fetch = async (_, init) => {
    const { messages } = JSON.parse(init.body)
    const { items } = JSON.parse(messages[1].content)
    if (!items) generations++
    const output = items ? { items: items.map(({ id }) => ({ id, support: 'yes', reason: 'OK' })) } : model
    const content = typeof output === 'string' ? output : JSON.stringify(output)
    return Response.json({ choices: [{ message: { content } }] })
  }
  const response = await handler(new Request('https://local.test/expand', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
  }))
  return { input, status: response.status, body: await response.json(), generations }
}

for (const type of ['supports', 'requires']) {
  test('main=true and required=true preserve ' + type + ' through export', async () => {
    const relation = { type, required: true, warrant: 'Scale each value' }
    const { input, status, body } = await expand('plan', {
      status: 'structured', nodes: [{ ...child, key: 'n1', parent: null, main: true, relation }],
    })
    assert.equal(status, 200)
    assert.equal(body.edges[0].type, type)
    assert.equal(body.edges[0].required, true)
    const merged = merge(graph, body, input).graph
    const decision = nextTopUp(merged)
    const plan = selectFrontier(merged, { mastery: {} })
    const markdown = buildLearningPlanMarkdown(merged, {})
    assert.match(markdown, /## Critical path/)
    if (type === 'supports') {
      assert.deepEqual(decision, { reason: 'no_eligible', depth: 0 })
      assert.deepEqual(plan.orderedIds, [])
      assert.doesNotMatch(markdown, /^1\. \*\*Weights\*\*/m)
    } else {
      assert.equal(decision.depth, 1)
      assert.equal(decision.node.title, 'Weights')
      assert.deepEqual(plan.orderedIds, [decision.node.id])
      assert.match(markdown, /^1\. \*\*Weights\*\*/m)
    }
  })
}

const edge = { from: 'child-1', to: goal.id, type: 'requires', confidence: 0.8, required: true, warrant: 'Needed' }
const answer = { status: 'structured', children: [child], edges: [edge] }
test('a JSON fence alone does not trigger repair', async () => {
  const { status, generations } = await expand('children', '```json\n' + JSON.stringify(answer) + '\n```')
  assert.equal(status, 200)
  assert.equal(generations, 1)
})

for (const [label, model, attempts] of [
  ['malformed JSON after repair', '{"status":', 2],
  ['literal null', 'null', 1],
  ['unexpected child ID', { ...answer, children: [{ ...child, id: 'child-1' }] }, 1],
  ['wrong parent', { ...answer, edges: [{ ...edge, to: 'other' }] }, 1],
  ['second child pointing to the first', {
    ...answer, children: [child, { ...child, title: 'Values' }],
    edges: [edge, { ...edge, from: 'child-2', to: 'child-1' }],
  }, 1],
  ['orphan', { ...answer, edges: [] }, 1],
]) {
  test('children rejects ' + label, async () => {
    const { status, body, generations } = await expand('children', model)
    assert.equal(status, 400)
    assert.deepEqual(body, { ok: false, error: 'invalid_json' })
    assert.equal(generations, attempts)
  })
}
