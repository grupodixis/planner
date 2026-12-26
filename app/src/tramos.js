// Cuadrante diario y tramos.
//  · Una tarea se planifica en uno o varios TRAMOS (día, hora, horas, área).
//  · Cada recurso asignado a un tramo tiene su FRANJA (desde–hasta). NULL = todo el tramo.
//    Así se registra que un operario estuvo 4h y otro 8h en el mismo tramo.
//  · Los tramos pueden superar las horas estimadas de la tarea: la diferencia es el exceso.
const { query, tx } = require('./db');
const OC = require('./obras-clientes');
const auth = require('./auth');
const { jornada } = require('./config');
const extras = require('./horas-extra');
const { calcularConflictos } = require('./conflictos');
const avance = require('./avance');
const material = require('./material');
const partir = require('./partir-tramos');
const { ausenciasEnRango, festivosEnRango, ausenciasPorDia, textoAusencia } = require('./ausencias');

const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;
// filas con proyecto_id, prioridad (de la OT), fecha_entrega, orden_codigo y orden_en_of: las ordena y les pone «prio»
const fISO = (x) => (x ? (x instanceof Date ? x.toISOString() : String(x)).slice(0, 10) : '9999');
async function ordenarPorPrioridad(filas, usuario) {
  const P = require('./prioridad');
  const m = await P.calcular([...new Set(filas.map((t) => t.proyecto_id).filter(Boolean))], { conImporte: auth.tiene(usuario, 'costes') }).catch(() => new Map());
  for (const t of filas) {
    const p = m.get(t.proyecto_id);
    t.prio = p ? { nivel: p.nivel, icono: p.icono, nombre: p.nombre, texto: p.texto } : null;
    t.prio_proy = p?.orden ?? -1;
    t.prio_ot = P.ordenOT(p, t.prioridad);
  }
  filas.sort((a, b) => (b.prio_proy - a.prio_proy) || ((a.proyecto_id || 0) - (b.proyecto_id || 0)) || (b.prio_ot - a.prio_ot)
    || fISO(a.fecha_entrega).localeCompare(fISO(b.fecha_entrega)) || String(a.orden_codigo || '').localeCompare(String(b.orden_codigo || ''))
    || ((a.orden_en_of ?? 1e9) - (b.orden_en_of ?? 1e9)) || (a.id - b.id));
}
const fallo = (status, msg) => Object.assign(new Error(msg), { status });
const cuartoHora = (h) => Math.floor(h * 4 + 1e-9) / 4;   // rejilla única: 15 minutos
const r1 = (x) => Math.round(x * 100) / 100;
const hhmm = (h) => `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`;

function leerHora(v, campo = 'Hora') {
  const h = Number(v);
  if (!Number.isFinite(h) || h < 0 || h > 24 || (h * 4) % 1 !== 0) throw fallo(400, `${campo} no válida (de 15 en 15 minutos)`);
  return h;
}
function leerDuracion(v) {
  const d = Number(v);
  if (!(d > 0 && d <= 24 && (d * 4) % 1 === 0)) throw fallo(400, 'Horas del tramo no válidas (de 15 en 15 minutos, máx. 24)');
  return d;
}
function leerFecha(v) {
  if (!FECHA_RE.test(String(v || ''))) throw fallo(400, 'Fecha no válida');
  return String(v);
}

// Hora a la que "acaba el día" para un tramo que empieza a la hora h
const finDelDia = (h) => (h < jornada.fin ? jornada.fin : jornada.vistaFin);

async function registrar(c, usuarioId, tareaId, accion, detalle) {
  await c.query('INSERT INTO historial (usuario_id, tarea_id, accion, detalle) VALUES ($1,$2,$3,$4)',
    [usuarioId, tareaId, accion, detalle]);
}

async function horasTarea(c, tareaId, excluirTramo = 0) {
  // Primero el bloqueo y DESPUÉS la suma, en otra consulta: si van juntas, quien espera suma sin ver lo que acaba de
  // planificar el otro y la tarea acaba con el doble de horas (revisión 26/12/2026)
  await c.query('SELECT 1 FROM tareas WHERE id = $1 FOR UPDATE', [tareaId]);
  const { rows } = await c.query(
    `SELECT t.duracion_h, t.linea_id,
            COALESCE((SELECT sum(duracion_h) FROM tramos WHERE tarea_id = t.id AND id <> $2), 0)::float AS planificadas
       FROM tareas t WHERE t.id = $1`, [tareaId, excluirTramo]);
  if (!rows.length) throw fallo(404, 'Tarea no encontrada');
  return { ...rows[0], pendientes: rows[0].duracion_h - rows[0].planificadas };
}

// Tras mover o redimensionar un tramo, sus franjas propias se desplazan con él y se recortan
// a sus nuevos límites; una franja que cubre todo el tramo vuelve a "todo el tramo" (NULL).
async function ajustarFranjas(c, tramoId, delta) {
  if (delta) {
    await c.query(`UPDATE tramo_asignaciones SET desde = desde + $2, hasta = hasta + $2
                    WHERE tramo_id = $1 AND desde IS NOT NULL`, [tramoId, delta]);
  }
  await c.query(
    `UPDATE tramo_asignaciones a SET desde = GREATEST(a.desde, t.hora_inicio),
                                     hasta = LEAST(a.hasta, t.hora_inicio + t.duracion_h)
       FROM tramos t WHERE t.id = a.tramo_id AND a.tramo_id = $1 AND a.desde IS NOT NULL`, [tramoId]);
  await c.query(
    `UPDATE tramo_asignaciones a SET desde = NULL, hasta = NULL
       FROM tramos t WHERE t.id = a.tramo_id AND a.tramo_id = $1 AND a.desde IS NOT NULL
        AND (a.desde >= a.hasta OR (a.desde = t.hora_inicio AND a.hasta = t.hora_inicio + t.duracion_h))`, [tramoId]);
}

