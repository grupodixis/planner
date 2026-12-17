// 📥 rrhh@ (buzón con uso «rrhh»): lo que llega a Personas lo lee la IA y lo deja en su sitio.
//
//  · Candidatura (CV o «busco trabajo») → candidato nuevo en Selección, en el puesto al que encaja, con su CV. Sin puesto
//    claro, queda por revisar para elegirlo. No se le contesta: el enlace de protección de datos y entrevista lo envía una persona.
//  · Justificante, parte de baja / confirmación / alta, certificado de formación, reconocimiento médico, papeles de la
//    gestoría → al expediente (documentos del operario; la IA de Documentación pone tipo y fechas). Lo que cambia el
//    cuadrante (justificar una falta, poner o cerrar una baja) queda como PROPUESTA: lo aplica una persona.
//  · Nóminas → solo se archivan (Planéalo no guarda salarios).
//  · Si no sabe de quién es o no lo ve claro → por revisar en Personas › 📥 Correo de RRHH.
// Estos correos solo los ve quien tiene el permiso «rrhh» (no aparecen en Correo entrante ni en el Correo de Compras).
const fs = require('fs');
const crypto = require('crypto');
const { query, pool } = require('./db');
const auth = require('./auth');

const LEIBLES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
const CV = /pdf|msword|officedocument\.wordprocessing|opendocument\.text|rtf|image\//;
const fallo = (s, m) => Object.assign(new Error(m), { status: s });
const hoyMadrid = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
const fechaOk = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : null);
const txt = (v, n = 200) => (v == null || String(v).trim() === '' ? null : String(v).trim().slice(0, n));
const masDias = (f, n) => { const d = new Date(`${f}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const sinAcentos = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9ñ ]+/g, ' ').replace(/\s+/g, ' ').trim();
const dniNorm = (s) => String(s || '').toUpperCase().replace(/[^0-9A-Z]/g, '');

const TIPOS = {
  candidatura: { nombre: 'Candidatura', ic: '🧑‍💼', carpeta: 'rrhh_candidatura' },
  justificante: { nombre: 'Justificante', ic: '🧾', carpeta: 'rrhh_justificante' },
  baja: { nombre: 'Baja / alta médica', ic: '🩺', carpeta: 'rrhh_baja' },
  formacion: { nombre: 'Formación', ic: '🎓', carpeta: 'rrhh_formacion' },
  medico: { nombre: 'Reconocimiento médico', ic: '🩺', carpeta: 'rrhh_formacion' },
  gestoria: { nombre: 'Gestoría', ic: '🗂', carpeta: 'rrhh_gestoria' },
  nominas: { nombre: 'Nóminas', ic: '💶', carpeta: 'rrhh_gestoria' },
  otro: { nombre: 'Otro', ic: '📄', carpeta: 'rrhh_otro' },
};
const CARPETAS = { rrhh_candidatura: 'Candidaturas', rrhh_justificante: 'Justificantes', rrhh_baja: 'Bajas', rrhh_formacion: 'Formación', rrhh_gestoria: 'Gestoría', rrhh_otro: 'RRHH' };
const UMBRAL = 0.7;

let listo = null;
const preparar = () => listo || (listo = (async () => {
  await require('./rrhh').preparar();
  await query(`CREATE TABLE IF NOT EXISTS rrhh_correos (id SERIAL PRIMARY KEY, correo_id INT NOT NULL UNIQUE REFERENCES correos(id) ON DELETE CASCADE,
    tipo TEXT NOT NULL DEFAULT 'otro', confianza NUMERIC, resumen TEXT, datos JSONB, recurso_id INT REFERENCES recursos(id) ON DELETE SET NULL,
    candidato_id INT REFERENCES rrhh_candidatos(id) ON DELETE SET NULL, documentos INT[] NOT NULL DEFAULT '{}', propuestas JSONB NOT NULL DEFAULT '[]',
    estado TEXT NOT NULL DEFAULT 'revisar', motivo TEXT, creado TIMESTAMPTZ NOT NULL DEFAULT now(), resuelto_en TIMESTAMPTZ, resuelto_por INT REFERENCES usuarios(id) ON DELETE SET NULL)`);
  await query('CREATE INDEX IF NOT EXISTS rrhh_correos_estado ON rrhh_correos (estado)');
  // las carpetas del buzón (Planéalo/Candidaturas…) y de disco
  Object.assign(require('./buzones').CARPETAS, CARPETAS);
})().catch((e) => { listo = null; throw e; }));

/* ---------- a quién se refiere ---------- */
async function personas() {
  const { rows } = await query(`SELECT r.id, r.nombre, r.email, d.dni, d.nombre AS n, d.apellidos, d.email AS email2
    FROM recursos r LEFT JOIN operario_datos d ON d.recurso_id = r.id WHERE r.tipo = 'operario' AND (r.activo IS NOT FALSE)`);
  return rows;
}
// por DNI, por el correo de quien escribe o por el nombre (todas sus palabras); solo si sale UNA persona
function quienEs(lista, { dni, nombre, email }) {
  const d = dniNorm(dni);
  if (d.length >= 8) { const x = lista.filter((p) => dniNorm(p.dni) === d); if (x.length === 1) return { id: x[0].id, por: 'DNI' }; }
  const e = String(email || '').toLowerCase().trim();
  if (e) { const x = lista.filter((p) => [p.email, p.email2].some((m) => String(m || '').toLowerCase().trim() === e)); if (x.length === 1) return { id: x[0].id, por: 'correo' }; }
  const pal = sinAcentos(nombre).split(' ').filter(Boolean);
  if (pal.length >= 2) {
    const x = lista.filter((p) => { const t = sinAcentos(`${p.nombre} ${p.n || ''} ${p.apellidos || ''}`); return pal.every((w) => t.split(' ').includes(w)); });
    if (x.length === 1) return { id: x[0].id, por: 'nombre' };
  }
  return null;
}

/* ---------- la IA ---------- */
function instrucciones(puestos) {
  return `Eres el asistente de RRHH de una empresa de carpintería metálica. Te llega un correo al buzón de Recursos Humanos con sus adjuntos.
Di qué es y saca los datos. Responde SOLO con JSON:
{
 "tipo": "candidatura" | "justificante" | "baja" | "formacion" | "medico" | "gestoria" | "nominas" | "otro",
 "confianza": 0..1,
 "resumen": "una frase en español, sin datos de salud",
 "persona": { "nombre": "nombre y apellidos del trabajador al que se refiere (no de quien firma como médico, gestor o formador)", "dni": "si aparece" },
 "candidato": { "nombre": "", "telefono": "", "email": "", "localidad": "", "puesto_id": número o null, "cv": "nombre del adjunto que es el CV o null", "experiencia": "una frase" },
 "fechas": { "desde": "AAAA-MM-DD", "hasta": "AAAA-MM-DD o null" },
 "baja": { "que": "baja" | "confirmacion" | "alta" | null, "fecha_baja": "AAAA-MM-DD", "fecha_alta": "AAAA-MM-DD o null" },
 "documentos": [ { "adjunto": "nombre exacto del adjunto", "que": "justificante | parte_baja | parte_confirmacion | parte_alta | certificado_formacion | reconocimiento_medico | contrato | alta_seguridad_social | baja_seguridad_social | finiquito | variacion | nomina | otro", "titulo": "título corto" } ]
}
Tipos:
- candidatura: alguien pide trabajo o manda su CV (también si lo reenvía un portal de empleo). puesto_id: el de esta lista que mejor encaje con lo que pide o sabe hacer, o null si no encaja ninguno: ${JSON.stringify(puestos)}.
- justificante: justifica una ausencia (médico, juzgado, examen, defunción…). fechas = días que justifica.
- baja: parte médico de baja, de confirmación o de alta (incapacidad temporal) de un trabajador.
- formacion: certificado o diploma de un curso (PRL, TPC, plataformas, carretilla, soldadura…).
- medico: reconocimiento médico / certificado de aptitud del servicio de prevención.
- gestoria: papeles laborales de UN trabajador que manda la gestoría (contrato, alta o baja en la Seguridad Social, finiquito, variación).
- nominas: nóminas (de uno o de varios).
- otro: cualquier otra cosa (publicidad, consultas, formaciones ofertadas, etc.).
No inventes nada: lo que no esté, null. Nunca escribas diagnósticos ni datos de salud en el resumen ni en los títulos.`;
}

async function adjuntos(correoId) {
  const { rows } = await query('SELECT * FROM correo_adjuntos WHERE correo_id = $1 AND bloqueado IS NULL AND virus IS NULL ORDER BY id', [correoId]);
  return rows.filter((a) => !(a.tipo.startsWith('image/') && a.bytes < 25000));   // logos y firmas
}
const leerAdj = (a) => { try { return fs.readFileSync(require('./buzones').absoluta(a.ruta)); } catch { return null; } };

async function analizar(c, cfg) {
  await preparar();
  const { rows: ya } = await query('SELECT id FROM rrhh_correos WHERE correo_id = $1', [c.id]);
  if (ya.length) return true;
  const adj = await adjuntos(c.id);
  const archivos = []; let bytes = 0;
  for (const a of adj.filter((x) => LEIBLES.includes(x.tipo)).slice(0, 4)) {
    if (bytes + a.bytes > 15e6) break;
    const datos = leerAdj(a); if (!datos) continue;
    archivos.push({ tipo: a.tipo, nombre: a.nombre, datos }); bytes += a.bytes;
  }
  const { rows: puestos } = await query(`SELECT id, nombre FROM rrhh_puestos WHERE estado = 'abierto' ORDER BY id`).catch(() => ({ rows: [] }));
  const contenido = JSON.stringify({
    hoy: hoyMadrid(), de: `${c.de_nombre || ''} <${c.de_email || ''}>`, asunto: c.asunto, fecha: c.fecha,
    texto: String(c.texto || '').slice(0, 8000),
    adjuntos: adj.map((a) => `${a.nombre} (${a.tipo})`),
  });
  const t0 = Date.now(); let d = {}; let error = null;
  try { d = (await require('./correo-ia').llamarIA({ ...cfg }, instrucciones(puestos), contenido, archivos, { maxTokens: 3000, ms: 120000 })).datos || {}; }
  catch (e) { error = e.message; }
  query(`INSERT INTO ia_registro (usuario_id, canal, herramienta, riesgo, args, ok, error, ms, resumen) VALUES (NULL, 'correo', 'rrhh_correo', 'borrador', $1, $2, $3, $4, $5)`,
    [JSON.stringify({ correo: c.id }), !error, error, Date.now() - t0, error ? null : `${d.tipo || '?'} · ${txt(d.resumen, 150) || ''}`]).catch(() => {});
  if (error) throw fallo(502, error);

  const tipo = TIPOS[d.tipo] ? d.tipo : 'otro';
  const conf = Math.max(0, Math.min(1, Number(d.confianza) || 0));
  const lista = await personas();
  const quien = ['candidatura', 'otro', 'nominas'].includes(tipo) ? null : quienEs(lista, { dni: d.persona?.dni, nombre: d.persona?.nombre, email: c.de_email });
  const { rows: [r] } = await query(`INSERT INTO rrhh_correos (correo_id, tipo, confianza, resumen, datos, recurso_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [c.id, tipo, conf, txt(d.resumen, 300), JSON.stringify({ ...d, quien_por: quien?.por || null }), quien?.id || null]);

  // lo que se hace solo (si está claro); lo demás queda por revisar
  let motivo = null; let estado = 'revisar';
  try {
    if (tipo === 'candidatura') {
      if (conf >= UMBRAL && d.candidato?.puesto_id && puestos.some((p) => p.id === Number(d.candidato.puesto_id)) && txt(d.candidato?.nombre)) {
        await crearCandidato(r.id, c, d.candidato, Number(d.candidato.puesto_id)); estado = 'hecho';
      } else motivo = !d.candidato?.puesto_id ? 'No encaja claro en ningún puesto: elige uno' : 'No está claro: revísalo';
    } else if (tipo === 'nominas') {
      estado = 'hecho'; motivo = 'Nóminas: archivadas en el buzón (Planéalo no guarda salarios)';
    } else if (tipo === 'otro') {
      motivo = 'No es nada que Planéalo sepa colocar: decide tú';
    } else if (!quien) {
      motivo = `No se sabe de quién es${d.persona?.nombre ? ` («${txt(d.persona.nombre, 80)}» no se encuentra o hay varios)` : ''}: elige la persona`;
    } else if (conf < UMBRAL) {
      motivo = 'La IA no lo ve claro: revísalo';
    } else {
      await alExpediente(r.id, quien.id, null);
      const props = await propuestas({ ...r, recurso_id: quien.id, datos: d });
      await query('UPDATE rrhh_correos SET propuestas = $2 WHERE id = $1', [r.id, JSON.stringify(props)]);
      estado = props.length ? 'revisar' : 'hecho';
      motivo = props.length ? 'Guardado en el expediente · falta confirmar el cambio en el cuadrante' : null;
    }
  } catch (e) { motivo = `No se pudo colocar: ${e.message}`; }
  await query('UPDATE rrhh_correos SET estado = $2, motivo = $3, resuelto_en = CASE WHEN $2 = \'hecho\' THEN now() END WHERE id = $1', [r.id, estado, motivo]);
  await query(`UPDATE correos SET estado = $2, tipo = $3, resumen = $4, analizado_en = now(), modelo = $5, error = NULL WHERE id = $1`,
    [c.id, 'clasificado', TIPOS[tipo].carpeta, `${TIPOS[tipo].ic} ${TIPOS[tipo].nombre} → Personas › Correo de RRHH${estado === 'revisar' ? ' (por revisar)' : ''}`, cfg.modelo]);
  const buz = require('./buzones');
  await buz.moverEnDisco(c.id, TIPOS[tipo].carpeta).catch(() => {});
  await buz.archivar(c.id).catch(() => {});
  if (estado === 'revisar' || tipo === 'candidatura') {
    const n = require('./notificaciones');
    n.avisarLuego(n.conPermiso('rrhh'), 'rrhh', {
      titulo: `📥 ${TIPOS[tipo].ic} ${TIPOS[tipo].nombre}${estado === 'revisar' ? ' por revisar' : ''}`,
      cuerpo: (motivo || txt(d.resumen, 140) || c.asunto || '').slice(0, 160), url: `/personas.html?correo=${r.id}`, tag: `rrhh-correo-${r.id}`,
    });
  }
  return true;
}

/* ---------- lo que se hace ---------- */
async function crearCandidato(rid, c, k, puestoId) {
  const rrhh = require('./rrhh');
  const aj = await rrhh.ajustes();
  const email = txt(k.email, 120) || c.de_email || null;
  // ya estaba: se apunta el correo en sus notas
  const { rows: [prev] } = await query(`SELECT id FROM rrhh_candidatos WHERE lower(email) = lower($1) AND puesto_id = $2`, [email || '', puestoId]);
  if (prev) {
    await query(`UPDATE rrhh_candidatos SET notas = concat_ws(E'\n', notas, $2::text) WHERE id = $1`, [prev.id, `Volvió a escribir el ${hoyMadrid()}: «${txt(c.asunto, 120) || ''}»`]);
    await query('UPDATE rrhh_correos SET candidato_id = $2 WHERE id = $1', [rid, prev.id]);
    return prev.id;
  }
  const t = crypto.randomBytes(18).toString('base64url');
  const borrar = (() => { const x = new Date(`${hoyMadrid()}T12:00:00Z`); x.setUTCMonth(x.getUTCMonth() + (aj.retencion_meses || 12)); return x.toISOString().slice(0, 10); })();
  const { rows: [p] } = await query('SELECT * FROM rrhh_puestos WHERE id = $1', [puestoId]);
  const { rows: [cand] } = await query(`INSERT INTO rrhh_candidatos (puesto_id, nombre, telefono, email, localidad, origen, token, borrar_en, notas) VALUES ($1,$2,$3,$4,$5,'correo',$6,$7,$8) RETURNING id`,
    [puestoId, txt(k.nombre, 120), txt(k.telefono, 30), email, txt(k.localidad, 80), t, borrar, txt(k.experiencia ? `Por correo (rrhh@): ${k.experiencia}` : 'Por correo (rrhh@)', 1000)]);
  await query(`INSERT INTO rrhh_entrevistas (candidato_id, tipo, preguntas) VALUES ($1, 'candidato', $2)`, [cand.id, JSON.stringify(rrhh.preguntasCandidato ? rrhh.preguntasCandidato(p) : [])]);
  // el CV: el adjunto que dice la IA o el primero que lo parezca
  const adj = await adjuntos(c.id);
  const cv = adj.find((a) => a.nombre === k.cv) || adj.find((a) => CV.test(a.tipo));
  if (cv) {
    const datos = leerAdj(cv);
    if (datos) {
      const { rows: [a] } = await query(`INSERT INTO archivos (tipo, bytes, nombre, datos, ref_tipo, ref_id) VALUES ($1,$2,$3,$4,'rrhh_candidato',$5) RETURNING id`, [cv.tipo, datos.length, cv.nombre || 'cv', datos, cand.id]);
      await query('UPDATE rrhh_candidatos SET cv_archivo_id = $2 WHERE id = $1', [cand.id, a.id]);
    }
  }
  await query('UPDATE rrhh_correos SET candidato_id = $2 WHERE id = $1', [rid, cand.id]);
  return cand.id;
}

// los adjuntos van a los documentos del operario; la IA de Documentación les pone tipo y fechas (las nóminas no)
async function alExpediente(rid, recursoId, usuarioId) {
  const { rows: [r] } = await query('SELECT * FROM rrhh_correos WHERE id = $1', [rid]);
  if (r.documentos?.length) return r.documentos;
  const d = r.datos || {};
  const adj = await adjuntos(r.correo_id);
  const pedidos = (d.documentos || []).filter((x) => x.que !== 'nomina');
  const elegir = pedidos.length ? pedidos.map((x) => ({ x, a: adj.find((a) => a.nombre === x.adjunto) })).filter((y) => y.a) : adj.filter((a) => LEIBLES.includes(a.tipo)).map((a) => ({ x: {}, a }));
  const ids = [];
  for (const { x, a } of elegir.slice(0, 8)) {
    const datos = leerAdj(a); if (!datos) continue;
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      const { rows: [ar] } = await c.query(`INSERT INTO archivos (tipo, bytes, nombre, datos, creado_por, ref_tipo, ref_id) VALUES ($1,$2,$3,$4,$5,'documento',0) RETURNING id`, [a.tipo, datos.length, a.nombre, datos, usuarioId]);
      const { rows: [doc] } = await c.query(`INSERT INTO documentos (ambito, ref_id, titulo, archivo_id, notas, creado_por, ia_estado, revisado)
        VALUES ('operario', $1, $2, $3, $4, $5, $6, FALSE) RETURNING id`,
      [recursoId, txt(x.titulo, 200) || txt(a.nombre, 200), ar.id, `Llegó por correo a RRHH el ${hoyMadrid()}`, usuarioId, LEIBLES.includes(a.tipo) ? 'leyendo' : null]);
      await c.query('UPDATE archivos SET ref_id = $2 WHERE id = $1', [ar.id, doc.id]);
      await c.query('COMMIT');
      ids.push(doc.id);
      if (LEIBLES.includes(a.tipo)) require('./documentos').leerTrasSubir(doc.id);
    } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
  }
  await query('UPDATE rrhh_correos SET documentos = $2, recurso_id = $3 WHERE id = $1', [rid, ids, recursoId]);
  return ids;
}

