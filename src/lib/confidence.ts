import type { SourceSpan } from '../types/graph'

export function evidenceLabel(source: SourceSpan | null | undefined): string {
  if (!source) return 'no source (goal node)'
  switch (source.support) {
    case 'yes':
      return 'verbatim source'
    case 'partial':
      return 'partial support'
    case 'unchecked':
      return 'unverified'
    case 'no':
      return 'not supported'
    default:
      return 'example or manual data'
  }
}

export function confidenceLine(
  confidence: number,
  source: SourceSpan | null | undefined,
): string {
  return `Confidence ${Math.round(confidence * 100)}% (model self-rating, ${evidenceLabel(source)})`
}
