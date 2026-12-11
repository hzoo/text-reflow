import { tokenize, detect } from './detect.js'

const TEXTS = ['emerson-essays', 'darwin-origin', 'austen-pride']
const q = new URLSearchParams(location.search)
const FONT_PX = 20, LH = 32, MEASURE = 680, PARA_GAP = 14, TABLE_GAP = 10, INDENT = 32, HEAD_GAP = 40
const FONT = `${FONT_PX}px "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif`
const TOGGLE_MS = 750

const canvas = document.getElementById('c')
const ctx = canvas.getContext('2d')
const dark = matchMedia('(prefers-color-scheme: dark)')
let FG = '', BG = ''
const readColors = () => { const cs = getComputedStyle(document.documentElement); FG = cs.getPropertyValue('--fg').trim(); BG = cs.getPropertyValue('--bg').trim() }

let doc = null, tables = [], N = 0, S = 0
let FAR = null, W = null, PX = null, PY = null, TX = null, TY = null, wordSent = null, tableSent = null
let textName = TEXTS.includes(q.get('text')) ? q.get('text') : 'emerson-essays'

const widthCache = new Map()
function wordWidth(w) {
  let v = widthCache.get(w)
  if (v === undefined) { v = ctx.measureText(w).width; widthCache.set(w, v) }
  return v
}

function build(raw) {
  doc = tokenize(raw)
  tables = detect(doc)
  N = doc.words.length
  S = doc.sentStart.length - 1
  ctx.font = FONT
  widthCache.clear()
  W = new Float32Array(N)
  for (let i = 0; i < N; i++) W[i] = wordWidth(doc.words[i])
  const SP = wordWidth(' ')
  wordSent = new Int32Array(N)
  for (let s = 0; s < S; s++) for (let i = doc.sentStart[s]; i < doc.sentStart[s + 1]; i++) wordSent[i] = s
  tableSent = new Int32Array(tables.length)
  for (let t = 0; t < tables.length; t++) tableSent[t] = wordSent[tables[t].rows[0].a]
  const byPara = new Map()
  for (const t of tables) {
    const p = doc.wordPara[t.rows[0].a]
    if (!byPara.has(p)) byPara.set(p, [])
    byPara.get(p).push(t)
  }
  PX = new Float32Array(N); PY = new Float32Array(N); TX = new Float32Array(N); TY = new Float32Array(N)
  const P = doc.paraStart.length - 1

  let x = 0, y = 0
  const flow = (a, b, X, Y, lineX, right) => {
    for (let i = a; i < b; i++) {
      if (x > lineX && x + W[i] > right) { y += LH; x = lineX }
      X[i] = x; Y[i] = y; x += W[i] + SP
    }
  }

  const placeRow = (r, from, colX, X, Y) => {
    let aw = 0; for (let k = r.anchorA; k < r.anchorB; k++) aw += W[k] + SP
    const hang = colX + aw < MEASURE * 0.6 ? colX + aw : colX
    x = colX
    for (let k = from; k < r.b; k++) {
      if (k >= r.anchorB && x > hang && x + W[k] > MEASURE + 40) { y += LH; x = hang }
      X[k] = x; Y[k] = y; x += W[k] + SP
    }
  }
  for (const table of [false, true]) {
    const X = table ? TX : PX, Y = table ? TY : PY
    y = 0; x = 0
    for (let p = 0; p < P; p++) {
      const a = doc.paraStart[p], b = doc.paraStart[p + 1]
      const head = doc.paraHeading[p]
      if (p > 0) y += LH + (head ? HEAD_GAP : PARA_GAP)
      x = 0
      const ts = table ? byPara.get(p) : null
      if (!ts) { flow(a, b, X, Y, 0, MEASURE); continue }
      let i = a, gapped = false
      for (const t of ts) {
        let maxPre = 0
        for (let ri = t.lead ? 1 : 0; ri < t.rows.length; ri++) {
          const r = t.rows[ri]
          let pw = 0; for (let k = r.a; k < r.anchorA; k++) pw += W[k] + SP
          if (pw > maxPre) maxPre = pw
        }
        let colX = INDENT + maxPre, r0 = 0
        if (gapped && t.rows[0].a !== i) { y += TABLE_GAP }
        if (t.lead) {
          if (gapped && t.rows[0].a === i) y += TABLE_GAP
          flow(i, t.rows[0].anchorA, X, Y, 0, MEASURE)
          if (x >= colX && x <= MEASURE * 0.6) { colX = x; r0 = 1; placeRow(t.rows[0], t.rows[0].anchorA, colX, X, Y) }
          else { if (x > 0) y += LH; r0 = 1; placeRow(t.rows[0], t.rows[0].anchorA, colX, X, Y) }
        } else {
          flow(i, t.rows[0].a, X, Y, 0, MEASURE)
          if (x > 0) { y += LH; x = 0 }
          if (t.rows[0].a > a && !(gapped && t.rows[0].a === i)) y += TABLE_GAP
        }
        for (let ri = r0; ri < t.rows.length; ri++) {
          const r = t.rows[ri]
          if (ri > 0) y += LH
          let pw = 0; for (let k = r.a; k < r.anchorA; k++) pw += W[k] + SP
          x = colX - pw
          for (let k = r.a; k < r.anchorA; k++) { X[k] = x; Y[k] = y; x += W[k] + SP }
          placeRow(r, r.anchorA, colX, X, Y)
        }
        i = t.rows[t.rows.length - 1].b
        gapped = false
        if (i < b) { y += LH; x = 0; gapped = true }
      }
      if (gapped && i < b) y += TABLE_GAP
      flow(i, b, X, Y, 0, MEASURE)
    }
  }
}

