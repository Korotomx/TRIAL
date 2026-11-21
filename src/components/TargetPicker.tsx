import { useState } from 'react'
import {
  apiErrorMessage,
  extractTargets,
  type TargetCandidate,
  type TargetsResponse,
  type TargetKind,
  type TargetType,
} from '../lib/api'
import { defaultPaperText } from '../lib/paperText'
import { sampleGraph } from '../graph/sample'
import { encoderSample } from '../graph/encoderSample'
import type { GraphData, Lens } from '../types/graph'
import {
  latestSnapshot,
  loadSnapshot,
  removeSnapshot,
  type PrereqSnapshot,
  type SnapshotMeta,
} from '../lib/persistence'
import ExpandableText from './ExpandableText'

const MAX_PAPER_CHARS = 40_000

const typeLabels: Record<TargetType, string> = {
  conclusion: '结论',
  method: '方法',
  concept: '概念',
  section: '章节',
}

const kindLabels: Record<TargetKind, string> = {
  mechanism: '机制',
  claim: '主张',
  comparison: '对比',
  definition: '定义',
  fact: '事实',
  phenomenon: '现象',
  question: '问题',
}

const lensLabels: Record<Lens, string> = {
  argument: '论证视角',
  concept: '概念先修',
  method: '方法视角',
  chronology: '时间视角',
  theme: '主题视角',
  critique: '批判视角',
}

const customLenses: Lens[] = ['concept', 'argument', 'method', 'critique']

interface TargetPickerProps {
  onConfirm: (
    candidate: TargetCandidate,
    paperText: string,
    candidates: TargetCandidate[],
    index: number,
  ) => void
  onLoadSample: (graph: GraphData) => void
  onResume: (snapshot: PrereqSnapshot) => void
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
    lensLabel: '概念视角',
    title: 'self-attention 替代 recurrence',
    meta: `${sampleGraph.nodes.length} 节点 · 无需 API`,
    graph: sampleGraph,
  },
  {
    lensLabel: '方法视角',
    title: '复现 Transformer 编码器层',
    meta: `${encoderSample.nodes.length} 节点 · 无需 API`,
    graph: encoderSample,
  },
]

