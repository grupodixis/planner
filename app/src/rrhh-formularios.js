/* 🧑‍💼 Agente RRHH: rellena formularios oficiales en PDF (autorizaciones de AENA, altas, permisos…) por sí mismo.
   · Se sube el modelo en blanco una vez. Planéalo saca sus campos (nombre técnico, tipo, opciones, posición y el texto
     que tiene al lado) o, si es un PDF plano sin campos, el texto de cada página con su posición.
   · Al pedir «rellenar para estas personas (y esta obra)», el agente lee el PDF, entiende qué pide cada casilla y la
     rellena con los datos de Planéalo: los de la persona (datos personales y su documentación vigente), los de la
     empresa, los de la obra y la fecha. Lo que no sabe lo deja vacío y lo dice; no inventa. Firmas y sellos, vacíos.
   · El PDF no se altera: se escriben solo los campos (o, en uno plano, texto encima como anotación) y se guarda como
     actualización incremental; el original queda intacto byte a byte, con sus sellos y firmas.
   · Aprende: la «receta» (de dónde sale cada campo) y las correcciones de quien revisa se guardan con el modelo y se
     le pasan la vez siguiente. */
const { query } = require('./db');
const auth = require('./auth');

const fallo = (status, msg) => Object.assign(new Error(msg), { status });
const texto = (v, n = 500) => (v == null ? null : String(v).trim().slice(0, n) || null);
const hoyMadrid = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
let mupdf = null;
const cargar = async () => (mupdf ||= await import('mupdf'));

// datos personales del operario (los que piden los formularios); los rellena RRHH o la IA al leer el DNI
const DATOS = { dni: 'DNI / NIE', nombre: 'Nombre', apellidos: 'Apellidos', nacimiento: 'Fecha de nacimiento', sexo: 'Sexo', nacionalidad: 'Nacionalidad',
  lugar_nacimiento: 'Lugar de nacimiento', domicilio: 'Domicilio', cp: 'Código postal', localidad: 'Localidad', provincia: 'Provincia',
  telefono: 'Teléfono', email: 'Correo', nss: 'Nº Seguridad Social', puesto: 'Puesto', alta: 'Fecha de alta en la empresa',
  carnet_conducir: 'Carnet de conducir (clase)', matricula: 'Matrícula del vehículo' };
const FECHAS = ['nacimiento', 'alta'];

let listo = null;
function preparar() {
  if (!listo) listo = (async () => {
    await query(`CREATE TABLE IF NOT EXISTS operario_datos (recurso_id INT PRIMARY KEY REFERENCES recursos(id) ON DELETE CASCADE,
      ${Object.keys(DATOS).map((k) => `${k} ${FECHAS.includes(k) ? 'DATE' : 'TEXT'}`).join(', ')}, actualizado TIMESTAMPTZ NOT NULL DEFAULT now())`);
    await query(`CREATE TABLE IF NOT EXISTS formularios (id SERIAL PRIMARY KEY, nombre TEXT NOT NULL, organismo TEXT, archivo_id INT REFERENCES archivos(id) ON DELETE SET NULL,
      campos JSONB, plano BOOLEAN NOT NULL DEFAULT FALSE, paginas INT, interpretacion TEXT, receta JSONB, colocar JSONB, aprendido JSONB NOT NULL DEFAULT '[]',
      activo BOOLEAN NOT NULL DEFAULT TRUE, creado_por INT REFERENCES usuarios(id) ON DELETE SET NULL, creado TIMESTAMPTZ NOT NULL DEFAULT now())`);
    await query(`CREATE TABLE IF NOT EXISTS formulario_rellenos (id SERIAL PRIMARY KEY, formulario_id INT NOT NULL REFERENCES formularios(id) ON DELETE CASCADE,
      recurso_id INT REFERENCES recursos(id) ON DELETE SET NULL, obra_id INT, instrucciones TEXT, valores JSONB, faltan JSONB, dudas TEXT,
      archivo_id INT REFERENCES archivos(id) ON DELETE SET NULL, estado TEXT NOT NULL DEFAULT 'preparando', error TEXT, modelo TEXT, revisado_por INT,
      creado_por INT REFERENCES usuarios(id) ON DELETE SET NULL, creado TIMESTAMPTZ NOT NULL DEFAULT now())`);
  })().catch((e) => { listo = null; throw e; });
  return listo;
}

