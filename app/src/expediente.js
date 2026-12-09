/* Expediente de un presupuesto y de su proyecto: todo lo que se sabe de la obra en un sitio, para las personas y
   para los agentes.
   · DOCUMENTOS: no se copian. Se reúnen los que ya guarda cada módulo (adjuntos del presupuesto, planos con su
     revisión vigente, fotos y albaranes de los talleres externos, incidencias, envíos, albaranes de pedido, facturas
     imputadas) y los que se suben directamente al expediente. Es la base de la gestión documental.
   · LECTURAS: lo que la IA ha sacado de un documento (resumen y por página) se guarda una vez y lo reutilizan todos,
     para no volver a mandar el PDF.
   · NOTAS: las de esta tabla (agentes y personas: lectura, supuesto, duda, decisión, respuesta del cliente, aviso) y,
     sin copiarlas, las que ya viven en otros sitios: la nota del agente en cada partida, las observaciones del
     Interventor y las preguntas al cliente. Lo que escribe o corrige una persona manda sobre lo de los agentes.
   · Al crear el proyecto, las notas del presupuesto pasan también al proyecto. */
const { query } = require('./db');
const auth = require('./auth');

const fallo = (status, msg) => Object.assign(new Error(msg), { status });
const texto = (v, n) => { const t = v == null ? '' : String(v).trim(); return t ? t.slice(0, n) : null; };
const num = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };
const TIPOS_NOTA = ['lectura', 'supuesto', 'duda', 'decision', 'respuesta_cliente', 'aviso', 'nota'];

/* ---------- de qué presupuestos y proyecto hablamos ---------- */
async function contexto({ p2 = null, proyecto = null } = {}) {
  p2 = num(p2); proyecto = num(proyecto);
  if (!p2 && !proyecto) throw fallo(400, 'Indica el presupuesto o el proyecto');
  if (p2 && !proyecto) proyecto = (await query('SELECT proyecto_id FROM p2_presupuestos WHERE id = $1', [p2])).rows[0]?.proyecto_id || null;
  const p2s = proyecto
    ? (await query('SELECT id, codigo, titulo FROM p2_presupuestos WHERE proyecto_id = $1 OR id = $2 ORDER BY id', [proyecto, p2])).rows
    : (await query('SELECT id, codigo, titulo FROM p2_presupuestos WHERE id = $1', [p2])).rows;
  if (p2 && !p2s.some((x) => x.id === p2)) throw fallo(404, 'Presupuesto no encontrado');
  const v1 = proyecto ? (await query('SELECT id FROM presupuestos WHERE proyecto_id = $1', [proyecto]).catch(() => ({ rows: [] }))).rows.map((r) => r.id) : [];
  const pr = proyecto ? (await query('SELECT id, codigo, nombre FROM proyectos WHERE id = $1', [proyecto])).rows[0] || null : null;
  return { p2Ids: p2s.map((x) => x.id), presupuestos: p2s, v1Ids: v1, proyectoId: pr?.id || null, proyecto: pr };
}

