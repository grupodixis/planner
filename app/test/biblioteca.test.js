/* 📚 Biblioteca: reconocer enlaces, índice que nunca se sale del vídeo o del PDF, quién ve qué y qué pasa si la IA no puede leerlo */
const test = require('node:test'); const assert = require('node:assert'); const http = require('node:http'); const PDFKit = require('pdfkit'); const h = require('./ayuda'); const B = require('../src/biblioteca');
test('reconoce YouTube en todas sus formas y limpia los demás enlaces', () => {
  const id = 'abcDEF12_-3'; for (const u of [`https://youtu.be/${id}?si=xx`, `https://www.youtube.com/watch?v=${id}&t=33s`, `https://m.youtube.com/shorts/${id}?feature=share`, `Mira esto\nhttps://youtube.com/live/${id}`]) assert.deepEqual([B.reconocer(u).clave, B.reconocer(u).url], [`yt:${id}`, `https://www.youtube.com/watch?v=${id}`], u);
  assert.equal(B.reconocer('https://www.youtube.com/@canal').clase, 'enlace'); assert.equal(B.reconocer('https://a.es/x?utm_source=z&b=1').url, 'https://a.es/x?b=1'); assert.equal(B.reconocer('https://vm.tiktok.com/ZZ/').clase, 'tiktok'); assert.equal(B.reconocer('https://www.instagram.com/reel/X/').clase, 'enlace');
  assert.equal(B.reconocer('https://noyoutube.com.malo.es/watch?v=abcDEF12_-3').clase, 'web'); for (const m of ['hola', 'javascript:alert(1)', 'ftp://a.es/x', 'http://localhost/x', 'https://u:p@a.es/', '']) assert.equal(B.reconocer(m), null, m);
});
test('los tiempos y el índice', () => {
  assert.deepEqual(['1:05', '01:02:03', '75', 9, 'x', '1:2:3:4', null].map(B.aSegundos), [65, 3723, 75, 9, null, null, null]);
  assert.deepEqual(B.limpiarIndice([{ tiempo: '2:00', texto: 'B' }, { tiempo: '0:10', texto: 'A' }, { tiempo: '0:10', texto: 'rep' }, { tiempo: '9:00', texto: 'fuera' }, { tiempo: '1:00', texto: '' }], { clase: 'youtube', duracion: 180 }), [{ s: 10, texto: 'A' }, { s: 120, texto: 'B' }]);
  assert.deepEqual(B.limpiarIndice([{ pagina: 3, texto: 'C' }, { pagina: 0, texto: 'x' }, { pagina: 8, texto: 'fuera' }], { clase: 'pdf', paginas: 4 }), [{ pagina: 3, texto: 'C' }]);
});
test('de punta a punta con una IA simulada', async (t) => {
  const pedidos = []; const srv = http.createServer((req, res) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
    res.setHeader('Content-Type', 'application/json'); if (req.url.startsWith('/oembed')) return res.end(JSON.stringify({ title: 'INCREDIBLE hinge trick!!', author_name: 'Canal' }));
    const p = JSON.parse(b); pedidos.push(p); const uri = p.contents[0].parts[0].fileData?.fileUri || ''; const d = { titulo: 'Cómo regular una bisagra', autor: 'La IA', resumen: 'Enseña a regularla.', etiquetas: ['herrajes', 'Raro'] };
    if (uri.includes('PRIVADO')) { res.statusCode = 403; return res.end('{}'); }
    if (p.contents[0].parts[0].inlineData) d.indice = [{ pagina: 2, texto: 'Tabla' }, { pagina: 99, texto: 'No existe' }]; else Object.assign(d, { duracion: uri.includes('CORTO') ? '0:40' : '3:00', indice: [{ tiempo: '1:05', texto: 'Punteado' }, { tiempo: '7:00', texto: 'Fuera' }] });
    res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(d) }] } }], usageMetadata: {} })); }); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const u = `http://127.0.0.1:${srv.address().port}`; await h.arrancar({ GEMINI_API_KEY: 'falsa', IA_GEMINI_URL: u, OEMBED_URL: `${u}/oembed` });
  const { query, pool } = require('../src/db'); t.after(() => { h.parar(); srv.close(); return pool.end(); }); await query('DELETE FROM biblioteca');
  const { rows: [r] } = await query(`INSERT INTO recursos (tipo, nombre, activo) VALUES ('operario', 'Operario biblioteca', TRUE) ON CONFLICT (tipo, nombre) DO UPDATE SET activo = TRUE RETURNING id`);
  const ofi = await h.crearUsuario('com-bib@pruebas.local', 'comercial'); const ops = await h.crearUsuario('ops-bib@pruebas.local', 'operaciones'); const op = await h.crearUsuario('op-bib@pruebas.local', 'operario', undefined, r.id);
  const g = (c, m, x, b) => h.pedir(m, x, { cookie: c, cuerpo: b }); const lista = async (c) => { const x = await g(c, 'GET', '/api/biblioteca'); assert.equal(x.status, 200, x.texto); return x.json.fichas; }; const lee = async (id) => { for (let i = 0; i < 60; i++) { const f = (await lista(ops)).find((x) => x.id === id); if (f && f.estado !== 'leyendo') return f; await new Promise((k) => setTimeout(k, 100)); } throw new Error('no acaba'); };
  const a = await g(ofi, 'POST', '/api/biblioteca', { url: 'https://youtu.be/abcDEF12_-3?si=1' }); assert.equal(a.status, 201, a.texto); const f = await lee(a.json.id);
  assert.deepEqual([f.estado, f.titulo, f.titulo_original, f.autor, f.duracion_s, f.indice, f.etiquetas], ['listo', 'Cómo regular una bisagra', 'INCREDIBLE hinge trick!!', 'Canal', 180, [{ s: 65, texto: 'Punteado' }], ['Herrajes', 'Raro']]); assert.equal(pedidos[0].contents[0].parts[0].fileData.fileUri, 'https://www.youtube.com/watch?v=abcDEF12_-3');
  const rep = await g(ops, 'POST', '/api/biblioteca', { url: 'https://www.youtube.com/watch?v=abcDEF12_-3&t=9s' }); assert.deepEqual([rep.json.id, rep.json.repetido], [f.id, true]);
  // quién lo ve y quién decide
  assert.equal((await lista(op)).length, 0); assert.equal((await g(ofi, 'PUT', `/api/biblioteca/${f.id}`, { taller: true })).status, 403); assert.equal((await g(op, 'PUT', `/api/biblioteca/${f.id}`, { nota: 'x' })).status, 404); assert.equal((await g(op, 'POST', '/api/biblioteca', { url: f.url })).json.id, null);
  assert.equal((await g(ops, 'PUT', `/api/biblioteca/${f.id}`, { taller: true })).status, 200); assert.equal((await lista(op)).length, 1); assert.equal((await g(op, 'PUT', `/api/biblioteca/${f.id}`, { nota: 'x' })).status, 403); assert.equal((await g(op, 'DELETE', `/api/biblioteca/${f.id}`)).status, 403);
  // lo corregido a mano no lo pisa la IA al volver a leer
  assert.equal((await g(ofi, 'PUT', `/api/biblioteca/${f.id}`, { titulo: 'Mi título', indice: [{ tiempo: '0:30', texto: 'Mío' }] })).status, 200); await g(ofi, 'POST', `/api/biblioteca/${f.id}/leer`); assert.equal((await lee(f.id)).titulo, 'Mi título');
  assert.deepEqual((await lee((await g(ofi, 'POST', '/api/biblioteca', { url: 'https://youtube.com/shorts/CORTOxxxxx1' })).json.id)).indice, []);
  const pr = await lee((await g(ofi, 'POST', '/api/biblioteca', { url: 'https://youtu.be/PRIVADOxxx1' })).json.id); assert.equal(pr.estado, 'error'); assert.equal(pr.titulo, 'INCREDIBLE hinge trick!!');
  const ig = await lee((await g(ofi, 'POST', '/api/biblioteca', { url: 'https://www.instagram.com/reel/X/' })).json.id); assert.equal(ig.estado, 'enlace'); const n = pedidos.length;
  const web = await lee((await g(ofi, 'POST', '/api/biblioteca', { url: 'https://ejemplo.es/guia' })).json.id); assert.deepEqual([web.estado, web.resumen, pedidos.length], ['enlace', null, n + 1], 'si no consta que la haya leído, no se inventa el resumen'); assert.ok(pedidos.at(-1).tools[0].url_context);
  // PDF
  const doc = await new Promise((k) => { const d = new PDFKit(); const b = []; d.on('data', (x) => b.push(x)); d.on('end', () => k(Buffer.concat(b))); d.text('uno'); d.addPage().text('dos'); d.end(); });
  const sube = (c, cuerpo, tipo) => fetch(`http://127.0.0.1:${process.env.PRUEBAS_PUERTO || 3998}/api/biblioteca/archivo`, { method: 'POST', headers: { cookie: c, 'Content-Type': tipo, 'X-Nombre': 'Manual%20A.pdf' }, body: cuerpo });
  const s = await sube(op, doc, 'application/pdf'); assert.equal(s.status, 201); const pd = await lee((await s.json()).id); assert.deepEqual([pd.paginas, pd.indice, pd.taller], [2, [{ pagina: 2, texto: 'Tabla' }], false]); assert.equal((await sube(op, Buffer.from('no soy'), 'application/pdf')).status, 415);
  for (const [x, e] of [['archivo', 200], ['pagina/2', 200], ['pagina/3', 404]]) assert.equal((await g(op, 'GET', `/api/biblioteca/${pd.id}/${x}`)).status, e, x); assert.equal((await g(op, 'GET', `/api/biblioteca/${pr.id}/archivo`)).status, 404);
  assert.equal((await g(op, 'DELETE', `/api/biblioteca/${pd.id}`)).status, 200); await query('DELETE FROM biblioteca');
});
