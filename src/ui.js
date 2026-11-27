/* UI rendering with OSRM road/bike routing, fixed bus sample selection, and monthly pass farebox recovery */

import { computeCommuteOptions, haversineKm } from './routing.js';
import { computeTripCosts, computeArtmFare, MODE_LABELS } from './fares.js';
import { renderRouteOnMap } from './map.js';

export const SAMPLE_COMMUTES = [
  { fromId: 'rem:PTC', toId: 'metro:berri-uqam', label: 'Pointe-Claire (REM) → Berri–UQAM' },
  { fromId: 'stl_bus:OCTO26CP44061', toId: 'metro:mcgill', label: 'Terminus Le Carrefour (STL) → McGill' },
  { fromId: 'exo_bus:74129', toId: 'rem:GCT', label: 'Terminus Chambly (exo) → Gare Centrale' },
  { fromId: 'stm_bus:62594', toId: 'metro:berri-uqam', label: 'Fairview (STM Bus) → Berri–UQAM' },
  { fromId: 'rem:BRO', toId: 'metro:montmorency', label: 'Brossard (REM) → Montmorency (Métro)' }
];

export const RATE_PRESETS = [
  {
    id: 'bench2026',
    label: '2026 Benchmarks',
    sub: 'REM $0.83 · Métro $0.30 · Bus $0.66–$0.80',
    rates: { rem: 0.83, metro: 0.30, exo_train: 0.95, stm_bus: 0.66, stl_bus: 0.70, exo_bus: 0.80, walk: 0 }
  },
  {
    id: 'uniform66',
    label: 'Uniform $0.66 / pkm',
    sub: 'All motorized modes at $0.66',
    rates: { rem: 0.66, metro: 0.66, exo_train: 0.66, stm_bus: 0.66, stl_bus: 0.66, exo_bus: 0.66, walk: 0 }
  },
  {
    id: 'uniform83',
    label: 'REM-Eq. $0.83 / pkm',
    sub: 'All motorized modes at $0.83',
    rates: { rem: 0.83, metro: 0.83, exo_train: 0.83, stm_bus: 0.83, stl_bus: 0.83, exo_bus: 0.83, walk: 0 }
  },
  {
    id: 'lowcost',
    label: 'Low-Cost Sensitivity',
    sub: 'REM $0.65 · Métro $0.22 · Bus $0.50',
    rates: { rem: 0.65, metro: 0.22, exo_train: 0.70, stm_bus: 0.50, stl_bus: 0.50, exo_bus: 0.55, walk: 0 }
  }
];

const OSRM_CACHE = new Map();

async function fetchOsrmRoute(profile, oCoord, dCoord) {
  const key = `${profile}:${oCoord[0].toFixed(4)},${oCoord[1].toFixed(4)}->${dCoord[0].toFixed(4)},${dCoord[1].toFixed(4)}`;
  if (OSRM_CACHE.has(key)) return OSRM_CACHE.get(key);
  const url = `https://routing.openstreetmap.de/routed-${profile}/route/v1/driving/${oCoord[1]},${oCoord[0]};${dCoord[1]},${dCoord[0]}?overview=simplified&geometries=geojson`;
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const json = await res.json();
    const route = json.routes?.[0];
    if (!route) return null;
    const parsed = {
      distKm: route.distance / 1000,
      durMin: Math.round(route.duration / 60),
      geometry: route.geometry.coordinates.map(([lng, lat]) => [lat, lng]),
      isOsrm: true
    };
    OSRM_CACHE.set(key, parsed);
    return parsed;
  } catch {
    return null;
  }
}


