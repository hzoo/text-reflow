const FAMILY = '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif'
const FS = 20, LH = 32, MEASURE = 680, PG = 14, HG = 48, BASE = 23, LANE = 24, RUNG = 26
const TEXTS = ['emerson-essays', 'darwin-origin', 'austen-pride']
const FLOOR = 0.65, MIN_SHARE = 0.15, SHIFT_FRAC = 0.35, NAMED = 5
const SLOTS = [1, -1, 2, -2, 3, -3]
const END = /[.!?][”’"')\]_]*$/
const ABBR = /^[“"‘'(_]*(Mr|Mrs|Messrs|Dr|St|Mme|Esq|Prof|Capt|Col|Rev|Hon|viz|vol|pp?|cf|i\.e|e\.g|[A-Z])\.$/
const STARTCAP = /^[“"‘'(_\[]*[\p{Lu}\p{N}]/u
const VERBS = new Set('said says cried replied returned observed answered added continued asked exclaimed rejoined whispered repeated resumed interrupted began called retorted remarked inquired enquired declared insisted protested muttered thought urged pursued persisted concluded faltered explained reasoned acknowledged demanded admitted owned murmured stammered sighed laughed screamed'.split(' '))
const TITLES = new Map([['mr', 'm'], ['mrs', 'f'], ['miss', 'f'], ['lady', 'f'], ['sir', 'm'], ['colonel', 'm'], ['captain', 'm'], ['dr', 'm'], ['lord', 'm']])
const TITLE_SHOW = { mr: 'Mr.', mrs: 'Mrs.', miss: 'Miss', lady: 'Lady', sir: 'Sir', colonel: 'Colonel', captain: 'Captain', dr: 'Dr.', lord: 'Lord' }
const MALE = new Set(['he', 'him', 'his', 'himself']), FEMALE = new Set(['she', 'her', 'hers', 'herself'])
const PREP = new Set('to near at with on towards toward from of for by upon into'.split(' '))
const STOP = new Set('i god heaven english french london sunday monday tuesday wednesday thursday friday saturday january february march april may june july august september october november december christmas oh yes no ah well madam sir lord'.split(' '))

function stripIllustrations(raw) {
  let src = '', i = 0
  for (;;) {
    const j = raw.indexOf('[Illustration', i)
    if (j < 0) { src += raw.slice(i); break }
    src += raw.slice(i, j)
    let d = 0, k = j
    for (; k < raw.length; k++) {
      const c = raw.charCodeAt(k)
      if (c === 91) d++
      else if (c === 93 && --d === 0) { k++; break }
    }
    const m = /Chapter\s+([IVXLC]+)\.?\s*\]?\s*$/i.exec(raw.slice(j, k))
    if (m) src += '\n\nCHAPTER ' + m[1].toUpperCase() + '.\n\n'
    i = k
  }
  return src
}

const isHead = t => (t.length <= 60 && !/[a-z“”]/.test(t) && /[A-Z]/.test(t)) || /^chapter\s+[ivxlc\d]+\.?$/i.test(t)

export function parse(raw) {
  const blocks = stripIllustrations(raw.replace(/\r/g, '').replace(/\/\*\s*[A-Z]*\s*|\s*\*\//g, '')).split(/\n[ \t]*\n/).map(b => b.replace(/\s+/g, ' ').trim()).filter(t => /[A-Za-z]/.test(t))
  let tot = 0, acc = 0, start = 0
  for (const b of blocks) tot += b.length
  for (let i = 0; i < blocks.length && acc < tot * 0.15; i++) {
    if (isHead(blocks[i]) && /^CHAPTER\s+(I|1)\b/i.test(blocks[i])) start = i
    acc += blocks[i].length
  }
  const vocab = new Map(), vStr = [], wId = [], wSp = [], wQ = [], wPara = [], wSent = []
  const sStart = [], pStart = [], pHead = [], pOpenEnd = [], pBegQ = []
  for (let b = start; b < blocks.length; b++) {
    const t = blocks[b], head = isHead(t) ? 1 : 0
    const p = pStart.length
    pStart.push(wId.length); pHead.push(head); pBegQ.push(t.charCodeAt(0) === 0x201C ? 1 : 0)
    const words = [], spc = []
    for (const tok of t.split(' ')) {
      const parts = tok.split(/(?<=—|--)(?=.)/)
      for (let k = 0; k < parts.length; k++) { words.push(parts[k]); spc.push(k === parts.length - 1 ? 1 : 0) }
    }
    let state = false, open = false
    for (let k = 0; k < words.length; k++) {
      const w = words[k]
      let q = -1
      for (let c = 0; c < w.length; c++) {
        const ch = w.charCodeAt(c)
        if (ch === 0x201C) state = true
        else if (ch === 0x201D) state = false
        else if (q < 0 && /[\p{L}\p{N}]/u.test(w[c])) q = state ? 1 : 0
      }
      if (q < 0) q = state ? 1 : 0
      if (!open) { sStart.push(wId.length); open = true }
      const disp = w.replace(/_/g, '') || w
      let id = vocab.get(disp)
      if (id === undefined) { id = vStr.length; vocab.set(disp, id); vStr.push(disp) }
      wId.push(id); wSp.push(spc[k]); wQ.push(q); wPara.push(p); wSent.push(sStart.length - 1)
      if (k === words.length - 1 || (!head && END.test(w) && !ABBR.test(w) && STARTCAP.test(words[k + 1]))) open = false
    }
    pOpenEnd.push(state ? 1 : 0)
  }
  const P = pStart.length, S = sStart.length
  pStart.push(wId.length); sStart.push(wId.length)
  const pChap = new Int32Array(P)
  let ch = 0
  for (let p = 0; p < P; p++) { if (pHead[p] && (p === 0 || !pHead[p - 1])) ch++; pChap[p] = ch }
  return {
    vStr, NW: wId.length, S, P, nChap: ch,
    wId: Int32Array.from(wId), wSp: Uint8Array.from(wSp), wQ: Uint8Array.from(wQ), wPara: Int32Array.from(wPara), wSent: Int32Array.from(wSent),
    sStart: Int32Array.from(sStart), pStart: Int32Array.from(pStart), pHead: Uint8Array.from(pHead),
    pOpenEnd: Uint8Array.from(pOpenEnd), pBegQ: Uint8Array.from(pBegQ), pChap,
  }
}

export function attribute(D) {
  const { NW, P, wId, wQ, wPara, sStart, pStart, pHead } = D
  const vKey = D.vStr.map(s => s.toLowerCase().replace(/[’']s$|[’']s(?=[^\p{L}]*$)/u, '').replace(/[^\p{L}]/gu, ''))
  const vCap = D.vStr.map(s => /^[^\p{L}]*\p{Lu}[\p{Ll}’']+[^\p{L}]*$/u.test(s))
  const key = i => vKey[wId[i]]
  const init = new Uint8Array(NW)
  for (let s = 0; s < D.S; s++) init[sStart[s]] = 1
  for (let i = 0; i < NW; i++) {
    const v = D.vStr[wId[i]]
    if (/^[“‘(]/.test(v) || (i > 0 && /[“:]$/.test(D.vStr[wId[i - 1]]))) init[i] = 1
  }
  const capNI = new Map(), low = new Map(), titled = new Map()
  const inc = (m, k) => m.set(k, (m.get(k) || 0) + 1)
  for (let i = 0; i < NW; i++) {
    if (pHead[wPara[i]]) continue
    const k = key(i)
    if (!k) continue
    if (TITLES.has(k) && i + 1 < NW && wPara[i + 1] === wPara[i] && vCap[wId[i + 1]]) {
      const x = key(i + 1)
      let t = titled.get(x)
      if (!t) titled.set(x, t = new Map())
      inc(t, k)
      continue
    }
    const v = D.vStr[wId[i]]
    if (vCap[wId[i]]) { if (!init[i] && !TITLES.has(k)) inc(capNI, k) }
    else if (/^[^\p{L}]*\p{Ll}/u.test(v)) inc(low, k)
  }
  const cand = k => (capNI.get(k) || 0) >= 6 && (low.get(k) || 0) < 0.1 * capNI.get(k) && !STOP.has(k) && k.length > 1
  const ents = [], entId = new Map()
  const ent = (name, g) => {
    let e = entId.get(name)
    if (e === undefined) { e = ents.length; entId.set(name, e); ents.push({ name, g, m: 0, f: 0, words: 0, turns: 0 }) }
    return e
  }
  const cap1 = s => s.charAt(0).toUpperCase() + s.slice(1)
  const tsum = t => { let n = 0; for (const v of t.values()) n += v; return n }
  const nameAt = new Int32Array(NW).fill(-1)
  for (let i = 0; i < NW; i++) {
    if (pHead[wPara[i]]) continue
    const k = key(i)
    if (TITLES.has(k) && i + 1 < NW && wPara[i + 1] === wPara[i] && vCap[wId[i + 1]]) {
      const x = key(i + 1), t = titled.get(x)
      const male = (t.get('mr') || 0) + (t.get('mrs') || 0)
      const toBare = (k === 'miss' || k === 'lady' || k === 'sir') && cand(x) && capNI.get(x) > 3 * t.get(k) && male < 2
      const e = toBare ? ent(cap1(x), '') : ent(TITLE_SHOW[k] + ' ' + cap1(x), TITLES.get(k))
      nameAt[i] = nameAt[i + 1] = e
      i++
      continue
    }
    if (!vCap[wId[i]] || !cand(k)) continue
    const t = titled.get(k)
    if (t && tsum(t) >= 3) {
      let bk = '', bn = 0
      for (const [tk, n] of t) if (n > bn) { bn = n; bk = tk }
      const male = (t.get('mr') || 0) + (t.get('mrs') || 0)
      if (bn / tsum(t) >= 0.7 && (bk === 'mr' || bk === 'mrs')) { nameAt[i] = ent(TITLE_SHOW[bk] + ' ' + cap1(k), TITLES.get(bk)); continue }
      if ((t.get('mr') || 0) >= 3 && (t.get('mrs') || 0) < 0.5 * t.get('mr')) { nameAt[i] = ent('Mr. ' + cap1(k), 'm'); continue }
      if (male >= 2) { nameAt[i] = ent(cap1(k), '?'); continue }
    }
    nameAt[i] = ent(cap1(k), '')
  }
  for (let i = 0; i < NW; i++) {
    const e = nameAt[i]
    if (e < 0 || wQ[i] || (i + 1 < NW && nameAt[i + 1] === e)) continue
    for (let j = i + 1; j < Math.min(NW, i + 13) && wPara[j] === wPara[i] && !wQ[j]; j++) {
      const k = key(j)
      if (nameAt[j] >= 0) break
      if (MALE.has(k)) { ents[e].m++; break }
      if (FEMALE.has(k)) { ents[e].f++; break }
    }
  }
  const gOf = e => e.m >= 4 && e.m > 2.5 * e.f ? 'm' : e.f >= 4 && e.f > 2.5 * e.m ? 'f' : '?'
  for (const e of ents) if (!e.g) e.g = gOf(e)
  const remap = ents.map((_, i) => i)
  for (let i = 0; i < ents.length; i++) {
    const e = ents[i]
    if (e.g !== '?') continue
    const g = gOf(e), t = titled.get(e.name.toLowerCase())
    if (g === '?' || !t) continue
    const fit = [...t].filter(([tk, n]) => n >= 3 && TITLES.get(tk) === g)
    if (fit.length === 1) { remap[i] = ent(TITLE_SHOW[fit[0][0]] + ' ' + e.name, g); e.g = g }
  }
  for (let i = 0; i < NW; i++) if (nameAt[i] >= 0) nameAt[i] = remap[nameAt[i]]

  const pW = new Int32Array(P), pQW = new Int32Array(P)
  for (let i = 0; i < NW; i++) { const p = wPara[i]; if (pHead[p]) continue; pW[p]++; if (wQ[i]) pQW[p]++ }
  const tagE = new Int32Array(P).fill(-1), tagK = new Uint8Array(P), voc = new Int32Array(P).fill(-1), lead = new Int32Array(P).fill(-1)
  const isAdv = j => /ly$/.test(key(j))
  const tail = j => D.vStr[wId[j]].replace(/[”’"_]+$/, '')
  for (let p = 0; p < P; p++) {
    if (pHead[p]) continue
    const a = pStart[p], b = pStart[p + 1]
    let lastQ = b - 1
    while (lastQ >= a && !wQ[lastQ]) lastQ--
    if (b - 1 > lastQ && /(:|--|—)$/.test(tail(b - 1)) && p + 1 < P) {
      const j0 = Math.max(lastQ + 1, sStart[D.wSent[b - 1]])
      for (let j = j0; j < b && lead[p + 1] < 0; j++) {
        if (!VERBS.has(key(j)) && key(j) !== 'began' && key(j) !== 'accosted') continue
        for (let k = j - 1; k >= j0; k--) {
          if (nameAt[k] < 0) continue
          let s0 = k
          while (s0 > j0 && nameAt[s0 - 1] === nameAt[k]) s0--
          if (!PREP.has(key(s0 - 1))) { lead[p + 1] = nameAt[k]; break }
          k = s0
        }
        if (lead[p + 1] < 0 && j + 1 < b && nameAt[j + 1] >= 0) lead[p + 1] = nameAt[j + 1]
      }
    }
    if (!pQW[p]) continue
    for (let j = a; j < b; j++) {
      if (!wQ[j] || nameAt[j] < 0 || (j > a && nameAt[j - 1] === nameAt[j])) continue
      let e2 = j
      while (e2 + 1 < b && nameAt[e2 + 1] === nameAt[j]) e2++
      const pv = j > a ? D.vStr[wId[j - 1]] : ''
      const pk = j > a ? key(j - 1) : ''
      if ((/[,“]$/.test(pv) || pk === 'dear' || pk === 'my' || pk === 'oh' || /^“/.test(D.vStr[wId[j]])) && /[,!?.;]$/.test(tail(e2))) { voc[p] = nameAt[j]; break }
    }
    const nearQ = j => { for (let d = 1; d <= 7; d++) { if ((j - d >= a && wQ[j - d]) || (j + d < b && wQ[j + d])) return true } return false }
    const look = j => {
      if (j < a || j >= b || wQ[j]) return 0
      if (nameAt[j] >= 0) { tagE[p] = nameAt[j]; tagK[p] = 1; return 1 }
      const k = key(j)
      if (k === 'he') { tagK[p] = 2; return 1 }
      if (k === 'she') { tagK[p] = 3; return 1 }
      return 0
    }
    for (let j = a; j < b && !tagK[p]; j++) {
      if (wQ[j] || !VERBS.has(key(j)) || !nearQ(j)) continue
      const stop = /[.!?;:]$/.test(tail(j))
      if (!stop && look(j + 1)) break
      if (look(j - 1) || ((j - 1 >= a && isAdv(j - 1) || /,$/.test(D.vStr[wId[j - 1]])) && look(j - 2)) || (j - 2 >= a && isAdv(j - 2) && look(j - 3))) break
      if (!stop && j + 1 < b && isAdv(j + 1) && !/[.!?;:]$/.test(tail(j + 1)) && look(j + 2)) break
    }
    if (!tagK[p]) {
      for (let j = a; j < b && !wQ[j]; j++) {
        if (nameAt[j] >= 0 && (init[j] || j === a)) { tagE[p] = nameAt[j]; tagK[p] = 4; break }
      }
    }
  }
  const mentions = (p, e) => { for (let j = pStart[p]; j < pStart[p + 1]; j++) if (wQ[j] && nameAt[j] === e) return true; return false }
  const tagged = new Int32Array(ents.length)
  for (let p = 0; p < P; p++) if (tagK[p] === 1) tagged[tagE[p]]++
  const speaks = e => e >= 0 && tagged[e] >= 3

  const spk = new Int32Array(P).fill(-1), conf = new Float32Array(P), guess = new Int32Array(P).fill(-1), how = new Uint8Array(P)
  const lastTurn = new Int32Array(ents.length).fill(-99)
  let last = -1, prev2 = -1, lastM = -1, lastF = -1, altRun = 0
  const noteNames = (a, b) => {
    for (let j = a; j < b; j++) if (nameAt[j] >= 0 && !wQ[j] && nameAt[j + 1] !== nameAt[j] && !/[’']s\W*$/.test(D.vStr[wId[j]]) && !PREP.has(key(nameAt[j - 1] === nameAt[j] ? j - 2 : j - 1))) { const e = nameAt[j]; if (ents[e].g === 'm') lastM = e; else if (ents[e].g === 'f') lastF = e }
  }
  for (let p = 0; p < P; p++) {
    const a = pStart[p], b = pStart[p + 1]
    if (pHead[p]) { last = prev2 = -1 }
    if (!pQW[p] || pHead[p]) { noteNames(a, b); altRun = 0; continue }
    let firstQ = a
    while (firstQ < b && !wQ[firstQ]) firstQ++
    noteNames(a, firstQ)
    let e = -1, c = 0, h = 0
    const prevDial = p > 0 && pQW[p - 1] > 0 && !pHead[p - 1]
    const addr = prevDial && speaks(voc[p - 1]) && voc[p - 1] !== spk[p - 1] && voc[p - 1] !== voc[p] ? voc[p - 1] : -1
    if (p > 0 && D.pOpenEnd[p - 1] && D.pBegQ[p] && guess[p - 1] >= 0) { e = guess[p - 1]; c = conf[p - 1]; h = 5 }
    else if (tagK[p] === 1) { e = tagE[p]; c = 0.95; h = 1 }
    else if (tagK[p] === 2 || tagK[p] === 3) {
      const g = tagK[p] === 2 ? 'm' : 'f'
      const gl = last >= 0 && ents[last].g === g, gp = prev2 >= 0 && ents[prev2].g === g
      if (addr >= 0 && ents[addr].g === g) { e = addr; c = 0.88 }
      else if (speaks(lead[p]) && ents[lead[p]].g === g) { e = lead[p]; c = 0.88 }
      else if (!prevDial && (g === 'm' ? lastM : lastF) >= 0) { e = g === 'm' ? lastM : lastF; c = 0.75 }
      else if (gl && gp) { e = prevDial && spk[p - 1] === last ? prev2 : last; c = 0.72 }
      else if (gl) { e = last; c = 0.85 }
      else if (gp) { e = prev2; c = 0.85 }
      else { e = g === 'm' ? lastM : lastF; c = 0.72 }
      h = 2
    } else if (speaks(lead[p])) { e = lead[p]; c = 0.85; h = 7 }
    else if (addr >= 0 && !mentions(p, addr)) { e = addr; c = 0.8; h = 6 }
    else if (tagK[p] === 4) { e = tagE[p]; c = 0.7; h = 4 }
    else if (prevDial && last >= 0 && prev2 >= 0 && spk[p - 1] === last && p - lastTurn[prev2] <= 6 && !mentions(p, prev2) && !/:(--|—)?$/.test(tail(a - 1))) { e = prev2; c = 0.82 - 0.03 * altRun; h = 3 }
    if (h === 3 || h === 6) altRun++; else altRun = 0
    if (e < 0) c = 0
    guess[p] = e; how[p] = h
    if (c >= FLOOR) {
      spk[p] = e; conf[p] = c; lastTurn[e] = p
      if (e !== last) { prev2 = last; last = e }
      if (ents[e].g === 'm') lastM = e; else if (ents[e].g === 'f') lastF = e
    } else conf[p] = c
    noteNames(firstQ, b)
  }

  let qTot = 0, wTot = 0, seated = 0
  for (let p = 0; p < P; p++) {
    wTot += pW[p]; qTot += pQW[p]
    if (spk[p] >= 0) { ents[spk[p]].words += pQW[p]; ents[spk[p]].turns++; seated += pQW[p] }
  }
  const order = ents.map((_, i) => i).filter(i => ents[i].words > 0).sort((x, y) => ents[y].words - ents[x].words)
  const named = order.filter((e, r) => r < NAMED && ents[e].words >= 0.03 * seated)
  const slotOf = new Int8Array(ents.length).fill(SLOTS[named.length])
  named.forEach((e, r) => { slotOf[e] = SLOTS[r] })
  const pSlot = new Int8Array(P), pVoice = new Int8Array(P)
  for (let p = 0; p < P; p++) {
    if (spk[p] < 0) continue
    pVoice[p] = slotOf[spk[p]]
    if (pQW[p] >= SHIFT_FRAC * pW[p]) pSlot[p] = pVoice[p]
  }
  const laneName = new Map([[0, '']])
  named.forEach(e => laneName.set(slotOf[e], ents[e].name))
  laneName.set(SLOTS[named.length], 'others')
  return { ents, order, named, spk, conf, guess, how, tagK, pW, pQW, pSlot, pVoice, slotOf, laneName, share: wTot ? qTot / wTot : 0, coverage: qTot ? seated / qTot : 0, othersSlot: SLOTS[named.length] }
}

function layout(D, ctx) {
  ctx.font = `${FS}px ${FAMILY}`
  const vw = new Float32Array(D.vStr.length)
  for (let v = 0; v < vw.length; v++) vw[v] = ctx.measureText(D.vStr[v]).width
  const space = ctx.measureText(' ').width
  const wX = new Float32Array(D.NW), wLine = new Int32Array(D.NW)
  const lStart = [], lPara = [], lW = []
  for (let p = 0; p < D.P; p++) {
    const w0 = D.pStart[p], w1 = D.pStart[p + 1], head = D.pHead[p], first = lStart.length
    lStart.push(w0); lPara.push(p)
    let x = 0
    for (let i = w0; i < w1; i++) {
      const wd = vw[D.wId[i]]
      if (x > 0 && x + wd > MEASURE) { lW.push(x - space); lStart.push(i); lPara.push(p); x = 0 }
      wX[i] = x; wLine[i] = lStart.length - 1; x += wd + (D.wSp[i] ? space : 0)
    }
    lW.push(x - space)
    if (head) for (let l = first; l < lStart.length; l++) {
      const sh = (MEASURE - lW[l]) / 2
      for (let i = lStart[l], e = l + 1 < lStart.length ? lStart[l + 1] : w1; i < e; i++) wX[i] += sh
    }
  }
  const L = lStart.length
  lStart.push(D.NW)
  Object.assign(D, { wX, wLine, L, lStart: Int32Array.from(lStart), lPara: Int32Array.from(lPara), lW: Float32Array.from(lW) })
}

function upper(a, n, x) {
  let lo = 0, hi = n
  while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] <= x) lo = m + 1; else hi = m }
  return lo
}

const ease = t => t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t)

if (typeof document !== 'undefined') boot()

function boot() {
  const qs = new URLSearchParams(location.search)
  const cv = document.querySelector('canvas'), ctx = cv.getContext('2d', { alpha: false })
  const demo = qs.has('demo'), manual = qs.has('frame') || qs.has('manual'), force = qs.has('force')
  const mq = matchMedia('(prefers-color-scheme: dark)')
  const cache = new Map()
  const ft = new Float32Array(4096)
  let ftN = 0
  let W = 0, H = 0, dpr = 1, colX = 0
  let D = null, A = null, textIdx = 2
  let focus = 0, off = 0, nudge = 0, clock = 0, wheelAt = -1, wheeling = false
  let on = 0, onT = 0, zm = 0, zmT = 0
  let gw = null, gwT = null, gather = 0, foldDirty = true, dirty = true
  let lineY = null, lineH = null, rung = null, turnStart = null
  let mapCX = null, mapY = null, mapU = null, mapPx = 1, mapTop = 64, colW = 90, laneW = 12, nCol = 1, colUnits = 1, mapX0 = 40
  let laneLists = null, slotLines = null
  let hoverSlot = 99, refuseAt = -9, C = null
  let demoT = 0, demoI = 0

  function theme() {
    const dark = mq.matches
    C = dark
      ? { bg: '#14130f', ink: '#e7e2d6', lane: { 1: '#e3895f', '-1': '#79a8e0', 2: '#86bf7c', '-2': '#c493e0', 3: '#d9b45a', '-3': '#a9a39a' } }
      : { bg: '#f7f4ed', ink: '#1c1a16', lane: { 1: '#b8512a', '-1': '#2f62a8', 2: '#3d7d39', '-2': '#7d45a0', 3: '#9a7414', '-3': '#77716a' } }
    dirty = true
  }

  function resize() {
    dpr = Math.min(2, devicePixelRatio || 1)
    W = innerWidth; H = innerHeight
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr)
    cv.style.width = W + 'px'; cv.style.height = H + 'px'
    colX = Math.round((W - MEASURE) / 2)
    if (D) mapLayout()
    dirty = true
  }

  function mapLayout() {
    const L = D.L
    mapU = new Float64Array(L + 1)
    let u = 0
    for (let l = 0; l < L; l++) {
      const p = D.lPara[l]
      if (D.lStart[l] === D.pStart[p]) u += D.pHead[p] ? 3 : 0.5
      mapU[l] = u
      u += D.pHead[p] ? 0 : 1
    }
    mapU[L] = u
    mapTop = 64
    const colH = H - mapTop - 60
    mapX0 = 40
    nCol = Math.max(4, Math.floor((W - 80) / 96))
    mapPx = colH * nCol / u
    if (mapPx > 2) { mapPx = 2; nCol = Math.ceil(u * mapPx / colH) }
    colUnits = colH / mapPx
    colW = (W - 80) / nCol
    laneW = (colW - 16) / 7
    mapCX = new Float32Array(L); mapY = new Float32Array(L)
    for (let l = 0; l < L; l++) {
      const c = Math.min(nCol - 1, Math.floor(mapU[l] / colUnits))
      mapCX[l] = mapX0 + c * colW
      mapY[l] = mapTop + (mapU[l] - c * colUnits) * mapPx
    }
  }

  function buildLanes() {
    const L = D.L
    slotLines = {}
    for (const s of [0, 1, -1, 2, -2, 3, -3]) slotLines[s] = []
    for (let l = 0; l < L; l++) { const p = D.lPara[l]; if (!D.pHead[p]) slotLines[A.pSlot[p]].push(l) }
    laneLists = []
    for (const s of [0, 1, -1, 2, -2, 3, -3]) if (slotLines[s].length) laneLists.push([s, Int32Array.from(slotLines[s])])
    turnStart = new Uint8Array(D.P)
    let prev = -2
    for (let p = 0; p < D.P; p++) {
      if (D.pHead[p]) { prev = -2; continue }
      if (!A.pSlot[p]) { if (!A.pQW[p]) prev = -2; continue }
      const s = A.spk[p]
      if (s !== prev) turnStart[p] = 1
      prev = s
    }
  }

  function computeY() {
    const L = D.L, P = D.P
    let y = 0, run = 1
    for (let l = 0; l < L; l++) {
      const p = D.lPara[l], g = gw[p]
      rung[l] = 0
      if (D.lStart[l] === D.pStart[p]) {
        y += (D.pHead[p] ? HG : PG) * g
        if (g >= 0.999 && run < 0.999) { y += RUNG * (1 - run); rung[l] = 1 - run }
        if (g < run) run = g
        if (g >= 0.999) run = 1
      }
      lineY[l] = y; lineH[l] = LH * g; y += LH * g
    }
    lineY[L] = y
  }

  function fcY(s) {
    const a = D.wLine[D.sStart[s]], b = D.wLine[D.sStart[s + 1] - 1]
    return (lineY[a] + lineY[b] + lineH[b]) / 2
  }
  const slotX = p => A.pSlot[p] * LANE
  const camX = () => slotX(D.wPara[D.sStart[focus]]) * ease(on) + nudge

  function setFocus(s) {
    if (s === focus || s < 0 || s >= D.S) return
    const oy = fcY(focus), ox = camX()
    focus = s
    off += fcY(s) - oy
    nudge += ox - camX()
    dirty = true
  }
  const kept = s => gw[D.wPara[D.sStart[s]]] >= 0.999 && !D.pHead[D.wPara[D.sStart[s]]]
  function step(dir) {
    let s = focus + dir
    while (s >= 0 && s < D.S && !kept(s)) s += dir
    if (s >= 0 && s < D.S) setFocus(s)
  }
  function settle() {
    const yc = fcY(focus) - off
    let l = Math.max(0, upper(lineY, D.L, yc) - 1), best = focus, bd = Infinity
    for (let d = 0; d < 400 && best === focus; d++) for (const ll of [l - d, l + d]) {
      if (ll < 0 || ll >= D.L || lineH[ll] < LH * 0.999) continue
      for (let i = D.lStart[ll]; i < D.lStart[ll + 1]; i++) {
        const s = D.wSent[i]
        if (!kept(s)) continue
        const dd = Math.abs(fcY(s) - yc)
        if (dd < bd) { bd = dd; best = s }
      }
    }
    setFocus(best)
  }

  function setGather(slot, instant) {
    gather = slot
    for (let p = 0; p < D.P; p++) gwT[p] = slot === 0 ? 1 : (A.pSlot[p] === slot || A.pVoice[p] === slot && A.pQW[p] > 0) ? 1 : 0
    if (instant) { gw.set(gwT); computeY() }
    foldDirty = true
  }

  function toggleVoices() {
    if (A.share < MIN_SHARE && !force) { refuseAt = clock; dirty = true; return }
    onT = onT ? 0 : 1
    if (!onT && gather) setGather(0, false)
  }

  async function loadText(i, at) {
    textIdx = i
    let E = cache.get(i)
    if (!E) {
      const raw = await (await fetch(`../texts/${TEXTS[i]}.txt`)).text()
      const t0 = performance.now()
      const d = parse(raw), a = attribute(d)
      layout(d, ctx)
      E = { d, a, ms: performance.now() - t0 }
      cache.set(i, E)
    }
    D = E.d; A = E.a
    gw = new Float32Array(D.P).fill(1); gwT = new Float32Array(D.P).fill(1); gather = 0
    lineY = new Float64Array(D.L + 1); lineH = new Float32Array(D.L); rung = new Float32Array(D.L)
    buildLanes(); computeY(); mapLayout()
    let s = Math.min(D.S - 1, Math.floor(D.S * at))
    while (s < D.S - 1 && !(A.pSlot[D.wPara[D.sStart[s]]] && A.pSlot[D.wPara[D.sStart[s]]] !== A.othersSlot)) s++
    if (s >= D.S - 1) s = Math.floor(D.S * at)
    focus = s; off = 0; nudge = 0
    onT = on = (qs.has('on') && (A.share >= MIN_SHARE || force)) ? 1 : 0
    zm = zmT = qs.has('map') ? 1 : 0
    hoverSlot = 99
    dirty = true
  }

  function laneSlotAt(mx, my) {
    if (zm < 0.98 || my < mapTop - 6 || my > H - 56) return 99
    const c = Math.floor((mx - mapX0) / colW)
    if (c < 0 || c >= nCol) return 99
    const ox = mx - mapX0 - c * colW
    const k = Math.floor(ox / laneW)
    if (k < 0 || k > 6) return 99
    const s = k - 3
    return s === 0 || !A.laneName.has(s) || !on ? 99 : s
  }
  function lineAtMap(mx, my) {
    const c = Math.max(0, Math.min(nCol - 1, Math.floor((mx - mapX0) / colW)))
    const u = c * colUnits + (my - mapTop) / mapPx
    return Math.max(0, Math.min(D.L - 1, upper(mapU, D.L, u) - 1))
  }
  function clickMap(mx, my) {
    const s = laneSlotAt(mx, my)
    if (s === 99) { zmT = 0; return }
    const p0 = D.lPara[lineAtMap(mx, my)]
    let best = -1
    for (let d = 0; d < D.P && best < 0; d++) {
      if (p0 + d < D.P && A.pSlot[p0 + d] === s) best = p0 + d
      else if (p0 - d >= 0 && A.pSlot[p0 - d] === s) best = p0 - d
    }
    if (best < 0) return
    setGather(s, true)
    focus = D.wSent[D.pStart[best]]; off = 0; nudge = 0
    zmT = 0; hoverSlot = 99
  }

  const DEMO = [
    [0.6, () => toggleVoices()],
    [1.9, () => step(1)], [2.5, () => step(1)], [3.1, () => step(1)], [3.7, () => step(1)],
    [4.4, () => { zmT = 1 }],
    [5.6, () => { hoverSlot = demoSlot() }],
    [6.6, () => { const s = demoSlot(); for (let l = Math.floor(D.L * 0.5); l < D.L; l++) if (A.pSlot[D.lPara[l]] === s) { clickMap(mapCX[l] + (s + 3.5) * laneW, mapY[l] + 1); break } }],
    [7.8, () => step(1)], [8.4, () => step(1)],
    [9.1, () => setGather(0, false)],
  ]
  function demoSlot() { for (const [s, n] of A.laneName) if (n === (qs.get('voice') || 'Mr. Collins')) return s; return -2 }
  function demoStep(dt) {
    demoT += dt
    while (demoI < DEMO.length && DEMO[demoI][0] <= demoT) { DEMO[demoI++][1](); dirty = true }
  }

  function update(dt) {
    clock += dt
    if (demo) demoStep(dt)
    if (on !== onT) { on += Math.sign(onT - on) * dt / 0.45; if (Math.abs(on - onT) < dt / 0.45) on = onT; dirty = true }
    if (zm !== zmT) { zm += Math.sign(zmT - zm) * dt / 0.7; if (Math.abs(zm - zmT) < dt / 0.7) zm = zmT; dirty = true }
    if (foldDirty) {
      let moving = false
      const k = dt / 0.4
      for (let p = 0; p < D.P; p++) {
        const d = gwT[p] - gw[p]
        if (d !== 0) { moving = true; gw[p] = Math.abs(d) <= k ? gwT[p] : gw[p] + Math.sign(d) * k }
      }
      computeY(); dirty = true
      if (!moving) foldDirty = false
    }
    if (wheeling && clock - wheelAt > 0.16) { wheeling = false; settle() }
    if (off !== 0 && !wheeling) { off *= Math.exp(-dt / 0.1); if (Math.abs(off) < 0.25) off = 0; dirty = true }
    if (nudge !== 0) { nudge *= Math.exp(-dt / 0.12); if (Math.abs(nudge) < 0.2) nudge = 0; dirty = true }
    if (clock - refuseAt < 2.6) dirty = true
  }

  function renderText(shift, cx, fade) {
    const k = dpr, eo = ease(on)
    const L = D.L, wX = D.wX, wId = D.wId, wSent = D.wSent, vStr = D.vStr, lStart = D.lStart, lPara = D.lPara
    let l = Math.max(0, upper(lineY, L, -shift - LH) - 1)
    ctx.font = `${FS}px ${FAMILY}`
    ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left'
    let alpha = -1
    ctx.fillStyle = C.ink
    for (; l < L && lineY[l] + shift < H + LH; l++) {
      const h = lineH[l]
      if (h < 0.5) continue
      const g = h / LH, p = lPara[l], x0 = colX + slotX(p) * eo - cx, sy = lineY[l] + shift
      ctx.setTransform(k, 0, 0, k * g, x0 * k, sy * k)
      for (let i = lStart[l], e = lStart[l + 1]; i < e; i++) {
        const a = (wSent[i] === focus ? 1 : 0.62) * g * fade
        if (a !== alpha) { ctx.globalAlpha = alpha = a }
        ctx.fillText(vStr[wId[i]], wX[i], BASE)
      }
    }
    if (eo < 0.01) return
    ctx.setTransform(k, 0, 0, k, 0, 0)
    ctx.font = `italic 13px ${FAMILY}`; ctx.textAlign = 'right'
    l = Math.max(0, upper(lineY, L, -shift - LH) - 1)
    for (; l < L && lineY[l] + shift < H + LH; l++) {
      const p = lPara[l], s = A.pSlot[p]
      if (!s || lineH[l] < 0.5) continue
      const g = lineH[l] / LH, x0 = colX + s * LANE * eo - cx, sy = lineY[l] + shift
      ctx.fillStyle = C.lane[s]
      ctx.globalAlpha = 0.75 * eo * g * fade
      ctx.fillRect(x0 - 14, sy + 6 * g, 2, lineH[l] - (l + 1 < L && lPara[l + 1] === p ? 0 : 10 * g))
      if (turnStart[p] && lStart[l] === D.pStart[p]) {
        ctx.globalAlpha = 0.8 * eo * g * fade * Math.max(0, Math.min(1, (H - 56 - sy) / 30))
        ctx.fillText(A.ents[A.spk[p]].name, x0 - 24, sy + BASE * g)
      }
    }
    ctx.textAlign = 'left'
  }

  function render() {
    const k = dpr
    ctx.setTransform(k, 0, 0, k, 0, 0)
    ctx.globalAlpha = 1
    ctx.fillStyle = C.bg; ctx.fillRect(0, 0, W, H)
    const shift = H / 2 - fcY(focus) + off, cx = camX(), e = ease(zm), eo = ease(on)
    if (zm < 1) {
      const fade = 1 - Math.min(1, e / 0.35)
      if (fade > 0) renderText(shift, cx, fade)
      if (gather && zm === 0) {
        ctx.setTransform(k, 0, 0, k, 0, 0); ctx.fillStyle = C.ink
        let l = Math.max(0, upper(lineY, D.L, -shift - LH) - 1)
        for (; l < D.L && lineY[l] + shift < H + LH; l++) if (rung[l] > 0.01) {
          ctx.globalAlpha = 0.3 * rung[l]
          ctx.fillRect(colX + MEASURE / 2 - 40, Math.round(lineY[l] - PG - RUNG * rung[l] / 2 + shift), 80, 1)
        }
      }
    }
    if (zm > 0) renderBars(shift, cx, e, eo)
    ctx.setTransform(k, 0, 0, k, 0, 0)
    if (zm > 0) renderKey(e, eo)
    const r = clock - refuseAt
    if (r < 2.6) {
      ctx.globalAlpha = 0.55 * Math.min(1, (2.6 - r) / 0.5)
      ctx.fillStyle = C.ink; ctx.font = '12px system-ui, sans-serif'; ctx.textAlign = 'left'
      ctx.fillText(`dialogue is ${(A.share * 100).toFixed(1)}% of this text · voices need 15%`, 14, H - 50)
    }
    ctx.globalAlpha = 1
  }

  function renderBars(shift, cx, e, eo) {
    const k = dpr, L = D.L, lPara = D.lPara, lW = D.lW
    ctx.setTransform(k, 0, 0, k, 0, 0)
    const mh = Math.max(0.7, mapPx * 0.8), inner = colW - 16
    const fl = D.wLine[D.sStart[focus]]
    let v0 = L, v1 = -1
    if (e < 1) { v0 = Math.max(0, upper(lineY, L, -shift - LH) - 1); v1 = Math.min(L - 1, upper(lineY, L, H - shift)) }
    const fadeIn = e * e
    for (const [s, list] of laneLists) {
      ctx.fillStyle = s === 0 ? C.ink : C.lane[s]
      const hov = hoverSlot === 99 ? 1 : hoverSlot === s ? 1 : 0.25
      ctx.globalAlpha = (s === 0 ? 0.16 + 0.1 * (1 - eo) : 0.25 + 0.65 * eo) * fadeIn * (s === 0 ? 1 : hov)
      ctx.beginPath()
      for (let n = 0; n < list.length; n++) {
        const l = list[n]
        if (l >= v0 && l <= v1) continue
        ctx.rect(mapCX[l] + (3 + s) * laneW * eo, mapY[l], lW[l] / MEASURE * inner * (1 - eo) + (laneW - 1.5) * eo, mh)
      }
      ctx.fill()
    }
    for (let l = v0; l <= v1; l++) {
      const p = lPara[l]
      if (D.pHead[p] || lineH[l] < 0.5) continue
      const s = A.pSlot[p]
      const xm = mapCX[l] + (3 + s) * laneW * eo, wm = lW[l] / MEASURE * inner * (1 - eo) + (laneW - 1.5) * eo
      const yr = lineY[l] + shift + LH * 0.3, xr = colX + s * LANE * eo - cx, hr = lineH[l] * 0.45
      ctx.fillStyle = s === 0 ? C.ink : C.lane[s]
      ctx.globalAlpha = Math.min(1, e / 0.25) * (s === 0 ? 0.26 - 0.1 * e * eo : 0.25 + 0.65 * eo)
      ctx.fillRect(xr + (xm - xr) * e, yr + (mapY[l] - yr) * e, lW[l] + (wm - lW[l]) * e, hr + (mh - hr) * e)
    }
    if (e < 0.3) return
    const a = Math.min(1, (e - 0.3) / 0.4)
    ctx.fillStyle = C.ink
    for (let l = 0; l < L; l++) {
      const p = lPara[l]
      if (!D.pHead[p] || D.lStart[l] !== D.pStart[p] || (p > 0 && D.pHead[p - 1])) continue
      ctx.globalAlpha = 0.55 * a
      ctx.fillRect(mapCX[l] - 2, Math.round(mapY[l] - 1.5 * mapPx), inner + 4, 1)
    }
    ctx.globalAlpha = a * 0.9
    ctx.fillRect(mapCX[fl] - 8, Math.round(mapY[fl]) - 1, 5, 2)
    if (eo > 0.01) {
      ctx.globalAlpha = 0.07 * eo * a
      for (let c = 0; c < nCol; c++) ctx.fillRect(mapX0 + c * colW + 3 * laneW, mapTop - 4, laneW - 1.5, H - mapTop - 56)
    }
  }

  function renderKey(e, eo) {
    const a = Math.min(1, Math.max(0, (e - 0.5) / 0.4)) * eo
    if (a <= 0) return
    ctx.font = `italic 14px ${FAMILY}`; ctx.textBaseline = 'alphabetic'
    const order = [-3, -2, -1, 0, 1, 2, 3].filter(s => A.laneName.has(s))
    const gap = 26
    let tw = 0
    const ws = order.map(s => { const w = s === 0 ? 14 : ctx.measureText(A.laneName.get(s)).width; tw += w + gap; return w })
    let x = (W - tw + gap) / 2
    order.forEach((s, i) => {
      if (s === 0) {
        ctx.globalAlpha = 0.35 * a; ctx.fillStyle = C.ink; ctx.fillRect(x + 6, 22, 2, 16)
      } else {
        ctx.globalAlpha = a * (hoverSlot === 99 || hoverSlot === s ? 0.95 : 0.3); ctx.fillStyle = C.lane[s]
        ctx.fillText(A.laneName.get(s), x, 36)
      }
      x += ws[i] + gap
    })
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

  addEventListener('mousemove', e => {
    if (!D) return
    const s = laneSlotAt(e.clientX, e.clientY)
    cv.style.cursor = s !== 99 ? 'pointer' : ''
    if (s !== hoverSlot) { hoverSlot = s; dirty = true }
  })
  cv.addEventListener('click', e => {
    if (!D) return
    if (zm > 0.98) clickMap(e.clientX, e.clientY)
  })
  addEventListener('wheel', e => {
    if (!D || zm > 0) return
    e.preventDefault()
    const dy = e.deltaMode === 1 ? e.deltaY * LH : e.deltaMode === 2 ? e.deltaY * H : e.deltaY
    const fc = fcY(focus)
    off = Math.max(fc - lineY[D.L], Math.min(fc, off - dy))
    wheeling = true; wheelAt = clock; dirty = true
  }, { passive: false })
  addEventListener('keydown', e => {
    if (!D || e.metaKey || e.ctrlKey || e.altKey) return
    const k = e.key
    if (k === 'j' || k === 'ArrowDown') step(1)
    else if (k === 'k' || k === 'ArrowUp') step(-1)
    else if (k === 'v') toggleVoices()
    else if (k === 'm' || k === '-' || k === '=') zmT = k === '-' ? 1 : k === '=' ? 0 : 1 - zmT
    else if (k === 'Escape') { if (zmT) zmT = 0; else if (gather) setGather(0, false) }
    else if (k === '1' || k === '2' || k === '3') loadText(+k - 1, 0.3)
    else return
    dirty = true
  })

  mq.addEventListener('change', theme)
  addEventListener('resize', resize)
  theme(); resize()

  const ti = TEXTS.indexOf(qs.get('text'))
  loadText(ti < 0 ? 2 : ti, qs.has('at') ? +qs.get('at') : 0.06).then(() => {
    if (qs.has('step')) for (let i = 0; i < +qs.get('step'); i++) step(1)
    if (qs.has('gather')) setGather(+qs.get('gather'), true)
    off = 0; nudge = 0
    window.__ft = () => Array.from(ft.subarray(0, Math.min(ftN, 4096)))
    window.__ftReset = () => { ftN = 0 }
    window.__advance = n => { for (let i = 0; i < n; i++) frame(performance.now()); if (dirty) render() }
    window.__key = k => dispatchEvent(new KeyboardEvent('keydown', { key: k }))
    window.__hoverSlot = s => { hoverSlot = s; dirty = true }
    window.__clickLane = (name, frac) => { const s = [...A.laneName].find(x => x[1] === name)?.[0]; for (let l = Math.floor(D.L * frac); l < D.L; l++) if (A.pSlot[D.lPara[l]] === s) return clickMap(mapCX[l] + (s + 3.5) * laneW, mapY[l] + 1) }
    window.__state = () => ({ focus, S: D.S, L: D.L, NW: D.NW, P: D.P, share: A.share, coverage: A.coverage, ms: cache.get(textIdx).ms, lanes: [...A.laneName], top: A.order.slice(0, 12).map(e => [A.ents[e].name, A.ents[e].words, A.ents[e].g]), on, zm, gather })
    if (manual) window.__advance(+(qs.get('frame') || 0))
    else requestAnimationFrame(frame)
  })
}