/* ---------- Analizar el modelo ---------- */
async function analizar(buf) {
  const m = await cargar();
  let doc;
  try { doc = m.Document.openDocument(buf, 'application/pdf').asPDF(); } catch { throw fallo(400, 'No se puede abrir el PDF'); }
  if (!doc) throw fallo(400, 'No es un PDF');
  if (doc.needsPassword()) throw fallo(400, 'El PDF pide contraseña para abrirlo');
  const n = doc.countPages();
  const campos = []; const textos = [];
  for (let i = 0; i < n && i < 20; i++) {
    const p = doc.loadPage(i);
    let lineas = [];
    try {
      const st = JSON.parse(p.toStructuredText('preserve-whitespace').asJSON());
      lineas = st.blocks.flatMap((b) => (b.lines || []).map((l) => ({ t: String(l.text || '').trim(), x: Math.round(l.bbox.x), y: Math.round(l.bbox.y), w: Math.round(l.bbox.w), h: Math.round(l.bbox.h) }))).filter((l) => l.t);
    } catch { /* sin texto */ }
    textos.push({ pagina: i + 1, tam: p.getBounds().map(Math.round), lineas: lineas.slice(0, 400) });
    for (const w of p.getWidgets()) {
      const r = w.getRect().map(Math.round);
      // el texto que tiene al lado (a la izquierda en la misma altura, o justo encima): lo que una persona leería
      const cerca = lineas.filter((l) => (Math.abs((l.y + l.h / 2) - (r[1] + r[3]) / 2) < 12 && l.x + l.w <= r[0] + 6 && r[0] - (l.x + l.w) < 260)
        || (l.y + l.h <= r[1] + 4 && r[1] - (l.y + l.h) < 22 && l.x < r[2] && l.x + l.w > r[0] - 40))
        .sort((a, b) => Math.abs(a.y - r[1]) - Math.abs(b.y - r[1]) || (r[0] - a.x) - (r[0] - b.x)).slice(0, 2).map((l) => l.t);
      let tipo = w.getFieldType();
      if (w.isPushButton?.()) continue;
      if (w.isRadioButton?.()) tipo = 'radio'; else if (w.isCheckbox?.()) tipo = 'checkbox';
      campos.push({ nombre: w.getName(), tipo, pagina: i + 1, caja: r, etiqueta: cerca.join(' · ') || null,
        opciones: w.isChoice?.() ? w.getOptions() : undefined, max: w.isText?.() ? (w.getMaxLen() || undefined) : undefined,
        solo_lectura: w.isReadOnly?.() || undefined, valor: String(w.getValue() ?? '') || undefined });
    }
  }
  // un mismo nombre puede salir en varios widgets (radios, campos repetidos): uno por nombre, con sus opciones
  const porNombre = new Map();
  for (const c of campos) {
    const x = porNombre.get(c.nombre);
    if (!x) porNombre.set(c.nombre, { ...c, ...(c.tipo === 'radio' ? { opciones: [c.etiqueta || `opción ${1}`] } : {}) });
    else if (c.tipo === 'radio') x.opciones.push(c.etiqueta || `opción ${x.opciones.length + 1}`);
  }
  return { paginas: n, campos: [...porNombre.values()].filter((c) => !c.solo_lectura), textos, plano: !campos.length };
}

/* ---------- Datos que puede usar el agente ---------- */
async function datosPersona(recursoId) {
  await preparar();
  const { rows: [r] } = await query(`SELECT d.*, r.id, r.nombre AS r_nombre, r.categoria AS r_categoria, r.telefono AS r_telefono, r.email AS r_email
      FROM recursos r LEFT JOIN operario_datos d ON d.recurso_id = r.id WHERE r.id = $1`, [recursoId]);
  if (!r) return null;
  const docs = await require('./documentos').situacion('operario', { id: recursoId }).catch(() => []);
  const vigentes = (docs[0]?.lineas || []).flatMap((l) => l.documentos.map((x) => ({ tipo: l.tipo.nombre, titulo: x.titulo || undefined, numero: x.numero || undefined,
    emitido: x.emitido || undefined, vence: x.vence || undefined, situacion: x.situacion })));
  const p = { recurso_id: r.id, nombre_en_planealo: r.r_nombre, categoria: r.r_categoria || undefined };
  for (const k of Object.keys(DATOS)) if (r[k] != null && r[k] !== '') p[k] = FECHAS.includes(k) ? new Date(r[k]).toISOString().slice(0, 10) : r[k];
  if (!p.telefono && r.r_telefono) p.telefono = r.r_telefono;
  if (!p.email && r.r_email) p.email = r.r_email;
  if (!p.puesto && r.r_categoria) p.puesto = r.r_categoria;
  p.documentacion = vigentes;
  return p;
}
async function datosObra(obraId) {
  if (!obraId) return null;
  const { rows: [o] } = await query('SELECT * FROM obras WHERE id = $1', [obraId]);
  if (!o) return null;
  const out = {}; for (const [k, v] of Object.entries(o)) if (v != null && v !== '' && !/^(id|creado|actualizado|creado_por)$/.test(k) && typeof v !== 'object') out[k] = v;
  return out;
}

