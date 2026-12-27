// Estado de navegación en la URL (compartible y compatible con el botón "atrás").
//   ?vista=todo           listado completo
//   ?seccion=novedades    listado de una sección (ofertas | novedades | destacados | regalo | hasta50)
//   ?categoria=3          categoría eCommerce de Odoo
//   ?q=texto              búsqueda
//   ?min=10&max=50        rango de precio en soles
//   ?orden=price_asc      orden
//   ?producto=123         detalle (se abre sobre la vista actual)
//   ?print=1&scope=...    vista de impresión / PDF (compatibilidad v1.1)
import { useSyncExternalStore } from "react";

const listeners = new Set();
const emit = () => { for (const l of listeners) l(); };
if (typeof window !== "undefined") window.addEventListener("popstate", emit);

const num = (v) => { if (v == null || v === "") return null; const n = Number(String(v).replace(",", ".")); return Number.isFinite(n) && n >= 0 ? n : null; };
const int = (v) => { const n = Number.parseInt(v, 10); return Number.isInteger(n) && n > 0 ? n : 0; };
export const SECTIONS = ["ofertas", "novedades", "destacados", "regalo", "hasta50"];

export function parseRoute(search) {
  const u = new URLSearchParams(search);
  const r = {
    q: (u.get("q") || "").slice(0, 100),
    cat: int(u.get("categoria")),
    section: SECTIONS.includes(u.get("seccion")) ? u.get("seccion") : "",
    min: num(u.get("min")),
    max: num(u.get("max")),
    sort: u.get("orden") || "",
    product: int(u.get("producto")),
    all: u.get("vista") === "todo",
    print: u.get("print") === "1",
  };
  r.view = r.print ? "print" : r.all || r.q || r.cat || r.section || r.min != null || r.max != null ? "list" : "home";
  return r;
}

let cachedSearch = null, cachedRoute = null;
function snapshot() {
  const s = window.location.search;
  if (s !== cachedSearch) { cachedSearch = s; cachedRoute = parseRoute(s); }
  return cachedRoute;
}
const subscribe = (l) => { listeners.add(l); return () => listeners.delete(l); };

export function useRoute() {
  return useSyncExternalStore(subscribe, snapshot, () => parseRoute(""));
}

const KEYS = { q: "q", cat: "categoria", section: "seccion", min: "min", max: "max", sort: "orden", product: "producto", all: "vista" };

export function buildSearch(route) {
  const u = new URLSearchParams();
  if (route.all) u.set("vista", "todo");
  if (route.section) u.set("seccion", route.section);
  if (route.cat) u.set("categoria", String(route.cat));
  if (route.q) u.set("q", route.q);
  if (route.min != null) u.set("min", String(route.min));
  if (route.max != null) u.set("max", String(route.max));
  if (route.sort) u.set("orden", route.sort);
  if (route.product) u.set("producto", String(route.product));
  const s = u.toString();
  return s ? `?${s}` : "";
}

/** Navega fusionando cambios. `replace` evita llenar el historial (p. ej. al escribir). */
export function navigate(patch, { replace = false, reset = false, scroll = true } = {}) {
  const cur = reset ? parseRoute("") : snapshot();
  const next = { ...cur, ...patch };
  for (const k of Object.keys(KEYS)) if (!(k in next)) next[k] = cur[k];
  const url = `${window.location.pathname}${buildSearch(next)}`;
  if (url === `${window.location.pathname}${window.location.search}`) return;
  window.history[replace ? "replaceState" : "pushState"]({ ltc: 1 }, "", url);
  emit();
  if (scroll && !("product" in patch && Object.keys(patch).length === 1)) window.scrollTo({ top: 0, behavior: "instant" in window ? "instant" : "auto" });
}

export function href(patch, { reset = true } = {}) {
  const base = reset ? parseRoute("") : snapshot();
  return `${window.location.pathname}${buildSearch({ ...base, ...patch })}`;
}

/** Cierra el detalle: vuelve atrás si se abrió desde la app, o limpia el parámetro si fue un enlace directo. */
export function closeProduct() {
  if (window.history.state?.ltcProductFrom) window.history.back();
  else navigate({ product: 0 }, { replace: true, scroll: false });
}

import { rememberOpener } from "./useDialog.js";

export function openProduct(id) {
  rememberOpener();
  const url = `${window.location.pathname}${buildSearch({ ...snapshot(), product: id })}`;
  window.history.pushState({ ltc: 1, ltcProductFrom: 1 }, "", url);
  emit();
}
