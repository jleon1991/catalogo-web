// Analítica comercial: validación y depuración de eventos (lista cerrada).
//
// Principios:
// - Sin cookies, sin IP, sin agente de usuario, sin geolocalización, sin URL completas.
// - La visita se identifica con un valor aleatorio que el navegador crea en memoria al abrir la
//   página (no se guarda en ningún almacenamiento): no permite reconocer a nadie entre visitas.
// - Solo se aceptan tipos y campos conocidos, con valores acotados. Todo lo demás se descarta.
// - Búsquedas: NO se guarda texto libre. Solo se conserva un término normalizado si todas sus
//   palabras están en el vocabulario de la tienda (vocabulary.js); el resto se cuenta de forma
//   agregada como «fuera del vocabulario», sin ninguna palabra.
// - Cada evento lleva un número de secuencia dentro de su visita (n): permite descartar duplicados
//   al agregar (reintentos, entregas dobles) sin identificar a nadie.
// - El navegador marca los lotes de prueba (x = 1: navegador automatizado, fechas simuladas o
//   dominio que no es el de la tienda); en producción esos lotes no se guardan.

import { classifySearch } from "./vocabulary.js";

export const SCHEMA_VERSION = 2;
export const MAX_BODY_BYTES = 16_384;
export const MAX_EVENTS_PER_BATCH = 40;
export const MAX_CART_LINES = 60;
const LIMA_OFFSET_MS = -5 * 3600_000; // Lima: UTC−5 todo el año (sin horario de verano)

export const ORIGINS = ["inicio", "ofertas", "novedades", "destacados", "regalo", "hasta50", "busqueda", "categoria", "listado", "detalle", "directo", "otro"];
export const SECTIONS = ["ofertas", "novedades", "destacados", "regalo", "hasta50", "todo"];
export const REFERRERS = ["directo", "buscador", "social", "whatsapp", "interno", "otro"];
export const LANDINGS = ["inicio", "listado", "producto", "seccion"];
export const DEVICES = ["m", "d"];
export const EVENT_TYPES = ["visita", "vista", "busqueda", "categoria", "seccion", "agregar", "quitar", "abrir_carrito", "whatsapp", "salida_carrito", "oferta_vista", "clic"];

const int = (v, min, max) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
};
const pick = (v, list) => (list.includes(v) ? v : null);
const bit = (v) => (v === 1 || v === true ? 1 : 0);
const slug = (v) => {
  if (typeof v !== "string") return null;
  const s = v.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  return s && !/\d{6,}/.test(s.replace(/-/g, "")) ? s : null;
};

/** Fecha y hora de Lima de un instante (servidor). */
export function limaParts(ms) {
  const d = new Date(ms + LIMA_OFFSET_MS).toISOString();
  return { day: d.slice(0, 10), hour: Number(d.slice(11, 13)) };
}
export const limaDay = (ms) => limaParts(ms).day;

/**
 * (Solo se usa como primera barrera, antes del vocabulario.) Normaliza una búsqueda. Devuelve { q, omitted }:
 *  - q: texto normalizado (minúsculas, sin tildes, espacios simples, ≤ 40 caracteres), o null;
 *  - omitted: true si se descartó porque podría contener datos personales.
 */
export function sanitizeQuery(raw) {
  if (typeof raw !== "string") return { q: null, omitted: false };
  let s = raw.normalize("NFKC").trim();
  if (!s) return { q: null, omitted: false };
  // Posibles datos personales: correo, número largo (teléfono, DNI, RUC, tarjeta), URL.
  const digits = s.replace(/[\s().-]/g, "");
  if (/@/.test(s) || /\d{6,}/.test(digits) || /https?:|www\.|\.(com|pe|net|org)\b/i.test(s)) return { q: null, omitted: true };
  s = s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9ñ +%/-]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 40).trim();
  return s.length >= 2 ? { q: s, omitted: false } : { q: null, omitted: false };
}

function cartLines(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const l of raw.slice(0, MAX_CART_LINES)) {
    if (!Array.isArray(l)) continue;
    const p = int(l[0], 1, 2 ** 31 - 1), q = int(l[1], 1, 99), u = int(l[2], 0, 10_000_000);
    if (p && q && u != null) out.push([p, q, u, bit(l[3])]);
  }
  return out;
}

