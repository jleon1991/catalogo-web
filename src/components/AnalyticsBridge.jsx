// Puente entre la navegación y la analítica anónima (Storefront v2.3). No dibuja nada.
// Registra: visita, categorías y secciones consultadas, vistas de producto (con la lista de origen),
// clics en ofertas e impresión de la sección «Ofertas y remates». Búsquedas: ListingView.
// Carrito y WhatsApp: CartProvider y CartUI.
import { useEffect, useRef } from "react";
import { useRoute } from "../lib/router";
import { recentList, setContext, setLastPick, setPromoLookup, startAnalytics, track } from "../lib/analytics";
import { priceInfo } from "../lib/pricing";

const LISTS = new Set(["ofertas", "novedades", "destacados", "regalo", "hasta50"]);
const contextOf = (r) => (r.section ? r.section : r.q ? "busqueda" : r.cat ? "categoria" : r.all ? "listado" : "inicio");

let currentRoute = {};

export default function AnalyticsBridge({ catalog }) {
  const route = useRoute();
  const ready = !!catalog.data;
  const first = useRef(true);
  const prev = useRef({ cat: 0, section: "", all: false, product: 0 });
  const offersSeen = useRef(false);

  useEffect(() => {
    startAnalytics();
    const onClick = (ev) => {
      const card = ev.target?.closest?.("article.card[data-product-id]");
      if (!card) return;
      const sec = card.closest('section[data-testid^="section-"]');
      const list = sec ? sec.getAttribute("data-testid").slice(8) : null;
      setLastPick(list && LISTS.has(list) ? list : contextOf(currentRoute));
      const id = Number(card.getAttribute("data-product-id"));
      // Clic para ver una oferta desde la sección «Ofertas y remates» (no cuenta el botón «Agregar»).
      if (list === "ofertas" && id && ev.target.closest('[data-testid="card-link"]')) track("clic", { p: id, o: "ofertas", pr: 1 });
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  // Contexto de navegación y consultas de categoría/sección.
  useEffect(() => {
    currentRoute = route;
    setContext(route.product ? "detalle" : contextOf(route));
    const p = prev.current;
    if (route.cat && route.cat !== p.cat) track("categoria", { c: route.cat });
    if (route.section && route.section !== p.section) track("seccion", { x: route.section });
    if (route.all && !p.all) track("seccion", { x: "todo" });
    prev.current = { ...p, cat: route.cat, section: route.section, all: route.all };
  }, [route]);

  // Vista de producto (al abrir el detalle).
  useEffect(() => {
    if (!ready) return undefined;
    const byId = new Map(catalog.data.items.map((x) => [x.id, x]));
    setPromoLookup((id) => { const it = byId.get(id); return it && priceInfo(it).promo; });
    return () => setPromoLookup(null);
  }, [ready, catalog.data]);

  useEffect(() => {
    if (!ready) return;
    const id = route.product;
    if (id && id !== prev.current.product) {
      const it = catalog.data.items.find((x) => x.id === id);
      const origin = first.current ? "directo" : recentList() || contextOf(route);
      let promo = 0;
      try { promo = it && priceInfo(it).promo ? 1 : 0; } catch { promo = 0; }
      track("vista", { p: id, o: origin, pr: promo, c: it?.cat || undefined });
    }
    prev.current.product = id;
    first.current = false;
  }, [route.product, ready]); // eslint-disable-line react-hooks/exhaustive-deps -- solo al cambiar el producto abierto

  // Impresión de la sección «Ofertas y remates» (una vez por visita, al verse al menos un 30 %).
  useEffect(() => {
    if (!ready || offersSeen.current || route.view === "list" || typeof IntersectionObserver === "undefined") return undefined;
    let io = null;
    const raf = requestAnimationFrame(() => {
      const el = document.querySelector('[data-testid="section-ofertas"]');
      if (!el) return;
      io = new IntersectionObserver((ents) => {
        if (offersSeen.current || !ents.some((e) => e.isIntersecting)) return;
        offersSeen.current = true;
        track("oferta_vista", { k: el.querySelectorAll('[data-testid="card-link"]').length || 1 });
        io.disconnect();
      }, { threshold: 0.3 });
      io.observe(el);
    });
    return () => { cancelAnimationFrame(raf); io?.disconnect(); };
  }, [ready, route.view, catalog.data]);

  return null;
}
