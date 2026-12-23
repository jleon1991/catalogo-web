// Catálogo persistente: copia del último catálogo válido obtenido de Odoo (solo lectura).
//
// - Las visitas leen la copia; nunca esperan a Odoo si existe una copia utilizable.
// - Una sola instancia sincroniza a la vez (permiso exclusivo con vencimiento: recuperable si muere).
// - La copia se reemplaza entera y de forma condicional (ETag): una sincronización más antigua o
//   concurrente nunca sobrescribe a una más reciente.
// - Una lectura incompleta o con error nunca reemplaza la copia válida. Un catálogo vacío solo se
//   publica si Odoo lo confirma en dos lecturas completas separadas (igual ante caídas bruscas).
// - Se guarda solo información pública comercial (el mismo JSON que ya publica /api/catalog).
//
// El almacenamiento se inyecta (Vercel Blob en producción/Preview; memoria en pruebas) con esta
// interfaz: get(key) → { body, etag } | null · put(key, body, { ifMatch } | { create: true }) →
// { etag } · del(key, { ifMatch }). Errores: PreconditionFailed si la condición no se cumple.
import crypto from "node:crypto";

export const SCHEMA = 1;
export const MAX_AGE_MS = 11 * 60_000;            // antigüedad máxima aprobada para afirmar disponibilidad
export const REFERENCE_MAX_MS = 6 * 60 * 60_000;  // modo referencia como máximo 6 h; después no se muestra el catálogo
export const REFRESH_AFTER_MS = 5 * 60_000;       // copia > 5 min: una visita dispara la renovación (respaldo de la programada)
export const LEASE_MS = 90_000;                   // permiso de sincronización (> duración máxima de la función)
export const MIN_SYNC_INTERVAL_MS = 60_000;       // control de volumen: como máximo una sincronización correcta por minuto
export const CONFIRM_DROP_RATIO = 0.5;            // caída > 50 % (o vacío): exige confirmación
export const CONFIRM_DELAY_MS = 2 * 60_000;       // separación mínima de la lectura de confirmación

export class PreconditionFailed extends Error {
  constructor(key) { super(`precondition failed: ${key}`); this.code = "PRECONDITION"; }
}

export function keysFor(prefix) {
  return { snapshot: `${prefix}/catalog/snapshot.json`, lock: `${prefix}/catalog/sync-lock.json`, status: `${prefix}/catalog/sync-status.json` };
}

const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");
const iso = (ms) => new Date(ms).toISOString();

// ---------- Esquema ----------
export function encodeSnapshot(catalog, syncedAtMs) {
  const body = JSON.stringify(catalog);
  return JSON.stringify({ schema: SCHEMA, syncedAt: iso(syncedAtMs), count: catalog.items.length, empty: catalog.items.length === 0, checksum: sha256(body), catalog });
}

/** Valida una copia leída del almacenamiento. Devuelve { ok, snap } o { ok: false, reason }. */
export function decodeSnapshot(text) {
  let s;
  try { s = JSON.parse(text); } catch { return { ok: false, reason: "json" }; }
  if (!s || typeof s !== "object") return { ok: false, reason: "formato" };
  if (s.schema !== SCHEMA) return { ok: false, reason: s.schema > SCHEMA ? "esquema-posterior" : "esquema-anterior", schema: s.schema };
  const c = s.catalog;
  if (!Number.isFinite(Date.parse(s.syncedAt)) || !c || !Array.isArray(c.items) || !Array.isArray(c.categories) || typeof c.img !== "string") return { ok: false, reason: "campos" };
  if (s.count !== c.items.length || s.empty !== (c.items.length === 0)) return { ok: false, reason: "recuento" };
  if (s.checksum !== sha256(JSON.stringify(c))) return { ok: false, reason: "checksum" };
  return { ok: true, snap: s };
}

// ---------- Validación de una lectura de Odoo ----------
/** ok: completa con productos · empty: Odoo confirma 0 productos · invalid: nunca se publica. */
export function validateRead(read) {
  const { payload, expectedTemplates, templatesRead, templatesWithoutVariants, categoriesRead } = read || {};
  const problems = [];
  if (!payload || !Array.isArray(payload.items) || !Array.isArray(payload.categories) || typeof payload.img !== "string") problems.push("estructura");
  if (!Number.isInteger(expectedTemplates)) problems.push("sin recuento de control");
  else if (templatesRead !== expectedTemplates) problems.push(`plantillas ${templatesRead}/${expectedTemplates}`);
  if (templatesWithoutVariants > 0) problems.push(`${templatesWithoutVariants} plantillas sin variantes`);
  if (!categoriesRead) problems.push("categorías");
  for (const it of payload?.items || []) {
    if (!(it.id > 0) || !it.name || !(Number(it.price) >= 0)) { problems.push(`producto ${it.id}`); break; }
  }
  // Coherencia: un catálogo vacío solo es legítimo si Odoo no tiene plantillas publicadas o ninguna
  // con stock (lectura completa). Una lista vacía con plantillas leídas y recuento coherente es
  // posible (todo agotado) y se trata como vacío confirmado sujeto a la doble confirmación.
  if (problems.length) return { kind: "invalid", problems };
  return { kind: payload.items.length ? "ok" : "empty" };
}

