/* Rendimientos reales: lo que de verdad cuesta cada concepto, medido en los partes.

   El compositor y el presupuestador estiman las horas con el **desglose** de cada tarea
   (concepto × cantidad × rendimiento = horas-persona), y ese rendimiento sale hoy de lo que
   escribimos a mano en las Skills. Aquí se mide el de verdad:

     · De cada tarea TERMINADA que tiene desglose se sabe lo previsto (h-persona del desglose) y
       lo real (horas de los partes de sus operarios).
     · El desvío de la tarea se reparte entre sus conceptos en proporción a las horas previstas de
       cada uno: no se puede saber cuál de los conceptos se alargó, así que se reparte y se dice.
     · Una tarea con UN SOLO concepto mide ese concepto sin repartir nada: esas son las muestras
       «exactas» y se cuentan aparte, porque son las que de verdad sostienen el número.

   El resultado es una tabla por concepto + unidad con el rendimiento que usamos y el medido, que
   se enseña en Informes › ⏱ Rendimientos y que se le pasa a la IA al componer y al presupuestar.

   No cambia nada solo: propone. Quien compone decide si lo aplica. */
const { query } = require('./db');
const auth = require('./auth');

const fallo = (status, msg) => Object.assign(new Error(msg), { status });
const r2 = (n) => Math.round(n * 100) / 100;
const r3 = (n) => Math.round(n * 1000) / 1000;
const num = (v) => { const n = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };

// Meses de partes que se miran y muestras mínimas para fiarse
const MESES = 18;
const MINIMAS = 3;

// Clave de agrupación: el concepto escrito por la IA varía («Corte de perfiles», «cortar perfil»),
// así que se normaliza y se quitan las palabras que no distinguen nada.
const VACIAS = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'en', 'y', 'con', 'para', 'por', 'a', 'al', 'un', 'una']);
// Raiz de una palabra: quita plural, infinitivo y la -e final para que «corte», «cortes» y «cortar» agrupen juntos.
const raiz = (p) => {
  let x = p;
  if (x.length > 4) x = x.replace(/(ciones|cion)$/, 'c');
  if (x.length > 4) x = x.replace(/(es|s)$/, '');
  if (x.length > 4) x = x.replace(/[ea]r$/, '');
  if (x.length > 4) x = x.replace(/e$/, '');
  return x;
};
const clave = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9\u00f1 ]+/g, ' ').split(/\s+/)
  .filter((p) => p && !VACIAS.has(p)).map(raiz)
  .filter(Boolean).sort().join(' ');
const unidadClave = (u) => String(u || '').toLowerCase().trim().replace(/[.\s]+$/, '') || 'ud';

// Tareas terminadas con desglose y con horas reales apuntadas
async function observaciones() {
  const { rows } = await query(
    `SELECT t.id, t.nombre, t.desglose, t.hecha_en, o.proyecto_id, p.nombre AS proyecto,
            (COALESCE(t.duracion_inicial_h, t.duracion_h) * GREATEST(t.operarios_req, 1))::float AS prev_tarea_h,
            COALESCE((SELECT sum(g.horas) FROM registros g JOIN recursos r ON r.id = g.recurso_id AND r.tipo = 'operario'
                       WHERE g.tarea_id = t.id AND g.tipo = 'productivo'), 0)::float AS real_h
       FROM tareas t
       JOIN ordenes o ON o.id = t.orden_id
       JOIN proyectos p ON p.id = o.proyecto_id
      WHERE t.estado = 'hecha' AND t.proveedor_id IS NULL AND t.desglose IS NOT NULL
        AND t.hecha_en >= now() - ($1 || ' months')::interval
      ORDER BY t.hecha_en DESC`, [String(MESES)]);
  return rows.filter((t) => t.real_h > 0 && Array.isArray(t.desglose) && t.desglose.length);
}

