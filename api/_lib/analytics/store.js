// Analítica comercial: almacenamiento de eventos, resúmenes diarios y retención.
//
// Escritura (sin pérdidas ni duplicados por concurrencia):
// - Cada petición a /api/track añade sus eventos al búfer de la instancia y pide una escritura al
//   terminar (waitUntil). Las peticiones simultáneas se agrupan: mientras una escritura está en
//   curso, los eventos nuevos esperan y se escriben juntos en la siguiente. No hay eventos
//   esperando indefinidamente a que llegue otra petición.
// - Cada escritura crea un objeto NUEVO con nombre único (instancia + secuencia) y sin
//   sobrescritura: dos instancias nunca pisan el trabajo de otra.
// - Si una escritura falla, sus eventos vuelven al búfer y se reintenta (hasta 3 veces con espera
//   creciente). Si la escritura llegó a guardarse aunque se informara un error (tiempo agotado),
//   el reintento crea un duplicado que la agregación descarta por (visita, secuencia).
// - Protección de coste: entre dos escrituras de una instancia pasan al menos MIN_PUT_INTERVAL_MS
//   (2 s ⇒ como máximo 30 escrituras por minuto e instancia). Lo que llega durante esa espera se
//   escribe junto en la siguiente (no se descarta) y la espera máxima (2 s) cabe holgadamente en la
//   duración de la función. Solo si el búfer supera BUFFER_MAX (avalancha anómala) se descartan los
//   excedentes, y se cuentan (descartados_por_tope).
// - Prefijo propio por entorno y almacén separado por entorno: <entorno>/analytics/…
//
// Lectura: un día cerrado se resume una sola vez (daily/v2/<día>.json) y luego se lee ese resumen.
// Retención: eventos 90 días, resúmenes diarios 24 meses (ver applyRetention).
import { put, list, get, del } from "@vercel/blob";
import { envPrefix } from "../blobstore.js";
import { summarizeDay, SUMMARY_VERSION } from "./aggregate.js";
import { limaDay } from "./schema.js";

export const BUFFER_MAX = 20_000;
export const MIN_PUT_INTERVAL_MS = 2_000;
export const MAX_PUTS_PER_MIN = 60_000 / MIN_PUT_INTERVAL_MS; // 30
export const RETRIES = 3;
export const RAW_RETENTION_DAYS = 90;
export const SUMMARY_RETENTION_DAYS = 730; // 24 meses

