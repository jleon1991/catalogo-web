// GET /api/stock?ids=12,34 — validación del carrito en el momento (sin caché).
// Devuelve precio vigente, estado comercial y las unidades que se pueden pedir de cada
// producto del carrito (tope MAX_ORDER_QTY). Solo se consulta lo que el cliente tiene en su carrito.
import { readCatalogSource, classifyTemplate, imageVersion, STATE, MAX_ORDER_QTY } from "./_lib/catalog.js";
import { sendError } from "./_lib/safe.js";

const MAX_IDS = 60;

export function parseIds(raw) {
  const s = Array.isArray(raw) ? raw.join(",") : String(raw || "");
  const ids = [...new Set(s.split(",").map((x) => Number.parseInt(x, 10)).filter((n) => Number.isInteger(n) && n > 0 && n < 2 ** 31))];
  return ids.length && ids.length <= MAX_IDS ? ids : null;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const ids = parseIds(req.query.ids);
  if (!ids) return res.status(400).json({ error: "Invalid ids" });
  try {
    const { websiteIds, templates, variants } = await readCatalogSource({ templateIds: ids });
    const byTmpl = new Map();
    for (const v of variants) {
      const tid = v.product_tmpl_id[0];
      if (!byTmpl.has(tid)) byTmpl.set(tid, []);
      byTmpl.get(tid).push(v);
    }
    const found = new Map(templates.map((t) => [t.id, t]));
    const items = ids.map((id) => {
      const t = found.get(id);
      if (!t) return { id, state: STATE.NOT_FOUND, available: false, stock: 0 };
      const c = classifyTemplate(t, byTmpl.get(id), { websiteIds });
      const ok = c.state === STATE.AVAILABLE;
      const out = {
        id,
        state: c.state,
        available: ok,
        name: String(t.name || "").replace(/\s+/g, " ").trim(),
        price: Math.round(Number(t.list_price) * 100) / 100,
        stock: ok ? Math.min(c.sellable, MAX_ORDER_QTY) : 0,
        v: imageVersion(t.write_date),
      };
      if (c.variants.length > 1) out.vars = c.variants.map((v) => ({ id: v.id, label: v.label, stock: ok ? Math.min(v.units, MAX_ORDER_QTY) : 0 }));
      return out;
    });
    return res.status(200).json({ checkedAt: new Date().toISOString(), items });
  } catch (err) {
    return sendError(res, "/api/stock", err, 503);
  }
}
