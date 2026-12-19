// Fotos, documentos, audios y vídeos (justificantes, capturas…).
//  · Fotos y PDF se guardan en la base de datos: entran en las copias sin más (el móvil las reduce).
//  · Audios y vídeos pesan más: van a disco (ARCHIVOS_DIR, un volumen de Docker) y se sirven
//    con rangos (para poder saltar en el vídeo).
//  · Se suben sueltos (POST /api/archivos) y luego se enlazan a lo que corresponda (ref_tipo, ref_id).
//    Lo que no se enlaza en un día se borra solo.
//  · Un operario solo ve los suyos; el resto de usuarios con sesión, todos.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { query } = require('./db');

const fallo = (status, msg) => Object.assign(new Error(msg), { status });
const EN_BD = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
// documentos (Word, Excel, texto…): a disco, como los audios
const DOCS = { 'application/msword': 'doc', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.oasis.opendocument.text': 'odt', 'application/vnd.oasis.opendocument.spreadsheet': 'ods', 'text/plain': 'txt', 'text/csv': 'csv',
  'image/heic': 'heic', 'image/heif': 'heif' };
const EN_DISCO = ['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/aac', 'audio/x-m4a', 'video/webm', 'video/mp4', 'video/quicktime', ...Object.keys(DOCS)];
const TIPOS = [...EN_BD, ...EN_DISCO];
const MAX_BD = 6 * 1024 * 1024;
const MAX_DISCO = 60 * 1024 * 1024;   // ~30 s de vídeo del móvil con margen
const DIR = process.env.ARCHIVOS_DIR || path.join(__dirname, '..', 'datos-archivos');
const EXT = { 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/mpeg': 'mp3', 'audio/aac': 'aac', 'audio/x-m4a': 'm4a',
  'video/webm': 'webm', 'video/mp4': 'mp4', 'video/quicktime': 'mov', ...DOCS };

// Enlaza archivos subidos por el usuario a una ficha (ausencia, captura…)
async function enlazar(c, ids, refTipo, refId, usuarioId) {
  const lista = (Array.isArray(ids) ? ids : []).map(Number).filter(Number.isInteger).slice(0, 12);
  if (!lista.length) return 0;
  const { rowCount } = await c.query(
    `UPDATE archivos SET ref_tipo = $2, ref_id = $3
      WHERE id = ANY($1) AND creado_por = $4 AND ref_tipo IS NULL`, [lista, refTipo, refId, usuarioId]);
  return rowCount;
}

// [{id, tipo, nombre}] de las fichas pedidas → Map(ref_id → lista)
async function de(refTipo, ids) {
  if (!ids.length) return new Map();
  const { rows } = await query(
    `SELECT id, ref_id, tipo, nombre, bytes, creado_por FROM archivos WHERE ref_tipo = $1 AND ref_id = ANY($2) ORDER BY id`, [refTipo, ids]);
  const m = new Map();
  for (const r of rows) {
    if (!m.has(r.ref_id)) m.set(r.ref_id, []);
    m.get(r.ref_id).push({ id: r.id, tipo: r.tipo, nombre: r.nombre, bytes: r.bytes, creado_por: r.creado_por });
  }
  return m;
}

// Archivos personales: RRHH (menos los comunicados, que son para la plantilla) y justificantes de faltas.
// Los ve quien lo subió, la persona a la que se refiere y quien tiene el permiso que toca.
const DUENO_RRHH = { rrhh_formacion: 'rrhh_formacion', rrhh_firma: 'rrhh_firmas' };
async function puedeVerPersonal(usuario, a) {
  const t = a.ref_tipo || '';
  const esRrhh = t.startsWith('rrhh_') && t !== 'rrhh_comunicado';
  if (!esRrhh && t !== 'ausencia') return true;
  if (a.creado_por === usuario.id) return true;
  const { tiene } = require('./auth');
  if (['rrhh', 'usuarios'].some((k) => tiene(usuario, k))) return true;
  // los justificantes de faltas los revisa también quien gestiona recursos o planifica
  if (t === 'ausencia' && ['recursos', 'planificar'].some((k) => tiene(usuario, k))) return true;
  if (!usuario.recurso_id || !a.ref_id) return false;
  const tabla = t === 'ausencia' ? 'ausencias' : DUENO_RRHH[t];
  if (!tabla) return false;
  const { rows } = await query(`SELECT 1 FROM ${tabla} WHERE id = $1 AND recurso_id = $2`, [a.ref_id, usuario.recurso_id]);
  return rows.length > 0;
}

// El tipo lo dice el navegador: se comprueba con los primeros bytes que el contenido es de verdad lo que dice (auditoría 19/12/2026, H-10)
function contenidoCoincide(tipo, b) {
  const ini = (s, o = 0) => b.subarray(o, o + s.length).toString('latin1') === s;
  if (ini('MZ') || ini('\x7fELF')) return false;                    // programas de Windows o Linux, con cualquier tipo
  const ftyp = ini('ftyp', 4);                                    // familia MP4: vídeo, m4a, HEIC
  switch (tipo) {
    case 'image/jpeg': return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    case 'image/png': return ini('\x89PNG');
    case 'image/webp': return ini('RIFF') && ini('WEBP', 8);
    case 'image/heic': case 'image/heif': return ftyp;
    case 'application/pdf': return b.subarray(0, 1024).includes('%PDF');
    case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
    case 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':
    case 'application/vnd.oasis.opendocument.text': case 'application/vnd.oasis.opendocument.spreadsheet': return ini('PK\x03\x04');
    case 'application/msword': case 'application/vnd.ms-excel': return ini('\xd0\xcf\x11\xe0');
    case 'text/plain': case 'text/csv': return !b.subarray(0, 4096).includes(0);
    case 'audio/webm': case 'video/webm': return ini('\x1a\x45\xdf\xa3');
    case 'audio/ogg': return ini('OggS');
    case 'audio/mp4': case 'audio/x-m4a': case 'video/mp4': case 'video/quicktime': return ftyp || ini('wide', 4) || ini('mdat', 4) || ini('moov', 4);
    case 'audio/mpeg': return ini('ID3') || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0);
    case 'audio/aac': return ini('ID3') || (b[0] === 0xff && (b[1] & 0xf0) === 0xf0) || ftyp;
    default: return false;
  }
}

