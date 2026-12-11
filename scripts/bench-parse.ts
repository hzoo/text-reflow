import { readFileSync, existsSync, writeFileSync } from 'node:fs'
import * as New from '../src/syntaxExploder/document'
import type { DocumentModel, Word } from '../src/syntaxExploder/document'

type Impl = typeof New

function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const VOCAB = 'the of and to in a is that for it as was with be by on not he I this are or his from at which but have an they you were her she there would their we him been has when who will more no if out so said what up its about into than them can only other new some could time these two may then do first any my now such like our over man me even most made after also did many before must through back years where much your way well down should because each just those people how too little state good very make world still own see men work long get here between both life being under never day same another know while last might us great old year off come since against go came right used take three'.split(' ')
const ABBREV = ['Mr.', 'Mrs.', 'Dr.', 'e.g.', 'i.e.', 'etc.', 'St.', 'vs.', 'U.S.', 'Fig.']

function makeSentence(r: () => number, words: number, smart: boolean): string {
  const parts: string[] = []
  for (let i = 0; i < words; i++) {
    const x = r()
    let w = VOCAB[Math.floor(r() * VOCAB.length)]
    if (i === 0) w = w[0].toUpperCase() + w.slice(1)
    if (x < 0.02) w = `**${w}**`
    else if (x < 0.04) w = `*${w}*`
    else if (x < 0.05) w = `[${w}](http://e.com/${Math.floor(r() * 99)})`
    else if (x < 0.06) w = String(Math.floor(r() * 2000))
    else if (x < 0.07) w = ABBREV[Math.floor(r() * ABBREV.length)]
    else if (x < 0.08) w = smart ? `“${w}”` : `"${w}"`
    else if (x < 0.085) w = `${w}[^${1 + Math.floor(r() * 9)}]`
    else if (x < 0.09) w = `${w},`
    else if (x < 0.093) w = 'http://example.com/a.png'
    else if (x < 0.096) w = smart ? `${w}’s` : `${w}'s`
    else if (x < 0.098) w = `(${w})`
    else if (x < 0.1) w = `${w}—`
    parts.push(w)
  }
  const end = r()
  return parts.join(' ') + (end < 0.8 ? '.' : end < 0.9 ? '?' : end < 0.95 ? '!' : '."')
}

export function generateMarkdown(targetWords: number, seed = 1): string {
  const r = rng(seed)
  const out: string[] = []
  let count = 0
  let para = 0
  while (count < targetWords) {
    if (para % 150 === 0) {
      out.push(para % 600 === 0 ? `# Chapter ${para / 150 + 1}` : `## ${para / 150 + 1}. Section title words`)
    }
    para++
    const kind = r()
    if (kind < 0.06) {
      const items: string[] = []
      const ordered = r() < 0.5
      const n = 2 + Math.floor(r() * 4)
      for (let i = 0; i < n; i++) {
        const s = makeSentence(r, 4 + Math.floor(r() * 10), false)
        count += s.split(' ').length
        items.push(ordered ? `${i + 1}. ${s}` : `- ${s}`)
      }
      out.push(items.join('\n'))
      continue
    }
    if (kind < 0.08) {
      const s = makeSentence(r, 10 + Math.floor(r() * 20), true)
      count += s.split(' ').length
      out.push(`> ${s}`)
      continue
    }
    const sentences: string[] = []
    const n = 2 + Math.floor(r() * 6)
    for (let i = 0; i < n; i++) {
      const s = makeSentence(r, 6 + Math.floor(r() * 22), r() < 0.3)
      count += s.split(' ').length
      sentences.push(s)
    }
    out.push(sentences.join(' '))
  }
  out.push('[^1]: A footnote body.')
  return out.join('\n\n')
}

