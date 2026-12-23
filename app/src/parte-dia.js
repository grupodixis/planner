/* 👤 El parte, por personas y por tareas (23/12/2026)
   · personas(): la jornada de cada uno, trozo a trozo (lo cerrado, lo planificado sin cerrar, lo de fuera del plan, las
     reuniones, las ausencias) y lo que falta por explicar: huecos, horas fuera de su turno sin decidir y horas en dos
     sitios a la vez. Avisa a partir de 15 minutos (decisión de Pablo). «Dar por bueno» queda anotado con esas horas: si
     luego falta más, vuelve a salir.
   · tareas(): los tramos del día juntos por tarea, con lo que dijeron los operarios como propuesta.
   Las cuentas son funciones sin base de datos (test/parte-dia.test.js). */
const MIN = 0.25;
const r2 = (x) => Math.round(x * 100) / 100;
const EPS = 1e-6;

// intervalos unidos y ordenados
function unir(l) {
  const o = [];
  for (const [a, b] of l.filter(([x, y]) => y > x + EPS).sort((x, y) => x[0] - y[0])) {
    const u = o[o.length - 1];
    if (u && a <= u[1] + EPS) u[1] = Math.max(u[1], b); else o.push([a, b]);
  }
  return o;
}
const suma = (l) => l.reduce((s, [a, b]) => s + b - a, 0);
// lo que queda de [ini, fin] sin cubrir
function huecos(ini, fin, ocupado) {
  const o = []; let p = ini;
  for (const [a, b] of unir(ocupado)) { if (b <= ini || a >= fin) continue; if (a > p + EPS) o.push([p, Math.min(a, fin)]); p = Math.max(p, b); }
  if (fin > p + EPS) o.push([p, fin]);
  return o;
}
const horasTxt = (h) => { const m = Math.round(h * 60); return [Math.floor(m / 60) ? `${Math.floor(m / 60)} h` : '', m % 60 ? `${m % 60} min` : ''].filter(Boolean).join(' ') || '0 h'; };

/* La jornada de una persona.
   turno {ini, fin} o null (festivo, fin de semana); trozos [{desde, hasta, horas, tipo}] (tipo: real, plan, declarado);
   ausencias [{tipo, desde, hasta}] (sin horas = todo el día); extra: horas de fuera del turno ya pedidas o decididas;
   ahora: hasta qué hora se puede pedir cuentas (hoy, a media mañana, la tarde no falta); auto: su jornada se reparte sola */
