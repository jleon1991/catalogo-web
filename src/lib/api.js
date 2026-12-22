export async function fetchJson(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

export async function fetchProductsPage({ limit = 60, offset = 0, categId = 0, q = "" }) {
  const params = new URLSearchParams();
  params.set("limit", String(limit));
  params.set("offset", String(offset));
  if (categId > 0) params.set("categ_id", String(categId));
  if (q.trim()) params.set("q", q.trim());
  return fetchJson(`/api/products2?${params.toString()}`);
}

/**
 * Lee todas las páginas del catálogo publicado.
 * Devuelve { items, complete } — complete=false si se alcanzó el tope `max`.
 */
export async function fetchCatalog({ q = "", max = 900 } = {}) {
  const all = [];
  let offset = 0;
  const limit = 120;
  let complete = true;
  while (true) {
    const page = await fetchProductsPage({ limit, offset, categId: 0, q });
    const items = page.items || [];
    all.push(...items);
    if (items.length < limit) break;
    offset += limit;
    if (all.length >= max) { complete = false; break; }
  }
  return { items: all.slice(0, max), complete };
}

export async function fetchAllProducts({ q = "", max = 900 } = {}) {
  return (await fetchCatalog({ q, max })).items;
}
