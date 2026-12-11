const FAM = '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif';
const FONT = '20px ' + FAM;
const SMALL = '11px -apple-system, system-ui, sans-serif';
const LH = 32, BASE = 22, PARA_GAP = 14, MEASURE = 680, ROW = 32, EDGE = 64;
const TD = 520, STAG = 11, STAG_MAX = 20, SORT_D = 680;
const CTX_A = 0.42, GHOST = 0.78, CTX_MIN = 300, GX = 24;
const TEXTS = ['emerson-essays', 'darwin-origin', 'austen-pride'];
const DEMO = {
  'emerson-essays': ['soul', 'Man is a stream'],
  'darwin-origin': ['selection', 'How will the struggle'],
  'austen-pride': ['pride', 'observed Mary, who piqued'],
};
const KEYSTRIP = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu;
const END = /[.!?][”’"')\]_]*$/;
const ABBR = /^[“"‘'(_]*(Mr|Mrs|Messrs|Dr|St|Mme|Esq|Prof|Capt|Col|Rev|Hon|viz|vol|pp?|cf|i\.e|e\.g|[A-Z])\.$/;
const STARTCAP = /^[“"‘'(_\[]*[\p{Lu}\p{N}]/u;
const PUNCT_TAIL = /[^\p{L}\p{N}]+$/u;

const q = new URLSearchParams(location.search);
const canvas = document.getElementById('c');
const ctx = canvas.getContext('2d', { alpha: false });
const darkQ = matchMedia('(prefers-color-scheme: dark)');
let INK, BG, ACC;
const colors = () => {
  if (darkQ.matches) { INK = '#e7e2d7'; BG = '#151514'; ACC = '#e39a5c' }
  else { INK = '#1c1a17'; BG = '#f7f5f0'; ACC = '#b1502a' }
};
colors();

let W = 0, H = 0, DPR = 1, M = MEASURE, OX = 0;
let D = null, textName = '', spaceW = 5;
const cache = new Map();

function parse(raw) {
  raw = raw.replace(/\r/g, '');
  let src = '', i = 0;
  for (;;) {
    const j = raw.indexOf('[Illustration', i);
    if (j < 0) { src += raw.slice(i); break }
    src += raw.slice(i, j);
    let d = 0, k = j;
    for (; k < raw.length; k++) {
      const c = raw.charCodeAt(k);
      if (c === 91) d++;
      else if (c === 93 && --d === 0) { k++; break }
    }
    const m = /Chapter\s+([IVXLC]+)/i.exec(raw.slice(j, k));
    if (m) src += '\n\nCHAPTER ' + m[1].toUpperCase() + '.\n\n';
    i = k;
  }
  const strId = new Map(), keyId = new Map([['', 0]]);
  const strs = [], keys = [''];
  const aStr = [], aKey = [], aSp = [], aPara = [], aSent = [];
  const sS = [], sE = [], pS = [], pE = [], pHead = [], pChap = [], paraText = [];
  const chapNames = [''];
  let chap = 0, lastHead = false;
  for (const b of src.split(/\n[ \t]*\n/)) {
    const t = b.replace(/\s+/g, ' ').trim();
    if (!t) continue;
    const head = t.length <= 60 && !/[a-z]/.test(t) && /[A-Z]/.test(t) && !/,$/.test(t);
    if (head) {
      const name = t.replace(/^CHAPTER\s+/, '');
      if (lastHead) chapNames[chap] += ' ' + name;
      else if (!chapNames[chap].endsWith(name)) { chap = chapNames.length; chapNames.push(name) }
    }
    lastHead = head;
    const p = pS.length;
    pS.push(aStr.length); pHead.push(head ? 1 : 0); pChap.push(chap); paraText.push(t);
    const words = [], spc = [];
    for (const tok of t.split(' ')) {
      const parts = tok.split(/(?<=—|--)(?=.)/);
      for (let k = 0; k < parts.length; k++) { words.push(parts[k]); spc.push(k === parts.length - 1 ? 1 : 0) }
    }
    let sentStart = aStr.length;
    for (let k = 0; k < words.length; k++) {
      const w = words[k];
      let id = strId.get(w);
      if (id === undefined) { id = strs.length; strs.push(w); strId.set(w, id) }
      const kk = w.toLowerCase().replace(KEYSTRIP, '');
      let kid = keyId.get(kk);
      if (kid === undefined) { kid = keys.length; keys.push(kk); keyId.set(kk, kid) }
      aStr.push(id); aKey.push(kid); aSp.push(spc[k]); aPara.push(p); aSent.push(sS.length);
      if (k === words.length - 1 || (END.test(w) && !ABBR.test(w) && STARTCAP.test(words[k + 1]))) {
        sS.push(sentStart); sE.push(aStr.length - 1); sentStart = aStr.length;
      }
    }
    pE.push(aStr.length - 1);
  }
  const N = aStr.length;
  return {
    N, strs, keys, keyId, chapNames, paraText,
    str: Int32Array.from(aStr), key: Int32Array.from(aKey), sp: Uint8Array.from(aSp),
    para: Int32Array.from(aPara), sent: Int32Array.from(aSent),
    sS: Int32Array.from(sS), sE: Int32Array.from(sE), pS: Int32Array.from(pS), pE: Int32Array.from(pE),
    pHead: Uint8Array.from(pHead), pChap: Int32Array.from(pChap),
    strW: null, chapShort: null,
    wx: new Float32Array(N), wl: new Int32Array(N), px: new Float64Array(N),
    lineY: null, lineS: null, nLines: 0, docH: 0, mark: new Uint8Array(N),
  };
}

function measure(D) {
  ctx.font = FONT;
  spaceW = ctx.measureText(' ').width;
  if (!D.strW) {
    D.strW = new Float32Array(D.strs.length);
    for (let i = 0; i < D.strs.length; i++) D.strW[i] = ctx.measureText(D.strs[i]).width;
    ctx.font = SMALL;
    D.chapShort = D.chapNames.map(s => {
      let t = s;
      while (t.length > 3 && ctx.measureText(t).width > 150) t = t.slice(0, -1);
      return t === s ? s : t.trimEnd() + '…';
    });
  }
}

function layout(D, Mw) {
  const lineY = [], lineS = [];
  let y = 48, line = -1;
  const { str, strW, sp, wx, wl, px } = D;
  for (let p = 0; p < D.pS.length; p++) {
    if (D.pHead[p] && p > 0 && !D.pHead[p - 1]) y += LH;
    let x = 0, cum = 0;
    line++; lineS.push(D.pS[p]); lineY.push(y);
    for (let j = D.pS[p]; j <= D.pE[p]; j++) {
      const w = strW[str[j]];
      if (x > 0 && x + w > Mw) { line++; y += LH; lineS.push(j); lineY.push(y); x = 0 }
      wx[j] = x; wl[j] = line; px[j] = cum;
      const adv = w + (sp[j] ? spaceW : 0);
      x += adv; cum += adv;
    }
    y += LH + PARA_GAP;
  }
  lineS.push(D.N);
  D.lineY = Float64Array.from(lineY); D.lineS = Int32Array.from(lineS);
  D.nLines = lineY.length; D.docH = y + 48;
}

let S = 0, St = 0, cursor = 0, hover = -1;
let phase = 'read';
let dirty = true;
let lastWheel = -1e9;

const st = {
  n: 0, occ: null, anchorRow: 0, colX: 0, Y0: 0, anchorSlot: 0, t0: 0, S0: 0, cursor0: 0, landRow: 0,
  slotOf: [null, null, null], rowAt: [null, null, null], ghost: [null, null, null],
  block: [null, null, null], head: [null, null, null], blockEnd: [null, null, null], cnt: [null, null, null], chapStart: null,
  mode: 0, p: 0, pT: 0, sortT0: -1, sortFrom: 0, sortTo: 0, pA: 0, pB: 0,
};

const virtual = q.has('virtual') || q.has('frame');
let vt = 0;
const T = () => virtual ? vt : performance.now();

const clamp01 = x => x < 0 ? 0 : x > 1 ? 1 : x;
const ease = x => x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
const clampS = s => Math.max(-H / 2, Math.min(D.docH - H / 2, s));
const centerS = L => clampS(D.lineY[L] - (H / 2 - LH / 2));

function seqFollow(k) {
  const out = [];
  const s1 = D.sE[D.sent[k]];
  for (let j = k + 1; j <= s1 && out.length < 6; j++) out.push(D.keys[D.key[j]] || D.strs[D.str[j]]);
  if (!out.length) { const m = PUNCT_TAIL.exec(D.strs[D.str[k]]); out.push(m ? m[0] : '') }
  return out;
}
function seqPrev(k) {
  const out = [];
  const s0 = D.sS[D.sent[k]];
  for (let j = k - 1; j >= s0 && out.length < 6; j--) out.push(D.keys[D.key[j]] || D.strs[D.str[j]]);
  return out;
}

function buildMode(m, seqs) {
  const n = st.n;
  const order = new Int32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  if (m) {
    const ks = seqs.map(s => s.join(' '));
    order.sort((a, b) => ks[a] < ks[b] ? -1 : ks[a] > ks[b] ? 1 : a - b);
  }
  const head = new Int32Array(n), slot = new Int32Array(n), ghost = new Int8Array(n), block = new Int32Array(n), blockEnd = new Int32Array(n);
  const cnt = new Array(n).fill('');
  for (let s = 0; s < n; s++) slot[order[s]] = s;
  if (m) {
    let first = 0;
    for (let s = 0; s <= n; s++) {
      let d = 0;
      if (s > 0 && s < n) {
        const a = seqs[order[s - 1]], b = seqs[order[s]];
        while (d < a.length && d < b.length && a[d] === b[d]) d++;
        ghost[order[s]] = d;
      }
      if (s === n || d === 0) {
        if (s > 0) {
          const size = s - first;
          block[order[first]] = size;
          blockEnd[order[first]] = order[s - 1];
          if (size > 1) cnt[order[first]] = String(size);
          for (let i = first; i < s; i++) head[order[i]] = order[first];
        }
        first = s;
      }
    }
  }
  st.slotOf[m] = slot; st.rowAt[m] = order; st.ghost[m] = ghost;
  st.block[m] = block; st.head[m] = head; st.blockEnd[m] = blockEnd; st.cnt[m] = cnt;
}

function fanOut(k) {
  if (phase !== 'read' || k < 0) return;
  const kid = D.key[k];
  if (!kid) return;
  let n = 0;
  for (let j = 0; j < D.N; j++) if (D.key[j] === kid) n++;
  const occ = new Int32Array(n);
  let a = 0, anchor = 0;
  for (let j = 0; j < D.N; j++) if (D.key[j] === kid) { if (j === k) anchor = a; occ[a++] = j }
  st.n = n; st.occ = occ;
  const fol = [], prv = [];
  for (let r = 0; r < n; r++) {
    fol.push(seqFollow(occ[r])); prv.push(seqPrev(occ[r]));
  }
  buildMode(0, null); buildMode(1, fol); buildMode(2, prv);
  st.chapStart = new Uint8Array(n);
  for (let r = 0; r < n; r++) st.chapStart[r] = r === 0 || D.pChap[D.para[occ[r]]] !== D.pChap[D.para[occ[r - 1]]] ? 1 : 0;
  for (let r = 0; r < n; r++) {
    const sn = D.sent[occ[r]];
    for (let j = D.sS[sn]; j <= D.sE[sn]; j++) D.mark[j] = 1;
  }
  S = St;
  st.colX = D.wx[k];
  st.Y0 = D.lineY[D.wl[k]] - S;
  st.mode = 0; st.p = st.pT = anchor; st.anchorSlot = anchor; st.anchorRow = anchor; st.sortT0 = -1;
  st.S0 = S; st.cursor0 = k;
  st.t0 = T(); phase = 'open'; dirty = true;
}

function rowTop(r) { return st.Y0 + (st.slotOf[st.mode][r] - st.p) * ROW }

function foldTo(r, back) {
  if (phase !== 'stack' || st.sortT0 >= 0) return;
  const k = back ? st.cursor0 : st.occ[r];
  const row = back ? st.anchorRow : r;
  const newS = back ? st.S0 : clampS(D.lineY[D.wl[k]] - rowTop(r));
  st.anchorSlot = st.slotOf[st.mode][row];
  st.landRow = row;
  S = St = newS; cursor = k;
  st.t0 = T(); phase = 'close'; dirty = true;
}

function endFold() {
  for (let r = 0; r < st.n; r++) {
    const sn = D.sent[st.occ[r]];
    for (let j = D.sS[sn]; j <= D.sE[sn]; j++) D.mark[j] = 0;
  }
  phase = 'read'; dirty = true;
}

function sortTo(m) {
  if (phase !== 'stack' || st.sortT0 >= 0) return;
  if (m === st.mode) m = 0;
  const fs = Math.max(0, Math.min(st.n - 1, Math.round(st.pT)));
  const fr = st.rowAt[st.mode][fs];
  st.sortFrom = st.mode; st.sortTo = m;
  st.pA = st.p; st.pB = st.slotOf[m][fr];
  st.sortT0 = T(); dirty = true;
}

function wordAt(x, y) {
  const dy = y + S;
  const ly = D.lineY;
  let lo = 0, hi = D.nLines - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (ly[mid] <= dy) lo = mid; else hi = mid - 1 }
  if (dy < ly[lo] || dy > ly[lo] + LH) return -1;
  for (let j = D.lineS[lo]; j < D.lineS[lo + 1]; j++) {
    const rx = OX + D.wx[j];
    if (x >= rx - spaceW / 2 && x < rx + D.strW[D.str[j]] + spaceW / 2) return D.key[j] ? j : -1;
  }
  return -1;
}

function moveLine(dir) {
  const L = D.wl[cursor] + dir;
  if (L < 0 || L >= D.nLines) return;
  const x = D.wx[cursor];
  let best = D.lineS[L], bd = 1e9;
  for (let j = D.lineS[L]; j < D.lineS[L + 1]; j++) {
    const d = Math.abs(D.wx[j] - x);
    if (d < bd && D.key[j]) { bd = d; best = j }
  }
  cursor = best; St = centerS(L); dirty = true;
}
function moveWord(dir) {
  let j = cursor + dir;
  while (j >= 0 && j < D.N && !D.key[j]) j += dir;
  if (j < 0 || j >= D.N) return;
  cursor = j; St = centerS(D.wl[j]); dirty = true;
}

function onKey(k, shift) {
  if (k === '1' || k === '2' || k === '3') { load(TEXTS[+k - 1]); return }
  if (phase === 'read') {
    if (k === 'j' || k === 'ArrowDown') moveLine(1);
    else if (k === 'k' || k === 'ArrowUp') moveLine(-1);
    else if (k === 'l' || k === 'ArrowRight') moveWord(1);
    else if (k === 'h' || k === 'ArrowLeft') moveWord(-1);
    else if (k === 'Enter') fanOut(cursor);
    else if (k === ' ' || k === 'PageDown') { for (let i = 0; i < 18; i++) moveLine(shift ? -1 : 1) }
    else if (k === 'PageUp') { for (let i = 0; i < 18; i++) moveLine(-1) }
    return;
  }
  if (phase !== 'stack' || st.sortT0 >= 0) return;
  const step = d => { st.pT = Math.max(0, Math.min(st.n - 1, Math.round(st.pT) + d)); dirty = true };
  if (k === 'j' || k === 'ArrowDown') step(1);
  else if (k === 'k' || k === 'ArrowUp') step(-1);
  else if (k === 'J' || k === 'PageDown' || k === ' ') step(shift && k === ' ' ? -12 : 12);
  else if (k === 'K' || k === 'PageUp') step(-12);
  else if (k === 's') sortTo(1);
  else if (k === 'S') sortTo(2);
  else if (k === 'Enter') { const r = st.rowAt[st.mode][Math.round(st.pT)]; foldTo(r, false) }
  else if (k === 'Escape') foldTo(0, true);
}

addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (!D) return;
  onKey(e.key, e.shiftKey);
  if ([' ', 'ArrowDown', 'ArrowUp', 'PageDown', 'PageUp'].includes(e.key)) e.preventDefault();
});
canvas.addEventListener('mousemove', e => {
  if (!D || phase !== 'read') return;
  const j = wordAt(e.clientX, e.clientY);
  if (j !== hover) { hover = j; canvas.style.cursor = j >= 0 ? 'pointer' : 'default'; dirty = true }
});
canvas.addEventListener('click', e => {
  if (!D) return;
  if (phase === 'read') {
    const j = wordAt(e.clientX, e.clientY);
    if (j >= 0) { cursor = j; St = S; fanOut(j) }
  } else if (phase === 'stack' && st.sortT0 < 0) {
    const slot = Math.floor((e.clientY - st.Y0) / ROW + st.p);
    if (slot >= 0 && slot < st.n) foldTo(st.rowAt[st.mode][slot], false);
  }
});
canvas.addEventListener('wheel', e => {
  e.preventDefault();
  if (!D) return;
  const dy = e.deltaMode === 1 ? e.deltaY * LH : e.deltaY;
  if (phase === 'read') { S = St = clampS(St + dy); dirty = true }
  else if (phase === 'stack' && st.sortT0 < 0) {
    st.pT = Math.max(0, Math.min(st.n - 1, st.pT + dy / ROW));
    st.p = st.pT; lastWheel = T(); dirty = true;
  }
}, { passive: false });

