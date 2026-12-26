// 👷 Equipo en el móvil (encargados y Operaciones):
//  · Ámbito: quien tiene «planificar» ve todas las áreas; el encargado («asignar_equipo») solo las suyas
//    (usuarios.areas, o el área de su ficha si no tiene ninguna marcada).
//  · GET /api/equipo: personas, tramos del día o la semana, lo que queda por asignar y las ausencias.
//  · Cambiar un tramo (persona, día, duración, orden) o planificar una tarea pendiente. Lo que cambia un encargado
//    queda en «equipo_cambios» (antes → después) y avisa a Operaciones, que lo ve en Hoy y puede deshacerlo.
//  · GET /api/equipo/texto: el programa para pegar en WhatsApp (hoy, mañana o la semana; equipo, persona u obra).
const { query, tx } = require('./db');
const auth = require('./auth');
const notif = require('./notificaciones');
const { jornada } = require('./config');
const extras = require('./horas-extra');
const { ausenciasEnRango, festivosEnRango } = require('./ausencias');

const fallo = (status, msg) => Object.assign(new Error(msg), { status });
const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;
const r2 = (x) => Math.round(x * 100) / 100;
const hoyMadrid = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
const sumarDias = (f, n) => { const d = new Date(`${f}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const diaSemana = (f) => new Date(`${f}T12:00:00Z`).getUTCDay();
const lunes = (f) => sumarDias(f, -((diaSemana(f) + 6) % 7));
const hhmm = (h) => `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`;
const htxt = (h) => `${String(r2(h)).replace('.', ',')} h`;
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const DIAS_C = ['D', 'L', 'M', 'X', 'J', 'V', 'S'];
const fechaLarga = (f) => { const d = new Date(`${f}T12:00:00Z`); return `${DIAS[d.getUTCDay()]} ${d.getUTCDate()} ${d.toLocaleDateString('es-ES', { month: 'short', timeZone: 'UTC' }).replace('.', '')}`; };
const leerFecha = (v) => { const f = String(v || ''); if (!FECHA_RE.test(f)) throw fallo(400, 'Fecha no válida'); return f; };
const leerDur = (v) => { const h = Number(v); if (!Number.isFinite(h) || h <= 0 || h > 16 || (h * 4) % 1 !== 0) throw fallo(400, 'Duración no válida (de 15 en 15 minutos)'); return h; };

let preparado = null;
function preparar() {
  if (!preparado) {
    preparado = (async () => {
      await query(`ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS areas INT[] NOT NULL DEFAULT '{}'`);
      await query(`CREATE TABLE IF NOT EXISTS equipo_cambios (
        id SERIAL PRIMARY KEY, usuario_id INT REFERENCES usuarios(id) ON DELETE SET NULL,
        tramo_id INT, tarea_id INT REFERENCES tareas(id) ON DELETE CASCADE,
        accion TEXT NOT NULL, antes JSONB, despues JSONB, texto TEXT,
        creado TIMESTAMPTZ NOT NULL DEFAULT now(),
        visto_por INT REFERENCES usuarios(id) ON DELETE SET NULL, visto_en TIMESTAMPTZ,
        deshecho_por INT REFERENCES usuarios(id) ON DELETE SET NULL, deshecho_en TIMESTAMPTZ)`);
      await query('CREATE INDEX IF NOT EXISTS equipo_cambios_pend ON equipo_cambios (creado) WHERE visto_en IS NULL AND deshecho_en IS NULL');
    })().catch((e) => { preparado = null; throw e; });
  }
  return preparado;
}

/* ---------- ámbito ---------- */
const todas = (u) => auth.tiene(u, 'planificar');
const puedeEquipo = (u) => todas(u) || auth.tiene(u, 'asignar_equipo');
async function ambito(u) {
  await preparar();
  if (todas(u)) return { todas: true, lineas: null };
  if (!auth.tiene(u, 'asignar_equipo')) throw fallo(403, 'No tienes acceso al equipo');
  const { rows: [x] } = await query(
    `SELECT u.areas, r.linea_id FROM usuarios u LEFT JOIN recursos r ON r.id = u.recurso_id WHERE u.id = $1`, [u.id]);
  const base = x?.areas?.length ? x.areas : x?.linea_id ? [x.linea_id] : [];
  /* Sus áreas de taller (las de Usuarios, sin obras) y, además, los proyectos de los que es RESPONSABLE: sus obras
     (las líneas de obra de ese proyecto o de su obra) entran solas en su ámbito, sin marcarlas a mano. */
  // la misma persona puede tener dos cuentas (la del ordenador y la del móvil con PIN): vale cualquiera de las dos
  const { rows: ps } = await query(`SELECT id, obra_id FROM proyectos WHERE estado = 'activo' AND responsable_id IN (
      SELECT x.id FROM usuarios x WHERE x.id = $1 OR (x.recurso_id IS NOT NULL AND x.recurso_id = (SELECT recurso_id FROM usuarios WHERE id = $1)))`, [u.id]);
  const { rows: ls } = await query(`SELECT id FROM lineas WHERE (id = ANY($1::int[]) AND tipo <> 'obra' AND obra_id IS NULL AND proyecto_id IS NULL)
      OR proyecto_id = ANY($2::int[]) OR obra_id = ANY($3::int[])`, [base, ps.map((p) => p.id), ps.map((p) => p.obra_id).filter(Boolean)]);
  return { todas: false, lineas: ls.map((l) => l.id), proyectos: ps.map((p) => p.id) };
}
// ¿Es de mi ámbito? Mis áreas, o un proyecto del que soy responsable
const enAmbito = (amb, lineaId, proyectoId) => amb.todas || amb.lineas.includes(lineaId) || (proyectoId != null && (amb.proyectos || []).includes(proyectoId));
// ¿Este tramo es de mi área? (o el día y la persona a la que lo paso)
async function comprobarTramo(c, amb, tramoId) {
  const { rows: [t] } = await c.query('SELECT * FROM tramos WHERE id = $1 FOR UPDATE', [tramoId]);
  if (!t) throw fallo(404, 'Ese trabajo ya no está planificado; recarga');
  const { rows: [pp] } = await c.query('SELECT o.proyecto_id FROM tareas tt JOIN ordenes o ON o.id = tt.orden_id WHERE tt.id = $1', [t.tarea_id]);
  if (!enAmbito(amb, t.linea_id, pp?.proyecto_id)) throw fallo(403, 'Ese trabajo no es de tu área');
  if (t.cierre) throw fallo(409, 'Ese trabajo ya está cerrado en el parte');
  const { rows: cerr } = await c.query('SELECT 1 FROM dias_cerrados WHERE fecha = $1', [t.fecha]);
  if (cerr.length) throw fallo(409, 'Ese día ya está cerrado');
  return t;
}

/* ---------- los datos ---------- */
const SQL_TRAMO = `
  SELECT tr.id, tr.tarea_id, tr.fecha::text AS fecha, tr.hora_inicio::float AS hora_inicio, tr.duracion_h::float AS duracion_h, tr.linea_id, tr.cierre,
         l.nombre AS area, l.tipo AS area_tipo, t.nombre AS tarea, t.codigo, t.estado AS tarea_estado, t.duracion_h::float AS tarea_h, t.operarios_req,
         o.id AS orden_id, o.codigo AS ot, o.titulo AS ot_titulo, o.color, o.fecha_entrega::text AS entrega,
         p.id AS proyecto_id, p.codigo AS proyecto, COALESCE(NULLIF(p.alias, ''), p.nombre) AS alias,
         COALESCE(ob.direccion || COALESCE(', ' || ob.localidad, ''), l.ubicacion) AS direccion,
         COALESCE((SELECT json_agg(json_build_object('id', a.recurso_id, 'desde', a.desde::float, 'hasta', a.hasta::float) ORDER BY a.asignado)
                     FROM tramo_asignaciones a JOIN recursos r ON r.id = a.recurso_id AND r.tipo = 'operario' WHERE a.tramo_id = tr.id), '[]') AS personas,
         COALESCE((SELECT json_agg(r.nombre ORDER BY r.nombre) FROM tramo_asignaciones a JOIN recursos r ON r.id = a.recurso_id AND r.tipo = 'maquina' WHERE a.tramo_id = tr.id), '[]') AS maquinas,
         COALESCE((SELECT json_agg(r.nombre ORDER BY r.nombre) FROM tarea_requisitos q JOIN recursos r ON r.id = q.recurso_id WHERE q.tarea_id = t.id), '[]') AS requisitos,
         COALESCE((SELECT json_agg(h.descripcion ORDER BY h.id) FROM tarea_herramienta h WHERE h.tarea_id = t.id), '[]') AS herramientas,
         COALESCE((SELECT json_agg(e.descripcion ORDER BY e.orden, e.id) FROM tarea_material m JOIN partida_escandallo e ON e.id = m.escandallo_id WHERE m.tarea_id = t.id), '[]') AS materiales,
         COALESCE((SELECT json_agg(q.capacidad_id) FROM tarea_capacidades q WHERE q.tarea_id = t.id), '[]') AS capacidades
    FROM tramos tr JOIN tareas t ON t.id = tr.tarea_id JOIN ordenes o ON o.id = t.orden_id
    LEFT JOIN proyectos p ON p.id = o.proyecto_id LEFT JOIN obras ob ON ob.id = p.obra_id LEFT JOIN lineas l ON l.id = tr.linea_id`;

async function datos(u, fecha, dias) {
  const amb = await ambito(u);
  const desde = dias > 1 ? lunes(fecha) : fecha;
  const hasta = dias > 1 ? sumarDias(desde, 4) : fecha;
  const L = amb.todas ? null : amb.lineas;
  const { rows: lineas } = await query(
    `SELECT id, nombre, tipo FROM lineas WHERE activo AND ($1::int[] IS NULL OR id = ANY($1)) AND tipo <> 'externo' ORDER BY orden, nombre`, [L]);
  // personas: las del área (por su ficha) y las que tienen trabajo del área en estos días
  const { rows: personas } = await query(
    `SELECT r.id, r.nombre, r.categoria, r.telefono, r.linea_id,
            COALESCE((SELECT json_agg(rc.capacidad_id) FROM recurso_capacidades rc WHERE rc.recurso_id = r.id AND rc.estado <> 'propuesta'), '[]') AS capacidades
       FROM recursos r
      WHERE r.tipo = 'operario' AND r.activo
        AND ($1::int[] IS NULL OR r.linea_id = ANY($1) OR EXISTS (
              SELECT 1 FROM tramo_asignaciones a JOIN tramos x ON x.id = a.tramo_id
               WHERE a.recurso_id = r.id AND x.fecha BETWEEN $2 AND $3 AND x.linea_id = ANY($1)))
      ORDER BY r.nombre`, [L, desde, hasta]);
  const ids = personas.map((p) => p.id);
  const { rows: tramos } = await query(
    `${SQL_TRAMO} WHERE tr.fecha BETWEEN $1 AND $2
        AND ($3::int[] IS NULL OR tr.linea_id = ANY($3) OR p.id = ANY($5::int[]) OR EXISTS (SELECT 1 FROM tramo_asignaciones a WHERE a.tramo_id = tr.id AND a.recurso_id = ANY($4)))
      ORDER BY tr.fecha, tr.hora_inicio, tr.id`, [desde, hasta, L, ids, amb.proyectos || []]);
  // de otra área: se ve pero no se toca
  for (const t of tramos) t.mio = enAmbito(amb, t.linea_id, t.proyecto_id);
  // por asignar: tareas con horas sin planificar (en mis áreas) y tramos de estos días sin nadie
  const { rows: pendientes } = await query(
    `SELECT t.id AS tarea_id, t.nombre AS tarea, t.codigo, t.linea_id, l.nombre AS area, t.duracion_h::float AS tarea_h,
            (t.duracion_h - COALESCE((SELECT sum(x.duracion_h) FROM tramos x WHERE x.tarea_id = t.id), 0))::float AS pendientes_h,
            o.codigo AS ot, o.titulo AS ot_titulo, o.color, o.fecha_entrega::text AS entrega, o.prioridad,
            p.id AS proyecto_id, p.codigo AS proyecto, COALESCE(NULLIF(p.alias, ''), p.nombre) AS alias,
            COALESCE((SELECT json_agg(q.capacidad_id) FROM tarea_capacidades q WHERE q.tarea_id = t.id), '[]') AS capacidades,
            COALESCE((SELECT json_agg(r.nombre ORDER BY r.nombre) FROM tarea_requisitos q JOIN recursos r ON r.id = q.recurso_id WHERE q.tarea_id = t.id), '[]') AS requisitos
       FROM tareas t JOIN ordenes o ON o.id = t.orden_id AND o.estado <> 'cerrada' AND NOT o.baja_presupuesto
       LEFT JOIN proyectos p ON p.id = o.proyecto_id LEFT JOIN lineas l ON l.id = t.linea_id
      WHERE t.estado <> 'hecha' AND NOT t.baja_presupuesto AND t.proveedor_id IS NULL AND t.linea_id IS NOT NULL
        AND (p.id IS NULL OR p.estado = 'activo')
        AND ($1::int[] IS NULL OR t.linea_id = ANY($1) OR p.id = ANY($2::int[]))
        AND t.duracion_h - COALESCE((SELECT sum(x.duracion_h) FROM tramos x WHERE x.tarea_id = t.id), 0) > 0
      ORDER BY o.fecha_entrega NULLS LAST, o.prioridad, o.codigo, t.orden_en_of
      LIMIT 400`, [L, amb.proyectos || []]);
  // ⭐ por prioridad del proyecto (y de la OT); a igualdad, la entrega
  {
    const P = require('./prioridad');
    const pm = await P.calcular([...new Set(pendientes.map((x) => x.proyecto_id).filter(Boolean))], { conImporte: false }).catch(() => new Map());
    for (const x of pendientes) { const p = pm.get(x.proyecto_id); x.prio = p ? { nivel: p.nivel, icono: p.icono, texto: p.texto } : null; x.prio_ot = P.ordenOT(p, x.prioridad); }
    pendientes.sort((a, b) => (b.prio_ot - a.prio_ot) || String(a.entrega || '9999').localeCompare(String(b.entrega || '9999')));
    pendientes.splice(60);
  }
  const sinPersona = tramos.filter((t) => t.mio && !t.cierre && !t.personas.length);
  const [ausencias, festivos] = await Promise.all([ausenciasEnRango({ query }, desde, hasta), festivosEnRango({ query }, desde, hasta)]);
  const caps = (await query('SELECT id, nombre FROM capacidades')).rows;
  return {
    hoy: hoyMadrid(), fecha, desde, hasta, dias: dias > 1 ? 5 : 1, todas: amb.todas,
    areas: lineas, sin_area: !amb.todas && !amb.lineas.length,
    jornada: { inicio: jornada.inicio, fin: jornada.fin, horas: jornada.horas },
    personas, tramos, pendientes, sin_persona: sinPersona.map((t) => t.id),
    ausencias: ausencias.filter((a) => ids.includes(a.recurso_id)).map((a) => ({ recurso_id: a.recurso_id, tipo: a.tipo, desde: String(a.desde).slice(0, 10), hasta: String(a.hasta).slice(0, 10), hora_desde: a.hora_desde, hora_hasta: a.hora_hasta })),
    festivos: festivos.map((f) => ({ fecha: String(f.fecha).slice(0, 10), nombre: f.nombre })),
    capacidades: Object.fromEntries(caps.map((c) => [c.id, c.nombre])),
  };
}

/* ---------- cambiar ---------- */
async function nombres(c, ids) {
  if (!ids.length) return {};
  const { rows } = await c.query('SELECT id, nombre FROM recursos WHERE id = ANY($1)', [ids]);
  return Object.fromEntries(rows.map((r) => [r.id, r.nombre]));
}
async function fotoTramo(c, id) {
  const { rows: [t] } = await c.query('SELECT fecha::text AS fecha, hora_inicio::float AS hora_inicio, duracion_h::float AS duracion_h, linea_id FROM tramos WHERE id = $1', [id]);
  if (!t) return null;
  const { rows } = await c.query(`SELECT a.recurso_id FROM tramo_asignaciones a JOIN recursos r ON r.id = a.recurso_id AND r.tipo = 'operario' WHERE a.tramo_id = $1 ORDER BY a.recurso_id`, [id]);
  t.personas = rows.map((r) => r.recurso_id);
  return t;
}
// Primera hora libre de esa persona ese día (los tramos se ponen uno detrás de otro)
async function horaLibre(c, recursoId, fecha, excluir = 0) {
  const { rows: [x] } = await c.query(
    `SELECT max(COALESCE(a.hasta, tr.hora_inicio + tr.duracion_h))::float AS fin FROM tramo_asignaciones a JOIN tramos tr ON tr.id = a.tramo_id
      WHERE a.recurso_id = $1 AND tr.fecha = $2 AND tr.id <> $3`, [recursoId, fecha, excluir]);
  return Math.max(jornada.inicio, x?.fin || 0);
}
async function registrar(c, u, tareaId, accion, detalle) {
  await c.query('INSERT INTO historial (usuario_id, tarea_id, accion, detalle) VALUES ($1,$2,$3,$4)', [u.id, tareaId, accion, detalle]);
}
function describir(antes, despues, nom) {
  const p = (xs) => (xs || []).map((i) => nom[i] || `#${i}`).join(', ') || 'nadie';
  const partes = [];
  if (antes && JSON.stringify(antes.personas) !== JSON.stringify(despues.personas)) partes.push(`${p(antes.personas)} → ${p(despues.personas)}`);
  if (antes && antes.fecha !== despues.fecha) partes.push(`${fechaLarga(antes.fecha)} → ${fechaLarga(despues.fecha)}`);
  if (antes && antes.duracion_h !== despues.duracion_h) partes.push(`${htxt(antes.duracion_h)} → ${htxt(despues.duracion_h)}`);
  if (antes && antes.hora_inicio !== despues.hora_inicio && antes.fecha === despues.fecha) partes.push(`${hhmm(antes.hora_inicio)} → ${hhmm(despues.hora_inicio)}`);
  if (!antes) partes.push(`${p(despues.personas)} · ${fechaLarga(despues.fecha)} · ${htxt(despues.duracion_h)}`);
  return partes.join(' · ');
}
async function anotarCambio(c, u, { tramo_id, tarea_id, accion, antes, despues }) {
  const nom = await nombres(c, [...new Set([...(antes?.personas || []), ...(despues?.personas || [])])]);
  const texto = describir(antes, despues, nom);
  if (todas(u)) return { texto, id: null };   // Operaciones no se avisa a sí misma
  const { rows: [x] } = await c.query(
    `INSERT INTO equipo_cambios (usuario_id, tramo_id, tarea_id, accion, antes, despues, texto) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [u.id, tramo_id, tarea_id, accion, antes ? JSON.stringify(antes) : null, JSON.stringify(despues), texto]);
  return { texto, id: x.id };
}
async function avisarCambio(u, tareaId, texto, personasAfectadas, fechas) {
  if (todas(u)) return;
  const { rows: [t] } = await query(`SELECT COALESCE(t.codigo, o.codigo) || ' ' || t.nombre AS n FROM tareas t JOIN ordenes o ON o.id = t.orden_id WHERE t.id = $1`, [tareaId]);
  const ops = await notif.conPermiso('planificar');
  notif.avisar(ops, 'equipo_cambios', { titulo: `👷 ${u.nombre} cambia ${t?.n || 'un trabajo'}`, cuerpo: texto, url: '/mi-dia.html?vista=equipo-cambios', tag: `eqc-${tareaId}` }).catch(() => {});
  // a quien le cambia el plan de hoy o mañana
  const hoy = hoyMadrid(); const man = sumarDias(hoy, 1);
  if (fechas.some((f) => f === hoy || f === man)) {
    const ids = (await Promise.all(personasAfectadas.map((r) => notif.deRecurso(r)))).flat();
    notif.avisar(ids, 'plan', { titulo: '📅 Cambia tu plan', cuerpo: `${t?.n || ''}: ${texto}`, url: '/mi-dia.html', tag: 'plan' }).catch(() => {});
  }
}

// { personas: [ids] | undefined, fecha, duracion_h, mover: 'antes' | 'despues' }
async function cambiar(u, tramoId, b) {
  const amb = await ambito(u);
  const r = await tx(async (c) => {
    const t = await comprobarTramo(c, amb, tramoId);
    const antes = await fotoTramo(c, tramoId);
    const fecha = b.fecha ? leerFecha(b.fecha) : antes.fecha;
    if (fecha !== antes.fecha) {
      const { rows: cerr } = await c.query('SELECT 1 FROM dias_cerrados WHERE fecha = $1', [fecha]);
      if (cerr.length) throw fallo(409, 'Ese día ya está cerrado');
    }
    const dur = b.duracion_h != null ? leerDur(b.duracion_h) : antes.duracion_h;
    let personas = antes.personas;
    if (Array.isArray(b.personas)) {
      personas = [...new Set(b.personas.map(Number).filter((x) => Number.isInteger(x) && x > 0))];
      const { rows } = await c.query(`SELECT id FROM recursos WHERE id = ANY($1) AND tipo = 'operario' AND activo`, [personas]);
      if (rows.length !== personas.length) throw fallo(400, 'Alguna persona ya no existe');
    }
    let ini = antes.hora_inicio;
    // al cambiar de día o de persona, va detrás de lo que ya tiene ese día la primera persona
    if ((fecha !== antes.fecha || personas[0] !== antes.personas[0]) && personas.length) ini = await horaLibre(c, personas[0], fecha, tramoId);
    if (ini + dur > 24) throw fallo(400, 'No cabe en el día');
    await c.query('UPDATE tramos SET fecha = $2, hora_inicio = $3, duracion_h = $4, actualizado_por = $5 WHERE id = $1', [tramoId, fecha, ini, dur, u.id]);
    // personas: las máquinas y lo demás se quedan
    const quitar = antes.personas.filter((x) => !personas.includes(x));
    const poner = personas.filter((x) => !antes.personas.includes(x));
    if (quitar.length) await c.query('DELETE FROM tramo_asignaciones WHERE tramo_id = $1 AND recurso_id = ANY($2)', [tramoId, quitar]);
    for (const p of poner) await c.query('INSERT INTO tramo_asignaciones (tramo_id, recurso_id, asignado_por) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [tramoId, p, u.id]);
    // las franjas de quien sigue: se ajustan al tramo nuevo
    await c.query(`UPDATE tramo_asignaciones SET desde = NULL, hasta = NULL WHERE tramo_id = $1 AND (desde IS NOT NULL OR hasta IS NOT NULL)
                    AND (desde < $2 OR hasta > $2 + $3)`, [tramoId, ini, dur]);
    // orden en el día: se intercambia con el anterior o el siguiente de la misma persona
    if (b.mover === 'antes' || b.mover === 'despues') {
      const quien = personas[0];
      if (!quien) throw fallo(400, 'Asígnalo a alguien antes de ordenarlo');
      const { rows: dia } = await c.query(
        `SELECT tr.id, tr.hora_inicio::float AS hora_inicio, tr.duracion_h::float AS duracion_h FROM tramos tr JOIN tramo_asignaciones a ON a.tramo_id = tr.id
          WHERE a.recurso_id = $1 AND tr.fecha = $2 AND tr.cierre IS NULL ORDER BY tr.hora_inicio, tr.id`, [quien, fecha]);
      const i = dia.findIndex((x) => x.id === tramoId);
      const j = b.mover === 'antes' ? i - 1 : i + 1;
      if (i < 0 || j < 0 || j >= dia.length) throw fallo(409, b.mover === 'antes' ? 'Ya es lo primero del día' : 'Ya es lo último del día');
      const [a1, a2] = i < j ? [dia[i], dia[j]] : [dia[j], dia[i]];   // a1 va antes que a2
      const inicio = a1.hora_inicio;
      await c.query('UPDATE tramos SET hora_inicio = $2, actualizado_por = $3 WHERE id = $1', [a2.id, inicio, u.id]);
      await c.query('UPDATE tramos SET hora_inicio = $2, actualizado_por = $3 WHERE id = $1', [a1.id, inicio + a2.duracion_h, u.id]);
      for (const x of [a1, a2]) await c.query('UPDATE tramo_asignaciones SET desde = NULL, hasta = NULL WHERE tramo_id = $1', [x.id]);
    }
    const despues = await fotoTramo(c, tramoId);
    if (JSON.stringify(antes) === JSON.stringify(despues)) throw fallo(400, 'No has cambiado nada');
    await registrar(c, u, t.tarea_id, 'equipo', { tramo_id: tramoId, antes, despues });
    await extras.sincronizar(c, tramoId, u).catch(() => {});
    const anot = await anotarCambio(c, u, { tramo_id: tramoId, tarea_id: t.tarea_id, accion: 'cambiar', antes, despues });
    return { tarea_id: t.tarea_id, antes, despues, ...anot };
  });
  avisarCambio(u, r.tarea_id, r.texto, [...new Set([...r.antes.personas, ...r.despues.personas])], [r.antes.fecha, r.despues.fecha]).catch(() => {});
  return r;
}

// Planificar una tarea pendiente: { tarea_id, fecha, personas: [ids], duracion_h }
async function planificar(u, b) {
  const amb = await ambito(u);
  const tareaId = Number(b.tarea_id);
  const fecha = leerFecha(b.fecha);
  const personas = [...new Set((Array.isArray(b.personas) ? b.personas : []).map(Number).filter((x) => x > 0))];
  if (!personas.length) throw fallo(400, 'Elige quién lo hace');
  const r = await tx(async (c) => {
    await c.query('SELECT 1 FROM tareas WHERE id = $1 FOR UPDATE', [tareaId]);   // el bloqueo, antes de sumar lo planificado
    const { rows: [t] } = await c.query(
      `SELECT t.id, t.linea_id, (SELECT o.proyecto_id FROM ordenes o WHERE o.id = t.orden_id) AS proyecto_id,
              (t.duracion_h - COALESCE((SELECT sum(x.duracion_h) FROM tramos x WHERE x.tarea_id = t.id), 0))::float AS pend
         FROM tareas t WHERE t.id = $1 FOR UPDATE`, [tareaId]);
    if (!t) throw fallo(404, 'Esa tarea ya no existe');
    if (!enAmbito(amb, t.linea_id, t.proyecto_id)) throw fallo(403, 'Esa tarea no es de tu área');
    if (t.pend <= 0) throw fallo(409, 'Esta tarea ya está planificada entera');
    const { rows: cerr } = await c.query('SELECT 1 FROM dias_cerrados WHERE fecha = $1', [fecha]);
    if (cerr.length) throw fallo(409, 'Ese día ya está cerrado');
    const ini = await horaLibre(c, personas[0], fecha);
    let dur = b.duracion_h != null ? leerDur(b.duracion_h) : Math.min(t.pend, Math.max(0.25, Math.floor((jornada.fin - ini) * 4) / 4) || t.pend);
    if (dur <= 0) dur = Math.min(t.pend, 0.5);
    if (ini + dur > 24) throw fallo(400, 'No cabe en el día');
    const { rows: [tr] } = await c.query(
      `INSERT INTO tramos (tarea_id, fecha, hora_inicio, duracion_h, linea_id, actualizado_por) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [tareaId, fecha, ini, dur, t.linea_id, u.id]);
    for (const p of personas) await c.query('INSERT INTO tramo_asignaciones (tramo_id, recurso_id, asignado_por) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [tr.id, p, u.id]);
    const despues = await fotoTramo(c, tr.id);
    await registrar(c, u, tareaId, 'planificar', { tramo_id: tr.id, ...despues, desde_movil: true });
    await extras.sincronizar(c, tr.id, u).catch(() => {});
    const anot = await anotarCambio(c, u, { tramo_id: tr.id, tarea_id: tareaId, accion: 'planificar', antes: null, despues });
    return { tarea_id: tareaId, tramo_id: tr.id, despues, ...anot };
  });
  avisarCambio(u, tareaId, r.texto, personas, [fecha]).catch(() => {});
  return r;
}

