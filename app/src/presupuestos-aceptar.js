/* Aceptación del presupuesto por el cliente, con su firma, por un enlace (sin cuenta).
   · «🔗 Enlace de aceptación» (o al enviar el presupuesto por correo) CONGELA lo que se envía: el PDF del cliente tal cual
     (con sus cláusulas), su huella SHA-256 y un resumen (importes, partidas, cláusulas). El cliente ve y acepta eso, aunque
     después se cambie el presupuesto; para que vea lo nuevo se vuelve a enviar (se congela otra vez, mismo enlace).
   · El enlace es /aceptar.html?t=<id>.<firma>: HMAC con la clave del servidor sobre `presupuestos.acept_nonce`. «Nuevo
     enlace» cambia el número y anula el anterior.
   · Firma electrónica simple: nombre, DNI/NIF, cargo, correo → código de 6 cifras a ese correo (30 min, 5 intentos) →
     casilla «acepto el presupuesto y sus cláusulas» + firma dibujada → aceptado. Se guardan la firma, la IP, el navegador,
     la huella del PDF, las cláusulas y los importes (`presupuesto_aceptaciones`). El cliente recibe por correo el
     certificado de aceptación. También puede rechazarlo con un motivo.
   · El presupuesto pasa a aceptado (o rechazado), evento y aviso `presupuesto_aceptado` a Comercial y Operaciones. */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');
const { query } = require('./db');
const auth = require('./auth');
const correo = require('./correo');
const notif = require('./notificaciones');

const DIR = process.env.ARCHIVOS_DIR || path.join(__dirname, '..', 'datos-archivos');
const fallo = (s, m) => Object.assign(new Error(m), { status: s });
const texto = (v, n) => (v == null ? null : String(v).trim().slice(0, n) || null);
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const r2 = (x) => Math.round((Number(x) || 0) * 100) / 100;
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

function baseUrl(req) {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/+$/, '');
  return req ? `${req.protocol}://${req.get('host')}` : '';
}
const firma = (id, nonce) => correo.firmar(`presupuesto:${id}:${nonce}`);
const urlDe = (id, nonce, req) => `${baseUrl(req)}/aceptar.html?t=${id}.${firma(id, nonce)}`;
/* Presupuestos v2 (p2_presupuestos): el mismo enlace, la misma firma electrónica y el mismo certificado. El token
   lleva «p2-» delante y la firma, otro prefijo. Lo que cambia es la tabla y dónde se apunta lo que pasa. */
const firma2 = (id, nonce) => correo.firmar(`presupuesto2:${id}:${nonce}`);
const urlDe2 = (id, nonce, req) => `${baseUrl(req)}/aceptar.html?t=p2-${id}.${firma2(id, nonce)}`;
const T = (p) => (p.v2 ? { tabla: 'p2_presupuestos', col: 'p2_presupuesto_id', cambiado: 'actualizado', rechazado: 'perdido', url: `/presupuestos2.html?p=${p.id}` }
  : { tabla: 'presupuestos', col: 'presupuesto_id', cambiado: 'cambiado', rechazado: 'rechazado', url: `/presupuestos.html?id=${p.id}` });

async function pdfBuffer(doc) { const t = []; for await (const x of doc) t.push(x); return Buffer.concat(t); }

