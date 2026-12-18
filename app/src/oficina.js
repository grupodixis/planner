/* 🗂 Parte de oficina · lo que se ve del parte por actividad (src/reparto-actividad.js) y del log (src/actividad-log.js)
   · GET /api/oficina/dia?fecha=           parte del día de quien tiene parte por actividad (todos con «informes» o
                                           «planificar»; si no, solo el suyo)
   · GET /api/oficina/coste-vender         horas de preventa por presupuesto/lead (ganados, perdidos, abiertos)
   · GET /api/proyectos/:id/movimientos    gestión del proyecto por departamento + lo que se ha hecho (log)
   · GET /api/actividad/mia?fecha=         mi propio log del día
   Comercial antes de ganar («las dos», Pablo 16/12): las horas quedan en su presupuesto (coste de vender, centro
   Estructura · Comercial) y, cuando el presupuesto tiene proyecto, se ven también en la gestión de ese proyecto. */
const { query, tx } = require('./db');
const auth = require('./auth');
const partes = require('./partes');
const { NO_PRODUCTIVO } = partes;
const log = require('./actividad-log');
const { MODOS, OFICINA } = require('./reparto-actividad');

const fallo = (s, m) => Object.assign(new Error(m), { status: s });
const fechaOk = (v, def) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : def);
const hoy = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
const veTodo = (u) => auth.tiene(u, 'informes') || auth.tiene(u, 'planificar') || auth.tiene(u, 'usuarios');
const DEP = { comercial: 'Comercial', administracion: 'Administración', rrhh: 'RRHH', operaciones: 'Operaciones', tecnico: 'Oficina técnica y compras', compras: 'Oficina técnica y compras', logistica: 'Logística' };

