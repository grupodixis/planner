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

function montar(app, asyncH) {
  // quien ve el correo puede ver el hilo; para contestar hace falta además poder tocar compras o presupuestos
  const ver = auth.permiso('compras', 'usuarios', 'presupuestos', 'costes');
  const contestar = auth.permiso('compras', 'presupuestos', 'usuarios');

  app.get('/api/correo/:id(\\d+)/hilo', ver, asyncH(async (req, res) => res.json(await hilo(Number(req.params.id)))));

  app.post('/api/correo/:id(\\d+)/borrador', contestar, asyncH(async (req, res) =>
    res.json(await borrador({ correoId: Number(req.params.id), usuario: req.usuario, instruccion: String(req.body?.instruccion || '') }))));

  app.post('/api/correo/:id(\\d+)/responder', contestar, asyncH(async (req, res) =>
    res.json(await responder({ correoId: Number(req.params.id), asunto: req.body?.asunto, cuerpo: req.body?.texto, usuario: req.usuario }))));

  app.get('/api/presupuestos/:id(\\d+)/conversacion', auth.permiso('presupuestos', 'costes', 'usuarios'),
    asyncH(async (req, res) => res.json(await conversacionPresupuesto(Number(req.params.id)))));
}

module.exports = { montar, hilo, borrador, responder, conversacionPresupuesto };
