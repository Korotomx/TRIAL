import type { TargetCandidate, TargetsResponse } from '../lib/api.ts'

// A revision represents one edit, even if the new text matches an older edit.
export function createMaterial() {
  let revision = 0
  let text = ''
  let pending: AbortController | undefined
  let accepted: TargetsResponse | null = null

  function replace(body: string) {
    revision++
    text = body
    accepted = null
    pending?.abort()
    pending = undefined
    return revision
  }

  function begin(at: number) {
    if (at !== revision || !text.trim()) return
    pending?.abort()
    pending = new AbortController()
    accepted = null
    return pending.signal
  }

  function accept(signal: AbortSignal, result: TargetsResponse) {
    if (pending?.signal !== signal || signal.aborted) return false
    accepted = result
    return true
  }

  function confirm(at: number, result: TargetsResponse | null, choice: number | TargetCandidate) {
    if (at !== revision || !text.trim() || result !== accepted) return null
    const candidates = result?.candidates ?? []
    if (typeof choice === 'number') {
      const candidate = candidates[choice]
      return candidate ? { candidate, candidates, index: choice, text } : null
    }
    if (!choice.title.trim()) return null
    return { candidate: choice, candidates: [...candidates, choice], index: candidates.length, text }
  }

  return { replace, begin, accept, confirm, current: (at: number) => at === revision }
}