const SQL_TAREAS = `
  SELECT t.id, t.nombre, t.duracion_h, t.operarios_req, t.linea_id, t.estado, t.orden_en_of, t.notas, t.baja_presupuesto, t.desglose,
         t.proveedor_id, (SELECT nombre FROM proveedores WHERE id = t.proveedor_id) AS proveedor, t.ext_avance, t.ext_nota, t.ext_actualizado,
         t.ext_estado, t.ext_fin_prevista::text AS ext_fin_prevista, t.ext_recibido::text AS ext_recibido, t.ext_entregado_a,
         t.ext_en_obra, t.fijada, ${require('./subcontratas-obra').SQL_CONF('t')} AS subc_conf,
         t.codigo, o.codigo_antiguo AS orden_codigo_antiguo,
         o.proyecto_id, o.id AS orden_id, o.codigo AS orden_codigo, o.color AS orden_color, o.titulo AS orden_titulo,
         o.prioridad, o.partida_id, pa.codigo AS partida_codigo, pa.nombre AS partida, pa.orden AS partida_orden, o.fecha_entrega,
         p.codigo AS proyecto, p.nombre AS proyecto_nombre, p.alias AS proyecto_alias, p.cliente, p.obra,
         (p.estado IS NOT DISTINCT FROM 'cerrado') AS proyecto_cerrado,
         COALESCE((SELECT json_agg(json_build_object('id', r.id, 'nombre', r.nombre, 'tipo', r.tipo) ORDER BY r.tipo, r.nombre)
                     FROM tarea_requisitos tr JOIN recursos r ON r.id = tr.recurso_id
                    WHERE tr.tarea_id = t.id), '[]') AS requisitos,
         COALESCE((SELECT json_agg(json_build_object('id', ti.id, 'nombre', ti.nombre, 'clase', ti.clase, 'cantidad', q.cantidad)
                                   ORDER BY ti.clase, lower(ti.nombre))
                     FROM tarea_requisitos_tipo q JOIN tipos_recurso ti ON ti.id = q.tipo_recurso_id
                    WHERE q.tarea_id = t.id), '[]') AS requisitos_tipo,
         COALESCE((SELECT json_agg(json_build_object('id', k.id, 'nombre', k.nombre, 'cantidad', q.cantidad) ORDER BY k.orden, lower(k.nombre))
                     FROM tarea_capacidades q JOIN capacidades k ON k.id = q.capacidad_id
                    WHERE q.tarea_id = t.id), '[]') AS capacidades,
         COALESCE((SELECT json_agg(json_build_object('id', x.id, 'fecha', x.fecha, 'hora_inicio', x.hora_inicio,
                                                     'duracion_h', x.duracion_h) ORDER BY x.fecha, x.hora_inicio, x.id)
                     FROM tramos x WHERE x.tarea_id = t.id), '[]') AS tramos,
         COALESCE((SELECT sum(duracion_h) FROM tramos x WHERE x.tarea_id = t.id), 0)::float AS horas_planificadas,
         t.duracion_inicial_h::float AS estimado_original, t.hecha_en,
         -- horas reales (del parte) de personas: para comparar con las previstas (estimado × operarios)
         COALESCE((SELECT sum(g.horas) FROM registros g JOIN recursos r ON r.id = g.recurso_id AND r.tipo = 'operario'
                    WHERE g.tarea_id = t.id), 0)::float AS real_h,
         COALESCE((SELECT sum(COALESCE(a.hasta, x.hora_inicio + x.duracion_h) - COALESCE(a.desde, x.hora_inicio))
                     FROM tramos x JOIN tramo_asignaciones a ON a.tramo_id = x.id
                     JOIN recursos r ON r.id = a.recurso_id AND r.tipo = 'operario'
                    WHERE x.tarea_id = t.id), 0)::float AS horas_persona,
         -- tareas que deben ir antes, con el final de su último tramo
         COALESCE((SELECT json_agg(json_build_object(
                     'id', p2.id, 'nombre', p2.nombre, 'codigo', p2.codigo, 'orden_codigo', o2.codigo, 'espera_h', d.espera_h, 'estado', p2.estado,
                     'proveedor', (SELECT nombre FROM proveedores WHERE id = p2.proveedor_id),
                     'duracion_h', p2.duracion_h, 'fin_taller', p2.ext_fin_prevista,
                     'planificadas', (SELECT COALESCE(sum(x.duracion_h), 0) FROM tramos x WHERE x.tarea_id = p2.id),
                     'fin', (SELECT json_build_object('fecha', x.fecha, 'hora', x.hora_inicio + x.duracion_h) FROM tramos x
                              WHERE x.tarea_id = p2.id ORDER BY x.fecha DESC, x.hora_inicio + x.duracion_h DESC LIMIT 1))
                     ORDER BY o2.codigo, p2.orden_en_of)
                     FROM tarea_dependencias d JOIN tareas p2 ON p2.id = d.depende_de_id JOIN ordenes o2 ON o2.id = p2.orden_id
                    WHERE d.tarea_id = t.id), '[]') AS dependencias,
         COALESCE((SELECT json_agg(c.texto ORDER BY c.orden, c.id) FROM proyecto_condiciones c
                    WHERE c.proyecto_id = o.proyecto_id AND NOT c.cumplida), '[]') AS condiciones_pendientes
    FROM tareas t
    JOIN ordenes o ON o.id = t.orden_id
    LEFT JOIN partidas pa ON pa.id = o.partida_id
    LEFT JOIN proyectos p ON p.id = o.proyecto_id`;

// Tramos de un día con sus recursos y la franja efectiva de cada uno
const SQL_TRAMOS_DIA = `
  SELECT tr.id, tr.tarea_id, tr.fecha, tr.hora_inicio, tr.duracion_h, tr.linea_id, tr.cierre,
         (SELECT COALESCE(sum(g.horas), 0)::float FROM registros g WHERE g.tramo_id = tr.id) AS real_h,
         COALESCE((SELECT json_agg(json_build_object(
                     'id', r.id, 'nombre', r.nombre, 'tipo', r.tipo,
                     'desde', COALESCE(a.desde, tr.hora_inicio),
                     'hasta', COALESCE(a.hasta, tr.hora_inicio + tr.duracion_h),
                     'propia', a.desde IS NOT NULL,
                     'tipos', COALESCE((SELECT json_agg(rt.tipo_recurso_id) FROM recurso_tipos rt WHERE rt.recurso_id = r.id), '[]'),
                     'capacidades', COALESCE((SELECT json_agg(rc.capacidad_id) FROM recurso_capacidades rc WHERE rc.recurso_id = r.id AND rc.estado = 'validada'), '[]'))
                     ORDER BY r.tipo, r.nombre)
                     FROM tramo_asignaciones a JOIN recursos r ON r.id = a.recurso_id
                    WHERE a.tramo_id = tr.id), '[]') AS asignados,
         (SELECT json_build_object('estado', fa.estado, 'motivo', fa.motivo, 'pedido_por', (SELECT nombre FROM usuarios WHERE id = fa.pedido_por))
            FROM festivo_autorizaciones fa WHERE fa.tramo_id = tr.id) AS festivo_aut
    FROM tramos tr`;

