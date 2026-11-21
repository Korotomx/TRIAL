import { useLayoutEffect, useRef, useState } from 'react'

interface ExpandableTextProps {
  text: string
  lines?: number
  className?: string
}

export default function ExpandableText({
  text,
  lines = 3,
  className = '',
}: ExpandableTextProps) {
  const ref = useRef<HTMLParagraphElement>(null)
  const [expanded, setExpanded] = useState(false)
  const [overflow, setOverflow] = useState(false)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el || expanded) return
    setOverflow(el.scrollHeight > el.clientHeight + 1)
  }, [text, lines, expanded])

  return (
    <div>
      <p
        ref={ref}
        className={`break-words ${className}`}
        style={
          expanded
            ? undefined
            : {
                display: '-webkit-box',
                WebkitBoxOrient: 'vertical',
                WebkitLineClamp: lines,
                overflow: 'hidden',
              }
        }
      >
        {text}
      </p>
      {overflow && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="btn btn-ghost mt-1 h-10 px-2 text-xs text-accent-400 md:h-7"
        >
          {expanded ? 'Collapse' : 'Expand'}
        </button>
      )}
    </div>
  )
}
