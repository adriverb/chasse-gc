/* Chasse GC — application personnelle de cartographie et tableau de chasse.
   Toutes les données restent sur l'appareil (IndexedDB). Aucune synchronisation. */
'use strict';
const APP_VERSION = '1.2.0';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid = (p = 'id') => p + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const fmt1 = v => (Math.round(v * 10) / 10).toLocaleString('fr-BE');
const todayStr = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const nowTime = () => { const d = new Date(); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
const frDate = s => { if (!s) return ''; const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('fr-BE', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }); };
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

/* ---------- Stockage local (IndexedDB) ---------- */
const DB = {
  db: null,
  open() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('chasse-gc', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => { const db = r.result; db.onclose = () => { if (this.db === db) this.db = null; }; db.onversionchange = () => { db.close(); if (this.db === db) this.db = null; }; this.db = db; res(); };
      r.onerror = () => rej(r.error);
      r.onblocked = () => rej(new Error('Base bloquée'));
    });
  },
  /* Safari ferme parfois la connexion (arrière-plan, mise en veille) : on rouvre et on réessaie */
  async tx(fn, tries = 3) {
    for (let i = 0; i < tries; i++) {
      try { if (!this.db) await this.open(); return await fn(this.db); }
      catch (e) { const closing = e && (e.name === 'InvalidStateError' || /closing|closed/i.test(e.message || '')); if (!closing || i === tries - 1) throw e; try { this.db && this.db.close(); } catch (x) {} this.db = null; await new Promise(r => setTimeout(r, 150 * (i + 1))); }
    }
  },
  get(k) {
    return this.tx(db => new Promise((res, rej) => {
      const t = db.transaction('kv').objectStore('kv').get(k);
      t.onsuccess = () => res(t.result); t.onerror = () => rej(t.error);
    }));
  },
  set(k, v) {
    return this.tx(db => new Promise((res, rej) => {
      const tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').put(v, k);
      tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error || new Error('closing'));
    }));
  }
};
const COLLS = ['maps', 'markers', 'enceintes', 'hunters', 'days', 'settings', 'contacts'];
const S = { maps: [], markers: [], enceintes: [], hunters: [], days: [], contacts: [], settings: {} };
const dirty = new Set();
let saveErrShown = false;
const flush = debounce(async () => {
  const keys = [...dirty]; dirty.clear();
  try { for (const k of keys) await DB.set(k, S[k]); saveErrShown = false; }
  catch (e) { keys.forEach(k => dirty.add(k)); setTimeout(() => flush(), 2000); if (saveErrShown) return; saveErrShown = true; dialog({ title: 'Enregistrement impossible', html: `<p>L'appareil a refusé d'enregistrer les données (${esc(e.message || e)}). Libérez de l'espace puis réessayez, et exportez une sauvegarde.</p>`, ok: 'OK' }); }
}, 300);
function save(...keys) { keys.forEach(k => dirty.add(k)); flush(); if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); }
async function loadAll() { for (const k of COLLS) { const v = await DB.get(k); if (v !== undefined) S[k] = v; } }

/* ---------- Petites aides d'interface ---------- */
let toastT;
function toast(msg, ms = 2600) { const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.add('hidden'), ms); }

function dialog({ title, html = '', ok = 'OK', cancel = null, danger = false, onOpen = null, extra = [] }) {
  return new Promise(res => {
    const w = $('#dlgWrap'), d = $('#dlg');
    d.innerHTML = `<h3>${esc(title)}</h3><div class="dbody">${html}</div><div class="acts">${cancel ? `<button class="btn alt" data-r="0">${esc(cancel)}</button>` : ''}${extra.map((x, i) => `<button class="btn alt" data-r="x${i}">${esc(x)}</button>`).join('')}<button class="btn ${danger ? 'danger' : ''}" data-r="1">${esc(ok)}</button></div>`;
    w.classList.remove('hidden');
    if (onOpen) onOpen(d);
    d.querySelectorAll('[data-r]').forEach(b => b.onclick = () => {
      const r = b.dataset.r; const vals = {};
      d.querySelectorAll('[name]').forEach(i => vals[i.name] = i.type === 'checkbox' ? i.checked : i.value);
      w.classList.add('hidden'); d.innerHTML = '';
      res(r === '1' ? (Object.keys(vals).length ? vals : true) : r.startsWith('x') ? r : false);
    });
  });
}
const confirmDlg = (title, text, ok = 'Supprimer') => dialog({ title, html: `<p>${esc(text)}</p>`, ok, cancel: 'Annuler', danger: true });

/* Panneau du bas */
const Sheet = {
  cur: null, onClose: null,
  open(title, html, { tall = false, onClose = null, id = null } = {}) {
    if (this.onClose) { const f = this.onClose; this.onClose = null; f(); }
    const s = $('#sheet'); $('#sheetTitle').textContent = title; $('#sheetBody').innerHTML = html;
    s.classList.remove('hidden', 'mini'); s.classList.toggle('tall', tall); $('#sheetBody').scrollTop = 0;
    this.cur = id; this.onClose = onClose;
    return $('#sheetBody');
  },
  close() { $('#sheet').classList.add('hidden'); this.cur = null; if (this.onClose) { const f = this.onClose; this.onClose = null; f(); } setTab('map'); },
  body() { return $('#sheetBody'); }
};

/* Enregistrer / partager un fichier (iPhone : feuille de partage → Fichiers, AirDrop, WhatsApp…) */
async function saveFile(blob, name) {
  try {
    const file = new File([blob], name, { type: blob.type || 'application/octet-stream' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: name }); return true; }
  } catch (e) { if (e && e.name === 'AbortError') return false; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000); return true;
}
function pickFile(accept) {
  return new Promise(res => {
    const i = $('#fileIn'); i.value = ''; i.accept = accept || '';
    i.onchange = () => res(i.files && i.files[0] ? i.files[0] : null);
    i.click();
  });
}
const readAsDataURL = f => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(f); });
const readAsText = f => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsText(f); });
const readAsBuf = f => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsArrayBuffer(f); });
const loadImg = src => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Image illisible')); i.src = src; });

/* ---------- Coordonnées ---------- */
const R_EARTH = 6371008.8;
const toRad = d => d * Math.PI / 180, toDeg = r => r * 180 / Math.PI;
function distM(a, b) {
  const dLat = toRad(b.lat - a.lat), dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R_EARTH * Math.asin(Math.sqrt(h));
}
function bearing(a, b) {
  const y = Math.sin(toRad(b.lng - a.lng)) * Math.cos(toRad(b.lat));
  const x = Math.cos(toRad(a.lat)) * Math.sin(toRad(b.lat)) - Math.sin(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.cos(toRad(b.lng - a.lng));
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}
function dest(p, brg, d) {
  const dr = d / R_EARTH, b = toRad(brg), la = toRad(p.lat), lo = toRad(p.lng);
  const la2 = Math.asin(Math.sin(la) * Math.cos(dr) + Math.cos(la) * Math.sin(dr) * Math.cos(b));
  const lo2 = lo + Math.atan2(Math.sin(b) * Math.sin(dr) * Math.cos(la), Math.cos(dr) - Math.sin(la) * Math.sin(la2));
  return { lat: toDeg(la2), lng: toDeg(lo2) };
}
const fmtDist = m => m < 1000 ? Math.round(m) + ' m' : fmt1(m / 1000) + ' km';
const fmtLL = (lat, lng) => lat.toFixed(6) + ', ' + lng.toFixed(6);
function toDMS(v, pos, neg) { const s = v >= 0 ? pos : neg; v = Math.abs(v); const d = Math.floor(v), mf = (v - d) * 60, m = Math.floor(mf), sec = (mf - m) * 60; return `${d}°${String(m).padStart(2, '0')}'${sec.toFixed(1).padStart(4, '0')}"${s}`; }
const CARD = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
const cardinal = b => CARD[Math.round(b / 45) % 8];

/* Accepte : "50.2345, 5.1234" · "50,2345 5,1234" · DMS · liens Google/Apple Maps · geo: */
function parseCoords(txt) {
  if (!txt) return null; let s = String(txt).trim();
  try { s = decodeURIComponent(s); } catch (e) {}
  const pats = [/@(-?\d+\.\d+),(-?\d+\.\d+)/, /[?&](?:q|ll|sll|daddr|query|center)=(-?\d+\.\d+),\s*(-?\d+\.\d+)/, /!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/, /geo:(-?\d+\.\d+),(-?\d+\.\d+)/];
  for (const p of pats) { const m = s.match(p); if (m) return check(+m[1], +m[2]); }
  const dms = /(\d+)[°º]\s*(\d+)['’′]\s*([\d.,]+)?["”″]?\s*([NS])[\s,]+(\d+)[°º]\s*(\d+)['’′]\s*([\d.,]+)?["”″]?\s*([EOW])/i.exec(s);
  if (dms) {
    const a = (+dms[1] + +dms[2] / 60 + (+(dms[3] || '0').replace(',', '.')) / 3600) * (/s/i.test(dms[4]) ? -1 : 1);
    const b = (+dms[5] + +dms[6] / 60 + (+(dms[7] || '0').replace(',', '.')) / 3600) * (/[wo]/i.test(dms[8]) ? -1 : 1);
    return check(a, b);
  }
  const m = s.replace(/\s+/g, ' ').match(/(-?\d{1,2}[.,]\d+)[\s;,]+\s*(-?\d{1,3}[.,]\d+)/);
  if (m) return check(+m[1].replace(',', '.'), +m[2].replace(',', '.'));
  return null;
  function check(lat, lng) { if (!isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null; return { lat, lng }; }
}
/* ---------- Géoréférencement : transformations image → carte ---------- */
const PROJ = L.CRS.EPSG3857;
const proj = (lat, lng) => { const p = PROJ.project(L.latLng(lat, lng)); return [p.x, p.y]; };
const unproj = (x, y) => PROJ.unproject(L.point(x, y));

function solve(A, b) { // Gauss avec pivot partiel
  const n = b.length; const M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  return M.map((r, i) => r[n] / r[i]);
}
const mul3 = (A, B) => A.map((r, i) => [0, 1, 2].map(j => r[0] * B[0][j] + r[1] * B[1][j] + r[2] * B[2][j]));
function inv3(m) {
  const [a, b, c] = m[0], [d, e, f] = m[1], [g, h, i] = m[2];
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g, det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-18) return null;
  return [[A / det, -(b * i - c * h) / det, (b * f - c * e) / det], [B / det, (a * i - c * g) / det, -(a * f - c * d) / det], [C / det, -(a * h - b * g) / det, (a * e - b * d) / det]];
}
const applyH = (H, x, y) => { const w = H[2][0] * x + H[2][1] * y + H[2][2]; return [(H[0][0] * x + H[0][1] * y + H[0][2]) / w, (H[1][0] * x + H[1][1] * y + H[1][2]) / w]; };
function normT(pts) {
  const n = pts.length, mx = pts.reduce((s, p) => s + p[0], 0) / n, my = pts.reduce((s, p) => s + p[1], 0) / n;
  const sd = Math.sqrt(pts.reduce((s, p) => s + (p[0] - mx) ** 2 + (p[1] - my) ** 2, 0) / (2 * n)) || 1;
  return [[1 / sd, 0, -mx / sd], [0, 1 / sd, -my / sd], [0, 0, 1]];
}
/* src : points image [x,y] ; dst : mètres Web-Mercator [X,Y] */
function fitH(src, dst, type) {
  const n = src.length; if (n < 3 || (type === 'projective' && n < 4)) return null;
  const Ts = normT(src), Td = normT(dst);
  const s = src.map(p => applyH(Ts, p[0], p[1])), d = dst.map(p => applyH(Td, p[0], p[1]));
  let Hn;
  if (type === 'projective') {
    const A = Array.from({ length: 8 }, () => Array(8).fill(0)), b = Array(8).fill(0);
    const add = (row, v) => { for (let i = 0; i < 8; i++) { b[i] += row[i] * v; for (let j = 0; j < 8; j++) A[i][j] += row[i] * row[j]; } };
    for (let k = 0; k < n; k++) { const [x, y] = s[k], [X, Y] = d[k]; add([x, y, 1, 0, 0, 0, -x * X, -y * X], X); add([0, 0, 0, x, y, 1, -x * Y, -y * Y], Y); }
    const h = solve(A, b); if (!h) return null;
    Hn = [[h[0], h[1], h[2]], [h[3], h[4], h[5]], [h[6], h[7], 1]];
  } else {
    const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], bx = [0, 0, 0], by = [0, 0, 0];
    for (let k = 0; k < n; k++) { const r = [s[k][0], s[k][1], 1]; for (let i = 0; i < 3; i++) { bx[i] += r[i] * d[k][0]; by[i] += r[i] * d[k][1]; for (let j = 0; j < 3; j++) A[i][j] += r[i] * r[j]; } }
    const px = solve(A, bx), py = solve(A, by); if (!px || !py) return null;
    Hn = [px, py, [0, 0, 1]];
  }
  const Tdi = inv3(Td); if (!Tdi) return null;
  return mul3(mul3(Tdi, Hn), Ts);
}
/* Calibration complète : transformation + écarts (en mètres au sol) */
function calibrate(mapObj) {
  const cps = (mapObj.cps || []).filter(p => isFinite(p.lat) && isFinite(p.px));
  const type = mapObj.transform === 'projective' && cps.length >= 5 ? 'projective' : 'affine';
  const src = cps.map(p => [p.px, p.py]), dst = cps.map(p => proj(p.lat, p.lng));
  const H = fitH(src, dst, type);
  const out = { type, n: cps.length, H: null, Hinv: null, resid: [], rms: null, loo: null, check: null, spread: 0 };
  if (!H) return out;
  out.H = H; out.Hinv = inv3(H);
  const k = Math.cos(toRad(cps.reduce((s, p) => s + p.lat, 0) / cps.length)); // m Mercator → m sol
  out.resid = cps.map((p, i) => { const q = applyH(H, src[i][0], src[i][1]); return Math.hypot(q[0] - dst[i][0], q[1] - dst[i][1]) * k; });
  out.rms = Math.sqrt(out.resid.reduce((s, v) => s + v * v, 0) / cps.length);
  const minN = type === 'projective' ? 6 : 4;
  if (cps.length >= minN) { // validation croisée : chaque point prédit par les autres
    const e = cps.map((p, i) => { const H2 = fitH(src.filter((_, j) => j !== i), dst.filter((_, j) => j !== i), type); if (!H2) return NaN; const q = applyH(H2, src[i][0], src[i][1]); return Math.hypot(q[0] - dst[i][0], q[1] - dst[i][1]) * k; }).filter(isFinite);
    if (e.length) out.loo = Math.sqrt(e.reduce((s, v) => s + v * v, 0) / e.length);
  }
  const chk = (mapObj.checks || []).filter(p => isFinite(p.lat));
  if (chk.length) { const e = chk.map(p => { const q = applyH(H, p.px, p.py), d = proj(p.lat, p.lng); return Math.hypot(q[0] - d[0], q[1] - d[1]) * k; }); out.check = { n: e.length, rms: Math.sqrt(e.reduce((s, v) => s + v * v, 0) / e.length), max: Math.max(...e) }; }
  // répartition : aire de l'enveloppe convexe / aire de l'image
  if (cps.length >= 3 && mapObj.w) out.spread = hullArea(src) / (mapObj.w * mapObj.h);
  return out;
}
function hullArea(pts) {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]); if (p.length < 3) return 0;
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (const q of p.reverse()) { while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  const h = lo.slice(0, -1).concat(up.slice(0, -1)); let a = 0;
  for (let i = 0; i < h.length; i++) { const [x1, y1] = h[i], [x2, y2] = h[(i + 1) % h.length]; a += x1 * y2 - x2 * y1; }
  return Math.abs(a) / 2;
}
const CAL = new Map(); // id → résultat calibrate()
function calOf(m) { if (!CAL.has(m.id)) CAL.set(m.id, calibrate(m)); return CAL.get(m.id); }
function recal(m) { CAL.delete(m.id); return calOf(m); }
function imgToLL(m, x, y) { const c = calOf(m); if (!c.H) return null; const q = applyH(c.H, x, y); return unproj(q[0], q[1]); }
function llToImg(m, lat, lng) { const c = calOf(m); if (!c.Hinv) return null; const d = proj(lat, lng); return applyH(c.Hinv, d[0], d[1]); }
function mapStatus(m) {
  const c = calOf(m);
  if (!c.H) return { cls: 'bad', txt: 'Non calée' };
  if (m.status === 'verifiee') return { cls: 'ok', txt: 'Calibration vérifiée' };
  return { cls: 'warn', txt: 'Calibration à vérifier' };
}
function mapAccuracyTxt(m) {
  const c = calOf(m); if (!c.H) return '';
  const v = c.check ? c.check.rms : c.loo; if (v == null) return 'écart non mesurable (pas assez de points)';
  return '±' + fmt1(v) + ' m (alignement carte)';
}

/* Matrice CSS (homographie) envoyant le rectangle image w×h sur 4 points écran */
function quadMatrix(w, h, q) {
  const src = [[0, 0], [w, 0], [w, h], [0, h]];
  const A = [], b = [];
  for (let i = 0; i < 4; i++) { const [x, y] = src[i], [X, Y] = q[i]; A.push([x, y, 1, 0, 0, 0, -x * X, -y * X]); b.push(X); A.push([0, 0, 0, x, y, 1, -x * Y, -y * Y]); b.push(Y); }
  const h8 = solve(A, b); if (!h8) return null;
  const [a, b1, c, d, e, f, g, hh] = h8;
  return `matrix3d(${a},${d},0,${g},${b1},${e},0,${hh},0,0,1,0,${c},${f},0,1)`;
}

