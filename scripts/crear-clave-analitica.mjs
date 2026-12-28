// Genera el valor de ANALYTICS_ADMIN_HASH para el panel privado de analítica.
// Uso (en tu equipo):  node scripts/crear-clave-analitica.mjs
// Pide la clave sin mostrarla en pantalla y escribe solo el hash (scrypt con sal aleatoria).
// La clave no se guarda en ningún sitio; el hash no permite recuperarla.
// Después, en Vercel → Settings → Environment Variables, crea ANALYTICS_ADMIN_HASH (Production)
// con ese valor. Nunca compartas la clave por chat ni la guardes en el repositorio.
import readline from "node:readline";
import { hashPassphrase } from "../api/_lib/analytics/security.js";

function ask(prompt) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => { if (s.includes(prompt)) rl.output.write(prompt); };
    rl.question(prompt, (a) => { rl.close(); process.stdout.write("\n"); resolve(a); });
  });
}

// Frase de paso larga: con 5 intentos fallidos por cliente cada 15 min y scrypt, adivinarla es inviable.
const a = await ask("Frase de paso del panel (mínimo 16 caracteres, p. ej. 4 palabras): ");
if (a.length < 16) { console.error("La frase debe tener al menos 16 caracteres."); process.exit(1); }
if (new Set(a).size < 8 || /^(.)\1+$/.test(a)) { console.error("La frase es demasiado repetitiva."); process.exit(1); }
const b = await ask("Repite la clave: ");
if (a !== b) { console.error("Las claves no coinciden."); process.exit(1); }
console.log("\nANALYTICS_ADMIN_HASH=" + hashPassphrase(a));
