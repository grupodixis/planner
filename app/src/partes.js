// Parte del día: registrar lo que pasó de verdad, validando o corrigiendo lo planificado.
//  · Cada tramo se cierra como «hecho» (tal cual), «corregido» (otras horas / otra gente) o
//    «no_hecho» (se quita del plan y sus horas vuelven a pendientes).
//  · Las horas reales van a REGISTROS (persona / máquina, tarea, horas y su coste/hora de ese momento).
//  · TRAMO_CIERRES guarda cada cierre con lo que estaba planificado, para los informes.
//  · Al cerrar el día, nada de ese día se puede replanificar (se reabre si hace falta).
const { query, tx } = require('./db');
const auth = require('./auth');
const { jornada } = require('./config');
const midia = () => require('./midia');   // (perezoso: midia.js también usa este módulo)

const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;
const fallo = (status, msg) => Object.assign(new Error(msg), { status });
const r2 = (x) => Math.round(x * 100) / 100;
const hhmm = (h) => `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`;

const MOTIVOS = {
  material: 'Falta de material',
  averia: 'Avería / máquina',
  retrabajo: 'Retrabajo / error',
  cliente: 'Cambio o espera del cliente',
  clima: 'Clima',
  ausencia: 'Ausencia de personal',
  estimacion: 'Mal estimado',
  otro: 'Otro',
};
const NO_PRODUCTIVO = {
  desplazamiento: 'Desplazamiento',
  espera: 'Espera',
  limpieza: 'Limpieza / orden',
  mantenimiento: 'Mantenimiento del taller',
  formacion: 'Formación',
  reunion: 'Reunión',
  medicion: 'Toma de medidas en obra',
  almacen: 'Almacén (sin obra)',
  gestion: 'Gestión y oficina (sin obra)',
  preventa: 'Preventa (presupuesto o lead)',
  mostrador: 'Mostrador (venta en el taller)',
  urgencia: 'Urgencia / imprevisto',
  averia: 'Revisión o reparación por un fallo',
  otro: 'Otro',
};

function leerFecha(v) {
  if (!FECHA_RE.test(String(v || ''))) throw fallo(400, 'Fecha no válida');
  return String(v);
}
function leerHora(v, campo) {
  const h = Number(v);
  if (!Number.isFinite(h) || h < 0 || h > 24 || (h * 4) % 1 !== 0) throw fallo(400, `${campo} no válida`);
  return h;
}

async function diaCerrado(c, fecha) {
  const { rows } = await c.query('SELECT 1 FROM dias_cerrados WHERE fecha = $1', [fecha]);
  return rows.length > 0;
}
async function exigirAbierto(c, fecha) {
  if (await diaCerrado(c, fecha)) throw fallo(409, `El parte del ${fecha.split('-').reverse().join('/')} está cerrado: reábrelo para cambiarlo`);
}

// Coste/hora vigente de cada recurso (se copia en el registro para que el histórico no cambie)
async function costes(c, ids) {
  if (!ids.length) return new Map();
  const { rows } = await c.query('SELECT id, tipo, coste_hora::float AS coste FROM recursos WHERE id = ANY($1)', [ids]);
  return new Map(rows.map((r) => [r.id, r]));
}

async function tramoCompleto(c, id) {
  const { rows } = await c.query(
    `SELECT x.*, t.nombre AS tarea, t.estado AS tarea_estado, t.duracion_h AS tarea_h, o.codigo AS orden_codigo,
            COALESCE((SELECT json_agg(json_build_object('id', r.id, 'nombre', r.nombre, 'tipo', r.tipo,
                       'desde', COALESCE(a.desde, x.hora_inicio)::float, 'hasta', COALESCE(a.hasta, x.hora_inicio + x.duracion_h)::float))
                        FROM tramo_asignaciones a JOIN recursos r ON r.id = a.recurso_id WHERE a.tramo_id = x.id), '[]') AS asignados
       FROM tramos x JOIN tareas t ON t.id = x.tarea_id JOIN ordenes o ON o.id = t.orden_id WHERE x.id = $1 FOR UPDATE OF x`, [id]);
  if (!rows.length) throw fallo(404, 'Tramo no encontrado');
  return rows[0];
}

// Cómo está la tarea ahora (para poder volver atrás al deshacer un cierre)
async function copiaTarea(c, tareaId) {
  const { rows } = await c.query(
    `SELECT estado, duracion_h::float AS duracion_h, duracion_inicial_h::float AS duracion_inicial_h, hecha_en, hecha_por
       FROM tareas WHERE id = $1`, [tareaId]);
  return rows[0] || null;
}

// Tramos de la tarea posteriores a (fecha, hora) aún sin cerrar y en días abiertos
async function tramosDespues(c, tareaId, fecha, hora, excluir = 0) {
  const { rows } = await c.query(
    `SELECT x.id, x.fecha, x.hora_inicio::float AS hora_inicio, x.duracion_h::float AS duracion_h, x.linea_id,
            COALESCE((SELECT json_agg(json_build_object('id', a.recurso_id, 'desde', a.desde::float, 'hasta', a.hasta::float))
                        FROM tramo_asignaciones a WHERE a.tramo_id = x.id), '[]') AS asignados
       FROM tramos x
      WHERE x.tarea_id = $1 AND x.id <> $4 AND x.cierre IS NULL AND (x.fecha, x.hora_inicio) > ($2::date, $3::numeric)
        AND NOT EXISTS (SELECT 1 FROM dias_cerrados d WHERE d.fecha = x.fecha)
      ORDER BY x.fecha, x.hora_inicio`, [tareaId, fecha, hora, excluir]);
  return rows;
}

// Quita del plan los tramos indicados y devuelve una copia para poder reponerlos
async function quitarTramos(c, lista) {
  for (const x of lista) await c.query('DELETE FROM tramos WHERE id = $1', [x.id]);
  return lista;
}

