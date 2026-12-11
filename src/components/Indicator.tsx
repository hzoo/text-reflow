import { copied$ } from '../state/signals'

interface CenterIndicatorProps {
  atEnd: boolean
  current: number
  total: number
}

export function CenterIndicator({ atEnd, current, total }: CenterIndicatorProps) {
  const copied = copied$.value
  const displayText = atEnd ? `${current} / ${total} ✓` : `${current} / ${total}`

  return (
    <div
      class="
        fixed bottom-4 right-4 z-20 flex flex-col items-end
        pointer-events-none
        max-sm:bottom-auto max-sm:top-0 max-sm:right-auto max-sm:left-1/2 max-sm:-translate-x-1/2 max-sm:items-center
      "
    >
      <div
        class={`
          mb-1 text-[10px] text-hint
          transition-opacity duration-150
          ${atEnd ? 'opacity-100' : 'opacity-0'}
        `}
      >
        r to restart
      </div>
      <div class="flex items-center gap-2">
        <div class="text-[10px] text-hint max-sm:hidden">? keys</div>
        <div class="text-[10px] text-hint sm:hidden">↑↓</div>
        <div
          class={`
            relative py-1 px-3
            bg-hud-bg border border-hud-border rounded-full
            text-[11px] text-accent tabular-nums
            backdrop-blur-xl shadow-hud
            ${atEnd ? 'bg-btn-hover' : ''}
          `}
        >
          <span class={copied ? 'invisible' : ''}>{displayText}</span>
          {copied && <span class="absolute inset-0 flex items-center justify-center whitespace-nowrap">copied</span>}
        </div>
      </div>
    </div>
  )
}
