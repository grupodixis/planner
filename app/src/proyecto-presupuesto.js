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
    // lo mismo con los presupuestos v2 (el módulo de ahora)
    await query(`CREATE TABLE IF NOT EXISTS partida_presupuesto2 (
       p2_partida_id INT PRIMARY KEY REFERENCES p2_partidas(id) ON DELETE CASCADE,
       p2_presupuesto_id INT NOT NULL REFERENCES p2_presupuestos(id) ON DELETE CASCADE,
       proyecto_id INT NOT NULL REFERENCES proyectos(id) ON DELETE CASCADE,
       partida_id INT REFERENCES partidas(id) ON DELETE CASCADE,
       por INT REFERENCES usuarios(id) ON DELETE SET NULL, creado TIMESTAMPTZ NOT NULL DEFAULT now())`);
    await query('CREATE INDEX IF NOT EXISTS partida_presupuesto2_proy ON partida_presupuesto2 (proyecto_id)');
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

// lo mismo de un presupuesto v2 (las líneas aplanadas con el adaptador del Compositor)
async function resumenPresupuesto2(presId) {
  const { p, partidas } = await require('./compositor').datosPresupuestoV2(presId);
  // de los importados de un PDF solo se sabe el precio: su coste es el que se haya estimado y aceptado (costes-estimar.js)
  const E = require('./costes-estimar'); const solo = new Set(partidas.filter(E.soloPrecioP2).map((pa) => pa.id)); const est = await E.aceptadasP2([...solo]);
  return { id: p.id, v2: true, codigo: p.codigo, titulo: p.titulo, estado: p.estado, cliente: p.cliente, obra: p.obra_nombre || p.obra, venta: p.venta, iva_pct: p.iva_pct,
    partidas: partidas.map((pa) => {
      const coste = { mano_obra: 0, material: 0, maquinaria: 0, subcontratas: 0, otros: 0 };
      let horas = 0; const materiales = [];
      for (const l of pa.lineas) {
        coste[TIPO_COSTE[l.tipo] || 'otros'] += l.importe;
        if (l.tipo === 'mano_obra' && l.unidad === 'h') horas += l.cantidad_total;
        if (l.tipo === 'material' && l.catalogo_id) materiales.push({ catalogo_id: l.catalogo_id, concepto: l.concepto, cantidad: l.cantidad_total, unidad: l.unidad });
      }
      for (const k of Object.keys(coste)) coste[k] = r2(coste[k]);
      const e = est.get(pa.id);
      return { id: pa.id, codigo: pa.codigo, nombre: pa.nombre, unidad: pa.unidad, medicion: pa.medicion, venta: r2(pa.venta), coste, horas: +horas.toFixed(1), materiales,
        ...(e ? { coste: e.coste, horas: e.horas, materiales: e.materiales } : solo.has(pa.id) ? { sin_coste: true } : E.emitida(pa) ? { coste: { mano_obra: 0, material: 0, maquinaria: 0, subcontratas: 0, otros: 0 } } : {}) };
    }) };
}
// los vínculos de un proyecto con los presupuestos antiguos y con los v2, en una sola lista (k = clave de la partida del presupuesto)
async function vinculosDe(c, proyectoId, soloConDestino = true) {
  const f = soloConDestino ? ' AND v.partida_id IS NOT NULL' : '';
  const { rows: a } = await c.query(`SELECT v.pres_partida_id, v.presupuesto_id, v.partida_id, false AS v2, p.codigo AS pres_codigo, p.titulo AS pres_titulo, p.estado AS pres_estado
    FROM partida_presupuesto v JOIN presupuestos p ON p.id = v.presupuesto_id WHERE v.proyecto_id = $1${f}`, [proyectoId]);
  const { rows: b } = await c.query(`SELECT v.p2_partida_id AS pres_partida_id, v.p2_presupuesto_id AS presupuesto_id, v.partida_id, true AS v2, p.codigo AS pres_codigo, p.titulo AS pres_titulo, p.estado AS pres_estado
    FROM partida_presupuesto2 v JOIN p2_presupuestos p ON p.id = v.p2_presupuesto_id WHERE v.proyecto_id = $1${f}`, [proyectoId]);
  return [...a, ...b].map((v) => ({ ...v, k: `${v.v2 ? 2 : 1}:${v.pres_partida_id}` }));
}
async function resumenes(vs) {
  const res = new Map();
  for (const [pid, v2] of new Map(vs.map((v) => [`${v.v2 ? 2 : 1}:${v.presupuesto_id}`, v.v2])).entries()) {
    const id = Number(pid.split(':')[1]);
    for (const pa of (await (v2 ? resumenPresupuesto2(id) : resumenPresupuesto(id))).partidas) res.set(`${v2 ? 2 : 1}:${pa.id}`, pa);
  }
  return res;
}

