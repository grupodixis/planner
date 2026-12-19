// 👥 Personas (RRHH) · fases 2 a 7 (ver claude/diseno-rrhh.md). El expediente y los vencimientos están en personal.js.
//  2 · Plantillas de documentos internos, firma en el móvil (firma simple con evidencias), EPIs y herramienta, formación
//  3 · Comunicados con acuse (leer o firmar) e incidencias de personal
//  4 · Incorporación y salida: listas por persona, con pasos que se comprueban solos
//  5 · Selección: puestos con enlace público, entrevista guiada (la IA solo resume y puntúa; nunca decide), embudo
//  6 · Entrevistas: primera semana, primer mes, seguimiento periódico (con la evaluación del encargado) y salida
//  7 · Gestoría: hoja de alta, de baja y de variaciones en PDF, y envío por correo (lo pulsa una persona)
// Lo que se firma acaba en la documentación del operario (con su tipo y caducidad) y sirve para la CAE.
const crypto = require('crypto');
const { query, pool } = require('./db');
const auth = require('./auth');

const fallo = (status, msg) => Object.assign(new Error(msg), { status });
const hoyMadrid = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
const masDias = (f, n) => { const d = new Date(`${f}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const masMeses = (f, n) => { const d = new Date(`${f}T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 10); };
const dia = (v) => (v ? (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10) : null);
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const txt = (v, n = 200) => (v == null || String(v).trim() === '' ? null : String(v).trim().slice(0, n));
const fechaEs = (f) => (f ? new Date(`${dia(f)}T12:00:00Z`).toLocaleDateString('es-ES') : '');
const esRrhh = (u) => auth.tiene(u, 'rrhh') || auth.tiene(u, 'usuarios');
const token = () => crypto.randomBytes(18).toString('base64url');

/* ======================= tablas y plantillas de serie ======================= */
const PLANTILLAS = [
  ['riesgos', 'Información de riesgos del puesto', 'op_riesgos', `INFORMACIÓN DE RIESGOS Y MEDIDAS PREVENTIVAS DEL PUESTO

{{empresa}} informa a {{nombre}}, con DNI {{dni}}, que ocupa el puesto de {{puesto}}, de los riesgos de su puesto de trabajo y de las medidas preventivas que debe seguir, en cumplimiento del artículo 18 de la Ley 31/1995 de Prevención de Riesgos Laborales.

Riesgos principales del puesto:
- Golpes y cortes con herramientas, chapas y perfiles.
- Proyección de partículas en corte, amolado y soldadura.
- Quemaduras y radiaciones en los trabajos de soldadura.
- Atrapamientos con máquinas (plegadora, cizalla, sierra, taladro).
- Caídas al mismo y a distinto nivel (escaleras, andamios, plataformas, cubiertas).
- Sobreesfuerzos en la manipulación de cargas.
- Ruido y vibraciones.
- Contactos eléctricos.

Medidas preventivas:
- Usar siempre los equipos de protección individual que se le entregan y mantenerlos en buen estado.
- Utilizar solo las máquinas para las que tenga formación y autorización, con sus protecciones puestas.
- Mantener el puesto ordenado y las vías de paso libres.
- En altura, usar los medios de protección colectiva y el arnés cuando corresponda.
- Manipular las cargas pesadas con ayuda o con medios mecánicos.
- Comunicar a su encargado cualquier situación de riesgo, incidente o accidente.

El trabajador declara haber recibido esta información, haberla entendido y que se le han resuelto las dudas.`],
  ['normas', 'Normas internas de trabajo', 'op_normas', `NORMAS INTERNAS DE TRABAJO

{{nombre}} declara conocer y se compromete a cumplir las normas internas de {{empresa}}:
- Puntualidad en el horario de su turno y aviso por la app si no va a venir o llega tarde.
- Apuntar cada día en la app lo que ha hecho y las horas.
- Orden y limpieza en el puesto, el taller y las obras.
- Uso obligatorio de los EPIs en cada zona y trabajo.
- Uso de las máquinas solo con autorización.
- Cuidado de las herramientas y vehículos de la empresa; comunicar averías.
- Trato correcto con compañeros, clientes y proveedores.
- Prohibido el consumo de alcohol y drogas en el trabajo.`],
  ['datos', 'Protección de datos del trabajador', 'op_lopd', `INFORMACIÓN SOBRE PROTECCIÓN DE DATOS

De acuerdo con el Reglamento (UE) 2016/679 y la Ley Orgánica 3/2018, {{empresa}} informa a {{nombre}} de que sus datos personales se tratan para gestionar la relación laboral (contratación, nóminas a través de la gestoría, prevención de riesgos, formación, planificación del trabajo y documentación que piden los clientes y las obras).

Los datos se comunicarán solo a quien sea necesario para esas finalidades (gestoría, mutua y servicio de prevención, administraciones y clientes que pidan la documentación de obra) y se conservarán mientras dure la relación laboral y los plazos legales.

Puede ejercer sus derechos de acceso, rectificación, supresión, oposición, limitación y portabilidad dirigiéndose a la empresa.

El trabajador declara haber sido informado.`],
  ['app', 'Uso de la aplicación Planéalo', null, `USO DE LA APLICACIÓN PLANÉALO

{{nombre}} recibe acceso a la aplicación Planéalo en su móvil con un PIN personal, para ver su trabajo, apuntar lo que hace, pedir vacaciones, avisar de ausencias y firmar documentos.

Se compromete a no compartir su PIN y a avisar si pierde el móvil. La aplicación no registra su ubicación.`],
  ['autorizacion', 'Autorización de uso de máquina', 'op_autorizacion', `AUTORIZACIÓN DE USO DE MÁQUINA O EQUIPO

{{empresa}} autoriza a {{nombre}}, con DNI {{dni}}, puesto {{puesto}}, a utilizar el siguiente equipo:

{{maquina}}

La autorización se concede porque ha recibido la formación y la información sobre los riesgos y las medidas de seguridad del equipo. El trabajador se compromete a usarlo solo para el trabajo encomendado, con las protecciones puestas y siguiendo las instrucciones del fabricante, y a comunicar cualquier anomalía.`],
  ['entrega', 'Entrega de EPIs y herramienta', 'op_epis', `ENTREGA DE EQUIPOS DE PROTECCIÓN INDIVIDUAL Y HERRAMIENTA

{{nombre}}, con DNI {{dni}}, recibe de {{empresa}} el siguiente material:

{{lineas}}

Se compromete a usarlo correctamente, cuidarlo, pedir su reposición cuando esté deteriorado y devolverlo al terminar la relación laboral.`],
  ['devolucion', 'Devolución de material', null, `DEVOLUCIÓN DE MATERIAL

{{nombre}}, con DNI {{dni}}, devuelve a {{empresa}} el siguiente material:

{{lineas}}

{{nota}}`],
];
const TIPOS_NUEVOS = [['op_normas', 'Normas internas (firmadas)', false], ['op_lopd', 'Protección de datos (firmada)', false], ['op_autorizacion', 'Autorización de uso de máquina', true]];

let listo = null;
const preparar = () => (listo ||= (async () => {
  await require('./personal').preparar();
  await require('./documentos').preparar().catch(() => {});
  const T = [
    `CREATE TABLE IF NOT EXISTS rrhh_plantillas (id SERIAL PRIMARY KEY, clave TEXT UNIQUE, nombre TEXT NOT NULL, doc_tipo TEXT, cuerpo TEXT NOT NULL, activo BOOLEAN NOT NULL DEFAULT TRUE, de_serie BOOLEAN NOT NULL DEFAULT FALSE, orden INT NOT NULL DEFAULT 0, actualizado TIMESTAMPTZ NOT NULL DEFAULT now())`,
    `CREATE TABLE IF NOT EXISTS rrhh_firmas (id SERIAL PRIMARY KEY, recurso_id INT NOT NULL REFERENCES recursos(id) ON DELETE CASCADE, plantilla_id INT REFERENCES rrhh_plantillas(id) ON DELETE SET NULL,
      titulo TEXT NOT NULL, cuerpo TEXT NOT NULL, doc_tipo TEXT, estado TEXT NOT NULL DEFAULT 'pendiente', origen TEXT, ref_id INT, enviado_por INT, enviado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
      abierto_en TIMESTAMPTZ, firmado_en TIMESTAMPTZ, firma_archivo_id INT, pdf_archivo_id INT, documento_id INT, huella TEXT, dispositivo TEXT, ip TEXT)`,
    `CREATE TABLE IF NOT EXISTS rrhh_entregas (id SERIAL PRIMARY KEY, recurso_id INT NOT NULL REFERENCES recursos(id) ON DELETE CASCADE, tipo TEXT NOT NULL DEFAULT 'epi', fecha DATE NOT NULL DEFAULT CURRENT_DATE,
      lineas JSONB NOT NULL DEFAULT '[]', firma_id INT, devuelto_en DATE, devolucion_nota TEXT, devolucion_firma_id INT, por INT, creado TIMESTAMPTZ NOT NULL DEFAULT now())`,
    `CREATE TABLE IF NOT EXISTS rrhh_formacion (id SERIAL PRIMARY KEY, recurso_id INT NOT NULL REFERENCES recursos(id) ON DELETE CASCADE, curso TEXT NOT NULL, entidad TEXT, horas NUMERIC, fecha DATE, caduca DATE,
      archivo_id INT, documento_id INT, doc_tipo TEXT, notas TEXT, por INT, creado TIMESTAMPTZ NOT NULL DEFAULT now())`,
    `CREATE TABLE IF NOT EXISTS rrhh_comunicados (id SERIAL PRIMARY KEY, titulo TEXT NOT NULL, texto TEXT NOT NULL, archivo_id INT, requiere TEXT NOT NULL DEFAULT 'leer', destino JSONB NOT NULL DEFAULT '{}',
      creado_por INT, creado TIMESTAMPTZ NOT NULL DEFAULT now(), archivado BOOLEAN NOT NULL DEFAULT FALSE)`,
    `CREATE TABLE IF NOT EXISTS rrhh_comunicado_dest (comunicado_id INT NOT NULL REFERENCES rrhh_comunicados(id) ON DELETE CASCADE, recurso_id INT NOT NULL REFERENCES recursos(id) ON DELETE CASCADE,
      abierto_en TIMESTAMPTZ, leido_en TIMESTAMPTZ, firmado_en TIMESTAMPTZ, firma_archivo_id INT, dispositivo TEXT, recordado_en TIMESTAMPTZ, PRIMARY KEY (comunicado_id, recurso_id))`,
    `CREATE TABLE IF NOT EXISTS rrhh_procesos (id SERIAL PRIMARY KEY, recurso_id INT NOT NULL REFERENCES recursos(id) ON DELETE CASCADE, tipo TEXT NOT NULL, creado TIMESTAMPTZ NOT NULL DEFAULT now(), cerrado_en TIMESTAMPTZ, por INT)`,
    `CREATE TABLE IF NOT EXISTS rrhh_pasos (id SERIAL PRIMARY KEY, proceso_id INT NOT NULL REFERENCES rrhh_procesos(id) ON DELETE CASCADE, clave TEXT NOT NULL, texto TEXT NOT NULL, orden INT NOT NULL DEFAULT 0,
      estado TEXT NOT NULL DEFAULT 'pendiente', hecho_en TIMESTAMPTZ, por INT, nota TEXT)`,
    `CREATE TABLE IF NOT EXISTS rrhh_puestos (id SERIAL PRIMARY KEY, nombre TEXT NOT NULL, descripcion TEXT, requisitos JSONB NOT NULL DEFAULT '[]', preguntas JSONB NOT NULL DEFAULT '[]', zona TEXT, jornada TEXT, incorporacion TEXT,
      estado TEXT NOT NULL DEFAULT 'abierto', token TEXT UNIQUE, texto_oferta TEXT, creado TIMESTAMPTZ NOT NULL DEFAULT now(), creado_por INT)`,
    `CREATE TABLE IF NOT EXISTS rrhh_candidatos (id SERIAL PRIMARY KEY, puesto_id INT REFERENCES rrhh_puestos(id) ON DELETE SET NULL, nombre TEXT NOT NULL, telefono TEXT, email TEXT, localidad TEXT, cv_archivo_id INT,
      consentimiento_en TIMESTAMPTZ, bolsa BOOLEAN NOT NULL DEFAULT FALSE, estado TEXT NOT NULL DEFAULT 'nuevo', puntuacion NUMERIC, resumen TEXT, evaluacion JSONB, origen TEXT, token TEXT UNIQUE,
      creado TIMESTAMPTZ NOT NULL DEFAULT now(), borrar_en DATE, cita TEXT, notas TEXT, recurso_id INT)`,
    `CREATE TABLE IF NOT EXISTS rrhh_entrevistas (id SERIAL PRIMARY KEY, recurso_id INT REFERENCES recursos(id) ON DELETE CASCADE, candidato_id INT REFERENCES rrhh_candidatos(id) ON DELETE CASCADE, tipo TEXT NOT NULL,
      estado TEXT NOT NULL DEFAULT 'pendiente', preguntas JSONB NOT NULL DEFAULT '[]', respuestas JSONB NOT NULL DEFAULT '[]', resumen TEXT, puntos NUMERIC, programada DATE, creado TIMESTAMPTZ NOT NULL DEFAULT now(),
      hecha_en TIMESTAMPTZ, eval_encargado JSONB, eval_por INT, eval_en TIMESTAMPTZ)`,
  ];
  for (const t of T) await query(t);
  for (const [i, [clave, nombre, tipo, cuerpo]] of PLANTILLAS.entries()) {
    await query(`INSERT INTO rrhh_plantillas (clave, nombre, doc_tipo, cuerpo, de_serie, orden) VALUES ($1,$2,$3,$4,TRUE,$5) ON CONFLICT (clave) DO NOTHING`, [clave, nombre, tipo, cuerpo, i]);
  }
  for (const [clave, nombre, varios] of TIPOS_NUEVOS) {
    await query(`INSERT INTO doc_tipos (clave, ambito, nombre, caduca, obligatorio, varios, activo) SELECT $1, 'operario', $2, FALSE, FALSE, $3, TRUE WHERE NOT EXISTS (SELECT 1 FROM doc_tipos WHERE clave = $1)`, [clave, nombre, varios]).catch(() => {});
  }
})().catch((e) => { listo = null; throw e; }));

