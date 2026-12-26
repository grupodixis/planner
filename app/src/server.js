const path = require('path');
const express = require('express');
const { query, tx, esperarBD } = require('./db');
const auth = require('./auth');
const { leerRequisitosTipo } = require('./gestion');
const { migrar } = require('./migraciones');

const app = express();
app.disable('x-powered-by');
// Cabeceras de seguridad: nadie puede meter Planéalo dentro de otra web (clickjacking), el navegador no adivina tipos,
// no se manda la dirección completa a otras webs y solo esta web puede pedir micrófono y cámara
app.use((req, res, next) => {
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Content-Security-Policy', "frame-ancestors 'self'; base-uri 'self'; object-src 'none'");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'microphone=(self), camera=(self), geolocation=(self), payment=(), usb=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  next();
});
// Detrás de nginx/Docker la IP real llega en X-Forwarded-For (para el bloqueo de intentos)
app.set('trust proxy', 'loopback, uniquelocal');
// La importación de proyectos admite archivos grandes; el resto, 100 kB
app.use('/api/importar', express.json({ limit: '2mb' }));
app.use('/api/semillero', express.json({ limit: '1mb' }));
app.use('/api/aceptar', express.json({ limit: '600kb' }));
app.use('/api/rrhh/mio', express.json({ limit: '600kb' }));   // la firma del operario (PNG)   // la firma del cliente (PNG)
app.use(express.json({ limit: '100kb' }));
const eventos = require('./eventos');
app.use(eventos.notificador);   // avisa en vivo a las demás pantallas abiertas
const actividadLog = require('./actividad-log');
app.use(actividadLog.middleware);   // 📜 log de actividad: cada cambio que sale bien (para el parte y los Movimientos)
app.use(require('./menciones').middleware);   // 💬 @nombre en cualquier texto → aviso a esa persona
actividadLog.arrancar();

const asyncH = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// Versión desplegada (la escribe desplegar-vps.sh con el commit de GitHub); «dev» en el PC
const VERSION = (() => { try { return require('fs').readFileSync(path.join(__dirname, '..', 'public', 'version.txt'), 'utf8').trim(); } catch { return 'dev'; } })();
app.get('/health', (req, res) => res.json({ ok: true, version: VERSION }));

/* ---------- Autenticación ---------- */

require('./ia').montarPublico(app, express);   // MCP: Claude Code / Antigravity entran con su clave de IA (solo herramientas de la pasarela)
require('./pin').publico(app, asyncH);   // entrar con PIN desde un dispositivo autorizado (sin sesión)
require('./ofertas-portal').montar(app, asyncH);   // el proveedor responde la petición de precio (enlace sin sesión)
require('./seguimiento-ext').montarPublico(app, asyncH);   // el taller externo cuenta cómo van sus tareas (enlace sin sesión)
require('./transportes').montarPublico(app, asyncH);   // el transportista dice cómo va el envío a Menorca (enlace sin sesión)
require('./incidencias').montarPublico(app, asyncH);   // el proveedor responde a una incidencia (enlace sin sesión)
require('./pedido-transporte').montarPublico(app, asyncH);   // el proveedor confirma el pedido y cómo lo envía (enlace sin sesión)
require('./presupuestos-aceptar').montarPublico(app, asyncH, express);
require('./recepciones').montarPublico(app, asyncH);   // el director de obra / contratista sube el acta y los certificados firmados (enlace sin sesión)
require('./doc-subcontratas').montarPublico(app, asyncH);   // la subcontrata sube su documentación (enlace sin sesión)   // el cliente acepta el presupuesto con su firma (enlace sin sesión)
require('./rrhh').montarPublico(app, asyncH);   // 🧑‍💼 candidatos: la oferta y su entrevista (enlace sin sesión)
require('./rrhh-voz').montarPublico(app, asyncH);   // 🎙 entrevista por voz en tiempo real con el agente (token efímero de Gemini Live)
// etiqueta QR del inventario (/e/L-2611-014): en el móvil abre la app; en el ordenador, Inventario
app.get('/e/:codigo', (req, res) => {
  const c = encodeURIComponent(String(req.params.codigo).slice(0, 40));
  res.redirect(/Mobi|Android|iPhone|iPad/i.test(req.headers['user-agent'] || '') ? `/mi-dia.html?codigo=${c}` : `/inventario.html?codigo=${c}`);
});
require('./api-v1').montar(app);   // API de integración /api/v1 (clave s360int_…, sin sesión)
require('./dos-pasos').montarPublico(app, asyncH);   // 🔐 segundo paso de la entrada (código de la app)
require('./usuarios')(app, asyncH);   // entrar, recuperar contraseña, Mi cuenta, usuarios y roles
require('./fusionar-usuarios').montar(app, asyncH);   // 👥 cuentas repetidas de una persona
require('./pin').gestion(app, asyncH);   // PIN de operarios y dispositivos autorizados
require('./archivos').montar(app, asyncH);   // fotos y documentos (justificantes, incidencias)
require('./mejoras').montar(app, asyncH);
require('./dos-pasos').montar(app, asyncH);   // 🔐 verificación en dos pasos: Mi cuenta y Usuarios › Seguridad
require('./inicio').montar(app, asyncH);
require('./personal').montar(app, asyncH);   // 👥 Personas (RRHH): expediente, ciclo de vida y vencimientos
require('./rrhh-voz').montar(app, asyncH);   // 🎙 diagnóstico de la entrevista por voz
require('./rrhh').montar(app, asyncH);
require('./rrhh-correo').montar(app, asyncH);   // 📥 rrhh@: candidaturas, justificantes, bajas, formación y gestoría
require('./menciones').montar(app, asyncH);   // 💬 lista de personas para el @ y mis menciones
require('./planificador').montar(app, asyncH);   // ✨ Planificador: propuesta del cuadrante (14:00 y botón), la aplica Operaciones
require('./bajas-it').montar(app, asyncH);
require('./reparto-actividad').arrancar();   // 🔄 parte automático por actividad (logística, oficina técnica, compras)   // 🩺 seguimiento de bajas (revisiones, alta, avisos)   // 👥 RRHH: firmas, EPIs, formación, comunicados, incorporación y salida, selección, entrevistas, gestoría
require('./informes-gestor').montar(app, asyncH);   // 📈 gestor de informes: en pantalla, Excel y PDF   // ⌂ Inicio en el ordenador: Launchpad por rol y dashboard   // 💡 mejoras y errores reportados (con captura) y fallos que la app apunta sola
require('./operario').montar(app, asyncH);   // app del operario: vacaciones, avisos, justificantes, su mes
require('./capturas').montar(app, asyncH);
require('./notificaciones').montar(app, asyncH);   // avisos al móvil (push) y avisos programados   // bandeja de capturas (texto, audio, foto, vídeo) → tarea / asunto / info
eventos.montar(app);   // GET /api/eventos (con sesión)

