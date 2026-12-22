import React, { useEffect, useMemo, useState } from "react";
import { useCart } from "./cartContext";
import {
  WA_URL_SAFE_LENGTH,
  buildOrderMessage,
  buildShortOrderMessage,
  buildWhatsAppUrl,
  formatCents,
  lineSubtotalCents,
  maxQtyFor,
  toCents,
} from "./cartCore";
import { BRAND } from "../lib/brand";
import { useDialog } from "../lib/useDialog";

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
    <div className={`ltc-stepper ltc-stepper--${size}`} role="group" aria-label={`Cantidad de ${label}`}>
      <button
        type="button"
        className="ltc-stepBtn"
        onClick={onDec}
        disabled={value <= min}
        aria-label={`Reducir cantidad de ${label}`}
      >
        −
      </button>
      <span className="ltc-stepVal" aria-live="polite" data-testid="qty-value">{value}</span>
      <button
        type="button"
        className="ltc-stepBtn"
        onClick={onInc}
        disabled={value >= max}
        aria-label={`Aumentar cantidad de ${label}`}
      >
        +
      </button>
    </div>
  );
}

/* ===================== LAUNCHERS ===================== */

export function CartHeaderButton() {
  const { totals, openCart } = useCart();
  return (
    <button
      type="button"
      className="ltc-btnCart"
      onClick={openCart}
      data-testid="cart-header-btn"
      aria-label={`Mi carrito, ${totals.units} ${totals.units === 1 ? "unidad" : "unidades"}`}
    >
      🛒 Mi carrito
      <span className={`ltc-cartCount${totals.units ? "" : " ltc-cartCount--zero"}`} data-testid="cart-count">
        {totals.units}
      </span>
    </button>
  );
}

export function CartFloating() {
  const { totals, openCart, isOpen } = useCart();
  if (!totals.units || isOpen) return null;
  return (
    <>
      <button
        type="button"
        className="ltc-cartFab no-print"
        onClick={openCart}
        data-testid="cart-fab"
        aria-label={`Abrir carrito, ${totals.units} unidades`}
      >
        🛒<span className="ltc-cartFabCount">{totals.units}</span>
      </button>
      <div className="ltc-cartBar no-print" data-testid="cart-bar">
        <div className="ltc-cartBarInfo">
          <strong>{totals.units} {totals.units === 1 ? "unidad" : "unidades"}</strong>
          <span>{formatCents(totals.totalCents)}</span>
        </div>
        <button type="button" className="ltc-cartBarBtn" onClick={openCart}>
          Ver carrito →
        </button>
      </div>
    </>
  );
}

