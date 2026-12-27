import assert from 'node:assert/strict'
import { createRepository, stableHash, keyForTarget, keyForSample, resumeSnapshot, saveSnapshot,
  startWorkspace, workspaces } from '../src/lib/persistence.ts'
import { INDEX_KEY } from '../src/state/repository.ts'

class MemoryStorage {
  data = new Map()
  disabled = false
  quotaKey = ''
  get length() { return this.data.size }
  key(i) { return [...this.data.keys()][i] ?? null }
  getItem(key) {
    if (this.disabled) throw new DOMException('blocked', 'SecurityError')
    return this.data.get(key) ?? null
  }
  setItem(key, value) {
    if (this.disabled) throw new DOMException('blocked', 'SecurityError')
    if (this.quotaKey === key) throw new DOMException('full', 'QuotaExceededError')
    this.data.set(key, value)
  }
  removeItem(key) { this.data.delete(key) }
}

const target = '注意力机制'
function node(id, type) {
  return { id, type, title: type === 'goal' ? target : id, oneLine: id, whyNeeded: id,
    source: null, status: 'structured', confidence: 1, mastery: 'unknown', childrenLoaded: true }
}
function edge(id, from, type) {
  return { id, from, to: 'g', type, required: type === 'requires', confidence: 1, warrant: id }
}
const graph = { target, lens: 'concept',
  nodes: [node('g', 'goal'), node('a', 'concept'), node('b', 'counterexample')],
  edges: [edge('step', 'a', 'requires'), edge('counter', 'b', 'contradicts')] }
const draft = { graphMode: 'live', paperText: '甲论文', initial: graph,
  present: { graph, manualMastery: { a: 'known' }, edgeChecks: { step: true }, contradictionAcks: { counter: true } },
  strictSource: false, onlyMainline: false }
const other = { ...draft, paperText: '乙论文' }
// Real v1 FNV-1a collision, in addition to the injected digest below.
const left = { ...draft, paperText: '论文lg1sok' }
const right = { ...draft, paperText: '论文12ivscg' }
assert.equal(stableHash(left.paperText), stableHash(right.paperText))
const collisionStore = new MemoryStorage()
const collisions = createRepository(() => collisionStore)
const firstCopy = collisions.create(), secondCopy = collisions.create()
assert(firstCopy.save(left))
assert(secondCopy.save(right))
assert.deepEqual(collisions.find(left).map(item => item.key), [firstCopy.key])
assert.deepEqual(collisions.find(right).map(item => item.key), [secondCopy.key])
const tampered = JSON.parse(collisionStore.getItem(firstCopy.key))
tampered.paperText = 'other'
collisionStore.setItem(firstCopy.key, JSON.stringify(tampered))
assert.equal(collisions.resume(firstCopy.key), null)
assert(collisions.getStatus().warnings.includes('corrupt'))

const store = new MemoryStorage()
const open = () => createRepository(() => store, () => 'forced-collision')
const repo = open()
assert.deepEqual(repo.list(), [])
const a = repo.create(), b = repo.create(), again = repo.create()
assert(a.save(draft))
assert(b.save(other))
assert(again.save(draft))
assert.equal(open().list().length, 3)
assert.deepEqual(open().find(other).map(m => m.key), [b.key])
assert.equal(repo.find(draft).length, 2)
const resumed = open().resume(a.key)
assert.equal(resumed.session.key, a.key)
assert(resumed.session.save({ ...draft, onlyMainline: true }))
assert.equal(open().load(a.key).onlyMainline, true)
assert.equal(open().load(again.key).onlyMainline, false)
assert(!resumed.session.save(other))
assert.equal(open().load(a.key).paperText, '甲论文')
assert.equal(open().load(b.key).paperText, '乙论文')

