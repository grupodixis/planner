/* 📂 Documentación que sale por correo y la que piden nuestras subcontratas.
   · Enviar documentación por correo: el paquete de una obra o los documentos que se elijan, a quien se diga.
   · Subcontratas al día: se les manda por correo una petición con un enlace (sin cuenta ni contraseña) donde ven lo
     que les falta o les caduca —de la empresa y de sus trabajadores— y suben cada documento. Lo subido entra en su
     ficha, la IA lo lee y queda «por revisar». Recordatorios: a mano, o solos si se activa (cada N días, máximo 3).
   · El enlace se firma con la clave del servidor sobre un número aleatorio guardado en la fila: la base de datos sola
     no basta para fabricarlo, y «nuevo enlace» anula el anterior. Solo ve lo suyo. */
const crypto = require('crypto');
const express = require('express');
const { query, tx } = require('./db');
const auth = require('./auth');

const fallo = (status, msg) => Object.assign(new Error(msg), { status });
const texto = (v, n = 500) => (v == null ? null : String(v).trim().slice(0, n) || null);
const fechaOk = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : null);
const emailOk = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v || '').trim());
const TIPOS_ARCH = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
const MAX_ARCH = 6 * 1024 * 1024;
const norm = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\b(s ?l ?u?|s ?a|sociedad limitada)\b/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const baseUrl = (req) => (process.env.APP_URL ? process.env.APP_URL.replace(/\/+$/, '') : req ? `${req.protocol}://${req.get('host')}` : 'https://administrador.hamenorca.com');
const firma = (id, nonce) => require('./correo').firmar(`docsub:${id}:${nonce}`);

let listo = null;
function preparar() {
  if (!listo) listo = (async () => {
    await require('./documentos').preparar();
    await query(`CREATE TABLE IF NOT EXISTS doc_solicitudes (id SERIAL PRIMARY KEY, recurso_id INT NOT NULL REFERENCES recursos(id) ON DELETE CASCADE,
      email TEXT NOT NULL, nonce TEXT NOT NULL, mensaje TEXT, items JSONB NOT NULL DEFAULT '[]', notas_sub TEXT,
      estado TEXT NOT NULL DEFAULT 'enviada' CHECK (estado IN ('enviada', 'completa', 'cerrada')),
      enviada_en TIMESTAMPTZ, vista_en TIMESTAMPTZ, ultima_subida TIMESTAMPTZ, recordatorios INT NOT NULL DEFAULT 0, recordado_en TIMESTAMPTZ,
      creado_por INT REFERENCES usuarios(id) ON DELETE SET NULL, creado TIMESTAMPTZ NOT NULL DEFAULT now())`);
  })().catch((e) => { listo = null; throw e; });
  return listo;
}
async function ajustes() {
  const { rows: [a] } = await query(`SELECT valor FROM ajustes WHERE clave = 'doc_subcontratas'`);
  return { recordar: false, cada_dias: 7, max: 3, pedir_al_vencer: false, ...(a?.valor || {}) };
}

// buzón de salida: el de documentación si tiene salida; si no, el general
async function enviarCorreo({ para, cc, asunto, cuerpo, adjuntos, ref, usuarioId }) {
  const correo = require('./correo');
  const emp = (await require('./compras').ajustes().catch(() => null))?.empresa?.nombre || 'HAM Menorca';
  const t = `${cuerpo}\n\nUn saludo,\n${emp}`;
  const { rows: [b] } = await query(`SELECT * FROM buzones WHERE uso = 'documentacion' AND smtp_host IS NOT NULL AND activo ORDER BY id LIMIT 1`).catch(() => ({ rows: [] }));
  if (b) return correo.enviarDesde({ buzon: b, para, cc, asunto, texto: t, adjuntos, ref, usuarioId });
  return correo.enviarOFallar({ para, cc, asunto, texto: t, adjuntos, ref });
}