function resize() {
  DPR = Math.min(2, devicePixelRatio || 1);
  W = innerWidth; H = innerHeight;
  canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  const nm = Math.min(MEASURE, W - 80);
  if (D && nm !== M) {
    const cy = D.lineY[D.wl[cursor]] - S;
    M = nm; layout(D, M);
    S = St = D.lineY[D.wl[cursor]] - cy;
    if (phase !== 'read') { endFold() }
  }
  M = nm;
  OX = Math.round((W - M) / 2);
  if (phase !== 'read') st.Y0 = Math.max(LH, Math.min(H - 2 * LH, st.Y0));
  dirty = true;
}
addEventListener('resize', resize);
darkQ.addEventListener('change', () => { colors(); dirty = true });

const TIMES = new Float64Array(8192);
let nTimes = 0;
const gRow = new Int32Array(256), gTop = new Float32Array(256), gA = new Float32Array(256);

function drawReading(alpha, skipMarked) {
  const { lineY, lineS, str, strs, strW, wx, mark } = D;
  let lo = 0, hi = D.nLines - 1;
  const top = S - LH;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (lineY[mid] <= top) lo = mid; else hi = mid - 1 }
  ctx.globalAlpha = alpha;
  for (let L = lo; L < D.nLines; L++) {
    const y = lineY[L] - S;
    if (y > H) break;
    for (let j = lineS[L]; j < lineS[L + 1]; j++) {
      if (skipMarked && mark[j]) continue;
      ctx.fillText(strs[str[j]], OX + wx[j], y + BASE);
    }
  }
  if (phase === 'read') {
    const c = hover >= 0 ? hover : cursor;
    const y = lineY[D.wl[c]] - S + BASE + 5;
    ctx.globalAlpha = hover >= 0 ? 0.35 : 0.55;
    ctx.fillStyle = ACC;
    ctx.fillRect(OX + wx[c], y, strW[str[c]], 1.5);
    ctx.fillStyle = INK;
  }
}

