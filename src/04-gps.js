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
