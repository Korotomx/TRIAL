// Node 26, repository root. BASE_URL points at the functions handler, never at the model.
import process from 'node:process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { isDeepStrictEqual } from 'node:util'
import { isTargetsResponse, isExpandResponse } from '../src/lib/api.ts'
import { buildRequest } from '../src/graph/state/expand.ts'
import { nextTopUp } from '../src/graph/state/depth.ts'
import { merge } from '../src/graph/state/merge.ts'
import { GraphValidationError, validateGraph } from '../functions/app/validateGraph.ts'
import { isVerbatimQuote } from '../functions/app/verify.ts'
import { selectFrontier } from '../src/graph/frontier.ts'
import { buildLearningPlanMarkdown } from '../src/lib/exportMarkdown.ts'

const base = (process.env.BASE_URL ?? 'http://127.0.0.1:8787').replace(/\/+$/, '')
const direct = typeof Deno !== 'undefined' && Deno.args.includes('--direct')
const fixture = direct || process.env.TRIAL_FIXTURE === 'http'
const handler = direct && (await import('../functions/app/handler.ts')).handler
const dir = '.scratch/trial-live-acceptance'
const name = direct ? 'stub-direct' : fixture ? 'stub-http' : 'acceptance-http'
const report = { name, started: new Date().toISOString(), passed: false, steps: [] }
let graph
let step

async function exchange(url, init) {
  if (direct) return handler(new Request(url, init))
  return fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(180_000) })
}

// Only static labels, status, numeric counters and measured timings enter the report.
function check(label, condition) {
  step.assertions.push({ label, passed: !!condition })
  if (!condition) throw Error(label)
}

async function run(label, action) {
  step = { label, status: null, assertions: [], passed: false }
  report.steps.push(step)
  const start = performance.now()
  try {
    await action()
    step.passed = true
  } finally {
    step.ms = Math.round(performance.now() - start)
  }
}

async function request(path, input, status = 200) {
  const method = input === undefined ? 'GET' : 'POST'
  step.request = method + ' /' + path
  const started = performance.now()
  const res = await exchange(base + '/' + path, {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  })
  step.status = res.status
  step.responseMs = Math.round(performance.now() - started)
  check('status ' + status, res.status === status)
  check('JSON no-store', res.headers.get('content-type')?.startsWith('application/json') &&
    res.headers.get('cache-control') === 'no-store')
  return res.json()
}

function citations(batch, paper) {
  const v = batch.verification
  let partial = 0, unchecked = 0, originals = 0
  for (const n of batch.children) {
    if (n.external) {
      check('external unchecked', n.source === null && n.verified === false && n.support === 'unchecked')
      const urls = (n.externalSources ?? []).map(r => r.url)
      check('unique references', new Set(urls).size === urls.length)
      continue
    }
    const { quote, verified, support, supportReason } = n.source
    check('anchored quote', isVerbatimQuote(quote, paper))
    if (n.frame) {
      check('frame not judged', verified === undefined && support === undefined)
      continue
    }
    originals++
    partial += Number(support === 'partial')
    unchecked += Number(support === 'unchecked')
    check('judge verdict', ['yes', 'partial', 'unchecked'].includes(support) &&
      verified === (support !== 'unchecked') &&
      (verified ? typeof supportReason === 'string' && supportReason.length <= 300 : supportReason === undefined))
  }
  const skipped = v.checked - v.substringDropped - v.semanticDropped - originals
  check('pre-budget verdict counts', partial <= v.partial && unchecked <= v.unchecked &&
    v.partial - partial + v.unchecked - unchecked <= skipped && skipped <= v.budgetSkipped)
  const fields = ['checked','substringDropped','semanticDropped','partial','unchecked','external',
    'externalRefs','externalDropped','droppedExternalNodes','droppedRefs','budgetSkipped']
  step.counts = Object.fromEntries(fields.map(k => [k, v[k]]))
}

