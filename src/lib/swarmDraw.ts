import { polylineLength, samplePolyline, clamp01 } from './swarmSchedule'
import type { BuildPoint, BuildRect, ScheduledTask } from './swarmTypes'

const INK = '#0b0a08'
const PAPER = '#f3ede2'
const GOLD = '#e6c45a'

function strokePartialPolyline(
  ctx: CanvasRenderingContext2D,
  path: BuildPoint[],
  progress: number,
): void {
  if (path.length < 2 || progress <= 0) return
  const target = clamp01(progress) * polylineLength(path)
  ctx.beginPath()
  ctx.moveTo(path[0].x, path[0].y)
  let walked = 0
  for (let i = 1; i < path.length; i += 1) {
    const a = path[i - 1]
    const b = path[i]
    const segment = Math.hypot(b.x - a.x, b.y - a.y)
    if (walked + segment <= target) {
      ctx.lineTo(b.x, b.y)
      walked += segment
      continue
    }
    const t = segment === 0 ? 0 : (target - walked) / segment
    ctx.lineTo(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t)
    break
  }
  ctx.stroke()
}

export function drawScheduledTask(
  ctx: CanvasRenderingContext2D,
  task: ScheduledTask,
  nowMs: number,
  offsetY: number,
  baseAlpha: number,
  color: string,
): void {
  if (nowMs < task.startMs) return
  const progress = clamp01((nowMs - task.startMs) / (task.endMs - task.startMs))
  const alpha = baseAlpha * (task.alpha ?? 1)
  if (alpha <= 0.01) return

  const path = task.path.map((p) => ({ x: p.x, y: p.y + offsetY }))
  ctx.save()
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  if (task.kind === 'box') {
    const rect = task.rect
    if (rect && task.wipe !== false) {
      // Wipe the real content underneath: the swarm rebuilds it from blank.
      ctx.globalAlpha = alpha * 0.92 * Math.min(1, progress * 2.4)
      ctx.fillStyle = INK
      ctx.fillRect(rect.left, rect.top + offsetY, rect.width, rect.height)
    }
    ctx.globalAlpha = alpha * 0.6
    ctx.strokeStyle = INK
    ctx.lineWidth = 5
    strokePartialPolyline(ctx, path, progress)
    ctx.globalAlpha = alpha
    ctx.strokeStyle = color
    ctx.lineWidth = 2
    ctx.shadowColor = color
    ctx.shadowBlur = 7
    strokePartialPolyline(ctx, path, progress)
    ctx.shadowBlur = 0
    if (progress >= 1) {
      ctx.fillStyle = color
      ctx.globalAlpha = alpha * 0.95
      for (const p of path.slice(0, -1)) ctx.fillRect(p.x - 2, p.y - 2, 4, 4)
      if (rect && rect.width > 40 && rect.height > 24) {
        ctx.globalAlpha = alpha * 0.7
        ctx.fillStyle = GOLD
        ctx.font = '9px "JetBrains Mono", ui-monospace, monospace'
        ctx.textAlign = 'right'
        ctx.textBaseline = 'alphabetic'
        ctx.fillText(
          `${Math.round(rect.width)} × ${Math.round(rect.height)}`,
          rect.left + rect.width - 6,
          rect.top + offsetY + rect.height - 6,
        )
        ctx.textAlign = 'left'
      }
    }
  } else if (task.kind === 'line') {
    ctx.globalAlpha = alpha * 0.55
    ctx.strokeStyle = INK
    ctx.lineWidth = 4
    strokePartialPolyline(ctx, path, progress)
    ctx.globalAlpha = alpha
    ctx.strokeStyle = color
    ctx.lineWidth = 1.8
    ctx.shadowColor = color
    ctx.shadowBlur = 6
    strokePartialPolyline(ctx, path, progress)
    ctx.shadowBlur = 0
    if (progress >= 0.98) {
      const end = path[path.length - 1]
      ctx.fillStyle = GOLD
      ctx.beginPath()
      ctx.arc(end.x, end.y, 2.8, 0, Math.PI * 2)
      ctx.fill()
    }
  } else if (task.kind === 'ruler') {
    ctx.globalAlpha = alpha * 0.7
    ctx.strokeStyle = PAPER
    ctx.lineWidth = 1
    ctx.setLineDash([2, 4])
    strokePartialPolyline(ctx, path, progress)
    ctx.setLineDash([])
    const length = path[0] ? path[1].x - path[0].x : 0
    for (let d = 0; d < Math.abs(length) * progress; d += 24) {
      const x = path[0].x + Math.sign(length || 1) * d
      ctx.beginPath()
      ctx.moveTo(x, path[0].y)
      ctx.lineTo(x, path[0].y + 5)
      ctx.stroke()
    }
  } else if (task.kind === 'text') {
    if (!task.rect || !task.text) return
    const rect = task.rect
    const chars = Math.min(task.text.length, 60)
    const visible = Math.round(chars * progress)
    ctx.globalAlpha = alpha
    ctx.fillStyle = PAPER
    ctx.font = '11px "JetBrains Mono", ui-monospace, monospace'
    ctx.textBaseline = 'middle'
    const text = task.text.slice(0, visible)
    ctx.fillText(text, rect.left, rect.top + rect.height / 2 + offsetY)
    if (progress < 1) {
      const caretX = rect.left + ctx.measureText(text).width + 1
      ctx.fillStyle = GOLD
      ctx.fillRect(caretX, rect.top + rect.height / 2 + offsetY - 7, 2, 14)
    }
  } else {
    const p = samplePolyline(path, progress)
    ctx.globalAlpha = alpha
    ctx.fillStyle = GOLD
    ctx.beginPath()
    ctx.arc(p.x, p.y, 2.4, 0, Math.PI * 2)
    ctx.fill()
  }

  ctx.restore()
}

