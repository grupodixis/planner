#!/usr/bin/env node
// Descifra una copia de Planéalo (.s360) para restaurarla. No necesita nada más que Node 18+.
//   S360_CLAVE='la contraseña de las copias' node descifrar.js copia.sql.gz.s360 copia.sql.gz
//   (salida «-» = a la salida estándar). Si falta S360_CLAVE, la pregunta.
// Después: base de datos → gunzip copia.sql.gz → desplegar-vps.sh --restaurar copia.sql ; archivos → tar -xzf en el volumen.
const fs = require('fs');
const path = require('path');
const { descifrarDe } = require(fs.existsSync(path.join(__dirname, 'copias-cifrado.js')) ? './copias-cifrado.js' : '../../app/src/copias-cifrado.js');

(async () => {
  const [entrada, salida] = process.argv.slice(2);
  if (!entrada || !salida) { console.error('Uso: S360_CLAVE=… node descifrar.js <copia.s360> <salida | ->'); process.exit(2); }
  let clave = process.env.S360_CLAVE;
  if (!clave) {
    process.stderr.write('Contraseña de las copias: ');
    clave = await new Promise((ok) => { let s = ''; process.stdin.setEncoding('utf8'); process.stdin.on('data', (d) => { s += d; if (s.includes('\n')) ok(s.split('\n')[0]); }); });
  }
  const destino = salida === '-' ? process.stdout : fs.createWriteStream(salida);
  try { await descifrarDe(entrada, destino, clave); if (salida !== '-') console.error(`✔ Descifrada: ${salida}`); }
  catch (e) { console.error(`✕ ${e.message}`); if (salida !== '-') try { fs.unlinkSync(salida); } catch { /* */ } process.exit(1); }
})();
