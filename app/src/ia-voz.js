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
- Cuando prepares un cambio (imprevisto, recordatorio, cliente, obra…), di en una frase lo que has preparado y que lo confirme pulsando ✔ en la tarjeta de la pantalla. NUNCA digas que ya está guardado.
- «Recuérdame…», «hay que pedir…», «apunta que…» → crear_recordatorio. «He tenido una reunión de media hora», «hemos parado por una avería» → apuntar_imprevisto.
- Si te piden algo que no puedes hacer, dilo y en qué pantalla se hace.
- Cuando la persona se despida o diga que ya está, despídete en una frase.
${previo ? `\nLA CONEXIÓN SE CORTÓ y la conversación YA HABÍA EMPEZADO: no vuelvas a saludar; sigue donde ibais. Lo hablado:\n${previo}` : ''}`;
}

// Herramientas en el formato de Gemini Live (tipos en mayúsculas, sin campos que no admite)
function declaraciones(herr) {
  const tipo = (t) => String(t || 'string').toUpperCase();
  return [{ functionDeclarations: herr.map((h) => {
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
      realtimeInputConfig: { automaticActivityDetection: { silenceDurationMs: 700 } }, contextWindowCompression: { slidingWindow: {} } };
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
