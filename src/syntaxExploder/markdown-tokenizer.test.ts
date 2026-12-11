import { expect, test } from 'bun:test'
import { marked } from 'marked'
import { ReadingTokenizer } from './document/markdown-pipeline'

const FRAGMENTS = [
  'word', 'Word.', 'two words', ' ', '  ', '\n', '\n\n', '  \n', '\t', ' ', '!', '?', '_', '__', '*', '**', '~', '~~', '`', '``', '\\', '\\*',
  '[', ']', '(', ')', '<', '>', '<b>', '</b>', '@', 'a@b.co', 'x_y@z.io', 'http', 'HTTPS', 'httpd', 'http://e.com', 'ftp://f.org', 'FTP:/', 'www.', 'www.site.com',
  '[x](http://e.com)', '![alt](http://e.com/a.png)', '[ref]', '[ref]: http://r.example', '[^1]', '# ', '## ', '- ', '1. ', '> ', '---', '===', '  ---', '   ===', '- - -', '| a | b |\n|---|---|',
  '```\ncode\n```', '    indented', 'é', '日本', '—', '“', ':', ';', ',', '.',
]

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

test('the reading tokenizer lexes exactly like marked', () => {
  const random = rng(7)
  for (let i = 0; i < 3000; i++) {
    let source = ''
    const length = 1 + Math.floor(random() * 30)
    for (let j = 0; j < length; j++) source += FRAGMENTS[Math.floor(random() * FRAGMENTS.length)]
    const reading = marked.lexer(source, { gfm: true, breaks: false, tokenizer: new ReadingTokenizer() })
    const reference = marked.lexer(source, { gfm: true, breaks: false })
    expect(reading).toEqual(reference)
  }
})
