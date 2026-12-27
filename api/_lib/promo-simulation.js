// Reglas SIMULADAS de la liquidación de enero 2027, para revisar la Preview antes de que existan
// en Odoo. Solo se usan con PROMO_SIMULATION=1 y nunca en producción (ver simulationEnabled).
// Mismo formato que product.pricelist.item; ids de PLANTILLA de producto.
// Vigencia: 04/01/2027 00:00:00 a 17/01/2027 23:59:59, hora de Lima (UTC−5).
const S = "2027-01-04 05:00:00";
const E = "2027-01-18 04:59:59";
const pct = (id, tmpl, percent) => ({ id, applied_on: "1_product", product_tmpl_id: [tmpl, ""], compute_price: "percentage", percent_price: percent, fixed_price: 0, min_quantity: 0, date_start: S, date_end: E });

export default [
  pct(9001, 407, 30),    // 416 Parlante portátil mini      50,00 → 35,00
  pct(9002, 399, 30),    // 408 Parlante bluetooth decorativo 60,00 → 42,00
  pct(9003, 137, 30),    // 144 Espejo adhesivo 30 × 30 cm    8,00 → 5,60
  pct(9004, 408, 30),    // 417 Parlante portátil grande     90,00 → 63,00
  pct(9005, 396, 28.78), // 405 Humidificador tipo volcán    49,00 → 34,90
  pct(9006, 397, 30),    // 406 Mouse ergonómico recargable  40,00 → 28,00
  pct(9007, 19, 28.46),  // 19  Mouse ergonómico             39,00 → 27,90
  pct(9008, 395, 30),    // 404 Dispensador lavavajillas      8,00 → 5,60
  pct(9009, 332, 30),    // 341 Mini bolso Liesel            60,00 → 42,00
  pct(9010, 438, 30),    // 447 Mini bolso Zahara            50,00 → 35,00
  pct(9011, 284, 30),    // 293 Billetera Axel               40,00 → 28,00
  pct(9012, 412, 30),    // 421 Reloj Golden Metal           60,00 → 42,00
];
