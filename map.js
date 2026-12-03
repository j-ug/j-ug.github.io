import { localToWorld, localPlaces, approx } from "./routing.js";

const $ = id => document.getElementById(id);
const canvas = $("atlas");
const liveTarget = $("live-map");
const stage = $("map-stage");
const ctx = canvas.getContext("2d");
const defaultCentre = [78.683, 10.8];
const colors = { selected: "#7848a5", alternate: "#9b7bb5", green: "#168253", red: "#ba3260", gps: "#2378a6" };
const bound = (n, a, b) => Math.min(b, Math.max(a, n));
const areaColors = ["#e4dce4", "#e7d9e9", "#cfe7d6", "#c8e3ef"];

export class WalkMap {
  constructor(onPick, onPlace, onBase) {
    this.onPick = onPick;
    this.onPlace = onPlace;
    this.onBase = onBase;
    this.center = defaultCentre;
    this.scale = .22;
    this.layer = "hybrid";
    this.points = [];
    this.routes = [];
    this.gps = [];
    this.features = [];
    this.pointers = new Map();
    this.tiles = new Map();
    this.bind();
  }

  bind() {
    new ResizeObserver(() => {
      this.invalidate();
      this.map?.resize();
      if (this.fitted) this.fit(this.fitted, false);
    }).observe(stage);
    canvas.addEventListener("pointerdown", event => {
      canvas.setPointerCapture(event.pointerId);
      this.pointers.set(event.pointerId, [event.offsetX, event.offsetY]);
      if (this.pointers.size === 1) this.drag = { start: [event.offsetX, event.offsetY], moved: false };
      else if (this.drag) this.drag.moved = true;
    });
    canvas.addEventListener("pointermove", event => {
      if (!this.pointers.has(event.pointerId)) return;
      const p = [event.offsetX, event.offsetY];
      const old = this.pointers.get(event.pointerId);
      if (this.pointers.size === 2) {
        const other = [...this.pointers].find(([id]) => id !== event.pointerId)[1];
        const a = Math.hypot(old[0] - other[0], old[1] - other[1]);
        const b = Math.hypot(p[0] - other[0], p[1] - other[1]);
        if (a > 10 && b > 10) this.zoom(b / a, [(p[0] + other[0]) / 2, (p[1] + other[1]) / 2]);
      } else {
        if (this.drag && !this.drag.moved && Math.hypot(p[0] - this.drag.start[0], p[1] - this.drag.start[1]) < 4) return;
        if (this.drag) this.drag.moved = true;
        this.pan(p[0] - old[0], p[1] - old[1]);
      }
      this.pointers.set(event.pointerId, p);
    });
    canvas.addEventListener("pointerup", event => {
      this.pointers.delete(event.pointerId);
      if (this.drag && !this.drag.moved) {
        this.clicked(this.unproject([event.offsetX, event.offsetY]), [event.offsetX, event.offsetY]);
      }
      this.drag = null;
    });
    canvas.addEventListener("pointercancel", event => {
      this.pointers.delete(event.pointerId);
      this.drag = null;
    });
    canvas.addEventListener("wheel", event => {
      if (!event.ctrlKey && document.activeElement !== canvas) return;
      event.preventDefault();
      this.zoom(event.deltaY < 0 ? 1.14 : .875, [event.offsetX, event.offsetY]);
    }, { passive: false });
    canvas.addEventListener("keydown", event => {
      const directions = { ArrowLeft: [38, 0], ArrowRight: [-38, 0], ArrowUp: [0, 38], ArrowDown: [0, -38] };
      if (directions[event.key]) this.pan(...directions[event.key]);
      else if (["+", "="].includes(event.key)) this.zoom(1.25);
      else if (event.key === "-") this.zoom(.8);
      else return;
      event.preventDefault();
    });
    document.fonts?.ready.then(() => this.invalidate());
    window.addEventListener("offline", () => this.setBase(this.layer));
    window.addEventListener("online", () => this.setBase(this.layer));
  }

  get width() { return canvas.clientWidth; }
  get height() { return canvas.clientHeight; }
  get live() { return this.map && !liveTarget.hidden && liveTarget.style.visibility !== "hidden"; }
  getCenter() { return this.live ? this.map.getCenter().toArray() : this.center; }

