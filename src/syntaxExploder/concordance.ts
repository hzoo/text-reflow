import type { DocumentModel } from './document'
import { searchTerm } from './search'

export type SortMode = 'book' | 'next' | 'prev'

export type Concordance = {
  mode: 'next' | 'prev'
  span: number
  tokens: Int32Array
  sentences: Int32Array
  shared: Uint8Array
  block: Int32Array
  blockStart: Int32Array
  labels: string[]
}

const DEPTH = 6
const NONE = ''

const keyCache = new WeakMap<DocumentModel, string[]>()

function keysOf(model: DocumentModel): string[] {
  let keys = keyCache.get(model)
  if (!keys) {
    keys = new Array<string>(model.words.length)
    keyCache.set(model, keys)
  }
  return keys
}

function keyAt(model: DocumentModel, keys: string[], j: number): string {
  let key = keys[j]
  if (key === undefined) {
    const text = model.words[j].displayText
    key = searchTerm(text) || text.trim()
    keys[j] = key
  }
  return key
}

export function concordance(model: DocumentModel, anchors: Int32Array, span: number, mode: 'next' | 'prev'): Concordance {
  const { words } = model
  const cache = keysOf(model)
  const n = anchors.length
  const keys = new Array<string>(n * DEPTH).fill(NONE)
  for (let r = 0; r < n; r++) {
    const at = anchors[r]
    const sentence = words[at].sentenceIndex
    let k = r * DEPTH
    const end = k + DEPTH
    if (mode === 'next') {
      for (let j = at + span; j < words.length && words[j].sentenceIndex === sentence && k < end; j++) if (!words[j].imageUrl) keys[k++] = keyAt(model, cache, j)
    } else {
      for (let j = at - 1; j >= 0 && words[j].sentenceIndex === sentence && k < end; j--) if (!words[j].imageUrl) keys[k++] = keyAt(model, cache, j)
    }
  }
  const order = new Int32Array(n)
  for (let r = 0; r < n; r++) order[r] = r
  order.sort((a, b) => {
    const pa = a * DEPTH
    const pb = b * DEPTH
    for (let d = 0; d < DEPTH; d++) {
      const x = keys[pa + d]
      const y = keys[pb + d]
      if (x !== y) return x < y ? -1 : 1
    }
    return a - b
  })

  const tokens = new Int32Array(n)
  const sentences = new Int32Array(n)
  const shared = new Uint8Array(n)
  const block = new Int32Array(n)
  const starts: number[] = []
  for (let i = 0; i < n; i++) {
    const r = order[i]
    tokens[i] = anchors[r]
    sentences[i] = words[anchors[r]].sentenceIndex
    const here = r * DEPTH
    let same = 0
    let opens = true
    if (i > 0) {
      const above = order[i - 1] * DEPTH
      while (same < DEPTH && keys[here + same] !== NONE && keys[here + same] === keys[above + same]) same++
      opens = keys[here] !== keys[above]
    }
    shared[i] = same
    if (opens) starts.push(i)
    block[i] = starts.length - 1
  }
  starts.push(n)
  const labels: string[] = []
  for (let b = 0; b + 1 < starts.length; b++) {
    const size = starts[b + 1] - starts[b]
    labels.push(size > 1 ? String(size) : '')
  }
  return { mode, span, tokens, sentences, shared, block, blockStart: Int32Array.from(starts), labels }
}

export function blockStep(c: Concordance, row: number, direction: -1 | 1): number {
  const n = c.tokens.length
  if (n === 0) return row
  const b = c.block[Math.max(0, Math.min(n - 1, row))]
  if (direction === 1) return Math.min(n - 1, c.blockStart[b + 1] < n ? c.blockStart[b + 1] : row)
  return row > c.blockStart[b] ? c.blockStart[b] : b > 0 ? c.blockStart[b - 1] : row
}

export function rowNear(c: Concordance, sentence: number | null): number {
  const n = c.tokens.length
  if (sentence === null || n === 0) return 0
  let best = 0
  let bestDistance = Infinity
  for (let r = 0; r < n; r++) {
    const distance = Math.abs(c.sentences[r] - sentence)
    if (distance < bestDistance) {
      bestDistance = distance
      best = r
    }
  }
  return best
}