/* ---------- Lo que se le pide a una subcontrata ---------- */
// sus trabajadores: operarios «subcontratados» cuya empresa es esta subcontrata
async function trabajadoresDe(sub) {
  const { rows } = await query(`SELECT id, nombre, empresa FROM recursos WHERE tipo = 'operario' AND activo AND vinculo = 'subcontratado'`);
  const a = norm(sub.nombre); const b = norm(sub.empresa);
  return rows.filter((r) => { const e = norm(r.empresa); return e && ((a && (e === a || e.includes(a) || a.includes(e))) || (b && (e === b || e.includes(b) || b.includes(e)))); });
}
/* Lo que le falta, le caduca o está sin fecha: de la empresa (tipos de subcontrata obligatorios o que piden las obras
   a las que va) y de cada trabajador suyo (tipos de operario obligatorios). */
async function pendientesDe(recursoId, { todo = false } = {}) {
  const D = require('./documentos');
  const { rows: [sub] } = await query(`SELECT id, nombre, empresa, email, telefono FROM recursos WHERE id = $1 AND tipo = 'subcontrata'`, [recursoId]);
  if (!sub) throw fallo(404, 'Subcontrata no encontrada');
  const items = [];
  const malo = (s) => todo || ['falta', 'caducado', 'por_vencer', 'sin_fecha'].includes(s);
  const [s] = await D.situacion('subcontrata', { id: sub.id });
  for (const l of s?.lineas || []) if (l.tipo.obligatorio && malo(l.situacion)) items.push({ ambito: 'subcontrata', ref_id: sub.id, de: sub.nombre, tipo_id: l.tipo.id, tipo: l.tipo.nombre, ayuda: l.tipo.ayuda, situacion: l.situacion, caduca: l.tipo.caduca, meses: l.tipo.meses });
  for (const t of await trabajadoresDe(sub)) {
    const [o] = await D.situacion('operario', { id: t.id });
    for (const l of o?.lineas || []) if (l.tipo.obligatorio && !l.tipo.sensible && malo(l.situacion)) items.push({ ambito: 'operario', ref_id: t.id, de: t.nombre, tipo_id: l.tipo.id, tipo: l.tipo.nombre, ayuda: l.tipo.ayuda, situacion: l.situacion, caduca: l.tipo.caduca, meses: l.tipo.meses });
    // el reconocimiento médico: solo la aptitud, y se pide igual (es obligatorio), marcado como sensible
    for (const l of o?.lineas || []) if (l.tipo.obligatorio && l.tipo.sensible && malo(l.situacion)) items.push({ ambito: 'operario', ref_id: t.id, de: t.nombre, tipo_id: l.tipo.id, tipo: `${l.tipo.nombre} (solo el certificado de aptitud)`, ayuda: l.tipo.ayuda, situacion: l.situacion, caduca: l.tipo.caduca, meses: l.tipo.meses, sensible: true });
  }
  return { sub, items };
}
// estado actual de cada cosa pedida (para el portal y la ficha)
async function estadoItems(items) {
  const D = require('./documentos');
  const cache = new Map();
  const out = [];
  for (const it of items) {
    const k = `${it.ambito}:${it.ref_id}`;
    if (!cache.has(k)) cache.set(k, (await D.situacion(it.ambito, { id: it.ref_id }))[0]);
    const l = cache.get(k)?.lineas.find((x) => x.tipo.id === it.tipo_id);
    const vig = l?.documentos || [];
    const porRevisar = vig.some((d) => !d.revisado);
    out.push({ ...it, situacion: l?.situacion || 'falta', recibido: vig.length > 0 && !['caducado'].includes(l?.situacion), por_revisar: porRevisar,
      vence: vig.map((d) => d.vence).filter(Boolean).sort().pop() || null });
  }
  return out;
}

