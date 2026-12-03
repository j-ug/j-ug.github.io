import { mountCity } from "./city.js";
import { WalkMap } from "./map.js";
import { Tools } from "./tools.js";
import { $, make, icon, icons, all, setting, remember, metres, minutesText } from "./ui.js";
import { areas, loadData, loadEngine, localPlaces, validPoint, coordText, parsePoint, contains,
  offlineRoutes, statewideRoutes, isDistinctRoute, reportMatchesWindow, reportContext, approx, json } from "./routing.js";

icons();
let mode = "local";
let area = "central";
let district = "";
let mapData, stateData;
let endpoints = {start:null,end:null};
let local = [];
let interstate = [];
let routes = [];
let active;
let reports = [];
let gps = [];
let features = [];
let picking = "";
let sound = setting("sound", true);
let layer = setting("layer", "hybrid");
if (!["hybrid","satellite","street","offline"].includes(layer)) layer = "hybrid";
let lens = setting("lens", {mode:"all",begin:"06:00",end:"18:00"});
let version = 0;
let viewVersion = 0;
let request;
let toastTimer;
let offlineReady = false;
let offlineError = "";
let soundContext;
let extras = [];
const shortLabel = {
  "Trichy Central Bus Stand":"Central Bus Stand",
  "Tiruchchirappalli Junction":"Trichy Junction",
  "Government Medical College Hospital":"Medical College Hospital",
  "Sri Ranganathaswamy Temple":"Ranganathaswamy Temple",
  "Vekkali Amman Temple":"Vekkali Temple",
  "Manapparai Railway Station":"Railway Station",
  "Thillai Nagar Post Office":"Thillai Nagar PO"
};
const layerName = {hybrid:"Hybrid",satellite:"Satellite",street:"Street",offline:"Offline"};
const viewport = new WalkMap(receivePin, (place) => tools.open("landmark",place), updateBase);
const tools = new Tools({
  state: () => ({ mode, area, mapData, endpoints, route:active, reports, lens, offlineReady, offlineError, gps }),
  selectPlace, getLandmarks: () => getAllPlaces(), receiveSaved,
  refreshReports, reportPin: () => beginPin("report"),
  setGps: trail => { gps = trail; draw(); },
  setLens: value => { lens = value; remember("lens",lens); recalculateContext(); },
  getCenter: () => viewport.getCenter(), loadNearby, clearNearby: () => { features = []; draw(); },
  currentLocation, show: toast, sound: play, fit: () => fit(), offlineSetup
});
mountCity(setCityDestination);

$("tab-local").addEventListener("click", () => switchMode("local"));
$("tab-state").addEventListener("click", () => switchMode("state"));
$("area").addEventListener("change", () => mode === "local" ? selectArea($("area").value) : selectDistrict($("area").value));
$("plan").addEventListener("click", () => plan(true));
$("save-route").addEventListener("click", () => tools.open("save"));
$("trip-route").addEventListener("click", () => tools.open("trip"));
$("zoom-in").addEventListener("click", () => viewport.zoom(1.35));
$("zoom-out").addEventListener("click", () => viewport.zoom(.74));
$("fit-map").addEventListener("click", () => fit());
$("pin-center").addEventListener("click", () => receivePin(viewport.getCenter()));
$("pin-gps").addEventListener("click", () => {
  if (picking !== "start") return;
  $("pin-gps").disabled = true;
  currentLocation(({coords}) => {
    $("pin-gps").disabled = false;
    if (picking === "start") receivePin([coords.longitude, coords.latitude]);
  }, message => { $("pin-gps").disabled = false; toast(message); });
});
$("cancel-pick").addEventListener("click", () => beginPin(""));
$("swap").addEventListener("click", () => {
  const value = $("start").value;
  $("start").value = $("end").value;
  $("end").value = value;
  [endpoints.start,endpoints.end] = [endpoints.end,endpoints.start];
  clearRoutes();
  draw();
  play("tap");
});
$("base-cycle").addEventListener("click", () => menu($("base-menu").hidden));
document.addEventListener("click", event => {
  const origin = event.target.closest("button");
  if (origin?.dataset.open) tools.open(origin.dataset.open);
  if (origin?.dataset.pick) beginPin(picking === origin.dataset.pick ? "" : origin.dataset.pick);
  if (origin?.dataset.base) chooseLayer(origin.dataset.base);
  if (!event.target.closest("#base-cycle,#base-menu")) menu(false);
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape") {
    if (!$("base-menu").hidden) { menu(false); $("base-cycle").focus(); }
    else if (picking) beginPin("");
  }
});
$("sound").addEventListener("click", () => {
  sound = !sound;
  remember("sound",sound);
  updateSound();
  if (sound) play("tap");
});
updateSound();
for (const field of ["start","end"]) {
  $(field).addEventListener("input", () => {
    endpoints[field] = resolveInput(field);
    clearRoutes();
    draw();
  });
  $(field).addEventListener("keydown", event => {
    if (event.key === "Enter") {
      event.preventDefault();
      plan(true);
    }
  });
}
window.addEventListener("pagehide", () => tools.stopGps(true));