/* ---------- Cuadrante y tramos ---------- */

require('./partes').montar(app, asyncH);   // parte del día (va antes: protege lo ya cerrado)
require('./oficina').montar(app, asyncH);   // 🗂 parte de oficina, coste de vender y movimientos del proyecto
require('./expedientes').montar(app, asyncH);   // 📁 expediente: el mismo código del lead al proyecto
require('./partir-tramos').montar(app, asyncH);   // ✂️ una tarea que interrumpe a otra
require('./citas').montar(app, asyncH);   // 📅 agenda y citas
require('./gtd').montar(app, asyncH);   // 📥 inbox y resumen del expediente (centro GTD)
require('./midia').montar(app, asyncH);   // «Mi día» de cada operario y lo que declara para el parte
require('./tramos')(app, asyncH);
require('./hueco')(app, asyncH);
require('./mostrador')(app, asyncH);
// sin permiso «costes», los informes salen sin euros (coste, coste/hora, importe, margen)
app.use('/api/informes', (req, res, next) => {
  if (auth.tiene(req.usuario, 'costes')) return next();
  const quitar = (v) => {
    if (Array.isArray(v)) return v.map(quitar);
    if (!v || typeof v !== 'object') return v;
    const o = {};
    for (const [k, x] of Object.entries(v)) if (!/^(coste|importe|margen)/.test(k) && k !== 'recursos_sin_coste') o[k] = quitar(x);
    return o;
  };
  const json = res.json.bind(res);
  res.json = (d) => json(quitar(d));
  next();
});
require('./informes').montar(app, asyncH);   // informes de horas y costes
require('./costes-estimar').montar(app, asyncH);   // estimar con IA lo que cuesta lo que solo tiene precio de venta
require('./costes').montar(app, asyncH);   // control de costes y tiempos por proyecto
require('./compras').montar(app, asyncH);   // proveedores y pedidos de compra
require('./solicitudes').montar(app, asyncH);
require('./presupuestos2').montar(app, asyncH);
require('./agentes-p2').montar(app, asyncH);
require('./papelera').montar(app, asyncH);
require('./recepciones').montar(app, asyncH);   // 📜 recepción de obra y certificados de buena ejecución (clasificación)   // ↶ Deshacer borrados (24 h)
require('./leads-p2').montar(app, asyncH);   // 🎯 Leads: presupuestos v2 en estado «lead»
require('./redactor-p2').montar(app, asyncH);   // ✍️ Redactor: el documento para el cliente, su PDF y el envío   // agentes de presupuestos v2 dentro de Planéalo (Despiece)
setTimeout(() => require('./presupuestos2').repararPreciosCopiados().catch((e) => console.warn('reparación p2:', e.message)), 15000).unref?.();   // presupuestos v2: banco de conceptos, mediciones y descomposición (al lado del módulo actual)   // peticiones de precio a proveedores
require('./ausencias').montar(app, asyncH);   // vacaciones, bajas, averías y festivos

/* ---------- Áreas de trabajo ---------- */

const TIPOS_AREA = ['taller', 'obra', 'oficina', 'pintura', 'transporte', 'otro'];
// tipos propios (los de la tabla area_tipos que no son del sistema): se cargan al pedir las áreas y al cambiar la lista
let tiposPropios = new Set();
async function cargarTipos() {
  const { rows } = await query('SELECT clave, nombre, sistema, orden FROM area_tipos ORDER BY orden, nombre').catch(() => ({ rows: [] }));
  tiposPropios = new Set(rows.filter((t) => !t.sistema).map((t) => t.clave));
  return rows;
}

