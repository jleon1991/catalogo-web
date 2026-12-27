// Reloj de promociones: vuelve a pintar la vista exactamente cuando empieza o termina una
// promoción del catálogo (fechas `s`/`e` de las ventanas `pr`), sin sondeos periódicos.
// Así la sección «Ofertas y remates», los precios y las cintas cambian en el minuto exacto aunque
// la página lleve horas abierta.
import { useEffect, useState } from "react";
import { nowForPricing } from "./pricing.js";

const cache = new WeakMap();
const MAX_TIMEOUT_MS = 2 ** 31 - 1; // límite de setTimeout (~24,8 días)

/** Instantes (ms) en que cambia alguna promoción: inicio y fin + 1 s (el fin es inclusivo). */
export function promoBoundaries(data) {
  if (!data) return [];
  let b = cache.get(data);
  if (!b) {
    const s = new Set();
    for (const p of data.items || []) {
      for (const w of p.pr || []) {
        const a = Date.parse(w.s), z = Date.parse(w.e);
        if (Number.isFinite(a)) s.add(a);
        if (Number.isFinite(z)) s.add(z + 1000);
      }
    }
    b = [...s].sort((x, y) => x - y);
    cache.set(data, b);
  }
  return b;
}

/** Número de fronteras ya pasadas en `at`: cambia solo cuando cambia alguna promoción. */
export function promoEpoch(data, at = nowForPricing()) {
  const t = at.getTime();
  let n = 0;
  for (const x of promoBoundaries(data)) { if (x <= t) n++; else break; }
  return n;
}

/** Próxima frontera posterior a `at`, o null. */
export function nextPromoBoundary(data, at = new Date()) {
  const t = at.getTime();
  return promoBoundaries(data).find((x) => x > t) ?? null;
}

/**
 * Hook: instante de referencia para precios y secciones. Es un Date que solo se renueva cuando
 * cambia alguna promoción (o al volver a la pestaña), para usarlo como dependencia de useMemo.
 */
export function usePromoClock(data) {
  const [at, setAt] = useState(() => nowForPricing());
  useEffect(() => {
    const refresh = () => setAt((prev) => (promoEpoch(data, prev) === promoEpoch(data) ? prev : nowForPricing()));
    refresh();
    let timer = null;
    const schedule = () => {
      const nb = nextPromoBoundary(data, new Date());
      if (nb == null) return;
      timer = setTimeout(() => { refresh(); schedule(); }, Math.min(Math.max(nb - Date.now() + 50, 0), MAX_TIMEOUT_MS));
    };
    schedule();
    // Al volver a la pestaña (el navegador puede retrasar los temporizadores en segundo plano).
    const onVisible = () => { if (document.visibilityState === "visible") refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { clearTimeout(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [data]);
  return at;
}
