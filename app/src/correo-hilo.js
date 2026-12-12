/* La conversación: lo recibido y lo enviado del mismo hilo, en orden, y poder contestar.

   Hasta ahora cada correo se veía suelto aunque fueran cinco de la misma obra, y lo único que salía de Planéalo eran
   correos automáticos (el acuse de una petición de presupuesto, el presupuesto, el código para aceptarlo). No había
   forma de escribir una respuesta a mano, que es justo lo que hace falta cuando lo que llega no basta para presupuestar.

   El hilo se arma con lo que ya traen los correos: `message_id`, `en_respuesta_a` y `referencias`. Se parte del correo
   abierto, se juntan todos los identificadores que conoce y se buscan los correos (recibidos y enviados) que compartan
   alguno; con lo encontrado se repite, porque un correo nuevo puede traer identificadores que los demás no tenían.

   Al responder NUNCA se envía solo: la IA deja un borrador y una persona lo lee, lo cambia y lo manda. */
const { query } = require('./db');
const auth = require('./auth');

const fallo = (s, m) => Object.assign(new Error(m), { status: s });
const texto = (v, n) => (v == null ? null : String(v).trim().slice(0, n) || null);
const sinRe = (s) => String(s || '').replace(/^((re|rv|fw|fwd|aw)\s*:\s*)+/i, '').trim();

/* ---------- armar el hilo ---------- */
const idsDe = (x) => [x.message_id, x.en_respuesta_a, ...(x.referencias || [])].filter(Boolean);

async function hilo(correoId) {
  const { rows: [c0] } = await query(
    `SELECT id, buzon_id, message_id, en_respuesta_a, referencias, de_email, asunto FROM correos WHERE id = $1`, [correoId]);
  if (!c0) throw fallo(404, 'Correo no encontrado');

  let ids = new Set(idsDe(c0));
  let recibidos = []; let enviados = [];
  for (let vuelta = 0; vuelta < 4; vuelta++) {
    const lista = [...ids];
    const { rows: rec } = await query(
      `SELECT c.id, c.buzon_id, c.message_id, c.en_respuesta_a, c.referencias, c.de_email, c.de_nombre, c.para, c.asunto,
              c.fecha, c.texto, c.tipo, c.estado, c.presupuesto_id,
              (SELECT count(*)::int FROM correo_adjuntos a WHERE a.correo_id = c.id) AS n_adjuntos
         FROM correos c
        WHERE c.message_id = ANY($1) OR c.en_respuesta_a = ANY($1) OR c.referencias && $1::text[]`, [lista]);
    const { rows: env } = await query(
      `SELECT e.message_id, e.tipo, e.ref_id, e.para, e.asunto, e.texto, e.adjuntos, e.enviado, e.en_respuesta_a, e.referencias,
              e.correo_id, u.nombre AS usuario
         FROM correo_enviados e LEFT JOIN usuarios u ON u.id = e.usuario_id
        WHERE e.message_id = ANY($1) OR e.en_respuesta_a = ANY($1) OR e.referencias && $1::text[]`, [lista]);
    const antes = ids.size;
    for (const x of [...rec, ...env]) for (const i of idsDe(x)) ids.add(i);
    recibidos = rec; enviados = env;
    if (ids.size === antes) break;
  }

  const mensajes = [
    ...recibidos.map((r) => ({
      clase: 'recibido', id: r.id, message_id: r.message_id, fecha: r.fecha,
      de: r.de_nombre ? `${r.de_nombre} <${r.de_email}>` : r.de_email, para: r.para,
      asunto: r.asunto, texto: r.texto, adjuntos: r.n_adjuntos, tipo: r.tipo, estado: r.estado, presupuesto_id: r.presupuesto_id,
      es_el_abierto: r.id === c0.id,
    })),
    ...enviados.map((e) => ({
      clase: 'enviado', message_id: e.message_id, fecha: e.enviado,
      de: 'nosotros', para: e.para, asunto: e.asunto, texto: e.texto,
      adjuntos: Array.isArray(e.adjuntos) ? e.adjuntos.length : 0, nombres_adjuntos: e.adjuntos || [],
      tipo: e.tipo, ref_id: e.ref_id, usuario: e.usuario || 'el sistema',
    })),
  ].sort((a, b) => new Date(a.fecha) - new Date(b.fecha));

  return { correo_id: c0.id, asunto: sinRe(c0.asunto), mensajes, n: mensajes.length };
}

