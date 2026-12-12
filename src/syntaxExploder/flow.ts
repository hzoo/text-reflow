import type { Word } from './document'

const IMAGE = 1
const BREAK = 2
const PARAGRAPH_END = 4
const JUMP = 8
const SPACE = 16
const PIN_STOP = IMAGE | BREAK | PARAGRAPH_END

export type Flow = {
  words: Word[]
  count: number
  widthId: Int32Array
  flags: Uint8Array
  breakRows: Int32Array
  blockStart: Int32Array
  blockCount: number
  images: Int32Array
  scales: Float64Array
  idCount: number
  idScale: Uint8Array
  idTail: Uint8Array
}

export type FlowParams = {
  unitWidths: Float64Array
  fontSize: number
  spaceW: number
  lineH: number
  maxWidth: number
  indentShare: number
  paragraphBreakRows: number
  gapRows: number
  pin?: { index: number; x: number }
}

export type FlowLayout = {
  maxRow: number
  blockCount: number
  blockRow: Int32Array
  blockX: Float64Array
  blockIndent: Float64Array
  lineCount: number
  lineStart: Int32Array
  lineRow: Int32Array
  lineLeft: Float64Array
  lineRight: Float64Array
  idWidth: Float64Array
  idAdvance: Float64Array
  scalePx: Float64Array
  pinFrom: number
  pinIndex: number
  pinX: number
}

export function buildFlow(words: Word[], widthIds: Int32Array): Flow {
  const count = words.length
  const widthId = new Int32Array(count)
  let idCount = 0
  for (let i = 0; i < count; i++) {
    const id = widthIds[words[i].tokenIndex]
    widthId[i] = id
    if (id >= idCount) idCount = id + 1
  }

  const flags = new Uint8Array(count)
  const breakRows = new Int32Array(count)
  const idScale = new Uint8Array(idCount)
  const idTail = new Uint8Array(idCount)
  const idSeen = new Uint8Array(idCount)
  const starts: number[] = []
  const images: number[] = []
  const scales: number[] = []

  for (let i = 0; i < count; i++) {
    const w = words[i]
    const next = words[i + 1]
    if (i === 0 || words[i - 1].paragraphIndex !== w.paragraphIndex) starts.push(i)
    let f = 0
    if (w.imageUrl) {
      f |= IMAGE
      images.push(i)
    } else {
      if (w.breakAfter) {
        f |= BREAK
        breakRows[i] = Math.max(1, Number.isFinite(w.breakAfterRows) ? w.breakAfterRows : 1)
      }
      let scale = scales.indexOf(w.baseScale)
      if (scale < 0) {
        if (scales.length === 256) throw new Error('flow: more than 256 distinct font scales')
        scale = scales.push(w.baseScale) - 1
      }
      const tail = w.baseScale > 1.03 && w.displayText.endsWith(' ') ? 1 : 0
      const id = widthId[i]
      if (idSeen[id] && (idScale[id] !== scale || idTail[id] !== tail)) throw new Error(`flow: width id ${id} spans two font scales`)
      idSeen[id] = 1
      idScale[id] = scale
      idTail[id] = tail
    }
    if (w.spaceAfter) f |= SPACE
    if (!next || next.paragraphIndex !== w.paragraphIndex) f |= PARAGRAPH_END
    if (next && next.sentenceIndex > w.sentenceIndex + 1) f |= JUMP
    flags[i] = f
  }
  starts.push(count)

  return {
    words,
    count,
    widthId,
    flags,
    breakRows,
    blockStart: Int32Array.from(starts),
    blockCount: starts.length - 1,
    images: Int32Array.from(images),
    scales: Float64Array.from(scales),
    idCount,
    idScale,
    idTail,
  }
}

function firstAtLeast(values: Int32Array, count: number, target: number): number {
  let lo = 0
  let hi = count
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (values[mid] < target) lo = mid + 1
    else hi = mid
  }
  return lo
}