assert.equal(repo.find({ ...draft, graphMode: 'sample' }).length, 0)
const withGraph = g => ({ ...draft, initial: g, present: { ...draft.present, graph: g } })
assert.deepEqual(repo.find(withGraph({ ...graph, lens: 'method' })), [])
assert.deepEqual(repo.find(withGraph({ ...graph, target: target + ' ' })), [])
const baseline = { ...graph, nodes: [node('g', 'goal')], edges: [] }
const clean = repo.create()
assert(clean.save({ ...draft, token: 'SECRET', initial: baseline,
  present: { ...draft.present, graph: { ...graph, apiKey: 'SECRET' } } }))
assert.deepEqual(open().load(clean.key).initial, baseline)
assert.equal(store.getItem(clean.key).split(draft.paperText).length, 2)
assert(!store.getItem(clean.key).includes('SECRET'))
assert(!store.getItem(INDEX_KEY).includes(draft.paperText))
assert(repo.remove(clean.key))
assert.equal(open().list().length, 3)

const good = store.getItem(a.key)
const untouched = store.getItem(b.key)
const savedIndex = store.getItem(INDEX_KEY)
assert.equal(open().load(clean.key), null)
const missing = open()
missing.load(clean.key)
assert.deepEqual(missing.getStatus().warnings, [])
for (const damage of [
  s => { s.key = b.key },
  s => { s.version = 99 },
  s => { s.graphMode = 'unknown' },
  s => { s.graphMode = 'sample' },
  s => { s.paperText = ' ' },
  s => { s.target += 'changed' },
  s => { s.present.graph.lens = 'bad' },
  s => { s.initial.nodes[1].type = 'goal' },
  s => { s.present.graph.nodes[0].type = 'concept' },
  s => { s.present.graph.edges[0].from = 'missing' },
  s => { s.present.graph.nodes[0].mastery = 'nonsense' },
  s => { s.present.manualMastery.a = 'bogus' },
  s => { s.present.manualMastery.missing = 'known' },
  s => { s.present.edgeChecks.step = 42 },
  s => { s.present.edgeChecks.counter = true },
  s => { s.present.graph.edges[0].frame = true },
  s => { s.present.contradictionAcks.step = true },
  s => { s.present.contradictionAcks.ghost = false },
  s => { s.present.derived = { a: true } },
  s => { s.derived = { g: false } },
  s => { delete s.present.edgeChecks },
  s => { delete s.initial },
  null,
]) {
  const bad = JSON.parse(good)
  damage?.(bad)
  const raw = damage ? JSON.stringify(bad) : '{'
  store.setItem(a.key, raw)
  const r = open()
  assert.equal(r.load(a.key), null, String(damage))
  assert.equal(r.resume(a.key), null, String(damage))
  assert(r.getStatus().warnings.includes('corrupt'))
  assert.equal(r.list().length, 2)
  assert.equal(store.getItem(a.key), raw)
  assert.equal(store.getItem(b.key), untouched)
}
assert(open().remove(a.key))
assert.equal(store.getItem(a.key), null)
assert.equal(store.getItem(b.key), untouched)
assert(!open().remove('backward-crt'))
assert(!open().remove(INDEX_KEY))
store.setItem(a.key, good)
store.setItem(INDEX_KEY, savedIndex)
const badIndex = JSON.parse(savedIndex)
badIndex.entries.unshift(null, { key: b.key, digest: 'wrong' })
badIndex.entries.find(m => m?.key === a.key).target += 'wrong'
store.setItem(INDEX_KEY, JSON.stringify(badIndex))
const partial = open()
assert.deepEqual(new Set(partial.list().map(m => m.key)), new Set([b.key, again.key]))
assert(partial.getStatus().warnings.includes('corrupt'))
for (const raw of ['{', '{"version":3,"entries":[]}']) {
  store.setItem(INDEX_KEY, raw)
  const r = open()
  assert.deepEqual(r.list(), [])
  assert(r.getStatus().warnings.includes('corrupt'))
  assert(!r.create().save(draft))
  assert.equal(store.getItem(INDEX_KEY), raw)
}
store.setItem(INDEX_KEY, savedIndex)

