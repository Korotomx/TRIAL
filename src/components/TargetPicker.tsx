import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createMaterial } from '../state/material'
import { HeroPointers } from './HeroPointers'
import {
  apiErrorMessage,
  extractTargets,
  type TargetCandidate,
  type TargetsResponse,
  type TargetKind,
  type TargetType,
} from '../lib/api'
import { sampleGraph } from '../graph/sample'
import { encoderSample } from '../graph/encoderSample'
import type { GraphData, Lens } from '../types/graph'
import {
  workspaces,
  type ResumedWorkspace,
  type SnapshotMeta,
} from '../lib/persistence'
import ExpandableText from './ExpandableText'
import MiniGraphPreview from './MiniGraphPreview'
import CapabilityChips from './CapabilityChips'
import { extractTextFromFile } from '../lib/pdfExtract'

import { MAX_MATERIAL_CHARS } from '../lib/fileText'

const MAX_PAPER_CHARS = MAX_MATERIAL_CHARS

const typeLabels: Record<TargetType, string> = {
  conclusion: 'Conclusion',
  method: 'Method',
  concept: 'Concept',
  section: 'Section',
}

const kindLabels: Record<TargetKind, string> = {
  mechanism: 'Mechanism',
  claim: 'Claim',
  comparison: 'Comparison',
  definition: 'Definition',
  fact: 'Fact',
  phenomenon: 'Phenomenon',
  question: 'Question',
}

const lensLabels: Record<Lens, string> = {
  argument: 'Argument',
  concept: 'Concept',
  method: 'Method',
  chronology: 'Chronology',
  theme: 'Theme',
  critique: 'Critique',
}

const customLenses: Lens[] = ['concept', 'argument', 'method', 'critique']

interface TargetPickerProps {
  onConfirm: (
    candidate: TargetCandidate,
    paperText: string,
    candidates: TargetCandidate[],
    index: number,
    arxivUrl?: string,
  ) => void
  onLoadSample: (graph: GraphData) => void
  onResume: (resumed: ResumedWorkspace) => void
}

