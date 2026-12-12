import type { ComponentChildren } from 'preact'
import { useRef, useState } from 'preact/hooks'
import {
  controlsOpen$,
  focusStyle$,
  viewMode$,
  setViewMode,
  fontSize$,
  maxWidth$,
  chosenWidth$,
  fullPush$,
  fontSizing$,
  setManualFontSize,
  toggleAutoFont,
  READER_FONT,
  READER_WIDTH,
} from '../state/signals'
import type { FocusStyleId } from '../syntaxExploder/experiments'
import { Scrubber } from './Scrubber'

const LONG_PRESS_MS = 450

function Tip({ name, kbd, grow, children }: { name: string; kbd?: string; grow?: boolean; children: ComponentChildren }) {
  const [held, setHeld] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>()
  const swallow = useRef(false)
  const release = () => {
    clearTimeout(timer.current)
    if (held) timer.current = setTimeout(() => setHeld(false), 900)
  }
  return (
    <div
      class={`group/tip relative flex ${grow ? 'flex-1 min-w-0' : ''}`}
      onPointerDown={(e) => {
        if (e.pointerType !== 'touch') return
        swallow.current = false
        clearTimeout(timer.current)
        timer.current = setTimeout(() => { swallow.current = true; setHeld(true) }, LONG_PRESS_MS)
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onClickCapture={(e) => {
        if (!swallow.current) return
        swallow.current = false
        e.stopPropagation()
        e.preventDefault()
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {children}
      <span
        aria-hidden="true"
        class={`
          pointer-events-none absolute z-10 top-full left-1/2 -translate-x-1/2 mt-1.5
          whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium text-accent
          bg-hud-bg border border-hud-border shadow-hud transition-opacity duration-150
          ${held ? 'opacity-100' : 'opacity-0 group-hover/tip:opacity-100 group-hover/tip:delay-300'}
        `}
      >
        {name}
        {kbd && <span class="ml-1.5 font-mono text-[10px] text-hint">{kbd}</span>}
      </span>
    </div>
  )
}

function Toggle({ name, kbd, pressed, onPress, children }: {
  name: string
  kbd?: string
  pressed: boolean
  onPress: () => void
  children: ComponentChildren
}) {
  return (
    <Tip name={name} kbd={kbd}>
      <button
        type="button"
        aria-label={name}
        aria-pressed={pressed}
        onClick={onPress}
        class={`
          mini w-8 h-8 max-sm:w-10 max-sm:h-10 rounded-[10px] flex items-center justify-center
          border-none cursor-pointer select-none transition-colors duration-150
          ${pressed ? 'is-pressed bg-accent text-bg shadow-sm' : 'bg-transparent text-muted hover:text-accent hover:bg-btn-hover'}
        `}
      >
        {children}
      </button>
    </Tip>
  )
}

function Tray({ children }: { children: ComponentChildren }) {
  return <div class="flex gap-0.5 p-0.5 rounded-xl bg-btn-bg">{children}</div>
}

function Glyph({ children }: { children: ComponentChildren }) {
  return <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">{children}</svg>
}

function Bar({ y, w = 14, x = 3, h = 2, o = 1, cls }: { y: number; w?: number; x?: number; h?: number; o?: number; cls?: string }) {
  return <rect class={cls} x={x} y={y} width={w} height={h} rx={h / 2} fill="currentColor" opacity={o} />
}

const ShowIcon = () => (
  <Glyph>
    <g class="mini-show-above"><Bar y={1} h={1.8} /><Bar y={3.6} w={9} h={1.8} /></g>
    <g><Bar y={8.1} h={1.8} /><Bar y={10.7} w={11} h={1.8} /></g>
    <g class="mini-show-below"><Bar y={15.2} h={1.8} /><Bar y={17.8} w={7} h={1.8} /></g>
  </Glyph>
)

const SpaceIcon = () => (
  <Glyph>
    <g class="mini-part-above"><Bar y={1.5} o={0.45} /><Bar y={4.5} w={10} o={0.45} /></g>
    <Bar y={9} />
    <g class="mini-part-below"><Bar y={13.5} o={0.45} /><Bar y={16.5} w={8} o={0.45} /></g>
  </Glyph>
)

const FitIcon = () => (
  <Glyph>
    <rect x="1.5" y="1.5" width="17" height="17" rx="3.5" fill="none" stroke="currentColor" stroke-width="1.2" opacity="0.5" />
    <g class="mini-fit-text"><Bar x={4.5} y={5} w={11} h={2.4} /><Bar x={4.5} y={8.8} w={11} h={2.4} /><Bar x={4.5} y={12.6} w={7} h={2.4} /></g>
  </Glyph>
)

function FocusIcon({ style }: { style: FocusStyleId }) {
  const rest = style === 'gray' ? 0.3 : style === 'redact' ? 0.16 : 0.8
  const h = style === 'redact' ? 2.6 : 2
  return (
    <Glyph>
      <Bar y={3.5} h={h} o={rest} />
      <Bar y={7} h={h} w={11} o={rest} />
      <rect class={style === 'highlight' ? 'mini-mark' : undefined} x="3" y="10.5" width="14" height="2" rx="1" fill="currentColor" />
      <Bar y={14} h={h} w={9} o={rest} />
    </Glyph>
  )
}

const SizeIcon = () => (
  <Glyph>
    <text x="1" y="15.5" font-size="9" fill="currentColor" style={{ fontFamily: READER_FONT }}>A</text>
    <text x="7" y="15.5" font-size="14" fill="currentColor" style={{ fontFamily: READER_FONT }}>A</text>
  </Glyph>
)

const WidthIcon = () => (
  <Glyph>
    <rect x="2" y="5" width="1.6" height="10" rx="0.8" fill="currentColor" opacity="0.5" />
    <rect x="16.4" y="5" width="1.6" height="10" rx="0.8" fill="currentColor" opacity="0.5" />
    <rect x="5.5" y="9" width="9" height="2" rx="1" fill="currentColor" />
  </Glyph>
)

const FOCUS_OPTIONS: { id: FocusStyleId; name: string }[] = [
  { id: 'gray', name: 'Dim' },
  { id: 'highlight', name: 'Highlight' },
  { id: 'redact', name: 'Hide' },
  { id: 'none', name: 'Off' },
]

export function StyleBand() {
  const auto = fontSizing$.value.kind === 'auto'
  return (
    <div class="flex flex-col gap-3 px-6 pt-5 pb-3">
      <div class="flex items-center gap-3">
        <Tip name="Size" kbd="− +" grow>
          <div class="flex flex-1 min-w-0 items-center gap-1.5 text-muted">
            <SizeIcon />
            <div class="flex-1 min-w-0">
              <Scrubber label="Size" min={10} max={128} step={1} value={fontSize$.value} defaultValue={24} onChange={setManualFontSize} />
            </div>
          </div>
        </Tip>
        <Tip name="Width" grow>
          <div class="flex flex-1 min-w-0 items-center gap-1.5 text-muted">
            <WidthIcon />
            <div class="flex-1 min-w-0">
              <Scrubber label="Width" min={200} max={Math.max(800, Math.ceil(window.innerWidth / 50) * 50)} step={20} value={maxWidth$.value} defaultValue={READER_WIDTH} onChange={(v) => { chosenWidth$.value = v }} />
            </div>
          </div>
        </Tip>
        <button
          type="button"
          aria-label="Close"
          onClick={() => { controlsOpen$.value = false }}
          class="-mr-1.5 shrink-0 w-8 h-8 flex items-center justify-center rounded-full text-muted hover:text-accent hover:bg-btn-hover transition-colors text-lg"
        >
          ×
        </button>
      </div>
      <div class="flex items-center justify-between">
        <Tray>
          <Toggle name="One paragraph" kbd="V" pressed={viewMode$.value === 'paragraph'} onPress={() => setViewMode(viewMode$.value === 'paragraph' ? 'full' : 'paragraph')}>
            <ShowIcon />
          </Toggle>
          <Toggle name="Space around" pressed={fullPush$.value} onPress={() => { fullPush$.value = !fullPush$.value }}>
            <SpaceIcon />
          </Toggle>
          <Toggle name="Fit screen" pressed={auto} onPress={toggleAutoFont}>
            <FitIcon />
          </Toggle>
        </Tray>
        <Tray>
          {FOCUS_OPTIONS.map(({ id, name }) => (
            <Toggle key={id} name={name} kbd="F" pressed={focusStyle$.value === id} onPress={() => { focusStyle$.value = id }}>
              <FocusIcon style={id} />
            </Toggle>
          ))}
        </Tray>
      </div>
    </div>
  )
}
