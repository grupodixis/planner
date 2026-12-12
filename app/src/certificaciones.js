/* Certificaciones de proyecto (diseño: claude/diseno-certificaciones.md). La factura se sigue haciendo en Factusol.
   · Cada partida tiene un CRITERIO de avance: por fases (plantilla con pesos), por medición (ml, m², ud, kg), por entrega
     o por avance real. El compositor lo propone según el producto; se cambia en la pantalla.
   · Fases: cada fase avanza con lo que ya registra Planéalo: tareas de oficina técnica / taller / tratamiento / obra /
     remates terminadas (las de un taller externo, con su % de avance), y el material = escandallo recibido. Las fases
     sin nada que medir no cuentan (su peso se reparte).
   · Certificación (CERT-nn del proyecto): por partida, a origen, anterior (la última aprobada) y esta, en % o en la
     unidad de la partida; importe a precio del contrato. Totales: esta − retención − anticipo = base + IVA.
   · Estados: borrador (una por proyecto) → aprobada (botón interno) → facturada (nº de Factusol) → cobrada. */
const PDFDocument = require('pdfkit');
const { query, tx } = require('./db');
const auth = require('./auth');

const fallo = (s, m) => Object.assign(new Error(m), { status: s });
const num = (v) => (v === '' || v == null || !Number.isFinite(Number(v)) ? null : Number(v));
const texto = (v, n) => (v == null ? null : String(v).trim().slice(0, n) || null);
const fechaOk = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : null);
const r2 = (x) => Math.round((Number(x) || 0) * 100) / 100;
const r3 = (x) => Math.round((Number(x) || 0) * 1000) / 1000;
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

const CRITERIOS = { fases: '📊 Por fases', medicion: '📏 Por medición', entrega: '📦 Por entrega', avance: '⏱ Por avance real' };
const CUENTA = { oficina: 'Oficina técnica (tareas)', material: 'Material recibido (escandallo)', taller: 'Fabricación (tareas de taller)', tratamiento: 'Tratamiento: pintura, galvanizado (tareas)', obra: 'Montaje en obra (tareas)', remates: 'Remates y entrega (tareas)' };
const PLANTILLAS = [
  { nombre: 'Estructura metálica', criterio: 'fases', claves: 'estructura, pórtico, cercha, viga, pilar, forjado, entreplanta, marquesina, pérgola, nave',
    fases: [['Oficina técnica y planos aprobados', 10, 'oficina'], ['Material recibido', 15, 'material'], ['Fabricación', 35, 'taller'], ['Tratamiento (galvanizado o pintura)', 10, 'tratamiento'], ['Montaje en obra', 25, 'obra'], ['Remates y entrega', 5, 'remates']] },
  { nombre: 'Carpintería aluminio / PVC', criterio: 'fases', claves: 'aluminio, pvc, carpintería, ventana, puerta corredera, muro cortina, fachada, cerramiento acristalado, mampara',
    fases: [['Medición y planos', 5, 'oficina'], ['Perfiles y vidrio recibidos', 25, 'material'], ['Fabricación', 30, 'taller'], ['Montaje', 35, 'obra'], ['Ajustes y sellados', 5, 'remates']] },
  { nombre: 'Escalera a medida', criterio: 'fases', claves: 'escalera, zanca, peldaño, pasarela',
    fases: [['Oficina técnica', 10, 'oficina'], ['Fabricación', 50, 'taller'], ['Tratamiento', 10, 'tratamiento'], ['Montaje', 30, 'obra']] },
  { nombre: 'Barandillas y cerrajería', criterio: 'medicion', claves: 'barandilla, pasamanos, valla, reja, cerrajería, celosía, vallado, cancela, puerta peatonal', fases: [] },
  { nombre: 'Hierro de obra / suministro', criterio: 'entrega', claves: 'suministro, hierro de obra, perfiles sueltos, upn, ipe, heb, pletina, chapa cortada', fases: [] },
];

async function sembrar() {
  const { rows: [n] } = await query('SELECT count(*)::int AS n FROM cert_plantillas');
  if (n.n) return;
  for (const [i, p] of PLANTILLAS.entries()) {
    await query('INSERT INTO cert_plantillas (nombre, criterio, fases, claves, orden) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (nombre) DO NOTHING',
      [p.nombre, p.criterio, JSON.stringify(p.fases.map(([nombre, peso, cuenta]) => ({ nombre, peso, cuenta }))), p.claves, i]);
  }
}
async function plantillas() { return (await query('SELECT * FROM cert_plantillas WHERE activo ORDER BY orden, id')).rows; }

/* ---------- contrato de cada partida ---------- */
// unidad, medición, precio e importe contratado. Por fases, entrega o avance: en % (100 = la partida entera)
function contrato(pa) {
  const ex = pa.extra || {};
  const crit = pa.cert_criterio || 'avance';
  const imp = num(pa.pvp) ?? (num(ex.cantidad) != null && num(ex.precio_unitario) != null ? r2(ex.cantidad * ex.precio_unitario) : 0);
  if (crit === 'medicion') {
    const med = num(pa.cert_medicion) ?? num(ex.cantidad) ?? 1;
    const precio = num(pa.cert_precio) ?? (num(pa.pvp) != null && med ? num(pa.pvp) / med : num(ex.precio_unitario) ?? 0);   // el importe del contrato manda
    return { unidad: pa.cert_unidad || ex.unidad || 'ud', medicion: med, precio, importe: r2(med * precio) };
  }
  return { unidad: '%', medicion: 100, precio: imp / 100, importe: r2(imp) };
}
// criterio y plantilla que se proponen para una partida sin ellos (por las palabras clave de su nombre)
function adivinar(pa, pls) {
  // partida de solo suministro (no se fabrica): se certifica por entrega
  if (pa.extra?.fabricacion?.donde === 'suministro') { const sum = pls.find((p) => p.criterio === 'entrega'); return { criterio: 'entrega', plantilla_id: sum && sum.criterio === 'fases' ? sum.id : null }; }
  // solo en obra (demolición, reparación…): por medición si se mide en ml/m²/kg, si no por avance
  if (pa.extra?.fabricacion?.donde === 'obra') return { criterio: ['ml', 'm2', 'm²', 'kg'].includes(String(pa.extra?.unidad || '').toLowerCase()) ? 'medicion' : 'avance', plantilla_id: null };
  const n = ` ${norm(`${pa.nombre} ${pa.extra?.descripcion || ''}`)} `;
  // la plantilla cuya palabra clave sale antes en el nombre («Barandilla escalera» es una barandilla)
  let pl = null; let mejor = Infinity;
  for (const p of pls) for (const c of String(p.claves || '').split(',').map((x) => norm(x).trim()).filter(Boolean)) {
    const i = n.indexOf(` ${c}`); if (i >= 0 && i < mejor) { mejor = i; pl = p; }
  }
  if (pl) return { criterio: pl.criterio, plantilla_id: pl.criterio === 'fases' ? pl.id : null };
  const ud = String(pa.extra?.unidad || '').toLowerCase();
  if (['ml', 'm2', 'm²', 'kg'].includes(ud)) return { criterio: 'medicion', plantilla_id: null };
  return { criterio: 'avance', plantilla_id: null };
}

