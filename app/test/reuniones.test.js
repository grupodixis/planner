/* 👥 Una reunión ocupa a quien va: cómo se parte una tarea (sin base de datos) */
const test = require('node:test');
const assert = require('node:assert');
const { trozos } = require('../src/reuniones');
const op = (id, x = {}) => ({ recurso_id: id, tipo: 'operario', desde: null, hasta: null, ...x });
const maq = (id) => ({ recurso_id: id, tipo: 'maquina', desde: null, hasta: null });
const T = (asig, ini = 8, dur = 4) => ({ ini, dur, asig });
const forma = (l) => l.map((p) => [p.ini, p.ini + p.dur, p.asig.map((a) => a.recurso_id)]);

test('va solo: antes y después, la máquina libre durante, y conserva la hora de fin', () => {
  assert.deepEqual(forma(trozos(T([op(1), maq(9)]), new Set([1]), 9, 10)), [[8, 9, [1, 9]], [10, 12, [1, 9]]]);
});
test('son dos y va uno: el otro sigue con la máquina', () => {
  const r = trozos(T([op(1), op(2), maq(9)]), new Set([1]), 9, 10);
  assert.deepEqual(forma(r), [[8, 9, [1, 2, 9]], [9, 10, [2, 9]], [10, 12, [1, 2, 9]]]);
  assert.equal(r.reduce((s, p) => s + p.dur, 0), 4);   // no crecen las horas planificadas
});
test('al principio, al final y entera', () => {
  assert.deepEqual(forma(trozos(T([op(1)]), new Set([1]), 7, 9)), [[9, 12, [1]]]);
  assert.deepEqual(forma(trozos(T([op(1)]), new Set([1]), 11, 13)), [[8, 11, [1]]]);
  assert.deepEqual(trozos(T([op(1), maq(9)]), new Set([1]), 8, 12), []);
});
test('la franja propia de cada uno se respeta', () => {
  const r = trozos(T([op(1), op(2, { desde: 8, hasta: 9.5 })]), new Set([1]), 9, 10);
  assert.deepEqual(r.map((p) => p.asig.map((a) => [a.recurso_id, a.desde, a.hasta])), [[[1, null, null], [2, null, null]], [[2, 9, 9.5]], [[1, null, null]]]);
});

