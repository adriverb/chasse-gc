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
