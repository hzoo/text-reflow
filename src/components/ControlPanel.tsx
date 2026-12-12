import { useRef } from 'preact/hooks'
import {
  controlsOpen$,
  activeTab$,
  type TabId,
  flushPrefs,
  debug$,
  READER_FONT,
  isMobile,
  liteMode$,
  liteVariant$,
  liteFitUnit$,
  litePosterAlign$,
} from '../state/signals'
import { library$, activeId$, setActive, deleteEntry, fetchUrlToEntry } from '../state/library'
import { StyleBand } from './StyleBand'
import { Button } from './Button'

export function ControlPanel() {
  const isOpen = controlsOpen$.value
  const activeTab = activeTab$.value
  const urlRef = useRef<HTMLInputElement>(null)
  const mobile = isMobile()
  const lite = mobile && liteMode$.value

  const handleLoadUrl = async () => {
    const input = urlRef.current
    if (!input) return
    const url = input.value.trim()
    if (!url) return
    try {
      const entry = await fetchUrlToEntry(url)
      if (!entry || urlRef.current !== input || input.value.trim() !== url) return
      input.value = ''
      controlsOpen$.value = false
    } catch (err) {
      console.error(err)
    }
  }

  if (!isOpen) {
    return (
      <button
        aria-label="Menu"
        onClick={() => { controlsOpen$.value = true }}
        class={`
          fixed z-50 w-11 h-11 rounded-full 
          bg-hud-bg border border-hud-border/20 shadow-hud 
          flex items-center justify-center text-accent/60 hover:text-accent
          transition-all active:scale-95
          ${mobile ? 'bottom-6 right-6' : 'top-8 right-8'}
        `}
      >
        <svg viewBox="0 0 24 24" width="20" height="20" stroke="currentColor" stroke-width="1.5" fill="none" stroke-linecap="round">
          <line x1="4" y1="8" x2="20" y2="8" />
          <line x1="4" y1="16" x2="20" y2="16" />
        </svg>
      </button>
    )
  }

  const close = (
    <button
      type="button"
      aria-label="Close"
      onClick={() => { controlsOpen$.value = false }}
      class="w-8 h-8 mr-2 flex items-center justify-center text-muted hover:text-accent transition-colors text-lg"
    >
      ×
    </button>
  )

  return (
    <>
      <div 
        class="fixed inset-0 z-40 bg-black/5 sm:hidden" 
        onClick={() => { controlsOpen$.value = false }}
      />
      <div
        data-native-scroll="true"
        class={`
          fixed z-50 flex flex-col
          bg-hud-bg border border-hud-border shadow-hud
          ${mobile 
            ? 'bottom-0 left-0 right-0 rounded-t-[32px] max-h-[85vh]' 
            : 'top-8 right-8 w-[360px] rounded-[28px] max-h-[calc(100vh-64px)]'}
        `}
      >
        {lite ? (
          <div class="flex items-center justify-between p-3 border-b border-hud-border/5">
            <div class="flex gap-2 p-1 ml-1">
              <TabButton id="style" label="Style" />
              <TabButton id="library" label="Library" />
            </div>
            {close}
          </div>
        ) : (
          <>
            <StyleBand />
            <div class="flex items-center justify-between px-6 pb-2 border-b border-hud-border">
              <div class="flex gap-1">
                <TabButton id="library" label="Library" />
                {!mobile && <TabButton id="keys" label="Keys" />}
              </div>
              {mobile && (
                <button
                  type="button"
                  onClick={() => { liteMode$.value = true; flushPrefs(); location.reload() }}
                  class="h-8 px-3 rounded-full text-[12px] font-bold text-muted hover:text-accent hover:bg-btn-hover transition-colors"
                >
                  Phone view
                </button>
              )}
            </div>
          </>
        )}

        <div class={`flex-1 min-h-0 overflow-auto custom-scrollbar ${mobile ? 'p-5 pt-4' : 'px-6 pt-4 pb-6'}`}>
          {lite && activeTab === 'style' && <LiteStyleTab />}
          {activeTab === 'library' && <HistoryTab urlRef={urlRef} onLoadUrl={handleLoadUrl} />}
          {activeTab === 'keys' && <div class="h-[440px]"><KeysTab /></div>}
        </div>
      </div>
    </>
  )
}

function TabButton({ id, label }: { id: TabId; label: string }) {
  const active = activeTab$.value === id
  return (
    <button
      onClick={() => { activeTab$.value = id }}
      class={`
        px-4 py-1 rounded-full text-[14px] font-bold transition-colors duration-200
        ${active 
          ? 'bg-accent text-bg shadow-sm' 
          : 'text-muted hover:text-accent hover:bg-btn-bg/60'}
      `}
      style={{ fontFamily: READER_FONT }}
    >
      {label}
    </button>
  )
}

