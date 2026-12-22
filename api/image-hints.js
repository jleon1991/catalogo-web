// GET /api/image-hints — datos de encuadre automático de las fotos del catálogo.
// Se calcula como máximo una vez al día por región del CDN (no por visita) y el cliente
// funciona igual si no está disponible. Lee las miniaturas públicas de Odoo; no las modifica.
import sharp from "sharp";
import { loadCatalog } from "./_lib/catalog.js";
import { analyzePixels } from "./_lib/imagehints.js";
import { sendError } from "./_lib/safe.js";

const SAMPLE = 96;
const CONCURRENCY = 6;
const FETCH_TIMEOUT_MS = 6000;
const LOW_RES_PX = 400; // lado mayor de origen por debajo del cual se limita el zoom

async function analyzeOne(base, item) {
  const url = `${base}/product.template/${item.id}/image_512?unique=${item.v}`;
  const r = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), redirect: "error" });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const buf = Buffer.from(await r.arrayBuffer());
  const img = sharp(buf, { failOn: "none" });
  const meta = await img.metadata();
  const { data, info } = await img.flatten({ background: "#ffffff" }).removeAlpha()
    .resize(SAMPLE, SAMPLE, { fit: "fill" }).raw().toBuffer({ resolveWithObject: true });
  const a = analyzePixels(data, info.width, info.height);
  // Formato compacto: [versión, proporción, fondo, uniformidad, caja|0, baja resolución]
  return [item.v, Math.round((meta.width / meta.height) * 1000) / 1000, a.bg, a.uniform, a.box || 0, Math.max(meta.width, meta.height) < LOW_RES_PX ? 1 : 0];
}

export default async function handler(req, res) {
  try {
    const catalog = await loadCatalog();
    const queue = catalog.items.filter((i) => !i.ni);
    const hints = {};
    let failed = 0;
    await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
      while (queue.length) {
        const item = queue.shift();
        try { hints[item.id] = await analyzeOne(catalog.img, item); } catch { failed++; }
      }
    }));
    res.setHeader("Cache-Control", "public, max-age=0, s-maxage=86400, stale-while-revalidate=604800");
    return res.status(200).json({ v: 1, generatedAt: new Date().toISOString(), analyzed: Object.keys(hints).length, failed, hints });
  } catch (err) {
    return sendError(res, "/api/image-hints", err, 503);
  }
}
