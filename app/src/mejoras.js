// Mejoras y errores: cualquiera con cuenta (también los operarios en el móvil) reporta una idea o un fallo desde la
// pantalla donde está, con su captura (hecha por el navegador, sin pedir permisos) y lo que la app sabe de ese momento
// (pantalla, dispositivo, versión, últimos errores). Los fallos de la app que nadie reporta se apuntan solos
// (origen «navegador» o «servidor»), agrupados por firma para no repetirlos.
// Los gestiona quien tiene el permiso «mejoras» (/mejoras.html) y se tratan con Claude por el conector (mejoras_*).
// Las capturas son archivos (ref_tipo 'mejora'): solo los ven quien reporta y quien gestiona.
const crypto = require('crypto');
const { query, pool } = require('./db');
const auth = require('./auth');
const archivos = require('./archivos');

const fallo = (status, msg) => Object.assign(new Error(msg), { status });
const TIPOS = ['mejora', 'error'];
const ESTADOS = ['nuevo', 'revisando', 'planificado', 'hecho', 'descartado'];
const PRIORIDADES = ['baja', 'normal', 'alta'];
const ABIERTOS = ['nuevo', 'revisando', 'planificado'];
const txt = (v, n) => (v == null ? null : String(v).trim().slice(0, n) || null);
const firmaDe = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 20);
const codigo = (id) => `M-${String(id).padStart(4, '0')}`;

// contexto técnico que manda la app: solo lo conocido y con tope de tamaño
function limpiarContexto(c) {
  if (!c || typeof c !== 'object') return {};
  const o = {};
  for (const k of ['url', 'titulo', 'version', 'navegador', 'pantalla', 'idioma', 'tactil', 'app_instalada', 'vista', 'conexion']) if (c[k] != null) o[k] = String(c[k]).slice(0, 300);
  if (Array.isArray(c.errores)) o.errores = c.errores.slice(-10).map((e) => String(typeof e === 'string' ? e : JSON.stringify(e)).slice(0, 600));
  if (Array.isArray(c.llamadas)) o.llamadas = c.llamadas.slice(-10).map((e) => String(typeof e === 'string' ? e : JSON.stringify(e)).slice(0, 300));
  return o;
}

const puedeGestionar = (u) => auth.tiene(u, 'mejoras') || auth.tiene(u, 'usuarios');

// Un fallo que nadie ha reportado (del navegador o del servidor): uno por firma; si se repite, suma
async function apuntarAuto({ origen, titulo, texto, pagina, contexto, usuario }) {
  const firma = firmaDe(`${origen}|${titulo}`);
  const { rows: [m] } = await query(
    `UPDATE mejoras SET veces = veces + 1, ultima = now(), texto = COALESCE($2, texto), contexto = $3,
            estado = CASE WHEN estado IN ('hecho','descartado') AND resuelto < now() - interval '1 hour' THEN 'nuevo' ELSE estado END
      WHERE firma = $1 RETURNING id`, [firma, txt(texto, 4000), JSON.stringify(contexto || {})]);
  if (m) return m.id;
  const { rows: [n] } = await query(
    `INSERT INTO mejoras (tipo, origen, titulo, texto, pagina, contexto, firma, usuario_id, nombre_usuario)
     VALUES ('error', $1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (firma) DO UPDATE SET veces = mejoras.veces + 1, ultima = now() RETURNING id`,
    [origen, txt(titulo, 200), txt(texto, 4000), txt(pagina, 300), JSON.stringify(contexto || {}), firma, usuario?.id || null, usuario?.nombre || null]);
  return n.id;
}

// Errores 500 de la API: lo llama el manejador de errores del servidor (sin esperar ni romper nada)
function errorServidor(err, req) {
  if (!req?.originalUrl?.startsWith('/api/')) return;
  const ruta = String(req.originalUrl).split('?')[0].replace(/\/\d+(?=\/|$)/g, '/:id');
  const donde = String(err?.stack || '').split('\n').slice(1, 2).join('').trim();
  apuntarAuto({
    origen: 'servidor', titulo: `${req.method} ${ruta} → ${String(err?.message || err).slice(0, 120)}`,
    texto: String(err?.stack || err?.message || err).slice(0, 3000), pagina: req.headers?.referer || null,
    contexto: { ruta: `${req.method} ${req.originalUrl}`.slice(0, 300), donde: donde.slice(0, 300) }, usuario: req.usuario,
  }).catch((e) => console.warn('mejoras (auto):', e.message));
}

