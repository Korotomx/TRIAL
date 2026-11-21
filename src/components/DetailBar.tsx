import type { DetailLevel } from '../graph/visibility'

interface DetailBarProps {
  detailLevel: DetailLevel
  onDetailLevelChange: (level: DetailLevel) => void
  onlyMainline: boolean
  onOnlyMainlineChange: (value: boolean) => void
  strictSource: boolean
  onStrictSourceChange: (value: boolean) => void
  knownCount: number
  skipCount: number
  visibleCount: number
  canUndo: boolean
  onUndo: () => void
  onReset: () => void
  canExport: boolean
  onExport: () => void
}

const levels: { value: DetailLevel; label: string }[] = [
  { value: 'overview', label: '概览' },
  { value: 'standard', label: '标准' },
  { value: 'deep', label: '深入' },
]

export default function DetailBar({
  detailLevel,
  onDetailLevelChange,
  onlyMainline,
  onOnlyMainlineChange,
  strictSource,
  onStrictSourceChange,
  knownCount,
  skipCount,
  visibleCount,
  canUndo,
  onUndo,
  onReset,
  canExport,
  onExport,
}: DetailBarProps) {
  return (
    <div className="panel flex flex-wrap items-center gap-2 px-3 py-2 md:flex-nowrap md:gap-4 md:px-4">
      <div className="flex overflow-hidden rounded-lg border border-ink-700">
        {levels.map(({ value, label }) => (
          <button
            key={value}
            type="button"
            onClick={() => onDetailLevelChange(value)}
            className={`btn btn-sm h-10 rounded-none md:h-7 ${
              detailLevel === value
                ? 'btn-primary'
                : 'btn-ghost text-mist-500'
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      <label className="flex h-10 cursor-pointer items-center gap-2 px-1 text-sm text-mist-300 md:h-auto md:px-0">
        <input
          type="checkbox"
          checked={onlyMainline}
          onChange={(e) => onOnlyMainlineChange(e.target.checked)}
          className="h-4 w-4 accent-accent-500"
        />
        只看主线
      </label>
      <label
        className="flex h-10 cursor-pointer items-center gap-2 px-1 text-sm text-mist-300 md:h-auto md:px-0"
        title="打开后不再补外部知识，已有外部节点保留"
      >
        <input
          type="checkbox"
          checked={strictSource}
          onChange={(e) => onStrictSourceChange(e.target.checked)}
          className="h-4 w-4 accent-accent-500"
        />
        {strictSource ? '仅原文（不补外部知识）' : '仅原文'}
      </label>
      <div className="flex w-full flex-wrap items-center gap-2 md:contents">
        <button
          type="button"
          onClick={onUndo}
          disabled={!canUndo}
          className="btn btn-sm h-10 btn-secondary md:h-7"
        >
          撤销
        </button>
        <button
          type="button"
          onClick={onReset}
          className="btn btn-sm h-10 btn-secondary md:h-7"
        >
          重置
        </button>
        <button
          type="button"
          onClick={onExport}
          disabled={!canExport}
          className="btn btn-sm h-10 btn-secondary md:h-7"
        >
          导出 Markdown
        </button>
        <span className="ml-auto text-xs text-mist-500">
          已掌握 {knownCount} · 已跳过 {skipCount} · 可见 {visibleCount}
        </span>
      </div>
    </div>
  )
}