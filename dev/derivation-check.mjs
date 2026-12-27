import assert from 'node:assert/strict'
import {
  deriveReadyParents,
  getFinalChain,
  expansionState,
  getIncoming,
  getSteps,
  isParentComplete,
  isParentEligible,
  recomputeDerived,
} from '../src/graph/derivation.ts'
import { buildLearningPlanMarkdown } from '../src/lib/exportMarkdown.ts'

const nodes = [
  {
    id: 'goal',
    type: 'goal',
    title: '目标G',
    oneLine: '目标的一句话',
    whyNeeded: '终点',
    source: null,
    status: 'structured',
    confidence: 0.9,
    mastery: 'unknown',
    childrenLoaded: true,
  },
  {
    id: 'a',
    type: 'concept',
    title: 'A',
    oneLine: 'A 的一句话',
    whyNeeded: '必需前置',
    source: { docId: 'paper', section: '笔记 1', quote: '原文 A' },
    status: 'atomic_fact',
    confidence: 0.8,
    mastery: 'unknown',
    childrenLoaded: true,
  },
  {
    id: 'b',
    type: 'concept',
    title: 'B',
    oneLine: 'B 的一句话',
    whyNeeded: '必需前置',
    source: { docId: 'paper', section: '笔记 2', quote: '原文 B' },
    status: 'atomic_fact',
    confidence: 0.8,
    mastery: 'unknown',
    childrenLoaded: true,
  },
  {
    id: 'c',
    type: 'concept',
    title: 'C',
    oneLine: 'C 的一句话',
    whyNeeded: '支持材料',
    source: null,
    external: true,
    sourceNote: '模型补充的外部解释',
    status: 'atomic_fact',
    confidence: 0.8,
    mastery: 'unknown',
    childrenLoaded: true,
  },
  {
    id: 'd',
    type: 'counterexample',
    title: 'D',
    oneLine: 'D 的一句话',
    whyNeeded: '反例',
    source: { docId: 'paper', section: '笔记 3', quote: '原文 D' },
    status: 'atomic_fact',
    confidence: 0.8,
    mastery: 'unknown',
    childrenLoaded: true,
  },
]

const edges = [
  { id: 'ea', from: 'a', to: 'goal', type: 'requires', warrant: 'A 是目标前提', confidence: 0.9, required: true },
  { id: 'eb', from: 'b', to: 'goal', type: 'requires', warrant: 'B 是目标前提', confidence: 0.9, required: true },
  { id: 'ec', from: 'c', to: 'goal', type: 'supports', warrant: 'C 支持目标', confidence: 0.7, required: false },
  { id: 'ed', from: 'd', to: 'goal', type: 'contradicts', warrant: 'D 提出反驳', confidence: 0.6, required: false },
]

const graph = { nodes, edges, target: '目标G', lens: 'argument' }

const baseMastery = {
  goal: 'unknown',
  a: 'known',
  b: 'known',
  c: 'known',
  d: 'unknown',
}
const noChecks = {}

assert.deepEqual(
  getIncoming(graph, 'goal', ['requires']).map((e) => e.id),
  ['ea', 'eb'],
  'getIncoming filters by type',
)
assert.equal(getSteps(graph, 'goal').requiredSteps.length, 2)
assert.equal(getSteps(graph, 'goal').supportSteps.length, 1)
assert.equal(getSteps(graph, 'goal').contradictions.length, 1)

const eligible = isParentEligible(graph, 'goal', baseMastery, {})
assert.equal(eligible.eligible, true, 'all required/supports children known')
assert.deepEqual(eligible.missing, [])

const notEligible = isParentEligible(
  graph,
  'goal',
  { ...baseMastery, c: 'unknown' },
  {},
)
assert.equal(notEligible.eligible, false, 'unknown supports child blocks')
assert.deepEqual(notEligible.missing.map((n) => n.id), ['c'])
assert.equal(notEligible.reason, 'missing_prereqs')

const skipped = isParentEligible(
  graph,
  'goal',
  { ...baseMastery, a: 'skip' },
  {},
)
assert.equal(skipped.eligible, false, 'skip blocks parent')
assert.deepEqual(skipped.skipped.map((n) => n.id), ['a'])

// Optional supports remain ordinary steps except for frames and insufficient sources.
for (const [status, frame] of [['structured', true], ['insufficient_source', false]]) {
  const variant = {
    ...graph,
    nodes: nodes.map(n => n.id === 'goal' ? { ...n, status } : n),
    edges: edges.map(e => e.id === 'ec' ? { ...e, frame } : e),
  }
  assert.deepEqual(getSteps(variant, 'goal').supportSteps, [])
  assert.equal(isParentComplete(variant, 'goal', { ea: true, eb: true }), true)
  assert.equal(isParentEligible(variant, 'goal', { ...baseMastery, c: 'unknown' }).eligible, true)
}

const derivedGoal = isParentEligible(graph, 'goal', baseMastery, { goal: true })
assert.equal(derivedGoal.eligible, false, 'derived parent is not offered')
assert.equal(derivedGoal.reason, 'derived')

