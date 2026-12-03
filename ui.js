export const $ = id => document.getElementById(id);
export const make = (tag, label, attrs = {}) => {
  const element = document.createElement(tag);
  if (label != null) element.textContent = label;
  for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value);
  return element;
};
const shapes = {
  sparkles: '<path d="M12 2c.8 5 2.5 6.7 7.5 7.5-5 .8-6.7 2.5-7.5 7.5-.8-5-2.5-6.7-7.5-7.5C9.5 8.7 11.2 7 12 2Z"/><path d="M5 15v6m-3-3h6m12-3v5m-2.5-2.5h5"/>',
  bookmark:'<path d="M6 4h12v17l-6-4-6 4z"/>',
  users:'<circle cx="9" cy="8" r="3"/><path d="M3 20v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2m2-15a3 3 0 0 1 0 6m4 9v-2a4 4 0 0 0-3-3.9"/>',
  volume:'<path d="m11 5-5 4H3v6h3l5 4zM15 9a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12"/>',
  mute:'<path d="m11 5-5 4H3v6h3l5 4zm5 5 5 5m0-5-5 5"/>',
  shield:'<path d="M12 3 4 6v5c0 5 3.5 8 8 10 4.5-2 8-5 8-10V6l-8-3Z"/><path d="M12 8v4m0 4h.01"/>',
  signpost:'<path d="M12 3v18M4 5h14l3 3-3 3H4zm16 9H6l-3 3 3 3h14z"/>',
  layers:'<path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5m-18 4 9 5 9-5"/>',
  map:'<path d="m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3zm6-3v15m6-12v15"/>',
  pin:'<path d="M20 10c0 5.2-8 11-8 11S4 15.2 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
  locate:'<circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3"/>',
  swap:'<path d="M8 4v15m-3-3 3 3 3-3m5 4V5m-3 3 3-3 3 3"/>',
  route:'<circle cx="6" cy="6" r="2"/><circle cx="18" cy="18" r="2"/><path d="M8 6h8a3 3 0 1 1 0 6H8a3 3 0 1 0 0 6h8"/>',
  "chevron-down":'<path d="m6 9 6 6 6-6"/>',
  "chevron-right":'<path d="m9 6 6 6-6 6"/>',
  plus:'<path d="M12 5v14M5 12h14"/>',
  minus:'<path d="M5 12h14"/>',
  x:'<path d="m6 6 12 12M6 18 18 6"/>',
  info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/>',
  activity:'<path d="M3 12h4l2-5 4 10 3-5h5"/>',
  flag:'<path d="M5 21V4m0 1c5-4 9 4 15 0v10c-6 4-10-4-15 0"/>',
  cross:'<path d="M9 4h6v5h5v6h-5v5H9v-5H4V9h5z"/>',
  car:'<path d="M5 16H3v-5l3-2 2-4h8l2 4 3 2v5h-2M7 16h10M6 11h12"/><circle cx="6" cy="16" r="2"/><circle cx="18" cy="16" r="2"/>',
  phone:'<path d="M7 3h3l1 5-2 2a14 14 0 0 0 5 5l2-2 5 1v3a3 3 0 0 1-3 3C10 20 4 14 4 6a3 3 0 0 1 3-3Z"/>',
  clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  download:'<path d="M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4"/>'
};
export function icon(element, name) {
  element.querySelector(":scope > svg.icon")?.remove();
  if (!shapes[name]) return;
  element.insertAdjacentHTML("afterbegin", '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">'+shapes[name]+'</svg>');
}
export function icons(root = document) {
  root.querySelectorAll("[data-icon]").forEach(element => icon(element, element.dataset.icon));
}
export const metres = n => n < 1000 ? Math.round(n) + " m" : (n / 1000).toFixed(2).replace(/0$/, "") + " km";
export const mins = seconds => Math.max(1, Math.ceil(seconds / 60));
export const minutesText = seconds => {
  const n = mins(seconds);
  return n < 60 ? n + " min" : Math.floor(n / 60) + " h " + n % 60 + " min";
};
export const newId = () => globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);

let database;
function db() {
  if (!database) database = new Promise((resolve, reject) => {
    const request = indexedDB.open("safelink-night-city",1);
    request.onupgradeneeded = () => {
      for (const store of ["walks","reports","contacts"]) request.result.createObjectStore(store,{keyPath:"id"});
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => { database = null; reject(request.error); };
  });
  return database;
}
async function transaction(store, mode, action) {
  const connection = await db();
  const t = connection.transaction(store,mode);
  const result = action(t.objectStore(store));
  return new Promise((resolve, reject) => {
    t.oncomplete = () => resolve(result.result);
    t.onabort = () => reject(t.error || Error("Browser storage failed"));
    t.onerror = () => reject(t.error || Error("Browser storage failed"));
  });
}
export const all = store => transaction(store,"readonly",s => s.getAll());
export const put = (store,value) => transaction(store,"readwrite",s => s.put(value));
export const remove = (store,id) => transaction(store,"readwrite",s => s.delete(id));
export const putBatch = (store,values) => transaction(store,"readwrite",s => {
  for (const value of values) s.put(value);
  return s.count();
});
export function setting(key, fallback) {
  try { return JSON.parse(localStorage.getItem("safelink-night-city:"+key)) ?? fallback; }
  catch { return fallback; }
}
export function remember(key, value) {
  try { localStorage.setItem("safelink-night-city:"+key,JSON.stringify(value)); }
  catch { /* Preferences remain available in this session. */ }
}
