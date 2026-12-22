// Análisis automático de fotografías de producto (no modifica las imágenes de Odoo).
// A partir de una miniatura calcula: proporción, color de fondo, si el fondo es uniforme,
// la caja que ocupa el producto y si la resolución de origen es baja. El navegador usa
// estos datos solo para encuadrar con CSS (sin recortar el producto ni alterar colores).

const NEAR = 36; // tolerancia de color (suma de diferencias RGB) para considerar "fondo"

/**
 * @param {Uint8Array|Buffer} data RGB sin alfa, fila a fila
 * @param {number} w ancho de la muestra
 * @param {number} h alto de la muestra
 */
export function analyzePixels(data, w, h) {
  const px = (x, y) => { const i = (y * w + x) * 3; return [data[i], data[i + 1], data[i + 2]]; };
  const border = [];
  for (let x = 0; x < w; x++) border.push(px(x, 0), px(x, h - 1));
  for (let y = 1; y < h - 1; y++) border.push(px(0, y), px(w - 1, y));
  const med = [0, 1, 2].map((c) => border.map((b) => b[c]).sort((a, b) => a - b)[border.length >> 1]);
  const near = (p) => Math.abs(p[0] - med[0]) + Math.abs(p[1] - med[1]) + Math.abs(p[2] - med[2]) < NEAR;
  const uniform = border.filter(near).length / border.length;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!near(px(x, y))) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
  }
  const box = x1 < 0 ? null : [x0 / w, y0 / h, (x1 + 1) / w, (y1 + 1) / h].map((v) => Math.round(v * 1000) / 1000);
  const hex = "#" + med.map((c) => c.toString(16).padStart(2, "0")).join("");
  return { bg: hex, uniform: Math.round(uniform * 100) / 100, box };
}