function jornadaDe({ turno, trozos = [], ausencias = [], extra = 0, ahora = 24, auto = false }) {
  const conHora = trozos.filter((t) => t.desde != null && t.hasta != null);
  const sinHora = r2(trozos.filter((t) => t.desde == null || t.hasta == null).reduce((s, t) => s + Number(t.horas || 0), 0));
  const todoElDia = ausencias.find((a) => a.desde == null);
  const intervalos = conHora.map((t) => [t.desde, t.hasta]);
  const real = r2(trozos.filter((t) => t.tipo === 'real').reduce((s, t) => s + Number(t.horas ?? t.hasta - t.desde), 0));
  const previstas = r2(trozos.filter((t) => t.tipo !== 'real').reduce((s, t) => s + Number(t.horas ?? t.hasta - t.desde), 0));
  let faltan = [];
  if (turno && !todoElDia) {
    faltan = huecos(turno.ini, Math.min(turno.fin, ahora), [...intervalos, ...ausencias.map((a) => [a.desde, a.hasta])]).filter(([a, b]) => b - a >= MIN - EPS);
    // horas apuntadas sin decir de qué hora a qué hora: tapan huecos desde el principio
    let resto = sinHora;
    while (resto > EPS && faltan.length) { const g = faltan[0]; const q = Math.min(resto, g[1] - g[0]); g[0] += q; resto -= q; if (g[1] - g[0] < MIN - EPS) faltan.shift(); }
  }
  const reparto = auto && faltan.length ? faltan : [];
  if (auto) faltan = [];
  const union = unir(intervalos);
  const solape = r2(suma(intervalos) - suma(union));
  const fuera = turno ? [...union.map(([a, b]) => [a, Math.min(b, turno.ini)]), ...union.map(([a, b]) => [Math.max(a, turno.fin), b])].filter(([a, b]) => b > a + EPS) : [];
  const deMas = Math.max(0, r2(suma(fuera) - extra));
  const motivos = [];
  const sin = r2(suma(faltan));
  if (sin >= MIN - EPS) motivos.push({ k: 'hueco', h: sin, t: `${horasTxt(sin)} sin apuntar` });
  if (deMas >= MIN - EPS) motivos.push({ k: 'extra', h: deMas, t: `${horasTxt(deMas)} de más, sin autorizar` });
  if (solape >= MIN - EPS) motivos.push({ k: 'solape', h: solape, t: `${horasTxt(solape)} en dos sitios a la vez` });
  if (todoElDia && trozos.some((t) => t.tipo === 'real')) motivos.push({ k: 'ausente', h: real, t: `ausente (${todoElDia.nombre || todoElDia.tipo}) y con horas` });
  const dec = trozos.filter((t) => t.tipo === 'declarado').length;
  if (dec) motivos.push({ k: 'declarado', h: 0, t: `apuntó ${dec > 1 ? `${dec} cosas` : 'algo'} fuera del plan: falta aceptarlo` });
  return { real, previstas, huecos: faltan, reparto, fuera, solape, sin, de_mas: deMas, motivos, duda_h: r2(motivos.filter((m) => m.k !== 'declarado').reduce((s, m) => s + m.h, 0)) };
}

/* Los tramos del día, juntos por tarea. como: lo decidido (fin, sigue, faltan, no) o null; sugerido: lo que dijeron los
   operarios; avisos: lo que dijeron distinto de lo planificado */
function tareas(tramos, noHechos = []) {
  const m = new Map();
  const de = (x, base) => { if (!m.has(x.tarea_id)) m.set(x.tarea_id, { tarea_id: x.tarea_id, tarea: x.tarea, ot: x.orden_codigo, color: x.color, alias: x.alias || null, tramos: [], no: [], ...base }); return m.get(x.tarea_id); };
  for (const x of tramos) de(x).tramos.push(x);
  for (const x of noHechos) de(x).no.push(x);
  const ops = (l) => l.filter((a) => a.tipo === 'operario');
  return [...m.values()].map((t) => {
    const ts = t.tramos; const ult = ts[ts.length - 1]; const abiertos = ts.filter((x) => !x.cierre);
    let plan = 0, real = 0; const quien = new Map();
    for (const x of ts) {
      const base = x.cierre && x.cierre_info?.plan?.asignados ? x.cierre_info.plan.asignados : x.asignados;
      plan += ops(base).reduce((s, a) => s + a.hasta - a.desde, 0);
      for (const a of ops(x.asignados)) quien.set(a.id, a.nombre);
      if (x.cierre) { for (const g of x.registros) if (g.clase === 'operario') { real += g.horas; quien.set(g.recurso_id, g.recurso); } }
      else if (x.propuesta?.accion !== 'no_hecho') real += x.propuesta?.registros ? x.propuesta.registros.filter((g) => ops(x.asignados).some((a) => a.id === g.recurso_id)).reduce((s, g) => s + g.hasta - g.desde, 0) : ops(x.asignados).reduce((s, a) => s + a.hasta - a.desde, 0);
    }
    for (const x of t.no) { plan += Number(x.plan_h || 0); for (const a of ops(x.plan?.asignados || [])) quien.set(a.id, a.nombre); }
    const opinan = ts.flatMap((x) => (x.declaraciones || []).filter((d) => d.estado !== 'no' && d.terminada != null).map((d) => d.terminada));
    const niegan = abiertos.length > 0 && abiertos.every((x) => x.propuesta?.accion === 'no_hecho');
    const sugerido = niegan ? 'no' : opinan.length && opinan.every(Boolean) ? 'fin' : opinan.length && !opinan.some(Boolean) ? 'sigue' : null;
    let como = null;
    if (!abiertos.length) {
      const c = ult?.cierre_info?.como;
      if (!ts.length) como = 'no';
      else if (c === 'horas') como = null;
      else como = c || (ult.tarea_estado === 'hecha' ? 'fin' : 'sigue');
    }
    const avisos = abiertos.flatMap((x) => x.propuesta?.avisos || []);
    return { ...t, no: undefined, tramos: undefined, ids: ts.map((x) => x.id), no_ids: t.no.map((x) => x.id), quien: [...quien.values()], plan_h: r2(plan), real_h: r2(real), como, sugerido, avisos,
      abiertos: abiertos.length, declarado: abiertos.some((x) => x.propuesta), motivo: t.no[0]?.motivo || abiertos.find((x) => x.propuesta?.motivo)?.propuesta.motivo || null, notas: t.no[0]?.notas || null,
      despues: ult?.despues || [], hecho_hasta: ult?.hecho_hasta ?? null, tarea_h: ult?.tarea_h ?? null,
      inicio: Math.min(...ts.map((x) => x.hora_inicio), ...t.no.map((x) => Number(x.hora_inicio))) };
  }).sort((a, b) => a.inicio - b.inicio || String(a.ot).localeCompare(String(b.ot)));
}

