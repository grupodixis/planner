// Pantalla "Proyectos y OTs": alta y edición de proyectos, órdenes de trabajo y sus tareas.
const { query, tx } = require('./db');
const auth = require('./auth');
const avance = require('./avance');

const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;
const COLORES = ['#5aa9f0', '#e08a2a', '#4fb35f', '#b79cf2', '#e57ac4', '#6fcfc0', '#e0c341', '#f07070'];

const fallo = (status, msg) => Object.assign(new Error(msg), { status });

// [{id, cantidad}] → validado; null si no viene
function leerRequisitosTipo(v) {
  if (!Array.isArray(v)) return null;
  return v.map((q) => {
    const id = Number(typeof q === 'object' ? q.id : q);
    const cantidad = Number(typeof q === 'object' && q.cantidad != null ? q.cantidad : 1);
    if (!id) throw fallo(400, 'Tipo de recurso no válido');
    if (!Number.isInteger(cantidad) || cantidad < 1 || cantidad > 50) throw fallo(400, 'Cantidad no válida (1–50)');
    return { id, cantidad };
  });
}

function texto(v, max, obligatorio, campo) {
  const s = String(v ?? '').trim();
  if (obligatorio && !s) throw fallo(400, `${campo} es obligatorio`);
  if (s.length > max) throw fallo(400, `${campo}: máximo ${max} caracteres`);
  return s || null;
}

// Construye "SET a = $2, b = $3" a partir de un objeto de cambios
function sets(obj) {
  const cols = Object.keys(obj);
  return { sql: cols.map((k, i) => `${k} = $${i + 2}`).join(', '), vals: cols.map((k) => obj[k]), n: cols.length };
}

async function siguienteCodigo(prefijo) {
  const { rows } = await query(
    `SELECT COALESCE(max(substring(codigo FROM '^${prefijo}-(\\d+)$')::int), 0) + 1 AS n
       FROM ${prefijo === 'OT' ? 'ordenes' : 'proyectos'}`);
  const ancho = prefijo === 'OT' ? 4 : 3;
  return `${prefijo}-${String(rows[0].n).padStart(ancho, '0')}`;
}

