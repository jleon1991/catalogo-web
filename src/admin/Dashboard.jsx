// Panel privado de analítica comercial (Storefront v2.3).
// Dos bloques que nunca se mezclan: INTENCIÓN DE COMPRA (web, anónima) y VENTA CONFIRMADA (Odoo).
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { formatSoles } from "../lib/pricing.js";

const TOKEN_KEY = "ltc_analitica_token"; // sessionStorage: solo esta pestaña, se borra al cerrarla
// Mismo formato que la tienda («S/ 1.351,00»), aceptado para la v2.1.
const soles = (cents) => formatSoles(Number(cents || 0) / 100);
const num = (n) => String(Math.round(Number(n || 0))).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
const pctTxt = (p) => (p == null ? "—" : `${String(p).replace(".", ",")} %`);
const limaToday = () => new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10);
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const fmtDay = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

const PRESETS = [
  { id: "hoy", label: "Hoy", range: (t) => [t, t] },
  { id: "7", label: "7 días", range: (t) => [addDays(t, -6), t] },
  { id: "30", label: "30 días", range: (t) => [addDays(t, -29), t] },
  { id: "campana", label: "Liquidación 04–17/01", range: () => ["2027-01-04", "2027-01-17"] },
];

function Login({ onToken, error }) {
  const [clave, setClave] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(error || "");
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setMsg("");
    try {
      const r = await fetch("/api/analytics-login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ clave }), credentials: "same-origin" });
      const j = await r.json().catch(() => ({}));
      if (r.ok && j.token) { sessionStorage.setItem(TOKEN_KEY, j.token); onToken(j.token); }
      else if (r.ok && j.modo === "abierto-preview") onToken(null);
      else setMsg(j.error || "No se pudo iniciar sesión");
    } catch { setMsg("Sin conexión"); }
    setClave("");
    setBusy(false);
  };
  return (
    <main className="a-login">
      <form onSubmit={submit} className="a-card" data-testid="admin-login">
        <h1>Analítica comercial</h1>
        <p className="a-muted">Panel privado de La Tiendita de Cris.</p>
        <label htmlFor="clave">Clave del administrador</label>
        <input id="clave" type="password" autoComplete="current-password" value={clave} onChange={(e) => setClave(e.target.value)} required maxLength={200} />
        {msg && <p className="a-err" role="alert" data-testid="admin-login-error">{msg}</p>}
        <button type="submit" disabled={busy || !clave}>{busy ? "Verificando…" : "Entrar"}</button>
      </form>
    </main>
  );
}

function Tile({ label, value, sub, kind = "intent", testid }) {
  return (
    <div className={`a-tile a-tile--${kind}`} data-testid={testid}>
      <span className="a-tile-l">{label}</span>
      <strong className="a-tile-v">{value}</strong>
      {sub && <span className="a-tile-s">{sub}</span>}
    </div>
  );
}