async function reponerTramos(c, tareaId, lista, usuarioId) {
  let n = 0;
  for (const x of lista || []) {
    if (await diaCerrado(c, x.fecha)) continue;
    const { rows } = await c.query(
      `INSERT INTO tramos (tarea_id, fecha, hora_inicio, duracion_h, linea_id, actualizado_por) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [tareaId, x.fecha, x.hora_inicio, x.duracion_h, x.linea_id, usuarioId]);
    for (const a of x.asignados || []) {
      await c.query(`INSERT INTO tramo_asignaciones (tramo_id, recurso_id, asignado_por, desde, hasta) VALUES ($1,$2,$3,$4,$5)
                     ON CONFLICT DO NOTHING`, [rows[0].id, a.id, usuarioId, a.desde, a.hasta]);
    }
    n++;
  }
  return n;
}

async function historial(c, usuarioId, tareaId, accion, detalle) {
  await c.query('INSERT INTO historial (usuario_id, tarea_id, accion, detalle) VALUES ($1,$2,$3,$4)', [usuarioId, tareaId, accion, detalle]);
}

// Avance de la tarea al cerrar un tramo: terminada, o «faltan X h» (reestima lo que queda)
async function avanzarTarea(c, usuarioId, tr, progreso) {
  if (!progreso) {
    await c.query(`UPDATE tareas SET estado = 'en_curso' WHERE id = $1 AND estado = 'pendiente'`, [tr.tarea_id]);
    return;
  }
  if (progreso.terminada) {
    await c.query(`UPDATE tareas SET estado = 'hecha', hecha_en = now(), hecha_por = $2, actualizado = now(), actualizado_por = $2 WHERE id = $1`,
      [tr.tarea_id, usuarioId]);
    // terminada antes de tiempo: los tramos que quedaban planificados se quitan si así se pide
    let quitados = [];
    if (progreso.quitar_futuros) quitados = await quitarTramos(c, await tramosDespues(c, tr.tarea_id, tr.fecha, tr.hora_inicio, tr.id));
    await historial(c, usuarioId, tr.tarea_id, 'estado', { estado: 'hecha', por: 'parte', fecha: tr.fecha, tramos_quitados: quitados.length });
    return quitados;
  }
  if (progreso.faltan_h != null) {
    const faltan = Number(progreso.faltan_h);
    if (!Number.isFinite(faltan) || faltan < 0 || faltan > 999 || (faltan * 4) % 1 !== 0) throw fallo(400, 'Horas que faltan no válidas (de 15 en 15 minutos)');
    // lo hecho hasta este tramo (incluido) + lo que falta = nueva duración de la tarea
    const { rows } = await c.query(
      `SELECT COALESCE(sum(duracion_h), 0)::float AS hecho FROM tramos
        WHERE tarea_id = $1 AND (fecha, hora_inicio, id) <= ($2::date, $3, $4)`, [tr.tarea_id, tr.fecha, tr.hora_inicio, tr.id]);
    const nueva = r2(Math.max(0.5, rows[0].hecho + faltan));
    await c.query(
      `UPDATE tareas SET duracion_inicial_h = COALESCE(duracion_inicial_h, duracion_h), duracion_h = $2,
              estado = CASE WHEN estado = 'pendiente' THEN 'en_curso' ELSE estado END, actualizado = now(), actualizado_por = $3
        WHERE id = $1`, [tr.tarea_id, nueva, usuarioId]);
    await historial(c, usuarioId, tr.tarea_id, 'reestimar', { faltan_h: faltan, duracion_h: nueva, fecha: tr.fecha });
  }
}

// Horas reales que manda la pantalla
const leerRegistros = (l) => l.map((g) => {
  const desde = leerHora(g.desde, 'Hora de inicio'), hasta = leerHora(g.hasta, 'Hora de fin');
  if (hasta <= desde) throw fallo(400, 'La hora de fin debe ser posterior a la de inicio');
  return { recurso_id: Number(g.recurso_id), desde, hasta };
});
// Apunta las horas reales de un tramo → horas-persona (solo operarios, igual que las planificadas)
async function apuntarReales(c, tr, filas, usuarioId) {
  const cost = await costes(c, filas.map((f) => f.recurso_id));
  for (const f of filas) {
    if (!cost.has(f.recurso_id)) throw fallo(400, 'Recurso no válido');
    await c.query(
      `INSERT INTO registros (fecha, recurso_id, tarea_id, tramo_id, desde, hasta, horas, tipo, coste_hora, creado_por)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'productivo',$8,$9)`,
      [tr.fecha, f.recurso_id, tr.tarea_id, tr.id, f.desde, f.hasta, r2(f.hasta - f.desde), cost.get(f.recurso_id).coste, usuarioId]);
  }
  return r2(filas.filter((f) => cost.get(f.recurso_id).tipo === 'operario').reduce((s, f) => s + (f.hasta - f.desde), 0));
}

/* Cierra un tramo (dentro de una transacción). b: { accion: 'hecho' | 'corregido' | 'no_hecho', registros?, motivo?, notas?,
   progreso?: { terminada: true, quitar_futuros } | { faltan_h: n } }; como: lo que se ha decidido de la tarea (fin, sigue, faltan, no)
   u «horas» si solo se han puesto las horas y falta decidirlo */
async function cerrarTramo(c, id, b, usuario, como) {
  if (!['hecho', 'corregido', 'no_hecho'].includes(b.accion)) throw fallo(400, 'Acción no válida');
  if (b.motivo && !MOTIVOS[b.motivo]) throw fallo(400, 'Motivo no válido');
  if (b.accion === 'no_hecho' && !b.motivo) throw fallo(400, 'Di por qué no se hizo');
  const notas = String(b.notas || '').trim().slice(0, 1000) || null;
  const tr = await tramoCompleto(c, id);
  await exigirAbierto(c, tr.fecha);
  if (tr.cierre) throw fallo(409, 'Este tramo ya está cerrado: deshaz el cierre para cambiarlo');
  const plan = { hora_inicio: tr.hora_inicio, duracion_h: tr.duracion_h, asignados: tr.asignados };
  const antes = await copiaTarea(c, tr.tarea_id);
  let filas = [];
  if (b.accion === 'hecho') {
    // tal cual, salvo quien faltó todo el día (ausencias)
    const { rows: aus } = await c.query(`SELECT recurso_id FROM ausencias WHERE $1 BETWEEN desde AND hasta AND hora_desde IS NULL`, [tr.fecha]);
    const fuera = new Set(aus.map((a) => a.recurso_id));
    filas = tr.asignados.filter((a) => !fuera.has(a.id)).map((a) => ({ recurso_id: a.id, desde: a.desde, hasta: a.hasta }));
  } else if (b.accion === 'corregido') {
    if (!Array.isArray(b.registros)) throw fallo(400, 'Faltan las horas reales');
    filas = leerRegistros(b.registros);
  }
  const realH = await apuntarReales(c, tr, filas, usuario.id);
  const planH = r2(tr.asignados.filter((a) => a.tipo === 'operario').reduce((s, a) => s + (a.hasta - a.desde), 0));
  const { rows: ci } = await c.query(
    `INSERT INTO tramo_cierres (tramo_id, tarea_id, fecha, hora_inicio, duracion_h, linea_id, cierre, motivo, notas, plan, plan_h, real_h, cerrado_por, tarea_antes, como)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`,
    [b.accion === 'no_hecho' ? null : id, tr.tarea_id, tr.fecha, tr.hora_inicio, tr.duracion_h, tr.linea_id, b.accion,
      b.motivo || null, notas, JSON.stringify(plan), planH, realH, usuario.id, JSON.stringify(antes), como || null]);
  if (b.accion === 'no_hecho') {
    // se quita del plan: sus horas vuelven a «Por planificar»
    await c.query('DELETE FROM tramos WHERE id = $1', [id]);
    await historial(c, usuario.id, tr.tarea_id, 'no_hecho', { fecha: tr.fecha, motivo: b.motivo, notas });
    return { ok: true, real_h: realH };
  }
  await c.query('UPDATE tramos SET cierre = $2 WHERE id = $1', [id, b.accion]);
  await c.query(`UPDATE declaraciones SET resuelto = 'confirmado', resuelto_en = now(), resuelto_por = $2
                  WHERE tramo_id = $1 AND resuelto IS NULL`, [id, usuario.id]);
  await historial(c, usuario.id, tr.tarea_id, 'parte', { tramo_id: id, cierre: b.accion, real_h: realH, motivo: b.motivo || null });
  const quitados = await avanzarTarea(c, usuario.id, tr, b.progreso);
  if (quitados?.length) await c.query('UPDATE tramo_cierres SET quitados = $2 WHERE id = $1', [ci[0].id, JSON.stringify(quitados)]);
  return { ok: true, real_h: realH, tramos_quitados: quitados?.length || 0 };
}

// Deshacer un cierre (dentro de una transacción): el tramo y la tarea vuelven a como estaban
async function deshacerCierre(c, ci, usuarioId) {
  const id = ci.id;
  const req = { usuario: { id: usuarioId } };
  await exigirAbierto(c, ci.fecha);
  // se deshace en orden: primero el cierre más reciente de esa tarea
  const { rows: luego } = await c.query(
    `SELECT fecha FROM tramo_cierres WHERE tarea_id = $1 AND id > $2 ORDER BY id DESC LIMIT 1`, [ci.tarea_id, id]);
  if (luego.length) {
    throw fallo(409, `Esta tarea tiene un cierre posterior (parte del ${luego[0].fecha.split('-').reverse().join('/')}): deshaz ese primero`);
  }
  if (ci.cierre === 'no_hecho') {
    // vuelve a ponerse el tramo como estaba planificado
    const plan = ci.plan || {};
    const { rows: nt } = await c.query(
      `INSERT INTO tramos (tarea_id, fecha, hora_inicio, duracion_h, linea_id, actualizado_por) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [ci.tarea_id, ci.fecha, ci.hora_inicio, ci.duracion_h, ci.linea_id, req.usuario.id]);
    for (const a of plan.asignados || []) {
      const propia = a.desde !== Number(ci.hora_inicio) || a.hasta !== Number(ci.hora_inicio) + Number(ci.duracion_h);
      await c.query(`INSERT INTO tramo_asignaciones (tramo_id, recurso_id, asignado_por, desde, hasta) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
        [nt[0].id, a.id, req.usuario.id, propia ? a.desde : null, propia ? a.hasta : null]).catch(() => {});
    }
  } else {
    await c.query('DELETE FROM registros WHERE tramo_id = $1', [ci.tramo_id]);
    await c.query('UPDATE tramos SET cierre = NULL WHERE id = $1', [ci.tramo_id]);
    // lo que habían apuntado los operarios vuelve a quedar pendiente de revisar
    await c.query('UPDATE declaraciones SET resuelto = NULL, resuelto_en = NULL, resuelto_por = NULL WHERE tramo_id = $1', [ci.tramo_id]);
  }
  // la tarea vuelve a como estaba antes de este cierre (estado, estimación) y se reponen sus tramos quitados
  const a = ci.tarea_antes;
  if (a) {
    await c.query(
      `UPDATE tareas SET estado = $2, duracion_h = $3, duracion_inicial_h = $4, hecha_en = $5, hecha_por = $6,
              actualizado = now(), actualizado_por = $7 WHERE id = $1`,
      [ci.tarea_id, a.estado, a.duracion_h, a.duracion_inicial_h, a.hecha_en, a.hecha_por, req.usuario.id]);
  }
  const repuestos = await reponerTramos(c, ci.tarea_id, ci.quitados, req.usuario.id);
  await c.query('DELETE FROM tramo_cierres WHERE id = $1', [id]);
  await historial(c, req.usuario.id, ci.tarea_id, 'deshacer_parte', { fecha: ci.fecha, cierre: ci.cierre, tramos_repuestos: repuestos });
  return repuestos;
}

function montar(app, asyncH) {
  const puede = auth.permiso('planificar');
  // cerrar un tramo: Operaciones, o el encargado si el tramo es de su área
  const puedeCerrar = asyncH(async (req, res, next) => {
    if (auth.tiene(req.usuario, 'planificar')) return next();
    if (!auth.tiene(req.usuario, 'asignar_equipo')) throw fallo(403, 'No tienes permiso');
    const amb = await require('./equipo').ambito(req.usuario);
    const { rows } = await query('SELECT x.linea_id, o.proyecto_id FROM tramos x JOIN tareas t ON t.id = x.tarea_id JOIN ordenes o ON o.id = t.orden_id WHERE x.id = $1', [Number(req.params.id)]);
    if (!rows.length || !require('./equipo').enAmbito(amb, rows[0].linea_id, rows[0].proyecto_id)) throw fallo(403, 'Ese trabajo no es de tu área');
    next();
  });

  // Guarda: un tramo cerrado o de un día cerrado no se replanifica
  app.use('/api/tramos/:id', asyncH(async (req, res, next) => {
    if (req.method === 'GET' || req.path.startsWith('/cierre') || req.path === '/no-se-hizo') return next();
    const { rows } = await query('SELECT fecha, cierre FROM tramos WHERE id = $1', [Number(req.params.id)]);
    if (!rows.length) return next();
    if (rows[0].cierre) throw fallo(409, 'Este tramo ya está cerrado en el parte: deshaz el cierre para cambiarlo');
    await exigirAbierto({ query }, rows[0].fecha);
    if (req.body?.fecha && FECHA_RE.test(req.body.fecha)) await exigirAbierto({ query }, req.body.fecha);
    next();
  }));
  app.post('/api/cuadrante/hueco', asyncH(async (req, res, next) => {
    for (const f of [req.body?.fecha, ...(Array.isArray(req.body?.fechas) ? req.body.fechas : [])]) {
      if (f && FECHA_RE.test(f)) await exigirAbierto({ query }, f);
    }
    next();
  }));
  app.post('/api/tareas/:id/tramos', asyncH(async (req, res, next) => {
    if (req.body?.fecha && FECHA_RE.test(req.body.fecha)) await exigirAbierto({ query }, req.body.fecha);
    next();
  }));

  // Tramos de una tarea que quedan por delante (desde mañana), para preguntar al darla por hecha
  app.get('/api/tareas/:id/tramos-futuros', asyncH(async (req, res) => {
    const hoy = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
    res.json(await tramosDespues({ query }, Number(req.params.id), hoy, 99));
  }));

  app.get('/api/parte/listas', (req, res) => res.json({ motivos: MOTIVOS, no_productivo: NO_PRODUCTIVO }));

  /* ---------- Parte de un día ---------- */
  app.get('/api/parte', asyncH(async (req, res) => res.json(await datosDia(leerFecha(req.query.fecha), req.usuario))));
  async function datosDia(fecha, usuario) {
    const [cerrado, tramos, cierres, registros, ausencias, recursos] = await Promise.all([
      query(`SELECT d.fecha, d.cerrado_en, d.sin_explicar, u.nombre AS cerrado_por FROM dias_cerrados d LEFT JOIN usuarios u ON u.id = d.cerrado_por WHERE d.fecha = $1`, [fecha]),
      query(`SELECT x.id, x.tarea_id, x.fecha, x.hora_inicio::float AS hora_inicio, x.duracion_h::float AS duracion_h, x.linea_id, x.cierre,
                    l.nombre AS area, t.nombre AS tarea, t.estado AS tarea_estado, t.duracion_h::float AS tarea_h, t.operarios_req,
                    o.codigo AS orden_codigo, o.titulo AS orden_titulo, o.color, p.codigo AS proyecto, p.id AS proyecto_id,
                    COALESCE(NULLIF(p.alias, ''), p.nombre) AS alias, (SELECT pa.nombre FROM partidas pa WHERE pa.id = o.partida_id) AS partida,
                    (SELECT COALESCE(sum(y.duracion_h), 0)::float FROM tramos y WHERE y.tarea_id = t.id) AS tarea_planificadas,
                    (SELECT count(*)::int FROM tramos y WHERE y.tarea_id = t.id AND (y.fecha, y.hora_inicio) > (x.fecha, x.hora_inicio)) AS tramos_despues,
                    COALESCE((SELECT json_agg(json_build_object('fecha', y.fecha, 'hora_inicio', y.hora_inicio::float, 'duracion_h', y.duracion_h::float)
                                ORDER BY y.fecha, y.hora_inicio)
                                FROM tramos y WHERE y.tarea_id = t.id AND y.cierre IS NULL AND (y.fecha, y.hora_inicio) > (x.fecha, x.hora_inicio)
                                 AND NOT EXISTS (SELECT 1 FROM dias_cerrados d WHERE d.fecha = y.fecha)), '[]') AS despues,
                    COALESCE((SELECT json_agg(json_build_object('fecha', y.fecha, 'hora_inicio', y.hora_inicio::float) ORDER BY y.fecha, y.hora_inicio)
                                FROM tramos y WHERE y.tarea_id = t.id AND y.cierre IS NULL AND (y.fecha, y.hora_inicio, y.id) < (x.fecha, x.hora_inicio, x.id)), '[]') AS anteriores_abiertos,
                    (SELECT COALESCE(sum(y.duracion_h), 0)::float FROM tramos y WHERE y.tarea_id = t.id
                       AND (y.fecha, y.hora_inicio, y.id) <= (x.fecha, x.hora_inicio, x.id)) AS hecho_hasta,
                    COALESCE((SELECT json_agg(json_build_object('id', r.id, 'nombre', r.nombre, 'tipo', r.tipo,
                               'desde', COALESCE(a.desde, x.hora_inicio)::float, 'hasta', COALESCE(a.hasta, x.hora_inicio + x.duracion_h)::float)
                               ORDER BY r.tipo, r.nombre)
                                FROM tramo_asignaciones a JOIN recursos r ON r.id = a.recurso_id WHERE a.tramo_id = x.id), '[]') AS asignados
               FROM tramos x JOIN tareas t ON t.id = x.tarea_id JOIN ordenes o ON o.id = t.orden_id
               LEFT JOIN proyectos p ON p.id = o.proyecto_id LEFT JOIN lineas l ON l.id = x.linea_id
              WHERE x.fecha = $1 ORDER BY x.hora_inicio, l.nombre, x.id`, [fecha]),
      query(`SELECT c.*, c.hora_inicio::float AS hora_inicio, c.duracion_h::float AS duracion_h, t.nombre AS tarea, o.codigo AS orden_codigo,
                    o.color, l.nombre AS area, u.nombre AS cerrado_por_nombre
               FROM tramo_cierres c JOIN tareas t ON t.id = c.tarea_id JOIN ordenes o ON o.id = t.orden_id
               LEFT JOIN lineas l ON l.id = c.linea_id LEFT JOIN usuarios u ON u.id = c.cerrado_por
              WHERE c.fecha = $1`, [fecha]),
      query(`SELECT g.id, g.recurso_id, g.tarea_id, g.tramo_id, g.cita_id, g.creado_por, g.desde::float AS desde, g.hasta::float AS hasta, g.horas::float AS horas,
                    g.tipo, g.motivo, g.notas, g.auto, r.nombre AS recurso, r.tipo AS clase, t.nombre AS tarea, o.codigo AS orden_codigo,
                    t.codigo AS tarea_codigo, o.titulo AS orden_titulo, o.color, COALESCE(NULLIF(p.alias, ''), p.nombre) AS proyecto_alias, (t.extra->>'generica') IS NOT NULL AS generica
               FROM registros g JOIN recursos r ON r.id = g.recurso_id
               LEFT JOIN tareas t ON t.id = g.tarea_id LEFT JOIN ordenes o ON o.id = t.orden_id LEFT JOIN proyectos p ON p.id = o.proyecto_id
              WHERE g.fecha = $1 ORDER BY r.nombre, g.desde NULLS LAST`, [fecha]),
      query(`SELECT a.recurso_id, a.tipo, a.hora_desde::float AS hora_desde, a.hora_hasta::float AS hora_hasta, a.justificante
               FROM ausencias a WHERE $1 BETWEEN a.desde AND a.hasta`, [fecha]),
      query(`SELECT id, nombre, tipo, activo FROM recursos WHERE activo ORDER BY tipo, nombre`),
    ]);
    const { decl, enviados, conPin } = await midia().delDia(fecha);
    const porCierre = new Map(cierres.rows.filter((c) => c.tramo_id).map((c) => [c.tramo_id, c]));
    for (const tr of tramos.rows) {
      tr.cierre_info = porCierre.get(tr.id) || null;
      tr.registros = registros.rows.filter((g) => g.tramo_id === tr.id);
      // lo que han apuntado los operarios en «Mi día» y la propuesta de cierre que sale de ello
      tr.declaraciones = decl.filter((d) => d.tramo_id === tr.id);
      tr.propuesta = tr.cierre ? null : midia().propuesta(tr, tr.declaraciones.filter((d) => !d.resuelto));
    }
    // 🧱 piezas de las tareas del día: cuáles se marcaron hechas ese día, quién y con cuántas fotos
    const { rows: pzs } = await query(`SELECT tp.tarea_id, z.id, z.marca, z.ubicacion, z.medida::float AS medida, z.unidad, tp.paso,
          (tp.hecho_en AT TIME ZONE 'Europe/Madrid')::date = $1::date AS hoy, tp.hecho_en IS NOT NULL AS hecha, u.nombre AS por,
          (SELECT count(*)::int FROM archivos a WHERE a.ref_tipo = 'pieza' AND a.ref_id = z.id AND (a.creado AT TIME ZONE 'Europe/Madrid')::date = $1::date) AS fotos_hoy
        FROM tarea_piezas tp JOIN piezas z ON z.id = tp.pieza_id AND z.activa LEFT JOIN usuarios u ON u.id = tp.hecho_por
       WHERE tp.tarea_id = ANY($2) ORDER BY z.marca`, [fecha, [...new Set(tramos.rows.map((t) => t.tarea_id))]]).catch(() => ({ rows: [] }));
    for (const tr of tramos.rows) tr.piezas = pzs.filter((z) => z.tarea_id === tr.tarea_id);
    // quién ha enviado su día (operarios con PIN y algo planificado ese día)
    const envio = new Map(enviados.map((e) => [e.recurso_id, e.enviado_en]));
    const operariosDia = new Map();
    for (const tr of tramos.rows) {
      for (const a of tr.asignados) {
        if (a.tipo !== 'operario' || !conPin.has(a.id)) continue;
        const o = operariosDia.get(a.id) || { recurso_id: a.id, nombre: a.nombre, enviado_en: envio.get(a.id) || null, tramos: 0, apuntados: 0 };
        o.tramos++;
        if (tr.declaraciones.some((d) => d.recurso_id === a.id)) o.apuntados++;
        operariosDia.set(a.id, o);
      }
    }
    const d = {
      fecha, jornada, cerrado: cerrado.rows[0] || null,
      tramos: tramos.rows,
      no_hechos: cierres.rows.filter((c) => c.cierre === 'no_hecho'),
      sueltos: registros.rows.filter((g) => !g.tramo_id),
      registros: registros.rows,
      declarado_extra: decl.filter((x) => x.tipo !== 'tramo' && !x.resuelto),
      envios: [...operariosDia.values()].sort((a, b) => a.nombre.localeCompare(b.nombre)),
      ausencias: ausencias.rows,
      recursos: recursos.rows,
      motivos: MOTIVOS, no_productivo: NO_PRODUCTIVO,
    };
    d.personas = await require('./parte-dia').personas(d, usuario);
    // el encargado ve solo lo de su área (las cuentas de cada persona, con todo su día)
    if (!auth.tiene(usuario, 'planificar') && auth.tiene(usuario, 'asignar_equipo')) {
      const E = require('./equipo'); const amb = await E.ambito(usuario);
      d.tramos = d.tramos.filter((t) => E.enAmbito(amb, t.linea_id, t.proyecto_id));
      const suyos = new Set(d.tramos.flatMap((t) => t.asignados.map((a) => a.id)));
      d.envios = d.envios.filter((e) => suyos.has(e.recurso_id));
      d.personas = d.personas.filter((p) => suyos.has(p.recurso_id) || (amb.lineas || []).includes(p.linea_id));
    }
    d.tareas = require('./parte-dia').tareas(d.tramos, d.no_hechos);
    d.autoriza_extra = auth.tiene(usuario, 'autorizar_horas_extra') || require('./horas-extra').deOperaciones(usuario);
    return d;
  }
  require('./parte-dia').montar(app, asyncH, { datosDia });

  /* ---------- Cerrar un tramo ---------- */
  // { accion: 'hecho' | 'corregido' | 'no_hecho', registros?: [{recurso_id, desde, hasta}],
  //   motivo?, notas?, progreso?: { terminada: true } | { faltan_h: n } }
  app.post('/api/tramos/:id/cierre', puedeCerrar, asyncH(async (req, res) => {
    const b = req.body || {}; const p = b.progreso;
    res.json(await tx((c) => cerrarTramo(c, Number(req.params.id), b, req.usuario, b.accion === 'no_hecho' ? 'no' : p?.terminada ? 'fin' : p?.faltan_h != null ? 'faltan' : 'sigue')));
  }));

  // Deshacer el cierre de un tramo (o recuperar un «no se hizo»)
  app.delete('/api/cierres/:id', puede, asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const repuestos = await tx(async (c) => {
      const { rows } = await c.query('SELECT * FROM tramo_cierres WHERE id = $1 FOR UPDATE', [id]);
      if (!rows.length) throw fallo(404, 'Cierre no encontrado');
      return deshacerCierre(c, rows[0], req.usuario.id);
    });
    res.json({ ok: true, tramos_repuestos: repuestos });
  }));

  // «No se hizo: pasarlo a otro día»: un tramo cerrado en el parte que al final no se hizo (el operario estuvo en otra
  // obra). Se deshace su cierre (se borran las horas apuntadas a ese tramo) y el tramo pasa al día elegido, a la misma hora.
  app.post('/api/tramos/:id/no-se-hizo', puede, asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const fecha = leerFecha(req.body?.fecha);
    const out = await tx(async (c) => {
      const { rows: [tr] } = await c.query('SELECT id, tarea_id, fecha::text AS fecha, cierre FROM tramos WHERE id = $1 FOR UPDATE', [id]);
      if (!tr) throw fallo(404, 'Tramo no encontrado');
      await exigirAbierto(c, fecha);
      let repuestos = 0;
      if (tr.cierre) {
        const { rows: [ci] } = await c.query('SELECT * FROM tramo_cierres WHERE tramo_id = $1 ORDER BY id DESC LIMIT 1 FOR UPDATE', [id]);
        if (ci) repuestos = await deshacerCierre(c, ci, req.usuario.id);
        else await c.query('UPDATE tramos SET cierre = NULL WHERE id = $1', [id]);
      } else {
        await exigirAbierto(c, tr.fecha);
      }
      await c.query('UPDATE tramos SET fecha = $2, actualizado_por = $3 WHERE id = $1', [id, fecha, req.usuario.id]);
      await historial(c, req.usuario.id, tr.tarea_id, 'no_se_hizo', { tramo_id: id, de: tr.fecha, a: fecha });
      return { ok: true, tramos_repuestos: repuestos };
    });
    res.json(out);
  }));

  /* ---------- Horas sin planificar y no productivas ---------- */
  /* Operaciones, o el encargado (mientras los operarios no apuntan en el móvil, él hace su parte): la tarea tiene que ser
     de su ámbito (sus áreas o un proyecto del que es responsable); las horas no productivas, de una persona de su área
     o que trabaja ese día en algo suyo. */
  const puedeRegistrar = asyncH(async (req, res, next) => {
    if (auth.tiene(req.usuario, 'planificar')) return next();
    if (!auth.tiene(req.usuario, 'asignar_equipo')) throw fallo(403, 'No tienes permiso');
    const amb = await require('./equipo').ambito(req.usuario);
    const E = require('./equipo');
    const b = req.body || {};
    if (b.tipo !== 'no_productivo') {
      const { rows: [t] } = await query('SELECT t.linea_id, o.proyecto_id FROM tareas t JOIN ordenes o ON o.id = t.orden_id WHERE t.id = $1', [Number(b.tarea_id)]);
      if (!t || !E.enAmbito(amb, t.linea_id, t.proyecto_id)) throw fallo(403, 'Esa tarea no es de tu área');
    } else {
      const { rows: [r] } = await query(`SELECT r.linea_id, EXISTS (SELECT 1 FROM tramo_asignaciones a JOIN tramos x ON x.id = a.tramo_id
          WHERE a.recurso_id = r.id AND x.fecha = $2 AND x.linea_id = ANY($3::int[])) AS hoy FROM recursos r WHERE r.id = $1`, [Number(b.recurso_id), b.fecha, amb.lineas]);
      if (!r || !(amb.lineas.includes(r.linea_id) || r.hoy)) throw fallo(403, 'Esa persona no es de tu área');
    }
    next();
  });
  // { fecha, recurso_id, tarea_id?, desde, hasta, tipo: productivo|no_productivo, motivo?, notas? }
  // Una persona no puede estar en dos sitios a la vez: las horas apuntadas a mano que pisan otras suyas piden confirmación
  // (409 con `solape`; se repite con `solape_ok`). `antes`: lo que ya se pisaba; acortar o mover sin empeorarlo no pregunta.
  async function sinSolape(c, { recurso, fecha, desde, hasta, excepto = 0, antes = null, ok }) {
    const { rows: [p] } = await c.query('SELECT nombre, tipo FROM recursos WHERE id = $1 FOR NO KEY UPDATE', [recurso]);
    if (!p || p.tipo !== 'operario') return;
    const { rows } = await c.query(`SELECT g.desde::float AS d, g.hasta::float AS h, COALESCE(o.codigo || ' ' || t.nombre, g.motivo) AS que FROM registros g LEFT JOIN tareas t ON t.id = g.tarea_id LEFT JOIN ordenes o ON o.id = t.orden_id
      WHERE g.recurso_id = $1 AND g.fecha = $2 AND g.id <> $3 AND g.desde IS NOT NULL AND g.hasta IS NOT NULL ORDER BY g.desde`, [recurso, fecha, excepto]);
    const pisa = (d, h) => rows.reduce((s, x) => s + Math.max(0, Math.min(h, x.h) - Math.max(d, x.d)), 0);
    const n = pisa(desde, hasta); if (ok || n < 0.02 || (antes && n <= pisa(antes.desde, antes.hasta) + 1e-6)) return;
    const con = rows.filter((x) => Math.min(hasta, x.h) - Math.max(desde, x.d) > 0.01);
    throw Object.assign(fallo(409, `${p.nombre} ya tiene horas apuntadas a esa hora: ${con.slice(0, 3).map((x) => `${hhmm(x.d)}–${hhmm(x.h)} ${NO_PRODUCTIVO[x.que] || x.que || ''}`.trim()).join('; ')}${con.length > 3 ? '…' : ''}`), { datos: { solape: true } });
  }

  app.post('/api/registros', puedeRegistrar, asyncH(async (req, res) => {
    const b = req.body || {};
    const fecha = leerFecha(b.fecha);
    const desde = leerHora(b.desde, 'Hora de inicio'), hasta = leerHora(b.hasta, 'Hora de fin');
    if (hasta <= desde) throw fallo(400, 'La hora de fin debe ser posterior a la de inicio');
    const tipo = b.tipo === 'no_productivo' ? 'no_productivo' : 'productivo';
    if (tipo === 'productivo' && !b.tarea_id) throw fallo(400, 'Elige la tarea en la que trabajó');
    if (tipo === 'no_productivo' && !NO_PRODUCTIVO[b.motivo]) throw fallo(400, 'Elige qué hizo (desplazamiento, espera…)');
    const out = await tx(async (c) => {
      await exigirAbierto(c, fecha);
      const cost = await costes(c, [Number(b.recurso_id)]);
      if (!cost.has(Number(b.recurso_id))) throw fallo(400, 'Recurso no válido');
      await sinSolape(c, { recurso: Number(b.recurso_id), fecha, desde, hasta, ok: b.solape_ok === true });
      const { rows } = await c.query(
        `INSERT INTO registros (fecha, recurso_id, tarea_id, desde, hasta, horas, tipo, motivo, notas, coste_hora, creado_por)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
        [fecha, Number(b.recurso_id), tipo === 'productivo' ? Number(b.tarea_id) : null, desde, hasta, r2(hasta - desde), tipo,
          tipo === 'no_productivo' ? b.motivo : null, String(b.notas || '').trim().slice(0, 500) || null, cost.get(Number(b.recurso_id)).coste, req.usuario.id]);
      if (tipo === 'productivo') {
        await c.query(`UPDATE tareas SET estado = 'en_curso' WHERE id = $1 AND estado = 'pendiente'`, [Number(b.tarea_id)]);
        await historial(c, req.usuario.id, Number(b.tarea_id), 'sin_planificar', { fecha, recurso_id: Number(b.recurso_id), horas: r2(hasta - desde) });
      }
      return { id: rows[0].id };
    });
    res.status(201).json(out);
  }));

  // ✎ corregir unas horas fuera del plan (imprevistos…): horas, a qué tarea/OT o sin obra, y la nota. Mismo permiso que borrar.
  // { desde, hasta, tarea_id | orden_id (→ «Contradictorios e imprevistos») | motivo (sin obra), notas }
  app.put('/api/registros/:id', asyncH(async (req, res) => {
    const ops = auth.tiene(req.usuario, 'planificar');
    if (!ops && !auth.tiene(req.usuario, 'asignar_equipo')) throw fallo(403, 'No tienes permiso');
    const b = req.body || {};
    let aviso = null;
    await tx(async (c) => {
      const { rows: [g] } = await c.query('SELECT * FROM registros WHERE id = $1 FOR UPDATE', [Number(req.params.id)]);
      if (!g) throw fallo(404, 'Registro no encontrado');
      if (!ops && g.creado_por !== req.usuario.id && !g.auto) throw fallo(403, 'Solo puedes cambiar lo que has apuntado tú');
      if (g.tramo_id) throw fallo(400, 'Estas horas son del cierre de un tramo: corrígelas en el tramo («Corregir»)');
      await exigirAbierto(c, g.fecha);
      const desde = b.desde != null ? leerHora(b.desde, 'Hora de inicio') : Number(g.desde);
      const hasta = b.hasta != null ? leerHora(b.hasta, 'Hora de fin') : Number(g.hasta);
      if (hasta <= desde) throw fallo(400, 'La hora de fin debe ser posterior a la de inicio');
      await sinSolape(c, { recurso: g.recurso_id, fecha: g.fecha, desde, hasta, excepto: g.id, antes: g.desde == null ? null : { desde: Number(g.desde), hasta: Number(g.hasta) }, ok: b.solape_ok === true || g.motivo === 'mostrador' });
      // 🧾 un MOS: al cambiar la hora se vuelve a partir la tarea que interrumpe; si deja de ser mostrador, la tarea se recompone
      if (g.motivo === 'mostrador') {
        const M = require('./mostrador');
        if (!b.tarea_id && !b.orden_id && (!b.motivo || b.motivo === 'mostrador')) {
          const m = await M.moverRegistro(c, g.id, desde, hasta, req.usuario);
          if (m) { aviso = m.aviso; return; }
        } else if (await M.soltarRegistro(c, g.id, req.usuario)) {
          // soltarRegistro ha quitado el apunte: se vuelve a crear con lo que se ha elegido
          await c.query(`INSERT INTO registros (id, fecha, recurso_id, desde, hasta, horas, tipo, motivo, notas, coste_hora, creado_por)
            VALUES ($1,$2,$3,$4,$5,$6,'no_productivo','mostrador',$7,$8,$9)`, [g.id, g.fecha, g.recurso_id, desde, hasta, r2(hasta - desde), g.notas, g.coste_hora, g.creado_por]);
        }
      }
      let tipo = g.tipo; let tareaId = g.tarea_id; let motivo = g.motivo;
      if (b.tarea_id) { tareaId = (await tareaAbierta(c, Number(b.tarea_id))).id; tipo = 'productivo'; motivo = null; }
      else if (b.orden_id) { tareaId = (await tareaGenerica(c, Number(b.orden_id), req.usuario.id)).id; tipo = 'productivo'; motivo = null; }
      else if (b.motivo) {
        if (!NO_PRODUCTIVO[b.motivo]) throw fallo(400, 'Motivo no válido');
        tipo = 'no_productivo'; tareaId = null; motivo = b.motivo;
      }
      const notas = 'notas' in b ? String(b.notas || '').trim().slice(0, 500) || null : g.notas;
      // (una línea del reparto automático corregida a mano pasa a ser manual: el reparto ya no la toca)
      await c.query('UPDATE registros SET desde = $2, hasta = $3, horas = $4, tipo = $5, tarea_id = $6, motivo = $7, notas = $8, auto = NULL WHERE id = $1',
        [g.id, desde, hasta, r2(hasta - desde), tipo, tareaId, motivo, notas]);
      if (tareaId && tareaId !== g.tarea_id) await c.query(`UPDATE tareas SET estado = 'en_curso' WHERE id = $1 AND estado = 'pendiente'`, [tareaId]);
      if (tareaId) await historial(c, req.usuario.id, tareaId, 'sin_planificar', { fecha: g.fecha, recurso_id: g.recurso_id, horas: r2(hasta - desde), corregido: true });
    });
    res.json({ ok: true, aviso });
  }));

  // borrar: Operaciones, o el encargado lo que apuntó él
  app.delete('/api/registros/:id', asyncH(async (req, res) => {
    const ops = auth.tiene(req.usuario, 'planificar');
    if (!ops && !auth.tiene(req.usuario, 'asignar_equipo')) throw fallo(403, 'No tienes permiso');
    await tx(async (c) => {
      const { rows } = await c.query('SELECT fecha, tramo_id, creado_por, auto, recurso_id FROM registros WHERE id = $1', [Number(req.params.id)]);
      if (!rows.length) throw fallo(404, 'Registro no encontrado');
      if (!ops && rows[0].creado_por !== req.usuario.id && !rows[0].auto) throw fallo(403, 'Solo puedes quitar lo que has apuntado tú');
      if (rows[0].tramo_id) throw fallo(400, 'Estas horas son del cierre de un tramo: deshaz ese cierre');
      await exigirAbierto(c, rows[0].fecha);
      if (await require('./mostrador').soltarRegistro(c, Number(req.params.id), req.usuario)) return;   // 🧾 MOS: además recompone la tarea partida
      await c.query('DELETE FROM registros WHERE id = $1', [Number(req.params.id)]);
      // 🔄 si era del reparto automático, ese día ya no se reparte solo (si no, volvería a salir)
      if (rows[0].auto === 'actividad') await c.query(`INSERT INTO reparto_dias (recurso_id, fecha, bloqueado) VALUES ($1, $2, TRUE) ON CONFLICT (recurso_id, fecha) DO UPDATE SET bloqueado = TRUE`, [rows[0].recurso_id, rows[0].fecha]);
    });
    res.json({ ok: true });
  }));

  /* ---------- ⚡ Imputar a una OT las horas que se apuntaron sin obra (imprevistos, reuniones…) ---------- */
  const imputa = (req) => { if (!auth.tiene(req.usuario, 'planificar') && !auth.tiene(req.usuario, 'asignar_equipo')) throw fallo(403, 'No tienes permiso'); };
  // OTs abiertas con sus tareas (para elegir): las del proyecto que se nombra en las notas, primero (lo hace la pantalla)
  app.get('/api/parte/ots', asyncH(async (req, res) => {
    imputa(req);
    const { rows } = await query(`SELECT o.id, o.codigo, concat_ws(' · ', o.titulo, pa.nombre) AS titulo, p.codigo AS proyecto, COALESCE(NULLIF(p.alias, ''), p.nombre) AS alias,
        COALESCE((SELECT json_agg(json_build_object('id', t.id, 'nombre', t.nombre, 'codigo', t.codigo, 'estado', t.estado, 'generica', t.extra->>'generica') ORDER BY t.orden_en_of, t.id)
                    FROM tareas t WHERE t.orden_id = o.id AND (t.estado <> 'hecha' OR t.extra->>'generica' IS NOT NULL) AND NOT t.baja_presupuesto), '[]') AS tareas
      FROM ordenes o JOIN proyectos p ON p.id = o.proyecto_id LEFT JOIN partidas pa ON pa.id = o.partida_id WHERE o.estado = 'abierta' AND p.estado <> 'cerrado' ORDER BY p.codigo DESC, o.codigo`);
    res.json(rows);
  }));
  // { registro_id | declaracion_id, tarea_id | orden_id (→ su tarea «Contradictorios e imprevistos») }
  app.post('/api/parte/imputar', asyncH(async (req, res) => {
    imputa(req);
    const b = req.body || {};
    const out = await tx(async (c) => {
      const tarea = b.tarea_id ? await tareaAbierta(c, Number(b.tarea_id)) : await tareaGenerica(c, Number(b.orden_id), req.usuario.id);
      const NP = (m) => NO_PRODUCTIVO[m] || m;
      if (b.registro_id) {
        const { rows: [g] } = await c.query('SELECT * FROM registros WHERE id = $1 FOR UPDATE', [Number(b.registro_id)]);
        if (!g) throw fallo(404, 'Apunte no encontrado');
        if (g.tramo_id) throw fallo(400, 'Estas horas son del cierre de un tramo: corrígelas en el tramo');
        await exigirAbierto(c, g.fecha);
        await c.query(`UPDATE registros SET tipo = 'productivo', tarea_id = $2, motivo = NULL, notas = $3 WHERE id = $1`,
          [g.id, tarea.id, [g.motivo ? NP(g.motivo) : null, g.notas].filter(Boolean).join(' · ').slice(0, 500) || null]);
        await c.query(`UPDATE tareas SET estado = 'en_curso' WHERE id = $1 AND estado = 'pendiente'`, [tarea.id]);
        await historial(c, req.usuario.id, tarea.id, 'sin_planificar', { fecha: g.fecha, recurso_id: g.recurso_id, horas: Number(g.horas), imputado: true });
      } else if (b.declaracion_id) {
        const { rows: [d] } = await c.query('SELECT * FROM declaraciones WHERE id = $1 AND resuelto IS NULL FOR UPDATE', [Number(b.declaracion_id)]);
        if (!d) throw fallo(404, 'Apunte no encontrado o ya revisado');
        await exigirAbierto(c, d.fecha);
        await c.query(`UPDATE declaraciones SET tipo = 'productivo', tarea_id = $2, motivo = NULL, notas = $3 WHERE id = $1`,
          [d.id, tarea.id, [d.motivo ? NP(d.motivo) : null, d.notas].filter(Boolean).join(' · ').slice(0, 500) || null]);
      } else throw fallo(400, 'Falta qué apunte imputar');
      return { ok: true, tarea_id: tarea.id, tarea: tarea.nombre, ot: tarea.orden_codigo };
    });
    res.json(out);
  }));

  // 🔄 rehacer ahora el parte automático por actividad (también lo corregido a mano se vuelve a repartir si se fuerza)
  app.post('/api/parte/reparto', puede, asyncH(async (req, res) => {
    const fecha = leerFecha(req.body?.fecha);
    await exigirAbierto({ query }, fecha);
    const ra = require('./reparto-actividad');
    const { rows } = await query(`SELECT id, nombre FROM recursos WHERE activo AND parte_auto IS NOT NULL${req.body?.recurso_id ? ' AND id = $1' : ''}`, req.body?.recurso_id ? [Number(req.body.recurso_id)] : []);
    const out = [];
    for (const r of rows) out.push({ nombre: r.nombre, ...(await ra.calcular(r.id, fecha, { forzar: !!req.body?.forzar })) });
    res.json({ ok: true, personas: out });
  }));

  /* ---------- Cerrar / reabrir el día ---------- */
  // { fecha, validar_resto: true } valida como «hecho» lo que quede sin cerrar
  app.post('/api/parte/cerrar', puede, asyncH(async (req, res) => {
    const fecha = leerFecha(req.body?.fecha);
    // 🔄 antes de cerrar, el último reparto de quien tiene parte automático
    await require('./reuniones').imputarDia(fecha).catch((e) => console.warn('reuniones al cerrar', e.message));   // 👥 las de hoy, aunque no hayan terminado
    await require('./reparto-actividad').calcularDia(fecha).catch((e) => console.warn('reparto al cerrar', e.message));
    const sinExplicar = (await datosDia(fecha, req.usuario)).personas.filter((p) => p.grupo === 'revisar').map((p) => ({ recurso_id: p.recurso_id, nombre: p.nombre, que: p.motivos.map((m) => m.t).join(' · '), horas: p.duda_h }));
    const out = await tx(async (c) => {
      await exigirAbierto(c, fecha);
      const { rows: abiertos } = await c.query('SELECT id FROM tramos WHERE fecha = $1 AND cierre IS NULL ORDER BY hora_inicio, id', [fecha]);
      // lo apuntado por los operarios no se valida a ciegas: hay que revisarlo antes
      const { rows: [{ n: sinRevisar }] } = await c.query(
        `SELECT count(*)::int AS n FROM declaraciones d LEFT JOIN tramos x ON x.id = d.tramo_id
          WHERE d.fecha = $1 AND d.resuelto IS NULL AND (d.tipo <> 'tramo' OR x.cierre IS NULL)`, [fecha]);
      if (sinRevisar) throw fallo(409, `Hay ${sinRevisar} cosa(s) apuntada(s) por los operarios sin revisar: confírmalas o corrígelas antes de cerrar el día`);
      if (abiertos.length && !req.body?.validar_resto) throw fallo(409, `Quedan ${abiertos.length} tramo(s) sin cerrar`);
      // se puede cerrar con horas sin explicar, pero a sabiendas: queda anotado quién faltaba y cuánto (decisión de Pablo, 23/12/2026)
      if (sinExplicar.length && !req.body?.aceptar_sin_explicar) throw fallo(409, `Hay ${sinExplicar.length} persona(s) con horas sin explicar (${sinExplicar.slice(0, 4).map((p) => p.nombre).join(', ')}): revísalas o cierra aceptándolo`);
      let validados = 0;
      for (const { id } of abiertos) {
        const tr = await tramoCompleto(c, id);
        const antes = await copiaTarea(c, tr.tarea_id);
        const { rows: aus } = await c.query(`SELECT recurso_id FROM ausencias WHERE $1 BETWEEN desde AND hasta AND hora_desde IS NULL`, [fecha]);
        const fuera = new Set(aus.map((a) => a.recurso_id));
        const filas = tr.asignados.filter((a) => !fuera.has(a.id));
        const cost = await costes(c, filas.map((a) => a.id));
        for (const a of filas) {
          await c.query(
            `INSERT INTO registros (fecha, recurso_id, tarea_id, tramo_id, desde, hasta, horas, tipo, coste_hora, creado_por)
             VALUES ($1,$2,$3,$4,$5,$6,$7,'productivo',$8,$9)`,
            [fecha, a.id, tr.tarea_id, id, a.desde, a.hasta, r2(a.hasta - a.desde), cost.get(a.id).coste, req.usuario.id]);
        }
        const planH = r2(tr.asignados.filter((a) => a.tipo === 'operario').reduce((s, a) => s + (a.hasta - a.desde), 0));
        await c.query(
          `INSERT INTO tramo_cierres (tramo_id, tarea_id, fecha, hora_inicio, duracion_h, linea_id, cierre, plan, plan_h, real_h, cerrado_por, tarea_antes)
           VALUES ($1,$2,$3,$4,$5,$6,'hecho',$7,$8,$9,$10,$11)`,
          [id, tr.tarea_id, fecha, tr.hora_inicio, tr.duracion_h, tr.linea_id,
            JSON.stringify({ hora_inicio: tr.hora_inicio, duracion_h: tr.duracion_h, asignados: tr.asignados }), planH,
            r2(filas.filter((a) => a.tipo === 'operario').reduce((s, a) => s + (a.hasta - a.desde), 0)), req.usuario.id, JSON.stringify(antes)]);
        await c.query('UPDATE tramos SET cierre = $2 WHERE id = $1', [id, 'hecho']);
        await c.query(`UPDATE tareas SET estado = 'en_curso' WHERE id = $1 AND estado = 'pendiente'`, [tr.tarea_id]);
        validados++;
      }
      await c.query(`UPDATE tramo_cierres SET como = 'sigue' WHERE fecha = $1 AND como = 'horas'`, [fecha]);   // con las horas puestas y sin decidir más: sigue igual
      await c.query('INSERT INTO dias_cerrados (fecha, cerrado_por, sin_explicar) VALUES ($1,$2,$3)', [fecha, req.usuario.id, sinExplicar.length ? JSON.stringify(sinExplicar) : null]);
      return { ok: true, validados, sin_explicar: sinExplicar.length };
    });
    res.json(out);
  }));

  app.delete('/api/parte/cerrar', puede, asyncH(async (req, res) => {
    const fecha = leerFecha(req.query.fecha);
    await query('DELETE FROM dias_cerrados WHERE fecha = $1', [fecha]);
    res.json({ ok: true });
  }));

  // Días con trabajo planificado que ya pasaron y están sin cerrar (últimos 60 días)
  app.get('/api/parte/pendientes', asyncH(async (req, res) => {
    const { rows } = await query(
      `SELECT x.fecha, count(*)::int AS tramos, count(*) FILTER (WHERE x.cierre IS NULL)::int AS abiertos
         FROM tramos x
        WHERE x.fecha < CURRENT_DATE AND x.fecha >= CURRENT_DATE - 60
          AND NOT EXISTS (SELECT 1 FROM dias_cerrados d WHERE d.fecha = x.fecha)
        GROUP BY x.fecha ORDER BY x.fecha`);
    res.json(rows);
  }));
}

