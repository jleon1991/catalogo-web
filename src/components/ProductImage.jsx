// ProductImage — presentación normalizada de las fotos de Odoo.
// - Marco de proporción fija (sin saltos de diseño) y object-fit: contain (sin deformar ni recortar).
// - Fondo del marco igual al fondo detectado de la foto (sin "cajas" visibles).
// - Encuadre automático con CSS cuando la foto tiene márgenes excesivos (datos de /api/image-hints).
// - srcset con image_256 / image_512 / image_1024 versionadas (caché de 1 año en el navegador).
// - Carga diferida fuera de la primera pantalla, prioridad alta para las imágenes principales,
//   esqueleto mientras carga y alternativa visual si la foto no existe o falla.
// - Recuperación automática: si la foto falla (p. ej., Odoo no disponible y sin copia en el CDN),
//   se reintenta la MISMA URL a los 10 s, 30 s, 60 s y 120 s (solo con la pestaña visible) y al
//   recuperar la conexión. La misma URL no fragmenta la caché; los errores del proxy no se cachean.
import React, { useEffect, useRef, useState } from "react";
import { useImageHint } from "../lib/imageHints";
import { IconImage } from "./Icons";

const SIZES = [256, 512, 1024];
const RETRY_S = [10, 30, 60, 120];

function srcFor(base, size, version) {
  return version ? `${base}_${size}?unique=${version}` : `${base}_${size}`;
}

/**
 * @param {object} props
 * @param {string} props.base   URL sin tamaño: ".../web/image/product.template/123/image"
 * @param {string} props.version versión de imagen (write_date)
 * @param {number} props.id     id de plantilla (para el encuadre automático)
 * @param {"card"|"detail"|"thumb"|"round"|"banner"} props.variant
 * @param {string} props.sizes  atributo sizes
 * @param {boolean} props.priority  imagen principal visible al cargar
 * @param {boolean} props.noImage   Odoo indica que no hay foto
 * @param {string} props.alt
 */
export default function ProductImage({ base, version, id, alt = "", variant = "card", sizes = "(max-width: 767px) 45vw, 240px", priority = false, noImage = false, maxSize = 1024, zoom = null, className = "" }) {
  const [state, setState] = useState(noImage ? "error" : "loading");
  const [attempt, setAttempt] = useState(0);
  const imgRef = useRef(null);
  const hint = useImageHint(id, version);
  const autoFrame = variant !== "thumb" && variant !== "round" ? hint?.frame : null;

  useEffect(() => {
    setState(noImage ? "error" : "loading");
    setAttempt(0);
  }, [base, version, noImage]);

  // Reintentos acotados tras un fallo de carga (no aplica si Odoo indica que no hay foto).
  useEffect(() => {
    if (state !== "error" || noImage || attempt >= RETRY_S.length || typeof window === "undefined") return undefined;
    const retry = () => { setAttempt((a) => a + 1); setState("loading"); };
    let timer = null;
    const schedule = (ms) => { timer = setTimeout(() => (document.visibilityState === "visible" ? retry() : schedule(5000)), ms); };
    schedule(RETRY_S[attempt] * 1000);
    window.addEventListener("online", retry);
    return () => { clearTimeout(timer); window.removeEventListener("online", retry); };
  }, [state, attempt, noImage]);

  // Imagen ya en caché antes de hidratar: marcar como cargada.
  useEffect(() => {
    const el = imgRef.current;
    if (el && el.complete && el.naturalWidth > 0) setState("loaded");
  }, [base, version]);

  const avail = SIZES.filter((s) => s <= maxSize);
  const src = srcFor(base, variant === "thumb" || variant === "round" ? 256 : Math.min(512, maxSize), version);
  const srcSet = avail.map((s) => `${srcFor(base, s, version)} ${s}w`).join(", ");

  let transform;
  if (zoom) transform = `translate(${zoom.tx}%, ${zoom.ty}%) scale(${zoom.scale})`;
  else if (autoFrame) transform = `translate(${autoFrame.tx}%, ${autoFrame.ty}%) scale(${autoFrame.scale})`;

  const style = {};
  if (hint?.bg) style["--pimg-bg"] = hint.bg;
  if (transform) style["--pimg-transform"] = transform;
  // Con encuadre automático el margen ya está incluido en el cálculo (el producto ocupa ≤ 86 %).
  if (autoFrame && !zoom) style["--pimg-pad"] = "0%";

  return (
    <span
      className={`pimg pimg--${variant} is-${state === "loaded" ? "loaded" : state} ${className}`}
      style={style}
      data-framed={autoFrame ? "1" : undefined}
    >
      {state === "error" ? (
        <span className="pimg-fallback" role={alt ? "img" : undefined} aria-label={alt ? `${alt} (sin foto disponible)` : undefined}>
          <IconImage />
          {variant !== "thumb" && variant !== "round" && <span>Foto no disponible</span>}
        </span>
      ) : (
        <img
          key={attempt}
          ref={imgRef}
          src={src}
          srcSet={srcSet}
          sizes={sizes}
          alt={alt}
          width={512}
          height={512}
          loading={priority ? "eager" : "lazy"}
          fetchPriority={priority ? "high" : "auto"}
          decoding="async"
          draggable={false}
          onLoad={() => setState("loaded")}
          onError={() => setState("error")}
        />
      )}
    </span>
  );
}
