import type { BuildPlan, BuildPoint, BuildRect, BuildTask } from './swarmTypes'

export function toBuildRect(rect: DOMRect): BuildRect {
  return {
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height,
  }
}

function center(rect: BuildRect): BuildPoint {
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
}

export function findScrollParent(el: Element | null): HTMLElement | null {
  let node: Element | null = el
  while (node) {
    if (node instanceof HTMLElement) {
      const style = window.getComputedStyle(node)
      if (
        (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
        node.scrollHeight > node.clientHeight
      ) {
        return node
      }
    }
    node = node.parentElement
  }
  return null
}

interface PlanOptions {
  id?: string
  label?: string
  minDurationMs?: number
}

export function planFromContainer(
  root: HTMLElement,
  opts: PlanOptions = {},
): BuildPlan {
  const tasks: BuildTask[] = []
  const rectById = new Map<string, BuildRect>()

  const nodeEls = [
    ...root.querySelectorAll<HTMLElement>('[data-build-node]'),
  ]
  nodeEls.forEach((el, index) => {
    const rect = toBuildRect(el.getBoundingClientRect())
    const id = el.dataset.buildId ?? `node-${index}`
    rectById.set(id, rect)
    tasks.push({
      id: `box-${id}`,
      kind: 'box',
      rect,
      delayMs: index * 60,
      alpha: 0.95,
    })
  })

  const edgeEls = [...root.querySelectorAll<HTMLElement>('[data-build-edge]')]
  edgeEls.forEach((el, index) => {
    const from = el.dataset.from ? rectById.get(el.dataset.from) : undefined
    const to = el.dataset.to ? rectById.get(el.dataset.to) : undefined
    if (!from || !to) return
    tasks.push({
      id: `edge-${index}`,
      kind: 'line',
      from: center(from),
      to: center(to),
      delayMs: 360 + index * 70,
      alpha: 0.85,
    })
  })

  const rulerEls = [...root.querySelectorAll<HTMLElement>('[data-build-ruler]')]
  rulerEls.forEach((el, index) => {
    tasks.push({
      id: `ruler-${index}`,
      kind: 'ruler',
      rect: toBuildRect(el.getBoundingClientRect()),
      delayMs: 220 + index * 120,
      alpha: 0.6,
    })
  })

  const textEls = [...root.querySelectorAll<HTMLElement>('[data-build-text]')]
  textEls.forEach((el, index) => {
    const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim()
    if (!text) return
    tasks.push({
      id: `text-${index}`,
      kind: 'text',
      rect: toBuildRect(el.getBoundingClientRect()),
      text,
      delayMs: 700 + index * 110,
      alpha: 0.9,
    })
  })

  if (tasks.length === 0) {
    const rect = toBuildRect(root.getBoundingClientRect())
    tasks.push({ id: 'outline', kind: 'box', rect, alpha: 0.7 })
    const children = [...root.children]
      .filter((child): child is HTMLElement => child instanceof HTMLElement)
      .slice(0, 3)
    children.forEach((child, index) => {
      tasks.push({
        id: `child-${index}`,
        kind: 'box',
        rect: toBuildRect(child.getBoundingClientRect()),
        delayMs: index * 90,
        alpha: 0.7,
      })
    })
  }

  const scrollEl = findScrollParent(root)
  return {
    id: opts.id ?? 'container',
    label: opts.label,
    tasks,
    minDurationMs: opts.minDurationMs,
    scrollEl,
    scrollTopAtCapture: scrollEl?.scrollTop ?? 0,
  }
}

export function autoSectionPlan(el: HTMLElement): BuildPlan {
  const rootRect = toBuildRect(el.getBoundingClientRect())
  const tasks: BuildTask[] = [
    {
      id: 'section-outline',
      kind: 'box',
      rect: rootRect,
      alpha: 0.6,
      wipe: false,
    },
    {
      id: 'section-ruler',
      kind: 'ruler',
      rect: { left: rootRect.left, top: rootRect.top, width: rootRect.width, height: 1 },
      delayMs: 120,
      alpha: 0.55,
    },
  ]

  const inner = [
    ...el.querySelectorAll<HTMLElement>('.panel, .btn, [data-build-node]'),
  ].slice(0, 3)
  inner.forEach((child, index) => {
    tasks.push({
      id: `section-box-${index}`,
      kind: 'box',
      rect: toBuildRect(child.getBoundingClientRect()),
      delayMs: 220 + index * 130,
      alpha: 0.75,
      wipe: false,
    })
  })

  const scrollEl = findScrollParent(el)
  return {
    id: 'section',
    tasks,
    holdMs: 700,
    priority: 'low',
    scrollEl,
    scrollTopAtCapture: scrollEl?.scrollTop ?? 0,
  }
}