/** Adaptador de Vercel Blob (almacén privado, autenticación OIDC del proyecto). */
export function blobAdapter(env = process.env) {
  const base = `${envPrefix(env)}/analytics`;
  const listAll = async (prefix, mode) => {
    const out = { blobs: [], folders: [] };
    let cursor;
    do {
      const r = await list({ prefix, cursor, limit: 1000, ...(mode ? { mode } : {}) });
      out.blobs.push(...r.blobs.map((b) => b.pathname.slice(base.length + 1)));
      if (r.folders) out.folders.push(...r.folders.map((f) => f.slice(base.length + 1)));
      cursor = r.hasMore ? r.cursor : undefined;
    } while (cursor);
    return out;
  };
  return {
    base,
    async putRaw(key, text) {
      await put(`${base}/${key}`, text, { access: "private", contentType: "application/x-ndjson", addRandomSuffix: false, allowOverwrite: false, abortSignal: AbortSignal.timeout(10_000) });
    },
    async listRaw(day) { return (await listAll(`${base}/raw/${day}/`)).blobs; },
    async listRawDays() { return (await listAll(`${base}/raw/`, "folded")).folders.map((f) => f.replace(/^raw\//, "").replace(/\/$/, "")); },
    async listSummaries() { return (await listAll(`${base}/daily/`)).blobs; },
    async getText(key) {
      const r = await get(`${base}/${key}`, { access: "private", useCache: false, abortSignal: AbortSignal.timeout(6_000) });
      if (!r || r.statusCode !== 200 || !r.stream) return null;
      return new Response(r.stream).text();
    },
    async putJson(key, obj) {
      await put(`${base}/${key}`, JSON.stringify(obj), { access: "private", contentType: "application/json", addRandomSuffix: false, allowOverwrite: true, abortSignal: AbortSignal.timeout(10_000) });
    },
    async remove(keys) {
      for (let i = 0; i < keys.length; i += 500) await del(keys.slice(i, i + 500).map((k) => `${base}/${k}`), { abortSignal: AbortSignal.timeout(20_000) });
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
    async listRawDays() { return [...new Set([...files.keys()].filter((k) => k.startsWith("raw/")).map((k) => k.split("/")[1]))].sort(); },
    async listSummaries() { return [...files.keys()].filter((k) => k.startsWith("daily/")).sort(); },
    async getText(key) { return files.has(key) ? files.get(key) : null; },
    async putJson(key, obj) { files.set(key, JSON.stringify(obj)); },
    async remove(keys) { for (const k of keys) files.delete(k); },
  };
}

let adapter = null;
export function setAnalyticsAdapter(a) { adapter = a; resetBuffer(); }
export function getAnalyticsAdapter(env = process.env) {
  if (!adapter) adapter = env.BLOB_STORE_ID ? blobAdapter(env) : memoryAdapter();
  return adapter;
}

// ── Búfer de la instancia
let buffer = [], flushing = null, again = false, seq = 0;
let lastPutAt = -Infinity;
const instance = Math.random().toString(36).slice(2, 8);
export const stats = { aceptados: 0, escritos: 0, descartados_por_tope: 0, escrituras: 0, reintentos: 0, errores_escritura: 0, descartados_prueba: 0 };
export function resetBuffer() { buffer = []; flushing = null; again = false; lastPutAt = -Infinity; for (const k of Object.keys(stats)) stats[k] = 0; }
export const bufferSize = () => buffer.length;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function enqueue(records, now = Date.now()) {
  const room = BUFFER_MAX - buffer.length;
  const take = records.slice(0, Math.max(0, room));
  stats.descartados_por_tope += records.length - take.length;
  for (const r of take) buffer.push({ ...r, at: now });
  stats.aceptados += take.length;
  return take.length;
}

async function writeOnce(store, now, { retryDelayMs, wait }) {
  const batch = buffer; buffer = [];
  const byDay = new Map();
  for (const r of batch) { if (!byDay.has(r.d)) byDay.set(r.d, []); byDay.get(r.d).push(r); }
  let written = 0;
  for (const [d, rs] of byDay) {
    const text = rs.map((r) => JSON.stringify(r)).join("\n") + "\n";
    let ok = false;
    for (let attempt = 0; attempt < RETRIES && !ok; attempt++) {
      if (attempt) { stats.reintentos++; await wait(retryDelayMs * attempt); }
      const key = `raw/${d}/${new Date(now).toISOString().slice(11, 19).replace(/:/g, "")}-${instance}-${(seq++).toString(36)}.ndjson`;
      try { await store.putRaw(key, text); ok = true; } catch (e) {
        stats.errores_escritura++;
        console.error(`[analytics] escritura fallida (intento ${attempt + 1}): ${String(e?.message || e).slice(0, 120)}`);
      }
    }
    if (ok) { written += rs.length; stats.escritos += rs.length; stats.escrituras++; }
    else buffer.unshift(...rs.slice(0, Math.max(0, BUFFER_MAX - buffer.length))); // se conservan para la próxima escritura
  }
  return written;
}

/**
 * Escribe todo lo pendiente. Las llamadas simultáneas se agrupan en una sola cadena de escrituras;
 * la promesa devuelta termina cuando el búfer queda vacío (respetando el intervalo mínimo entre escrituras).
 */
export function flush({ store = getAnalyticsAdapter(), now = () => Date.now(), retryDelayMs = 250, wait = sleep } = {}) {
  if (flushing) { again = true; return flushing; }
  flushing = (async () => {
    let total = 0;
    do {
      again = false;
      if (!buffer.length) break;
      let t = now();
      if (t - lastPutAt < MIN_PUT_INTERVAL_MS) {
        // Tope de coste: se espera el resto del intervalo (≤ 2 s) y se escribe todo lo acumulado junto.
        await wait(MIN_PUT_INTERVAL_MS - (t - lastPutAt));
        t = now();
      }
      lastPutAt = t;
      const w = await writeOnce(store, t, { retryDelayMs, wait });
      total += w;
      if (w === 0) break; // la escritura falló del todo: los eventos siguen en el búfer para la próxima petición
    } while (again || buffer.length);
    return { written: total };
  })().finally(() => { flushing = null; });
  return flushing;
}

// ── Lectura: resúmenes diarios
export async function readRawDay(store, day) {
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
export const summaryKey = (day) => `daily/v${SUMMARY_VERSION}/${day}.json`;

/** Resumen de un día: del archivo diario si el día está cerrado; si no, de los eventos. */
export async function daySummary(day, { store = getAnalyticsAdapter(), now = Date.now() } = {}) {
  const closed = dayClosed(day, now);
  const m = memo.get(day);
  if (m && (closed || now - m.at < TODAY_MEMO_MS)) return m.summary;
  if (closed) {
    const txt = await store.getText(summaryKey(day));
    if (txt) { const s = JSON.parse(txt); memo.set(day, { at: now, summary: s }); return s; }
  }
  const { records } = await readRawDay(store, day);
  const s = summarizeDay(day, records);
  // Escritura idempotente: dos peticiones simultáneas guardan el mismo contenido.
  if (closed) {
    try { await store.putJson(summaryKey(day), s); } catch (e) { console.error(`[analytics] resumen no guardado: ${String(e?.message || e).slice(0, 120)}`); }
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

const dayMinus = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

/**
 * Retención automática (la ejecuta el cron diario /api/analytics-retention):
 * - eventos crudos: se borran los días con más de RAW_RETENTION_DAYS; ANTES se garantiza que el
 *   resumen diario existe (si no, se calcula y se guarda), para no perder información agregada;
 * - resúmenes diarios: se borran los de más de SUMMARY_RETENTION_DAYS.
 * dryRun = true solo informa.
 */
export async function applyRetention({ store = getAnalyticsAdapter(), now = Date.now(), dryRun = false } = {}) {
  const today = limaDay(now);
  const rawCut = dayMinus(today, RAW_RETENTION_DAYS);     // se borran días < rawCut
  const sumCut = dayMinus(today, SUMMARY_RETENTION_DAYS); // se borran resúmenes de días < sumCut
  const out = { hoy: today, corte_eventos: rawCut, corte_resumenes: sumCut, dias_eventos_borrados: [], resumenes_creados: 0, archivos_eventos_borrados: 0, resumenes_borrados: 0, dry_run: dryRun };
  const days = (await store.listRawDays()).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d < rawCut).sort();
  for (const d of days) {
    const keys = await store.listRaw(d);
    if (!(await store.getText(summaryKey(d))) && d >= sumCut) {
      const { records } = await readRawDay(store, d);
      if (!dryRun) await store.putJson(summaryKey(d), summarizeDay(d, records));
      out.resumenes_creados++;
    }
    if (!dryRun) await store.remove(keys);
    out.dias_eventos_borrados.push(d);
    out.archivos_eventos_borrados += keys.length;
  }
  const old = (await store.listSummaries()).filter((k) => { const m = /(\d{4}-\d{2}-\d{2})\.json$/.exec(k); return m && m[1] < sumCut; });
  if (old.length && !dryRun) await store.remove(old);
  out.resumenes_borrados = old.length;
  return out;
}
