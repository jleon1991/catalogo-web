// Precios promocionales efectivos a partir de la tarifa del sitio web en Odoo (solo lectura).
//
// El catálogo mostraba `list_price`; Odoo cobra en el TPV y en su web el precio de la tarifa
// («Default», ligada al sitio). Este módulo lee las reglas de esa tarifa y reproduce el cálculo
// de Odoo para los tipos de regla que usa la tienda:
//   - aplicada a una variante (0_product_variant) o a una plantilla (1_product);
//   - «Descuento» (percentage) o «Precio fijo» (fixed);
//   - cantidad mínima ≤ 1; con fecha de inicio y de fin.
// Cualquier otra regla (por categoría, global, fórmula, cantidad mínima > 1) NO se interpreta:
// el producto afectado se publica sin promoción y queda contado en `stats.unsupported`, para no
// mostrar nunca un precio distinto del que cobraría Odoo.
//
// Las reglas se envían con sus fechas (ventanas) y el navegador decide en el momento si están
// vigentes: así el inicio y el fin de la campaña son exactos aunque el catálogo esté en caché.
// /api/stock calcula el precio efectivo en el servidor (hora real) para el pedido por WhatsApp.

import simulationRules from "./promo-simulation.js";

/** Redondeo a céntimos como Odoo (monedas con 2 decimales, mitad hacia arriba). */
export function round2(x) {
  return Math.round((Number(x) + Number.EPSILON) * 100) / 100;
}

/** Fecha de Odoo ("2027-01-04 05:00:00", UTC) → ISO "2027-01-04T05:00:00Z"; vacía → null. */
export function odooDateToIso(s) {
  if (!s) return null;
  const t = String(s).trim().replace(" ", "T");
  return /Z$|[+-]\d\d:\d\d$/.test(t) ? t : `${t}Z`;
}

const SUPPORTED_APPLIED = new Set(["0_product_variant", "1_product"]);
const SUPPORTED_COMPUTE = new Set(["percentage", "fixed"]);

/** Precio de una regla soportada sobre el precio de lista. */
export function rulePrice(listPrice, rule) {
  if (rule.compute_price === "fixed") return round2(rule.fixed_price);
  return round2(Number(listPrice) * (1 - Number(rule.percent_price) / 100));
}

const m2oId = (v) => (Array.isArray(v) ? v[0] : v || null);

/**
 * Ventanas promocionales de una plantilla (solo plantillas de una variante).
 * Devuelve { windows: [{s, e, p}], unsupported: bool }, ordenadas por prioridad de Odoo
 * (variante antes que plantilla; a igual nivel, la regla más reciente primero) y sin las vencidas.
 */
export function promoWindows(t, variants, rules, now = new Date()) {
  const vids = new Set((variants || []).filter((v) => v.active !== false).map((v) => v.id));
  const applicable = (rules || []).filter((r) => {
    if (r.applied_on === "0_product_variant") return vids.has(m2oId(r.product_id));
    if (r.applied_on === "1_product") return m2oId(r.product_tmpl_id) === t.id;
    if (r.applied_on === "2_product_category") return (t.categ_id && m2oId(r.categ_id) === m2oId(t.categ_id));
    return r.applied_on === "3_global";
  });
  if (!applicable.length) return { windows: [], unsupported: false };
  const unsupported = vids.size !== 1 || applicable.some((r) =>
    !SUPPORTED_APPLIED.has(r.applied_on) || !SUPPORTED_COMPUTE.has(r.compute_price) || Number(r.min_quantity) > 1);
  if (unsupported) return { windows: [], unsupported: true };
  const rank = (r) => (r.applied_on === "0_product_variant" ? 0 : 1);
  const nowMs = now.getTime();
  const windows = applicable
    .slice()
    .sort((a, b) => rank(a) - rank(b) || b.id - a.id)
    .map((r) => ({ s: odooDateToIso(r.date_start), e: odooDateToIso(r.date_end), p: rulePrice(t.list_price, r) }))
    .filter((w) => !w.e || Date.parse(w.e) >= nowMs);
  return { windows, unsupported: false };
}

/** Ventana vigente en `at` (la primera por prioridad), o null. Inclusiva en ambos extremos, como Odoo. */
export function activeWindow(windows, at = new Date()) {
  const ms = at.getTime();
  for (const w of windows || []) {
    if (w.s && Date.parse(w.s) > ms) continue;
    if (w.e && Date.parse(w.e) < ms) continue;
    return w;
  }
  return null;
}

/** Precio efectivo en `at` y precio habitual. */
export function effectivePrice(listPrice, windows, at = new Date()) {
  const regular = round2(listPrice);
  const w = activeWindow(windows, at);
  return { price: w ? w.p : regular, regular, until: w?.e || null, promo: !!w && w.p < regular };
}

/* ---------------- lectura de Odoo ---------------- */

/** Simulación de reglas: solo fuera de producción y con PROMO_SIMULATION=1. */
export function simulationEnabled(env = process.env) {
  return env.PROMO_SIMULATION === "1" && env.VERCEL_ENV !== "production";
}

/**
 * Lee las reglas de la tarifa del sitio web.
 * Tarifa: ODOO_PRICELIST_ID o, si no, la tarifa activa ligada a uno de los sitios web
 * (si hay más de una o ninguna, no se aplican promociones y se informa).
 */
export async function readPricing(readKw, websiteIds, env = process.env) {
  if (simulationEnabled(env)) {
    return { pricelistId: "simulacion", rules: simulationRules, ribbon: "REMATE", simulated: true };
  }
  const configured = Number(env.ODOO_PRICELIST_ID) || null;
  let pricelistId = configured;
  if (!pricelistId) {
    const pls = await readKw("product.pricelist", "search_read", [[["website_id", "in", websiteIds || []]]], { fields: ["id"] });
    if (pls.length !== 1) return { pricelistId: null, rules: [], ribbon: null, problem: `tarifas del sitio: ${pls.length}` };
    pricelistId = pls[0].id;
  }
  const rules = await readKw("product.pricelist.item", "search_read", [[["pricelist_id", "=", pricelistId]]], {
    fields: ["applied_on", "product_id", "product_tmpl_id", "categ_id", "compute_price", "percent_price", "fixed_price", "min_quantity", "date_start", "date_end"],
  });
  // Etiqueta: la cinta de Odoo que se asigna sola a los productos en oferta (p. ej. «REMATE»).
  const ribbons = await readKw("product.ribbon", "search_read", [[["assign", "=", "sale"]]], { fields: ["name"], order: "sequence asc, id asc" }).catch(() => []);
  const ribbon = ribbons[0] ? String(ribbons[0].name || "").replace(/<[^>]*>/g, "").trim().slice(0, 24) || null : null;
  return { pricelistId, rules, ribbon, simulated: false };
}
