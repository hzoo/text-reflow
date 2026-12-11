const STACK = '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif'
const BF = 20, LH = 30, MEASURE = 680, PGAP = 12
const TF = 26, TLH = 36, TGAP = 64
const OF = 11, OLH = OF * 1.25, TFLOOR = 14
const GLOSS_W = 250, GUT = 170, PITCH = MEASURE + GUT
const ZMAX = 1.6
const RULES = ['A', 'B', 'C']
const TEXTS = ['emerson-essays', 'darwin-origin', 'austen-pride']

const qs = new URLSearchParams(location.search)
const cv = document.getElementById('c')
const ctx = cv.getContext('2d', { alpha: false })
const mq = matchMedia('(prefers-color-scheme: dark)')
let C
const palette = () => {
  C = mq.matches
    ? { bg: '#121212', fg: '#dcd6cb', title: '#e3ad6f', acc: '#e3ad6f', leg: 'rgba(220,214,203,0.32)', plate: 'rgba(18,18,18,0.9)' }
    : { bg: '#f7f4ee', fg: '#1f1d1a', title: '#8a3b12', acc: '#c0561c', leg: 'rgba(31,29,26,0.38)', plate: 'rgba(247,244,238,0.92)' }
}
palette()
mq.addEventListener('change', () => { palette(); dirty = true })

let W = 0, H = 0, DPR = 1
let rule = Math.max(0, RULES.indexOf((qs.get('rule') || 'C').toUpperCase()))
let Z = +(qs.get('z') || 1), ZT = Z, CY = 0, CYT = 0
let dirty = true, ready = false, textName = ''

let wStr, wW, wX, wC
let pFW, pEW, pOE, pFL, pEL, pTop, pBot, pTitle, pSeg, pLabel, NP = 0
let lY, lX0, lW, lFW, lEW, lP, lStr, NL = 0
let titles = [], segs = [], docH = 0, spB = 0, spT = 0
let MAPALIGNED = true, mX, mY, MS = 0.1, MX0 = 0, MY0 = 0, ZF = 0.25, labLines = []
let pSkip, pBandFull, pBandPart, pBandFrac
const olL = new Int16Array(4096), olX = new Float32Array(4096)
let O_lines = 0, O_full = 0, O_frac = 0, O_shown = 0
const strCache = new Map()

const clamp = (x, a, b) => x < a ? a : x > b ? b : x
const smooth = x => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x) }

const ROMAN = { I: 1, V: 5, X: 10, L: 50, C: 100 }
const roman = s => { let n = 0; for (let i = 0; i < s.length; i++) { const a = ROMAN[s[i]], b = ROMAN[s[i + 1]] || 0; n += a < b ? -a : a } return n }
const keyOf = t => t.toUpperCase().replace(/\b[IVXLC]+\b/g, m => String(roman(m))).replace(/[^A-Z0-9]+/g, ' ').trim()