async function init() {
  const inputs = await Promise.allSettled([
    selectArea("central",false),
    loadEngine(),
    loadData("landmarks").then(items => {extras = items; refreshPlaces(); addMapLandmarks();}),
    refreshReports()
  ]);
  if (inputs[0].status === "fulfilled" && mapData && mode === "local") await plan(false);
  chooseLayer(layer);
  offlineSetup(false);
}

function toast(message) {
  clearTimeout(toastTimer);
  $("toast").textContent = message;
  $("toast").hidden = false;
  toastTimer = setTimeout(() => { $("toast").hidden = true; }, 3500);
}
function updateSound() {
  const control = $("sound");
  control.setAttribute("aria-pressed",String(sound));
  control.setAttribute("aria-label",sound ? "Sound on" : "Sound off");
  control.querySelector("span").textContent = sound ? "Sound on" : "Sound off";
  icon(control,sound?"volume":"mute");
}
function play(type = "done") {
  if (!sound) return;
  const Context = window.AudioContext || window.webkitAudioContext;
  if (!Context) return;
  try {
    soundContext ||= new Context();
    const ctx = soundContext;
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
    const notes = {
      tap:[466], done:[523,659], alert:[440,330,440], call:[440,554,440,554]
    }[type];
    notes.forEach((hz,i) => {
      const time = ctx.currentTime + i * (type === "call" ? .2 : .09);
      const tone = ctx.createOscillator();
      const gain = ctx.createGain();
      tone.type = "sine";
      tone.frequency.value = hz;
      gain.gain.setValueAtTime(.0001,time);
      gain.gain.exponentialRampToValueAtTime(.07,time+.022);
      gain.gain.exponentialRampToValueAtTime(.0001,time+.14);
      tone.connect(gain).connect(ctx.destination);
      tone.start(time); tone.stop(time+.15);
    });
  } catch { /* The visual controls remain available when sound is blocked. */ }
}

async function offlineSetup(manual) {
  if (!("serviceWorker" in navigator)) {
    offlineError = "Offline caching requires service-worker support in this browser.";
    return false;
  }
  try {
    await navigator.serviceWorker.register("sw.js");
    const registration = await Promise.race([navigator.serviceWorker.ready,
      new Promise((_, reject) => setTimeout(() => reject(Error("Offline setup is still pending.")), 18000))]);
    offlineReady = Boolean(registration.active);
    if (offlineReady) offlineError = "";
    if (manual && offlineReady) toast("Trichy offline maps are ready on this device.");
    return offlineReady;
  } catch {
    offlineError = "Offline setup could not finish. Open SafeLink online again and retry.";
    if (manual) toast(offlineError);
    return false;
  }
}

function menu(open) {
  $("base-menu").hidden = !open;
  $("base-cycle").setAttribute("aria-expanded",String(open));
}

function chooseLayer(key) {
  layer = key;
  remember("layer",layer);
  menu(false);
  $("base-label").textContent = layerName[layer];
  for (const option of document.querySelectorAll("[data-base]")) option.setAttribute("aria-pressed",String(option.dataset.base === layer));
  viewport.setBase(key);
}
function updateBase(key, live) {
  const label = $("map-data");
  label.textContent = live ? (key === "street" ? "© OpenStreetMap · OpenFreeMap" : "Imagery © Esri and contributors") :
    (mode === "local" ? "Offline street map · © OpenStreetMap" : "Offline boundaries · geoBoundaries");
  $("base-cycle").title = live || key === "offline" ? "Change map layer" : layerName[key] + " selected · showing bundled map while imagery loads or is offline";
}
function makeOption(value,label) {return make("option",label,{value});}

