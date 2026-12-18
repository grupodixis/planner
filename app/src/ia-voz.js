// 🎙 Asistente por voz (✨ › 🎙 Hablar): una conversación en tiempo real con Sara, la asistente de Planéalo (Gemini Live).
//  · Como la entrevista de selección (src/rrhh-voz.js): el navegador habla con Gemini por WebSocket con un token efímero
//    que da este servidor (la clave no sale de aquí). Las instrucciones y las herramientas van fijadas en el token.
//  · Las herramientas son las del asistente escrito (src/ia.js, canal «app»), con los permisos de quien habla: cuando
//    Gemini pide una, el navegador la manda aquí, se ejecuta como esa persona y la respuesta vuelve a Gemini.
//  · Los CAMBIOS (imprevistos, recordatorios, clientes, obras…) salen como tarjeta con ✔ Confirmar en la pantalla: la
//    voz nunca guarda nada sola.
//  · Lo hablado queda como una conversación más del asistente (🕘), con sus tarjetas.
const { query } = require('./db');
const auth = require('./auth');
const ia = require('./ia');

const fallo = (status, msg) => Object.assign(new Error(msg), { status });
const WS = () => process.env.IA_GEMINI_WS || 'wss://generativelanguage.googleapis.com';
const MINUTOS = 14;              // las sesiones de solo audio de Gemini duran como mucho 15
const MAX_RESULTADO = 9000;      // lo que Gemini ve de cada herramienta (la voz necesita poco)

function instrucciones(usuario, pagina, previo) {
  const base = require('./ia-chat').sistema(usuario, pagina);
  return `${base}

AHORA HABLAS POR VOZ, EN TIEMPO REAL
- Eres Sara, la asistente de Planéalo. Hablas en español de España, cercana y profesional, con frases cortas, como un compañero de la oficina por teléfono. Tutea.
- Responde en una o dos frases. Nada de listas largas, tablas, enlaces ni formato: se oye, no se lee. Si hay muchos datos, di lo importante y ofrece contar más.
- Los códigos dilos claros («la OT cincuenta y ocho punto cero tres»). Las fechas, como se dicen («el martes dieciséis»).
- Si no entiendes algo o falta un dato necesario (qué proyecto, cuántos minutos, para quién), pregúntalo en una frase antes de preparar nada.
- CONVERSA: es un diálogo, no un formulario. Si falta algo (qué proyecto, qué OT, cuántas horas, para quién), pregúntalo de uno en uno. Si hay varias opciones, díselas («¿la de Cala Blanca o la de Juzgados?»). Si no encuentras algo, prueba por alias o por un trozo del nombre antes de rendirte.
- CAMBIOS (imprevisto, recordatorio, tarea en una OT, cliente, obra…): al prepararlo, sale una tarjeta en la pantalla. Léele en una frase lo importante y pregunta «¿lo confirmo?». Si dice claramente que sí («sí», «vale», «confírmalo», «adelante»), llama a confirmar_cambio con su propuesta_id; si dice que no o quiere cambiar algo, llama a cancelar_cambio y prepara otro con lo corregido. También puede pulsar ✔ en la tarjeta. NUNCA digas que está guardado hasta que confirmar_cambio diga que está hecho.
- Lo apuntado va a su 📥 Inbox; los recordatorios quedan en 📋 Mis pendientes y avisan al móvil a la hora indicada: díselo.
- «Apunta…», «anota…», «al inbox», lo que ya ha hecho («hoy de 9 a 13 estuve en…») o información suelta → apuntar_inbox (queda en su 📥 Inbox, con sus palabras). «Recuérdame…», «ponme un pendiente de…», «mañana a las 9 llamar a…» → crear_recordatorio. «He tenido una reunión de media hora», «hemos parado por una avería» → apuntar_imprevisto.
- Si te piden algo que no puedes hacer, dilo y en qué pantalla se hace.
- Cuando la persona se despida o diga que ya está, despídete en una frase.
${previo ? `\nLA CONEXIÓN SE CORTÓ y la conversación YA HABÍA EMPEZADO: no vuelvas a saludar; sigue donde ibais. Lo hablado:\n${previo}` : ''}`;
}

// Solo por voz: confirmar o cancelar de palabra un cambio preparado en esta conversación
const VOZ = [
  { nombre: 'confirmar_cambio', descripcion: 'Guarda un cambio preparado (su tarjeta) SOLO cuando la persona acaba de decir claramente que sí lo confirma. Devuelve si quedó hecho.', entrada: { propuesta_id: { type: 'number', description: 'propuesta_id que devolvió la herramienta que lo preparó' } }, requeridos: ['propuesta_id'] },
  { nombre: 'cancelar_cambio', descripcion: 'Descarta un cambio preparado cuando la persona dice que no o quiere cambiarlo.', entrada: { propuesta_id: { type: 'number' } }, requeridos: ['propuesta_id'] },
];
const pal = (re) => new RegExp(`(?<![\\p{L}])(?:${re})(?![\\p{L}])`, 'iu');
const SI = pal('s[ií]|vale|ok|okay|de acuerdo|confirm\\p{L}*|adelante|hazlo|gu[aá]rd\\p{L}*|perfecto|correcto|eso es|venga|claro');
const NO_ = pal('no|espera|cambia|mejor no|cancela');
const SI_SOLO = pal('s[ií]');