async function ajustes() {
  const { rows } = await query(`SELECT valor FROM ajustes WHERE clave = 'rrhh'`);
  let v = {}; try { v = rows.length ? (typeof rows[0].valor === 'string' ? JSON.parse(rows[0].valor) : rows[0].valor) : {}; } catch { v = {}; }
  return { gestoria_email: '', retencion_meses: 12, seguimiento_meses: 6, voz_nombre: 'Kore', voz_modelo: '', ...v };
}

/* ======================= utilidades ======================= */
async function persona(recursoId) {
  const { rows: [r] } = await query(`SELECT r.id, r.nombre, r.categoria, r.telefono, r.email, r.linea_id, l.nombre AS area, p.puesto, p.estado, p.contrato, p.alta, p.fin_contrato, p.categoria AS cat_lab, p.convenio, p.jornada, p.centro,
      p.encargado_id, p.baja_fecha, p.baja_motivo FROM recursos r LEFT JOIN personal p ON p.recurso_id = r.id LEFT JOIN lineas l ON l.id = r.linea_id WHERE r.id = $1 AND r.tipo = 'operario'`, [recursoId]);
  if (!r) throw fallo(404, 'Esa persona no existe');
  const { rows: [d] } = await query('SELECT * FROM operario_datos WHERE recurso_id = $1', [recursoId]).catch(() => ({ rows: [] }));
  return { ...r, datos: d || {} };
}
async function empresa() {
  const aj = await require('./compras').ajustes().catch(() => ({}));
  const E = require('./presupuestos-pdf').util.empresa(aj);
  return { E, nombre: [E.razon || E.marca, E.cif && `(CIF ${E.cif})`].filter(Boolean).join(' ') };
}
function rellenar(cuerpo, vals) { return String(cuerpo).replace(/\{\{(\w+)\}\}/g, (m, k) => (vals[k] != null && vals[k] !== '' ? String(vals[k]) : '________')); }
async function valoresDe(recursoId, extra = {}) {
  const p = await persona(recursoId); const { nombre: emp } = await empresa();
  const d = p.datos || {};
  return { nombre: [d.nombre, d.apellidos].filter(Boolean).join(' ') || p.nombre, dni: d.dni, puesto: p.puesto || d.puesto || p.categoria, empresa: emp, fecha: fechaEs(hoyMadrid()), ...extra };
}
async function guardarArchivo(c, { tipo, nombre, datos, creadoPor, refTipo, refId }) {
  const { rows: [a] } = await c.query(`INSERT INTO archivos (tipo, bytes, nombre, datos, creado_por, ref_tipo, ref_id) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`, [tipo, datos.length, nombre, datos, creadoPor || null, refTipo, refId]);
  return a.id;
}
const lineasTexto = (ls) => (ls || []).map((l) => `- ${l.cantidad || 1} × ${l.articulo}${l.talla ? ` (talla ${l.talla})` : ''}`).join('\n');

// PDF del documento firmado: cabecera de la empresa, texto, firma y evidencias
async function pdfFirmado({ titulo, cuerpo, firmaPng, nombre, firmado_en, dispositivo, ip, huella }) {
  const PDFDocument = require('pdfkit');
  const U = require('./presupuestos-pdf').util; const L = U.latin;
  const { E } = await empresa(); const logo = await U.logoDe(E).catch(() => null);
  const doc = new PDFDocument({ size: 'A4', margin: 46, bufferPages: true, info: { Title: titulo, Producer: 'Planéalo' } });
  const trozos = []; doc.on('data', (b) => trozos.push(b)); const fin = new Promise((ok) => doc.on('end', () => ok(Buffer.concat(trozos))));
  const x0 = 46; const W = doc.page.width - 92;
  let y = U.cabecera(doc, E, x0, W, { logo });
  doc.y = y + 6;
  for (const par of String(cuerpo).split(/\n{2,}/)) {
    const lin = par.split('\n');
    if (lin.every((l) => /^\s*-\s/.test(l))) {
      for (const l of lin) doc.font('Helvetica').fontSize(10).fillColor('#111').text(L(`•  ${l.replace(/^\s*-\s/, '')}`), x0 + 10, doc.y, { width: W - 10 });
    } else if (lin.length === 1 && par === par.toUpperCase() && par.length < 90) {
      doc.font('Helvetica-Bold').fontSize(12).fillColor('#111').text(L(par), x0, doc.y, { width: W });
    } else {
      doc.font('Helvetica').fontSize(10).fillColor('#111').text(L(par.replace(/\n/g, ' ')), x0, doc.y, { width: W, align: 'justify' });
    }
    doc.moveDown(0.6);
  }
  if (doc.y > doc.page.height - 200) doc.addPage();
  y = doc.y + 14;
  doc.font('Helvetica').fontSize(10).text(L(`Firmado por ${nombre}`), x0, y);
  if (firmaPng) { try { doc.image(firmaPng, x0, y + 14, { fit: [220, 90] }); } catch { /* firma ilegible */ } }
  y += 112;
  doc.moveTo(x0, y).lineTo(x0 + 230, y).strokeColor('#999').stroke();
  doc.font('Helvetica').fontSize(7.5).fillColor('#666').text(L(`Firma electrónica simple en Planéalo · ${new Date(firmado_en).toLocaleString('es-ES', { timeZone: 'Europe/Madrid' })} · dispositivo: ${String(dispositivo || '').slice(0, 120)} · IP ${ip || '—'} · huella del texto (SHA-256): ${huella}`), x0, y + 6, { width: W });
  U.pies(doc, E, x0, W, titulo, false);
  doc.end();
  return fin;
}

// guarda el documento firmado en la documentación del operario (con su tipo si lo tiene)
async function aDocumentacion(c, { recursoId, docTipo, titulo, archivoId, usuarioId }) {
  if (!docTipo) return null;
  const { rows: [t] } = await c.query(`SELECT id, caduca, meses FROM doc_tipos WHERE clave = $1`, [docTipo]);
  if (!t) return null;
  const hoy = hoyMadrid(); const vence = t.caduca && t.meses ? masMeses(hoy, t.meses) : null;
  const { rows: [d] } = await c.query(`INSERT INTO documentos (tipo_id, ambito, ref_id, titulo, emitido, vence, archivo_id, estado, revisado, ia_estado, creado_por)
    VALUES ($1, 'operario', $2, $3, $4, $5, $6, 'vigente', TRUE, 'no', $7) RETURNING *`, [t.id, recursoId, titulo, hoy, vence, archivoId, usuarioId || null]);
  await c.query(`UPDATE archivos SET ref_tipo = 'documento', ref_id = $2 WHERE id = $1`, [archivoId, d.id]);
  // el anterior del mismo tipo (si es «uno a la vez») queda sustituido
  const { rows: [tt] } = await c.query('SELECT varios FROM doc_tipos WHERE id = $1', [t.id]);
  if (!tt?.varios) await c.query(`UPDATE documentos SET estado = 'sustituido', actualizado = now() WHERE ambito = 'operario' AND ref_id = $1 AND tipo_id = $2 AND id <> $3 AND estado = 'vigente'`, [recursoId, t.id, d.id]);
  return d.id;
}

async function avisarPersona(recursoId, msg) {
  const n = require('./notificaciones');
  n.avisarLuego(n.deRecurso(recursoId), 'rrhh_mio', msg);
}