function LiteStyleTab() {
  const variant = liteVariant$.value
  const posterActive = variant === 'poster'

  return (
    <div class="flex flex-col gap-6">
      <section class="flex flex-col gap-2">
        <Label>Mode</Label>
        <SegmentRow>
          <Button active={variant === 'poster'} onClick={() => { liteVariant$.value = 'poster' }} class="flex-1 max-sm:min-h-11 max-sm:text-[13px]">
            Poster
          </Button>
          <Button active={variant === 'scroll'} onClick={() => { liteVariant$.value = 'scroll' }} class="flex-1 max-sm:min-h-11 max-sm:text-[13px]">
            Scroll
          </Button>
        </SegmentRow>
      </section>

      <section class={`flex flex-col gap-6 transition-opacity ${posterActive ? 'opacity-100' : 'opacity-45'}`}>
        <section class="flex flex-col gap-2">
          <Label>Fit Unit</Label>
          <SegmentRow>
            <Button
              active={liteFitUnit$.value === 'sentence'}
              disabled={!posterActive}
              onClick={() => { liteFitUnit$.value = 'sentence' }}
              class="flex-1 max-sm:min-h-11 max-sm:text-[13px]"
            >
              Sentence
            </Button>
            <Button
              active={liteFitUnit$.value === 'paragraph'}
              disabled={!posterActive}
              onClick={() => { liteFitUnit$.value = 'paragraph' }}
              class="flex-1 max-sm:min-h-11 max-sm:text-[13px]"
            >
              Paragraph
            </Button>
          </SegmentRow>
        </section>

        <section class="flex flex-col gap-2">
          <Label>Align</Label>
          <SegmentRow>
            <Button
              active={litePosterAlign$.value === 'center'}
              disabled={!posterActive}
              onClick={() => { litePosterAlign$.value = 'center' }}
              class="flex-1 max-sm:min-h-11 max-sm:text-[13px]"
            >
              Center
            </Button>
            <Button
              active={litePosterAlign$.value === 'left'}
              disabled={!posterActive}
              onClick={() => { litePosterAlign$.value = 'left' }}
              class="flex-1 max-sm:min-h-11 max-sm:text-[13px]"
            >
              Left
            </Button>
          </SegmentRow>
        </section>
      </section>

      <section class="flex flex-col gap-2.5">
        <Label>What This Does</Label>
        <p class="px-0.5 text-[12px] leading-relaxed text-accent/70 m-0 min-h-[3.5rem]">
          {posterActive
            ? `Poster makes the current ${liteFitUnit$.value} as large as possible inside the phone viewport.`
            : 'Scroll keeps the document continuous so you can compare against the poster mode.'}
        </p>
      </section>
    </div>
  )
}

function HistoryTab({ urlRef, onLoadUrl }: any) {
  const entries = library$.value
  const activeId = activeId$.value

  return (
    <div class="flex flex-col h-[440px]">
      <div class="flex-1 overflow-auto pr-1 custom-scrollbar flex flex-col gap-3">
        {entries.map(entry => (
          <div 
            key={entry.id}
            onClick={() => { setActive(entry.id); controlsOpen$.value = false }}
            class={`
              group flex flex-col p-4 rounded-2xl border transition-all cursor-pointer
              ${entry.id === activeId 
                ? 'bg-accent/5 border-accent/20 shadow-sm' 
                : 'bg-btn-bg/20 border-transparent hover:border-accent/10 hover:bg-btn-bg/40'}
            `}
          >
            <div class="flex items-start justify-between gap-3">
              <div 
                class="flex-1 text-[15px] leading-tight font-medium text-accent line-clamp-2"
                style={{ fontFamily: READER_FONT }}
              >
                {entry.title}
              </div>
              <button 
                onClick={(e) => { e.stopPropagation(); deleteEntry(entry.id) }}
                class="opacity-0 group-hover:opacity-100 p-1 -m-1 text-muted hover:text-red-400 transition-opacity"
              >
                ×
              </button>
            </div>
            {entry.source && (
              <div class="mt-1.5 text-[10px] font-mono text-muted/60 truncate tracking-wide">
                {new URL(entry.source).hostname.replace(/^www\./, '')}
              </div>
            )}
          </div>
        ))}
        {entries.length === 0 && (
          <div class="py-12 text-center text-muted text-xs">
            Nothing saved yet
          </div>
        )}
      </div>

      <div class="mt-4 pt-6 border-t border-hud-border/5 flex flex-col gap-3">
        <Label kbd="I">Add an article</Label>
        <div class="flex gap-2">
          <input
            ref={urlRef}
            type="url"
            placeholder="Paste URL..."
            onKeyDown={(e) => e.key === 'Enter' && onLoadUrl()}
            class="flex-1 h-10 px-4 bg-btn-bg/40 border border-hud-border/10 rounded-2xl text-accent text-sm focus:outline-none focus:border-accent/20 placeholder:text-muted/40 transition-all"
          />
          <Button onClick={onLoadUrl} class="h-10 px-5 rounded-2xl bg-accent/10 text-accent font-bold border-none hover:bg-accent hover:text-bg">Load</Button>
        </div>
        <div class="text-[11px] text-muted px-1 leading-relaxed">
          Or close this and paste a link or text anywhere, or drop a .md or .txt file. Links are fetched through{' '}
          <a
            class="underline decoration-muted/30 hover:decoration-accent/40 hover:text-accent transition-colors"
            href="https://jina.ai/reader/"
            target="_blank"
            rel="noreferrer noopener"
            onClick={(e) => e.stopPropagation()}
          >
            Jina Reader
          </a>
          .
        </div>
      </div>
    </div>
  )
}

