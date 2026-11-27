/* 2026 ARTM Fares (Single, 2-Trip, 10-Trip & Monthly Passes) + Operating & Capital Cost Calculator */

export const DEFAULT_OP_RATES = {
  rem: 0.83,     // 2026 ARTM contracted REM remuneration rate (includes capital recovery)
  metro: 0.30,
  exo_train: 0.95,   // STM Metro operating cost benchmark (CAD/pkm)
  stm_bus: 0.66, // STM Bus operating cost benchmark (CAD/pkm)
  stl_bus: 0.70, // STL Bus operating cost benchmark (CAD/pkm)
  exo_bus: 0.80, // exo Bus operating cost benchmark (CAD/pkm)
  walk: 0.00
};

export const DEFAULT_CAP_RATES = {
  rem: 0.00,     // REM's $0.83/pkm ARTM contract already bundles capital & operating
  metro: 0.28,
  exo_train: 0.25,   // STM Metro capital cost add-on benchmark (CAD/pkm)
  stm_bus: 0.15, // STM Bus fleet & infrastructure capital add-on (CAD/pkm)
  stl_bus: 0.15, // STL Bus capital add-on (CAD/pkm)
  exo_bus: 0.16, // exo Bus capital add-on (CAD/pkm)
  walk: 0.00
};

export const MODE_LABELS = {
  rem: { name: 'REM', color: '#78be20' },
  metro: { name: 'STM Métro', color: '#009e49' },
  exo_train: { name: 'exo Train', color: '#0ea5e9' },
  stm_bus: { name: 'STM Bus', color: '#0284c7' },
  stl_bus: { name: 'STL Bus', color: '#7c3aed' },
  exo_bus: { name: 'exo Bus', color: '#ea580c' },
  walk: { name: 'Walk / Access', color: '#64748b' },
  car: { name: 'Driving (Car)', color: '#334155' },
  bike: { name: 'Biking / BIXI', color: '#10b981' }
};

export const ARTM_ALL_MODES = {
  A:   { label: 'All Modes A',   reg1: 3.75, reg2: 3.50, reg10: 3.50, red1: 2.75, red2: 2.50, red10: 2.35, mon_reg: 110.00, mon_red: 66.00 },
  AB:  { label: 'All Modes AB',  reg1: 5.00, reg2: 4.875, reg10: 4.75, red1: 3.50, red2: 3.25, red10: 3.225, mon_reg: 170.00, mon_red: 102.00 },
  ABC: { label: 'All Modes ABC', reg1: 7.00, reg2: 6.75, reg10: 6.175, red1: 4.75, red2: 4.50, red10: 4.125, mon_reg: 206.00, mon_red: 123.50 }
};

export function computeTripCosts(path, opRates, capRates, includeCapital) {
  const byMode = {};
  let totalOpCost = 0;
  let totalCapCost = 0;
  let transitKm = 0;
  let walkKm = 0;

  for (const e of path.edges) {
    if (!byMode[e.mode]) {
      byMode[e.mode] = { dist: 0, stops: 0, opCost: 0, capCost: 0, cost: 0 };
    }
    const opR = opRates[e.mode] ?? 0;
    const capR = includeCapital ? (capRates[e.mode] ?? 0) : 0;
    const oc = e.dist * opR;
    const cc = e.dist * capR;
    byMode[e.mode].dist += e.dist;
    byMode[e.mode].stops += 1;
    byMode[e.mode].opCost += oc;
    byMode[e.mode].capCost += cc;
    byMode[e.mode].cost += oc + cc;
    totalOpCost += oc;
    totalCapCost += cc;
    if (e.mode === 'walk') walkKm += e.dist;
    else transitKm += e.dist;
  }

  return {
    totalOpCost,
    totalCapCost,
    totalCost: totalOpCost + totalCapCost,
    transitKm,
    walkKm,
    byMode
  };
}

export function computeArtmFare(data, path, optId, monthlyTrips = 40) {
  if (!path.nodes.length) return { label: '—', perTrip: 0 };

  let usesRail = false;
  let uses747 = false;
  let maxZone = 'A';
  const rank = { A: 1, B: 2, C: 3, D: 4 };
  const baseN = data.nodes.length;

  for (const idx of path.nodes) {
    if (idx >= baseN) continue;
    const z = data.nodes[idx][5] || 'A';
    if ((rank[z] || 1) > (rank[maxZone] || 1)) maxZone = z;
  }
  for (const e of path.edges) {
    if (e.mode === 'rem' || e.mode === 'metro' || e.mode === 'exo_train') usesRail = true;
    if (e.line === 'stm_bus:747') uses747 = true;
  }

  const trips = Math.max(1, monthlyTrips || 40);

  if (uses747 && !usesRail) {
    return { label: 'STM Bus 747 YUL', perTrip: 11.25 };
  }
  if (!usesRail) {
    if (optId === 'mon_reg') return { label: `Bus Monthly ($110 / ${trips})`, perTrip: 110.0 / trips };
    if (optId === 'mon_red') return { label: `Bus Monthly Red. ($66 / ${trips})`, perTrip: 66.0 / trips };
    const isRed = optId.startsWith('red');
    return { label: 'Bus Only (Zones A–C)', perTrip: isRed ? 2.75 : 3.75 };
  }

  const tier = maxZone === 'C' || maxZone === 'D' ? 'ABC' : maxZone === 'B' ? 'AB' : 'A';
  const row = ARTM_ALL_MODES[tier];
  if (optId === 'mon_reg' || optId === 'mon_red') {
    const passPrice = row[optId];
    return {
      label: `${row.label} Monthly ($${passPrice.toFixed(0)} / ${trips})`,
      perTrip: passPrice / trips
    };
  }
  return {
    label: row.label,
    perTrip: row[optId] ?? row.reg1
  };
}