/* ---------- El agente ---------- */
const SIS = (f, plano) => `Eres el AGENTE DE RRHH de HAM Menorca (herrería y estructuras metálicas). Rellenas formularios oficiales en PDF
(autorizaciones de acceso de AENA, permisos, altas, solicitudes) con los datos que te paso, como lo haría una persona
de administración con cuidado. Te paso el PDF tal cual (míralo para entender qué pide cada casilla) y ${plano
    ? 'el texto de cada página con su posición (x, y, ancho, alto en puntos; origen arriba a la izquierda). Es un PDF PLANO, sin campos: tú decides DÓNDE escribir cada dato'
    : 'la lista de sus campos rellenables (nombre técnico, tipo, opciones, página, caja [x0,y0,x1,y1] y el texto que tiene al lado)'}.

Reglas:
- NUNCA inventes un dato. Si no está en los datos que te paso, deja el campo vacío y ponlo en «faltan» de esa persona.
- Firmas, sellos, «a rellenar por la administración / por AENA», y lo que deba rellenar otra persona: vacío.
- Formato que pida el formulario: fechas en dd/mm/aaaa salvo que el formulario indique otra cosa; respeta el máximo de
  caracteres; mayúsculas si el formulario lo pide; nombre y apellidos en el orden que pida.
- Casillas de marcar: true o false. Listas y opciones: exactamente una de las opciones que te paso.
- La fecha de la solicitud o de firma es hoy si el formulario la pide.
- Datos de la empresa solicitante: los de «empresa». De la obra o el lugar de trabajo: los de «obra».
${f.receta ? '- Ya has rellenado este formulario antes: sigue tu RECETA (de dónde sale cada campo) salvo que veas que estaba mal.\n' : ''}${(f.aprendido || []).length ? `- Lo que te ha corregido la persona que revisa (síguelo siempre):\n${f.aprendido.map((a) => `  · ${a}`).join('\n')}\n` : ''}
Devuelve SOLO un JSON:
{ "interpretacion": "qué es este formulario y para qué sirve, en una frase",
  "receta": [ { "campo": "${plano ? 'nombre que le das al dato (p. ej. «DNI»)' : 'nombre técnico del campo'}", "dato": "de dónde sale: persona.dni, persona.nombre + persona.apellidos, empresa.cif, obra.direccion, hoy, fijo: texto, o vacío (firma…)" } ],
  ${plano ? `"colocar": [ { "campo": "el mismo nombre de la receta", "pagina": 1, "x": 210, "y": 128, "ancho": 150, "alto": 14, "tamano": 10 } ],
  ` : ''}"personas": [ { "recurso_id": 12, "valores": { "${plano ? 'nombre de la receta' : 'nombre técnico'}": "valor" }, "faltan": ["dato que falta"], "dudas": "lo que no está claro o null" } ] }
${plano ? 'En «colocar», x e y son la esquina superior izquierda de donde se escribe (en puntos, origen arriba a la izquierda), dentro del hueco o la línea que corresponde, sin pisar el texto impreso.' : ''}`;

