// Dibujar un hueco en el cuadrante (vista día): un tramo nuevo en el sitio y la hora dibujados.
//  · Alargar una tarea: el hueco gasta primero su bolsa (horas estimadas sin planificar); lo que pase de ahí es
//    «extra sobre lo estimado» y lleva motivo (sale en el rendimiento). La estimación no cambia.
//  · Tarea nueva en una OT, u OT nueva en un proyecto: se crean con la estimación indicada y el tramo encima.
//  · Fila de una obra: solo proyectos de esa obra. Área, taller o vista por operarios: cualquier proyecto activo.
const { query, tx } = require('./db');
const auth = require('./auth');
const extras = require('./horas-extra');
const partir = require('./partir-tramos');

const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;
const fallo = (status, msg) => Object.assign(new Error(msg), { status });
const MOTIVOS = {
  mas_trabajo: 'Más trabajo del medido',
  problema_obra: 'Problema en obra',
  rendimiento: 'Rendimiento bajo',
  cambio_cliente: 'Cambio del cliente',
  esperas: 'Esperas (material, otro gremio)',
  clima: 'Clima',
  error_nuestro: 'Error nuestro',
};
const COLORES = ['#5aa9f0', '#e08a2a', '#4fb35f', '#b79cf2', '#e57ac4', '#6fcfc0', '#e0c341', '#f07070'];
const cuartoHora = (h) => Math.round(Number(h) * 4) / 4;

function leerHora(v, que) {
  const h = cuartoHora(v);
  if (!(Number.isFinite(h) && h >= 0 && h <= 24)) throw fallo(400, `${que} no válida`);
  return h;
}

