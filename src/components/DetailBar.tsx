interface DetailBarProps {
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
  onOpenDerivation: () => void
}

export default function DetailBar({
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
  onOpenDerivation,
}: DetailBarProps) {
  return (
    <div className="panel mx-auto flex w-full max-w-5xl flex-wrap items-center gap-2 rounded-2xl bg-ink-900/85 px-3 py-2 shadow-xl backdrop-blur md:flex-nowrap md:gap-4 md:px-4">
      <div className="flex items-center gap-2">
        <label className="flex h-10 cursor-pointer items-center gap-2 px-1 text-sm text-mist-300 md:h-auto md:px-0">
          <input
            type="checkbox"
            checked={onlyMainline}
            onChange={(e) => onOnlyMainlineChange(e.target.checked)}
            className="h-4 w-4 accent-accent-500"
          />
          Mainline only
        </label>
        <label
          className="flex h-10 cursor-pointer items-center gap-2 px-1 text-sm text-mist-300 md:h-auto md:px-0"
          title="Stop adding external knowledge; existing external nodes stay."
        >
          <input
            type="checkbox"
            checked={strictSource}
            onChange={(e) => onStrictSourceChange(e.target.checked)}
            className="h-4 w-4 accent-accent-500"
          />
          {strictSource ? 'Source only (no external fill)' : 'Source only'}
        </label>
        <button
          type="button"
          onClick={onOpenDerivation}
          className="btn btn-sm h-10 border-accent-600 bg-accent-500/15 text-accent-400 hover:bg-accent-500/25 md:h-7"
        >
          Derivation
        </button>
      </div>
      <div className="flex w-full items-center gap-2 md:contents">
        <button
          type="button"
          onClick={onUndo}
          disabled={!canUndo}
          className="btn btn-sm h-10 btn-secondary md:h-7"
        >
          Undo
        </button>
        <button
          type="button"
          onClick={onReset}
          className="btn btn-sm h-10 btn-secondary md:h-7"
        >
          Reset
        </button>
        <button
          type="button"
          onClick={onExport}
          disabled={!canExport}
          className="btn btn-sm h-10 btn-secondary md:h-7"
        >
          Export
        </button>
        <span className="ml-auto shrink-0 text-[11px] text-mist-500 md:text-xs">
          Understood {knownCount} · Skipped {skipCount} · Visible {visibleCount}
        </span>
      </div>
    </div>
  )
}