/* Calque Leaflet : image calée, affichée à sa vraie position */
const CalImage = L.Layer.extend({
  initialize(m) { this.m = m; },
  onAdd(map) {
    this._map = map; const img = this._img = document.createElement('img');
    img.className = 'calimg leaflet-zoom-animated'; img.decoding = 'async'; img.draggable = false;
    img.src = this.m.img; img.style.width = this.m.w + 'px'; img.style.height = this.m.h + 'px';
    img.style.opacity = this.m.opacity ?? 0.85;
    (map.getPane('calmaps') || map.getPane('overlayPane')).appendChild(img);
    map.on('zoom viewreset', this._reset, this); map.on('zoomanim', this._anim, this);
    this._reset();
  },
  onRemove(map) { this._img.remove(); map.off('zoom viewreset', this._reset, this); map.off('zoomanim', this._anim, this); },
  setOpacity(o) { if (this._img) this._img.style.opacity = o; },
  _corners(fn) {
    const m = this.m, c = calOf(m); if (!c.H) return null;
    return [[0, 0], [m.w, 0], [m.w, m.h], [0, m.h]].map(([x, y]) => { const q = applyH(c.H, x, y); const p = fn(unproj(q[0], q[1])); return [p.x, p.y]; });
  },
  _apply(q) { if (!q) { this._img.style.display = 'none'; return; } const t = quadMatrix(this.m.w, this.m.h, q); if (t) { this._img.style.display = ''; this._img.style.transform = t; } },
  _reset() { this._apply(this._corners(ll => this._map.latLngToLayerPoint(ll))); },
  _anim(e) { this._apply(this._corners(ll => this._map._latLngToNewLayerPoint(ll, e.zoom, e.center))); },
  boundsLL() { const m = this.m; const c = calOf(m); if (!c.H) return null; return L.latLngBounds([[0, 0], [m.w, 0], [m.w, m.h], [0, m.h]].map(([x, y]) => imgToLL(m, x, y))); }
});
/* ---------- Carte et fonds ---------- */
let map;
const SPW = 'https://geoservices.wallonie.be/arcgis/rest/services/';
const HALF = 20037508.342789244;
function arcgisUrl(svc, fmt) {
  return (c) => { const size = 2 * HALF / 2 ** c.z, x0 = -HALF + c.x * size, y1 = HALF - c.y * size; const bb = [x0, y1 - size, x0 + size, y1].map(v => v.toFixed(2)).join(','); return `${SPW}${svc}/MapServer/export?bbox=${bb}&bboxSR=3857&imageSR=3857&size=256,256&format=${fmt}&transparent=false&f=image`; };
}
const ArcTiles = L.TileLayer.extend({ initialize(fn, o) { this._fn = fn; L.TileLayer.prototype.initialize.call(this, '', o); }, getTileUrl(c) { return this._fn({ x: c.x, y: c.y, z: this._getZoomForUrl() }); } });
const BASES = {
  topo: { name: 'Topo IGN (Géoportail)', make: () => L.tileLayer('https://cartoweb.wmts.ngi.be/1.0.0/topo/default/3857/{z}/{y}/{x}.png', { maxNativeZoom: 17, maxZoom: 20, crossOrigin: true, attribution: '© IGN-NGI CartoWeb' }), url: c => `https://cartoweb.wmts.ngi.be/1.0.0/topo/default/3857/${c.z}/${c.y}/${c.x}.png`, maxZ: 17, offline: true },
  ortho: { name: 'Photo aérienne Wallonie', make: () => new ArcTiles(arcgisUrl('IMAGERIE/ORTHO_LAST', 'jpg'), { maxNativeZoom: 19, maxZoom: 20, crossOrigin: true, attribution: '© SPW Géoportail Wallonie' }), url: arcgisUrl('IMAGERIE/ORTHO_LAST', 'jpg'), maxZ: 19, offline: true },
  fdc: { name: 'Fond SPW (Géoportail)', make: () => new ArcTiles(arcgisUrl('DONNEES_BASE/FDC_SPW', 'png'), { maxNativeZoom: 19, maxZoom: 20, crossOrigin: true, attribution: '© SPW Géoportail Wallonie' }), url: arcgisUrl('DONNEES_BASE/FDC_SPW', 'png'), maxZ: 19, offline: true },
  osm: { name: 'OpenStreetMap', make: () => L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxNativeZoom: 19, maxZoom: 20, crossOrigin: true, attribution: '© OpenStreetMap' }), maxZ: 19, offline: false }
};
let baseLayer = null, baseKey = null;
function setBase(k) {
  if (!BASES[k]) k = 'topo';
  if (baseLayer) map.removeLayer(baseLayer);
  baseLayer = BASES[k].make().addTo(map); baseKey = k; S.settings.base = k; save('settings');
}
const L_ = {}; // groupes de calques
const calLayers = new Map();

function initMap() {
  map = L.map('map', { zoomControl: false, attributionControl: true, tap: false, maxZoom: 20, minZoom: 7, zoomSnap: 0.5, wheelPxPerZoomLevel: 90, inertia: true });
  map.attributionControl.setPrefix(false);
  map.createPane('calmaps').style.zIndex = 350;
  map.createPane('zones').style.zIndex = 380;
  map.createPane('safety').style.zIndex = 590;
  map.createPane('me').style.zIndex = 700;
  setBase(S.settings.base || 'ortho');
  L_.enc = L.layerGroup().addTo(map);
  L_.postes = L.layerGroup().addTo(map);
  L_.markers = L.layerGroup().addTo(map);
  L_.shots = L.layerGroup().addTo(map);
  L_.safety = L.layerGroup().addTo(map);
  L_.me = L.layerGroup().addTo(map);
  const v = S.settings.view;
  if (v) map.setView([v.lat, v.lng], v.z); else map.setView([50.235, 5.13], 13);
  map.on('moveend', debounce(() => { const c = map.getCenter(); S.settings.view = { lat: c.lat, lng: c.lng, z: map.getZoom() }; save('settings'); }, 800));
  map.on('zoomend', () => { refreshPostes(); fadeCal(); });
  initLongPress();
  map.on('click', e => { if (pickMode) { const f = pickMode; pickMode = null; $('#map').style.cursor = ''; f(e.latlng); } });
}
let pickMode = null; // fonction appelée par le prochain toucher sur la carte
function pickOnMap(msg) {
  return new Promise(res => { toast(msg, 4000); pickMode = ll => res(ll); $('#sheet').classList.add('mini'); });
}

/* appui long sur la carte → nouveau repère */
function initLongPress() {
  const el = map.getContainer(); let t = null, sx = 0, sy = 0, fired = false;
  el.addEventListener('touchstart', e => {
    if (e.touches.length !== 1) { clearTimeout(t); return; }
    fired = false; sx = e.touches[0].clientX; sy = e.touches[0].clientY;
    t = setTimeout(() => { fired = true; const r = el.getBoundingClientRect(); const ll = map.containerPointToLatLng([sx - r.left, sy - r.top]); if (navigator.vibrate) navigator.vibrate(30); newMarkerAt(ll); }, 600);
  }, { passive: true });
  el.addEventListener('touchmove', e => { if (Math.hypot(e.touches[0].clientX - sx, e.touches[0].clientY - sy) > 10) clearTimeout(t); }, { passive: true });
  el.addEventListener('touchend', e => { clearTimeout(t); if (fired) e.preventDefault(); });
  map.on('contextmenu', e => newMarkerAt(e.latlng)); // ordinateur : clic droit
}

/* ---------- Cartes importées sur la carte ---------- */
function refreshCalMaps() {
  for (const [id, l] of calLayers) { map.removeLayer(l); }
  calLayers.clear();
  for (const m of S.maps) {
    if (m.hidden || !calOf(m).H) continue;
    const l = new CalImage(m); l.addTo(map); calLayers.set(m.id, l); l.setOpacity(calOpacity(m));
  }
}
function calOpacity(m) { const o = m.opacity ?? .85; const z = map ? map.getZoom() : 0; return S.settings.fadeZoom === false || z < 17 ? o : Math.min(o, z >= 18 ? .25 : .45); }
function fadeCal() { for (const m of S.maps) { const l = calLayers.get(m.id); if (l) l.setOpacity(calOpacity(m)); } }
function setMapOpacity(m, o) { m.opacity = o; const l = calLayers.get(m.id); if (l) l.setOpacity(calOpacity(m)); save('maps'); }

function territoryBounds() {
  let b = null; const ext = x => { if (!x) return; b = b ? b.extend(x) : L.latLngBounds(x, x); };
  for (const m of S.maps) { if (m.hidden) continue; const l = calLayers.get(m.id); if (l) { const bb = l.boundsLL(); if (bb) { ext(bb.getSouthWest()); ext(bb.getNorthEast()); } } }
  for (const e of S.enceintes) for (const p of e.polygon || []) ext(L.latLng(p[0], p[1]));
  if (!b) for (const k of S.markers) ext(L.latLng(k.lat, k.lng));
  return b;
}
function fitAll() { const b = territoryBounds(); if (b) map.fitBounds(b, { padding: [30, 30] }); else toast('Aucun territoire enregistré pour le moment.'); }
/* ---------- Position GPS et orientation ---------- */
const GPS = { watch: null, pos: null, follow: false, state: 'off', err: null, heading: null, headSrc: null, headAcc: null, lastOri: 0 };
let meMarker = null, meCircle = null;

function meIcon() {
  const h = GPS.heading, src = GPS.headSrc;
  let cone = '';
  if (h != null) {
    const w = clamp(GPS.headAcc ? GPS.headAcc * 2 : 40, 30, 90) / 2;
    const p = a => { const r = toRad(a - 90); return [40 + 38 * Math.cos(r), 40 + 38 * Math.sin(r)]; };
    const [x1, y1] = p(h - w), [x2, y2] = p(h + w);
    cone = src === 'compass'
      ? `<path d="M40 40 L${x1} ${y1} A38 38 0 0 1 ${x2} ${y2} Z" fill="url(#cg)" />`
      : `<path d="M40 40 L${x1} ${y1} A38 38 0 0 1 ${x2} ${y2} Z" fill="none" stroke="#1565c0" stroke-width="2.5" stroke-dasharray="5 4"/>`;
  }
  return L.divIcon({ className: 'me', iconSize: [80, 80], iconAnchor: [40, 40], html: `<svg width="80" height="80" viewBox="0 0 80 80"><defs><radialGradient id="cg" cx="40" cy="40" r="38" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#1e88e5" stop-opacity=".75"/><stop offset="1" stop-color="#1e88e5" stop-opacity="0"/></radialGradient></defs>${cone}<circle cx="40" cy="40" r="10" fill="#1e88e5" stroke="#fff" stroke-width="3.5"/></svg>` });
}
function drawMe() {
  if (!GPS.pos) return;
  const ll = [GPS.pos.lat, GPS.pos.lng];
  if (!meMarker) { meMarker = L.marker(ll, { icon: meIcon(), pane: 'me', interactive: false, keyboard: false }).addTo(L_.me); meCircle = L.circle(ll, { radius: GPS.pos.acc, pane: 'me', color: '#1e88e5', weight: 1, fillOpacity: .12, interactive: false }).addTo(L_.me); }
  else { meMarker.setLatLng(ll); meMarker.setIcon(meIcon()); meCircle.setLatLng(ll); meCircle.setRadius(GPS.pos.acc); }
  if (GPS.follow) map.panTo(ll, { animate: true, duration: .4 });
  readout();
}
function readout() {
  const r = $('#readout');
  if (!GPS.pos) { r.classList.add('hidden'); return; }
  const p = GPS.pos;
  const inMap = S.maps.filter(m => !m.hidden && calOf(m).H).find(m => { const q = llToImg(m, p.lat, p.lng); return q && q[0] >= 0 && q[1] >= 0 && q[0] <= m.w && q[1] <= m.h; });
  let head = '';
  if (GPS.heading != null) head = GPS.headSrc === 'compass' ? ` · téléphone vers ${Math.round(GPS.heading)}° ${cardinal(GPS.heading)}` : ` · déplacement vers ${Math.round(GPS.heading)}° ${cardinal(GPS.heading)} (pas l'orientation du téléphone)`;
  r.innerHTML = `<b>${fmtLL(p.lat, p.lng)}</b><div class="sub">GPS du téléphone ±${Math.round(p.acc)} m${head}</div>` +
    (inMap ? `<div class="sub">Sur « ${esc(inMap.name)} » : ${esc(mapAccuracyTxt(inMap))}${inMap.status !== 'verifiee' ? ' – calibration à vérifier' : ''}</div>` : '') +
    (GPS.pos.age > 30000 ? `<div class="sub" style="color:#c62828">Position ancienne (${Math.round(GPS.pos.age / 1000)} s)</div>` : '');
  r.classList.remove('hidden');
}
function locBtn() {
  const b = $('#bLocate'); b.classList.remove('on', 'half', 'warn');
  if (GPS.state === 'on') b.classList.add(GPS.follow ? 'on' : 'half');
  else if (GPS.state === 'error') b.classList.add('warn');
}
function startGPS() {
  if (!('geolocation' in navigator)) { gpsError({ code: 0, message: 'non disponible' }); return; }
  if (GPS.watch != null) return;
  GPS.state = 'wait'; toast('Recherche de la position…');
  GPS.watch = navigator.geolocation.watchPosition(p => {
    const first = !GPS.pos;
    GPS.pos = { lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy, t: p.timestamp, age: Date.now() - p.timestamp };
    GPS.state = 'on'; GPS.err = null;
    // direction de déplacement si pas de boussole récente
    if (p.coords.heading != null && !isNaN(p.coords.heading) && (p.coords.speed || 0) > 0.7 && Date.now() - GPS.lastOri > 3000) { GPS.heading = p.coords.heading; GPS.headSrc = 'course'; GPS.headAcc = null; }
    else if (GPS.headSrc === 'course' && (p.coords.speed || 0) <= 0.7) { GPS.heading = null; GPS.headSrc = null; }
    if (first) { GPS.follow = true; map.setView([GPS.pos.lat, GPS.pos.lng], Math.max(map.getZoom(), 16)); }
    drawMe(); locBtn();
  }, gpsError, { enableHighAccuracy: true, maximumAge: 2000, timeout: 30000 });
}
function gpsError(e) {
  if (e.code === 3 && GPS.pos) return; // délai dépassé mais position connue : on continue
  if (GPS.watch != null) navigator.geolocation.clearWatch(GPS.watch);
  GPS.watch = null; GPS.state = 'error'; GPS.err = e; locBtn();
  const why = e.code === 1 ? `<p>La localisation a été refusée.</p><p>Sur iPhone : <b>Réglages › Confidentialité et sécurité › Service de localisation</b> doit être activé, puis <b>Réglages › Safari › Localisation</b> (ou « Sites web ») sur <b>Demander</b> ou <b>Autoriser</b>. Rouvrez ensuite l'application et touchez « Réessayer ».</p>`
    : e.code === 2 ? '<p>La position est indisponible pour le moment (pas de signal GPS ?). Mettez-vous à découvert et réessayez.</p>'
    : e.code === 3 ? '<p>Le GPS met trop de temps à répondre. Réessayez dans un endroit dégagé.</p>'
    : '<p>La localisation n\'est pas disponible sur cet appareil ou ce navigateur.</p>';
  dialog({ title: 'Position introuvable', html: why + '<p class="small muted">Aucune position fictive n\'est affichée.</p>', ok: 'Réessayer', cancel: 'Fermer' }).then(r => { if (r) startGPS(); });
}
function onLocate() {
  if (GPS.state !== 'on') { startGPS(); return; }
  GPS.follow = !GPS.follow || true;
  map.setView([GPS.pos.lat, GPS.pos.lng], Math.max(map.getZoom(), 16)); locBtn();
}