function drawStack(now) {
  const { str, strs, strW, wx, wl, px, lineY, sent, sS, sE } = D;
  const X = OX + st.colX;
  const left = Math.max(GX + 176 + EDGE, Math.min(OX, X - CTX_MIN)) - EDGE;
  const right = Math.min(W - 60, Math.max(OX + M, X + CTX_MIN)) + EDGE;
  const sorting = st.sortT0 >= 0;
  const sEz = sorting ? ease(clamp01((now - st.sortT0) / SORT_D)) : 1;
  const mF = sorting ? st.sortFrom : st.mode, mT = sorting ? st.sortTo : st.mode;
  const pEff = sorting ? st.pA + (st.pB - st.pA) * sEz : st.p;
  const trans = phase !== 'stack';
  const slF = st.slotOf[mF], slT = st.slotOf[mT];
  const ghF = st.ghost[mF], ghT = st.ghost[mT];
  const gE = trans ? (phase === 'open' ? ease(clamp01((now - st.t0) / TD)) : 1 - ease(clamp01((now - st.t0) / TD))) : 1;
  const bookA = (mF === 0 ? 1 - sEz : 0) + (mT === 0 ? sEz : 0);
  let ng = 0;
  for (let r = 0; r < st.n; r++) {
    const sl = slF[r] + (slT[r] - slF[r]) * sEz;
    const top = st.Y0 + (sl - pEff) * ROW;
    const stackVis = top > -ROW && top < H;
    let e = 1;
    if (trans) {
      const dl = Math.min(Math.abs(slT[r] - st.anchorSlot), STAG_MAX) * STAG;
      const u = ease(clamp01((now - st.t0 - dl) / TD));
      e = phase === 'open' ? u : 1 - u;
    }
    const k = st.occ[r], sn = sent[k], s0 = sS[sn], s1 = sE[sn];
    if (!stackVis) {
      if (e === 1) continue;
      const ry0 = lineY[wl[s0]] - S, ry1 = lineY[wl[s1]] - S + LH;
      if (ry1 < 0 || ry0 > H) continue;
    }
    const dist = Math.abs(sl - pEff);
    const ctxA = CTX_A + (1 - CTX_A) * (dist < 1 ? 1 - dist : 0);
    const vf = clamp01((top + 8) / 90) * clamp01((H - top - 64) / 90);
    if (stackVis && ng < 256) { gRow[ng] = r; gTop[ng] = top; gA[ng] = vf * gE; ng++ }
    const base = px[k];
    const gf = ghF[r], gt = ghT[r];
    for (let j = s0; j <= s1; j++) {
      const ax = X + px[j] - base;
      if (e === 1 && ax > right) break;
      const w = strW[str[j]];
      let tA;
      if (j === k) tA = 1;
      else {
        const ef = clamp01((ax - left) / EDGE) * clamp01((right - ax - w) / EDGE);
        if (ef === 0 && e === 1) continue;
        let g = 0;
        if (j > k) { if (mF === 1 && j - k <= gf) g += 1 - sEz; if (mT === 1 && j - k <= gt) g += sEz }
        else { if (mF === 2 && k - j <= gf) g += 1 - sEz; if (mT === 2 && k - j <= gt) g += sEz }
        tA = ctxA * ef * (1 - GHOST * g);
      }
      tA *= vf;
      let x, y, a;
      if (e === 1) { x = ax; y = top; a = tA }
      else {
        const ry = lineY[wl[j]] - S;
        if (ry > -LH && ry < H) {
          const rx = OX + wx[j];
          x = rx + (ax - rx) * e; y = ry + (top - ry) * e; a = 1 + (tA - 1) * e;
        } else { x = ax; y = top + (ry < 0 ? -48 : 48) * (1 - e); a = tA * e }
      }
      if (a < 0.02 || y < -LH || y > H || x > W || x + w < 0) continue;
      ctx.globalAlpha = a;
      ctx.fillText(strs[str[j]], x, y + BASE);
    }
  }
  ctx.font = SMALL;
  ctx.textAlign = 'left';
  let iTop = 0;
  for (let i = 1; i < ng; i++) if (gTop[i] < gTop[iTop]) iTop = i;
  for (let i = 0; i < ng; i++) {
    const r = gRow[i], top = gTop[i], a = gA[i];
    if (bookA > 0 && st.chapStart[r]) {
      ctx.globalAlpha = 0.5 * a * bookA;
      ctx.fillText(D.chapShort[D.pChap[D.para[st.occ[r]]]], GX, top + BASE - 1);
    }
    for (let side = 0; side < 2; side++) {
      const ba = side ? sEz : 1 - sEz;
      if (ba <= 0) continue;
      const m = side ? mT : mF;
      if (m === 0) continue;
      const h = st.head[m][r];
      if (h !== r && i !== iTop) continue;
      const cs = st.cnt[m][h];
      if (cs === '') continue;
      const last = st.blockEnd[m][h];
      const hTop = st.Y0 + (slF[h] + (slT[h] - slF[h]) * sEz - pEff) * ROW;
      const bot = st.Y0 + (slF[last] + (slT[last] - slF[last]) * sEz - pEff) * ROW + ROW;
      const y0 = Math.max(hTop + 8, 0), y1 = Math.min(bot - 8, H - 40);
      ctx.globalAlpha = 0.55 * ba * (h === r ? gA[i] : gE);
      ctx.fillText(cs, GX + 10, Math.max(top, hTop, 0) + BASE - 1);
      ctx.globalAlpha = 0.28 * ba * gE;
      if (y1 > y0) ctx.fillRect(GX, y0, 1, y1 - y0);
    }
  }
  const tx = W - 30, ty0 = 56, th = H - 112;
  ctx.globalAlpha = 0.12 * gE;
  ctx.fillRect(tx, ty0, 1, th);
  ctx.globalAlpha = 0.3 * gE;
  ctx.beginPath();
  for (let r = 0; r < st.n; r++) ctx.rect(tx - 3, ty0 + (st.occ[r] / D.N) * th, 7, 1);
  ctx.fill();
  const fr = st.rowAt[mT][Math.max(0, Math.min(st.n - 1, Math.round(sorting ? st.pB : st.pT)))];
  ctx.globalAlpha = gE;
  ctx.fillStyle = ACC;
  ctx.fillRect(tx - 7, ty0 + (st.occ[fr] / D.N) * th - 1, 15, 2);
  ctx.fillStyle = INK;
  ctx.font = FONT;
}

