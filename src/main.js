/* Entry point for Greater Montreal Multimodal Transit Cost & 2026 Fare Calculator */

import { buildAdjacency } from './routing.js';
import { DEFAULT_OP_RATES, DEFAULT_CAP_RATES } from './fares.js';
import { drawRailBackbone, setMapClickHandler, setMapCursor } from './map.js';
import { SAMPLE_COMMUTES, RATE_PRESETS, populateStopDropdown, renderApp } from './ui.js';

const state = {
  originIdx: 0,
  destIdx: 1,
  customOrigin: null,
  customDest: null,
  pinMode: null,
  commuteOptionId: 'shortest',
  railDistMode: 'track',
  includeCapital: false,
  includeUpcoming: false,
  includeExoTrain: true,
  fareOption: 'reg1',
  monthlyTrips: 40,
  rates: { ...DEFAULT_OP_RATES },
  capRates: { ...DEFAULT_CAP_RATES }
};

function syncRateInputs() {
  for (const mode of ['rem', 'metro', 'exo_train', 'stm_bus', 'stl_bus', 'exo_bus']) {
    document.getElementById(`rate-${mode}`).value = state.rates[mode].toFixed(2);
    const capEl = document.getElementById(`cap-${mode}`);
    if (capEl) capEl.textContent = state.includeCapital ? `+${state.capRates[mode].toFixed(2)} cap` : '';
  }
}

function updatePinButtons() {
  const bo = document.getElementById('pin-origin-btn');
  const bd = document.getElementById('pin-dest-btn');
  const hint = document.getElementById('pin-hint');
  bo.className = `px-2.5 py-1 rounded-md text-xs font-semibold transition ${
    state.pinMode === 'origin' ? 'bg-emerald-600 text-white shadow-sm' : 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
  }`;
  bd.className = `px-2.5 py-1 rounded-md text-xs font-semibold transition ${
    state.pinMode === 'dest' ? 'bg-rose-600 text-white shadow-sm' : 'bg-rose-100 text-rose-800 hover:bg-rose-200'
  }`;
  hint.textContent =
    state.pinMode === 'origin'
      ? 'Click anywhere on the map to pin Origin (A)...'
      : state.pinMode === 'dest'
      ? 'Click anywhere on the map to pin Destination (B)...'
      : 'Click a Pin button, then click anywhere on the map';
  setMapCursor(state.pinMode);
}

