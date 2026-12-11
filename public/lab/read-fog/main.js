const Q = new URLSearchParams(location.search);
const TEXTS = ['darwin-origin', 'austen-pride', 'emerson-essays'];
const CAPTURE = Q.has('capture') || Q.has('frame');
const DEMO = Q.get('demo') === '1';
const SEED = Q.get('seed') === '1' || DEMO;
const HEAT = Q.get('heat') === '1';

const FONT = '20px "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif';
const M = 680, LH = 32, BASE = 23, PARA = 12, HGAP = 44, CGAP = 128, G = 170;
const PIN = 0.3, LN_PIN = Math.log(PIN), DUR = 760, READ_MS = 400, GAP_MS = 5 * 60 * 1000;
const END = /[.!?][”’"')\]_]*$/;
const ABBR = /^[“"(‘]?(Mr|Mrs|Messrs|Dr|St|Mt|Prof|Rev|Col|Capt|Gen|vol|ch|p|pp|cf|viz|No|i\.e|e\.g|[A-Z])\.$/;
const START = /^[“"‘'(\[_]*[A-Z0-9]/;

const $ = id => document.getElementById(id);
const cv = $('c'), ctx = cv.getContext('2d', { alpha: false });
const qIn = $('q'), countsEl = $('counts'), readout = $('readout'), rcEl = $('rc'), rtEl = $('rt');

let W = 0, H = 0, dpr = 1;
let th = null;
let T = null;
let vt = 0;
const now = () => CAPTURE ? vt : performance.now();
const epoch = CAPTURE ? 1765400000000 : Date.now() - performance.now();
const wall = () => epoch + now();

let p = 0, pT = 0, cy = 0, cyT = 0, lastT = 0;
let focus = 0, visitT = -1, visitBase = 0;
let read, dwell, bucket, sessions = [], sessTouched = -1, dirtySave = false;
let match = null, mWords = new Int32Array(0), mSents = [], mRead = 0;
let hover = -1, demoCur = null;
let wheelAcc = 0;
let spine = null, spineDirty = true;
const NB = HEAT ? 8 : 2;
const A = new Float32Array(NB + 1), Anow = new Float32Array(NB + 1);
let rA = 0.42;

function readTheme() {
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  th = dark ? { bg: '#121314', ink: '#e9e6df', rd: '#6cb4ff', un: '#ffad42', aR: 0.55, aU: 0.1 }
            : { bg: '#f6f4ef', ink: '#1c1b19', rd: '#1f6fd6', un: '#d4500a', aR: 0.62, aU: 0.1 };
  rA = dark ? 0.4 : 0.45;
  for (let b = 0; b < NB; b++) A[b] = HEAT ? th.aU + (0.95 - th.aU) * b / (NB - 1) : (b ? th.aR : th.aU);
  A[NB] = 1;
  spineDirty = true;
}

function parse(name, raw) {
  const paras = raw.replace(/\r/g, '').split(/\n[ \t]*\n/).map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const words = [], wSent = [], sFirst = [], sHead = [], pFirst = [], pKind = [];
  const cand = [];
  for (const para of paras) {
    const head = para.length <= 72 && !/[a-z]/.test(para) && (para.match(/[A-Z]/g) || []).length >= 3 && !/^[“"‘_\[(]/.test(para);
    const chap = (head || (/^CHAPTER [IVXLC]+\b/.test(para) && para.length <= 100)) && /^(CHAPTER\b|INTRODUCTION|PREFACE|[IVXLC]+\.\s+[A-Z])/.test(para);
    const prev = cand[cand.length - 1];
    if (head && !chap && prev && prev.s === sFirst.length - 1 && prev.p === pFirst.length - 1) prev.title += ' ' + para;
    if (chap) cand.push({ title: para, s: sFirst.length, p: pFirst.length });
    pFirst.push(words.length); pKind.push(chap ? 2 : head ? 1 : 0);
    const ws = para.split(' ');
    let start = words.length;
    for (let i = 0; i < ws.length; i++) {
      const w = ws[i], nx = ws[i + 1];
      words.push(w); wSent.push(sFirst.length);
      if (nx === undefined || (!head && END.test(w) && !ABBR.test(w) && START.test(nx))) {
        sFirst.push(start); sHead.push(head ? 1 : 0); start = words.length;
      }
    }
  }
  const nS = sFirst.length;
  sFirst.push(words.length); pFirst.push(words.length);
  const chapters = [];
  for (let i = 0; i < cand.length; i++) {
    const next = i + 1 < cand.length ? cand[i + 1].s : nS;
    if (next - cand[i].s >= 40) chapters.push({ title: cand[i].title.replace(/\.$/, '').replace(/\. /, '. '), s: cand[i].s, p: cand[i].p });
  }
  if (!chapters.length || chapters[0].s > 0) chapters.unshift({ title: '', s: 0, p: 0 });
  const sChap = new Int32Array(nS);
  for (let c = 0; c < chapters.length; c++) sChap.fill(c, chapters[c].s, c + 1 < chapters.length ? chapters[c + 1].s : nS);
  const chapPara = new Set(chapters.map(c => c.p));
  return { name, words, wSent: Int32Array.from(wSent), sFirst: Int32Array.from(sFirst), sHead: Uint8Array.from(sHead), sChap, nS,
           pFirst: Int32Array.from(pFirst), pKind: Uint8Array.from(pKind), chapPara, chapters, norm: null };
}

function layout(t) {
  ctx.font = FONT;
  const cache = new Map(), sp = ctx.measureText(' ').width;
  const nW = t.words.length;
  const wX = new Float32Array(nW), wW = new Float32Array(nW), wLine = new Int32Array(nW);
  const lineY = [], lineFirst = [];
  let y = 60;
  const nP = t.pFirst.length - 1;
  for (let pi = 0; pi < nP; pi++) {
    const kind = t.pKind[pi];
    if (pi > 0) y += t.chapPara.has(pi) ? CGAP : kind ? HGAP : PARA;
    const a = t.pFirst[pi], b = t.pFirst[pi + 1];
    let x = 0, ls = a;
    const close = end => {
      if (kind) { const sh = (M - x) / 2; for (let i = ls; i < end; i++) wX[i] += sh; }
      lineY.push(y); lineFirst.push(ls); y += LH; x = 0; ls = end;
    };
    for (let i = a; i < b; i++) {
      const s = t.words[i];
      let w = cache.get(s);
      if (w === undefined) { w = ctx.measureText(s).width; cache.set(s, w); }
      if (x > 0 && x + sp + w > M) close(i);
      if (x > 0) x += sp;
      wX[i] = x; wW[i] = w; wLine[i] = lineY.length; x += w;
    }
    close(b);
  }
  const nL = lineY.length;
  lineFirst.push(nW);
  t.wX = wX; t.wW = wW; t.wLine = wLine; t.nL = nL;
  t.lineY = Float32Array.from(lineY); t.lineFirst = Int32Array.from(lineFirst); t.Ht = y + 60;
  t.sCy = new Float32Array(t.nS);
  for (let s = 0; s < t.nS; s++) t.sCy[s] = (t.lineY[wLine[t.sFirst[s]]] + t.lineY[wLine[t.sFirst[s + 1] - 1]] + LH) / 2;
  const sx0 = [], sx1 = [], ss = [], lsf = [];
  for (let l = 0; l < nL; l++) {
    lsf.push(ss.length);
    const a = t.lineFirst[l], b = t.lineFirst[l + 1];
    let i = a;
    while (i < b) {
      const s = t.wSent[i]; let j = i;
      while (j + 1 < b && t.wSent[j + 1] === s) j++;
      sx0.push(wX[i]); sx1.push(wX[j] + wW[j]); ss.push(s); i = j + 1;
    }
  }
  lsf.push(ss.length);
  t.segX0 = Float32Array.from(sx0); t.segX1 = Float32Array.from(sx1); t.segS = Int32Array.from(ss); t.lineSeg = Int32Array.from(lsf);
}

function mapLayout(t) {
  const Wm = W - 96, Hm = H - 60 - 130;
  let best = 0, bc = 1;
  for (let c = 1; c < 400; c++) {
    const s = Math.min(Wm / (c * M + (c - 1) * G), Hm / (t.Ht / c + LH * 2));
    if (s > best) { best = s; bc = c; }
  }
  const C = bc, colStart = new Int32Array(C + 1), lineCol = new Int32Array(t.nL);
  let k = 0;
  for (let l = 0; l < t.nL; l++) {
    while (k < C - 1 && t.lineY[l] >= (k + 1) * t.Ht / C) { k++; colStart[k] = l; }
    lineCol[l] = k;
  }
  for (let j = k + 1; j <= C; j++) colStart[j] = t.nL;
  const colTop = new Float32Array(C), colH = new Float32Array(C);
  let maxH = 0;
  for (let c = 0; c < C; c++) {
    const a = colStart[c], b = colStart[c + 1];
    colTop[c] = a < t.nL ? t.lineY[a] : t.Ht;
    colH[c] = b > a ? t.lineY[b - 1] + LH - colTop[c] : 0;
    maxH = Math.max(maxH, colH[c]);
  }
  const s = Math.min(Wm / (C * M + (C - 1) * G), Hm / maxH);
  t.C = C; t.colStart = colStart; t.lineCol = lineCol; t.colTop = colTop; t.colH = colH; t.sMap = s; t.lnS = Math.log(s);
  t.mapLeft = (W - (C * M + (C - 1) * G) * s) / 2; t.mapTop = 60 + (Hm - maxH * s) / 2;
}

function lineAt(y) {
  const a = T.lineY;
  let lo = 0, hi = T.nL - 1;
  if (y < a[0]) return 0;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (a[m] <= y) lo = m; else hi = m - 1; }
  return lo;
}
function lowerBound(arr, v) { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] < v) lo = m + 1; else hi = m; } return lo; }
const clamp01 = x => x < 0 ? 0 : x > 1 ? 1 : x;
const smooth = x => x * x * (3 - 2 * x);
const ease = x => x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;

