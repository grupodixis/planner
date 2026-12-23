/* 👤 El parte por personas: qué falta por explicar de cada jornada, y qué se decide de cada tarea */
const test = require('node:test');
const assert = require('node:assert');
const { jornadaDe, tareas, huecos, horasTxt } = require('../src/parte-dia');
const T = { ini: 7, fin: 15 };
const real = (desde, hasta) => ({ tipo: 'real', desde, hasta, horas: hasta - desde });
const plan = (desde, hasta) => ({ tipo: 'plan', desde, hasta });
const que = (j) => j.motivos.map((m) => [m.k, m.h]);

test('huecos: los de 15 minutos o más, y no los de antes', () => {
  assert.deepEqual(huecos(7, 15, [[9, 11], [13, 14]]), [[7, 9], [11, 13], [14, 15]]);
  assert.deepEqual(que(jornadaDe({ turno: T, trozos: [real(9, 11), real(13, 14)] })), [['hueco', 5]]);
  assert.deepEqual(que(jornadaDe({ turno: T, trozos: [real(7, 14.75)] })), [['hueco', 0.25]]);
  assert.deepEqual(que(jornadaDe({ turno: T, trozos: [real(7, 14.9)] })), []);
});
test('lo planificado sin cerrar, las ausencias por horas y las horas sin hora también explican', () => {
  assert.deepEqual(que(jornadaDe({ turno: T, trozos: [real(7, 10), plan(10, 13)], ausencias: [{ tipo: 'permiso', desde: 13, hasta: 15 }] })), []);
  assert.deepEqual(jornadaDe({ turno: T, trozos: [real(7, 11), { tipo: 'real', desde: null, hasta: null, horas: 3 }] }).huecos, [[14, 15]]);
});
test('fuera del turno: solo lo que nadie ha pedido ni decidido', () => {
  assert.deepEqual(que(jornadaDe({ turno: T, trozos: [real(7, 16)] })), [['extra', 1]]);
  assert.deepEqual(que(jornadaDe({ turno: T, trozos: [real(7, 16)], extra: 1 })), []);
});
test('en dos sitios a la vez, ausente con horas y fuera del plan sin aceptar', () => {
  assert.deepEqual(que(jornadaDe({ turno: T, trozos: [real(7, 15), real(9, 10)] })), [['solape', 1]]);
  assert.deepEqual(que(jornadaDe({ turno: T, trozos: [real(7, 8)], ausencias: [{ tipo: 'baja', desde: null }] })), [['ausente', 1]]);
  assert.deepEqual(que(jornadaDe({ turno: T, trozos: [real(7, 14), { tipo: 'declarado', desde: 14, hasta: 15 }] })), [['declarado', 0]]);
});
test('hoy no se pide lo que aún no ha pasado; en festivo no falta nada; el reparto automático no es un hueco', () => {
  assert.deepEqual(que(jornadaDe({ turno: T, trozos: [real(7, 10)], ahora: 10 })), []);
  assert.deepEqual(que(jornadaDe({ turno: null })), []);
  const j = jornadaDe({ turno: T, trozos: [real(7, 10)], auto: true });
  assert.deepEqual(que(j), []); assert.deepEqual(j.reparto, [[10, 15]]);
});
test('las horas, en palabras', () => assert.deepEqual([0.25, 1, 7.5].map(horasTxt), ['15 min', '1 h', '7 h 30 min']));