module.exports = function montar(app, asyncH) {
  // Lo que se puede elegir al dibujar en una fila: proyectos, OTs abiertas y tareas sin terminar, con su bolsa
  app.get('/api/cuadrante/hueco/opciones', auth.permiso('planificar'), asyncH(async (req, res) => {
    const lineaId = Number(req.query.linea_id) || null;
    const recursoId = Number(req.query.recurso_id) || null;
    const fecha = FECHA_RE.test(req.query.fecha || '') ? req.query.fecha : new Date().toISOString().slice(0, 10);
    let linea = null;
    if (lineaId) {
      const { rows } = await query('SELECT id, nombre, tipo, obra_id, proyecto_id FROM lineas WHERE id = $1', [lineaId]);
      linea = rows[0] || null;
    }
    const deObra = linea && linea.tipo === 'obra' && (linea.obra_id || linea.proyecto_id);
    const { rows: proyectos } = await query(
      `SELECT p.id, p.codigo, p.nombre, COALESCE(NULLIF(p.alias, ''), p.nombre) AS alias FROM proyectos p
        WHERE p.estado = 'activo' ${deObra ? 'AND ((p.obra_id = $1::int) OR p.id = $2::int)' : 'AND $1::int IS NULL AND $2::int IS NULL'}
        ORDER BY p.codigo DESC`, deObra ? [linea.obra_id, linea.proyecto_id] : [null, null]);
    const ids = proyectos.map((p) => p.id);
    const { rows: ordenes } = await query(
      `SELECT o.id, o.codigo, o.titulo, o.proyecto_id, o.partida_id FROM ordenes o
        WHERE o.proyecto_id = ANY($1) AND o.estado = 'abierta' ORDER BY o.codigo`, [ids]);
    // partidas: para saber de qué es cada «Fabricación» o «Montaje» (las de baja, solo si aún tienen OTs abiertas)
    const { rows: partidas } = await query(
      `SELECT pa.id, pa.codigo, pa.nombre, pa.proyecto_id FROM partidas pa
        WHERE pa.proyecto_id = ANY($1) AND (NOT pa.baja_presupuesto OR EXISTS (SELECT 1 FROM ordenes o WHERE o.partida_id = pa.id AND o.estado = 'abierta'))
        ORDER BY pa.proyecto_id, pa.orden, pa.id`, [ids]);
    const { rows: tareas } = await query(
      `SELECT t.id, t.codigo, t.nombre, t.estado, t.orden_id, o.proyecto_id, o.partida_id, t.linea_id, t.duracion_h::float AS duracion_h,
              COALESCE((SELECT sum(x.duracion_h) FROM tramos x WHERE x.tarea_id = t.id), 0)::float AS planificadas,
              COALESCE((SELECT json_agg(json_build_object('id', r.id, 'nombre', r.nombre, 'tipo', r.tipo) ORDER BY r.tipo DESC, r.nombre)
                          FROM tramo_asignaciones a JOIN recursos r ON r.id = a.recurso_id
                         WHERE a.tramo_id = (SELECT x.id FROM tramos x WHERE x.tarea_id = t.id ORDER BY x.fecha DESC, x.hora_inicio DESC, x.id DESC LIMIT 1)), '[]') AS ultimos,
              EXISTS (SELECT 1 FROM tramos x JOIN tramo_asignaciones a ON a.tramo_id = x.id
                       WHERE x.tarea_id = t.id AND a.recurso_id = $3::int AND x.fecha BETWEEN $2::date - 7 AND $2::date + 7) AS suya,
              COALESCE(t.linea_id = $4::int, FALSE) AS de_esta_fila
         FROM tareas t JOIN ordenes o ON o.id = t.orden_id
        WHERE o.proyecto_id = ANY($1) AND o.estado = 'abierta' AND NOT t.baja_presupuesto
          -- las terminadas también: si se alarga una, se reabre
          AND (t.estado <> 'hecha' OR t.hecha_en IS NULL OR t.hecha_en > now() - interval '90 days')
        ORDER BY (t.estado = 'en_curso') DESC, (t.estado = 'hecha'), o.codigo, t.orden_en_of`,
      [ids, fecha, recursoId, lineaId]);
    res.json({ linea, de_obra: !!deObra, proyectos, partidas, ordenes, tareas, motivos: MOTIVOS });
  }));

  // Crea el tramo del hueco (y, si hace falta, la OT y la tarea)
  app.post('/api/cuadrante/hueco', auth.permiso('planificar'), asyncH(async (req, res) => {
    const b = req.body || {};
    const fechas = [...new Set(Array.isArray(b.fechas) && b.fechas.length ? b.fechas : [b.fecha])].sort();
    if (!fechas.length || fechas.length > 14 || !fechas.every((f) => FECHA_RE.test(f || ''))) throw fallo(400, 'Fecha no válida');
    const ini = leerHora(b.hora_inicio, 'Hora de inicio');
    const fin = leerHora(b.hora_fin, 'Hora de fin');
    const dur = fin - ini;   // por día
    if (dur < 0.25) throw fallo(400, 'El hueco tiene que durar al menos 15 minutos');
    const total = dur * fechas.length;
    const recursos = [...new Set((Array.isArray(b.recursos) ? b.recursos : []).map(Number).filter(Boolean))];
    const parten = recursos.filter((r) => (Array.isArray(b.partir) ? b.partir.map(Number) : []).includes(r));
    const creaAlgo = !b.tarea_id;
    if (creaAlgo && !auth.tiene(req.usuario, 'proyectos')) throw fallo(403, 'Crear tareas u OTs necesita el permiso de Proyectos');

    const out = await tx(async (c) => {
      let tareaId = Number(b.tarea_id) || null;
      let lineaId = Number(b.linea_id) || null;
      let creada = null, otCreada = null;
      if (!tareaId) {
        const nombre = String(b.tarea_nombre || '').trim().slice(0, 120);
        if (!nombre) throw fallo(400, 'Escribe el nombre de la tarea');
        const est = b.estimada_h != null && b.estimada_h !== '' ? cuartoHora(b.estimada_h) : total;
        if (!(est > 0 && est <= 999)) throw fallo(400, 'Horas estimadas no válidas');
        let ordenId = Number(b.orden_id) || null;
        if (!ordenId) {
          const pid = Number(b.proyecto_id);
          const titulo = String(b.ot_titulo || '').trim().slice(0, 200);
          if (!pid) throw fallo(400, 'Elige el proyecto');
          if (!titulo) throw fallo(400, 'Escribe el título de la OT');
          const partidaId = Number(b.partida_id) || null;
          if (partidaId && !(await c.query('SELECT 1 FROM partidas WHERE id = $1 AND proyecto_id = $2', [partidaId, pid])).rowCount) throw fallo(400, 'Esa partida no es de este proyecto');
          const { rows: n } = await c.query('SELECT count(*)::int AS n FROM ordenes');
          const { rows } = await c.query(
            `INSERT INTO ordenes (codigo, titulo, proyecto_id, partida_id, color) VALUES ($1,$2,$3,$4,$5) RETURNING id, codigo`,
            [`tmp-${Date.now()}`, titulo, pid, partidaId, COLORES[n[0].n % COLORES.length]]);
          ordenId = rows[0].id; otCreada = rows[0];
        }
        const { rows } = await c.query(
          `INSERT INTO tareas (orden_id, nombre, duracion_h, operarios_req, linea_id, orden_en_of, actualizado_por)
           VALUES ($1,$2,$3,$4,$5, COALESCE((SELECT max(orden_en_of) FROM tareas WHERE orden_id = $1), 0) + 1, $6) RETURNING id, codigo`,
          [ordenId, nombre, est, 1, lineaId, req.usuario.id]);
        tareaId = rows[0].id; creada = rows[0];
        await c.query('INSERT INTO historial (usuario_id, tarea_id, accion) VALUES ($1,$2,$3)', [req.usuario.id, tareaId, 'crear']);
      }
      await c.query('SELECT 1 FROM tareas WHERE id = $1 FOR UPDATE', [tareaId]);   // el bloqueo, antes de sumar lo planificado
      const { rows: tr } = await c.query(
        `SELECT t.duracion_h::float AS duracion_h, t.linea_id, t.estado,
                COALESCE((SELECT sum(duracion_h) FROM tramos WHERE tarea_id = t.id), 0)::float AS planificadas
           FROM tareas t WHERE t.id = $1 FOR UPDATE`, [tareaId]);
      if (!tr.length) throw fallo(404, 'Tarea no encontrada');
      let reabierta = false;
      if (tr[0].estado === 'hecha') {
        // alargar una tarea terminada: vuelve a «en curso» (se cerrará otra vez en el parte)
        await c.query(`UPDATE tareas SET estado = 'en_curso', hecha_en = NULL, actualizado_por = $2 WHERE id = $1`, [tareaId, req.usuario.id]);
        await c.query('INSERT INTO historial (usuario_id, tarea_id, accion, detalle) VALUES ($1,$2,$3,$4)',
          [req.usuario.id, tareaId, 'estado', { estado: 'en_curso', por: 'hueco', antes: 'hecha' }]);
        reabierta = true;
      }
      lineaId = lineaId || tr[0].linea_id;
      if (!lineaId) throw fallo(400, 'Elige dónde se hace (el área)');
      const bolsa = Math.max(0, tr[0].duracion_h - tr[0].planificadas);
      const extra = Math.max(0, Math.round((total - bolsa) * 100) / 100);
      let motivo = null, nota = null;
      if (extra > 0) {
        motivo = MOTIVOS[b.motivo] ? b.motivo : null;
        if (!motivo) throw fallo(400, 'Elige por qué hace falta más tiempo');
        nota = String(b.nota || '').trim().slice(0, 300) || null;
      }
      // un tramo por día; la bolsa se gasta en orden y lo que pase de ella es extra de ese día
      let queda = bolsa;
      const tramos = [];
      const exs = []; const partidos = [];
      for (const fecha of fechas) {
        const exDia = Math.max(0, Math.round((dur - queda) * 100) / 100);
        queda = Math.max(0, queda - dur);
        const { rows: t2 } = await c.query(
          `INSERT INTO tramos (tarea_id, fecha, hora_inicio, duracion_h, linea_id, actualizado_por, extra_h, extra_motivo, extra_nota)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
          [tareaId, fecha, ini, dur, lineaId, req.usuario.id, exDia || null, exDia ? motivo : null, exDia ? nota : null]);
        const tramo = t2[0];
        for (const r of recursos) {
          await c.query('INSERT INTO tramo_asignaciones (tramo_id, recurso_id, asignado_por) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',
            [tramo.id, r, req.usuario.id]);
        }
        tramo.festivo_aut = await require('./festivos-autorizacion').comprobar(c, tramo.id, fecha, req.usuario, b);
        await c.query('INSERT INTO historial (usuario_id, tarea_id, accion, detalle) VALUES ($1,$2,$3,$4)',
          [req.usuario.id, tareaId, 'planificar', { tramo_id: tramo.id, fecha, hora_inicio: ini, duracion_h: dur, hueco: true,
            ...(exDia ? { extra_h: exDia, motivo, nota } : {}) }]);
        exs.push(await extras.sincronizar(c, tramo.id, req.usuario));
        // ✂️ quien estaba en otra tarea a esa hora: se le parte
        if (parten.length) { const h = await partir.interrumpir(c, tramo.id, parten, req.usuario); if (h) partidos.push(h); }
        tramos.push(tramo);
      }
      return { tramo: tramos[0], tramos, tarea_id: tareaId, bolsa: Math.min(bolsa, total), extra, tarea_creada: creada, ot_creada: otCreada, reabierta, extras: exs, partidos };
    });
    res.status(201).json(out);
  }));
};
module.exports.MOTIVOS = MOTIVOS;
