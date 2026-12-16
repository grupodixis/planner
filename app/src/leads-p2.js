/* Leads (presupuestos v2): posibles clientes que todavía no son un presupuesto.
   Un lead es un presupuesto v2 en estado «lead». Entra por correo (la cuenta de presupuestos), desde el móvil
   (Capturar › Lead), o se da de alta a mano (una llamada, una visita, la web). Se gestiona en la bandeja de Leads:
   responsable, próximo paso con fecha, conversación con el cliente y llamar. Desde ahí se pasa a presupuesto
   (estado «preparacion»; si está activado, lo lee el Aparejador) o se descarta con un motivo. */
const { query, tx } = require('./db');
const auth = require('./auth');
const notif = require('./notificaciones');

const fallo = (status, msg) => Object.assign(new Error(msg), { status });
const texto = (v, max) => String(v ?? '').trim().slice(0, max) || null;
const num = (v) => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const hist = (pid, usuarioId, accion, detalle) => query('INSERT INTO p2_historial (presupuesto_id, usuario_id, accion, detalle) VALUES ($1,$2,$3,$4)',
  [pid, usuarioId || null, accion, String(detalle || '').slice(0, 500)]).catch(() => {});
const url = (pid) => `/presupuestos2.html?p=${pid}`;
const ORIGENES = { correo: '📧 Correo', captura: '📱 Móvil', telefono: '📞 Teléfono', visita: '🚗 Visita', web: '🌐 Web', manual: '✎ A mano', v1: '↪ Presupuestos antiguos' };

// código de expediente AA-NNN (src/expedientes.js): el mismo para el lead, su presupuesto y su proyecto
async function nuevoCodigo(c = { query }, op = {}) { return require('./expedientes').nuevoCodigo(c, op); }
async function comerciales() {
  const { rows } = await query(`SELECT id FROM usuarios WHERE activo AND (rol = 'comercial' OR 'comercial' = ANY(COALESCE(roles_extra, '{}')))`).catch(() => ({ rows: [] }));
  return rows.length ? rows.map((r) => r.id) : notif.conPermiso('presupuestos');
}

/* ---------- del móvil: Capturar › Lead ---------- */
async function desdeCaptura(capturaId, usuario) {
  const { rows: [cap] } = await query('SELECT * FROM capturas WHERE id = $1', [capturaId]);
  if (!cap) throw fallo(404, 'Captura no encontrada');
  const primera = String(cap.texto || '').split('\n').map((l) => l.trim()).find(Boolean);
  const titulo = primera ? primera.slice(0, 80) : `Lead de ${usuario.nombre}`;
  const { pid, codigo } = await tx(async (c) => {
    const codigo = await nuevoCodigo(c);
    const { rows: [r] } = await c.query(`INSERT INTO p2_presupuestos (codigo, titulo, estado, encargo, lead_origen, lead_datos, captura_id, creado_por, lead_en)
      VALUES ($1,$2,'lead',$3,'captura','{"leyendo":true}',$4,$5,now()) RETURNING id`, [codigo, titulo, cap.texto || null, cap.id, usuario.id]);
    await c.query(`UPDATE capturas SET estado = 'lead', p2_presupuesto_id = $2, clasificada_por = $3, clasificada_en = now() WHERE id = $1`, [cap.id, r.id, usuario.id]);
    return { pid: r.id, codigo };
  });
  const pia = require('./presupuestos-ia'); const arch = require('./archivos');
  const { rows: ids } = await query(`SELECT id FROM archivos WHERE ref_tipo = 'captura' AND ref_id = $1 ORDER BY id`, [cap.id]);
  let n = 0;
  for (const { id } of ids) {
    try {
      const a = await arch.leer(id); if (!a?.datos) continue;
      await pia.guardarAdjunto({ datos: a.datos, nombre: a.nombre || `captura-${id}`, tipo: a.tipo, p2PresupuestoId: pid, origen: 'captura', usuarioId: usuario.id }); n++;
    } catch (e) { console.error('lead adjunto', id, e.message); }
  }
  await hist(pid, usuario.id, 'lead', `🎯 Capturado por ${usuario.nombre} desde el móvil${n ? ` · ${n} archivo(s)` : ''}`);
  notif.avisarLuego(await comerciales(), 'lead_nuevo', {
    titulo: `🎯 Lead nuevo · ${codigo}`, cuerpo: `${usuario.nombre}: ${(cap.texto || 'ver foto / documento').slice(0, 150)}`, url: url(pid), tag: `lead-${pid}` });
  setImmediate(() => leer(pid).catch((e) => console.error('lead IA', pid, e.message)));
  return { id: pid, codigo };
}