function heatBucket(s) {
  const n = T.sFirst[s + 1] - T.sFirst[s];
  const h = 1 - Math.exp(-dwell[s] / (n * 220 + 400));
  return dwell[s] <= 0 ? 0 : Math.max(1, Math.round(h * (NB - 1)));
}
function setBucket(s) { bucket[s] = HEAT ? heatBucket(s) : read[s]; }

// history
const key = () => 'read-fog:v1:' + T.name;
const b64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode.apply(null, u8.subarray(i, i + 8192)); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
function freshHistory() {
  read = new Uint8Array(T.nS); dwell = new Float32Array(T.nS); bucket = new Uint8Array(T.nS); sessions = []; sessTouched = -1;
}
function loadHistory() {
  freshHistory();
  if (SEED) { seed(); return; }
  try {
    const o = JSON.parse(localStorage.getItem(key()) || 'null');
    if (!o || o.n !== T.nS) return;
    const bits = unb64(o.read), ds = new Uint16Array(unb64(o.dwell).buffer);
    for (let s = 0; s < T.nS; s++) { read[s] = (bits[s >> 3] >> (s & 7)) & 1; dwell[s] = ds[s] * 100; }
    sessions = o.sessions.map(([t0, t1, end]) => ({ t0, t1, end }));
  } catch { freshHistory(); }
  for (let s = 0; s < T.nS; s++) setBucket(s);
}
function saveHistory() {
  if (!dirtySave || SEED || !T) return;
  dirtySave = false;
  const bits = new Uint8Array((T.nS + 7) >> 3), ds = new Uint16Array(T.nS);
  for (let s = 0; s < T.nS; s++) { if (read[s]) bits[s >> 3] |= 1 << (s & 7); ds[s] = Math.min(65535, Math.round(dwell[s] / 100)); }
  try { localStorage.setItem(key(), JSON.stringify({ n: T.nS, read: b64(bits), dwell: b64(new Uint8Array(ds.buffer)), sessions: sessions.map(o => [o.t0, o.t1, o.end]) })); } catch {}
}

