// Vocabulario de búsquedas a partir del catálogo publicado (instantánea del almacén o lectura
// directa). Se guarda en memoria de la instancia 30 min. Si no se puede obtener, devuelve null y las
// búsquedas se cuentan solo como «fuera del vocabulario» (nunca se guarda texto por error).
import { buildVocabulary } from "./vocabulary.js";
import { decodeSnapshot } from "../snapshot.js";
import { blobConfigured, createBlobStore, blobKeys } from "../blobstore.js";
import { loadCatalog } from "../catalog.js";

const TTL_MS = 30 * 60_000;
let cached = null, at = 0, pending = null;
let loader = defaultLoader;

async function defaultLoader() {
  if (blobConfigured()) {
    const r = await createBlobStore().get(blobKeys().snapshot);
    const d = r && decodeSnapshot(r.body);
    if (d?.ok) return d.snap.catalog;
  }
  return loadCatalog();
}

export function setVocabularyLoader(fn) { loader = fn || defaultLoader; cached = null; at = 0; pending = null; }

export async function getVocabulary({ now = Date.now(), timeoutMs = 2_000 } = {}) {
  if (cached && now - at < TTL_MS) return cached;
  if (!pending) {
    pending = Promise.resolve().then(() => loader()).then((cat) => { const v = buildVocabulary(cat); if (v.size) { cached = v; at = Date.now(); } return cached; })
      .catch(() => cached).finally(() => { pending = null; });
  }
  const timeout = new Promise((r) => setTimeout(() => r(cached), timeoutMs));
  return Promise.race([pending, timeout]);
}
