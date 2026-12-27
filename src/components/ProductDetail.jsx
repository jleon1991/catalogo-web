// Detalle de producto (diálogo con URL propia ?producto=ID, compartible).
// Datos base del catálogo en memoria (apertura instantánea) + /api/product para la galería,
// la descripción de Odoo y las variantes. Nada se inventa: sin descripción, no se muestra sección.
import React, { useEffect, useMemo, useRef, useState } from "react";
import ProductImage from "./ProductImage";
import { IconAlert, IconCart, IconClose, IconMinus, IconPlus, IconWhatsApp, IconZoom } from "./Icons";
import { useCart } from "../cart/cartContext";
import { useDialog } from "../lib/useDialog";
import { closeProduct } from "../lib/router";
import { formatPrice, formatSyncTime, galleryBase, imgBase, toCartProduct } from "../lib/storeData";
import { fetchStock } from "../lib/api";
import { BRAND, waLink } from "../lib/brand";
import { MAX_QTY_PER_ITEM, SEND_FRESHNESS_MS, lineKey } from "../cart/cartCore";
import { useReferenceMode } from "../lib/referenceMode";
import { formatSoles, priceInfo, stockText, untilText } from "../lib/pricing";

const detailCache = new Map();

function useProductDetail(id) {
  const [st, setSt] = useState(() => (detailCache.has(id) ? { status: "ok", data: detailCache.get(id) } : { status: "loading" }));
  useEffect(() => {
    if (!id) return undefined;
    if (detailCache.has(id)) { setSt({ status: "ok", data: detailCache.get(id) }); return undefined; }
    setSt({ status: "loading" });
    let cancelled = false;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 15000);
    fetch(`/api/product?id=${id}`, { signal: ctl.signal })
      .then(async (r) => {
        if (cancelled) return;
        if (r.status === 404) return setSt({ status: "notfound" });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const d = await r.json();
        detailCache.set(id, d);
        setSt({ status: "ok", data: d });
      })
      .catch(() => { if (!cancelled) setSt({ status: "error" }); })
      .finally(() => clearTimeout(timer));
    return () => { cancelled = true; clearTimeout(timer); ctl.abort(); };
  }, [id]);
  return st;
}

