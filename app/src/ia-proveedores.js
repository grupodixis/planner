// Proveedores de IA (Recursos › IA › Proveedor de IA): la clave de API de Anthropic, OpenAI o Google.
//  · Solo quien tiene el permiso «usuarios». La clave se guarda CIFRADA (AES-256-GCM, misma clave de
//    servidor que el correo: fuera de la base de datos) y nunca vuelve al navegador: solo «…abcd».
//  · «Probar» pide la lista de modelos al proveedor (no gasta tokens) y la guarda para elegir modelo.
//  · Si en el panel no hay clave, vale la del entorno (ANTHROPIC_API_KEY, OPENAI_API_KEY, GEMINI_API_KEY).
//  · claveDe() / activo() son lo que usará el asistente (fase 2).
const { query } = require('./db');
const { cifrar, descifrar } = require('./correo');

// Modelos que no sirven para un asistente de texto con herramientas
const RARO = /robotic|embed|aqa|image|imagen|vision|audio|tts|speech|transcri|realtime|live|native|search|veo|lyria|learnlm|gemma|computer-use|moderation|dall|whisper|babbage|davinci|codex/i;
// Orden: estables antes que preview/exp, versión más nueva primero, y dentro: flash, pro, flash-lite…
const version = (id) => Number((id.match(/(\d+(?:\.\d+)?)/) || [0, 0])[1]);
const peso = (id) => (/preview|exp/.test(id) ? 100 : 0) + (/-\d{3,}|\d{4}-\d\d/.test(id) ? 10 : 0) + (/lite|nano|-mini/.test(id) ? 2 : /pro/.test(id) ? 1 : 0);
const orden = (a, b) => (peso(a) >= 100) - (peso(b) >= 100) || version(b) - version(a) || peso(a) - peso(b) || a.localeCompare(b);
/* El modelo más fuerte de una lista (para agentes que piensan mucho, como el Proyectista): manda la gama (opus / pro /
   gpt sin mini > sonnet / flash > haiku / lite / mini), luego la versión, y a igualdad, el estable antes que el preview. */
const gama = (id) => (/opus|-pro\b|-pro-|^o\d|gpt-\d(?:\.\d)?$/.test(id) && !/lite|-mini|nano/.test(id) ? 3 : /lite|nano|-mini|haiku/.test(id) ? 1 : 2);
const fuerza = (id) => gama(id) * 100 + version(id) * 10 - (/preview|exp/.test(id) ? 4 : 0) - (/-\d{3,}|\d{4}-\d\d/.test(id) ? 1 : 0);
// el equilibrado (sonnet / flash sin lite / gpt de gama media): para los agentes que hacen muchas llamadas cortas
function equilibrado(lista) { return preferido(lista, 'medio') || [...(lista || [])].filter((m) => !RARO.test(m) && gama(m) === 2).sort((a, b) => fuerza(b) - fuerza(a) || a.localeCompare(b))[0] || masFuerte(lista); }
/* Las familias nuevas ya no llevan pro/flash en el nombre (Gemini 4: carbon, neon, hydrogen, argon): orden conocido, de
   preferido a menos, para «fuerte» (leer expedientes y diseñar: Neon antes que Carbon, que es lento y el doble de caro) y
   para «equilibrado» (muchas llamadas cortas con herramientas). Si no hay ninguno, la regla general. (7-12-2026) */
const PREFIERE = {
  fuerte: [/^gemini-4-neon$/, /^gemini-4-carbon$/, /^gemini-4-argon$/, /^gemini-4-hydrogen$/],
  medio: [/^gemini-4-hydrogen$/, /^gemini-3\.8-flash$/, /^gemini-4-neon$/],
};
const preferido = (lista, tipo) => { for (const re of PREFIERE[tipo]) { const m = (lista || []).find((x) => re.test(x)); if (m) return m; } return null; };
function masFuerte(lista) { return preferido(lista, 'fuerte') || [...(lista || [])].filter((m) => !RARO.test(m)).sort((a, b) => fuerza(b) - fuerza(a) || a.localeCompare(b))[0] || null; }

