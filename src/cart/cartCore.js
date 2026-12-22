// Lógica pura del carrito (sin React): reducer, cálculos y mensaje de WhatsApp.
import { buildWhatsAppUrl, cleanText, sanitizeWhatsAppText, waBold } from "../lib/whatsapp.js";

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
  return `S/ ${(cents / 100).toFixed(2)}`;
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
 * Stock confiable solo si la API lo entrega como número (campo qty_available).
 * La API actual (products2) no lo entrega: se devuelve null = "sujeto a confirmación".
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

/* ---------- normalización ---------- */

export function normalizeProduct(p) {
  const id = Number(p?.id);
  const price = Number(p?.list_price ?? p?.price);
  if (!Number.isInteger(id) || id <= 0) return null;
  if (!Number.isFinite(price) || price < 0) return null;
  return {
    id,
    name: String(p.name ?? `Producto #${id}`),
    price,
    image: typeof p.image === "string" ? p.image : "",
    categ: p.categ ? String(p.categ) : "",
    stock: getStockLimit(p),
  };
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
    const prev = seen.get(base.id);
    // consolidar duplicados por id de Odoo
    item.qty = clampQty((prev?.qty || 0) + qtyRaw, item);
    if (item.qty > 0) seen.set(base.id, prev ? { ...prev, qty: item.qty } : item);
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
      const idx = state.findIndex((it) => it.id === p.id);
      if (idx === -1) {
        const item = { ...p, qty: 0, addedAt: Date.now(), prevPrice: null, unavailable: false };
        item.qty = clampQty(addQty, item);
        return item.qty > 0 ? [...state, item] : state;
      }
      const cur = state[idx];
      const merged = { ...cur, ...p, prevPrice: cur.prevPrice, unavailable: false };
      if (toCents(cur.price) !== toCents(p.price) && cur.prevPrice == null) merged.prevPrice = cur.price;
      merged.qty = clampQty(cur.qty + addQty, merged);
      const next = [...state];
      next[idx] = merged;
      return next;
    }
    case "SET_QTY": {
      return state
        .map((it) => (it.id === action.id ? { ...it, qty: clampQty(action.qty, it) } : it))
        .filter((it) => it.qty > 0);
    }
    case "INC":
      return cartReducer(state, {
        type: "SET_QTY", id: action.id,
        qty: (state.find((it) => it.id === action.id)?.qty || 0) + 1,
      });
    case "DEC": {
      const cur = state.find((it) => it.id === action.id);
      if (!cur || cur.qty <= 1) return state; // eliminar es una acción explícita
      return cartReducer(state, { type: "SET_QTY", id: action.id, qty: cur.qty - 1 });
    }
    case "REMOVE":
      return state.filter((it) => it.id !== action.id);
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
      const fresh = new Map();
      for (const raw of action.products || []) {
        const p = normalizeProduct(raw);
        if (p) fresh.set(p.id, p);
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
        const updated = {
          ...it,
          name: p.name,
          image: p.image || it.image,
          categ: p.categ || it.categ,
          price: p.price,
          stock: p.stock,
          unavailable: p.stock === 0,
          prevPrice: priceChanged ? (it.prevPrice ?? it.price) : it.prevPrice,
        };
        if (updated.prevPrice != null && toCents(updated.prevPrice) === toCents(updated.price)) {
          updated.prevPrice = null;
        }
        updated.qty = Math.max(1, clampQty(it.qty, updated));
        const same =
          updated.name === it.name && updated.image === it.image && updated.categ === it.categ &&
          updated.price === it.price && updated.stock === it.stock &&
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
    lines.push(waBold(`${i + 1}. ${cleanText(it.name)}`));
    lines.push(`Código: #${it.id}`);
    lines.push(`Cantidad: ${it.qty} x ${formatCents(toCents(it.price))}`);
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
