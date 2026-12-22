// api/image.js — Proxy de imágenes de Odoo (usado por la vista de impresión / PDF).
// Seguridad: solo imágenes de productos del servidor Odoo configurado (ODOO_URL), por HTTPS,
// con modelo, campo y parámetros en lista blanca; sin redirecciones; límite de tamaño aplicado
// durante la descarga y tiempo límite; solo tipos de imagen rasterizados; errores sin caché.
const MAX_BYTES = 5 * 1024 * 1024;
const TIMEOUT_MS = 8000;
const ALLOWED_TYPES = /^image\/(webp|jpeg|png|gif|avif)$/i;
const ALLOWED_MODELS = new Set(["product.template", "product.product", "product.image"]);
const ALLOWED_FIELD = /^image_(128|256|512|1024|1920)$/;
const ID = /^\d{1,10}$/;
const DIM = /^\d{1,4}$/;
const UNIQUE = /^[A-Za-z0-9._-]{1,32}$/;

function reject(res, status, msg) {
  res.setHeader("Cache-Control", "no-store");
  return res.status(status).send(msg);
}

// Cada parámetro debe aparecer como máximo una vez y estar en la lista permitida.
function paramsOk(searchParams, allowed, required) {
  const seen = new Set();
  for (const [k, v] of searchParams) {
    if (seen.has(k) || !(k in allowed) || !allowed[k].test(v)) return false;
    seen.add(k);
  }
  return required.every((k) => seen.has(k));
}

export function isAllowedImageUrl(raw, odooUrl) {
  if (typeof raw !== "string" || !raw || raw.length > 2048) return false;
  let target, allowed;
  try { target = new URL(raw); allowed = new URL(odooUrl); } catch { return false; }
  if (allowed.protocol !== "https:" || target.protocol !== "https:") return false;
  if (target.hostname !== allowed.hostname || target.port !== allowed.port) return false;
  if (target.username || target.password || target.hash) return false;

  // Forma 1 (la que genera la app): /web/image?model=<modelo>&id=<n>&field=image_<tam>[&width&height&unique]
  if (target.pathname === "/web/image") {
    return paramsOk(
      target.searchParams,
      { model: { test: (v) => ALLOWED_MODELS.has(v) }, id: ID, field: ALLOWED_FIELD, width: DIM, height: DIM, unique: UNIQUE },
      ["model", "id", "field"],
    );
  }
  // Forma 2: /web/image/<modelo>/<id>/<campo>[?unique=...]
  const m = /^\/web\/image\/([a-z.]+)\/(\d{1,10})\/(image_\d+)$/.exec(target.pathname);
  if (!m || !ALLOWED_MODELS.has(m[1]) || !ALLOWED_FIELD.test(m[3])) return false;
  return paramsOk(target.searchParams, { unique: UNIQUE }, []);
}

// Lee el cuerpo deteniéndose en cuanto supera el límite (aunque no se declare Content-Length).
async function readLimited(response, max) {
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) { await reader.cancel().catch(() => {}); return null; }
    chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
  }
  return Buffer.concat(chunks, total);
}

export default async function handler(req, res) {
  const url = req.query.url;
  if (!url || typeof url !== "string") return reject(res, 400, "Missing url");
  if (!process.env.ODOO_URL) return reject(res, 500, "Proxy error");
  if (!isAllowedImageUrl(url, process.env.ODOO_URL)) return reject(res, 403, "Forbidden");

  try {
    const response = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        "User-Agent": "CatalogoWeb/1.0",
        "Accept": "image/avif,image/webp,image/png,image/jpeg,*/*;q=0.5",
      },
    });

    if (response.status >= 300 && response.status < 400) return reject(res, 502, "Upstream redirect");
    if (!response.ok) return reject(res, response.status === 404 ? 404 : 502, "Upstream error");

    const contentType = (response.headers.get("content-type") || "").split(";")[0].trim();
    if (!ALLOWED_TYPES.test(contentType)) return reject(res, 502, "Unsupported content");

    const declared = Number(response.headers.get("content-length") || 0);
    if (declared > MAX_BYTES) return reject(res, 502, "Too large");
    const buffer = await readLimited(response, MAX_BYTES);
    if (buffer === null) return reject(res, 502, "Too large");
    if (buffer.length === 0) return reject(res, 502, "Empty");

    res.setHeader("Content-Type", contentType);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
    res.setHeader("Cache-Control", "public, s-maxage=86400, stale-while-revalidate=604800");
    return res.status(200).send(buffer);
  } catch (error) {
    console.error("[/api/image] error:", error?.name || "Error");
    return reject(res, 502, "Proxy error");
  }
}