/* La tarea genérica «Contradictorios e imprevistos» de una OT: donde van las horas de imprevistos que no son de una
   tarea concreta. Se crea la primera vez (ya «hecha», para que no salga por planificar) y se reutiliza. */
const GENERICA = 'Contradictorios e imprevistos';
// las tareas genéricas por clase (las de logística, oficina y compras las usa el parte automático por actividad)
const GENERICAS = { imprevistos: GENERICA, logistica: 'Logística y control de material', tecnico: 'Oficina técnica', compras: 'Compras y gestión de material',
  comercial: 'Comercial', administracion: 'Administración', operaciones: 'Operaciones', reuniones: 'Reuniones y visitas' };
async function tareaGenerica(c, ordenId, usuarioId, clave = 'imprevistos') {
  const nombre = GENERICAS[clave] || GENERICA;
  const { rows: [o] } = await c.query(`SELECT id, codigo, estado FROM ordenes WHERE id = $1`, [ordenId]);
  if (!o) throw fallo(404, 'OT no encontrada');
  if (o.estado !== 'abierta') throw fallo(409, `La OT ${o.codigo} está cerrada`);
  await c.query('SELECT pg_advisory_xact_lock(424242, $1)', [ordenId]);
  const { rows: [ya] } = await c.query(`SELECT id, nombre FROM tareas WHERE orden_id = $1 AND (extra->>'generica' = $3 OR lower(nombre) = lower($2)) ORDER BY id LIMIT 1`, [ordenId, nombre, clave]);
  if (ya) return { ...ya, orden_codigo: o.codigo };
  const nota = clave === 'reuniones' ? 'Horas de reuniones y visitas de esta OT: entran solas al terminar cada una (Agenda)' : clave === 'imprevistos' ? 'Horas de imprevistos, reuniones y contradictorios de esta OT (se crea sola al imputarlas desde el parte)'
    : `Horas de ${nombre.toLowerCase()} de esta OT: las reparte solas el parte automático por actividad`;
  const { rows: [t] } = await c.query(
    `INSERT INTO tareas (orden_id, nombre, duracion_h, operarios_req, estado, orden_en_of, extra, actualizado_por, notas)
     VALUES ($1, $2, 0.5, 1, 'hecha', COALESCE((SELECT max(orden_en_of) FROM tareas WHERE orden_id = $1), 0) + 1, jsonb_build_object('generica', $4::text), $3, $5) RETURNING id, nombre`, [ordenId, nombre, usuarioId, clave, nota]);
  await c.query('INSERT INTO historial (usuario_id, tarea_id, accion) VALUES ($1,$2,$3)', [usuarioId, t.id, 'crear']);
  return { ...t, orden_codigo: o.codigo };
}
/* OT «Gestión del proyecto»: donde va el trabajo de oficina de un proyecto (comercial, administración, operaciones),
   con una tarea genérica por departamento. Se crea sola la primera vez que hace falta, solo en proyectos activos. */
