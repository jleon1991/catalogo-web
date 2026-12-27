// Analítica comercial: agregación de eventos depurados en un resumen diario y fusión de resúmenes.
// Todo lo que aquí se calcula es INTENCIÓN DE COMPRA (comportamiento en la web). Las ventas
// confirmadas se leen aparte de Odoo (odooSales.js) y nunca se mezclan con estas cifras.

export const SUMMARY_VERSION = 1;
const TOP_QUERIES = 200;

const inc = (m, k, n = 1) => { if (k == null) return; m[k] = (m[k] || 0) + n; };
const emptyFunnel = () => ({ visitas: 0, vio_producto: 0, agrego: 0, abrio_carrito: 0, whatsapp: 0 });

export function emptySummary(day = null) {
  return {
    v: SUMMARY_VERSION,
    dias: day ? [day] : [],
    eventos: 0,
    visitas: 0,
    visitas_por_dia: day ? { [day]: 0 } : {},
    dispositivo: {},
    procedencia: {},
    vistas_producto: {},          // id → vistas
    agregados_producto: {},       // id → unidades agregadas
    agregados_veces: {},          // id → veces agregado
    quitados_producto: {},        // id → unidades retiradas
    categorias: {},               // id → consultas de la categoría
    vistas_por_categoria: {},     // id → vistas de productos de esa categoría
    secciones: {},
    busquedas: { total: 0, sin_resultados: 0, omitidas: 0, terminos: {}, terminos_sin_resultados: {} },
    embudo: emptyFunnel(),
    carrito: { abiertos: 0, agregados_unidades: 0, quitados_unidades: 0, salidas_con_carrito: 0, importe_salidas_cents: 0, visitas_con_abandono: 0 },
    whatsapp: { clics: 0, visitas: 0, unidades: 0, importe_cents: 0, importe_promo_cents: 0, productos: {} },
    promociones: { visitas_vieron_ofertas: 0, clics_ofertas: 0, vistas_promo: 0, agregados_promo_unidades: 0, agregados_promo_cents: 0, productos_promo_vistos: {} },
    campanas: {},                 // utm_campaign → { visitas, agregaron, whatsapp, importe_cents }
  };
}

/** Resumen de los registros de un día (todos los registros deben ser de ese día). */
export function summarizeDay(day, records) {
  const S = emptySummary(day);
  const visits = new Map(); // s → estado de la visita
  const V = (s) => {
    let v = visits.get(s);
    if (!v) { v = { visita: false, vio: false, agrego: false, abrio: false, wa: false, salida: false, campana: null, ofertas: false }; visits.set(s, v); }
    return v;
  };
  for (const r of records) {
    if (r.d !== day) continue;
    S.eventos++;
    const v = V(r.s);
    switch (r.t) {
      case "visita":
        if (v.visita) break; // una sola por visita
        v.visita = true;
        inc(S.dispositivo, r.dev || "?");
        inc(S.procedencia, r.ref);
        if (r.utm_c) v.campana = r.utm_c;
        break;
      case "vista":
        v.vio = true;
        inc(S.vistas_producto, r.p);
        if (r.c) inc(S.vistas_por_categoria, r.c);
        if (r.pr) { S.promociones.vistas_promo++; inc(S.promociones.productos_promo_vistos, r.p); }
        break;
      case "clic":
        if (r.o === "ofertas") S.promociones.clics_ofertas++;
        break;
      case "busqueda":
        S.busquedas.total++;
        if (r.omit) { S.busquedas.omitidas++; break; }
        inc(S.busquedas.terminos, r.q);
        if (r.r === 0) { S.busquedas.sin_resultados++; inc(S.busquedas.terminos_sin_resultados, r.q); }
        break;
      case "categoria":
        inc(S.categorias, r.c);
        break;
      case "seccion":
        inc(S.secciones, r.x);
        break;
      case "agregar":
        v.agrego = true;
        inc(S.agregados_producto, r.p, r.q);
        inc(S.agregados_veces, r.p);
        S.carrito.agregados_unidades += r.q;
        if (r.pr) { S.promociones.agregados_promo_unidades += r.q; S.promociones.agregados_promo_cents += r.q * r.u; }
        break;
      case "quitar":
        inc(S.quitados_producto, r.p, r.q);
        S.carrito.quitados_unidades += r.q;
        break;
      case "abrir_carrito":
        v.abrio = true;
        S.carrito.abiertos++;
        break;
      case "whatsapp":
        v.wa = true;
        S.whatsapp.clics++;
        S.whatsapp.unidades += r.n;
        S.whatsapp.importe_cents += r.m;
        S.whatsapp.importe_promo_cents += r.mp;
        for (const [p, q] of r.i) inc(S.whatsapp.productos, p, q);
        break;
      case "salida_carrito":
        if (!v.salida) { v.salida = true; S.carrito.salidas_con_carrito++; S.carrito.importe_salidas_cents += r.m; }
        break;
      case "oferta_vista":
        v.ofertas = true;
        break;
      default:
        break;
    }
  }
  for (const v of visits.values()) {
    // Una visita cuenta aunque se haya perdido su evento «visita» (p. ej., bloqueo momentáneo).
    S.visitas++;
    S.embudo.visitas++;
    if (v.vio) S.embudo.vio_producto++;
    if (v.agrego) S.embudo.agrego++;
    if (v.abrio) S.embudo.abrio_carrito++;
    if (v.wa) { S.embudo.whatsapp++; S.whatsapp.visitas++; }
    if (v.agrego && !v.wa) S.carrito.visitas_con_abandono++;
    if (v.ofertas) S.promociones.visitas_vieron_ofertas++;
    if (v.campana) {
      const c = (S.campanas[v.campana] ||= { visitas: 0, agregaron: 0, whatsapp: 0, importe_cents: 0 });
      c.visitas++;
      if (v.agrego) c.agregaron++;
      if (v.wa) c.whatsapp++;
    }
  }
  // Importe de WhatsApp por campaña (segunda pasada: necesita la campaña de cada visita).
  const campaignOf = new Map();
  for (const r of records) if (r.d === day && r.t === "visita" && r.utm_c && !campaignOf.has(r.s)) campaignOf.set(r.s, r.utm_c);
  for (const r of records) if (r.d === day && r.t === "whatsapp" && campaignOf.has(r.s)) S.campanas[campaignOf.get(r.s)].importe_cents += r.m;
  S.visitas_por_dia[day] = S.visitas;
  trimQueries(S);
  return S;
}