// lo que cambiaría en el cuadrante: lo confirma una persona
async function propuestas(r) {
  const d = r.datos || {}; const out = [];
  if (r.tipo === 'justificante') {
    const desde = fechaOk(d.fechas?.desde); const hasta = fechaOk(d.fechas?.hasta) || desde;
    const { rows } = await query(`SELECT id, desde::text, hasta::text FROM ausencias WHERE recurso_id = $1 AND tipo = 'falta' AND COALESCE(justificante, 'pendiente') <> 'si'
      AND ($2::date IS NULL OR (desde <= $3::date AND hasta >= $2::date)) ORDER BY desde DESC LIMIT 3`, [r.recurso_id, desde, hasta]);
    for (const a of rows) out.push({ accion: 'justificar', ausencia_id: a.id, texto: `Marcar como justificada la falta del ${a.desde}${a.hasta !== a.desde ? ` al ${a.hasta}` : ''}` });
  }
  if (r.tipo === 'baja') {
    const fb = fechaOk(d.baja?.fecha_baja) || fechaOk(d.fechas?.desde); const fa = fechaOk(d.baja?.fecha_alta) || (d.baja?.que === 'alta' ? fechaOk(d.fechas?.hasta) || fechaOk(d.fechas?.desde) : null);
    const { rows: [abierta] } = await query(`SELECT id, desde::text, hasta::text FROM ausencias WHERE recurso_id = $1 AND tipo = 'baja' AND hasta >= $2::date ORDER BY desde DESC LIMIT 1`, [r.recurso_id, fb || hoyMadrid()]);
    if (d.baja?.que === 'alta' && fa) {
      if (abierta) out.push({ accion: 'alta', ausencia_id: abierta.id, fecha: fa, texto: `Cerrar la baja (desde el ${abierta.desde}) con el alta del ${fa}: vuelve el ${masDias(fa, 1)}` });
    } else if (fb && !abierta) {
      out.push({ accion: 'baja', desde: fb, hasta: masDias(fb, 13), texto: `Poner la baja en el cuadrante desde el ${fb} (14 días; se alarga con cada parte de confirmación)` });
    } else if (abierta && d.baja?.que === 'confirmacion') {
      const nueva = masDias(hoyMadrid() > abierta.hasta ? hoyMadrid() : abierta.hasta, 14);
      out.push({ accion: 'alargar', ausencia_id: abierta.id, hasta: nueva, texto: `Alargar la baja hasta el ${nueva} (parte de confirmación)` });
    }
  }
  return out;
}

