// Cliente de las APIs del servidor usadas por el navegador.
import { simulatedNow } from "./pricing.js";
/** Verificación del carrito en el momento (precio, publicación y stock libre en Odoo). */
export async function fetchStock(ids, { timeoutMs = 20000 } = {}) {
  const list = [...new Set(ids)].filter((n) => Number.isInteger(n) && n > 0);
  const out = [];
  for (let i = 0; i < list.length; i += 60) {
    const sim = simulatedNow();
    const url = `/api/stock?ids=${list.slice(i, i + 60).join(",")}${sim ? `&at=${encodeURIComponent(sim.toISOString())}` : ""}`;
    let r = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
    // Un reintento automático si Odoo estaba ocupado (respuesta 502/503/504).
    if ([502, 503, 504].includes(r.status)) {
      await new Promise((res) => setTimeout(res, 800 + Math.random() * 700));
      r = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
    }
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json();
    if (!j || !Array.isArray(j.items)) throw new Error("Respuesta inválida");
    out.push(...j.items);
  }
  return { items: out };
}
