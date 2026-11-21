import assert from 'node:assert/strict'
import {
  MAX_MATERIAL_CHARS,
  countBrokenGlyphs,
  isPdfFile,
  isSupportedFileName,
  normalizeExtractedText,
  truncateToLimit,
  unsupportedFileMessage,
} from '../src/lib/fileText.ts'

assert.equal(isSupportedFileName('paper.md'), true)
assert.equal(isSupportedFileName('notes.TXT'), true)
assert.equal(isSupportedFileName('paper.pdf'), true)
assert.equal(isSupportedFileName('paper.docx'), false)
assert.equal(isPdfFile({ name: 'paper.PDF', type: '' }), true)
assert.equal(isPdfFile({ name: 'paper.md', type: 'text/markdown' }), false)

assert.equal(
  normalizeExtractedText('  hello   world \r\n\r\n\r\nnext\t line  '),
  'hello world\n\nnext line',
)
assert.equal(normalizeExtractedText('a b c'), 'a b c')
assert.equal(normalizeExtractedText('ﬁnal ﬂow eﬀect'), 'final flow effect')
assert.equal(countBrokenGlyphs('abc'), 0)
assert.equal(countBrokenGlyphs('a\uFFFDb\uE000c'), 2)

const short = truncateToLimit('abc', 10)
assert.deepEqual(short, { text: 'abc', truncated: false })
const long = truncateToLimit('x'.repeat(MAX_MATERIAL_CHARS + 5))
assert.equal(long.truncated, true)
assert.equal(long.text.length, MAX_MATERIAL_CHARS)

assert.match(unsupportedFileMessage('a.docx'), /\.md/)
console.log('fileText: all checks passed')
