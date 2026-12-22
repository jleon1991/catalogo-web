// GET /api/catalog — catálogo público completo (solo productos con stock libre verificado).
// Una sola solicitud reemplaza la paginación y la búsqueda remota: el navegador busca y filtra
// localmente, sin llamadas a Odoo por cada letra. Caché en el CDN de Vercel (ver CATALOG_TTL_S).
import { loadCatalog, CATALOG_TTL_S, CATALOG_SWR_S } from "./_lib/catalog.js";
import { sendError } from "./_lib/safe.js";

export default async function handler(req, res) {
  if (req.method && req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("Allow", "GET, HEAD");
    return res.status(405).json({ error: "Method not allowed" });
  }
  try {
    const payload = await loadCatalog();
    delete payload.stats; // los recuentos internos por estado no se publican
    res.setHeader("Cache-Control", `public, max-age=0, s-maxage=${CATALOG_TTL_S}, stale-while-revalidate=${CATALOG_SWR_S}`);
    res.setHeader("X-Catalog-Generated", payload.generatedAt);
    return res.status(200).json(payload);
  } catch (err) {
    // Sin datos verificables no se muestra nada como disponible.
    return sendError(res, "/api/catalog", err, 503);
  }
}
