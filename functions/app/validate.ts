import {
  LENSES, NODE_TYPES, STATUSES, MAX_PAPER_CHARS, MAX_TARGET_CHARS, MAX_ID_CHARS,
  MAX_FOCUS_CHARS, MAX_CHILDREN, PREFERRED_CHILDREN, MAX_FIGURES, MAX_FIGURE_ID_CHARS,
  MAX_CAPTION_CHARS, MAX_EXTERNAL_REFS, MAX_SUGGESTIONS, MAX_QUESTION_CHARS,
  MAX_REASON_CHARS, MAX_REF_CHARS, MAX_PLAN_KEY_CHARS, MAX_USED_HINT, MAX_DEPTH_HINT,
  FRAME_SLOTS, FRAME_LABELS, isMicroData, includes, isConfidence, isNonEmptyString,
  isRecord, isCount, validNodeText, withinLimit, isParentRelation,
  type ExpandInput as ExpandRequest, type FigureCaptionInput,
  type ExternalSource as ExternalSourceInput, type MicroData, type ExpandChild, type Lens,
  type GraphEdge, type DecompositionStatus, type ParentRelation,
} from './contract.ts'
import { validateBatch } from './validateGraph.ts'
import { validateExternalRef } from './externalLinks.ts'
import { isVerbatimQuote } from './verify.ts'

export type ExpandInput = Required<Omit<ExpandRequest, 'focus'>> & Pick<ExpandRequest, 'focus'>

function localId(parent: string, suffix: string): string {
  const id = `${parent}-${suffix}`
  return id.length <= MAX_ID_CHARS ? id : suffix
}

export function parseExpandInput(raw: unknown): ExpandInput | null {
  if (!isRecord(raw)) return null
  // Destructuring applies defaults only to absent fields, preserving explicit null for rejection.
  const {
    target, node, lens, paperText, focus, mode = 'children', maxChildren = PREFERRED_CHILDREN,
    allowExternal = true, externalUsed = 0, externalDepth = 0, figureCaptions: captions = [],
  } = raw
  if (!withinLimit(target, MAX_TARGET_CHARS) || !withinLimit(paperText, MAX_PAPER_CHARS) ||
      !includes(LENSES, lens) || (mode !== 'children' && mode !== 'plan') ||
      !isCount(maxChildren) || maxChildren < 1 || maxChildren > MAX_CHILDREN ||
      typeof allowExternal !== 'boolean' || !isCount(externalUsed) || externalUsed > MAX_USED_HINT ||
      !isCount(externalDepth) || externalDepth > MAX_DEPTH_HINT ||
      (focus !== undefined && !withinLimit(focus, MAX_FOCUS_CHARS))) return null
  if (!isRecord(node) || !withinLimit(node.id, MAX_ID_CHARS) || !validNodeText(node) ||
      !includes(NODE_TYPES, node.type) || !includes(STATUSES, node.status)) return null
  if (!Array.isArray(captions) || captions.length > MAX_FIGURES) return null
  const figureCaptions: FigureCaptionInput[] = []
  for (const f of captions) {
    if (!isRecord(f) || !withinLimit(f.id, MAX_FIGURE_ID_CHARS) ||
        !withinLimit(f.caption, MAX_CAPTION_CHARS) || figureCaptions.some(c => c.id === f.id)) return null
    figureCaptions.push({ id: f.id, caption: f.caption })
  }
  return {
    target, lens, paperText, mode, maxChildren, allowExternal, externalUsed, externalDepth,
    figureCaptions, focus: focus?.trim(),
    node: {
      id: node.id, title: node.title, oneLine: node.oneLine,
      whyNeeded: node.whyNeeded, type: node.type, status: node.status,
    },
  }
}

const MICRO_TYPES = new Set(['concept', 'skill', 'definition', 'evidence'])

function validateMicro(raw: unknown, input: ExpandInput): MicroData | null {
  if (!isMicroData(raw)) return null
  const { kind, caption, bullets } = raw
  if (kind === 'figure') {
    if (!input.figureCaptions.some(f => f.id === raw.figureId)) return null
    return { kind, caption, bullets, figureId: raw.figureId }
  }
  return kind === 'svg' ? { kind, caption, bullets, svg: raw.svg } : { kind, caption, bullets }
}

export type ValidatedOriginal = ExpandChild & {
  external?: false
  source: NonNullable<ExpandChild['source']>
}

export type ValidatedExternal = ExpandChild & {
  external: true
  source: null
  sourceNote: string
  externalSources: ExternalSourceInput[]
  verified: false
  support: 'unchecked'
}

export type ValidatedChild = ValidatedOriginal | ValidatedExternal

