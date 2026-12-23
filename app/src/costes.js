// Control de costes y tiempos por proyecto: presupuesto · real · previsión a final · desviación · margen.
//  · Mano de obra real = horas del parte × coste/hora de la persona (el de ese día; si no se guardó, el de su ficha),
//    con recargo en las horas extra (por encima de la jornada en el día, repartidas entre lo que hizo ese día).
//  · Mano de obra presupuestada = la que trae la partida (presupuesto.mano_obra), repartida entre sus tareas por
//    horas-persona presupuestadas; si no la trae, horas-persona presupuestadas × coste/hora medio («estimado»).
//  · Previsión a final de una tarea = real si está hecha; si no, real + horas que faltan × coste/hora (el que lleva
//    la tarea o, si aún no tiene horas, el medio).
//  · Material, maquinaria, subcontratas y otros: presupuesto de la partida; lo real de maquinaria y subcontratas sale
//    del parte (horas × coste/hora); las subcontratas, además, de los pedidos de subcontratación enviados (talleres
//    externos). Desde la carga de costes (costes-docs.js): material, maquinaria, subcontratas y gastos salen de las facturas,
//    abonos, tickets y albaranes aprobados; el material pedido y aún sin factura cuenta como «recibido» (si logística lo
//    recibió) o «pedido» a precio de pedido. Cada tipo lleva: facturado (real confirmado: facturas, partes, tickets),
//    recibido (albaranes o recepciones sin factura, ya es real) y pedido (comprometido, aún no real; entra en la previsión).
const { query } = require('./db');
const auth = require('./auth');
const { jornada } = require('./config');
const extras = require('./horas-extra');

const fallo = (status, msg) => Object.assign(new Error(msg), { status });
const r2 = (x) => Math.round((x || 0) * 100) / 100;
const TIPOS = ['mano_obra', 'material', 'maquinaria', 'subcontratas', 'otros'];
const TIPOS_TXT = { mano_obra: 'Mano de obra', material: 'Material', maquinaria: 'Maquinaria y alquileres', subcontratas: 'Subcontratas, talleres y transporte', otros: 'Gastos de obra y otros' };

async function ajustes() {
  const { rows } = await query(`SELECT valor FROM ajustes WHERE clave = 'costes'`);
  return { recargo_extra: 0.5, aviso_pct: 5, ...(rows[0]?.valor || {}) };   // aviso_pct: desde qué desviación se avisa (Pablo, 23/12/2026)
}

// coste/hora medio de los operarios activos con coste (para presupuestar y prever lo que no tiene horas aún)
async function costeMedio() {
  const { rows } = await query(`SELECT avg(coste_hora)::float AS m FROM recursos WHERE tipo = 'operario' AND activo AND coste_hora > 0`);
  return rows[0].m || 0;
}

// Horas y coste reales por tarea y recurso (con el recargo de horas extra)
async function realesDe(proyectoIds, recargo) {
  const { rows } = await query(
    // horas extra = las trabajadas fuera del turno de cada persona, y solo las AUTORIZADAS (horas_extra) llevan recargo
    `WITH ext AS (${extras.SQL_EXTRA_DIA('TRUE')}),
          aut AS (SELECT recurso_id, fecha, sum(horas)::float AS h FROM horas_extra WHERE estado = 'autorizada' GROUP BY 1, 2),
          dia AS (SELECT ext.recurso_id, ext.fecha, ext.tot, LEAST(ext.ext, COALESCE(aut.h, 0)) AS ex_aut
                    FROM ext LEFT JOIN aut ON aut.recurso_id = ext.recurso_id AND aut.fecha = ext.fecha)
     SELECT g.tarea_id, g.recurso_id, r.nombre, r.tipo, r.vinculo,
            sum(g.horas)::float AS h,
            sum(g.horas * d.ex_aut / NULLIF(d.tot, 0))::float AS h_extra,
            sum(g.horas * COALESCE(g.coste_hora, r.coste_hora) * (1 + $2 * COALESCE(d.ex_aut / NULLIF(d.tot, 0), 0)))::float AS coste,
            bool_or(COALESCE(g.coste_hora, r.coste_hora) IS NULL) AS sin_coste,
            min(g.fecha) AS desde, max(g.fecha) AS hasta
       FROM registros g
       JOIN recursos r ON r.id = g.recurso_id
       JOIN dia d ON d.recurso_id = g.recurso_id AND d.fecha = g.fecha
       JOIN tareas t ON t.id = g.tarea_id JOIN ordenes o ON o.id = t.orden_id
      WHERE g.tipo = 'productivo' AND o.proyecto_id = ANY($1)
      GROUP BY 1, 2, 3, 4, 5`, [proyectoIds, recargo]);
  return rows;
}