// Agrupa por concepto + unidad. Cada línea del desglose aporta una observación con su peso.
function agrupar(tareas) {
  const g = new Map();
  for (const t of tareas) {
    // solo cuentan las líneas con cantidad y rendimiento: las que de verdad son un rendimiento
    const utiles = t.desglose.filter((d) => num(d.cantidad) > 0 && num(d.rendimiento) > 0 && num(d.horas_persona) > 0);
    if (!utiles.length) continue;
    const prevDesglose = t.desglose.reduce((s, d) => s + num(d.horas_persona), 0);
    if (prevDesglose <= 0) continue;
    // cuánto se alargó (o acortó) la tarea entera
    const factor = t.real_h / prevDesglose;
    const sola = t.desglose.length === 1;
    for (const d of utiles) {
      const k = `${clave(d.concepto)}|${unidadClave(d.unidad)}`;
      if (!clave(d.concepto)) continue;
      if (!g.has(k)) g.set(k, { etiquetas: new Map(), fases: new Map(), unidad: unidadClave(d.unidad), obs: [] });
      const o = g.get(k);
      o.etiquetas.set(d.concepto, (o.etiquetas.get(d.concepto) || 0) + 1);
      if (d.fase) o.fases.set(d.fase, (o.fases.get(d.fase) || 0) + 1);
      o.obs.push({
        tarea_id: t.id, tarea: t.nombre, proyecto_id: t.proyecto_id, proyecto: t.proyecto, hecha_en: t.hecha_en,
        cantidad: num(d.cantidad), unidad: unidadClave(d.unidad),
        rend_usado: num(d.rendimiento),
        // el desvío se reparte en proporción a las horas previstas de la línea
        rend_real: num(d.rendimiento) * factor,
        horas_prev: num(d.horas_persona), horas_real: num(d.horas_persona) * factor,
        exacta: sola,
      });
    }
  }
  return g;
}

// De las observaciones de un concepto, el número que se enseña
function resumir(k, o) {
  const obs = o.obs;
  const peso = obs.reduce((s, x) => s + x.horas_prev, 0);
  if (peso <= 0) return null;
  const media = (f) => obs.reduce((s, x) => s + f(x) * x.horas_prev, 0) / peso;
  const usado = media((x) => x.rend_usado);
  const real = media((x) => x.rend_real);
  // dispersión: cuánto se separan entre sí las muestras (desviación típica ponderada, en %)
  const v = obs.reduce((s, x) => s + ((x.rend_real - real) ** 2) * x.horas_prev, 0) / peso;
  const masFrecuente = (m) => [...m].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  const tareas = new Set(obs.map((x) => x.tarea_id));
  return {
    concepto: k.split('|')[0],
    etiqueta: masFrecuente(o.etiquetas),
    unidad: o.unidad,
    fase: masFrecuente(o.fases),
    muestras: tareas.size,
    exactas: new Set(obs.filter((x) => x.exacta).map((x) => x.tarea_id)).size,
    cantidad: r2(obs.reduce((s, x) => s + x.cantidad, 0)),
    horas_prev: r2(obs.reduce((s, x) => s + x.horas_prev, 0)),
    horas_real: r2(obs.reduce((s, x) => s + x.horas_real, 0)),
    rendimiento_usado: r3(usado),
    rendimiento_real: r3(real),
    desvio_pct: usado > 0 ? Math.round(((real - usado) / usado) * 100) : null,
    dispersion_pct: real > 0 ? Math.round((Math.sqrt(v) / real) * 100) : null,
  };
}

async function calcular() {
  const tareas = await observaciones();
  const grupos = agrupar(tareas);
  const filas = [...grupos].map(([k, o]) => resumir(k, o)).filter(Boolean);
  await query('BEGIN');
  try {
    await query('DELETE FROM rendimientos');
    for (const f of filas) {
      await query(
        `INSERT INTO rendimientos (concepto, etiqueta, unidad, fase, muestras, exactas, cantidad, horas_prev, horas_real,
                                   rendimiento_usado, rendimiento_real, desvio_pct, dispersion_pct)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
         ON CONFLICT (concepto, unidad) DO UPDATE SET etiqueta = EXCLUDED.etiqueta, fase = EXCLUDED.fase,
           muestras = EXCLUDED.muestras, exactas = EXCLUDED.exactas, cantidad = EXCLUDED.cantidad,
           horas_prev = EXCLUDED.horas_prev, horas_real = EXCLUDED.horas_real,
           rendimiento_usado = EXCLUDED.rendimiento_usado, rendimiento_real = EXCLUDED.rendimiento_real,
           desvio_pct = EXCLUDED.desvio_pct, dispersion_pct = EXCLUDED.dispersion_pct, calculado_en = now()`,
        [f.concepto, f.etiqueta, f.unidad, f.fase, f.muestras, f.exactas, f.cantidad, f.horas_prev, f.horas_real,
          f.rendimiento_usado, f.rendimiento_real, f.desvio_pct, f.dispersion_pct]);
    }
    await query('COMMIT');
  } catch (e) { await query('ROLLBACK').catch(() => {}); throw e; }
  return { conceptos: filas.length, tareas: tareas.length };
}

