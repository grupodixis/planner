/* ⚡ Ruta crítica: qué tareas no pueden retrasarse sin que se retrase la entrega.
   Con lo planificado (primer y último día de cada tarea), las dependencias (y su espera) y la entrega de cada OT:
   el último día en que puede acabar cada tarea sin retrasar a las que van detrás ni a la entrega. La holgura es la
   diferencia, en días laborables (sin fines de semana ni festivos). Holgura 0 → crítica; negativa → ya va tarde.
   Si la OT no tiene entrega, cuenta como entrega el final planificado del proyecto (la cadena más larga es la crítica).
   Las tareas sin planificar no entran (salen como bloqueo aparte). */
const { query } = require('./db');

async function calcular(proyectoIds) {
  const out = new Map();
  if (!proyectoIds?.length) return out;
  const { rows: ts } = await query(`
    SELECT t.id, t.estado, o.proyecto_id, o.fecha_entrega::text AS entrega,
           (SELECT min(x.fecha)::text FROM tramos x WHERE x.tarea_id = t.id) AS ini,
           (SELECT max(x.fecha)::text FROM tramos x WHERE x.tarea_id = t.id) AS fin
      FROM tareas t JOIN ordenes o ON o.id = t.orden_id
     WHERE o.proyecto_id = ANY($1) AND t.estado <> 'hecha'`, [proyectoIds]);
  const tarea = new Map(ts.filter((t) => t.ini).map((t) => [t.id, t]));
  if (!tarea.size) return out;
  const { rows: deps } = await query(`SELECT tarea_id, depende_de_id, COALESCE(espera_h, 0)::float AS espera_h FROM tarea_dependencias WHERE tarea_id = ANY($1)`, [[...tarea.keys()]]);
  // calendario laborable: índice de cada día
  const fechas = [...tarea.values()].flatMap((t) => [t.ini, t.fin, t.entrega]).filter(Boolean).sort();
  const desde = fechas[0]; const hasta = fechas[fechas.length - 1];
  const { rows: fes } = await query('SELECT fecha::text AS f FROM festivos WHERE fecha BETWEEN $1 AND $2', [desde, hasta]);
  const festivo = new Set(fes.map((x) => x.f));
  const idx = new Map(); let n = 0;
  for (let d = new Date(`${desde}T12:00:00Z`); d <= new Date(`${hasta}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) {
    const f = d.toISOString().slice(0, 10); const dow = d.getUTCDay();
    if (dow !== 0 && dow !== 6 && !festivo.has(f)) n++;
    idx.set(f, n);   // (un día no laborable comparte índice con el laborable anterior)
  }
  const I = (f) => idx.get(f) ?? 0;
  const sucesores = new Map();
  for (const d of deps) {
    if (!tarea.has(d.depende_de_id)) continue;
    if (!sucesores.has(d.depende_de_id)) sucesores.set(d.depende_de_id, []);
    sucesores.get(d.depende_de_id).push({ id: d.tarea_id, lag: Math.ceil(d.espera_h / 24) });
  }
  // fin del proyecto (si la OT no tiene entrega)
  const finProy = new Map();
  for (const t of tarea.values()) finProy.set(t.proyecto_id, Math.max(finProy.get(t.proyecto_id) || 0, I(t.fin)));
  const lf = new Map(); const visitando = new Set();
  const ultimoFin = (id) => {
    if (lf.has(id)) return lf.get(id);
    if (visitando.has(id)) return Infinity;   // (ciclo: no se sigue)
    visitando.add(id);
    const t = tarea.get(id);
    let lim = t.entrega ? I(t.entrega) : finProy.get(t.proyecto_id);
    for (const s of sucesores.get(id) || []) {
      const st = tarea.get(s.id); if (!st) continue;
      const dur = I(st.fin) - I(st.ini);
      // la de detrás empieza al día siguiente (o el mismo día, si ya está planificada así: relevo por horas)
      const relevo = Math.max(0, Math.min(1, I(st.ini) - I(t.fin)));
      lim = Math.min(lim, ultimoFin(s.id) - dur - s.lag - relevo);
    }
    visitando.delete(id); lf.set(id, lim);
    return lim;
  };
  for (const [id, t] of tarea) {
    const h = ultimoFin(id) - I(t.fin);
    if (Number.isFinite(h)) out.set(id, { holgura: h, critica: h <= 0, tarde: h < 0 });
  }
  return out;
}

module.exports = { calcular };
