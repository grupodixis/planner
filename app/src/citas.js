/* 📅 Agenda y citas (16/12/2026). El calendario es de Planéalo (no hay calendario externo).
   · Una cita: título, día (o días), hora de inicio y fin (o todo el día), lugar, notas, privada, con quién va y «de qué
     es»: un expediente (lead, presupuesto o proyecto, por su código o alias) o un centro de coste, o nada.
   · La agenda de una persona junta sus citas, sus tareas de OT asignadas (tramos del cuadrante), sus ausencias, sus
     pendientes con fecha y los festivos. Cada agenda va por separado: se elige de quién se mira.
   · Quién ve la agenda de quién se configura por rol (⚙ en la agenda; quien tiene el permiso «usuarios»):
     solo la suya, la de todos, o la de todos menos ciertos roles (Operaciones ve la de todos menos Dirección).
     Quien ve la agenda de otro puede ponerle citas. Las citas privadas de otro se ven como «Ocupado» y las
     ausencias de otro sin el motivo (salvo RRHH).
   · Al ponerle una cita a otro, le llega un aviso (tipo «citas»). */
const { query, tx } = require('./db');
const auth = require('./auth');
const REU = require('./reuniones');   // 👥 lo que hace que una cita ocupe a quien va

const fallo = (s, m) => Object.assign(new Error(m), { status: s });
const texto = (v, n) => { const t = String(v ?? '').trim(); return t ? t.slice(0, n) : null; };
const num = (v) => (v === '' || v == null || Number.isNaN(Number(v)) ? null : Number(v));
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const fecha = (v) => (FECHA.test(String(v || '')) ? String(v) : null);
const hora = (v) => { if (v == null || v === '') return null; if (typeof v === 'number') return v; const [h, m] = String(v).split(':').map(Number); return Number.isFinite(h) ? h + (m || 0) / 60 : null; };
const ROLES_DE = (u) => [u.rol, ...(u.roles_extra || [])].filter(Boolean);
const AJUSTE = 'agenda_ver';
// por defecto: cada uno la suya; Operaciones y Planificador, la de todos menos Dirección; Dirección, la de todos
const POR_DEFECTO = { operaciones: { ve: 'todos', menos: ['direccion'] }, planificador: { ve: 'todos', menos: ['direccion'] }, direccion: { ve: 'todos', menos: [] } };

async function migrar() {
  await query(`CREATE TABLE IF NOT EXISTS citas (
      id SERIAL PRIMARY KEY, titulo TEXT NOT NULL, fecha DATE NOT NULL, fecha_hasta DATE, hora_desde NUMERIC(4,2), hora_hasta NUMERIC(4,2),
      lugar TEXT, notas TEXT, privada BOOLEAN NOT NULL DEFAULT false,
      expediente_id INT REFERENCES expedientes(id) ON DELETE SET NULL, centro_id INT REFERENCES centros_coste(id) ON DELETE SET NULL,
      estado TEXT NOT NULL DEFAULT 'prevista' CHECK (estado IN ('prevista', 'hecha', 'no_hecha', 'cancelada')),
      creado_por INT REFERENCES usuarios(id) ON DELETE SET NULL, creado TIMESTAMPTZ NOT NULL DEFAULT now(), actualizado TIMESTAMPTZ NOT NULL DEFAULT now(),
      CHECK (fecha_hasta IS NULL OR fecha_hasta >= fecha))`);
  await query(`CREATE TABLE IF NOT EXISTS cita_personas (cita_id INT NOT NULL REFERENCES citas(id) ON DELETE CASCADE,
      usuario_id INT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE, PRIMARY KEY (cita_id, usuario_id))`);
  await query('CREATE INDEX IF NOT EXISTS citas_fecha ON citas (fecha)');
  await query('CREATE INDEX IF NOT EXISTS citas_expediente ON citas (expediente_id)');
  await query('CREATE INDEX IF NOT EXISTS cita_personas_usuario ON cita_personas (usuario_id)');
  await REU.migrar();
}