const PIECES = [
  '# Title', '## Sub', '## 3. Numbered heading', '### Deep', '- item one.', '* item two', '+ item', '1. first.', '2) second', '10. tenth',
  '**bold** word', '*ital* word', '__bold__', '_em_', '**Bold.**Here', '[link](http://e.com)', '[x](mailto:a@b.c)', '![alt](http://e.com/i.png)', '[Image: pic](http://e.com/p.jpg)',
  'word[^1].', '[^2]', 'note3.', 'Mr. Smith', 'e.g. this', 'i.e. that', 'U.S. army', 'Dr. No.', 'etc. and', '1,234', '3.14', '"quoted."', '“smart”', '‘single’', 'it’s', 'dash—here', '–',
  '(paren.)', '[bracket.]', 'end?', 'wow!', 'trail   ', '   lead', '\t', 'http://example.com/path?x=1.', '<https://a.b/c>', '`code span`', '```\nfenced **x**\n```', '> quote line.', '---', '<p>html para.</p>', '<h2>Html head</h2>', '<sup>4</sup>',
  '| a | b |\n|---|---|\n| 1 | 2 |', '\\# escaped', '[[strong]]raw marker', 'back\\\\slash', '1 In the beginning God created.', '2 And the earth was', '3 And God said', '31 "If I testify', '32 There is',
  'Title: Foo\nURL Source: https://x.com\nMarkdown Content:', 'a', 'A.', '.', '...', '?!', 'x.y.', 'ok."', 'no.)', 'vol. 2', 'café naïve 日本語。', 'Setext\n===', '[a  b](<http://e.com/x  y>) .', '**x\ty** ,', '![img  alt](<http://e.com/a b.png>)', '*a*  **b**  [c](http://e.com) ;', '`co  de` .', 'line  \nbreak *x*','httpd server', 'HTTPS thing', 'ftp://x.y', 'FTP:// up', 'www.site.com', 'mail a@b.com now', 'x_y@z.io', 'br  \nnext', '``code`` x', '~~del~~', 'a~b', 'x_y_z', 'Some! thing', '<b>tag</b>', 'esc\\*aped', '`~mixed', '[ref]', '[ref]: http://r.example','a \t , b\f c', 'x   . y', 'p  q', '**b** .', '*i* ;', 'w  \t  z','Under\n---', 'Line\n  - - -', '  ===', 'two\nlines\n=', '“12 Smart', 'x— 7 And', 'y’ 8 Then', 'z– 9 ‘So', 'a　 10 Wide', '﻿11 Bom',' nbsp', 'é.',
]

function smallDoc(r: () => number): string {
  const e = r()
  if (e < 0.02) return ''
  if (e < 0.04) return '   \n\n  \t\n'
  if (e < 0.06) return '# Only\n\n## Headings\n\n## 2. Here'
  if (e < 0.08) return Array.from({ length: 400 }, (_, i) => VOCAB[i % VOCAB.length]).join(' ') + '.'
  if (e < 0.12) {
    const verses: string[] = []
    for (let v = 1; v < 4 + r() * 20; v++) verses.push(`${v} ${makeSentence(r, 3 + Math.floor(r() * 12), r() < 0.5)}`)
    return verses.join(['  ', '\n', '\u2014 ', '\u201d ', ' \u00a0'][Math.floor(r() * 5)])
  }
  const parts: string[] = []
  const n = 1 + Math.floor(r() * 25)
  for (let i = 0; i < n; i++) {
    const x = r()
    if (x < 0.5) parts.push(PIECES[Math.floor(r() * PIECES.length)])
    else parts.push(makeSentence(r, 1 + Math.floor(r() * 12), r() < 0.5))
    const sep = r()
    parts.push(sep < 0.4 ? ' ' : sep < 0.6 ? '\n' : sep < 0.8 ? '\n\n' : sep < 0.9 ? '\r\n' : '\r\n\r\n')
  }
  return parts.join('')
}

function wordKey(w: Word): string {
  return [w.id, w.tokenIndex, w.sentenceIndex, w.text, w.displayText, w.spaceAfter, w.baseScale, w.baselineShift, w.fontStyle, w.fontWeight, w.linkUrl, w.imageUrl, w.imageAlt, w.breakAfter, w.breakAfterRows, w.paragraphIndex, w.pixelWidth, w.imageW, w.imageH, w.targetX, w.targetY, w.animX, w.animY, w.focusDy].join('\u0001')
}

function serializeDoc(doc: DocumentModel): string {
  const words = doc.words.map(wordKey).join('\n')
  const index = new Map(doc.words.map((w, i) => [w, i]))
  const groups = (g: Word[][]) => Array.from(g, s => s === undefined ? 'U' : s.map(w => index.get(w) ?? `X${wordKey(w)}`).join(',')).join(';')
  return JSON.stringify([words, doc.sentenceCount, doc.paragraphs, doc.sentenceCounts, groups(doc.wordsBySentence), groups(doc.wordsByParagraph)])
}