function parse(raw) {
  raw = raw.replace(/\r/g, '')
  let s = '', i = 0
  for (;;) {
    const j = raw.indexOf('[Illustration', i)
    if (j < 0) { s += raw.slice(i); break }
    s += raw.slice(i, j)
    let d = 0, k = j
    for (; k < raw.length && k - j < 3000; k++) {
      const c = raw.charCodeAt(k)
      if (c === 91) d++
      else if (c === 93 && --d === 0) { k++; break }
    }
    if (d !== 0) { k = raw.indexOf('\n', j); if (k < 0) k = raw.length }
    const m = /Chapter\s+([IVXLC]+)\b/i.exec(raw.slice(j, k))
    s += m ? `\n\nCHAPTER ${m[1].toUpperCase()}.\n\n` : '\n\n'
    i = k
  }
  const out = []
  for (const b of s.split(/\n[ \t]*\n/)) {
    const lines = b.split('\n').map(x => x.trim()).filter(Boolean)
    if (!lines.length) continue
    const text = lines.join(' ').replace(/_/g, '').replace(/\s+/g, ' ').trim()
    if (!text) continue
    let title = false
    if (lines.length <= 3 && text.length < 100 && /^(CHAPTER\s+[IVXLC\d]+\.?|[IVXLC]+\.)(\s|$)/.test(lines[0])) title = true
    else if (lines.length <= 2 && text.length <= 60 && !/^[“"‘']/.test(text) && /[A-Z]/.test(text) && !/[a-z]/.test(text)) title = true
    const prev = out[out.length - 1]
    if (prev && !title && !prev.title && /^[a-z]/.test(text) && !/[.!?”’"):;]$/.test(prev.text)) { prev.text += ' ' + text; continue }
    out.push({ text, title })
  }
  const seen = new Set()
  for (let i = out.length - 1; i >= 0; i--) {
    if (!out[i].title) continue
    const k = keyOf(out[i].text)
    if (seen.has(k)) out[i].title = false
    seen.add(k)
  }
  let lastTitle = -99, lastKey = ''
  const kept = []
  for (let i = 0; i < out.length; i++) {
    const p = out[i]
    if (p.title) {
      const k = keyOf(p.text)
      if (i - lastTitle < 10 && lastKey.endsWith(' ' + k)) continue
      lastTitle = i; lastKey = k
      const m = /^(?:CHAPTER\s+)?([IVXLC\d]+)(?:\.\s*|\s+|$)(.*)$/i.exec(p.text)
      p.label = (m ? (m[2] || m[1]) : p.text).replace(/[.,:;]+$/, '')
    }
    kept.push(p)
  }
  let words = 0
  for (let i = kept.length - 1; i >= 0; i--) {
    if (kept[i].title) { if (words < 300) kept[i].title = false; else words = 0 }
    else words += kept[i].text.split(' ').length
  }
  return kept
}

const ABBR = new Set(['Mr.', 'Mrs.', 'Dr.', 'St.', 'Messrs.', 'Mt.', 'Esq.', 'Capt.', 'Col.', 'Gen.', 'Rev.', 'i.e.', 'e.g.', 'viz.', '&c.', 'Ch.', 'vol.', 'p.', 'pp.', 'No.', 'cf.', 'Prof.'])
function openerEnd(a, b) {
  for (let i = a; i < b - 1; i++) {
    const w = wStr[i]
    if (!/[.!?][”’"')\]]*$/.test(w)) continue
    if (ABBR.has(w) || /^[A-Z]\.$/.test(w)) continue
    if (/^[“‘"'(\[]?[A-Z0-9]/.test(wStr[i + 1])) return i + 1
  }
  return b
}

function build(paras) {
  const mBody = new Map(), mTitle = new Map()
  const fBody = `${BF}px ${STACK}`, fTitle = `600 ${TF}px ${STACK}`
  ctx.font = fBody; spB = ctx.measureText(' ').width
  ctx.font = fTitle; spT = ctx.measureText(' ').width
  let nw = 0
  for (const p of paras) { p.ws = p.text.split(' '); nw += p.ws.length }
  NP = paras.length
  wStr = new Array(nw); wW = new Float32Array(nw); wX = new Float32Array(nw); wC = new Int32Array(nw)
  pFW = new Int32Array(NP); pEW = new Int32Array(NP); pOE = new Int32Array(NP); pFL = new Int32Array(NP); pEL = new Int32Array(NP)
  pTop = new Float32Array(NP); pBot = new Float32Array(NP); pTitle = new Uint8Array(NP); pSeg = new Int32Array(NP); pLabel = new Array(NP)
  pSkip = new Int32Array(NP); pBandFull = new Float32Array(NP); pBandPart = new Float32Array(NP); pBandFrac = new Float32Array(NP)
  const LYa = [], LX0a = [], LWa = [], LFa = [], LEa = [], LPa = [], LSa = []
  titles = []; segs = [{ para: -1, fl: 0, el: 0 }]
  let wi = 0, y = 40
  for (let pi = 0; pi < NP; pi++) {
    const p = paras[pi], T = p.title
    if (T) { if (pi > 0) y += TGAP; segs.push({ para: pi, fl: LYa.length, el: 0 }); titles.push(pi) }
    pTitle[pi] = T ? 1 : 0; pSeg[pi] = segs.length - 1; pLabel[pi] = p.label || ''
    const cache = T ? mTitle : mBody, sp = T ? spT : spB, lh = T ? TLH : LH
    ctx.font = T ? fTitle : fBody
    pFW[pi] = wi; pTop[pi] = y; pFL[pi] = LYa.length
    const a = wi
    for (const w of p.ws) {
      let m = cache.get(w)
      if (m === undefined) { m = ctx.measureText(w).width; cache.set(w, m) }
      wStr[wi] = w; wW[wi] = m; wi++
    }
    pEW[pi] = wi
    let ls = a, x = 0
    const flush = (end) => {
      let str = '', cx = 0
      for (let k = ls; k < end; k++) { if (k > ls) { str += ' '; cx += sp } wX[k] = cx; wC[k] = str.length; str += wStr[k]; cx += wW[k] }
      LYa.push(y); LX0a.push(T ? (MEASURE - cx) / 2 : 0); LWa.push(cx); LFa.push(ls); LEa.push(end); LPa.push(pi); LSa.push(str)
      y += lh
    }
    for (let k = a; k < wi; k++) {
      const nx = x > 0 ? x + sp + wW[k] : wW[k]
      if (x > 0 && nx > MEASURE) { flush(k); ls = k; x = wW[k] } else x = nx
    }
    flush(wi)
    pEL[pi] = LYa.length
    y += T ? 20 : PGAP
    pBot[pi] = y
    pOE[pi] = T ? pFW[pi] : openerEnd(pFW[pi], pEW[pi])
  }
  for (let pi = 0; pi < NP - 1; pi++) pBot[pi] = Math.max(pBot[pi], pTop[pi + 1] - (pTitle[pi + 1] ? TGAP : 0))
  docH = y + 40
  NL = LYa.length
  lY = Float32Array.from(LYa); lX0 = Float32Array.from(LX0a); lW = Float32Array.from(LWa)
  lFW = Int32Array.from(LFa); lEW = Int32Array.from(LEa); lP = Int32Array.from(LPa); lStr = LSa
  for (let i = 0; i < segs.length; i++) segs[i].el = i + 1 < segs.length ? segs[i + 1].fl : NL
  segs = segs.filter(s => s.el > s.fl)
  mX = new Float32Array(NL); mY = new Float32Array(NL)
  strCache.clear()
}

function computeMap() {
  const ROWH = TFLOOR * 1.25, ROWS = 3
  const mx = 28, mt = 24, mb = 44, AW = W - 2 * mx, AH = H - mt - mb - ROWS * ROWH - 6
  const best = hs => {
    let bestS = 0, bestC = 1000, bestN = 1
    for (let i = 0; i <= 400; i++) {
      const Cw = 300 * Math.pow(docH / 300, i / 400)
      let n = 0
      for (const h of hs) n += Math.ceil(h / Cw)
      const s = Math.min(AW / (n * PITCH - GUT), AH / Cw)
      if (s > bestS) { bestS = s; bestC = Cw; bestN = n }
    }
    return { C: bestC, n: bestN }
  }
  const flow = best([docH])
  const al = best(segs.map(s => lY[s.el - 1] + LH - lY[s.fl]))
  MAPALIGNED = segs.length <= flow.n * 0.7
  const bestC = MAPALIGNED ? al.C : flow.C
  let col = -1, y0 = 0
  for (const sg of segs) {
    if (MAPALIGNED || col < 0) { col++; y0 = lY[sg.fl] }
    sg.col = col
    for (let l = sg.fl; l < sg.el; l++) {
      const need = l === sg.fl ? LH * 8 : LH
      if (lY[l] + need - y0 > bestC && lY[l] > y0) { col++; y0 = lY[l] }
      if (l === sg.fl) sg.col = col
      mX[l] = col * PITCH + lX0[l]; mY[l] = lY[l] - y0
    }
  }
  const n = col + 1
  MS = Math.min(AW / (n * PITCH - GUT), (MAPALIGNED ? AH : AH + ROWS * ROWH) / bestC)
  MX0 = mx + (AW - (n * PITCH - GUT) * MS) / 2
  ZF = Math.min(0.25, MS * 2.6)
  const k = TFLOOR / TF, sp = spT * k
  ctx.font = `600 ${TF}px ${STACK}`
  const rowEnd = new Array(ROWS).fill(-1e9), rowLast = new Array(ROWS).fill(null)
  const fit = (L, maxW) => {
    let w = 0, i = 0
    for (; i < L.ws.length; i++) { const nw = (i ? w + sp : 0) + L.wws[i]; if (i && nw > maxW) break; w = nw }
    L.text = L.ws.slice(0, i).join(' '); L.w = w
  }
  let used = 1
  const right = W - mx
  labLines = segs.map(sg => {
    if (sg.para < 0) return null
    const ws = pLabel[sg.para].split(' ')
    const L = { ws, wws: ws.map(w => ctx.measureText(w).width * k), x: MX0 + sg.col * PITCH * MS, row: 0, y: 0, text: '', w: 0, h: TFLOOR * 1.2, lines: null }
    if (!MAPALIGNED) { fit(L, PITCH * MS - 4); return L }
    fit(L, right - L.x)
    let r = rowEnd.findIndex(e => e + 10 <= L.x)
    if (r < 0) {
      r = rowEnd.indexOf(Math.min(...rowEnd))
      const P = rowLast[r]
      fit(P, L.x - P.x - 10)
    }
    L.row = r; rowEnd[r] = L.x + L.w; rowLast[r] = L; used = Math.max(used, r + 1)
    return L
  })
  MY0 = MAPALIGNED ? mt + used * ROWH + 6 : mt
  for (let i = 0; i < segs.length; i++) {
    const L = labLines[i]
    if (!L) continue
    L.lines = [L.text]
    if (MAPALIGNED) L.y = mt + L.row * ROWH
    else { const l = segs[i].fl; L.x = MX0 + mX[l] * MS; L.y = MY0 + mY[l] * MS - 2 }
  }
  if (Z < MS) Z = ZT = MS
}

function resize() {
  DPR = Math.min(2, window.devicePixelRatio || 1)
  W = innerWidth; H = innerHeight
  cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR)
  if (ready) computeMap()
  dirty = true
}

function lowerBound(arr, n, v) { let a = 0, b = n; while (a < b) { const m = (a + b) >> 1; if (arr[m] < v) a = m + 1; else b = m } return a }

function layOpener(p, z, r) {
  const k = OF / BF
  let avail = (pBot[p] - pTop[p]) * z / OLH
  if (r === 1) avail = Math.min(avail, 1)
  const wmax = (r === 2 ? GLOSS_W : MEASURE * z) / k
  const cap = Math.floor(avail)
  let x = 0, line = 0, i = pFW[p]
  const e = Math.min(pOE[p], pFW[p] + 4000)
  for (; i < e; i++) {
    const w = wW[i]
    if (x > 0 && x + spB + w > wmax) { line++; x = 0 }
    if (line >= cap) break
    if (x > 0) x += spB
    olL[i - pFW[p]] = line; olX[i - pFW[p]] = x
    x += w
  }
  O_shown = i - pFW[p]
  O_lines = O_shown ? olL[O_shown - 1] + 1 : 0
  O_frac = O_lines ? smooth((avail - O_lines) / 0.3) : 0
  O_full = O_frac >= 1 ? O_lines : O_lines - 1
  return O_shown
}

function lineStr(a, b) {
  const key = a * 8192 + (b - a)
  let s = strCache.get(key)
  if (s === undefined) {
    s = wStr[a]; for (let i = a + 1; i < b; i++) s += ' ' + wStr[i]
    if (strCache.size > 20000) strCache.clear()
    strCache.set(key, s)
  }
  return s
}

function drawOpener(p, x0, y0, alphaMul) {
  const k = OF / BF, base = OLH / k * 0.74
  ctx.setTransform(DPR * k, 0, 0, DPR * k, DPR * x0, DPR * y0)
  let a = 0
  while (a < O_shown) {
    const ln = olL[a]
    let b = a + 1
    while (b < O_shown && olL[b] === ln) b++
    const al = ln < O_full ? 1 : O_frac
    if (al > 0.01) {
      ctx.globalAlpha = al * alphaMul
      ctx.fillText(lineStr(pFW[p] + a, pFW[p] + b), olX[a], ln * OLH / k + base)
    }
    a = b
  }
}

function foldT(z) { return z >= ZF ? 0 : smooth((ZF - z) / (ZF - MS)) }

function drawTitleBlock(p, cx, cy, k, alpha) {
  const n = pEL[p] - pFL[p], bh = n * TLH * k
  let bw = 0
  for (let l = pFL[p]; l < pEL[p]; l++) bw = Math.max(bw, lW[l])
  bw *= k
  const plate = k * TF > TFLOOR - 0.01 && k > 0
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0)
  if (plate) { ctx.globalAlpha = alpha; ctx.fillStyle = C.plate; ctx.fillRect(cx - bw / 2 - 8 * k, cy - bh / 2, bw + 16 * k, bh) }
  ctx.fillStyle = C.title; ctx.globalAlpha = alpha
  ctx.font = `600 ${TF}px ${STACK}`
  for (let l = pFL[p], i = 0; l < pEL[p]; l++, i++) {
    ctx.setTransform(DPR * k, 0, 0, DPR * k, DPR * (cx - lW[l] * k / 2), DPR * (cy - bh / 2 + i * TLH * k))
    ctx.fillText(lStr[l], 0, TLH * 0.72)
  }
}

function drawLabel(si, cx, cy, alpha) {
  const L = labLines[si]
  if (!L) return
  const x = cx - L.w / 2, y = cy - L.h / 2
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0)
  ctx.globalAlpha = alpha; ctx.fillStyle = C.plate
  ctx.fillRect(x - 3, y - 1, L.w + 6, L.h + 2)
  ctx.fillStyle = C.title
  ctx.font = `600 ${TFLOOR}px ${STACK}`
  for (let i = 0; i < L.lines.length; i++) ctx.fillText(L.lines[i], x, y + (i + 0.78) * TFLOOR * 1.2)
}

function titleCentre(p, z, top) {
  const n = pEL[p] - pFL[p]
  return top + (pTop[p] + n * TLH / 2) * z
}

function drawColumn() {
  const z = Z, colL = W / 2 - MEASURE * z / 2, top = H / 2 - CY * z
  const y0 = CY - H / 2 / z, y1 = CY + H / 2 / z
  const la = Math.max(0, lowerBound(lY, NL, y0 - LH)), lb = Math.min(NL, lowerBound(lY, NL, y1) + 1)
  if (la >= lb) return
  const px = BF * z, textA = clamp((px - 5) / 2, 0, 1), barA = (1 - textA) * (1 - textA)
  const pre = smooth((z - ZF) / (0.5 * ZF))
  const inPlace = rule !== 2 && px < OF
  const gloss = rule === 2 && px < OF ? smooth((0.55 - z) / 0.12) * pre : 0
  const dim = 1 - 0.45 * smooth((OF - px) / 4)
  const pa = lP[la], pb = lP[lb - 1]
  ctx.fillStyle = C.fg
  ctx.font = `${BF}px ${STACK}`
  for (let p = pa; p <= pb; p++) {
    pSkip[p] = 0; pBandFull[p] = -1e9; pBandPart[p] = -1e9
    if (pTitle[p] || !inPlace) continue
    layOpener(p, z, rule)
    if (!O_shown) continue
    const ys = top + pTop[p] * z
    pSkip[p] = pFW[p] + O_shown
    pBandFull[p] = ys + O_full * OLH
    pBandPart[p] = ys + O_lines * OLH
    pBandFrac[p] = O_frac
    ctx.fillStyle = C.fg
    drawOpener(p, colL, ys, pre)
  }
  if (gloss > 0) {
    const gx = colL - 22 - GLOSS_W
    if (gx > 8) {
      ctx.fillStyle = C.fg
      for (let p = pa; p <= pb; p++) {
        if (pTitle[p]) continue
        if (!layOpener(p, z, 2)) continue
        drawOpener(p, gx, top + pTop[p] * z, gloss)
      }
    }
  }
  if (textA > 0) {
    ctx.setTransform(DPR * z, 0, 0, DPR * z, DPR * colL, DPR * top)
    ctx.fillStyle = C.fg
    ctx.font = `${BF}px ${STACK}`
    for (let l = la; l < lb; l++) {
      const p = lP[l]
      if (pTitle[p]) continue
      let al = textA * dim
      if (inPlace && pSkip[p]) {
        const mid = top + (lY[l] + LH * 0.5) * z
        if (mid < pBandFull[p]) continue
        if (mid < pBandPart[p]) al *= 1 - pBandFrac[p]
        if (lEW[l] <= pSkip[p]) continue
      }
      ctx.globalAlpha = al
      const sk = pSkip[p]
      if (inPlace && sk > lFW[l] && sk < lEW[l]) ctx.fillText(lStr[l].slice(wC[sk]), wX[sk], lY[l] + LH * 0.7)
      else ctx.fillText(lStr[l], 0, lY[l] + LH * 0.7)
    }
  }
  if (barA > 0) {
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0)
    ctx.fillStyle = C.fg
    ctx.globalAlpha = barA * 0.42
    ctx.beginPath()
    const bh = Math.max(0.7, LH * 0.34 * z)
    for (let l = la; l < lb; l++) {
      const p = lP[l]
      if (pTitle[p]) continue
      let x = 0
      if (inPlace && pSkip[p]) {
        const mid = top + (lY[l] + LH * 0.5) * z
        if (mid < pBandPart[p]) continue
        if (lEW[l] <= pSkip[p]) continue
        if (pSkip[p] > lFW[l]) x = wX[pSkip[p]]
      }
      ctx.rect(colL + x * z, top + (lY[l] + LH * 0.36) * z, (lW[l] - x) * z, bh)
    }
    ctx.fill()
    if (inPlace && pre < 1) {
      ctx.globalAlpha = barA * 0.42 * (1 - pre)
      ctx.beginPath()
      for (let l = la; l < lb; l++) {
        const p = lP[l]
        if (pTitle[p] || !pSkip[p]) continue
        const mid = top + (lY[l] + LH * 0.5) * z
        if (mid >= pBandPart[p] && lEW[l] > pSkip[p]) continue
        ctx.rect(colL, top + (lY[l] + LH * 0.36) * z, lW[l] * z, bh)
      }
      ctx.fill()
    }
    const cl = Math.max(0, lowerBound(lY, NL, CY) - 1)
    ctx.fillStyle = C.acc; ctx.globalAlpha = barA * 0.9
    ctx.fillRect(colL - 10 * Math.max(z, 0.3) - 3, top + (lY[cl] + LH * 0.2) * z, 3, Math.max(2, LH * z * 0.6))
  }
  const kt = Math.max(TF * z, TFLOOR) / TF
  for (const p of titles) {
    const cy = titleCentre(p, z, top)
    if (cy < -200 || cy > H + 200) continue
    drawTitleBlock(p, W / 2, cy, kt, 1)
  }
  ctx.globalAlpha = 1
}

function drawFold(t) {
  const z = Z, s = MS, colL = W / 2 - MEASURE * z / 2, top = H / 2 - CY * z
  const sc = z + (s - z) * t, bh = Math.max(0.7, LH * 0.34 * sc)
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0)
  ctx.fillStyle = C.fg; ctx.globalAlpha = 0.42
  ctx.beginPath()
  for (let l = 0; l < NL; l++) {
    if (pTitle[lP[l]]) continue
    const x1 = colL, y1 = top + (lY[l] + LH * 0.36) * z
    const x2 = MX0 + mX[l] * s, y2 = MY0 + (mY[l] + LH * 0.36) * s
    const y = y1 + (y2 - y1) * t
    if (y < -2 || y > H + 2) continue
    ctx.rect(x1 + (x2 - x1) * t, y, lW[l] * sc, bh)
  }
  ctx.fill()
  const cl = Math.max(0, lowerBound(lY, NL, CY) - 1)
  {
    const x1 = colL, y1 = top + (lY[cl]) * z, x2 = MX0 + mX[cl] * s, y2 = MY0 + mY[cl] * s
    ctx.fillStyle = C.acc; ctx.globalAlpha = 0.95
    const x = x1 + (x2 - x1) * t, y = y1 + (y2 - y1) * t
    ctx.fillRect(x - 5, y, 3, Math.max(3, LH * sc * 2))
  }
  const kt = TFLOOR / TF
  for (let si = 0; si < segs.length; si++) {
    const p = segs[si].para
    if (p < 0) continue
    const L = labLines[si]
    const ax = W / 2, ay = titleCentre(p, z, top)
    const bx = L.x + L.w / 2, by = L.y + L.h / 2
    const cx = ax + (bx - ax) * t, cy = ay + (by - ay) * t
    if (t < 0.98) drawTitleBlock(p, cx, cy, kt, 1 - smooth(t * 1.4))
    if (t > 0.3) drawLabel(si, cx, cy, smooth((t - 0.3) / 0.5))
  }
  ctx.globalAlpha = 1
}

function drawLegend() {
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0)
  ctx.globalAlpha = 1
  ctx.fillStyle = C.leg
  ctx.font = '11px -apple-system, system-ui, sans-serif'
  ctx.fillText(`− = or pinch zoom · scroll read · m map · r rule ${RULES[rule]} · 1 2 3 text`, 14, H - 14)
}

const ft = new Float32Array(4096)
let ftN = 0
function draw() {
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0)
  ctx.globalAlpha = 1
  ctx.fillStyle = C.bg
  ctx.fillRect(0, 0, W, H)
  if (!ready) return
  const t = foldT(Z)
  if (t <= 0) drawColumn(); else drawFold(t)
  drawLegend()
}

let demo = qs.get('demo') === '1', demoFrame = 0, demoStart = 0
const fixedFrame = qs.has('frame') ? +qs.get('frame') : -1
function demoZ(f) {
  const lerpLog = (a, b, u) => Math.exp(Math.log(a) + (Math.log(b) - Math.log(a)) * smooth(u))
  if (f < 30) return 1
  if (f < 170) return lerpLog(1, 0.24, (f - 30) / 140)
  if (f < 210) return 0.24
  if (f < 300) return lerpLog(0.24, MS, (f - 210) / 90)
  if (f < 350) return MS
  return lerpLog(MS, 1, (f - 350) / 90)
}
const DEMO_LEN = 440

function tick() {
  const t0 = performance.now()
  if (demo && ready) {
    const f = fixedFrame >= 0 ? fixedFrame : demoFrame++
    Z = ZT = demoZ(Math.min(f, DEMO_LEN)); dirty = true
    if (f >= DEMO_LEN && fixedFrame < 0) demo = false
  }
  const lz = Math.log(Z), lt = Math.log(ZT)
  if (Math.abs(lt - lz) > 1e-4) { Z = Math.exp(lz + (lt - lz) * 0.18); dirty = true } else if (Z !== ZT) { Z = ZT; dirty = true }
  if (Math.abs(CYT - CY) > 0.05) { CY += (CYT - CY) * 0.2; dirty = true } else if (CY !== CYT) { CY = CYT; dirty = true }
  if (dirty) {
    dirty = false
    draw()
    if (ready) ft[ftN++ & 4095] = performance.now() - t0
  }
  requestAnimationFrame(tick)
}

const setZT = z => { ZT = clamp(z, MS, ZMAX) }
const setCY = y => { CYT = clamp(y, 0, docH) }

addEventListener('keydown', e => {
  if (e.metaKey || e.altKey) return
  const k = e.key
  if (k === '-' || k === '_') setZT(ZT / 1.25)
  else if (k === '=' || k === '+') setZT(ZT * 1.25)
  else if (k === '0') setZT(1)
  else if (k === 'm') setZT(Z > ZF * 1.01 ? MS : 1)
  else if (k === 'r') { rule = (rule + 1) % 3; dirty = true }
  else if (k === '1' || k === '2' || k === '3') load(TEXTS[+k - 1])
  else if (k === 'ArrowDown' || k === 'j') setCY(CYT + LH * 3 / Math.min(1, Z))
  else if (k === 'ArrowUp' || k === 'k') setCY(CYT - LH * 3 / Math.min(1, Z))
  else if (k === ' ' || k === 'PageDown') setCY(CYT + (H * 0.8) / Z)
  else if (k === 'PageUp') setCY(CYT - (H * 0.8) / Z)
  else return
  e.preventDefault()
})
addEventListener('wheel', e => {
  e.preventDefault()
  if (e.ctrlKey) { Z = ZT = clamp(Z * Math.exp(-e.deltaY * 0.01), MS, ZMAX); dirty = true; return }
  if (foldT(Z) > 0) return
  CY = CYT = clamp(CY + e.deltaY / Z, 0, docH); dirty = true
}, { passive: false })
cv.addEventListener('click', e => {
  if (foldT(Z) < 0.9) return
  let best = -1, bd = 1e9
  for (let l = 0; l < NL; l++) {
    const x = MX0 + mX[l] * MS
    if (e.clientX < x - 2 || e.clientX > x + MEASURE * MS + 2) continue
    const d = Math.abs(MY0 + (mY[l] + LH / 2) * MS - e.clientY)
    if (d < bd) { bd = d; best = l }
  }
  if (best >= 0) { CYT = lY[best] + LH / 2; CY = CYT; setZT(1) }
})
const pts = new Map()
let pinch0 = 0, pinchZ = 1
cv.addEventListener('pointerdown', e => { pts.set(e.pointerId, e); if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch0 = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY); pinchZ = Z } })
cv.addEventListener('pointermove', e => {
  if (!pts.has(e.pointerId)) return
  pts.set(e.pointerId, e)
  if (pts.size === 2 && pinch0 > 0) { const [a, b] = [...pts.values()]; Z = ZT = clamp(pinchZ * Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) / pinch0, MS, ZMAX); dirty = true }
})
const up = e => { pts.delete(e.pointerId); if (pts.size < 2) pinch0 = 0 }
cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up)
addEventListener('resize', resize)