export default function TargetPicker({
  onConfirm,
  onLoadSample,
  onResume,
}: TargetPickerProps) {
  const [text, setText] = useState(defaultPaperText)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<TargetsResponse | null>(null)
  const [selected, setSelected] = useState<number | null>(null)
  const [customTitle, setCustomTitle] = useState('')
  const [customLens, setCustomLens] = useState<Lens>('concept')
  const [resume, setResume] = useState<SnapshotMeta | null>(() =>
    latestSnapshot(),
  )

  const handleResumeClick = () => {
    if (!resume) return
    const snapshot = loadSnapshot(resume.key)
    if (snapshot) {
      onResume(snapshot)
    } else {
      setResume(latestSnapshot())
    }
  }

  const handleClearResume = () => {
    if (!resume) return
    removeSnapshot(resume.key)
    setResume(latestSnapshot())
  }

  const handleExtract = async () => {
    setLoading(true)
    setError(null)
    setResult(null)
    setSelected(null)
    try {
      const res = await extractTargets(text)
      setResult(res)
    } catch (err) {
      setError(apiErrorMessage(err))
    } finally {
      setLoading(false)
    }
  }

  const handleCustomConfirm = () => {
    const title = customTitle.trim()
    if (!title) return
    const custom: TargetCandidate = {
      title,
      gloss: title,
      type: 'conclusion',
      kind: 'claim',
      decomposable: true,
      decomposeReason: '用户自定义目标',
      reason: '自定义目标',
      confidence: 0.6,
      lens: customLens,
    }
    const candidates = [...(result?.candidates ?? []), custom]
    onConfirm(custom, text, candidates, candidates.length - 1)
  }

  const cleanedLength = text.replace(/\s+/g, '').length

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex max-w-3xl flex-col gap-4 py-2 md:gap-5 md:py-6">
        {resume && (
          <div className="panel flex flex-wrap items-center gap-3 p-4">
            <div className="min-w-0 flex-1">
              <p className="text-xs text-mist-500">继续上次</p>
              <h2
                className="mt-0.5 truncate text-sm font-semibold text-mist-100"
                title={resume.target}
              >
                {resume.target}
              </h2>
              <p className="mt-1 text-xs text-mist-500">
                {resume.nodeCount} 个节点 · 更新于 {formatTime(resume.updatedAt)}
              </p>
            </div>
            <div className="flex shrink-0 gap-2">
              <button
                type="button"
                onClick={handleResumeClick}
                className="btn btn-primary h-10 md:h-8"
              >
                继续
              </button>
              <button
                type="button"
                onClick={handleClearResume}
                className="btn btn-secondary h-10 md:h-8"
              >
                清除
              </button>
            </div>
          </div>
        )}
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-mist-100">
            先修 Prereq
          </h1>
          <p className="mt-2 text-sm leading-6 text-mist-500">
            粘贴材料文本（论文、博客、讲义、视频文字稿都可以），选择一个学习目标，Prereq 会从目标倒推出「先学什么」的先修知识图谱。
          </p>
        </div>

        <div>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={MAX_PAPER_CHARS}
            rows={10}
            aria-label="材料文本"
            placeholder="粘贴论文、博客、讲义或视频文字稿…"
            className="field h-40 resize-y leading-6 md:h-auto"
          />
          <p className="mt-1 text-right text-xs text-mist-500">
            {text.length} / {MAX_PAPER_CHARS}
          </p>
          {cleanedLength > 0 && cleanedLength < 800 && (
            <p className="mt-1 text-xs text-mist-500">
              材料较短，可能只能拆出 1–2 层；补充摘要、机制或过程段落会更稳。
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={loading || text.trim().length === 0}
            onClick={handleExtract}
            className="btn btn-primary h-10 w-full md:h-8 md:w-auto"
          >
            {loading ? '正在提取目标…' : '提取目标'}
          </button>
        </div>

        {error && (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-danger-400/40 bg-danger-400/10 p-3 text-sm text-danger-400">
            <span>提取失败：{error}</span>
            <button
              type="button"
              onClick={handleExtract}
              className="btn btn-sm btn-danger h-10 shrink-0 md:h-7"
            >
              重试
            </button>
          </div>
        )}

        {result && (
          <div className="flex flex-col gap-3">
            <h2 className="text-sm font-medium text-mist-300">
              选一个学习目标（{result.candidates.length} 个候选）
            </h2>
            {result.recommended === -1 && (
              <div className="rounded-lg border border-warning-400/40 bg-warning-400/10 p-3 text-sm leading-5 text-warning-400">
                {result.note ??
                  '材料目前更像事实陈述；补充机制/过程/因果段落，或自定义一个可拆的目标。'}
              </div>
            )}
            {result.candidates.map((candidate, i) => (
              <div
                key={`${candidate.title}-${i}`}
                role="button"
                tabIndex={0}
                onClick={() => setSelected(i)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    setSelected(i)
                  }
                }}
                className={`panel relative w-full cursor-pointer p-4 text-left transition-colors ${
                  selected === i
                    ? 'border-accent-500'
                    : 'hover:border-ink-600'
                }`}
              >
                {i === result.recommended && candidate.decomposable && (
                  <span className="badge badge-warning absolute right-3 top-3">
                    推荐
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
                    {candidate.decomposable ? '可拆' : '原子'}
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
                  置信度 {Math.round(candidate.confidence * 100)}%
                </p>
              </div>
            ))}
            <button
              type="button"
              disabled={selected === null}
              onClick={() => {
                if (selected !== null) {
                  onConfirm(
                    result.candidates[selected],
                    text,
                    result.candidates,
                    selected,
                  )
                }
              }}
              className="btn btn-primary mt-1 h-10 w-full md:h-8 md:w-auto"
            >
              用这个目标生成图
            </button>
          </div>
        )}

        <details className="mt-2 rounded-lg border border-ink-700 bg-ink-900/50 px-3 py-2">
          <summary className="cursor-pointer py-1 text-xs text-mist-500">
            自定义目标
          </summary>
          <div className="mt-2 flex flex-col gap-2 md:flex-row md:items-center">
            <input
              value={customTitle}
              onChange={(e) => setCustomTitle(e.target.value)}
              maxLength={200}
              aria-label="自定义目标"
              placeholder="输入一句话目标，例如：海马体如何巩固新情景记忆"
              className="field h-10 min-w-0 flex-1"
            />
            <select
              value={customLens}
              onChange={(e) => setCustomLens(e.target.value as Lens)}
              aria-label="自定义目标视角"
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
              disabled={customTitle.trim().length === 0}
              onClick={handleCustomConfirm}
              className="btn btn-secondary h-10 shrink-0 md:h-8"
            >
              用这个目标
            </button>
          </div>
        </details>

        <details className="mt-2 rounded-lg border border-ink-700 bg-ink-900/50 px-3 py-2">
          <summary className="cursor-pointer py-1 text-xs text-mist-500">
            内置示例（无需 API）· {builtInExamples.length} 个
          </summary>
          <div className="mt-2 grid grid-cols-1 gap-3 md:grid-cols-2">
            {builtInExamples.map((example) => (
              <button
                key={example.title}
                type="button"
                onClick={() => onLoadSample(example.graph)}
                className="panel p-4 text-left transition-colors hover:border-accent-500"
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
      </div>
    </div>
  )
}