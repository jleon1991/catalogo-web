// Métricas de rendimiento de la visita (solo fuera del dominio de producción) para medir la UAT
// en condiciones reales: TTFB, FCP, LCP, tiempo hasta ver productos y estado de la caché del catálogo.
// Se envían una sola vez con sendBeacon a /api/metrics (mismo origen; sin servicios externos).

const PRODUCTION_HOSTS = new Set(["catalogo-web-tj3k.vercel.app", "tienditadecris.pe", "www.tienditadecris.pe"]);
let productsAt = null;
let started = false;

export function markProductsVisible() {
  if (productsAt == null && typeof performance !== "undefined") productsAt = performance.now();
}

export function startMetrics(getCatalog) {
  if (started || typeof window === "undefined" || PRODUCTION_HOSTS.has(location.hostname) || !navigator.sendBeacon || typeof PerformanceObserver === "undefined") return;
  started = true;
  let lcp = null;
  try { new PerformanceObserver((l) => { const e = l.getEntries(); if (e.length) lcp = e[e.length - 1].startTime; }).observe({ type: "largest-contentful-paint", buffered: true }); } catch { /* sin soporte */ }
  let sent = false;
  const send = () => {
    if (sent) return; sent = true;
    const nav = performance.getEntriesByType("navigation")[0];
    const fcp = performance.getEntriesByName("first-contentful-paint")[0];
    const cat = performance.getEntriesByType("resource").find((r) => r.name.includes("/api/catalog"));
    const c = getCatalog();
    const qs = new URLSearchParams(location.search);
    const body = {
      view: qs.get("print") ? "print" : qs.get("producto") ? "product" : (qs.get("q") || qs.get("categoria") || qs.get("seccion") || qs.get("vista")) ? "list" : "home",
      dev: matchMedia("(max-width: 767px)").matches ? "m" : "d",
      nav: nav?.type, ttfb: nav?.responseStart, fcp: fcp?.startTime, lcp, products: productsAt,
      catalogMs: cat ? cat.responseEnd - cat.startTime : null, catalogTtfb: cat ? cat.responseStart - cat.startTime : null,
      cache: c?.cache || null, src: c?.source || null, ageS: c?.data ? Math.round((c.ageBase || 0) / 1000) : null, status: c?.status,
    };
    navigator.sendBeacon("/api/metrics", JSON.stringify(body));
  };
  setTimeout(send, 15_000);
  addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") send(); });
  addEventListener("pagehide", send);
}