function leerArea(b, parcial) {
  const out = {};
  if (!parcial || 'nombre' in b) {
    const nombre = String(b.nombre || '').trim();
    if (!nombre || nombre.length > 80) throw Object.assign(new Error('El nombre es obligatorio (máx. 80)'), { status: 400 });
    out.nombre = nombre;
  }
  if (!parcial || 'tipo' in b) {
    const tipo = b.tipo || 'taller';
    if (!TIPOS_AREA.includes(tipo) && !tiposPropios.has(tipo)) throw Object.assign(new Error('Tipo de área no válido'), { status: 400 });
    out.tipo = tipo;
  }
  if ('ubicacion' in b) out.ubicacion = String(b.ubicacion || '').trim().slice(0, 200) || null;
  if ('descripcion' in b) out.descripcion = String(b.descripcion || '').trim().slice(0, 200) || null;
  if ('departamento_id' in b) out.departamento_id = b.departamento_id ? Number(b.departamento_id) : null;
  if ('exclusiva' in b) out.exclusiva = !!b.exclusiva;
  if ('activo' in b) out.activo = !!b.activo;
  if ('orden' in b) out.orden = Number(b.orden) || 0;
  // otros elementos fijos del área (carpa, compresor…), en texto
  if ('equipamiento' in b) {
    out.equipamiento = [...new Set((Array.isArray(b.equipamiento) ? b.equipamiento : [])
      .map((x) => String(x || '').trim().slice(0, 120)).filter(Boolean))].slice(0, 40);
  }
  return out;
}

// Tipos de área: renombrar cualquiera; añadir y borrar los propios (al borrar uno, sus áreas pasan a «Otro»)
const nombreTipo = (v) => { const n = String(v || '').trim().replace(/\s+/g, ' ').slice(0, 40); if (!n) throw Object.assign(new Error('Falta el nombre del tipo'), { status: 400 }); return n; };
app.post('/api/area-tipos', auth.permiso('recursos'), asyncH(async (req, res) => {
  const nombre = nombreTipo(req.body?.nombre);
  const base = nombre.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 30) || 'tipo';
  const clave = TIPOS_AREA.includes(base) || base === 'externo' ? `${base}_2` : base;
  const { rows: [ya] } = await query('SELECT clave FROM area_tipos WHERE clave = $1 OR lower(nombre) = lower($2)', [clave, nombre]);
  if (ya) throw Object.assign(new Error('Ya hay un tipo con ese nombre'), { status: 409 });
  await query(`INSERT INTO area_tipos (clave, nombre, sistema, orden) VALUES ($1, $2, false, (SELECT COALESCE(max(orden), 0) + 1 FROM area_tipos WHERE clave <> 'obra'))`, [clave, nombre]);
  await cargarTipos();
  res.status(201).json({ clave, nombre });
}));
app.patch('/api/area-tipos/:clave', auth.permiso('recursos'), asyncH(async (req, res) => {
  const nombre = nombreTipo(req.body?.nombre);
  const { rows: [t] } = await query('UPDATE area_tipos SET nombre = $2 WHERE clave = $1 RETURNING *', [req.params.clave, nombre]);
  if (!t) throw Object.assign(new Error('Tipo no encontrado'), { status: 404 });
  res.json(t);
}));
app.delete('/api/area-tipos/:clave', auth.permiso('recursos'), asyncH(async (req, res) => {
  const { rows: [t] } = await query('SELECT * FROM area_tipos WHERE clave = $1', [req.params.clave]);
  if (!t) throw Object.assign(new Error('Tipo no encontrado'), { status: 404 });
  if (t.sistema) throw Object.assign(new Error('Este tipo lo usa el sistema (planificación, obras…): se puede renombrar, no borrar'), { status: 409 });
  await query(`UPDATE lineas SET tipo = 'otro' WHERE tipo = $1`, [t.clave]);
  await query('DELETE FROM area_tipos WHERE clave = $1', [t.clave]);
  await cargarTipos();
  res.json({ ok: true });
}));

