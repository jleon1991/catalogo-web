// api/products.js
import xmlrpc from "xmlrpc";
import { intParam, textParam, sendError } from "./_lib/safe.js";

function rpcCall(client, method, params) {
  return new Promise((resolve, reject) => {
    client.methodCall(method, params, (err, value) => {
      if (err) reject(err);
      else resolve(value);
    });
  });
}

export default async function handler(req, res) {
  try {
    const { ODOO_URL, ODOO_DB, ODOO_USER, ODOO_PASS } = process.env;
    if (!ODOO_URL || !ODOO_DB || !ODOO_USER || !ODOO_PASS) {
      return res.status(500).json({ error: "Missing Odoo env vars" });
    }

    const limit  = intParam(req.query.limit, { def: 60, min: 1, max: 120 });
    const offset = intParam(req.query.offset, { def: 0, min: 0, max: 100000 });
    const q      = textParam(req.query.q);
    const categId = intParam(req.query.categ_id, { def: null, min: 0, max: 2147483647 });

    const common = xmlrpc.createClient({ url: `${ODOO_URL}/xmlrpc/2/common` });
    const object = xmlrpc.createClient({ url: `${ODOO_URL}/xmlrpc/2/object` });

    const uid = await rpcCall(common, "authenticate", [ODOO_DB, ODOO_USER, ODOO_PASS, {}]);
    if (!uid) return res.status(401).json({ error: "Odoo auth failed" });

    const domain = [["website_published", "=", true]];
    if (q) domain.push(["name", "ilike", q]);
    if (Number.isInteger(categId) && categId > 0) domain.push(["categ_id", "=", categId]);

    const total = await rpcCall(object, "execute_kw", [
      ODOO_DB, uid, ODOO_PASS,
      "product.template", "search_count", [domain]
    ]);

    const ids = await rpcCall(object, "execute_kw", [
      ODOO_DB, uid, ODOO_PASS,
      "product.template", "search",
      [domain],
      { limit, offset, order: "id desc" }
    ]);

    // ⚠️ Solo campos estándar, CERO meta-campos:
    const fields = ["id", "name", "list_price", "categ_id"];
    const recs = await rpcCall(object, "execute_kw", [
      ODOO_DB, uid, ODOO_PASS,
      "product.template", "read", [ids, fields]
    ]);

    const WIDTH  = 600;
    const HEIGHT = 450;

    const products = recs.map((r) => {
      const imgUrl =
        `${ODOO_URL}/web/image?model=product.template&id=${r.id}` +
        `&field=image_1920&width=${WIDTH}&height=${HEIGHT}`;
      return {
        id: r.id,
        name: r.name,
        list_price: r.list_price,
        categ: Array.isArray(r.categ_id) && r.categ_id.length >= 2 ? r.categ_id[1] : "Otros",
        image: imgUrl,
      };
    });

    res.setHeader("Cache-Control", "s-maxage=900, stale-while-revalidate=86400");
    return res.status(200).json({ total, limit, offset, items: products });
  } catch (err) {
    return sendError(res, "/api/products", err);
  }
}