function vacio() {
  const t = {};
  for (const k of TIPOS) t[k] = { presup: 0, real: 0, prevision: 0, facturado: 0, recibido: 0, pedido: 0 };
  return { horas_presup: 0, horas_est: 0, horas_real: 0, horas_extra: 0, horas_falta: 0, ganado: 0, tipos: t,
    tareas: 0, hechas: 0, sin_coste: false, mo_estimado: false, pvp: null, solo_precio: 0 };
}
function sumar(a, b) {
  for (const k of ['horas_presup', 'horas_est', 'horas_real', 'horas_extra', 'horas_falta', 'ganado', 'tareas', 'hechas', 'solo_precio']) a[k] += b[k] || 0;
  for (const k of TIPOS) for (const c of ['presup', 'real', 'prevision', 'facturado', 'recibido', 'pedido']) a.tipos[k][c] += b.tipos[k][c];
  a.sin_coste ||= b.sin_coste; a.mo_estimado ||= b.mo_estimado;
  if (b.pvp != null) a.pvp = (a.pvp || 0) + b.pvp;
  return a;
}
// totales, desviación, avance frente a gastado y margen
function cerrar(x) {
  const out = { ...x, tipos: {} };
  let presup = 0, real = 0, prevision = 0;
  for (const k of TIPOS) {
    const t = x.tipos[k];
    out.tipos[k] = { presup: r2(t.presup), real: r2(t.real), prevision: r2(t.prevision), desvio: r2(t.prevision - t.presup), facturado: r2(t.facturado), recibido: r2(t.recibido), pedido: r2(t.pedido) };
    presup += t.presup; real += t.real; prevision += t.prevision;
  }
  out.facturado = r2(TIPOS.reduce((s, k) => s + x.tipos[k].facturado, 0)); out.recibido = r2(TIPOS.reduce((s, k) => s + x.tipos[k].recibido, 0)); out.pedido = r2(TIPOS.reduce((s, k) => s + x.tipos[k].pedido, 0));
  for (const k of ['horas_presup', 'horas_est', 'horas_real', 'horas_extra', 'horas_falta', 'ganado']) out[k] = r2(x[k]);
  out.presup = r2(presup); out.real = r2(real); out.prevision = r2(prevision);
  out.desvio = r2(prevision - presup);
  out.desvio_pct = presup ? Math.round(((prevision - presup) / presup) * 1000) / 10 : null;
  const mo = x.tipos.mano_obra;
  // avance (valor del trabajo hecho sobre lo presupuestado) frente a lo gastado de mano de obra
  out.avance_pct = mo.presup ? Math.round((x.ganado / mo.presup) * 1000) / 10 : null;
  out.gastado_pct = mo.presup ? Math.round((mo.real / mo.presup) * 1000) / 10 : null;
  if (x.pvp != null) {
    out.pvp = r2(x.pvp);
    if (x.solo_precio) return out;   // de alguna partida no se sabe el coste: el margen tampoco
    out.margen_presup = r2(x.pvp - presup);
    out.margen_prev = r2(x.pvp - prevision);
    out.margen_prev_pct = x.pvp ? Math.round(((x.pvp - prevision) / x.pvp) * 1000) / 10 : null;
  }
  return out;
}

/* Los presupuestos que entraron de un PDF emitido traen solo el precio: una línea «otro» con el precio de venta entero, que
   llega a la partida como si fuera su coste. Eso no es un coste: sumado a la mano de obra daba pérdidas que no existen. */
function soloPrecio(p) {
  const c = p.presupuesto || {};
  return p.pvp > 0 && Math.abs((Number(c.otros) || 0) - p.pvp) < 1 && TIPOS.every((k) => k === 'otros' || !(Number(c[k]) > 0));
}

