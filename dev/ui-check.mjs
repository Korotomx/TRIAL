import assert from 'node:assert/strict'
import os from 'node:os'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve('.')
const EVIDENCE = path.join(ROOT, 'evidence')
const PROFILE = path.join(os.tmpdir(), 'backward-ui-check-profile')
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
const URL = process.env.UI_URL ?? 'http://localhost:5173/'
const PORT = 9337
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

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

const results = { shots: [] }

try {
  await send('Page.enable')
  await send('Runtime.enable')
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
  // Mini graph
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
  results.shots.push(await shot('ui-mini-pinned-1440.png'))

  // Narrow viewport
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
      canvas: !!document.querySelector('canvas'),
      heroLeft: hero.left,
      heroRight: hero.right,
      scrollWidth: de.scrollWidth,
      innerWidth,
    }
  })()`)
  results.shots.push(await shot('ui-mobile-390.png'))

  // Reduced motion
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
    canvas: !!document.querySelector('canvas'),
    reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
    duration: getComputedStyle(document.querySelector('.mini-node--goal')).animationDuration,
    miniOpacity: getComputedStyle(document.querySelector('.mini-node--goal')).opacity,
  }))()`)

  console.log(JSON.stringify(results, null, 2))
  assert.ok(results.miniHover.open, 'Goal tooltip should open on hover')
  assert.equal(results.miniPinned.expanded, 'true')
  assert.notEqual(results.miniSoftmax, results.miniPinned.explain)
  assert.notEqual(results.preview, results.miniSoftmax)
  const { mobile, reduced } = results
  assert.equal(mobile.innerWidth, 390)
  assert.ok(mobile.scrollWidth <= mobile.innerWidth, 'Horizontal overflow')
  assert.ok(mobile.heroLeft >= 0 && mobile.heroRight <= mobile.innerWidth)
  assert.equal(mobile.canvas, false)
  assert.equal(reduced.canvas, false)
  assert.equal(reduced.reduced, true)
  assert.equal(reduced.duration, '0s')
  assert.equal(reduced.miniOpacity, '1')
} finally {
  ws.close()
  chrome.kill()
}
