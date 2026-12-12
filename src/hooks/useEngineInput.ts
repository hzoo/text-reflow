import { useEffect } from 'preact/hooks'
import type { createEngine } from '../syntaxExploder/engine'
import {
  controlsOpen$,
  activeTab$,
  fontSize$,
  setManualFontSize,
  searchOpen$,
  thread$,
  toggleThread,
  unfoldThread,
  toggleMark,
  stepTargets,
  readingSentenceText,
  readingSentenceLink,
  flashCue,
  document$,
  openSearch,
  stepRadius,
  cycleSort,
  sortMode$,
} from '../state/signals'
import { pasteToast$ } from '../components/PasteToast'
import { readFileToEntry, fetchUrlToEntry, normalizeUrlForJina } from '../state/library'

type Engine = ReturnType<typeof createEngine>

interface UseEngineInputDeps {
  canvas: HTMLCanvasElement
  engineRef: { current: Engine | null }
  nextParagraph: () => boolean
  prevParagraph: () => boolean
  jumpParagraph: (engine: Engine, direction: -1 | 1) => void
  jumpHeading: (engine: Engine, direction: -1 | 1) => void
  walkJumps: (engine: Engine, direction: -1 | 1) => void
  jumpTo: (engine: Engine, sentence: number) => void
  stepSearch: (engine: Engine, direction: -1 | 1) => void
  restartReading: (engine: Engine) => void
  toggleViewMode: () => void
  openInput: () => void
}

