// Area picker on a 2D map (Leaflet + Esri imagery): click to choose a centre, or drag to draw a square.
// Returns { lat, lon, size } or null on cancel.
import { tr } from './lang.js?v=lang2';
import { createGeo } from './geo.js';

const LEAFLET = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/';
let leafletReady = null;
function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  leafletReady ||= new Promise((resolve, reject) => {
    const css = document.createElement('link');
    css.rel = 'stylesheet'; css.href = LEAFLET + 'leaflet.css';
    document.head.appendChild(css);
    const js = document.createElement('script');
    js.src = LEAFLET + 'leaflet.js';
    js.onload = () => resolve(window.L);
    js.onerror = () => reject(new Error('تعذّر تحميل Leaflet'));
    document.head.appendChild(js);
  });
  return leafletReady;
}

let map = null, rect = null, pending = null;
const MIN = 500, MAX = 4000;
const $ = (id) => document.getElementById(id);

function squareBounds(L, lat, lon, size) {
  const b = createGeo(lat, lon).bbox(size);
  return L.latLngBounds([b.south, b.west], [b.north, b.east]);
}

export async function openPicker({ sites = [], current } = {}) {
  const L = await loadLeaflet();
  const box = $('picker');
  box.classList.remove('hidden');
  let sel = current ? { ...current } : { lat: 23.13, lon: 53.78, size: 2000 };

  if (!map) {
    map = L.map('picker-map', { zoomControl: true, attributionControl: true }).setView([23.05, 53.95], 10);
    L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
      maxZoom: 18, attribution: 'Esri, Maxar, Earthstar Geographics',
    }).addTo(map);
    for (const s of sites) {
      L.circleMarker([s.lat, s.lon], { radius: 6, color: '#f2a541', weight: 2, fillOpacity: 0.8 })
        .bindTooltip(s.name, { direction: 'top' }).addTo(map)
        .on('click', (e) => { L.DomEvent.stopPropagation(e); setSel({ lat: s.lat, lon: s.lon, size: s.size }); });
    }
    // Draw a square by dragging (when drawing mode is on, or with Shift)
    let start = null, drawing = false;
    map.on('mousedown', (e) => {
      if (!(box.dataset.draw === '1' || e.originalEvent.shiftKey)) return;
      drawing = true; start = e.latlng; map.dragging.disable();
    });
    map.on('mousemove', (e) => {
      if (!drawing) return;
      const s = fromCorners(start, e.latlng);
      showRect(s);
    });
    map.on('mouseup', (e) => {
      if (!drawing) return;
      drawing = false; map.dragging.enable();
      const s = fromCorners(start, e.latlng);
      if (s.size >= 100) setSel(s); else setSel({ ...sel, lat: e.latlng.lat, lon: e.latlng.lng });
    });
    map.on('click', (e) => { if (box.dataset.draw !== '1' && !e.originalEvent.shiftKey) setSel({ ...sel, lat: e.latlng.lat, lon: e.latlng.lng }); });
    $('picker-draw').addEventListener('click', () => {
      box.dataset.draw = box.dataset.draw === '1' ? '0' : '1';
      $('picker-draw').classList.toggle('on', box.dataset.draw === '1');
    });
    $('picker-size').addEventListener('input', () => setSel({ ...sel, size: +$('picker-size').value }));
    $('picker-ok').addEventListener('click', () => close(sel));
    $('picker-cancel').addEventListener('click', () => close(null));
  }
  setTimeout(() => map.invalidateSize(), 50);
  setSel(sel, true);

  function fromCorners(a, b) {
    const lat = (a.lat + b.lat) / 2, lon = (a.lng + b.lng) / 2;
    const g = createGeo(lat, lon);
    const p = g.toLocal(a.lat, a.lng), q = g.toLocal(b.lat, b.lng);
    const size = Math.max(Math.abs(p.x - q.x), Math.abs(p.z - q.z));
    return { lat, lon, size: Math.round(Math.min(MAX, Math.max(MIN, size)) / 100) * 100, raw: size };
  }
  function showRect(s) {
    const b = squareBounds(L, s.lat, s.lon, Math.max(MIN, Math.min(MAX, s.size)));
    if (rect) rect.setBounds(b); else rect = L.rectangle(b, { color: '#f2a541', weight: 2, fillOpacity: 0.12 }).addTo(map);
  }
  function setSel(s, fit = false) {
    sel = { lat: s.lat, lon: s.lon, size: Math.round(Math.min(MAX, Math.max(MIN, s.size)) / 100) * 100 };
    showRect(sel);
    $('picker-size').value = sel.size;
    $('picker-info').textContent = `${sel.lat.toFixed(5)}°N, ${sel.lon.toFixed(5)}°E · ${(sel.size / 1000).toFixed(1)}×${(sel.size / 1000).toFixed(1)} ${tr('كم', 'km')}`;
    if (fit) map.fitBounds(rect.getBounds().pad(2.5));
  }
  return new Promise((resolve) => { pending = resolve; });
}

function close(result) {
  $('picker').classList.add('hidden');
  const p = pending; pending = null;
  p?.(result);
}