/* ---------- responder ---------- */
// El buzón desde el que salir: el mismo por el que entró, para que el cliente vea la dirección de siempre
async function buzonDe(correoId) {
  const { rows: [b] } = await query(
    `SELECT b.* FROM correos c JOIN buzones b ON b.id = c.buzon_id WHERE c.id = $1`, [correoId]);
  if (!b) throw fallo(409, 'Ese correo no tiene cuenta asociada');
  if (!b.smtp_host) throw fallo(409, `La cuenta ${b.direccion} no tiene salida configurada (⚙ Ajustes › Cuentas de correo)`);
  return b;
}

const INSTRUCCIONES = `Eres quien contesta los correos de una empresa de carpintería metálica y de aluminio de Menorca.
Te dan una conversación con un cliente o un proveedor y escribes el SIGUIENTE correo nuestro.

Cómo escribir:
- En español de España, de usted, educado y directo. Sin florituras ni «quedamos a su entera disposición».
- Al grano: para qué escribes, qué necesitas y qué pasa después. Nada de rellenar.
- Si hay que preguntar varias cosas, en una lista corta, cada una en una línea, numeradas.
- Pregunta SOLO lo que de verdad hace falta para seguir. Si una respuesta ya está en la conversación, no la vuelvas a pedir.
- No prometas plazos, precios ni condiciones que no estén en la conversación. Si no sabes algo, no te lo inventes: no lo digas.
- No firmes con un nombre de persona: la firma la pone el sistema.
- Si el cliente ha mandado planos o fotos, dilo y di qué falta de ellos.

Responde SOLO con este JSON:
{"asunto":"","texto":"","por_que":"una línea: qué buscas con este correo"}`;

async function borrador({ correoId, usuario, instruccion = '' }) {
  const h = await hilo(correoId);
  const cfg = await require('./ia-proveedores').activo();
  if (!cfg?.clave) throw fallo(400, 'No hay ningún proveedor de IA configurado (⚙ Ajustes › IA)');
  const { rows: [c] } = await query('SELECT presupuesto_id FROM correos WHERE id = $1', [correoId]);
  let contexto = '';
  if (c?.presupuesto_id) {
    const { rows: [p] } = await query('SELECT codigo, titulo, estado FROM presupuestos WHERE id = $1', [c.presupuesto_id]);
    if (p) contexto = `\nEste hilo es del presupuesto ${p.codigo}${p.titulo ? ` («${p.titulo}»)` : ''}, en estado ${p.estado}.`;
  }
  const conversacion = h.mensajes.map((m) =>
    `--- ${m.clase === 'enviado' ? 'NOSOTROS' : m.de} · ${new Date(m.fecha).toLocaleString('es-ES')}\n`
    + `Asunto: ${m.asunto || '(sin asunto)'}\n${String(m.texto || '').slice(0, 4000)}`
    + (m.adjuntos ? `\n[${m.adjuntos} adjunto(s)${m.nombres_adjuntos?.length ? `: ${m.nombres_adjuntos.join(', ')}` : ''}]` : '')).join('\n\n');
  const pide = instruccion.trim() ? `\n\nLo que quien escribe quiere decir (respétalo, es lo importante):\n${instruccion.trim()}` : '';
  const r = await require('./correo-ia').llamarIA(cfg, INSTRUCCIONES,
    `Conversación hasta ahora:${contexto}\n\n${conversacion}${pide}\n\nEscribe nuestro siguiente correo.`, [], { ms: 90000, maxTokens: 2000 });
  const d = r.datos || {};
  return {
    asunto: texto(d.asunto, 300) || `Re: ${h.asunto}`,
    texto: texto(d.texto, 8000) || '',
    por_que: texto(d.por_que, 300),
    modelo: `${cfg.proveedor} · ${cfg.modelo}`,
  };
}

