export const areas = {
  central: "Central Trichy",
  thillai: "Thillai Nagar · Puthur",
  woraiyur: "Woraiyur",
  srirangam: "Srirangam",
  manapparai: "Manapparai"
};

export const categories = {
  lighting: ["Poor lighting", false],
  crossing: ["Difficult crossing", false],
  obstruction: ["Obstructed pavement", false],
  isolated: ["Quiet frontage", false],
  welllit: ["Working streetlights", true],
  staffed: ["Staffed frontage", true],
  clearpath: ["Clear pavement", true]
};

export const ist = now => new Date((now ?? Date.now()) + 330 * 60000).toISOString();
export const approx = (a, b) => Math.hypot((a[0] - b[0]) * 109000, (a[1] - b[1]) * 111195);
export const coordText = p => p[1].toFixed(5) + ", " + p[0].toFixed(5);
export const validPoint = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) &&
  p[0] >= 75 && p[0] <= 81 && p[1] >= 7 && p[1] <= 15;

export function parsePoint(value) {
  const match = /^\s*(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*$/.exec(value);
  const p = match && [Number(match[2]), Number(match[1])];
  return validPoint(p) ? p : null;
}

export async function json(url, timeout = 10000, options = {}) {
  const timer = AbortSignal.timeout(timeout);
  const signal = options.signal ? AbortSignal.any([timer, options.signal]) : timer;
  const result = await fetch(url, { signal });
  if (!result.ok) throw Error("Source returned " + result.status);
  return result.json();
}

const datasets = new Map();
export function loadData(key) {
  if (!datasets.has(key)) {
    datasets.set(key, json("data/" + key + ".json").catch(error => {
      datasets.delete(key);
      throw error;
    }));
  }
  return datasets.get(key);
}

let wasm;
export async function loadEngine() {
  try {
    const binary = await (await fetch("data/route.wasm")).arrayBuffer();
    wasm = (await WebAssembly.instantiate(binary)).instance.exports;
  } catch {
    wasm = null;
  }
}

export const localToWorld = (data, [x, y]) => [
  data.origin[1] + x / data.origin[2], data.origin[0] - y / data.origin[3]
];
export const worldToLocal = (data, [lng, lat]) => [
  (lng - data.origin[1]) * data.origin[2], (data.origin[0] - lat) * data.origin[3]
];

export function localPlaces(data) {
  return data.places.map(([name, kind, x, y]) => ({ name, kind, point: localToWorld(data, [x, y]) }));
}

export function contains(data, point) {
  return data.outline.some(poly => poly[0] && insideRing(point, poly[0]) &&
    poly.slice(1).every(hole => !insideRing(point, hole)));
}

function insideRing([x, y], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [a, b] = ring[i];
    const [c, d] = ring[j];
    if ((b > y) !== (d > y) && x < (c - a) * (y - b) / (d - b) + a) inside = !inside;
  }
  return inside;
}

const graphCache = new WeakMap();
function graphOf(data) {
  if (graphCache.has(data)) return graphCache.get(data);
  const adj = data.vertices.map(() => []);
  const arcs = [];
  const edges = data.edges.map(([id, a, b, metres, name, road, direction, xy], index) => ({
    id, a, b, metres, name, road, direction, xy, index
  }));
  for (const edge of edges) {
    const { a, b, direction } = edge;
    if (direction !== -1) add(a, b, edge, false);
    if (direction !== 1) add(b, a, edge, true);
  }
  const graph = { arcs, adj, edges, nodes: [...new Set(edges.flatMap(e => [e.a, e.b]))] };
  graphCache.set(data, graph);
  return graph;
  function add(a, b, edge, reverse) {
    const arc = { a, b, edge, reverse };
    adj[a].push(arc);
    arcs.push(arc);
  }
}

