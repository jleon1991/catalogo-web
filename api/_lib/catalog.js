// Catálogo público v2 — reglas de negocio (funciones puras) + lectura de Odoo.
//
// Regla de visibilidad (aprobada): un producto se muestra solo si está activo, habilitado
// para venta, publicado en el sitio web, con seguimiento de inventario y con stock LIBRE
// (free_qty: físico − reservado) de al menos 1 unidad en la ubicación de existencias del
// almacén autorizado. No se usa el stock proyectado ni las recepciones futuras.
// La respuesta pública no incluye costos ni datos internos. Cantidades: solo las unidades
// vendibles de los productos con promoción vigente o programada (aviso «Quedan N unidades»).
import { readKw, odooConfig } from "./odoo.js";
import { promoWindows, readPricing } from "./pricing.js";

export const CATALOG_TTL_S = 60;     // vigencia en el CDN
export const CATALOG_SWR_S = 600;    // hasta 10 min sirviendo la última copia válida mientras se renueva en segundo plano
// Antigüedad máxima prevista de lo que ve el cliente: TTL + SWR = 11 min (el navegador aplica el mismo límite).
export const CATALOG_MAX_AGE_S = CATALOG_TTL_S + CATALOG_SWR_S;
export const MAX_ORDER_QTY = 99;

export const STATE = {
  AVAILABLE: "disponible",
  OUT: "agotado",
  NEGATIVE: "negativo",
  RESERVED: "reservado",
  UNTRACKED: "sin_seguimiento",
  UNPUBLISHED: "no_publicado",
  ARCHIVED: "archivado",
  NOT_SALE: "no_venta",
  OTHER_SITE: "otro_sitio",
  NO_VARIANTS: "sin_variantes",
  NOT_FOUND: "no_encontrado",
};

/** Almacén autorizado: el configurado (ODOO_WAREHOUSE_ID) o el único almacén activo. */
export function resolveWarehouse(warehouses, configuredId) {
  const active = (warehouses || []).filter((w) => w.active !== false);
  if (configuredId) {
    const w = active.find((x) => x.id === Number(configuredId));
    if (!w) throw new Error("Configured warehouse not found");
    return w;
  }
  if (active.length !== 1) throw new Error(`Ambiguous warehouse (${active.length} active)`);
  return active[0];
}

/** Unidades vendibles de una variante: parte entera del stock libre, nunca negativa. */
export function sellableUnits(variant) {
  const free = Number(variant?.free_qty);
  return Number.isFinite(free) ? Math.max(0, Math.floor(free + 1e-9)) : 0;
}

/**
 * Clasifica una plantilla con sus variantes.
 * Devuelve { state, sellable, variants: [{id, label, units}] }.
 */
export function classifyTemplate(t, variants, { websiteIds = [] } = {}) {
  const active = (variants || []).filter((v) => v.active !== false);
  const vs = active.map((v) => ({ id: v.id, label: variantLabel(v, t), units: sellableUnits(v), onhand: Number(v.qty_available) || 0 }));
  const sellable = vs.reduce((a, v) => a + v.units, 0);
  let state;
  if (t.active === false) state = STATE.ARCHIVED;
  else if (!t.website_published) state = STATE.UNPUBLISHED;
  else if (!t.sale_ok) state = STATE.NOT_SALE;
  else if (t.website_id && websiteIds.length && !websiteIds.includes(t.website_id[0] ?? t.website_id)) state = STATE.OTHER_SITE;
  else if (t.type !== "consu" || !t.is_storable) state = STATE.UNTRACKED;
  else if (!vs.length) state = STATE.NO_VARIANTS;
  else if (sellable > 0) state = STATE.AVAILABLE;
  else if (vs.some((v) => v.onhand < 0)) state = STATE.NEGATIVE;
  else if (vs.some((v) => v.onhand > 0)) state = STATE.RESERVED;
  else state = STATE.OUT;
  return { state, sellable, variants: vs };
}

/** Etiqueta de la variante: atributos entre paréntesis de display_name ("Producto (Rosado)" → "Rosado"). */
export function variantLabel(v, t) {
  const dn = String(v?.display_name || "").trim();
  const m = /\(([^()]+)\)\s*$/.exec(dn);
  if (m) return m[1].trim();
  return dn && t?.name && dn !== t.name ? dn.replace(t.name, "").trim() || dn : "";
}

