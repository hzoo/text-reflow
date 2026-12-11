const ABBR = new Set(['mr.', 'mrs.', 'dr.', 'st.', 'messrs.', 'mme.', 'mlle.', 'col.', 'capt.', 'gen.', 'rev.', 'prof.', 'i.e.', 'e.g.', 'cf.', 'vol.', 'viz.', 'no.', 'fig.', 'ch.', 'p.', 'pp.'])
const CONJ = new Set(['and', 'or', 'but', 'nor'])
export const LIGHT = new Set(('a an the this that these those it its it\'s he him his she her hers they them their we us our you your i me my ' +
  'is are was were be been being am have has had having do does did shall should will would may might must can could ' +
  'of to in on at by for with from as into upon than then so if there here which who whom whose what when where ' +
  'and or but nor not also very such one some any more most much only own same other too just even yet still ' +
  'up out about over under again once all both each').split(' '))

export const PARAMS = {
  maxRowWords: 22,
  maxPrefixWords: 4,
  maxSentenceRowWords: 16,
  minNgram: 1,
  maxNgram: 5,
  lightNeedsRows: 3,
  lightNeedsLen: 2,
  intMinLen: 2,
  intMinContent: 1,
  contentMinChars: 3,
  rejectNameOnly: true,
  minSuffixRows: 2,
  intNeedsLight: true,
  lead: true,
  intNoDetNoun: true,
  intNoDemonstrative: true,
}
const DET = new Set('the a an this these that those his her its their our my your'.split(' '))
const DEM = new Set('this these that those such the'.split(' '))
const NUM = /^(\d+|one|two|three|four|five|six|seven|eight|nine|ten|twenty|hundred|thousand)[,.;:]?$/i