// Herramientas en el formato de Gemini Live (tipos en mayúsculas, sin campos que no admite)
function declaraciones(herr) {
  const tipo = (t) => String(t || 'string').toUpperCase();
  return [{ functionDeclarations: [...herr, ...VOZ].map((h) => {
    const props = Object.entries(h.entrada || {});
    return { name: h.nombre, description: String(h.descripcion || '').slice(0, 900),
      ...(props.length ? { parameters: { type: 'OBJECT', properties: Object.fromEntries(props.map(([k, d]) => [k, { type: tipo(d.type) === 'OBJECT' || tipo(d.type) === 'ARRAY' ? 'STRING' : tipo(d.type), ...(d.description ? { description: String(d.description).slice(0, 300) } : {}), ...(d.enum ? { enum: d.enum } : {}) }])),
        ...(h.requeridos?.length ? { required: h.requeridos } : {}) } } : {}) };
  }) }];
}

const limpiarConv = (cv) => (Array.isArray(cv) ? cv : []).slice(0, 300).map((x) => ({ rol: x?.rol === 'ia' ? 'ia' : 'usuario', texto: String(x?.texto || '').trim().slice(0, 4000) })).filter((x) => x.texto);

async function conversacionDe(usuario, id) {
  const { rows: [c] } = await query('SELECT * FROM ia_conversaciones WHERE id = $1 AND usuario_id = $2', [Number(id), usuario.id]);
  if (!c) throw fallo(404, 'Conversación no encontrada');
  return c;
}

// Lo hablado queda en ia_mensajes (marcado como voz) y las tarjetas se cuelgan del último mensaje de la IA
async function guardarConversacion(conv, cv) {
  if (!cv.length) return;
  await query(`DELETE FROM ia_mensajes WHERE conversacion_id = $1 AND pagina = '🎙 voz'`, [conv.id]);
  let ultimaIA = null;
  for (const m of cv) {
    const { rows: [x] } = await query(`INSERT INTO ia_mensajes (conversacion_id, rol, texto, pagina, estado) VALUES ($1, $2, $3, '🎙 voz', 'hecho') RETURNING id`, [conv.id, m.rol, m.texto]);
    if (m.rol === 'ia') ultimaIA = x.id;
  }
  if (ultimaIA) await query('UPDATE ia_propuestas SET mensaje_id = $2 WHERE conversacion_id = $1 AND (mensaje_id IS NULL OR mensaje_id NOT IN (SELECT id FROM ia_mensajes))', [conv.id, ultimaIA]);
  await query('UPDATE ia_conversaciones SET actualizado = now() WHERE id = $1', [conv.id]);
}