/* Orientation (boussole) */
const ORI = { on: false, got: false };
async function onCompass() {
  if (ORI.on) { stopCompass(); return; }
  const D = window.DeviceOrientationEvent;
  if (!D) { dialog({ title: 'Orientation indisponible', html: '<p>Ce navigateur ne fournit pas l\'orientation du téléphone. Seule la direction de déplacement (en marchant) pourra être indiquée.</p>' }); return; }
  if (typeof D.requestPermission === 'function') {
    try { const r = await D.requestPermission(); if (r !== 'granted') { dialog({ title: 'Accès refusé', html: '<p>L\'accès aux capteurs d\'orientation a été refusé. Fermez complètement l\'application, rouvrez-la et touchez à nouveau le bouton boussole pour autoriser.</p>' }); return; } }
    catch (e) { dialog({ title: 'Orientation indisponible', html: `<p>${esc(e.message || e)}</p>` }); return; }
  }
  ORI.on = true; ORI.got = false; $('#bCompass').classList.add('on');
  window.addEventListener('deviceorientationabsolute', onOri, true);
  window.addEventListener('deviceorientation', onOri, true);
  if (GPS.state !== 'on') startGPS();
  setTimeout(() => { if (ORI.on && !ORI.got) { stopCompass(); dialog({ title: 'Capteur muet', html: '<p>Le téléphone n\'envoie pas de données d\'orientation (capteur absent ou bloqué). Aucune orientation n\'est affichée ; seule la direction de déplacement apparaîtra quand vous marchez.</p>' }); } }, 3000);
}
function onOri(e) {
  let h = null, acc = null;
  if (typeof e.webkitCompassHeading === 'number' && !isNaN(e.webkitCompassHeading)) { h = e.webkitCompassHeading; acc = e.webkitCompassAccuracy; }
  else if (e.absolute && e.alpha != null) { h = 360 - e.alpha; }
  else return;
  const so = (screen.orientation && screen.orientation.angle) || window.orientation || 0;
  h = (h + so + 360) % 360;
  ORI.got = true; GPS.lastOri = Date.now();
  GPS.heading = h; GPS.headSrc = 'compass'; GPS.headAcc = acc != null && acc >= 0 ? acc : null;
  if (meMarker && (!ORI.t || Date.now() - ORI.t > 120)) { ORI.t = Date.now(); meMarker.setIcon(meIcon()); readoutThrottled(); }
}
const readoutThrottled = debounce(readout, 300);
function stopCompass() {
  ORI.on = false; $('#bCompass').classList.remove('on');
  window.removeEventListener('deviceorientationabsolute', onOri, true); window.removeEventListener('deviceorientation', onOri, true);
  if (GPS.headSrc === 'compass') { GPS.heading = null; GPS.headSrc = null; } if (meMarker) meMarker.setIcon(meIcon()); readout();
}
/* ---------- Repères ---------- */
const TYPES = {
  petit_mirador: { label: 'Petit mirador', svg: `<svg viewBox="0 0 32 40" width="30" height="38"><path d="M16 39 6 14h20z" fill="#fff" opacity=".0"/><rect x="7" y="6" width="18" height="9" rx="1.5" fill="#6d4c2f" stroke="#fff" stroke-width="2"/><path d="M10 15 8 37M22 15l2 22M9 24h14M8.7 31h15" stroke="#6d4c2f" stroke-width="3" fill="none" stroke-linecap="round"/><path d="M10 15 8 37M22 15l2 22" stroke="#fff" stroke-width="1" fill="none" opacity=".6"/></svg>` },
  grand_mirador: { label: 'Grand mirador', svg: `<svg viewBox="0 0 34 44" width="32" height="42"><path d="M5 9 17 2l12 7z" fill="#3e2a17" stroke="#fff" stroke-width="2" stroke-linejoin="round"/><rect x="7" y="9" width="20" height="10" rx="1" fill="#6d4c2f" stroke="#fff" stroke-width="2"/><rect x="11" y="11.5" width="12" height="4" fill="#f3e2c0"/><path d="M10 19 6 42M24 19l4 23M8.5 27h17M7.3 35h19.4" stroke="#6d4c2f" stroke-width="3.2" fill="none" stroke-linecap="round"/></svg>` },
  gagnage: { label: 'Gagnage', svg: `<svg viewBox="0 0 36 36" width="34" height="34"><circle cx="18" cy="18" r="16" fill="#7cb342" stroke="#fff" stroke-width="2.5"/><path d="M9 25c3-1 4-8 4-12M14 26c1-4 1-9 0-14M19 26c0-5 1-9 3-13M24 25c-1-4 1-8 4-10" stroke="#fff" stroke-width="2.4" fill="none" stroke-linecap="round"/><path d="M7 26h22" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/></svg>` },
  autre: { label: 'Autre repère', svg: `<svg viewBox="0 0 30 40" width="28" height="38"><path d="M15 39S3 24 3 14a12 12 0 0 1 24 0c0 10-12 25-12 25z" fill="#e0601f" stroke="#fff" stroke-width="2.5"/><circle cx="15" cy="14" r="5" fill="#fff"/></svg>` },
  parking: { label: 'Parking', svg: `<svg viewBox="0 0 30 30" width="26" height="26"><rect x="2" y="2" width="26" height="26" rx="6" fill="#1d2318" stroke="#fff" stroke-width="2.5"/><path d="M11 22V8h5a4.2 4.2 0 0 1 0 8.4h-5" stroke="#fff" stroke-width="3" fill="none" stroke-linejoin="round"/></svg>` },
  chalet: { label: 'Chalet', svg: `<svg viewBox="0 0 34 32" width="32" height="30"><path d="M3 15 17 3l14 12" fill="none" stroke="#fff" stroke-width="5" stroke-linejoin="round"/><path d="M3 15 17 3l14 12" fill="none" stroke="#e0601f" stroke-width="3" stroke-linejoin="round"/><path d="M7 14v15h20V14L17 6z" fill="#e0601f" stroke="#fff" stroke-width="2"/><rect x="14" y="19" width="6" height="10" fill="#fff"/></svg>` },
  pointA: { label: 'Poste archer (arc)', svg: null },
  poste: { label: 'Poste', svg: null },
};
const USER_TYPES = ['petit_mirador', 'grand_mirador', 'gagnage', 'autre'];
function iconFor(k, sel = false) {
  if (k.type === 'poste') {
    const e = encByKey(k.enc); const c = e ? e.color : '#555'; const light = luminance(c) > .6;
    const big = map && map.getZoom() >= 16;
    const s = big ? 24 : 18;
    return L.divIcon({ className: 'mk', iconSize: [s, s], iconAnchor: [s / 2, s / 2], html: `<div class="pst ${light ? 'dark' : ''} ${sel ? 'sel' : ''}" style="background:${c};width:${s}px;height:${s}px;font-size:${big ? 11 : 9}px">${esc(k.num)}</div>` });
  }
  if (k.type === 'pointA') {
    const e = encByKey(k.enc); const c = e ? e.color : '#555';
    return L.divIcon({ className: 'mk', iconSize: [30, 30], iconAnchor: [15, 15], html: `<svg viewBox="0 0 30 30" width="28" height="28"><path d="M15 2 28 15 15 28 2 15z" fill="${c}" stroke="#fff" stroke-width="2.5"/><text x="15" y="19.5" text-anchor="middle" font-size="11" font-weight="800" fill="${luminance(c) > .55 ? '#1d2318' : '#fff'}">${esc(k.num)}</text></svg>` });
  }
  const t = TYPES[k.type] || TYPES.autre;
  const m = /width="(\d+)" height="(\d+)"/.exec(t.svg); const w = +m[1], h = +m[2];
  const pinBottom = ['autre', 'petit_mirador', 'grand_mirador'].includes(k.type);
  return L.divIcon({ className: 'mk', iconSize: [w, h], iconAnchor: [w / 2, pinBottom ? h - 1 : h / 2], html: t.svg });
}
function luminance(hex) { const v = parseInt(hex.slice(1), 16); const r = v >> 16 & 255, g = v >> 8 & 255, b = v & 255; return (0.299 * r + 0.587 * g + 0.114 * b) / 255; }
const encByKey = k => S.enceintes.find(e => e.key === k);
const typeLabel = k => k.type === 'autre' && k.custom ? k.custom : (TYPES[k.type] || TYPES.autre).label;

const mkLayers = new Map();
function refreshMarkers() {
  L_.markers.clearLayers(); L_.postes.clearLayers(); mkLayers.clear();
  for (const k of S.markers) {
    const grp = (k.type === 'poste' || k.type === 'pointA' || k.type === 'parking') ? L_.postes : L_.markers;
    const mk = L.marker([k.lat, k.lng], { icon: iconFor(k, k.id === selId), title: k.name, riseOnHover: true, zIndexOffset: k.type === 'poste' ? 0 : 500 });
    mk.on('click', () => openMarker(k.id)); mk.addTo(grp); mkLayers.set(k.id, mk);
  }
  refreshPostes();
}
let lastBig = null;
function refreshPostes() {
  const z = map.getZoom(), show = z >= 14 && S.settings.showPostes !== false;
  if (show && !map.hasLayer(L_.postes)) map.addLayer(L_.postes);
  if (!show && map.hasLayer(L_.postes)) map.removeLayer(L_.postes);
  const big = z >= 16;
  if (big !== lastBig) { lastBig = big; for (const k of S.markers) if (k.type === 'poste') { const l = mkLayers.get(k.id); if (l) l.setIcon(iconFor(k, k.id === selId)); } }
}
let selId = null;
function selectMarker(id) {
  const prev = selId; selId = id;
  for (const i of [prev, id]) { const k = S.markers.find(x => x.id === i), l = mkLayers.get(i); if (k && l) l.setIcon(iconFor(k, i === selId)); }
}

async function newMarkerAt(ll, preset = {}) {
  const d = S.days.find(x => x.date === todayStr());
  if (d && d.battues.length && Object.keys(d.assign || {}).length && !preset.type) {
    const r = await dialog({ title: 'Ici :', html: `<p class="small muted">${fmtLL(ll.lat, ll.lng)}</p>`, ok: 'Animal tombé / tiré ici', cancel: 'Annuler', extra: ['Nouveau repère'] });
    if (r === true) { setTab('tableau', true); editEntry(d, null, { fall: { lat: ll.lat, lng: ll.lng } }); return; }
    if (r !== 'x0') return;
  }
  editMarker({ id: null, type: preset.type || 'petit_mirador', name: '', lat: ll.lat, lng: ll.lng, note: '', ...preset });
}
function editMarker(k) {
  const isNew = !k.id; const isPoste = k.type === 'poste' || k.type === 'pointA';
  const types = isPoste ? [] : USER_TYPES.concat(['parking', 'chalet']);
  const b = Sheet.open(isNew ? 'Nouveau repère' : 'Modifier le repère', `
    <div class="col">
      ${isPoste ? `<div class="note">${esc(k.enc ? encByKey(k.enc)?.name || k.enc : '')} · n° ${esc(k.num)}</div>` : `<div><div class="small muted" style="font-weight:600;margin-bottom:6px">Type</div><div class="chips" id="tchips">${types.map(t => `<button class="chip ${k.type === t ? 'on' : ''}" data-t="${t}">${TYPES[t].svg.replace(/width="\d+" height="\d+"/, 'width="22" height="22"')}${TYPES[t].label}</button>`).join('')}</div></div>
      <label class="f ${k.type === 'autre' ? '' : 'hidden'}" id="customL">Type personnalisé (ex. souille, pierre à sel, clôture…)<input name="custom" value="${esc(k.custom || '')}"></label>`}
      <label class="f">Nom<input name="name" value="${esc(k.name)}" placeholder="ex. Mirador du chêne"></label>
      <label class="f">Coordonnées (lat, long) – vous pouvez coller un lien Google Maps / Plans<input name="coords" value="${fmtLL(k.lat, k.lng)}" inputmode="text"></label>
      <div class="row"><button class="btn alt sm" id="useGps">À ma position</button><button class="btn alt sm" id="pickMap">Choisir sur la carte</button></div>
      <label class="f">Note (facultatif)<textarea name="note">${esc(k.note || '')}</textarea></label>
      <div class="row"><button class="btn grow" id="mSave">Enregistrer</button></div>
    </div>`, { id: 'edit' });
  $$('#tchips .chip', b).forEach(c => c.onclick = () => { $$('#tchips .chip', b).forEach(x => x.classList.remove('on')); c.classList.add('on'); k.type = c.dataset.t; $('#customL', b).classList.toggle('hidden', k.type !== 'autre'); });
  $('#useGps', b).onclick = () => { if (!GPS.pos) { toast('Position GPS pas encore disponible.'); startGPS(); return; } $('[name=coords]', b).value = fmtLL(GPS.pos.lat, GPS.pos.lng) + ''; toast(`Position GPS (±${Math.round(GPS.pos.acc)} m)`); };
  $('#pickMap', b).onclick = async () => { const ll = await pickOnMap('Touchez l\'emplacement sur la carte'); $('#sheet').classList.remove('mini'); $('[name=coords]', b).value = fmtLL(ll.lat, ll.lng); };
  $('#mSave', b).onclick = () => {
    const c = parseCoords($('[name=coords]', b).value);
    if (!c) { dialog({ title: 'Coordonnées non reconnues', html: '<p>Exemples acceptés : <b>50.2391, 5.1302</b> · <b>50°14\'21"N 5°07\'49"E</b> · un lien Google Maps ou Plans contenant les coordonnées.</p>' }); return; }
    k.lat = c.lat; k.lng = c.lng; k.name = $('[name=name]', b).value.trim() || typeLabel(k); k.note = $('[name=note]', b).value.trim();
    if (!isPoste && k.type === 'autre') k.custom = $('[name=custom]', b).value.trim();
    k.updatedAt = new Date().toISOString();
    if (isNew) { k.id = uid('m'); k.createdAt = k.updatedAt; S.markers.push(k); }
    else { const i = S.markers.findIndex(x => x.id === k.id); if (i >= 0) S.markers[i] = k; }
    save('markers'); refreshMarkers(); if (isPoste) refreshEnceintes(); openMarker(k.id); toast('Repère enregistré');
  };
}
function openMarker(id) {
  const k = S.markers.find(x => x.id === id); if (!k) return;
  selectMarker(id);
  const e = k.enc ? encByKey(k.enc) : null;
  const d = GPS.pos ? distM(GPS.pos, k) : null;
  const tirCls = !k.tir ? '' : /interdit|non/i.test(k.tir) ? 'bad' : /court/i.test(k.tir) ? 'warn' : 'ok';
  const title = k.type === 'poste' ? `${e ? e.name : k.enc} – poste ${k.num}` : k.name;
  const today = k.type === 'poste' ? huntersAtPoste(k) : [];
  const b = Sheet.open(title, `
    <div class="col">
      <div class="row"><span class="badge ${k.type === 'poste' ? 'ok' : 'warn'}" style="background:#ece9dc;color:#333">${esc(typeLabel(k))}</span>${k.src === 'carte' ? '<span class="small muted">repris de la carte papier</span>' : ''}</div>
      ${k.type === 'poste' ? `<table class="t"><tr><th>Dispositif</th><td>${esc(k.dispositif || '–')}</td></tr><tr><th>Tir dans la battue</th><td>${k.tir ? `<span class="badge ${tirCls}">${esc(k.tir)}</span>` : '–'}</td></tr>${k.commentaire ? `<tr><th>Consigne</th><td><b>${esc(k.commentaire)}</b></td></tr>` : ''}<tr><th>Parking</th><td>${esc(k.parking || '–')}</td></tr><tr><th>Posteur</th><td>${esc(k.posteur || '–')}</td></tr>${today.length ? `<tr><th>Aujourd'hui</th><td>${today.map(esc).join(', ')}</td></tr>` : ''}</table>` : ''}
      ${k.note ? `<div class="note">${esc(k.note)}</div>` : ''}
      <div class="small muted">${fmtLL(k.lat, k.lng)} · ${toDMS(k.lat, 'N', 'S')} ${toDMS(k.lng, 'E', 'O')}${d != null ? `<br>À <b>${fmtDist(d)}</b> de vous, direction ${Math.round(bearing(GPS.pos, k))}° ${cardinal(bearing(GPS.pos, k))} (GPS ±${Math.round(GPS.pos.acc)} m)` : ''}</div>
      <div class="row">
        <button class="btn sm" id="kGo">Centrer</button>
        ${k.type === 'poste' ? '<button class="btn orange sm" id="kSafe">Vue sécurité</button>' : ''}
        <button class="btn alt sm" id="kEdit">Modifier</button>
        <button class="btn alt sm" id="kMove">Corriger la position</button>
        <button class="btn alt sm" id="kCopy">Copier coord.</button>
        <button class="btn danger sm" id="kDel">Supprimer</button>
      </div>
    </div>`, { id: 'marker', onClose: () => selectMarker(null) });
  $('#kGo', b).onclick = () => { map.setView([k.lat, k.lng], Math.max(map.getZoom(), 17)); GPS.follow = false; locBtn(); $('#sheet').classList.add('mini'); };
  if ($('#kSafe', b)) $('#kSafe', b).onclick = () => showSafety(k.id);
  $('#kEdit', b).onclick = () => editMarker({ ...k });
  $('#kCopy', b).onclick = () => { navigator.clipboard?.writeText(fmtLL(k.lat, k.lng)).then(() => toast('Coordonnées copiées'), () => toast(fmtLL(k.lat, k.lng), 6000)); };
  $('#kMove', b).onclick = () => moveMarker(k);
  $('#kDel', b).onclick = async () => { if (await confirmDlg('Supprimer ce repère ?', `« ${title} » sera supprimé de cet appareil.`)) { S.markers = S.markers.filter(x => x.id !== k.id); save('markers'); refreshMarkers(); refreshEnceintes(); Sheet.close(); toast('Repère supprimé'); } };
}
function moveMarker(k) {
  const l = mkLayers.get(k.id); if (!l) return;
  $('#sheet').classList.add('mini'); map.setView([k.lat, k.lng], Math.max(map.getZoom(), 17));
  l.dragging.enable(); toast('Faites glisser le repère, ou touchez la carte à l\'endroit voulu.', 5000);
  const bar = $('#safetyBar'); bar.style.borderLeftColor = 'var(--orange)'; bar.classList.remove('hidden');
  bar.innerHTML = `<h3>Déplacer « ${esc(k.name)} »</h3><div class="row"><button class="btn sm" id="mvOk">Valider</button>${GPS.pos ? '<button class="btn alt sm" id="mvGps">À ma position</button>' : ''}<button class="btn alt sm" id="mvNo">Annuler</button></div>`;
  const orig = l.getLatLng();
  const tap = e => l.setLatLng(e.latlng); map.on('click', tap);
  const end = ok => { map.off('click', tap); l.dragging.disable(); bar.classList.add('hidden'); bar.style.borderLeftColor = '';
    if (ok) { const p = l.getLatLng(); k.lat = p.lat; k.lng = p.lng; k.updatedAt = new Date().toISOString(); save('markers'); refreshMarkers(); refreshEnceintes(); toast('Position corrigée'); } else l.setLatLng(orig);
    openMarker(k.id); };
  $('#mvOk').onclick = () => end(true); $('#mvNo').onclick = () => end(false);
  if ($('#mvGps')) $('#mvGps').onclick = () => { l.setLatLng([GPS.pos.lat, GPS.pos.lng]); };
}

