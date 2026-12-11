import { articleMetadata$, document$, globalSentence$, READER_FONT, zoomedOut$ } from '../state/signals'

export function ArticleHeader() {
  const meta = articleMetadata$.value
  const opensWithHeading = (document$.value.words[0]?.baseScale ?? 1) > 1
  if (opensWithHeading) return null
  const visible = globalSentence$.value === 0 && !zoomedOut$.value

  return (
    <div
      class={`fixed top-[12%] left-0 right-0 z-10 flex flex-col items-center px-8 pointer-events-none transition-opacity duration-200 ${visible ? 'opacity-100' : 'opacity-0'}`}
      style={{ fontFamily: READER_FONT }}
    >
      <div class="max-w-2xl text-center">
        <h1 class="text-3xl md:text-4xl font-bold text-accent mb-3 leading-tight tracking-tight">
          {meta.title}
        </h1>
        {meta.hostname && (
          <div class="text-[10px] font-mono uppercase tracking-[0.3em] text-link opacity-70">
            {meta.hostname}
          </div>
        )}
      </div>
    </div>
  )
}