function serialize(value: unknown): string {
  if (value && typeof value === 'object' && 'words' in value) return serializeDoc(value as DocumentModel)
  return JSON.stringify(value)
}

function headingsOf(doc: DocumentModel) {
  const headings: { sentence: number; text: string; level: number }[] = []
  const sentences = doc.wordsBySentence
  for (let sentence = 0; sentence < sentences.length; sentence++) {
    const words = sentences[sentence]
    const scale = words?.[0]?.baseScale ?? 1
    if (scale <= 1.01 || words[0].imageUrl) continue
    headings.push({ sentence, text: words.map(w => w.displayText).join('').trim(), level: 0 })
  }
  const scales = [...new Set(headings.map(h => doc.wordsBySentence[h.sentence][0].baseScale))].sort((a, b) => b - a)
  for (const heading of headings) heading.level = scales.indexOf(doc.wordsBySentence[heading.sentence][0].baseScale)
  return headings
}

function derive(impl: Impl, text: string, markdown: boolean) {
  const metadata = impl.extractMetadata(text)
  const base = markdown ? impl.markdownToParagraphs(text) : impl.splitParagraphs(text)
  const doc = impl.parseDocument(base, markdown)
  const headings = headingsOf(doc)
  const full = doc.paragraphs.join('\n\n').trim()
  return { metadata, base, doc, headings, full }
}

function serializeDerived(d: ReturnType<typeof derive>): string {
  return JSON.stringify([d.metadata, d.base, serializeDoc(d.doc), d.headings, d.full])
}

function median(xs: number[]) {
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]
}

function time(fn: () => unknown) {
  for (let i = 0; i < 2; i++) fn()
  const xs: number[] = []
  for (let i = 0; i < 7; i++) {
    const t = performance.now()
    fn()
    xs.push(performance.now() - t)
  }
  return median(xs)
}

const OLD_PATH = process.env.OLD ?? new URL('./old-document/index.ts', import.meta.url).pathname
const INPUTS = process.env.INPUTS ?? ''

async function diff() {
  if (!existsSync(OLD_PATH)) throw new Error(`set OLD to a copy of the previous src/syntaxExploder/document/index.ts (missing: ${OLD_PATH})`)
  const Old: Impl = await import(OLD_PATH)
  let pass = 0
  const fail: string[] = []
  const check = (label: string, a: () => string, b: () => string) => {
    const x = a(), y = b()
    if (x === y) pass++
    else fail.push(label)
  }
  for (const words of [150_000, 400_000]) {
    const text = generateMarkdown(words)
    check(`bench md ${words}`, () => serializeDerived(derive(Old, text, true)), () => serializeDerived(derive(New, text, true)))
    check(`bench plain ${words}`, () => serializeDerived(derive(Old, text, false)), () => serializeDerived(derive(New, text, false)))
    check(`bench parseMarkdownText ${words}`, () => serializeDoc(Old.parseMarkdownText(text)), () => serializeDoc(New.parseMarkdownText(text)))
  }
  if (INPUTS && existsSync(INPUTS)) {
    const lines = readFileSync(INPUTS, 'utf8').split('\n').filter(Boolean)
    lines.forEach((line, i) => {
      const [name, args] = JSON.parse(line) as [keyof Impl, unknown[]]
      check(`fixture ${i} ${String(name)}`, () => serialize((Old[name] as any)(...structuredClone(args))), () => serialize((New[name] as any)(...structuredClone(args))))
    })
  }
  const r = rng(42)
  const N = Number(process.env.CASES ?? 1000)
  let bibleCases = 0
  for (let i = 0; i < N; i++) {
    const text = smallDoc(r)
    if (Old.detectBibleVerses(text).isBible) bibleCases++
    for (const markdown of [true, false]) {
      check(`random ${i} md=${markdown} ${JSON.stringify(text).slice(0, 200)}`, () => serializeDerived(derive(Old, text, markdown)), () => serializeDerived(derive(New, text, markdown)))
    }
    for (const name of ['parseMarkdownText', 'parseText', 'parseBibleText', 'detectBibleVerses', 'markdownToReadingText', 'stripJinaPreamble', 'splitByVerseNumber', 'parseInlineMarkers'] as const) {
      check(`random ${i} ${name} ${JSON.stringify(text).slice(0, 200)}`, () => serialize((Old[name] as any)(text)), () => serialize((New[name] as any)(text)))
    }
  }
  console.log(`differential: ${pass} passed, ${fail.length} failed (${N} random documents, ${bibleCases} detected as verses)`)
  for (const f of fail.slice(0, 20)) console.log('  FAIL', f)
  if (fail.length) process.exit(1)
}

