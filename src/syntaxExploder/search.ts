import type { DocumentModel } from './document'

export type SearchMode = 'phrase' | 'near'

export type SearchResult = {
  mode: SearchMode
  sentences: number[]
  thread: number[]
  tokens: Int32Array
  anchors: Int32Array
  span: number
}

export const NO_SEARCH: SearchResult = { mode: 'phrase', sentences: [], thread: [], tokens: new Int32Array(0), anchors: new Int32Array(0), span: 1 }

type Query = { terms: string[]; mode: SearchMode | 'auto' }

export function searchTerm(text: string): string {
  return text.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
}

export function parseQuery(query: string): Query {
  const trimmed = query.trim()
  const quoted = trimmed.match(/^["“”](.*)["“”]$/s)
  if (quoted) return { terms: quoted[1].toLowerCase().split(/\s+/).filter(Boolean), mode: 'phrase' }
  if (trimmed.includes('+')) return { terms: trimmed.toLowerCase().split(/[\s+]+/).filter(Boolean), mode: 'near' }
  return { terms: trimmed.toLowerCase().split(/\s+/).filter(Boolean), mode: 'auto' }
}

export function searchText(model: DocumentModel): string[] {
  return model.words.map(w => w.displayText.toLowerCase())
}

export function search(model: DocumentModel, textOf: () => readonly string[], query: string): SearchResult {
  const { terms, mode } = parseQuery(query)
  if (terms.length === 0) return NO_SEARCH
  const text = textOf()
  if (mode === 'near' && terms.length > 1) return near(model, text, terms)
  const found = phrase(model, text, terms)
  return mode === 'auto' && terms.length > 1 && found.sentences.length === 0 ? near(model, text, terms) : found
}

function phrase(model: DocumentModel, text: readonly string[], terms: string[]): SearchResult {
  const words = model.words
  const tokens: number[] = []
  const anchors: number[] = []
  const sentences: number[] = []
  const first = terms[0]
  for (let i = 0, last = words.length - terms.length; i <= last; i++) {
    if (!text[i].includes(first)) continue
    let k = 1
    while (k < terms.length && text[i + k].includes(terms[k])) k++
    if (k < terms.length) continue
    anchors.push(i)
    for (let j = 0; j < terms.length; j++) if (tokens.length === 0 || tokens[tokens.length - 1] < i + j) tokens.push(i + j)
    const sentence = words[i].sentenceIndex
    if (sentences[sentences.length - 1] !== sentence) sentences.push(sentence)
  }
  return { mode: 'phrase', sentences, thread: sentences, tokens: Int32Array.from(tokens), anchors: Int32Array.from(anchors), span: terms.length }
}

function near(model: DocumentModel, text: readonly string[], terms: string[]): SearchResult {
  const { words, sentenceCount } = model
  const holds = terms.map(() => new Uint8Array(sentenceCount))
  for (let i = 0; i < words.length; i++) {
    const s = words[i].sentenceIndex
    for (let k = 0; k < terms.length; k++) if (!holds[k][s] && text[i].includes(terms[k])) holds[k][s] = 1
  }
  const sentences: number[] = []
  const inThread = new Uint8Array(sentenceCount)
  const qualifies = new Uint8Array(sentenceCount)
  let countedEnd = -1
  for (let s = 0; s < sentenceCount; s++) {
    if (!holds[0][s]) continue
    let from = s
    let to = s
    let k = 1
    for (; k < terms.length; k++) {
      const held = holds[k]
      const at = held[s] ? s : s + 1 < sentenceCount && held[s + 1] ? s + 1 : s > 0 && held[s - 1] ? s - 1 : -1
      if (at < 0) break
      if (at < from) from = at
      if (at > to) to = at
    }
    if (k < terms.length) continue
    qualifies[s] = 1
    for (let t = from; t <= to; t++) inThread[t] = 1
    if (from > countedEnd) {
      sentences.push(s)
      countedEnd = to
    }
  }
  const thread: number[] = []
  const tokens: number[] = []
  const anchors: number[] = []
  for (let s = 0; s < sentenceCount; s++) {
    if (!inThread[s]) continue
    thread.push(s)
    for (const w of model.wordsBySentence[s] ?? []) {
      const i = w.tokenIndex
      if (qualifies[s] && text[i].includes(terms[0])) anchors.push(i)
      for (let k = 0; k < terms.length; k++) if (holds[k][s] && text[i].includes(terms[k])) { tokens.push(i); break }
    }
  }
  return { mode: 'near', sentences, thread, tokens: Int32Array.from(tokens), anchors: Int32Array.from(anchors), span: 1 }
}
