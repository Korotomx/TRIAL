import os from 'node:os'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const EVIDENCE = path.resolve('evidence')
const PROFILE = path.join(os.tmpdir(), 'backward-live-e2e-profile')
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
const URL = process.env.LIVE_URL ?? 'https://prereq-graph-za77za4aexl.qoder.zone/'
const PORT = 9339
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const PAPER = fs.readFileSync((process.env.PAPER_PATH ?? '/tmp/paper.txt').trim(), 'utf8').slice(0, 400_000)

fs.mkdirSync(EVIDENCE, { recursive: true })
fs.rmSync(PROFILE, { recursive: true, force: true })

const chrome = spawn(CHROME, [
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`,
  '--no-first-run', '--no-default-browser-check', '--disable-extensions',
  '--disable-background-networking', '--disable-sync',
  '--force-device-scale-factor=1', '--window-size=1440,900', 'about:blank',
], { stdio: 'ignore' })

async function waitDevtools() {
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

const ws = new WebSocket(await waitDevtools())
await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })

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
    if (msg.error) reject(new Error(msg.error.message))
    else resolve(msg.result)
  }
}

async function evaluate(expression) {
  const result = await send('Runtime.evaluate', {
    expression, returnByValue: true, awaitPromise: true, userGesture: true,
  })
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text ?? 'eval failed')
  return result.result.value
}

async function waitFor(expr, label, timeout = 180000) {
  const start = Date.now()
  while (Date.now() - start < timeout) {
    if (await evaluate(expr)) return
    await sleep(250)
  }
  throw new Error(`timeout: ${label}`)
}

async function shot(name) {
  const { data } = await send('Page.captureScreenshot', { format: 'png', fromSurface: true })
  fs.writeFileSync(path.join(EVIDENCE, name), Buffer.from(data, 'base64'))
}

try {
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1440, height: 900, deviceScaleFactor: 1, mobile: false,
    screenWidth: 1440, screenHeight: 900,
  })
  await send('Page.navigate', { url: URL })
  await waitFor("!!document.querySelector('.hero-title')", 'hero', 30000)

  await evaluate(`(() => {
    const ta = document.querySelector('textarea[aria-label="Material text"]')
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
    setter.call(ta, ${JSON.stringify(PAPER)})
    ta.dispatchEvent(new Event('input', { bubbles: true }))
    return ta.value.length
  })()`)
  await sleep(400)
  const t0 = Date.now()
  await evaluate(`[...document.querySelectorAll('button')].find((b) => b.textContent.includes('Extract targets')).click()`)
  await waitFor(`document.querySelectorAll('.panel[role="button"]').length > 0`, 'candidates', 180000)
  const targetsMs = Date.now() - t0
  const recommended = await evaluate(`(() => {
    const card = document.querySelector('.panel[role="button"]')
    card.click()
    return card.textContent.slice(0, 120)
  })()`)
  await sleep(300)
  const t1 = Date.now()
  await evaluate(`[...document.querySelectorAll('button')].find((b) => b.textContent.includes('Build the graph')).click()`)
  await waitFor("document.querySelectorAll('.react-flow__node').length >= 2", 'graph', 180000)
  await sleep(4000)
  const graphMs = Date.now() - t1
  const stats = await evaluate(`(() => ({
    nodes: document.querySelectorAll('.react-flow__node').length,
    mainMarkers: document.querySelectorAll('[title="Main line"]').length,
    externalCards: document.querySelectorAll('.react-flow__node [aria-label="External"]').length,
  }))()`)
  await shot('live-r9-frame-1440.png')
  console.log(JSON.stringify({ targetsMs, graphMs, recommended, stats }, null, 2))
} finally {
  ws.close()
  chrome.kill()
}
