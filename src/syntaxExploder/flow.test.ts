import { describe, expect, test } from 'bun:test'
import { markdownToParagraphs, markdownToReadingText, parseDocument, parseMarkdownText, parseText, type DocumentModel, type Word } from './document'
import { layoutLadderPixels, layoutReaderPixels } from './layouts'
import type { LayoutContext, Metrics } from './experiments'
import { blockOfRow, blockOfWord, buildFlow, lineAtRow, measureFlow, placeBlock, type Flow, type FlowLayout, type FlowParams } from './flow'

function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

type Rand = ReturnType<typeof rng>
const pick = <T,>(r: Rand, xs: T[]): T => xs[Math.floor(r() * xs.length)]
const int = (r: Rand, lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1))

const VOCAB = ['the', 'a', 'reading', 'camera', 'rig', 'for', 'prose', 'is', "it's", 'sentence.', 'end!', 'why?', 'Mr.', 'i', 'l', 'W', 'mmmmmmmm', 'tracking,', 'shot;', 'word[^3].', 'note[^12]', 'e.g.', 'x', '—', 'anchored', 'focus.']

function phrase(r: Rand, n: number): string {
  const out: string[] = []
  for (let i = 0; i < n; i++) {
    const roll = r()
    let w = pick(r, VOCAB)
    if (roll < 0.03) w = 'super' + 'long'.repeat(int(r, 6, 40))
    else if (roll < 0.08) w = `**${w}**`
    else if (roll < 0.12) w = `*${w}*`
    else if (roll < 0.15) w = `[${w}](http://e.com/${i})`
    else if (roll < 0.17) w = `![${pick(r, ['', 'a cat', 'Image'])}](http://e.com/${int(r, 0, 3)}.png)`
    out.push(w)
  }
  return out.join(' ')
}

function randomMarkdown(r: Rand): string {
  if (r() < 0.02) return pick(r, ['', ' ', '\n\n', 'one'])
  const lines: string[] = []
  const n = int(r, 1, 40)
  for (let i = 0; i < n; i++) {
    const roll = r()
    if (roll < 0.08) lines.push(`# ${phrase(r, int(r, 1, 6))}`)
    else if (roll < 0.18) lines.push(`## ${phrase(r, int(r, 1, 8))}`)
    else if (roll < 0.28) lines.push(`- ${phrase(r, int(r, 1, 12))}`)
    else if (roll < 0.33) lines.push(`${int(r, 1, 20)}. ${phrase(r, int(r, 1, 12))}`)
    else if (roll < 0.38) lines.push(`![${pick(r, ['', 'diagram'])}](http://e.com/${int(r, 0, 3)}.png)`)
    else if (roll < 0.45) lines.push(pick(r, VOCAB))
    else lines.push(phrase(r, int(r, 1, 80)))
    if (r() < 0.6) lines.push('')
  }
  return lines.join('\n')
}

function randomPlain(r: Rand): string {
  const paras: string[] = []
  for (let i = int(r, 1, 12); i > 0; i--) paras.push(phrase(r, int(r, 1, 60)).replace(/[*![\]()]/g, ''))
  return paras.join(r() < 0.5 ? '\n\n' : '\n')
}

function internWidthTokens(words: Word[]): { widthIds: Int32Array; count: number; sample: Word[] } {
  const index = new Map<string, number>()
  const widthIds = new Int32Array(words.length)
  const sample: Word[] = []
  for (let i = 0; i < words.length; i++) {
    const w = words[i]
    const key = `${w.fontStyle}|${w.fontWeight}|${w.baseScale}|${w.displayText}`
    let id = index.get(key)
    if (id === undefined) {
      id = index.size
      index.set(key, id)
      sample.push(w)
    }
    widthIds[i] = id
  }
  return { widthIds, count: index.size, sample }
}

function headingTail(w: Word): boolean {
  return w.baseScale > 1.03 && w.displayText.endsWith(' ')
}

