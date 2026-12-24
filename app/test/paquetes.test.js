/* 📦 Paquete de taller: se sube a trozos, se ordena, se valida, llega a fabricación y se compara con la revisión anterior */
const test = require('node:test'); const assert = require('node:assert'); const fs = require('node:fs'); const path = require('node:path'); const h = require('./ayuda');
const PDFKit = require('pdfkit'); const JSZip = require('jszip');
const pdf = (n, t = 'x') => new Promise((r) => { const d = new PDFKit({ autoFirstPage: false }); const b = []; d.on('data', (x) => b.push(x)); d.on('end', () => r(Buffer.concat(b))); for (let i = 0; i < n; i++) d.addPage().text(`${t} ${i}`); d.end(); });
const zip = async (o) => { const z = new JSZip(); for (const [k, v] of Object.entries(o)) z.file(k, v); return z.generateAsync({ type: 'nodebuffer' }); };
const dxf = (x, fecha = '1') => `HEADER\n${fecha}\nENTITIES\nCIRCLE ${x}\nEOF`;
const md = fs.readFileSync(path.join(__dirname, '../src/datos/instrucciones-ia.md'), 'utf8');
const bloques = [...md.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => JSON.parse(m[1]));

test('los ejemplos del MD para la IA valen: el proyecto se importa sin avisos y el índice se entiende', () => {
  const { validarEsquema, erroresSemanticos, aplanar } = require('../src/importar')._interno; const p = bloques.find((b) => b.formato === 's360-import/2');
  assert.ok(validarEsquema(p), JSON.stringify(validarEsquema.errors)); assert.deepEqual([erroresSemanticos(aplanar(p.proyecto))].flat().filter((x) => x?.mensaje), []);
  for (const t of p.proyecto.partidas.flatMap((x) => x.ots.flatMap((y) => y.tareas))) { assert.equal(t.desglose.reduce((a, d) => a + d.horas_persona, 0), t.horas * t.operarios, t.nombre); for (const d of t.desglose) if (d.rendimiento) assert.equal(d.cantidad * d.rendimiento, d.horas_persona); }
});
test('ordenar: carpetas, dudas, hojas sueltas repetidas y revisión en el nombre', () => {
  const { usoDe, clave, ordenar } = require('../src/paquetes');
  assert.deepEqual([usoDe('CORTE/a.dxf'), usoDe('DXF/a.dxf'), usoDe('Referencias/a.dxf'), usoDe('PLANTILLAS/a.dxf'), usoDe('b.step'), usoDe('LEEME_R1.txt')].map((x) => x.join()), ['corte', 'corte,true', 'referencia', 'plantilla', 'modelo', 'leeme']);
  assert.equal(clave('DXF/Chapas_10mm_R12.dxf'), clave('DXF/Chapas_10mm_R13.dxf')); assert.notEqual(clave('P1.step'), clave('P2.step'));
  const a = (ruta, paginas) => ({ ruta, clave: clave(ruta), uso: usoDe(ruta)[0], dudoso: usoDe(ruta)[1], paginas, detalle: {} });
  const xs = [a('Todo_R3.pdf', 2), a('Planos/1.pdf', 1), a('Planos/2.pdf', 1)]; assert.equal(ordenar(xs, 'x_R3.zip').rev, '3'); assert.deepEqual(xs.map((x) => x.uso), ['plano', 'referencia', 'referencia']);
});
test('de la OT de diseño al taller', async (t) => {
  await h.arrancar(); const { query, pool } = require('../src/db'); t.after(() => { h.parar(); return pool.end(); });
  const adm = await h.crearUsuario('adm-pq@pruebas.local', 'admin'); const tec = await h.crearUsuario('tec-pq@pruebas.local', 'tecnico'); const uno = async (s, v) => (await query(s, v)).rows[0].id;
  const limpiar = async () => { for (const q of [`DELETE FROM tareas WHERE orden_id IN (SELECT id FROM ordenes WHERE codigo IN ('978.01', '978.02', '978.03'))`, `DELETE FROM ordenes WHERE codigo IN ('978.01', '978.02', '978.03')`, `DELETE FROM partidas WHERE proyecto_id IN (SELECT id FROM proyectos WHERE codigo = 'PR-978')`, `DELETE FROM proyectos WHERE codigo = 'PR-978'`]) await query(q); }; await limpiar();
  const p = await uno(`INSERT INTO proyectos (codigo, nombre) VALUES ('PR-978', 'Prueba paquete') RETURNING id`, []); const pa = await uno(`INSERT INTO partidas (proyecto_id, codigo, nombre) VALUES ($1, '01', 'Pilar') RETURNING id`, [p]);
  const ot = (c, n) => uno('INSERT INTO ordenes (codigo, titulo, proyecto_id, partida_id) VALUES ($1,$2,$3,$4) RETURNING id', [c, n, p, pa]);
  const od = await ot('978.01', 'Diseño'); const of = await ot('978.02', 'Fabricación'); const tar = (o, n, e) => uno('INSERT INTO tareas (orden_id, nombre, duracion_h, estado) VALUES ($1,$2,1,$3) RETURNING id', [o, n, e]);
  await tar(od, 'Plano de fabricación', 'hecha'); const tf = await tar(of, 'Soldar', 'pendiente');
  const g = (m, r, cuerpo, cookie = adm) => h.pedir(m, r, { cookie, cuerpo }); const listo = async () => (await g('GET', `/api/tareas/${tf}/listo`)).json;
  const subir = async (buf, nombre, orden = od) => {
    const s = await g('POST', '/api/paquetes/subidas', { orden_id: orden, nombre, bytes: buf.length }, tec); assert.equal(s.status, 201, s.texto); const corte = Math.ceil(buf.length / 2);
    for (const [i, x] of [buf.subarray(0, corte), buf.subarray(corte)].entries()) assert.equal((await fetch(`${h.BASE}/api/paquetes/subidas/${s.json.id}/${i}`, { method: 'PUT', headers: { cookie: tec, 'Content-Type': 'application/octet-stream' }, body: x })).status, 200);
    return g('POST', `/api/paquetes/subidas/${s.json.id}/fin`, {}, tec);
  };
  assert.match((await listo()).items[0].texto, /Falta el plano: la OT 978\.01 está hecha/);
  const indice = (rev, cambios) => JSON.stringify({ formato: 'planealo-paquete/1', ot: '978.01', revision: rev, cambios, archivos: [{ ruta: 'CORTE/a_10mm.dxf', uso: 'corte', espesor_mm: 10 }, { ruta: 'CORTE/b_5mm.dxf', uso: 'corte' }],
    pendientes: [{ texto: 'Medir', frena: 'todo' }, { texto: 'Herraje', frena: 'corte', archivos: ['CORTE/b_5mm.dxf'] }] });
  const plano = await pdf(2); const z1 = { 'paquete.json': indice('1'), 'PLANOS/P_R1.pdf': plano, 'CORTE/a_10mm.dxf': dxf(1), 'CORTE/b_5mm.dxf': dxf(2), 'virus.exe': 'MZ', 'LEEME.txt': 'Hola' };
  assert.equal((await subir(Buffer.from('no soy un zip'), 'x.zip')).status, 400); assert.equal((await subir(await zip(z1), 'x.zip', of)).status, 409, 'es de otra OT');
  const r1 = await subir(await zip(z1), 'x.zip'); assert.equal(r1.status, 201, r1.texto); const id = r1.json.id; let k = (await g('GET', `/api/paquetes?orden_id=${of}`)).json.paquetes[0];
  assert.deepEqual([k.id, k.rev_txt, k.ignorados, k.falta], [id, '1', ['virus.exe'], ['Medir']]); assert.match((await listo()).items[0].texto, /sin aprobar: falta Operaciones/);
  assert.equal((await g('POST', `/api/paquetes/${id}/validar`, {}, tec)).status, 403); assert.equal((await g('POST', `/api/paquetes/${id}/validar`, {})).status, 409);
  const pend = k.pendientes.find((x) => x.texto === 'Medir').id; assert.equal((await g('PATCH', `/api/paquetes/${id}/pendientes/${pend}`, { resuelto: 'aceptado' })).status, 400, 'sin nota no'); assert.equal((await g('PATCH', `/api/paquetes/${id}/pendientes/${pend}`, { resuelto: 'aceptado', nota: 'Lo medimos al montar' })).status, 200);
  await g('PUT', `/api/proyectos/${p}/paquete-direccion`, { exige: true }); assert.equal((await g('POST', `/api/paquetes/${id}/validar`, {})).status, 409); assert.equal((await g('POST', `/api/paquetes/${id}/direccion`, {}, tec)).status, 403);
  assert.equal((await g('POST', `/api/paquetes/${id}/direccion`, { nota: 'El cliente ha dicho que sí' })).status, 200); const v = await g('POST', `/api/paquetes/${id}/validar`, {}); assert.equal(v.status, 200, v.texto); assert.equal(v.json.ot_cerrada, true);
  // llega a fabricación, y el corte con algo pendiente se queda retenido
  assert.equal((await listo()).ok, true); const pl = (await g('GET', `/api/planos?orden_id=${of}`)).json.planos; assert.equal(pl.length, 1); assert.equal(pl[0].revisiones[0].rev_txt, '1');
  const nombres = async () => { const r = await fetch(`${h.BASE}/api/paquetes/${id}/corte.zip`, { headers: { cookie: adm } }); assert.equal(r.status, 200); return Object.keys((await JSZip.loadAsync(Buffer.from(await r.arrayBuffer()))).files); };
  assert.deepEqual(await nombres(), ['a_10mm.dxf', 'LEEME.txt']); const fb = v.json.archivos.find((a) => a.ruta.includes('b_5mm')).id;
  assert.equal((await g('POST', `/api/paquetes/${id}/archivos/${fb}/liberar`, {})).status, 400); assert.equal((await g('POST', `/api/paquetes/${id}/archivos/${fb}/liberar`, { nota: 'Autorizado' })).status, 200); assert.deepEqual((await nombres()).sort(), ['LEEME.txt', 'a_10mm.dxf', 'b_5mm.dxf']);
  // el diseño en su propia partida: llega a todo el proyecto; si en su partida ya se fabrica, no a las demás
  const pb = await uno(`INSERT INTO partidas (proyecto_id, codigo, nombre) VALUES ($1, '02', 'Otra') RETURNING id`, [p]); const enOF = async () => (await g('GET', `/api/planos?orden_id=${of}`)).json.planos.length;
  await query('UPDATE ordenes SET partida_id = $2 WHERE id = $1', [of, pb]); assert.equal(await enOF(), 1); assert.equal((await listo()).ok, true); assert.equal((await g('GET', `/api/paquetes?orden_id=${of}`)).json.paquetes.length, 1);
  const o3 = await uno(`INSERT INTO ordenes (codigo, titulo, proyecto_id, partida_id) VALUES ('978.03', 'Montaje', $1, $2) RETURNING id`, [p, pa]); assert.equal(await enOF(), 0); await query('DELETE FROM ordenes WHERE id = $1', [o3]); await query('UPDATE ordenes SET partida_id = $2 WHERE id = $1', [of, pa]);
  // revisión 2: solo cambia una pieza (la cabecera del DXF no cuenta) y la 1 sigue valiendo hasta aprobarla
  assert.equal((await subir(await zip(z1), 'x.zip')).status, 409, 'igual'); const z2 = { ...z1, 'paquete.json': indice('2', 'Placa más gruesa'), 'CORTE/a_10mm.dxf': dxf(9), 'CORTE/b_5mm.dxf': dxf(2, 'otra fecha') }; delete z2['PLANOS/P_R1.pdf']; z2['PLANOS/P_R2.pdf'] = plano;
  const r2 = await subir(await zip(z2), 'x.zip'); assert.equal(r2.status, 201, r2.texto); k = (await g('GET', `/api/paquetes?orden_id=${od}`)).json.paquetes; assert.deepEqual(k.map((x) => [x.rev_txt, x.estado]), [['2', 'borrador'], ['1', 'valido']]);
  assert.deepEqual(k[0].archivos.filter((a) => a.cambio).map((a) => a.ruta).sort(), ['CORTE/a_10mm.dxf', 'paquete.json']); assert.match((await listo()).items[0].aviso, /rev\. 2 sin aprobar/);
  assert.equal((await g('DELETE', `/api/paquetes/${id}`)).status, 409); assert.equal((await g('DELETE', `/api/paquetes/${r2.json.id}`)).status, 200);
  const m = await g('GET', '/api/paquetes/instrucciones.md', undefined, tec); assert.equal(m.status, 200); assert.ok(!m.texto.includes('{{')); assert.ok(m.texto.includes('Interpretar planos de taller'));
  await limpiar();
});
