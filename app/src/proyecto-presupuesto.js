// Proyecto ↔ presupuesto, partida a partida (cuando el técnico compone sin presupuesto y el presupuesto llega después).
//  · Vincular: cada partida del presupuesto va a una partida del proyecto (varias a una se suman), a una partida nueva o «no se ejecuta».
//    La partida del proyecto toma del presupuesto su precio de venta (pvp), el coste presupuestado por tipo y, si es una sola, la
//    medición para certificar. No toca OTs, tareas ni escandallo: compara horas y material y avisa de lo que se aleja.
//  · Presupuestar este proyecto: crea el presupuesto desde el proyecto (partidas, escandallo como material, horas como mano de obra,
//    trabajos de fuera como subcontratas) ya vinculado.
const { query, tx } = require('./db');
const auth = require('./auth');

const fallo = (status, msg) => Object.assign(new Error(msg), { status });
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const norm = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const STOP = new Set(['de', 'la', 'el', 'y', 'en', 'del', 'con', 'para', 'los', 'las', 'a', 'un', 'una', 'por', 'al']);
const palabras = (t) => new Set(norm(t).split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w)));
function parecido(a, b) {
  const x = palabras(a); const y = palabras(b);
  if (!x.size || !y.size) return 0;
  let n = 0; for (const w of x) if (y.has(w)) n++;
  return n / Math.min(x.size, y.size);
}
const TIPO_COSTE = { mano_obra: 'mano_obra', material: 'material', maquinaria: 'maquinaria', subcontrata: 'subcontratas', auxiliar: 'otros' };

let esquema = null;
function preparar() {
  return (esquema ||= (async () => {
    await query(`CREATE TABLE IF NOT EXISTS partida_presupuesto (
       pres_partida_id INT PRIMARY KEY REFERENCES presupuesto_partidas(id) ON DELETE CASCADE,
       presupuesto_id INT NOT NULL REFERENCES presupuestos(id) ON DELETE CASCADE,
       proyecto_id INT NOT NULL REFERENCES proyectos(id) ON DELETE CASCADE,
       partida_id INT REFERENCES partidas(id) ON DELETE CASCADE,          -- NULL = no se ejecuta
       por INT REFERENCES usuarios(id) ON DELETE SET NULL, creado TIMESTAMPTZ NOT NULL DEFAULT now())`);
    await query('CREATE INDEX IF NOT EXISTS partida_presupuesto_proy ON partida_presupuesto (proyecto_id)');
    await query('ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS proyecto_id INT REFERENCES proyectos(id) ON DELETE SET NULL');
  })().catch((e) => { esquema = null; throw e; }));
}

async function datosProyecto(id) {
  const { rows: [p] } = await query('SELECT id, codigo, nombre, cliente_id, obra_id FROM proyectos WHERE id = $1', [id]);
  if (!p) throw fallo(404, 'No existe el proyecto');
  const { rows: partidas } = await query(`SELECT pa.id, pa.codigo, pa.nombre, pa.pvp::float AS pvp, pa.presupuesto,
      (SELECT COALESCE(sum(COALESCE(t.duracion_inicial_h, t.duracion_h) * GREATEST(t.operarios_req, 1)), 0)::float FROM tareas t JOIN ordenes o ON o.id = t.orden_id
        WHERE o.partida_id = pa.id AND t.proveedor_id IS NULL AND NOT t.baja_presupuesto) AS horas
     FROM partidas pa WHERE pa.proyecto_id = $1 ORDER BY pa.orden, pa.id`, [id]);
  return { p, partidas };
}

