import { useEffect, useMemo, useState } from 'react'
import type { FigureRef, GraphNode, MicroData } from '../types/graph'

interface MicroDiagramProps {
  node: GraphNode
  figures?: FigureRef[]
  compact?: boolean
  onPickFigure?: () => void
}

function sanitizeSvg(svg: string): string {
  return svg
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*')/gi, '')
    .replace(/(href|xlink:href)\s*=\s*("[^"]*"|'[^']*')/gi, (m, attr, value) => {
      const url = value.slice(1, -1)
      return /^https?:/i.test(url) ? `${attr}="#"` : m
    })
}

function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(sanitizeSvg(svg))}`
}

function templateBullets(node: GraphNode): string[] {
  const bullets = node.micro?.bullets?.filter(Boolean) ?? []
  if (bullets.length > 0) return bullets.slice(0, 3)
  const fallback = [node.oneLine, node.whyNeeded].filter(Boolean)
  return fallback.slice(0, 3)
}

function TemplateDiagram({ node }: { node: GraphNode }) {
  const bullets = templateBullets(node)
  const type = node.type

  if (type === 'definition') {
    return (
      <div className="rounded-md border border-ink-700 bg-ink-850/80 p-2.5">
        <p className="text-[10px] uppercase tracking-wide text-mist-600">Definition card</p>
        <p className="mt-1 text-xs font-semibold leading-5 text-mist-100">
          {node.title}
        </p>
        <p className="mt-1 text-[11px] leading-4 text-mist-400">{node.oneLine}</p>
        {node.source?.section && (
          <p className="mt-1 text-[10px] text-mist-600">{node.source.section}</p>
        )}
      </div>
    )
  }

  if (type === 'skill') {
    return (
      <div className="rounded-md border border-ink-700 bg-ink-850/80 p-2.5">
        <p className="text-[10px] uppercase tracking-wide text-mist-600">Process strip</p>
        <div className="mt-2 flex items-center gap-1">
          {['Input', 'Do', 'Output'].map((label, i) => (
            <div key={label} className="flex min-w-0 flex-1 items-center gap-1">
              <span className="flex h-6 min-w-6 items-center justify-center rounded bg-info-400/10 px-1 text-[9px] text-info-400">
                {label}
              </span>
              {i < 2 && <span className="text-[10px] text-mist-600">→</span>}
            </div>
          ))}
        </div>
        <p className="mt-2 line-clamp-2 text-[11px] leading-4 text-mist-400">
          {bullets[0] ?? node.oneLine}
        </p>
      </div>
    )
  }

  if (type === 'evidence') {
    const quote = node.source?.quote ?? node.oneLine
    return (
      <div className="rounded-md border border-ink-700 bg-ink-850/80 p-2.5">
        <p className="text-[10px] uppercase tracking-wide text-mist-600">Evidence card</p>
        <p className="mt-1 line-clamp-3 text-[11px] italic leading-4 text-mist-300">
          “{quote}”
        </p>
        <div className="mt-2 h-1 overflow-hidden rounded-full bg-ink-700">
          <div
            className="h-full rounded-full bg-success-400"
            style={{ width: `${Math.round(node.confidence * 100)}%` }}
          />
        </div>
      </div>
    )
  }

  return (
    <div className="rounded-md border border-ink-700 bg-ink-850/80 p-2.5">
      <p className="text-[10px] uppercase tracking-wide text-mist-600">Concept card</p>
      <p className="mt-1 text-xs font-semibold leading-5 text-mist-100">{node.title}</p>
      <div className="mt-2 space-y-1">
        {bullets.map((b) => (
          <p key={b} className="flex gap-1.5 text-[11px] leading-4 text-mist-400">
            <span className="mt-1 h-1 w-1 shrink-0 rounded-full bg-accent-400" />
            {b}
          </p>
        ))}
      </div>
    </div>
  )
}

export default function MicroDiagram({
  node, figures = [], compact = false, onPickFigure,
}: MicroDiagramProps) {
  const [imgFailed, setImgFailed] = useState(false)
  const micro: MicroData | undefined = node.micro
  const figure = useMemo(() => {
    if (!micro || micro.kind !== 'figure') return undefined
    return figures.find((f) => f.id === micro.figureId)
  }, [figures, micro])

  useEffect(() => {
    setImgFailed(false)
  }, [figure?.url])

  const figureIndex = figure ? figures.findIndex((f) => f.id === figure.id) + 1 : 0
  const caption = micro?.caption
  const bullets = micro?.bullets ?? []

  const body = (() => {
    if (figure && !imgFailed) {
      return (
        <figure className="overflow-hidden rounded-md border border-ink-700 bg-ink-950">
          <img
            src={figure.url}
            alt={figure.caption || node.title}
            loading="lazy"
            className="max-h-44 w-full object-contain"
            onError={() => setImgFailed(true)}
          />
          {figure.caption && (
            <figcaption className="border-t border-ink-800 px-2 py-1 text-[10px] leading-4 text-mist-500">
              {figure.caption}
            </figcaption>
          )}
        </figure>
      )
    }
    if (micro?.kind === 'svg' && micro.svg) {
      return (
        <img
          src={svgDataUrl(micro.svg)}
          alt={micro.caption || node.title}
          className="max-h-40 w-full rounded-md border border-ink-700 bg-ink-950 object-contain"
        />
      )
    }
    return <TemplateDiagram node={node} />
  })()

  return (
    <div className={`rounded-lg ${compact ? 'p-2' : 'p-0'}`}>
      <div className="flex items-center justify-between gap-2">
        <span className="badge badge-neutral text-[10px]">Diagram</span>
        {figure && (
          <span className="truncate text-[10px] text-mist-600">
            arXiv · Figure {figureIndex}
          </span>
        )}
        {onPickFigure && (
          <button
            type="button"
            onClick={onPickFigure}
            className="btn btn-ghost h-7 shrink-0 px-2 text-[11px]"
          >
            Change
          </button>
        )}
      </div>
      <div className="mt-2">{body}</div>
      {caption && (
        <p className="mt-2 text-[11px] leading-4 text-mist-300">{caption}</p>
      )}
      {bullets.length > 0 && (
        <ul className="mt-1.5 space-y-1">
          {bullets.map((b) => (
            <li key={b} className="flex gap-1.5 text-[11px] leading-4 text-mist-400">
              <span className="mt-1 h-1 w-1 shrink-0 rounded-full bg-info-400" />
              {b}
            </li>
          ))}
        </ul>
      )}
      {!micro && (
        <p className="mt-2 text-[10px] leading-4 text-mist-600">
          No model diagram yet; using the node-type template.
        </p>
      )}
    </div>
  )
}
