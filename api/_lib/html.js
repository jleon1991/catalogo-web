// Convierte la descripción HTML de Odoo en líneas de texto plano (sin etiquetas ni atributos).
// El resultado se muestra como texto en React, por lo que no puede inyectar HTML ni scripts.

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", laquo: "«", raquo: "»", iexcl: "¡", iquest: "¿", deg: "°", reg: "®", copy: "©", trade: "™" };

export function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === "#") {
      const cp = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(cp) && cp > 0 && cp < 0x110000 ? String.fromCodePoint(cp) : "";
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** @returns {{type: "p"|"li", text: string}[]} */
export function htmlToBlocks(html, { maxBlocks = 60, maxLen = 600 } = {}) {
  if (typeof html !== "string" || !html.trim()) return [];
  let s = html
    .replace(/<(script|style|template|iframe|object|svg)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<li[^>]*>/gi, "\n\u0001")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|h[1-6]|li|ul|ol|tr|section|blockquote)>/gi, "\n")
    .replace(/<[^>]*>/g, " ");
  s = decodeEntities(s).replace(/\p{Cc}/gu, (c) => (c === "\n" || c === "\u0001" ? c : " "));
  const blocks = [];
  for (const raw of s.split("\n")) {
    const isLi = raw.includes("\u0001");
    const text = raw.split("\u0001").join("").replace(/\s+/g, " ").trim();
    if (!text) continue;
    blocks.push({ type: isLi ? "li" : "p", text: text.slice(0, maxLen) });
    if (blocks.length >= maxBlocks) break;
  }
  return blocks;
}
