/* Binary Min-Heap Dijkstra with Track/Haversine Rail Mode, Map Pins & Multiple Commute Options */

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

export function buildAdjacency(data, includeUpcoming, railDistMode = 'track') {
  const n = data.nodes.length;
  const adj = Array.from({ length: n }, () => []);
  const active = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    active[i] = includeUpcoming || data.nodes[i][7] !== 'upcoming' ? 1 : 0;
  }
  for (let i = 0; i < data.edges.length; i++) {
    const [u, v, trackKm, lineKey, mode] = data.edges[i];
    if (!active[u] || !active[v]) continue;
    const lineObj = data.lines[lineKey];
    if (lineObj?.upcoming && !includeUpcoming) continue;

    let distKm = trackKm;
    if (railDistMode === 'haversine' && (mode === 'rem' || mode === 'metro')) {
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
    walkPenalty: 0.55,
    xferPenalty: 1.20,
    stationXferPenalty: 0.20,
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
  }
  if (hasPinD) {
    for (const c of findNearestStops(data, graph.active, customDest.lat, customDest.lng, 12)) {
      addExtra(c.idx, { to: pinDIdx, dist: Math.max(0.02, c.dist), line: 'xfer:rail', mode: 'walk' });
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
    const prevL = prevEdge[u]?.line;

    const isRailNode = u < baseN && (data.nodes[u][4] === 'REM' || data.nodes[u][4] === 'STM Metro' || data.nodes[u][4] === 'exo Train');
    for (const edges of [baseEdges, pinEdges]) {
      const prevMode = prevEdge[u]?.mode;
      for (let i = 0; i < edges.length; i++) {
        const e = edges[i];
        // Never chain consecutive walk edges (prevents walking stop-to-stop-to-stop)
        if (prevMode === 'walk' && e.mode === 'walk') continue;
        if (!opts.allowRail && (e.mode === 'rem' || e.mode === 'metro' || e.mode === 'exo_train')) continue;
        const toRail = e.to < baseN && (data.nodes[e.to][4] === 'REM' || data.nodes[e.to][4] === 'STM Metro' || data.nodes[e.to][4] === 'exo Train');
        const isStationInterchange = e.mode === 'walk' && isRailNode && toRail && e.dist <= 0.25;
        const isBus = e.mode === 'stm_bus' || e.mode === 'stl_bus' || e.mode === 'exo_bus';
        const modeCost = e.dist * (isBus ? opts.busMult : (e.mode === 'walk' ? (isStationInterchange ? 1.0 : 2.2) : 1.0));
        const wp = e.mode === 'walk' ? (isStationInterchange ? 0.05 : opts.walkPenalty) : 0;
        const xp = prevL && prevL !== e.line && e.mode !== 'walk'
          ? (isRailNode ? opts.stationXferPenalty : opts.xferPenalty)
          : 0;
        const altW = w + modeCost + wp + xp;
        if (altW < weight[e.to]) {
          weight[e.to] = altW;
          realDist[e.to] = realDist[u] + e.dist;
          prev[e.to] = u;
          prevEdge[e.to] = e;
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
        { busMult: 2.2, walkPenalty: 0.65, xferPenalty: 1.50, stationXferPenalty: 0.20 },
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
        { xferPenalty: 4.5, walkPenalty: 0.80, stationXferPenalty: 1.00 },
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
        { allowRail: false, walkPenalty: 0.55, xferPenalty: 2.0, stationXferPenalty: 2.0 },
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
