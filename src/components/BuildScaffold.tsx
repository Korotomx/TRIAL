import type { RefObject } from 'react'

export interface BuildScaffoldProps {
  containerRef: RefObject<HTMLDivElement | null>
  label?: string
  cards?: number
  swarm: boolean
}

export default function BuildScaffold({
  containerRef,
  label = 'Choose a learning goal',
  cards = 3,
  swarm,
}: BuildScaffoldProps) {
  return (
    <div
      ref={containerRef}
      className={`build-scaffold ${swarm ? 'build-scaffold--swarm' : 'build-scaffold--fallback'}`}
      aria-hidden="true"
    >
      <div className="build-scaffold-frame" data-build-ruler />
      <p className="build-scaffold-label" data-build-text>
        {label}
      </p>
      {Array.from({ length: cards }, (_, index) => (
        <div
          key={index}
          className="panel build-scaffold-card"
          data-build-node
          data-build-id={`candidate-${index}`}
          style={{ ['--card-i' as string]: index }}
        >
          <div className="build-skeleton-line w-2/3" data-build-text>
            Learning goal candidate
          </div>
          <div className="build-skeleton-line w-full" />
          <div className="build-skeleton-line w-4/5" />
          <div className="mt-3 flex gap-1.5">
            <span className="build-skeleton-chip" />
            <span className="build-skeleton-chip" />
            <span className="build-skeleton-chip" />
          </div>
        </div>
      ))}
    </div>
  )
}