/* ---------- documentos ---------- */
const categoria = (nombre, mime) => {
  const t = String(nombre || '').toLowerCase();
  if (/medicion|mediciones|presupuesto|partidas/.test(t)) return 'medición';
  if (/memoria|pliego/.test(t)) return 'memoria';
  if (/plano|alzado|planta|seccion|sección|detalle|\.dwg|\.dxf/.test(t)) return 'plano';
  if (/^image\//.test(mime || '')) return 'foto';
  if (/xls|csv|ods/.test(t)) return 'hoja de cálculo';
  return 'documento';
};
// Cada fuente por separado: si una tabla no existe o falla, las demás siguen
async function fuente(nombre, sql, params, map) {
  try { return (await query(sql, params)).rows.map(map); } catch (e) { console.warn(`Expediente (${nombre}):`, e.message); return []; }
}
async function documentos(ctx) {
  const { p2Ids, v1Ids, proyectoId: pid } = ctx;
  const listas = await Promise.all([
    // lo que mandó el cliente o se adjuntó al presupuesto (también a su composición)
    fuente('adjuntos del presupuesto', `SELECT a.id, a.nombre, a.tipo, a.bytes, a.creado FROM presupuesto_adjuntos a
        WHERE a.p2_presupuesto_id = ANY($1) OR a.presupuesto_id = ANY($2)
           OR a.composicion_id IN (SELECT id FROM composiciones WHERE p2_presupuesto_id = ANY($1) OR (proyecto_id = $3 AND $3 IS NOT NULL))
        ORDER BY a.id`, [p2Ids, v1Ids, pid],
    (r) => ({ origen: 'presupuesto_adjunto', id: r.id, nombre: r.nombre, mime: r.tipo, bytes: r.bytes, fecha: r.creado, etapa: 'presupuesto', categoria: categoria(r.nombre, r.tipo), url: `/api/presupuestos-adjuntos/${r.id}` })),
    // subidos directamente al expediente
    fuente('expediente', `SELECT id, nombre, tipo, bytes, creado, ref_tipo FROM archivos
        WHERE (ref_tipo = 'expediente_p2' AND ref_id = ANY($1)) OR (ref_tipo = 'expediente' AND ref_id = $2) ORDER BY id`, [p2Ids, pid],
    (r) => ({ origen: 'archivo', id: r.id, nombre: r.nombre || `Documento ${r.id}`, mime: r.tipo, bytes: r.bytes, fecha: r.creado, etapa: r.ref_tipo === 'expediente' ? 'proyecto' : 'presupuesto', categoria: categoria(r.nombre, r.tipo), url: `/api/archivos/${r.id}` })),
    ...(pid ? [
      // planos y documentos del proyecto (Oficina Técnica), con la revisión vigente
      fuente('planos', `SELECT r.id, p.codigo, p.titulo, p.tipo, r.rev_txt, r.nombre, r.tipo_mime, r.bytes, r.creado, o.codigo AS ot
          FROM planos p JOIN plano_revisiones r ON r.id = (SELECT max(id) FROM plano_revisiones WHERE plano_id = p.id)
          LEFT JOIN ordenes o ON o.id = p.orden_id WHERE p.activo AND p.proyecto_id = $1 ORDER BY p.orden, p.id`, [pid],
      (r) => ({ origen: 'plano', id: r.id, nombre: `${[r.codigo, r.titulo].filter(Boolean).join(' · ')} · Rev ${r.rev_txt}`, mime: r.tipo_mime, bytes: r.bytes, fecha: r.creado, etapa: 'proyecto',
        categoria: r.tipo === 'fabricacion' ? 'plano de fabricación' : `plano (${r.tipo})`, donde: r.ot || null, url: `/api/planos/rev/${r.id}/archivo` })),
      // fotos y albaranes de los talleres externos, fotos de incidencias (por su tarea)
      fuente('tareas', `SELECT a.id, a.nombre, a.tipo, a.bytes, a.creado, a.ref_tipo, o.codigo AS ot FROM archivos a
          JOIN tareas t ON t.id = CASE WHEN a.ref_tipo = 'incidencia' THEN (SELECT tarea_id FROM incidencias WHERE id = a.ref_id) ELSE a.ref_id END
          JOIN ordenes o ON o.id = t.orden_id
          WHERE a.ref_tipo IN ('ext_foto', 'ext_albaran', 'incidencia') AND o.proyecto_id = $1 ORDER BY a.id`, [pid],
      (r) => ({ origen: 'archivo', id: r.id, nombre: r.nombre || `${r.ref_tipo} ${r.id}`, mime: r.tipo, bytes: r.bytes, fecha: r.creado, etapa: 'proyecto', donde: r.ot,
        categoria: r.ref_tipo === 'ext_albaran' ? 'albarán de taller externo' : r.ref_tipo === 'ext_foto' ? 'foto de taller externo' : 'incidencia', url: `/api/archivos/${r.id}` })),
      // envíos con material del proyecto
      fuente('envios', `SELECT DISTINCT a.id, a.nombre, a.tipo, a.bytes, a.creado FROM archivos a JOIN envio_lineas el ON el.envio_id = a.ref_id
          JOIN ordenes o ON o.id = el.orden_id WHERE a.ref_tipo = 'envio' AND o.proyecto_id = $1`, [pid],
      (r) => ({ origen: 'archivo', id: r.id, nombre: r.nombre || `Envío ${r.id}`, mime: r.tipo, bytes: r.bytes, fecha: r.creado, etapa: 'proyecto', categoria: 'envío', url: `/api/archivos/${r.id}` })),
      // albaranes de los pedidos de material o de subcontratación del proyecto
      fuente('pedidos', `SELECT a.id, a.nombre, a.tipo, a.bytes, a.creado, pc.codigo FROM archivos a JOIN pedidos_compra pc ON pc.id = a.ref_id
          WHERE a.ref_tipo = 'pedido_albaran' AND a.ref_id IN (
            SELECT l.pedido_id FROM pedido_compra_lineas l JOIN partida_escandallo e ON e.id = l.escandallo_id JOIN partidas pa ON pa.id = e.partida_id WHERE pa.proyecto_id = $1
            UNION SELECT t.ext_pedido_id FROM tareas t JOIN ordenes o ON o.id = t.orden_id WHERE o.proyecto_id = $1 AND t.ext_pedido_id IS NOT NULL)
          ORDER BY a.id`, [pid],
      (r) => ({ origen: 'archivo', id: r.id, nombre: r.nombre || `Albarán ${r.codigo}`, mime: r.tipo, bytes: r.bytes, fecha: r.creado, etapa: 'proyecto', categoria: 'albarán de pedido', donde: r.codigo, url: `/api/archivos/${r.id}` })),
      // facturas, albaranes y tickets imputados al proyecto
      fuente('costes', `SELECT DISTINCT d.id, d.codigo, d.tipo, d.archivo_nombre, d.archivo_tipo, d.fecha, d.proveedor_nombre FROM documentos_coste d
          JOIN documento_coste_imputaciones i ON i.documento_id = d.id WHERE i.proyecto_id = $1 AND d.archivo_ruta IS NOT NULL`, [pid],
      (r) => ({ origen: 'documento_coste', id: r.id, nombre: r.archivo_nombre || `${r.tipo} ${r.codigo}`, mime: r.archivo_tipo, fecha: r.fecha, etapa: 'proyecto', categoria: r.tipo, donde: r.proveedor_nombre || r.codigo, url: `/api/costes-docs/${r.id}/archivo` })),
    ] : []),
  ]);
  const docs = listas.flat();
  // las lecturas que ya tiene cada documento
  if (docs.length) {
    const { rows } = await query(`SELECT origen, origen_id, resumen, agente, modelo, creado FROM expediente_lecturas WHERE (origen, origen_id) IN (SELECT * FROM unnest($1::text[], $2::int[]))`,
      [docs.map((d) => d.origen), docs.map((d) => d.id)]).catch(() => ({ rows: [] }));
    const m = new Map(rows.map((r) => [`${r.origen}:${r.origen_id}`, r]));
    for (const d of docs) { const l = m.get(`${d.origen}:${d.id}`); if (l) d.lectura = { resumen: l.resumen, agente: l.agente, modelo: l.modelo, fecha: l.creado }; }
  }
  return docs.sort((a, b) => new Date(a.fecha || 0) - new Date(b.fecha || 0));
}

/* ---------- lecturas de documentos (la IA lee una vez; los demás reutilizan) ---------- */
async function lectura(origen, id) {
  const { rows: [r] } = await query('SELECT * FROM expediente_lecturas WHERE origen = $1 AND origen_id = $2', [origen, id]);
  return r || null;
}
async function guardarLectura(origen, id, { resumen, paginas = null, agente = null, modelo = null }) {
  await query(`INSERT INTO expediente_lecturas (origen, origen_id, resumen, paginas, agente, modelo) VALUES ($1,$2,$3,$4,$5,$6)
    ON CONFLICT (origen, origen_id) DO UPDATE SET resumen = EXCLUDED.resumen, paginas = EXCLUDED.paginas, agente = EXCLUDED.agente, modelo = EXCLUDED.modelo, creado = now()`,
  [origen, id, texto(resumen, 20000), paginas ? JSON.stringify(paginas) : null, agente, modelo]);
}

/* ---------- notas ---------- */
async function notas(ctx, { partida = null, vigentes = false } = {}) {
  const { p2Ids, proyectoId: pid } = ctx;
  const out = [];
  const { rows } = await query(`SELECT n.*, u.nombre AS usuario, pa.codigo AS partida_codigo, pa.resumen AS partida_nombre
      FROM expediente_notas n LEFT JOIN usuarios u ON u.id = n.usuario_id LEFT JOIN p2_partidas pa ON pa.id = n.p2_partida_id
      WHERE (n.p2_presupuesto_id = ANY($1) OR (n.proyecto_id = $2 AND $2 IS NOT NULL))
        AND ($3::int IS NULL OR n.p2_partida_id = $3) AND (NOT $4 OR n.vigente) ORDER BY n.id`, [p2Ids, pid, partida, vigentes]);
  for (const n of rows) out.push({ id: n.id, de: 'expediente', tipo: n.tipo, texto: n.texto, agente: n.agente, usuario: n.usuario, persona: !n.agente, vigente: n.vigente,
    respuesta: n.respuesta, partida_id: n.p2_partida_id, partida: n.partida_codigo ? `${n.partida_codigo} ${n.partida_nombre}` : null,
    documento: n.doc_origen ? { origen: n.doc_origen, id: n.doc_id, pagina: n.pagina } : null, fecha: n.creado, editable: true });
  if (p2Ids.length) {
    // nota del agente en cada partida (Aparejador / Despiece): qué supuso y de dónde sale
    out.push(...await fuente('partidas', `SELECT pa.id, pa.codigo, pa.resumen, pa.agente_nota, pa.fuente, pa.origen, pa.confianza, c.presupuesto_id
        FROM p2_partidas pa JOIN p2_capitulos c ON c.id = pa.capitulo_id
        WHERE c.presupuesto_id = ANY($1) AND COALESCE(pa.agente_nota, '') <> '' AND ($2::int IS NULL OR pa.id = $2)`, [p2Ids, partida],
    (r) => ({ de: 'partida', tipo: 'supuesto', texto: r.agente_nota, agente: r.origen || 'agente', vigente: true, partida_id: r.id, partida: `${r.codigo || ''} ${r.resumen}`.trim(),
      fuente: r.fuente || null, confianza: r.confianza || null, url: `/presupuestos2.html?p=${r.presupuesto_id}&pa=${r.id}` })));
    // observaciones del Interventor (y respuestas del Aparejador)
    out.push(...await fuente('observaciones', `SELECT o.id, o.texto, o.propuesta, o.agente, o.gravedad, o.estado, o.respuesta, o.creado, o.partida_id, o.presupuesto_id, pa.codigo, pa.resumen
        FROM p2_observaciones o LEFT JOIN p2_partidas pa ON pa.id = o.partida_id
        WHERE o.presupuesto_id = ANY($1) AND ($2::int IS NULL OR o.partida_id = $2) AND (NOT $3 OR o.estado = 'abierta')`, [p2Ids, partida, vigentes],
    (r) => ({ de: 'observacion', tipo: 'aviso', texto: [r.texto, r.propuesta ? `Propuesta: ${r.propuesta}` : null].filter(Boolean).join(' · '), agente: r.agente || 'interventor',
      vigente: r.estado === 'abierta', respuesta: r.respuesta, gravedad: r.gravedad, partida_id: r.partida_id, partida: r.codigo ? `${r.codigo} ${r.resumen}` : null, fecha: r.creado,
      url: `/presupuestos2.html?p=${r.presupuesto_id}${r.partida_id ? `&pa=${r.partida_id}` : ''}` })));
    // preguntas al cliente
    if (!partida) {
      const pres = await fuente('preguntas', 'SELECT id, preguntas FROM p2_presupuestos WHERE id = ANY($1)', [p2Ids], (r) => r);
      for (const r of pres) {
        for (const q of Array.isArray(r.preguntas) ? r.preguntas : []) {
          if (vigentes && q.estado === 'contestada') continue;
          out.push({ de: 'pregunta', tipo: q.estado === 'contestada' ? 'respuesta_cliente' : 'duda', texto: q.texto, agente: q.de || null, vigente: q.estado !== 'contestada',
            respuesta: q.respuesta || null, fecha: q.creado || null, url: `/presupuestos2.html?p=${r.id}` });
        }
      }
    }
  }
  return out.sort((a, b) => new Date(a.fecha || 0) - new Date(b.fecha || 0));
}

async function anotar({ p2 = null, proyecto = null, partida = null, doc_origen = null, doc_id = null, pagina = null, tipo = 'nota', texto: t, agente = null, usuario = null }) {
  p2 = num(p2); proyecto = num(proyecto); partida = num(partida);
  if (partida && !p2) p2 = (await query('SELECT c.presupuesto_id FROM p2_partidas pa JOIN p2_capitulos c ON c.id = pa.capitulo_id WHERE pa.id = $1', [partida])).rows[0]?.presupuesto_id || null;
  if (p2 && !proyecto) proyecto = (await query('SELECT proyecto_id FROM p2_presupuestos WHERE id = $1', [p2])).rows[0]?.proyecto_id || null;
  if (!p2 && !proyecto) throw fallo(400, 'La nota tiene que ser de un presupuesto o de un proyecto');
  const tx = texto(t, 4000); if (!tx) throw fallo(400, 'Escribe la nota');
  const { rows: [n] } = await query(`INSERT INTO expediente_notas (p2_presupuesto_id, proyecto_id, p2_partida_id, doc_origen, doc_id, pagina, tipo, texto, agente, usuario_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
  [p2, proyecto, partida, texto(doc_origen, 40), num(doc_id), num(pagina), TIPOS_NOTA.includes(tipo) ? tipo : 'nota', tx, texto(agente, 40), usuario?.id || num(usuario) || null]);
  return n.id;
}
// Un agente sustituye lo suyo: sus notas anteriores de esa partida (y tipo) dejan de estar vigentes
// (partida = null: las generales del presupuesto, las que no son de ninguna partida)
async function retirarDeAgente({ p2, partida = null, agente, tipos = null }) {
  await query(`UPDATE expediente_notas SET vigente = false WHERE p2_presupuesto_id = $1 AND agente = $2 AND vigente
      AND p2_partida_id IS NOT DISTINCT FROM $3::int AND ($4::text[] IS NULL OR tipo = ANY($4))`, [p2, agente, num(partida), tipos]);
}

/* Lo vigente para un agente, en texto corto: primero lo que han escrito las personas (manda) y luego lo de los agentes */
function paraIA(lista, max = 40) {
  const v = lista.filter((n) => n.vigente !== false);
  const orden = [...v.filter((n) => n.persona), ...v.filter((n) => !n.persona)];
  return orden.slice(0, max).map((n) => `${n.persona ? '[PERSONA, manda] ' : `[${n.agente || n.de}] `}${n.tipo}${n.partida ? ` · ${n.partida}` : ''}: ${String(n.texto).slice(0, 600)}${n.respuesta ? ` → Respuesta: ${String(n.respuesta).slice(0, 300)}` : ''}`);
}

// Al crear el proyecto desde el presupuesto, sus notas son también del proyecto
async function alCrearProyecto(p2, proyecto) {
  if (!num(p2) || !num(proyecto)) return;
  await query('UPDATE expediente_notas SET proyecto_id = $2 WHERE p2_presupuesto_id = $1 AND proyecto_id IS NULL', [p2, proyecto]);
}

/* ---------- API ---------- */
function montar(app, asyncH) {
  const ver = auth.permiso('componer', 'presupuestos', 'proyectos', 'planificar');
  const q = (req) => ({ p2: req.query.p2 || req.body?.p2, proyecto: req.query.proyecto || req.body?.proyecto });

  app.get('/api/expediente', ver, asyncH(async (req, res) => {
    const ctx = await contexto(q(req));
    const [docs, ns] = await Promise.all([documentos(ctx), notas(ctx, { partida: num(req.query.partida), vigentes: req.query.vigentes === '1' })]);
    const partidas = ctx.p2Ids.length ? (await query(`SELECT pa.id, pa.codigo, pa.resumen FROM p2_partidas pa JOIN p2_capitulos c ON c.id = pa.capitulo_id
        WHERE c.presupuesto_id = ANY($1) ORDER BY c.orden, c.id, pa.orden, pa.id`, [ctx.p2Ids])).rows : [];
    res.json({ presupuestos: ctx.presupuestos, proyecto: ctx.proyecto, partidas, documentos: docs, notas: ns, tipos: TIPOS_NOTA });
  }));
  app.get('/api/expediente/lectura', ver, asyncH(async (req, res) => {
    const l = await lectura(String(req.query.origen || ''), num(req.query.id));
    if (!l) throw fallo(404, 'Ese documento aún no se ha leído');
    res.json(l);
  }));
  app.post('/api/expediente/notas', ver, asyncH(async (req, res) => {
    const b = req.body || {};
    const id = await anotar({ p2: b.p2, proyecto: b.proyecto, partida: b.partida, doc_origen: b.doc_origen, doc_id: b.doc_id, pagina: b.pagina, tipo: b.tipo, texto: b.texto, usuario: req.usuario });
    res.status(201).json({ id });
  }));
  // corregir, responder o dar por resuelta (o volver a abrir) una nota; la corrección de una persona queda como suya
  app.put('/api/expediente/notas/:id', ver, asyncH(async (req, res) => {
    const id = num(req.params.id); const b = req.body || {};
    const { rows: [n] } = await query('SELECT * FROM expediente_notas WHERE id = $1', [id]);
    if (!n) throw fallo(404, 'Nota no encontrada');
    if ('texto' in b) {
      const t = texto(b.texto, 4000); if (!t) throw fallo(400, 'La nota no puede quedar vacía');
      // corregir lo de un agente: la nota pasa a ser de la persona (manda sobre los agentes)
      await query('UPDATE expediente_notas SET texto = $2, agente = NULL, usuario_id = $3 WHERE id = $1', [id, t, req.usuario.id]);
    }
    if ('respuesta' in b) await query('UPDATE expediente_notas SET respuesta = $2 WHERE id = $1', [id, texto(b.respuesta, 2000)]);
    if ('vigente' in b) await query('UPDATE expediente_notas SET vigente = $2, resuelta_por = CASE WHEN $2 THEN NULL ELSE $3::int END, resuelta_en = CASE WHEN $2 THEN NULL ELSE now() END WHERE id = $1', [id, !!b.vigente, req.usuario.id]);
    if ('tipo' in b && TIPOS_NOTA.includes(b.tipo)) await query('UPDATE expediente_notas SET tipo = $2 WHERE id = $1', [id, b.tipo]);
    res.json({ ok: true });
  }));
  // documentos subidos directamente al expediente (POST /api/archivos y luego aquí)
  app.post('/api/expediente/documentos', ver, asyncH(async (req, res) => {
    const ctx = await contexto(q(req));
    const ids = (Array.isArray(req.body?.archivo_ids) ? req.body.archivo_ids : []).map(Number).filter(Number.isInteger);
    if (!ids.length) throw fallo(400, 'Sube algún archivo');
    const [refTipo, refId] = ctx.proyectoId ? ['expediente', ctx.proyectoId] : ['expediente_p2', ctx.p2Ids[0]];
    const n = await require('./archivos').enlazar({ query }, ids, refTipo, refId, req.usuario.id);
    res.status(201).json({ enlazados: n });
  }));
}

module.exports = { montar, contexto, documentos, notas, anotar, retirarDeAgente, paraIA, lectura, guardarLectura, alCrearProyecto, TIPOS_NOTA };