// Congela lo que ve el cliente y devuelve el enlace
async function congelar(id, req, { nuevo = false } = {}) {
  const P = require('./presupuestos');
  const p = await P.cargar(id);
  if (!p) throw fallo(404, 'Presupuesto no encontrado');
  if (['aceptado', 'anulado'].includes(p.estado)) throw fallo(409, p.estado === 'aceptado' ? 'Ya está aceptado' : 'Está anulado');
  if (!p.capitulos.some((c) => c.partidas.length)) throw fallo(400, 'El presupuesto no tiene partidas');
  const aj = await require('./compras').ajustes();
  const buf = await pdfBuffer(await P.pdfDe(p, false));
  const carpeta = path.join('presupuestos', 'aceptacion', new Date().toISOString().slice(0, 7));
  fs.mkdirSync(path.join(DIR, carpeta), { recursive: true });
  const rel = path.join(carpeta, `${p.codigo}-${Date.now()}.pdf`);
  fs.writeFileSync(path.join(DIR, rel), buf);
  const E = aj.empresa || {};
  const hoy = new Date();
  const datos = {
    codigo: p.codigo, titulo: p.titulo, cliente: p.cliente, cliente_cif: p.cliente_cif, obra: [p.obra, p.obra_direccion].filter(Boolean).join(', '), alcance: p.alcance,
    base: r2(p.venta), iva: r2(p.iva ?? p.venta * 0.21), total: r2(p.total ?? p.venta * 1.21), fecha: hoy.toISOString().slice(0, 10), validez_dias: p.validez_dias || 30,
    vence: new Date(hoy.getTime() + (p.validez_dias || 30) * 86400000).toISOString().slice(0, 10), plazo: p.plazo, forma_pago: p.forma_pago,
    partidas: p.capitulos.flatMap((c) => c.partidas.map((pa) => ({ codigo: pa.codigo, nombre: pa.nombre, medicion: pa.medicion, unidad: pa.unidad, importe: r2(pa.venta), opcion: pa.opcion?.nombre || null }))),
    // opciones: el cliente elige una alternativa y los suplementos que quiera, y eso es lo que acepta
    opciones: (p.opciones || []).filter((o) => o.partidas?.length).map((o) => ({ id: o.id, nombre: o.nombre, descripcion: o.descripcion, suplemento: o.suplemento, recomendada: o.recomendada, importe: r2(o.venta) })),
    combinaciones: (p.combinaciones || []).map((c) => ({ opcion_id: c.opcion_id, opcion: c.opcion, suplementos: c.suplementos, recomendada: c.recomendada, base: r2(c.base), iva: r2(c.iva), total: r2(c.total) })),
    iva_pct: p.iva_pct, iva_txt: p.iva_txt, iva_regimen: p.iva_regimen,
    dto: p.dto_general ? r2(p.dto_general) : null,
    clausulas: await require('./presupuestos-clausulas').paraCliente(p, aj),
    empresa: (() => { const M = require('./presupuestos-pdf').util.empresa(aj, p.marca);
      return { nombre: M.marca, razon: E.razon_social, cif: E.cif, telefono: E.telefono || E.movil, email: M.email, web: M.web }; })(),
  };
  const n = crypto.randomBytes(18).toString('base64url');
  const { rows: [r] } = await query(
    `UPDATE presupuestos SET acept_nonce = ${nuevo ? '$2' : 'COALESCE(acept_nonce, $2)'}, acept_pdf = $3, acept_sha = $4, acept_datos = $5, acept_en = now()
      WHERE id = $1 RETURNING acept_nonce`, [id, n, rel, sha(buf), JSON.stringify(datos)]);
  return urlDe(id, r.acept_nonce, req);
}

// Token → presupuesto (o 404 igual para todo lo que no cuadre)
async function porToken(t) {
  const m = /^(p2-)?(\d{1,9})\.([A-Za-z0-9_-]{32})$/.exec(String(t || ''));
  const noVale = fallo(404, 'Este enlace no es válido o ya no está activo. Pídanos uno nuevo respondiendo a nuestro correo.');
  if (!m) throw noVale;
  const v2 = !!m[1]; const id = Number(m[2]);
  const { rows: [p] } = await query(`SELECT id, codigo, estado, acept_nonce, acept_pdf, acept_sha, acept_datos, acept_en, acept_visto_en${v2 ? '' : ', creado_por'} FROM ${v2 ? 'p2_presupuestos' : 'presupuestos'} WHERE id = $1`, [id]);
  if (!p || !p.acept_nonce || !p.acept_datos) throw noVale;
  p.v2 = v2;
  const a = Buffer.from((v2 ? firma2 : firma)(id, p.acept_nonce)); const b = Buffer.from(m[3]);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw noVale;
  return p;
}
/* Qué combinación de opciones ha elegido el cliente. Tiene que ser UNA de las que se le enseñaron:
   así no puede llegar un total que nunca estuvo en el documento que firmó. */