// partidas del presupuesto sin precio ni coste: no dicen nada, así que no borran lo que se haya puesto en el proyecto
const vacias = (ps) => ps.every((pa) => !(pa.venta > 0) && !Object.values(pa.coste).some((v) => v > 0));
const costeDe = (ps) => { const o = { mano_obra: 0, material: 0, maquinaria: 0, subcontratas: 0, otros: 0 }; for (const pa of ps) for (const k of Object.keys(o)) o[k] = r2(o[k] + pa.coste[k]); return o; };
// el coste de una partida al aceptar su estimación; null si de alguna de las que la forman aún no se sabe
async function costeAceptado(partidaId) {
  await preparar();
  const { rows: [p] } = await query('SELECT proyecto_id FROM partidas WHERE id = $1', [partidaId]); if (!p) return null;
  const vs = (await vinculosDe({ query }, p.proyecto_id)).filter((v) => v.partida_id === partidaId);
  const res = await resumenes(vs); const ps = vs.map((v) => res.get(v.k)).filter(Boolean);
  if (ps.length && !ps.some((x) => x.sin_coste) && !vacias(ps)) return costeDe(ps);
  return require('./costes-estimar').aceptadaDePartida(partidaId);
}

/* La línea del presupuesto de la que sale cada partida del proyecto (vinculada a mano o apuntada por el Compositor), para ir
   a ponerle el precio donde toca: partida_id → { v2, linea, presupuesto, codigo, estado } */
async function origenes(proyectoId) {
  await preparar();
  const { rows } = await query(`SELECT v.partida_id, true AS v2, v.p2_partida_id AS linea, p.id AS presupuesto, p.codigo, p.estado FROM partida_presupuesto2 v JOIN p2_presupuestos p ON p.id = v.p2_presupuesto_id
       WHERE v.proyecto_id = $1 AND v.partida_id IS NOT NULL AND p.oculto_en IS NULL
    UNION ALL SELECT pa.id, true, l.id, p.id, p.codigo, p.estado FROM partidas pa JOIN p2_partidas l ON l.id::text = pa.extra->>'presupuesto_partida_id' JOIN p2_capitulos c ON c.id = l.capitulo_id
       JOIN p2_presupuestos p ON p.id = c.presupuesto_id WHERE pa.proyecto_id = $1 AND p.proyecto_id = $1 AND p.oculto_en IS NULL
    UNION ALL SELECT v.partida_id, false, v.pres_partida_id, p.id, p.codigo, p.estado FROM partida_presupuesto v JOIN presupuestos p ON p.id = v.presupuesto_id WHERE v.proyecto_id = $1 AND v.partida_id IS NOT NULL`, [proyectoId]);
  const m = new Map(); for (const { partida_id, ...r } of rows) if (!m.has(partida_id)) m.set(partida_id, r);
  return m;
}
// Las partidas del proyecto que siguen vacías y ya tienen precio en su presupuesto lo toman solas (sin tocar las demás)
async function traerVacias(proyectoId) {
  const { rows: ps } = await query(`SELECT pa.id, pa.presupuesto FROM partidas pa JOIN proyectos pr ON pr.id = pa.proyecto_id WHERE pa.proyecto_id = $1 AND COALESCE(pa.pvp, 0) = 0 AND pr.estado <> 'cerrado'`, [proyectoId]);
  const faltan = ps.filter((p) => !Object.values(p.presupuesto || {}).some((v) => Number(v) > 0)); if (!faltan.length) return 0;
  const de = await origenes(proyectoId); const res = new Map(); let n = 0;
  for (const p of faltan) {
    const o = de.get(p.id); if (!o?.v2) continue;
    if (!res.has(o.presupuesto)) res.set(o.presupuesto, (await resumenPresupuesto2(o.presupuesto)).partidas);
    const l = res.get(o.presupuesto).find((x) => x.id === o.linea); if (!l || vacias([l])) continue;
    const coste = l.sin_coste ? { mano_obra: 0, material: 0, maquinaria: 0, subcontratas: 0, otros: l.venta } : l.coste;
    n += (await query('UPDATE partidas SET pvp = $2, presupuesto = $3 WHERE id = $1 AND COALESCE(pvp, 0) = 0', [p.id, l.venta, JSON.stringify(coste)])).rowCount;
  }
  return n;
}

