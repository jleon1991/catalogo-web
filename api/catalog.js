// GET /api/catalog — catálogo público completo (solo productos publicados con stock libre verificado).
// Una sola solicitud reemplaza la paginación y la búsqueda remota: el navegador busca y filtra
// localmente, sin llamadas a Odoo por cada letra.
//
// Con almacén configurado (Vercel Blob privado), la visita lee la COPIA PERSISTENTE del último
// catálogo válido y nunca espera a Odoo (ver _lib/snapshot.js):
//   ≤ 11 min  → availability "verified" (CDN 30 s + 30 s de renovación en segundo plano)
//   ≤ 6 h     → availability "reference": se muestra sin afirmar disponibilidad (CDN 15 s)
//   > 6 h     → 503: no se muestra el catálogo
// Si la copia tiene > 5 min (la programada se retrasó), la visita dispara una renovación controlada.
// Sin almacén (desarrollo) o si el almacén falla, se usa la lectura directa de Odoo con caché del
// CDN (comportamiento anterior). Los errores se responden con no-store.
import { waitUntil } from "@vercel/functions";
import { loadCatalog, readCatalogChecked, CATALOG_TTL_S, CATALOG_SWR_S, CATALOG_MAX_AGE_S } from "./_lib/catalog.js";
import { syncCatalog, decodeSnapshot, availabilityFor, REFRESH_AFTER_MS, REFERENCE_MAX_MS, MAX_AGE_MS } from "./_lib/snapshot.js";
import { blobConfigured, createBlobStore, blobKeys, blobAuthKind } from "./_lib/blobstore.js";
import { sendError, logError } from "./_lib/safe.js";

const MEMO_MS = 15_000;            // memoria por instancia: limita lecturas al almacén
const KICK_THROTTLE_MS = 60_000;   // como máximo un intento de renovación por instancia y minuto
const BOOTSTRAP_WAIT_MS = 20_000;

// Registro de cada sincronización (sin datos internos): disparador, resultado, recuento y tiempo en Odoo.
function logSync(trigger, r) {
  if (r.result === "skipped-locked" || r.result === "skipped-recent") return;
  console.log(`[catalog-sync] ${JSON.stringify({ trigger, result: r.result, count: r.count, odooMs: r.odooMs, recovered: r.recovered || undefined, problems: r.problems, auth: blobAuthKind(), env: process.env.VERCEL_ENV })}`);
}

