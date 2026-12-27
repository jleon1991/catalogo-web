// Búsqueda local sobre el catálogo cargado (sin llamadas a Odoo por cada letra).
// - Ignora tildes, mayúsculas y signos ("rimel" encuentra "Rímel", "nino" encuentra "Niño").
// - Todas las palabras deben coincidir; admite palabras incompletas ("parl" → "parlante").
// - Busca en nombre, categoría, código interno y código de producto (#123 o 123).

import { effectivePriceOf as ep } from "./pricing.js";

export function normalize(s) {
  return String(s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[´`'’‘]/g, "")
    .replace(/[^a-z0-9#]+/g, " ")
    .trim();
}

export function tokenize(q) {
  return normalize(q).split(" ").filter(Boolean);
}

/** Prepara campos normalizados una sola vez por catálogo. */
export function buildIndex(items, categoriesById) {
  return items.map((p) => {
    const name = normalize(p.name);
    const cat = normalize(categoriesById.get(p.cat)?.name || "");
    const code = normalize(p.code || "");
    return { p, name, words: name.split(" "), hay: `${name} ${cat} ${code} #${p.id} ${p.id}` };
  });
}

function scoreEntry(e, tokens) {
  let score = 0;
  for (const t of tokens) {
    const tk = t.replace(/^#/, "");
    if (/^\d+$/.test(tk) && Number(tk) === e.p.id) { score += 100; continue; }
    if (!e.hay.includes(tk)) return -1;
    if (e.name.startsWith(tk)) score += 12;
    else if (e.words.some((w) => w.startsWith(tk))) score += 8;
    else if (e.name.includes(tk)) score += 4;
    else score += 1; // coincide en categoría o código
  }
  return score;
}

/**
 * @returns {object[]} productos que coinciden, ordenados por relevancia (si hay texto)
 */
export function searchIndex(index, query) {
  const tokens = tokenize(query);
  if (!tokens.length) return index.map((e) => e.p);
  const scored = [];
  for (const e of index) {
    const s = scoreEntry(e, tokens);
    if (s >= 0) scored.push([s, e.p]);
  }
  scored.sort((a, b) => b[0] - a[0] || a[1].seq - b[1].seq || b[1].id - a[1].id);
  return scored.map((x) => x[1]);
}

export const SORTS = {
  relevance: { label: "Más relevantes" },
  featured: { label: "Destacados" },
  newest: { label: "Más recientes" },
  price_asc: { label: "Menor precio" },
  price_desc: { label: "Mayor precio" },
  name_asc: { label: "Nombre A–Z" },
};

export function sortProducts(list, sort, at) {
  const a = [...list];
  switch (sort) {
    case "featured": return a.sort((x, y) => x.seq - y.seq || y.id - x.id);
    case "newest": return a.sort((x, y) => (y.created || "").localeCompare(x.created || "") || y.id - x.id);
    case "price_asc": return a.sort((x, y) => ep(x, at) - ep(y, at) || x.id - y.id);
    case "price_desc": return a.sort((x, y) => ep(y, at) - ep(x, at) || x.id - y.id);
    case "name_asc": return a.sort((x, y) => x.name.localeCompare(y.name, "es"));
    default: return a; // relevancia: orden de searchIndex
  }
}

/** Filtros combinables: búsqueda, categoría y rango de precio (en soles, inclusivo). */
export function filterProducts(index, { q = "", cat = 0, min = null, max = null, sort = "", at } = {}) {
  let list = searchIndex(index, q);
  if (cat) list = list.filter((p) => p.cat === cat);
  if (min != null) list = list.filter((p) => ep(p, at) >= min);
  if (max != null) list = list.filter((p) => ep(p, at) <= max);
  const effective = sort || (tokenize(q).length ? "relevance" : "featured");
  return sortProducts(list, effective, at);
}
