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