/* con el servidor: quién convoca, quién autoriza y a dónde van las horas */
const h = require('./ayuda');
test('convocar, autorizar, mover y anular', async (t) => {
  await h.arrancar(); const { query, pool } = require('../src/db');
  t.after(async () => { h.parar(); await pool.end().catch(() => {}); });
  for (let i = 0; i < 30 && !(await query(`SELECT to_regclass('cita_partidos') IS NOT NULL AND to_regclass('tramo_partidos') IS NOT NULL AS t`)).rows[0].t; i++) await new Promise((r) => setTimeout(r, 500));   // la migración de citas va en segundo plano
  const rec = async (n) => (await query(`INSERT INTO recursos (tipo, nombre, activo) VALUES ('operario', $1, TRUE) ON CONFLICT (tipo, nombre) DO UPDATE SET activo = TRUE RETURNING id`, [n])).rows[0].id;
  const r1 = await rec('Operario reunión 1'); const r2 = await rec('Operario reunión 2');
  const adm = await h.entrar(h.ADMIN.email, h.ADMIN.password);
  const com = await h.crearUsuario('comercial-reunion@pruebas.local', 'comercial');
  const ope = await h.crearUsuario('operario-reunion@pruebas.local', 'operario', undefined, r1);
  const dir = await h.crearUsuario('direccion-reunion@pruebas.local', 'direccion');
  const u1 = (await query(`SELECT id FROM usuarios WHERE email = 'operario-reunion@pruebas.local'`)).rows[0].id;
  const F = '2027-03-10';
  await query('DELETE FROM tramos WHERE fecha = $1', [F]); await query('DELETE FROM citas WHERE fecha = $1', [F]);
  const { rows: [li] } = await query(`INSERT INTO lineas (nombre, tipo) VALUES ('Área reunión ' || clock_timestamp(), 'taller') RETURNING id`);
  const { rows: [pr] } = await query(`INSERT INTO proyectos (codigo, nombre) VALUES ('PRUEBA-R' || (random() * 1e9)::int, 'Proyecto reunión') RETURNING id`);
  const { rows: [o] } = await query(`INSERT INTO ordenes (codigo, titulo, proyecto_id) VALUES ('R' || (random() * 1e9)::int, 'OT reunión', $1) RETURNING id`, [pr.id]);
  const { rows: [ta] } = await query(`INSERT INTO tareas (orden_id, nombre, duracion_h, operarios_req) VALUES ($1, 'Cortar', 4, 2) RETURNING id`, [o.id]);
  const { rows: [tr] } = await query('INSERT INTO tramos (tarea_id, fecha, hora_inicio, duracion_h, linea_id) VALUES ($1,$2,8,4,$3) RETURNING id', [ta.id, F, li.id]);
  for (const r of [r1, r2]) await query('INSERT INTO tramo_asignaciones (tramo_id, recurso_id) VALUES ($1,$2)', [tr.id, r]);
  const plan = async () => (await query(`SELECT hora_inicio::float AS a, (hora_inicio + duracion_h)::float AS b, (SELECT count(*)::int FROM tramo_asignaciones s WHERE s.tramo_id = tr.id) AS n FROM tramos tr WHERE tarea_id = $1 ORDER BY 1`, [ta.id])).rows.map((x) => [x.a, x.b, x.n]);
  const ENTERA = [[8, 12, 2]]; const CORTADA = [[8, 9, 2], [9, 10, 1], [10, 12, 2]];

  // un comercial convoca, aunque diga que lo confirma: queda pendiente y no se toca nada
  const x = await h.pedir('POST', '/api/citas', { cookie: com, cuerpo: { titulo: 'Arranque', tipo: 'reunion', fecha: F, hora_desde: 9, hora_hasta: 10, personas: [u1], corte: true } });
  assert.equal(x.status, 201, x.texto); assert.equal(x.json.corte, 'pendiente'); assert.deepEqual(await plan(), ENTERA);
  const u = `/api/citas/${x.json.id}`;
  assert.equal((await h.pedir('POST', `${u}/autorizar`, { cookie: com, cuerpo: { ok: true } })).status, 403);
  assert.equal((await h.pedir('POST', `${u}/autorizar`, { cookie: dir, cuerpo: { ok: true } })).status, 200); assert.deepEqual(await plan(), CORTADA);
  // el comercial la mueve: la tarea vuelve a estar entera y hay que autorizarla otra vez
  const m = await h.pedir('PUT', u, { cookie: com, cuerpo: { fecha: F, hora_desde: 11, hora_hasta: 12, corte: true } });
  assert.equal(m.json.corte, 'pendiente'); assert.deepEqual(await plan(), ENTERA);
  // quien administra la vuelve a su hora y corta; anularla lo deshace
  await h.pedir('PUT', u, { cookie: adm, cuerpo: { fecha: F, hora_desde: 9, hora_hasta: 10, corte: true } }); assert.deepEqual(await plan(), CORTADA);
  await h.pedir('PUT', u, { cookie: adm, cuerpo: { estado: 'cancelada' } }); assert.deepEqual(await plan(), ENTERA);
  // en una reunión de varios, quien va no la mueve ni la borra
  const y = await h.pedir('POST', '/api/citas', { cookie: adm, cuerpo: { titulo: 'Taller', tipo: 'formacion', fecha: F, hora_desde: 14, hora_hasta: 15, personas: [u1], recursos: [r2] } });
  assert.equal(y.json.corte, null); assert.equal((await h.pedir('DELETE', `/api/citas/${y.json.id}`, { cookie: ope })).status, 403);
  // el operario la ve en Mi día y no puede tocar nada
  const md = await h.pedir('GET', `/api/mi-dia?fecha=${F}`, { cookie: ope }); assert.deepEqual(md.json.reuniones.map((k) => k.titulo), ['Taller']);
  assert.equal((await h.pedir('GET', `/api/citas/${y.json.id}`, { cookie: ope })).json.editable, false);
  const aj = await h.pedir('POST', '/api/citas', { cookie: adm, cuerpo: { titulo: 'De otros', fecha: F, hora_desde: 16, hora_hasta: 17, recursos: [r2] } });
  assert.equal((await h.pedir('GET', `/api/citas/${aj.json.id}`, { cookie: ope })).status, 403);
  // una privada no ocupa ni corta, y otro no la lee
  const z = await h.pedir('POST', '/api/citas', { cookie: adm, cuerpo: { titulo: 'Médico', fecha: F, hora_desde: 9, hora_hasta: 10, privada: true, personas: [u1] } });
  assert.equal(z.status, 201, z.texto); assert.equal(z.json.ocupa, false); assert.deepEqual(await plan(), ENTERA); assert.equal((await h.pedir('GET', `/api/citas/${z.json.id}`, { cookie: com })).status, 403);
  const tab = (await h.pedir('GET', `/api/tablero?desde=${F}&hasta=${F}`, { cookie: dir })).json.reuniones.find((k) => k.cita_id === z.json.id);
  assert.equal(tab.titulo, 'Ocupado');

  // ✂️ una salida imprevista: hueco encima de alguien ocupado, y luego mover, quitar a la persona y borrar
  await query('DELETE FROM citas WHERE fecha = $1', [F]);
  const { rows: [tb] } = await query(`INSERT INTO tareas (orden_id, nombre, duracion_h, operarios_req) VALUES ($1, 'Tomar medidas', 4, 1) RETURNING id`, [o.id]);
  const hu = await h.pedir('POST', '/api/cuadrante/hueco', { cookie: adm, cuerpo: { fecha: F, hora_inicio: 9, hora_fin: 10, linea_id: li.id, tarea_id: tb.id, recursos: [r1], partir: [r1] } });
  assert.equal(hu.status, 201, hu.texto); assert.equal(hu.json.partidos.length, 1); assert.deepEqual(await plan(), CORTADA);
  const X = `/api/tramos/${hu.json.tramo.id}`;
  await h.pedir('PATCH', X, { cookie: adm, cuerpo: { hora_inicio: 10 } }); assert.deepEqual(await plan(), [[8, 10, 2], [10, 11, 1], [11, 12, 2]]);
  await h.pedir('PATCH', X, { cookie: adm, cuerpo: { fecha: '2027-03-11' } }); assert.deepEqual(await plan(), ENTERA);
  await h.pedir('PATCH', X, { cookie: adm, cuerpo: { fecha: F, hora_inicio: 9 } }); assert.deepEqual(await plan(), ENTERA);   // de otro día no corta sola
  assert.equal((await h.pedir('POST', `${X}/interrumpir`, { cookie: com, cuerpo: { recursos: [r1] } })).status, 403);
  assert.equal((await h.pedir('POST', `${X}/interrumpir`, { cookie: adm, cuerpo: { recursos: [r1], tramos: [tr.id] } })).status, 200); assert.deepEqual(await plan(), CORTADA);
  await h.pedir('DELETE', `${X}/asignaciones/${r1}`, { cookie: adm }); assert.deepEqual(await plan(), ENTERA);
  await h.pedir('POST', `${X}/asignaciones`, { cookie: adm, cuerpo: { recurso_id: r1 } }); await h.pedir('POST', `${X}/interrumpir`, { cookie: adm, cuerpo: { recursos: [r1] } }); assert.deepEqual(await plan(), CORTADA);
  await h.pedir('DELETE', X, { cookie: adm }); assert.deepEqual(await plan(), ENTERA);
});
