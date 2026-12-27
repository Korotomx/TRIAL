import { MAX_CAPTION_CHARS, MAX_FIGURES, isNonEmptyString, isRecord, type FigureRef } from './contract.ts'

const FIGURE_TIMEOUT_MS = 8_000
const FIGURE_CACHE_TTL_MS = 10 * 60 * 1000
const figureCache = new Map<string, { at: number; figures: FigureRef[] }>()

function extractArxivId(rawUrl: unknown, rawId: unknown): string | null {
  const candidate = isNonEmptyString(rawId)
    ? rawId.trim()
    : isNonEmptyString(rawUrl)
      ? rawUrl.trim()
      : ''
  if (!candidate) return null

  const idPattern = /(\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+(?:\.[A-Z]{2})?\/\d{7}(?:v\d+)?)/i
  const match = idPattern.exec(candidate)
  if (!match) return null

  if (isNonEmptyString(rawUrl)) {
    try {
      const url = new URL(rawUrl.trim())
      const host = url.hostname.toLowerCase()
      if (host !== 'arxiv.org' && host !== 'www.arxiv.org' && host !== 'ar5iv.labs.arxiv.org') {
        return null
      }
    } catch {
      return null
    }
  }

  return match[1]
}

function decodeHtmlEntities(text: string): string {
  const named: Record<string, string> = {
    amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  }
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&([a-z]+);/gi, (_, name: string) => named[name.toLowerCase()] ?? `&${name};`)
}

function cleanCaption(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_CAPTION_CHARS)
}

function parseArxivFigures(html: string, baseUrl: string): FigureRef[] {
  const figures: FigureRef[] = []
  const seen = new Set<string>()
  const figureRe = /<figure\b[^>]*>([\s\S]*?)<\/figure>/gi
  let match: RegExpExecArray | null

  while ((match = figureRe.exec(html)) !== null && figures.length < MAX_FIGURES) {
    const block = match[1]
    const img = /<img\b[^>]*?\bsrc\s*=\s*["']([^"']+)["'][^>]*>/i.exec(block)
    if (!img) continue
    const rawSrc = decodeHtmlEntities(img[1].trim())
    if (!rawSrc || rawSrc.startsWith('data:')) continue
    if (/logo|icon|badge|avatar|spinner/i.test(rawSrc)) continue

    let url: string
    try {
      url = new URL(rawSrc, baseUrl).toString()
    } catch {
      continue
    }
    if (!/^https?:\/\//i.test(url) || seen.has(url)) continue
    if (/\.svg($|\?)/i.test(url)) continue

    const cap = /<figcaption\b[^>]*>([\s\S]*?)<\/figcaption>/i.exec(block)
    const caption = cap ? cleanCaption(cap[1]) : ''
    seen.add(url)
    figures.push({ id: `fig-${figures.length + 1}`, url, caption })
  }

  return figures
}

async function fetchArxivFigures(arxivId: string): Promise<FigureRef[]> {
  const now = Date.now()
  const cached = figureCache.get(arxivId)
  if (cached && now - cached.at < FIGURE_CACHE_TTL_MS) return cached.figures

  const urls = [
    `https://arxiv.org/html/${arxivId}`,
    `https://ar5iv.labs.arxiv.org/html/${arxivId}`,
  ]
  for (const url of urls) {
    let response: Response
    try {
      response = await fetch(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; PrereqBot/0.1; +https://prereq-graph-za77za4aexl.qoder.zone/)',
          Accept: 'text/html,application/xhtml+xml',
        },
        signal: AbortSignal.timeout(FIGURE_TIMEOUT_MS),
      })
    } catch {
      continue
    }
    if (!response.ok) continue
    let html: string
    try {
      html = await response.text()
    } catch {
      continue
    }
    const figures = parseArxivFigures(html, url)
    if (figures.length > 0) {
      figureCache.set(arxivId, { at: now, figures })
      return figures
    }
  }
  figureCache.set(arxivId, { at: now, figures: [] })
  return []
}

export async function fetchFiguresResponse(request: Request, headers: Record<string, string>): Promise<Response> {
  let body: Record<string, unknown> | null = null
  try {
    const text = await request.text()
    if (text.length <= 4_000) body = JSON.parse(text) as Record<string, unknown>
  } catch {
    body = null
  }
  if (!isRecord(body) || (body.arxivUrl !== undefined && !isNonEmptyString(body.arxivUrl)) ||
      (body.arxivId !== undefined && !isNonEmptyString(body.arxivId))) {
    return Response.json({ ok: false, error: 'invalid_input' }, { status: 400, headers })
  }

  const arxivId = extractArxivId(body.arxivUrl, body.arxivId)
  if (!arxivId) {
    return Response.json({ ok: false, error: 'invalid_input' }, { status: 400, headers })
  }

  const figures = await fetchArxivFigures(arxivId)
  return Response.json({ ok: true, arxivId, figures }, { headers })
}
