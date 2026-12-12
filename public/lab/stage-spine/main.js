const FAMILY = '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif'
const FS = 20, LH = 32, MEASURE = 680, PG = 14, HG = 44, BASE = 23
const M = 40, GAP = 22, HDR_TOP = 64, WIN = 6, NULLS = 30
const TEXTS = ['emerson-essays', 'darwin-origin', 'austen-pride']
const ABBR = new Set(['mr.', 'mrs.', 'ms.', 'dr.', 'st.', 'messrs.', 'mme.', 'mlle.', 'e.g.', 'i.e.', 'viz.', 'vol.', 'fig.', 'no.', 'p.', 'pp.', 'ch.', 'chap.', 'cf.', 'vs.', 'esq.', 'rev.', 'capt.', 'col.', 'gen.', 'lieut.', 'prof.', 'sp.', 'lat.', 'long.', 'ft.', 'in.'])
const STOP = new Set(('a about above after again against all almost also although always am among an and another any are as at be became because been before being below between both but by can cannot could did do does doing done down during each either else enough even ever every few for from further had has have having he her here hers herself him himself his how however i if in into is it its itself just least less like made make many may me might more most much must my myself neither never no nor not now of off often on once one only or other others otherwise ought our ours ourselves out over own perhaps quite rather said same say says see seem seems seen shall she should since so some still such than that the their theirs them themselves then there therefore these they this those though through thus to too toward towards under until up upon us very was we well were what when where whether which while who whom whose why will with within without would yet you your yours yourself yourselves first two three great little good much long thing things way man men time whole case cases part far').split(' '))

