import type { Word } from './types'

// V8 lays a number field out as integer-only until one object first stores a fraction in it,
// then migrates every object of that shape on its next access: about 60ms for 150k words,
// paid inside whichever frame touches them all. Starting each such field as a fraction avoids it.
const FRACTION = 0.5

export function createWord(
  id: string,
  tokenIndex: number,
  sentenceIndex: number,
  text: string,
  displayText: string,
  spaceAfter: boolean,
  baseScale: number,
  baselineShift: number,
  fontStyle: Word['fontStyle'],
  fontWeight: Word['fontWeight'],
  linkUrl: string | null,
  imageUrl: string | null,
  imageAlt: string | null,
  breakAfter: boolean,
  breakAfterRows: number,
  paragraphIndex: number,
): Word {
  const word: Word = {
    id,
    tokenIndex,
    sentenceIndex,
    text,
    displayText,
    spaceAfter,
    baseScale: FRACTION,
    baselineShift: FRACTION,
    fontStyle,
    fontWeight,
    linkUrl,
    imageUrl,
    imageAlt,
    imageW: 0,
    imageH: 0,
    breakAfter,
    breakAfterRows,
    paragraphIndex,
    pixelWidth: FRACTION,
    targetX: FRACTION,
    targetY: 0,
    animX: FRACTION,
    animY: FRACTION,
    focusDy: FRACTION,
  }
  word.baseScale = baseScale
  word.baselineShift = baselineShift
  word.pixelWidth = word.targetX = word.animX = word.animY = word.focusDy = 0
  return word
}
