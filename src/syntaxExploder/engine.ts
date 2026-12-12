import type { BeatId, FocusStyleId, Metrics } from './experiments'
import { createRenderer, type CanvasTheme } from './engine-render'
import { blockOfRow, blockOfWord, buildFlow, lineAtRow, measureFlow, placeBlock, sliceFlow, type Flow, type FlowLayout, type FlowParams } from './flow'
import type { DocumentModel, Word } from './document'
import { NO_SEARCH, search, searchText as searchTextOf, type SearchResult } from './search'
import { computeNextIndex, computePrevIndex, computeLastIndex, clampIndex } from './engine-sentences'
import { blockStep, rowNear, type Concordance } from './concordance'

type ImageCacheEntry = {
  img: HTMLImageElement
  status: 'loading' | 'loaded' | 'error'
  naturalWidth: number
  naturalHeight: number
}

type EngineOpts = {
  canvas: HTMLCanvasElement
  words: DocumentModel
  fontFamily?: string
  maxContentWidth?: number
  fontSizing?: FontSizing
}

export type FontSizing = { kind: 'manual'; size: number } | { kind: 'auto' }

type EngineStateUpdate = {
  model?: DocumentModel
  scope?: LayoutScope
  fontFamily?: string
  maxContentWidth?: number
  fontSizing?: FontSizing
  beat?: BeatId
  bottomReserve?: number
  debug?: boolean
}

type Sequence = { flow: Flow; placed: Int32Array; units: number; sectionScale: number }

type LayoutScope =
  | { mode: 'full'; paragraphBreakRows: number }
  | { mode: 'paragraph'; paragraphIndex: number; sentenceOffset: number; sentenceCount: number }

function clampFontSize(size: number): number {
  return Number.isFinite(size) ? Math.max(10, Math.min(128, size)) : 18
}

function sameScope(a: LayoutScope, b: LayoutScope): boolean {
  if (a.mode === 'full') return b.mode === 'full' && a.paragraphBreakRows === b.paragraphBreakRows
  return b.mode === 'paragraph' && a.paragraphIndex === b.paragraphIndex
    && a.sentenceOffset === b.sentenceOffset && a.sentenceCount === b.sentenceCount
}

type SettledBars = { toLine: number; focusStart: number; focusEnd: number; path: Path2D; apart: number[] }

export function columnGutter(maxCols: number) {
  return Math.max(64, maxCols * 0.12)
}