async function aplicarPropuesta(p, recursoId, usuarioId) {
  if (p.accion === 'justificar') await query(`UPDATE ausencias SET justificante = 'si' WHERE id = $1 AND recurso_id = $2`, [p.ausencia_id, recursoId]);
  else if (p.accion === 'baja') await query(`INSERT INTO ausencias (recurso_id, tipo, desde, hasta, notas, creado_por) VALUES ($1, 'baja', $2, $3, 'Parte de baja recibido por correo', $4)`, [recursoId, p.desde, p.hasta, usuarioId]);
  else if (p.accion === 'alargar') await query(`UPDATE ausencias SET hasta = $3 WHERE id = $1 AND recurso_id = $2`, [p.ausencia_id, recursoId, p.hasta]);
  else if (p.accion === 'alta') await query(`UPDATE ausencias SET hasta = GREATEST(desde, $3::date) WHERE id = $1 AND recurso_id = $2`, [p.ausencia_id, recursoId, p.fecha]);
  require('./eventos').emitir?.({ ruta: 'datos' });
}

/* ---------- API (solo RRHH) ---------- */
function montar(app, asyncH) {
  const P = auth.permiso('rrhh');
  const leer = async (id) => {
    const { rows: [r] } = await query(`SELECT x.*, c.asunto, c.de_nombre, c.de_email, c.fecha, c.texto, rc.nombre AS recurso, k.nombre AS candidato, k.puesto_id
      FROM rrhh_correos x JOIN correos c ON c.id = x.correo_id LEFT JOIN recursos rc ON rc.id = x.recurso_id LEFT JOIN rrhh_candidatos k ON k.id = x.candidato_id WHERE x.id = $1`, [id]);
    if (!r) throw fallo(404, 'No encontrado');
    const { rows: adj } = await query('SELECT id, nombre, tipo, bytes FROM correo_adjuntos WHERE correo_id = $1 AND bloqueado IS NULL AND virus IS NULL ORDER BY id', [r.correo_id]);
    const { rows: docs } = r.documentos?.length ? await query(`SELECT d.id, d.titulo, d.ia_estado, t.nombre AS tipo FROM documentos d LEFT JOIN doc_tipos t ON t.id = d.tipo_id WHERE d.id = ANY($1)`, [r.documentos]) : { rows: [] };
    return { ...r, texto: String(r.texto || '').slice(0, 6000), adjuntos: adj, docs };
  };
  app.get('/api/rrhh/correo', P, asyncH(async (req, res) => {
    await preparar();
    const v = req.query.vista === 'hechos' ? `x.estado IN ('hecho','descartado')` : `x.estado = 'revisar'`;
    const { rows } = await query(`SELECT x.id, x.tipo, x.estado, x.motivo, x.resumen, x.confianza::float, x.recurso_id, x.candidato_id, x.creado, cardinality(x.documentos) AS n_docs, jsonb_array_length(x.propuestas) AS n_prop,
        c.asunto, c.de_nombre, c.de_email, c.fecha, rc.nombre AS recurso, k.nombre AS candidato
      FROM rrhh_correos x JOIN correos c ON c.id = x.correo_id LEFT JOIN recursos rc ON rc.id = x.recurso_id LEFT JOIN rrhh_candidatos k ON k.id = x.candidato_id
      WHERE ${v} ORDER BY COALESCE(c.fecha, x.creado) DESC LIMIT 200`);
    const { rows: [n] } = await query(`SELECT count(*) FILTER (WHERE estado = 'revisar')::int AS revisar FROM rrhh_correos`);
    res.json({ correos: rows, revisar: n.revisar, tipos: TIPOS });
  }));
  app.get('/api/rrhh/correo/:id(\\d+)', P, asyncH(async (req, res) => { await preparar(); res.json(await leer(Number(req.params.id))); }));
  app.get('/api/rrhh/correo/adjunto/:aid(\\d+)', P, asyncH(async (req, res) => {
    const { rows: [a] } = await query(`SELECT a.* FROM correo_adjuntos a JOIN rrhh_correos x ON x.correo_id = a.correo_id WHERE a.id = $1 AND a.bloqueado IS NULL AND a.virus IS NULL`, [Number(req.params.aid)]);
    if (!a) throw fallo(404, 'Adjunto no encontrado');
    const enLinea = LEIBLES.includes(a.tipo);
    res.setHeader('Content-Type', enLinea ? a.tipo : 'application/octet-stream');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (a.tipo !== 'application/pdf') res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; img-src 'self' data:");
    res.setHeader('Content-Disposition', `${enLinea ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(a.nombre || 'adjunto')}`);
    fs.createReadStream(require('./buzones').absoluta(a.ruta)).on('error', () => res.status(404).end()).pipe(res);
  }));
  // colocarlo a mano: de quién es (expediente) o en qué puesto (candidato); aplicar las propuestas; descartar
  app.post('/api/rrhh/correo/:id(\\d+)', P, asyncH(async (req, res) => {
    await preparar();
    const id = Number(req.params.id); const b = req.body || {};
    const r = await leer(id);
    if (b.accion === 'descartar') {
      await query(`UPDATE rrhh_correos SET estado = 'descartado', resuelto_en = now(), resuelto_por = $2 WHERE id = $1`, [id, req.usuario.id]);
    } else if (b.accion === 'candidato') {
      const pid = Number(b.puesto_id); if (!pid) throw fallo(400, 'Elige el puesto');
      const { rows: [c] } = await query('SELECT * FROM correos WHERE id = $1', [r.correo_id]);
      const k = { ...(r.datos?.candidato || {}), nombre: txt(b.nombre, 120) || r.datos?.candidato?.nombre || c.de_nombre || c.de_email };
      await crearCandidato(id, c, k, pid);
      await query(`UPDATE rrhh_correos SET tipo = 'candidatura', estado = 'hecho', motivo = NULL, resuelto_en = now(), resuelto_por = $2 WHERE id = $1`, [id, req.usuario.id]);
    } else if (b.accion === 'expediente') {
      const rid = Number(b.recurso_id) || r.recurso_id; if (!rid) throw fallo(400, 'Elige la persona');
      if (b.tipo && TIPOS[b.tipo]) await query('UPDATE rrhh_correos SET tipo = $2 WHERE id = $1', [id, b.tipo]);
      await alExpediente(id, rid, req.usuario.id);
      const { rows: [x] } = await query('SELECT * FROM rrhh_correos WHERE id = $1', [id]);
      const props = await propuestas(x);
      await query(`UPDATE rrhh_correos SET propuestas = $2, estado = $3, motivo = $4, resuelto_en = CASE WHEN $3 = 'hecho' THEN now() END, resuelto_por = $5 WHERE id = $1`,
        [id, JSON.stringify(props), props.length ? 'revisar' : 'hecho', props.length ? 'Guardado en el expediente · falta confirmar el cambio en el cuadrante' : null, req.usuario.id]);
    } else if (b.accion === 'aplicar') {
      const elegidas = (r.propuestas || []).filter((p, i) => (b.indices || []).map(Number).includes(i));
      for (const p of elegidas) await aplicarPropuesta(p, r.recurso_id, req.usuario.id);
      await query(`UPDATE rrhh_correos SET propuestas = '[]', estado = 'hecho', motivo = $3, resuelto_en = now(), resuelto_por = $2 WHERE id = $1`,
        [id, req.usuario.id, elegidas.length ? `Aplicado: ${elegidas.map((p) => p.texto).join(' · ')}`.slice(0, 500) : null]);
    } else if (b.accion === 'hecho') {
      await query(`UPDATE rrhh_correos SET estado = 'hecho', resuelto_en = now(), resuelto_por = $2 WHERE id = $1`, [id, req.usuario.id]);
    } else if (b.accion === 'reabrir') {
      await query(`UPDATE rrhh_correos SET estado = 'revisar', resuelto_en = NULL WHERE id = $1`, [id]);
    } else throw fallo(400, 'Acción no válida');
    res.json(await leer(id));
  }));
}

// los correos de rrhh@ solo los ve RRHH: filtro para Correo entrante y para el Correo (webmail)
const SQL_OCULTO = `NOT EXISTS (SELECT 1 FROM buzones bz WHERE bz.id = c.buzon_id AND bz.uso = 'rrhh')`;
const puedeVer = (u) => auth.tiene(u, 'rrhh');

module.exports = { preparar, analizar, montar, SQL_OCULTO, puedeVer, CARPETAS };
