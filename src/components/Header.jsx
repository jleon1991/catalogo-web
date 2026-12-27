// Cabecera compacta: marca, buscador destacado con sugerencias y acceso permanente al carrito.
import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { BrandMark, IconCart, IconClose, IconSearch, IconWhatsApp } from "./Icons";
import ProductImage from "./ProductImage";
import { useCart } from "../cart/cartContext";
import { useCatalog } from "../lib/catalogStore";
import { filterProducts, tokenize } from "../lib/search";
import { navigate, openProduct, useRoute, href } from "../lib/router";
import { formatPrice, imgBase } from "../lib/storeData";
import { effectivePriceOf } from "../lib/pricing";
import { BRAND, waLink } from "../lib/brand";

const MAX_SUGGEST = 6;

function Highlight({ text, tokens }) {
  if (!tokens.length) return text;
  const norm = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const n = norm(text);
  const marks = new Array(text.length).fill(false);
  for (const t of tokens) {
    let i = n.indexOf(t);
    while (i !== -1) { for (let k = i; k < i + t.length && k < marks.length; k++) marks[k] = true; i = n.indexOf(t, i + t.length); }
  }
  const out = [];
  let buf = "", on = marks[0];
  for (let i = 0; i < text.length; i++) {
    if (marks[i] !== on) { out.push(on ? <mark key={i}>{buf}</mark> : buf); buf = ""; on = marks[i]; }
    buf += text[i];
  }
  out.push(on ? <mark key="end">{buf}</mark> : buf);
  return out;
}

