// Analítica comercial: almacenamiento de eventos con escrituras agrupadas y resúmenes diarios.
//
// Coste y aislamiento:
// - Los eventos se acumulan en la memoria de la función y se escriben en un único objeto NDJSON
//   como máximo una vez por minuto por instancia (o al llegar a FLUSH_MAX eventos). Con el tráfico
//   de la tienda son unas pocas decenas de escrituras al día, dentro del crédito incluido del plan.
// - Tope de seguridad: MAX_PUTS_PER_DAY escrituras por instancia y día; por encima se descartan
//   eventos (la analítica nunca compite con el catálogo, que usa el mismo almacén).
// - Prefijo propio por entorno: <entorno>/analytics/… (el catálogo usa <entorno>/catalog…).
// - Un día cerrado se resume una sola vez (daily/v1/<día>.json) y luego se lee ese resumen.
// - Si la instancia se recicla antes de escribir se pierden, como mucho, los eventos de ~1 minuto:
//   las cifras son estimaciones de intención, no registros contables.
import { put, list, get } from "@vercel/blob";
import { envPrefix } from "../blobstore.js";
import { summarizeDay, SUMMARY_VERSION } from "./aggregate.js";
import { limaDay } from "./schema.js";

export const FLUSH_INTERVAL_MS = 60_000;
export const FLUSH_MAX = 500;
export const BUFFER_MAX = 5_000;
export const MAX_PUTS_PER_DAY = 1_500;

/** Adaptador de Vercel Blob (almacén privado, autenticación OIDC del proyecto). */
export function blobAdapter(env = process.env) {
  const base = `${envPrefix(env)}/analytics`;
  return {
    base,
    async putRaw(key, text) {
      await put(`${base}/${key}`, text, { access: "private", contentType: "application/x-ndjson", addRandomSuffix: false, allowOverwrite: false, abortSignal: AbortSignal.timeout(10_000) });
    },
    async listRaw(day) {
      const out = [];
      let cursor;
      do {
        const r = await list({ prefix: `${base}/raw/${day}/`, cursor, limit: 1000 });
        for (const b of r.blobs) out.push(b.pathname.slice(base.length + 1));
        cursor = r.hasMore ? r.cursor : undefined;
      } while (cursor);
      return out;
    },
    async getText(key) {
      const r = await get(`${base}/${key}`, { access: "private", useCache: false, abortSignal: AbortSignal.timeout(6_000) });
      if (!r || r.statusCode !== 200 || !r.stream) return null;
      return new Response(r.stream).text();
    },
    async putJson(key, obj) {
      await put(`${base}/${key}`, JSON.stringify(obj), { access: "private", contentType: "application/json", addRandomSuffix: false, allowOverwrite: true, abortSignal: AbortSignal.timeout(10_000) });
    },
  };
}

/** Adaptador en memoria (desarrollo local y pruebas). */
export function memoryAdapter() {
  const files = new Map();
  return {
    base: "memoria/analytics",
    files,
    async putRaw(key, text) { if (files.has(key)) throw new Error("exists"); files.set(key, text); },
    async listRaw(day) { return [...files.keys()].filter((k) => k.startsWith(`raw/${day}/`)).sort(); },
    async getText(key) { return files.has(key) ? files.get(key) : null; },
    async putJson(key, obj) { files.set(key, JSON.stringify(obj)); },
  };
}

let adapter = null;
export function setAnalyticsAdapter(a) { adapter = a; resetBuffer(); }
export function getAnalyticsAdapter(env = process.env) {
  if (!adapter) adapter = env.BLOB_STORE_ID ? blobAdapter(env) : memoryAdapter();
  return adapter;
}

// ── Búfer de la instancia
let buffer = [], firstAt = 0, flushing = null, seq = 0;
const instance = Math.random().toString(36).slice(2, 8);
let putsDay = "", putsCount = 0;
export const stats = { aceptados: 0, descartados_por_tope: 0, escrituras: 0, errores_escritura: 0 };
export function resetBuffer() { buffer = []; firstAt = 0; flushing = null; putsDay = ""; putsCount = 0; for (const k of Object.keys(stats)) stats[k] = 0; }
export const bufferSize = () => buffer.length;