/* ---------- avance propuesto ---------- */
function claseTarea(t) {
  const n = norm(t.nombre);
  if (/(pint|galvan|lacad|imprim|tratamiento|granall|chorre|termolac)/.test(n) || t.linea_tipo === 'pintura') return 'tratamiento';
  if (/(remate|repaso final|limpieza final|entrega final|recepcion)/.test(n)) return 'remates';
  if (t.linea_tipo === 'oficina' || /(plano|despiece|oficina|medicion|calculo|diseno|levantamiento|toma de datos)/.test(n)) return 'oficina';
  if (t.ext_en_obra || t.linea_tipo === 'obra' || t.linea_tipo === 'transporte' || /(montaj|instal|coloca|anclaj|en obra)/.test(n)) return 'obra';
  return 'taller';
}
// lo hecho de una tarea (0-1): terminada = 1; la de un taller externo, su % de avance; si no, 0 (no se certifica a medias)
const hechoDe = (t) => (t.estado === 'hecha' ? 1 : t.proveedor_id && !t.ext_en_obra ? Math.max(0, Math.min(100, t.ext_avance || 0)) / 100 : 0);
const pesoDe = (t) => Math.max(0.5, (t.prev_h || 0) || Number(t.duracion_h) || 1);

async function datosAvance(proyectoId) {
  const { rows: ts } = await query(
    `SELECT t.id, t.nombre, t.estado, t.proveedor_id, t.ext_avance, t.ext_en_obra, t.duracion_h::float, o.partida_id, l.tipo AS linea_tipo,
            (COALESCE(t.duracion_inicial_h, t.duracion_h) * (CASE WHEN t.proveedor_id IS NOT NULL THEN 0 ELSE GREATEST(t.operarios_req, 1) END))::float AS prev_h
       FROM tareas t JOIN ordenes o ON o.id = t.orden_id LEFT JOIN lineas l ON l.id = t.linea_id
      WHERE o.proyecto_id = $1 AND (NOT t.baja_presupuesto OR t.estado = 'hecha') AND (NOT o.baja_presupuesto OR t.estado = 'hecha')`, [proyectoId]);
  const { rows: esc } = await query(
    `SELECT e.partida_id, count(*)::int AS n, count(*) FILTER (WHERE e.recibido_en IS NOT NULL OR e.stock = 'hay')::int AS rec
       FROM partida_escandallo e JOIN partidas pa ON pa.id = e.partida_id WHERE pa.proyecto_id = $1 AND NOT COALESCE(e.baja_presupuesto, FALSE) GROUP BY 1`, [proyectoId]).catch(async () =>
    query(`SELECT e.partida_id, count(*)::int AS n, count(*) FILTER (WHERE e.recibido_en IS NOT NULL)::int AS rec FROM partida_escandallo e JOIN partidas pa ON pa.id = e.partida_id WHERE pa.proyecto_id = $1 GROUP BY 1`, [proyectoId]));
  const av = await require('./avance').resumen({ proyectoIds: [proyectoId] });
  // piezas de las partidas (tramos, ventanas…) con su medida: la medición se certifica por las montadas
  const { rows: pzs } = await query(`SELECT pz.partida_id, pz.marca, pz.estado, COALESCE(pz.medida, 0)::float AS medida, pz.cert_id FROM piezas pz
      JOIN partidas pa ON pa.id = pz.partida_id WHERE pa.proyecto_id = $1 AND pz.activa`, [proyectoId]).catch(() => ({ rows: [] }));
  const piezas = new Map(); for (const z of pzs) { if (!piezas.has(z.partida_id)) piezas.set(z.partida_id, []); piezas.get(z.partida_id).push(z); }
  return { tareas: ts, esc: new Map(esc.map((e) => [e.partida_id, e])), avance: av.partidas, piezas };
}
// avance propuesto (0-1) y su detalle
function proponer(pa, pl, D) {
  const ts = D.tareas.filter((t) => t.partida_id === pa.id);
  const esc = D.esc.get(pa.id);
  const prog = (lista) => { const w = lista.reduce((s, t) => s + pesoDe(t), 0); return w ? lista.reduce((s, t) => s + pesoDe(t) * hechoDe(t), 0) / w : null; };
  const crit = pa.cert_criterio || 'avance';
  if (crit === 'fases' && pl?.fases?.length) {
    const fases = pl.fases.map((f) => {
      let v = null; let n = 0;
      if (f.cuenta === 'material') { if (esc?.n) { v = esc.rec / esc.n; n = esc.n; } }
      else if (CUENTA[f.cuenta]) { const xs = ts.filter((t) => claseTarea(t) === f.cuenta); n = xs.length; v = prog(xs); }
      return { nombre: f.nombre, peso: Number(f.peso) || 0, cuenta: f.cuenta, avance: v == null ? null : Math.round(v * 100), n };
    });
    const con = fases.filter((f) => f.avance != null);
    const pw = con.reduce((s, f) => s + f.peso, 0);
    const v = pw ? con.reduce((s, f) => s + f.peso * f.avance / 100, 0) / pw : 0;
    return { avance: v, detalle: { fases, sin_datos: fases.filter((f) => f.avance == null).map((f) => f.nombre) }, texto: con.length ? null : 'sin tareas ni material que medir' };
  }
  if (crit === 'entrega') {
    const hecho = ts.length ? ts.every((t) => t.estado === 'hecha') : esc?.n ? esc.rec === esc.n : false;
    return { avance: hecho ? 1 : 0, detalle: { entregado: hecho }, texto: hecho ? 'entregado' : ts.length || esc?.n ? 'sin entregar' : 'sin tareas ni material' };
  }
  const pzs = (D.piezas?.get(pa.id) || []).filter((z) => z.medida > 0);
  if (crit === 'medicion' && pzs.length) {
    const c = contrato(pa);
    const mont = pzs.filter((z) => z.estado === 'montada');
    const sum = mont.reduce((s, z) => s + z.medida, 0); const tot = pzs.reduce((s, z) => s + z.medida, 0);
    const nueva = mont.filter((z) => !z.cert_id).map((z) => z.marca.replace(/^[0-9]+-/, ''));
    const q = (n) => String(Math.round(n * 100) / 100).replace('.', ',');
    return { avance: c.medicion ? Math.min(1, sum / c.medicion) : 0,
      detalle: { por: 'piezas montadas', montadas: mont.length, piezas: pzs.length, nuevas: nueva },
      texto: `${mont.length} de ${pzs.length} piezas · ${q(sum)} de ${q(tot)} ${c.unidad}${nueva.length ? ` · nuevas: ${nueva.join(', ')}` : ''}${tot > c.medicion + 0.001 ? ` · ⚠ las piezas suman más que lo contratado (${q(c.medicion)}): modificado` : ''}` };
  }
  if (crit === 'medicion') {
    const obra = ts.filter((t) => claseTarea(t) === 'obra');
    const v = obra.length ? prog(obra) : prog(ts);
    return { avance: v || 0, detalle: { por: obra.length ? 'tareas de montaje' : 'todas las tareas', tareas: (obra.length ? obra : ts).length }, texto: v == null ? 'sin tareas' : null };
  }
  const a = D.avance[pa.id];
  return { avance: (a?.avance_pct || 0) / 100, detalle: { avance_pct: a?.avance_pct ?? null }, texto: a ? null : 'sin tareas' };
}

