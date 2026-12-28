// GET /api/analytics-retention — retención automática de la analítica (Vercel Cron, diario 03:15 Lima).
// - Eventos crudos: se conservan 90 días; antes de borrar un día se garantiza su resumen diario.
// - Resúmenes diarios: se conservan 24 meses.
// Seguridad: solo con `Authorization: Bearer <CRON_SECRET>` (comparación en tiempo constante); sin
// CRON_SECRET (Preview) queda deshabilitado. ?dry=1 informa sin borrar. Solo toca el prefijo
// <entorno>/analytics/ del almacén; nunca el catálogo.
import crypto from "node:crypto";
import { applyRetention, getAnalyticsAdapter } from "./_lib/analytics/store.js";
import { logError } from "./_lib/safe.js";

export function authorized(header, secret) {
  if (!secret || secret.length < 16 || typeof header !== "string") return false;
  const a = Buffer.from(header), b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export default async function handler(req, res, { env = process.env, store, now } = {}) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  if (req.method && req.method !== "GET") { res.setHeader("Allow", "GET"); return res.status(405).json({ error: "Method not allowed" }); }
  if (!env.CRON_SECRET) return res.status(503).json({ error: "Retención deshabilitada en este entorno" });
  if (!authorized(req.headers?.authorization, env.CRON_SECRET)) return res.status(401).json({ error: "No autorizado" });
  try {
    const r = await applyRetention({ store: store || getAnalyticsAdapter(env), now: now || Date.now(), dryRun: req.query?.dry === "1" });
    console.log(`[analytics] retención ${JSON.stringify({ ...r, dias_eventos_borrados: r.dias_eventos_borrados.length })}`);
    return res.status(200).json(r);
  } catch (e) {
    logError("/api/analytics-retention", e);
    return res.status(500).json({ error: "Retención no completada" });
  }
}