async function boot() {
  const data = await fetch('data/montreal_multimodal.json').then((r) => r.json());
  const idToIdx = Object.fromEntries(data.nodes.map((n, i) => [n[0], i]));

  document.getElementById('network-stats').textContent =
    `${data.nodes.length.toLocaleString()} stops · ${Object.keys(data.lines).length - 1} routes (REM, STM, STL, exo)`;

  state.originIdx = idToIdx['rem:PTC'] ?? 0;
  state.destIdx = idToIdx['metro:berri-uqam'] ?? 1;

  let graph = buildAdjacency(data, state.includeUpcoming, state.railDistMode, state.includeExoTrain);
  drawRailBackbone(data, state.includeUpcoming, state.includeExoTrain);

  setMapClickHandler((lat, lng) => {
    if (!state.pinMode) return;
    if (state.pinMode === 'origin') state.customOrigin = { lat, lng };
    else if (state.pinMode === 'dest') state.customDest = { lat, lng };
    state.pinMode = null;
    document.getElementById('include-exo-train').addEventListener('change', (e) => {
    state.includeExoTrain = e.target.checked;
    graph = buildAdjacency(data, state.includeUpcoming, state.railDistMode, state.includeExoTrain);
    drawRailBackbone(data, state.includeUpcoming, state.includeExoTrain);
    refreshOrigin();
    refreshDest();
    renderApp(data, graph, state, true);
  });

  updatePinButtons();
    renderApp(data, graph, state, true);
  });

  document.getElementById('pin-origin-btn').addEventListener('click', () => {
    state.pinMode = state.pinMode === 'origin' ? null : 'origin';
    document.getElementById('include-exo-train').addEventListener('change', (e) => {
    state.includeExoTrain = e.target.checked;
    graph = buildAdjacency(data, state.includeUpcoming, state.railDistMode, state.includeExoTrain);
    drawRailBackbone(data, state.includeUpcoming, state.includeExoTrain);
    refreshOrigin();
    refreshDest();
    renderApp(data, graph, state, true);
  });

  updatePinButtons();
  });
  document.getElementById('pin-dest-btn').addEventListener('click', () => {
    state.pinMode = state.pinMode === 'dest' ? null : 'dest';
    document.getElementById('include-exo-train').addEventListener('change', (e) => {
    state.includeExoTrain = e.target.checked;
    graph = buildAdjacency(data, state.includeUpcoming, state.railDistMode, state.includeExoTrain);
    drawRailBackbone(data, state.includeUpcoming, state.includeExoTrain);
    refreshOrigin();
    refreshDest();
    renderApp(data, graph, state, true);
  });

  updatePinButtons();
  });
  document.getElementById('clear-origin-pin').addEventListener('click', () => {
    state.customOrigin = null;
    renderApp(data, graph, state, true);
  });
  document.getElementById('clear-dest-pin').addEventListener('click', () => {
    state.customDest = null;
    renderApp(data, graph, state, true);
  });

  document.getElementById('rail-dist-mode').addEventListener('change', (e) => {
    state.railDistMode = e.target.value;
    graph = buildAdjacency(data, state.includeUpcoming, state.railDistMode, state.includeExoTrain);
    renderApp(data, graph, state, false);
  });

  document.getElementById('cost-scope-toggle').addEventListener('change', (e) => {
    state.includeCapital = e.target.checked;
    syncRateInputs();
    renderApp(data, graph, state, false);
  });

  const samplesWrap = document.getElementById('sample-routes');
  samplesWrap.innerHTML = SAMPLE_COMMUTES.map(
    (s, idx) =>
      `<button type="button" data-idx="${idx}" class="sample-btn px-2.5 py-1 rounded-md text-xs font-medium bg-slate-100 hover:bg-sky-100 hover:text-sky-800 text-slate-700 transition">${s.label}</button>`
  ).join('');
  samplesWrap.querySelectorAll('.sample-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const s = SAMPLE_COMMUTES[Number(btn.dataset.idx)];
      state.customOrigin = null;
      state.customDest = null;
      if (idToIdx[s.fromId] !== undefined) state.originIdx = idToIdx[s.fromId];
      if (idToIdx[s.toId] !== undefined) state.destIdx = idToIdx[s.toId];
      document.getElementById('origin-agency').value = 'all';
      document.getElementById('dest-agency').value = 'all';
      document.getElementById('origin-search').value = '';
      document.getElementById('dest-search').value = '';
      populateStopDropdown(data, 'origin-select', 'all', '', state.originIdx, state.includeUpcoming, state.includeExoTrain);
      populateStopDropdown(data, 'dest-select', 'all', '', state.destIdx, state.includeUpcoming, state.includeExoTrain);
      renderApp(data, graph, state, true);
    });
  });

  const presetsWrap = document.getElementById('rate-presets');
  presetsWrap.innerHTML = RATE_PRESETS.map(
    (p) =>
      `<button type="button" data-pid="${p.id}" class="preset-btn text-left p-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs transition">
        <div class="font-bold text-slate-800">${p.label}</div>
        <div class="text-[11px] text-slate-500 truncate">${p.sub}</div>
      </button>`
  ).join('');
  presetsWrap.querySelectorAll('.preset-btn').forEach((b) => {
    b.addEventListener('click', () => {
      const p = RATE_PRESETS.find((x) => x.id === b.dataset.pid);
      state.rates = { ...p.rates };
      syncRateInputs();
      renderApp(data, graph, state, false);
    });
  });

  syncRateInputs();
  for (const mode of ['rem', 'metro', 'exo_train', 'stm_bus', 'stl_bus', 'exo_bus']) {
    document.getElementById(`rate-${mode}`).addEventListener('input', (e) => {
      const v = parseFloat(e.target.value);
      if (!isNaN(v) && v >= 0) {
        state.rates[mode] = v;
        renderApp(data, graph, state, false);
      }
    });
  }
  document.getElementById('reset-rates-btn').addEventListener('click', () => {
    state.rates = { ...DEFAULT_OP_RATES };
    syncRateInputs();
    renderApp(data, graph, state, false);
  });

  const refreshOrigin = () => {
    const picked = populateStopDropdown(
      data,
      'origin-select',
      document.getElementById('origin-agency').value,
      document.getElementById('origin-search').value,
      state.originIdx,
      state.includeUpcoming,
      state.includeExoTrain
    );
    if (picked !== null && picked !== state.originIdx) {
      state.customOrigin = null;
      state.originIdx = picked;
      renderApp(data, graph, state, true);
    }
  };
  const refreshDest = () => {
    const picked = populateStopDropdown(
      data,
      'dest-select',
      document.getElementById('dest-agency').value,
      document.getElementById('dest-search').value,
      state.destIdx,
      state.includeUpcoming,
      state.includeExoTrain
    );
    if (picked !== null && picked !== state.destIdx) {
      state.customDest = null;
      state.destIdx = picked;
      renderApp(data, graph, state, true);
    }
  };

  refreshOrigin();
  refreshDest();

  document.getElementById('origin-agency').addEventListener('change', refreshOrigin);
  document.getElementById('origin-search').addEventListener('input', refreshOrigin);
  document.getElementById('dest-agency').addEventListener('change', refreshDest);
  document.getElementById('dest-search').addEventListener('input', refreshDest);

  document.getElementById('origin-select').addEventListener('change', (e) => {
    if (!e.target.value) return;
    state.customOrigin = null;
    state.originIdx = Number(e.target.value);
    renderApp(data, graph, state, true);
  });
  document.getElementById('dest-select').addEventListener('change', (e) => {
    if (!e.target.value) return;
    state.customDest = null;
    state.destIdx = Number(e.target.value);
    renderApp(data, graph, state, true);
  });
  document.getElementById('swap-btn').addEventListener('click', () => {
    [state.originIdx, state.destIdx] = [state.destIdx, state.originIdx];
    [state.customOrigin, state.customDest] = [state.customDest, state.customOrigin];
    refreshOrigin();
    refreshDest();
    renderApp(data, graph, state, true);
  });

  document.getElementById('fare-select').addEventListener('change', (e) => {
    state.fareOption = e.target.value;
    renderApp(data, graph, state, false);
  });
  document.getElementById('monthly-trips-input').addEventListener('input', (e) => {
    const v = parseInt(e.target.value, 10);
    if (!isNaN(v) && v >= 1) {
      state.monthlyTrips = v;
      renderApp(data, graph, state, false);
    }
  });

  document.getElementById('include-upcoming').addEventListener('change', (e) => {
    state.includeUpcoming = e.target.checked;
    graph = buildAdjacency(data, state.includeUpcoming, state.railDistMode, state.includeExoTrain);
    drawRailBackbone(data, state.includeUpcoming, state.includeExoTrain);
    refreshOrigin();
    refreshDest();
    renderApp(data, graph, state, true);
  });

  document.getElementById('include-exo-train').addEventListener('change', (e) => {
    state.includeExoTrain = e.target.checked;
    graph = buildAdjacency(data, state.includeUpcoming, state.railDistMode, state.includeExoTrain);
    drawRailBackbone(data, state.includeUpcoming, state.includeExoTrain);
    refreshOrigin();
    refreshDest();
    renderApp(data, graph, state, true);
  });

  updatePinButtons();
  renderApp(data, graph, state, true);
}

boot().catch((err) => {
  document.getElementById('network-stats').textContent = 'Error loading Montreal transit data: ' + err.message;
  console.error(err);
});