/** Barras verticales de una sola serie (visitas por día). */
function DayBars({ rows, testid }) {
  // Barras HTML de altura fija: el texto no se escala con el ancho de la pantalla.
  const max = Math.max(1, ...rows.map((r) => r.n));
  const every = rows.length <= 8 ? 1 : Math.ceil(rows.length / 6);
  const last = rows.length - 1;
  return (
    <div className="a-chart" data-testid={testid} role="img" aria-label={`Visitas por día: ${rows.map((r) => `${fmtDay(r.dia)} ${num(r.n)}`).join(", ")}`}>
      <div className="a-bars">
        {rows.map((r, i) => (
          <div className="a-col" key={r.dia} title={`${fmtDay(r.dia)}: ${num(r.n)} visitas`}>
            <span className="a-col-v">{r.n === max && r.n > 0 ? num(r.n) : ""}</span>
            <span className="a-col-b" style={{ height: `${r.n ? Math.max(2, Math.round((r.n / max) * 140)) : 0}px` }} />
            <span className={`a-col-t${i === 0 ? " is-first" : i === last ? " is-last" : ""}`}>{i === last || (i % every === 0 && last - i >= every / 2) ? fmtDay(r.dia) : ""}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Tabla con barra en línea (una sola serie, valores visibles). */
function BarTable({ rows, label = "Producto", valueLabel, render = (r) => r.nombre, value = (r) => r.n, fmt = num, testid, empty = "Sin datos en el período" }) {
  const max = Math.max(1, ...rows.map(value));
  if (!rows.length) return <p className="a-muted" data-testid={testid}>{empty}</p>;
  return (
    <table className="a-table" data-testid={testid}>
      <thead><tr><th scope="col">{label}</th><th scope="col" className="a-num">{valueLabel}</th></tr></thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i}>
            <td>
              <span className="a-name">{render(r)}{r.promo ? <span className="a-chip">promoción</span> : null}</span>
              <span className="a-inline" aria-hidden="true"><span style={{ width: `${(value(r) / max) * 100}%` }} /></span>
            </td>
            <td className="a-num">{fmt(value(r))}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Funnel({ steps }) {
  return (
    <ol className="a-funnel" data-testid="funnel">
      {steps.map((s) => (
        <li key={s.paso}>
          <span className="a-f-l">{s.paso}</span>
          <span className="a-f-bar" aria-hidden="true"><span style={{ width: `${Math.max(s.pct || 0, s.n ? 1 : 0)}%` }} /></span>
          <span className="a-f-v">{num(s.n)} <small>{pctTxt(s.pct)}</small></span>
        </li>
      ))}
    </ol>
  );
}

export default function Dashboard() {
  const [token, setToken] = useState(() => sessionStorage.getItem(TOKEN_KEY));
  const [needLogin, setNeedLogin] = useState(false);
  const [preset, setPreset] = useState("7");
  const [range, setRange] = useState(() => PRESETS[1].range(limaToday()));
  const [data, setData] = useState(null);
  const [state, setState] = useState({ loading: true, error: null });

  const load = useCallback(async () => {
    setState({ loading: true, error: null });
    try {
      const r = await fetch(`/api/analytics-report?desde=${range[0]}&hasta=${range[1]}`, { headers: token ? { authorization: `Bearer ${token}` } : {}, credentials: "same-origin" });
      if (r.status === 401) { sessionStorage.removeItem(TOKEN_KEY); setToken(null); setNeedLogin(true); setState({ loading: false, error: null }); return; }
      const j = await r.json().catch(() => ({}));
      if (r.status === 503) { setState({ loading: false, error: "El panel todavía no está configurado en este entorno (falta la clave del administrador)." }); return; }
      if (!r.ok) { setState({ loading: false, error: j.error || "No se pudo cargar el informe" }); return; }
      setNeedLogin(false);
      setData(j);
      setState({ loading: false, error: null });
    } catch { setState({ loading: false, error: "Sin conexión" }); }
  }, [range, token]);

  useEffect(() => { load(); }, [load]);

  const choose = (p) => { setPreset(p.id); setRange(p.range(limaToday())); };
  const I = data?.intencion, V = data?.ventas_odoo;
  const salesDays = useMemo(() => {
    if (!data) return [];
    const by = new Map((I?.visitas_por_dia || []).map((r) => [r.dia, { dia: r.dia, visitas: r.n }]));
    for (const [d, x] of Object.entries(V?.dias || {})) by.set(d, { ...(by.get(d) || { dia: d, visitas: 0 }), ventas: x });
    return [...by.values()].sort((a, b) => a.dia.localeCompare(b.dia));
  }, [data, I, V]);

  if (needLogin) return <Login onToken={(t) => { setToken(t); setNeedLogin(false); }} />;

  return (
    <div className="a-wrap">
      <header className="a-head">
        <div>
          <h1>Analítica comercial</h1>
          <p className="a-muted">Privado · datos anónimos · sin cookies · hora de Lima</p>
        </div>
        <div className="a-filters" role="group" aria-label="Período">
          {PRESETS.map((p) => (
            <button key={p.id} type="button" className={preset === p.id ? "is-on" : ""} aria-pressed={preset === p.id} onClick={() => choose(p)} data-testid={`preset-${p.id}`}>{p.label}</button>
          ))}
          <label className="a-date">Desde <input type="date" value={range[0]} max={range[1]} onChange={(e) => { setPreset(""); setRange([e.target.value, range[1]]); }} /></label>
          <label className="a-date">Hasta <input type="date" value={range[1]} min={range[0]} onChange={(e) => { setPreset(""); setRange([range[0], e.target.value]); }} /></label>
          {token && <button type="button" className="a-link" onClick={() => { sessionStorage.removeItem(TOKEN_KEY); setToken(null); setNeedLogin(true); }}>Salir</button>}
        </div>
      </header>

      <div className="a-note" role="note" data-testid="intent-vs-sale">
        <strong>Intención de compra ≠ venta.</strong> Los bloques azules miden lo que pasa en la web (visitas, carritos y clics en «Enviar por WhatsApp»). El bloque verde son <strong>ventas confirmadas en Odoo</strong> (todos los canales). Un pedido enviado por WhatsApp solo es venta cuando se registra en Odoo.
      </div>

      {state.error && <p className="a-err" role="alert" data-testid="admin-error">{state.error}</p>}
      {state.loading && !data && <p className="a-muted" data-testid="admin-loading">Cargando…</p>}

      {I && (
        <>
          <section aria-labelledby="h-int" data-testid="block-intent">
            <h2 id="h-int" className="a-h2 a-h2--intent">Intención de compra (web)</h2>
            <div className="a-tiles">
              <Tile label="Visitas" value={num(I.resumen.visitas)} testid="kpi-visitas" />
              <Tile label="Vistas de producto" value={num(I.resumen.vistas_producto)} testid="kpi-vistas" />
              <Tile label="Unidades agregadas al carrito" value={num(I.resumen.agregados_unidades)} testid="kpi-agregados" />
              <Tile label="Clics «Enviar por WhatsApp»" value={num(I.resumen.clics_whatsapp)} testid="kpi-whatsapp" />
              <Tile label="Importe potencial enviado a WhatsApp" value={soles(I.resumen.importe_potencial_cents)} sub={`Ticket potencial medio ${soles(I.resumen.ticket_potencial_medio_cents)} · no es venta`} testid="kpi-importe" />
            </div>
          </section>

          <section aria-labelledby="h-sale" data-testid="block-sales">
            <h2 id="h-sale" className="a-h2 a-h2--sale">Venta confirmada (Odoo)</h2>
            {V?.error ? <p className="a-err" data-testid="sales-error">{V.error}</p> : (
              <div className="a-tiles">
                <Tile kind="sale" label="Pedidos confirmados" value={num(V?.pedidos)} sub="Tienda física y pedidos registrados" testid="kpi-pedidos-odoo" />
                <Tile kind="sale" label="Importe confirmado" value={soles(V?.total_cents)} sub="Todos los canales · no atribuido a la web" testid="kpi-ventas-odoo" />
              </div>
            )}
          </section>

          <div className="a-grid">
            <section className="a-card a-span2" aria-labelledby="h-vd">
              <h3 id="h-vd">Visitas diarias</h3>
              <DayBars rows={I.visitas_por_dia} testid="chart-visitas" />
              <table className="a-table a-compact" data-testid="table-dias">
                <thead>
                  <tr><th scope="col">Día</th><th scope="col" className="a-num">Visitas (web)</th><th scope="col" className="a-num a-sale">Pedidos Odoo</th><th scope="col" className="a-num a-sale">Venta confirmada</th></tr>
                </thead>
                <tbody>
                  {salesDays.map((r) => (
                    <tr key={r.dia}>
                      <td>{fmtDay(r.dia)}</td>
                      <td className="a-num">{num(r.visitas)}</td>
                      <td className="a-num a-sale">{r.ventas ? num(r.ventas.pos_pedidos + r.ventas.venta_pedidos) : "0"}</td>
                      <td className="a-num a-sale">{soles(r.ventas ? r.ventas.pos_cents + r.ventas.venta_cents : 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>

            <section className="a-card" aria-labelledby="h-fun">
              <h3 id="h-fun">Embudo de conversión (intención)</h3>
              <Funnel steps={I.embudo} />
              <p className="a-muted a-small">Abandono estimado: <b data-testid="abandono">{pctTxt(I.abandono.tasa_estimada_pct)}</b> ({num(I.abandono.visitas_sin_envio)} de {num(I.abandono.visitas_con_carrito)} visitas con carrito no pulsaron «Enviar»). Salidas con carrito: {num(I.abandono.salidas_con_carrito)} · {soles(I.abandono.importe_salidas_cents)}.</p>
            </section>

            <section className="a-card" aria-labelledby="h-mv">
              <h3 id="h-mv">Productos más vistos</h3>
              <BarTable rows={I.mas_vistos} valueLabel="Vistas" testid="top-vistos" />
            </section>

            <section className="a-card" aria-labelledby="h-ma">
              <h3 id="h-ma">Más agregados al carrito</h3>
              <BarTable rows={I.mas_agregados} valueLabel="Unidades" testid="top-agregados" />
            </section>

            <section className="a-card" aria-labelledby="h-mw">
              <h3 id="h-mw">Más enviados a WhatsApp</h3>
              <BarTable rows={I.mas_en_whatsapp} valueLabel="Unidades" testid="top-whatsapp" />
            </section>

            <section className="a-card" aria-labelledby="h-cat">
              <h3 id="h-cat">Categorías con mayor interés</h3>
              <BarTable rows={I.categorias} label="Categoría" valueLabel="Consultas + vistas" value={(r) => r.consultas + r.vistas_productos} render={(r) => `${r.nombre} (${num(r.consultas)} consultas · ${num(r.vistas_productos)} vistas)`} testid="top-categorias" />
            </section>

            <section className="a-card" aria-labelledby="h-bus">
              <h3 id="h-bus">Búsquedas</h3>
              <p className="a-small">{num(I.busquedas.total)} búsquedas · <b data-testid="busquedas-sin">{num(I.busquedas.sin_resultados)}</b> sin resultados · {num(I.busquedas.omitidas_por_privacidad)} omitidas por privacidad</p>
              <h4>Sin resultados (oportunidades)</h4>
              <BarTable rows={I.busquedas.top_sin_resultados} label="Término buscado" render={(r) => r.q} valueLabel="Veces" testid="top-sin-resultados" empty="Ninguna" />
              <h4>Más buscadas</h4>
              <BarTable rows={I.busquedas.top} label="Término buscado" render={(r) => r.q} valueLabel="Veces" testid="top-busquedas" />
            </section>

            <section className="a-card a-span2" aria-labelledby="h-camp" data-testid="block-campaigns">
              <h3 id="h-camp">Efectividad de promociones y campañas</h3>
              <div className="a-tiles a-tiles--sm">
                <Tile label="Visitas que vieron «Ofertas»" value={num(I.promociones.visitas_vieron_ofertas)} testid="kpi-vieron-ofertas" />
                <Tile label="Clics en ofertas" value={num(I.promociones.clics_en_ofertas)} testid="kpi-clics-ofertas" />
                <Tile label="Vistas de productos en promoción" value={num(I.promociones.vistas_productos_promo)} />
                <Tile label="Unidades en promoción agregadas" value={num(I.promociones.agregados_promo_unidades)} sub={soles(I.promociones.agregados_promo_cents)} />
                <Tile label="Importe en promoción enviado a WhatsApp" value={soles(I.promociones.importe_promo_whatsapp_cents)} sub="intención · no es venta" testid="kpi-promo-wa" />
              </div>
              <div className="a-cols">
                <div>
                  <h4>Campañas con enlace etiquetado (utm_campaign)</h4>
                  {I.campanas.length ? (
                    <table className="a-table a-compact" data-testid="table-campanas">
                      <thead><tr><th scope="col">Campaña</th><th scope="col" className="a-num">Visitas</th><th scope="col" className="a-num">Agregaron</th><th scope="col" className="a-num">WhatsApp</th><th scope="col" className="a-num">Conversión</th><th scope="col" className="a-num">Importe potencial</th></tr></thead>
                      <tbody>{I.campanas.map((c) => <tr key={c.campana}><td>{c.campana}</td><td className="a-num">{num(c.visitas)}</td><td className="a-num">{num(c.agregaron)}</td><td className="a-num">{num(c.whatsapp)}</td><td className="a-num">{pctTxt(c.conversion_pct)}</td><td className="a-num">{soles(c.importe_cents)}</td></tr>)}</tbody>
                    </table>
                  ) : <p className="a-muted">Sin visitas con <code>utm_campaign</code>. Comparte los enlaces de campaña con <code>?utm_campaign=nombre&amp;utm_source=whatsapp</code>.</p>}
                </div>
                <div>
                  <h4 className="a-sale">Productos en promoción vendidos en tienda (Odoo, confirmado)</h4>
                  {V?.productos_campana_pos?.length ? (
                    <BarTable rows={V.productos_campana_pos} value={(r) => r.importe_cents} fmt={soles} valueLabel="Venta confirmada" render={(r) => `${r.nombre} · ${num(r.unidades)} u.`} testid="table-campana-odoo" />
                  ) : <p className="a-muted" data-testid="table-campana-odoo">{data.campana_productos.length ? "Sin ventas confirmadas de estos productos en el período." : "No hay productos con promoción en el período."}</p>}
                </div>
              </div>
            </section>

            <section className="a-card" aria-labelledby="h-proc">
              <h3 id="h-proc">Procedencia y dispositivo</h3>
              <table className="a-table a-compact">
                <tbody>
                  {Object.entries(I.procedencia).sort((a, b) => b[1] - a[1]).map(([k, n]) => <tr key={k}><td>{k}</td><td className="a-num">{num(n)}</td></tr>)}
                  {Object.entries(I.dispositivo).map(([k, n]) => <tr key={k}><td>{k === "m" ? "móvil" : k === "d" ? "escritorio" : "sin dato"}</td><td className="a-num">{num(n)}</td></tr>)}
                </tbody>
              </table>
            </section>
          </div>

          <footer className="a-foot">
            {data.notas.map((n) => <p key={n}>{n}</p>)}
            <p>Período {data.rango.desde} – {data.rango.hasta} · generado {new Date(data.generado).toLocaleString("es-PE", { timeZone: "America/Lima" })} · {data.tecnico.ms} ms</p>
          </footer>
        </>
      )}
    </div>
  );
}
