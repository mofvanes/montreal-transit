/* Leaflet Canvas map with click-to-pin and OSRM road/bike/bus geometry support */

import { MODE_LABELS } from './fares.js';

let MAP = null;
let BACKBONE_LAYER = null;
let ROUTE_LAYER = null;
let CLICK_HANDLER = null;

function initMapIfNeeded() {
  if (MAP || typeof window.L === 'undefined') {
    if (typeof window.L === 'undefined') {
      document.getElementById('map')?.classList.add('hidden');
      document.getElementById('map-fallback')?.classList.remove('hidden');
    }
    return;
  }
  const L = window.L;
  MAP = L.map('map', { zoomControl: true, preferCanvas: true });
  L.tileLayer(
    'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}',
    { attribution: 'Tiles &copy; Esri', maxZoom: 17 }
  ).addTo(MAP);
  BACKBONE_LAYER = L.layerGroup().addTo(MAP);
  ROUTE_LAYER = L.layerGroup().addTo(MAP);
  MAP.on('click', (e) => {
    if (CLICK_HANDLER) CLICK_HANDLER(e.latlng.lat, e.latlng.lng);
  });
}

export function setMapClickHandler(cb) {
  CLICK_HANDLER = cb;
}

export function setMapCursor(pinMode) {
  const el = document.getElementById('map');
  if (!el) return;
  el.style.cursor = pinMode ? 'crosshair' : '';
}

export function drawRailBackbone(data, includeUpcoming, includeExoTrain = true) {
  initMapIfNeeded();
  if (!MAP || !BACKBONE_LAYER) return;
  const L = window.L;
  BACKBONE_LAYER.clearLayers();

  for (let i = 0; i < data.edges.length; i++) {
    const [u, v, , lineKey, mode] = data.edges[i];
    if (mode !== 'rem' && mode !== 'metro' && mode !== 'exo_train') continue;
    if (u > v) continue;
    const lobj = data.lines[lineKey];
    if (lobj?.upcoming && !includeUpcoming) continue;
    if (mode === 'exo_train' && !includeExoTrain) continue;
    const nu = data.nodes[u];
    const nv = data.nodes[v];
    if (!includeUpcoming && (nu[7] === 'upcoming' || nv[7] === 'upcoming')) continue;
    L.polyline(
      [
        [nu[2], nu[3]],
        [nv[2], nv[3]]
      ],
      { color: lobj?.color || '#64748b', weight: mode === 'exo_train' ? 2 : 2.5, opacity: 0.35 }
    ).addTo(BACKBONE_LAYER);
  }
}

export function renderRouteOnMap(data, path, effectiveStart, effectiveDest, customOrigin, customDest, fitBounds = true, busLegGeoms = null) {
  initMapIfNeeded();
  if (!MAP || !ROUTE_LAYER) return;
  const L = window.L;
  ROUTE_LAYER.clearLayers();
  const baseN = data.nodes.length;

  const getCoord = (idx) => {
    if (idx < baseN) return [data.nodes[idx][2], data.nodes[idx][3]];
    if (customOrigin && idx === baseN) return [customOrigin.lat, customOrigin.lng];
    if (customDest) return [customDest.lat, customDest.lng];
    return null;
  };
  const getLabel = (idx) => {
    if (idx < baseN) return `${data.nodes[idx][1]} (${data.nodes[idx][4]})`;
    if (customOrigin && idx === baseN) return `📍 Pinned Origin (${customOrigin.lat.toFixed(4)}, ${customOrigin.lng.toFixed(4)})`;
    if (customDest) return `📍 Pinned Destination (${customDest.lat.toFixed(4)}, ${customDest.lng.toFixed(4)})`;
    return 'Pin';
  };

  let allPts = [];
  if (path.geometry && path.geometry.length > 1) {
    const color = MODE_LABELS[path.edges[0]?.mode]?.color || '#334155';
    L.polyline(path.geometry, { color, weight: 5, opacity: 0.9 }).addTo(ROUTE_LAYER);
    allPts = path.geometry;
  } else {
    // Group edges into legs so bus legs can render smooth OSRM road geometry
    const legs = [];
    for (const e of path.edges) {
      const last = legs[legs.length - 1];
      if (last && last.line === e.line && last.mode === e.mode) {
        last.edges.push(e);
      } else {
        legs.push({ line: e.line, mode: e.mode, edges: [e] });
      }
    }

    legs.forEach((leg, li) => {
      const color = MODE_LABELS[leg.mode]?.color || '#0f172a';
      const roadGeom = busLegGeoms?.get(li);
      if (roadGeom && roadGeom.length > 1) {
        L.polyline(roadGeom, { color, weight: 5.5, opacity: 0.92 }).addTo(ROUTE_LAYER);
      } else {
        for (const e of leg.edges) {
          const c1 = getCoord(e.from);
          const c2 = getCoord(e.to);
          if (!c1 || !c2) continue;
          L.polyline([c1, c2], {
            color,
            weight: e.mode === 'walk' ? 3 : 5.5,
            opacity: 0.92,
            dashArray: e.mode === 'walk' ? '5, 6' : null
          }).addTo(ROUTE_LAYER);
        }
      }
    });
    allPts = path.nodes.map(getCoord).filter(Boolean);
  }

  for (let i = 0; i < path.nodes.length; i++) {
    const idx = path.nodes[i];
    const c = getCoord(idx);
    if (!c) continue;
    const isO = idx === effectiveStart;
    const isD = idx === effectiveDest;
    L.circleMarker(c, {
      radius: isO || isD ? 8 : 4,
      color: '#ffffff',
      weight: isO || isD ? 2.5 : 1,
      fillColor: isO ? '#16a34a' : isD ? '#dc2626' : '#0f172a',
      fillOpacity: 0.95
    })
      .bindTooltip(getLabel(idx))
      .addTo(ROUTE_LAYER);
  }

  if (fitBounds && allPts.length) {
    MAP.fitBounds(allPts, { padding: [36, 36] });
  }
}
