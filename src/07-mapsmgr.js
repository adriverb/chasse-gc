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
