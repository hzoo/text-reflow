import { expect, test } from 'bun:test'
import { parseMarkdownText } from '../syntaxExploder/document'
import { getBootUrl } from './library'
import { findAnchor, sentenceLink, splitSentenceAnchor } from './sentenceLink'

const original = 'The hills were quiet. A heron stood in the reeds. The water was cold. Nobody came that day. The heron left at dusk.'
const edited = 'A new opening line appears here. The hills were very quiet. A heron stood in the reeds. The water was cold. Nobody came that day. The heron left at dusk.'

function open(link: string) {
  const url = new URL(link)
  const { hash, anchor } = splitSentenceAnchor(url.hash)
  return { source: getBootUrl({ pathname: url.pathname, search: url.search, hash }), anchor: anchor! }
}

test('a link to a sentence opens the same source at that sentence', () => {
  const model = parseMarkdownText(original)
  const link = sentenceLink('https://reflow.example', 'https://example.org/essay?id=3', model, 3)
  expect(link).toMatch(/^https:\/\/reflow\.example\/https:\/\/example\.org\/essay\?id=3#s=3\.[0-9a-z]+$/)
  const { source, anchor } = open(link)
  expect(source).toBe('https://example.org/essay?id=3')
  expect(findAnchor(model, anchor)).toBe(3)
})

test('a link still finds its sentence after the text gains a sentence before it or changes elsewhere', () => {
  const link = sentenceLink('https://reflow.example', 'https://example.org/essay', parseMarkdownText(original), 1)
  const { anchor } = open(link)
  const model = parseMarkdownText(edited)
  expect(model.wordsBySentence[2].map(w => w.displayText).join('')).toContain('heron stood')
  expect(findAnchor(model, anchor)).toBe(2)
})

test('a link whose sentence was itself rewritten falls back to its place in the text', () => {
  const { anchor } = open(sentenceLink('https://reflow.example', 'https://example.org/essay', parseMarkdownText(original), 0))
  expect(findAnchor(parseMarkdownText(edited), anchor)).toBe(0)
  expect(findAnchor(parseMarkdownText('Only one.'), { index: 40, print: 'zzz' })).toBe(0)
})

test('a source that carries its own fragment keeps it, and the anchor is told apart from it', () => {
  const model = parseMarkdownText(original)
  const link = sentenceLink('https://reflow.example', 'https://example.org/essay#part-2', model, 4)
  const { source, anchor } = open(link)
  expect(source).toBe('https://example.org/essay#part-2')
  expect(findAnchor(model, anchor)).toBe(4)
  expect(splitSentenceAnchor('#part-2')).toEqual({ hash: '#part-2', anchor: null })
})