function seed() {
  let r = 0x2545f491;
  const rnd = () => ((r = Math.imul(r ^ (r >>> 15), 0x2c1b3c6d) + 0x6d2b79f5 | 0) >>> 0) / 4294967296;
  const ch = T.chapters.filter(c => c.title);
  const g = Math.max(1, Math.ceil(ch.length / 16));
  const unit = i => [ch[Math.min(i * g, ch.length - 1)].s, (i + 1) * g < ch.length ? ch[(i + 1) * g].s : T.nS];
  const at = (i, f) => { const [a, b] = unit(i); return Math.round(a + (b - a) * f); };
  let t = wall() - 9 * 864e5, hole = 0;
  const readRange = (a, b, rer) => {
    for (let s = a; s < b; s++) {
      if (T.sHead[s]) continue;
      if (!rer) { if (hole > 0) { hole--; continue; } if (rnd() < 0.012) { hole = 2 + (rnd() * 5 | 0); continue; } }
      const n = T.sFirst[s + 1] - T.sFirst[s];
      const d = rnd() < 0.15 && !rer ? 450 + rnd() * 250 : n * (180 + rnd() * (rer ? 260 : 140));
      dwell[s] += d; read[s] = 1; t += d;
    }
  };
  const session = (t0, parts) => { t = t0; const s0 = t; for (const [a, b, rer] of parts) readRange(a, b, rer); sessions.push({ t0: s0, t1: t, end: Math.max(0, parts[parts.length - 1][1] - 1) }); };
  session(wall() - 9 * 864e5, [[unit(0)[0], at(2, 0.45)]]);
  session(wall() - 6 * 864e5, [[at(2, 0.45), unit(3)[1]]]);
  session(wall() - 3 * 864e5, [[unit(5)[0], at(6, 0.6)]]);
  session(wall() - 1 * 864e5, [[at(6, 0.6), at(6, 0.9)], [at(1, 0.4), at(1, 0.62), true]]);
  for (let s = 0; s < T.nS; s++) setBucket(s);
}