export function SearchBox({ autoFocusOnSlash = false }) {
  const route = useRoute();
  const cat = useCatalog();
  const [value, setValue] = useState(route.q);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const inputRef = useRef(null);
  const listId = useId();
  const liveTimer = useRef(null);

  // Sincroniza con la URL (atrás/adelante, limpiar filtros).
  useEffect(() => { setValue(route.q); }, [route.q]);

  useEffect(() => {
    if (!autoFocusOnSlash) return;
    const onKey = (e) => {
      if (e.key === "/" && !/input|textarea|select/i.test(document.activeElement?.tagName || "")) { e.preventDefault(); inputRef.current?.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [autoFocusOnSlash]);

  const tokens = useMemo(() => tokenize(value), [value]);
  const results = useMemo(() => {
    if (!cat.index || !tokens.length) return [];
    return filterProducts(cat.index, { q: value });
  }, [cat.index, value, tokens.length]);
  const suggestions = results.slice(0, MAX_SUGGEST);

  const submit = (q = value) => {
    setOpen(false);
    clearTimeout(liveTimer.current);
    navigate({ q: q.trim(), product: 0 }, { replace: route.view === "list" && !!route.q });
    inputRef.current?.blur();
  };

  const onChange = (e) => {
    const v = e.target.value;
    setValue(v);
    setOpen(true);
    setActive(-1);
    // En el listado los resultados se actualizan al escribir (búsqueda local, sin llamadas a Odoo).
    if (route.view === "list") {
      clearTimeout(liveTimer.current);
      liveTimer.current = setTimeout(() => navigate({ q: v.trim() }, { replace: true, scroll: false }), 180);
    }
  };

  const onKeyDown = (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setActive((a) => Math.min(a + 1, suggestions.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, -1)); }
    else if (e.key === "Escape") { if (open) { e.preventDefault(); setOpen(false); } }
    else if (e.key === "Enter") {
      e.preventDefault();
      if (active >= 0 && suggestions[active]) { setOpen(false); openProduct(suggestions[active].id); }
      else submit();
    }
  };

  const showPanel = open && tokens.length > 0 && cat.index;

  return (
    <form className="search" role="search" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <div className="search-field">
        <IconSearch />
        <input
          ref={inputRef}
          className="search-input"
          type="search"
          inputMode="search"
          enterKeyHint="search"
          autoComplete="off"
          spellCheck={false}
          placeholder={cat.data ? `Buscar en ${cat.data.total} productos` : "Buscar productos"}
          aria-label="Buscar productos"
          role="combobox"
          aria-expanded={!!showPanel}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
          value={value}
          onChange={onChange}
          onKeyDown={onKeyDown}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          data-testid="search-input"
        />
        {value && (
          <button type="button" className="search-clear" aria-label="Limpiar búsqueda" onMouseDown={(e) => e.preventDefault()} onClick={() => { setValue(""); if (route.q) navigate({ q: "" }, { replace: true, scroll: false }); inputRef.current?.focus(); }}>
            <IconClose size={18} />
          </button>
        )}
      </div>
      {showPanel && (
        <ul className="suggest" id={listId} role="listbox" aria-label="Sugerencias" data-testid="suggestions">
          {suggestions.length === 0 ? (
            <li className="suggest-empty" role="option" aria-disabled="true" aria-selected="false">
              No encontramos «{value.trim()}». Prueba con otra palabra o revisa las categorías.
            </li>
          ) : (
            suggestions.map((p, i) => (
              <li key={p.id} role="presentation">
                <a
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === active}
                  className="suggest-item"
                  href={href({ product: p.id }, { reset: false })}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={(e) => { e.preventDefault(); setOpen(false); openProduct(p.id); }}
                  data-testid="suggestion"
                >
                  <span className="suggest-thumb"><ProductImage base={imgBase(cat.data, p.id)} version={p.v} id={p.id} variant="thumb" sizes="44px" maxSize={256} /></span>
                  <span>
                    <span className="suggest-name"><Highlight text={p.name} tokens={tokens} /></span>
                    <span className="suggest-meta">{formatPrice(effectivePriceOf(p))} · {cat.categoriesById.get(p.cat)?.name || "Producto"}</span>
                  </span>
                </a>
              </li>
            ))
          )}
          {results.length > 0 && (
            <li role="presentation">
              <a className="suggest-all" href={href({ q: value.trim() })} onMouseDown={(e) => e.preventDefault()} onClick={(e) => { e.preventDefault(); submit(); }} data-testid="suggest-all">
                Ver los {results.length} resultados →
              </a>
            </li>
          )}
        </ul>
      )}
    </form>
  );
}

export default function Header() {
  const { totals, openCart } = useCart();
  const [bump, setBump] = useState(false);
  const prev = useRef(totals.units);
  useEffect(() => {
    if (totals.units > prev.current) { setBump(true); const t = setTimeout(() => setBump(false), 400); prev.current = totals.units; return () => clearTimeout(t); }
    prev.current = totals.units;
  }, [totals.units]);

  return (
    <header className="hdr no-print">
      <div className="wrap">
        <div className="hdr-row">
          <a className="brand" href="/" onClick={(e) => { e.preventDefault(); navigate({}, { reset: true }); }}>
            <BrandMark />
            <span className="brand-name">{BRAND.name}<small>Productos para tu día a día</small></span>
          </a>
          <div className="hdr-search"><SearchBox autoFocusOnSlash /></div>
          <div className="hdr-actions">
            <a className="btn btn-wa-ghost hide-m" href={waLink(`Hola, ${BRAND.name}. Quiero ayuda para elegir productos del catálogo.`)} target="_blank" rel="noreferrer" data-testid="help-whatsapp">
              <IconWhatsApp size={18} /> Ayuda
            </a>
            <button type="button" className="btn btn-primary" onClick={openCart} data-testid="cart-header-btn" aria-label={`Mi carrito ${totals.units} ${totals.units === 1 ? "unidad" : "unidades"}`}>
              <IconCart /> <span className="hide-m">Mi carrito</span>{" "}
              <span className={`cart-count${totals.units ? "" : " is-zero"}${bump ? " bump" : ""}`} data-testid="cart-count">{totals.units}</span>
            </button>
          </div>
        </div>
        <div className="hdr-mobile-search"><SearchBox /></div>
      </div>
    </header>
  );
}
