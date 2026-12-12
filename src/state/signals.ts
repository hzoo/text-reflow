import { signal, computed, effect, batch } from '@preact/signals'
import { parseDocument, splitParagraphs, DEFAULT_TEXT, markdownToParagraphs, extractMetadata, type DocumentModel } from '../syntaxExploder/document'
import { suggestSteps, type Suggestions } from '../syntaxExploder/suggest'
import { NO_SEARCH, type SearchResult } from '../syntaxExploder/search'
import { RADIUS_ALL, clampRadius, widen } from '../syntaxExploder/gather'
import { concordance, type SortMode } from '../syntaxExploder/concordance'
import { sentenceLink, type SentenceAnchor } from './sentenceLink'
import { type BeatId, type FocusStyleId } from '../syntaxExploder/experiments'
import type { FontSizing } from '../syntaxExploder/engine'
import { migrateOldStorage, activeEntry$, library$, addStarterEntry } from './library'

// Constants
export const PREFS_KEY = 'reflow-prefs'
export const DEFAULT_WIDTH = 720
export const READER_WIDTH = 680
export const READER_FONT = '"Iowan Old Style", "Palatino", "Book Antiqua", "Georgia", serif'

// ─── Article State ─────────────────────────────────────────────────────────
export const articleMetadata$ = computed(() => extractMetadata(text$.value))
export const activeParagraphIndex$ = computed(() => {
  const sentence = globalSentence$.value ?? 0
  const counts = sentenceCounts$.value
  return mapSentenceToParagraph(sentence, counts).paragraphIndex
})

// Preferences persistence
type ReflowPrefs = {
  beat: BeatId
  focusStyle: FocusStyleId
  viewMode: 'full' | 'paragraph'
  fullPush: boolean
  moveSpeed: number
  panSpeed: number
  focusSpeed: number
  fontSize: number
  autoFont?: boolean
  width?: number
  positions: Record<string, number>
  marks: Record<string, readonly number[]>
  liteMode: boolean
  liteVariant: 'scroll' | 'poster'
  liteFitUnit: 'sentence' | 'paragraph'
  litePosterAlign: 'center' | 'left'
  motionPreset: MotionPreset
}

export type MotionPreset = 'fluid' | 'natural' | 'snappy' | 'instant'
export const MOTION_PRESETS: Record<MotionPreset, { move: number; pan: number; focus: number }> = {
  fluid: { move: 0.6, pan: 0.6, focus: 0.6 },
  natural: { move: 1.0, pan: 1.0, focus: 1.0 },
  snappy: { move: 1.8, pan: 1.8, focus: 1.8 },
  instant: { move: 3.0, pan: 3.0, focus: 3.0 },
}

const DEFAULT_PREFS: ReflowPrefs = {
  beat: 'reader', focusStyle: 'gray', viewMode: 'full',
  fullPush: false, moveSpeed: 1.8, panSpeed: 1.8, focusSpeed: 1.8, fontSize: 24,
  positions: {}, marks: {}, liteMode: true, liteVariant: 'poster', liteFitUnit: 'sentence', litePosterAlign: 'center',
  motionPreset: 'snappy',
}

export const MAX_MARKS = 5000

export function cleanMarks(value: unknown, sentenceCount = Infinity): number[] {
  if (!Array.isArray(value)) return []
  const kept = value.filter((index): index is number => typeof index === 'number' && Number.isSafeInteger(index) && index >= 0 && index < sentenceCount)
  return [...new Set(kept)].sort((a, b) => a - b).slice(0, MAX_MARKS)
}

export function withMarkToggled(marks: readonly number[], sentence: number): readonly number[] {
  if (marks.includes(sentence)) return marks.filter(mark => mark !== sentence)
  if (marks.length >= MAX_MARKS) return marks
  return [...marks, sentence].sort((a, b) => a - b)
}

export function sentenceText(words: readonly { displayText: string; spaceAfter: boolean; imageUrl: string | null }[] | undefined): string {
  let text = ''
  for (const word of words ?? []) if (!word.imageUrl) text += word.displayText.trimEnd() + (word.spaceAfter ? ' ' : '')
  return text.trim()
}

const BEATS: BeatId[] = ['reader', 'ladder']
const FOCUS_STYLES: FocusStyleId[] = ['gray', 'redact', 'highlight', 'none']
const MOTION_PRESET_IDS = Object.keys(MOTION_PRESETS)

