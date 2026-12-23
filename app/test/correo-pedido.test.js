/* 📧 Crear un pedido desde su correo cuando se hizo fuera de Planéalo, y lo que impedía leer los correos de Compras */
const test = require('node:test');
const assert = require('node:assert');
const http = require('http'); const fs = require('fs'); const path = require('path');
const P = require('../src/correo-pedido'); const h = require('./ayuda');

test('el nombre y el CIF del proveedor, escritos de cualquier manera', () => {
  assert.equal(P.nombreProv('Hierros Ejemplo, S.A.'), P.nombreProv('HIERROS EJEMPLO SA')); assert.equal(P.cifDe('ES-B12.345.678'), 'B12345678'); assert.equal(P.cifDe('b12345678'), 'B12345678');
});
test('de punta a punta: leer, revisar, crear, costes y duplicados', async (t) => {
  const n = Date.now() % 1e8; let pedidos = 0;
  const doc = { proveedor: { nombre: `Hierros ${n}, S.A.`, cif: null, email: `ventas@hierros${n}.com`, telefono: '930000000' }, numero: `N${n}`, fecha: '2026-11-17', fecha_entrega: '2026-11-18', referencia: `ZUTANEZ${n}`, total_sin_iva: 257, notas: 'Perforaciones solo en una viga', alertas: [],
    lineas: [{ descripcion: 'Perfil UPE 160, 2 piezas de 4 m', busca: 'perfil upe 160', cantidad: 2, unidad: 'ud', importe: 120, precio_unitario: 900 }, { descripcion: 'Corte recto', busca: null, cantidad: 2, unidad: 'ud', importe: 10 }, { descripcion: 'Perforaciones', busca: null, cantidad: 9, unidad: 'ud', importe: 27 }, { descripcion: 'Pintura RAL 7016 C5M', busca: 'pintura ral 7016', cantidad: 5, unidad: 'ud', importe: 100 }] };
  const ia = http.createServer((req, res) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { const nuevo = b.includes('Lees la confirmación de un PEDIDO DE COMPRA'); if (nuevo) pedidos++;
    const out = nuevo ? doc : { tipo: 'confirmacion_pedido', confianza: 0.9, resumen: 'Confirman un pedido', referencia: {}, confirmacion: { confirma: true, lineas: [] }, alertas: [] };
    res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(out) }] } }], usageMetadata: {} })); }); });
  await new Promise((r) => ia.listen(0, '127.0.0.1', r));
  const { query, pool } = require('../src/db'); const una = async (s, v) => (await query(s, v)).rows[0];
  await h.arrancar(); h.parar(); await new Promise((r) => setTimeout(r, 500));   // (las tablas)
  // uno que se quedó en error por el fallo del 15 al 23 de diciembre: al arrancar se vuelve a leer
  const bz = await una(`SELECT id FROM buzones LIMIT 1`) || { id: null };
  const nuevoCorreo = async (estado, error) => { const c = await una(`INSERT INTO correos (buzon_id, message_id, de_email, de_nombre, asunto, texto, fecha, estado, error) VALUES ($1, $2, 'alguien@otra-empresa.test', 'Alguien', 'Pedido realizado', 'Adjunto pedido', now(), $3, $4) RETURNING id`, [bz.id, `<${Math.random()}@t>`, estado, error]);
    const dir = path.join(process.env.ARCHIVOS_DIR || '/tmp', 'x'); fs.mkdirSync(dir, { recursive: true }); return c.id; };
  await query(`INSERT INTO ajustes (clave, valor) VALUES ('ia_proveedores', '{"p":{"google":{"modelo":"gemini-prueba"}}}') ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor`); await query(`INSERT INTO ajustes (clave, valor) VALUES ('ia', '{"activo":true}') ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor`);
  t.after(() => query(`DELETE FROM ajustes WHERE clave IN ('ia_proveedores', 'ia')`).catch(() => {}));
  const c1 = await nuevoCorreo('error', 'otros is not defined');
  await h.arrancar({ GEMINI_API_KEY: 'falsa', IA_GEMINI_URL: `http://127.0.0.1:${ia.address().port}` });
  t.after(() => { h.parar(); ia.close(); return pool.end(); });
  const com = await h.crearUsuario('compras-cp@pruebas.local', 'compras'); const ope = await h.crearUsuario('operario-cp@pruebas.local', 'operario');
  const proy = await una(`INSERT INTO proyectos (codigo, nombre, estado) VALUES ($1, $2, 'activo') RETURNING id`, [`CP-${n}`, `Vivienda Zutanez${n}`]);
  const pa = await una(`INSERT INTO partidas (proyecto_id, codigo, nombre, pvp) VALUES ($1, '01', 'Refuerzo', 1000) RETURNING id`, [proy.id]);
  const ot = await una(`INSERT INTO ordenes (codigo, titulo, proyecto_id, partida_id) VALUES ($1, 'Montar vigas', $2, $3) RETURNING id`, [`CP${n}`, proy.id, pa.id]);
  const suelta = await una(`INSERT INTO ordenes (codigo, titulo, proyecto_id) VALUES ($1, 'Sin partida', $2) RETURNING id`, [`CS${n}`, proy.id]);
  const ya = await una(`INSERT INTO partida_escandallo (partida_id, descripcion, cantidad, unidad, compra) VALUES ($1, 'Pintura RAL 7016', 5, 'ud', 'por_pedir') RETURNING id`, [pa.id]);
  const ver = async (id) => (await h.pedir('GET', `/api/correo/${id}`, { cookie: com })).json;
  const hasta = async (id, f) => { for (let i = 0; i < 60; i++) { const c = await ver(id); if (f(c)) return c; await new Promise((r) => setTimeout(r, 250)); } throw new Error(`no termina: ${JSON.stringify(await ver(id)).slice(0, 600)}`); };

  let c = await hasta(c1, (x) => x.extraccion?.pedido_nuevo?.lineas);   // leído solo, sin pulsar nada
  assert.equal(c.estado, 'sin_asignar'); const k = c.extraccion.pedido_nuevo;
  assert.deepEqual(k.lineas.map((l) => [l.cantidad, l.precio]), [[2, 60], [2, 5], [9, 3], [5, 20]]);   // manda el importe, no los 900 €/t
  assert.equal(k.proveedor_id, null); assert.deepEqual(k.alertas, []);
  await query(`UPDATE correos SET extraccion = extraccion - 'pedido_nuevo' WHERE id = $1`, [c1]); assert.equal((await h.pedir('POST', `/api/correo/${c1}/pedido-leer`, { cookie: ope })).status, 403);
  await h.pedir('POST', `/api/correo/${c1}/pedido-leer`, { cookie: com }); c = await hasta(c1, (x) => x.extraccion?.pedido_nuevo?.lineas); assert.equal(pedidos, 2);
  assert.deepEqual(c.extraccion.pedido_nuevo.proyectos.map((p) => p.id), [proy.id]);   // la referencia suena a ese proyecto
  assert.deepEqual((await h.pedir('GET', `/api/correo/pedido-material?orden_id=${ot.id}`, { cookie: com })).json.map((m) => m.id), [ya.id]);

  const cuerpo = (mas = {}) => ({ proveedor_id: null, proveedor_nuevo: k.proveedor, numero: k.numero, fecha: k.fecha, fecha_entrega: k.fecha_entrega, referencia: k.referencia, destino: { orden_id: ot.id }, lineas: k.lineas.map((l, i) => ({ ...l, escandallo_id: i === 3 ? ya.id : null })), ...mas });
  const crear = (id, b) => h.pedir('POST', `/api/correo/${id}/pedido-crear`, { cookie: com, cuerpo: b });
  assert.equal((await crear(c1, cuerpo({ destino: {} }))).status, 400); assert.match((await crear(c1, cuerpo({ destino: { orden_id: suelta.id } }))).texto, /no está en ninguna partida/);
  assert.equal((await una('SELECT count(*)::int AS n FROM proveedores WHERE nombre = $1', [k.proveedor.nombre])).n, 0);   // si falla, no queda nada a medias
  const r = await crear(c1, cuerpo()); assert.equal(r.status, 201, r.texto);
  const p = (await h.pedir('GET', `/api/compras/pedidos/${r.json.pedido.id}`, { cookie: com })).json;
  assert.deepEqual([p.estado, p.total, p.prov_num_confirmacion, p.lineas.length, p.por_telefono], ['enviado', 257, k.numero, 4, false]); assert.ok(p.prov_confirmado_en); assert.ok(p.lineas.every((l) => l.partida_id === pa.id && l.compra === 'pedido'));
  assert.equal((await una('SELECT count(*)::int AS n FROM partida_escandallo WHERE partida_id = $1', [pa.id])).n, 4);   // la pintura que ya estaba no se repite
  assert.equal(r.json.correo.estado, 'hecho'); assert.equal((await crear(c1, cuerpo())).status, 409);
  const ops = await h.crearUsuario('ops-cp@pruebas.local', 'operaciones'); assert.equal((await h.pedir('GET', `/api/costes/proyecto/${proy.id}`, { cookie: ops })).json.total.tipos.material.pedido, 257);
  // el mismo pedido otra vez: el proveedor ya se conoce y avisa del duplicado
  const c2 = await nuevoCorreo('sin_asignar', null); await query(`UPDATE correos SET tipo = 'confirmacion_pedido' WHERE id = $1`, [c2]); await h.pedir('POST', `/api/correo/${c2}/pedido-leer`, { cookie: com });
  const k2 = (await hasta(c2, (x) => x.extraccion?.pedido_nuevo?.lineas)).extraccion.pedido_nuevo; assert.equal(k2.duplicado.codigo, p.codigo);
  assert.equal((await crear(c2, cuerpo({ proveedor_id: k2.proveedor_id }))).status, 409);
  // para stock, ya recibido y con otro nº
  const st = await crear(c2, cuerpo({ proveedor_id: k2.proveedor_id, numero: `M${n}`, destino: { stock: true }, lineas: k.lineas.slice(0, 1) })); assert.equal(st.status, 201, st.texto);
});