function markFar() {
  FAR = new Uint8Array(N)
  for (let i = 0; i < N; i++) FAR[i] = Math.abs(TX[i] - PX[i]) > MEASURE * 0.3 ? 1 : 0
  for (const t of tables) for (let i = t.rows[0].a; i < t.rows[t.rows.length - 1].b; i++) FAR[i] = 0
}

let focus = 0, mix = 1, mixFrom = 1, mixTo = 1, mixT0 = 0
let resid = 0, residV = 0
let now = 0, dirty = true
let vw = 0, vh = 0, dpr = 1

const ease = u => u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2
const centerOf = (Y, s) => {
  const a = doc.sentStart[s], b = doc.sentStart[s + 1] - 1
  return (Y[a] + Y[b]) * 0.5 - FONT_PX * 0.35
}
const camFor = a => { const cp = centerOf(PY, focus), ct = centerOf(TY, focus); return cp + (ct - cp) * a }

function setFocus(s) {
  s = Math.max(0, Math.min(S - 1, s))
  if (s === focus) return
  const before = camFor(mix) + resid
  focus = s
  resid = before - camFor(mix)
  dirty = true
}

function toggle() {
  mixFrom = mix; mixTo = mixTo > 0.5 ? 0 : 1; mixT0 = now; dirty = true
}

function jumpTable(dir) {
  if (!tables.length) return
  let t = -1
  if (dir > 0) { for (let k = 0; k < tables.length; k++) if (tableSent[k] > focus) { t = k; break } }
  else { for (let k = tables.length - 1; k >= 0; k--) if (tableSent[k] < focus) { t = k; break } }
  if (t >= 0) setFocus(tableSent[t])
}

function key(k) {
  if (!doc) return
  if (k === 'j' || k === 'ArrowDown') setFocus(focus + 1)
  else if (k === 'k' || k === 'ArrowUp') setFocus(focus - 1)
  else if (k === 't') toggle()
  else if (k === 'n') jumpTable(1)
  else if (k === 'p') jumpTable(-1)
  else if (k === '1' || k === '2' || k === '3') load(TEXTS[+k - 1])
}

addEventListener('keydown', e => { if (e.metaKey || e.ctrlKey || e.altKey) return; key(e.key) })
let wheelAcc = 0
addEventListener('wheel', e => {
  wheelAcc += e.deltaY
  while (wheelAcc > 60) { wheelAcc -= 60; setFocus(focus + 1) }
  while (wheelAcc < -60) { wheelAcc += 60; setFocus(focus - 1) }
}, { passive: true })

function resize() {
  dpr = Math.min(2, devicePixelRatio || 1)
  vw = innerWidth; vh = innerHeight
  canvas.width = Math.round(vw * dpr); canvas.height = Math.round(vh * dpr)
  readColors(); dirty = true
}
addEventListener('resize', resize)
dark.addEventListener('change', () => { readColors(); dirty = true })

function lowerBound(Y, v) {
  let lo = 0, hi = N
  while (lo < hi) { const m = (lo + hi) >> 1; if (Y[m] < v) lo = m + 1; else hi = m }
  return lo
}