async function expand(label, input, expected, probe = false) {
  await run(label, async () => {
    const batch = await request('expand', input)
    check('expand envelope, batch DAG, endpoints and budgets', isExpandResponse(batch, input))
    citations(batch, input.paperText)
    if (fixture || input.mode === 'plan') check('nonempty expansion', batch.children.length > 0)
    else if (!batch.children.length) check('explicit stop reason', !!batch.stopReason)
    const result = merge(graph, batch, input)
    const candidate = result.graph
    check('merged DAG, one goal, no orphan', validateGraph(candidate).length === candidate.nodes.length)
    check('merged external budget', candidate.nodes.filter(n => n.external).length <= 12 &&
      candidate.nodes.every(n => (n.externalDepth ?? 0) <= 2))
    const relations = candidate.edges.map(e => JSON.stringify([e.from, e.to, e.type]))
    check('unique relations', new Set(relations).size === relations.length)
    step.graph = { nodes: candidate.nodes.length, edges: candidate.edges.length, reused: result.reused.length }
    if (fixture) {
      const { counts, verify } = expected
      for (const [key, value] of Object.entries(counts))
        check(key + ' = ' + value, step.counts[key] === value)
      verify?.(batch, result)
    }
    if (!probe) graph = candidate
  })
}

async function reject(label, path, input, status = 400, error = 'invalid_input') {
  await run(label, async () => {
    const before = structuredClone(graph)
    const body = await request(path, input, status)
    check('error ' + error, isDeepStrictEqual(body, { ok: false, error }))
    check('workspace unchanged', isDeepStrictEqual(graph, before))
  })
}

