// 📦→🗂 Pasar los datos técnicos de un paquete (tareas, horas y material de su proyecto.json) a un proyecto que YA existe.
//  · Se apoya en el importador (importar.js), que casa por ref_externa: antes se le esconde lo que no debe tocar y después se devuelve.
//  · No cambia nunca: el proyecto (nombre, cliente, obra, condiciones), sus partidas (nombre, precio, presupuesto) ni lo empezado, planificado, con horas, encargado fuera o pedido.
//  · Cada OT del paquete va a una partida del proyecto y, si se quiere, ocupa una OT que ya está (conserva su código, título, fecha y planos).
//  · Si una revisión posterior trae las mismas tareas (misma ref_externa), se actualizan en su sitio, con lo que tengan planificado.
const { query, pool } = require('./db');
const auth = require('./auth');
const fallo = (status, msg) => Object.assign(new Error(msg), { status });
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// de qué fase es una OT, por su título y su partida
const FASES = [['medir', /toma de|replanteo|medic|visita/], ['diseno', /disen|oficina tecnica|ingenier|planos|cad/], ['acabado', /tratamiento|pintura|acabado|galvani|lacado/], ['montaje', /montaje|instala|transporte|obra/], ['taller', /fabrica|taller|herraje|cerraj/]];
function fasesDe(txt) {
  const t = norm(txt); const s = new Set(FASES.filter(([, re]) => re.test(t)).map(([k]) => k));
  if (/en taller|de taller/.test(t)) s.delete('montaje'); // «Montaje de herrajes en taller» es fabricación
  return s;
}
const gestion = (t) => /^gestion/.test(norm(t));

// ids de `tabla` de los que cuelga algo real (partes, compras, incidencias, planos…); lo que solo describe la fila no cuenta
const PROPIAS = ['tarea_requisitos', 'tarea_requisitos_tipo', 'tarea_dependencias', 'tarea_herramienta', 'tarea_capacidades', 'tarea_material', 'historial', 'actividad'];
async function conAlgo(c, tabla, ids) {
  const out = new Set(); if (!ids.length) return out;
  const { rows: fks } = await c.query(`SELECT con.conrelid::regclass::text AS t, a.attname AS col FROM pg_constraint con JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = con.conkey[1] WHERE con.contype = 'f' AND con.confrelid = $1::regclass`, [tabla]);
  for (const f of fks) if (!PROPIAS.includes(f.t)) for (const x of (await c.query(`SELECT DISTINCT ${f.col} AS id FROM ${f.t} WHERE ${f.col} = ANY($1)`, [ids])).rows) out.add(x.id);
  return out;
}
async function delProyecto(c, id) {
  const { rows: partidas } = await c.query('SELECT * FROM partidas WHERE proyecto_id = $1 AND NOT COALESCE(baja_presupuesto, FALSE) ORDER BY orden, id', [id]);
  const { rows: ots } = await c.query(`SELECT o.*, o.fecha_entrega::text AS fecha_entrega FROM ordenes o WHERE o.proyecto_id = $1 ORDER BY o.codigo`, [id]);
  const { rows: tareas } = await c.query(`SELECT t.id, t.orden_id, t.codigo, t.nombre, t.estado, t.duracion_h::float AS h, t.operarios_req AS ops, t.ref_externa, t.proveedor_id, t.baja_presupuesto,
      (t.estado <> 'pendiente' OR t.ext_estado IS NOT NULL) AS tocada
    FROM tareas t JOIN ordenes o ON o.id = t.orden_id WHERE o.proyecto_id = $1 ORDER BY o.codigo, t.orden_en_of, t.id`, [id]);
  const algo = await conAlgo(c, 'tareas', tareas.map((t) => t.id)); for (const t of tareas) t.tocada = t.tocada || algo.has(t.id);
  return { partidas, ots, tareas };
}