async function lista() {
  const { rows } = await query(
    `SELECT * FROM rendimientos ORDER BY (muestras >= $1) DESC, abs(COALESCE(desvio_pct, 0)) DESC, horas_real DESC`, [MINIMAS]);
  const { rows: [t] } = await query(
    `SELECT count(*)::int AS tareas, max(calculado_en) AS calculado_en FROM rendimientos`);
  return {
    minimas: MINIMAS, meses: MESES, calculado_en: t?.calculado_en || null,
    rendimientos: rows.map((r) => ({
      ...r,
      cantidad: Number(r.cantidad), horas_prev: Number(r.horas_prev), horas_real: Number(r.horas_real),
      rendimiento_usado: Number(r.rendimiento_usado), rendimiento_real: Number(r.rendimiento_real),
      fiable: r.muestras >= MINIMAS,
    })),
  };
}

// Las muestras de un concepto, para poder mirar de dónde sale el número
async function detalle(concepto, unidad) {
  const tareas = await observaciones();
  const g = agrupar(tareas);
  const o = g.get(`${concepto}|${unidadClave(unidad)}`);
  if (!o) throw fallo(404, 'Ese concepto no tiene muestras');
  return {
    concepto, unidad: o.unidad,
    muestras: o.obs.map((x) => ({
      tarea_id: x.tarea_id, tarea: x.tarea, proyecto_id: x.proyecto_id, proyecto: x.proyecto, hecha_en: x.hecha_en,
      cantidad: r2(x.cantidad), rendimiento_usado: r3(x.rend_usado), rendimiento_real: r3(x.rend_real),
      horas_prev: r2(x.horas_prev), horas_real: r2(x.horas_real), exacta: x.exacta,
    })).sort((a, b) => new Date(b.hecha_en) - new Date(a.hecha_en)),
  };
}

/* Para la IA (compositor y presupuestador): solo lo que tiene muestras suficientes, en una línea por
   concepto y lo más corto posible. Es DATO medido, no una instrucción: la IA lo usa para estimar. */
async function paraIA(max = 60) {
  const { rows } = await query(
    `SELECT etiqueta, unidad, fase, muestras, exactas, rendimiento_usado, rendimiento_real, desvio_pct, dispersion_pct
       FROM rendimientos WHERE muestras >= $1 ORDER BY horas_real DESC LIMIT $2`, [MINIMAS, max]);
  if (!rows.length) return null;
  const linea = (r) => `- ${r.etiqueta} (${r.unidad}${r.fase ? `, ${r.fase}` : ''}): real ${Number(r.rendimiento_real)} h/${r.unidad}`
    + ` · se estimó ${Number(r.rendimiento_usado)} (${r.desvio_pct > 0 ? '+' : ''}${r.desvio_pct} %)`
    + ` · ${r.muestras} tarea${r.muestras > 1 ? 's' : ''}${r.exactas ? `, ${r.exactas} sin repartir` : ''}`
    + `${r.dispersion_pct != null ? ` · dispersión ${r.dispersion_pct} %` : ''}`;
  return `RENDIMIENTOS REALES MEDIDOS EN LOS PARTES (horas-persona por unidad).
Son datos de obras ya terminadas de esta empresa: **tienen prioridad sobre los rendimientos de referencia de las Skills**.
Si un concepto que vas a usar está en esta lista, usa el rendimiento real. Si la dispersión pasa del 40 % o hay menos de
${MINIMAS} tareas, úsalo con prudencia y dilo en las dudas. Donde el desvío sea grande, explica en el resumen que has
estimado con lo real y no con la Skill.
${rows.map(linea).join('\n')}`;
}

function montar(app) {
  const asyncH = (fn) => (req, res, next) => fn(req, res, next).catch(next);
  const ver = auth.permiso('componer', 'presupuestos', 'costes', 'proyectos');

  app.get('/api/rendimientos', ver, asyncH(async (req, res) => res.json(await lista())));
  app.get('/api/rendimientos/detalle', ver, asyncH(async (req, res) => {
    const c = String(req.query.concepto || '').trim();
    if (!c) throw fallo(400, 'Falta el concepto');
    res.json(await detalle(c, req.query.unidad));
  }));
  app.post('/api/rendimientos/recalcular', ver, asyncH(async (req, res) => {
    const r = await calcular();
    res.json({ ...r, ...(await lista()) });
  }));

  // Se recalcula solo: un minuto después de arrancar y cada 6 horas (los partes del día ya están cerrados)
  const solo = () => calcular().catch((e) => console.error('rendimientos:', e.message));
  setTimeout(solo, 60000).unref?.();
  setInterval(solo, 6 * 3600 * 1000).unref?.();
}

module.exports = { montar, calcular, lista, detalle, paraIA };
