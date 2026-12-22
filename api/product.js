// GET /api/product?id=123 — detalle bajo demanda: descripción comercial (texto seguro),
// galería y estado de disponibilidad (sin cantidades). Solo productos publicados.
import { readKw } from "./_lib/odoo.js";
import { readCatalogSource, classifyTemplate, imageVersion, STATE } from "./_lib/catalog.js";
import { htmlToBlocks } from "./_lib/html.js";
import { intParam, sendError } from "./_lib/safe.js";

export default async function handler(req, res) {
  const id = intParam(req.query.id, { def: null, min: 1, max: 2147483646 });
  if (!id) { res.setHeader("Cache-Control", "no-store"); return res.status(400).json({ error: "Invalid id" }); }
  try {
    const { websiteIds, templates, variants } = await readCatalogSource({ templateIds: [id] });
    const t = templates[0];
    const c = t ? classifyTemplate(t, variants, { websiteIds }) : null;
    const visible = c && ![STATE.ARCHIVED, STATE.UNPUBLISHED, STATE.NOT_SALE, STATE.OTHER_SITE].includes(c.state);
    if (!visible) { res.setHeader("Cache-Control", "public, s-maxage=60"); return res.status(404).json({ error: "Not found" }); }
    const [extra] = await readKw("product.template", "read", [[id], ["description_ecommerce"]]);
    const available = c.state === STATE.AVAILABLE;
    const body = {
      id,
      name: String(t.name || "").replace(/\s+/g, " ").trim(),
      price: Math.round(Number(t.list_price) * 100) / 100,
      available,
      v: imageVersion(t.write_date),
      gallery: (t.product_template_image_ids || []).slice(0, 8),
      description: htmlToBlocks(extra?.description_ecommerce || ""),
    };
    if (t.default_code) body.code = String(t.default_code).trim();
    if (c.variants.length > 1) body.vars = c.variants.map((v) => ({ id: v.id, label: v.label, a: available && v.units > 0 ? 1 : 0 }));
    res.setHeader("Cache-Control", "public, max-age=0, s-maxage=60, stale-while-revalidate=60");
    return res.status(200).json(body);
  } catch (err) {
    return sendError(res, "/api/product", err, 503);
  }
}