export function sliceFlow(full: Flow, starts: Int32Array, ends: Int32Array, runs: number): Flow {
  let count = 0
  for (let r = 0; r < runs; r++) count += ends[r] - starts[r]
  const words = new Array<Word>(count)
  const widthId = new Int32Array(count)
  const flags = new Uint8Array(count)
  const breakRows = new Int32Array(count)
  const blocks: number[] = []
  const images: number[] = []
  let at = 0
  for (let r = 0; r < runs; r++) {
    const a = starts[r]
    const b = ends[r]
    widthId.set(full.widthId.subarray(a, b), at)
    flags.set(full.flags.subarray(a, b), at)
    breakRows.set(full.breakRows.subarray(a, b), at)
    for (let i = a; i < b; i++) words[at + i - a] = full.words[i]
    if (at === 0 || words[at - 1].paragraphIndex !== full.words[a].paragraphIndex) blocks.push(at)
    for (let k = firstAtLeast(full.blockStart, full.blockCount, a + 1); k < full.blockCount && full.blockStart[k] < b; k++) blocks.push(at + full.blockStart[k] - a)
    for (let k = firstAtLeast(full.images, full.images.length, a); k < full.images.length && full.images[k] < b; k++) images.push(at + full.images[k] - a)
    at += b - a
    const last = at - 1
    let f = flags[last] & ~(PARAGRAPH_END | JUMP)
    const next = r + 1 < runs ? full.words[starts[r + 1]] : undefined
    if (!next || next.paragraphIndex !== words[last].paragraphIndex) f |= PARAGRAPH_END
    if (next && next.sentenceIndex > words[last].sentenceIndex + 1) f |= JUMP
    flags[last] = f
  }
  blocks.push(count)
  return {
    words,
    count,
    widthId,
    flags,
    breakRows,
    blockStart: Int32Array.from(blocks),
    blockCount: blocks.length - 1,
    images: Int32Array.from(images),
    scales: full.scales,
    idCount: full.idCount,
    idScale: full.idScale,
    idTail: full.idTail,
  }
}

function emptyLayout(): FlowLayout {
  return {
    maxRow: 0,
    blockCount: 0,
    blockRow: new Int32Array(0),
    blockX: new Float64Array(0),
    blockIndent: new Float64Array(0),
    lineCount: 0,
    lineStart: new Int32Array(0),
    lineRow: new Int32Array(0),
    lineLeft: new Float64Array(0),
    lineRight: new Float64Array(0),
    idWidth: new Float64Array(0),
    idAdvance: new Float64Array(0),
    scalePx: new Float64Array(0),
    pinFrom: -1,
    pinIndex: -1,
    pinX: 0,
  }
}

function prepare(flow: Flow, reuse: FlowLayout | undefined): FlowLayout {
  const out = reuse ?? emptyLayout()
  const blocks = flow.blockCount + 1
  if (out.blockRow.length < blocks) {
    out.blockRow = new Int32Array(blocks)
    out.blockX = new Float64Array(blocks)
    out.blockIndent = new Float64Array(blocks)
  }
  const lines = flow.count + 1
  if (out.lineStart.length < lines) {
    out.lineStart = new Int32Array(lines)
    out.lineRow = new Int32Array(lines)
    out.lineLeft = new Float64Array(lines)
    out.lineRight = new Float64Array(lines)
  }
  if (out.idWidth.length < flow.idCount) {
    out.idWidth = new Float64Array(flow.idCount)
    out.idAdvance = new Float64Array(flow.idCount)
  }
  if (out.scalePx.length < flow.scales.length) out.scalePx = new Float64Array(flow.scales.length)
  out.blockCount = flow.blockCount
  return out
}

function advanceOf(width: number): number {
  return Number.isFinite(width) ? Math.max(1, width) : 1
}

function imageBreakRows(w: Word): number {
  return w.breakAfter ? Math.max(1, Number.isFinite(w.breakAfterRows) ? w.breakAfterRows : 1) : 0
}

function layoutWidth(p: FlowParams): number {
  return Number.isFinite(p.maxWidth) ? p.maxWidth : 200
}