function combinacionElegida(d, b) {
  const combis = Array.isArray(d.combinaciones) ? d.combinaciones : [];
  const base = { opcion_id: null, opcion: null, suplementos: [], base: r2(d.base), iva: r2(d.iva), total: r2(d.total) };
  if (!combis.length) return base;
  const oid = Number(b.opcion_id) || null;
  const sups = (Array.isArray(b.suplementos) ? b.suplementos : []).map(Number).filter(Number.isInteger);
  const igual = (c) => (c.opcion_id || null) === oid
    && c.suplementos.length === sups.length && c.suplementos.every((x) => sups.includes(x.id));
  const c2 = combis.find(igual);
  if (!c2) {
    if (b.opcion_id !== undefined || b.suplementos !== undefined) throw fallo(400, 'Esa combinación de opciones no es una de las del presupuesto. Vuelva a cargar la página y elija de nuevo.');
    const rec = combis.find((x) => x.recomendada && !x.suplementos.length) || combis[0];
    return { ...base, ...rec, suplementos: rec.suplementos || [] };
  }
  return { opcion_id: c2.opcion_id || null, opcion: c2.opcion || null, suplementos: c2.suplementos || [], base: r2(c2.base), iva: r2(c2.iva), total: r2(c2.total) };
}

const vencido = (p) => p.acept_datos?.vence && new Date().toISOString().slice(0, 10) > p.acept_datos.vence;
// la respuesta del cliente a lo último que se le envió (si se le vuelve a enviar, puede volver a responder)
async function decidida(pid, desde = null, col = 'presupuesto_id') {
  const { rows: [a] } = await query(`SELECT id, estado, nombre, dni, cargo, email, motivo, decidido_en, pdf_sha, importes FROM presupuesto_aceptaciones
      WHERE ${col} = $1 AND estado IN ('aceptado', 'rechazado') AND ($2::timestamptz IS NULL OR decidido_en >= $2) ORDER BY id DESC LIMIT 1`, [pid, desde]);
  return a || null;
}
async function evento(pid, txt, v2 = false) {
  if (v2) await query(`INSERT INTO p2_historial (presupuesto_id, accion, detalle) VALUES ($1, 'cliente', $2)`, [pid, String(txt).slice(0, 500)]);
  else await query(`INSERT INTO presupuesto_eventos (presupuesto_id, clase, texto) VALUES ($1, 'aceptacion', $2)`, [pid, txt]);
}
const avisar = (p, titulo, cuerpo) => notif.avisarLuego(notif.conPermiso('presupuestos', 'componer'), 'presupuesto_aceptado', { titulo, cuerpo, url: T(p).url, tag: `pz-acept-${p.v2 ? 'v2-' : ''}${p.id}` });
// la IP real la da Express (trust proxy): la cabecera X-Forwarded-For la puede escribir cualquiera (auditoría 19/12/2026, H-13)
const ip = (req) => String(req.ip || req.socket?.remoteAddress || '').slice(0, 60);

