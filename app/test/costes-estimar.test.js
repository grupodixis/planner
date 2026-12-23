/* 🤖 Estimar con IA lo que cuesta lo que solo tiene precio de venta: cuentas, precios de la casa, aceptar y permisos */
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const E = require('../src/costes-estimar');
const L = (tipo, cant, precio, mas = {}) => ({ tipo, que: 'X', cant, ud: 'ud', precio, origen: 'lista', ...mas });

test('el coste por tipo, las horas y lo repetido', () => {
  const ls = [L('mano_obra', 10, 26, { ud: 'h' }), L('material', 2, 50), L('subcontratas', 1, 300), L('material', 1, null)];
  assert.deepEqual(E.porTipo(ls), { mano_obra: 260, material: 100, maquinaria: 0, subcontratas: 300, otros: 0 });
  assert.deepEqual([E.total(ls), E.horasDe(ls)], [660, 10]);
  assert.deepEqual(E.juntar([L('material', 2, 5), L('material', 3, 5), L('material', 1, 6)]).map((l) => l.cant), [5, 1]);
});
test('la confianza que dice la IA solo puede bajar', () => {
  assert.equal(E.confianza('alta', [L('material', 1, 100)]), 'alta'); assert.equal(E.confianza('alta', [L('material', 1, null), L('material', 1, 9)]), 'baja');
  assert.equal(E.confianza('alta', [L('material', 1, 80), L('otros', 1, 20, { origen: 'orientativo' })]), 'media'); assert.equal(E.confianza('media', [L('material', 1, 10), L('otros', 1, 90, { origen: 'orientativo' })]), 'baja');
  assert.equal(E.confianza('baja', [L('material', 1, 100)]), 'baja');
});
test('lo que se guarda se limpia', () => {
  assert.throws(() => E.limpiar([L('material', -1, 5)])); assert.throws(() => E.limpiar([L('material', 1, 'x')])); assert.throws(() => E.limpiar([{ que: ' ' }]));
  assert.equal(E.limpiar([L('raro', '2', '3.5')])[0].tipo, 'otros');
  assert.equal(E.soloPrecioP2({ importado: true, venta: 100, lineas: [{ concepto: 'Precio del presupuesto emitido' }] }), true);
  assert.equal(E.soloPrecioP2({ importado: true, venta: -50, lineas: [{ concepto: 'Precio del presupuesto emitido' }] }), false);
});

