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
assert.ok(md.includes('# 先修学习计划'))
assert.ok(md.includes('## 已掌握'))
assert.ok(md.includes('## 已跳过'))
assert.ok(md.includes('## 推导链'))
assert.ok(md.includes('## 争议与反驳'))
assert.ok(md.includes('## 直接懂了'))
assert.ok(md.includes('```mermaid'))
assert.ok(md.includes('flowchart BT'))
assert.ok(md.includes('-.->'), 'supports edge rendered dashed')

const path = section(md, '## 关键路径', '## 已掌握')
const order = [
  'Query / Key / Value',
  'scaled dot-product attention',
  'multi-head attention',
  'Transformer encoder-decoder layer',
  sampleGraph.target,
]
let prev = -1
for (const title of order) {
  const i = path.indexOf(`**${title}**`)
  assert.ok(i > prev, `postorder: ${title}`)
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
assert.ok(!section(knownMd, '## 关键路径', '## 已掌握').includes('**Query / Key / Value**'))
assert.ok(section(knownMd, '## 已掌握', '## 已跳过').includes('- Query / Key / Value'))
assert.ok(section(knownMd, '## 直接懂了', '## 已掌握').includes('- Query / Key / Value'))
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
assert.ok(!section(skipMd, '## 关键路径', '## 已掌握').includes('**softmax 归一化**'))
assert.ok(section(skipMd, '## 已跳过', '## 依赖图').includes('- softmax 归一化'))
assert.ok(!skipMd.slice(skipMd.indexOf('```mermaid')).includes('softmax'))
assert.ok(skipMd.includes('已跳过 1 项'))

// filename sanitizes unsafe target characters.
assert.equal(
  planFilename('a/b\\c:d*e?f"g<h>i|j', '2026-11-21'),
  'prereq-学习计划-a-b-c-d-e-f-g-h-i-j-2026-11-21.md',
)

console.log('export: all checks passed')