async function responder({ correoId, asunto, cuerpo, usuario }) {
  const a = texto(asunto, 300); const t = texto(cuerpo, 20000);
  if (!a) throw fallo(400, 'Falta el asunto');
  if (!t) throw fallo(400, 'El correo está vacío');
  const { rows: [c] } = await query('SELECT id, de_email, message_id, referencias, presupuesto_id FROM correos WHERE id = $1', [correoId]);
  if (!c) throw fallo(404, 'Correo no encontrado');
  if (!c.de_email) throw fallo(409, 'Ese correo no tiene remitente al que contestar');
  const b = await buzonDe(correoId);
  const correo = require('./correo');
  // la firma la pone el sistema: el nombre de la empresa de Compras › Ajustes, como en los demás correos
  const emp = (await require('./compras').ajustes().catch(() => null))?.empresa?.nombre || 'HAM Menorca';
  const yaFirmado = new RegExp(`${emp.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'i').test(t);
  const info = await correo.enviarDesde({
    buzon: b, para: c.de_email, asunto: a,
    texto: yaFirmado ? t : `${t}\n\nUn saludo,\n${emp}`,
    enRespuestaA: c.message_id, referencias: [...(c.referencias || []), c.message_id].filter(Boolean),
    ref: { tipo: 'respuesta', id: c.presupuesto_id || c.id },
    usuarioId: usuario?.id || null, correoId: c.id,
  });
  await query(`UPDATE correos SET resultado = COALESCE(resultado, '') || $2 WHERE id = $1`,
    [c.id, `\nRespondido por ${usuario?.nombre || 'alguien'} el ${new Date().toLocaleString('es-ES')}`]).catch(() => {});
  return { enviado: true, message_id: info?.messageId || null, para: c.de_email, asunto: a };
}

/* La conversación de un presupuesto: todos los correos que lleva colgados (la petición original, lo que contestó el
   cliente) y lo que hemos enviado por esos hilos. Es lo que hace falta cuando lo que llega no basta para presupuestar:
   se ve lo que ya se preguntó y se contesta sin salir del presupuesto. */
async function conversacionPresupuesto(presupuestoId) {
  const { rows: cs } = await query(
    `SELECT id, fecha FROM correos WHERE presupuesto_id = $1 ORDER BY fecha`, [presupuestoId]);
  if (!cs.length) return { presupuesto_id: presupuestoId, mensajes: [], n: 0, responder_a: null };
  // el hilo de cualquiera de ellos ya arrastra a los demás; se juntan y se quitan repetidos
  const vistos = new Map();
  for (const c of cs) {
    const h = await hilo(c.id).catch(() => null);
    for (const m of h?.mensajes || []) vistos.set(m.message_id || `${m.clase}:${m.fecha}`, m);
  }
  const mensajes = [...vistos.values()].sort((a, b) => new Date(a.fecha) - new Date(b.fecha));
  // se contesta al último recibido: es a quien toca responder
  const ultimo = [...mensajes].reverse().find((m) => m.clase === 'recibido' && m.id);
  return { presupuesto_id: presupuestoId, mensajes, n: mensajes.length, responder_a: ultimo?.id || cs[cs.length - 1].id };
}

/* ---------- presupuestos v2: la conversación con el cliente y escribirle ----------
   Lo que ha llegado por correo (la petición, sus respuestas) y lo que hemos enviado desde el presupuesto (acuse,
   preguntas, el presupuesto, recordatorios), en orden. Se escribe desde aquí: dentro del hilo si ya hay correos, o
   uno nuevo al contacto si el presupuesto se hizo a mano. La IA deja el borrador; lo envía una persona. */
const TIPOS_V2 = ['presupuesto2', 'p2_acuse', 'p2_cliente', 'p2_reenvio'];
async function conversacionP2(presId) {
  const { rows: cs } = await query('SELECT id FROM correos WHERE p2_presupuesto_id = $1 ORDER BY fecha', [presId]);
  const vistos = new Map();
  for (const c of cs) {
    const h = await hilo(c.id).catch(() => null);
    for (const m of h?.mensajes || []) vistos.set(m.message_id || `${m.clase}:${m.fecha}`, m);
  }
  // lo enviado desde el presupuesto aunque no haya correo de entrada (un presupuesto escrito a mano)
  const { rows: env } = await query(`SELECT e.message_id, e.tipo, e.para, e.asunto, e.texto, e.adjuntos, e.enviado, u.nombre AS usuario
      FROM correo_enviados e LEFT JOIN usuarios u ON u.id = e.usuario_id WHERE e.ref_id = $1 AND e.tipo = ANY($2)`, [presId, TIPOS_V2]);
  for (const e of env) if (!vistos.has(e.message_id)) vistos.set(e.message_id || `enviado:${e.enviado}`, { clase: 'enviado', message_id: e.message_id, fecha: e.enviado, de: 'nosotros', para: e.para,
    asunto: e.asunto, texto: e.texto, adjuntos: Array.isArray(e.adjuntos) ? e.adjuntos.length : 0, nombres_adjuntos: e.adjuntos || [], tipo: e.tipo, usuario: e.usuario || 'el sistema' });
  const mensajes = [...vistos.values()].sort((a, b) => new Date(a.fecha) - new Date(b.fecha));
  const ultimo = [...mensajes].reverse().find((m) => m.clase === 'recibido' && m.id);
  return { presupuesto_id: presId, mensajes, n: mensajes.length, responder_a: ultimo?.id || null };
}
async function datosP2(presId) {
  const { rows: [p] } = await query(`SELECT p.id, p.codigo, p.titulo, p.estado, p.preguntas, p.cliente_estado, p.cliente_estado_en, p.marca, c.nombre AS cliente, c.email AS cliente_email,
      k.nombre AS contacto, k.email AS contacto_email FROM p2_presupuestos p LEFT JOIN clientes c ON c.id = p.cliente_id LEFT JOIN cliente_contactos k ON k.id = p.contacto_id WHERE p.id = $1`, [presId]);
  if (!p) throw fallo(404, 'Presupuesto no encontrado');
  return p;
}
const MODOS = {
  preguntas: 'Escribe el correo para preguntarle al cliente lo pendiente (la lista «preguntas pendientes»), agrupado, numerado y en lenguaje de cliente, explicando en una frase para qué lo necesitamos (preparar bien su presupuesto).',
  recordatorio: 'Escribe un recordatorio breve y amable: le preguntamos hace unos días y aún no ha contestado. Recuerda lo pendiente (numerado) sin reprochar nada.',
  libre: 'Escribe nuestro siguiente correo según lo que pida quien escribe.',
  seguimiento: 'El presupuesto ya se le envió. Escribe un seguimiento breve: si lo ha podido revisar, si tiene dudas o quiere ajustar algo. Sin presionar.',
};
async function borradorP2({ presId, modo = 'libre', instruccion = '' }) {
  const p = await datosP2(presId);
  const conv = await conversacionP2(presId);
  const cfg = await require('./agentes-p2').modeloDe('redactor').catch(() => null) || await require('./ia-proveedores').activo();
  if (!cfg?.clave && !cfg?.proveedor) throw fallo(400, 'No hay ningún proveedor de IA configurado (⚙ Ajustes › IA)');
  const pendientes = (Array.isArray(p.preguntas) ? p.preguntas : []).filter((x) => x.estado !== 'contestada').map((x) => x.texto);
  const conversacion = conv.mensajes.slice(-12).map((m) => `--- ${m.clase === 'enviado' ? 'NOSOTROS' : m.de} · ${new Date(m.fecha).toLocaleString('es-ES')}\nAsunto: ${m.asunto || ''}\n${String(m.texto || '').slice(0, 3000)}`).join('\n\n');
  const r = await require('./correo-ia').llamarIA({ ...cfg }, INSTRUCCIONES, [
    `Presupuesto ${p.codigo} («${p.titulo}») para ${p.cliente || 'el cliente'}${p.contacto ? ` (contacto: ${p.contacto})` : ''}, estado ${p.estado}.`,
    `Preguntas pendientes:\n${pendientes.length ? pendientes.map((t, i) => `${i + 1}. ${t}`).join('\n') : '(ninguna)'}`,
    conversacion ? `Conversación hasta ahora:\n\n${conversacion}` : 'Aún no hay correos con este cliente.',
    `Tarea: ${MODOS[modo] || MODOS.libre}${instruccion.trim() ? `\n\nLo que quiere decir quien escribe (es lo importante):\n${instruccion.trim()}` : ''}`,
    `Pon el código ${p.codigo} en el asunto.`].join('\n\n'), [], { ms: 90000, maxTokens: 2000 });
  const d = r.datos || {};
  const ult = [...conv.mensajes].reverse().find((m) => m.clase === 'recibido');
  const para = ult ? String(ult.de || '').match(/<([^>]+)>/)?.[1] || ult.de : p.contacto_email || p.cliente_email || '';
  let asunto = texto(d.asunto, 300) || `${p.codigo} · ${p.titulo}`;
  if (!asunto.includes(p.codigo)) asunto = `${asunto} [${p.codigo}]`;
  return { para, asunto, texto: texto(d.texto, 8000) || '', por_que: texto(d.por_que, 300), pendientes, modelo: `${cfg.proveedor} · ${cfg.modelo}` };
}
async function escribirP2({ presId, para, cc, asunto, cuerpo, marcarPreguntas = false, usuario, esperar = true }) {
  const p = await datosP2(presId);
  const a = texto(asunto, 300); const t = texto(cuerpo, 20000); const to = texto(para, 300);
  if (!to || !/@/.test(to)) throw fallo(400, 'Falta el correo del cliente');
  if (!a) throw fallo(400, 'Falta el asunto');
  if (!t) throw fallo(400, 'El correo está vacío');
  const conv = await conversacionP2(presId);
  // dentro del hilo si ya hay correos suyos (y sale por la misma cuenta); si no, desde la cuenta de presupuestos
  let buzon; let enRespuestaA; let referencias;
  if (conv.responder_a) {
    buzon = await buzonDe(conv.responder_a);
    const { rows: [c] } = await query('SELECT message_id, referencias FROM correos WHERE id = $1', [conv.responder_a]);
    enRespuestaA = c?.message_id; referencias = [...(c?.referencias || []), c?.message_id].filter(Boolean);
  } else buzon = await require('./presupuestos-enviar').cuenta().catch(() => null);
  const aj = await require('./compras').ajustes().catch(() => null);
  const emp = aj ? require('./presupuestos-pdf').util.empresa(aj, p.marca).marca : 'HAM Menorca';
  const firmado = new RegExp(`${String(emp).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'i').test(t);
  await require('./correo').enviarDesde({ buzon, para: to, cc: texto(cc, 300), asunto: a, texto: firmado ? t : `${t}\n\nUn saludo,\n${emp}`,
    enRespuestaA, referencias, ref: { tipo: 'p2_cliente', id: presId }, usuarioId: usuario?.id || null, correoId: conv.responder_a || null });
  // las preguntas pendientes quedan como enviadas, y el presupuesto, esperando al cliente
  const ps = Array.isArray(p.preguntas) ? p.preguntas : [];
  if (marcarPreguntas) for (const q of ps) if (q.estado !== 'contestada') { q.estado = 'enviada'; q.enviada_en = new Date(); }
  // (una respuesta suelta —«gracias, seguimos con ello»— no deja el presupuesto esperando al cliente)
  if (esperar || marcarPreguntas) await query(`UPDATE p2_presupuestos SET preguntas = $2, cliente_estado = 'esperando', cliente_estado_en = now() WHERE id = $1`, [presId, JSON.stringify(ps)]);
  await query('INSERT INTO p2_historial (presupuesto_id, usuario_id, accion, detalle) VALUES ($1,$2,$3,$4)', [presId, usuario?.id || null, 'correo al cliente', `${a} → ${to}`]).catch(() => {});
  return { enviado: true, para: to, asunto: a };
}

function montar(app, asyncH) {
  // quien ve el correo puede ver el hilo; para contestar hace falta además poder tocar compras o presupuestos
  const ver = auth.permiso('compras', 'usuarios', 'presupuestos', 'costes');
  const contestar = auth.permiso('compras', 'presupuestos', 'usuarios');

  app.get('/api/correo/:id(\\d+)/hilo', ver, asyncH(async (req, res) => res.json(await hilo(Number(req.params.id)))));

  app.post('/api/correo/:id(\\d+)/borrador', contestar, asyncH(async (req, res) =>
    res.json(await borrador({ correoId: Number(req.params.id), usuario: req.usuario, instruccion: String(req.body?.instruccion || '') }))));

  app.post('/api/correo/:id(\\d+)/responder', contestar, asyncH(async (req, res) =>
    res.json(await responder({ correoId: Number(req.params.id), asunto: req.body?.asunto, cuerpo: req.body?.texto, usuario: req.usuario }))));

  const p2 = auth.permiso('presupuestos', 'costes');
  app.get('/api/p2/presupuestos/:id(\\d+)/conversacion', p2, asyncH(async (req, res) => res.json(await conversacionP2(Number(req.params.id)))));
  app.post('/api/p2/presupuestos/:id(\\d+)/correo/borrador', p2, asyncH(async (req, res) =>
    res.json(await borradorP2({ presId: Number(req.params.id), modo: String(req.body?.modo || 'libre'), instruccion: String(req.body?.instruccion || '') }))));
  app.post('/api/p2/presupuestos/:id(\\d+)/correo', p2, asyncH(async (req, res) => {
    const b = req.body || {};
    res.json(await escribirP2({ presId: Number(req.params.id), para: b.para, cc: b.cc, asunto: b.asunto, cuerpo: b.texto, marcarPreguntas: !!b.marcar_preguntas, usuario: req.usuario }));
  }));
  // «ya lo he visto»: quita el aviso de que el cliente ha contestado
  app.put('/api/p2/presupuestos/:id(\\d+)/cliente-estado', p2, asyncH(async (req, res) => {
    const e = ['esperando', 'contestado'].includes(req.body?.estado) ? req.body.estado : null;
    await query('UPDATE p2_presupuestos SET cliente_estado = $2, cliente_estado_en = now() WHERE id = $1', [Number(req.params.id), e]);
    res.json({ ok: true });
  }));
  app.get('/api/presupuestos/:id(\\d+)/conversacion', auth.permiso('presupuestos', 'costes', 'usuarios'),
    asyncH(async (req, res) => res.json(await conversacionPresupuesto(Number(req.params.id)))));
}

module.exports = { montar, hilo, borrador, responder, conversacionPresupuesto, conversacionP2, borradorP2, escribirP2 };