// lo que dice el presupuesto de cada una de sus partidas (venta con su parte del descuento general, coste por tipo, horas, material)
async function resumenPresupuesto(presId) {
  const pr = await require('./presupuestos').cargar(presId);
  if (!pr) throw fallo(404, 'Presupuesto no encontrado');
  const factorDto = pr.suma ? pr.venta / pr.suma : 1;
  // solo la base y la opción elegida: las alternativas descartadas no pasan al proyecto
  const dentro = new Set(pr.ids_elegidas || []);
  const partidas = pr.capitulos.flatMap((c) => c.partidas).filter((pa) => dentro.has(pa.id)).map((pa) => {
    const coste = { mano_obra: 0, material: 0, maquinaria: 0, subcontratas: 0, otros: 0 };
    let horas = 0; const materiales = [];
    for (const l of pa.lineas) {
      coste[TIPO_COSTE[l.tipo] || 'otros'] += l.importe;
      if (l.tipo === 'mano_obra' && l.unidad === 'h') horas += l.cantidad_total;
      if (l.tipo === 'material' && l.catalogo_id) materiales.push({ catalogo_id: l.catalogo_id, concepto: l.concepto, cantidad: l.cantidad_total, unidad: l.unidad });
    }
    for (const k of Object.keys(coste)) coste[k] = r2(coste[k]);
    return { id: pa.id, codigo: pa.codigo, nombre: pa.nombre, unidad: pa.unidad, medicion: pa.medicion, venta: r2(pa.venta * factorDto), coste, horas: +horas.toFixed(1), materiales };
  });
  return { id: pr.id, codigo: pr.codigo, titulo: pr.titulo, estado: pr.estado, cliente: pr.cliente, obra: pr.obra, venta: pr.venta, partidas };
}

// lo que pasa a las partidas del proyecto (se rehace entero con los vínculos de ahora)
async function aplicar(c, proyectoId) {
  const { rows: vs } = await c.query('SELECT * FROM partida_presupuesto WHERE proyecto_id = $1 AND partida_id IS NOT NULL', [proyectoId]);
  const presIds = [...new Set(vs.map((v) => v.presupuesto_id))];
  const res = new Map();
  for (const id of presIds) for (const pa of (await resumenPresupuesto(id)).partidas) res.set(pa.id, pa);
  const porPartida = new Map();
  for (const v of vs) { const pa = res.get(v.pres_partida_id); if (pa) (porPartida.get(v.partida_id) || porPartida.set(v.partida_id, []).get(v.partida_id)).push(pa); }
  for (const [partidaId, ps] of porPartida) {
    const coste = { mano_obra: 0, material: 0, maquinaria: 0, subcontratas: 0, otros: 0 };
    for (const pa of ps) for (const k of Object.keys(coste)) coste[k] = r2(coste[k] + pa.coste[k]);
    const pvp = r2(ps.reduce((s, pa) => s + pa.venta, 0));
    const una = ps.length === 1 ? ps[0] : null;
    await c.query(`UPDATE partidas SET pvp = $2, presupuesto = $3,
        cert_unidad = CASE WHEN $4::text IS NOT NULL THEN $4 ELSE cert_unidad END, cert_medicion = CASE WHEN $4::text IS NOT NULL THEN $5 ELSE cert_medicion END,
        cert_precio = CASE WHEN $4::text IS NOT NULL AND $5 > 0 THEN $2 / $5 ELSE cert_precio END,
        extra = extra || jsonb_build_object('presupuesto_de', $6::text)
      WHERE id = $1 AND proyecto_id = $7`,
    [partidaId, pvp, JSON.stringify(coste), una?.unidad || null, una?.medicion || null, ps.map((pa) => [pa.codigo, pa.nombre].filter(Boolean).join(' ')).join(' + '), proyectoId]);
  }
}