function trimQueries(S) {
  for (const k of ["terminos", "terminos_sin_resultados"]) {
    const e = Object.entries(S.busquedas[k]);
    if (e.length > TOP_QUERIES) S.busquedas[k] = Object.fromEntries(e.sort((a, b) => b[1] - a[1]).slice(0, TOP_QUERIES));
  }
}

function addMap(a, b) { for (const [k, n] of Object.entries(b || {})) a[k] = (a[k] || 0) + n; }
function addNums(a, b) { for (const [k, n] of Object.entries(b || {})) if (typeof n === "number") a[k] = (a[k] || 0) + n; }

/** Fusiona resúmenes diarios en el resumen de un rango. */
export function mergeSummaries(list) {
  const T = emptySummary();
  for (const S of list) {
    if (!S) continue;
    T.dias.push(...S.dias);
    T.eventos += S.eventos;
    T.visitas += S.visitas;
    addMap(T.visitas_por_dia, S.visitas_por_dia);
    for (const k of ["dispositivo", "procedencia", "vistas_producto", "agregados_producto", "agregados_veces", "quitados_producto", "categorias", "vistas_por_categoria", "secciones"]) addMap(T[k], S[k]);
    addNums(T.busquedas, S.busquedas);
    addMap(T.busquedas.terminos, S.busquedas.terminos);
    addMap(T.busquedas.terminos_sin_resultados, S.busquedas.terminos_sin_resultados);
    addNums(T.embudo, S.embudo);
    addNums(T.carrito, S.carrito);
    addNums(T.whatsapp, S.whatsapp);
    addMap(T.whatsapp.productos, S.whatsapp.productos);
    addNums(T.promociones, S.promociones);
    addMap(T.promociones.productos_promo_vistos, S.promociones.productos_promo_vistos);
    for (const [c, x] of Object.entries(S.campanas || {})) addNums((T.campanas[c] ||= { visitas: 0, agregaron: 0, whatsapp: 0, importe_cents: 0 }), x);
  }
  T.dias.sort();
  trimQueries(T);
  return T;
}

const top = (m, n = 15) => Object.entries(m).sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]))).slice(0, n);
const pct = (a, b) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);