const h = require('./ayuda');
test('de punta a punta: estimar, revisar, aceptar y verlo en Costes sin tocar el precio', async (t) => {
  const pedidos = []; let roto = false; const n = Date.now() % 1e8;
  const ia = http.createServer((req, res) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
    const d = JSON.parse(JSON.parse(b).contents[0].parts.at(-1).text); pedidos.push(d);
    const out = roto ? { lineas: [] } : d.correccion ? { mantener: [{ ref: 'A1', cantidad: 5 }], lineas: [], confianza: 'media' }
      : { confianza: 'alta', aviso: 'He supuesto un hueco de 3 m.', plantilla: null, lineas: [{ tipo: 'material', que: 'Tubo', busca: `zzperfil ${n}`, cantidad: 10, unidad: 'ml', precio_orientativo: 3 }, { tipo: 'mano_obra', que: 'Taller', cantidad: 99, unidad: 'h', precio_orientativo: 20 }, { tipo: 'subcontrata', que: 'Lacado fuera', cantidad: 1, unidad: 'ud', precio_orientativo: 100 }] };
    res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(out) }] } }], usageMetadata: {} })); }); });
  await new Promise((r) => ia.listen(0, '127.0.0.1', r));
  await h.arrancar({ GEMINI_API_KEY: 'falsa', IA_GEMINI_URL: `http://127.0.0.1:${ia.address().port}` });
  const { query, pool } = require('../src/db'); t.after(() => { h.parar(); ia.close(); return pool.end(); });
  const una = async (s, v) => (await query(s, v)).rows[0];
  const ops = await h.crearUsuario('ops-est@pruebas.local', 'operaciones'); const com = await h.crearUsuario('com-est@pruebas.local', 'comercial');
  const cat = await una(`INSERT INTO catalogo (tipo, nombre, unidad, unidad_base) VALUES ('material', $1, 'ml', 'ml') RETURNING id`, [`zzPerfil ${n}`]);
  await query(`INSERT INTO precios (catalogo_id, descripcion, desc_norm, precio, unidad, origen, fecha) VALUES ($1, 'zz', 'zz', 4, 'ml', 'manual', current_date)`, [cat.id]);
  await query(`DELETE FROM tarifa WHERE clave = 'zz-of1'`); await query(`INSERT INTO tarifa (clase, clave, nombre, unidad, coste_manual) VALUES ('mano_obra', 'zz-of1', 'Oficial 1ª prueba', 'h', 25)`);
  const pr = await una(`INSERT INTO p2_presupuestos (codigo, titulo, estado) VALUES ($1, 'Importado', 'aceptado') RETURNING id`, [`P2-T-${n}`]);
  const ca = await una(`INSERT INTO p2_capitulos (presupuesto_id, codigo, nombre) VALUES ($1, '01', 'General') RETURNING id`, [pr.id]);
  const proy = await una(`INSERT INTO proyectos (codigo, nombre, estado) VALUES ($1, 'Proyecto importado', 'activo') RETURNING id`, [`T-${n}`]);
  const ids = []; const hora = Math.round(((await una(`SELECT avg(coste_hora)::float AS m FROM recursos WHERE tipo = 'operario' AND activo AND coste_hora > 0`)).m || 25) * 100) / 100; const c1 = Math.round((8 * hora + 140) * 100) / 100;
  for (const [i, pvp] of [1000, 500].entries()) {
    const q = await una(`INSERT INTO p2_partidas (capitulo_id, codigo, resumen, unidad, orden, origen, margen_pct, margen_mat, margen_peq, margen_mo, margen_sub, dto_pct) VALUES ($1, $2, 'Puerta', 'ud', $3, 'importado', 0, 0, 0, 0, 0, 0) RETURNING id`, [ca.id, `0${i + 1}`, i]);
    await query(`INSERT INTO p2_mediciones (partida_id, uds) VALUES ($1, 1)`, [q.id]); await query(`INSERT INTO p2_lineas (partida_id, tipo, resumen, rendimiento, precio) VALUES ($1, 'otro', 'Precio del presupuesto emitido', 1, $2)`, [q.id, pvp]);
    ids.push(q.id);
  }
  const datos = async () => (await h.pedir('GET', `/api/costes/estimar?proyecto=${proy.id}`, { cookie: ops })).json;
  const hasta = async (f) => { for (let i = 0; i < 60; i++) { const d = await datos(); if (f(d)) return d; await new Promise((r) => setTimeout(r, 250)); } throw new Error('no termina'); };
  // vincular: dos partidas nuevas del proyecto; una con 8 h de trabajo
  const pa = [];
  await h.pedir('PUT', `/api/proyectos/${proy.id}/presupuesto`, { cookie: ops, cuerpo: { presupuesto_id: pr.id, v2: true, vinculos: ids.map((id) => ({ pres_partida_id: id, partida_id: 'nueva' })) } });
  for (const id of ids) pa.push((await una('SELECT partida_id FROM partida_presupuesto2 WHERE p2_partida_id = $1', [id])).partida_id);
  const ot = await una(`INSERT INTO ordenes (codigo, titulo, proyecto_id, partida_id) VALUES ($1, 'OT', $2, $3) RETURNING id`, [`TE${n}`, proy.id, pa[0]]);
  await query(`INSERT INTO tareas (orden_id, nombre, duracion_h, duracion_inicial_h, operarios_req) VALUES ($1, 'Fabricar', 4, 4, 2)`, [ot.id]);

  assert.equal((await h.pedir('GET', `/api/costes/estimar?proyecto=${proy.id}`, { cookie: com })).status, 403);
  let d = await datos(); assert.deepEqual(d.partidas.map((p) => [p.clave, p.venta, p.falta, p.est]), ids.map((id, i) => [`q${id}`, [1000, 500][i], true, null]));
  assert.equal((await h.pedir('POST', '/api/costes/estimar', { cookie: ops, cuerpo: { proyecto: proy.id } })).json.estimando, 2);
  d = await hasta((x) => x.partidas.every((p) => p.est?.estado === 'propuesta'));
  const [a, b] = d.partidas;
  assert.deepEqual(a.est.lineas.map((l) => [l.tipo, l.cant, l.precio, l.origen]), [['mano_obra', 8, hora, 'tareas'], ['material', 10, 4, 'lista'], ['subcontratas', 1, 100, 'orientativo']]);   // las horas, de las tareas; el tubo, de la lista
  assert.equal(b.est.lineas.find((l) => l.tipo === 'mano_obra').cant, 99); assert.equal(a.est.confianza, 'media');
  const cos = async () => (await h.pedir('GET', `/api/costes/proyecto/${proy.id}`, { cookie: ops })).json;
  let c = await cos(); assert.equal(c.partidas[0].solo_precio, true); assert.equal(c.partidas[0].est.estado, 'propuesta');   // propuesta: no cuenta
  // volver a pedir todo no gasta otra vez en lo que espera
  assert.equal((await h.pedir('POST', '/api/costes/estimar', { cookie: ops, cuerpo: { proyecto: proy.id } })).json.estimando, 0);

  const acepta = (items) => h.pedir('POST', '/api/costes/estimar/aceptar', { cookie: ops, cuerpo: { proyecto: proy.id, items } });
  assert.equal((await acepta([{ clave: a.clave, v: 99, lineas: a.est.lineas }])).status, 409);
  assert.equal((await acepta([{ clave: a.clave, v: a.est.v, lineas: [{ ...a.est.lineas[0], precio: null }] }])).status, 400);
  assert.equal((await acepta([{ clave: 'q999999999', v: 1, lineas: a.est.lineas }])).status, 404);
  assert.equal((await acepta([{ clave: a.clave, v: a.est.v, lineas: a.est.lineas }])).status, 200);
  c = await cos(); assert.equal(c.partidas[0].solo_precio, false); assert.equal(c.partidas[0].cifras.pvp, 1000); assert.equal(c.partidas[0].cifras.presup, c1); assert.equal(c.partidas[1].solo_precio, true);
  // «Actualizar» el presupuesto del proyecto no lo pierde, ni cambia la venta
  await h.pedir('POST', `/api/proyectos/${proy.id}/presupuesto/actualizar`, { cookie: ops, cuerpo: {} });
  c = await cos(); assert.deepEqual([c.partidas[0].cifras.pvp, c.partidas[0].cifras.presup, c.partidas[1].solo_precio], [1000, c1, true]);
  assert.equal((await h.pedir('GET', `/api/p2/presupuestos/${pr.id}`, { cookie: com })).json.capitulos[0].partidas[0].venta, 1000);

  // corregir con una indicación: sigue contando lo aceptado hasta aceptar lo nuevo; la primera se guarda
  await h.pedir('POST', '/api/costes/estimar', { cookie: ops, cuerpo: { proyecto: proy.id, claves: [a.clave], instruccion: 'solo 5 h' } });
  d = await hasta((x) => x.partidas[0].est.estado === 'propuesta'); assert.deepEqual(d.partidas[0].est.lineas.map((l) => l.cant), [5]); assert.equal(pedidos.at(-1).estimacion_actual.length, 3);
  assert.equal((await cos()).partidas[0].cifras.presup, c1);
  await acepta([{ clave: a.clave, v: d.partidas[0].est.v, lineas: d.partidas[0].est.lineas }]);
  assert.equal((await cos()).partidas[0].cifras.presup, Math.round(5 * hora * 100) / 100); assert.equal((await datos()).partidas[0].est.primera.coste, c1);
  // si la IA no saca nada, se dice y no se pierde lo aceptado
  roto = true; await h.pedir('POST', '/api/costes/estimar', { cookie: ops, cuerpo: { proyecto: proy.id, claves: [b.clave] } });
  d = await hasta((x) => x.partidas[1].est.estado === 'error'); assert.match(d.partidas[1].est.error, /no ha sacado nada/);
  // escrito a mano, sin IA, en una partida que no sale de ningún presupuesto
  const suelta = await una(`INSERT INTO partidas (proyecto_id, codigo, nombre, orden, pvp) VALUES ($1, '09', 'Extra', 9, 300) RETURNING id`, [proy.id]);
  assert.equal((await acepta([{ clave: `p${suelta.id}`, v: 0, lineas: [L('otros', 1, 120)] }])).status, 200);
  assert.equal((await una('SELECT presupuesto FROM partidas WHERE id = $1', [suelta.id])).presupuesto.otros, 120);
  // vacía en el presupuesto (0 € y sin coste): falta el precio, no se pierde; y lo que se ponga en el proyecto no lo borra «Actualizar»
  const q0 = await una(`INSERT INTO p2_partidas (capitulo_id, codigo, resumen, unidad, orden) VALUES ($1, '07', 'Sin precio', 'ud', 7) RETURNING id`, [ca.id]);
  await h.pedir('PUT', `/api/proyectos/${proy.id}/presupuesto`, { cookie: ops, cuerpo: { presupuesto_id: pr.id, v2: true, vinculos: [{ pres_partida_id: q0.id, partida_id: 'nueva' }] } });
  const p0 = (await una('SELECT partida_id FROM partida_presupuesto2 WHERE p2_partida_id = $1', [q0.id])).partida_id;
  const f0 = async () => (await cos()).partidas.find((x) => x.id === p0); assert.equal((await f0()).cifras.pvp ?? null, null); assert.equal((await f0()).est.falta, true);
  assert.deepEqual([(await f0()).origen.linea, (await f0()).origen.presupuesto], [q0.id, pr.id]);   // el enlace lleva a su línea del presupuesto
  // en cuanto tiene precio en el presupuesto, el proyecto lo toma solo; si ya lo tiene, no se toca
  await query(`INSERT INTO p2_mediciones (partida_id, uds) VALUES ($1, 1)`, [q0.id]); const l0 = await una(`INSERT INTO p2_lineas (partida_id, tipo, resumen, rendimiento, precio) VALUES ($1, 'otro', 'Puerta comprada', 1, 400) RETURNING id`, [q0.id]);
  const pv = (await f0()).cifras.pvp; assert.ok(pv >= 400); assert.equal((await f0()).presupuesto.otros, 400);
  await query('UPDATE p2_lineas SET precio = 900 WHERE id = $1', [l0.id]); assert.equal((await f0()).cifras.pvp, pv);
  await query('DELETE FROM p2_lineas WHERE id = $1', [l0.id]);
  await h.pedir('PUT', `/api/costes/partida/${p0}`, { cookie: ops, cuerpo: { pvp: 800, presupuesto: { material: 300 } } });
  await h.pedir('POST', `/api/proyectos/${proy.id}/presupuesto/actualizar`, { cookie: ops, cuerpo: {} });
  assert.deepEqual([(await f0()).cifras.pvp, (await f0()).presupuesto.material], [800, 300]);
});