/* ---------- Operaciones: los cambios de los encargados ---------- */
async function cambiosPendientes() {
  await preparar();
  const { rows } = await query(
    `SELECT c.id, c.accion, c.texto, c.creado, c.tramo_id, c.tarea_id, u.nombre AS quien,
            COALESCE(t.codigo, o.codigo) AS codigo, t.nombre AS tarea, COALESCE(NULLIF(p.alias, ''), p.nombre) AS alias,
            EXISTS (SELECT 1 FROM tramos x WHERE x.id = c.tramo_id) AS existe
       FROM equipo_cambios c LEFT JOIN usuarios u ON u.id = c.usuario_id
       LEFT JOIN tareas t ON t.id = c.tarea_id LEFT JOIN ordenes o ON o.id = t.orden_id LEFT JOIN proyectos p ON p.id = o.proyecto_id
      WHERE c.visto_en IS NULL AND c.deshecho_en IS NULL ORDER BY c.creado DESC LIMIT 50`);
  return rows;
}
async function deshacer(u, id) {
  await preparar();
  await tx(async (c) => {
    const { rows: [x] } = await c.query('SELECT * FROM equipo_cambios WHERE id = $1 FOR UPDATE', [id]);
    if (!x) throw fallo(404, 'No encontrado');
    if (x.deshecho_en) throw fallo(409, 'Ya está deshecho');
    // solo el último cambio de ese tramo: si después hubo otro, hay que deshacer primero ese
    const { rows: luego } = await c.query('SELECT 1 FROM equipo_cambios WHERE tramo_id = $1 AND id > $2 AND deshecho_en IS NULL', [x.tramo_id, id]);
    if (luego.length) throw fallo(409, 'Después hubo otro cambio en este trabajo: deshaz primero el más reciente');
    const { rows: [tr] } = await c.query('SELECT * FROM tramos WHERE id = $1 FOR UPDATE', [x.tramo_id]);
    if (tr?.cierre) throw fallo(409, 'Ya está cerrado en el parte');
    if (x.accion === 'planificar') {
      if (tr) await c.query('DELETE FROM tramos WHERE id = $1', [x.tramo_id]);
    } else {
      if (!tr) throw fallo(409, 'Ese trabajo ya no está planificado');
      const a = x.antes;
      await c.query('UPDATE tramos SET fecha = $2, hora_inicio = $3, duracion_h = $4, actualizado_por = $5 WHERE id = $1', [x.tramo_id, a.fecha, a.hora_inicio, a.duracion_h, u.id]);
      const { rows: ya } = await c.query(`SELECT a.recurso_id FROM tramo_asignaciones a JOIN recursos r ON r.id = a.recurso_id AND r.tipo = 'operario' WHERE a.tramo_id = $1`, [x.tramo_id]);
      const ahora = ya.map((r) => r.recurso_id);
      const quitar = ahora.filter((p) => !a.personas.includes(p));
      if (quitar.length) await c.query('DELETE FROM tramo_asignaciones WHERE tramo_id = $1 AND recurso_id = ANY($2)', [x.tramo_id, quitar]);
      for (const p of a.personas.filter((p) => !ahora.includes(p))) await c.query('INSERT INTO tramo_asignaciones (tramo_id, recurso_id, asignado_por) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [x.tramo_id, p, u.id]);
      await extras.sincronizar(c, x.tramo_id, u).catch(() => {});
    }
    await c.query('UPDATE equipo_cambios SET deshecho_por = $2, deshecho_en = now() WHERE id = $1', [id, u.id]);
    await registrar(c, u, x.tarea_id, 'equipo_deshacer', { cambio: id });
    const quien = (await c.query('SELECT usuario_id FROM equipo_cambios WHERE id = $1', [id])).rows[0]?.usuario_id;
    if (quien) notif.avisar([quien], 'equipo_cambios', { titulo: '↶ Operaciones deshace tu cambio', cuerpo: x.texto || '', url: '/mi-dia.html?vista=equipo', tag: `eqd-${id}` }).catch(() => {});
  });
}

/* ---------- texto para WhatsApp ---------- */
// periodo: hoy | manana | semana · destino: equipo | persona:<id> | obra:<proyecto_id> · opciones: horas, dir, recursos
async function texto(u, q) {
  const base = q.fecha && FECHA_RE.test(q.fecha) ? q.fecha : hoyMadrid();
  const periodo = ['hoy', 'manana', 'semana'].includes(q.periodo) ? q.periodo : 'hoy';
  const fecha = periodo === 'manana' ? siguienteLaborable(base) : base;
  const d = await datos(u, fecha, periodo === 'semana' ? 5 : 1);
  const op = new Set(String(q.opciones ?? 'horas,dir,recursos').split(','));
  const [tipo, idTxt] = String(q.destino || 'equipo').split(':');
  const id = Number(idTxt);
  const nom = Object.fromEntries(d.personas.map((p) => [p.id, p.nombre]));
  let trs = d.tramos.filter((t) => !t.cierre);
  if (tipo === 'persona') trs = trs.filter((t) => t.personas.some((p) => p.id === id));
  if (tipo === 'obra') trs = trs.filter((t) => t.proyecto_id === id);
  const areaTxt = d.todas ? '' : ` · ${d.areas.map((a) => a.nombre).join(', ')}`;
  const linea = (t, conQuien) => {
    const quien = conQuien ? t.personas.map((p) => nom[p.id] || '').filter(Boolean).join(', ') : '';
    let s = `- ${op.has('horas') ? `${hhmm(t.hora_inicio)} ` : ''}${t.tarea}${t.alias ? ` · ${t.alias}` : ''}${op.has('horas') ? ` · ${htxt(t.duracion_h)}` : ''}${quien ? ` · ${quien}` : ''}`;
    if (op.has('dir') && t.area_tipo === 'obra' && t.direccion) s += `\n  ${t.direccion} · https://maps.google.com/?q=${encodeURIComponent(t.direccion)}`;
    if (op.has('recursos')) {
      const usa = [...new Set([...t.maquinas, ...t.requisitos])];
      if (usa.length) s += `\n  Usa: ${usa.join(', ')}`;
      const llevar = [...new Set([...t.herramientas, ...(t.area_tipo === 'obra' ? t.materiales : [])])];
      if (llevar.length) s += `\n  ${t.area_tipo === 'obra' ? 'Llevar' : 'Herramientas'}: ${llevar.join(', ')}`;
    }
    return s;
  };
  const bloques = [];
  const dias = periodo === 'semana' ? [0, 1, 2, 3, 4].map((i) => sumarDias(d.desde, i)) : [d.fecha];
  if (tipo === 'persona') {
    bloques.push(`*${nom[id] || 'Tu plan'} · ${periodo === 'semana' ? `semana del ${fechaLarga(d.desde)}` : fechaLarga(d.fecha)}*`);
    for (const f of dias) {
      const xs = trs.filter((t) => t.fecha === f);
      if (periodo === 'semana') bloques.push(`\n*${fechaLarga(f)}*`);
      bloques.push(xs.length ? xs.map((t) => linea(t, false)).join('\n') : (periodo === 'semana' ? '_Sin trabajo planificado_' : '_Sin trabajo planificado_'));
    }
  } else if (tipo === 'obra') {
    const p = trs[0];
    bloques.push(`*${p ? p.alias : 'Obra'} · ${periodo === 'semana' ? `semana del ${fechaLarga(d.desde)}` : fechaLarga(d.fecha)}*`);
    for (const f of dias) {
      const xs = trs.filter((t) => t.fecha === f);
      if (!xs.length) continue;
      if (periodo === 'semana') bloques.push(`\n*${fechaLarga(f)}*`);
      bloques.push(xs.map((t) => linea(t, true)).join('\n'));
    }
  } else {
    bloques.push(`*${periodo === 'semana' ? `Semana del ${fechaLarga(d.desde)}` : fechaLarga(d.fecha).replace(/^./, (c) => c.toUpperCase())}${areaTxt}*`);
    for (const f of dias) {
      if (periodo === 'semana') bloques.push(`\n*— ${fechaLarga(f).toUpperCase()} —*`);
      for (const p of d.personas) {
        const xs = trs.filter((t) => t.fecha === f && t.personas.some((x) => x.id === p.id));
        const aus = d.ausencias.find((a) => a.recurso_id === p.id && a.desde <= f && a.hasta >= f && a.hora_desde == null);
        if (!xs.length && !aus) continue;
        bloques.push(`\n*${p.nombre}*${aus ? ` _(${aus.tipo === 'vacaciones' ? 'vacaciones' : 'no viene'})_` : ''}`);
        if (xs.length) bloques.push(xs.map((t) => linea(t, false)).join('\n'));
      }
    }
    // qué recurso va con quién
    if (op.has('recursos')) {
      const usos = new Map();
      for (const t of trs) for (const m of t.maquinas) {
        const k = m; if (!usos.has(k)) usos.set(k, new Set());
        usos.get(k).add(`${periodo === 'semana' ? `${DIAS_C[diaSemana(t.fecha)]} ` : ''}${t.personas.map((p) => nom[p.id]).filter(Boolean).join('/') || t.alias || ''}`);
      }
      if (usos.size) bloques.push(`\n*Recursos*\n${[...usos].map(([m, s]) => `${m} → ${[...s].join(', ')}`).join('\n')}`);
    }
  }
  return { texto: bloques.join('\n').replace(/\n{3,}/g, '\n\n').trim(), periodo, fecha: d.fecha, desde: d.desde };
}
function siguienteLaborable(f) { let x = sumarDias(f, 1); while ([0, 6].includes(diaSemana(x))) x = sumarDias(x, 1); return x; }

/* ---------- rutas ---------- */
function montar(app, asyncH) {
  const exige = (req, res, next) => (puedeEquipo(req.usuario) ? next() : res.status(403).json({ error: 'No tienes acceso' }));
  const soloOps = auth.permiso('planificar');
  app.get('/api/equipo', exige, asyncH(async (req, res) => {
    const f = req.query.fecha && FECHA_RE.test(req.query.fecha) ? req.query.fecha : hoyMadrid();
    res.json(await datos(req.usuario, f, Number(req.query.dias) > 1 ? 5 : 1));
  }));
  app.get('/api/equipo/resumen', exige, asyncH(async (req, res) => {
    const hoy = hoyMadrid();
    const d = await datos(req.usuario, hoy, 1);
    const aus = (pid) => d.ausencias.some((a) => a.recurso_id === pid && a.desde <= hoy && a.hasta >= hoy && a.hora_desde == null);
    const conTrabajo = new Set(d.tramos.flatMap((t) => t.personas.map((p) => p.id)));
    const cambios = todas(req.usuario) ? (await cambiosPendientes()).length : 0;
    res.json({ por_asignar: d.pendientes.length + d.sin_persona.length, personas: d.personas.length, sin_area: d.sin_area,
      sin_tareas: d.personas.filter((p) => !aus(p.id) && !conTrabajo.has(p.id)).length, areas: d.areas.map((a) => a.nombre), todas: d.todas, cambios });
  }));
  app.get('/api/equipo/texto', exige, asyncH(async (req, res) => res.json(await texto(req.usuario, req.query))));
  app.patch('/api/equipo/tramos/:id', exige, asyncH(async (req, res) => res.json(await cambiar(req.usuario, Number(req.params.id), req.body || {}))));
  app.post('/api/equipo/planificar', exige, asyncH(async (req, res) => res.status(201).json(await planificar(req.usuario, req.body || {}))));
  app.get('/api/equipo/cambios', soloOps, asyncH(async (req, res) => res.json({ cambios: await cambiosPendientes() })));
  app.post('/api/equipo/cambios/:id/visto', soloOps, asyncH(async (req, res) => {
    await preparar();
    await query('UPDATE equipo_cambios SET visto_por = $2, visto_en = now() WHERE id = $1 AND visto_en IS NULL', [Number(req.params.id), req.usuario.id]);
    res.json({ ok: true });
  }));
  app.post('/api/equipo/cambios/visto-todo', soloOps, asyncH(async (req, res) => {
    await preparar();
    await query('UPDATE equipo_cambios SET visto_por = $1, visto_en = now() WHERE visto_en IS NULL AND deshecho_en IS NULL', [req.usuario.id]);
    res.json({ ok: true });
  }));
  app.post('/api/equipo/cambios/:id/deshacer', soloOps, asyncH(async (req, res) => { await deshacer(req.usuario, Number(req.params.id)); res.json({ ok: true }); }));
  // áreas de un encargado (Usuarios)
  app.put('/api/usuarios/:id/areas', auth.permiso('usuarios'), asyncH(async (req, res) => {
    await preparar();
    const ids = (Array.isArray(req.body?.areas) ? req.body.areas : []).map(Number).filter((x) => Number.isInteger(x) && x > 0);
    await query('UPDATE usuarios SET areas = $2 WHERE id = $1', [Number(req.params.id), ids]);
    res.json({ ok: true, areas: ids });
  }));
}
module.exports = { montar, puedeEquipo, ambito, enAmbito, cambiosPendientes, preparar };