/* ---------- certificado de aceptación (PDF) ---------- */
async function certificado(aid) {
  const { rows: [a] } = await query(`SELECT a.*, COALESCE(p.codigo, q.codigo) AS codigo, COALESCE(p.titulo, q.titulo) AS titulo, COALESCE(p.acept_datos, q.acept_datos) AS acept_datos,
      COALESCE(p.marca, q.marca) AS marca FROM presupuesto_aceptaciones a LEFT JOIN presupuestos p ON p.id = a.presupuesto_id LEFT JOIN p2_presupuestos q ON q.id = a.p2_presupuesto_id
      WHERE a.id = $1 AND a.estado = 'aceptado'`, [aid]);
  if (!a) throw fallo(404, 'No hay aceptación');
  const U = require('./presupuestos-pdf').util; const L = U.latin;
  const aj = await require('./compras').ajustes(); const E = U.empresa(aj, a.marca);
  const d = a.acept_datos || {}; const imp = a.importes || {};
  const doc = new PDFDocument({ size: 'A4', margins: { top: 28, bottom: 34, left: 40, right: 40 }, bufferPages: true, info: { Title: `Aceptación ${a.codigo}`, Author: E.marca } });
  const x0 = 40; const W = doc.page.width - 80; const fin = () => doc.page.height - 44;
  let y = U.cabecera(doc, E, x0, W);
  const sitio = (h) => { if (y + h > fin()) { doc.addPage(); y = 34; } };
  doc.font('Helvetica-Bold').fontSize(13).fillColor(U.C.osc).text(L(`ACEPTACIÓN DEL PRESUPUESTO ${a.codigo}`), x0, y, { width: W }); y = doc.y + 2;
  doc.font('Helvetica').fontSize(9).fillColor(U.C.gris).text(L(a.titulo || ''), x0, y, { width: W }); y = doc.y + 10;
  const fila = (k, v) => { sitio(16); const h = U.alto(doc, v, W - 150, 8.5); doc.font('Helvetica-Bold').fontSize(8.5).fillColor(U.C.osc).text(L(k), x0, y, { width: 145 }); doc.font('Helvetica').fillColor(U.C.texto).text(L(v), x0 + 150, y, { width: W - 150 }); y += Math.max(h, 12) + 3; };
  const fh = (x) => (x ? new Date(x).toLocaleString('es-ES', { timeZone: 'Europe/Madrid' }) : '—');
  fila('Cliente', [d.cliente, d.cliente_cif && `CIF ${d.cliente_cif}`].filter(Boolean).join(' · ') || '—');
  if (d.obra) fila('Obra', d.obra);
  const quePidio = [imp.opcion, ...((imp.suplementos || []).map((x) => `+ ${x.nombre}`))].filter(Boolean).join(' ');
  if (quePidio) fila('Opción elegida', quePidio);
  fila('Importe', `${U.eur(imp.base ?? d.base)} + IVA ${U.eur(imp.iva ?? d.iva)} = ${U.eur(imp.total ?? d.total)}`);
  fila('Presupuesto enviado', `${U.fechaLarga(new Date(`${d.fecha}T12:00:00`))} · válido hasta el ${new Date(`${d.vence}T12:00:00`).toLocaleDateString('es-ES')}`);
  y += 6;
  doc.rect(x0, y, W, 0.8).fill(U.C.linea); y += 8;
  fila('Firmado por', [a.nombre, a.dni && `DNI/NIF ${a.dni}`, a.cargo].filter(Boolean).join(' · '));
  fila('Correo verificado', `${a.email} (código enviado ${fh(a.codigo_en)}, verificado ${fh(a.verificado_en)})`);
  fila('Fecha de aceptación', fh(a.decidido_en));
  fila('Desde', `IP ${a.ip || '—'} · ${a.ua || '—'}`);
  fila('Documento aceptado', `PDF del presupuesto ${a.codigo}, huella SHA-256:\n${a.pdf_sha}`);
  y += 8;
  sitio(40);
  doc.font('Helvetica-Bold').fontSize(9.5).fillColor(U.C.osc).text('CLÁUSULAS ACEPTADAS', x0, y, { width: W }); y = doc.y + 6;
  for (const c of a.clausulas || []) {
    const h = U.alto(doc, c.texto, W - 14, 8) + 14;
    sitio(h);
    doc.font('Helvetica-Bold').fontSize(8.5).fillColor(U.C.osc).text(L(`${c.n}. ${c.titulo}`), x0, y, { width: W }); y = doc.y + 1;
    y += U.rico(doc, c.texto, x0 + 10, y, W - 14, { size: 8 }) + 5;
  }
  sitio(150);
  y += 8;
  doc.roundedRect(x0, y, W, 130, 4).strokeColor(U.C.borde).stroke();
  doc.font('Helvetica').fontSize(8.5).fillColor(U.C.texto).text(L(`${a.nombre} acepta el presupuesto ${a.codigo} y sus cláusulas, y lo firma electrónicamente:`), x0 + 10, y + 8, { width: W - 20 });
  try { if (a.firma_ruta) doc.image(path.join(DIR, a.firma_ruta), x0 + 14, y + 26, { fit: [W * 0.5, 90] }); } catch { /* sin imagen */ }
  doc.font('Helvetica').fontSize(7.5).fillColor(U.C.gris).text(L(`Firma electrónica simple: identidad declarada por el firmante y correo verificado con un código de un solo uso.`), x0 + W * 0.55, y + 60, { width: W * 0.42 });
  U.pies(doc, E, x0, W, `${a.codigo} · aceptación`, false);
  doc.end();
  return { buf: await pdfBuffer(doc), nombre: `${a.codigo}-aceptacion.pdf` };
}

