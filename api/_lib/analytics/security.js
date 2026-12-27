// Analítica comercial: protección de las API de registro y del panel administrativo.
//
// Registro (/api/track): solo mismo origen (Sec-Fetch-Site / Origin), tamaño y lote acotados,
// límite de frecuencia por cliente (huella efímera de la IP con sal aleatoria de la instancia, que
// nunca se guarda ni se registra) y filtro de robots declarados.
//
// Panel (/api/analytics-report): clave del administrador verificada con scrypt contra el hash
// ANALYTICS_ADMIN_HASH (el valor en claro no se guarda en ningún sitio) y token firmado (HMAC-SHA256)
// con caducidad absoluta de 4 h, ligado al entorno (un token de Preview no vale en producción) y
// revocado al cambiar la clave. Sin hash configurado, el panel queda CERRADO (503).
// Fuerza bruta: 5 fallos por cliente cada 15 min y 20 fallos en total por instancia cada 15 min
// (bloqueo temporal de la instancia), retardo ante cada fallo y scrypt (cada intento es costoso).
// Acceso sin clave: SOLO en Preview y solo si se cumplen todas las condiciones de previewOpenAllowed
// (variable explícita, entorno preview/desarrollo, destino no productivo, rama distinta de main y
// dominio que no es el de la tienda). En producción no existe ninguna vía sin clave.
import crypto from "node:crypto";

const SALT = crypto.randomBytes(16); // por instancia; no se persiste
export const TOKEN_TTL_MS = 4 * 3600_000;
export const CLOCK_SKEW_MS = 60_000;
// Dominios de la tienda en producción: en ellos el acceso sin clave es imposible.
export const PRODUCTION_HOSTS = ["tienditadecris.pe", "www.tienditadecris.pe"];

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

/** Control de fuerza bruta del inicio de sesión: solo cuentan los FALLOS. */
export function loginGuard({ perClient = 5, global = 20, windowMs = 15 * 60_000 } = {}) {
  const fails = new Map();
  let g = { start: 0, n: 0 };
  const cur = (key, now) => { const h = fails.get(key); return h && now - h.start < windowMs ? h : null; };
  return {
    blocked(key, now = Date.now()) {
      if (now - g.start < windowMs && g.n >= global) return "global";
      const h = cur(key, now);
      return h && h.n >= perClient ? "cliente" : null;
    },
    fail(key, now = Date.now()) {
      if (now - g.start >= windowMs) g = { start: now, n: 0 };
      g.n++;
      const h = cur(key, now) || { start: now, n: 0 };
      h.n++; fails.set(key, h);
      if (fails.size > 10_000) for (const [k, v] of fails) if (now - v.start >= windowMs) fails.delete(k);
    },
    success(key) { fails.delete(key); },
    reset() { fails.clear(); g = { start: 0, n: 0 }; },
  };
}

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

const envName = (env) => (["production", "preview", "development"].includes(env?.VERCEL_ENV) ? env.VERCEL_ENV : "development");
// La clave de firma depende del hash (cambiar la clave revoca todas las sesiones) y del entorno.
const signingKey = (stored, env) => crypto.createHash("sha256").update(`ltc-analitica-sesion:${envName(env)}:${stored}`).digest();

export function issueToken(stored, now = Date.now(), env = process.env) {
  const payload = Buffer.from(JSON.stringify({ iat: now, exp: now + TOKEN_TTL_MS, aud: "analitica", env: envName(env) })).toString("base64url");
  const sig = crypto.createHmac("sha256", signingKey(stored, env)).update(payload).digest("base64url");
  return { token: `${payload}.${sig}`, exp: now + TOKEN_TTL_MS };
}

export function verifyToken(token, stored, now = Date.now(), env = process.env) {
  if (!stored || typeof token !== "string" || token.length > 400) return false;
  const [payload, sig, extra] = token.split(".");
  if (!payload || !sig || extra !== undefined) return false;
  const want = crypto.createHmac("sha256", signingKey(stored, env)).update(payload).digest();
  let got;
  try { got = Buffer.from(sig, "base64url"); } catch { return false; }
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return false;
  try {
    const p = JSON.parse(Buffer.from(payload, "base64url").toString());
    return p.aud === "analitica" && p.env === envName(env) && Number.isFinite(p.iat) && Number.isFinite(p.exp)
      && p.iat <= now + CLOCK_SKEW_MS && p.exp - p.iat <= TOKEN_TTL_MS && now < p.exp;
  } catch { return false; }
}

export const hostOf = (req) => String(req?.headers?.["x-forwarded-host"] || req?.headers?.host || "").split(",")[0].trim().toLowerCase().replace(/:\d+$/, "");

/** Acceso sin clave: todas las condiciones a la vez (defensa en profundidad). */
export function previewOpenAllowed(env = process.env, host = "") {
  return env.ANALYTICS_PREVIEW_OPEN === "1"
    && (env.VERCEL_ENV === "preview" || env.VERCEL_ENV === "development")
    && env.VERCEL_TARGET_ENV !== "production"
    && env.VERCEL_GIT_COMMIT_REF !== "main"
    && !PRODUCTION_HOSTS.includes(host);
}

/** Modo de acceso al panel en este entorno (y para este dominio). */
export function adminMode(env = process.env, host = "") {
  if (previewOpenAllowed(env, host)) return "abierto-preview";
  return parseHash(env.ANALYTICS_ADMIN_HASH) ? "clave" : "sin-configurar";
}

/** Autoriza una petición al panel. Devuelve null si procede o { status, error }. */
export function authorizeAdmin(req, env = process.env, now = Date.now()) {
  const mode = adminMode(env, hostOf(req));
  if (mode === "abierto-preview") return null;
  if (mode === "sin-configurar") return { status: 503, error: "Panel no configurado" };
  const auth = String(req.headers?.authorization || "");
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  return verifyToken(token, env.ANALYTICS_ADMIN_HASH, now, env) ? null : { status: 401, error: "No autorizado" };
}

export function readJsonBody(req, maxBytes) {
  let b = req.body;
  if (b && typeof b === "object" && !Buffer.isBuffer(b)) return { body: b };
  if (Buffer.isBuffer(b)) b = b.toString("utf8");
  if (typeof b !== "string") return { error: "invalid" };
  if (Buffer.byteLength(b) > maxBytes) return { error: "too_large" };
  try { return { body: JSON.parse(b) }; } catch { return { error: "invalid_json" }; }
}
