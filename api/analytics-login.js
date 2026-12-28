// POST /api/analytics-login — acceso al panel de analítica con la clave del administrador.
// La clave se compara con scrypt contra ANALYTICS_ADMIN_HASH (no se guarda en claro). Devuelve un
// token firmado de 4 h ligado al entorno. Fuerza bruta: 5 fallos por cliente y 20 fallos en total
// por instancia cada 15 min (429), retardo ante cada fallo. Un acierto no consume intentos.
import { sameOrigin, clientKey, loginGuard, verifyPassphrase, issueToken, adminMode, readJsonBody, hostOf } from "./_lib/analytics/security.js";

export const guard = loginGuard();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export default async function handler(req, res, { delayMs = 400, env = process.env } = {}) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  if (req.method !== "POST") { res.setHeader("Allow", "POST"); return res.status(405).json({ error: "Method not allowed" }); }
  if (!sameOrigin(req)) return res.status(403).json({ error: "Origen no permitido" });
  const mode = adminMode(env, hostOf(req));
  if (mode === "abierto-preview") return res.status(200).json({ modo: mode, token: null });
  if (mode === "sin-configurar") return res.status(503).json({ error: "Panel no configurado" });
  const key = clientKey(req);
  if (guard.blocked(key)) { res.setHeader("Retry-After", "900"); return res.status(429).json({ error: "Demasiados intentos. Espera 15 minutos." }); }
  const { body, error } = readJsonBody(req, 1024);
  if (error || !body || typeof body.clave !== "string") return res.status(400).json({ error: "Solicitud no válida" });
  if (!verifyPassphrase(body.clave, env.ANALYTICS_ADMIN_HASH)) {
    guard.fail(key);
    await sleep(delayMs + Math.floor(Math.random() * delayMs));
    return res.status(401).json({ error: "Clave incorrecta" });
  }
  guard.success(key);
  const t = issueToken(env.ANALYTICS_ADMIN_HASH, Date.now(), env);
  return res.status(200).json({ modo: mode, token: t.token, exp: t.exp });
}