const op = (id, desde, hasta) => ({ id, nombre: `P${id}`, tipo: 'operario', desde, hasta });
const tr = (x) => ({ id: 1, tarea_id: 5, tarea: 'Cortar', orden_codigo: '1.01', hora_inicio: 7, duracion_h: 2, asignados: [op(1, 7, 9)], registros: [], declaraciones: [], despues: [], cierre: null, ...x });
test('una tarea con dos tramos es una fila; lo que dijeron es la propuesta', () => {
  const [t] = tareas([tr(), tr({ id: 2, hora_inicio: 10, asignados: [op(1, 10, 11)], declaraciones: [{ recurso_id: 1, estado: 'hecho', terminada: true }], propuesta: { accion: 'hecho', avisos: [] } })]);
  assert.equal(t.plan_h, 3); assert.equal(t.real_h, 3); assert.equal(t.como, null); assert.equal(t.sugerido, 'fin'); assert.deepEqual(t.quien, ['P1']);
});
test('decidida, solo con horas puestas, y no hecha', () => {
  const g = [{ clase: 'operario', horas: 1, recurso_id: 1, recurso: 'P1' }];
  assert.equal(tareas([tr({ cierre: 'corregido', registros: g, cierre_info: { como: 'sigue' } })])[0].como, 'sigue');
  assert.equal(tareas([tr({ cierre: 'hecho', registros: g, cierre_info: {}, tarea_estado: 'hecha' })])[0].como, 'fin');   // cierres de antes
  assert.equal(tareas([tr({ cierre: 'corregido', registros: g, cierre_info: { como: 'horas' } })])[0].como, null);
  const [n] = tareas([], [{ id: 9, tarea_id: 5, tarea: 'Cortar', orden_codigo: '1.01', hora_inicio: 7, motivo: 'clima', plan_h: 2, plan: { asignados: [op(1, 7, 9)] } }]);
  assert.equal(n.como, 'no'); assert.equal(n.plan_h, 2); assert.equal(n.real_h, 0);
});

