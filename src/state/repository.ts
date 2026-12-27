import type { SnapshotMeta, WorkspaceDraft, WorkspaceSnapshot } from '../lib/persistence.ts'

export const INDEX_KEY = 'prereq:v2:index'
const PREFIX = 'prereq:v2:'
const LEGACY = /^prereq:v1:(sample:)?[0-9a-z]+$/
const CURRENT = /^prereq:v2:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

function newKey() {
  if (crypto.randomUUID) return PREFIX + crypto.randomUUID()
  // getRandomValues also works on non-secure origins.
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
  return PREFIX + hex.replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, '$1-$2-$3-$4-$5')
}

interface Codec {
  read(key: string, raw: string): WorkspaceSnapshot
  write(key: string, value: WorkspaceDraft): string
  meta(value: WorkspaceSnapshot): SnapshotMeta
  digest(text: string): string
}

export type WorkspaceIdentity = Pick<WorkspaceDraft, 'graphMode' | 'paperText'> & Pick<SnapshotMeta, 'target' | 'lens'>

function identityOf(value: WorkspaceDraft | WorkspaceIdentity): WorkspaceIdentity {
  const { graphMode, paperText } = value
  const { target, lens } = 'present' in value ? value.present.graph : value
  return { graphMode, paperText, target, lens }
}

export function sameDocument(a: WorkspaceIdentity | WorkspaceDraft, b: WorkspaceDraft) {
  const { target, lens } = identityOf(a)
  return a.graphMode === b.graphMode && a.paperText === b.paperText &&
    target === b.present.graph.target && lens === b.present.graph.lens
}

export interface WorkspaceSession {
  readonly key: string
  save(value: WorkspaceDraft): boolean
  schedule(value: WorkspaceDraft): void
}

export type StorageWarning = 'corrupt' | 'unavailable' | 'quota' | 'conflict' | 'write'
class Conflict extends Error {}
class Corrupt extends Error {}
class VerificationFailed extends Error {}

