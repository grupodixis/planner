// 🛡 Control de seguridad del correo: adjuntos peligrosos, suplantación y fraude
const test = require('node:test');
const assert = require('node:assert');
const { simpleParser } = require('mailparser');
const seg = require('../src/correo-seguridad');

// ZIP mínimo (sin comprimir) con los nombres dados; cifrado = marca de contraseña
function zip(nombres, cifrado = false) {
  const locales = []; const central = []; let off = 0;
  for (const n of nombres) {
    const nb = Buffer.from(n); const datos = Buffer.from('x');
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(cifrado ? 1 : 0, 6); lh.writeUInt32LE(1, 18); lh.writeUInt32LE(1, 22); lh.writeUInt16LE(nb.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(cifrado ? 1 : 0, 8); ch.writeUInt32LE(1, 20); ch.writeUInt32LE(1, 24); ch.writeUInt16LE(nb.length, 28); ch.writeUInt32LE(off, 42);
    locales.push(lh, nb, datos); central.push(ch, nb); off += 30 + nb.length + 1;
  }
  const cd = Buffer.concat(central);
  const e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(nombres.length, 8); e.writeUInt16LE(nombres.length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...locales, cd, e]);
}
const pdf = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF');

test('adjuntos: programas, dobles extensiones, macros y disfraces', () => {
  assert.equal(seg.revisarAdjunto('factura.pdf', 'application/pdf', pdf).nivel, 'ok');
  assert.equal(seg.revisarAdjunto('foto.jpg', 'image/jpeg', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0])).nivel, 'ok');
  assert.equal(seg.revisarAdjunto('setup.exe', 'application/octet-stream', Buffer.from('MZ....')).nivel, 'peligroso');
  assert.match(seg.revisarAdjunto('Factura_123.pdf.exe', 'application/octet-stream', Buffer.from('MZ..')).motivos[0], /doble extensión/);
  assert.equal(seg.revisarAdjunto('pago.js', 'text/javascript', Buffer.from('var a')).nivel, 'peligroso');
  assert.equal(seg.revisarAdjunto('pedido.xlsm', 'application/vnd.ms-excel', zip(['[Content_Types].xml'])).nivel, 'peligroso');
  assert.equal(seg.revisarAdjunto('factura.pdf', 'application/pdf', Buffer.from('MZ\x90\x00 programa')).nivel, 'peligroso');   // un programa con nombre de PDF
  assert.equal(seg.revisarAdjunto('factura.pdf', 'application/pdf', zip(['a.txt'])).nivel, 'peligroso');                     // un zip con nombre de PDF
  assert.equal(seg.revisarAdjunto('oferta.docx', 'application/vnd', zip(['[Content_Types].xml', 'word/document.xml', 'word/vbaProject.bin'])).nivel, 'peligroso');
  assert.equal(seg.revisarAdjunto('oferta.docx', 'application/vnd', zip(['[Content_Types].xml', 'word/document.xml'])).nivel, 'ok');
  assert.equal(seg.revisarAdjunto('acceso.html', 'text/html', Buffer.from('<form>')).nivel, 'sospechoso');
  assert.equal(seg.revisarAdjunto('doc.pdf', 'application/pdf', Buffer.from('%PDF-1.4 /OpenAction << /S /Launch /F (cmd.exe) >>')).nivel, 'peligroso');
  assert.equal(seg.revisarAdjunto('doc.pdf', 'application/pdf', Buffer.from('%PDF-1.4 /OpenAction << /S /JavaScript /JS (app.alert(1)) >>')).nivel, 'sospechoso');
});

test('comprimidos: programas dentro, contraseña y los que no se pueden mirar', () => {
  assert.equal(seg.revisarAdjunto('planos.zip', 'application/zip', zip(['planos/p1.pdf', 'planos/p2.dwg'])).nivel, 'ok');
  assert.equal(seg.revisarAdjunto('planos.zip', 'application/zip', zip(['planos/p1.pdf', 'Factura.pdf.exe'])).nivel, 'peligroso');
  assert.equal(seg.revisarAdjunto('docs.zip', 'application/zip', zip(['a.pdf'], true)).nivel, 'peligroso');
  assert.equal(seg.revisarAdjunto('docs.zip', 'application/zip', zip(['acceso.lnk'])).nivel, 'peligroso');
  assert.equal(seg.revisarAdjunto('docs.rar', 'application/x-rar', Buffer.from('Rar!\x1a\x07\x00')).nivel, 'sospechoso');
});

