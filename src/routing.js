/* Binary Min-Heap Dijkstra with Cross-Walk Transfer Tracking, Indoor Interchanges & Commute Options */

class MinHeap {
  constructor() {
    this.h = [];
  }
  push(item) {
    this.h.push(item);
    let i = this.h.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.h[p][0] <= this.h[i][0]) break;
      [this.h[p], this.h[i]] = [this.h[i], this.h[p]];
      i = p;
    }
  }
  pop() {
    const top = this.h[0];
    const last = this.h.pop();
    if (this.h.length > 0) {
      this.h[0] = last;
      let i = 0;
      const n = this.h.length;
      while (true) {
        let best = i;
        const l = 2 * i + 1;
        const r = 2 * i + 2;
        if (l < n && this.h[l][0] < this.h[best][0]) best = l;
        if (r < n && this.h[r][0] < this.h[best][0]) best = r;
        if (best === i) break;
        [this.h[i], this.h[best]] = [this.h[best], this.h[i]];
        i = best;
      }
    }
    return top;
  }
  get size() {
    return this.h.length;
  }
}

export function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371.0;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function buildAdjacency(data, includeUpcoming, railDistMode = 'track', includeExoTrain = true) {
  const n = data.nodes.length;
  const adj = Array.from({ length: n }, () => []);
  const active = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const upOk = includeUpcoming || data.nodes[i][7] !== 'upcoming';
    const exoOk = includeExoTrain || data.nodes[i][4] !== 'exo Train';
    active[i] = upOk && exoOk ? 1 : 0;
  }
  for (let i = 0; i < data.edges.length; i++) {
    const [u, v, trackKm, lineKey, mode] = data.edges[i];
    if (!active[u] || !active[v]) continue;
    const lineObj = data.lines[lineKey];
    if (lineObj?.upcoming && !includeUpcoming) continue;
    if (mode === 'exo_train' && !includeExoTrain) continue;

    let distKm = trackKm;
    if (railDistMode === 'haversine' && (mode === 'rem' || mode === 'metro' || mode === 'exo_train')) {
      const nu = data.nodes[u];
      const nv = data.nodes[v];
      distKm = haversineKm(nu[2], nu[3], nv[2], nv[3]);
    }
    adj[u].push({ to: v, dist: distKm, line: lineKey, mode });
  }
  return { adj, active };
}

function findNearestStops(data, active, lat, lng, maxCount = 12) {
  const candidates = [];
  for (let i = 0; i < data.nodes.length; i++) {
    if (!active[i]) continue;
    const n = data.nodes[i];
    const d = haversineKm(lat, lng, n[2], n[3]) * 1.15;
    candidates.push({ idx: i, dist: d, isRail: n[4] === 'REM' || n[4] === 'STM Metro' || n[4] === 'exo Train' });
  }
  candidates.sort((a, b) => a.dist - b.dist);
  const picked = candidates.slice(0, maxCount);
  const nearestRail = candidates.find((c) => c.isRail && c.dist <= 2.5);
  if (nearestRail && !picked.some((p) => p.idx === nearestRail.idx)) {
    picked.push(nearestRail);
  }
  return picked;
}

function isIndoorStationInterchange(data, u, v, dist) {
  if (u >= data.nodes.length || v >= data.nodes.length) return false;
  const nu = data.nodes[u];
  const nv = data.nodes[v];
  const rail = (ag) => ag === 'REM' || ag === 'STM Metro' || ag === 'exo Train';
  return rail(nu[4]) && rail(nv[4]) && dist <= 0.25;
}

