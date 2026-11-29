/* Cláusulas de los presupuestos.
   · Biblioteca (`clausulas`): la edita quien tiene el permiso `clausulas` (Administración y Dirección). Cada cambio de
     título o texto sube la versión y guarda la anterior (`clausula_versiones`). «Por defecto» = entra sola en los
     presupuestos nuevos.
   · Cada presupuesto lleva su copia (`presupuesto_clausulas`): se puede cambiar el texto para ese cliente, quitar,
     ordenar, añadir otra de la biblioteca o una cláusula especial escrita para ese caso. Lo aceptado no se cambia.
   · Variables en el texto: {cliente}, {obra}, {empresa}, {email_empresa}, {codigo}, {plazo}, {forma_pago}, {validez},
     {base}, {total}. Se rellenan en el PDF y en la página del cliente. */
const { query } = require('./db');
const auth = require('./auth');

const fallo = (s, m) => Object.assign(new Error(m), { status: s });
const texto = (v, n) => (v == null ? null : String(v).trim().slice(0, n) || null);

const VARIABLES = {
  cliente: 'Nombre del cliente', obra: 'Obra', empresa: 'Nuestra razón social', email_empresa: 'Nuestro correo', codigo: 'Nº del presupuesto',
  plazo: 'Plazo de ejecución', forma_pago: 'Forma de pago', validez: 'Días de validez', base: 'Importe sin IVA', total: 'Importe con IVA',
};

// De serie (se revisan y cambian en la biblioteca: es un punto de partida, no asesoramiento legal)
const SEMILLA = [
  ['Objeto y alcance', 'General', true, 'El presente presupuesto comprende exclusivamente los trabajos y suministros descritos en sus partidas, con el alcance y las exclusiones indicadas. Cualquier trabajo no descrito se considerará adicional.'],
  ['Aceptación y validez', 'General', true, 'La aceptación de este presupuesto por {cliente} o su representante supone la conformidad con estas cláusulas y constituye el encargo de los trabajos. La oferta es válida durante {validez} días naturales desde su fecha; pasado ese plazo, {empresa} podrá revisar los precios.'],
  ['Forma de pago', 'Pago', true, '{forma_pago}. Los pagos se harán por transferencia bancaria. Un retraso en los pagos permite a {empresa} suspender los trabajos hasta que se regularice, sin que ese tiempo cuente en el plazo de ejecución.'],
  ['Anticipo', 'Pago', false, 'A la aceptación se abonará un anticipo del 50 % del importe del presupuesto; el resto, a la finalización de los trabajos.'],
  ['Plazo de ejecución', 'Plazos', true, '{plazo}. El plazo empieza a contar desde la aceptación, el cobro del anticipo pactado y la aprobación de los planos de taller, lo último que ocurra. No cuentan los retrasos por causas ajenas a {empresa}: obra no preparada, cambios del cliente, meteorología o falta de suministro de terceros.'],
  ['Penalización por retraso', 'Plazos', false, 'Se acuerda una penalización de ___ € por cada semana natural de retraso imputable a {empresa}, con un máximo del 5 % del importe del presupuesto.'],
  ['Mediciones y modificaciones', 'Ejecución', true, 'Las mediciones son estimadas: se facturará la medición real ejecutada a los precios unitarios de este presupuesto. Cualquier modificación o trabajo adicional se presupuestará aparte y se aceptará por escrito antes de ejecutarlo.'],
  ['Condiciones de la obra', 'Ejecución', true, 'El cliente facilitará el acceso a la obra, una zona de acopio, el suministro eléctrico y los soportes (forjados, muros, anclajes) en condiciones para el montaje. Las esperas o desplazamientos de más por causas ajenas a {empresa} se facturarán aparte.'],
  ['Revisión de precios de los metales', 'Precios', false, 'Los precios del acero y del aluminio se han calculado con las cotizaciones vigentes en la fecha del presupuesto. Si entre la aceptación y el pedido del material varían más de un 5 %, el importe se ajustará en la misma proporción, justificándolo con las facturas del proveedor.'],
  ['Garantía', 'Garantía', true, '{empresa} garantiza los trabajos durante 12 meses desde su entrega frente a defectos de fabricación o montaje. La garantía no cubre el mal uso, la falta de mantenimiento, los golpes ni los daños de agentes externos. Los tratamientos superficiales tienen la garantía de su fabricante.'],
  ['Retención de garantía', 'Garantía', false, 'Se acepta una retención del 5 % de cada certificación como garantía, que se devolverá a los 12 meses de la recepción de la obra.'],
  ['Propiedad y riesgo del material', 'General', true, 'El material suministrado es propiedad de {empresa} hasta su pago total. El riesgo pasa al cliente desde su entrega en obra.'],
  ['Protección de datos', 'Legal', true, 'Los datos personales facilitados los tratará {empresa} para gestionar este presupuesto y la relación comercial, conforme al Reglamento General de Protección de Datos. Puede ejercer sus derechos escribiendo a {email_empresa}.'],
  ['Jurisdicción', 'Legal', false, 'Para cualquier controversia derivada de este presupuesto, las partes se someten a los juzgados y tribunales de Maó (Menorca).'],
];

