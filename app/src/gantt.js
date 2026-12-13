// Gantt (Planificación › Gantt): plan por semanas de Proyecto › OT › tareas, a partir de lo planificado en el cuadrante.
//  · Cada tarea: sus tramos juntados en tramos de días seguidos (segmentos), su clase (propia, taller externo, transporte,
//    subcontrata en obra) y si está hecha. Las de un taller externo sin tramos usan su fecha prevista.
//  · Cada OT: de su primer a su último día planificado, avance, entrega y riesgo:
//      hecha · no_llega (termina después de la entrega) · faltan (horas sin planificar con la entrega en ≤ 21 días)
//      · justo (≤ 2 días laborables de margen) · sin_planificar · a_tiempo · sin_entrega
//  · Carga por semana: oficios (horas-persona / capacidad de sus operarios según su turno, sin festivos ni ausencias de
//    día entero), áreas (horas de reloj / jornada × días), talleres externos (días con trabajo) y subcontratas (horas-persona).
const { query } = require('./db');
const { jornada } = require('./config');
const avance = require('./avance');

const fechaOk = (v) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
const hoyMadrid = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
const masDias = (f, n) => new Date(Date.parse(`${f}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const lunes = (f) => { const d = new Date(`${f}T12:00:00Z`); return masDias(f, -((d.getUTCDay() + 6) % 7)); };
const finde = (f) => [0, 6].includes(new Date(`${f}T12:00:00Z`).getUTCDay());

// Días seguidos → segmentos (un fin de semana o festivo en medio no corta)
function segmentos(fechas, libres) {
  const fs = [...new Set(fechas)].sort();
  const out = [];
  for (const f of fs) {
    const u = out[out.length - 1];
    if (u) {
      let g = masDias(u[1], 1);
      while (g < f && (finde(g) || libres.has(g))) g = masDias(g, 1);
      if (g >= f) { u[1] = f; continue; }
    }
    out.push([f, f]);
  }
  return out;
}
// a cada segmento [desde, hasta] le añade la hora a la que empieza el primer día y a la que acaba el último
function conHoras(segs, xs) {
  return segs.map(([a, b]) => {
    const ia = xs.filter((x) => x.fecha === a).map((x) => x.hi);
    const fb = xs.filter((x) => x.fecha === b).map((x) => x.hi + x.h);
    return [a, b, ia.length ? Math.min(...ia) : null, fb.length ? Math.max(...fb) : null];
  });
}
function laborablesEntre(a, b, libres) { // días laborables de a (excl.) a b (incl.); negativo si b < a
  if (a === b) return 0;
  const sig = b > a ? 1 : -1; let n = 0; let f = a;
  while (f !== b) { f = masDias(f, sig); if (!finde(f) && !libres.has(f)) n += sig; }
  return n;
}

// OTs (con sus tareas, segmentos, avance y riesgo): todas las activas, o las de un proyecto
async function datosOTs({ cerradas = false, proyectoId = null, desde, hasta, hoy = hoyMadrid() }) {
  const { rows: fest } = await query('SELECT fecha::text AS f FROM festivos WHERE fecha BETWEEN $1 AND $2', [masDias(desde, -400), masDias(hasta, 400)]);
  const libres = new Set(fest.map((x) => x.f));

  const { rows: ots } = await query(
    `SELECT o.id, o.codigo, o.titulo, o.prioridad, o.estado, o.color, o.fecha_entrega::text AS entrega, o.proyecto_id,
            p.codigo AS p_codigo, p.nombre AS p_nombre, p.alias AS p_alias, p.cliente, p.cliente_id, p.obra_id, ob.nombre AS obra, p.estado AS p_estado,
            (SELECT count(*)::int FROM planificaciones pl WHERE pl.orden_id = o.id OR o.id = ANY(pl.ordenes)) AS planif_n,
            o.partida_id, (SELECT COALESCE(NULLIF(pa.codigo, '') || ' · ', '') || pa.nombre FROM partidas pa WHERE pa.id = o.partida_id) AS partida
       FROM ordenes o JOIN proyectos p ON p.id = o.proyecto_id LEFT JOIN obras ob ON ob.id = p.obra_id
      WHERE NOT COALESCE(o.baja_presupuesto, false) AND ($1 OR (o.estado <> 'cerrada' AND p.estado = 'activo'))
        AND ($2::int IS NULL OR p.id = $2)
      ORDER BY p.codigo, o.codigo`, [cerradas, proyectoId || null]);
  const otIds = ots.map((o) => o.id);
  const { rows: tareas } = otIds.length ? await query(
    `SELECT t.id, t.orden_id, t.codigo, t.nombre, t.estado, t.duracion_h::float AS duracion_h, t.operarios_req, t.proveedor_id, t.ext_en_obra, t.fijada,
            t.ext_fin_prevista::text AS ext_fin, t.ext_estado, pv.nombre AS proveedor, l.nombre AS area, l.tipo AS area_tipo, t.baja_presupuesto,
            (SELECT bool_or(lw.tipo = 'transporte') FROM lineas lw WHERE lw.id = t.linea_id) AS es_transporte, pv.transportista
       FROM tareas t LEFT JOIN proveedores pv ON pv.id = t.proveedor_id LEFT JOIN lineas l ON l.id = t.linea_id
      WHERE t.orden_id = ANY($1) AND NOT t.baja_presupuesto ORDER BY t.orden_id, t.orden_en_of NULLS LAST, t.id`, [otIds]) : { rows: [] };
  const { rows: tramos } = otIds.length ? await query(
    `SELECT x.tarea_id, x.fecha::text AS fecha, x.duracion_h::float AS h, x.hora_inicio::float AS hi FROM tramos x JOIN tareas t ON t.id = x.tarea_id WHERE t.orden_id = ANY($1)`, [otIds]) : { rows: [] };
  const porTarea = new Map();
  for (const x of tramos) { if (!porTarea.has(x.tarea_id)) porTarea.set(x.tarea_id, []); porTarea.get(x.tarea_id).push(x); }
  // gente asignada (de hoy en adelante) y si algún tramo tiene menos personas de las que pide la tarea
  const { rows: gente } = otIds.length ? await query(
    `SELECT x.tarea_id, x.id AS tramo_id, x.fecha::text AS fecha, GREATEST(COALESCE(t.operarios_req, 1), 1) AS pide,
            COALESCE(array_agg(r.nombre ORDER BY r.nombre) FILTER (WHERE r.id IS NOT NULL), '{}') AS nombres
       FROM tramos x JOIN tareas t ON t.id = x.tarea_id
       LEFT JOIN tramo_asignaciones a ON a.tramo_id = x.id LEFT JOIN recursos r ON r.id = a.recurso_id
      WHERE t.orden_id = ANY($1) AND x.fecha >= $2 AND t.proveedor_id IS NULL GROUP BY x.tarea_id, x.id, t.operarios_req`, [otIds, hoy]) : { rows: [] };
  const genteDe = new Map();
  for (const g of gente) {
    const e = genteDe.get(g.tarea_id) || { nombres: new Set(), falta: 0, pide: g.pide, dias: {} };
    for (const n of g.nombres) { e.nombres.add(n); (e.dias[n] ||= new Set()).add(g.fecha); }
    e.falta = Math.max(e.falta, g.pide - g.nombres.length);
    genteDe.set(g.tarea_id, e);
  }
  // 👷 choques: una persona en dos tramos que se pisan a la misma hora (su franja, o el tramo entero), de hoy en adelante
  const { rows: choques } = otIds.length ? await query(
    `WITH f AS (
       SELECT a.recurso_id, x.id AS tramo_id, x.tarea_id, x.fecha, COALESCE(a.desde, x.hora_inicio)::float AS i, COALESCE(a.hasta, x.hora_inicio + x.duracion_h)::float AS f
         FROM tramo_asignaciones a JOIN tramos x ON x.id = a.tramo_id JOIN recursos r ON r.id = a.recurso_id AND r.tipo = 'operario'
        WHERE x.fecha >= $2)
     SELECT f1.tarea_id, r.nombre, f1.fecha::text AS fecha, f1.i, f1.f, t2.codigo AS otra, t2.nombre AS otra_nombre, f2.i AS i2, f2.f AS f2
       FROM f f1 JOIN f f2 ON f2.recurso_id = f1.recurso_id AND f2.fecha = f1.fecha AND f2.tramo_id <> f1.tramo_id AND f1.i < f2.f AND f2.i < f1.f
       JOIN tareas t1 ON t1.id = f1.tarea_id JOIN tareas t2 ON t2.id = f2.tarea_id JOIN recursos r ON r.id = f1.recurso_id
      WHERE t1.orden_id = ANY($1) ORDER BY f1.fecha, f1.i`, [otIds, hoy]) : { rows: [] };
  const choquesDe = new Map();
  for (const c of choques) { if (!choquesDe.has(c.tarea_id)) choquesDe.set(c.tarea_id, []); choquesDe.get(c.tarea_id).push(c); }
  const av = await avance.resumen({ proyectoIds: [...new Set(ots.map((o) => o.proyecto_id))] }).catch(() => ({ ordenes: {} }));
  const rc = await require('./ruta-critica').calcular([...new Set(ots.map((o) => o.proyecto_id))]).catch(() => new Map());

  const tareasDe = new Map();
  for (const t of tareas) {
    const xs = porTarea.get(t.id) || [];
    const plan_h = xs.reduce((s, x) => s + x.h, 0);
    const clase = t.proveedor_id ? (t.ext_en_obra ? 'sub' : (t.transportista || t.es_transporte ? 'trp' : 'ext')) : 'propia';
    let segs = conHoras(segmentos(xs.map((x) => x.fecha), libres), xs);
    // taller externo sin tramos: su fecha prevista (lo que dice el taller)
    if (!segs.length && clase !== 'propia' && clase !== 'sub' && t.ext_fin) segs = [[t.ext_fin, t.ext_fin]];
    const externa = t.proveedor_id && !t.ext_en_obra;
    const falta_h = t.estado === 'hecha' || externa ? 0 : Math.max(0, Math.round((t.duracion_h - plan_h) * 10) / 10);
    const x = {
      id: t.id, codigo: t.codigo, nombre: t.nombre, estado: t.estado, clase, fijada: !!t.fijada, critica: !!rc.get(t.id)?.critica, holgura: rc.get(t.id)?.holgura ?? null, hecha: t.estado === 'hecha' || ['terminado', 'entregado'].includes(t.ext_estado),
      area: t.area, proveedor: t.proveedor, segmentos: segs, plan_h, falta_h, ext_fin: t.ext_fin, sin_plan: !segs.length && t.estado !== 'hecha',
      primera: xs.length ? xs.map((y) => y.fecha).sort()[0] : null, duracion_h: t.duracion_h,
      gente: genteDe.has(t.id) ? { nombres: [...genteDe.get(t.id).nombres], falta: genteDe.get(t.id).falta, pide: genteDe.get(t.id).pide,
        dias: Object.fromEntries(Object.entries(genteDe.get(t.id).dias).map(([n, s]) => [n, [...s].sort()])) } : null,
      choques: (choquesDe.get(t.id) || []).map((c) => ({ nombre: c.nombre, fecha: c.fecha, i: c.i, f: c.f, otra: c.otra, otra_nombre: c.otra_nombre, i2: c.i2, f2: c.f2 })),
    };
    if (!tareasDe.has(t.orden_id)) tareasDe.set(t.orden_id, []);
    tareasDe.get(t.orden_id).push(x);
  }

  const salida = [];
  for (const o of ots) {
    const ts = tareasDe.get(o.id) || [];
    const ini = ts.flatMap((t) => t.segmentos.map((s) => s[0])).sort()[0] || null;
    const fin = ts.flatMap((t) => t.segmentos.map((s) => s[1])).sort().pop() || null;
    const falta_h = Math.round(ts.reduce((s, t) => s + t.falta_h, 0) * 10) / 10;
    const sinPlan = ts.filter((t) => t.sin_plan && !t.hecha);
    const hecha = o.estado === 'cerrada' || (ts.length && ts.every((t) => t.hecha));
    let riesgo; let txt;
    if (hecha) { riesgo = 'hecha'; txt = '✔ hecha'; }
    else if (o.entrega && o.entrega < hoy) { riesgo = 'no_llega'; txt = `retrasada: la entrega era el ${o.entrega.slice(8, 10)}/${o.entrega.slice(5, 7)}${falta_h ? ` · faltan ${falta_h} h` : ''}`; }
    else if (!ini) { riesgo = 'sin_planificar'; txt = `sin planificar${falta_h ? ` (${falta_h} h)` : ''}`; }
    else if (o.entrega && fin > o.entrega) { riesgo = 'no_llega'; txt = `no llega: termina ${fin.slice(8, 10)}/${fin.slice(5, 7)}${falta_h ? ` y faltan ${falta_h} h` : ''}`; }
    else if (o.entrega && (falta_h > 0 || sinPlan.length) && laborablesEntre(hoy, o.entrega, libres) <= 15) { riesgo = 'faltan'; txt = falta_h ? `faltan ${falta_h} h por planificar` : `${sinPlan.length} tarea(s) sin planificar`; }
    else if (o.entrega && laborablesEntre(fin, o.entrega, libres) <= 2) { const m = laborablesEntre(fin, o.entrega, libres); riesgo = 'justo'; txt = m <= 0 ? 'justo: termina el día de entrega' : `justo: ${m} día${m > 1 ? 's' : ''} de margen`; }
    else if (!o.entrega) { riesgo = 'sin_entrega'; txt = falta_h ? `sin fecha de entrega · faltan ${falta_h} h` : 'sin fecha de entrega'; }
    else { riesgo = 'a_tiempo'; txt = falta_h ? `a tiempo · faltan ${falta_h} h` : 'a tiempo'; }
    salida.push({
      id: o.id, codigo: o.codigo, titulo: o.titulo, prioridad: o.prioridad, color: o.color, entrega: o.entrega, estado: o.estado,
      proyecto: { id: o.proyecto_id, codigo: o.p_codigo, nombre: o.p_nombre, alias: o.p_alias, cliente: o.cliente, cliente_id: o.cliente_id, obra: o.obra, obra_id: o.obra_id, estado: o.p_estado },
      inicio: ini, fin, falta_h, riesgo, riesgo_txt: txt, planif_n: o.planif_n, partida_id: o.partida_id, partida: o.partida, avance: av.ordenes?.[o.id] || null, tareas: ts,
    });
  }

  // dependencias entre las tareas que salen (para las flechas)
  const ids = salida.flatMap((o) => o.tareas.map((t) => t.id));
  const { rows: deps } = ids.length ? await query(
    `SELECT depende_de_id AS de, tarea_id AS a, COALESCE(espera_h, 0)::float AS espera_h, nota FROM tarea_dependencias
      WHERE tarea_id = ANY($1) AND depende_de_id = ANY($1)`, [ids]) : { rows: [] };
  // ⭐ prioridad del proyecto (y de la OT dentro)
  const P = require('./prioridad');
  const pm = await P.calcular([...new Set(salida.map((o) => o.proyecto.id))]).catch(() => new Map());
  for (const o of salida) {
    const p = pm.get(o.proyecto.id);
    o.proyecto.prio = p ? { nivel: p.nivel, icono: p.icono, nombre: p.nombre, texto: p.texto, orden: p.orden } : null;
    o.prio_orden = P.ordenOT(p, o.prioridad);
  }
  return { salida, libres, deps };
}

function montar(app, asyncH) {
  app.get('/api/gantt', asyncH(async (req, res) => {
    const hoy = hoyMadrid();
    const desde = lunes(fechaOk(req.query.desde) || masDias(hoy, -7));
    const semanas = Math.min(Math.max(Number(req.query.semanas) || 6, 2), 30);
    const hasta = masDias(desde, semanas * 7 - 1);
    const cerradas = req.query.cerradas === '1';

    const { salida, libres, deps } = await datosOTs({ cerradas, desde, hasta, hoy });

    /* ---- carga por semana ---- */
    const weeks = Array.from({ length: semanas }, (_, i) => masDias(desde, i * 7));
    const semDe = (f) => weeks.findIndex((w) => f >= w && f <= masDias(w, 6));
    const labDe = (w) => Array.from({ length: 7 }, (_, i) => masDias(w, i)).filter((f) => !finde(f) && !libres.has(f));
    const { rows: tr } = await query(
      `SELECT x.id, x.fecha::text AS fecha, x.hora_inicio::float AS ini, x.duracion_h::float AS h, l.id AS linea_id, l.nombre AS area, l.tipo AS area_tipo,
              t.proveedor_id, t.ext_en_obra, t.operarios_req, pv.nombre AS proveedor, pv.transportista
         FROM tramos x JOIN tareas t ON t.id = x.tarea_id LEFT JOIN lineas l ON l.id = x.linea_id LEFT JOIN proveedores pv ON pv.id = t.proveedor_id
        WHERE x.fecha BETWEEN $1 AND $2`, [desde, hasta]);
    const { rows: asig } = await query(
      `SELECT a.tramo_id, r.id AS recurso_id, COALESCE(NULLIF(r.categoria, ''), 'Sin categoría') AS categoria,
              (COALESCE(a.hasta, x.hora_inicio + x.duracion_h) - COALESCE(a.desde, x.hora_inicio))::float AS h, x.fecha::text AS fecha
         FROM tramo_asignaciones a JOIN tramos x ON x.id = a.tramo_id JOIN recursos r ON r.id = a.recurso_id AND r.tipo = 'operario'
        WHERE x.fecha BETWEEN $1 AND $2`, [desde, hasta]);
    const { rows: ops } = await query(
      `SELECT r.id, COALESCE(NULLIF(r.categoria, ''), 'Sin categoría') AS categoria, tu.fin - tu.ini AS jornada
         FROM recursos r JOIN (${require('./horas-extra').SQL_TURNO}) tu ON tu.id = r.id
        WHERE r.tipo = 'operario' AND r.activo`);
    const { rows: aus } = await query(
      `SELECT recurso_id, desde::text AS desde, hasta::text AS hasta FROM ausencias WHERE hora_desde IS NULL AND desde <= $2 AND hasta >= $1`, [desde, hasta]);
    const ausente = (rid, f) => aus.some((a) => a.recurso_id === rid && f >= a.desde && f <= a.hasta);
    const fila = () => ({ h: Array(semanas).fill(0), cap: Array(semanas).fill(0) });
    const oficios = {}; const areas = {}; const talleres = {}; const subcs = {};
    for (const o of ops) {
      oficios[o.categoria] = oficios[o.categoria] || fila();
      weeks.forEach((w, i) => { for (const f of labDe(w)) if (!ausente(o.id, f)) oficios[o.categoria].cap[i] += Number(o.jornada) || 8; });
    }
    for (const a of asig) { const i = semDe(a.fecha); if (i < 0) continue; oficios[a.categoria] = oficios[a.categoria] || fila(); oficios[a.categoria].h[i] += a.h; }
    const jornadaArea = 8;
    const diasTaller = {};
    for (const x of tr) {
      const i = semDe(x.fecha); if (i < 0) continue;
      if (x.area_tipo === 'externo' || (x.proveedor_id && !x.ext_en_obra)) {
        const k = `${x.transportista ? '🚚' : '🏭'} ${x.proveedor || x.area || 'Taller externo'}`;
        talleres[k] = talleres[k] || { h: Array(semanas).fill(0), cap: null };
        const clave = `${k}|${x.fecha}`;
        if (!diasTaller[clave]) { diasTaller[clave] = 1; talleres[k].h[i] += 1; }
        continue;
      }
      if (x.proveedor_id && x.ext_en_obra) {
        const k = `🏗 ${x.proveedor || 'Subcontrata'}`;
        subcs[k] = subcs[k] || { h: Array(semanas).fill(0), cap: null };
        subcs[k].h[i] += x.h * (x.operarios_req || 1);
      }
      const k = x.area || 'Sin área';
      areas[k] = areas[k] || { h: Array(semanas).fill(0), cap: weeks.map((w) => labDe(w).length * jornadaArea), tipo: x.area_tipo };
      areas[k].h[i] += x.h;
    }
    const lista = (o, unidad) => Object.entries(o).map(([nombre, v]) => ({ nombre, unidad, ...v, h: v.h.map((n) => Math.round(n * 10) / 10) }))
      .filter((r) => r.h.some((n) => n > 0))
      .sort((a, b) => b.h.reduce((s, n) => s + n, 0) - a.h.reduce((s, n) => s + n, 0));
    res.json({
      desde, hasta, hoy, semanas: weeks, jornada: { inicio: jornada.inicio, fin: jornada.fin }, festivos: [...libres].filter((f) => f >= masDias(desde, -60) && f <= masDias(hasta, 400)),
      ots: salida, deps,
      carga: { oficios: lista(oficios, 'h-persona'), areas: lista(areas, 'h'), talleres: lista(talleres, 'días'), subcontratas: lista(subcs, 'h-persona') },
    });
  }));
}

module.exports = { montar, datosOTs, masDias, lunes, finde, hoyMadrid };