// a dónde va cada OT del paquete, si nadie dice otra cosa
function proponer(nuevas, act, ordenPaquete) {
  const libres = new Set(act.ots.filter((o) => !gestion(o.titulo)).map((o) => o.id)); const out = {}; const partida = new Map(act.partidas.map((p) => [p.id, p]));
  const ya = new Map(act.ots.filter((o) => o.ref_externa).map((o) => [o.ref_externa, o]));
  for (const n of nuevas) { const o = ya.get(n.ref); if (o) { out[n.ref] = { partida_id: o.partida_id, orden_id: o.id }; libres.delete(o.id); } }
  const punt = (n, o) => { const a = fasesDe(n.titulo); const b = fasesDe(o.titulo); const p = fasesDe(partida.get(o.partida_id)?.nombre); return [...a].reduce((s, k) => s + (b.has(k) ? 3 : 0) + (p.has(k) ? 1 : 0), 0) + (a.has('diseno') && o.id === ordenPaquete ? 5 : 0) - (a.has('montaje') && b.has('taller') ? 2 : 0); };
  // el diseño elige primero (se queda la OT del paquete); luego, por orden
  for (const n of [...nuevas].filter((x) => !out[x.ref]).sort((a, b) => fasesDe(b.titulo).has('diseno') - fasesDe(a.titulo).has('diseno'))) {
    const xs = act.ots.filter((o) => o.partida_id).map((o) => [punt(n, o), o]).filter(([k]) => k > 0).sort((a, b) => b[0] - a[0]); const mejor = xs.find(([, o]) => libres.has(o.id))?.[1];
    if (mejor) { libres.delete(mejor.id); out[n.ref] = { partida_id: mejor.partida_id, orden_id: mejor.id }; } else out[n.ref] = { partida_id: xs[0]?.[1].partida_id || act.partidas[0]?.id || null, orden_id: null };
  }
  return out;
}