const KEY_GROUPS: { title: string; rows: [string, string][] }[] = [
  {
    title: 'Read',
    rows: [
      ['↓  J  Space', 'Next sentence'],
      ['↑  K', 'Previous sentence'],
      ['→  L', 'Next paragraph'],
      ['←  H', 'Start of paragraph, then previous'],
      [']  [', 'Next or previous heading, when not gathered'],
      ['Click', 'Read from that sentence'],
      ['⌫  ⇧⌫', 'Back to where you jumped from, or forward again'],
      ['X', 'Mark this sentence'],
      ['C', 'Copy this sentence'],
      ['⇧C', 'Copy a link that opens here, for texts loaded from a link'],
      ['R  E', 'Start or end of the text'],
    ],
  },
  {
    title: 'Find',
    rows: [
      ['/  ⌘F', 'Find in the text'],
      ['Double-click', 'Find that word; again to stop'],
      ['Enter  N', 'Next match, or next mark'],
      ['⇧Enter  ⇧N', 'Previous match, or previous mark'],
      ['G', 'Gather the matches, or your marks; Esc to unfold'],
      ['[  ]', 'When gathered, fewer or more sentences around each match'],
      ['→  ←', 'When gathered, next or previous match'],
      ['S', 'When gathered, line the matches up sorted by the word after, then before, then back to book order'],
      ['[  ]  ←  →', 'When sorted, next or previous group of the same word'],
      ['Enter  Click', 'When sorted, read that match in book order'],
    ],
  },
  {
    title: 'See',
    rows: [
      ['Pinch  Z', 'Zoom out to the whole text'],
      ['Hover', 'When zoomed out, read that sentence at the top'],
      ['Click', 'When zoomed out, jump there'],
      ['←  →', 'When zoomed out, previous or next column'],
      ['↑  ↓', 'When zoomed out, previous or next paragraph'],
      ['+  −', 'Larger or smaller text'],
      ['F', 'How the sentence you are reading stands out'],
      ['V', 'Whole text or one paragraph'],
      ['Left edge', 'Hover for the outline'],
    ],
  },
  {
    title: 'Add text',
    rows: [
      ['⌘V', 'Paste a link or text anywhere'],
      ['Drop', 'A .md or .txt file'],
      ['I', 'Your library'],
    ],
  },
]

function KeysTab() {
  return (
    <div class="flex flex-col gap-5">
      {KEY_GROUPS.map(group => (
        <section key={group.title} class="flex flex-col gap-1.5">
          <Label>{group.title}</Label>
          <dl class="m-0 grid grid-cols-[6.5rem_1fr] gap-x-4 gap-y-1.5 items-baseline">
            {group.rows.map(([keys, action]) => (
              <>
                <dt class="text-[11px] font-mono text-accent">{keys}</dt>
                <dd class="m-0 text-[13px] text-accent/80 leading-snug">{action}</dd>
              </>
            ))}
          </dl>
        </section>
      ))}
      <button
        type="button"
        onClick={() => { debug$.value = !debug$.value }}
        class="self-start text-[11px] text-muted hover:text-accent underline decoration-muted/40 cursor-pointer"
      >
        {debug$.value ? 'Hide' : 'Show'} layout diagnostics
      </button>
    </div>
  )
}

function Label({ children, kbd }: { children: any; kbd?: string }) {
  return (
    <div class="flex items-center gap-2 px-0.5">
      <span class="text-[13px] font-bold text-accent italic opacity-80" style={{ fontFamily: READER_FONT }}>{children}</span>
      {kbd && (
        <span class="text-[10px] font-mono text-accent/70 bg-btn-bg px-1.5 py-0.5 rounded">
          {kbd}
        </span>
      )}
    </div>
  )
}

function SegmentRow({ children }: { children: any }) {
  return (
    <div class="flex gap-2">
      {children}
    </div>
  )
}
