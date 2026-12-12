import { useRef } from 'preact/hooks'
import { useComputed, useSignalEffect, batch, untracked } from '@preact/signals'
import { ControlPanel } from './components/ControlPanel'
import { CenterIndicator } from './components/Indicator'
import { DebugPanel } from './components/DebugPanel'
import { ArticleHeader } from './components/ArticleHeader'
import { PasteToast } from './components/PasteToast'
import { SearchBar } from './components/SearchBar'
import { SectionSpine } from './components/SectionSpine'
import { createEngine } from './syntaxExploder/engine'
import { searchTerm } from './syntaxExploder/search'
import { stripJinaPreamble, stripInlineMarkers } from './syntaxExploder/document'
import {
  text$,
  currentPara$,
  activeParagraphIndex$,
  controlsOpen$,
  activeTab$,
  markdownMode$,
  debug$,
  viewMode$,
  setViewMode,
  maxWidth$,
  isMobile,
  fullPush$,
  fontSizing$,
  beat$,
  focusStyle$,
  moveSpeed$,
  panSpeed$,
  focusSpeed$,
  sentence$,
  globalSentence$,
  setReadingSentence,
  layoutVersion$,
  fontSize$,
  paragraphs$,
  baseParagraphs$,
  document$,
  sentenceCounts$,
  getSentenceOffset,
  mapSentenceToParagraph,
  READER_FONT,
  headings$,
  searchOpen$,
  zoomedOut$,
  searchQuery$,
  searchHits$,
  searchResult$,
  thread$,
  unfoldThread,
  marks$,
  stepTargets,
  threadSentences$,
  shownSentences$,
  concordance$,
  sortMode$,
  flashCue,
  arrival$,
} from './state/signals'
import { findAnchor } from './state/sentenceLink'
import { NO_JUMPS, loadJumps, pushJump, saveJumps, stepJump, type JumpList } from './state/jumps'
import { useEngineInput } from './hooks/useEngineInput'
import { activeEntry$, library$ } from './state/library'

// Default monospace font (matches engine default)
export const MONO_FONT = 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace'

type Engine = ReturnType<typeof createEngine>

interface AppProps {
  engine: Engine
}

