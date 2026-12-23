/* 📊 Control de costes: qué avisa, desde qué desviación, y el margen cuando falta algún precio de venta */
const test = require('node:test');
const assert = require('node:assert');
const { vacio, avisos, ventas, resumen, soloPrecio } = require('../src/costes');
const G = (id, pvp, tipos, mas = {}) => { const x = vacio(); x.pvp = pvp; for (const [k, [presup, prevision, real = 0]] of Object.entries(tipos)) Object.assign(x.tipos[k], { presup, prevision, real, facturado: real }); Object.assign(x, mas); return { id, codigo: String(id || ''), nombre: `Partida ${id}`, pvp, x, ots: [] }; };
const de = (l, nivel) => l.filter((a) => a.nivel === nivel).map((a) => a.texto);

test('avisa desde el 5 %, o desde lo que se haya puesto', () => {
  const g = [G(1, 2000, { material: [1000, 1040] })];
  assert.deepEqual(de(avisos(g, { aviso_pct: 5 }), 'mal'), []);
  assert.deepEqual(de(avisos(g, { aviso_pct: 3 }), 'mal'), ['Material: 40 € más de lo presupuestado (un 4 %).']);
  assert.equal(de(avisos([G(1, 2000, { material: [1000, 1060] })]), 'mal').length, 1);   // sin ajustes, 5 %
});
test('lo que no estaba presupuestado se dice aparte; con pérdidas, manda la pérdida', () => {
  assert.deepEqual(de(avisos([G(1, 500, { material: [0, 180, 180] })]), 'aviso'), ['Material: 180 € que no estaban presupuestados.']);
  const l = de(avisos([G(1, 1000, { material: [900, 1200] }), G(2, 1000, { material: [500, 500] })]), 'mal');
  assert.ok(l[0].includes('da pérdidas: costará 200 € más de lo que paga el cliente')); assert.equal(l.filter((t) => t.startsWith('1 Partida 1')).length, 1);
});
test('el margen del proyecto, con y sin todos los precios', () => {
  const a = G(1, 1000, { material: [600, 700] }); const b = G(2, null, { material: [100, 100] }); const suelto = G(null, null, { material: [0, 50] });
  assert.deepEqual(ventas([a, b, suelto]), { partidas: 2, con: 1, faltan: 1, sin_coste: 0, venta: 1000, margen: 300 });
  assert.equal(avisos([a, b, suelto]).filter((x) => x.k === 'pvp').length, 1);
});

test('en la lista: necesita atención, le faltan datos o va bien', () => {
  const como = (...g) => { const r = resumen(g); return [r.grupo, r.porque]; };
  assert.equal(como(G(1, 1000, { material: [600, 700] }))[0], 'mal');
  assert.equal(como(G(1, 500, { material: [600, 600] }))[0], 'mal');   // como estaba previsto, pero pierde
  assert.deepEqual(como(G(1, 1000, { material: [600, 600] }), G(2, null, { material: [100, 100] })), ['falta', 'Falta el precio de venta de 1 de 2 partidas.']);
  assert.equal(como(G(1, 1000, { material: [600, 610] }))[0], 'bien');
});

test('un presupuesto importado solo con el precio no es un coste: ni pérdidas ni margen', () => {
  assert.equal(soloPrecio({ pvp: 1750, presupuesto: { otros: 1750, material: 0 } }), true);
  assert.equal(soloPrecio({ pvp: 1750, presupuesto: { otros: 1750, material: 100 } }), false);
  assert.equal(soloPrecio({ pvp: 1750, presupuesto: { material: 1750 } }), false); assert.equal(soloPrecio({ pvp: null, presupuesto: {} }), false);
  const g = [G(1, 1750, { mano_obra: [700, 700] }, { solo_precio: 1 }), G(2, 1000, { material: [600, 600] })];
  assert.deepEqual([ventas(g).sin_coste, ventas(g).margen], [1, 400]); assert.equal(resumen(g).grupo, 'falta');
  assert.equal(avisos(g).filter((a) => a.nivel === 'mal').length, 0); assert.equal(avisos(g).filter((a) => a.k === 'coste').length, 1);
});

const h = require('./ayuda');
test('precios de varias partidas a la vez y el aviso configurable', async (t) => {
  await h.arrancar(); const { query, pool } = require('../src/db');
  t.after(async () => { h.parar(); await pool.end().catch(() => {}); });
  const adm = await h.entrar(h.ADMIN.email, h.ADMIN.password); const ope = await h.crearUsuario('operario-costes@pruebas.local', 'operario');
  const proy = async () => (await query(`INSERT INTO proyectos (codigo, nombre) VALUES ('PRUEBA-C' || (random() * 1e9)::int, 'Proyecto costes') RETURNING id`)).rows[0].id;
  const p1 = await proy(), p2 = await proy();
  const pa = async (p, n) => (await query(`INSERT INTO partidas (proyecto_id, codigo, nombre, presupuesto) VALUES ($1, $2, $2, '{"material": 300}') RETURNING id`, [p, n])).rows[0].id;
  const a = await pa(p1, 'A'), b = await pa(p1, 'B'), ajena = await pa(p2, 'X');
  const pon = (pvps, cookie = adm) => h.pedir('PUT', `/api/costes/proyecto/${p1}/pvp`, { cookie, cuerpo: { pvps } }); const ver = async () => (await h.pedir('GET', `/api/costes/proyecto/${p1}`, { cookie: adm })).json;
  assert.equal((await pon({ [a]: 1 }, ope)).status, 403); assert.equal((await pon({ [a]: -1 })).status, 400);
  assert.equal((await pon({ [a]: '1000', [ajena]: '5' })).json.partidas, 1);   // la de otro proyecto no se toca
  let d = await ver(); assert.equal(d.ventas.faltan, 1); assert.equal(d.partidas.find((x) => x.id === a).presupuesto.material, 300);
  await pon({ [b]: 500 }); d = await ver(); assert.deepEqual([d.ventas.faltan, d.total.pvp, d.total.margen_prev], [0, 1500, 900]);
  await pon({ [b]: '' }); assert.equal((await ver()).ventas.faltan, 1);
  // importado solo con el precio: no se da el margen hasta poner lo que cuesta
  await query(`UPDATE partidas SET pvp = 500, presupuesto = '{"otros": 500, "material": 0}' WHERE id = $1`, [b]);
  d = await ver(); const pb = d.partidas.find((x) => x.id === b); assert.deepEqual([pb.solo_precio, pb.cifras.prevision, pb.cifras.margen_prev ?? null, d.total.margen_prev ?? null], [true, 0, null, null]);
  await h.pedir('PUT', `/api/costes/partida/${b}`, { cookie: adm, cuerpo: { pvp: 500, presupuesto: { material: 200 } } }); assert.equal((await ver()).total.margen_prev, 1000);
  const aj = (c) => h.pedir('PUT', '/api/costes/ajustes', { cookie: adm, cuerpo: c });
  assert.equal((await aj({ aviso_pct: 200 })).status, 400);
  const r = await aj({ aviso_pct: 8 }); assert.equal(r.json.aviso_pct, 8); assert.equal(r.json.recargo_extra, 0.5);
  await aj({ aviso_pct: 5 });
});
