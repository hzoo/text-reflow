const FAMILY = '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif'
const FS = 20, LH = 32, MEASURE = 680, PG = 14, HG = 44, G = 36, RINF = 11, BASE = 23
const TEXTS = [['emerson-essays', 'nature'], ['darwin-origin', 'selection'], ['austen-pride', 'pride']]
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

export function parse(raw) {
  const blocks = raw.replace(/\r/g, '').replace(/\[Illustration[^\]]{0,400}\]/g, '').split(/\n[ \t]*\n/)
  const vocab = new Map(), vStr = [], wId = [], wSent = [], sStart = [], sHead = [], pStart = [], pHead = []
  for (const block of blocks) {
    const text = block.replace(/\s+/g, ' ').trim()
    if (!/[A-Za-z]/.test(text)) continue
    const toks = text.split(' ')
    const head = (toks.length <= 10 && !/[a-z]/.test(text)) || (toks.length <= 12 && /^chapter\s+[\divxlc]+\b/i.test(text))
    pStart.push(sStart.length); pHead.push(head ? 1 : 0)
    let open = false
    for (let i = 0; i < toks.length; i++) {
      const t = toks[i].replace(/_/g, "") || toks[i]
      if (!open) { sStart.push(wId.length); sHead.push(head ? 1 : 0); open = true }
      let id = vocab.get(t)
      if (id === undefined) { id = vStr.length; vocab.set(t, id); vStr.push(t) }
      wId.push(id); wSent.push(sStart.length - 1)
      if (!head && endsSentence(t, toks[i + 1])) open = false
    }
  }
  const S = sStart.length
  sStart.push(wId.length); pStart.push(S)
  return {
    vStr, vNorm: vStr.map(norm), NW: wId.length, S, P: pHead.length,
    wId: Int32Array.from(wId), wSent: Int32Array.from(wSent), sStart: Int32Array.from(sStart),
    sHead: Uint8Array.from(sHead), pStart: Int32Array.from(pStart), pHead: Uint8Array.from(pHead),
  }
}

export function matchVocab(D, term) {
  const t = norm(term)
  const mv = new Uint8Array(D.vStr.length)
  if (!t) return null
  let any = 0
  for (let v = 0; v < mv.length; v++) {
    const n = D.vNorm[v]
    if (n === t || n === t + 's' || n === t + 'es') { mv[v] = 1; any = 1 }
  }
  return any ? mv : null
}

export function levels(D, mv) {
  const S = D.S, sm = new Uint8Array(S), lv = new Uint8Array(S)
  for (let i = 0; i < D.NW; i++) if (mv[D.wId[i]]) sm[D.wSent[i]] = 1
  let d = 1e9
  const dist = new Int32Array(S)
  for (let s = 0; s < S; s++) { d = sm[s] ? 0 : d + 1; dist[s] = d }
  d = 1e9
  for (let s = S - 1; s >= 0; s--) { d = sm[s] ? 0 : d + 1; if (d < dist[s]) dist[s] = d }
  let n = 0
  for (let s = 0; s < S; s++) { lv[s] = dist[s] < RINF ? dist[s] : RINF; n += sm[s] }
  return { lv, sm, n }
}

