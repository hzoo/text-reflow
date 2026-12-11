import { currentHeading$, headings$, maxWidth$, READER_FONT, zoomedOut$ } from '../state/signals'

export function SectionSpine({ onPick }: { onPick: (sentence: number) => void }) {
  const headings = headings$.value
  const current = currentHeading$.value
  if (headings.length < 2 || zoomedOut$.value) return null

  return (
    <nav
      class="group fixed left-0 top-0 bottom-0 z-10 max-w-[300px] hidden xl:flex flex-col justify-center overflow-hidden"
      style={{ fontFamily: READER_FONT, width: `max(0px, calc((100vw - ${maxWidth$.value + 80}px) / 2))` }}
    >
      <div class="ml-6 mr-4 text-[13px] leading-snug text-accent opacity-40 transition-opacity duration-200 group-hover:opacity-0 truncate">
        {current?.text ?? headings[0].text}
      </div>
      <ol
        data-native-scroll="true"
        class="absolute left-6 right-4 top-1/2 -translate-y-1/2 max-h-[80vh] overflow-y-auto opacity-0 pointer-events-none transition-opacity duration-200 group-hover:opacity-100 group-hover:pointer-events-auto"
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
