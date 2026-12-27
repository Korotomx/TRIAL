import { DEAD_END_STATUSES, verifiedSides, type ExpandResponse } from './contract.ts'
import { llmConfig, MAX_BODY_CHARS, type LlmConfig } from './config.ts'
import { generate } from './llm.ts'
import {
  buildSystemPrompt, buildFramePrompt, buildForcedExternalPrompt, expandContext, forcedExternalContext,
} from './prompts.ts'
import {
  parseExpandInput, validateAnswer, validateFrame, type Answer, type Drops,
  type ExpandInput, type ValidatedExternal,
} from './validate.ts'
import { GraphValidationError, validateBatch } from './validateGraph.ts'
import { allocate, childLimit, externalLimit } from './budget.ts'
import { verify } from './verification.ts'
import { attachLinkChecks } from './externalLinks.ts'

async function explain(input: ExpandInput, config: LlmConfig, drops: Drops) {
  const maxChildren = externalLimit(input)
  const context = {
    target: input.target, node: input.node, lens: input.lens, allowExternal: maxChildren > 0,
    paperText: forcedExternalContext(input), externalUsed: input.externalUsed, externalDepth: input.externalDepth,
  }
  const frame = await generate(config, buildFramePrompt(), JSON.stringify(context), { temperature: 0.3 })
  const batch = allocate(validateFrame(frame?.value, input, drops), input, drops)
  if (batch.children.length || !maxChildren) return batch

  const forced = await generate(config, buildForcedExternalPrompt(maxChildren),
    JSON.stringify({ ...context, maxChildren, forceExternal: true }), { temperature: 0.4 })
  if (!forced) return batch
  const answer = validateAnswer(forced.value, input, drops, true)
  const result = answer && allocate(answer, input, drops)
  if (!result?.children.length) return { ...batch, externalFallback: 'empty' as const }
  return input.node.status.startsWith('atomic_') ? result
    : { ...result, status: 'structured' as const, externalOnly: true }
}

async function complete(first: Answer, input: ExpandInput, config: LlmConfig, drops: Drops): Promise<ExpandResponse> {
  const { batch, counts } = await verify(first, input.paperText, config)
  const selected = allocate(batch, input, drops, first.status === 'contested')
  let answer = { ...first, ...selected }
  const parentId = input.node.id
  if (!selected.children.length && DEAD_END_STATUSES.has(first.status)) {
    const current = { ...input, node: { ...input.node, status: first.status } }
    answer = { ...answer, ...await explain(current, config, drops) }
  }
  const { children, edges } = answer
  validateBatch(parentId, children, edges, input.mode)
  if (!children.length) {
    if (first.status === 'structured' || first.status === 'contested') answer.status = 'insufficient_source'
    answer.stopReason ??= first.status === 'ill_structured' ? '目标不够明确，请收窄问题或切换视角。'
      : drops.budgetSkipped ? '来源限制或预算不足，请缩小范围或补充原文。'
      : '没有通过核验的依据，请补充原文或请求解释。'
  } else if (answer.status === 'contested') {
    const sides = verifiedSides(parentId, children, edges)
    if (sides.size === 1) answer.stopReason = '另一侧未核实，请补充材料后再判断。'
    if (!sides.size) answer.stopReason = '争议双方均未核实，请补充双方的原文依据。'
  }
  const external = children.filter((c): c is ValidatedExternal => !!c.external)
  await attachLinkChecks(external)
  const externalDropped = drops.droppedExternalNodes + drops.droppedRefs
  return {
    ok: true, parentId, ...answer, externalDropped,
    verification: {
      ...counts, ...drops, external: external.length,
      externalRefs: external.reduce((n, c) => n + c.externalSources.length, 0),
      externalDropped,
    },
  }
}

export async function expand(request: Request, headers: Record<string, string>): Promise<Response> {
  const error = (error: string, status = 400) => Response.json({ ok: false, error }, { status, headers })
  const config = llmConfig()
  if (!config) return error('service_not_configured', 503)
  let input
  try {
    const text = await request.text()
    if (text.length <= MAX_BODY_CHARS) input = parseExpandInput(JSON.parse(text))
  } catch {
    return error('invalid_input')
  }
  if (!input) return error('invalid_input')
  const allowExternal = externalLimit(input) > 0
  const system = buildSystemPrompt(input.mode, childLimit(input), allowExternal, input.focus)
  const output = await generate(config, system, JSON.stringify({
    ...input, allowExternal, paperText: expandContext(input),
  }), { repair: true })
  if (!output) return error('upstream_error', 502)
  const drops = { droppedExternalNodes: 0, droppedRefs: 0, budgetSkipped: 0 }
  try {
    const first = validateAnswer(output.value, input, drops)
    if (!first) return error('invalid_json')
    return Response.json(await complete(first, input, config, drops), { headers })
  } catch (err) {
    if (err instanceof GraphValidationError) return error('invalid_json')
    throw err
  }
}