function montar(app, asyncH) {
  const usar = auth.permiso('ia', 'usuarios');

  app.post('/api/ia/voz/sesion', usar, asyncH(async (req, res) => {
    const aj = await ia.ajustesIA();
    if (!aj.activo || !aj.canales.app) throw fallo(503, 'El asistente está apagado (Recursos › IA)');
    const clave = await require('./ia-proveedores').claveDe('google');
    if (!clave) throw fallo(503, 'La voz necesita una clave de Google Gemini (Recursos › IA › Proveedor)');
    const rv = require('./rrhh-voz');
    const modelo = await rv.modeloVoz(clave);
    const voz = (await require('./rrhh').ajustes().catch(() => ({}))).voz_nombre || 'Kore';
    // la conversación: nueva o la que se corta y se reanuda
    let conv; let previo = '';
    if (req.body?.conversacion_id) {
      conv = await conversacionDe(req.usuario, req.body.conversacion_id);
      const cv = limpiarConv(req.body?.conversacion);
      previo = cv.map((x) => `${x.rol === 'ia' ? 'Sara' : req.usuario.nombre}: ${x.texto}`).join('\n').slice(-5000);
    } else {
      const ahora = new Date().toLocaleString('es-ES', { timeZone: 'Europe/Madrid', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
      ({ rows: [conv] } = await query('INSERT INTO ia_conversaciones (usuario_id, titulo) VALUES ($1, $2) RETURNING *', [req.usuario.id, `🎙 Por voz · ${ahora}`]));
    }
    const herr = await require('./ia-chat').catalogo(req.usuario);
    const pagina = String(req.body?.pagina || '').slice(0, 120);
    const setup = { model: `models/${modelo}`, generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voz } } } },
      systemInstruction: { parts: [{ text: instrucciones(req.usuario, pagina, previo) }] }, tools: declaraciones(herr), inputAudioTranscription: {}, outputAudioTranscription: {},
      realtimeInputConfig: { automaticActivityDetection: { silenceDurationMs: 1100 } }, contextWindowCompression: { slidingWindow: {} } };
    const tk = await rv.crearToken(clave, setup);
    const urls = [tk.version, ...['v1beta', 'v1alpha'].filter((v) => v !== tk.version)].map((v) => `${WS()}/ws/google.ai.generativelanguage.${v}.GenerativeService.BidiGenerateContentConstrained?access_token=${encodeURIComponent(tk.token)}`);
    res.json({ conversacion_id: conv.id, urls, setup, minutos: MINUTOS, inicio: previo ? '(Se ha reconectado: sigue donde ibais, sin volver a saludar.)' : `(${req.usuario.nombre.split(' ')[0]} acaba de abrir el asistente por voz. Salúdale en una frase corta y pregúntale qué necesita.)` });
  }));

  // Gemini pide herramientas: se ejecutan aquí, como quien habla (mismas reglas, registro y límites que el asistente escrito)
  app.post('/api/ia/voz/herramienta', usar, asyncH(async (req, res) => {
    const conv = await conversacionDe(req.usuario, req.body?.conversacion_id);
    const llamadas = (Array.isArray(req.body?.llamadas) ? req.body.llamadas : []).slice(0, 6);
    const out = [];
    for (const ll of llamadas) {
      const nombre = String(ll?.name || '');
      if (nombre === 'confirmar_cambio' || nombre === 'cancelar_cambio') {
        const id = Number(ll?.args?.propuesta_id);
        try {
          if (!Number.isInteger(id) || id <= 0) throw fallo(400, 'Falta propuesta_id: usa el que devolvió la herramienta que preparó el cambio');
          const { rows: [p] } = await query(`SELECT id FROM ia_propuestas WHERE id = $1 AND usuario_id = $2 AND conversacion_id = $3 AND estado = 'pendiente'`, [id, req.usuario.id, conv.id]);
          if (!p) throw fallo(409, 'Ese cambio no está pendiente en esta conversación');
          if (nombre === 'cancelar_cambio') {
            await query(`UPDATE ia_propuestas SET estado = 'cancelada', decidido_en = now() WHERE id = $1`, [id]);
            const { rows: [x] } = await query('SELECT id, titulo, campos, avisos, estado, error, enlace FROM ia_propuestas WHERE id = $1', [id]);
            out.push({ id: ll.id, name: nombre, response: { resultado: { cancelado: true } }, propuesta: x });
            continue;
          }
          // lo último que ha dicho la persona tiene que ser un «sí» (lo transcribe el navegador)
          const dicho = String(req.body?.ultimo || '').slice(-300);
          if (!SI.test(dicho) || (NO_.test(dicho) && !SI_SOLO.test(dicho))) throw fallo(409, `No he oído un «sí» claro (ha dicho: «${dicho || '…'}»). Pregúntale si lo confirma o que pulse ✔ en la tarjeta.`);
          const x = await require('./ia-chat').confirmarPropuesta(req.usuario, id, 'voz');
          out.push({ id: ll.id, name: nombre, response: { resultado: { hecho: true, titulo: x.titulo } }, propuesta: x });
        } catch (e) {
          const { rows: [x] } = await query('SELECT id, titulo, campos, avisos, estado, error, enlace FROM ia_propuestas WHERE id = $1 AND usuario_id = $2', [id, req.usuario.id]).catch(() => ({ rows: [] }));
          out.push({ id: ll.id, name: nombre, response: { error: e.message }, propuesta: x || null });
        }
        continue;
      }
      try {
        const datos = await ia.ejecutar(req.usuario, 'app', nombre, ll?.args || {}, { conversacion_id: conv.id });
        let propuesta = null;
        if (datos?.propuesta_id) {
          const { rows: [p] } = await query('SELECT id, titulo, campos, avisos, estado, error, enlace FROM ia_propuestas WHERE id = $1', [datos.propuesta_id]);
          propuesta = p || null;
        }
        const s = JSON.stringify(datos);
        out.push({ id: ll.id, name: nombre, response: { resultado: s.length > MAX_RESULTADO ? { aviso: 'Resultado recortado: resume lo principal', parcial: s.slice(0, MAX_RESULTADO) } : datos }, propuesta });
      } catch (e) {
        out.push({ id: ll.id, name: nombre, response: { error: e.message } });
      }
    }
    res.json({ respuestas: out });
  }));

  // Lo hablado (turno a turno y al final): queda como conversación del asistente
  app.post('/api/ia/voz/progreso', usar, asyncH(async (req, res) => {
    const conv = await conversacionDe(req.usuario, req.body?.conversacion_id);
    await guardarConversacion(conv, limpiarConv(req.body?.conversacion));
    res.json({ ok: true });
  }));
}

module.exports = { montar, instrucciones, declaraciones };
