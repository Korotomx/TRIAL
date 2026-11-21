import type { SourceSpan } from '../types/graph'

export function evidenceLabel(source: SourceSpan | null | undefined): string {
  if (!source) return '无原文（目标节点）'
  switch (source.support) {
    case 'yes':
      return '原文支持'
    case 'partial':
      return '部分支持'
    case 'unchecked':
      return '未核验'
    case 'no':
      return '不支持'
    default:
      return '示例或手工数据'
  }
}

export function confidenceLine(
  confidence: number,
  source: SourceSpan | null | undefined,
): string {
  return `置信度 ${Math.round(confidence * 100)}%（模型自评，${evidenceLabel(source)}）`
}
