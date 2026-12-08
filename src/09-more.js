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
