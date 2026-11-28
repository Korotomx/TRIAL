import { useEffect, useRef, useState } from 'react'
import ExplainerChip from './ExplainerChip'

type NodeId = 'goal' | 'qkv' | 'softmax' | 'head' | 'dot' | 'norm'

interface MiniNode {
  id: NodeId
  label: string
  explain: string
  x: number
  y: number
  width: number
  tier: 'goal' | 'core' | 'detail'
}

const NODES: MiniNode[] = [
  {
    id: 'goal',
    label: 'GOAL: understand self-attention',
    explain: 'The anchor. Everything below is a prerequisite you secure before this.',
    x: 50,
    y: 13,
    width: 88,
    tier: 'goal',
  },
  {
    id: 'qkv',
    label: 'Q / K / V',
    explain: 'Queries, keys, values — the three projections each token produces.',
    x: 19,
    y: 44,
    width: 29,
    tier: 'core',
  },
  {
    id: 'softmax',
    label: 'softmax',
    explain: 'Turns raw similarity scores into attention weights that sum to one.',
    x: 50,
    y: 44,
    width: 29,
    tier: 'core',
  },
  {
    id: 'head',
    label: 'multi-head',
    explain: 'Runs several attention heads in parallel, then concatenates them.',
    x: 81,
    y: 44,
    width: 29,
    tier: 'core',
  },
  {
    id: 'dot',
    label: 'dot product',
    explain: 'Scores how much each query matches each key.',
    x: 33,
    y: 75,
    width: 38,
    tier: 'detail',
  },
  {
    id: 'norm',
    label: 'normalize',
    explain: 'Scales the result so training stays stable across layers.',
    x: 67,
    y: 75,
    width: 38,
    tier: 'detail',
  },
]

const EDGES: Array<[NodeId, NodeId]> = [
  ['goal', 'qkv'],
  ['goal', 'softmax'],
  ['goal', 'head'],
  ['qkv', 'dot'],
  ['softmax', 'dot'],
  ['head', 'norm'],
  ['dot', 'norm'],
]

const PREVIEW_EXPLAIN =
  'A miniature of the live graph. The real map grows node by node, each with its source.'

const byId = (id: NodeId) => NODES.find((node) => node.id === id)

export default function MiniGraphPreview() {
  const [pinned, setPinned] = useState<string | null>(null)
  const [run, setRun] = useState(0)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const el = stageRef.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setRun((value) => value + 1)
          observer.disconnect()
        }
      },
      { threshold: 0.4 },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPinned(null)
    }
    const onDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setPinned(null)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onDown)
    }
  }, [])

  const active = pinned === 'preview' ? PREVIEW_EXPLAIN : pinned ? byId(pinned as NodeId)?.explain : null

  return (
    <div ref={rootRef} className="panel p-4">
      <div className="flex items-center justify-between gap-2">
        <p className="section-label">// A graph, not an article</p>
        <ExplainerChip
          label="Preview"
          explain={PREVIEW_EXPLAIN}
          active={pinned === 'preview'}
          onActivate={() => {
            setPinned((value) => (value === 'preview' ? null : 'preview'))
            setRun((value) => value + 1)
          }}
          className="badge badge-neutral"
        />
      </div>

      <div
        ref={stageRef}
        className="mini-graph mt-3"
        data-swarm-zone="allow"
        aria-label="Preview of the prerequisite graph"
      >
        <div key={run} className="mini-graph-run">
          <svg
            className="mini-graph-edges"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            {EDGES.map(([from, to], index) => {
              const a = byId(from)
              const b = byId(to)
              if (!a || !b) return null
              const sameRow = Math.abs(a.y - b.y) < 2
              const x1 = sameRow ? a.x + a.width / 2 - 1 : a.x
              const x2 = sameRow ? b.x - b.width / 2 + 1 : b.x
              const y1 = sameRow ? a.y : a.y + (a.id === 'goal' ? 9 : 6)
              const y2 = sameRow ? b.y : b.y - 6
              return (
                <line
                  key={`${from}-${to}`}
                  className="mini-edge"
                  style={{ '--edge-i': index } as React.CSSProperties}
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                />
              )
            })}
          </svg>
          {NODES.map((node, index) => (
            <ExplainerChip
              key={node.id}
              label={node.label}
              explain={node.explain}
              active={pinned === node.id}
              onActivate={() =>
                setPinned((value) => (value === node.id ? null : node.id))
              }
              className={`mini-node mini-node--${node.tier}`}
              style={{
                left: `${node.x}%`,
                top: `${node.y}%`,
                width: `${node.width}%`,
                ['--node-i' as string]: index,
              }}
            />
          ))}
        </div>
      </div>

      <p className="mini-explain" role="status">
        {active ?? 'Hover a node to see what it means. Click to keep it here.'}
      </p>
      <p className="mt-1 text-xs leading-5 text-mist-500">
        The graph is the interface. The real work is deciding where to stop.
      </p>
    </div>
  )
}
