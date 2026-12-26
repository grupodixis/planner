/* Fallos de la revisión del 26/12/2026: empujar respeta lo cerrado y las áreas donde caben varios, planificar a la vez no duplica
   horas, las horas repetidas de una persona piden confirmación y el ZIP de corte no pierde piezas con el mismo nombre */
const test = require('node:test'); const assert = require('node:assert'); const h = require('./ayuda');
const { planEmpuje } = require('../src/tramos'); const { nombresCorte } = require('../src/paquetes');
const tr = (id, ini, dur, rec, x = {}) => ({ id, tarea_id: id, hora_inicio: ini, duracion_h: dur, linea_id: 1, cierre: null, asignados: rec.map((r) => ({ id: r, desde: ini, hasta: ini + dur })), ...x });
const emp = (base, dia, exc = []) => planEmpuje(base, dia, new Map(), new Set(exc)).map((c) => [c.id, c.quitar ? 'quita' : c.hora_inicio, c.duracion_h]);
test('empujar: lo cerrado no se toca y lo demás salta por encima', () => {
  const b = tr(1, 7, 4, [1]); assert.deepEqual(emp(b, [b, tr(2, 9, 4, [1], { cierre: 'hecho' })]), []);
  // 2 (9–10) pasaría a 11–12, pero 11–13 ya está cerrado: va a las 13
  assert.deepEqual(emp(b, [b, tr(2, 9, 1, [1]), tr(3, 11, 2, [1], { cierre: 'hecho' })]), [[2, 13, 1]]);
  // dos cerrados seguidos y con hueco en medio donde no cabe
  assert.deepEqual(emp(b, [b, tr(2, 9, 1, [1]), tr(3, 11, 1, [1], { cierre: 'x' }), tr(4, 12.5, 0.5, [1], { cierre: 'x' })]), [[2, 13, 1]]);
  // lo cerrado de otra persona no estorba
  assert.deepEqual(emp(b, [b, tr(2, 9, 1, [1]), tr(3, 11, 2, [2], { cierre: 'hecho' })]), [[2, 11, 1]]);
});
test('empujar: el área solo encadena si es exclusiva', () => {
  const b = tr(1, 7, 4, [1]); const dia = [b, tr(2, 9, 1, [2]), tr(3, 9, 1, [3])];
  assert.deepEqual(emp(b, dia), []); assert.deepEqual(emp(b, dia, [1]), [[2, 11, 1], [3, 12, 1]]); assert.deepEqual(emp(b, [b, tr(2, 9, 1, [1])]), [[2, 11, 1]], 'la persona, siempre');
});
test('ZIP de corte: cada pieza con su nombre', () => {
  assert.deepEqual(nombresCorte(['X/CORTE/3mm/P1.dxf', 'X/CORTE/5mm/p1.dxf', 'X/CORTE/P2.dxf']), ['3mm_P1.dxf', '5mm_p1.dxf', 'P2.dxf']);
  assert.deepEqual(nombresCorte(['a/x/P1.dxf', 'b/x/P1.dxf']), ['a_x_P1.dxf', 'b_x_P1.dxf']); const t = nombresCorte(['P1.dxf', 'a/P1.dxf', 'a_P1.dxf']); assert.equal(new Set(t).size, 3); assert.ok(t.every((x) => /\.dxf$/.test(x)), t.join());
});
test('a la vez y repetidas', async (t) => {
  await h.arrancar(); const { query, pool } = require('../src/db'); t.after(() => { h.parar(); return pool.end().catch(() => {}); }); const adm = await h.crearUsuario('adm-rev@pruebas.local', 'admin'); const g = (m, u, c) => h.pedir(m, u, { cookie: adm, cuerpo: c }); const uno = async (s, v = []) => (await query(s, v)).rows[0].id;
  const F = '2027-03-10'; const limpiar = async () => { const { rows } = await query(`SELECT t.id FROM tareas t JOIN ordenes o ON o.id = t.orden_id WHERE o.codigo = 'REV-1'`); const ids = rows.map((x) => x.id); for (const q of ['registros', 'tramos', 'historial']) await query(`DELETE FROM ${q} WHERE tarea_id = ANY($1)`, [ids]); await query('DELETE FROM tareas WHERE id = ANY($1)', [ids]); await query(`DELETE FROM ordenes WHERE codigo = 'REV-1'`); }; await limpiar();
  const op = await uno(`INSERT INTO recursos (tipo, nombre, activo) VALUES ('operario', 'Operario revisión', TRUE) ON CONFLICT (tipo, nombre) DO UPDATE SET activo = TRUE RETURNING id`); const area = await uno('SELECT id FROM lineas WHERE activo ORDER BY id LIMIT 1');
  const ot = await uno(`INSERT INTO ordenes (codigo, titulo) VALUES ('REV-1', 'Revisión') RETURNING id`); const ta = await uno('INSERT INTO tareas (orden_id, nombre, duracion_h, linea_id) VALUES ($1, $2, 4, $3) RETURNING id', [ot, 'Doble clic', area]);
  const rs = await Promise.all([1, 2, 3, 4].map(() => g('POST', `/api/tareas/${ta}/tramos`, { fecha: F, hora_inicio: 7, duracion_h: 4 }))); assert.deepEqual(rs.map((r) => r.status).sort(), [201, 409, 409, 409]); assert.equal((await query('SELECT sum(duracion_h)::float AS h FROM tramos WHERE tarea_id = $1', [ta])).rows[0].h, 4);
  const reg = (d, a, x = {}) => g('POST', '/api/registros', { fecha: F, recurso_id: op, desde: d, hasta: a, tipo: 'productivo', tarea_id: ta, ...x });
  const dos = await Promise.all([reg(7, 11), reg(7, 11)]); assert.deepEqual(dos.map((r) => r.status).sort(), [201, 409]); assert.equal(dos.find((r) => r.status === 409).json.solape, true); assert.equal((await reg(11, 12)).status, 201, 'seguidas no se pisan'); const c = await reg(10, 11, { solape_ok: true }); assert.equal(c.status, 201);
  // corregir: acortar lo que ya se pisaba no pregunta; alargarlo sobre otra cosa, sí
  assert.equal((await g('PUT', `/api/registros/${c.json.id}`, { desde: 10, hasta: 10.5 })).status, 200); assert.equal((await g('PUT', `/api/registros/${c.json.id}`, { desde: 9, hasta: 10.5 })).status, 409); assert.equal((await g('PUT', `/api/registros/${c.json.id}`, { desde: 12, hasta: 13 })).status, 200); await limpiar();
});