// horas y material: presupuesto frente a lo compuesto (escandallo y tareas)
async function comparar(proyectoId) {
  const U = require('./unidades');
  const { rows: vs } = await query('SELECT * FROM partida_presupuesto WHERE proyecto_id = $1 AND partida_id IS NOT NULL', [proyectoId]);
  if (!vs.length) return [];
  const { partidas } = await datosProyecto(proyectoId);
  const res = new Map();
  for (const id of new Set(vs.map((v) => v.presupuesto_id))) for (const pa of (await resumenPresupuesto(id)).partidas) res.set(pa.id, pa);
  const avisos = [];
  for (const pa of partidas) {
    const ps = vs.filter((v) => v.partida_id === pa.id).map((v) => res.get(v.pres_partida_id)).filter(Boolean);
    if (!ps.length) continue;
    const hP = ps.reduce((s, x) => s + x.horas, 0);
    if (hP && pa.horas && Math.abs(pa.horas - hP) / hP > 0.2) avisos.push({ partida_id: pa.id, texto: `el presupuesto lleva ${hP} h y las tareas suman ${+pa.horas.toFixed(1)} h (${pa.horas > hP ? '+' : ''}${Math.round((pa.horas / hP - 1) * 100)} %)` });
    const { rows: esc } = await query(`SELECT catalogo_id, unidad, sum(cantidad)::float AS cantidad, max(descripcion) AS descripcion FROM partida_escandallo WHERE partida_id = $1 AND catalogo_id IS NOT NULL GROUP BY 1, 2`, [pa.id]);
    const mats = new Map();
    for (const m of ps.flatMap((x) => x.materiales)) { const k = m.catalogo_id; const a = mats.get(k); if (a && a.unidad === m.unidad) a.cantidad += m.cantidad; else if (!a) mats.set(k, { ...m }); }
    for (const [cat, m] of mats) {
      const es = esc.filter((e) => e.catalogo_id === cat);
      if (!es.length) { avisos.push({ partida_id: pa.id, texto: `el presupuesto lleva ${+m.cantidad.toFixed(2)} ${m.unidad} de ${m.concepto} y el escandallo no` }); continue; }
      const f = (await U.deCatalogo(cat))?.factores;
      let tot = 0; let ok = true;
      for (const e of es) { const v = e.unidad === m.unidad ? e.cantidad : U.convertirCantidad(e.cantidad, e.unidad, m.unidad, f); if (v == null) ok = false; else tot += v; }
      if (ok && m.cantidad && Math.abs(tot - m.cantidad) / m.cantidad > 0.2) avisos.push({ partida_id: pa.id, texto: `${m.concepto}: presupuesto ${+m.cantidad.toFixed(2)} ${m.unidad}, escandallo ${+tot.toFixed(2)} ${m.unidad}` });
    }
    for (const e of esc) if (!mats.has(e.catalogo_id)) avisos.push({ partida_id: pa.id, texto: `el escandallo lleva ${e.descripcion} y el presupuesto no` });
  }
  return avisos;
}

async function estado(proyectoId) {
  await preparar();
  const { rows: vs } = await query(`SELECT v.*, p.codigo AS pres_codigo, p.titulo AS pres_titulo, p.estado AS pres_estado FROM partida_presupuesto v JOIN presupuestos p ON p.id = v.presupuesto_id WHERE v.proyecto_id = $1`, [proyectoId]);
  const presupuestos = [...new Map(vs.map((v) => [v.presupuesto_id, { id: v.presupuesto_id, codigo: v.pres_codigo, titulo: v.pres_titulo, estado: v.pres_estado }])).values()];
  const { partidas } = await datosProyecto(proyectoId);
  return { presupuestos, vinculos: vs.map((v) => ({ pres_partida_id: v.pres_partida_id, presupuesto_id: v.presupuesto_id, partida_id: v.partida_id })),
    partidas: partidas.map((pa) => ({ id: pa.id, codigo: pa.codigo, nombre: pa.nombre, pvp: pa.pvp, horas: +pa.horas.toFixed(1), vinculada: vs.some((v) => v.partida_id === pa.id) })),
    venta: r2(partidas.filter((pa) => vs.some((v) => v.partida_id === pa.id)).reduce((s, pa) => s + (pa.pvp || 0), 0)),
    avisos: vs.length ? await comparar(proyectoId) : [] };
}