function refreshArea() {
  $("tab-local").setAttribute("aria-pressed",String(mode === "local"));
  $("tab-state").setAttribute("aria-pressed",String(mode === "state"));
  $("area-label").textContent = mode === "local" ? "Offline area" : "Tamil Nadu district";
  const labels = mode === "local" ? Object.entries(areas) :
    [["","All Tamil Nadu"],...stateData.districts.map(([name],i) => [String(i),name])];
  $("area").replaceChildren(...labels.map(([key,name]) => makeOption(key,name)));
  $("area").value = mode === "local" ? area : district;
  const location = mode === "local" ? (area === "central" ? "Tiruchirappalli" : areas[area]) :
    (district === "" ? "Tamil Nadu" : stateData.districts[Number(district)]?.[0] || "Tamil Nadu");
  $("map-place").textContent = location;
  updateBase(layer, Boolean(viewport.live));
}

async function selectArea(key, showRoutes = true) {
  clearRoutes();
  const token = ++viewVersion;
  beginPin("");
  $("plan-status").textContent = "Loading offline streets…";
  try {
    const data = await loadData(key);
    if (token !== viewVersion) return;
    mode = "local";
    area = key;
    mapData = data;
    features = [];
    local = localPlaces(mapData);
    viewport.area(mapData,false);
    addMapLandmarks();
    refreshArea();
    refreshPlaces();
    setEndpoints(local[0],local[1]);
    $("plan-status").textContent = "";
    viewport.fit(viewport.areaBounds(), false);
    if (showRoutes) await plan(false);
  } catch {
    if (token === viewVersion) {
      refreshArea();
      $("plan-status").textContent = "The offline streets could not load. Try again after an online visit.";
    }
  }
}

async function switchMode(target, keep = false) {
  if (target === mode) return true;
  if (target === "local") {
    await selectArea(area);
    return true;
  }
  clearRoutes();
  const token = ++viewVersion;
  beginPin("");
  $("plan-status").textContent = "Loading Tamil Nadu…";
  try {
    stateData ||= await loadData("tamil-nadu");
    if (token !== viewVersion) return false;
    mode = "state";
    features = [];
    interstate = stateData.cities.map(([name,x,y]) => ({name,point:[x,y],kind:"City"}));
    refreshArea();
    refreshPlaces();
    selectDistrict(district,false);
    if (!keep) {
      const origin = local.find(item => item.name === "Trichy Central Bus Stand") || local[0];
      setEndpoints(origin,null);
    }
    $("plan-status").textContent = "";
    return true;
  } catch {
    if (token === viewVersion) $("plan-status").textContent = "Tamil Nadu boundaries could not load. Try again.";
    return false;
  }
}

function selectDistrict(value, clear = true) {
  district = value;
  if (clear) {
    clearRoutes();
    setEndpoints(null,null);
    refreshPlaces();
  }
  features = [];
  viewport.area(stateData,true,district === "" ? null : stateData.districts[Number(district)]);
  addMapLandmarks();
  refreshArea();
  viewport.fit(viewport.areaBounds());
  draw();
}