async function borrarHuerfanos() {
  const { rows } = await query(`DELETE FROM archivos WHERE ref_tipo IS NULL AND creado < now() - interval '1 day' RETURNING ruta`);
  for (const r of rows) if (r.ruta) fs.promises.unlink(path.join(DIR, r.ruta)).catch(() => {});
}

function montar(app, asyncH) {
  fs.mkdirSync(DIR, { recursive: true });

  app.post('/api/archivos', express.raw({ type: TIPOS, limit: MAX_DISCO }), asyncH(async (req, res) => {
    const tipo = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (!TIPOS.includes(tipo)) throw fallo(415, 'Solo fotos, PDF, documentos (Word, Excel, texto), audio o vídeo');
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw fallo(400, 'Archivo vacío');
    if (!contenidoCoincide(tipo, req.body)) throw fallo(415, 'El archivo no es lo que dice ser: súbelo de nuevo desde el original');
    const aDisco = EN_DISCO.includes(tipo);
    if (!aDisco && req.body.length > MAX_BD) throw fallo(413, 'La foto o el PDF pasa de 6 MB');
    const nombre = req.headers['x-nombre'] ? decodeURIComponent(String(req.headers['x-nombre'])).slice(0, 120) : null;
    await borrarHuerfanos();
    let ruta = null;
    if (aDisco) {
      const mes = new Date().toISOString().slice(0, 7);
      await fs.promises.mkdir(path.join(DIR, mes), { recursive: true });
      ruta = `${mes}/${crypto.randomBytes(12).toString('hex')}.${EXT[tipo]}`;
      await fs.promises.writeFile(path.join(DIR, ruta), req.body);
    }
    const { rows } = await query(
      `INSERT INTO archivos (tipo, bytes, nombre, datos, ruta, creado_por) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [tipo, req.body.length, nombre, aDisco ? null : req.body, ruta, req.usuario.id]);
    res.status(201).json({ id: rows[0].id });
  }));

  app.get('/api/archivos/:id', asyncH(async (req, res) => {
    const { rows } = await query('SELECT tipo, nombre, datos, ruta, creado_por, ref_tipo, ref_id FROM archivos WHERE id = $1', [Number(req.params.id)]);
    if (!rows.length) throw fallo(404, 'Archivo no encontrado');
    const a = rows[0];
    if (req.usuario.solo_mi_dia && a.creado_por !== req.usuario.id) throw fallo(403, 'No es tuyo');
    // documentación (DNI, reconocimientos…): solo con su permiso, y lo sensible con el de datos sensibles
    if (a.ref_tipo === 'documento' && !(await require('./documentos').puedeVerArchivo(req.usuario, a.ref_id))) throw fallo(403, 'Este documento solo lo ve quien lleva la documentación');
    // capturas de mejoras y errores: quien lo reportó y quien las gestiona (pueden enseñar datos de cualquier pantalla)
    if (a.ref_tipo === 'mejora' && a.creado_por !== req.usuario.id && !require('./mejoras').puedeGestionar(req.usuario)) throw fallo(403, 'Esta captura solo la ve quien gestiona las mejoras');
    if (['rrhh_candidato', 'rrhh_cv'].includes(a.ref_tipo) && !['rrhh', 'usuarios'].some((k) => require('./auth').tiene(req.usuario, k))) throw fallo(403, 'Los datos de los candidatos solo los ve RRHH');
    if (a.ref_tipo === 'rrhh_baja' && !require('./auth').tiene(req.usuario, 'rrhh')) throw fallo(403, 'Los partes de baja solo los ve RRHH');
    if (['formulario', 'formulario_modelo'].includes(a.ref_tipo) && !require('./rrhh-formularios').puedeVer(req.usuario)) throw fallo(403, 'Este formulario solo lo ve quien lleva la documentación');
    // RRHH (formación y reconocimientos, firmas, gestoría…) y justificantes de faltas: no los ve cualquiera de la oficina (auditoría 19/12/2026, H-01)
    if (!(await puedeVerPersonal(req.usuario, a))) throw fallo(403, 'Este archivo es de RRHH: solo lo ven RRHH y la persona a la que se refiere');
    res.set({
      'Cache-Control': 'private, max-age=86400',
      'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(a.nombre || `archivo-${req.params.id}`)}`,
    });
    if (a.ruta) {
      // con rangos: el navegador puede saltar en el audio / vídeo
      return res.sendFile(path.join(DIR, a.ruta), { headers: { 'Content-Type': a.tipo } }, (e) => {
        if (e && !res.headersSent) res.status(404).json({ error: 'El archivo ya no está en el servidor' });
      });
    }
    res.type(a.tipo).send(a.datos);
  }));
}

// Contenido de un archivo (de la base de datos o del disco)
async function leer(id) {
  const { rows: [a] } = await query('SELECT id, tipo, nombre, bytes, datos, ruta FROM archivos WHERE id = $1', [id]);
  if (!a) return null;
  return { ...a, datos: a.ruta ? await fs.promises.readFile(path.join(DIR, a.ruta)) : a.datos };
}

module.exports = { contenidoCoincide, montar, enlazar, de, leer, TIPOS };
