import { useState } from 'react'
import {
  apiErrorMessage,
  extractTargets,
  type TargetCandidate,
  type TargetsResponse,
  type TargetType,
} from '../lib/api'
import { defaultPaperText } from '../lib/paperText'
import type { Lens } from '../types/graph'

const MAX_PAPER_CHARS = 40_000

const typeLabels: Record<TargetType, string> = {
  conclusion: '结论',
  method: '方法',
  concept: '概念',
  section: '章节',
}

const lensLabels: Record<Lens, string> = {
  argument: '论证视角',
  concept: '概念先修',
  method: '方法视角',
  chronology: '时间视角',
  theme: '主题视角',
  critique: '批判视角',
}

interface TargetPickerProps {
  onConfirm: (candidate: TargetCandidate, paperText: string) => void
  onLoadSample: () => void
}

export default function TargetPicker({ onConfirm, onLoadSample }: TargetPickerProps) {
  const [text, setText] = useState(defaultPaperText)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<TargetsResponse | null>(null)
  const [selected, setSelected] = useState<number | null>(null)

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

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex max-w-3xl flex-col gap-5 py-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-100">
            先修 Prereq
          </h1>
          <p className="mt-2 text-sm leading-6 text-slate-400">
            粘贴论文文本，选择一个学习目标，Prereq 会从目标倒推出「先学什么」的先修知识图谱。
          </p>
        </div>

        <div>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={MAX_PAPER_CHARS}
            rows={10}
            aria-label="论文文本"
            placeholder="粘贴论文全文或关键章节…"
            className="w-full resize-y rounded-xl border border-slate-700 bg-slate-900 p-4 text-sm leading-6 text-slate-200 outline-none placeholder:text-slate-600 focus:border-sky-600"
          />
          <p className="mt-1 text-right text-xs text-slate-500">
            {text.length} / {MAX_PAPER_CHARS}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={loading || text.trim().length === 0}
            onClick={handleExtract}
            className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {loading ? '正在提取目标…' : '提取目标'}
          </button>
          <button
            type="button"
            onClick={onLoadSample}
            className="rounded-lg border border-slate-600 px-4 py-2 text-sm text-slate-300 hover:bg-slate-800"
          >
            先看示例图
          </button>
        </div>

        {error && (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-red-900 bg-red-950/40 p-3 text-sm text-red-300">
            <span>提取失败：{error}</span>
            <button
              type="button"
              onClick={handleExtract}
              className="shrink-0 rounded border border-red-800 px-3 py-1 text-xs text-red-200 hover:bg-red-900/40"
            >
              重试
            </button>
          </div>
        )}

        {result && (
          <div className="flex flex-col gap-3">
            <h2 className="text-sm font-medium text-slate-300">
              选一个学习目标（{result.candidates.length} 个候选）
            </h2>
            {result.candidates.map((candidate, i) => (
              <button
                key={`${candidate.title}-${i}`}
                type="button"
                onClick={() => setSelected(i)}
                className={`relative w-full rounded-xl border p-4 text-left transition-colors ${
                  selected === i
                    ? 'border-sky-500 bg-sky-950/30'
                    : 'border-slate-800 bg-slate-900/60 hover:border-slate-600'
                }`}
              >
                {i === result.recommended && (
                  <span className="absolute right-3 top-3 rounded border border-amber-600/40 bg-amber-500/15 px-2 py-0.5 text-[11px] text-amber-300">
                    推荐
                  </span>
                )}
                <h3 className="pr-16 text-sm font-semibold leading-5 text-slate-100">
                  {candidate.title}
                </h3>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <span className="rounded bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300">
                    {typeLabels[candidate.type]}
                  </span>
                  <span className="rounded bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300">
                    {lensLabels[candidate.lens]}
                  </span>
                </div>
                <p className="mt-2 line-clamp-3 text-xs leading-5 text-slate-400">
                  {candidate.reason}
                </p>
                <p className="mt-2 text-[11px] text-slate-500">
                  置信度 {Math.round(candidate.confidence * 100)}%
                </p>
              </button>
            ))}
            <button
              type="button"
              disabled={selected === null}
              onClick={() => {
                if (selected !== null) onConfirm(result.candidates[selected], text)
              }}
              className="mt-1 rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              用这个目标生成图
            </button>
          </div>
        )}
      </div>
    </div>
  )
}