export function computeAllShortestPaths(
  data,
  graph,
  startIdx,
  customOrigin = null,
  customDest = null,
  profile = null,
  earlyStopIdx = -1
) {
  const opts = {
    streetWalkMult: 2.6,
    streetWalkPenalty: 1.20,
    interchangePenalty: 0.10,
    boardingPenalty: 0.80,
    xferPenalty: 4.5,
    busMult: 1.0,
    allowRail: true,
    ...profile
  };
  const baseN = data.nodes.length;
  const hasPinO = Boolean(customOrigin);
  const hasPinD = Boolean(customDest);
  const totalN = baseN + (hasPinO ? 1 : 0) + (hasPinD ? 1 : 0);
  const pinOIdx = hasPinO ? baseN : -1;
  const pinDIdx = hasPinD ? baseN + (hasPinO ? 1 : 0) : -1;
  const effectiveStart = hasPinO ? pinOIdx : startIdx;

  const extraOut = new Map();
  const addExtra = (u, edge) => {
    if (!extraOut.has(u)) extraOut.set(u, []);
    extraOut.get(u).push(edge);
  };

  if (hasPinO) {
    for (const c of findNearestStops(data, graph.active, customOrigin.lat, customOrigin.lng, 12)) {
      addExtra(pinOIdx, { to: c.idx, dist: Math.max(0.02, c.dist), line: 'xfer:rail', mode: 'walk' });
    }
  } else if (startIdx >= 0 && startIdx < baseN) {
    // Allow initial walking access up to 0.9 km from origin stop to nearby trunk/bus stops
    const oNode = data.nodes[startIdx];
    for (const c of findNearestStops(data, graph.active, oNode[2], oNode[3], 12)) {
      if (c.idx !== startIdx && c.dist <= 0.9) {
        addExtra(startIdx, { to: c.idx, dist: Math.max(0.02, c.dist), line: 'xfer:rail', mode: 'walk' });
      }
    }
  }

  if (hasPinD) {
    for (const c of findNearestStops(data, graph.active, customDest.lat, customDest.lng, 12)) {
      addExtra(c.idx, { to: pinDIdx, dist: Math.max(0.02, c.dist), line: 'xfer:rail', mode: 'walk' });
    }
  } else if (earlyStopIdx >= 0 && earlyStopIdx < baseN) {
    // Allow final walking egress up to 0.9 km to destination stop
    const dNode = data.nodes[earlyStopIdx];
    for (const c of findNearestStops(data, graph.active, dNode[2], dNode[3], 12)) {
      if (c.idx !== earlyStopIdx && c.dist <= 0.9) {
        addExtra(c.idx, { to: earlyStopIdx, dist: Math.max(0.02, c.dist), line: 'xfer:rail', mode: 'walk' });
      }
    }
  }

  if (hasPinO && hasPinD) {
    const directWalk = haversineKm(customOrigin.lat, customOrigin.lng, customDest.lat, customDest.lng) * 1.15;
    if (directWalk <= 2.5) {
      addExtra(pinOIdx, { to: pinDIdx, dist: Math.max(0.02, directWalk), line: 'xfer:rail', mode: 'walk' });
    }
  }

  const weight = new Float64Array(totalN).fill(Infinity);
  const realDist = new Float64Array(totalN).fill(Infinity);
  const prev = new Int32Array(totalN).fill(-1);
  const prevEdge = new Array(totalN).fill(null);
  const lastTransitLine = new Array(totalN).fill(null);

  if (effectiveStart < 0 || effectiveStart >= totalN || (!hasPinO && !graph.active[effectiveStart])) {
    return { weight, realDist, prev, prevEdge, effectiveStart, pinOIdx, pinDIdx };
  }

  weight[effectiveStart] = 0;
  realDist[effectiveStart] = 0;
  const heap = new MinHeap();
  heap.push([0, effectiveStart]);

  while (heap.size > 0) {
    const [w, u] = heap.pop();
    if (w > weight[u]) continue;
    if (earlyStopIdx >= 0 && u === earlyStopIdx) break;
    const baseEdges = u < baseN ? graph.adj[u] : [];
    const pinEdges = extraOut.get(u) || [];
    const uTransitLine = lastTransitLine[u];

    for (const edges of [baseEdges, pinEdges]) {
      for (let i = 0; i < edges.length; i++) {
        const e = edges[i];
        if (!opts.allowRail && (e.mode === 'rem' || e.mode === 'metro' || e.mode === 'exo_train')) continue;
        const isBus = e.mode === 'stm_bus' || e.mode === 'stl_bus' || e.mode === 'exo_bus';
        let stepWeight = 0;
        let nextTransitLine = uTransitLine;

        if (e.mode === 'walk') {
          if (isIndoorStationInterchange(data, u, e.to, e.dist)) {
            stepWeight = e.dist + opts.interchangePenalty;
          } else if (u === effectiveStart || e.to === earlyStopIdx) {
            // Origin/destination access walk: mild penalty so walking to a direct bus beats transferring
            stepWeight = e.dist * 1.4 + 0.15;
          } else {
            // Mid-trip street walk: strongly discouraged
            stepWeight = e.dist * opts.streetWalkMult + opts.streetWalkPenalty;
          }
        } else {
          const modeCost = e.dist * (isBus ? opts.busMult : 1.0);
          // True transit-to-transit transfer penalty even across an intermediate walk leg
          const isNewBoard = uTransitLine !== e.line;
          const bp = isNewBoard ? (uTransitLine ? opts.xferPenalty : opts.boardingPenalty) : 0;
          stepWeight = modeCost + bp;
          nextTransitLine = e.line;
        }

        const altW = w + stepWeight;
        if (altW < weight[e.to]) {
          weight[e.to] = altW;
          realDist[e.to] = realDist[u] + e.dist;
          prev[e.to] = u;
          prevEdge[e.to] = e;
          lastTransitLine[e.to] = nextTransitLine;
          heap.push([altW, e.to]);
        }
      }
    }
  }
  return { weight, realDist, prev, prevEdge, effectiveStart, pinOIdx, pinDIdx };
}

