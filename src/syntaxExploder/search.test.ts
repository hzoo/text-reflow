import { expect, test } from 'bun:test'
import { parseDocument, parseMarkdownText, splitParagraphs } from './document'
import { parseQuery, search, searchTerm, searchText } from './search'

function find(source: string, query: string) {
  const model = parseMarkdownText(source)
  const result = search(model, () => searchText(model), query)
  return { ...result, marked: Array.from(result.tokens, i => model.words[i].displayText.trim()) }
}

test('words written together match as a phrase whenever the phrase occurs', () => {
  const found = find('The red fox ran. A fox was red. Red fox again.', 'red fox')
  expect(found.mode).toBe('phrase')
  expect(found.sentences).toEqual([0, 2])
  expect(found.thread).toEqual([0, 2])
  expect(found.marked).toEqual(['red', 'fox', 'Red', 'fox'])
})

test('words that never occur as a phrase match where they all fall within a sentence of each other', () => {
  const source = 'A fox slept. The hen was red. Nothing here. A red fox ran. Quiet. Nothing else. A fox. Then more. Red sky.'
  const found = find(source, 'fox red')
  expect(found.mode).toBe('near')
  expect(found.sentences).toEqual([0, 3])
  expect(found.thread).toEqual([0, 1, 3])
  expect(found.marked).toEqual(['fox', 'red.', 'red', 'fox'])
})

test('a match three sentences apart is not near, and a passage is counted once', () => {
  expect(find('A fox here. One. Two. A hen. Red there.', 'fox red').sentences).toEqual([])
  const passage = find('A fox. Red fox. Red fox. Nothing. Nothing. Red fox.', 'fox + red')
  expect(passage.sentences).toEqual([0, 2, 5])
  expect(passage.thread).toEqual([0, 1, 2, 5])
})

test('quotes force a phrase and a plus forces nearness, so the rule never surprises', () => {
  const source = 'The red fox ran. A fox was red.'
  expect(find(source, '"fox red"').sentences).toEqual([])
  expect(find(source, '"red fox"').mode).toBe('phrase')
  const forced = find(source, 'red + fox')
  expect(forced.mode).toBe('near')
  expect(forced.sentences).toEqual([0, 1])
  expect(forced.thread).toEqual([0, 1])
  expect(parseQuery('a+b')).toEqual({ terms: ['a', 'b'], mode: 'near' })
  expect(parseQuery('“a b”')).toEqual({ terms: ['a', 'b'], mode: 'phrase' })
  expect(parseQuery(' + ').terms).toEqual([])
})

test('a word is searched as its letters, without the punctuation around it', () => {
  expect(searchTerm('“Darcy,')).toBe('darcy')
  expect(searchTerm('don’t.')).toBe('don’t')
  expect(searchTerm('1859;')).toBe('1859')
  expect(searchTerm('—')).toBe('')
})

test('on the lab texts, two words that seldom meet as a phrase find their near places', async () => {
  const load = async (name: string) => {
    const model = parseDocument(splitParagraphs(await Bun.file(`${import.meta.dir}/../../public/lab/texts/${name}`).text()), false)
    const text = searchText(model)
    return (query: string) => search(model, () => text, query)
  }
  const austen = await load('austen-pride.txt')
  const pride = austen('pride darcy')
  expect([pride.mode, pride.sentences.length]).toEqual(['near', 11])
  const darwin = await load('darwin-origin.txt')
  expect(darwin('selection variation').mode).toBe('phrase')
  const near = darwin('selection + variation')
  expect([near.mode, near.sentences.length, near.thread.length]).toEqual(['near', 65, 99])
})