// Áreas fijas (taller, cabina, oficina…). Las obras van con su proyecto (ficha del proyecto);
// aquí solo se listan aparte las que se han quedado sin proyecto.
app.get('/api/areas', asyncH(async (req, res) => {
  const { rows } = await query(
    `SELECT l.id, l.nombre, l.tipo, l.ubicacion, l.orden, l.activo, l.proyecto_id, l.departamento_id, l.exclusiva, l.descripcion, l.equipamiento,
            COALESCE((SELECT json_agg(json_build_object('id', r.id, 'nombre', r.nombre) ORDER BY r.nombre)
                        FROM recursos r WHERE r.linea_id = l.id AND r.fijo_area AND r.activo), '[]') AS maquinas,
            (SELECT count(*)::int FROM tareas t WHERE t.linea_id = l.id AND t.estado <> 'hecha')
          + (SELECT count(*)::int FROM tramos x WHERE x.linea_id = l.id AND x.fecha >= CURRENT_DATE) AS tareas_abiertas,
            (SELECT count(*)::int FROM tareas t WHERE t.linea_id = l.id)
          + (SELECT count(*)::int FROM tramos x WHERE x.linea_id = l.id) AS usos
       FROM lineas l LEFT JOIN departamentos d ON d.id = l.departamento_id
      WHERE l.tipo <> 'obra' OR (l.proyecto_id IS NULL AND l.obra_id IS NULL)
      ORDER BY l.activo DESC, d.orden NULLS LAST, l.orden, l.nombre`);
  const { rows: departamentos } = await query('SELECT id, clave, nombre FROM departamentos ORDER BY orden, nombre');
  // máquinas que se pueden dejar fijas en un área
  const { rows: maquinas } = await query(
    `SELECT r.id, r.nombre, r.linea_id, r.fijo_area FROM recursos r WHERE r.activo AND r.tipo = 'maquina' ORDER BY r.nombre`);
  const listaTipos = await cargarTipos();
  res.json({
    departamentos, maquinas,
    tipos: [...TIPOS_AREA.filter((t) => t !== 'obra'), ...listaTipos.filter((t) => !t.sistema).map((t) => t.clave)],
    tipo_nombres: Object.fromEntries(listaTipos.map((t) => [t.clave, t.nombre])),
    tipos_lista: listaTipos.filter((t) => t.clave !== 'obra'),
    areas: rows.filter((a) => a.tipo !== 'obra'),
    obras_sin_proyecto: rows.filter((a) => a.tipo === 'obra'),
  });
}));

const OBRA_DESDE_PROYECTO = 'Las obras se crean desde la ficha del proyecto (Proyectos y OTs)';

app.post('/api/areas', auth.permiso('recursos'), asyncH(async (req, res) => {
  const a = leerArea(req.body || {}, false);
  if (a.tipo === 'obra') return res.status(400).json({ error: OBRA_DESDE_PROYECTO });
  const { rows } = await query(
    `INSERT INTO lineas (nombre, tipo, ubicacion, orden, departamento_id, exclusiva)
     VALUES ($1, $2, $3, COALESCE((SELECT max(orden) FROM lineas), 0) + 1, $4, $5) RETURNING *`,
    [a.nombre, a.tipo, a.ubicacion ?? null, a.departamento_id ?? null, !!a.exclusiva]);
  res.status(201).json(rows[0]);
}));

app.patch('/api/areas/:id', auth.permiso('recursos'), asyncH(async (req, res) => {
  const a = leerArea(req.body || {}, true);
  if ('tipo' in a) {
    const { rows: act } = await query('SELECT tipo, proyecto_id FROM lineas WHERE id = $1', [Number(req.params.id)]);
    if (act.length && (a.tipo === 'obra') !== (act[0].tipo === 'obra')) {
      return res.status(400).json({ error: a.tipo === 'obra' ? OBRA_DESDE_PROYECTO : 'Una obra no puede pasar a área fija' });
    }
  }
  const cols = Object.keys(a);
  if (!cols.length) return res.status(400).json({ error: 'Nada que cambiar' });
  const { rows } = await query(
    `UPDATE lineas SET ${cols.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1 RETURNING *`,
    [Number(req.params.id), ...cols.map((k) => a[k])]);
  if (!rows.length) return res.status(404).json({ error: 'Área no encontrada' });
  res.json(rows[0]);
}));

// Máquinas fijas del área: { ids } (las que estaban y ya no, dejan de ser fijas)
app.put('/api/areas/:id/maquinas', auth.permiso('recursos'), asyncH(async (req, res) => {
  const id = Number(req.params.id);
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(Number).filter(Boolean) : [];
  await tx(async (c) => {
    await c.query('UPDATE recursos SET fijo_area = FALSE WHERE linea_id = $1 AND fijo_area AND NOT (id = ANY($2::int[]))', [id, ids]);
    if (ids.length) await c.query(`UPDATE recursos SET fijo_area = TRUE, linea_id = $1 WHERE id = ANY($2::int[]) AND tipo = 'maquina'`, [id, ids]);
  });
  res.json({ ok: true });
}));

// Reordenar: recibe la lista de ids en el orden deseado
app.put('/api/areas/orden', auth.permiso('recursos'), asyncH(async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(Number) : [];
  await tx(async (c) => {
    for (let i = 0; i < ids.length; i++) await c.query('UPDATE lineas SET orden = $2 WHERE id = $1', [ids[i], i + 1]);
  });
  res.json({ ok: true });
}));

// Borrar solo si nunca se ha usado; si tiene tareas, se desactiva
app.delete('/api/areas/:id', auth.permiso('recursos'), asyncH(async (req, res) => {
  const id = Number(req.params.id);
  const { rows } = await query(
    `SELECT (SELECT count(*) FROM tareas WHERE linea_id = $1) + (SELECT count(*) FROM tramos WHERE linea_id = $1) AS n`, [id]);
  if (rows[0].n > 0) {
    await query('UPDATE lineas SET activo = FALSE WHERE id = $1', [id]);
    return res.json({ ok: true, desactivada: true });
  }
  await query('DELETE FROM lineas WHERE id = $1', [id]);
  res.json({ ok: true, borrada: true });
}));

