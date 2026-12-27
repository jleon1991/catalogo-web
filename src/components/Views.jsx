// Vistas: inicio (secciones comerciales) y listado (búsqueda, categoría, filtros, orden).
import React, { useEffect, useMemo, useRef, useState } from "react";
import ProductCard, { CardSkeleton } from "./ProductCard";
import ProductImage from "./ProductImage";
import { IconAlert, IconArrow, IconBox, IconClose, IconRefresh, IconSearch, IconWhatsApp } from "./Icons";
import { filterProducts, SORTS } from "../lib/search";
import { href, navigate, useRoute } from "../lib/router";
import { BUDGET_MAX, HOME_LIMIT, SECTION_INFO, imgBase, isNew, sectionItems } from "../lib/storeData";
import { BRAND, waLink } from "../lib/brand";
import { AGED_NOTICE_MS, catalogAge, retryCatalog } from "../lib/catalogStore";
import { formatSyncTime } from "../lib/storeData";
import { useReferenceMode } from "../lib/referenceMode";
import { usePromoClock } from "../lib/promoClock";
import { track } from "../lib/analytics";

// Vuelve a pintar cada cierto tiempo (para textos relativos como «hace 3 min»).
function useTicker(ms) {
  const [, setN] = useState(0);
  useEffect(() => { const t = setInterval(() => setN((n) => n + 1), ms); return () => clearInterval(t); }, [ms]);
}

const PAGE = 40;
const CARD_SIZES = "(max-width: 767px) 46vw, (max-width: 1023px) 31vw, (max-width: 1179px) 23vw, 232px";
const RAIL_SIZES = "(max-width: 767px) 44vw, (max-width: 1023px) 31vw, (max-width: 1179px) 23vw, 232px";

const go = (patch, opts = { reset: true }) => (e) => {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) return;
  e.preventDefault();
  navigate(patch, opts);
};

/* ---------- estados ---------- */

export function CatalogError({ onRetry }) {
  return (
    <div className="state state--error" role="alert" data-testid="catalog-error">
      <div className="state-icon"><IconAlert /></div>
      <h2>No pudimos cargar el catálogo</h2>
      <p>Puede ser un problema de conexión. Vuelve a intentarlo en unos segundos; si continúa, escríbenos y te ayudamos con tu pedido.</p>
      <div className="state-actions">
        <button type="button" className="btn btn-primary" onClick={onRetry}><IconRefresh /> Reintentar</button>
        <a className="btn btn-wa-ghost" href={waLink(`Hola, ${BRAND.name}. No pude abrir el catálogo web.`)} target="_blank" rel="noreferrer"><IconWhatsApp size={18} /> Escribir por WhatsApp</a>
      </div>
    </div>
  );
}

export function StaleNotice({ catalog }) {
  useTicker(30_000);
  const { status } = catalog;
  const synced = catalog.syncedAt ? formatSyncTime(catalog.syncedAt) : null;
  if (status === "reference") {
    return (
      <div className="notice notice--warn no-print" role="alert" data-testid="reference-notice">
        <IconAlert size={18} />
        <span>
          <b>La información podría no estar actualizada.</b> No pudimos actualizar el catálogo desde las {synced}: lo mostramos solo como referencia. Los precios son referenciales y la disponibilidad no está confirmada; al enviar tu pedido la verificamos en línea.{" "}
          <button type="button" className="link-btn" onClick={() => retryCatalog()}>Actualizar</button>
        </span>
      </div>
    );
  }
  if (status === "stale" || status === "expired") {
    return (
      <div className={`notice ${status === "expired" ? "notice--err" : "notice--warn"} no-print`} role="status" data-testid="stale-notice">
        <IconAlert size={18} />
        <span>
          {status === "expired"
            ? "No pudimos actualizar el catálogo desde hace varios minutos. La disponibilidad se confirmará al enviar tu pedido."
            : `Estamos teniendo problemas para actualizar el catálogo. Mostramos la información de las ${synced}.`}{" "}
          <button type="button" className="link-btn" onClick={() => retryCatalog()}>Actualizar</button>
        </span>
      </div>
    );
  }
  // Catálogo servido desde la caché con algunos minutos: se informa sin bloquear (se renueva solo).
  const age = catalogAge(catalog);
  if (status === "ready" && Number.isFinite(age) && age >= AGED_NOTICE_MS) {
    const min = Math.floor(age / 60_000);
    return (
      <div className="notice notice--info no-print" role="status" data-testid="catalog-age">
        <span>Inventario actualizado hace {min} min ({synced}). La disponibilidad se confirma al enviar tu pedido.</span>
      </div>
    );
  }
  return null;
}

