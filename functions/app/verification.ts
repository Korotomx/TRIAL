import { JUDGE_TIMEOUT_MS, type LlmConfig } from './config.ts'
import { generate } from './llm.ts'
import {
  applyVerdicts, buildJudgePayload, buildJudgeSystemPrompt, isVerbatimQuote, parseJudgeOutput,
} from './verify.ts'
import type { Batch, ValidatedOriginal } from './validate.ts'

async function judgeQuotes(config: LlmConfig, children: ValidatedOriginal[]) {
  if (!children.length) return null
  const payload = buildJudgePayload(children.map(c => ({
    id: c.id, oneLine: c.oneLine, quote: c.source.quote,
  })))
  const output = await generate({ ...config, model: config.judgeModel },
    buildJudgeSystemPrompt(), payload, { temperature: 0, timeout: JUDGE_TIMEOUT_MS })
  return parseJudgeOutput(output?.value, children.map(c => c.id))
}

// Missing ancestors may have been removed either by source checks or by validation.
// A warrant for the old endpoint cannot justify a new prerequisite.
function reconnect(batch: Batch): Batch {
  const kept = new Set(batch.children.map(c => c.id))
  const parents = new Map(batch.edges.map(e => [e.from, e.to]))
  const moved = new Set<string>()
  const edges = batch.edges.filter(e => kept.has(e.from)).map(edge => {
    let to = edge.to
    while (!kept.has(to) && parents.has(to)) to = parents.get(to)!
    if (to === edge.to) return edge
    moved.add(edge.from)
    return { ...edge, to, type: 'thematic' as const, required: false,
      warrant: '原上级未通过核验，仅作背景，和新上级的关系待核查。' }
  })
  return { edges, children: batch.children.map(c => moved.has(c.id) ? { ...c, main: false } : c) }
}

export async function verify(batch: Batch, text: string, config: LlmConfig) {
  const originals = batch.children.filter((c): c is ValidatedOriginal => !c.external && !c.frame)
  const anchored = originals.filter(c => isVerbatimQuote(c.source.quote, text))
  const applied = applyVerdicts(anchored, await judgeQuotes(config, anchored))
  const accepted = new Map(applied.children.map(c => [c.id, c]))
  const children = batch.children.filter(c => c.external || c.frame || accepted.has(c.id))
    .map(c => accepted.get(c.id) ?? c)
  return {
    batch: reconnect({ children, edges: batch.edges }),
    counts: {
      checked: originals.length, substringDropped: originals.length - anchored.length,
      semanticDropped: applied.semanticDropped, partial: applied.partial, unchecked: applied.unchecked,
    },
  }
}