function montar(app, asyncH) {
  const ver = auth.permiso('presupuestos', 'costes');

  /* ---------- oficina ---------- */
  app.get('/api/presupuestos/:id/aceptacion', ver, asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const { rows: [p] } = await query('SELECT id, estado, acept_nonce, acept_en, acept_visto_en, cambiado, acept_datos FROM presupuestos WHERE id = $1', [id]);
    if (!p) throw fallo(404, 'Presupuesto no encontrado');
    const { rows: hist } = await query(`SELECT id, estado, nombre, dni, cargo, email, motivo, codigo_en, verificado_en, decidido_en, ip FROM presupuesto_aceptaciones WHERE presupuesto_id = $1 ORDER BY id DESC LIMIT 20`, [id]);
    res.json({
      enlace: p.acept_nonce && p.acept_datos ? urlDe(id, p.acept_nonce, req) : null, congelado_en: p.acept_en, visto_en: p.acept_visto_en,
      cambiado_despues: !!(p.acept_en && p.cambiado && new Date(p.cambiado) > new Date(p.acept_en)), vence: p.acept_datos?.vence || null, total: p.acept_datos?.total ?? null,
      decision: hist.find((h) => ['aceptado', 'rechazado'].includes(h.estado) && (!p.acept_en || new Date(h.decidido_en) >= new Date(p.acept_en))) || null, historial: hist,
    });
  }));
  app.post('/api/presupuestos/:id/enlace-aceptacion', ver, asyncH(async (req, res) => {
    const url = await congelar(Number(req.params.id), req, { nuevo: !!req.body?.nuevo });
    await evento(Number(req.params.id), `🔗 Enlace de aceptación ${req.body?.nuevo ? 'nuevo' : 'actualizado'} por ${req.usuario.nombre}`);
    res.json({ enlace: url });
  }));
  app.get('/api/presupuestos/:id/aceptacion/:aid/pdf', ver, asyncH(async (req, res) => {
    const { rows: [a] } = await query('SELECT id FROM presupuesto_aceptaciones WHERE id = $1 AND presupuesto_id = $2', [Number(req.params.aid), Number(req.params.id)]);
    if (!a) throw fallo(404, 'No hay aceptación');
    const { buf, nombre } = await certificado(a.id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${req.query.descargar ? 'attachment' : 'inline'}; filename="${nombre}"`);
    res.end(buf);
  }));
  app.get('/api/presupuestos/:id/aceptacion/pdf-enviado', ver, asyncH(async (req, res) => {
    const { rows: [p] } = await query('SELECT codigo, acept_pdf FROM presupuestos WHERE id = $1', [Number(req.params.id)]);
    if (!p?.acept_pdf) throw fallo(404, 'Aún no se ha enviado');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${p.codigo}-enviado.pdf"`);
    res.end(fs.readFileSync(path.join(DIR, p.acept_pdf)));
  }));

}