/** Informe listo para el panel (con nombres del catálogo si se proporcionan). */
export function buildReport(T, { names = new Map(), categories = new Map(), promoIds = new Set() } = {}) {
  const prod = (pairs) => pairs.map(([id, n]) => ({ id: Number(id), nombre: names.get(Number(id)) || `Producto #${id}`, n, promo: promoIds.has(Number(id)) }));
  const E = T.embudo;
  const ticket = T.whatsapp.clics ? Math.round(T.whatsapp.importe_cents / T.whatsapp.clics) : 0;
  return {
    dias: T.dias,
    resumen: {
      visitas: T.visitas,
      vistas_producto: Object.values(T.vistas_producto).reduce((a, b) => a + b, 0),
      agregados_unidades: T.carrito.agregados_unidades,
      clics_whatsapp: T.whatsapp.clics,
      importe_potencial_cents: T.whatsapp.importe_cents,
      ticket_potencial_medio_cents: ticket,
    },
    visitas_por_dia: Object.entries(T.visitas_por_dia).sort(([a], [b]) => a.localeCompare(b)).map(([dia, n]) => ({ dia, n })),
    dispositivo: T.dispositivo,
    procedencia: T.procedencia,
    mas_vistos: prod(top(T.vistas_producto)),
    mas_agregados: prod(top(T.agregados_producto)),
    mas_en_whatsapp: prod(top(T.whatsapp.productos)),
    mas_retirados: prod(top(T.quitados_producto, 10)),
    categorias: top(T.categorias, 20).map(([id, n]) => ({ id: Number(id), nombre: categories.get(Number(id)) || `Categoría #${id}`, consultas: n, vistas_productos: T.vistas_por_categoria[id] || 0 }))
      .concat(top(T.vistas_por_categoria, 20).filter(([id]) => !T.categorias[id]).map(([id, n]) => ({ id: Number(id), nombre: categories.get(Number(id)) || `Categoría #${id}`, consultas: 0, vistas_productos: n })))
      .sort((a, b) => b.consultas + b.vistas_productos - (a.consultas + a.vistas_productos)),
    secciones: T.secciones,
    busquedas: {
      total: T.busquedas.total, sin_resultados: T.busquedas.sin_resultados, omitidas_por_privacidad: T.busquedas.omitidas,
      top: top(T.busquedas.terminos, 20).map(([q, n]) => ({ q, n })),
      top_sin_resultados: top(T.busquedas.terminos_sin_resultados, 20).map(([q, n]) => ({ q, n })),
    },
    embudo: [
      { paso: "Visitas", n: E.visitas, pct: 100 },
      { paso: "Vieron un producto", n: E.vio_producto, pct: pct(E.vio_producto, E.visitas) },
      { paso: "Agregaron al carrito", n: E.agrego, pct: pct(E.agrego, E.visitas) },
      { paso: "Abrieron el carrito", n: E.abrio_carrito, pct: pct(E.abrio_carrito, E.visitas) },
      { paso: "Pulsaron «Enviar por WhatsApp»", n: E.whatsapp, pct: pct(E.whatsapp, E.visitas) },
    ],
    abandono: {
      visitas_con_carrito: E.agrego,
      visitas_sin_envio: T.carrito.visitas_con_abandono,
      tasa_estimada_pct: pct(T.carrito.visitas_con_abandono, E.agrego),
      salidas_con_carrito: T.carrito.salidas_con_carrito,
      importe_salidas_cents: T.carrito.importe_salidas_cents,
    },
    intencion_whatsapp: {
      clics: T.whatsapp.clics, visitas: T.whatsapp.visitas, unidades: T.whatsapp.unidades,
      importe_potencial_cents: T.whatsapp.importe_cents, importe_promo_cents: T.whatsapp.importe_promo_cents,
      ticket_medio_cents: ticket,
    },
    promociones: {
      visitas_vieron_ofertas: T.promociones.visitas_vieron_ofertas,
      clics_en_ofertas: T.promociones.clics_ofertas,
      vistas_productos_promo: T.promociones.vistas_promo,
      agregados_promo_unidades: T.promociones.agregados_promo_unidades,
      agregados_promo_cents: T.promociones.agregados_promo_cents,
      importe_promo_whatsapp_cents: T.whatsapp.importe_promo_cents,
      mas_vistos_promo: prod(top(T.promociones.productos_promo_vistos, 12)),
    },
    campanas: Object.entries(T.campanas).map(([c, x]) => ({ campana: c, ...x, conversion_pct: pct(x.whatsapp, x.visitas) })).sort((a, b) => b.visitas - a.visitas),
  };
}
