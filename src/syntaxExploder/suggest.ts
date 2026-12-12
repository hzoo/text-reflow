import type { DocumentModel } from './document/types'

const STOP = new Set((
  'a about above after again against all almost alone along already also although always am among an and another any anyone anything are around as at away back be became because become been before began behind being below beside besides best better between beyond both but by came can cannot could did do does doing done down during each either else enough even ever every far few first for found from further get gets give given go goes going gone got great had has have having he her here hers herself him himself his how however i if in indeed into is it its itself just keep kept know known last least less let like little long made make many may me might mine more most much must my myself near nearly neither never new next no none nor not nothing now of off often oh old on once one only or other others otherwise ought our ours ourselves out over own perhaps put quite rather really right said same saw say says see seem seemed seems seen several shall she should show since so some something sometimes still such take taken than that the their theirs them themselves then there therefore these they thing things think this those though thought three through thus till to together too took toward towards two under unless until up upon us very was way we well went were what whatever when whence where whereas wherever whether which while who whoever whole whom whose why will with within without would yes yet you your yours yourself yourselves ' +
  'thee thou thy thine ye hath doth art shalt wilt hast dost unto shew saith thereof wherefore hither thither yea nay ' +
  'january february march april june july august september october november december monday tuesday wednesday thursday friday saturday sunday ' +
  'time good mean case come round professor ' +
  'mr mrs miss sir chapter book part section volume contents preface page pages vol ch etc vii viii xii'
).split(' '))

export type Suggestions = { names: string[]; distinctive: string[]; common: string[] }

export const DISTINCTIVE_MIN_WORDS = 5000
export const SLICES = 12
export const EDGE = 0.05
const MATTER_RUN = 3
const MATTER_MAX_WORDS = 40