/* ---------- la gente de un día, con la base de datos ---------- */
async function personas(d, usuario) {
  const { query } = require('./db');
  const { SQL_TURNO } = require('./horas-extra');
  const { NO_PRODUCTIVO } = require('./partes');
  const AUS = require('./ausencias').TIPOS || {};
  const fecha = d.fecha;
  const [{ rows: turnos }, { rows: fest }, { rows: extra }, { rows: rev }, { rows: autos }, citas] = await Promise.all([
    query(`SELECT r.id, r.nombre, r.linea_id, tu.ini, tu.fin FROM recursos r JOIN (${SQL_TURNO}) tu ON tu.id = r.id WHERE r.tipo = 'operario' AND (r.activo OR EXISTS (SELECT 1 FROM registros g WHERE g.recurso_id = r.id AND g.fecha = $1)) ORDER BY r.nombre`, [fecha]),
    query('SELECT 1 FROM festivos WHERE fecha = $1', [fecha]),
    query(`SELECT recurso_id, sum(horas)::float AS h, bool_or(estado = 'pendiente') AS pendiente FROM horas_extra WHERE fecha = $1 GROUP BY 1`, [fecha]),
    query(`SELECT p.recurso_id, p.horas::float AS horas, p.en, u.nombre AS por FROM parte_revisiones p LEFT JOIN usuarios u ON u.id = p.usuario_id WHERE p.fecha = $1`, [fecha]),
    query(`SELECT r.id FROM recursos r WHERE r.parte_auto IS NOT NULL AND NOT EXISTS (SELECT 1 FROM reparto_dias b WHERE b.recurso_id = r.id AND b.fecha = $1 AND b.bloqueado)`, [fecha]).catch(() => ({ rows: [] })),
    require('./reuniones').enTablero(usuario, fecha, fecha).catch(() => []),
  ]);
  const sem = new Date(`${fecha}T12:00:00Z`).getUTCDay(); const laborable = sem !== 0 && sem !== 6 && !fest.length;
  const aqui = new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Madrid' }); const hoy = aqui.slice(0, 10);
  const ahora = fecha < hoy ? 24 : fecha > hoy ? 0 : Number(aqui.slice(11, 13)) + Math.floor(Number(aqui.slice(14, 16)) / 15) * 0.25;
  const envio = new Map(d.envios.map((e) => [e.recurso_id, e]));
  const por = new Map();
  const de = (id) => { if (!por.has(id)) por.set(id, []); return por.get(id); };
  for (const g of d.registros) if (g.clase === 'operario') {
    const prod = g.tipo === 'productivo';
    de(g.recurso_id).push({ tipo: 'real', desde: g.desde, hasta: g.hasta, horas: g.horas, cod: prod ? g.orden_codigo : null, texto: prod ? g.tarea : NO_PRODUCTIVO[g.motivo] || g.motivo || 'Sin obra', color: prod ? g.color : null,
      tarea_id: g.tarea_id, tramo_id: g.tramo_id, registro_id: g.id, auto: g.auto || null, motivo: g.motivo, notas: g.notas, alias: g.proyecto_alias });
  }
  const fueraTodo = new Set(d.ausencias.filter((a) => a.hora_desde == null).map((a) => a.recurso_id));
  for (const tr of d.tramos) {
    if (tr.cierre || tr.propuesta?.accion === 'no_hecho') continue;
    const l = tr.propuesta?.registros || tr.asignados.filter((a) => !fueraTodo.has(a.id)).map((a) => ({ recurso_id: a.id, desde: a.desde, hasta: a.hasta }));
    for (const g of l) if (tr.asignados.some((a) => a.id === g.recurso_id && a.tipo === 'operario')) {
      de(g.recurso_id).push({ tipo: 'plan', desde: g.desde, hasta: g.hasta, cod: tr.orden_codigo, texto: tr.tarea, color: tr.color, tarea_id: tr.tarea_id, tramo_id: tr.id, alias: tr.alias, dicho: tr.declaraciones.some((x) => x.recurso_id === g.recurso_id) });
    }
  }
  for (const c of citas) if (c.ocupa && !c.imputada && c.desde != null && !d.registros.some((g) => g.cita_id === c.cita_id && g.recurso_id === c.recurso_id)) de(c.recurso_id).push({ tipo: 'plan', desde: c.desde, hasta: c.hasta, cod: c.codigo || null, texto: c.titulo, cita_id: c.cita_id, reunion: true });
  for (const x of d.declarado_extra) de(x.recurso_id).push({ tipo: 'declarado', desde: x.desde, hasta: x.hasta, cod: x.orden_codigo || null, texto: x.tarea || NO_PRODUCTIVO[x.motivo] || x.motivo, declaracion_id: x.id, tarea_id: x.tarea_id, motivo: x.motivo, notas: x.notas });
  const extraDe = new Map(extra.map((x) => [x.recurso_id, x])); const revDe = new Map(rev.map((x) => [x.recurso_id, x])); const autoSet = new Set(autos.map((x) => x.id));
  return turnos.map((r) => {
    const aus = d.ausencias.filter((a) => a.recurso_id === r.id).map((a) => ({ tipo: a.tipo, nombre: AUS[a.tipo]?.nombre || a.tipo, desde: a.hora_desde, hasta: a.hora_hasta, justificante: a.justificante }));
    const trozos = de(r.id).sort((a, b) => (a.desde ?? 99) - (b.desde ?? 99));
    const turno = laborable ? { ini: r.ini, fin: r.fin } : null;
    const j = jornadaDe({ turno, trozos, ausencias: aus, extra: extraDe.get(r.id)?.h || 0, ahora, auto: autoSet.has(r.id) });
    const rv = revDe.get(r.id); const bueno = rv && j.duda_h <= rv.horas + 0.01 && !j.motivos.some((m) => m.k === 'declarado') ? { por: rv.por, en: rv.en, horas: rv.horas } : null;
    const todoAus = aus.some((a) => a.desde == null);
    const nada = !trozos.length && !todoAus && !autoSet.has(r.id) && !aus.length;
    const grupo = nada && !bueno ? 'nada' : todoAus && !trozos.length ? 'ausente' : j.motivos.length && !bueno ? 'revisar' : nada ? 'cuadra' : 'cuadra';
    const e = envio.get(r.id);
    return { recurso_id: r.id, nombre: r.nombre, linea_id: r.linea_id, turno: { ini: r.ini, fin: r.fin }, laborable, trozos, ausencias: aus, ...j, grupo, revisado: bueno, extra_pendiente: !!extraDe.get(r.id)?.pendiente,
      mi_dia: e ? (e.enviado_en ? 'enviado' : e.apuntados ? 'a medias' : 'no') : null };
  });
}