async function lista(u, { estado, tipo, mias } = {}) {
  const gestiona = puedeGestionar(u) && !mias;
  const w = []; const p = [];
  if (!gestiona) { p.push(u.id); w.push(`m.usuario_id = $${p.length} AND m.origen = 'usuario'`); }
  if (estado === 'abiertos') w.push(`m.estado IN ('nuevo','revisando','planificado')`);
  else if (ESTADOS.includes(estado)) { p.push(estado); w.push(`m.estado = $${p.length}`); }
  if (tipo === 'auto') w.push(`m.origen <> 'usuario'`);
  else if (TIPOS.includes(tipo)) { p.push(tipo); w.push(`m.tipo = $${p.length} AND m.origen = 'usuario'`); }
  const { rows } = await query(
    `SELECT m.id, m.tipo, m.origen, m.titulo, left(m.texto, 300) AS texto, m.estado, m.prioridad, m.pagina, m.veces, m.ultima, m.nota,
            m.usuario_id, m.nombre_usuario, m.creado, m.actualizado, m.resuelto,
            (SELECT count(*)::int FROM archivos a WHERE a.ref_tipo = 'mejora' AND a.ref_id = m.id) AS capturas
       FROM mejoras m ${w.length ? `WHERE ${w.join(' AND ')}` : ''}
      ORDER BY (m.estado IN ('nuevo','revisando','planificado')) DESC,
               CASE m.prioridad WHEN 'alta' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END, m.ultima DESC LIMIT 500`, p);
  return rows.map((r) => ({ ...r, codigo: codigo(r.id) }));
}

async function ficha(u, id) {
  const { rows: [m] } = await query('SELECT * FROM mejoras WHERE id = $1', [id]);
  if (!m) throw fallo(404, 'Ese reporte no existe');
  if (!puedeGestionar(u) && m.usuario_id !== u.id) throw fallo(403, 'Ese reporte no es tuyo');
  const adj = (await archivos.de('mejora', [m.id])).get(m.id) || [];
  return { ...m, codigo: codigo(m.id), capturas: adj };
}

