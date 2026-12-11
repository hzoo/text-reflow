const FAMILY = '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif'
const TEXTS = ['emerson-essays', 'darwin-origin', 'austen-pride']
const DEMO_START = { 'emerson-essays': 'Trust thyself', 'darwin-origin': 'It may be said that natural selection is daily', 'austen-pride': 'It is a truth universally' }
const COMMON_N = 150, OTHER_N = 500, SATURATE = 0.006
const CHAPTER_MIN_WORDS = 400
const HOVER_REST = 120
const FS = 20, LH = 32, PARA_GAP = 10
const WORD = /\p{L}(?:[\p{L}’'-]*\p{L})?/u
const NO_STRIP = new Set(['species', 'series', 'mrs', 'its', 'always', 'perhaps', 'whereas', 'alas', 'lens', 'christmas'])
const ABBR = new Set(['mr', 'mrs', 'dr', 'st', 'messrs', 'esq', 'viz', 'vol', 'ch', 'no', 'fig'])

export function stem(w) {
  w = w.toLowerCase().replace(/’/g, "'")
  if (w.endsWith("'s")) w = w.slice(0, -2)
  if (NO_STRIP.has(w) || w.length <= 3) return w
  if (w.endsWith('ies') && w.length > 4) return w.slice(0, -3) + 'y'
  if (w.endsWith('sses')) return w.slice(0, -2)
  if (/(?:shes|ches|xes|zzes)$/.test(w) || w.length > 5 && w.endsWith('oes')) return w.slice(0, -2)
  if (w.endsWith('s') && !/(?:ss|us|is)$/.test(w)) return w.slice(0, -1)
  return w
}

const endsSentence = s => /[.!?][”’"')\]]*$/.test(s)
const startsSentence = s => /^[“‘"'(\[]*[\p{Lu}\d]/u.test(s)
const isHeading = p => p.length <= 80 && /\p{Lu}/u.test(p) && (!/\p{Ll}/u.test(p) || /^chapter\s+[ivxlc\d]+\.?\]?$/i.test(p))
const isChapter = p => /^chapter\s+[ivxlc\d]+\b/i.test(p) || /^[IVXL]+\.(\s|$)/.test(p) || /^(introduction|preface)\.?$/i.test(p)

export function build(raw) {
  const t0 = performance.now()
  const paras = raw.replace(/\r/g, '').split(/\n[ \t]*\n+/).map(p => p.replace(/\s+/g, ' ').trim()).filter(Boolean)
  const text = [], word = [], space = [], bpara = [], bsent = []
  const paraStart = [], paraHead = [], sentStart = []
  let sent = -1, ill = false
  for (let p = 0; p < paras.length; p++) {
    const s = paras[p], head = isHeading(s)
    paraStart.push(text.length); paraHead.push(head ? (isChapter(s) ? 2 : 1) : 0)
    const chunks = s.split(' ')
    let fresh = true
    for (let c = 0; c < chunks.length; c++) {
      const pieces = chunks[c].split(/(?<=[—–]|--)(?=.)/u)
      for (let i = 0; i < pieces.length; i++) {
        if (fresh) { sent++; sentStart.push(text.length); fresh = false }
        const pc = pieces[i], m = pc.match(WORD)
        if (pc.startsWith('[Illustration')) ill = true
        text.push(pc); word.push(m && !ill ? m[0].toLowerCase() : ''); space.push(i === pieces.length - 1 ? 1 : 0); bpara.push(p); bsent.push(sent)
        if (ill && pc.includes(']')) ill = false
        if (!head && i === pieces.length - 1 && c + 1 < chunks.length && endsSentence(pc) && startsSentence(chunks[c + 1])) {
          const core = m ? m[0].toLowerCase() : ''
          if (!(ABBR.has(core) || core.length === 1 && /[.]$/.test(pc))) fresh = true
        }
      }
    }
  }
  paraStart.push(text.length); sentStart.push(text.length)
  const N = text.length
  const paraWords = paras.map((_, p) => paraStart[p + 1] - paraStart[p])
  let starts = []
  for (let p = 0; p < paras.length; p++) if (paraHead[p] === 2) starts.push(p)
  const segWords = (a, b) => { let n = 0; for (let p = a; p < b; p++) n += paraWords[p]; return n }
  starts = starts.filter((p, i) => segWords(p, i + 1 < starts.length ? starts[i + 1] : paras.length) >= CHAPTER_MIN_WORDS)
  if (!starts.length || segWords(0, starts[0]) >= CHAPTER_MIN_WORDS) starts.unshift(0); else starts[0] = 0
  const bchap = new Uint16Array(N)
  for (let c = 0, p = 0; p < paras.length; p++) {
    while (c + 1 < starts.length && starts[c + 1] <= p) c++
    for (let b = paraStart[p]; b < paraStart[p + 1]; b++) bchap[b] = c
  }
  const t1 = performance.now()
  const ids = new Map(), stems = [], formCache = new Map()
  const bterm = new Int32Array(N).fill(-1)
  for (let b = 0; b < N; b++) {
    const w = word[b]; if (!w) continue
    let id = formCache.get(w)
    if (id === undefined) {
      const st = stem(w)
      id = ids.get(st)
      if (id === undefined) { id = stems.length; ids.set(st, id); stems.push(st) }
      formCache.set(w, id)
    }
    bterm[b] = id
  }
  const T = stems.length, count = new Int32Array(T)
  for (let b = 0; b < N; b++) if (bterm[b] >= 0) count[bterm[b]]++
  const postStart = new Int32Array(T + 1)
  for (let t = 0; t < T; t++) postStart[t + 1] = postStart[t] + count[t]
  const fill = postStart.slice(0, T), post = new Int32Array(postStart[T])
  for (let b = 0; b < N; b++) { const t = bterm[b]; if (t >= 0) post[fill[t]++] = b }
  const chaps = new Uint16Array(T)
  for (let t = 0; t < T; t++) { let last = -1; for (let k = postStart[t]; k < postStart[t + 1]; k++) { const c = bchap[post[k]]; if (c !== last) { chaps[t]++; last = c } } }
  const order = Array.from({ length: T }, (_, i) => i).sort((a, b) => count[b] - count[a])
  const common = new Uint8Array(T), rank = new Map()
  for (let i = 0; i < Math.min(OTHER_N, T); i++) rank.set(stems[order[i]], i)
  const t2 = performance.now()
  return {
    N, text, word, space: Uint8Array.from(space), bpara: Int32Array.from(bpara), bsent: Int32Array.from(bsent), bchap, bterm,
    paraStart, paraHead, sentStart, nSent: sent + 1, nChap: starts.length,
    stems, count, postStart, post, chaps, common, order, rank, forms: new Array(T),
    ms: { parse: t1 - t0, index: t2 - t1 },
  }
}

export function markCommon(B, others) {
  let total = 0
  for (let t = 0; t < B.count.length; t++) total += B.count[t]
  for (let i = 0; i < Math.min(COMMON_N, B.order.length); i++) {
    const t = B.order[i]
    if (others.every(o => o.rank.has(B.stems[t])) || B.count[t] > total * SATURATE) B.common[t] = 1
  }
}

export function formsOf(B, t) {
  if (B.forms[t]) return B.forms[t]
  const m = new Map()
  for (let k = B.postStart[t]; k < B.postStart[t + 1]; k++) { const w = B.word[B.post[k]]; m.set(w, (m.get(w) || 0) + 1) }
  return (B.forms[t] = [...m].sort((a, b) => b[1] - a[1]).map(e => e[0]))
}

if (typeof document !== 'undefined') boot()

function boot() {
  const q = new URLSearchParams(location.search)
  const DEMO = q.get('demo') === '1', MANUAL = q.has('manual') || q.has('frame'), ECHO = q.get('echo') === '1'
  const cv = document.getElementById('c'), ctx = cv.getContext('2d', { alpha: false })
  const mapCv = document.createElement('canvas'), mctx = mapCv.getContext('2d')
  const dark = matchMedia('(prefers-color-scheme: dark)')
  let C
  const theme = () => {
    C = dark.matches
      ? { bg: '#151514', ink: '#e4e0d8', dim: 'rgba(228,224,216,0.46)', meta: 'rgba(228,224,216,0.5)', bar: 'rgba(228,224,216,0.17)', head: 'rgba(228,224,216,0.5)', band: 'rgba(228,224,216,0.07)', hov: '#ffffff', hovBg: 'rgba(255,255,255,0.13)', a: '#ff922b', aBg: 'rgba(255,146,43,0.26)', b: '#4dabf7', bBg: 'rgba(77,171,247,0.26)', echo: 'rgba(255,255,255,0.5)' }
      : { bg: '#f6f4ef', ink: '#1c1b19', dim: 'rgba(28,27,25,0.44)', meta: 'rgba(28,27,25,0.5)', bar: 'rgba(28,27,25,0.15)', head: 'rgba(28,27,25,0.5)', band: 'rgba(28,27,25,0.06)', hov: '#000000', hovBg: 'rgba(28,27,25,0.11)', a: '#e8590c', aBg: 'rgba(232,89,12,0.2)', b: '#1971c2', bBg: 'rgba(25,113,194,0.2)', echo: 'rgba(0,0,0,0.45)' }
  }
  theme()

  let built = null, B = null, name = TEXTS.includes(q.get('text')) ? q.get('text') : TEXTS[0]
  let W = 0, H = 0, dpr = 1, measure = 680, colX = 0, spaceW = 5
  let boxW, boxX, boxLine, lineStart, lineEnd, lineX, lineW, lineY, nLines = 0, docH = 0
  let mapX = 0, mapY = 0, mapW = 0, mapH = 0, rowH = 1, rpc = 1, cols = 1, colW = 10, GAP = 5, lineRow, rowLine, nRows = 0
  let cur = 0, camY = 0, camT = 0, now = 0, last = 0, dirty = true
  let hover = -1, candT = -1, candAt = 0, pins = [-1, -1], cursor = -1, kbd = false, echo = -1
  let px = -1, py = -1, slotLines = [''], back = []
  const ft = new Float32Array(1200); let ftN = 0
  const widths = new Map()
  const stats = { build: null, hover: [] }
  window.__stats = stats; window.__ft = () => Array.from(ft.subarray(0, Math.min(ftN, ft.length)))

  async function load(n) {
    name = n
    if (!built) {
      const raws = await Promise.all(TEXTS.map(async t => (await fetch(`../texts/${t}.txt`)).text()))
      const s = performance.now()
      built = {}; raws.forEach((r, i) => built[TEXTS[i]] = build(r))
      for (const t of TEXTS) markCommon(built[t], TEXTS.filter(o => o !== t).map(o => built[o]))
      stats.allBuildMs = +(performance.now() - s).toFixed(1)
    }
    B = built[n]
    const t0 = performance.now()
    ctx.font = `${FS}px ${FAMILY}`
    spaceW = ctx.measureText(' ').width
    widths.clear()
    boxW = new Float32Array(B.N)
    for (let b = 0; b < B.N; b++) { const s = B.text[b]; let w = widths.get(s); if (w === undefined) { w = ctx.measureText(s).width; widths.set(s, w) } boxW[b] = w }
    stats.build = { text: n, words: B.N, terms: B.stems.length, chapters: B.nChap, sentences: B.nSent, parseMs: +B.ms.parse.toFixed(1), indexMs: +B.ms.index.toFixed(1), measureMs: +(performance.now() - t0).toFixed(1), distinct: widths.size }
    hover = candT = cursor = echo = -1; pins = [-1, -1]; back = []; kbd = false
    cur = 0
    if (DEMO) { const k = findSentence(DEMO_START[n]); if (k >= 0) cur = k }
    resize(true)
    camY = camT = target(cur)
    setEcho(); setSlot()
    if (DEMO) startDemo()
    history.replaceState(null, '', '?' + new URLSearchParams({ ...Object.fromEntries(q), text: n }))
  }

  function findSentence(phrase) {
    const w = phrase.toLowerCase().split(' ')
    for (let b = 0; b + w.length < B.N; b++) {
      let ok = true
      for (let i = 0; i < w.length && ok; i++) ok = B.word[b + i] === w[i]
      if (ok) return B.bsent[b]
    }
    return -1
  }

  function resize(force) {
    const nw = innerWidth, nh = innerHeight
    if (!force && nw === W && nh === H) return
    W = nw; H = nh; dpr = Math.min(2, devicePixelRatio || 1)
    cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + 'px'; cv.style.height = H + 'px'
    mapW = Math.max(160, Math.min(320, Math.round(W * 0.21)))
    measure = Math.min(680, W - mapW - 120)
    colX = Math.round(Math.min((W - measure) / 2, W - mapW - 70 - measure))
    if (B) { layout(); layoutMap(); camY = camT = target(cur) }
    dirty = true
  }

  function layout() {
    const N = B.N
    boxX = new Float32Array(N); boxLine = new Int32Array(N)
    const cap = N + B.paraStart.length
    lineStart = new Int32Array(cap); lineEnd = new Int32Array(cap); lineX = new Float32Array(cap); lineW = new Float32Array(cap); lineY = new Float64Array(cap)
    nLines = 0
    let y = 0
    const P = B.paraStart.length - 1
    const end = (s, e, w, head) => { lineStart[nLines] = s; lineEnd[nLines] = e; lineW[nLines] = w; lineX[nLines] = head ? (measure - w) / 2 : 0; lineY[nLines] = y; nLines++ }
    for (let p = 0; p < P; p++) {
      const head = B.paraHead[p], s = B.paraStart[p], e = B.paraStart[p + 1]
      if (head && p > 0 && !B.paraHead[p - 1]) y += head === 2 ? LH * 2 : LH
      let ls = s, x = 0, lw = 0
      for (let b = s; b < e; b++) {
        const w = boxW[b]
        if (x > 0 && x + w > measure) { end(ls, b, lw, head); y += LH; ls = b; x = 0 }
        boxX[b] = x; boxLine[b] = nLines; lw = x + w; x = lw + (B.space[b] ? spaceW : 0)
      }
      end(ls, e, lw, head)
      y += LH + (head ? LH * 0.5 : PARA_GAP)
    }
    docH = y
  }

  function layoutMap() {
    mapX = W - mapW - 24; mapY = 22; mapH = H - 44
    lineRow = new Int32Array(nLines)
    let r = 0
    for (let l = 0; l < nLines; l++) {
      const b = lineStart[l]
      if (l > 0 && B.paraHead[B.bpara[b]] === 2 && B.paraStart[B.bpara[b]] === b) r += 4
      lineRow[l] = r++
    }
    nRows = r
    rowLine = new Int32Array(nRows).fill(-1)
    for (let l = 0; l < nLines; l++) rowLine[lineRow[l]] = l
    for (let l = 0, f = -1; l < nRows; l++) { if (rowLine[l] >= 0) f = rowLine[l]; else rowLine[l] = f }
    for (const rh of [3, 2, 1.5, 1, 0.75, 0.5, 0.375, 0.25]) {
      rowH = rh; rpc = Math.floor(mapH / rh); cols = Math.ceil(nRows / rpc); colW = (mapW - (cols - 1) * GAP) / cols
      if (colW >= 11) break
    }
    if (cols === 1) colW = Math.min(colW, 90)
    mapCv.width = Math.ceil(mapW * dpr); mapCv.height = Math.ceil(mapH * dpr)
    renderMap()
  }

  function renderMap() {
    mctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    mctx.clearRect(0, 0, mapW, mapH)
    const s = colW / measure, h = Math.max(rowH * 0.62, 0.5)
    for (let l = 0; l < nLines; l++) {
      const r = lineRow[l], c = (r / rpc) | 0
      mctx.fillStyle = B.paraHead[B.bpara[lineStart[l]]] ? C.head : C.bar
      mctx.fillRect(c * (colW + GAP) + lineX[l] * s, (r - c * rpc) * rowH, Math.max(0.5, lineW[l] * s), h)
    }
  }

  const rowXY = r => { const c = (r / rpc) | 0; return [mapX + c * (colW + GAP), mapY + (r - c * rpc) * rowH] }

  function target(s) {
    const a = lineY[boxLine[B.sentStart[s]]], z = lineY[boxLine[B.sentStart[s + 1] - 1]] + LH
    return z - a > H * 0.8 ? a + H * 0.3 : (a + z) / 2
  }

  function go(s, push) {
    s = Math.max(0, Math.min(B.nSent - 1, s))
    if (push) back.push(cur)
    const far = Math.abs(target(s) - camY) > H * 1.5
    cur = s; camT = target(s)
    if (far) camY = camT - Math.sign(camT - camY) * H * 0.6
    cursor = -1; setEcho(); dirty = true
  }

  function setEcho() {
    echo = -1
    if (!ECHO) return
    let best = 1e9
    for (let b = B.sentStart[cur]; b < B.sentStart[cur + 1]; b++) {
      const t = B.bterm[b]
      if (t >= 0 && !B.common[t] && B.count[t] >= 2 && B.count[t] < best) { best = B.count[t]; echo = t }
    }
  }

  function setSlot() {
    slotLines = ['', '', '', '', '']
    if (hover >= 0) {
      const n = B.count[hover], f = formsOf(B, hover)
      slotLines[0] = f[0]
      slotLines[1] = n === 1 ? 'only here' : `${n} times · ${B.chaps[hover]} of ${B.nChap} chapters`
      slotLines[2] = f.length > 1 ? f.slice(0, 4).join(', ') + (f.length > 4 ? ' …' : '') : ''
    }
    for (let i = 0; i < 2; i++) if (pins[i] >= 0) slotLines[3 + i] = `${formsOf(B, pins[i])[0]}  ${B.count[pins[i]]} · ${B.chaps[pins[i]]}/${B.nChap}`
    dirty = true
  }

  function setHover(t) {
    const s = performance.now()
    hover = t; formsOf(B, t); setSlot()
    stats.hover.push({ set: performance.now() - s, t })
  }

  function pin(t) {
    if (t < 0) return
    const i = pins.indexOf(t)
    if (i >= 0) pins[i] = -1
    else if (pins[0] < 0) pins[0] = t
    else if (pins[1] < 0) pins[1] = t
    else pins[1] = t
    setSlot()
  }

  function hitBox(x, y) {
    if (x < colX - 8 || x > colX + measure + 8) return -1
    const d = y - H / 2 + camY
    let lo = 0, hi = nLines - 1
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (lineY[m] <= d) lo = m; else hi = m - 1 }
    if (d < lineY[lo] || d > lineY[lo] + LH) return -1
    const xx = x - colX - lineX[lo]
    for (let b = lineStart[lo]; b < lineEnd[lo]; b++) if (xx >= boxX[b] - spaceW / 2 && xx <= boxX[b] + boxW[b] + spaceW / 2) return b
    return -1
  }

  function inMap(x, y) { return x >= mapX - 6 && x <= mapX + mapW + 6 && y >= mapY - 4 && y <= mapY + mapH + 4 }

  function mapHit(x, y) {
    let best = -1, bd = 64
    const s = colW / measure
    for (const t of [hover, pins[0], pins[1], echo]) {
      if (t < 0) continue
      for (let k = B.postStart[t]; k < B.postStart[t + 1]; k++) {
        const b = B.post[k], l = boxLine[b], [cx, cy] = rowXY(lineRow[l])
        const dx = cx + (lineX[l] + boxX[b] + boxW[b] / 2) * s - x, dy = cy + rowH / 2 - y, dd = dx * dx + dy * dy
        if (dd < bd) { bd = dd; best = b }
      }
    }
    if (best >= 0) return best
    const c = Math.max(0, Math.min(cols - 1, Math.floor((x - mapX + GAP / 2) / (colW + GAP))))
    const r = Math.max(0, Math.min(nRows - 1, c * rpc + Math.floor((y - mapY) / rowH)))
    return rowLine[r] >= 0 ? lineStart[rowLine[r]] : -1
  }

  function pointer(x, y) {
    px = x; py = y
    const b = hitBox(x, y), t = b >= 0 ? B.bterm[b] : -1
    if (t >= 0 && !B.common[t]) { if (t !== candT) { candT = t; candAt = now } }
    else candT = -1
    cv.style.cursor = inMap(x, y) ? 'pointer' : 'default'
  }

  function click(x, y) {
    if (inMap(x, y)) { const b = mapHit(x, y); if (b >= 0) { go(B.bsent[b], true); cursor = b; dirty = true } return }
    const b = hitBox(x, y), t = b >= 0 ? B.bterm[b] : -1
    if (t >= 0 && !B.common[t]) { if (hover !== t) setHover(t); pin(t) }
  }

  function moveCursor(d) {
    kbd = true
    let b = cursor >= 0 ? cursor + d : (d > 0 ? B.sentStart[cur] : B.sentStart[cur + 1] - 1)
    while (b >= 0 && b < B.N && (B.bterm[b] < 0 || B.common[B.bterm[b]])) b += d
    if (b < 0 || b >= B.N) return
    if (B.bsent[b] !== cur) { cur = B.bsent[b]; camT = target(cur); setEcho() }
    cursor = b; setHover(B.bterm[b])
  }

  function key(k, e) {
    if (k >= '1' && k <= '3') { load(TEXTS[+k - 1]); return }
    if (!B) return
    if (k === 'j' || k === 'ArrowDown' || k === ' ') go(cur + 1)
    else if (k === 'k' || k === 'ArrowUp') go(cur - 1)
    else if (k === 'w' || k === 'ArrowRight') moveCursor(1)
    else if (k === 'b' || k === 'ArrowLeft') moveCursor(-1)
    else if (k === 'Enter') pin(kbd && cursor >= 0 ? B.bterm[cursor] : hover)
    else if (k === 'Escape') { hover = candT = cursor = -1; pins = [-1, -1]; kbd = false; setSlot() }
    else if (k === 'Backspace') { if (back.length) go(back.pop()) }
    else return
    e && e.preventDefault()
    dirty = true
  }

  addEventListener('keydown', e => { if (e.metaKey || e.ctrlKey || e.altKey) return; key(e.key, e) })
  cv.addEventListener('mousemove', e => { if (DEMO) return; kbd = false; pointer(e.clientX, e.clientY) })
  cv.addEventListener('mouseleave', () => { candT = -1 })
  cv.addEventListener('click', e => { if (!DEMO) click(e.clientX, e.clientY) })
  let wheelAcc = 0
  cv.addEventListener('wheel', e => {
    e.preventDefault(); if (!B) return
    wheelAcc += e.deltaY
    while (Math.abs(wheelAcc) >= 50) { const d = Math.sign(wheelAcc); wheelAcc -= d * 50; go(cur + d) }
  }, { passive: false })
  addEventListener('resize', () => resize(false))
  dark.addEventListener('change', () => { theme(); if (B) renderMap(); dirty = true })

  function marks(t, color, big) {
    if (t < 0) return
    ctx.fillStyle = color
    const mh = big ? Math.max(3, rowH * 1.5) : Math.max(2, rowH), x0 = big === 2 ? colW / 2 + 1 : -2, w = big ? colW / 2 + 1 : colW + 4
    for (let k = B.postStart[t]; k < B.postStart[t + 1]; k++) {
      const r = lineRow[boxLine[B.post[k]]], c = (r / rpc) | 0
      ctx.fillRect(mapX + c * (colW + GAP) + x0, mapY + (r - c * rpc) * rowH + rowH / 2 - mh / 2, big === 3 ? colW + 4 : w, mh)
    }
  }

  function rowsBand(r0, r1, color, pad) {
    ctx.fillStyle = color
    while (r0 <= r1) {
      const c = (r0 / rpc) | 0, re = Math.min(r1, c * rpc + rpc - 1), [x, y] = rowXY(r0)
      ctx.fillRect(x - pad, y - pad, colW + pad * 2, (re - r0 + 1) * rowH + pad * 2)
      r0 = re + 1
    }
  }

  function draw() {
    const t0 = performance.now()
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.fillStyle = C.bg; ctx.fillRect(0, 0, W, H)
    if (!B) return
    const top = camY - H / 2
    let l0 = 0, hi = nLines - 1
    while (l0 < hi) { const m = (l0 + hi + 1) >> 1; if (lineY[m] <= top - LH) l0 = m; else hi = m - 1 }
    let l1 = l0
    while (l1 < nLines && lineY[l1] < top + H) l1++
    const ox = colX, oy = -top
    for (let l = l0; l < l1; l++) {
      const y = lineY[l] + oy + 4
      for (let b = lineStart[l]; b < lineEnd[l]; b++) {
        const t = B.bterm[b]
        if (t < 0) continue
        const bg = t === pins[0] ? C.aBg : t === pins[1] ? C.bBg : t === hover ? C.hovBg : null
        if (bg) { ctx.fillStyle = bg; ctx.fillRect(ox + lineX[l] + boxX[b] - 3, y, boxW[b] + 6, LH - 6) }
      }
    }
    ctx.font = `${FS}px ${FAMILY}`
    ctx.textBaseline = 'alphabetic'
    for (let pass = 0; pass < 2; pass++) {
      ctx.fillStyle = pass ? C.ink : C.dim
      for (let l = l0; l < l1; l++) {
        const y = lineY[l] + oy + 22
        for (let b = lineStart[l]; b < lineEnd[l]; b++) if ((B.bsent[b] === cur) === !!pass) ctx.fillText(B.text[b], ox + lineX[l] + boxX[b], y)
      }
    }
    if (kbd && cursor >= 0) { const l = boxLine[cursor]; ctx.fillStyle = C.ink; ctx.fillRect(ox + lineX[l] + boxX[cursor], lineY[l] + oy + 27, boxW[cursor], 2) }
    if (echo >= 0) {
      ctx.fillStyle = C.echo
      for (let b = B.sentStart[cur]; b < B.sentStart[cur + 1]; b++) if (B.bterm[b] === echo) { const l = boxLine[b]; for (let x = 0; x < boxW[b]; x += 4) ctx.fillRect(ox + lineX[l] + boxX[b] + x, lineY[l] + oy + 27, 2, 1.5) }
    }

    ctx.drawImage(mapCv, 0, 0, mapCv.width, mapCv.height, mapX, mapY, mapW, mapH)
    const v0 = lineRow[Math.max(0, l0 + 1)], v1 = lineRow[Math.max(0, l1 - 2)]
    rowsBand(v0, v1, C.band, 2)
    const s0 = lineRow[boxLine[B.sentStart[cur]]], s1 = lineRow[boxLine[B.sentStart[cur + 1] - 1]]
    rowsBand(s0, s1, C.ink, 0.5)
    { const [x, y] = rowXY(s0); ctx.fillStyle = C.ink; ctx.fillRect(x - 5, y - 1, 2.5, (s1 - s0 + 1) * rowH + 2) }
    marks(echo, C.echo, false)
    if (hover !== pins[0] && hover !== pins[1]) marks(hover, C.hov, 3)
    marks(pins[0], C.a, 1)
    marks(pins[1], C.b, 2)
    const tm = performance.now() - t0

    const sx = colX - 44, sy = H / 2 - 6
    ctx.textAlign = 'right'
    if (slotLines[0]) {
      ctx.font = `${FS}px ${FAMILY}`; ctx.fillStyle = hover === pins[0] ? C.a : hover === pins[1] ? C.b : C.ink
      ctx.fillText(slotLines[0], sx, sy)
      ctx.font = `14px ${FAMILY}`; ctx.fillStyle = C.meta
      ctx.fillText(slotLines[1], sx, sy + 22)
      if (slotLines[2]) ctx.fillText(slotLines[2], sx, sy + 41)
    }
    ctx.font = `14px ${FAMILY}`
    for (let i = 0; i < 2; i++) {
      if (!slotLines[3 + i]) continue
      const y = sy + 84 + i * 22
      ctx.fillStyle = C.meta; ctx.fillText(slotLines[3 + i], sx - 16, y)
      ctx.fillStyle = i ? C.b : C.a; ctx.fillRect(sx - 8, y - 9, 8, 8)
    }
    ctx.textAlign = 'left'
    ctx.font = '11px -apple-system, system-ui, sans-serif'
    ctx.fillStyle = C.meta
    ctx.globalAlpha = 0.75
    ctx.fillText('rest on a word  ·  click/↵ pin  ·  esc clear', 18, H - 32)
    ctx.fillText('j k sentence  ·  w b word  ·  map click jump  ·  ⌫ back', 18, H - 17)
    ctx.globalAlpha = 1
    if (DEMO && px >= 0) {
      ctx.fillStyle = C.ink; ctx.strokeStyle = C.bg; ctx.lineWidth = 1.5
      ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px, py + 17); ctx.lineTo(px + 4.5, py + 13); ctx.lineTo(px + 8, py + 20); ctx.lineTo(px + 10, py + 19); ctx.lineTo(px + 7, py + 12.5); ctx.lineTo(px + 12, py + 12); ctx.closePath(); ctx.stroke(); ctx.fill()
    }
    stats.lastMarksMs = tm
  }

  let demo = null
  function startDemo() {
    const words = []
    for (let b = B.sentStart[cur]; b < B.sentStart[cur + 1]; b++) { const t = B.bterm[b]; if (t >= 0 && !B.common[t]) words.push(b) }
    const byCount = words.slice().sort((a, b) => B.count[B.bterm[a]] - B.count[B.bterm[b]])
    const A = byCount.find(b => B.count[B.bterm[b]] >= 4) ?? byCount[0], Bw = byCount[byCount.length - 1]
    const at = b => { const l = boxLine[b]; return [colX + lineX[l] + boxX[b] + boxW[b] * 0.45, lineY[l] - camT + H / 2 + LH * 0.6] }
    const farMark = () => {
      const t = B.bterm[A], s = colW / measure; let best = null, bd = -1
      for (let k = B.postStart[t]; k < B.postStart[t + 1]; k++) { const b = B.post[k], d = Math.abs(boxLine[b] - boxLine[A]); if (d > bd && d < nLines * 0.7) { bd = d; best = b } }
      const l = boxLine[best], [cx, cy] = rowXY(lineRow[l]); return [cx + (lineX[l] + boxX[best] + boxW[best] / 2) * s, cy + rowH / 2]
    }
    demo = { t0: now, i: 0, mv: null, steps: [
      [0.2, () => move(...at(A), 0.6)],
      [1.6, () => click(px, py)],
      [2.0, () => move(...at(Bw), 0.6)],
      [3.3, () => click(px, py)],
      [3.7, () => move(...farMark(), 0.7)],
      [4.8, () => click(px, py)],
      [6.0, () => key('Backspace')],
      [6.8, () => key('j')],
      [7.3, () => key('j')],
    ] }
    px = colX + measure * 0.7; py = H * 0.78
  }
  function move(x, y, dur) { demo.mv = { x0: px, y0: py, x, y, t0: now, dur: dur * 1000 } }
  function tickDemo() {
    if (!demo) return
    const t = (now - demo.t0) / 1000
    while (demo.i < demo.steps.length && demo.steps[demo.i][0] <= t) demo.steps[demo.i++][1]()
    const m = demo.mv
    if (m) {
      const u = Math.min(1, (now - m.t0) / m.dur), e = u < 0.5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2
      pointer(m.x0 + (m.x - m.x0) * e, m.y0 + (m.y - m.y0) * e); dirty = true
      if (u >= 1) demo.mv = null
    }
  }

  function step(dt) {
    tickDemo()
    if (candT >= 0 && candT !== hover && now - candAt >= HOVER_REST) setHover(candT)
    const d = camT - camY
    if (Math.abs(d) > 0.3) { camY += d * (1 - Math.exp(-dt / 85)); dirty = true } else if (d !== 0) { camY = camT; dirty = true }
  }

  function frame(ts) {
    if (!MANUAL) {
      const dt = last ? Math.min(50, ts - last) : 16.7; last = ts; now += dt
      const s = performance.now()
      step(dt)
      if (dirty) { draw(); dirty = false; ft[ftN++ % ft.length] = performance.now() - s }
      requestAnimationFrame(frame)
    }
  }
  window.__advance = ms => { for (let t = 0; t < ms; t += 1000 / 60) { now += 1000 / 60; step(1000 / 60) } draw(); dirty = false }
  window.__app = { key, pointer: (x, y) => { kbd = false; pointer(x, y) }, click, get state() { return { cur, hover, pins: pins.slice(), echo, stem: hover >= 0 ? B.stems[hover] : null, slot: slotLines.slice(), map: { cols, rowH, colW, nRows } } }, bench() {
    const ts = [], terms = []
    for (let t = 0; t < B.stems.length; t++) if (!B.common[t]) terms.push(t)
    for (let i = 0; i < 400; i++) { const t = terms[(i * 7919) % terms.length]; const s = performance.now(); setHover(t); draw(); ts.push(performance.now() - s) }
    return ts
  }, async load(n) { await load(n) } }
  window.__ready = load(name).then(() => { if (q.has('frame')) window.__advance(+q.get('frame') * 1000 / 30) })
  requestAnimationFrame(frame)
}
