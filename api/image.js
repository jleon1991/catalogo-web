// api/image.js — Proxy de imágenes de Odoo (usado por la vista de impresión / PDF).
// Seguridad: solo acepta imágenes del servidor Odoo configurado (ODOO_URL), ruta /web/image,
// sin redirecciones, con límite de tamaño y tiempo, y solo tipos de imagen rasterizados.
const MAX_BYTES = 5 * 1024 * 1024;
const TIMEOUT_MS = 8000;
const ALLOWED_TYPES = /^image\/(webp|jpeg|png|gif|avif)$/i;
const ALLOWED_MODELS = new Set(["product.template", "product.product", "product.image"]);

function reject(res, status, msg) {
  res.setHeader("Cache-Control", "no-store");
  return res.status(status).send(msg);
}

export function isAllowedImageUrl(raw, odooUrl) {
  if (typeof raw !== "string" || !raw || raw.length > 2048) return false;
  let target, allowed;
  try { target = new URL(raw); allowed = new URL(odooUrl); } catch { return false; }
  if (target.protocol !== allowed.protocol) return false;
  if (target.protocol !== "https:" && target.protocol !== "http:") return false;
  if (target.hostname !== allowed.hostname || target.port !== allowed.port) return false;
  if (target.username || target.password) return false;
  // Solo imágenes de productos: /web/image?model=<modelo>&... o /web/image/<modelo>/<id>/<campo>
  let model = null;
  if (target.pathname === "/web/image") model = target.searchParams.get("model");
  else if (target.pathname.startsWith("/web/image/")) model = target.pathname.split("/")[3] || "";
  return ALLOWED_MODELS.has(model);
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
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > MAX_BYTES) return reject(res, 502, "Too large");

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