/* ---------- la IA lee el lead (nota y archivos): quién, contacto, dónde, qué necesita ---------- */
async function leer(pid) {
  const { rows: [p] } = await query('SELECT * FROM p2_presupuestos WHERE id = $1', [pid]);
  if (!p) return;
  const fin = (datos) => query(`UPDATE p2_presupuestos SET lead_datos = $2 WHERE id = $1`, [pid, JSON.stringify({ ...(p.lead_datos?.leyendo ? {} : p.lead_datos || {}), ...datos, leyendo: false })]);
  try {
    const cfg = await require('./agentes-p2').modeloDe('aparejador').catch(() => null) || await require('./ia-proveedores').activo();
    if (!cfg?.modelo) return fin({ error: 'No hay IA configurada: rellena los datos a mano.' });
    const pia = require('./presupuestos-ia');
    const { rows: adj } = await query('SELECT DISTINCT ON (nombre, bytes) id FROM presupuesto_adjuntos WHERE p2_presupuesto_id = $1 ORDER BY nombre, bytes, id', [pid]);
    const { archivos, textos, otros } = await pia.leerAdjuntos(adj.map((a) => a.id));
    const t0 = Date.now();
    const r = await require('./correo-ia').llamarIA({ ...cfg }, require('./presupuestos-leads').instrucciones(),
      JSON.stringify({ nota_o_peticion: p.encargo || '(sin nota: mira los archivos)', hojas_y_textos: textos, archivos_no_leidos: otros }), archivos, { maxTokens: 3000, ms: 90000 });
    const d = r.datos || {};
    await fin({
      resumen: texto(d.resumen, 1000), cliente: d.cliente || {}, otros_contactos: Array.isArray(d.otros_contactos) ? d.otros_contactos.slice(0, 8) : [],
      obra: d.obra || {}, que_necesita: Array.isArray(d.que_necesita) ? d.que_necesita.slice(0, 12).map((x) => texto(x, 200)).filter(Boolean) : [],
      siguiente_paso: texto(d.siguiente_paso, 400), dudas: Array.isArray(d.dudas) ? d.dudas.slice(0, 10).map((x) => texto(x, 300)).filter(Boolean) : [],
      modelo: `${cfg.proveedor || ''} · ${cfg.modelo}`, ms: Date.now() - t0, error: null,
    });
    if (texto(d.titulo, 200) && (p.lead_origen === 'captura' || /^Lead /.test(p.titulo))) await query('UPDATE p2_presupuestos SET titulo = $2 WHERE id = $1', [pid, texto(d.titulo, 200)]);
    if (!p.proximo_paso && texto(d.siguiente_paso, 400)) await query('UPDATE p2_presupuestos SET proximo_paso = $2 WHERE id = $1', [pid, texto(d.siguiente_paso, 400)]);
  } catch (e) { await fin({ error: `La IA no pudo leerlo: ${e.message}` }); }
}

