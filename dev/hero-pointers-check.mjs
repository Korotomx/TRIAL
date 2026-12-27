import assert from 'node:assert/strict'
import * as hero from '../src/lib/heroPointers.ts'

for (const fine of [false, true])
  for (const hover of [false, true])
    for (const wide of [false, true])
      for (const motion of [false, true])
        assert.equal(hero.enabled({ fine, hover, wide, motion }), fine && hover && wide && motion)
assert.equal(hero.queries.wide, '(min-width: 900px)')

// Two prerequisites converge, then the shared node leads to the goal.
const sample = (ms) => hero.routes.map((_, i) => hero.pose(ms, i))
assert.equal(sample(0).length, 3)
assert.deepEqual(sample(0).map(p => p.opacity), [0, 0, 0])
assert.deepEqual(sample(500).map(p => p.opacity > 0), [true, false, false])
assert.deepEqual(sample(1500).map(p => p.opacity > 0), [true, true, false])
assert.deepEqual(sample(500).map(p => p.progress), [0.5, 0, 0])
assert.deepEqual(sample(3500).map(p => p.progress), [1, 1, 1])
assert.deepEqual(sample(3500), sample(4000))
assert.deepEqual(sample(3500), sample(11500))
for (const p of sample(4500)) assert.ok(p.opacity > 0 && p.opacity < 1)
assert.deepEqual(sample(5000).map(p => p.opacity), [0, 0, 0])
assert.equal(hero.step(100, 99), 0)
assert.equal(hero.step(100, 116), 16)
assert.equal(hero.step(100, 5000), 50)

const pending = new Map()
const frames = []
let id = 0
const clock = {
  requestAnimationFrame(callback) {
    pending.set(++id, callback)
    return id
  },
  cancelAnimationFrame(key) { pending.delete(key) },
}
function tick(now) {
  assert.equal(pending.size, 1)
  const [[key, callback]] = pending
  pending.delete(key)
  callback(now)
}
const mount = () => hero.createLoop(clock, ms => frames.push(ms))
const loop = mount()
loop.update(true, false)
assert.equal(pending.size, 0)
loop.update(true, true)
loop.update(true, true)
tick(10)
tick(30)
loop.update(false, true)
assert.equal(pending.size, 0)
loop.update(true, true)
tick(9000)
tick(9016)
assert.deepEqual(frames, [0, 20, 20, 36])
loop.update(true, false)
assert.equal(pending.size, 0)
loop.update(true, true)
const stale = pending.get(id)
loop.dispose()
assert.equal(pending.size, 0)
const next = mount()
next.update(true, true)
stale(9020)
loop.update(true, true)
tick(9040)
assert.deepEqual(frames, [0, 20, 20, 36, 0])
next.dispose()
assert.equal(pending.size, 0)
console.log('Hero pointer checks passed')
