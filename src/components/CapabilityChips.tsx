import { useEffect, useRef, useState } from 'react'
import ExplainerChip from './ExplainerChip'

const CAPABILITIES = [
  {
    id: 'citation',
    label: 'Verbatim citation checks',
    explain: 'Every claim is matched back to a quoted source span.',
  },
  {
    id: 'external',
    label: 'External knowledge labelled',
    explain: 'Anything the source does not support is labelled as external.',
  },
  {
    id: 'export',
    label: 'Markdown export',
    explain: 'Download the graph and study plan as a portable Markdown outline.',
  },
]

export default function CapabilityChips() {
  const [pinned, setPinned] = useState<string | null>(null)
  const rootRef = useRef<HTMLDivElement | null>(null)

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

  return (
    <div ref={rootRef} className="flex flex-wrap gap-2">
      {CAPABILITIES.map((capability) => (
        <ExplainerChip
          key={capability.id}
          label={capability.label}
          explain={capability.explain}
          active={pinned === capability.id}
          onActivate={() =>
            setPinned((value) => (value === capability.id ? null : capability.id))
          }
          className="badge badge-neutral"
        />
      ))}
    </div>
  )
}