const LEGEND_READ = 'click a word or ↵: fan out its lines · arrows move · 1 2 3 text';
const LEGEND_STACK = 'j k move · s / S sort by next / previous word · ↵ read there · esc back';

function draw(now) {
  const t0 = performance.now();
  ctx.globalAlpha = 1;
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = INK;
  ctx.font = FONT;
  ctx.textAlign = 'left';
  if (phase === 'read') drawReading(1, false);
  else {
    let ra = 0;
    if (phase === 'open') ra = 1 - ease(clamp01((now - st.t0) / (TD * 0.6)));
    else if (phase === 'close') ra = ease(clamp01((now - st.t0 - TD * 0.5) / (TD * 0.5 + STAG_MAX * STAG)));
    if (ra > 0.01) drawReading(ra, true);
    drawStack(now);
  }
  ctx.font = SMALL;
  ctx.globalAlpha = 0.38;
  ctx.fillText(phase === 'read' ? LEGEND_READ : LEGEND_STACK, 24, H - 20);
  ctx.font = FONT;
  TIMES[nTimes++ & 8191] = performance.now() - t0;
}

let last = 0;
let demoT0 = -1, demoI = 0;
const DEMO_EV = [[400, 'fan'], [1500, 'j'], [1800, 'j'], [2300, 's'], [3500, 'j'], [3750, 'j'], [4000, 'j'], [4700, 'S'], [6100, 'Enter']];

