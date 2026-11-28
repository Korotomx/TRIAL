import { useEffect, type RefObject } from 'react'
import { swarm, swarmStats } from '../lib/swarm'
import { autoSectionPlan } from '../lib/swarmPlan'

export function useSwarmScrollReveal(
  rootRef: RefObject<HTMLElement | null>,
  selector = '[data-swarm-reveal]',
): void {
  useEffect(() => {
    const root = rootRef.current
    if (!root || typeof IntersectionObserver === 'undefined') return

    const elements = [...root.querySelectorAll<HTMLElement>(selector)]
    if (elements.length === 0) return

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue
          const el = entry.target as HTMLElement
          observer.unobserve(el)
          if (el.dataset.swarmBuilt === '1') continue
          el.dataset.swarmBuilt = '1'
          if (!swarm.isEnabled()) continue
          swarmStats.sectionBuilds += 1
          void swarm.build(autoSectionPlan(el))
        }
      },
      { root, threshold: 0.35, rootMargin: '0px 0px -8% 0px' },
    )

    elements.forEach((el) => observer.observe(el))
    return () => observer.disconnect()
  }, [rootRef, selector])
}
