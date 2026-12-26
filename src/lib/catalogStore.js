// Estado compartido del catálogo (una sola carga para toda la app) con frescura controlada.
//
// - El catálogo se pide a /api/catalog (caché del CDN: 60 s fresco + hasta 600 s sirviendo la
//   última copia válida mientras se renueva en segundo plano).
// - La antigüedad se mide desde la última sincronización correcta con Odoo (syncedAt), con la hora
//   del servidor (cabeceras Date/Age), no con el reloj del dispositivo ni con la hora de descarga.
// - Si llega una copia con más de 60 s, se vuelve a pedir a los pocos segundos para recoger la
//   versión renovada (el CDN la actualiza en segundo plano).
// - Mientras la página está visible se renueva cada 60 s; al volver a la pestaña, si pasó ese tiempo.
// - Si una renovación falla se conservan los datos anteriores con aviso mientras su antigüedad no
//   supere MAX_DATA_AGE_MS (11 min). Entre 11 min y REFERENCE_MAX_MS (6 h) el catálogo pasa a MODO
//   REFERENCIA (estado "reference"): se muestra con advertencia, sin afirmar disponibilidad y con
//   precios referenciales; se reintenta cada 30 s y vuelve solo al modo normal cuando llega una copia
//   vigente. Pasadas 6 h no se muestra el catálogo (estado "expired"). El pedido y la consulta
//   siempre se validan en vivo (/api/stock) y se bloquean si no se puede validar.
import { useSyncExternalStore } from "react";
import { buildIndex } from "./search.js";
import { setSimulationAllowed } from "./pricing.js";

export const REFRESH_MS = 60_000;
export const MAX_DATA_AGE_MS = 11 * 60_000;
export const MAX_STALE_MS = MAX_DATA_AGE_MS; // compatibilidad con pruebas anteriores
export const FRESH_MS = 60_000;
export const AGED_NOTICE_MS = 2 * 60_000;
export const REFERENCE_MAX_MS = 6 * 60 * 60_000;
const REFERENCE_RETRY_MS = 30_000;
/** Estado de presentación según la antigüedad: ready (≤ 11 min) · reference (≤ 6 h) · expired. */
export const modeForAge = (age) => (age < MAX_DATA_AGE_MS ? "ready" : age < REFERENCE_MAX_MS ? "reference" : "expired");
const FOLLOWUP_DELAYS_MS = [6_000, 15_000];
const TIMEOUT_MS = 15_000;
// Primera carga (sin catálogo en pantalla): más margen y un reintento automático. Si varios clientes
// llegan a la vez con la caché vacía, el primero la llena y el reintento la encuentra lista.
const FIRST_TIMEOUT_MS = 25_000;
const FIRST_RETRY_DELAY_MS = 1_500;
const perfNow = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

const listeners = new Set();
let state = { status: "idle", data: null, index: null, categoriesById: new Map(), loadedAt: 0, error: null, refreshing: false, syncedAt: 0, ageBase: 0, receivedPerf: 0, cache: null };
let timer = null;
let inflight = null;
let followup = null;
let followupStep = 0;
let lastAttempt = 0;

/**
 * Antigüedad del catálogo al recibirlo (ms), desde su sincronización con Odoo.
 * Usa la hora del servidor: Age (segundos en la caché del CDN) y Date (hora de la respuesta).
 * Se toma el mayor de ambos para no subestimar la antigüedad con ninguna de las dos semánticas
 * de Date en cachés. Sin esas cabeceras, se recurre al reloj del dispositivo.
 */
export function ageAtReceipt({ syncedAt, dateHeader, ageHeader, clientNow = Date.now() }) {
  const synced = Date.parse(syncedAt);
  if (!Number.isFinite(synced)) return null;
  const a = ageHeader == null || ageHeader === "" ? NaN : Number(ageHeader);
  const fromAge = Number.isFinite(a) && a >= 0 ? a * 1000 : null;
  const d = dateHeader ? Date.parse(dateHeader) : NaN;
  const fromDate = Number.isFinite(d) ? Math.max(0, d - synced) : null;
  // Sin Date (no ocurre en navegadores reales), se usa el reloj del dispositivo como estimación
  // adicional: Age solo mide el tiempo en la caché, no desde la sincronización.
  const fromClient = fromDate == null ? Math.max(0, clientNow - synced) : null;
  return Math.max(fromAge ?? 0, fromDate ?? 0, fromClient ?? 0);
}