/* ---------- partidas del proyecto con su contrato, criterio y propuesta ---------- */
async function partidasDe(proyectoId, D = null) {
  const pls = await plantillas();
  const { rows } = await query(`SELECT * FROM partidas WHERE proyecto_id = $1 AND (NOT baja_presupuesto OR modificado) ORDER BY orden, codigo, id`, [proyectoId]);
  D = D || await datosAvance(proyectoId);
  return rows.map((pa) => {
    let guess = null;
    if (!pa.cert_criterio) { guess = (D.piezas?.get(pa.id) || []).some((z) => z.medida > 0) ? { criterio: 'medicion', plantilla_id: null } : adivinar(pa, pls); pa.cert_criterio = guess.criterio; pa.cert_plantilla_id = guess.plantilla_id; }
    const pl = pls.find((p) => p.id === pa.cert_plantilla_id) || null;
    const c = contrato(pa);
    const pr = proponer(pa, pl, D);
    return { id: pa.id, codigo: pa.codigo, nombre: pa.nombre, criterio: pa.cert_criterio, criterio_propuesto: !!guess, plantilla_id: pa.cert_plantilla_id, plantilla: pl?.nombre || null,
      modificado: pa.modificado, modificado_fecha: pa.modificado_fecha, modificado_nota: pa.modificado_nota,
      contrato: c, propuesto: r3(pr.avance * c.medicion), avance: Math.round(pr.avance * 1000) / 10, detalle: pr.detalle, texto: pr.texto };
  });
}

