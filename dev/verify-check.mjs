import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import {
  MIN_QUOTE_CHARS,
  applyVerdicts,
  isVerbatimQuote,
  normalizeForMatch,
  parseJudgeOutput,
} from '../functions/app/verify.ts'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const paperText = readFileSync(join(root, 'PAPER_TEXT.md'), 'utf8')

const abstractQuote =
  'We propose a new simple network architecture, the Transformer, based solely on attention mechanisms'

// 1. Verbatim pass on real text.
assert.equal(isVerbatimQuote(abstractQuote, paperText), true)
assert.equal(isVerbatimQuote('The encoder is composed of a stack of N = 6 identical layers.', paperText), true)

// 2. Paraphrase and short quote fail.
assert.equal(isVerbatimQuote('The Transformer does not use recurrence or convolution at all.', paperText), false)
assert.equal(isVerbatimQuote('attention', paperText), false)
assert.equal(isVerbatimQuote('x'.repeat(MIN_QUOTE_CHARS - 1), paperText), false)

// 3. Normalization bridges typographic punctuation and whitespace.
const typographic = 'Multi-head attention allows the model to jointly attend to information\nfrom different representation subspaces at different positions.'
assert.equal(isVerbatimQuote(typographic, paperText), true)
assert.equal(normalizeForMatch('“Quote” — test x'), '"quote" - test x')

// 4. Judge parsing rejects unknown ids and bad verdicts.
const ids = ['layer-c1', 'layer-c2']
const verdicts = parseJudgeOutput({
  items: [
    { id: 'layer-c1', support: 'no', reason: '引文讲 multi-head，未支撑 self-attention' },
    { id: 'layer-c2', support: 'partial', reason: '只支持一半' },
    { id: 'layer-c9', support: 'yes', reason: 'unknown id' },
    { id: 'layer-c1', support: 'maybe', reason: 'bad support' },
  ],
}, ids)
assert.equal(verdicts.size, 2)
assert.equal(verdicts.get('layer-c1')?.support, 'no')

// 5. applyVerdicts drops `no`, lowers `partial`, marks unchecked when judge failed.
const children = [
  { id: 'a', oneLine: 'A', confidence: 0.9, source: { section: 's', quote: 'q-a' } },
  { id: 'b', oneLine: 'B', confidence: 0.9, source: { section: 's', quote: 'q-b' } },
  { id: 'c', oneLine: 'C', confidence: 0.8, source: { section: 's', quote: 'q-c' } },
]
const applied = applyVerdicts(children, new Map([
  ['a', { support: 'yes', reason: 'ok' }],
  ['b', { support: 'no', reason: 'mismatch' }],
  ['c', { support: 'partial', reason: 'weak' }],
]))
assert.equal(applied.children.length, 2)
assert.equal(applied.semanticDropped, 1)
assert.equal(applied.partial, 1)
assert.equal(applied.children[0].confidence, 0.9)
assert.equal(applied.children[0].source.verified, true)
assert.equal(applied.children[1].confidence, 0.56)
assert.equal(applied.children[1].source.support, 'partial')
assert.equal(applied.children[0].source.supportReason, 'ok')
assert.equal(applied.children[1].source.supportReason, 'weak')

const unchecked = applyVerdicts(children, null)
assert.equal(unchecked.children.length, 3)
assert.equal(unchecked.unchecked, 3)
assert.equal(unchecked.children[0].source.verified, false)
assert.equal(unchecked.children[0].source.supportReason, undefined)

// 6. supportReason is truncated to 300 chars.
const long = applyVerdicts(
  [{ id: 'a', oneLine: 'A', confidence: 0.9, source: { section: 's', quote: 'q-a' } }],
  new Map([['a', { support: 'yes', reason: 'x'.repeat(350) }]]),
)
assert.equal(long.children[0].source.supportReason.length, 300)

console.log('verify.ts: all checks passed')