/** Versión de imagen a partir de write_date ("2026-12-01 01:53:07" → "20261201015307"). */
export const imageVersion = (writeDate) => String(writeDate || "").replace(/\D/g, "").slice(0, 14) || "0";

const cleanName = (s) => String(s || "").replace(/\s+/g, " ").trim();

/**
 * Construye la respuesta pública a partir de los registros leídos de Odoo.
 * Solo incluye productos disponibles; `stats` resume los excluidos (sin identificar costos ni cantidades).
 */
export function buildCatalogPayload({ templates, variants, categories, odooOrigin, descIds = [], noImageIds = [], websiteIds = [], pricing = null, now = new Date() }) {
  const byTmpl = new Map();
  for (const v of variants || []) {
    const tid = Array.isArray(v.product_tmpl_id) ? v.product_tmpl_id[0] : v.product_tmpl_id;
    if (!byTmpl.has(tid)) byTmpl.set(tid, []);
    byTmpl.get(tid).push(v);
  }
  const catOrder = new Map((categories || []).map((c, i) => [c.id, i]));
  const desc = new Set(descIds), noImg = new Set(noImageIds);
  const stats = {};
  const items = [];
  for (const t of templates || []) {
    const c = classifyTemplate(t, byTmpl.get(t.id), { websiteIds });
    stats[c.state] = (stats[c.state] || 0) + 1;
    if (c.state !== STATE.AVAILABLE) continue;
    const cats = (t.public_categ_ids || []).filter((id) => catOrder.has(id)).sort((a, b) => catOrder.get(a) - catOrder.get(b));
    const item = {
      id: t.id,
      name: cleanName(t.name),
      price: Math.round(Number(t.list_price) * 100) / 100,
      cat: cats[0] ?? null,
      created: String(t.create_date || "").slice(0, 10),
      seq: Number(t.website_sequence) || 0,
      v: imageVersion(t.write_date),
    };
    if (t.default_code) item.code = cleanName(t.default_code);
    if (t.product_template_image_ids?.length) item.g = t.product_template_image_ids.slice(0, 8);
    if (desc.has(t.id)) item.d = 1;
    if (noImg.has(t.id)) item.ni = 1;
    if (c.variants.length > 1) item.vars = c.variants.map((v) => ({ id: v.id, label: v.label, a: v.units > 0 ? 1 : 0 }));
    if (pricing) {
      const pw = promoWindows(t, byTmpl.get(t.id), pricing.rules, now);
      if (pw.unsupported) stats.unsupported = (stats.unsupported || 0) + 1;
      if (pw.windows.length) {
        item.pr = pw.windows;
        item.st = Math.min(c.sellable, MAX_ORDER_QTY);
      }
    }
    items.push(item);
  }
  const counts = new Map();
  for (const it of items) counts.set(it.cat, (counts.get(it.cat) || 0) + 1);
  const cats = (categories || []).map((c) => {
    const first = items.filter((i) => i.cat === c.id).sort((a, b) => a.seq - b.seq || b.id - a.id)[0];
    return { id: c.id, name: cleanName(c.name), count: counts.get(c.id) || 0, cover: first ? first.id : null };
  });
  return {
    v: 2,
    generatedAt: now.toISOString(),
    syncedAt: now.toISOString(), // última sincronización correcta con Odoo (base de la antigüedad del catálogo)
    ttl: CATALOG_TTL_S,
    maxAge: CATALOG_MAX_AGE_S,
    img: `${odooOrigin}/web/image`,
    total: items.length,
    categories: cats,
    uncategorized: counts.get(null) || 0,
    items,
    promo: pricing ? { label: pricing.ribbon || null, sim: pricing.simulated ? 1 : undefined, tz: "America/Lima" } : undefined,
    stats,
  };
}