/* ---------- pasar a presupuesto ---------- */
async function preparar(pid, usuario) {
  const { rows: [p] } = await query('SELECT * FROM p2_presupuestos WHERE id = $1', [pid]);
  if (!p) throw fallo(404, 'Lead no encontrado');
  if (p.estado !== 'lead') throw fallo(409, 'Ya no es un lead');
  const d = p.lead_datos || {};
  let clienteId = p.cliente_id;
  if (!clienteId && (d.cliente?.nombre || d.cliente?.contacto_nombre)) clienteId = await require('./presupuestos-leads').clienteDelLead(d.cliente).catch(() => null);
  const extra = [d.resumen && !String(p.encargo || '').includes(d.resumen) ? `Lo que leyó la IA: ${d.resumen}` : null,
    (d.que_necesita || []).length ? `Podría necesitar: ${d.que_necesita.join(', ')}` : null,
    d.obra?.direccion || d.obra?.localidad ? `Obra: ${[d.obra.nombre, d.obra.direccion, d.obra.localidad].filter(Boolean).join(', ')}` : null].filter(Boolean).join('\n');
  await query(`UPDATE p2_presupuestos SET estado = 'preparacion', cliente_id = $2, encargo = concat_ws(E'\\n\\n', NULLIF(encargo, ''), NULLIF($3, '')),
      obra = COALESCE(obra, $4), responsable_id = COALESCE(responsable_id, $5), actualizado = now() WHERE id = $1`,
    [pid, clienteId, extra, d.obra?.direccion ? texto([d.obra.direccion, d.obra.localidad].filter(Boolean).join(', '), 200) : null, usuario?.id || null]);
  await hist(pid, usuario?.id, 'lead → presupuesto', `Pasa a preparación (${usuario?.nombre || 'sistema'})`);
  archivarCorreos(pid).catch(() => {});
  let aparejador = null;
  const op = await require('./agentes-p2').opciones();
  if (op.aparejador_correo) aparejador = await require('./agentes-p2').lanzarAparejador(pid, usuario).catch(() => null);
  if (p.captura_id) {
    const { rows: [cap] } = await query('SELECT usuario_id FROM capturas WHERE id = $1', [p.captura_id]);
    if (cap?.usuario_id && cap.usuario_id !== usuario?.id) notif.avisarLuego([cap.usuario_id], 'capturas', { titulo: '🎯 Tu lead va adelante', cuerpo: `${p.codigo}: se está preparando el presupuesto. ¡Gracias!`, url: '/mi-dia.html?vista=capturar', tag: `lead-${pid}` });
  }
  return { ok: true, cliente_id: clienteId, aparejador };
}

// Con la regla «al revisar», el correo se queda en la bandeja de entrada hasta que alguien decide sobre el lead
async function archivarCorreos(pid) {
  const { rows } = await query('SELECT id FROM correos WHERE p2_presupuesto_id = $1 AND archivado_en IS NULL', [pid]).catch(() => ({ rows: [] }));
  for (const r of rows) await require('./buzones').archivar(r.id, { revisado: true }).catch(() => {});
}

async function usuariosComerciales() {
  const ids = await notif.conPermiso('presupuestos');
  const { rows } = await query('SELECT id, nombre FROM usuarios WHERE id = ANY($1) AND activo ORDER BY nombre', [ids]);
  return rows;
}