async function reglas() {
  const { rows: [r] } = await query('SELECT valor FROM ajustes WHERE clave = $1', [AJUSTE]);
  return r?.valor?.roles || POR_DEFECTO;
}
// ¿puede «yo» ver (y poner citas en) la agenda de «otro»? otro = { id, rol, roles_extra }
function puedeVerCon(yo, otro, R) {
  if (!otro) return false;
  if (otro.id === yo.id || auth.tiene(yo, 'usuarios')) return true;
  const deOtro = ROLES_DE(otro);
  return ROLES_DE(yo).some((k) => {
    const r = R[k];
    if (!r || r.ve === 'suya') return false;
    if (r.ve === 'todos') return !deOtro.some((x) => (r.menos || []).includes(x));
    if (r.ve === 'roles') return deOtro.some((x) => (r.roles || []).includes(x));
    return false;
  });
}
async function visibles(yo) {
  const R = await reglas();
  const { rows } = await query(`SELECT u.id, u.nombre, u.rol, u.roles_extra, u.recurso_id, r.nombre AS rol_nombre, split_part(u.email, '@', 1) AS cuenta
      FROM usuarios u LEFT JOIN roles r ON r.clave = u.rol WHERE u.activo IS NOT FALSE ORDER BY u.nombre`);
  return rows.filter((u) => puedeVerCon(yo, u, R));
}
async function exigirVer(yo, ids) {
  const vis = new Set((await visibles(yo)).map((u) => u.id));
  for (const id of ids) if (!vis.has(id)) throw fallo(403, 'No puedes ver ni poner citas en esa agenda');
}

const ddmm = (f) => { const [, m, d] = String(f).split('-'); return `${Number(d)}/${Number(m)}`; };
const hhmm = (x) => (x == null ? '' : `${Math.floor(x)}:${String(Math.round((x % 1) * 60)).padStart(2, '0')}`);

// lo que se ve de una cita (con quién va, de qué es)
const SQL_CITA = `SELECT c.*, e.codigo AS exp_codigo, e.alias AS exp_alias, pr.id AS proyecto_id, pr.codigo AS proyecto_codigo,
    (SELECT p.id FROM p2_presupuestos p WHERE p.expediente_id = e.id ORDER BY p.id LIMIT 1) AS p2_id,
    cc.codigo AS centro_codigo, cc.nombre AS centro_nombre, u.nombre AS creado_por_nombre, o.codigo AS orden_codigo, sl.nombre AS sala, COALESCE(cl.nombre, c.cliente_nombre) AS cliente,
    (SELECT nombre FROM usuarios WHERE id = c.corte_por) AS corte_por_nombre,
    COALESCE((SELECT json_agg(json_build_object('id', x.id, 'nombre', x.nombre) ORDER BY x.nombre) FROM cita_recursos cr JOIN recursos x ON x.id = cr.recurso_id WHERE cr.cita_id = c.id), '[]') AS recursos,
    COALESCE((SELECT json_agg(json_build_object('id', x.id, 'nombre', x.nombre) ORDER BY x.nombre) FROM cita_personas cp JOIN usuarios x ON x.id = cp.usuario_id WHERE cp.cita_id = c.id), '[]') AS personas
  FROM citas c LEFT JOIN expedientes e ON e.id = c.expediente_id LEFT JOIN proyectos pr ON pr.expediente_id = e.id
  LEFT JOIN centros_coste cc ON cc.id = c.centro_id LEFT JOIN usuarios u ON u.id = c.creado_por
  LEFT JOIN ordenes o ON o.id = c.orden_id LEFT JOIN lineas sl ON sl.id = c.sala_id LEFT JOIN clientes cl ON cl.id = c.cliente_id`;
async function cargar(id) {
  const { rows: [c] } = await query(`${SQL_CITA} WHERE c.id = $1`, [id]);
  if (!c) throw fallo(404, 'Cita no encontrada');
  return c;
}
const deQue = (c) => (c.exp_codigo ? `📁 ${c.exp_codigo}${c.exp_alias ? ` · ${c.exp_alias}` : ''}${c.orden_codigo ? ` · OT ${c.orden_codigo}` : ''}` : c.centro_codigo ? `🧮 ${c.centro_codigo} · ${c.centro_nombre}` : c.cliente ? `🤝 ${c.cliente}` : null);
const urlDe = (c) => (c.proyecto_id ? `/proyectos.html?p=${c.proyecto_id}` : c.p2_id ? `/presupuestos2.html?p=${c.p2_id}` : null);