export function SkeletonGrid({ n = 10 }) {
  return (
    <div className="grid grid--5" aria-busy="true" aria-label="Cargando productos">
      {Array.from({ length: n }, (_, i) => <CardSkeleton key={i} />)}
    </div>
  );
}

/* ---------- inicio ---------- */

function Banner({ catalog }) {
  const reference = useReferenceMode();
  const { data } = catalog;
  const picks = useMemo(() => {
    // Tres productos destacados con foto propia y de categorías distintas.
    const seen = new Set();
    const out = [];
    for (const p of sectionItems("destacados", data)) {
      if (p.ni || seen.has(p.cat)) continue;
      seen.add(p.cat);
      out.push(p);
      if (out.length === 3) break;
    }
    return out;
  }, [data]);
  return (
    <section className="banner" aria-labelledby="banner-title">
      <div className="banner-txt">
        <h1 id="banner-title">Todo para tu día a día, en un solo lugar</h1>
        <p>Elige tus productos, arma tu carrito y envía tu pedido por WhatsApp.</p>
        <a className="btn btn-light" href={href({ all: true })} onClick={go({ all: true })}><span>Ver todo<span className="hide-m"> el catálogo</span></span> <IconArrow /></a>
        <ul className="banner-facts">
          <li><b>{data.total}</b> {reference ? "productos en el catálogo" : "productos disponibles"}</li>
          <li><b>{data.categories.filter((c) => c.count > 0).length}</b> categorías</li>
          <li>Pedido directo por <b>WhatsApp</b></li>
        </ul>
      </div>
      <div className="banner-imgs" aria-hidden="true">
        {picks.map((p) => (
          <span className="banner-img" key={p.id}>
            <ProductImage base={imgBase(data, p.id)} version={p.v} id={p.id} variant="banner" sizes="136px" maxSize={512} priority />
          </span>
        ))}
      </div>
    </section>
  );
}

function Section({ id, title, subtitle, items, catalog, seeAll, rail = true, priorityCount = 0, clock = 0, className = "" }) {
  if (!items.length) return null;
  const { data, categoriesById } = catalog;
  return (
    <section className={`sec${className ? ` ${className}` : ""}`} aria-labelledby={`sec-${id}`} data-testid={`section-${id}`}>
      <div className="sec-head">
        <div>
          <h2 id={`sec-${id}`}>{title}</h2>
          {subtitle && <p>{subtitle}</p>}
        </div>
        {seeAll && (
          <a className="see-all" href={href(seeAll)} onClick={go(seeAll)} aria-label={`Ver todo: ${title}`}>Ver todo <IconArrow /></a>
        )}
      </div>
      <div className={`grid grid--5${rail ? " rail" : ""}`}>
        {items.map((p, i) => (
          <ProductCard key={p.id} p={p} data={data} category={categoriesById.get(p.cat)} isNew={isNew(p, data.generatedAt)} priority={i < priorityCount} sizes={rail ? RAIL_SIZES : CARD_SIZES} clock={clock} />
        ))}
      </div>
    </section>
  );
}

export function HomeView({ catalog }) {
  const { data } = catalog;
  // Cambia exactamente al empezar o terminar una promoción: la sección de ofertas aparece y
  // desaparece sola, y las tarjetas recalculan precio y cinta.
  const at = usePromoClock(data);
  const clock = at.getTime();
  const offers = useMemo(() => sectionItems("ofertas", data, at), [data, at]);
  const featured = useMemo(() => sectionItems("destacados", data).slice(0, HOME_LIMIT), [data]);
  const newest = useMemo(() => {
    const f = new Set(featured.map((p) => p.id));
    return sectionItems("novedades", data).filter((p) => !f.has(p.id)).slice(0, HOME_LIMIT);
  }, [data, featured]);
  const gifts = useMemo(() => sectionItems("regalo", data, at).slice(0, HOME_LIMIT), [data, at]);
  const budget = useMemo(() => sectionItems("hasta50", data, at).slice(0, HOME_LIMIT), [data, at]);
  const cats = data.categories.filter((c) => c.count > 0);

  return (
    <>
      <Banner catalog={catalog} />
      <Section id="ofertas" title={SECTION_INFO.ofertas.title} subtitle={`${offers.length} ${offers.length === 1 ? "producto" : "productos"} con precio rebajado por tiempo limitado, hasta agotar stock`} items={offers.slice(0, HOME_LIMIT)} catalog={catalog} seeAll={offers.length > HOME_LIMIT ? { section: "ofertas" } : null} clock={clock} className="sec--ofertas" priorityCount={5} />
      <Section id="destacados" title="Destacados" subtitle="Selección de la tienda" items={featured} catalog={catalog} seeAll={{ section: "destacados" }} rail={false} priorityCount={offers.length ? 0 : 5} clock={clock} />
      <Section id="novedades" title="Novedades" subtitle="Lo último que llegó" items={newest} catalog={catalog} seeAll={{ section: "novedades" }} clock={clock} />
      <Section id="regalo" title="Ideas para regalar" subtitle="Opciones de distintas categorías, desde S/ 30" items={gifts} catalog={catalog} seeAll={{ section: "regalo" }} clock={clock} />
      <Section id="hasta50" title={`Hasta S/ ${BUDGET_MAX}`} subtitle="Productos a precios accesibles" items={budget} catalog={catalog} seeAll={{ section: "hasta50" }} clock={clock} />
      {cats.map((c) => {
        const items = data.items.filter((p) => p.cat === c.id).slice(0, HOME_LIMIT);
        return <Section key={c.id} id={`cat-${c.id}`} title={c.name} subtitle={`${c.count} productos`} items={items} catalog={catalog} seeAll={{ cat: c.id }} clock={clock} />;
      })}
    </>
  );
}