function fakeUnitWidths(sample: Word[]): Float64Array {
  const out = new Float64Array(sample.length)
  for (let id = 0; id < sample.length; id++) {
    const w = sample[id]
    const text = headingTail(w) ? w.displayText.trimEnd() : w.displayText
    let width = w.fontWeight === 'bold' ? 0.013 : 0
    for (let c = 0; c < text.length; c++) {
      const code = text.charCodeAt(c)
      width += code === 39 || code === 46 ? 0.011 : 0.21 + ((code * 37) % 11) * 0.0371
    }
    out[id] = width > 0 ? width : 1 / 64
  }
  return out
}

type Setup = {
  model: DocumentModel
  widthIds: Int32Array
  unitWidths: Float64Array
  fontSize: number
  spaceW: number
  lineH: number
  maxWidth: number
  images: Map<string, { w: number; h: number } | null>
}

function measureImagesAndText(words: Word[], s: Setup) {
  const bodyPx = Math.max(1, Math.round(s.fontSize))
  const fallbackW = Math.max(1, Math.min(s.maxWidth, 360))
  const fallbackH = Math.max(s.lineH, Math.round(fallbackW * 0.6))
  for (const w of words) {
    if (w.imageUrl) {
      const entry = s.images.get(w.imageUrl)
      let drawW = fallbackW
      let drawH = fallbackH
      if (entry) {
        const scale = Math.min(1, s.maxWidth / entry.w)
        drawW = Math.round(entry.w * scale)
        drawH = Math.round(entry.h * scale)
      }
      w.imageW = drawW
      w.imageH = drawH
      w.pixelWidth = Math.max(1, drawW)
      w.breakAfter = true
      w.breakAfterRows = Math.max(1, Math.ceil(drawH / s.lineH))
      continue
    }
    const unit = s.unitWidths[s.widthIds[w.tokenIndex]]
    w.pixelWidth = w.baseScale === 1
      ? unit * bodyPx
      : unit * Math.max(1, Math.round(s.fontSize * w.baseScale)) + (headingTail(w) ? s.spaceW : 0)
  }
}

type Case = { words: Word[]; ladder: boolean; paragraphBreakRows: number; gapRows: number; pin?: { index: number; x: number } }

type Snapshot = { x: Float64Array; y: Float64Array; width: Float64Array; maxRow: number }

function snapshot(words: Word[], maxRow: number): Snapshot {
  const x = new Float64Array(words.length)
  const y = new Float64Array(words.length)
  const width = new Float64Array(words.length)
  words.forEach((w, i) => { x[i] = w.targetX; y[i] = w.targetY; width[i] = w.pixelWidth })
  return { x, y, width, maxRow }
}

function reference(s: Setup, c: Case): Snapshot {
  measureImagesAndText(c.words, s)
  const metrics: Metrics = { charW: 10, lineH: s.lineH, maxCols: s.maxWidth, padX: 0, padY: 0, spaceW: s.spaceW }
  const ctx: LayoutContext = { model: s.model, metrics, words: c.words, paragraphBreakRows: c.paragraphBreakRows, pin: c.pin, gapRows: c.gapRows }
  const { maxRow } = c.ladder ? layoutLadderPixels(ctx) : layoutReaderPixels(ctx)
  return snapshot(c.words, maxRow)
}

function paramsOf(s: Setup, c: Case): FlowParams {
  return {
    unitWidths: s.unitWidths,
    fontSize: s.fontSize,
    spaceW: s.spaceW,
    lineH: s.lineH,
    maxWidth: s.maxWidth,
    indentShare: c.ladder ? 0.18 : 0,
    paragraphBreakRows: c.paragraphBreakRows,
    gapRows: c.gapRows,
    pin: c.pin,
  }
}

function viaFlow(r: Rand, s: Setup, c: Case): { snap: Snapshot; flow: Flow; layout: FlowLayout } {
  for (const w of c.words) {
    w.targetX = Number.NaN
    w.targetY = -7
    if (!w.imageUrl) w.pixelWidth = Number.NaN
  }
  const flow = buildFlow(c.words, s.widthIds)
  const params = paramsOf(s, c)
  const layout = measureFlow(flow, params)
  const order = Array.from({ length: flow.blockCount }, (_, i) => i)
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1))
    ;[order[i], order[j]] = [order[j], order[i]]
  }
  for (const b of order) placeBlock(flow, layout, params, b)
  return { snap: snapshot(c.words, layout.maxRow), flow, layout }
}