async function sembrar() {
  const { rows: [n] } = await query('SELECT count(*)::int AS n FROM clausulas');
  if (n.n) return;
  for (const [i, [titulo, grupo, def, txt]] of SEMILLA.entries()) {
    await query('INSERT INTO clausulas (titulo, grupo, por_defecto, texto, orden) VALUES ($1,$2,$3,$4,$5)', [titulo, grupo, def, txt, (i + 1) * 10]);
  }
}
const biblioteca = async () => (await query('SELECT * FROM clausulas ORDER BY orden, id')).rows;

// La primera vez que se mira un presupuesto: las cláusulas por defecto de la biblioteca
async function iniciar(pid) {
  const { rows: [p] } = await query('SELECT clausulas_ok FROM presupuestos WHERE id = $1', [pid]);
  if (!p || p.clausulas_ok) return;
  await query(`INSERT INTO presupuesto_clausulas (presupuesto_id, clausula_id, version_base, titulo, texto, orden)
               SELECT $1, id, version, titulo, texto, orden FROM clausulas WHERE activa AND por_defecto`, [pid]);
  await query('UPDATE presupuestos SET clausulas_ok = TRUE WHERE id = $1', [pid]);
}
async function dePresupuesto(pid) {
  await iniciar(pid);
  const { rows } = await query(
    `SELECT pc.*, c.version AS version_biblio, c.texto AS texto_biblio, c.titulo AS titulo_biblio, c.activa AS activa_biblio
       FROM presupuesto_clausulas pc LEFT JOIN clausulas c ON c.id = pc.clausula_id WHERE pc.presupuesto_id = $1 ORDER BY pc.orden, pc.id`, [pid]);
  return rows.map((r) => ({ ...r, cambiada: !!r.clausula_id && (r.texto !== r.texto_biblio || r.titulo !== r.titulo_biblio) && r.version_base === r.version_biblio,
    hay_nueva: !!r.clausula_id && r.version_biblio > (r.version_base || 0) }));
}