async function main() {
  const paper = await readFile('PAPER_TEXT.md', 'utf8')
  await run('health', async () => {
    const health = await request('health')
    check('handler identity', health.ok === true && health.service === 'prereq' &&
      health.mode === 'sites-function' && health.llmConfigured === true && health.llmEnabled === true)
  })
  await run('targets', async () => {
    const data = await request('targets', { paperText: paper })
    check('targets envelope and recommendation', isTargetsResponse(data) && data.candidates.length > 0)
    const t = data.candidates[data.recommended]
    graph = { target: t.title, lens: t.lens, edges: [], nodes: [{
      id: 'goal', title: t.title, type: 'goal', oneLine: t.gloss, whyNeeded: t.reason,
      status: 'structured', mastery: 'unknown', childrenLoaded: false,
    }] }
  })
  const input = (id, options) => buildRequest(graph, id, paper, true, options)
  await expand('plan', input('goal', { mode: 'plan' }), {
    counts: { checked: 4, substringDropped: 1, semanticDropped: 1, partial: 1, budgetSkipped: 0 },
    verify(batch) {
      const moved = batch.children.find(n => n.title === 'Encoder stack')
      check('partial discounted', moved?.source.support === 'partial' && moved.confidence === 0.56)
      check('pruned and reattached', batch.children.length === 2 && moved.main === false &&
        batch.edges.some(e => e.from === moved.id && e.to === 'goal' && !e.required && e.type === 'thematic'))
    },
  })
  const tried = new Set()
  let first
  for (;;) {
    const decision = nextTopUp(graph, 20 - graph.nodes.length, tried)
    if (decision.reason) {
      report.stop = { reason: decision.reason, depth: decision.depth, rounds: 1 + tried.size }
      break
    }
    const id = decision.node.id
    first ??= id
    tried.add(id)
    await expand('top-up ' + tried.size, input(id, { remaining: 20 - graph.nodes.length }), {
      counts: tried.size === 1
        ? { checked: 2, unchecked: 1, external: 1, droppedExternalNodes: 3, droppedRefs: 4, budgetSkipped: 3 }
        : { checked: 1, external: 0, budgetSkipped: 0 },
    })
  }

  const leaf = graph.nodes.find(n => !n.childrenLoaded && !n.external && !n.frame && n.type !== 'goal' &&
    (!fixture || n.title === 'Dimensions'))
  await run('plan completion', async () => {
    check('plan stop', graph.nodes.length <= 20 && tried.size <= 2 &&
      (!fixture || (report.stop.reason === 'depth' && report.stop.depth === 3 && tried.size === 2)))
    check('manual expansion available', leaf)
  })
  await expand('children', input(leaf.id), {
    counts: { checked: 0, external: 0 },
    verify: b => check('explanation frame', b.status === 'atomic_fact' && b.children.length === 2 &&
      b.children.every(n => n.frame) && b.edges.every(e => e.frame && !e.required)),
  })
  const parent = first ?? leaf.id
  const follow = input(parent, { focus: 'Which input dimensions matter for attention?' })
  if (fixture) {
    for (const [label, hints, count] of [
      ['hard cap', {}, 3], ['remaining one', { externalUsed: 11 }, 1],
      ['total exhausted', { externalUsed: 12 }, 0], ['depth exhausted', { externalDepth: 2 }, 0],
      ['disabled', { allowExternal: false }, 0],
    ]) {
      await expand(label, { ...input(parent), maxChildren: 5, ...hints }, {
        counts: { checked: 2, external: count, droppedRefs: 4, droppedExternalNodes: 4 - count,
          budgetSkipped: 4 - count, externalDropped: 8 - count },
        verify: b => check('total including external', b.children.length === 2 + count),
      }, true)
    }
  }
  await reject('missing paper', 'targets', {})
  await reject('oversize paper', 'targets', { paperText: 'a'.repeat(400001) })
  await reject('missing node', 'expand', { ...follow, node: undefined })
  await reject('oversize paper expand', 'expand', { ...follow, paperText: 'a'.repeat(400001) })
  await reject('oversize focus', 'expand', { ...follow, focus: 'a'.repeat(201) })
  await reject('invalid limit', 'expand', { ...follow, maxChildren: 6 })
  await reject('wrong method', 'expand', undefined, 405, 'method_not_allowed')
  await reject('missing route', 'missing', undefined, 404, 'not_found')
  if (fixture) for (const focus of ['invalid-node', 'invalid-endpoint'])
    await reject(focus, 'expand', { ...follow, focus }, 400, 'invalid_json')
  if (fixture) await run('reject self-loop after reuse', async () => {
    const before = structuredClone(graph)
    const retry = input(graph.nodes.find(n => n.title === 'Queries and keys').id, { focus: follow.focus })
    const batch = await request('expand', retry)
    check('valid local batch', isExpandResponse(batch, retry))
    citations(batch, paper)
    let rejected = false
    try {
      merge(graph, batch, retry)
    } catch (error) {
      rejected = error instanceof GraphValidationError && error.message === 'self_loop'
    }
    check('self-loop rejected by merge', rejected)
    check('failed merge preserved workspace', isDeepStrictEqual(graph, before))
  })
  await expand('focus after rejection', follow, {
    counts: { checked: 2, external: 1, droppedRefs: 1, droppedExternalNodes: 0 },
    verify: (_, result) => check('reuse original and external', result.reused.length === 2 &&
      result.added.length === 1 && result.added[0].title === 'Sublayers'),
  })
  await run('export', async () => {
    const markdown = buildLearningPlanMarkdown(graph, {})
    const ids = selectFrontier(graph, { mastery: {} }).orderedIds
    let at = markdown.indexOf('## Critical path')
    check('export header', at >= 0 && markdown.includes(graph.target) && ids.length > 0)
    for (const [i, id] of ids.entries()) {
      const n = graph.nodes.find(node => node.id === id)
      at = markdown.indexOf('\n' + (i + 1) + '. **' + n.title + '**', at + 1)
      check('critical path order', at >= 0)
    }
  })
}

try {
  await main()
  report.passed = true
} catch {
  process.exitCode = 1
  if (step) step.passed = false
  report.failure = step?.assertions.find(a => !a.passed)?.label ?? 'transport, parsing or graph operation'
} finally {
  await mkdir(dir, { recursive: true })
  const summary = [
    name + (report.passed ? ' PASS' : ' FAIL') + ' ' + report.started,
    ...(direct ? ['Request/Response in Deno only. HTTP sockets NOT verified.'] : []),
    ...report.steps.map(s => [s.passed ? 'PASS' : 'FAIL', s.label, s.status ?? '-', s.ms + 'ms',
      s.assertions.length + ' checks'].join(' | ')),
    JSON.stringify(report.stop), report.failure,
  ].filter(Boolean).join('\n') + '\n'
  await writeFile(dir + '/' + name + '.json', JSON.stringify(report, null, 2) + '\n')
  await writeFile(dir + '/' + name + '.txt', summary)
  process.stdout.write(summary)
}