/* ---------- público: el cliente (va antes de exigir sesión) ---------- */
function montarPublico(app, asyncH, express) {
  const json = express.json({ limit: '600kb' });
  app.get('/api/aceptar/:t', asyncH(async (req, res) => {
    const p = await porToken(req.params.t);
    if (!p.acept_visto_en) {
      await query(`UPDATE ${T(p).tabla} SET acept_visto_en = now() WHERE id = $1`, [p.id]);
      await evento(p.id, '👁 El cliente ha abierto el enlace de aceptación', p.v2);
    }
    const d = await decidida(p.id, p.acept_en, T(p).col);
    res.json({ ...p.acept_datos, estado: p.estado, vencido: vencido(p), huella: p.acept_sha,
      decision: d ? { estado: d.estado, nombre: d.nombre, fecha: d.decidido_en, motivo: d.motivo, importes: d.importes || null } : null });
  }));
  app.get('/api/aceptar/:t/pdf', asyncH(async (req, res) => {
    const p = await porToken(req.params.t);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${req.query.descargar ? 'attachment' : 'inline'}; filename="${p.codigo}.pdf"`);
    res.end(fs.readFileSync(path.join(DIR, p.acept_pdf)));
  }));
  const abierto = async (p) => {
    if (await decidida(p.id, p.acept_en, T(p).col) || ['aceptado', 'rechazado', 'anulado', 'perdido'].includes(p.estado)) throw fallo(409, 'Este presupuesto ya tiene respuesta. Si necesita cambiar algo, escríbanos.');
    if (vencido(p)) throw fallo(409, 'La validez de esta oferta ha caducado. Escríbanos y se la actualizamos.');
  };
  // 1) datos del firmante → código por correo
  app.post('/api/aceptar/:t/codigo', json, asyncH(async (req, res) => {
    const p = await porToken(req.params.t); await abierto(p);
    const b = req.body || {};
    const nombre = texto(b.nombre, 120); const dni = texto(b.dni, 20); const email = texto(b.email, 160)?.toLowerCase();
    if (!nombre || nombre.length < 4) throw fallo(400, 'Escriba su nombre y apellidos');
    if (!dni || !/^[A-Za-z0-9-]{6,15}$/.test(dni.replace(/\s/g, ''))) throw fallo(400, 'Escriba su DNI, NIE o NIF');
    if (!email || !EMAIL.test(email)) throw fallo(400, 'Escriba un correo válido');
    const { rows: [n] } = await query(`SELECT count(*)::int AS n FROM presupuesto_aceptaciones WHERE ${T(p).col} = $1 AND codigo_en > now() - interval '1 hour'`, [p.id]);
    if (n.n >= 5) throw fallo(429, 'Demasiados códigos en poco tiempo: espere un rato y vuelva a intentarlo');
    const codigo = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    const { rows: [a] } = await query(
      `INSERT INTO presupuesto_aceptaciones (${T(p).col}, nombre, dni, cargo, email, codigo_hash, codigo_en, ip, ua) VALUES ($1,$2,$3,$4,$5,$6,now(),$7,$8) RETURNING id`,
      [p.id, nombre, dni.replace(/\s/g, '').toUpperCase(), texto(b.cargo, 80), email, sha(`${p.id}:${codigo}:${p.acept_nonce}`), ip(req), texto(req.headers['user-agent'], 300)]);
    const emp = p.acept_datos.empresa?.nombre || 'nosotros';
    try {
      await correo.enviarDesde({ buzon: await require('./presupuestos-enviar').cuenta(), para: email, asunto: `Código para aceptar el presupuesto ${p.codigo}: ${codigo}`,
        texto: `Hola, ${nombre}:\n\nSu código para aceptar y firmar el presupuesto ${p.codigo} de ${emp} es:\n\n    ${codigo}\n\nCaduca en 30 minutos. Si no lo ha pedido usted, ignore este correo.\n\n${emp}` });
    } catch (e) {
      await query(`UPDATE presupuesto_aceptaciones SET estado = 'caducado' WHERE id = $1`, [a.id]);
      throw fallo(502, 'No hemos podido enviar el código. Inténtelo de nuevo en unos minutos o escríbanos.');
    }
    res.json({ ok: true, email: email.replace(/^(.).*(@.*)$/, '$1•••$2') });
  }));
  // 2) código + firma → aceptado
  app.post('/api/aceptar/:t/aceptar', json, asyncH(async (req, res) => {
    const p = await porToken(req.params.t); await abierto(p);
    const b = req.body || {};
    if (!b.acepto) throw fallo(400, 'Marque que acepta el presupuesto y sus cláusulas');
    const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(b.firma || ''));
    if (!m) throw fallo(400, 'Firme en el recuadro');
    const png = Buffer.from(m[1], 'base64');
    if (png.length < 300 || png.length > 400000) throw fallo(400, 'La firma no es válida: vuelva a firmar');
    const { rows: [a] } = await query(`SELECT * FROM presupuesto_aceptaciones WHERE ${T(p).col} = $1 AND estado = 'codigo' ORDER BY id DESC LIMIT 1`, [p.id]);
    if (!a || new Date(a.codigo_en) < new Date(Date.now() - 30 * 60000)) throw fallo(400, 'El código ha caducado: pida otro');
    if (a.intentos >= 5) throw fallo(429, 'Demasiados intentos: pida otro código');
    const cod = String(b.codigo || '').replace(/\D/g, '');
    const h = Buffer.from(sha(`${p.id}:${cod}:${p.acept_nonce}`)); const ok = Buffer.from(a.codigo_hash || '');
    if (h.length !== ok.length || !crypto.timingSafeEqual(h, ok)) {
      await query('UPDATE presupuesto_aceptaciones SET intentos = intentos + 1 WHERE id = $1', [a.id]);
      throw fallo(400, `El código no es correcto${a.intentos + 1 >= 5 ? '. Pida otro' : ''}`);
    }
    const rel = path.join('presupuestos', 'aceptacion', 'firmas', `${p.codigo}-${a.id}.png`);
    fs.mkdirSync(path.join(DIR, path.dirname(rel)), { recursive: true });
    fs.writeFileSync(path.join(DIR, rel), png);
    const d = p.acept_datos;
    const elegida = combinacionElegida(d, b);
    await query(`UPDATE presupuesto_aceptaciones SET estado = 'aceptado', verificado_en = now(), decidido_en = now(), firma_ruta = $2, pdf_sha = $3, pdf_ruta = $4,
        clausulas = $5, importes = $6, ip = $7, ua = $8, cargo = COALESCE($9, cargo) WHERE id = $1`,
    [a.id, rel, p.acept_sha, p.acept_pdf, JSON.stringify(d.clausulas || []),
      JSON.stringify({ base: elegida.base, iva: elegida.iva, total: elegida.total, opcion: elegida.opcion, suplementos: elegida.suplementos }),
      ip(req), texto(req.headers['user-agent'], 300), texto(b.cargo, 80)]);
    if (!p.v2 && (elegida.opcion_id || elegida.suplementos.length)) {
      await query('UPDATE presupuestos SET opcion_elegida_id = $2, suplementos_elegidos = $3 WHERE id = $1',
        [p.id, elegida.opcion_id, elegida.suplementos.map((x) => x.id)]);
    }
    await query(`UPDATE presupuesto_aceptaciones SET estado = 'caducado' WHERE ${T(p).col} = $1 AND estado = 'codigo'`, [p.id]);
    await query(`UPDATE ${T(p).tabla} SET estado = 'aceptado', decidido_en = now(), decision_nota = $2, ${T(p).cambiado} = now() WHERE id = $1`,
      [p.id, `Aceptado y firmado en línea por ${a.nombre} (${a.dni})`]);
    const quePidio = [elegida.opcion, ...elegida.suplementos.map((x) => `+ ${x.nombre}`)].filter(Boolean).join(' ');
    await evento(p.id, `✍ Aceptado y firmado por el cliente: ${a.nombre} (${a.dni}${a.cargo ? `, ${a.cargo}` : ''}) · correo verificado ${a.email}${quePidio ? ` · ha elegido: ${quePidio}` : ''}`, p.v2);
    avisar(p, `✍ ${p.codigo} aceptado por el cliente`, `${a.nombre} lo ha aceptado y firmado (${new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(elegida.base)} + IVA)${quePidio ? ` · ${quePidio}` : ''}`);
    // su copia: el certificado de aceptación
    certificado(a.id).then(({ buf, nombre }) => correo.enviarDesde({ buzon: null, para: a.email, asunto: `Presupuesto ${p.codigo} aceptado`,
      texto: `Hola, ${a.nombre}:\n\nGracias por aceptar el presupuesto ${p.codigo}. Le adjuntamos el justificante de la aceptación con las cláusulas aceptadas.\n\nEn breve nos pondremos en contacto con usted para organizar los trabajos.\n\n${d.empresa?.nombre || ''}`,
      adjuntos: [{ nombre, datos: buf, tipo: 'application/pdf' }] }).catch(() => {}))
      .catch((e) => console.error('Certificado de aceptación', e.message));
    res.json({ ok: true });
  }));
  app.post('/api/aceptar/:t/rechazar', json, asyncH(async (req, res) => {
    const p = await porToken(req.params.t); await abierto(p);
    const b = req.body || {};
    const motivo = texto(b.motivo, 1000); if (!motivo) throw fallo(400, 'Cuéntenos el motivo, nos ayuda a mejorar');
    const nombre = texto(b.nombre, 120);
    await query(`INSERT INTO presupuesto_aceptaciones (${T(p).col}, estado, nombre, email, motivo, ip, ua, decidido_en) VALUES ($1,'rechazado',$2,$3,$4,$5,$6,now())`,
      [p.id, nombre, texto(b.email, 160), motivo, ip(req), texto(req.headers['user-agent'], 300)]);
    await query(`UPDATE ${T(p).tabla} SET estado = '${T(p).rechazado}', decidido_en = now(), decision_nota = $2, ${T(p).cambiado} = now() WHERE id = $1`, [p.id, `Rechazado por el cliente${nombre ? ` (${nombre})` : ''}: ${motivo}`]);
    await evento(p.id, `✕ Rechazado por el cliente${nombre ? ` (${nombre})` : ''}: «${motivo}»`, p.v2);
    avisar(p, `✕ ${p.codigo} rechazado por el cliente`, motivo);
    res.json({ ok: true });
  }));
}

module.exports = { montar, montarPublico, congelar, certificado, urlDe2, decidida };