export function useEngineInput(deps: UseEngineInputDeps) {
  useEffect(() => {
    const { canvas, engineRef } = deps

    const stepNextSentence = () => {
      const engine = engineRef.current
      if (!engine) return
      if (engine.nextSentence() === 'wrap') deps.nextParagraph()
    }

    const stepPrevSentence = () => {
      const engine = engineRef.current
      if (!engine) return
      if (engine.prevSentence() === 'wrap') {
        if (deps.prevParagraph()) engine.goToLastSentence()
      }
    }

    const stepByDelta = (deltaY: number, acc: { value: number }, threshold: number) => {
      const engine = engineRef.current
      if (!engine) return

      acc.value += deltaY
      engine.batch(() => {
        while (acc.value >= threshold) {
          if (engine.nextSentence() === 'wrap') deps.nextParagraph()
          acc.value -= threshold
        }
        while (acc.value <= -threshold) {
          if (engine.prevSentence() === 'wrap') {
            if (deps.prevParagraph()) engine.goToLastSentence()
          }
          acc.value += threshold
        }
      })
    }

    // --- Keyboard ---
    const handleKeyDown = (e: KeyboardEvent) => {
      const active = document.activeElement as HTMLElement | null
      if (active) {
        const tag = active.tagName
        if (tag === 'INPUT' || tag === 'TEXTAREA' || active.isContentEditable) return
      }

      const engine = engineRef.current
      if (!engine) return

      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        openSearch()
        return
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return

      const key = e.key.toLowerCase()
      const steps = e.key.startsWith('Arrow') || e.key.startsWith('Page') || 'jkhl[]=+- '.includes(key)
      if (e.repeat && !steps) return

      engine.batch(() => {
        if (key === '1') engine.setBeat('reader')
        else if (key === '2') engine.setBeat('ladder')
        else if (e.key === 'ArrowDown' || key === 'j' || (key === ' ' && !e.shiftKey)) {
          e.preventDefault()
          if (engine.inMap()) deps.jumpParagraph(engine, 1)
          else stepNextSentence()
        }
        else if (e.key === 'ArrowUp' || key === 'k' || key === ' ') {
          e.preventDefault()
          if (engine.inMap()) deps.jumpParagraph(engine, -1)
          else stepPrevSentence()
        }
        else if (e.key === 'ArrowRight' || key === 'l' || e.key === 'PageDown') { if (!engine.stepColumn(1)) deps.jumpParagraph(engine, 1) }
        else if (e.key === 'ArrowLeft' || key === 'h' || e.key === 'PageUp') { if (!engine.stepColumn(-1)) deps.jumpParagraph(engine, -1) }
        else if (key === ']' || key === '[') {
          const direction = key === ']' ? 1 : -1
          if (engine.stepBlock(direction)) return
          if (thread$.value.of !== 'none') stepRadius(direction)
          else deps.jumpHeading(engine, direction)
        }
        else if (e.key === 'Backspace') { e.preventDefault(); deps.walkJumps(engine, e.shiftKey ? 1 : -1) }
        else if (key === '/') { e.preventDefault(); openSearch() }
        else if (key === 'n' && stepTargets().length > 0) deps.stepSearch(engine, e.shiftKey ? -1 : 1)
        else if (key === 'g') toggleThread()
        else if (key === 's') cycleSort()
        else if (e.key === 'Enter' && sortMode$.value !== 'book') sortMode$.value = 'book'
        else if (key === 'x') toggleMark()
        else if (key === 'c') {
          const text = e.shiftKey ? readingSentenceLink() : readingSentenceText()
          const cue = e.shiftKey ? 'link copied' : 'copied'
          if (text) Promise.resolve().then(() => navigator.clipboard.writeText(text)).then(() => flashCue(cue), () => {})
        }
        else if (key === 'f') engine.cycleFocusStyle()
        else if (key === 'v') deps.toggleViewMode()
        else if (key === 'r' || e.key === 'Home') deps.restartReading(engine)
        else if (key === 'e' || e.key === 'End') deps.jumpTo(engine, document$.peek().sentenceCount - 1)
        else if (key === 'z') engine.toggleOverview()
        else if (key === 'i' || key === 'm') { e.preventDefault(); deps.openInput() }
        else if (key === '=' || key === '+') setManualFontSize(fontSize$.peek() + 2)
        else if (key === '-') setManualFontSize(fontSize$.peek() - 2)
        else if (key === '?') {
          const showing = controlsOpen$.value && activeTab$.value === 'keys'
          activeTab$.value = 'keys'
          controlsOpen$.value = !showing
        }
        else if (e.key === 'Escape') {
          if (controlsOpen$.value) controlsOpen$.value = false
          else if (sortMode$.value !== 'book') sortMode$.value = 'book'
          else if (thread$.value.of !== 'none') unfoldThread()
          else if (searchOpen$.value) searchOpen$.value = false
          else engine.setZoom(1)
        }
      })
    }

    // --- Wheel ---
    const wheelAccum = { value: 0 }
    let sidewaysAccum = 0
    const handleWheel = (e: WheelEvent) => {
      if (e.ctrlKey) {
        e.preventDefault()
        const engine = engineRef.current
        if (engine) engine.setZoom(engine.getZoom() * Math.exp(-e.deltaY * 0.01))
        return
      }
      const target = e.target as Element | null
      if (target && target.closest('[data-native-scroll="true"]')) return
      const engine = engineRef.current
      if (engine?.inMap()) {
        e.preventDefault()
        if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
          sidewaysAccum += e.deltaX
          if (Math.abs(sidewaysAccum) >= 80) {
            engine.stepColumn(sidewaysAccum > 0 ? 1 : -1)
            sidewaysAccum = 0
          }
        } else {
          engine.scrollMap(e.deltaY * 0.5)
        }
        return
      }
      if (Math.abs(e.deltaY) < 1) return
      e.preventDefault()
      const notches = (e as WheelEvent & { wheelDeltaY?: number }).wheelDeltaY ?? 0
      const fromMouseWheel = e.deltaMode !== 0 || (notches !== 0 && notches % 120 === 0 && Math.abs(e.deltaY) >= 50)
      const distance = e.deltaMode === 1 ? e.deltaY * 40 : e.deltaY
      if (!engine?.scrollBy(distance, !fromMouseWheel)) stepByDelta(e.deltaY, wheelAccum, 60)
    }

    let gestureStartZoom = 1
    let nativePinch = false
    const handleGestureStart = (e: Event) => {
      e.preventDefault()
      nativePinch = true
      gestureStartZoom = engineRef.current?.getZoom() ?? 1
    }
    const handleGestureChange = (e: Event) => {
      e.preventDefault()
      engineRef.current?.setZoom(gestureStartZoom * (e as Event & { scale: number }).scale)
    }

    // --- Touch ---
    type CanvasTouch =
      | { kind: 'tap'; id: number; x: number; y: number; startedAt: number }
      | { kind: 'scrub'; lastY: number; accumulated: { value: number }; startSpread: number; startZoom: number; pinching: boolean }
    let touch: CanvasTouch | null = null

    const getTouchCenterY = (touches: TouchList) => (touches[0].clientY + touches[1].clientY) / 2
    const getTouchSpread = (touches: TouchList) => Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY)

    const handleTouchStart = (e: TouchEvent) => {
      const touches = e.targetTouches
      if (touches.length === 1) {
        const { identifier, clientX, clientY } = touches[0]
        touch = { kind: 'tap', id: identifier, x: clientX, y: clientY, startedAt: Date.now() }
      } else if (touches.length === 2) {
        touch = {
          kind: 'scrub', lastY: getTouchCenterY(touches), accumulated: { value: 0 },
          startSpread: Math.max(1, getTouchSpread(touches)), startZoom: engineRef.current?.getZoom() ?? 1, pinching: false,
        }
      } else {
        touch = null
      }
    }

    const handleTouchMove = (e: TouchEvent) => {
      if (touch?.kind !== 'scrub' || e.targetTouches.length !== 2) return
      e.preventDefault()
      const currentY = getTouchCenterY(e.targetTouches)
      const delta = touch.lastY - currentY
      touch.lastY = currentY
      const engine = engineRef.current
      if (engine && !nativePinch) {
        const spread = getTouchSpread(e.targetTouches) / touch.startSpread
        if (Math.abs(spread - 1) > 0.08) touch.pinching = true
        if (touch.pinching) engine.setZoom(touch.startZoom * spread)
      }
      if (Math.abs(delta) < 0.5) return
      if (engine?.inMap()) engine.scrollMap(delta * 0.5)
      else if (!engine?.scrollBy(delta, true)) stepByDelta(delta, touch.accumulated, 120)
    }

    const handleTouchCancel = () => { touch = null }

    const handleTouchEnd = (e: TouchEvent) => {
      const finished = touch
      touch = null
      if (finished?.kind !== 'tap') return
      if (e.changedTouches.length !== 1) return
      const ended = e.changedTouches[0]
      if (ended.identifier !== finished.id) return
      const dx = ended.clientX - finished.x
      const dy = ended.clientY - finished.y
      const dt = Date.now() - finished.startedAt
      if (dt > 300) return

      const engine = engineRef.current
      if (!engine) return

      const absX = Math.abs(dx), absY = Math.abs(dy)
      if (absX < 50 && absY < 50) {
        if (engine.getZoom() === 1) controlsOpen$.value = !controlsOpen$.value
        return
      }

      if (absX > absY) {
        if (dx > 50) deps.jumpParagraph(engine, -1)
        else if (dx < -50) deps.jumpParagraph(engine, 1)
      } else {
        if (dy > 50) {
          if (engine.prevSentence() === 'wrap' && deps.prevParagraph()) engine.goToLastSentence()
        } else if (dy < -50) {
          if (engine.nextSentence() === 'wrap') deps.nextParagraph()
        }
      }
    }

    const handleClickOutsideMenu = (e: MouseEvent) => {
      if (!controlsOpen$.value || e.target !== canvas || (e as PointerEvent).pointerType === 'touch') return
      e.stopPropagation()
      controlsOpen$.value = false
    }

    const handleCopy = (e: ClipboardEvent) => {
      const active = document.activeElement as HTMLElement | null
      if (active) {
        const tag = active.tagName
        if (tag === 'INPUT' || tag === 'TEXTAREA' || active.isContentEditable) return
      }
      if (!e.clipboardData || document.getSelection()?.isCollapsed === false) return
      const text = readingSentenceText()
      if (!text) return
      e.clipboardData.setData('text/plain', text)
      e.preventDefault()
      flashCue('copied')
    }

    // --- Paste ---
    const handlePaste = (e: ClipboardEvent) => {
      if (controlsOpen$.value) return
      const active = document.activeElement as HTMLElement | null
      if (active) {
        const tag = active.tagName
        if (tag === 'INPUT' || tag === 'TEXTAREA' || active.isContentEditable) return
      }
      const text = e.clipboardData?.getData('text/plain')
      if (!text?.trim()) return
      e.preventDefault()
      const url = normalizeUrlForJina(text)
      pasteToast$.value = url
        ? { kind: 'url', value: url, preview: new URL(url).hostname }
        : { kind: 'text', value: text, preview: text.trim().slice(0, 40) }
    }

    // --- Drag & Drop ---
    const handleDragOver = (e: DragEvent) => {
      e.preventDefault()
      canvas.style.boxShadow = 'inset 0 0 0 2px var(--color-accent, #666)'
    }
    const handleDragLeave = () => {
      canvas.style.boxShadow = ''
    }
    const handleDrop = (e: DragEvent) => {
      e.preventDefault()
      canvas.style.boxShadow = ''
      const url = e.dataTransfer?.getData('text/uri-list').split(/\r?\n/).find(line => /^https?:\/\//i.test(line.trim()))
      if (url) {
        fetchUrlToEntry(url).catch(console.error)
        return
      }
      const file = e.dataTransfer?.files?.[0]
      if (file && (file.name.endsWith('.md') || file.name.endsWith('.txt'))) {
        readFileToEntry(file).catch(console.error)
      }
    }

    // --- Register ---
    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('click', handleClickOutsideMenu, true)
    window.addEventListener('wheel', handleWheel, { passive: false })
    window.addEventListener('gesturestart', handleGestureStart)
    window.addEventListener('gesturechange', handleGestureChange)
    document.addEventListener('copy', handleCopy)
    document.addEventListener('paste', handlePaste)
    document.addEventListener('dragover', handleDragOver)
    document.addEventListener('dragleave', handleDragLeave)
    document.addEventListener('drop', handleDrop)
    canvas.addEventListener('touchstart', handleTouchStart, { passive: true })
    canvas.addEventListener('touchmove', handleTouchMove, { passive: false })
    canvas.addEventListener('touchend', handleTouchEnd, { passive: true })
    canvas.addEventListener('touchcancel', handleTouchCancel, { passive: true })

    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('click', handleClickOutsideMenu, true)
      window.removeEventListener('wheel', handleWheel)
      window.removeEventListener('gesturestart', handleGestureStart)
    window.removeEventListener('gesturechange', handleGestureChange)
    document.removeEventListener('copy', handleCopy)
    document.removeEventListener('paste', handlePaste)
      document.removeEventListener('dragover', handleDragOver)
      document.removeEventListener('dragleave', handleDragLeave)
      document.removeEventListener('drop', handleDrop)
      canvas.removeEventListener('touchstart', handleTouchStart)
      canvas.removeEventListener('touchmove', handleTouchMove)
      canvas.removeEventListener('touchend', handleTouchEnd)
      canvas.removeEventListener('touchcancel', handleTouchCancel)
    }
  }, [deps.canvas])
}
