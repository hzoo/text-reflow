const FAMILY = '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif'
const FS = 20, LH = 32, MEASURE = 680, PG = 14, HG = 44, BASE = 23
const MIN_DWELL = 1.5, NEAR = 4, WPP = 300
const H_SENT = 34, H_ELIDE = 26, H_SEAM = 50, PIN_GAP = 10
const TAU = 0.12
const TEXTS = ['emerson-essays', 'darwin-origin', 'austen-pride']
const ROUTE = ['scroll', 'search', 'map', 'receipt']
const R_SCROLL = 0, R_SEARCH = 1, R_MAP = 2, R_RECEIPT = 3
const ABBR = new Set(['mr.', 'mrs.', 'ms.', 'dr.', 'st.', 'messrs.', 'mme.', 'mlle.', 'e.g.', 'i.e.', 'viz.', 'vol.', 'fig.', 'no.', 'p.', 'pp.', 'ch.', 'chap.', 'cf.', 'vs.', 'esq.', 'rev.', 'capt.', 'col.', 'gen.', 'lieut.', 'prof.', 'sp.'])

export function endsSentence(w, next) {
  if (!/[.!?][’”"')\]_]*$/.test(w)) return false
  const core = w.replace(/^[“"‘'(_[]+/, '').replace(/[’”"')\]_]+$/, '').toLowerCase()
  if (ABBR.has(core) || /^[a-z]\.$/.test(core)) return false
  return !next || /^[“"‘'(_[]*[A-Z0-9]/.test(next)
}

export function norm(v) {
  return v.toLowerCase().replace(/[^\p{L}’']/gu, '').replace(/[’']s$/, '').replace(/[’']/g, '')
}

function roman(t) {
  if (/^\d+$/.test(t)) return +t
  const V = { i: 1, v: 5, x: 10, l: 50, c: 100 }
  let n = 0
  t = t.toLowerCase()
  for (let i = 0; i < t.length; i++) { const a = V[t[i]], b = V[t[i + 1]] || 0; n += a < b ? -a : a }
  return n
}

export function parse(raw) {
  raw = raw.replace(/\r/g, '').replace(/\[Illustration[^\]]*?(Chapter [IVXLC]+)\.?\s*\]/g, '\n\n$1.\n\n').replace(/\[Illustration[^\]]{0,400}\]/g, '')
  const blocks = raw.split(/\n[ \t]*\n/)
  const vocab = new Map(), vStr = [], wId = [], wSent = [], sStart = [], pStart = [], pHead = []
  const cand = []
  let end = -1
  for (const block of blocks) {
    const text = block.replace(/\s+/g, ' ').trim()
    if (!/[A-Za-z]/.test(text)) continue
    const toks = text.split(' ')
    const head = (toks.length <= 10 && !/[a-z]/.test(text)) || (toks.length <= 12 && /^chapter\s+[\divxlc]+\b/i.test(text))
    if (head && end < 0 && /^(INDEX|GLOSSARY|APPENDIX)\b/.test(text)) end = sStart.length
    if (head) {
      let m = /^chapter\s+([\divxlc]+)\b/i.exec(text)
      if (m) cand.push([sStart.length, roman(m[1]), 'ch ' + roman(m[1])])
      else if ((m = /^([IVXLC]+)\.\s+([A-Z][A-Z\- ]+)$/.exec(text))) {
        const t = m[2].trim().toLowerCase().replace(/(^|[\s-])\p{L}/gu, c => c.toUpperCase())
        cand.push([sStart.length, roman(m[1]), t])
      }
    }
    pStart.push(sStart.length); pHead.push(head ? 1 : 0)
    let open = false
    for (let i = 0; i < toks.length; i++) {
      const t = toks[i].replace(/_/g, '') || toks[i]
      if (!open) { sStart.push(wId.length); open = true }
      let id = vocab.get(t)
      if (id === undefined) { id = vStr.length; vocab.set(t, id); vStr.push(t) }
      wId.push(id); wSent.push(sStart.length - 1)
      if (!head && endsSentence(t, toks[i + 1])) open = false
    }
  }
  const S = sStart.length
  sStart.push(wId.length); pStart.push(S)
  const last = new Map()
  for (const c of cand) last.set(c[1], c)
  if (end < 0) end = S
  const chaps = [...last.values()].filter(c => c[0] < end).sort((a, b) => a[0] - b[0])
  const sChap = new Int16Array(S).fill(-1)
  for (let c = 0; c < chaps.length; c++) {
    const a = chaps[c][0], b = c + 1 < chaps.length ? chaps[c + 1][0] : end
    for (let s = a; s < b; s++) sChap[s] = c
  }
  let body = chaps.length ? chaps[0][0] : 0
  while (body < S - 1 && pHead[upper(pStart, pHead.length, body) - 1]) body++
  return {
    vStr, vNorm: vStr.map(norm), NW: wId.length, S, P: pHead.length,
    wId: Int32Array.from(wId), wSent: Int32Array.from(wSent), sStart: Int32Array.from(sStart),
    pStart: Int32Array.from(pStart), pHead: Uint8Array.from(pHead),
    end, sChap, chapLabel: chaps.map(c => c[2]), chapS: Int32Array.from(chaps.map(c => c[0])), body,
  }
}

function upper(a, n, x) {
  let lo = 0, hi = n
  while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] <= x) lo = m + 1; else hi = m }
  return lo
}

function layout(D, ctx) {
  ctx.font = `${FS}px ${FAMILY}`
  const vw = new Float32Array(D.vStr.length)
  for (let v = 0; v < vw.length; v++) vw[v] = ctx.measureText(D.vStr[v]).width
  const space = ctx.measureText(' ').width
  const wX = new Float32Array(D.NW), wLine = new Int32Array(D.NW)
  const lStart = [], lY = []
  let y = 0
  for (let p = 0; p < D.P; p++) {
    const w0 = D.sStart[D.pStart[p]], w1 = D.sStart[D.pStart[p + 1]], head = D.pHead[p]
    const first = lStart.length
    y += p ? (head || D.pHead[p - 1] ? HG : PG) : 0
    lStart.push(w0); lY.push(y); y += LH
    let x = 0
    for (let i = w0; i < w1; i++) {
      const wd = vw[D.wId[i]]
      if (x > 0 && x + wd > MEASURE) { lStart.push(i); lY.push(y); y += LH; x = 0 }
      wX[i] = x; wLine[i] = lStart.length - 1; x += wd + space
    }
    if (head) {
      for (let l = first; l < lStart.length; l++) {
        const a = lStart[l], b = l + 1 < lStart.length ? lStart[l + 1] : w1
        const sh = (MEASURE - (wX[b - 1] + vw[D.wId[b - 1]])) / 2
        for (let i = a; i < b; i++) wX[i] += sh
      }
    }
  }
  const L = lStart.length
  lStart.push(D.NW); lY.push(y)
  const lFS = new Int32Array(L), lLS = new Int32Array(L)
  for (let l = 0; l < L; l++) { lFS[l] = D.wSent[lStart[l]]; lLS[l] = D.wSent[lStart[l + 1] - 1] }
  Object.assign(D, { vw, space, wX, wLine, L, lStart: Int32Array.from(lStart), lineY: Float64Array.from(lY), lFS, lLS })
}

export function coalesce(stopS, stopBy, stopTerm, n) {
  const spans = []
  for (let k = 0; k < n; k++) {
    const s = stopS[k], sp = spans[spans.length - 1]
    if (sp && Math.abs(s - sp.last) <= NEAR) { sp.last = s; sp.stops++; continue }
    spans.push({ first: s, last: s, by: stopBy[k], term: stopTerm[k], stops: 1 })
  }
  return spans
}

if (typeof document !== 'undefined') boot()

function boot() {
  const qs = new URLSearchParams(location.search)
  const cv = document.querySelector('canvas'), ctx = cv.getContext('2d', { alpha: false })
  const findEl = document.getElementById('find')
  const demo = qs.has('demo'), manual = qs.has('frame') || qs.has('manual')
  const mq = matchMedia('(prefers-color-scheme: dark)')
  const cache = new Map()
  const ft = new Float32Array(8192)
  let ftN = 0
  let W = 0, H = 0, dpr = 1, colX = 0, stripX = 0, stripTop = 28, stripH = 100
  let D = null, textIdx = 1, C = null
  let focus = 0, view = 0, off = 0, clock = 0, dirty = true
  let wheelAt = -1, wheeling = false, hoverStrip = -1
  let term = '', mv = null

  const CAP = 4096
  const logS = new Int32Array(CAP), logBy = new Uint8Array(CAP), logDwell = new Float32Array(CAP), logTerm = new Array(CAP)
  let logN = 0, arrivedAt = 0, curBy = R_SCROLL, curTerm = ''
  const stats = { opens: 0, refusals: 0, resumes: 0, returns: 0, scrubs: 0 }

  let active = false, closing = false, openT = 0, openTarget = 0, openClock = 0
  let entries = [], sentE = [], selK = 0, spans = []
  let entTy = null, entCy = null
  let rwI = null, rwE = null, rwX = null, rwIn = null, rwDelay = null, px = null, py = null, pa = null, rwN = 0
  let inR = null
  let dragY = null, dragAcc = 0, dragMoved = false
  let wheelAcc = 0

  function theme() {
    C = mq.matches ? { bg: '#14130f', ink: '#e7e2d6', acc: '#e39a62', band: 'rgba(20,19,15,0.92)' } : { bg: '#f7f4ed', ink: '#1c1a16', acc: '#b4502a', band: 'rgba(247,244,237,0.92)' }
    dirty = true
  }

  function resize() {
    dpr = Math.min(2, devicePixelRatio || 1)
    W = innerWidth; H = innerHeight
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr)
    cv.style.width = W + 'px'; cv.style.height = H + 'px'
    colX = Math.round((W - MEASURE) / 2)
    stripX = W - 22; stripTop = 28; stripH = Math.max(50, H - 56)
    if (active) placeColumn()
    dirty = true
  }

  const stripY = wi => stripTop + wi / D.NW * stripH
  const sentMidW = s => (D.sStart[s] + D.sStart[s + 1]) * 0.5
  function fcY(s) {
    const a = D.wLine[D.sStart[s]], b = D.wLine[D.sStart[s + 1] - 1]
    return (D.lineY[a] + D.lineY[b] + LH) / 2
  }
  const shiftNow = () => H / 2 - fcY(view) + off

  function moveView(s) {
    if (s === view) return
    off += fcY(s) - fcY(view)
    off = Math.max(-H * 1.1, Math.min(H * 1.1, off))
    view = s; dirty = true
  }

  function setFocus(s, by, t) {
    s = Math.max(0, Math.min(D.S - 1, s))
    if (s === focus) return
    const dwell = clock - arrivedAt
    if (dwell >= MIN_DWELL && logN < CAP) { logS[logN] = focus; logBy[logN] = curBy; logTerm[logN] = curTerm; logDwell[logN] = dwell; logN++ }
    focus = s; arrivedAt = clock; curBy = by; curTerm = t || ''
    moveView(s)
  }

  function buildSpans() {
    const n = logN
    logS[n] = focus; logBy[n] = curBy; logTerm[n] = curTerm
    return coalesce(logS, logBy, logTerm, n + 1)
  }

  function chapName(s) { const c = D.sChap[s]; return c >= 0 ? D.chapLabel[c] : s >= D.end ? 'index' : 'front' }

  function seamLabel(a, b) {
    const dw = D.sStart[b.first] - D.sStart[a.last]
    const pp = Math.max(1, Math.round(Math.abs(dw) / WPP))
    const ca = chapName(a.last), cb = chapName(b.first)
    const route = ROUTE[b.by] + (b.by === R_SEARCH && b.term ? ` “${b.term}”` : '')
    return `${dw < 0 ? '−' : '+'}${pp} pp  ·  ${ca === cb ? ca : ca + ' → ' + cb}  ·  via ${route}`
  }

  function openReceipt() {
    spans = buildSpans()
    if (spans.length < 2) { stats.refusals++; return false }
    stats.opens++
    entries = []; sentE = []
    for (let i = 0; i < spans.length; i++) {
      const sp = spans[i]
      if (i > 0) entries.push({ kind: 2, h: H_SEAM, label: seamLabel(spans[i - 1], sp), s: sp.first })
      sentE.push(entries.length); entries.push({ kind: 0, h: H_SENT, s: sp.first, span: i })
      if (sp.last !== sp.first) {
        const n = Math.abs(sp.last - sp.first) - 1
        if (n > 0) entries.push({ kind: 1, h: H_ELIDE, label: (sp.last < sp.first ? '−' : '+') + n.toLocaleString('en'), s: sp.first })
        sentE.push(entries.length); entries.push({ kind: 0, h: H_SENT, s: sp.last, span: i })
      }
    }
    ctx.font = `italic 12.5px ${FAMILY}`
    for (const e of entries) if (e.kind) e.lw = ctx.measureText(e.label).width
    let nw = 0
    for (const k of sentE) { const s = entries[k].s; nw += D.sStart[s + 1] - D.sStart[s] }
    rwI = new Int32Array(nw); rwE = new Int32Array(nw); rwX = new Float32Array(nw); rwIn = new Uint8Array(nw)
    rwDelay = new Float32Array(nw); px = new Float32Array(nw); py = new Float32Array(nw); pa = new Float32Array(nw)
    inR.fill(0)
    const ell = D.vw[D.ellId], shift = shiftNow()
    let j = 0
    for (let q = 0; q < sentE.length; q++) {
      const k = sentE[q], e = entries[k], s = e.s
      inR[s] = 1
      let x = 0, clipped = false
      const fromBottom = sentE.length - 1 - q
      for (let i = D.sStart[s], c = 0; i < D.sStart[s + 1]; i++, c++) {
        const wd = D.vw[D.wId[i]]
        rwI[j] = i; rwE[j] = k
        if (!clipped && x + wd <= MEASURE - ell - 6) { rwX[j] = x; rwIn[j] = 1; x += wd + D.space }
        else { clipped = true; rwIn[j] = 0 }
        rwDelay[j] = Math.min(0.5, fromBottom * 0.045) + c * 0.012
        home(i, shift, s)
        px[j] = hx; py[j] = hy; pa[j] = ha
        j++
      }
      e.lw = x - D.space; e.clipped = clipped; e.delay = Math.min(0.5, fromBottom * 0.045)
    }
    for (let k = entries.length - 1, d = 0; k >= 0; k--) { if (entries[k].kind) entries[k].delay = d; else d = entries[k].delay }
    rwN = nw
    entTy = new Float32Array(entries.length); entCy = new Float32Array(entries.length)
    selK = sentE.length - 1
    placeColumn()
    for (let k = 0; k < entries.length; k++) {
      const s = entries[k].s, hy0 = D.lineY[D.wLine[D.sStart[s]]] + shift
      entCy[k] = hy0 > -LH && hy0 < H ? hy0 : entTy[k]
    }
    active = true; closing = false; openTarget = 1; openClock = clock
    dirty = true
    return true
  }

  function placeColumn() {
    const ek = sentE[selK], s = entries[ek].s
    const shiftT = H / 2 - fcY(s)
    const a = D.wLine[D.sStart[s]], b = D.wLine[D.sStart[s + 1] - 1]
    let y = D.lineY[a] + shiftT - PIN_GAP
    entTy[ek] = D.lineY[a] + shiftT
    for (let k = ek - 1; k >= 0; k--) { y -= entries[k].h; entTy[k] = y }
    y = D.lineY[b] + LH + shiftT + PIN_GAP
    for (let k = ek + 1; k < entries.length; k++) { entTy[k] = y; y += entries[k].h }
  }

  function scrub(d) {
    if (!active || closing) return
    const k = Math.max(0, Math.min(sentE.length - 1, selK + d))
    if (k === selK) return
    selK = k; stats.scrubs++
    moveView(entries[sentE[selK]].s)
    placeColumn(); dirty = true
  }

  function closeReceipt(resume) {
    if (!active || closing) return
    if (resume) {
      const s = entries[sentE[selK]].s
      if (s !== focus) { stats.resumes++; setFocus(s, R_RECEIPT) } else stats.returns++
    } else { stats.returns++; moveView(focus) }
    closing = true; openTarget = 0; dirty = true
  }

  let hx = 0, hy = 0, ha = 0
  function home(i, shift, s) {
    const y = D.lineY[D.wLine[i]] + shift
    hx = colX + D.wX[i]
    if (y < -LH * 2 || y > H + LH) { hy = y < 0 ? -LH * 2 : H + LH; ha = 0; return }
    hy = y
    ha = s === view ? 1 : 0.66 * (1 - 0.93 * openT)
  }

  function update(dt) {
    clock += dt
    if (demo) demoStep(dt)
    if (wheeling && clock - wheelAt > 0.16) { wheeling = false; settle() }
    if (off !== 0 && !wheeling) {
      off *= Math.exp(-dt / 0.1)
      if (Math.abs(off) < 0.25) off = 0
      dirty = true
    }
    if (openT !== openTarget) {
      openT += (openTarget - openT) * (1 - Math.exp(-dt / 0.14))
      if (Math.abs(openT - openTarget) < 0.002) openT = openTarget
      dirty = true
    }
    if (active) stepReceipt(dt)
  }

  function stepReceipt(dt) {
    const k = 1 - Math.exp(-dt / TAU), kA = 1 - Math.exp(-dt / 0.07), shift = shiftNow()
    let maxd = 0
    for (let e = 0; e < entries.length; e++) entCy[e] += (entTy[e] - entCy[e]) * k
    const selE = sentE[selK], t0 = clock - openClock
    for (let j = 0; j < rwN; j++) {
      const i = rwI[j], e = rwE[j]
      let tx, ty, ta
      if (closing || e === selE || !rwIn[j] || t0 < rwDelay[j]) {
        home(i, shift, entries[e].s); tx = hx; ty = hy; ta = ha
      } else { tx = colX + rwX[j]; ty = entTy[e]; ta = 0.86 * openT }
      const dx = tx - px[j], dy = ty - py[j]
      px[j] += dx * k; py[j] += dy * k; pa[j] += (ta - pa[j]) * (ta < pa[j] ? kA : k)
      const d = Math.abs(dx) + Math.abs(dy)
      if (d > maxd) maxd = d
    }
    dirty = true
    if (closing && openT === 0 && maxd < 0.6) { active = false; closing = false; entries = []; sentE = []; rwN = 0; inR.fill(0) }
  }

  function settle() {
    const yc = fcY(view) - off
    const l = Math.max(0, Math.min(D.L - 1, upper(D.lineY, D.L, yc) - 1))
    let best = focus, bd = Infinity
    for (let ll = Math.max(0, l - 1); ll <= Math.min(D.L - 1, l + 1); ll++)
      for (let s = D.lFS[ll]; s <= D.lLS[ll]; s++) { const dd = Math.abs(fcY(s) - yc); if (dd < bd) { bd = dd; best = s } }
    setFocus(best, R_SCROLL)
  }

  function render() {
    const k = dpr
    ctx.setTransform(k, 0, 0, k, 0, 0)
    ctx.globalAlpha = 1
    ctx.fillStyle = C.bg; ctx.fillRect(0, 0, W, H)
    const shift = shiftNow()
    const L = D.L, wX = D.wX, wId = D.wId, wSent = D.wSent, vStr = D.vStr, lStart = D.lStart, lineY = D.lineY
    ctx.font = `${FS}px ${FAMILY}`
    ctx.textBaseline = 'alphabetic'
    const dimA = 0.66 * (1 - 0.93 * openT)
    let fill = '', alpha = -1
    for (let l = Math.max(0, upper(lineY, L, -shift - LH) - 1); l < L && lineY[l] + shift < H; l++) {
      const sy = lineY[l] + shift + BASE
      for (let i = lStart[l], e = lStart[l + 1]; i < e; i++) {
        const s = wSent[i]
        if (active && inR[s]) continue
        const a = s === view ? 1 : dimA
        if (a < 0.01) continue
        if (a !== alpha) ctx.globalAlpha = alpha = a
        const c = mv && mv[wId[i]] ? C.acc : C.ink
        if (c !== fill) ctx.fillStyle = fill = c
        ctx.fillText(vStr[wId[i]], colX + wX[i], sy)
      }
    }
    if (active) drawReceipt(shift)
    drawStrip(shift)
    if (hoverStrip >= 0 && !active) drawPeek(hoverStrip)
    ctx.globalAlpha = 1
  }

  function drawReceipt(shift) {
    const selE = sentE[selK], o = openT, t0 = clock - openClock
    const vis = en => { const v = (t0 - en.delay - 0.12) / 0.3; return o * (v < 0 ? 0 : v > 1 ? 1 : v) }
    ctx.fillStyle = C.bg
    for (let e = 0; e < entries.length; e++) {
      if (e === selE) continue
      const y = entCy[e]
      if (y > -60 && y < H) { ctx.globalAlpha = 0.9 * vis(entries[e]); ctx.fillRect(colX - 12, y, MEASURE + 24, entries[e].h) }
    }
    ctx.lineWidth = 1
    ctx.strokeStyle = C.ink
    for (let q = 0; q < sentE.length; q++) {
      const e = sentE[q], en = entries[e]
      const sy = e === selE ? H / 2 + off : entCy[e] + LH / 2 + 2
      if (sy < -40 || sy > H + 40) continue
      const sx = e === selE ? colX + MEASURE + 14 : colX + en.lw + 14
      const ex = stripX - 6, ey = stripY(sentMidW(en.s))
      const dx = ex - sx
      ctx.globalAlpha = (e === selE ? 0.45 : 0.2) * vis(en)
      ctx.strokeStyle = e === selE ? C.acc : C.ink
      ctx.beginPath(); ctx.moveTo(sx, sy); ctx.bezierCurveTo(sx + dx * 0.55, sy, ex - dx * 0.35, ey, ex, ey); ctx.stroke()
    }
    ctx.font = `italic 12.5px ${FAMILY}`
    ctx.fillStyle = C.ink
    for (let e = 0; e < entries.length; e++) {
      const en = entries[e]
      if (!en.kind) continue
      const y = entCy[e]
      if (y < -60 || y > H + 10) continue
      if (en.kind === 1) {
        const v = vis(en)
        ctx.globalAlpha = 0.5 * v
        ctx.fillText(en.label, colX, y + 17)
        ctx.globalAlpha = 0.18 * v
        ctx.fillRect(colX + en.lw + 8, y + 13, 24, 1)
      } else {
        const cy = y + H_SEAM / 2, cx = colX + MEASURE / 2, half = en.lw / 2 + 14
        const v = vis(en)
        ctx.globalAlpha = 0.6 * v
        ctx.fillText(en.label, cx - en.lw / 2, cy + 4)
        ctx.globalAlpha = 0.3 * v
        ctx.strokeStyle = C.ink
        ctx.beginPath()
        tear(colX, cx - half, cy); tear(cx + half, colX + MEASURE, cy)
        ctx.stroke()
      }
    }
    ctx.font = `${FS}px ${FAMILY}`
    let fill = '', alpha = -1
    const wId = D.wId, vStr = D.vStr
    for (let j = 0; j < rwN; j++) {
      const a = pa[j], y = py[j]
      if (a < 0.01 || y < -LH || y > H) continue
      if (a !== alpha) ctx.globalAlpha = alpha = a
      const c = mv && mv[wId[rwI[j]]] ? C.acc : C.ink
      if (c !== fill) ctx.fillStyle = fill = c
      ctx.fillText(vStr[wId[rwI[j]]], px[j], y + BASE)
    }
    ctx.fillStyle = C.ink
    for (let q = 0; q < sentE.length; q++) {
      const e = sentE[q], en = entries[e]
      if (e === selE || !en.clipped || closing) continue
      ctx.globalAlpha = 0.5 * vis(en)
      ctx.fillText('…', colX + en.lw + 4, entCy[e] + BASE)
    }
  }

  function tear(x0, x1, y) {
    if (x1 - x0 < 8) return
    ctx.moveTo(x0, y)
    let up = true
    for (let x = x0 + 4; x < x1; x += 4) { ctx.lineTo(x, y + (up ? -2 : 2)); up = !up }
    ctx.lineTo(x1, y)
  }

  function drawStrip(shift) {
    const x = stripX, sw = 6
    ctx.globalAlpha = 0.08; ctx.fillStyle = C.ink
    ctx.fillRect(x, stripTop, sw, stripH)
    ctx.globalAlpha = 0.05
    ctx.fillRect(x, stripTop, sw, stripY(D.sStart[D.body]) - stripTop)
    if (D.end < D.S) ctx.fillRect(x, stripY(D.sStart[D.end]), sw, stripTop + stripH - stripY(D.sStart[D.end]))
    ctx.globalAlpha = 0.35
    for (let c = 0; c < D.chapS.length; c++) ctx.fillRect(x - 3, Math.round(stripY(D.sStart[D.chapS[c]])), sw + 3, 1)
    if (active) {
      ctx.fillStyle = C.ink
      for (let i = 0; i < spans.length; i++) {
        const sp = spans[i], a = Math.min(sp.first, sp.last), b = Math.max(sp.first, sp.last)
        const y0 = stripY(D.sStart[a]), y1 = Math.max(y0 + 2, stripY(D.sStart[b + 1]))
        ctx.globalAlpha = 0.7 * openT
        ctx.fillRect(x, y0, sw, y1 - y0)
      }
    }
    const la = Math.max(0, upper(D.lineY, D.L, -shift) - 1), lb = Math.min(D.L - 1, upper(D.lineY, D.L, H - shift))
    const vy0 = stripY(D.lStart[la]), vy1 = Math.max(vy0 + 2, stripY(D.lStart[lb + 1]))
    ctx.globalAlpha = 0.6; ctx.fillStyle = C.ink
    ctx.fillRect(x - 7, vy0, 1.5, vy1 - vy0)
    ctx.globalAlpha = 1; ctx.fillStyle = C.acc
    ctx.fillRect(x - 10, Math.round(stripY(sentMidW(view))) - 0.75, sw + 10, 1.5)
  }

  function drawPeek(s) {
    const y = H - 74
    ctx.globalAlpha = 1; ctx.fillStyle = C.band
    ctx.fillRect(colX - 24, y - 8, MEASURE + 48, LH + 16)
    ctx.font = `${FS}px ${FAMILY}`; ctx.fillStyle = C.ink; ctx.globalAlpha = 0.9
    let x = 0
    const ell = D.vw[D.ellId]
    for (let i = D.sStart[s]; i < D.sStart[s + 1]; i++) {
      const wd = D.vw[D.wId[i]]
      if (x + wd > MEASURE - ell - 6) { ctx.fillText('…', colX + x, y + BASE); break }
      ctx.fillText(D.vStr[D.wId[i]], colX + x, y + BASE); x += wd + D.space
    }
    ctx.globalAlpha = 0.3; ctx.strokeStyle = C.ink; ctx.lineWidth = 1
    const ey = stripY(sentMidW(s))
    ctx.beginPath(); ctx.moveTo(colX + MEASURE + 28, y + LH / 2); ctx.lineTo(stripX - 6, ey); ctx.stroke()
  }

  function frame(now) {
    if (!D) { if (!manual) requestAnimationFrame(frame); return }
    const t0 = performance.now()
    const dt = manual || demo ? 1 / 60 : Math.min(0.05, (now - (frame.last ?? now)) / 1000)
    frame.last = now
    update(dt)
    if (dirty) { render(); dirty = false; ft[ftN++ & 8191] = performance.now() - t0 }
    if (!manual) requestAnimationFrame(frame)
  }

  function matchVocab(t) {
    t = norm(t)
    if (!t) return null
    const m = new Uint8Array(D.vStr.length)
    let any = 0
    for (let v = 0; v < m.length; v++) { const n = D.vNorm[v]; if (n === t || n === t + 's' || n === t + 'es') { m[v] = 1; any = 1 } }
    return any ? m : null
  }

  function sentHas(s) {
    for (let i = D.sStart[s]; i < D.sStart[s + 1]; i++) if (mv[D.wId[i]]) return true
    return false
  }

  function nextMatch(dir) {
    if (!mv) return
    for (let k = 1; k < D.S; k++) {
      const s = ((focus + dir * k) % D.S + D.S) % D.S
      if (s >= D.body && s < D.end && sentHas(s)) { setFocus(s, R_SEARCH, term); return }
    }
  }

  function search(t) {
    term = t.trim(); mv = matchVocab(term)
    if (mv) nextMatch(1)
    dirty = true
  }

  function stripSent(my) {
    const f = Math.min(1, Math.max(0, (my - stripTop) / stripH))
    return D.wSent[Math.min(D.NW - 1, Math.floor(f * D.NW))]
  }
  const inStrip = x => x > stripX - 18

  async function loadText(i, at) {
    textIdx = i
    let E = cache.get(i)
    if (!E) {
      const raw = await (await fetch(`../texts/${TEXTS[i]}.txt`)).text()
      E = parse(raw); layout(E, ctx)
      ctx.font = `${FS}px ${FAMILY}`
      E.ellId = E.vStr.length; E.vStr.push('…'); E.vNorm.push('')
      const vw = new Float32Array(E.vStr.length); vw.set(E.vw); vw[E.ellId] = ctx.measureText('…').width; E.vw = vw
      cache.set(i, E)
    }
    D = E
    inR = new Uint8Array(D.S)
    active = closing = false; openT = openTarget = 0; entries = []; sentE = []; rwN = 0
    logN = 0; term = ''; mv = null
    focus = view = Math.min(D.S - 1, D.body + Math.floor((D.S - D.body) * at)); off = 0
    arrivedAt = clock; curBy = R_SCROLL; curTerm = ''
    dirty = true
  }

  function simulate(plan) {
    for (const st of plan) {
      const [op, a, b] = st
      if (op === 'read') for (let n = 0; n < a; n++) { clock += b || 2.4; setFocus(focus + 1, R_SCROLL) }
      else if (op === 'skim') for (let n = 0; n < a; n++) { clock += 0.3; setFocus(focus + 1, R_SCROLL) }
      else if (op === 'search') { clock += 1; search(a); for (let n = 1; n < (b || 1); n++) { clock += 0.6; nextMatch(1) } }
      else if (op === 'map') { clock += 1; setFocus(D.wSent[Math.floor(a * D.NW)], R_MAP) }
      else if (op === 'dwell') clock += a
    }
    clock += 2.4
    off = 0; dirty = true
  }

  const PLANS = {
    0: [['read', 4], ['search', 'heroism', 2], ['read', 3], ['map', 0.62], ['read', 2], ['search', 'friendship', 3], ['read', 4], ['search', 'circle', 2], ['read', 2]],
    1: [['read', 5], ['search', 'pigeon', 2], ['read', 4], ['map', 0.58], ['read', 3], ['search', 'cuckoo', 2], ['read', 3], ['search', 'bees', 3], ['read', 2]],
    2: [['read', 5], ['search', 'pemberley', 1], ['read', 3], ['search', 'wickham', 4], ['read', 2], ['map', 0.8], ['read', 4], ['search', 'letter', 3], ['read', 2]],
  }

  let demoT = 0, demoI = 0
  const DEMO = [
    [0.0, () => simulate(PLANS[textIdx])],
    [0.6, () => openReceipt()],
    [2.2, () => scrub(-1)], [2.9, () => scrub(-1)], [3.6, () => scrub(-1)], [4.3, () => scrub(-1)],
    [5.2, () => scrub(1)],
    [6.0, () => closeReceipt(true)],
  ]
  function demoStep(dt) {
    demoT += dt
    while (demoI < DEMO.length && DEMO[demoI][0] <= demoT) DEMO[demoI++][1]()
  }

  addEventListener('mousemove', e => {
    if (!D) return
    if (dragY !== null) {
      dragAcc += dragY - e.clientY; dragY = e.clientY
      while (dragAcc > 36) { dragAcc -= 36; scrub(-1); dragMoved = true }
      while (dragAcc < -36) { dragAcc += 36; scrub(1); dragMoved = true }
      return
    }
    const s = !active && inStrip(e.clientX) ? stripSent(e.clientY) : -1
    cv.style.cursor = s >= 0 ? 'pointer' : ''
    if (s !== hoverStrip) { hoverStrip = s; dirty = true }
  })
  cv.addEventListener('mouseleave', () => { if (hoverStrip >= 0) { hoverStrip = -1; dirty = true } })
  cv.addEventListener('pointerdown', e => {
    if (!D) return
    if (active && !closing) { dragY = e.clientY; dragAcc = 0; dragMoved = false; cv.setPointerCapture(e.pointerId); return }
    if (inStrip(e.clientX)) { setFocus(stripSent(e.clientY), R_MAP); hoverStrip = -1 }
  })
  cv.addEventListener('pointerup', e => {
    if (dragY === null) return
    dragY = null
    if (!dragMoved) {
      let best = -1, bd = 24
      for (let q = 0; q < sentE.length; q++) { const d = Math.abs(entCy[sentE[q]] + LH / 2 - e.clientY); if (d < bd) { bd = d; best = q } }
      if (best >= 0 && best !== selK) { selK = best; moveView(entries[sentE[selK]].s); placeColumn() }
      else if (best < 0 && Math.abs(e.clientY - H / 2) > 80) { closeReceipt(false); return }
    }
    closeReceipt(true)
  })
  addEventListener('wheel', e => {
    if (!D) return
    e.preventDefault()
    const dy = e.deltaMode === 1 ? e.deltaY * LH : e.deltaMode === 2 ? e.deltaY * H : e.deltaY
    if (active) {
      wheelAcc += dy
      while (wheelAcc > 50) { wheelAcc -= 50; scrub(1) }
      while (wheelAcc < -50) { wheelAcc += 50; scrub(-1) }
      return
    }
    const fc = fcY(view)
    off = Math.max(fc - D.lineY[D.L], Math.min(fc, off - dy))
    wheeling = true; wheelAt = clock; dirty = true
  }, { passive: false })

  findEl.addEventListener('keydown', e => {
    if (e.key === 'Enter') { search(findEl.value); findEl.blur() }
    else if (e.key === 'Escape') findEl.blur()
    e.stopPropagation()
  })
  findEl.addEventListener('blur', () => findEl.classList.remove('on'))

  addEventListener('keydown', e => {
    if (!D || e.metaKey || e.ctrlKey || e.altKey) return
    const k = e.key
    if (active) {
      if (k === 'k' || k === 'ArrowUp') scrub(-1)
      else if (k === 'j' || k === 'ArrowDown') scrub(1)
      else if (k === 'K' || k === 'Home') scrub(-selK)
      else if (k === 'J' || k === 'End') scrub(sentE.length)
      else if (k === 'Enter') closeReceipt(true)
      else if (k === 'Escape' || k === 'r') closeReceipt(false)
      else return
      e.preventDefault(); return
    }
    if (k === 'j' || k === 'ArrowDown') setFocus(focus + 1, R_SCROLL)
    else if (k === 'k' || k === 'ArrowUp') setFocus(focus - 1, R_SCROLL)
    else if (k === 'n') nextMatch(1)
    else if (k === 'N') nextMatch(-1)
    else if (k === 'r') openReceipt()
    else if (k === 'Escape') { term = ''; mv = null; dirty = true }
    else if (k === '/') { e.preventDefault(); findEl.classList.add('on'); findEl.value = term; findEl.focus(); findEl.select() }
    else if (k === '1' || k === '2' || k === '3') loadText(+k - 1, 0.1)
    else return
    e.preventDefault()
  })

  mq.addEventListener('change', theme)
  addEventListener('resize', resize)
  theme(); resize()

  const ti = qs.has('text') ? Math.max(0, TEXTS.indexOf(qs.get('text'))) : 1
  loadText(ti, qs.has('at') ? +qs.get('at') : 0.12).then(() => {
    window.__ft = () => Array.from(ft.subarray(0, Math.min(ftN, 8192)))
    window.__ftReset = () => { ftN = 0 }
    window.__advance = n => { for (let i = 0; i < n; i++) frame(performance.now()); if (dirty) render() }
    window.__sim = plan => simulate(plan || PLANS[textIdx])
    window.__open = () => openReceipt()
    window.__scrub = d => scrub(d)
    window.__close = r => closeReceipt(r)
    window.__plans = PLANS
    window.__reset = at => loadText(textIdx, at)
    window.__state = () => ({ focus, view, S: D.S, NW: D.NW, body: D.body, chapters: D.chapLabel, active, selK, logN, stats, spans: buildSpans().map(s => ({ ...s, chA: chapName(s.first), chB: chapName(s.last) })), entries: entries.map((e, k) => ({ kind: e.kind, s: e.s, label: e.label, y: entTy ? Math.round(entTy[k]) : 0 })), sentE: sentE.slice() })
    window.__text = s => { let o = ''; for (let i = D.sStart[s]; i < D.sStart[s + 1]; i++) o += D.vStr[D.wId[i]] + ' '; return o }
    if (manual) window.__advance(+(qs.get('frame') || 0))
    else requestAnimationFrame(frame)
  })
}