function snapshot(out: string) {
  const hashes: Record<string, string> = {}
  for (const words of [150_000, 400_000]) {
    const text = generateMarkdown(words)
    hashes[`md${words}`] = Bun.hash(serializeDerived(derive(New, text, true))).toString(16)
    hashes[`plain${words}`] = Bun.hash(serializeDerived(derive(New, text, false))).toString(16)
  }
  if (INPUTS && existsSync(INPUTS)) {
    readFileSync(INPUTS, 'utf8').split('\n').filter(Boolean).forEach((line, i) => {
      const [name, args] = JSON.parse(line) as [keyof Impl, unknown[]]
      hashes[`fixture${i}`] = Bun.hash(serialize((New[name] as any)(...args))).toString(16)
    })
  }
  if (existsSync(out)) {
    const prev = JSON.parse(readFileSync(out, 'utf8')) as Record<string, string>
    const changed = Object.keys({ ...prev, ...hashes }).filter(k => prev[k] !== hashes[k])
    console.log(changed.length ? `snapshot changed: ${changed.join(', ')}` : `snapshot identical (${Object.keys(hashes).length} entries)`)
    if (changed.length) process.exit(1)
  } else {
    writeFileSync(out, JSON.stringify(hashes, null, 1))
    console.log(`snapshot written (${Object.keys(hashes).length} entries)`)
  }
}

function bench(impl: Impl) {
  for (const words of [150_000, 400_000]) {
    const text = generateMarkdown(words)
    const base = impl.markdownToParagraphs(text)
    const joined = base.join('\n\n')
    const row = {
      words,
      parseMarkdownText: time(() => impl.parseMarkdownText(joined)),
      extractMetadata: time(() => impl.extractMetadata(text)),
      markdownToParagraphs: time(() => impl.markdownToParagraphs(text)),
      parseDocument: time(() => impl.parseDocument(base, true)),
      headings: (() => { const doc = impl.parseDocument(base, true); return time(() => headingsOf(doc)) })(),
      derivedTotal: time(() => derive(impl, text, true)),
    }
    console.log(Object.entries(row).map(([k, v]) => `${k}=${typeof v === 'number' && k !== 'words' ? v.toFixed(1) + 'ms' : v}`).join('  '))
  }
}

function compare(Old: Impl, runs: number) {
  for (const words of [150_000, 400_000]) {
    const text = generateMarkdown(words)
    const base = Old.markdownToParagraphs(text)
    const joined = base.join('\n\n')
    const cases: [string, (impl: Impl) => unknown][] = [
      ['parseMarkdownText', impl => impl.parseMarkdownText(joined)],
      ['markdownToParagraphs', impl => impl.markdownToParagraphs(text)],
      ['parseDocument', impl => impl.parseDocument(base, true)],
      ['derivedTotal', impl => derive(impl, text, true)],
    ]
    const cells: string[] = [`${words / 1000}k`]
    for (const [name, run] of cases) {
      const times: [number[], number[]] = [[], []]
      for (let i = 0; i < runs + 2; i++) {
        for (const [slot, impl] of [[0, Old], [1, New]] as const) {
          const t = performance.now()
          run(impl)
          if (i >= 2) times[slot].push(performance.now() - t)
        }
      }
      const [before, after] = times.map(median)
      cells.push(`${name} ${before.toFixed(1)} -> ${after.toFixed(1)}ms (${(before / after).toFixed(2)}x)`)
    }
    console.log(cells.join('  '))
  }
}

const mode = import.meta.main ? process.argv[2] ?? 'bench' : 'none'
if (mode === 'none') {}
else if (mode === 'diff') await diff()
else if (mode === 'snapshot') snapshot(process.argv[3] ?? 'parse-snapshot.json')
else if (mode === 'profile') { const text = generateMarkdown(400_000); for (let i = 0; i < 20; i++) derive(New, text, true) }
else if (mode === 'compare') compare(await import(OLD_PATH), Number(process.env.RUNS ?? 7))
else if (mode === 'bench-old') bench(await import(OLD_PATH))
else bench(New)