/* ---------- listado ---------- */

function PriceFilter({ route }) {
  const [min, setMin] = useState(route.min ?? "");
  const [max, setMax] = useState(route.max ?? "");
  useEffect(() => { setMin(route.min ?? ""); setMax(route.max ?? ""); }, [route.min, route.max]);
  const apply = (e) => {
    e.preventDefault();
    const toNum = (v) => { if (v === "" || v == null) return null; const n = Number(String(v).replace(",", ".")); return Number.isFinite(n) && n >= 0 ? n : null; };
    let a = toNum(min), b = toNum(max);
    if (a != null && b != null && a > b) [a, b] = [b, a];
    navigate({ min: a, max: b }, { scroll: false });
  };
  return (
    <form className="price-range" onSubmit={apply} aria-label="Filtrar por precio">
      <label><span className="field-label">Precio mín. (S/)</span><input type="number" inputMode="decimal" min="0" step="any" value={min} onChange={(e) => setMin(e.target.value)} data-testid="price-min" /></label>
      <label><span className="field-label">Precio máx. (S/)</span><input type="number" inputMode="decimal" min="0" step="any" value={max} onChange={(e) => setMax(e.target.value)} data-testid="price-max" /></label>
      <button type="submit" className="btn btn-ghost" data-testid="price-apply">Aplicar</button>
    </form>
  );
}

