// POST /api/track — registro anónimo de eventos de la tienda (analítica comercial, Storefront v2.3).
// Sin cookies ni datos personales: ver _lib/analytics/schema.js (lista cerrada y depuración) y
// _lib/analytics/security.js (mismo origen, tamaño, frecuencia, robots). Responde siempre 204 sin
// contenido para no revelar detalles; los rechazos se cuentan en el registro técnico.
// ANALYTICS_DISABLED=1 desactiva el registro sin desplegar (interruptor de emergencia).
import { waitUntil } from "@vercel/functions";
import { parseBatch, MAX_BODY_BYTES } from "./_lib/analytics/schema.js";
import { enqueue, flush, flushDue } from "./_lib/analytics/store.js";
import { sameOrigin, isBot, clientKey, rateLimiter } from "./_lib/analytics/security.js";

const perClient = rateLimiter({ max: 60, windowMs: 60_000 });     // lotes por minuto y cliente
const perVisit = rateLimiter({ max: 400, windowMs: 3600_000 });    // eventos por hora y visita
const counts = { ok: 0, origen: 0, robot: 0, frecuencia: 0, invalido: 0, tamano: 0 };
let lastLog = 0;
function note(k) {
  counts[k]++;
  const now = Date.now();
  if (now - lastLog > 300_000) { lastLog = now; console.log(`[analytics] ${JSON.stringify(counts)}`); }
}

export default async function handler(req, res, { defer = waitUntil } = {}) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") { res.setHeader("Allow", "POST"); return res.status(405).end(); }
  if (process.env.ANALYTICS_DISABLED === "1") return res.status(204).end();
  if (!sameOrigin(req)) { note("origen"); return res.status(403).end(); }
  if (isBot(req)) { note("robot"); return res.status(204).end(); }
  if (Number(req.headers?.["content-length"] || 0) > MAX_BODY_BYTES) { note("tamano"); return res.status(413).end(); }
  if (!perClient.allow(clientKey(req))) { note("frecuencia"); return res.status(429).end(); }
  const parsed = parseBatch(req.body);
  if (parsed.error) { note(parsed.error === "too_large" ? "tamano" : "invalido"); return res.status(parsed.error === "too_large" ? 413 : 400).end(); }
  const allowed = parsed.records.filter(() => perVisit.allow(parsed.records[0]?.s || "?"));
  enqueue(allowed);
  note("ok");
  if (flushDue()) defer(flush().catch(() => {}));
  return res.status(204).end();
}