/* Liste des repères */
function showMarkerList(q = '', filter = 'all') {
  const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const nq = norm(q);
  let list = S.markers.filter(k => filter === 'all' ? true : filter === 'postes' ? (k.type === 'poste' || k.type === 'pointA') : (k.type !== 'poste' && k.type !== 'pointA'));
  if (nq) list = list.filter(k => norm(k.name + ' ' + typeLabel(k) + ' ' + (k.note || '') + ' ' + (k.enc || '') + ' ' + (k.num || '')).includes(nq));
  list.sort((a, b) => (a.type === 'poste') - (b.type === 'poste') || (a.enc || '').localeCompare(b.enc || '') || (parseInt(a.num) || 99) - (parseInt(b.num) || 99) || a.name.localeCompare(b.name));
  const shown = list.slice(0, 300);
  const html = `<div class="col">
    <input class="inp" id="mq" placeholder="Rechercher (nom, type, enceinte, n°…)" value="${esc(q)}" type="search">
    <div class="seg" id="mf"><button data-f="all" class="${filter === 'all' ? 'on' : ''}">Tous</button><button data-f="mine" class="${filter === 'mine' ? 'on' : ''}">Mes repères</button><button data-f="postes" class="${filter === 'postes' ? 'on' : ''}">Postes</button></div>
    <div class="row"><button class="btn sm" id="mNewGps">+ À ma position</button><button class="btn alt sm" id="mNewCoord">+ Par coordonnées</button></div>
    <div class="small muted">Astuce : appui long sur la carte pour créer un repère à cet endroit.</div>
    <div class="list">${shown.map(k => `<div class="item" data-id="${k.id}"><div class="ic">${k.type === 'poste' ? `<div class="pst" style="background:${encByKey(k.enc)?.color || '#555'};position:static">${esc(k.num)}</div>` : k.type === 'pointA' ? '◆' : (TYPES[k.type] || TYPES.autre).svg}</div><div class="t"><b>${esc(k.type === 'poste' ? (encByKey(k.enc)?.name || k.enc) + ' ' + k.num : k.name)}</b><small>${esc(typeLabel(k))}${GPS.pos ? ' · ' + fmtDist(distM(GPS.pos, k)) : ''}${k.note ? ' · ' + esc(k.note) : ''}</small></div><button class="btn alt sm" data-go="${k.id}">Voir</button></div>`).join('') || '<div class="item muted">Aucun repère.</div>'}</div>
    ${list.length > shown.length ? `<div class="small muted">${list.length - shown.length} autres – affinez la recherche.</div>` : ''}
  </div>`;
  const b = Sheet.open(`Repères (${S.markers.length})`, html, { tall: true, id: 'list' });
  const inp = $('#mq', b); inp.oninput = debounce(() => { const v = inp.value; showMarkerList(v, filter); const i2 = $('#mq'); i2.focus(); i2.setSelectionRange(v.length, v.length); }, 250);
  $$('#mf button', b).forEach(x => x.onclick = () => showMarkerList(inp.value, x.dataset.f));
  $$('.item[data-id]', b).forEach(it => it.onclick = e => { const id = it.dataset.id; const k = S.markers.find(x => x.id === id); if (e.target.dataset.go) { map.setView([k.lat, k.lng], Math.max(map.getZoom(), 17)); GPS.follow = false; locBtn(); setTab('map'); selectMarker(id); $('#sheet').classList.add('hidden'); toast(k.name); } else openMarker(id); });
  $('#mNewGps', b).onclick = () => { if (!GPS.pos) { toast('Activation du GPS…'); startGPS(); return; } newMarkerAt(L.latLng(GPS.pos.lat, GPS.pos.lng)); };
  $('#mNewCoord', b).onclick = () => { const c = map.getCenter(); newMarkerAt(c); };
}
/* ---------- Enceintes (zones) et vue sécurité ---------- */
function encPolygon(e) {
  // contour : postes numérotés reliés dans l'ordre (approximation de l'enceinte)
  const ps = S.markers.filter(k => k.type === 'poste' && k.enc === e.key && /^\d+$/.test(k.num)).sort((a, b) => +a.num - +b.num);
  if (ps.length >= 3) return ps.map(p => [p.lat, p.lng]);
  return e.polygon || [];
}
function refreshEnceintes() {
  L_.enc.clearLayers();
  if (S.settings.showEnc === false) return;
  for (const e of S.enceintes) {
    const poly = encPolygon(e); if (poly.length < 3) continue;
    const pg = L.polygon(poly, { pane: 'zones', color: e.color, weight: 2, opacity: .9, dashArray: e.approx ? '6 5' : null, fillColor: e.color, fillOpacity: .10 });
    pg.on('click', ev => { if (pickMode) return; L.DomEvent.stopPropagation(ev); openEnceinte(e.id); });
    pg.addTo(L_.enc);
    const c = pg.getBounds().getCenter();
    L.tooltip({ permanent: true, direction: 'center', className: 'enc-lbl', pane: 'zones' }).setLatLng(polyCentroid(poly) || c).setContent(esc(e.name)).addTo(L_.enc);
  }
}
function polyCentroid(p) {
  let a = 0, x = 0, y = 0;
  for (let i = 0; i < p.length; i++) { const [y1, x1] = p[i], [y2, x2] = p[(i + 1) % p.length]; const f = x1 * y2 - x2 * y1; a += f; x += (x1 + x2) * f; y += (y1 + y2) * f; }
  if (Math.abs(a) < 1e-14) return null; return L.latLng(y / (3 * a), x / (3 * a));
}
function openEnceinte(id) {
  const e = S.enceintes.find(x => x.id === id); if (!e) return;
  const ps = S.markers.filter(k => k.enc === e.key && k.type === 'poste').sort((a, b) => (parseInt(a.num) || 99) - (parseInt(b.num) || 99));
  const kills = S.days.flatMap(d => d.entries.filter(x => (d.battues.find(b => b.id === x.battueId) || {}).enc === e.key && x.outcome === 'tué'));
  const b = Sheet.open('Enceinte ' + e.name, `<div class="col">
    <div class="small muted">${esc(e.territory || '')} · ${ps.length} postes${e.approx ? ' · contour approximatif (postes reliés dans l\'ordre)' : ''}</div>
    <div class="row"><button class="btn sm" id="eFit">Voir sur la carte</button><button class="btn alt sm" id="eKill">${kills.length} pièce(s) au tableau</button></div>
    <div class="list">${ps.map(k => `<div class="item" data-id="${k.id}"><div class="ic"><div class="pst" style="background:${e.color}">${esc(k.num)}</div></div><div class="t"><b>Poste ${esc(k.num)} – ${esc(k.dispositif || '')}</b><small>Tir : ${esc(k.tir || '–')}${k.commentaire ? ' · ' + esc(k.commentaire) : ''}</small></div></div>`).join('')}</div></div>`, { tall: true });
  $('#eFit', b).onclick = () => { const pl = encPolygon(e); if (pl.length) map.fitBounds(L.latLngBounds(pl), { padding: [30, 30] }); $('#sheet').classList.add('mini'); };
  $('#eKill', b).onclick = () => showSeason();
  $$('.item', b).forEach(i => i.onclick = () => openMarker(i.dataset.id));
}

/* Vue sécurité : voisins, distances, angle de 30° (R.O.I.), tir dans la battue */
function sector(c, b1, b2, r) { const pts = [[c.lat, c.lng]]; for (let a = b1; a <= b2 + .01; a += 3) { const p = dest(c, a, r); pts.push([p.lat, p.lng]); } return pts; }
function showSafety(id) {
  const k = S.markers.find(x => x.id === id); if (!k) return;
  L_.safety.clearLayers();
  const same = S.markers.filter(x => x.type === 'poste' && x.enc === k.enc && x.id !== k.id);
  const n = parseInt(k.num);
  let nb = same.filter(x => /^\d+$/.test(x.num) && !isNaN(n) && Math.abs(+x.num - n) === 1);
  // voisins réels : les 2 plus proches + tous ceux à moins de 150 m
  const byD = same.map(x => ({ x, d: distM(k, x) })).sort((a, b) => a.d - b.d);
  for (const o of byD) { if (o.d < 150 || nb.length < 2) { if (!nb.includes(o.x)) nb.push(o.x); } }
  nb = nb.slice(0, 6);
  const R = 250;
  for (const o of nb) {
    const d = distM(k, o), br = bearing(k, o);
    L.polygon(sector(k, br - 30, br + 30, Math.max(R, d + 40)), { pane: 'safety', color: '#c62828', weight: 1, fillColor: '#e53935', fillOpacity: .28, interactive: false }).addTo(L_.safety);
    L.polyline([[k.lat, k.lng], [o.lat, o.lng]], { pane: 'safety', color: '#b71c1c', weight: 3, interactive: false }).addTo(L_.safety);
    L.tooltip({ permanent: true, direction: 'center', className: 'dist-lbl', pane: 'safety' }).setLatLng([(k.lat + o.lat) / 2, (k.lng + o.lng) / 2]).setContent(`${esc(o.num)} · ${fmtDist(d)}`).addTo(L_.safety);
  }
  // direction de la battue (vers l'intérieur de l'enceinte)
  const e = encByKey(k.enc); const pl = e ? encPolygon(e) : [];
  const cen = pl.length >= 3 ? polyCentroid(pl) : null;
  let tirTxt = k.tir || 'non précisé';
  const tirCls = /interdit|non/i.test(k.tir || '') ? 'bad' : /court/i.test(k.tir || '') ? 'warn' : k.tir ? 'ok' : 'warn';
  if (cen) {
    const br = bearing(k, cen), col = tirCls === 'bad' ? '#c62828' : tirCls === 'warn' ? '#ef6c00' : '#2e7d32';
    const tip = dest(k, br, 120), l1 = dest(tip, br + 150, 25), l2 = dest(tip, br - 150, 25);
    L.polyline([[k.lat, k.lng], [tip.lat, tip.lng]], { pane: 'safety', color: col, weight: 5, dashArray: tirCls === 'bad' ? '8 8' : null, interactive: false }).addTo(L_.safety);
    L.polyline([[l1.lat, l1.lng], [tip.lat, tip.lng], [l2.lat, l2.lng]], { pane: 'safety', color: col, weight: 5, interactive: false }).addTo(L_.safety);
  }
  L.circleMarker([k.lat, k.lng], { pane: 'safety', radius: 16, color: '#e0601f', weight: 4, fill: false, interactive: false }).addTo(L_.safety);
  const all = [[k.lat, k.lng], ...nb.map(o => [o.lat, o.lng])];
  map.fitBounds(L.latLngBounds(all).pad(.6), { maxZoom: 18 });
  $('#sheet').classList.add('hidden');
  const bar = $('#safetyBar');
  bar.innerHTML = `<h3>Sécurité – ${esc(e ? e.name : k.enc)} ${esc(k.num)}</h3>
    <div>Tir dans la battue : <span class="badge ${tirCls}">${esc(tirTxt)}</span> ${k.dispositif ? '· ' + esc(k.dispositif) : ''}</div>
    ${k.commentaire ? `<div><b>${esc(k.commentaire)}</b></div>` : ''}
    <div class="small">Voisins : ${nb.map(o => `${esc(o.num)} à ${fmtDist(distM(k, o))}`).join(' · ') || '–'}<br><span style="color:#c62828">■</span> pas de tir à moins de 30° d'un voisin (R.O.I.) · flèche = vers la battue. Aide visuelle : le jalonnage et les consignes du posteur priment.</div>
    <div class="row"><button class="btn alt sm" id="sfInfo">Fiche du poste</button><button class="btn sm" id="sfClose">Fermer</button></div>`;
  bar.style.borderLeftColor = ''; bar.classList.remove('hidden');
  $('#sfClose').onclick = clearSafety; $('#sfInfo').onclick = () => { openMarker(k.id); };
}
function clearSafety() { L_.safety.clearLayers(); $('#safetyBar').classList.add('hidden'); }
/* ---------- Gestion des cartes importées ---------- */
function showMaps() {
  const html = `<div class="col">
    <div class="small muted">Les cartes s'affichent automatiquement à leur emplacement réel. Réglez la transparence pour vérifier l'alignement avec le fond.</div>
    <button class="btn orange" id="mImp">+ Importer une carte (photo, scan, image)</button>
    ${S.maps.length ? '' : '<div class="note">Aucune carte importée.</div>'}
    ${S.maps.map(m => { const st = mapStatus(m), c = calOf(m); return `<div class="list" data-id="${m.id}"><div class="item"><img src="${m.img}" style="width:64px;height:48px;object-fit:cover;border-radius:6px;flex:none;background:#ddd" alt=""><div class="t"><b>${esc(m.name)}</b><small><span class="badge ${st.cls}">${st.txt}</span> ${c.H ? esc(mapAccuracyTxt(m)) : ''}</small></div></div>
      <div class="item"><span class="small muted" style="width:96px">Transparence</span><input type="range" min="0.1" max="1" step="0.05" value="${m.opacity ?? .85}" data-op="${m.id}"></div>
      <div class="item" style="flex-wrap:wrap;gap:6px"><button class="btn sm" data-a="show">${m.hidden ? 'Afficher' : 'Masquer'}</button><button class="btn alt sm" data-a="go">Centrer</button><button class="btn alt sm" data-a="cal">${c.H ? 'Corriger la position' : 'Calibrer'}</button><button class="btn alt sm" data-a="ren">Renommer</button><button class="btn alt sm" data-a="orig">Original</button><button class="btn danger sm" data-a="del">Supprimer</button></div></div>`; }).join('')}
  </div>`;
  const b = Sheet.open('Mes cartes', html, { tall: true, id: 'maps' });
  $('#mImp', b).onclick = importMap;
  $$('[data-op]', b).forEach(r => r.oninput = () => setMapOpacity(S.maps.find(m => m.id === r.dataset.op), +r.value));
  $$('.list[data-id]', b).forEach(box => {
    const m = S.maps.find(x => x.id === box.dataset.id);
    $$('[data-a]', box).forEach(btn => btn.onclick = async () => {
      const a = btn.dataset.a;
      if (a === 'show') { m.hidden = !m.hidden; save('maps'); refreshCalMaps(); showMaps(); }
      if (a === 'go') { const l = calLayers.get(m.id) || new CalImage(m); const bb = l.boundsLL(); if (bb) { map.fitBounds(bb); $('#sheet').classList.add('mini'); } else toast('Carte pas encore calée.'); }
      if (a === 'cal') openCalib(m.id);
      if (a === 'ren') { const r = await dialog({ title: 'Renommer la carte', html: `<input class="inp" name="n" value="${esc(m.name)}">`, ok: 'Enregistrer', cancel: 'Annuler' }); if (r && r.n.trim()) { m.name = r.n.trim(); save('maps'); showMaps(); } }
      if (a === 'orig') viewOriginal(m);
      if (a === 'del') { if (await confirmDlg('Supprimer la carte ?', `« ${m.name} », son image et sa calibration seront supprimées de cet appareil (les repères restent).`)) { S.maps = S.maps.filter(x => x !== m); CAL.delete(m.id); save('maps'); refreshCalMaps(); showMaps(); } }
    });
  });
}
function viewOriginal(m) {
  const f = $('#full'); f.classList.remove('hidden');
  f.innerHTML = `<div class="bar"><h2>Original – ${esc(m.name)}</h2><button class="btn alt sm" id="oClose">Fermer</button></div><div class="body" style="padding:0;background:#222"><div id="oMap" style="position:absolute;inset:0"></div></div><div class="foot small">${esc(m.originalNote || 'Image originale conservée telle qu\'importée.')}</div>`;
  const body = $('.body', f); body.style.position = 'relative';
  loadImg(m.original || m.img).then(im => {
    const om = L.map('oMap', { crs: L.CRS.Simple, minZoom: -5, maxZoom: 4, zoomControl: false, attributionControl: false });
    const bb = [[-im.height, 0], [0, im.width]]; L.imageOverlay(im.src, bb).addTo(om); om.fitBounds(bb);
    $('#oClose').onclick = () => { om.remove(); f.classList.add('hidden'); f.innerHTML = ''; };
  });
}

/* Import d'une nouvelle carte : préparation de l'image */
async function importMap() {
  const file = await pickFile('image/*'); if (!file) return;
  let src;
  try { src = await readAsDataURL(file); await loadImg(src); }
  catch (e) { dialog({ title: 'Image illisible', html: '<p>Ce fichier n\'a pas pu être ouvert. Utilisez une photo JPEG/PNG (pour un PDF, faites une capture d\'écran ou exportez la page en image).</p>' }); return; }
  openPrep(src, file.name.replace(/\.[^.]+$/, ''));
}
async function openPrep(origSrc, baseName) {
  const f = $('#full'); f.classList.remove('hidden');
  f.innerHTML = `<div class="bar"><h2>Préparer la carte</h2><button class="btn alt sm" id="pCancel">Annuler</button><button class="btn orange sm" id="pNext">Suivant</button></div>
   <div id="prepCanvasWrap"><canvas id="pc"></canvas></div>
   <div class="foot col">
     <div class="small muted">Placez les 4 poignées sur les coins de la carte (recadrage + correction de perspective). Les détails d'origine ne sont pas redessinés.</div>
     <div id="pBlur"></div>
     <div class="row"><button class="btn alt sm" id="pRotL">↺ 90°</button><button class="btn alt sm" id="pRotR">↻ 90°</button><button class="btn alt sm" id="pReset">Coins = image entière</button><label class="row small"><input type="checkbox" id="pAuto" checked> Niveaux auto</label></div>
     <label class="f">Contraste <input type="range" id="pCon" min="0.7" max="1.8" step="0.05" value="1.1"></label>
     <label class="f">Luminosité <input type="range" id="pLum" min="-40" max="40" step="2" value="0"></label>
   </div>`;
  let img = await loadImg(origSrc);
  let srcCanvas = toCanvas(img, 4096);
  const wrap = $('#prepCanvasWrap'), cv = $('#pc');
  let corners, view;
  const resetCorners = () => { const W = srcCanvas.width, H = srcCanvas.height; corners = [[0, 0], [W, 0], [W, H], [0, H]]; };
  resetCorners();
  const blur = blurScore(srcCanvas);
  $('#pBlur').innerHTML = blur < 25 ? `<div class="note bad">Photo très floue (score ${Math.round(blur)}). Des numéros ou limites risquent d'être illisibles : envoyez une meilleure image si possible.</div>` : blur < 60 ? `<div class="note">Netteté moyenne (score ${Math.round(blur)}). Vérifiez que les numéros et chemins restent lisibles.</div>` : `<div class="note ok">Netteté correcte (score ${Math.round(blur)}).</div>`;
  const handles = corners.map((_, i) => { const h = document.createElement('div'); h.className = 'handle'; wrap.appendChild(h); return h; });
  function layout() {
    const r = wrap.getBoundingClientRect(); const dpr = window.devicePixelRatio || 1;
    cv.width = r.width * dpr; cv.height = r.height * dpr;
    const s = Math.min((r.width - 40) / srcCanvas.width, (r.height - 40) / srcCanvas.height);
    view = { s, ox: (r.width - srcCanvas.width * s) / 2, oy: (r.height - srcCanvas.height * s) / 2, dpr };
    draw();
  }
  function draw() {
    const g = cv.getContext('2d'); const { s, ox, oy, dpr } = view;
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, cv.width, cv.height);
    g.filter = `contrast(${$('#pCon').value}) brightness(${1 + $('#pLum').value / 100})`;
    g.drawImage(srcCanvas, ox, oy, srcCanvas.width * s, srcCanvas.height * s); g.filter = 'none';
    g.strokeStyle = '#e0601f'; g.lineWidth = 2.5; g.beginPath();
    corners.forEach(([x, y], i) => { const X = ox + x * s, Y = oy + y * s; i ? g.lineTo(X, Y) : g.moveTo(X, Y); handles[i].style.left = X + 'px'; handles[i].style.top = Y + 'px'; });
    g.closePath(); g.stroke();
  }
  handles.forEach((h, i) => {
    h.addEventListener('pointerdown', e => { h.setPointerCapture(e.pointerId); const r = wrap.getBoundingClientRect();
      const mv = ev => { corners[i] = [clamp((ev.clientX - r.left - view.ox) / view.s, 0, srcCanvas.width), clamp((ev.clientY - r.top - view.oy) / view.s, 0, srcCanvas.height)]; draw(); };
      const up = () => { h.removeEventListener('pointermove', mv); h.removeEventListener('pointerup', up); };
      h.addEventListener('pointermove', mv); h.addEventListener('pointerup', up); });
  });
  const rot = dir => { const c = document.createElement('canvas'); c.width = srcCanvas.height; c.height = srcCanvas.width; const g = c.getContext('2d'); g.translate(c.width / 2, c.height / 2); g.rotate(dir * Math.PI / 2); g.drawImage(srcCanvas, -srcCanvas.width / 2, -srcCanvas.height / 2); srcCanvas = c; resetCorners(); layout(); };
  $('#pRotL').onclick = () => rot(-1); $('#pRotR').onclick = () => rot(1); $('#pReset').onclick = () => { resetCorners(); draw(); };
  $('#pCon').oninput = draw; $('#pLum').oninput = draw;
  window.addEventListener('resize', layout); setTimeout(layout, 30);
  const close = () => { window.removeEventListener('resize', layout); f.classList.add('hidden'); f.innerHTML = ''; };
  $('#pCancel').onclick = close;
  $('#pNext').onclick = async () => {
    $('#pNext').disabled = true; $('#pNext').textContent = 'Traitement…';
    await new Promise(r => setTimeout(r, 30));
    const out = warpPerspective(srcCanvas, corners, { auto: $('#pAuto').checked, con: +$('#pCon').value, lum: +$('#pLum').value });
    const prepared = out.toDataURL('image/jpeg', 0.88);
    const r = await dialog({ title: 'Nom de la carte', html: `<input class="inp" name="n" value="${esc(baseName || 'Nouvelle carte')}">`, ok: 'Créer et calibrer', cancel: 'Annuler' });
    if (!r) { $('#pNext').disabled = false; $('#pNext').textContent = 'Suivant'; return; }
    const m = { id: uid('map'), name: r.n.trim() || 'Nouvelle carte', w: out.width, h: out.height, img: prepared, original: origSrc, originalNote: 'Image originale telle qu\'importée.', cps: [], checks: [], transform: 'affine', status: 'a_verifier', opacity: .85, hidden: false, createdAt: new Date().toISOString(), prep: { corners, blur } };
    S.maps.push(m); save('maps'); close(); openCalib(m.id);
  };
}
function toCanvas(img, max) { const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight)); const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); return c; }
function blurScore(c) {
  const s = Math.min(1, 700 / Math.max(c.width, c.height)); const w = Math.round(c.width * s), h = Math.round(c.height * s);
  const t = document.createElement('canvas'); t.width = w; t.height = h; const g = t.getContext('2d'); g.drawImage(c, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data; const L = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) L[i] = .299 * d[i * 4] + .587 * d[i * 4 + 1] + .114 * d[i * 4 + 2];
  let sum = 0, sq = 0, n = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; const v = 4 * L[i] - L[i - 1] - L[i + 1] - L[i - w] - L[i + w]; sum += v; sq += v * v; n++; }
  const m = sum / n; return sq / n - m * m;
}
function warpPerspective(src, q, { auto, con, lum }) {
  const dd = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  let W = Math.round(Math.max(dd(q[0], q[1]), dd(q[3], q[2]))), H = Math.round(Math.max(dd(q[0], q[3]), dd(q[1], q[2])));
  const k = Math.min(1, 4096 / Math.max(W, H)); W = Math.round(W * k); H = Math.round(H * k);
  // homographie destination → source
  const A = [], b = []; const dst = [[0, 0], [W, 0], [W, H], [0, H]];
  for (let i = 0; i < 4; i++) { const [x, y] = dst[i], [X, Y] = q[i]; A.push([x, y, 1, 0, 0, 0, -x * X, -y * X]); b.push(X); A.push([0, 0, 0, x, y, 1, -x * Y, -y * Y]); b.push(Y); }
  const h = solve(A, b);
  const sw = src.width, sh = src.height; const sd = src.getContext('2d').getImageData(0, 0, sw, sh).data;
  const out = document.createElement('canvas'); out.width = W; out.height = H; const og = out.getContext('2d'); const od = og.createImageData(W, H); const o = od.data;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const w = h[6] * x + h[7] * y + 1, X = (h[0] * x + h[1] * y + h[2]) / w, Y = (h[3] * x + h[4] * y + h[5]) / w;
    const x0 = Math.floor(X), y0 = Math.floor(Y), fx = X - x0, fy = Y - y0, j = (y * W + x) * 4;
    if (x0 < 0 || y0 < 0 || x0 >= sw - 1 || y0 >= sh - 1) { o[j] = o[j + 1] = o[j + 2] = 255; o[j + 3] = 255; continue; }
    const i00 = (y0 * sw + x0) * 4, i10 = i00 + 4, i01 = i00 + sw * 4, i11 = i01 + 4;
    for (let c = 0; c < 3; c++) o[j + c] = (sd[i00 + c] * (1 - fx) + sd[i10 + c] * fx) * (1 - fy) + (sd[i01 + c] * (1 - fx) + sd[i11 + c] * fx) * fy;
    o[j + 3] = 255;
  }
  // amélioration raisonnable : étirement des niveaux (1–99 %), contraste, luminosité
  let lo = 0, hi = 255;
  if (auto) { const hist = new Uint32Array(256); for (let i = 0; i < o.length; i += 16) hist[(o[i] * .299 + o[i + 1] * .587 + o[i + 2] * .114) | 0]++; const tot = hist.reduce((a, v) => a + v, 0); let acc = 0; for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc > tot * .01) { lo = v; break; } } acc = 0; for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc > tot * .01) { hi = v; break; } } if (hi - lo < 40) { lo = 0; hi = 255; } }
  const lut = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) { let t = (v - lo) / (hi - lo); t = (t - .5) * con + .5; lut[v] = clamp(t * 255 + lum * 2.55, 0, 255); }
  for (let i = 0; i < o.length; i += 4) { o[i] = lut[o[i]]; o[i + 1] = lut[o[i + 1]]; o[i + 2] = lut[o[i + 2]]; }
  og.putImageData(od, 0, 0); return out;
}

