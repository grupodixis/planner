/* 🔒 Un proyecto cerrado no se ofrece para planificar, aunque sus OTs sigan abiertas; lo que ya estuvo en el calendario se conserva */
const test = require('node:test'); const assert = require('node:assert'); const h = require('./ayuda');
test('cerrado: fuera de la planificación; reabierto: vuelve', async (t) => {
  await h.arrancar(); const { query, pool } = require('../src/db'); t.after(() => { h.parar(); return pool.end(); });
  const adm = await h.crearUsuario('adm-pc@pruebas.local', 'admin');
  const uno = async (sql, v) => (await query(sql, v)).rows[0].id;
  await query(`DELETE FROM ordenes WHERE codigo = '977.01'`); await query(`DELETE FROM proyectos WHERE codigo = 'PR-977'`);
  const p = await uno(`INSERT INTO proyectos (codigo, nombre) VALUES ('PR-977', 'Prueba cerrado') RETURNING id`, []);
  const o = await uno(`INSERT INTO ordenes (codigo, titulo, proyecto_id) VALUES ('977.01', 'OT de prueba', $1) RETURNING id`, [p]);
  const l = await uno(`SELECT id FROM lineas WHERE activo AND tipo NOT IN ('obra','externo') LIMIT 1`, []);
  const ta = await uno(`INSERT INTO tareas (orden_id, nombre, duracion_h, linea_id) VALUES ($1, 'Tarea', 4, $2) RETURNING id`, [o, l]);
  const tablero = async (f) => (await h.pedir('GET', `/api/tablero?fecha=${f}`, { cookie: adm })).json.tareas.find((x) => x.id === ta);
  const opciones = async () => (await h.pedir('GET', '/api/parte/ots', { cookie: adm })).json.some((x) => x.id === o);
  assert.equal((await tablero('2026-03-03')).proyecto_cerrado, false); assert.equal(await opciones(), true);
  assert.equal((await h.pedir('POST', `/api/tareas/${ta}/tramos`, { cookie: adm, cuerpo: { fecha: '2026-03-03', hora_inicio: 8, duracion_h: 1, linea_id: l } })).status, 201);
  await query(`UPDATE proyectos SET estado = 'cerrado' WHERE id = $1`, [p]);
  assert.equal(await tablero('2026-03-10'), undefined); assert.equal(await opciones(), false);
  assert.equal((await tablero('2026-03-03')).proyecto_cerrado, true); // su día sigue en el calendario
  assert.equal((await h.pedir('POST', `/api/tareas/${ta}/tramos`, { cookie: adm, cuerpo: { fecha: '2026-03-04', hora_inicio: 8, linea_id: l } })).status, 409);
  for (const [tipo, id] of [['ot', o], ['proyecto', p]]) { const { resolverAlcance } = require('../src/planificar-ot'); await assert.rejects(resolverAlcance({ query }, { tipo, id }), /cerrado/); }
  await query(`UPDATE proyectos SET estado = 'activo' WHERE id = $1`, [p]); assert.ok(await tablero('2026-03-10'));
  await query('DELETE FROM tramos WHERE tarea_id = $1', [ta]); await query('DELETE FROM tareas WHERE id = $1', [ta]); await query('DELETE FROM ordenes WHERE id = $1', [o]); await query('DELETE FROM proyectos WHERE id = $1', [p]);
});