function step(now) {
  const dt = Math.min(50, Math.max(0, now - last));
  last = now;
  if (demoT0 >= 0) {
    while (demoI < DEMO_EV.length && now - demoT0 >= DEMO_EV[demoI][0]) {
      const ev = DEMO_EV[demoI++][1];
      if (ev === 'fan') fanOut(cursor); else onKey(ev, ev === 'S');
    }
  }
  let anim = false;
  if (phase === 'read' && S !== St) {
    S += (St - S) * (1 - Math.exp(-dt / 70));
    if (Math.abs(St - S) < 0.25) S = St;
    anim = true;
  }
  if (phase === 'open' || phase === 'close') {
    anim = true;
    if (now - st.t0 >= TD + STAG_MAX * STAG) { if (phase === 'open') phase = 'stack'; else endFold() }
  }
  if (phase === 'stack') {
    if (st.sortT0 >= 0) {
      anim = true;
      if (now - st.sortT0 >= SORT_D) { st.mode = st.sortTo; st.p = st.pT = st.pB; st.sortT0 = -1 }
    } else {
      if (now - lastWheel > 160 && st.pT !== Math.round(st.pT)) st.pT = Math.round(st.pT);
      if (st.p !== st.pT) {
        st.p += (st.pT - st.p) * (1 - Math.exp(-dt / 65));
        if (Math.abs(st.pT - st.p) < 0.002) st.p = st.pT;
        anim = true;
      }
    }
  }
  if (anim || dirty) { dirty = false; return true }
  return false;
}