/* ---------- certificación ---------- */
async function anteriorPorPartida(proyectoId, salvoId = 0) {
  const { rows: [u] } = await query(`SELECT id FROM certificaciones WHERE proyecto_id = $1 AND estado IN ('aprobada', 'facturada', 'cobrada') AND id <> $2 ORDER BY numero DESC LIMIT 1`, [proyectoId, salvoId]);
  if (!u) return new Map();
  const { rows } = await query('SELECT partida_id, origen::float FROM certificacion_lineas WHERE certificacion_id = $1', [u.id]);
  return new Map(rows.map((r) => [r.partida_id, r.origen]));
}
function corteDe(p, hoy = new Date()) {
  const y = hoy.getFullYear(); const m = hoy.getMonth();
  const ult = new Date(y, m + 1, 0).getDate();
  const d = Math.min(p.cert_dia_corte || 31, ult);
  return `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

async function preparar(proyectoId, usuario, { periodo_hasta = null } = {}) {
  const { rows: [p] } = await query('SELECT * FROM proyectos WHERE id = $1', [proyectoId]);
  if (!p) throw fallo(404, 'Proyecto no encontrado');
  const { rows: [b] } = await query(`SELECT id FROM certificaciones WHERE proyecto_id = $1 AND estado = 'borrador'`, [proyectoId]);
  if (b) return b.id;
  const parts = await partidasDe(proyectoId);
  if (!parts.length) throw fallo(400, 'El proyecto no tiene partidas');
  const ant = await anteriorPorPartida(proyectoId);
  const { rows: [ultima] } = await query(`SELECT (periodo_hasta + 1)::text AS desde FROM certificaciones WHERE proyecto_id = $1 AND estado <> 'anulada' ORDER BY numero DESC LIMIT 1`, [proyectoId]);
  const id = await tx(async (c) => {
    const { rows: [n] } = await c.query('SELECT COALESCE(max(numero), 0) + 1 AS n FROM certificaciones WHERE proyecto_id = $1', [proyectoId]);
    const desde = ultima?.desde || null;
    // el corte de este mes; si ya se certificó hasta él, el del mes siguiente
    let hasta = corteDe(p);
    if (desde && hasta < desde) { const h = new Date(`${desde}T12:00:00`); hasta = corteDe(p, new Date(h.getFullYear(), h.getMonth(), 15)); }
    const { rows: [cert] } = await c.query(
      `INSERT INTO certificaciones (proyecto_id, numero, codigo, periodo_desde, periodo_hasta, iva_pct, creado_por) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [proyectoId, n.n, `CERT-${String(n.n).padStart(2, '0')}`, desde, fechaOk(periodo_hasta) || hasta, p.cert_iva_pct ?? 21, usuario.id]);
    for (const [i, pa] of parts.entries()) {
      const a = ant.get(pa.id) || 0;
      await c.query(
        `INSERT INTO certificacion_lineas (certificacion_id, partida_id, orden, codigo, nombre, criterio, unidad, contratado_med, precio, contratado_imp, propuesto, origen, anterior, detalle)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [cert.id, pa.id, i, pa.codigo, pa.nombre, pa.criterio, pa.contrato.unidad, pa.contrato.medicion, pa.contrato.precio, pa.contrato.importe, pa.propuesto,
          Math.max(a, Math.min(pa.propuesto, pa.contrato.medicion)), a, JSON.stringify({ ...pa.detalle, texto: pa.texto, plantilla: pa.plantilla, avance: pa.avance })]);
    }
    return cert.id;
  });
  await recalcular(id);
  return id;
}
// vuelve a proponer: contrato y propuesta actuales; lo ajustado a mano (con motivo) se respeta
async function reproponer(id) {
  const { rows: [ce] } = await query('SELECT * FROM certificaciones WHERE id = $1', [id]);
  if (!ce || ce.estado !== 'borrador') throw fallo(409, 'Solo se vuelve a proponer un borrador');
  const parts = await partidasDe(ce.proyecto_id);
  const ant = await anteriorPorPartida(ce.proyecto_id, id);
  const { rows: ls } = await query('SELECT * FROM certificacion_lineas WHERE certificacion_id = $1', [id]);
  for (const [i, pa] of parts.entries()) {
    const l = ls.find((x) => x.partida_id === pa.id); const a = ant.get(pa.id) || 0;
    const det = JSON.stringify({ ...pa.detalle, texto: pa.texto, plantilla: pa.plantilla, avance: pa.avance });
    if (l) {
      const origen = l.motivo ? Number(l.origen) : Math.max(a, Math.min(pa.propuesto, pa.contrato.medicion));
      await query(`UPDATE certificacion_lineas SET orden = $2, codigo = $3, nombre = $4, criterio = $5, unidad = $6, contratado_med = $7, precio = $8, contratado_imp = $9,
          propuesto = $10, origen = $11, anterior = $12, detalle = $13 WHERE id = $1`,
      [l.id, i, pa.codigo, pa.nombre, pa.criterio, pa.contrato.unidad, pa.contrato.medicion, pa.contrato.precio, pa.contrato.importe, pa.propuesto, origen, a, det]);
    } else {
      await query(`INSERT INTO certificacion_lineas (certificacion_id, partida_id, orden, codigo, nombre, criterio, unidad, contratado_med, precio, contratado_imp, propuesto, origen, anterior, detalle)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [id, pa.id, i, pa.codigo, pa.nombre, pa.criterio, pa.contrato.unidad, pa.contrato.medicion, pa.contrato.precio, pa.contrato.importe, pa.propuesto, Math.max(a, Math.min(pa.propuesto, pa.contrato.medicion)), a, det]);
    }
  }
  await query('DELETE FROM certificacion_lineas WHERE certificacion_id = $1 AND NOT (partida_id = ANY($2))', [id, parts.map((p) => p.id)]);
  await recalcular(id);
}
// importes por línea y totales (retención y anticipo según las condiciones del proyecto)
async function recalcular(id) {
  const { rows: [ce] } = await query('SELECT c.*, p.retencion_pct::float, p.anticipo_importe::float, p.anticipo_modo FROM certificaciones c JOIN proyectos p ON p.id = c.proyecto_id WHERE c.id = $1', [id]);
  const { rows: ls } = await query('SELECT * FROM certificacion_lineas WHERE certificacion_id = $1', [id]);
  let contratado = 0, origen = 0, anterior = 0;
  for (const l of ls) {
    const io = r2(Number(l.origen) * Number(l.precio)); const ia = r2(Number(l.anterior) * Number(l.precio));
    await query('UPDATE certificacion_lineas SET importe_origen = $2, importe_anterior = $3, importe_esta = $4 WHERE id = $1', [l.id, io, ia, r2(io - ia)]);
    contratado += Number(l.contratado_imp) || 0; origen += io; anterior += ia;
  }
  const esta = r2(origen - anterior);
  const retencion = r2(esta * (ce.retencion_pct || 0) / 100);
  let anticipo = 0;
  if (ce.anticipo_importe > 0 && esta > 0) {
    const { rows: [y] } = await query(`SELECT COALESCE(sum(anticipo), 0)::float AS n FROM certificaciones WHERE proyecto_id = $1 AND id <> $2 AND estado IN ('aprobada', 'facturada', 'cobrada')`, [ce.proyecto_id, id]);
    const pendiente = Math.max(0, ce.anticipo_importe - y.n);
    anticipo = r2(Math.min(pendiente, ce.anticipo_modo === 'proporcional' && contratado ? ce.anticipo_importe * esta / contratado : esta - retencion));
  }
  const base = r2(esta - retencion - anticipo);
  const iva = r2(base * (Number(ce.iva_pct) || 0) / 100);
  await query(`UPDATE certificaciones SET contratado = $2, origen = $3, anterior = $4, esta = $5, retencion = $6, anticipo = $7, base = $8, iva = $9, total = $10, cambiado = now() WHERE id = $1`,
    [id, r2(contratado), r2(origen), r2(anterior), esta, retencion, anticipo, base, iva, r2(base + iva)]);
}

async function detalle(id) {
  const { rows: [ce] } = await query(
    `SELECT c.*, p.codigo AS proyecto_codigo, p.nombre AS proyecto_nombre, p.cliente, p.obra, p.retencion_pct::float, p.anticipo_importe::float, p.cert_aprueba_tipo, p.cert_aprueba_nombre,
            ua.nombre AS aprobada_por_nombre, ur.nombre AS responsable, cc.nombre AS aprueba_contacto
       FROM certificaciones c JOIN proyectos p ON p.id = c.proyecto_id LEFT JOIN usuarios ua ON ua.id = c.aprobada_por LEFT JOIN usuarios ur ON ur.id = p.responsable_id
       LEFT JOIN cliente_contactos cc ON cc.id = p.cert_aprueba_contacto_id WHERE c.id = $1`, [id]);
  if (!ce) throw fallo(404, 'Certificación no encontrada');
  const { rows: lineas } = await query('SELECT * FROM certificacion_lineas WHERE certificacion_id = $1 ORDER BY orden, id', [id]);
  return { ...ce, lineas, criterios: CRITERIOS };
}

