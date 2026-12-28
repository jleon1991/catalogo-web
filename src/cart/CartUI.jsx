import React, { useEffect, useMemo, useState } from "react";
import { useCart } from "./cartContext";
import {
  WA_URL_SAFE_LENGTH,
  buildOrderMessage,
  buildShortOrderMessage,
  buildWhatsAppUrl,
  displayName,
  exceedsStock,
  formatCents,
  lineKey,
  lineSubtotalCents,
  maxQtyFor,
  orderBlockers,
  toCents,
} from "./cartCore";
import { BRAND } from "../lib/brand";
import { useDialog } from "../lib/useDialog";
import { useReferenceMode } from "../lib/referenceMode";
import { flush as flushAnalytics, markCartSent, track } from "../lib/analytics";
import { IconAlert, IconCart, IconCheck, IconClose, IconCopy, IconMinus, IconPlus, IconRefresh, IconTrash, IconWhatsApp } from "../components/Icons";

async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* se intenta el método alternativo */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

/* ===================== STEPPER ===================== */

export function QtyStepper({ value, min = 1, max, onDec, onInc, label, size = "md" }) {
  return (
    <div className={`stepper${size === "sm" ? " stepper--sm" : ""}`} role="group" aria-label={`Cantidad de ${label}`}>
      <button type="button" onClick={onDec} disabled={value <= min} aria-label={`Reducir cantidad de ${label}`}>
        <IconMinus />
      </button>
      <span className="stepper-val" aria-live="polite" data-testid="qty-value">{value}</span>
      <button type="button" onClick={onInc} disabled={value >= max} aria-label={`Aumentar cantidad de ${label}`}>
        <IconPlus />
      </button>
    </div>
  );
}

/* ===================== TOAST ===================== */