export function ListingView({ catalog }) {
  const route = useRoute();
  const { data, index, categoriesById } = catalog;
  const [limit, setLimit] = useState(PAGE);
  const [showFilters, setShowFilters] = useState(route.min != null || route.max != null);
  const sentinel = useRef(null);
  const at = usePromoClock(data);
  const clock = at.getTime();

  const base = useMemo(() => {
    if (!route.section) return null;
    const ids = new Set(sectionItems(route.section, data, at).map((p) => p.id));
    return index.filter((e) => ids.has(e.p.id));
  }, [route.section, data, index, at]);

  const results = useMemo(() => {
    const sectionSort = route.section ? SECTION_INFO[route.section].sort : "";
    const list = filterProducts(base || index, { q: route.q, cat: route.cat, min: route.min, max: route.max, sort: route.sort || (route.q ? "" : sectionSort), at });
    if ((route.section === "regalo" || route.section === "ofertas") && !route.sort && !route.q) {
      const order = new Map(sectionItems(route.section, data, at).map((p, i) => [p.id, i]));
      return [...list].sort((a, b) => order.get(a.id) - order.get(b.id));
    }
    return list;
  }, [base, index, route.q, route.cat, route.min, route.max, route.sort, route.section, data, at]);

  useEffect(() => { setLimit(PAGE); }, [route.q, route.cat, route.min, route.max, route.sort, route.section]);

  // Analítica: búsqueda realizada (cuando se deja de escribir 1,2 s) y si tuvo resultados.
  const nResults = results.length;
  useEffect(() => {
    if (!route.q || route.q.trim().length < 2) return undefined;
    const t = setTimeout(() => track("busqueda", { q: route.q, r: nResults }), 1200);
    return () => clearTimeout(t);
  }, [route.q, nResults]);

  // Carga progresiva al hacer scroll (con botón accesible como alternativa).
  useEffect(() => {
    const el = sentinel.current;
    if (!el || limit >= results.length) return undefined;
    const io = new IntersectionObserver((ents) => { if (ents.some((x) => x.isIntersecting)) setLimit((l) => l + PAGE); }, { rootMargin: "800px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [limit, results.length]);

  const category = route.cat ? categoriesById.get(route.cat) : null;
  const title = route.q
    ? `Resultados para «${route.q}»`
    : route.section ? SECTION_INFO[route.section].title
    : category ? category.name
    : "Todo el catálogo";
  const hasFilters = !!(route.q || route.cat || route.min != null || route.max != null || route.sort || route.section);
  const effectiveSort = route.sort || (route.q ? "relevance" : route.section ? (SECTION_INFO[route.section].sort || "featured") : "featured");

  useEffect(() => {
    const prev = document.title;
    document.title = `${title} — ${BRAND.name}`;
    return () => { document.title = prev; };
  }, [title]);

  return (
    <div data-testid="listing">
      <nav className="crumbs" aria-label="Ruta de navegación">
        <a href="/" onClick={go({})}>Inicio</a><span aria-hidden="true">›</span>
        <span aria-current="page">{title}</span>
      </nav>
      <div className="list-head">
        <div>
          <h1>{title}</h1>
          <p className="list-count" aria-live="polite" data-testid="result-count">
            {results.length} {results.length === 1 ? "producto" : "productos"}
            {route.q && category ? ` en ${category.name}` : ""}
          </p>
        </div>
      </div>

      <div className="toolbar no-print">
        <label>
          <span className="sr-only">Ordenar por</span>
          <select className="select" value={effectiveSort} onChange={(e) => navigate({ sort: e.target.value }, { scroll: false })} data-testid="sort-select" aria-label="Ordenar por">
            {Object.entries(SORTS).filter(([k]) => k !== "relevance" || route.q).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
        </label>
        <label>
          <span className="sr-only">Categoría</span>
          <select className="select" value={route.cat || 0} onChange={(e) => navigate({ cat: Number(e.target.value) || 0 }, { scroll: false })} data-testid="category-select" aria-label="Categoría">
            <option value={0}>Todas las categorías</option>
            {data.categories.filter((c) => c.count > 0).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <button type="button" className="chip" aria-pressed={showFilters} aria-expanded={showFilters} onClick={() => setShowFilters((s) => !s)} data-testid="toggle-price">
          Precio{route.min != null || route.max != null ? " ·" : ""}
        </button>
        {hasFilters && (
          <button type="button" className="chip chip-x" onClick={() => navigate({ all: true }, { reset: true, scroll: false })} data-testid="clear-filters">
            <IconClose size={14} /> Limpiar filtros
          </button>
        )}
      </div>
      {showFilters && <div className="filters no-print"><PriceFilter route={route} /></div>}

      {results.length === 0 && route.section === "ofertas" && !route.q && !route.cat && route.min == null && route.max == null ? (
        <div className="state" data-testid="no-offers">
          <div className="state-icon"><IconBox /></div>
          <h2>En este momento no hay ofertas vigentes</h2>
          <p>Las ofertas y remates aparecen aquí mientras están vigentes. Mientras tanto, mira todo el catálogo o pregúntanos por WhatsApp.</p>
          <div className="state-actions">
            <button type="button" className="btn btn-primary" onClick={() => navigate({ all: true }, { reset: true })}>Ver todo el catálogo</button>
            <a className="btn btn-wa-ghost" href={waLink(`Hola, ${BRAND.name}. ¿Tienen alguna oferta?`)} target="_blank" rel="noreferrer"><IconWhatsApp size={18} /> Preguntar por WhatsApp</a>
          </div>
        </div>
      ) : results.length === 0 ? (
        <div className="state" data-testid="no-results">
          <div className="state-icon">{route.q ? <IconSearch size={24} /> : <IconBox />}</div>
          <h2>{route.q ? `No encontramos productos para «${route.q}»` : "No hay productos con estos filtros"}</h2>
          <p>{route.q ? "Revisa la ortografía, usa menos palabras o busca por categoría." : "Prueba con otro rango de precio u otra categoría."} También puedes preguntarnos por WhatsApp.</p>
          <div className="state-actions">
            <button type="button" className="btn btn-primary" onClick={() => navigate({ all: true }, { reset: true })}>Ver todo el catálogo</button>
            <a className="btn btn-wa-ghost" href={waLink(`Hola, ${BRAND.name}. Busco ${route.q ? `«${route.q}»` : "un producto"}. ¿Lo tienen?`)} target="_blank" rel="noreferrer"><IconWhatsApp size={18} /> Preguntar por WhatsApp</a>
          </div>
        </div>
      ) : (
        <>
          <div className="grid grid--5" data-testid="product-grid">
            {results.slice(0, limit).map((p, i) => (
              <ProductCard key={p.id} p={p} data={data} category={categoriesById.get(p.cat)} isNew={isNew(p, data.generatedAt)} priority={i < 4} sizes={CARD_SIZES} clock={clock} />
            ))}
          </div>
          {limit < results.length && (
            <div className="load-more" ref={sentinel}>
              <span>Mostrando {Math.min(limit, results.length)} de {results.length}</span>
              <button type="button" className="btn btn-ghost" onClick={() => setLimit((l) => l + PAGE)} data-testid="load-more">Ver más productos</button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