let apuntarLinea = null;   // lo deja montar(): ＋ línea de horas en un parte (ver apuntar)
function montar(app, asyncH) {
  app.get('/api/oficina/dia', asyncH(async (req, res) => {
    const fecha = fechaOk(req.query.fecha, hoy());
    const todo = veTodo(req.usuario);
    if (!todo && !req.usuario.recurso_id) return res.json({ fecha, todo, personas: [] });
    const { rows: rec } = await query(`SELECT r.id, r.nombre, r.parte_auto, d.calculado_en, d.bloqueado, d.detalle
        FROM recursos r LEFT JOIN reparto_dias d ON d.recurso_id = r.id AND d.fecha = $1
       WHERE r.activo AND r.parte_auto IS NOT NULL ${todo ? '' : 'AND r.id = $2'} ORDER BY r.parte_auto, r.nombre`, todo ? [fecha] : [fecha, req.usuario.recurso_id]);
    const ids = rec.map((r) => r.id);
    const { rows: regs } = ids.length ? await query(
      `SELECT g.id, g.recurso_id, g.tramo_id, g.desde::float, g.hasta::float, g.horas::float, g.tipo, g.motivo, g.notas, g.auto,
              t.nombre AS tarea, o.codigo AS ot, o.titulo AS ot_titulo, p.id AS proyecto_id, COALESCE(p.alias, p.nombre) AS proyecto,
              cc.nombre AS centro, p2.codigo AS p2_codigo, p2.titulo AS p2_titulo, pv.codigo AS pv_codigo, pv.titulo AS pv_titulo
         FROM registros g LEFT JOIN tareas t ON t.id = g.tarea_id LEFT JOIN ordenes o ON o.id = t.orden_id LEFT JOIN proyectos p ON p.id = o.proyecto_id
         LEFT JOIN centros_coste cc ON cc.id = g.centro_id LEFT JOIN p2_presupuestos p2 ON p2.id = g.p2_id LEFT JOIN presupuestos pv ON pv.id = g.presupuesto_id
        WHERE g.recurso_id = ANY($1) AND g.fecha = $2 ORDER BY g.desde`, [ids, fecha]) : { rows: [] };
    const personas = rec.map((r) => {
      const lineas = regs.filter((g) => g.recurso_id === r.id).map((g) => {
        const clase = g.tarea ? 'proyecto' : g.motivo === 'preventa' ? 'preventa' : g.centro ? 'estructura' : 'otro';
        const donde = g.tarea ? `${g.proyecto || ''} › ${g.ot} · ${g.tarea}`
          : g.motivo === 'preventa' ? `Preventa · ${g.p2_codigo || g.pv_codigo || ''} ${g.p2_titulo || g.pv_titulo || ''}`.trim()
            : g.centro ? `${g.motivo && g.motivo !== 'gestion' ? `${NO_PRODUCTIVO[g.motivo] || g.motivo} · ` : ''}Estructura · ${g.centro}` : NO_PRODUCTIVO[g.motivo] || g.motivo || '';
        return { ...g, clase, donde, fijo: g.auto !== 'actividad' };
      });
      const total = lineas.reduce((a, g) => a + g.horas, 0);
      const est = lineas.filter((g) => g.clase === 'estructura').reduce((a, g) => a + g.horas, 0);
      const pro = lineas.filter((g) => g.clase === 'proyecto').reduce((a, g) => a + g.horas, 0);
      const pre = lineas.filter((g) => g.clase === 'preventa').reduce((a, g) => a + g.horas, 0);
      const mov = r.detalle?.movimientos;
      const estado = !r.calculado_en ? ['pendiente', 'Se reparte a partir de las 15:15']
        : r.bloqueado ? ['corregido', 'Corregido a mano']
          : mov === 0 ? ['aviso', 'Sin actividad en Planéalo']
            : total && est / total >= 0.8 && r.parte_auto !== 'rrhh' ? ['aviso', 'Casi todo a Estructura']
              : ['ok', 'Aceptado'];
      return { recurso_id: r.id, nombre: r.nombre, area: r.parte_auto, area_nombre: MODOS[r.parte_auto] || r.parte_auto, calculado_en: r.calculado_en,
        movimientos: mov ?? null, estado: estado[0], estado_texto: estado[1], total, proyectos: pro, preventa: pre, estructura: est, lineas };
    });
    res.json({ fecha, todo, personas });
  }));

  /* ✎ Corregir y ＋ Añadir en MI parte (o en el de cualquiera, con «planificar»): lo que se toca pasa a ser manual y el
     reparto ya no lo mueve. Destino: un proyecto (su OT «Gestión del proyecto», tarea de mi departamento), un
     presupuesto/lead (preventa) o Estructura. */
  async function destino(c, r, usuarioId, b) {
    const dep = OFICINA[r.parte_auto] || OFICINA.administracion;
    const MOT = ['reunion', 'medicion', 'desplazamiento', 'formacion', 'gestion', 'preventa'];
    // una OT concreta del proyecto (desde el Inbox: «✓ Hecho · apuntar horas»)
    if (num(b.orden_id)) {
      const { rows: [o] } = await c.query(`SELECT o.id, o.codigo, o.estado, p.estado AS p_estado FROM ordenes o LEFT JOIN proyectos p ON p.id = o.proyecto_id WHERE o.id = $1`, [num(b.orden_id)]);
      if (!o) throw fallo(404, 'OT no encontrada');
      if (o.estado !== 'abierta' || (o.p_estado && o.p_estado !== 'activo')) throw fallo(409, `La OT ${o.codigo} está cerrada`);
      const t = await partes.tareaGenerica(c, o.id, usuarioId, r.parte_auto === 'logistica' ? 'logistica' : r.parte_auto === 'oficina' ? 'tecnico' : dep.tarea);
      return { tarea_id: t.id, tipo: 'productivo', motivo: null, centro_id: null, p2_id: null };
    }
    if (num(b.proyecto_id)) {
      const o = await partes.ot00(c, num(b.proyecto_id));
      if (!o) throw fallo(400, 'Ese proyecto no está activo');
      const t = await partes.tareaGenerica(c, o.id, usuarioId, r.parte_auto === 'logistica' ? 'logistica' : r.parte_auto === 'oficina' ? 'tecnico' : dep.tarea);
      return { tarea_id: t.id, tipo: 'productivo', motivo: null, centro_id: null, p2_id: null };
    }
    const motivo = MOT.includes(b.motivo) ? b.motivo : num(b.p2_id) ? 'preventa' : 'gestion';
    const { rows: [cc] } = await c.query('SELECT id FROM centros_coste WHERE codigo = $1', [motivo === 'preventa' ? 'EST-COMERCIAL' : (dep.centro[0])]);
    return { tarea_id: null, tipo: 'no_productivo', motivo, centro_id: cc?.id || null, p2_id: motivo === 'preventa' ? num(b.p2_id) : null };
  }
  const num = (v) => (Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : null);
  async function recursoDe(req, recursoId) {
    const id = num(recursoId) || req.usuario.recurso_id;
    if (!id) throw fallo(400, 'Tu usuario no tiene un recurso (ficha en Recursos)');
    if (id !== req.usuario.recurso_id && !auth.tiene(req.usuario, 'planificar')) throw fallo(403, 'Solo puedes cambiar tu propio parte');
    const { rows: [r] } = await query('SELECT id, parte_auto, coste_hora FROM recursos WHERE id = $1', [id]);
    if (!r) throw fallo(404, 'Recurso no encontrado');
    return r;
  }
  // ＋ una línea de horas en el parte de alguien (la mía si no se dice): la usan el parte de oficina y el Inbox
  async function apuntar(req, b) {
    const fecha = fechaOk(b.fecha, null); if (!fecha) throw fallo(400, 'Fecha no válida');
    const r = await recursoDe(req, b.recurso_id);
    const desde = partes.leerHora(b.desde, 'Hora de inicio'); const hasta = partes.leerHora(b.hasta, 'Hora de fin');
    if (hasta <= desde) throw fallo(400, 'La hora de fin debe ser posterior a la de inicio');
    const out = await tx(async (c) => {
      await partes.exigirAbierto(c, fecha);
      const d = await destino(c, r, req.usuario.id, b);
      const { rows: [g] } = await c.query(`INSERT INTO registros (fecha, recurso_id, tarea_id, desde, hasta, horas, tipo, motivo, notas, coste_hora, creado_por, centro_id, p2_id)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
      [fecha, r.id, d.tarea_id, desde, hasta, Math.round((hasta - desde) * 100) / 100, d.tipo, d.motivo, String(b.notas || '').trim().slice(0, 500) || null, r.coste_hora, req.usuario.id, d.centro_id, d.p2_id]);
      return g;
    });
    if (r.parte_auto) await require('./reparto-actividad').calcular(r.id, fecha).catch(() => {});
    return out;
  }
  app.post('/api/oficina/linea', asyncH(async (req, res) => {
    const out = await apuntar(req, req.body || {});
    res.status(201).json({ ok: true, id: out.id });
  }));
  apuntarLinea = apuntar;
  app.put('/api/oficina/linea/:id', asyncH(async (req, res) => {
    const b = req.body || {};
    const { rows: [g] } = await query('SELECT * FROM registros WHERE id = $1', [Number(req.params.id)]);
    if (!g) throw fallo(404, 'Línea no encontrada');
    if (g.tramo_id) throw fallo(400, 'Estas horas son del cierre de un tramo: se corrigen en el tramo');
    const r = await recursoDe(req, g.recurso_id);
    const fecha = new Date(g.fecha).toLocaleDateString('sv-SE');
    await tx(async (c) => {
      await partes.exigirAbierto(c, fecha);
      const desde = b.desde != null ? partes.leerHora(b.desde, 'Hora de inicio') : Number(g.desde);
      const hasta = b.hasta != null ? partes.leerHora(b.hasta, 'Hora de fin') : Number(g.hasta);
      if (hasta <= desde) throw fallo(400, 'La hora de fin debe ser posterior a la de inicio');
      const cambiaDestino = num(b.proyecto_id) || b.estructura || b.motivo || num(b.p2_id);
      const d = cambiaDestino ? await destino(c, r, req.usuario.id, b) : { tarea_id: g.tarea_id, tipo: g.tipo, motivo: g.motivo, centro_id: g.centro_id, p2_id: g.p2_id };
      await c.query(`UPDATE registros SET desde = $2, hasta = $3, horas = $4, tipo = $5, tarea_id = $6, motivo = $7, centro_id = $8, p2_id = $9, auto = NULL,
          notas = COALESCE($10, notas) WHERE id = $1`,
      [g.id, desde, hasta, Math.round((hasta - desde) * 100) / 100, d.tipo, d.tarea_id, d.motivo, d.centro_id, d.p2_id, 'notas' in b ? String(b.notas || '').trim().slice(0, 500) || null : null]);
    });
    if (r.parte_auto) await require('./reparto-actividad').calcular(r.id, fecha).catch(() => {});
    res.json({ ok: true });
  }));
  app.post('/api/oficina/rehacer', asyncH(async (req, res) => {
    const fecha = fechaOk(req.body?.fecha, null); if (!fecha) throw fallo(400, 'Fecha no válida');
    const r = await recursoDe(req, req.body?.recurso_id);
    res.json(await require('./reparto-actividad').calcular(r.id, fecha, { forzar: !!req.body?.forzar }));
  }));

  app.get('/api/actividad/mia', asyncH(async (req, res) => {
    const fecha = fechaOk(req.query.fecha, hoy());
    const { rows } = await query(`SELECT a.en, a.hasta, a.n, a.metodo, a.ruta, a.modulo, a.via, COALESCE(p.alias, p.nombre) AS proyecto, o.codigo AS ot, p2.codigo AS p2_codigo
        FROM actividad a LEFT JOIN proyectos p ON p.id = a.proyecto_id LEFT JOIN ordenes o ON o.id = a.orden_id LEFT JOIN p2_presupuestos p2 ON p2.id = a.p2_id
       WHERE a.usuario_id = $1 AND a.en >= (($2::date)::timestamp AT TIME ZONE 'Europe/Madrid') AND a.en < (($2::date)::timestamp AT TIME ZONE 'Europe/Madrid') + interval '1 day'
       ORDER BY a.en`, [req.usuario.id, fecha]);
    res.json(rows.map((a) => ({ ...a, texto: log.texto(a) })));
  }));

  app.get('/api/oficina/coste-vender', asyncH(async (req, res) => {
    if (!auth.tiene(req.usuario, 'informes') && !auth.tiene(req.usuario, 'presupuestos') && !auth.tiene(req.usuario, 'usuarios')) throw fallo(403, 'Sin permiso');
    const y = new Date(); const def = new Date(y.getTime() - 90 * 86400000).toISOString().slice(0, 10);
    const desde = fechaOk(req.query.desde, def); const hasta = fechaOk(req.query.hasta, hoy());
    const euros = auth.tiene(req.usuario, 'costes');
    const { rows } = await query(
      `SELECT x.*, (SELECT codigo FROM proyectos WHERE id = x.proyecto_id) AS proyecto_codigo FROM (
         SELECT g.p2_id, g.presupuesto_id,
              COALESCE(p2.codigo, pv.codigo) AS codigo, COALESCE(p2.titulo, pv.titulo) AS titulo, COALESCE(p2.estado, pv.estado) AS estado,
              COALESCE(p2.proyecto_id, pv.proyecto_id) AS proyecto_id,
              sum(g.horas)::float AS horas, sum(g.horas * COALESCE(g.coste_hora, r.coste_hora, 0))::float AS coste,
              string_agg(DISTINCT r.nombre, ', ') AS personas, min(g.fecha) AS desde, max(g.fecha) AS hasta
         FROM registros g JOIN recursos r ON r.id = g.recurso_id LEFT JOIN p2_presupuestos p2 ON p2.id = g.p2_id LEFT JOIN presupuestos pv ON pv.id = g.presupuesto_id
        WHERE g.motivo = 'preventa' AND (g.p2_id IS NOT NULL OR g.presupuesto_id IS NOT NULL) AND g.fecha BETWEEN $1 AND $2
        GROUP BY 1, 2, 3, 4, 5, 6) x ORDER BY x.horas DESC`, [desde, hasta]);
    const grupo = (e) => (['aceptado'].includes(e) ? 'ganado' : ['perdido', 'descartado', 'rechazado'].includes(e) ? 'perdido' : 'abierto');
    const lista = rows.map((x) => ({ ...x, grupo: grupo(x.estado), coste: euros ? Math.round(x.coste * 100) / 100 : null }));
    const suma = (f) => lista.filter(f).reduce((a, x) => a + x.horas, 0);
    const ganados = lista.filter((x) => x.grupo === 'ganado').length;
    res.json({ desde, hasta, euros, total: suma(() => true), ganados_h: suma((x) => x.grupo === 'ganado'), perdidos_h: suma((x) => x.grupo === 'perdido'),
      abiertos_h: suma((x) => x.grupo === 'abierto'), ganados, por_ganado: ganados ? suma(() => true) / ganados : null, lista });
  }));

  app.get('/api/proyectos/:id/movimientos', auth.permiso('proyectos'), asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const euros = auth.tiene(req.usuario, 'costes');
    const verLog = auth.tiene(req.usuario, 'informes') || auth.tiene(req.usuario, 'usuarios');
    const { rows: deps } = await query(
      `SELECT CASE WHEN r.parte_auto = 'rrhh' THEN 'rrhh' ELSE t.extra->>'generica' END AS dep, sum(g.horas)::float AS horas,
              sum(g.horas * COALESCE(g.coste_hora, r.coste_hora, 0))::float AS coste, string_agg(DISTINCT o.codigo, ', ') AS ots
         FROM registros g JOIN tareas t ON t.id = g.tarea_id JOIN ordenes o ON o.id = t.orden_id JOIN recursos r ON r.id = g.recurso_id
        WHERE o.proyecto_id = $1 AND t.extra->>'generica' IN ('comercial', 'administracion', 'operaciones', 'logistica', 'tecnico', 'compras') GROUP BY 1`, [id]);
    const { rows: [pre] } = await query(
      `SELECT COALESCE(sum(g.horas), 0)::float AS horas, COALESCE(sum(g.horas * COALESCE(g.coste_hora, r.coste_hora, 0)), 0)::float AS coste
         FROM registros g JOIN recursos r ON r.id = g.recurso_id
        WHERE g.motivo = 'preventa' AND (g.p2_id IN (SELECT id FROM p2_presupuestos WHERE proyecto_id = $1) OR g.presupuesto_id IN (SELECT id FROM presupuestos WHERE proyecto_id = $1))`, [id]);
    const { rows: [gg] } = await query(
      `SELECT sum(venta_cache * gg_pct / (100 + gg_pct + bi_pct))::float AS gg, sum(venta_cache)::float AS venta FROM p2_presupuestos WHERE proyecto_id = $1 AND estado = 'aceptado'`, [id]);
    const por = new Map();
    for (const d of deps) {
      const k = DEP[d.dep] || d.dep; const x = por.get(k) || { departamento: k, horas: 0, coste: 0, ots: new Set() };
      x.horas += d.horas; x.coste += d.coste; for (const o of String(d.ots || '').split(', ').filter(Boolean)) x.ots.add(o); por.set(k, x);
    }
    if (pre.horas) { const x = por.get('Comercial') || { departamento: 'Comercial', horas: 0, coste: 0, ots: new Set() }; x.preventa = pre.horas; x.horas += pre.horas; x.coste += pre.coste; por.set('Comercial', x); }
    const departamentos = [...por.values()].map((x) => ({ departamento: x.departamento, horas: x.horas, preventa: x.preventa || 0, coste: euros ? Math.round(x.coste * 100) / 100 : null, ots: [...x.ots] }))
      .sort((a, b) => b.horas - a.horas);
    const total = departamentos.reduce((a, x) => a + x.horas, 0);
    const coste = euros ? departamentos.reduce((a, x) => a + (x.coste || 0), 0) : null;
    let movimientos = [];
    if (verLog) {
      const area = String(req.query.area || '');
      const { rows } = await query(`SELECT a.en, a.hasta, a.n, a.metodo, a.ruta, a.modulo, a.area, a.via, u.nombre AS usuario, o.codigo AS ot, p2.codigo AS p2_codigo
          FROM actividad a LEFT JOIN usuarios u ON u.id = a.usuario_id LEFT JOIN ordenes o ON o.id = a.orden_id LEFT JOIN p2_presupuestos p2 ON p2.id = a.p2_id
         WHERE a.proyecto_id = $1 ${area ? 'AND a.area = $2' : ''} ORDER BY a.en DESC LIMIT 300`, area ? [id, area] : [id]);
      movimientos = rows.map((a) => ({ ...a, texto: log.texto(a), area_nombre: log.AREAS[a.area] || a.area || '' }));
    }
    const { rows: ar } = verLog ? await query('SELECT DISTINCT area FROM actividad WHERE proyecto_id = $1 AND area IS NOT NULL', [id]) : { rows: [] };
    const areas = Object.fromEntries(ar.map((x) => [x.area, log.AREAS[x.area] || x.area]));
    res.json({ departamentos, total, coste, euros, ver_log: verLog,
      gg_presupuestado: euros && gg?.gg ? Math.round(gg.gg * 100) / 100 : null, venta: euros && gg?.venta ? gg.venta : null,
      consumido_pct: euros && gg?.gg && coste != null ? Math.round((coste / gg.gg) * 100) : null, areas, movimientos });
  }));
}

module.exports = { montar, apuntar: (req, b) => apuntarLinea(req, b) };
