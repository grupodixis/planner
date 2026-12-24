/* ✨ Planificador (fase 1): propone el cuadrante de los próximos días con su porqué, y Operaciones aplica lo que quiera.
   · Cuándo: cada día laborable a la hora de Ajustes (14:00 por defecto) y siempre que se pulse «✨ Planificar ahora».
   · Qué mira: lo mismo que el cuadrante (/api/tablero): lo «Por planificar», lo ya planificado, personas con sus
     capacidades y ausencias, festivos, días cerrados, avisos (gente ausente con trabajo, solapes…), dependencias,
     plazos y prioridad; y las instrucciones que Operaciones le escriba en Ajustes.
   · Qué propone: colocar tareas (fecha, hora, horas y quién) y mover tramos (otro día, otra hora, otra persona). Cada
     cambio con su porqué. Lo que no puede resolver, como pregunta.
   · NUNCA cambia el cuadrante: la propuesta queda abierta y la aplica una persona desde la pantalla (con las mismas
     llamadas que arrastrar a mano, así valen todas las comprobaciones de siempre). Se validan los cambios antes de
     enseñarlos: lo imposible se quita y lo dudoso lleva aviso.
   · Fases siguientes (claude/diseno-planificador.md): coordinar con obra y subcontratas, y aprender. */
const { query } = require('./db');
const auth = require('./auth');