export function reconstructPath(res, startIdx, endIdx) {
  if (startIdx === endIdx) return { dist: 0, nodes: [startIdx], edges: [] };
  if (endIdx < 0 || endIdx >= res.realDist.length || !isFinite(res.realDist[endIdx])) {
    return { dist: Infinity, nodes: [], edges: [] };
  }
  const nodes = [];
  const edges = [];
  let cur = endIdx;
  while (cur !== -1 && cur !== startIdx) {
    nodes.push(cur);
    const p = res.prev[cur];
    const e = res.prevEdge[cur];
    if (p === -1 || !e) break;
    edges.push({ from: p, to: cur, dist: e.dist, line: e.line, mode: e.mode });
    cur = p;
  }
  nodes.push(startIdx);
  nodes.reverse();
  edges.reverse();
  return { dist: res.realDist[endIdx], nodes, edges };
}

function pathSignature(edges) {
  const lines = [];
  for (const e of edges) {
    if (e.mode === 'walk') continue;
    if (!lines.length || lines[lines.length - 1] !== e.line) lines.push(e.line);
  }
  return lines.join('>');
}

export function computeCommuteOptions(data, graph, originIdx, destIdx, customOrigin, customDest) {
  const baseN = data.nodes.length;
  const effectiveDest = customDest ? baseN + (customOrigin ? 1 : 0) : destIdx;

  const shortestRes = computeAllShortestPaths(data, graph, originIdx, customOrigin, customDest, null, effectiveDest);
  const effectiveStart = shortestRes.effectiveStart;

  const profiles = [
    { id: 'shortest', label: 'Shortest Multimodal', res: shortestRes },
    {
      id: 'rail_pref',
      label: 'Rail-Preferred (REM/Métro)',
      res: computeAllShortestPaths(
        data,
        graph,
        originIdx,
        customOrigin,
        customDest,
        { busMult: 2.4, streetWalkMult: 2.2, streetWalkPenalty: 0.55, xferPenalty: 2.5 },
        effectiveDest
      )
    },
    {
      id: 'few_xfers',
      label: 'Fewer Transfers',
      res: computeAllShortestPaths(
        data,
        graph,
        originIdx,
        customOrigin,
        customDest,
        { xferPenalty: 6.5, streetWalkMult: 2.5, streetWalkPenalty: 0.80 },
        effectiveDest
      )
    },
    {
      id: 'bus_only',
      label: 'Bus-Only (No Rail)',
      res: computeAllShortestPaths(
        data,
        graph,
        originIdx,
        customOrigin,
        customDest,
        { allowRail: false, streetWalkMult: 2.2, streetWalkPenalty: 0.55, xferPenalty: 3.5 },
        effectiveDest
      )
    }
  ];

  const options = [];
  const seenSigs = new Set();

  for (const prof of profiles) {
    const path = reconstructPath(prof.res, effectiveStart, effectiveDest);
    if (!isFinite(path.dist) || !path.nodes.length) continue;
    const sig = `${pathSignature(path.edges)}|${path.dist.toFixed(1)}`;
    if (seenSigs.has(sig)) continue;
    seenSigs.add(sig);
    options.push({ id: prof.id, label: prof.label, path });
  }

  return { options, pinOIdx: shortestRes.pinOIdx, pinDIdx: shortestRes.pinDIdx, effectiveStart, effectiveDest };
}