function loadPrefs(): Partial<ReflowPrefs> {
  try {
    const raw = localStorage.getItem(PREFS_KEY)
    if (!raw) return {}
    const obj = JSON.parse(raw)
    if (!obj || typeof obj !== 'object') return {}
    const out: Partial<ReflowPrefs> = {}
    if (BEATS.includes(obj.beat)) out.beat = obj.beat
    if (FOCUS_STYLES.includes(obj.focusStyle)) out.focusStyle = obj.focusStyle
    if (obj.viewMode === 'full' || obj.viewMode === 'paragraph') out.viewMode = obj.viewMode
    if (typeof obj.fullPush === 'boolean') out.fullPush = obj.fullPush
    if (typeof obj.moveSpeed === 'number' && obj.moveSpeed > 0) out.moveSpeed = obj.moveSpeed
    if (typeof obj.panSpeed === 'number' && obj.panSpeed > 0) out.panSpeed = obj.panSpeed
    if (typeof obj.focusSpeed === 'number' && obj.focusSpeed > 0) out.focusSpeed = obj.focusSpeed
    if (typeof obj.fontSize === 'number' && obj.fontSize >= 8 && obj.fontSize <= 128) out.fontSize = Math.max(10, obj.fontSize)
    if (typeof obj.autoFont === 'boolean') out.autoFont = obj.autoFont
    if (typeof obj.width === 'number' && obj.width >= 200 && obj.width <= 4000) out.width = obj.width
    if (obj.positions && typeof obj.positions === 'object' && !Array.isArray(obj.positions)) {
      out.positions = Object.fromEntries(Object.entries(obj.positions).filter(
        ([, index]) => typeof index === 'number' && Number.isSafeInteger(index) && index >= 0,
      )) as Record<string, number>
    }
    if (obj.marks && typeof obj.marks === 'object' && !Array.isArray(obj.marks)) {
      out.marks = Object.fromEntries(Object.entries(obj.marks).map(([id, list]) => [id, cleanMarks(list)] as const).filter(([, list]) => list.length > 0))
    }
    if (typeof obj.liteMode === 'boolean') out.liteMode = obj.liteMode
    if (obj.liteVariant === 'scroll' || obj.liteVariant === 'poster') out.liteVariant = obj.liteVariant
    if (obj.liteVariant === 'stories') out.liteVariant = 'poster'
    if (obj.liteFitUnit === 'sentence' || obj.liteFitUnit === 'paragraph') out.liteFitUnit = obj.liteFitUnit
    if (obj.litePosterAlign === 'center' || obj.litePosterAlign === 'left') out.litePosterAlign = obj.litePosterAlign
    if (MOTION_PRESET_IDS.includes(obj.motionPreset)) out.motionPreset = obj.motionPreset
    return out
  } catch { return {} }
}

export const prefs: ReflowPrefs = { ...DEFAULT_PREFS, ...loadPrefs() }

export const isMobile = () => window.innerWidth <= 600

// Migrate old storage into library on first load
migrateOldStorage()

// Core signals
export type TabId = 'style' | 'library' | 'keys'

export const text$ = computed(() => activeEntry$.value?.content ?? DEFAULT_TEXT)

// Fetch constitution as default if no library entries
if (library$.value.length === 0) loadDefaultText()
export const currentPara$ = signal(0)
export const controlsOpen$ = signal(false)
export const activeTab$ = signal<TabId>('style')
export const markdownMode$ = computed(() => activeEntry$.value?.isMarkdown ?? false)

export const debug$ = signal(false)
export const viewMode$ = signal<'paragraph' | 'full'>(prefs.viewMode)
export const chosenWidth$ = signal<number | null>(prefs.width ?? null)
export const maxWidth$ = computed(() => chosenWidth$.value ?? (markdownMode$.value ? READER_WIDTH : DEFAULT_WIDTH))
export const motionPreset$ = signal<MotionPreset>(prefs.motionPreset)
export const moveSpeed$ = signal(prefs.moveSpeed)
export const panSpeed$ = signal(prefs.panSpeed)
export const focusSpeed$ = signal(prefs.focusSpeed)
export const fullPush$ = signal(prefs.fullPush)
const initiallyAuto = prefs.autoFont ?? (typeof window !== 'undefined' && isMobile())
export const fontSizing$ = signal<FontSizing>(initiallyAuto ? { kind: 'auto' } : { kind: 'manual', size: prefs.fontSize })
export const fittedFontSize$ = signal(prefs.fontSize)
export const fontSize$ = computed(() => {
  const sizing = fontSizing$.value
  return sizing.kind === 'manual' ? sizing.size : fittedFontSize$.value
})