function firstMismatch(a: Snapshot, b: Snapshot): string | null {
  if (a.maxRow !== b.maxRow) return `maxRow ${a.maxRow} vs ${b.maxRow}`
  for (let i = 0; i < a.x.length; i++) {
    if (!Object.is(a.x[i], b.x[i]) || !Object.is(a.y[i], b.y[i]) || !Object.is(a.width[i], b.width[i])) {
      return `word ${i}: ref (${a.x[i]}, ${a.y[i]}, ${a.width[i]}) flow (${b.x[i]}, ${b.y[i]}, ${b.width[i]})`
    }
  }
  return null
}

function tableMismatch(c: Case, s: Setup, flow: Flow, layout: FlowLayout): string | null {
  const { words } = c
  const start: number[] = []
  const row: number[] = []
  const left: number[] = []
  const right: number[] = []
  for (let i = 0; i < words.length; i++) {
    const w = words[i]
    if (i === 0 || words[i - 1].targetY !== w.targetY) {
      start.push(i)
      row.push(w.targetY)
      left.push(w.targetX)
      right.push(0)
    }
    right[right.length - 1] = w.targetX + w.pixelWidth - (w.spaceAfter ? s.spaceW : 0)
  }
  if (layout.lineCount !== start.length) return `lineCount ${layout.lineCount} vs ${start.length}`
  for (let l = 0; l < start.length; l++) {
    if (layout.lineStart[l] !== start[l] || layout.lineRow[l] !== row[l] || !Object.is(layout.lineLeft[l], left[l]) || !Object.is(layout.lineRight[l], right[l])) {
      return `line ${l}: (${start[l]}, ${row[l]}, ${left[l]}, ${right[l]}) vs (${layout.lineStart[l]}, ${layout.lineRow[l]}, ${layout.lineLeft[l]}, ${layout.lineRight[l]})`
    }
    const probe = row[l] + (l + 1 < start.length ? Math.floor((row[l + 1] - row[l]) / 2) : 0)
    if (lineAtRow(layout, probe) !== l) return `lineAtRow(${probe}) = ${lineAtRow(layout, probe)}, want ${l}`
  }
  for (let b = 0; b < flow.blockCount; b++) {
    const first = words[flow.blockStart[b]]
    if (layout.blockRow[b] !== first.targetY) return `blockRow[${b}] ${layout.blockRow[b]} vs ${first.targetY}`
    for (let i = flow.blockStart[b]; i < flow.blockStart[b + 1]; i++) if (blockOfWord(flow, i) !== b) return `blockOfWord(${i}) = ${blockOfWord(flow, i)}, block ${b}`
    const found = blockOfRow(layout, first.targetY)
    if (found < b || layout.blockRow[found] !== first.targetY) return `blockOfRow(${first.targetY}) = ${found}, block ${b}`
  }
  return null
}

function pinFor(r: Rand, words: Word[], maxWidth: number): { index: number; x: number } | undefined {
  const x = Math.round(r() * (maxWidth + 120) - 60) + (r() < 0.5 ? 0.37 : 0)
  if (r() < 0.1) return { index: int(r, -2, words.length + 2), x }
  const candidates: number[] = []
  for (let i = 1; i < words.length; i++) if (words[i - 1].paragraphIndex === words[i].paragraphIndex) candidates.push(i)
  if (candidates.length === 0) return undefined
  return { index: pick(r, candidates), x }
}

function threadOf(r: Rand, model: DocumentModel): Word[] {
  const keep = r() * 0.8 + 0.1
  const words: Word[] = []
  for (const sentence of model.wordsBySentence) if (sentence && r() < keep) words.push(...sentence)
  return words
}