async function ejecutar(formularioId, rellenoIds, { recursoIds, obraId, instrucciones, usuario }) {
  const { rows: [f] } = await query('SELECT * FROM formularios WHERE id = $1', [formularioId]);
  const marcar = (estado, extra = {}) => query(`UPDATE formulario_rellenos SET estado = $2, error = $3 WHERE id = ANY($1)`, [rellenoIds, estado, extra.error || null]);
  try {
    const cfg = await require('./ia-proveedores').activo();
    const aj = await require('./ia').ajustesIA();
    if (!aj.activo || !cfg?.modelo) throw new Error(!aj.activo ? 'La IA está apagada' : 'Falta configurar el proveedor de IA');
    const a = await require('./archivos').leer(f.archivo_id);
    if (!a) throw new Error('El modelo ya no está');
    const personas = (await Promise.all(recursoIds.map(datosPersona))).filter(Boolean);
    const empresa = (await require('./compras').ajustes()).empresa || {};
    const contenido = JSON.stringify({
      hoy: hoyMadrid(), formulario: f.nombre, organismo: f.organismo || undefined, instrucciones_de_quien_lo_pide: instrucciones || undefined,
      ...(f.plano ? { texto_de_las_paginas: f.campos?.textos } : { campos: f.campos?.campos }),
      receta_anterior: f.receta || undefined, colocacion_anterior: f.plano ? f.colocar || undefined : undefined,
      empresa: { razon_social: empresa.razon_social, nombre_comercial: empresa.nombre_comercial || empresa.nombre, cif: empresa.cif, direccion: empresa.direccion,
        telefono: empresa.telefono, email: empresa.email_comercial || empresa.email, web: empresa.web },
      obra: await datosObra(obraId) || undefined,
      personas,
    });
    const archivos = [{ tipo: 'application/pdf', nombre: 'formulario.pdf', datos: a.datos }];
    const t0 = Date.now();
    const r = await require('./correo-ia').llamarIA({ ...cfg }, SIS(f, f.plano), contenido, archivos, { maxTokens: 12000, ms: 180000 });
    const d = r.datos || {};
    query(`INSERT INTO ia_registro (usuario_id, canal, herramienta, riesgo, args, ok, ms, resumen) VALUES ($1, 'app', 'rrhh_formulario', 'borrador', $2, true, $3, $4)`,
      [usuario?.id || null, JSON.stringify({ formulario: f.id, personas: recursoIds.length }), Date.now() - t0, String(d.interpretacion || f.nombre).slice(0, 200)]).catch(() => {});
    await query('UPDATE formularios SET interpretacion = COALESCE($2, interpretacion), receta = COALESCE($3, receta), colocar = COALESCE($4, colocar) WHERE id = $1',
      [f.id, texto(d.interpretacion, 500), Array.isArray(d.receta) ? JSON.stringify(d.receta) : null, f.plano && Array.isArray(d.colocar) ? JSON.stringify(d.colocar) : null]);
    const { rows: [f2] } = await query('SELECT * FROM formularios WHERE id = $1', [f.id]);
    const { rows: rellenos } = await query('SELECT * FROM formulario_rellenos WHERE id = ANY($1)', [rellenoIds]);
    for (const rel of rellenos) {
      const p = (d.personas || []).find((x) => Number(x.recurso_id) === rel.recurso_id) || {};
      try {
        const archivoId = await generar(f2, p.valores || {}, rel, usuario);
        await query(`UPDATE formulario_rellenos SET valores = $2, faltan = $3, dudas = $4, archivo_id = $5, estado = 'listo', modelo = $6 WHERE id = $1`,
          [rel.id, JSON.stringify(p.valores || {}), JSON.stringify(p.faltan || []), texto(p.dudas, 1000), archivoId, cfg.modelo]);
      } catch (e) { await query(`UPDATE formulario_rellenos SET estado = 'error', error = $2 WHERE id = $1`, [rel.id, e.message.slice(0, 300)]); }
    }
  } catch (e) {
    console.error('rrhh formulario', e.message);
    await marcar('error', { error: e.message.slice(0, 300) });
  }
}