function layout(D, ctx) {
  ctx.font = `${FS}px ${FAMILY}`
  const vw = new Float32Array(D.vStr.length)
  for (let v = 0; v < vw.length; v++) vw[v] = ctx.measureText(D.vStr[v]).width
  const space = ctx.measureText(' ').width
  const wX = new Float32Array(D.NW), wLine = new Int32Array(D.NW)
  const lStart = [], lPara = [], lHead = []
  for (let p = 0; p < D.P; p++) {
    const w0 = D.sStart[D.pStart[p]], w1 = D.sStart[D.pStart[p + 1]], head = D.pHead[p]
    const first = lStart.length
    lStart.push(w0); lPara.push(1); lHead.push(head)
    let x = 0
    for (let i = w0; i < w1; i++) {
      const wd = vw[D.wId[i]]
      if (x > 0 && x + wd > MEASURE) { lStart.push(i); lPara.push(0); lHead.push(head); x = 0 }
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
  lStart.push(D.NW)
  const lFS = new Int32Array(L), lLS = new Int32Array(L)
  for (let l = 0; l < L; l++) { lFS[l] = D.wSent[lStart[l]]; lLS[l] = D.wSent[lStart[l + 1] - 1] }
  Object.assign(D, { wX, wLine, L, lStart: Int32Array.from(lStart), lPara: Uint8Array.from(lPara), lHead: Uint8Array.from(lHead), lFS, lLS })
}

function upper(a, n, x) {
  let lo = 0, hi = n
  while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] <= x) lo = m + 1; else hi = m }
  return lo
}

if (typeof document !== 'undefined') boot()

