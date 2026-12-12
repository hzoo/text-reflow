import type { FocusStyleId, Metrics } from './experiments'
import type { DocumentModel, Word } from './document'

export type CanvasTheme = {
  text: string
  link: string
  redacted: string
  highlight: string
  imageBg: string
  imageBorder: string
  imageText: string
}

export type RenderState = {
  ctx: CanvasRenderingContext2D
  model: DocumentModel
  metrics: Metrics
  fontFamily: string
  fontCache: Map<string, string>
  imageCache: Map<string, { img: CanvasImageSource; status: 'loading' | 'loaded' | 'error' }>
  ensureImage: (url: string) => void
  scaleEps: number
  getVisibleWords: () => Word[]
  visibleRange: (margin: number) => { start: number; end: number }
  readonly animPadY: number
  readonly animPadX: number
  readonly animPanY: number
  readonly viewTop: number
  readonly viewBottom: number
  readonly fontString: string
  readonly fontSize: number
  readonly hoveredSentence: number | null
  readonly focusStyle: FocusStyleId
  theme: CanvasTheme
  debug: boolean
}

type WordPos = { x: number; y: number; s: number }

export function createRenderer(state: RenderState) {
  const { ctx, metrics } = state
  let lastFont = ''

  function setFont(font: string) {
    if (lastFont !== font) {
      ctx.font = font
      lastFont = font
    }
  }

  function fontForScale(scale: number, fontStyle: 'normal' | 'italic', fontWeight: 'normal' | 'bold'): string {
    const px = Math.max(1, Math.round(state.fontSize * scale))
    const key = `${fontStyle}|${fontWeight}|${px}`
    const cached = state.fontCache.get(key)
    if (cached) return cached
    const stylePart = fontStyle === 'normal' ? '' : fontStyle
    const weightPart = fontWeight === 'normal' ? '' : fontWeight
    const next = `${stylePart} ${weightPart} ${px}px ${state.fontFamily}`.replace(/\s+/g, ' ').trim()
    state.fontCache.set(key, next)
    return next
  }

  const tmpPos: WordPos = { x: 0, y: 0, s: 1 }

  function computeWordPosition(w: Word, settled = false): WordPos {
    tmpPos.x = state.animPadX + (settled ? w.targetX : w.animX)
    tmpPos.y = state.animPadY + state.animPanY + (settled ? w.targetY * metrics.lineH : w.animY * metrics.lineH + w.focusDy) + w.baselineShift * metrics.lineH
    tmpPos.s = w.baseScale
    return tmpPos
  }

  function wordWidth(w: Word): number {
    return Math.max(1, w.imageW || w.pixelWidth)
  }

  function wordHeight(w: Word): number {
    return w.imageH || metrics.lineH
  }

  const IMAGE_PRELOAD_MARGIN = 480
  function isWordNearViewport(w: Word, pos: WordPos, margin = IMAGE_PRELOAD_MARGIN): boolean {
    const height = wordHeight(w) * pos.s
    const top = pos.y
    const bottom = pos.y + height
    const viewportTop = state.viewTop - margin
    const viewportBottom = state.viewBottom + margin
    return bottom >= viewportTop && top <= viewportBottom
  }

  function isWordVisible(w: Word, pos: WordPos): boolean {
    const height = wordHeight(w) * pos.s
    const top = pos.y
    const bottom = pos.y + height
    const viewportTop = state.viewTop - metrics.lineH
    const viewportBottom = state.viewBottom + metrics.lineH
    return bottom >= viewportTop && top <= viewportBottom
  }

  function setWordFont(w: Word, pos: WordPos) {
    if (pos.s > state.scaleEps || w.fontStyle !== 'normal' || w.fontWeight !== 'normal') {
      setFont(fontForScale(pos.s, w.fontStyle, w.fontWeight))
    } else {
      setFont(state.fontString)
    }
  }

  function drawRunSettled(first: Word, text: string) {
    const pos = computeWordPosition(first, true)
    setWordFont(first, pos)
    ctx.fillText(text, pos.x, pos.y)
  }

  function drawWordText(w: Word, pos: WordPos) {
    setWordFont(w, pos)

    const prevFill = ctx.fillStyle
    if (w.linkUrl) ctx.fillStyle = state.theme.link
    ctx.fillText(w.displayText, pos.x, pos.y)
    
    // Link underline: Simplified to just 1px line, already optimal.
    // User mentioned removing it if perf issue, but 1px rect is fast.
    if (w.linkUrl) {
      const width = ctx.measureText(w.displayText).width
      ctx.fillRect(pos.x, pos.y + metrics.lineH * pos.s - 2, width, 1)
      ctx.fillStyle = prevFill
    }
  }

  function drawWordAt(w: Word, x: number, y: number) {
    tmpPos.x = x
    tmpPos.y = y + w.baselineShift * metrics.lineH
    tmpPos.s = w.baseScale
    drawWordText(w, tmpPos)
  }

  function drawWordImage(w: Word, pos: WordPos) {
    const width = wordWidth(w) * pos.s
    const height = wordHeight(w) * pos.s
    const entry = w.imageUrl ? state.imageCache.get(w.imageUrl) : undefined
    if (entry?.status === 'loaded') {
      ctx.drawImage(entry.img, pos.x, pos.y, width, height)
      return
    }
    ctx.save()
    ctx.fillStyle = state.theme.imageBg
    ctx.strokeStyle = state.theme.imageBorder
    ctx.lineWidth = 1
    ctx.fillRect(pos.x, pos.y, width, height)
    ctx.strokeRect(pos.x + 0.5, pos.y + 0.5, Math.max(0, width - 1), Math.max(0, height - 1))
    ctx.fillStyle = state.theme.imageText
    const label = entry?.status === 'error'
      ? 'Image failed to load'
      : (w.imageAlt ? `Image: ${w.imageAlt}` : 'Image')
    const labelSize = Math.max(10, Math.round(state.fontSize * 0.7 * pos.s))
    ctx.font = `${labelSize}px ${state.fontFamily}`
    ctx.fillText(label, pos.x + 8, pos.y + 8)
    ctx.restore()
  }


  function maybePreloadImage(w: Word, pos: WordPos, settled: boolean) {
    if (!w.imageUrl) return
    const entry = state.imageCache.get(w.imageUrl)
    if (entry) return
    if (settled || isWordNearViewport(w, pos)) state.ensureImage(w.imageUrl)
  }

  function drawWordPlain(w: Word, settled = false) {
    const pos = computeWordPosition(w, settled)
    if (w.imageUrl) maybePreloadImage(w, pos, settled)
    if (!settled && !isWordVisible(w, pos)) return
    if (w.imageUrl) {
      drawWordImage(w, pos)
    } else {
      drawWordText(w, pos)
    }
  }

  function drawWordRedactRect(w: Word, settled = false) {
    const pos = computeWordPosition(w, settled)
    if (w.imageUrl) maybePreloadImage(w, pos, settled)
    if (!settled && !isWordVisible(w, pos)) return
    const width = wordWidth(w) * pos.s
    const height = wordHeight(w) * pos.s
    ctx.fillRect(
      pos.x,
      pos.y + 2 * pos.s,
      Math.max(0, width - 2 * pos.s),
      Math.max(0, height - 4 * pos.s)
    )
  }

  function wordUnder(px: number, py: number): Word | null {
    const words = state.getVisibleWords()
    // Use viewport culling to limit search (click can only hit visible words)
    const { start, end } = state.visibleRange(metrics.lineH)
    for (let i = start; i < end; i++) {
      const w = words[i]
      const { x, y, s } = computeWordPosition(w)
      // Text widths are measured at baseScale; image dimensions are unscaled.
      const width = wordWidth(w) * (w.imageUrl ? s : 1)
      const height = wordHeight(w) * s

      if (x <= px && px <= x + width && y <= py && py <= y + height) return w
    }
    return null
  }

  return {
    drawWordPlain,
    drawWordRedactRect,
    drawRunSettled,
    drawWordAt,
    wordUnder,
    beginFrame: () => {
      lastFont = '' // Force update
      setFont(state.fontString)
    }
  }
}
