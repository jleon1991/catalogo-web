import { useEffect, useLayoutEffect, useRef } from "react";

// Elemento que abrió el próximo diálogo, recordado en el momento de activarlo (clic o Enter).
// Si se tomara al montar el diálogo, una tecla pulsada mientras se carga podría haber movido el foco.
let pendingOpener = null;
export function rememberOpener(el = typeof document !== "undefined" ? document.activeElement : null) {
  pendingOpener = el && el !== document.body ? el : null;
}

let lockCount = 0;
// Mientras haya un diálogo abierto, el contenido de fondo queda inerte (ni foco ni lector de pantalla).
const BACKGROUND = ".hdr, main, .foot, .bnav, .skip";
function setBackgroundInert(on) {
  for (const el of document.querySelectorAll(BACKGROUND)) {
    if (on) el.setAttribute("inert", ""); else el.removeAttribute("inert");
  }
}
function lockScroll() {
  if (lockCount++ === 0) { document.body.style.overflow = "hidden"; setBackgroundInert(true); }
}
function unlockScroll() {
  lockCount = Math.max(0, lockCount - 1);
  if (lockCount === 0) { document.body.style.overflow = ""; setBackgroundInert(false); }
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Comportamiento accesible de diálogo: bloquea el scroll, cierra con Escape,
 * mantiene el foco dentro y lo devuelve al elemento que lo abrió.
 */
export function useDialog(active, onClose) {
  const ref = useRef(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; }, [onClose]);

  // useLayoutEffect: el foco entra al diálogo y el fondo queda inerte antes de pintar, sin
  // ventana en la que el teclado siga actuando sobre la página de fondo.
  useLayoutEffect(() => {
    if (!active) return;
    const opener = pendingOpener && document.contains(pendingOpener) ? pendingOpener : document.activeElement;
    pendingOpener = null;
    lockScroll();

    const node = ref.current;
    const first = node?.querySelector("[data-autofocus]") || node?.querySelector(FOCUSABLE);
    first?.focus({ preventScroll: true });

    const onKey = (e) => {
      if (!ref.current) return;
      // solo el diálogo superior responde
      const dialogs = document.querySelectorAll("[data-ltc-dialog]");
      if (dialogs[dialogs.length - 1] !== ref.current) return;
      if (e.key === "Escape") {
        e.preventDefault();
        onCloseRef.current?.();
        return;
      }
      if (e.key !== "Tab") return;
      const els = Array.from(ref.current.querySelectorAll(FOCUSABLE)).filter(
        (el) => el.offsetParent !== null || el === document.activeElement
      );
      if (!els.length) return;
      // El foco se mueve siempre de forma explícita: Safari omite los enlaces con Tab
      // por defecto y, sin esto, el foco podría salir del diálogo.
      e.preventDefault();
      const idx = els.indexOf(document.activeElement);
      const next = idx === -1
        ? els[0]
        : els[(idx + (e.shiftKey ? -1 : 1) + els.length) % els.length];
      next.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      unlockScroll();
      if (opener && typeof opener.focus === "function" && document.contains(opener)) {
        const restore = () => { if (document.contains(opener) && document.activeElement !== opener) opener.focus({ preventScroll: true }); };
        restore();
        // WebKit aplica la retirada de «inert» en el siguiente fotograma: si el foco no llegó al
        // elemento que abrió el diálogo (o el navegador lo movió a otro), se devuelve entonces.
        requestAnimationFrame(() => requestAnimationFrame(() => {
          const a = document.activeElement;
          if (!a || a === document.body || !a.closest("[data-ltc-dialog]")) restore();
        }));
      }
    };
  }, [active]);

  return ref;
}