async function ot00(c, proyectoId) {
  const { rows: [p] } = await c.query(`SELECT id, codigo, estado FROM proyectos WHERE id = $1`, [proyectoId]);
  if (!p || p.estado !== 'activo') return null;
  await c.query('SELECT pg_advisory_xact_lock(424243, $1)', [proyectoId]);
  const { rows: [ya] } = await c.query(`SELECT id, codigo, estado FROM ordenes WHERE proyecto_id = $1 AND extra->>'gestion' = 'si' ORDER BY id LIMIT 1`, [proyectoId]);
  if (ya) return ya.estado === 'abierta' ? ya : null;
  // el código lo pone la base de datos (el siguiente del proyecto, como cualquier OT)
  const { rows: [o] } = await c.query(
    `INSERT INTO ordenes (codigo, titulo, descripcion, proyecto_id, color, extra) VALUES ($1, 'Gestión del proyecto', $2, $3, '#8a8f98', '{"gestion":"si"}'::jsonb)
     RETURNING id, codigo, estado`,
    [`tmp-gestion-${proyectoId}`, 'Horas de oficina de este proyecto (comercial, administración, operaciones). Las reparte solas el parte por actividad.', proyectoId]);
  return o || null;
}
async function tareaAbierta(c, id) {
  const { rows: [t] } = await c.query(`SELECT t.id, t.nombre, o.codigo AS orden_codigo FROM tareas t JOIN ordenes o ON o.id = t.orden_id WHERE t.id = $1 AND o.estado = 'abierta'`, [id]);
  if (!t) throw fallo(400, 'Esa tarea no existe o su OT está cerrada');
  return t;
}

module.exports = { montar, cerrarTramo, deshacerCierre, apuntarReales, leerRegistros, tramoCompleto, historial, MOTIVOS, NO_PRODUCTIVO, hhmm, tareaGenerica, ot00, exigirAbierto, leerHora, GENERICA, GENERICAS };
