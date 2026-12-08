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