// escribe los valores en una copia del modelo (actualización incremental) y la guarda como archivo
async function generar(f, valores, rel, usuario) {
  const m = await cargar();
  const a = await require('./archivos').leer(f.archivo_id);
  const doc = m.Document.openDocument(a.datos, 'application/pdf').asPDF();
  const quedan = new Map(Object.entries(valores || {}));
  if (!f.plano) {
    for (let i = 0; i < doc.countPages(); i++) {
      for (const w of doc.loadPage(i).getWidgets()) {
        const k = w.getName(); if (!quedan.has(k)) continue;
        const v = quedan.get(k);
        try {
          if (w.isCheckbox?.() && !w.isRadioButton?.()) {
            const on = v === true || /^(s[ií]|true|x|1|yes)$/i.test(String(v));
            const ahora = !['', 'Off'].includes(String(w.getValue() || ''));
            if (on !== ahora) w.toggle();
          } else if (w.isRadioButton?.()) {
            // se marca el botón cuya etiqueta cercana coincide con la opción elegida
            const r = w.getRect(); const p = doc.loadPage(i);
            const st = JSON.parse(p.toStructuredText('preserve-whitespace').asJSON());
            const cerca = st.blocks.flatMap((b) => b.lines || []).filter((l) => Math.abs((l.bbox.y + l.bbox.h / 2) - (r[1] + r[3]) / 2) < 12 && Math.abs(l.bbox.x - r[2]) < 200)
              .map((l) => String(l.text).trim().toLowerCase());
            if (v && cerca.some((t) => t.startsWith(String(v).trim().toLowerCase()) || String(v).trim().toLowerCase().startsWith(t)) && ['', 'Off'].includes(String(w.getValue() || ''))) w.toggle();
            continue;
          } else if (w.isChoice?.()) {
            if (v != null && v !== '') w.setChoiceValue(String(v));
          } else if (v != null && v !== '') {
            const max = w.getMaxLen(); w.setTextValue(max ? String(v).slice(0, max) : String(v));
          }
          w.update();
        } catch (e) { console.warn('rrhh campo', k, e.message); }
      }
    }
  } else {
    for (const c of f.colocar || []) {
      const v = valores[c.campo]; if (v == null || v === '' || v === false) continue;
      const pag = Math.max(1, Math.min(doc.countPages(), Number(c.pagina) || 1)) - 1;
      const p = doc.loadPage(pag);
      const tam = Math.max(6, Math.min(14, Number(c.tamano) || 10));
      const x = Number(c.x); const y = Number(c.y); if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      const txt = v === true ? 'X' : String(v);
      const an = Math.max(Number(c.ancho) || 0, txt.length * tam * 0.55 + 4); const al = Math.max(Number(c.alto) || 0, tam + 4);
      const an1 = p.createAnnotation('FreeText');
      an1.setRect([x, y, x + an, y + al]); an1.setContents(txt); an1.setDefaultAppearance('Helv', tam, [0]);
      try { an1.setBorderWidth?.(0); } catch { /* sin borde */ }
      an1.update();
    }
  }
  const buf = Buffer.from(doc.saveToBuffer('incremental').asUint8Array());
  const { rows: [r] } = await query(`SELECT nombre FROM recursos WHERE id = $1`, [rel.recurso_id]);
  const nombre = `${f.nombre} - ${r?.nombre || 'persona'}.pdf`.replace(/[^\p{L}\p{N} ._-]/gu, '').slice(0, 120);
  const { rows: [arch] } = await query(`INSERT INTO archivos (tipo, bytes, nombre, datos, creado_por, ref_tipo, ref_id) VALUES ('application/pdf', $1, $2, $3, $4, 'formulario', $5) RETURNING id`,
    [buf.length, nombre, buf, usuario?.id || null, rel.id]);
  if (rel.archivo_id) await query(`DELETE FROM archivos WHERE id = $1 AND ref_tipo = 'formulario'`, [rel.archivo_id]).catch(() => {});
  return arch.id;
}