  project([x, y]) {
    return [this.width / 2 + (x - this.center[0]) * this.scale * 109000,
      this.height / 2 - (y - this.center[1]) * this.scale * 111195];
  }

  unproject([x, y]) {
    return [this.center[0] + (x - this.width / 2) / (this.scale * 109000),
      this.center[1] - (y - this.height / 2) / (this.scale * 111195)];
  }

  pan(dx, dy) {
    this.center = this.unproject([this.width / 2 - dx, this.height / 2 - dy]);
    this.fitted = null;
    this.invalidate();
    this.updateCoordinates();
  }

  zoom(amount, anchor) {
    this.fitted = null;
    if (this.live) {
      this.map.setZoom(this.map.getZoom() + Math.log2(amount));
      return;
    }
    const p = anchor && this.unproject(anchor);
    this.scale = bound(this.scale * amount, .00023, 3.8);
    if (anchor) {
      const q = this.unproject(anchor);
      this.center = this.center.map((value, i) => value + p[i] - q[i]);
    }
    this.invalidate();
    this.updateCoordinates();
  }

  fit(points, animate = true) {
    if (!points?.length || !this.width) return;
    this.fitted = points;
    let [l, b, r, t] = [...points[0], ...points[0]];
    for (const [x, y] of points) {
      l = Math.min(l, x);
      r = Math.max(r, x);
      b = Math.min(b, y);
      t = Math.max(t, y);
    }
    const narrow = this.width < 560;
    const padx = narrow ? 42 : 92;
    const pady = narrow ? 55 : 65;
    const available = [Math.max(70, this.width - 2 * padx), Math.max(65, this.height - 2 * pady)];
    this.center = [(l + r) / 2, (b + t) / 2];
    this.scale = bound(Math.min(available[0] / Math.max(500, (r - l) * 109000),
      available[1] / Math.max(500, (t - b) * 111195)), .00023, .54);
    this.invalidate();
    if (this.live) {
      if (l === r && b === t) {
        this.map.jumpTo({ center: this.center, zoom: 15 });
      } else {
        const duration = animate && !matchMedia("(prefers-reduced-motion: reduce)").matches ? 330 : 0;
        this.map.fitBounds([[l, b], [r, t]], {padding: {top:pady, bottom:pady, left:padx, right:padx}, maxZoom: 16.8, duration});
      }
    }
    this.updateCoordinates();
  }

  area(data, state, district) {
    this.data = data;
    this.state = state;
    this.district = district;
    this.atlasPlaces = state
      ? data.cities.map(([name, x, y]) => ({name, point:[x,y], kind:"City"}))
      : localPlaces(data);
    this.atlasPolygons = !state ? data.areas.map(([kind, line]) => [kind, this.flatLine(line)])
      : data.outline.map(poly => poly.map(ring => new Float64Array(ring.flat())));
    this.atlasRoads = !state ? [...data.roads].sort((a,b) => a[0] - b[0])
      .map(([kind, line]) => [kind, this.flatLine(line)]) : [];
    this.atlasRails = !state ? data.rails.map(line => this.flatLine(line)) : [];
    this.atlasLabels = !state ? data.labels.map(([name, x, y]) => ({ name, point:localToWorld(data, [x, y]) })) : [];
    this.atlasPolygons = this.atlasPolygons.map(item => state ? item.map(line => [line, extent(line)]) : [item[0], item[1], extent(item[1])]);
    this.atlasRoads = this.atlasRoads.map(([code, line]) => [code, line, extent(line)]);
    this.atlasRails = this.atlasRails.map(line => [line, extent(line)]);
    this.invalidate();
    this.liveOverlay();
  }

  areaBounds() {
    if (!this.data) return [defaultCentre];
    if (this.state) {
      if (this.district) return this.district[3].flatMap(poly => poly[0]);
      return this.data.bounds;
    }
    const b = this.data.bounds;
    return [localToWorld(this.data,b.slice(0,2)), localToWorld(this.data,b.slice(2))];
  }

  flatLine(line) {
    const out = new Float64Array(line.length);
    for (let i = 0; i < line.length; i += 2) out.set(localToWorld(this.data, [line[i], line[i + 1]]), i);
    return out;
  }

  update({ routes, active, points, gps, features }) {
    Object.assign(this, {routes, active, points, gps, features});
    this.invalidate();
    this.liveOverlay();
  }

