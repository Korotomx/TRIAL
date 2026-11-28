import os from 'node:os'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve('.')
const EVIDENCE = path.join(ROOT, 'evidence')
const PROFILE = path.join(os.tmpdir(), 'backward-swarm-check-profile')
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
const URL = process.env.SWARM_URL ?? 'http://localhost:5173/'
const PORT = 9337
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const TARGETS_FIXTURE = {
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
      reason: 'The material explains attention as a process, not a fact.',
      confidence: 0.82,
      lens: 'concept',
    },
    {
      title: 'Reproduce the encoder layer',
      gloss: 'Build one Transformer encoder layer from its parts.',
      type: 'method',
      kind: 'mechanism',
      decomposable: true,
      decomposeReason: 'The layer is a composition of sub-blocks.',
      reason: 'Steps are described in order.',
      confidence: 0.74,
      lens: 'method',
    },
    {
      title: 'Compare recurrence and attention',
      gloss: 'Why attention replaced recurrence in sequence models.',
      type: 'conclusion',
      kind: 'comparison',
      decomposable: true,
      decomposeReason: 'The comparison rests on several claims.',
      reason: 'The paper argues this explicitly.',
      confidence: 0.66,
      lens: 'argument',
    },
  ],
}

fs.mkdirSync(EVIDENCE, { recursive: true })
fs.rmSync(PROFILE, { recursive: true, force: true })

const chrome = spawn(
  CHROME,
  [
    '--headless=new',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${PROFILE}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-background-networking',
    '--disable-sync',
    '--force-device-scale-factor=1',
    '--window-size=1440,900',
    'about:blank',
  ],
  { stdio: 'ignore' },
)

