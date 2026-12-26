// Catálogo para imprimir / guardar como PDF (compatibilidad con los enlaces v1.1:
// ?print=1&scope=all|filtered&catId=ID&q=texto). Usa el diálogo de impresión del navegador.
import React, { useEffect, useMemo } from "react";
import { filterProducts } from "../lib/search";
import { formatPrice, formatSyncTime, imgBase } from "../lib/storeData";
import { BRAND, waLink } from "../lib/brand";
import { BrandMark } from "./Icons";
import { priceInfo, untilText } from "../lib/pricing";
import { useReferenceMode } from "../lib/referenceMode";

function waitForImages(timeoutMs = 12000) {
  const imgs = Array.from(document.querySelectorAll(".print-view img"));
  const pending = imgs.filter((i) => !i.complete).map((i) => new Promise((r) => { i.onload = r; i.onerror = r; }));
  return Promise.race([Promise.all(pending), new Promise((r) => setTimeout(r, timeoutMs))]);
}

export default function PrintView({ catalog }) {
  const { data, index, categoriesById } = catalog;
  const params = new URLSearchParams(window.location.search);
  const scope = params.get("scope") === "all" ? "all" : "filtered";
  const catId = Number.parseInt(params.get("catId") || params.get("categoria") || "0", 10) || 0;
  const q = (params.get("q") || "").slice(0, 100);
  const filtered = scope === "filtered" && (catId || q);

  const reference = useReferenceMode();
  const groups = useMemo(() => {
    const list = filterProducts(index, { q: filtered ? q : "", cat: filtered ? catId : 0, sort: "featured" });
    return data.categories
      .map((c) => ({ c, items: list.filter((p) => p.cat === c.id) }))
      .filter((g) => g.items.length);
  }, [index, data, q, catId, filtered]);

  useEffect(() => {
    let cancelled = false;
    document.title = `Catálogo — ${BRAND.name}`;
    waitForImages().then(() => { if (!cancelled && params.get("auto") !== "0") window.print(); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const title = filtered ? (q ? `Resultados para «${q}»` : categoriesById.get(catId)?.name || "Catálogo") : "Catálogo de productos";
  const today = new Date().toLocaleDateString("es-PE", { day: "numeric", month: "long", year: "numeric" });

  return (
    <div className="print-view wrap" data-testid="print-view">
      <div className="no-print notice notice--info" style={{ marginTop: 16 }}>
        <span>Vista para imprimir o guardar como PDF. <button type="button" className="link-btn" onClick={() => window.print()}>Imprimir / Guardar PDF</button> · <a className="link-btn" href="/">Volver a la tienda</a></span>
      </div>
      <div className="print-cover print-keep">
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <BrandMark className="brand-mark" />
          <div>
            <h1>{BRAND.name}</h1>
            <p>{title} · {today}</p>
          </div>
        </div>
        <p style={{ marginTop: 14 }}>{BRAND.slogan} Pedidos por WhatsApp: +{BRAND.whatsapp.replace(/^51/, "51 ")}. Precios en soles, sujetos a confirmación de disponibilidad.{reference && catalog.syncedAt ? ` Catálogo de referencia de las ${formatSyncTime(catalog.syncedAt)}: precios referenciales.` : ""}</p>
      </div>
      {!filtered && (
        <div className="print-keep">
          <div className="print-title">Índice</div>
          <div className="print-index">
            {groups.map((g) => <div key={g.c.id}><strong>{g.c.name}</strong><br /><span style={{ color: "var(--ink-3)", fontSize: 13 }}>{g.items.length} productos</span></div>)}
          </div>
        </div>
      )}
      {groups.map((g, gi) => (
        <section key={g.c.id} className={gi === 0 && filtered ? "" : "print-break"}>
          <div className="print-title">{g.c.name}</div>
          <div className="grid">
            {g.items.map((p) => (
              <article key={p.id} className="card print-keep">
                <span className="pimg is-loaded">
                  <img src={`${imgBase(data, p.id)}_256?unique=${p.v}`} alt={p.name} width={256} height={256} loading="eager" decoding="sync" />
                </span>
                <div className="card-body">
                  <span className="card-name" style={{ minHeight: 0 }}>{p.name}</span>
                  <span className="card-cat">Código #{p.id}</span>
                  {(() => { const pi = priceInfo(p); return pi.promo
                    ? <span className="card-price card-price--promo"><span className="price-now">{formatPrice(pi.price)}</span> <s className="price-was">{formatPrice(pi.regular)}</s><small className="promo-meta">{untilText(pi.until)}</small></span>
                    : <span className="card-price">{formatPrice(pi.price)}</span>; })()}
                  <a className="print-wa" href={waLink(`Hola, ${BRAND.name}. Me interesa: ${p.name} (Código #${p.id}).`)}>Pedir por WhatsApp</a>
                </div>
              </article>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