export function drawCrosshair(
  ctx: CanvasRenderingContext2D,
  p: BuildPoint,
  color: string,
  alpha: number,
): void {
  ctx.save()
  ctx.globalAlpha = alpha
  ctx.strokeStyle = color
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(p.x - 7, p.y)
  ctx.lineTo(p.x - 2, p.y)
  ctx.moveTo(p.x + 2, p.y)
  ctx.lineTo(p.x + 7, p.y)
  ctx.moveTo(p.x, p.y - 7)
  ctx.lineTo(p.x, p.y - 2)
  ctx.moveTo(p.x, p.y + 2)
  ctx.lineTo(p.x, p.y + 7)
  ctx.stroke()
  ctx.globalAlpha = alpha * 0.8
  ctx.beginPath()
  ctx.arc(p.x, p.y, 3.2, 0, Math.PI * 2)
  ctx.stroke()
  ctx.restore()
}

export function drawFlashRect(
  ctx: CanvasRenderingContext2D,
  rect: BuildRect,
  alpha: number,
): void {
  if (alpha <= 0.01) return
  const pulse = 1 + (1 - alpha) * 6
  ctx.save()
  ctx.globalAlpha = alpha
  ctx.strokeStyle = GOLD
  ctx.lineWidth = 1.5
  ctx.strokeRect(
    rect.left - pulse,
    rect.top - pulse,
    rect.width + pulse * 2,
    rect.height + pulse * 2,
  )
  ctx.globalAlpha = alpha * 0.35
  ctx.strokeRect(rect.left, rect.top, rect.width, rect.height)
  ctx.restore()
}

export function drawRipple(
  ctx: CanvasRenderingContext2D,
  p: BuildPoint,
  progress: number,
  color: string,
): void {
  if (progress >= 1) return
  ctx.save()
  ctx.globalAlpha = (1 - progress) * 0.5
  ctx.strokeStyle = color
  ctx.lineWidth = 1.2
  ctx.beginPath()
  ctx.arc(p.x, p.y, 6 + progress * 54, 0, Math.PI * 2)
  ctx.stroke()
  ctx.restore()
}
