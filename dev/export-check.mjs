import { selectFrontier } from '../src/graph/frontier.ts'
import assert from 'node:assert/strict'
import { sampleGraph } from '../src/graph/sample.ts'
import {
  buildLearningPlanMarkdown,
  planFilename,
} from '../src/lib/exportMarkdown.ts'

const baseMastery = Object.fromEntries(
  sampleGraph.nodes.map((n) => [n.id, n.mastery]),
)
const section = (md, from, to) => md.slice(md.indexOf(from), md.indexOf(to))

const md = buildLearningPlanMarkdown(sampleGraph, baseMastery, {}, {}, {})
assert.ok(md.includes('# Backward learning plan'))
assert.ok(md.includes('## Understood'))
assert.ok(md.includes('## Skipped'))
assert.ok(md.includes('## Derivation'))
assert.ok(md.includes('## Contradictions'))
assert.ok(md.includes('## Marked understood directly'))
assert.ok(md.includes('```mermaid'))
assert.ok(md.includes('flowchart BT'))
assert.ok(md.includes('-.->'), 'supports edge rendered dashed')

const path = section(md, '## Critical path', '## Understood')
const plan = selectFrontier(sampleGraph, { mastery: baseMastery })
assert.deepEqual(
  [...path.matchAll(/^\d+\. \*\*(.*?)\*\*/gm)].map(m => m[1]),
  plan.orderedIds.map(id => sampleGraph.nodes.find(n => n.id === id).title),
)
const order = [
  'Query / Key / Value',
  'scaled dot-product attention',
  'multi-head attention',
  'Transformer encoder-decoder layer',
]
let prev = -1
for (const title of order) {
  const i = path.indexOf(`**${title}**`)
  assert.ok(i > prev, `frontier: ${title}`)
  prev = i
}

// known qkv: leaves the critical path, lands in 已掌握, gets classDef.
const knownMd = buildLearningPlanMarkdown(
  sampleGraph,
  {
    ...baseMastery,
    qkv: 'known',
  },
  {},
  {},
  {},
)
assert.ok(!section(knownMd, '## Critical path', '## Understood').includes('**Query / Key / Value**'))
assert.ok(section(knownMd, '## Understood', '## Skipped').includes('- Query / Key / Value'))
assert.ok(section(knownMd, '## Marked understood directly', '## Understood').includes('- Query / Key / Value'))
assert.ok(knownMd.includes('classDef known'))

// skip softmax: excluded from path and mermaid, listed in 已跳过.
const skipMd = buildLearningPlanMarkdown(
  sampleGraph,
  {
    ...baseMastery,
    softmax: 'skip',
  },
  {},
  {},
  {},
)
assert.ok(!section(skipMd, '## Critical path', '## Understood').includes('**softmax 归一化**'))
assert.ok(section(skipMd, '## Skipped', '## Dependency graph').includes('- softmax 归一化'))
assert.ok(!skipMd.slice(skipMd.indexOf('```mermaid')).includes('softmax'))
assert.ok(skipMd.includes('skipped 1'))

// filename sanitizes unsafe target characters.
assert.equal(
  planFilename('a/b\\c:d*e?f"g<h>i|j', '2026-11-21'),
  'backward-plan-a-b-c-d-e-f-g-h-i-j-2026-11-21.md',
)

// illustrative external example is marked in the exported plan.
const externalGraph = {
  target: '理解指数遗忘',
  lens: 'concept',
  nodes: [
    {
      id: 'goal', type: 'goal', title: '理解指数遗忘', oneLine: '目标',
      whyNeeded: '落脚点', source: null, status: 'structured', confidence: 0.9,
      mastery: 'unknown', childrenLoaded: true,
    },
    {
      id: 'ext', type: 'example', title: '示意手算', oneLine: '取 α=0.5 演示',
      whyNeeded: '帮助理解', source: null, external: true,
      sourceNote: '计算示例（示意参数）', illustrative: true, status: 'structured',
      confidence: 0.7, mastery: 'unknown', childrenLoaded: false,
    },
  ],
  edges: [
    { id: 'e1', from: 'ext', to: 'goal', type: 'requires', warrant: '示意示例', confidence: 0.7, required: true },
  ],
}
const externalMd = buildLearningPlanMarkdown(
  externalGraph,
  { goal: 'unknown', ext: 'unknown' },
  {},
  {},
  {},
)
assert.ok(externalMd.includes('External knowledge (not in source · illustrative)'))
assert.ok(externalMd.includes('external · illustrative, not verified against source'))

console.log('export: all checks passed')