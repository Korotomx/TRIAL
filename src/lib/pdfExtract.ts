import workerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import {
  MAX_FILE_BYTES,
  MAX_MATERIAL_CHARS,
  MAX_PDF_PAGES,
  countBrokenGlyphs,
  isPdfFile,
  isSupportedFileName,
  normalizeExtractedText,
  truncateToLimit,
  unsupportedFileMessage,
  type ExtractResult,
} from './fileText'

async function extractPdfText(file: File): Promise<{ text: string; pageCount: number; pageLimited: boolean }> {
  const pdfjs = await import('pdfjs-dist')
  pdfjs.GlobalWorkerOptions.workerSrc = workerSrc

  const data = new Uint8Array(await file.arrayBuffer())
  const doc = await pdfjs.getDocument({ data }).promise
  const totalPages = doc.numPages
  const pageCount = Math.min(totalPages, MAX_PDF_PAGES)
  const pages: string[] = []

  try {
    for (let pageNo = 1; pageNo <= pageCount; pageNo += 1) {
      const page = await doc.getPage(pageNo)
      const content = await page.getTextContent()
      let pageText = ''
      for (const item of content.items) {
        if (!('str' in item)) continue
        pageText += item.str
        pageText += item.hasEOL ? '\n' : ' '
      }
      pages.push(pageText)
      page.cleanup()
    }
  } finally {
    await doc.destroy()
  }

  return {
    text: pages.join('\n\n'),
    pageCount: totalPages,
    pageLimited: totalPages > MAX_PDF_PAGES,
  }
}

export async function extractTextFromFile(file: File): Promise<ExtractResult> {
  if (!isSupportedFileName(file.name)) {
    throw new Error(unsupportedFileMessage(file.name))
  }
  if (file.size > MAX_FILE_BYTES) {
    throw new Error('File is over 20MB. Split it or paste only the relevant section.')
  }

  let raw: string
  let pageCount: number | undefined
  const warnings: string[] = []

  if (isPdfFile(file)) {
    try {
      const pdf = await extractPdfText(file)
      raw = pdf.text
      pageCount = pdf.pageCount
      if (pdf.pageLimited) {
        warnings.push(`Only the first ${MAX_PDF_PAGES} pages were parsed; later pages were skipped.`)
      }
    } catch (err) {
      const name = err instanceof Error ? err.name : ''
      if (name === 'PasswordException') {
        throw new Error('This PDF is password-protected. Remove the password, or paste the text directly.')
      }
      throw new Error('Could not parse this PDF. Scanned PDFs need OCR — paste the text instead.')
    }
  } else {
    raw = await file.text()
  }

  const normalized = normalizeExtractedText(raw)
  if (isPdfFile(file) && pageCount !== undefined && normalized.length < 200) {
    warnings.push('This looks like a scanned PDF with no extractable text. Paste the text or try another file.')
  }
  if (isPdfFile(file)) {
    const broken = countBrokenGlyphs(raw)
    if (broken > 20 || broken / Math.max(raw.length, 1) > 0.005) {
      warnings.push('Formulas or special symbols may not have extracted cleanly. Paste key formulas manually or use Markdown.')
    }
  }
  const limited = truncateToLimit(normalized, MAX_MATERIAL_CHARS)

  return {
    text: limited.text,
    fileName: file.name,
    pageCount,
    truncated: limited.truncated,
    warning: warnings.length > 0 ? warnings.join(' ') : undefined,
  }
}
