// Analítica comercial: protección de las API de registro y del panel administrativo.
//
// Registro (/api/track): solo mismo origen (Sec-Fetch-Site / Origin), tamaño y lote acotados,
// límite de frecuencia por cliente (huella efímera de la IP con sal aleatoria de la instancia, que
// nunca se guarda ni se registra) y filtro de robots declarados.
//
// Panel (/api/analytics-report): clave del administrador verificada con scrypt contra el hash
// ANALYTICS_ADMIN_HASH (el valor en claro no se guarda en ningún sitio) y token firmado (HMAC-SHA256)
// con caducidad de 8 h. Sin hash configurado en producción, el panel queda CERRADO (503).
// En Preview, ANALYTICS_PREVIEW_OPEN=1 permite abrir el panel sin clave porque el despliegue ya
// exige iniciar sesión en Vercel; en producción esa variable se ignora siempre.
import crypto from "node:crypto";

const SALT = crypto.randomBytes(16); // por instancia; no se persiste
export const TOKEN_TTL_MS = 8 * 3600_000;

export function clientKey(req) {
  const xf = String(req.headers?.["x-forwarded-for"] || "").split(",")[0].trim();
  const ip = xf || req.headers?.["x-real-ip"] || req.socket?.remoteAddress || "?";
  return crypto.createHmac("sha256", SALT).update(String(ip)).digest("base64url").slice(0, 16);
}

/** Petición del propio sitio: Sec-Fetch-Site same-origin o, si no existe, Origin igual al host. */
export function sameOrigin(req) {
  const h = req.headers || {};
  const sfs = h["sec-fetch-site"];
  if (sfs) return sfs === "same-origin";
  const origin = h.origin;
  if (!origin) return false;
  const host = String(h["x-forwarded-host"] || h.host || "").split(",")[0].trim().toLowerCase();
  try { return new URL(origin).host.toLowerCase() === host; } catch { return false; }
}

const BOT_RE = /bot|crawl|spider|slurp|facebookexternalhit|whatsapp|telegram|preview|monitor|curl|wget|python-requests|axios|node-fetch|go-http/i;
export const isBot = (req) => BOT_RE.test(String(req.headers?.["user-agent"] || ""));

/** Límite de frecuencia en memoria (ventana deslizante simple por clave). */
export function rateLimiter({ max, windowMs }) {
  const hits = new Map();
  return {
    allow(key, now = Date.now()) {
      let h = hits.get(key);
      if (!h || now - h.start >= windowMs) { h = { start: now, n: 0 }; hits.set(key, h); }
      h.n++;
      if (hits.size > 10_000) for (const [k, v] of hits) if (now - v.start >= windowMs) hits.delete(k);
      return h.n <= max;
    },
    reset() { hits.clear(); },
  };
}

// ── Clave del administrador
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 32 };

/** Genera el hash de una clave (lo usa el script local de configuración, no la web). */
export function hashPassphrase(pass, salt = crypto.randomBytes(16)) {
  const h = crypto.scryptSync(String(pass).normalize("NFKC"), salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return `scrypt:${SCRYPT.N}:${SCRYPT.r}:${SCRYPT.p}:${salt.toString("base64url")}:${h.toString("base64url")}`;
}

export function parseHash(stored) {
  const m = /^scrypt:(\d+):(\d+):(\d+):([A-Za-z0-9_-]{16,}):([A-Za-z0-9_-]{32,})$/.exec(String(stored || ""));
  if (!m) return null;
  const [, N, r, p, salt, hash] = m;
  if (Number(N) < 16384 || Number(N) > 1 << 20) return null;
  return { N: Number(N), r: Number(r), p: Number(p), salt: Buffer.from(salt, "base64url"), hash: Buffer.from(hash, "base64url") };
}

export function verifyPassphrase(pass, stored) {
  const h = parseHash(stored);
  if (!h || typeof pass !== "string" || pass.length < 1 || pass.length > 200) return false;
  const got = crypto.scryptSync(pass.normalize("NFKC"), h.salt, h.hash.length, { N: h.N, r: h.r, p: h.p, maxmem: 256 * h.N * h.r });
  return got.length === h.hash.length && crypto.timingSafeEqual(got, h.hash);
}

const signingKey = (stored) => crypto.createHash("sha256").update(`ltc-analitica-sesion:${stored}`).digest();

export function issueToken(stored, now = Date.now()) {
  const payload = Buffer.from(JSON.stringify({ iat: now, exp: now + TOKEN_TTL_MS, aud: "analitica" })).toString("base64url");
  const sig = crypto.createHmac("sha256", signingKey(stored)).update(payload).digest("base64url");
  return { token: `${payload}.${sig}`, exp: now + TOKEN_TTL_MS };
}

export function verifyToken(token, stored, now = Date.now()) {
  if (!stored || typeof token !== "string" || token.length > 400) return false;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return false;
  const want = crypto.createHmac("sha256", signingKey(stored)).update(payload).digest();
  let got;
  try { got = Buffer.from(sig, "base64url"); } catch { return false; }
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return false;
  try {
    const p = JSON.parse(Buffer.from(payload, "base64url").toString());
    return p.aud === "analitica" && Number.isFinite(p.exp) && now < p.exp;
  } catch { return false; }
}

/** Modo de acceso al panel en este entorno. */
export function adminMode(env = process.env) {
  if (env.VERCEL_ENV !== "production" && env.ANALYTICS_PREVIEW_OPEN === "1" && (env.VERCEL_ENV === "preview" || env.VERCEL_ENV === "development")) return "abierto-preview";
  return parseHash(env.ANALYTICS_ADMIN_HASH) ? "clave" : "sin-configurar";
}

/** Autoriza una petición al panel. Devuelve null si procede o { status, error }. */
export function authorizeAdmin(req, env = process.env, now = Date.now()) {
  const mode = adminMode(env);
  if (mode === "abierto-preview") return null;
  if (mode === "sin-configurar") return { status: 503, error: "Panel no configurado" };
  const auth = String(req.headers?.authorization || "");
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  return verifyToken(token, env.ANALYTICS_ADMIN_HASH, now) ? null : { status: 401, error: "No autorizado" };
}

export function readJsonBody(req, maxBytes) {
  let b = req.body;
  if (b && typeof b === "object" && !Buffer.isBuffer(b)) return { body: b };
  if (Buffer.isBuffer(b)) b = b.toString("utf8");
  if (typeof b !== "string") return { error: "invalid" };
  if (Buffer.byteLength(b) > maxBytes) return { error: "too_large" };
  try { return { body: JSON.parse(b) }; } catch { return { error: "invalid_json" }; }
}
