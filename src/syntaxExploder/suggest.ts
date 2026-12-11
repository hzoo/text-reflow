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

const OPEN = 1, CLOSE = 2, BRA = 4, KET = 8
const CAP = 1, ALLCAPS = 2
const CORE = /^[^\p{L}]*(\p{L}+)(?:['’]s)?[^\p{L}]*$/u
const PLAIN = /^[a-z]{3,}$/
const OPENERS = `"“‘'([`
const CLOSERS = `.!?:;"“”'‘’—)]`
const TITLES = /^(?:mr|mrs|ms|dr|st|messrs|rev|capt|col|gen|lt|mt)\.$/i
const DASHES = /[—–]|--/
const INFLECTED = /(?:[^e]ed|ly|ing)$/

export function suggestWords(model: Pick<DocumentModel, 'words'>, k = 6): Suggestions {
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
    let flag = 0
    if (OPENERS.includes(head)) flag |= OPEN
    if (CLOSERS.includes(tail) && !(tail === '.' && TITLES.test(trimmed))) flag |= CLOSE
    if (head === '[') flag |= BRA
    if (trimmed.includes(']')) flag |= KET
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
  let pieces = 0
  let inBracket = false
  let prevClose = true
  let prevSentence = -1
  for (let i = 0; i < n; i++) {
    const w = words[i]
    const newSentence = w.sentenceIndex !== prevSentence
    prevSentence = w.sentenceIndex
    if (w.imageUrl) { prevClose = true; continue }
    const r = raws.get(w.text) ?? intern(w.text)
    const flag = rawFlag[r]
    if (newSentence || prevClose || (flag & OPEN) !== 0 || w.baseScale > 1.01) initialAt[i] = 1
    prevClose = (flag & CLOSE) !== 0
    if (flag & BRA) inBracket = true
    const skip = inBracket
    if (flag & KET) inBracket = false
    if (skip) continue
    rawOf[i] = r
    pieces += rawEnd[r] - rawStart[r]
  }

  const T = word.length
  const count = new Int32Array(T), capMid = new Int32Array(T), lowMid = new Int32Array(T), mid = new Int32Array(T)
  const parts = new Int32Array(T), lastPart = new Int32Array(T).fill(-1), partCount = new Int32Array(T)
  const segId = new Int32Array(pieces + T), segCount = new Int32Array(pieces + T)
  const pId = Int32Array.from(pieceId), pCase = Uint8Array.from(pieceCase)
  const rStart = Int32Array.from(rawStart), rEnd = Int32Array.from(rawEnd)
  const P = Math.max(10, Math.min(200, Math.floor(n / 2000)))
  const invP = 1 / P
  let segs = 0
  for (let i = 0; i < n; i++) {
    const r = rawOf[i]
    if (r < 0) continue
    const part = (i * P / n) | 0
    const first = rStart[r]
    for (let p = first, end = rEnd[r]; p < end; p++) {
      const id = pId[p]
      count[id]++
      if (part !== lastPart[id]) {
        if (lastPart[id] >= 0) { segId[segs] = id; segCount[segs++] = partCount[id] }
        lastPart[id] = part
        partCount[id] = 0
        parts[id]++
      }
      partCount[id]++
      const c = pCase[p]
      if ((p === first && initialAt[i]) || c === ALLCAPS) continue
      mid[id]++
      if (c === CAP) capMid[id]++
      else lowMid[id]++
    }
  }
  for (let id = 0; id < T; id++) if (lastPart[id] >= 0) { segId[segs] = id; segCount[segs++] = partCount[id] }
  const dp = new Float64Array(T)
  for (let s = 0; s < segs; s++) {
    const id = segId[s]
    const d = segCount[s] / count[id] - invP
    if (d > 0) dp[id] += d
  }
  for (let id = 0; id < T; id++) dp[id] /= 1 - invP

  const owner = new Int32Array(T)
  for (let id = 0; id < T; id++) {
    owner[id] = id
    const w = word[id]
    if (w.length < 5 || !w.endsWith('s')) continue
    const stem = ids.get(w.slice(0, -1)) ?? (w.endsWith('es') ? ids.get(w.slice(0, -2)) : undefined)
    if (stem !== undefined && capMid[id] * 2 <= mid[id]) owner[id] = stem
  }
  const fc = new Float64Array(T), fmid = new Float64Array(T), fcap = new Float64Array(T), flow = new Float64Array(T)
  for (let id = 0; id < T; id++) {
    const o = owner[id]
    fc[o] += count[id]; fmid[o] += mid[id]; fcap[o] += capMid[id]; flow[o] += lowMid[id]
  }

  const minF = Math.max(3, Math.round(Math.log10(pieces + 1) - 1))
  const isName = (id: number) => fcap[id] >= 1 && fcap[id] >= 0.85 * fmid[id] && (fcap[id] >= 2 || (flow[id] === 0 && fc[id] >= 2))
  const chosen: string[] = []
  const scores = new Float64Array(T)
  const top = (score: (id: number) => number, keep: (id: number) => boolean) => {
    const cand: number[] = []
    for (let id = 0; id < T; id++) {
      if (owner[id] !== id || count[id] === 0 || STOP.has(word[id]) || !keep(id)) continue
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
  const clump = (id: number) => {
    const f = count[id]
    return f < 2 ? 0 : P * (1 - Math.pow(1 - invP, f)) / parts[id]
  }

  const names = top(id => fc[id], id => isName(id) && fc[id] >= Math.min(minF, 2 + Math.floor(pieces / 50000)))
  const common = top(id => fc[id] * (1 - 0.5 * dp[id]), id => !isName(id) && word[id].length >= 4 && fc[id] >= minF)
  const distinctive = n < DISTINCTIVE_MIN_WORDS ? [] : top(
    id => Math.log2(fc[id]) * Math.log(clump(id)) * Math.min(1, (word[id].length - 3) / 4) * (INFLECTED.test(word[id]) ? 0.4 : 1),
    id => !isName(id) && word[id].length >= 5 && fc[id] >= minF + 1,
  )
  return { names, distinctive, common }
}
