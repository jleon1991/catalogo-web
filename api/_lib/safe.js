// Utilidades compartidas de las funciones /api (los archivos con prefijo "_" no se publican como rutas).

// Entero acotado; ante valores no numéricos usa el valor por defecto.
export function intParam(raw, { def, min, max }) {
  const n = Number.parseInt(Array.isArray(raw) ? raw[0] : raw, 10);
  if (!Number.isFinite(n)) return def;
  return Math.min(Math.max(n, min), max);
}

// Texto de búsqueda: sin caracteres de control, espacios normalizados y longitud limitada.
export function textParam(raw, maxLen = 100) {
  const s = Array.isArray(raw) ? raw[0] : raw;
  if (typeof s !== "string") return "";
  return s.replace(/\p{Cc}/gu, " ").replace(/\s+/g, " ").trim().slice(0, maxLen);
}

// Registro técnico sin trazas completas ni datos sensibles (solo la última línea, acotada).
export function logError(route, err) {
  const msg = String(err?.message || err || "error").split("\n").map((l) => l.trim()).filter(Boolean);
  const last = (msg[msg.length - 1] || "error").slice(0, 200);
  console.error(`[${route}] error: ${last}`);
}

// Respuesta de error segura: nunca incluye detalles internos de Odoo.
export function sendError(res, route, err, status = 500) {
  logError(route, err);
  res.setHeader("Cache-Control", "no-store");
  return res.status(status).json({ error: "Internal error" });
}