export function App({ engine }: AppProps) {
  const engineRef = useRef(engine)
  const initialScope = useRef<{
    entry: typeof activeEntry$.value
    model: typeof document$.value
    mode: typeof viewMode$.value
  } | null>({
    entry: activeEntry$.peek(),
    model: document$.peek(),
    mode: viewMode$.peek(),
  })

  // Input handling
  useEngineInput({
    canvas: engine.canvas,
    engineRef,
    nextParagraph: () => moveScopedParagraph(engineRef.current, 1),
    prevParagraph: () => moveScopedParagraph(engineRef.current, -1),
    jumpParagraph,
    jumpHeading,
    walkJumps,
    jumpTo,
    stepSearch,
    restartReading,
    toggleViewMode,
    openInput: () => {
      batch(() => {
        if (controlsOpen$.value) {
          controlsOpen$.value = false
        } else {
          controlsOpen$.value = true
          activeTab$.value = 'library'
        }
      })
    },
  })

  // Sync engine settings
  useSignalEffect(() => {
    const engine = engineRef.current
    if (!engine) return

    // Commit layout properties
    engine.commit({
      debug: debug$.value,
      beat: beat$.value,
      fontSizing: fontSizing$.value,
      maxContentWidth: maxWidth$.value,
    })

    // Set runtime properties
    engine.setFocusStyle(focusStyle$.value)
    engine.setIsolate(viewMode$.value === 'paragraph' && !isMobile())
    engine.setFullFocusPush(fullPush$.value)
    engine.setMoveSpeed(moveSpeed$.value)
    engine.setPanSpeed(panSpeed$.value)
    engine.setFocusSpeed(focusSpeed$.value)
  })

  // Sync scope with engine
  useSignalEffect(() => {
    const engine = engineRef.current
    if (!engine) return
    const entry = activeEntry$.value
    const model = document$.value
    const mode = scopedView()
    if (mode === 'paragraph') void currentPara$.value
    void markdownMode$.value
    const initial = initialScope.current
    initialScope.current = null
    if (initial?.entry === entry && initial.model === model && initial.mode === mode) return
    applyEngineScope(engine)
  })

  useSignalEffect(() => {
    const engine = engineRef.current
    const model = document$.value
    const query = searchOpen$.value ? searchQuery$.value : ''
    if (!engine || engine.getModel() !== model) return
    searchResult$.value = engine.setSearch(query)
    if (findPending) {
      findPending = false
      untracked(() => findSearch(engine))
    }
  })

  useSignalEffect(() => {
    const thread = thread$.value
    const hits = searchHits$.value
    const sorted = concordance$.value
    if (!sorted) engineRef.current.setConcordance(null)
    if (thread.of === 'search' && hits.length === 0) unfoldThread()
    else engineRef.current.setThread(shownSentences$.value, threadSentences$.value)
    if (sorted) engineRef.current.setConcordance(sorted)
  })

  useSignalEffect(() => {
    engineRef.current.setMarks(marks$.value)
  })

  useSignalEffect(() => {
    engineRef.current.onJump = rememberJump
    engineRef.current.onWordPick = searchWord
    engineRef.current.onRowPick = () => { sortMode$.value = 'book' }
    engineRef.current.onZoom = zoomedOut => { zoomedOut$.value = zoomedOut }
    const model = document$.value
    unfoldThread()
    jumpsOf = untracked(() => activeEntry$.value?.id ?? null)
    jumps = loadJumps(jumpsOf, model.sentenceCount)
  })

  useSignalEffect(() => {
    const arrival = arrival$.value
    if (!arrival) return
    void layoutVersion$.value
    const model = document$.value
    const engine = engineRef.current
    if (activeEntry$.value?.source !== arrival.source || engine.getModel() !== model) return
    untracked(() => {
      arrival$.value = null
      jumpTo(engine, findAnchor(model, arrival.anchor))
    })
  })

  const isAtEnd = useComputed(() => {
    const total = document$.value.sentenceCount
    const global = globalSentence$.value
    if (total <= 0 || global == null) return false
    return global >= total - 1
  })

  const debugData = useComputed(() => {
    void layoutVersion$.value
    const source = text$.value || ''
    const normalized = stripJinaPreamble(source)
    const baseParas = baseParagraphs$.value
    const viewParas = paragraphs$.value
    const idx = currentPara$.value
    const raw = baseParas[idx] || ''
    const viewPara = viewParas[idx] || ''
    const plain = stripInlineMarkers(viewPara)
    const gSent = globalSentence$.value
    const headings = baseParas.filter((p) => p.startsWith('# ') || p.startsWith('## '))
    const listItems = baseParas.filter((p) => /^-\s+/.test(p))
    const sourceFootnotes = normalized.match(/\[\^\d+\]/g) || []

    let paraId = 0
    let paraRange = '—'
    if (gSent !== null) {
      const words = document$.value.words
      const word = words.find((w) => w.sentenceIndex === gSent)
      if (word) paraId = word.paragraphIndex
      const rows = engineRef.current?.getParagraphRows(paraId)
      if (rows) paraRange = `${rows.minRow}-${rows.maxRow}`
    }

    return {
      mode: markdownMode$.value ? 'markdown' : 'plain',
      view: viewMode$.value,
      paraIndex: idx,
      paraTotal: baseParas.length,
      viewParaCount: viewParas.length,
      sentenceId: sentence$.value,
      globalSentence: gSent,
      paraId,
      paraRange,
      wordCount: document$.value.words.length,
      headingCount: headings.length,
      listCount: listItems.length,
      footnoteCount: sourceFootnotes.length,
      source,
      normalized,
      paragraph: raw,
      viewPara,
      plain,
      headings,
      listItems,
      perfMetrics: engineRef.current?.getPerfMetrics(),
      fontSize: fontSize$.value,
    }
  })

  return (
    <>
      <CenterIndicator
        atEnd={isAtEnd.value}
        current={(globalSentence$.value ?? -1) + 1}
        total={document$.value.sentenceCount}
      />
      <ArticleHeader />
      <SectionSpine onPick={(sentence) => jumpTo(engineRef.current, sentence)} />
      <SearchBar onStep={(direction) => stepSearch(engineRef.current, direction)} onPick={(word) => pickSearch(engineRef.current, word)} />
      <ControlPanel />
      {debug$.value && <DebugPanel data={debugData.value} />}
      <PasteToast />
    </>
  )
}

function scopedView(): 'full' | 'paragraph' {
  return viewMode$.value === 'paragraph' && isMobile() ? 'paragraph' : 'full'
}

export function applyEngineScope(engine: Engine, opts: { snap?: boolean } = { snap: true }) {
  const counts = sentenceCounts$.value
  const paragraphIndex = currentPara$.value
  const view = scopedView()
  const isMarkdown = markdownMode$.value
  const nextDoc = document$.value
  const global = untracked(() => globalSentence$.value)
  const fontFamily = isMarkdown ? READER_FONT : MONO_FONT
  const snap = opts.snap ?? true

  engine.batch(() => {
    if (view === 'full') {
      const breakRows = isMarkdown ? 2 : 1
      engine.commit({
        model: nextDoc,
        scope: { mode: 'full', paragraphBreakRows: breakRows },
        fontFamily,
      }, { snap })
      if (engine.getGlobalSentence() !== global) engine.setSentence(global, { snap })
      return
    }

    const offset = getSentenceOffset(counts, paragraphIndex)
    const sentenceCount = counts[paragraphIndex] ?? 0
    engine.commit({
      model: nextDoc,
      scope: { mode: 'paragraph', paragraphIndex, sentenceOffset: offset, sentenceCount },
      fontFamily,
    }, { snap })
    const local = global !== null && sentenceCount > 0
      ? Math.max(0, Math.min(sentenceCount - 1, global - offset))
      : null
    if (engine.getGlobalSentence() !== (local === null ? null : offset + local)) {
      engine.setSentence(local, { snap })
    }
  })
}

