import {
  EXTERNAL_KINDS, EXTERNAL_TRUSTS, MAX_URL_CHARS, MAX_REF_CHARS,
  isExternalSource, isNonEmptyString, includes, type ExternalSource as ExternalSourceInput,
} from './contract.ts'

const LINK_TIMEOUT_MS = 3_000

function isPrivateHost(rawHost: string): boolean {
  let host = rawHost.toLowerCase().replace(/^\[|\]$/g, '')
  // IPv4-mapped IPv6, e.g. [::ffff:169.254.169.254] (also normalizes to [::ffff:a9fe:a9fe]).
  const mapped = host.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)
  if (mapped) host = mapped[1]
  if (host.startsWith('::ffff:')) return true
  if (host === 'localhost' || host.endsWith('.localhost')) return true
  if (host.endsWith('.local') || host.endsWith('.internal')) return true
  if (host === '::' || host === '::1' || host === '0.0.0.0') return true
  if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host)) return true
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return true
  // Link-local (cloud metadata), CGNAT, benchmark, documentation, multicast/reserved.
  if (/^169\.254\./.test(host)) return true
  if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host)) return true
  if (/^198\.(18|19)\./.test(host)) return true
  if (/^192\.0\.0\./.test(host)) return true
  if (/^198\.51\.100\./.test(host)) return true
  if (/^203\.0\.113\./.test(host)) return true
  if (/^(22[4-9]|23\d|24\d|25[0-5])\./.test(host)) return true
  if (/^(fc|fd|fe80)/.test(host)) return true
  return false
}

function isPublicHttpUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_URL_CHARS) return false
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return false
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
  return !isPrivateHost(url.hostname)
}

export function validateExternalRef(raw: unknown): ExternalSourceInput | null {
  if (typeof raw !== 'object' || raw === null) return null
  const r = raw as Record<string, unknown>
  if (!isNonEmptyString(r.title) || !isPublicHttpUrl(r.url)) return null
  if (!includes(EXTERNAL_KINDS, r.kind) || !includes(EXTERNAL_TRUSTS, r.trust)) return null
  if (!isNonEmptyString(r.trustReason)) return null
  const ref = {
    title: r.title.slice(0, MAX_REF_CHARS),
    url: r.url,
    kind: r.kind,
    trust: r.trust,
    trustReason: r.trustReason.slice(0, MAX_REF_CHARS),
  }
  return isExternalSource(ref) ? ref : null
}

interface LinkCheckResult {
  reachable: boolean
  status?: number
  checkedAt: string
}

function discardBody(res: Response): void {
  try {
    void res.body?.cancel()
  } catch {
    // body already consumed or empty
  }
}

/** HEAD first; retry GET on 403/405/network error. Never throws. */
async function checkLink(url: string): Promise<LinkCheckResult> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), LINK_TIMEOUT_MS)
  const checkedAt = new Date().toISOString()
  // Never follow redirects: a public URL could redirect to link-local metadata.
  const init = { redirect: 'manual' as const, signal: controller.signal }
  try {
    let head: Response | null = null
    try {
      head = await fetch(url, { ...init, method: 'HEAD' })
      discardBody(head)
    } catch {
      head = null
    }
    if (head && head.status < 400) {
      return { reachable: true, status: head.status, checkedAt }
    }
    if (head && head.status !== 403 && head.status !== 405) {
      return { reachable: false, status: head.status, checkedAt }
    }
    try {
      const get = await fetch(url, { ...init, method: 'GET' })
      discardBody(get)
      return { reachable: get.status < 400, status: get.status, checkedAt }
    } catch {
      return head
        ? { reachable: false, status: head.status, checkedAt }
        : { reachable: false, checkedAt }
    }
  } finally {
    clearTimeout(timer)
  }
}

export async function attachLinkChecks(children: { externalSources: ExternalSourceInput[] }[]): Promise<void> {
  const tasks: Promise<void>[] = []
  for (const child of children) {
    for (const ref of child.externalSources) {
      tasks.push(checkLink(ref.url).then((result) => {
        ref.reachable = result.reachable
        if (result.status !== undefined) ref.status = result.status
        ref.checkedAt = result.checkedAt
      }))
    }
  }
  if (tasks.length > 0) await Promise.all(tasks)
}
