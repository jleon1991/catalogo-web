// Analítica comercial anónima (Storefront v2.3).
//
// - Sin cookies ni almacenamiento: la visita se identifica con un valor aleatorio que vive solo en
//   la memoria de esta pestaña (al recargar o volver otro día es otra visita).
// - Sin datos personales: solo tipos de evento y valores acotados (ids de producto, cantidades,
//   precios del catálogo). Las búsquedas se depuran también en el servidor.
// - Respeta «Global Privacy Control» y «Do Not Track»: con cualquiera de ellos no se envía nada.
// - Envío agrupado con sendBeacon (no bloquea la navegación): cada 10 s, a los 20 eventos y al
//   ocultar o cerrar la página. Si falla, los eventos se pierden: es una estimación.
// - Cada evento lleva un número de secuencia dentro de la visita (n) para descartar duplicados.
// - Los lotes de prueba se marcan (x = 1): navegador automatizado, fechas simuladas o un dominio que
//   no es el de la tienda (Preview, local). En producción el servidor no los guarda.

const FLUSH_MS = 10_000;
const FLUSH_AT = 20;
const MAX_QUEUE = 200;

let visit = null;
let seqN = 0;
let queue = [];
let timer = null;
let started = false;
let disabled = false;
// Contexto de navegación para atribuir el origen de vistas y carritos (lista desde la que se llegó).
let context = "directo";

function randomId() {
  const a = new Uint8Array(12);
  crypto.getRandomValues(a);
  return btoa(String.fromCharCode(...a)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const STORE_HOST = /(^|\.)tienditadecris\.pe$/;
export function isTestTraffic() {
  try {
    if (navigator.webdriver === true) return true;
    if (!STORE_HOST.test(location.hostname)) return true;
    if (/[?&]simular=/.test(location.search)) return true;
    return !!sessionStorage.getItem("ltc_simular");
  } catch { return true; }
}

export function analyticsEnabled() {
  if (typeof window === "undefined" || disabled) return false;
  if (navigator.globalPrivacyControl === true || navigator.doNotTrack === "1" || window.doNotTrack === "1") return false;
  if (new URLSearchParams(location.search).get("print") === "1") return false;
  return typeof navigator.sendBeacon === "function" || typeof fetch === "function";
}

export function flush() {
  if (!queue.length || !visit) return;
  const e = queue.splice(0, 40);
  const body = JSON.stringify({ v: 2, s: visit, e, ...(isTestTraffic() ? { x: 1 } : {}) });
  let ok = false;
  try { ok = navigator.sendBeacon?.("/api/track", new Blob([body], { type: "text/plain" })) ?? false; } catch { ok = false; }
  if (!ok) { try { fetch("/api/track", { method: "POST", body, keepalive: true, credentials: "same-origin", headers: { "content-type": "text/plain" } }).catch(() => {}); } catch { /* sin red */ } }
  if (queue.length) flush();
}

export function track(t, data = {}) {
  if (!started || disabled) return;
  queue.push({ t, ...data, n: seqN++ });
  if (queue.length > MAX_QUEUE) queue.splice(0, queue.length - MAX_QUEUE);
  if (queue.length >= FLUSH_AT) flush();
  else if (!timer) timer = setTimeout(() => { timer = null; flush(); }, FLUSH_MS);
}

export const setContext = (c) => { context = c; };
// Última lista en la que se pulsó una tarjeta (para atribuir vistas y agregados).
let lastPick = { list: null, at: 0 };
export const setLastPick = (list) => { lastPick = { list, at: Date.now() }; };
export const recentList = (ms = 2000) => (Date.now() - lastPick.at < ms ? lastPick.list : null);
export const getContext = () => context;
// ¿El producto tiene precio promocional vigente? Lo provee AnalyticsBridge con el catálogo y el reloj de
// promociones; el carrito solo lo sabe tras validar con /api/stock, demasiado tarde para el evento «agregar».
let promoLookup = () => 0;
export const setPromoLookup = (fn) => { promoLookup = typeof fn === "function" ? fn : () => 0; };
export const isPromo = (id) => { try { return promoLookup(id) ? 1 : 0; } catch { return 0; } };

function referrerKind() {
  const r = document.referrer;
  if (!r) return "directo";
  let h = "";
  try { h = new URL(r).hostname.toLowerCase(); } catch { return "otro"; }
  if (h === location.hostname) return "interno";
  if (/(^|\.)(google|bing|yahoo|duckduckgo|ecosia)\./.test(h)) return "buscador";
  if (/whatsapp|wa\.me/.test(h)) return "whatsapp";
  if (/facebook|fb\.|instagram|tiktok|twitter|x\.com|t\.co|youtube|pinterest|lnkd|linkedin/.test(h)) return "social";
  return "otro";
}

/** Inicia la analítica (una vez) y registra la visita. */
export function startAnalytics() {
  if (started || !analyticsEnabled()) { if (!started) disabled = true; return; }
  started = true;
  visit = randomId();
  const qs = new URLSearchParams(location.search);
  const land = qs.get("producto") ? "producto" : qs.get("seccion") ? "seccion" : (qs.get("q") || qs.get("categoria") || qs.get("vista")) ? "listado" : "inicio";
  const ref = qs.get("utm_source") && /whatsapp|wa/i.test(qs.get("utm_source")) ? "whatsapp" : referrerKind();
  track("visita", {
    land, ref,
    dev: matchMedia("(max-width: 767px)").matches ? "m" : "d",
    utm_c: qs.get("utm_campaign") || undefined, utm_s: qs.get("utm_source") || undefined, utm_m: qs.get("utm_medium") || undefined,
  });
  addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") { beforeLeave(); flush(); } });
  addEventListener("pagehide", () => { beforeLeave(); flush(); });
}

// Salida con carrito sin enviar (abandono estimado): el proveedor del carrito informa su estado.
let cartState = { units: 0, totalCents: 0, sentSinceChange: false };
let leaveReported = false;
export function updateCartState(s) { cartState = s; if (!s.sentSinceChange) leaveReported = false; }
/** El cliente pulsó «Enviar por WhatsApp»: salir de la página ya no cuenta como abandono. */
export function markCartSent() { cartState = { ...cartState, sentSinceChange: true }; }
function beforeLeave() {
  if (leaveReported || !cartState.units || cartState.sentSinceChange) return;
  leaveReported = true;
  track("salida_carrito", { un: cartState.units, m: cartState.totalCents });
}

/** Solo para pruebas. */
export function _debugState() { return { visit, queue: queue.slice(), started, disabled, context }; }
