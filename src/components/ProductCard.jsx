// Tarjeta de producto: foto normalizada, nombre, precio y acción de compra siempre visible
// (sin depender del hover). Tras agregar, el botón se convierte en selector de cantidad.
import React, { memo, useState } from "react";
import ProductImage from "./ProductImage";
import { IconCheck, IconMinus, IconPlus } from "./Icons";
import { useCart } from "../cart/cartContext";
import { maxQtyFor } from "../cart/cartCore";
import { openProduct, href } from "../lib/router";
import { formatPrice, imgBase, toCartProduct } from "../lib/storeData";
import { useReferenceMode } from "../lib/referenceMode";
import { priceInfo, stockText, untilText } from "../lib/pricing";
import { useCatalog } from "../lib/catalogStore";

function CardAction({ p, data, category }) {
  const { addItem, items, increment, decrement, removeItem } = useCart();
  const [justAdded, setJustAdded] = useState(false);
  if (p.vars) {
    return (
      <button type="button" className="card-opts" onClick={() => openProduct(p.id)} data-testid="card-options" aria-label={`Ver opciones de ${p.name}`}>
        Ver opciones
      </button>
    );
  }
  const line = items.find((it) => it.id === p.id && !it.variantId);
  if (line) {
    const max = maxQtyFor(line);
    return (
      <div className="stepper" role="group" aria-label={`Cantidad de ${p.name} en tu carrito`} data-testid="card-stepper">
        <button type="button" onClick={() => (line.qty <= 1 ? removeItem(line.id) : decrement(line.id))} aria-label={line.qty <= 1 ? `Quitar ${p.name} del carrito` : `Reducir cantidad de ${p.name}`}>
          <IconMinus />
        </button>
        <span className="stepper-val" aria-live="polite" data-testid="in-cart-badge">{line.qty}<span className="sr-only"> en tu carrito</span></span>
        <button type="button" onClick={() => increment(line.id)} disabled={line.qty >= max} aria-label={`Aumentar cantidad de ${p.name}`}>
          <IconPlus />
        </button>
      </div>
    );
  }
  return (
    <button
      type="button"
      className={`card-add${justAdded ? " is-added" : ""}`}
      onClick={() => {
        const r = addItem(toCartProduct(p, data, category), 1);
        if (r.ok) { setJustAdded(true); setTimeout(() => setJustAdded(false), 900); }
      }}
      data-testid="add-to-cart"
      data-id={p.id}
      aria-label={`Agregar ${p.name} al carrito`}
    >
      {justAdded ? <IconCheck /> : <IconPlus />} Agregar
    </button>
  );
}

function ProductCard({ p, data, category, isNew = false, priority = false, sizes }) {
  const reference = useReferenceMode();
  const label = useCatalog().data?.promo?.label || "Oferta";
  const pi = priceInfo(p);
  return (
    <article className="card" data-product-id={p.id} aria-labelledby={`pn-${p.id}`}>
      <div className="card-media">
        <ProductImage base={imgBase(data, p.id)} version={p.v} id={p.id} alt={p.name} priority={priority} noImage={!!p.ni} sizes={sizes} />
      </div>
      {pi.promo && (
        <div className="card-promo" data-testid="card-promo">
          <span className="badge badge-promo">{label}</span>
          <span className="badge badge-off">-{pi.discountPct} %</span>
        </div>
      )}
      {(isNew || p.vars) && (
        <div className="card-badges">
          {isNew && <span className="badge badge-new">Nuevo</span>}
          {p.vars && <span className="badge badge-opt">{p.vars.filter((v) => v.a).length} {p.vars.filter((v) => v.a).length === 1 ? "opción" : "opciones"}</span>}
        </div>
      )}
      <div className="card-body">
        {category && <span className="card-cat">{category.name}</span>}
        <a
          id={`pn-${p.id}`}
          className="card-name"
          href={href({ product: p.id }, { reset: false })}
          onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) return; e.preventDefault(); openProduct(p.id); }}
          title={p.name}
          data-testid="card-link"
        >
          {p.name}
        </a>
        {pi.promo ? (
          <span className="card-price card-price--promo" data-testid="card-price">
            <span className="price-now">{formatPrice(pi.price)}</span>{" "}
            <s className="price-was" data-testid="card-regular" aria-label={`Precio habitual ${formatPrice(pi.regular)}`}>{formatPrice(pi.regular)}</s>
            {reference && <small className="price-ref"> referencial</small>}
            <small className="promo-meta" data-testid="card-promo-meta">
              {untilText(pi.until)}{p.st ? ` · ${stockText(p.st)}` : ""}
            </small>
          </span>
        ) : (
          <span className="card-price" data-testid="card-price">{formatPrice(pi.price)}{reference && <small className="price-ref"> referencial</small>}</span>
        )}
        <div className="card-action">
          <CardAction p={p} data={data} category={category} />
        </div>
      </div>
    </article>
  );
}

export default memo(ProductCard);

export function CardSkeleton() {
  return (
    <div className="card card--skel" aria-hidden="true">
      <div className="skel skel-img" />
      <div className="card-body">
        <div className="skel skel-line" style={{ width: "40%" }} />
        <div className="skel skel-line" style={{ width: "90%" }} />
        <div className="skel skel-line" style={{ width: "35%", height: 18 }} />
        <div className="skel" style={{ height: 44, marginTop: 8, borderRadius: 8 }} />
      </div>
    </div>
  );
}
