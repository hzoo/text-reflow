import type { Word } from './types'

type WordSource = Omit<Word, 'imageW' | 'imageH' | 'targetX' | 'targetY' | 'animX' | 'animY' | 'focusDy' | 'pixelWidth'>

// V8 lays a number field out as integer-only until one object first stores a fraction in it,
// then migrates every object of that shape on its next access: about 60ms for 150k words,
// paid inside whichever frame touches them all. Starting each such field as a fraction avoids it.
const FRACTION = 0.5

export function createWord(source: WordSource): Word {
  const word: Word = {
    id: source.id,
    tokenIndex: source.tokenIndex,
    sentenceIndex: source.sentenceIndex,
    text: source.text,
    displayText: source.displayText,
    spaceAfter: source.spaceAfter,
    baseScale: FRACTION,
    baselineShift: FRACTION,
    fontStyle: source.fontStyle,
    fontWeight: source.fontWeight,
    linkUrl: source.linkUrl,
    imageUrl: source.imageUrl,
    imageAlt: source.imageAlt,
    imageW: 0,
    imageH: 0,
    breakAfter: source.breakAfter,
    breakAfterRows: source.breakAfterRows,
    paragraphIndex: source.paragraphIndex,
    pixelWidth: FRACTION,
    targetX: FRACTION,
    targetY: 0,
    animX: FRACTION,
    animY: FRACTION,
    focusDy: FRACTION,
  }
  word.baseScale = source.baseScale
  word.baselineShift = source.baselineShift
  word.pixelWidth = word.targetX = word.animX = word.animY = word.focusDy = 0
  return word
}
