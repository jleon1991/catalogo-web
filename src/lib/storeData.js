// Selecciones comerciales a partir de datos reales de Odoo (sin popularidad ni precios rebajados inventados).
import { sortProducts } from "./search.js";
import { effectivePriceOf, formatSoles, priceInfo } from "./pricing.js";

export const NEW_DAYS = 30;          // "Nuevo": alta en Odoo en los últimos 30 días
export const HOME_LIMIT = 10;
export const GIFT_MIN_PRICE = 30;
export const BUDGET_MAX = 50;

export const imgBase = (data, id) => `${data.img}/product.template/${id}/image`;
export const galleryBase = (data, imageId) => `${data.img}/product.image/${imageId}/image`;

/** Hora local (HH:MM) de la última sincronización del catálogo con Odoo. */
export function formatSyncTime(ms) {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("es-PE", { hour: "2-digit", minute: "2-digit" });
}

export function isNew(p, generatedAt) {
  if (!p.created) return false;
  const ref = generatedAt ? new Date(generatedAt) : new Date();
  return (ref - new Date(`${p.created}T00:00:00Z`)) / 86_400_000 <= NEW_DAYS;
}

/** Ideas para regalo: selección estable repartida entre categorías (desde S/ 30), sin aleatoriedad. */
export function giftSelection(items, categories, at) {
  const byNewest = sortProducts(items.filter((p) => effectivePriceOf(p, at) >= GIFT_MIN_PRICE), "newest");
  const pools = categories.filter((c) => c.count > 0).map((c) => byNewest.filter((p) => p.cat === c.id));
  const out = [];
  for (let i = 0; out.length < byNewest.length && i < byNewest.length; i++) {
    let added = false;
    for (const pool of pools) if (pool[i]) { out.push(pool[i]); added = true; }
    if (!added) break;
  }
  return out;
}

/**
 * Ofertas y remates: productos disponibles con una promoción de Odoo VIGENTE en `at` (precio de
 * la tarifa por debajo del habitual). Sin promociones vigentes devuelve [] y la sección no se
 * muestra. Orden: mayor descuento real, luego menos unidades disponibles y luego el orden de la tienda.
 */
export function offerItems(items, at) {
  const out = [];
  for (const p of items || []) {
    if (Number.isInteger(p.st) && p.st <= 0) continue; // agotado (el catálogo ya los excluye)
    const pi = priceInfo(p, at);
    if (pi.promo) out.push({ p, pct: pi.discountPct, st: Number.isInteger(p.st) ? p.st : Infinity });
  }
  out.sort((a, b) => b.pct - a.pct || a.st - b.st || (a.p.seq ?? 0) - (b.p.seq ?? 0) || b.p.id - a.p.id);
  return out.map((x) => x.p);
}

export const SECTION_INFO = {
  ofertas: { title: "Ofertas y remates", subtitle: "Precios rebajados por tiempo limitado, hasta agotar stock.", sort: "" },
  novedades: { title: "Novedades", subtitle: "Lo último que llegó a la tienda.", sort: "newest" },
  destacados: { title: "Destacados", subtitle: "Selección de la tienda, en el orden de la tienda Odoo.", sort: "featured" },
  regalo: { title: "Ideas para regalar", subtitle: "Opciones de distintas categorías, desde S/ 30.", sort: "" },
  hasta50: { title: "Hasta S/ 50", subtitle: "Productos a precios accesibles.", sort: "price_asc" },
};

/** Productos de una sección en el instante `at` (por defecto, ahora; en simulación, la hora simulada). */
export function sectionItems(section, data, at) {
  const items = data.items;
  switch (section) {
    case "ofertas": return offerItems(items, at);
    case "novedades": return sortProducts(items, "newest");
    case "destacados": return sortProducts(items, "featured");
    case "regalo": return giftSelection(items, data.categories, at);
    case "hasta50": return sortProducts(items.filter((p) => effectivePriceOf(p, at) <= BUDGET_MAX), "featured");
    default: return items;
  }
}

export function formatPrice(n) {
  return formatSoles(n);
}

/** Producto del catálogo → línea de carrito (formato compatible con v1.1). */
export function toCartProduct(p, data, category, variant = null) {
  // Precio efectivo (promoción vigente incluida): el mismo que confirma /api/stock y cobra Odoo.
  const out = { id: p.id, name: p.name, list_price: priceInfo(p).price, image: `${imgBase(data, p.id)}_256?unique=${p.v}`, categ: category?.name || "" };
  // Productos en promoción: el catálogo informa sus unidades vendibles (`st`); el contador se
  // detiene ahí desde el primer momento (luego /api/stock confirma el dato en vivo).
  if (!variant && Number.isInteger(p.st) && p.st > 0) out.stock = p.st;
  if (variant) { out.variantId = variant.id; out.variantLabel = variant.label; }
  return out;
}