/* ---------- presupuestar este proyecto ---------- */
async function presupuestar(proyectoId, usuario) {
  await preparar();
  const P = require('./presupuestos');
  const U = require('./unidades');
  const { p, partidas } = await datosProyecto(proyectoId);
  const td = await require('./tarifa').datos();
  const mo = td.mano_obra.filter((t) => t.activo !== false);
  const tarifaMO = mo.find((t) => /oficial 1/i.test(t.nombre)) || mo.find((t) => /oficial/i.test(t.nombre)) || mo[0];
  // las líneas se preparan fuera de la transacción (buscan precios, convierten unidades)
  const plan = [];
  for (const pa of partidas) {
    const lineas = [];
    const { rows: esc } = await query(`SELECT catalogo_id, descripcion, unidad, cantidad::float AS cantidad FROM partida_escandallo WHERE partida_id = $1 AND cantidad > 0 ORDER BY orden, id`, [pa.id]);
    for (const e of esc) {
      try {
        let porUd = e.cantidad; let nota = null;
        if (e.catalogo_id) {
          const m = await U.deCatalogo(e.catalogo_id);
          const base = m?.base;
          if (base && U.unidad(e.unidad) !== base) {
            const v = U.convertirCantidad(e.cantidad, e.unidad, base, m.factores);
            if (v != null) porUd = +v.toFixed(3); else nota = `Escandallo: ${e.cantidad} ${e.unidad} (revisa la cantidad en ${base})`;
          }
        }
        const l = await P.lineaNueva({ tipo: 'material', catalogo_id: e.catalogo_id, concepto: e.catalogo_id ? null : e.descripcion, por_ud: porUd, usuarioId: usuario.id }, td);
        if (nota) l.nota = nota;
        lineas.push(l);
      } catch (err) { console.warn('presupuestar material', err.message); }
    }
    if (pa.horas > 0 && tarifaMO) lineas.push({ ...(await P.lineaNueva({ tipo: 'mano_obra', tarifa_id: tarifaMO.id, por_ud: +pa.horas.toFixed(1) }, td)), nota: 'Horas de las tareas del proyecto (estimación × operarios)' });
    const { rows: ext } = await query(`SELECT t.nombre, pv.nombre AS proveedor, t.ext_en_obra FROM tareas t JOIN ordenes o ON o.id = t.orden_id LEFT JOIN proveedores pv ON pv.id = t.proveedor_id
       WHERE o.partida_id = $1 AND t.proveedor_id IS NOT NULL AND NOT t.baja_presupuesto ORDER BY o.codigo, t.orden_en_of`, [pa.id]);
    for (const t of ext) lineas.push(await P.lineaNueva({ tipo: 'subcontrata', concepto: `${t.nombre}${t.proveedor ? ` (${t.proveedor})` : ''}`, unidad: 'ud', por_ud: 1 }, td));
    plan.push({ pa, lineas });
  }
  const presId = await tx(async (c) => {
    const codigo = await P.siguienteCodigo(c);
    const { rows: [r] } = await c.query(`INSERT INTO presupuestos (codigo, titulo, cliente_id, obra_id, creado_por, proyecto_id, origen, prompt)
       VALUES ($1,$2,$3,$4,$5,$6,'proyecto',$7) RETURNING id`, [codigo, p.nombre, p.cliente_id, p.obra_id, usuario.id, p.id, `Hecho desde el proyecto ${p.codigo}`]);
    const { rows: [cap] } = await c.query(`INSERT INTO presupuesto_capitulos (presupuesto_id, codigo, nombre, orden) VALUES ($1, '1', 'Capítulo 1', 0) RETURNING id`, [r.id]);
    for (const [i, { pa, lineas }] of plan.entries()) {
      const { rows: [pp] } = await c.query(`INSERT INTO presupuesto_partidas (presupuesto_id, capitulo_id, codigo, nombre, unidad, medicion, orden) VALUES ($1,$2,$3,$4,'ud',1,$5) RETURNING id`,
        [r.id, cap.id, pa.codigo || String(i + 1), pa.nombre, i]);
      for (const [j, l] of lineas.entries()) await P.insertarLinea(c, pp.id, l, j);
      await c.query(`INSERT INTO partida_presupuesto (pres_partida_id, presupuesto_id, proyecto_id, partida_id, por) VALUES ($1,$2,$3,$4,$5)`, [pp.id, r.id, p.id, pa.id, usuario.id]);
    }
    return r.id;
  });
  await tx((c) => aplicar(c, p.id));
  return presId;
}

