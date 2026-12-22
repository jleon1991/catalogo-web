import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { CartContext } from "./cartContext";
import {
  CART_STORAGE_KEY,
  cartReducer,
  cartTotals,
  loadStoredCart,
  maxQtyFor,
  normalizeProduct,
  serializeCart,
} from "./cartCore";
import { fetchCatalog } from "../lib/api";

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
    const cur = itemsRef.current.find((it) => it.id === p.id);
    const limit = maxQtyFor({ stock: p.stock });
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
    const short = p.name.length > 42 ? `${p.name.slice(0, 40)}…` : p.name;
    showToast(
      added < qty
        ? `Se agregaron ${added} de ${qty}: límite de unidades alcanzado.`
        : `Agregado: ${short}${after > 1 ? ` (${after} en tu carrito)` : ""}`,
      added < qty ? "warn" : "success"
    );
    return { ok: true, added };
  }, [showToast]);

  const increment = useCallback((id) => dispatch({ type: "INC", id }), []);
  const decrement = useCallback((id) => dispatch({ type: "DEC", id }), []);
  const setQty = useCallback((id, qty) => dispatch({ type: "SET_QTY", id, qty }), []);
  const removeItem = useCallback((id) => dispatch({ type: "REMOVE", id }), []);
  const clearCart = useCallback(() => dispatch({ type: "CLEAR" }), []);
  const acknowledgeChanges = useCallback(() => dispatch({ type: "ACK_CHANGES" }), []);

  /** Actualiza precios/nombres con datos frescos ya cargados en el catálogo. */
  const syncProducts = useCallback((products) => {
    if (!products?.length || !itemsRef.current.length) return;
    dispatch({ type: "SYNC", products, authoritative: false });
  }, []);

  /** Relee el catálogo publicado completo y revalida cada línea del carrito. */
  const revalidate = useCallback(async ({ force = false } = {}) => {
    if (!itemsRef.current.length) return;
    const v = validationRef.current;
    if (v.status === "checking") return;
    if (!force && v.status === "ok" && Date.now() - v.checkedAt < REVALIDATE_TTL_MS) return;
    setValidation({ status: "checking", checkedAt: v.checkedAt });
    try {
      const { items: fresh, complete } = await fetchCatalog({ max: 2000 });
      dispatch({ type: "SYNC", products: fresh, authoritative: complete });
      setValidation({ status: "ok", checkedAt: Date.now() });
    } catch {
      setValidation({ status: "error", checkedAt: Date.now() });
    }
  }, []);

  const openCart = useCallback(() => setIsOpen(true), []);
  const closeCart = useCallback(() => setIsOpen(false), []);

  const totals = useMemo(() => cartTotals(items), [items]);
  const qtyById = useMemo(() => new Map(items.map((it) => [it.id, it.qty])), [items]);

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
