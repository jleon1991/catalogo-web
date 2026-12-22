// Cliente de las APIs del servidor usadas por el navegador.
/** Verificación del carrito en el momento (precio, publicación y stock libre en Odoo). */
export async function fetchStock(ids, { timeoutMs = 15000 } = {}) {
  const list = [...new Set(ids)].filter((n) => Number.isInteger(n) && n > 0);
  const out = [];
  for (let i = 0; i < list.length; i += 60) {
    const r = await fetch(`/api/stock?ids=${list.slice(i, i + 60).join(",")}`, { cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json();
    if (!j || !Array.isArray(j.items)) throw new Error("Respuesta inválida");
    out.push(...j.items);
  }
  return { items: out };
}