async function waitForDevtools() {
  for (let i = 0; i < 100; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`)
      const list = await res.json()
      const page = list.find((p) => p.type === 'page')
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl
    } catch {}
    await sleep(100)
  }
  throw new Error('Chrome DevTools endpoint did not start')
}

const wsUrl = await waitForDevtools()
const ws = new WebSocket(wsUrl)
await new Promise((resolve, reject) => {
  ws.onopen = resolve
  ws.onerror = reject
})

let seq = 0
const pending = new Map()
let mockedTargets = 0

function send(method, params = {}) {
  const id = ++seq
  ws.send(JSON.stringify({ id, method, params }))
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }))
}

ws.onmessage = (event) => {
  const msg = JSON.parse(event.data)
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id)
    pending.delete(msg.id)
    if (msg.error) reject(new Error(`${msg.error.message}: ${JSON.stringify(msg.error.data ?? '')}`))
    else resolve(msg.result)
    return
  }
  if (msg.method === 'Fetch.requestPaused') {
    const { requestId, request } = msg.params
    if (request.url.includes('/functions/v1/app/targets')) {
      mockedTargets += 1
      void send('Fetch.fulfillRequest', {
        requestId,
        responseCode: 200,
        responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
        body: Buffer.from(JSON.stringify(TARGETS_FIXTURE)).toString('base64'),
      })
    } else {
      void send('Fetch.continueRequest', { requestId })
    }
  }
}

async function evaluate(expression) {
  const result = await send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
    userGesture: true,
  })
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.text ?? 'Runtime.evaluate failed')
  }
  return result.result.value
}

async function waitFor(expression, label, timeoutMs = 8000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (await evaluate(expression)) return true
    await sleep(100)
  }
  throw new Error(`Timed out waiting for ${label}`)
}

async function waitReady() {
  await waitFor(
    "document.readyState === 'complete' && !!document.querySelector('.hero-title')",
    'page ready',
    15000,
  )
  await evaluate('document.fonts.ready.then(() => true)')
  await sleep(300)
}

async function move(x, y) {
  await send('Input.dispatchMouseEvent', {
    type: 'mouseMoved',
    x,
    y,
    button: 'none',
    buttons: 0,
    pointerType: 'mouse',
  })
}

async function shot(name) {
  const { data } = await send('Page.captureScreenshot', {
    format: 'png',
    fromSurface: true,
    captureBeyondViewport: false,
  })
  fs.writeFileSync(path.join(EVIDENCE, name), Buffer.from(data, 'base64'))
  return name
}

async function scrollTo(selector) {
  await evaluate(`document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({ block: 'center' })`)
  await sleep(700)
}

const results = {}

try {
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Fetch.enable', {
    patterns: [{ urlPattern: '*functions/v1/app/targets*', requestStage: 'Request' }],
  })
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
    screenWidth: 1440,
    screenHeight: 900,
  })

  // ---------- 1. hero ----------
  await send('Page.navigate', { url: URL })
  await waitReady()
  await sleep(1600)
  results.hero = await evaluate(`(() => {
    const hero = document.querySelector('.landing-hero').getBoundingClientRect()
    const el = document.querySelector('.swarm-layer')
    return {
      frame: !!document.querySelector('.landing-hero-frame'),
      heroLeft: hero.left,
      heroRight: hero.right,
      viewport: innerWidth,
      swarm: !!el,
    }
  })()`)
  await move(700, 470)
  await sleep(1600)
  results.heroEnterTitle = await evaluate(`(() => {
    const title = document.querySelector('.hero-title').getBoundingClientRect()
    const cursors = [...document.querySelectorAll('.swarm-cursor')]
    const inside = cursors.filter((el) => {
      const r = el.getBoundingClientRect()
      return r.left > title.left && r.right < title.right && r.top > title.top && r.bottom < title.bottom
    }).length
    const labels = [...document.querySelectorAll('.swarm-label')].map((el) => getComputedStyle(el).opacity)
    const ops = cursors.map((el) => Number(getComputedStyle(el).opacity))
    return { inside, minLabelOpacity: Math.min(...labels.map(Number)), minCursorOpacity: Math.min(...ops) }
  })()`)
  results.shots = [await shot('swarm-hero-1440.png')]

  // ---------- 2. mini graph ----------
  await scrollTo('#what-you-get')
  await sleep(900)
  const goalPoint = await evaluate(`(() => {
    const r = document.querySelector('.mini-node--goal').getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  })()`)
  await move(goalPoint.x, goalPoint.y)
  await sleep(400)
  results.miniHover = await evaluate(`(() => {
    const tips = [...document.querySelectorAll('.mini-node--goal .explainer-tip')]
    const open = tips.find((el) => el.classList.contains('is-open'))
    return { open: !!open, text: open ? open.textContent.trim() : null }
  })()`)
  await evaluate(`document.querySelector('.mini-node--goal').click()`)
  await sleep(300)
  results.miniPinned = await evaluate(`(() => {
    const node = document.querySelector('.mini-node--goal')
    return {
      expanded: node.getAttribute('aria-expanded'),
      explain: document.querySelector('.mini-explain').textContent.trim(),
    }
  })()`)
  await evaluate(`[...document.querySelectorAll('.mini-node')].find((el) => el.textContent.includes('softmax')).click()`)
  await sleep(250)
  results.miniSoftmax = await evaluate(`document.querySelector('.mini-explain').textContent.trim()`)
  await evaluate(`document.querySelector('.explainer-chip.badge').click()`)
  await sleep(500)
  results.preview = await evaluate(`document.querySelector('.mini-explain').textContent.trim()`)
  results.shots.push(await shot('swarm-mini-pinned-1440.png'))

  // ---------- 3. extract build (fresh page: section reveal may race) ----------
  await send('Page.navigate', { url: URL })
  await waitReady()
  await sleep(250)
  await evaluate(`(() => {
    const ta = document.querySelector('textarea[aria-label="Material text"]')
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
    setter.call(ta, 'Attention is a mechanism. '.repeat(60))
    ta.dispatchEvent(new Event('input', { bubbles: true }))
    return ta.value.length
  })()`)
  await sleep(250)
  await evaluate(`(() => {
    const btn = [...document.querySelectorAll('button')].find((b) => b.textContent.includes('Extract targets'))
    btn.click()
  })()`)
  await sleep(450)
  const buildEnabled = await evaluate('!!window.__swarm && window.__swarm.enabled !== false')
  results.buildEnabled = buildEnabled
  results.extractBuild = await evaluate(`(() => {
    const layer = document.querySelector('.swarm-layer')
    return {
      scaffold: !!document.querySelector('.build-scaffold'),
      buildAttr: layer?.getAttribute('data-build') ?? null,
      stage: layer?.getAttribute('data-stage') ?? null,
      stageOpacity: layer ? getComputedStyle(layer.querySelector('.swarm-stage')).opacity : null,
      stats: { ...window.__swarm },
    }
  })()`)
  if (buildEnabled) {
    results.shots.push(await shot('swarm-extract-build-1440.png'))
    await sleep(750)
    results.shots.push(await shot('swarm-extract-build-mid-1440.png'))
    await waitFor("!document.querySelector('.build-scaffold')", 'results reveal', 12000)
  } else {
    await waitFor("document.querySelectorAll('[role=\"button\"].panel').length > 0", 'results reveal', 12000)
  }
  await sleep(400)
  results.extractDone = await evaluate(`(() => ({
    stage: document.querySelector('.swarm-layer')?.getAttribute('data-stage') ?? null,
    scaffolds: document.querySelectorAll('.build-scaffold').length,
    cards: document.querySelectorAll('[role="button"].panel').length,
    stats: { ...window.__swarm },
  }))()`)
  results.shots.push(await shot('swarm-extract-result-1440.png'))

  // ---------- 4. graph build ----------
  await send('Page.navigate', { url: URL })
  await waitReady()
  await sleep(800)
  await evaluate(`(() => {
    const d = document.querySelector('#examples')
    d.open = true
    d.scrollIntoView({ block: 'center' })
  })()`)
  await sleep(500)
  await evaluate(`document.querySelector('#examples button.panel').click()`)
  await sleep(500)
  results.graphBuild = await evaluate(`(() => ({
    scaffold: !!document.querySelector('.graph-build-scaffold'),
    building: !!document.querySelector('.graph-stage.is-building'),
    opacity: getComputedStyle(document.querySelector('.react-flow')).opacity,
    stats: { ...window.__swarm },
  }))()`)
  if (buildEnabled) {
    results.shots.push(await shot('swarm-graph-build-1440.png'))
    await sleep(700)
    results.shots.push(await shot('swarm-graph-build-mid-1440.png'))
    await waitFor(
      "!document.querySelector('.graph-build-scaffold') && document.querySelector('.graph-stage')?.getAttribute('data-graph-build') === 'done'",
      'graph reveal',
      12000,
    )
  } else {
    await waitFor("document.querySelectorAll('.react-flow__node').length > 0", 'graph render', 12000)
  }
  await sleep(500)
  results.graphDone = await evaluate(`(() => ({
    nodes: document.querySelectorAll('.react-flow__node').length,
    scaffold: !!document.querySelector('.graph-build-scaffold'),
    opacity: getComputedStyle(document.querySelector('.react-flow')).opacity,
    stats: { ...window.__swarm },
  }))()`)
  results.shots.push(await shot('swarm-graph-after-1440.png'))

  // ---------- 5. scroll reveal ----------
  await send('Page.navigate', { url: URL })
  await waitReady()
  await sleep(900)
  await evaluate(`(() => {
    const sc = [...document.querySelectorAll('*')].find((el) => {
      const s = getComputedStyle(el)
      return (s.overflowY === 'auto' || s.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 100
    })
    if (sc) sc.scrollTop = 760
  })()`)
  await sleep(1600)
  results.scroll = await evaluate(`(() => ({ stats: { ...window.__swarm } }))()`)
  results.shots.push(await shot('swarm-scroll-reveal-1440.png'))

  // ---------- 6. mobile ----------
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
  await send('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
    screenWidth: 390,
    screenHeight: 844,
  })
  await send('Page.navigate', { url: URL })
  await waitReady()
  await sleep(900)
  results.mobile = await evaluate(`(() => {
    const hero = document.querySelector('.landing-hero').getBoundingClientRect()
    const de = document.documentElement
    return {
      swarm: !!document.querySelector('.swarm-layer'),
      heroLeft: hero.left,
      heroRight: hero.right,
      scrollWidth: de.scrollWidth,
      innerWidth,
    }
  })()`)
  results.shots.push(await shot('swarm-mobile-390.png'))

  // ---------- 7. reduced motion ----------
  await send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
  })
  await send('Emulation.setTouchEmulationEnabled', { enabled: false })
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
    screenWidth: 1440,
    screenHeight: 900,
  })
  await send('Page.navigate', { url: URL })
  await waitReady()
  await sleep(800)
  results.reduced = await evaluate(`(() => ({
    swarm: !!document.querySelector('.swarm-layer'),
    miniOpacity: getComputedStyle(document.querySelector('.mini-node--goal')).opacity,
  }))()`)

  results.mockedTargets = mockedTargets
  console.log(JSON.stringify(results, null, 2))
} finally {
  ws.close()
  chrome.kill()
}
