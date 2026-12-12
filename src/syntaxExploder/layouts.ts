import type { LayoutContext, LayoutResult } from './experiments'
import type { Word } from './document'

type Pin = { from: number; index: number; x: number }

function widthOf(w: Word): number {
  return Number.isFinite(w.pixelWidth) ? Math.max(1, w.pixelWidth) : 1
}

function jumpsAfter(words: Word[], index: number, gapRows: number): boolean {
  return gapRows > 0 && index >= 0 && words[index + 1] !== undefined && words[index + 1].sentenceIndex > words[index].sentenceIndex + 1
}

function resolvePin(words: Word[], pin: LayoutContext['pin'], maxWidth: number, gapRows: number): Pin | null {
  if (!pin) return null
  const anchor = words[pin.index]
  if (!anchor) return null
  let from = pin.index
  while (from > 0) {
    const before = words[from - 1]
    if (before.breakAfter || before.imageUrl || before.paragraphIndex !== anchor.paragraphIndex || jumpsAfter(words, from - 1, gapRows)) break
    from--
  }
  if (from === pin.index && !jumpsAfter(words, pin.index - 1, gapRows)) return null
  return { from, index: pin.index, x: Math.min(pin.x, maxWidth - widthOf(anchor)) }
}

function wrapBackward(words: Word[], pin: Pin, maxWidth: number, row: number): { row: number; x: number } {
  const x = Math.max(0, pin.x)
  const starts: number[] = []
  let room = x
  let lineStart = pin.index
  let onLine = 0
  for (let i = pin.index - 1; i >= pin.from; i--) {
    const width = widthOf(words[i])
    if (width > room && (onLine > 0 || starts.length === 0)) {
      starts.push(lineStart)
      room = maxWidth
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
    let lineX = 0
    for (let i = starts[line]; i < end; i++) {
      words[i].targetX = Math.round(lineX)
      words[i].targetY = lineRow
      lineX += widthOf(words[i])
    }
    if (line > 0) lineRow++
  }
  return { row: lineRow, x }
}

export function layoutReaderPixels({ model, metrics, words: overrideWords, paragraphBreakRows = 0, pin: requestedPin, gapRows = 0 }: LayoutContext): LayoutResult {
  const words = overrideWords ?? model.words
  const maxWidth = Number.isFinite(metrics.maxCols) ? metrics.maxCols : 200

  let row = 0
  let x = 0
  let maxRow = 0
  const pin = resolvePin(words, requestedPin, maxWidth, gapRows)

  for (let i = 0; i < words.length; i++) {
    if (pin && i === pin.from) {
      const placed = wrapBackward(words, pin, maxWidth, row)
      row = placed.row
      x = placed.x
      i = pin.index
    }
    const w = words[i]
    const next = words[i + 1]
    const width = widthOf(w)
    if (x > 0 && x + width > maxWidth) {
      row++
      x = 0
    }

    w.targetX = Math.round(x)
    w.targetY = row

    const span = w.imageH ? Math.max(1, Math.ceil(w.imageH / metrics.lineH)) : 1
    const endRow = row + span - 1
    if (endRow > maxRow) maxRow = endRow

    x += width

    const isParagraphEnd = !next || next.paragraphIndex !== w.paragraphIndex
    const baseBreak = w.breakAfter ? Math.max(1, Number.isFinite(w.breakAfterRows) ? w.breakAfterRows : 1) : 0
    const jump = gapRows > 0 && next !== undefined && next.sentenceIndex > w.sentenceIndex + 1
    const breakRows = jump ? gapRows : isParagraphEnd ? Math.max(baseBreak, paragraphBreakRows) : baseBreak
    if (breakRows > 0) {
      row += breakRows
      x = 0
    }
  }

  return { maxRow }
}

