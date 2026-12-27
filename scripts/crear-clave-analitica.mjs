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

const a = await ask("Clave del panel (mínimo 12 caracteres): ");
if (a.length < 12) { console.error("La clave debe tener al menos 12 caracteres."); process.exit(1); }
const b = await ask("Repite la clave: ");
if (a !== b) { console.error("Las claves no coinciden."); process.exit(1); }
console.log("\nANALYTICS_ADMIN_HASH=" + hashPassphrase(a));