const norm = w => w.toLowerCase().replace(/[’']/g, '\'').replace(/[^a-z0-9À-ɏ']+/g, '').replace(/^'+|'+$/g, '')

export function tokenize(raw) {
  const paras = raw.replace(/\r/g, '').split(/\n[ \t]*\n/)
  const words = []
  const wordPara = []
  const paraStart = []
  const paraHeading = []
  const sentStart = []
  const sentPara = []
  let depth = 0
  for (const p of paras) {
    const text = p.replace(/\s+/g, ' ').trim()
    if (!text) continue
    const startsBracket = text[0] === '['
    const opens = (text.match(/\[/g) || []).length, closes = (text.match(/\]/g) || []).length
    const skip = depth > 0 || startsBracket
    depth = Math.max(0, depth + opens - closes)
    if (skip) continue
    const toks = []
    for (const t of text.replace(/_/g, '').split(' ')) {
      const parts = t.split(/(?<=—|--)(?=\S)/)
      for (const q of parts) if (q) toks.push(q)
    }
    if (!toks.length) continue
    const pi = paraStart.length
    paraStart.push(words.length)
    const heading = !/[a-z]/.test(text) && /[A-Z]/.test(text) && toks.length <= 10
    paraHeading.push(heading)
    let ss = words.length
    sentStart.push(ss); sentPara.push(pi)
    for (let i = 0; i < toks.length; i++) {
      const w = toks[i]
      words.push(w); wordPara.push(pi)
      if (heading || i === toks.length - 1) continue
      if (/[.!?][”"’')\]]*$/.test(w) && !ABBR.has(w.toLowerCase().replace(/^[“"‘(]+/, '')) && !/^[A-Z]\.$/.test(w)) {
        const nx = toks[i + 1]
        if (/^[“"‘(\[]?[A-Z0-9]/.test(nx)) { sentStart.push(words.length); sentPara.push(pi) }
      }
    }
  }
  paraStart.push(words.length)
  sentStart.push(words.length)
  return { words, wordPara, paraStart, paraHeading, sentStart, sentPara }
}

function clausesOf(words, a, b) {
  const out = []
  let s = a
  for (let i = a; i < b; i++) {
    const w = words[i]
    if (i > s && CONJ.has(w.toLowerCase()) && !(NUM.test(words[i - 1]) && i + 1 < b && NUM.test(words[i + 1]))) { out.push([s, i]); s = i }
    if (/([,;:]|—|--)[”"’')\]]*$/.test(w) && i + 1 < b) { out.push([s, i + 1]); s = i + 1 }
  }
  out.push([s, b])
  return out
}

function rowKeys(words, a, b) {
  const n = []
  for (let i = a; i < b; i++) {
    const k = norm(words[i])
    if (!k) continue
    n.push({ k, i })
  }
  if (n.length && CONJ.has(n[0].k)) n.shift()
  return n
}

function isContent(w, P) { return !LIGHT.has(w) && w.length >= P.contentMinChars && !/^\d+$/.test(w) }

function evaluate(rows, P, sentenceLevel, words) {
  const R = rows.length
  const keys = rows.map(r => r.keys)
  if (keys.some(k => k.length === 0)) return null
  const maxW = sentenceLevel ? P.maxSentenceRowWords : P.maxRowWords
  if (keys.some(k => k.length > maxW)) return null
  if (rows.some(r => { for (let i = r.a; i < r.b; i++) if (/^\d+\.$/.test(words[i])) return true; return false })) return null
  let best = null
  for (let n = Math.min(P.maxNgram, ...keys.map(k => k.length)); n >= P.minNgram; n--) {
    const first = keys[0]
    for (let s0 = 0; s0 + n <= first.length; s0++) {
      const g = []
      for (let q = 0; q < n; q++) g.push(first[s0 + q].k)
      const pos = [s0]
      let ok = true
      for (let r = 1; r < R && ok; r++) {
        const k = keys[r]
        let found = -1
        for (let s = 0; s + n <= k.length && found < 0; s++) {
          let m = true
          for (let q = 0; q < n && m; q++) if (k[s + q].k !== g[q]) m = false
          if (m) found = s
        }
        if (found < 0) ok = false; else pos.push(found)
      }
      if (!ok) continue
      const ana = pos.every(p => p === 0)
      const epi = pos.every((p, r) => p + n === keys[r].length)
      const lead = !ana && P.lead && R >= 3 && pos[0] > 0 && pos.every((p, r) => r === 0 || p === 0)
      const kind = ana ? 'ana' : lead ? 'lead' : epi ? 'epi' : 'int'
      const content = g.filter(w => isContent(w, P)).length
      if (content === 0 && !(n >= P.lightNeedsLen && R >= P.lightNeedsRows)) continue
      if (kind === 'int') {
        if (n < P.intMinLen || content < P.intMinContent) continue
        if (P.intNeedsLight && content === n) continue
        if (P.intNoDetNoun && R < 3 && n === 2 && DET.has(g[0])) continue
        if (P.intNoDemonstrative && pos.some((p, r) => p > 0 && DEM.has(keys[r][p - 1].k))) continue
      }
      if (pos.some((p, r) => p > P.maxPrefixWords && !(lead && r === 0))) continue
      if (P.rejectNameOnly) {
        let seen = 0, caps = 0
        for (let r = 0; r < R; r++) for (let q = 0; q < n; q++) {
          if (!isContent(g[q], P)) continue
          const wi = keys[r][pos[r] + q].i
          if (wi === rows[r].a || /[.!?:;—“"]$/.test(words[wi - 1] || '.')) continue
          seen++
          if (/^[“"‘(]?[A-Z]/.test(words[wi])) caps++
        }
        if (seen > 0 && caps === seen) continue
      }
      const differ = keys.filter((k, r) => k.length > n).length
      if (differ < Math.min(R, P.minSuffixRows)) continue
      const score = content * 3 + n + (kind !== 'int' ? 2 : 0) + R
      if (!best || score > best.score) best = { kind, n, pos, score, gram: g.join(' '), content }
    }
  }
  return best
}

function groupRows(words, rows, P, sentenceLevel, out) {
  let i = 0
  while (i < rows.length - 1) {
    let bestJ = -1, bestA = null
    for (let j = i + 1; j < rows.length; j++) {
      const a = evaluate(rows.slice(i, j + 1), P, sentenceLevel, words)
      if (!a) { if (j === i + 1) continue; break }
      bestJ = j; bestA = a
    }
    if (bestJ < 0) { i++; continue }
    const rs = rows.slice(i, bestJ + 1)
    out.push({
      level: sentenceLevel ? 'sent' : 'clause',
      kind: bestA.kind, lead: bestA.kind === 'lead', gram: bestA.gram, n: bestA.n,
      rows: rs.map((r, q) => {
        const k = r.keys[bestA.pos[q]]
        const e = r.keys[bestA.pos[q] + bestA.n - 1]
        return { a: r.a, b: r.b, anchorA: k.i, anchorB: e.i + 1 }
      }),
    })
    i = bestJ + 1
  }
}

export function detect(doc, P = PARAMS) {
  const { words, sentStart, sentPara, paraHeading } = doc
  const tables = []
  const S = sentStart.length - 1
  const covered = new Uint8Array(S)
  for (let s = 0; s < S; s++) {
    if (paraHeading[sentPara[s]]) continue
    const cl = clausesOf(words, sentStart[s], sentStart[s + 1])
    if (cl.length < 2) continue
    const rows = cl.map(([a, b]) => ({ a, b, keys: rowKeys(words, a, b) }))
    const before = tables.length
    groupRows(words, rows, P, false, tables)
    if (tables.length > before) covered[s] = 1
  }
  let s = 0
  while (s < S) {
    const p = sentPara[s]
    let e = s
    while (e < S && sentPara[e] === p) e++
    if (!paraHeading[p]) {
      let i = s
      while (i < e) {
        let j = i
        while (j < e && !covered[j]) j++
        if (j - i >= 2) {
          const rows = []
          for (let q = i; q < j; q++) rows.push({ a: sentStart[q], b: sentStart[q + 1], keys: rowKeys(words, sentStart[q], sentStart[q + 1]) })
          groupRows(words, rows, P, true, tables)
        }
        i = j + 1
      }
    }
    s = e
  }
  tables.sort((x, y) => x.rows[0].a - y.rows[0].a)
  return tables
}