function touchSession() {
  const t = wall(), last = sessions[sessions.length - 1];
  if (last && t - last.t1 <= GAP_MS) { last.t1 = t; last.end = focus; }
  else sessions.push({ t0: t, t1: t, end: focus });
  sessTouched = sessions.length - 1;
  dirtySave = true;
}
function settleVisit(t) {
  if (visitT < 0) return;
  const s = focus, n = T.sFirst[s + 1] - T.sFirst[s];
  const credit = Math.min(t - visitT, Math.max(8000, n * 600));
  dwell[s] = visitBase + credit;
  if (credit >= READ_MS) {
    if (!read[s]) { read[s] = 1; spineDirty = true; if (match) recount(); }
    if (HEAT || bucket[s] !== read[s]) setBucket(s);
    touchSession();
  }
}
function beginVisit(t) { visitT = t; visitBase = dwell[focus]; armDwell(); }
function endVisit(t) { settleVisit(t); visitT = -1; }
let dwellTimer = 0;
function armDwell() { if (CAPTURE) return; clearTimeout(dwellTimer); dwellTimer = setTimeout(() => { settleVisit(now()); kick(); }, READ_MS + 10); }

function setFocus(s, snap) {
  if (!T) return;
  s = Math.max(0, Math.min(T.nS - 1, s));
  const t = now();
  if (pT === 0 && p === 0) endVisit(t);
  focus = s; cyT = T.sCy[s];
  if (snap) cy = cyT;
  if (pT === 0 && p === 0) beginVisit(t);
  kick();
}
function stepFocus(d) {
  let s = focus;
  do s += d; while (s > 0 && s < T.nS - 1 && T.sHead[s]);
  setFocus(s);
}
function toggleMap(to) {
  const t = now();
  const target = to === undefined ? 1 - pT : to;
  if (target === pT) return;
  if (target === 1) { endVisit(t); cy = cyT; hover = -1; }
  pT = target; kick();
}

// search
function normTok(w) { return w.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ''); }
function find(qs) {
  const toks = qs.split(/\s+/).map(normTok).filter(Boolean);
  if (!toks.length) { clearFind(); return; }
  if (!T.norm) T.norm = T.words.map(normTok);
  const N = T.norm, L = toks.length, out = [];
  match = new Uint8Array(N.length);
  const last = toks[L - 1];
  for (let i = 0; i + L <= N.length; i++) {
    let ok = true;
    for (let j = 0; j < L - 1; j++) if (N[i + j] !== toks[j]) { ok = false; break; }
    if (!ok) continue;
    const n = N[i + L - 1];
    if (!n.startsWith(last) || !(n.length === last.length || last.length >= 4 || /^(s|es)$/.test(n.slice(last.length)))) continue;
    for (let j = 0; j < L; j++) { out.push(i + j); match[i + j] = 1; }
  }
  mWords = Int32Array.from(out);
  const ss = new Set(); for (const w of out) ss.add(T.wSent[w]);
  mSents = [...ss].sort((a, b) => a - b);
  recount(); spineDirty = true; kick();
}
function clearFind() { match = null; mWords = new Int32Array(0); mSents = []; countsEl.innerHTML = ''; spineDirty = true; kick(); }
function recount() {
  mRead = 0; for (const s of mSents) mRead += read[s];
  countsEl.innerHTML = `<b class="r">${mRead}</b> read · <b class="u">${mSents.length - mRead}</b> unread`;
}
function nextMatch(d) {
  if (!mSents.length) return;
  let i = lowerBound(mSents, focus + (d > 0 ? 1 : 0));
  i = d > 0 ? (i >= mSents.length ? 0 : i) : (i - 1 < 0 ? mSents.length - 1 : i - 1);
  setFocus(mSents[i]);
}
function frontier() {
  let f = -1; for (let s = T.nS - 1; s >= 0; s--) if (read[s]) { f = s; break; }
  let s = f + 1; while (s < T.nS - 1 && (read[s] || T.sHead[s])) s++;
  return s;
}
function lastStop() {
  if (!sessions.length) return -1;
  const i = sessTouched === sessions.length - 1 ? sessions.length - 2 : sessions.length - 1;
  return i >= 0 ? sessions[i].end : -1;
}