function validateChild(raw: unknown, input: ExpandInput): Omit<ValidatedOriginal, 'id'> | null {
  if (!isRecord(raw)) return null
  const c = raw
  if (
    !validNodeText(c) || !includes(NODE_TYPES, c.type) || c.type === 'goal' || !isConfidence(c.confidence)
  ) return null
  const src = c.source
  if (!isRecord(src) || typeof src.quote !== 'string') return null
  const micro = MICRO_TYPES.has(c.type) && c.micro !== undefined
    ? validateMicro(c.micro, input)
    : undefined
  return {
    title: c.title, type: c.type, oneLine: c.oneLine, whyNeeded: c.whyNeeded,
    source: { section: isNonEmptyString(src.section) ? src.section : '', quote: src.quote },
    confidence: c.confidence,
    ...(micro ? { micro } : {}),
  }
}

function validateExternalChild(
  raw: unknown,
): { child: Omit<ValidatedExternal, 'id'>; badRefs: number } | null {
  if (!isRecord(raw)) return null
  const c = raw
  if (
    c.external !== true || c.source != null ||
    !validNodeText(c) || !includes(NODE_TYPES, c.type) || c.type === 'goal' ||
    !isConfidence(c.confidence) || !isNonEmptyString(c.sourceNote)
  ) return null
  const refs = Array.isArray(c.externalSources) ? c.externalSources : []
  const externalSources: ExternalSourceInput[] = []
  let badRefs = 0
  for (const ref of refs) {
    if (externalSources.length >= MAX_EXTERNAL_REFS) {
      badRefs += 1
      continue
    }
    const valid = validateExternalRef(ref)
    if (valid) externalSources.push(valid)
    else badRefs += 1
  }
  const sourceNote = c.sourceNote.slice(0, MAX_REF_CHARS)
  const hasNumericExample = /\d/.test(
    `${c.title} ${c.oneLine} ${c.whyNeeded} ${sourceNote}`,
  )
  return {
    child: {
      external: true,
      source: null,
      title: c.title, type: c.type, oneLine: c.oneLine, whyNeeded: c.whyNeeded,
      confidence: c.confidence,
      sourceNote,
      externalSources,
      ...(c.illustrative === true || hasNumericExample ? { illustrative: true } : {}),
      verified: false,
      support: 'unchecked',
    },
    badRefs,
  }
}

export interface Batch {
  children: ValidatedChild[]
  edges: GraphEdge[]
}

export interface Answer extends Batch {
  status: DecompositionStatus
  stopReason?: string
  lenses?: Lens[]
  questions?: string[]
}

export interface Drops {
  droppedExternalNodes: number
  droppedRefs: number
  budgetSkipped: number
}

function relationOf(n: Record<string, unknown>): ParentRelation | null {
  const r = n.relation === undefined ? {} : n.relation
  if (!isRecord(r) || 'from' in r || 'to' in r) return null
  for (const [nested, flat] of [[r.type, n.edgeType], [r.required, n.required], [r.warrant, n.warrant]]) {
    if (nested !== undefined && flat !== undefined && nested !== flat) return null
  }
  const type = r.type === undefined ? n.edgeType : r.type
  const required = r.required === undefined ? n.required : r.required
  const warrant = r.warrant === undefined ? n.warrant : r.warrant
  const value = {
    type: type === undefined ? 'requires' : type,
    required: required === undefined ? type === undefined || type === 'requires' : required,
    warrant: warrant === undefined ? n.whyNeeded : warrant,
  }
  return isParentRelation(value) ? value : null
}

function planEdges(rows: Record<string, unknown>[], ids: string[], root: string): GraphEdge[] | null {
  const keys = new Map<string, string>()
  for (const [i, row] of rows.entries()) {
    if (!withinLimit(row.key, MAX_PLAN_KEY_CHARS) || keys.has(row.key.trim()) ||
        row.key.trim() === root || 'id' in row || 'from' in row || 'to' in row ||
        (row.main !== undefined && typeof row.main !== 'boolean')) return null
    keys.set(row.key.trim(), ids[i])
  }
  const edges: GraphEdge[] = []
  for (const [i, row] of rows.entries()) {
    const to = row.parent === null ? root : isNonEmptyString(row.parent) ? keys.get(row.parent.trim()) : undefined
    const relation = relationOf(row)
    if (!to || !relation || !isConfidence(row.confidence)) return null
    edges.push({ id: localId(root, 'e' + (i + 1)), from: ids[i], to, ...relation, confidence: row.confidence })
  }
  return edges
}

function childEdges(raw: unknown, ids: string[], root: string): GraphEdge[] | null {
  if (!Array.isArray(raw)) return null
  const edges: GraphEdge[] = []
  const seen = new Set<string>()
  for (const e of raw) {
    if (!isParentRelation(e) || !isConfidence(e.confidence) ||
        e.to !== root || !isNonEmptyString(e.from) || 'id' in e || 'frame' in e) return null
    const match = /^child-([1-9]\d*)$/.exec(e.from)
    const from = match && ids[Number(match[1]) - 1]
    const key = e.from + '/' + e.type
    if (!from || e.from === root || seen.has(key)) return null
    seen.add(key)
    edges.push({ id: localId(root, 'e' + (edges.length + 1)), from, to: root,
      type: e.type, required: e.required, warrant: e.warrant, confidence: e.confidence })
  }
  return edges
}