// ---------- Permiso exclusivo ----------
export async function acquireLease(store, keys, owner, now) {
  const body = JSON.stringify({ owner, expiresAt: now + LEASE_MS });
  try { const r = await store.put(keys.lock, body, { create: true }); return { etag: r.etag, owner }; }
  catch (e) { if (!(e instanceof PreconditionFailed)) throw e; }
  const cur = await store.get(keys.lock);
  if (!cur) { // liberado entre medias: un solo reintento
    try { const r = await store.put(keys.lock, body, { create: true }); return { etag: r.etag, owner }; }
    catch (e) { if (e instanceof PreconditionFailed) return null; throw e; }
  }
  let lease = null;
  try { lease = JSON.parse(cur.body); } catch { /* permiso corrupto: se trata como vencido */ }
  if (lease && lease.expiresAt > now) return null;
  try { const r = await store.put(keys.lock, body, { ifMatch: cur.etag }); return { etag: r.etag, owner, recovered: lease?.owner || "corrupto" }; }
  catch (e) { if (e instanceof PreconditionFailed) return null; throw e; }
}
export async function releaseLease(store, keys, lease) {
  try { await store.del(keys.lock, { ifMatch: lease.etag }); } catch { /* vence solo */ }
}

async function readJson(store, key) {
  try { const r = await store.get(key); return r ? JSON.parse(r.body) : null; } catch { return null; }
}

// ---------- Sincronización ----------
/**
 * Resultados: published · published-empty · skipped-locked · skipped-recent · error-odoo ·
 * rejected-incomplete · pending-confirmation · discarded-older · discarded-race · skipped-newer-schema ·
 * error-store. Nunca lanza: un fallo del almacén se informa como resultado y la copia queda intacta.
 */
export async function syncCatalog({ store, keys, readOdoo, owner = "i-" + crypto.randomUUID().slice(0, 8), now = Date.now, force = false }) {
  const t0 = now();
  let lease;
  try { lease = await acquireLease(store, keys, owner, t0); }
  catch (e) { return { result: "error-store", error: String(e?.message || e).slice(0, 120) }; }
  if (!lease) return { result: "skipped-locked" };
  try {
    return await runSync({ store, keys, readOdoo, now, force, lease, t0 });
  } catch (e) {
    return { result: "error-store", error: String(e?.message || e).slice(0, 120) };
  } finally {
    await releaseLease(store, keys, lease);
  }
}

async function runSync({ store, keys, readOdoo, now, force, lease, t0 }) {
  {
    const cur = await store.get(keys.snapshot);
    const decoded = cur ? decodeSnapshot(cur.body) : null;
    if (decoded && !decoded.ok && decoded.reason === "esquema-posterior") return { result: "skipped-newer-schema" };
    const prev = decoded?.ok ? decoded.snap : null;
    if (!force && prev && t0 - Date.parse(prev.syncedAt) < MIN_SYNC_INTERVAL_MS) return { result: "skipped-recent", syncedAt: prev.syncedAt };
    const status = (await readJson(store, keys.status)) || {};

    const startedAt = now(); // syncedAt = inicio de la lectura de Odoo (conservador)
    let read;
    try { read = await readOdoo(); }
    catch (e) {
      await store.put(keys.status, JSON.stringify({ ...status, lastAttemptAt: iso(startedAt), lastError: "odoo", failures: (status.failures || 0) + 1 })).catch(() => {});
      return { result: "error-odoo", error: String(e?.message || e).slice(0, 120) };
    }
    const v = validateRead(read);
    if (v.kind === "invalid") {
      await store.put(keys.status, JSON.stringify({ ...status, lastAttemptAt: iso(startedAt), lastError: "incompleta: " + v.problems.join("; "), failures: (status.failures || 0) + 1 })).catch(() => {});
      return { result: "rejected-incomplete", problems: v.problems };
    }
    const catalog = { ...read.payload, generatedAt: iso(startedAt), syncedAt: iso(startedAt) };
    delete catalog.stats; // recuentos internos: no se guardan
    const n = catalog.items.length, prevN = prev ? prev.count : 0;
    if (prevN > 0 && n < prevN * (1 - CONFIRM_DROP_RATIO)) {
      const p = status.pendingDrop;
      const confirmed = p && p.count === n && startedAt - Date.parse(p.firstSeenAt) >= CONFIRM_DELAY_MS;
      if (!confirmed) {
        const pendingDrop = p && p.count === n ? p : { count: n, firstSeenAt: iso(startedAt) };
        await store.put(keys.status, JSON.stringify({ ...status, lastAttemptAt: iso(startedAt), lastError: null, pendingDrop })).catch(() => {});
        return { result: "pending-confirmation", from: prevN, to: n };
      }
    }
    if (prev && Date.parse(prev.syncedAt) >= startedAt) return { result: "discarded-older" };
    try {
      if (cur) await store.put(keys.snapshot, encodeSnapshot(catalog, startedAt), { ifMatch: cur.etag });
      else await store.put(keys.snapshot, encodeSnapshot(catalog, startedAt), { create: true });
    } catch (e) {
      if (e instanceof PreconditionFailed) return { result: "discarded-race" };
      throw e;
    }
    // El estado solo se reescribe si había fallos o confirmaciones pendientes (ahorra operaciones).
    if (status.failures || status.pendingDrop || status.lastError) await store.put(keys.status, JSON.stringify({ lastSuccessAt: iso(startedAt), failures: 0, lastError: null })).catch(() => {});
    return { result: n ? "published" : "published-empty", count: n, syncedAt: iso(startedAt), odooMs: Math.round(now() - startedAt), recovered: lease.recovered || null };
  }
}

// ---------- Estado de presentación ----------
/** verified (≤ 11 min) · reference (≤ 6 h: sin afirmar disponibilidad) · expired (no se muestra). */
export function availabilityFor(ageMs) {
  if (ageMs <= MAX_AGE_MS) return "verified";
  if (ageMs <= REFERENCE_MAX_MS) return "reference";
  return "expired";
}
