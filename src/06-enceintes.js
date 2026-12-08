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
