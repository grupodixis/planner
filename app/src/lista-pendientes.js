/* 📋 Lista de pendientes: todo lo que le toca a cada persona, de diseñar a certificar y de cortar a colocar, en una
   lista clara, por orden de prioridad y con el botón que lleva a hacerlo. Por persona o por departamento.
   · Fuentes: tareas del cuadrante asignadas (y las del departamento sin nadie), pendientes que reparte el responsable,
     asuntos e incidencias de los que es responsable, presupuestos (partidas por revisar, próximo paso, correos al
     cliente por revisar), certificaciones en borrador de sus proyectos y lo que le espera por su rol (aprobar,
     autorizar, clasificar, revisar…).
   · Orden: lo que el responsable marca como prioritario, siempre arriba (nadie más lo baja); luego lo que frena a
     otros (vencido, ruta crítica ⚡, aprobaciones, la tarea de detrás empieza ya); hoy; esta semana; más adelante;
     esperando a otros. Dentro de cada grupo, el orden que cada uno se haya puesto a mano.
   · Lo sin dueño de un departamento: lo reparte el responsable, o alguien lo pide («la quiero yo») y el responsable
     lo autoriza.
   · «Hecho» se marca aquí o en su sitio; da igual dónde: queda hecho en los dos (las tareas, sin depender del parte). */
const { query, tx } = require('./db');
const auth = require('./auth');
const notif = require('./notificaciones');