/* ---------- PDF con el formato de HAM ---------- */
async function pdf(id) {
  const d = await detalle(id);
  const aj = await require('./compras').ajustes();
  const U = require('./presupuestos-pdf').util;
  const E = U.empresa(aj);
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 28, bufferPages: true, info: { Title: `${d.codigo} ${d.proyecto_codigo}`, Producer: 'Planéalo' } });
  const trozos = []; doc.on('data', (b) => trozos.push(b));
  const fin = new Promise((ok) => doc.on('end', () => ok(Buffer.concat(trozos))));
  const x0 = 28; const W = doc.page.width - 56; const L = U.latin;
  let y = U.cabecera(doc, E, x0, W);
  doc.font('Helvetica-Bold').fontSize(13).fillColor(U.C.osc).text(L(`CERTIFICACIÓN Nº ${d.numero} — ${String(d.proyecto_nombre || '').toUpperCase()}`), x0, y, { width: W }); y = doc.y + 2;
  const per = `${d.periodo_desde ? `del ${new Date(d.periodo_desde).toLocaleDateString('es-ES')} ` : ''}al ${new Date(d.periodo_hasta).toLocaleDateString('es-ES')}`;
  doc.font('Helvetica').fontSize(8.5).fillColor(U.C.gris).text(L(`Proyecto ${d.proyecto_codigo} · Periodo ${per}${d.estado === 'borrador' ? ' · BORRADOR' : ''}`), x0, y, { width: W }); y = doc.y + 6;
  const aprueba = d.aprueba_contacto || d.cert_aprueba_nombre;
  const ficha = [d.cliente && `Cliente: ${d.cliente}`, d.obra && `Obra: ${d.obra}`, aprueba && `${{ cliente: 'Cliente', direccion_facultativa: 'Dirección facultativa', constructora: 'Constructora' }[d.cert_aprueba_tipo] || 'Aprueba'}: ${aprueba}`].filter(Boolean).join('   ·   ');
  if (ficha) { doc.rect(x0, y, W, 18).fill(U.C.verdeBg); doc.rect(x0, y, 3, 18).fill(U.C.verde); doc.font('Helvetica').fontSize(8.5).fillColor(U.C.texto).text(L(ficha), x0 + 9, y + 5, { width: W - 14 }); y += 24; }
  const cols = [['Nº', 40, 'left'], ['Partida', 230, 'left'], ['Ud', 30, 'center'], ['Contrato', 60, 'right'], ['Precio', 70, 'right'], ['A origen', 60, 'right'], ['Anterior', 60, 'right'], ['Esta', 60, 'right'], ['Importe a origen', 85, 'right'], ['Importe esta', 85, 'right']];
  const esc = W / cols.reduce((s, c) => s + c[1], 0);
  const fila = (vals, { bold = false, bg = null } = {}) => {
    const h = 15; if (y + h > doc.page.height - 40) { doc.addPage(); y = 30; }
    if (bg) doc.rect(x0, y, W, h).fill(bg);
    let x = x0; doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8).fillColor(U.C.texto);
    cols.forEach(([, w, al], i) => { doc.text(L(String(vals[i] ?? '')), x + 3, y + 4, { width: w * esc - 6, align: al, lineBreak: false, height: 10, ellipsis: true }); x += w * esc; });
    y += h; doc.moveTo(x0, y).lineTo(x0 + W, y).strokeColor(U.C.linea).lineWidth(0.5).stroke();
  };
  fila(cols.map((c) => c[0]), { bold: true, bg: U.C.lbl });
  const q = (v, u) => (u === '%' ? `${U.num(v, 1)} %` : U.num(v, Number(v) % 1 ? 2 : 0));
  for (const l of d.lineas) {
    fila([l.codigo || '', `${l.nombre || ''}`, l.unidad === '%' ? '%' : U.ud(l.unidad), l.unidad === '%' ? '100 %' : U.num(l.contratado_med, Number(l.contratado_med) % 1 ? 2 : 0),
      U.num(l.unidad === '%' ? l.contratado_imp : l.precio), q(l.origen, l.unidad), q(l.anterior, l.unidad), q(Number(l.origen) - Number(l.anterior), l.unidad), U.num(l.importe_origen), U.num(l.importe_esta)]);
  }
  y += 8;
  const tot = [['Total contratado', d.contratado], ['Total certificado a origen', d.origen], ['Certificado anterior', -d.anterior], ['Importe de esta certificación', d.esta, true],
    ...(Number(d.retencion) ? [[`Retención de garantía ${U.num(d.retencion_pct, 1)} %`, -d.retencion]] : []), ...(Number(d.anticipo) ? [['Descuento de anticipo', -d.anticipo]] : []),
    ['Base imponible', d.base], [`IVA ${U.num(d.iva_pct, 0)} %`, d.iva], ['TOTAL', d.total, true]];
  if (y + tot.length * 14 + 70 > doc.page.height - 40) { doc.addPage(); y = 30; }
  const xt = x0 + W - 280;
  for (const [t, v, b] of tot) {
    if (t === 'TOTAL') doc.rect(xt, y - 2, 280, 16).fill(U.C.total);
    doc.font(b ? 'Helvetica-Bold' : 'Helvetica').fontSize(t === 'TOTAL' ? 10 : 8.5).fillColor(U.C.texto).text(L(t), xt + 4, y + 1, { width: 170 }).text(U.eur(v), xt + 170, y + 1, { width: 106, align: 'right' });
    y += 14;
  }
  y += 26;
  doc.font('Helvetica').fontSize(8.5).fillColor(U.C.gris).text(L(`${E.marca}\n\n\nFdo.: ${d.responsable || '______________________'}`), x0, y, { width: 260 })
    .text(L(`Conforme, ${aprueba ? `${{ cliente: 'el cliente', direccion_facultativa: 'la dirección facultativa', constructora: 'la constructora' }[d.cert_aprueba_tipo] || ''}` : 'el cliente'}\n\n\nFdo.: ${aprueba || '______________________'}`), x0 + W - 280, y, { width: 280 });
  if (d.nota) { y = doc.y + 16; doc.font('Helvetica').fontSize(8).fillColor(U.C.texto).text(L(`Observaciones: ${d.nota}`), x0, y, { width: W }); }
  U.pies(doc, E, x0, W, `${d.codigo} ${d.proyecto_codigo}`, false);
  doc.end();
  return { buf: await fin, nombre: `${d.proyecto_codigo}-${d.codigo}.pdf` };
}