const allChecks = { ea: true, eb: true, ec: true }
assert.equal(isParentComplete(graph, 'goal', allChecks), true)
assert.equal(
  isParentComplete(graph, 'goal', { ea: true, eb: true }),
  false,
  'unchecked supports blocks completion',
)
assert.equal(
  isParentComplete(graph, 'goal', { ...allChecks, ed: true }),
  true,
  'contradicts checkbox does not participate',
)
assert.equal(
  isParentComplete(graph, 'goal', { ...allChecks, ec: false }),
  false,
)

const derivedMap = { goal: true }
const masteryKnown = { ...baseMastery, goal: 'known' }
const revoked = recomputeDerived(
  graph,
  { ...masteryKnown, a: 'unknown' },
  derivedMap,
  allChecks,
)
assert.equal(revoked.derived.goal, false, 'unknown child revokes parent derivation')
assert.equal(revoked.mastery.goal, 'unknown', 'goal mastery cascades back to unknown')
assert.deepEqual(allChecks, { ea: true, eb: true, ec: true }, 'edge checks are preserved')

const ready = deriveReadyParents(graph, baseMastery, {}, allChecks)
assert.equal(ready.derived.goal, true, 'ready parent auto-derives')
assert.equal(ready.mastery.goal, 'known')

// Atomic leaves are direct marks. Only the parent has proof steps.
const manual = deriveReadyParents(graph, masteryKnown, {}, allChecks)
assert.ok(!manual.derived.goal, 'a manual mark never changes source')
const plan = { ...graph, nodes: nodes.map(n => ({ ...n, childrenLoaded: false })) }
assert.equal(deriveReadyParents(plan, baseMastery, {}, allChecks).derived.goal, true)
assert.equal(isParentEligible(graph, 'goal', { ...baseMastery, goal: 'skip' }).eligible, false)
assert.equal(expansionState(plan, plan.nodes[0]), 'partial')
assert.equal(expansionState(graph, nodes[0]), 'expanded')
assert.equal(expansionState(plan, plan.nodes[2]), 'unattempted')
assert.equal(expansionState(graph, { ...nodes[0], frame: true }), 'explanation')
assert.equal(expansionState({ ...graph, edges: [] }, nodes[0]), 'empty')
assert.equal(isParentEligible({ ...plan, edges: [] }, 'goal', baseMastery).reason, 'not_loaded')
assert.equal(isParentEligible({ ...graph, edges: [] }, 'goal', baseMastery).reason, 'no_steps')
const chain = getFinalChain(graph, ready.derived)
assert.equal(chain.nodes[chain.nodes.length - 1].id, 'goal', 'goal is last (leaf → goal)')
for (const id of ['a', 'b', 'c']) {
  const nodeIndex = chain.nodes.findIndex((n) => n.id === id)
  assert.ok(nodeIndex >= 0 && nodeIndex < chain.nodes.length - 1, `${id} before goal`)
}
assert.deepEqual(
  chain.edges.map((e) => e.id).sort(),
  ['ea', 'eb', 'ec'],
  'chain carries derived required/supports edges',
)
assert.deepEqual(
  chain.contradictions.map((e) => e.id),
  ['ed'],
  'contradictions returned separately',
)

const directChain = getFinalChain(graph, { goal: true })
assert.equal(
  directChain.nodes[directChain.nodes.length - 1].id,
  'goal',
  'direct-known leaves still end at goal',
)
for (const id of ['a', 'b', 'c']) {
  assert.ok(
    directChain.nodes.some((n) => n.id === id),
    `direct-known ${id} kept in final chain`,
  )
}
assert.deepEqual(
  directChain.edges.map((e) => e.id).sort(),
  ['ea', 'eb', 'ec'],
  'direct-known leaves keep their required/supports steps',
)

const md = buildLearningPlanMarkdown(
  graph,
  { ...baseMastery, d: 'known', goal: 'known' },
  ready.derived,
  allChecks,
  {},
)
assert.ok(md.includes('## Derivation'), 'export has derivation section')
assert.ok(md.includes('- [x] A → 目标G: A 是目标前提 (source)'), 'required step line')
assert.ok(md.includes('- [x] C → 目标G: C 支持目标 (external)'), 'external source label')
assert.ok(md.includes('## Contradictions'), 'export has contradiction section')
assert.ok(md.includes('- [ ] D → 目标G: D 提出反驳 (not acknowledged)'), 'unacked contradiction')
assert.ok(md.includes('## Marked understood directly'), 'export has direct-known section')
assert.ok(md.includes('- D'), 'direct-known node listed')

const acked = buildLearningPlanMarkdown(
  graph,
  { ...baseMastery, d: 'known', goal: 'known' },
  ready.derived,
  allChecks,
  { ed: true },
)
assert.ok(acked.includes('- [x] D → 目标G: D 提出反驳 (acknowledged)'), 'acked contradiction')

console.log(
  'derivation: eligibility/complete/topology/recompute/export checks passed',
)