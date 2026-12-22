// Datos de encuadre de imágenes: se piden una vez, en segundo plano y con baja prioridad.
// Si no llegan, las imágenes se muestran igual (encuadre por defecto).
import { useSyncExternalStore } from "react";
import { decodeHint, framing } from "./imageFraming.js";

let hints = null;
let requested = false;
const listeners = new Set();

export function requestImageHints() {
  if (requested || typeof window === "undefined") return;
  requested = true;
  const run = () =>
    fetch("/api/image-hints", { priority: "low" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (j && j.hints) { hints = j.hints; for (const l of listeners) l(); }
      })
      .catch(() => {});
  (window.requestIdleCallback || ((f) => setTimeout(f, 1200)))(run, { timeout: 4000 });
}

const subscribe = (l) => { listeners.add(l); return () => listeners.delete(l); };
const snap = () => hints;

/** Encuadre y fondo para un producto en su versión de imagen actual (null si no aplica). */
export function useImageHint(id, version) {
  const all = useSyncExternalStore(subscribe, snap, snap);
  const h = all ? decodeHint(all[id]) : null;
  if (!h || h.v !== String(version)) return null;
  return { bg: h.uniform >= 0.9 ? h.bg : null, frame: framing(h), lowRes: h.lo, ratio: h.r };
}