function nearestNode(data, graph, point) {
  const [x, y] = worldToLocal(data, point);
  let id = -1;
  let distance = Infinity;
  for (const i of graph.nodes) {
    const [a, b] = data.vertices[i];
    const metres = Math.hypot(x - a, y - b);
    if (metres < distance) {
      id = i;
      distance = metres;
    }
  }
  return { id, distance };
}

function shortestWalk(data, graph, from, to, cost) {
  if (wasm) {
    const pointer = wasm.reserve_edges(graph.arcs.length);
    const view = new Uint32Array(wasm.memory.buffer, pointer, graph.arcs.length * 3);
    graph.arcs.forEach(({a, b, edge}, i) => {
      view[3 * i] = a;
      view[3 * i + 1] = b;
      view[3 * i + 2] = Math.max(1, Math.round(cost(edge) * 100));
    });
    const n = wasm.route(data.vertices.length, from, to);
    if (n <= 0) return null;
    return Array.from(new Uint32Array(wasm.memory.buffer, wasm.route_words(), n), i => graph.arcs[i]);
  }

  const remaining = new Set(graph.nodes);
  const past = new Array(data.vertices.length);
  const best = new Float64Array(data.vertices.length).fill(Infinity);
  best[from] = 0;
  while (remaining.size) {
    let next = -1;
    let score = Infinity;
    for (const v of remaining) {
      if (best[v] < score) {
        next = v;
        score = best[v];
      }
    }
    if (next < 0) return null;
    if (next === to) break;
    remaining.delete(next);
    for (const arc of graph.adj[next]) {
      const candidate = score + cost(arc.edge);
      if (candidate < best[arc.b]) {
        best[arc.b] = candidate;
        past[arc.b] = arc;
      }
    }
  }
  const result = [];
  for (let p = to; p !== from;) {
    const arc = past[p];
    if (!arc) return null;
    result.push(arc);
    p = arc.a;
  }
  return result.reverse();
}

function edgeLine(data, edge, reverse = false) {
  const points = [];
  for (let i = 0; i < edge.xy.length; i += 2) {
    points.push(localToWorld(data, edge.xy.slice(i, i + 2)));
  }
  return reverse ? points.reverse() : points;
}

function offlineRoute(data, chain) {
  let metres = 0;
  const spans = [];
  const line = [];
  for (const arc of chain) {
    const points = edgeLine(data, arc.edge, arc.reverse);
    spans.push({ id: arc.edge.id, line: points, name: arc.edge.name });
    line.push(...(line.length ? points.slice(1) : points));
    metres += arc.edge.metres;
  }
  return {
    line, spans, metres, seconds: metres / 1.25, engine: "offline",
    key: chain.map(arc => arc.edge.id).join("|")
  };
}

export function closestOnLine(point, line) {
  const scaleX = 109000;
  const scaleY = 111195;
  let distance = Infinity;
  let position = line[0];
  let segment = 0;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const b = line[i];
    const dx = (b[0] - a[0]) * scaleX;
    const dy = (b[1] - a[1]) * scaleY;
    const px = (point[0] - a[0]) * scaleX;
    const py = (point[1] - a[1]) * scaleY;
    const t = Math.min(1, Math.max(0, (px * dx + py * dy) / (dx * dx + dy * dy || 1)));
    const d = Math.hypot(px - dx * t, py - dy * t);
    if (d < distance) {
      distance = d;
      position = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      segment = i;
    }
  }
  return { distance, position, segment };
}

export function edgePoint(data, id) {
  const edge = graphOf(data).edges.find(edge => edge.id === id);
  if (!edge) return null;
  const points = edgeLine(data, edge);
  const middle = Math.floor((points.length - 1) / 2);
  return [(points[middle][0] + points[middle + 1][0]) / 2, (points[middle][1] + points[middle + 1][1]) / 2];
}