function tick() {
  requestAnimationFrame(tick);
  const now = performance.now();
  if (step(now) && D) draw(now);
}

async function load(name) {
  if (!TEXTS.includes(name)) name = 'darwin-origin';
  textName = name;
  if (!cache.has(name)) {
    const raw = await (await fetch('../texts/' + name + '.txt')).text();
    cache.set(name, parse(raw));
  }
  if (phase !== 'read' && D) endFold();
  D = cache.get(name);
  measure(D);
  layout(D, M);
  const [w0, near] = DEMO[name];
  const word = q.get('word') || w0;
  const kid = D.keyId.get(word.toLowerCase()) || 0;
  let from = 0;
  const p = D.paraText.findIndex(t => t.includes(near));
  if (p >= 0) from = D.pS[p];
  let c = -1;
  for (let j = from; j < D.N && c < 0; j++) if (D.key[j] === kid) c = j;
  for (let j = 0; j < D.N && c < 0; j++) if (D.key[j] === kid) c = j;
  cursor = c >= 0 ? c : D.pS[Math.min(D.pS.length - 1, 40)];
  hover = -1;
  phase = 'read';
  S = St = centerS(D.wl[cursor]);
  dirty = true;
}

resize();
window.__lab = {
  times: () => Array.from(TIMES.subarray(0, Math.min(nTimes, 8192))),
  reset: () => { nTimes = 0 },
  state: () => ({ phase, n: st.n, mode: st.mode, text: textName, word: D && D.keys[D.key[cursor]], N: D && D.N, sents: D && D.sS.length }),
  key: k => onKey(k, k === 'S'),
  fan: () => fanOut(cursor),
  word: w => { const kid = D.keyId.get(w) || 0; const mid = D.N >> 2; let c = -1; for (let j = mid; j < D.N && c < 0; j++) if (D.key[j] === kid) c = j; for (let j = 0; j < D.N && c < 0; j++) if (D.key[j] === kid) c = j; if (c >= 0) { cursor = c; S = St = centerS(D.wl[c]); dirty = true } return c },
  top: (m, n = 8) => {
    const out = [];
    for (let r = 0; r < st.n; r++) if (st.block[m][r] > 1) out.push([st.block[m][r], (m === 1 ? seqFollow : seqPrev)(st.occ[r]).slice(0, 2).join(' ')]);
    return { n: st.n, blocks: out.length, inBlocks: out.reduce((a, b) => a + b[0], 0), top: out.sort((a, b) => b[0] - a[0]).slice(0, n) };
  },
  seek: ms => { while (vt < ms) { vt = Math.min(ms, vt + 1000 / 60); step(vt) } draw(vt) },
  ready: null,
};
window.__lab.ready = load(q.get('text') || 'darwin-origin').then(() => {
  if (q.has('demo')) { demoT0 = T(); demoI = 0 }
  if (virtual) { last = 0; window.__lab.seek(q.has('frame') ? +q.get('frame') * 1000 / 30 : 0) }
  else requestAnimationFrame(tick);
});
