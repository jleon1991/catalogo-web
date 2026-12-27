// Precio efectivo en el navegador: el catálogo trae el precio habitual (`price`) y, si hay
// promoción, sus ventanas (`pr: [{s, e, p}]`, fechas ISO en UTC). La ventana vigente se decide
// aquí, en el momento, con la misma regla que Odoo (inclusiva en ambos extremos): el cambio de
// precio al inicio y al fin de la campaña es exacto aunque el catálogo venga de la caché.
//
// Modo simulación (solo Preview): si la API declara `promo.sim`, `?simular=2027-01-10T12:00`
// (hora de Lima) fija el «ahora» para revisar los precios antes, durante y después.

const LIMA_OFFSET = "-05:00"; // Perú no usa horario de verano
const SIM_KEY = "ltc_simular";
let simAllowed = false;

if (typeof window !== "undefined") {
  try {
    const q = new URLSearchParams(window.location.search).get("simular");
    if (q === "0" || q === "no") window.sessionStorage.removeItem(SIM_KEY);
    else if (q && /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?$/.test(q)) window.sessionStorage.setItem(SIM_KEY, q);
  } catch { /* almacenamiento no disponible */ }
}

/** La API habilita la simulación solo fuera de producción (promo.sim). */
export function setSimulationAllowed(on) { simAllowed = !!on; }

/** Instante simulado (Date) o null. */
export function simulatedNow() {
  if (!simAllowed || typeof window === "undefined") return null;
  let q = null;
  try { q = window.sessionStorage.getItem(SIM_KEY); } catch { return null; }
  if (!q) return null;
  const iso = q.length === 10 ? `${q}T12:00:00${LIMA_OFFSET}` : `${q.length === 16 ? `${q}:00` : q}${LIMA_OFFSET}`;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

export const nowForPricing = () => simulatedNow() || new Date();

const cents = (x) => Math.round((Number(x) + Number.EPSILON) * 100);

/** Ventana vigente (la primera por prioridad) o null. */
export function activeWindow(windows, at = nowForPricing()) {
  const ms = at.getTime();
  for (const w of windows || []) {
    if (w.s && Date.parse(w.s) > ms) continue;
    if (w.e && Date.parse(w.e) < ms) continue;
    return w;
  }
  return null;
}

/**
 * Información de precio de un producto del catálogo en `at`:
 * { price, regular, promo, discountPct, savings, until }.
 * El porcentaje se redondea hacia abajo: nunca se anuncia más descuento que el real.
 */
export function priceInfo(p, at = nowForPricing()) {
  const regular = cents(p?.price) / 100;
  const w = activeWindow(p?.pr, at);
  if (!w || cents(w.p) >= cents(regular)) return { price: w ? cents(w.p) / 100 : regular, regular, promo: false, discountPct: 0, savings: 0, until: null };
  const rc = cents(regular), pc = cents(w.p);
  return {
    price: pc / 100,
    regular,
    promo: true,
    discountPct: Math.floor(((rc - pc) * 100) / rc + 1e-9),
    savings: (rc - pc) / 100,
    until: w.e || null,
  };
}

/** Precio efectivo (promoción vigente incluida): el que se usa para ordenar, filtrar y pedir. */
export const effectivePriceOf = (p, at) => priceInfo(p, at).price;

/** S/ 1.234,90 — soles con coma decimal y punto de miles (mismo formato que Odoo y los carteles). */
export function formatSoles(n) {
  const v = Number(n);
  const c = Math.abs(cents(Number.isFinite(v) ? v : 0));
  const ent = String(Math.floor(c / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${v < 0 ? "-" : ""}S/ ${ent},${String(c % 100).padStart(2, "0")}`;
}

/** «17/01/2027» en hora de Lima. */
export function formatLimaDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("es-PE", { timeZone: "America/Lima", day: "2-digit", month: "2-digit", year: "numeric" });
}

/** Texto de vigencia: «Precio válido hasta el 17/01/2027». */
export const untilText = (iso) => (iso ? `Precio válido hasta el ${formatLimaDate(iso)}` : "");

/** Aviso de stock de productos en promoción: «Quedan 3 unidades». */
export function stockText(units) {
  const n = Number(units);
  if (!Number.isFinite(n) || n <= 0) return "";
  return n === 1 ? "Queda 1 unidad" : `Quedan ${n} unidades`;
}
