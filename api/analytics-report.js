// GET /api/analytics-report?desde=YYYY-MM-DD&hasta=YYYY-MM-DD — informe del panel privado.
// Requiere token del administrador (o Preview abierto, ver security.js). Máximo 92 días.
// Devuelve dos bloques que NUNCA se mezclan:
//   intencion   → comportamiento en la web (visitas, carritos, clics a WhatsApp): no son ventas;
//   ventas_odoo → ventas confirmadas registradas en Odoo (todos los canales), solo lectura.
import { authorizeAdmin } from "./_lib/analytics/security.js";
import { daySummary, daysBetween, getAnalyticsAdapter, stats } from "./_lib/analytics/store.js";
import { mergeSummaries, buildReport, summarizeDay } from "./_lib/analytics/aggregate.js";
import { limaDay } from "./_lib/analytics/schema.js";
import { confirmedSales } from "./_lib/analytics/odooSales.js";
import { loadCatalog } from "./_lib/catalog.js";
import { decodeSnapshot } from "./_lib/snapshot.js";
import { blobConfigured, createBlobStore, blobKeys } from "./_lib/blobstore.js";
import { readKw } from "./_lib/odoo.js";
import { logError } from "./_lib/safe.js";

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 92;

async function catalogData() {
  if (blobConfigured()) {
    try {
      const r = await createBlobStore().get(blobKeys().snapshot);
      const d = r && decodeSnapshot(r.body);
      if (d?.ok) return d.snap.catalog;
    } catch (e) { logError("/api/analytics-report", e); }
  }
  return loadCatalog();
}

export default async function handler(req, res, { deps = {} } = {}) {
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  if (req.method !== "GET") { res.setHeader("Allow", "GET"); return res.status(405).json({ error: "Method not allowed" }); }
  const denied = authorizeAdmin(req);
  if (denied) return res.status(denied.status).json({ error: denied.error });

  const now = deps.now || Date.now();
  const today = limaDay(now);
  const q = req.query || {};
  const hasta = DAY_RE.test(q.hasta || "") ? q.hasta : today;
  const desde = DAY_RE.test(q.desde || "") ? q.desde : daysBetween(new Date(Date.parse(`${hasta}T00:00:00Z`) - 6 * 86_400_000).toISOString().slice(0, 10), hasta)[0];
  const days = desde <= hasta ? daysBetween(desde, hasta) : [];
  if (!days.length || days.length > MAX_DAYS) return res.status(400).json({ error: `Rango no válido (máximo ${MAX_DAYS} días)` });

  const t0 = performance.now();
  try {
    const store = deps.store || getAnalyticsAdapter();
    const summaries = [];
    // Días futuros (p. ej., una campaña programada): vacíos, sin leer el almacén.
    for (const d of days) summaries.push(d > today ? summarizeDay(d, []) : await daySummary(d, { store, now }));
    const total = mergeSummaries(summaries);

    let catalog = null;
    try { catalog = await (deps.catalog ? deps.catalog() : catalogData()); } catch (e) { logError("/api/analytics-report", e); }
    const names = new Map((catalog?.items || []).map((i) => [i.id, i.name]));
    const categories = new Map((catalog?.categories || []).map((c) => [c.id, c.name]));
    const fromMs = Date.parse(`${desde}T05:00:00Z`), toMs = Date.parse(`${hasta}T05:00:00Z`) + 86_400_000;
    const promoIds = new Set((catalog?.items || []).filter((i) => (i.pr || []).some((w) => Date.parse(w.s) < toMs && Date.parse(w.e) >= fromMs)).map((i) => i.id));
    // Nombres de productos que ya no están en el catálogo (agotados): lectura puntual en Odoo.
    const ids = new Set([...Object.keys(total.vistas_producto), ...Object.keys(total.agregados_producto), ...Object.keys(total.whatsapp.productos)].map(Number));
    const missing = [...ids].filter((id) => !names.has(id)).slice(0, 200);
    if (missing.length) {
      try { for (const t of await (deps.readKw || readKw)("product.template", "read", [missing, ["name"]], { context: { active_test: false } })) names.set(t.id, t.name); }
      catch (e) { logError("/api/analytics-report", e); }
    }

    let ventas;
    try {
      ventas = await (deps.confirmedSales || confirmedSales)(desde, hasta, { templateIds: [...promoIds] });
      ventas.productos_campana_pos = ventas.productos_campana_pos.map((p) => ({ ...p, nombre: names.get(p.id) || `Producto #${p.id}` }));
    } catch (e) {
      logError("/api/analytics-report", e);
      ventas = { fuente: "odoo", error: "No se pudieron leer las ventas de Odoo en este momento" };
    }

    return res.status(200).json({
      rango: { desde, hasta, dias: days.length, zona: "America/Lima" },
      generado: new Date().toISOString(),
      intencion: buildReport(total, { names, categories, promoIds }),
      ventas_odoo: ventas,
      campana_productos: [...promoIds].map((id) => ({ id, nombre: names.get(id) || `Producto #${id}` })),
      notas: [
        "Intención de compra: comportamiento anónimo en la web. Un clic en «Enviar por WhatsApp» no es una venta.",
        "Ventas confirmadas: registradas en Odoo (tienda física y pedidos), de todos los canales; no se atribuyen a la web.",
        "El abandono es una estimación: visitas que agregaron productos y no pulsaron «Enviar por WhatsApp».",
        "Las visitas no se identifican entre sí: un mismo cliente que vuelve otro día cuenta como otra visita.",
      ],
      tecnico: { ms: Math.round(performance.now() - t0), instancia: { ...stats } },
    });
  } catch (e) {
    logError("/api/analytics-report", e);
    return res.status(500).json({ error: "No se pudo generar el informe" });
  }
}