export function measureFlow(flow: Flow, p: FlowParams, reuse?: FlowLayout): FlowLayout {
  const out = prepare(flow, reuse)
  const { words, count, widthId, flags, breakRows, blockStart, scales, idCount, idScale, idTail } = flow
  const { unitWidths, fontSize, spaceW, lineH, paragraphBreakRows, gapRows } = p
  const { blockRow, blockX, blockIndent, lineStart, lineRow, lineLeft, lineRight, idWidth, idAdvance, scalePx } = out
  const maxWidth = layoutWidth(p)
  const maxIndent = Math.floor(maxWidth * p.indentShare)

  for (let s = 0; s < scales.length; s++) scalePx[s] = Math.max(1, Math.round(fontSize * scales[s]))
  for (let id = 0; id < idCount; id++) {
    const width = idTail[id] ? unitWidths[id] * scalePx[idScale[id]] + spaceW : unitWidths[id] * scalePx[idScale[id]]
    idWidth[id] = width
    idAdvance[id] = advanceOf(width)
  }

  let pinFrom = -1
  let pinIndex = -1
  let pinX = 0
  if (p.pin && Number.isInteger(p.pin.index) && p.pin.index >= 0 && p.pin.index < count) {
    const anchor = p.pin.index
    const stop = gapRows > 0 ? PIN_STOP | JUMP : PIN_STOP
    let from = anchor
    while (from > 0 && (flags[from - 1] & stop) === 0) from--
    if (from !== anchor || (gapRows > 0 && anchor > 0 && (flags[anchor - 1] & JUMP) !== 0)) {
      pinFrom = from
      pinIndex = anchor
      const anchorWidth = flags[anchor] & IMAGE ? advanceOf(words[anchor].pixelWidth) : idAdvance[widthId[anchor]]
      pinX = Math.min(p.pin.x, maxWidth - anchorWidth)
    }
  }
  out.pinFrom = pinFrom
  out.pinIndex = pinIndex
  out.pinX = pinX

  let row = 0
  let x = 0
  let indent = 0
  let maxRow = 0
  let block = 0
  let lines = 0
  let openRow = -1
  let lastIndex = -1
  let lastX = 0

  for (let i = 0; i < count; i++) {
    let first = i === blockStart[block]
    if (i === pinFrom) {
      const left = indent
      let room = Math.max(left, pinX) - left
      let line = 0
      let onLine = 0
      for (let j = pinIndex - 1; j >= pinFrom; j--) {
        const width = idAdvance[widthId[j]]
        if (width > room && (onLine > 0 || line === 0)) {
          line++
          room = maxWidth - left
          onLine = 0
        }
        lineStart[lines + j - pinFrom] = line
        room -= width
        onLine++
      }
      const base = lines
      let runLine = -1
      let runX = left
      for (let j = pinFrom; j < pinIndex; j++) {
        const l = lineStart[base + j - pinFrom]
        if (l !== runLine) {
          runLine = l
          runX = left
        }
        const runRow = row + line - l
        if (runRow !== openRow) {
          if (lines > 0) lineRight[lines - 1] = rightEdge(flow, out, spaceW, lastIndex, lastX)
          lineStart[lines] = j
          lineRow[lines] = runRow
          lineLeft[lines] = Math.round(runX)
          lines++
          openRow = runRow
        }
        lastIndex = j
        lastX = runX
        runX += idAdvance[widthId[j]]
      }
      if (first) {
        blockRow[block] = row
        blockX[block] = left
        blockIndent[block] = indent
        block++
        first = false
      }
      row += line
      x = Math.max(left, pinX)
      i = pinIndex
    }

    const f = flags[i]
    let width: number
    let span = 1
    let rows = 0
    if (f & IMAGE) {
      const w = words[i]
      width = advanceOf(w.pixelWidth)
      if (w.imageH) span = Math.max(1, Math.ceil(w.imageH / lineH))
      rows = imageBreakRows(w)
    } else {
      width = idAdvance[widthId[i]]
      if (f & BREAK) rows = breakRows[i]
    }

    if (x === 0) x = indent
    if (x > 0 && x + width > maxWidth) {
      row++
      x = indent
    }

    if (first) {
      blockRow[block] = row
      blockX[block] = x
      blockIndent[block] = indent
      block++
    }
    if (row !== openRow) {
      if (lines > 0) lineRight[lines - 1] = rightEdge(flow, out, spaceW, lastIndex, lastX)
      lineStart[lines] = i
      lineRow[lines] = row
      lineLeft[lines] = Math.round(x)
      lines++
      openRow = row
    }
    lastIndex = i
    lastX = x

    const endRow = row + span - 1
    if (endRow > maxRow) maxRow = endRow

    x += width

    if (gapRows > 0 && f & JUMP) rows = gapRows
    else if (f & PARAGRAPH_END) rows = Math.max(rows, paragraphBreakRows)
    if (rows > 0) {
      row += rows
      x = 0
      if ((f & IMAGE) === 0) indent = indent === 0 ? maxIndent : 0
    }
  }

  if (lines > 0) lineRight[lines - 1] = rightEdge(flow, out, spaceW, lastIndex, lastX)
  lineStart[lines] = count
  lineRow[lines] = maxRow + 1
  blockRow[flow.blockCount] = maxRow + 1
  out.lineCount = lines
  out.maxRow = maxRow
  return out
}

