// Lógica pura del carrito (sin React): reducer, cálculos y mensaje de WhatsApp.
import { buildWhatsAppUrl, cleanText, sanitizeWhatsAppText, waBold } from "../lib/whatsapp.js";
import { formatSoles } from "../lib/pricing.js";

export const CART_STORAGE_KEY = "ltc_cart_v1";
export const MAX_QTY_PER_ITEM = 99;
// Por encima de esta longitud de URL, wa.me puede fallar o truncar en algunos
// dispositivos: se ofrece copiar el pedido completo en lugar de enviarlo en la URL.
export const WA_URL_SAFE_LENGTH = 6000;

/* ---------- importes (en céntimos para evitar errores de coma flotante) ---------- */

export function toCents(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

export function formatCents(cents) {
  return formatSoles(cents / 100);
}

export function lineSubtotalCents(item) {
  return toCents(item.price) * item.qty;
}

export function cartTotals(items) {
  let units = 0;
  let totalCents = 0;
  for (const it of items) {
    units += it.qty;
    totalCents += lineSubtotalCents(it);
  }
  return { units, lines: items.length, totalCents };
}

/* ---------- stock ---------- */

/**
 * Unidades que se pueden pedir: solo si la API las entrega como número
 * (v2: /api/stock → `stock`, ya limitado al stock libre verificado en Odoo).
 * Sin dato → null ("pendiente de verificar"); el envío del pedido exige verificación previa.
 */
export function getStockLimit(product) {
  const s = product?.qty_available ?? product?.stock;
  return typeof s === "number" && Number.isFinite(s) ? Math.max(0, Math.floor(s)) : null;
}

export function maxQtyFor(item) {
  const stock = item?.stock;
  return typeof stock === "number" ? Math.min(stock, MAX_QTY_PER_ITEM) : MAX_QTY_PER_ITEM;
}

function clampQty(qty, item) {
  const n = Math.floor(Number(qty));
  if (!Number.isFinite(n)) return 1;
  return Math.max(0, Math.min(n, maxQtyFor(item)));
}

/* ---------- identidad de línea ---------- */

/** Clave de la línea: id de plantilla (compatible con v1.1) o plantilla + variante. */
export function lineKey(item) {
  const vid = Number(item?.variantId);
  return Number.isInteger(vid) && vid > 0 ? `${item.id}:${vid}` : String(item?.id);
}

/** Nombre mostrado y usado en el mensaje: incluye la variante si existe. */
export function displayName(item) {
  return item?.variantLabel ? `${item.name} (${item.variantLabel})` : item?.name;
}

const keyOfAction = (action) => (action.key != null ? String(action.key) : String(action.id));

/** La cantidad pedida supera las unidades verificadas. */
export function exceedsStock(item) {
  return typeof item?.stock === "number" && item.qty > item.stock;
}

/* ---------- normalización ---------- */

export function normalizeProduct(p) {
  const id = Number(p?.id);
  const price = Number(p?.list_price ?? p?.price);
  if (!Number.isInteger(id) || id <= 0) return null;
  if (!Number.isFinite(price) || price < 0) return null;
  const vid = Number(p?.variantId);
  const out = {
    id,
    name: String(p.name ?? `Producto #${id}`),
    price,
    image: typeof p.image === "string" ? p.image : "",
    categ: p.categ ? String(p.categ) : "",
    stock: getStockLimit(p),
  };
  // Precio habitual cuando el precio vigente es promocional (lo informa /api/stock).
  const regular = Number(p?.regular);
  if (Number.isFinite(regular) && toCents(regular) > toCents(price)) out.regular = regular;
  if (Number.isInteger(vid) && vid > 0) {
    out.variantId = vid;
    out.variantLabel = String(p.variantLabel || "").slice(0, 60);
  }
  return out;
}

/** Valida lo leído de localStorage y descarta entradas corruptas. */
export function sanitizeStoredItems(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Map();
  for (const r of raw) {
    const base = normalizeProduct({ ...r, list_price: r?.price });
    if (!base) continue;
    const qtyRaw = Math.floor(Number(r.qty));
    if (!Number.isFinite(qtyRaw) || qtyRaw <= 0) continue;
    const item = {
      ...base,
      stock: typeof r.stock === "number" ? r.stock : null,
      qty: 0,
      addedAt: Number(r.addedAt) || Date.now(),
      prevPrice: typeof r.prevPrice === "number" ? r.prevPrice : null,
      unavailable: r.unavailable === true,
    };
    const key = lineKey(item);
    const prev = seen.get(key);
    // consolidar duplicados por id de Odoo (y variante)
    item.qty = clampQty((prev?.qty || 0) + qtyRaw, item);
    if (item.qty > 0) seen.set(key, prev ? { ...prev, qty: item.qty } : item);
  }
  return Array.from(seen.values());
}

export function loadStoredCart(storage = globalThis.localStorage) {
  try {
    const txt = storage?.getItem(CART_STORAGE_KEY);
    if (!txt) return [];
    const parsed = JSON.parse(txt);
    return sanitizeStoredItems(parsed?.items ?? parsed);
  } catch {
    return [];
  }
}

export function serializeCart(items) {
  return JSON.stringify({ v: 1, items });
}

/* ---------- reducer ---------- */

export function cartReducer(state, action) {
  switch (action.type) {
    case "ADD": {
      const p = normalizeProduct(action.product);
      if (!p) return state;
      const addQty = Math.max(1, Math.floor(Number(action.qty) || 1));
      const key = lineKey(p);
      const idx = state.findIndex((it) => lineKey(it) === key);
      if (idx === -1) {
        const item = { ...p, qty: 0, addedAt: Date.now(), prevPrice: null, unavailable: false };
        item.qty = clampQty(addQty, item);
        return item.qty > 0 ? [...state, item] : state;
      }
      const cur = state[idx];
      const merged = { ...cur, ...p, prevPrice: cur.prevPrice, unavailable: false };
      if (p.stock == null) merged.stock = cur.stock; // conservar el último stock verificado
      if (toCents(cur.price) !== toCents(p.price) && cur.prevPrice == null) merged.prevPrice = cur.price;
      merged.qty = clampQty(cur.qty + addQty, merged);
      const next = [...state];
      next[idx] = merged;
      return next;
    }
    case "SET_QTY": {
      const key = keyOfAction(action);
      return state
        .map((it) => (lineKey(it) === key ? { ...it, qty: clampQty(action.qty, it) } : it))
        .filter((it) => it.qty > 0);
    }
    case "INC": {
      const key = keyOfAction(action);
      const cur = state.find((it) => lineKey(it) === key);
      if (!cur) return state;
      return cartReducer(state, { type: "SET_QTY", key, qty: cur.qty + 1 });
    }
    case "DEC": {
      const key = keyOfAction(action);
      const cur = state.find((it) => lineKey(it) === key);
      if (!cur || cur.qty <= 1) return state; // eliminar es una acción explícita
      return cartReducer(state, { type: "SET_QTY", key, qty: cur.qty - 1 });
    }
    case "REMOVE": {
      const key = keyOfAction(action);
      return state.filter((it) => lineKey(it) !== key);
    }
    case "CLEAR":
      return [];
    case "ACK_CHANGES":
      return state.some((it) => it.prevPrice != null)
        ? state.map((it) => (it.prevPrice != null ? { ...it, prevPrice: null } : it))
        : state;
    case "HYDRATE":
      return sanitizeStoredItems(action.items);
    case "SYNC": {
      // action.products: datos frescos de la API.
      // action.authoritative: el listado es el catálogo publicado completo,
      // así que un producto ausente ya no está disponible.
      // v2 (/api/stock): cada producto trae `available`, `stock` y, si tiene variantes,
      // `vars: [{id, stock}]`. Un producto con available === false queda marcado, no se elimina.
      const fresh = new Map();
      for (const raw of action.products || []) {
        if (!raw) continue;
        const p = normalizeProduct(raw);
        if (p) fresh.set(p.id, { ...p, available: raw.available !== false, vars: Array.isArray(raw.vars) ? raw.vars : null });
      }
      let changed = false;
      const next = state.map((it) => {
        const p = fresh.get(it.id);
        if (!p) {
          if (action.authoritative && !it.unavailable) {
            changed = true;
            return { ...it, unavailable: true };
          }
          return it;
        }
        const priceChanged = toCents(p.price) !== toCents(it.price);
        let stock = p.stock;
        if (it.variantId && p.vars) {
          const v = p.vars.find((x) => Number(x.id) === it.variantId);
          stock = v ? getStockLimit(v) : 0;
        }
        const updated = {
          ...it,
          name: p.name,
          image: p.image || it.image,
          categ: p.categ || it.categ,
          price: p.price,
          regular: p.regular,
          stock,
          unavailable: !p.available || stock === 0,
          prevPrice: priceChanged ? (it.prevPrice ?? it.price) : it.prevPrice,
        };
        if (updated.prevPrice != null && toCents(updated.prevPrice) === toCents(updated.price)) {
          updated.prevPrice = null;
        }
        // No se reduce la cantidad en silencio: si supera el stock, la línea queda marcada
        // (exceedsStock) y el cliente decide ajustarla antes de enviar el pedido.
        updated.qty = Math.max(1, Math.min(it.qty, MAX_QTY_PER_ITEM));
        const same =
          updated.name === it.name && updated.image === it.image && updated.categ === it.categ &&
          updated.price === it.price && updated.regular === it.regular && updated.stock === it.stock &&
          updated.unavailable === it.unavailable && updated.prevPrice === it.prevPrice &&
          updated.qty === it.qty;
        if (same) return it;
        changed = true;
        return updated;
      });
      return changed ? next : state;
    }
    default:
      return state;
  }
}

/* ---------- bloqueo del envío ---------- */

/** Antigüedad máxima de una verificación para permitir el envío del pedido. */
export const SEND_FRESHNESS_MS = 2 * 60_000;

/** Motivos que impiden enviar el pedido (se muestran al cliente con la acción para resolverlos). */
export function orderBlockers(items, validation, now = Date.now()) {
  const out = [];
  if (!items.length) return out;
  if (items.some((it) => it.unavailable)) out.push("unavailable");
  if (items.some((it) => !it.unavailable && exceedsStock(it))) out.push("over_stock");
  if (validation.status === "error") out.push("validation_error");
  else if (validation.status !== "ok" || now - validation.checkedAt > SEND_FRESHNESS_MS || items.some((it) => it.stock == null)) out.push("not_validated");
  return out;
}

/* ---------- mensaje de WhatsApp ---------- */

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/**
 * Mensaje del pedido con formato nativo de WhatsApp (*negrita*).
 * Solo caracteres del plano básico Unicode (sin emojis): ver BUG-001 en lib/whatsapp.js.
 */
export function buildOrderMessage(items, { brandName = "La Tiendita de Cris" } = {}) {
  const { units, totalCents } = cartTotals(items);
  const lines = [];
  lines.push(`Hola, ${cleanText(brandName)}.`);
  lines.push("Quisiera hacer el siguiente pedido:");
  items.forEach((it, i) => {
    lines.push("");
    lines.push(waBold(`${i + 1}. ${cleanText(displayName(it))}`));
    lines.push(`Código: #${it.id}`);
    lines.push(`Cantidad: ${it.qty} x ${formatCents(toCents(it.price))}${it.regular ? ` (precio de liquidación; habitual ${formatCents(toCents(it.regular))})` : ""}`);
    lines.push(`Subtotal: ${formatCents(lineSubtotalCents(it))}`);
  });
  lines.push("");
  lines.push("*RESUMEN DEL PEDIDO*");
  lines.push(`Productos: ${items.length}`);
  lines.push(`Unidades: ${units}`);
  lines.push(`*TOTAL: ${formatCents(totalCents)}*`);
  lines.push("Costo de envío: pendiente de confirmar.");
  lines.push("");
  lines.push("¿Me confirman la disponibilidad de los productos y coordinamos la entrega? ¡Gracias!");
  return sanitizeWhatsAppText(lines.join("\n"));
}

export function buildShortOrderMessage(items, { brandName = "La Tiendita de Cris" } = {}) {
  const { units, totalCents } = cartTotals(items);
  return sanitizeWhatsAppText([
    `Hola, ${cleanText(brandName)}.`,
    `Quisiera hacer un pedido de *${plural(items.length, "producto", "productos")}* (${plural(units, "unidad", "unidades")}), *TOTAL: ${formatCents(totalCents)}*.`,
    "Como es extenso, pego el detalle completo a continuación:",
  ].join("\n"));
}

export { buildWhatsAppUrl };