/* ---------- variables ---------- */
const eur = (n) => `${Number(n || 0).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
function contexto(p, aj) {
  const e = aj?.empresa || {};
  return {
    cliente: p.cliente_nombre || p.cliente || 'el cliente', obra: p.obra_nombre || p.obra || '', empresa: e.razon_social || e.nombre || 'la empresa',
    email_empresa: e.email_comercial || e.email || '', codigo: p.codigo || '',
    plazo: p.plazo || 'El plazo de ejecución se acordará a la aceptación', forma_pago: p.forma_pago || aj?.presupuestos?.forma_pago || '100 % a la aceptación del presupuesto',
    validez: String(p.validez_dias || 30), base: eur(p.venta), total: eur(Math.round(Number(p.venta || 0) * 121) / 100),
  };
}
const rellenar = (txt, ctx) => String(txt || '').replace(/\{(\w+)\}/g, (m, k) => (ctx[k] != null && ctx[k] !== '' ? ctx[k] : m));
// Las cláusulas del presupuesto con las variables rellenas (para el PDF y el cliente)
async function paraCliente(p, aj) {
  const ctx = contexto(p, aj || await require('./compras').ajustes());
  return (await dePresupuesto(p.id)).map((c, i) => ({ n: i + 1, titulo: rellenar(c.titulo, ctx), texto: rellenar(c.texto, ctx), especial: c.especial || c.cambiada }));
}

async function editable(pid) {
  const { rows: [p] } = await query('SELECT estado FROM presupuestos WHERE id = $1', [pid]);
  if (!p) throw fallo(404, 'Presupuesto no encontrado');
  if (['aceptado', 'anulado'].includes(p.estado)) throw fallo(409, 'El presupuesto ya está aceptado: sus cláusulas no se cambian');
}
async function tocarPresupuesto(pid) { await query('UPDATE presupuestos SET cambiado = now() WHERE id = $1', [pid]); }

function montar(app, asyncH) {
  const ver = auth.permiso('presupuestos', 'costes');
  const editarBiblio = auth.permiso('clausulas');

  // biblioteca
  app.get('/api/clausulas', ver, asyncH(async (req, res) => res.json({ clausulas: await biblioteca(), variables: VARIABLES, puede: auth.tiene(req.usuario, 'clausulas') })));
  app.post('/api/clausulas', editarBiblio, asyncH(async (req, res) => {
    const titulo = texto(req.body?.titulo, 120); if (!titulo) throw fallo(400, 'Falta el título');
    const { rows: [c] } = await query(`INSERT INTO clausulas (titulo, texto, grupo, por_defecto, orden, cambiado_por)
        VALUES ($1,$2,$3,$4,(SELECT COALESCE(max(orden), 0) + 10 FROM clausulas),$5) RETURNING *`,
    [titulo, texto(req.body?.texto, 6000) || '', texto(req.body?.grupo, 40), !!req.body?.por_defecto, req.usuario.id]);
    res.status(201).json(c);
  }));
  app.put('/api/clausulas/:id', editarBiblio, asyncH(async (req, res) => {
    const id = Number(req.params.id); const b = req.body || {};
    const { rows: [c] } = await query('SELECT * FROM clausulas WHERE id = $1', [id]);
    if (!c) throw fallo(404, 'Cláusula no encontrada');
    const titulo = b.titulo !== undefined ? texto(b.titulo, 120) : c.titulo; if (!titulo) throw fallo(400, 'Falta el título');
    const txt = b.texto !== undefined ? (texto(b.texto, 6000) || '') : c.texto;
    const cambia = titulo !== c.titulo || txt !== c.texto;
    if (cambia) await query('INSERT INTO clausula_versiones (clausula_id, version, titulo, texto, cambiado, cambiado_por) VALUES ($1,$2,$3,$4,$5,$6)', [id, c.version, c.titulo, c.texto, c.cambiado, c.cambiado_por]);
    const { rows: [n] } = await query(
      `UPDATE clausulas SET titulo = $2, texto = $3, grupo = $4, por_defecto = $5, activa = $6, orden = $7, version = version + $8,
              cambiado = CASE WHEN $8 = 1 THEN now() ELSE cambiado END, cambiado_por = CASE WHEN $8 = 1 THEN $9 ELSE cambiado_por END WHERE id = $1 RETURNING *`,
      [id, titulo, txt, b.grupo !== undefined ? texto(b.grupo, 40) : c.grupo, b.por_defecto !== undefined ? !!b.por_defecto : c.por_defecto,
        b.activa !== undefined ? !!b.activa : c.activa, b.orden !== undefined ? Number(b.orden) || 0 : c.orden, cambia ? 1 : 0, req.usuario.id]);
    res.json(n);
  }));
  app.get('/api/clausulas/:id/versiones', ver, asyncH(async (req, res) => {
    const { rows } = await query(`SELECT v.*, u.nombre AS por FROM clausula_versiones v LEFT JOIN usuarios u ON u.id = v.cambiado_por WHERE v.clausula_id = $1 ORDER BY v.version DESC`, [Number(req.params.id)]);
    res.json(rows);
  }));

  // las de un presupuesto
  app.get('/api/presupuestos/:id/clausulas', ver, asyncH(async (req, res) => {
    const id = Number(req.params.id);
    res.json({ clausulas: await dePresupuesto(id), biblioteca: (await biblioteca()).filter((c) => c.activa), variables: VARIABLES, puede_biblioteca: auth.tiene(req.usuario, 'clausulas') });
  }));
  app.post('/api/presupuestos/:id/clausulas', ver, asyncH(async (req, res) => {
    const id = Number(req.params.id); await editable(id); await iniciar(id);
    const b = req.body || {};
    const { rows: [o] } = await query('SELECT COALESCE(max(orden), 0) + 10 AS o FROM presupuesto_clausulas WHERE presupuesto_id = $1', [id]);
    if (b.clausula_id) {
      const { rows: [c] } = await query('SELECT * FROM clausulas WHERE id = $1 AND activa', [Number(b.clausula_id)]);
      if (!c) throw fallo(404, 'Cláusula no encontrada');
      const { rows: [ya] } = await query('SELECT id FROM presupuesto_clausulas WHERE presupuesto_id = $1 AND clausula_id = $2', [id, c.id]);
      if (ya) throw fallo(409, 'Ya está en este presupuesto');
      await query('INSERT INTO presupuesto_clausulas (presupuesto_id, clausula_id, version_base, titulo, texto, orden) VALUES ($1,$2,$3,$4,$5,$6)', [id, c.id, c.version, c.titulo, c.texto, o.o]);
    } else {
      const titulo = texto(b.titulo, 120); if (!titulo) throw fallo(400, 'Falta el título');
      await query('INSERT INTO presupuesto_clausulas (presupuesto_id, titulo, texto, especial, orden) VALUES ($1,$2,$3,TRUE,$4)', [id, titulo, texto(b.texto, 6000) || '', o.o]);
    }
    await tocarPresupuesto(id);
    res.status(201).json({ clausulas: await dePresupuesto(id) });
  }));
  const linea = async (lid) => {
    const { rows: [l] } = await query('SELECT * FROM presupuesto_clausulas WHERE id = $1', [lid]);
    if (!l) throw fallo(404, 'Cláusula no encontrada');
    await editable(l.presupuesto_id);
    return l;
  };
  app.put('/api/presupuesto-clausulas/:id', ver, asyncH(async (req, res) => {
    const l = await linea(Number(req.params.id)); const b = req.body || {};
    if (b.titulo !== undefined) { const t = texto(b.titulo, 120); if (!t) throw fallo(400, 'Falta el título'); await query('UPDATE presupuesto_clausulas SET titulo = $2 WHERE id = $1', [l.id, t]); }
    if (b.texto !== undefined) await query('UPDATE presupuesto_clausulas SET texto = $2 WHERE id = $1', [l.id, texto(b.texto, 6000) || '']);
    await tocarPresupuesto(l.presupuesto_id);
    res.json({ clausulas: await dePresupuesto(l.presupuesto_id) });
  }));
  // volver al texto de la biblioteca (el actual)
  app.post('/api/presupuesto-clausulas/:id/restaurar', ver, asyncH(async (req, res) => {
    const l = await linea(Number(req.params.id));
    if (!l.clausula_id) throw fallo(400, 'Es una cláusula especial: no está en la biblioteca');
    await query('UPDATE presupuesto_clausulas pc SET titulo = c.titulo, texto = c.texto, version_base = c.version FROM clausulas c WHERE c.id = pc.clausula_id AND pc.id = $1', [l.id]);
    await tocarPresupuesto(l.presupuesto_id);
    res.json({ clausulas: await dePresupuesto(l.presupuesto_id) });
  }));
  app.delete('/api/presupuesto-clausulas/:id', ver, asyncH(async (req, res) => {
    const l = await linea(Number(req.params.id));
    await query('DELETE FROM presupuesto_clausulas WHERE id = $1', [l.id]);
    await tocarPresupuesto(l.presupuesto_id);
    res.json({ clausulas: await dePresupuesto(l.presupuesto_id) });
  }));
  app.put('/api/presupuestos/:id/clausulas/orden', ver, asyncH(async (req, res) => {
    const id = Number(req.params.id); await editable(id);
    const ids = (Array.isArray(req.body?.ids) ? req.body.ids : []).map(Number);
    for (const [i, x] of ids.entries()) await query('UPDATE presupuesto_clausulas SET orden = $3 WHERE id = $1 AND presupuesto_id = $2', [x, id, (i + 1) * 10]);
    await tocarPresupuesto(id);
    res.json({ clausulas: await dePresupuesto(id) });
  }));
}

module.exports = { montar, sembrar, dePresupuesto, paraCliente, contexto, rellenar, VARIABLES };
