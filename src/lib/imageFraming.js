// Encuadre automático de fotos de producto con CSS, a partir de los datos de /api/image-hints.
// Solo amplía cuando el fondo es uniforme y el producto ocupa poco espacio; nunca recorta el producto.

/**
 * Encuadre recomendado dentro de un marco cuadrado (unidades relativas al marco).
 * Devuelve { scale, tx, ty } para `transform: translate(tx%, ty%) scale(scale)` o null.
 * - Solo con fondo uniforme y caja detectada.
 * - El producto ocupa como máximo `fill` del marco: nunca se recorta el producto.
 * - Zoom limitado (menor con resolución baja para no pixelar).
 */
export function framing(hint, { fill = 0.86, maxScale = 1.8, maxScaleLowRes = 1.3, minGain = 1.08 } = {}) {
  if (!hint || !hint.box || !(hint.uniform >= 0.9) || !(hint.r > 0)) return null;
  const r = hint.r;
  // rectángulo de la imagen mostrada con object-fit: contain en un marco 1×1
  const iw = r >= 1 ? 1 : r, ih = r >= 1 ? 1 / r : 1;
  const ox = (1 - iw) / 2, oy = (1 - ih) / 2;
  const [bx0, by0, bx1, by1] = hint.box;
  const cx0 = ox + bx0 * iw, cx1 = ox + bx1 * iw, cy0 = oy + by0 * ih, cy1 = oy + by1 * ih;
  const bw = cx1 - cx0, bh = cy1 - cy0;
  if (bw <= 0 || bh <= 0) return null;
  const limit = hint.lo ? maxScaleLowRes : maxScale;
  const scale = Math.min(fill / bw, fill / bh, limit);
  if (scale < minGain) return null;
  const cx = (cx0 + cx1) / 2, cy = (cy0 + cy1) / 2;
  const round = (v) => Math.round(v * 10) / 10;
  return { scale: Math.round(scale * 100) / 100, tx: round(-scale * (cx - 0.5) * 100), ty: round(-scale * (cy - 0.5) * 100) };
}

/** Convierte la entrada compacta de /api/image-hints en un objeto. */
export function decodeHint(entry) {
  if (!Array.isArray(entry)) return null;
  const [v, r, bg, uniform, box, lo] = entry;
  return { v: String(v), r: Number(r), bg: String(bg), uniform: Number(uniform), box: Array.isArray(box) ? box : null, lo: !!lo };
}