/* ======================= 2 · firmas ======================= */
async function crearFirma({ recursoId, plantillaClave, plantillaId, extra = {}, titulo, origen, refId, por }) {
  await preparar();
  const { rows: [pl] } = plantillaId ? await query('SELECT * FROM rrhh_plantillas WHERE id = $1', [plantillaId]) : await query('SELECT * FROM rrhh_plantillas WHERE clave = $1', [plantillaClave]);
  if (!pl) throw fallo(404, 'Plantilla no encontrada');
  const vals = await valoresDe(recursoId, extra);
  const cuerpo = rellenar(pl.cuerpo, vals);
  const { rows: [f] } = await query(`INSERT INTO rrhh_firmas (recurso_id, plantilla_id, titulo, cuerpo, doc_tipo, origen, ref_id, enviado_por) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [recursoId, pl.id, titulo || (extra.maquina ? `${pl.nombre}: ${String(extra.maquina).split('\n')[0]}` : pl.nombre), cuerpo, pl.doc_tipo, origen || 'plantilla', refId || null, por || null]);
  avisarPersona(recursoId, { titulo: '✍ Tienes un documento para firmar', cuerpo: pl.nombre, url: '/mi-dia.html', tag: `firma-${f.id}` });
  return f.id;
}
async function firmar({ firmaId, recursoId, firmaDataUrl, dispositivo, ip, usuarioId }) {
  await preparar();
  const { rows: [f] } = await query('SELECT * FROM rrhh_firmas WHERE id = $1 AND recurso_id = $2', [firmaId, recursoId]);
  if (!f) throw fallo(404, 'Documento no encontrado');
  if (f.estado !== 'pendiente') throw fallo(409, 'Ese documento ya está firmado o anulado');
  const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(firmaDataUrl || ''));
  if (!m) throw fallo(400, 'Falta la firma');
  const png = Buffer.from(m[1], 'base64');
  if (png.length < 300 || png.length > 400000) throw fallo(400, 'La firma no es válida: vuelve a firmar');
  const p = await persona(recursoId);
  const huella = crypto.createHash('sha256').update(`${f.titulo}\n${f.cuerpo}`).digest('hex');
  const firmadoEn = new Date();
  const pdf = await pdfFirmado({ titulo: f.titulo, cuerpo: f.cuerpo, firmaPng: png, nombre: [p.datos?.nombre, p.datos?.apellidos].filter(Boolean).join(' ') || p.nombre, firmado_en: firmadoEn, dispositivo, ip, huella });
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const firmaArch = await guardarArchivo(c, { tipo: 'image/png', nombre: 'firma.png', datos: png, creadoPor: usuarioId, refTipo: 'rrhh_firma', refId: f.id });
    const pdfArch = await guardarArchivo(c, { tipo: 'application/pdf', nombre: `${f.titulo.replace(/[^\wáéíóúñÁÉÍÓÚÑ .-]+/g, '').slice(0, 80)}.pdf`, datos: pdf, creadoPor: usuarioId, refTipo: 'rrhh_firma', refId: f.id });
    const docId = await aDocumentacion(c, { recursoId, docTipo: f.doc_tipo, titulo: f.titulo, archivoId: pdfArch, usuarioId });
    await c.query(`UPDATE rrhh_firmas SET estado = 'firmado', firmado_en = $2, firma_archivo_id = $3, pdf_archivo_id = $4, documento_id = $5, huella = $6, dispositivo = $7, ip = $8 WHERE id = $1`,
      [f.id, firmadoEn, firmaArch, pdfArch, docId, huella, String(dispositivo || '').slice(0, 300), String(ip || '').slice(0, 60)]);
    await c.query(`INSERT INTO personal_eventos (recurso_id, tipo, texto) VALUES ($1, 'firma', $2)`, [recursoId, `Firmó «${f.titulo}»`]);
    await c.query('COMMIT');
  } catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
  await revisarProcesos(recursoId).catch(() => {});
  return { ok: true };
}

/* ======================= 3 · comunicados ======================= */
async function destinatarios(destino) {
  const d = destino || {};
  const conds = ["r.tipo = 'operario'", 'r.activo', "COALESCE(p.estado, 'activo') <> 'baja'"]; const p = [];
  if (Array.isArray(d.recursos) && d.recursos.length) { p.push(d.recursos.map(Number)); conds.push(`r.id = ANY($${p.length}::int[])`); }
  else if (Array.isArray(d.areas) && d.areas.length) { p.push(d.areas.map(Number)); conds.push(`r.linea_id = ANY($${p.length}::int[])`); }
  else if (d.vinculo) { p.push(d.vinculo); conds.push(`COALESCE(r.vinculo, 'plantilla') = $${p.length}`); }
  const { rows } = await query(`SELECT r.id FROM recursos r LEFT JOIN personal p ON p.recurso_id = r.id WHERE ${conds.join(' AND ')}`, p);
  return rows.map((r) => r.id);
}

/* ======================= 4 · incorporación y salida ======================= */
const PASOS = {
  incorporacion: [
    ['datos', 'Datos personales (DNI, Seguridad Social, teléfono, domicilio)'], ['laboral', 'Datos laborales (contrato, alta, puesto)'], ['gestoria_alta', 'Hoja de alta para la gestoría'],
    ['firma_riesgos', 'Firmar la información de riesgos del puesto'], ['firma_normas', 'Firmar las normas internas'], ['firma_datos', 'Firmar la protección de datos'],
    ['epis', 'Entrega de EPIs (firmada)'], ['medico', 'Reconocimiento médico (aptitud)'], ['prl', 'Formación en prevención (PRL)'], ['app', 'Alta en la app (PIN en su móvil)'],
    ['entrevista_semana', 'Entrevista de la primera semana'], ['entrevista_mes', 'Entrevista del primer mes'],
  ],
  salida: [
    ['devolucion', 'Devolución de EPIs y herramienta'], ['cuadrante', 'Quitar del cuadrante a partir de la baja'], ['gestoria_baja', 'Hoja de baja para la gestoría'],
    ['entrevista_salida', 'Entrevista de salida'], ['app_baja', 'Baja en la app (desactivar su usuario)'], ['laboral_baja', 'Fecha y motivo de la baja en el expediente'],
  ],
};
async function abrirProceso(recursoId, tipo, por) {
  await preparar();
  const { rows: [ya] } = await query('SELECT id FROM rrhh_procesos WHERE recurso_id = $1 AND tipo = $2 AND cerrado_en IS NULL', [recursoId, tipo]);
  if (ya) return ya.id;
  const { rows: [pr] } = await query('INSERT INTO rrhh_procesos (recurso_id, tipo, por) VALUES ($1,$2,$3) RETURNING id', [recursoId, tipo, por || null]);
  for (const [i, [k, t]] of PASOS[tipo].entries()) await query('INSERT INTO rrhh_pasos (proceso_id, clave, texto, orden) VALUES ($1,$2,$3,$4)', [pr.id, k, t, i]);
  if (tipo === 'incorporacion') {
    // los documentos de serie para firmar y las entrevistas de la primera semana y el primer mes
    for (const k of ['riesgos', 'normas', 'datos']) {
      const { rows: [hay] } = await query(`SELECT 1 FROM rrhh_firmas f JOIN rrhh_plantillas p ON p.id = f.plantilla_id WHERE f.recurso_id = $1 AND p.clave = $2 AND f.estado <> 'anulado'`, [recursoId, k]);
      if (!hay) await crearFirma({ recursoId, plantillaClave: k, por });
    }
    const alta = dia((await query('SELECT alta FROM personal WHERE recurso_id = $1', [recursoId])).rows[0]?.alta) || hoyMadrid();
    await programarEntrevista(recursoId, 'semana', masDias(alta, 7));
    await programarEntrevista(recursoId, 'mes', masDias(alta, 30));
  }
  if (tipo === 'salida') await programarEntrevista(recursoId, 'salida', hoyMadrid());
  await query(`INSERT INTO personal_eventos (recurso_id, tipo, texto, por) VALUES ($1, $2, $3, $4)`, [recursoId, tipo === 'salida' ? 'salida' : 'alta', tipo === 'salida' ? 'Empieza la salida' : 'Empieza la incorporación', por || null]);
  await revisarProcesos(recursoId);
  return pr.id;
}
// los pasos que se pueden comprobar solos
async function revisarProcesos(recursoId) {
  const { rows: ps } = await query('SELECT * FROM rrhh_procesos WHERE recurso_id = $1 AND cerrado_en IS NULL', [recursoId]);
  if (!ps.length) return;
  const p = await persona(recursoId); const d = p.datos || {};
  const docVig = async (clave) => (await query(`SELECT 1 FROM documentos x JOIN doc_tipos t ON t.id = x.tipo_id WHERE x.ambito = 'operario' AND x.ref_id = $1 AND t.clave = $2 AND x.estado = 'vigente' AND (x.vence IS NULL OR x.vence >= CURRENT_DATE)`, [recursoId, clave]).catch(() => ({ rows: [] }))).rows.length > 0;
  const firmado = async (k) => (await query(`SELECT 1 FROM rrhh_firmas f JOIN rrhh_plantillas pl ON pl.id = f.plantilla_id WHERE f.recurso_id = $1 AND pl.clave = $2 AND f.estado = 'firmado'`, [recursoId, k])).rows.length > 0;
  const ent = async (t) => (await query(`SELECT 1 FROM rrhh_entrevistas WHERE recurso_id = $1 AND tipo = $2 AND estado = 'hecha'`, [recursoId, t])).rows.length > 0;
  const hoy = hoyMadrid();
  const AUTO = {
    datos: async () => !!(d.dni && d.nss && d.telefono && d.domicilio), laboral: async () => !!(p.contrato && p.alta && (p.puesto || p.categoria)),
    firma_riesgos: () => firmado('riesgos'), firma_normas: () => firmado('normas'), firma_datos: () => firmado('datos'),
    epis: async () => (await query(`SELECT 1 FROM rrhh_entregas e JOIN rrhh_firmas f ON f.id = e.firma_id WHERE e.recurso_id = $1 AND e.tipo = 'epi' AND f.estado = 'firmado'`, [recursoId])).rows.length > 0,
    medico: () => docVig('op_medico'), prl: () => docVig('op_prl'),
    app: async () => (await query('SELECT 1 FROM usuarios WHERE recurso_id = $1 AND activo', [recursoId])).rows.length > 0,
    entrevista_semana: () => ent('semana'), entrevista_mes: () => ent('mes'), entrevista_salida: () => ent('salida'),
    devolucion: async () => (await query(`SELECT 1 FROM rrhh_entregas WHERE recurso_id = $1 AND devuelto_en IS NULL`, [recursoId])).rows.length === 0,
    cuadrante: async () => (await query(`SELECT 1 FROM tramo_asignaciones a JOIN tramos t ON t.id = a.tramo_id WHERE a.recurso_id = $1 AND t.fecha > COALESCE($2::date, $3::date)`, [recursoId, dia(p.baja_fecha), hoy])).rows.length === 0,
    app_baja: async () => (await query('SELECT 1 FROM usuarios WHERE recurso_id = $1 AND activo', [recursoId])).rows.length === 0,
    laboral_baja: async () => !!(p.baja_fecha && p.baja_motivo),
  };
  for (const pr of ps) {
    const { rows: pasos } = await query('SELECT * FROM rrhh_pasos WHERE proceso_id = $1', [pr.id]);
    for (const s of pasos) {
      if (s.estado === 'no_aplica' || !AUTO[s.clave]) continue;
      const ok = await AUTO[s.clave]().catch(() => false);
      if (ok && s.estado !== 'hecho') await query(`UPDATE rrhh_pasos SET estado = 'hecho', hecho_en = now() WHERE id = $1`, [s.id]);
      else if (!ok && s.estado === 'hecho' && !s.por) await query(`UPDATE rrhh_pasos SET estado = 'pendiente', hecho_en = NULL WHERE id = $1`, [s.id]);
    }
  }
}
async function procesosDe(recursoId) {
  await revisarProcesos(recursoId).catch(() => {});
  const { rows: ps } = await query('SELECT * FROM rrhh_procesos WHERE recurso_id = $1 ORDER BY creado DESC', [recursoId]);
  for (const p of ps) p.pasos = (await query('SELECT * FROM rrhh_pasos WHERE proceso_id = $1 ORDER BY orden', [p.id])).rows;
  return ps;
}

/* ======================= 6 · entrevistas ======================= */
const PREGUNTAS = {
  semana: ['¿Qué tal tu primera semana?', '¿Tienes todo lo que necesitas para trabajar (EPIs, herramienta, ropa)?', '¿Hay algo que no te hayan explicado bien o que no entiendas?', '¿Cómo te has sentido con el equipo?'],
  mes: ['¿Qué tal tu primer mes en la empresa?', '¿Te falta algo para hacer bien tu trabajo?', '¿Qué te gustaría aprender o mejorar?', '¿Hay algo que cambiarías de cómo trabajamos?'],
  vuelta: ['¡Bienvenido de vuelta! ¿Qué tal la vuelta al trabajo? (no hace falta que cuentes nada de tu salud)', '¿Necesitas algo para reincorporarte (horario, tareas, EPIs, formación)?', '¿Hay algo que haya cambiado mientras no estabas y quieras que te expliquemos?', '¿Algo que quieras decirle a la empresa?'],
  seguimiento: ['¿Cómo te ves en tu trabajo estos meses? (del 1 al 5 y por qué)', '¿Qué has hecho mejor y qué te ha costado más?', '¿Qué formación o máquina te gustaría aprender?', '¿Tienes todo lo que necesitas (EPIs, herramienta, información)?', '¿Algo que quieras decirle a la empresa?'],
  salida: ['¿Por qué dejas la empresa?', '¿Qué es lo que más te ha gustado de trabajar aquí?', '¿Qué mejorarías?', '¿Recomendarías la empresa a un amigo? ¿Por qué?'],
};
const TIPO_ENT = { semana: 'Primera semana', mes: 'Primer mes', seguimiento: 'Seguimiento', salida: 'Salida', vuelta: 'Vuelta tras una baja' };
async function programarEntrevista(recursoId, tipo, fecha) {
  const { rows: [ya] } = await query(`SELECT id FROM rrhh_entrevistas WHERE recurso_id = $1 AND tipo = $2 AND estado <> 'anulada' AND (tipo NOT IN ('seguimiento', 'vuelta') OR programada >= $3::date - 30)`, [recursoId, tipo, fecha]);
  if (ya) return ya.id;
  const { rows: [e] } = await query(`INSERT INTO rrhh_entrevistas (recurso_id, tipo, preguntas, programada) VALUES ($1,$2,$3,$4) RETURNING id`, [recursoId, tipo, JSON.stringify(PREGUNTAS[tipo]), fecha]);
  return e.id;
}
// Resumen con la IA (si está); si no, se queda con las respuestas tal cual
async function resumirIA(sis, contenido) {
  try {
    const cfg = await require('./ia-proveedores').activo().catch(() => null); const aj = await require('./ia').ajustesIA().catch(() => ({}));
    if (!aj.activo || !cfg?.modelo) return null;
    const r = await require('./correo-ia').llamarIA({ ...cfg }, sis, contenido, [], { maxTokens: 1500, ms: 60000 });
    return r.datos || null;
  } catch { return null; }
}
const SIS_ENTREVISTA = `Eres el asistente de RRHH de una empresa de cerrajería y estructuras metálicas. Resume en español, en 2 o 3 frases claras, lo que ha contestado un trabajador en una entrevista interna, y saca lo que RRHH o su encargado deberían hacer (EPI o material que le falta, formación que pide, un problema). No inventes nada que no diga. No hagas valoraciones sobre su salud, familia, origen ni nada personal. Devuelve SOLO JSON: {"resumen": texto, "acciones": [texto], "alerta": bool}`;
async function responderEntrevista({ id, recursoId, respuestas }) {
  const { rows: [e] } = await query('SELECT * FROM rrhh_entrevistas WHERE id = $1 AND recurso_id = $2', [id, recursoId]);
  if (!e) throw fallo(404, 'Entrevista no encontrada');
  if (e.estado === 'hecha') throw fallo(409, 'Ya la contestaste');
  const rs = (Array.isArray(respuestas) ? respuestas : []).slice(0, e.preguntas.length).map((x) => String(x || '').trim().slice(0, 1500));
  if (!rs.some(Boolean)) throw fallo(400, 'Contesta al menos una pregunta');
  const ia = await resumirIA(SIS_ENTREVISTA, e.preguntas.map((q, i) => `P: ${q}\nR: ${rs[i] || '(sin contestar)'}`).join('\n\n'));
  const resumen = ia?.resumen ? `${ia.resumen}${(ia.acciones || []).length ? `\nQué hacer: ${ia.acciones.join(' · ')}` : ''}` : null;
  await query(`UPDATE rrhh_entrevistas SET respuestas = $2, resumen = $3, estado = 'hecha', hecha_en = now() WHERE id = $1`, [id, JSON.stringify(rs), resumen]);
  await query(`INSERT INTO personal_eventos (recurso_id, tipo, texto) VALUES ($1, 'entrevista', $2)`, [recursoId, `Entrevista «${TIPO_ENT[e.tipo] || e.tipo}» contestada${ia?.alerta ? ' · ⚠ hay algo que mirar' : ''}`]);
  const n = require('./notificaciones');
  n.avisarLuego(n.conPermiso('rrhh'), 'rrhh', { titulo: `🗣 Entrevista «${TIPO_ENT[e.tipo]}» contestada`, cuerpo: (resumen || rs[0] || '').slice(0, 140), url: `/personas.html?id=${recursoId}&tab=entrevistas`, tag: `ent-${id}` });
  await revisarProcesos(recursoId).catch(() => {});
  return { ok: true };
}

/* ======================= 5 · selección ======================= */
const ESTADOS_CAND = { nuevo: 'Nuevo', entrevistado: 'Entrevistado', preseleccionado: 'Preseleccionado', citado: 'Citado', oferta: 'Oferta', contratado: 'Contratado', descartado: 'Descartado' };
const PREG_COMUNES = ['¿Cuántos años de experiencia tienes en este tipo de trabajo y en qué empresas o trabajos?', '¿Qué trabajos concretos sabes hacer bien? Cuéntanos alguno que hayas hecho.',
  '¿Qué máquinas o herramientas manejas con soltura?', '¿Tienes carnet de conducir y vehículo para ir al taller y a las obras?', '¿Cuándo podrías empezar?', '¿Hay algo más que quieras contarnos?'];
function preguntasCandidato(puesto) {
  const req = (puesto.requisitos || []).map((r) => `Para el puesto pedimos: «${r.texto || r}». ¿Lo cumples? Cuéntanos.`);
  return [...PREG_COMUNES.slice(0, 3), ...req, ...(puesto.preguntas || []).map(String), ...PREG_COMUNES.slice(3)].slice(0, 12);
}
const SIS_CANDIDATO = `Eres el asistente de selección de una empresa de cerrajería y estructuras metálicas en Menorca. Te paso el puesto con sus requisitos, la entrevista del candidato (escrita, o por voz transcrita automáticamente) y, si lo hay, su CV. En la de voz, valora lo que cuenta el candidato, no lo que dice la entrevistadora.
Evalúa SOLO la experiencia y los requisitos profesionales del puesto. Está PROHIBIDO tener en cuenta o mencionar edad, sexo, nacionalidad u origen, estado civil o familia, salud o discapacidad, religión, ideas, embarazo o cualquier dato personal que no sea profesional. No decides tú: propones y marcas lo que hay que comprobar en persona.
Devuelve SOLO JSON: {"puntuacion": número de 0 a 10 con un decimal, "resumen": 2 o 3 frases, "requisitos": [{"texto": requisito, "cumple": "si"|"no"|"dudoso", "detalle": texto corto}], "comprobar": [texto], "disponibilidad": texto o null}`;
async function evaluarCandidato(candId) {
  const { rows: [c] } = await query('SELECT c.*, p.nombre AS puesto_nombre, p.descripcion, p.requisitos FROM rrhh_candidatos c LEFT JOIN rrhh_puestos p ON p.id = c.puesto_id WHERE c.id = $1', [candId]);
  const { rows: [e] } = await query(`SELECT * FROM rrhh_entrevistas WHERE candidato_id = $1 ORDER BY id DESC LIMIT 1`, [candId]);
  if (!c || !e) return;
  const entrevistaTxt = e.conversacion?.length ? `(entrevista por voz, transcrita automáticamente: puede haber palabras mal entendidas)\n${require('./rrhh-voz').textoConversacion(e.conversacion)}`
    : e.preguntas.map((q, i) => `P: ${q}\nR: ${e.respuestas[i] || '(sin contestar)'}`).join('\n\n');
  const archivos = [];
  if (c.cv_archivo_id) { const a = await require('./archivos').leer(c.cv_archivo_id).catch(() => null); if (a && /^image\/(jpeg|png|webp)$|^application\/pdf$/.test(a.tipo)) archivos.push({ tipo: a.tipo, nombre: a.nombre || 'cv', datos: a.datos }); }
  let r = null;
  try {
    const cfg = await require('./ia-proveedores').activo().catch(() => null); const aj = await require('./ia').ajustesIA().catch(() => ({}));
    if (aj.activo && cfg?.modelo) r = (await require('./correo-ia').llamarIA({ ...cfg }, SIS_CANDIDATO,
      `Puesto: ${c.puesto_nombre}\n${c.descripcion || ''}\nRequisitos: ${JSON.stringify(c.requisitos || [])}\n\nEntrevista:\n${entrevistaTxt}`, archivos, { maxTokens: 2000, ms: 90000 })).datos;
  } catch { r = null; }
  if (r) await query(`UPDATE rrhh_candidatos SET puntuacion = $2, resumen = $3, evaluacion = $4 WHERE id = $1`, [candId, Math.max(0, Math.min(10, Number(r.puntuacion) || 0)), txt(r.resumen, 1500), JSON.stringify(r)]);
  else await query(`UPDATE rrhh_candidatos SET resumen = COALESCE(resumen, 'Entrevista contestada. La IA no está disponible: lee las respuestas.') WHERE id = $1`, [candId]);
}
async function purgarCandidatos() {
  await query(`DELETE FROM archivos a USING rrhh_candidatos c WHERE a.ref_tipo = 'rrhh_candidato' AND a.ref_id = c.id AND c.borrar_en IS NOT NULL AND c.borrar_en < CURRENT_DATE AND NOT c.bolsa AND c.estado <> 'contratado'`).catch(() => {});
  await query(`DELETE FROM rrhh_candidatos WHERE borrar_en IS NOT NULL AND borrar_en < CURRENT_DATE AND NOT bolsa AND estado NOT IN ('contratado')`).catch(() => {});
}

/* ======================= 7 · gestoría ======================= */
async function hojaGestoria(recursoId, tipo) {
  const p = await persona(recursoId); const d = p.datos || {};
  const PDFDocument = require('pdfkit'); const U = require('./presupuestos-pdf').util; const L = U.latin;
  const { E } = await empresa(); const logo = await U.logoDe(E).catch(() => null);
  const anio = hoyMadrid().slice(0, 4);
  const { rows: [vac] } = await query(`SELECT COALESCE(sum(dias) FILTER (WHERE estado = 'aprobada'), 0)::float AS usados FROM solicitudes_vacaciones WHERE recurso_id = $1 AND desde >= $2::date`, [recursoId, `${anio}-01-01`]);
  const { rows: [rr] } = await query('SELECT dias_vacaciones FROM recursos WHERE id = $1', [recursoId]);
  const { rows: [hx] } = await query(`SELECT COALESCE(sum(horas), 0)::float AS h FROM horas_extra WHERE recurso_id = $1 AND estado = 'autorizada' AND fecha >= $2::date`, [recursoId, `${anio}-01-01`]);
  const doc = new PDFDocument({ size: 'A4', margin: 46, bufferPages: true, info: { Title: `Hoja de ${tipo} ${p.nombre}`, Producer: 'Planéalo' } });
  const trozos = []; doc.on('data', (b) => trozos.push(b)); const fin = new Promise((ok) => doc.on('end', () => ok(Buffer.concat(trozos))));
  const x0 = 46; const W = doc.page.width - 92;
  let y = U.cabecera(doc, E, x0, W, { logo });
  const TIT = { alta: 'HOJA DE ALTA DE TRABAJADOR', baja: 'HOJA DE BAJA DE TRABAJADOR', variacion: 'COMUNICACIÓN DE VARIACIÓN DE DATOS' };
  doc.font('Helvetica-Bold').fontSize(14).fillColor('#111').text(L(TIT[tipo]), x0, y + 4); y = doc.y + 4;
  doc.font('Helvetica').fontSize(9).fillColor('#555').text(L(`Para la gestoría · ${fechaEs(hoyMadrid())}`), x0, y); y = doc.y + 12;
  const fila = (k, v) => { doc.font('Helvetica').fontSize(9).fillColor('#666').text(L(k), x0, y, { width: 170 }); doc.font('Helvetica').fontSize(10.5).fillColor('#111').text(L(v || '—'), x0 + 175, y, { width: W - 175 }); y = Math.max(doc.y, y + 14) + 5; doc.moveTo(x0, y - 3).lineTo(x0 + W, y - 3).strokeColor('#e5e5e5').stroke(); };
  const sec = (t) => { y += 6; doc.font('Helvetica-Bold').fontSize(11).fillColor('#111').text(L(t), x0, y); y = doc.y + 6; };
  sec('Trabajador');
  for (const [k, v] of [['Nombre y apellidos', [d.nombre, d.apellidos].filter(Boolean).join(' ') || p.nombre], ['DNI / NIE', d.dni], ['Nº Seguridad Social', d.nss], ['Fecha de nacimiento', fechaEs(d.nacimiento)],
    ['Domicilio', [d.domicilio, d.cp, d.localidad, d.provincia].filter(Boolean).join(', ')], ['Teléfono', d.telefono || p.telefono], ['Correo', d.email || p.email]]) fila(k, v);
  sec('Datos laborales');
  for (const [k, v] of [['Puesto', p.puesto || p.categoria], ['Categoría / convenio', [p.cat_lab, p.convenio].filter(Boolean).join(' · ')], ['Tipo de contrato', p.contrato], ['Jornada', p.jornada], ['Centro de trabajo', p.centro],
    ['Fecha de alta', fechaEs(p.alta)], ...(p.fin_contrato ? [['Fin de contrato', fechaEs(p.fin_contrato)]] : [])]) fila(k, v);
  if (tipo === 'baja') {
    sec('Baja');
    for (const [k, v] of [['Fecha de baja', fechaEs(p.baja_fecha)], ['Motivo', p.baja_motivo], ['Vacaciones del año', `${Number(rr?.dias_vacaciones) || 22} días · disfrutadas ${vac.usados} · pendientes ${(Number(rr?.dias_vacaciones) || 22) - vac.usados}`], ['Horas extra autorizadas este año', `${hx.h} h`]]) fila(k, v);
  }
  y += 10; doc.font('Helvetica').fontSize(8.5).fillColor('#666').text(L('El salario, la cuenta bancaria y el contrato oficial los gestiona la gestoría. Este documento solo recoge los datos que tiene la empresa.'), x0, y, { width: W });
  U.pies(doc, E, x0, W, `Hoja de ${tipo}`, true);
  doc.end();
  return fin;
}

/* ======================= incidencias de personal ======================= */
async function incidencias() {
  const hoy = hoyMadrid(); const d30 = masDias(hoy, -30); const mes0 = `${hoy.slice(0, 7)}-01`;
  const out = [];
  const { rows: fj } = await query(`SELECT a.recurso_id, r.nombre, a.desde::text AS d, a.tipo FROM ausencias a JOIN recursos r ON r.id = a.recurso_id WHERE a.justificante = 'pendiente' AND a.desde < $1::date ORDER BY a.desde`, [hoy]);
  for (const x of fj) out.push({ recurso_id: x.recurso_id, nombre: x.nombre, ic: '❔', texto: 'Falta sin justificante', sub: fechaEs(x.d) });
  const { rows: rt } = await query(`SELECT a.recurso_id, r.nombre, count(*)::int AS n FROM ausencias a JOIN recursos r ON r.id = a.recurso_id WHERE a.tipo = 'falta' AND a.hora_desde IS NOT NULL AND a.desde >= $1::date GROUP BY 1, 2 HAVING count(*) >= 3`, [d30]);
  for (const x of rt) out.push({ recurso_id: x.recurso_id, nombre: x.nombre, ic: '🕐', texto: `${x.n} retrasos o ausencias por horas en 30 días`, sub: 'Hablarlo con su encargado' });
  const { rows: fa } = await query(`SELECT a.recurso_id, r.nombre, count(*)::int AS n FROM ausencias a JOIN recursos r ON r.id = a.recurso_id WHERE a.tipo = 'falta' AND a.hora_desde IS NULL AND a.desde >= $1::date GROUP BY 1, 2 HAVING count(*) >= 2`, [d30]);
  for (const x of fa) out.push({ recurso_id: x.recurso_id, nombre: x.nombre, ic: '🙋', texto: `${x.n} faltas en 30 días`, sub: '' });
  const { rows: hx } = await query(`SELECT h.recurso_id, r.nombre, sum(h.horas) FILTER (WHERE h.fecha >= $1::date)::float AS mes,
      (sum(h.horas) FILTER (WHERE h.fecha < $1::date AND h.fecha >= $1::date - 180) / 6)::float AS media FROM horas_extra h JOIN recursos r ON r.id = h.recurso_id WHERE h.estado IN ('autorizada','pendiente') GROUP BY 1, 2`, [mes0]);
  for (const x of hx) if ((x.mes || 0) >= 15 && (x.mes || 0) > 2 * (x.media || 0)) out.push({ recurso_id: x.recurso_id, nombre: x.nombre, ic: '⏱', texto: `${Math.round(x.mes)} h extra este mes`, sub: `su media es ${Math.round(x.media || 0)} h` });
  return out;
}

/* ======================= trabajos diarios ======================= */
async function diario() {
  await preparar();
  const hoy = hoyMadrid();
  const clave = `rrhh_diario:${hoy}`;
  const { rows: [ya] } = await query('SELECT 1 FROM ajustes WHERE clave = $1', [clave]);
  if (ya) return;
  const h = Number(new Date().toLocaleString('en-GB', { timeZone: 'Europe/Madrid', hour: '2-digit', hour12: false }));
  if (h < 8 || h >= 20) return;
  await query(`INSERT INTO ajustes (clave, valor) VALUES ($1, 'true') ON CONFLICT (clave) DO NOTHING`, [clave]);
  await purgarCandidatos();
  // seguimiento periódico: cada N meses desde el alta
  const aj = await ajustes();
  const { rows: ps } = await query(`SELECT r.id, COALESCE(p.alta, d.alta) AS alta FROM recursos r LEFT JOIN personal p ON p.recurso_id = r.id LEFT JOIN operario_datos d ON d.recurso_id = r.id
    WHERE r.tipo = 'operario' AND r.activo AND COALESCE(p.estado, 'activo') = 'activo' AND COALESCE(r.vinculo, 'plantilla') = 'plantilla'`).catch(() => ({ rows: [] }));
  for (const p of ps) {
    const alta = dia(p.alta); if (!alta) continue;
    const meses = Math.floor(((new Date(hoy) - new Date(alta)) / 86400000) / 30.44);
    if (meses >= aj.seguimiento_meses && meses % aj.seguimiento_meses === 0) await programarEntrevista(p.id, 'seguimiento', hoy);
  }
  // entrevistas que tocan hoy: aviso a la persona
  const { rows: es } = await query(`SELECT id, recurso_id, tipo FROM rrhh_entrevistas WHERE estado = 'pendiente' AND programada = $1::date AND recurso_id IS NOT NULL`, [hoy]);
  for (const e of es) avisarPersona(e.recurso_id, { titulo: '🗣 Unas preguntas de RRHH', cuerpo: `${TIPO_ENT[e.tipo]}: unos minutos, por escrito`, url: '/mi-dia.html', tag: `ent-${e.id}` });
  // 🩺 bajas: revisiones sin apuntar, 365 días y la ausencia del cuadrante al día
  await require('./bajas-it').diario().catch((e) => console.warn('bajas: diario', e.message));
  // incidencias de personal nuevas: a RRHH
  const inc = await incidencias().catch(() => []);
  if (inc.length) {
    const n = require('./notificaciones');
    n.avisarLuego(n.conPermiso('rrhh'), 'rrhh', { titulo: `⚠ ${inc.length} incidencia${inc.length > 1 ? 's' : ''} de personal`, cuerpo: `${inc[0].nombre}: ${inc[0].texto}`, url: '/personas.html?vencimientos=1', tag: 'rrhh-inc' });
  }
}

/* ======================= rutas ======================= */
function montarPublico(app, asyncH) {
  const express = require('express');
  // la oferta (sin sesión)
  app.get('/api/empleo/o/:t', asyncH(async (req, res) => {
    await preparar();
    const { rows: [p] } = await query(`SELECT id, nombre, descripcion, requisitos, zona, jornada, incorporacion, texto_oferta, estado FROM rrhh_puestos WHERE token = $1`, [String(req.params.t)]);
    if (!p || p.estado !== 'abierto') throw fallo(404, 'Esta oferta ya no está abierta');
    const { E } = await empresa();
    res.json({ empresa: E.marca, puesto: p });
  }));
  // apuntarse: datos de contacto + consentimiento; devuelve el enlace de la entrevista
  app.post('/api/empleo/o/:t', asyncH(async (req, res) => {
    await preparar();
    const { rows: [p] } = await query(`SELECT * FROM rrhh_puestos WHERE token = $1 AND estado = 'abierto'`, [String(req.params.t)]);
    if (!p) throw fallo(404, 'Esta oferta ya no está abierta');
    const b = req.body || {};
    const nombre = txt(b.nombre, 120); const tel = txt(b.telefono, 30); const email = txt(b.email, 120);
    if (!nombre || (!tel && !email)) throw fallo(400, 'Pon tu nombre y un teléfono o correo');
    if (!b.consentimiento) throw fallo(400, 'Tienes que aceptar el tratamiento de tus datos para seguir');
    const { rows: [n] } = await query(`SELECT count(*)::int AS n FROM rrhh_candidatos WHERE creado > now() - interval '1 hour' AND puesto_id = $1`, [p.id]);
    if (n.n > 60) throw fallo(429, 'Demasiadas candidaturas ahora mismo; prueba más tarde');
    // como mucho 5 candidaturas seguidas desde la misma IP: cada una puede abrir entrevistas de voz, que cuestan (auditoría 19/12/2026, H-09)
    const claveIp = `empleo:${req.ip}`;
    if (auth.bloqueado(claveIp)) throw fallo(429, 'Ya se han enviado varias candidaturas desde aquí; prueba dentro de un rato');
    const aj = await ajustes();
    const t = token();
    const { rows: [c] } = await query(`INSERT INTO rrhh_candidatos (puesto_id, nombre, telefono, email, localidad, consentimiento_en, bolsa, origen, token, borrar_en) VALUES ($1,$2,$3,$4,$5,now(),$6,'enlace',$7,$8) RETURNING id`,
      [p.id, nombre, tel, email, txt(b.localidad, 80), !!b.bolsa, t, masMeses(hoyMadrid(), aj.retencion_meses)]);
    await query(`INSERT INTO rrhh_entrevistas (candidato_id, tipo, preguntas) VALUES ($1, 'candidato', $2)`, [c.id, JSON.stringify(preguntasCandidato(p))]);
    auth.anotarFallo(claveIp);
    res.json({ token: t });
  }));
  // su CV (opcional), antes o después de la entrevista
  // el candidato dado de alta a mano acepta la protección de datos al abrir su enlace
  app.post('/api/empleo/c/:t/consentimiento', express.json(), asyncH(async (req, res) => {
    if (!req.body?.acepto) throw fallo(400, 'Tienes que aceptar para seguir');
    const { rowCount } = await query('UPDATE rrhh_candidatos SET consentimiento_en = COALESCE(consentimiento_en, now()), bolsa = bolsa OR $2 WHERE token = $1', [String(req.params.t), !!req.body?.bolsa]);
    if (!rowCount) throw fallo(404, 'Enlace no válido');
    res.json({ ok: true });
  }));
  app.post('/api/empleo/c/:t/cv', express.raw({ type: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'], limit: 6 * 1024 * 1024 }), asyncH(async (req, res) => {
    const { rows: [c] } = await query('SELECT id FROM rrhh_candidatos WHERE token = $1', [String(req.params.t)]);
    if (!c) throw fallo(404, 'Enlace no válido');
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw fallo(400, 'Archivo vacío');
    const tipo = String(req.headers['content-type'] || '').split(';')[0];
    const { rows: [a] } = await query(`INSERT INTO archivos (tipo, bytes, nombre, datos, ref_tipo, ref_id) VALUES ($1,$2,'cv',$3,'rrhh_candidato',$4) RETURNING id`, [tipo, req.body.length, req.body, c.id]);
    await query('UPDATE rrhh_candidatos SET cv_archivo_id = $2 WHERE id = $1', [c.id, a.id]);
    res.json({ ok: true });
  }));
  // la entrevista
  app.get('/api/empleo/c/:t', asyncH(async (req, res) => {
    await preparar();
    const { rows: [c] } = await query(`SELECT c.id, c.nombre, c.estado, c.cv_archivo_id, c.consentimiento_en, p.nombre AS puesto FROM rrhh_candidatos c LEFT JOIN rrhh_puestos p ON p.id = c.puesto_id WHERE c.token = $1`, [String(req.params.t)]);
    if (!c) throw fallo(404, 'Enlace no válido o caducado');
    await require('./rrhh-voz').preparar();
    const { rows: [e] } = await query(`SELECT preguntas, estado, conversacion FROM rrhh_entrevistas WHERE candidato_id = $1 ORDER BY id DESC LIMIT 1`, [c.id]);
    const { E } = await empresa();
    res.json({ empresa: E.marca, nombre: c.nombre, puesto: c.puesto, preguntas: e?.preguntas || [], hecha: e?.estado === 'hecha', cv: !!c.cv_archivo_id, empezada: (e?.conversacion || []).length > 0, consentimiento: !!c.consentimiento_en });
  }));
  app.post('/api/empleo/c/:t/responder', asyncH(async (req, res) => {
    const { rows: [c] } = await query('SELECT id FROM rrhh_candidatos WHERE token = $1', [String(req.params.t)]);
    if (!c) throw fallo(404, 'Enlace no válido');
    const { rows: [e] } = await query(`SELECT * FROM rrhh_entrevistas WHERE candidato_id = $1 ORDER BY id DESC LIMIT 1`, [c.id]);
    if (!e || e.estado === 'hecha') throw fallo(409, 'La entrevista ya está terminada. ¡Gracias!');
    const i = Number(req.body?.i); const r = String(req.body?.respuesta || '').trim().slice(0, 2000);
    if (!(i >= 0 && i < e.preguntas.length)) throw fallo(400, 'Pregunta no válida');
    const rs = [...(e.respuestas || [])]; rs[i] = r;
    const fin = !!req.body?.terminar || rs.filter((x) => x != null).length >= e.preguntas.length;
    await query(`UPDATE rrhh_entrevistas SET respuestas = $2, estado = $3, hecha_en = CASE WHEN $3 = 'hecha' THEN now() ELSE hecha_en END WHERE id = $1`, [e.id, JSON.stringify(rs), fin ? 'hecha' : 'en_curso']);
    if (fin) {
      await query(`UPDATE rrhh_candidatos SET estado = CASE WHEN estado = 'nuevo' THEN 'entrevistado' ELSE estado END WHERE id = $1`, [c.id]);
      setImmediate(() => evaluarCandidato(c.id).then(() => {
        const n = require('./notificaciones');
        n.avisarLuego(n.conPermiso('rrhh'), 'rrhh', { titulo: '🧑‍💼 Nuevo candidato entrevistado', cuerpo: 'Mira su resumen en Selección', url: '/seleccion.html', tag: `cand-${c.id}` });
      }).catch((er) => console.warn('rrhh: evaluar', er.message)));
    }
    res.json({ ok: true, fin });
  }));
}

function montar(app, asyncH) {
  setTimeout(() => { preparar().catch((e) => console.error('rrhh', e.message)); setInterval(() => diario().catch((e) => console.warn('rrhh: diario', e.message)), 10 * 60 * 1000); }, 30 * 1000);
  const R = auth.permiso('rrhh', 'usuarios');
  const ver = (req, res, next) => (['rrhh', 'documentos', 'usuarios'].some((k) => auth.tiene(req.usuario, k)) ? next() : res.status(403).json({ error: 'Solo RRHH' }));
  const P = async (req, res, next) => { try { await preparar(); next(); } catch (e) { next(e); } };

  /* ---- plantillas ---- */
  app.get('/api/rrhh/plantillas', P, ver, asyncH(async (req, res) => res.json((await query('SELECT * FROM rrhh_plantillas ORDER BY orden, id')).rows)));
  app.post('/api/rrhh/plantillas', P, R, asyncH(async (req, res) => {
    const b = req.body || {}; const n = txt(b.nombre, 120); const c = txt(b.cuerpo, 20000);
    if (!n || !c) throw fallo(400, 'Pon el nombre y el texto');
    const { rows: [x] } = await query(`INSERT INTO rrhh_plantillas (clave, nombre, doc_tipo, cuerpo, orden) VALUES ($1,$2,$3,$4,100) RETURNING *`, [`p${Date.now()}`, n, txt(b.doc_tipo, 40), c]);
    res.json(x);
  }));
  app.put('/api/rrhh/plantillas/:id(\\d+)', P, R, asyncH(async (req, res) => {
    const b = req.body || {};
    const { rows: [x] } = await query(`UPDATE rrhh_plantillas SET nombre = COALESCE($2, nombre), cuerpo = COALESCE($3, cuerpo), doc_tipo = CASE WHEN $4::boolean THEN $5 ELSE doc_tipo END, activo = COALESCE($6, activo), actualizado = now() WHERE id = $1 RETURNING *`,
      [Number(req.params.id), txt(b.nombre, 120), txt(b.cuerpo, 20000), 'doc_tipo' in b, txt(b.doc_tipo, 40), typeof b.activo === 'boolean' ? b.activo : null]);
    if (!x) throw fallo(404, 'Plantilla no encontrada');
    res.json(x);
  }));

  /* ---- firmas (RRHH) ---- */
  app.post('/api/rrhh/personas/:id(\\d+)/firmas', P, R, asyncH(async (req, res) => {
    const b = req.body || {};
    const id = await crearFirma({ recursoId: Number(req.params.id), plantillaId: Number(b.plantilla_id) || null, plantillaClave: b.plantilla || null, extra: { maquina: txt(b.maquina, 500) }, por: req.usuario.id });
    res.json({ id });
  }));
  app.delete('/api/rrhh/firmas/:id(\\d+)', P, R, asyncH(async (req, res) => {
    await query(`UPDATE rrhh_firmas SET estado = 'anulado' WHERE id = $1 AND estado = 'pendiente'`, [Number(req.params.id)]);
    res.json({ ok: true });
  }));

  /* ---- EPIs y herramienta ---- */
  app.post('/api/rrhh/personas/:id(\\d+)/entregas', P, R, asyncH(async (req, res) => {
    const rid = Number(req.params.id); const b = req.body || {};
    const lineas = (Array.isArray(b.lineas) ? b.lineas : []).map((l) => ({ articulo: txt(l.articulo, 120), cantidad: Number(l.cantidad) || 1, talla: txt(l.talla, 20), catalogo_id: Number(l.catalogo_id) || null })).filter((l) => l.articulo).slice(0, 40);
    if (!lineas.length) throw fallo(400, 'Pon lo que se le entrega');
    const tipo = b.tipo === 'herramienta' ? 'herramienta' : 'epi';
    const { rows: [e] } = await query(`INSERT INTO rrhh_entregas (recurso_id, tipo, fecha, lineas, por) VALUES ($1,$2,COALESCE($3::date, CURRENT_DATE),$4,$5) RETURNING id`, [rid, tipo, FECHA.test(b.fecha || '') ? b.fecha : null, JSON.stringify(lineas), req.usuario.id]);
    const fid = await crearFirma({ recursoId: rid, plantillaClave: 'entrega', extra: { lineas: lineasTexto(lineas) }, titulo: tipo === 'epi' ? `Entrega de EPIs ${fechaEs(hoyMadrid())}` : `Entrega de herramienta ${fechaEs(hoyMadrid())}`, origen: 'entrega', refId: e.id, por: req.usuario.id });
    await query('UPDATE rrhh_entregas SET firma_id = $2 WHERE id = $1', [e.id, fid]);
    res.json({ id: e.id, firma_id: fid });
  }));
  app.post('/api/rrhh/entregas/:id(\\d+)/devolver', P, R, asyncH(async (req, res) => {
    const { rows: [e] } = await query('SELECT * FROM rrhh_entregas WHERE id = $1', [Number(req.params.id)]);
    if (!e) throw fallo(404, 'Entrega no encontrada');
    if (e.devuelto_en) throw fallo(409, 'Ya está devuelta');
    const nota = txt(req.body?.nota, 500);
    const fid = await crearFirma({ recursoId: e.recurso_id, plantillaClave: 'devolucion', extra: { lineas: lineasTexto(e.lineas), nota: nota || '' }, titulo: `Devolución de material ${fechaEs(hoyMadrid())}`, origen: 'devolucion', refId: e.id, por: req.usuario.id });
    await query('UPDATE rrhh_entregas SET devuelto_en = CURRENT_DATE, devolucion_nota = $2, devolucion_firma_id = $3 WHERE id = $1', [e.id, nota, fid]);
    await revisarProcesos(e.recurso_id).catch(() => {});
    res.json({ ok: true });
  }));

  /* ---- formación ---- */
  app.post('/api/rrhh/personas/:id(\\d+)/formacion', P, R, asyncH(async (req, res) => {
    const rid = Number(req.params.id); const b = req.body || {};
    const curso = txt(b.curso, 200); if (!curso) throw fallo(400, 'Pon el nombre del curso');
    const fecha = FECHA.test(b.fecha || '') ? b.fecha : null; const caduca = FECHA.test(b.caduca || '') ? b.caduca : null;
    const docTipo = txt(b.doc_tipo, 40);
    const c = await pool.connect();
    let id;
    try {
      await c.query('BEGIN');
      const { rows: [f] } = await c.query(`INSERT INTO rrhh_formacion (recurso_id, curso, entidad, horas, fecha, caduca, archivo_id, doc_tipo, notas, por) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
        [rid, curso, txt(b.entidad, 120), Number(b.horas) || null, fecha, caduca, Number(b.archivo_id) || null, docTipo, txt(b.notas, 500), req.usuario.id]);
      id = f.id;
      // con certificado y tipo: entra en su documentación (y la IA lo lee)
      if (Number(b.archivo_id) && docTipo) {
        const { rows: [t] } = await c.query('SELECT id FROM doc_tipos WHERE clave = $1', [docTipo]);
        if (t) {
          const { rows: [d] } = await c.query(`INSERT INTO documentos (tipo_id, ambito, ref_id, titulo, emitido, vence, archivo_id, estado, revisado, ia_estado, creado_por) VALUES ($1,'operario',$2,$3,$4,$5,$6,'vigente',FALSE,'pendiente',$7) RETURNING id`,
            [t.id, rid, curso, fecha, caduca, Number(b.archivo_id), req.usuario.id]);
          await c.query(`UPDATE archivos SET ref_tipo = 'documento', ref_id = $2 WHERE id = $1 AND (ref_tipo IS NULL OR ref_tipo = 'documento')`, [Number(b.archivo_id), d.id]);
          await c.query('UPDATE rrhh_formacion SET documento_id = $2 WHERE id = $1', [id, d.id]);
          setImmediate(() => require('./documentos').leerTrasSubir(d.id));
        }
      } else if (Number(b.archivo_id)) await c.query(`UPDATE archivos SET ref_tipo = 'rrhh_formacion', ref_id = $2 WHERE id = $1 AND ref_tipo IS NULL`, [Number(b.archivo_id), id]);
      // valida una capacidad si se indica
      if (Number(b.capacidad_id)) await c.query(`INSERT INTO recurso_capacidades (recurso_id, capacidad_id, estado, validada_por, validada_en) VALUES ($1,$2,'validada',$3,now())
        ON CONFLICT (recurso_id, capacidad_id) DO UPDATE SET estado = 'validada', validada_por = $3, validada_en = now()`, [rid, Number(b.capacidad_id), req.usuario.id]).catch(() => {});
      await c.query(`INSERT INTO personal_eventos (recurso_id, tipo, texto, por) VALUES ($1, 'formacion', $2, $3)`, [rid, `Formación: ${curso}${b.horas ? ` · ${b.horas} h` : ''}${caduca ? ` · caduca ${fechaEs(caduca)}` : ''}`, req.usuario.id]);
      await c.query('COMMIT');
    } catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
    await revisarProcesos(rid).catch(() => {});
    res.json({ id });
  }));
  app.delete('/api/rrhh/formacion/:id(\\d+)', P, R, asyncH(async (req, res) => { await query('DELETE FROM rrhh_formacion WHERE id = $1', [Number(req.params.id)]); res.json({ ok: true }); }));

  /* ---- lo de RRHH de una persona (para su expediente) ---- */
  app.get('/api/rrhh/personas/:id(\\d+)', P, ver, asyncH(async (req, res) => {
    const rid = Number(req.params.id);
    const [fs, en, fo, ent, pr] = await Promise.all([
      query(`SELECT f.id, f.titulo, f.estado, f.origen, f.enviado_en, f.abierto_en, f.firmado_en, f.pdf_archivo_id, f.documento_id, f.dispositivo, f.huella FROM rrhh_firmas f WHERE f.recurso_id = $1 AND f.estado <> 'anulado' ORDER BY f.enviado_en DESC`, [rid]),
      query(`SELECT e.*, f.estado AS firma_estado FROM rrhh_entregas e LEFT JOIN rrhh_firmas f ON f.id = e.firma_id WHERE e.recurso_id = $1 ORDER BY e.fecha DESC`, [rid]),
      query(`SELECT * FROM rrhh_formacion WHERE recurso_id = $1 ORDER BY fecha DESC NULLS LAST`, [rid]),
      query(`SELECT e.*, u.nombre AS eval_nombre FROM rrhh_entrevistas e LEFT JOIN usuarios u ON u.id = e.eval_por WHERE e.recurso_id = $1 AND e.estado <> 'anulada' ORDER BY COALESCE(e.hecha_en, e.creado) DESC`, [rid]),
      procesosDe(rid),
    ]);
    const { rows: com } = await query(`SELECT c.id, c.titulo, c.requiere, c.creado, d.abierto_en, d.leido_en, d.firmado_en FROM rrhh_comunicado_dest d JOIN rrhh_comunicados c ON c.id = d.comunicado_id WHERE d.recurso_id = $1 ORDER BY c.creado DESC LIMIT 30`, [rid]);
    res.json({ firmas: fs.rows, entregas: en.rows, formacion: fo.rows, entrevistas: ent.rows.map((e) => ({ ...e, tipo_txt: TIPO_ENT[e.tipo] || e.tipo })), procesos: pr, comunicados: com });
  }));
  // empezar incorporación o salida
  app.post('/api/rrhh/personas/:id(\\d+)/proceso', P, R, asyncH(async (req, res) => {
    const tipo = req.body?.tipo === 'salida' ? 'salida' : 'incorporacion'; const rid = Number(req.params.id);
    await query(`INSERT INTO personal (recurso_id, estado, actualizado_por) VALUES ($1,$2,$3) ON CONFLICT (recurso_id) DO UPDATE SET estado = $2, actualizado = now(), actualizado_por = $3`, [rid, tipo === 'salida' ? 'salida' : 'incorporacion', req.usuario.id]);
    const id = await abrirProceso(rid, tipo, req.usuario.id);
    res.json({ id });
  }));
  app.put('/api/rrhh/pasos/:id(\\d+)', P, R, asyncH(async (req, res) => {
    const est = ['pendiente', 'hecho', 'no_aplica'].includes(req.body?.estado) ? req.body.estado : null;
    if (!est) throw fallo(400, 'Estado no válido');
    await query(`UPDATE rrhh_pasos SET estado = $2, hecho_en = CASE WHEN $2 = 'pendiente' THEN NULL ELSE now() END, por = CASE WHEN $2 = 'pendiente' THEN NULL ELSE $3 END, nota = COALESCE($4, nota) WHERE id = $1`,
      [Number(req.params.id), est, req.usuario.id, txt(req.body?.nota, 300)]);
    res.json({ ok: true });
  }));
  app.post('/api/rrhh/procesos/:id(\\d+)/cerrar', P, R, asyncH(async (req, res) => {
    const { rows: [p] } = await query(`UPDATE rrhh_procesos SET cerrado_en = now() WHERE id = $1 AND cerrado_en IS NULL RETURNING recurso_id, tipo`, [Number(req.params.id)]);
    if (!p) throw fallo(404, 'Proceso no encontrado o ya cerrado');
    const nuevo = p.tipo === 'salida' ? 'baja' : 'activo';
    await query(`UPDATE personal SET estado = $2, actualizado = now(), actualizado_por = $3 WHERE recurso_id = $1`, [p.recurso_id, nuevo, req.usuario.id]);
    if (nuevo === 'baja') await query('UPDATE recursos SET activo = FALSE WHERE id = $1', [p.recurso_id]);
    await query(`INSERT INTO personal_eventos (recurso_id, tipo, texto, por) VALUES ($1, $2, $3, $4)`, [p.recurso_id, nuevo === 'baja' ? 'baja' : 'estado', p.tipo === 'salida' ? 'Salida terminada: baja' : 'Incorporación terminada', req.usuario.id]);
    res.json({ ok: true });
  }));
  // quitarle del cuadrante desde una fecha (solo sus asignaciones; los trabajos quedan)
  app.post('/api/rrhh/personas/:id(\\d+)/quitar-cuadrante', P, R, asyncH(async (req, res) => {
    const desde = FECHA.test(req.body?.desde || '') ? req.body.desde : masDias(hoyMadrid(), 1);
    const { rowCount } = await query(`DELETE FROM tramo_asignaciones a USING tramos t WHERE t.id = a.tramo_id AND a.recurso_id = $1 AND t.fecha >= $2::date AND t.cierre IS NULL`, [Number(req.params.id), desde]);
    await revisarProcesos(Number(req.params.id)).catch(() => {});
    res.json({ quitadas: rowCount });
  }));

  /* ---- entrevistas internas ---- */
  app.post('/api/rrhh/personas/:id(\\d+)/entrevistas', P, R, asyncH(async (req, res) => {
    const tipo = PREGUNTAS[req.body?.tipo] ? req.body.tipo : 'seguimiento';
    const id = await programarEntrevista(Number(req.params.id), tipo, hoyMadrid());
    await query(`UPDATE rrhh_entrevistas SET programada = LEAST(programada, CURRENT_DATE) WHERE id = $1 AND estado = 'pendiente'`, [id]);   // pedida ahora: ya le aparece
    avisarPersona(Number(req.params.id), { titulo: '🗣 Unas preguntas de RRHH', cuerpo: `${TIPO_ENT[tipo]}: unos minutos, por escrito`, url: '/mi-dia.html', tag: `ent-${id}` });
    res.json({ id });
  }));
  // la parte del encargado en el seguimiento: capacidades del 1 al 5 y comentario
  app.put('/api/rrhh/entrevistas/:id(\\d+)/evaluacion', P, asyncH(async (req, res) => {
    const { rows: [e] } = await query(`SELECT e.*, p.encargado_id FROM rrhh_entrevistas e LEFT JOIN personal p ON p.recurso_id = e.recurso_id WHERE e.id = $1`, [Number(req.params.id)]);
    if (!e) throw fallo(404, 'Entrevista no encontrada');
    if (!esRrhh(req.usuario) && e.encargado_id !== req.usuario.id && !auth.tiene(req.usuario, 'asignar_equipo')) throw fallo(403, 'Solo su encargado o RRHH');
    const b = req.body || {};
    const ev = { puntos: (Array.isArray(b.puntos) ? b.puntos : []).slice(0, 20).map((x) => ({ que: txt(x.que, 80), nota: Math.max(1, Math.min(5, Number(x.nota) || 3)) })), comentario: txt(b.comentario, 1500), formacion: txt(b.formacion, 300) };
    await query(`UPDATE rrhh_entrevistas SET eval_encargado = $2, eval_por = $3, eval_en = now() WHERE id = $1`, [e.id, JSON.stringify(ev), req.usuario.id]);
    res.json({ ok: true });
  }));

  /* ---- comunicados ---- */
  app.get('/api/rrhh/comunicados', P, R, asyncH(async (req, res) => {
    const { rows } = await query(`SELECT c.*, u.nombre AS autor, count(d.*)::int AS total, count(d.*) FILTER (WHERE d.leido_en IS NOT NULL)::int AS leidos,
        count(d.*) FILTER (WHERE d.firmado_en IS NOT NULL)::int AS firmados FROM rrhh_comunicados c LEFT JOIN usuarios u ON u.id = c.creado_por
        LEFT JOIN rrhh_comunicado_dest d ON d.comunicado_id = c.id WHERE NOT c.archivado GROUP BY c.id, u.nombre ORDER BY c.creado DESC LIMIT 100`);
    res.json(rows);
  }));
  app.get('/api/rrhh/comunicados/:id(\\d+)', P, R, asyncH(async (req, res) => {
    const { rows: [c] } = await query('SELECT * FROM rrhh_comunicados WHERE id = $1', [Number(req.params.id)]);
    if (!c) throw fallo(404, 'Comunicado no encontrado');
    const { rows: ds } = await query(`SELECT d.*, r.nombre, (SELECT count(*) FROM usuarios u WHERE u.recurso_id = r.id AND u.activo)::int AS con_app FROM rrhh_comunicado_dest d JOIN recursos r ON r.id = d.recurso_id WHERE d.comunicado_id = $1 ORDER BY r.nombre`, [c.id]);
    res.json({ ...c, destinatarios: ds });
  }));
  app.post('/api/rrhh/comunicados', P, R, asyncH(async (req, res) => {
    const b = req.body || {};
    const titulo = txt(b.titulo, 160); const texto = txt(b.texto, 8000);
    if (!titulo || !texto) throw fallo(400, 'Pon el título y el mensaje');
    const destino = { recursos: Array.isArray(b.destino?.recursos) ? b.destino.recursos.map(Number).filter(Boolean) : null, areas: Array.isArray(b.destino?.areas) ? b.destino.areas.map(Number).filter(Boolean) : null, vinculo: txt(b.destino?.vinculo, 20) };
    const ids = await destinatarios(destino);
    if (!ids.length) throw fallo(400, 'No hay nadie a quien enviárselo con esos filtros');
    const { rows: [c] } = await query(`INSERT INTO rrhh_comunicados (titulo, texto, archivo_id, requiere, destino, creado_por) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [titulo, texto, Number(b.archivo_id) || null, b.requiere === 'firmar' ? 'firmar' : 'leer', JSON.stringify(destino), req.usuario.id]);
    for (const rid of ids) await query('INSERT INTO rrhh_comunicado_dest (comunicado_id, recurso_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [c.id, rid]);
    if (Number(b.archivo_id)) await query(`UPDATE archivos SET ref_tipo = 'rrhh_comunicado', ref_id = $2 WHERE id = $1 AND ref_tipo IS NULL`, [Number(b.archivo_id), c.id]);
    const n = require('./notificaciones');
    const us = (await query('SELECT id FROM usuarios WHERE recurso_id = ANY($1) AND activo', [ids])).rows.map((x) => x.id);
    n.avisarLuego(us, 'rrhh_mio', { titulo: `📣 ${titulo}`, cuerpo: b.requiere === 'firmar' ? 'Léelo y fírmalo en la app' : 'Léelo en la app', url: '/mi-dia.html', tag: `com-${c.id}` });
    res.json({ id: c.id, destinatarios: ids.length });
  }));
  app.post('/api/rrhh/comunicados/:id(\\d+)/recordar', P, R, asyncH(async (req, res) => {
    const { rows: [c] } = await query('SELECT * FROM rrhh_comunicados WHERE id = $1', [Number(req.params.id)]);
    if (!c) throw fallo(404, 'Comunicado no encontrado');
    const col = c.requiere === 'firmar' ? 'firmado_en' : 'leido_en';
    const { rows: pend } = await query(`UPDATE rrhh_comunicado_dest SET recordado_en = now() WHERE comunicado_id = $1 AND ${col} IS NULL RETURNING recurso_id`, [c.id]);
    const n = require('./notificaciones');
    const us = pend.length ? (await query('SELECT id FROM usuarios WHERE recurso_id = ANY($1) AND activo', [pend.map((x) => x.recurso_id)])).rows.map((x) => x.id) : [];
    n.avisarLuego(us, 'rrhh_mio', { titulo: `📣 Pendiente: ${c.titulo}`, cuerpo: c.requiere === 'firmar' ? 'Falta tu firma' : 'Aún no lo has leído', url: '/mi-dia.html', tag: `com-${c.id}` });
    res.json({ recordados: pend.length });
  }));
  app.post('/api/rrhh/comunicados/:id(\\d+)/archivar', P, R, asyncH(async (req, res) => { await query('UPDATE rrhh_comunicados SET archivado = TRUE WHERE id = $1', [Number(req.params.id)]); res.json({ ok: true }); }));
  // registro en PDF (evidencia: quién lo leyó o firmó y cuándo)
  app.get('/api/rrhh/comunicados/:id(\\d+)/registro.pdf', P, R, asyncH(async (req, res) => {
    const { rows: [c] } = await query('SELECT * FROM rrhh_comunicados WHERE id = $1', [Number(req.params.id)]);
    if (!c) throw fallo(404, 'Comunicado no encontrado');
    const { rows: ds } = await query(`SELECT d.*, r.nombre FROM rrhh_comunicado_dest d JOIN recursos r ON r.id = d.recurso_id WHERE d.comunicado_id = $1 ORDER BY r.nombre`, [c.id]);
    const PDFDocument = require('pdfkit'); const U = require('./presupuestos-pdf').util; const L = U.latin;
    const { E } = await empresa(); const logo = await U.logoDe(E).catch(() => null);
    const doc = new PDFDocument({ size: 'A4', margin: 46, bufferPages: true });
    const trozos = []; doc.on('data', (b) => trozos.push(b)); const fin = new Promise((ok) => doc.on('end', () => ok(Buffer.concat(trozos))));
    const x0 = 46; const W = doc.page.width - 92; let y = U.cabecera(doc, E, x0, W, { logo });
    doc.font('Helvetica-Bold').fontSize(13).fillColor('#111').text(L(`Registro del comunicado «${c.titulo}»`), x0, y + 4);
    doc.font('Helvetica').fontSize(9).fillColor('#555').text(L(`Enviado el ${new Date(c.creado).toLocaleString('es-ES', { timeZone: 'Europe/Madrid' })} · ${c.requiere === 'firmar' ? 'con firma «He leído y acepto»' : 'lectura'}`), x0, doc.y + 2);
    doc.moveDown(0.6); doc.font('Helvetica').fontSize(9.5).fillColor('#222').text(L(c.texto), x0, doc.y, { width: W }); doc.moveDown(1);
    y = doc.y;
    const fh = (t) => (t ? new Date(t).toLocaleString('es-ES', { timeZone: 'Europe/Madrid', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
    doc.font('Helvetica-Bold').fontSize(9).text(L('Persona'), x0, y).text(L('Leído'), x0 + 220, y).text(L('Firmado'), x0 + 340, y); y += 16;
    for (const d of ds) {
      if (y > doc.page.height - 70) { doc.addPage(); y = 50; }
      doc.font('Helvetica').fontSize(9).fillColor('#111').text(L(d.nombre), x0, y, { width: 210 }).text(L(fh(d.leido_en)), x0 + 220, y).text(L(c.requiere === 'firmar' ? fh(d.firmado_en) : '—'), x0 + 340, y);
      if (d.firma_archivo_id) { const a = await require('./archivos').leer(d.firma_archivo_id).catch(() => null); if (a?.datos) { try { doc.image(a.datos, x0 + 440, y - 4, { fit: [60, 20] }); } catch { /* */ } } }
      y += 22; doc.moveTo(x0, y - 4).lineTo(x0 + W, y - 4).strokeColor('#e5e5e5').stroke();
    }
    U.pies(doc, E, x0, W, 'Registro de comunicado', true); doc.end();
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="registro-comunicado-${c.id}.pdf"` }).send(await fin);
  }));

  /* ---- incidencias de personal ---- */
  app.get('/api/rrhh/incidencias', P, R, asyncH(async (req, res) => res.json(await incidencias())));

  /* ---- selección ---- */
  app.get('/api/rrhh/puestos', P, R, asyncH(async (req, res) => {
    const { rows } = await query(`SELECT p.*, (SELECT count(*) FROM rrhh_candidatos c WHERE c.puesto_id = p.id)::int AS candidatos FROM rrhh_puestos p ORDER BY (p.estado = 'abierto') DESC, p.creado DESC`);
    res.json(rows);
  }));
  app.post('/api/rrhh/puestos', P, R, asyncH(async (req, res) => {
    const b = req.body || {}; const n = txt(b.nombre, 120); if (!n) throw fallo(400, 'Pon el nombre del puesto');
    const req_ = (Array.isArray(b.requisitos) ? b.requisitos : String(b.requisitos || '').split('\n')).map((x) => txt(typeof x === 'string' ? x : x?.texto, 200)).filter(Boolean).slice(0, 12).map((t) => ({ texto: t }));
    const { rows: [p] } = await query(`INSERT INTO rrhh_puestos (nombre, descripcion, requisitos, preguntas, zona, jornada, incorporacion, token, creado_por) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [n, txt(b.descripcion, 3000), JSON.stringify(req_), JSON.stringify((Array.isArray(b.preguntas) ? b.preguntas : String(b.preguntas || '').split('\n')).map((x) => txt(x, 300)).filter(Boolean).slice(0, 5)), txt(b.zona, 120), txt(b.jornada, 120), txt(b.incorporacion, 120), token(), req.usuario.id]);
    res.json(p);
  }));
  app.put('/api/rrhh/puestos/:id(\\d+)', P, R, asyncH(async (req, res) => {
    const b = req.body || {};
    const { rows: [p] } = await query(`UPDATE rrhh_puestos SET estado = COALESCE($2, estado), texto_oferta = COALESCE($3, texto_oferta), descripcion = COALESCE($4, descripcion) WHERE id = $1 RETURNING *`,
      [Number(req.params.id), ['abierto', 'cerrado'].includes(b.estado) ? b.estado : null, txt(b.texto_oferta, 5000), txt(b.descripcion, 3000)]);
    if (!p) throw fallo(404, 'Puesto no encontrado');
    res.json(p);
  }));
  // texto de la oferta para portales y WhatsApp (IA; si no hay, uno sencillo)
  app.post('/api/rrhh/puestos/:id(\\d+)/redactar', P, R, asyncH(async (req, res) => {
    const { rows: [p] } = await query('SELECT * FROM rrhh_puestos WHERE id = $1', [Number(req.params.id)]);
    if (!p) throw fallo(404, 'Puesto no encontrado');
    const { E } = await empresa();
    const ia = await resumirIA(`Redactas ofertas de empleo claras y honestas en español para ${E.marca} (cerrajería y estructuras metálicas en Menorca). Sin requisitos de edad, sexo, nacionalidad ni nada discriminatorio. Devuelve SOLO JSON: {"texto": oferta de 120 a 200 palabras con el puesto, qué hará, requisitos, qué ofrecemos (sin inventar salario) y cómo apuntarse con el enlace {{enlace}}}`,
      `Puesto: ${p.nombre}\n${p.descripcion || ''}\nRequisitos: ${(p.requisitos || []).map((r) => r.texto).join('; ')}\nZona: ${p.zona || 'Menorca'}\nJornada: ${p.jornada || ''}\nIncorporación: ${p.incorporacion || ''}`);
    const texto = ia?.texto || `${E.marca} busca ${p.nombre}${p.zona ? ` en ${p.zona}` : ''}.\n\n${p.descripcion || ''}\n\nRequisitos:\n${(p.requisitos || []).map((r) => `- ${r.texto}`).join('\n')}\n${p.jornada ? `\nJornada: ${p.jornada}` : ''}${p.incorporacion ? `\nIncorporación: ${p.incorporacion}` : ''}\n\nApúntate aquí (5 minutos): {{enlace}}`;
    await query('UPDATE rrhh_puestos SET texto_oferta = $2 WHERE id = $1', [p.id, texto]);
    res.json({ texto });
  }));
  app.get('/api/rrhh/candidatos', P, R, asyncH(async (req, res) => {
    const pid = Number(req.query.puesto_id) || null;
    const { rows } = await query(`SELECT c.id, c.puesto_id, c.nombre, c.telefono, c.email, c.localidad, c.estado, c.puntuacion, c.resumen, c.origen, c.creado, c.bolsa, c.cita, c.cv_archivo_id, c.recurso_id, p.nombre AS puesto
      FROM rrhh_candidatos c LEFT JOIN rrhh_puestos p ON p.id = c.puesto_id WHERE ($1::int IS NULL OR c.puesto_id = $1) ORDER BY c.creado DESC LIMIT 300`, [pid]);
    res.json({ candidatos: rows, estados: ESTADOS_CAND });
  }));
  app.get('/api/rrhh/candidatos/:id(\\d+)', P, R, asyncH(async (req, res) => {
    const { rows: [c] } = await query(`SELECT c.*, p.nombre AS puesto, p.requisitos FROM rrhh_candidatos c LEFT JOIN rrhh_puestos p ON p.id = c.puesto_id WHERE c.id = $1`, [Number(req.params.id)]);
    if (!c) throw fallo(404, 'Candidato no encontrado');
    await require('./rrhh-voz').preparar();
    const { rows: [e] } = await query(`SELECT preguntas, respuestas, estado, hecha_en, modo, conversacion, audio_archivo_id, segundos, sesiones FROM rrhh_entrevistas WHERE candidato_id = $1 ORDER BY id DESC LIMIT 1`, [c.id]);
    delete c.token;
    const { rows: audios } = await query(`SELECT id, bytes, creado FROM archivos WHERE ref_tipo = 'rrhh_candidato' AND ref_id = $1 AND tipo LIKE 'audio/%' ORDER BY id`, [c.id]);
    res.json({ ...c, entrevista: e || null, audios });
  }));
  // alta a mano (por teléfono, en persona o por correo): queda con su enlace para la entrevista
  app.post('/api/rrhh/candidatos', P, R, asyncH(async (req, res) => {
    const b = req.body || {}; const n = txt(b.nombre, 120); const pid = Number(b.puesto_id);
    if (!n || !pid) throw fallo(400, 'Pon el nombre y el puesto');
    const { rows: [p] } = await query('SELECT * FROM rrhh_puestos WHERE id = $1', [pid]);
    if (!p) throw fallo(404, 'Puesto no encontrado');
    const aj = await ajustes(); const t = token();
    const { rows: [c] } = await query(`INSERT INTO rrhh_candidatos (puesto_id, nombre, telefono, email, origen, token, borrar_en, notas) VALUES ($1,$2,$3,$4,'manual',$5,$6,$7) RETURNING id`,
      [pid, n, txt(b.telefono, 30), txt(b.email, 120), t, masMeses(hoyMadrid(), aj.retencion_meses), txt(b.notas, 1000)]);
    await query(`INSERT INTO rrhh_entrevistas (candidato_id, tipo, preguntas) VALUES ($1, 'candidato', $2)`, [c.id, JSON.stringify(preguntasCandidato(p))]);
    res.json({ id: c.id, enlace: `/empleo.html?c=${t}` });
  }));
  app.put('/api/rrhh/candidatos/:id(\\d+)', P, R, asyncH(async (req, res) => {
    const b = req.body || {};
    const { rows: [c] } = await query(`UPDATE rrhh_candidatos SET estado = COALESCE($2, estado), cita = CASE WHEN $3::boolean THEN $4 ELSE cita END, notas = CASE WHEN $5::boolean THEN $6 ELSE notas END, bolsa = COALESCE($7, bolsa) WHERE id = $1 RETURNING *`,
      [Number(req.params.id), ESTADOS_CAND[b.estado] ? b.estado : null, 'cita' in b, txt(b.cita, 200), 'notas' in b, txt(b.notas, 2000), typeof b.bolsa === 'boolean' ? b.bolsa : null]);
    if (!c) throw fallo(404, 'Candidato no encontrado');
    res.json({ ok: true });
  }));
  // la grabación de la entrevista de voz (con Range, para poder adelantar y para Safari)
  app.get('/api/rrhh/candidatos/:id(\\d+)/audio/:aid(\\d+)', P, R, asyncH(async (req, res) => {
    const { rows: [a] } = await query(`SELECT tipo, datos FROM archivos WHERE id = $1 AND ref_tipo = 'rrhh_candidato' AND ref_id = $2`, [Number(req.params.aid), Number(req.params.id)]);
    if (!a?.datos) throw fallo(404, 'Grabación no encontrada');
    const total = a.datos.length; const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
    res.set({ 'Content-Type': a.tipo, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=3600' });
    if (!m) return res.set('Content-Length', String(total)).send(a.datos);
    const ini = m[1] ? Number(m[1]) : Math.max(0, total - Number(m[2])); const fin = m[1] && m[2] ? Math.min(Number(m[2]), total - 1) : total - 1;
    if (ini >= total || ini > fin) return res.status(416).set('Content-Range', `bytes */${total}`).end();
    res.status(206).set({ 'Content-Range': `bytes ${ini}-${fin}/${total}`, 'Content-Length': String(fin - ini + 1) }).send(a.datos.subarray(ini, fin + 1));
  }));
  app.post('/api/rrhh/candidatos/:id(\\d+)/evaluar', P, R, asyncH(async (req, res) => { await evaluarCandidato(Number(req.params.id)); res.json({ ok: true }); }));
  app.get('/api/rrhh/candidatos/:id(\\d+)/enlace', P, R, asyncH(async (req, res) => {
    const { rows: [c] } = await query('SELECT token FROM rrhh_candidatos WHERE id = $1', [Number(req.params.id)]);
    if (!c) throw fallo(404, 'Candidato no encontrado');
    res.json({ enlace: `/empleo.html?c=${c.token}` });
  }));
  app.delete('/api/rrhh/candidatos/:id(\\d+)', P, R, asyncH(async (req, res) => {
    await query(`DELETE FROM archivos WHERE ref_tipo = 'rrhh_candidato' AND ref_id = $1`, [Number(req.params.id)]);
    await query('DELETE FROM rrhh_candidatos WHERE id = $1', [Number(req.params.id)]); res.json({ ok: true });
  }));
  // contratar: crea la ficha del operario con lo que se sabe y empieza su incorporación
  app.post('/api/rrhh/candidatos/:id(\\d+)/contratar', P, R, asyncH(async (req, res) => {
    const { rows: [c] } = await query(`SELECT c.*, p.nombre AS puesto FROM rrhh_candidatos c LEFT JOIN rrhh_puestos p ON p.id = c.puesto_id WHERE c.id = $1`, [Number(req.params.id)]);
    if (!c) throw fallo(404, 'Candidato no encontrado');
    if (c.recurso_id) return res.json({ recurso_id: c.recurso_id });
    const alta = FECHA.test(req.body?.alta || '') ? req.body.alta : hoyMadrid();
    const { rows: [r] } = await query(`INSERT INTO recursos (tipo, nombre, categoria, telefono, email, activo, vinculo) VALUES ('operario', $1, $2, $3, $4, TRUE, 'plantilla') RETURNING id`, [c.nombre, c.puesto, c.telefono, c.email]);
    await query(`INSERT INTO personal (recurso_id, estado, alta, puesto, contrato, actualizado_por) VALUES ($1, 'incorporacion', $2, $3, $4, $5)`, [r.id, alta, c.puesto, txt(req.body?.contrato, 40), req.usuario.id]);
    await query(`INSERT INTO personal_eventos (recurso_id, tipo, texto, por, fecha) VALUES ($1, 'alta', $2, $3, $4)`, [r.id, `Contratado como ${c.puesto || 'operario'} (candidato por ${c.origen === 'enlace' ? 'la oferta' : 'alta manual'}${c.puntuacion != null ? `, entrevista ${c.puntuacion}/10` : ''})`, req.usuario.id, alta]);
    await query(`UPDATE rrhh_candidatos SET estado = 'contratado', recurso_id = $2, borrar_en = NULL WHERE id = $1`, [c.id, r.id]);
    if (c.cv_archivo_id) await query(`UPDATE archivos SET ref_tipo = 'rrhh_cv', ref_id = $2 WHERE id = $1`, [c.cv_archivo_id, r.id]).catch(() => {});
    await abrirProceso(r.id, 'incorporacion', req.usuario.id);
    res.json({ recurso_id: r.id });
  }));

  /* ---- gestoría ---- */
  app.get('/api/rrhh/personas/:id(\\d+)/gestoria.pdf', P, R, asyncH(async (req, res) => {
    const tipo = ['alta', 'baja', 'variacion'].includes(req.query.tipo) ? req.query.tipo : 'alta';
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="hoja-${tipo}-${req.params.id}.pdf"` }).send(await hojaGestoria(Number(req.params.id), tipo));
  }));
  app.post('/api/rrhh/personas/:id(\\d+)/gestoria', P, R, asyncH(async (req, res) => {
    const aj = await ajustes(); const para = txt(req.body?.para, 200) || aj.gestoria_email;
    if (!para || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(para)) throw fallo(400, 'Pon el correo de la gestoría (Personas › Ajustes)');
    const tipo = ['alta', 'baja', 'variacion'].includes(req.body?.tipo) ? req.body.tipo : 'alta';
    const p = await persona(Number(req.params.id));
    const pdf = await hojaGestoria(p.id, tipo);
    const { E } = await empresa();
    await require('./correo').enviarOFallar({ para, asunto: `${{ alta: 'Alta', baja: 'Baja', variacion: 'Variación de datos' }[tipo]} de trabajador: ${p.nombre} · ${E.marca}`,
      texto: `Hola,\n\nOs enviamos la hoja de ${tipo === 'variacion' ? 'variación de datos' : tipo} de ${p.nombre}.\n${txt(req.body?.mensaje, 2000) || ''}\n\nUn saludo,\n${req.usuario.nombre || E.marca}`,
      adjuntos: [{ nombre: `hoja-${tipo}-${p.nombre.replace(/\s+/g, '-')}.pdf`, datos: pdf, tipo: 'application/pdf' }] });
    await query(`INSERT INTO personal_eventos (recurso_id, tipo, texto, por) VALUES ($1, 'gestoria', $2, $3)`, [p.id, `Hoja de ${tipo} enviada a la gestoría (${para})`, req.usuario.id]);
    // marca el paso de la lista si está
    await query(`UPDATE rrhh_pasos s SET estado = 'hecho', hecho_en = now(), por = $3 FROM rrhh_procesos pr WHERE pr.id = s.proceso_id AND pr.recurso_id = $1 AND s.clave = $2 AND s.estado = 'pendiente'`, [p.id, tipo === 'baja' ? 'gestoria_baja' : 'gestoria_alta', req.usuario.id]);
    res.json({ ok: true });
  }));
  app.get('/api/rrhh/ajustes', P, R, asyncH(async (req, res) => res.json(await ajustes())));
  app.put('/api/rrhh/ajustes', P, R, asyncH(async (req, res) => {
    const a = await ajustes(); const b = req.body || {};
    if ('gestoria_email' in b) a.gestoria_email = txt(b.gestoria_email, 200) || '';
    if ('voz_nombre' in b) a.voz_nombre = txt(b.voz_nombre, 40) || 'Kore';
    if ('voz_modelo' in b) a.voz_modelo = txt(b.voz_modelo, 80) || '';
    if (b.retencion_meses != null) a.retencion_meses = Math.max(1, Math.min(48, Number(b.retencion_meses) || 12));
    if (b.seguimiento_meses != null) a.seguimiento_meses = [3, 6, 12].includes(Number(b.seguimiento_meses)) ? Number(b.seguimiento_meses) : 6;
    await query(`INSERT INTO ajustes (clave, valor) VALUES ('rrhh', $1) ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor`, [JSON.stringify(a)]);
    res.json(a);
  }));

  /* ---- lo mío (el operario en su móvil) ---- */
  const mio = (req) => { const r = req.usuario.recurso_id; if (!r) throw fallo(403, 'Tu usuario no es de un operario'); return r; };
  app.get('/api/rrhh/mio', P, asyncH(async (req, res) => {
    if (!req.usuario.recurso_id) return res.json({ firmas: [], comunicados: [], entrevistas: [], entregas: [], formacion: [] });
    const rid = req.usuario.recurso_id;
    const [f, c, e, en, fo, fi] = await Promise.all([
      query(`SELECT id, titulo, enviado_en FROM rrhh_firmas WHERE recurso_id = $1 AND estado = 'pendiente' ORDER BY enviado_en`, [rid]),
      query(`SELECT c.id, c.titulo, c.texto, c.requiere, c.archivo_id, c.creado, d.leido_en, d.firmado_en FROM rrhh_comunicado_dest d JOIN rrhh_comunicados c ON c.id = d.comunicado_id
        WHERE d.recurso_id = $1 AND NOT c.archivado AND ((c.requiere = 'firmar' AND d.firmado_en IS NULL) OR (c.requiere = 'leer' AND d.leido_en IS NULL)) ORDER BY c.creado`, [rid]),
      query(`SELECT id, tipo, preguntas FROM rrhh_entrevistas WHERE recurso_id = $1 AND estado IN ('pendiente','en_curso') AND (programada IS NULL OR programada <= CURRENT_DATE) ORDER BY id`, [rid]),
      query(`SELECT tipo, fecha, lineas, devuelto_en FROM rrhh_entregas WHERE recurso_id = $1 ORDER BY fecha DESC LIMIT 20`, [rid]),
      query(`SELECT curso, horas, fecha, caduca FROM rrhh_formacion WHERE recurso_id = $1 ORDER BY fecha DESC NULLS LAST LIMIT 30`, [rid]),
      query(`SELECT id, titulo, firmado_en, pdf_archivo_id FROM rrhh_firmas WHERE recurso_id = $1 AND estado = 'firmado' ORDER BY firmado_en DESC LIMIT 30`, [rid]),
    ]);
    res.json({ firmas: f.rows, comunicados: c.rows, entrevistas: e.rows.map((x) => ({ ...x, tipo_txt: TIPO_ENT[x.tipo] || x.tipo })), entregas: en.rows, formacion: fo.rows, firmados: fi.rows });
  }));
  app.get('/api/rrhh/mio/firmas/:id(\\d+)', P, asyncH(async (req, res) => {
    const rid = mio(req);
    const { rows: [f] } = await query(`SELECT id, titulo, cuerpo, estado FROM rrhh_firmas WHERE id = $1 AND recurso_id = $2`, [Number(req.params.id), rid]);
    if (!f) throw fallo(404, 'Documento no encontrado');
    query('UPDATE rrhh_firmas SET abierto_en = COALESCE(abierto_en, now()) WHERE id = $1', [f.id]).catch(() => {});
    res.json(f);
  }));
  app.post('/api/rrhh/mio/firmas/:id(\\d+)/firmar', P, asyncH(async (req, res) => {
    if (!req.body?.leido) throw fallo(400, 'Marca que lo has leído');
    res.json(await firmar({ firmaId: Number(req.params.id), recursoId: mio(req), firmaDataUrl: req.body?.firma, dispositivo: req.headers['user-agent'], ip: req.ip, usuarioId: req.usuario.id }));
  }));
  // un PDF firmado mío (o de quien lleva RRHH)
  app.get('/api/rrhh/firmas/:id(\\d+)/pdf', P, asyncH(async (req, res) => {
    const { rows: [f] } = await query('SELECT recurso_id, pdf_archivo_id, titulo FROM rrhh_firmas WHERE id = $1', [Number(req.params.id)]);
    if (!f?.pdf_archivo_id) throw fallo(404, 'Aún no está firmado');
    if (f.recurso_id !== req.usuario.recurso_id && !['rrhh', 'documentos', 'usuarios'].some((k) => auth.tiene(req.usuario, k))) throw fallo(403, 'No es tuyo');
    const a = await require('./archivos').leer(f.pdf_archivo_id);
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="firmado-${f.id}.pdf"` }).send(a.datos);
  }));
  app.post('/api/rrhh/mio/comunicados/:id(\\d+)', P, asyncH(async (req, res) => {
    const rid = mio(req); const cid = Number(req.params.id);
    const { rows: [c] } = await query(`SELECT c.requiere FROM rrhh_comunicados c JOIN rrhh_comunicado_dest d ON d.comunicado_id = c.id WHERE c.id = $1 AND d.recurso_id = $2`, [cid, rid]);
    if (!c) throw fallo(404, 'Comunicado no encontrado');
    let firmaArch = null;
    if (c.requiere === 'firmar') {
      const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(req.body?.firma || ''));
      if (!m) throw fallo(400, 'Falta tu firma');
      const png = Buffer.from(m[1], 'base64');
      if (png.length < 300 || png.length > 400000) throw fallo(400, 'La firma no es válida');
      const { rows: [a] } = await query(`INSERT INTO archivos (tipo, bytes, nombre, datos, creado_por, ref_tipo, ref_id) VALUES ('image/png',$1,'firma.png',$2,$3,'rrhh_comunicado',$4) RETURNING id`, [png.length, png, req.usuario.id, cid]);
      firmaArch = a.id;
    }
    await query(`UPDATE rrhh_comunicado_dest SET abierto_en = COALESCE(abierto_en, now()), leido_en = COALESCE(leido_en, now()), firmado_en = CASE WHEN $3::int IS NOT NULL THEN now() ELSE firmado_en END,
      firma_archivo_id = COALESCE($3, firma_archivo_id), dispositivo = $4 WHERE comunicado_id = $1 AND recurso_id = $2`, [cid, rid, firmaArch, String(req.headers['user-agent'] || '').slice(0, 300)]);
    res.json({ ok: true });
  }));
  app.get('/api/rrhh/mio/comunicados/:id(\\d+)/adjunto', P, asyncH(async (req, res) => {
    const { rows: [c] } = await query(`SELECT c.archivo_id FROM rrhh_comunicados c JOIN rrhh_comunicado_dest d ON d.comunicado_id = c.id WHERE c.id = $1 AND (d.recurso_id = $2 OR $3::boolean)`, [Number(req.params.id), req.usuario.recurso_id || 0, esRrhh(req.usuario)]);
    if (!c?.archivo_id) throw fallo(404, 'Sin adjunto');
    const a = await require('./archivos').leer(c.archivo_id);
    res.set({ 'Content-Type': a.tipo, 'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(a.nombre || 'adjunto')}` }).send(a.datos);
  }));
  app.get('/api/rrhh/mio/comunicados/:id(\\d+)/abierto', P, asyncH(async (req, res) => {
    await query('UPDATE rrhh_comunicado_dest SET abierto_en = COALESCE(abierto_en, now()) WHERE comunicado_id = $1 AND recurso_id = $2', [Number(req.params.id), req.usuario.recurso_id || 0]);
    res.json({ ok: true });
  }));
  app.post('/api/rrhh/mio/entrevistas/:id(\\d+)', P, asyncH(async (req, res) => res.json(await responderEntrevista({ id: Number(req.params.id), recursoId: mio(req), respuestas: req.body?.respuestas }))));
}

module.exports = { montar, montarPublico, preparar, abrirProceso, incidencias, PLANTILLAS, ajustes, evaluarCandidato, programarEntrevista, preguntasCandidato };
