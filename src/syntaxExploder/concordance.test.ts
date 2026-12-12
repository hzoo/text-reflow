import { expect, test } from 'bun:test'
import { parseDocument, splitParagraphs, type DocumentModel } from './document'
import { search, searchText, searchTerm } from './search'
import { blockStep, concordance, rowNear } from './concordance'

const darwin = parseDocument(splitParagraphs(await Bun.file(new URL('../../public/lab/texts/darwin-origin.txt', import.meta.url)).text()), false)
const find = (model: DocumentModel, query: string) => search(model, () => searchText(model), query)
const key = (model: DocumentModel, token: number) => searchTerm(model.words[token]?.displayText ?? '')

test('sorting Darwin\'s "selection" by the word before shows "natural selection" as one block of 287 of the 416 rows', () => {
  const found = find(darwin, 'selection')
  const rows = concordance(darwin, found.anchors, found.span, 'prev')
  expect(rows.tokens.length).toBe(416)
  const sizes = rows.labels.map((_, b) => rows.blockStart[b + 1] - rows.blockStart[b])
  const biggest = sizes.indexOf(Math.max(...sizes))
  expect(sizes[biggest]).toBe(287)
  expect(rows.labels[biggest]).toBe('287')
  expect(key(darwin, rows.tokens[rows.blockStart[biggest]] - 1)).toBe('natural')
  for (let i = 1; i < rows.tokens.length; i++) {
    const a = key(darwin, rows.tokens[i - 1] - 1)
    const b = key(darwin, rows.tokens[i] - 1)
    if (darwin.words[rows.tokens[i] - 1]?.sentenceIndex === rows.sentences[i] && darwin.words[rows.tokens[i - 1] - 1]?.sentenceIndex === rows.sentences[i - 1]) expect(a <= b).toBe(true)
  }
  sizes.forEach((size, b) => expect(rows.labels[b]).toBe(size > 1 ? String(size) : ''))
})

test('sorting by the word after groups rows by what follows, fades what a row repeats from the one above, and keeps book order inside a tie', () => {
  const found = find(darwin, 'selection')
  const rows = concordance(darwin, found.anchors, found.span, 'next')
  const will = rows.tokens.findIndex(token => key(darwin, token + 1) === 'will')
  const b = rows.block[will]
  const size = rows.blockStart[b + 1] - rows.blockStart[b]
  expect(size).toBe(33)
  for (let i = rows.blockStart[b] + 1; i < rows.blockStart[b + 1]; i++) expect(rows.shared[i]).toBeGreaterThanOrEqual(1)
  expect(rows.shared[rows.blockStart[b]]).toBe(0)
  const sameSentence = rows.tokens.filter((token, i) => i > 0 && rows.shared[i] === 6 && rows.tokens[i - 1] > token)
  expect(sameSentence).toHaveLength(0)
  expect(new Set(rows.tokens).size).toBe(416)
})

test('a block jump lands on the first row of the next block, or of this block before the one above it', () => {
  const found = find(darwin, 'selection')
  const rows = concordance(darwin, found.anchors, found.span, 'prev')
  const natural = rows.block[rows.tokens.findIndex(token => key(darwin, token - 1) === 'natural')]
  const start = rows.blockStart[natural]
  const inside = start + 100
  expect(blockStep(rows, inside, 1)).toBe(rows.blockStart[natural + 1])
  expect(blockStep(rows, inside, -1)).toBe(start)
  expect(blockStep(rows, start, -1)).toBe(rows.blockStart[natural - 1])
  expect(blockStep(rows, 0, -1)).toBe(0)
  const last = rows.tokens.length - 1
  expect(blockStep(rows, last, 1)).toBe(last)
  let row = 0
  let jumps = 0
  while (true) {
    const next = blockStep(rows, row, 1)
    if (next === row) break
    expect(rows.block[next]).toBe(rows.block[row] + 1)
    row = next
    jumps++
  }
  expect(jumps).toBe(rows.labels.length - 1)
})

test('a phrase lines up on its first word and a near search on its first term', () => {
  const phrase = find(darwin, '"natural selection"')
  const rows = concordance(darwin, phrase.anchors, phrase.span, 'next')
  expect(rows.span).toBe(2)
  expect(rows.tokens.length).toBe(phrase.anchors.length)
  for (const token of rows.tokens) expect(key(darwin, token)).toStartWith('natural')

  const near = find(darwin, 'struggle+existence')
  expect(near.mode).toBe('near')
  const nearRows = concordance(darwin, near.anchors, near.span, 'next')
  expect(nearRows.tokens.length).toBeGreaterThan(10)
  for (let i = 0; i < nearRows.tokens.length; i++) {
    expect(darwin.words[nearRows.tokens[i]].displayText.toLowerCase()).toContain('struggle')
    expect(near.thread).toContain(nearRows.sentences[i])
  }
  expect(rowNear(nearRows, nearRows.sentences[5])).toBe(nearRows.sentences.indexOf(nearRows.sentences[5]))
})
