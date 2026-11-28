import type { RefObject } from 'react'

export interface GraphBuildScaffoldProps {
  containerRef: RefObject<HTMLDivElement | null>
  label?: string
}

const CHILDREN = [
  { id: 'child-1', left: '22%' },
  { id: 'child-2', left: '50%' },
  { id: 'child-3', left: '78%' },
]

export default function GraphBuildScaffold({
  containerRef,
  label = 'Drawing the prerequisite tree…',
}: GraphBuildScaffoldProps) {
  return (
    <div ref={containerRef} className="graph-build-scaffold" aria-hidden="true">
      <p className="graph-build-caption" data-build-text>
        {label}
      </p>
      <div
        className="graph-scaffold-node is-goal"
        data-build-node
        data-build-id="goal"
        style={{ left: '50%', top: '20%', transform: 'translateX(-50%)', width: '30%' }}
      >
        <span data-build-text>GOAL</span>
      </div>
      {CHILDREN.map((child, index) => (
        <div
          key={child.id}
          className="graph-scaffold-node"
          data-build-node
          data-build-id={child.id}
          style={{
            left: child.left,
            top: '58%',
            transform: 'translateX(-50%)',
            width: '24%',
            animationDelay: `${index * 120}ms`,
          }}
        >
          <span data-build-text>prerequisite</span>
        </div>
      ))}
      {CHILDREN.map((child) => (
        <div
          key={`edge-${child.id}`}
          className="graph-scaffold-edge"
          data-build-edge
          data-from="goal"
          data-to={child.id}
        />
      ))}
    </div>
  )
}
