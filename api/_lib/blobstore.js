// Adaptador de Vercel Blob (almacén PRIVADO) para el catálogo persistente.
// Autenticación: OIDC del proyecto (VERCEL_OIDC_TOKEN + BLOB_STORE_ID), que el SDK usa por defecto
// en las funciones de Vercel. No se usa ni se expone ningún token en el navegador ni en el código.
// Cada entorno usa su propio almacén y además su propio prefijo (preview/, production/, development/).
import { get, put, del, BlobPreconditionFailedError } from "@vercel/blob";
import { getVercelOidcTokenSync } from "@vercel/functions/oidc";
import { PreconditionFailed, keysFor } from "./snapshot.js";

// Solo OIDC: el almacén se identifica con BLOB_STORE_ID y el SDK se autentica con el token OIDC
// del proyecto. No se usa ningún token estático de lectura/escritura.
export function blobConfigured(env = process.env) {
  return !!env.BLOB_STORE_ID;
}

export function envPrefix(env = process.env) {
  const e = env.VERCEL_ENV || "development";
  return ["production", "preview", "development"].includes(e) ? e : "development";
}

// Lecturas: 4 s (la visita recurre a la lectura directa si el almacén no responde a tiempo).
// Escrituras: 10 s (solo la sincronización escribe; no afecta a la navegación).
// Método de autenticación que usará el SDK (mismo orden: OIDC disponible → OIDC; si no, token estático).
// Solo devuelve el tipo ("oidc" | "token" | "none"), nunca valores. Sirve de evidencia en los registros.
export function blobAuthKind(env = process.env) {
  try { if (getVercelOidcTokenSync()) return "oidc"; } catch { /* sin token OIDC en este contexto */ }
  return env.BLOB_READ_WRITE_TOKEN ? "token" : "none";
}

export const strongEtag = (e) => (typeof e === "string" ? e.replace(/^W\//, "") : e);

const READ_TIMEOUT_MS = 4_000, WRITE_TIMEOUT_MS = 10_000;
const signal = (ms = READ_TIMEOUT_MS) => AbortSignal.timeout(ms);

export function createBlobStore({ counters = { simple: 0, advanced: 0 } } = {}) {
  return {
    counters,
    async get(key) {
      counters.simple++;
      // Lectura consistente (sin caché del CDN de Blob): siempre la última versión.
      const r = await get(key, { access: "private", useCache: false, abortSignal: signal() });
      if (!r || r.statusCode !== 200 || !r.stream) return null;
      const body = await new Response(r.stream).text();
      // Con cuerpos grandes (transferencia comprimida) get() devuelve una ETag débil (W/"…"), pero
      // las escrituras condicionales (ifMatch) exigen la ETag fuerte: se normaliza.
      return { body, etag: strongEtag(r.blob.etag) };
    },
    async put(key, body, { ifMatch, create = false } = {}) {
      counters.advanced++;
      const opts = { access: "private", contentType: "application/json", addRandomSuffix: false, cacheControlMaxAge: 60, abortSignal: signal(WRITE_TIMEOUT_MS) };
      if (ifMatch) opts.ifMatch = ifMatch;
      else opts.allowOverwrite = !create;
      try {
        const r = await put(key, body, opts);
        return { etag: r.etag };
      } catch (e) {
        if (e instanceof BlobPreconditionFailedError) throw new PreconditionFailed(key);
        // Creación exclusiva (allowOverwrite: false): el SDK rechaza la escritura si el objeto ya
        // existe («This blob already exists»). Equivale a una precondición fallida.
        if (create && /already exists/i.test(String(e?.message))) throw new PreconditionFailed(key);
        throw e;
      }
    },
    async del(key, { ifMatch } = {}) {
      try { await del(key, ifMatch ? { ifMatch, abortSignal: signal(WRITE_TIMEOUT_MS) } : { abortSignal: signal(WRITE_TIMEOUT_MS) }); }
      catch (e) { if (e instanceof BlobPreconditionFailedError) throw new PreconditionFailed(key); throw e; }
    },
  };
}

export const blobKeys = (env = process.env) => keysFor(envPrefix(env));