let jumps: JumpList = NO_JUMPS
let jumpsOf: string | null = null
let findPending = false

function setJumps(next: JumpList) {
  if (next === jumps) return
  jumps = next
  saveJumps(jumpsOf, next, library$.peek().map(entry => entry.id))
}

function rememberJump(from: number, to: number) {
  setJumps(pushJump(jumps, from, to))
}

function goToSentence(engine: Engine, sentence: number | null) {
  batch(() => {
    if (scopedView() !== 'paragraph' || sentence === null) {
      engine.goToGlobal(sentence)
      return
    }
    const { paragraphIndex, localSentence } = mapSentenceToParagraph(sentence, sentenceCounts$.value)
    setReadingSentence(sentence)
    if (currentPara$.value !== paragraphIndex) {
      currentPara$.value = paragraphIndex
      applyEngineScope(engine, { snap: false })
    }
    engine.setSentence(localSentence)
  })
}

function jumpTo(engine: Engine, sentence: number) {
  const from = globalSentence$.peek()
  if (from === sentence) return
  if (from !== null) rememberJump(from, sentence)
  goToSentence(engine, sentence)
}

function walkJumps(engine: Engine, direction: -1 | 1) {
  const here = globalSentence$.peek()
  if (here === null) return
  const step = stepJump(jumps, here, direction)
  if (!step) return
  setJumps(step.list)
  const target = Math.min(step.to, document$.peek().sentenceCount - 1)
  const thread = threadSentences$.peek()
  if (thread && !thread.includes(target)) unfoldThread()
  goToSentence(engine, target)
  flashCue(direction === -1 ? 'back' : 'forward')
}

function jumpHeading(engine: Engine, direction: -1 | 1) {
  const from = globalSentence$.peek() ?? 0
  const headings = headings$.peek()
  const target = direction === 1
    ? headings.find(heading => heading.sentence > from)
    : [...headings].reverse().find(heading => heading.sentence < from)
  if (target) jumpTo(engine, target.sentence)
}

function stepSearch(engine: Engine, direction: -1 | 1) {
  if (engine.sorted()) {
    if (direction === 1) engine.nextSentence()
    else engine.prevSentence()
    return
  }
  const hits = stepTargets()
  if (hits.length === 0) return
  const from = globalSentence$.peek() ?? -1
  const target = direction === 1
    ? hits.find(sentence => sentence > from) ?? hits[0]
    : [...hits].reverse().find(sentence => sentence < from) ?? hits[hits.length - 1]
  jumpTo(engine, target)
}

function pickSearch(engine: Engine, word: string) {
  if (searchQuery$.peek() === word) return findSearch(engine)
  findPending = true
  searchQuery$.value = word
}

function searchWord(text: string) {
  const term = searchTerm(text)
  if (!term) return
  batch(() => {
    const again = searchOpen$.peek() && searchQuery$.peek().trim().toLowerCase() === term
    searchQuery$.value = again ? '' : term
    searchOpen$.value = !again
  })
}

function findSearch(engine: Engine) {
  const hits = stepTargets()
  if (hits.length === 0) return
  const from = globalSentence$.peek() ?? 0
  jumpTo(engine, hits.find(sentence => sentence >= from) ?? hits[0])
}

function restartReading(engine: Engine) {
  if (document$.peek().sentenceCount > 0) jumpTo(engine, 0)
}

function moveScopedParagraph(engine: Engine, direction: -1 | 1): boolean {
  if (scopedView() !== 'paragraph') return false
  const target = currentPara$.value + direction
  if (target < 0 || target >= sentenceCounts$.value.length) return false
  batch(() => {
    currentPara$.value = target
    applyEngineScope(engine, { snap: false })
  })
  return true
}

function jumpParagraph(engine: Engine, direction: -1 | 1) {
  if (scopedView() === 'paragraph') {
    moveScopedParagraph(engine, direction)
    return
  }
  if (engine.stepBlock(direction)) return
  const core = threadSentences$.peek()
  if (core && engine.inThread()) {
    const from = globalSentence$.peek() ?? -1
    let at = 0
    while (at < core.length && core[at] <= from) at++
    const target = direction === 1 ? core[at] : core[(core[at - 1] === from ? at - 1 : at) - 1]
    if (target !== undefined) goToSentence(engine, target)
    return
  }
  const counts = sentenceCounts$.value
  const here = activeParagraphIndex$.value
  const hereStart = getSentenceOffset(counts, here)
  if (direction === -1 && (globalSentence$.peek() ?? 0) > hereStart) {
    engine.setSentence(hereStart)
    return
  }
  for (let target = here + direction; target >= 0 && target < counts.length; target += direction) {
    if (counts[target] > 0) {
      engine.setSentence(getSentenceOffset(counts, target))
      return
    }
  }
}

function toggleViewMode() {
  setViewMode(viewMode$.value === 'full' ? 'paragraph' : 'full')
}