function formatTime(timestamp: number): string {
  const d = new Date(timestamp)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

const builtInExamples: {
  lensLabel: string
  title: string
  meta: string
  graph: GraphData
}[] = [
  {
    lensLabel: 'Concept view',
    title: 'Self-attention replaces recurrence',
    meta: `${sampleGraph.nodes.length} nodes · no API`,
    graph: sampleGraph,
  },
  {
    lensLabel: 'Method view',
    title: 'Reproduce the Transformer encoder layer',
    meta: `${encoderSample.nodes.length} nodes · no API`,
    graph: encoderSample,
  },
]

export function StorageNotice({ onRetry }: { onRetry?: () => void }) {
  const status = useSyncExternalStore(workspaces.subscribe, workspaces.getStatus)
  if (!status.warnings.length) return status.unsaved
    ? <p role="status" className="text-xs text-mist-300">Saving changes…</p> : null
  return (
    <div role="alert" className="panel flex flex-wrap items-center gap-3 p-4 text-sm text-peach-300">
      <div className="min-w-0 flex-1">
        {status.warnings.map(code => <p key={code}>{{
          unavailable: 'Browser storage is unavailable. Check site permissions.',
          quota: 'Browser storage is full. Free up space to save your changes.',
          corrupt: 'Some saved data is invalid or unsupported and has been ignored.',
          conflict: 'Saved data conflicts with this workspace. No copy was overwritten.',
          write: 'Could not verify the saved copy.',
        }[code]}</p>)}
        {status.unsaved && <p>Changes are still in memory. Retry before leaving.</p>}
      </div>
      <button type="button" className="btn btn-secondary" onClick={() => {
        workspaces.retry()
        onRetry?.()
      }}>Retry</button>
    </div>
  )
}

export default function TargetPicker({
  onConfirm,
  onLoadSample,
  onResume,
}: TargetPickerProps) {
  const [text, setText] = useState('')
  const [arxivUrl, setArxivUrl] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<TargetsResponse | null>(null)
  const [selected, setSelected] = useState<number | null>(null)
  const [customTitle, setCustomTitle] = useState('')
  const [customLens, setCustomLens] = useState<Lens>('concept')
  const [recent, setRecent] = useState(workspaces.list)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const scrollRootRef = useRef<HTMLDivElement | null>(null)
  const [material] = useState(createMaterial)
  const [revision, setRevision] = useState(0)
  const [fileBusy, setFileBusy] = useState(false)
  const [fileDragging, setFileDragging] = useState(false)
  const [fileError, setFileError] = useState<string | null>(null)
  const [fileInfo, setFileInfo] = useState<{
    name: string
    chars: number
    pages?: number
    truncated: boolean
    warning?: string
  } | null>(null)

  const replaceText = (body: string) => {
    const next = material.replace(body)
    setRevision(next)
    setText(body)
    setResult(null)
    setSelected(null)
    setError(null)
    setLoading(false)
    setFileInfo(null)
    setFileError(null)
    setFileBusy(false)
    return next
  }

  const handleFile = async (file: File | undefined) => {
    if (!file) return
    const at = replaceText('')
    if (fileInputRef.current) fileInputRef.current.value = ''
    setFileBusy(true)
    try {
      const result = await extractTextFromFile(file)
      if (!material.current(at)) return
      replaceText(result.text)
      setFileInfo({
        name: result.fileName,
        chars: result.text.length,
        pages: result.pageCount,
        truncated: result.truncated,
        warning: result.warning,
      })
    } catch (err) {
      if (!material.current(at)) return
      setFileBusy(false)
      setFileError(err instanceof Error ? err.message : 'Could not read the file. Try again.')
    }
  }

  const select = (index: number) => {
    if (material.confirm(revision, result, index)) setSelected(index)
  }

  const confirm = (choice: number | TargetCandidate) => {
    const valid = material.confirm(revision, result, choice)
    if (!valid) return
    material.replace('')
    onConfirm(valid.candidate, valid.text, valid.candidates, valid.index, arxivUrl.trim() || undefined)
  }

  const handleResumeClick = (entry: SnapshotMeta) => {
    let confirmed = false
    if (entry.version === 1) {
      const legacy = workspaces.load(entry.key)
      if (legacy && workspaces.find(legacy).some(match => match.key !== entry.key)) {
        confirmed = window.confirm('A matching workspace already exists. Import this backup as a separate copy?')
        if (!confirmed) return
      }
    }
    const resumed = workspaces.resume(entry.key, confirmed)
    if (resumed) {
      material.replace('')
      onResume(resumed)
    } else {
      setRecent(workspaces.list())
    }
  }

  const handleClearResume = (entry: SnapshotMeta) => {
    if (!window.confirm(`Clear “${entry.target}” saved at ${formatTime(entry.updatedAt)}?`)) return
    workspaces.remove(entry.key)
    setRecent(workspaces.list())
  }

  const handleExtract = async () => {
    if (loading) return
    const signal = material.begin(revision)
    if (!signal) return
    setLoading(true)
    setError(null)
    setResult(null)
    setSelected(null)

    try {
      const res = await extractTargets(text, signal)
      if (material.accept(signal, res)) setResult(res)
    } catch (err) {
      if (!signal.aborted) setError(apiErrorMessage(err))
    } finally {
      if (!signal.aborted) setLoading(false)
    }
  }

  useEffect(() => {
    document.documentElement.dataset.landing = '1'
    return () => {
      delete document.documentElement.dataset.landing
      delete document.documentElement.dataset.scrolled
    }
  }, [])

  useEffect(() => {
    const el = scrollRootRef.current
    if (!el) return
    const onScroll = () => {
      if (el.scrollTop > 24) {
        document.documentElement.dataset.scrolled = '1'
      } else {
        delete document.documentElement.dataset.scrolled
      }
    }
    onScroll()
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => el.removeEventListener('scroll', onScroll)
  }, [])

  useEffect(() => {
    return () => {
      material.replace('')
    }
  }, [material])

  const handleCustomConfirm = () => {
    const title = customTitle.trim()
    if (!title) return
    const custom: TargetCandidate = {
      title,
      gloss: title,
      type: 'conclusion',
      kind: 'claim',
      decomposable: true,
      decomposeReason: 'User-defined target',
      reason: 'Custom target',
      confidence: 0.6,
      lens: customLens,
    }
    confirm(custom)
  }

  const cleanedLength = text.replace(/\s+/g, '').length

  return (
    <div ref={scrollRootRef} className="h-full overflow-y-auto overflow-x-hidden">
      <section
        id="top"
        className="landing-hero -mx-2 -mt-2 md:-mx-4 md:-mt-4"
      >
        <img
          src="/starry-dither.png"
          alt=""
          aria-hidden="true"
          className="hero-art"
        />
        <HeroPointers />
        <p className="hero-attribution pointer-events-none absolute bottom-5 left-4 z-10 md:left-6">
          After Van Gogh · The Starry Night · 1889 · Public domain
        </p>
        <div className="landing-hero-inner relative z-10 mx-auto flex max-w-6xl flex-col justify-center px-4 pb-24 pt-16 md:px-6 md:pb-28 md:pt-20">
          <div className="max-w-5xl">
            <div className="flex flex-wrap items-center gap-2">
              <span className="badge badge-accent">Beta</span>
              <span className="kicker">
                Prerequisite graph // backward planning
              </span>
            </div>
            <h1 className="hero-title mt-6">
              <span className="block">Don't start</span>
              <span className="block">at chapter one.</span>
              <span className="mt-2 block text-gold-400">
                Start from the goal.
              </span>
            </h1>
            <p className="hero-slogan mt-5">
              <span className="hero-slogan-en">
                Plan backwards.{' '}
                <span className="hero-slogan-accent">Learn forwards.</span>
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              document
                .getElementById('build')
                ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
            }
            className="hero-scroll-cue group absolute bottom-14 left-1/2 flex -translate-x-1/2 items-center gap-3 font-mono text-[9px] uppercase tracking-[0.18em] text-mist-400 transition-colors hover:text-mist-100 md:bottom-7"
          >
            <span>Scroll to build</span>
            <span className="cue-arrow text-gold-400">↓</span>
          </button>
        </div>
      </section>

      <div id="build" className="mx-auto max-w-6xl scroll-mt-24 px-3 pb-16 pt-8 md:px-5 md:pt-10">
        <p className="section-label mb-3">01 / Build your graph</p>
        <div className="flex flex-col gap-2 border-b border-ink-800 pb-4 lg:flex-row lg:items-end lg:justify-between">
          <p className="max-w-2xl text-[13px] leading-6 text-mist-300">
            Paste a paper, lecture notes, or a transcript. Pick a learning goal.
            Backward maps what you must learn first, then walks the logic back to
            the goal.
          </p>
          <p className="font-mono text-[10px] leading-5 text-mist-500 lg:text-right">
            // original language preserved · warnings under the input
          </p>
        </div>
        <StorageNotice onRetry={() => setRecent(workspaces.list())} />
        {recent.length > 0 && (
          <section aria-label="Recent workspaces" className="mt-4 max-h-64 overflow-y-auto">
            <p className="text-xs text-mist-500">Recent workspaces · Starting a target or example creates a new copy.</p>
            {recent.map(resume => (
              <div key={resume.key} className="panel mt-2 flex flex-wrap items-center gap-3 p-4">
                <div className="min-w-0 flex-1">
                  <p className="text-xs text-mist-500">{resume.version === 1 ? 'v1 backup · import a copy' : 'Continue where you left off'}</p>
                  <h2
                    className="mt-0.5 truncate text-sm font-semibold text-mist-100"
                    title={resume.target}
                  >
                    {resume.target}
                  </h2>
                  <p className="mt-1 text-xs text-mist-500">
                    {resume.graphMode} · {lensLabels[resume.lens]} · {resume.nodeCount} nodes · {formatTime(resume.updatedAt)}
                    {' · '}{resume.digest} / {resume.key.slice(-6)}
                  </p>
                </div>
                <div className="flex shrink-0 gap-2">
                  <button
                    type="button"
                    onClick={() => handleResumeClick(resume)}
                    className="btn btn-primary h-10 md:h-8"
                  >
                    {resume.version === 1 ? 'Resume' : 'Continue'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleClearResume(resume)}
                    className="btn btn-secondary h-10 md:h-8"
                  >
                    Clear
                  </button>
                </div>
              </div>
            ))}
          </section>
        )}
        <div className="mt-4 grid gap-4 lg:mt-6 lg:grid-cols-[minmax(0,1.45fr)_minmax(300px,0.75fr)] lg:gap-6">
          <section className="flex min-w-0 flex-col gap-4">
        <div className="panel p-4 md:p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3 border-b border-ink-700 pb-3">
            <div className="flex items-center gap-2">
              <span className="h-2 w-2 bg-peach-300" aria-hidden="true" />
              <span className="section-label">Material</span>
              <span className="hidden font-mono text-[9px] uppercase tracking-[0.12em] text-mist-600 sm:inline">
                // paper · blog · notes · transcript
              </span>
            </div>
            <div className="flex items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept=".md,.markdown,.txt,.pdf,text/markdown,text/plain,application/pdf"
                className="hidden"
                onChange={(e) => void handleFile(e.target.files?.[0])}
              />
              <button
                type="button"
                disabled={fileBusy}
                onClick={() => fileInputRef.current?.click()}
                className="btn btn-secondary h-10 md:h-8"
              >
                {fileBusy ? 'Reading…' : 'Upload file'}
              </button>
            </div>
          </div>
          <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-mist-500">
            {fileInfo && (
              <span className="flex min-w-0 items-center gap-2">
                <span className="truncate" title={fileInfo.name}>
                  {fileInfo.name}
                </span>
                <span className="shrink-0">
                  {fileInfo.chars.toLocaleString()} chars
                  {fileInfo.pages !== undefined ? ` · ${fileInfo.pages} pages` : ''}
                </span>
                <button
                  type="button"
                  onClick={() => replaceText('')}
                  className="btn btn-ghost h-8 shrink-0 px-2 text-xs"
                >
                  Clear
                </button>
              </span>
            )}
            <span className="text-mist-600">.md / .txt / .pdf — or drag a file in</span>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault()
              setFileDragging(true)
            }}
            onDragLeave={() => setFileDragging(false)}
            onDrop={(e) => {
              e.preventDefault()
              setFileDragging(false)
              void handleFile(e.dataTransfer.files?.[0])
            }}
            className={`rounded-lg transition-shadow ${
              fileDragging ? 'ring-2 ring-accent-400 ring-offset-2 ring-offset-ink-950' : ''
            }`}
          >
            <textarea
              value={text}
              onChange={(e) => replaceText(e.target.value)}
              maxLength={MAX_PAPER_CHARS}
              rows={10}
              aria-label="Material text"
              placeholder="Paste a paper, blog, lecture notes, or transcript — or upload .md / .txt / .pdf…"
              className="field min-h-[200px] resize-y bg-ink-950/50 font-mono text-[12px] leading-6"
            />
          </div>
          <div className="mt-1 flex items-start justify-between gap-3 text-xs text-mist-500">
            <span className="min-w-0">
              {fileInfo?.truncated && (
                <span className="text-warning-400">Truncated to {MAX_PAPER_CHARS.toLocaleString()} characters.</span>
              )}
              {fileInfo?.warning && (
                <span className="block text-warning-400">{fileInfo.warning}</span>
              )}
            </span>
            <span className="shrink-0">
              {text.length} / {MAX_PAPER_CHARS}
            </span>
          </div>
          {fileError && (
            <p className="mt-2 rounded border border-danger-400/40 bg-danger-400/10 p-2 text-xs leading-5 text-danger-400">
              {fileError}
            </p>
          )}
          {cleanedLength > 0 && cleanedLength < 800 && (
            <p className="mt-1 text-xs text-mist-500">
                Short material may only yield 1–2 layers. Add more mechanism or process detail for a deeper graph.
            </p>
          )}

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={loading || text.trim().length === 0}
              onClick={handleExtract}
              className="btn btn-primary h-11 w-full md:h-10 md:w-auto md:px-7"
            >
              {loading ? 'Extracting targets…' : 'Extract targets →'}
            </button>
          </div>

          <details className="mt-3 border-t border-ink-800 pt-3">
            <summary className="cursor-pointer text-[11px] text-mist-500">
              Advanced: arXiv figures (optional)
            </summary>
            <div className="mt-2">
              <label className="field-label text-xs text-mist-500" htmlFor="arxiv-url">
                arXiv link
              </label>
              <input
                id="arxiv-url"
                value={arxivUrl}
                onChange={(e) => setArxivUrl(e.target.value)}
                className="field mt-1 h-10"
                placeholder="https://arxiv.org/abs/1706.03762 or 1706.03762"
              />
              <p className="mt-1 text-[11px] text-mist-600">
                arXiv HTML only. If figures can't be fetched, Backward falls back to model SVGs.
              </p>
            </div>
          </details>
        </div>

        {error && (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-danger-400/40 bg-danger-400/10 p-3 text-sm text-danger-400">
            <span>Extraction failed: {error}</span>
            <button
              type="button"
              onClick={handleExtract}
              className="btn btn-sm btn-danger h-10 shrink-0 md:h-7"
            >
              Retry
            </button>
          </div>
        )}

        {result && (
          <div className="fade-in flex flex-col gap-3">
            <h2 className="text-sm font-medium text-mist-300">
              Choose a learning goal ({result.candidates.length} candidates)
            </h2>
            {(result.note || result.recommended === -1) && (
              <div className="rounded-lg border border-warning-400/40 bg-warning-400/10 p-3 text-sm leading-5 text-warning-400">
                {result.note ??
                  'These goals are atomic. Choose one to continue with an explanation.'}
              </div>
            )}
            {result.candidates.map((candidate, i) => (
              <div
                key={`${candidate.title}-${i}`}
                role="button"
                tabIndex={0}
                onClick={() => select(i)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    select(i)
                  }
                }}
                className={`panel relative w-full cursor-pointer p-4 text-left transition-colors ${
                  selected === i
                    ? 'border-accent-500'
                    : 'hover:border-ink-600'
                }`}
              >
                {i === result.recommended && (
                  <span className="badge badge-warning absolute right-3 top-3">
                    Recommended
                  </span>
                )}
                <h3 className="pr-16 text-sm font-semibold leading-5 text-mist-100">
                  {candidate.title}
                </h3>
                <p className="mt-1 line-clamp-2 text-xs leading-5 text-mist-300" title={candidate.gloss}>
                  {candidate.gloss}
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <span className="badge badge-neutral">
                    {typeLabels[candidate.type]}
                  </span>
                  <span className="badge badge-neutral">
                    {kindLabels[candidate.kind]}
                  </span>
                  <span
                    className={`badge ${
                      candidate.decomposable
                        ? 'badge-success'
                        : 'badge-neutral'
                    }`}
                  >
                    {candidate.decomposable ? 'Decomposable' : 'Atomic'}
                  </span>
                  <span className="badge badge-neutral">
                    {lensLabels[candidate.lens]}
                  </span>
                </div>
                <ExpandableText
                  text={candidate.reason}
                  lines={3}
                  className="mt-2 text-xs leading-5 text-mist-500"
                />
                <p className="mt-2 text-[11px] text-mist-500">
                  Confidence {Math.round(candidate.confidence * 100)}%
                </p>
              </div>
            ))}
            <button
              type="button"
              disabled={selected === null || !text.trim()}
              onClick={() => selected !== null && confirm(selected)}
              className="btn btn-primary mt-1 h-10 w-full md:h-8 md:w-auto"
            >
              Build the graph with this goal
            </button>
          </div>
        )}

        <details className="mt-2 rounded-lg border border-ink-700 bg-ink-900/50 px-3 py-2">
          <summary className="cursor-pointer py-1 text-xs text-mist-500">
            Custom goal
          </summary>
          <div className="mt-2 flex flex-col gap-2 md:flex-row md:items-center">
            <input
              value={customTitle}
              onChange={(e) => setCustomTitle(e.target.value)}
              maxLength={200}
              aria-label="Custom goal"
              placeholder="One sentence, e.g. How does the hippocampus consolidate new episodic memories?"
              className="field h-10 min-w-0 flex-1"
            />
            <select
              value={customLens}
              onChange={(e) => setCustomLens(e.target.value as Lens)}
              aria-label="Custom goal lens"
              className="field h-10 md:w-36"
            >
              {customLenses.map((lens) => (
                <option key={lens} value={lens}>
                  {lensLabels[lens]}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!customTitle.trim() || !text.trim()}
              onClick={handleCustomConfirm}
              className="btn btn-secondary h-10 shrink-0 md:h-8"
            >
              Use this goal
            </button>
          </div>
            </details>
          </section>

          <aside id="what-you-get" className="mt-2 lg:mt-0">
            <div className="flex flex-col gap-4 lg:sticky lg:top-4">
              <div className="panel p-5">
                <p className="section-label">// What you get</p>
                <div className="mt-4 space-y-3">
                  {[
                    ['01', 'Pick a decomposable goal', 'Three candidates, ranked by mechanism and process — not atomic facts'],
                    ['02', 'Grow the prerequisite graph', 'Every node carries a source; expand one layer whenever something is unclear'],
                    ['03', 'Derive it back', 'Check each warrant until the goal is reconstructed'],
                  ].map(([step, title, desc]) => (
                    <div key={step} className="flex gap-3 border-t border-ink-800 pt-3 first:border-t-0 first:pt-0">
                      <span className="font-pixel text-[17px] leading-none text-peach-300">
                        {step}
                      </span>
                      <div>
                        <p className="text-sm font-medium leading-5 text-mist-200">{title}</p>
                        <p className="mt-1 text-[11px] leading-5 text-mist-500">{desc}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <MiniGraphPreview />

              <CapabilityChips />
            </div>
          </aside>
        </div>

        <details
          id="examples"
          className="mt-8 border border-ink-700 bg-ink-900/40 px-3 py-2"
        >
          <summary className="cursor-pointer py-1 font-mono text-[10px] uppercase tracking-[0.14em] text-mist-500">
            // Built-in examples (no API) · {builtInExamples.length}
          </summary>
          <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
            {builtInExamples.map((example) => (
              <button
                key={example.title}
                type="button"
                onClick={() => {
                  material.replace('')
                  onLoadSample(example.graph)
                }}
                className="panel p-4 text-left transition-colors hover:border-peach-300"
              >
                <span className="badge badge-accent">{example.lensLabel}</span>
                <h3 className="mt-2 text-sm font-semibold leading-5 text-mist-100">
                  {example.title}
                </h3>
                <p className="mt-1 text-xs text-mist-500">{example.meta}</p>
              </button>
            ))}
          </div>
        </details>

        <footer className="mt-10 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-ink-700 pt-4 font-mono text-[9px] uppercase tracking-[0.16em] text-mist-600">
          <span className="text-mist-400">Backward // prerequisite graph</span>
          <span className="text-ink-600">/</span>
          <span>Plan backwards. Learn forwards.</span>
          <nav className="ml-auto flex items-center gap-4">
            <a href="#examples" className="transition-colors hover:text-peach-300">
              Examples
            </a>
            <a href="#top" className="transition-colors hover:text-peach-300">
              Top ↑
            </a>
          </nav>
        </footer>
      </div>
    </div>
  )
}