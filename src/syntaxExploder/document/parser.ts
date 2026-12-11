import type { Word, DocumentModel } from './types'
import { createWord } from './word'
import { ABBREVIATIONS } from './constants'
import { parseBibleText, detectBibleVerses } from './bible'
import { isWhitespace } from './whitespace'

// ─── Internal Types ────────────────────────────────────────────────────────

const SUPERSCRIPT_SCALE = 0.65
const SUPERSCRIPT_SHIFT = -0.35
type FootnoteSplit = { base: string; marker: string; punct?: string }

type BlockStyle = 'title' | 'heading' | 'bullet' | 'body'

type InlineStyle = {
  fontStyle: 'normal' | 'italic'
  fontWeight: 'normal' | 'bold'
  linkUrl?: string
  imageUrl?: string
}

type InlineSegment = {
  text: string
  style: InlineStyle
}

// ─── Constants ─────────────────────────────────────────────────────────────

const SENTENCE_END = /[.!?]["'"'\)\]]*$/

// ─── Internal Helpers ──────────────────────────────────────────────────────

function isFootnotePunct(code: number): boolean {
  return code === 46 || code === 44 || code === 59 || code === 58 || code === 33 || code === 63
}

function splitFootnoteToken(raw: string): FootnoteSplit | null {
  const n = raw.length
  const last = raw.charCodeAt(n - 1)
  if (last !== 93) {
    if (n < 3 || !isFootnotePunct(last)) return null
    const before = raw.charCodeAt(n - 2)
    if (before !== 93 && (before < 48 || before > 57)) return null
  }
  const bracketed = raw.match(/^(.+?)\[\^(\d+)\]([.,;:!?])?$/)
  if (bracketed) {
    return { base: bracketed[1], marker: bracketed[2], punct: bracketed[3] }
  }
  const bracketOnly = raw.match(/^\[\^(\d+)\]([.,;:!?])?$/)
  if (bracketOnly) {
    return { base: '', marker: bracketOnly[1], punct: bracketOnly[2] }
  }
  const numeric = raw.match(/^(.+?)(\d{1,3})([.,;:!?])$/)
  if (numeric) {
    const base = numeric[1]
    if (/[A-Za-z]$/.test(base)) {
      return { base, marker: numeric[2], punct: numeric[3] }
    }
  }
  return null
}

export function extractUrl(raw: string): string | undefined {
  if (!raw.includes('://')) return undefined
  const match = raw.match(/https?:\/\/\S+/i)
  if (!match) return undefined
  let url = match[0]
  url = url.replace(/^[([<{]+/, '')
  url = url.replace(/[)\]}>.,;:!?]+$/, '')
  return url
}

function isLikelyImageUrl(url: string): boolean {
  return /\.(png|jpe?g|gif|webp|avif|svg)(\?|#|$)/i.test(url)
}

function isSentenceEnd(raw: string, nextRaw?: string): boolean {
  const last = raw.charCodeAt(raw.length - 1)
  if (last !== 46 && last !== 33 && last !== 63 && last !== 34 && last !== 39 && last !== 41 && last !== 93) return false
  if (!SENTENCE_END.test(raw)) return false

  const cleaned = stripTrailingQuotes(raw)
  if (isAbbreviation(cleaned)) return false

  if (nextRaw) {
    const starter = stripLeadingQuotes(nextRaw)
    if (/^[a-z]/.test(starter)) return false
  }

  return true
}

function stripTrailingQuotes(raw: string): string {
  return raw.replace(/["'"'\)\]]+$/g, '')
}

function stripLeadingQuotes(raw: string): string {
  return raw.replace(/^["'""''\(\[]+/, '')
}

function isAbbreviation(raw: string): boolean {
  if (!raw.endsWith('.')) return false
  const normalized = raw.replace(/[^a-zA-Z.]/g, '')
  const trimmed = normalized.replace(/\.+$/g, '')
  if (!trimmed) return false
  if (trimmed.length === 1) return true
  if (ABBREVIATIONS.has(trimmed.toLowerCase())) return true
  if (/^(?:[a-zA-Z]\.){2,}$/.test(normalized)) return true
  return false
}

// ─── Public: Inline Marker Handling ────────────────────────────────────────

const escapedMarkerCharacter = /\\([\\[\]])/g
const blockMarker = /^(?:#{1,2}|[-*+]|\d+\.)\s/

export function escapeInlineText(text: string): string {
  return text.replace(/\\|\[(?=\[)/g, '\\$&')
}

export function escapeBlockStart(text: string): string {
  return text.split('\n').map(line => blockMarker.test(line.trimStart()) ? `\\${line.trimStart()}` : line).join('\n')
}

export function unescapeBlockStart(line: string): string {
  return line.startsWith('\\') && blockMarker.test(line.slice(1)) ? line.slice(1) : line
}

function safeMarkdownUrl(value: string | undefined, image = false): string | undefined {
  if (!value) return undefined
  try {
    const protocol = new URL(value, 'https://example.invalid').protocol
    if (protocol === 'https:' || protocol === 'http:') return value
    if (image && (protocol === 'blob:' || /^data:image\//i.test(value))) return value
    if (!image && (protocol === 'mailto:' || protocol === 'tel:')) return value
  } catch {
    return undefined
  }
}

function newInlineMarkerState() {
  return {
    weight: ['normal'] as InlineStyle['fontWeight'][],
    style: ['normal'] as InlineStyle['fontStyle'][],
    link: [undefined] as InlineStyle['linkUrl'][],
    image: [undefined] as InlineStyle['imageUrl'][],
  }
}

export function parseInlineMarkers(text: string): InlineSegment[] {
  return parseInlineLine(text, newInlineMarkerState())
}

function parseInlineLine(text: string, state: ReturnType<typeof newInlineMarkerState>): InlineSegment[] {
  const segments: InlineSegment[] = []
  const marker = /\\[\\[\]]|\[\[(\/)?(strong|em|link|image)(?::((?:\\[\\[\]]|[^\]\\])+))?\]\]/g
  const { weight: weightStack, style: styleStack, link: linkStack, image: imageStack } = state
  let lastIndex = 0

  function pushSegment(value: string) {
    if (!value) return
    segments.push({
      text: value.replace(escapedMarkerCharacter, '$1'),
      style: {
        fontStyle: styleStack[styleStack.length - 1],
        fontWeight: weightStack[weightStack.length - 1],
        linkUrl: linkStack[linkStack.length - 1],
        imageUrl: imageStack[imageStack.length - 1],
      },
    })
  }

  let match: RegExpExecArray | null
  while ((match = marker.exec(text)) !== null) {
    if (!match[2]) continue
    if (match.index > lastIndex) {
      pushSegment(text.slice(lastIndex, match.index))
    }
    const isClose = Boolean(match[1])
    const kind = match[2]
    const value = match[3]?.replace(escapedMarkerCharacter, '$1')
    if (!isClose) {
      if (kind === 'strong') weightStack.push('bold')
      else if (kind === 'em') styleStack.push('italic')
      else if (kind === 'link') linkStack.push(safeMarkdownUrl(value))
      else if (kind === 'image') imageStack.push(safeMarkdownUrl(value, true))
    } else {
      if (kind === 'strong' && weightStack.length > 1) weightStack.pop()
      else if (kind === 'em' && styleStack.length > 1) styleStack.pop()
      else if (kind === 'link' && linkStack.length > 1) linkStack.pop()
      else if (kind === 'image' && imageStack.length > 1) imageStack.pop()
    }
    lastIndex = marker.lastIndex
  }
  if (lastIndex < text.length) pushSegment(text.slice(lastIndex))
  return segments
}

export function stripInlineMarkers(text: string): string {
  return parseInlineMarkers(text).map(segment => segment.text).join('')
}

// ─── Public: Paragraph Splitting ───────────────────────────────────────────

/** Split text into paragraphs (smart detect: double newline for prose, single for poetry) */
export function splitParagraphs(text: string): string[] {
  const trimmed = text.trim()
  if (!trimmed) return []

  // Count double vs single newlines
  const doubleNewlines = (trimmed.match(/\n\s*\n/g) || []).length
  const singleNewlines = (trimmed.match(/\n/g) || []).length

  // If has double newlines, split on those (prose mode)
  if (doubleNewlines >= 1) {
    return trimmed
      .split(/\n\s*\n/)
      .map(p => p.trim())
      .filter(Boolean)
  }

  // If only single newlines, split on those (poetry/line mode)
  if (singleNewlines >= 1) {
    return trimmed
      .split(/\n/)
      .map(p => p.trim())
      .filter(Boolean)
  }

  // No newlines - single paragraph
  return [trimmed]
}

// ─── Public: Plain Text Parsing ────────────────────────────────────────────

function skipNonWhitespace(text: string, i: number): number {
  while (i < text.length && !isWhitespace(text.charCodeAt(i))) i++
  return i
}

function skipWhitespace(text: string, i: number): number {
  while (i < text.length && isWhitespace(text.charCodeAt(i))) i++
  return i
}

function splitTokens(text: string): string[] {
  const raws: string[] = []
  for (let start = skipWhitespace(text, 0); start < text.length;) {
    const end = skipNonWhitespace(text, start)
    raws.push(text.slice(start, end))
    start = skipWhitespace(text, end)
  }
  return raws
}

function appendText(text: string, words: Word[], wordsBySentence: Word[][], sentenceStart: number, paragraphIndex: number) {
  let sentenceIndex = sentenceStart
  const raws: string[] = []
  const gaps: string[] = []
  for (let start = skipWhitespace(text, 0); start < text.length;) {
    const end = skipNonWhitespace(text, start)
    const next = skipWhitespace(text, end)
    raws.push(text.slice(start, end))
    gaps.push(text.slice(end, next))
    start = next
  }

  function pushWord(raw: string, spaceAfter: boolean, baseScale: number, baselineShift: number, skipSentenceEnd: boolean, breakAfter: boolean, breakAfterRows: number, nextRaw?: string) {
    const tokenIndex = words.length
    const word = createWord(
      `w${tokenIndex}`,
      tokenIndex,
      sentenceIndex,
      raw,
      spaceAfter ? raw + ' ' : raw,
      spaceAfter,
      baseScale,
      baselineShift,
      'normal',
      'normal',
      extractUrl(raw) ?? null,
      null,
      null,
      breakAfter,
      breakAfterRows,
      paragraphIndex,
    )
    words.push(word)
    ;(wordsBySentence[sentenceIndex] ??= []).push(word)
    if (!skipSentenceEnd && isSentenceEnd(raw, nextRaw)) sentenceIndex++
  }

  for (let i = 0; i < raws.length; i++) {
    const raw = raws[i]
    const spaceAfter = gaps[i] !== ''
    const breakAfter = gaps[i].includes('\n')
    const breakAfterRows = breakAfter ? 1 : 0
    const nextRaw = raws[i + 1]

    const split = splitFootnoteToken(raw)
    if (split) {
      if (split.base) {
        pushWord(split.base, false, 1, 0, false, false, 0)
      }
      const footnoteSpace = !split.punct && spaceAfter
      const footnoteBreak = !split.punct && breakAfter
      pushWord(split.marker, footnoteSpace, SUPERSCRIPT_SCALE, SUPERSCRIPT_SHIFT, true, footnoteBreak, footnoteBreak ? breakAfterRows : 0)
      if (split.punct) {
        pushWord(split.punct, spaceAfter, 1, 0, false, breakAfter, breakAfterRows, nextRaw)
      }
      continue
    }

    pushWord(raw, spaceAfter, 1, 0, false, breakAfter, breakAfterRows, nextRaw)
  }
}

export function parseText(text: string): DocumentModel {
  const words: Word[] = []
  const wordsBySentence: Word[][] = []
  appendText(text, words, wordsBySentence, 0, 0)
  const finalSentenceCount = words.length > 0 ? words[words.length - 1].sentenceIndex + 1 : 0
  return {
    words,
    sentenceCount: finalSentenceCount,
    wordsBySentence,
    wordsByParagraph: [words],
    paragraphs: [text],
    sentenceCounts: [finalSentenceCount],
  }
}

// ─── Public: Markdown Text Parsing ─────────────────────────────────────────

function imageFromSegment(segment: InlineSegment): { url: string; alt: string } | null {
  const url = segment.style.imageUrl || segment.style.linkUrl
  if (!url) return null
  const rawLabel = segment.text.trim()
  const cleaned = rawLabel.replace(/^image\s*:\s*/i, '').trim()
  const alt = cleaned || 'Image'
  if (segment.style.imageUrl) return { url, alt }
  if (!isLikelyImageUrl(url)) return null
  if (/^image\b/i.test(rawLabel) || rawLabel === '') return { url, alt }
  return null
}

function parseLine(line: string): { style: BlockStyle; content: string; marker?: string } {
  const trimmed = line.trim()
  const unescaped = unescapeBlockStart(trimmed)
  if (unescaped !== trimmed) return { style: 'body', content: unescaped }
  if (trimmed.startsWith('# ')) return { style: 'title', content: trimmed.replace(/^#\s+/, '') }
  if (trimmed.startsWith('## ')) return { style: 'heading', content: trimmed.replace(/^##\s+/, '') }
  if (/^[-*+]\s+/.test(trimmed)) return { style: 'bullet', content: trimmed.replace(/^[-*+]\s+/, '') }
  const orderedMatch = trimmed.match(/^(\d+)\.\s+(.+)/)
  if (orderedMatch) return { style: 'bullet', content: orderedMatch[2], marker: `${orderedMatch[1]}.` }
  return { style: 'body', content: trimmed }
}

function baseScaleFor(style: BlockStyle): number {
  if (style === 'title') return 1.08
  if (style === 'heading') return 1.04
  return 1
}

function appendMarkdown(text: string, words: Word[], wordsBySentence: Word[][], sentenceStart: number, fixedParagraph: number | null) {
  const start = words.length
  let sentenceIndex = sentenceStart
  let paragraphIndex = fixedParagraph ?? 0

  function lastWord(): Word | undefined {
    return words.length > start ? words[words.length - 1] : undefined
  }

  function pushWord(raw: string, spaceAfter: boolean, baseScale: number, baselineShift: number, inline: InlineStyle, skipSentenceEnd: boolean) {
    const tokenIndex = words.length
    const word = createWord(
      `w${tokenIndex}`,
      tokenIndex,
      sentenceIndex,
      raw,
      spaceAfter ? raw + ' ' : raw,
      spaceAfter,
      baseScale,
      baselineShift,
      inline.fontStyle,
      inline.fontWeight,
      inline.linkUrl || extractUrl(raw) || null,
      null,
      null,
      false,
      0,
      paragraphIndex,
    )
    words.push(word)
    ;(wordsBySentence[sentenceIndex] ??= []).push(word)
    if (!skipSentenceEnd && isSentenceEnd(raw)) sentenceIndex++
  }

  function pushImage(url: string, alt: string) {
    const label = alt || 'Image'
    const tokenIndex = words.length
    const word = createWord(
      `w${tokenIndex}`,
      tokenIndex,
      sentenceIndex,
      label,
      label,
      false,
      1,
      0,
      'normal',
      'normal',
      safeMarkdownUrl(url) ?? null,
      url,
      label,
      true,
      1,
      paragraphIndex,
    )
    words.push(word)
    ;(wordsBySentence[sentenceIndex] ??= []).push(word)
  }

  function applyLeadingSpace(text: string): string {
    if (!text) return text
    if (!/^\s+/.test(text)) return text
    const prev = lastWord()
    if (prev && !prev.spaceAfter) {
      prev.spaceAfter = true
      prev.displayText = `${prev.text} `
      prev.pixelWidth = Math.max(1, prev.displayText.length * prev.baseScale)
    }
    return text.replace(/^\s+/, '')
  }

  const lines = text.split('\n')
  let inlineState = newInlineMarkerState()
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed) {
      const prev = lastWord()
      if (prev) {
        prev.breakAfter = true
        prev.breakAfterRows = Math.max(prev.breakAfterRows, 2)
      }
      if (fixedParagraph === null) paragraphIndex++
      inlineState = newInlineMarkerState()
      continue
    }
    const lineWordStart = words.length
    const lineSentenceStart = sentenceIndex
    const { style, content, marker } = parseLine(trimmed)
    const scale = baseScaleFor(style)
    let breakRows = 1
    if (style === 'title') breakRows = 3
    else if (style === 'heading') breakRows = 2
    const lineText = style === 'bullet' ? `${marker || '-'} ${content}` : content
    const segments = parseInlineLine(lineText, inlineState)
    const blockWeight: InlineStyle['fontWeight'] = (style === 'title' || style === 'heading') ? 'bold' : 'normal'
    let isLineStartWord = true
    for (const segment of segments) {
      const imageInfo = imageFromSegment(segment)
      if (imageInfo) {
        const prev = lastWord()
        if (prev && !prev.breakAfter) {
          prev.breakAfter = true
          prev.breakAfterRows = Math.max(prev.breakAfterRows, 1)
        }
        pushImage(imageInfo.url, imageInfo.alt)
        continue
      }
      const segmentText = applyLeadingSpace(segment.text)
      if (!segmentText) continue
      const segmentStyle: InlineStyle = {
        fontStyle: segment.style.fontStyle,
        fontWeight: segment.style.fontWeight === 'bold' ? 'bold' : blockWeight,
        linkUrl: segment.style.linkUrl,
        imageUrl: segment.style.imageUrl,
      }
      const raws = splitTokens(segmentText)
      const spaceAtEnd = isWhitespace(segmentText.charCodeAt(segmentText.length - 1))
      for (let t = 0; t < raws.length; t++) {
        const raw = raws[t]
        const spaceAfter = t < raws.length - 1 || spaceAtEnd
        const isListMarker = style === 'bullet' && isLineStartWord && (/^[-*+]$/.test(raw) || /^\d+\.$/.test(raw))
        const split = splitFootnoteToken(raw)
        if (split) {
          if (split.base) {
            pushWord(split.base, false, scale, 0, segmentStyle, false)
          }
          const footnoteSpace = !split.punct && spaceAfter
          pushWord(split.marker, footnoteSpace, scale * SUPERSCRIPT_SCALE, SUPERSCRIPT_SHIFT, segmentStyle, true)
          if (split.punct) {
            pushWord(split.punct, spaceAfter, scale, 0, segmentStyle, false)
          }
        } else {
          pushWord(raw, spaceAfter, scale, 0, segmentStyle, isListMarker)
        }
        isLineStartWord = false
      }
    }
    if (words.length > lineWordStart && sentenceIndex === lineSentenceStart) sentenceIndex++

    if (words.length > lineWordStart) {
      const prev = words[words.length - 1]
      prev.breakAfter = true
      prev.breakAfterRows = Math.max(prev.breakAfterRows, breakRows)
    }
  }
}

export function parseMarkdownText(text: string): DocumentModel {
  const words: Word[] = []
  const wordsBySentence: Word[][] = []
  appendMarkdown(text, words, wordsBySentence, 0, null)

  const finalSentenceCount = words.length > 0 ? words[words.length - 1].sentenceIndex + 1 : 0

  const wordsByParagraph: Word[][] = []
  for (const word of words) {
    (wordsByParagraph[word.paragraphIndex] ??= []).push(word)
  }

  return {
    words,
    sentenceCount: finalSentenceCount,
    wordsBySentence,
    wordsByParagraph,
    paragraphs: [text],
    sentenceCounts: [finalSentenceCount],
  }
}

// ─── Public: Document Creation ─────────────────────────────────────────────

export function parseDocument(paragraphs: string[], useMarkdown: boolean): DocumentModel {
  const fullText = paragraphs.join('\n\n')
  if (detectBibleVerses(fullText).isBible) {
    return parseBibleText(fullText)
  }

  const words: Word[] = []
  const wordsBySentence: Word[][] = []
  const wordsByParagraph: Word[][] = []
  const sentenceCounts: number[] = new Array(paragraphs.length).fill(0)
  let sentenceOffset = 0

  for (let paragraphIndex = 0; paragraphIndex < paragraphs.length; paragraphIndex++) {
    const paragraph = paragraphs[paragraphIndex]
    if (!paragraph) continue
    const start = words.length
    if (useMarkdown) appendMarkdown(paragraph, words, wordsBySentence, sentenceOffset, paragraphIndex)
    else appendText(paragraph, words, wordsBySentence, sentenceOffset, paragraphIndex)
    if (words.length === start) continue
    const lastSentence = words[words.length - 1].sentenceIndex
    wordsByParagraph[paragraphIndex] = words.slice(start)
    sentenceCounts[paragraphIndex] = lastSentence - words[start].sentenceIndex + 1
    sentenceOffset = lastSentence + 1
  }

  return {
    words,
    sentenceCount: sentenceOffset,
    wordsBySentence,
    wordsByParagraph,
    paragraphs,
    sentenceCounts,
  }
}