function montar(app, asyncH) {
  const puede = auth.permiso('proyectos', 'escandallo', 'presupuestos', 'costes');
  app.get('/api/proyectos/:id/presupuesto', asyncH(async (req, res) => res.json(await estado(Number(req.params.id)))));
  // presupuestos para vincular: los del mismo cliente u obra primero
  app.get('/api/proyectos/:id/presupuesto/candidatos', puede, asyncH(async (req, res) => {
    await preparar();
    const { p } = await datosProyecto(Number(req.params.id));
    const q = String(req.query.q || '').trim();
    const { rows } = await query(`SELECT pr.id, pr.codigo, pr.titulo, pr.estado, c.nombre AS cliente, o.nombre AS obra,
         (pr.cliente_id = $1 OR pr.obra_id = $2) AS mismo, pr.proyecto_id
       FROM presupuestos pr LEFT JOIN clientes c ON c.id = pr.cliente_id LEFT JOIN obras o ON o.id = pr.obra_id
      WHERE pr.estado NOT IN ('anulado', 'lead', 'rechazado')
        AND ($3 = '' OR translate(lower(pr.codigo || ' ' || pr.titulo || ' ' || COALESCE(c.nombre, '') || ' ' || COALESCE(o.nombre, '')), 'áéíóúñ', 'aeioun') LIKE '%' || translate(lower($3), 'áéíóúñ', 'aeioun') || '%')
      ORDER BY (pr.cliente_id = $1 OR pr.obra_id = $2) DESC NULLS LAST, pr.creado DESC LIMIT 30`, [p.cliente_id || 0, p.obra_id || 0, q]);
    res.json(rows);
  }));
  // las partidas de un presupuesto con la propuesta de a qué partida del proyecto va cada una
  app.get('/api/proyectos/:id/presupuesto/propuesta', puede, asyncH(async (req, res) => {
    await preparar();
    const proyectoId = Number(req.params.id);
    const pr = await resumenPresupuesto(Number(req.query.presupuesto_id));
    const { partidas } = await datosProyecto(proyectoId);
    const { rows: ya } = await query('SELECT pres_partida_id, partida_id FROM partida_presupuesto WHERE presupuesto_id = $1 AND proyecto_id = $2', [pr.id, proyectoId]);
    for (const pa of pr.partidas) {
      const v = ya.find((x) => x.pres_partida_id === pa.id);
      if (v) { pa.propuesta = v.partida_id || 'no'; pa.guardado = true; continue; }
      let mejor = null; let nota = 0;
      for (const q of partidas) {
        const s = Math.max(parecido(`${pa.codigo || ''} ${pa.nombre}`, `${q.codigo || ''} ${q.nombre}`), pa.codigo && q.codigo && norm(pa.codigo) === norm(q.codigo) ? 1 : 0);
        if (s > nota) { nota = s; mejor = q; }
      }
      pa.propuesta = mejor && nota >= 0.34 ? mejor.id : partidas.length === 1 && pr.partidas.length === 1 ? partidas[0].id : 'nueva';
      pa.parecido = +nota.toFixed(2);
    }
    res.json({ presupuesto: pr, partidas });
  }));
  // guardar: { presupuesto_id, vinculos: [{ pres_partida_id, partida_id | 'nueva' | 'no' | null }] }
  app.put('/api/proyectos/:id/presupuesto', puede, asyncH(async (req, res) => {
    await preparar();
    const proyectoId = Number(req.params.id);
    const b = req.body || {};
    const presId = Number(b.presupuesto_id);
    const pr = await resumenPresupuesto(presId);
    const propias = new Set(pr.partidas.map((x) => x.id));
    const { partidas } = await datosProyecto(proyectoId);
    const delProyecto = new Set(partidas.map((x) => x.id));
    await tx(async (c) => {
      for (const v of Array.isArray(b.vinculos) ? b.vinculos : []) {
        const ppId = Number(v.pres_partida_id);
        if (!propias.has(ppId)) continue;
        const { rows: [otro] } = await c.query('SELECT proyecto_id FROM partida_presupuesto WHERE pres_partida_id = $1 AND proyecto_id <> $2', [ppId, proyectoId]);
        if (otro && v.partida_id) throw fallo(409, 'Una partida de ese presupuesto ya está vinculada a otro proyecto');
        await c.query('DELETE FROM partida_presupuesto WHERE pres_partida_id = $1 AND proyecto_id = $2', [ppId, proyectoId]);
        if (v.partida_id == null || v.partida_id === '') continue;
        let destino = null;
        if (v.partida_id === 'nueva') {
          const pa = pr.partidas.find((x) => x.id === ppId);
          const { rows: [n] } = await c.query(`INSERT INTO partidas (proyecto_id, codigo, nombre, orden) VALUES ($1,$2,$3,(SELECT COALESCE(max(orden), 0) + 1 FROM partidas WHERE proyecto_id = $1)) RETURNING id`,
            [proyectoId, pa.codigo || null, pa.nombre]);
          destino = n.id;
        } else if (v.partida_id !== 'no') {
          destino = Number(v.partida_id);
          if (!delProyecto.has(destino)) throw fallo(400, 'Esa partida no es de este proyecto');
        }
        await c.query('INSERT INTO partida_presupuesto (pres_partida_id, presupuesto_id, proyecto_id, partida_id, por) VALUES ($1,$2,$3,$4,$5)', [ppId, presId, proyectoId, destino, req.usuario.id]);
      }
      // partidas que se quedan sin vínculo: vuelven a no tener precio de venta del presupuesto
      await c.query(`UPDATE partidas SET pvp = NULL, presupuesto = '{}', extra = extra - 'presupuesto_de'
          WHERE proyecto_id = $1 AND extra ? 'presupuesto_de' AND id NOT IN (SELECT partida_id FROM partida_presupuesto WHERE proyecto_id = $1 AND partida_id IS NOT NULL)`, [proyectoId]);
      await c.query('UPDATE presupuestos SET proyecto_id = $2 WHERE id = $1 AND proyecto_id IS NULL', [presId, proyectoId]);
      // el IVA del presupuesto baja al proyecto, para que las certificaciones no facturen a otro tipo
      // (solo si nadie lo ha tocado en el proyecto: sigue en el 21 % de serie)
      await c.query(`UPDATE proyectos SET cert_iva_pct = (SELECT CASE iva_regimen WHEN 'reducido' THEN 10 WHEN 'isp' THEN 0 ELSE 21 END FROM presupuestos WHERE id = $2)
          WHERE id = $1 AND cert_iva_pct = 21`, [proyectoId, presId]);
      await aplicar(c, proyectoId);
    });
    require('./eventos').emitir?.({ ruta: 'proyectos', quien: req.usuario.nombre });
    res.json(await estado(proyectoId));
  }));
  app.post('/api/proyectos/:id/presupuesto/actualizar', puede, asyncH(async (req, res) => {
    await preparar();
    const id = Number(req.params.id);
    await tx((c) => aplicar(c, id));
    res.json(await estado(id));
  }));
  app.post('/api/proyectos/:id/presupuestar', puede, asyncH(async (req, res) => {
    const id = Number(req.params.id);
    await preparar();
    const { rows: ya } = await query('SELECT 1 FROM partida_presupuesto WHERE proyecto_id = $1 AND partida_id IS NOT NULL LIMIT 1', [id]);
    if (ya.length && !req.body?.igualmente) throw fallo(409, 'Este proyecto ya tiene un presupuesto vinculado');
    const presId = await presupuestar(id, req.usuario);
    res.status(201).json({ presupuesto_id: presId });
  }));
}

module.exports = { montar, estado, aplicar };
