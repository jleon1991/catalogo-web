// Estado compartido del catálogo (una sola carga para toda la app) con frescura controlada.
//
// - El catálogo se pide a /api/catalog (caché del CDN: 60 s + hasta 60 s renovándose).
// - Mientras la página está visible se renueva cada 60 s; al volver a la pestaña, si pasó ese tiempo.
// - Si una renovación falla se conservan los datos anteriores con aviso, hasta MAX_STALE_MS.
//   Pasado ese límite no se muestran productos como disponibles (estado "expired").
import { useSyncExternalStore } from "react";
import { buildIndex } from "./search.js";

export const REFRESH_MS = 60_000;
export const MAX_STALE_MS = 10 * 60_000;
const TIMEOUT_MS = 15_000;

const listeners = new Set();
let state = { status: "idle", data: null, index: null, categoriesById: new Map(), loadedAt: 0, error: null, refreshing: false };
let timer = null;
let inflight = null;

function set(patch) {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}

function prepare(data) {
  const categoriesById = new Map(data.categories.map((c) => [c.id, c]));
  const byId = new Map(data.items.map((p) => [p.id, p]));
  return { data, categoriesById, byId, index: buildIndex(data.items, categoriesById) };
}

export function validateCatalog(d) {
  return d && d.v === 2 && Array.isArray(d.items) && Array.isArray(d.categories) && typeof d.img === "string";
}

export async function loadCatalog({ fetchImpl = globalThis.fetch } = {}) {
  if (inflight) return inflight;
  const first = !state.data;
  set(first ? { status: "loading", error: null } : { refreshing: true });
  inflight = (async () => {
    try {
      const r = await fetchImpl("/api/catalog", { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const data = await r.json();
      if (!validateCatalog(data)) throw new Error("Respuesta inválida");
      set({ ...prepare(data), status: "ready", loadedAt: Date.now(), error: null, refreshing: false });
    } catch (e) {
      const age = Date.now() - state.loadedAt;
      if (state.data && age < MAX_STALE_MS) set({ status: "stale", error: String(e.message || e), refreshing: false });
      else set({ status: state.data ? "expired" : "error", error: String(e.message || e), refreshing: false });
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

function tick() {
  if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
  if (Date.now() - state.loadedAt >= REFRESH_MS) loadCatalog();
}

export function startCatalogSync() {
  if (timer || typeof window === "undefined") return;
  loadCatalog();
  timer = setInterval(tick, 15_000);
  document.addEventListener("visibilitychange", tick);
  window.addEventListener("online", tick);
}

export function retryCatalog() { return loadCatalog(); }

function subscribe(l) { listeners.add(l); return () => listeners.delete(l); }
const snapshot = () => state;

export function useCatalog() {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/* ---------- URLs de imagen de Odoo (versionadas → caché de 1 año) ---------- */

export function productImage(data, p, size = 512) {
  return `${data.img}/product.template/${p.id}/image_${size}?unique=${p.v}`;
}
export function galleryImage(data, imageId, version, size = 1024) {
  return `${data.img}/product.image/${imageId}/image_${size}?unique=${version}`;
}

/** Solo para pruebas. */
export function _setStateForTests(patch) { set(patch); }
export function _prepareForTests(data) { return prepare(data); }
