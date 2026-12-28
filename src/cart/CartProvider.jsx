import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { CartContext } from "./cartContext";
import { rememberOpener } from "../lib/useDialog";
import {
  CART_STORAGE_KEY,
  cartReducer,
  cartTotals,
  lineKey,
  loadStoredCart,
  maxQtyFor,
  normalizeProduct,
  serializeCart,
} from "./cartCore";
import { fetchStock } from "../lib/api";
import { getContext, isPromo, recentList, track, updateCartState } from "../lib/analytics";

const REVALIDATE_TTL_MS = 60_000;
export default function CartProvider({ children }) {
  const [items, dispatch] = useReducer(cartReducer, undefined, () => loadStoredCart());
  const [isOpen, setIsOpen] = useState(false);
  const [toast, setToast] = useState(null);
  const [validation, setValidation] = useState({ status: "idle", checkedAt: 0 });

  const itemsRef = useRef(items);
  itemsRef.current = items;
  const lastWritten = useRef(null);
  const toastTimer = useRef(null);
  const validationRef = useRef(validation);
  validationRef.current = validation;

  /* ---------- persistencia ---------- */
  useEffect(() => {
    const txt = serializeCart(items);
    if (txt === lastWritten.current) return;
    lastWritten.current = txt;
    try {
      localStorage.setItem(CART_STORAGE_KEY, txt);
    } catch {
      /* almacenamiento lleno o bloqueado: el carrito sigue en memoria */
    }
  }, [items]);

  // sincronización entre pestañas
  useEffect(() => {
    const onStorage = (e) => {
      if (e.key !== CART_STORAGE_KEY) return;
      try {
        const parsed = e.newValue ? JSON.parse(e.newValue) : { items: [] };
        lastWritten.current = e.newValue;
        dispatch({ type: "HYDRATE", items: parsed?.items ?? [] });
      } catch {
        /* valor corrupto: se ignora */
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  /* ---------- analítica: agregados y retiros (diferencia de cantidades por producto) ---------- */
  const prevQty = useRef(null);
  useEffect(() => {
    const now = new Map();
    for (const it of items) {
      const k = lineKey(it);
      now.set(k, { id: it.id, qty: it.qty, cents: Math.round(it.price * 100), promo: it.regular > it.price || isPromo(it.id) ? 1 : 0 });
    }
    const before = prevQty.current;
    prevQty.current = now;
    const { units, totalCents } = cartTotals(items);
    updateCartState({ units, totalCents, sentSinceChange: false });
    if (!before) return; // carrito recuperado al abrir la página: no son agregados nuevos
    for (const [k, x] of now) {
      const d = x.qty - (before.get(k)?.qty || 0);
      if (d > 0) track("agregar", { p: x.id, q: d, u: x.cents, pr: x.promo, o: getContext() === "detalle" ? "detalle" : recentList() || getContext() });
      else if (d < 0) track("quitar", { p: x.id, q: -d, u: x.cents, pr: x.promo });
    }
    for (const [k, x] of before) if (!now.has(k)) track("quitar", { p: x.id, q: x.qty, u: x.cents, pr: x.promo });
  }, [items]);

  /* ---------- notificaciones ---------- */
  const showToast = useCallback((message, kind = "success") => {
    clearTimeout(toastTimer.current);
    setToast({ id: Date.now(), message, kind });
    toastTimer.current = setTimeout(() => setToast(null), 2800);
  }, []);
  const dismissToast = useCallback(() => {
    clearTimeout(toastTimer.current);
    setToast(null);
  }, []);
  useEffect(() => () => clearTimeout(toastTimer.current), []);

  /* ---------- acciones ---------- */
  const addItem = useCallback((product, qty = 1) => {
    const p = normalizeProduct(product);
    if (!p) return { ok: false, added: 0 };
    const cur = itemsRef.current.find((it) => lineKey(it) === lineKey(p));
    const limit = maxQtyFor({ stock: p.stock ?? cur?.stock ?? null });
    const before = cur?.qty || 0;
    const after = Math.min(before + Math.max(1, qty), limit);
    const added = after - before;
    if (added <= 0) {
      showToast(
        p.stock != null
          ? `Solo hay ${p.stock} unidades disponibles de este producto.`
          : `Alcanzaste el máximo de ${limit} unidades por producto.`,
        "warn"
      );
      return { ok: false, added: 0 };
    }
    dispatch({ type: "ADD", product, qty: added });
    const fullName = p.variantLabel ? `${p.name} (${p.variantLabel})` : p.name;
    const short = fullName.length > 42 ? `${fullName.slice(0, 40)}…` : fullName;
    showToast(
      added < qty
        ? `Se agregaron ${added} de ${qty}: límite de unidades alcanzado.`
        : `Agregado: ${short}${after > 1 ? ` (${after} en tu carrito)` : ""}`,
      added < qty ? "warn" : "success"
    );
    return { ok: true, added };
  }, [showToast]);

  // Las acciones aceptan la clave de línea (id o "id:variante"); un id numérico sigue funcionando (v1.1).
  const increment = useCallback((key) => dispatch({ type: "INC", key }), []);
  const decrement = useCallback((key) => dispatch({ type: "DEC", key }), []);
  const setQty = useCallback((key, qty) => dispatch({ type: "SET_QTY", key, qty }), []);
  const removeItem = useCallback((key) => dispatch({ type: "REMOVE", key }), []);
  const clearCart = useCallback(() => dispatch({ type: "CLEAR" }), []);
  const acknowledgeChanges = useCallback(() => dispatch({ type: "ACK_CHANGES" }), []);

  /** Actualiza precios/nombres con datos frescos ya cargados en el catálogo. */
  const syncProducts = useCallback((products) => {
    if (!products?.length || !itemsRef.current.length) return;
    dispatch({ type: "SYNC", products, authoritative: false });
  }, []);

  /**
   * Verifica en Odoo (vía /api/stock, sin caché) precio, publicación y unidades disponibles
   * de cada producto del carrito. Nunca elimina líneas: las marca para que el cliente decida.
   */
  const inflight = useRef(null);
  const revalidate = useCallback(async ({ force = false } = {}) => {
    if (!itemsRef.current.length) return null;
    const v = validationRef.current;
    if (inflight.current) return inflight.current;
    if (!force && v.status === "ok" && Date.now() - v.checkedAt < REVALIDATE_TTL_MS) return null;
    setValidation({ status: "checking", checkedAt: v.checkedAt });
    inflight.current = (async () => {
      try {
        const ids = [...new Set(itemsRef.current.map((it) => it.id))];
        const { items: fresh } = await fetchStock(ids);
        dispatch({ type: "SYNC", products: fresh, authoritative: true });
        const res = { status: "ok", checkedAt: Date.now() };
        setValidation(res);
        return res;
      } catch {
        const res = { status: "error", checkedAt: Date.now() };
        setValidation(res);
        return res;
      } finally {
        inflight.current = null;
      }
    })();
    return inflight.current;
  }, []);

  // Un cambio de cantidades no invalida la verificación; agregar productos nuevos sí.
  const idsSig = useMemo(() => [...new Set(items.map((it) => it.id))].sort((a, b) => a - b).join(","), [items]);
  const prevSig = useRef(idsSig);
  useEffect(() => {
    if (prevSig.current === idsSig) return;
    const added = idsSig.split(",").some((id) => id && !prevSig.current.split(",").includes(id));
    prevSig.current = idsSig;
    if (added && validationRef.current.status === "ok") setValidation({ status: "idle", checkedAt: 0 });
  }, [idsSig]);

  const openCart = useCallback(() => {
    rememberOpener();
    setIsOpen(true);
    const { units, totalCents } = cartTotals(itemsRef.current);
    track("abrir_carrito", { un: units, m: totalCents });
  }, []);
  const closeCart = useCallback(() => setIsOpen(false), []);

  const totals = useMemo(() => cartTotals(items), [items]);
  const qtyById = useMemo(() => {
    const m = new Map();
    for (const it of items) m.set(it.id, (m.get(it.id) || 0) + it.qty);
    return m;
  }, [items]);

  const value = useMemo(() => ({
    items, totals, qtyById, isOpen, toast, validation,
    addItem, increment, decrement, setQty, removeItem, clearCart, acknowledgeChanges,
    syncProducts, revalidate, openCart, closeCart, showToast, dismissToast,
  }), [
    items, totals, qtyById, isOpen, toast, validation,
    addItem, increment, decrement, setQty, removeItem, clearCart, acknowledgeChanges,
    syncProducts, revalidate, openCart, closeCart, showToast, dismissToast,
  ]);

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}
