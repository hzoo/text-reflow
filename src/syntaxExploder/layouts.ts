import type { LayoutContext, LayoutResult } from './experiments'
import type { Word } from './document'

type Pin = { from: number; index: number; x: number }

function widthOf(w: Word): number {
  return Number.isFinite(w.pixelWidth) ? Math.max(1, w.pixelWidth) : 1
}

function resolvePin(words: Word[], pin: LayoutContext['pin'], maxWidth: number): Pin | null {
  if (!pin) return null
  const anchor = words[pin.index]
  if (!anchor) return null
  let from = pin.index
  while (from > 0) {
    const before = words[from - 1]
    if (before.breakAfter || before.imageUrl || before.paragraphIndex !== anchor.paragraphIndex) break
    from--
  }
  if (from === pin.index) return null
  return { from, index: pin.index, x: Math.min(pin.x, maxWidth - widthOf(anchor)) }
}

function wrapBackward(words: Word[], pin: Pin, left: number, maxWidth: number, row: number): { row: number; x: number } {
  const x = Math.max(left, pin.x)
  const starts: number[] = []
  let room = x - left
  let lineStart = pin.index
  let onLine = 0
  for (let i = pin.index - 1; i >= pin.from; i--) {
    const width = widthOf(words[i])
    if (width > room && (onLine > 0 || starts.length === 0)) {
      starts.push(lineStart)
      room = maxWidth - left
      onLine = 0
    }
    lineStart = i
    room -= width
    onLine++
  }
  starts.push(lineStart)

  let lineRow = row
  for (let line = starts.length - 1; line >= 0; line--) {
    const end = line === 0 ? pin.index : starts[line - 1]
    let lineX = left
    for (let i = starts[line]; i < end; i++) {
      words[i].targetX = Math.round(lineX)
      words[i].targetY = lineRow
      lineX += widthOf(words[i])
    }
    if (line > 0) lineRow++
  }
  return { row: lineRow, x }
}

export function layoutReaderPixels({ model, metrics, words: overrideWords, paragraphBreakRows = 0, pin: requestedPin }: LayoutContext): LayoutResult {
  const words = overrideWords ?? model.words
  const maxWidth = Number.isFinite(metrics.maxCols) ? metrics.maxCols : 200
  const pin = resolvePin(words, requestedPin, maxWidth)
  let row = 0
  let x = 0
  let maxRow = 0

  for (let i = 0; i < words.length; i++) {
    if (pin && i === pin.from) {
      const placed = wrapBackward(words, pin, 0, maxWidth, row)
      row = placed.row
      x = placed.x
      i = pin.index
    }
    const w = words[i]
    const next = words[i + 1]
    const widthRaw = w.pixelWidth
    const width = Number.isFinite(widthRaw) ? Math.max(1, widthRaw) : 1
    if (x > 0 && x + width > maxWidth) {
      row++
      x = 0
    }

    w.targetX = Math.round(x)
    w.targetY = row
    
    // Track maxRow including image span
    const span = w.imageH ? Math.max(1, Math.ceil(w.imageH / metrics.lineH)) : 1
    const endRow = row + span - 1
    if (endRow > maxRow) maxRow = endRow

    x += width

    const isParagraphEnd = !next || next.paragraphIndex !== w.paragraphIndex
    const baseBreak = w.breakAfter ? Math.max(1, Number.isFinite(w.breakAfterRows) ? w.breakAfterRows : 1) : 0
    const breakRows = isParagraphEnd ? Math.max(baseBreak, paragraphBreakRows) : baseBreak
    if (breakRows > 0) {
      row += breakRows
      x = 0
    }
  }

  return { maxRow }
}

export function layoutLadderPixels({ model, metrics, words: overrideWords, paragraphBreakRows = 0, pin: requestedPin }: LayoutContext): LayoutResult {
  const words = overrideWords ?? model.words
  const maxWidth = Number.isFinite(metrics.maxCols) ? metrics.maxCols : 200
  const maxIndent = Math.floor(maxWidth * 0.18)

  let row = 0
  let x = 0
  let indent = 0
  let maxRow = 0
  const pin = resolvePin(words, requestedPin, maxWidth)

  for (let i = 0; i < words.length; i++) {
    if (pin && i === pin.from) {
      const placed = wrapBackward(words, pin, indent, maxWidth, row)
      row = placed.row
      x = placed.x
      i = pin.index
    }
    const w = words[i]
    const next = words[i + 1]
    const widthRaw = w.pixelWidth
    const width = Number.isFinite(widthRaw) ? Math.max(1, widthRaw) : 1
    if (x === 0) x = indent

    if (x > 0 && x + width > maxWidth) {
      row++
      x = indent
    }

    w.targetX = Math.round(x)
    w.targetY = row
    
    // Track maxRow
    const span = w.imageH ? Math.max(1, Math.ceil(w.imageH / metrics.lineH)) : 1
    const endRow = row + span - 1
    if (endRow > maxRow) maxRow = endRow

    x += width

    const isParagraphEnd = !next || next.paragraphIndex !== w.paragraphIndex
    const baseBreak = w.breakAfter ? Math.max(1, Number.isFinite(w.breakAfterRows) ? w.breakAfterRows : 1) : 0
    const breakRows = isParagraphEnd ? Math.max(baseBreak, paragraphBreakRows) : baseBreak
    if (breakRows > 0) {
      row += breakRows
      x = 0
      if (!w.imageUrl) indent = indent === 0 ? maxIndent : 0
    }
  }

  return { maxRow }
}