/* ---------- rutas ---------- */
const COMO = ['fin', 'sigue', 'faltan', 'no', 'deshacer'];
function montar(app, asyncH, { datosDia }) {
  const { query, tx } = require('./db'); const auth = require('./auth');
  const P = require('./partes');
  const puede = auth.permiso('planificar');
  const fallo = (status, msg) => Object.assign(new Error(msg), { status });
  const leerFecha = (v) => { if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v || ''))) throw fallo(400, 'Fecha no válida'); return String(v); };

  /* Cómo queda una tarea ese día: cierra todos sus tramos (con lo que dijeron los operarios, si dijeron algo) y dice cómo
     va. Si ya estaba decidida se cambia: se deshace y se vuelve a cerrar con las mismas horas corregidas.
     { fecha, tarea_id, como: fin | sigue | faltan | no | deshacer, faltan_h?, motivo?, notas?, quitar_futuros? } */
  app.post('/api/parte/tarea', puede, asyncH(async (req, res) => {
    const b = req.body || {}; const fecha = leerFecha(b.fecha); const tareaId = Number(b.tarea_id);
    if (!COMO.includes(b.como)) throw fallo(400, 'Di cómo queda la tarea');
    if (b.como === 'no' && !P.MOTIVOS[b.motivo]) throw fallo(400, 'Di por qué no se hizo');
    if (b.como === 'faltan' && !(Number(b.faltan_h) > 0)) throw fallo(400, 'Pon cuántas horas faltan');
    const out = await tx(async (c) => {
      await P.exigirAbierto(c, fecha);
      const { rows: cs } = await c.query('SELECT * FROM tramo_cierres WHERE tarea_id = $1 AND fecha = $2 ORDER BY id DESC FOR UPDATE', [tareaId, fecha]);
      const guardado = new Map(); let repuestos = 0;
      for (const ci of cs) {
        if (ci.cierre === 'corregido' && ci.tramo_id) {
          const { rows } = await c.query('SELECT recurso_id, desde::float AS desde, hasta::float AS hasta FROM registros WHERE tramo_id = $1 AND desde IS NOT NULL', [ci.tramo_id]);
          guardado.set(ci.tramo_id, { accion: 'corregido', registros: rows, motivo: ci.motivo, notas: ci.notas });
        }
        repuestos += await P.deshacerCierre(c, ci, req.usuario.id) || 0;
      }
      if (b.como === 'deshacer') { if (!cs.length) throw fallo(404, 'No hay nada que deshacer'); return { ok: true, tramos_repuestos: repuestos }; }
      const { rows: ts } = await c.query('SELECT id FROM tramos WHERE tarea_id = $1 AND fecha = $2 AND cierre IS NULL ORDER BY hora_inicio, id', [tareaId, fecha]);
      if (!ts.length) throw fallo(404, 'Esa tarea no tiene nada ese día');
      let quitados = 0;
      for (const [i, { id }] of ts.entries()) {
        if (b.como === 'no') { await P.cerrarTramo(c, id, { accion: 'no_hecho', motivo: b.motivo, notas: b.notas }, req.usuario, 'no'); continue; }
        const ultimo = i === ts.length - 1;
        const base = guardado.get(id) || await dicho(c, id);
        const progreso = !ultimo ? null : b.como === 'fin' ? { terminada: true, quitar_futuros: b.quitar_futuros === true } : b.como === 'faltan' ? { faltan_h: Number(b.faltan_h) } : null;
        const r = await P.cerrarTramo(c, id, { ...base, progreso }, req.usuario, b.como);
        quitados += r.tramos_quitados || 0;
      }
      return { ok: true, tramos: ts.length, tramos_quitados: quitados };
    });
    res.json(out);
  }));
  // lo que dijeron los operarios de un tramo, como cuerpo del cierre
  async function dicho(c, id) {
    const { rows } = await c.query(`SELECT d.*, d.desde::float AS desde, d.hasta::float AS hasta, r.nombre AS recurso FROM declaraciones d JOIN recursos r ON r.id = d.recurso_id WHERE d.tramo_id = $1 AND d.resuelto IS NULL`, [id]);
    if (!rows.length) return { accion: 'hecho' };
    const tr = await P.tramoCompleto(c, id);
    const p = require('./midia').propuesta({ ...tr, hora_inicio: Number(tr.hora_inicio), duracion_h: Number(tr.duracion_h) }, rows);
    // «no lo hizo nadie», pero la tarea sigue o quedó terminada: cero horas en este tramo
    if (p.accion === 'no_hecho') return { accion: 'corregido', registros: [], motivo: p.motivo, notas: p.notas };
    return { accion: p.accion, registros: p.registros, motivo: p.motivo, notas: p.notas };
  }

  // Horas reales de un tramo, esté cerrado o no, sin tocar cómo va la tarea: { registros: [{recurso_id, desde, hasta}], motivo?, notas? }
  app.put('/api/tramos/:id/cierre/horas', puede, asyncH(async (req, res) => {
    const id = Number(req.params.id); const b = req.body || {};
    if (!Array.isArray(b.registros)) throw fallo(400, 'Faltan las horas reales');
    if (b.motivo && !P.MOTIVOS[b.motivo]) throw fallo(400, 'Motivo no válido');
    res.json(await tx(async (c) => {
      const tr = await P.tramoCompleto(c, id);
      await P.exigirAbierto(c, tr.fecha);
      if (!tr.cierre) return P.cerrarTramo(c, id, { accion: 'corregido', registros: b.registros, motivo: b.motivo, notas: b.notas }, req.usuario, 'horas');
      await c.query('DELETE FROM registros WHERE tramo_id = $1', [id]);
      const real = await P.apuntarReales(c, tr, P.leerRegistros(b.registros), req.usuario.id);
      const notas = String(b.notas || '').trim().slice(0, 1000) || null;
      const { rowCount } = await c.query(`UPDATE tramo_cierres SET cierre = 'corregido', real_h = $2, motivo = COALESCE($3, motivo), notas = COALESCE($4, notas) WHERE tramo_id = $1`, [id, real, b.motivo || null, notas]);
      if (!rowCount) throw fallo(409, 'Ese tramo no tiene cierre: vuelve a cargar la pantalla');
      await c.query(`UPDATE tramos SET cierre = 'corregido' WHERE id = $1`, [id]);
      await P.historial(c, req.usuario.id, tr.tarea_id, 'parte', { tramo_id: id, cierre: 'corregido', real_h: real, horas: true });
      return { ok: true, real_h: real };
    }));
  }));

  // «Dar por bueno» el día de una persona, aunque falten horas por explicar
  app.post('/api/parte/revision', puede, asyncH(async (req, res) => {
    const fecha = leerFecha(req.body?.fecha); const id = Number(req.body?.recurso_id);
    await P.exigirAbierto({ query }, fecha);
    const p = (await datosDia(fecha, req.usuario)).personas.find((x) => x.recurso_id === id);
    if (!p) throw fallo(404, 'Persona no encontrada');
    if (p.motivos.some((m) => m.k === 'declarado')) throw fallo(409, 'Antes acepta o descarta lo que apuntó fuera del plan');
    await query(`INSERT INTO parte_revisiones (fecha, recurso_id, horas, usuario_id) VALUES ($1,$2,$3,$4)
      ON CONFLICT (fecha, recurso_id) DO UPDATE SET horas = EXCLUDED.horas, usuario_id = EXCLUDED.usuario_id, en = now()`, [fecha, id, p.duda_h, req.usuario.id]);
    res.json({ ok: true, horas: p.duda_h });
  }));
  app.delete('/api/parte/revision', puede, asyncH(async (req, res) => {
    const fecha = leerFecha(req.query.fecha);
    await P.exigirAbierto({ query }, fecha);
    await query('DELETE FROM parte_revisiones WHERE fecha = $1 AND recurso_id = $2', [fecha, Number(req.query.recurso_id)]);
    res.json({ ok: true });
  }));
}

module.exports = { montar, personas, tareas, jornadaDe, unir, huecos, horasTxt };
