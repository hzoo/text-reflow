import { describe, expect, test } from 'bun:test'
import { parseMarkdownText, parseText } from './document'
import { DISTINCTIVE_MIN_WORDS, suggestWords } from './suggest'

const FILLER = 'river stone field cloud morning window garden letter bridge market valley forest harbour candle mirror'.split(' ')

function longText(extra: (block: number) => string, blocks = 60): string {
  const out: string[] = []
  for (let b = 0; b < blocks; b++) {
    const sentences: string[] = []
    for (let s = 0; s < 12; s++) {
      const words: string[] = []
      for (let w = 0; w < 8; w++) words.push(FILLER[(b * 7 + s * 3 + w * 5) % FILLER.length])
      sentences.push(words.join(' ').replace(/^./, c => c.toUpperCase()) + '.')
    }
    out.push(sentences.join(' ') + ' ' + extra(b))
  }
  return out.join('\n\n')
}

function hitsFor(query: string, model: ReturnType<typeof parseText>): number {
  const text = model.words.map(w => w.displayText.toLowerCase())
  const term = query.toLowerCase()
  return text.filter(t => t.includes(term)).length
}

function all(s: ReturnType<typeof suggestWords>): string[] {
  return [...s.names, ...s.distinctive, ...s.common]
}

describe('suggestWords', () => {
  test('a name used mid-sentence is offered as a name and not as a common word', () => {
    const model = parseText(longText(b => `They walked with Harriet to the gate. Then the lanterns and Harriet stayed by the gate.`))
    const s = suggestWords(model)
    expect(s.names).toContain('harriet')
    expect(s.common).not.toContain('harriet')
    expect(s.distinctive).not.toContain('harriet')
  })

  test('a heading word does not count as a mid-sentence capital', () => {
    const body = longText(() => '', 10)
    const model = parseMarkdownText([1, 2, 3, 4].map(n => `## Letters From Orchard\n\n${body}`).join('\n\n'))
    expect(model.words.some(w => w.text === 'Orchard' && w.baseScale > 1)).toBe(true)
    expect(all(suggestWords(model))).not.toContain('orchard')
  })

  test('a word bunched into one stretch beats an evenly spread word of the same frequency', () => {
    const model = parseText(longText(b => [
      b % 6 === 0 ? 'The lantern shone.' : '',
      b >= 20 && b < 30 ? 'The compass turned.' : '',
    ].join(' ')))
    const counts = (w: string) => model.words.filter(x => x.displayText.toLowerCase().includes(w)).length
    expect(counts('compass')).toBe(counts('lantern'))
    const { distinctive } = suggestWords(model)
    expect(distinctive).toContain('compass')
    const lantern = distinctive.indexOf('lantern')
    expect(lantern === -1 || lantern > distinctive.indexOf('compass')).toBe(true)
  })

  test('stopwords, numbers and short words never appear', () => {
    const model = parseText(longText(b => `In 1859 there were 42 of them and the ox was there, which they would say was 3rd.`))
    const words = all(suggestWords(model))
    expect(words.length).toBeGreaterThan(0)
    for (const w of words) {
      expect(w).toMatch(/^\p{L}{3,}$/u)
      expect(['there', 'which', 'would', 'they', 'were', 'them', 'say']).not.toContain(w)
    }
  })

  test('every suggestion finds at least one match under the search rule', () => {
    const model = parseMarkdownText(longText(b => `“Darcy’s horses,” said Mr. Bennet—quietly—to *Lydia*. [Illustration: a ship] The whale-boats rowed.`))
    const words = all(suggestWords(model))
    expect(words.length).toBeGreaterThan(5)
    for (const w of words) expect(hitsFor(w, model)).toBeGreaterThan(0)
  })

  test('a short text offers no distinctive words', () => {
    const model = parseText(longText(() => 'Ada met Ada and Ada.', 8))
    expect(model.words.length).toBeLessThan(DISTINCTIVE_MIN_WORDS)
    const s = suggestWords(model)
    expect(s.distinctive).toEqual([])
    expect(s.common.length).toBeGreaterThan(0)
  })

  test('an empty document offers nothing', () => {
    expect(suggestWords(parseText(''))).toEqual({ names: [], distinctive: [], common: [] })
  })
})
