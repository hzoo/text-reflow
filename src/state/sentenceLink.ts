import type { DocumentModel } from '../syntaxExploder/document'

export type SentenceAnchor = { index: number; print: string }

const PRINT_LETTERS = 32
const ANCHOR = /(?:^#|&)s=(\d+)\.([0-9a-z]{1,8})$/

function sentenceLetters(model: DocumentModel, index: number): string {
  let letters = ''
  for (const w of model.wordsBySentence[index] ?? []) {
    if (w.imageUrl) continue
    letters += w.displayText.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
    if (letters.length >= PRINT_LETTERS) break
  }
  return letters.slice(0, PRINT_LETTERS)
}

export function sentencePrint(model: DocumentModel, index: number): string {
  let hash = 0x811c9dc5
  for (const ch of sentenceLetters(model, index)) {
    hash ^= ch.codePointAt(0)!
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(36)
}

export function sentenceLink(origin: string, source: string, model: DocumentModel, index: number): string {
  return `${origin}/${source}${source.includes('#') ? '&' : '#'}s=${index}.${sentencePrint(model, index)}`
}

export function splitSentenceAnchor(hash: string): { hash: string; anchor: SentenceAnchor | null } {
  const found = hash.match(ANCHOR)
  if (!found) return { hash, anchor: null }
  const index = Number(found[1])
  if (!Number.isSafeInteger(index)) return { hash, anchor: null }
  return { hash: hash.slice(0, found.index), anchor: { index, print: found[2] } }
}

export function findAnchor(model: DocumentModel, anchor: SentenceAnchor): number {
  const count = model.sentenceCount
  if (count === 0) return 0
  const start = Math.min(anchor.index, count - 1)
  for (let d = 0; d < count; d++) {
    if (start - d < 0 && start + d >= count) break
    if (start - d >= 0 && sentencePrint(model, start - d) === anchor.print) return start - d
    if (d > 0 && start + d < count && sentencePrint(model, start + d) === anchor.print) return start + d
  }
  return start
}
