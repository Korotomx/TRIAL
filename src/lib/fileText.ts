import { MAX_PAPER_CHARS } from '../../functions/app/contract.ts'

export const MAX_MATERIAL_CHARS = MAX_PAPER_CHARS
export const MAX_FILE_BYTES = 20 * 1024 * 1024
export const MAX_PDF_PAGES = 120

const SUPPORTED_EXTENSIONS = ['.md', '.markdown', '.txt', '.pdf'] as const

const LIGATURES: Record<string, string> = {
  'ﬀ': 'ff',
  'ﬁ': 'fi',
  'ﬂ': 'fl',
  'ﬃ': 'ffi',
  'ﬄ': 'ffl',
  'ﬅ': 'st',
  'ﬆ': 'st',
}

export function isSupportedFileName(name: string): boolean {
  const lower = name.toLowerCase()
  return SUPPORTED_EXTENSIONS.some((ext) => lower.endsWith(ext))
}

export function isPdfFile(file: Pick<File, 'name' | 'type'>): boolean {
  return file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')
}

function normalizeSpaceChar(ch: string): string {
  const code = ch.codePointAt(0) ?? 0
  if (code === 0x00A0 || (code >= 0x2000 && code <= 0x200B) || code === 0x202F || code === 0x205F || code === 0x3000) {
    return ' '
  }
  return ch
}

/**
 * Collapse PDF/HTML extraction noise while keeping paragraph breaks.
 * PDFs often emit ligatures, soft hyphens, private-use glyphs and Unicode spaces.
 */
export function normalizeExtractedText(input: string): string {
  let text = input
    .replace(/\r\n?/g, '\n')
    .replace(/­/g, '')
    .replace(/[ﬀ-ﬆ]/g, (ch) => LIGATURES[ch] ?? ch)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/[‘’′]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—−]/g, '-')

  let out = ''
  for (const ch of text) out += normalizeSpaceChar(ch)
  text = out

  return text
    .replace(/[ \t]+\n/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** How many glyphs PDF extraction failed to map (replacement / private-use chars). */
export function countBrokenGlyphs(text: string): number {
  let count = 0
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0
    if (code === 0xFFFD || (code >= 0xE000 && code <= 0xF8FF)) count += 1
  }
  return count
}

export function truncateToLimit(
  text: string,
  limit = MAX_MATERIAL_CHARS,
): { text: string; truncated: boolean } {
  if (text.length <= limit) return { text, truncated: false }
  return { text: text.slice(0, limit), truncated: true }
}

export interface ExtractResult {
  text: string
  fileName: string
  pageCount?: number
  truncated: boolean
  warning?: string
}

export function unsupportedFileMessage(name: string): string {
  return `Unsupported file type: ${name}. Choose .md, .txt, or .pdf.`
}
