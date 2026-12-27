import os from 'node:os'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const EVIDENCE = path.resolve('evidence')
const PROFILE = path.join(os.tmpdir(), 'backward-plan-e2e-profile')
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
const URL = process.env.PLAN_URL ?? 'http://localhost:5173/'
const PORT = 9338
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const TARGETS = {
  ok: true,
  recommended: 0,
  candidates: [
    {
      title: 'Understand self-attention',
      gloss: 'How queries, keys and values produce a weighted context per token.',
      type: 'concept',
      kind: 'mechanism',
      decomposable: true,
      decomposeReason: 'It is a mechanism with parts that can be ordered.',
      reason: 'The material explains attention as a process.',
      confidence: 0.82,
      lens: 'concept',
    },
  ],
}

const QUOTE = 'The encoder is composed of a stack of N = 6 identical layers.'

function node(id, title, main) {
  return {
    id,
    title,
    type: 'concept',
    oneLine: `${title} 在推导里承担一步`,
    whyNeeded: `拿掉 ${title}，下一步推不出来`,
    source: { section: '3.1', quote: QUOTE, verified: true, support: 'yes' },
    confidence: 0.85,
    ...(main ? { main: true } : {}),
  }
}

function edge(from, to) {
  return { id: `e-${from}`, from, to, type: 'requires', warrant: '推导链', confidence: 0.85, required: true }
}

function verificationFor(checked) {
  return {
    checked, substringDropped: 0, semanticDropped: 0, partial: 0,
    unchecked: 0, external: 0, externalRefs: 0, externalDropped: 0,
    droppedExternalNodes: 0, droppedRefs: 0, budgetSkipped: 0,
  }
}

const DEEP_PLAN = {
  ok: true,
  parentId: 'goal',
  status: 'structured',
  children: [
    node('goal-c1', 'Layer stack', true),
    node('goal-c2', 'Two sub-layers', true),
    node('goal-c3', 'Self-attention + FFN', true),
    node('goal-c4', 'Positional encoding'),
  ],
  edges: [
    edge('goal-c1', 'goal'),
    edge('goal-c2', 'goal-c1'),
    edge('goal-c3', 'goal-c2'),
    edge('goal-c4', 'goal'),
  ],
  externalDropped: 0,
  verification: verificationFor(4),
}

const SHALLOW_PLAN = {
  ok: true,
  parentId: 'goal',
  status: 'structured',
  children: [node('goal-c1', 'Layer stack', true), node('goal-c2', 'Two sub-layers', true)],
  edges: [edge('goal-c1', 'goal'), edge('goal-c2', 'goal-c1')],
  externalDropped: 0,
  verification: verificationFor(2),
}

const TOPUP = {
  ok: true,
  parentId: 'goal-c2',
  status: 'structured',
  children: [node('goal-c2-c1', 'Sub-layer order', true)],
  edges: [edge('goal-c2-c1', 'goal-c2')],
  externalDropped: 0,
  verification: verificationFor(1),
}

fs.mkdirSync(EVIDENCE, { recursive: true })
fs.rmSync(PROFILE, { recursive: true, force: true })

