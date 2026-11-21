import assert from 'node:assert/strict'

globalThis.Deno = { env: { get: () => 'test-key' } }

const htmlWithFigures = `
<html><body>
<figure><img src="/html/1706.03762/assets/logo.png" alt="logo"><figcaption>Logo</figcaption></figure>
<figure><img src="/html/1706.03762/assets/fig1.png" alt="architecture"><figcaption>  Figure 1: The Transformer architecture. </figcaption></figure>
<figure><img src="https://arxiv.org/html/1706.03762/assets/fig2.png"><figcaption>Figure 2: Scaled dot-product attention.</figcaption></figure>
<img src="/static/logo.svg">
</body></html>`

const htmlFallback = `<figure><img src="/assets/only.png"><figcaption>Only figure</figcaption></figure>`

globalThis.fetch = async (url) => {
  const href = String(url)
  if (href.includes('ar5iv.labs.arxiv.org/html/9999.99999')) {
    return new Response(htmlFallback, { status: 200 })
  }
  if (href.includes('arxiv.org/html/9999.99999')) return new Response('not found', { status: 404 })
  if (href.includes('arxiv.org/html/1706.03762')) {
    return new Response(htmlWithFigures, { status: 200 })
  }
  return new Response('not found', { status: 404 })
}

const { handler } = await import('../functions/app/handler.ts')

async function post(path, body) {
  const res = await handler(new Request(`https://example.qoder.zone/functions/v1/app${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }))
  return { status: res.status, data: await res.json() }
}

const first = await post('/figures', { arxivUrl: 'https://arxiv.org/abs/1706.03762' })
assert.equal(first.status, 200)
assert.equal(first.data.ok, true)
assert.equal(first.data.figures.length, 2)
assert.equal(first.data.figures[0].id, 'fig-1')
assert.equal(first.data.figures[0].url, 'https://arxiv.org/html/1706.03762/assets/fig1.png')
assert.match(first.data.figures[0].caption, /Transformer architecture/)
assert.equal(first.data.figures[1].url, 'https://arxiv.org/html/1706.03762/assets/fig2.png')
console.log('figures: arxiv html parsed, logo filtered ✓')

const fallback = await post('/figures', { arxivId: '9999.99999' })
assert.equal(fallback.status, 200)
assert.equal(fallback.data.figures.length, 1)
assert.match(fallback.data.figures[0].url, /^https:\/\/ar5iv\.labs\.arxiv\.org\//)
console.log('figures: ar5iv fallback ✓')

const invalid = await post('/figures', { arxivUrl: 'https://example.com/abs/1706.03762' })
assert.equal(invalid.status, 400)
assert.equal(invalid.data.error, 'invalid_input')
console.log('figures: non-arxiv input rejected ✓')

const missing = await post('/figures', {})
assert.equal(missing.status, 400)
console.log('figures: missing input rejected ✓')