function montar(app, asyncH) {
  const gestionar = (req, res, next) => (puedeGestionar(req.usuario) ? next() : res.status(403).json({ error: 'Solo quien gestiona las mejoras' }));

  // Reportar (cualquiera con cuenta): texto + capturas ya subidas (POST /api/archivos) + contexto
  app.post('/api/mejoras', asyncH(async (req, res) => {
    const b = req.body || {};
    const tipo = TIPOS.includes(b.tipo) ? b.tipo : 'mejora';
    const texto = txt(b.texto, 4000);
    if (!texto) throw fallo(400, 'Cuenta qué pasa o qué mejorarías');
    const titulo = txt(b.titulo, 200) || texto.split('\n')[0].slice(0, 120);
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      const { rows: [m] } = await c.query(
        `INSERT INTO mejoras (tipo, origen, titulo, texto, pagina, contexto, usuario_id, nombre_usuario)
         VALUES ($1, 'usuario', $2, $3, $4, $5, $6, $7) RETURNING id`,
        [tipo, titulo, texto, txt(b.contexto?.url, 300), JSON.stringify(limpiarContexto(b.contexto)), req.usuario.id, req.usuario.nombre || null]);
      await archivos.enlazar(c, b.archivos, 'mejora', m.id, req.usuario.id);
      await c.query('COMMIT');
      res.status(201).json({ id: m.id, codigo: codigo(m.id) });
    } catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
  }));

  // Fallos del navegador que nadie ha reportado (la app los manda sola; con tope por persona)
  app.post('/api/mejoras/auto', asyncH(async (req, res) => {
    const b = req.body || {};
    const titulo = txt(b.titulo, 200);
    if (!titulo) return res.json({ ok: false });
    const { rows: [n] } = await query(`SELECT count(*)::int AS n FROM mejoras WHERE origen = 'navegador' AND usuario_id = $1 AND ultima > now() - interval '1 hour'`, [req.usuario.id]);
    if (n.n >= 20) return res.json({ ok: false, motivo: 'tope' });
    const id = await apuntarAuto({ origen: 'navegador', titulo, texto: b.texto, pagina: b.contexto?.url, contexto: limpiarContexto(b.contexto), usuario: req.usuario });
    res.json({ ok: true, id });
  }));

  app.get('/api/mejoras', asyncH(async (req, res) => {
    res.json({ gestiona: puedeGestionar(req.usuario), mejoras: await lista(req.usuario, req.query) });
  }));

  // Cuántos hay por mirar (para el globo del botón 💡 de quien gestiona)
  app.get('/api/mejoras/resumen', asyncH(async (req, res) => {
    if (!puedeGestionar(req.usuario)) return res.json({ gestiona: false });
    const { rows: [r] } = await query(`SELECT count(*) FILTER (WHERE estado = 'nuevo')::int AS nuevos,
      count(*) FILTER (WHERE estado IN ('nuevo','revisando','planificado'))::int AS abiertos FROM mejoras`);
    res.json({ gestiona: true, ...r });
  }));

  app.get('/api/mejoras/:id(\\d+)', asyncH(async (req, res) => res.json(await ficha(req.usuario, Number(req.params.id)))));

  // Borrar un reporte (pruebas, duplicados) con sus capturas: no se puede deshacer
  app.delete('/api/mejoras/:id(\\d+)', gestionar, asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      const { rows: arch } = await c.query(`DELETE FROM archivos WHERE ref_tipo = 'mejora' AND ref_id = $1 RETURNING ruta`, [id]);
      const { rowCount } = await c.query('DELETE FROM mejoras WHERE id = $1', [id]);
      if (!rowCount) throw fallo(404, 'Ese reporte no existe');
      await c.query('COMMIT');
      const fs = require('fs'); const path = require('path'); const DIR = process.env.ARCHIVOS_DIR || path.join(__dirname, '..', 'datos-archivos');
      for (const a of arch) if (a.ruta) fs.promises.unlink(path.join(DIR, a.ruta)).catch(() => {});
      res.json({ ok: true, borrado: codigo(id), capturas: arch.length });
    } catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
  }));

  // Gestionar: estado, prioridad, tipo y la nota (lo que se ha hecho o por qué no)
  app.patch('/api/mejoras/:id(\\d+)', gestionar, asyncH(async (req, res) => {
    const b = req.body || {}; const id = Number(req.params.id);
    const sets = []; const p = [id];
    const poner = (col, v) => { p.push(v); sets.push(`${col} = $${p.length}`); };
    if (b.estado != null) { if (!ESTADOS.includes(b.estado)) throw fallo(400, 'Estado no válido'); poner('estado', b.estado); sets.push(`resuelto = ${['hecho', 'descartado'].includes(b.estado) ? 'now()' : 'NULL'}`); }
    if (b.prioridad != null) { if (!PRIORIDADES.includes(b.prioridad)) throw fallo(400, 'Prioridad no válida'); poner('prioridad', b.prioridad); }
    if (b.tipo != null) { if (!TIPOS.includes(b.tipo)) throw fallo(400, 'Tipo no válido'); poner('tipo', b.tipo); }
    if (b.nota !== undefined) poner('nota', txt(b.nota, 4000));
    if (b.titulo != null) { const t = txt(b.titulo, 200); if (!t) throw fallo(400, 'El título no puede quedar vacío'); poner('titulo', t); }
    if (!sets.length) throw fallo(400, 'Nada que cambiar');
    const { rows: [m] } = await query(`UPDATE mejoras SET ${sets.join(', ')}, actualizado = now() WHERE id = $1 RETURNING id, estado, usuario_id, origen, titulo, nota`, p);
    if (!m) throw fallo(404, 'Ese reporte no existe');
    // a quien lo reportó: cuando queda hecho o descartado
    if (b.estado && ['hecho', 'descartado'].includes(b.estado) && m.origen === 'usuario' && m.usuario_id && m.usuario_id !== req.usuario.id) {
      require('./notificaciones').avisarLuego([m.usuario_id], 'mejoras', {
        titulo: b.estado === 'hecho' ? `✔ Hecho: ${m.titulo}` : `Tu reporte ${codigo(m.id)} no se hará`,
        cuerpo: m.nota || (b.estado === 'hecho' ? 'Gracias por avisar: ya está en Planéalo.' : ''), url: '/mi-dia.html', tag: `mejora-${m.id}`,
      });
    }
    res.json({ ok: true, id: m.id, estado: m.estado });
  }));
}

module.exports = { montar, errorServidor, puedeGestionar, ficha, lista, codigo };