async function fetchBusLegRoadGeom(data, legEdges) {
  const stopIndices = [legEdges[0].from, ...legEdges.map((e) => e.to)];
  // Subsample up to 45 waypoints for OSRM URL length limits
  const step = Math.max(1, Math.ceil(stopIndices.length / 45));
  const pts = [];
  for (let i = 0; i < stopIndices.length; i += step) {
    const n = data.nodes[stopIndices[i]];
    if (n) pts.push([n[2], n[3]]);
  }
  const lastN = data.nodes[stopIndices[stopIndices.length - 1]];
  if (lastN && (pts[pts.length - 1][0] !== lastN[2] || pts[pts.length - 1][1] !== lastN[3])) {
    pts.push([lastN[2], lastN[3]]);
  }
  if (pts.length < 2) return null;
  const key = `bus:${pts.map((p) => p[0].toFixed(4) + ',' + p[1].toFixed(4)).join('|')}`;
  if (OSRM_CACHE.has(key)) return OSRM_CACHE.get(key);
  const coordStr = pts.map(([lat, lng]) => `${lng.toFixed(5)},${lat.toFixed(5)}`).join(';');
  const url = `https://routing.openstreetmap.de/routed-car/route/v1/driving/${coordStr}?overview=simplified&geometries=geojson`;
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const json = await res.json();
    const geom = json.routes?.[0]?.geometry?.coordinates?.map(([lng, lat]) => [lat, lng]);
    if (geom && geom.length > 1) {
      OSRM_CACHE.set(key, geom);
      return geom;
    }
  } catch {}
  return null;
}

function fmtCA(v) {
  return `CA$${v.toFixed(2)}`;
}

export function populateStopDropdown(data, selectId, agencyVal, query, currentIdx, includeUpcoming, includeExoTrain = true) {
  const sel = document.getElementById(selectId);
  const q = query.trim().toLowerCase();
  const matches = [];
  for (let i = 0; i < data.nodes.length; i++) {
    const n = data.nodes[i];
    if (!includeUpcoming && n[7] === 'upcoming') continue;
    if (!includeExoTrain && n[4] === 'exo Train') continue;
    if (agencyVal !== 'all' && n[4] !== agencyVal) continue;
    if (q) {
      const codeStr = (n[8] || '').toLowerCase();
      const nameHit = n[1].toLowerCase().includes(q);
      const codeHit = codeStr.includes(q);
      const idHit = n[0].toLowerCase().includes(q);
      const lineHit = n[6].some((l) => l.toLowerCase().includes(q));
      if (!nameHit && !codeHit && !idHit && !lineHit) continue;
    }
    matches.push(i);
    if (matches.length >= 250) break;
  }

  // When no search query is active, ensure a valid selected stop (e.g. from sample commutes) is always present
  if (!q && currentIdx >= 0 && currentIdx < data.nodes.length) {
    const curNode = data.nodes[currentIdx];
    const agencyOk = agencyVal === 'all' || curNode[4] === agencyVal;
    if (agencyOk && !matches.includes(currentIdx)) {
      matches.unshift(currentIdx);
    }
  }

  if (matches.length === 0) {
    sel.innerHTML = `<option value="" disabled selected>No matching stops found</option>`;
    return null;
  }

  const hasCur = matches.includes(currentIdx);
  const optionsHtml = matches
    .map((idx) => {
      const n = data.nodes[idx];
      const codeTag = n[8] ? `#${n[8].split(',')[0]} · ` : '';
      return `<option value="${idx}">${n[1]} (${codeTag}${n[4]} · Z${n[5]})</option>`;
    })
    .join('');

  if (hasCur) {
    sel.innerHTML = optionsHtml;
    sel.value = String(currentIdx);
    return currentIdx;
  }

  if (matches.length === 1) {
    sel.innerHTML = optionsHtml;
    sel.value = String(matches[0]);
    return matches[0];
  }

  sel.innerHTML =
    `<option value="" disabled selected>${matches.length}${matches.length === 250 ? '+' : ''} matching stops — choose one</option>` +
    optionsHtml;
  return null;
}

function groupConsecutiveLegs(edges) {
  const legs = [];
  for (const e of edges) {
    const last = legs[legs.length - 1];
    if (last && last.line === e.line && last.mode === e.mode) {
      last.to = e.to;
      last.dist += e.dist;
      last.stops += 1;
    } else {
      legs.push({ from: e.from, to: e.to, dist: e.dist, line: e.line, mode: e.mode, stops: 1 });
    }
  }
  return legs;
}