const legacyKey = keyForTarget(target)
const legacy = { key: legacyKey, version: 1, updatedAt: 1234, target, graphMode: 'live',
  paperText: '旧正文', nodeCount: 3, graph, strictSource: true, onlyMainline: false,
  mastery: { a: 'known', g: 'known' }, derived: { g: true },
  edgeChecks: { step: true }, contradictionAcks: { counter: true } }
store.setItem(legacyKey, JSON.stringify(legacy))
const migration = open()
store.quotaKey = INDEX_KEY
assert.equal(migration.resume(legacyKey), null)
assert.equal(migration.resume(legacyKey), null)
assert(migration.getStatus().warnings.includes('quota'))
assert.equal(store.getItem(legacyKey), JSON.stringify(legacy))
store.quotaKey = ''
assert(migration.retry())
const copies = migration.find({ ...draft, paperText: legacy.paperText }).filter(item => item.version === 2)
assert.equal(copies.length, 1)
const [copy] = copies
assert(copy)
assert(migration.remove(copy.key))
const imported = open().resume(legacyKey)
assert(imported)
assert.notEqual(imported.session.key, legacyKey)
assert.equal(store.getItem(legacyKey), JSON.stringify(legacy))
const migrated = open().load(imported.session.key)
assert.equal(migrated.version, 2)
assert.deepEqual(migrated.initial, graph)
assert.deepEqual(migrated.present.graph, graph)
assert.equal(migrated.present.manualMastery.a, 'known')
assert.equal(migrated.present.manualMastery.g, 'unknown')
assert.deepEqual(migrated.present.edgeChecks, { step: true })
assert.deepEqual(migrated.present.contradictionAcks, { counter: true })
assert.deepEqual(migrated.derived, { g: true })
assert.equal(migrated.mastery.g, 'known')
const conflict = open()
assert.equal(conflict.resume(legacyKey), null)
assert(conflict.getStatus().warnings.includes('conflict'))
assert.notEqual(conflict.resume(legacyKey, true).session.key, imported.session.key)
const sampleKey = keyForSample(target)
const sample = { ...legacy, key: sampleKey, graphMode: 'sample', graph: structuredClone(graph),
  derived: undefined, mastery: undefined, edgeChecks: undefined, contradictionAcks: undefined }
sample.graph.nodes[1].mastery = 'known'
store.setItem(sampleKey, JSON.stringify(sample))
const minimal = open().load(sampleKey)
assert.equal(minimal.present.manualMastery.a, 'known')
assert.deepEqual(minimal.present.edgeChecks, {})
assert.deepEqual(minimal.present.contradictionAcks, {})
assert.deepEqual(minimal.derived, {})
store.setItem(legacyKey, JSON.stringify({ ...legacy, edgeChecks: {} }))
assert.deepEqual(open().load(legacyKey).derived, {})
assert.equal(open().load(legacyKey).mastery.g, 'unknown')
store.setItem(legacyKey, JSON.stringify({ ...legacy, mastery: { a: 'bad' } }))
assert.equal(open().load(legacyKey), null)
store.setItem(legacyKey, JSON.stringify({ ...legacy, key: sampleKey }))
assert(!open().load(legacyKey))
assert(open().remove(legacyKey))
assert(store.getItem(sampleKey))
assert(open().remove(sampleKey))
for (const state of ['known', 'skip']) {
  const session = open().create()
  assert(session.save({ ...draft, present: { ...draft.present, manualMastery: { a: 'known', g: state } } }))
  assert.deepEqual(open().load(session.key).derived, {})
  assert.equal(open().load(session.key).mastery.g, state)
}

