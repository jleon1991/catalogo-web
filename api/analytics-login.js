// POST /api/analytics-login — acceso al panel de analítica con la clave del administrador.
// La clave se compara con scrypt contra ANALYTICS_ADMIN_HASH (no se guarda en claro). Devuelve un
// token firmado de 8 h. Máximo 5 intentos por cliente cada 15 min y retardo fijo ante un fallo.
import { sameOrigin, clientKey, rateLimiter, verifyPassphrase, issueToken, adminMode, readJsonBody } from "./_lib/analytics/security.js";

const attempts = rateLimiter({ max: 5, windowMs: 15 * 60_000 });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export default async function handler(req, res, { delayMs = 400 } = {}) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") { res.setHeader("Allow", "POST"); return res.status(405).json({ error: "Method not allowed" }); }
  if (!sameOrigin(req)) return res.status(403).json({ error: "Origen no permitido" });
  const mode = adminMode();
  if (mode === "abierto-preview") return res.status(200).json({ modo: mode, token: null });
  if (mode === "sin-configurar") return res.status(503).json({ error: "Panel no configurado" });
  if (!attempts.allow(clientKey(req))) { res.setHeader("Retry-After", "900"); return res.status(429).json({ error: "Demasiados intentos" }); }
  const { body, error } = readJsonBody(req, 1024);
  if (error || !body || typeof body.clave !== "string") return res.status(400).json({ error: "Solicitud no válida" });
  if (!verifyPassphrase(body.clave, process.env.ANALYTICS_ADMIN_HASH)) {
    await sleep(delayMs);
    return res.status(401).json({ error: "Clave incorrecta" });
  }
  const t = issueToken(process.env.ANALYTICS_ADMIN_HASH);
  return res.status(200).json({ modo: mode, token: t.token, exp: t.exp });
}
