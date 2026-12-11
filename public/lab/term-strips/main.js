const cvs = document.getElementById('c')
const ctx = cvs.getContext('2d')
const P = new URLSearchParams(location.search)
const TEXTS = ['emerson-essays', 'darwin-origin', 'austen-pride']
const DEFAULTS = {
  'emerson-essays': ['nature', 'soul', 'society'],
  'darwin-origin': ['selection', 'variation', 'species'],
  'austen-pride': ['pride', 'darcy', 'elizabeth'],
}
const SERIF = '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif'
const FONT = '20px ' + SERIF
const SMALL = '11px ui-sans-serif, -apple-system, "Helvetica Neue", sans-serif'
const MEASURE = 680, LH = 32, PGAP = 12, HGAP = 44, BASE = 23, RULEGAP = 34
const MAXTERMS = 6
const VIRTUAL = P.has('virtual')
const DEMO = P.get('demo') === '1'

const INK_L = ['#c2412d', '#2a62c9', '#1d8456', '#9a3db5', '#a87808', '#0f7f8c']
const INK_D = ['#ff8a73', '#7aa8ff', '#5ad497', '#d892f2', '#eac35a', '#57cbd8']

let W = 0, H = 0, DPR = 1
let C = null
const dark = matchMedia('(prefers-color-scheme: dark)')
function rgba(hex, a) {
  const n = parseInt(hex.slice(1), 16)
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`
}
function setTheme() {
  const d = dark.matches
  const fg = d ? '#e9e4d8' : '#1d1b18'
  const ink = d ? INK_D : INK_L
  C = {
    bg: d ? '#151413' : '#f5f2ea',
    fg,
    fgDim: rgba(fg, d ? 0.42 : 0.46),
    faint: rgba(fg, 0.14),
    rule: rgba(fg, 0.22),
    panel: rgba(fg, d ? 0.06 : 0.045),
    card: rgba(fg, d ? 0.09 : 0.065),
    legend: rgba(fg, 0.38),
    read: rgba(fg, 0.85),
    ink,
    inkDim: ink.map(h => rgba(h, d ? 0.62 : 0.6)),
  }
  stripsDirty = true
  dirty = true
}

// ---------- book ----------
let B = null
const widthCache = new Map()
let SPACE = 5
const ABBR = /^(Mr|Mrs|Messrs|Dr|St|Mme|Mlle|Col|Capt|Gen|Rev|Prof|viz|cf|vol|pp?|No|i\.e|e\.g|[A-Z])\.$/
function norm(t) {
  t = t.toLowerCase()
  t = t.replace(/^[^a-z0-9À-ɏ]+/, '').replace(/[^a-z0-9À-ɏ]+$/, '')
  return t.replace(/['’]s$/, '')
}
function parse(raw) {
  const paras = raw.replace(/\r/g, '').split(/\n[ \t]*\n+/)
  const words = [], glue = [], normIds = [], wordSent = [], wordPara = []
  const sentStart = [], sentEnd = [], paraStart = [], paraEnd = [], paraHead = [], cands = []
  const vocabMap = new Map(), vocab = []
  for (const para of paras) {
    const t = para.replace(/_/g, '').replace(/\s+/g, ' ').trim()
    if (!t) continue
    const p = paraStart.length
    const head = /^\[?chapter\s+[ivxlc\d]+/i.test(t) || (t.length <= 80 && /[A-Z]{3}/.test(t) && !/[a-z]/.test(t))
    const toks = []
    const gl = []
    for (const tok of t.split(' ')) {
      const parts = tok.split(/(?<=—)(?=.)/)
      for (let i = 0; i < parts.length; i++) { toks.push(parts[i]); gl.push(i > 0 ? 1 : 0) }
    }
    paraStart.push(words.length)
    paraHead.push(head ? 1 : 0)
    if (head) cands.push(words.length)
    let s0 = words.length
    for (let i = 0; i < toks.length; i++) {
      const tok = toks[i]
      const n = norm(tok)
      let id = vocabMap.get(n)
      if (id === undefined) { id = vocab.length; vocab.push(n); vocabMap.set(n, id) }
      words.push(tok); glue.push(gl[i]); normIds.push(id)
      wordSent.push(sentStart.length); wordPara.push(p)
      const last = i === toks.length - 1
      const end = last || (!head && /[.!?][’”"')\]_]*$/.test(tok) && !ABBR.test(tok.replace(/^[“"‘'(\[_]+/, '')) && /^[“"‘'(\[_]*[A-Z0-9]/.test(toks[i + 1]))
      if (end) { sentStart.push(s0); sentEnd.push(words.length); s0 = words.length }
    }
    paraEnd.push(words.length)
  }
  const N = words.length
  const gap = N * 0.012
  const chapters = []
  let next = Infinity
  for (let i = cands.length - 1; i >= 0; i--) {
    if (next - cands[i] >= gap) { chapters.unshift(cands[i]); next = cands[i] }
  }
  const sentPara = new Int32Array(sentStart.length)
  for (let s = 0; s < sentStart.length; s++) sentPara[s] = wordPara[sentStart[s]]
  return {
    N, words, glue: Uint8Array.from(glue), norm: Int32Array.from(normIds), vocab,
    wordSent: Int32Array.from(wordSent), wordPara: Int32Array.from(wordPara),
    sentStart: Int32Array.from(sentStart), sentEnd: Int32Array.from(sentEnd), sentPara,
    paraStart: Int32Array.from(paraStart), paraEnd: Int32Array.from(paraEnd), paraHead: Uint8Array.from(paraHead),
    chapters: Int32Array.from(chapters),
  }
}
function wordWidth(s) {
  let w = widthCache.get(s)
  if (w === undefined) { w = ctx.measureText(s).width; widthCache.set(s, w) }
  return w
}

// A layout: a sequence of book words broken into lines, grouped into units (sentences, or gathered blocks).
function buildLayout(blocks, gathered) {
  ctx.font = FONT
  SPACE = ctx.measureText(' ').width
  let total = 0
  for (let i = 0; i < blocks.length; i += 2) total += blocks[i + 1] - blocks[i]
  const seq = new Int32Array(total), xs = new Float32Array(total), unitOfPos = new Int32Array(total)
  const nUnits = gathered ? blocks.length / 2 : B.sentStart.length
  const unitTop = new Float32Array(nUnits).fill(-1), unitBot = new Float32Array(nUnits), unitWord = new Int32Array(nUnits)
  const lineY = [], lineA = [], lineB = [], rules = []
  let y = 0, k = 0
  for (let b = 0; b < blocks.length; b += 2) {
    const w0 = blocks[b], w1 = blocks[b + 1]
    const head = !gathered && B.paraHead[B.wordPara[w0]]
    if (gathered && b > 0) { rules.push(y + RULEGAP / 2 - PGAP / 2); y += RULEGAP - PGAP }
    if (head && b > 0) y += HGAP
    let x = 0, la = k
    const flush = (lineEnd) => {
      if (head) { const sh = (MEASURE - lineEnd) / 2; for (let i = la; i < k; i++) xs[i] += sh }
      for (let i = la; i < k; i++) {
        const u = unitOfPos[i]
        if (unitTop[u] < 0) unitTop[u] = y
        unitBot[u] = y + LH
      }
      lineY.push(y); lineA.push(la); lineB.push(k); y += LH; la = k
    }
    for (let w = w0; w < w1; w++) {
      const ww = wordWidth(B.words[w])
      const sp = x > 0 && !B.glue[w] ? SPACE : 0
      if (x > 0 && x + sp + ww > MEASURE) { flush(x); x = 0 }
      else x += sp
      seq[k] = w; xs[k] = x
      const u = gathered ? b / 2 : B.wordSent[w]
      unitOfPos[k] = u
      if (gathered && w === w0) unitWord[u] = w
      k++
      x += ww
    }
    if (k > la) flush(x)
    y += PGAP
  }
  if (!gathered) for (let s = 0; s < nUnits; s++) unitWord[s] = B.sentStart[s]
  return {
    gathered, seq, xs, unitOfPos, unitTop, unitBot, unitWord, nUnits, blocks,
    lineY: Float32Array.from(lineY), lineA: Int32Array.from(lineA), lineB: Int32Array.from(lineB),
    n: lineY.length, rules: Float32Array.from(rules), height: y,
  }
}
function lineAt(L, y) {
  let lo = 0, hi = L.n - 1
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (L.lineY[m] <= y) lo = m; else hi = m - 1 }
  return lo
}
const unitCenter = (L, u) => (L.unitTop[u] + L.unitBot[u]) / 2
function nearestUnit(L, y) {
  const i = lineAt(L, y)
  let best = L.unitOfPos[L.lineA[i]], bd = Infinity
  for (let j = Math.max(0, i - 2); j <= Math.min(L.n - 1, i + 2); j++) {
    for (let k = L.lineA[j]; k < L.lineB[j]; k++) {
      const u = L.unitOfPos[k]
      const d = Math.abs(unitCenter(L, u) - y)
      if (d < bd) { bd = d; best = u }
    }
  }
  return best
}

// ---------- state ----------
let textName = TEXTS.includes(P.get('text')) ? P.get('text') : 'darwin-origin'
let FULL = null, L = null
let focus = 0, cam = 0, camT = 0, free = false, wheelT = 0
let trans = null
let gatherKey = null
const history = []
let terms = []
let units = []
let sel = null
let hover = null
let drag = null
let typing = null
let paraMode = false
let density = false, densWin = 0.02, densFade = 0
let ghosts = []
let stripsDirty = true, dirty = true
let wordSlot = new Int8Array(0)
let colX = 0, rackX = 0, lw = 32, rackEnd = 0
const GAP = 12, PG = 3
let cardTop = 28, cardH = 104, stripTop = 0, stripBot = 0, stripH = 1
let mouse = { x: -1, y: -1 }
let demoPtr = null
let clock = 0

function matchSet(t) {
  const m = new Uint8Array(B.vocab.length)
  if (!t) return m
  const ies = t.endsWith('y') ? t.slice(0, -1) + 'ies' : null
  for (let i = 0; i < B.vocab.length; i++) {
    const s = B.vocab[i]
    if (s === t || s === t + 's' || s === t + 'es' || s === ies) m[i] = 1
  }
  return m
}
function buildTerm(term) {
  const m = matchSet(term.word)
  const occ = []
  const sentMask = new Uint8Array(B.sentStart.length), paraMask = new Uint8Array(B.paraStart.length)
  for (let w = 0; w < B.N; w++) if (m[B.norm[w]]) { occ.push(w); sentMask[B.wordSent[w]] = 1; paraMask[B.wordPara[w]] = 1 }
  term.occ = Int32Array.from(occ)
  term.sentMask = sentMask; term.paraMask = paraMask
  term.countStr = String(occ.length)
  term.fit = 0
}
function newTerm(word, provisional) {
  const used = new Set(terms.map(t => t.slot))
  let slot = 0
  while (used.has(slot)) slot++
  const t = { word, slot, x: rackEnd, tx: rackEnd, flash: 0, provisional, canvas: document.createElement('canvas') }
  buildTerm(t)
  terms.push(t)
  units.push({ terms: [t] })
  refreshSlots()
  stripsDirty = true
  return t
}
function buildMid(a, b) {
  const sents = [], paras = []
  for (let s = 0; s < B.sentStart.length; s++) if (a.sentMask[s] && b.sentMask[s]) sents.push(s)
  for (let p = 0; p < B.paraStart.length; p++) if (a.paraMask[p] && b.paraMask[p]) paras.push(p)
  const sw = Int32Array.from(sents, s => B.sentStart[s]), pw = Int32Array.from(paras, p => B.paraStart[p])
  return {
    sents: Int32Array.from(sents), paras: Int32Array.from(paras), sw, pw,
    nS: String(sents.length), nP: String(paras.length), x: (a.x + b.x) / 2, tx: 0,
    cS: document.createElement('canvas'), cP: document.createElement('canvas'),
  }
}
function refreshSlots() {
  wordSlot = new Int8Array(B.N)
  for (const t of terms) for (let i = 0; i < t.occ.length; i++) wordSlot[t.occ[i]] = t.slot + 1
  dirty = true
}
function removeTerm(t) {
  terms = terms.filter(x => x !== t)
  for (let i = 0; i < units.length; i++) {
    const u = units[i]
    if (u.terms.includes(t)) {
      if (u.terms.length === 1) units.splice(i, 1)
      else units[i] = { terms: u.terms.filter(x => x !== t) }
      break
    }
  }
  if (sel && (sel.t === t || (sel.u && sel.u.terms.includes(t)))) sel = null
  refreshSlots()
  stripsDirty = true
}
function addWord(word, at) {
  word = norm(word)
  if (!word) return
  const ex = terms.find(t => t.word === word && !t.provisional)
  if (ex) { ex.flash = 1; return }
  if (terms.length >= MAXTERMS) { for (const t of terms) t.flash = 0.6; return }
  const t = newTerm(word, false)
  if (at !== undefined) t.x = t.tx = at
  sel = { t }
}

// ---------- strips ----------
function smooth(src, r) {
  const n = src.length
  let a = Float32Array.from(src), b = new Float32Array(n)
  const pre = new Float64Array(n + 1)
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + a[i]
    for (let i = 0; i < n; i++) {
      const lo = Math.max(0, i - r), hi = Math.min(n, i + r + 1)
      b[i] = (pre[hi] - pre[lo]) / (2 * r + 1)
    }
    const t = a; a = b; b = t
  }
  return a
}
function rowCounts(pos, rows) {
  const c = new Uint16Array(rows)
  for (let i = 0; i < pos.length; i++) c[Math.min(rows - 1, Math.floor(pos[i] / B.N * rows))]++
  return c
}
function paintStrip(canvas, counts, dens, max, ink) {
  const rows = counts.length, cw = Math.round(32 * DPR)
  if (canvas.width !== cw || canvas.height !== rows) { canvas.width = cw; canvas.height = rows }
  const g = canvas.getContext('2d')
  g.clearRect(0, 0, cw, rows)
  g.fillStyle = ink
  let x0 = 0
  if (dens) {
    g.globalAlpha = 0.28
    for (let r = 0; r < rows; r++) { const w = dens[r] / max * cw; if (w > 0.2) g.fillRect(0, r, w, 1) }
    x0 = Math.round(cw * 0.55)
  }
  for (let r = 0; r < rows; r++) {
    const n = counts[r]
    if (!n) continue
    g.globalAlpha = 1 - Math.pow(0.42, n)
    g.fillRect(x0, r, cw - x0, 1)
  }
  g.globalAlpha = 1
}
function rebuildStrips() {
  stripsDirty = false
  const rows = Math.max(1, Math.round(stripH * DPR))
  const jobs = []
  for (const t of terms) jobs.push([t.canvas, rowCounts(t.occ, rows), C.ink[t.slot]])
  for (const u of units) if (u.mid) {
    jobs.push([u.mid.cS, rowCounts(u.mid.sw, rows), C.fg])
    jobs.push([u.mid.cP, rowCounts(u.mid.pw, rows), C.fg])
  }
  let max = 1e-9
  const r = Math.max(1, Math.round(densWin * rows / 2))
  if (density) for (const j of jobs) { j[3] = smooth(j[1], r); for (let i = 0; i < rows; i++) if (j[3][i] > max) max = j[3][i] }
  for (const j of jobs) paintStrip(j[0], j[1], density ? j[3] : null, max, j[2])
  dirty = true
}

// ---------- geometry ----------
function resize() {
  DPR = Math.min(2, window.devicePixelRatio || 1)
  W = innerWidth; H = innerHeight
  cvs.width = Math.round(W * DPR); cvs.height = Math.round(H * DPR)
  colX = Math.round((W - MEASURE) / 2)
  const need = 330
  if (colX + MEASURE + 48 + need > W - 12) colX = Math.max(16, W - 12 - need - 48 - MEASURE)
  rackX = colX + MEASURE + 52
  stripTop = cardTop + cardH + 12
  stripBot = H - 26
  stripH = stripBot - stripTop
  stripsDirty = true
  dirty = true
}
function layoutRack(k) {
  let lanes = 0, pairs = 0, n = units.length + (drag && drag.slot >= 0 ? 1 : 0)
  for (const u of units) { lanes += u.terms.length === 2 ? 3 : 1; if (u.terms.length === 2) pairs++ }
  if (drag && drag.slot >= 0) lanes++
  const avail = W - 10 - rackX
  lw = Math.max(20, Math.min(32, (avail - Math.max(0, n - 1) * GAP - pairs * 2 * PG) / Math.max(1, lanes)))
  let x = rackX
  let moving = false
  const ease = (o) => { const d = o.tx - o.x; if (Math.abs(d) > 0.2) { o.x += d * k; moving = true } else o.x = o.tx }
  for (let i = 0; i < units.length; i++) {
    if (drag && drag.slot === i) x += lw + GAP
    const u = units[i]
    if (u.terms.length === 1) { u.terms[0].tx = x; x += lw + GAP }
    else {
      u.terms[0].tx = x; u.mid.tx = x + lw + PG; u.terms[1].tx = x + 2 * (lw + PG)
      x += 3 * lw + 2 * PG + GAP
    }
  }
  if (drag && drag.slot === units.length) x += lw + GAP
  rackEnd = x - GAP
  for (const u of units) { for (const t of u.terms) ease(t); if (u.mid) ease(u.mid) }
  return moving
}

// ---------- navigation ----------
function setFocus(u, glide) {
  focus = Math.max(0, Math.min(L.nUnits - 1, u))
  camT = unitCenter(L, focus)
  free = false
  if (!glide) cam = camT
  dirty = true
}
function bookWordOfFocus() { return L.unitWord[focus] }
function jumpToSentence(s) {
  history.push(L.gathered ? B.wordSent[L.unitWord[focus]] : focus)
  goSentence(s)
}
function goSentence(s) {
  if (L.gathered) {
    const w = B.sentStart[s]
    const bl = L.blocks
    for (let b = 0; b < bl.length; b += 2) if (bl[b] <= w && w < bl[b + 1]) { setFocus(b / 2, true); return }
    unfold(s)
    return
  }
  setFocus(s, true)
}
function switchLayout(next, u) {
  trans = { L, cam, focus, p: 0 }
  L = next
  setFocus(u, false)
}
function gatherTarget() {
  if (hover && (hover.kind === 'card' || hover.kind === 'strip')) return hover.lane
  if (sel) return sel.u ? { mid: sel.u } : sel
  return null
}
function gather() {
  const g = gatherTarget()
  if (!g) return
  const blocks = []
  let key
  if (g.mid) {
    const m = g.mid.mid
    if (paraMode) { for (const p of m.paras) blocks.push(B.paraStart[p], B.paraEnd[p]); key = { u: g.mid, para: true } }
    else { for (const s of m.sents) blocks.push(B.sentStart[s], B.sentEnd[s]); key = { u: g.mid } }
  } else {
    const t = g.t
    for (let s = 0; s < B.sentStart.length; s++) if (t.sentMask[s]) blocks.push(B.sentStart[s], B.sentEnd[s])
    key = { t }
  }
  if (!blocks.length) return
  const w = bookWordOfFocus()
  let u = blocks.length / 2 - 1
  for (let b = 0; b < blocks.length; b += 2) if (blocks[b + 1] > w) { u = b / 2; break }
  gatherKey = key
  switchLayout(buildLayout(blocks, true), u)
}
function unfold(s) {
  if (!L.gathered) return
  if (s === undefined) s = B.wordSent[L.unitWord[focus]]
  gatherKey = null
  switchLayout(FULL, s)
}
function step(d) {
  history.length = 0
  setFocus(focus + d, true)
}

// ---------- hit testing ----------
function laneAt(x) {
  for (const u of units) {
    for (const t of u.terms) if (x >= t.x && x < t.x + lw) return { t, u }
    if (u.mid && x >= u.mid.x && x < u.mid.x + lw) return { mid: u }
  }
  return null
}
function hitTest(x, y) {
  if (y >= cardTop && y < cardTop + cardH) { const l = laneAt(x); if (l) return { kind: 'card', lane: l } }
  if (y >= stripTop - 4 && y < stripBot + 4) { const l = laneAt(x); if (l) return { kind: 'strip', lane: l } }
  return null
}
function nearestTick(lane, y) {
  const pos = lane.mid ? (paraMode ? lane.mid.mid.pw : lane.mid.mid.sw) : lane.t.occ
  if (!pos.length) return -1
  const target = (y - stripTop) / stripH * B.N
  let lo = 0, hi = pos.length - 1
  while (lo < hi) { const m = (lo + hi) >> 1; if (pos[m] < target) lo = m + 1; else hi = m }
  let best = lo
  if (lo > 0 && Math.abs(pos[lo - 1] - target) < Math.abs(pos[lo] - target)) best = lo - 1
  const py = stripTop + pos[best] / B.N * stripH
  return Math.abs(py - y) <= 9 ? pos[best] : -1
}
function wordAtPoint(x, y) {
  if (x < colX - 8 || x > colX + MEASURE + 8) return -1
  const ly = cam - H / 2 + y
  const i = lineAt(L, ly)
  if (ly < L.lineY[i] || ly > L.lineY[i] + LH) return -1
  for (let k = L.lineA[i]; k < L.lineB[i]; k++) {
    const x0 = colX + L.xs[k], x1 = x0 + wordWidth(B.words[L.seq[k]])
    if (x >= x0 - 3 && x <= x1 + 3) return L.seq[k]
  }
  return -1
}

// ---------- pointer ----------
function isOff(x, y) {
  return x < rackX - 36 || x > W - 2 || y > H - 4 || y < 2
}
function onDown(x, y) {
  const h = hitTest(x, y)
  if (!h) return
  if (h.kind === 'card' && h.lane.t && !h.lane.t.provisional) {
    const t = h.lane.t
    const snapshot = units.slice()
    const ui = units.indexOf(h.lane.u)
    if (h.lane.u.terms.length === 1) units.splice(ui, 1)
    else units[ui] = { terms: h.lane.u.terms.filter(z => z !== t) }
    drag = { t, snapshot, ox: x - t.x, oy: y - cardTop, sx: x, sy: y, px: x, py: y, moved: false, slot: ui, join: null, off: false }
    dirty = true
  } else if (h.kind === 'card' && h.lane.mid) {
    sel = { u: h.lane.mid }
    dirty = true
  } else if (h.kind === 'strip') {
    const w = nearestTick(h.lane, y)
    if (w >= 0) jumpToSentence(B.wordSent[w])
  }
}
function onMove(x, y) {
  mouse.x = x; mouse.y = y
  if (drag) {
    drag.px = x; drag.py = y
    if (Math.abs(x - drag.sx) + Math.abs(y - drag.sy) > 4) drag.moved = true
    drag.off = isOff(x, y)
    const cx = x - drag.ox
    drag.t.x = drag.t.tx = cx
    drag.join = null
    if (!drag.off) {
      for (const u of units) {
        if (u.terms.length !== 1) continue
        const o = u.terms[0]
        if (lw - Math.abs(cx - o.x) > lw * 0.4) { drag.join = u; break }
      }
      if (drag.join) drag.slot = -1
      else {
        let s = 0
        for (const u of units) { const c = u.terms.length === 1 ? u.terms[0].x + lw / 2 : u.mid.x + lw / 2; if (c < cx + lw / 2) s++ }
        drag.slot = s
      }
    } else drag.slot = -1
    dirty = true
    return
  }
  const h = hitTest(x, y)
  const same = h && hover && h.kind === hover.kind && h.lane.t === hover.lane.t && h.lane.mid === hover.lane.mid
  if (!same && (h || hover)) { hover = h; dirty = true }
  if (hover && hover.kind === 'strip') dirty = true
  const cur = h ? (h.kind === 'card' ? 'grab' : nearestTick(h.lane, y) >= 0 ? 'pointer' : 'default') : 'default'
  if (cvs.style.cursor !== cur) cvs.style.cursor = cur
}
function onUp(x, y) {
  if (!drag) return
  const d = drag
  drag = null
  if (!d.moved) { units = d.snapshot; sel = { t: d.t }; dirty = true; return }
  if (d.off) {
    ghosts.push({ x: d.px - d.ox, y: d.py - d.oy, t: d.t, a: 1 })
    removeTerm(d.t)
    return
  }
  if (d.join) {
    const o = d.join.terms[0]
    const pair = (d.t.x + lw / 2 < o.x + lw / 2) ? [d.t, o] : [o, d.t]
    const u = { terms: pair, mid: buildMid(pair[0], pair[1]) }
    u.mid.x = o.x
    units[units.indexOf(d.join)] = u
    sel = { u }
  } else {
    units.splice(Math.max(0, Math.min(units.length, d.slot)), 0, { terms: [d.t] })
    sel = { t: d.t }
  }
  if (gatherKey && gatherKey.u && !units.includes(gatherKey.u)) unfold()
  stripsDirty = true
  dirty = true
}
cvs.addEventListener('pointerdown', e => { cvs.setPointerCapture(e.pointerId); onDown(e.clientX, e.clientY) })
cvs.addEventListener('pointermove', e => onMove(e.clientX, e.clientY))
cvs.addEventListener('pointerup', e => onUp(e.clientX, e.clientY))
cvs.addEventListener('pointerleave', () => { if (!drag && hover) { hover = null; dirty = true } })
cvs.addEventListener('dblclick', e => {
  const w = wordAtPoint(e.clientX, e.clientY)
  if (w >= 0) addWord(B.words[w])
})
cvs.addEventListener('wheel', e => {
  e.preventDefault()
  const dy = e.deltaMode === 1 ? e.deltaY * LH : e.deltaY
  if (density && e.clientX > rackX - 20) {
    densWin = Math.max(0.002, Math.min(0.25, densWin * Math.exp(dy * 0.004)))
    stripsDirty = true
    return
  }
  scrollBy(dy)
}, { passive: false })
function scrollBy(dy) {
  free = true
  wheelT = clock
  cam = Math.max(L.unitTop[0], Math.min(L.height, cam + dy))
  camT = cam
  dirty = true
}

// ---------- keys ----------
function onKey(e) {
  const k = e.key
  if (typing) {
    const t = typing
    if (k === 'Enter') {
      typing = null
      t.provisional = false
      const dup = terms.find(x => x !== t && x.word === t.word)
      if (!t.occ.length || dup) { removeTerm(t); if (dup) dup.flash = 1 }
      else sel = { t }
      dirty = true
    } else if (k === 'Escape') { typing = null; removeTerm(t) }
    else if (k === 'Backspace') { t.word = t.word.slice(0, -1); retype(t) }
    else if (k.length === 1 && /[\p{L}\d'’-]/u.test(k)) { t.word += k.toLowerCase(); retype(t) }
    e.preventDefault?.()
    return
  }
  if (e.metaKey || e.ctrlKey) return
  if (k === 'Alt') { paraMode = true; dirty = true; e.preventDefault?.(); return }
  if (k === 'j' || k === 'ArrowDown' || k === ' ') step(1)
  else if (k === 'k' || k === 'ArrowUp') step(-1)
  else if (k === '/') {
    if (terms.length >= MAXTERMS) { for (const t of terms) t.flash = 0.6; return }
    typing = newTerm('', true)
  } else if (k === 'g') gather()
  else if (k === 'Escape') unfold()
  else if (k === 'Backspace') { if (history.length) goSentence(history.pop()) }
  else if (k === 'd') { density = !density; stripsDirty = true }
  else if (k === '[') { densWin = Math.max(0.002, densWin / 1.25); stripsDirty = true }
  else if (k === ']') { densWin = Math.min(0.25, densWin * 1.25); stripsDirty = true }
  else if (k === '1' || k === '2' || k === '3') load(TEXTS[+k - 1])
  else return
  e.preventDefault?.()
}
function retype(t) { buildTerm(t); refreshSlots(); stripsDirty = true }
window.addEventListener('keydown', onKey)
window.addEventListener('keyup', e => { if (e.key === 'Alt') { paraMode = false; dirty = true } })
window.addEventListener('blur', () => { paraMode = false; dirty = true })

// ---------- draw ----------
function drawLayout(Lx, camx, foc, alpha) {
  ctx.globalAlpha = alpha
  ctx.font = FONT
  const top = camx - H / 2
  let i = lineAt(Lx, top - LH)
  let style = ''
  for (; i < Lx.n; i++) {
    const ly = Lx.lineY[i]
    if (ly > top + H) break
    const y = ly - top + BASE
    for (let k = Lx.lineA[i]; k < Lx.lineB[i]; k++) {
      const w = Lx.seq[k]
      const f = Lx.unitOfPos[k] === foc
      const s = wordSlot[w]
      const st = s ? (f ? C.ink[s - 1] : C.inkDim[s - 1]) : (f ? C.fg : C.fgDim)
      if (st !== style) { ctx.fillStyle = st; style = st }
      ctx.fillText(B.words[w], colX + Lx.xs[k], y)
    }
  }
  if (Lx.rules.length) {
    ctx.fillStyle = C.rule
    let r = 0, hi = Lx.rules.length
    while (r < hi) { const m = (r + hi) >> 1; if (Lx.rules[m] < top - 4) r = m + 1; else hi = m }
    for (; r < Lx.rules.length && Lx.rules[r] < top + H + 4; r++) ctx.fillRect(colX + MEASURE / 2 - 20, Math.round(Lx.rules[r] - top), 40, 1)
  }
  ctx.globalAlpha = 1
}
function fitSize(t) {
  if (t.fit && t.fitW === t.word) return t.fit
  ctx.font = '13px ' + SERIF
  const w = ctx.measureText(t.word || 'm').width
  t.fit = Math.max(8, Math.min(13, 13 * (cardH - 34) / Math.max(1, w)))
  t.fitW = t.word
  t.font = t.fit.toFixed(1) + 'px ' + SERIF
  return t.fit
}
function laneOutline(x, y, w, h, color, lwid) {
  ctx.strokeStyle = color; ctx.lineWidth = lwid
  ctx.strokeRect(x + lwid / 2, y + lwid / 2, w - lwid, h - lwid)
}
function isGathered(lane) {
  if (!gatherKey) return false
  return lane.t ? gatherKey.t === lane.t : gatherKey.u === lane.mid
}
function drawCard(t, x, y, alpha) {
  ctx.globalAlpha = alpha
  ctx.fillStyle = C.card
  ctx.fillRect(x, y, lw, cardH)
  ctx.fillStyle = C.ink[t.slot]
  ctx.fillRect(x, y, lw, 2)
  ctx.font = SMALL
  ctx.textAlign = 'center'
  ctx.fillStyle = C.fg
  ctx.fillText(t.provisional ? String(t.occ.length) : t.countStr, x + lw / 2, y + 17)
  fitSize(t)
  ctx.save()
  ctx.translate(x + lw / 2, y + 27)
  ctx.rotate(Math.PI / 2)
  ctx.font = t.font
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = C.ink[t.slot]
  ctx.fillText(t.provisional ? t.word + '▏' : t.word, 0, 0)
  ctx.restore()
  ctx.textAlign = 'left'
  ctx.globalAlpha = 1
}
function drawRack() {
  let x0 = rackX, x1 = rackX
  for (const u of units) for (const t of u.terms) { x0 = Math.min(x0, t.x); x1 = Math.max(x1, t.x + lw) }
  if (drag && !drag.off) x1 = Math.max(x1, drag.t.x + lw)
  for (const u of units) {
    for (const t of u.terms) {
      ctx.fillStyle = C.panel; ctx.fillRect(t.x, stripTop, lw, stripH)
      ctx.drawImage(t.canvas, t.x, stripTop, lw, stripH)
    }
    if (u.mid) {
      ctx.fillStyle = C.panel; ctx.fillRect(u.mid.x, stripTop, lw, stripH)
      ctx.drawImage(paraMode ? u.mid.cP : u.mid.cS, u.mid.x, stripTop, lw, stripH)
    }
  }
  if (units.length || drag) {
    ctx.fillStyle = C.faint
    for (let i = 0; i < B.chapters.length; i++) {
      const y = Math.round(stripTop + B.chapters[i] / B.N * stripH)
      ctx.fillRect(x0 - 6, y, x1 - x0 + 12, 1)
    }
    const ry = Math.round(stripTop + bookWordOfFocus() / B.N * stripH)
    ctx.fillStyle = C.read
    ctx.fillRect(x0 - 10, ry, x1 - x0 + 20, 1)
  }
  if (density) {
    ctx.fillStyle = C.legend
    const h = Math.max(1, densWin * stripH)
    ctx.fillRect(x0 - 16, stripTop, 2, h)
    ctx.fillRect(x0 - 19, stripTop, 8, 1)
    ctx.fillRect(x0 - 19, Math.round(stripTop + h), 8, 1)
  }
  if (hover && hover.kind === 'strip' && !drag) {
    const w = nearestTick(hover.lane, mouse.y)
    if (w >= 0) {
      const lx = hover.lane.t ? hover.lane.t.x : hover.lane.mid.mid.x
      const y = stripTop + w / B.N * stripH
      ctx.fillStyle = hover.lane.t ? C.ink[hover.lane.t.slot] : C.fg
      ctx.fillRect(lx - 5, Math.round(y) - 1, lw + 10, 3)
    }
  }
  for (const u of units) {
    for (const t of u.terms) {
      drawCard(t, t.x, cardTop, 1)
      const lane = { t }
      if (isGathered(lane)) laneOutline(t.x, cardTop, lw, cardH, C.fg, 2)
      else if (sel && sel.t === t) laneOutline(t.x, cardTop, lw, cardH, C.rule, 1)
      if (t.flash > 0) laneOutline(t.x - 3, cardTop - 3, lw + 6, cardH + 6, rgba(dark.matches ? INK_D[t.slot] : INK_L[t.slot], t.flash), 2)
      if (drag && drag.join === u) laneOutline(t.x - 3, cardTop - 3, lw + 6, cardH + 6, C.ink[drag.t.slot], 2)
    }
    if (u.mid) {
      const m = u.mid, x = m.x
      ctx.fillStyle = C.card; ctx.fillRect(x, cardTop, lw, cardH)
      ctx.fillStyle = C.ink[u.terms[0].slot]; ctx.fillRect(x, cardTop, lw / 2, 2)
      ctx.fillStyle = C.ink[u.terms[1].slot]; ctx.fillRect(x + lw / 2, cardTop, lw / 2, 2)
      ctx.font = SMALL; ctx.textAlign = 'center'; ctx.fillStyle = C.fg
      ctx.fillText(paraMode ? m.nP : m.nS, x + lw / 2, cardTop + 17)
      ctx.font = '15px ' + SERIF
      ctx.fillStyle = C.fgDim
      ctx.fillText(paraMode ? '¶' : '·', x + lw / 2, cardTop + 71)
      ctx.textAlign = 'left'
      ctx.fillStyle = C.ink[u.terms[0].slot]
      ctx.fillRect(x + lw / 2 - 1, cardTop + 30, 2, 22)
      ctx.fillStyle = C.ink[u.terms[1].slot]
      ctx.fillRect(x + lw / 2 - 1, cardTop + 80, 2, cardH - 90)
      if (isGathered({ mid: u })) laneOutline(x, cardTop, lw, cardH, C.fg, 2)
      else if (sel && sel.u === u) laneOutline(x, cardTop, lw, cardH, C.rule, 1)
    }
  }
  if (drag) {
    const t = drag.t, a = drag.off ? 0.35 : 1
    ctx.globalAlpha = a * 0.9
    ctx.fillStyle = C.panel; ctx.fillRect(t.x, stripTop, lw, stripH)
    ctx.drawImage(t.canvas, t.x, stripTop, lw, stripH)
    ctx.globalAlpha = 1
    drawCard(t, t.x, drag.py - drag.oy, a)
  }
  for (const g of ghosts) drawCard(g.t, g.x, g.y, g.a)
}
function drawLegend() {
  ctx.font = SMALL
  ctx.fillStyle = C.legend
  ctx.fillText('j k wheel · / or double-click a word: new card', 16, H - 62)
  ctx.fillText('drag card: reorder · touch another: pair · off: drop', 16, H - 46)
  ctx.fillText('g gather · esc · click a tick, ⌫ back', 16, H - 30)
  ctx.fillText('d density [ ] · hold ⌥ paragraph · 1 2 3 text', 16, H - 14)
}
function draw() {
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0)
  ctx.fillStyle = C.bg
  ctx.fillRect(0, 0, W, H)
  ctx.textBaseline = 'alphabetic'
  if (trans) {
    const e = trans.p * trans.p * (3 - 2 * trans.p)
    drawLayout(trans.L, trans.cam, trans.focus, 1 - e)
    drawLayout(L, cam, focus, e)
  } else drawLayout(L, cam, focus, 1)
  drawRack()
  drawLegend()
  if (demoPtr) {
    ctx.strokeStyle = C.fg; ctx.lineWidth = 1.5
    ctx.beginPath(); ctx.arc(demoPtr.x, demoPtr.y, 7, 0, Math.PI * 2); ctx.stroke()
  }
}

// ---------- loop ----------
const perf = { buf: new Float32Array(8192), n: 0 }
let last = 0
function update(dt) {
  let anim = false
  const k = 1 - Math.exp(-dt / 95)
  if (free) {
    const u = nearestUnit(L, cam)
    if (u !== focus) { focus = u; dirty = true }
    if (clock - wheelT > 170) { free = false; camT = unitCenter(L, focus) }
  } else {
    const d = camT - cam
    if (Math.abs(d) > 1.8 * H) cam = camT - Math.sign(d) * 1.1 * H
    if (Math.abs(camT - cam) > 0.08) { cam += (camT - cam) * k; anim = true } else cam = camT
  }
  if (trans) { trans.p += dt / 300; anim = true; if (trans.p >= 1) trans = null }
  if (layoutRack(1 - Math.exp(-dt / 70))) anim = true
  for (const t of terms) if (t.flash > 0) { t.flash = Math.max(0, t.flash - dt / 600); anim = true }
  if (ghosts.length) { for (const g of ghosts) { g.a -= dt / 220; g.y += dt * 0.08 } ghosts = ghosts.filter(g => g.a > 0); anim = true }
  if (stripsDirty) rebuildStrips()
  return anim
}
function frame(now) {
  const t0 = performance.now()
  const dt = Math.min(64, last ? now - last : 16)
  last = now
  clock = now
  if (B) {
    if (DEMO) demoStep(now)
    const anim = update(dt)
    if (anim || dirty) {
      draw()
      dirty = false
      perf.buf[perf.n++ & 8191] = performance.now() - t0
    }
  }
  if (!VIRTUAL) requestAnimationFrame(frame)
}

// ---------- load ----------
const cache = new Map()
async function load(name) {
  textName = name
  let raw = cache.get(name)
  if (!raw) { raw = await (await fetch(`../texts/${name}.txt`)).text(); cache.set(name, raw) }
  B = parse(raw)
  widthCache.clear()
  FULL = buildLayout(Array.from(B.paraStart, (s, i) => [s, B.paraEnd[i]]).flat(), false)
  L = FULL
  trans = null; gatherKey = null; history.length = 0
  terms = []; units = []; sel = null; hover = null; drag = null; typing = null; ghosts = []
  wordSlot = new Int8Array(B.N)
  rackEnd = rackX
  let x = rackX
  for (const w of (P.get('terms')?.split(',') ?? DEFAULTS[name])) { const t = newTerm(w, false); t.x = t.tx = x; x += lw + GAP }
  let s0 = startSentence()
  if (P.has('s')) s0 = +P.get('s')
  setFocus(s0, false)
  const u = new URL(location.href)
  u.searchParams.set('text', name)
  window.history.replaceState(null, '', u)
  stripsDirty = true
  dirty = true
}

// first heading followed by prose (>= 20 words, mean sentence >= 10 words); chapter/introduction headings preferred
function startSentence() {
  const np = B.paraStart.length
  const prose = (p) => {
    if (p >= np || B.paraHead[p]) return false
    const n = B.paraEnd[p] - B.paraStart[p]
    const ns = B.wordSent[B.paraEnd[p] - 1] - B.wordSent[B.paraStart[p]] + 1
    return n >= 20 && n / ns >= 10
  }
  for (const named of [true, false]) {
    for (let p = 0; p < np - 1; p++) {
      if (!B.paraHead[p] || !prose(p + 1)) continue
      let near = false
      for (let q = p + 1; q < Math.min(np, p + 6); q++) if (B.paraHead[q]) near = true
      if (near) continue
      if (named && !/^\[?(chapter|introduction)/i.test(B.words[B.paraStart[p]])) continue
      return B.wordSent[B.paraStart[p + 1]]
    }
  }
  return 0
}

// ---------- demo ----------
let demo = null
function cardCenter(t) { return { x: t.x + lw / 2, y: cardTop + cardH / 2 } }
function demoStep(now) {
  if (!demo) {
    demo = { t0: now, i: 0, tw: null }
    const T = (ms, f) => demo.list.push([ms, f])
    demo.list = []
    T(500, () => step(1)); T(850, () => step(1)); T(1200, () => step(1))
    T(1600, () => onKey({ key: '/' }))
    'natural'.split('').forEach((c, i) => T(1750 + i * 90, () => onKey({ key: c })))
    T(2500, () => onKey({ key: 'Enter' }))
    T(2800, () => {
      const a = terms.find(t => t.word === 'variation'), b = terms.find(t => t.word === 'selection')
      const p0 = cardCenter(a)
      demo.tw = { t0: 2800, dur: 800, a, b, p0 }
      demoPtr = { x: p0.x, y: p0.y }
      onDown(p0.x, p0.y)
    })
    T(3700, () => { onUp(demoPtr.x, demoPtr.y); demo.tw = null })
    T(4300, () => { const u = units.find(u => u.mid); const m = u.mid; demoPtr = { x: m.x + lw / 2, y: cardTop + cardH / 2 }; onMove(demoPtr.x, demoPtr.y) })
    T(4700, () => onKey({ key: 'g' }))
    T(5400, () => step(1)); T(5800, () => step(1)); T(6200, () => step(1))
    T(7000, () => { demoPtr = null; hover = null; onKey({ key: 'Escape' }) })
  }
  const t = now - demo.t0
  while (demo.i < demo.list.length && demo.list[demo.i][0] <= t) demo.list[demo.i++][1]()
  if (demo.tw) {
    const tw = demo.tw, p = Math.min(1, (t - tw.t0) / tw.dur), e = p * p * (3 - 2 * p)
    const q = cardCenter(tw.b)
    const tx = q.x + lw * 0.3, ty = q.y + 6
    demoPtr.x = tw.p0.x + (tx - tw.p0.x) * e
    demoPtr.y = tw.p0.y + (ty - tw.p0.y) * e - Math.sin(p * Math.PI) * 40
    onMove(demoPtr.x, demoPtr.y)
  }
}

// ---------- boot ----------
function stats() {
  const out = { text: textName, words: B.N, sentences: B.sentStart.length, paragraphs: B.paraStart.length, chapters: B.chapters.length, terms: [], pairs: [] }
  const ts = terms.filter(t => !t.provisional)
  for (const t of ts) out.terms.push({ w: t.word, n: t.occ.length, sents: t.sentMask.reduce((a, b) => a + b, 0), paras: t.paraMask.reduce((a, b) => a + b, 0) })
  for (let i = 0; i < ts.length; i++) for (let j = i + 1; j < ts.length; j++) {
    const m = buildMid(ts[i], ts[j])
    out.pairs.push({ a: ts[i].word, b: ts[j].word, sent: m.sents.length, para: m.paras.length })
  }
  return out
}
function sample(a, b, para, n = 5) {
  const ta = terms.find(t => t.word === a), tb = terms.find(t => t.word === b)
  const m = buildMid(ta, tb)
  const list = para ? m.paras : m.sents
  const res = []
  for (let i = 0; i < n && list.length; i++) {
    const idx = list[Math.floor((i + 0.5) / n * list.length)]
    const w0 = para ? B.paraStart[idx] : B.sentStart[idx], w1 = para ? B.paraEnd[idx] : B.sentEnd[idx]
    res.push(B.words.slice(w0, w1).join(' ').slice(0, 400))
  }
  return res
}
window.__app = {
  stats, sample, load, onKey, onDown, onMove, onUp, addWord, scrollBy,
  get terms() { return terms }, get units() { return units }, get lw() { return lw }, cardTop, cardH,
  get geo() { return { rackX, stripTop, stripH, colX } },
  perf: { reset() { perf.n = 0 }, stats() { const a = Array.from(perf.buf.slice(0, Math.min(perf.n, 8192))).sort((x, y) => x - y); return { n: a.length, med: +a[a.length >> 1]?.toFixed(2), p95: +a[Math.floor(a.length * 0.95)]?.toFixed(2), max: +a[a.length - 1]?.toFixed(2) } } },
  tick(ms) { frame(clock + ms) },
}
dark.addEventListener('change', setTheme)
window.addEventListener('resize', resize)
setTheme()
resize()
await load(textName)
if (!VIRTUAL) requestAnimationFrame(frame)
else frame(16)
