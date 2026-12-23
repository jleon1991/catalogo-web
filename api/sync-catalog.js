// GET /api/sync-catalog — sincronización programada del catálogo persistente (Vercel Cron, cada 5 min).
//
// Seguridad:
// - Solo con `Authorization: Bearer <CRON_SECRET>` (Vercel Cron lo envía automáticamente).
//   Comparación en tiempo constante. Sin CRON_SECRET configurado, el endpoint está deshabilitado.
// - Un solo proceso a la vez (permiso exclusivo en el almacén) y como máximo una sincronización
//   correcta por minuto aunque se llame más veces (control de volumen de Odoo y del almacén).
// - Odoo solo en lectura. La respuesta no incluye datos internos ni trazas.
import crypto from "node:crypto";
import { readCatalogChecked } from "./_lib/catalog.js";
import { syncCatalog } from "./_lib/snapshot.js";
import { blobConfigured, createBlobStore, blobKeys, blobAuthKind } from "./_lib/blobstore.js";
import { logError } from "./_lib/safe.js";

export function authorized(header, secret) {
  if (!secret || secret.length < 16 || typeof header !== "string") return false;
  const a = Buffer.from(header), b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function createSyncHandler({ store, keys, readOdoo, secret }) {
  return async function handler(req, res) {
    res.setHeader("Cache-Control", "no-store");
    if (req.method && req.method !== "GET") { res.setHeader("Allow", "GET"); return res.status(405).json({ error: "Method not allowed" }); }
    if (!secret) return res.status(503).json({ error: "Sincronización deshabilitada" });
    if (!authorized(req.headers?.authorization, secret)) return res.status(401).json({ error: "No autorizado" });
    if (!store) return res.status(503).json({ error: "Almacén no configurado" });
    try {
      const r = await syncCatalog({ store, keys, readOdoo, owner: "cron" });
      const out = { result: r.result };
      if (r.count != null) out.count = r.count;
      if (r.syncedAt) out.syncedAt = r.syncedAt;
      console.log(`[sync-catalog] ${JSON.stringify({ ...out, odooMs: r.odooMs, recovered: r.recovered || undefined, problems: r.problems, auth: blobAuthKind(), env: process.env.VERCEL_ENV })}`);
      const failed = ["error-odoo", "rejected-incomplete", "error-store"].includes(r.result);
      return res.status(failed ? 502 : 200).json(out);
    } catch (err) {
      logError("/api/sync-catalog", err);
      return res.status(500).json({ error: "Internal error" });
    }
  };
}

export default function handler(req, res) {
  return createSyncHandler({
    store: blobConfigured() ? createBlobStore() : null,
    keys: blobKeys(),
    readOdoo: readCatalogChecked,
    secret: process.env.CRON_SECRET,
  })(req, res);
}