/* ---------- Editar tarea (datos y estado; la planificación va por tramos) ---------- */

app.patch('/api/tareas/:id', auth.permiso('planificar', 'proyectos'), asyncH(async (req, res) => {
  const id = Number(req.params.id);
  const b = req.body || {};
  const cambios = {};
  const mal = (msg) => res.status(400).json({ error: msg });

  if ('linea_id' in b) cambios.linea_id = b.linea_id ? Number(b.linea_id) : null;
  // taller externo: proveedor_id (o elegir su área). Avance y nota de cómo va fuera.
  if ('proveedor_id' in b) { cambios.proveedor_id = b.proveedor_id ? Number(b.proveedor_id) : null; if (!cambios.proveedor_id) cambios.ext_en_obra = false; }
  if ('ext_avance' in b) {
    const a = b.ext_avance === '' || b.ext_avance == null ? null : Math.round(Number(b.ext_avance));
    if (a != null && !(a >= 0 && a <= 100)) return mal('Avance entre 0 y 100');
    cambios.ext_avance = a;
  }
  if ('ext_nota' in b) cambios.ext_nota = String(b.ext_nota ?? '').trim().slice(0, 300) || null;
  if ('ext_avance' in b || 'ext_nota' in b) cambios.ext_actualizado = new Date();
  if ('estado' in b) {
    if (!['pendiente', 'en_curso', 'hecha'].includes(b.estado)) return mal('Estado no válido');
    cambios.estado = b.estado;
  }
  if ('nombre' in b) {
    const n = String(b.nombre || '').trim();
    if (!n || n.length > 120) return mal('El nombre de la tarea es obligatorio');
    cambios.nombre = n;
  }
  if ('duracion_h' in b) {
    const d = Number(b.duracion_h);
    if (!(d > 0 && d <= 999 && (d * 4) % 1 === 0)) return mal('Horas no válidas (de 15 en 15 minutos)');
    cambios.duracion_h = d;
  }
  if ('operarios_req' in b) {
    const o = Number(b.operarios_req);
    if (!Number.isInteger(o) || o < 0 || o > 50) return mal('Operarios no válidos');
    cambios.operarios_req = o;
  }
  if ('notas' in b) {
    const n = String(b.notas ?? '').trim();
    if (n.length > 4000) return mal('Notas: máximo 4000 caracteres');
    cambios.notas = n || null;
  }
  // Una tarea marcada «ya no está en el presupuesto» se puede volver a dar por buena
  if ('baja_presupuesto' in b) cambios.baja_presupuesto = !!b.baja_presupuesto;
  // 📌 fijada: lo que se corre en cadena se para antes de ella
  if ('fijada' in b) cambios.fijada = !!b.fijada;
  const requisitos = Array.isArray(b.requisitos) ? b.requisitos.map(Number) : null;
  const requisitosTipo = leerRequisitosTipo(b.requisitos_tipo);
  const capacidades = require('./capacidades').leer(b.capacidades);
  if (!Object.keys(cambios).length && !requisitos && !requisitosTipo && !capacidades) return mal('Nada que cambiar');

  const tarea = await tx(async (c) => {
    const { rows: prev } = await c.query('SELECT id FROM tareas WHERE id = $1 FOR UPDATE', [id]);
    if (!prev.length) return null;
    // el área y el taller van juntos: un taller externo tiene su área; un área propia quita el taller
    // subcontrata en obra: la hace un proveedor aquí, la tarea conserva su área (la de un taller, si la tenía, se quita)
    if (cambios.proveedor_id && b.en_obra) {
      cambios.ext_en_obra = true;
      const { rows: l } = await c.query('SELECT l.tipo FROM tareas t LEFT JOIN lineas l ON l.id = t.linea_id WHERE t.id = $1', [id]);
      if (l[0]?.tipo === 'externo') cambios.linea_id = null;
    } else if (cambios.proveedor_id) { cambios.linea_id = await require('./externos').areaExterna(c, cambios.proveedor_id); cambios.ext_en_obra = false; }
    else if ('linea_id' in cambios && !('proveedor_id' in cambios)) {
      const { rows: l } = cambios.linea_id ? await c.query('SELECT tipo, proveedor_id FROM lineas WHERE id = $1', [cambios.linea_id]) : { rows: [] };
      cambios.proveedor_id = l[0]?.tipo === 'externo' ? l[0].proveedor_id : null;
      cambios.ext_en_obra = false;
    }
    // duracion_h es la ESTIMACIÓN: puede quedar por debajo de lo planificado (se ve como exceso)
    const cols = Object.keys(cambios);
    const sets = cols.map((k, i) => `${k} = $${i + 2}`).join(', ');
    const { rows } = await c.query(
      `UPDATE tareas SET ${sets}${cols.length ? ',' : ''} actualizado = now(), actualizado_por = $${cols.length + 2}
        WHERE id = $1 RETURNING *`,
      [id, ...cols.map((k) => cambios[k]), req.usuario.id]);
    if (requisitos) {
      await c.query('DELETE FROM tarea_requisitos WHERE tarea_id = $1', [id]);
      for (const r of requisitos) await c.query('INSERT INTO tarea_requisitos VALUES ($1,$2) ON CONFLICT DO NOTHING', [id, r]);
      cambios.requisitos = requisitos;
    }
    if (requisitosTipo) {
      await c.query('DELETE FROM tarea_requisitos_tipo WHERE tarea_id = $1', [id]);
      for (const q of requisitosTipo) {
        await c.query('INSERT INTO tarea_requisitos_tipo (tarea_id, tipo_recurso_id, cantidad) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',
          [id, q.id, q.cantidad]);
      }
      cambios.requisitos_tipo = requisitosTipo;
    }
    if (capacidades) {
      await c.query('DELETE FROM tarea_capacidades WHERE tarea_id = $1', [id]);
      for (const q of capacidades) {
        await c.query('INSERT INTO tarea_capacidades (tarea_id, capacidad_id, cantidad) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [id, q.id, q.cantidad]);
      }
      cambios.capacidades = capacidades;
    }
    // dada por hecha antes de tiempo: se quitan los tramos que quedaban (desde mañana) si así se pide
    if (cambios.estado === 'hecha') {
      await c.query('UPDATE tareas SET hecha_en = now(), hecha_por = $2 WHERE id = $1', [id, req.usuario.id]);
      if (b.quitar_futuros) {
        const hoy = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
        const { rowCount } = await c.query(
          `DELETE FROM tramos x WHERE x.tarea_id = $1 AND x.fecha > $2 AND x.cierre IS NULL
              AND NOT EXISTS (SELECT 1 FROM dias_cerrados d WHERE d.fecha = x.fecha)`, [id, hoy]);
        cambios.tramos_quitados = rowCount;
      }
    } else if (cambios.estado) {
      await c.query('UPDATE tareas SET hecha_en = NULL, hecha_por = NULL WHERE id = $1', [id]);
    }
    await c.query('INSERT INTO historial (usuario_id, tarea_id, accion, detalle) VALUES ($1,$2,$3,$4)',
      [req.usuario.id, id, 'estado' in cambios ? 'estado' : 'editar', cambios]);
    return { ...rows[0], tramos_quitados: cambios.tramos_quitados || 0 };
  });
  if (!tarea) return res.status(404).json({ error: 'Tarea no encontrada' });
  res.json(tarea);
}));

/* ---------- Proyectos, OTs y tareas ---------- */

require('./gestion')(app, asyncH);
require('./seguimiento-ext').montarGestion(app, asyncH);   // «Comenzar seguimiento» con los talleres externos
require('./subcontratacion').montar(app, asyncH);   // pedir presupuesto / hacer pedido a un taller externo desde la OT
require('./transportes').montarGestion(app, asyncH);   // envíos península → Menorca
require('./compras-locales').montar(app, asyncH);   // compras locales: pedir, autorizar, ticket, cuadrar
require('./costes-docs').montar(app, asyncH);   // facturas, albaranes y gastos → coste real por proyecto
require('./certificaciones').montar(app, asyncH);   // certificaciones de proyecto (la factura sigue en Factusol)
require('./planos').montar(app, asyncH);   // planos y documentos de proyectos y OT (revisiones, visto, móvil)
require('./paquetes').montar(app, asyncH);   // 📦 paquete de taller (ZIP con planos, DXF, STEP) y «¿se puede empezar?»
require('./unidades-medida').montar(app, asyncH);   // unidades de medida (lista fija y editable)
require('./inventario').montar(app, asyncH);   // inventario: ubicaciones, lotes, movimientos, etiquetas QR
require('./piezas').montar(app, asyncH);
require('./documentos').montar(app, asyncH);
require('./rrhh-formularios').montar(app, asyncH);
require('./doc-peticiones').montar(app, asyncH);
require('./doc-subcontratas').montar(app, asyncH);
require('./webmail').montar(app, asyncH);
require('./festivos-autorizacion').montar(app, asyncH);
require('./comunicacion-cliente').montar(app, asyncH);
require('./lista-pendientes').montar(app, asyncH);
require('./estado-proyectos').montar(app, asyncH);   // 🚦 estado de los proyectos de un vistazo   // 📋 lista de pendientes por persona y departamento
require('./alias-proyecto').montar();   // 🏷 alias de los proyectos (de la obra y el cliente)
require('./articulo-categorias').montar(app, asyncH);   // categorías de los artículos (materia prima, ferretería, repuestos…)
require('./contabilidad').montar(app, asyncH);   // plan de cuentas y centros de coste
require('./articulos').montar(app, asyncH);     // artículo único: repetidos de la lista de materiales
require('./equipo').montar(app, asyncH);
require('./obras-movil').montar(app, asyncH);
require('./compras-movil').montar(app, asyncH);
require('./chat-p2').montar(app, asyncH);
require('./carga').montar(app, asyncH);
require('./prioridad').montar(app, asyncH);   // ⭐ prioridad de los proyectos (calculada + ajuste manual)   // 🚚 preparar la carga de mañana (Logística, en el móvil)   // 🏗 obras y sus OT en el móvil (encargado, Operaciones, Técnico)   // 👷 equipo en el móvil: encargados por área, cambios avisados a Operaciones y texto para WhatsApp
require('./supervision').montar(app, asyncH);   // supervisar desde el móvil: recibir, parte, aprobar, dónde está
require('./horas-extra').montar(app, asyncH);   // turnos, excedentes y horas extra (autoriza Dirección)
require('./obras-clientes').montar(app, asyncH);   // Obras (dirección con sus proyectos) y Clientes (con sus contactos)
require('./empresas').montar(app);   // Rellenar la ficha de un proveedor o un cliente desde internet (VIES + IA)
require('./rendimientos').montar(app); // Rendimientos reales por concepto, medidos en los partes
require('./correo-hilo').montar(app, asyncH); // La conversación: ver el hilo y poder contestar
require('./gantt').montar(app, asyncH);   // Gantt: plan por semanas, riesgo de cada OT y carga
require('./gantt-informe').montar(app, asyncH);   // Gantt de un proyecto en PDF o imagen (para clientes, proveedores, pliegos)
require('./planificar-ot').montar(app, asyncH);   // Planificar una OT de una vez, moverla entera y deshacer
require('./ia').montar(app, asyncH, { puerto: Number(process.env.PORT || 3000) });   // Pasarela de IA: herramientas, registro, ajustes, claves
require('./ia-proveedores').montar(app, asyncH, auth);   // Clave de API del proveedor de IA (cifrada)
require('./onshape').montar(app, asyncH);   // Onshape: claves de la API (cifrada la secreta), modelo y carpeta
require('./proyecto-presupuesto').montar(app, asyncH);   // vincular partidas de un presupuesto a las del proyecto; presupuestar el proyecto
require('./reinicio').montar(app, asyncH);   // ⚙ Ajustes › Reiniciar datos (con vista previa y copia)
require('./copias').montar(app, asyncH);   // ⚙ Ajustes › Copias de seguridad (cifradas, a Google Drive)
require('./copias').programar();
require('./api-v1').gestion(app, asyncH);   // ⚙ Ajustes › Integraciones (claves de la API)
require('./api-v1').programar();
require('./recuperar').montar(app, asyncH);   // ⚙ Ajustes › Copias › Recuperar desde una copia
require('./recuperar').programar();
require('./tarifas').montar(app, asyncH);   // Compras › Tarifas de proveedor (y su lector de la web)
require('./tarifas').programar();
require('./ia-chat').montar(app, asyncH);   // Asistente ✨ de la app
require('./ia-voz').montar(app, asyncH);   // 🎙 el asistente por voz (Gemini Live, con las mismas herramientas)
require('./imprevistos').montar(app, asyncH);   // ⚡ imprevistos y micro-tareas (reunión, urgencia, avería…)
require('./buzones').montar(app, asyncH, auth);   // Correo entrante: buzones IMAP (por eventos)
require('./correo-pedido').montar(app, asyncH);   // crear un pedido desde su correo (va antes: rutas con nombre)
require('./correo-ia').montar(app, asyncH, auth);   // Correo entrante: lo que lee la IA y la revisión
require('./precios').montar(app, asyncH, auth);   // Lista de precios y lo que aprende la IA de cada proveedor
require('./tarifa').montar(app, asyncH);   // Tarifa de mano de obra y maquinaria (venta y coste por rendimiento real)
require('./migrar-v1').montar(app, asyncH);   // pasar presupuestos antiguos a v2
require('./presupuestos').montar(app, asyncH);   // Presupuestos: capítulos › partidas › descomposición, precios de la lista y la tarifa
require('./presupuestos-leads').montar(app, asyncH);
require('./presupuestos-aprender').montar(app, asyncH);
require('./presupuestos-enviar').montar(app, asyncH);
require('./presupuestos-clausulas').montar(app, asyncH);   // cláusulas: biblioteca y las de cada presupuesto
require('./presupuestos-aceptar').montar(app, asyncH);   // aceptación con firma del cliente por enlace (oficina)
require('./compositor').montar(app, asyncH);   // Compositor: presupuesto → borrador de proyecto editable → importación   // Escribir al cliente y enviar el presupuesto (borrador con IA, lo envía la persona)   // Aprender de los presupuestos corregidos → propuestas para las Skills   // Leads capturados desde el móvil
require('./presupuestos-ia').montar(app, asyncH);   // Presupuestos con IA (texto + adjuntos) y Skills de presupuestación
require('./incidencias').montar(app, asyncH);   // incidencias: material, transporte, calidad… con reclamación y cierre
require('./pedido-transporte').montar(app, asyncH);   // cómo llega cada pedido: proveedor, recogida o almacén del transportista
require('./recursos')(app, asyncH);
require('./importar')(app, asyncH);
require('./semillero')(app, asyncH);
require('./catalogo').montar(app, asyncH);   // catálogo de materiales y herramientas
require('./material').montar(app, asyncH);
require('./biblioteca').montar(app, asyncH);   // 📚 vídeos, páginas y documentos que ayudan, con índice de la IA
require('./capacidades').montar(app, asyncH);   // capacidades (saber hacer) de las personas   // escandallo, asignación a tareas, stock y compras

/* ---------- Historial ---------- */

app.get('/api/tareas/:id/historial', asyncH(async (req, res) => {
  const { rows } = await query(
    `SELECT h.accion, h.detalle, h.creado, u.nombre AS usuario
       FROM historial h LEFT JOIN usuarios u ON u.id = h.usuario_id
      WHERE h.tarea_id = $1 ORDER BY h.creado DESC LIMIT 20`, [Number(req.params.id)]);
  res.json(rows);
}));

/* ---------- Estáticos y errores ---------- */

// no-cache: el navegador revalida siempre (ETag), así tras cada actualización
// nadie se queda con un JavaScript antiguo que no entiende los datos nuevos
// «Compartir › Planéalo» sin el service worker activo (primera vez): se abre Capturar (lo compartido se pierde)
app.post('/compartir', (req, res) => res.redirect(303, '/mi-dia.html?vista=capturar&compartido=0'));
app.use(express.static(path.join(__dirname, '..', 'public'), {
  setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache'),
}));

app.use((err, req, res, next) => {
  if (err.status) return res.status(err.status).json({ error: err.message, ...(err.datos || {}) });
  if (err.code === '23505') return res.status(409).json({ error: 'Ya existe un registro con ese nombre' });
  if (err.code === '23503') return res.status(400).json({ error: 'Referencia no válida' });
  // datos de entrada mal escritos (fecha imposible, número con letras…): es un 400, no un fallo del servidor (auditoría 19/12/2026, H-12)
  if (['22007', '22008', '22P02', '22003'].includes(err.code) || (err instanceof RangeError && /Invalid (time|date)/i.test(err.message))) {
    return res.status(400).json({ error: 'Algún dato no tiene el formato esperado (fecha, número…)' });
  }
  console.error(err);
  require('./mejoras').errorServidor(err, req);   // queda en Mejoras y errores (agrupado: no se repite)
  res.status(500).json({ error: 'Error interno' });
});

const PORT = Number(process.env.PORT || 3000);

(async () => {
  await esperarBD();
  await migrar();
  await require('./planos').migrar();
  await require('./paquetes').migrar();
  await require('./biblioteca').migrar();
  await require('./unidades-medida').sembrar().catch((e) => console.error('Unidades:', e.message));
  await require('./inventario').sembrar().catch((e) => console.error('Inventario:', e.message));
  await require('./piezas').migrar().catch((e) => console.error('Piezas:', e.message));
  await require('./obras-clientes').migrarUnaVez().catch((e) => console.error('Obras y clientes:', e.message));
  await require('./obras-clientes').importarClientes().catch((e) => console.error('Clientes de facturación:', e.message));
  await require('./buzones').migrarSalida().catch((e) => console.error('Cuentas de correo:', e.message));
  await require('./unidades').calcularCatalogo().catch((e) => console.error('Unidades:', e.message));
  await require('./presupuestos-ia').sembrarSkills().catch((e) => console.error('Skills:', e.message));
  await require('./presupuestos-clausulas').sembrar().catch((e) => console.error('Cláusulas:', e.message));
  await require('./presupuestos-ia').reanudar().catch(() => {});
  await require('./compositor').sembrar().catch((e) => console.error('Compositor:', e.message));
  await require('./compositor').reanudar().catch(() => {});
  await require('./costes-docs').reanudar().catch(() => {});
  await require('./certificaciones').sembrar().catch((e) => console.error('Certificaciones:', e.message));
  await require('./compras').migrarPedidosSueltos().catch((e) => console.error('Pedidos sueltos:', e.message));
  await require('./precios').cargaInicial().catch((e) => console.error('Lista de precios:', e.message));
  await require('./articulo-categorias').sembrar().catch((e) => console.error('Categorías de artículos:', e.message));
  await require('./contabilidad').sembrar().catch((e) => console.error('Contabilidad:', e.message));
  require('./presupuestos').normalizarUnidades().catch((e) => console.error('Presupuestos unidades:', e.message));
  await require('./correo').cargar().catch((e) => console.error('Correo:', e.message));
  await auth.asegurarAdmin();
  await require('./capacidades').sembrar().catch((e) => console.error('Capacidades:', e.message));
  await require('./catalogo').sembrar().catch((e) => console.error('Catálogo base:', e.message));
  // después de sembrar el catálogo: así los artículos base nuevos ya tienen su precio estimado en este arranque
  require('./precios-estimar').alArrancar().catch((e) => console.error('Precios estimados:', e.message));
  app.listen(PORT, () => {
    console.log(`s360_planificacion escuchando en :${PORT}`);
    require('./biblioteca').reanudar().catch((e) => console.error('Biblioteca:', e.message));
    require('./correo-ia').reanudar().catch((e) => console.error('Correo IA:', e.message));
    require('./buzones').arrancarTodos().catch((e) => console.error('Buzones:', e.message));
  });
})().catch((e) => { console.error(e); process.exit(1); });