const fallo = (status, msg) => Object.assign(new Error(msg), { status });
const hoyMadrid = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
const sumarDias = (f, n) => { const d = new Date(`${f}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
// fin de «esta semana»: el domingo; el sábado y el domingo ya cuenta la semana que viene
const finDeSemana = (f) => { const d = new Date(`${f}T12:00:00Z`); const dow = d.getUTCDay() || 7; return sumarDias(f, 7 - dow + (dow >= 6 ? 7 : 0)); };
const ddmm = (f) => (f ? `${String(f).slice(8, 10)}/${String(f).slice(5, 7)}` : '');
const fecha10 = (f) => (f ? (f instanceof Date ? f.toISOString() : String(f)).slice(0, 10) : null);
const plural = (n, a, b) => `${n} ${n === 1 ? a : b}`;

async function migrar() {
  await query(`
    ALTER TABLE departamentos ADD COLUMN IF NOT EXISTS responsable_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL;
    ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS departamento_id INTEGER REFERENCES departamentos(id) ON DELETE SET NULL;
    CREATE TABLE IF NOT EXISTS pendientes_manual (
      id SERIAL PRIMARY KEY,
      titulo TEXT NOT NULL,
      nota TEXT,
      proyecto_id INTEGER REFERENCES proyectos(id) ON DELETE CASCADE,
      departamento_id INTEGER REFERENCES departamentos(id) ON DELETE SET NULL,
      usuario_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
      fecha DATE,
      creado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
      creado TIMESTAMPTZ NOT NULL DEFAULT now(),
      hecho_en TIMESTAMPTZ,
      hecho_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL
    );
    CREATE INDEX IF NOT EXISTS pendientes_manual_abiertos ON pendientes_manual (usuario_id, departamento_id) WHERE hecho_en IS NULL;
    ALTER TABLE pendientes_manual ADD COLUMN IF NOT EXISTS aviso_en TIMESTAMPTZ;
    ALTER TABLE pendientes_manual ADD COLUMN IF NOT EXISTS avisado_en TIMESTAMPTZ;
    CREATE TABLE IF NOT EXISTS pendientes_orden (
      usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
      clave TEXT NOT NULL,
      pos INTEGER NOT NULL,
      PRIMARY KEY (usuario_id, clave)
    );
    CREATE TABLE IF NOT EXISTS pendientes_prioridad (
      clave TEXT PRIMARY KEY,
      por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
      en TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS pendientes_peticiones (
      id SERIAL PRIMARY KEY,
      clave TEXT NOT NULL,
      usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
      estado TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'aceptada', 'rechazada')),
      creado TIMESTAMPTZ NOT NULL DEFAULT now(),
      decidido_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
      decidido_en TIMESTAMPTZ
    );
    CREATE UNIQUE INDEX IF NOT EXISTS pendientes_peticion_viva ON pendientes_peticiones (clave, usuario_id) WHERE estado = 'pendiente';
  `);
}

/* ---------- personas y departamentos ---------- */
const SQL_USUARIO = `SELECT u.id, u.nombre, u.recurso_id, u.activo, COALESCE(u.departamento_id, r.departamento_id) AS departamento_id,
    ${auth.SQL_PERMISOS} AS permisos
  FROM usuarios u LEFT JOIN recursos r ON r.id = u.recurso_id`;
async function usuarios(where, params) {
  const { rows } = await query(`${SQL_USUARIO} WHERE u.activo AND ${where} ORDER BY u.nombre`, params);
  for (const u of rows) u.solo_mi_dia = auth.soloMiDia(u);
  return rows;
}
async function departamentos() {
  const { rows } = await query('SELECT id, nombre, responsable_id FROM departamentos ORDER BY orden, nombre');
  return rows;
}
// Responsable de un departamento: el que tiene asignado, o quien planifica / gestiona usuarios (encargados, Dirección)
const repartidor = (u) => auth.tiene(u, 'planificar') || auth.tiene(u, 'usuarios');
function esResponsable(u, depId, deps) {
  if (repartidor(u)) return true;
  return depId != null && deps.some((d) => d.id === Number(depId) && d.responsable_id === u.id);
}
async function responsablesDe(depId) {
  const ids = new Set();
  if (depId) { const { rows } = await query('SELECT responsable_id FROM departamentos WHERE id = $1 AND responsable_id IS NOT NULL', [depId]); rows.forEach((r) => ids.add(r.responsable_id)); }
  if (!ids.size) (await notif.conPermiso('planificar')).forEach((i) => ids.add(i));
  return [...ids];
}

/* ---------- fuentes ---------- */
// Cada pendiente: { clave, tipo, icono, titulo, alias, porque, fecha, url, accion, frena, espera, duenos: [usuario_id],
//   departamento_id, proyecto_id, cerrable }
function nuevo(x) { return { frena: false, espera: false, cerrable: false, duenos: [], porque: '', ...x }; }

// Tareas del cuadrante (las de los próximos 14 días y las que se quedaron sin cerrar del último mes)
async function deTareas(us, { depId, sinDueno }) {
  const hoy = hoyMadrid();
  const recursoDe = new Map(us.filter((u) => u.recurso_id).map((u) => [u.recurso_id, u.id]));
  const { rows } = await query(`
    SELECT t.id, t.codigo, t.nombre, t.estado, t.duracion_h::float AS horas, o.id AS orden_id, o.codigo AS ot, o.titulo AS ot_titulo,
           o.fecha_entrega::text AS entrega, p.id AS proyecto_id, COALESCE(p.alias, p.nombre) AS alias,
           COALESCE(lt.departamento_id, l.departamento_id) AS departamento_id,
           min(tr.fecha)::text AS primera, max(tr.fecha)::text AS ultima,
           min(tr.fecha) FILTER (WHERE tr.fecha >= $1)::text AS proxima,
           COALESCE(array_agg(DISTINCT a.recurso_id) FILTER (WHERE a.recurso_id IS NOT NULL), '{}') AS recursos,
           bool_or(a.recurso_id IS NULL) AS hay_sin_asignar
      FROM tareas t JOIN ordenes o ON o.id = t.orden_id LEFT JOIN proyectos p ON p.id = o.proyecto_id
      JOIN tramos tr ON tr.tarea_id = t.id
      LEFT JOIN tramo_asignaciones a ON a.tramo_id = tr.id
      LEFT JOIN lineas lt ON lt.id = tr.linea_id LEFT JOIN lineas l ON l.id = t.linea_id
     WHERE t.estado <> 'hecha' AND o.estado = 'abierta' AND NOT t.baja_presupuesto AND tr.fecha BETWEEN $2 AND $3
       AND t.proveedor_id IS NULL
     GROUP BY t.id, o.id, p.id, lt.departamento_id, l.departamento_id`, [hoy, sumarDias(hoy, -30), sumarDias(hoy, 13)]);
  if (!rows.length) return [];
  // ruta crítica y quién va detrás
  const rc = await require('./ruta-critica').calcular([...new Set(rows.map((r) => r.proyecto_id).filter(Boolean))]);
  const { rows: sig } = await query(`
    SELECT d.depende_de_id AS id, s.id AS sig_id, s.nombre, s.codigo,
           (SELECT min(x.fecha)::text FROM tramos x WHERE x.tarea_id = s.id) AS empieza,
           (SELECT string_agg(DISTINCT r.nombre, ', ') FROM tramos x JOIN tramo_asignaciones a ON a.tramo_id = x.id JOIN recursos r ON r.id = a.recurso_id WHERE x.tarea_id = s.id) AS quien
      FROM tarea_dependencias d JOIN tareas s ON s.id = d.tarea_id AND s.estado <> 'hecha'
     WHERE d.depende_de_id = ANY($1)`, [rows.map((r) => r.id)]);
  const siguiente = new Map(); for (const s of sig) if (!siguiente.has(s.id) || (s.empieza && s.empieza < siguiente.get(s.id).empieza)) siguiente.set(s.id, s);
  const out = [];
  // agrupadas por tarea (una tarea con varios días sale una vez)
  const vistas = new Map();
  for (const r of rows) {
    if (vistas.has(r.id)) continue; vistas.set(r.id, 1);
    const duenos = r.recursos.map((rid) => recursoDe.get(rid)).filter(Boolean);
    const libre = !r.recursos.length;
    if (!duenos.length && !(sinDueno && libre && (!depId || r.departamento_id === depId))) continue;
    const vencida = !r.proxima && r.ultima < hoy;
    const fecha = r.proxima || r.ultima;
    const c = rc.get(r.id);
    const s = siguiente.get(r.id);
    const porque = [];
    let frena = false;
    if (vencida) { porque.push(`Planificada hasta el ${ddmm(r.ultima)} y sin cerrar`); frena = true; }
    if (c?.critica) { porque.push(c.tarde ? `⚡ Va ${-c.holgura} día(s) tarde para la entrega del ${ddmm(r.entrega)}` : `⚡ Ruta crítica: sin margen para la entrega del ${ddmm(r.entrega)}`); frena = true; }
    if (s) {
      porque.push(`Después: ${s.nombre}${s.quien ? ` (${s.quien})` : ''}${s.empieza ? ` el ${ddmm(s.empieza)}` : ''}`);
      if (s.empieza && s.empieza <= sumarDias(hoy, 2)) frena = true;
    }
    if (!porque.length && r.entrega) porque.push(`Entrega ${ddmm(r.entrega)}`);
    out.push(nuevo({
      clave: `t:${r.id}`, tipo: 'tarea', icono: '🔧', titulo: r.nombre, codigo: r.codigo, alias: r.alias || r.ot_titulo,
      porque: porque.join(' · '), fecha, vencida, frena, duenos, sin_dueno: libre,
      departamento_id: r.departamento_id, proyecto_id: r.proyecto_id, cerrable: true, horas: r.horas,
      url: `/?tarea=${r.id}&fecha=${fecha}`, accion: vencida ? 'Cerrar o replanificar' : 'Abrir',
    }));
  }
  return out;
}

// Los que reparte el responsable (y los que esperan dueño en el departamento)
async function deManuales(us, { depId, sinDueno }) {
  const ids = us.map((u) => u.id);
  const { rows } = await query(`
    SELECT m.*, m.fecha::text AS fecha, COALESCE(p.alias, p.nombre) AS alias, c.nombre AS creado_nombre
      FROM pendientes_manual m LEFT JOIN proyectos p ON p.id = m.proyecto_id LEFT JOIN usuarios c ON c.id = m.creado_por
     WHERE m.hecho_en IS NULL AND (m.usuario_id = ANY($1) OR ($2::boolean AND m.usuario_id IS NULL AND ($3::int IS NULL OR m.departamento_id = $3)))`,
  [ids, !!sinDueno, depId || null]);
  return rows.map((m) => nuevo({
    clave: `m:${m.id}`, tipo: 'manual', icono: '📌', titulo: m.titulo, alias: m.alias, id: m.id,
    porque: [m.nota, m.creado_nombre ? `Lo pide ${m.creado_nombre}` : null, m.aviso_en && !m.avisado_en ? `⏰ Aviso el ${new Date(m.aviso_en).toLocaleString('es-ES', { timeZone: 'Europe/Madrid', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })}` : null].filter(Boolean).join(' · '),
    fecha: m.fecha, duenos: m.usuario_id ? [m.usuario_id] : [], sin_dueno: !m.usuario_id,
    departamento_id: m.departamento_id, proyecto_id: m.proyecto_id, cerrable: true,
    url: m.proyecto_id ? `/proyectos.html?p=${m.proyecto_id}` : null, accion: m.proyecto_id ? 'Ir al proyecto' : null,
    editable: true, nota: m.nota, usuario_id: m.usuario_id,
  }));
}

// Asuntos (capturas con responsable) e incidencias de las que es responsable
async function deAsuntos(us) {
  const ids = us.map((u) => u.id);
  const out = [];
  const { rows: cap } = await query(`
    SELECT c.id, c.texto, c.fecha_limite::text AS fecha, c.responsable_id, c.prioridad, COALESCE(p.alias, p.nombre, e.alias) AS alias, c.proyecto_id, c.expediente_id
      FROM capturas c LEFT JOIN proyectos p ON p.id = c.proyecto_id LEFT JOIN expedientes e ON e.id = c.expediente_id
     WHERE c.estado = 'asunto' AND c.responsable_id = ANY($1)`, [ids]);
  for (const c of cap) {
    out.push(nuevo({
      clave: `c:${c.id}`, tipo: 'asunto', icono: '📝', titulo: String(c.texto || 'asunto').replace(/\s+/g, ' ').slice(0, 90), expediente_id: c.expediente_id,
      alias: c.alias, fecha: c.fecha, duenos: [c.responsable_id], proyecto_id: c.proyecto_id, frena: c.prioridad === 'alta',
      porque: c.prioridad === 'alta' ? 'Prioridad alta' : 'Del inbox', url: null, cerrable: true, captura_id: c.id,
    }));
  }
  // lo que pasé a otro desde el inbox: me queda en «Esperando a otros» hasta que lo resuelva
  const { rows: pasados } = await query(`
    SELECT c.id, c.texto, c.fecha_limite::text AS fecha, c.clasificada_por, u.nombre AS responsable, COALESCE(p.alias, p.nombre) AS alias, c.proyecto_id
      FROM capturas c LEFT JOIN proyectos p ON p.id = c.proyecto_id JOIN usuarios u ON u.id = c.responsable_id
     WHERE c.estado = 'asunto' AND c.clasificada_por = ANY($1) AND c.responsable_id <> c.clasificada_por`, [ids]);
  for (const c of pasados) {
    out.push(nuevo({
      clave: `cd:${c.id}`, tipo: 'asunto', icono: '👉', titulo: String(c.texto || 'asunto').replace(/\s+/g, ' ').slice(0, 90),
      alias: c.alias, fecha: c.fecha, duenos: [c.clasificada_por], proyecto_id: c.proyecto_id, espera: true,
      porque: `Se lo pasaste a ${c.responsable}`, url: null,
    }));
  }
  const { rows: inc } = await query(`
    SELECT i.id, i.codigo, i.titulo, i.estado, i.gravedad, i.fecha_limite::text AS fecha, i.fecha_acordada::text AS acordada, i.responsable_id,
           COALESCE(p.alias, p.nombre) AS alias, i.proyecto_id
      FROM gestion_incidencias i LEFT JOIN proyectos p ON p.id = i.proyecto_id
     WHERE i.estado IN ('abierta', 'en_curso', 'esperando') AND i.responsable_id = ANY($1)`, [ids]);
  for (const i of inc) {
    const espera = i.estado === 'esperando';
    out.push(nuevo({
      clave: `i:${i.id}`, tipo: 'incidencia', icono: '⚠', titulo: `Incidencia ${i.codigo}: ${i.titulo}`, alias: i.alias,
      fecha: espera ? i.acordada || i.fecha : i.fecha, duenos: [i.responsable_id], proyecto_id: i.proyecto_id, espera,
      frena: !espera && i.gravedad === 'critica',
      porque: espera ? `Esperando respuesta${i.acordada ? ` · fecha acordada ${ddmm(i.acordada)}` : ''}` : i.gravedad === 'critica' ? 'Crítica' : `Incidencia ${i.gravedad || ''}`.trim(),
      url: `/incidencias.html?id=${i.id}`, accion: espera ? 'Ver' : 'Atender',
    }));
  }
  return out;
}

// Presupuestos de los que es responsable
async function dePresupuestos(us) {
  const ids = us.map((u) => u.id);
  const { rows } = await query(`
    SELECT b.id, b.codigo, b.titulo, b.estado, b.responsable_id, b.proximo_paso, b.proximo_en::text AS proximo_en,
           COALESCE(b.obra, b.titulo) AS alias,
           (SELECT count(*)::int FROM p2_partidas pa JOIN p2_capitulos ca ON ca.id = pa.capitulo_id WHERE ca.presupuesto_id = b.id AND NOT COALESCE(pa.revisada, false)) AS sin_revisar,
           (SELECT count(*)::int FROM p2_borradores_cliente x WHERE x.presupuesto_id = b.id AND x.estado = 'pendiente') AS borradores
      FROM p2_presupuestos b
     WHERE b.responsable_id = ANY($1) AND b.estado IN ('lead', 'preparacion', 'enviado') AND b.oculto_en IS NULL`, [ids]).catch(() => ({ rows: [] }));
  const out = [];
  for (const b of rows) {
    const base = { alias: b.alias, duenos: [b.responsable_id], url: `/presupuestos2.html?p=${b.id}` };
    if (b.borradores) out.push(nuevo({ ...base, clave: `pb:${b.id}`, tipo: 'presupuesto', icono: '✉', titulo: `Revisar ${plural(b.borradores, 'correo', 'correos')} al cliente (${b.codigo})`, porque: 'Preparado por Planéalo: revisa y envía', frena: true, accion: 'Revisar' }));
    if (b.estado === 'lead') {
      out.push(nuevo({ ...base, clave: `pl:${b.id}`, tipo: 'presupuesto', icono: '🎯', titulo: b.proximo_paso || `Contactar: ${b.titulo || b.codigo}`, fecha: b.proximo_en, porque: 'Lead', accion: 'Abrir' }));
    } else if (b.estado === 'preparacion' && b.sin_revisar) {
      out.push(nuevo({ ...base, clave: `pp:${b.id}`, tipo: 'presupuesto', icono: '💶', titulo: `Revisar ${plural(b.sin_revisar, 'partida', 'partidas')} del presupuesto ${b.codigo}`, fecha: b.proximo_en, porque: b.proximo_paso || 'Sin revisar no se puede enviar', accion: 'Revisar' }));
    } else if (b.estado === 'enviado') {
      out.push(nuevo({ ...base, clave: `pe:${b.id}`, tipo: 'presupuesto', icono: '📨', titulo: `Presupuesto ${b.codigo} enviado`, fecha: b.proximo_en, espera: true, porque: 'Esperando respuesta del cliente', accion: 'Ver' }));
    }
  }
  return out;
}

// Certificaciones en borrador de los proyectos de los que es responsable
async function deCertificaciones(us) {
  const ids = us.filter((u) => auth.tiene(u, 'certificar')).map((u) => u.id);
  if (!ids.length) return [];
  const { rows } = await query(`
    SELECT c.id, c.codigo, c.periodo_hasta::text AS hasta, p.responsable_id, p.id AS proyecto_id, COALESCE(p.alias, p.nombre) AS alias
      FROM certificaciones c JOIN proyectos p ON p.id = c.proyecto_id
     WHERE c.estado = 'borrador' AND p.responsable_id = ANY($1)`, [ids]);
  return rows.map((c) => nuevo({
    clave: `ce:${c.id}`, tipo: 'certificacion', icono: '📑', titulo: `Aprobar la certificación ${c.codigo}`, alias: c.alias,
    fecha: c.hasta, duenos: [c.responsable_id], proyecto_id: c.proyecto_id, porque: `Periodo hasta el ${ddmm(c.hasta)}`,
    url: `/certificaciones.html?cert=${c.id}`, accion: 'Preparar',
  }));
}

// 📜 Obras terminadas sin su acta de recepción y su certificado de buena ejecución (los pide la clasificación)
async function deRecepciones(us) {
  const ids = us.filter((u) => auth.tiene(u, 'proyectos') || auth.tiene(u, 'certificar')).map((u) => u.id);
  if (!ids.length) return [];
  let ls; try { ls = await require('./recepciones').lista(); } catch { return []; }
  return ls.filter((x) => x.estado !== 'completa' && x.proyecto_estado === 'activo' && (x.responsable_id ? ids.includes(x.responsable_id) : true))
    .map((x) => {
      const espera = x.estado === 'enviada';
      return nuevo({
        clave: `rc:${x.id}`, tipo: 'recepcion', icono: '📜', alias: x.alias, proyecto_id: x.id, espera,
        titulo: x.estado === 'sin_empezar' || x.estado === 'borrador' ? 'Recepción de obra: preparar el acta y el certificado de buena ejecución'
          : espera ? 'Esperando el acta y el certificado firmados' : 'Revisar el acta o el certificado que han vuelto firmados',
        fecha: x.enviada_en ? String(x.enviada_en).slice(0, 10) : null, duenos: x.responsable_id ? [x.responsable_id] : ids,
        porque: 'Obra terminada: sin acta y certificado no cuenta para la clasificación', url: `/recepciones.html?p=${x.id}`, accion: espera ? 'Ver' : 'Preparar',
      });
    });
}

// Lo que le espera por su rol (aprobar, autorizar, clasificar…): una línea por cola, sin fecha (es de hoy)
const COLAS = {
  vacaciones: ['🏖', (n) => `Dar paso a ${plural(n, 'petición', 'peticiones')} de vacaciones`, '/recursos.html?tipo=calendario', true, 'Revisar'],
  horas_extra: ['⏱', (n) => `Autorizar ${plural(n, 'hora extra', 'horas extra')}`, '/recursos.html?tipo=extras', true, 'Autorizar'],
  reuniones: ['👥', (n) => `Autorizar ${plural(n, 'reunión que corta', 'reuniones que cortan')} trabajo`, '/agenda.html', true, 'Autorizar'],
  festivos: ['🎉', (n) => `Autorizar ${plural(n, 'trabajo', 'trabajos')} en festivo`, '/', true, 'Autorizar'],
  cl_autorizar: ['🛒', (n) => `Autorizar ${plural(n, 'compra local', 'compras locales')}`, '/compras.html?vista=locales', true, 'Autorizar'],
  pedidos_aprobar: ['✔', (n) => `Aprobar ${plural(n, 'pedido', 'pedidos')} de compra`, '/compras.html', true, 'Aprobar'],
  mat_comprar: ['🧾', (n) => `Pedir ${plural(n, 'material que falta', 'materiales que faltan')}`, '/logistica.html', true, 'Pedir'],
  mat_recibir: ['📥', (n) => `Recibir ${plural(n, 'material', 'materiales')}`, '/logistica.html', false, 'Recibir'],
  mat_revisar: ['📦', (n) => `Revisar stock de ${plural(n, 'material', 'materiales')}`, '/logistica.html', false, 'Revisar'],
  bandeja: ['📥', (n) => `Clasificar ${plural(n, 'captura', 'capturas')} de la bandeja`, '/bandeja.html', false, 'Clasificar'],
  justificantes: ['📎', (n) => `Revisar ${plural(n, 'justificante', 'justificantes')} de faltas`, '/recursos.html?tipo=calendario', false, 'Revisar'],
  costes_docs: ['🧾', (n) => `Revisar ${plural(n, 'factura o albarán', 'facturas y albaranes')}`, '/compras.html?vista=costes', false, 'Revisar'],
  correo: ['✉', (n) => `Revisar ${plural(n, 'correo', 'correos')} de entrada`, '/correo.html', false, 'Revisar'],
  documentos: ['📂', (n) => `${plural(n, 'documento caducado o que falta', 'documentos caducados o que faltan')}`, '/documentacion.html', false, 'Renovar'],
  cap_validar: ['🎓', (n) => `Validar ${plural(n, 'capacidad', 'capacidades')}`, '/capacidades.html', false, 'Validar'],
  inv_ubicar: ['📍', (n) => `Ubicar ${plural(n, 'lote', 'lotes')} en el almacén`, '/inventario.html', false, 'Ubicar'],
};
async function deColas(us) {
  const { contadores } = require('./operario');
  const porClave = new Map();
  for (const u of us) {
    if (u.solo_mi_dia) continue;
    const c = await contadores(u).catch(() => ({}));
    for (const [k, def] of Object.entries(COLAS)) {
      const n = Number(c[k]) || 0;
      if (!n) continue;
      const x = porClave.get(k) || nuevo({ clave: `q:${k}`, tipo: 'cola', icono: def[0], titulo: def[1](n), url: def[2], frena: def[3], accion: def[4], porque: 'Por tu función', duenos: [] });
      x.duenos.push(u.id); porClave.set(k, x);
    }
  }
  return [...porClave.values()];
}

// Peticiones «la quiero yo» que esperan a este responsable
async function peticionesPara(u, deps) {
  const { rows } = await query(`
    SELECT pe.id, pe.clave, pe.creado, pe.usuario_id, us.nombre AS quien, COALESCE(us.departamento_id, r.departamento_id) AS departamento_id
      FROM pendientes_peticiones pe JOIN usuarios us ON us.id = pe.usuario_id LEFT JOIN recursos r ON r.id = us.recurso_id
     WHERE pe.estado = 'pendiente' ORDER BY pe.creado`);
  const mias = rows.filter((p) => esResponsable(u, p.departamento_id, deps));
  if (!mias.length) return [];
  const titulos = await titulosDe(mias.map((p) => p.clave));
  return mias.map((p) => ({ ...p, titulo: titulos.get(p.clave) || p.clave }));
}
async function titulosDe(claves) {
  const out = new Map();
  const t = claves.filter((k) => k.startsWith('t:')).map((k) => Number(k.slice(2)));
  const m = claves.filter((k) => k.startsWith('m:')).map((k) => Number(k.slice(2)));
  if (t.length) (await query(`SELECT t.id, t.nombre, COALESCE(p.alias, p.nombre) AS alias FROM tareas t JOIN ordenes o ON o.id = t.orden_id LEFT JOIN proyectos p ON p.id = o.proyecto_id WHERE t.id = ANY($1)`, [t])).rows.forEach((r) => out.set(`t:${r.id}`, `${r.nombre}${r.alias ? ` · ${r.alias}` : ''}`));
  if (m.length) (await query(`SELECT m.id, m.titulo, COALESCE(p.alias, p.nombre) AS alias FROM pendientes_manual m LEFT JOIN proyectos p ON p.id = m.proyecto_id WHERE m.id = ANY($1)`, [m])).rows.forEach((r) => out.set(`m:${r.id}`, `${r.titulo}${r.alias ? ` · ${r.alias}` : ''}`));
  return out;
}

/* ---------- la lista ---------- */
const GRUPOS = ['prioridad', 'frena', 'hoy', 'semana', 'luego', 'espera', 'libre'];
async function lista(viewer, { usuarioId, depId }) {
  const deps = await departamentos();
  let us; let modo;
  if (depId) {
    if (viewer.solo_mi_dia) throw fallo(403, 'Solo puedes ver tu lista');
    us = await usuarios('COALESCE(u.departamento_id, r.departamento_id) = $1', [depId]);
    modo = 'departamento';
  } else {
    const id = usuarioId || viewer.id;
    us = await usuarios('u.id = $1', [id]);
    if (!us.length) throw fallo(404, 'Persona no encontrada');
    if (id !== viewer.id && !esResponsable(viewer, us[0].departamento_id, deps)) throw fallo(403, 'Solo el responsable ve la lista de otra persona');
    modo = 'persona';
  }
  const miDep = modo === 'departamento' ? depId : us[0]?.departamento_id || null;
  const opts = { depId: miDep, sinDueno: !!miDep };
  const partes = await Promise.all([deTareas(us, opts), deManuales(us, opts), deAsuntos(us), dePresupuestos(us), deCertificaciones(us), deRecepciones(us), deColas(us)]);
  let items = partes.flat();
  // prioridades del responsable, orden propio y peticiones
  const claves = items.map((x) => x.clave);
  const [{ rows: pri }, { rows: ord }, { rows: pet }] = await Promise.all([
    query(`SELECT pr.clave, u.nombre FROM pendientes_prioridad pr LEFT JOIN usuarios u ON u.id = pr.por WHERE pr.clave = ANY($1)`, [claves]),
    query('SELECT clave, pos FROM pendientes_orden WHERE usuario_id = $1 AND clave = ANY($2)', [modo === 'persona' ? us[0].id : viewer.id, claves]),
    query(`SELECT pe.clave, pe.usuario_id, u.nombre FROM pendientes_peticiones pe JOIN usuarios u ON u.id = pe.usuario_id WHERE pe.estado = 'pendiente' AND pe.clave = ANY($1)`, [claves]),
  ]);
  const prioridad = new Map(pri.map((r) => [r.clave, r.nombre || 'el responsable']));
  const pos = new Map(ord.map((r) => [r.clave, r.pos]));
  const peticiones = new Map(); for (const p of pet) { if (!peticiones.has(p.clave)) peticiones.set(p.clave, []); peticiones.get(p.clave).push(p); }
  const nombre = new Map(us.map((u) => [u.id, u.nombre]));
  const hoy = hoyMadrid(); const domingo = finDeSemana(hoy);
  for (const x of items) {
    x.prioridad = prioridad.get(x.clave) || null;
    x.pos = pos.has(x.clave) ? pos.get(x.clave) : null;
    x.quien = x.duenos.map((i) => nombre.get(i)).filter(Boolean);
    x.peticiones = (peticiones.get(x.clave) || []).map((p) => ({ usuario_id: p.usuario_id, nombre: p.nombre }));
    x.pedida_por_mi = x.peticiones.some((p) => p.usuario_id === viewer.id);
    x.vencida = x.vencida || (!!x.fecha && x.fecha < hoy && !x.espera);
    x.grupo = x.sin_dueno ? 'libre'
      : x.prioridad ? 'prioridad'
        : x.espera ? 'espera'
          : x.frena || x.vencida ? 'frena'
            : !x.fecha || x.fecha <= hoy ? 'hoy'
              : x.fecha <= domingo ? 'semana' : 'luego';
    x.puede_priorizar = !x.espera && esResponsable(viewer, x.departamento_id || miDep, deps);
    x.puede_cerrar = x.cerrable && (x.duenos.includes(viewer.id) || esResponsable(viewer, x.departamento_id || miDep, deps));
    x.puede_pedir = !!x.sin_dueno && (x.tipo === 'manual' || !!viewer.recurso_id);
  }
  // orden: grupo; dentro, el orden propio y después la fecha (sin fecha, al final del grupo)
  items.sort((a, b) => GRUPOS.indexOf(a.grupo) - GRUPOS.indexOf(b.grupo)
    || (a.pos ?? 1e9) - (b.pos ?? 1e9)
    || (a.fecha || '9999') .localeCompare(b.fecha || '9999')
    || a.titulo.localeCompare(b.titulo));
  const resp = esResponsable(viewer, miDep, deps);
  return {
    modo, hoy,
    persona: modo === 'persona' ? { id: us[0].id, nombre: us[0].nombre, departamento_id: us[0].departamento_id } : null,
    departamento_id: miDep,
    departamentos: deps.map((d) => ({ ...d, soy_responsable: esResponsable(viewer, d.id, deps) })),
    personas: modo === 'departamento' ? us.map((u) => ({ id: u.id, nombre: u.nombre })) : undefined,
    puede_repartir: resp,
    peticiones: resp ? await peticionesPara(viewer, deps) : [],
    items,
  };
}

/* ---------- acciones ---------- */
async function cerrar(u, clave) {
  const deps = await departamentos();
  const [tipo, idTxt] = String(clave).split(':'); const id = Number(idTxt);
  if (!Number.isInteger(id)) throw fallo(400, 'Pendiente no válido');
  if (tipo === 't') {
    const { rows: [t] } = await query(`
      SELECT t.id, t.estado, COALESCE(l.departamento_id, NULL) AS departamento_id,
             EXISTS (SELECT 1 FROM tramos x JOIN tramo_asignaciones a ON a.tramo_id = x.id WHERE x.tarea_id = t.id AND a.recurso_id = $2) AS mia
        FROM tareas t LEFT JOIN lineas l ON l.id = t.linea_id WHERE t.id = $1`, [id, u.recurso_id || 0]);
    if (!t) throw fallo(404, 'Tarea no encontrada');
    if (!t.mia && !esResponsable(u, t.departamento_id, deps) && !auth.tiene(u, 'proyectos')) throw fallo(403, 'Esa tarea no es tuya');
    if (t.estado === 'hecha') return { ok: true };
    await tx(async (c) => {
      await c.query(`UPDATE tareas SET estado = 'hecha', hecha_en = now(), hecha_por = $2, actualizado = now(), actualizado_por = $2 WHERE id = $1`, [id, u.id]);
      await c.query('INSERT INTO historial (usuario_id, tarea_id, accion, detalle) VALUES ($1,$2,$3,$4)', [u.id, id, 'estado', { estado: 'hecha', por: 'pendientes' }]);
    });
  } else if (tipo === 'm') {
    const { rows: [m] } = await query('SELECT * FROM pendientes_manual WHERE id = $1', [id]);
    if (!m) throw fallo(404, 'Pendiente no encontrado');
    if (m.usuario_id !== u.id && !esResponsable(u, m.departamento_id, deps)) throw fallo(403, 'Ese pendiente no es tuyo');
    await query('UPDATE pendientes_manual SET hecho_en = now(), hecho_por = $2 WHERE id = $1 AND hecho_en IS NULL', [id, u.id]);
    if (m.creado_por && m.creado_por !== u.id) {
      notif.avisarLuego([m.creado_por], 'pendientes', { titulo: `✔ Hecho: ${m.titulo}`, cuerpo: `Lo ha marcado ${u.nombre}`, url: '/pendientes.html', tag: `pend-m${id}` });
    }
  } else if (tipo === 'c') {
    // un asunto del inbox: lo cierra su responsable o quien planifica
    const { rows: [c] } = await query('SELECT * FROM capturas WHERE id = $1', [id]);
    if (!c) throw fallo(404, 'Asunto no encontrado');
    if (c.responsable_id !== u.id && !auth.tiene(u, 'planificar')) throw fallo(403, 'Ese asunto no es tuyo');
    await query(`UPDATE capturas SET estado = 'resuelta', resuelta_por = $2, resuelta_en = now() WHERE id = $1 AND estado IN ('asunto', 'bandeja')`, [id, u.id]);
    if (c.clasificada_por && c.clasificada_por !== u.id) {
      notif.avisarLuego([c.clasificada_por], 'capturas', { titulo: `✔ Hecho: ${String(c.texto || '').slice(0, 80)}`, cuerpo: `Lo ha resuelto ${u.nombre}`, url: '/pendientes.html', tag: `captura-${id}` });
    }
  } else throw fallo(400, 'Esto se cierra en su sitio');
  await query('DELETE FROM pendientes_prioridad WHERE clave = $1', [clave]);
  return { ok: true };
}

// Datos de un pendiente sin dueño (tarea o manual) para pedirlo o asignarlo
async function libre(clave) {
  const [tipo, idTxt] = String(clave).split(':'); const id = Number(idTxt);
  if (tipo === 't') {
    const { rows: [t] } = await query(`SELECT t.id, t.nombre AS titulo, l.departamento_id FROM tareas t LEFT JOIN lineas l ON l.id = t.linea_id WHERE t.id = $1 AND t.estado <> 'hecha'`, [id]);
    return t ? { tipo, id, ...t } : null;
  }
  if (tipo === 'm') {
    const { rows: [m] } = await query('SELECT id, titulo, departamento_id, usuario_id FROM pendientes_manual WHERE id = $1 AND hecho_en IS NULL', [id]);
    return m ? { tipo, ...m } : null;
  }
  return null;
}
async function asignar(c, x, usuarioId, porId) {
  if (x.tipo === 'm') { await c.query('UPDATE pendientes_manual SET usuario_id = $2 WHERE id = $1', [x.id, usuarioId]); return; }
  const { rows: [us] } = await c.query('SELECT recurso_id FROM usuarios WHERE id = $1', [usuarioId]);
  if (!us?.recurso_id) throw fallo(409, 'Esa persona no tiene ficha de recurso: asígnala desde el cuadrante');
  // a los tramos de la tarea que no tienen a nadie (de hoy en adelante)
  const { rowCount } = await c.query(`
    INSERT INTO tramo_asignaciones (tramo_id, recurso_id, asignado_por)
    SELECT x.id, $2, $3 FROM tramos x WHERE x.tarea_id = $1 AND x.fecha >= $4
       AND NOT EXISTS (SELECT 1 FROM tramo_asignaciones a WHERE a.tramo_id = x.id)`, [x.id, us.recurso_id, porId, hoyMadrid()]);
  if (!rowCount) throw fallo(409, 'Esa tarea ya no tiene días sin asignar');
}

/* ⏰ Recordatorios: un pendiente con hora de aviso manda un aviso al móvil (a su dueño, o a quien lo apuntó) a esa hora */
// «AAAA-MM-DDTHH:MM» en hora de Madrid (o con zona) → fecha absoluta
function avisoEn(v) {
  if (!v) return null;
  const s = String(v).trim();
  const m = s.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{1,2}):(\d{2})/);
  if (!m) return null;
  if (/[zZ]|[+-]\d{2}:?\d{2}$/.test(s)) { const d = new Date(s); return Number.isNaN(d.getTime()) ? null : d.toISOString(); }
  // hora de Madrid: se prueba el desfase de ese día
  const base = Date.UTC(...m[1].split('-').map((x, i) => Number(x) - (i === 1 ? 1 : 0)), Number(m[2]), Number(m[3]));
  const off = (new Date(base).toLocaleString('sv-SE', { timeZone: 'Europe/Madrid' }).slice(11, 13) - new Date(base).getUTCHours() + 24) % 24;
  return new Date(base - off * 3600e3).toISOString();
}
async function repasarAvisos() {
  const { rows } = await query(`UPDATE pendientes_manual SET avisado_en = now()
     WHERE hecho_en IS NULL AND avisado_en IS NULL AND aviso_en IS NOT NULL AND aviso_en <= now() AND aviso_en > now() - interval '1 day'
     RETURNING id, titulo, nota, usuario_id, creado_por, proyecto_id`);
  for (const m of rows) {
    notif.avisarLuego([m.usuario_id || m.creado_por], 'pendientes', { titulo: `⏰ ${m.titulo}`, cuerpo: m.nota || 'Recordatorio', url: '/pendientes.html', tag: `pend-aviso-${m.id}`, urgente: true });
  }
}

function montar(app, asyncH) {
  migrar().catch((e) => console.error('pendientes: migración', e.message));
  setInterval(() => repasarAvisos().catch((e) => console.warn('pendientes: avisos', e.message)), 60 * 1000).unref?.();

  app.get('/api/lista-pendientes', asyncH(async (req, res) => {
    const usuarioId = Number(req.query.usuario) || null;
    const depId = Number(req.query.departamento) || null;
    res.json(await lista(req.usuario, { usuarioId, depId }));
  }));

  // Resumen para el icono de la cabecera: lo que frena, lo prioritario y lo de hoy
  app.get('/api/lista-pendientes/resumen', asyncH(async (req, res) => {
    const l = await lista(req.usuario, {});
    const n = (g) => l.items.filter((x) => x.grupo === g).length;
    // 📌 recordatorios apuntados a mano que tocan hoy (o ya pasaron): salen como tarjeta en Mi día
    const rec = l.items.filter((x) => x.tipo === 'manual' && ['prioridad', 'frena', 'hoy'].includes(x.grupo));
    res.json({ prioridad: n('prioridad'), frena: n('frena'), hoy: n('hoy'), peticiones: l.peticiones.length, recordatorios: rec.length, recordatorios_txt: rec.slice(0, 3).map((x) => x.titulo) });
  }));

  // Orden propio: la lista de claves en el orden que quiere (de un grupo)
  app.post('/api/lista-pendientes/orden', asyncH(async (req, res) => {
    const claves = (Array.isArray(req.body?.claves) ? req.body.claves : []).map(String).filter((k) => /^[a-z]+:[a-z_0-9]+$/.test(k)).slice(0, 300);
    if (!claves.length) throw fallo(400, 'Falta el orden');
    await tx(async (c) => {
      for (let i = 0; i < claves.length; i++) {
        await c.query(`INSERT INTO pendientes_orden (usuario_id, clave, pos) VALUES ($1,$2,$3) ON CONFLICT (usuario_id, clave) DO UPDATE SET pos = $3`, [req.usuario.id, claves[i], i + 1]);
      }
    });
    res.json({ ok: true });
  }));

  // El responsable marca (o quita) un pendiente como prioritario: va siempre arriba
  app.post('/api/lista-pendientes/prioridad', asyncH(async (req, res) => {
    const clave = String(req.body?.clave || '');
    if (!/^[a-z]+:[a-z_0-9]+$/.test(clave)) throw fallo(400, 'Pendiente no válido');
    const deps = await departamentos();
    if (!repartidor(req.usuario) && !deps.some((d) => d.responsable_id === req.usuario.id)) throw fallo(403, 'Solo el responsable marca prioridades');
    if (req.body?.prioridad) await query('INSERT INTO pendientes_prioridad (clave, por) VALUES ($1,$2) ON CONFLICT (clave) DO UPDATE SET por = $2, en = now()', [clave, req.usuario.id]);
    else await query('DELETE FROM pendientes_prioridad WHERE clave = $1', [clave]);
    res.json({ ok: true });
  }));

  app.post('/api/lista-pendientes/cerrar', asyncH(async (req, res) => { res.json(await cerrar(req.usuario, req.body?.clave)); }));

  // «La quiero yo»: pide un pendiente sin dueño de su departamento; lo autoriza el responsable
  app.post('/api/lista-pendientes/pedir', asyncH(async (req, res) => {
    const clave = String(req.body?.clave || '');
    const x = await libre(clave);
    if (!x) throw fallo(404, 'Ese pendiente ya no está libre');
    if (x.tipo === 'm' && x.usuario_id) throw fallo(409, 'Ya tiene dueño');
    const deps = await departamentos();
    // el responsable no necesita pedirlo: se lo queda
    if (esResponsable(req.usuario, x.departamento_id, deps)) {
      await tx((c) => asignar(c, x, req.usuario.id, req.usuario.id));
      return res.json({ ok: true, asignada: true });
    }
    await query(`INSERT INTO pendientes_peticiones (clave, usuario_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [clave, req.usuario.id]);
    notif.avisarLuego(responsablesDe(x.departamento_id), 'pendientes', {
      titulo: `🙋 ${req.usuario.nombre} pide: ${x.titulo}`, cuerpo: 'Autorízalo o recházalo en la lista de pendientes', url: '/pendientes.html', tag: `pend-pide-${clave}`,
    });
    res.json({ ok: true, pedida: true });
  }));
  app.post('/api/lista-pendientes/pedir/anular', asyncH(async (req, res) => {
    await query(`DELETE FROM pendientes_peticiones WHERE clave = $1 AND usuario_id = $2 AND estado = 'pendiente'`, [String(req.body?.clave || ''), req.usuario.id]);
    res.json({ ok: true });
  }));

  // El responsable autoriza o rechaza una petición
  app.post('/api/lista-pendientes/peticiones/:id', asyncH(async (req, res) => {
    const aceptar = req.body?.decision === 'aceptar';
    const { rows: [p] } = await query(`SELECT pe.*, COALESCE(us.departamento_id, r.departamento_id) AS dep FROM pendientes_peticiones pe JOIN usuarios us ON us.id = pe.usuario_id LEFT JOIN recursos r ON r.id = us.recurso_id WHERE pe.id = $1 AND pe.estado = 'pendiente'`, [Number(req.params.id)]);
    if (!p) throw fallo(404, 'Esa petición ya está decidida');
    const deps = await departamentos();
    const x = await libre(p.clave);
    if (!esResponsable(req.usuario, x?.departamento_id ?? p.dep, deps)) throw fallo(403, 'La decide el responsable del departamento');
    await tx(async (c) => {
      if (aceptar) {
        if (!x || (x.tipo === 'm' && x.usuario_id)) throw fallo(409, 'Ya no está libre: alguien se la ha quedado');
        await asignar(c, x, p.usuario_id, req.usuario.id);
        // las demás peticiones del mismo pendiente quedan rechazadas
        await c.query(`UPDATE pendientes_peticiones SET estado = 'rechazada', decidido_por = $2, decidido_en = now() WHERE clave = $1 AND estado = 'pendiente' AND id <> $3`, [p.clave, req.usuario.id, p.id]);
      }
      await c.query(`UPDATE pendientes_peticiones SET estado = $2, decidido_por = $3, decidido_en = now() WHERE id = $1`, [p.id, aceptar ? 'aceptada' : 'rechazada', req.usuario.id]);
    });
    notif.avisarLuego([p.usuario_id], 'pendientes', {
      titulo: aceptar ? `✔ Es tuyo: ${x?.titulo || 'el pendiente que pediste'}` : `✗ No: ${x?.titulo || 'el pendiente que pediste'}`,
      cuerpo: `Lo ha decidido ${req.usuario.nombre}`, url: '/pendientes.html', tag: `pend-dec-${p.id}`,
    });
    res.json({ ok: true });
  }));

  // El responsable reparte: crea un pendiente (para alguien o para el departamento) o asigna uno libre
  const leerManual = (b) => ({
    titulo: String(b?.titulo || '').trim().replace(/\s+/g, ' ').slice(0, 200),
    nota: b?.nota ? String(b.nota).trim().slice(0, 1000) : null,
    proyecto_id: Number(b?.proyecto_id) || null,
    departamento_id: Number(b?.departamento_id) || null,
    usuario_id: Number(b?.usuario_id) || null,
    fecha: /^\d{4}-\d{2}-\d{2}$/.test(b?.fecha || '') ? b.fecha : null,
    aviso_en: avisoEn(b?.aviso_en),
  });
  app.post('/api/lista-pendientes/manual', asyncH(async (req, res) => {
    const m = leerManual(req.body);
    if (!m.titulo) throw fallo(400, 'Escribe qué hay que hacer');
    const deps = await departamentos();
    const propio = m.usuario_id === req.usuario.id && !m.departamento_id;
    if (!propio && !esResponsable(req.usuario, m.departamento_id, deps)) throw fallo(403, 'Lo reparte el responsable del departamento');
    const { rows: [n] } = await query(`INSERT INTO pendientes_manual (titulo, nota, proyecto_id, departamento_id, usuario_id, fecha, creado_por, aviso_en)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, [m.titulo, m.nota, m.proyecto_id, m.departamento_id, m.usuario_id, m.fecha, req.usuario.id, m.aviso_en]);
    if (req.body?.prioridad) await query('INSERT INTO pendientes_prioridad (clave, por) VALUES ($1,$2) ON CONFLICT DO NOTHING', [`m:${n.id}`, req.usuario.id]);
    if (m.usuario_id && m.usuario_id !== req.usuario.id) {
      notif.avisarLuego([m.usuario_id], 'pendientes', { titulo: `📌 ${req.usuario.nombre} te pasa: ${m.titulo}`, cuerpo: m.fecha ? `Para el ${ddmm(m.fecha)}` : '', url: '/pendientes.html', tag: `pend-m${n.id}` });
    }
    res.status(201).json({ id: n.id });
  }));
  app.patch('/api/lista-pendientes/manual/:id', asyncH(async (req, res) => {
    const { rows: [m] } = await query('SELECT * FROM pendientes_manual WHERE id = $1', [Number(req.params.id)]);
    if (!m) throw fallo(404, 'Pendiente no encontrado');
    const deps = await departamentos();
    const propio = m.creado_por === req.usuario.id && m.usuario_id === req.usuario.id;
    if (!propio && !esResponsable(req.usuario, m.departamento_id, deps)) throw fallo(403, 'Lo cambia el responsable del departamento');
    const n = { ...m, ...Object.fromEntries(Object.entries(leerManual({ ...m, fecha: fecha10(m.fecha), ...req.body })).filter(([k]) => k in (req.body || {}))) };
    if (!n.titulo) throw fallo(400, 'Escribe qué hay que hacer');
    if ('aviso_en' in (req.body || {})) await query('UPDATE pendientes_manual SET aviso_en = $2, avisado_en = NULL WHERE id = $1', [m.id, n.aviso_en]);
    await query(`UPDATE pendientes_manual SET titulo = $2, nota = $3, proyecto_id = $4, departamento_id = $5, usuario_id = $6, fecha = $7 WHERE id = $1`,
      [m.id, n.titulo, n.nota, n.proyecto_id, n.departamento_id, n.usuario_id, n.fecha]);
    if (n.usuario_id && n.usuario_id !== m.usuario_id && n.usuario_id !== req.usuario.id) {
      notif.avisarLuego([n.usuario_id], 'pendientes', { titulo: `📌 ${req.usuario.nombre} te pasa: ${n.titulo}`, cuerpo: '', url: '/pendientes.html', tag: `pend-m${m.id}` });
    }
    res.json({ ok: true });
  }));
  app.delete('/api/lista-pendientes/manual/:id', asyncH(async (req, res) => {
    const { rows: [m] } = await query('SELECT * FROM pendientes_manual WHERE id = $1', [Number(req.params.id)]);
    if (!m) throw fallo(404, 'Pendiente no encontrado');
    const deps = await departamentos();
    if (m.creado_por !== req.usuario.id && !esResponsable(req.usuario, m.departamento_id, deps)) throw fallo(403, 'Lo quita el responsable del departamento');
    await query('DELETE FROM pendientes_manual WHERE id = $1', [m.id]);
    await query('DELETE FROM pendientes_prioridad WHERE clave = $1', [`m:${m.id}`]);
    res.json({ ok: true });
  }));
  // El responsable asigna directamente un pendiente libre (tarea o manual) a alguien
  app.post('/api/lista-pendientes/asignar', asyncH(async (req, res) => {
    const x = await libre(String(req.body?.clave || ''));
    if (!x) throw fallo(404, 'Ese pendiente ya no está libre');
    const deps = await departamentos();
    if (!esResponsable(req.usuario, x.departamento_id, deps)) throw fallo(403, 'Lo reparte el responsable del departamento');
    const usuarioId = Number(req.body?.usuario_id);
    if (!usuarioId) throw fallo(400, 'Falta a quién');
    await tx((c) => asignar(c, x, usuarioId, req.usuario.id));
    await query(`UPDATE pendientes_peticiones SET estado = CASE WHEN usuario_id = $2 THEN 'aceptada' ELSE 'rechazada' END, decidido_por = $3, decidido_en = now() WHERE clave = $1 AND estado = 'pendiente'`, [req.body.clave, usuarioId, req.usuario.id]);
    if (usuarioId !== req.usuario.id) notif.avisarLuego([usuarioId], 'pendientes', { titulo: `📌 ${req.usuario.nombre} te pasa: ${x.titulo}`, cuerpo: '', url: '/pendientes.html', tag: `pend-${req.body.clave}` });
    res.json({ ok: true });
  }));

  // Quién es el responsable de cada departamento y en qué departamento está cada persona de oficina
  const gestiona = auth.permiso('recursos', 'usuarios');
  app.get('/api/lista-pendientes/equipo', asyncH(async (req, res) => {
    const { rows } = await query(`SELECT u.id, u.nombre, u.departamento_id AS propio, r.departamento_id AS de_ficha, COALESCE(u.departamento_id, r.departamento_id) AS departamento_id
      FROM usuarios u LEFT JOIN recursos r ON r.id = u.recurso_id WHERE u.activo ORDER BY u.nombre`);
    res.json({ departamentos: await departamentos(), usuarios: rows });
  }));
  app.put('/api/lista-pendientes/departamentos/:id', gestiona, asyncH(async (req, res) => {
    const r = Number(req.body?.responsable_id) || null;
    const { rowCount } = await query('UPDATE departamentos SET responsable_id = $2 WHERE id = $1', [Number(req.params.id), r]);
    if (!rowCount) throw fallo(404, 'Departamento no encontrado');
    res.json({ ok: true });
  }));
  app.put('/api/lista-pendientes/usuarios/:id', gestiona, asyncH(async (req, res) => {
    const d = Number(req.body?.departamento_id) || null;
    const { rowCount } = await query('UPDATE usuarios SET departamento_id = $2 WHERE id = $1', [Number(req.params.id), d]);
    if (!rowCount) throw fallo(404, 'Usuario no encontrado');
    res.json({ ok: true });
  }));
}

module.exports = { avisoEn, montar, lista };