async function pasar({ paqueteId, usuario, simular, destinos = {}, resoluciones = {}, material = true }) {
  const imp = require('./importar'); const { validarEsquema, erroresEsquema, erroresSemanticos, aplanar } = imp._interno;
  const { rows: [k] } = await query(`SELECT k.*, p.codigo AS pcod, p.estado AS pestado FROM paquetes k JOIN proyectos p ON p.id = k.proyecto_id WHERE k.id = $1`, [paqueteId]);
  if (!k) throw fallo(404, 'Ese paquete no existe'); if (!k.tecnico) throw fallo(409, 'Este paquete no trae proyecto.json'); if (k.estado === 'sustituido') throw fallo(409, 'Hay una revisión posterior');
  if (k.pestado === 'cerrado') throw fallo(409, `El proyecto ${k.pcod} está cerrado: reábrelo`);
  const base = { ok: false, simulado: !!simular }; const T = k.tecnico;
  if (!validarEsquema(T)) return { ...base, errores: erroresEsquema(validarEsquema.errors) };
  const sem = erroresSemanticos(aplanar(T.proyecto)); if (sem.length) return { ...base, errores: sem.slice(0, 50) };
  const nuevas = T.proyecto.partidas.flatMap((p) => p.ots.map((o) => ({ ref: o.ref_externa, titulo: o.titulo, partida: p.nombre, horas: o.tareas.reduce((s, t) => s + t.horas * (t.operarios ?? 1), 0), tareas: o.tareas.length, d: o })));

  const c = await pool.connect();
  try {
    await c.query('BEGIN'); await c.query('SELECT pg_advisory_xact_lock(360360)');
    const { rows: [pr] } = await c.query('SELECT * FROM proyectos WHERE id = $1 FOR UPDATE', [k.proyecto_id]); const act = await delProyecto(c, pr.id);
    if (!act.partidas.length) throw fallo(409, 'El proyecto no tiene partidas');
    const { rows: ajenas } = await c.query('SELECT 1 FROM ordenes WHERE ref_externa = ANY($1) AND proyecto_id <> $2 LIMIT 1', [nuevas.map((n) => n.ref), pr.id]);
    if (ajenas.length) throw fallo(409, 'Estas tareas ya están en otro proyecto: se importó allí antes');
    const dest = proponer(nuevas, act, k.orden_id);
    for (const n of nuevas) {
      const d = destinos[n.ref]; if (!d) continue; const pa = act.partidas.find((p) => p.id === Number(d.partida_id)); if (!pa) throw fallo(400, 'Esa partida no es de este proyecto');
      const o = d.orden_id ? act.ots.find((x) => x.id === Number(d.orden_id) && !gestion(x.titulo)) : null; if (d.orden_id && !o) throw fallo(400, 'Esa OT no es de este proyecto'); dest[n.ref] = { partida_id: pa.id, orden_id: o?.id || null };
    }
    const usadas = Object.values(dest).map((d) => d.orden_id).filter(Boolean); if (new Set(usadas).size !== usadas.length) throw fallo(400, 'Dos fases no pueden ir a la misma OT');

    /* 1 · qué se queda y qué se quita */
    const refs = new Set(nuevas.flatMap((n) => n.d.tareas.map((t) => t.ref_externa))); const ges = new Set(act.ots.filter((o) => gestion(o.titulo)).map((o) => o.id));
    const quedan = act.tareas.filter((t) => !refs.has(t.ref_externa) && (t.tocada || ges.has(t.orden_id))); const fuera = act.tareas.filter((t) => !refs.has(t.ref_externa) && !t.tocada && !ges.has(t.orden_id));
    const { rows: mats } = await c.query('SELECT e.id, e.descripcion, e.ref_externa, (e.stock IS NOT NULL OR e.compra IS NOT NULL OR e.pedido_compra_id IS NOT NULL OR e.solicitud_id IS NOT NULL) AS tocado FROM partida_escandallo e JOIN partidas p ON p.id = e.partida_id WHERE p.proyecto_id = $1 AND NOT COALESCE(e.baja_presupuesto, FALSE)', [pr.id]);
    const algoM = await conAlgo(c, 'partida_escandallo', mats.map((m) => m.id)); // y el que usa una tarea que se queda
    for (const x of (await c.query('SELECT escandallo_id AS id FROM tarea_material WHERE tarea_id = ANY($1)', [quedan.map((t) => t.id)])).rows) algoM.add(x.id); for (const m of mats) m.tocado = m.tocado || algoM.has(m.id);
    const refsM = new Set(T.proyecto.partidas.flatMap((p) => (p.materiales || []).map((m) => m.ref_externa))); const matFuera = material ? mats.filter((m) => !m.tocado && !refsM.has(m.ref_externa)) : []; const matQuedan = mats.filter((m) => !matFuera.includes(m) && !refsM.has(m.ref_externa));
    if (fuera.length) await c.query('DELETE FROM tareas WHERE id = ANY($1)', [fuera.map((t) => t.id)]);
    if (matFuera.length) await c.query('DELETE FROM partida_escandallo WHERE id = ANY($1)', [matFuera.map((m) => m.id)]);

    /* 2 · esconder lo que se queda (sin ref, el importador no lo ve) y preparar las OT que se reutilizan */
    const guardar = { tareas: quedan, ordenes: act.ots.filter((o) => !usadas.includes(o.id)), partida_escandallo: matQuedan, partidas: act.partidas };
    for (const [t, xs] of Object.entries(guardar)) await c.query(`UPDATE ${t} SET ref_externa = NULL WHERE id = ANY($1)`, [xs.map((x) => x.id)]);
    for (const n of nuevas) if (dest[n.ref].orden_id) await c.query('UPDATE ordenes SET ref_externa = $2 WHERE id = $1', [dest[n.ref].orden_id, n.ref]);
    const refP = `paquete:${pr.id}`; const refPa = (id) => `paquete:${pr.id}/${id}`; await c.query('UPDATE proyectos SET ref_externa = $2 WHERE id = $1', [pr.id, refP]);
    for (const p of act.partidas) await c.query('UPDATE partidas SET ref_externa = $2 WHERE id = $1', [p.id, refPa(p.id)]);
    const { rows: conds } = await c.query('SELECT texto FROM proyecto_condiciones WHERE proyecto_id = $1 ORDER BY orden, id', [pr.id]);

    /* 3 · el mismo archivo, colocado en las partidas del proyecto; cada material, en la partida de la primera OT que lo gasta */
    const todosM = T.proyecto.partidas.flatMap((p) => (p.materiales || [])); const dondeM = new Map(); for (const n of nuevas) for (const t of n.d.tareas) for (const m of t.materiales || []) if (!dondeM.has(m.ref)) dondeM.set(m.ref, dest[n.ref].partida_id);
    const porDefecto = dest[nuevas.find((n) => fasesDe(n.titulo).has('taller'))?.ref || nuevas[0].ref].partida_id;
    const ot = (n) => { const o = act.ots.find((x) => x.id === dest[n.ref].orden_id); return { ...n.d, codigo: undefined, ...(o ? { titulo: o.titulo, descripcion: o.descripcion || n.d.descripcion, fecha_entrega: o.fecha_entrega || n.d.fecha_entrega, prioridad: ({ 1: 'urgente', 2: 'alta', 3: 'normal', 4: 'baja' })[o.prioridad] || 'normal' } : {}) }; };
    const archivo = JSON.parse(JSON.stringify({ formato: T.formato, origen: { sistema: 'paquete', version: k.rev_txt }, proyecto: { ref_externa: refP, nombre: pr.nombre, cliente: pr.cliente || undefined, obra: pr.obra || undefined, notas: pr.notas || undefined, extra: pr.extra || undefined, condiciones: conds.map((x) => x.texto),
      partidas: act.partidas.map((p) => ({ ref_externa: refPa(p.id), codigo: p.codigo || undefined, nombre: p.nombre, materiales: material ? todosM.filter((m) => (dondeM.get(m.ref_externa) || porDefecto) === p.id) : [], ots: nuevas.filter((n) => dest[n.ref].partida_id === p.id).map(ot) })) } }));
    if (!material) for (const p of archivo.proyecto.partidas) for (const o of p.ots) for (const t of o.tareas) delete t.materiales;
    const { avisar = [], ...inf } = await imp.importar(c, archivo, resoluciones, usuario, !!simular);
    if (inf.errores?.length) { await c.query('ROLLBACK'); return { ...base, ...inf }; }

    /* 4 · devolver lo que se había escondido, y las partidas como estaban */
    await c.query('UPDATE proyectos SET ref_externa = $2, extra = $3 WHERE id = $1', [pr.id, pr.ref_externa, pr.extra ? JSON.stringify(pr.extra) : null]);
    for (const p of act.partidas) await c.query('UPDATE partidas SET ref_externa = $2, codigo = $3, nombre = $4, orden = $5, extra = $6, pvp = $7, presupuesto = $8 WHERE id = $1', [p.id, p.ref_externa, p.codigo, p.nombre, p.orden, p.extra ? JSON.stringify(p.extra) : null, p.pvp, p.presupuesto ? JSON.stringify(p.presupuesto) : null]);
    for (const t of ['tareas', 'ordenes', 'partida_escandallo']) for (const x of guardar[t]) if (x.ref_externa) await c.query(`UPDATE ${t} SET ref_externa = $2 WHERE id = $1`, [x.id, x.ref_externa]);

    /* 5 · OT que se han quedado vacías: se quitan solo si de ellas no cuelga nada (planos, paquetes, capturas, costes…) */
    const otsFuera = []; const vacias = []; const libres = act.ots.filter((x) => !usadas.includes(x.id) && !ges.has(x.id) && !quedan.some((t) => t.orden_id === x.id)); const algoO = await conAlgo(c, 'ordenes', libres.map((o) => o.id));
    for (const o of libres) {
      if (algoO.has(o.id)) vacias.push(o); else { await c.query('DELETE FROM ordenes WHERE id = $1', [o.id]); otsFuera.push(o); }
    }
    const h = (xs) => Math.round(xs.filter((t) => !t.proveedor_id && !t.baja_presupuesto).reduce((s, t) => s + t.h * (t.ops ?? 1), 0) * 10) / 10; const desp = await delProyecto(c, pr.id); const conOT = new Set(desp.ots.map((o) => o.partida_id));
    const lin = (t) => ({ codigo: t.codigo, nombre: t.nombre, horas: t.h * (t.ops ?? 1), externo: !!t.proveedor_id });
    const paso = { proyecto: { id: pr.id, codigo: pr.codigo, nombre: pr.alias || pr.nombre }, rev: k.rev_txt, material: !!material, destinos: dest, fases: nuevas.map(({ d: _d, ...n }) => n), partidas: act.partidas.map((p) => ({ id: p.id, codigo: p.codigo, nombre: p.nombre })),
      ots: act.ots.filter((o) => !ges.has(o.id)).map((o) => ({ id: o.id, partida_id: o.partida_id, codigo: o.codigo, titulo: o.titulo })), quitar: fuera.map(lin), quedan: quedan.map(lin), ots_quitar: otsFuera.map((o) => `${o.codigo} ${o.titulo}`), ots_vacias: vacias.map((o) => `${o.codigo} ${o.titulo}`),
      material_quitar: matFuera.map((m) => m.descripcion), material_queda: matQuedan.map((m) => m.descripcion), horas_antes: h(act.tareas), horas_despues: h(desp.tareas), sin_ot: act.partidas.filter((p) => !conOT.has(p.id)).map((p) => p.nombre) };
    // las condiciones del archivo no se pasan: ya están como pendientes del paquete
    if (simular) await c.query('ROLLBACK'); else { await c.query('UPDATE paquetes SET datos_en = now(), datos_por = $2 WHERE id = $1', [k.id, usuario.id]); await c.query('COMMIT'); avisar.forEach((f) => f()); }
    return { ...base, ...inf, ok: true, paso };
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}

const MIGRACIONES = ['ALTER TABLE paquetes ADD COLUMN IF NOT EXISTS datos_en TIMESTAMPTZ, ADD COLUMN IF NOT EXISTS datos_por INT REFERENCES usuarios(id) ON DELETE SET NULL'];
function montar(app, asyncH) {
  app.post('/api/paquetes/:id/datos', auth.permiso('proyectos'), asyncH(async (req, res) => {
    const b = req.body || {}; const o = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
    res.json(await pasar({ paqueteId: Number(req.params.id) || 0, usuario: req.usuario, simular: ['1', 'true'].includes(String(req.query.simular)), destinos: o(b.destinos), resoluciones: o(b.resoluciones), material: b.material !== false }));
  }));
}
module.exports = { montar, pasar, proponer, fasesDe, MIGRACIONES };