/* ---------- Écran de calibration ---------- */
function openCalib(id) {
  const m = S.maps.find(x => x.id === id); if (!m) return;
  const work = JSON.parse(JSON.stringify({ cps: m.cps || [], transform: m.transform || 'affine', status: m.status, checks: m.checks || [] }));
  const tmp = () => ({ ...m, ...work, id: '__cal' });
  const f = $('#full'); f.classList.remove('hidden');
  f.innerHTML = `<div class="bar"><h2>Calibration – ${esc(m.name)}</h2><button class="btn alt sm" id="cCancel">Annuler</button><button class="btn orange sm" id="cSave">Enregistrer</button></div>
   <div class="split"><div class="pane"><div class="lbl">1 · Votre carte</div><div class="mapdiv" id="cImg"></div></div><div class="pane"><div class="lbl">2 · Fond géographique</div><div class="mapdiv" id="cGeo"></div></div></div>
   <div class="foot" id="cFoot"></div>`;
  const im = L.map('cImg', { crs: L.CRS.Simple, minZoom: -6, maxZoom: 4, zoomSnap: .25, zoomControl: false, attributionControl: false });
  const bb = [[-m.h, 0], [0, m.w]]; L.imageOverlay(m.img, bb).addTo(im); im.fitBounds(bb);
  const gm = L.map('cGeo', { zoomControl: false, attributionControl: false, maxZoom: 20, zoomSnap: .5 });
  BASES[baseKey].make().addTo(gm);
  let prev = null, pend = {}; const mkI = L.layerGroup().addTo(im), mkG = L.layerGroup().addTo(gm);
  const c0 = calOf(m);
  if (c0.H) { const b2 = new CalImage(m).boundsLL(); gm.fitBounds(b2); } else gm.setView(map.getCenter(), map.getZoom());
  const numIcon = (n, cls = '') => L.divIcon({ className: 'mk', iconSize: [26, 26], iconAnchor: [13, 13], html: `<div class="cpnum ${cls}">${n}</div>` });
  function render() {
    CAL.delete('__cal'); const c = calOf(tmp());
    mkI.clearLayers(); mkG.clearLayers();
    work.cps.forEach((p, i) => {
      const bad = c.resid[i] != null && c.loo != null && c.resid[i] > Math.max(3 * (c.rms || 0), 15);
      const a = L.marker([-p.py, p.px], { icon: numIcon(i + 1, bad ? 'bad' : ''), draggable: true }).addTo(mkI);
      a.on('dragend', () => { const ll = a.getLatLng(); p.px = ll.lng; p.py = -ll.lat; render(); });
      const g = L.marker([p.lat, p.lng], { icon: numIcon(i + 1, bad ? 'bad' : ''), draggable: true }).addTo(mkG);
      g.on('dragend', () => { const ll = g.getLatLng(); p.lat = ll.lat; p.lng = ll.lng; render(); });
    });
    if (pend.px != null) L.marker([-pend.py, pend.px], { icon: numIcon('?', 'pending') }).addTo(mkI);
    if (pend.lat != null) L.marker([pend.lat, pend.lng], { icon: numIcon('?', 'pending') }).addTo(mkG);
    if (prev) { gm.removeLayer(prev); prev = null; }
    if (c.H && $('#cPrev')?.checked !== false) { const t = tmp(); prev = new CalImage(t); prev.addTo(gm); prev.setOpacity(+($('#cOp')?.value || .6)); }
    const verOk = c.n >= 5 && (c.loo != null || c.check) && c.spread > .15;
    const statusTxt = work.status === 'verifiee' ? '<span class="badge ok">Calibration vérifiée</span>' : '<span class="badge warn">Calibration à vérifier</span>';
    $('#cFoot').innerHTML = `<div class="col">
      <div class="row">${statusTxt}<span class="small">${c.n} point(s)${c.rms != null ? ` · écart d'ajustement ${fmt1(c.rms)} m` : ''}${c.loo != null ? ` · contrôle croisé ${fmt1(c.loo)} m` : ''}${c.check ? ` · contrôle indépendant ${c.check.n} pts : ${fmt1(c.check.rms)} m (max ${fmt1(c.check.max)} m)` : ''}</span></div>
      ${c.n < 3 ? '<div class="note">Ajoutez au moins 3 points (idéalement 6+ bien répartis : carrefours, chapelles, ponts, coins de bâtiments).</div>' : c.spread < .15 ? '<div class="note">Points trop regroupés : ajoutez des repères vers les bords de la carte.</div>' : ''}
      ${pend.px != null || pend.lat != null ? `<div class="note">Point en cours : ${pend.px != null ? '✓ carte' : '… touchez la carte (haut)'} · ${pend.lat != null ? '✓ fond' : '… touchez le fond (bas), ou'} ${pend.lat == null ? '<button class="btn alt sm" id="cCoord">Saisir coordonnées / lien</button> <button class="btn alt sm" id="cGps">Ma position GPS</button>' : ''} <button class="btn alt sm" id="cPendX">Annuler le point</button></div>` : '<div class="small muted">Pour ajouter un point : touchez un repère sur votre carte (haut), puis le même endroit sur le fond (bas). Les points se déplacent au doigt.</div>'}
      <div class="row"><label class="row small"><input type="checkbox" id="cPrev" ${prev || !c.H ? 'checked' : ''}> Aperçu</label><input type="range" id="cOp" min="0" max="1" step="0.05" value="${prev ? prev._img?.style.opacity || .6 : .6}" style="flex:1">
      <select id="cType" class="inp" style="width:auto"><option value="affine" ${work.transform === 'affine' ? 'selected' : ''}>Affine</option><option value="projective" ${work.transform === 'projective' ? 'selected' : ''}>Perspective (5+ pts)</option></select></div>
      <div class="row">${work.status === 'verifiee' ? '<button class="btn alt sm" id="cUnver">Remettre « à vérifier »</button>' : `<button class="btn sm" id="cVer" ${verOk ? '' : 'disabled'}>Marquer comme vérifiée</button>`}<button class="btn alt sm" id="cHelp">Aide</button></div>
      <table class="t"><tr><th>#</th><th>Carte (px)</th><th>Coordonnées</th><th class="n">Écart</th><th></th></tr>${work.cps.map((p, i) => `<tr><td>${i + 1}</td><td>${Math.round(p.px)}, ${Math.round(p.py)}</td><td>${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}</td><td class="n">${c.resid[i] != null ? fmt1(c.resid[i]) + ' m' : '–'}</td><td><button class="btn alt sm" data-del="${i}">✕</button></td></tr>`).join('')}</table>
    </div>`;
    $('#cPrev').onchange = render; $('#cOp').oninput = e => prev && prev.setOpacity(+e.target.value);
    $('#cType').onchange = e => { work.transform = e.target.value; render(); };
    $$('[data-del]').forEach(x => x.onclick = () => { work.cps.splice(+x.dataset.del, 1); work.status = 'a_verifier'; render(); });
    if ($('#cVer')) $('#cVer').onclick = async () => { if (await dialog({ title: 'Marquer comme vérifiée ?', html: `<p>Confirmez que vous avez contrôlé l'alignement (transparence) sur plusieurs éléments non utilisés comme points (chemins, lisières, bâtiments) et qu'il est bon.</p><p class="small muted">Écart mesuré : ${c.loo != null ? fmt1(c.loo) + ' m (contrôle croisé)' : ''}${c.check ? ' · ' + fmt1(c.check.rms) + ' m (points indépendants)' : ''}. Ce chiffre décrit l'alignement de la carte, pas la précision du GPS.</p>`, ok: 'Oui, vérifiée', cancel: 'Annuler' })) { work.status = 'verifiee'; render(); } };
    if ($('#cUnver')) $('#cUnver').onclick = () => { work.status = 'a_verifier'; render(); };
    $('#cHelp').onclick = () => dialog({ title: 'Bien calibrer', html: '<p>Choisissez des repères identifiables à la fois sur votre carte et sur le fond : carrefours de chemins, chapelles, ponts, coins de bâtiments, angles de parcelles.</p><p>Répartissez-les sur toute la carte (coins et centre). 6 à 10 points suffisent souvent. Un point rouge a un écart anormal : vérifiez-le.</p><p>« Affine » convient aux scans et cartes imprimées ; « Perspective » aux photos prises de biais (5 points minimum).</p><p>Vous pouvez aussi vous placer sur un repère et utiliser « Ma position GPS » (précision du GPS ajoutée à la mesure).</p>' });
    if ($('#cPendX')) $('#cPendX').onclick = () => { pend = {}; render(); };
    if ($('#cCoord')) $('#cCoord').onclick = async () => { const r = await dialog({ title: 'Coordonnées du repère', html: '<p class="small">Coordonnées GPS ou lien Google Maps / Plans.</p><input class="inp" name="c" placeholder="50.2391, 5.1302">', ok: 'Utiliser', cancel: 'Annuler' }); if (r) { const c2 = parseCoords(r.c); if (!c2) { toast('Coordonnées non reconnues'); return; } pend.lat = c2.lat; pend.lng = c2.lng; gm.setView([c2.lat, c2.lng], Math.max(gm.getZoom(), 16)); commit(); } };
    if ($('#cGps')) $('#cGps').onclick = () => { if (!GPS.pos) { startGPS(); toast('GPS en cours d\'activation…'); return; } pend.lat = GPS.pos.lat; pend.lng = GPS.pos.lng; pend.note = 'GPS ±' + Math.round(GPS.pos.acc) + ' m'; commit(); };
  }
  function commit() { if (pend.px != null && pend.lat != null) { work.cps.push({ px: pend.px, py: pend.py, lat: pend.lat, lng: pend.lng, note: pend.note || '' }); pend = {}; work.status = 'a_verifier'; } render(); }
  im.on('click', e => { const x = e.latlng.lng, y = -e.latlng.lat; if (x < 0 || y < 0 || x > m.w || y > m.h) return; pend.px = x; pend.py = y;
    const c = calOf(tmp()); if (c.H && pend.lat == null) { const q = applyH(c.H, x, y); gm.panTo(unproj(q[0], q[1])); } commit(); });
  gm.on('click', e => { pend.lat = e.latlng.lat; pend.lng = e.latlng.lng; commit(); });
  render(); setTimeout(() => { im.invalidateSize(); gm.invalidateSize(); }, 50);
  const close = () => { im.remove(); gm.remove(); f.classList.add('hidden'); f.innerHTML = ''; CAL.delete('__cal'); };
  $('#cCancel').onclick = close;
  $('#cSave').onclick = () => { m.cps = work.cps; m.transform = work.transform; m.status = work.status; m.updatedAt = new Date().toISOString(); recal(m); save('maps'); refreshCalMaps(); close(); if (Sheet.cur === 'maps') showMaps(); toast(calOf(m).H ? 'Calibration enregistrée' : 'Enregistré (pas encore assez de points)'); };
}
/* ---------- Tableau de chasse ---------- */
const SPECIES = ['Sanglier', 'Brocard', 'Chèvre', 'Chevrillard', 'Daim', 'Daine', 'Faon de daim', 'Cerf non boisé', 'Petit cerf', 'Grand cerf', 'Renard', 'Raton laveur', 'Autre'];
const MAX2 = ['Cerf non boisé', 'Petit cerf', 'Grand cerf'];
const OUT = { 'tué': 'Tué', 'blessé': 'Blessé', 'manqué': 'Manqué' };
const hunterName = id => (S.hunters.find(h => h.id === id) || {}).name || '?';
const encName = key => (encByKey(key) || {}).name || key || '';
function dayById(id) { return S.days.find(d => d.id === id); }
function posteOf(day, hid) { return (day.assign || {})[hid] || ''; }
function seasonOf(date) { const [y, m] = date.split('-').map(Number); const s = m >= 7 ? y : y - 1; return `${s}-${s + 1}`; }
function huntersAtPoste(k) { const d = S.days.find(x => x.date === todayStr()); if (!d) return []; if (!d.battues.some(b => b.enc === k.enc)) return []; return Object.entries(d.assign || {}).filter(([, p]) => String(p).toUpperCase() === String(k.num).toUpperCase()).map(([h]) => hunterName(h)); }
function posteMarker(day, entry) { const b = day.battues.find(x => x.id === entry.battueId); const p = posteOf(day, entry.hunterId); if (!b || !p) return null; return S.markers.find(k => k.type === 'poste' && k.enc === b.enc && String(k.num).toUpperCase() === String(p).toUpperCase()); }