const DEFAULT_AT = { 'emerson-essays': 'Of the works of this mind', 'darwin-origin': 'It has been disputed at what period', 'austen-pride': 'Not all that Mrs. Bennet' }
async function load(name) {
  if (!TEXTS.includes(name)) name = TEXTS[0]
  textName = name
  const raw = await (await fetch(`../texts/${name}.txt`)).text()
  build(parse(raw))
  ready = true
  computeMap()
  let at = qs.has('at') && name === initialText ? +qs.get('at') : -1
  if (at < 0) {
    const needle = DEFAULT_AT[name]
    at = 0
    for (let p = 0; p < NP; p++) if (lStr[pFL[p]].startsWith(needle)) { at = p; break }
  }
  at = clamp(at, 0, NP - 1)
  CY = CYT = pTop[at] + (pEL[at] - pFL[at]) * LH / 2
  if (!qs.has('z') || name !== initialText) Z = ZT = 1
  Z = ZT = clamp(Z, MS, ZMAX)
  dirty = true
}

window.__lab = {
  ft: () => { const n = Math.min(ftN, 4096); return Array.from(ft.slice(0, n)) },
  resetFt: () => { ftN = 0 },
  state: () => ({ z: Z, cy: CY, ms: MS, zf: ZF, np: NP, nl: NL, titles: titles.length, rule: RULES[rule], text: textName, ready }),
  set: o => { if (o.z) Z = ZT = clamp(o.z, MS, ZMAX); if (o.rule !== undefined) rule = o.rule; if (o.at !== undefined) CY = CYT = pTop[o.at] + LH; dirty = true },
  titles: () => titles.map(p => pLabel[p]),
  jitter: (r, z0 = 0.54, z1 = 0.15, steps = 120) => {
    const prev = new Int16Array(4096)
    let moves = 0, changes = 0, sweeps = 0, shownAt = { 0.3: 0, 0.2: 0 }
    for (let p = 0; p < NP; p++) {
      if (pTitle[p]) continue
      sweeps++
      let pn = -1
      for (let i = 0; i <= steps; i++) {
        const z = Math.exp(Math.log(z0) + (Math.log(z1) - Math.log(z0)) * i / steps)
        const n = layOpener(p, z, r)
        if (pn >= 0) {
          const m = Math.min(n, pn)
          for (let w = 0; w < m; w++) if (olL[w] !== prev[w]) moves++
          if (n !== pn) changes++
        }
        for (let w = 0; w < n; w++) prev[w] = olL[w]
        pn = n
      }
      for (const zz of [0.3, 0.2]) shownAt[zz] += layOpener(p, zz, r) === pOE[p] - pFW[p] ? 1 : 0
    }
    return { paras: sweeps, wordLineMovesPerPara: +(moves / sweeps).toFixed(2), countChangesPerPara: +(changes / sweeps).toFixed(2), wholeOpenerShownAt03: shownAt[0.3], wholeOpenerShownAt02: shownAt[0.2] }
  },
  sample: (n, seed) => {
    let s = seed
    const rnd = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
    const body = []
    for (let p = 0; p < NP; p++) if (!pTitle[p] && pEW[p] - pFW[p] >= 25) body.push(p)
    const out = []
    const seen = new Set()
    for (let i = 0; i < n; i++) {
      let p = body[Math.floor(rnd() * body.length)]
      while (seen.has(p)) p = body[Math.floor(rnd() * body.length)]
      seen.add(p)
      const op = wStr.slice(pFW[p], pOE[p]).join(' ')
      const rest = wStr.slice(pOE[p], pEW[p]).join(' ')
      out.push({ p, words: pEW[p] - pFW[p], openerWords: pOE[p] - pFW[p], visibleAt03: layOpener(p, 0.3, rule), opener: op, rest: rest.slice(0, 500) })
    }
    return { eligible: body.length, total: NP - titles.length, out }
  },
}

const initialText = TEXTS.includes(qs.get('text')) ? qs.get('text') : TEXTS[0]
resize()
load(initialText)
requestAnimationFrame(tick)
