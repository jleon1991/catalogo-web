// POST /api/metrics — métricas de rendimiento de visitas reales para la UAT (Preview y desarrollo).
// En producción no registra nada (204). Solo admite números acotados y valores de una lista cerrada:
// sin datos personales, sin URL completas, sin texto libre. Se escriben en el registro de Vercel.
const num = (v, max = 600_000) => (Number.isFinite(Number(v)) && Number(v) >= 0 && Number(v) <= max ? Math.round(Number(v)) : null);
const pick = (v, list) => (list.includes(v) ? v : null);

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") { res.setHeader("Allow", "POST"); return res.status(405).end(); }
  if (process.env.VERCEL_ENV === "production") return res.status(204).end();
  let b = req.body;
  if (typeof b === "string") {
    if (b.length > 2048) return res.status(413).end();
    try { b = JSON.parse(b); } catch { return res.status(400).end(); }
  }
  if (!b || typeof b !== "object" || Array.isArray(b)) return res.status(400).end();
  const out = {
    view: pick(b.view, ["home", "list", "product", "print"]),
    dev: pick(b.dev, ["m", "d"]),
    nav: pick(b.nav, ["navigate", "reload", "back_forward", "prerender"]),
    ttfb: num(b.ttfb), fcp: num(b.fcp), lcp: num(b.lcp), products: num(b.products),
    catalogMs: num(b.catalogMs), catalogTtfb: num(b.catalogTtfb),
    cache: pick(b.cache, ["HIT", "MISS", "STALE", "PRERENDER", "REVALIDATED", "BYPASS"]),
    ageS: num(b.ageS, 86_400), status: pick(b.status, ["ready", "stale", "reference", "expired", "error", "loading"]),
    src: pick(b.src, ["snapshot", "odoo"]),
  };
  console.log(`[metrics] ${JSON.stringify(out)}`);
  return res.status(204).end();
}
