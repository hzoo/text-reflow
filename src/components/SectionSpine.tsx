import { columnGutter } from '../syntaxExploder/engine'
import { currentHeading$, headings$, maxWidth$, READER_FONT, zoomedOut$ } from '../state/signals'

export function SectionSpine({ onPick }: { onPick: (sentence: number) => void }) {
  const headings = headings$.value
  const current = currentHeading$.value
  if (headings.length < 2 || zoomedOut$.value) return null
  const margin = `((100vw - ${maxWidth$.value}px) / 2)`
  const gutter = columnGutter(maxWidth$.value)

  return (
    <nav
      class="group fixed top-0 bottom-0 z-10 hidden xl:flex items-center justify-center"
      style={{ fontFamily: READER_FONT, left: `max(0px, calc(${margin} - ${gutter}px))`, width: `clamp(0px, calc(${margin}), ${gutter}px)` }}
    >
      <div
        class="max-h-[60vh] text-[13px] leading-snug text-accent opacity-40 transition-opacity duration-200 group-hover:opacity-0 truncate"
        style={{ writingMode: 'vertical-rl' }}
      >
        {current?.text ?? headings[0].text}
      </div>
      <ol
        data-native-scroll="true"
        class="absolute right-1/2 top-1/2 -translate-y-1/2 w-max max-h-[80vh] overflow-y-auto py-2 pl-6 pr-4 bg-bg opacity-0 pointer-events-none transition-opacity duration-200 group-hover:opacity-100 group-hover:pointer-events-auto"
        style={{ maxWidth: `min(300px, calc(${margin} - ${gutter / 2}px))` }}
      >
        {headings.map((heading) => (
          <li key={heading.sentence}>
            <button
              type="button"
              class={`block w-full text-left py-1 text-[13px] leading-snug truncate cursor-pointer hover:text-accent ${heading === current ? 'text-accent' : 'text-hint'}`}
              style={{ paddingLeft: `${Math.min(heading.level, 3) * 12}px` }}
              onClick={() => onPick(heading.sentence)}
            >
              {heading.text}
            </button>
          </li>
        ))}
      </ol>
    </nav>
  )
}