export function reportMatchesWindow(report, lens) {
  const age = (Date.parse(ist().slice(0, 10)) - Date.parse(report.date)) / 86400000;
  if (age < 0 || age >= 14 || !Number.isFinite(age)) return false;
  const time = report.at || (report.band === "night" ? "20:00" : "12:00");
  const { mode, begin, end } = lens;
  if (mode === "all") return true;
  if (mode === "day") return time >= "06:00" && time < "18:00";
  if (mode === "night") return time < "06:00" || time >= "18:00";
  return begin === end || (begin < end ? time >= begin && time < end : time >= begin || time < end);
}

export function reportContext(route, reports, area) {
  const spots = new Map();
  const matched = [];
  for (const report of reports) {
    if (!validPoint(report.point)) continue;
    const existing = route.spans?.findIndex(span => span.id === report.edge && report.area === area) ?? -1;
    const nearest = closestOnLine(report.point, route.line);
    if (existing < 0 && nearest.distance > 28) continue;
    const segment = existing < 0 ? nearest.segment : existing;
    const concern = !categories[report.kind][1];
    const line = existing < 0 ? route.line.slice(segment - 1, segment + 1) : route.spans[existing].line;
    const key = (existing < 0 ? "p" : "e") + segment;
    if (!spots.has(key) || concern) spots.set(key, { line, point: nearest.position, concern });
    matched.push(report);
  }
  return {
    positive: matched.filter(report => categories[report.kind][1]).length,
    concerns: matched.filter(report => !categories[report.kind][1]).length,
    spots: [...spots.values()]
  };
}

export function offlineRoutes(data, start, end, activeReports, area) {
  const graph = graphOf(data);
  const a = nearestNode(data, graph, start);
  const b = nearestNode(data, graph, end);
  if (Math.max(a.distance, b.distance) > 180) throw Error("A point is outside this offline street map. Choose a nearby mapped street or switch to Tamil Nadu.");
  if (a.id === b.id) throw Error("Both points meet at the same mapped junction. Choose a different destination.");
  const best = shortestWalk(data, graph, a.id, b.id, edge => edge.metres);
  if (!best) throw Error("No connected walking route was found. Try another intersection or landmark.");

  const primary = offlineRoute(data, best);
  const candidates = new Map([[primary.key, { route: primary, chain: best }]]);
  const concerns = activeReports.filter(report => !categories[report.kind][1]);
  const penalty = new Map();
  for (const edge of (concerns.length ? graph.edges : [])) {
    if (concerns.some(report =>
      (report.area === area && report.edge === edge.id) || closestOnLine(report.point, edgeLine(data, edge)).distance < 20)) {
      penalty.set(edge.index, 3);
    }
  }
  const weights = new Map();
  let latest = best;
  for (let i = 0; i < 14; i++) {
    if (i) {
      for (const { edge } of latest) weights.set(edge.index, (weights.get(edge.index) || 0) + .22);
    }
    const chain = shortestWalk(data, graph, a.id, b.id, edge =>
      edge.metres * (1 + (penalty.get(edge.index) || 0) + (weights.get(edge.index) || 0))
    );
    if (!chain) break;
    latest = chain;
    add(chain);
  }
  const stride = Math.max(1, Math.floor(best.length / 14));
  for (let i = 0; i < best.length; i += stride) {
    const omitted = best[i].edge.index;
    const chain = shortestWalk(data, graph, a.id, b.id, edge => edge.metres * (edge.index === omitted ? 900 : 1));
    if (chain) add(chain);
  }
  const sorted = [...candidates.values()].filter(item => item.route.key !== primary.key)
    .sort((a, b) => a.route.metres - b.route.metres);
  const picked = [candidates.get(primary.key)];
  const seen = new Set([primary.key]);
  const bestContext = reportContext(primary, activeReports, area).concerns;
  const fewer = sorted.find(item => reportContext(item.route, activeReports, area).concerns < bestContext);
  if (fewer) choose(fewer);
  for (const threshold of [.91, .97, .997]) {
    for (const item of sorted) {
      if (picked.length === 5 || (picked.length >= 3 && threshold > .91)) break;
      if (!seen.has(item.route.key) && picked.every(other => overlap(item, other) < threshold)) choose(item);
    }
  }
  return picked.map(item => item.route);

  function add(chain) {
    const route = offlineRoute(data, chain);
    if (route.metres <= primary.metres * 1.9 + 160 && !candidates.has(route.key)) {
      candidates.set(route.key, { route, chain });
    }
  }
  function choose(item) {
    picked.push(item);
    seen.add(item.route.key);
  }
  function overlap(a, b) {
    const ids = new Set(b.chain.map(arc => arc.edge.id));
    const shared = a.chain.reduce((n, arc) => n + (ids.has(arc.edge.id) ? arc.edge.metres : 0), 0);
    return shared / Math.max(a.route.metres, b.route.metres);
  }
}

