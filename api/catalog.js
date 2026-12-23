// GET /api/catalog — catálogo público completo (solo productos con stock libre verificado).
// Una sola solicitud reemplaza la paginación y la búsqueda remota: el navegador busca y filtra
// localmente, sin llamadas a Odoo por cada letra.
//
// Caché en el CDN de Vercel: 60 s fresco + hasta 600 s sirviendo la última copia válida mientras
// se renueva en segundo plano (stale-while-revalidate). Los errores y los catálogos vacíos se
// responden con no-store: nunca reemplazan en el CDN a la última copia válida.
import { loadCatalog, CATALOG_TTL_S, CATALOG_SWR_S } from "./_lib/catalog.js";
import { sendError } from "./_lib/safe.js";

export default async function handler(req, res) {
  if (req.method && req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("Allow", "GET, HEAD");
    return res.status(405).json({ error: "Method not allowed" });
  }
  const t0 = performance.now();
  try {
    const payload = await loadCatalog();
    delete payload.stats; // los recuentos internos por estado no se publican
    // Un catálogo sin productos indica una lectura incompleta: no se publica ni se almacena.
    if (!Array.isArray(payload.items) || payload.items.length === 0) throw new Error("Catálogo vacío");
    res.setHeader("Cache-Control", `public, max-age=0, s-maxage=${CATALOG_TTL_S}, stale-while-revalidate=${CATALOG_SWR_S}`);
    res.setHeader("X-Catalog-Synced", payload.syncedAt);
    res.setHeader("Server-Timing", `odoo;dur=${Math.round(performance.now() - t0)}`);
    return res.status(200).json(payload);
  } catch (err) {
    // Sin datos verificables no se muestra nada como disponible (503 no-store, ver sendError).
    return sendError(res, "/api/catalog", err, 503);
  }
}
