#!/usr/bin/env node
// Live smoke for a deployed Backward site. No browser, no build step.
//
//   node dev/live-smoke.mjs https://<site>.qoder.zone
//   node dev/live-smoke.mjs https://<site>.qoder.zone --expect-version backward
//   node dev/live-smoke.mjs https://<site>.qoder.zone --only health,states
//
// Exit 0 only when every selected check passes.

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const sample = JSON.parse(readFileSync(join(root, 'dev/expand-layer.json'), 'utf8'))

const CHECKS = ['health', 'targets', 'expand', 'states']

function usage() {
  console.error(`Usage: node dev/live-smoke.mjs <baseUrl> [options]

Options:
  --expect-version <text>   Fail the states check unless the page contains this text
                            (use "backward" after publishing the new UI)
  --timeout <ms>            Per-request timeout (default 90000)
  --strict-targets          Fail targets when the model recommends no decomposable target
  --only <a,b>              Run only the named checks (${CHECKS.join(',')})
  -h, --help                Show this help`)
}

function parseArgs(argv) {
  const opts = { baseUrl: '', expectVersion: '', timeoutMs: 90_000, only: null, strictTargets: false }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--expect-version') {
      opts.expectVersion = argv[++i] ?? ''
    } else if (arg === '--timeout') {
      opts.timeoutMs = Number(argv[++i]) || 90_000
    } else if (arg === '--strict-targets') {
      opts.strictTargets = true
    } else if (arg === '--only') {
      const names = (argv[++i] ?? '').split(',').map((s) => s.trim()).filter(Boolean)
      const unknown = names.filter((name) => !CHECKS.includes(name))
      if (unknown.length > 0) throw new Error(`unknown check: ${unknown.join(', ')}`)
      opts.only = new Set(names)
    } else if (arg === '--help' || arg === '-h') {
      opts.help = true
    } else if (!arg.startsWith('-') && !opts.baseUrl) {
      opts.baseUrl = arg
    } else {
      throw new Error(`unknown argument: ${arg}`)
    }
  }
  if (opts.help) return opts
  if (!opts.baseUrl) throw new Error('missing base URL')
  opts.baseUrl = opts.baseUrl.replace(/\/+$/, '')
  try {
    opts.origin = new URL(opts.baseUrl).origin
  } catch {
    throw new Error(`invalid base URL: ${opts.baseUrl}`)
  }
  return opts
}

function postJson(payload, origin) {
  // The Qoder Sites gateway rejects POSTs without a matching Origin header.
  return {
    method: 'POST',
    headers: { 'content-type': 'application/json', Origin: origin },
    body: JSON.stringify(payload),
  }
}

async function request(url, init, timeoutMs) {
  const started = Date.now()
  try {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) })
    const text = await response.text()
    return { response, text, ms: Date.now() - started }
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err), ms: Date.now() - started }
  }
}

function trimBody(text) {
  return text.replace(/\s+/g, ' ').trim().slice(0, 300)
}

function passed(name, result, detail) {
  return { name, ok: true, status: result.response.status, ms: result.ms, detail }
}

function failed(name, result, detail) {
  return {
    name,
    ok: false,
    status: result.response?.status ?? null,
    ms: result.ms,
    detail,
    body: typeof result.text === 'string' ? trimBody(result.text) : '',
  }
}