// render
function buildSpine() {
  const h = Math.max(1, Math.round((H - 120) * dpr)), w = Math.round(3 * dpr);
  if (!spine || spine.height !== h || spine.width !== w) { spine = new OffscreenCanvas(w, h); }
  const g = spine.getContext('2d');
  g.clearRect(0, 0, w, h);
  g.fillStyle = th.ink;
  const k = h / T.Ht;
  g.globalAlpha = 0.1; g.fillRect(0, 0, w, h);
  g.globalAlpha = 0.55;
  for (let s = 0; s < T.nS; s++) if (read[s]) {
    const y0 = T.lineY[T.wLine[T.sFirst[s]]] * k, y1 = (T.lineY[T.wLine[T.sFirst[s + 1] - 1]] + LH) * k;
    g.fillRect(0, y0, w, Math.max(1, y1 - y0));
  }
  g.globalAlpha = 1;
  for (const s of mSents) { g.fillStyle = read[s] ? th.rd : th.un; g.fillRect(0, T.sCy[s] * k - dpr, w, 2 * dpr); }
  spineDirty = false;
}

function render() {
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.fillStyle = th.bg; ctx.fillRect(0, 0, cv.width, cv.height);
  if (!T) return;
  const e = ease(p), lz = T.lnS * e, z = Math.exp(lz);
  const w = smooth(clamp01((lz - LN_PIN) / (T.lnS - LN_PIN)));
  const wf = smooth(clamp01((p - 0.1) / 0.55));
  for (let b = 0; b <= NB; b++) Anow[b] = b === NB ? 1 : rA + (A[b] - rA) * wf;
  const kf = T.lineCol[lineAt(cy)], fy = cy - T.colTop[kf], fx = M / 2, s = T.sMap;
  const Px = W / 2 + (T.mapLeft + kf * (M + G) * s + s * fx - W / 2) * w;
  const Py = H / 2 + (T.mapTop + s * fy - H / 2) * w;
  ctx.font = FONT; ctx.textBaseline = 'alphabetic';
  for (let k = 0; k < T.C; k++) {
    const dRy = T.colTop[k] - T.colTop[kf] - fy, dMx = (k - kf) * (M + G) - fx;
    const ox = Px + z * (-fx + (dMx + fx) * w), oy = Py + z * (dRy + (-fy - dRy) * w);
    if (ox - G * z > W || ox + (M + G) * z < 0 || oy > H || oy + T.colH[k] * z < 0) continue;
    drawCol(k, ox, oy, z, w);
  }
  if (p < 1) {
    if (spineDirty) buildSpine();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1 - wf;
    ctx.drawImage(spine, Math.round((W - 14) * dpr), Math.round(60 * dpr));
    ctx.fillStyle = th.ink;
    ctx.fillRect(Math.round((W - 18) * dpr), Math.round((60 + cy / T.Ht * (H - 120)) * dpr) - dpr, 11 * dpr, 2 * dpr);
  }
  if (demoCur) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.globalAlpha = 0.9; ctx.strokeStyle = th.ink; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(demoCur.x, demoCur.y, 7, 0, 6.2832); ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

function drawCol(k, ox, oy, z, w) {
  const top = T.colTop[k];
  const a = Math.max(T.colStart[k], lineAt(top + (-oy) / z - LH)), b = Math.min(T.colStart[k + 1], lineAt(top + (H - oy) / z) + 1);
  if (b <= a) return;
  ctx.setTransform(dpr * z, 0, 0, dpr * z, dpr * ox, dpr * (oy - top * z));
  const { lineY, lineFirst, wX, wW, wSent, words } = T;
  const tA = clamp01((z - 0.2) / 0.1);
  const w0 = lineFirst[a], w1 = lineFirst[b];
  let m0 = 0, m1 = 0;
  if (match) { m0 = lowerBound(mWords, w0); m1 = lowerBound(mWords, w1); }
  if (tA > 0) {
    if (match) for (let i = m0; i < m1; i++) {
      const wi = mWords[i], y = lineY[T.wLine[wi]];
      ctx.fillStyle = read[wSent[wi]] ? th.rd : th.un; ctx.globalAlpha = 0.22 * tA;
      ctx.fillRect(wX[wi] - 3, y + 3, wW[wi] + 6, 28);
    }
    ctx.fillStyle = th.ink;
    let ga = -1;
    for (let l = a; l < b; l++) {
      const y = lineY[l] + BASE;
      for (let i = lineFirst[l], e = lineFirst[l + 1]; i < e; i++) {
        const sn = wSent[i], al = Anow[sn === focus ? NB : bucket[sn]] * tA;
        if (al !== ga) { ctx.globalAlpha = ga = al; }
        ctx.fillText(words[i], wX[i], y);
      }
    }
  }
  if (tA < 1) {
    ctx.fillStyle = th.ink;
    const bA = 1 - tA;
    if (z >= 0.11) {
      for (let bk = 0; bk <= NB; bk++) {
        ctx.globalAlpha = Anow[bk] * bA;
        for (let l = a; l < b; l++) {
          const y = lineY[l] + 8;
          for (let i = lineFirst[l], e = lineFirst[l + 1]; i < e; i++) {
            const sn = wSent[i];
            if ((sn === focus ? NB : bucket[sn]) === bk) ctx.fillRect(wX[i], y, wW[i], 17);
          }
        }
      }
    } else {
      const { lineSeg, segX0, segX1, segS } = T;
      const s0 = lineSeg[a], s1 = lineSeg[b];
      const hv = hover >= 0 ? hover : -2;
      for (let bk = 0; bk <= NB; bk++) {
        ctx.globalAlpha = Anow[bk] * bA;
        let l = a;
        for (let i = s0; i < s1; i++) {
          while (lineSeg[l + 1] <= i) l++;
          const sn = segS[i];
          if ((sn === focus || sn === hv ? NB : bucket[sn]) === bk) ctx.fillRect(segX0[i], lineY[l] + 6, segX1[i] - segX0[i], 21);
        }
      }
    }
    if (match) {
      ctx.globalAlpha = bA;
      for (let pass = 1; pass >= 0; pass--) {
        ctx.fillStyle = pass ? th.rd : th.un;
        for (let i = m0; i < m1; i++) {
          const wi = mWords[i];
          if (read[wSent[wi]] !== pass) continue;
          ctx.fillRect(wX[wi], lineY[T.wLine[wi]] + 6, wW[wi], 21);
        }
      }
    }
  }
  if (w <= 0.001) return;
  ctx.globalAlpha = w;
  const minH = 1 / z;
  if (match) {
    const th2 = Math.max(LH * 0.8, 2.4 * minH);
    for (let pass = 1; pass >= 0; pass--) {
      ctx.fillStyle = pass ? th.rd : th.un;
      let lastY = -1e9;
      for (let i = m0; i < m1; i++) {
        const wi = mWords[i];
        if (read[wSent[wi]] !== pass) continue;
        const y = lineY[T.wLine[wi]] + LH / 2;
        if (y === lastY) continue;
        lastY = y;
        ctx.fillRect(-G * 0.85, y - th2 / 2, G * 0.7, th2);
      }
    }
  }
  ctx.fillStyle = th.ink;
  const y0 = lineY[a], y1 = lineY[b - 1] + LH;
  const nH = Math.max(LH * 1.2, 4 * minH);
  ctx.globalAlpha = 0.8 * w;
  for (let i = 0; i < sessions.length; i++) {
    if (i === sessTouched) continue;
    const y = T.sCy[sessions[i].end];
    if (y < y0 || y >= y1) continue;
    ctx.beginPath(); ctx.moveTo(M + G * 0.12, y); ctx.lineTo(M + G * 0.62, y - nH); ctx.lineTo(M + G * 0.62, y + nH); ctx.closePath(); ctx.fill();
  }
  const fyy = T.sCy[focus];
  if (fyy >= y0 && fyy < y1) {
    ctx.globalAlpha = w;
    const hh = Math.max(LH * 0.5, 1.5 * minH);
    ctx.fillRect(-G * 0.95, fyy - hh / 2, G * 0.9, hh);
    ctx.fillRect(M + G * 0.05, fyy - hh / 2, G * 0.9, hh);
  }
}

// loop
let raf = 0;
const demoQ = [];
let demoT0 = 0;
function kick() { if (!raf && !CAPTURE) raf = requestAnimationFrame(frame); }
function frame() { raf = 0; if (tick(now())) kick(); render(); }
function tick(t) {
  const dt = Math.min(64, Math.max(0, t - lastT)); lastT = t;
  while (demoQ.length && t - demoT0 >= demoQ[0][0]) demoQ.shift()[1]();
  if (p !== pT) {
    p += (pT > p ? 1 : -1) * dt / DUR;
    if ((pT === 1 && p >= 1) || (pT === 0 && p <= 0)) { p = pT; if (p === 0) beginVisit(t); }
  }
  if (cy !== cyT) { cy += (cyT - cy) * (1 - Math.exp(-dt / 110)); if (Math.abs(cyT - cy) < 0.2) cy = cyT; }
  if (visitT >= 0 && !read[focus] && t - visitT >= READ_MS) settleVisit(t);
  if (demoCur && demoCur.to) {
    const f = clamp01((t - demoCur.t0) / demoCur.d), g = smooth(f);
    demoCur.x = demoCur.fx + (demoCur.to.x - demoCur.fx) * g; demoCur.y = demoCur.fy + (demoCur.to.y - demoCur.fy) * g;
    if (f >= 1) { demoCur.to = null; setHover(demoCur.s); }
  }
  return p !== pT || cy !== cyT || demoQ.length > 0 || !!(demoCur && demoCur.to);
}
function advance(ms) {
  const n = Math.max(1, Math.round(ms / (1000 / 60)));
  for (let i = 0; i < n; i++) { vt += 1000 / 60; tick(vt); }
  render();
}

// hover / hit-test (map only)
function hitMap(x, y) {
  if (p < 0.98) return -1;
  const s = T.sMap, pitch = (M + G) * s;
  const k = Math.floor((x - T.mapLeft + G * s / 2) / pitch);
  if (k < 0 || k >= T.C) return -1;
  const lx = (x - T.mapLeft - k * pitch) / s, dy = T.colTop[k] + (y - T.mapTop) / s;
  if (lx < -G / 2 || lx > M + G / 2 || dy < T.colTop[k] || dy > T.colTop[k] + T.colH[k]) return -1;
  const l = Math.max(T.colStart[k], Math.min(T.colStart[k + 1] - 1, lineAt(dy)));
  let wi = T.lineFirst[l];
  for (let i = wi; i < T.lineFirst[l + 1]; i++) if (T.wX[i] <= lx) wi = i;
  return T.wSent[wi];
}
function mapPos(sn) {
  const wi = T.sFirst[sn], l = T.wLine[wi], k = T.lineCol[l], s = T.sMap;
  return { x: T.mapLeft + (k * (M + G) + T.wX[wi] + 40) * s, y: T.mapTop + (T.lineY[l] - T.colTop[k] + LH / 2) * s };
}
function setHover(sn) {
  if (sn === hover) return;
  hover = sn;
  if (sn >= 0) {
    rcEl.textContent = T.chapters[T.sChap[sn]].title;
    rtEl.textContent = T.words.slice(T.sFirst[sn], T.sFirst[sn + 1]).join(' ');
    rtEl.className = read[sn] ? '' : 'unread';
  }
  readout.style.opacity = sn >= 0 ? 1 : 0;
  kick(); if (CAPTURE) render();
}

addEventListener('mousemove', ev => { if (T && pT === 1) setHover(hitMap(ev.clientX, ev.clientY)); });
addEventListener('mousedown', ev => {
  if (!T || pT !== 1) return;
  const sn = hitMap(ev.clientX, ev.clientY);
  if (sn >= 0) jumpFromMap(sn);
});
function jumpFromMap(sn) { while (T.sHead[sn] && sn < T.nS - 1) sn++; setHover(-1); setFocus(sn, true); toggleMap(0); }
addEventListener('wheel', ev => {
  if (!T || pT !== 0) return;
  wheelAcc += ev.deltaY;
  while (Math.abs(wheelAcc) >= 60) { stepFocus(Math.sign(wheelAcc)); wheelAcc -= 60 * Math.sign(wheelAcc); }
}, { passive: true });

function openSearch() { countsEl.style.display = 'none'; qIn.style.display = 'block'; qIn.value = ''; qIn.focus(); }
function closeSearch(commit) {
  qIn.style.display = 'none'; countsEl.style.display = '';
  if (commit) find(qIn.value); else if (!qIn.value) clearFind();
  qIn.blur();
}
qIn.addEventListener('keydown', ev => {
  ev.stopPropagation();
  if (ev.key === 'Enter') closeSearch(true);
  else if (ev.key === 'Escape') closeSearch(false);
});
addEventListener('keydown', ev => {
  if (!T || ev.metaKey || ev.ctrlKey || ev.altKey) return;
  const k = ev.key;
  const inMap = pT === 1;
  if (k === 'j' || k === 'ArrowDown' || k === 'ArrowRight' || k === ' ') { if (!inMap) stepFocus(1); }
  else if (k === 'k' || k === 'ArrowUp' || k === 'ArrowLeft') { if (!inMap) stepFocus(-1); }
  else if (k === 'z') toggleMap();
  else if (k === '/') { ev.preventDefault(); openSearch(); }
  else if (k === 'Escape') { if (match) clearFind(); else toggleMap(0); }
  else if (k === 'n' || k === 'N') { if (p === 0 || p === 1) { nextMatch(k === 'n' ? 1 : -1); if (p === 1) cy = cyT; } }
  else if (k === 'u') { if (p === 0 || p === 1) { setFocus(frontier(), p === 1); } }
  else if (k === 'b') { const s = lastStop(); if (s >= 0 && (p === 0 || p === 1)) setFocus(s, p === 1); }
  else if (k === '1' || k === '2' || k === '3') load(TEXTS[+k - 1]);
  else return;
  ev.preventDefault();
});
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { readTheme(); kick(); });
addEventListener('resize', resize);
addEventListener('pagehide', () => { if (T) { endVisit(now()); saveHistory(); } });
document.addEventListener('visibilitychange', () => { if (!T || pT !== 0) return; if (document.hidden) endVisit(now()); else beginVisit(now()); saveHistory(); });
if (!CAPTURE) setInterval(saveHistory, 3000);

