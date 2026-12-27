// Navegación de categorías, barra inferior móvil, hoja de categorías y pie de página.
import React from "react";
import ProductImage from "./ProductImage";
import { IconCart, IconClose, IconGrid, IconHome, IconPdf, IconStore, IconTag, IconWhatsApp } from "./Icons";
import { useCart } from "../cart/cartContext";
import { href, navigate, useRoute } from "../lib/router";
import { imgBase, formatSyncTime, offerItems } from "../lib/storeData";
import { usePromoClock } from "../lib/promoClock";
import { BRAND, waLink } from "../lib/brand";
import { useDialog } from "../lib/useDialog";
import { useReferenceMode } from "../lib/referenceMode";

const go = (patch) => (e) => {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) return;
  e.preventDefault();
  navigate(patch, { reset: true });
};

/** Portada de categoría: el catálogo entrega el id del producto representativo. */
function coverOf(catalog, c) {
  const p = c.cover ? catalog.byId.get(c.cover) : null;
  return p && !p.ni ? p : null;
}

/** Número de productos con promoción vigente (0 = no hay ofertas y no se muestra el acceso). */
function useOfferCount(data) {
  const at = usePromoClock(data);
  return React.useMemo(() => offerItems(data.items, at).length, [data, at]);
}

export function CategoryNav({ catalog }) {
  const route = useRoute();
  const { data } = catalog;
  const cats = data.categories.filter((c) => c.count > 0);
  const offers = useOfferCount(data);
  const onOffers = route.section === "ofertas";
  return (
    <nav aria-label="Categorías" className="no-print">
      <div className="cats" data-testid="category-nav">
        {offers > 0 && (
          <a className={`cat cat--ofertas${onOffers ? " is-active" : ""}`} href={href({ section: "ofertas" })} onClick={go({ section: "ofertas" })} aria-current={onOffers ? "page" : undefined} data-testid="nav-ofertas">
            <span className="cat-thumb"><IconTag size={18} /></span> Ofertas <span className="cat-count">{offers}</span>
          </a>
        )}
        <a className={`cat cat--all${route.all && !route.cat ? " is-active" : ""}`} href={href({ all: true })} onClick={go({ all: true })} aria-current={route.all && !route.cat ? "page" : undefined}>
          <span className="cat-thumb"><IconGrid size={18} /></span> Todo <span className="cat-count">{data.total}</span>
        </a>
        {cats.map((c) => {
          const active = route.cat === c.id;
          return (
            <a key={c.id} className={`cat${active ? " is-active" : ""}`} href={href({ cat: c.id })} onClick={go({ cat: c.id })} aria-current={active ? "page" : undefined} data-testid="category-chip">
              {coverOf(catalog, c) ? (
                <span className="cat-thumb"><ProductImage base={imgBase(data, c.cover)} version={coverOf(catalog, c).v} id={c.cover} variant="round" sizes="36px" maxSize={256} /></span>
              ) : null}
              {c.name} <span className="cat-count">{c.count}</span>
            </a>
          );
        })}
      </div>
    </nav>
  );
}

export function CategorySheet({ catalog, onClose }) {
  const ref = useDialog(true, onClose);
  const { data } = catalog;
  const cats = data.categories.filter((c) => c.count > 0);
  const offers = useOfferCount(data);
  return (
    <div className="sheet-wrap no-print" onClick={onClose}>
      <div ref={ref} data-ltc-dialog className="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title" onClick={(e) => e.stopPropagation()} data-testid="category-sheet">
        <div className="sheet-grab" aria-hidden="true" />
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <h2 id="sheet-title">Categorías</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Cerrar categorías" data-autofocus><IconClose /></button>
        </div>
        <div className="sheet-list">
          {offers > 0 && (
            <a className="sheet-cat sheet-cat--ofertas" href={href({ section: "ofertas" })} onClick={(e) => { onClose(); go({ section: "ofertas" })(e); }} data-testid="sheet-ofertas">
              <span className="pimg pimg--thumb is-loaded" style={{ display: "grid", placeItems: "center", background: "#FEF2F2", color: "#B91C1C" }}><IconTag size={32} /></span>
              Ofertas y remates <span>{offers} {offers === 1 ? "producto" : "productos"}</span>
            </a>
          )}
          <a className="sheet-cat" href={href({ all: true })} onClick={(e) => { onClose(); go({ all: true })(e); }}>
            <span className="pimg pimg--thumb is-loaded" style={{ display: "grid", placeItems: "center", background: "var(--navy-50)", color: "var(--navy-800)" }}><IconGrid size={32} /></span>
            Todo el catálogo <span>{data.total} productos</span>
          </a>
          {cats.map((c) => (
            <a key={c.id} className="sheet-cat" href={href({ cat: c.id })} onClick={(e) => { onClose(); go({ cat: c.id })(e); }}>
              {coverOf(catalog, c) && <ProductImage base={imgBase(data, c.cover)} version={coverOf(catalog, c).v} id={c.cover} variant="thumb" sizes="45vw" maxSize={512} />}
              {c.name} <span>{c.count} productos</span>
            </a>
          ))}
        </div>
      </div>
    </div>
  );
}

