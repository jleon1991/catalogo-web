// Analítica comercial: VENTAS CONFIRMADAS leídas de Odoo (solo lectura, métodos de la lista blanca
// de odoo.js). Solo totales por día y por producto: ningún dato de clientes (sin nombres, sin
// documentos, sin teléfonos). Son ventas reales de TODOS los canales; no se atribuyen a la web,
// porque el pedido por WhatsApp no deja un vínculo entre el carrito y la venta.
//
// Criterio (sin duplicar comprobantes):
// - Fecha: date_order agrupada por día en hora de Lima (contexto tz America/Lima); el rango se
//   traduce a UTC con Lima = UTC−5 (sin horario de verano).
// - TPV: pedidos en estado «paid» o «done» (Odoo 19). Cada pedido se cuenta una vez aunque tenga
//   factura: NUNCA se suman facturas (account.move), que son el comprobante del mismo pedido.
// - Devoluciones del TPV (importe negativo): se cuentan aparte y se restan del total (neto).
// - Pedidos de venta: estado «sale»/«done», EXCLUYENDO los que se cobraron en el TPV
//   (pos_order_line_ids), que ya están en el pedido del TPV.
import { readKw } from "../odoo.js";

export const POS_DONE = ["paid", "done"];
export const SALE_DONE = ["sale", "done"];
const LIMA_MS = 5 * 3600_000;
export const utcStart = (day) => new Date(Date.parse(`${day}T00:00:00Z`) + LIMA_MS).toISOString().slice(0, 19).replace("T", " ");
export const utcEndExcl = (day) => new Date(Date.parse(`${day}T00:00:00Z`) + LIMA_MS + 86_400_000).toISOString().slice(0, 19).replace("T", " ");
const CTX = { context: { tz: "America/Lima" } };

export const CRITERIO = [
  "Fecha del pedido agrupada por día en hora de Lima (UTC−5).",
  "TPV: pedidos pagados o contabilizados; cada pedido una vez, aunque tenga factura (las facturas no se suman).",
  "Devoluciones del TPV: se muestran aparte y se restan (total neto).",
  "Pedidos de venta confirmados, excepto los cobrados en el TPV (ya incluidos en el pedido del TPV).",
];

function dayKey(g) {
  // read_group con «date_order:day» y tz de Lima devuelve el inicio del día de Lima en UTC.
  const r = g.__range?.["date_order:day"]?.from || g.__range?.date_order?.from;
  if (r) return new Date(Date.parse(r.replace(" ", "T") + "Z") - LIMA_MS).toISOString().slice(0, 10);
  return null;
}

async function byDay(model, domain, read = readKw) {
  const groups = await read(model, "read_group", [domain, ["amount_total:sum"], ["date_order:day"]], { lazy: false, ...CTX });
  const out = {};
  for (const g of groups) {
    const d = dayKey(g);
    if (d) out[d] = { pedidos: g.__count ?? g.date_order_count ?? 0, importe_cents: Math.round((g.amount_total || 0) * 100) };
  }
  return out;
}

/** Ventas confirmadas por día (TPV + pedidos de venta, sin duplicados) y, si se indican, por producto. */
export async function confirmedSales(from, to, { templateIds = [], read = readKw } = {}) {
  const range = [["date_order", ">=", utcStart(from)], ["date_order", "<", utcEndExcl(to)]];
  const saleBase = [...range, ["state", "in", SALE_DONE]];
  const [pos, refunds, sale] = await Promise.all([
    byDay("pos.order", [...range, ["state", "in", POS_DONE], ["amount_total", ">=", 0]], read),
    byDay("pos.order", [...range, ["state", "in", POS_DONE], ["amount_total", "<", 0]], read),
    byDay("sale.order", [...saleBase, ["pos_order_line_ids", "=", false]], read)
      .catch(() => byDay("sale.order", saleBase, read)) // sin el módulo TPV-ventas no existe el vínculo
      .catch(() => ({})),                                // sin módulo de ventas o sin permiso
  ]);
  const dias = {};
  const row = (d) => (dias[d] ||= { pos_pedidos: 0, pos_cents: 0, devoluciones: 0, devoluciones_cents: 0, venta_pedidos: 0, venta_cents: 0, total_cents: 0 });
  for (const [d, x] of Object.entries(pos)) { row(d).pos_pedidos = x.pedidos; row(d).pos_cents = x.importe_cents; }
  for (const [d, x] of Object.entries(refunds)) { row(d).devoluciones = x.pedidos; row(d).devoluciones_cents = x.importe_cents; }
  for (const [d, x] of Object.entries(sale)) { row(d).venta_pedidos = x.pedidos; row(d).venta_cents = x.importe_cents; }
  for (const r of Object.values(dias)) r.total_cents = r.pos_cents + r.devoluciones_cents + r.venta_cents;
  const sum = (k) => Object.values(dias).reduce((a, x) => a + x[k], 0);

  let productos = [];
  if (templateIds.length) {
    const variants = await read("product.product", "search_read", [[["product_tmpl_id", "in", templateIds]]], { fields: ["id", "product_tmpl_id"], context: { active_test: false } });
    const tmplOf = new Map(variants.map((v) => [v.id, v.product_tmpl_id[0]]));
    if (tmplOf.size) {
      const domain = [["product_id", "in", [...tmplOf.keys()]], ["order_id.date_order", ">=", utcStart(from)], ["order_id.date_order", "<", utcEndExcl(to)], ["order_id.state", "in", POS_DONE]];
      const groups = await read("pos.order.line", "read_group", [domain, ["qty:sum", "price_subtotal_incl:sum"], ["product_id"]], { lazy: false, ...CTX });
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
  return {
    fuente: "odoo",
    dias,
    pedidos: sum("pos_pedidos") + sum("venta_pedidos"),
    devoluciones: sum("devoluciones"),
    devoluciones_cents: sum("devoluciones_cents"),
    total_cents: sum("total_cents"),
    criterio: CRITERIO,
    productos_campana_pos: productos,
  };
}