function montar(app, asyncH) {
  const puede = auth.permiso('presupuestos', 'costes');
  const lead = async (id) => {
    const { rows: [p] } = await query('SELECT * FROM p2_presupuestos WHERE id = $1', [Number(id)]);
    if (!p) throw fallo(404, 'Lead no encontrado');
    return p;
  };
  // La bandeja: abiertos (todos o míos), descartados y los que ya son presupuesto
  app.get('/api/p2/leads', puede, asyncH(async (req, res) => {
    const v = String(req.query.vista || 'abiertos');
    const where = v === 'descartados' ? `p.estado = 'descartado'` : v === 'convertidos' ? `((p.estado <> 'lead' AND p.estado <> 'descartado' AND p.lead_origen IS NOT NULL) OR (p.estado = 'lead' AND p.proyecto_id IS NOT NULL))`
      : v === 'mios' ? `p.estado = 'lead' AND p.proyecto_id IS NULL AND p.responsable_id = ${Number(req.usuario.id)}` : `p.estado = 'lead' AND p.proyecto_id IS NULL`;
    const { rows } = await query(`SELECT p.id, p.codigo, p.titulo, p.estado, (SELECT alias FROM expedientes WHERE id = p.expediente_id) AS alias, p.proyecto_id, p.lead_origen, p.lead_datos, p.encargo, p.responsable_id, u.nombre AS responsable,
        p.proximo_paso, p.proximo_en, COALESCE(p.lead_en, p.creado) AS lead_en, p.lead_estim, p.lead_prioridad, p.lead_grupo,
        (SELECT json_agg(json_build_object('id', a.id, 'nombre', a.nombre, 'tipo', a.tipo) ORDER BY a.id) FROM (SELECT id, nombre, tipo FROM presupuesto_adjuntos
           WHERE p2_presupuesto_id = p.id ORDER BY id LIMIT 12) a) AS archivos, p.cliente_estado, p.cliente_estado_en, p.decision_nota, p.actualizado,
        c.nombre AS cliente, c.telefono AS cliente_telefono, c.email AS cliente_email, k.nombre AS contacto, k.telefono AS contacto_telefono,
        cr.nombre AS creado_por_nombre,
        (SELECT count(*) FROM presupuesto_adjuntos a WHERE a.p2_presupuesto_id = p.id)::int AS adjuntos,
        (SELECT count(*) FROM correos x WHERE x.p2_presupuesto_id = p.id)::int AS correos
      FROM p2_presupuestos p LEFT JOIN clientes c ON c.id = p.cliente_id LEFT JOIN cliente_contactos k ON k.id = p.contacto_id
      LEFT JOIN usuarios u ON u.id = p.responsable_id LEFT JOIN usuarios cr ON cr.id = p.creado_por
      WHERE (${where}) AND p.oculto_en IS NULL ORDER BY (p.proximo_en IS NOT NULL AND p.proximo_en <= current_date) DESC, p.cliente_estado = 'contestado' DESC NULLS LAST,
        COALESCE(p.lead_en, p.creado) DESC LIMIT 300`);
    const { rows: [n] } = await query(`SELECT count(*) FILTER (WHERE estado = 'lead' AND proyecto_id IS NULL)::int AS abiertos, count(*) FILTER (WHERE estado = 'lead' AND proyecto_id IS NULL AND responsable_id = $1)::int AS mios,
        count(*) FILTER (WHERE estado = 'descartado')::int AS descartados FROM p2_presupuestos WHERE oculto_en IS NULL`, [req.usuario.id]);
    const est = require('./leads-estimar');
    // el importe estimado solo lo ve Comercial (permiso «presupuestos»)
    const importe = auth.tiene(req.usuario, 'presupuestos');
    if (v === 'abiertos' || v === 'mios') setImmediate(() => est.barrer(rows).catch((e) => console.warn('leads barrer', e.message)));
    const grupos = v === 'abiertos' ? est.propuestas(rows) : [];
    const limpiar = (e) => (!e ? null : importe ? e : { plazo_oferta: e.plazo_oferta, obra: e.obra });
    res.json({ leads: rows.map((r) => ({ ...r, lead_estim: limpiar(r.lead_estim), origen_txt: ORIGENES[r.lead_origen] || r.lead_origen || '' })),
      n, usuarios: await usuariosComerciales(), importe, propuestas: grupos });
  }));
  app.get('/api/p2/leads/usuarios', puede, asyncH(async (req, res) => res.json(await usuariosComerciales())));
  // Alta a mano: una llamada, una visita, la web…
  app.post('/api/p2/leads', puede, asyncH(async (req, res) => {
    const b = req.body || {};
    const que = texto(b.texto, 8000); const nombre = texto(b.nombre, 200);
    if (!que && !nombre) throw fallo(400, 'Escribe quién es o qué necesita');
    const origen = ['telefono', 'visita', 'web', 'manual'].includes(b.origen) ? b.origen : 'manual';
    const cliente = { nombre, telefono: texto(b.telefono, 40), email: texto(b.email, 200), contacto_nombre: texto(b.contacto, 120) };
    const codigo = await nuevoCodigo();
    const titulo = texto(b.titulo, 200) || (que ? que.split('\n')[0].slice(0, 80) : `Lead · ${nombre}`);
    const { rows: [p] } = await query(`INSERT INTO p2_presupuestos (codigo, titulo, estado, encargo, lead_origen, lead_datos, creado_por, responsable_id, lead_en, proximo_paso, proximo_en, obra)
      VALUES ($1,$2,'lead',$3,$4,$5,$6,$6,now(),$7,$8,$9) RETURNING id`,
      [codigo, titulo, que || [nombre, cliente.telefono, cliente.email].filter(Boolean).join(' · '), origen, JSON.stringify({ cliente, obra: { direccion: texto(b.obra, 200) } }),
        req.usuario.id, texto(b.proximo_paso, 400), texto(b.proximo_en, 10), texto(b.obra, 200)]);
    await hist(p.id, req.usuario.id, 'lead', `${ORIGENES[origen]} · alta de ${req.usuario.nombre}`);
    res.status(201).json({ id: p.id, codigo });
  }));
  // Gestión: responsable, próximo paso, título, datos del contacto
  app.put('/api/p2/leads/:id', puede, asyncH(async (req, res) => {
    const p = await lead(req.params.id); const b = req.body || {};
    const sets = []; const vals = [p.id];
    const poner = (col, v) => { vals.push(v); sets.push(`${col} = $${vals.length}`); };
    if ('responsable_id' in b) poner('responsable_id', num(b.responsable_id));
    if ('proximo_paso' in b) poner('proximo_paso', texto(b.proximo_paso, 400));
    if ('proximo_en' in b) poner('proximo_en', texto(b.proximo_en, 10));
    if ('titulo' in b && texto(b.titulo, 200)) poner('titulo', texto(b.titulo, 200));
    if ('prioridad' in b) poner('lead_prioridad', !!b.prioridad);
    if (b.cliente || b.obra) {
      const d = { ...(p.lead_datos || {}) };
      if (b.cliente) d.cliente = { ...(d.cliente || {}), ...b.cliente };
      if (b.obra) d.obra = { ...(d.obra || {}), ...b.obra };
      poner('lead_datos', JSON.stringify(d));
    }
    if (!sets.length) return res.json({ ok: true });
    await query(`UPDATE p2_presupuestos SET ${sets.join(', ')}, actualizado = now() WHERE id = $1`, vals);
    if ('responsable_id' in b && num(b.responsable_id) && num(b.responsable_id) !== req.usuario.id) {
      notif.avisarLuego([num(b.responsable_id)], 'lead_nuevo', { titulo: `🎯 Te han asignado un lead · ${p.codigo}`, cuerpo: `${req.usuario.nombre}: ${p.titulo}`, url: url(p.id), tag: `lead-${p.id}` });
    }
    if ('proximo_paso' in b || 'proximo_en' in b) await hist(p.id, req.usuario.id, 'próximo paso', `${texto(b.proximo_paso, 300) || p.proximo_paso || ''}${b.proximo_en ? ` · ${b.proximo_en}` : ''}`);
    res.json({ ok: true });
  }));
  app.post('/api/p2/leads/:id/leer', puede, asyncH(async (req, res) => {
    const p = await lead(req.params.id);
    await query(`UPDATE p2_presupuestos SET lead_datos = COALESCE(lead_datos, '{}'::jsonb) || '{"leyendo":true}' WHERE id = $1`, [p.id]);
    setImmediate(() => leer(p.id).catch(() => {}));
    res.json({ ok: true });
  }));
  // «Misma obra»: confirmar un grupo propuesto (o añadir a uno), sacar a un lead de su grupo, o rechazar la propuesta
  app.post('/api/p2/leads/agrupar', puede, asyncH(async (req, res) => {
    const ids = (Array.isArray(req.body?.ids) ? req.body.ids : []).map(Number).filter(Number.isInteger).slice(0, 40);
    const nombre = texto(req.body?.nombre, 80);
    if (!ids.length) throw fallo(400, 'Sin leads');
    if (req.body?.rechazar) { await query(`UPDATE p2_presupuestos SET lead_grupo = '' WHERE id = ANY($1) AND estado = 'lead'`, [ids]); return res.json({ ok: true }); }
    if (!nombre || ids.length < 2 && !req.body?.anadir) throw fallo(400, 'Un grupo necesita nombre y al menos dos leads');
    await query(`UPDATE p2_presupuestos SET lead_grupo = $2 WHERE id = ANY($1)`, [ids, nombre]);
    for (const id of ids) await hist(id, req.usuario.id, 'misma obra', `Agrupado en «${nombre}»`);
    res.json({ ok: true });
  }));
  app.post('/api/p2/leads/:id/desagrupar', puede, asyncH(async (req, res) => {
    const p = await lead(req.params.id);
    await query(`UPDATE p2_presupuestos SET lead_grupo = '' WHERE id = $1`, [p.id]);
    // un grupo que se queda con uno solo deja de ser grupo
    if (p.lead_grupo) await query(`UPDATE p2_presupuestos SET lead_grupo = '' WHERE lead_grupo = $1 AND (SELECT count(*) FROM p2_presupuestos WHERE lead_grupo = $1) < 2`, [p.lead_grupo]);
    await hist(p.id, req.usuario.id, 'misma obra', `Sacado de «${p.lead_grupo || ''}»`);
    res.json({ ok: true });
  }));
  app.post('/api/p2/leads/:id/estimar', puede, asyncH(async (req, res) => {
    const p = await lead(req.params.id);
    await require('./leads-estimar').estimar(p.id);
    const { rows: [x] } = await query('SELECT lead_estim FROM p2_presupuestos WHERE id = $1', [p.id]);
    res.json(x.lead_estim || {});
  }));
  app.post('/api/p2/leads/:id/preparar', puede, asyncH(async (req, res) => res.json(await preparar(Number(req.params.id), req.usuario))));
  app.post('/api/p2/leads/:id/descartar', puede, asyncH(async (req, res) => {
    const p = await lead(req.params.id);
    if (p.estado !== 'lead') throw fallo(409, 'Ya no es un lead');
    const motivo = texto(req.body?.motivo, 300);
    await query(`UPDATE p2_presupuestos SET estado = 'descartado', decision_nota = $2, decidido_en = now(), actualizado = now() WHERE id = $1`, [p.id, motivo]);
    await hist(p.id, req.usuario.id, 'lead descartado', motivo || '');
    archivarCorreos(p.id).catch(() => {});
    res.json({ ok: true });
  }));
  app.post('/api/p2/leads/:id/reabrir', puede, asyncH(async (req, res) => {
    const p = await lead(req.params.id);
    if (p.estado !== 'descartado') throw fallo(409, 'No está descartado');
    await query(`UPDATE p2_presupuestos SET estado = 'lead', decision_nota = NULL, decidido_en = NULL, actualizado = now() WHERE id = $1`, [p.id]);
    await hist(p.id, req.usuario.id, 'lead reabierto', '');
    res.json({ ok: true });
  }));
}

module.exports = { montar, desdeCaptura, leer, preparar, nuevoCodigo, ORIGENES };