function parseJson(text) {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

async function checkHealth(baseUrl, timeoutMs) {
  const result = await request(`${baseUrl}/functions/v1/app/health`, { method: 'GET' }, timeoutMs)
  if (result.error) return failed('health', result, `request failed: ${result.error}`)
  const data = parseJson(result.text)
  if (result.response.status !== 200 || data?.ok !== true) {
    return failed('health', result, `expected HTTP 200 and ok=true, got HTTP ${result.response.status}, ok=${data?.ok}`)
  }
  return passed('health', result, `ok=true service=${data.service ?? '?'} mode=${data.mode ?? '?'}`)
}

async function checkTargets(baseUrl, origin, timeoutMs, strictTargets) {
  const result = await request(
    `${baseUrl}/functions/v1/app/targets`,
    postJson({ paperText: sample.paperText }, origin),
    timeoutMs,
  )
  if (result.error) return failed('targets', result, `request failed: ${result.error}`)
  const data = parseJson(result.text)
  const candidates = Array.isArray(data?.candidates) ? data.candidates.length : 0
  const recommended = data?.recommended
  if (result.response.status !== 200 || data?.ok !== true) {
    return failed('targets', result, `expected HTTP 200 and ok=true, got HTTP ${result.response.status}, ok=${data?.ok}, error=${data?.error ?? '-'}`)
  }
  if (candidates < 1 || candidates > 3) {
    return failed('targets', result, `expected 1-3 candidates, got ${candidates}`)
  }
  if (!Number.isInteger(recommended) || recommended < 0 || recommended >= candidates) {
    return failed('targets', result, `expected recommended index in [0, ${candidates}), got ${recommended}`)
  }
  const selected = data.candidates[recommended]
  if (!selected?.decomposable) {
    if (selected?.decomposable !== false || data.candidates.some(c => c.decomposable || c.confidence > selected.confidence)) {
      return failed('targets', result, 'expected a decomposable target or the most confident atomic target')
    }
    if (typeof data.note !== 'string' || !data.note.trim()) {
      return failed('targets', result, 'missing explanation fallback note')
    }
    if (strictTargets) {
      return failed('targets', result, `no decomposable target recommended (note: ${data.note ?? '-'})`)
    }
    return passed('targets', result, `candidates=${candidates} recommended=${recommended} (explanation fallback)`)
  }
  return passed('targets', result, `candidates=${candidates} recommended=${recommended}`)
}

async function checkExpand(baseUrl, origin, timeoutMs) {
  const result = await request(
    `${baseUrl}/functions/v1/app/expand`,
    postJson(sample, origin),
    timeoutMs,
  )
  if (result.error) return failed('expand', result, `request failed: ${result.error}`)
  const data = parseJson(result.text)
  if (result.response.status !== 200 || data?.ok !== true) {
    return failed('expand', result, `expected HTTP 200 and ok=true, got HTTP ${result.response.status}, ok=${data?.ok}, error=${data?.error ?? '-'}`)
  }
  const children = Array.isArray(data.children) ? data.children.length : 0
  const checked = data.verification?.checked
  if (children === 0) return failed('expand', result, 'expected at least one child, got 0')
  if (!Number.isInteger(checked) || checked <= 0) {
    return failed('expand', result, `expected verification.checked > 0, got ${checked}`)
  }
  return passed('expand', result, `children=${children} checked=${checked} external=${data.verification?.external ?? 0}`)
}

async function checkStates(baseUrl, timeoutMs, expectVersion) {
  // ?states=1 is a client-side flag; the server just serves index.html.
  const result = await request(`${baseUrl}/?states=1`, { method: 'GET' }, timeoutMs)
  if (result.error) return failed('states', result, `request failed: ${result.error}`)
  const contentType = result.response.headers.get('content-type') ?? ''
  if (result.response.status !== 200 || !contentType.includes('text/html')) {
    return failed('states', result, `expected HTTP 200 text/html, got HTTP ${result.response.status} ${contentType}`)
  }
  if (!result.text.includes('id="root"') && !result.text.includes("id='root'")) {
    return failed('states', result, 'page does not look like the Vite app (no #root mount)')
  }
  if (expectVersion) {
    const body = result.text.toLowerCase()
    if (!body.includes(expectVersion.toLowerCase())) {
      return failed('states', result, `expected page to contain "${expectVersion}", not found`)
    }
    return passed('states', result, `html ${result.text.length} bytes, version="${expectVersion}" found`)
  }
  return passed('states', result, `html ${result.text.length} bytes`)
}

function printResult(result) {
  const status = result.status === null ? '---' : String(result.status)
  const mark = result.ok ? 'PASS' : 'FAIL'
  console.log(`  ${mark} ${result.name.padEnd(8)} ${status.padEnd(4)} ${String(result.ms).padStart(6)}ms  ${result.detail}`)
  if (!result.ok && result.body) console.log(`       body: ${result.body}`)
}

async function main() {
  let opts
  try {
    opts = parseArgs(process.argv.slice(2))
  } catch (err) {
    console.error(`live-smoke: ${err instanceof Error ? err.message : String(err)}`)
    usage()
    process.exitCode = 2
    return
  }
  if (opts.help) {
    usage()
    return
  }

  const selected = opts.only ? CHECKS.filter((name) => opts.only.has(name)) : CHECKS
  console.log(`live smoke -> ${opts.baseUrl}`)
  if (opts.expectVersion) console.log(`expect version: ${opts.expectVersion}`)

  const runners = {
    health: () => checkHealth(opts.baseUrl, opts.timeoutMs),
    targets: () => checkTargets(opts.baseUrl, opts.origin, opts.timeoutMs, opts.strictTargets),
    expand: () => checkExpand(opts.baseUrl, opts.origin, opts.timeoutMs),
    states: () => checkStates(opts.baseUrl, opts.timeoutMs, opts.expectVersion),
  }

  const results = []
  for (const name of selected) {
    const result = await runners[name]()
    printResult(result)
    results.push(result)
  }

  const failures = results.filter((result) => !result.ok).length
  console.log(`\n${results.length - failures}/${results.length} checks passed`)
  if (failures > 0) process.exitCode = 1
}

await main()