const PROV = {
  anthropic: {
    nombre: 'Anthropic (Claude)', env: 'ANTHROPIC_API_KEY', consola: 'https://console.anthropic.com/settings/keys',
    modelos: ['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5'], def: 'claude-sonnet-5-5',
    async listar(k) {
      const r = await pedir('https://api.anthropic.com/v1/models?limit=100', { 'x-api-key': k, 'anthropic-version': '2023-06-01' });
      return (r.data || []).map((m) => m.id);
    },
  },
  openai: {
    nombre: 'OpenAI (ChatGPT)', env: 'OPENAI_API_KEY', consola: 'https://platform.openai.com/api-keys',
    modelos: [], def: '',
    async listar(k) {
      const r = await pedir('https://api.openai.com/v1/models', { authorization: `Bearer ${k}` });
      return (r.data || []).map((m) => m.id).filter((id) => /^(gpt|o\d|chatgpt)/.test(id) && !RARO.test(id) && !/instruct|0301|0613/.test(id)).sort(orden);
    },
  },
  google: {
    nombre: 'Google (Gemini)', env: 'GEMINI_API_KEY', consola: 'https://aistudio.google.com/app/apikey',
    modelos: [], def: '',
    async listar(k) {
      const r = await pedir('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { 'x-goog-api-key': k });
      return (r.models || []).filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
        .map((m) => String(m.name).replace(/^models\//, '')).filter((id) => /^gemini/.test(id) && !RARO.test(id)).sort(orden);
    },
  },
};

async function pedir(url, headers) {
  let r;
  try { r = await fetch(url, { headers, signal: AbortSignal.timeout(12000) }); }
  catch (e) { throw new Error(`No se pudo conectar con el proveedor (${e.cause?.code || e.name})`); }
  let j = {}; try { j = await r.json(); } catch { /* sin cuerpo */ }
  if (r.status === 401 || r.status === 403) throw new Error('La clave no es válida o no tiene permiso');
  if (r.status === 400 && /api.?key/i.test(JSON.stringify(j))) throw new Error('La clave no es válida');
  if (r.status === 429) throw new Error('El proveedor dice que se ha pasado el límite o no hay saldo (429)');
  if (!r.ok) throw new Error(`El proveedor respondió ${r.status}: ${j.error?.message || ''}`.trim());
  return j;
}

const fallo = (s, m) => Object.assign(new Error(m), { status: s });
async function leer() {
  const { rows } = await query(`SELECT valor FROM ajustes WHERE clave = 'ia_proveedores'`);
  let v = {}; try { v = rows.length ? (typeof rows[0].valor === 'string' ? JSON.parse(rows[0].valor) : rows[0].valor) : {}; } catch { v = {}; }
  return { activo: v.activo || null, p: v.p || {} };
}
async function guardar(v) {
  await query(`INSERT INTO ajustes (clave, valor) VALUES ('ia_proveedores', $1)
    ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor`, [JSON.stringify(v)]);
}

function claveGuardada(c) {
  if (!c?.clave) return null;
  try { return descifrar(c.clave); } catch { console.error('IA: no se pudo descifrar una clave guardada (¿cambió la clave del servidor?)'); return null; }
}
async function claveDe(id) {
  const v = await leer();
  return claveGuardada(v.p[id]) || process.env[PROV[id]?.env] || null;
}
// Proveedor y modelo con los que trabajará el asistente (o null si no hay nada configurado)
// Modelo de reserva (si el principal está saturado): el elegido o, si no, el «flash/sonnet/gpt» estable que no sea el principal
const ESTABLE = (m) => !/preview|exp|lite|-mini|nano/.test(m);
function reservaDe(id, c, modelo) {
  if (c.reserva === '-') return null;
  if (c.reserva && c.reserva !== modelo) return c.reserva;
  const lista = [...new Set([...(c.modelos || []), ...PROV[id].modelos])].filter((m) => m !== modelo);
  return lista.find((m) => /flash|sonnet|gpt/.test(m) && ESTABLE(m)) || lista.find(ESTABLE) || null;
}
async function activo() {
  const v = await leer();
  const id = v.activo && PROV[v.activo] ? v.activo : Object.keys(PROV).find((k) => claveGuardada(v.p[k]) || process.env[PROV[k].env]);
  if (!id) return null;
  const clave = claveGuardada(v.p[id]) || process.env[PROV[id].env];
  if (!clave) return null;
  const modelo = v.p[id]?.modelo || PROV[id].def;
  return { proveedor: id, modelo, reserva: reservaDe(id, v.p[id] || {}, modelo), clave };
}

/* ---------- Modelo por tarea (Recursos › IA): las tareas que piensan mucho no tienen por qué usar el modelo del asistente ----------
   ajustes.clave = 'ia_tareas' → { compositor: { modelo } }. Sin modelo elegido, la recomendación de la tarea (p. ej. el más fuerte). */
const TAREAS = {
  compositor: { nombre: 'Compositor', que: 'Pasa un presupuesto o un encargo a proyecto: partidas, OTs, tareas y horas. Piensa mucho en una sola llamada larga.', recomienda: 'fuerte' },
  recepcion_revisar: { nombre: 'Recepción: revisar acta y certificados', que: 'Comprueba que el acta de recepción y los certificados de buena ejecución firmados tienen todo lo que pide la clasificación (firmas, sellos, visto bueno, importes). Lee PDF escaneados.', recomienda: 'medio' },
  leads_estimar: { nombre: 'Leads: importe estimado', que: 'Estima de un vistazo cuánto puede valer cada lead (rango en k€), su plazo de oferta y la obra. Llamada corta y barata.', recomienda: 'rapido' },
};
async function leerTareas() {
  const { rows: [a] } = await require('./db').query(`SELECT valor FROM ajustes WHERE clave = 'ia_tareas'`).catch(() => ({ rows: [] }));
  let v = a?.valor; if (typeof v === 'string') { try { v = JSON.parse(v); } catch { v = null; } }
  return v && typeof v === 'object' ? v : {};
}
async function modelosDelActivo(cfg) {
  const v = await leer();
  return [...new Set([...(v.p[cfg.proveedor]?.modelos || []), ...(PROV[cfg.proveedor]?.modelos || [])])];
}
function recomendado(tarea, modelos, cfg) {
  const t = TAREAS[tarea];
  if (t?.recomienda === 'rapido') return cfg?.modelo || [...(modelos || [])].filter((m) => !RARO.test(m)).sort((a, b) => fuerza(a) - fuerza(b) || a.localeCompare(b))[0] || null;
  return (t?.recomienda === 'fuerte' ? masFuerte(modelos) : t?.recomienda === 'medio' ? equilibrado(modelos) : null) || cfg?.modelo || null;
}
// El proveedor y modelo con los que trabaja una tarea
async function paraTarea(tarea) {
  const cfg = await activo();
  if (!cfg) return null;
  const elegido = (await leerTareas())[tarea]?.modelo;
  const modelo = elegido || recomendado(tarea, await modelosDelActivo(cfg), cfg);
  return { ...cfg, modelo, reserva: modelo === cfg.modelo ? cfg.reserva : (cfg.modelo || cfg.reserva) };
}

async function vista() {
  const v = await leer();
  const act = await activo();
  return {
    activo: act?.proveedor || null,
    proveedores: Object.entries(PROV).map(([id, d]) => {
      const c = v.p[id] || {};
      const guardada = !!c.clave;
      const env = !guardada && !!process.env[d.env];
      return {
        id, nombre: d.nombre, consola: d.consola,
        configurada: guardada || env, origen: guardada ? 'panel' : env ? 'servidor' : null,
        final: guardada ? c.final : env ? `…${String(process.env[d.env]).slice(-4)}` : null,
        modelo: c.modelo || d.def, modelos: [...new Set([...(c.modelos || []), ...d.modelos])],
        reserva: c.reserva || null, reserva_auto: c.reserva ? null : reservaDe(id, c, c.modelo || d.def),
        guardada_por: c.por || null, guardada_en: c.en || null, prueba: c.prueba || null,
      };
    }),
  };
}

async function probar(id, usuario) {
  const d = PROV[id]; if (!d) throw fallo(404, 'Proveedor desconocido');
  const k = await claveDe(id);
  if (!k) throw fallo(400, 'Primero guarda una clave');
  const v = await leer(); const c = v.p[id] || (v.p[id] = {});
  try {
    const modelos = (await d.listar(k)).slice(0, 80);
    c.modelos = modelos;
    // Modelo por defecto (o si el elegido solo no está en la lista; lo elegido a mano no se toca nunca): el primero, que es el estable más nuevo
    if (modelos.length && (!c.modelo || (c.modelo_auto !== false && (c.modelo_auto || !modelos.includes(c.modelo))))) {
      const def = d.def && modelos.includes(d.def) ? d.def : modelos.find((m) => /flash|sonnet|gpt/.test(m) && !/lite|-mini|nano|preview|exp/.test(m)) || modelos[0];
      c.modelo = def; c.modelo_auto = true;
    }
    c.prueba = { ok: true, en: new Date().toISOString(), por: usuario.nombre, msg: `Conecta · ${modelos.length} modelos disponibles` };
  } catch (e) {
    c.prueba = { ok: false, en: new Date().toISOString(), por: usuario.nombre, msg: e.message };
  }
  await guardar(v);
  return c.prueba;
}

function montar(app, asyncH, auth) {
  const admin = auth.permiso('usuarios');
  app.get('/api/ia/proveedores', admin, asyncH(async (req, res) => res.json(await vista())));

  // Modelo por tarea
  app.get('/api/ia/tareas', admin, asyncH(async (req, res) => {
    const cfg = await activo(); const elegidos = await leerTareas();
    const modelos = cfg ? await modelosDelActivo(cfg) : [];
    res.json({ proveedor: cfg?.proveedor || null, modelo_asistente: cfg?.modelo || null, modelos,
      tareas: Object.entries(TAREAS).map(([id, t]) => ({ id, nombre: t.nombre, que: t.que, elegido: elegidos[id]?.modelo || null, recomendado: recomendado(id, modelos, cfg) })) });
  }));
  app.put('/api/ia/tareas/:id', admin, asyncH(async (req, res) => {
    const id = req.params.id; if (!TAREAS[id]) throw fallo(404, 'Tarea desconocida');
    const m = req.body?.modelo ? String(req.body.modelo).trim() : '';
    if (m && !/^[\w.:/-]{2,80}$/.test(m)) throw fallo(400, 'Nombre de modelo no válido');
    const v = await leerTareas();
    if (m) v[id] = { modelo: m }; else delete v[id];
    await require('./db').query(`INSERT INTO ajustes (clave, valor) VALUES ('ia_tareas', $1) ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor`, [JSON.stringify(v)]);
    res.json({ ok: true });
  }));

  app.put('/api/ia/proveedores/:id', admin, asyncH(async (req, res) => {
    const id = req.params.id; const d = PROV[id]; if (!d) throw fallo(404, 'Proveedor desconocido');
    const b = req.body || {}; const v = await leer(); const c = v.p[id] || (v.p[id] = {});
    if (b.borrar_clave) {
      v.p[id] = { modelo: c.modelo };
      if (v.activo === id) v.activo = null;
    } else if (b.clave != null) {
      const k = String(b.clave).trim();
      if (k.length < 20 || k.length > 400 || /\s/.test(k)) throw fallo(400, 'Eso no parece una clave de API (sin espacios, 20+ caracteres)');
      Object.assign(c, { clave: cifrar(k), final: `…${k.slice(-4)}`, por: req.usuario.nombre, en: new Date().toISOString(), prueba: null });
      if (!v.activo) v.activo = id;
    }
    if (b.reserva != null) {
      const m = String(b.reserva).trim();
      if (m && m !== '-' && !/^[\w.:/-]{2,80}$/.test(m)) throw fallo(400, 'Nombre de modelo no válido');
      v.p[id].reserva = m || undefined;
    }
    if (b.modelo != null) {
      const m = String(b.modelo).trim();
      if (m && !/^[\w.:/-]{2,80}$/.test(m)) throw fallo(400, 'Nombre de modelo no válido');
      v.p[id].modelo = m || undefined; v.p[id].modelo_auto = false;
    }
    await guardar(v);
    // Al guardar una clave nueva se prueba al momento
    if (b.clave != null && !b.borrar_clave) await probar(id, req.usuario);
    res.json(await vista());
  }));

  app.put('/api/ia/proveedor-activo', admin, asyncH(async (req, res) => {
    const id = req.body?.proveedor; if (!PROV[id]) throw fallo(400, 'Proveedor desconocido');
    if (!(await claveDe(id))) throw fallo(400, 'Ese proveedor no tiene clave');
    const v = await leer(); v.activo = id; await guardar(v);
    res.json(await vista());
  }));

  app.post('/api/ia/proveedores/:id/probar', admin, asyncH(async (req, res) => {
    await probar(req.params.id, req.usuario);
    res.json(await vista());
  }));

  // Probar si el modelo activo BUSCA DE VERDAD en internet. Se le pregunta algo que no puede saber de memoria y se
  // mira si queda rastro de la busqueda. Se prueban varias formas de pedir la herramienta porque cada familia de
  // modelos la llama de una manera y algunas la aceptan sin usarla.
  const VARIANTES = [
    { nombre: 'googleSearch + pensar alto', tool: { googleSearch: {} }, pensar: 'high' },
    { nombre: 'google_search + pensar alto', tool: { google_search: {} }, pensar: 'high' },
    { nombre: 'googleSearch + pensar medio', tool: { googleSearch: {} }, pensar: 'medium' },
    { nombre: 'googleSearch sin pensar', tool: { googleSearch: {} }, pensar: null },
    { nombre: 'google_search_retrieval', tool: { google_search_retrieval: {} }, pensar: 'high' },
  ];
  app.post('/api/ia/probar-busqueda', admin, asyncH(async (req, res) => {
    const cfg = await activo();
    if (!cfg?.clave) throw fallo(400, 'No hay ningun proveedor de IA configurado');
    if (cfg.proveedor !== 'google') throw fallo(400, 'De momento esta prueba solo vale para Google (Gemini)');
    const iaChat = require('./ia-chat');
    const url = `${process.env.IA_GEMINI_URL || 'https://generativelanguage.googleapis.com'}/v1beta/models/${encodeURIComponent(cfg.modelo)}:generateContent`;
    const pregunta = 'Dime el titular principal que hay AHORA MISMO en la portada de https://www.menorca.info y de que pagina exacta lo has sacado.';
    const salida = [];
    for (const v of VARIANTES) {
      const t0 = Date.now();
      const cuerpo = {
        systemInstruction: { parts: [{ text: 'Busca en internet antes de responder. No contestes de memoria.' }] },
        contents: [{ role: 'user', parts: [{ text: pregunta }] }],
        tools: [v.tool],
        generationConfig: { maxOutputTokens: 1200, ...(v.pensar ? { thinkingConfig: { thinkingLevel: v.pensar } } : {}) },
      };
      try {
        const j = await iaChat.post(url, { 'x-goog-api-key': cfg.clave }, cuerpo, 120000);
        const gm = j.candidates?.[0]?.groundingMetadata;
        const partes = j.candidates?.[0]?.content?.parts || [];
        salida.push({ variante: v.nombre, segundos: Math.round((Date.now() - t0) / 1000), error: null,
          busquedas: (gm?.webSearchQueries || []).slice(0, 6),
          paginas: [...new Set((gm?.groundingChunks || []).map((c) => c.web?.uri).filter(Boolean))].slice(0, 6),
          respuesta: partes.filter((x) => x.text && !x.thought).map((x) => x.text).join('').slice(0, 300) });
      } catch (e) { salida.push({ variante: v.nombre, segundos: Math.round((Date.now() - t0) / 1000), error: e.message.slice(0, 200) }); }
    }
    res.json({ proveedor: cfg.proveedor, modelo: cfg.modelo, pruebas: salida });
  }));
}

module.exports = { montar, claveDe, activo, paraTarea, PROV, vista, masFuerte, equilibrado };
