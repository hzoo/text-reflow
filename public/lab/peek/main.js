const FAMILY = '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif'
const FS = 20, LH = 32, BASE = 22, PG = 12, G = 40
const DIM = 0.3, CTX = 0.6, RULE = 0.25
const W_PEEK = 15, W_CAM = 11
const TEXTS = ['emerson-essays', 'darwin-origin', 'austen-pride']
const TERMS = { 'emerson-essays': 'nature', 'darwin-origin': 'selection', 'austen-pride': 'pride' }
const ABBR = new Set(['Mr', 'Mrs', 'Dr', 'St', 'Messrs', 'Mt', 'Prof', 'Rev', 'Col', 'Capt', 'Lieut', 'Gen', 'Esq', 'vol', 'p', 'pp', 'No', 'cf', 'viz', 'i.e', 'e.g', 'Fig', 'ch', 'sp', 'Jun', 'Sen'])
const END = /[.!?][”’"')\]_]*$/, START = /^[“‘"'(\[_]*[A-Z0-9]/

const q = new URLSearchParams(location.search)
const canvas = document.getElementById('c'), ctx = canvas.getContext('2d', { alpha: false })
const la = document.getElementById('la'), input = document.getElementById('q')
const DEMO = q.get('demo') === '1'
const FRAME = q.has('frame') ? Number(q.get('frame')) : -1
const MANUAL = q.get('manual') === '1' || FRAME >= 0

let W = 0, H = 0, DPR = 1, MW = 680, X0 = 0
let fg = '#1b1a17', bg = '#f6f4ef'

let textName = TEXTS.includes(q.get('text')) ? q.get('text') : 'darwin-origin'
let words = [], wordW = new Float32Array(0), sentStart = new Int32Array(1), sentPara = new Int32Array(0)
let paraFirst = new Int32Array(1), paraHead = new Uint8Array(0), sentText = []
let nSent = 0, nPara = 0, nWords = 1
const widthCache = new Map()
let spaceW = 5

let term = '', items = new Int32Array(0), nItems = 0
let hA = new Float64Array(0), vA = hA, tA = hA, hB = hA, vB = hA, tB = hA
let liveList = new Int32Array(0), liveFlag = new Uint8Array(0), liveN = 0
let slines = [], pA = [], pB = []
let cur = 0, prevCur = -1, inkT = 1, centered = true
let Ax = 0, Av = 0, At = 0, trackA = 0
let drag = null, bestI = 0, gapM = 0
let trackCanvas = null, TX = 0, TY = 0, TH = 1
let sx = 0, sv = 0

function endsSentence(t, n) {
  if (!END.test(t) || !START.test(n)) return false
  if (/\.[”’"')\]_]*$/.test(t)) {
    const core = t.replace(/[.!?”’"')\]_]+$/, '').replace(/^[“‘"'(\[_]+/, '')
    if (ABBR.has(core) || /^[A-Z]$/.test(core)) return false
  }
  return true
}

function parse(raw) {
  raw = raw.replace(/\r/g, '').replace(/\[Illustration[^\]]*\]/g, '')
  const Wd = [], SS = [], SP = [], PF = [], PH = []
  for (const blk of raw.split(/\n[ \t]*\n/)) {
    const p = blk.replace(/\s+/g, ' ').trim()
    if (!p) continue
    const toks = p.split(' ')
    const pi = PF.length
    PF.push(SS.length)
    const head = !/[a-z]/.test(p) && /[A-Z]{2}/.test(p) && p.length < 90
    PH.push(head ? 1 : 0)
    SS.push(Wd.length); SP.push(pi)
    for (let i = 0; i < toks.length; i++) {
      Wd.push(toks[i])
      if (!head && i + 1 < toks.length && endsSentence(toks[i], toks[i + 1])) { SS.push(Wd.length); SP.push(pi) }
    }
  }
  nSent = SS.length; nPara = PF.length
  SS.push(Wd.length); PF.push(nSent)
  words = Wd; nWords = Wd.length
  sentStart = Int32Array.from(SS); sentPara = Int32Array.from(SP); paraFirst = Int32Array.from(PF); paraHead = Uint8Array.from(PH)
  sentText = new Array(nSent)
  for (let s = 0; s < nSent; s++) sentText[s] = Wd.slice(SS[s], SS[s + 1]).join(' ')
  ctx.font = `${FS}px ${FAMILY}`
  spaceW = ctx.measureText(' ').width
  wordW = new Float32Array(nWords)
  for (let i = 0; i < nWords; i++) {
    const w = Wd[i]
    let m = widthCache.get(w)
    if (m === undefined) { m = ctx.measureText(w).width; widthCache.set(w, m) }
    wordW[i] = m
  }
}

function sl(i) {
  let L = slines[i]
  if (L) return L
  const s = items[i], lines = []
  let x = 0, str = ''
  for (let w = sentStart[s]; w < sentStart[s + 1]; w++) {
    const ww = wordW[w]
    if (str && x + spaceW + ww > MW) { lines.push(str); str = ''; x = 0 }
    if (str) { str += ' ' + words[w]; x += spaceW + ww } else { str = words[w]; x = ww }
  }
  lines.push(str)
  L = { lines, h: lines.length * LH, endX: x }
  slines[i] = L
  return L
}

function peekA(i) {
  let P = pA[i]
  if (P) return P
  const s = items[i], end = i + 1 < nItems ? items[i + 1] : nSent
  P = { s0: s, next: s + 1, end, frags: [], R: [], ext: 0, x: sl(i).endX, used: true, complete: s + 1 >= end, hmax: 0, mg: end < nSent && paraFirst[sentPara[end]] === end ? PG : 0 }
  pA[i] = P
  return P
}

function extendA(P) {
  const s = P.next, para = sentPara[s], f0 = P.frags.length
  if (paraFirst[para] === s) { P.ext += LH + PG; P.x = 0; P.used = false }
  let str = '', fx = 0, lag = false
  for (let w = sentStart[s]; w < sentStart[s + 1]; w++) {
    const ww = wordW[w]
    if (P.used && P.x + spaceW + ww > MW) {
      if (str) P.frags.push({ str, x: fx, ext: P.ext, rev: P.ext + (lag ? LH : 0) })
      str = ''; P.ext += LH; P.x = 0; P.used = false
    }
    if (!str) { lag = P.used; fx = P.used ? P.x + spaceW : 0; str = words[w] } else str += ' ' + words[w]
    P.x = (P.used ? P.x + spaceW : 0) + ww; P.used = true
  }
  P.frags.push({ str, x: fx, ext: P.ext, rev: P.ext + (lag ? LH : 0) })
  if (paraHead[para] && P.frags.length - f0 === 1) P.frags[f0].x = (MW - (P.x - fx)) / 2
  let r = 0
  for (let f = f0; f < P.frags.length; f++) if (P.frags[f].rev > r) r = P.frags[f].rev
  if (P.R.length && r < P.R[P.R.length - 1]) r = P.R[P.R.length - 1]
  P.R.push(r); P.hmax = r
  if (++P.next >= P.end) P.complete = true
}

function peekB(i) {
  let P = pB[i]
  if (P) return P
  const s = items[i], lo = i > 0 ? items[i - 1] : -1, first = lo + 1
  P = { s0: s, next: s - 1, lo, frags: [], R: [], ext: 0, complete: s - 1 <= lo, hmax: 0, mg: paraFirst[sentPara[first]] === first ? PG : 0 }
  pB[i] = P
  return P
}

function extendB(P) {
  const last = P.next, para = sentPara[last]
  const first = Math.max(paraFirst[para], P.lo + 1)
  const own = para === sentPara[P.s0]
  const lines = [], widths = []
  let line = [], x = 0, used = false
  for (let s = first; s <= last; s++) {
    let str = '', fx = 0
    for (let w = sentStart[s]; w < sentStart[s + 1]; w++) {
      const ww = wordW[w]
      if (used && x + spaceW + ww > MW) {
        if (str) { line.push({ str, x: fx, s }); str = '' }
        lines.push(line); widths.push(x); line = []; x = 0; used = false
      }
      if (!str) { fx = used ? x + spaceW : 0; str = words[w] } else str += ' ' + words[w]
      x = (used ? x + spaceW : 0) + ww; used = true
    }
    line.push({ str, x: fx, s })
  }
  lines.push(line); widths.push(x)
  const n = lines.length, base = P.ext + (own ? 0 : PG)
  for (let j = 0; j < n; j++) {
    const ext = base + (n - j) * LH, ln = lines[j]
    const dx = paraHead[para] ? (MW - widths[j]) / 2 : 0
    for (let f = 0; f < ln.length; f++) {
      const rev = ext + (f < ln.length - 1 ? LH : 0), fr = ln[f]
      P.frags.push({ str: fr.str, x: fr.x + dx, ext, rev })
      const ri = P.s0 - fr.s - 1
      if (!(P.R[ri] >= rev)) P.R[ri] = rev
    }
  }
  for (let k = 1; k < P.R.length; k++) if (P.R[k] < P.R[k - 1]) P.R[k] = P.R[k - 1]
  P.ext = base + n * LH
  P.next = first - 1
  P.hmax = P.R[P.R.length - 1]
  if (P.next <= P.lo) P.complete = true
}

function extendTo(P, side, h, minK) {
  while (!P.complete && (P.R.length < minK || P.R.length === 0 || P.R[P.R.length - 1] < h + 2 * LH)) side > 0 ? extendA(P) : extendB(P)
}

const clamp01 = v => v <= 0 ? 0 : v >= 1 ? 1 : v
function eA(i) { const h = hA[i]; if (h <= 0) return 0; const P = pA[i]; return P.complete && h > P.ext ? P.ext : h }
function eB(i) { const h = hB[i]; if (h <= 0) return 0; const P = pB[i]; return P.complete && h > P.ext ? P.ext : h }
function mOf(h, P) { return h > 0 && P.complete ? clamp01((h - P.hmax) / LH) : 0 }
function xOf(h, P) { if (h <= 0 || !P.complete) return 0; const e = h - P.hmax - LH; return e > 0 ? e : 0 }
function gapAfter(i) {
  const a = hA[i] > 0 ? mOf(hA[i], pA[i]) : 0, b = hB[i + 1] > 0 ? mOf(hB[i + 1], pB[i + 1]) : 0
  let m = 0, mg = G
  if (a >= b) { m = a; if (a > 0) mg = pA[i].mg } else { m = b; mg = pB[i + 1].mg }
  gapM = m
  const ex = (hA[i] > 0 ? xOf(hA[i], pA[i]) : 0) + (hB[i + 1] > 0 ? xOf(hB[i + 1], pB[i + 1]) : 0)
  return G + (mg - G) * m + ex
}
function nextTop(i, top) { return top + sl(i).h + eA(i) + gapAfter(i) + eB(i + 1) }
function prevTop(i, top) { return top - eB(i) - gapAfter(i - 1) - eA(i - 1) - sl(i - 1).h }
function relTop(n) {
  let top = 0
  if (n > cur) for (let i = cur; i < n; i++) top = nextTop(i, top)
  else for (let i = cur; i > n; i--) top = prevTop(i, top)
  return top
}
const center = i => Math.round(H / 2 - sl(i).h / 2)

function hit(y) {
  let top = Ax
  for (let i = cur; i < nItems; i++) {
    if (top - eB(i) > H) break
    if (y >= top - eB(i) && y <= top + sl(i).h + eA(i)) return i
    if (i + 1 < nItems) top = nextTop(i, top)
  }
  top = Ax
  for (let i = cur; i > 0; i--) {
    top = prevTop(i, top)
    const j = i - 1
    if (top + sl(j).h + eA(j) < 0) break
    if (y >= top - eB(j) && y <= top + sl(j).h + eA(j)) return j
  }
  return -1
}

function addLive(i) { if (!liveFlag[i]) { liveFlag[i] = 1; liveList[liveN++] = i } }
function closeOthers(i) { for (let k = 0; k < liveN; k++) { const j = liveList[k]; if (j !== i) { tA[j] = 0; tB[j] = 0 } } }
function closeAll() { for (let k = 0; k < liveN; k++) { const j = liveList[k]; tA[j] = 0; tB[j] = 0 } kick() }

function setCur(n, recenter) {
  if (n < 0 || n >= nItems) return
  if (n !== cur) {
    Ax += relTop(n)
    prevCur = cur; cur = n; inkT = 0
  }
  centered = recenter
  At = recenter ? center(n) : Ax
  if (!recenter) Av = 0
  legend()
  kick()
}

function stepPeek(side) {
  const i = cur
  closeOthers(i); addLive(i)
  const P = side > 0 ? peekA(i) : peekB(i)
  const t = side > 0 ? tA[i] : tB[i]
  extendTo(P, side, t + LH, 1)
  let nt = t
  for (let k = 0; k < P.R.length; k++) if (P.R[k] > t + 0.5) { nt = P.R[k]; break }
  if (nt === t && P.complete && t < P.hmax + LH - 0.5) nt = P.hmax + LH
  if (side > 0) tA[i] = nt; else tB[i] = nt
  kick()
}

const rubber = x => 60 * (1 - 1 / (x / 60 + 1))

function onDown(x, y, t) {
  const i = hit(y)
  if (i < 0) return
  drag = { i, y0: y, started: false, side: 0, h0: 0, v: 0, lt: t, lh: 0 }
  canvas.style.cursor = 'grabbing'
}
function onMove(x, y, t) {
  if (!drag) { if (!MANUAL) { const c = hit(y) >= 0 ? 'grab' : 'default'; if (canvas.style.cursor !== c) canvas.style.cursor = c } return }
  const dy = y - drag.y0
  const i = drag.i
  if (!drag.started) {
    if (Math.abs(dy) < 4) return
    drag.started = true
    if (i !== cur) setCur(i, false); else { At = Ax; Av = 0; centered = false }
    closeOthers(i); addLive(i)
    drag.side = dy > 0 ? 1 : -1
    drag.h0 = drag.side > 0 ? hA[i] : hB[i]
    drag.lh = drag.h0; drag.lt = t
    const P = drag.side > 0 ? peekA(i) : peekB(i)
    extendTo(P, drag.side, drag.h0, 3)
  }
  const P = drag.side > 0 ? pA[i] : pB[i]
  let raw = drag.h0 + drag.side * dy
  if (raw < 0) raw = 0
  extendTo(P, drag.side, raw, 3)
  let h = raw
  if (P.complete) { const mx = P.hmax + LH; if (raw > mx) h = mx + rubber(raw - mx) }
  const dt = t - drag.lt
  if (dt > 0) { const vi = (h - drag.lh) / dt * 1000; drag.v = dt > 50 ? vi : drag.v * 0.35 + vi * 0.65; drag.lt = t; drag.lh = h }
  if (drag.side > 0) { hA[i] = h; tA[i] = h; vA[i] = 0 } else { hB[i] = h; tB[i] = h; vB[i] = 0 }
  kick()
}
function onUp(x, y, t) {
  const d = drag
  drag = null
  canvas.style.cursor = 'default'
  if (!d) return
  if (!d.started) { setCur(d.i, true); return }
  const i = d.i, side = d.side, P = side > 0 ? pA[i] : pB[i]
  const h = side > 0 ? hA[i] : hB[i]
  const v = t - d.lt > 60 ? 0 : d.v
  const proj = h + v * 0.1
  const R = P.R
  const thr = R.length >= 3 ? Math.max(R[2], 1.5 * LH) : P.complete ? P.hmax + LH * 0.5 : Infinity
  let target = 0
  if (proj >= thr) {
    let best = P.complete ? P.hmax + LH : R[R.length - 1], bd = Math.abs(proj - best)
    for (let k = 2; k < R.length; k++) { const dd = Math.abs(R[k] - proj); if (dd < bd) { bd = dd; best = R[k] } }
    target = best
  }
  if (side > 0) { tA[i] = target; vA[i] = v } else { tB[i] = target; vB[i] = v }
  kick()
}

function crit(x, v, t, w, dt) {
  const d = x - t, b = v + w * d, e = Math.exp(-w * dt), p = d + b * dt
  sx = t + p * e; sv = (b - w * p) * e
  if (d !== 0 && (d > 0) !== (sx - t > 0)) { sx = t; sv = 0 }
  if (Math.abs(sx - t) < 0.05 && Math.abs(sv) < 2) { sx = t; sv = 0 }
}

let demoT0 = -1, demoStep = 0, demoDrag = null
const SCRIPT = [
  { at: 500, drag: 1, dur: 700, k: 1.6 },
  { at: 1900, drag: -1, dur: 800, k: 4.4 },
  { at: 3500, key: 'ArrowRight' },
  { at: 4000, key: 'ArrowRight' },
  { at: 5000, key: 'Escape' },
  { at: 5900, key: 'j' },
  { at: 6700, drag: 1, dur: 900, k: 99 },
  { at: 8600, end: 1 },
]
function demoTick(t) {
  if (demoT0 < 0) demoT0 = t
  const e = t - demoT0
  if (demoDrag) {
    const p = Math.min(1, (e - demoDrag.at) / demoDrag.dur)
    const s = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2
    onMove(demoDrag.x, demoDrag.y + demoDrag.dist * s, t)
    if (p >= 1) { onUp(demoDrag.x, demoDrag.y + demoDrag.dist, t + 16); demoDrag = null }
  }
  while (demoStep < SCRIPT.length && SCRIPT[demoStep].at <= e) {
    const ev = SCRIPT[demoStep++]
    if (ev.end) return false
    if (ev.key) handleKey(ev.key)
    if (ev.drag) {
      const P = ev.drag > 0 ? peekA(cur) : peekB(cur)
      extendTo(P, ev.drag, 0, 5)
      const k = Math.min(Math.round(ev.k), P.R.length) - 1
      const goal = ev.k > 50 ? (extendTo(P, ev.drag, 1e4, 1), P.hmax + LH + 20) : (k >= 0 ? P.R[k] : 0) + (ev.k % 1) * LH * 0.8
      const L = sl(cur)
      demoDrag = { at: ev.at, dur: ev.dur, x: X0 + MW / 2, y: Ax + L.h / 2, dist: ev.drag * goal }
      onDown(demoDrag.x, demoDrag.y, t)
    }
  }
  return true
}

let demoOn = DEMO
function update(dt, t) {
  let moving = false
  if (demoOn) { demoOn = demoTick(t); moving = true }
  for (let k = 0; k < liveN; k++) {
    const i = liveList[k]
    const dA = drag && drag.started && drag.i === i && drag.side > 0, dB = drag && drag.started && drag.i === i && drag.side < 0
    if (!dA && (hA[i] !== tA[i] || vA[i] !== 0)) { crit(hA[i], vA[i], tA[i], W_PEEK, dt); hA[i] = sx < 0 ? 0 : sx; vA[i] = sx < 0 ? 0 : sv; moving = true }
    if (!dB && (hB[i] !== tB[i] || vB[i] !== 0)) { crit(hB[i], vB[i], tB[i], W_PEEK, dt); hB[i] = sx < 0 ? 0 : sx; vB[i] = sx < 0 ? 0 : sv; moving = true }
    if (dA || dB) moving = true
    if (!dA && !dB && hA[i] === 0 && hB[i] === 0 && tA[i] === 0 && tB[i] === 0) { liveFlag[i] = 0; liveList[k--] = liveList[--liveN] }
  }
  if (Ax !== At || Av !== 0) { crit(Ax, Av, At, W_CAM, dt); Ax = sx; Av = sv; moving = true }
  if (inkT < 1) { inkT += (1 - inkT) * (1 - Math.exp(-dt * 12)); if (inkT > 0.995) inkT = 1; moving = true }
  const tt = (hA[cur] > 1 || hB[cur] > 1 || (drag && drag.started)) ? 1 : 0
  if (trackA !== tt) { trackA += (tt - trackA) * (1 - Math.exp(-dt * 10)); if (Math.abs(trackA - tt) < 0.01) trackA = tt; moving = true }
  return moving
}

function drawItem(i, top) {
  const L = sl(i)
  const ink = i === cur ? DIM + (1 - DIM) * inkT : i === prevCur ? 1 - (1 - DIM) * inkT : DIM
  ctx.globalAlpha = ink
  for (let l = 0; l < L.lines.length; l++) {
    const y = top + l * LH
    if (y > -LH && y < H) ctx.fillText(L.lines[l], X0, y + BASE)
  }
  const ha = hA[i]
  if (ha > 0.01) {
    const P = pA[i], fr = P.frags, bot = top + L.h - LH
    for (let f = 0; f < fr.length; f++) {
      const F = fr[f]
      if (F.ext - LH > ha) break
      const a = clamp01((ha - F.rev) * 2 / LH + 1)
      const y = bot + F.ext
      if (a <= 0 || y < -LH || y > H) continue
      ctx.globalAlpha = CTX * a
      ctx.fillText(F.str, X0 + F.x, y + BASE)
    }
  }
  const hb = hB[i]
  if (hb > 0.01) {
    const fr = pB[i].frags
    for (let f = 0; f < fr.length; f++) {
      const F = fr[f]
      if (F.ext - LH > hb) continue
      const a = clamp01((hb - F.rev) * 2 / LH + 1)
      const y = top - F.ext
      if (a <= 0 || y < -LH || y > H) continue
      ctx.globalAlpha = CTX * a
      ctx.fillText(F.str, X0 + F.x, y + BASE)
    }
  }
  const c = top + L.h / 2 - H / 2, d = c < 0 ? -c : c
  if (d < bestD) { bestD = d; bestI = i }
}
let bestD = 0
function drawRule(y, m) {
  if (m >= 1 || y < -2 || y > H + 2) return
  ctx.globalAlpha = RULE * (1 - m)
  ctx.fillRect(X0 + MW / 2 - 16, Math.round(y) - 0.5, 32, 1)
}

function countLE(R, h) { let k = 0; while (k < R.length && R[k] <= h + 1) k++; return k }

function draw() {
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0)
  ctx.globalAlpha = 1
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, W, H)
  if (!nItems) return
  ctx.font = `${FS}px ${FAMILY}`
  ctx.fillStyle = fg
  bestD = Infinity
  let top = Ax
  for (let i = cur; i < nItems; i++) {
    if (top - eB(i) > H) break
    drawItem(i, top)
    if (i + 1 >= nItems) break
    const bot = top + sl(i).h + eA(i), g = gapAfter(i)
    drawRule(bot + g / 2, gapM)
    top = bot + g + eB(i + 1)
  }
  top = Ax
  for (let i = cur; i > 0; i--) {
    const g = gapAfter(i - 1), up = top - eB(i)
    drawRule(up - g / 2, gapM)
    top = up - g - eA(i - 1) - sl(i - 1).h
    if (top + sl(i - 1).h + eA(i - 1) < 0) break
    drawItem(i - 1, top)
  }
  if (fadeTop) {
    ctx.globalAlpha = 1
    ctx.fillStyle = fadeTop; ctx.fillRect(0, 0, W, 48)
    ctx.fillStyle = fadeBot; ctx.fillRect(0, H - 64, W, 64)
    ctx.fillStyle = fg
  }
  if (trackA > 0.01 && trackCanvas) {
    ctx.globalAlpha = trackA
    ctx.drawImage(trackCanvas, TX, TY, 8, TH)
    const s = items[cur]
    const kA = hA[cur] > 0 ? countLE(pA[cur].R, hA[cur]) : 0, kB = hB[cur] > 0 ? countLE(pB[cur].R, hB[cur]) : 0
    let y0 = TY + sentStart[s - kB] / nWords * TH, y1 = TY + sentStart[s + kA + 1] / nWords * TH
    if (y1 - y0 < 4) { const m = (y0 + y1) / 2; y0 = m - 2; y1 = m + 2 }
    ctx.globalAlpha = trackA * 0.9
    ctx.fillRect(TX, y0, 8, y1 - y0)
    const ya = TY + (sentStart[s] + sentStart[s + 1]) / 2 / nWords * TH
    ctx.fillRect(TX - 6, Math.round(ya) - 0.5, 4, 1)
  }
}

let fadeTop = null, fadeBot = null
function buildFades() {
  const t = ctx.createLinearGradient(0, 0, 0, 48), b = ctx.createLinearGradient(0, H - 64, 0, H)
  const c0 = bg + '00'
  t.addColorStop(0, bg); t.addColorStop(1, c0)
  b.addColorStop(0, c0); b.addColorStop(0.7, bg); b.addColorStop(1, bg)
  fadeTop = t; fadeBot = b
}
function buildTrack() {
  buildFades()
  TX = W - 28; TY = 56; TH = Math.max(40, H - 112)
  const c = document.createElement('canvas')
  c.width = 8 * DPR; c.height = Math.ceil(TH * DPR)
  const t = c.getContext('2d')
  t.scale(DPR, DPR)
  t.fillStyle = fg
  t.globalAlpha = 0.08
  t.fillRect(3, 0, 2, TH)
  t.globalAlpha = 0.4
  for (let p = 0; p < nPara; p++) if (paraHead[p]) t.fillRect(0, Math.round(sentStart[paraFirst[p]] / nWords * TH), 8, 1)
  t.globalAlpha = 0.16
  for (let i = 0; i < nItems; i++) t.fillRect(3, sentStart[items[i]] / nWords * TH, 2, 0.75)
  trackCanvas = c
}

function legend() { la.textContent = nItems ? `${term} · ${cur + 1} / ${nItems}` : '' }

function buildThread(t, keepSent) {
  const re = new RegExp('\\b' + t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')
  const arr = []
  for (let s = 0; s < nSent; s++) if (!paraHead[sentPara[s]] && re.test(sentText[s])) arr.push(s)
  if (!arr.length) return false
  term = t
  items = Int32Array.from(arr); nItems = items.length
  hA = new Float64Array(nItems); vA = new Float64Array(nItems); tA = new Float64Array(nItems)
  hB = new Float64Array(nItems); vB = new Float64Array(nItems); tB = new Float64Array(nItems)
  liveList = new Int32Array(nItems); liveFlag = new Uint8Array(nItems); liveN = 0
  slines = []; pA = []; pB = []
  drag = null; demoDrag = null
  if (keepSent >= 0) {
    let lo = 0, hi = nItems - 1
    while (lo < hi) { const m = (lo + hi) >> 1; if (items[m] < keepSent) lo = m + 1; else hi = m }
    cur = lo
  } else if (q.has('i')) cur = Math.min(nItems - 1, Math.max(0, Number(q.get('i'))))
  else {
    cur = Math.floor(nItems * 0.2)
    for (let i = cur; i < nItems - 1; i++) if (items[i] - items[i - 1] >= 7 && items[i + 1] - items[i] >= 4) { cur = i; break }
  }
  prevCur = -1; inkT = 1; centered = true
  Ax = At = center(cur); Av = 0
  buildTrack()
  legend()
  kick()
  return true
}

const rawCache = new Map()
async function loadText(name) {
  textName = name
  let raw = rawCache.get(name)
  if (!raw) { raw = await (await fetch(`../texts/${name}.txt`)).text(); rawCache.set(name, raw) }
  parse(raw)
  buildThread(TERMS[name], -1)
}

function resize() {
  DPR = Math.min(2, devicePixelRatio || 1)
  W = innerWidth; H = innerHeight
  canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR)
  const mw = Math.min(680, W - 80)
  if (mw !== MW) {
    MW = mw
    slines = []; pA = []; pB = []
    for (let k = 0; k < liveN; k++) { const j = liveList[k]; hA[j] = vA[j] = tA[j] = hB[j] = vB[j] = tB[j] = 0; liveFlag[j] = 0 }
    liveN = 0
  }
  X0 = Math.round((W - MW) / 2)
  if (nItems) { if (centered) Ax = At = center(cur); buildTrack() }
  kick()
}

function colors() {
  const cs = getComputedStyle(document.documentElement)
  bg = cs.getPropertyValue('--bg').trim() || bg
  fg = cs.getPropertyValue('--fg').trim() || fg
  if (nItems) buildTrack()
  kick()
}

function handleKey(k) {
  switch (k) {
    case 'j': case 'ArrowDown': setCur(cur + 1, true); return true
    case 'k': case 'ArrowUp': setCur(cur - 1, true); return true
    case 'l': case 'ArrowRight': stepPeek(1); return true
    case 'h': case 'ArrowLeft': stepPeek(-1); return true
    case 'Escape': closeAll(); return true
    case '/': input.value = term; input.className = ''; input.style.display = 'block'; input.focus(); input.select(); return true
    case '1': case '2': case '3': loadText(TEXTS[Number(k) - 1]); return true
  }
  return false
}

addEventListener('keydown', e => {
  if (e.target === input) {
    if (e.key === 'Enter') {
      const t = input.value.trim()
      if (t && buildThread(t, items[cur] ?? 0)) { input.style.display = 'none'; input.blur() } else input.className = 'bad'
    } else if (e.key === 'Escape') { input.style.display = 'none'; input.blur() }
    return
  }
  if (e.metaKey || e.ctrlKey || e.altKey) return
  if (handleKey(e.key)) e.preventDefault()
})
canvas.addEventListener('pointerdown', e => { canvas.setPointerCapture(e.pointerId); onDown(e.clientX, e.clientY, e.timeStamp) })
canvas.addEventListener('pointermove', e => onMove(e.clientX, e.clientY, e.timeStamp))
canvas.addEventListener('pointerup', e => onUp(e.clientX, e.clientY, e.timeStamp))
canvas.addEventListener('pointercancel', e => onUp(e.clientX, e.clientY, e.timeStamp))
let wheelT = 0
canvas.addEventListener('wheel', e => {
  e.preventDefault()
  if (drag) return
  Ax -= e.deltaY * (e.deltaMode === 1 ? LH : 1); At = Ax; Av = 0; centered = false
  clearTimeout(wheelT)
  wheelT = setTimeout(() => setCur(bestI, true), 160)
  kick()
}, { passive: false })
addEventListener('resize', resize)
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', colors)

const FT = new Float32Array(16384)
let ftN = 0, raf = 0, lastT = 0, vt = 0
window.__ft = () => Array.from(FT.subarray(0, Math.min(ftN, FT.length)))
window.__ftReset = () => { ftN = 0 }
window.__st = () => ({ cur, nItems, term, Ax, hA: hA[cur], hB: hB[cur], RA: pA[cur] ? pA[cur].R.slice(0, 8) : null, RB: pB[cur] ? pB[cur].R.slice(0, 8) : null, cA: pA[cur]?.complete, hmaxA: pA[cur]?.hmax, liveN, nSent, demo: demoOn, X0, MW })
window.__stats = () => {
  const g = []
  for (let i = 1; i < nItems; i++) g.push(items[i] - items[i - 1] - 1)
  g.sort((a, b) => a - b)
  const f = n => +(g.filter(x => x <= n).length / g.length).toFixed(2)
  return { nSent, nItems, gapMed: g[g.length >> 1], gapP90: g[Math.floor(g.length * 0.9)], le0: f(0), le3: f(3), le10: f(10), wordsPerSent: +(nWords / nSent).toFixed(1) }
}
window.__step = ms => { vt += ms; frame(vt) }

function kick() { if (!raf && !MANUAL) raf = requestAnimationFrame(frame) }
function frame(t) {
  raf = 0
  const t0 = performance.now()
  const dt = lastT ? Math.min(0.05, (t - lastT) / 1000) : 1 / 60
  lastT = t
  const moving = update(dt, t)
  draw()
  FT[ftN++ & 16383] = performance.now() - t0
  if (moving) kick(); else if (!MANUAL) lastT = 0
}

colors()
resize()
await loadText(textName)
if (FRAME >= 0) for (let i = 0; i < FRAME; i++) window.__step(1000 / 60)
else if (MANUAL) window.__step(1000 / 60)
window.__ready = true
