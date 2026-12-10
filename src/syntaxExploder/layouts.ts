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

const CLAUSE_END = /[,;:\u2014\u2013]["'\u201d\u2019)\]]*$/
const CLAUSE_RESET = /;["'\u201d\u2019)\]]*$/
const CLAUSE_MIN_WORDS = 3
const CLAUSE_MAX_STEPS = 3

function layoutPixels({ model, metrics, words: overrideWords, paragraphBreakRows = 0, pin: requestedPin, clauses }: LayoutContext, indentShare: number): LayoutResult {
  const words = overrideWords ?? model.words
  const maxWidth = Number.isFinite(metrics.maxCols) ? metrics.maxCols : 200
  const maxIndent = Math.floor(maxWidth * indentShare)
  const clauseStep = Math.min(Math.round(metrics.lineH), Math.floor(maxWidth * 0.08))
  const clauseFrom = clauses ? clauses.from : -1
  const clauseTo = clauses ? clauses.to : -1

  let row = 0
  let x = 0
  let indent = 0
  let maxRow = 0
  let clauseLevel = 0
  let clauseWords = 0
  const pin = clauses ? null : resolvePin(words, requestedPin, maxWidth)

  for (let i = 0; i < words.length; i++) {
    if (pin && i === pin.from) {
      const placed = wrapBackward(words, pin, indent, maxWidth, row)
      row = placed.row
      x = placed.x
      i = pin.index
    }
    const w = words[i]
    const next = words[i + 1]
    const width = widthOf(w)
    const inClauses = i >= clauseFrom && i < clauseTo
    if ((i === clauseFrom || i === clauseTo) && x !== 0) {
      row++
      x = 0
    }
    if (i === clauseFrom) clauseLevel = clauseWords = 0
    const lineLeft = inClauses ? indent + clauseLevel * clauseStep : indent
    if (x === 0) x = lineLeft

    if (x > 0 && x + width > maxWidth) {
      row++
      x = lineLeft
    }

    w.targetX = Math.round(x)
    w.targetY = row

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
    } else if (inClauses) {
      clauseWords++
      if (clauseWords >= CLAUSE_MIN_WORDS && clauseTo - 1 - i >= CLAUSE_MIN_WORDS && CLAUSE_END.test(w.text)) {
        clauseLevel = CLAUSE_RESET.test(w.text) ? 0 : Math.min(clauseLevel + 1, CLAUSE_MAX_STEPS)
        clauseWords = 0
        row++
        x = 0
      }
    }
  }

  return { maxRow }
}

export function layoutReaderPixels(ctx: LayoutContext): LayoutResult {
  return layoutPixels(ctx, 0)
}

export function layoutLadderPixels(ctx: LayoutContext): LayoutResult {
  return layoutPixels(ctx, 0.18)
}