/** Valida un evento del navegador. Devuelve el registro depurado (sin visita ni hora) o null. */
export function sanitizeEvent(e, { vocab = null } = {}) {
  if (!e || typeof e !== "object" || Array.isArray(e)) return null;
  const t = pick(e.t, EVENT_TYPES);
  if (!t) return null;
  const n = int(e.n, 0, 1_000_000);
  if (n == null) return null; // sin número de secuencia no se puede deduplicar: se descarta
  const r = { t, n };
  switch (t) {
    case "visita": {
      r.land = pick(e.land, LANDINGS) || "inicio";
      r.ref = pick(e.ref, REFERRERS) || "otro";
      r.dev = pick(e.dev, DEVICES);
      const c = slug(e.utm_c), s = slug(e.utm_s), m = slug(e.utm_m);
      if (c) r.utm_c = c;
      if (s) r.utm_s = s;
      if (m) r.utm_m = m;
      return r;
    }
    case "vista":
    case "clic": {
      r.p = int(e.p, 1, 2 ** 31 - 1);
      if (!r.p) return null;
      r.o = pick(e.o, ORIGINS) || "otro";
      r.pr = bit(e.pr);
      const c = int(e.c, 1, 1_000_000);
      if (c) r.c = c;
      return r;
    }
    case "busqueda": {
      // Primera barrera (correo, números largos, URL) y luego vocabulario cerrado. Sin vocabulario
      // disponible (p. ej., el catálogo no se pudo leer) no se guarda ningún texto.
      const { omitted } = sanitizeQuery(e.q);
      const c = omitted ? { outside: true } : classifySearch(e.q, vocab);
      if (typeof e.q !== "string" || !e.q.trim()) return null;
      if (c.term) r.q = c.term;
      else r.fv = 1;
      r.r = int(e.r, 0, 100_000) ?? 0;
      return r;
    }
    case "categoria":
      r.c = int(e.c, 1, 1_000_000);
      return r.c ? r : null;
    case "seccion":
      r.x = pick(e.x, SECTIONS);
      return r.x ? r : null;
    case "agregar":
    case "quitar": {
      r.p = int(e.p, 1, 2 ** 31 - 1);
      r.q = int(e.q, 1, 99);
      r.u = int(e.u, 0, 10_000_000);
      if (!r.p || !r.q || r.u == null) return null;
      r.pr = bit(e.pr);
      if (t === "agregar") r.o = pick(e.o, ORIGINS) || "otro";
      return r;
    }
    case "abrir_carrito":
    case "salida_carrito":
      r.un = int(e.un, 0, 10_000) ?? 0; // unidades en el carrito
      r.m = int(e.m, 0, 100_000_000) ?? 0;
      return r;
    case "whatsapp": {
      r.i = cartLines(e.i);
      if (!r.i.length) return null;
      // Importes recalculados en el servidor a partir de las líneas (no se confía en los totales).
      r.un = r.i.reduce((a, l) => a + l[1], 0); // unidades
      r.m = r.i.reduce((a, l) => a + l[1] * l[2], 0);
      r.mp = r.i.reduce((a, l) => a + (l[3] ? l[1] * l[2] : 0), 0);
      return r;
    }
    case "oferta_vista":
      r.k = int(e.k, 1, 1000) ?? 1;
      return r;
    default:
      return null;
  }
}

/** Visita: 16–32 caracteres base64url generados en el navegador. */
export const validVisit = (s) => typeof s === "string" && /^[A-Za-z0-9_-]{16,32}$/.test(s);

/**
 * Valida un lote completo. Devuelve { records, rejected } o { error }.
 * Cada registro lleva: d (día de Lima), h (hora), s (visita), n (secuencia), t (tipo) y sus campos.
 * test = true si el navegador marcó el lote como prueba (x = 1).
 */
export function parseBatch(body, now = Date.now(), { vocab = null } = {}) {
  let b = body;
  if (typeof b === "string") {
    if (b.length > MAX_BODY_BYTES) return { error: "too_large" };
    try { b = JSON.parse(b); } catch { return { error: "invalid_json" }; }
  }
  if (!b || typeof b !== "object" || Array.isArray(b)) return { error: "invalid" };
  if (b.v !== SCHEMA_VERSION || !validVisit(b.s) || !Array.isArray(b.e)) return { error: "invalid" };
  if (b.e.length === 0 || b.e.length > MAX_EVENTS_PER_BATCH) return { error: "invalid" };
  const { day, hour } = limaParts(now);
  const records = [];
  let rejected = 0;
  for (const raw of b.e) {
    const r = sanitizeEvent(raw, { vocab });
    if (!r) { rejected++; continue; }
    records.push({ d: day, h: hour, s: b.s, ...r });
  }
  return { records, rejected, test: b.x === 1 };
}
