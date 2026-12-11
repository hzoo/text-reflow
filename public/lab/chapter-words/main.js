const ROMAN_HEAD = /^(?:(?:chapter|CHAPTER|Chapter)\s+([IVXLCivxlc]+)|([IVXLC]+))\.?$/
const NAMED_HEAD = /^(INTRODUCTION|PREFACE|INDEX|CONTENTS|CONCLUSION|APPENDIX)\.?$/
const ABBR = /^[“‘"(]*(?:Mr|Mrs|Dr|St|Messrs|Mme|Esq|Rev|Col|Capt|Gen|Prof|vol|pp?|cf|viz|i\.e|e\.g|[A-Z])\.$/
const SENT_END = /[.!?][”’"')\]]*$/
const TERM = /\p{L}+(?:['’\-]\p{L}+)*/gu

function stripIllustrations(t) {
  let out = '', i = 0
  for (;;) {
    const j = t.indexOf('[Illustration', i)
    if (j < 0) return out + t.slice(i)
    out += t.slice(i, j)
    let d = 0, k = j
    for (; k < t.length; k++) { const c = t[k]; if (c === '[') d++; else if (c === ']' && --d === 0) break }
    const m = t.slice(j, k + 1).match(/^[ \t]*(chapter[ \t]+[ivxlc]+\.?)[ \t\]]*$/im)
    out += m ? '\n\n' + m[1] + '\n\n' : '\n\n'
    i = k + 1
  }
}

const norm = s => s.toUpperCase().replace(/[^A-Z ]/g, '').replace(/\s+/g, ' ').trim()
const titleLike = p => p.length <= 90 && p.split('\n').length <= 3 && /[A-Z]{3}/.test(p) && !/[a-z]/.test(p.replace(/continued/i, ''))

export function parseBook(raw) {
  const t = stripIllustrations(raw.replace(/\r\n?/g, '\n')).replace(/_/g, '')
  const blocks = t.split(/\n[ \t]*\n+/).map(b => b.split('\n').map(l => l.trim()).filter(Boolean).join('\n')).filter(Boolean)
  const paras = [], heads = []
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i], lines = b.split('\n'), first = lines[0]
    const rm = first.match(ROMAN_HEAD), nm = lines.length === 1 && first.match(NAMED_HEAD)
    if (rm || nm) {
      let title = lines.slice(1).join(' ')
      let text = b.replace(/\n/g, ' ')
      if (!title && rm && i + 1 < blocks.length && titleLike(blocks[i + 1])) { title = blocks[++i].replace(/\n/g, ' '); text += ' ' + title }
      const num = rm ? (rm[1] || rm[2]).toUpperCase() : ''
      if (!title) title = nm ? nm[1] : 'Chapter ' + num
      title = title.replace(/\.$/, '').replace(/—continued/i, ' (cont.)')
      heads.push({ title, num, para: paras.length })
      paras.push({ text, head: true })
      continue
    }
    const cur = heads[heads.length - 1]
    const listy = lines.filter(l => /\s\d+\.?$|,\s*\d+\.?$/.test(l)).length >= Math.max(1, lines.length * 0.6)
    const echo = listy || cur && lines.length <= 2 && !/[a-z]/.test(b) && norm(b) === norm(cur.title)
    paras.push({ text: b.replace(/\n/g, ' '), head: echo })
  }
  for (let i = 0; i < heads.length; i++)
    for (let j = i + 1; j < heads.length; j++)
      if (norm(heads[i].title) === norm(heads[j].title)) { heads[i].title = 'CONTENTS'; break }
  return { paras, heads }
}

export function tokenize(book) {
  const { paras } = book
  const tokStr = [], tokPara = [], tokSent = [], sentStart = [], paraTok = new Int32Array(paras.length + 1)
  const termId = new Map(), termStr = [], capNon = [], lowNon = []
  const occT = [], occK = [], occCounted = []
  let sent = -1
  for (let p = 0; p < paras.length; p++) {
    paraTok[p] = tokStr.length
    const ws = paras[p].text.split(/\s+/)
    let fresh = true
    for (let w = 0; w < ws.length; w++) {
      const s = ws[w]; if (!s) continue
      if (fresh) { sent++; sentStart.push(tokStr.length); fresh = false; var initial = true }
      const k = tokStr.length
      tokStr.push(s); tokPara.push(p); tokSent.push(sent)
      TERM.lastIndex = 0
      let m
      while ((m = TERM.exec(s))) {
        const raw = m[0]
        let term = raw.toLowerCase().replace(/['’]s$/, '').replace(/['’]$/, '')
        if (term.length < 2) { initial = false; continue }
        if (/^[IVXLC]+$/.test(raw) && raw.length <= 6) { initial = false; continue }
        let id = termId.get(term)
        if (id === undefined) { id = termStr.length; termId.set(term, id); termStr.push(term); capNon.push(0); lowNon.push(0) }
        if (!initial && !paras[p].head) {
          const c = raw[0]
          if (c !== c.toLowerCase()) { if (raw !== raw.toUpperCase() || raw.length === 1) capNon[id]++ } else lowNon[id]++
        }
        initial = false
        occT.push(id); occK.push(k); occCounted.push(paras[p].head ? 0 : 1)
      }
      if (SENT_END.test(s) && !ABBR.test(s)) fresh = true
    }
  }
  paraTok[paras.length] = tokStr.length
  sentStart.push(tokStr.length)
  return { tokStr, tokPara: Int32Array.from(tokPara), tokSent: Int32Array.from(tokSent), sentStart: Int32Array.from(sentStart), paraTok, termId, termStr, capNon, lowNon, occT: Int32Array.from(occT), occK: Int32Array.from(occK), occCounted: Uint8Array.from(occCounted) }
}

export function sectionize(book, tok, slices = 12) {
  const { paras, heads } = book
  let bounds = []
  const wordsIn = (a, b) => tok.paraTok[b] - tok.paraTok[a]
  if (heads.length >= 3) {
    if (heads[0].para > 0) bounds.push({ title: '', num: '', para: 0 })
    for (const h of heads) bounds.push({ title: h.title, num: h.num, para: h.para })
    if (bounds[0].title === '' && wordsIn(0, bounds[1].para) < 400) bounds.shift(), bounds[0].para = 0
    bounds.mode = 'headings'
  } else {
    const total = tok.tokStr.length
    let p = 0
    for (let s = 0; s < slices; s++) {
      bounds.push({ title: `${s + 1}/${slices}`, num: '', para: p })
      const target = Math.round(total * (s + 1) / slices)
      while (p < paras.length && tok.paraTok[p] < target) p++
    }
    bounds = bounds.filter((b, i) => i === 0 || b.para > bounds[i - 1].para)
    bounds.mode = 'slices'
  }
  const S = bounds.length
  const secOfPara = new Int32Array(paras.length)
  for (let s = 0; s < S; s++) { const end = s + 1 < S ? bounds[s + 1].para : paras.length; for (let p = bounds[s].para; p < end; p++) secOfPara[p] = s }
  return { sections: bounds.map((b, s) => ({ ...b, endPara: s + 1 < S ? bounds[s + 1].para : paras.length })), secOfPara, mode: bounds.mode }
}

export function analyze(raw, opt = {}) {
  const o = { topN: 100, minChap: 3, minBurst: 15, k: 4, names: 2, nBurst: 40, ...opt }
  const t0 = performance.now()
  const book = parseBook(raw)
  const tok = tokenize(book)
  const sec = sectionize(book, tok)
  const t1 = performance.now()
  const S = sec.sections.length, T = tok.termStr.length
  const cnt = new Int32Array(T * S), total = new Int32Array(T), secLen = new Float64Array(S)
  const occStart = new Int32Array(T + 1)
  for (let i = 0; i < tok.occT.length; i++) occStart[tok.occT[i] + 1]++
  for (let i = 0; i < T; i++) occStart[i + 1] += occStart[i]
  const fill = occStart.slice(0, T), occ = new Int32Array(tok.occT.length)
  for (let i = 0; i < tok.occT.length; i++) {
    const id = tok.occT[i], k = tok.occK[i]
    occ[fill[id]++] = k
    if (!tok.occCounted[i]) continue
    const s = sec.secOfPara[tok.tokPara[k]]
    cnt[id * S + s]++; total[id]++; secLen[s]++
  }
  const N = secLen.reduce((a, b) => a + b, 0)
  const byFreq = Array.from({ length: T }, (_, i) => i).sort((a, b) => total[b] - total[a])
  const stop = new Uint8Array(T)
  for (let i = 0; i < Math.min(o.topN, T); i++) stop[byFreq[i]] = 1
  const isName = new Uint8Array(T)
  for (let i = 0; i < T; i++) { const c = tok.capNon[i], l = tok.lowNon[i]; if (c >= 2 && c >= 0.9 * (c + l)) isName[i] = 1 }
  const df = new Int32Array(T)
  for (let i = 0; i < T; i++) for (let s = 0; s < S; s++) if (cnt[i * S + s]) df[i]++

  const pick = (s, score) => {
    const common = [], names = []
    for (let i = 0; i < T; i++) {
      const a = cnt[i * S + s]
      if (a < o.minChap || stop[i] || tok.termStr[i].length < 3) continue
      const v = score(i, a, s)
      if (v > 0) (isName[i] ? names : common).push([v, i])
    }
    common.sort((x, y) => y[0] - x[0]); names.sort((x, y) => y[0] - x[0])
    return { common: common.slice(0, o.k).map(x => x[1]), names: names.slice(0, o.names).map(x => x[1]), commonScores: common.slice(0, o.k).map(x => x[0]) }
  }
  const g2 = (i, a, s) => {
    const c = secLen[s], b = total[i] - a, d = N - c
    if (a / c <= b / d) return 0
    const E1 = c * (a + b) / N, E2 = d * (a + b) / N
    return 2 * (a * Math.log(a / E1) + (b > 0 ? b * Math.log(b / E2) : 0))
  }
  const tfidf = (i, a, s) => (a / secLen[s]) * Math.log(S / df[i])
  const keys = { g2: [], tfidf: [] }
  for (let s = 0; s < S; s++) { keys.g2.push(pick(s, g2)); keys.tfidf.push(pick(s, tfidf)) }

  const share = Array.from(secLen, x => x / N)
  const minShare = Math.min(...share)
  const dp = new Float32Array(T)
  for (let i = 0; i < T; i++) {
    if (!total[i]) continue
    let d = 0
    for (let s = 0; s < S; s++) d += Math.abs(cnt[i * S + s] / total[i] - share[s])
    dp[i] = 0.5 * d / (1 - minShare)
  }
  const cand = []
  for (let i = 0; i < T; i++) if (total[i] >= o.minBurst && !stop[i] && tok.termStr[i].length >= 3) cand.push(i)
  const bursty = [...cand].sort((a, b) => dp[b] * Math.log(total[b]) - dp[a] * Math.log(total[a])).slice(0, o.nBurst)
  const frequent = [...cand].sort((a, b) => total[b] - total[a]).slice(0, o.nBurst)
  const t2 = performance.now()
  return { book, tok, sec, S, T, cnt, total, secLen, occStart, occ, isName, stop, dp, df, keys, bursty, frequent, ms: { parse: t1 - t0, stats: t2 - t1, all: t2 - t0 } }
}

const FONT = '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif'
const TEXTS = ['emerson-essays', 'darwin-origin', 'austen-pride']
const FS = 20, LH = 32, MEASURE = 680, INDENT = 30
const LANE_W = 150, SLOT_H = 64, ROW = 14, K = 4, NAMES = 2
const HEAD_H = ROW + (K + NAMES) * ROW + 8
const MIN_SLOT = 66, CH_GAP = 18, ROW_GAP = 14
const MODES = ['g2', 'tfidf', 'both']

if (typeof document !== 'undefined') boot()

function boot() {
  const q = new URLSearchParams(location.search)
  const cv = document.querySelector('canvas'), ctx = cv.getContext('2d')
  const offBars = document.createElement('canvas'), offHead = document.createElement('canvas'), offLane = document.createElement('canvas')
  const mq = matchMedia('(prefers-color-scheme: dark)')
  let C, W = 0, H = 0, dpr = 1
  let A = null, Lt = null, M = null, textName = null
  let mode = 0, laneMode = 0, lane = [], laneSel = -1
  let term = -1, hover = null, slot = null
  let view = 'map', trans = null, read = { y: 0, target: 0, sent: -1 }
  let pointer = { x: -1, y: -1 }, dirty = true, demo = null
  const ft = new Float32Array(1200); let ftN = 0
  const widthCache = new Map()

  const palette = () => mq.matches
    ? { bg: '#141414', ink: '#e4e0d8', mute: 'rgba(228,224,216,0.5)', faint: 'rgba(228,224,216,0.32)', bar: 'rgba(228,224,216,0.5)', acc: '#ff8a4c', accSoft: 'rgba(255,138,76,0.16)', name: '#86b6ff', panel: 'rgba(20,20,20,0.94)' }
    : { bg: '#f7f5f0', ink: '#1f1d1a', mute: 'rgba(31,29,26,0.55)', faint: 'rgba(31,29,26,0.36)', bar: 'rgba(31,29,26,0.5)', acc: '#d4441c', accSoft: 'rgba(212,68,28,0.13)', name: '#2d66b3', panel: 'rgba(247,245,240,0.95)' }

  const clock = () => demo ? demo.vt : performance.now()

  function measure(s) {
    let w = widthCache.get(s)
    if (w === undefined) { w = ctx.measureText(s).width; widthCache.set(s, w) }
    return w
  }

  function layoutText() {
    ctx.font = `${FS}px ${FONT}`
    widthCache.clear()
    const { tok, book } = A, n = tok.tokStr.length
    const tokX = new Float32Array(n), tokW = new Float32Array(n), tokLine = new Int32Array(n)
    const lineTok = [0], lineHead = []
    const sp = measure(' ')
    let x = 0, line = 0
    for (let p = 0; p < book.paras.length; p++) {
      const a = tok.paraTok[p], b = tok.paraTok[p + 1]
      if (a === b) continue
      const head = book.paras[p].head
      if (a > 0) { line++; lineTok.push(a) }
      lineHead[line] = head ? 1 : 0
      x = head ? 0 : INDENT
      let ls = a
      const centre = (from, to) => { if (!head) return; const last = to - 1, off = (MEASURE - (tokX[last] + tokW[last])) / 2; for (let k = from; k < to; k++) tokX[k] += off }
      for (let k = a; k < b; k++) {
        const w = measure(tok.tokStr[k])
        if (x > 0 && x + w > MEASURE && k > ls) { centre(ls, k); line++; lineTok.push(k); lineHead[line] = head ? 1 : 0; x = 0; ls = k }
        tokX[k] = x; tokW[k] = w; tokLine[k] = line; x += w + sp
      }
      centre(ls, b)
    }
    lineTok.push(n)
    const nLines = line + 1
    const secLine = new Int32Array(A.S + 1)
    for (let s = 0; s < A.S; s++) secLine[s] = tokLine[tok.paraTok[A.sec.sections[s].para]]
    secLine[A.S] = nLines
    Lt = { tokX, tokW, tokLine, lineTok: Int32Array.from(lineTok), lineHead: Uint8Array.from(lineHead), nLines, secLine }
  }

  function fitMap() {
    const area = { x: 26, y: 20, w: W - 26 - LANE_W - 40, h: H - 20 - SLOT_H }
    const S = A.S, lines = []
    for (let s = 0; s < S; s++) lines.push(Lt.secLine[s + 1] - Lt.secLine[s])
    const plan = (s, R) => {
      const rowH = area.h / R, L = Math.floor((rowH - HEAD_H - ROW_GAP) / (LH * s))
      if (L < 6) return null
      const colW = MEASURE * s, cg = Math.max(2, colW * 0.22)
      const out = []
      let x = 0, row = 0
      for (let i = 0; i < S; i++) {
        const cols = Math.ceil(lines[i] / L), bw = cols * colW + (cols - 1) * cg, w = Math.max(MIN_SLOT, bw)
        if (x > 0 && x + w > area.w) { row++; x = 0 }
        if (row >= R || w > area.w) return null
        out.push({ x, row, w, cols })
        x += w + CH_GAP
      }
      return { s, R, L, colW, cg, rowH, slots: out }
    }
    let best = null
    for (let R = 1; R <= 8; R++) {
      let lo = 0.002, hi = 0.3, got = null
      for (let it = 0; it < 30; it++) { const mid = (lo + hi) / 2, p = plan(mid, R); if (p) { got = p; lo = mid } else hi = mid }
      if (got && (!best || got.s > best.s * 1.02)) best = got
    }
    const { s, L, colW, cg, rowH, slots } = best
    const p = LH * s
    const lineMX = new Float32Array(Lt.nLines), lineMY = new Float32Array(Lt.nLines)
    const cols = []
    const secs = slots.map((sl, i) => {
      const x = area.x + sl.x, y = area.y + sl.row * rowH, barsY = y + HEAD_H
      for (let c = 0; c < sl.cols; c++) {
        const l0 = Lt.secLine[i] + c * L, l1 = Math.min(Lt.secLine[i + 1], l0 + L), cx = x + c * (colW + cg)
        cols.push({ x: cx, y: barsY, l0, l1, sec: i })
        for (let l = l0; l < l1; l++) { lineMX[l] = cx; lineMY[l] = barsY + (l - l0) * p }
      }
      return { x, y, w: sl.w, barsY, barsW: sl.cols * colW + (sl.cols - 1) * cg }
    })
    M = { s, p, colW, cg, L, area, lineMX, lineMY, cols, secs, keyRects: [] }
  }

  function sizeOff(c) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H); return g }

  function drawBars() {
    const g = sizeOff(offBars), { s, p, lineMX, lineMY } = M, { tokX, tokW, lineTok } = Lt
    g.fillStyle = C.bar
    const h = Math.max(0.5, p * 0.62)
    for (let l = 0; l < Lt.nLines; l++) {
      const a = lineTok[l], b = lineTok[l + 1] - 1
      if (b < a) continue
      g.fillRect(lineMX[l] + tokX[a] * s, lineMY[l], (tokX[b] + tokW[b] - tokX[a]) * s, h)
    }
  }

  const fit = (g, str, w) => {
    if (g.measureText(str).width <= w) return str
    let lo = 0, hi = str.length
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (g.measureText(str.slice(0, m) + '…').width <= w) lo = m; else hi = m - 1 }
    return str.slice(0, lo) + '…'
  }
  const shortTitle = sec => /^Chapter [IVXLC]+$/.test(sec.title) ? sec.num : (sec.num ? sec.num + ' · ' : '') + (sec.title || '·')

  function drawHeads() {
    const g = sizeOff(offHead), rects = []
    g.textBaseline = 'alphabetic'
    const list = (sec, keys, x, y0, w) => {
      let y = y0
      const words = [...keys.common.map(t => [t, 0]), ...keys.names.map(t => [t, 1])]
      for (let r = 0; r < K + NAMES; r++) {
        const it = r < keys.common.length ? words[r] : (r >= K && r - K < keys.names.length ? words[keys.common.length + r - K] : null)
        if (it) {
          g.font = `${it[1] ? 'italic ' : ''}12px ${FONT}`
          g.fillStyle = it[1] ? C.name : C.ink
          const str = fit(g, A.tok.termStr[it[0]], w)
          g.fillText(str, x, y + 11)
          rects.push({ x, y, w: Math.min(w, g.measureText(str).width) + 2, h: ROW, term: it[0], sec, str, name: it[1] })
        }
        y += ROW
      }
    }
    A.sec.sections.forEach((sec, i) => {
      const m = M.secs[i]
      g.font = `10px ${FONT}`; g.fillStyle = C.mute
      g.fillText(fit(g, shortTitle(sec).toUpperCase(), m.w), m.x, m.y + 10)
      rects.push({ x: m.x, y: m.y, w: m.w, h: ROW, title: i })
      if (mode === 2) {
        list(i, A.keys.g2[i], m.x, m.y + ROW, m.w)
        g.fillStyle = C.panel; g.fillRect(m.x - 3, m.barsY - 2, m.w + 6, (K + NAMES) * ROW + 8)
        g.fillStyle = C.faint; g.fillRect(m.x, m.barsY - 2, Math.min(m.w, 24), 1)
        list(i, A.keys.tfidf[i], m.x, m.barsY + 2, m.w)
      } else list(i, A.keys[MODES[mode]][i], m.x, m.y + ROW, m.w)
    })
    M.keyRects = rects
  }

  function drawLane() {
    const g = sizeOff(offLane)
    lane = laneMode ? A.frequent : A.bursty
    const x = W - LANE_W - 18, y0 = M.area.y + 14, rh = Math.min(19, (M.area.h - 18) / lane.length)
    M.lane = { x, y0, rh, w: LANE_W }
    g.font = `10px ${FONT}`; g.fillStyle = C.faint
    g.fillText(laneMode ? 'FREQUENT' : 'CONCENTRATED', x, M.area.y + 6)
    const S = A.S, sw = 46, cw = sw / S
    lane.forEach((t, r) => {
      const y = y0 + r * rh
      g.font = `${A.isName[t] ? 'italic ' : ''}12px ${FONT}`
      g.fillStyle = A.isName[t] ? C.name : C.ink
      g.fillText(fit(g, A.tok.termStr[t], LANE_W - sw - 8), x, y + rh * 0.5 + 4)
      let mx = 0
      for (let s = 0; s < S; s++) mx = Math.max(mx, A.cnt[t * S + s] / A.secLen[s])
      g.fillStyle = C.bar
      for (let s = 0; s < S; s++) {
        const v = A.cnt[t * S + s] / A.secLen[s] / mx
        if (v > 0) { const bh = Math.max(1, v * (rh - 7)); g.fillRect(x + LANE_W - sw + s * cw, y + rh - 3 - bh, Math.max(0.6, cw - 0.4), bh) }
      }
    })
  }

  function rebuild() {
    W = innerWidth; H = innerHeight; dpr = Math.min(2, devicePixelRatio || 1)
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); cv.style.width = W + 'px'; cv.style.height = H + 'px'
    C = palette()
    if (!A) return
    fitMap(); drawBars(); drawHeads(); drawLane()
    slot = null; refreshSlot(); dirty = true
  }

  async function load(name) {
    textName = name
    const raw = await (await fetch(`../texts/${name}.txt`)).text()
    if (textName !== name) return
    const t0 = performance.now()
    A = analyze(raw)
    const t1 = performance.now()
    W = innerWidth; H = innerHeight
    layoutText()
    const t2 = performance.now()
    window.__lab.timing = { analysis: +(t1 - t0).toFixed(1), parts: A.ms, layout: +(t2 - t1).toFixed(1) }
    term = -1; hover = null; laneSel = -1; view = 'map'; trans = null
    rebuild()
    const t3 = performance.now()
    window.__lab.timing.map = +(t3 - t2).toFixed(1)
    window.__lab.ready = name
    if (demo) demo.start()
  }

  const secOfTok = k => A.sec.secOfPara[A.tok.tokPara[k]]
  function occIn(t, sec) {
    for (let i = A.occStart[t]; i < A.occStart[t + 1]; i++) { const k = A.occ[i]; if (secOfTok(k) === sec && !A.book.paras[A.tok.tokPara[k]].head) return k }
    return A.occ[A.occStart[t]]
  }
  function densest(t) { let b = 0, bv = -1; for (let s = 0; s < A.S; s++) { const v = A.cnt[t * A.S + s]; if (v > bv) { bv = v; b = s } } return b }

  function setTerm(t) { if (t !== term) { term = t; dirty = true } }

  function hitMap(x, y) {
    const { cols, p, s } = M
    for (const c of cols) {
      if (x < c.x - 1 || x > c.x + M.colW + 1 || y < c.y - 1 || y > c.y + (c.l1 - c.l0) * p + 1) continue
      const l = Math.min(c.l1 - 1, Math.max(c.l0, c.l0 + Math.floor((y - c.y) / p)))
      const lx = (x - c.x) / s
      let k = Lt.lineTok[l]
      while (k + 1 < Lt.lineTok[l + 1] && Lt.tokX[k + 1] <= lx) k++
      return k
    }
    return -1
  }
  function nearestOcc(x, y, r) {
    if (term < 0) return -1
    let best = -1, bd = r * r
    const { s, lineMX, lineMY } = M
    for (let i = A.occStart[term]; i < A.occStart[term + 1]; i++) {
      const k = A.occ[i], l = Lt.tokLine[k]
      const dx = lineMX[l] + (Lt.tokX[k] + Lt.tokW[k] / 2) * s - x, dy = lineMY[l] - y, d = dx * dx + dy * dy
      if (d < bd) { bd = d; best = k }
    }
    return best
  }

  function onPointer(x, y) {
    pointer.x = x; pointer.y = y
    if (!A || view !== 'map' || trans) return
    let h = null
    const ln = M.lane
    if (x >= ln.x - 6 && x <= ln.x + ln.w && y >= ln.y0 && y < ln.y0 + lane.length * ln.rh) {
      laneSel = Math.floor((y - ln.y0) / ln.rh); setTerm(lane[laneSel])
      h = { kind: 'tok', tok: occIn(term, densest(term)) }
    }
    if (!h) for (const r of M.keyRects) {
      if (x < r.x || x > r.x + r.w || y < r.y || y > r.y + r.h) continue
      if (r.title !== undefined) h = { kind: 'title', sec: r.title }
      else { setTerm(r.term); laneSel = lane.indexOf(r.term); h = { kind: 'tok', tok: occIn(r.term, r.sec) } }
      break
    }
    if (!h) {
      const near = nearestOcc(x, y, 14)
      const k = near >= 0 ? near : hitMap(x, y)
      if (k >= 0) h = { kind: 'tok', tok: k }
    }
    const a = M.area
    if (!h && x >= a.x && x <= a.x + a.w && y >= a.y && y <= a.y + a.h) return
    if (h || hover) { hover = h; refreshSlot(); dirty = true }
  }

  function refreshSlot() {
    if (!hover || !A) { slot = null; return }
    if (hover.kind === 'title') { const sec = A.sec.sections[hover.sec]; slot = { items: [{ str: (sec.num && !/^Chapter/.test(sec.title) ? sec.num + '. ' : '') + (sec.title || 'front matter'), x: 0, mark: 0 }] }; return }
    const k = hover.tok, sn = A.tok.tokSent[k], a = A.tok.sentStart[sn], b = A.tok.sentStart[sn + 1]
    ctx.font = `16px ${FONT}`
    const sp = ctx.measureText(' ').width, maxW = M.area.w
    const ws = []
    for (let i = a; i < b; i++) ws.push(ctx.measureText(A.tok.tokStr[i]).width)
    let lo = k, hi = k, wsum = ws[k - a]
    while (lo > a || hi < b - 1) {
      let grew = false
      if (hi < b - 1 && wsum + sp + ws[hi + 1 - a] < maxW) { hi++; wsum += sp + ws[hi - a]; grew = true }
      if (lo > a && wsum + sp + ws[lo - 1 - a] < maxW - 30) { lo--; wsum += sp + ws[lo - a]; grew = true }
      if (!grew) break
    }
    const items = []
    let x = 0
    if (lo > a) { items.push({ str: '…', x, mark: 0 }); x += ctx.measureText('… ').width }
    const isT = i => { if (term < 0) return false; TERM.lastIndex = 0; let m; while ((m = TERM.exec(A.tok.tokStr[i]))) { if (A.tok.termId.get(m[0].toLowerCase().replace(/['’]s$/, '').replace(/['’]$/, '')) === term) return true } return false }
    for (let i = lo; i <= hi; i++) { items.push({ str: A.tok.tokStr[i], x, mark: isT(i) ? 1 : 0 }); x += ws[i - a] + sp }
    if (hi < b - 1) items.push({ str: '…', x, mark: 0 })
    slot = { items, tok: k, sent: sn }
  }

  function openRead(k) {
    if (k < 0) return
    const sn = A.tok.tokSent[k], l = Lt.tokLine[A.tok.sentStart[sn]]
    read.sent = sn; read.y = read.target = l * LH + LH / 2
    const ml = Lt.tokLine[k]
    trans = { t0: clock(), dir: 1, px: M.lineMX[ml] + Lt.tokX[k] * M.s, py: M.lineMY[ml] }
    view = 'read'; dirty = true
  }
  function closeRead() {
    if (view !== 'read') return
    const l = Math.max(0, Math.min(Lt.nLines - 1, Math.round((read.y - LH / 2) / LH)))
    trans = { t0: clock(), dir: -1, px: M.lineMX[l] + M.colW / 2, py: M.lineMY[l] }
    view = 'map'; dirty = true
  }

  function laneStep(d) {
    if (!lane.length) return
    laneSel = laneSel < 0 ? (d > 0 ? 0 : lane.length - 1) : Math.max(0, Math.min(lane.length - 1, laneSel + d))
    setTerm(lane[laneSel])
    hover = { kind: 'tok', tok: occIn(term, densest(term)) }; refreshSlot()
  }

  function onKey(e) {
    if (e.metaKey || e.ctrlKey || e.altKey) return
    const k = e.key
    if (k >= '1' && k <= '3') { load(TEXTS[+k - 1]); return }
    if (!A) return
    if (view === 'read') {
      if (k === 'z' || k === 'Escape') closeRead()
      else if (k === 'j' || k === 'ArrowDown') read.target += LH * 3
      else if (k === 'k' || k === 'ArrowUp') read.target -= LH * 3
      else if (k === ' ' || k === 'PageDown') read.target += H * 0.8
      else if (k === 'PageUp') read.target -= H * 0.8
      else return
      read.target = Math.max(0, Math.min(Lt.nLines * LH, read.target)); dirty = true; e.preventDefault?.(); return
    }
    if (k === 'ArrowDown' || k === 'j') laneStep(1)
    else if (k === 'ArrowUp' || k === 'k') laneStep(-1)
    else if (k === 'Enter') { if (hover?.kind === 'tok') openRead(hover.tok) }
    else if (k === 't') { mode = (mode + 1) % 3; drawHeads() }
    else if (k === 'f') { laneMode ^= 1; drawLane(); laneSel = term >= 0 ? lane.indexOf(term) : -1 }
    else if (k === 'Escape') { term = -1; laneSel = -1; hover = null; slot = null }
    else return
    dirty = true; e.preventDefault?.()
  }

  const ease = t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2

  function drawMapLayer(g, alpha) {
    g.globalAlpha = alpha * (term >= 0 ? 0.42 : 1)
    g.drawImage(offBars, 0, 0, W, H)
    g.globalAlpha = alpha
    if (term >= 0) {
      const { s, p, lineMX, lineMY } = M, { tokX, tokW, tokLine } = Lt
      g.fillStyle = C.acc
      const h = Math.max(2, p * 1.2), mw = 2.5
      for (let i = A.occStart[term]; i < A.occStart[term + 1]; i++) {
        const k = A.occ[i], l = tokLine[k], w = tokW[k] * s + 1
        g.fillRect(lineMX[l] + tokX[k] * s - 0.5, lineMY[l] - (h - p * 0.62) / 2, w > mw ? w : mw, h)
      }
    }
    g.drawImage(offHead, 0, 0, W, H)
    g.drawImage(offLane, 0, 0, W, H)
    if (term >= 0) {
      g.fillStyle = C.acc
      for (const r of M.keyRects) if (r.term === term) { g.fillRect(r.x, r.y + r.h - 1, r.w - 2, 1.2) }
      if (laneSel >= 0) { const ln = M.lane; g.fillRect(ln.x - 8, ln.y0 + laneSel * ln.rh + 3, 2, ln.rh - 6) }
    }
    if (slot) {
      g.font = `16px ${FONT}`
      const x0 = M.area.x, y = H - SLOT_H / 2 + 6
      for (const it of slot.items) { g.fillStyle = it.mark ? C.acc : C.ink; g.fillText(it.str, x0 + it.x, y) }
    }
    g.globalAlpha = 1
  }

  function drawReadLayer(g, alpha) {
    g.globalAlpha = alpha
    const x0 = Math.round((W - MEASURE) / 2), top = read.y - H / 2
    const l0 = Math.max(0, Math.floor(top / LH) - 1), l1 = Math.min(Lt.nLines, Math.ceil((top + H) / LH) + 1)
    const { tokX, tokW, lineTok, lineHead } = Lt, ts = A.tok
    g.font = `${FS}px ${FONT}`
    for (let l = l0; l < l1; l++) {
      const y = l * LH - top
      const a = lineTok[l], b = lineTok[l + 1]
      if (read.sent >= 0) {
        let sa = -1, sb = -1
        for (let k = a; k < b; k++) if (ts.tokSent[k] === read.sent) { if (sa < 0) sa = k; sb = k }
        if (sa >= 0) { g.fillStyle = C.accSoft; g.fillRect(x0 + tokX[sa] - 4, y + 4, tokX[sb] + tokW[sb] - tokX[sa] + 8, LH - 6) }
      }
      for (let k = a; k < b; k++) {
        g.fillStyle = lineHead[l] ? C.mute : (term >= 0 && tokHasTerm(k) ? C.acc : C.ink)
        g.fillText(ts.tokStr[k], x0 + tokX[k], y + LH * 0.68)
      }
    }
    g.globalAlpha = 1
  }
  function tokHasTerm(k) {
    let lo = A.occStart[term], hi = A.occStart[term + 1] - 1
    while (lo <= hi) { const m = (lo + hi) >> 1, v = A.occ[m]; if (v === k) return true; if (v < k) lo = m + 1; else hi = m - 1 }
    return false
  }

  function frame() {
    requestAnimationFrame(frame)
    if (demo) demo.tick()
    const now = clock()
    if (view === 'read' && Math.abs(read.target - read.y) > 0.3) { read.y += (read.target - read.y) * 0.22; dirty = true }
    if (!dirty && !trans) return
    const t0 = performance.now()
    dirty = false
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.fillStyle = C.bg; ctx.fillRect(0, 0, W, H)
    if (!A || !M) return
    if (trans) {
      let u = Math.min(1, (now - trans.t0) / 340)
      const e = ease(trans.dir > 0 ? u : 1 - u)
      const sc = 1 + 5 * e
      ctx.setTransform(dpr * sc, 0, 0, dpr * sc, dpr * trans.px * (1 - sc), dpr * trans.py * (1 - sc))
      drawMapLayer(ctx, 1 - e)
      const rs = 0.94 + 0.06 * e
      ctx.setTransform(dpr * rs, 0, 0, dpr * rs, dpr * W / 2 * (1 - rs), dpr * H / 2 * (1 - rs))
      drawReadLayer(ctx, e)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      if (u >= 1) trans = null
    } else if (view === 'map') drawMapLayer(ctx, 1)
    else drawReadLayer(ctx, 1)
    ctx.font = `11px ${FONT}`; ctx.fillStyle = C.faint
    const leg = view === 'read' ? ['j k scroll', 'z map'] : ['hover a word · ↑ ↓ skim · click read', `t ${['G²', 'tf-idf', 'both'][mode]} · f list · 1 2 3 text`]
    ctx.textAlign = 'right'
    ctx.fillText(leg[0], W - 18, H - 26); ctx.fillText(leg[1], W - 18, H - 12)
    ctx.textAlign = 'left'
    if (demo && demo.ptr) { ctx.strokeStyle = C.ink; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(demo.ptr.x, demo.ptr.y, 7, 0, Math.PI * 2); ctx.stroke() }
    ft[ftN++ % ft.length] = performance.now() - t0
  }

  function makeDemo(fixed) {
    const tm = (ms, f) => ({ ms, f })
    const keyAt = (sec, row) => { const r = M.keyRects.filter(r => r.sec === sec && r.term !== undefined)[row]; return r ? { x: r.x + Math.min(r.w, 30) / 2, y: r.y + 7 } : { x: 0, y: 0 } }
    const occAt = (n) => { const k = A.occ[A.occStart[term] + n]; const l = Lt.tokLine[k]; return { x: M.lineMX[l] + Lt.tokX[k] * M.s + 1, y: M.lineMY[l] + 0.5, k } }
    const laneAt = i => ({ x: M.lane.x + 20, y: M.lane.y0 + i * M.lane.rh + M.lane.rh / 2 })
    const instinct = () => A.sec.sections.findIndex(s => /INSTINCT/.test(s.title))
    let mid = 0
    const steps = [
      tm(600, d => d.move(keyAt(instinct(), 0))),
      tm(1500, d => { const o = occAt(Math.floor((A.occStart[term + 1] - A.occStart[term]) * 0.3)); d.move(o) }),
      tm(2300, d => d.move(laneAt(0))),
      ...Array.from({ length: 12 }, (_, i) => tm(2600 + i * 230, d => d.move(laneAt(i + 1)))),
      tm(5600, d => { const o = occAt(Math.floor((A.occStart[term + 1] - A.occStart[term]) / 2)); mid = o.k; d.move(o) }),
      tm(6100, () => openRead(hover?.kind === 'tok' ? hover.tok : mid)),
      tm(7600, () => closeRead()),
    ]
    const d = {
      vt: 0, ptr: null, i: 0, base: 0,
      move(p) { d.ptr = p; onPointer(p.x, p.y) },
      start() { d.base = performance.now(); d.i = 0; if (fixed !== null) d.seek(fixed) },
      seek(t) { d.vt = t; while (d.i < steps.length && steps[d.i].ms <= t) { d.vt = steps[d.i].ms; steps[d.i++].f(d) } d.vt = t; if (view === 'read') read.y = read.target; dirty = true },
      tick() { if (fixed === null && A) d.seek(Math.min(8600, performance.now() - d.base)) },
    }
    return d
  }

  window.__lab = {
    frameTimes: () => Array.from(ft.slice(0, Math.min(ftN, ft.length))),
    resetFrames: () => { ftN = 0 },
    key: k => onKey({ key: k }),
    move: (x, y) => onPointer(x, y),
    seek: t => demo && demo.seek(t),
    state: () => ({ slot: slot && slot.items.length, hover: hover && hover.kind, term: term >= 0 ? A.tok.termStr[term] : null, mode: MODES[mode], view, S: A?.S, sectionMode: A?.sec.mode, map: M && { s: M.s, rows: Math.max(...M.secs.map(s => s.y)), p: M.p } }),
    analyze: () => A,
    lane: () => lane.map(t => A.tok.termStr[t]),
    geom: () => ({ keys: M.keyRects.filter(r => r.term !== undefined).map(r => ({ x: r.x, y: r.y, w: r.w, sec: r.sec, str: r.str })), lane: M.lane, cols: M.cols.length }),
  }
  if (q.get('demo') === '1' || q.has('frame')) demo = makeDemo(q.has('frame') ? +q.get('frame') * 1000 / 30 : null)

  addEventListener('resize', rebuild)
  mq.addEventListener('change', rebuild)
  addEventListener('keydown', onKey)
  cv.addEventListener('pointermove', e => onPointer(e.clientX, e.clientY))
  cv.addEventListener('pointerleave', () => { if (view === 'map') { hover = null; slot = null; dirty = true } })
  cv.addEventListener('click', e => { if (view === 'map' && !trans) { onPointer(e.clientX, e.clientY); if (hover?.kind === 'tok') openRead(hover.tok) } })
  cv.addEventListener('wheel', e => { if (view === 'read') { read.target = Math.max(0, Math.min(Lt.nLines * LH, read.target + e.deltaY)); dirty = true; e.preventDefault() } }, { passive: false })
  rebuild()
  requestAnimationFrame(frame)
  const name = q.get('text')
  load(TEXTS.includes(name) ? name : 'darwin-origin')
}