export function setManualFontSize(size: number) {
  if (!Number.isFinite(size)) return
  const next = Math.max(10, Math.min(128, size))
  const current = fontSizing$.peek()
  if (current.kind === 'manual' && current.size === next) return
  fontSizing$.value = { kind: 'manual', size: next }
}

export function toggleAutoFont() {
  if (fontSizing$.peek().kind === 'auto') setManualFontSize(fontSize$.peek())
  else fontSizing$.value = { kind: 'auto' }
}
export const liteMode$ = signal(prefs.liteMode)
export const liteVariant$ = signal<'scroll' | 'poster'>(prefs.liteVariant)
export const liteFitUnit$ = signal<'sentence' | 'paragraph'>(prefs.liteFitUnit)
export const litePosterAlign$ = signal<'center' | 'left'>(prefs.litePosterAlign)

// Sync motion speeds when preset changes
effect(() => {
  const preset = MOTION_PRESETS[motionPreset$.value]
  if (preset) {
    moveSpeed$.value = preset.move
    panSpeed$.value = preset.pan
    focusSpeed$.value = preset.focus
  }
})

// Engine state signals (updated from engine callbacks)
export const beat$ = signal<BeatId>(prefs.beat)
export const focusStyle$ = signal<FocusStyleId>(prefs.focusStyle)
export const sentence$ = signal<number | null>(0)
const readingPosition$ = signal<{ articleId: string | null; sentence: number | null }>({ articleId: null, sentence: null })
export const globalSentence$ = computed(() => readingPosition$.value.sentence)
export const searchOpen$ = signal(false)
export const searchFocus$ = signal(0)
export function openSearch() {
  searchOpen$.value = true
  searchFocus$.value++
}
export const zoomedOut$ = signal(false)
export const searchQuery$ = signal('')
export const searchResult$ = signal<SearchResult>(NO_SEARCH)
export const searchHits$ = computed(() => searchResult$.value.sentences)
export type Thread = { of: 'none' } | { of: 'search' } | { of: 'marks'; sentences: readonly number[] }
const NO_THREAD: Thread = { of: 'none' }
const SEARCH_THREAD: Thread = { of: 'search' }
export const thread$ = signal<Thread>(NO_THREAD)
export type Cue = 'copied' | 'link copied' | 'back' | 'forward'
export const cue$ = signal<Cue | null>(null)
let cueTimer: ReturnType<typeof setTimeout> | undefined
export function flashCue(cue: Cue) {
  cue$.value = cue
  clearTimeout(cueTimer)
  cueTimer = setTimeout(() => { cue$.value = null }, 900)
}
export const layoutVersion$ = signal(0) // Bumped on layout for debug panel refresh

const savedPositions = new Map(Object.entries(prefs.positions))

export function setReadingSentence(sentence: number | null) {
  const position = readingPosition$.peek()
  if (position.articleId !== (activeEntry$.peek()?.id ?? null)) return
  if (position.sentence !== sentence) readingPosition$.value = { ...position, sentence }
}

// Derived document data
export const baseParagraphs$ = computed(() =>
  markdownMode$.value
    ? markdownToParagraphs(text$.value)
    : splitParagraphs(text$.value)
)

export const document$ = computed(() => {
  // Different library entries can have identical text and still own different cursors.
  void activeEntry$.value
  return parseDocument(baseParagraphs$.value, markdownMode$.value)
})

const NO_MARKS: readonly number[] = []
const savedMarks$ = signal<Record<string, readonly number[]>>(prefs.marks)
export const marks$ = computed(() => {
  const id = activeEntry$.value?.id
  const saved = id ? savedMarks$.value[id] : undefined
  if (!saved || saved.length === 0) return NO_MARKS
  const count = document$.value.sentenceCount
  return saved[saved.length - 1] < count ? saved : cleanMarks(saved, count)
})

export function toggleMark() {
  const id = activeEntry$.peek()?.id
  const sentence = globalSentence$.peek()
  if (!id || sentence === null) return
  savedMarks$.value = { ...savedMarks$.peek(), [id]: withMarkToggled(marks$.peek(), sentence) }
}

export const sortMode$ = signal<SortMode>('book')

export function unfoldThread() {
  batch(() => {
    thread$.value = NO_THREAD
    sortMode$.value = 'book'
  })
}

export function toggleThread() {
  if (thread$.peek().of !== 'none') unfoldThread()
  else if (searchHits$.peek().length > 0) thread$.value = SEARCH_THREAD
  else if (marks$.peek().length > 0) thread$.value = { of: 'marks', sentences: marks$.peek() }
}