export function BottomNav({ onCategories, sheetOpen }) {
  const route = useRoute();
  const { totals, openCart, isOpen } = useCart();
  const home = route.view === "home" && !sheetOpen && !isOpen;
  return (
    <nav className="bnav no-print" aria-label="Navegación principal" data-testid="bottom-nav">
      <a className={`bnav-item${home ? " is-active" : ""}`} href="/" onClick={go({})} aria-current={home ? "page" : undefined}>
        <IconHome /> Inicio
      </a>
      <button type="button" className={`bnav-item${sheetOpen || (route.view === "list" && !isOpen) ? " is-active" : ""}`} onClick={onCategories} data-testid="bnav-categories">
        <IconGrid /> Categorías
      </button>
      <button type="button" className={`bnav-item${isOpen ? " is-active" : ""}`} onClick={openCart} data-testid="cart-fab" aria-label={`Carrito ${totals.units} ${totals.units === 1 ? "unidad" : "unidades"}`}>
        <IconCart size={22} /> Carrito{" "}
        {totals.units > 0 && <span className="bnav-dot" aria-hidden="true">{totals.units > 99 ? "99+" : totals.units}</span>}
      </button>
      <a className="bnav-item is-wa" href={waLink(`Hola, ${BRAND.name}. Quiero ayuda para elegir productos del catálogo.`)} target="_blank" rel="noreferrer" data-testid="bnav-help">
        <IconWhatsApp size={22} /> Ayuda
      </a>
    </nav>
  );
}

export function Footer({ catalog }) {
  const reference = useReferenceMode();
  const cats = catalog?.data?.categories.filter((c) => c.count > 0) || [];
  return (
    <footer className="foot no-print">
      <div className="wrap">
        <div className="foot-grid">
          <div>
            <h2>{BRAND.name}</h2>
            <p>{BRAND.slogan}</p>
            <p>Arma tu pedido en el carrito y envíalo por WhatsApp. La tienda te confirma la disponibilidad, el costo de envío y la entrega.</p>
            <a href={waLink(`Hola, ${BRAND.name}. Tengo una consulta.`)} target="_blank" rel="noreferrer"><IconWhatsApp size={18} /> Escríbenos por WhatsApp</a>
          </div>
          <div>
            <h2>Categorías</h2>
            {cats.map((c) => <a key={c.id} href={href({ cat: c.id })} onClick={go({ cat: c.id })}>{c.name}</a>)}
          </div>
          <div>
            <h2>Más opciones</h2>
            <a href="/?print=1" data-testid="footer-pdf"><IconPdf /> Catálogo para imprimir o PDF</a>
            <a href={BRAND.odooShopUrl} target="_blank" rel="noreferrer"><IconStore /> Tienda en línea (Odoo)</a>
          </div>
        </div>
        <div className="foot-legal">
          Precios en soles (S/). Las fotos y descripciones provienen del catálogo de la tienda. {reference && catalog?.syncedAt ? `Catálogo de referencia de las ${formatSyncTime(catalog.syncedAt)}: precios referenciales y disponibilidad por confirmar.` : <>Solo se muestran productos con unidades disponibles{catalog?.syncedAt ? ` según el inventario de las ${formatSyncTime(catalog.syncedAt)}` : ""}; la disponibilidad se confirma al enviar tu pedido.</>}
          {" "}© {new Date().getFullYear()} {BRAND.name}.
        </div>
      </div>
    </footer>
  );
}