/* ---------- API ---------- */
function montar(app, asyncH) {
  const ver = auth.permiso('documentos');
  app.get('/api/rrhh/datos-campos', ver, (req, res) => res.json(DATOS));
  app.get('/api/rrhh/operarios/:id/datos', ver, asyncH(async (req, res) => {
    await preparar();
    const { rows: [d] } = await query('SELECT * FROM operario_datos WHERE recurso_id = $1', [req.params.id]);
    const out = {}; for (const k of Object.keys(DATOS)) out[k] = d?.[k] != null ? (FECHAS.includes(k) ? new Date(d[k]).toISOString().slice(0, 10) : d[k]) : null;
    res.json({ campos: DATOS, datos: out });
  }));
  app.put('/api/rrhh/operarios/:id/datos', ver, asyncH(async (req, res) => {
    await preparar();
    const id = Number(req.params.id);
    const { rows: [r] } = await query(`SELECT 1 FROM recursos WHERE id = $1 AND tipo = 'operario'`, [id]);
    if (!r) throw fallo(404, 'No encontrado');
    const b = req.body || {}; const ks = Object.keys(b).filter((k) => DATOS[k]);
    if (!ks.length) throw fallo(400, 'Nada que guardar');
    const vals = ks.map((k) => (FECHAS.includes(k) ? (/^\d{4}-\d{2}-\d{2}$/.test(String(b[k] || '')) ? b[k] : null) : texto(b[k], 200)));
    await query(`INSERT INTO operario_datos (recurso_id, ${ks.join(', ')}) VALUES ($1, ${ks.map((_, i) => `$${i + 2}`).join(', ')})
      ON CONFLICT (recurso_id) DO UPDATE SET ${ks.map((k) => `${k} = EXCLUDED.${k}`).join(', ')}, actualizado = now()`, [id, ...vals]);
    res.json({ ok: true });
  }));

  app.get('/api/rrhh/formularios', ver, asyncH(async (req, res) => {
    await preparar();
    const { rows } = await query(`SELECT f.id, f.nombre, f.organismo, f.plano, f.paginas, f.interpretacion, f.creado, jsonb_array_length(COALESCE(f.campos->'campos', '[]')) AS n_campos,
        (SELECT count(*)::int FROM formulario_rellenos r WHERE r.formulario_id = f.id) AS rellenos FROM formularios f WHERE f.activo ORDER BY f.nombre`);
    res.json(rows);
  }));
  app.post('/api/rrhh/formularios', ver, asyncH(async (req, res) => {
    await preparar();
    const b = req.body || {};
    const { rows: [a] } = await query(`SELECT id, creado_por, ref_tipo FROM archivos WHERE id = $1 AND tipo = 'application/pdf'`, [b.archivo_id]);
    if (!a || a.ref_tipo || a.creado_por !== req.usuario.id) throw fallo(400, 'Sube el PDF del formulario en blanco');
    const arch = await require('./archivos').leer(a.id);
    const an = await analizar(arch.datos);
    const nombre = texto(b.nombre, 150) || String(arch.nombre || 'Formulario').replace(/\.pdf$/i, '');
    const { rows: [f] } = await query(`INSERT INTO formularios (nombre, organismo, archivo_id, campos, plano, paginas, creado_por) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [nombre, texto(b.organismo, 100), a.id, JSON.stringify({ campos: an.campos, textos: an.textos }), an.plano, an.paginas, req.usuario.id]);
    await query(`UPDATE archivos SET ref_tipo = 'formulario_modelo', ref_id = $2 WHERE id = $1`, [a.id, f.id]);
    res.status(201).json({ id: f.id, campos: an.campos.length, plano: an.plano, paginas: an.paginas });
  }));
  app.get('/api/rrhh/formularios/:id', ver, asyncH(async (req, res) => {
    await preparar();
    const { rows: [f] } = await query('SELECT * FROM formularios WHERE id = $1', [req.params.id]);
    if (!f) throw fallo(404, 'No encontrado');
    const { rows: rellenos } = await query(`SELECT r.*, x.nombre AS persona, o.nombre AS obra, u.nombre AS pedido_por FROM formulario_rellenos r
        LEFT JOIN recursos x ON x.id = r.recurso_id LEFT JOIN obras o ON o.id = r.obra_id LEFT JOIN usuarios u ON u.id = r.creado_por
       WHERE r.formulario_id = $1 ORDER BY r.id DESC LIMIT 60`, [f.id]);
    res.json({ ...f, campos: f.campos?.campos || [], textos: undefined, rellenos });
  }));
  app.put('/api/rrhh/formularios/:id', ver, asyncH(async (req, res) => {
    const b = req.body || {};
    if ('nombre' in b) await query('UPDATE formularios SET nombre = $2 WHERE id = $1', [req.params.id, texto(b.nombre, 150) || 'Formulario']);
    if ('organismo' in b) await query('UPDATE formularios SET organismo = $2 WHERE id = $1', [req.params.id, texto(b.organismo, 100)]);
    if ('activo' in b) await query('UPDATE formularios SET activo = $2 WHERE id = $1', [req.params.id, !!b.activo]);
    if (b.olvidar != null) await query(`UPDATE formularios SET aprendido = aprendido - $2::int WHERE id = $1`, [req.params.id, Number(b.olvidar)]);
    res.json({ ok: true });
  }));
  // 🧑‍💼 rellenar para unas personas (y una obra)
  app.post('/api/rrhh/formularios/:id/rellenar', ver, asyncH(async (req, res) => {
    await preparar();
    const b = req.body || {};
    const { rows: [f] } = await query('SELECT id FROM formularios WHERE id = $1', [req.params.id]);
    if (!f) throw fallo(404, 'No encontrado');
    const ids = [...new Set((b.recurso_ids || []).map(Number).filter(Boolean))].slice(0, 25);
    if (!ids.length) throw fallo(400, 'Elige al menos una persona');
    const obraId = Number(b.obra_id) || null;
    const rel = [];
    for (const r of ids) {
      const { rows: [x] } = await query(`INSERT INTO formulario_rellenos (formulario_id, recurso_id, obra_id, instrucciones, creado_por) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
        [f.id, r, obraId, texto(b.instrucciones, 2000), req.usuario.id]);
      rel.push(x.id);
    }
    ejecutar(f.id, rel, { recursoIds: ids, obraId, instrucciones: texto(b.instrucciones, 2000), usuario: req.usuario });
    res.status(202).json({ ids: rel });
  }));
  // la persona corrige valores: se rehace el PDF y la corrección se aprende
  app.put('/api/rrhh/rellenos/:id', ver, asyncH(async (req, res) => {
    const { rows: [rel] } = await query('SELECT * FROM formulario_rellenos WHERE id = $1', [req.params.id]);
    if (!rel) throw fallo(404, 'No encontrado');
    const { rows: [f] } = await query('SELECT * FROM formularios WHERE id = $1', [rel.formulario_id]);
    const nuevos = req.body?.valores || {};
    const antes = rel.valores || {};
    const valores = { ...antes, ...nuevos };
    const archivoId = await generar(f, valores, rel, req.usuario);
    await query(`UPDATE formulario_rellenos SET valores = $2, archivo_id = $3, estado = 'listo' WHERE id = $1`, [rel.id, JSON.stringify(valores), archivoId]);
    // aprende: cada campo corregido queda como regla para la próxima vez
    const leccion = texto(req.body?.leccion, 300);
    const cambios = Object.keys(nuevos).filter((k) => String(nuevos[k] ?? '') !== String(antes[k] ?? ''));
    const reglas = leccion ? [leccion] : cambios.slice(0, 5).map((k) => `Campo «${k}»: se corrigió «${String(antes[k] ?? '').slice(0, 60)}» por «${String(nuevos[k] ?? '').slice(0, 60)}»`);
    if (reglas.length) await query('UPDATE formularios SET aprendido = $2 WHERE id = $1', [f.id, JSON.stringify([...(f.aprendido || []), ...reglas].slice(-40))]);
    res.json({ ok: true, archivo_id: archivoId });
  }));
  app.post('/api/rrhh/rellenos/:id/revisado', ver, asyncH(async (req, res) => {
    await query(`UPDATE formulario_rellenos SET estado = 'revisado', revisado_por = $2 WHERE id = $1`, [req.params.id, req.usuario.id]);
    res.json({ ok: true });
  }));
  app.post('/api/rrhh/rellenos/:id/rehacer', ver, asyncH(async (req, res) => {
    const { rows: [rel] } = await query('SELECT * FROM formulario_rellenos WHERE id = $1', [req.params.id]);
    if (!rel) throw fallo(404, 'No encontrado');
    await query(`UPDATE formulario_rellenos SET estado = 'preparando', error = NULL WHERE id = $1`, [rel.id]);
    ejecutar(rel.formulario_id, [rel.id], { recursoIds: [rel.recurso_id], obraId: rel.obra_id, instrucciones: texto(req.body?.instrucciones, 2000) || rel.instrucciones, usuario: req.usuario });
    res.json({ ok: true });
  }));
}

// los archivos de formularios (modelo y rellenos con datos personales) solo con el permiso de documentación
const puedeVer = (usuario) => auth.tiene(usuario, 'documentos');

module.exports = { montar, preparar, analizar, ejecutar, puedeVer, DATOS, FECHAS };
