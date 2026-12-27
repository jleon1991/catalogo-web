// Analítica comercial: VENTAS CONFIRMADAS leídas de Odoo (solo lectura, métodos de la lista blanca
// de odoo.js). Solo totales por día y por producto: ningún dato de clientes (sin nombres, sin
// documentos, sin teléfonos). Estas cifras son ventas reales de TODOS los canales (tienda física y
// pedidos registrados en Odoo); no se atribuyen a la web, porque el pedido por WhatsApp no deja un
// vínculo entre el carrito y la venta. Por eso el panel las muestra separadas de la intención.
import { readKw } from "../odoo.js";

const POS_DONE = ["paid", "done", "invoiced"];
const SALE_DONE = ["sale", "done"];
const utcStart = (day) => `${new Date(Date.parse(`${day}T05:00:00Z`)).toISOString().slice(0, 19).replace("T", " ")}`;
const utcEndExcl = (day) => `${new Date(Date.parse(`${day}T05:00:00Z`) + 86_400_000).toISOString().slice(0, 19).replace("T", " ")}`;
const CTX = { context: { tz: "America/Lima" } };

function dayKey(g) {
  // read_group con «date_order:day» devuelve el día en el campo __range o como etiqueta.
  const r = g.__range?.["date_order:day"]?.from || g.__range?.date_order?.from;
  if (r) return new Date(Date.parse(r.replace(" ", "T") + "Z") - 5 * 3600_000).toISOString().slice(0, 10);
  return null;
}

async function byDay(model, states, from, to) {
  const domain = [["date_order", ">=", utcStart(from)], ["date_order", "<", utcEndExcl(to)], ["state", "in", states]];
  const groups = await readKw(model, "read_group", [domain, ["amount_total:sum"], ["date_order:day"]], { lazy: false, ...CTX });
  const out = {};
  for (const g of groups) {
    const d = dayKey(g);
    if (d) out[d] = { pedidos: g.__count ?? g.date_order_count ?? 0, importe_cents: Math.round((g.amount_total || 0) * 100) };
  }
  return out;
}

/** Ventas confirmadas por día (tienda física + pedidos de venta) y, si se indican, por producto. */
export async function confirmedSales(from, to, { templateIds = [] } = {}) {
  const [pos, sale] = await Promise.all([
    byDay("pos.order", POS_DONE, from, to),
    byDay("sale.order", SALE_DONE, from, to).catch(() => ({})), // sin módulo de ventas o sin permiso
  ]);
  const dias = {};
  for (const [d, x] of Object.entries(pos)) dias[d] = { pos_pedidos: x.pedidos, pos_cents: x.importe_cents, venta_pedidos: 0, venta_cents: 0 };
  for (const [d, x] of Object.entries(sale)) { const r = (dias[d] ||= { pos_pedidos: 0, pos_cents: 0, venta_pedidos: 0, venta_cents: 0 }); r.venta_pedidos = x.pedidos; r.venta_cents = x.importe_cents; }
  const total_cents = Object.values(dias).reduce((a, x) => a + x.pos_cents + x.venta_cents, 0);
  const pedidos = Object.values(dias).reduce((a, x) => a + x.pos_pedidos + x.venta_pedidos, 0);

  let productos = [];
  if (templateIds.length) {
    const variants = await readKw("product.product", "search_read", [[["product_tmpl_id", "in", templateIds]]], { fields: ["id", "product_tmpl_id"], context: { active_test: false } });
    const tmplOf = new Map(variants.map((v) => [v.id, v.product_tmpl_id[0]]));
    if (tmplOf.size) {
      const domain = [["product_id", "in", [...tmplOf.keys()]], ["order_id.date_order", ">=", utcStart(from)], ["order_id.date_order", "<", utcEndExcl(to)], ["order_id.state", "in", POS_DONE]];
      const groups = await readKw("pos.order.line", "read_group", [domain, ["qty:sum", "price_subtotal_incl:sum"], ["product_id"]], { lazy: false, ...CTX });
      const byT = new Map();
      for (const g of groups) {
        const t = tmplOf.get(g.product_id?.[0]);
        if (!t) continue;
        const x = byT.get(t) || { id: t, unidades: 0, importe_cents: 0 };
        x.unidades += g.qty || 0;
        x.importe_cents += Math.round((g.price_subtotal_incl || 0) * 100);
        byT.set(t, x);
      }
      productos = [...byT.values()].sort((a, b) => b.importe_cents - a.importe_cents);
    }
  }
  return { fuente: "odoo", dias, pedidos, total_cents, productos_campana_pos: productos };
}