// Todo un proyecto (o varios): partidas › OTs › tareas › personas, con las cifras ya calculadas
async function calcular(proyectoIds) {
  const aj = await ajustes();
  const media = await costeMedio();
  const [{ rows: partidas }, { rows: tareas }, reales] = await Promise.all([
    query(`SELECT id, proyecto_id, codigo, nombre, orden, pvp::float AS pvp, presupuesto
             FROM partidas WHERE proyecto_id = ANY($1) ORDER BY orden, codigo`, [proyectoIds]),
    query(`SELECT t.id, t.nombre, t.estado, t.orden_id, t.baja_presupuesto,
                  o.codigo AS ot_codigo, o.titulo AS ot_titulo, o.estado AS ot_estado, o.partida_id, o.proyecto_id,
                  (CASE WHEN t.proveedor_id IS NOT NULL THEN 0 ELSE GREATEST(t.operarios_req, 1) END) AS ops,
                  COALESCE(t.duracion_inicial_h, t.duracion_h)::float AS prev_dur, t.duracion_h::float AS est_dur
             FROM tareas t JOIN ordenes o ON o.id = t.orden_id
            WHERE o.proyecto_id = ANY($1) ORDER BY o.codigo, t.orden_en_of, t.id`, [proyectoIds]),
    realesDe(proyectoIds, Number(aj.recargo_extra) || 0),
  ]);
  // a 0 € y sin nada presupuestado: no es que se regale, es que nadie ha puesto el precio (partida vacía en el presupuesto)
  for (const p of partidas) if (p.pvp === 0 && !TIPOS.some((k) => Number(p.presupuesto?.[k]) > 0)) p.pvp = null;
  for (const p of partidas) if (soloPrecio(p)) { p.solo_precio = true; p.presupuesto = {}; }
  const subPedidos = await require('./subcontratacion').costePorTarea(tareas.map((t) => t.id));
  const transp = await require('./transportes').costePorTarea(tareas.map((t) => t.id));
  const locales = await require('./compras-locales').costePorTarea(tareas.map((t) => t.id));
  const almacen = await require('./inventario').costeConsumos(tareas.map((t) => t.id));
  // carga de costes: documentos aprobados (por tarea o, si no, por partida / proyecto) y material pedido sin factura
  const docs = require('./costes-docs');
  const [docRows, matPend] = await Promise.all([docs.costesDe(proyectoIds), docs.materialPendiente(proyectoIds)]);
  const docTarea = new Map(); const docGrupo = new Map();      // grupo = `${proyecto}:${partida || ''}`
  const poner = (m, k, r) => { if (!m.has(k)) m.set(k, []); m.get(k).push(r); };
  for (const r of docRows) { if (r.tarea_id) poner(docTarea, r.tarea_id, r); else poner(docGrupo, `${r.proyecto_id}:${r.partida_id || ''}`, r); }
  for (const r of matPend) poner(docGrupo, `${r.proyecto_id}:${r.partida_id || ''}`, { tipo_coste: 'material', clase: r.clase, importe: r.importe });
  const anadir = (x, r) => {
    const t = x.tipos[r.tipo_coste === 'subcontratas' ? 'subcontratas' : r.tipo_coste] || x.tipos.otros;
    t[r.clase] += r.importe || 0;
    if (r.clase !== 'pedido') t.real += r.importe || 0;
  };
  const porTarea = new Map();
  for (const r of reales) {
    if (!porTarea.has(r.tarea_id)) porTarea.set(r.tarea_id, []);
    porTarea.get(r.tarea_id).push(r);
  }
  // horas-persona presupuestadas por partida (para repartir su mano de obra entre sus tareas)
  const hPartida = new Map();
  for (const t of tareas) hPartida.set(t.partida_id, (hPartida.get(t.partida_id) || 0) + t.prev_dur * t.ops);
  const pa = new Map(partidas.map((p) => [p.id, p]));

  const filasTarea = tareas.map((t) => {
    const x = vacio();
    const rs = porTarea.get(t.id) || [];
    const ops = rs.filter((r) => r.tipo === 'operario');
    const hReal = ops.reduce((s, r) => s + r.h, 0);
    const cReal = ops.reduce((s, r) => s + (r.coste || 0), 0);
    x.horas_presup = t.prev_dur * t.ops;
    x.horas_est = t.est_dur * t.ops;
    x.horas_real = hReal;
    x.horas_extra = ops.reduce((s, r) => s + r.h_extra, 0);
    x.tareas = 1;
    x.hechas = t.estado === 'hecha' ? 1 : 0;
    x.sin_coste = rs.some((r) => r.sin_coste);
    // mano de obra presupuestada
    const p = pa.get(t.partida_id);
    const moPartida = typeof p?.presupuesto?.mano_obra === 'number' ? p.presupuesto.mano_obra : null;
    if (moPartida != null && hPartida.get(t.partida_id)) x.tipos.mano_obra.presup = moPartida * (x.horas_presup / hPartida.get(t.partida_id));
    else { x.tipos.mano_obra.presup = x.horas_presup * media; x.mo_estimado = true; }
    if (t.baja_presupuesto) x.tipos.mano_obra.presup = 0;
    // real y previsión
    x.tipos.mano_obra.real = cReal; x.tipos.mano_obra.facturado = cReal;
    const tarifa = hReal ? cReal / hReal : media;
    const falta = t.estado === 'hecha' ? 0 : Math.max(0, x.horas_est - hReal);
    x.horas_falta = falta;
    x.tipos.mano_obra.prevision = cReal + falta * tarifa;
    // terminada sin horas en el parte: no hay dato real; se prevé lo presupuestado (no es un ahorro)
    if (t.estado === 'hecha' && !hReal) x.tipos.mano_obra.prevision = x.tipos.mano_obra.presup;
    for (const r of rs) {
      if (r.tipo === 'maquina') anadir(x, { tipo_coste: 'maquinaria', clase: 'facturado', importe: r.coste });
      if (r.tipo === 'subcontrata') anadir(x, { tipo_coste: 'subcontratas', clase: 'facturado', importe: r.coste });
    }
    // pedidos de subcontratación enviados y aún sin factura (talleres externos): comprometido
    anadir(x, { tipo_coste: 'subcontratas', clase: 'pedido', importe: subPedidos.get(t.id) || 0 });
    // envíos a Menorca (coste del transporte repartido por kg o a mano; si ya está la factura, es lo facturado)
    anadir(x, { tipo_coste: 'subcontratas', clase: 'recibido', importe: transp.get(t.id) || 0 });
    // compras locales (ferretería…) con su ticket: material de la tarea
    anadir(x, { tipo_coste: 'material', clase: 'facturado', importe: locales.get(t.id) || 0 });
    // material sacado del almacén (stock comprado sin OT, entradas a mano): al precio de su lote
    anadir(x, { tipo_coste: 'material', clase: 'recibido', importe: almacen.get(t.id) || 0 });
    // facturas, abonos, tickets y albaranes imputados a la tarea
    for (const r of docTarea.get(t.id) || []) anadir(x, r);
    // valor de lo hecho: hecha = todo lo presupuestado; en curso = proporción de horas (hasta el 90 %)
    const frac = t.estado === 'hecha' ? 1 : x.horas_est ? Math.min(0.9, hReal / x.horas_est) : 0;
    x.ganado = x.tipos.mano_obra.presup * frac;
    const personas = ops.map((r) => ({ id: r.recurso_id, nombre: r.nombre, vinculo: r.vinculo, h: r2(r.h), h_extra: r2(r.h_extra), coste: r2(r.coste), sin_coste: r.sin_coste }))
      .sort((a, b) => b.h - a.h);
    return { ...t, x, personas };
  });

  // Partidas: presupuesto del resto de tipos (solo a nivel de partida) y su previsión
  const grupos = [...partidas, ...proyectoIds.map((pid) => ({ id: null, proyecto_id: pid, codigo: '', nombre: 'Sin partida', pvp: null, presupuesto: {} }))].map((p) => {
    const suyas = filasTarea.filter((t) => (t.partida_id || null) === p.id && t.proyecto_id === p.proyecto_id);
    const ots = new Map();
    for (const t of suyas) {
      if (!ots.has(t.orden_id)) ots.set(t.orden_id, { id: t.orden_id, codigo: t.ot_codigo, titulo: t.ot_titulo, estado: t.ot_estado, x: vacio(), tareas: [] });
      const o = ots.get(t.orden_id);
      sumar(o.x, t.x);
      o.tareas.push(t);
    }
    const x = suyas.reduce((a, t) => sumar(a, t.x), vacio());
    const extra = docGrupo.get(`${p.proyecto_id}:${p.id || ''}`) || [];
    for (const r of extra) anadir(x, r);
    const pres = p.presupuesto || {};
    for (const k of TIPOS.slice(1)) {
      if (typeof pres[k] === 'number') x.tipos[k].presup = pres[k];
      // real + lo pedido aún sin factura; si es menos que lo presupuestado, se prevé lo presupuestado (aún falta por comprar)
      x.tipos[k].prevision = Math.max(x.tipos[k].real + x.tipos[k].pedido, x.tipos[k].presup);
    }
    x.pvp = p.pvp; x.solo_precio = p.solo_precio ? 1 : 0;
    return { ...p, x, ots: [...ots.values()], docs: extra.length };
  }).filter((g) => g.id || g.ots.length || g.docs);
  return { grupos, media, ajustes: aj };
}