function showTableau() {
  const days = S.days.slice().sort((a, b) => b.date.localeCompare(a.date));
  const b = Sheet.open('Tableau de chasse', `<div class="col">
    <div class="row"><button class="btn orange grow" id="tNew">+ Nouvelle journée</button></div>
    <div class="row"><button class="btn alt grow" id="tHun">Chasseurs (${S.hunters.length})</button><button class="btn alt grow" id="tSea">Totaux saison</button></div>
    <h3 class="sec">Journées</h3>
    <div class="list">${days.map(d => { const k = d.entries.filter(e => e.outcome === 'tué').length, w = d.entries.filter(e => e.outcome === 'blessé').length; return `<div class="item" data-id="${d.id}"><div class="t"><b>${esc(frDate(d.date))} – ${esc(d.territory || '')}</b><small>${d.battues.map(x => esc(encName(x.enc))).join(', ') || 'aucune battue'} · ${Object.keys(d.assign || {}).length} chasseurs · ${k} tué(s)${w ? ` · ${w} blessé(s)` : ''}</small></div><span>›</span></div>`; }).join('') || '<div class="item muted">Aucune journée pour le moment.</div>'}</div>
  </div>`, { tall: true, id: 'tableau' });
  $('#tNew', b).onclick = newDay; $('#tHun', b).onclick = showHunters; $('#tSea', b).onclick = () => showSeason();
  $$('.item[data-id]', b).forEach(i => i.onclick = () => showDay(i.dataset.id));
}
async function newDay() {
  const terrs = [...new Set(S.enceintes.map(e => e.territory).filter(Boolean))];
  const r = await dialog({ title: 'Nouvelle journée', html: `<div class="col"><label class="f">Date<input type="date" name="date" value="${todayStr()}"></label><label class="f">Territoire<select name="terr">${terrs.map(t => `<option>${esc(t)}</option>`).join('')}<option value="">Autre / mixte</option></select></label></div>`, ok: 'Créer', cancel: 'Annuler' });
  if (!r) return;
  const d = { id: uid('day'), date: r.date || todayStr(), territory: r.terr, battues: [], assign: {}, entries: [], notes: '', createdAt: new Date().toISOString() };
  S.days.push(d); S.settings.activeDay = d.id; save('days', 'settings'); showDay(d.id);
}
function showDay(id) {
  const d = dayById(id); if (!d) return showTableau();
  S.settings.activeDay = d.id; save('settings'); refreshShots();
  const encs = S.enceintes.filter(e => !d.territory || e.territory === d.territory);
  const enc0 = encs.length ? encs : S.enceintes;
  const hs = Object.keys(d.assign || {}).map(h => S.hunters.find(x => x.id === h)).filter(Boolean).sort((a, b) => (parseInt(d.assign[a.id]) || 999) - (parseInt(d.assign[b.id]) || 999));
  const sum = summarize([d]);
  const b = Sheet.open(`${frDate(d.date)}`, `<div class="col">
    <div class="row"><button class="btn alt sm" id="dBack">‹ Journées</button><span class="grow"></span><button class="btn alt sm" id="dEdit">Date / territoire</button></div>
    <div class="small muted">${esc(d.territory || 'Territoire non précisé')}</div>
    <div class="kpi"><div><b>${sum.killed}</b><span>tués</span></div><div><b>${sum.wounded}</b><span>blessés</span></div><div><b>${sum.shots}</b><span>balles</span></div></div>
    ${sum.warn.length ? `<div class="note bad">${sum.warn.map(esc).join('<br>')}</div>` : ''}
    <button class="btn orange" id="dShot" ${d.battues.length && hs.length ? '' : 'disabled'}>+ Enregistrer un tir</button>
    ${!d.battues.length ? '<div class="note">Ajoutez d\'abord les battues de la journée.</div>' : !hs.length ? '<div class="note">Ajoutez les chasseurs et leur numéro de poste.</div>' : ''}

    <h3 class="sec">Battues</h3>
    <div class="list">${d.battues.map((x, i) => `<div class="item"><div class="t"><b>${i + 1}<sup>e</sup> battue – ${esc(encName(x.enc))}</b><small>${d.entries.filter(e => e.battueId === x.id && e.outcome === 'tué').length} tué(s)</small></div><button class="btn alt sm" data-bdel="${x.id}">✕</button></div>`).join('')}
      <div class="item"><select class="inp" id="dEnc">${enc0.map(e => `<option value="${esc(e.key)}">${esc(e.name)}</option>`).join('')}</select><button class="btn sm" id="dAddB">Ajouter</button></div></div>

    <h3 class="sec">Chasseurs et postes (même poste toute la journée)</h3>
    <div class="list">${hs.map(h => `<div class="item"><div class="t"><b>${esc(h.name)}</b><small>${d.entries.filter(e => e.hunterId === h.id).reduce((s, e) => s + (+e.shots || 0), 0)} balle(s)</small></div><span class="small muted">Poste</span><input class="inp" style="width:74px;text-align:center" data-ph="${h.id}" value="${esc(d.assign[h.id])}" inputmode="text"><button class="btn alt sm" data-hdel="${h.id}">✕</button></div>`).join('')}
      <div class="item"><button class="btn sm grow" id="dAddH">+ Ajouter des chasseurs</button></div></div>

    <h3 class="sec">Tirs enregistrés</h3>
    ${d.battues.map(x => { const es = d.entries.filter(e => e.battueId === x.id); return es.length ? `<div class="small" style="font-weight:700;margin:4px 0">${esc(encName(x.enc))}</div><div class="list">${es.map(e => `<div class="item" data-e="${e.id}"><div class="t"><b>${esc(e.species || '—')} · ${OUT[e.outcome] || ''}</b><small>${esc(hunterName(e.hunterId))} (poste ${esc(posteOf(d, e.hunterId) || '?')}) · ${+e.shots || 0} balle(s)${e.time ? ' · ' + esc(e.time) : ''}${e.fall ? ' · 📍 chute' : ''}${e.note ? ' · ' + esc(e.note) : ''}</small></div><span>›</span></div>`).join('')}</div>` : ''; }).join('') || '<div class="small muted">Aucun tir.</div>'}

    <h3 class="sec">Photos de la feuille papier</h3>
    <div class="row">${(d.photos || []).map(ph => `<img src="${ph.data}" data-pic="${ph.id}" style="width:84px;height:84px;object-fit:cover;border-radius:10px;border:1px solid #ccc" alt="photo">`).join('')}<button class="btn alt sm" id="dPhAdd">+ Photo</button></div>
    <button class="btn alt sm noprint" id="dSheet">Feuille papier à imprimer (noms, postes, cases)</button>
    <h3 class="sec">Résumé</h3>
    ${summaryTables(sum)}
    <label class="f">Notes de la journée<textarea id="dNotes">${esc(d.notes || '')}</textarea></label>
    <div class="row noprint"><button class="btn grow" id="dShare">Partager (WhatsApp…)</button><button class="btn alt grow" id="dXls">Excel</button><button class="btn alt grow" id="dPrint">PDF / Imprimer</button></div>
    <button class="btn danger sm noprint" id="dDel">Supprimer la journée</button>
  </div>`, { tall: true, id: 'day' });
  $('#dBack', b).onclick = showTableau;
  $('#dEdit', b).onclick = async () => { const terrs = [...new Set(S.enceintes.map(e => e.territory).filter(Boolean))]; const r = await dialog({ title: 'Journée', html: `<div class="col"><label class="f">Date<input type="date" name="date" value="${d.date}"></label><label class="f">Territoire<select name="terr">${terrs.map(t => `<option ${t === d.territory ? 'selected' : ''}>${esc(t)}</option>`).join('')}<option value="" ${!d.territory ? 'selected' : ''}>Autre / mixte</option></select></label></div>`, ok: 'Enregistrer', cancel: 'Annuler' }); if (r) { d.date = r.date || d.date; d.territory = r.terr; save('days'); showDay(d.id); } };
  $('#dAddB', b).onclick = () => { d.battues.push({ id: uid('b'), enc: $('#dEnc', b).value }); save('days'); showDay(d.id); };
  $$('[data-bdel]', b).forEach(x => x.onclick = async () => { const n = d.entries.filter(e => e.battueId === x.dataset.bdel).length; if (n && !(await confirmDlg('Retirer la battue ?', `${n} tir(s) enregistré(s) dans cette battue seront aussi supprimés.`, 'Retirer'))) return; d.battues = d.battues.filter(y => y.id !== x.dataset.bdel); d.entries = d.entries.filter(e => e.battueId !== x.dataset.bdel); save('days'); showDay(d.id); });
  $$('[data-ph]', b).forEach(i => i.onchange = () => { const v = i.value.trim().toUpperCase(); const clash = Object.entries(d.assign).find(([h, p]) => h !== i.dataset.ph && v && String(p).toUpperCase() === v); d.assign[i.dataset.ph] = v; save('days'); if (clash) toast(`Attention : poste ${v} déjà attribué à ${hunterName(clash[0])}`, 4000); });
  $$('[data-hdel]', b).forEach(x => x.onclick = async () => { const n = d.entries.filter(e => e.hunterId === x.dataset.hdel).length; if (n && !(await confirmDlg('Retirer ce chasseur ?', `${n} tir(s) de ce chasseur seront supprimés de la journée.`, 'Retirer'))) return; delete d.assign[x.dataset.hdel]; d.entries = d.entries.filter(e => e.hunterId !== x.dataset.hdel); save('days'); showDay(d.id); });
  $('#dAddH', b).onclick = () => addHuntersToDay(d);
  $('#dShot', b).onclick = () => editEntry(d, null);
  $$('[data-e]', b).forEach(x => x.onclick = () => editEntry(d, x.dataset.e));
  $('#dPhAdd', b).onclick = async () => { const f = await pickFile('image/*'); if (!f) return; try { const im = await loadImg(await readAsDataURL(f)); const c = toCanvas(im, 2200); d.photos = d.photos || []; d.photos.push({ id: uid('ph'), data: c.toDataURL('image/jpeg', 0.82), at: new Date().toISOString() }); save('days'); showDay(d.id); toast('Photo ajoutée'); } catch (e) { toast('Photo illisible'); } };
  $$('[data-pic]', b).forEach(i => i.onclick = () => viewDayPhoto(d, i.dataset.pic));
  $('#dSheet', b).onclick = () => printSheet(d);
  $('#dNotes', b).onchange = e => { d.notes = e.target.value; save('days'); };
  $('#dShare', b).onclick = () => shareDay(d);
  $('#dXls', b).onclick = () => exportXlsx([d], `Tableau ${d.date} ${d.territory || ''}`.trim());
  $('#dPrint', b).onclick = () => { $('#sheet').classList.add('tall'); setTimeout(() => window.print(), 100); };
  $('#dDel', b).onclick = async () => { if (await confirmDlg('Supprimer la journée ?', `La journée du ${frDate(d.date)} et ses ${d.entries.length} tir(s) seront supprimés de cet appareil.`)) { S.days = S.days.filter(x => x !== d); save('days'); refreshShots(); showTableau(); } };
}
async function addHuntersToDay(d) {
  const avail = S.hunters.filter(h => !(h.id in d.assign)).sort((a, b) => a.name.localeCompare(b.name));
  const r = await dialog({ title: 'Chasseurs du jour', html: `<div class="col">${avail.length ? `<div class="list" style="max-height:40vh;overflow:auto">${avail.map(h => `<label class="item"><input type="checkbox" name="h_${h.id}" style="width:22px;height:22px"><span class="t"><b>${esc(h.name)}</b></span></label>`).join('')}</div>` : '<div class="small muted">Tous les chasseurs de la liste sont déjà ajoutés.</div>'}<label class="f">Nouveau(x) chasseur(s) – un nom par ligne<textarea name="new" placeholder="Prénom Nom"></textarea></label></div>`, ok: 'Ajouter', cancel: 'Annuler' });
  if (!r) return;
  for (const [k, v] of Object.entries(r)) if (k.startsWith('h_') && v) d.assign[k.slice(2)] = '';
  for (const n of (r.new || '').split('\n').map(s => s.trim()).filter(Boolean)) { let h = S.hunters.find(x => x.name.toLowerCase() === n.toLowerCase()); if (!h) { h = { id: uid('h'), name: n, tel: '', note: '' }; S.hunters.push(h); } d.assign[h.id] = d.assign[h.id] || ''; }
  save('days', 'hunters'); showDay(d.id);
}
function editEntry(d, eid, preset = null) {
  const isNew = !eid; const lastB = d.entries.length ? d.entries[d.entries.length - 1].battueId : d.battues[d.battues.length - 1]?.id;
  const e = isNew ? { id: uid('e'), battueId: lastB, hunterId: '', species: 'Sanglier', outcome: 'tué', shots: 1, time: nowTime(), note: '', fall: null, ...(preset || {}) } : { ...d.entries.find(x => x.id === eid) };
  const hs = Object.keys(d.assign).map(h => S.hunters.find(x => x.id === h)).filter(Boolean).sort((a, b) => (parseInt(d.assign[a.id]) || 999) - (parseInt(d.assign[b.id]) || 999));
  const b = Sheet.open(isNew ? 'Nouveau tir' : 'Modifier le tir', `<div class="col">
    <div><div class="small muted" style="font-weight:600;margin-bottom:6px">Battue</div><div class="chips" id="eB">${d.battues.map((x, i) => `<button class="chip ${x.id === e.battueId ? 'on' : ''}" data-b="${x.id}">${i + 1}. ${esc(encName(x.enc))}</button>`).join('')}</div></div>
    <label class="f">Chasseur (poste)<select id="eH" class="inp"><option value="">— choisir —</option>${hs.map(h => `<option value="${h.id}" ${h.id === e.hunterId ? 'selected' : ''}>${esc(d.assign[h.id] ? 'Poste ' + d.assign[h.id] + ' – ' : '')}${esc(h.name)}</option>`).join('')}</select></label>
    <label class="f">Espèce<select id="eS" class="inp">${SPECIES.map(s => `<option ${s === e.species ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
    <div><div class="small muted" style="font-weight:600;margin-bottom:6px">Résultat</div><div class="seg" id="eO"><button data-o="tué" class="k ${e.outcome === 'tué' ? 'on' : ''}">Tué</button><button data-o="blessé" class="w ${e.outcome === 'blessé' ? 'on' : ''}">Blessé</button><button data-o="manqué" class="m ${e.outcome === 'manqué' ? 'on' : ''}">Manqué</button></div></div>
    <div class="row"><div><div class="small muted" style="font-weight:600;margin-bottom:6px">Balles tirées</div><div class="stepper"><button id="eM">−</button><input id="eN" value="${+e.shots || 0}" inputmode="numeric"><button id="eP">+</button></div></div><label class="f grow">Heure<input type="time" id="eT" value="${esc(e.time || '')}"></label></div>
    <div><div class="small muted" style="font-weight:600;margin-bottom:6px">Point de chute / de tir (recherche)</div><div class="row"><span id="eF" class="small">${e.fall ? '📍 ' + fmtLL(e.fall.lat, e.fall.lng) : 'non placé'}</span><button class="btn alt sm" id="eFMap">Placer sur la carte</button><button class="btn alt sm" id="eFGps">À ma position</button>${e.fall ? '<button class="btn alt sm" id="eFX">Retirer</button>' : ''}</div></div>
    <label class="f">Note (sexe, poids, bracelet, rubalise posée…)<textarea id="eNote">${esc(e.note || '')}</textarea></label>
    ${MAX2.includes(e.species) ? '<div class="note">Cerfs : max 2 – prévenir directement Thomas et/ou Simon par téléphone (R.O.I.).</div>' : ''}
    <div class="row"><button class="btn grow" id="eSave">Enregistrer</button>${isNew ? '' : '<button class="btn danger" id="eDel">Supprimer</button>'}</div>
    <button class="btn alt sm" id="eCancel">Retour à la journée</button>
  </div>`, { tall: true, id: 'entry' });
  $$('#eB .chip', b).forEach(c => c.onclick = () => { $$('#eB .chip', b).forEach(x => x.classList.remove('on')); c.classList.add('on'); e.battueId = c.dataset.b; });
  $$('#eO button', b).forEach(c => c.onclick = () => { $$('#eO button', b).forEach(x => x.classList.remove('on')); c.classList.add('on'); e.outcome = c.dataset.o; });
  $('#eM', b).onclick = () => { $('#eN', b).value = Math.max(0, (+$('#eN', b).value || 0) - 1); };
  $('#eP', b).onclick = () => { $('#eN', b).value = (+$('#eN', b).value || 0) + 1; };
  const grab = () => { e.hunterId = $('#eH', b).value; e.species = $('#eS', b).value; e.shots = Math.max(0, parseInt($('#eN', b).value) || 0); e.time = $('#eT', b).value; e.note = $('#eNote', b).value.trim(); };
  $('#eFMap', b).onclick = async () => { grab(); const pm = posteMarker(d, e); if (pm) map.setView([pm.lat, pm.lng], Math.max(map.getZoom(), 17)); const ll = await pickOnMap('Touchez l\'endroit de la chute sur la carte'); e.fall = { lat: ll.lat, lng: ll.lng }; reopen(); };
  $('#eFGps', b).onclick = () => { grab(); if (!GPS.pos) { startGPS(); toast('GPS en cours d\'activation, réessayez.'); return; } e.fall = { lat: GPS.pos.lat, lng: GPS.pos.lng, acc: GPS.pos.acc }; reopen(); };
  if ($('#eFX', b)) $('#eFX', b).onclick = () => { grab(); e.fall = null; reopen(); };
  const reopen = () => { const i = d.entries.findIndex(x => x.id === e.id); const tmpSaved = i >= 0; if (tmpSaved) d.entries[i] = e; else { e._draft = true; d.entries.push(e); } save('days'); editEntry(d, e.id); };
  $('#eSave', b).onclick = () => {
    grab(); if (!e.hunterId) { toast('Choisissez le chasseur.'); return; } if (!e.battueId) { toast('Choisissez la battue.'); return; }
    delete e._draft; const i = d.entries.findIndex(x => x.id === e.id); if (i >= 0) d.entries[i] = e; else d.entries.push(e);
    save('days'); refreshShots();
    const s = summarize([d]); if (s.warn.length && MAX2.includes(e.species) && e.outcome === 'tué') toast(s.warn[0], 5000); else toast('Tir enregistré');
    showDay(d.id);
  };
  if ($('#eDel', b)) $('#eDel', b).onclick = async () => { if (await confirmDlg('Supprimer ce tir ?', 'Cette ligne sera retirée du tableau.')) { d.entries = d.entries.filter(x => x.id !== e.id); save('days'); refreshShots(); showDay(d.id); } };
  $('#eCancel', b).onclick = () => { d.entries = d.entries.filter(x => !x._draft); save('days'); showDay(d.id); };
}
function summarize(days) {
  const s = { killed: 0, wounded: 0, missed: 0, shots: 0, bySp: {}, byH: {}, byEnc: {}, warn: [], days: days.length };
  for (const d of days) {
    for (const hid of Object.keys(d.assign || {})) { s.byH[hid] = s.byH[hid] || { days: new Set(), shots: 0, k: 0, w: 0, sp: {} }; s.byH[hid].days.add(d.id); }
    for (const e of d.entries) {
      if (e._draft) continue;
      const sh = +e.shots || 0; s.shots += sh;
      const h = s.byH[e.hunterId] = s.byH[e.hunterId] || { days: new Set([d.id]), shots: 0, k: 0, w: 0, sp: {} }; h.shots += sh;
      const sp = s.bySp[e.species] = s.bySp[e.species] || { k: 0, w: 0 };
      const enc = (d.battues.find(b => b.id === e.battueId) || {}).enc || '?'; const en = s.byEnc[enc] = s.byEnc[enc] || { k: 0, w: 0 };
      if (e.outcome === 'tué') { s.killed++; sp.k++; h.k++; en.k++; h.sp[e.species] = (h.sp[e.species] || 0) + 1; }
      if (e.outcome === 'blessé') { s.wounded++; sp.w++; h.w++; en.w++; }
      if (e.outcome === 'manqué') s.missed++;
    }
    if (days.length === 1) for (const c of MAX2) { const n = d.entries.filter(e => e.species === c && e.outcome === 'tué').length; if (n >= 2) s.warn.push(`${c} : ${n} tué(s) – maximum 2 atteint${n > 2 ? ' (dépassé !)' : ''}.`); }
    if (days.length === 1) { const w = d.entries.filter(e => e.outcome === 'blessé'); if (w.length) s.warn.push(`${w.length} animal(aux) blessé(s) : baliser l'endroit du tir (rubalise) et prévenir le garde / directeur de battue.`); }
  }
  return s;
}
function summaryTables(s) {
  const sp = Object.entries(s.bySp).sort((a, b) => b[1].k - a[1].k);
  const hs = Object.entries(s.byH).map(([id, v]) => ({ name: hunterName(id), ...v })).sort((a, b) => b.k - a.k || b.shots - a.shots || a.name.localeCompare(b.name));
  return `<div class="scroll"><table class="t"><tr><th>Espèce</th><th class="n">Tués</th><th class="n">Blessés</th></tr>${sp.map(([k, v]) => `<tr><td>${esc(k)}</td><td class="n">${v.k}</td><td class="n">${v.w}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">–</td></tr>'}</table></div>
  <div class="scroll"><table class="t"><tr><th>Chasseur</th>${s.days > 1 ? '<th class="n">Jours</th>' : ''}<th class="n">Balles</th><th class="n">Tués</th><th class="n">Blessés</th><th>Détail</th></tr>${hs.map(h => `<tr><td>${esc(h.name)}</td>${s.days > 1 ? `<td class="n">${h.days.size}</td>` : ''}<td class="n">${h.shots}</td><td class="n">${h.k}</td><td class="n">${h.w}</td><td class="small">${Object.entries(h.sp).map(([k, v]) => `${v} ${esc(k)}`).join(', ')}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">–</td></tr>'}</table></div>`;
}
function dayText(d) {
  const s = summarize([d]);
  const L = [`🦌 Tableau – ${frDate(d.date)}${d.territory ? ' – ' + d.territory : ''}`, `Tués : ${s.killed}${s.wounded ? ` · Blessés : ${s.wounded}` : ''} · Balles : ${s.shots}`];
  const sp = Object.entries(s.bySp).filter(([, v]) => v.k).map(([k, v]) => `${v.k} ${k}`); if (sp.length) L.push(sp.join(', '));
  d.battues.forEach((b, i) => {
    const es = d.entries.filter(e => e.battueId === b.id && !e._draft && e.outcome !== 'manqué'); L.push('', `— ${i + 1}. ${encName(b.enc)} —`);
    if (!es.length) L.push('(rien)');
    for (const e of es) L.push(`• ${e.species} ${e.outcome} – ${hunterName(e.hunterId)} (poste ${posteOf(d, e.hunterId) || '?'})${e.fall && e.outcome === 'blessé' ? ` – chute : https://maps.google.com/?q=${e.fall.lat.toFixed(6)},${e.fall.lng.toFixed(6)}` : ''}`);
  });
  if (s.warn.length) L.push('', ...s.warn.map(w => '⚠️ ' + w));
  if (d.notes) L.push('', d.notes);
  return L.join('\n');
}
async function shareDay(d) {
  const t = dayText(d);
  if (navigator.share) { try { await navigator.share({ text: t }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  const r = await dialog({ title: 'Partager le tableau', html: `<textarea class="inp" style="min-height:200px" readonly>${esc(t)}</textarea>`, ok: 'Ouvrir WhatsApp', cancel: 'Fermer', extra: ['Copier'] });
  if (r === 'x0') navigator.clipboard?.writeText(t).then(() => toast('Copié'));
  else if (r) location.href = 'https://wa.me/?text=' + encodeURIComponent(t);
}
let xlsxLoading = null;
function loadXlsx() { if (window.XLSX) return Promise.resolve(); if (!xlsxLoading) xlsxLoading = new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'vendor/xlsx.full.min.js'; s.onload = res; s.onerror = () => { xlsxLoading = null; rej(new Error('Module Excel indisponible (hors ligne ?)')); }; document.head.appendChild(s); }); return xlsxLoading; }
async function exportXlsx(days, title) {
  try { await loadXlsx(); } catch (e) { dialog({ title: 'Export impossible', html: `<p>${esc(e.message)}</p>` }); return; }
  const rows = [];
  for (const d of days.slice().sort((a, b) => a.date.localeCompare(b.date))) for (const e of d.entries) {
    if (e._draft) continue; const b = d.battues.find(x => x.id === e.battueId); const bi = d.battues.indexOf(b) + 1;
    rows.push({ Date: d.date, Territoire: d.territory || '', Battue: bi || '', Enceinte: b ? encName(b.enc) : '', Chasseur: hunterName(e.hunterId), Poste: posteOf(d, e.hunterId), Espèce: e.species, Résultat: OUT[e.outcome] || e.outcome, Balles: +e.shots || 0, Heure: e.time || '', 'Chute lat': e.fall ? +e.fall.lat.toFixed(6) : '', 'Chute long': e.fall ? +e.fall.lng.toFixed(6) : '', Note: e.note || '' });
  }
  const s = summarize(days);
  const hs = Object.entries(s.byH).map(([id, v]) => ({ Chasseur: hunterName(id), Jours: v.days.size, Balles: v.shots, Tués: v.k, Blessés: v.w, Détail: Object.entries(v.sp).map(([k, n]) => `${n} ${k}`).join(', ') })).sort((a, b) => b.Tués - a.Tués);
  const sp = Object.entries(s.bySp).map(([k, v]) => ({ Espèce: k, Tués: v.k, Blessés: v.w }));
  const en = Object.entries(s.byEnc).map(([k, v]) => ({ Enceinte: encName(k), Tués: v.k, Blessés: v.w }));
  const postes = days.length === 1 ? Object.entries(days[0].assign).map(([h, p]) => ({ Chasseur: hunterName(h), Poste: p })).sort((a, b) => (parseInt(a.Poste) || 999) - (parseInt(b.Poste) || 999)) : null;
  const wb = XLSX.utils.book_new();
  const add = (data, name, hdr) => { const ws = XLSX.utils.json_to_sheet(data.length ? data : [Object.fromEntries(hdr.map(h => [h, '']))], { header: hdr }); ws['!cols'] = hdr.map(h => ({ wch: Math.max(10, h.length + 2) })); XLSX.utils.book_append_sheet(wb, ws, name); };
  add(rows, 'Tirs', ['Date', 'Territoire', 'Battue', 'Enceinte', 'Chasseur', 'Poste', 'Espèce', 'Résultat', 'Balles', 'Heure', 'Chute lat', 'Chute long', 'Note']);
  add(hs, 'Par chasseur', ['Chasseur', 'Jours', 'Balles', 'Tués', 'Blessés', 'Détail']);
  add(sp, 'Par espèce', ['Espèce', 'Tués', 'Blessés']);
  add(en, 'Par enceinte', ['Enceinte', 'Tués', 'Blessés']);
  if (postes) add(postes, 'Postes', ['Chasseur', 'Poste']);
  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  await saveFile(new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), title.replace(/[\/\\:*?"<>|]/g, '-') + '.xlsx');
}
function showSeason(season) {
  const seasons = [...new Set(S.days.map(d => seasonOf(d.date)))].sort().reverse();
  season = season || seasons[0] || seasonOf(todayStr());
  const days = S.days.filter(d => seasonOf(d.date) === season);
  const s = summarize(days);
  const en = Object.entries(s.byEnc).sort((a, b) => b[1].k - a[1].k);
  const b = Sheet.open('Totaux de la saison', `<div class="col">
    <div class="row"><button class="btn alt sm" id="sBack">‹ Tableau</button><select class="inp grow" id="sSel">${(seasons.length ? seasons : [season]).map(x => `<option ${x === season ? 'selected' : ''}>${x}</option>`).join('')}</select></div>
    <div class="kpi"><div><b>${s.killed}</b><span>tués</span></div><div><b>${s.wounded}</b><span>blessés</span></div><div><b>${days.length}</b><span>journées</span></div></div>
    <div class="small muted">${s.shots} balles tirées · saison du 1<sup>er</sup> juillet au 30 juin</div>
    ${summaryTables(s)}
    <div class="scroll"><table class="t"><tr><th>Enceinte</th><th class="n">Tués</th><th class="n">Blessés</th></tr>${en.map(([k, v]) => `<tr><td>${esc(encName(k))}</td><td class="n">${v.k}</td><td class="n">${v.w}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">–</td></tr>'}</table></div>
    <div class="row noprint"><button class="btn grow" id="sXls">Exporter en Excel</button><button class="btn alt grow" id="sPrint">PDF / Imprimer</button></div>
  </div>`, { tall: true, id: 'season' });
  $('#sBack', b).onclick = showTableau; $('#sSel', b).onchange = e => showSeason(e.target.value);
  $('#sXls', b).onclick = () => exportXlsx(days, `Tableau saison ${season}`);
  $('#sPrint', b).onclick = () => setTimeout(() => window.print(), 100);
}
function showHunters() {
  const hs = S.hunters.slice().sort((a, b) => a.name.localeCompare(b.name));
  const b = Sheet.open(`Chasseurs (${hs.length})`, `<div class="col">
    <div class="row"><button class="btn alt sm" id="hBack">‹ Tableau</button><span class="grow"></span><button class="btn sm" id="hAdd">+ Ajouter</button><button class="btn alt sm" id="hImp">Importer (Excel/CSV)</button></div>
    <div class="list">${hs.map(h => `<div class="item" data-id="${h.id}"><div class="t"><b>${esc(h.name)}</b><small>${esc(h.tel || '')}${h.note ? ' · ' + esc(h.note) : ''}</small></div><span>›</span></div>`).join('') || '<div class="item muted">Aucun chasseur. Ajoutez-les ou importez votre fichier.</div>'}</div></div>`, { tall: true, id: 'hunters' });
  $('#hBack', b).onclick = showTableau; $('#hAdd', b).onclick = () => editHunter(null); $('#hImp', b).onclick = importHunters;
  $$('.item[data-id]', b).forEach(i => i.onclick = () => editHunter(i.dataset.id));
}
async function editHunter(id) {
  const h = id ? S.hunters.find(x => x.id === id) : { id: uid('h'), name: '', tel: '', note: '' };
  const used = id ? S.days.filter(d => id in (d.assign || {})).length : 0;
  const r = await dialog({ title: id ? 'Chasseur' : 'Nouveau chasseur', html: `<div class="col"><label class="f">Nom<input name="name" value="${esc(h.name)}"></label><label class="f">Téléphone<input name="tel" value="${esc(h.tel || '')}" inputmode="tel"></label><label class="f">Note<input name="note" value="${esc(h.note || '')}"></label></div>`, ok: 'Enregistrer', cancel: 'Annuler', extra: id ? ['Supprimer'] : [] });
  if (r === 'x0') { if (used) { dialog({ title: 'Suppression impossible', html: `<p>Ce chasseur figure dans ${used} journée(s). Retirez-le d'abord de ces journées.</p>` }); return; } if (await confirmDlg('Supprimer ce chasseur ?', h.name)) { S.hunters = S.hunters.filter(x => x.id !== id); save('hunters'); } showHunters(); return; }
  if (!r || !r.name.trim()) { showHunters(); return; }
  h.name = r.name.trim(); h.tel = r.tel.trim(); h.note = r.note.trim();
  if (!id) S.hunters.push(h); save('hunters'); showHunters();
}
async function importHunters() {
  const f = await pickFile('.xlsx,.xls,.csv,.txt'); if (!f) return;
  let rows;
  try {
    if (/\.(csv|txt)$/i.test(f.name)) { const t = await readAsText(f); const sep = (t.match(/;/g) || []).length > (t.match(/,/g) || []).length ? ';' : ','; rows = t.split(/\r?\n/).filter(l => l.trim()).map(l => l.split(sep).map(c => c.replace(/^"|"$/g, '').trim())); }
    else { await loadXlsx(); const wb = XLSX.read(await readAsBuf(f), { type: 'array' }); rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' }).map(r => r.map(c => String(c).trim())); }
  } catch (e) { dialog({ title: 'Fichier illisible', html: `<p>${esc(e.message || e)}</p>` }); return; }
  rows = rows.filter(r => r.some(Boolean)); if (!rows.length) { toast('Fichier vide'); return; }
  const head = rows[0].map(c => c.toLowerCase());
  let ni = head.findIndex(c => /nom|name|chasseur|naam/.test(c)), pi = head.findIndex(c => /pr[ée]nom|first|voornaam/.test(c)), ti = head.findIndex(c => /t[ée]l|gsm|phone|portable/.test(c));
  const hasHead = ni >= 0 || ti >= 0; if (ni < 0) ni = 0; if (pi === ni) pi = -1;
  const data = (hasHead ? rows.slice(1) : rows).map(r => ({ name: [pi >= 0 ? r[pi] : '', r[ni]].filter(Boolean).join(' ').trim(), tel: ti >= 0 ? r[ti] : '' })).filter(x => x.name);
  const fresh = data.filter(x => !S.hunters.some(h => h.name.toLowerCase() === x.name.toLowerCase()));
  const r = await dialog({ title: 'Importer des chasseurs', html: `<p>${data.length} nom(s) trouvé(s), dont <b>${fresh.length} nouveau(x)</b>.</p><div class="list" style="max-height:40vh;overflow:auto">${data.map(x => `<div class="item"><div class="t"><b>${esc(x.name)}</b><small>${esc(x.tel)}</small></div></div>`).join('')}</div>`, ok: `Ajouter ${fresh.length}`, cancel: 'Annuler' });
  if (!r) return; fresh.forEach(x => S.hunters.push({ id: uid('h'), name: x.name, tel: x.tel, note: '' })); save('hunters'); showHunters(); toast(`${fresh.length} chasseur(s) ajouté(s)`);
}
/* points de chute sur la carte (journée active) */
function refreshShots() {
  L_.shots.clearLayers(); const d = dayById(S.settings.activeDay); if (!d) return;
  for (const e of d.entries) {
    if (!e.fall || e._draft) continue;
    const col = e.outcome === 'blessé' ? '#ef6c00' : e.outcome === 'tué' ? '#c62828' : '#666';
    const ic = L.divIcon({ className: 'mk', iconSize: [34, 34], iconAnchor: [17, 17], html: `<svg viewBox="0 0 34 34" width="34" height="34"><circle cx="17" cy="17" r="11" fill="#fff" fill-opacity=".85" stroke="${col}" stroke-width="3"/><path d="M17 1v10M17 23v10M1 17h10M23 17h10" stroke="${col}" stroke-width="3"/><circle cx="17" cy="17" r="3.5" fill="${col}"/></svg>` });
    L.marker([e.fall.lat, e.fall.lng], { icon: ic, zIndexOffset: 800 }).on('click', () => {
      const pm = posteMarker(d, e);
      const bb = Sheet.open(`${e.species} ${e.outcome}`, `<div class="col"><div>${esc(hunterName(e.hunterId))} – poste ${esc(posteOf(d, e.hunterId) || '?')} · ${esc(encName((d.battues.find(b => b.id === e.battueId) || {}).enc))}</div><div class="small muted">${fmtLL(e.fall.lat, e.fall.lng)}${pm ? ` · à ${fmtDist(distM(pm, e.fall))} du poste` : ''}${GPS.pos ? ` · à ${fmtDist(distM(GPS.pos, e.fall))} de vous` : ''}</div>${e.note ? `<div class="note">${esc(e.note)}</div>` : ''}<div class="row"><button class="btn sm" id="fE">Ouvrir le tir</button>${pm ? '<button class="btn alt sm" id="fP">Voir le poste</button>' : ''}</div></div>`);
      $('#fE', bb).onclick = () => { setTab('tableau', true); editEntry(d, e.id); };
      if ($('#fP', bb)) $('#fP', bb).onclick = () => openMarker(pm.id);
    }).addTo(L_.shots);
  }
}

function viewDayPhoto(d, pid) {
  const ph = (d.photos || []).find(x => x.id === pid); if (!ph) return;
  const f = $('#full'); f.classList.remove('hidden');
  f.innerHTML = `<div class="bar"><h2>Feuille du ${esc(frDate(d.date))}</h2><button class="btn danger sm" id="pvDel">Supprimer</button><button class="btn alt sm" id="pvClose">Fermer</button></div><div class="body" style="padding:0;background:#222;position:relative"><div id="pvMap" style="position:absolute;inset:0"></div></div>`;
  loadImg(ph.data).then(im => {
    const om = L.map('pvMap', { crs: L.CRS.Simple, minZoom: -5, maxZoom: 3, zoomControl: false, attributionControl: false });
    const bb = [[-im.height, 0], [0, im.width]]; L.imageOverlay(im.src, bb).addTo(om); om.fitBounds(bb);
    const close = () => { om.remove(); f.classList.add('hidden'); f.innerHTML = ''; };
    $('#pvClose').onclick = close;
    $('#pvDel').onclick = async () => { if (await confirmDlg('Supprimer la photo ?', 'La photo sera retirée de cette journée.')) { d.photos = d.photos.filter(x => x.id !== pid); save('days'); close(); showDay(d.id); } };
  });
}
function printSheet(d) {
  const hs = Object.keys(d.assign || {}).map(h => S.hunters.find(x => x.id === h)).filter(Boolean).sort((a, b) => (parseInt(d.assign[a.id]) || 999) - (parseInt(d.assign[b.id]) || 999));
  const nb = Math.max(d.battues.length, 3);
  const cols = Array.from({ length: nb }, (_, i) => d.battues[i] ? `${i + 1}. ${esc(encName(d.battues[i].enc))}` : `${i + 1}. ……………`);
  const rows = hs.map(h => ({ p: d.assign[h.id] || '', n: h.name })).concat(Array.from({ length: Math.max(4, 22 - hs.length) }, () => ({ p: '', n: '' })));
  const b = Sheet.open('Feuille papier', `<div class="col">
    <div class="row noprint"><button class="btn alt sm" id="psBack">‹ Journée</button><button class="btn sm" id="psPrint">Imprimer / PDF</button></div>
    <div style="font-size:12px">
    <h2 style="margin:0 0 4px">Tableau de chasse – ${esc(frDate(d.date))} – ${esc(d.territory || '')}</h2>
    <div class="small">Par battue : espèce · résultat (T = tué, B = blessé, M = manqué) · nombre de balles. Blessé : baliser (rubalise) et prévenir.</div>
    <table class="t" style="font-size:12px;margin-top:6px;border:1px solid #999"><tr><th style="width:42px">Poste</th><th>Chasseur</th>${cols.map(c => `<th>${c}<br><span style="font-weight:400">espèce · T/B/M · balles</span></th>`).join('')}</tr>
    ${rows.map(r => `<tr style="height:30px"><td style="border:1px solid #bbb;text-align:center;font-weight:700">${esc(r.p)}</td><td style="border:1px solid #bbb">${esc(r.n)}</td>${cols.map(() => '<td style="border:1px solid #bbb"></td>').join('')}</tr>`).join('')}</table>
    <div class="small" style="margin-top:8px">Contacts : ${(S.contacts || []).map(c => esc(c.name + ' ' + c.tel)).join(' · ')}</div></div></div>`, { tall: true, id: 'printsheet' });
  $('#psBack', b).onclick = () => showDay(d.id); $('#psPrint', b).onclick = () => setTimeout(() => window.print(), 100);
}
/* ---------- Sauvegarde, hors ligne, réglages ---------- */
function exportObj() { return { format: 'gc-chasse', version: 1, kind: 'backup', app: APP_VERSION, exportedAt: new Date().toISOString(), maps: S.maps, markers: S.markers, enceintes: S.enceintes, hunters: S.hunters, days: S.days, contacts: S.contacts, settings: { base: S.settings.base } }; }
async function doBackup() {
  const blob = new Blob([JSON.stringify(exportObj())], { type: 'application/json' });
  const ok = await saveFile(blob, `chasse-sauvegarde-${todayStr()}.json`);
  if (ok) { S.settings.lastBackup = new Date().toISOString(); save('settings'); toast('Sauvegarde créée'); if (Sheet.cur === 'more') showMore(); }
}
async function restoreFile() {
  const f = await pickFile('.json,application/json'); if (!f) return;
  let o; try { o = JSON.parse(await readAsText(f)); } catch (e) { dialog({ title: 'Fichier illisible', html: '<p>Ce n\'est pas une sauvegarde valide.</p>' }); return; }
  await importData(o);
}
async function importData(o) {
  if (!o || o.format !== 'gc-chasse') { dialog({ title: 'Fichier non reconnu', html: '<p>Ce fichier ne provient pas de cette application.</p>' }); return false; }
  const n = k => (o[k] || []).length;
  if (o.kind === 'pack') (o.maps || []).forEach(m => m.hidden = true);
  const r = await dialog({ title: o.kind === 'pack' ? 'Charger les données' : 'Restaurer une sauvegarde', html: `<p>Contenu : ${n('maps')} carte(s), ${n('markers')} repère(s)/postes, ${n('enceintes')} enceinte(s), ${n('hunters')} chasseur(s), ${n('days')} journée(s).</p><p><b>Fusionner</b> ajoute et met à jour sans rien effacer. <b>Remplacer</b> efface d'abord tout ce qui est sur cet appareil.</p>`, ok: 'Fusionner', cancel: 'Annuler', extra: ['Remplacer tout'] });
  if (!r) return false;
  if (r === 'x0' && !(await confirmDlg('Tout remplacer ?', 'Toutes les données actuelles de cet appareil seront effacées et remplacées par le fichier.', 'Remplacer'))) return false;
  for (const k of ['maps', 'markers', 'enceintes', 'hunters', 'days', 'contacts']) {
    const inc = o[k] || [];
    if (r === 'x0') S[k] = inc.slice();
    else { const idx = new Map(S[k].map((x, i) => [x.id || x.name, i])); for (const x of inc) { const key = x.id || x.name; if (idx.has(key)) S[k][idx.get(key)] = x; else S[k].push(x); } }
  }
  CAL.clear(); save('maps', 'markers', 'enceintes', 'hunters', 'days', 'contacts');
  refreshAll(); toast('Données chargées'); return true;
}
/* Pack chiffré Grand Chevetogne (déposé à côté de l'app, illisible sans la phrase secrète) */
async function loadPack() {
  const r = await dialog({ title: 'Données Grand Chevetogne', html: '<p>Entrez la phrase secrète reçue pour charger vos cartes calées, postes, enceintes et parkings.</p><input class="inp" name="p" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="phrase secrète">', ok: 'Charger', cancel: 'Annuler' });
  if (!r || !r.p) return;
  try {
    toast('Téléchargement et déchiffrement…', 8000);
    const buf = new Uint8Array(await (await fetch('data/pack.bin', { cache: 'no-store' })).arrayBuffer());
    const salt = buf.slice(0, 16), iv = buf.slice(16, 28), ct = buf.slice(28);
    const km = await crypto.subtle.importKey('raw', new TextEncoder().encode(r.p.trim().toLowerCase()), 'PBKDF2', false, ['deriveKey']);
    const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 250000, hash: 'SHA-256' }, km, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
    let plain;
    try { plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct); } catch (e) { $('#toast').classList.add('hidden'); dialog({ title: 'Phrase incorrecte', html: '<p>Impossible de déchiffrer avec cette phrase. Vérifiez l\'orthographe.</p>' }); return; }
    const txt = await new Response(new Blob([plain]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
    $('#toast').classList.add('hidden');
    if (await importData(JSON.parse(txt))) { S.settings.packLoaded = new Date().toISOString(); save('settings'); setTimeout(fitAll, 300); Sheet.close(); }
  } catch (e) { dialog({ title: 'Chargement impossible', html: `<p>${esc(e.message || e)}</p><p class="small">Une connexion internet est nécessaire pour ce premier chargement.</p>` }); }
}

/* Téléchargement des fonds pour usage hors ligne */
const TILE_CACHE = 'tiles-v1';
let dlAbort = false;
function tilesFor(b, z0, z1) {
  const out = [];
  for (let z = z0; z <= z1; z++) {
    const n = 2 ** z, tx = lng => Math.floor((lng + 180) / 360 * n), ty = lat => { const r = toRad(lat); return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n); };
    for (let x = tx(b.getWest()); x <= tx(b.getEast()); x++) for (let y = ty(b.getNorth()); y <= ty(b.getSouth()); y++) out.push({ x, y, z });
  }
  return out;
}
async function offlineDownload() {
  const tb = territoryBounds(); if (!tb) { toast('Aucun territoire à télécharger.'); return; }
  const b = tb.pad(0.12);
  const opts = Object.entries(BASES).filter(([, v]) => v.offline);
  const r = await dialog({ title: 'Cartes hors ligne', html: `<p>Télécharge les fonds de carte de vos territoires (zone de ${fmt1(distM(b.getSouthWest(), b.getSouthEast()) / 1000)} × ${fmt1(distM(b.getSouthWest(), b.getNorthWest()) / 1000)} km) pour les consulter sans réseau. Vos cartes importées et repères sont déjà sur l'appareil.</p>
    ${opts.map(([k, v]) => `<label class="item"><input type="checkbox" name="L_${k}" ${k === 'topo' ? 'checked' : ''} style="width:22px;height:22px"><span class="t"><b>${v.name}</b><small>${tilesFor(b, 12, Math.min(v.maxZ, k === 'topo' ? 17 : 18)).length} tuiles</small></span></label>`).join('')}
    <p class="small muted">Utilisez le Wi-Fi. La photo aérienne est plus lourde (≈ 20–30 Ko par tuile).</p>`, ok: 'Télécharger', cancel: 'Annuler' });
  if (!r) return;
  const jobs = [];
  for (const [k, v] of opts) if (r['L_' + k]) for (const t of tilesFor(b, 12, Math.min(v.maxZ, k === 'topo' ? 17 : 18))) jobs.push(v.url(t));
  if (!jobs.length) return;
  const cache = await caches.open(TILE_CACHE);
  let done = 0, fail = 0, skipped = 0; dlAbort = false;
  const box = Sheet.open('Téléchargement hors ligne', `<div class="col"><div class="progress"><div id="dlBar"></div></div><div id="dlTxt" class="small"></div><button class="btn alt" id="dlStop">Arrêter</button></div>`, { id: 'dl' });
  $('#dlStop', box).onclick = () => { dlAbort = true; };
  const upd = () => { const p = (done + fail) / jobs.length * 100; const bar = $('#dlBar'); if (bar) bar.style.width = p + '%'; const t = $('#dlTxt'); if (t) t.textContent = `${done + fail} / ${jobs.length} tuiles${skipped ? ` (${skipped} déjà présentes)` : ''}${fail ? ` · ${fail} échec(s)` : ''}`; };
  let i = 0;
  const worker = async () => { while (i < jobs.length && !dlAbort) { const u = jobs[i++]; try { if (await cache.match(u, { ignoreVary: true })) { skipped++; done++; } else { const res = await fetch(u, { mode: 'cors' }); if (res.ok) { await cache.put(u, res); done++; } else fail++; } } catch (e) { fail++; } if ((done + fail) % 10 === 0) upd(); } };
  await Promise.all(Array.from({ length: 6 }, worker)); upd();
  S.settings.offlineAt = new Date().toISOString(); save('settings');
  const t = $('#dlTxt'); if (t) t.innerHTML += dlAbort ? '<br>Arrêté.' : `<br><b>Terminé.</b> ${fail ? 'Relancez pour réessayer les tuiles manquantes.' : 'Les fonds sont disponibles sans réseau.'}`;
  const s = $('#dlStop'); if (s) { s.textContent = 'Fermer'; s.onclick = () => Sheet.close(); }
}
async function storageInfo() {
  let txt = '';
  try { const e = await navigator.storage.estimate(); txt = `${fmt1((e.usage || 0) / 1048576)} Mo utilisés`; if (navigator.storage.persisted) txt += (await navigator.storage.persisted()) ? ' · stockage protégé' : ' · stockage non garanti'; } catch (e) {}
  const el = $('#stInfo'); if (el) el.textContent = txt;
}
function showMore() {
  const lb = S.settings.lastBackup;
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const b = Sheet.open('Plus', `<div class="col">
    <div class="note"><b>Données privées, sur cet appareil uniquement.</b> Cartes, calibrations, repères et tableau sont enregistrés dans ce téléphone. Il n'y a <b>aucune synchronisation</b> avec un compte ou un autre appareil. Exportez régulièrement une sauvegarde.</div>
    <div class="small muted">Dernière sauvegarde : ${lb ? frDate(lb.slice(0, 10)) : '<b style="color:#c62828">jamais</b>'} · <span id="stInfo"></span></div>
    <div class="row"><button class="btn grow" id="oBak">Exporter une sauvegarde</button><button class="btn alt grow" id="oRes">Restaurer</button></div>
    <button class="btn alt" id="oPack">Charger les données Grand Chevetogne</button>
    <h3 class="sec">Hors ligne</h3>
    <div class="small muted">${S.settings.offlineAt ? 'Fonds téléchargés le ' + frDate(S.settings.offlineAt.slice(0, 10)) : 'Fonds de carte pas encore téléchargés.'}</div>
    <button class="btn" id="oOff">Télécharger les fonds de mes territoires</button>
    ${standalone ? '' : `<div class="note">Pour l'installer : dans Safari, touchez <b>Partager</b> puis <b>Sur l'écran d'accueil</b>. L'application s'ouvre ensuite en plein écran et fonctionne hors ligne.</div>`}
    <h3 class="sec">Contacts (feuille de postage)</h3>
    <div class="list">${(S.contacts || []).map(c => `<div class="item"><div class="t"><b>${esc(c.name)}</b><small>${esc(c.tel)}</small></div><a class="btn alt sm" href="tel:${esc(c.tel.replace(/[^\d+]/g, ''))}">Appeler</a></div>`).join('') || '<div class="item muted">–</div>'}</div>
    <h3 class="sec">À propos</h3>
    <div class="small muted">Chasse GC ${APP_VERSION}. Fonds : IGN-NGI CartoWeb, SPW Géoportail de la Wallonie, OpenStreetMap. La précision du GPS (cercle bleu) et l'alignement des cartes importées sont indiqués séparément ; aucune précision métrique n'est garantie.</div>
    <button class="btn danger sm" id="oWipe">Effacer toutes les données de cet appareil</button>
  </div>`, { tall: true, id: 'more' });
  storageInfo();
  $('#oBak', b).onclick = doBackup; $('#oRes', b).onclick = restoreFile; $('#oPack', b).onclick = loadPack; $('#oOff', b).onclick = offlineDownload;
  $('#oWipe', b).onclick = async () => { if (await confirmDlg('Tout effacer ?', 'Cartes, repères, journées et chasseurs seront définitivement effacés de cet appareil. Exportez une sauvegarde avant si nécessaire.', 'Tout effacer')) { for (const k of COLLS) S[k] = k === 'settings' ? {} : []; CAL.clear(); save(...COLLS); refreshAll(); Sheet.close(); toast('Données effacées'); } };
}

/* Couches */
function showLayers() {
  const b = Sheet.open('Couches', `<div class="col">
    <div class="small muted" style="font-weight:600">Fond de carte</div>
    <div class="chips">${Object.entries(BASES).map(([k, v]) => `<button class="chip ${k === baseKey ? 'on' : ''}" data-b="${k}">${v.name}</button>`).join('')}</div>
    <div class="small muted" style="font-weight:600;margin-top:6px">Afficher</div>
    <label class="item list"><input type="checkbox" id="lyMaps" ${S.maps.some(m => !m.hidden) ? 'checked' : ''} style="width:22px;height:22px"><span class="t"><b>Afficher les cartes papier</b></span></label>
    <label class="item list"><input type="checkbox" id="lyEnc" ${S.settings.showEnc !== false ? 'checked' : ''} style="width:22px;height:22px"><span class="t"><b>Enceintes</b><small>contours approximatifs (postes reliés)</small></span></label>
    <label class="item list"><input type="checkbox" id="lyPst" ${S.settings.showPostes !== false ? 'checked' : ''} style="width:22px;height:22px"><span class="t"><b>Postes</b><small>visibles à partir d'un zoom rapproché</small></span></label>
    <label class="item list"><input type="checkbox" id="lyFade" ${S.settings.fadeZoom !== false ? 'checked' : ''} style="width:22px;height:22px"><span class="t"><b>Estomper les cartes papier en zoom rapproché</b><small>le fond IGN / la photo aérienne restent nets</small></span></label>
    ${S.maps.map(m => `<label class="f">${esc(m.name)} – transparence<input type="range" min="0" max="1" step="0.05" value="${m.opacity ?? .85}" data-op="${m.id}"></label>`).join('')}
  </div>`, { id: 'layers' });
  $$('[data-b]', b).forEach(c => c.onclick = () => { setBase(c.dataset.b); showLayers(); });
  $('#lyMaps', b).onchange = e => { S.maps.forEach(m => m.hidden = !e.target.checked); save('maps'); refreshCalMaps(); };
  $('#lyFade', b).onchange = e => { S.settings.fadeZoom = e.target.checked; save('settings'); fadeCal(); };
  $('#lyEnc', b).onchange = e => { S.settings.showEnc = e.target.checked; save('settings'); refreshEnceintes(); };
  $('#lyPst', b).onchange = e => { S.settings.showPostes = e.target.checked; save('settings'); refreshPostes(); };
  $$('[data-op]', b).forEach(r => r.oninput = () => setMapOpacity(S.maps.find(m => m.id === r.dataset.op), +r.value));
}

/* Onglets */
function setTab(t, keep) {
  $$('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
  if (keep) return;
  if (t === 'map') return;
  if (t === 'markers') showMarkerList();
  if (t === 'tableau') { const d = dayById(S.settings.activeDay); d && d.date === todayStr() ? showDay(d.id) : showTableau(); }
  if (t === 'maps') showMaps();
  if (t === 'more') showMore();
}
function refreshAll() { refreshCalMaps(); refreshMarkers(); refreshEnceintes(); refreshShots(); }

async function init() {
  try { await DB.open(); await loadAll(); }
  catch (e) { document.body.innerHTML = `<div style="padding:30px;color:#fff">Stockage local indisponible (navigation privée ?). L'application a besoin d'enregistrer les données sur l'appareil.<br><small>${esc(e.message || e)}</small></div>`; return; }
  if (!S.settings.mig120) { S.maps.forEach(m => m.hidden = true); if (!S.settings.base || S.settings.base === 'topo') S.settings.base = 'ortho'; S.settings.mig120 = true; save('maps'); save('settings'); }
  initMap(); refreshAll();
  map.on('dragstart', () => { if (GPS.follow) { GPS.follow = false; locBtn(); } });
  $('#bZoomIn').onclick = () => map.zoomIn(); $('#bZoomOut').onclick = () => map.zoomOut();
  $('#bFit').onclick = () => { GPS.follow = false; locBtn(); fitAll(); };
  $('#bLocate').onclick = () => { if (GPS.state === 'on') { GPS.follow = true; map.setView([GPS.pos.lat, GPS.pos.lng], Math.max(map.getZoom(), 16)); locBtn(); } else startGPS(); };
  $('#bCompass').onclick = onCompass; $('#bLayers').onclick = showLayers;
  $('#sheetClose').onclick = () => Sheet.close(); $('#sheetMin').onclick = () => $('#sheet').classList.toggle('mini');
  $('#sheet header').addEventListener('click', e => { if (e.target.closest('button')) return; $('#sheet').classList.toggle('mini'); });
  $$('#tabs button').forEach(b => b.onclick = () => { if (b.dataset.tab === 'map') { Sheet.close(); return; } setTab(b.dataset.tab); });
  setInterval(() => { if (GPS.pos) { GPS.pos.age = Date.now() - GPS.pos.t; if (GPS.pos.age > 30000) readout(); } }, 10000);
  if (!S.markers.length && !S.maps.length) {
    const r = await dialog({ title: 'Bienvenue', html: `<p>Vos cartes, repères et tableau seront enregistrés <b>uniquement sur cet appareil</b> (pas de synchronisation).</p><p>Pour démarrer avec les cartes calées et les postes du Grand Chevetogne, chargez les données (phrase secrète) ou restaurez une sauvegarde.</p>`, ok: 'Charger les données', cancel: 'Plus tard', extra: ['Restaurer un fichier'] });
    if (r === true) loadPack(); else if (r === 'x0') restoreFile();
  } else if (!S.settings.view) fitAll();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}
document.addEventListener('DOMContentLoaded', init);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && dirty.size) flush(); });