function rightEdge(flow: Flow, layout: FlowLayout, spaceW: number, index: number, x: number): number {
  const f = flow.flags[index]
  const width = f & IMAGE ? flow.words[index].pixelWidth : layout.idWidth[flow.widthId[index]]
  return f & SPACE ? Math.round(x) + width - spaceW : Math.round(x) + width
}

export function placeBlock(flow: Flow, layout: FlowLayout, p: FlowParams, block: number): void {
  const { words, widthId, flags, breakRows } = flow
  const { idWidth, idAdvance, pinFrom, pinIndex, pinX } = layout
  const { paragraphBreakRows, gapRows } = p
  const maxWidth = layoutWidth(p)
  const maxIndent = Math.floor(maxWidth * p.indentShare)
  const start = flow.blockStart[block]
  const end = flow.blockStart[block + 1]
  let row = layout.blockRow[block]
  let x = layout.blockX[block]
  let indent = layout.blockIndent[block]

  for (let i = start; i < end; i++) {
    let wrap = i !== start
    if (i === pinFrom) {
      const left = indent
      let room = Math.max(left, pinX) - left
      let line = 0
      let onLine = 0
      for (let j = pinIndex - 1; j >= pinFrom; j--) {
        const width = idAdvance[widthId[j]]
        if (width > room && (onLine > 0 || line === 0)) {
          line++
          room = maxWidth - left
          onLine = 0
        }
        words[j].targetY = line
        room -= width
        onLine++
      }
      let runLine = -1
      let runX = left
      for (let j = pinFrom; j < pinIndex; j++) {
        const w = words[j]
        const l = w.targetY
        if (l !== runLine) {
          runLine = l
          runX = left
        }
        const id = widthId[j]
        w.pixelWidth = idWidth[id]
        w.targetX = Math.round(runX)
        w.targetY = row + line - l
        runX += idAdvance[id]
      }
      row += line
      x = Math.max(left, pinX)
      i = pinIndex
      wrap = true
    }

    const w = words[i]
    const f = flags[i]
    let width: number
    let rows = 0
    if (f & IMAGE) {
      width = advanceOf(w.pixelWidth)
      rows = imageBreakRows(w)
    } else {
      const id = widthId[i]
      w.pixelWidth = idWidth[id]
      width = idAdvance[id]
      if (f & BREAK) rows = breakRows[i]
    }

    if (wrap) {
      if (x === 0) x = indent
      if (x > 0 && x + width > maxWidth) {
        row++
        x = indent
      }
    }

    w.targetX = Math.round(x)
    w.targetY = row
    x += width

    if (gapRows > 0 && f & JUMP) rows = gapRows
    else if (f & PARAGRAPH_END) rows = Math.max(rows, paragraphBreakRows)
    if (rows > 0) {
      row += rows
      x = 0
      if ((f & IMAGE) === 0) indent = indent === 0 ? maxIndent : 0
    }
  }
}

function lastAtMost(values: Int32Array, count: number, target: number): number {
  let lo = 0
  let hi = count
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (values[mid] <= target) lo = mid + 1
    else hi = mid
  }
  return lo - 1
}

export function blockOfRow(layout: FlowLayout, row: number): number {
  return lastAtMost(layout.blockRow, layout.blockCount, row)
}

export function lineAtRow(layout: FlowLayout, row: number): number {
  return lastAtMost(layout.lineRow, layout.lineCount, row)
}

export function blockOfWord(flow: Flow, index: number): number {
  return lastAtMost(flow.blockStart, flow.blockCount, index)
}