/* El precio de venta es de cada partida y el del proyecto es su suma. Si a alguna le falta, el margen del proyecto no se
   sabe: se da el de las que lo tienen y se dice cuántas faltan. */
function ventas(grupos) {
  const ps = grupos.filter((g) => g.id); const con = ps.filter((g) => g.pvp != null && !g.x.solo_precio);
  const venta = con.reduce((s, g) => s + g.pvp, 0); const coste = con.reduce((s, g) => s + cerrar(g.x).prevision, 0);
  return { partidas: ps.length, con: con.length, faltan: ps.filter((g) => g.pvp == null).length, sin_coste: ps.filter((g) => g.x.solo_precio).length, venta: r2(venta), margen: r2(venta - coste) };
}

/* Avisos de un proyecto ya calculado, en una frase: { nivel: mal | aviso | info, k, que, porque, partida?, texto }.
   Lo que se pasa de lo presupuestado avisa desde ajustes.aviso_pct. */
function avisos(grupos, aj = {}) {
  const out = []; const lim = 1 + (Number(aj.aviso_pct ?? 5) || 0) / 100;
  const eur = (v) => `${Math.round(v).toLocaleString('es-ES', { useGrouping: 'always' })} €`;
  const pct = (a, b) => `${((a / b - 1) * 100).toLocaleString('es-ES', { maximumFractionDigits: 1 })} %`;
  const pon = (nivel, k, que, porque = '', mas = {}) => out.push({ nivel, k, que, porque, texto: [que, porque].filter(Boolean).join(' '), ...mas });
  const se = (a, b) => b > 0.5 && a > b * lim && a - b > 0.5;
  const T = cerrar(grupos.reduce((a, g) => sumar(a, g.x), vacio())); const reales = grupos.filter((g) => g.id);
  for (const g of grupos) {
    const c = cerrar(g.x); const nom = `${g.codigo ? `${g.codigo} ` : ''}${g.nombre}`; const mas = { partida: g.id };
    if (g.id && g.pvp == null) pon('info', 'pvp', `${nom}: falta el precio de venta.`, '', mas);
    if (c.margen_prev != null && c.margen_prev < 0) pon('mal', 'partida', `${nom} da pérdidas:`, `costará ${eur(-c.margen_prev)} más de lo que paga el cliente.`, mas);
    else if (reales.length > 1 && se(c.prevision, c.presup)) pon('mal', 'partida', `${nom} costará ${eur(c.prevision - c.presup)} más`, `de lo presupuestado (un ${pct(c.prevision, c.presup)}).`, mas);
    if (c.gastado_pct != null && c.avance_pct != null && c.gastado_pct > 10 && c.gastado_pct > c.avance_pct + 15) {
      pon('mal', 'mo', `${nom}: la mano de obra se gasta más deprisa de lo que avanza el trabajo.`, `Gastado el ${Math.round(c.gastado_pct)} % y hecho el ${Math.round(c.avance_pct)} %.`, mas);
    }
  }
  for (const k of TIPOS) {
    const t = T.tipos[k]; const nom = TIPOS_TXT[k]; const ir = k === 'mano_obra' ? 'mo' : 'facturas';
    if (!t.presup && t.prevision > 0.5) pon('aviso', ir, `${nom}: ${eur(t.prevision)} que no estaban presupuestados.`);
    else if (se(t.prevision, t.presup)) pon('mal', ir, `${nom}: ${eur(t.prevision - t.presup)} más`, `de lo presupuestado (un ${pct(t.prevision, t.presup)}).`);
  }
  const pasadas = grupos.flatMap((g) => g.ots.flatMap((o) => o.tareas.filter((t) => t.x.horas_est && t.x.horas_real > t.x.horas_est * lim + 0.01).map((t) => ({ o, t }))));
  if (pasadas.length) pon('aviso', 'horas', pasadas.length === 1 ? 'Una tarea ha pasado de las horas estimadas:' : `${pasadas.length} tareas han pasado de las horas estimadas:`,
    `${pasadas.slice(0, 3).map(({ o, t }) => `${o.codigo} ${t.nombre} (${r2(t.x.horas_real).toLocaleString('es-ES')} h de ${r2(t.x.horas_est).toLocaleString('es-ES')} h)`).join(', ')}${pasadas.length > 3 ? '…' : '.'}`);
  const sin = [...new Set(grupos.flatMap((g) => g.ots.flatMap((o) => o.tareas.flatMap((t) => t.personas.filter((p) => p.sin_coste).map((p) => p.nombre)))))];
  if (sin.length) pon('aviso', 'recursos', `Sin coste por hora en su ficha: ${sin.slice(0, 4).join(', ')}${sin.length > 4 ? '…' : '.'}`, 'Sus horas cuentan como 0 €.');
  if (T.solo_precio) pon('aviso', 'coste', T.solo_precio === 1 ? 'De una partida solo se conoce el precio de venta:' : `De ${T.solo_precio} partidas solo se conoce el precio de venta:`, 'su presupuesto se importó sin costes. Estima lo que van a costar para saber si ganan o pierden.');
  if (T.recibido > 0.5) pon('info', 'facturas', `Hay ${eur(T.recibido)} recibidos sin factura.`, 'El coste puede cambiar cuando lleguen.');
  if (T.mo_estimado && T.tipos.mano_obra.presup > 0.5) pon('info', 'estimada', 'La mano de obra presupuestada es una estimación', 'en alguna partida: sus horas por el coste medio, porque no vino del compositor.');
  if (T.horas_extra > 0.05) pon('info', 'personas', `${r2(T.horas_extra).toLocaleString('es-ES')} h fueron extra,`, `con un recargo del ${Math.round((aj.recargo_extra ?? 0.5) * 100)} %.`);
  const orden = { mal: 0, aviso: 1, info: 2 };
  return out.sort((x, y) => orden[x.nivel] - orden[y.nivel]);
}