/* con el servidor: decidir, cambiar de idea, las horas de cada uno, darlo por bueno y cerrar */
const h = require('./ayuda');
test('del día de cada uno al día cerrado', async (t) => {
  await h.arrancar(); const { query, pool } = require('../src/db');
  t.after(async () => { h.parar(); await pool.end().catch(() => {}); });
  for (let i = 0; i < 30 && !(await query(`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'registros' AND column_name = 'cita_id'`)).rows[0].n; i++) await new Promise((r) => setTimeout(r, 500));
  const adm = await h.entrar(h.ADMIN.email, h.ADMIN.password);
  const com = await h.crearUsuario('comercial-parte@pruebas.local', 'comercial');
  const ope = await h.crearUsuario('operaciones-parte@pruebas.local', 'operaciones');
  const F = '2026-11-18';   // un miércoles pasado
  await query('DELETE FROM dias_cerrados WHERE fecha = $1', [F]); await query('DELETE FROM registros WHERE fecha = $1', [F]); await query('DELETE FROM tramos WHERE fecha = $1', [F]); await query('DELETE FROM tramo_cierres WHERE fecha = $1', [F]); await query('DELETE FROM horas_extra WHERE fecha = $1', [F]); await query('DELETE FROM parte_revisiones WHERE fecha = $1', [F]);
  const { rows: [r] } = await query(`INSERT INTO recursos (tipo, nombre, activo) VALUES ('operario', 'Operario parte ' || clock_timestamp(), TRUE) RETURNING id`);
  const { rows: [pr] } = await query(`INSERT INTO proyectos (codigo, nombre) VALUES ('PRUEBA-P' || (random() * 1e9)::int, 'Proyecto parte') RETURNING id`);
  const { rows: [o] } = await query(`INSERT INTO ordenes (codigo, titulo, proyecto_id) VALUES ('P' || (random() * 1e9)::int, 'OT parte', $1) RETURNING id`, [pr.id]);
  const { rows: [ta] } = await query(`INSERT INTO tareas (orden_id, nombre, duracion_h, operarios_req) VALUES ($1, 'Soldar', 6, 1) RETURNING id`, [o.id]);
  const tramo = async (f, a, d) => { const { rows: [x] } = await query('INSERT INTO tramos (tarea_id, fecha, hora_inicio, duracion_h) VALUES ($1,$2,$3,$4) RETURNING id', [ta.id, f, a, d]); await query('INSERT INTO tramo_asignaciones (tramo_id, recurso_id) VALUES ($1,$2)', [x.id, r.id]); return x.id; };
  const t1 = await tramo(F, 7, 2); const t2 = await tramo(F, 10, 2); await tramo('2026-11-19', 7, 2);
  const dia = async () => { const x = await h.pedir('GET', `/api/parte?fecha=${F}`, { cookie: adm }); assert.equal(x.status, 200, x.texto); return { p: x.json.personas.find((y) => y.recurso_id === r.id), t: x.json.tareas.find((y) => y.tarea_id === ta.id), d: x.json }; };
  const decide = (cuerpo, cookie = adm) => h.pedir('POST', '/api/parte/tarea', { cookie, cuerpo: { fecha: F, tarea_id: ta.id, ...cuerpo } });
  const futuros = async () => (await query(`SELECT count(*)::int AS n FROM tramos WHERE tarea_id = $1 AND fecha > $2`, [ta.id, F])).rows[0].n;

  let x = await dia();
  assert.deepEqual(x.p.huecos, [[9, 10], [12, 15]]); assert.equal(x.p.grupo, 'revisar'); assert.equal(x.t.abiertos, 2); assert.equal(x.t.como, null);
  assert.equal((await decide({ como: 'fin' }, com)).status, 403);
  // horas distintas en un tramo: la tarea sigue sin decidir
  assert.equal((await h.pedir('PUT', `/api/tramos/${t2}/cierre/horas`, { cookie: adm, cuerpo: { registros: [{ recurso_id: r.id, desde: 10, hasta: 12.5 }] } })).status, 200);
  x = await dia(); assert.equal(x.t.como, null); assert.equal(x.t.real_h, 4.5); assert.deepEqual(x.p.huecos, [[9, 10], [12.5, 15]]);
  // terminada, y quita lo de mañana; cambia de idea y vuelve, con las horas corregidas intactas
  assert.equal((await decide({ como: 'fin', quitar_futuros: true })).status, 200);
  x = await dia(); assert.equal(x.t.como, 'fin'); assert.equal(x.t.real_h, 4.5); assert.equal(await futuros(), 0);
  assert.equal((await decide({ como: 'faltan', faltan_h: 3 })).status, 200);
  x = await dia(); assert.equal(x.t.como, 'faltan'); assert.equal(x.t.real_h, 4.5); assert.equal(await futuros(), 1);
  assert.equal((await query('SELECT duracion_h::float AS h FROM tareas WHERE id = $1', [ta.id])).rows[0].h, 7);
  assert.equal((await decide({ como: 'no' })).status, 400);
  assert.equal((await decide({ como: 'no', motivo: 'clima' })).status, 200);
  x = await dia(); assert.equal(x.t.como, 'no'); assert.equal(x.p.real, 0);
  assert.equal((await decide({ como: 'sigue' })).status, 200);
  x = await dia(); assert.equal(x.t.como, 'sigue'); assert.equal(x.p.real, 4);
  assert.equal((await query('SELECT duracion_h::float AS h FROM tareas WHERE id = $1', [ta.id])).rows[0].h, 6);
  // una hora de más: la autoriza Operaciones, un comercial no
  assert.equal((await h.pedir('POST', '/api/registros', { cookie: adm, cuerpo: { fecha: F, recurso_id: r.id, tipo: 'no_productivo', motivo: 'limpieza', desde: 12, hasta: 16 } })).status, 201);
  x = await dia(); assert.deepEqual(que(x.p), [['hueco', 1], ['extra', 1]]);
  const ex = { recurso_id: r.id, fecha: F, decision: 'si' };
  assert.equal((await h.pedir('POST', '/api/horas-extra/parte', { cookie: com, cuerpo: ex })).status, 403);
  assert.equal((await h.pedir('POST', '/api/horas-extra/parte', { cookie: ope, cuerpo: ex })).status, 200);
  x = await dia(); assert.deepEqual(que(x.p), [['hueco', 1]]);
  // con horas sin explicar se cierra solo a sabiendas, y queda escrito
  const cerrar = (c) => h.pedir('POST', '/api/parte/cerrar', { cookie: adm, cuerpo: { fecha: F, validar_resto: true, ...c } });
  assert.equal((await cerrar({})).status, 409);
  assert.equal((await cerrar({ aceptar_sin_explicar: true })).status, 200);
  x = await dia(); assert.ok(x.d.cerrado.sin_explicar.some((y) => y.recurso_id === r.id));
  assert.equal((await decide({ como: 'fin' })).status, 409);
  await h.pedir('DELETE', `/api/parte/cerrar?fecha=${F}`, { cookie: adm });
  // darlo por bueno lo saca de la lista… hasta que falte más
  assert.equal((await h.pedir('POST', '/api/parte/revision', { cookie: adm, cuerpo: { fecha: F, recurso_id: r.id } })).status, 200);
  x = await dia(); assert.equal(x.p.grupo, 'cuadra'); assert.equal(x.p.revisado.horas, 1);
  await query(`DELETE FROM registros WHERE fecha = $1 AND recurso_id = $2 AND tipo = 'no_productivo'`, [F, r.id]);
  x = await dia(); assert.equal(x.p.grupo, 'revisar');
  assert.ok(t1);
});
