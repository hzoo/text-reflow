import { useEffect, useRef } from 'preact/hooks'
import { globalSentence$, searchFocus$, searchHits$, searchOpen$, searchQuery$, thread$, toggleThread } from '../state/signals'

export function SearchBar({ onStep }: { onStep: (direction: -1 | 1) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const open = searchOpen$.value
  const focusRequest = searchFocus$.value

  useEffect(() => {
    if (open) {
      input.current?.focus()
      input.current?.select()
    }
  }, [open, focusRequest])

  if (!open) return null

  const hits = searchHits$.value
  const gathered = thread$.value.of !== 'none'
  const here = globalSentence$.value ?? -1
  const position = hits.indexOf(here)
  const count = searchQuery$.value.trim() === ''
    ? ''
    : hits.length === 0 ? 'none' : position >= 0 ? `${position + 1} / ${hits.length}` : `${hits.length}`

  return (
    <div class="fixed bottom-4 left-1/2 -translate-x-1/2 z-30 flex items-center gap-3 py-2 pl-4 pr-3 w-[min(420px,calc(100vw-32px))] bg-hud-bg border border-hud-border rounded-full backdrop-blur-xl shadow-hud">
      <input
        ref={input}
        type="text"
        value={searchQuery$.value}
        placeholder="Find"
        spellcheck={false}
        class="flex-1 min-w-0 bg-transparent outline-none text-[13px] text-accent placeholder:text-hint"
        onInput={(e) => { searchQuery$.value = e.currentTarget.value }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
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
