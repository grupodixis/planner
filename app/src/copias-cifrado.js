// Formato de las copias cifradas (.s360): «S360BK1\n» (8) + sal (16) + iv (12) + datos cifrados AES-256-GCM + etiqueta (16).
// La clave sale de la contraseña con scrypt (N=16384, r=8, p=1). Sin la contraseña no se puede leer (ni nosotros).
// Lo usan la aplicación (cifrar al hacer la copia) y herramientas/copias/descifrar.js (sin dependencias, para un servidor nuevo).
const crypto = require('crypto');
const fs = require('fs');
const { pipeline } = require('stream/promises');

const MAGIA = Buffer.from('S360BK1\n');
const clave = (pass, sal) => crypto.scryptSync(String(pass), sal, 32, { N: 16384, r: 8, p: 1 });

// cifra un flujo hacia un archivo; devuelve { bytes, md5 } del archivo escrito
async function cifrarA(origen, destino, pass) {
  const { Transform } = require('stream');
  const sal = crypto.randomBytes(16); const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', clave(pass, sal), iv);
  const md5 = crypto.createHash('md5'); let bytes = 0;
  const contar = (b) => { md5.update(b); bytes += b.length; };
  const out = fs.createWriteStream(destino);
  const cab = Buffer.concat([MAGIA, sal, iv]); contar(cab); out.write(cab);
  // la etiqueta GCM va al final, cuando el cifrado ha terminado y todo lo cifrado ya está escrito (en orden)
  const medir = new Transform({
    transform(b, _e, cb) { contar(b); cb(null, b); },
    flush(cb) { const tag = c.getAuthTag(); contar(tag); this.push(tag); cb(); },
  });
  await pipeline(origen, c, medir, out);
  return { bytes, md5: md5.digest('hex') };
}

// descifra un archivo .s360 hacia un flujo de escritura (comprueba la etiqueta: si la contraseña o el archivo no valen, falla)
async function descifrarDe(archivo, destino, pass) {
  const tam = fs.statSync(archivo).size;
  if (tam < 8 + 16 + 12 + 16) throw new Error('El archivo es demasiado pequeño para ser una copia');
  const fd = fs.openSync(archivo, 'r');
  const cab = Buffer.alloc(36); fs.readSync(fd, cab, 0, 36, 0);
  const tag = Buffer.alloc(16); fs.readSync(fd, tag, 0, 16, tam - 16); fs.closeSync(fd);
  if (!cab.subarray(0, 8).equals(MAGIA)) throw new Error('No es una copia de Planéalo (.s360)');
  const d = crypto.createDecipheriv('aes-256-gcm', clave(pass, cab.subarray(8, 24)), cab.subarray(24, 36));
  d.setAuthTag(tag);
  await pipeline(fs.createReadStream(archivo, { start: 36, end: tam - 17 }), d, destino).catch((e) => {
    throw new Error(/auth|unable to authenticate/i.test(e.message) ? 'La contraseña no es la de esta copia, o el archivo está dañado' : e.message);
  });
}

module.exports = { cifrarA, descifrarDe, MAGIA };