/** Antigüedad actual del catálogo en memoria (ms); Infinity si no hay datos. */
export function catalogAge(s = state, now = perfNow()) {
  if (!s.data) return Infinity;
  return s.ageBase + Math.max(0, now - s.receivedPerf);
}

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
  // Un catálogo vacío solo es válido si el servidor lo declara confirmado por Odoo (empty: true).
  return !!d && d.v === 2 && Array.isArray(d.items) && (d.items.length > 0 || d.empty === true) && Array.isArray(d.categories) && typeof d.img === "string"
    && Number.isFinite(Date.parse(d.syncedAt || d.generatedAt));
}

async function fetchCatalogOnce(fetchImpl, timeoutMs) {
  const r = await fetchImpl("/api/catalog", { signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const data = await r.json();
  if (!validateCatalog(data)) throw new Error("Respuesta inválida");
  return { r, data };
}

export async function loadCatalog({ fetchImpl = globalThis.fetch, retryDelayMs = FIRST_RETRY_DELAY_MS } = {}) {
  if (inflight) return inflight;
  lastAttempt = Date.now();
  const first = !state.data;
  set(first ? { status: "loading", error: null } : { refreshing: true });
  inflight = (async () => {
    try {
      let res;
      try {
        res = await fetchCatalogOnce(fetchImpl, first ? FIRST_TIMEOUT_MS : TIMEOUT_MS);
      } catch (e) {
        if (!first) throw e;
        await new Promise((z) => setTimeout(z, retryDelayMs));
        res = await fetchCatalogOnce(fetchImpl, FIRST_TIMEOUT_MS);
      }
      const { r, data } = res;
      setSimulationAllowed(!!data.promo?.sim);
      const syncedAt = data.syncedAt || data.generatedAt;
      const h = (k) => (r.headers && typeof r.headers.get === "function" ? r.headers.get(k) : null);
      const ageBase = ageAtReceipt({ syncedAt, dateHeader: h("date"), ageHeader: h("age") });
      const cache = h("x-vercel-cache");
      const source = h("x-catalog-source");
      if (ageBase >= REFERENCE_MAX_MS) throw new Error("Catálogo vencido");
      // Nunca se reemplaza un catálogo por otro más antiguo (otra región o copia del CDN).
      if (state.data && Date.parse(syncedAt) < state.syncedAt) {
        set({ status: modeForAge(catalogAge()), loadedAt: Date.now(), error: null, refreshing: false });
      } else {
        set({ ...prepare(data), status: modeForAge(ageBase), loadedAt: Date.now(), error: null, refreshing: false, syncedAt: Date.parse(syncedAt), ageBase, receivedPerf: perfNow(), cache, source });
      }
      scheduleFollowup();
    } catch (e) {
      const age = catalogAge();
      const mode = state.data ? modeForAge(age) : "error";
      set({ status: mode === "ready" ? "stale" : mode, error: String(e.message || e), refreshing: false });
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

// Si la copia recibida no es fresca, se vuelve a pedir pronto para recoger la versión renovada.
function scheduleFollowup() {
  if (catalogAge() <= FRESH_MS) { followupStep = 0; return; }
  if (followup || followupStep >= FOLLOWUP_DELAYS_MS.length || typeof window === "undefined") return;
  followup = setTimeout(() => { followup = null; loadCatalog(); }, FOLLOWUP_DELAYS_MS[followupStep++]);
}

function tick() {
  if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
  // Cambio de modo por antigüedad (normal → referencia → vencido) sin esperar a la red.
  if (state.data && state.status !== "error") {
    const mode = modeForAge(catalogAge());
    if (mode !== "ready" && state.status !== mode) { set({ status: mode }); loadCatalog(); return; }
  }
  // Renovación periódica (cada 60 s; cada 30 s en modo referencia para recuperar el modo normal).
  const every = state.status === "reference" || state.status === "expired" ? REFERENCE_RETRY_MS : REFRESH_MS;
  if (Date.now() - Math.max(state.loadedAt, lastAttempt) >= every) { followupStep = 0; loadCatalog(); }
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
export const getCatalogState = () => state;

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