  clicked(point, view) {
    if (this.onPick(point)) return;
    const all = [...(this.atlasPlaces || []), ...this.features];
    const place = all.reduce((best, item) => {
      const p = this.live ? this.map.project(item.point).toArray() : this.project(item.point);
      const distance = Math.hypot(view[0] - p[0], view[1] - p[1]);
      return distance < best.distance ? {item, distance} : best;
    }, {distance: 17});
    if (place.item) this.onPlace(place.item);
  }

  invalidate() {
    if (!this.raf) this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.draw();
    });
  }

  draw() {
    const w = this.width, h = this.height;
    if (!w || !h) return;
    const pixel = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(w * pixel) || canvas.height !== Math.round(h * pixel)) {
      canvas.width = Math.round(w * pixel);
      canvas.height = Math.round(h * pixel);
    }
    ctx.setTransform(pixel, 0, 0, pixel, 0, 0);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.fillStyle = this.state ? "#dce8f0" : "#ece6e9";
    ctx.fillRect(0, 0, w, h);
    const upper = this.unproject([-20, -20]);
    const lower = this.unproject([w + 20, h + 20]);
    const visible = ([l,b,r,t]) => l <= lower[0] && r >= upper[0] && b <= upper[1] && t >= lower[1];
    const project = p => this.project(p);
    const trace = (arr, closed = false) => {
      for (let i = 0; i < arr.length; i += 2) {
        const [x, y] = project([arr[i], arr[i + 1]]);
        if (i) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      }
      if (closed) ctx.closePath();
    };
    const line = (arr, color, width, dash = []) => {
      ctx.beginPath();
      trace(arr);
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.setLineDash(dash);
      ctx.stroke();
      ctx.setLineDash([]);
    };
    const label = (text, x, y, ink, size, weight = 800) => {
      if (x < 18 || x > w - 18 || y < 28 || y > h - 20) return;
      ctx.font = weight + " " + size + "px Nunito,sans-serif";
      ctx.textAlign = "center";
      ctx.strokeStyle = "#faf7fa";
      ctx.lineWidth = 3;
      ctx.strokeText(text, x, y);
      ctx.fillStyle = ink;
      ctx.fillText(text, x, y);
    };
    const circle = (p, r, color, stroke = "#fff", width = 2) => {
      ctx.beginPath();
      ctx.arc(...project(p), r, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = width;
      ctx.stroke();
    };
    const imagery = this.raster ? this.drawImagery(w,h) : false;
    if (!imagery && this.data && this.state) {
      for (const [outer, ...holes] of this.atlasPolygons) {
        if (!outer || !visible(outer[1])) continue;
        ctx.beginPath();
        for (const [ring] of [outer, ...holes]) trace(ring, true);
        ctx.fillStyle = "#eee2f0";
        ctx.fill("evenodd");
        ctx.lineWidth = 1;
        ctx.strokeStyle = "#ceb6d3";
        ctx.stroke();
      }
      if (this.district) {
        for (const poly of this.district[3]) {
          ctx.beginPath();
          for (const ring of poly) trace(ring.flat(), true);
          ctx.fillStyle = "#d9c1e3";
          ctx.fill("evenodd");
          ctx.strokeStyle = "#a876b3";
          ctx.stroke();
        }
      }
    } else if (!imagery && this.data) {
      const [x, y] = project(localToWorld(this.data, this.data.bounds.slice(0, 2)));
      const [r, b] = project(localToWorld(this.data, this.data.bounds.slice(2)));
      ctx.fillStyle = "#eee7e9";
      ctx.fillRect(x,y,r-x,b-y);
      for (const [kind, ring, box] of this.atlasPolygons) {
        if (!visible(box) || (kind === 0 && this.scale < .105)) continue;
        ctx.beginPath();
        trace(ring, true);
        ctx.fillStyle = areaColors[kind] || areaColors[0];
        ctx.fill();
      }
      for (const [rail, box] of this.atlasRails) {
        if (!visible(box)) continue;
        line(rail, "#b5a9b4", 2.4);
        line(rail, "#f4edf2", 1, [4,4]);
      }
      for (const [kind, road, box] of this.atlasRoads) {
        if (!visible(box)) continue;
        const width = [1.55,2.35,3.5,5.4,6.5][kind] * bound(this.scale * 2.8, .67, 1.6);
        if (kind > 0) line(road, kind >= 3 ? "#d8c6bc" : "#e3d9e3", width + 1.45);
        line(road, kind >= 3 ? "#fff1d8" : "#fffbfd", width);
      }
    }
    const printed = [];
    for (const item of this.atlasLabels || []) {
      const [x, y] = project(item.point);
      if (this.scale < .15 || !item.name || printed.some(p => Math.abs(p[0] - x) < 100 && Math.abs(p[1] - y) < 19)) continue;
      label(item.name, x,y,"#7d6681",10);
      printed.push([x,y]);
    }
    for (const route of this.routes) {
      if (route === this.active) continue;
      line(route.line.flat(), "#fffbff", 4.8);
      line(route.line.flat(), colors.alternate, 2.35, [5,5]);
    }
    if (this.active) {
      line(this.active.line.flat(), "#fff", 10);
      line(this.active.line.flat(), colors.selected, 5.4);
      for (const spot of this.active.context?.spots || []) {
        line(spot.line.flat(), spot.concern ? colors.red : colors.green, 6);
        circle(spot.point, 3.2, spot.concern ? colors.red : colors.green, "#fff", 1);
      }
    }
    const visiblePlaces = [...(this.atlasPlaces || []), ...this.features];
    const namedPlaces = [];
    for (const item of visiblePlaces) {
      const [x,y] = project(item.point);
      if (x < 7 || y < 7 || x > w-7 || y > h-7) continue;
      if (this.points.some(p => p && approx(item.point,p) < 38)) continue;
      circle(item.point, item.external ? 3.25 : 4.15, item.external ? "#32837d" : "#9b75a8");
      if (!item.external && !namedPlaces.some(p => Math.abs(p[0]-x)<94 && Math.abs(p[1]-y)<23)) {
        const name = item.name.length > 24 ? item.name.slice(0,22) + "…" : item.name;
        label(name,x,y-8,"#694970",10.5);
        namedPlaces.push([x,y]);
      }
    }
    this.points.forEach((p,i) => {
      if (!p) return;
      circle(p, 10, i === 0 ? "#573277" : "#a34e86", "#fff", 2.5);
      const [x,y] = project(p);
      ctx.textAlign = "center";
      ctx.font = "900 11px Nunito,sans-serif";
      ctx.fillStyle = "#fff";
      ctx.fillText(i === 0 ? "A" : "B", x, y+3.6);
      label(i === 0 ? "Start" : "Destination",x,y-15,"#4e2d60",11);
    });
    if (this.gps.length > 1) line(this.gps.flat(), colors.gps, 3, [4,4]);
    if (this.gps.length) circle(this.gps.at(-1), 6, colors.gps);
  }

  drawImagery(w, h) {
    const zoom = bound(Math.round(Math.log2(this.scale * 148000)), 4, 19);
    const count = 2 ** zoom;
    const col = lng => count * (lng + 180) / 360;
    const row = lat => count * (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2;
    const lat = y => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / count))) * 180 / Math.PI;
    const tl = this.unproject([0,0]);
    const br = this.unproject([w,h]);
    const requests = [];
    for (let x = Math.floor(col(tl[0])); x <= Math.floor(col(br[0])); x++) {
      for (let y = Math.floor(row(tl[1])); y <= Math.floor(row(br[1])); y++) {
        const [l,t] = this.project([x / count * 360 - 180,lat(y)]);
        const [r,b] = this.project([(x+1) / count * 360 - 180,lat(y+1)]);
        requests.push([zoom,x,y,l,t,r-l+.6,b-t+.6]);
      }
    }
    const collection = requests.map(([z,x,y,...rect]) => [this.tile("imagery",z,x,y),rect,z,x,y]);
    if (!collection.length || !collection.every(([image]) => image.complete && image.naturalWidth)) {
      if (this.rasterPainted) {
        this.rasterPainted = false;
        this.onBase(this.layer,false);
      }
      return false;
    }
    if (!this.rasterPainted) {
      this.rasterPainted = true;
      this.onBase(this.layer,true);
    }
    ctx.save();
    if (this.layer === "hybrid") {
      ctx.globalAlpha = .88;
      ctx.filter = "saturate(.72) brightness(1.12)";
    }
    for (const [image,rect] of collection) ctx.drawImage(image,...rect);
    ctx.restore();
    if (this.layer === "hybrid") {
      for (const [,rect,z,x,y] of collection) {
        const labels = this.tile("labels",z,x,y);
        if (labels.complete && labels.naturalWidth) ctx.drawImage(labels,...rect);
      }
    }
    return true;
  }

  tile(type,z,x,y) {
    const key = [type,z,x,y].join("/");
    if (this.tiles.has(key)) return this.tiles.get(key);
    const image = new Image();
    image.onload = () => this.invalidate();
    image.src = "https://server.arcgisonline.com/ArcGIS/rest/services/" +
      (type === "imagery" ? "World_Imagery" : "Reference/World_Transportation") + "/MapServer/tile/" + [z,y,x].join("/");
    if (this.tiles.size > 180) this.tiles.delete(this.tiles.keys().next().value);
    this.tiles.set(key,image);
    return image;
  }

  async setBase(key) {
    this.layer = key;
    this.raster = false;
    this.rasterPainted = false;
    const version = this.baseVersion = (this.baseVersion || 0) + 1;
    if (this.live) {
      const center = this.map.getCenter();
      this.center = center.toArray();
      const p = this.map.project(center);
      p.x += 40;
      const next = this.map.unproject(p);
      this.scale = bound(40 / approx(this.center, next.toArray()), .00023, 3.8);
    }
    this.map?.remove();
    this.map = null;
    liveTarget.hidden = true;
    this.invalidate();
    this.onBase(key, false);
    if (key === "offline" || !navigator.onLine) return;
    this.raster = key !== "street";
    this.invalidate();
    try {
      await maplibre();
      if (version !== this.baseVersion) return;
      liveTarget.hidden = false;
      liveTarget.style.visibility = "hidden";
      const coord = this.center;
      const zoom = bound(Math.log2(this.scale * 78000), 4.5, 18.5);
      const map = this.map = new window.maplibregl.Map({ container: liveTarget, style: basemap(key),
        center: coord, zoom, attributionControl: false, renderWorldCopies: false,
        maxPitch: 0, dragRotate: false, touchPitch: false, scrollZoom: {around: "center"} });
      map.scrollZoom.disable();
      clearTimeout(this.baseTimeout);
      this.baseTimeout = setTimeout(() => {
        if (version !== this.baseVersion || this.live) return;
        map.remove();
        this.map = null;
        liveTarget.hidden = true;
        this.invalidate();
      }, 12000);
      map.on("load", () => {
        if (version !== this.baseVersion) return;
        this.raster = false;
        liveTarget.style.visibility = "";
        liveTarget.hidden = false;
        map.resize();
        this.liveOverlay();
        if (this.fitted) this.fit(this.fitted, false);
        this.onBase(key, true);
      });
      map.on("moveend", () => this.updateCoordinates());
      map.on("dragstart", () => { this.fitted = null; });
      map.on("click", event => this.clicked(event.lngLat.toArray(), event.point.toArray()));
      map.on("mousemove", event => {
        if (!map.getLayer("walk-places")) return;
        const hit = map.queryRenderedFeatures(event.point, { layers: ["walk-places"] }).length;
        map.getCanvas().style.cursor = stage.classList.contains("picking") ? "crosshair" : hit ? "pointer" : "";
      });
    } catch {
      if (version === this.baseVersion) {
        liveTarget.hidden = true;
        this.onBase(key, false);
      }
    }
  }

  liveOverlay() {
    if (!this.live || (!this.map.getSource("safelink") && !this.map.isStyleLoaded())) return;
    const map = this.map;
    const items = [];
    const path = (line, kind) => {
      if (line.length < 2) return;
      items.push({type:"Feature",properties:{kind},geometry:{type:"LineString",coordinates:line}});
    };
    const point = (p, kind, name = "") => {
      if (p) items.push({type:"Feature",properties:{kind,name},geometry:{type:"Point",coordinates:p}});
    };
    for (const route of this.routes) if (route !== this.active) path(route.line, "alternate");
    if (this.active) {
      path(this.active.line, "route");
      for (const spot of this.active.context?.spots || []) path(spot.line,spot.concern?"concern":"positive");
    }
    path(this.gps, "trail");
    point(this.gps.at(-1), "gps");
    for (const place of [...(this.atlasPlaces || []), ...this.features]) point(place.point, "place", place.name);
    this.points.forEach((p, i) => point(p, i ? "destination" : "start", i ? "Destination" : "Start"));
    const data = {type:"FeatureCollection",features:items};
    if (map.getSource("safelink")) {
      map.getSource("safelink").setData(data);
      return;
    }
    const kind = ["get","kind"];
    const eq = (...kinds) => ["in",kind,["literal",kinds]];
    const custom = this.layer !== "street";
    const source = "safelink";
    map.addSource(source, { type:"geojson", data });
    map.addLayer({id:"walk-glow",type:"line",source,filter:eq("route"),layout:{"line-cap":"round","line-join":"round"},paint:{"line-width":10,"line-color":"#fff"}});
    map.addLayer({id:"walk-alternates",type:"line",source,filter:eq("alternate"),layout:{"line-cap":"round","line-join":"round"},paint:{"line-width":3.5,"line-color":"#c693e0","line-dasharray":[1.4,1.1]}});
    map.addLayer({id:"walk-lines",type:"line",source,filter:eq("route","concern","positive","trail"),layout:{"line-cap":"round","line-join":"round"},
      paint:{"line-width":5.5,"line-color":["match",kind,"concern",colors.red,"positive",colors.green,"trail",colors.gps,colors.selected]}});
    map.addLayer({id:"walk-places",type:"circle",source,filter:eq("place","start","destination","gps"),
      paint:{"circle-radius":["match",kind,"place",4.3,"gps",6,8],
        "circle-color":["match",kind,"start","#573277","destination","#a34e86","gps",colors.gps,"#a476b3"],
        "circle-stroke-color":"#fff","circle-stroke-width":["match",kind,"place",1.6,2.2]}});
    if (map.getStyle().glyphs) {
      map.addLayer({id:"walk-labels",type:"symbol",source,filter:custom ? eq("start","destination") : eq("start","destination","place"),
        layout:{"text-field":["get","name"],"text-font":["Noto Sans Regular"],"text-size":11,"text-offset":[0,-1.45]},
        paint:{"text-color":custom?"#fff":"#422650","text-halo-color":custom?"#39214a":"#fffcff","text-halo-width":1.5}});
    }
  }

  updateCoordinates() {
    const [x,y] = this.getCenter();
    $("map-city").textContent = y.toFixed(2) + "° N  " + x.toFixed(2) + "° E";
  }
}

