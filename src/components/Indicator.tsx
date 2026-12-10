interface ReadIndicatorProps {
  text: string
}

export function ReadIndicator({ text }: ReadIndicatorProps) {
  if (!text) return null

  return (
    <div
      class="
        fixed top-4 left-4 z-10
        py-1.5 px-3
        bg-hud-bg border border-hud-border rounded-lg
        text-[11px] font-medium text-accent
        backdrop-blur-xl shadow-hud
        max-sm:top-2.5 max-sm:left-2.5 max-sm:text-[10px] max-sm:py-1 max-sm:px-2
      "
    >
      {text}
    </div>
  )
}

interface CenterIndicatorProps {
  atEnd: boolean
  current: number
  total: number
}

export function CenterIndicator({ atEnd, current, total }: CenterIndicatorProps) {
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
            py-1 px-3
            bg-hud-bg border border-hud-border rounded-full
            text-[11px] text-accent tabular-nums
            backdrop-blur-xl shadow-hud
            ${atEnd ? 'bg-btn-hover' : ''}
          `}
        >
          {displayText}
        </div>
      </div>
    </div>
  )
}