module.exports = function montar(app, asyncH) {
  /* ---------- Catálogo para formularios ---------- */
  app.get('/api/catalogo', asyncH(async (req, res) => {
    const [areas, recursos, tipos, departamentos, talleres, capacidades, subcontratas] = await Promise.all([
      query(`SELECT l.id, l.nombre, l.tipo, l.proyecto_id, l.departamento_id, d.nombre AS departamento, l.proveedor_id
               FROM lineas l LEFT JOIN proyectos p ON p.id = l.proyecto_id LEFT JOIN departamentos d ON d.id = l.departamento_id
              WHERE l.activo AND (l.tipo <> 'obra' OR ${require('./obras-clientes').SQL_OBRA_ACTIVA('l', 'p')}) AND l.tipo <> 'externo'
              ORDER BY (l.tipo = 'obra'), d.orden NULLS LAST, l.orden, l.nombre`),
      query('SELECT id, tipo, nombre FROM recursos WHERE activo ORDER BY tipo, nombre'),
      query(`SELECT t.id, t.clase, t.nombre, t.familia, t.uso,
                    (SELECT count(*)::int FROM recurso_tipos rt JOIN recursos r ON r.id = rt.recurso_id AND r.activo
                      WHERE rt.tipo_recurso_id = t.id) AS recursos
               FROM tipos_recurso t ORDER BY t.clase, t.familia NULLS LAST, lower(t.nombre)`),
      query('SELECT id, clave, nombre FROM departamentos ORDER BY orden, nombre'),
      query('SELECT id, nombre, email, telefono FROM proveedores WHERE activo AND (taller_externo OR transportista) ORDER BY transportista, lower(nombre)'),
      query(`SELECT k.id, k.familia, k.nombre,
                    (SELECT count(*)::int FROM recurso_capacidades rc JOIN recursos r ON r.id = rc.recurso_id AND r.activo
                      WHERE rc.capacidad_id = k.id AND rc.estado = 'validada') AS personas
               FROM capacidades k ORDER BY k.orden, lower(k.nombre)`),
      query('SELECT id, nombre, email, telefono FROM proveedores WHERE activo ORDER BY lower(nombre)'),
    ]);
    res.json({ areas: areas.rows, recursos: recursos.rows, tipos: tipos.rows, departamentos: departamentos.rows,
      talleres: talleres.rows, subcontratas: subcontratas.rows, capacidades: capacidades.rows, colores: COLORES, jornada_h: require('./config').jornada.horas });
  }));

  /* ---------- Proyectos ---------- */
  function leerProyecto(b, parcial) {
    const p = {};
    if (!parcial || 'codigo' in b) p.codigo = texto(b.codigo, 30, false, 'Código');
    if (!parcial || 'nombre' in b) p.nombre = texto(b.nombre, 120, true, 'El nombre');
    // alias: como se le llama en el taller; escrito a mano queda fijo (vacío = vuelve a calcularse de la obra y el cliente)
    if ('alias' in b) { p.alias = texto(b.alias, 40, false, 'Alias'); p.alias_auto = !p.alias; }
    for (const [k, max] of [['cliente', 120], ['obra', 200], ['notas', 2000]]) {
      if (!parcial || k in b) p[k] = texto(b[k], max, false, k);
    }
    if ('estado' in b) {
      if (!['activo', 'cerrado'].includes(b.estado)) throw fallo(400, 'Estado no válido');
      p.estado = b.estado;
    }
    // a cargo del proyecto: su encargado lo ve y lo reparte en el móvil (equipo.ambito)
    if ('responsable_id' in b) p.responsable_id = b.responsable_id === '' || b.responsable_id == null ? null : Number(b.responsable_id) || null;
    return p;
  }
  // quién puede quedar a cargo de un proyecto: personas activas que reparten trabajo o llevan proyectos
  app.get('/api/proyectos-responsables', asyncH(async (req, res) => {
    // una persona, una vez: si tiene cuenta del ordenador y del móvil (mismo operario), sale la primera
    const { rows } = await query(`SELECT DISTINCT ON (COALESCE(u.recurso_id::text, 'u' || u.id)) u.id, u.nombre FROM usuarios u WHERE u.activo
        AND (${auth.SQL_PERMISOS}) && ARRAY['asignar_equipo','planificar','proyectos']::text[]
      ORDER BY COALESCE(u.recurso_id::text, 'u' || u.id), (u.email IS NULL), u.id`);
    rows.sort((a, b) => a.nombre.localeCompare(b.nombre));
    res.json(rows);
  }));

  app.get('/api/proyectos', asyncH(async (req, res) => {
    const { rows } = await query(
      `SELECT p.*,
              (SELECT count(*)::int FROM ordenes o WHERE o.proyecto_id = p.id) AS ots,
              (SELECT count(*)::int FROM ordenes o WHERE o.proyecto_id = p.id AND o.estado = 'abierta') AS ots_abiertas,
              COALESCE((SELECT json_agg(json_build_object('id', c.id, 'texto', c.texto, 'cumplida', c.cumplida,
                                                          'cumplida_en', c.cumplida_en, 'cumplida_por', u.nombre) ORDER BY c.orden, c.id)
                          FROM proyecto_condiciones c LEFT JOIN usuarios u ON u.id = c.cumplida_por
                         WHERE c.proyecto_id = p.id), '[]') AS condiciones,
              (SELECT json_build_object('creado', i.creado, 'usuario', u.nombre, 'origen', i.origen)
                 FROM importaciones i LEFT JOIN usuarios u ON u.id = i.usuario_id
                WHERE i.proyecto_id = p.id ORDER BY i.creado DESC LIMIT 1) AS ultima_importacion,
              (SELECT json_build_object('id', o.id, 'nombre', o.nombre, 'direccion', o.direccion, 'localidad', o.localidad,
                       'contacto', o.contacto, 'telefono', o.telefono, 'acceso', o.acceso,
                       'otros', (SELECT count(*)::int FROM proyectos px WHERE px.obra_id = o.id AND px.id <> p.id))
                 FROM obras o WHERE o.id = p.obra_id) AS obra_ficha,
              (SELECT json_build_object('id', k.id, 'nombre', k.nombre, 'cif', k.cif, 'telefono', k.telefono, 'email', k.email)
                 FROM clientes k WHERE k.id = p.cliente_id) AS cliente_ficha
         FROM proyectos p
        ORDER BY (p.estado = 'activo') DESC, p.codigo DESC`);
    const av = await avance.resumen({ proyectoIds: rows.map((p) => p.id) });
    for (const p of rows) p.avance = av.proyectos[p.id] || null;
    res.json(rows);
  }));

  app.post('/api/proyectos', auth.permiso('proyectos'), asyncH(async (req, res) => {
    const p = leerProyecto(req.body || {}, false);
    p.codigo = p.codigo || await require('./expedientes').codigoProyecto();
    const { rows } = await query(
      `INSERT INTO proyectos (codigo, nombre, cliente, obra, notas) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [p.codigo, p.nombre, p.cliente, p.obra, p.notas]);
    // obra y cliente de su ficha (si vienen) o a partir del texto
    const oc = require('./obras-clientes');
    await tx(async (c) => {
      if (req.body?.obra_id) await oc.asignarObra(c, rows[0].id, Number(req.body.obra_id));
      if (req.body?.cliente_id) await oc.asignarCliente(c, rows[0].id, Number(req.body.cliente_id));
      await oc.adoptar(c, rows[0].id);
    });
    await require('./alias-proyecto').rellenar({ ids: [rows[0].id] }).catch(() => {});
    res.status(201).json(rows[0]);
  }));

  app.patch('/api/proyectos/:id', auth.permiso('proyectos'), asyncH(async (req, res) => {
    const p = leerProyecto(req.body || {}, true);
    if ('codigo' in p && !p.codigo) throw fallo(400, 'El código no puede quedar vacío');
    const s = sets(p);
    if (!s.n) throw fallo(400, 'Nada que cambiar');
    const { rows } = await query(`UPDATE proyectos SET ${s.sql} WHERE id = $1 RETURNING *`, [Number(req.params.id), ...s.vals]);
    if (!rows.length) throw fallo(404, 'Proyecto no encontrado');
    if (p.obra || p.cliente) await tx((c) => require('./obras-clientes').adoptar(c, rows[0].id));
    // alias automático: se rehace si cambian obra o cliente (o si se ha borrado el escrito a mano)
    if ('obra' in p || 'cliente' in p || ('alias' in p && !p.alias)) {
      await require('./alias-proyecto').rellenar({ ids: [rows[0].id], rehacer: true }).catch(() => {});
      return res.json((await query('SELECT * FROM proyectos WHERE id = $1', [rows[0].id])).rows[0]);
    }
    res.json(rows[0]);
  }));

  app.delete('/api/proyectos/:id', auth.permiso('proyectos'), asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const { rows } = await query('SELECT count(*)::int AS n FROM ordenes WHERE proyecto_id = $1', [id]);
    if (rows[0].n) throw fallo(409, 'El proyecto tiene OTs: ciérralo en lugar de borrarlo');
    // (su obra sigue: es una ficha propia y puede tener otros proyectos)
    await query('DELETE FROM proyectos WHERE id = $1', [id]);
    res.json({ ok: true });
  }));

  /* ---------- Condiciones previas del proyecto (pago, RAL, pilares…) ---------- */
  app.post('/api/proyectos/:id/condiciones', auth.permiso('proyectos'), asyncH(async (req, res) => {
    const textoC = texto(req.body?.texto, 200, true, 'El texto');
    const { rows } = await query(
      `INSERT INTO proyecto_condiciones (proyecto_id, texto, orden)
       VALUES ($1, $2, COALESCE((SELECT max(orden) FROM proyecto_condiciones WHERE proyecto_id = $1), 0) + 1) RETURNING *`,
      [Number(req.params.id), textoC]);
    res.status(201).json(rows[0]);
  }));

  app.patch('/api/condiciones/:id', auth.permiso('proyectos'), asyncH(async (req, res) => {
    const b = req.body || {};
    const id = Number(req.params.id);
    if ('texto' in b) await query('UPDATE proyecto_condiciones SET texto = $2 WHERE id = $1', [id, texto(b.texto, 200, true, 'El texto')]);
    if ('cumplida' in b) {
      await query(`UPDATE proyecto_condiciones SET cumplida = $2, cumplida_por = CASE WHEN $2 THEN $3::int END,
                          cumplida_en = CASE WHEN $2 THEN now() END WHERE id = $1`, [id, !!b.cumplida, req.usuario.id]);
    }
    const { rows } = await query('SELECT * FROM proyecto_condiciones WHERE id = $1', [id]);
    if (!rows.length) throw fallo(404, 'Condición no encontrada');
    res.json(rows[0]);
  }));

  app.delete('/api/condiciones/:id', auth.permiso('proyectos'), asyncH(async (req, res) => {
    await query('DELETE FROM proyecto_condiciones WHERE id = $1', [Number(req.params.id)]);
    res.json({ ok: true });
  }));

  /* ---------- Partidas (nivel entre proyecto y OT) ---------- */
  app.get('/api/partidas', asyncH(async (req, res) => {
    const proyecto = Number(req.query.proyecto_id);
    if (!proyecto) throw fallo(400, 'Falta proyecto_id');
    const { rows } = await query(
      `SELECT pa.*,
              (SELECT count(*)::int FROM ordenes o WHERE o.partida_id = pa.id) AS ots,
              (SELECT COALESCE(sum(t.duracion_h), 0)::float FROM ordenes o JOIN tareas t ON t.orden_id = o.id
                WHERE o.partida_id = pa.id) AS horas,
              (SELECT COALESCE(sum(x.duracion_h), 0)::float FROM ordenes o JOIN tareas t ON t.orden_id = o.id
                 JOIN tramos x ON x.tarea_id = t.id WHERE o.partida_id = pa.id) AS horas_planificadas,
              (SELECT count(*)::int FROM partida_escandallo e WHERE e.partida_id = pa.id) AS n_escandallo,
              (SELECT count(*)::int FROM piezas z WHERE z.partida_id = pa.id AND z.activa) AS n_piezas,
              (SELECT count(*)::int FROM piezas z WHERE z.partida_id = pa.id AND z.activa AND z.estado = 'montada') AS n_piezas_montadas,
              (SELECT count(*)::int FROM partida_escandallo e WHERE e.partida_id = pa.id
                  AND e.cantidad > COALESCE((SELECT sum(m.cantidad) FROM tarea_material m WHERE m.escandallo_id = e.id), 0)) AS sin_asignar
         FROM partidas pa WHERE pa.proyecto_id = $1 ORDER BY pa.orden, pa.id`, [proyecto]);
    const av = await avance.resumen({ proyectoIds: [proyecto] });
    for (const pa of rows) pa.avance = av.partidas[pa.id] || null;
    res.json(rows);
  }));

  function leerPartida(b, parcial) {
    const p = {};
    if (!parcial || 'codigo' in b) p.codigo = texto(b.codigo, 30, false, 'Código');
    if (!parcial || 'nombre' in b) p.nombre = texto(b.nombre, 120, true, 'El nombre de la partida');
    return p;
  }

  app.post('/api/partidas', auth.permiso('proyectos'), asyncH(async (req, res) => {
    const b = req.body || {};
    const proyecto = Number(b.proyecto_id);
    if (!proyecto) throw fallo(400, 'Falta el proyecto');
    const p = leerPartida(b, false);
    const { rows } = await query(
      `INSERT INTO partidas (proyecto_id, codigo, nombre, orden)
       VALUES ($1, $2, $3, COALESCE((SELECT max(orden) FROM partidas WHERE proyecto_id = $1), 0) + 1) RETURNING *`,
      [proyecto, p.codigo, p.nombre]);
    res.status(201).json(rows[0]);
  }));

  app.patch('/api/partidas/:id', auth.permiso('proyectos'), asyncH(async (req, res) => {
    const p = leerPartida(req.body || {}, true);
    const s = sets(p);
    if (!s.n) throw fallo(400, 'Nada que cambiar');
    const { rows } = await query(`UPDATE partidas SET ${s.sql} WHERE id = $1 RETURNING *`, [Number(req.params.id), ...s.vals]);
    if (!rows.length) throw fallo(404, 'Partida no encontrada');
    res.json(rows[0]);
  }));

  // Solo se borra una partida vacía (sin OTs)
  app.delete('/api/partidas/:id', auth.permiso('proyectos'), asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const { rows } = await query('SELECT count(*)::int AS n FROM ordenes WHERE partida_id = $1', [id]);
    if (rows[0].n) throw fallo(409, `La partida tiene ${rows[0].n} OT(s): muévelas a otra partida antes de borrarla`);
    const { rows: [pa] } = await query('SELECT codigo, nombre, proyecto_id FROM partidas WHERE id = $1', [id]);
    const t = `Partida «${[pa?.codigo, pa?.nombre].filter(Boolean).join(' ')}» borrada`;
    const d = await require('./papelera').capturar('partidas', id, { titulo: t, url: pa ? `/proyectos.html?p=${pa.proyecto_id}` : null, permiso: 'proyectos', usuario: req.usuario });
    await query('DELETE FROM partidas WHERE id = $1', [id]);
    res.json({ ok: true, _deshacer: require('./papelera').aviso(d, t) });
  }));

  app.put('/api/proyectos/:id/partidas/orden', auth.permiso('proyectos'), asyncH(async (req, res) => {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(Number) : [];
    await tx(async (c) => {
      for (let i = 0; i < ids.length; i++) {
        await c.query('UPDATE partidas SET orden = $3 WHERE id = $1 AND proyecto_id = $2', [ids[i], Number(req.params.id), i + 1]);
      }
    });
    res.json({ ok: true });
  }));

  /* ---------- Órdenes de trabajo ---------- */
  function leerOT(b, parcial) {
    const o = {};
    if (!parcial || 'codigo' in b) o.codigo = texto(b.codigo, 30, false, 'Código');
    if (!parcial || 'titulo' in b) o.titulo = texto(b.titulo, 120, true, 'El título');
    if (!parcial || 'descripcion' in b) o.descripcion = texto(b.descripcion, 4000, false, 'Descripción');
    if (!parcial || 'partida_id' in b) o.partida_id = b.partida_id ? Number(b.partida_id) : null;
    if (!parcial || 'proyecto_id' in b) o.proyecto_id = b.proyecto_id ? Number(b.proyecto_id) : null;
    if (!parcial || 'prioridad' in b) {
      const pr = Number(b.prioridad ?? 3);
      if (![1, 2, 3, 4].includes(pr)) throw fallo(400, 'Prioridad no válida');
      o.prioridad = pr;
    }
    if (!parcial || 'fecha_entrega' in b) {
      if (b.fecha_entrega && !FECHA_RE.test(b.fecha_entrega)) throw fallo(400, 'Fecha de entrega no válida');
      o.fecha_entrega = b.fecha_entrega || null;
    }
    if ('color' in b) {
      if (!/^#[0-9a-f]{6}$/i.test(b.color)) throw fallo(400, 'Color no válido');
      o.color = b.color;
    }
    if ('estado' in b) {
      if (!['abierta', 'cerrada'].includes(b.estado)) throw fallo(400, 'Estado no válido');
      o.estado = b.estado;
    }
    return o;
  }

  const SQL_RESUMEN_OT = `
    SELECT o.*, p.codigo AS proyecto_codigo, p.nombre AS proyecto_nombre,
           pa.codigo AS partida_codigo, pa.nombre AS partida_nombre, pa.orden AS partida_orden,
           (SELECT count(*)::int FROM tareas t WHERE t.orden_id = o.id) AS tareas,
           (SELECT count(*)::int FROM tareas t WHERE t.orden_id = o.id
              AND (SELECT COALESCE(sum(x.duracion_h), 0) FROM tramos x WHERE x.tarea_id = t.id) >= t.duracion_h) AS planificadas,
           (SELECT COALESCE(sum(x.duracion_h), 0)::float FROM tramos x JOIN tareas t ON t.id = x.tarea_id
             WHERE t.orden_id = o.id) AS horas_planificadas,
           (SELECT count(*)::int FROM tareas t WHERE t.orden_id = o.id AND t.estado = 'hecha') AS hechas,
           (SELECT COALESCE(sum(duracion_h), 0)::float FROM tareas t WHERE t.orden_id = o.id) AS horas,
           (SELECT COALESCE(sum(duracion_h * operarios_req), 0)::float FROM tareas t WHERE t.orden_id = o.id AND t.proveedor_id IS NULL) AS hp_estimadas,
           (SELECT COALESCE(sum(COALESCE(a.hasta, x.hora_inicio + x.duracion_h) - COALESCE(a.desde, x.hora_inicio)), 0)::float
              FROM tareas t JOIN tramos x ON x.tarea_id = t.id JOIN tramo_asignaciones a ON a.tramo_id = x.id
              JOIN recursos r ON r.id = a.recurso_id AND r.tipo = 'operario'
             WHERE t.orden_id = o.id) AS hp_planificadas
      FROM ordenes o LEFT JOIN proyectos p ON p.id = o.proyecto_id
      LEFT JOIN partidas pa ON pa.id = o.partida_id`;

  app.get('/api/ordenes', asyncH(async (req, res) => {
    const cond = [], vals = [];
    if (req.query.proyecto_id) { vals.push(Number(req.query.proyecto_id)); cond.push(`o.proyecto_id = $${vals.length}`); }
    if (req.query.estado) { vals.push(String(req.query.estado)); cond.push(`o.estado = $${vals.length}`); }
    const { rows } = await query(
      `${SQL_RESUMEN_OT} ${cond.length ? 'WHERE ' + cond.join(' AND ') : ''}
       ORDER BY pa.orden NULLS LAST, pa.id, (o.estado = 'abierta') DESC, o.prioridad, o.fecha_entrega NULLS LAST, o.codigo`, vals);
    const av = await avance.resumen({ ordenIds: rows.map((o) => o.id) });
    const sit = await require('./externos').situaciones(rows.map((o) => o.id));
    for (const o of rows) { o.avance = av.ordenes[o.id] || null; o.situacion = sit.get(o.id) || null; }
    res.json(rows);
  }));

  app.get('/api/ordenes/:id', asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const { rows } = await query(`${SQL_RESUMEN_OT} WHERE o.id = $1`, [id]);
    if (!rows.length) throw fallo(404, 'OT no encontrada');
    const tareas = await query(
      `SELECT t.id, t.nombre, t.duracion_h, t.operarios_req, t.linea_id, t.estado, t.orden_en_of,
              t.proveedor_id, (SELECT nombre FROM proveedores WHERE id = t.proveedor_id) AS proveedor, t.ext_avance, t.ext_nota, t.codigo, t.ext_en_obra,
              COALESCE((SELECT sum(x.duracion_h) FROM tramos x WHERE x.tarea_id = t.id), 0)::float AS horas_planificadas,
              (SELECT count(*)::int FROM tramos x WHERE x.tarea_id = t.id) AS n_tramos,
              COALESCE((SELECT sum(COALESCE(a.hasta, x.hora_inicio + x.duracion_h) - COALESCE(a.desde, x.hora_inicio))
                          FROM tramos x JOIN tramo_asignaciones a ON a.tramo_id = x.id
                          JOIN recursos r ON r.id = a.recurso_id AND r.tipo = 'operario'
                         WHERE x.tarea_id = t.id), 0)::float AS horas_persona,
              (SELECT min(x.fecha) FROM tramos x WHERE x.tarea_id = t.id) AS primera_fecha,
              (SELECT max(x.fecha) FROM tramos x WHERE x.tarea_id = t.id) AS ultima_fecha,
              t.notas, t.baja_presupuesto, t.ref_externa,
              COALESCE((SELECT json_agg(json_build_object('id', p2.id, 'nombre', p2.nombre, 'orden_codigo', o2.codigo,
                                                          'espera_h', d.espera_h) ORDER BY o2.codigo, p2.orden_en_of)
                          FROM tarea_dependencias d JOIN tareas p2 ON p2.id = d.depende_de_id JOIN ordenes o2 ON o2.id = p2.orden_id
                         WHERE d.tarea_id = t.id), '[]') AS dependencias,
              COALESCE((SELECT json_agg(tr.recurso_id) FROM tarea_requisitos tr WHERE tr.tarea_id = t.id), '[]') AS requisitos,
              COALESCE((SELECT json_agg(json_build_object('id', q.tipo_recurso_id, 'cantidad', q.cantidad))
                          FROM tarea_requisitos_tipo q WHERE q.tarea_id = t.id), '[]') AS requisitos_tipo,
              COALESCE((SELECT json_agg(json_build_object('id', q.capacidad_id, 'cantidad', q.cantidad))
                          FROM tarea_capacidades q WHERE q.tarea_id = t.id), '[]') AS capacidades,
              (SELECT count(*)::int FROM tarea_material m WHERE m.tarea_id = t.id) AS n_material,
              (SELECT count(*)::int FROM tarea_herramienta h WHERE h.tarea_id = t.id) AS n_herramienta,
              COALESCE((SELECT json_agg(json_build_object('marca', z.marca, 'estado', z.estado, 'medida', z.medida, 'unidad', z.unidad, 'paso', tp.paso) ORDER BY z.marca)
                          FROM tarea_piezas tp JOIN piezas z ON z.id = tp.pieza_id AND z.activa WHERE tp.tarea_id = t.id), '[]') AS piezas,
              (SELECT o.partida_id FROM ordenes o WHERE o.id = t.orden_id) AS partida_id
         FROM tareas t WHERE t.orden_id = $1 ORDER BY t.orden_en_of, t.id`, [id]);
    const av = await avance.resumen({ ordenIds: [id] });
    for (const t of tareas.rows) t.avance = av.tareas[t.id] || null;
    // en qué días está: lo planificado y lo apuntado en el parte, con quién (para ir desde el estado de la tarea)
    const { rows: dias } = await query(
      `SELECT d.tarea_id, d.fecha, bool_or(d.plan) AS plan, COALESCE(sum(d.h), 0)::float AS real_h, (array_agg(d.recurso_id ORDER BY d.h DESC NULLS LAST) FILTER (WHERE d.h > 0))[1] AS recurso_id,
              COALESCE(array_agg(DISTINCT r.nombre) FILTER (WHERE r.nombre IS NOT NULL), '{}') AS quien
         FROM (SELECT x.tarea_id, x.fecha, true AS plan, NULL::numeric AS h, a.recurso_id FROM tramos x LEFT JOIN tramo_asignaciones a ON a.tramo_id = x.id AND EXISTS (SELECT 1 FROM recursos z WHERE z.id = a.recurso_id AND z.tipo = 'operario')
               UNION ALL SELECT g.tarea_id, g.fecha, false, g.horas, g.recurso_id FROM registros g JOIN recursos z ON z.id = g.recurso_id AND z.tipo = 'operario' WHERE g.tipo = 'productivo') d
         JOIN tareas t ON t.id = d.tarea_id LEFT JOIN recursos r ON r.id = d.recurso_id
        WHERE t.orden_id = $1 GROUP BY d.tarea_id, d.fecha ORDER BY d.fecha`, [id]);
    for (const t of tareas.rows) t.dias = dias.filter((d) => d.tarea_id === t.id).map(({ tarea_id, ...d }) => d);
    const sit = (await require('./externos').situaciones([id])).get(id) || null;
    // seguimiento de los talleres externos: enlaces, lo que han dicho, fotos y novedades
    const seg = await require('./seguimiento-ext').paraOT(id);
    for (const t of tareas.rows) t.ext = seg.ext[t.id] || null;
    res.json({ ...rows[0], avance: av.ordenes[id] || null, situacion: sit, seguimientos: seg.seguimientos, lista_tareas: tareas.rows });
  }));

  async function comprobarPartida(partidaId, proyectoId) {
    if (!partidaId) return;
    const { rows } = await query('SELECT proyecto_id FROM partidas WHERE id = $1', [partidaId]);
    if (!rows.length) throw fallo(400, 'Partida no encontrada');
    if (rows[0].proyecto_id !== proyectoId) throw fallo(400, 'La partida es de otro proyecto');
  }

  app.post('/api/ordenes', auth.permiso('proyectos'), asyncH(async (req, res) => {
    const o = leerOT(req.body || {}, false);
    await comprobarPartida(o.partida_id, o.proyecto_id);
    o.codigo = o.codigo || await siguienteCodigo('OT');
    if (!o.color) {
      const { rows } = await query('SELECT count(*)::int AS n FROM ordenes');
      o.color = COLORES[rows[0].n % COLORES.length];
    }
    const { rows } = await query(
      `INSERT INTO ordenes (codigo, titulo, descripcion, partida_id, proyecto_id, prioridad, fecha_entrega, color)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [o.codigo, o.titulo, o.descripcion, o.partida_id, o.proyecto_id, o.prioridad, o.fecha_entrega, o.color]);
    res.status(201).json(rows[0]);
  }));

  app.patch('/api/ordenes/:id', auth.permiso('proyectos'), asyncH(async (req, res) => {
    const o = leerOT(req.body || {}, true);
    if ('codigo' in o && !o.codigo) throw fallo(400, 'El código no puede quedar vacío');
    if ('partida_id' in o || 'proyecto_id' in o) {
      const { rows: act } = await query('SELECT proyecto_id, partida_id FROM ordenes WHERE id = $1', [Number(req.params.id)]);
      if (!act.length) throw fallo(404, 'OT no encontrada');
      const proyecto = 'proyecto_id' in o ? o.proyecto_id : act[0].proyecto_id;
      // al cambiar de proyecto, la OT sale de su partida (salvo que se indique una del nuevo)
      if ('proyecto_id' in o && !('partida_id' in o) && proyecto !== act[0].proyecto_id) o.partida_id = null;
      await comprobarPartida('partida_id' in o ? o.partida_id : act[0].partida_id, proyecto);
    }
    const s = sets(o);
    if (!s.n) throw fallo(400, 'Nada que cambiar');
    const { rows } = await query(`UPDATE ordenes SET ${s.sql} WHERE id = $1 RETURNING *`, [Number(req.params.id), ...s.vals]);
    if (!rows.length) throw fallo(404, 'OT no encontrada');
    res.json(rows[0]);
  }));

  // Solo se borra una OT sin tareas planificadas ni hechas; si no, se cierra
  app.delete('/api/ordenes/:id', auth.permiso('proyectos'), asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const { rows } = await query(
      `SELECT count(*)::int AS n FROM tareas t WHERE t.orden_id = $1
          AND (t.estado <> 'pendiente' OR EXISTS (SELECT 1 FROM tramos x WHERE x.tarea_id = t.id))`, [id]);
    if (rows[0].n) throw fallo(409, 'La OT tiene tareas planificadas o hechas: ciérrala en lugar de borrarla');
    const { rows: [o] } = await query('SELECT codigo, titulo, proyecto_id FROM ordenes WHERE id = $1', [id]);
    const t = `OT «${[o?.codigo, o?.titulo].filter(Boolean).join(' ')}» borrada`;
    const d = await require('./papelera').capturar('ordenes', id, { titulo: t, url: o ? `/proyectos.html?p=${o.proyecto_id}` : null, permiso: 'proyectos', usuario: req.usuario });
    await query('DELETE FROM ordenes WHERE id = $1', [id]);
    res.json({ ok: true, _deshacer: require('./papelera').aviso(d, t) });
  }));

  /* ---------- Tareas de una OT ---------- */
  app.post('/api/ordenes/:id/tareas', auth.permiso('proyectos'), asyncH(async (req, res) => {
    const ordenId = Number(req.params.id);
    const b = req.body || {};
    const nombre = texto(b.nombre, 120, true, 'El nombre de la tarea');
    const dur = Number(b.duracion_h ?? 1);
    if (!(dur > 0 && dur <= 999 && (dur * 4) % 1 === 0)) throw fallo(400, 'Horas no válidas (de 15 en 15 minutos)');
    const ops = Number(b.operarios_req ?? 1);
    if (!Number.isInteger(ops) || ops < 0 || ops > 50) throw fallo(400, 'Operarios no válidos');
    const req_ = Array.isArray(b.requisitos) ? b.requisitos.map(Number) : [];
    const reqTipo = leerRequisitosTipo(b.requisitos_tipo) || [];

    const tarea = await tx(async (c) => {
      const { rows } = await c.query(
        `INSERT INTO tareas (orden_id, nombre, duracion_h, operarios_req, linea_id, orden_en_of, actualizado_por)
         VALUES ($1,$2,$3,$4,$5, COALESCE((SELECT max(orden_en_of) FROM tareas WHERE orden_id = $1), 0) + 1, $6)
         RETURNING *`,
        [ordenId, nombre, dur, ops, b.linea_id ? Number(b.linea_id) : null, req.usuario.id]);
      for (const r of req_) await c.query('INSERT INTO tarea_requisitos VALUES ($1,$2) ON CONFLICT DO NOTHING', [rows[0].id, r]);
      for (const q of reqTipo) {
        await c.query('INSERT INTO tarea_requisitos_tipo (tarea_id, tipo_recurso_id, cantidad) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',
          [rows[0].id, q.id, q.cantidad]);
      }
      await c.query('INSERT INTO historial (usuario_id, tarea_id, accion) VALUES ($1,$2,$3)', [req.usuario.id, rows[0].id, 'crear']);
      return rows[0];
    });
    res.status(201).json(tarea);
  }));

  app.delete('/api/tareas/:id', auth.permiso('proyectos'), asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const { rows } = await query('SELECT estado FROM tareas WHERE id = $1', [id]);
    if (!rows.length) throw fallo(404, 'Tarea no encontrada');
    if (['en_curso', 'hecha'].includes(rows[0].estado)) throw fallo(409, 'No se puede borrar una tarea en curso o hecha');
    const { rows: reg } = await query('SELECT 1 FROM registros WHERE tarea_id = $1 LIMIT 1', [id]);
    if (reg.length) throw fallo(409, 'Tiene horas reales registradas: no se puede borrar');
    const { rows: [ta] } = await query('SELECT t.nombre, o.proyecto_id FROM tareas t JOIN ordenes o ON o.id = t.orden_id WHERE t.id = $1', [id]);
    const t = `Tarea «${ta?.nombre || id}» borrada`;
    const d = await require('./papelera').capturar('tareas', id, { titulo: t, url: ta ? `/proyectos.html?p=${ta.proyecto_id}` : null, permiso: 'proyectos', usuario: req.usuario });
    await query('DELETE FROM tareas WHERE id = $1', [id]);
    res.json({ ok: true, _deshacer: require('./papelera').aviso(d, t) });
  }));

  /* ---------- Dependencias entre tareas (editar a mano) ---------- */
  // Tareas que dependen (directa o indirectamente) de :id → no pueden ser su previa (sería un círculo)
  async function dependientesDe(c, id) {
    const { rows } = await c.query(
      `WITH RECURSIVE d AS (
         SELECT tarea_id FROM tarea_dependencias WHERE depende_de_id = $1
         UNION SELECT x.tarea_id FROM tarea_dependencias x JOIN d ON x.depende_de_id = d.tarea_id)
       SELECT tarea_id FROM d`, [id]);
    return new Set(rows.map((r) => r.tarea_id));
  }

  // Tareas que pueden ser previas de :id (mismo proyecto; si la OT no tiene proyecto, la misma OT)
  app.get('/api/tareas/:id/dependencias', asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const { rows: t } = await query(
      `SELECT t.id, t.orden_id, o.proyecto_id, t.ref_externa FROM tareas t JOIN ordenes o ON o.id = t.orden_id WHERE t.id = $1`, [id]);
    if (!t.length) throw fallo(404, 'Tarea no encontrada');
    const [{ rows: posibles }, { rows: actuales }, ciclo] = await Promise.all([
      query(`SELECT t.id, t.nombre, t.estado, o.id AS orden_id, o.codigo AS orden_codigo, o.titulo AS orden_titulo
               FROM tareas t JOIN ordenes o ON o.id = t.orden_id
              WHERE ((o.proyecto_id = $1::int) OR ($1::int IS NULL AND o.id = $2::int)) AND t.id <> $3
              ORDER BY o.codigo, t.orden_en_of, t.id`, [t[0].proyecto_id, t[0].orden_id, id]),
      query(`SELECT depende_de_id AS id, espera_h::float AS espera_h, nota FROM tarea_dependencias WHERE tarea_id = $1`, [id]),
      dependientesDe({ query }, id),
    ]);
    for (const p of posibles) p.ciclo = ciclo.has(p.id);
    res.json({ tarea_id: id, importada: !!t[0].ref_externa, actuales, posibles });
  }));

  // { dependencias: [{ id, espera_h }] } sustituye las previas de la tarea
  app.put('/api/tareas/:id/dependencias', auth.permiso('proyectos'), asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const lista = Array.isArray(req.body?.dependencias) ? req.body.dependencias : null;
    if (!lista) throw fallo(400, 'Faltan las dependencias');
    const deps = new Map();
    for (const d of lista) {
      const pid = Number(d.id);
      const espera = Number(d.espera_h || 0);
      if (!Number.isInteger(pid) || pid === id) throw fallo(400, 'Tarea previa no válida');
      if (!Number.isFinite(espera) || espera < 0 || espera > 720 || (espera * 4) % 1 !== 0) throw fallo(400, 'Espera no válida (0–720 h, de 15 en 15 minutos)');
      deps.set(pid, espera);
    }
    await tx(async (c) => {
      const { rows: t } = await c.query(
        `SELECT t.orden_id, o.proyecto_id FROM tareas t JOIN ordenes o ON o.id = t.orden_id WHERE t.id = $1`, [id]);
      if (!t.length) throw fallo(404, 'Tarea no encontrada');
      if (deps.size) {
        const { rows: ok } = await c.query(
          `SELECT t.id, t.nombre FROM tareas t JOIN ordenes o ON o.id = t.orden_id
            WHERE t.id = ANY($1) AND ((o.proyecto_id = $2::int) OR ($2::int IS NULL AND o.id = $3::int))`, [[...deps.keys()], t[0].proyecto_id, t[0].orden_id]);
        if (ok.length !== deps.size) throw fallo(400, 'Solo puede depender de tareas del mismo proyecto');
        const ciclo = await dependientesDe(c, id);
        const malas = ok.filter((x) => ciclo.has(x.id));
        if (malas.length) throw fallo(400, `«${malas[0].nombre}» ya va después de esta tarea: no puede ir antes (sería un círculo)`);
      }
      const { rows: notas } = await c.query('SELECT depende_de_id, nota FROM tarea_dependencias WHERE tarea_id = $1', [id]);
      const notaDe = new Map(notas.map((n) => [n.depende_de_id, n.nota]));
      await c.query('DELETE FROM tarea_dependencias WHERE tarea_id = $1', [id]);
      for (const [pid, espera] of deps) {
        await c.query('INSERT INTO tarea_dependencias (tarea_id, depende_de_id, espera_h, nota) VALUES ($1,$2,$3,$4)', [id, pid, espera, notaDe.get(pid) ?? null]);
      }
      await c.query('INSERT INTO historial (usuario_id, tarea_id, accion, detalle) VALUES ($1,$2,$3,$4)',
        [req.usuario.id, id, 'dependencias', JSON.stringify({ previas: [...deps].map(([pid, e]) => ({ id: pid, espera_h: e })) })]);
    });
    res.json({ ok: true });
  }));

  // Una dependencia suelta (desde el Gantt): crear o cambiar { tarea_id, depende_de_id, espera_h, nota } y quitar
  const leerDep = (b) => {
    const tid = Number(b?.tarea_id); const pid = Number(b?.depende_de_id);
    if (!Number.isInteger(tid) || !Number.isInteger(pid) || tid === pid) throw fallo(400, 'Tareas no válidas');
    return { tid, pid };
  };
  app.post('/api/dependencias', auth.permiso('proyectos', 'planificar'), asyncH(async (req, res) => {
    const { tid, pid } = leerDep(req.body);
    const espera = Number(req.body?.espera_h || 0);
    if (!Number.isFinite(espera) || espera < 0 || espera > 720 || (espera * 4) % 1 !== 0) throw fallo(400, 'Espera no válida (0–720 h, de 15 en 15 minutos)');
    const nota = String(req.body?.nota ?? '').trim().slice(0, 120) || null;
    const out = await tx(async (c) => {
      const { rows } = await c.query(
        `SELECT t.id, t.codigo, t.nombre, o.proyecto_id, o.id AS orden_id FROM tareas t JOIN ordenes o ON o.id = t.orden_id WHERE t.id = ANY($1)`, [[tid, pid]]);
      const t = rows.find((x) => x.id === tid); const p = rows.find((x) => x.id === pid);
      if (!t || !p) throw fallo(404, 'Tarea no encontrada');
      if ((t.proyecto_id || null) !== (p.proyecto_id || null) || (!t.proyecto_id && t.orden_id !== p.orden_id)) throw fallo(400, 'Solo puede depender de tareas del mismo proyecto');
      if ((await dependientesDe(c, tid)).has(pid)) throw fallo(400, `${p.codigo} ya va después de ${t.codigo}: no puede ir antes (sería un círculo)`);
      const { rows: antes } = await c.query('SELECT espera_h::float AS espera_h, nota FROM tarea_dependencias WHERE tarea_id = $1 AND depende_de_id = $2', [tid, pid]);
      await c.query(
        `INSERT INTO tarea_dependencias (tarea_id, depende_de_id, espera_h, nota) VALUES ($1,$2,$3,$4)
         ON CONFLICT (tarea_id, depende_de_id) DO UPDATE SET espera_h = EXCLUDED.espera_h, nota = EXCLUDED.nota`, [tid, pid, espera, nota]);
      await c.query('INSERT INTO historial (usuario_id, tarea_id, accion, detalle) VALUES ($1,$2,$3,$4)',
        [req.usuario.id, tid, 'dependencias', JSON.stringify({ previa: pid, espera_h: espera, nota, antes: antes[0] || null })]);
      return { antes: antes[0] || null };
    });
    res.json({ ok: true, ...out });
  }));
  app.delete('/api/dependencias', auth.permiso('proyectos', 'planificar'), asyncH(async (req, res) => {
    const { tid, pid } = leerDep(req.query);
    const { rows } = await query('DELETE FROM tarea_dependencias WHERE tarea_id = $1 AND depende_de_id = $2 RETURNING espera_h::float AS espera_h, nota', [tid, pid]);
    if (!rows.length) throw fallo(404, 'Esa dependencia ya no existe');
    await query('INSERT INTO historial (usuario_id, tarea_id, accion, detalle) VALUES ($1,$2,$3,$4)',
      [req.usuario.id, tid, 'dependencias', JSON.stringify({ quitada: pid, antes: rows[0] })]);
    res.json({ ok: true, antes: rows[0] });
  }));

  // Reordenar tareas dentro de la OT
  app.put('/api/ordenes/:id/tareas/orden', auth.permiso('proyectos'), asyncH(async (req, res) => {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(Number) : [];
    await tx(async (c) => {
      for (let i = 0; i < ids.length; i++) {
        await c.query('UPDATE tareas SET orden_en_of = $3 WHERE id = $1 AND orden_id = $2', [ids[i], Number(req.params.id), i + 1]);
      }
    });
    res.json({ ok: true });
  }));
};

module.exports.leerRequisitosTipo = leerRequisitosTipo;