/* Cómo va un proyecto, para la lista: mal (se pasa del aviso o pierde dinero), falta (sin algún precio de venta o sin nada
   presupuestado, no se sabe) o bien; y el motivo en una frase */
function resumen(grupos, aj = {}, c = cerrar(grupos.reduce((a, g) => sumar(a, g.x), vacio()))) {
  const v = ventas(grupos); const mal = avisos(grupos, aj).filter((a) => a.nivel === 'mal');
  if (mal.length) return { grupo: 'mal', porque: `${mal[0].texto}${mal.length > 1 ? ` Y ${mal.length === 2 ? 'un aviso' : `${mal.length - 1} avisos`} más.` : ''}` };
  if (!v.partidas) return { grupo: 'falta', porque: 'No tiene partidas: no hay precio de venta.' };
  if (v.faltan) return { grupo: 'falta', porque: v.partidas === 1 ? 'Falta el precio de venta de la partida.' : v.con ? `Falta el precio de venta de ${v.faltan} de ${v.partidas} partidas.` : `Falta el precio de venta de las ${v.partidas} partidas.` };
  if (v.sin_coste) return { grupo: 'falta', porque: v.sin_coste === v.partidas ? 'Solo se conoce el precio de venta: falta lo que cuesta.' : `Falta lo que cuestan ${v.sin_coste} de ${v.partidas} partidas: solo se conoce su precio.` };
  if (c.presup < 0.5) return { grupo: 'falta', porque: 'No hay nada presupuestado con lo que comparar.' };
  return { grupo: 'bien', porque: c.avance_pct == null ? '' : c.real < 0.5 && !c.avance_pct ? 'Sin empezar.' : `Trabajo hecho: ${Math.round(c.avance_pct)} %. Mano de obra gastada: ${Math.round(c.gastado_pct)} %.` };
}