export function endsSentence(w, next) {
  if (!/[.!?][’”"')\]_]*$/.test(w)) return false
  const core = w.replace(/^[“"‘'(_[]+/, '').replace(/[’”"')\]_]+$/, '').toLowerCase()
  if (ABBR.has(core) || /^[a-z]\.$/.test(core)) return false
  return !next || /^[“"‘'(_[]*[A-Z0-9]/.test(next)
}

export function norm(v) {
  return v.toLowerCase().replace(/[^\p{L}’']/gu, '').replace(/[’']s$/, '').replace(/[’']/g, '')
}

export function stem(w) {
  if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y'
  for (const suf of ['ations', 'ation', 'ments', 'ment', 'ness', 'ings', 'ing', 'edly', 'ed', 'es', 'ly', 's']) {
    if (w.length - suf.length >= 4 && w.endsWith(suf) && !(suf === 's' && w.endsWith('ss'))) return w.slice(0, -suf.length)
  }
  return w
}

export function parse(raw) {
  const blocks = raw.replace(/\r/g, '').replace(/\[Illustration([^\]]{0,400})\]/g, (m, body) => { const c = body.match(/chapter\s+[ivxlc\d]+\.?/i); return c ? '\n\n' + c[0] + '\n\n' : '' }).split(/\n[ \t]*\n/)
  const vocab = new Map(), vStr = [], wId = [], wSent = [], sStart = [], sHead = [], sPara = [], pStart = [], pHead = [], pSyn = []
  for (const block of blocks) {
    const text = block.replace(/\s+/g, ' ').trim()
    if (!/[A-Za-z]/.test(text)) continue
    const toks = text.split(' ')
    const head = (toks.length <= 10 && !/[a-z]/.test(text) && !/^[“"‘]|,$/.test(text)) || (toks.length <= 12 && /^chapter\s+[\divxlc]+\b/i.test(text))
    let caps = 0
    for (const t of toks) if (/^[“"‘(_]*[A-Z]/.test(t)) caps++
    pStart.push(sStart.length); pHead.push(head ? 1 : 0); const ns = (text.match(/[.!?][’”"')\]_]*(\s|$)/g) || []).length || 1, afterHead = pHead.length > 1 && pHead[pHead.length - 2]
    pSyn.push(!head && toks.length >= 6 && (caps / toks.length > 0.5 || (afterHead && (toks.length / ns < 10 || caps / toks.length > 0.18))) ? 1 : 0)
    let open = false
    for (let i = 0; i < toks.length; i++) {
      const t = toks[i].replace(/_/g, '') || toks[i]
      if (!open) { sStart.push(wId.length); sHead.push(head ? 1 : 0); sPara.push(pHead.length - 1); open = true }
      let id = vocab.get(t)
      if (id === undefined) { id = vStr.length; vocab.set(t, id); vStr.push(t) }
      wId.push(id); wSent.push(sStart.length - 1)
      if (!head && endsSentence(t, toks[i + 1])) open = false
    }
  }
  const S = sStart.length
  sStart.push(wId.length); pStart.push(S)
  const D = {
    vStr, NW: wId.length, S, P: pHead.length,
    wId: Int32Array.from(wId), wSent: Int32Array.from(wSent), sStart: Int32Array.from(sStart), sPara: Int32Array.from(sPara),
    sHead: Uint8Array.from(sHead), pStart: Int32Array.from(pStart), pHead: Uint8Array.from(pHead), pSyn: Uint8Array.from(pSyn),
  }
  stems(D); chapters(D)
  return D
}

function stems(D) {
  const sv = new Map(), vStem = new Int32Array(D.vStr.length)
  for (let v = 0; v < vStem.length; v++) {
    const n = norm(D.vStr[v])
    if (n.length < 3 || STOP.has(n)) { vStem[v] = -1; continue }
    const st = stem(n)
    let id = sv.get(st)
    if (id === undefined) { id = sv.size; sv.set(st, id) }
    vStem[v] = id
  }
  const tS = new Int32Array(D.S + 1), tk = []
  for (let s = 0; s < D.S; s++) {
    tS[s] = tk.length
    for (let i = D.sStart[s]; i < D.sStart[s + 1]; i++) { const t = vStem[D.wId[i]]; if (t >= 0) tk.push(t) }
  }
  tS[D.S] = tk.length
  const elig = new Uint8Array(D.S)
  for (let s = 0; s < D.S; s++) elig[s] = !D.sHead[s] && !D.pSyn[D.sPara[s]] && tS[s + 1] > tS[s] ? 1 : 0
  Object.assign(D, { NS: sv.size, tS, tK: Int32Array.from(tk), elig })
}

function chapters(D) {
  const starts = []
  for (let p = 0; p < D.P; p++) if (D.pHead[p] && (p === 0 || !D.pHead[p - 1])) starts.push(D.pStart[p])
  if (starts[0] !== 0) starts.unshift(0)
  starts.push(D.S)
  const out = [0]
  for (let c = 0; c + 1 < starts.length; c++) {
    let body = 0
    for (let s = out[out.length - 1]; s < starts[c + 1]; s++) body += D.elig[s]
    if (body >= 40 || c + 2 === starts.length) out.push(starts[c + 1])
  }
  if (out.length > 2) {
    let body = 0
    for (let s = out[out.length - 2]; s < D.S; s++) body += D.elig[s]
    if (body < 40) { out.splice(out.length - 2, 1) }
  }
  D.chS = Int32Array.from(out); D.C = out.length - 1
}

export function chapterOf(D, s) {
  let c = 0
  while (c + 1 < D.C && D.chS[c + 1] <= s) c++
  return c
}

function gapScores(D, order, L, R) {
  const n = order.length, out = new Float32Array(n - 1), tS = D.tS, tK = D.tK
  let dot = 0, nL = 0, nR = 0
  const addL = s => { for (let i = tS[s]; i < tS[s + 1]; i++) { const t = tK[i]; nL += 2 * L[t] + 1; L[t]++; dot += R[t] } }
  const remL = s => { for (let i = tS[s]; i < tS[s + 1]; i++) { const t = tK[i]; L[t]--; nL -= 2 * L[t] + 1; dot -= R[t] } }
  const addR = s => { for (let i = tS[s]; i < tS[s + 1]; i++) { const t = tK[i]; nR += 2 * R[t] + 1; R[t]++; dot += L[t] } }
  const remR = s => { for (let i = tS[s]; i < tS[s + 1]; i++) { const t = tK[i]; R[t]--; nR -= 2 * R[t] + 1; dot -= L[t] } }
  addL(order[0])
  for (let k = 1; k <= Math.min(n - 1, WIN); k++) addR(order[k])
  for (let g = 0; g < n - 1; g++) {
    out[g] = nL > 0 && nR > 0 ? dot / Math.sqrt(nL * nR) : 0
    if (g + 1 >= n - 1) break
    addL(order[g + 1]); if (g + 1 - WIN >= 0) remL(order[g + 1 - WIN])
    remR(order[g + 1]); if (g + 1 + WIN <= n - 1) addR(order[g + 1 + WIN])
  }
  L.fill(0); R.fill(0)
  const sm = new Float32Array(n - 1)
  for (let g = 0; g < n - 1; g++) {
    let a = 0, k = 0
    for (let d = -1; d <= 1; d++) if (g + d >= 0 && g + d < n - 1) { a += out[g + d]; k++ }
    sm[g] = a / k
  }
  return sm
}

function depths(sc) {
  const n = sc.length, d = new Float32Array(n)
  for (let g = 1; g < n - 1; g++) {
    if (!(sc[g] <= sc[g - 1] && sc[g] <= sc[g + 1])) continue
    let i = g; while (i > 0 && sc[i - 1] >= sc[i]) i--
    let j = g; while (j < n - 1 && sc[j + 1] >= sc[j]) j++
    d[g] = sc[i] + sc[j] - 2 * sc[g]
  }
  return d
}

export function tile(D, c, Kmax) {
  const a = D.chS[c], b = D.chS[c + 1], order = []
  for (let s = a; s < b; s++) if (D.elig[s]) order.push(s)
  const n = order.length
  const res = { a, b, n, refused: true, K: 0, T: 0, cuts: [], stageStart: null, central: null, top: 0 }
  if (n < 5 * WIN) return res
  const lens = order.map(s => D.sStart[s + 1] - D.sStart[s]).sort((x, y) => x - y)
  res.median = lens[n >> 1]
  if (res.median < 8) return res
  let quoted = 0
  for (const s of order) for (let i = D.sStart[s]; i < D.sStart[s + 1]; i++) if (/[“”"]/.test(D.vStr[D.wId[i]])) { quoted++; break }
  res.dialogue = quoted / n
  if (res.dialogue > 0.15) return res
  const L = new Int32Array(D.NS), R = new Int32Array(D.NS)
  const dep = depths(gapScores(D, order, L, R))
  let seed = 9173 + c * 31
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x80000000
  const maxes = []
  const sh = order.slice()
  for (let r = 0; r < NULLS; r++) {
    for (let i = sh.length - 1; i > 0; i--) { const j = (rnd() * (i + 1)) | 0; const t = sh[i]; sh[i] = sh[j]; sh[j] = t }
    const nd = depths(gapScores(D, sh, L, R))
    let m = 0
    for (let g = 0; g < nd.length; g++) if (nd[g] > m) m = nd[g]
    maxes.push(m)
  }
  maxes.sort((x, y) => x - y)
  res.T = maxes[Math.floor(maxes.length * 0.75)]
  const idx = []
  for (let g = 0; g < dep.length; g++) if (dep[g] > res.T) idx.push(g)
  idx.sort((x, y) => dep[y] - dep[x])
  res.top = idx.length ? dep[idx[0]] : 0
  const minSep = Math.max(WIN, Math.floor(n / (Kmax * 2.5)))
  const cuts = []
  for (const g of idx) {
    if (cuts.length >= Kmax - 1) break
    if (g + 1 < minSep || n - 1 - g < minSep) continue
    if (cuts.some(h => Math.abs(h - g) < minSep)) continue
    cuts.push(g)
  }
  cuts.sort((x, y) => x - y)
  res.cuts = cuts.map(g => ({ s: order[g + 1], depth: dep[g] }))
  if (cuts.length < 2) return res
  res.refused = false
  res.K = cuts.length + 1
  res.stageStart = Int32Array.from([a, ...cuts.map(g => order[g + 1]), b])
  res.central = centrals(D, res, order)
  return res
}

function centrals(D, T, order) {
  const df = new Int32Array(D.NS), mark = new Int32Array(D.NS).fill(-1), cnt = new Int32Array(D.NS)
  const tS = D.tS, tK = D.tK
  for (const s of order) for (let i = tS[s]; i < tS[s + 1]; i++) { const t = tK[i]; if (mark[t] !== s) { mark[t] = s; df[t]++ } }
  const n = order.length, idf = t => Math.log(n / df[t])
  const vec = s => {
    const terms = []
    for (let i = tS[s]; i < tS[s + 1]; i++) { const t = tK[i]; if (cnt[t]++ === 0) terms.push(t) }
    let nn = 0
    const ws = terms.map(t => { const w = cnt[t] * idf(t); nn += w * w; return w })
    for (const t of terms) cnt[t] = 0
    nn = Math.sqrt(nn) || 1
    return { terms, ws: ws.map(w => w / nn) }
  }
  const sum = new Float64Array(D.NS), out = new Int32Array(T.K)
  for (let j = 0; j < T.K; j++) {
    const sents = order.filter(s => s >= T.stageStart[j] && s < T.stageStart[j + 1])
    const vs = sents.map(vec)
    sum.fill(0)
    for (const v of vs) for (let k = 0; k < v.terms.length; k++) sum[v.terms[k]] += v.ws[k]
    let best = -1, bs = -Infinity
    for (let q = 0; q < sents.length; q++) {
      const s = sents[q], nw = D.sStart[s + 1] - D.sStart[s]
      if (nw < 8 || nw > 42) continue
      let sc = -1
      const v = vs[q]
      for (let k = 0; k < v.terms.length; k++) sc += v.ws[k] * sum[v.terms[k]]
      if (sc > bs) { bs = sc; best = s }
    }
    out[j] = best >= 0 ? best : sents[0] ?? T.stageStart[j]
  }
  return out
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
  const lineY = new Float64Array(L + 1)
  let y = 0
  for (let l = 0; l < L; l++) { if (lPara[l]) y += lHead[l] ? HG : PG; lineY[l] = y; y += LH }
  lineY[L] = y
  Object.assign(D, { vw, space, wX, wLine, L, lStart: Int32Array.from(lStart), lineY })
}

function upper(a, n, x) {
  let lo = 0, hi = n
  while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] <= x) lo = m + 1; else hi = m }
  return lo
}

const ease = t => t <= 0 ? 0 : t >= 1 ? 1 : t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2

if (typeof document !== 'undefined') boot()

function boot() {
  const qs = new URLSearchParams(location.search)
  const cv = document.querySelector('canvas'), ctx = cv.getContext('2d', { alpha: false })
  const toastEl = document.getElementById('toast'), legendEl = document.getElementById('legend')
  const demo = qs.has('demo'), virtual = qs.has('virtual')
  const mq = matchMedia('(prefers-color-scheme: dark)')
  const cache = new Map(), tiles = new Map()
  const ft = new Float32Array(8192)
  let ftN = 0
  let W = 0, H = 0, dpr = 1, colX = 0, Kmax = 8
  let D = null, textIdx = 1, C = null
  let focus = 0, off = 0, clock = 0, wheelAt = -1, wheeling = false, dirty = true
  let mode = 0, ch = -1, T = null
  let w0 = 0, w1 = 0, n = 0
  let fx, fy, fs, fa, fk, fh, tx, ty, ts, ta, tk, th, delay, bx, by, bw, bh, bb, stageOfS, colOf, colLine, colXo
  let K = 0, cw = 0, colLeft = null, sCol = 1, hs = 0.65, hlh = 17, hdrH = 0, bodyTop = 0, bodyBot = 0
  let hdrLine = null, hdrX = null, colN = null, colLh = null, colText = null, notchLine = null
  let notchF = null, notchT = null, bandF = [0, 0], bandT = [0, 0]
  let tw = 0, dur = 0.8, maxDelay = 0, animating = false
  let outF = 1, outT = 1, decoF = 0, decoT = 0, outShift = 0
  const bucketN = new Int32Array(21)
  let toastTimer = 0

  function theme() {
    C = mq.matches ? { bg: '#14130f', ink: '#e7e2d6', acc: '#e39a62' } : { bg: '#f7f4ed', ink: '#1c1a16', acc: '#b4502a' }
    dirty = true
  }

  function resize() {
    dpr = Math.min(2, devicePixelRatio || 1)
    W = innerWidth; H = innerHeight
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr)
    cv.style.width = W + 'px'; cv.style.height = H + 'px'
    colX = Math.round((W - MEASURE) / 2)
    Kmax = Math.max(3, Math.min(9, Math.floor((W - 2 * M + GAP) / (150 + GAP))))
    if (D && mode) { spine(); targets(); snapTo() }
    dirty = true
  }

  const fcY = s => (D.lineY[D.wLine[D.sStart[s]]] + D.lineY[D.wLine[D.sStart[s + 1] - 1]] + LH) / 2
  const stg = s => stageOfS[s - T.a]

  function setFocusClosed(s) {
    if (s === focus || s < 0 || s >= D.S) return
    off += fcY(s) - fcY(focus)
    focus = s; dirty = true
  }

  function getTile(c) {
    const key = textIdx + ':' + c + ':' + Kmax
    let t = tiles.get(key)
    if (!t) { t = tile(D, c, Kmax); tiles.set(key, t) }
    return t
  }

  function alloc() {
    const F = () => new Float32Array(n)
    fx = F(); fy = F(); fs = F(); fa = F(); fh = F(); tx = F(); ty = F(); ts = F(); ta = F(); th = F(); delay = F()
    bx = F(); by = F(); bw = F(); bh = F(); colXo = F()
    fk = new Uint8Array(n); tk = new Uint8Array(n); bb = new Uint8Array(n); colOf = new Uint8Array(n); colLine = new Int32Array(n)
    hdrLine = new Int16Array(n); hdrX = new Float32Array(n)
  }

  function wrapCount(scale, j, width) {
    const lim = width / scale, sp = D.space
    let lines = 1, x = 0, prevPara = -1
    for (let s = T.stageStart[j]; s < T.stageStart[j + 1]; s++) {
      if (T.central[j] === s) { lines += x > 0 ? 2 : 1; x = 0; continue }
      const pp = D.sPara[s]
      if (pp !== prevPara && x > 0) { lines++; x = 0 }
      prevPara = pp
      for (let i = D.sStart[s]; i < D.sStart[s + 1]; i++) {
        const wd = D.vw[D.wId[i]]
        if (x > 0 && x + wd > lim) { lines++; x = 0 }
        x += wd + sp
      }
    }
    return lines
  }

  function spine() {
    K = T.K
    cw = (W - 2 * M - (K - 1) * GAP) / K
    colLeft = new Float32Array(K)
    for (let j = 0; j < K; j++) colLeft[j] = M + j * (cw + GAP)
    hs = 0.65; hlh = 17
    for (let pass = 0; pass < 3; pass++) {
      hdrH = 0
      for (let j = 0; j < K; j++) {
        const c = T.central[j], lim = cw / hs
        let x = 0, line = 0
        for (let i = D.sStart[c]; i < D.sStart[c + 1]; i++) {
          const wd = D.vw[D.wId[i]]
          if (x > 0 && x + wd > lim) { line++; x = 0 }
          hdrLine[i - w0] = line; hdrX[i - w0] = x * hs
          x += wd + D.space
        }
        hdrH = Math.max(hdrH, (line + 1) * hlh)
      }
      if (hdrH <= H * 0.3) break
      hs -= 0.06; hlh -= 1.6
    }
    bodyTop = HDR_TOP + hdrH + 30; bodyBot = H - 36
    const avail = bodyBot - bodyTop - 150
    let lo = 0.12, hi = 0.36
    const fits = sc => { let worst = 0; for (let j = 0; j < K; j++) worst = Math.max(worst, wrapCount(sc, j, cw)); return worst * LH * sc <= avail }
    if (fits(hi)) lo = hi
    else for (let it = 0; it < 6; it++) { const m = (lo + hi) / 2; if (fits(m)) lo = m; else hi = m }
    sCol = lo
    colN = new Int32Array(K); colLh = new Float32Array(K); colText = new Uint8Array(K); notchLine = new Int32Array(K)
    notchF = new Float32Array(K); notchT = new Float32Array(K)
    const lim = cw / sCol, sp = D.space
    for (let j = 0; j < K; j++) {
      let line = 0, x = 0, prevPara = -1
      for (let s = T.stageStart[j]; s < T.stageStart[j + 1]; s++) {
        if (T.central[j] === s) {
          if (x > 0) line++
          notchLine[j] = line; line++; x = 0
          for (let i = D.sStart[s]; i < D.sStart[s + 1]; i++) { colOf[i - w0] = j; colLine[i - w0] = notchLine[j]; colXo[i - w0] = 0 }
          continue
        }
        const pp = D.sPara[s]
        if (pp !== prevPara && x > 0) { line++; x = 0 }
        prevPara = pp
        for (let i = D.sStart[s]; i < D.sStart[s + 1]; i++) {
          const wd = D.vw[D.wId[i]]
          if (x > 0 && x + wd > lim) { line++; x = 0 }
          colOf[i - w0] = j; colLine[i - w0] = line; colXo[i - w0] = x * sCol
          x += wd + sp
        }
      }
      colN[j] = line + 1
    }
  }

  function readingTarget(k, shift) {
    const i = w0 + k
    let y = D.lineY[D.wLine[i]] + shift, kind = 0
    if (y < -60) { y = -60; kind = 1 } else if (y > H + 20) { y = H + 20; kind = 1 }
    tx[k] = colX + D.wX[i]; ty[k] = y; ts[k] = 1; tk[k] = kind; th[k] = 11
    ta[k] = D.wSent[i] === focus ? 1 : 0.7
  }

  function targets() {
    if (!mode) {
      const shift = H / 2 - fcY(focus) + off
      for (let k = 0; k < n; k++) readingTarget(k, shift)
      bandT[0] = bandT[1] = H / 2
      return
    }
    const fj = stg(focus), body = mode === 1
    let bandTop = H / 2, bandBot = H / 2, fl = 0, fl2 = 0, lhA = 0, lhB = 0
    const shift = H / 2 - fcY(focus)
    if (body) {
      const la = D.wLine[D.sStart[focus]], lb = D.wLine[D.sStart[focus + 1] - 1]
      const hh = D.lineY[lb] + LH - D.lineY[la]
      bandTop = Math.max(bodyTop + 24, H / 2 - hh / 2 - 18); bandBot = H / 2 + hh / 2 + 12
      fl = colLine[D.sStart[focus] - w0]; fl2 = colLine[D.sStart[focus + 1] - 1 - w0]
      const nat = LH * sCol
      lhA = Math.min(nat, (bandTop - 8 - bodyTop) / (fl + 1))
      lhB = Math.min(nat, (bodyBot - bandBot - 6) / Math.max(1, colN[fj] - fl2))
    }
    const bandH = bandBot - bandTop
    for (let j = 0; j < K; j++) {
      colLh[j] = Math.min(LH * sCol, (bodyBot - bodyTop - bandH) / colN[j])
      colText[j] = sCol * FS >= 6.5 && colLh[j] >= 0.85 * FS * sCol ? 1 : 0
    }
    const mapY = (j, line) => {
      let y = bodyTop + line * colLh[j]
      if (bandH > 0 && y + colLh[j] * 0.5 > bandTop) y += bandH
      return y
    }
    const fS = D.sStart[focus]
    for (let k = 0; k < n; k++) {
      const i = w0 + k, s = D.wSent[i], j = stageOfS[s - T.a]
      if (body && s === focus) {
        tx[k] = colX + D.wX[i]; ty[k] = D.lineY[D.wLine[i]] + shift; ts[k] = 1; ta[k] = 1; tk[k] = 0; th[k] = 11
      } else if (T.central[j] === s) {
        tx[k] = colLeft[j] + hdrX[k]; ty[k] = HDR_TOP + hdrLine[k] * hlh; ts[k] = hs; tk[k] = 0; th[k] = 11 * hs
        ta[k] = s === focus ? 1 : j === fj ? 0.88 : 0.58
      } else {
        const line = colLine[k]
        let y, lh = colLh[j]
        if (body && j === fj) { if (i < fS) { y = bodyTop + Math.min(line, fl) * lhA; lh = lhA } else { y = bandBot + 6 + Math.max(0, line - fl2) * lhB; lh = lhB } }
        else y = mapY(j, line)
        th[k] = Math.max(0.6, Math.min(11 * sCol, lh * 0.55))
        tx[k] = colLeft[j] + colXo[k]; ty[k] = y; ts[k] = sCol; tk[k] = colText[j] ? 0 : 1
        ta[k] = colText[j] ? (j === fj ? 0.62 : 0.45) : (j === fj ? 0.5 : 0.3)
      }
    }
    for (let j = 0; j < K; j++) {
      const line = notchLine[j]
      if (body && j === fj) notchT[j] = line <= fl ? bodyTop + line * lhA : bandBot + 6 + (line - fl2) * lhB
      else notchT[j] = mapY(j, line)
    }
    bandT[0] = bandTop; bandT[1] = bandBot
  }

  function curP(k) { return ease((tw - delay[k]) / dur) }

  function snapshot() {
    const g = ease(tw / dur)
    for (let k = 0; k < n; k++) {
      const p = animating ? curP(k) : 1
      fx[k] += (tx[k] - fx[k]) * p; fy[k] += (ty[k] - fy[k]) * p; fs[k] += (ts[k] - fs[k]) * p; fa[k] += (ta[k] - fa[k]) * p; fh[k] += (th[k] - fh[k]) * p
      fk[k] = p < 0.5 ? fk[k] : tk[k]
    }
    const gg = animating ? g : 1
    outF += (outT - outF) * gg; decoF += (decoT - decoF) * gg
    bandF[0] += (bandT[0] - bandF[0]) * gg; bandF[1] += (bandT[1] - bandF[1]) * gg
    if (notchF) for (let j = 0; j < notchF.length; j++) notchF[j] += (notchT[j] - notchF[j]) * gg
  }

  function snapTo() {
    fx.set(tx); fy.set(ty); fs.set(ts); fa.set(ta); fk.set(tk); fh.set(th)
    outF = outT; decoF = decoT; bandF[0] = bandT[0]; bandF[1] = bandT[1]
    if (notchF) notchF.set(notchT)
    animating = false; dirty = true
  }

  function go(d, staggered) {
    tw = 0; dur = d; maxDelay = 0
    if (staggered) {
      for (let k = 0; k < n; k++) {
        const s = D.wSent[w0 + k], j = stageOfS[s - T.a]
        delay[k] = j * 0.035 + (T.central[j] === s ? 0.12 : 0)
        if (delay[k] > maxDelay) maxDelay = delay[k]
      }
    } else delay.fill(0)
    animating = true; dirty = true
  }

  function toast(msg) {
    toastEl.firstChild.textContent = msg; toastEl.classList.add('on')
    clearTimeout(toastTimer); toastTimer = setTimeout(() => toastEl.classList.remove('on'), 1600)
  }

  function prepare(c, t) {
    if (c === ch && fx && T === t) return
    T = t; ch = c; w0 = D.sStart[t.a]; w1 = D.sStart[t.b]; n = w1 - w0
    alloc()
    stageOfS = new Uint8Array(t.b - t.a)
    for (let j = 0; j < t.K; j++) for (let s = t.stageStart[j]; s < t.stageStart[j + 1]; s++) stageOfS[s - t.a] = j
    spine(); targets()
  }

  function open() {
    if (mode) return
    const c = chapterOf(D, focus)
    const t = getTile(c)
    if (t.refused) { toast(t.n < 5 * WIN ? 'too short to cut' : t.median < 8 ? 'a list, not an argument' : t.dialogue > 0.15 ? 'dialogue, not argument' : 'too even to cut honestly'); return false }
    prepare(c, t)
    mode = 0; targets(); snapTo()
    outShift = H / 2 - fcY(focus) + off
    spine()
    mode = 1
    off = 0
    targets()
    for (let q = 0; q < n; q++) if (fk[q]) { fx[q] = tx[q]; fs[q] = ts[q]; fa[q] = ta[q]; fh[q] = th[q]; if (!tk[q]) { fk[q] = 0; fy[q] = (fy[q] > H / 2 ? H + 20 : -60 - hdrH) + ty[q] - HDR_TOP } }
    outT = 0; decoT = 1
    bandF[0] = bandF[1] = H / 2
    legendEl.style.opacity = '0'
    go(0.85, true)
    return true
  }

  function close() {
    if (!mode) return
    snapshot()
    mode = 0; off = 0
    targets()
    outShift = H / 2 - fcY(focus)
    for (let q = 0; q < n; q++) if (tk[q]) { tx[q] = fx[q]; ts[q] = fs[q]; ta[q] = fa[q]; th[q] = fh[q]; if (!fk[q]) { tk[q] = 0; ty[q] = (ty[q] > H / 2 ? H + 20 : -60 - hdrH) + fy[q] - HDR_TOP } }
    legendEl.style.opacity = ''
    outT = 1; decoT = 0
    go(0.85, true)
  }

  function retarget(newFocus, newMode) {
    if (newFocus === focus && newMode === mode) return
    snapshot()
    focus = newFocus; mode = newMode
    targets(); go(0.42, false)
  }

  function nextBody(s, dir) {
    let q = s + dir
    while (q >= T.a && q < T.b && T.central[stg(q)] === q) q += dir
    return q >= T.a && q < T.b ? q : -1
  }

  function key(k) {
    if (!D) return false
    if (!mode) {
      if (k === 'j' || k === 'ArrowDown') setFocusClosed(focus + 1)
      else if (k === 'k' || k === 'ArrowUp') setFocusClosed(focus - 1)
      else if (k === ' ' || k === 'Enter' || k === 's') open()
      else if (k === '1' || k === '2' || k === '3') loadText(+k - 1, null).then(() => warm(textIdx, 0))
      else return false
      return true
    }
    const j = stg(focus)
    if (k === 'ArrowRight' || k === 'l') retarget(T.central[Math.min(K - 1, mode === 2 ? j + 1 : j + 1)], 2)
    else if (k === 'ArrowLeft' || k === 'h') retarget(T.central[Math.max(0, mode === 2 ? j - 1 : j - 1)], 2)
    else if (k === 'ArrowDown' || k === 'j') {
      if (mode === 2) { const q = nextBody(T.stageStart[j] - 1, 1); if (q >= 0) retarget(q, 1) }
      else { const q = nextBody(focus, 1); if (q >= 0) retarget(q, 1) }
    } else if (k === 'ArrowUp' || k === 'k') {
      if (mode === 1) {
        const q = nextBody(focus, -1)
        if (q < 0 || stg(q) !== j || q < T.stageStart[j]) retarget(T.central[j], 2)
        else retarget(q, 1)
      }
    } else if (k === 'Escape' || k === ' ' || k === 'Enter' || k === 's') close()
    else return false
    return true
  }

  async function loadText(i, at) {
    textIdx = i
    let E = cache.get(i)
    if (!E) {
      const raw = await (await fetch(`../texts/${TEXTS[i]}.txt`)).text()
      E = parse(raw); layout(E, ctx); cache.set(i, E)
    }
    D = E; mode = 0; ch = -1; T = null; fx = null; animating = false; off = 0
    const c = at && at.ch !== undefined ? Math.max(0, Math.min(D.C - 1, at.ch | 0)) : defaultChapter()
    const a = D.chS[c], b = D.chS[c + 1], f = at && at.at !== undefined ? at.at : 0.3
    focus = a + Math.floor((b - a) * f)
    while (focus < b - 1 && !D.elig[focus]) focus++
    dirty = true
  }

  function defaultChapter() {
    const want = [/^HISTORY/, /^CHAPTER IV\b/, /^CHAPTER XVIII\b/][textIdx]
    for (let c = 0; c < D.C; c++) {
      const s = D.chS[c]
      let t = ''
      for (let i = D.sStart[s]; i < D.sStart[s + 1]; i++) t += D.vStr[D.wId[i]] + ' '
      if (want.test(t)) return c
    }
    return Math.min(D.C - 1, 2)
  }

  function update(dt) {
    clock += dt
    if (animating) {
      tw += dt
      if (tw >= dur + maxDelay) { tw = dur + maxDelay; snapshot(); animating = false }
      dirty = true
    }
    if (!mode && !animating) {
      if (wheeling && clock - wheelAt > 0.16) { wheeling = false; settle() }
      if (off !== 0 && !wheeling) {
        off *= Math.exp(-dt / 0.1)
        if (Math.abs(off) < 0.25) off = 0
        dirty = true
      }
    }
  }

  function settle() {
    const yc = fcY(focus) - off
    let l = Math.max(0, upper(D.lineY, D.L, yc) - 1)
    let best = focus, bd = Infinity
    for (let q = Math.max(0, l - 2); q <= Math.min(D.L - 1, l + 2); q++) {
      for (let i = D.lStart[q]; i < D.lStart[q + 1]; i++) {
        const s = D.wSent[i], dd = Math.abs(fcY(s) - yc)
        if (dd < bd) { bd = dd; best = s }
      }
    }
    setFocusClosed(best)
  }

  function drawLines(shift, alpha, skipA, skipB, push) {
    const L = D.L, lineY = D.lineY, lStart = D.lStart, wX = D.wX, wId = D.wId, wSent = D.wSent, vStr = D.vStr
    const k = dpr
    ctx.setTransform(k, 0, 0, k, 0, 0)
    let l = Math.max(0, upper(lineY, L, -shift - LH - Math.abs(push)) - 1)
    let a = -1
    for (; l < L; l++) {
      const i0 = lStart[l]
      let y = lineY[l] + shift
      if (i0 >= skipA && i0 < skipB) continue
      if (push) y += i0 < skipA ? -push : push
      if (y > H) { if (i0 >= skipB || !push) break; else continue }
      if (y + LH < 0) continue
      for (let i = i0, e = lStart[l + 1]; i < e; i++) {
        const na = alpha * (wSent[i] === focus && !push ? 1 : 0.7)
        if (na !== a) { ctx.globalAlpha = a = na }
        ctx.fillText(vStr[wId[i]], colX + wX[i], y + BASE)
      }
    }
  }

  function render() {
    const k = dpr
    ctx.setTransform(k, 0, 0, k, 0, 0)
    ctx.globalAlpha = 1
    ctx.fillStyle = C.bg; ctx.fillRect(0, 0, W, H)
    ctx.font = `${FS}px ${FAMILY}`
    ctx.textBaseline = 'alphabetic'
    ctx.fillStyle = C.ink
    if (!mode && !animating) {
      drawLines(H / 2 - fcY(focus) + off, 1, -1, -1, 0)
      return
    }
    const g = animating ? ease(tw / dur) : 1
    const outA = outF + (outT - outF) * g
    if (outA > 0.01) drawLines(outShift, outA, w0, w1, (1 - outA) * H * 0.35)
    const deco = decoF + (decoT - decoF) * g
    if (deco > 0.01) drawDeco(deco, g)
    ctx.fillStyle = C.ink
    bucketN.fill(0)
    let nb = 0, a = -1
    const wId = D.wId, vw = D.vw, vStr = D.vStr
    const inv = 1 / dur
    for (let q = 0; q < n; q++) {
      let p = 1
      if (animating) { p = (tw - delay[q]) * inv; p = p <= 0 ? 0 : p >= 1 ? 1 : p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2 }
      const s = fs[q] + (ts[q] - fs[q]) * p
      const y = fy[q] + (ty[q] - fy[q]) * p
      if (y > H || y + LH * s < 0) continue
      const x = fx[q] + (tx[q] - fx[q]) * p, wd = vw[wId[w0 + q]] * s
      if (x > W || x + wd < 0) continue
      const al = fa[q] + (ta[q] - fa[q]) * p
      if (al < 0.01) continue
      if ((p < 0.5 ? fk[q] : tk[q]) === 0) {
        if (al !== a) { ctx.globalAlpha = a = al }
        ctx.setTransform(k * s, 0, 0, k * s, k * x, k * (y + BASE * s))
        ctx.fillText(vStr[wId[w0 + q]], 0, 0)
      } else {
        const b = Math.round(al * 20)
        bx[nb] = x; by[nb] = y + (BASE - 13) * s; bw[nb] = wd; bh[nb] = fh[q] + (th[q] - fh[q]) * p; bb[nb] = b
        bucketN[b]++; nb++
      }
    }
    ctx.setTransform(k, 0, 0, k, 0, 0)
    for (let b = 1; b <= 20; b++) {
      if (!bucketN[b]) continue
      ctx.globalAlpha = b / 20
      ctx.beginPath()
      for (let i = 0; i < nb; i++) if (bb[i] === b) ctx.rect(bx[i], by[i], bw[i], bh[i])
      ctx.fill()
    }
    ctx.globalAlpha = 1
  }

  function drawDeco(deco, g) {
    const k = dpr
    ctx.setTransform(k, 0, 0, k, 0, 0)
    const fj = stg(focus), ry = HDR_TOP - 16
    ctx.fillStyle = C.ink
    ctx.globalAlpha = 0.35 * deco
    ctx.fillRect(colLeft[0], ry, colLeft[K - 1] + cw - colLeft[0], 1)
    for (let j = 0; j < K; j++) ctx.fillRect(colLeft[j], ry, 1, 7)
    ctx.globalAlpha = 0.9 * deco
    ctx.fillStyle = C.acc
    ctx.fillRect(colLeft[fj], ry - 1, cw, 2)
    ctx.fillRect(colLeft[fj], ry, 1.5, 8)
    for (let j = 0; j < K; j++) {
      const y = notchF[j] + (notchT[j] - notchF[j]) * g + LH * sCol * 0.5
      ctx.globalAlpha = (j === fj ? 0.85 : 0.5) * deco
      ctx.fillRect(colLeft[j], Math.round(y * k) / k, Math.min(cw * 0.4, 60), 1.5)
    }
    const bt = bandF[0] + (bandT[0] - bandF[0]) * g, bbt = bandF[1] + (bandT[1] - bandF[1]) * g
    if (bbt - bt > 4) {
      ctx.globalAlpha = 0.7 * deco * Math.min(1, (bbt - bt) / 40)
      ctx.fillRect(colLeft[fj], Math.round((bt + 4) * k) / k, cw, 1)
      ctx.fillRect(colLeft[fj], Math.round((bbt - 4) * k) / k, cw, 1)
    }
    ctx.globalAlpha = 1
  }

  const DEMO = [
    [0.6, () => key(' ')], [2.2, () => key('ArrowRight')], [3.0, () => key('ArrowRight')],
    [3.8, () => key('ArrowDown')], [4.4, () => key('ArrowDown')], [5.0, () => key('ArrowDown')],
    [5.8, () => key('ArrowLeft')], [6.8, () => key('Escape')],
  ]
  let demoT = 0, demoI = 0

  function frame(now) {
    if (!D) { if (!virtual) requestAnimationFrame(frame); return }
    const t0 = performance.now()
    const dt = virtual || demo ? 1 / 60 : Math.min(0.05, (now - (frame.last ?? now)) / 1000)
    frame.last = now
    if (demo) { demoT += dt; while (demoI < DEMO.length && DEMO[demoI][0] <= demoT) DEMO[demoI++][1]() }
    update(dt)
    if (dirty) { render(); dirty = false; ft[ftN++ & 8191] = performance.now() - t0 }
    if (!virtual) requestAnimationFrame(frame)
  }

  function hit(mx, my) {
    if (!mode) return
    if (my < bodyTop - 10) {
      for (let j = 0; j < K; j++) if (mx >= colLeft[j] && mx <= colLeft[j] + cw) { retarget(T.central[j], 2); return }
      return
    }
    let best = -1, bd = Infinity
    for (let q = 0; q < n; q++) {
      if (ts[q] !== sCol) continue
      const dx = mx - tx[q], dy = my - ty[q] - LH * sCol * 0.5
      if (dx < -4 || dx > cw) continue
      const d = Math.abs(dy) * 4 + Math.abs(dx) * 0.05
      if (d < bd) { bd = d; best = q }
    }
    if (best >= 0 && bd < 40) retarget(D.wSent[w0 + best], 1)
  }

  cv.addEventListener('click', e => { if (D) hit(e.clientX, e.clientY) })
  addEventListener('wheel', e => {
    if (!D || mode || animating) return
    e.preventDefault()
    const dy = e.deltaMode === 1 ? e.deltaY * LH : e.deltaMode === 2 ? e.deltaY * H : e.deltaY
    const fc = fcY(focus)
    off = Math.max(fc - D.lineY[D.L], Math.min(fc, off - dy))
    wheeling = true; wheelAt = clock; dirty = true
  }, { passive: false })
  addEventListener('keydown', e => {
    if (e.metaKey || e.ctrlKey || e.altKey) return
    if (key(e.key)) { e.preventDefault(); dirty = true }
  })

  mq.addEventListener('change', theme)
  addEventListener('resize', resize)
  theme(); resize()
  cv.focus()

  const ti = Math.max(0, TEXTS.indexOf(qs.get('text') || 'darwin-origin'))
  const at = {}
  if (qs.has('ch')) at.ch = +qs.get('ch')
  if (qs.has('at')) at.at = +qs.get('at')
  loadText(ti, at).then(() => {
    window.__lab = {
      ready: true,
      key: k => { key(k); dirty = true },
      seek: ms => { const steps = Math.round(ms / (1000 / 60)); for (let i = 0; i < steps; i++) frame(performance.now()); render() },
      times: () => Array.from(ft.subarray(0, Math.min(ftN, 8192))),
      reset: () => { ftN = 0 },
      state: () => ({ mode, focus, ch, K, sCol, hs, n, chapters: D.C, refused: T ? T.refused : null, stage: T && mode ? stg(focus) : -1 }),
      tile: c => { const t = getTile(c); return { refused: t.refused, K: t.K, n: t.n, T: t.T, top: t.top } },
      chapter: c => getTile(c),
      setFocus: s => { focus = s; off = 0; dirty = true },
      D: () => D,
    }
    if (!virtual) requestAnimationFrame(frame)
    else render()
    warm(textIdx, 0)
  })

  function warm(ti, c) {
    if (ti !== textIdx || c >= D.C) return
    const t = getTile(c)
    if (!mode && !animating && !t.refused && c === chapterOf(D, focus)) prepare(c, t)
    setTimeout(() => warm(ti, c + 1), 30)
  }
}