function forcedEdges(rows: Record<string, unknown>[], ids: string[], input: ExpandInput, edges: GraphEdge[]) {
  const { id, title, status } = input.node
  const atomic = status.startsWith('atomic_')
  return rows.map((row, i): GraphEdge => {
    const type = !atomic ? 'requires'
      : status === 'atomic_skill' || row.type === 'example' ? 'exemplifies' : 'supports'
    const supplied = edges.find(e => e.from === ids[i] && e.type === type && e.required === !atomic)
    return {
      id: localId(id, 'force-e' + (i + 1)), from: ids[i], to: id, type, required: !atomic,
      confidence: supplied?.confidence ?? 0.6,
      warrant: supplied?.warrant ?? (atomic ? `外部示例或解释帮助理解「${title}」` : `「${row.title}」是理解「${title}」的必要外部前置`),
    }
  })
}

function externalChild(raw: unknown, drops: Drops) {
  const result = validateExternalChild(raw)
  if (!result) {
    drops.droppedExternalNodes++
    return null
  }
  drops.droppedRefs += result.badRefs
  return result.child
}

// Validate the full topology before any loss of evidence can hide an orphan or cycle.
export function validateAnswer(raw: unknown, input: ExpandInput, drops: Drops, forced = false): Answer | null {
  if (!isRecord(raw) || !includes(STATUSES, raw.status)) return null
  const plan = 'nodes' in raw
  if (plan && (forced || input.mode !== 'plan' || 'children' in raw || 'edges' in raw)) return null
  const rows = plan ? raw.nodes : raw.children
  if (!Array.isArray(rows) || !rows.every(isRecord)) return null
  const root = input.node.id
  const ids = rows.map((_, i) => localId(root, 'c' + (i + 1)))
  for (const row of rows) {
    if (!validNodeText(row) || !includes(NODE_TYPES, row.type) || row.type === 'goal' ||
        !isConfidence(row.confidence) || (row.external !== undefined && typeof row.external !== 'boolean') ||
        (!plan && ('id' in row || 'key' in row || 'parent' in row || 'from' in row || 'to' in row)) ||
        'frame' in row || 'frameSlot' in row) return null
  }
  let edges = plan ? planEdges(rows, ids, root) : childEdges(raw.edges, ids, root)
  if (!edges) return null
  if (forced) edges = forcedEdges(rows, ids, input, edges)
  validateBatch(root, ids.map(id => ({ id, type: 'concept' })), edges, plan ? 'plan' : 'children')
  const status = raw.status
  const answer: Answer = { status, children: [], edges }
  if (status === 'ill_structured') {
    if (rows.length) return null
    if (Array.isArray(raw.lenses)) {
      answer.lenses = [...new Set(raw.lenses.filter((v): v is Lens => includes(LENSES, v)))].slice(0, MAX_SUGGESTIONS)
    }
    if (Array.isArray(raw.questions)) {
      answer.questions = raw.questions.filter(isNonEmptyString).slice(0, MAX_SUGGESTIONS).map(q => q.slice(0, MAX_QUESTION_CHARS))
    }
  }
  const structured = status === 'structured' || status === 'contested'
  if (!structured && isNonEmptyString(raw.stopReason)) answer.stopReason = raw.stopReason.slice(0, MAX_REASON_CHARS)
  for (const [i, row] of rows.entries()) {
    const flags = { id: ids[i], ...(plan && row.main === true ? { main: true } : {}) }
    if (row.external === true) {
      const child = externalChild(row, drops)
      if (child) answer.children.push({ ...child, ...flags })
    } else if (structured && !forced) {
      const child = validateChild(row, input)
      if (!child) return null
      answer.children.push({ ...child, ...flags, external: false })
    }
  }
  return answer
}

export function validateFrame(raw: unknown, input: ExpandInput, drops: Drops): Batch {
  const batch: Batch = { children: [], edges: [] }
  if (!isRecord(raw) || 'nodes' in raw || !Array.isArray(raw.children)) return batch
  for (const [i, row] of raw.children.entries()) {
    const slot = FRAME_SLOTS[i]
    if (!isRecord(row)) continue
    if (!slot) {
      if (row.external === true) drops.droppedExternalNodes++
      drops.budgetSkipped++
      continue
    }
    const id = localId(input.node.id, 'f' + (i + 1))
    const flags = { id, frame: true, frameSlot: slot }
    if (row.external === true) {
      const child = externalChild(row, drops)
      if (!child) continue
      batch.children.push({ ...child, ...flags })
    } else {
      const child = validateChild(row, input)
      if (!child || !isVerbatimQuote(child.source.quote, input.paperText)) continue
      batch.children.push({ ...child, ...flags, external: false })
    }
    batch.edges.push({
      id: localId(input.node.id, 'fe' + (i + 1)), from: id, to: input.node.id,
      type: slot, frame: true, required: false, confidence: batch.children.at(-1)!.confidence,
      warrant: `解释框架：说明「${input.node.title}」的${FRAME_LABELS[slot]}，不是必要条件`,
    })
  }
  return batch
}