function montar(app, asyncH) {
  const puede = auth.permiso('costes');

  app.get('/api/costes/ajustes', puede, asyncH(async (req, res) => res.json({ ...(await ajustes()), coste_medio: r2(await costeMedio()), jornada_h: jornada.horas })));
  app.put('/api/costes/ajustes', puede, asyncH(async (req, res) => {
    const ya = await ajustes();
    const rec = Number(req.body?.recargo_extra ?? ya.recargo_extra); const av = Number(req.body?.aviso_pct ?? ya.aviso_pct);
    if (!Number.isFinite(av) || av < 0 || av > 100) throw fallo(400, 'El aviso va de 0 % a 100 % de desviación');
    if (!Number.isFinite(rec) || rec < 0 || rec > 3) throw fallo(400, 'El recargo de la hora extra va de 0 % a 300 %');
    const v = { ...ya, recargo_extra: rec, aviso_pct: av };
    await query(`INSERT INTO ajustes (clave, valor) VALUES ('costes', $1) ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor`, [JSON.stringify(v)]);
    res.json(v);
  }));

  /* ---------- Todos los proyectos ---------- */
  app.get('/api/costes/proyectos', puede, asyncH(async (req, res) => {
    const { rows: proyectos } = await query(`SELECT id, codigo, nombre, cliente, estado, cierre_datos->'total' AS cerrado_total FROM proyectos ORDER BY (estado = 'activo') DESC, codigo`);
    const { grupos, ajustes: aj, media } = await calcular(proyectos.map((p) => p.id));
    res.json({
      ajustes: aj, coste_medio: r2(media),
      proyectos: proyectos.map((p) => {
        const gs = grupos.filter((g) => g.proyecto_id === p.id);
        const x = gs.reduce((a, g) => sumar(a, g.x), vacio());
        const { cerrado_total, ...q } = p; const cifras = cerrar(x);
        return { ...q, cifras: cerrado_total || cifras, ...resumen(gs, aj, cifras), avisos: avisos(gs, aj).filter((a) => a.nivel === 'mal').length, ventas: ventas(gs) };
      }),
    });
  }));

  /* ---------- Un proyecto ---------- */
  app.get('/api/costes/proyecto/:id', puede, asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const { rows: pr } = await query(`SELECT p.id, p.codigo, p.nombre, p.cliente, p.obra, p.estado, p.cerrado_en, p.cierre_nota, p.cierre_datos, u.nombre AS cerrado_por_nombre
       FROM proyectos p LEFT JOIN usuarios u ON u.id = p.cerrado_por WHERE p.id = $1`, [id]);
    if (!pr.length) throw fallo(404, 'Proyecto no encontrado');
    const PP = require('./proyecto-presupuesto');
    await PP.traerVacias(id).catch((e) => console.error('Costes, precios del presupuesto:', e.message));   // se acaban de poner allí
    const origen = await PP.origenes(id);
    const { grupos, ajustes: aj, media } = await calcular([id]);
    const est = await require('./costes-estimar').deProyecto(id);
    const total = grupos.reduce((a, g) => sumar(a, g.x), vacio());
    // por persona: horas, extra y coste en este proyecto, y en qué partidas
    const personas = new Map();
    for (const g of grupos) for (const o of g.ots) for (const t of o.tareas) for (const p of t.personas) {
      if (!personas.has(p.id)) personas.set(p.id, { id: p.id, nombre: p.nombre, vinculo: p.vinculo, h: 0, h_extra: 0, coste: 0, sin_coste: false, partidas: new Map() });
      const q = personas.get(p.id);
      q.h += p.h; q.h_extra += p.h_extra; q.coste += p.coste; q.sin_coste ||= p.sin_coste;
      const k = g.id || 0;
      q.partidas.set(k, { codigo: g.codigo, nombre: g.nombre, h: (q.partidas.get(k)?.h || 0) + p.h, coste: (q.partidas.get(k)?.coste || 0) + p.coste });
    }
    // Cerrado: manda lo congelado. Si lo de ahora ya no cuadra con aquello (llegó una factura después), se dice.
    const cg = pr[0].cierre_datos || null;
    const vivo = cerrar(total);
    const movido = cg?.total ? ['real', 'prevision', 'pvp'].filter((k) => Math.abs((cg.total[k] || 0) - (vivo[k] || 0)) > 0.5) : [];
    res.json({
      proyecto: pr[0], ajustes: aj, coste_medio: r2(media), tipos: TIPOS_TXT,
      cerrado: cg ? { ...cg, movido, total_ahora: vivo } : null,
      total: cg?.total || vivo,
      avisos: avisos(grupos, aj), ventas: ventas(grupos),
      partidas: grupos.map((g) => ({
        id: g.id, codigo: g.codigo, nombre: g.nombre, solo_precio: !!g.solo_precio, est: est.get(g.id) || null, origen: origen.get(g.id) || null, presupuesto: g.presupuesto || {}, pvp_fijado: g.pvp, cifras: cerrar(g.x),
        ots: g.ots.map((o) => ({
          id: o.id, codigo: o.codigo, titulo: o.titulo, estado: o.estado, cifras: cerrar(o.x),
          tareas: o.tareas.map((t) => ({ id: t.id, nombre: t.nombre, estado: t.estado, ops: t.ops, baja: t.baja_presupuesto, cifras: cerrar(t.x), personas: t.personas })),
        })),
      })),
      personas: [...personas.values()].map((p) => ({ ...p, h: r2(p.h), h_extra: r2(p.h_extra), coste: r2(p.coste), partidas: [...p.partidas.values()].map((x) => ({ ...x, h: r2(x.h), coste: r2(x.coste) })) }))
        .sort((a, b) => b.coste - a.coste),
    });
  }));

  /* ---------- Cerrar un proyecto: las cifras dejan de moverse ----------
     Un proyecto terminado tiene que poder cerrarse: se congelan PVP, coste real y margen en `cierre_datos` y a partir
     de ahí Control de costes enseña eso, no un cálculo que sigue cambiando. Antes de cerrar se mira qué queda colgando,
     porque cerrar con un albarán sin factura es congelar un coste que todavía va a subir. */
  async function colgando(id) {
    const una = async (sql, v = [id]) => (await query(sql, v)).rows[0] || {};
    const alb = await una(
      `SELECT count(DISTINCT d.id)::int AS n, COALESCE(sum(DISTINCT d.total), 0)::float AS importe
         FROM documentos_coste d JOIN documento_coste_imputaciones i ON i.documento_id = d.id
        WHERE i.proyecto_id = $1 AND d.tipo = 'albaran' AND d.estado IN ('aprobado', 'exportado')
          AND NOT EXISTS (SELECT 1 FROM documento_coste_lineas f JOIN documentos_coste fd ON fd.id = f.documento_id
                           WHERE f.albaran_doc_id = d.id AND fd.estado IN ('aprobado', 'exportado'))`);
    const sinAprobar = await una(
      `SELECT count(DISTINCT d.id)::int AS n FROM documentos_coste d JOIN documento_coste_imputaciones i ON i.documento_id = d.id
        WHERE i.proyecto_id = $1 AND d.estado IN ('leyendo', 'por_revisar', 'diferencias', 'error')`);
    const pedidos = await una(
      `SELECT count(DISTINCT pc.id)::int AS n, count(*)::int AS lineas
         FROM partida_escandallo e JOIN partidas pa ON pa.id = e.partida_id JOIN pedidos_compra pc ON pc.id = e.pedido_compra_id
        WHERE pa.proyecto_id = $1 AND e.compra = 'pedido'`);
    const tareas = await una(
      `SELECT count(*)::int AS n FROM tareas t JOIN ordenes o ON o.id = t.orden_id
        WHERE o.proyecto_id = $1 AND t.estado <> 'hecha' AND NOT t.baja_presupuesto`);
    const cert = await una(`SELECT count(*)::int AS n FROM certificaciones WHERE proyecto_id = $1 AND estado = 'borrador'`);
    const sinCobrar = await una(
      `SELECT count(*)::int AS n, COALESCE(sum(total), 0)::float AS importe FROM certificaciones
        WHERE proyecto_id = $1 AND estado IN ('aprobada', 'facturada')`);
    const avisos = [];
    if (tareas.n) avisos.push({ clave: 'tareas', nivel: 'mal', texto: `${tareas.n} tarea(s) sin terminar: el coste de mano de obra todavía va a subir.` });
    if (pedidos.n) avisos.push({ clave: 'pedidos', nivel: 'mal', texto: `${pedidos.n} pedido(s) con ${pedidos.lineas} línea(s) sin recibir.` });
    if (sinAprobar.n) avisos.push({ clave: 'documentos', nivel: 'mal', texto: `${sinAprobar.n} documento(s) de coste sin aprobar imputados a este proyecto.` });
    if (alb.n) avisos.push({ clave: 'albaranes', nivel: 'ojo', texto: `${alb.n} albarán(es) sin su factura (${r2(alb.importe)} €): el coste puede cambiar al facturarlos.` });
    if (cert.n) avisos.push({ clave: 'certificaciones', nivel: 'ojo', texto: `${cert.n} certificación(es) en borrador sin aprobar.` });
    if (sinCobrar.n) avisos.push({ clave: 'cobro', nivel: 'ojo', texto: `${sinCobrar.n} certificación(es) aprobadas o facturadas sin cobrar (${r2(sinCobrar.importe)} €).` });
    return { avisos, impide: avisos.some((a) => a.nivel === 'mal') };
  }

  // Las cifras tal como quedan al cerrar
  async function cifrasDe(id) {
    const { grupos } = await calcular([id]);
    for (const g of grupos) g.x.solo_precio = 0;   // al cerrar, el coste ya es el real: el margen se sabe
    const total = cerrar(grupos.reduce((a, g) => sumar(a, g.x), vacio()));
    return {
      total,
      partidas: grupos.map((g) => ({ id: g.id, codigo: g.codigo, nombre: g.nombre, presupuesto: g.presupuesto || {}, pvp: g.pvp, cifras: cerrar(g.x) })),
    };
  }

  app.get('/api/costes/proyecto/:id/cierre', puede, asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const { rows: [p] } = await query('SELECT id, codigo, nombre, estado, cerrado_en, cerrado_por, cierre_nota, cierre_datos FROM proyectos WHERE id = $1', [id]);
    if (!p) throw fallo(404, 'Proyecto no encontrado');
    res.json({ ...p, ...(await colgando(id)), ahora: await cifrasDe(id) });
  }));

  app.post('/api/costes/proyecto/:id/cerrar', puede, asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const nota = String(req.body?.nota || '').trim().slice(0, 1000) || null;
    const { rows: [p] } = await query('SELECT id, codigo, estado FROM proyectos WHERE id = $1', [id]);
    if (!p) throw fallo(404, 'Proyecto no encontrado');
    if (p.estado === 'cerrado') throw fallo(409, 'Ya está cerrado');
    const c = await colgando(id);
    if (c.impide && !req.body?.forzar) throw Object.assign(fallo(409, 'Hay cosas sin terminar: míralas antes de cerrar'), { avisos: c.avisos });
    if (c.impide && !nota) throw fallo(400, 'Para cerrarlo con cosas sin terminar, escribe por qué');
    const datos = { ...(await cifrasDe(id)), colgando: c.avisos, cerrado: new Date().toISOString() };
    await query(`UPDATE proyectos SET estado = 'cerrado', cerrado_en = now(), cerrado_por = $2, cierre_nota = $3, cierre_datos = $4 WHERE id = $1`,
      [id, req.usuario.id, nota, JSON.stringify(datos)]);
    res.json({ ok: true, cerrado: datos });
  }));

  app.post('/api/costes/proyecto/:id/reabrir', puede, asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const { rows: [p] } = await query('SELECT id, estado FROM proyectos WHERE id = $1', [id]);
    if (!p) throw fallo(404, 'Proyecto no encontrado');
    if (p.estado !== 'cerrado') throw fallo(409, 'No está cerrado');
    await query(`UPDATE proyectos SET estado = 'activo', cerrado_en = NULL, cerrado_por = NULL, cierre_datos = NULL,
        cierre_nota = CASE WHEN cierre_nota IS NULL THEN NULL ELSE cierre_nota || ' · reabierto' END WHERE id = $1`, [id]);
    res.json({ ok: true });
  }));

  // Precios de venta de varias partidas a la vez, sin tocar su presupuesto: { pvps: { partida: importe | '' } }
  app.put('/api/costes/proyecto/:id/pvp', puede, asyncH(async (req, res) => {
    const id = Number(req.params.id); const l = Object.entries(req.body?.pvps || {}).slice(0, 500);
    for (const [, v] of l) if (v !== '' && v != null && (!Number.isFinite(Number(v)) || Number(v) < 0)) throw fallo(400, 'Precio de venta no válido');
    let n = 0;
    for (const [pa, v] of l) n += (await query('UPDATE partidas SET pvp = $3 WHERE id = $1 AND proyecto_id = $2', [Number(pa) || 0, id, v === '' || v == null ? null : Number(v)])).rowCount;
    res.json({ ok: true, partidas: n });
  }));

  /* ---------- PVP y presupuesto de una partida (a mano) ---------- */
  app.put('/api/costes/partida/:id', puede, asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const b = req.body || {};
    const num = (v) => (v === '' || v == null ? null : Number(v));
    const pvp = num(b.pvp);
    if (pvp != null && (!Number.isFinite(pvp) || pvp < 0)) throw fallo(400, 'PVP no válido');
    const pres = {};
    for (const k of TIPOS) {
      const v = num(b.presupuesto?.[k]);
      if (v == null) continue;
      if (!Number.isFinite(v) || v < 0) throw fallo(400, `${TIPOS_TXT[k]}: importe no válido`);
      pres[k] = v;
    }
    const { rowCount } = await query('UPDATE partidas SET pvp = $2, presupuesto = $3 WHERE id = $1', [id, pvp, JSON.stringify(pres)]);
    if (!rowCount) throw fallo(404, 'Partida no encontrada');
    res.json({ ok: true });
  }));
}

module.exports = { montar, costeMedio, calcular, cerrar, sumar, vacio, avisos, ventas, resumen, soloPrecio };