const OPEN = 1, CLOSE = 2, BRA = 4, KET = 8, ENDS = 16
const CAP = 1, ALLCAPS = 2
const CORE = /^[^\p{L}]*(\p{L}+)(?:['’]s)?[^\p{L}]*$/u
const PLAIN = /^[a-z]{3,}$/
const LOWER_END = /^[^\p{L}]*\p{Ll}.*[.!?][”’"')\]]*$/u
const OPENERS = `"“‘'([`
const CLOSERS = `.!?:;"“”'‘’—)]`
const TITLES = /^(?:mr|mrs|ms|dr|st|messrs|rev|capt|col|gen|lt|mt)\.$/i
const DASHES = /[—–]|--/

const CHUNK = 8191

export function suggestWords(model: Pick<DocumentModel, 'words'>, k = 6): Suggestions {
  const steps = suggestSteps(model, k)
  for (;;) {
    const step = steps.next()
    if (step.done) return step.value
  }
}

export function* suggestSteps(model: Pick<DocumentModel, 'words'>, k = 6): Generator<void, Suggestions, void> {
  const words = model.words
  const n = words.length
  const ids = new Map<string, number>()
  const word: string[] = []
  const raws = new Map<string, number>()
  const rawFlag: number[] = [], rawStart: number[] = [], rawEnd: number[] = []
  const pieceId: number[] = [], pieceCase: number[] = []
  const intern = (raw: string) => {
    const r = rawFlag.length
    raws.set(raw, r)
    const trimmed = raw.trim()
    rawStart.push(pieceId.length)
    if (PLAIN.test(trimmed)) {
      rawFlag.push(0)
      addPiece(trimmed, 0)
      rawEnd.push(pieceId.length)
      return r
    }
    const head = trimmed[0], tail = trimmed[trimmed.length - 1]
    const title = tail === '.' && TITLES.test(trimmed)
    let flag = 0
    if (OPENERS.includes(head)) flag |= OPEN
    if (CLOSERS.includes(tail) && !title) flag |= CLOSE
    if (head === '[') flag |= BRA
    if (trimmed.includes(']')) flag |= KET
    if (!title && LOWER_END.test(trimmed)) flag |= ENDS
    rawFlag.push(flag)
    for (const piece of DASHES.test(trimmed) ? trimmed.split(DASHES) : [trimmed]) {
      const s = CORE.exec(piece)?.[1]
      if (!s || s.length < 3) continue
      const lower = s.toLowerCase()
      addPiece(lower, s === s.toUpperCase() ? ALLCAPS : s !== lower && s[0] !== lower[0] ? CAP : 0)
    }
    rawEnd.push(pieceId.length)
    return r
  }
  const addPiece = (lower: string, kind: number) => {
    let id = ids.get(lower)
    if (id === undefined) {
      id = word.length
      ids.set(lower, id)
      word.push(lower)
    }
    pieceId.push(id)
    pieceCase.push(kind)
  }

  const rawOf = new Int32Array(n).fill(-1)
  const initialAt = new Uint8Array(n)
  const paraOf = new Int32Array(n)
  const paraStart: number[] = [], paraWords: number[] = [], paraKind: number[] = []
  const HEADING = 1, PROSE = 2
  let para = -1
  let paraIndex = -1
  let inBracket = false
  let prevClose = true
  let prevSentence = -1
  for (let i = 0; i < n; i++) {
    if ((i & CHUNK) === CHUNK) yield
    const w = words[i]
    if (w.paragraphIndex !== paraIndex) {
      paraIndex = w.paragraphIndex
      para++
      paraStart.push(i)
      paraWords.push(0)
      paraKind.push(0)
    }
    paraOf[i] = para
    const newSentence = w.sentenceIndex !== prevSentence
    prevSentence = w.sentenceIndex
    if (w.imageUrl) { prevClose = true; continue }
    const r = raws.get(w.text) ?? intern(w.text)
    const flag = rawFlag[r]
    if (newSentence || prevClose || (flag & OPEN) !== 0) initialAt[i] = 1
    prevClose = (flag & CLOSE) !== 0
    if (flag & BRA) inBracket = true
    const skip = inBracket
    if (flag & KET) inBracket = false
    if (skip) continue
    rawOf[i] = r
    paraWords[para]++
    if (w.baseScale > 1.01) paraKind[para] |= HEADING
    else if (flag & ENDS) paraKind[para] |= PROSE
  }

  yield
  const paras = para + 1
  const matter = new Uint8Array(paras)
  let matterWords = 0, countedWords = 0
  for (let q = 0; q < paras; q++) {
    countedWords += paraWords[q]
    if ((paraKind[q] & HEADING) || (!(paraKind[q] & PROSE) && paraWords[q] <= MATTER_MAX_WORDS)) {
      matter[q] = 1
      matterWords += paraWords[q]
    }
  }
  if (matterWords * 2 > countedWords) for (let q = 0; q < paras; q++) matter[q] = paraKind[q] & HEADING ? 1 : 0
  let frontEnd = 0, backStart = paras
  let runStart = -1, runLength = 0
  for (let q = 0; q <= paras; q++) {
    if (q < paras && paraWords[q] === 0) continue
    if (q < paras && matter[q]) {
      if (runLength++ === 0) runStart = q
      continue
    }
    if (runLength >= MATTER_RUN) {
      if (paraStart[runStart] < EDGE * n) frontEnd = q
      else if (paraStart[runStart] >= (1 - EDGE) * n && backStart === paras) backStart = runStart
    }
    runLength = 0
  }
  const body = new Uint8Array(paras)
  let headings = 0
  for (let q = frontEnd; q < backStart; q++) {
    if (paraKind[q] & HEADING) headings++
    body[q] = matter[q] ? 0 : 1
  }
  const bodyFrom = frontEnd < paras ? paraStart[frontEnd] : n
  const bodyTo = backStart < paras ? paraStart[backStart] : n
  const byHeading = headings >= 3
  const secOfPara = new Int32Array(paras)
  let S = SLICES
  if (byHeading) {
    const group = headings > 2 * SLICES ? SLICES / Math.max(1, bodyTo - bodyFrom) : 0
    let s = 0, start = 0
    for (let q = frontEnd; q < backStart; q++) {
      if ((paraKind[q] & HEADING) && q > frontEnd && !(paraKind[q - 1] & HEADING)) {
        const at = group ? ((paraStart[q] - bodyFrom) * group) | 0 : start + 1
        if (at > start) { s++; start = at }
      }
      secOfPara[q] = s
    }
    S = s + 1
  }
  const slice = S / Math.max(1, bodyTo - bodyFrom)

  const T = word.length
  const count = new Int32Array(T), capMid = new Int32Array(T), lowMid = new Int32Array(T), mid = new Int32Array(T)
  const lastSec = new Int32Array(T).fill(-1), secCount = new Int32Array(T)
  const segs: number[] = []
  const secPieces = new Float64Array(S)
  const pId = Int32Array.from(pieceId), pCase = Uint8Array.from(pieceCase)
  const rStart = Int32Array.from(rawStart), rEnd = Int32Array.from(rawEnd)
  let pieces = 0
  for (let i = bodyFrom; i < bodyTo; i++) {
    if ((i & CHUNK) === CHUNK) yield
    const r = rawOf[i]
    if (r < 0) continue
    const q = paraOf[i]
    if (!body[q]) continue
    const sec = byHeading ? secOfPara[q] : ((i - bodyFrom) * slice) | 0
    const first = rStart[r], end = rEnd[r]
    secPieces[sec] += end - first
    pieces += end - first
    for (let p = first; p < end; p++) {
      const id = pId[p]
      count[id]++
      if (sec !== lastSec[id]) {
        if (lastSec[id] >= 0) segs.push(id, lastSec[id], secCount[id])
        lastSec[id] = sec
        secCount[id] = 0
      }
      secCount[id]++
      const c = pCase[p]
      if ((p === first && initialAt[i]) || c === ALLCAPS) continue
      mid[id]++
      if (c === CAP) capMid[id]++
      else lowMid[id]++
    }
  }
  yield
  for (let id = 0; id < T; id++) if (lastSec[id] >= 0) segs.push(id, lastSec[id], secCount[id])
  const share = new Float64Array(S)
  let minShare = 1
  for (let s = 0; s < S; s++) {
    share[s] = pieces > 0 ? secPieces[s] / pieces : 0
    if (share[s] < minShare) minShare = share[s]
  }
  const dp = new Float64Array(T)
  for (let j = 0; j < segs.length; j += 3) {
    const id = segs[j], sh = share[segs[j + 1]]
    dp[id] += Math.abs(segs[j + 2] / count[id] - sh) - sh
  }
  const norm = minShare < 1 ? 0.5 / (1 - minShare) : 0
  for (let id = 0; id < T; id++) dp[id] = (1 + dp[id]) * norm

  yield
  const owner = new Int32Array(T)
  for (let id = 0; id < T; id++) {
    owner[id] = id
    const w = word[id]
    if (w.length < 5 || !w.endsWith('s')) continue
    const stem = ids.get(w.slice(0, -1)) ?? (w.endsWith('es') ? ids.get(w.slice(0, -2)) : undefined)
    if (stem !== undefined && capMid[id] * 2 <= mid[id]) owner[id] = stem
  }
  const fc = new Float64Array(T), fmid = new Float64Array(T), fcap = new Float64Array(T), flow = new Float64Array(T), fdp = new Float64Array(T)
  for (let id = 0; id < T; id++) {
    const o = owner[id]
    fc[o] += count[id]; fmid[o] += mid[id]; fcap[o] += capMid[id]; flow[o] += lowMid[id]; fdp[o] += dp[id] * count[id]
  }
  for (let id = 0; id < T; id++) if (fc[id] > 0) fdp[id] /= fc[id]

  yield
  const minF = Math.max(3, Math.round(Math.log10(pieces + 1) - 1))
  const minConcentrated = Math.max(minF + 1, Math.round(pieces / 8000))
  const isName = (id: number) => fcap[id] >= 1 && fcap[id] >= 0.85 * fmid[id] && (fcap[id] >= 2 || (flow[id] === 0 && fc[id] >= 2))
  const chosen: string[] = []
  const scores = new Float64Array(T)
  const top = (score: (id: number) => number, keep: (id: number) => boolean) => {
    const cand: number[] = []
    for (let id = 0; id < T; id++) {
      if (owner[id] !== id || fc[id] === 0 || STOP.has(word[id]) || !keep(id)) continue
      const s = score(id)
      if (s > 0) { scores[id] = s; cand.push(id) }
    }
    cand.sort((a, b) => scores[b] - scores[a] || (word[a] < word[b] ? -1 : 1))
    const out: string[] = []
    for (const id of cand) {
      if (out.length === k) break
      const w = word[id]
      const stem = w.slice(0, 6)
      if (chosen.some(o => o.startsWith(stem) || w.includes(o) || o.includes(w))) continue
      out.push(w)
      chosen.push(w)
    }
    return out
  }

  const names = top(id => fc[id], id => isName(id) && fc[id] >= Math.min(minF, 2 + Math.floor(pieces / 50000)))
  if (n < DISTINCTIVE_MIN_WORDS) {
    const common = top(id => fc[id] * (1 - 0.5 * fdp[id]), id => !isName(id) && word[id].length >= 4 && fc[id] >= minF)
    return { names, distinctive: [], common }
  }
  yield
  const concentrated = top(id => fdp[id] * Math.log(fc[id]), id => !isName(id) && word[id].length >= 4 && fc[id] >= minConcentrated)
  const half = Math.ceil(concentrated.length / 2)
  return { names, distinctive: concentrated.slice(0, half), common: concentrated.slice(half) }
}
