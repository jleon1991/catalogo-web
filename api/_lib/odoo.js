// Cliente XML-RPC de Odoo para las funciones /api — SOLO LECTURA.
// - Serializa las llamadas dentro de cada instancia (Odoo rechaza llamadas concurrentes).
// - Reutiliza la sesión (uid) mientras la instancia está activa.
// - Tiempo límite por llamada y reintentos espaciados con variación aleatoria
//   (como máximo 2 reintentos, nunca en ráfaga).
import xmlrpc from "xmlrpc";

const CALL_TIMEOUT_MS = 12_000;
const UID_TTL_MS = 10 * 60_000;
const READ_METHODS = new Set(["search", "search_read", "search_count", "read", "read_group", "fields_get", "authenticate", "version"]);

let uidCache = null; // { key, uid, at }
let queue = Promise.resolve();

export function odooConfig(env = process.env) {
  const { ODOO_URL, ODOO_DB, ODOO_USER, ODOO_PASS } = env;
  if (!ODOO_URL || !ODOO_DB || !ODOO_USER || !ODOO_PASS) throw new Error("Missing Odoo env vars");
  return { url: ODOO_URL.replace(/\/+$/, ""), db: ODOO_DB, user: ODOO_USER, pass: ODOO_PASS };
}

function client(url, path) {
  const opts = { url: `${url}${path}` };
  return url.startsWith("https:") ? xmlrpc.createSecureClient(opts) : xmlrpc.createClient(opts);
}

function rawCall(c, method, params) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Odoo timeout")), CALL_TIMEOUT_MS);
    c.methodCall(method, params, (err, value) => {
      clearTimeout(timer);
      if (err) reject(err); else resolve(value);
    });
  });
}

// Errores transitorios: Odoo devolvió HTML (límite de concurrencia), red o tiempo límite.
export function isTransient(err) {
  const m = String(err?.message || err || "");
  return /Unknown XML-RPC tag|Odoo timeout|ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket hang up|ECONNREFUSED|Status code: (429|502|503|504)/i.test(m);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Odoo SaaS rechaza llamadas XML-RPC simultáneas de un mismo usuario: se reintenta con espera creciente.
async function withRetry(fn, { attempts = 5, baseMs = 400 } = {}) {
  let last;
  for (let i = 0; i < attempts; i++) {
    try { return await fn(); } catch (e) {
      last = e;
      if (!isTransient(e) || i === attempts - 1) throw e;
      await sleep(baseMs * (i + 1) + Math.floor(Math.random() * 400));
    }
  }
  throw last;
}

// Ejecuta fn en serie con el resto de llamadas de esta instancia.
function serial(fn) {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}

export async function getSession(cfg = odooConfig()) {
  const key = `${cfg.url}|${cfg.db}|${cfg.user}`;
  if (uidCache && uidCache.key === key && Date.now() - uidCache.at < UID_TTL_MS) return { cfg, uid: uidCache.uid };
  const uid = await serial(() => withRetry(() => rawCall(client(cfg.url, "/xmlrpc/2/common"), "authenticate", [cfg.db, cfg.user, cfg.pass, {}])));
  if (!uid) throw new Error("Odoo auth failed");
  uidCache = { key, uid, at: Date.now() };
  return { cfg, uid };
}

/** execute_kw de solo lectura. Rechaza cualquier método de escritura. */
export async function readKw(model, method, args = [], kwargs = {}) {
  if (!READ_METHODS.has(method)) throw new Error(`Método no permitido: ${method}`);
  const { cfg, uid } = await getSession();
  const obj = client(cfg.url, "/xmlrpc/2/object");
  try {
    return await serial(() => withRetry(() => rawCall(obj, "execute_kw", [cfg.db, uid, cfg.pass, model, method, args, kwargs])));
  } catch (e) {
    if (/AccessDenied|Access Denied|session/i.test(String(e?.message))) uidCache = null;
    throw e;
  }
}

export function _resetForTests() { uidCache = null; queue = Promise.resolve(); }