function setupFor(r: Rand): Setup {
  const roll = r()
  const model = roll < 0.6
    ? parseDocument(markdownToParagraphs(randomMarkdown(r)), true)
    : roll < 0.85
      ? parseMarkdownText(markdownToReadingText(randomMarkdown(r)))
      : parseText(randomPlain(r))
  if (r() < 0.15) {
    for (const w of model.words) if (!w.imageUrl && w.breakAfter && r() < 0.5) w.breakAfter = false
  }
  const { widthIds, sample } = internWidthTokens(model.words)
  const fontSize = r() < 0.3 ? pick(r, [10, 17.5, 16, 40, 12.25]) : 10 + r() * 30
  const images = new Map<string, { w: number; h: number } | null>()
  for (let i = 0; i < 4; i++) images.set(`http://e.com/${i}.png`, r() < 0.3 ? null : { w: int(r, 1, 1600), h: int(r, 1, 1200) })
  return {
    model,
    widthIds,
    unitWidths: fakeUnitWidths(sample),
    fontSize,
    spaceW: fontSize * 0.2731,
    lineH: fontSize * pick(r, [1.5, 1.37, 1.618]),
    maxWidth: r() < 0.8 ? int(r, 200, 1100) : 200 + r() * 900,
    images,
  }
}

const MASTER_SEED = Number(process.env.FLOW_SEED ?? 20261211)
const DOCS = 400

describe('flow layout matches layoutPixels exactly', () => {
  test(`${DOCS} random documents, seed ${MASTER_SEED}`, () => {
    let cases = 0
    let pinned = 0
    for (let d = 0; d < DOCS; d++) {
      const seed = (MASTER_SEED + d * 7919) >>> 0
      const r = rng(seed)
      const s = setupFor(r)
      for (const ladder of [false, true]) {
        const variants: Case[] = []
        const pbr = () => pick(r, [0, 1, 2])
        variants.push({ words: s.model.words, ladder, paragraphBreakRows: pbr(), gapRows: 0 })
        variants.push({ words: s.model.words, ladder, paragraphBreakRows: pbr(), gapRows: 0, pin: pinFor(r, s.model.words, s.maxWidth) })
        const thread = threadOf(r, s.model)
        variants.push({ words: thread, ladder, paragraphBreakRows: pbr(), gapRows: 3, pin: r() < 0.5 ? pinFor(r, thread, s.maxWidth) : undefined })
        for (const c of variants) {
          const want = reference(s, c)
          const { snap, flow, layout } = viaFlow(r, s, c)
          const where = `seed ${seed} ladder ${ladder} pin ${JSON.stringify(c.pin)} words ${c.words.length}`
          expect(`${where} ${firstMismatch(want, snap)}`).toBe(`${where} null`)
          expect(`${where} ${tableMismatch(c, s, flow, layout)}`).toBe(`${where} null`)
          cases++
          if (c.pin && layout.pinFrom >= 0) pinned++
        }
      }
    }
    expect(cases).toBe(DOCS * 6)
    expect(pinned).toBeGreaterThan(DOCS / 2)
  })

  test('reuse keeps arrays when sizes fit', () => {
    const r = rng(7)
    let s = setupFor(r)
    while (s.model.words.length < 50) s = setupFor(r)
    const c: Case = { words: s.model.words, ladder: true, paragraphBreakRows: 1, gapRows: 0 }
    measureImagesAndText(c.words, s)
    const flow = buildFlow(c.words, s.widthIds)
    const first = measureFlow(flow, paramsOf(s, c))
    const arrays = [first.blockRow, first.blockX, first.blockIndent, first.lineStart, first.lineRow, first.lineLeft, first.lineRight, first.idWidth, first.idAdvance, first.scalePx]
    const second = measureFlow(flow, { ...paramsOf(s, c), fontSize: s.fontSize + 3, maxWidth: s.maxWidth + 40 }, first)
    expect(second).toBe(first)
    const after = [second.blockRow, second.blockX, second.blockIndent, second.lineStart, second.lineRow, second.lineLeft, second.lineRight, second.idWidth, second.idAdvance, second.scalePx]
    after.forEach((a, i) => expect(a).toBe(arrays[i]))
  })

  test('a width id shared by two font scales is refused', () => {
    const model = parseMarkdownText('# Same\n\nSame')
    expect(() => buildFlow(model.words, new Int32Array(model.words.length))).toThrow()
  })
})
