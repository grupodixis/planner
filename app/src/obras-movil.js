// 🏗 Obras y sus OT en el móvil (encargado de su área, Operaciones, Técnico):
//  · GET /api/movil/obras: proyectos con OTs abiertas y, por OT, en qué está (hecha, en curso, sin asignar, espera material)
//    y si la entrega va justa.
//  · GET /api/movil/ot/:id: las tareas en orden (quién y cuándo), el material con su estado y sus incidencias,
//    los planos y las medidas de obra (capturas «📐 Medidas de obra» de esa OT).
//  · POST /api/movil/incidencias/:id/resolver: el Técnico (o Logística/Compras/Operaciones) resuelve una incidencia de material.
const { query, tx } = require('./db');
const auth = require('./auth');
const archivos = require('./archivos');

const fallo = (status, msg) => Object.assign(new Error(msg), { status });
const hoyMadrid = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
const sumarDias = (f, n) => { const d = new Date(`${f}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const r2 = (x) => Math.round(x * 100) / 100;

const puedeVer = (u) => ['ver_obras', 'proyectos', 'planificar', 'asignar_equipo'].some((k) => auth.tiene(u, k));
const puedeResolver = (u) => ['escandallo', 'logistica', 'compras', 'planificar'].some((k) => auth.tiene(u, k));
// el encargado ve lo de su área; los demás, todo
async function lineasDe(u) {
  if (auth.tiene(u, 'planificar') || auth.tiene(u, 'proyectos')) return null;
  if (auth.tiene(u, 'asignar_equipo')) { const a = await require('./equipo').ambito(u); return { L: a.lineas, P: a.proyectos || [] }; }
  return null;   // Técnico («ver_obras»): todo, sin tocar
}
const ABIERTA = `estado IN ('abierta','en_curso','esperando')`;

async function obras(u, { ligero = false } = {}) {
  const amb = await lineasDe(u);
  const L = amb ? amb.L : null; const misP = amb ? amb.P : [];
  const hoy = hoyMadrid();
  const { rows } = await query(
    `SELECT o.id, o.codigo, o.titulo, o.color, o.fecha_entrega::text AS entrega, o.proyecto_id, o.prioridad,
            p.codigo AS proyecto, COALESCE(NULLIF(p.alias, ''), p.nombre) AS alias, COALESCE(p.cliente, '') AS cliente,
            COALESCE(ob.localidad, ob.nombre) AS lugar,
            count(t.id)::int AS tareas, count(t.id) FILTER (WHERE t.estado = 'hecha')::int AS hechas,
            COALESCE(sum(t.duracion_h) FILTER (WHERE t.estado <> 'hecha' AND t.proveedor_id IS NULL), 0)::float AS horas_abiertas,
            COALESCE(sum(GREATEST(t.duracion_h - COALESCE((SELECT sum(x.duracion_h) FROM tramos x WHERE x.tarea_id = t.id), 0), 0))
                       FILTER (WHERE t.estado <> 'hecha' AND t.proveedor_id IS NULL), 0)::float AS sin_planificar,
            (SELECT max(x.fecha)::text FROM tramos x JOIN tareas tt ON tt.id = x.tarea_id WHERE tt.orden_id = o.id) AS ultimo_dia,
            EXISTS (SELECT 1 FROM tramos x JOIN tareas tt ON tt.id = x.tarea_id WHERE tt.orden_id = o.id) AS empezada,
            bool_or(l.tipo = 'obra') AS en_obra, bool_or(l.tipo IS DISTINCT FROM 'obra' AND t.proveedor_id IS NULL) AS en_taller,
            count(t.id) FILTER (WHERE t.proveedor_id IS NOT NULL AND t.estado <> 'hecha')::int AS externas,
            (SELECT count(*)::int FROM gestion_incidencias gi JOIN tarea_material tm ON tm.escandallo_id = gi.escandallo_id JOIN tareas tt ON tt.id = tm.tarea_id
              WHERE tt.orden_id = o.id AND gi.${ABIERTA}) AS incidencias
       FROM ordenes o JOIN proyectos p ON p.id = o.proyecto_id AND p.estado = 'activo'
       LEFT JOIN obras ob ON ob.id = p.obra_id
       JOIN tareas t ON t.orden_id = o.id AND NOT t.baja_presupuesto
       LEFT JOIN lineas l ON l.id = t.linea_id
      WHERE o.estado <> 'cerrada' AND NOT o.baja_presupuesto
        AND ($1::int[] IS NULL OR o.proyecto_id = ANY($2::int[]) OR EXISTS (SELECT 1 FROM tareas t2 WHERE t2.orden_id = o.id AND t2.linea_id = ANY($1)))
      GROUP BY o.id, p.id, ob.id
      ORDER BY o.fecha_entrega NULLS LAST, o.codigo`, [L, misP]);
  const limite = sumarDias(hoy, 4);
  const porP = new Map();
  for (const o of rows) {
    o.estado = o.tareas && o.hechas === o.tareas ? 'hecha' : o.incidencias ? 'espera' : o.sin_planificar > 0 ? 'sin' : o.empezada ? 'curso' : 'nada';
    o.riesgo = o.estado !== 'hecha' && !!o.entrega && ((o.ultimo_dia && o.ultimo_dia > o.entrega) || (o.sin_planificar > 0 && o.entrega <= limite) || o.entrega < hoy);
    if (!porP.has(o.proyecto_id)) porP.set(o.proyecto_id, { id: o.proyecto_id, codigo: o.proyecto, alias: o.alias, cliente: o.cliente, lugar: o.lugar, ots: [] });
    porP.get(o.proyecto_id).ots.push(o);
  }
  const lista = [...porP.values()].map((p) => {
    const abiertas = p.ots.filter((o) => o.estado !== 'hecha');
    const entregas = abiertas.map((o) => o.entrega).filter(Boolean).sort();
    return { ...p, entrega: entregas[0] || null, riesgo: p.ots.some((o) => o.riesgo), en_obra: p.ots.some((o) => o.en_obra), en_taller: p.ots.some((o) => o.en_taller),
      sin_planificar: r2(p.ots.reduce((s, o) => s + o.sin_planificar, 0)), horas_abiertas: r2(p.ots.reduce((s, o) => s + o.horas_abiertas, 0)),
      incidencias: p.ots.reduce((s, o) => s + o.incidencias, 0) };
  });
  // ⭐ por prioridad (calculada + ajuste manual); dentro, las OT por la suya
  const P = require('./prioridad');
  const pm = await P.calcular(lista.map((p) => p.id), { conImporte: auth.tiene(u, 'costes') }).catch(() => new Map());
  for (const p of lista) {
    const x = pm.get(p.id);
    p.prio = x ? { nivel: x.nivel, icono: x.icono, nombre: x.nombre, motivos: x.motivos, texto: x.texto, orden: x.orden, ajuste: x.ajuste, marcas: x.marcas, calculado: x.calculado } : null;
    p.ots.sort((a, b) => (P.ordenOT(x, b.prioridad) - P.ordenOT(x, a.prioridad)) || String(a.entrega || '9999').localeCompare(String(b.entrega || '9999')));
  }
  // lo que antes estaba en «Estado de los proyectos» (el freno) y en «Dónde está cada cosa» (lo que está fuera)
  const [est, fuera] = ligero ? [{ proyectos: [] }, []] : await Promise.all([
    require('./estado-proyectos').calcular(u).catch(() => ({ proyectos: [] })),
    require('./supervision').donde().catch(() => []),
  ]);
  const frenos = new Map((est.proyectos || []).map((p) => [p.id, p.freno ? { texto: p.freno.texto, quien: p.freno.quien || null } : null]));
  const porOT = new Map(fuera.map((x) => [x.id, x]));
  for (const p of lista) {
    p.freno = frenos.get(p.id) || null;
    p.fuera = p.ots.map((o) => porOT.get(o.id)).filter(Boolean).map((x) => ({ ot: x.codigo, texto: x.situacion?.texto || '', retraso: !!x.situacion?.retraso }));
  }
  lista.sort((a, b) => ((b.prio?.orden ?? -1) - (a.prio?.orden ?? -1)) || (b.riesgo - a.riesgo) || String(a.entrega || '9999').localeCompare(String(b.entrega || '9999')));
  return { hoy, obras: lista, todas: L === null, puede_ajustar: P.puedeAjustar(u) };
}

async function ot(u, id) {
  const amb = await lineasDe(u);
  const L = amb ? amb.L : null;
  const { rows: [o] } = await query(
    `SELECT o.id, o.codigo, o.titulo, o.color, o.fecha_entrega::text AS entrega, o.descripcion, o.proyecto_id,
            p.codigo AS proyecto, COALESCE(NULLIF(p.alias, ''), p.nombre) AS alias,
            COALESCE(ob.direccion || COALESCE(', ' || ob.localidad, ''), p.obra) AS direccion
       FROM ordenes o LEFT JOIN proyectos p ON p.id = o.proyecto_id LEFT JOIN obras ob ON ob.id = p.obra_id WHERE o.id = $1`, [id]);
  if (!o) throw fallo(404, 'Esa OT ya no existe');
  const { rows: tareas } = await query(
    `SELECT t.id, t.codigo, t.nombre, t.estado, t.duracion_h::float AS duracion_h, t.linea_id, l.nombre AS area, l.tipo AS area_tipo,
            pv.nombre AS externo, t.ext_estado, t.ext_fin_prevista::text AS ext_fin, t.ext_avance,
            COALESCE((SELECT sum(x.duracion_h) FROM tramos x WHERE x.tarea_id = t.id), 0)::float AS planificadas_h,
            COALESCE((SELECT json_agg(json_build_object('id', x.id, 'fecha', x.fecha::text, 'hora_inicio', x.hora_inicio::float, 'duracion_h', x.duracion_h::float, 'cierre', x.cierre,
                        'personas', (SELECT COALESCE(json_agg(r.nombre ORDER BY r.nombre), '[]') FROM tramo_asignaciones a JOIN recursos r ON r.id = a.recurso_id AND r.tipo = 'operario' WHERE a.tramo_id = x.id),
                        'maquinas', (SELECT COALESCE(json_agg(r.nombre ORDER BY r.nombre), '[]') FROM tramo_asignaciones a JOIN recursos r ON r.id = a.recurso_id AND r.tipo = 'maquina' WHERE a.tramo_id = x.id))
                        ORDER BY x.fecha, x.hora_inicio) FROM tramos x WHERE x.tarea_id = t.id), '[]') AS tramos,
            COALESCE((SELECT json_agg(h.descripcion ORDER BY h.id) FROM tarea_herramienta h WHERE h.tarea_id = t.id), '[]') AS herramientas
       FROM tareas t LEFT JOIN lineas l ON l.id = t.linea_id LEFT JOIN proveedores pv ON pv.id = t.proveedor_id
      WHERE t.orden_id = $1 AND NOT t.baja_presupuesto ORDER BY t.orden_en_of, t.id`, [id]);
  const listo = await require('./listo').deTareas(tareas.map((t) => t.id)).catch((e) => { console.warn('listo', e.message); return new Map(); });
  for (const t of tareas) {
    t.listo = listo.get(t.id) || null;
    t.pendientes_h = r2(Math.max(0, t.duracion_h - t.planificadas_h));
    t.mio = L === null || L.includes(t.linea_id) || (amb?.P || []).includes(o.proyecto_id);
  }
  const { rows: material } = await query(
    `SELECT e.id, e.descripcion, e.unidad, sum(tm.cantidad)::float AS cantidad, e.stock::float AS stock, e.compra, e.fecha_prevista::text AS llega,
            e.recibido_en, e.num_pedido, string_agg(DISTINCT t.codigo, ', ') AS tareas,
            COALESCE((SELECT json_agg(json_build_object('id', gi.id, 'codigo', gi.codigo, 'texto', COALESCE(gi.texto, gi.titulo), 'creado', gi.creado, 'por', us.nombre) ORDER BY gi.creado)
                        FROM gestion_incidencias gi LEFT JOIN usuarios us ON us.id = gi.creado_por WHERE gi.escandallo_id = e.id AND gi.${ABIERTA}), '[]') AS incidencias
       FROM tarea_material tm JOIN partida_escandallo e ON e.id = tm.escandallo_id JOIN tareas t ON t.id = tm.tarea_id
      WHERE t.orden_id = $1 GROUP BY e.id ORDER BY min(t.orden_en_of), e.orden, e.id`, [id]);
  for (const m of material) {
    m.estado = m.incidencias.length ? 'incidencia' : m.recibido_en ? 'recibido' : m.stock != null && m.stock >= m.cantidad ? 'stock' : m.compra === 'pedido' ? 'pedido' : m.stock != null ? 'falta' : 'revisar';
  }
  const { rows: medidas } = await query(
    `SELECT c.id, c.texto, c.creado, u.nombre AS autor FROM capturas c LEFT JOIN usuarios u ON u.id = c.usuario_id
      WHERE c.orden_id = $1 AND c.categoria = 'medidas' ORDER BY c.creado DESC LIMIT 20`, [id]);
  const adj = await archivos.de('captura', medidas.map((m) => m.id));
  for (const m of medidas) m.archivos = adj.get(m.id) || [];
  const abiertas = tareas.filter((t) => t.estado !== 'hecha');
  const ultimo = tareas.flatMap((t) => t.tramos.map((x) => x.fecha)).sort().at(-1) || null;
  const sinPlan = abiertas.filter((t) => !t.externo && t.pendientes_h > 0);
  let riesgo = null;
  if (o.entrega && abiertas.length) {
    if (ultimo && ultimo > o.entrega) riesgo = `Lo planificado acaba el ${ultimo.slice(8, 10)}/${ultimo.slice(5, 7)}, después de la entrega.`;
    else if (sinPlan.length) riesgo = `${sinPlan.length === 1 ? `La ${sinPlan[0].codigo || sinPlan[0].nombre} no tiene` : `${sinPlan.length} tareas no tienen`} día todavía: sin planificar, la entrega no está asegurada.`;
  }
  return { ot: o, tareas, material, medidas, riesgo, puede_resolver: puedeResolver(u), puede_asignar: require('./equipo').puedeEquipo(u) };
}

function montar(app, asyncH) {
  const exige = (req, res, next) => (puedeVer(req.usuario) ? next() : res.status(403).json({ error: 'No tienes acceso' }));
  app.get('/api/movil/obras', exige, asyncH(async (req, res) => res.json(await obras(req.usuario))));
  app.get('/api/movil/obras/resumen', exige, asyncH(async (req, res) => {
    const d = await obras(req.usuario, { ligero: true });
    const ots = d.obras.flatMap((p) => p.ots);
    res.json({ obras: d.obras.length, riesgo: ots.filter((o) => o.riesgo).length, riesgo_txt: ots.filter((o) => o.riesgo).slice(0, 3).map((o) => `${o.alias} · ${o.codigo}`).join(' · '),
      incidencias: ots.reduce((s, o) => s + o.incidencias, 0) });
  }));
  app.get('/api/movil/ot/:id', exige, asyncH(async (req, res) => res.json(await ot(req.usuario, Number(req.params.id)))));
  app.post('/api/movil/incidencias/:id/resolver', asyncH(async (req, res) => {
    if (!puedeResolver(req.usuario)) throw fallo(403, 'No puedes resolver incidencias de material');
    const nota = String(req.body?.nota || '').trim().slice(0, 500);
    if (!nota) throw fallo(400, 'Escribe cómo se ha resuelto');
    const r = await tx((c) => require('./incidencias').resolverAuto(c, 'id = $1', [Number(req.params.id)], `Resuelta desde el móvil: ${nota}`, req.usuario));
    if (!r.length) throw fallo(409, 'Esa incidencia ya no está abierta');
    res.json({ ok: true });
  }));
}
module.exports = { montar };
