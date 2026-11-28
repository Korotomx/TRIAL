import { useState, type CSSProperties, type ReactNode } from 'react'

export interface ExplainerChipProps {
  label: string
  explain: string
  active: boolean
  onActivate: () => void
  className?: string
  style?: CSSProperties
  children?: ReactNode
}

export default function ExplainerChip({
  label,
  explain,
  active,
  onActivate,
  className = '',
  style,
  children,
}: ExplainerChipProps) {
  const [hovering, setHovering] = useState(false)
  const open = hovering || active

  return (
    <button
      type="button"
      className={`explainer-chip ${className}`}
      style={style}
      aria-expanded={active}
      onClick={onActivate}
      onMouseEnter={() => setHovering(true)}
      onMouseLeave={() => setHovering(false)}
      onFocus={() => setHovering(true)}
      onBlur={() => setHovering(false)}
    >
      {children ?? label}
      <span className={`explainer-tip ${open ? 'is-open' : ''}`} role="tooltip">
        {explain}
      </span>
    </button>
  )
}