export const threadSentences$ = computed<readonly number[] | null>(() => {
  const thread = thread$.value
  return thread.of === 'search' ? searchResult$.value.thread : thread.of === 'marks' ? thread.sentences : null
})

const RADIUS_KEY = 'reflow-gather-radius'
function loadRadius(): number {
  try { return clampRadius(JSON.parse(sessionStorage.getItem(RADIUS_KEY) ?? 'null')) } catch { return clampRadius(null) }
}
export const gatherRadius$ = signal(loadRadius())
effect(() => {
  const radius = gatherRadius$.value
  try { sessionStorage.setItem(RADIUS_KEY, String(radius)) } catch {}
})
export function stepRadius(direction: -1 | 1) {
  gatherRadius$.value = clampRadius(gatherRadius$.peek() + direction)
}

const NEXT_SORT: Record<SortMode, SortMode> = { book: 'next', next: 'prev', prev: 'book' }
export function cycleSort() {
  if (thread$.peek().of !== 'search' || searchResult$.peek().anchors.length === 0) return
  sortMode$.value = NEXT_SORT[sortMode$.peek()]
}

export const concordance$ = computed(() => {
  const mode = sortMode$.value
  if (mode === 'book' || thread$.value.of !== 'search') return null
  const { anchors, span } = searchResult$.value
  return anchors.length > 0 ? concordance(document$.value, anchors, span, mode) : null
})

export const shownSentences$ = computed<readonly number[] | null>(() => {
  const core = threadSentences$.value
  const radius = gatherRadius$.value
  if (!core || radius >= RADIUS_ALL) return null
  const { sentenceCount, wordsBySentence } = document$.value
  return widen(core, radius, sentenceCount, sentence => (wordsBySentence[sentence]?.[0]?.baseScale ?? 1) > 1.01)
})

export function stepTargets(): readonly number[] {
  const hits = searchHits$.peek()
  return hits.length > 0 ? hits : marks$.peek()
}

export function readingSentenceText(): string {
  const sentence = globalSentence$.peek()
  return sentence === null ? '' : sentenceText(document$.peek().wordsBySentence[sentence])
}

export function readingSentenceLink(): string {
  const sentence = globalSentence$.peek()
  const source = activeEntry$.peek()?.source
  return sentence === null || !source ? '' : sentenceLink(location.origin, source, document$.peek(), sentence)
}

export const arrival$ = signal<{ source: string; anchor: SentenceAnchor } | null>(null)

const suggestionCache = new WeakMap<DocumentModel, Suggestions>()
const suggestionsVersion$ = signal(0)
let suggesting: DocumentModel | null = null
export const suggestions$ = computed(() => {
  void suggestionsVersion$.value
  return suggestionCache.get(document$.value) ?? null
})

const SUGGEST_SLICE_MS = 6

function whenIdle(fn: (budget: number) => void) {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(deadline => fn(Math.min(SUGGEST_SLICE_MS, deadline.timeRemaining())), { timeout: 250 })
  else setTimeout(() => fn(SUGGEST_SLICE_MS), 0)
}

effect(() => {
  if (!searchOpen$.value) return
  const model = document$.value
  if (suggestionCache.has(model) || suggesting === model) return
  suggesting = model
  const steps = suggestSteps(model)
  const run = (budget: number) => {
    if (suggesting !== model) return
    const until = performance.now() + budget
    for (;;) {
      const step = steps.next()
      if (step.done) {
        suggesting = null
        suggestionCache.set(model, step.value)
        suggestionsVersion$.value++
        return
      }
      if (performance.now() >= until) break
    }
    whenIdle(run)
  }
  whenIdle(run)
})

export const sentenceCounts$ = computed(() => document$.value.sentenceCounts)
export type Heading = { sentence: number; text: string; level: number }
export const headings$ = computed<Heading[]>(() => {
  const headings: Heading[] = []
  const sentences = document$.value.wordsBySentence
  for (let sentence = 0; sentence < sentences.length; sentence++) {
    const words = sentences[sentence]
    const scale = words?.[0]?.baseScale ?? 1
    if (scale <= 1.01 || words[0].imageUrl) continue
    headings.push({ sentence, text: words.map(w => w.displayText).join('').trim(), level: 0 })
  }
  const scales = [...new Set(headings.map(h => document$.value.wordsBySentence[h.sentence][0].baseScale))].sort((a, b) => b - a)
  for (const heading of headings) heading.level = scales.indexOf(document$.value.wordsBySentence[heading.sentence][0].baseScale)
  return headings
})
export const currentHeading$ = computed<Heading | null>(() => {
  const sentence = globalSentence$.value
  if (sentence === null) return null
  let current: Heading | null = null
  for (const heading of headings$.value) {
    if (heading.sentence > sentence) break
    current = heading
  }
  return current
})

