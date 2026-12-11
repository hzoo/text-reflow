import { markdownToParagraphs, parseDocument, type Word } from '../src/syntaxExploder/document'
import { layoutLadderPixels, layoutReaderPixels } from '../src/syntaxExploder/layouts'
import { buildFlow, measureFlow, placeBlock, type FlowParams } from '../src/syntaxExploder/flow'

const VOCAB = ['the', 'a', 'reading', 'camera', 'rig', 'for', 'prose', 'is', 'sentence.', 'tracking', 'shot,', 'anchored', 'focus.', 'and', 'everything', 'else', 'shifts', 'around', 'it;', 'eyes', 'never', 'travel', 'beyond', 'current']

function document(words: number): string {
  let seed = 12345
  const next = () => {
    seed = (seed + 0x6d2b79f5) >>> 0
    let t = Math.imul(seed ^ (seed >>> 15), seed | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const out: string[] = []
  let made = 0
  while (made < words) {
    if (next() < 0.03) out.push(`## Chapter ${out.length}`)
    const n = 20 + Math.floor(next() * 140)
    const para: string[] = []
    for (let i = 0; i < n; i++) {
      const w = next() < 0.5 ? VOCAB[Math.floor(next() * VOCAB.length)] : Math.floor(next() * next() * 60000).toString(36)
      para.push(next() < 0.04 ? `**${w}**` : next() < 0.04 ? `*${w}*` : w)
    }
    out.push(para.join(' '))
    made += n
  }
  return out.join('\n\n')
}

function intern(words: Word[]): { widthIds: Int32Array; unitWidths: Float64Array } {
  const index = new Map<string, number>()
  const widthIds = new Int32Array(words.length)
  const units: number[] = []
  for (let i = 0; i < words.length; i++) {
    const w = words[i]
    const key = `${w.fontStyle}|${w.fontWeight}|${w.baseScale}|${w.displayText}`
    let id = index.get(key)
    if (id === undefined) {
      id = index.size
      index.set(key, id)
      let width = 0
      for (let c = 0; c < w.displayText.length; c++) width += 0.3 + (w.displayText.charCodeAt(c) % 7) * 0.031
      units.push(width)
    }
    widthIds[i] = id
  }
  return { widthIds, unitWidths: Float64Array.from(units) }
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b)
  return s[s.length >> 1]
}

function time(runs: number, fn: (run: number) => void): number {
  for (let i = 0; i < 5; i++) fn(i)
  const samples: number[] = []
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now()
    fn(i)
    samples.push(performance.now() - t0)
  }
  return median(samples)
}

for (const target of [150_000, 400_000]) {
  const model = parseDocument(markdownToParagraphs(document(target)), true)
  const words = model.words
  const { widthIds, unitWidths } = intern(words)
  const fontSizes = [17, 18.5, 20, 16]
  const widths = [640, 700, 760, 820]

  const t0 = performance.now()
  const flow = buildFlow(words, widthIds)
  const buildMs = performance.now() - t0

  const params = (run: number, ladder: boolean): FlowParams => ({
    unitWidths,
    fontSize: fontSizes[run % 4],
    spaceW: 4.7,
    lineH: 27,
    maxWidth: widths[run % 4],
    indentShare: ladder ? 0.18 : 0,
    paragraphBreakRows: 1,
    gapRows: 0,
  })

  let layout = measureFlow(flow, params(0, false))
  const measureMs = time(15, (run) => { layout = measureFlow(flow, params(run, false), layout) })
  const measureLadderMs = time(15, (run) => { layout = measureFlow(flow, params(run, true), layout) })

  const mid = flow.blockCount >> 1
  const placeOnly: number[] = []
  time(15, (run) => {
    const p = params(run, false)
    layout = measureFlow(flow, p, layout)
    const t = performance.now()
    for (let b = mid; b < mid + 30; b++) placeBlock(flow, layout, p, b)
    placeOnly.push(performance.now() - t)
  })

  const fullMs = (ladder: boolean) => time(15, (run) => {
    const fontSize = fontSizes[run % 4]
    const bodyPx = Math.max(1, Math.round(fontSize))
    for (let i = 0; i < words.length; i++) {
      const w = words[i]
      const unit = unitWidths[widthIds[w.tokenIndex]]
      w.pixelWidth = w.baseScale === 1
        ? unit * bodyPx
        : unit * Math.max(1, Math.round(fontSize * w.baseScale)) + (w.baseScale > 1.03 && w.displayText.endsWith(' ') ? 4.7 : 0)
    }
    const ctx = { model, metrics: { charW: 10, lineH: 27, maxCols: widths[run % 4], padX: 0, padY: 0, spaceW: 4.7 }, paragraphBreakRows: 1 }
    if (ladder) layoutLadderPixels(ctx)
    else layoutReaderPixels(ctx)
  })

  console.log(`${words.length} words, ${flow.blockCount} blocks, ${flow.idCount} width ids, ${layout.lineCount} lines`)
  console.log(`  buildFlow (once)          ${buildMs.toFixed(2)} ms`)
  console.log(`  measureFlow reader        ${measureMs.toFixed(2)} ms`)
  console.log(`  measureFlow ladder        ${measureLadderMs.toFixed(2)} ms`)
  console.log(`  placeBlock x30            ${median(placeOnly).toFixed(3)} ms`)
  console.log(`  measureWords+layout reader ${fullMs(false).toFixed(2)} ms`)
  console.log(`  measureWords+layout ladder ${fullMs(true).toFixed(2)} ms`)
}
