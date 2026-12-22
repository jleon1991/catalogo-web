// Utilidades de texto para enlaces wa.me (sin dependencias: usadas también en pruebas Node).
//
// BUG-001: algunos clientes de WhatsApp corrompen los caracteres fuera del plano
// básico Unicode (emojis como U+1F44B, pares sustitutos en UTF-16) cuando llegan
// como texto precargado por wa.me y muestran «�». La codificación UTF-8 del sitio
// es correcta; por robustez, los mensajes solo usan caracteres del plano básico.

const ASTRAL = /[\u{10000}-\u{10FFFF}]/gu;
// sustitutos huérfanos (texto UTF-16 mal formado)
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
// selectores de variación, ZWJ y otros invisibles que acompañan a emojis
const INVISIBLE = /[\uFE00-\uFE0F\u200B-\u200D\u2060\uFEFF]/g;

/** Texto de un dato (p. ej. nombre de producto): NFC, una sola línea, espacios normalizados. */
export function cleanText(value) {
  return String(value ?? "")
    .normalize("NFC")
    .replace(LONE_SURROGATE, "")
    .replace(ASTRAL, "")
    .replace(INVISIBLE, "")
    .replace(/\p{Cc}/gu, " ") // controles y saltos de línea
    .replace(/\s+/g, " ")
    .trim();
}

/** Mensaje completo: conserva saltos de línea, elimina caracteres no seguros. */
export function sanitizeWhatsAppText(text) {
  return String(text ?? "")
    .normalize("NFC")
    .replace(/\r\n?/g, "\n")
    .replace(LONE_SURROGATE, "")
    .replace(ASTRAL, "")
    .replace(INVISIBLE, "")
    .replace(/(?!\n)\p{Cc}/gu, " ") // controles, salvo el salto de línea
    .split("\n")
    .map((l) => l.replace(/[ \t]+/g, " ").trimEnd())
    .join("\n")
    .trim();
}

/**
 * Negrita de WhatsApp (*texto*). El texto se limpia para que los marcadores
 * queden pegados a caracteres visibles (si no, WhatsApp no aplica el formato)
 * y se neutraliza un «*» interno, que cerraría la negrita antes de tiempo.
 */
export function waBold(value) {
  const t = cleanText(value).replace(/\*/g, "∗");
  return t ? `*${t}*` : "";
}

/** encodeURIComponent estricto (RFC 3986): también codifica ! ' ( ) * . Una sola vez. */
export function encodeWhatsAppText(text) {
  return encodeURIComponent(sanitizeWhatsAppText(text)).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

export function buildWhatsAppUrl(phone, text) {
  return `https://wa.me/${String(phone).replace(/\D/g, "")}?text=${encodeWhatsAppText(text)}`;
}