export function renderApp(data, graph, state, fitBounds = true) {
  const { options: transitOpts, pinOIdx, pinDIdx, effectiveStart, effectiveDest } = computeCommuteOptions(
    data,
    graph,
    state.originIdx,
    state.destIdx,
    state.customOrigin,
    state.customDest
  );

  const oCoord = state.customOrigin
    ? [state.customOrigin.lat, state.customOrigin.lng]
    : [data.nodes[state.originIdx][2], data.nodes[state.originIdx][3]];
  const dCoord = state.customDest
    ? [state.customDest.lat, state.customDest.lng]
    : [data.nodes[state.destIdx][2], data.nodes[state.destIdx][3]];
  const straightKm = haversineKm(oCoord[0], oCoord[1], dCoord[0], dCoord[1]);

  const pairKey = `${oCoord[0].toFixed(4)},${oCoord[1].toFixed(4)}->${dCoord[0].toFixed(4)},${dCoord[1].toFixed(4)}`;
  const cachedCar = OSRM_CACHE.get(`car:${pairKey}`);
  const cachedBike = OSRM_CACHE.get(`bike:${pairKey}`);

  if (effectiveStart !== effectiveDest && (!cachedCar || !cachedBike)) {
    Promise.all([
      cachedCar ? Promise.resolve(cachedCar) : fetchOsrmRoute('car', oCoord, dCoord),
      cachedBike ? Promise.resolve(cachedBike) : fetchOsrmRoute('bike', oCoord, dCoord)
    ]).then(([carRes, bikeRes]) => {
      if (carRes || bikeRes) {
        const curO = state.customOrigin
          ? [state.customOrigin.lat, state.customOrigin.lng]
          : [data.nodes[state.originIdx][2], data.nodes[state.originIdx][3]];
        const curD = state.customDest
          ? [state.customDest.lat, state.customDest.lng]
          : [data.nodes[state.destIdx][2], data.nodes[state.destIdx][3]];
        const curKey = `${curO[0].toFixed(4)},${curO[1].toFixed(4)}->${curD[0].toFixed(4)},${curD[1].toFixed(4)}`;
        if (curKey === pairKey) renderApp(data, graph, state, state.commuteOptionId === 'drive' || state.commuteOptionId === 'bike');
      }
    });
  }

  const driveKm = cachedCar ? cachedCar.distKm : straightKm * 1.22;
  const bikeKm = cachedBike ? cachedBike.distKm : straightKm * 1.18;
  const driveMin = cachedCar ? cachedCar.durMin : Math.round((driveKm / 32) * 60);
  const bikeMin = cachedBike ? cachedBike.durMin : Math.round((bikeKm / 16) * 60);

  const allOptions = [
    ...transitOpts.map((o) => ({ ...o, kind: 'transit' })),
    {
      id: 'drive',
      label: '🚗 Driving (Car)',
      kind: 'drive',
      isOsrm: Boolean(cachedCar),
      path: {
        dist: driveKm,
        geometry: cachedCar?.geometry || null,
        nodes: effectiveStart === effectiveDest ? [effectiveStart] : [effectiveStart, effectiveDest],
        edges:
          effectiveStart === effectiveDest
            ? []
            : [{ from: effectiveStart, to: effectiveDest, dist: driveKm, line: 'car', mode: 'car' }]
      },
      estMin: driveMin
    },
    {
      id: 'bike',
      label: '🚲 Biking (Own / BIXI)',
      kind: 'bike',
      isOsrm: Boolean(cachedBike),
      path: {
        dist: bikeKm,
        geometry: cachedBike?.geometry || null,
        nodes: effectiveStart === effectiveDest ? [effectiveStart] : [effectiveStart, effectiveDest],
        edges:
          effectiveStart === effectiveDest
            ? []
            : [{ from: effectiveStart, to: effectiveDest, dist: bikeKm, line: 'bike', mode: 'bike' }]
      },
      estMin: bikeMin
    }
  ];

  let selectedOpt = allOptions.find((o) => o.id === state.commuteOptionId) || allOptions[0];
  if (selectedOpt) state.commuteOptionId = selectedOpt.id;
  const path = selectedOpt ? selectedOpt.path : { dist: Infinity, nodes: [], edges: [] };

  // Render Unified Commute Option Cards
  const optWrap = document.getElementById('commute-options-list');
  optWrap.innerHTML = allOptions
    .map((opt) => {
      const active = opt.id === state.commuteOptionId;
      let costVal = 0;
      let subText = '';
      let badges = '';

      if (opt.kind === 'drive') {
        costVal = driveKm * 0.73;
        const srcTag = opt.isOsrm ? 'OSRM Road' : 'Est. Road';
        badges = `<span class="px-1.5 py-0.5 rounded text-[10px] font-bold text-white bg-slate-700">CAR</span><span class="text-[10px] text-slate-500">~${opt.estMin} min · ${srcTag}</span>`;
        subText = `${driveKm.toFixed(2)} km · Fuel/wear ${fmtCA(driveKm * 0.18)}`;
      } else if (opt.kind === 'bike') {
        costVal = bikeKm * 0.05;
        const srcTag = opt.isOsrm ? 'OSRM Bike' : 'Est. Bike';
        badges = `<span class="px-1.5 py-0.5 rounded text-[10px] font-bold text-white bg-emerald-600">BIKE</span><span class="text-[10px] text-slate-500">~${opt.estMin} min · ${srcTag}</span>`;
        subText = `${bikeKm.toFixed(2)} km · Social saved -${fmtCA(bikeKm * 0.13)}`;
      } else {
        const c = computeTripCosts(opt.path, state.rates, state.capRates, state.includeCapital);
        const f = computeArtmFare(data, opt.path, state.fareOption, state.monthlyTrips);
        costVal = c.totalCost;
        const legs = groupConsecutiveLegs(opt.path.edges).filter((l) => l.mode !== 'walk');
        badges =
          legs
            .slice(0, 4)
            .map((l) => {
              const lo = data.lines[l.line] || { label: l.line, color: '#64748b' };
              return `<span class="px-1.5 py-0.5 rounded text-[10px] font-bold text-white" style="background:${lo.color}">${lo.label}</span>`;
            })
            .join('') || '<span class="text-[10px] text-slate-500">Walk only</span>';
        subText = `${opt.path.dist.toFixed(2)} km · Fare ${fmtCA(f.perTrip)}`;
      }

      return `<button type="button" data-opt="${opt.id}"
        class="commute-opt-btn text-left p-3 rounded-xl border transition ${
          active ? 'border-sky-600 bg-sky-50/80 ring-2 ring-sky-200' : 'border-slate-200 bg-white hover:bg-slate-50'
        }">
        <div class="flex items-center justify-between gap-2">
          <span class="text-xs font-bold text-slate-900">${opt.label}</span>
          <span class="text-xs font-bold text-emerald-700">${fmtCA(costVal)}</span>
        </div>
        <div class="flex flex-wrap items-center gap-1 mt-1.5">${badges}</div>
        <div class="text-[11px] text-slate-500 mt-1.5">${subText}</div>
      </button>`;
    })
    .join('');

  optWrap.querySelectorAll('.commute-opt-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.commuteOptionId = btn.dataset.opt;
      renderApp(data, graph, state, true);
    });
  });

  // Monthly trips toggle visibility
  const isMonthly = state.fareOption === 'mon_reg' || state.fareOption === 'mon_red';
  document.getElementById('monthly-trips-wrap')?.classList.toggle('hidden', !isMonthly);

  const baseN = data.nodes.length;
  const getNodeLabel = (idx) => {
    if (idx < baseN) {
      const n = data.nodes[idx];
      return n[8] ? `${n[1]} (#${n[8].split(',')[0]})` : n[1];
    }
    if (state.customOrigin && idx === pinOIdx) {
      return `Pinned Origin (${state.customOrigin.lat.toFixed(4)}, ${state.customOrigin.lng.toFixed(4)})`;
    }
    if (state.customDest && idx === pinDIdx) {
      return `Pinned Dest (${state.customDest.lat.toFixed(4)}, ${state.customDest.lng.toFixed(4)})`;
    }
    return 'Pin';
  };

  const oBadge = document.getElementById('origin-pin-status');
  if (state.customOrigin) {
    oBadge.classList.remove('hidden');
    oBadge.querySelector('span').textContent = `📍 Pinned: ${state.customOrigin.lat.toFixed(4)}, ${state.customOrigin.lng.toFixed(4)}`;
  } else {
    oBadge.classList.add('hidden');
  }
  const dBadge = document.getElementById('dest-pin-status');
  if (state.customDest) {
    dBadge.classList.remove('hidden');
    dBadge.querySelector('span').textContent = `📍 Pinned: ${state.customDest.lat.toFixed(4)}, ${state.customDest.lng.toFixed(4)}`;
  } else {
    dBadge.classList.add('hidden');
  }

  const distKm = isFinite(path.dist) ? path.dist : 0;
  const mbBody = document.getElementById('mode-breakdown-body');

  if (selectedOpt.kind === 'drive') {
    const fullCost = driveKm * 0.73;
    const fuelCost = driveKm * 0.18;
    const socialCost = driveKm * 1.51;
    document.getElementById('kpi-dist').textContent = `${driveKm.toFixed(2)} km`;
    document.getElementById('kpi-dist-sub').textContent = `~${driveMin} min (${selectedOpt.isOsrm ? 'OSRM road' : 'est.'})`;
    document.getElementById('kpi-cost-label').textContent = 'Private Car Cost';
    document.getElementById('kpi-opcost').textContent = fmtCA(fullCost);
    document.getElementById('kpi-opcost-sub').textContent = `Fuel/wear ${fmtCA(fuelCost)} · RT ${fmtCA(fullCost * 2)}`;
    document.getElementById('kpi-fare').textContent = fmtCA(0);
    document.getElementById('kpi-fare-sub').textContent = 'No transit fare';
    document.getElementById('kpi-subsidy').textContent = fmtCA(socialCost);
    document.getElementById('kpi-subsidy-sub').textContent = 'HEC social cost ($1.51/pkm)';
    document.getElementById('annual-cost-badge').textContent = `240-day commute: ${fmtCA(fullCost * 480)}`;
    mbBody.innerHTML = `<tr>
      <td class="py-1.5 pr-3 font-semibold flex items-center gap-1.5"><span class="w-2 h-2 rounded-full bg-slate-700"></span>Driving (CRA 2026)</td>
      <td class="py-1.5 px-2 text-right text-slate-600">—</td>
      <td class="py-1.5 px-2 text-right font-medium">${driveKm.toFixed(2)} km</td>
      <td class="py-1.5 px-2 text-right text-slate-500">100%</td>
      <td class="py-1.5 px-2 text-right text-slate-500">CA$0.73</td>
      <td class="py-1.5 pl-2 text-right font-bold text-emerald-700">${fmtCA(fullCost)}</td>
    </tr>`;
  } else if (selectedOpt.kind === 'bike') {
    const bikeCost = bikeKm * 0.05;
    const socialSaved = bikeKm * 0.13;
    document.getElementById('kpi-dist').textContent = `${bikeKm.toFixed(2)} km`;
    document.getElementById('kpi-dist-sub').textContent = `~${bikeMin} min (${selectedOpt.isOsrm ? 'OSRM bike' : 'est.'})`;
    document.getElementById('kpi-cost-label').textContent = 'Personal Bike Cost';
    document.getElementById('kpi-opcost').textContent = fmtCA(bikeCost);
    document.getElementById('kpi-opcost-sub').textContent = `BIXI pass ~$1.25/day · RT ${fmtCA(bikeCost * 2)}`;
    document.getElementById('kpi-fare').textContent = fmtCA(0);
    document.getElementById('kpi-fare-sub').textContent = 'No transit fare';
    document.getElementById('kpi-subsidy').textContent = `-${fmtCA(socialSaved)}`;
    document.getElementById('kpi-subsidy-sub').textContent = 'HEC net social savings';
    document.getElementById('annual-cost-badge').textContent = `240-day commute: ${fmtCA(bikeCost * 480)}`;
    mbBody.innerHTML = `<tr>
      <td class="py-1.5 pr-3 font-semibold flex items-center gap-1.5"><span class="w-2 h-2 rounded-full bg-emerald-500"></span>Biking (Own Bike)</td>
      <td class="py-1.5 px-2 text-right text-slate-600">—</td>
      <td class="py-1.5 px-2 text-right font-medium">${bikeKm.toFixed(2)} km</td>
      <td class="py-1.5 px-2 text-right text-slate-500">100%</td>
      <td class="py-1.5 px-2 text-right text-slate-500">CA$0.05</td>
      <td class="py-1.5 pl-2 text-right font-bold text-emerald-700">${fmtCA(bikeCost)}</td>
    </tr>`;
  } else {
    const costs = computeTripCosts(path, state.rates, state.capRates, state.includeCapital);
    const fare = computeArtmFare(data, path, state.fareOption, state.monthlyTrips);
    const subsidy = costs.totalCost - fare.perTrip;
    const recovery = costs.totalCost > 0 ? Math.min(999, (fare.perTrip / costs.totalCost) * 100) : 0;

    document.getElementById('kpi-dist').textContent = isFinite(path.dist) ? `${distKm.toFixed(2)} km` : 'No path';
    document.getElementById('kpi-dist-sub').textContent = `${costs.transitKm.toFixed(2)} km transit · ${costs.walkKm.toFixed(2)} km walk`;
    document.getElementById('kpi-cost-label').textContent = state.includeCapital ? 'Op. + Capital Cost' : 'Operating Cost';
    document.getElementById('kpi-opcost').textContent = fmtCA(costs.totalCost);
    document.getElementById('kpi-opcost-sub').textContent = state.includeCapital
      ? `Op ${fmtCA(costs.totalOpCost)} + Cap ${fmtCA(costs.totalCapCost)}`
      : `${fmtCA(costs.totalCost * 2)} round-trip`;
    document.getElementById('kpi-fare').textContent = fmtCA(fare.perTrip);
    document.getElementById('kpi-fare-sub').textContent = fare.label;
    document.getElementById('kpi-subsidy').textContent = fmtCA(subsidy);
    document.getElementById('kpi-subsidy-sub').textContent = `${recovery.toFixed(0)}% farebox recovery`;
    document.getElementById('annual-cost-badge').textContent = `240-day commute: ${fmtCA(costs.totalCost * 480)}`;

    const modeOrder = ['rem', 'metro', 'exo_train', 'stm_bus', 'stl_bus', 'exo_bus', 'walk'];
    const activeModes = modeOrder.filter((m) => costs.byMode[m]);
    mbBody.innerHTML =
      activeModes.length === 0
        ? `<tr><td colspan="6" class="py-2 text-slate-400">Select distinct origin and destination stops or pins.</td></tr>`
        : activeModes
            .map((m) => {
              const info = MODE_LABELS[m];
              const st = costs.byMode[m];
              const effRate = (state.rates[m] ?? 0) + (state.includeCapital ? state.capRates[m] ?? 0 : 0);
              const capNote = state.includeCapital && st.capCost > 0 ? ` <span class="text-[10px] text-slate-400">(+${fmtCA(st.capCost)} cap)</span>` : '';
              const share = distKm > 0 ? (st.dist / distKm) * 100 : 0;
              return `<tr>
                <td class="py-1.5 pr-3 font-semibold flex items-center gap-1.5"><span class="w-2 h-2 rounded-full" style="background:${info.color}"></span>${info.name}</td>
                <td class="py-1.5 px-2 text-right text-slate-600">${st.stops}</td>
                <td class="py-1.5 px-2 text-right font-medium">${st.dist.toFixed(2)} km</td>
                <td class="py-1.5 px-2 text-right text-slate-500">${share.toFixed(0)}%</td>
                <td class="py-1.5 px-2 text-right text-slate-500">${fmtCA(effRate)}</td>
                <td class="py-1.5 pl-2 text-right font-bold text-emerald-700">${fmtCA(st.cost)}${capNote}</td>
              </tr>`;
            })
            .join('');
  }

  // Grouped Route Legs
  const legs = groupConsecutiveLegs(path.edges);
  document.getElementById('route-lines-badges').innerHTML = legs
    .filter((l) => l.mode !== 'walk')
    .map((l) => {
      if (l.mode === 'car') return `<span class="px-2 py-0.5 rounded text-xs font-bold text-white bg-slate-700">CAR</span>`;
      if (l.mode === 'bike') return `<span class="px-2 py-0.5 rounded text-xs font-bold text-white bg-emerald-600">BIKE</span>`;
      const lo = data.lines[l.line] || { label: l.line, color: '#64748b' };
      return `<span class="px-2 py-0.5 rounded text-xs font-bold text-white" style="background:${lo.color}">${lo.label}</span>`;
    })
    .join('');

  document.getElementById('route-steps').innerHTML =
    legs.length === 0
      ? `<div class="py-3 text-slate-500">${effectiveStart === effectiveDest ? 'Origin and destination are the same.' : 'No path found.'}</div>`
      : legs
          .map((l, idx) => {
            let badgeLabel = l.line;
            let badgeColor = '#64748b';
            let effRate = (state.rates[l.mode] ?? 0) + (state.includeCapital ? state.capRates[l.mode] ?? 0 : 0);
            let stopLabel = `${l.stops} stop${l.stops === 1 ? '' : 's'}`;
            if (l.mode === 'car') {
              badgeLabel = 'CAR';
              badgeColor = '#334155';
              effRate = 0.73;
              stopLabel = `~${driveMin} min (${selectedOpt.isOsrm ? 'OSRM road route' : 'estimated'})`;
            } else if (l.mode === 'bike') {
              badgeLabel = 'BIKE';
              badgeColor = '#10b981';
              effRate = 0.05;
              stopLabel = `~${bikeMin} min (${selectedOpt.isOsrm ? 'OSRM bike route' : 'estimated'})`;
            } else {
              const lo = data.lines[l.line] || { label: l.line, color: '#64748b' };
              badgeLabel = lo.label;
              badgeColor = lo.color;
              if (l.mode === 'walk') stopLabel = 'Walk access/transfer';
            }
            const legCost = l.dist * effRate;
            return `<div class="py-2.5 flex items-center justify-between gap-3">
              <div class="flex items-center gap-2 min-w-0">
                <span class="text-xs text-slate-400 w-5">${idx + 1}.</span>
                <span class="px-2 py-0.5 rounded text-[11px] font-bold text-white shrink-0" style="background:${badgeColor}">${badgeLabel}</span>
                <div class="min-w-0">
                  <div class="truncate font-medium text-slate-800">${getNodeLabel(l.from)} → ${getNodeLabel(l.to)}</div>
                  <div class="text-[11px] text-slate-500">${stopLabel} · ${l.dist.toFixed(2)} km</div>
                </div>
              </div>
              <span class="text-xs font-bold text-emerald-700 shrink-0">${fmtCA(legCost)}</span>
            </div>`;
          })
          .join('');

  // Collect cached road geometries for bus legs, or fetch async
  const groupedForMap = [];
  for (const e of path.edges) {
    const last = groupedForMap[groupedForMap.length - 1];
    if (last && last.line === e.line && last.mode === e.mode) last.edges.push(e);
    else groupedForMap.push({ line: e.line, mode: e.mode, edges: [e] });
  }
  const busLegGeoms = new Map();
  const missingBusPromises = [];
  groupedForMap.forEach((lg, li) => {
    if (lg.mode === 'stm_bus' || lg.mode === 'stl_bus' || lg.mode === 'exo_bus') {
      const stopIndices = [lg.edges[0].from, ...lg.edges.map((e) => e.to)];
      const step = Math.max(1, Math.ceil(stopIndices.length / 45));
      const pts = [];
      for (let i = 0; i < stopIndices.length; i += step) {
        const n = data.nodes[stopIndices[i]];
        if (n) pts.push([n[2], n[3]]);
      }
      const lastN = data.nodes[stopIndices[stopIndices.length - 1]];
      if (lastN && (pts[pts.length - 1][0] !== lastN[2] || pts[pts.length - 1][1] !== lastN[3])) pts.push([lastN[2], lastN[3]]);
      const key = `bus:${pts.map((p) => p[0].toFixed(4) + ',' + p[1].toFixed(4)).join('|')}`;
      if (OSRM_CACHE.has(key)) busLegGeoms.set(li, OSRM_CACHE.get(key));
      else missingBusPromises.push(fetchBusLegRoadGeom(data, lg.edges).then((g) => { if (g) busLegGeoms.set(li, g); }));
    }
  });
  renderRouteOnMap(data, path, effectiveStart, effectiveDest, state.customOrigin, state.customDest, fitBounds, busLegGeoms);
  if (missingBusPromises.length) {
    Promise.all(missingBusPromises).then(() => {
      if (busLegGeoms.size > 0) {
        renderRouteOnMap(data, path, effectiveStart, effectiveDest, state.customOrigin, state.customDest, false, busLegGeoms);
      }
    });
  }
}