const eml = (cab, cuerpo = 'Hola', html = null) => Buffer.from([
  'From: ' + (cab.from || 'Proveedor <ventas@proveedor.es>'), 'To: compras@hamenorca.com', 'Subject: ' + (cab.subject || 'Oferta'),
  'Message-ID: <x@proveedor.es>', ...(cab.extra || []), 'MIME-Version: 1.0',
  html ? 'Content-Type: text/html; charset=utf-8' : 'Content-Type: text/plain; charset=utf-8', '', html || cuerpo, ''].join('\r\n'));
const revisar = async (b) => seg.revisarCorreo(await simpleParser(b), b, ['hamenorca.com'], { antivirus: false });

test('remitente: suplantación de nuestro dominio, DMARC, nombre engañoso, responder a otro', async () => {
  assert.equal((await revisar(eml({}))).nivel, 'ok');
  const sup = await revisar(eml({ from: 'Pablo <pablo@hamenorca.com>', extra: ['Authentication-Results: mx.hamenorca.com; spf=fail smtp.mailfrom=hamenorca.com; dkim=none'] }));
  assert.equal(sup.nivel, 'peligroso'); assert.match(sup.motivos[0], /nuestro dominio/);
  const propioBien = await revisar(eml({ from: 'Pablo <pablo@hamenorca.com>', extra: ['Authentication-Results: mx; spf=pass; dkim=pass; dmarc=pass'] }));
  assert.equal(propioBien.nivel, 'ok');
  assert.equal((await revisar(eml({ extra: ['Authentication-Results: mx; spf=fail; dkim=fail; dmarc=fail'] }))).nivel, 'peligroso');
  assert.equal((await revisar(eml({ from: '"banco@santander.es" <x@raro.ru>' }))).nivel, 'sospechoso');
  assert.equal((await revisar(eml({ extra: ['Reply-To: pagos@otro-dominio.com'] }))).nivel, 'sospechoso');
});

test('fraude: cambio de cuenta bancaria y enlaces engañosos', async () => {
  const cta = await revisar(eml({ subject: 'Importante' }, 'Le informamos del cambio de cuenta bancaria. Nuevo IBAN: ES00...'));
  assert.equal(cta.nivel, 'sospechoso'); assert.match(cta.motivos.join(' '), /cuenta bancaria/);
  assert.equal((await revisar(eml({}, null, '<p>Pague en <a href="https://malo.xyz/pago">https://www.caixabank.es</a></p>'))).nivel, 'sospechoso');
  assert.equal((await revisar(eml({}, null, '<a href="https://x.com/f/factura.exe">Factura</a>'))).nivel, 'peligroso');
  // las direcciones que acaban en .com no son programas (falsa alarma)
  assert.equal((await revisar(eml({}, null, '<a href="mailto:correos@proveedor.com">correos@proveedor.com</a> <a href="https://www.proveedor.com">www.proveedor.com</a> <a href="https://proveedor.com?x=1">web</a>'))).nivel, 'ok');
  assert.equal((await revisar(eml({}, null, '<a href="https://x.es/f/setup.com?v=2">Factura</a>'))).nivel, 'peligroso');
  assert.equal((await revisar(eml({}, null, '<a href="https://www.proveedor.es/oferta">www.proveedor.es</a>'))).nivel, 'ok');
});

test('sin antivirus configurado no bloquea ni falla', async () => {
  assert.equal(await seg.escanear(Buffer.from('hola')), null);
  assert.equal((await seg.estadoAntivirus()).disponible, false);
});

test('recordatorios: la hora de aviso se entiende en hora de Madrid', () => {
  const { avisoEn } = require('../src/lista-pendientes');
  assert.equal(avisoEn('2026-12-16T09:00'), '2026-12-16T08:00:00.000Z');   // invierno: +1
  assert.equal(avisoEn('2026-07-16T09:00'), '2026-07-16T07:00:00.000Z');   // verano: +2
  assert.equal(avisoEn('mañana'), null);
});

test('parte automático: reparte los cuartos libres por peso y en orden', () => {
  const { repartir } = require('../src/reparto-actividad');
  const libres = []; for (let q = 7; q < 15; q += 0.25) if (q < 9 || q >= 10) libres.push(q);   // 9–10 ocupado
  const a = { k: 'a', peso: 3 }; const b = { k: 'b', peso: 1 };
  const t = repartir(libres, [a, b]);
  const h = (g) => t.filter((x) => x.g === g).reduce((s, x) => s + x.hasta - x.desde, 0);
  assert.equal(h(a) + h(b), 7);
  assert.equal(h(a), 5.25); assert.equal(h(b), 1.75);
  assert.ok(t.every((x) => x.hasta <= 9 || x.desde >= 10));   // no pisa lo ocupado
});