// lo que pasa a las partidas del proyecto (se rehace entero con los vínculos de ahora)
async function aplicar(c, proyectoId) {
  const vs = await vinculosDe(c, proyectoId);
  const res = await resumenes(vs);
  const porPartida = new Map();
  for (const v of vs) { const pa = res.get(v.k); if (pa) (porPartida.get(v.partida_id) || porPartida.set(v.partida_id, []).get(v.partida_id)).push(pa); }
  for (const [partidaId, ps] of porPartida) {
    if (vacias(ps)) {
      const { rows: [h] } = await c.query('SELECT pvp::float AS pvp, presupuesto FROM partidas WHERE id = $1', [partidaId]);
      if (h && (h.pvp > 0 || Object.values(h.presupuesto || {}).some((v) => Number(v) > 0))) continue;
    }
    const pvp = r2(ps.reduce((s, pa) => s + pa.venta, 0)); const de = ps.map((pa) => [pa.codigo, pa.nombre].filter(Boolean).join(' ')).join(' + ');
    let coste = costeDe(ps);
    if (ps.some((pa) => pa.sin_coste)) {
      // no se sabe lo que cuesta: se conserva lo estimado para la partida o lo puesto a mano; si no hay nada, queda «solo precio»
      const { rows: [ya] } = await c.query(`SELECT presupuesto, pvp::float AS pvp, extra->>'presupuesto_de' AS de FROM partidas WHERE id = $1`, [partidaId]);
      const mano = ya && ya.de === de && Object.values(ya.presupuesto || {}).some((v) => Number(v) > 0) && !require('./costes').soloPrecio(ya) ? ya.presupuesto : null;
      coste = await require('./costes-estimar').aceptadaDePartida(partidaId) || mano || { mano_obra: 0, material: 0, maquinaria: 0, subcontratas: 0, otros: pvp };
    }
    const una = ps.length === 1 ? ps[0] : null;
    await c.query(`UPDATE partidas SET pvp = $2, presupuesto = $3,
        cert_unidad = CASE WHEN $4::text IS NOT NULL THEN $4 ELSE cert_unidad END, cert_medicion = CASE WHEN $4::text IS NOT NULL THEN $5 ELSE cert_medicion END,
        cert_precio = CASE WHEN $4::text IS NOT NULL AND $5 > 0 THEN $2 / $5 ELSE cert_precio END,
        extra = extra || jsonb_build_object('presupuesto_de', $6::text)
      WHERE id = $1 AND proyecto_id = $7`,
    [partidaId, pvp, JSON.stringify(coste), una?.unidad || null, una?.medicion || null, de, proyectoId]);
  }
}