const fallo = (s, m) => Object.assign(new Error(m), { status: s });
const hoyMadrid = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
const horaMadrid = () => new Date().toLocaleTimeString('es-ES', { timeZone: 'Europe/Madrid', hour: '2-digit', minute: '2-digit', hour12: false });
const masDias = (f, n) => { const d = new Date(`${f}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const dow = (f) => new Date(`${f}T12:00:00Z`).getUTCDay();
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const r2 = (x) => Math.round(Number(x || 0) * 100) / 100;
const media = (x) => Math.round(Number(x) * 4) / 4;   // rejilla de 15 minutos
const DEF = { activo: true, hora: '14:00', dias: 5, instrucciones: '' };

let listo = null;
const preparar = () => listo || (listo = (async () => {
  await query(`CREATE TABLE IF NOT EXISTS plan_propuestas (id SERIAL PRIMARY KEY, creado TIMESTAMPTZ NOT NULL DEFAULT now(),
    creado_por INT REFERENCES usuarios(id) ON DELETE SET NULL, origen TEXT NOT NULL DEFAULT 'boton', estado TEXT NOT NULL DEFAULT 'preparando',
    desde DATE, hasta DATE, resumen TEXT, cambios JSONB NOT NULL DEFAULT '[]', preguntas JSONB NOT NULL DEFAULT '[]', quitados JSONB NOT NULL DEFAULT '[]',
    modelo TEXT, ms INT, error TEXT, aplicado_en TIMESTAMPTZ, aplicado_por INT REFERENCES usuarios(id) ON DELETE SET NULL, aplicados INT[] NOT NULL DEFAULT '{}')`);
  await query(`UPDATE plan_propuestas SET estado = 'error', error = 'Se reinició el servidor mientras se preparaba' WHERE estado = 'preparando'`);
})().catch((e) => { listo = null; throw e; }));

async function ajustes() {
  const { rows: [r] } = await query(`SELECT valor FROM ajustes WHERE clave = 'planificador'`);
  return { ...DEF, ...(r?.valor || {}) };
}

/* ---------- los días que mira ---------- */
async function rango(origen) {
  const aj = await ajustes();
  const { festivosEnRango } = require('./ausencias');
  const hoy = hoyMadrid();
  // a mano: desde hoy (la planificación es viva); la automática: desde mañana
  let f = origen === 'auto' ? masDias(hoy, 1) : hoy;
  const fest = new Set((await festivosEnRango({ query }, hoy, masDias(hoy, 30))).map((x) => x.fecha));
  const dias = [];
  while (dias.length < Math.max(1, Math.min(10, Number(aj.dias) || 5))) {
    if (dow(f) !== 0 && dow(f) !== 6 && !fest.has(f)) dias.push(f);
    f = masDias(f, 1);
  }
  return { desde: dias[0], hasta: dias[dias.length - 1], dias, festivos: [...fest].filter((x) => x >= dias[0] && x <= dias[dias.length - 1]) };
}

/* ---------- lo que se le cuenta a la IA ---------- */
function contexto(t, r, aj) {
  const lineas = new Map(t.lineas.map((l) => [l.id, l]));
  const nomLinea = (id) => { const l = lineas.get(id); return l ? (l.es_obra ? `Obra ${l.proyecto_codigo || ''} ${l.proyecto_nombre || l.nombre}`.trim() : l.nombre) : null; };
  const cerrados = new Set(t.dias_cerrados || []);
  const personas = t.recursos.filter((x) => x.activo && x.tipo === 'operario').slice(0, 60).map((p) => ({
    id: p.id, nombre: p.nombre, categoria: p.categoria || undefined, area: nomLinea(p.linea_id) || undefined, sabe: p.capacidades_txt || undefined,
    ausencias: t.ausencias.filter((a) => a.recurso_id === p.id && a.hasta >= r.desde && a.desde <= r.hasta)
      .map((a) => `${a.desde}${a.hasta !== a.desde ? `→${a.hasta}` : ''}${a.hora_desde != null ? ` ${a.hora_desde}-${a.hora_hasta}h` : ''} ${a.texto || a.tipo}`) || undefined,
  }));
  const medios = t.recursos.filter((x) => x.activo && x.tipo !== 'operario').slice(0, 40).map((m) => ({ id: m.id, nombre: m.nombre, tipo: m.tipos_txt || m.tipo }));
  const tareaDe = new Map(t.tareas.map((x) => [x.id, x]));
  const ocupado = t.tramos.filter((tr) => tr.fecha >= r.desde).map((tr) => {
    const x = tareaDe.get(tr.tarea_id) || {};
    return {
      tramo_id: tr.id, fecha: tr.fecha, desde: tr.hora_inicio, hasta: r2(tr.hora_inicio + tr.duracion_h), tarea: `${x.codigo || x.orden_codigo || ''} ${x.nombre || ''}`.trim(),
      proyecto: x.proyecto || undefined, area: nomLinea(tr.linea_id) || undefined,
      personas: tr.asignados.filter((a) => a.tipo === 'operario').map((a) => a.id), medios: tr.asignados.filter((a) => a.tipo !== 'operario').map((a) => a.id),
      fijo: tr.cierre || cerrados.has(tr.fecha) || x.fijada ? true : undefined,
    };
  });
  const porPlanificar = t.tareas.filter((x) => x.estado !== 'hecha' && !x.proyecto_cerrado && !x.proveedor_id && !x.baja_presupuesto && r2(x.duracion_h - (x.horas_planificadas || 0)) > 0)
    .slice(0, 90).map((x) => ({
      tarea_id: x.id, tarea: `${x.codigo || x.orden_codigo} ${x.nombre}`, proyecto: x.proyecto ? `${x.proyecto} ${x.proyecto_alias || x.proyecto_nombre || ''}`.trim() : undefined,
      obra: x.obra || undefined, area: nomLinea(x.linea_id) || undefined, horas_pendientes: r2(x.duracion_h - (x.horas_planificadas || 0)),
      personas_a_la_vez: x.operarios_req || 1, pide_saber: x.capacidades?.length ? x.capacidades.map((k) => k.nombre) : undefined,
      pide_medios: x.requisitos_tipo?.length ? x.requisitos_tipo.map((k) => `${k.nombre}${k.cantidad > 1 ? ` ×${k.cantidad}` : ''}`) : undefined,
      entrega: x.fecha_entrega || undefined, prioridad: x.prio?.texto || undefined, critica: x.critica || undefined,
      despues_de: x.dependencias?.length ? x.dependencias.map((d) => `${d.codigo || ''} ${d.nombre || ''}${d.estado === 'hecha' ? ' (hecha)' : ''}`.trim()) : undefined,
      falta: x.condiciones_pendientes?.length ? x.condiciones_pendientes.map((c) => c.texto || c.mensaje || String(c)) : undefined,
      ya_planificado: x.tramos?.length ? x.tramos.map((y) => `${y.fecha} ${y.hora_inicio}h ${y.duracion_h}h`) : undefined,
    }));
  const avisos = (t.conflictos || []).filter((c) => c.fecha >= r.desde).slice(0, 60).map((c) => `${c.fecha}: ${c.mensaje}`);
  return {
    hoy: hoyMadrid(), ahora: horaMadrid(), dias_a_planificar: r.dias, festivos: r.festivos.length ? r.festivos : undefined, dias_cerrados: [...cerrados].filter((f) => f >= r.desde),
    jornada: { inicio: t.jornada.inicio, fin: t.jornada.fin, horas: t.jornada.horas },
    instrucciones_de_operaciones: aj.instrucciones || undefined,
    personas, medios, ya_planificado: ocupado, por_planificar: porPlanificar, avisos_del_cuadrante: avisos,
  };
}

const INSTRUCCIONES = `Eres el Planificador de HAM Menorca (carpintería metálica y aluminio: taller y montaje en obra). Preparas una PROPUESTA de cuadrante para los días que te doy. Una persona de Operaciones la revisa y aplica lo que quiera: tú no cambias nada.

Te paso: personas (operarios) con lo que saben y sus ausencias; medios (máquinas, vehículos); lo ya planificado (tramos con sus personas; "fijo" = cerrado en el parte o fijado: NO se toca); lo que está por planificar (con horas pendientes, cuántas personas a la vez, lo que pide saber, medios, entrega, prioridad, dependencias y lo que falta, p. ej. material); los avisos del cuadrante (alguien ausente con trabajo asignado, solapes, material tarde…); y las instrucciones de Operaciones (son reglas de la casa: cúmplelas).

Qué hacer, por este orden:
1. Arregla los avisos: lo asignado a alguien ausente, solapes, lo que no se hizo. Recoloca con el menor movimiento posible.
2. Coloca lo por planificar: primero lo crítico, lo de entrega más cercana y la prioridad alta; respeta las dependencias (después de lo que va antes) y no coloques lo que espera material antes de que llegue.
3. Cada persona, un trabajo a la vez; nadie con ausencia ese día (o esas horas); quien sepa lo que pide la tarea; tantas personas como pide; jornada de inicio a fin. Horas extra solo si hacen falta de verdad (p. ej. aprovechar un alquiler de grúa o plataforma, o llegar a una entrega): dilo en el porqué.
4. No muevas lo que está bien. No toques lo "fijo" ni los días cerrados. Mejor pocos cambios claros que muchos.
5. Lo que no puedas resolver (nadie sabe hacerlo, no cabe antes de la entrega, falta material…), como pregunta con 2-3 opciones.

Responde SOLO con JSON:
{
 "resumen": "2-3 frases: qué colocas, qué recolocas y qué queda sin resolver",
 "cambios": [
   { "tipo": "colocar", "tarea_id": n, "fecha": "AAAA-MM-DD", "hora_inicio": 7, "duracion_h": 8, "personas": [ids], "medios": [ids], "porque": "una frase concreta" },
   { "tipo": "mover", "tramo_id": n, "fecha": "AAAA-MM-DD" | null, "hora_inicio": n | null, "quitar": [ids de personas], "poner": [ids de personas], "porque": "…" }
 ],
 "preguntas": [ { "texto": "…", "opciones": ["…", "…"] } ]
}
Horas en decimal (7.5 = 7:30), en múltiplos de 15 minutos (0.25). Una tarea de varios días: un "colocar" por día. Máximo 40 cambios. Usa solo ids que te he dado. Todo en español, sin tecnicismos.`;

/* ---------- comprobar lo que propone la IA ---------- */
function validar(cambios, t, r) {
  const tareas = new Map(t.tareas.map((x) => [x.id, x]));
  const tramos = new Map(t.tramos.map((x) => [x.id, x]));
  const rec = new Map(t.recursos.filter((x) => x.activo).map((x) => [x.id, x]));
  const cerrados = new Set(t.dias_cerrados || []);
  const dias = new Set(r.dias);
  const ausente = (id, f, a, b) => t.ausencias.some((x) => x.recurso_id === id && x.desde <= f && x.hasta >= f
    && (x.hora_desde == null || (a < Number(x.hora_hasta) && b > Number(x.hora_desde))));
  // ocupación por persona y día (lo planificado + lo que ya se ha aceptado de la propuesta)
  const ocup = new Map();
  const ocupar = (id, f, a, b, que) => { const k = `${id}|${f}`; ocup.set(k, [...(ocup.get(k) || []), { a, b, que }]); };
  for (const tr of t.tramos) for (const x of tr.asignados) ocupar(x.id, tr.fecha, x.desde ?? tr.hora_inicio, x.hasta ?? tr.hora_inicio + tr.duracion_h, tr.id);
  const choca = (id, f, a, b, salvo) => (ocup.get(`${id}|${f}`) || []).find((o) => o.que !== salvo && a < o.b && b > o.a);
  const pend = new Map(t.tareas.map((x) => [x.id, r2(x.duracion_h - (x.horas_planificadas || 0))]));
  const buenos = []; const quitados = [];
  const nombre = (id) => rec.get(id)?.nombre || `#${id}`;
  for (const [i, c0] of (Array.isArray(cambios) ? cambios : []).slice(0, 40).entries()) {
    const c = { ...c0, id: i + 1, avisos: [] };
    const fuera = (m) => { const tt = tareas.get(Number(c.tarea_id ?? tramos.get(Number(c.tramo_id))?.tarea_id)); quitados.push({ ...c, titulo: tt ? `${tt.codigo || tt.orden_codigo} ${tt.nombre}` : null, motivo: m }); };
    const ids = (l) => [...new Set((Array.isArray(l) ? l : []).map(Number))].filter((x) => rec.has(x));
    if (c.tipo === 'colocar') {
      const x = tareas.get(Number(c.tarea_id));
      if (!x) { fuera('Esa tarea no existe'); continue; }
      if (x.proyecto_cerrado) { fuera('Su proyecto está cerrado'); continue; }
      if (!FECHA.test(c.fecha) || !dias.has(c.fecha) || cerrados.has(c.fecha)) { fuera(`Día no válido (${c.fecha})`); continue; }
      c.tarea_id = x.id; c.hora_inicio = media(c.hora_inicio ?? t.jornada.inicio); c.duracion_h = media(c.duracion_h || 0);
      if (c.duracion_h <= 0 || c.hora_inicio < 0 || c.hora_inicio + c.duracion_h > 24) { fuera('Horas no válidas'); continue; }
      if ((pend.get(x.id) || 0) <= 0) { fuera('Ya está planificada entera'); continue; }
      if (c.duracion_h > pend.get(x.id)) { c.avisos.push(`pasa de lo pendiente (${pend.get(x.id)} h): se pone lo pendiente`); c.duracion_h = media(pend.get(x.id)) || 0.5; }
      c.personas = ids(c.personas).filter((id) => rec.get(id).tipo === 'operario'); c.medios = ids(c.medios).filter((id) => rec.get(id).tipo !== 'operario');
      const fin = c.hora_inicio + c.duracion_h;
      const aus = c.personas.filter((id) => ausente(id, c.fecha, c.hora_inicio, fin));
      if (aus.length) { c.personas = c.personas.filter((id) => !aus.includes(id)); c.avisos.push(`${aus.map(nombre).join(', ')} no está ese día: quitado`); }
      if (!c.personas.length && !x.proveedor_id) { fuera('Sin nadie disponible'); continue; }
      for (const id of [...c.personas, ...c.medios]) { const o = choca(id, c.fecha, c.hora_inicio, fin); if (o) c.avisos.push(`${nombre(id)} ya tiene algo a esa hora`); }
      if (c.personas.length < (x.operarios_req || 1)) c.avisos.push(`pide ${x.operarios_req} personas y van ${c.personas.length}`);
      const sabe = new Set(c.personas.flatMap((id) => rec.get(id).capacidades || []));
      const falta = (x.capacidades || []).filter((k) => !sabe.has(k.id));
      if (falta.length) c.avisos.push(`nadie de los puestos sabe: ${falta.map((k) => k.nombre).join(', ')}`);
      if (c.hora_inicio < t.jornada.inicio || fin > t.jornada.fin) c.avisos.push('fuera de jornada: horas extra');
      for (const id of [...c.personas, ...c.medios]) ocupar(id, c.fecha, c.hora_inicio, fin, `p${c.id}`);
      pend.set(x.id, r2(pend.get(x.id) - c.duracion_h));
      c.titulo = `${x.codigo || x.orden_codigo} ${x.nombre}`; c.proyecto = x.proyecto || null; c.color = x.orden_color || null; c.linea_id = x.linea_id || null;
      buenos.push(c);
    } else if (c.tipo === 'mover') {
      const tr = tramos.get(Number(c.tramo_id));
      if (!tr) { fuera('Ese tramo no existe'); continue; }
      if (tr.cierre || cerrados.has(tr.fecha)) { fuera('Está cerrado en el parte: no se mueve'); continue; }
      const x = tareas.get(tr.tarea_id) || {};
      c.tramo_id = tr.id; c.tarea_id = tr.tarea_id;
      c.fecha = FECHA.test(c.fecha || '') ? c.fecha : null;
      if (c.fecha && (!dias.has(c.fecha) || cerrados.has(c.fecha))) { fuera(`Día no válido (${c.fecha})`); continue; }
      c.hora_inicio = c.hora_inicio != null ? media(c.hora_inicio) : null;
      const actuales = tr.asignados.map((a) => a.id);
      c.quitar = ids(c.quitar).filter((id) => actuales.includes(id));
      c.poner = ids(c.poner).filter((id) => !actuales.includes(id));
      const f = c.fecha || tr.fecha; const a = c.hora_inicio ?? tr.hora_inicio; const b = a + tr.duracion_h;
      if (f === tr.fecha && a === tr.hora_inicio && !c.quitar.length && !c.poner.length) { fuera('No cambia nada'); continue; }
      const quedan = [...actuales.filter((id) => !c.quitar.includes(id)), ...c.poner];
      const aus = quedan.filter((id) => rec.get(id)?.tipo === 'operario' && ausente(id, f, a, b));
      if (aus.length) c.avisos.push(`${aus.map(nombre).join(', ')} no está ese día`);
      for (const id of quedan) { const o = choca(id, f, a, b, tr.id); if (o) c.avisos.push(`${nombre(id)} ya tiene algo a esa hora`); }
      c.de = { fecha: tr.fecha, hora_inicio: tr.hora_inicio, personas: actuales };
      c.duracion_h = tr.duracion_h;
      c.titulo = `${x.codigo || x.orden_codigo || ''} ${x.nombre || ''}`.trim(); c.proyecto = x.proyecto || null; c.color = x.orden_color || null;
      buenos.push(c);
    } else fuera('Tipo de cambio desconocido');
    c.porque = String(c.porque || '').slice(0, 400);
  }
  return { buenos, quitados };
}

/* ---------- preparar una propuesta ---------- */
let enMarcha = null;
async function proponer({ usuarioId, origen = 'boton' }) {
  await preparar();
  if (enMarcha) return enMarcha;
  const r = await rango(origen);
  const { rows: [p] } = await query(`INSERT INTO plan_propuestas (creado_por, origen, desde, hasta) VALUES ($1,$2,$3,$4) RETURNING id`, [usuarioId, origen, r.desde, r.hasta]);
  enMarcha = (async () => {
    const t0 = Date.now(); let modelo = null;
    try {
      const cfg = await require('./ia-proveedores').activo();
      const aj = await require('./ia').ajustesIA();
      if (!aj.activo || !cfg?.modelo) throw fallo(409, 'La IA está apagada o sin configurar (Recursos › IA)');
      modelo = cfg.modelo;
      const { rows: [u] } = await query('SELECT id FROM usuarios WHERE id = $1', [usuarioId]);
      const t = await require('./ia').getComo(u, `/api/tablero?desde=${r.desde}&hasta=${r.hasta}`);
      const ctx = contexto(t, r, await ajustes());
      const res = await require('./correo-ia').llamarIA({ ...cfg }, INSTRUCCIONES, JSON.stringify(ctx), [], { maxTokens: 12000, ms: 240000 });
      const d = res.datos || {};
      const { buenos, quitados } = validar(d.cambios, t, r);
      const preguntas = (Array.isArray(d.preguntas) ? d.preguntas : []).slice(0, 10).map((q) => ({ texto: String(q.texto || q).slice(0, 400), opciones: (q.opciones || []).slice(0, 4).map((o) => String(o).slice(0, 120)) }));
      // la anterior que siga abierta queda sustituida
      await query(`UPDATE plan_propuestas SET estado = 'sustituida' WHERE estado = 'abierta' AND id <> $1`, [p.id]);
      await query(`UPDATE plan_propuestas SET estado = 'abierta', resumen = $2, cambios = $3, preguntas = $4, quitados = $5, modelo = $6, ms = $7 WHERE id = $1`,
        [p.id, String(d.resumen || '').slice(0, 1200), JSON.stringify(buenos), JSON.stringify(preguntas), JSON.stringify(quitados), modelo, Date.now() - t0]);
      query(`INSERT INTO ia_registro (usuario_id, canal, herramienta, riesgo, args, ok, ms, resumen) VALUES ($1, 'app', 'planificador', 'borrador', $2, TRUE, $3, $4)`,
        [usuarioId, JSON.stringify({ propuesta: p.id, desde: r.desde, hasta: r.hasta }), Date.now() - t0, `${buenos.length} cambios · ${preguntas.length} preguntas`]).catch(() => {});
      const n = require('./notificaciones');
      n.avisarLuego(await n.conPermiso('planificar'), 'planificador', {
        titulo: `✨ Propuesta del Planificador: ${buenos.length} cambio${buenos.length === 1 ? '' : 's'}`,
        cuerpo: String(d.resumen || '').slice(0, 160) || `Del ${r.desde} al ${r.hasta}`, url: '/?plan=1', tag: 'planificador',
      });
    } catch (e) {
      await query(`UPDATE plan_propuestas SET estado = 'error', error = $2, modelo = $3, ms = $4 WHERE id = $1`, [p.id, e.message, modelo, Date.now() - t0]);
      console.warn('planificador', e.message);
    } finally { enMarcha = null; }
  })();
  return enMarcha;
}

async function ultima() {
  await preparar();
  const { rows: [p] } = await query(`SELECT p.*, p.desde::text AS desde, p.hasta::text AS hasta, u.nombre AS por FROM plan_propuestas p LEFT JOIN usuarios u ON u.id = p.creado_por
    WHERE p.estado IN ('preparando', 'abierta', 'error') ORDER BY p.id DESC LIMIT 1`);
  return p || null;
}

/* ---------- cada día a su hora ---------- */
let ultimoDia = null;
async function reloj() {
  try {
    const aj = await ajustes();
    if (!aj.activo) return;
    const hoy = hoyMadrid();
    if (ultimoDia === hoy || dow(hoy) === 0 || dow(hoy) === 6 || horaMadrid() < aj.hora) return;
    await preparar();
    const { rows: [ya] } = await query(`SELECT 1 FROM plan_propuestas WHERE origen = 'auto' AND (creado AT TIME ZONE 'Europe/Madrid')::date = $1::date`, [hoy]);
    ultimoDia = hoy;
    if (ya) return;
    const { festivosEnRango } = require('./ausencias');
    if ((await festivosEnRango({ query }, hoy, hoy)).length) return;
    const quien = (await require('./notificaciones').conPermiso('planificar'))[0];
    if (quien) proponer({ usuarioId: quien, origen: 'auto' });
  } catch (e) { console.warn('planificador reloj', e.message); }
}

function montar(app, asyncH) {
  const P = auth.permiso('planificar');
  preparar().catch((e) => console.warn('planificador', e.message));
  setInterval(reloj, 60e3).unref?.();
  app.get('/api/planificador', P, asyncH(async (req, res) => res.json({ propuesta: await ultima(), ajustes: await ajustes() })));
  app.post('/api/planificador', P, asyncH(async (req, res) => {
    proponer({ usuarioId: req.usuario.id, origen: 'boton' });
    await new Promise((ok) => setTimeout(ok, 150));
    res.status(202).json({ propuesta: await ultima() });
  }));
  // lo que se aplicó desde la pantalla (las llamadas al cuadrante las hace la pantalla, como al arrastrar)
  app.post('/api/planificador/:id(\\d+)/aplicado', P, asyncH(async (req, res) => {
    const ids = (req.body?.ids || []).map(Number).filter(Number.isInteger);
    const { rows: [p] } = await query(`UPDATE plan_propuestas SET estado = 'aplicada', aplicado_en = now(), aplicado_por = $2, aplicados = $3 WHERE id = $1 AND estado = 'abierta' RETURNING id`,
      [Number(req.params.id), req.usuario.id, ids]);
    if (!p) throw fallo(409, 'Esa propuesta ya no está abierta');
    res.json({ ok: true });
  }));
  app.post('/api/planificador/:id(\\d+)/descartar', P, asyncH(async (req, res) => {
    await query(`UPDATE plan_propuestas SET estado = 'descartada', aplicado_por = $2, aplicado_en = now() WHERE id = $1 AND estado IN ('abierta', 'error')`, [Number(req.params.id), req.usuario.id]);
    res.json({ ok: true });
  }));
  app.put('/api/planificador/ajustes', P, asyncH(async (req, res) => {
    const b = req.body || {}; const a = await ajustes();
    const v = { activo: b.activo != null ? !!b.activo : a.activo, hora: /^\d{2}:\d{2}$/.test(b.hora || '') ? b.hora : a.hora,
      dias: Math.max(1, Math.min(10, Number(b.dias) || a.dias)), instrucciones: b.instrucciones != null ? String(b.instrucciones).slice(0, 4000) : a.instrucciones };
    await query(`INSERT INTO ajustes (clave, valor) VALUES ('planificador', $1) ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor`, [JSON.stringify(v)]);
    ultimoDia = null;
    res.json(v);
  }));
}

module.exports = { montar, proponer, validar, contexto };