// Resolve storage inside the guard. Even accessing window.localStorage can throw.
export function workspaceRepository(storage: () => Storage, codec: Codec) {
  const listeners = new Set<() => void>()
  const imports = new Map<string, string>()
  const owners = new Map<string, symbol>()
  const pending = new Map<string, () => boolean>()
  const warnings = new Set<StorageWarning>()
  let status = { warnings: [] as StorageWarning[], unsaved: false }

  function publish() {
    status = { warnings: [...warnings], unsaved: pending.size > 0 }
    listeners.forEach(listener => listener())
  }

  function warn(code: StorageWarning) {
    if (warnings.has(code)) return
    warnings.add(code)
    publish()
  }

  function failure(error: unknown) {
    if (error instanceof Conflict) warn('conflict')
    else if (error instanceof Corrupt) warn('corrupt')
    else if (error instanceof VerificationFailed) warn('write')
    else if (typeof error === 'object' && error && 'name' in error && error.name === 'QuotaExceededError') warn('quota')
    else warn('unavailable')
  }

  function decode(key: string, raw: string) {
    try {
      return codec.read(key, raw)
    } catch {
      throw new Corrupt()
    }
  }

  function matches(entry: SnapshotMeta, meta: SnapshotMeta) {
    return Object.entries(meta).every(([field, value]) => entry?.[field as keyof SnapshotMeta] === value)
  }

  function lookup(key: string) {
    if (!CURRENT.test(key) && !LEGACY.test(key)) return null
    const db = storage()
    const raw = db.getItem(key)
    if (raw === null) return null
    const snapshot = decode(key, raw)
    if (snapshot.version === 2) {
      const meta = codec.meta(snapshot)
      const directory = db.getItem(INDEX_KEY)
      if (directory === null) return null
      if (!index(directory).some(entry => matches(entry, meta))) throw new Corrupt()
    }
    return { raw, snapshot }
  }

  function load(key: string): WorkspaceSnapshot | null {
    try {
      return lookup(key)?.snapshot ?? null
    } catch (error) {
      failure(error)
      return null
    }
  }

  function index(raw: string | null): SnapshotMeta[] {
    if (raw === null) return []
    try {
      const data = JSON.parse(raw)
      if (data.version === 2 && Array.isArray(data.entries)) return data.entries
    } catch { /* Preserve the original bytes on disk. */ }
    throw new Corrupt()
  }

  function list() {
    const result: SnapshotMeta[] = []
    try {
      const db = storage()
      const seen = new Set<string>()
      for (const entry of index(db.getItem(INDEX_KEY))) {
        if (typeof entry?.key !== 'string' || !CURRENT.test(entry.key) || seen.has(entry.key)) {
          warn('corrupt')
          continue
        }
        try {
          const raw = db.getItem(entry.key)
          if (raw === null) throw new Corrupt()
          const meta = codec.meta(decode(entry.key, raw))
          if (!matches(entry, meta)) throw new Corrupt()
          seen.add(meta.key)
          result.push(meta)
        } catch (error) { failure(error) }
      }
    } catch (error) { failure(error) }
    try {
      const db = storage()
      for (let i = 0; i < db.length; i++) {
        const key = db.key(i)
        if (!key || !LEGACY.test(key)) continue
        const value = load(key)
        if (value) result.push(codec.meta(value))
      }
    } catch (error) { failure(error) }
    return result.sort((a, b) => b.updatedAt - a.updatedAt)
  }

  function find(value: WorkspaceIdentity | WorkspaceDraft) {
    const digest = codec.digest(value.paperText)
    const { target, lens } = identityOf(value)
    return list().filter(entry => {
      if (entry.digest !== digest || entry.graphMode !== value.graphMode ||
          entry.target !== target || entry.lens !== lens) return false
      const candidate = load(entry.key)
      return candidate && sameDocument(value, candidate)
    })
  }

  // Storage.setItem is atomic per key, not across the snapshot and its index.
  // Keep both previous values until both writes have passed byte-for-byte readback.
  function commit(key: string, raw: string | null, previous: string | null, meta?: SnapshotMeta) {
    const db = storage()
    const oldIndex = db.getItem(INDEX_KEY)
    const entries = index(oldIndex).filter(item => item?.key !== key)
    if (meta) entries.push(meta)
    const updated = JSON.stringify({ version: 2, entries })
    function put(id: string, value: string | null) {
      if (value === null) db.removeItem(id)
      else db.setItem(id, value)
    }
    let changed = false
    let indexed = false
    try {
      put(key, raw)
      changed = true
      if (db.getItem(key) !== raw) throw new VerificationFailed()
      put(INDEX_KEY, updated)
      indexed = true
      if (db.getItem(INDEX_KEY) !== updated) throw new VerificationFailed()
    } catch (error) {
      if (changed) put(key, previous)
      if (indexed) put(INDEX_KEY, oldIndex)
      throw error
    }
  }

  function remove(key: string) {
    if (!CURRENT.test(key) && !LEGACY.test(key)) return false
    try {
      const db = storage()
      if (LEGACY.test(key)) {
        db.removeItem(key)
        const copy = imports.get(key)
        if (copy && pending.has(copy)) {
          pending.delete(copy)
          owners.delete(copy)
        }
        imports.delete(key)
      } else commit(key, null, db.getItem(key))
      owners.delete(key)
      pending.delete(key)
      publish()
      return true
    } catch (error) {
      failure(error)
      return false
    }
  }

  function session(key: string, previous: string | null, identity?: WorkspaceIdentity): WorkspaceSession {
    const owner = Symbol()
    owners.set(key, owner)
    let timer: ReturnType<typeof setTimeout> | undefined
    function queue(value: WorkspaceDraft) {
      if (owners.get(key) !== owner) return null
      identity ??= identityOf(value)
      if (!sameDocument(identity, value)) {
        warn('conflict')
        return null
      }
      clearTimeout(timer)
      const flushOne = () => {
        clearTimeout(timer)
        if (pending.get(key) !== flushOne) return false
        try {
          if (storage().getItem(key) !== previous) throw new Conflict()
          const raw = codec.write(key, value)
          const meta = codec.meta(decode(key, raw))
          commit(key, raw, previous, meta)
          previous = raw
          pending.delete(key)
          if (!pending.size) {
            warnings.delete('quota')
            warnings.delete('write')
            warnings.delete('unavailable')
          }
          publish()
          return true
        } catch (error) {
          failure(error)
          publish()
          return false
        }
      }
      pending.set(key, flushOne)
      publish()
      return flushOne
    }
    return {
      key,
      save: value => queue(value)?.() ?? false,
      schedule(value) {
        const save = queue(value)
        if (save) timer = setTimeout(save, 600)
      },
    }
  }

  function create() { return session(newKey(), null) }

  function resume(key: string, confirmConflict = false): {
    session: WorkspaceSession; snapshot: WorkspaceSnapshot
  } | null {
    if (!CURRENT.test(key) && !LEGACY.test(key)) return null
    try {
      // Repeated clicks during a quota failure must retry the same import.
      const copy = imports.get(key)
      if (copy && pending.has(copy)) return resume(copy)
      const save = pending.get(key)
      if (save && !save()) return null
      const found = lookup(key)
      if (!found) return null
      const { raw, snapshot } = found
      if (snapshot.version === 2) return { session: session(key, raw, identityOf(snapshot)), snapshot }
      if (!confirmConflict && find(snapshot).some(entry => entry.key !== key)) throw new Conflict()
      // Import into a fresh slot. The original remains a read-only backup until explicit Clear.
      const migrated = create()
      if (!migrated.save(snapshot)) {
        imports.set(key, migrated.key)
        return null
      }
      const imported = load(migrated.key)
      return imported && { session: migrated, snapshot: imported }
    } catch (error) {
      failure(error)
      return null
    }
  }

  function flush() {
    let ok = true
    for (const save of [...pending.values()]) if (!save()) ok = false
    return ok
  }

  function savePreference(key: string, value: string) {
    const save = () => {
      try {
        storage().setItem(key, value)
        pending.delete(key)
        return true
      } catch (error) {
        pending.set(key, save)
        failure(error)
        return false
      }
    }
    save()
    publish()
  }

  function readPreference(key: string) {
    try {
      return storage().getItem(key)
    } catch (error) {
      failure(error)
      return null
    }
  }

  function retry() {
    warnings.clear()
    const saved = flush()
    list()
    publish()
    return saved && warnings.size === 0
  }

  return {
    list, find, load, create, resume, remove, flush, retry,
    readCrt: () => readPreference('backward-crt') !== 'off',
    saveCrt: (enabled: boolean) => savePreference('backward-crt', enabled ? 'on' : 'off'),
    readView: (): 'plan' | 'graph' => readPreference('backward-view') === 'graph' ? 'graph' : 'plan',
    saveView: (view: 'plan' | 'graph') => savePreference('backward-view', view),
    getStatus: () => status,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    bindPageHide(page: Window = window) {
      page.addEventListener('pagehide', flush)
      return () => page.removeEventListener('pagehide', flush)
    },
  }
}