function addMapLandmarks() {
  if (mode !== "state" || !viewport.atlasPlaces) return;
  const items = viewport.atlasPlaces.filter(place => !place.network);
  viewport.atlasPlaces = [...items,...extras.map(place => ({...place,network:"state"}))];
  draw();
}
function getAllPlaces() {
  const list = [...local,...extras,...interstate];
  const seen = new Set();
  return list.filter(place => {
    const key = place.name.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function refreshPlaces() {
  const places = getAllPlaces();
  $("places").replaceChildren(...places.map(place => makeOption(place.name,place.name)));
  const priority = mode === "local" ? (area === "central" ? [...local.slice(0,2),...extras.slice(0,1)] : local.slice(0,3)) :
    (district === "" ? [...extras.slice(0,2),...interstate.filter(place => place.name === "Tiruchirappalli")] :
      [{name:stateData.districts[Number(district)][0],kind:"District centre",point:stateData.districts[Number(district)].slice(1,3)}]);
  $("quick").replaceChildren(...priority.map(place => {
    const button = make("button",shortLabel[place.name] || place.name,{class:"chip",type:"button"});
    icon(button,"pin");
    button.addEventListener("click", () => selectPlace(place,"end"));
    return button;
  }));
}

function resolveInput(type) {
  const value = $(type).value.trim();
  if (!value) return null;
  const p = endpoints[type];
  if (p?.name.toLowerCase() === value.toLowerCase()) return p;
  const place = getAllPlaces().find(place => place.name.toLowerCase() === value.toLowerCase());
  if (place) return place;
  const point = parsePoint(value);
  return point ? {name:coordText(point),point} : null;
}

function setEndpoints(start,end) {
  endpoints = {start,end};
  $("start").value = start?.name || "";
  $("end").value = end?.name || "";
  draw();
}

async function selectPlace(place, target) {
  if (mode === "local" && place.area && place.area !== area) {
    const previous = endpoints[target === "start" ? "end" : "start"];
    await selectArea(place.area,false);
    if (previous?.area === area) endpoints[target === "start" ? "end" : "start"] = previous;
  }
  if (mode === "local" && place.network === "state") {
    const was = endpoints;
    if (!(await switchMode("state",true))) return;
    endpoints = was;
  }
  endpoints[target] = place;
  clearRoutes();
  setEndpoints(endpoints.start,endpoints.end);
  if (mode === "state") {
    const close = [endpoints.start?.point,endpoints.end?.point].filter(Boolean);
    viewport.fit(close.length === 2 && approx(...close) < 18000 ? close : [place.point]);
  }
  $("plan-status").textContent = "";
  play("tap");
}

async function setCityDestination(key) {
  if (key === "rockfort") {
    const cityLandmarks = await loadData("landmarks").catch(() => []);
    const place = cityLandmarks.find(item => item.name === "Rockfort");
    if (!place) { toast("Rockfort could not load. Try again when connected."); return; }
    await selectPlace(place,"end");
    if (endpoints.end?.name !== place.name) return;
  } else {
    const targetArea = key === "srirangam" ? "srirangam" : "central";
    if (mode !== "local" || area !== targetArea) await selectArea(targetArea,false);
    if (mode !== "local" || area !== targetArea || local.length < 2) return;
    const [place,other] = key === "srirangam" ? [local[0],local[1]] : [local[1],local[0]];
    if (!endpoints.start || approx(endpoints.start.point,place.point) < 22) {
      setEndpoints(other,endpoints.end);
    }
    await selectPlace(place,"end");
  }
  $("planner").scrollIntoView({block:"start"});
  $("plan").focus({preventScroll:true});
  toast(endpoints.end.name + " set as destination.");
}

function beginPin(type) {
  picking = type;
  const enabled = Boolean(type);
  $("map-stage").classList.toggle("picking",enabled);
  $("pick-actions").hidden = !enabled;
  $("crosshair").hidden = !enabled;
  $("pin-gps").hidden = type !== "start";
  $("pick-label").textContent = type === "report" ? "Pin an observation" : type === "start" ? "Pin your start" : "Pin your destination";
  for (const button of document.querySelectorAll("[data-pick]")) button.setAttribute("aria-pressed",String(button.dataset.pick === picking));
  if (enabled && matchMedia("(max-width: 700px)").matches) $("map-stage").scrollIntoView({block:"center"});
}
function receivePin(point) {
  if (!picking) return false;
  if (!validPoint(point) || (mode === "state" && !contains(stateData,point))) {
    toast("Choose a point within the Tamil Nadu map.");
    return true;
  }
  const target = picking;
  beginPin("");
  if (target === "report") {
    tools.open("reports",point);
  } else {
    selectPlace({name:coordText(point),point},target);
    toast(target === "start" ? "Starting point pinned." : "Destination pinned.");
  }
  return true;
}

function clearRoutes() {
  version++;
  request?.abort();
  request = null;
  routes = [];
  active = null;
  $("plan").disabled = false;
  buttonTitle("Find walking routes");
  $("plan-status").textContent = "";
  showRoutes();
}

function buttonTitle(label) {
  $("plan").textContent = label;
  icon($("plan"),"route");
}

function reviewReports() { return reports.filter(report => reportMatchesWindow(report,lens)); }

async function plan(byUser) {
  const a = resolveInput("start");
  const b = resolveInput("end");
  endpoints.start = a;
  endpoints.end = b;
  clearRoutes();
  if (!a || !b) {
    $("plan-status").textContent = "Choose two landmarks, pin the map or enter latitude, longitude.";
    draw();
    return;
  }
  if (approx(a.point,b.point) < 22) {
    $("plan-status").textContent = "Choose a destination at least 22 m from the start.";
    return;
  }
  if (mode === "local" && [a,b].some(place => place.network === "state" || (place.area && place.area !== area))) {
    if (!(await switchMode("state",true))) return;
  }
  if (mode === "local" && !mapData) return;
  if (mode === "state" && (!contains(stateData,a.point) || !contains(stateData,b.point))) {
    $("plan-status").textContent = "Both endpoints need to be within the Tamil Nadu boundary.";
    return;
  }
  const run = version;
  request = new AbortController();
  buttonTitle("Finding walks…");
  $("plan").disabled = true;
  try {
    if (mode === "local") {
      routes = offlineRoutes(mapData,a.point,b.point,reviewReports(),area);
    } else {
      if (!navigator.onLine) throw Error("Tamil Nadu routing needs an internet connection. Switch to a Trichy offline area to plan offline.");
      try {
        routes = await statewideRoutes(a.point,b.point,request.signal);
      } catch (error) {
        if (run !== version) return;
        throw Error(error.message.startsWith("No walking") ? error.message : "The statewide walking service could not respond. Retry, or switch to Trichy offline for local routing.");
      }
      if (run !== version) return;
      if (routes.length < 3 && mapData) {
        try {
          const localOptions = offlineRoutes(mapData,a.point,b.point,reviewReports(),area);
          for (const candidate of localOptions) {
            if (routes.length >= 5) break;
            if (candidate.metres < routes[0].metres * 1.85 && routes.every(route => isDistinctRoute(candidate,route,.075))) {
              routes = [...routes,candidate];
            }
          }
        } catch {
          // A statewide walk can fall outside every bundled offline area.
        }
      }
    }
    active = routes[0];
    recalculateContext();
    fit(false, !byUser);
    if (byUser) {
      play();
      if (matchMedia("(max-width: 700px)").matches) $("map-stage").scrollIntoView({block:"nearest"});
    }
  } catch (error) {
    if (run === version) $("plan-status").textContent = error.message;
  } finally {
    if (run === version) {
      request = null;
      $("plan").disabled = false;
      buttonTitle("Find walking routes");
    }
  }
}

async function refreshReports() {
  try { reports = await all("reports"); }
  catch { reports = []; }
  recalculateContext();
}
function recalculateContext() {
  const eligible = reviewReports();
  for (const route of routes) route.context = reportContext(route,eligible,mode === "local" ? area : "");
  showRoutes();
}
function showRoutes() {
  $("save-route").disabled = !active;
  $("trip-route").disabled = !active && !tools?.trip;
  const n = routes.length;
  $("results-meta").textContent = n ? (n === 1 ? "1 mapped walking route" : n + " mapped walking routes") +
    (active.engine === "saved" ? " · Saved on this device" : active.engine === "offline" ? " · Trichy offline" : " · Live foot routing") :
    "Compare mapped walking routes.";
  const shortest = n ? Math.min(...routes.map(route => route.metres)) : 0;
  const minConcerns = n ? Math.min(...routes.map(route => route.context?.concerns ?? 0)) : 0;
  $("route-list").replaceChildren(...routes.map((route,index) => {
    const context = route.context || {positive:0,concerns:0};
    const distinct = routes.some(other => (other.context?.concerns ?? 0) > minConcerns);
    const title = route.engine === "saved" ? "Saved walk" : route.metres === shortest ? "Shortest walk" :
      (distinct && context.concerns === minConcerns ? "Fewer concerns" : "Alternate " + String.fromCharCode(65 + index));
    const row = make("button",null,{class:"route-option",type:"button","aria-pressed":String(active === route)});
    row.append(make("span",String.fromCharCode(65+index),{class:"route-tag","aria-hidden":"true"}));
    const desc = make("span");
    desc.append(make("strong",title),make("small",metres(route.metres)+" · "+minutesText(route.seconds)));
    row.append(desc);
    if (context.positive || context.concerns) {
      const evidence = make("span",null,{class:"route-evidence"});
      if (context.positive) evidence.append(make("span",context.positive+" positive",{class:"report-positive"}));
      if (context.concerns) evidence.append(make("span",context.concerns+(context.concerns === 1 ? " concern" : " concerns"),{class:"report-concern"}));
      row.append(evidence);
    }
    row.addEventListener("click", () => {
      active = route;
      showRoutes();
      $("route-list").children[index]?.focus({preventScroll:true});
      fit();
      play("tap");
    });
    return row;
  }));
  draw();
}
function draw() {
  viewport.update({routes,active,points:[endpoints.start?.point,endpoints.end?.point],gps,features});
}
function fit(animate = true, wide = false) {
  if (active) {
    const points = wide ? [...active.line,...routes.flatMap(route => route.line)] : [...active.line];
    if (endpoints.start?.point) points.push(endpoints.start.point);
    if (endpoints.end?.point) points.push(endpoints.end.point);
    viewport.fit(points,animate);
  } else viewport.fit(viewport.areaBounds(),animate);
}
async function receiveSaved(walk) {
  if (walk.mode === "local" && (mode !== "local" || area !== walk.area)) await selectArea(walk.area,false);
  if (walk.mode === "state" && mode !== "state") await switchMode("state");
  clearRoutes();
  setEndpoints(walk.start,walk.end);
  active = {...walk.route, engine:"saved", key:"saved:"+walk.id};
  routes = [active];
  recalculateContext();
  fit();
  toast("Opened " + walk.name);
}

function currentLocation(then, fail) {
  if (!navigator.geolocation) {fail("This browser does not provide GPS.");return;}
  navigator.geolocation.getCurrentPosition(then,e => fail(e.code === 1 ? "Location permission was declined." : "No location fix yet. Try again outdoors."),
    {enableHighAccuracy:true,timeout:12000,maximumAge:5000});
}

let nearbyCache;
async function loadNearby(point) {
  if (!navigator.onLine) throw Error("Nearby services and weather require internet.");
  if (!validPoint(point) || (stateData && !contains(stateData,point))) throw Error("Centre the map on a location in Tamil Nadu.");
  if (nearbyCache && Date.now()-nearbyCache.time < 240000 && approx(point,nearbyCache.point) < 250) return nearbyCache.result;
  const [x,y] = point.map(n => n.toFixed(4));
  const near = "(around:3000,"+y+","+x+")";
  const q = '[out:json][timeout:10];(nwr["amenity"~"^(hospital|clinic|police|bus_station)$"]'+near+
    ';nwr["railway"="station"]'+near+';nwr["shop"~"^(supermarket|convenience)$"]'+near+
    ';node["highway"="street_lamp"]'+near+';);out center 150;';
  const [osm, weather] = await Promise.allSettled([
    json("https://overpass.private.coffee/api/interpreter?data="+encodeURIComponent(q),13000)
      .catch(() => json("https://overpass-api.de/api/interpreter?data="+encodeURIComponent(q),10000)),
    json("https://api.open-meteo.com/v1/forecast?latitude="+y+"&longitude="+x+"&current=temperature_2m,precipitation,wind_speed_10m&timezone=Asia%2FKolkata",10500)
  ]);
  const list = osm.status === "fulfilled" ? (osm.value.elements || []).flatMap(item => {
    const t = item.tags || {};
    const p = [item.lon ?? item.center?.lon,item.lat ?? item.center?.lat];
    if (!validPoint(p)) return [];
    const kind = t.amenity || t.railway || t.shop || "street lamp";
    return [{name:String(t["name:en"] || t.name || kind).slice(0,95),kind:kind.replaceAll("_"," "),point:p,external:true}];
  }) : [];
  list.sort((a,b) => approx(a.point,point)-approx(b.point,point));
  const result = {list, placesReady:osm.status === "fulfilled",weather:weather.status === "fulfilled" ? weather.value.current : null};
  if (result.placesReady || result.weather) nearbyCache = {time:Date.now(),point,result};
  features = list;
  draw();
  return result;
}

init();