// ¿puede cambiarla? quien la creó, quien administra y quien autoriza cortes; quien va, si va solo (una reunión de varios no la mueve cualquiera)
const puedeCambiar = (yo, c) => !yo.solo_mi_dia && (c.creado_por === yo.id || auth.tiene(yo, 'usuarios') || (c.ocupa && !c.privada && REU.autoriza(yo))
  || ((c.personas || []).some((p) => p.id === yo.id) && (!c.ocupa || (c.personas.length + (c.recursos || []).length) === 1)));
const enteros = (l) => [...new Set((Array.isArray(l) ? l : []).map(Number).filter((x) => Number.isInteger(x) && x > 0))].slice(0, 200);
const deOcupar = (c) => !c.privada && c.hora_desde != null && (!c.fecha_hasta || String(c.fecha_hasta) === String(c.fecha));

function datos(b, parcial) {
  const d = {};
  if (!parcial || 'titulo' in b) { d.titulo = texto(b.titulo, 200); if (!d.titulo) throw fallo(400, 'Escribe de qué va la cita'); }
  if (!parcial || 'fecha' in b) { d.fecha = fecha(b.fecha); if (!d.fecha) throw fallo(400, 'Falta el día'); }
  if ('fecha_hasta' in b) d.fecha_hasta = fecha(b.fecha_hasta);
  if (!parcial || 'hora_desde' in b || 'todo_dia' in b) {
    if (b.todo_dia) { d.hora_desde = null; d.hora_hasta = null; } else {
      d.hora_desde = hora(b.hora_desde); d.hora_hasta = hora(b.hora_hasta);
      if (d.hora_desde == null) throw fallo(400, 'Falta la hora (o marca «todo el día»)');
      if (d.hora_hasta == null || d.hora_hasta <= d.hora_desde) d.hora_hasta = Math.min(24, d.hora_desde + 1);
      d.hora_desde = REU.fin4(d.hora_desde); d.hora_hasta = Math.max(d.hora_desde + 0.25, REU.fin4(d.hora_hasta));   // rejilla de 15 minutos
    }
  }
  if ('lugar' in b) d.lugar = texto(b.lugar, 300);
  if ('notas' in b) d.notas = texto(b.notas, 4000);
  if ('privada' in b) d.privada = !!b.privada;
  if ('expediente_id' in b) d.expediente_id = num(b.expediente_id);
  if ('centro_id' in b) d.centro_id = num(b.centro_id);
  if ('tipo' in b) { if (!REU.TIPOS[b.tipo]) throw fallo(400, 'Tipo de cita no válido'); d.tipo = b.tipo; }
  for (const k of ['viaje_ida', 'viaje_vuelta']) if (k in b) d[k] = Math.max(0, Math.min(480, Math.round((num(b[k]) || 0) / 15) * 15));
  if ('orden_id' in b) d.orden_id = num(b.orden_id);
  if ('cliente_id' in b) d.cliente_id = num(b.cliente_id);
  if ('cliente_nombre' in b) d.cliente_nombre = texto(b.cliente_nombre, 200);
  if ('externos' in b) d.externos = texto(b.externos, 1000);
  if ('sala_id' in b) d.sala_id = num(b.sala_id);
  if ('enlace' in b) { d.enlace = texto(b.enlace, 500); if (d.enlace && !/^https?:\/\//i.test(d.enlace)) throw fallo(400, 'El enlace de la videollamada tiene que empezar por https://'); }
  if ('estado' in b) { if (!['prevista', 'hecha', 'no_hecha', 'cancelada'].includes(b.estado)) throw fallo(400, 'Estado no válido'); d.estado = b.estado; }
  if (d.fecha_hasta && d.fecha && d.fecha_hasta < d.fecha) d.fecha_hasta = null;
  return d;
}

function avisar(ids, yo, c, que) {
  const otros = ids.filter((id) => id !== yo.id);
  if (!otros.length) return;
  const cuando = `${ddmm(c.fecha)}${c.hora_desde != null ? ` a las ${hhmm(Number(c.hora_desde))}` : ''}`;
  require('./notificaciones').avisarLuego(otros, 'citas', { titulo: `📅 ${yo.nombre} ${que}: ${c.titulo}`, cuerpo: cuando, url: `/agenda.html?d=${c.fecha}&cita=${c.id}`, tag: `cita-${c.id}` });
}

function montar(app, asyncH) {
  // con la base de datos recién creada, las tablas de las que depende (expedientes, clientes…) aún se están haciendo: se reintenta
  const preparar = (n) => migrar().catch((e) => { if (n > 0) setTimeout(() => preparar(n - 1), 1000); else console.error('citas: migración', e.message); });
  preparar(30);
  REU.montar(app, asyncH);

  // de quién puedo ver la agenda
  app.get('/api/agenda/personas', asyncH(async (req, res) => {
    const vis = await visibles(req.usuario);
    res.json({ yo: req.usuario.id, personas: vis.map((u) => ({ id: u.id, nombre: u.nombre, rol: u.rol_nombre,
      // si hay dos cuentas con el mismo nombre, se distinguen por la cuenta
      cuenta: vis.filter((x) => x.nombre.trim().toLowerCase() === u.nombre.trim().toLowerCase()).length > 1 ? u.cuenta : null })), configurar: auth.tiene(req.usuario, 'usuarios') });
  }));

  // la agenda de una persona entre dos días
  app.get('/api/agenda', asyncH(async (req, res) => {
    const de = num(req.query.de) || req.usuario.id;
    const desde = fecha(req.query.desde); const hasta = fecha(req.query.hasta);
    if (!desde || !hasta || hasta < desde) throw fallo(400, 'Indica desde y hasta (AAAA-MM-DD)');
    await exigirVer(req.usuario, [de]);
    const yoMismo = de === req.usuario.id;
    const verMotivo = yoMismo || auth.tiene(req.usuario, 'rrhh') || auth.tiene(req.usuario, 'usuarios');
    const { rows: [u] } = await query('SELECT id, nombre, recurso_id FROM usuarios WHERE id = $1', [de]);
    if (!u) throw fallo(404, 'Persona no encontrada');
    const items = [];
    // citas
    const { rows: citas } = await query(`${SQL_CITA} WHERE c.estado <> 'cancelada' AND c.fecha <= $3 AND COALESCE(c.fecha_hasta, c.fecha) >= $2
        AND EXISTS (SELECT 1 FROM cita_personas cp WHERE cp.cita_id = c.id AND cp.usuario_id = $1) ORDER BY c.fecha, c.hora_desde NULLS FIRST`, [de, desde, hasta]);
    for (const c of citas) {
      const oculta = c.privada && !yoMismo && !(c.personas || []).some((p) => p.id === req.usuario.id) && c.creado_por !== req.usuario.id;
      items.push(oculta
        ? { tipo: 'cita', id: c.id, oculta: true, titulo: 'Ocupado', fecha: c.fecha, fecha_hasta: c.fecha_hasta, hora_desde: c.hora_desde, hora_hasta: c.hora_hasta }
        : { tipo: 'cita', ...c, de_que: deQue(c), url: urlDe(c), editable: puedeCambiar(req.usuario, c) });
    }
    // tareas de OT asignadas (el cuadrante)
    if (u.recurso_id) {
      const { rows } = await query(`SELECT tr.id, tr.fecha, tr.hora_inicio, tr.duracion_h, t.nombre AS tarea, o.codigo AS ot, p.id AS proyecto_id, p.codigo AS proyecto_codigo,
          COALESCE(p.alias, p.nombre) AS proyecto
        FROM tramo_asignaciones ta JOIN tramos tr ON tr.id = ta.tramo_id JOIN tareas t ON t.id = tr.tarea_id JOIN ordenes o ON o.id = t.orden_id
        LEFT JOIN proyectos p ON p.id = o.proyecto_id WHERE ta.recurso_id = $1 AND tr.fecha BETWEEN $2 AND $3 ORDER BY tr.fecha, tr.hora_inicio`, [u.recurso_id, desde, hasta]);
      for (const t of rows) {
        items.push({ tipo: 'tarea', id: t.id, fecha: t.fecha, hora_desde: Number(t.hora_inicio), hora_hasta: Math.min(24, Number(t.hora_inicio) + Number(t.duracion_h)),
          titulo: t.tarea, de_que: `🛠 OT ${t.ot}${t.proyecto ? ` · ${t.proyecto}` : ''}`, url: t.proyecto_id ? `/proyectos.html?p=${t.proyecto_id}` : null });
      }
      const { rows: aus } = await query(`SELECT id, tipo, desde, hasta, hora_desde, hora_hasta, notas FROM ausencias WHERE recurso_id = $1 AND desde <= $3 AND hasta >= $2`, [u.recurso_id, desde, hasta]);
      const TIPO = { vacaciones: '🏖 Vacaciones', baja: '🩺 Baja', permiso: 'Permiso', formacion: '🎓 Formación' };
      for (const a of aus) {
        items.push({ tipo: 'ausencia', id: a.id, fecha: a.desde, fecha_hasta: a.hasta, hora_desde: a.hora_desde == null ? null : Number(a.hora_desde), hora_hasta: a.hora_hasta == null ? null : Number(a.hora_hasta),
          titulo: verMotivo ? (TIPO[a.tipo] || 'Ausencia') : 'Ausente', notas: verMotivo ? a.notas : null });
      }
    }
    // lo apuntado cada día (lo que antes estaba en «Mi mes»): horas trabajadas y no productivas
    let horas = [];
    if (u.recurso_id) {
      const { rows } = await query(`SELECT fecha, sum(horas) FILTER (WHERE tipo = 'productivo')::float AS real_h, sum(horas) FILTER (WHERE tipo = 'no_productivo')::float AS no_prod_h
          FROM registros WHERE recurso_id = $1 AND fecha BETWEEN $2 AND $3 GROUP BY fecha`, [u.recurso_id, desde, hasta]);
      horas = rows.map((r) => ({ fecha: r.fecha instanceof Date ? r.fecha.toLocaleDateString('sv-SE') : String(r.fecha).slice(0, 10), real_h: Math.round((r.real_h || 0) * 100) / 100, no_prod_h: Math.round((r.no_prod_h || 0) * 100) / 100 }));
    }
    // pendientes con fecha (solo los suyos, si es su agenda o los ve quien administra)
    const { rows: pend } = await query(`SELECT m.id, m.titulo, m.fecha, m.aviso_en, p.id AS proyecto_id, COALESCE(p.alias, p.nombre) AS proyecto
        FROM pendientes_manual m LEFT JOIN proyectos p ON p.id = m.proyecto_id
        WHERE m.usuario_id = $1 AND m.hecho_en IS NULL AND m.fecha BETWEEN $2 AND $3`, [de, desde, hasta]);
    for (const m of pend) items.push({ tipo: 'pendiente', id: m.id, fecha: m.fecha, titulo: m.titulo, de_que: m.proyecto ? `🏗 ${m.proyecto}` : null, url: '/pendientes.html' });
    const { rows: fest } = await query(`SELECT fecha, nombre FROM festivos WHERE fecha BETWEEN $1 AND $2`, [desde, hasta]).catch(() => ({ rows: [] }));
    for (const f of fest) items.push({ tipo: 'festivo', fecha: f.fecha, titulo: `🎉 ${f.nombre}` });
    // las fechas como texto AAAA-MM-DD
    for (const i of items) for (const k of ['fecha', 'fecha_hasta']) if (i[k] instanceof Date) i[k] = i[k].toLocaleDateString('sv-SE');
    for (const i of items) for (const k of ['hora_desde', 'hora_hasta']) if (i[k] != null) i[k] = Number(i[k]);
    res.json({ persona: { id: u.id, nombre: u.nombre }, items, horas, apunta: !!u.recurso_id });
  }));

  // «¿De qué es?»: expedientes (código, alias, cliente u obra) y centros de coste
  app.get('/api/agenda/de-que', asyncH(async (req, res) => {
    const q = texto(req.query.q, 80);
    if (!q) return res.json([]);
    const like = `%${q}%`;
    const { rows: exp } = await query(`WITH m AS (
        SELECT DISTINCT e.id FROM expedientes e LEFT JOIN proyectos pr ON pr.expediente_id = e.id
          LEFT JOIN p2_presupuestos p ON p.expediente_id = e.id AND p.oculto_en IS NULL LEFT JOIN clientes c ON c.id = COALESCE(pr.cliente_id, p.cliente_id)
        WHERE e.codigo ILIKE $1 OR e.alias ILIKE $1 OR pr.nombre ILIKE $1 OR pr.codigo ILIKE $1 OR p.titulo ILIKE $1 OR c.nombre ILIKE $1
           OR p.lead_datos->'cliente'->>'nombre' ILIKE $1 OR pr.obra ILIKE $1 OR p.obra ILIKE $1 LIMIT 60)
      SELECT 'expediente' AS tipo, e.id, e.codigo, e.alias, COALESCE(pr.nombre, x.titulo) AS titulo,
        COALESCE(cp.nombre, cx.nombre, x.lead_datos->'cliente'->>'nombre', pr.cliente) AS cliente,
        CASE WHEN pr.id IS NOT NULL THEN 'proyecto' WHEN x.estado = 'lead' THEN 'lead' ELSE 'presupuesto' END AS fase
      FROM m JOIN expedientes e ON e.id = m.id LEFT JOIN proyectos pr ON pr.expediente_id = e.id
      LEFT JOIN LATERAL (SELECT * FROM p2_presupuestos WHERE expediente_id = e.id AND oculto_en IS NULL ORDER BY id DESC LIMIT 1) x ON true
      LEFT JOIN clientes cp ON cp.id = pr.cliente_id LEFT JOIN clientes cx ON cx.id = x.cliente_id
      WHERE pr.id IS NOT NULL OR x.id IS NOT NULL
      ORDER BY (pr.id IS NOT NULL AND pr.estado = 'activo') DESC, e.id DESC LIMIT 8`, [like]);
    const { rows: cc } = await query(`SELECT id, codigo, nombre FROM centros_coste WHERE activo AND proyecto_id IS NULL AND (codigo ILIKE $1 OR nombre ILIKE $1) ORDER BY codigo LIMIT 6`, [like]);
    const { rows: cls } = req.query.clientes ? await query('SELECT id, nombre FROM clientes WHERE nombre ILIKE $1 ORDER BY nombre LIMIT 5', [like]) : { rows: [] };
    res.json([...exp.slice(0, 8), ...cls.map((x) => ({ tipo: 'cliente', id: x.id, titulo: x.nombre })), ...cc.map((c) => ({ tipo: 'centro', id: c.id, codigo: c.codigo, titulo: c.nombre }))]);
  }));

  app.get('/api/citas/:id', asyncH(async (req, res) => {
    const c = await cargar(Number(req.params.id));
    const voy = (c.personas || []).some((p) => p.id === req.usuario.id);
    if (!voy && !puedeCambiar(req.usuario, c)) {
      if (req.usuario.solo_mi_dia) throw fallo(403, 'No vas a esa cita');
      if (c.privada) throw fallo(403, 'Es una cita privada');
      if ((c.personas || []).length) await exigirVer(req.usuario, c.personas.map((p) => p.id).slice(0, 1));
    }
    res.json({ ...c, autoriza: REU.autoriza(req.usuario), de_que: deQue(c), url: urlDe(c), editable: puedeCambiar(req.usuario, c) });
  }));

  // a quién se puede apuntar: a una cita de trabajo, a cualquiera de la empresa; a una privada o de todo el día, solo a quien puedo ver
  async function exigirConvocar(yo, d, ids) {
    if (d.privada || d.hora_desde == null) return exigirVer(yo, ids);
    const { rows } = await query('SELECT count(*)::int AS n FROM usuarios WHERE id = ANY($1::int[]) AND activo IS NOT FALSE', [ids]);
    if (rows[0].n !== ids.length) throw fallo(400, 'Alguna de esas personas ya no tiene cuenta');
  }
  async function guardarQuien(c, id, personas, recursos) {
    if (personas) {
      await c.query('DELETE FROM cita_personas WHERE cita_id = $1 AND NOT (usuario_id = ANY($2::int[]))', [id, personas]);
      for (const p of personas) await c.query('INSERT INTO cita_personas (cita_id, usuario_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [id, p]);
    }
    if (recursos) {
      await c.query('DELETE FROM cita_recursos WHERE cita_id = $1 AND NOT (recurso_id = ANY($2::int[]))', [id, recursos]);
      for (const p of recursos) await c.query(`INSERT INTO cita_recursos (cita_id, recurso_id) SELECT $1, id FROM recursos WHERE id = $2 AND tipo = 'operario' ON CONFLICT DO NOTHING`, [id, p]);
    }
  }
  // la OT tiene que ser del proyecto del expediente; el lead recién creado (p2_id) trae su expediente
  async function coser(c, id, b) {
    if (b.p2_id) {
      await c.query('UPDATE citas SET expediente_id = (SELECT expediente_id FROM p2_presupuestos WHERE id = $2) WHERE id = $1', [id, Number(b.p2_id)]);
      await c.query('UPDATE p2_presupuestos p SET cliente_id = c.cliente_id FROM citas c WHERE c.id = $1 AND p.id = $2 AND p.cliente_id IS NULL AND c.cliente_id IS NOT NULL', [id, Number(b.p2_id)]);
    }
    await c.query(`UPDATE citas c SET orden_id = NULL WHERE c.id = $1 AND c.orden_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ordenes o JOIN proyectos p ON p.id = o.proyecto_id WHERE o.id = c.orden_id AND p.expediente_id = c.expediente_id)`, [id]);
  }
  const pedirPermiso = (yo, c) => require('./notificaciones').avisarLuego(REU.autorizadores().then((l) => l.filter((x) => x !== yo.id)), 'citas',
    { titulo: `⏳ Por autorizar: ${c.titulo}`, cuerpo: `${yo.nombre} · ${ddmm(c.fecha)} a las ${hhmm(Number(c.hora_desde))}. Corta trabajo planificado`, url: `/agenda.html?d=${c.fecha}&cita=${c.id}`, tag: `cita-aut-${c.id}` });

  // { titulo, tipo, fecha, hora_desde, hora_hasta, personas [usuarios], recursos [operarios sin cuenta], …, corte: true si se ha visto y aceptado a quién se corta }
  app.post('/api/citas', asyncH(async (req, res) => {
    const b = req.body || {};
    const d = datos(b, false);
    const recursos = enteros(b.recursos);
    const personas = Array.isArray(b.personas) && (b.personas.length || recursos.length) ? enteros(b.personas) : [req.usuario.id];
    await exigirConvocar(req.usuario, d, personas);
    d.ocupa = deOcupar(d);
    const { id, r: hecho } = await tx(async (c) => {
      if (d.ocupa) d.codigo = await REU.siguienteCodigo(c);
      const cols = Object.keys(d);
      const { rows: [n] } = await c.query(`INSERT INTO citas (${cols.join(', ')}, creado_por) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}, $${cols.length + 1}) RETURNING id`, [...Object.values(d), req.usuario.id]);
      await guardarQuien(c, n.id, personas, recursos);
      await coser(c, n.id, b);
      return { id: n.id, r: await REU.aplicar(c, n.id, req.usuario, null, b.corte === true) };
    });
    const c = await cargar(id);
    avisar(personas, req.usuario, c, 'te ha puesto una cita');
    if (hecho.corte === 'pendiente') pedirPermiso(req.usuario, c);
    res.status(201).json({ ...c, aviso: hecho.aviso });
  }));

  app.put('/api/citas/:id', asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const antes = await cargar(id);
    if (!puedeCambiar(req.usuario, antes)) throw fallo(403, 'La cambia quien la convocó o quien autoriza');
    const b = req.body || {};
    const d = datos(b, true);
    const recursos = Array.isArray(b.recursos) ? enteros(b.recursos) : null;
    let nuevas = null;
    if (Array.isArray(b.personas)) {
      nuevas = enteros(b.personas);
      if (!nuevas.length && !(recursos || antes.recursos).length) throw fallo(400, 'La cita tiene que ser de alguien');
      const yaIban = new Set((antes.personas || []).map((p) => p.id));
      await exigirConvocar(req.usuario, { privada: antes.privada, hora_desde: antes.hora_desde, ...d }, nuevas.filter((p) => !yaIban.has(p)));
    }
    const hecho = await tx(async (c) => {
      await c.query('SELECT 1 FROM citas WHERE id = $1 FOR UPDATE', [id]);
      const era = await REU.leer(c, id);
      const cols = Object.keys(d);
      if (cols.length) await c.query(`UPDATE citas SET ${cols.map((k, i) => `${k} = $${i + 2}`).join(', ')}, actualizado = now() WHERE id = $1`, [id, ...Object.values(d)]);
      await guardarQuien(c, id, nuevas, recursos);
      await coser(c, id, b);
      // las citas de antes de haber reuniones no ocupan hasta que se cambian de hora, de día o de gente
      if (era.ocupa || ['fecha', 'hora_desde', 'personas', 'tipo', 'privada'].some((k) => k in b)) {
        const { rows: [x] } = await c.query('SELECT privada, hora_desde, fecha::text AS fecha, fecha_hasta::text AS fecha_hasta, codigo FROM citas WHERE id = $1', [id]);
        const ocupa = deOcupar(x);
        await c.query('UPDATE citas SET ocupa = $2, codigo = COALESCE(codigo, $3) WHERE id = $1', [id, ocupa, ocupa && !x.codigo ? await REU.siguienteCodigo(c) : null]);
      }
      return REU.aplicar(c, id, req.usuario, era, b.corte === true);
    });
    const c = await cargar(id);
    const movida = ['fecha', 'hora_desde', 'hora_hasta', 'fecha_hasta'].some((k) => k in d && String(k.startsWith('hora') && d[k] != null ? Number(d[k]) : d[k] ?? '') !== String(antes[k] instanceof Date ? antes[k].toLocaleDateString('sv-SE') : k.startsWith('hora') && antes[k] != null ? Number(antes[k]) : antes[k] ?? ''));
    const eran = (antes.personas || []).map((p) => p.id); const son = (c.personas || []).map((p) => p.id);
    if (d.estado === 'cancelada') avisar(eran, req.usuario, c, 'ha anulado la cita');
    else {
      if (movida) avisar(eran.filter((p) => son.includes(p)), req.usuario, c, 'ha cambiado la cita');
      if (nuevas) { avisar(son.filter((p) => !eran.includes(p)), req.usuario, c, 'te ha puesto una cita'); avisar(eran.filter((p) => !son.includes(p)), req.usuario, c, 'te ha quitado de la cita'); }
    }
    if (hecho.corte === 'pendiente' && (antes.corte !== 'pendiente' || movida)) pedirPermiso(req.usuario, c);
    res.json({ ...c, aviso: hecho.aviso });
  }));

  app.delete('/api/citas/:id', asyncH(async (req, res) => {
    const c = await cargar(Number(req.params.id));
    if (!puedeCambiar(req.usuario, c)) throw fallo(403, 'La borra quien la convocó o quien autoriza');
    const aviso = await tx(async (t) => { const a = await REU.quitar(t, c.id, req.usuario); await t.query('DELETE FROM citas WHERE id = $1', [c.id]); return a; });
    if (c.estado === 'prevista') avisar((c.personas || []).map((p) => p.id), req.usuario, c, 'ha anulado la cita');
    res.json({ ok: true, aviso });
  }));

  // ⚙ quién ve qué agenda, por rol
  app.get('/api/agenda/reglas', asyncH(async (req, res) => {
    if (!auth.tiene(req.usuario, 'usuarios')) throw fallo(403, 'Lo configura quien administra usuarios');
    const { rows: roles } = await query('SELECT clave, nombre FROM roles ORDER BY orden, nombre');
    res.json({ roles, reglas: await reglas() });
  }));
  app.put('/api/agenda/reglas', asyncH(async (req, res) => {
    if (!auth.tiene(req.usuario, 'usuarios')) throw fallo(403, 'Lo configura quien administra usuarios');
    const { rows: roles } = await query('SELECT clave FROM roles');
    const ok = new Set(roles.map((r) => r.clave));
    const entrada = req.body?.reglas || {};
    const R = {};
    for (const [k, v] of Object.entries(entrada)) {
      if (!ok.has(k) || !v || !['suya', 'todos', 'roles'].includes(v.ve)) continue;
      R[k] = { ve: v.ve, menos: (v.menos || []).filter((x) => ok.has(x)), roles: (v.roles || []).filter((x) => ok.has(x)) };
    }
    await query(`INSERT INTO ajustes (clave, valor) VALUES ($1, $2) ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor`, [AJUSTE, JSON.stringify({ roles: R })]);
    res.json({ reglas: R });
  }));
}

module.exports = { montar, puedeVerCon, reglas, POR_DEFECTO };