function resize() {
  dpr = Math.min(2, devicePixelRatio || 1); W = innerWidth; H = innerHeight;
  cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  if (T) mapLayout(T);
  spineDirty = true; kick(); if (CAPTURE) render();
}

async function load(name) {
  if (!TEXTS.includes(name)) name = TEXTS[0];
  if (T) { endVisit(now()); saveHistory(); }
  const raw = await (await fetch(`../texts/${name}.txt`)).text();
  const t = parse(name, raw);
  layout(t); T = t; mapLayout(T);
  clearFind(); setHover(-1);
  loadHistory();
  const start = sessions.length ? sessions[sessions.length - 1].end : 0;
  p = pT = 0; visitT = -1; focus = start; cy = cyT = T.sCy[start];
  if (!T.sHead[start]) beginVisit(now()); else stepFocus(1);
  spineDirty = true;
  if (Q.get('text') !== name) { Q.set('text', name); history.replaceState(null, '', '?' + Q.toString()); }
  kick(); if (CAPTURE) render();
}

function demoScript() {
  const typeKey = c => () => { qIn.value += c; };
  demoQ.push(
    [700, () => stepFocus(1)], [1200, () => stepFocus(1)], [1700, () => stepFocus(1)],
    [2300, () => toggleMap(1)],
    [3300, () => openSearch()], [3420, typeKey('b')], [3540, typeKey('e')], [3660, typeKey('e')],
    [3950, () => closeSearch(true)],
    [4500, () => {
      const ch = T.chapters.filter(c => c.title), g = Math.max(1, Math.ceil(ch.length / 16));
      const lo = ch[Math.min(4 * g, ch.length - 1)].s;
      const sn = mSents.find(s => !read[s] && s >= lo) ?? mSents.find(s => !read[s]) ?? mSents[0] ?? focus;
      const to = mapPos(sn);
      demoCur = { x: W / 2, y: H / 2, fx: W / 2, fy: H / 2, to, t0: now(), d: 600, s: sn };
    }],
    [6000, () => { const sn = demoCur.s; demoCur = null; jumpFromMap(sn); }],
  );
  demoT0 = now();
}

window.__rf = {
  firstUnreadMatchAfter: f => { const sn = mSents.find(s => !read[s] && s >= f * T.nS); return sn === undefined ? null : { s: sn, ...mapPos(sn) }; },
  advance, find, mapPos, toggleMap, setFocus, stepFocus, jumpFromMap, setHover, frontier, lastStop,
  state: () => ({ text: T && T.name, nS: T && T.nS, words: T && T.words.length, lines: T && T.nL, C: T && T.C, sMap: T && T.sMap, focus, p, hover,
                  read: read ? read.reduce((a, b) => a + b, 0) : 0, sessions: sessions.map(s => s.end), matches: mSents.length, mRead,
                  chapters: T && T.chapters.map(c => c.title + ' @' + c.s) }),
};

readTheme();
resize();
await document.fonts.load(FONT).catch(() => {});
await load(Q.get('text') || TEXTS[0]);
if (DEMO) demoScript();
if (Q.has('frame')) advance(+Q.get('frame') * 1000 / 60);
window.__rf.ready = true;
