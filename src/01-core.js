/* Chasse GC — application personnelle de cartographie et tableau de chasse.
   Toutes les données restent sur l'appareil (IndexedDB). Aucune synchronisation. */
'use strict';
const APP_VERSION = '1.1.0';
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