const r = open()
let updates = 0
const unsubscribe = r.subscribe(() => { updates++ })
const session = r.resume(b.key).session
for (const key of [b.key, INDEX_KEY]) {
  const before = new Map(store.data)
  store.quotaKey = key
  assert(!session.save({ ...other, strictSource: true }))
  assert.deepEqual(store.data, before)
  assert(r.getStatus().warnings.includes('quota'))
  assert(r.getStatus().unsaved)
  store.quotaKey = ''
  assert(r.retry())
  assert(!r.getStatus().unsaved)
  assert.equal(open().load(b.key).strictSource, true)
  assert(session.save(other))
}
assert(updates > 0)
unsubscribe()
const failed = r.create()
store.quotaKey = INDEX_KEY
assert(!failed.save(other))
assert.equal(store.getItem(failed.key), null)
store.quotaKey = ''
assert(r.retry())
assert.equal(open().load(failed.key).paperText, other.paperText)
const originalSet = store.setItem
store.setItem = function (k, v) {
  if (k === b.key) {
    this.setItem = originalSet
    v = '{'
  }
  originalSet.call(this, k, v)
}
const before = store.getItem(b.key)
assert(!session.save({ ...other, strictSource: true }))
assert.equal(store.getItem(b.key), before)
assert(r.getStatus().warnings.includes('write'))
assert(r.retry())

store.disabled = true
const blocked = open()
assert.equal(blocked.readCrt(), true)
blocked.saveCrt(false)
assert.deepEqual(blocked.list(), [])
const unsaved = blocked.create()
assert(!unsaved.save(draft))
assert(blocked.getStatus().warnings.includes('unavailable'))
store.disabled = false
assert(blocked.retry())
assert.equal(blocked.readCrt(), false)
assert.equal(open().load(unsaved.key).paperText, draft.paperText)
const denied = createRepository(() => { throw new Error('security') })
assert(denied.readCrt())
denied.saveCrt(true)
assert.deepEqual(denied.list(), [])
assert(denied.getStatus().warnings.includes('unavailable'))

const mixed = r.create()
mixed.schedule(draft)
assert(!mixed.save(other))
assert(r.flush())
assert.equal(r.load(mixed.key).paperText, draft.paperText)

const stale = r.create()
assert(stale.save(other))
const fresh = r.resume(stale.key).session
fresh.schedule({ ...other, onlyMainline: true })
stale.schedule({ ...other, strictSource: true })
assert(r.flush())
assert(r.load(stale.key).onlyMainline)
assert(!r.load(stale.key).strictSource)
assert(r.remove(stale.key))
assert(!fresh.save(other))
assert.equal(store.getItem(stale.key), null)

const page = new EventTarget()
const unbind = r.bindPageHide(page)
const delayed = r.create()
delayed.schedule(draft)
delayed.schedule({ ...draft, onlyMainline: true })
assert.equal(store.getItem(delayed.key), null)
page.dispatchEvent(new Event('pagehide'))
assert(open().load(delayed.key).onlyMainline)
unbind()
delayed.schedule(draft)
assert(r.flush())
assert(!open().load(delayed.key).onlyMainline)
delayed.schedule({ ...draft, strictSource: true })
const elapsed = r.create()
elapsed.schedule(draft)
assert.equal(store.getItem(elapsed.key), null)
assert(r.remove(delayed.key))
await new Promise(resolve => setTimeout(resolve, 650))
assert.equal(store.getItem(delayed.key), null)
assert.equal(open().load(elapsed.key).paperText, draft.paperText)

globalThis.window = { localStorage: new MemoryStorage() }
startWorkspace()
assert(saveSnapshot(legacy))
const first = workspaces.list()[0]
startWorkspace()
assert(saveSnapshot(legacy))
assert.equal(workspaces.list().length, 2)
const continued = resumeSnapshot(first.key)
assert(saveSnapshot({ ...continued, onlyMainline: true }))
assert.equal(workspaces.list().length, 2)
assert(workspaces.load(first.key).onlyMainline)
assert.equal(window.localStorage.getItem(legacyKey), null)
const manual = workspaces.create()
assert(manual.save({ ...draft, present: { ...draft.present, manualMastery: { g: 'known', a: 'known' } } }))
const projected = resumeSnapshot(manual.key)
assert(saveSnapshot({ ...projected, derived: { g: true } }))
assert.equal(workspaces.load(manual.key).present.manualMastery.g, 'known')
console.log('persistence: identity, validation, migration, rollback, retry, flush and Canvas compatibility passed')