/* ---------- Empujar: calcula qué tramos del día hay que retrasar ---------- */
// Tras alargar un tramo (o la franja de un operario), los tramos posteriores del mismo día que comparten operario o
// recurso (o área, si es EXCLUSIVA: en las demás caben varios trabajos a la vez) y ahora se solapan se retrasan lo justo,
// en cascada. Lo que pase del fin de jornada se recorta (vuelve a pendientes); si empieza después, se quita.
// Lo ya cerrado en el parte no se mueve ni se quita nunca: es un obstáculo fijo y lo demás salta por encima.
function planEmpuje(base, tramosDia, nombres, exclusivas = new Set()) {
  const fin = (x) => x.hora_inicio + x.duracion_h;
  // lo que ocupa un tramo: [clave (a:área exclusiva / r:recurso), desde, hasta]
  const ocupa = (x) => [...(x.linea_id && exclusivas.has(x.linea_id) ? [[`a${x.linea_id}`, x.hora_inicio, fin(x)]] : []), ...x.asignados.map((r) => [`r${r.id}`, r.desde, r.hasta])];
  const libre = new Map();   // clave -> hora a partir de la que está libre
  const marcar = (x, delta) => { for (const [k, , h] of ocupa(x)) libre.set(k, Math.max(libre.get(k) ?? 0, h + delta)); };
  const cuarto = (d) => Math.ceil(d * 4 - 1e-9) / 4;
  marcar(base, 0);
  const fijos = tramosDia.filter((x) => x.cierre && x.id !== base.id).flatMap(ocupa);

  const cambios = [];
  const siguientes = tramosDia
    .filter((x) => x.id !== base.id && !x.cierre && x.hora_inicio >= base.hora_inicio)
    .sort((a, b) => a.hora_inicio - b.hora_inicio || a.id - b.id);
  for (const x of siguientes) {
    const suyo = ocupa(x);
    let delta = cuarto(Math.max(0, ...suyo.map(([k, d]) => (libre.has(k) ? libre.get(k) - d : 0))));
    if (delta <= 0) continue;
    // si al retrasarlo cae sobre algo cerrado, se pone detrás (cada vuelta deja atrás al menos uno)
    for (let i = 0; i <= fijos.length; i++) {
      const choque = Math.max(0, ...suyo.flatMap(([k, d, h]) => fijos.filter(([fk, fd, fh]) => fk === k && d + delta < fh - 1e-9 && h + delta > fd + 1e-9).map(([, , fh]) => fh - d)));
      if (choque <= delta) break;
      delta = cuarto(choque);
    }

    const ini = x.hora_inicio + delta;
    const limite = Math.max(jornada.fin, fin(x));          // no se recorta lo que ya era horas extra
    const quitar = ini >= limite;
    const dur = quitar ? 0 : Math.min(x.duracion_h, limite - ini);
    cambios.push({
      id: x.id, tarea_id: x.tarea_id, delta, hora_inicio: ini, duracion_h: dur, quitar,
      recorte: quitar ? x.duracion_h : r1(x.duracion_h - dur),
      texto: `${nombres.get(x.tarea_id) || 'Tramo'}: ${hhmm(x.hora_inicio)}–${hhmm(fin(x))} → `
        + (quitar ? 'se quita del día (vuelve a pendientes)'
          : `${hhmm(ini)}–${hhmm(ini + dur)}${dur < x.duracion_h ? ` (recortado ${r1(x.duracion_h - dur)}h, vuelven a pendientes)` : ''}`),
    });
    if (!quitar) marcar(x, delta);   // lo que se quita del día ya no ocupa a nadie
  }
  return cambios;
}