effect(() => {
  const entry = activeEntry$.value
  const previous = readingPosition$.peek()
  if (previous.articleId !== null && previous.sentence !== null) {
    savedPositions.set(previous.articleId, previous.sentence)
  }
  const { sentenceCount, sentenceCounts } = document$.peek()
  const saved = entry ? savedPositions.get(entry.id) ?? 0 : 0
  const sentence = sentenceCount > 0 ? Math.min(saved, sentenceCount - 1) : null
  batch(() => {
    currentPara$.value = mapSentenceToParagraph(sentence ?? 0, sentenceCounts).paragraphIndex
    readingPosition$.value = { articleId: entry?.id ?? null, sentence }
  })
})

// Debounced preferences save
let pendingSave: { timer: ReturnType<typeof setTimeout>; prefs: ReflowPrefs } | null = null

export function flushPrefs() {
  if (!pendingSave) return
  const { timer, prefs } = pendingSave
  pendingSave = null
  clearTimeout(timer)
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)) } catch {}
}

effect(() => {
  const { articleId, sentence } = readingPosition$.value
  const positions = new Map<string, number>()
  for (const entry of library$.value) {
    const index = entry.id === articleId ? sentence : savedPositions.get(entry.id)
    if (index != null) positions.set(entry.id, index)
  }
  for (const id of savedPositions.keys()) {
    if (!positions.has(id)) savedPositions.delete(id)
  }
  const activeId = activeEntry$.value?.id
  const activeMarks = marks$.value
  const marks: Record<string, readonly number[]> = {}
  for (const entry of library$.value) {
    const list = entry.id === activeId ? activeMarks : savedMarks$.value[entry.id]
    if (list && list.length > 0) marks[entry.id] = list
  }
  const current: ReflowPrefs = {
    beat: beat$.value,
    focusStyle: focusStyle$.value,
    viewMode: viewMode$.value,
    fullPush: fullPush$.value,
    moveSpeed: moveSpeed$.value,
    panSpeed: panSpeed$.value,
    focusSpeed: focusSpeed$.value,
    fontSize: fontSize$.value,
    autoFont: fontSizing$.value.kind === 'auto',
    ...(chosenWidth$.value === null ? {} : { width: chosenWidth$.value }),
    positions: Object.fromEntries(positions),
    marks,
    liteMode: liteMode$.value,
    liteVariant: liteVariant$.value,
    liteFitUnit: liteFitUnit$.value,
    litePosterAlign: litePosterAlign$.value,
    motionPreset: motionPreset$.value,
  }
  if (pendingSave) clearTimeout(pendingSave.timer)
  pendingSave = { timer: setTimeout(flushPrefs, 500), prefs: current }
})

export const paragraphs$ = computed(() => {
  if (viewMode$.value === 'full') {
    const full = document$.value.paragraphs.join('\n\n').trim()
    return full ? [full] : []
  }
  return document$.value.paragraphs
})

export function setViewMode(mode: 'paragraph' | 'full') {
  if (mode === viewMode$.value) return
  const paragraphIndex = mode === 'full' ? 0 : activeParagraphIndex$.value
  batch(() => {
    viewMode$.value = mode
    currentPara$.value = paragraphIndex
  })
}

// Helper functions
export function getSentenceOffset(counts: number[], paragraphIndex: number): number {
  let offset = 0
  for (let i = 0; i < paragraphIndex; i++) offset += counts[i] || 0
  return offset
}

export function mapSentenceToParagraph(sentenceIndex: number, counts: number[]): { paragraphIndex: number; localSentence: number } {
  if (counts.length === 0) {
    return { paragraphIndex: 0, localSentence: 0 }
  }
  let offset = 0
  for (let i = 0; i < counts.length; i++) {
    const count = counts[i]
    if (sentenceIndex < offset + count) {
      return { paragraphIndex: i, localSentence: sentenceIndex - offset }
    }
    offset += count
  }
  const lastIndex = Math.max(0, counts.length - 1)
  return { paragraphIndex: lastIndex, localSentence: Math.max(0, (counts[lastIndex] || 1) - 1) }
}

// Load constitution as default text
export async function loadDefaultText(): Promise<boolean> {
  try {
    const res = await fetch('/constitution.md')
    if (!res.ok || res.headers.get('content-type')?.startsWith('text/html')) return false
    const raw = await res.text()
    return Boolean(raw.trim()) && addStarterEntry(raw)
  } catch {
    return false
  }
}