export function CartToast() {
  const { toast, dismissToast, openCart, isOpen } = useCart();
  return (
    <div className={`ltc-toastRegion no-print${isOpen ? " ltc-toastRegion--top" : ""}`} aria-live="polite" role="status">
      {toast && (
        <div key={toast.id} className={`ltc-toast ltc-toast--${toast.kind}`} data-testid="cart-toast">
          <span className="ltc-toastMsg">{toast.kind === "warn" ? "⚠️" : "✅"} {toast.message}</span>
          {!isOpen && (
            <button
              type="button"
              className="ltc-toastAction"
              onClick={() => { dismissToast(); openCart(); }}
            >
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
  const { increment, decrement, removeItem } = useCart();
  const max = maxQtyFor(it);
  return (
    <li className={`ltc-cartLine${it.unavailable ? " ltc-cartLine--off" : ""}`} data-testid="cart-line" data-id={it.id}>
      {it.image ? (
        <img className="ltc-cartLineImg" src={it.image} alt="" loading="lazy" />
      ) : (
        <div className="ltc-cartLineImg ltc-cartLineImg--empty" aria-hidden="true">📦</div>
      )}
      <div className="ltc-cartLineBody">
        <div className="ltc-cartLineName">{it.name}</div>
        <div className="ltc-cartLineMeta">
          Código #{it.id} · <span data-testid="line-unit">{formatCents(toCents(it.price))}</span> c/u
        </div>
        {it.prevPrice != null && (
          <div className="ltc-cartLineNote ltc-cartLineNote--price" data-testid="line-price-change">
            Precio actualizado: antes {formatCents(toCents(it.prevPrice))}
          </div>
        )}
        {it.unavailable && (
          <div className="ltc-cartLineNote ltc-cartLineNote--off">
            Ya no está disponible en el catálogo. Elimínalo para continuar.
          </div>
        )}
        {it.stock != null && !it.unavailable && (
          <div className="ltc-cartLineNote">Stock disponible: {it.stock}</div>
        )}
        <div className="ltc-cartLineCtrls">
          <QtyStepper
            value={it.qty}
            max={max}
            label={it.name}
            size="sm"
            onDec={() => decrement(it.id)}
            onInc={() => increment(it.id)}
          />
          <button
            type="button"
            className="ltc-cartRemove"
            onClick={() => removeItem(it.id)}
            aria-label={`Eliminar ${it.name} del carrito`}
          >
            🗑 Eliminar
          </button>
        </div>
      </div>
      <div className="ltc-cartLineSub" data-testid="line-subtotal">{formatCents(lineSubtotalCents(it))}</div>
    </li>
  );
}

export function CartDrawer() {
  const {
    items, totals, isOpen, closeCart, clearCart, validation, revalidate,
    acknowledgeChanges, showToast,
  } = useCart();
  const [confirmClear, setConfirmClear] = useState(false);
  const [copied, setCopied] = useState(false);
  const ref = useDialog(isOpen, closeCart);

  useEffect(() => {
    if (isOpen) revalidate();
    if (!isOpen) { setConfirmClear(false); setCopied(false); }
  }, [isOpen, revalidate]);

  const message = useMemo(() => buildOrderMessage(items, { brandName: BRAND.name }), [items]);
  const fullUrl = useMemo(() => buildWhatsAppUrl(BRAND.whatsapp, message), [message]);
  const isLong = fullUrl.length > WA_URL_SAFE_LENGTH;
  const sendUrl = isLong
    ? buildWhatsAppUrl(BRAND.whatsapp, buildShortOrderMessage(items, { brandName: BRAND.name }))
    : fullUrl;

  const hasUnavailable = items.some((it) => it.unavailable);
  const hasPriceChanges = items.some((it) => it.prevPrice != null);
  const checking = validation.status === "checking";
  const canSend = items.length > 0 && !hasUnavailable && !checking && (!isLong || copied);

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

  return (
    <div className="ltc-drawerBackdrop no-print" onClick={closeCart}>
      <aside
        ref={ref}
        data-ltc-dialog
        className="ltc-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ltc-cart-title"
        onClick={(e) => e.stopPropagation()}
        data-testid="cart-drawer"
      >
        <header className="ltc-drawerHead">
          <div>
            <h2 id="ltc-cart-title" className="ltc-drawerTitle">🛒 Mi carrito</h2>
            <div className="ltc-drawerSub">
              {totals.units} {totals.units === 1 ? "unidad" : "unidades"} · {totals.lines}{" "}
              {totals.lines === 1 ? "producto" : "productos"}
            </div>
          </div>
          <button type="button" className="ltc-modalClose ltc-drawerClose" onClick={closeCart} aria-label="Cerrar carrito" data-autofocus>
            ✕
          </button>
        </header>

        {items.length === 0 ? (
          <div className="ltc-drawerEmpty" data-testid="cart-empty">
            <div className="ltc-emptyIcon">🛒</div>
            <div className="ltc-emptyTitle">Tu carrito está vacío</div>
            <div className="ltc-emptySub">Agrega productos del catálogo para armar tu pedido.</div>
            <button type="button" className="ltc-btnLoad" style={{ marginTop: 18 }} onClick={closeCart}>
              Explorar productos
            </button>
          </div>
        ) : (
          <>
            <div className="ltc-drawerScroll">
              <div className="ltc-drawerStatus" data-testid="cart-validation" data-status={validation.status}>
                {checking && "⏳ Verificando precios con el catálogo…"}
                {validation.status === "ok" && "✓ Precios verificados con el catálogo actual."}
                {validation.status === "error" && (
                  <>
                    No pudimos verificar los precios ahora; se confirmarán por WhatsApp.{" "}
                    <button type="button" className="ltc-linkBtn" onClick={() => revalidate({ force: true })}>
                      Reintentar
                    </button>
                  </>
                )}
              </div>

              {hasPriceChanges && (
                <div className="ltc-alert ltc-alert--info" data-testid="price-change-alert">
                  Algunos precios cambiaron desde que los agregaste. El total ya usa los precios actuales.{" "}
                  <button type="button" className="ltc-linkBtn" onClick={acknowledgeChanges}>Entendido</button>
                </div>
              )}
              {hasUnavailable && (
                <div className="ltc-alert ltc-alert--warn" data-testid="unavailable-alert">
                  Hay productos que ya no están publicados. Elimínalos para enviar el pedido.
                </div>
              )}

              <ul className="ltc-cartList">
                {items.map((it) => <CartLine key={it.id} it={it} />)}
              </ul>

              <div className="ltc-clearWrap">
                {confirmClear ? (
                  <div className="ltc-confirm" role="alertdialog" aria-label="Confirmar vaciar carrito">
                    <span>¿Vaciar todo el carrito?</span>
                    <button
                      type="button"
                      className="ltc-confirmYes"
                      onClick={() => { clearCart(); setConfirmClear(false); }}
                      data-testid="confirm-clear"
                    >
                      Sí, vaciar
                    </button>
                    <button type="button" className="ltc-linkBtn" onClick={() => setConfirmClear(false)}>
                      Cancelar
                    </button>
                  </div>
                ) : (
                  <button type="button" className="ltc-linkBtn ltc-linkBtn--danger" onClick={() => setConfirmClear(true)}>
                    Vaciar carrito
                  </button>
                )}
              </div>
            </div>

            <footer className="ltc-drawerFoot">
              <div className="ltc-totalRow">
                <span>Total</span>
                <strong data-testid="cart-total">{formatCents(totals.totalCents)}</strong>
              </div>
              <div className="ltc-footNote">
                🚚 Costo de envío pendiente de confirmar · Disponibilidad sujeta a confirmación por WhatsApp.
              </div>

              {isLong && (
                <div className="ltc-alert ltc-alert--info" data-testid="long-order-alert">
                  Tu pedido es extenso. Para no perder ningún producto: <strong>1)</strong> copia el pedido,{" "}
                  <strong>2)</strong> abre WhatsApp y pégalo en el chat.
                </div>
              )}

              <a
                className={`ltc-btnSend${canSend ? "" : " is-disabled"}`}
                href={canSend ? sendUrl : undefined}
                target="_blank"
                rel="noreferrer"
                aria-disabled={!canSend}
                data-testid="send-whatsapp"
                onClick={(e) => { if (!canSend) e.preventDefault(); }}
              >
                {checking ? "⏳ Verificando…" : "📲 Enviar pedido por WhatsApp"}
              </a>
              <button type="button" className="ltc-btnCopy" onClick={onCopy} data-testid="copy-order">
                {copied ? "✓ Pedido copiado" : "📋 Copiar pedido completo"}
              </button>
            </footer>
          </>
        )}
      </aside>
    </div>
  );
}