const onlineCache = new Map();

export async function statewideRoutes(start, end, signal) {
  const pair = [start, end].map(p => p.map(n => n.toFixed(5)).join(",")).join(";");
  if (onlineCache.has(pair)) return onlineCache.get(pair);
  const base = "https://routing.openstreetmap.de/routed-foot/route/v1/driving/";
  const params = "?overview=full&geometries=geojson&steps=false";
  let reply;
  try {
    reply = await json(base + pair + params + "&alternatives=3", 12000, {signal});
  } catch (error) {
    if (signal.aborted) throw error;
    await wait(1150);
    reply = await json(base + pair + params + "&alternatives=true", 10000, {signal});
  }
  const routes = unpack(reply).filter((candidate,index,list) => list.slice(0,index).every(item => candidate.key !== item.key));
  if (!routes.length) throw Error("No walking route was returned for those points.");
  if (routes.length < 3 && routes[0].metres >= 240) {
    const midway = routes[0].line[Math.floor(routes[0].line.length / 2)];
    const mag = Math.min(230, Math.max(65, routes[0].metres / 8));
    const width = approx(start, end);
    const orthogonal = width > 20 ? [-(end[1] - start[1]) * mag / width, (end[0] - start[0]) * mag / width] : [.001, 0];
    for (const sign of [1, -1]) {
      if (routes.length >= 3 || signal.aborted) break;
      const via = midway.map((n, i) => n + orthogonal[i] * sign).map(n => n.toFixed(5)).join(",");
      await wait(1150);
      try {
        const candidate = unpack(await json(base + [pair.split(";")[0], via, pair.split(";")[1]].join(";") + params + "&continue_straight=true", 5500, {signal}))[0];
        if (candidate && candidate.metres < routes[0].metres * 1.65 &&
          candidate.line.every((point, index, line) => index < 5 || approx(point, line[index - 4]) > 1) &&
          routes.every(existing => isDistinctRoute(candidate, existing))) routes.push(candidate);
      } catch {
        if (signal.aborted) break;
      }
    }
  }
  if (signal.aborted) throw signal.reason;
  if (onlineCache.size >= 16) onlineCache.delete(onlineCache.keys().next().value);
  onlineCache.set(pair, routes.slice(0, 5));
  return onlineCache.get(pair);
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function unpack(reply) {
  if (reply?.code !== "Ok" || !Array.isArray(reply.routes)) return [];
  return reply.routes.flatMap(route => {
    const line = route.geometry?.coordinates;
    if (!Array.isArray(line) || line.length < 2 || !line.every(validPoint) ||
      !Number.isFinite(route.distance) || route.distance <= 0 || !Number.isFinite(route.duration)) return [];
    return [{ key: line.map(p => p.join(",")).join(";"), line, metres: route.distance,
      seconds: route.duration || route.distance / 1.25, engine: "online" }];
  });
}

export function isDistinctRoute(a, b, threshold = .13) {
  const step = Math.max(1, Math.floor(a.line.length / 36));
  const sample = a.line.filter((point, index) => index % step === 0);
  return sample.filter(point => closestOnLine(point, b.line).distance > 26).length / sample.length > threshold;
}