export function createCatalogHandler({ store, keys, readOdoo, legacy, now = Date.now, defer = waitUntil }) {
  let memo = null, lastKick = 0, inflight = null, lastGood = null;

  async function fetchSnapshot() {
    const r = await store.get(keys.snapshot);
    let snap = null;
    if (r) {
      const d = decodeSnapshot(r.body);
      if (d.ok) snap = d.snap;
      else logError("/api/catalog", new Error(`copia descartada: ${d.reason}`));
    }
    memo = { at: now(), snap };
    if (snap && (!lastGood || Date.parse(snap.syncedAt) >= Date.parse(lastGood.syncedAt))) lastGood = snap;
    return snap;
  }
  // Una sola lectura del almacén en curso por instancia (las visitas simultáneas la comparten).
  // Si el almacén falla: última copia válida en memoria (con las mismas reglas de antigüedad) o un
  // reintento; solo sin nada de eso se recurre a la lectura directa de Odoo.
  async function readSnapshot() {
    if (memo && now() - memo.at < MEMO_MS) return memo.snap;
    inflight ||= fetchSnapshot().finally(() => { inflight = null; });
    try { return await inflight; }
    catch (err) {
      if (lastGood) { logError("/api/catalog", new Error(`almacén sin respuesta; copia en memoria: ${err.message}`)); return lastGood; }
      inflight ||= fetchSnapshot().finally(() => { inflight = null; });
      return await inflight;
    }
  }
  function kick() {
    if (now() - lastKick < KICK_THROTTLE_MS) return;
    lastKick = now();
    defer(syncCatalog({ store, keys, readOdoo }).then((r) => { logSync("visita", r); if (r.result.startsWith("published")) memo = null; }).catch((e) => logError("/api/catalog", e)));
  }

  // Lectura síncrona controlada (una sola instancia lee Odoo; las demás esperan la copia nueva).
  async function syncAndWait() {
    let r = await syncCatalog({ store, keys, readOdoo, force: true });
    logSync("sincrona", r);
    memo = null;
    let snap = await readSnapshot();
    const until = now() + BOOTSTRAP_WAIT_MS;
    const fresh = (s) => s && availabilityFor(now() - Date.parse(s.syncedAt)) !== "expired";
    let retried = false;
    while (!fresh(snap) && r.result === "skipped-locked" && now() < until) {
      await new Promise((z) => setTimeout(z, 500));
      memo = null;
      snap = await readSnapshot();
      // Si quien sincronizaba terminó sin éxito, se reintenta una sola vez (sin bucles sobre Odoo).
      if (!fresh(snap) && !retried) { const again = await syncCatalog({ store, keys, readOdoo, force: true }); if (again.result !== "skipped-locked") { retried = true; r = again; memo = null; snap = await readSnapshot(); } }
    }
    return { snap, r, synced: true };
  }

  return async function handler(req, res) {
    if (req.method && req.method !== "GET" && req.method !== "HEAD") {
      res.setHeader("Allow", "GET, HEAD");
      return res.status(405).json({ error: "Method not allowed" });
    }
    const t0 = performance.now();
    let snap, justSynced = false;
    try {
      snap = await readSnapshot();
      if (!snap) {
        // Arranque (no existe copia válida): lectura síncrona controlada.
        const { snap: s, r } = await syncAndWait();
        if (!s) throw new Error(`sin copia (${r.result})`);
        snap = s; justSynced = true;
      } else if (availabilityFor(now() - Date.parse(snap.syncedAt)) === "expired") {
        // Copia de más de 6 h (p. ej., Odoo caído largo tiempo): se intenta renovar antes de responder.
        const { snap: s } = await syncAndWait();
        if (s) snap = s;
        justSynced = true;
      }
    } catch (err) {
      // Almacén no disponible o arranque fallido: lectura directa (comportamiento anterior).
      logError("/api/catalog", err);
      return legacy(req, res);
    }

    const age = now() - Date.parse(snap.syncedAt);
    if (age > REFRESH_AFTER_MS && !justSynced) kick();
    const availability = availabilityFor(age);
    if (availability === "expired") {
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Retry-After", "30");
      return res.status(503).json({ error: "Catálogo no disponible temporalmente" });
    }
    res.setHeader("Cache-Control", availability === "verified"
      ? "public, max-age=0, s-maxage=30, stale-while-revalidate=30"
      : "public, max-age=0, s-maxage=15");
    res.setHeader("X-Catalog-Synced", snap.syncedAt);
    res.setHeader("X-Catalog-Source", "snapshot");
    res.setHeader("Server-Timing", `store;dur=${Math.round(performance.now() - t0)}`);
    return res.status(200).json({ ...snap.catalog, syncedAt: snap.syncedAt, empty: snap.empty, availability, maxAge: MAX_AGE_MS / 1000, referenceMaxAge: REFERENCE_MAX_MS / 1000 });
  };
}

/** Lectura directa de Odoo (sin almacén o si el almacén falla), con caché SWR del CDN. */
export async function legacyHandler(req, res) {
  if (req.method && req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("Allow", "GET, HEAD");
    return res.status(405).json({ error: "Method not allowed" });
  }
  const t0 = performance.now();
  try {
    const payload = await loadCatalog();
    delete payload.stats; // los recuentos internos por estado no se publican
    // Un catálogo sin productos indica una lectura incompleta: no se publica ni se almacena.
    if (!Array.isArray(payload.items) || payload.items.length === 0) throw new Error("Catálogo vacío");
    res.setHeader("Cache-Control", `public, max-age=0, s-maxage=${CATALOG_TTL_S}, stale-while-revalidate=${CATALOG_SWR_S}`);
    res.setHeader("X-Catalog-Synced", payload.syncedAt);
    res.setHeader("X-Catalog-Source", "odoo");
    res.setHeader("Server-Timing", `odoo;dur=${Math.round(performance.now() - t0)}`);
    return res.status(200).json({ ...payload, availability: "verified", maxAge: CATALOG_MAX_AGE_S });
  } catch (err) {
    // Sin datos verificables no se muestra nada como disponible (503 no-store, ver sendError).
    return sendError(res, "/api/catalog", err, 503);
  }
}

let snapshotHandler = null;
export default function handler(req, res) {
  if (!blobConfigured()) return legacyHandler(req, res);
  snapshotHandler ||= createCatalogHandler({ store: createBlobStore(), keys: blobKeys(), readOdoo: readCatalogChecked, legacy: legacyHandler });
  return snapshotHandler(req, res);
}