const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`,
  '--no-first-run', '--no-default-browser-check', '--disable-extensions',
  '--disable-background-networking', '--disable-sync',
  '--force-device-scale-factor=1', '--window-size=1440,900', 'about:blank',
], { stdio: 'ignore' })

async function waitForDevtools() {
  for (let i = 0; i < 100; i += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
      const page = list.find((p) => p.type === 'page')
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl
    } catch {}
    await sleep(100)
  }
  throw new Error('devtools not ready')
}

const ws = new WebSocket(await waitForDevtools())
await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })

let seq = 0
const pending = new Map()
const expandRequests = []

function send(method, params = {}) {
  const id = ++seq
  ws.send(JSON.stringify({ id, method, params }))
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }))
}

let expandFor = (body) => DEEP_PLAN
ws.onmessage = (event) => {
  const msg = JSON.parse(event.data)
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id)
    pending.delete(msg.id)
    if (msg.error) reject(new Error(msg.error.message))
    else resolve(msg.result)
    return
  }
  if (msg.method !== 'Fetch.requestPaused') return
  const { requestId, request } = msg.params
  const url = request.url
  if (url.includes('/targets')) {
    void send('Fetch.fulfillRequest', {
      requestId, responseCode: 200,
      responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
      body: Buffer.from(JSON.stringify(TARGETS)).toString('base64'),
    })
    return
  }
  if (url.includes('/expand')) {
    const body = request.postData ? JSON.parse(request.postData) : {}
    expandRequests.push({ mode: body.mode ?? 'children', nodeId: body.node?.id })
    void send('Fetch.fulfillRequest', {
      requestId, responseCode: 200,
      responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
      body: Buffer.from(JSON.stringify(expandFor(body))).toString('base64'),
    })
    return
  }
  void send('Fetch.continueRequest', { requestId })
}

async function evaluate(expression) {
  const result = await send('Runtime.evaluate', {
    expression, returnByValue: true, awaitPromise: true, userGesture: true,
  })
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text ?? 'eval failed')
  return result.result.value
}

async function waitFor(expr, label, timeout = 20000) {
  const start = Date.now()
  while (Date.now() - start < timeout) {
    if (await evaluate(expr)) return
    await sleep(120)
  }
  throw new Error(`timeout: ${label}`)
}

async function shot(name) {
  const { data } = await send('Page.captureScreenshot', { format: 'png', fromSurface: true })
  fs.writeFileSync(path.join(EVIDENCE, name), Buffer.from(data, 'base64'))
}

async function runOnce() {
  expandRequests.length = 0
  await send('Page.navigate', { url: URL })
  await waitFor("!!document.querySelector('.hero-title')", 'hero', 20000)
  await evaluate(`(() => {
    const ta = document.querySelector('textarea[aria-label="Material text"]')
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
    setter.call(ta, 'Attention is a mechanism. '.repeat(80))
    ta.dispatchEvent(new Event('input', { bubbles: true }))
  })()`)
  await sleep(300)
  await evaluate(`[...document.querySelectorAll('button')].find((b) => b.textContent.includes('Extract targets')).click()`)
  await waitFor(`document.querySelectorAll('.panel[role="button"]').length > 0`, 'candidates')
  await evaluate(`document.querySelector('.panel[role="button"]').click()`)
  await sleep(200)
  await evaluate(`[...document.querySelectorAll('button')].find((b) => b.textContent.includes('Build the graph')).click()`)
  await waitFor("document.querySelectorAll('.react-flow__node').length >= 4", 'graph nodes', 25000)
  await sleep(2500)
  return evaluate(`(() => ({
    nodes: document.querySelectorAll('.react-flow__node').length,
    mainMarkers: document.querySelectorAll('[title="Main line"]').length,
  }))()`)
}

try {
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Fetch.enable', {
    patterns: [{ urlPattern: '*functions/v1/app/*', requestStage: 'Request' }],
  })
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1440, height: 900, deviceScaleFactor: 1, mobile: false,
    screenWidth: 1440, screenHeight: 900,
  })

  expandFor = () => DEEP_PLAN
  const deep = await runOnce()
  const deepModes = expandRequests.map((r) => r.mode)
  if (deep.nodes !== 5) throw new Error(`deep plan expected 5 nodes, got ${deep.nodes}`)
  if (deepModes[0] !== 'plan') throw new Error(`first expand must be plan, got ${deepModes[0]}`)
  if (deepModes.length !== 1) throw new Error(`deep plan should need no top-up, got ${deepModes.length} calls`)
  if (deep.mainMarkers < 3) throw new Error(`expected >=3 main markers, got ${deep.mainMarkers}`)
  await shot('plan-deep-1440.png')

  await send('Page.navigate', { url: 'about:blank' })
  await send('Emulation.clearDeviceMetricsOverride')
  expandFor = (body) => (body.mode === 'plan' ? SHALLOW_PLAN : TOPUP)
  const shallow = await runOnce()
  const shallowModes = expandRequests.map((r) => r.mode)
  if (shallowModes[0] !== 'plan') throw new Error('shallow plan must start with plan')
  if (shallowModes.length < 2) throw new Error(`expected a top-up call, got ${shallowModes.length}`)
  if (shallow.nodes < 4) throw new Error(`expected top-up to reach depth 3, got ${shallow.nodes} nodes`)
  await shot('plan-topup-1440.png')

  console.log(JSON.stringify({
    deepPlan: { ...deep, modes: deepModes },
    shallowPlan: { ...shallow, modes: shallowModes },
  }, null, 2))
} finally {
  ws.close()
  chrome.kill()
}