function extent(line) {
  let [l,b,r,t] = [line[0],line[1],line[0],line[1]];
  for (let i=2;i<line.length;i+=2) {
    l = Math.min(l,line[i]); b = Math.min(b,line[i+1]);
    r = Math.max(r,line[i]); t = Math.max(t,line[i+1]);
  }
  return [l,b,r,t];
}

let library;
function maplibre() {
  if (window.maplibregl) return Promise.resolve();
  if (!library) {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = "assets/maplibre.css";
    document.head.append(link);
    library = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "assets/maplibre.js";
      script.onload = resolve;
      script.onerror = () => {
        library = null;
        reject(Error("MapLibre is unavailable"));
      };
      document.head.append(script);
    });
  }
  return library;
}

function basemap(key) {
  if (key === "street") return "https://tiles.openfreemap.org/styles/liberty";
  const base = "https://server.arcgisonline.com/ArcGIS/rest/services/";
  const style = {
    version: 8, glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
    sources: { imagery: { type:"raster", tiles:[base+"World_Imagery/MapServer/tile/{z}/{y}/{x}"], tileSize:256, maxzoom:19 } },
    layers: [
      {id:"paper",type:"background",paint:{"background-color":"#eae3eb"}},
      {id:"imagery",type:"raster",source:"imagery",paint:key === "hybrid" ?
        {"raster-saturation":-.3,"raster-brightness-min":.08,"raster-opacity":.86} : {}}
    ]
  };
  if (key === "hybrid") {
    style.sources.labels = {type:"raster",tiles:[base+"Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}"],tileSize:256,maxzoom:19};
    style.layers.push({id:"imagery-labels",type:"raster",source:"labels"});
  }
  return style;
}