export function createEngine({ canvas, words: initialModel, fontFamily: fontOverride, maxContentWidth: maxWidthOverride, fontSizing }: EngineOpts) {
  const context = canvas.getContext('2d')
  if (!context) throw new Error('2D context not available')
  const ctx = context

  let running = false
  let destroyed = false
  let beat: BeatId = 'reader'
  let focusStyle: FocusStyleId = 'gray'
  let debug = false

  let hoveredSentence: number | null = null
  let model = initialModel
  let scope: LayoutScope = { mode: 'full', paragraphBreakRows: 0 }
  let sentenceOffset = 0
  let sentenceCountInScope = model.sentenceCount
  let paragraphBreakRows = 0
  let visibleWords: Word[] = model.words

  const lightTheme: CanvasTheme = {
    text: '#111',
    link: '#1a5fb4',
    redacted: 'rgba(0, 0, 0, 0.1)',
    highlight: '#4f46e5',
    imageBg: '#f1f1f1',
    imageBorder: '#c9c9c9',
    imageText: '#666',
  }

  const darkTheme: CanvasTheme = {
    text: '#f5f2eb',
    link: '#86b7ff',
    redacted: 'rgba(255, 255, 255, 0.12)',
    highlight: '#818cf8',
    imageBg: '#1b1c1f',
    imageBorder: '#3a3d44',
    imageText: '#c3c7cf',
  }

  const theme = { ...lightTheme }
  const colorSchemeQuery = window.matchMedia?.('(prefers-color-scheme: dark)') ?? null
  const applyTheme = () => {
    Object.assign(theme, colorSchemeQuery?.matches ? darkTheme : lightTheme)
    invalidate()
  }
  const handleColorSchemeChange = () => applyTheme()

  let onStateChange: ((beat: BeatId, focusStyle: FocusStyleId, sentence: number | null, total: number) => void) | null = null
  let     onLayout: (() => void) | null = null
  let lastLayoutNotify = 0
  const LAYOUT_NOTIFY_THROTTLE = 200 // ms
  let maxContentWidth = maxWidthOverride ?? 720
  let fontSize = fontSizing?.kind === 'manual' ? clampFontSize(fontSizing.size) : 18
  let laidOutFontSize = fontSize
  let autoFont = fontSizing?.kind === 'auto'
  let bottomReserve = 0 // Space to reserve at bottom (for HUD on mobile)
  // Controls both vertical block alignment and sentence-following behavior
  let sentenceFollowMode: 'center' | 'reveal' = 'center'
  const defaultFontFamily = 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace'
  let fontFamily = fontOverride || defaultFontFamily
  const SCALE_EPS = 1.01
  const AUTO_FIT_MIN_PX = 10
  const AUTO_FIT_MAX_PX = 128

  // Cached font string to avoid allocation in hot loop
  let fontString = ''
  const fontCache = new Map<string, string>()

  const WIDTH_REFERENCE_PX = 100
  let widthIds = new Int32Array(0)
  let unitWidths = new Float64Array(0)
  let unitsVersion = 0
  let sequence: Sequence
  let fullSequence: Sequence | null = null
  let layout: FlowLayout | undefined
  let measured: Flow | null = null
  let params: FlowParams
  let epoch = 0
  let placements = 0
  const FOCUS_REACH_PX = 32

  // Performance timing metrics (exposed for HUD)
  // Rolling average over last N samples
  const PERF_WINDOW = 10
  const perfSamples = {
    updateWordColsMs: [] as number[],
    applyScopeMs: [] as number[],
    layoutMs: [] as number[],
  }
  function addPerfSample(key: keyof typeof perfSamples, value: number) {
    const arr = perfSamples[key]
    arr.push(value)
    if (arr.length > PERF_WINDOW) arr.shift()
  }
  function getPerfAvg(key: keyof typeof perfSamples): number {
    const arr = perfSamples[key]
    if (arr.length === 0) return 0
    return arr.reduce((a, b) => a + b, 0) / arr.length
  }

  // Cached sentence centers for magnify mode
  const imageCache = new Map<string, ImageCacheEntry>()
  let imageRelayoutPending = false

  let needsRedraw = true
  let rafId = 0
  let batchDepth = 0
  let stateDirty = false
  
  let warnedNonFiniteWidth = false
  let warnedNonFiniteLineH = false


  function notifyStateChange() {
    if (batchDepth > 0) {
      stateDirty = true
      return
    }
    onStateChange?.(beat, focusStyle, hoveredSentence, sentenceCountInScope)
    stateDirty = false
  }

  function batch(fn: () => void) {
    batchDepth++
    try {
      fn()
    } finally {
      batchDepth--
      if (batchDepth === 0 && stateDirty) {
        notifyStateChange()
      }
    }
  }

  function requestFrame() {
    if (!running || rafId) return
    last = performance.now()
    rafId = requestAnimationFrame(frame)
  }

  function invalidate() {
    needsRedraw = true
    requestFrame()
  }

  function scheduleImageRelayout() {
    if (destroyed || imageRelayoutPending) return
    imageRelayoutPending = true
    requestAnimationFrame(() => {
      imageRelayoutPending = false
      if (destroyed) return
      layoutForSettings(true, false)
      notifyStateChange()
    })
  }

  function ensureImage(url: string): ImageCacheEntry {
    const existing = imageCache.get(url)
    if (existing) return existing
    const img = new Image()
    const entry: ImageCacheEntry = {
      img,
      status: 'loading',
      naturalWidth: 0,
      naturalHeight: 0,
    }
    imageCache.set(url, entry)
    img.decoding = 'async'
    img.onload = () => {
      entry.status = 'loaded'
      entry.naturalWidth = img.naturalWidth || 0
      entry.naturalHeight = img.naturalHeight || 0
      if (imageCache.get(url) !== entry) return
      scheduleImageRelayout()
    }
    img.onerror = () => {
      entry.status = 'error'
      scheduleImageRelayout()
    }
    img.src = url
    return entry
  }

  const metrics: Metrics = {
    charW: 10,
    lineH: 18,
    maxCols: 80, // recalculated in measureFont
    padX: 24,
    padY: 24,
    spaceW: 10,
  }

  const EPS = 0.001
  const LN_0_0001 = Math.log(0.0003)
  const LN_0_001 = Math.log(0.002)
  let animPadY = 24
  let animPadX = 24
  let panY = 0
  let animPanY = 0
  let zoom = 1
  let animZoom = 1
  const ZOOM_TEXT_MIN_PX = 5
  const ZOOM_TEXT_FULL_PX = 7
  const ZOOM_MIN_LINE_PX = 1.5
  const ZOOM_MIN_MAP_LINE_PX = 0.3
  const MAP_BLOCK_LINE_PX = 1.1
  let moveSpeed = 1
  let panSpeed = 1
  let focusSpeed = 1
  const DIM_ALPHA = 0.35
  const SIDE_ALPHA = 0.2
  const CONTEXT_ALPHA = 0.6
  const FAINT_ALPHA = 0.35
  const NO_SPAN = { start: 0, end: 0 }
  let sideShow = 1
  const stripShow = new Map<number, number>()
  const RUNG_STEP_TEXT = 0.82
  const RUNG_STEP_BARS = 0.6
  const RUNG_SLACK = 0.06
  const GLIDE_RAMP = 0.1
  const MAP_SPAN = 2.2
  const TILE_FADE_S = 0.3
  const TILE_FADE_ZOOM = Math.log(1.5)
  let rungs = new Float64Array(8)
  let mapRung = 0
  let rung = 0
  let tileFade = 1
  let tileShot: HTMLCanvasElement | null = null
  let shotZoom = 1
  let shotLive = false
  let coreFrom = 0
  let coreTo = 0
  let drawnZoom = 1
  let camX = 0
  let camY = 0
  let camShiftX = 0
  let camShiftY = 0
  let camAt = 1
  let shotCamX = 0
  let shotCamY = 0
  let drawnCamX = 0
  let drawnCamY = 0
  const previewBox = new Float64Array(4)
  const segAt = new Int32Array(6)
  let lineRuns: string[] = []
  const bars = new Map<number, SettledBars>()
  let barsEpoch = -1
  let barsThin = 0
  let lineRunsEpoch = -1
  const focusFade = new Map<number, number>()
  let wrapPin: { word: Word; x: number } | null = null
  let reflowDip = 0
  let isolate = false
  let freeScrollUntil = 0
  let isolateAmount = 0
  const paragraphShow = new Map<number, number>()
  let searchHits: Int32Array | null = null
  let searchText: string[] | null = null
  let marks = new Int32Array(0)
  let onJump: ((fromGlobalSentence: number, toGlobalSentence: number) => void) | null = null
  let onZoom: ((zoomedOut: boolean) => void) | null = null
  let onWordPick: ((text: string) => void) | null = null
  let reportedZoomedOut = false
  let fullFocusPush = false
  let colCount = 0
  let colMaxRows = 0
  let colStartWord = new Int32Array(0)
  let colStartRow = new Int32Array(0)
  let colX = new Float64Array(0)
  let runCount = 0
  let runStartCol = new Int32Array(0)
  let runLabels: string[] = []
  let runFits: ({ ends: number[]; widths: number[]; full: number } | null)[] = []
  let lineCut = new Uint8Array(0)
  let anchorCol = 0
  let anchorRow = 0
  let colMeanRows = 0
  let colStartLine = new Int32Array(0)
  let hoverCol = -1
  let thread: Int32Array | null = null
  let threadWords: Word[] = []
  let threadSequence: Sequence | null = null
  let threadCore: Uint8Array | null = null
  let threadCoreCount = 0
  let enter = 1
  let pinFrom = 0
  let pinTo = 0
  let omitting = false
  let kwic: Concordance | null = null
  let kwicRow = 0
  let kwicColumn = 0
  let kwicShift = 0
  let onRowPick: (() => void) | null = null
  let shot: HTMLCanvasElement | null = null
  const THREAD_GAP_ROWS = 3
  const PREVIEW_HEIGHT = 64
  const PREVIEW_LINE_PX = 21
  let hoverSentence = -1
  let preview: { sentence: number; width: number; font: string; lines: string[]; widths: number[] } | null = null
  let sections: { sentence: number; title: string }[] | null = null
  let keptPin: { pin: { word: Word; x: number } | null } | null = null
  let mapScroll = 0

  function applyDPR() {
    // Cap DPR at 2 for mobile perf (3x is 2.25x more pixels than 2x)
    const dpr = Math.min(Math.max(1, window.devicePixelRatio || 1), 2)
    const w = Math.floor(window.innerWidth)
    const h = Math.floor(window.innerHeight)

    canvas.style.width = `${w}px`
    canvas.style.height = `${h}px`
    canvas.width = Math.floor(w * dpr)
    canvas.height = Math.floor(h * dpr)

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    needsRedraw = true
  }

  function measureFont() {
    if (!Number.isFinite(fontSize)) {
      fontSize = 18
      if (!warnedNonFiniteWidth) {
        warnedNonFiniteWidth = true
        console.error('[engine] non-finite fontSize; resetting to 18')
      }
    }
    ctx.textBaseline = 'top'
    fontString = `${fontSize}px ${fontFamily}`
    ctx.font = fontString
    fontCache.clear()
    fontCache.set(`normal|normal|${fontSize}`, fontString)

    const sample = 'abcdefghijklmnopqrstuvwxyz'
    const sampleWidth = ctx.measureText(sample).width
    metrics.charW = sampleWidth ? sampleWidth / sample.length : fontSize * 0.6
    
    // Measure standard space width for body text (scale 1.0)
    metrics.spaceW = ctx.measureText(' ').width

    const m = ctx.measureText('M')
    const ascent = m.actualBoundingBoxAscent || fontSize * 0.75
    const descent = m.actualBoundingBoxDescent || fontSize * 0.25
    const nextLineH = Math.max(fontSize, (ascent + descent) * 1.35)
    if (Number.isFinite(nextLineH) && nextLineH > 1) {
      metrics.lineH = nextLineH
    } else {
      metrics.lineH = Math.max(12, fontSize)
      if (!warnedNonFiniteLineH) {
        warnedNonFiniteLineH = true
        console.error('[engine] non-finite lineH; using fallback', { nextLineH, fontSize, fontFamily })
      }
    }

    // Responsive: always fit within viewport
    const minPad = Math.max(16, Math.min(32, window.innerWidth * 0.04))
    const viewportWidth = window.innerWidth - minPad * 2

    // Cap content width to viewport
    const safeMaxWidth = Number.isFinite(maxContentWidth) ? maxContentWidth : 720
    const effectiveMaxWidth = Math.min(viewportWidth, safeMaxWidth)

    // Layout width is in pixels (maxCols == maxWidthPx)
    const effective = Number.isFinite(effectiveMaxWidth) ? effectiveMaxWidth : 720
    const nextMaxCols = Math.max(200, Math.floor(effective))
    metrics.maxCols = nextMaxCols

    // Center block horizontally
    metrics.padX = Math.max(minPad, Math.floor((window.innerWidth - metrics.maxCols) / 2))

    // Vertical padding uses cached maxRow (avoids re-scanning words)
    updateVerticalPadding()
  }

  function internWidthTokens() {
    const words = model.words
    const index = new Map<string, number>()
    widthIds = new Int32Array(words.length)
    for (let i = 0; i < words.length; i++) {
      const w = words[i]
      const key = `${w.fontStyle}|${w.fontWeight}|${w.baseScale}|${w.displayText}`
      let id = index.get(key)
      if (id === undefined) {
        id = index.size
        index.set(key, id)
      }
      widthIds[i] = id
    }
    unitWidths = new Float64Array(index.size)
    unitsVersion++
    fullSequence = null
  }

  function headingTail(w: Word): boolean {
    return w.baseScale > 1.03 && w.displayText.endsWith(' ')
  }

  function measureUnitWidth(w: Word): number {
    const stylePart = w.fontStyle === 'normal' ? '' : `${w.fontStyle} `
    const weightPart = w.fontWeight === 'normal' ? '' : `${w.fontWeight} `
    ctx.font = `${stylePart}${weightPart}${WIDTH_REFERENCE_PX}px ${fontFamily}`
    const width = ctx.measureText(headingTail(w) ? w.displayText.trimEnd() : w.displayText).width / WIDTH_REFERENCE_PX
    return Number.isFinite(width) && width > 0 ? width : 1 / WIDTH_REFERENCE_PX
  }

  /** Update vertical padding using cached lastLayoutMaxRow */
  function updateVerticalPadding() {
    if (sentenceFollowMode === 'reveal') {
      metrics.padY = 16
      return
    }
    const availableHeight = window.innerHeight - bottomReserve
    const blockH = (lastLayoutMaxRow + 1) * metrics.lineH
    metrics.padY = Math.max(16, Math.floor((availableHeight - blockH) / 2))
  }

  function sequenceFor(words: Word[]): Sequence {
    if (words === model.words && fullSequence) return fullSequence
    if (words === threadWords && threadSequence) return threadSequence
    const flow = buildFlow(words, widthIds)
    const next = { flow, placed: new Int32Array(flow.blockCount), units: -1, sectionScale: -1 }
    if (words === model.words) fullSequence = next
    return next
  }

  function measureUnits(seq: Sequence) {
    if (seq.units === unitsVersion) return
    const { words, widthId, count } = seq.flow
    const table = unitWidths
    for (let i = 0; i < count; i++) {
      const id = widthId[i]
      if (table[id] === 0 && !words[i].imageUrl) table[id] = measureUnitWidth(words[i])
    }
    seq.units = unitsVersion
    ctx.font = fontString
  }

  function sizeImages(flow: Flow) {
    const blockW = Number.isFinite(metrics.maxCols) ? metrics.maxCols : Math.max(200, window.innerWidth)
    const fallbackW = Math.max(1, Math.min(blockW, 360))
    const fallbackH = Math.max(metrics.lineH, Math.round(fallbackW * 0.6))
    for (let k = 0; k < flow.images.length; k++) {
      const w = flow.words[flow.images[k]]
      const entry = imageCache.get(w.imageUrl!)
      let drawW = fallbackW
      let drawH = fallbackH
      if (entry && entry.status === 'loaded' && entry.naturalWidth > 0 && entry.naturalHeight > 0) {
        const scale = Math.min(1, blockW / entry.naturalWidth)
        drawW = Math.round(entry.naturalWidth * scale)
        drawH = Math.round(entry.naturalHeight * scale)
      }
      w.imageW = drawW
      w.imageH = drawH
      w.pixelWidth = Math.max(1, drawW)
      w.breakAfter = true
      w.breakAfterRows = Math.max(1, Math.ceil(drawH / metrics.lineH))
    }
  }

  function measureLayout() {
    const t0 = performance.now()
    const flow = sequence.flow
    sizeImages(flow)
    measureUnits(sequence)
    params = {
      unitWidths,
      fontSize,
      spaceW: metrics.spaceW,
      lineH: metrics.lineH,
      maxWidth: metrics.maxCols,
      indentShare: beat === 'ladder' ? 0.18 : 0,
      paragraphBreakRows,
      gapRows: thread ? THREAD_GAP_ROWS : 0,
      pin: layoutPin(),
    }
    layout = measureFlow(flow, params, layout)
    measured = flow
    epoch++
    addPerfSample('updateWordColsMs', performance.now() - t0)
  }

  function laidOut(): boolean {
    return measured === sequence.flow
  }

  function ensureBlock(b: number) {
    if (sequence.placed[b] === epoch) return
    placeBlock(sequence.flow, layout!, params, b)
    sequence.placed[b] = epoch
    placements++
  }

  function ensureWords(from: number, to: number) {
    if (from >= to) return
    const flow = sequence.flow
    for (let b = blockOfWord(flow, from), last = blockOfWord(flow, to - 1); b <= last; b++) ensureBlock(b)
  }

  function placeLines(fromLine: number, toLine: number) {
    const flow = sequence.flow
    const { lineStart } = layout!
    for (let b = blockOfWord(flow, lineStart[fromLine]), last = blockOfWord(flow, lineStart[toLine] - 1); b <= last; b++) ensureBlock(b)
  }

  function ensureRows(top: number, bottom: number): { start: number; end: number } {
    const { blockStart } = sequence.flow
    const first = Math.max(0, blockOfRow(layout!, top))
    const last = Math.max(first, blockOfRow(layout!, bottom))
    for (let b = first; b <= last; b++) ensureBlock(b)
    return { start: blockStart[first], end: blockStart[last + 1] }
  }

  function visibleRange(margin: number): { start: number; end: number } {
    const words = visibleWords
    if (words.length === 0 || !laidOut()) return { start: 0, end: 0 }
    const lineH = metrics.lineH
    const origin = animPadY + animPanY
    const viewportTop = renderState.viewTop - margin
    const viewportBottom = renderState.viewBottom + margin
    const placed = ensureRows(
      Math.floor((viewportTop - origin - FOCUS_REACH_PX) / lineH) - 3,
      Math.ceil((viewportBottom - origin + FOCUS_REACH_PX) / lineH) + 1,
    )
    const wordTop = (w: Word) => origin + w.targetY * lineH + w.focusDy
    let lo = placed.start
    let hi = placed.end
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      const w = words[mid]
      if (wordTop(w) + (w.imageH || lineH) * w.baseScale < viewportTop) lo = mid + 1
      else hi = mid
    }
    const start = lo
    hi = placed.end
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (wordTop(words[mid]) <= viewportBottom) lo = mid + 1
      else hi = mid
    }
    return { start, end: lo }
  }

  function hotRange() {
    return visibleRange(HOT_RANGE_MARGIN_ROWS * metrics.lineH)
  }

  function indexInFlow(word: Word): number {
    if (visibleWords.length === 0) return -1
    const index = indexOfWord(word)
    return visibleWords[index] === word ? index : -1
  }

  function firstLineAtRow(lo: number, hi: number, row: number) {
    return Math.max(lo, Math.min(hi, lineAtRow(layout!, Math.ceil(row) - 1) + 1))
  }

  function firstWordAtRow(lo: number, hi: number, row: number) {
    return Math.max(lo, Math.min(hi, layout!.lineStart[lineAtRow(layout!, Math.ceil(row) - 1) + 1]))
  }

  function lineEndX(l: number): number {
    const { words, widthId } = sequence.flow
    const j = layout!.lineStart[l + 1] - 1
    const w = words[j]
    const width = w.imageUrl ? w.pixelWidth : layout!.idWidth[widthId[j]]
    const x = Math.round(layout!.lineRight[l] - width + (w.spaceAfter ? metrics.spaceW : 0))
    return x + Math.max(1, width)
  }

  function getParagraphRows(paragraphIndex: number): { minRow: number; maxRow: number } | null {
    const first = model.wordsByParagraph[paragraphIndex]?.[0]
    if (!first || !laidOut()) return null
    const words = visibleWords
    const index = indexInFlow(first)
    if (index < 0) return null
    let end = index + 1
    while (end < words.length && words[end].paragraphIndex === paragraphIndex) end++
    ensureWords(index, end)
    return { minRow: words[index].targetY, maxRow: words[end - 1].targetY }
  }

  function applyScope(nextScope: LayoutScope) {
    const t0 = performance.now()
    scope = nextScope
    if (scope.mode === 'full') {
      sentenceOffset = 0
      sentenceCountInScope = model.sentenceCount
      paragraphBreakRows = scope.paragraphBreakRows
      visibleWords = model.words
      if (thread) {
        sentenceCountInScope = thread.length
        visibleWords = threadWords
      }
    } else {
      const paragraphIndex = scope.paragraphIndex
      sentenceOffset = scope.sentenceOffset
      sentenceCountInScope = scope.sentenceCount
      paragraphBreakRows = 0
      // O(1) lookup via precomputed wordsByParagraph
      visibleWords = model.wordsByParagraph[paragraphIndex] || []
    }
    if (sequence.flow.words !== visibleWords) sequence = sequenceFor(visibleWords)

    hoveredSentence = clampIndex(hoveredSentence, sentenceCountInScope)

    addPerfSample('applyScopeMs', performance.now() - t0)
  }

  function localOf(sentence: number): number {
    if (!thread) return sentence - sentenceOffset
    const at = threadIndexFrom(sentence)
    return thread[at] === sentence ? at : -1
  }

  function threadIndexFrom(sentence: number, list = thread!): number {
    let lo = 0
    let hi = list.length - 1
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (list[mid] < sentence) lo = mid + 1
      else hi = mid
    }
    return lo
  }

  function sentenceSpan(sentence: number): { start: number; end: number } {
    const local = localOf(sentence)
    const first = model.wordsBySentence[sentence]?.[0]
    const start = local < 0 || local >= sentenceCountInScope || !first ? -1 : indexInFlow(first)
    if (start < 0) return { start: 0, end: 0 }
    const words = visibleWords
    let end = start + 1
    while (end < words.length && words[end].sentenceIndex === sentence) end++
    return { start, end }
  }

  function getSentenceRowBounds(sentence: number): { minRow: number; maxRow: number } {
    const local = localOf(sentence)
    if (local < 0 || local >= sentenceCountInScope || !laidOut()) return { minRow: Infinity, maxRow: -Infinity }
    const { start, end } = sentenceSpan(sentence)
    if (start >= end) return { minRow: 0, maxRow: 0 }
    ensureWords(start, end)
    const words = visibleWords
    let minRow = 2147483647
    let maxRow = -1
    for (let i = start; i < end; i++) {
      const w = words[i]
      const bottomRow = w.targetY + wordRowSpan(w) - 1
      if (w.targetY < minRow) minRow = w.targetY
      if (bottomRow > maxRow) maxRow = bottomRow
    }
    return { minRow, maxRow }
  }

  function findWordNearestViewportCenter(): Word | null {
    if (!laidOut() || layout!.lineCount === 0) return null
    const { lineRow, lineStart, lineCount } = layout!
    const centerScreenY = window.innerHeight / 2
    const distance = (l: number) => Math.abs(metrics.padY + lineRow[l] * metrics.lineH + panY - centerScreenY)
    let l = Math.max(0, lineAtRow(layout!, Math.floor((centerScreenY - metrics.padY - panY) / metrics.lineH)))
    if (l + 1 < lineCount && distance(l + 1) < distance(l)) l++
    ensureWords(lineStart[l], lineStart[l] + 1)
    return visibleWords[lineStart[l]]
  }

  function hoveredSentenceGlobal(): number | null {
    if (kwic) return kwic.sentences[kwicRow]
    if (hoveredSentence == null) return null
    return thread ? thread[hoveredSentence] : sentenceOffset + hoveredSentence
  }

  function wordRowSpan(w: Word): number {
    if (!w.imageH) return 1
    return Math.max(1, Math.ceil(w.imageH / metrics.lineH))
  }

  const renderState = {
    ctx,
    model,
    metrics,
    fontFamily,
    fontCache,
    imageCache,
    ensureImage: (url: string) => { ensureImage(url) },
    scaleEps: SCALE_EPS,
    getVisibleWords: () => visibleWords,
    visibleRange,
    get animPadY() { return animPadY },
    get animPadX() { return animPadX },
    get animPanY() { return animPanY },
    get viewTop() { return pivotY() - pivotY() / animZoom - camY },
    get viewBottom() { return pivotY() + (window.innerHeight - pivotY()) / animZoom - camY },
    get fontString() { return fontString },
    get fontSize() { return fontSize },
    get hoveredSentence() { return hoveredSentenceGlobal() },
    get focusStyle() { return focusStyle },
    get debug() { return debug },
    theme,
  }
  internWidthTokens()
  sequence = sequenceFor(visibleWords)

  const { drawWordPlain, drawWordRedactRect, drawRunSettled, drawWordAt, wordUnder, beginFrame } = createRenderer(renderState)

  function contentFits(): boolean {
    const availableHeight = window.innerHeight - bottomReserve - 32
    const availableWidth = Math.min(metrics.maxCols, window.innerWidth - 32)
    let maxX = 0
    for (let l = 0; l < layout!.lineCount; l++) maxX = Math.max(maxX, lineEndX(l))
    const contentHeight = (layout!.maxRow + 1) * metrics.lineH + 32
    return contentHeight <= availableHeight && maxX <= availableWidth
  }

  function pinFocusedSentence() {
    const sentence = hoveredSentenceGlobal()
    const word = sentence === null ? undefined : model.wordsBySentence[sentence]?.[0]
    const index = word && laidOut() ? indexInFlow(word) : -1
    if (index < 0) {
      wrapPin = null
      return
    }
    ensureWords(index, index + 1)
    wrapPin = { word: word!, x: word!.targetX }
  }

  function indexOfWord(word: Word): number {
    const words = visibleWords
    if (!thread) return word.tokenIndex - words[0].tokenIndex
    let lo = 0
    let hi = words.length - 1
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (words[mid].tokenIndex < word.tokenIndex) lo = mid + 1
      else hi = mid
    }
    return lo
  }

  function layoutPin() {
    if (!wrapPin || visibleWords.length === 0) return undefined
    const index = indexOfWord(wrapPin.word)
    return visibleWords[index] === wrapPin.word ? { index, x: wrapPin.x } : undefined
  }

  function layoutForSettings(useAnchor: boolean, repin = useAnchor) {
    if (useAnchor && Math.abs(panY - animPanY) > window.innerHeight) {
      animPanY = panY
      snapWordsToTargets()
    }
    if (repin) pinFocusedSentence()
    else if (!useAnchor) wrapPin = null
    if (!autoFont || visibleWords.length === 0) {
      layoutCurrentBeat(true, useAnchor)
      return
    }

    const anchor = useAnchor ? captureLayoutAnchor() : null

    let minSize = AUTO_FIT_MIN_PX
    let maxSize = AUTO_FIT_MAX_PX
    let bestSize = minSize

    while (minSize <= maxSize) {
      const testSize = Math.floor((minSize + maxSize) / 2)
      fontSize = testSize
      layoutCurrentBeat(false)

      if (contentFits()) {
        bestSize = testSize
        minSize = testSize + 1
      } else {
        maxSize = testSize - 1
      }
    }

    fontSize = bestSize
    layoutCurrentBeat(true, useAnchor, anchor)
  }

  function captureLayoutAnchor() {
    const sentence = hoveredSentenceGlobal()
    let anchorSentence = sentence
    let anchorScreenY: number | null = null
    if (sentence !== null) {
      const { minRow, maxRow } = getSentenceRowBounds(sentence)
      if (minRow !== Infinity) {
        anchorScreenY = metrics.padY + (minRow + maxRow + 1) / 2 * metrics.lineH + panY
      }
    } else {
      const centerWord = findWordNearestViewportCenter()
      if (centerWord !== null) {
        anchorSentence = centerWord.sentenceIndex
        anchorScreenY = metrics.padY + centerWord.targetY * metrics.lineH + panY
      }
    }
    return { anchorSentence, anchorScreenY, oldLineH: metrics.lineH, oldFontSize: laidOutFontSize, oldAnimPanY: animPanY, oldAnimPadY: animPadY }
  }

  function layoutCurrentBeat(invalidateLayout = true, useAnchor = false, anchor = useAnchor ? captureLayoutAnchor() : null) {
    const t0 = performance.now()
    const { anchorScreenY, anchorSentence, oldLineH, oldFontSize, oldAnimPanY, oldAnimPadY } = anchor ??
      { anchorScreenY: null, anchorSentence: null, oldLineH: metrics.lineH, oldFontSize: laidOutFontSize, oldAnimPanY: animPanY, oldAnimPadY: animPadY }

    keptPin = null
    measureFont()
    measureLayout()
    lastLayoutMaxRow = layout!.maxRow

    // Update vertical padding using cached maxRow (no re-scan)
    updateVerticalPadding()

    // AFTER: Restore anchor position (stable focus), otherwise center
    if (anchorScreenY != null && anchorSentence != null && !kwic) {
      const { minRow, maxRow } = getSentenceRowBounds(anchorSentence)
      if (minRow !== Infinity) {
        const newCenterRow = (minRow + maxRow + 1) / 2
        const newScreenY = metrics.padY + newCenterRow * metrics.lineH + panY
        panY -= (newScreenY - anchorScreenY)
      } else {
        updatePanForSentence()
      }
    } else {
      updatePanForSentence()
    }

    if (useAnchor && !kwic && oldLineH > 0 && metrics.lineH > 0) {
      const rowScale = oldLineH / metrics.lineH
      const rowShift = (oldAnimPadY + oldAnimPanY - metrics.padY - panY) / metrics.lineH
      const xScale = fontSize / oldFontSize
      const pivotX = wrapPin?.x ?? 0
      if (fontSize !== oldFontSize) reflowDip = 1
      animPadY = metrics.padY
      animPanY = panY
      for (let i = prevAnimStart, end = Math.min(prevAnimEnd, visibleWords.length); i < end; i++) {
        const w = visibleWords[i]
        w.animY = rowShift + w.animY * rowScale
        w.animX = pivotX + (w.animX - pivotX) * xScale
      }
    }

    addPerfSample('layoutMs', performance.now() - t0)

    if (debug) {
      const words = visibleWords
      if (words.length > 200) {
        const { lineStart, lineRow, lineCount } = layout!
        const limit = Math.min(words.length, 800)
        let last = 0
        while (last + 1 < lineCount && lineStart[last + 1] < limit) last++
        const minY = lineRow[0]
        const maxY = lineRow[last]
        if (maxY - minY < 2) {
          console.warn('[engine] suspiciously flat layout', { wordCount: words.length, minY, maxY })
        }
      }
    }

    // Throttle layout notifications for debug panel
    const now = performance.now()
    if (invalidateLayout && now - lastLayoutNotify > LAYOUT_NOTIFY_THROTTLE) {
      lastLayoutNotify = now
      onLayout?.()
    }
    if (invalidateLayout) {
      laidOutFontSize = fontSize
      buildColumns()
      zoom = Math.max(zoom, minZoom())
      buildRungs()
      reportZoom()
      invalidate()
    }
  }

  function snapToTargets() {
    settleFocusFade()
    animPadY = metrics.padY
    animPadX = metrics.padX
    animPanY = panY
    snapWordsToTargets()
  }

  function snapRange(from: number, to: number, focus: boolean) {
    const words = visibleWords
    for (let i = from; i < to; i++) {
      const w = words[i]
      w.animX = w.targetX
      w.animY = w.targetY
      if (focus) w.focusDy = sentenceYOffset(w.sentenceIndex)
    }
  }

  function snapWordsToTargets() {
    const { start, end } = hotRange()
    snapRange(start, end, false)
    const prevEnd = Math.min(prevAnimEnd, visibleWords.length)
    if (!laidOut() || prevAnimStart >= prevEnd) return
    ensureWords(prevAnimStart, prevEnd)
    snapRange(prevAnimStart, prevEnd, false)
  }

  function commit(update: EngineStateUpdate, opts: { snap?: boolean; useAnchor?: boolean } = {}) {
    let needsLayout = false
    let modelChanged = false
    let scopeChanged = false
    let shouldAnchor = false

    if (update.model && update.model !== model) {
      prevAnimStart = prevAnimEnd = prevFocusStart = prevFocusEnd = 0
      model = update.model
      renderState.model = model
      imageCache.clear()
      internWidthTokens()
      thread = null
      threadWords = []
      threadSequence = null
      threadCore = null
      kwic = null
      sections = null
      preview = null
      hoverSentence = -1
      searchHits = null
      searchText = null
      modelChanged = true
      needsLayout = true
    }

    if (update.fontFamily !== undefined && update.fontFamily !== fontFamily) {
      fontFamily = update.fontFamily || defaultFontFamily
      renderState.fontFamily = fontFamily
      unitWidths.fill(0)
      unitsVersion++
      needsLayout = true
      shouldAnchor = true
    }

    if (update.maxContentWidth !== undefined) {
      const raw = update.maxContentWidth
      const next = Number.isFinite(raw) ? Math.max(200, Math.min(4000, raw)) : maxContentWidth
      if (next !== maxContentWidth) {
        maxContentWidth = next
        needsLayout = true
        shouldAnchor = true
      }
    }

    if (update.fontSizing) {
      const fitting = update.fontSizing.kind === 'auto'
      if (fitting && !autoFont) {
        needsLayout = true
        shouldAnchor = true
      }
      autoFont = fitting
      if (update.fontSizing.kind === 'manual') {
        const next = clampFontSize(update.fontSizing.size)
        if (next !== fontSize) {
          fontSize = next
          needsLayout = true
          shouldAnchor = true
        }
      }
    }

    if (update.beat && update.beat !== beat) {
      beat = update.beat
      needsLayout = true
      shouldAnchor = true
    }

    if (update.bottomReserve !== undefined && update.bottomReserve !== bottomReserve) {
      bottomReserve = update.bottomReserve
      needsLayout = true
      shouldAnchor = true
    }

    if (update.debug !== undefined && update.debug !== debug) {
      debug = update.debug
      invalidate()
    }

    if (update.scope && (modelChanged || !sameScope(scope, update.scope))) {
      prevAnimStart = prevAnimEnd = prevFocusStart = prevFocusEnd = 0
      applyScope(update.scope)
      needsLayout = true
      scopeChanged = true
      if (modelChanged) shouldAnchor = false
      // scope change = intentional navigation, don't anchor
    } else if (modelChanged) {
      applyScope(scope)
      needsLayout = true
      // model change = new doc, don't anchor
      shouldAnchor = false
    }

    if (!needsLayout) return

    // Use explicit opt if provided, otherwise auto-detect
    const useAnchor = opts.useAnchor ?? shouldAnchor
    if (running && shouldAnchor && stripsShown()) sideShow = 0
    if (running) layoutForSettings(useAnchor)
    else layoutCurrentBeat(true, useAnchor)
    // New model: always snap. Scope changes: snap words but preserve camera animation.
    if (modelChanged || opts.snap) snapToTargets()
    else if (scopeChanged) snapWordsToTargets()
    notifyStateChange()
    invalidate()
  }

  // Cached maxRow from last applyTargets (avoids re-scan in measureFont)
  let lastLayoutMaxRow = 0

  // Hot-range animation: only animate words near viewport
  const HOT_RANGE_MARGIN_ROWS = 20
  let prevAnimStart = 0, prevAnimEnd = 0
  let prevFocusStart = 0, prevFocusEnd = 0

  function stepWordAnimation(dt: number): boolean {
    // smoothing factor; dt-normalized
    const k = -Math.expm1(LN_0_0001 * dt * moveSpeed)
    let active = false

    const words = visibleWords
    const { start, end } = kwic ? NO_SPAN : hotRange()

    if (kwicShift !== 0) {
      active = true
      kwicShift *= 1 + Math.expm1(LN_0_001 * dt * panSpeed)
      if (Math.abs(kwicShift) < 0.05) kwicShift = 0
    }

    // Animate words in hot range
    for (let i = start; i < end; i++) {
      const w = words[i]

      // Jump Recovery: If word is vastly off-screen (stale animY), snap it immediately
      // This happens on fast scroll or "jump to bottom"
      const distY = Math.abs(w.targetY - w.animY)
      if (distY > 50) { // threshold: 50 lines
         w.animY = w.targetY
         w.animX = w.targetX
          active = true
         continue
      }

      const dCol = w.targetX - w.animX
      const dRow = w.targetY - w.animY
      if (Math.abs(dCol) > EPS || Math.abs(dRow) > EPS) active = true
      w.animX += dCol * k
      w.animY += dRow * k
    }

    // Snap words newly entering hot range (were outside prev, now inside)
    for (let i = start; i < Math.min(end, prevAnimStart); i++) {
      const w = words[i]
      w.animX = w.targetX; w.animY = w.targetY
    }
    for (let i = Math.max(start, prevAnimEnd); i < end; i++) {
      const w = words[i]
      w.animX = w.targetX; w.animY = w.targetY
    }
    if (!kwic) {
      prevAnimStart = start
      prevAnimEnd = end
    }

    // smooth padY transition
    const kPad = -Math.expm1(LN_0_001 * dt * panSpeed)
    const dPad = metrics.padY - animPadY
    if (Math.abs(dPad) > EPS) active = true
    animPadY += dPad * kPad

    const dPadX = metrics.padX - animPadX
    if (Math.abs(dPadX) > EPS) active = true
    animPadX += dPadX * kPad

    if (freeScrollUntil > 0) {
      active = true
      if (performance.now() >= freeScrollUntil) {
        freeScrollUntil = 0
        updatePanForSentence()
      }
    }

    const dPan = panY - animPanY
    if (Math.abs(dPan) > EPS) active = true
    animPanY += dPan * kPad

    if (colCount > 0) {
      const targetCol = focusColumn()
      const dCol = targetCol - anchorCol
      const dRow = colStartRow[targetCol] - anchorRow
      if (!mapOn() || (Math.abs(dCol) < EPS && Math.abs(dRow) < 0.5)) {
        anchorCol = targetCol
        anchorRow = colStartRow[targetCol]
      } else {
        active = true
        anchorCol += dCol * kPad
        anchorRow += dRow * kPad
      }
    }

    const dZoom = Math.log(zoom / animZoom)
    const zoomWas = animZoom
    if (Math.abs(dZoom) > EPS) {
      active = true
      animZoom *= Math.exp(dZoom * kPad)
    } else {
      animZoom = zoom
    }

    const next = laidOut() ? rungFor(animZoom, rung) : rung
    if (next !== rung) {
      beginTileFade(next)
      tileFade = Math.min(1, dt / TILE_FADE_S)
      active = true
    } else if (tileFade < 1) {
      active = true
      tileFade = Math.min(1, tileFade + dt / TILE_FADE_S + Math.abs(Math.log(animZoom / zoomWas)) / TILE_FADE_ZOOM)
    }
    placeCamera()
    return active
  }

  function columnPitch() {
    return metrics.maxCols + columnGutter(metrics.maxCols)
  }

  function sectionScaleOf(words: Word[]) {
    let sectionScale = 0
    let runnerUp = 0
    let sectionCount = 0
    let runnerUpCount = 0
    for (let i = 0; i < words.length; i++) {
      const w = words[i]
      if (w.baseScale <= SCALE_EPS || (i > 0 && words[i - 1].paragraphIndex === w.paragraphIndex)) continue
      if (w.baseScale === sectionScale) sectionCount++
      else if (w.baseScale === runnerUp) runnerUpCount++
      else if (w.baseScale > sectionScale) {
        runnerUp = sectionScale
        runnerUpCount = sectionCount
        sectionScale = w.baseScale
        sectionCount = 1
      } else if (w.baseScale > runnerUp) {
        runnerUp = w.baseScale
        runnerUpCount = 1
      }
    }
    return sectionCount >= 2 ? sectionScale : runnerUpCount >= 2 ? runnerUp : 0
  }

  function sectionIndexOf(sentence: number) {
    if (!sections) {
      sections = []
      const words = model.words
      const scale = sectionScaleOf(words)
      for (let i = 0; i < words.length; i++) {
        const w = words[i]
        if (w.baseScale <= SCALE_EPS || (scale > 0 && w.baseScale !== scale) || (i > 0 && words[i - 1].paragraphIndex === w.paragraphIndex)) continue
        let title = ''
        for (let j = i; j < words.length && words[j].paragraphIndex === w.paragraphIndex; j++) title += words[j].displayText
        sections.push({ sentence: w.sentenceIndex, title: title.trim() })
      }
    }
    let lo = -1
    let hi = sections.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >>> 1
      if (sections[mid].sentence <= sentence) lo = mid
      else hi = mid - 1
    }
    return lo
  }

  function buildColumns() {
    colCount = 0
    const words = visibleWords
    const rows = lastLayoutMaxRow + 1
    const viewH = window.innerHeight - bottomReserve - 32
    if (scope.mode !== 'full' || words.length === 0) return
    if (viewH / (rows * metrics.lineH) >= ZOOM_TEXT_MIN_PX / fontSize) return
    const budget = Math.max(20, Math.round(Math.sqrt(rows * (columnPitch() / metrics.lineH) * (viewH / window.innerWidth))))

    if (sequence.sectionScale < 0) sequence.sectionScale = sectionScaleOf(words)
    const sectionScale = sequence.sectionScale

    const { lineStart: lineWord, lineRow, lineCount: lines } = layout!
    if (lineCut.length < lines + 1) lineCut = new Uint8Array(lines + 1)
    const { blockStart } = sequence.flow
    for (let l = 0, b = 0; l < lines; l++) {
      const i = lineWord[l]
      while (blockStart[b] < i) b++
      lineCut[l] = blockStart[b] !== i ? 0 : sectionScale > 0 && words[i].baseScale === sectionScale ? 2 : 1
    }

    const maxColumns = Math.ceil(rows / budget) * 2 + lines
    if (colStartWord.length < maxColumns + 1) {
      colStartWord = new Int32Array(maxColumns + 1)
      colStartRow = new Int32Array(maxColumns + 1)
      colStartLine = new Int32Array(maxColumns + 1)
    }
    let count = 0
    let start = 0
    while (start < lines) {
      colStartWord[count] = lineWord[start]
      colStartRow[count] = lineRow[start]
      colStartLine[count] = start
      count++
      const limit = lineRow[start] + budget
      let end = start + 1
      while (end < lines && lineRow[end] < limit) end++
      if (end >= lines) break
      let cut = end
      let paragraph = -1
      const fullEnough = start + (end - start) * 0.85
      for (let j = end; j > fullEnough; j--) {
        if (lineCut[j] === 2) {
          cut = j
          paragraph = -1
          break
        }
        if (lineCut[j] === 1 && paragraph < 0) paragraph = j
      }
      start = paragraph >= 0 ? paragraph : cut
    }
    if (count < 2) return
    colStartWord[count] = words.length
    colStartRow[count] = rows
    colStartLine[count] = lines
    colMaxRows = 0
    colMeanRows = rows / count
    if (runStartCol.length < count + 1) {
      runStartCol = new Int32Array(count + 1)
      colX = new Float64Array(count + 1)
    }
    let runs = 0
    let headingLine = -1
    let runLine = -1
    for (let k = 0, line = 0; k < count; k++) {
      colMaxRows = Math.max(colMaxRows, colStartRow[k + 1] - colStartRow[k])
      let labelLine = headingLine
      let found = false
      for (; line < colStartLine[k + 1]; line++) {
        if (lineCut[line] === 0) continue
        const first = words[lineWord[line]]
        if (first.baseScale <= SCALE_EPS || (sectionScale > 0 && first.baseScale !== sectionScale)) continue
        headingLine = line
        if (!found) labelLine = line
        found = true
      }
      if (k > 0 && labelLine === runLine) continue
      runLine = labelLine
      let label = ''
      if (labelLine >= 0) {
        const first = words[lineWord[labelLine]]
        for (let i = lineWord[labelLine]; i < words.length && words[i].paragraphIndex === first.paragraphIndex; i++) label += words[i].displayText
      }
      runStartCol[runs] = k
      runLabels[runs] = label.trim()
      runs++
    }
    runStartCol[runs] = count
    runLabels.length = runs
    runFits.length = runs
    runFits.fill(null)
    runCount = runs
    const pitch = columnPitch()
    const chapterGap = runs >= 2 && runs * 2 <= count ? (pitch - metrics.maxCols) * 1.5 : 0
    for (let k = 0, run = 0, x = 0; k < count; k++) {
      if (k > 0) x += pitch
      if (k === runStartCol[run + 1]) {
        run++
        x += chapterGap
      }
      colX[k] = x
    }
    colCount = count
    anchorCol = focusColumn()
    anchorRow = colStartRow[anchorCol]
  }

  function focusColumn() {
    const sentence = hoveredSentenceGlobal()
    const word = sentence === null ? undefined : model.wordsBySentence[sentence]?.[0]
    if (!word || colCount === 0) return 0
    const index = indexOfWord(word)
    let lo = 0
    let hi = colCount - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >>> 1
      if (colStartWord[mid] <= index) lo = mid
      else hi = mid - 1
    }
    return lo
  }

  function smooth(t: number) {
    const c = t <= 0 ? 0 : t >= 1 ? 1 : t
    return c * c * (3 - 2 * c)
  }

  function runOf(k: number) {
    let run = 0
    while (run + 1 < runCount && runStartCol[run + 1] <= k) run++
    return run
  }

  function buildRungs() {
    const viewH = window.innerHeight - bottomReserve - 32
    const fill = colCount < 2
      ? viewH / ((lastLayoutMaxRow + 1) * metrics.lineH)
      : (viewH - 24 - PREVIEW_HEIGHT) / (colMaxRows * metrics.lineH)
    const floor = minZoom()
    const top = Math.min(0.97, Math.max(Math.min(ZOOM_TEXT_MIN_PX / fontSize, Math.max(fill, floor * MAP_SPAN)), floor * 1.15))
    const bars = Math.max(top, Math.min(1, ZOOM_TEXT_MIN_PX / fontSize))
    const textSteps = bars < 1 ? Math.max(1, Math.ceil(Math.log(bars) / Math.log(RUNG_STEP_TEXT))) : 0
    const barSteps = top < bars ? Math.max(1, Math.round(Math.log(top / bars) / Math.log(RUNG_STEP_BARS))) : 0
    const steps = Math.max(1, textSteps + barSteps)
    if (rungs.length < steps + 1) rungs = new Float64Array(steps + 1)
    for (let r = 0; r <= textSteps; r++) rungs[r] = Math.pow(bars, r / Math.max(1, textSteps))
    for (let r = 1; r <= barSteps; r++) rungs[textSteps + r] = bars * Math.pow(top / bars, r / barSteps)
    rungs[steps] = top
    mapRung = steps
    rung = rungFor(animZoom, 0)
    tileFade = 1
  }

  function rungFor(z: number, from: number) {
    let r = Math.min(from, mapRung)
    while (r > 0 && z > rungs[r]) r--
    while (r < mapRung && z < rungs[r + 1] * (1 - RUNG_SLACK)) r++
    return r
  }

  function mapOn() {
    return rung === mapRung && colCount >= 2
  }

  function cameraWeight() {
    const from = Math.min(1, ZOOM_TEXT_MIN_PX / fontSize)
    if (animZoom >= from) return 0
    const floor = minZoom()
    if (from <= floor * 1.0001) return 1
    return glide(Math.log(from / animZoom) / Math.log(from / floor))
  }

  function bound(lo: number, hi: number, winLo: number, winHi: number, centre: number) {
    const a = winLo - lo
    const b = winHi - hi
    return a > b ? Math.max(b, Math.min(a, 0)) : Math.max(a, Math.min(b, centre))
  }

  function cameraFor(r: number, axis: 0 | 1) {
    if (!laidOut() || scope.mode !== 'full' || sentenceFollowMode !== 'center') return 0
    const weight = cameraWeight()
    if (weight === 0) return 0
    const z = animZoom
    const lineH = metrics.lineH
    const origin = animPadY + animPanY
    const pivot = pivotY()
    const halfW = window.innerWidth / 2
    const map = r === mapRung && colCount >= 2
    if (axis === 0) {
      const winLo = halfW - (halfW - 8) / z
      const winHi = halfW + (halfW - 8) / z
      if (map) {
        const x = anchorX()
        const last = colX[colCount - 1]
        return weight * bound(animPadX + colX[0] - x, animPadX + last + metrics.maxCols - x, winLo, winHi, x - last / 2)
      }
      const zr = rungs[Math.min(r, mapRung - 1)]
      const span = stripSpan(zr)
      const top = stripTop(zr)
      const docH = (layout!.maxRow + 1) * lineH
      const lo = Math.floor(-top / span - 1) + 1
      const hi = Math.max(lo, Math.ceil((docH - top) / span) - 1)
      const left = animPadX + lo * columnPitch()
      const right = animPadX + hi * columnPitch() + metrics.maxCols
      return weight * bound(left, right, winLo, winHi, (winLo + winHi) / 2 - (left + right) / 2)
    }
    const winLo = pivot + (PREVIEW_HEIGHT + 40 - pivot) / z
    const winHi = pivot + (window.innerHeight - bottomReserve - 16 - pivot) / z
    if (map) {
      const top = origin + anchorRow * lineH
      const rowAtPivot = (pivot - origin) / lineH
      const centre = -((colMeanRows + colMaxRows) / 4 - (rowAtPivot - anchorRow)) * lineH + PREVIEW_HEIGHT / 2 / z
      return weight * bound(top, top + colMaxRows * lineH, winLo, winHi, centre)
    }
    const zr = rungs[Math.min(r, mapRung - 1)]
    const span = stripSpan(zr)
    const top = stripTop(zr)
    const docH = (layout!.maxRow + 1) * lineH
    const single = top + span >= docH && top <= 0
    const lo = origin + (single ? Math.max(top, 0) : top)
    const hi = origin + (single ? Math.min(top + span, docH) : top + span)
    return weight * bound(lo, hi, winLo, winHi, (winLo + winHi) / 2 - (lo + hi) / 2)
  }

  function cameraShift() {
    const away = Math.log(animZoom / camAt)
    const room = away < 0 ? Math.log(camAt / minZoom()) : Math.log(Math.min(1, ZOOM_TEXT_MIN_PX / fontSize) / camAt)
    if (room <= 1e-6) return 0
    return 1 - glide(Math.abs(away) / room)
  }

  function placeCamera() {
    const shift = cameraShift()
    camX = cameraFor(rung, 0) + camShiftX * shift
    camY = cameraFor(rung, 1) + camShiftY * shift
  }

  function holdCamera(next: number) {
    placeCamera()
    camShiftX = camX - cameraFor(next, 0)
    camShiftY = camY - cameraFor(next, 1)
    camAt = animZoom
  }

  function glide(t: number) {
    const c = t <= 0 ? 0 : t >= 1 ? 1 : t
    const v = 1 / (1 - GLIDE_RAMP)
    if (c < GLIDE_RAMP) return v * c * c / (2 * GLIDE_RAMP)
    if (c > 1 - GLIDE_RAMP) return 1 - v * (1 - c) * (1 - c) / (2 * GLIDE_RAMP)
    return v * (c - GLIDE_RAMP / 2)
  }

  function stripZoom() {
    return rungs[Math.min(rung, mapRung - 1)]
  }

  function stripSpan(z = stripZoom()) {
    return window.innerHeight / z
  }

  function stripTop(z = stripZoom()) {
    return pivotY() - pivotY() / z - animPadY - animPanY
  }

  function stripRow(j: number) {
    return Math.ceil((stripTop() + j * stripSpan()) / metrics.lineH)
  }

  function stripFits(j: number) {
    if (scope.mode !== 'full' || sentenceFollowMode !== 'center') return false
    const halfW = window.innerWidth / 2
    const reach = halfW / animZoom
    const left = animPadX + camX + j * columnPitch()
    return left >= halfW - reach && left + metrics.maxCols <= halfW + reach
  }

  function stripReach() {
    return Math.ceil(window.innerWidth / (2 * animZoom * columnPitch())) + 1
  }

  function stripMiddle() {
    return Math.round(-camX / columnPitch())
  }

  function stepStrips(dt: number) {
    const reach = stripReach()
    const middle = stripMiddle()
    let moving = false
    for (const j of stripShow.keys()) if (Math.abs(j - middle) > reach) stripShow.delete(j)
    for (let j = middle - reach; j <= middle + reach; j++) {
      if (j === 0) continue
      const target = stripFits(j) ? 1 : 0
      const shown = stripShow.get(j) ?? 0
      if (shown === target) continue
      const next = shown + (target - shown) * -Math.expm1(-dt / 0.12)
      if (Math.abs(target - next) < 0.005) {
        if (target === 0) stripShow.delete(j)
        else stripShow.set(j, 1)
      } else {
        stripShow.set(j, next)
        moving = true
      }
    }
    return moving
  }

  function sideFit(j: number) {
    return (stripShow.get(j) ?? 0) * sideShow
  }

  function stripFit(j: number) {
    if (j === 0) return 1
    return rung < mapRung ? sideFit(j) : 0
  }

  function stripAt(x: number) {
    const j = Math.round((x - metrics.maxCols / 2) / columnPitch())
    return j !== 0 && stripFit(j) > 0 ? j : 0
  }

  function stripsShown() {
    return stripFit(-1) > 0 || stripFit(1) > 0
  }

  function anchorX() {
    const below = Math.max(0, Math.min(colCount - 1, Math.floor(anchorCol)))
    const above = Math.min(colCount - 1, below + 1)
    return colX[below] + (colX[above] - colX[below]) * (anchorCol - below)
  }

  function mapDx(k: number) {
    return colX[k] - anchorX()
  }

  function mapDy(k: number) {
    return -(colStartRow[k] - anchorRow) * metrics.lineH
  }

  function mapColumnAt(x: number, y: number) {
    const lineH = metrics.lineH
    let best = 0
    let bestX = Infinity
    let bestY = Infinity
    for (let k = 0; k < colCount; k++) {
      const left = mapDx(k)
      const xd = x < left ? left - x : Math.max(0, x - left - metrics.maxCols)
      if (xd > bestX) continue
      const dy = mapDy(k)
      const top = dy + colStartRow[k] * lineH
      const bottom = dy + colStartRow[k + 1] * lineH
      const yd = y < top ? top - y : Math.max(0, y - bottom)
      if (xd < bestX || yd < bestY) {
        bestX = xd
        bestY = yd
        best = k
      }
    }
    return best
  }

  let spanFrom = 0
  let spanTo = 0

  function focusSpan(r: number, pinned: boolean) {
    const lines = layout!.lineCount
    if (r < mapRung) {
      const z = rungs[r]
      const top = stripTop(z) / metrics.lineH
      spanFrom = sideFit(-1) > 0 ? firstLineAtRow(0, lines, top) : 0
      spanTo = sideFit(1) > 0 ? firstLineAtRow(spanFrom, lines, top + stripSpan(z) / metrics.lineH) : lines
    } else if (colCount < 2) {
      spanFrom = 0
      spanTo = lines
    } else if (pinned && anchorCol === focusColumn() && anchorRow === colStartRow[anchorCol]) {
      spanFrom = colStartLine[anchorCol]
      spanTo = colStartLine[anchorCol + 1]
    } else {
      spanFrom = spanTo = 0
    }
  }

  function beginTileFade(next: number) {
    holdCamera(next)
    focusSpan(rung, true)
    const from = spanFrom
    const to = spanTo
    focusSpan(next, true)
    coreFrom = Math.max(from, spanFrom)
    coreTo = Math.min(to, spanTo)
    rung = next
    tileFade = 0
    shotLive = captureTiles()
  }

  function captureTiles() {
    tileShot ??= canvas.ownerDocument?.createElement('canvas') ?? null
    const shotCtx = tileShot?.getContext('2d')
    if (!tileShot || !shotCtx) return false
    if (tileShot.width !== canvas.width || tileShot.height !== canvas.height) {
      tileShot.width = canvas.width
      tileShot.height = canvas.height
    } else {
      shotCtx.clearRect(0, 0, canvas.width, canvas.height)
    }
    shotCtx.drawImage(canvas, 0, 0)
    if (previewBox[2] > 0) {
      const dpr = canvas.width / Math.max(1, window.innerWidth)
      shotCtx.clearRect(previewBox[0] * dpr, previewBox[1] * dpr, previewBox[2] * dpr, previewBox[3] * dpr)
    }
    shotZoom = drawnZoom
    shotCamX = drawnCamX
    shotCamY = drawnCamY
    return true
  }

  function tileOut() {
    return tileFade < 1 ? 1 - smooth(tileFade) : 0
  }

  function tileIn() {
    return tileFade < 1 ? smooth(tileFade) : 1
  }

  function drawTileShot() {
    const dpr = canvas.width / Math.max(1, window.innerWidth)
    const halfW = window.innerWidth / 2
    const pivot = pivotY()
    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.beginPath()
    ctx.rect(0, 0, canvas.width, canvas.height)
    if (coreTo > coreFrom) {
      const { lineRow, lineCount, maxRow } = layout!
      const lineH = metrics.lineH
      const origin = animPadY + animPanY + camY
      const top = pivot + (origin + lineRow[coreFrom] * lineH - pivot) * animZoom
      const bottom = pivot + (origin + (coreTo < lineCount ? lineRow[coreTo] : maxRow + 1) * lineH - pivot) * animZoom
      const left = halfW + (animPadX + camX - halfW) * animZoom - 16
      const right = halfW + (animPadX + camX + metrics.maxCols - halfW) * animZoom + 2
      ctx.rect(left * dpr, top * dpr, (right - left) * dpr, (bottom - top) * dpr)
    }
    if (previewBox[2] > 0) ctx.rect(previewBox[0] * dpr, previewBox[1] * dpr, previewBox[2] * dpr, previewBox[3] * dpr)
    ctx.clip('evenodd')
    ctx.globalAlpha = tileOut()
    const k = animZoom / shotZoom
    const px = halfW * dpr
    const py = pivot * dpr
    ctx.setTransform(k, 0, 0, k, px - px * k + (camX - shotCamX) * animZoom * dpr, py - py * k + (camY - shotCamY) * animZoom * dpr)
    ctx.drawImage(tileShot!, 0, 0, tileShot!.width, tileShot!.height)
    ctx.restore()
  }

  function inMap() {
    return !kwic && colCount >= 2 && rungFor(zoom, rung) === mapRung
  }

  function focusAtRow(row: number, lo: number, hi: number, direction: number) {
    const words = visibleWords
    const index = Math.max(lo, Math.min(hi - 1, firstWordAtRow(lo, hi, row)))
    let sentence = localOf(words[index].sentenceIndex)
    if (sentence === hoveredSentence && direction !== 0) sentence = clampIndex(sentence + direction, sentenceCountInScope) ?? sentence
    if (sentence !== hoveredSentence) setSentence(sentence)
  }

  function stepColumn(direction: -1 | 1) {
    const sentence = hoveredSentenceGlobal()
    if (!inMap() || sentence === null) return false
    const from = focusColumn()
    const to = Math.max(0, Math.min(colCount - 1, from + direction))
    if (to === from) return true
    const row = colStartRow[to] + getSentenceRowBounds(sentence).minRow - colStartRow[from]
    focusAtRow(Math.min(row, colStartRow[to + 1] - 1), colStartWord[to], colStartWord[to + 1], 0)
    return true
  }

  function scrollBy(deltaPx: number, direct: boolean): boolean {
    if (kwic) return scrollRows(deltaPx, direct)
    const focused = hoveredSentenceGlobal()
    if (sentenceFollowMode !== 'center' || scope.mode !== 'full' || mapOn() || focused === null || visibleWords.length === 0) return false
    const lineH = metrics.lineH
    const centre = pivotY() - metrics.padY
    const next = Math.max(centre - (lastLayoutMaxRow + 1) * lineH, Math.min(centre, panY - deltaPx / animZoom))
    if (direct) animPanY += next - panY
    panY = next
    freeScrollUntil = performance.now() + 140
    const row = Math.floor((centre - panY) / lineH)
    const bounds = getSentenceRowBounds(focused)
    if (row < bounds.minRow || row > bounds.maxRow) {
      const words = visibleWords
      const sentence = localOf(words[Math.min(words.length - 1, firstWordAtRow(0, words.length, row))].sentenceIndex)
      if (sentence !== hoveredSentence) {
        hoveredSentence = sentence
        notifyStateChange()
      }
    }
    invalidate()
    return true
  }

  function scrollMap(deltaPx: number) {
    const sentence = hoveredSentenceGlobal()
    if (!inMap() || sentence === null) return false
    mapScroll += deltaPx / (metrics.lineH * zoom)
    const rows = Math.trunc(mapScroll)
    if (rows === 0) return true
    mapScroll -= rows
    const bounds = getSentenceRowBounds(sentence)
    focusAtRow((rows > 0 ? bounds.maxRow : bounds.minRow) + rows, 0, visibleWords.length, Math.sign(rows))
    return true
  }

  function drawColumnBlocks(fromLine: number, toLine: number, focusRows: { minRow: number; maxRow: number } | null, alpha: number) {
    const words = visibleWords
    const { lineStart: lineWord, lineRow } = layout!
    const lineH = metrics.lineH
    const x = animPadX
    const originY = animPadY + animPanY
    const minHeight = 1 / animZoom
    const dimmed = hoveredSentenceGlobal() !== null && focusStyle !== 'none' ? 0.3 : 0.55
    let line = fromLine
    while (line < toLine) {
      let next = line + 1
      while (next < toLine && lineCut[next] === 0) next++
      const heading = words[lineWord[line]].baseScale > SCALE_EPS
      const height = Math.max(minHeight, (lineRow[next - 1] - lineRow[line] + 1) * lineH - (heading ? 0 : lineH * 0.6))
      ctx.globalAlpha = alpha * (heading ? Math.min(1, dimmed * 2.4) : dimmed * 0.8)
      ctx.fillRect(x, originY + lineRow[line] * lineH, heading ? metrics.maxCols * 0.45 : metrics.maxCols, height)
      line = next
    }
    if (focusRows) {
      ctx.globalAlpha = alpha
      ctx.fillRect(x, originY + focusRows.minRow * lineH, metrics.maxCols, Math.max(2 / animZoom, (focusRows.maxRow - focusRows.minRow + 1) * lineH))
    }
    ctx.globalAlpha = 1
  }

  function holds(a: number, b: number, bounds: { minRow: number; maxRow: number } | null) {
    if (!bounds || a >= b) return null
    const { lineRow, lineCount } = layout!
    return lineRow[a] <= bounds.minRow && (b >= lineCount || bounds.minRow < lineRow[b]) ? bounds : null
  }

  function drawShapes(fromLine: number, toLine: number, focused: number | null, bounds: { minRow: number; maxRow: number } | null, alpha: number) {
    const blocks = colCount < 2 ? 0 : Math.max(0, Math.min(1, (MAP_BLOCK_LINE_PX - metrics.lineH * animZoom) / 0.2))
    if (blocks > 0) drawColumnBlocks(fromLine, toLine, bounds, alpha * blocks)
    if (blocks < 1) drawSettledBars(fromLine, toLine, focused, alpha * (1 - blocks))
  }

  function drawLines(fromLine: number, toLine: number, dx: number, dy: number, alpha: number, scale: number, focused: number | null, bounds: { minRow: number; maxRow: number } | null) {
    if (fromLine >= toLine || alpha <= 0) return
    const words = visibleWords
    const from = layout!.lineStart[fromLine]
    const to = layout!.lineStart[toLine]
    ctx.translate(dx, dy)
    drawShapes(fromLine, toLine, focused, bounds, alpha)
    drawSearchHits(words, from, to, 0, true, scale)
    drawMarks(words, from, to, true, scale)
    ctx.translate(-dx, -dy)
  }

  function drawColumns(focused: number | null) {
    const halfW = window.innerWidth / 2
    const viewLeft = halfW - halfW / animZoom - camX
    const viewRight = halfW + halfW / animZoom - camX
    const top = renderState.viewTop - animPadY - animPanY
    const bottom = renderState.viewBottom - animPadY - animPanY
    const lineH = metrics.lineH
    const fade = tileIn()
    const bounds = focused === null ? null : getSentenceRowBounds(focused)
    const focusK = focused === null ? -1 : focusColumn()
    for (let k = 0; k < colCount; k++) {
      const dx = mapDx(k)
      if (animPadX + dx > viewRight || animPadX + dx + metrics.maxCols < viewLeft) continue
      const dy = mapDy(k)
      const end = colStartLine[k + 1]
      const fromLine = firstLineAtRow(colStartLine[k], end, Math.floor((top - dy) / lineH) - 30)
      const toLine = firstLineAtRow(fromLine, end, Math.ceil((bottom - dy) / lineH) + 1)
      if (k === focusK && fade < 1 && coreTo > coreFrom) {
        const p = Math.max(fromLine, Math.min(toLine, coreFrom))
        const q = Math.max(p, Math.min(toLine, coreTo))
        drawLines(fromLine, p, dx, dy, enter * fade, fade, focused, holds(fromLine, p, bounds))
        drawLines(p, q, dx, dy, enter, 1, focused, holds(p, q, bounds))
        drawLines(q, toLine, dx, dy, enter * fade, fade, focused, holds(q, toLine, bounds))
      } else {
        drawLines(fromLine, toLine, dx, dy, enter * fade, fade, focused, k === focusK ? bounds : null)
      }
    }

    if (focused !== null) {
      const k = focusK
      const size = 3 / animZoom
      const height = Math.max(size * 2, (bounds!.maxRow - bounds!.minRow + 1) * lineH)
      ctx.fillStyle = theme.link
      ctx.globalAlpha = fade
      ctx.fillRect(animPadX + mapDx(k) - size * 3, animPadY + animPanY + mapDy(k) + (bounds!.minRow + bounds!.maxRow + 1) / 2 * lineH - height / 2, size, height)
      if (hoverSentence >= 0 && hoverSentence !== focused && hoverCol >= 0) {
        const over = getSentenceRowBounds(hoverSentence)
        const overHeight = Math.max(size * 2, (over.maxRow - over.minRow + 1) * lineH)
        ctx.globalAlpha = 0.45 * fade
        ctx.fillRect(animPadX + mapDx(hoverCol) - size * 3, animPadY + animPanY + mapDy(hoverCol) + (over.minRow + over.maxRow + 1) / 2 * lineH - overHeight / 2, size, overHeight)
      }
      ctx.globalAlpha = 1
      ctx.fillStyle = theme.text
    }
  }

  function drawFocusColumn(textAlpha: number, focused: number | null) {
    const lines = layout!.lineCount
    const strips = rung < mapRung
    const top = stripTop() / metrics.lineH
    const above = strips ? 1 - stripFit(-1) : 1
    const below = strips ? 1 - stripFit(1) : 1
    const extTop = above < 1 ? firstLineAtRow(0, lines, top) : 0
    const extBottom = below < 1 ? firstLineAtRow(extTop, lines, top + stripSpan() / metrics.lineH) : lines
    const fade = tileIn()
    let n = 0
    segAt[n++] = extTop
    segAt[n++] = extBottom
    if (fade < 1) {
      segAt[n++] = coreFrom
      segAt[n++] = coreTo
    }
    segAt[n++] = lines
    for (let i = 1; i < n; i++) {
      const v = segAt[i]
      let j = i
      while (j > 0 && segAt[j - 1] > v) {
        segAt[j] = segAt[j - 1]
        j--
      }
      segAt[j] = v
    }
    const alphaAt = (l: number) => (l < extTop ? above : l >= extBottom ? below : 1) * (fade < 1 && (l < coreFrom || l >= coreTo) ? fade : 1)
    const visible = visibleRange(metrics.lineH * 2)
    const bounds = textAlpha === 0 && focused !== null ? getSentenceRowBounds(focused) : null
    let from = 0
    let alpha = alphaAt(0)
    for (let i = 0; i < n; i++) {
      const cut = segAt[i]
      if (cut <= from) continue
      const next = cut < lines ? alphaAt(cut) : -1
      if (next === alpha) continue
      if (alpha > 0) drawColumnPart(from, cut, alpha, textAlpha, focused, visible, bounds)
      from = cut
      alpha = next
    }
  }

  function drawColumnPart(a: number, b: number, mul: number, textAlpha: number, focused: number | null, visible: { start: number; end: number }, bounds: { minRow: number; maxRow: number } | null) {
    const words = visibleWords
    if (textAlpha === 0) {
      const lineH = metrics.lineH
      const top = renderState.viewTop - animPadY - animPanY
      const bottom = renderState.viewBottom - animPadY - animPanY
      const fromLine = firstLineAtRow(a, b, Math.floor(top / lineH) - 30)
      const toLine = firstLineAtRow(fromLine, b, Math.ceil(bottom / lineH) + 1)
      drawLines(fromLine, toLine, 0, 0, enter * mul, mul, focused, holds(a, b, bounds))
      return
    }
    const start = Math.max(visible.start, layout!.lineStart[a])
    const end = Math.min(visible.end, layout!.lineStart[b])
    if (start >= end) return
    const alpha = textAlpha * mul
    if (textAlpha < 1) drawLineBars(words, start, end, focused, (1 - textAlpha) * enter * mul)
    if (enter === 1 && !omitting && !threadCore && (focused === null || (focusStyle === 'none' && isolateAmount === 0))) {
      ctx.globalAlpha = alpha
      for (let i = start; i < end; i++) drawWordPlain(words[i])
    } else {
      let from = start
      while (from < end) {
        const sentence = words[from].sentenceIndex
        const held = pinned(words[from])
        let to = from + 1
        while (to < end && words[to].sentenceIndex === sentence && pinned(words[to]) === held) to++
        const amount = focusFade.get(sentence) ?? 0
        const context = threadCore && !threadCore[sentence] ? CONTEXT_ALPHA + (1 - CONTEXT_ALPHA) * amount : 1
        const shown = paragraphAlpha(words[from].paragraphIndex) * (held ? 1 : enter) * context
        if (shown > 0.01 && !(omitting && held)) {
          if (focusStyle === 'none' || focused === null) {
            ctx.globalAlpha = alpha * shown
            for (let i = from; i < to; i++) drawWordPlain(words[i])
          } else {
            drawSentenceRun(words, from, to, amount, alpha * shown)
          }
        }
        from = to
      }
    }
    ctx.globalAlpha = 1
    drawSearchHits(words, start, end, textAlpha, false, mul)
    drawMarks(words, start, end, false, mul)
    if (thread) drawThreadRules(words, start, end, enter * textAlpha * mul)
  }

  function lineRun(l: number): string {
    if (lineRunsEpoch !== epoch) {
      lineRuns = new Array<string>(layout!.lineCount)
      lineRunsEpoch = epoch
    }
    const known = lineRuns[l]
    if (known !== undefined) return known
    const words = visibleWords
    const { lineStart } = layout!
    const first = words[lineStart[l]]
    let text = ''
    for (let i = lineStart[l], end = lineStart[l + 1]; i < end; i++) {
      const w = words[i]
      const next = words[i + 1]
      if (w.imageUrl || w.linkUrl || w.baselineShift !== 0 || w.baseScale !== first.baseScale || w.fontStyle !== first.fontStyle || w.fontWeight !== first.fontWeight
        || (i + 1 < end && Math.abs(next.targetX - w.targetX - w.pixelWidth) > 1)) {
        text = ''
        break
      }
      text += w.displayText
    }
    return lineRuns[l] = text
  }

  function drawStrip(textAlpha: number) {
    const reach = stripReach()
    const middle = stripMiddle()
    const shown = enter * (1 - isolateAmount) * (tileIn())
    if (shown <= 0) return
    for (let j = middle - reach; j <= middle + reach; j++) {
      if (j === 0) continue
      const fit = stripFit(j)
      if (fit > 0) drawStripColumn(j, textAlpha, fit * shown)
    }
  }

  function drawStripColumn(j: number, textAlpha: number, alpha: number) {
    const words = visibleWords
    const { lineCount: lines, lineStart } = layout!
    const fromLine = firstLineAtRow(0, lines, (stripTop() + j * stripSpan()) / metrics.lineH)
    const toLine = firstLineAtRow(fromLine, lines, stripRow(j + 1))
    if (fromLine >= toLine) return
    placeLines(fromLine, toLine)
    const from = layout!.lineStart[fromLine]
    const to = layout!.lineStart[toLine]
    const dx = j * columnPitch()
    const dy = -j * stripSpan()
    ctx.translate(dx, dy)
    if (textAlpha < 1) drawShapes(fromLine, toLine, null, null, (1 - textAlpha) * alpha * SIDE_ALPHA / DIM_ALPHA)
    if (textAlpha > 0) {
      ctx.globalAlpha = textAlpha * alpha * SIDE_ALPHA
      if (focusStyle === 'redact') {
        ctx.fillStyle = theme.redacted
        for (let i = from; i < to; i++) drawWordRedactRect(words[i], true)
        ctx.fillStyle = theme.text
      } else {
        for (let l = fromLine; l < toLine; l++) {
          const run = lineRun(l)
          if (run) drawRunSettled(words[lineStart[l]], run)
          else for (let i = lineStart[l], end = lineStart[l + 1]; i < end; i++) drawWordPlain(words[i], true)
        }
      }
      ctx.globalAlpha = 1
    }
    drawSearchHits(words, from, to, textAlpha, true, alpha)
    drawMarks(words, from, to, true, alpha)
    if (thread && textAlpha > 0) drawThreadRules(words, from, to, alpha * textAlpha * SIDE_ALPHA / DIM_ALPHA, true)
    ctx.translate(-dx, -dy)
  }

  function drawPreview(amount: number) {
    const focused = hoveredSentenceGlobal()
    const sentence = hoverSentence >= 0 ? hoverSentence : focused
    if (sentence === null || amount <= 0) return
    const width = Math.min(760, window.innerWidth - 176)
    const font = `15px ${fontFamily}`
    ctx.font = font
    if (!preview || preview.sentence !== sentence || preview.width !== width || preview.font !== font) {
      const lines: string[] = []
      const widths: number[] = []
      let line = ''
      for (const w of model.wordsBySentence[sentence] ?? []) {
        if (w.imageUrl) continue
        const next = line + w.displayText + (w.spaceAfter && !w.displayText.endsWith(' ') ? ' ' : '')
        if (line && ctx.measureText(next.trimEnd()).width > width) {
          if (lines.length === 1) {
            let cut = line.trimEnd()
            while (cut.includes(' ') && ctx.measureText(cut + ' …').width > width) cut = cut.slice(0, cut.lastIndexOf(' '))
            line = cut + ' …'
            break
          }
          lines.push(line.trimEnd())
          line = w.displayText + (w.spaceAfter && !w.displayText.endsWith(' ') ? ' ' : '')
        } else {
          line = next
        }
      }
      if (line.trim()) lines.push(line.trimEnd())
      for (const text of lines) widths.push(ctx.measureText(text).width)
      preview = { sentence, width, font, lines, widths }
    }
    const top = 14 + (2 - preview.lines.length) * PREVIEW_LINE_PX / 2
    const widest = Math.max(0, ...preview.widths)
    previewBox[0] = (window.innerWidth - widest) / 2 - 16
    previewBox[1] = 8
    previewBox[2] = widest + 32
    previewBox[3] = PREVIEW_HEIGHT - 12
    ctx.clearRect(previewBox[0], previewBox[1], previewBox[2], previewBox[3])
    ctx.globalAlpha = amount * (sentence === focused ? 1 : 0.7)
    for (let i = 0; i < preview.lines.length; i++) {
      ctx.fillText(preview.lines[i], (window.innerWidth - preview.widths[i]) / 2, top + i * PREVIEW_LINE_PX + 3)
    }
    ctx.globalAlpha = 1
    ctx.font = fontString
  }

  function fitLabel(run: number) {
    const label = runLabels[run]
    const ends: number[] = []
    const widths: number[] = []
    for (let i = 1; i < label.length; i++) {
      if (label[i] !== ' ' || label[i - 1] === ' ') continue
      ends.push(i)
      widths.push(ctx.measureText(label.slice(0, i) + ' …').width)
    }
    return runFits[run] = { ends, widths, full: ctx.measureText(label).width }
  }

  function drawColumnLabels() {
    const fade = tileIn()
    const halfW = window.innerWidth / 2
    const lineH = metrics.lineH
    const focusRun = runOf(focusColumn())
    const hoverRun = hoverCol < 0 ? -1 : runOf(hoverCol)
    const screenX = (k: number) => halfW + (animPadX + camX + mapDx(k) - halfW) * animZoom
    let hoverCut = false
    ctx.font = `11px ${fontFamily}`
    for (let run = 0; run < runCount; run++) {
      const label = runLabels[run]
      if (!label) continue
      const k = runStartCol[run]
      const x = screenX(k)
      const room = (run + 1 < runCount ? screenX(runStartCol[run + 1]) - 14 : window.innerWidth - 8) - x
      if (x > window.innerWidth || x + room < 0) continue
      const fit = runFits[run] ?? fitLabel(run)
      let text = label
      if (fit.full > room) {
        let end = fit.ends.length - 1
        while (end >= 0 && fit.widths[end] > room) end--
        text = end < 0 ? '' : label.slice(0, fit.ends[end]) + ' …'
        if (run === hoverRun) hoverCut = true
      }
      if (!text) continue
      const y = pivotY() + (animPadY + animPanY + camY + colStartRow[k] * lineH + mapDy(k) - pivotY()) * animZoom
      ctx.globalAlpha = (run === focusRun ? 1 : 0.6) * fade
      ctx.fillText(text, x, y - 16)
    }
    if (hoverCut) {
      const k = runStartCol[hoverRun]
      const width = runFits[hoverRun]!.full + 12
      const x = Math.max(8, Math.min(window.innerWidth - width - 8, screenX(k) - 6))
      const y = Math.max(8, pivotY() + (animPadY + animPanY + camY + colStartRow[k] * lineH + mapDy(k) - pivotY()) * animZoom - 20)
      ctx.globalAlpha = fade
      ctx.clearRect(x, y, width, 18)
      ctx.fillText(runLabels[hoverRun], x + 6, y + 4)
    }
    ctx.globalAlpha = 1
    ctx.font = fontString
  }

  function pivotY() {
    return (window.innerHeight - bottomReserve) / 2
  }

  function minZoom() {
    const viewH = window.innerHeight - bottomReserve - 32
    const fit = colCount < 2
      ? viewH / ((lastLayoutMaxRow + 1) * metrics.lineH)
      : 0.94 * Math.min((viewH - 24 - PREVIEW_HEIGHT) / (colMaxRows * metrics.lineH), window.innerWidth / (colX[colCount - 1] + metrics.maxCols))
    return Math.min(1, Math.max(fit, (colCount < 2 ? ZOOM_MIN_LINE_PX : ZOOM_MIN_MAP_LINE_PX) / metrics.lineH))
  }

  function reportZoom() {
    if ((zoom < 1) === reportedZoomedOut) return
    reportedZoomedOut = zoom < 1
    onZoom?.(reportedZoomedOut)
  }

  function setZoom(next: number) {
    const clamped = Number.isFinite(next) && !kwic ? Math.max(minZoom(), Math.min(1, next)) : 1
    if (clamped === zoom) return
    zoom = clamped
    reportZoom()
    invalidate()
  }

  function setSearch(query: string): SearchResult {
    const result = search(model, () => searchText ??= searchTextOf(model), query)
    searchHits = result === NO_SEARCH ? null : result.tokens
    invalidate()
    return result
  }

  function drawSearchHits(words: Word[], start: number, end: number, textAlpha: number, settled = false, scale = 1) {
    const hits = searchHits
    if (!hits || start >= end) return
    const firstToken = words[start].tokenIndex
    const lastToken = words[end - 1].tokenIndex
    let lo = 0
    let hi = hits.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (hits[mid] < firstToken) lo = mid + 1
      else hi = mid
    }
    const firstHit = lo
    const lineH = metrics.lineH
    const minSize = 3 / animZoom
    const originY = animPadY + animPanY
    const markAlpha = 0.28 + 0.6 * (1 - textAlpha)
    const { blockStart } = sequence.flow
    for (let pass = 0; pass < 2; pass++) {
      if (pass === 1 && textAlpha <= 0) break
      ctx.fillStyle = pass === 0 ? theme.link : theme.text
      ctx.globalAlpha = (pass === 0 ? markAlpha : textAlpha) * enter * scale
      let at = start
      let placedEnd = -1
      for (let h = firstHit; h < hits.length && hits[h] <= lastToken; h++) {
        if (thread) {
          while (words[at].tokenIndex < hits[h]) at++
          if (words[at].tokenIndex !== hits[h]) continue
        } else {
          at = start + hits[h] - firstToken
        }
        const w = words[at]
        if (hiddenByIsolate(w) || (omitting && pinned(w))) continue
        if (settled && at >= placedEnd) {
          const b = blockOfWord(sequence.flow, at)
          ensureBlock(b)
          placedEnd = blockStart[b + 1]
        }
        if (enter < 1) ctx.globalAlpha = (pass === 0 ? markAlpha : textAlpha) * (pinned(w) ? 1 : enter) * scale
        if (pass === 1) {
          drawWordPlain(w, settled)
          continue
        }
        const width = Math.max(minSize, w.pixelWidth - (w.spaceAfter ? metrics.spaceW : 0))
        const height = Math.max(minSize, lineH * w.baseScale)
        const y = originY + (settled ? w.targetY * lineH : w.animY * lineH + w.focusDy) + (lineH - height) / 2
        ctx.fillRect(animPadX + (settled ? w.targetX : w.animX) - 2, y, width + 4, height)
      }
    }
    ctx.globalAlpha = 1
    ctx.fillStyle = theme.text
  }

  function setMarks(sentences: readonly number[]) {
    marks = Int32Array.from(sentences).sort()
    invalidate()
  }

  function drawMarks(words: Word[], start: number, end: number, settled = false, scale = 1) {
    if (marks.length === 0 || start >= end) return
    const firstToken = words[start].tokenIndex
    const lastToken = words[end - 1].tokenIndex
    const lineH = metrics.lineH
    const width = Math.max(3, 3 / animZoom)
    const height = Math.max(width, lineH * 0.7)
    const x = animPadX - Math.max(13, width + 2 / animZoom)
    const originY = animPadY + animPanY
    ctx.fillStyle = theme.highlight
    for (let m = threadIndexFrom(words[start].sentenceIndex, marks); m < marks.length; m++) {
      const w = model.wordsBySentence[marks[m]]?.[0]
      if (!w || w.tokenIndex < firstToken) continue
      if (w.tokenIndex > lastToken) break
      if ((thread && localOf(w.sentenceIndex) < 0) || hiddenByIsolate(w) || (omitting && pinned(w))) continue
      if (settled) {
        const index = indexInFlow(w)
        ensureWords(index, index + 1)
      }
      ctx.globalAlpha = (pinned(w) ? 1 : enter) * scale
      ctx.fillRect(x, originY + (settled ? w.targetY * lineH : w.animY * lineH + w.focusDy) + (lineH - height) / 2, width, height)
    }
    ctx.globalAlpha = 1
    ctx.fillStyle = theme.text
  }

  function drawThreadRules(words: Word[], start: number, end: number, alpha: number, settled = false) {
    const lineH = metrics.lineH
    const thickness = Math.max(1, 1 / animZoom)
    let labelled = false
    if (settled && start > 0) ensureWords(start - 1, start)
    for (let i = start; i < end; i++) {
      const w = words[i]
      const before = i > 0 ? words[i - 1] : null
      if (before && before.sentenceIndex === w.sentenceIndex) continue
      const skipped = before ? w.sentenceIndex - before.sentenceIndex - 1 : 0
      const section = sectionIndexOf(w.sentenceIndex)
      const entered = section >= 0 && (!before || sectionIndexOf(before.sentenceIndex) !== section)
      if (skipped <= 0 && !entered) continue
      const y = animPadY + animPanY + (settled
        ? (before ? (before.targetY + 1 + w.targetY) / 2 : w.targetY - 1.5) * lineH
        : before ? (before.animY + 1 + w.animY) / 2 * lineH + (before.focusDy + w.focusDy) / 2 : (w.animY - 1.5) * lineH + w.focusDy)
      const length = skipped > 0 ? Math.min(metrics.maxCols, 10 + 12 * Math.log2(1 + skipped)) : 0
      ctx.globalAlpha = 0.3 * alpha
      if (length > 0) ctx.fillRect(animPadX, Math.round(y), length, thickness)
      if (!entered) continue
      if (!labelled) ctx.font = `11px ${fontFamily}`
      labelled = true
      ctx.globalAlpha = 0.55 * alpha
      ctx.fillText(sections![section].title, animPadX + (length > 0 ? length + 10 : 0), Math.round(y) - 6)
    }
    if (labelled) ctx.font = fontString
    ctx.globalAlpha = 1
  }

  function setThread(sentences: readonly number[] | null, core: readonly number[] | null = sentences): boolean {
    const next = sentences && sentences.length > 0 && scope.mode === 'full' ? Int32Array.from(sentences) : null
    if (!next && !thread) return false
    const nextCore = next && core && core.length < next.length ? core : null
    const sameCore = nextCore === null ? threadCore === null : threadCore !== null && nextCore.length === threadCoreCount && nextCore.every(sentence => threadCore![sentence] === 1)
    if (next && thread && next.length === thread.length && sameCore && next.every((sentence, i) => sentence === thread![i])) return true
    const focused = hoveredSentenceGlobal()
    const oldOrigin = animPadY + animPanY
    const target = next ? next[focused === null ? 0 : Math.min(next.length - 1, threadIndexFrom(focused, next))] : focused
    const anchor = target !== null && target === focused && !mapOn() ? target : -1
    if (running && !kwic) captureSentence(anchor)
    const full = keptPin ?? (thread ? null : { pin: wrapPin })
    if (thread && next && anchor >= 0) pinFocusedSentence()
    const held = thread && next && anchor >= 0 ? wrapPin : null
    threadCore = null
    if (nextCore) {
      threadCore = new Uint8Array(model.sentenceCount)
      for (const sentence of nextCore) threadCore[sentence] = 1
      threadCoreCount = nextCore.length
    }
    thread = next
    if (next && focused !== null && target !== null && target !== focused) onJump?.(focused, target)
    threadWords = []
    threadSequence = null
    if (next) {
      const full = sequenceFor(model.words)
      const starts = new Int32Array(next.length)
      const ends = new Int32Array(next.length)
      let runs = 0
      for (let i = 0; i < next.length; i++) {
        const words = model.wordsBySentence[next[i]]
        if (!words || words.length === 0) continue
        const a = words[0].tokenIndex
        const b = words[words.length - 1].tokenIndex + 1
        if (runs > 0 && a === ends[runs - 1] && next[i] === next[i - 1] + 1) ends[runs - 1] = b
        else {
          starts[runs] = a
          ends[runs] = b
          runs++
        }
      }
      const flow = sliceFlow(full.flow, starts, ends, runs)
      threadWords = flow.words
      threadSequence = { flow, placed: new Int32Array(flow.blockCount), units: full.units, sectionScale: -1 }
    }
    applyScope(scope)
    hoveredSentence = target === null ? null : clampIndex(localOf(target), sentenceCountInScope)
    wrapPin = next ? held : full?.pin ?? null
    zoom = 1
    layoutCurrentBeat(true, false)
    wrapPin = null
    if (next) keptPin = full
    if (kwic) {
      notifyStateChange()
      invalidate()
      return true
    }
    animPadY = metrics.padY
    animPanY = panY
    const shift = (oldOrigin - animPadY - animPanY) / metrics.lineH
    const words = visibleWords
    const { start, end } = hotRange()
    for (let i = start; i < end; i++) {
      const w = words[i]
      if (w.sentenceIndex === anchor) {
        w.animY += shift
      } else {
        w.animX = w.targetX
        w.animY = w.targetY
      }
      w.focusDy = sentenceYOffset(w.sentenceIndex)
    }
    prevAnimStart = prevFocusStart = start
    prevAnimEnd = prevFocusEnd = end
    notifyStateChange()
    invalidate()
    return true
  }

  function pinned(w: Word) {
    return w.tokenIndex >= pinFrom && w.tokenIndex < pinTo
  }

  function captureFade(from: number, to: number) {
    pinFrom = from
    pinTo = to
    omitting = true
    draw()
    omitting = false
    shot ??= canvas.ownerDocument?.createElement('canvas') ?? null
    if (shot) {
      shot.width = canvas.width
      shot.height = canvas.height
      shot.getContext('2d')?.drawImage(canvas, 0, 0)
    }
    enter = 0
  }

  function captureSentence(sentence: number) {
    const words = sentence < 0 ? undefined : model.wordsBySentence[sentence]
    if (words && words.length > 0) captureFade(words[0].tokenIndex, words[words.length - 1].tokenIndex + 1)
    else captureFade(0, 0)
  }

  function focusRow(row: number) {
    freeScrollUntil = 0
    hoverSentence = -1
    kwicRow = Math.max(0, Math.min(kwic!.tokens.length - 1, row))
    updatePanForSentence()
    notifyStateChange()
    invalidate()
  }

  function stepBlock(direction: -1 | 1): boolean {
    if (!kwic) return false
    focusRow(blockStep(kwic, kwicRow, direction))
    return true
  }

  function rowAt(py: number): number {
    const y = pivotY() + (py - pivotY()) / animZoom - animPadY - animPanY - camY
    const row = Math.floor(y / metrics.lineH)
    return row >= 0 && row < kwic!.tokens.length ? row : -1
  }

  function scrollRows(deltaPx: number, direct: boolean): boolean {
    const lineH = metrics.lineH
    const centre = pivotY() - metrics.padY
    const next = Math.max(centre - (kwic!.tokens.length - 0.5) * lineH, Math.min(centre - 0.5 * lineH, panY - deltaPx / animZoom))
    if (direct) animPanY += next - panY
    panY = next
    freeScrollUntil = performance.now() + 140
    const row = Math.max(0, Math.min(kwic!.tokens.length - 1, Math.floor((centre - panY) / lineH)))
    if (row !== kwicRow) {
      kwicRow = row
      notifyStateChange()
    }
    invalidate()
    return true
  }

  function advanceOf(w: Word): number {
    if (w.imageUrl) return 0
    const id = widthIds[w.tokenIndex]
    if (unitWidths[id] === 0) {
      unitWidths[id] = measureUnitWidth(w)
      beginFrame()
    }
    const width = unitWidths[id] * Math.max(1, Math.round(fontSize * w.baseScale)) + (headingTail(w) ? metrics.spaceW : 0)
    return Number.isFinite(width) ? Math.max(1, width) : 1
  }

  function inkOf(w: Word): number {
    return advanceOf(w) - (w.spaceAfter && !headingTail(w) ? metrics.spaceW : 0)
  }

  function bookLine(word: Word): { from: number; to: number } {
    const index = laidOut() ? indexInFlow(word) : -1
    if (index < 0) return { from: 0, to: 0 }
    const words = visibleWords
    ensureWords(index, index + 1)
    let a = index
    while (a > 0 && words[a - 1].sentenceIndex === word.sentenceIndex) {
      ensureWords(a - 1, a)
      if (words[a - 1].targetY !== word.targetY) break
      a--
    }
    let b = index + 1
    while (b < words.length && words[b].sentenceIndex === word.sentenceIndex) {
      ensureWords(b, b + 1)
      if (words[b].targetY !== word.targetY) break
      b++
    }
    return { from: words[a].tokenIndex, to: words[b - 1].tokenIndex + 1 }
  }

  function setConcordance(next: Concordance | null) {
    if (next && next.tokens.length === 0) next = null
    if (next === kwic) return
    const lineH = metrics.lineH
    if (next && !kwic) {
      const row = rowNear(next, hoveredSentenceGlobal())
      const word = model.words[next.tokens[row]]
      const index = laidOut() && !mapOn() && animZoom > 0.98 ? indexInFlow(word) : -1
      let top = pivotY() - lineH / 2 - camY
      let x = metrics.maxCols * 0.42
      let line = { from: 0, to: 0 }
      if (index >= 0) {
        ensureWords(index, index + 1)
        top = animPadY + animPanY + word.animY * lineH + word.focusDy
        x = word.animX
        line = bookLine(word)
      }
      if (running) captureFade(line.from, line.to)
      kwicColumn = Math.round(Math.max(metrics.maxCols * 0.3, Math.min(metrics.maxCols * 0.6, x)))
      kwicShift = x - kwicColumn
      kwic = next
      kwicRow = row
      zoom = 1
      reportZoom()
      freeScrollUntil = 0
      animPanY = top - animPadY - row * lineH
      updatePanForSentence()
    } else if (next && kwic) {
      const token = kwic.tokens[kwicRow]
      let row = next.tokens.indexOf(token)
      if (row < 0) row = rowNear(next, kwic.sentences[kwicRow])
      const top = animPadY + animPanY + kwicRow * lineH
      const words = model.wordsBySentence[next.sentences[row]]
      if (running) captureFade(words[0].tokenIndex, words[words.length - 1].tokenIndex + 1)
      kwic = next
      kwicRow = row
      animPanY = top - animPadY - row * lineH
      updatePanForSentence()
    } else if (kwic) {
      const left = kwic
      const sentence = left.sentences[kwicRow]
      const word = model.words[left.tokens[kwicRow]]
      const top = animPadY + animPanY + kwicRow * lineH
      const x = kwicColumn + kwicShift
      kwic = null
      hoveredSentence = clampIndex(localOf(sentence), sentenceCountInScope)
      if (!laidOut()) layoutCurrentBeat(true, false)
      updatePanForSentence()
      const line = bookLine(word)
      if (running) {
        kwic = left
        captureFade(line.from, line.to)
        kwic = null
      }
      kwicShift = 0
      const index = indexInFlow(word)
      if (index >= 0) animPanY = top - animPadY - word.targetY * lineH
      const hot = hotRange()
      snapRange(hot.start, hot.end, true)
      prevAnimStart = prevFocusStart = hot.start
      prevAnimEnd = prevFocusEnd = hot.end
      if (index >= 0) {
        const words = visibleWords
        const dx = x - word.targetX
        for (let i = index; i >= 0 && pinned(words[i]); i--) words[i].animX = words[i].targetX + dx
        for (let i = index + 1; i < words.length && pinned(words[i]); i++) words[i].animX = words[i].targetX + dx
      }
    }
    notifyStateChange()
    invalidate()
  }

  function drawConcordance() {
    const c = kwic!
    const words = model.words
    const lineH = metrics.lineH
    const n = c.tokens.length
    const origin = animPadY + animPanY
    const left = animPadX
    const right = animPadX + metrics.maxCols
    const first = Math.max(0, Math.floor((renderState.viewTop - origin) / lineH) - 1)
    const last = Math.min(n - 1, Math.ceil((renderState.viewBottom - origin) / lineH))
    if (first > last) return
    const dimmed = focusStyle === 'none' ? 0.8 : DIM_ALPHA
    for (let r = first; r <= last; r++) {
      const t = c.tokens[r]
      const sentence = c.sentences[r]
      const amount = r === kwicRow ? focusFade.get(sentence) ?? 0 : 0
      const y = origin + r * lineH
      const x = left + kwicColumn + (r === kwicRow ? kwicShift : 0)
      const end = Math.min(words.length, t + c.span)
      let width = 0
      for (let j = t; j < end; j++) width += advanceOf(words[j])
      const ink = width - (words[end - 1].spaceAfter ? metrics.spaceW : 0)
      if (r === kwicRow && !(omitting && pinned(words[t]))) {
        ctx.fillStyle = theme.link
        ctx.globalAlpha = 0.28 * (pinned(words[t]) ? 1 : enter)
        ctx.fillRect(x - 2, y, ink + 4, lineH)
      }
      ctx.fillStyle = r === kwicRow && focusStyle === 'highlight' ? theme.highlight : theme.text
      const context = dimmed + (1 - dimmed) * amount
      const faint = FAINT_ALPHA + (1 - FAINT_ALPHA) * amount * 0.5
      let cx = x
      for (let j = t; j < end; j++) {
        const w = words[j]
        if (!(omitting && pinned(w)) && !w.imageUrl) {
          ctx.globalAlpha = (0.9 + 0.1 * amount) * (pinned(w) ? 1 : enter)
          drawWordAt(w, cx, y)
        }
        cx += advanceOf(w)
      }
      const faintNext = c.mode === 'next' ? c.shared[r] : 0
      const faintPrev = c.mode === 'prev' ? c.shared[r] : 0
      let k = 0
      for (let j = end; j < words.length && words[j].sentenceIndex === sentence; j++) {
        const w = words[j]
        if (w.imageUrl) continue
        if (cx + inkOf(w) > right) break
        if (!(omitting && pinned(w))) {
          ctx.globalAlpha = context * (k < faintNext ? faint : 1) * (pinned(w) ? 1 : enter)
          drawWordAt(w, cx, y)
        }
        cx += advanceOf(w)
        k++
      }
      cx = x
      k = 0
      for (let j = t - 1; j >= 0 && words[j].sentenceIndex === sentence; j--) {
        const w = words[j]
        if (w.imageUrl) continue
        const step = advanceOf(w)
        if (cx - step < left) break
        cx -= step
        if (!(omitting && pinned(w))) {
          ctx.globalAlpha = context * (k < faintPrev ? faint : 1) * (pinned(w) ? 1 : enter)
          drawWordAt(w, cx, y)
        }
        k++
      }
    }
    ctx.fillStyle = theme.text
    if (!omitting) drawBlockGutter(first, last, origin)
    ctx.globalAlpha = 1
    beginFrame()
  }

  function drawBlockGutter(first: number, last: number, origin: number) {
    const c = kwic!
    const lineH = metrics.lineH
    const x = animPadX - 14
    const viewTop = renderState.viewTop
    const focusBlock = c.block[kwicRow]
    ctx.font = `11px ${fontFamily}`
    ctx.textAlign = 'right'
    for (let b = c.block[first]; b <= c.block[last]; b++) {
      const label = c.labels[b]
      if (!label) continue
      const top = origin + c.blockStart[b] * lineH
      const bottom = origin + c.blockStart[b + 1] * lineH
      const shown = (b === focusBlock ? 1 : 0.55) * enter
      ctx.globalAlpha = 0.3 * shown
      ctx.fillRect(x + 6, top + lineH * 0.2, 1, bottom - top - lineH * 0.4)
      ctx.globalAlpha = 0.8 * shown
      ctx.fillText(label, x, Math.min(Math.max(top, viewTop + 8), bottom - lineH) + (lineH - 11) / 2)
    }
    ctx.textAlign = 'left'
    ctx.font = fontString
  }

  function goToGlobal(sentence: number | null) {
    if (kwic) {
      if (sentence === null) return
      let row = kwic.sentences.indexOf(sentence)
      if (row < 0) row = rowNear(kwic, sentence)
      return focusRow(row)
    }
    setSentence(sentence === null ? null : thread ? threadIndexFrom(sentence) : sentence - sentenceOffset)
  }

  function nearestSettled(localX: number, row: number, lo: number, hi: number): number | null {
    const words = visibleWords
    let from = firstWordAtRow(lo, hi, Math.floor(row) - 2)
    let to = firstWordAtRow(from, hi, Math.floor(row) + 3)
    if (from >= to) {
      from = Math.max(lo, Math.min(from, hi - 1))
      to = from + 1
    }
    ensureWords(from, to)
    let best: Word | null = null
    let bestDistance = Infinity
    for (let i = from; i < to; i++) {
      const w = words[i]
      const dy = row < w.targetY ? w.targetY - row : Math.max(0, row - w.targetY - wordRowSpan(w))
      const dx = localX < w.targetX ? w.targetX - localX : Math.max(0, localX - w.targetX - w.pixelWidth)
      const distance = dy * metrics.lineH * 4 + dx
      if (distance < bestDistance) {
        bestDistance = distance
        best = w
      }
    }
    return best ? localOf(best.sentenceIndex) : null
  }

  function sentenceAt(px: number, py: number): number | null {
    if (kwic) return null
    const words = visibleWords
    const x = window.innerWidth / 2 + (px - window.innerWidth / 2) / animZoom - animPadX - camX
    const y = pivotY() + (py - pivotY()) / animZoom - animPadY - animPanY - camY
    let best: Word | null = null
    let bestDistance = Infinity
    if (mapOn()) {
      const k = mapColumnAt(x, y)
      return nearestSettled(x - mapDx(k), (y - mapDy(k)) / metrics.lineH, colStartWord[k], colStartWord[k + 1])
    }
    const strip = words.length > 0 && laidOut() ? stripAt(x) : 0
    if (strip !== 0) return nearestSettled(x - strip * columnPitch(), (y + strip * stripSpan()) / metrics.lineH, 0, words.length)
    let { start, end } = visibleRange(0)
    if (laidOut() && start < end) {
      const { lineStart, lineCount } = layout!
      const top = stripTop() / metrics.lineH
      if (stripFit(-1) > 0.5) start = Math.max(start, lineStart[firstLineAtRow(0, lineCount, top)])
      if (stripFit(1) > 0.5) end = Math.min(end, lineStart[firstLineAtRow(0, lineCount, top + stripSpan() / metrics.lineH)])
      if (start >= end) return null
    }
    const focusedOnly = isolateAmount > 0.5 && fontSize * animZoom >= ZOOM_TEXT_FULL_PX ? focusedParagraph() : -1
    for (let i = start; i < end; i++) {
      const w = words[i]
      if (focusedOnly >= 0 && w.paragraphIndex !== focusedOnly) continue
      const top = w.animY * metrics.lineH + w.focusDy
      const dy = y < top ? top - y : Math.max(0, y - top - wordRowSpan(w) * metrics.lineH)
      const dx = x < w.animX ? w.animX - x : Math.max(0, x - w.animX - w.pixelWidth)
      const distance = dy * 4 + dx
      if (distance < bestDistance) {
        bestDistance = distance
        best = w
      }
    }
    return best ? localOf(best.sentenceIndex) : null
  }

  function settledBars(fromLine: number, toLine: number, thin: number, focus: { start: number; end: number }): SettledBars {
    if (barsEpoch !== epoch || barsThin !== thin || bars.size > 256) {
      bars.clear()
      barsEpoch = epoch
      barsThin = thin
    }
    const known = bars.get(fromLine)
    if (known && known.toLine === toLine && known.focusStart === focus.start && known.focusEnd === focus.end) return known
    const words = visibleWords
    const { lineStart, lineRow, lineLeft, lineRight } = layout!
    const lineH = metrics.lineH
    const path = new Path2D()
    const apart: number[] = []
    for (let l = fromLine; l < toLine; l++) {
      const a = lineStart[l]
      const b = lineStart[l + 1]
      const first = words[a]
      if ((a < focus.end && b > focus.start) || (b - 1 > a && words[b - 1].imageUrl) || first.imageUrl || first.baseScale > SCALE_EPS) apart.push(l)
      else path.rect(lineLeft[l], lineRow[l] * lineH + (lineH - thin) / 2, Math.max(1, lineRight[l] - lineLeft[l]), thin)
    }
    const made = { toLine, focusStart: focus.start, focusEnd: focus.end, path, apart }
    bars.set(fromLine, made)
    return made
  }

  function drawSettledBars(fromLine: number, toLine: number, focused: number | null, alpha: number) {
    const words = visibleWords
    const { lineStart, lineRow, lineLeft, lineRight } = layout!
    const lineH = metrics.lineH
    const thin = Math.min(lineH * 0.85, Math.max(lineH * 0.3, 0.8 / animZoom))
    const dimmed = hoveredSentenceGlobal() !== null && focusStyle !== 'none' ? 0.3 : 0.55
    const focus = focused === null ? NO_SPAN : sentenceSpan(focused)
    const { path, apart } = settledBars(fromLine, toLine, thin, focus)
    const x = animPadX
    const y = animPadY + animPanY
    ctx.fillStyle = theme.text
    ctx.globalAlpha = alpha * dimmed
    ctx.translate(x, y)
    ctx.fill(path)
    ctx.translate(-x, -y)
    for (const l of apart) {
      const a = lineStart[l]
      const b = lineStart[l + 1]
      if ((a < focus.end && b > focus.start) || (b - 1 > a && words[b - 1].imageUrl)) {
        ensureWords(a, b)
        drawLineBars(words, a, b, focused, alpha, true)
        continue
      }
      const first = words[a]
      ctx.fillStyle = theme.text
      if (first.imageUrl) {
        ctx.globalAlpha = alpha * dimmed
        ctx.fillRect(x + lineLeft[l], y + lineRow[l] * lineH, first.imageW, first.imageH)
        continue
      }
      const height = Math.min(lineH * 0.85, thin * 1.8)
      ctx.globalAlpha = alpha * Math.min(1, dimmed * 1.8)
      ctx.fillRect(x + lineLeft[l], y + lineRow[l] * lineH + (lineH - height) / 2, Math.max(1, lineRight[l] - lineLeft[l]), height)
    }
    ctx.globalAlpha = 1
    ctx.fillStyle = theme.text
  }

  function drawLineBars(words: Word[], start: number, end: number, focused: number | null, alpha: number, settled = false) {
    const lineH = metrics.lineH
    const thin = Math.min(lineH * 0.85, Math.max(lineH * 0.3, 0.8 / animZoom))
    const dimmed = focused !== null && focusStyle !== 'none' ? 0.3 : 0.55
    let i = start
    while (i < end) {
      const first = words[i]
      const firstX = settled ? first.targetX : first.animX
      const y = animPadY + animPanY + (settled ? first.targetY * lineH : first.animY * lineH + first.focusDy)
      if (first.imageUrl) {
        ctx.globalAlpha = alpha * dimmed
        ctx.fillRect(animPadX + firstX, y, first.imageW, first.imageH)
        i++
        continue
      }
      const isFocus = first.sentenceIndex === focused
      let last = first
      let j = i + 1
      while (j < end && !words[j].imageUrl && words[j].targetY === first.targetY && (words[j].sentenceIndex === focused) === isFocus) {
        last = words[j]
        j++
      }
      const heading = first.baseScale > SCALE_EPS
      const height = heading ? Math.min(lineH * 0.85, thin * 1.8) : thin
      const width = (settled ? last.targetX : last.animX) + last.pixelWidth - (last.spaceAfter ? metrics.spaceW : 0) - firstX
      ctx.globalAlpha = alpha * (isFocus ? 1 : heading ? Math.min(1, dimmed * 1.8) : dimmed)
      ctx.fillStyle = isFocus && focusStyle === 'highlight' ? theme.highlight : theme.text
      ctx.fillRect(animPadX + firstX, y + (lineH - height) / 2, Math.max(1, width), height)
      i = j
    }
    ctx.globalAlpha = 1
    ctx.fillStyle = theme.text
  }

  function getViewportYBounds() {
    return { top: 16, bottom: window.innerHeight - bottomReserve - 16 }
  }

  function getSentenceScreenYBounds(globalSentence: number) {
    const bounds = getSentenceRowBounds(globalSentence)
    if (bounds.minRow === Infinity) return null
    return {
      top: metrics.padY + bounds.minRow * metrics.lineH + panY,
      bottom: metrics.padY + (bounds.maxRow + 1) * metrics.lineH + panY,
    }
  }


  function updatePanForSentence() {
    if (kwic) {
      panY = pivotY() - metrics.padY - (kwicRow + 0.5) * metrics.lineH
      return
    }
    const globalSentence = hoveredSentenceGlobal()
    if (globalSentence == null) {
      panY = 0
      return
    }

    const sentenceBounds = getSentenceScreenYBounds(globalSentence)
    if (!sentenceBounds) return
    const viewport = getViewportYBounds()

    if (sentenceFollowMode === 'reveal') {
      const margin = 16
      if (sentenceBounds.bottom > viewport.bottom - margin) {
        panY += (viewport.bottom - margin) - sentenceBounds.bottom
      } else if (sentenceBounds.top < viewport.top + margin) {
        panY += (viewport.top + margin) - sentenceBounds.top
      }
      return
    }

    // Center mode: sentence midpoint → viewport center
    const centerY = (viewport.top + viewport.bottom) / 2
    const midY = (sentenceBounds.top + sentenceBounds.bottom) / 2
    panY += centerY - midY
  }

  function sentenceYOffset(sentenceIndex: number): number {
    const hoveredGlobal = hoveredSentenceGlobal()
    if (hoveredGlobal == null) return 0

    const baseGap = fullFocusPush ? (scope.mode === 'full' ? 24 : 32) : 0

    if (sentenceIndex < hoveredGlobal) return -baseGap / 2
    if (sentenceIndex > hoveredGlobal) return baseGap / 2
    return 0
  }

  function stepFocus(dt: number): boolean {
    const k = -Math.expm1(LN_0_0001 * dt * focusSpeed)
    let active = false

    const words = visibleWords
    const { start, end } = kwic ? NO_SPAN : hotRange()
    for (let i = start; i < end; i++) {
      const w = words[i]
      const targetDy = sentenceYOffset(w.sentenceIndex)
      const dDy = targetDy - w.focusDy
      if (Math.abs(dDy) > EPS) active = true
      w.focusDy += dDy * k
    }

    // Snap words newly entering focus hot range
    for (let i = start; i < Math.min(end, prevFocusStart); i++) {
      words[i].focusDy = sentenceYOffset(words[i].sentenceIndex)
    }
    for (let i = Math.max(start, prevFocusEnd); i < end; i++) {
      words[i].focusDy = sentenceYOffset(words[i].sentenceIndex)
    }
    if (!kwic) {
      prevFocusStart = start
      prevFocusEnd = end
    }

    if (reflowDip > 0) {
      active = true
      reflowDip = reflowDip < 0.01 ? 0 : reflowDip * Math.exp(-dt / 0.16)
    }

    if (sideShow < 1) {
      active = true
      sideShow += (1 - sideShow) * -Math.expm1(-dt / 0.12)
      if (sideShow > 0.995) sideShow = 1
    }

    if (laidOut() && stepStrips(dt)) active = true

    const wasShowingAll = isolateAmount < 0.01
    if (enter < 1) {
      active = true
      enter += (1 - enter) * -Math.expm1(-dt / 0.07)
      if (enter > 0.995) enter = 1
    }

    const isolateTarget = isolate && !thread ? 1 : 0
    if (isolateAmount !== isolateTarget) {
      active = true
      const next = isolateAmount + (isolateTarget - isolateAmount) * -Math.expm1(-dt / 0.09)
      isolateAmount = Math.abs(isolateTarget - next) < 0.005 ? isolateTarget : next
    }
    if (isolateAmount === 0) {
      paragraphShow.clear()
    } else {
      const paragraph = focusedParagraph()
      if (paragraph >= 0 && !paragraphShow.has(paragraph)) paragraphShow.set(paragraph, wasShowingAll ? 1 : 0)
      const showRise = -Math.expm1(-dt / 0.09)
      const showFall = -Math.expm1(-dt / 0.07)
      for (const [shown, amount] of paragraphShow) {
        if (shown === paragraph) {
          if (amount < 1) {
            active = true
            paragraphShow.set(shown, amount > 0.995 ? 1 : amount + (1 - amount) * showRise)
          }
        } else if (amount < 0.01) {
          active = true
          paragraphShow.delete(shown)
        } else {
          active = true
          paragraphShow.set(shown, amount - amount * showFall)
        }
      }
    }

    const focused = hoveredSentenceGlobal()
    if (focused !== null && !focusFade.has(focused)) focusFade.set(focused, 0)
    const rise = -Math.expm1(-dt * focusSpeed / 0.04)
    const fall = -Math.expm1(-dt * focusSpeed / 0.075)
    for (const [sentence, amount] of focusFade) {
      if (sentence === focused) {
        if (amount < 1 - EPS) active = true
        focusFade.set(sentence, amount > 0.995 ? 1 : amount + (1 - amount) * rise)
      } else if (amount < 0.01) {
        active = true
        focusFade.delete(sentence)
      } else {
        active = true
        focusFade.set(sentence, amount - amount * fall)
      }
    }

    return active
  }

  function settleFocusFade() {
    focusFade.clear()
    const focused = hoveredSentenceGlobal()
    if (focused !== null) focusFade.set(focused, 1)
    isolateAmount = isolate && !thread ? 1 : 0
    paragraphShow.clear()
    if (isolateAmount === 1 && focused !== null) paragraphShow.set(focusedParagraph(), 1)
  }

  function focusedParagraph(): number {
    const focused = hoveredSentenceGlobal()
    return focused === null ? -1 : model.wordsBySentence[focused]?.[0]?.paragraphIndex ?? -1
  }

  function paragraphAlpha(paragraphIndex: number): number {
    return isolateAmount === 0 ? 1 : 1 - isolateAmount * (1 - (paragraphShow.get(paragraphIndex) ?? 0))
  }

  function hiddenByIsolate(w: Word): boolean {
    return isolateAmount > 0.5 && fontSize * animZoom >= ZOOM_TEXT_FULL_PX && w.paragraphIndex !== focusedParagraph()
  }

  function setIsolate(next: boolean) {
    if (next === isolate) return
    isolate = next
    if (!running) settleFocusFade()
    invalidate()
  }

  function drawSentenceRun(words: Word[], from: number, to: number, amount: number, textAlpha: number) {
    const alpha = textAlpha * (1 - 0.9 * reflowDip * (1 - amount))
    if (focusStyle === 'gray') {
      ctx.globalAlpha = alpha * (DIM_ALPHA + (1 - DIM_ALPHA) * amount)
      for (let i = from; i < to; i++) drawWordPlain(words[i])
      return
    }
    if (amount < 1) {
      ctx.globalAlpha = alpha * (1 - amount)
      if (focusStyle === 'redact') {
        ctx.fillStyle = theme.redacted
        for (let i = from; i < to; i++) drawWordRedactRect(words[i])
        ctx.fillStyle = theme.text
      } else {
        for (let i = from; i < to; i++) drawWordPlain(words[i])
      }
    }
    if (amount > 0) {
      ctx.globalAlpha = alpha * amount
      if (focusStyle === 'highlight') ctx.fillStyle = theme.highlight
      for (let i = from; i < to; i++) drawWordPlain(words[i])
      ctx.fillStyle = theme.text
    }
  }

  function clear() {
    // Clear in device-pixel space to avoid transform overhead
    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.restore()
  }

  function stripWordAt(px: number, py: number): Word | null {
    const words = visibleWords
    if (words.length === 0 || !laidOut()) return null
    const x = window.innerWidth / 2 + (px - window.innerWidth / 2) / animZoom - animPadX - camX
    const strip = stripAt(x)
    if (strip === 0) return null
    const localX = x - strip * columnPitch()
    const row = (pivotY() + (py - pivotY()) / animZoom - animPadY - animPanY - camY + strip * stripSpan()) / metrics.lineH
    const from = firstWordAtRow(0, words.length, Math.floor(row) - 2)
    const to = firstWordAtRow(from, words.length, Math.floor(row) + 1)
    ensureWords(from, to)
    for (let i = from; i < to; i++) {
      const w = words[i]
      if (localX >= w.targetX && localX <= w.targetX + w.pixelWidth && row >= w.targetY && row <= w.targetY + wordRowSpan(w)) return w
    }
    return null
  }

  const wordAt = (x: number, y: number) => animZoom < 0.98 || kwic ? null : wordUnder(x, y) ?? stripWordAt(x, y)
  const linkUnder = (x: number, y: number) => wordAt(x, y)?.linkUrl ?? null
  let clickedWord: Word | null = null

  const onClick = (e: MouseEvent) => {
    if (e.detail > 1) return
    clickedWord = wordAt(e.offsetX, e.offsetY)
    const link = linkUnder(e.offsetX, e.offsetY)
    if (link) {
      window.open(link, '_blank', 'noopener')
      return
    }
    if ((e as PointerEvent).pointerType === 'touch' && zoom === 1) return
    if (kwic) {
      const row = rowAt(e.offsetY)
      if (row < 0) return
      kwicRow = row
      notifyStateChange()
      onRowPick?.()
      return
    }
    const sentence = sentenceAt(e.offsetX, e.offsetY)
    if (sentence === null || sentence === hoveredSentence) return
    const from = hoveredSentenceGlobal()
    if (from !== null) onJump?.(from, thread ? thread[sentence] : sentenceOffset + sentence)
    setSentence(sentence)
  }

  const onDoubleClick = (e: MouseEvent) => {
    const word = onWordPick && (clickedWord ?? wordAt(e.offsetX, e.offsetY))
    clickedWord = null
    if (word) onWordPick!(word.displayText)
  }

  const onPointerMove = (e: MouseEvent) => {
    canvas.style.cursor = linkUnder(e.offsetX, e.offsetY) ? 'pointer' : ''
    const over = mapOn() ? mapColumnAt(window.innerWidth / 2 + (e.offsetX - window.innerWidth / 2) / animZoom - animPadX - camX, pivotY() + (e.offsetY - pivotY()) / animZoom - animPadY - animPanY - camY) : -1
    const local = animZoom < 1 && fontSize * animZoom < ZOOM_TEXT_FULL_PX ? sentenceAt(e.offsetX, e.offsetY) : null
    const sentence = local === null || local < 0 ? -1 : thread ? thread[local] : sentenceOffset + local
    if (over === hoverCol && sentence === hoverSentence) return
    hoverCol = over
    hoverSentence = sentence
    invalidate()
  }

  const onPointerLeave = () => {
    if (hoverCol < 0 && hoverSentence < 0) return
    hoverCol = -1
    hoverSentence = -1
    invalidate()
  }

  const onResize = () => {
    if (stripsShown()) sideShow = 0
    applyDPR()
    layoutForSettings(true)
    updatePanForSentence()
    notifyStateChange()
  }

  canvas.addEventListener('click', onClick)
  canvas.addEventListener('dblclick', onDoubleClick)
  canvas.addEventListener('mousemove', onPointerMove)
  canvas.addEventListener('mouseleave', onPointerLeave)
  window.addEventListener('resize', onResize)
  if (colorSchemeQuery) {
    colorSchemeQuery.addEventListener('change', handleColorSchemeChange)
  }

  let last = performance.now()
  function frame(now: number) {
    if (!running) return
    rafId = 0

    const dt = Math.max(0, Math.min(0.05, (now - last) / 1000))
    last = now

    const wordAnim = stepWordAnimation(dt)
    const focusAnim = stepFocus(dt)
    const animating = wordAnim || focusAnim
    if (!needsRedraw && !animating) return
    needsRedraw = false

    draw()
    if (animating) rafId = requestAnimationFrame(frame)
  }

  function draw() {
    clear()
    beginFrame()
    ctx.fillStyle = theme.text
    ctx.globalAlpha = 1

    const hoveredGlobal = hoveredSentenceGlobal()
    previewBox.fill(0)

    const textPx = fontSize * animZoom
    const textAlpha = Math.max(0, Math.min(1, (textPx - ZOOM_TEXT_MIN_PX) / (ZOOM_TEXT_FULL_PX - ZOOM_TEXT_MIN_PX)))

    ctx.save()
    ctx.translate(window.innerWidth / 2, pivotY())
    ctx.scale(animZoom, animZoom)
    ctx.translate(camX - window.innerWidth / 2, camY - pivotY())

    if (kwic) {
      drawConcordance()
      ctx.restore()
    } else if (mapOn()) {
      drawColumns(hoveredGlobal)
      ctx.restore()
      drawColumnLabels()
      drawPreview(1 - textAlpha)
    } else {
      if (laidOut()) drawFocusColumn(textAlpha, hoveredGlobal)
      if (rung < mapRung && laidOut()) drawStrip(textAlpha)
      ctx.restore()
      if (textAlpha < 1) drawPreview(1 - textAlpha)
    }

    if (shotLive && tileOut() > 0) drawTileShot()
    drawnZoom = animZoom
    drawnCamX = camX
    drawnCamY = camY

    if (enter < 1 && shot) {
      ctx.save()
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.globalAlpha = 1 - enter
      ctx.drawImage(shot, 0, 0)
      ctx.restore()
    }
  }

  function start(initialSentence?: number) {
    applyTheme()
    applyDPR()
    measureFont()

    // Set initial sentence before layout so panY is computed correctly
    if (initialSentence !== undefined && sentenceCountInScope > 0) {
      hoveredSentence = clampIndex(initialSentence, sentenceCountInScope)
    } else if (hoveredSentence === null && sentenceCountInScope > 0) {
      hoveredSentence = 0 // auto-focus first sentence
    }

    // init anim state to targets
    layoutForSettings(false)
    animPadY = metrics.padY
    animPadX = metrics.padX
    animPanY = panY
    const hot = hotRange()
    snapRange(hot.start, hot.end, true)

    settleFocusFade()
    running = true
    needsRedraw = true
    notifyStateChange()
    requestFrame()
  }

  function setBeat(next: BeatId) {
    commit({ beat: next })
  }

  function setFocusStyle(next: FocusStyleId) {
    focusStyle = next
    notifyStateChange()
    invalidate()
  }

  function cycleFocusStyle() {
    const ids: FocusStyleId[] = ['gray', 'highlight', 'redact', 'none']
    const idx = ids.indexOf(focusStyle)
    focusStyle = ids[(idx + 1) % ids.length]
    notifyStateChange()
    invalidate()
  }

  /** Returns 'wrap' if at end and should go to next paragraph */
  function nextSentence(): 'ok' | 'wrap' {
    if (kwic) {
      if (kwicRow + 1 >= kwic.tokens.length) return 'wrap'
      focusRow(kwicRow + 1)
      return 'ok'
    }
    const step = computeNextIndex(hoveredSentence, sentenceCountInScope)
    if (step.result === 'wrap') return 'wrap'
    hoveredSentence = step.index
    hoverSentence = -1
    if (hoveredSentence > 0) updatePanForSentence()
    notifyStateChange()
    invalidate()
    return 'ok'
  }

  /** Returns 'wrap' if at start and should go to prev paragraph */
  function prevSentence(): 'ok' | 'wrap' {
    if (kwic) {
      if (kwicRow === 0) return 'wrap'
      focusRow(kwicRow - 1)
      return 'ok'
    }
    const step = computePrevIndex(hoveredSentence, sentenceCountInScope)
    if (step.result === 'wrap') return 'wrap'
    hoveredSentence = step.index
    hoverSentence = -1
    if (hoveredSentence < sentenceCountInScope - 1) updatePanForSentence()
    notifyStateChange()
    invalidate()
    return 'ok'
  }

  function goToLastSentence() {
    if (kwic) return focusRow(kwic.tokens.length - 1)
    setSentence(computeLastIndex(sentenceCountInScope))
  }

  function setSentence(index: number | null, opts: { snap?: boolean } = {}) {
    freeScrollUntil = 0
    hoverSentence = -1
    hoveredSentence = clampIndex(index, sentenceCountInScope)
    updatePanForSentence()
    if (opts.snap) {
      settleFocusFade()
      animPadY = metrics.padY
      animPadX = metrics.padX
      animPanY = panY
      const hot = hotRange()
      snapRange(hot.start, hot.end, true)
    }
    notifyStateChange()
    invalidate()
  }

  function setMaxWidth(w: number) {
    commit({ maxContentWidth: w })
  }

  function getFontSize() {
    return fontSize
  }

  function destroy() {
    destroyed = true
    running = false
    if (rafId) cancelAnimationFrame(rafId)
    rafId = 0
    canvas.removeEventListener('click', onClick)
    canvas.removeEventListener('dblclick', onDoubleClick)
    canvas.removeEventListener('mousemove', onPointerMove)
    canvas.removeEventListener('mouseleave', onPointerLeave)
    window.removeEventListener('resize', onResize)
    if (colorSchemeQuery) {
      colorSchemeQuery.removeEventListener('change', handleColorSchemeChange)
    }
    onStateChange = null
  }

  return {
    canvas,
    start,
    setBeat,
    setFocusStyle,
    cycleFocusStyle,
    nextSentence,
    prevSentence,
    goToLastSentence,
    setMaxWidth,
    getFontSize,
    setMoveSpeed: (value: number) => { moveSpeed = Math.max(0.2, Math.min(3, value)) },
    setPanSpeed: (value: number) => { panSpeed = Math.max(0.2, Math.min(3, value)) },
    setFocusSpeed: (value: number) => { focusSpeed = Math.max(0.2, Math.min(3, value)) },
    getModel: () => model,
    getGlobalSentence: hoveredSentenceGlobal,
    setSentence,
    getZoom: () => zoom,
    setZoom,
    toggleOverview: () => setZoom(zoom < 1 ? 1 : 0),
    setSearch,
    inMap,
    stepColumn,
    scrollMap,
    scrollBy,
    setFullFocusPush: (next: boolean) => { fullFocusPush = next },
    setIsolate,
    setThread,
    setConcordance,
    stepBlock,
    sorted: () => kwic !== null,
    setMarks,
    inThread: () => thread !== null,
    goToGlobal,
    setSentenceFollowMode: (mode: 'center' | 'reveal') => { sentenceFollowMode = mode },
    commit,
    destroy,
    batch,
    getParagraphRows,
    inspect: () => ({
      words: visibleWords,
      blockStart: sequence.flow.blockStart,
      blockCount: sequence.flow.blockCount,
      placed: Int32Array.from(sequence.placed.keys()).filter(b => laidOut() && sequence.placed[b] === epoch),
      placements,
      params: laidOut() ? params : null,
      maxRow: laidOut() ? layout!.maxRow : -1,
      rungs: Array.from(rungs.subarray(0, mapRung + 1)),
      rung,
      forget: () => { epoch++ },
      placeAll: () => { if (laidOut()) for (let b = 0; b < sequence.flow.blockCount; b++) ensureBlock(b) },
    }),
    getPerfMetrics: () => ({
      updateWordColsMs: getPerfAvg('updateWordColsMs'),
      applyScopeMs: getPerfAvg('applyScopeMs'),
      layoutMs: getPerfAvg('layoutMs'),
    }),
    set onStateChange(fn: typeof onStateChange) { onStateChange = fn },
    set onLayout(fn: typeof onLayout) { onLayout = fn },
    set onJump(fn: typeof onJump) { onJump = fn },
    set onZoom(fn: typeof onZoom) { onZoom = fn },
    set onWordPick(fn: typeof onWordPick) { onWordPick = fn },
    set onRowPick(fn: typeof onRowPick) { onRowPick = fn },
  }
}