// horas y material: presupuesto frente a lo compuesto (escandallo y tareas)
async function comparar(proyectoId) {
  const U = require('./unidades');
  const vs = await vinculosDe({ query }, proyectoId);
  if (!vs.length) return [];
  const { partidas } = await datosProyecto(proyectoId);
  const res = await resumenes(vs);
  const avisos = [];
  for (const pa of partidas) {
    const ps = vs.filter((v) => v.partida_id === pa.id).map((v) => res.get(v.k)).filter(Boolean);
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
  const vs = await vinculosDe({ query }, proyectoId, false);
  const presupuestos = [...new Map(vs.map((v) => [`${v.v2}:${v.presupuesto_id}`, { id: v.presupuesto_id, v2: v.v2, codigo: v.pres_codigo, titulo: v.pres_titulo, estado: v.pres_estado }])).values()];
  const { partidas } = await datosProyecto(proyectoId);
  return { presupuestos, vinculos: vs.map((v) => ({ pres_partida_id: v.pres_partida_id, presupuesto_id: v.presupuesto_id, v2: v.v2, partida_id: v.partida_id })),
    partidas: partidas.map((pa) => ({ id: pa.id, codigo: pa.codigo, nombre: pa.nombre, pvp: pa.pvp, horas: +pa.horas.toFixed(1), vinculada: vs.some((v) => v.partida_id === pa.id) })),
    venta: r2(partidas.filter((pa) => vs.some((v) => v.partida_id === pa.id)).reduce((s, pa) => s + (pa.pvp || 0), 0)),
    avisos: vs.length ? await comparar(proyectoId) : [] };
}

/* ---------- presupuestar este proyecto (en presupuestos v2) ---------- */
async function presupuestar(proyectoId, usuario) {
  await preparar();
  const U = require('./unidades');
  const { p, partidas } = await datosProyecto(proyectoId);
  const td = await require('./tarifa').datos();
  const mo = td.mano_obra.filter((t) => t.activo !== false);
  const tarifaMO = mo.find((t) => /oficial 1/i.test(t.nombre)) || mo.find((t) => /oficial/i.test(t.nombre)) || mo[0];
  // las líneas se preparan fuera de la transacción (convierten unidades)
  const plan = [];
  for (const pa of partidas) {
    const lineas = [];
    const { rows: esc } = await query(`SELECT e.catalogo_id, e.descripcion, e.unidad, e.cantidad::float AS cantidad, c.nombre AS cat_nombre, c.unidad_base, c.unidad AS cat_unidad
       FROM partida_escandallo e LEFT JOIN catalogo c ON c.id = e.catalogo_id WHERE e.partida_id = $1 AND e.cantidad > 0 ORDER BY e.orden, e.id`, [pa.id]);
    for (const e of esc) {
      let rend = e.cantidad; let unidad = U.unidad(e.unidad) || e.unidad || 'ud'; let resumen = e.cat_nombre || e.descripcion || 'Material';
      if (e.catalogo_id) {
        const m = await U.deCatalogo(e.catalogo_id).catch(() => null);
        const base = m?.base || U.unidad(e.unidad_base || e.cat_unidad);
        if (base && U.unidad(e.unidad) !== base) {
          const v = U.convertirCantidad(e.cantidad, e.unidad, base, m?.factores);
          if (v != null) { rend = +v.toFixed(3); unidad = base; } else resumen = `${resumen} · escandallo: ${e.cantidad} ${e.unidad} (revisa la cantidad)`;
        } else if (base) unidad = base;
      }
      lineas.push({ tipo: 'material', catalogo_id: e.catalogo_id || null, tarifa_id: null, resumen: String(resumen).slice(0, 300), unidad, rendimiento: rend });
    }
    if (pa.horas > 0 && tarifaMO) lineas.push({ tipo: 'mano_obra', catalogo_id: null, tarifa_id: tarifaMO.id, resumen: `${tarifaMO.nombre} · horas de las tareas del proyecto`, unidad: tarifaMO.unidad || 'h', rendimiento: +pa.horas.toFixed(1) });
    const { rows: ext } = await query(`SELECT t.nombre, pv.nombre AS proveedor FROM tareas t JOIN ordenes o ON o.id = t.orden_id LEFT JOIN proveedores pv ON pv.id = t.proveedor_id
       WHERE o.partida_id = $1 AND t.proveedor_id IS NOT NULL AND NOT t.baja_presupuesto ORDER BY o.codigo, t.orden_en_of`, [pa.id]);
    for (const t of ext) lineas.push({ tipo: 'subcontrata', catalogo_id: null, tarifa_id: null, resumen: `${t.nombre}${t.proveedor ? ` (${t.proveedor})` : ''}`.slice(0, 300), unidad: 'ud', rendimiento: 1 });
    plan.push({ pa, lineas });
  }
  const presId = await tx(async (c) => {
    const codigo = await require('./leads-p2').nuevoCodigo(c, { proyectoId: p.id });
    const { rows: [r] } = await c.query(`INSERT INTO p2_presupuestos (codigo, titulo, cliente_id, obra_id, creado_por, proyecto_id, encargo)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`, [codigo, p.nombre, p.cliente_id, p.obra_id, usuario.id, p.id, `Hecho desde el proyecto ${p.codigo}: su escandallo como material, las horas de las tareas como mano de obra y los trabajos de fuera como subcontratas.`]);
    const { rows: [cap] } = await c.query(`INSERT INTO p2_capitulos (presupuesto_id, codigo, nombre, orden) VALUES ($1, '01', $2, 0) RETURNING id`, [r.id, p.nombre.slice(0, 200)]);
    for (const [i, { pa, lineas }] of plan.entries()) {
      const { rows: [pp] } = await c.query(`INSERT INTO p2_partidas (capitulo_id, codigo, resumen, unidad, orden, origen, fuente) VALUES ($1,$2,$3,'ud',$4,'proyecto',$5) RETURNING id`,
        [cap.id, pa.codigo || String(i + 1).padStart(2, '0'), pa.nombre, i, p.codigo]);
      await c.query(`INSERT INTO p2_mediciones (partida_id, comentario, uds, orden) VALUES ($1, 'el proyecto', 1, 0)`, [pp.id]);
      for (const [j, l] of lineas.entries()) {
        await c.query('INSERT INTO p2_lineas (partida_id, tipo, catalogo_id, tarifa_id, resumen, unidad, rendimiento, orden) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
          [pp.id, l.tipo, l.catalogo_id, l.tarifa_id, l.resumen, l.unidad, l.rendimiento, j]);
      }
      await c.query(`INSERT INTO partida_presupuesto2 (p2_partida_id, p2_presupuesto_id, proyecto_id, partida_id, por) VALUES ($1,$2,$3,$4,$5)`, [pp.id, r.id, p.id, pa.id, usuario.id]);
    }
    await c.query('INSERT INTO p2_historial (presupuesto_id, usuario_id, accion, detalle) VALUES ($1,$2,$3,$4)', [r.id, usuario.id, 'hecho desde el proyecto', p.codigo]);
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
    // los v2 y los antiguos que no han pasado a v2
    const { rows } = await query(`SELECT * FROM (
        SELECT pr.id, true AS v2, pr.codigo, pr.titulo, pr.estado, c.nombre AS cliente, COALESCE(o.nombre, pr.obra) AS obra,
          (pr.cliente_id = $1 OR pr.obra_id = $2) AS mismo, pr.proyecto_id, pr.creado
        FROM p2_presupuestos pr LEFT JOIN clientes c ON c.id = pr.cliente_id LEFT JOIN obras o ON o.id = pr.obra_id
        WHERE pr.estado NOT IN ('lead', 'descartado', 'perdido') AND pr.oculto_en IS NULL
        UNION ALL
        SELECT pr.id, false, pr.codigo, pr.titulo, pr.estado, c.nombre, o.nombre, (pr.cliente_id = $1 OR pr.obra_id = $2), pr.proyecto_id, pr.creado
        FROM presupuestos pr LEFT JOIN clientes c ON c.id = pr.cliente_id LEFT JOIN obras o ON o.id = pr.obra_id
        WHERE pr.estado NOT IN ('anulado', 'lead', 'rechazado') AND pr.p2_id IS NULL) x
      WHERE ($3 = '' OR translate(lower(codigo || ' ' || titulo || ' ' || COALESCE(cliente, '') || ' ' || COALESCE(obra, '')), 'áéíóúñ', 'aeioun') LIKE '%' || translate(lower($3), 'áéíóúñ', 'aeioun') || '%')
      ORDER BY mismo DESC NULLS LAST, creado DESC LIMIT 30`, [p.cliente_id || 0, p.obra_id || 0, q]);
    res.json(rows);
  }));
  // las partidas de un presupuesto con la propuesta de a qué partida del proyecto va cada una
  app.get('/api/proyectos/:id/presupuesto/propuesta', puede, asyncH(async (req, res) => {
    await preparar();
    const proyectoId = Number(req.params.id);
    const v2 = req.query.v2 === '1';
    const pr = await (v2 ? resumenPresupuesto2 : resumenPresupuesto)(Number(req.query.presupuesto_id));
    const { partidas } = await datosProyecto(proyectoId);
    const { rows: ya } = await query(v2 ? 'SELECT p2_partida_id AS pres_partida_id, partida_id FROM partida_presupuesto2 WHERE p2_presupuesto_id = $1 AND proyecto_id = $2'
      : 'SELECT pres_partida_id, partida_id FROM partida_presupuesto WHERE presupuesto_id = $1 AND proyecto_id = $2', [pr.id, proyectoId]);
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
    const v2 = b.v2 === true;
    const pr = await (v2 ? resumenPresupuesto2 : resumenPresupuesto)(presId);
    const T = v2 ? { tabla: 'partida_presupuesto2', pp: 'p2_partida_id', pres: 'p2_presupuesto_id' } : { tabla: 'partida_presupuesto', pp: 'pres_partida_id', pres: 'presupuesto_id' };
    const propias = new Set(pr.partidas.map((x) => x.id));
    const { partidas } = await datosProyecto(proyectoId);
    const delProyecto = new Set(partidas.map((x) => x.id));
    await tx(async (c) => {
      for (const v of Array.isArray(b.vinculos) ? b.vinculos : []) {
        const ppId = Number(v.pres_partida_id);
        if (!propias.has(ppId)) continue;
        const { rows: [otro] } = await c.query(`SELECT proyecto_id FROM ${T.tabla} WHERE ${T.pp} = $1 AND proyecto_id <> $2`, [ppId, proyectoId]);
        if (otro && v.partida_id) throw fallo(409, 'Una partida de ese presupuesto ya está vinculada a otro proyecto');
        await c.query(`DELETE FROM ${T.tabla} WHERE ${T.pp} = $1 AND proyecto_id = $2`, [ppId, proyectoId]);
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
        await c.query(`INSERT INTO ${T.tabla} (${T.pp}, ${T.pres}, proyecto_id, partida_id, por) VALUES ($1,$2,$3,$4,$5)`, [ppId, presId, proyectoId, destino, req.usuario.id]);
      }
      // partidas que se quedan sin vínculo: vuelven a no tener precio de venta del presupuesto
      await c.query(`UPDATE partidas SET pvp = NULL, presupuesto = '{}', extra = extra - 'presupuesto_de'
          WHERE proyecto_id = $1 AND extra ? 'presupuesto_de' AND id NOT IN (SELECT partida_id FROM partida_presupuesto WHERE proyecto_id = $1 AND partida_id IS NOT NULL
            UNION SELECT partida_id FROM partida_presupuesto2 WHERE proyecto_id = $1 AND partida_id IS NOT NULL)`, [proyectoId]);
      await c.query(`UPDATE ${v2 ? 'p2_presupuestos' : 'presupuestos'} SET proyecto_id = $2 WHERE id = $1 AND proyecto_id IS NULL`, [presId, proyectoId]);
      // el IVA del presupuesto baja al proyecto, para que las certificaciones no facturen a otro tipo
      // (solo si nadie lo ha tocado en el proyecto: sigue en el 21 % de serie)
      if (v2) await c.query('UPDATE proyectos SET cert_iva_pct = (SELECT COALESCE(iva_pct, 21) FROM p2_presupuestos WHERE id = $2) WHERE id = $1 AND cert_iva_pct = 21', [proyectoId, presId]);
      else await c.query(`UPDATE proyectos SET cert_iva_pct = (SELECT CASE iva_regimen WHEN 'reducido' THEN 10 WHEN 'isp' THEN 0 ELSE 21 END FROM presupuestos WHERE id = $2)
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
    const { rows: ya } = await query('SELECT 1 FROM partida_presupuesto WHERE proyecto_id = $1 AND partida_id IS NOT NULL UNION ALL SELECT 1 FROM partida_presupuesto2 WHERE proyecto_id = $1 AND partida_id IS NOT NULL LIMIT 1', [id]);
    if (ya.length && !req.body?.igualmente) throw fallo(409, 'Este proyecto ya tiene un presupuesto vinculado');
    const presId = await presupuestar(id, req.usuario);
    res.status(201).json({ presupuesto_id: presId });
  }));
}

module.exports = { montar, estado, aplicar, preparar, costeAceptado, origenes, traerVacias };