function boot() {
  const qs = new URLSearchParams(location.search)
  const cv = document.querySelector('canvas'), ctx = cv.getContext('2d', { alpha: false })
  const termEl = document.getElementById('term'), rEl = document.getElementById('r')
  const demo = qs.has('demo'), manual = qs.has('frame') || qs.has('manual')
  const mq = matchMedia('(prefers-color-scheme: dark)')
  const cache = new Map()
  const ft = new Float32Array(4096)
  let ftN = 0
  let W = 0, H = 0, dpr = 1, colX = 0, stripX = 0, stripTop = 28, stripH = 100
  let D = null, textIdx = 0
  let r = 1, rTarget = 1, dragging = false, dragX0 = 0, dragR0 = 0
  let focus = 0, off = 0, clock = 0
  let lv = null, mv = null, w = null, blendFrom = null, blendT = 1
  let lineM = null, lineY = null, lineGap = null, ruleLen = null, ruleA = null
  let sRow = null, stripTot = null, stripKept = null, stripMatch = null
  let hoverA = -1, hoverB = -1, wheelAt = -1, wheeling = false
  let foldDirty = true, dirty = true, shownR = ''
  let C = null
  let demoT = 0, demoI = 0

  function theme() {
    C = mq.matches ? { bg: '#14130f', ink: '#e7e2d6', acc: '#e39a62' } : { bg: '#f7f4ed', ink: '#1c1a16', acc: '#b4502a' }
    const g = ctx.createLinearGradient(0, 46, 0, 80)
    g.addColorStop(0, C.bg); g.addColorStop(1, C.bg + '00')
    C.fade = g
    dirty = true
  }

  function resize() {
    dpr = Math.min(2, devicePixelRatio || 1)
    W = innerWidth; H = innerHeight
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr)
    cv.style.width = W + 'px'; cv.style.height = H + 'px'
    colX = Math.round((W - MEASURE) / 2)
    stripX = W - 20; stripTop = 28; stripH = Math.max(50, H - 56)
    if (D) { stripStatic(); computeStrip() }
    dirty = true
  }

  function stripStatic() {
    const rows = stripH | 0
    stripTot = new Float32Array(rows); stripKept = new Float32Array(rows); stripMatch = new Uint8Array(rows)
    sRow = new Int32Array(D.S)
    for (let s = 0; s < D.S; s++) {
      const a = D.sStart[s], b = D.sStart[s + 1]
      const row = Math.min(rows - 1, (((a + b) / 2) / D.NW * rows) | 0)
      sRow[s] = row; stripTot[row] += b - a
    }
    stripMatches()
  }

  function stripMatches() {
    if (!stripMatch || !lv) return
    stripMatch.fill(0)
    for (let s = 0; s < D.S; s++) if (lv[s] === 0) stripMatch[sRow[s]] = 1
  }

  function computeStrip() {
    stripKept.fill(0)
    for (let s = 0; s < D.S; s++) stripKept[sRow[s]] += w[s] * (D.sStart[s + 1] - D.sStart[s])
  }

  function computeFold() {
    const S = D.S, L = D.L, lFS = D.lFS, lLS = D.lLS, b = blendT < 1 ? blendT * blendT * (3 - 2 * blendT) : 1
    for (let s = 0; s < S; s++) {
      let x = r + 1 - lv[s]
      x = x < 0 ? 0 : x > 1 ? 1 : x
      x = x * x * (3 - 2 * x)
      if (b < 1) x = blendFrom[s] + (x - blendFrom[s]) * b
      w[s] = x
    }
    for (let l = 0; l < L; l++) {
      let m = 0
      for (let s = lFS[l]; s <= lLS[l]; s++) if (w[s] > m) m = w[s]
      lineM[l] = m
      lineGap[l] = D.lPara[l] ? (D.lHead[l] ? HG : PG) * m : 0
      ruleA[l] = 0
    }
    const den = Math.log1p(S)
    let a = -1, minM = 2, minL = -1
    for (let l = 0; l <= L; l++) {
      const m = l < L ? lineM[l] : 1
      if (m < 0.999) {
        if (a < 0) { a = l; minM = 2 }
        if (m < minM) { minM = m; minL = l }
      } else if (a >= 0) {
        const g = G * (1 - minM)
        if (g > 0.01) {
          let sk = 0
          for (let s = lFS[a]; s <= lLS[l - 1]; s++) sk += 1 - w[s]
          lineGap[minL] += g; ruleA[minL] = 1 - minM; ruleLen[minL] = Math.max(6, MEASURE * Math.log1p(sk) / den)
        }
        a = -1
      }
    }
    let y = 0
    for (let l = 0; l < L; l++) { y += lineGap[l]; lineY[l] = y; y += LH * lineM[l] }
    lineY[L] = y
  }

  function fcY(s) {
    const a = D.wLine[D.sStart[s]], b = D.wLine[D.sStart[s + 1] - 1]
    return (lineY[a] + lineY[b] + LH * lineM[b]) / 2
  }

  function setFocus(s) {
    if (s === focus) return
    const old = fcY(focus)
    focus = s
    off += fcY(s) - old
    dirty = true
  }

  function nearestKept(s0, thr) {
    for (let k = 0; k < D.S; k++) {
      const a = s0 - k, b = s0 + k
      const okA = a >= 0 && w[a] >= thr, okB = b < D.S && w[b] >= thr
      if (okA && okB) return lv[a] <= lv[b] ? a : b
      if (okA) return a
      if (okB) return b
    }
    return s0
  }

  function step(dir) {
    let s = focus + dir
    while (s >= 0 && s < D.S && w[s] < 0.999) s += dir
    if (s >= 0 && s < D.S) setFocus(s)
  }

  function stepMatch(dir) {
    let s = focus + dir
    while (s >= 0 && s < D.S && lv[s] !== 0) s += dir
    if (s >= 0 && s < D.S) setFocus(s)
  }

  function settle() {
    const yc = fcY(focus) - off
    const l0 = Math.max(0, upper(lineY, D.L, yc) - 1)
    let best = focus, bd = Infinity
    const consider = l => {
      for (let s = D.lFS[l]; s <= D.lLS[l]; s++) {
        if (w[s] < 0.999) continue
        const dd = Math.abs(fcY(s) - yc)
        if (dd < bd) { bd = dd; best = s }
      }
    }
    let up = l0, dn = l0 + 1
    while (up >= 0 && lineM[up] < 0.999) up--
    while (dn < D.L && lineM[dn] < 0.999) dn++
    if (up >= 0) consider(up)
    if (dn < D.L) consider(dn)
    setFocus(best)
  }

  function applyTerm(term, animate) {
    const m = matchVocab(D, term)
    termEl.classList.toggle('none', !m)
    if (!m) return false
    const res = levels(D, m)
    mv = m
    if (animate && w) { blendFrom = w.slice(); blendT = 0 }
    lv = res.lv
    stripMatches()
    foldDirty = true
    if (animate) {
      const fr = Math.round(rTarget)
      let best = -1
      for (let k = 0; k < D.S && best < 0; k++) {
        if (focus - k >= 0 && lv[focus - k] <= fr) best = focus - k
        else if (focus + k < D.S && lv[focus + k] <= fr) best = focus + k
      }
      if (best >= 0) { computeFold(); setFocus(best) }
    }
    return true
  }

  async function loadText(i, term, at) {
    textIdx = i
    let E = cache.get(i)
    if (!E) {
      const raw = await (await fetch(`../texts/${TEXTS[i][0]}.txt`)).text()
      E = parse(raw); layout(E, ctx); cache.set(i, E)
    }
    D = E
    w = new Float32Array(D.S); lineM = new Float32Array(D.L); lineY = new Float64Array(D.L + 1)
    lineGap = new Float32Array(D.L); ruleLen = new Float32Array(D.L); ruleA = new Float32Array(D.L)
    blendT = 1; hoverA = hoverB = -1
    termEl.value = term
    if (!applyTerm(term, false)) { termEl.value = TEXTS[i][1]; applyTerm(TEXTS[i][1], false) }
    stripStatic()
    const ms = []
    for (let s = 0; s < D.S; s++) if (lv[s] === 0) ms.push(s)
    focus = ms[Math.min(ms.length - 1, Math.floor(ms.length * at))]
    off = 0
    computeFold(); computeStrip(); showR()
    dirty = true
  }

  function showR() {
    const t = r >= RINF - 0.05 ? '∞' : Math.abs(r - Math.round(r)) < 0.05 ? String(Math.round(r)) : r.toFixed(1)
    if (t !== shownR) { rEl.textContent = t; shownR = t }
  }

  const DEMO = [
    [0.0, () => { rTarget = r = RINF; foldDirty = true }],
    [0.5, () => { dragging = true }],
    [2.6, () => { dragging = false; rTarget = 0 }],
    [3.2, () => step(1)], [3.8, () => step(1)],
    [4.4, () => { dragging = true }],
    [5.2, () => { dragging = false; rTarget = 1 }],
    [5.6, () => { dragging = true }],
    [6.3, () => { dragging = false; rTarget = 2 }],
    [6.8, () => { hoverRun(focus) }],
    [8.2, () => { hoverA = hoverB = -1; dirty = true }],
  ]
  function demoStep(dt) {
    demoT += dt
    while (demoI < DEMO.length && DEMO[demoI][0] <= demoT) DEMO[demoI++][1]()
    if (dragging) {
      const t = demoT
      if (t < 2.6) { const u = Math.min(1, (t - 0.5) / 2.1); r = RINF * (1 - u * u * (3 - 2 * u)) }
      else if (t < 5.2) r = Math.min(1, (t - 4.4) / 0.8)
      else r = 1 + Math.min(1, (t - 5.6) / 0.7)
      rTarget = r; foldDirty = true
    }
  }

  function hoverRun(s) {
    if (s < 0 || w[s] < 0.5) { if (hoverA !== -1) { hoverA = hoverB = -1; dirty = true } return }
    let a = s, b = s
    while (a > 0 && w[a - 1] >= 0.5) a--
    while (b < D.S - 1 && w[b + 1] >= 0.5) b++
    if (a !== hoverA || b !== hoverB) { hoverA = a; hoverB = b; dirty = true }
  }

  function update(dt) {
    clock += dt
    if (demo) demoStep(dt)
    if (!dragging && r !== rTarget) {
      r += (rTarget - r) * (1 - Math.exp(-dt / 0.11))
      if (Math.abs(rTarget - r) < 0.003) r = rTarget
      foldDirty = true
    }
    if (blendT < 1) { blendT = Math.min(1, blendT + dt / 0.35); foldDirty = true }
    if (foldDirty) {
      computeFold(); computeStrip(); showR()
      foldDirty = false; dirty = true
      if (blendT >= 1 && w[focus] < 0.999) setFocus(nearestKept(focus, 0.999))
      if (hoverA >= 0) hoverRun(hoverA)
    }
    if (wheeling && clock - wheelAt > 0.16) { wheeling = false; settle() }
    if (off !== 0 && !wheeling) {
      off *= Math.exp(-dt / 0.1)
      if (Math.abs(off) < 0.25) off = 0
      dirty = true
    }
  }

  function render() {
    const k = dpr
    ctx.setTransform(k, 0, 0, k, 0, 0)
    ctx.globalAlpha = 1
    ctx.fillStyle = C.bg; ctx.fillRect(0, 0, W, H)
    const shift = H / 2 - fcY(focus) + off
    const top = -shift - LH, bot = H - shift + G
    const L = D.L, wX = D.wX, wId = D.wId, wSent = D.wSent, vStr = D.vStr, lStart = D.lStart
    let l = Math.max(0, upper(lineY, L, top) - 1)
    ctx.font = `${FS}px ${FAMILY}`
    ctx.textBaseline = 'alphabetic'
    let fill = '', alpha = -1
    for (; l < L && lineY[l] - G < bot; l++) {
      if (ruleA[l] > 0.01) {
        const ry = lineY[l] - lineGap[l] / 2 + shift, len = ruleLen[l]
        ctx.setTransform(k, 0, 0, k, 0, 0)
        ctx.globalAlpha = alpha = 0.4 * ruleA[l]
        ctx.fillStyle = fill = C.ink
        ctx.fillRect(colX + (MEASURE - len) / 2, Math.round(ry * k) / k, len, 1)
      }
      const m = lineM[l]
      if (m < 0.004) continue
      const sy = lineY[l] + shift
      if (sy > H || sy + LH * m < 0) continue
      ctx.setTransform(k, 0, 0, k * m, 0, sy * k)
      for (let i = lStart[l], e = lStart[l + 1]; i < e; i++) {
        const s = wSent[i], ws = w[s]
        if (ws < 0.004) continue
        const a = s === focus ? ws : ws * 0.66
        if (a !== alpha) { ctx.globalAlpha = alpha = a }
        const c = mv[wId[i]] ? C.acc : C.ink
        if (c !== fill) { ctx.fillStyle = fill = c }
        ctx.fillText(vStr[wId[i]], colX + wX[i], BASE)
      }
    }
    ctx.setTransform(k, 0, 0, k, 0, 0)
    ctx.globalAlpha = 1
    ctx.fillStyle = C.bg; ctx.fillRect(0, 0, stripX - 14, 46)
    ctx.fillStyle = C.fade; ctx.fillRect(0, 46, stripX - 14, 34)
    if (hoverA >= 0) {
      const la = D.wLine[D.sStart[hoverA]], lb = D.wLine[D.sStart[hoverB + 1] - 1]
      const y0 = lineY[la] + shift, y1 = lineY[lb] + LH * lineM[lb] + shift
      if (y1 > 0 && y0 < H) {
        ctx.globalAlpha = 0.85; ctx.fillStyle = C.acc
        ctx.fillRect(colX - 22, y0 + 6, 2, Math.max(2, y1 - y0 - 10))
      }
    }
    drawStrip(shift)
  }

  function drawStrip(shift) {
    const x = stripX, sw = 6, rows = stripTot.length
    ctx.globalAlpha = 0.07; ctx.fillStyle = C.ink
    ctx.fillRect(x, stripTop, sw, rows)
    ctx.fillStyle = C.ink
    let q0 = 0, r0 = 0
    for (let i = 0; i <= rows; i++) {
      let q = 0
      if (i < rows && stripKept[i] > 0.01) { const c = stripKept[i] / stripTot[i]; q = Math.round((0.3 + 0.7 * c) * 10) / 10 }
      if (q !== q0 || i === rows) {
        if (q0 > 0) { ctx.globalAlpha = q0 * 0.75; ctx.fillRect(x, stripTop + r0, sw, i - r0) }
        q0 = q; r0 = i
      }
    }
    ctx.globalAlpha = 0.95; ctx.fillStyle = C.acc
    r0 = -1
    for (let i = 0; i <= rows; i++) {
      const on = i < rows && stripMatch[i]
      if (on && r0 < 0) r0 = i
      if (!on && r0 >= 0) { ctx.fillRect(x, stripTop + r0, sw, Math.max(1, i - r0)); r0 = -1 }
    }
    const NW = D.NW, toY = wi => stripTop + wi / NW * rows
    let la = Math.max(0, upper(lineY, D.L, -shift) - 1), lb = Math.min(D.L - 1, upper(lineY, D.L, H - shift))
    while (la < lb && lineM[la] < 0.5) la++
    while (lb > la && lineM[lb] < 0.5) lb--
    const vy0 = toY(D.lStart[la]), vy1 = Math.max(vy0 + 2, toY(D.lStart[lb + 1]))
    ctx.globalAlpha = 0.75; ctx.fillStyle = C.ink
    ctx.fillRect(x - 7, vy0, 1.5, vy1 - vy0)
    ctx.fillRect(x - 7, vy0, 5, 1.5); ctx.fillRect(x - 7, vy1 - 1.5, 5, 1.5)
    const fy = toY((D.sStart[focus] + D.sStart[focus + 1]) / 2)
    ctx.globalAlpha = 1
    ctx.fillRect(x - 10, Math.round(fy) - 0.5, 8, 1.5)
    if (hoverA >= 0) {
      const y0 = toY(D.sStart[hoverA]), y1 = Math.max(y0 + 2, toY(D.sStart[hoverB + 1]))
      ctx.globalAlpha = 0.9; ctx.fillStyle = C.acc
      ctx.fillRect(x - 3, y0, sw + 6, y1 - y0)
    }
    ctx.globalAlpha = 1
  }

  function frame(now) {
    if (!D) { if (!manual) requestAnimationFrame(frame); return }
    const t0 = performance.now()
    const dt = manual || demo ? 1 / 60 : Math.min(0.05, (now - (frame.last ?? now)) / 1000)
    frame.last = now
    update(dt)
    if (dirty) { render(); dirty = false; ft[ftN++ & 4095] = performance.now() - t0 }
    if (!manual) requestAnimationFrame(frame)
  }

  function sentAt(mx, my) {
    const shift = H / 2 - fcY(focus) + off, Y = my - shift
    let l = upper(lineY, D.L, Y) - 1
    while (l > 0 && lineM[l] < 0.5) l--
    if (l < 0 || Y > lineY[l] + LH * lineM[l] + 4 || lineM[l] < 0.5) return -1
    let best = -1, bd = Infinity
    for (let i = D.lStart[l]; i < D.lStart[l + 1]; i++) {
      const s = D.wSent[i]
      if (w[s] < 0.5) continue
      const dd = Math.abs(colX + D.wX[i] - mx + 20)
      if (dd < bd) { bd = dd; best = s }
    }
    return best
  }

  function stripSent(my) {
    const f = Math.min(1, Math.max(0, (my - stripTop) / stripTot.length))
    const wi = Math.min(D.NW - 1, Math.floor(f * D.NW))
    return nearestKept(D.wSent[wi], 0.5)
  }

  const inStrip = x => x > stripX - 16

  addEventListener('mousemove', e => {
    if (!D || dragging) return
    if (inStrip(e.clientX)) { hoverRun(stripSent(e.clientY)); cv.style.cursor = 'pointer' }
    else { cv.style.cursor = ''; hoverRun(e.clientX > colX - 40 && e.clientX < colX + MEASURE + 20 ? sentAt(e.clientX, e.clientY) : -1) }
  })
  cv.addEventListener('mouseleave', () => hoverRun(-1))
  cv.addEventListener('click', e => {
    if (!D) return
    if (inStrip(e.clientX)) {
      setFocus(stripSent(e.clientY))
      off = Math.max(-H * 0.7, Math.min(H * 0.7, off))
    } else {
      const s = sentAt(e.clientX, e.clientY)
      if (s >= 0 && w[s] >= 0.999) setFocus(s)
    }
  })
  addEventListener('wheel', e => {
    if (!D) return
    e.preventDefault()
    const dy = e.deltaMode === 1 ? e.deltaY * LH : e.deltaMode === 2 ? e.deltaY * H : e.deltaY
    const fc = fcY(focus)
    off = Math.max(fc - lineY[D.L], Math.min(fc, off - dy))
    wheeling = true; wheelAt = clock; dirty = true
  }, { passive: false })

  rEl.addEventListener('pointerdown', e => {
    dragging = true; dragX0 = e.clientX; dragR0 = r
    rEl.setPointerCapture(e.pointerId); e.preventDefault()
  })
  rEl.addEventListener('pointermove', e => {
    if (!dragging) return
    r = Math.max(0, Math.min(RINF, dragR0 + (e.clientX - dragX0) / 22))
    rTarget = r; foldDirty = true
  })
  const endDrag = () => { if (!dragging) return; dragging = false; rTarget = Math.round(r) }
  rEl.addEventListener('pointerup', endDrag)
  rEl.addEventListener('pointercancel', endDrag)

  termEl.addEventListener('input', () => { if (D) applyTerm(termEl.value, true) })
  addEventListener('keydown', e => {
    if (!D) return
    if (document.activeElement === termEl) {
      if (e.key === 'Enter' || e.key === 'Escape') termEl.blur()
      return
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return
    const k = e.key
    if (k === 'j' || k === 'ArrowDown') step(1)
    else if (k === 'k' || k === 'ArrowUp') step(-1)
    else if (k === 'n') stepMatch(1)
    else if (k === 'N') stepMatch(-1)
    else if (k === '[') rTarget = Math.max(0, Math.round(rTarget) - 1)
    else if (k === ']') rTarget = Math.min(RINF, Math.round(rTarget) + 1)
    else if (k === '/') { e.preventDefault(); termEl.focus(); termEl.select() }
    else if (k === '1' || k === '2' || k === '3') loadText(+k - 1, TEXTS[+k - 1][1], 0.3)
    else return
    dirty = true
  })

  mq.addEventListener('change', theme)
  addEventListener('resize', resize)
  theme(); resize()

  const ti = Math.max(0, TEXTS.findIndex(t => t[0] === qs.get('text')))
  r = rTarget = qs.has('r') ? (qs.get('r') === 'inf' ? RINF : +qs.get('r')) : 1
  loadText(ti, qs.get('term') || TEXTS[ti][1], qs.has('at') ? +qs.get('at') : 0.3).then(() => {
    if (qs.has('step')) for (let i = 0; i < +qs.get('step'); i++) step(1)
    off = 0
    window.__ft = () => Array.from(ft.subarray(0, Math.min(ftN, 4096)))
    window.__ftReset = () => { ftN = 0 }
    window.__advance = n => { for (let i = 0; i < n; i++) frame(performance.now()); if (dirty) render() }
    window.__hover = s => hoverRun(s === undefined ? focus : s)
    window.__state = () => ({ r, focus, S: D.S, L: D.L, NW: D.NW, matches: Array.from(lv).filter(x => x === 0).length })
    if (manual) window.__advance(+(qs.get('frame') || 0))
    else requestAnimationFrame(frame)
  })
}