module.exports = function montar(app, asyncH) {
  /* ---------- Cuadrante (un día, una semana o un mes) ---------- */
  // ?fecha=YYYY-MM-DD (un día) o ?desde=YYYY-MM-DD&hasta=YYYY-MM-DD (rango, máx. 62 días)
  app.get('/api/tablero', asyncH(async (req, res) => {
    const desde = leerFecha(req.query.desde ?? req.query.fecha);
    const hasta = req.query.hasta != null ? leerFecha(req.query.hasta) : desde;
    const dias = (Date.parse(hasta) - Date.parse(desde)) / 864e5;
    if (dias < 0 || dias > 62) throw fallo(400, 'Rango de fechas no válido (máx. 62 días)');

    const [lineas, recursos, tareas, tramos, ausencias, festivos, cerrados, fueraPlan, reuniones] = await Promise.all([
      // Áreas fijas activas + obras de proyectos activos (al final, por proyecto)
      // + cualquier área que tenga tramos en el rango (para no perder lo planificado)
      query(`SELECT l.id, l.nombre, l.tipo, (SELECT nombre FROM area_tipos WHERE clave = l.tipo) AS tipo_nombre, l.ubicacion, l.activo, l.proyecto_id, l.exclusiva, l.descripcion, l.equipamiento,
                    COALESCE((SELECT json_agg(json_build_object('id', r.id, 'nombre', r.nombre, 'tipo', r.tipo,
                                'tipos', COALESCE((SELECT json_agg(rt.tipo_recurso_id) FROM recurso_tipos rt WHERE rt.recurso_id = r.id), '[]'))
                                ORDER BY r.nombre)
                                FROM recursos r WHERE r.linea_id = l.id AND r.fijo_area AND r.activo), '[]') AS maquinas,
                    l.departamento_id, d.nombre AS departamento, d.orden AS departamento_orden,
                    CASE WHEN l.obra_id IS NOT NULL THEN COALESCE(${OC.SQL_OBRA_PROYECTOS('l')}, p.codigo) ELSE p.codigo END AS proyecto_codigo,
                    CASE WHEN l.obra_id IS NOT NULL THEN ob.nombre ELSE p.nombre END AS proyecto_nombre, l.obra_id, ob.direccion AS obra_direccion,
                    -- para el filtro del cuadrante y para ir de un proyecto a su fila
                    (SELECT array_agg(px.id) FROM proyectos px WHERE px.estado = 'activo' AND (px.id = l.proyecto_id OR px.obra_id = l.obra_id)) AS proyecto_ids,
                    (SELECT string_agg(concat_ws(' ', px.codigo, px.nombre, px.alias, px.cliente), ' ') FROM proyectos px WHERE px.estado = 'activo' AND (px.id = l.proyecto_id OR px.obra_id = l.obra_id)) AS proyectos_txt,
                    (l.tipo = 'obra') AS es_obra,
                    (l.tipo = 'obra' AND NOT ${OC.SQL_OBRA_ACTIVA('l', 'p')}) AS obra_cerrada,
                    (l.tipo = 'externo') AS es_externo, l.proveedor_id
               FROM lineas l LEFT JOIN proyectos p ON p.id = l.proyecto_id LEFT JOIN obras ob ON ob.id = l.obra_id
                    LEFT JOIN departamentos d ON d.id = l.departamento_id
              WHERE (l.activo AND l.tipo NOT IN ('obra', 'externo'))
                 OR (l.activo AND l.tipo = 'obra' AND ${OC.SQL_OBRA_ACTIVA('l', 'p')})
                 -- talleres externos: solo mientras tienen tareas activas (como las obras)
                 OR (l.tipo = 'externo' AND EXISTS (SELECT 1 FROM tareas t JOIN ordenes o ON o.id = t.orden_id
                       WHERE t.proveedor_id = l.proveedor_id AND t.estado <> 'hecha' AND o.estado = 'abierta' AND NOT t.baja_presupuesto
                         AND NOT EXISTS (SELECT 1 FROM proyectos pc WHERE pc.id = o.proyecto_id AND pc.estado = 'cerrado')))
                 OR EXISTS (SELECT 1 FROM tramos x WHERE x.linea_id = l.id AND x.fecha BETWEEN $1 AND $2)
              ORDER BY CASE l.tipo WHEN 'externo' THEN 2 WHEN 'obra' THEN 1 ELSE 0 END,
                       CASE WHEN l.tipo = 'obra' THEN COALESCE(ob.nombre, p.codigo) END, d.orden NULLS LAST, l.orden, l.nombre`, [desde, hasta]),
      // Recursos activos + los dados de baja que aún tienen algo asignado en el rango
      query(`SELECT id, tipo, nombre, categoria, activo, vinculo, empresa, linea_id, departamento_id,
                    COALESCE((SELECT json_agg(rt.tipo_recurso_id) FROM recurso_tipos rt WHERE rt.recurso_id = r.id), '[]') AS tipos,
                    COALESCE((SELECT json_agg(rc.capacidad_id) FROM recurso_capacidades rc WHERE rc.recurso_id = r.id AND rc.estado = 'validada'), '[]') AS capacidades,
                    (SELECT string_agg(k.nombre, ', ' ORDER BY k.orden) FROM recurso_capacidades rc JOIN capacidades k ON k.id = rc.capacidad_id
                      WHERE rc.recurso_id = r.id AND rc.estado = 'validada') AS capacidades_txt,
                    (SELECT string_agg(ti.nombre, ', ' ORDER BY lower(ti.nombre)) FROM recurso_tipos rt
                       JOIN tipos_recurso ti ON ti.id = rt.tipo_recurso_id WHERE rt.recurso_id = r.id) AS tipos_txt
               FROM recursos r
              WHERE activo OR EXISTS (SELECT 1 FROM tramo_asignaciones a JOIN tramos x ON x.id = a.tramo_id
                                       WHERE a.recurso_id = r.id AND x.fecha BETWEEN $1 AND $2)
              ORDER BY tipo, nombre`, [desde, hasta]),
      // Tareas de OTs abiertas (de proyectos sin cerrar) + las que tienen algún tramo en el rango
      query(`${SQL_TAREAS}
              WHERE (o.estado = 'abierta' AND t.estado <> 'hecha' AND p.estado IS DISTINCT FROM 'cerrado')
                 OR EXISTS (SELECT 1 FROM tramos x WHERE x.tarea_id = t.id AND x.fecha BETWEEN $1 AND $2)
              ORDER BY o.prioridad, o.fecha_entrega NULLS LAST, o.codigo, t.orden_en_of, t.id`, [desde, hasta]),
      query(`${SQL_TRAMOS_DIA} WHERE tr.fecha BETWEEN $1 AND $2 ORDER BY tr.fecha, tr.hora_inicio, tr.id`, [desde, hasta]),
      ausenciasEnRango({ query }, desde, hasta),
      festivosEnRango({ query }, desde, hasta),
      query('SELECT fecha FROM dias_cerrados WHERE fecha BETWEEN $1 AND $2', [desde, hasta]),
      // ✅ lo hecho fuera del plan (mostrador, imprevistos…): apuntes del parte sin tramo
      query(`SELECT g.id, g.fecha::text AS fecha, g.recurso_id, g.desde::float AS desde, g.hasta::float AS hasta, g.horas::float AS horas,
                    g.tipo, g.motivo, g.notas, o.codigo AS ot_codigo, t.nombre AS tarea_nombre
               FROM registros g LEFT JOIN tareas t ON t.id = g.tarea_id LEFT JOIN ordenes o ON o.id = t.orden_id
              WHERE g.tramo_id IS NULL AND g.cita_id IS NULL AND g.fecha BETWEEN $1 AND $2 AND g.desde IS NOT NULL AND g.hasta > g.desde
              ORDER BY g.fecha, g.desde`, [desde, hasta]).catch(() => ({ rows: [] })),
      // 👥 reuniones y citas con hora de cada persona
      require('./reuniones').enTablero(req.usuario, desde, hasta).catch((e) => { console.warn('tablero: reuniones', e.message); return []; }),
    ]);
    const NP = require('./partes').NO_PRODUCTIVO;
    for (const g of fueraPlan.rows) g.que = g.tipo === 'no_productivo' ? (NP[g.motivo] || g.motivo || 'No productivo') : `${g.ot_codigo || ''} ${g.tarea_nombre || ''}`.trim();
    for (const a of ausencias) a.texto = textoAusencia(a);
    const ausDia = ausenciasPorDia([...ausencias, ...reuniones.filter((r) => r.ocupa).map(require('./reuniones').comoAusencia)], desde, hasta);
    const festivoDe = new Map(festivos.map((f) => [f.fecha, f.nombre]));

    // ⭐ prioridad: «Por planificar» y las OTs, por la prioridad del proyecto (y la de la OT dentro)
    await ordenarPorPrioridad(tareas.rows, req.usuario);

    // Cada tramo lleva su número dentro de la tarea ("2 de 3") y su exceso sobre lo estimado
    const porTarea = new Map(tareas.rows.map((t) => [t.id, t]));
    for (const tr of tramos.rows) {
      const t = porTarea.get(tr.tarea_id);
      const i = t ? t.tramos.findIndex((x) => x.id === tr.id) : 0;
      tr.indice = i + 1;
      const acumulado = t ? t.tramos.slice(0, i + 1).reduce((s, x) => s + x.duracion_h, 0) : 0;
      tr.exceso = t ? Math.max(0, Math.min(tr.duracion_h, r1(acumulado - t.duracion_h))) : 0;
      // para verlo rayado: lo que pasa del estimado ORIGINAL (aunque luego se reestimara en el parte)
      const est0 = t ? (t.estimado_original || t.duracion_h) : 0;
      tr.excedente = t ? Math.max(0, Math.min(tr.duracion_h, r1(acumulado - est0))) : 0;
    }
    // Tipos de recurso de los que hay al menos un recurso activo (para distinguir «sin asignar»
    // de «no hay ninguno dado de alta»)
    const tiposDisponibles = new Set(recursos.rows.filter((r) => r.activo).flatMap((r) => r.tipos));
    // Puestos de un solo trabajo a la vez (oficina, máquinas fijas): id → nombre
    const exclusivas = new Map(lineas.rows.filter((l) => l.exclusiva).map((l) => [l.id, l.nombre]));
    // Los conflictos se calculan día a día (un solape solo existe dentro del mismo día)
    const porDia = new Map();
    // capacidades que tiene al menos una persona activa (si nadie la tiene, el aviso es leve: falta marcarla)
    const capacidadesConGente = new Set(recursos.rows.filter((r) => r.activo && r.tipo === 'operario').flatMap((r) => r.capacidades));
    const fijasDe = new Map(lineas.rows.map((l) => [l.id, l.maquinas]));
    const externas = new Set(lineas.rows.filter((l) => l.es_externo).map((l) => l.id));
    for (const tr of tramos.rows) {
      // lo ya cerrado en el parte (o de tareas hechas) no genera avisos
      if (tr.cierre || porTarea.get(tr.tarea_id)?.estado === 'hecha') continue;
      if (!porDia.has(tr.fecha)) porDia.set(tr.fecha, []);
      const t = porTarea.get(tr.tarea_id);
      // las máquinas fijas del área cuentan como asignadas para lo que pide la tarea (p. ej. la sierra de su área)
      const ids = new Set(tr.asignados.map((r) => r.id));
      const fijas = (fijasDe.get(tr.linea_id) || []).filter((m) => !ids.has(m.id)
        && ((t?.requisitos || []).some((q) => q.id === m.id) || (t?.requisitos_tipo || []).some((q) => m.tipos.includes(q.id))))
        .map((m) => ({ ...m, desde: tr.hora_inicio, hasta: tr.hora_inicio + tr.duracion_h, fija: true }));
      // lo que hace un taller externo no ocupa a nadie de aquí: sin avisos de operarios, requisitos ni jornada
      const externa = !!t?.proveedor_id || externas.has(tr.linea_id);
      porDia.get(tr.fecha).push({ ...t, ...tr, externa, asignados: [...tr.asignados, ...fijas], duracion_h_tarea: t?.duracion_h });
    }
    // Horas extra de cada tramo (por persona, fuera de su turno): pendientes / autorizadas / no autorizadas
    const { rows: hx } = await query(
      `SELECT he.id, he.tramo_id, he.recurso_id, r.nombre, he.desde::float AS desde, he.hasta::float AS hasta, he.horas::float AS horas,
              he.estado, he.motivo, he.nota, he.avisado
         FROM horas_extra he JOIN recursos r ON r.id = he.recurso_id WHERE he.tramo_id = ANY($1) ORDER BY r.nombre`,
      [tramos.rows.map((t) => t.id)]);
    const extrasDe = new Map();
    for (const x of hx) extrasDe.set(x.tramo_id, [...(extrasDe.get(x.tramo_id) || []), x]);
    for (const tr of tramos.rows) tr.extras = extrasDe.get(tr.id) || [];
    const conOperarios = new Set(tramos.rows.filter((tr) => tr.asignados.some((r) => r.tipo === 'operario')).map((tr) => tr.id));
    const conflictos = [...porDia].flatMap(([f, lista]) =>
      calcularConflictos(lista, jornada, tiposDisponibles, exclusivas,
        { ausencias: ausDia.get(f), festivo: festivoDe.get(f), fecha: f, capacidadesConGente }).map((c) => ({ ...c, fecha: f })))
      // con operarios, lo de fuera de jornada se mide con el turno de cada uno (horas extra), no con la jornada general
      .filter((c) => !(c.tipo === 'jornada' && c.ids.every((i) => conOperarios.has(i))));
    for (const tr of tramos.rows) {
      if (tr.cierre) continue;
      const pend = tr.extras.filter((x) => x.estado === 'pendiente');
      if (!pend.length) continue;
      const t = porTarea.get(tr.tarea_id);
      const h = Math.round(pend.reduce((s, x) => s + x.horas, 0) * 10) / 10;
      conflictos.push({ tipo: 'horas_extra', ids: [tr.id], fecha: tr.fecha, extra_ids: pend.map((x) => x.id),
        mensaje: `${t ? `${t.codigo || t.orden_codigo} ${t.nombre}` : 'Tramo'}: ${String(h).replace('.', ',')}h extra sin autorizar (${pend.map((x) => x.nombre).join(', ')})` });
    }

    // 📂 Documentación de los operarios asignados (los tipos que mira el cuadrante): caducado ese día o falta
    {
      const opIds = [...new Set(tramos.rows.flatMap((tr) => tr.asignados.filter((r) => r.tipo === 'operario').map((r) => r.id)))];
      const D = require('./documentos');
      // lo que pide cada obra (tramos en una fila de obra): se mira además de lo general
      const { rows: lo } = await query(`SELECT id, obra_id FROM lineas WHERE tipo = 'obra' AND obra_id IS NOT NULL`);
      const obraDe = new Map(lo.map((x) => [x.id, x.obra_id]));
      const pideObra = await D.requisitosOperarioPorObra([...new Set(tramos.rows.map((tr) => obraDe.get(tr.linea_id)).filter(Boolean))]).catch(() => new Map());
      const prob = await D.problemasCuadrante(opIds, [...pideObra.values()].flat()).catch(() => new Map());
      const { rows: [{ ids: generales }] } = await query(`SELECT COALESCE(array_agg(id), '{}') AS ids FROM doc_tipos WHERE activo AND cuadrante AND ambito = 'operario'`).catch(() => ({ rows: [{ ids: [] }] }));
      const hoyD = new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Madrid' }).slice(0, 10);
      for (const tr of tramos.rows) {
        if (tr.cierre || tr.fecha < hoyD || porTarea.get(tr.tarea_id)?.estado === 'hecha') continue;
        const aqui = new Set([...generales, ...(pideObra.get(obraDe.get(tr.linea_id)) || []).map((t) => t.id)]);
        for (const r of tr.asignados.filter((x) => x.tipo === 'operario')) {
          const ps = (prob.get(r.id) || []).filter((p) => aqui.has(p.tipo_id) && (p.falta || p.vence < tr.fecha));
          if (!ps.length) continue;
          const cad = ps.filter((p) => !p.falta); const fal = ps.filter((p) => p.falta);
          conflictos.push({ tipo: 'documentos', ids: [tr.id], fecha: tr.fecha, recurso_id: r.id, leve: !cad.length,
            mensaje: `${r.nombre}: ${[cad.length ? `${cad.map((p) => p.tipo.toLowerCase()).join(', ')} caducado${cad.length > 1 ? 's' : ''}` : '', fal.length ? `falta ${fal.map((p) => p.tipo.toLowerCase()).join(', ')}` : ''].filter(Boolean).join(' · ')}` });
        }
      }
    }

    // Material y herramientas de cada tarea (icono 🧰) y avisos si el material no llega a tiempo
    const llevar = await material.deTareas(tareas.rows.map((t) => t.id));
    for (const t of tareas.rows) t.llevar = llevar.get(t.id) || null;
    const hoyM = new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Madrid' }).slice(0, 10);
    const dm = (f) => `${f.slice(8, 10)}/${f.slice(5, 7)}`;
    const corta = (ls) => ls.slice(0, 3).map((m) => m.descripcion).join(', ') + (ls.length > 3 ? ` y ${ls.length - 3} más` : '');
    for (const tr of tramos.rows) {
      const t = porTarea.get(tr.tarea_id);
      const L = t?.llevar;
      if (!L || tr.cierre || t.estado === 'hecha' || tr.fecha < hoyM) continue;
      const tarde = L.materiales.filter((m) => m.estado === 'pedido' && m.fecha_prevista && m.fecha_prevista > tr.fecha);
      const sinPedir = L.materiales.filter((m) => m.estado === 'por_pedir');
      if (tarde.length) {
        const ult = tarde.reduce((a2, m) => (m.fecha_prevista > a2 ? m.fecha_prevista : a2), tarde[0].fecha_prevista);
        conflictos.push({ tipo: 'material', ids: [tr.id], fecha: tr.fecha,
          mensaje: `${t.codigo || t.orden_codigo} ${t.nombre}: el material llega el ${dm(ult)} (${corta(tarde)})` });
      }
      if (sinPedir.length) {
        conflictos.push({ tipo: 'material', ids: [tr.id], fecha: tr.fecha, leve: true,
          mensaje: `${t.codigo || t.orden_codigo} ${t.nombre}: falta material sin pedir (${corta(sinPedir)})` });
      }
    }

    // Incidencias abiertas (material, transporte, calidad, subcontrata…) que afectan a la tarea: aviso en sus tramos de hoy en adelante
    // ⚡ ruta crítica de los proyectos que salen (holgura en días laborables hasta la entrega)
    const rc = await require('./ruta-critica').calcular([...new Set(tareas.rows.map((t) => t.proyecto_id).filter(Boolean))]).catch((e) => { console.warn('ruta crítica', e.message); return new Map(); });
    for (const t of tareas.rows) { const x = rc.get(t.id); if (x) { t.holgura = x.holgura; t.critica = x.critica; } }
    const incT = await require('./incidencias').porTareas(tareas.rows.map((t) => t.id));
    for (const t of tareas.rows) t.incidencias = incT.get(t.id) || [];
    for (const tr of tramos.rows) {
      const t = porTarea.get(tr.tarea_id);
      if (!t?.incidencias.length || tr.cierre || t.estado === 'hecha' || tr.fecha < hoyM) continue;
      const g = t.incidencias.some((x) => x.gravedad !== 'leve');
      conflictos.push({ tipo: 'incidencia', ids: [tr.id], fecha: tr.fecha, leve: !g, incidencias: t.incidencias.map((x) => x.id),
        mensaje: `${t.codigo || t.orden_codigo} ${t.nombre}: ⚠ ${t.incidencias.slice(0, 2).map((x) => `${x.codigo} ${x.titulo}${x.estado === 'esperando' && x.fecha_acordada ? ` (resuelto el ${dm(x.fecha_acordada)})` : ''}`).join('; ')}${t.incidencias.length > 2 ? ` y ${t.incidencias.length - 2} más` : ''}` });
    }

    // El taller externo dice que termina más tarde de lo planificado: aviso (no se mueve nada solo)
    for (const t of tareas.rows) {
      if (!t.proveedor_id || t.estado === 'hecha' || !t.ext_fin_prevista || !t.tramos.length) continue;
      const ult = t.tramos[t.tramos.length - 1];
      if (t.ext_fin_prevista <= ult.fecha || ult.fecha < desde || ult.fecha > hasta) continue;
      conflictos.push({ tipo: 'retraso_taller', ids: [ult.id], fecha: ult.fecha,
        mensaje: `${t.codigo || t.orden_codigo} ${t.nombre}: ${t.proveedor} dice que termina el ${dm(t.ext_fin_prevista)} (planificado hasta el ${dm(ult.fecha)})` });
    }

    // avance y rendimiento de las OTs y proyectos que aparecen en «Por planificar»
    const ordenIds = [...new Set(tareas.rows.map((t) => t.orden_id))];
    const av = ordenIds.length ? await avance.resumen({ ordenIds }) : { ordenes: {} };
    const proyIds = [...new Set(tareas.rows.map((t) => t.proyecto_id).filter(Boolean))];
    const avP = proyIds.length ? await avance.resumen({ proyectoIds: proyIds }) : { proyectos: {} };
    // situación del producto de cada OT que tiene algo fuera (taller, tarea, avance, hasta cuándo)
    const sit = await require('./externos').situaciones(ordenIds);

    // rango visible: el de todos los turnos activos (+ 2 h para extra)
    const { rows: tu } = await query('SELECT min(inicio)::float AS ini, max(fin)::float AS fin FROM turnos WHERE activo');
    const vista = { ...jornada,
      vistaIni: Math.min(jornada.inicio, tu[0].ini ?? jornada.inicio),
      vistaFin: Math.min(24, Math.max(jornada.vistaFin, (tu[0].fin ?? 0) + 2)) };
    res.json({ fecha: desde, desde, hasta, jornada: vista, lineas: lineas.rows, recursos: recursos.rows,
      tareas: tareas.rows, tramos: tramos.rows, conflictos, ausencias, festivos,
      dias_cerrados: cerrados.rows.map((r) => r.fecha), fuera_plan: fueraPlan.rows, reuniones,
      avance: { ordenes: av.ordenes, proyectos: avP.proyectos }, situaciones: Object.fromEntries(sit) });
  }));

  /* ---------- Crear tramo (soltar una tarea en el calendario) ---------- */
  // Sin duracion_h: ocupa lo pendiente hasta el fin de jornada; el resto queda pendiente.
  // Con recurso_id (soltada en la fila de un operario): se asigna ese recurso y no se heredan otros.
  app.post('/api/tareas/:id/tramos', auth.permiso('planificar'), asyncH(async (req, res) => {
    const tareaId = Number(req.params.id);
    const b = req.body || {};
    const fecha = leerFecha(b.fecha);
    const h = leerHora(b.hora_inicio);
    if (h >= 24) throw fallo(400, 'Hora no válida');

    const out = await tx(async (c) => {
      const { rows: [pc] } = await c.query(`SELECT p.codigo FROM tareas t JOIN ordenes o ON o.id = t.orden_id JOIN proyectos p ON p.id = o.proyecto_id WHERE t.id = $1 AND p.estado = 'cerrado'`, [tareaId]);
      if (pc) throw fallo(409, `El proyecto ${pc.codigo} está cerrado: reábrelo para planificar`);
      const t = await horasTarea(c, tareaId);
      if (t.pendientes <= 0) throw fallo(409, 'Esta tarea ya está planificada entera: estira uno de sus tramos o súbele las horas');
      let dur = b.duracion_h != null ? leerDuracion(b.duracion_h) : Math.min(t.pendientes, cuartoHora(finDelDia(h) - h));
      if (dur <= 0) dur = Math.min(t.pendientes, 0.5);
      if (h + dur > 24) dur = cuartoHora(24 - h);
      const linea = b.linea_id ? Number(b.linea_id) : t.linea_id;
      if (!linea) throw fallo(400, 'La tarea no tiene área por defecto: suéltala en la vista «Áreas» o asígnale un área en Proyectos y OTs');

      const { rows } = await c.query(
        `INSERT INTO tramos (tarea_id, fecha, hora_inicio, duracion_h, linea_id, actualizado_por)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`, [tareaId, fecha, h, dur, linea, req.usuario.id]);
      const tramo = rows[0];

      if (b.recurso_id) {
        await c.query('INSERT INTO tramo_asignaciones (tramo_id, recurso_id, asignado_por) VALUES ($1,$2,$3)',
          [tramo.id, Number(b.recurso_id), req.usuario.id]);
      } else {
        // Continuidad: el tramo nuevo hereda los recursos del último tramo de la tarea
        await c.query(
          `INSERT INTO tramo_asignaciones (tramo_id, recurso_id, asignado_por)
           SELECT $1, a.recurso_id, $3 FROM tramo_asignaciones a
            WHERE a.tramo_id = (SELECT id FROM tramos WHERE tarea_id = $2 AND id <> $1
                                 ORDER BY fecha DESC, hora_inicio DESC, id DESC LIMIT 1)`,
          [tramo.id, tareaId, req.usuario.id]);
      }
      tramo.festivo_aut = await require('./festivos-autorizacion').comprobar(c, tramo.id, fecha, req.usuario, b);
      await registrar(c, req.usuario.id, tareaId, 'planificar', { tramo_id: tramo.id, fecha, hora_inicio: h, duracion_h: dur });
      const ex = await extras.sincronizar(c, tramo.id, req.usuario);
      return { tramo, pendientes: t.pendientes - dur, extras: ex };
    });
    res.status(201).json(out);
  }));

  /* ---------- Mover / cambiar horas de un tramo ---------- */
  // Las horas pueden superar la estimación de la tarea: queda registrado como exceso.
  app.patch('/api/tramos/:id', auth.permiso('planificar'), asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const b = req.body || {};
    const cambios = {};
    if ('fecha' in b) cambios.fecha = leerFecha(b.fecha);
    if ('hora_inicio' in b) cambios.hora_inicio = leerHora(b.hora_inicio);
    if ('linea_id' in b) cambios.linea_id = b.linea_id ? Number(b.linea_id) : null;
    if ('duracion_h' in b) cambios.duracion_h = leerDuracion(b.duracion_h);
    if (!Object.keys(cambios).length) throw fallo(400, 'Nada que cambiar');

    const out = await tx(async (c) => {
      const { rows: prev } = await c.query('SELECT * FROM tramos WHERE id = $1 FOR UPDATE', [id]);
      if (!prev.length) throw fallo(404, 'Tramo no encontrado');
      const ini = cambios.hora_inicio ?? prev[0].hora_inicio;
      const dur = cambios.duracion_h ?? prev[0].duracion_h;
      if (ini + dur > 24) throw fallo(400, 'El tramo no puede pasar de medianoche');

      const cols = Object.keys(cambios);
      const { rows } = await c.query(
        `UPDATE tramos SET ${cols.map((k, i) => `${k} = $${i + 2}`).join(', ')}, actualizado_por = $${cols.length + 2}
          WHERE id = $1 RETURNING *`, [id, ...cols.map((k) => cambios[k]), req.usuario.id]);

      // Al mover el tramo entero (sin cambiar sus horas) las franjas se desplazan con él;
      // al redimensionar, se quedan donde estaban y solo se recortan a los nuevos límites.
      if ('fecha' in cambios) await require('./festivos-autorizacion').comprobar(c, id, cambios.fecha, req.usuario, b);
      const soloMover = 'hora_inicio' in cambios && !('duracion_h' in cambios);
      await ajustarFranjas(c, id, soloMover ? ini - prev[0].hora_inicio : 0);
      const partido = 'fecha' in cambios || 'hora_inicio' in cambios || 'duracion_h' in cambios ? await partir.revisar(c, id, req.usuario) : null;   // ✂️ si interrumpía a otra tarea

      const t = await horasTarea(c, prev[0].tarea_id);
      await registrar(c, req.usuario.id, prev[0].tarea_id, 'mover', { tramo_id: id, ...cambios });
      // Lo que pase de lo estimado NO cambia la estimación: queda como excedente sin estimar (rayado en el cuadrante)
      const ex = await extras.sincronizar(c, id, req.usuario);
      return { ...rows[0], exceso: Math.max(0, r1(-t.pendientes)), extras: ex, partido };
    });
    res.json(out);
  }));

  /* ---------- Quitar un tramo (sus horas vuelven a pendientes) ---------- */
  app.delete('/api/tramos/:id', auth.permiso('planificar'), asyncH(async (req, res) => {
    const id = Number(req.params.id);
    await tx(async (c) => {
      await partir.soltar(c, id, req.usuario);   // ✂️ lo que interrumpía vuelve a estar entero
      const { rows } = await c.query('DELETE FROM tramos WHERE id = $1 RETURNING tarea_id, fecha, duracion_h', [id]);
      if (!rows.length) throw fallo(404, 'Tramo no encontrado');
      await registrar(c, req.usuario.id, rows[0].tarea_id, 'desplanificar', { tramo_id: id, fecha: rows[0].fecha, duracion_h: rows[0].duracion_h });
    });
    res.json({ ok: true });
  }));

  /* ---------- Empujar lo siguiente (vista previa y aplicar) ---------- */
  app.post('/api/tramos/:id/empujar', auth.permiso('planificar'), asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const aplicar = !!req.body?.aplicar;

    const out = await tx(async (c) => {
      const { rows: b } = await c.query('SELECT fecha FROM tramos WHERE id = $1', [id]);
      if (!b.length) throw fallo(404, 'Tramo no encontrado');
      // al aplicar se bloquea el día antes de leerlo: lo que alguien cierre mientras tanto en el parte ya se ve cerrado
      if (aplicar) await c.query('SELECT 1 FROM tramos WHERE fecha = $1 ORDER BY id FOR UPDATE', [b[0].fecha]);
      const { rows: dia } = await c.query(`${SQL_TRAMOS_DIA} WHERE tr.fecha = $1`, [b[0].fecha]);
      const { rows: exc } = await c.query('SELECT id FROM lineas WHERE exclusiva');
      const { rows: nom } = await c.query(
        `SELECT t.id, o.codigo || ' ' || t.nombre AS n FROM tareas t JOIN ordenes o ON o.id = t.orden_id
          WHERE t.id IN (SELECT tarea_id FROM tramos WHERE fecha = $1)`, [b[0].fecha]);
      const base = dia.find((x) => x.id === id);
      if (!base) throw fallo(404, 'Tramo no encontrado');
      const cambios = planEmpuje(base, dia, new Map(nom.map((r) => [r.id, r.n])), new Set(exc.map((l) => l.id)));

      if (aplicar) {
        for (const x of cambios) {
          if (x.quitar) {
            await c.query('DELETE FROM tramos WHERE id = $1', [x.id]);
          } else {
            await c.query('UPDATE tramos SET hora_inicio = $2, duracion_h = $3, actualizado_por = $4 WHERE id = $1',
              [x.id, x.hora_inicio, x.duracion_h, req.usuario.id]);
            await ajustarFranjas(c, x.id, x.delta);
            await extras.sincronizar(c, x.id, req.usuario);
          }
          await registrar(c, req.usuario.id, x.tarea_id, 'empujar',
            { tramo_id: x.id, por_tramo: id, delta: x.delta, recorte: x.recorte, quitado: x.quitar });
        }
      }
      return { aplicado: aplicar, cambios };
    });
    res.json(out);
  }));

  /* ---------- Repartir lo pendiente en los días laborables siguientes ---------- */
  // Mismo área y mismos recursos que el tramo de referencia, una jornada por día (o horas_dia).
  app.post('/api/tramos/:id/repartir', auth.permiso('planificar'), asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const horasDia = req.body?.horas_dia != null ? leerDuracion(req.body.horas_dia) : jornada.horas;
    if (horasDia > jornada.vistaFin - jornada.inicio) throw fallo(400, 'Más horas por día de las que caben en el cuadrante');

    const out = await tx(async (c) => {
      const { rows: ref } = await c.query('SELECT * FROM tramos WHERE id = $1', [id]);
      if (!ref.length) throw fallo(404, 'Tramo no encontrado');
      const base = ref[0];
      const t = await horasTarea(c, base.tarea_id);
      if (t.pendientes <= 0) throw fallo(409, 'No quedan horas pendientes en esta tarea');

      const { rows: recursos } = await c.query('SELECT recurso_id FROM tramo_asignaciones WHERE tramo_id = $1', [id]);
      let pendientes = t.pendientes;
      const [y, m, d] = base.fecha.split('-').map(Number);
      const dia = new Date(Date.UTC(y, m - 1, d));
      const creados = [];
      // festivos y ausencias de los próximos meses: no se planifica en festivo y quien falta
      // todo el día no se asigna ese día
      const horizonte = new Date(dia.getTime() + 200 * 864e5).toISOString().slice(0, 10);
      const festivos = new Set((await festivosEnRango(c, base.fecha, horizonte)).map((f) => f.fecha));
      const ausDia = ausenciasPorDia(await ausenciasEnRango(c, base.fecha, horizonte), base.fecha, horizonte);
      const saltados = [];
      while (pendientes > 0 && creados.length < 60) {
        dia.setUTCDate(dia.getUTCDate() + 1);
        const sem = dia.getUTCDay();
        if (sem === 0 || sem === 6) continue; // fin de semana
        const fecha = dia.toISOString().slice(0, 10);
        if (festivos.has(fecha)) { saltados.push(fecha); continue; }
        const faltan = ausDia.get(fecha) || new Map();
        const presentes = recursos.filter((r) => !(faltan.get(r.recurso_id) || []).some((a) => a.hora_desde == null));
        const dur = Math.min(pendientes, horasDia);
        const { rows } = await c.query(
          `INSERT INTO tramos (tarea_id, fecha, hora_inicio, duracion_h, linea_id, actualizado_por)
           VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, fecha`,
          [base.tarea_id, fecha, jornada.inicio, dur, base.linea_id, req.usuario.id]);
        for (const r of presentes) {
          await c.query('INSERT INTO tramo_asignaciones (tramo_id, recurso_id, asignado_por) VALUES ($1,$2,$3)',
            [rows[0].id, r.recurso_id, req.usuario.id]);
        }
        await extras.sincronizar(c, rows[0].id, req.usuario);
        if (presentes.length < recursos.length) rows[0].sin = recursos.length - presentes.length;
        creados.push(rows[0]);
        pendientes -= dur;
      }
      await registrar(c, req.usuario.id, base.tarea_id, 'repartir', { desde: base.fecha, tramos: creados.length, horas_dia: horasDia });
      return { creados: creados.length, hasta: creados.at(-1)?.fecha, pendientes, festivos_saltados: saltados,
        dias_con_ausencias: creados.filter((x) => x.sin).length };
    });
    res.status(201).json(out);
  }));

  /* ---------- Recursos de un tramo y su franja ---------- */
  async function leerFranja(c, tramoId, b) {
    const { rows } = await c.query('SELECT tarea_id, hora_inicio, duracion_h FROM tramos WHERE id = $1', [tramoId]);
    if (!rows.length) throw fallo(404, 'Tramo no encontrado');
    const t = rows[0];
    let desde = null, hasta = null;
    if (b.desde != null || b.hasta != null) {
      desde = b.desde != null ? leerHora(b.desde, 'Hora de inicio') : t.hora_inicio;
      hasta = b.hasta != null ? leerHora(b.hasta, 'Hora de fin') : t.hora_inicio + t.duracion_h;
      if (desde < t.hora_inicio || hasta > t.hora_inicio + t.duracion_h) {
        throw fallo(400, `La franja debe estar dentro del tramo (${hhmm(t.hora_inicio)}–${hhmm(t.hora_inicio + t.duracion_h)}). Para más horas, estira el tramo.`);
      }
      if (hasta - desde < 0.25) throw fallo(400, 'La franja debe ser de al menos 15 minutos');
      if (desde === t.hora_inicio && hasta === t.hora_inicio + t.duracion_h) { desde = null; hasta = null; }
    }
    return { tarea_id: t.tarea_id, desde, hasta };
  }

  app.post('/api/tramos/:id/asignaciones', auth.permiso('planificar'), asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const recursoId = Number(req.body?.recurso_id);
    if (!Number.isInteger(recursoId) || recursoId <= 0) throw fallo(400, 'Falta el recurso a asignar');
    await tx(async (c) => {
      const { rows: rec } = await c.query('SELECT 1 FROM recursos WHERE id = $1', [recursoId]);
      if (!rec.length) throw fallo(404, 'Ese recurso ya no existe; recarga la página');
      const f = await leerFranja(c, id, req.body || {});
      await c.query(
        `INSERT INTO tramo_asignaciones (tramo_id, recurso_id, asignado_por, desde, hasta) VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT DO NOTHING`, [id, recursoId, req.usuario.id, f.desde, f.hasta]);
      await registrar(c, req.usuario.id, f.tarea_id, 'asignar', { tramo_id: id, recurso_id: recursoId, desde: f.desde, hasta: f.hasta });
      return extras.sincronizar(c, id, req.usuario);
    }).then((ex) => res.status(201).json({ ok: true, extras: ex }));
    return;
  }));

  // Cambiar la franja de un recurso ({desde, hasta}) o pasarla a otro recurso ({recurso_id})
  app.patch('/api/tramos/:id/asignaciones/:recursoId', auth.permiso('planificar'), asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const recursoId = Number(req.params.recursoId);
    const b = req.body || {};
    await tx(async (c) => {
      const { rows: prev } = await c.query('SELECT * FROM tramo_asignaciones WHERE tramo_id = $1 AND recurso_id = $2 FOR UPDATE', [id, recursoId]);
      if (!prev.length) throw fallo(404, 'Ese recurso no está en el tramo');
      const tieneFranja = 'desde' in b || 'hasta' in b;
      const f = tieneFranja ? await leerFranja(c, id, b)
        : { desde: prev[0].desde, hasta: prev[0].hasta, tarea_id: (await c.query('SELECT tarea_id FROM tramos WHERE id = $1', [id])).rows[0].tarea_id };
      const nuevo = b.recurso_id ? Number(b.recurso_id) : recursoId;
      if (nuevo !== recursoId) {
        const { rows: ya } = await c.query('SELECT 1 FROM tramo_asignaciones WHERE tramo_id = $1 AND recurso_id = $2', [id, nuevo]);
        if (ya.length) throw fallo(409, 'Ese recurso ya está en este tramo');
      }
      await c.query(
        `UPDATE tramo_asignaciones SET recurso_id = $3, desde = $4, hasta = $5, asignado_por = $6
          WHERE tramo_id = $1 AND recurso_id = $2`, [id, recursoId, nuevo, f.desde, f.hasta, req.usuario.id]);
      await partir.revisar(c, id, req.usuario);
      await registrar(c, req.usuario.id, f.tarea_id, nuevo !== recursoId ? 'reasignar' : 'franja',
        { tramo_id: id, recurso_id: recursoId, nuevo_recurso_id: nuevo, desde: f.desde, hasta: f.hasta });
      return extras.sincronizar(c, id, req.usuario);
    }).then((ex) => res.json({ ok: true, extras: ex }));
    return;
  }));

  app.delete('/api/tramos/:id/asignaciones/:recursoId', auth.permiso('planificar'), asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const recursoId = Number(req.params.recursoId);
    await tx(async (c) => {
      const { rows } = await c.query('SELECT tarea_id FROM tramos WHERE id = $1', [id]);
      if (!rows.length) throw fallo(404, 'Tramo no encontrado');
      await c.query('DELETE FROM tramo_asignaciones WHERE tramo_id = $1 AND recurso_id = $2', [id, recursoId]);
      await partir.revisar(c, id, req.usuario);
      await registrar(c, req.usuario.id, rows[0].tarea_id, 'quitar', { tramo_id: id, recurso_id: recursoId });
      await extras.sincronizar(c, id, req.usuario);
    });
    res.json({ ok: true });
  }));
};

module.exports.planEmpuje = planEmpuje;
