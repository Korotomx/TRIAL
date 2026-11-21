import type { DetailLevel } from '../graph/visibility'

interface DetailBarProps {
  detailLevel: DetailLevel
  onDetailLevelChange: (level: DetailLevel) => void
  onlyMainline: boolean
  onOnlyMainlineChange: (value: boolean) => void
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
    <div className="panel flex items-center gap-4 px-4 py-2">
      <div className="flex overflow-hidden rounded-lg border border-ink-700">
        {levels.map(({ value, label }) => (
          <button
            key={value}
            type="button"
            onClick={() => onDetailLevelChange(value)}
            className={`btn btn-sm rounded-none ${
              detailLevel === value
                ? 'btn-primary'
                : 'btn-ghost text-mist-500'
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      <label className="flex cursor-pointer items-center gap-2 text-sm text-mist-300">
        <input
          type="checkbox"
          checked={onlyMainline}
          onChange={(e) => onOnlyMainlineChange(e.target.checked)}
          className="h-4 w-4 accent-accent-500"
        />
        只看主线
      </label>
      <button
        type="button"
        onClick={onUndo}
        disabled={!canUndo}
        className="btn btn-sm btn-secondary"
      >
        撤销
      </button>
      <button
        type="button"
        onClick={onReset}
        className="btn btn-sm btn-secondary"
      >
        重置
      </button>
      <button
        type="button"
        onClick={onExport}
        disabled={!canExport}
        className="btn btn-sm btn-secondary"
      >
        导出 Markdown
      </button>
      <span className="ml-auto text-xs text-mist-500">
        已掌握 {knownCount} · 已跳过 {skipCount} · 可见 {visibleCount}
      </span>
    </div>
  )
}