function step(dt) {
  now += dt
  if (mix !== mixTo) {
    const u = Math.min(1, (now - mixT0) / TOGGLE_MS)
    mix = mixFrom + (mixTo - mixFrom) * ease(u)
    if (u >= 1) mix = mixTo
    dirty = true
  }
  if (resid !== 0 || residV !== 0) {
    const h = Math.min(dt, 50) / 1000, w = 15
    residV += (-w * w * resid - 2 * w * residV) * h
    resid += residV * h
    if (Math.abs(resid) < 0.05 && Math.abs(residV) < 0.5) { resid = 0; residV = 0 }
    dirty = true
  }
}

function draw() {
  if (!dirty || !doc) return
  dirty = false
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.fillStyle = BG
  ctx.fillRect(0, 0, vw, vh)
  ctx.font = FONT
  ctx.textBaseline = 'alphabetic'
  const a = mix, b = 1 - a
  const cp = centerOf(PY, focus), ct = centerOf(TY, focus)
  const half = vh * 0.5 + LH
  const lo = Math.min(lowerBound(PY, cp + resid - half), lowerBound(TY, ct + resid - half))
  const hi = Math.max(lowerBound(PY, cp + resid + half), lowerBound(TY, ct + resid + half))
  const left = Math.round((vw - MEASURE) * 0.5)
  const midY = vh * 0.5 - resid
  const fa = doc.sentStart[focus], fb = doc.sentStart[focus + 1]
  const dip = 1 - 0.75 * Math.sin(Math.PI * a)
  ctx.fillStyle = FG
  let alpha = -1
  for (let i = lo; i < hi && i < N; i++) {
    const want = (i >= fa && i < fb ? 1 : 0.34) * (FAR[i] ? dip : 1)
    if (want !== alpha) { ctx.globalAlpha = alpha = want }
    const x = PX[i] * b + TX[i] * a
    const y = (PY[i] - cp) * b + (TY[i] - ct) * a + midY
    ctx.fillText(doc.words[i], left + x, y)
  }
  ctx.globalAlpha = 1
}

let raw = 0
function loop(t) {
  const dt = raw ? Math.min(100, t - raw) : 16
  raw = t
  step(dt); draw()
  requestAnimationFrame(loop)
}

async function load(name) {
  textName = name
  const r = await fetch(`../texts/${name}.txt`)
  const txt = await r.text()
  build(txt)
  markFar()
  const u = new URL(location.href); u.searchParams.set('text', name); history.replaceState(null, '', u)
  const start = q.get('s')
  focus = start !== null ? Math.max(0, Math.min(S - 1, +start)) : (tables.length ? Math.max(0, tableSent[0] - 1) : 0)
  resid = 0; residV = 0
  dirty = true
  if (q.get('audit')) audit()
}

function audit() {
  document.body.className = 'audit'
  canvas.remove(); document.getElementById('legend').remove()
  const w = doc.words
  const out = [`${textName}  ${N} words  ${tables.length} tables  ${(tables.length / N * 1e4).toFixed(1)} per 10k words\n`]
  tables.forEach((t, k) => {
    out.push(`\n#${k} ${t.level} ${t.kind} “${t.gram}”  s${tableSent[k]}`)
    const pre = t.rows.map(r => w.slice(r.a, r.anchorA).join(' '))
    const anc = t.rows.map(r => w.slice(r.anchorA, r.anchorB).join(' '))
    const mp = Math.max(...pre.map(s => s.length)), ma = Math.max(...anc.map(s => s.length))
    t.rows.forEach((r, i) => out.push('   ' + pre[i].padStart(mp) + ' ' + anc[i].padEnd(ma) + ' ' + w.slice(r.anchorB, r.b).join(' ')))
  })
  const pre = document.createElement('pre')
  pre.textContent = out.join('\n')
  document.body.appendChild(pre)
}

const DEMO = [[700, 'j'], [1400, 'n'], [2500, 't'], [4000, 't'], [5000, 'n'], [6000, 'j'], [6600, 'n'], [7600, 't'], [9000, 't']]
let demoI = 0
function demoTick() {
  while (demoI < DEMO.length && now >= DEMO[demoI][0]) key(DEMO[demoI++][1])
}

resize()
await load(textName)
window.__lab = { key, get state() { return { focus, mix, tables: tables.length, words: N, sents: S, text: textName } }, tableSent: () => Array.from(tableSent) }
if (q.get('vt')) {
  window.__tick = ms => { step(ms); if (q.get('demo')) demoTick(); dirty = true; draw() }
  draw()
} else if (!q.get('audit')) {
  if (q.get('demo')) { const f = () => { demoTick(); requestAnimationFrame(f) }; requestAnimationFrame(f) }
  requestAnimationFrame(loop)
}
