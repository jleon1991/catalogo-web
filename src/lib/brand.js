import { buildWhatsAppUrl } from "./whatsapp.js";

export const BRAND = {
  name: "La Tiendita de Cris",
  slogan: "Productos útiles, prácticos y divertidos para tu día a día.",
  whatsapp: "51988694721",
  odooShopUrl: "https://la-tiendita-de-cris.odoo.com/shop",
};

export function formatPEN(value) {
  const n = Number(value ?? 0);
  return `S/ ${(Number.isFinite(n) ? n : 0).toFixed(2)}`;
}

export function waLink(text) {
  return buildWhatsAppUrl(BRAND.whatsapp, text);
}
