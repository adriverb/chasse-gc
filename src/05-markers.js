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