export function enqueue(records, now = Date.now()) {
  const room = BUFFER_MAX - buffer.length;
  const take = records.slice(0, Math.max(0, room));
  stats.descartados_por_tope += records.length - take.length;
  if (!take.length) return 0;
  if (!buffer.length) firstAt = now;
  for (const r of take) buffer.push({ ...r, at: now });
  stats.aceptados += take.length;
  return take.length;
}

export const flushDue = (now = Date.now()) => buffer.length > 0 && (buffer.length >= FLUSH_MAX || now - firstAt >= FLUSH_INTERVAL_MS);

/** Escribe el búfer (agrupado por día de Lima) si toca o si se fuerza. */
export async function flush({ force = false, now = Date.now(), store = getAnalyticsAdapter() } = {}) {
  if (flushing) return flushing;
  if (!buffer.length || (!force && !flushDue(now))) return { written: 0 };
  const day = limaDay(now);
  if (putsDay !== day) { putsDay = day; putsCount = 0; }
  const batch = buffer; buffer = []; firstAt = 0;
  const byDay = new Map();
  for (const r of batch) { if (!byDay.has(r.d)) byDay.set(r.d, []); byDay.get(r.d).push(r); }
  flushing = (async () => {
    let written = 0;
    for (const [d, rs] of byDay) {
      if (putsCount >= MAX_PUTS_PER_DAY) { stats.descartados_por_tope += rs.length; continue; }
      putsCount++;
      const key = `raw/${d}/${new Date(now).toISOString().slice(11, 19).replace(/:/g, "")}-${instance}-${(seq++).toString(36)}.ndjson`;
      try {
        await store.putRaw(key, rs.map((r) => JSON.stringify(r)).join("\n") + "\n");
        written += rs.length;
        stats.escrituras++;
      } catch (e) {
        stats.errores_escritura++;
        console.error(`[analytics] escritura fallida: ${String(e?.message || e).slice(0, 120)}`);
      }
    }
    return { written };
  })().finally(() => { flushing = null; });
  return flushing;
}

// ── Lectura: resúmenes diarios
async function readRawDay(store, day) {
  const keys = await store.listRaw(day);
  const records = [];
  for (const k of keys) {
    const txt = await store.getText(k);
    if (!txt) continue;
    for (const line of txt.split("\n")) {
      if (!line) continue;
      try { records.push(JSON.parse(line)); } catch { /* línea dañada: se ignora */ }
    }
  }
  return { records, files: keys.length };
}

const memo = new Map(); // día → { at, summary }
const TODAY_MEMO_MS = 60_000;
// Un día se considera cerrado 2 h después de su medianoche de Lima (margen para escrituras tardías).
const CLOSE_MARGIN_MS = 2 * 3600_000;
export const dayClosed = (day, now = Date.now()) => now >= Date.parse(`${day}T05:00:00Z`) + 24 * 3600_000 + CLOSE_MARGIN_MS;

/** Resumen de un día: del archivo diario si el día está cerrado; si no, de los eventos. */
export async function daySummary(day, { store = getAnalyticsAdapter(), now = Date.now() } = {}) {
  const closed = dayClosed(day, now);
  const m = memo.get(day);
  if (m && (closed || now - m.at < TODAY_MEMO_MS)) return m.summary;
  if (closed) {
    const txt = await store.getText(`daily/v${SUMMARY_VERSION}/${day}.json`);
    if (txt) { const s = JSON.parse(txt); memo.set(day, { at: now, summary: s }); return s; }
  }
  const { records } = await readRawDay(store, day);
  const s = summarizeDay(day, records);
  if (closed) {
    try { await store.putJson(`daily/v${SUMMARY_VERSION}/${day}.json`, s); } catch (e) { console.error(`[analytics] resumen no guardado: ${String(e?.message || e).slice(0, 120)}`); }
  }
  memo.set(day, { at: now, summary: s });
  return s;
}
export function _resetMemo() { memo.clear(); }

/** Días (YYYY-MM-DD) entre dos fechas, ambos incluidos. */
export function daysBetween(from, to) {
  const out = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}
