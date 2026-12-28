// Analítica comercial: vocabulario cerrado para las búsquedas.
//
// No se guarda texto libre. Una búsqueda solo se conserva como TÉRMINO NORMALIZADO si todas sus
// palabras pertenecen al vocabulario de la tienda: palabras de los nombres de productos y categorías
// del catálogo publicado, más una lista corta de tipos de producto genéricos (para detectar demanda
// de artículos que hoy no se venden, p. ej. «licuadora»). Cualquier otra búsqueda se cuenta solo de
// forma agregada («fuera del vocabulario»), sin conservar ninguna palabra.
//
// Así un nombre, un teléfono, una dirección o cualquier texto personal nunca llega al almacén.

// Tipos de producto genéricos (sustantivos comunes; no son datos personales).
export const GENERIC_TERMS = [
  "perfume", "perfumes", "colonia", "colonias", "fragancia", "fragancias", "crema", "cremas", "locion", "lociones",
  "shampoo", "champu", "acondicionador", "jabon", "jabones", "desodorante", "desodorantes", "talco", "gel", "serum",
  "labial", "labiales", "base", "polvo", "rimel", "mascara", "delineador", "sombra", "sombras", "esmalte", "esmaltes",
  "maquillaje", "brocha", "brochas", "protector", "bloqueador", "solar", "facial", "corporal", "manos", "cabello",
  "reloj", "relojes", "cartera", "carteras", "billetera", "billeteras", "bolso", "bolsos", "mochila", "mochilas",
  "aretes", "collar", "collares", "pulsera", "pulseras", "anillo", "anillos", "lentes", "gorra", "gorras",
  "polo", "polos", "pantalon", "pantalones", "casaca", "casacas", "medias", "pijama", "pijamas", "ropa", "zapatillas",
  "licuadora", "licuadoras", "plancha", "planchas", "olla", "ollas", "sarten", "sartenes", "hervidor", "cafetera",
  "tostadora", "batidora", "extractor", "freidora", "microondas", "ventilador", "secadora", "secador", "alisadora",
  "rizador", "afeitadora", "depiladora", "audifonos", "auriculares", "parlante", "parlantes", "cargador", "cargadores",
  "cable", "cables", "mouse", "teclado", "teclados", "memoria", "usb", "celular", "funda", "fundas", "mica", "linterna",
  "juguete", "juguetes", "peluche", "peluches", "regalo", "regalos", "navidad", "oferta", "ofertas", "remate", "promocion",
  "niño", "niña", "niños", "niñas", "bebe", "hombre", "mujer", "dama", "caballero", "unisex",
];
// Palabras de enlace que se aceptan dentro de un término pero no lo forman por sí solas.
const STOP = new Set(["de", "del", "la", "el", "los", "las", "para", "con", "sin", "y", "e", "o", "en", "a", "por", "un", "una"]);
const MAX_WORDS = 4;
const MIN_WORD = 2;

/** Minúsculas, sin tildes ni signos; la ñ se conserva. */
export function normalizeText(s) {
  return String(s || "").normalize("NFKC").toLowerCase().replace(/ñ/g, "\uE000").normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "").replace(/\uE000/g, "ñ").replace(/[^a-z0-9ñ]+/g, " ").replace(/\s+/g, " ").trim();
}

/** Construye el vocabulario a partir del catálogo publicado ({ items, categories }). */
export function buildVocabulary(catalog, extra = GENERIC_TERMS) {
  const v = new Set();
  const add = (text) => {
    for (const w of normalizeText(text).split(" ")) {
      // Palabras de 2+ letras; números solo si son cortos (tallas, ml, modelos), nunca 5+ cifras.
      if (w.length >= MIN_WORD && !/\d{5,}/.test(w) && !STOP.has(w)) v.add(w);
    }
  };
  for (const i of catalog?.items || []) { add(i.name); if (i.brand) add(i.brand); }
  for (const c of catalog?.categories || []) add(c.name);
  for (const w of extra) add(w);
  return v;
}

/**
 * Clasifica una búsqueda frente al vocabulario.
 * Devuelve { term } si todas las palabras significativas están en el vocabulario (término normalizado,
 * hasta 4 palabras), o { outside: true } si alguna no lo está o el texto no es válido.
 */
export function classifySearch(raw, vocab) {
  if (typeof raw !== "string" || !vocab || !vocab.size) return { outside: true };
  const words = normalizeText(raw).split(" ").filter(Boolean);
  if (!words.length) return { outside: true };
  const sig = words.filter((w) => !STOP.has(w));
  if (!sig.length || sig.length > MAX_WORDS) return { outside: true };
  if (sig.some((w) => w.length < MIN_WORD || /\d{5,}/.test(w) || !vocab.has(w))) return { outside: true };
  return { term: sig.join(" ") };
}
