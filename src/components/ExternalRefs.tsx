import type { ExternalSource } from '../types/graph'

const kindLabels: Record<ExternalSource['kind'], string> = {
  paper: 'Paper',
  blog: 'Blog',
  textbook: 'Textbook',
  docs: 'Docs',
}

const trustLabels: Record<ExternalSource['trust'], string> = {
  high: 'High trust',
  medium: 'Medium trust',
  low: 'Low trust',
}

const trustClasses: Record<ExternalSource['trust'], string> = {
  high: 'badge-success',
  medium: 'badge-warning',
  low: 'badge-neutral',
}

export default function ExternalRefs({
  sources,
}: {
  sources: ExternalSource[]
}) {
  if (sources.length === 0) return null
  return (
    <div>
      <ul className="space-y-2">
        {sources.map((source, index) => {
          const dead = source.reachable === false
          return (
            <li
              key={`${source.url}-${index}`}
              className={`rounded-lg border p-2 ${
                dead
                  ? 'border-danger-400/40 bg-danger-400/5'
                  : 'border-ink-700 bg-ink-900/60'
              }`}
            >
              <a
                href={source.url}
                target="_blank"
                rel="noopener noreferrer"
                className={`break-words text-xs font-medium underline decoration-ink-600 underline-offset-2 hover:decoration-current ${
                  dead ? 'text-danger-400' : 'text-info-400'
                }`}
              >
                {source.title}
              </a>
              <div className="mt-1 flex flex-wrap items-center gap-1">
                <span className="badge badge-neutral">
                  {kindLabels[source.kind]}
                </span>
                <span className={`badge ${trustClasses[source.trust]}`}>
                  {trustLabels[source.trust]}
                </span>
                {dead && <span className="badge badge-danger">May be unreachable</span>}
              </div>
              {source.trustReason && (
                <p className="mt-1 break-words text-[11px] leading-4 text-mist-500">
                  {source.trustReason}
                </p>
              )}
            </li>
          )
        })}
      </ul>
      <p className="mt-1.5 text-[11px] leading-4 text-mist-500">
External reference · unverified, may be unreachable
      </p>
    </div>
  )
}