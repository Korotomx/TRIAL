import process from 'node:process'
// node dev/real-stub.mjs [--direct] from the repository root. Only the HTTP
// mode exercises sockets and the production fetch transport.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { mkdir, writeFile } from 'node:fs/promises'

const child = (title, quote) => ({
  title, oneLine: title, whyNeeded: 'Explain the Transformer computation',
  type: 'concept', confidence: 0.8, source: { section: 'Attention', quote },
})
const inputs = child('Queries and keys', 'The input consists of queries and keys of dimension dk, and values of dimension dv.')
const scale = child('Scaling', 'We compute the dot products of the query with all keys, divide each by √dk, and apply a softmax function to obtain the weights on the values.')
const external = title => ({
  ...child(title, ''), type: 'external', external: true, source: null,
  sourceNote: 'Supplementary linear algebra', externalSources: [{}],
})

function completion(p) {
  if (p.items) return {
    items: p.items.filter(i => i.oneLine !== 'Scaling').map(({ id, oneLine }) => ({
      id, support: oneLine === 'Rejected' ? 'no' : oneLine === 'Encoder stack' ? 'partial' : 'yes',
      reason: 'Fixture verdict',
    })),
  }
  if (!p.node) return {
    candidates: [{
      title: 'How Transformer attention works', type: 'concept', kind: 'mechanism',
      gloss: 'Combine representations using multiple attention heads', decomposable: true,
      decomposeReason: '先计算注意力再合并多个头', reason: 'The excerpt describes these steps.', confidence: 0.9,
    }], recommended: 0,
  }
  if (p.mode === 'plan') return {
    status: 'structured',
    nodes: [
      child('Multi-head attention', 'Multi-head attention allows the model to jointly attend to information from different representation subspaces at different positions.'),
      child('Encoder stack', 'The encoder is composed of a stack of N = 6 identical layers.'),
      child('Unanchored', 'This fabricated quotation is absent from the material.'),
      child('Rejected', 'Each layer has two sub-layers.'),
    ].map((n, i) => ({ ...n, key: 'k' + i, parent: i === 1 ? 'k3' : null, main: i === 0 })),
  }
  if (p.forceExternal) return { status: 'structured', children: [external('Basis')], edges: [] }
  if (!p.mode) return { children: [child('Input dimensions', inputs.source.quote), scale] }
  if (p.focus === 'invalid-node') return { status: 'structured', children: [{ ...inputs, type: 'goal' }], edges: [] }
  if (p.focus === 'invalid-endpoint') return {
    status: 'structured', children: [inputs],
    edges: [{ from: 'child-2', to: p.node.id, type: 'requires', required: true, warrant: 'Missing', confidence: 1 }],
  }
  if (p.node.title === 'Dimensions') return { status: 'atomic_fact', children: [], edges: [] }
  let children = [inputs, scale, external('Vectors'), external('Matrices'), external('Basis'), external('Norm')]
  if (p.focus) children = [
    { ...inputs, title: 'QUERIES AND KEYS' }, child('Sublayers', 'Each layer has two sub-layers.'),
    external('Vectors'),
  ]
  else if ([inputs.title, scale.title].includes(p.node.title))
    children = [child('Dimensions', inputs.source.quote)]
  return {
    status: 'structured', children,
    edges: children.map((n, i) => ({
      from: 'child-' + (i + 1), to: p.node.id, type: 'requires',
      required: true, warrant: n.whyNeeded, confidence: 0.8,
    })),
  }
}

async function upstream(request) {
  if (request.method !== 'POST' || new URL(request.url).pathname !== '/v1/chat/completions')
    return new Response(null, { status: 404 })
  const { messages } = await request.json()
  const content = JSON.stringify(completion(JSON.parse(messages[1].content)))
  return Response.json({ choices: [{ message: { role: 'assistant', content } }] })
}

const direct = process.argv.includes('--direct')
if (typeof Deno !== 'undefined' && process.argv.includes('--upstream')) {
  Deno.serve({ hostname: '127.0.0.1', port: 18789 }, upstream)
} else if (typeof Deno !== 'undefined') {
  const listen = fn => Deno.serve({ hostname: '127.0.0.1', port: 0, onListen() {} }, fn).addr.port
  const origin = port => 'http://127.0.0.1:' + port
  Deno.env.set('LLM_BASE_URL', origin(direct ? 1 : listen(upstream)) + '/v1')
  Deno.env.set('LLM_MODEL', 'fixture')
  Deno.env.set('LLM_API_KEY', 'local-placeholder')
  if (direct) {
    // No network permission. Only substitute transport, not the handler or its validators.
    globalThis.fetch = (url, init) => upstream(new Request(url, init))
    await import('./real-e2e.mjs')
  } else {
    const { handler } = await import('../functions/app/handler.ts')
    console.log(origin(listen(handler)))
  }
} else {
  if (process.argv.includes('--upstream')) throw Error('--upstream requires the Deno entrypoint')
  if (!direct) {
    const dir = '.scratch/trial-live-acceptance'
    await mkdir(dir, { recursive: true })
    const pending = { name: 'stub-http', started: new Date().toISOString(), passed: false, steps: [],
      failure: 'launcher did not receive a completed report' }
    await writeFile(dir + '/stub-http.json', JSON.stringify(pending, null, 2) + '\n')
    await writeFile(dir + '/stub-http.txt', 'stub-http INCOMPLETE ' + pending.started + '\n')
  }
  const service = spawn('/home/akiha/.deno/bin/deno', [
    'run', '--allow-env', '--allow-read',
    ...(direct ? ['--allow-write=.scratch/trial-live-acceptance'] : ['--allow-net=127.0.0.1']),
    'dev/real-stub.mjs', ...(direct ? ['--direct'] : []),
  ], { env: { PATH: process.env.PATH, DENO_NO_UPDATE_CHECK: '1' }, stdio: ['ignore', direct ? 'inherit' : 'pipe', 'inherit'] })
  try {
    if (direct) {
      const [code] = await once(service, 'exit')
      process.exitCode = code ?? 1
    } else {
      const lines = createInterface({ input: service.stdout })
      const [origin] = await Promise.race([
        once(lines, 'line'), once(service, 'exit').then(() => { throw Error('Deno startup failed') }),
      ])
      lines.close()
      if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)) throw Error('Invalid local handler address')
      const env = { PATH: process.env.PATH, TRIAL_FIXTURE: 'http', BASE_URL: origin }
      const client = spawn(process.execPath, ['dev/real-e2e.mjs'], { env, stdio: 'inherit' })
      const [code] = await once(client, 'exit')
      process.exitCode = code ?? 1
    }
  } finally {
    service.kill()
  }
}