/* ---------- rutas ---------- */
function montar(app, asyncH) {
  const ver = auth.permiso('certificar', 'costes', 'proyectos');
  const editar = auth.permiso('certificar');
  const abierta = async (id) => {
    const { rows: [c] } = await query('SELECT * FROM certificaciones WHERE id = $1', [id]);
    if (!c) throw fallo(404, 'Certificación no encontrada');
    if (c.estado !== 'borrador') throw fallo(409, 'Ya está aprobada: «Reabrir» para cambiarla');
    return c;
  };
  // Administración: las certificaciones aprobadas, por facturar, por cobrar y cobradas (último año)
  app.get('/api/certificaciones/cobros', ver, asyncH(async (req, res) => {
    const { rows } = await query(
      `SELECT c.id, c.proyecto_id, c.codigo, c.estado, c.periodo_hasta, c.esta::float, c.base::float, c.iva::float, c.total::float, c.retencion::float,
              c.aprobada_en, c.factura_num, c.factura_fecha, c.vence, c.cobrada_en, p.codigo AS proyecto_codigo, p.nombre AS proyecto_nombre, p.cliente
         FROM certificaciones c JOIN proyectos p ON p.id = c.proyecto_id
        WHERE c.estado IN ('aprobada', 'facturada') OR (c.estado = 'cobrada' AND c.cobrada_en > CURRENT_DATE - 365)
        ORDER BY CASE c.estado WHEN 'aprobada' THEN 0 WHEN 'facturada' THEN 1 ELSE 2 END, c.vence NULLS LAST, c.aprobada_en DESC`);
    res.json({ certificaciones: rows, puede: auth.tiene(req.usuario, 'certificar') });
  }));
  app.get('/api/certificaciones/proyectos', ver, asyncH(async (req, res) => {
    const { rows } = await query(
      `SELECT p.id, p.codigo, p.nombre, p.cliente, p.estado, p.cert_periodicidad, p.cert_dia_corte, u.nombre AS responsable,
              (SELECT COALESCE(sum(pa.pvp), 0)::float FROM partidas pa WHERE pa.proyecto_id = p.id AND (NOT pa.baja_presupuesto OR pa.modificado)) AS contratado,
              (SELECT row_to_json(x) FROM (SELECT c.id, c.codigo, c.estado, c.origen::float, c.periodo_hasta FROM certificaciones c WHERE c.proyecto_id = p.id AND c.estado <> 'anulada' ORDER BY c.numero DESC LIMIT 1) x) AS ultima,
              (SELECT c.origen::float FROM certificaciones c WHERE c.proyecto_id = p.id AND c.estado IN ('aprobada', 'facturada', 'cobrada') ORDER BY c.numero DESC LIMIT 1) AS certificado,
              (SELECT COALESCE(sum(c.total), 0)::float FROM certificaciones c WHERE c.proyecto_id = p.id AND c.estado = 'facturada') AS pendiente_cobro
         FROM proyectos p LEFT JOIN usuarios u ON u.id = p.responsable_id
        WHERE p.estado = 'activo' OR EXISTS (SELECT 1 FROM certificaciones c WHERE c.proyecto_id = p.id AND c.estado IN ('borrador', 'aprobada', 'facturada'))
        ORDER BY p.codigo DESC`);
    res.json(rows);
  }));
  app.get('/api/certificaciones/proyecto/:id', ver, asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const { rows: [p] } = await query(`SELECT p.*, u.nombre AS responsable, uc.nombre AS comercial FROM proyectos p LEFT JOIN usuarios u ON u.id = p.responsable_id LEFT JOIN usuarios uc ON uc.id = p.comercial_id WHERE p.id = $1`, [id]);
    if (!p) throw fallo(404, 'Proyecto no encontrado');
    const [partidas, pls] = [await partidasDe(id), await plantillas()];
    const { rows: certs } = await query(`SELECT c.id, c.numero, c.codigo, c.estado, c.periodo_desde, c.periodo_hasta, c.esta::float, c.origen::float, c.total::float, c.factura_num, c.vence, c.cobrada_en, c.aprobada_en
      FROM certificaciones c WHERE c.proyecto_id = $1 ORDER BY c.numero DESC`, [id]);
    const { rows: usuarios } = await query(`SELECT u.id, u.nombre FROM usuarios u JOIN roles r ON r.clave = u.rol WHERE u.activo AND u.email IS NOT NULL ORDER BY u.nombre`);
    const { rows: contactos } = p.cliente_id ? await query('SELECT id, nombre, papel FROM cliente_contactos WHERE cliente_id = $1 AND activo ORDER BY nombre', [p.cliente_id]) : { rows: [] };
    res.json({ proyecto: p, partidas, plantillas: pls, certificaciones: certs, usuarios, contactos, criterios: CRITERIOS, cuentas: CUENTA,
      puede: auth.tiene(req.usuario, 'certificar'), corte: corteDe(p) });
  }));
  app.put('/api/certificaciones/proyecto/:id/condiciones', editar, asyncH(async (req, res) => {
    const b = req.body || {}; const set = []; const v = [Number(req.params.id)];
    const poner = (col, val) => { v.push(val); set.push(`${col} = $${v.length}`); };
    if (b.responsable_id !== undefined) poner('responsable_id', Number(b.responsable_id) || null);
    if (b.comercial_id !== undefined) poner('comercial_id', Number(b.comercial_id) || null);
    if (b.cert_periodicidad !== undefined) { if (!['mensual', 'hitos', 'demanda'].includes(b.cert_periodicidad)) throw fallo(400, 'Periodicidad no válida'); poner('cert_periodicidad', b.cert_periodicidad); }
    if (b.cert_dia_corte !== undefined) { const d = Number(b.cert_dia_corte); if (!(d >= 1 && d <= 31)) throw fallo(400, 'Día de corte 1-31'); poner('cert_dia_corte', d); }
    if (b.cert_aprueba_tipo !== undefined) { if (!['cliente', 'direccion_facultativa', 'constructora'].includes(b.cert_aprueba_tipo)) throw fallo(400, 'No válido'); poner('cert_aprueba_tipo', b.cert_aprueba_tipo); }
    if (b.cert_aprueba_contacto_id !== undefined) poner('cert_aprueba_contacto_id', Number(b.cert_aprueba_contacto_id) || null);
    if (b.cert_aprueba_nombre !== undefined) poner('cert_aprueba_nombre', texto(b.cert_aprueba_nombre, 120));
    if (b.retencion_pct !== undefined) { const x = num(b.retencion_pct) ?? 0; if (x < 0 || x > 20) throw fallo(400, 'Retención 0-20 %'); poner('retencion_pct', x); }
    if (b.retencion_devolver !== undefined) poner('retencion_devolver', texto(b.retencion_devolver, 120));
    if (b.anticipo_importe !== undefined) { const x = num(b.anticipo_importe) ?? 0; if (x < 0) throw fallo(400, 'Anticipo no válido'); poner('anticipo_importe', x); }
    if (b.anticipo_modo !== undefined) { if (!['primeras', 'proporcional'].includes(b.anticipo_modo)) throw fallo(400, 'No válido'); poner('anticipo_modo', b.anticipo_modo); }
    if (b.cert_iva_pct !== undefined) { const x = num(b.cert_iva_pct); if (x == null || x < 0 || x > 21) throw fallo(400, 'IVA no válido'); poner('cert_iva_pct', x); }
    if (set.length) await query(`UPDATE proyectos SET ${set.join(', ')} WHERE id = $1`, v);
    const { rows: [bo] } = await query(`SELECT id FROM certificaciones WHERE proyecto_id = $1 AND estado = 'borrador'`, [v[0]]);
    if (bo) await recalcular(bo.id);
    res.json({ ok: true });
  }));
  // criterio y contrato de una partida
  app.put('/api/certificaciones/partidas/:id', editar, asyncH(async (req, res) => {
    const b = req.body || {}; const set = []; const v = [Number(req.params.id)];
    const poner = (col, val) => { v.push(val); set.push(`${col} = $${v.length}`); };
    if (b.criterio !== undefined) { if (!CRITERIOS[b.criterio]) throw fallo(400, 'Criterio no válido'); poner('cert_criterio', b.criterio); }
    if (b.plantilla_id !== undefined) poner('cert_plantilla_id', Number(b.plantilla_id) || null);
    if (b.unidad !== undefined) poner('cert_unidad', texto(b.unidad, 10));
    if (b.medicion !== undefined) poner('cert_medicion', num(b.medicion));
    if (b.precio !== undefined) poner('cert_precio', num(b.precio));
    if (b.pvp !== undefined) poner('pvp', num(b.pvp));
    if (b.modificado_nota !== undefined) poner('modificado_nota', texto(b.modificado_nota, 300));
    if (!set.length) return res.json({ ok: true });
    const { rows: [pa] } = await query(`UPDATE partidas SET ${set.join(', ')} WHERE id = $1 RETURNING proyecto_id`, v);
    if (!pa) throw fallo(404, 'Partida no encontrada');
    if (b.criterio === 'fases' && b.plantilla_id === undefined) {
      const pls = await plantillas(); const { rows: [x] } = await query('SELECT * FROM partidas WHERE id = $1', [v[0]]);
      if (!x.cert_plantilla_id) { const g = adivinar(x, pls); await query('UPDATE partidas SET cert_plantilla_id = $2 WHERE id = $1', [v[0], g.plantilla_id || pls.find((p) => p.criterio === 'fases')?.id || null]); }
    }
    const { rows: [bo] } = await query(`SELECT id FROM certificaciones WHERE proyecto_id = $1 AND estado = 'borrador'`, [pa.proyecto_id]);
    if (bo) await reproponer(bo.id);
    res.json({ ok: true });
  }));
  // modificado o adicional: una partida nueva del proyecto (precio aprobado)
  app.post('/api/certificaciones/proyecto/:id/modificado', editar, asyncH(async (req, res) => {
    const id = Number(req.params.id); const b = req.body || {};
    const nombre = texto(b.nombre, 120); if (!nombre) throw fallo(400, 'Falta el nombre');
    const imp = num(b.importe); const med = num(b.medicion); const precio = num(b.precio);
    if (imp == null && (med == null || precio == null)) throw fallo(400, 'Pon el importe, o la medición y el precio');
    const { rows: [n] } = await query(`SELECT count(*)::int + 1 AS n FROM partidas WHERE proyecto_id = $1 AND modificado`, [id]);
    const crit = med != null && precio != null ? 'medicion' : (CRITERIOS[b.criterio] ? b.criterio : 'avance');
    const { rows: [pa] } = await query(
      `INSERT INTO partidas (proyecto_id, codigo, nombre, orden, pvp, modificado, modificado_fecha, modificado_nota, cert_criterio, cert_unidad, cert_medicion, cert_precio)
       VALUES ($1,$2,$3,9000 + $4,$5,TRUE,$6,$7,$8,$9,$10,$11) RETURNING id`,
      [id, `M-${String(n.n).padStart(2, '0')}`, nombre, n.n, imp ?? r2(med * precio), fechaOk(b.fecha) || new Date().toISOString().slice(0, 10), texto(b.nota, 300), crit, texto(b.unidad, 10), med, precio]);
    const { rows: [bo] } = await query(`SELECT id FROM certificaciones WHERE proyecto_id = $1 AND estado = 'borrador'`, [id]);
    if (bo) await reproponer(bo.id);
    res.status(201).json(pa);
  }));
  app.post('/api/certificaciones/proyecto/:id/preparar', editar, asyncH(async (req, res) => {
    const cid = await preparar(Number(req.params.id), req.usuario, req.body || {});
    res.status(201).json(await detalle(cid));
  }));
  app.get('/api/certificaciones/:id', ver, asyncH(async (req, res) => res.json(await detalle(Number(req.params.id)))));
  app.get('/api/certificaciones/:id/pdf', ver, asyncH(async (req, res) => {
    const { buf, nombre } = await pdf(Number(req.params.id));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${req.query.descargar ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(nombre)}`);
    res.end(buf);
  }));
  app.put('/api/certificaciones/:id', editar, asyncH(async (req, res) => {
    const id = Number(req.params.id); await abierta(id); const b = req.body || {};
    if (b.nota !== undefined) await query('UPDATE certificaciones SET nota = $2 WHERE id = $1', [id, texto(b.nota, 1000)]);
    if (b.periodo_hasta !== undefined && fechaOk(b.periodo_hasta)) await query('UPDATE certificaciones SET periodo_hasta = $2 WHERE id = $1', [id, b.periodo_hasta]);
    res.json(await detalle(id));
  }));
  app.put('/api/certificaciones/lineas/:id', editar, asyncH(async (req, res) => {
    const { rows: [l] } = await query('SELECT * FROM certificacion_lineas WHERE id = $1', [Number(req.params.id)]);
    if (!l) throw fallo(404, 'Línea no encontrada');
    await abierta(l.certificacion_id); const b = req.body || {};
    if (b.origen !== undefined) {
      const o = num(b.origen); if (o == null || o < 0) throw fallo(400, 'Cantidad no válida');
      if (o < Number(l.anterior) - 0.0005 && !texto(b.motivo, 300)) throw fallo(400, `Es menos de lo ya certificado (${Number(l.anterior)}): di por qué`);
      if (o > Number(l.contratado_med) + 0.0005 && !texto(b.motivo, 300)) throw fallo(400, `Pasa de lo contratado (${Number(l.contratado_med)}): di por qué o añade un modificado`);
      const motivo = texto(b.motivo, 300) || (Math.abs(o - Number(l.propuesto || 0)) > 0.0005 ? l.motivo || 'ajustado a mano' : null);
      await query('UPDATE certificacion_lineas SET origen = $2, motivo = $3 WHERE id = $1', [l.id, r3(o), motivo]);
    } else if (b.motivo !== undefined) await query('UPDATE certificacion_lineas SET motivo = $2 WHERE id = $1', [l.id, texto(b.motivo, 300)]);
    await recalcular(l.certificacion_id);
    res.json(await detalle(l.certificacion_id));
  }));
  app.post('/api/certificaciones/:id/proponer', editar, asyncH(async (req, res) => {
    const id = Number(req.params.id);
    if (req.body?.todo) await query('UPDATE certificacion_lineas SET motivo = NULL WHERE certificacion_id = $1', [id]);
    await reproponer(id); res.json(await detalle(id));
  }));
  app.post('/api/certificaciones/:id/aprobar', editar, asyncH(async (req, res) => {
    const id = Number(req.params.id); const c = await abierta(id);
    await recalcular(id);
    const { rows: [x] } = await query('SELECT esta::float FROM certificaciones WHERE id = $1', [id]);
    if (Math.abs(x.esta) < 0.005 && !req.body?.forzar) throw fallo(400, 'Esta certificación es de 0 €: ajusta lo certificado o descártala');
    const { rows: [p] } = await query('SELECT p.cert_aprueba_tipo, p.cert_aprueba_nombre, cc.nombre AS contacto FROM proyectos p LEFT JOIN cliente_contactos cc ON cc.id = p.cert_aprueba_contacto_id WHERE p.id = $1', [c.proyecto_id]);
    await query(`UPDATE certificaciones SET estado = 'aprobada', aprobada_por = $2, aprobada_en = now(), aprueba_txt = $3 WHERE id = $1`,
      [id, req.usuario.id, texto(req.body?.aprueba, 200) || p.contacto || p.cert_aprueba_nombre || null]);
    await require('./piezas').alAprobarCert(id).catch((e) => console.error('piezas cert:', e.message));
    res.json(await detalle(id));
  }));
  app.post('/api/certificaciones/:id/reabrir', editar, asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const { rows: [c] } = await query('SELECT * FROM certificaciones WHERE id = $1', [id]);
    if (!c) throw fallo(404, 'Certificación no encontrada');
    if (c.estado !== 'aprobada') throw fallo(409, c.estado === 'borrador' ? 'Ya está en borrador' : 'Ya está facturada: quita antes la factura');
    const { rows: [otra] } = await query(`SELECT codigo FROM certificaciones WHERE proyecto_id = $1 AND numero > $2 AND estado <> 'anulada' LIMIT 1`, [c.proyecto_id, c.numero]);
    if (otra) throw fallo(409, `Hay una certificación posterior (${otra.codigo}): corrígelo en ella`);
    await query(`UPDATE certificaciones SET estado = 'borrador', aprobada_por = NULL, aprobada_en = NULL WHERE id = $1`, [id]);
    await require('./piezas').alReabrirCert(id).catch((e) => console.error('piezas cert:', e.message));
    res.json(await detalle(id));
  }));
  // factura de Factusol y cobro
  app.post('/api/certificaciones/:id/factura', editar, asyncH(async (req, res) => {
    const id = Number(req.params.id); const b = req.body || {};
    const { rows: [c] } = await query('SELECT estado FROM certificaciones WHERE id = $1', [id]);
    if (!c) throw fallo(404, 'Certificación no encontrada');
    if (b.quitar) { await query(`UPDATE certificaciones SET estado = 'aprobada', factura_num = NULL, factura_fecha = NULL, vence = NULL, cobrada_en = NULL WHERE id = $1 AND estado IN ('facturada', 'cobrada')`, [id]); return res.json(await detalle(id)); }
    if (!['aprobada', 'facturada'].includes(c.estado)) throw fallo(409, 'Primero se aprueba');
    const n = texto(b.factura_num, 40); if (!n) throw fallo(400, 'Pon el nº de la factura de Factusol');
    await query(`UPDATE certificaciones SET estado = 'facturada', factura_num = $2, factura_fecha = $3, vence = $4 WHERE id = $1`, [id, n, fechaOk(b.factura_fecha) || new Date().toISOString().slice(0, 10), fechaOk(b.vence)]);
    res.json(await detalle(id));
  }));
  app.post('/api/certificaciones/:id/cobro', editar, asyncH(async (req, res) => {
    const id = Number(req.params.id); const b = req.body || {};
    const { rows: [c] } = await query('SELECT estado FROM certificaciones WHERE id = $1', [id]);
    if (!c) throw fallo(404, 'Certificación no encontrada');
    if (b.quitar) await query(`UPDATE certificaciones SET estado = 'facturada', cobrada_en = NULL WHERE id = $1 AND estado = 'cobrada'`, [id]);
    else { if (c.estado !== 'facturada') throw fallo(409, 'Primero se apunta la factura'); await query(`UPDATE certificaciones SET estado = 'cobrada', cobrada_en = $2 WHERE id = $1`, [id, fechaOk(b.fecha) || new Date().toISOString().slice(0, 10)]); }
    res.json(await detalle(id));
  }));
  app.delete('/api/certificaciones/:id', editar, asyncH(async (req, res) => {
    const id = Number(req.params.id); await abierta(id);
    await query('DELETE FROM certificaciones WHERE id = $1', [id]);
    res.json({ ok: true });
  }));
  // plantillas de fases
  app.get('/api/cert-plantillas', ver, asyncH(async (req, res) => res.json({ plantillas: await plantillas(), cuentas: CUENTA, criterios: CRITERIOS })));
  app.put('/api/cert-plantillas/:id', editar, asyncH(async (req, res) => {
    const b = req.body || {}; const id = Number(req.params.id);
    if (b.fases !== undefined) {
      const fs = (Array.isArray(b.fases) ? b.fases : []).map((f) => ({ nombre: texto(f.nombre, 80), peso: num(f.peso) || 0, cuenta: CUENTA[f.cuenta] ? f.cuenta : 'taller' })).filter((f) => f.nombre);
      const tot = fs.reduce((s, f) => s + f.peso, 0);
      if (fs.length && Math.abs(tot - 100) > 0.01) throw fallo(400, `Los pesos suman ${tot} %: tienen que sumar 100 %`);
      await query('UPDATE cert_plantillas SET fases = $2, cambiado = now() WHERE id = $1', [id, JSON.stringify(fs)]);
    }
    if (b.nombre !== undefined) await query('UPDATE cert_plantillas SET nombre = $2 WHERE id = $1', [id, texto(b.nombre, 80)]);
    if (b.claves !== undefined) await query('UPDATE cert_plantillas SET claves = $2 WHERE id = $1', [id, texto(b.claves, 500)]);
    if (b.criterio !== undefined && CRITERIOS[b.criterio]) await query('UPDATE cert_plantillas SET criterio = $2 WHERE id = $1', [id, b.criterio]);
    if (b.activo !== undefined) await query('UPDATE cert_plantillas SET activo = $2 WHERE id = $1', [id, !!b.activo]);
    res.json({ plantillas: await plantillas() });
  }));
  app.post('/api/cert-plantillas', editar, asyncH(async (req, res) => {
    const n = texto(req.body?.nombre, 80); if (!n) throw fallo(400, 'Falta el nombre');
    await query(`INSERT INTO cert_plantillas (nombre, criterio, fases, orden) VALUES ($1, 'fases', $2, 100)`, [n, JSON.stringify([{ nombre: 'Fabricación', peso: 60, cuenta: 'taller' }, { nombre: 'Montaje', peso: 40, cuenta: 'obra' }])]);
    res.status(201).json({ plantillas: await plantillas() });
  }));
}

module.exports = { montar, sembrar, partidasDe, preparar, recalcular, CRITERIOS };