async function crearSolicitud({ recursoId, email, mensaje, usuario, req }) {
  await preparar();
  const { sub, items } = await pendientesDe(recursoId);
  if (!items.length) throw fallo(409, `${sub.nombre} lo tiene todo al día: no hay nada que pedir`);
  const para = String(email || sub.email || '').trim();
  if (!emailOk(para)) throw fallo(400, 'Falta el correo de la subcontrata');
  if (para !== sub.email) await query('UPDATE recursos SET email = $2 WHERE id = $1', [sub.id, para]);
  // la anterior abierta se cierra: vale la nueva
  await query(`UPDATE doc_solicitudes SET estado = 'cerrada' WHERE recurso_id = $1 AND estado = 'enviada'`, [sub.id]);
  const nonce = crypto.randomBytes(18).toString('base64url');
  const { rows: [s] } = await query(`INSERT INTO doc_solicitudes (recurso_id, email, nonce, mensaje, items, creado_por) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [sub.id, para, nonce, texto(mensaje, 2000), JSON.stringify(items.map(({ ambito, ref_id, de, tipo_id, tipo, ayuda, caduca, meses, sensible }) => ({ ambito, ref_id, de, tipo_id, tipo, ayuda, caduca, meses, sensible }))), usuario?.id || null]);
  await mandar(s, sub, items, { req, usuarioId: usuario?.id || null });
  return s;
}
const enlaceDe = (s, req) => `${baseUrl(req)}/docs.html?t=${s.id}.${firma(s.id, s.nonce)}`;
async function mandar(s, sub, items, { req, recordatorio = false, usuarioId = null } = {}) {
  const lista = items.map((x) => `· ${x.tipo}${x.ambito === 'operario' ? ` — ${x.de}` : ''}${x.situacion === 'caducado' ? ' (caducado)' : x.situacion === 'por_vencer' ? ' (caduca pronto)' : ''}`).join('\n');
  const cuerpo = `${recordatorio ? 'Le recordamos que tenemos pendiente' : 'Para tener al día'} la documentación de ${sub.nombre}${recordatorio ? '' : ' como subcontrata nuestra'}. Necesitamos:\n\n${lista}\n\n`
    + `Puede subir cada documento (PDF o foto) desde este enlace, sin usuario ni contraseña:\n${enlaceDe(s, req)}\n\n`
    + `${s.mensaje ? `${s.mensaje}\n\n` : ''}También puede responder a este correo con los documentos adjuntos.`;
  await enviarCorreo({ para: s.email, asunto: `${recordatorio ? 'Recordatorio: ' : ''}Documentación pendiente de ${sub.nombre}`, cuerpo, ref: { tipo: 'doc_subcontrata', id: s.id }, usuarioId });
  await query(`UPDATE doc_solicitudes SET enviada_en = COALESCE(enviada_en, now()), recordatorios = recordatorios + $2, recordado_en = CASE WHEN $2 = 1 THEN now() ELSE recordado_en END WHERE id = $1`, [s.id, recordatorio ? 1 : 0]);
}

// token → solicitud (404 igual para todo lo que no cuadre)
async function porToken(t) {
  await preparar();
  const m = /^(\d{1,9})\.([A-Za-z0-9_-]{32})$/.exec(String(t || ''));
  const noVale = fallo(404, 'Este enlace no es válido o ya no está activo. Pídanos uno nuevo respondiendo a nuestro correo.');
  if (!m) throw noVale;
  const { rows: [s] } = await query(`SELECT s.*, r.nombre AS subcontrata FROM doc_solicitudes s JOIN recursos r ON r.id = s.recurso_id WHERE s.id = $1`, [Number(m[1])]);
  if (!s || s.estado === 'cerrada') throw noVale;
  const a = Buffer.from(firma(s.id, s.nonce)); const b = Buffer.from(m[2]);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw noVale;
  return s;
}

/* ---------- Recordatorios solos (si se activan) ---------- */
async function repasar() {
  await preparar();
  const aj = await ajustes();
  if (!aj.recordar && !aj.pedir_al_vencer) return;
  const h = Number(new Date().toLocaleString('en-GB', { timeZone: 'Europe/Madrid', hour: '2-digit', hour12: false }));
  if (h < 9 || h >= 19) return;
  if (aj.recordar) {
    const { rows } = await query(`SELECT s.*, r.nombre, r.empresa FROM doc_solicitudes s JOIN recursos r ON r.id = s.recurso_id
       WHERE s.estado = 'enviada' AND s.recordatorios < $1 AND COALESCE(s.recordado_en, s.enviada_en) < now() - make_interval(days => $2)`, [aj.max || 3, aj.cada_dias || 7]);
    for (const s of rows) {
      const est = (await estadoItems(s.items)).filter((x) => !x.recibido);
      if (!est.length) { await query(`UPDATE doc_solicitudes SET estado = 'completa' WHERE id = $1`, [s.id]); continue; }
      try { await mandar(s, { nombre: s.nombre }, est, { recordatorio: true }); } catch (e) { console.warn('doc-subcontratas: recordatorio', e.message); }
    }
  }
  if (aj.pedir_al_vencer) {
    // subcontratas con correo y algo caducado o a punto, sin petición abierta: se les pide sola
    const { rows: subs } = await query(`SELECT r.id FROM recursos r WHERE r.tipo = 'subcontrata' AND r.activo AND r.email IS NOT NULL AND r.email <> ''
        AND NOT EXISTS (SELECT 1 FROM doc_solicitudes s WHERE s.recurso_id = r.id AND (s.estado = 'enviada' OR s.creado > now() - interval '14 days'))`);
    for (const x of subs) {
      try {
        const { items } = await pendientesDe(x.id);
        if (items.some((i) => ['caducado', 'por_vencer'].includes(i.situacion))) await crearSolicitud({ recursoId: x.id });
      } catch (e) { if (e.status !== 409) console.warn('doc-subcontratas: pedir', e.message); }
    }
  }
}

/* ---------- API ---------- */
function montarPublico(app, asyncH) {
  // lo que ve la subcontrata en su enlace
  app.get('/api/docs-portal/:t', asyncH(async (req, res) => {
    const s = await porToken(req.params.t);
    if (!s.vista_en) query('UPDATE doc_solicitudes SET vista_en = now() WHERE id = $1', [s.id]).catch(() => {});
    const emp = (await require('./compras').ajustes().catch(() => null))?.empresa || {};
    const items = await estadoItems(s.items);
    res.json({ empresa: { nombre: emp.nombre_comercial || emp.nombre, telefono: emp.telefono, email: emp.email_comercial || emp.email },
      subcontrata: s.subcontrata, mensaje: s.mensaje, notas: s.notas_sub,
      items: items.map((x, i) => ({ i, de: x.de, tipo: x.tipo, ayuda: x.ayuda, caduca: x.caduca && !x.meses, estado: x.recibido ? (x.por_revisar ? 'recibido' : 'ok') : x.situacion, vence: x.vence })) });
  }));
  // sube un documento para una cosa pedida (cuerpo = el archivo; ?i=n&vence=AAAA-MM-DD)
  app.post('/api/docs-portal/:t/subir', express.raw({ type: TIPOS_ARCH, limit: MAX_ARCH }), asyncH(async (req, res) => {
    const s = await porToken(req.params.t);
    const it = s.items[Number(req.query.i)];
    if (!it) throw fallo(400, 'No sé para qué es este documento');
    const tipo = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (!TIPOS_ARCH.includes(tipo) || !Buffer.isBuffer(req.body) || !req.body.length) throw fallo(415, 'Solo PDF o fotos (JPG, PNG), de hasta 6 MB');
    const nombre = req.headers['x-nombre'] ? decodeURIComponent(String(req.headers['x-nombre'])).slice(0, 120) : `${it.tipo}.pdf`;
    const D = require('./documentos');
    await tx(async (c) => {
      const { rows: [a] } = await c.query(`INSERT INTO archivos (tipo, bytes, nombre, datos) VALUES ($1,$2,$3,$4) RETURNING id`, [tipo, req.body.length, nombre, req.body]);
      const { rows: [d] } = await c.query(`INSERT INTO documentos (tipo_id, ambito, ref_id, titulo, vence, archivo_id, revisado, ia_estado, notas)
        VALUES ($1,$2,$3,$4,$5,$6,FALSE,'leyendo',$7) RETURNING id`, [it.tipo_id, it.ambito, it.ref_id, texto(nombre.replace(/\.[a-z]+$/i, ''), 200), fechaOk(req.query.vence), a.id, `Subido por ${s.subcontrata} desde su enlace`]);
      await c.query(`UPDATE archivos SET ref_tipo = 'documento', ref_id = $2 WHERE id = $1`, [a.id, d.id]);
      await c.query(`UPDATE doc_solicitudes SET ultima_subida = now() WHERE id = $1`, [s.id]);
      req.docId = d.id;
    });
    D.leerTrasSubir?.(req.docId);
    const n = require('./notificaciones');
    n.avisarLuego(n.conPermiso('documentos'), 'documentos', { titulo: `📂 ${s.subcontrata} ha subido documentación`, cuerpo: `${it.tipo}${it.ambito === 'operario' ? ` · ${it.de}` : ''}`, url: `/documentacion.html?ambito=${it.ambito}&id=${it.ref_id}`, tag: `docsub-${s.id}` });
    const pend = (await estadoItems(s.items)).filter((x) => !x.recibido);
    if (!pend.length) await query(`UPDATE doc_solicitudes SET estado = 'completa' WHERE id = $1`, [s.id]);
    res.status(201).json({ ok: true, quedan: pend.length });
  }));
  app.post('/api/docs-portal/:t/notas', express.json({ limit: '20kb' }), asyncH(async (req, res) => {
    const s = await porToken(req.params.t);
    await query('UPDATE doc_solicitudes SET notas_sub = $2 WHERE id = $1', [s.id, texto(req.body?.notas, 3000)]);
    res.json({ ok: true });
  }));
}

function montar(app, asyncH) {
  const ver = auth.permiso('documentos');
  // ✉ enviar documentación por correo: el paquete de una obra y/o documentos sueltos
  app.post('/api/documentos/enviar', ver, asyncH(async (req, res) => {
    const b = req.body || {};
    const paras = String(b.para || '').split(/[,;\s]+/).filter(Boolean);
    if (!paras.length || !paras.every(emailOk)) throw fallo(400, 'Pon un correo válido');
    const asunto = texto(b.asunto, 300); const cuerpo = texto(b.texto, 20000);
    if (!asunto || !cuerpo) throw fallo(400, 'Falta el asunto o el texto');
    const D = require('./documentos');
    const adjuntos = [];
    if (b.obra_id) adjuntos.push(await D.paqueteObra(Number(b.obra_id), req.usuario));
    const ids = (b.documento_ids || []).map(Number).filter(Boolean).slice(0, 40);
    if (ids.length) {
      const { rows } = await query(`SELECT d.id, d.titulo, t.nombre AS tipo, t.sensible, a.nombre, a.tipo AS mime, a.id AS archivo_id FROM documentos d
          JOIN archivos a ON a.id = d.archivo_id LEFT JOIN doc_tipos t ON t.id = d.tipo_id WHERE d.id = ANY($1) AND d.estado <> 'anulado'`, [ids]);
      for (const d of rows) {
        if (d.sensible && !auth.tiene(req.usuario, 'documentos_sensibles')) throw fallo(403, `«${d.tipo}» es sensible: lo envía quien tiene ese permiso`);
        const a = await require('./archivos').leer(d.archivo_id);
        if (a) adjuntos.push({ nombre: d.nombre || `${d.tipo || d.titulo}.pdf`, tipo: d.mime, datos: a.datos });
      }
    }
    if (!adjuntos.length) throw fallo(400, 'No hay nada que adjuntar');
    await enviarCorreo({ para: paras.join(', '), cc: texto(b.cc, 300), asunto, cuerpo, adjuntos, ref: { tipo: 'documentacion', id: Number(b.obra_id) || 0 }, usuarioId: req.usuario.id });
    res.json({ ok: true, adjuntos: adjuntos.map((a) => a.nombre) });
  }));

  // subcontratas
  app.get('/api/documentos/subcontratas/ajustes', ver, asyncH(async (req, res) => { await preparar(); res.json(await ajustes()); }));
  app.put('/api/documentos/subcontratas/ajustes', ver, asyncH(async (req, res) => {
    await preparar();
    const b = req.body || {}; const a = await ajustes();
    const v = { recordar: 'recordar' in b ? !!b.recordar : a.recordar, pedir_al_vencer: 'pedir_al_vencer' in b ? !!b.pedir_al_vencer : a.pedir_al_vencer,
      cada_dias: Math.max(2, Math.min(30, Number(b.cada_dias ?? a.cada_dias) || 7)), max: Math.max(1, Math.min(6, Number(b.max ?? a.max) || 3)) };
    await query(`INSERT INTO ajustes (clave, valor) VALUES ('doc_subcontratas', $1) ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor`, [JSON.stringify(v)]);
    res.json(v);
  }));
  app.get('/api/documentos/subcontratas/:id/pedir', ver, asyncH(async (req, res) => {
    await preparar();
    const { sub, items } = await pendientesDe(Number(req.params.id));
    const { rows: sols } = await query(`SELECT s.*, u.nombre AS por FROM doc_solicitudes s LEFT JOIN usuarios u ON u.id = s.creado_por WHERE s.recurso_id = $1 ORDER BY s.id DESC LIMIT 10`, [sub.id]);
    const solicitudes = [];
    for (const s of sols) {
      const est = await estadoItems(s.items);
      solicitudes.push({ id: s.id, estado: s.estado, email: s.email, enviada_en: s.enviada_en, vista_en: s.vista_en, ultima_subida: s.ultima_subida, recordatorios: s.recordatorios,
        notas_sub: s.notas_sub, pedidos: est.length, recibidos: est.filter((x) => x.recibido).length, enlace: s.estado === 'enviada' ? enlaceDe(s, req) : null });
    }
    res.json({ subcontrata: sub, trabajadores: (await trabajadoresDe(sub)).map((t) => t.nombre), pendientes: items, solicitudes });
  }));
  app.post('/api/documentos/subcontratas/:id/pedir', ver, asyncH(async (req, res) => {
    const s = await crearSolicitud({ recursoId: Number(req.params.id), email: req.body?.email, mensaje: req.body?.mensaje, usuario: req.usuario, req });
    res.status(201).json({ id: s.id, enlace: enlaceDe(s, req) });
  }));
  app.post('/api/documentos/subcontratas/pedir-todas', ver, asyncH(async (req, res) => {
    await preparar();
    const { rows: subs } = await query(`SELECT id, nombre, email FROM recursos WHERE tipo = 'subcontrata' AND activo ORDER BY nombre`);
    const hechas = []; const saltadas = [];
    for (const x of subs) {
      if (!emailOk(x.email)) { saltadas.push(`${x.nombre}: sin correo`); continue; }
      try { await crearSolicitud({ recursoId: x.id, usuario: req.usuario, req }); hechas.push(x.nombre); } catch (e) { saltadas.push(`${x.nombre}: ${e.message}`); }
    }
    res.json({ hechas, saltadas });
  }));
  app.post('/api/documentos/solicitudes/:id/recordar', ver, asyncH(async (req, res) => {
    await preparar();
    const { rows: [s] } = await query(`SELECT s.*, r.nombre FROM doc_solicitudes s JOIN recursos r ON r.id = s.recurso_id WHERE s.id = $1 AND s.estado = 'enviada'`, [req.params.id]);
    if (!s) throw fallo(404, 'No hay petición abierta');
    const est = (await estadoItems(s.items)).filter((x) => !x.recibido);
    if (!est.length) { await query(`UPDATE doc_solicitudes SET estado = 'completa' WHERE id = $1`, [s.id]); return res.json({ ok: true, completa: true }); }
    await mandar(s, { nombre: s.nombre }, est, { req, recordatorio: true, usuarioId: req.usuario.id });
    res.json({ ok: true });
  }));
  app.post('/api/documentos/solicitudes/:id/cerrar', ver, asyncH(async (req, res) => {
    await query(`UPDATE doc_solicitudes SET estado = 'cerrada' WHERE id = $1`, [req.params.id]);
    res.json({ ok: true });
  }));
  setTimeout(() => setInterval(() => repasar().catch((e) => console.warn('doc-subcontratas', e.message)), 30 * 60 * 1000), 60 * 1000);
}

module.exports = { montar, montarPublico, preparar };
