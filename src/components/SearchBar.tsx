import { useEffect, useRef } from 'preact/hooks'
import { cycleSort, gatherRadius$, globalSentence$, sortMode$, searchFocus$, searchHits$, searchOpen$, searchQuery$, searchResult$, suggestions$, thread$, toggleThread } from '../state/signals'
import { DEFAULT_RADIUS, RADIUS_ALL } from '../syntaxExploder/gather'
import { useScrubber } from '../hooks/useScrubber'

const PER_KIND = 3

export function SearchBar({ onStep, onPick }: { onStep: (direction: -1 | 1) => void; onPick: (word: string) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const open = searchOpen$.value
  const focusRequest = searchFocus$.value
  const radius = gatherRadius$.value
  const scrub = useScrubber({
    min: 0,
    max: RADIUS_ALL,
    step: 1,
    getValue: () => gatherRadius$.peek(),
    setValue: (value: number) => { gatherRadius$.value = value },
    defaultVal: DEFAULT_RADIUS,
  })

  useEffect(() => {
    if (focusRequest === 0) return
    input.current?.focus()
    input.current?.select()
  }, [focusRequest])

  if (!open) return null

  const hits = searchHits$.value
  const query = searchQuery$.value
  const suggested = suggestions$.value
  const groups = suggested
    ? [suggested.names, suggested.distinctive, suggested.common].map(list => list.slice(0, PER_KIND)).filter(list => list.length > 0)
    : []
  const offered = groups.flat()
  const picked = offered.indexOf(query)
  const offering = offered.length > 0 && (query === '' || picked >= 0)
  const gathered = thread$.value.of !== 'none'
  const sorted = sortMode$.value === 'book' ? null : sortMode$.value
  const here = globalSentence$.value ?? -1
  const position = hits.indexOf(here)
  const count = query.trim() === ''
    ? ''
    : hits.length === 0 ? 'none' : `${position >= 0 ? `${position + 1} / ` : ''}${hits.length}${searchResult$.value.mode === 'near' ? ' near' : ''}`

  return (
    <div class="fixed bottom-4 left-1/2 -translate-x-1/2 z-30 flex items-center gap-3 py-2 pl-4 pr-3 w-[min(420px,calc(100vw-32px))] bg-hud-bg border border-hud-border rounded-full backdrop-blur-xl shadow-hud">
      <div
        class={`absolute bottom-full left-1/2 -translate-x-1/2 mb-2 flex items-center gap-2 py-1 px-3 whitespace-nowrap text-[11px] bg-hud-bg border border-hud-border rounded-full backdrop-blur-xl transition-opacity duration-150 max-sm:hidden ${offering ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
      >
        {groups.map((group, g) => [
          g > 0 && <span key={`dot${g}`} class="text-hint opacity-50">·</span>,
          ...group.map(word => (
            <button
              key={word}
              type="button"
              tabIndex={-1}
              class={`cursor-pointer ${word === query ? 'text-accent' : 'text-hint hover:text-accent'}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                input.current?.focus()
                onPick(word)
              }}
            >
              {word}
            </button>
          )),
        ])}
      </div>
      <input
        ref={input}
        type="text"
        value={query}
        placeholder="Find"
        spellcheck={false}
        class="flex-1 min-w-0 bg-transparent outline-none text-[13px] text-accent placeholder:text-hint"
        onInput={(e) => { searchQuery$.value = e.currentTarget.value }}
        onKeyDown={(e) => {
          if (e.key === 'Tab' && offering && !e.altKey && !e.metaKey && !e.ctrlKey) {
            e.preventDefault()
            const n = offered.length
            const next = picked < 0 ? (e.shiftKey ? n - 1 : 0) : (picked + (e.shiftKey ? n - 1 : 1)) % n
            searchQuery$.value = offered[next]
          } else if (e.key === 'Enter') {
            e.preventDefault()
            onStep(e.shiftKey ? -1 : 1)
          } else if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            e.currentTarget.blur()
          } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
            e.preventDefault()
            e.currentTarget.select()
          }
        }}
      />
      <span class="text-[11px] text-hint tabular-nums whitespace-nowrap">{count}</span>
      {hits.length > 0 && (sorted ? (
        <span
          title={`Sorted by the word ${sorted === 'next' ? 'after' : 'before'} · S`}
          onClick={cycleSort}
          class="w-7 text-center text-[11px] whitespace-nowrap select-none cursor-pointer text-accent"
        >
          {sorted === 'next' ? '→' : '←'}
        </span>
      ) : (
        <span
          title="Sentences kept around each match · drag or [ ]"
          onPointerDown={gathered ? scrub.onPointerDown : undefined}
          class={`w-7 text-center text-[11px] tabular-nums whitespace-nowrap select-none touch-none ${gathered ? `cursor-ew-resize ${scrub.active ? 'text-accent' : 'text-hint hover:text-accent'}` : 'invisible'}`}
        >
          {radius >= RADIUS_ALL ? 'all' : `±${radius}`}
        </span>
      ))}
      {hits.length > 0 && (
        <button
          type="button"
          class={`text-[11px] whitespace-nowrap cursor-pointer ${gathered ? 'text-accent' : 'text-hint hover:text-accent'}`}
          onClick={toggleThread}
        >
          {gathered ? 'unfold' : 'gather'}
        </button>
      )}
      <span class="text-[10px] text-hint whitespace-nowrap max-sm:hidden">↵ next · esc, then N or G</span>
    </div>
  )
}