export function CartToast() {
  const { toast, dismissToast, openCart, isOpen } = useCart();
  return (
    <div className={`toast-region no-print${isOpen ? " is-top" : ""}`} aria-live="polite" role="status">
      {toast && (
        <div key={toast.id} className={`toast${toast.kind === "warn" ? " is-warn" : ""}`} data-testid="cart-toast">
          <span className="toast-msg">{toast.kind === "warn" ? <IconAlert size={18} /> : <IconCheck />}<span>{toast.message}</span></span>
          {!isOpen && (
            <button type="button" className="toast-action" onClick={() => { dismissToast(); openCart(); }}>
              Ver carrito
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/* ===================== DRAWER ===================== */

function CartLine({ it }) {
  const { increment, decrement, removeItem, setQty } = useCart();
  const key = lineKey(it);
  const name = displayName(it);
  const over = !it.unavailable && exceedsStock(it);
  const max = Math.max(maxQtyFor(it), it.qty);
  return (
    <li className={`cart-line${it.unavailable ? " is-off" : ""}`} data-testid="cart-line" data-id={it.id} data-key={key}>
      <div className="cart-line-img">
        {it.image ? (
          <span className="pimg pimg--thumb is-loaded"><img src={it.image} alt="" loading="lazy" width={72} height={72} /></span>
        ) : (
          <span className="pimg pimg--thumb is-error"><span className="pimg-fallback" aria-hidden="true"><IconCart /></span></span>
        )}
      </div>
      <div>
        <div className="cart-line-name">{name}</div>
        <div className="cart-line-meta">
          Código #{it.id} · <span data-testid="line-unit">{formatCents(toCents(it.price))}</span> c/u
          {it.regular ? <> <s className="price-was" data-testid="line-regular">{formatCents(toCents(it.regular))}</s></> : null}
        </div>
        {it.prevPrice != null && (
          <div className="cart-line-note cart-line-note--price" data-testid="line-price-change">
            Precio actualizado: antes {formatCents(toCents(it.prevPrice))}
          </div>
        )}
        {it.unavailable && (
          <div className="cart-line-note cart-line-note--off" data-testid="line-unavailable">
            Este producto ya no está disponible. Quítalo para poder enviar tu pedido.
          </div>
        )}
        {over && (
          <div className="cart-line-note cart-line-note--warn" data-testid="line-over-stock">
            {it.stock === 1 ? "Solo queda 1 unidad disponible." : `Solo quedan ${it.stock} unidades disponibles.`}{" "}
            <button type="button" className="link-btn" onClick={() => setQty(key, it.stock)} data-testid="line-adjust">
              Ajustar a {it.stock}
            </button>
          </div>
        )}
        <div className="cart-line-row">
          {!it.unavailable && (
            <QtyStepper
              value={it.qty}
              max={max}
              label={name}
              size="sm"
              onDec={() => decrement(key)}
              onInc={() => increment(key)}
            />
          )}
          <span className="cart-line-sub" data-testid="line-subtotal">{formatCents(lineSubtotalCents(it))}</span>
        </div>
        <button type="button" className="cart-remove" onClick={() => removeItem(key)} aria-label={`Eliminar ${name} del carrito`}>
          <IconTrash /> Eliminar
        </button>
      </div>
    </li>
  );
}

function ValidationStatus({ validation, revalidate }) {
  const s = validation.status;
  const cls = s === "ok" ? " is-ok" : s === "error" ? " is-err" : "";
  return (
    <div className={`drawer-status${cls}`} data-testid="cart-validation" data-status={s} aria-live="polite">
      {(s === "checking" || s === "idle") && <><IconRefresh size={15} /> Verificando precios y disponibilidad…</>}
      {s === "ok" && <><IconCheck size={15} /> Precios y disponibilidad verificados.</>}
      {s === "error" && (
        <>
          <IconAlert size={15} /> No pudimos verificar la disponibilidad ahora.{" "}
          <button type="button" className="link-btn" onClick={() => revalidate({ force: true })} data-testid="retry-validation">
            Reintentar
          </button>
        </>
      )}
    </div>
  );
}

export function CartDrawer() {
  const reference = useReferenceMode();
  const {
    items, totals, isOpen, closeCart, clearCart, validation, revalidate,
    acknowledgeChanges, showToast,
  } = useCart();
  const [confirmClear, setConfirmClear] = useState(false);
  const [copied, setCopied] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const ref = useDialog(isOpen, closeCart);

  useEffect(() => {
    if (isOpen) revalidate({ force: true });
    if (!isOpen) { setConfirmClear(false); setCopied(false); }
  }, [isOpen, revalidate]);

  // Revalida al agregar productos nuevos con el carrito abierto, y actualiza la frescura.
  useEffect(() => {
    if (isOpen && validation.status === "idle" && items.length) revalidate({ force: true });
  }, [isOpen, validation.status, items.length, revalidate]);
  useEffect(() => {
    if (!isOpen) return undefined;
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, [isOpen]);

  const message = useMemo(() => buildOrderMessage(items, { brandName: BRAND.name }), [items]);
  const fullUrl = useMemo(() => buildWhatsAppUrl(BRAND.whatsapp, message), [message]);
  const isLong = fullUrl.length > WA_URL_SAFE_LENGTH;
  const sendUrl = isLong
    ? buildWhatsAppUrl(BRAND.whatsapp, buildShortOrderMessage(items, { brandName: BRAND.name }))
    : fullUrl;

  const blockers = orderBlockers(items, validation, now);
  const hasPriceChanges = items.some((it) => it.prevPrice != null);
  const checking = validation.status === "checking";
  const stale = blockers.includes("not_validated");
  const canSend = items.length > 0 && blockers.length === 0 && !checking && (!isLong || copied);

  if (!isOpen) return null;

  const onCopy = async () => {
    const ok = await copyText(message);
    if (ok) {
      setCopied(true);
      showToast("Pedido copiado. Pégalo en el chat de WhatsApp.");
    } else {
      showToast("No se pudo copiar automáticamente. Selecciona el texto manualmente.", "warn");
    }
  };

  const onSend = (e) => {
    if (canSend) {
      // Analítica: intención de compra (no es una venta). Líneas: [id, cantidad, céntimos, promo].
      track("whatsapp", { i: items.map((it) => [it.id, it.qty, Math.round(it.price * 100), it.regular > it.price ? 1 : 0]) });
      markCartSent();
      flushAnalytics();
      return;
    }
    e.preventDefault();
    // Verificación vencida: se repite y el cliente vuelve a pulsar con datos frescos.
    if (stale && !checking) revalidate({ force: true });
  };

  return (
    <div className="drawer-wrap no-print" onClick={closeCart}>
      <aside
        ref={ref}
        data-ltc-dialog
        className="drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ltc-cart-title"
        onClick={(e) => e.stopPropagation()}
        data-testid="cart-drawer"
      >
        <header className="drawer-head">
          <div>
            <h2 id="ltc-cart-title" className="drawer-title">Mi carrito</h2>
            <div className="drawer-sub">
              {totals.units} {totals.units === 1 ? "unidad" : "unidades"} · {totals.lines}{" "}
              {totals.lines === 1 ? "producto" : "productos"}
            </div>
          </div>
          <button type="button" className="icon-btn" onClick={closeCart} aria-label="Cerrar carrito" data-autofocus>
            <IconClose />
          </button>
        </header>

        {items.length === 0 ? (
          <div className="empty-cart" data-testid="cart-empty">
            <div className="state-icon"><IconCart size={26} /></div>
            <h3 style={{ margin: "0 0 6px", color: "var(--navy-900)" }}>Tu carrito está vacío</h3>
            <p style={{ margin: "0 0 18px", color: "var(--ink-2)" }}>Agrega productos del catálogo para armar tu pedido.</p>
            <button type="button" className="btn btn-primary" onClick={closeCart}>Explorar productos</button>
          </div>
        ) : (
          <>
            <div className="drawer-scroll">
              <ValidationStatus validation={validation} revalidate={revalidate} />

              {hasPriceChanges && (
                <div className="notice notice--info" data-testid="price-change-alert">
                  <span>Algunos precios cambiaron desde que los agregaste. El total ya usa los precios actuales.{" "}
                    <button type="button" className="link-btn" onClick={acknowledgeChanges}>Entendido</button></span>
                </div>
              )}
              {blockers.includes("unavailable") && (
                <div className="notice notice--warn" data-testid="unavailable-alert">
                  <span>Hay productos que ya no están disponibles. Quítalos para enviar el pedido.</span>
                </div>
              )}
              {blockers.includes("over_stock") && (
                <div className="notice notice--warn" data-testid="over-stock-alert">
                  <span>Algunas cantidades superan las unidades disponibles. Ajústalas para continuar.</span>
                </div>
              )}

              <ul className="cart-list">
                {items.map((it) => <CartLine key={lineKey(it)} it={it} />)}
              </ul>

              <div className="clear-wrap">
                {confirmClear ? (
                  <div className="confirm" role="alertdialog" aria-label="Confirmar vaciar carrito">
                    <span>¿Vaciar todo el carrito?</span>
                    <button type="button" className="btn btn-danger" onClick={() => { clearCart(); setConfirmClear(false); }} data-testid="confirm-clear">
                      Sí, vaciar
                    </button>
                    <button type="button" className="link-btn" onClick={() => setConfirmClear(false)}>Cancelar</button>
                  </div>
                ) : (
                  <button type="button" className="link-btn link-btn--danger" onClick={() => setConfirmClear(true)}>
                    Vaciar carrito
                  </button>
                )}
              </div>
            </div>

            <footer className="drawer-foot">
              <div className="total-row">
                <span>Total</span>
                <strong data-testid="cart-total">{formatCents(totals.totalCents)}</strong>
              </div>
              {reference && <p className="foot-note is-warn" data-testid="cart-reference">Catálogo en modo referencia: los precios se confirman al verificar tu pedido en línea. Si no podemos verificarlo, el envío queda bloqueado.</p>}
              <p className="foot-note">
                Costo de envío pendiente de confirmar. Tu pedido es una solicitud, no una reserva: la tienda te confirmará la disponibilidad por WhatsApp.
              </p>

              {isLong && (
                <div className="notice notice--info" data-testid="long-order-alert" style={{ margin: 0 }}>
                  <span>Tu pedido es extenso. Para no perder ningún producto: <strong>1)</strong> copia el pedido,{" "}
                    <strong>2)</strong> abre WhatsApp y pégalo en el chat.</span>
                </div>
              )}
              {blockers.includes("validation_error") && (
                <div className="notice notice--err" style={{ margin: 0 }} data-testid="send-blocked">
                  <span>Para enviar tu pedido necesitamos confirmar la disponibilidad. Revisa tu conexión y pulsa «Reintentar».</span>
                </div>
              )}

              <a
                className="btn btn-wa btn-lg btn-block"
                href={canSend ? sendUrl : undefined}
                target="_blank"
                rel="noreferrer"
                role="link"
                aria-disabled={!canSend}
                data-testid="send-whatsapp"
                onClick={onSend}
              >
                <IconWhatsApp />
                {checking ? "Verificando…" : stale && !blockers.includes("validation_error") ? "Verificar y enviar por WhatsApp" : "Enviar pedido por WhatsApp"}
              </a>
              <button type="button" className="btn btn-ghost btn-block" onClick={onCopy} data-testid="copy-order">
                {copied ? <><IconCheck /> Pedido copiado</> : <><IconCopy /> Copiar pedido completo</>}
              </button>
            </footer>
          </>
        )}
      </aside>
    </div>
  );
}