/** Lee de Odoo (solo lectura) lo necesario para el catálogo y la validación de stock. */
// Configuración (almacén y sitios web) en memoria por instancia: cambia muy rara vez.
// El stock y los precios NUNCA se guardan en memoria: se leen en cada llamada.
const CONFIG_TTL_MS = 5 * 60_000;
let configCache = null;
async function readStoreConfig() {
  if (configCache && Date.now() - configCache.at < CONFIG_TTL_MS) return configCache;
  const warehouses = await readKw("stock.warehouse", "search_read", [[]], { fields: ["name", "lot_stock_id", "active"] });
  const wh = resolveWarehouse(warehouses, process.env.ODOO_WAREHOUSE_ID);
  const websites = await readKw("website", "search_read", [[]], { fields: ["id"] }).catch(() => []);
  configCache = { at: Date.now(), wh, websiteIds: websites.map((w) => w.id) };
  return configCache;
}
export function _resetConfigCacheForTests() { configCache = null; }

export async function readCatalogSource({ templateIds = null } = {}) {
  const cfg = odooConfig();
  const { wh, websiteIds } = await readStoreConfig();
  // Catálogo: solo publicados y vendibles. Validación del carrito: los ids pedidos en cualquier
  // estado (incluidos archivados), para poder explicar por qué un producto ya no está disponible.
  const domain = templateIds
    ? [["id", "in", templateIds]]
    : [["website_published", "=", true], ["sale_ok", "=", true]];
  const templates = await readKw("product.template", "search_read", [domain], {
    fields: ["name", "list_price", "active", "sale_ok", "website_published", "website_id", "type", "is_storable", "public_categ_ids", "categ_id", "create_date", "write_date", "website_sequence", "default_code", "product_template_image_ids"],
    order: "website_sequence asc, id desc",
    context: templateIds ? { active_test: false } : {},
  });
  const ids = templates.map((t) => t.id);
  const variants = ids.length ? await readKw("product.product", "search_read", [[["product_tmpl_id", "in", ids]]], {
    fields: ["product_tmpl_id", "active", "free_qty", "qty_available", "display_name"],
    context: { location: wh.lot_stock_id[0], active_test: false },
  }) : [];
  const pricing = await readPricing(readKw, websiteIds);
  return { cfg, wh, websiteIds, templates, variants, pricing };
}

export async function loadCatalog() {
  const { cfg, websiteIds, templates, variants, pricing } = await readCatalogSource();
  const categories = await readKw("product.public.category", "search_read", [[]], { fields: ["name", "sequence"], order: "sequence asc, name asc" });
  const ids = templates.map((t) => t.id);
  const descIds = ids.length ? await readKw("product.template", "search", [[["id", "in", ids], ["description_ecommerce", "!=", false]]]) : [];
  const noImageIds = ids.length ? await readKw("product.template", "search", [[["id", "in", ids], ["image_1920", "=", false]]]) : [];
  return buildCatalogPayload({ templates, variants, categories, odooOrigin: new URL(cfg.url).origin, descIds, noImageIds, websiteIds, pricing });
}

/**
 * Lectura completa para el catálogo persistente, con controles de completitud (solo lectura:
 * search_count, search_read, search). El recuento de control permite distinguir un catálogo
 * legítimamente vacío de una respuesta vacía o cortada por un fallo.
 */
export async function readCatalogChecked() {
  const expectedTemplates = await readKw("product.template", "search_count", [[["website_published", "=", true], ["sale_ok", "=", true]]]);
  const { cfg, websiteIds, templates, variants, pricing } = await readCatalogSource();
  const categories = await readKw("product.public.category", "search_read", [[]], { fields: ["name", "sequence"], order: "sequence asc, name asc" });
  const ids = templates.map((t) => t.id);
  const descIds = ids.length ? await readKw("product.template", "search", [[["id", "in", ids], ["description_ecommerce", "!=", false]]]) : [];
  const noImageIds = ids.length ? await readKw("product.template", "search", [[["id", "in", ids], ["image_1920", "=", false]]]) : [];
  const withVariants = new Set((variants || []).map((v) => (Array.isArray(v.product_tmpl_id) ? v.product_tmpl_id[0] : v.product_tmpl_id)));
  const payload = buildCatalogPayload({ templates, variants, categories, odooOrigin: new URL(cfg.url).origin, descIds, noImageIds, websiteIds, pricing });
  return { payload, expectedTemplates, templatesRead: templates.length, templatesWithoutVariants: ids.filter((id) => !withVariants.has(id)).length, categoriesRead: Array.isArray(categories) };
}