function Gallery({ data, p, gallery, name }) {
  const images = useMemo(() => [
    { key: "main", base: imgBase(data, p.id), id: p.id, noImage: !!p.ni },
    ...gallery.map((gid) => ({ key: `g${gid}`, base: galleryBase(data, gid), id: null, noImage: false })),
  ], [data, p, gallery]);
  const [idx, setIdx] = useState(0);
  const [zoom, setZoom] = useState(null);
  const boxRef = useRef(null);
  const cur = images[Math.min(idx, images.length - 1)];

  const zoomAt = (clientX, clientY) => {
    const r = boxRef.current?.getBoundingClientRect();
    if (!r) return;
    const x = (clientX - r.left) / r.width - 0.5;
    const y = (clientY - r.top) / r.height - 0.5;
    const scale = 2.2;
    setZoom({ scale, tx: -x * 100 * (scale - 1) / scale, ty: -y * 100 * (scale - 1) / scale });
  };

  return (
    <div className="pd-gallery">
      <div
        ref={boxRef}
        className={`pd-main${zoom ? " is-zoomed" : ""}`}
        onClick={(e) => (zoom ? setZoom(null) : zoomAt(e.clientX, e.clientY))}
        onMouseMove={(e) => zoom && zoomAt(e.clientX, e.clientY)}
        onMouseLeave={() => setZoom(null)}
        role="button"
        tabIndex={0}
        aria-label={zoom ? "Toca para alejar la imagen" : "Toca para ampliar la imagen"}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setZoom(zoom ? null : { scale: 2, tx: 0, ty: 0 });
          } else if (e.key === "ArrowRight" && images.length > 1) { setZoom(null); setIdx((i) => (i + 1) % images.length); }
          else if (e.key === "ArrowLeft" && images.length > 1) { setZoom(null); setIdx((i) => (i - 1 + images.length) % images.length); }
        }}
        data-testid="pd-main-image"
      >
        <ProductImage
          key={cur.key}
          base={cur.base}
          version={p.v}
          id={cur.id}
          alt={images.length > 1 ? `${name}, foto ${idx + 1} de ${images.length}` : name}
          variant="detail"
          sizes="(max-width: 767px) 100vw, 480px"
          priority
          noImage={cur.noImage}
          zoom={zoom}
        />
        {!cur.noImage && <span className="pd-zoom-hint" aria-hidden="true"><IconZoom /> {zoom ? "Toca para alejar" : "Toca para ampliar"}</span>}
      </div>
      {images.length > 1 && (
        <div className="pd-thumbs" role="group" aria-label="Fotos del producto">
          {images.map((im, i) => (
            <button key={im.key} type="button" className="pd-thumb" aria-pressed={i === idx} aria-label={`Ver foto ${i + 1} de ${images.length}`} onClick={() => { setZoom(null); setIdx(i); }} data-testid="pd-thumb">
              <ProductImage base={im.base} version={p.v} id={im.id} variant="thumb" sizes="64px" maxSize={256} noImage={im.noImage} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Description({ blocks }) {
  const out = [];
  let list = null;
  blocks.forEach((b, i) => {
    if (b.type === "li") {
      if (!list) { list = []; out.push(<ul key={`u${i}`}>{list}</ul>); }
      list.push(<li key={i}>{b.text}</li>);
    } else {
      list = null;
      out.push(<p key={i}>{b.text}</p>);
    }
  });
  return out;
}

export default function ProductDetail({ id, catalog }) {
  const reference = useReferenceMode();
  const { data, byId, categoriesById } = catalog;
  const p = byId?.get(id) || null;
  const det = useProductDetail(p ? id : 0);
  const ref = useDialog(true, closeProduct);
  const { addItem, items, openCart } = useCart();
  const [qty, setQty] = useState(1);
  const [variantId, setVariantId] = useState(0);
  const category = p ? categoriesById.get(p.cat) : null;

  const vars = det.status === "ok" && det.data.vars ? det.data.vars : p?.vars || null;
  useEffect(() => {
    if (!vars || variantId) return;
    const firstAvail = vars.find((v) => v.a);
    if (firstAvail) setVariantId(firstAvail.id);
  }, [vars, variantId]);
  useEffect(() => { setQty(1); }, [variantId]);

  useEffect(() => {
    if (!p) return undefined;
    const prev = document.title;
    document.title = `${p.name} — ${BRAND.name}`;
    return () => { document.title = prev; };
  }, [p]);

  const variant = vars ? vars.find((v) => v.id === variantId) || null : null;
  const live = det.status === "ok" ? det.data : null;
  // Precio efectivo: habitual + ventanas promocionales del detalle (o del catálogo) evaluadas ahora.
  const pi = priceInfo({ price: live?.price ?? p?.price, pr: live?.pr ?? p?.pr });
  const price = pi.price;
  const promoUnits = live?.st ?? p?.st;
  const promoLabel = catalog?.data?.promo?.label || "Oferta";
  const unavailable = det.status === "notfound" || (live && !live.available) || (vars && !vars.some((v) => v.a));
  const lineInCart = p ? items.find((it) => lineKey(it) === lineKey({ id: p.id, variantId: variant?.id })) : null;

  const name = p?.name || "Producto";

  // Consulta por WhatsApp desde el detalle: antes de generar el mensaje se verifica en vivo
  // (/api/stock, sin caché) precio y disponibilidad, igual que el pedido del carrito.
  const [consult, setConsult] = useState({ status: "idle" });
  const consultKey = p ? `${p.id}:${variant?.id || ""}:${qty}` : "";
  const consultOk = consult.status === "ok" && consult.key === consultKey && Date.now() - consult.at < SEND_FRESHNESS_MS;
  const consultState = consult.key === consultKey ? consult.status : "idle";
  const verifyConsult = async () => {
    if (!p || consultState === "checking") return;
    const key = consultKey;
    setConsult({ status: "checking", key });
    try {
      const { items: res } = await fetchStock([p.id]);
      const it = res.find((x) => x.id === p.id);
      const units = !it || !it.available ? 0 : variant && Array.isArray(it.vars) ? (it.vars.find((v) => v.id === variant.id)?.stock ?? 0) : it.stock;
      if (units < 1) return setConsult({ status: "unavailable", key });
      if (units < qty) return setConsult({ status: "over", key, units });
      setConsult({ status: "ok", key, at: Date.now(), price: it.price, regular: it.regular ?? null, prevPrice: it.price !== price ? price : null });
    } catch {
      setConsult({ status: "error", key });
    }
  };
  const buyNowText = p && consultOk
    ? `Hola, ${BRAND.name}. Me interesa este producto:\n\n*${name}${variant ? ` (${variant.label})` : ""}*\nCódigo: #${p.id}\nCantidad: ${qty}\nPrecio: ${formatPrice(consult.price)}${consult.regular ? ` (precio de liquidación; habitual ${formatPrice(consult.regular)})` : ""}\n\nEs una consulta, no una reserva. ¿Me confirman la disponibilidad? ¡Gracias!`
    : "";

  const add = () => {
    if (!p || unavailable || (vars && !variant)) return;
    const prod = { ...toCartProduct(p, data, category, variant), list_price: price };
    const r = addItem(prod, qty);
    if (r.ok) setQty(1);
  };

  return (
    <div className="backdrop" onClick={closeProduct}>
      <div
        ref={ref}
        data-ltc-dialog
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pd-title"
        onClick={(e) => e.stopPropagation()}
        data-testid="product-modal"
      >
        <button type="button" className="icon-btn dialog-close" onClick={closeProduct} aria-label="Cerrar detalle del producto" data-autofocus>
          <IconClose />
        </button>
        {!p ? (
          <div className="state" data-testid="pd-not-available">
            <div className="state-icon"><IconAlert /></div>
            <h2 id="pd-title">Este producto no está disponible</h2>
            <p>Puede que se haya agotado o que ya no esté en el catálogo. Te invitamos a ver otros productos.</p>
            <div className="state-actions"><button type="button" className="btn btn-primary" onClick={closeProduct}>Ver el catálogo</button></div>
          </div>
        ) : (
          <div className="pd">
            <Gallery data={data} p={p} gallery={live?.gallery || p.g || []} name={name} />
            <div className="pd-info">
              {category && <span className="pd-cat">{category.name}</span>}
              <h2 id="pd-title" className="pd-title">{name}</h2>
              {pi.promo ? (
                <div className="pd-promo" data-testid="pd-promo">
                  <div className="pd-promo-tags"><span className="badge badge-promo">{promoLabel}</span><span className="badge badge-off">-{pi.discountPct} %</span></div>
                  <div className="pd-price pd-price--promo" data-testid="pd-price">
                    {formatPrice(price)} <s className="price-was" data-testid="pd-regular">{formatPrice(pi.regular)}</s>
                    {reference && <small className="price-ref"> precio referencial</small>}
                  </div>
                  <div className="pd-promo-meta" data-testid="pd-promo-meta">
                    Ahorras {formatSoles(pi.savings)} · {untilText(pi.until)}{promoUnits ? ` · ${stockText(promoUnits)}` : ""}
                  </div>
                </div>
              ) : (
                <div className="pd-price" data-testid="pd-price">{formatPrice(price)}{reference && <small className="price-ref"> precio referencial</small>}</div>
              )}
              <div className="pd-meta">Código #{p.id}{live?.code ? ` · Ref. ${live.code}` : ""}</div>
              {unavailable ? (
                <span className="pd-avail is-out" data-testid="modal-stock">Agotado por ahora</span>
              ) : reference ? (
                <span className="pd-avail is-ref" data-testid="modal-stock">
                  Disponibilidad por confirmar (catálogo de referencia de las {formatSyncTime(catalog.syncedAt)})
                </span>
              ) : (
                <span className="pd-avail" data-testid="modal-stock">
                  Disponible{catalog.syncedAt ? ` según el inventario de las ${formatSyncTime(catalog.syncedAt)}` : ""}
                </span>
              )}

              {vars && (
                <>
                  <div className="pd-label" id="pd-var-label">Opción{variant ? `: ${variant.label}` : ""}</div>
                  <div className="pd-vars" role="group" aria-labelledby="pd-var-label">
                    {vars.map((v) => (
                      <button key={v.id} type="button" className="pd-var" aria-pressed={v.id === variantId} disabled={!v.a} onClick={() => setVariantId(v.id)} data-testid="pd-variant">
                        {v.label}{!v.a && <span className="sr-only"> (agotado)</span>}
                      </button>
                    ))}
                  </div>
                </>
              )}

              {!unavailable && (
                <>
                  <div className="pd-label" id="pd-qty-label">Cantidad</div>
                  <div className="pd-buy">
                    <div className="stepper stepper--sm" role="group" aria-labelledby="pd-qty-label">
                      <button type="button" onClick={() => setQty((q) => Math.max(1, q - 1))} disabled={qty <= 1} aria-label="Reducir cantidad"><IconMinus /></button>
                      <span className="stepper-val" aria-live="polite" data-testid="pd-qty">{qty}</span>
                      <button type="button" onClick={() => setQty((q) => Math.min(MAX_QTY_PER_ITEM, q + 1))} aria-label="Aumentar cantidad"><IconPlus /></button>
                    </div>
                    <button type="button" className="btn btn-primary btn-lg btn-sq" onClick={add} disabled={!!vars && !variant} data-testid="modal-add">
                      <IconCart /> Agregar al carrito
                    </button>
                  </div>
                  {lineInCart && (
                    <button type="button" className="link-btn" style={{ alignSelf: "flex-start" }} onClick={() => { closeProduct(); openCart(); }}>
                      Tienes {lineInCart.qty} en tu carrito · Ver carrito
                    </button>
                  )}
                  {consultOk ? (
                    <a className="btn btn-wa btn-block" href={waLink(buyNowText)} target="_blank" rel="noreferrer" data-testid="modal-buy-now">
                      <IconWhatsApp size={18} /> Abrir WhatsApp con la consulta
                    </a>
                  ) : (
                    <button type="button" className="btn btn-wa-ghost btn-block" onClick={verifyConsult} disabled={consultState === "checking" || (!!vars && !variant)} data-testid="modal-buy-now">
                      <IconWhatsApp size={18} /> {consultState === "checking" ? "Verificando disponibilidad…" : "Consultar este producto por WhatsApp"}
                    </button>
                  )}
                  <div aria-live="polite" data-testid="consult-status">
                    {consultOk && (
                      <p className="pd-note">
                        Precio y disponibilidad verificados ahora.
                        {consult.prevPrice != null && <> <b>El precio cambió de {formatPrice(consult.prevPrice)} a {formatPrice(consult.price)}.</b></>}
                      </p>
                    )}
                    {consultState === "unavailable" && <p className="pd-note is-err" data-testid="consult-unavailable">Este producto ya no está disponible.</p>}
                    {consultState === "over" && <p className="pd-note is-err" data-testid="consult-over">{consult.units === 1 ? "Solo queda 1 unidad." : `Solo quedan ${consult.units} unidades.`} Ajusta la cantidad para consultar.</p>}
                    {consultState === "error" && <p className="pd-note is-err" data-testid="consult-error">No pudimos verificar la disponibilidad. Revisa tu conexión e inténtalo de nuevo.</p>}
                  </div>
                  <p className="pd-note">Tu pedido o consulta es una solicitud, no una reserva: la tienda confirma la disponibilidad y el costo de envío por WhatsApp.</p>
                </>
              )}

              {det.status === "loading" && <div className="pd-desc" aria-hidden="true"><div className="skel skel-line" style={{ width: "70%", height: 12 }} /><div className="skel skel-line" style={{ width: "90%", height: 12, marginTop: 8 }} /></div>}
              {live?.description?.length > 0 && (
                <div className="pd-desc" data-testid="pd-description">
                  <h3>Descripción</h3>
                  <Description blocks={live.description} />
                </div>
              )}
              {det.status === "error" && (
                <p className="pd-note" role="status">No pudimos cargar la galería y la descripción ahora. El precio y la disponibilidad se confirman al enviar tu pedido.</p>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
