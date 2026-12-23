/* 🔄 Parte automático por actividad · para quien salta de OT en OT todo el día (logística, oficina técnica, compras)
   No apuntan nada: su jornada (7–15) se reparte sola entre las OTs según lo que han hecho en Planéalo ese día.
   · Solo se reparte el tiempo LIBRE: lo que ya tiene apuntado (tramos cerrados, imprevistos, horas sueltas) y las
     ausencias por horas se respetan.
   · Cada cosa que hace deja rastro (quién, cuándo, de qué OT) y pesa según el trabajo que supone (PESOS). Las horas
     de cada OT van a su tarea genérica de esa clase (Logística y control de material, Oficina técnica, Compras y
     gestión de material), que se crea sola, ya «hecha» (no sale por planificar).
   · Lo que no es de ninguna obra (stock, almacén, pedidos para un centro de coste…) va sin obra: «Almacén» o «Gestión».
   · Queda ACEPTADO solo (decisión de Pablo, 16/12/2026). Se rehace mientras el día esté abierto (a partir de las 15:15
     cada 30 minutos y al cerrar el parte); lo que alguien corrija a mano en el parte ya no se toca, y si se quita una
     línea automática, ese día deja de repartirse.
   Se activa en la ficha del recurso: «Parte automático por actividad» (logística u oficina). */
const { query, tx } = require('./db');
const { jornada } = require('./config');

const r4 = (x) => Math.round(x * 4) / 4;
const hoyMadrid = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
const hhmm = (h) => `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`;
const MODOS = { logistica: 'Logística', oficina: 'Oficina técnica y compras', comercial: 'Comercial', administracion: 'Administración', rrhh: 'RRHH', operaciones: 'Operaciones' };
// áreas de oficina (16/12/2026): su trabajo de un proyecto va a su «OT 00 · Gestión del proyecto», tarea de su departamento;
// lo de un presupuesto o lead aún sin proyecto es preventa; lo demás, a su centro de Estructura
const OFICINA = {
  comercial: { tarea: 'comercial', centro: ['EST-COMERCIAL', 'Comercial'] },
  administracion: { tarea: 'administracion', centro: ['EST-ADMIN', 'Administración'] },
  rrhh: { tarea: 'administracion', centro: ['EST-RRHH', 'Recursos humanos'] },
  operaciones: { tarea: 'operaciones', centro: ['EST-OPER', 'Operaciones'] },
};
const CENTRO_SIN_OBRA = { logistica: ['EST-ALMACEN', 'Almacén y logística'], oficina: ['EST-OFTEC', 'Oficina técnica'] };
// el centro de Estructura de un área (se crea si falta)
async function centroEstructura(c, [codigo, nombre]) {
  const { rows: [x] } = await c.query('SELECT id FROM centros_coste WHERE codigo = $1', [codigo]);
  if (x) return x.id;
  const { rows: [k] } = await c.query(`SELECT id FROM cc_categorias WHERE base = 'estructura' ORDER BY id LIMIT 1`);
  if (!k) return null;
  const { rows: [n] } = await c.query('INSERT INTO centros_coste (categoria_id, codigo, nombre) VALUES ($1,$2,$3) ON CONFLICT (codigo) DO NOTHING RETURNING id', [k.id, codigo, nombre]);
  return n?.id || (await c.query('SELECT id FROM centros_coste WHERE codigo = $1', [codigo])).rows[0]?.id || null;
}

/* ---------- áreas de oficina: lo que ha hecho, del log de actividad (src/actividad-log.js) ---------- */
async function actividadLog(usuarioId, fecha) {
  const { MODULOS } = require('./actividad-log');
  const { rows } = await query(`SELECT en, hasta, n, modulo, proyecto_id, orden_id, p2_id, presupuesto_id FROM actividad
     WHERE usuario_id = $1 AND en >= (($2::date)::timestamp AT TIME ZONE 'Europe/Madrid') AND en < (($2::date)::timestamp AT TIME ZONE 'Europe/Madrid') + interval '1 day'
       AND COALESCE(via, '') <> 'agente' ORDER BY en`, [usuarioId, fecha]);
  return rows.map((a) => {
    const min = Math.max(0, (new Date(a.hasta) - new Date(a.en)) / 60000);
    return { en: a.en, proyecto_id: a.proyecto_id, orden_id: a.orden_id, p2_id: a.p2_id, presupuesto_id: a.presupuesto_id,
      peso: 1 + Math.min(a.n - 1, 20) * 0.1 + Math.min(min / 10, 3), que: MODULOS[a.modulo]?.[1] || a.modulo || 'Planéalo' };
  });
}

async function calcularOficina(r, fecha, forzar) {
  const dep = OFICINA[r.parte_auto];
  const ev = await actividadLog(r.usuario_id, fecha);
  const pids = [...new Set(ev.map((x) => x.proyecto_id).filter(Boolean))];
  const { rows: act } = pids.length ? await query(`SELECT id FROM proyectos WHERE id = ANY($1) AND estado = 'activo'`, [pids]) : { rows: [] };
  const activos = new Set(act.map((x) => x.id));
  const grupos = new Map();
  const add = (k, base, x) => {
    if (!grupos.has(k)) grupos.set(k, { k, peso: 0, que: new Map(), ...base });
    const g = grupos.get(k); g.peso += x.peso; g.que.set(x.que, (g.que.get(x.que) || 0) + 1);
  };
  for (const x of ev) {
    if (x.proyecto_id && activos.has(x.proyecto_id)) add(`p:${x.proyecto_id}`, { proyecto_id: x.proyecto_id }, x);
    else if (!x.proyecto_id && (x.p2_id || x.presupuesto_id)) add(`pre:${x.p2_id || 0}:${x.presupuesto_id || 0}`, { p2_id: x.p2_id, presupuesto_id: x.presupuesto_id, motivo: 'preventa' }, x);
    else add('est', { motivo: 'gestion' }, x);
  }
  if (!grupos.size) grupos.set('est', { k: 'est', motivo: 'gestion', peso: 1, que: new Map([['sin movimientos en Planéalo', 1]]) });
  return tx(async (c) => {
    await c.query(`DELETE FROM registros WHERE recurso_id = $1 AND fecha = $2 AND auto = 'actividad'`, [r.id, fecha]);
    const libres = await huecos(c, r.id, fecha);
    const trozos = repartir(libres, [...grupos.values()]);
    const { tareaGenerica, ot00 } = require('./partes');
    const centroArea = await centroEstructura(c, dep.centro);
    const centroCom = await centroEstructura(c, OFICINA.comercial.centro);
    const tareas = new Map();
    for (const t of trozos) {
      const g = t.g; let tareaId = null;
      if (g.proyecto_id) {
        if (!tareas.has(g.proyecto_id)) { const o = await ot00(c, g.proyecto_id); tareas.set(g.proyecto_id, o ? (await tareaGenerica(c, o.id, r.usuario_id, dep.tarea)).id : null); }
        tareaId = tareas.get(g.proyecto_id);
      }
      const nota = `🔄 Reparto automático: ${[...g.que].map(([q, n]) => (n > 1 ? `${n} × ${q}` : q)).join(', ')}`.slice(0, 500);
      const motivo = tareaId ? null : (g.motivo || 'gestion');
      await c.query(`INSERT INTO registros (fecha, recurso_id, tarea_id, desde, hasta, horas, tipo, motivo, notas, coste_hora, creado_por, auto, centro_id, p2_id, presupuesto_id)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'actividad',$12,$13,$14)`,
      [fecha, r.id, tareaId, t.desde, t.hasta, Math.round((t.hasta - t.desde) * 100) / 100, tareaId ? 'productivo' : 'no_productivo', motivo, nota, r.coste_hora, r.usuario_id,
        tareaId ? null : (motivo === 'preventa' ? centroCom : centroArea), tareaId ? null : g.p2_id || null, tareaId ? null : g.presupuesto_id || null]);
    }
    const detalle = { area: r.parte_auto, libres_h: libres.length / 4, movimientos: ev.length,
      grupos: [...grupos.values()].map((g) => ({ proyecto_id: g.proyecto_id || null, p2_id: g.p2_id || null, presupuesto_id: g.presupuesto_id || null, motivo: g.motivo || null, peso: Math.round(g.peso * 100) / 100 })) };
    await c.query(`INSERT INTO reparto_dias (recurso_id, fecha, calculado_en, detalle) VALUES ($1,$2,now(),$3)
      ON CONFLICT (recurso_id, fecha) DO UPDATE SET calculado_en = now(), detalle = EXCLUDED.detalle, bloqueado = CASE WHEN $4 THEN FALSE ELSE reparto_dias.bloqueado END`,
    [r.id, fecha, JSON.stringify(detalle), forzar]);
    return { ok: true, trozos: trozos.length, horas: libres.length / 4, movimientos: ev.length };
  });
}
const CLASES = { logistica: 'logistica', tecnico: 'tecnico', compras: 'compras' };
const SIN_OBRA = { logistica: 'almacen', tecnico: 'gestion', compras: 'gestion' };

// Pesos (≈ cuánto trabajo es cada cosa). Pablo, 16/12: recibir pedido 1 + 0,1 por línea; cargar 0,5 por obra; entrega en obra 1 + viaje
const PESOS = {
  recibir_pedido: 1, recibir_linea: 0.1, sacar_stock: 0.3, cargar_obra: 0.5, entrega_obra: 2, movimiento_stock: 0.2, pieza_movida: 0.2, envio: 1, envio_recibido: 0.5,
  pedido_creado: 1, pedido_linea: 0.1, pedido_enviado: 0.5, pedido_seguimiento: 0.3, peticion_precio: 1, marcar_pedido: 0.2,
  plano_revision: 2, plano_nuevo: 0.5, onshape_documento: 3, escandallo_partida: 0.5, escandallo_linea: 0.1, despiece_ot: 0.5, despiece_pieza: 0.05, incidencia_material: 0.3, tarea_editada: 0.1, material_tarea: 0.05,
};

/* ---------- lo que ha hecho una persona un día: [{ en, orden_id|null, proyecto_id|null, clase, peso, que }] ---------- */
async function actividad(usuarioId, fecha) {
  const dia = `(($2::date)::timestamp AT TIME ZONE 'Europe/Madrid')`;
  const en = (col) => `${col} >= ${dia} AND ${col} < ${dia} + interval '1 day'`;
  const OT_PARTIDA = (p) => `(SELECT o.id FROM ordenes o WHERE o.partida_id = ${p} ORDER BY o.estado <> 'abierta', o.codigo LIMIT 1)`;
  const consultas = [
    // logística
    [`SELECT min(e.recibido_en) AS en, ${OT_PARTIDA('e.partida_id')} AS orden_id, NULL::int AS proyecto_id, 'logistica' AS clase,
        ${PESOS.recibir_pedido} + ${PESOS.recibir_linea} * count(*) AS peso, 'recepción de material' AS que
      FROM partida_escandallo e WHERE e.recibido_por = $1 AND ${en('e.recibido_en')} GROUP BY e.partida_id, COALESCE(e.pedido_compra_id, e.id)`],
    [`SELECT e.stock_en AS en, ${OT_PARTIDA('e.partida_id')} AS orden_id, NULL::int, 'logistica', ${PESOS.sacar_stock}, 'material sacado de stock'
      FROM partida_escandallo e WHERE e.stock_por = $1 AND ${en('e.stock_en')}`],
    [`SELECT min(m.en), NULL::int, (substring(m.clave from '^p([0-9]+):'))::int, 'logistica', ${PESOS.cargar_obra}, 'carga para obra'
      FROM carga_marcas m WHERE m.usuario_id = $1 AND ${en('m.en')} GROUP BY substring(m.clave from '^p([0-9]+):'), substring(m.clave from '^([^:]+):')`],
    [`SELECT x.entregado_en, NULL::int, x.proyecto_id, 'logistica', ${PESOS.entrega_obra}, 'entrega en obra' FROM entregas_obra x WHERE x.entregado_por = $1 AND ${en('x.entregado_en')}`],
    [`SELECT s.creado, (SELECT t.orden_id FROM tareas t WHERE t.id = s.tarea_id), NULL::int, 'logistica', ${PESOS.movimiento_stock}, 'movimiento de stock'
      FROM stock_movimientos s WHERE s.usuario_id = $1 AND NOT COALESCE(s.auto, FALSE) AND ${en('s.creado')}`],
    [`SELECT v.creado, z.orden_id, z.proyecto_id, 'logistica', ${PESOS.pieza_movida}, 'pieza (estado o ubicación)'
      FROM pieza_eventos v JOIN piezas z ON z.id = v.pieza_id WHERE v.usuario_id = $1 AND ${en('v.creado')}`],
    [`SELECT min(l.recibido_en), l.orden_id, NULL::int, 'logistica', ${PESOS.envio_recibido}, 'envío recibido'
      FROM envio_lineas l WHERE l.recibido_por = $1 AND ${en('l.recibido_en')} GROUP BY l.envio_id, l.orden_id`],
    [`SELECT v.creado, (SELECT l.orden_id FROM envio_lineas l WHERE l.envio_id = v.id AND l.orden_id IS NOT NULL LIMIT 1), NULL::int, 'logistica', ${PESOS.envio}, 'envío preparado'
      FROM envios v WHERE v.creado_por = $1 AND ${en('v.creado')}`],
    // compras
    [`SELECT p.creado, p.orden_id, NULL::int, 'compras', ${PESOS.pedido_creado} + ${PESOS.pedido_linea} * (SELECT count(*) FROM pedido_compra_lineas l WHERE l.pedido_id = p.id), 'pedido de compra'
      FROM pedidos_compra p WHERE p.creado_por = $1 AND ${en('p.creado')}`],
    [`SELECT p.enviado_en, p.orden_id, NULL::int, 'compras', ${PESOS.pedido_enviado}, 'pedido enviado' FROM pedidos_compra p WHERE p.enviado_por = $1 AND ${en('p.enviado_en')}`],
    [`SELECT v.creado, p.orden_id, NULL::int, 'compras', ${PESOS.pedido_seguimiento}, 'seguimiento de pedido'
      FROM pedido_eventos v JOIN pedidos_compra p ON p.id = v.pedido_id WHERE v.usuario_id = $1 AND v.externo IS NULL AND ${en('v.creado')}`],
    [`SELECT s.creado, s.orden_id, NULL::int, 'compras', ${PESOS.peticion_precio}, 'petición de precio' FROM solicitudes_precio s WHERE s.creado_por = $1 AND ${en('s.creado')}`],
    [`SELECT e.pedido_en, ${OT_PARTIDA('e.partida_id')}, NULL::int, 'compras', ${PESOS.marcar_pedido}, 'material pedido' FROM partida_escandallo e WHERE e.pedido_por = $1 AND ${en('e.pedido_en')}`],
    // oficina técnica
    [`SELECT r.creado, pl.orden_id, pl.proyecto_id, 'tecnico', ${PESOS.plano_revision}, 'plano (revisión)' FROM plano_revisiones r JOIN planos pl ON pl.id = r.plano_id WHERE r.creado_por = $1 AND ${en('r.creado')}`],
    [`SELECT pl.creado, pl.orden_id, pl.proyecto_id, 'tecnico', ${PESOS.plano_nuevo}, 'plano nuevo' FROM planos pl WHERE pl.creado_por = $1 AND ${en('pl.creado')}`],
    [`SELECT min(e.creado), ${OT_PARTIDA('e.partida_id')}, NULL::int, 'tecnico', ${PESOS.escandallo_partida} + ${PESOS.escandallo_linea} * count(*), 'escandallo'
      FROM partida_escandallo e WHERE e.creado_por = $1 AND ${en('e.creado')} GROUP BY e.partida_id`],
    [`SELECT min(z.creado), z.orden_id, z.proyecto_id, 'tecnico', ${PESOS.despiece_ot} + ${PESOS.despiece_pieza} * count(*), 'despiece'
      FROM piezas z WHERE z.creado_por = $1 AND ${en('z.creado')} GROUP BY z.orden_id, z.proyecto_id`],
    [`SELECT i.creado, ${OT_PARTIDA('e.partida_id')}, NULL::int, 'tecnico', ${PESOS.incidencia_material}, 'incidencia de material'
      FROM escandallo_incidencias i JOIN partida_escandallo e ON e.id = i.escandallo_id WHERE i.creado_por = $1 AND ${en('i.creado')}`],
    [`SELECT h.creado, t.orden_id, NULL::int, 'tecnico', ${PESOS.tarea_editada}, 'tareas de la OT'
      FROM historial h JOIN tareas t ON t.id = h.tarea_id WHERE h.usuario_id = $1 AND h.accion IN ('crear', 'editar') AND t.extra->>'generica' IS NULL AND ${en('h.creado')}`],
    [`SELECT m.creado, t.orden_id, NULL::int, 'tecnico', ${PESOS.material_tarea}, 'material de tareas' FROM tarea_material m JOIN tareas t ON t.id = m.tarea_id WHERE m.creado_por = $1 AND ${en('m.creado')}`],
  ];
  const out = [];
  for (const [sql] of consultas) {
    try {
      const { rows } = await query(`SELECT * FROM (${sql}) AS x(en, orden_id, proyecto_id, clase, peso, que)`, [usuarioId, fecha]);
      for (const v of rows) if (v.en) out.push({ en: v.en, orden_id: v.orden_id || null, proyecto_id: v.proyecto_id || null, clase: v.clase, peso: Number(v.peso) || 0, que: v.que });
    } catch (e) { console.warn('reparto: fuente', e.message.slice(0, 120)); }   // una fuente que falle no para el reparto
  }
  // 📐 modelado en Onshape: los documentos de proyecto que ha tocado hoy (una llamada al día a Onshape, ver onshapeDelDia)
  for (const d of await onshapeDelDia(usuarioId, fecha).catch((e) => { console.warn('reparto: onshape', e.message); return []; })) {
    out.push({ en: d.en, orden_id: null, proyecto_id: d.proyecto_id, clase: 'tecnico', peso: PESOS.onshape_documento, que: 'modelado en Onshape' });
  }
  // de proyecto a OT: la primera OT abierta del proyecto (lo técnico, mejor a la de ingeniería u oficina técnica si la hay)
  const sinOt = [...new Set(out.filter((x) => !x.orden_id && x.proyecto_id).map((x) => x.proyecto_id))];
  if (sinOt.length) {
    const { rows } = await query(`SELECT proyecto_id, id, titulo FROM ordenes WHERE proyecto_id = ANY($1) AND estado = 'abierta' ORDER BY proyecto_id, codigo`, [sinOt]);
    const prim = new Map(); const ing = new Map();
    for (const r of rows) {
      if (!prim.has(r.proyecto_id)) prim.set(r.proyecto_id, r.id);
      if (!ing.has(r.proyecto_id) && /ingenier|oficina t[eé]cnica|t[eé]cnic|planos|dise[ñn]o/i.test(r.titulo || '')) ing.set(r.proyecto_id, r.id);
    }
    for (const x of out) if (!x.orden_id && x.proyecto_id) x.orden_id = (x.clase === 'tecnico' && ing.get(x.proyecto_id)) || prim.get(x.proyecto_id) || null;
  }
  // OTs cerradas: también valen (el trabajo se hizo), pero su tarea genérica solo se crea en abiertas
  return out.sort((a, b) => new Date(a.en) - new Date(b.en));
}

/* ---------- 📐 Onshape: qué documentos de proyecto ha modificado hoy ----------
   Onshape limita las llamadas a su API al año (2.500 por usuario en Standard, 5.000 en Professional), así que se hace UNA
   llamada al día (la lista de documentos por fecha de modificación) y se guarda; con eso se sabe qué documentos ligados
   a un proyecto ha tocado cada persona (por su nombre en Onshape). Se desactiva en ⚙ Ajustes › Onshape (actividad: no). */
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
async function onshapeDelDia(usuarioId, fecha) {
  const os = require('./onshape');
  const v = await os.cargar();
  if (!v.access || v.actividad === false) return [];
  const clave = `onshape_actividad:${fecha}`;
  let { rows: [c] } = await query('SELECT valor FROM ajustes WHERE clave = $1', [clave]);
  if (!c && fecha === hoyMadrid()) {
    const r = await os.llamar(v, 'GET', '/documents?filter=0&sortColumn=modifiedAt&sortOrder=desc&offset=0&limit=50');
    const items = (r?.items || []).filter((d) => String(d.modifiedAt || '').slice(0, 10) === fecha || new Date(d.modifiedAt).toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' }) === fecha)
      .map((d) => ({ did: d.id, nombre: d.name, en: d.modifiedAt, por: d.modifiedBy?.name || null }));
    await query(`INSERT INTO ajustes (clave, valor) VALUES ($1, $2) ON CONFLICT (clave) DO NOTHING`, [clave, JSON.stringify({ leido: new Date().toISOString(), items })]);
    c = { valor: { items } };
  }
  if (!c) return [];
  const { rows: [u] } = await query('SELECT nombre FROM usuarios WHERE id = $1', [usuarioId]);
  const suyos = (c.valor.items || []).filter((d) => d.por && u && (norm(d.por) === norm(u.nombre) || norm(d.por).startsWith(norm(u.nombre)) || norm(u.nombre).startsWith(norm(d.por))));
  if (!suyos.length) return [];
  const { rows: ps } = await query('SELECT id, onshape_did FROM proyectos WHERE onshape_did = ANY($1)', [suyos.map((d) => d.did)]);
  const m = new Map(ps.map((p) => [p.onshape_did, p.id]));
  return suyos.filter((d) => m.has(d.did)).map((d) => ({ en: d.en, proyecto_id: m.get(d.did) }));
}

/* ---------- los huecos libres de su jornada (en cuartos de hora) ---------- */
async function huecos(c, recursoId, fecha) {
  const ini = jornada.inicio ?? 7; const fin = jornada.fin ?? (ini + (jornada.horas || 8));
  const ocupado = [];
  const { rows: rg } = await c.query(`SELECT desde::float AS d, hasta::float AS h FROM registros WHERE recurso_id = $1 AND fecha = $2 AND COALESCE(auto, '') <> 'actividad'`, [recursoId, fecha]);
  const { rows: au } = await c.query(`SELECT hora_desde::float AS d, hora_hasta::float AS h FROM ausencias WHERE recurso_id = $1 AND desde <= $2 AND hasta >= $2`, [recursoId, fecha]);
  if (au.some((a) => a.d == null)) return [];   // ausente todo el día
  // lo que ha apuntado y aún no ha aceptado el encargado (imprevistos, reuniones, medidas en obra…) también
  const { rows: dc } = await c.query(`SELECT desde::float AS d, hasta::float AS h FROM declaraciones WHERE recurso_id = $1 AND fecha = $2 AND resuelto IS NULL AND tipo <> 'tramo'`, [recursoId, fecha]);
  ocupado.push(...dc);
  // lo planificado que aún no se ha cerrado cuenta como ocupado (al cerrarlo, sus horas irán a su tarea)
  const { rows: pl } = await c.query(`SELECT COALESCE(a.desde, x.hora_inicio)::float AS d, COALESCE(a.hasta, x.hora_inicio + x.duracion_h)::float AS h
    FROM tramo_asignaciones a JOIN tramos x ON x.id = a.tramo_id WHERE a.recurso_id = $1 AND x.fecha = $2 AND x.cierre IS NULL`, [recursoId, fecha]);
  for (const x of [...rg, ...au, ...pl]) if (x.d != null && x.h != null) ocupado.push(x);
  const libres = [];
  for (let q = ini; q < fin - 1e-9; q += 0.25) if (!ocupado.some((o) => q >= o.d - 1e-9 && q < o.h - 1e-9)) libres.push(q);
  return libres;
}

// Reparte los cuartos libres entre los grupos (OT+clase, o sin obra), por peso, en el orden en que empezó cada uno
function repartir(libres, grupos) {
  const Q = libres.length; const W = grupos.reduce((a, g) => a + g.peso, 0);
  if (!Q || !W) return [];
  const exacto = grupos.map((g) => (Q * g.peso) / W);
  const n = exacto.map(Math.floor);
  let resto = Q - n.reduce((a, b) => a + b, 0);
  exacto.map((x, i) => [x - n[i], i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (resto > 0) { n[i]++; resto--; } });
  const tramos = []; let k = 0;
  grupos.forEach((g, i) => {
    const qs = libres.slice(k, k + n[i]); k += n[i];
    // cuartos contiguos → un registro
    for (const q of qs) {
      const u = tramos[tramos.length - 1];
      if (u && u.g === g && Math.abs(u.hasta - q) < 1e-9) u.hasta = q + 0.25;
      else tramos.push({ g, desde: q, hasta: q + 0.25 });
    }
  });
  return tramos;
}

async function calcular(recursoId, fecha, { forzar = false } = {}) {
  const { rows: [r] } = await query(`SELECT r.id, r.nombre, r.parte_auto, r.coste_hora, (SELECT u.id FROM usuarios u WHERE u.recurso_id = r.id AND u.activo ORDER BY u.id LIMIT 1) AS usuario_id
    FROM recursos r WHERE r.id = $1`, [recursoId]);
  if (!r?.parte_auto || !r.usuario_id) return { ok: false, motivo: 'Sin parte automático o sin usuario' };
  const { rows: [cerr] } = await query('SELECT 1 FROM dias_cerrados WHERE fecha = $1', [fecha]);
  if (cerr) return { ok: false, motivo: 'Día cerrado' };
  const { rows: [st] } = await query('SELECT bloqueado FROM reparto_dias WHERE recurso_id = $1 AND fecha = $2', [recursoId, fecha]);
  if (st?.bloqueado && !forzar) return { ok: false, motivo: 'Corregido a mano: ya no se reparte solo' };
  if (OFICINA[r.parte_auto]) return calcularOficina(r, fecha, forzar);
  const ev = await actividad(r.usuario_id, fecha);
  // grupos: OT + clase (las OTs cerradas van sin obra), o sin obra por clase
  const { rows: abiertas } = ev.length ? await query(`SELECT id FROM ordenes WHERE id = ANY($1) AND estado = 'abierta'`, [[...new Set(ev.map((x) => x.orden_id).filter(Boolean))]]) : { rows: [] };
  const ab = new Set(abiertas.map((x) => x.id));
  const grupos = new Map();
  for (const x of ev) {
    const ot = x.orden_id && ab.has(x.orden_id) ? x.orden_id : null;
    const k = ot ? `${ot}:${x.clase}` : `sin:${SIN_OBRA[x.clase] || 'gestion'}`;
    if (!grupos.has(k)) grupos.set(k, { k, orden_id: ot, clase: x.clase, motivo: ot ? null : (SIN_OBRA[x.clase] || 'gestion'), peso: 0, que: new Map() });
    const g = grupos.get(k); g.peso += x.peso; g.que.set(x.que, (g.que.get(x.que) || 0) + 1);
  }
  if (!grupos.size) grupos.set('sin', { k: 'sin', orden_id: null, motivo: r.parte_auto === 'logistica' ? 'almacen' : 'gestion', peso: 1, que: new Map([['sin movimientos en Planéalo', 1]]) });
  return tx(async (c) => {
    await c.query(`DELETE FROM registros WHERE recurso_id = $1 AND fecha = $2 AND auto = 'actividad'`, [recursoId, fecha]);
    const libres = await huecos(c, recursoId, fecha);
    const trozos = repartir(libres, [...grupos.values()]);
    const { tareaGenerica } = require('./partes');
    const centroSin = CENTRO_SIN_OBRA[r.parte_auto] ? await centroEstructura(c, CENTRO_SIN_OBRA[r.parte_auto]) : null;
    const tareas = new Map();
    for (const t of trozos) {
      const g = t.g;
      let tareaId = null;
      if (g.orden_id) {
        const k = `${g.orden_id}:${g.clase}`;
        if (!tareas.has(k)) tareas.set(k, (await tareaGenerica(c, g.orden_id, r.usuario_id, g.clase)).id);
        tareaId = tareas.get(k);
      }
      const nota = `🔄 Reparto automático: ${[...g.que].map(([q, n]) => (n > 1 ? `${n} × ${q}` : q)).join(', ')}`.slice(0, 500);
      await c.query(`INSERT INTO registros (fecha, recurso_id, tarea_id, desde, hasta, horas, tipo, motivo, notas, coste_hora, creado_por, auto, centro_id)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'actividad',$12)`,
        [fecha, recursoId, tareaId, t.desde, t.hasta, Math.round((t.hasta - t.desde) * 100) / 100, tareaId ? 'productivo' : 'no_productivo', tareaId ? null : g.motivo, nota, r.coste_hora, r.usuario_id, tareaId ? null : centroSin]);
    }
    const detalle = { libres_h: libres.length / 4, movimientos: ev.length, grupos: [...grupos.values()].map((g) => ({ orden_id: g.orden_id, clase: g.clase, motivo: g.motivo, peso: Math.round(g.peso * 100) / 100 })) };
    await c.query(`INSERT INTO reparto_dias (recurso_id, fecha, calculado_en, detalle) VALUES ($1,$2,now(),$3)
      ON CONFLICT (recurso_id, fecha) DO UPDATE SET calculado_en = now(), detalle = EXCLUDED.detalle, bloqueado = CASE WHEN $4 THEN FALSE ELSE reparto_dias.bloqueado END`,
      [recursoId, fecha, JSON.stringify(detalle), forzar]);
    return { ok: true, trozos: trozos.length, horas: libres.length / 4, movimientos: ev.length };
  });
}

// todos los de parte automático, un día (laborable con el parte abierto)
async function calcularDia(fecha) {
  const { rows } = await query(`SELECT id FROM recursos WHERE activo AND parte_auto IS NOT NULL`);
  const out = [];
  for (const r of rows) out.push(await calcular(r.id, fecha).catch((e) => ({ ok: false, motivo: e.message })));
  return out;
}

function arrancar() {
  setInterval(async () => {
    const h = Number(new Date().toLocaleString('en-GB', { timeZone: 'Europe/Madrid', hour: '2-digit', hour12: false }));
    const m = Number(new Date().toLocaleString('en-GB', { timeZone: 'Europe/Madrid', minute: '2-digit' }));
    if (h < 15 || (h === 15 && m < 15)) return;
    const hoy = hoyMadrid(); const dow = new Date(`${hoy}T12:00:00Z`).getUTCDay();
    if (dow === 0 || dow === 6) return;
    const { rows: [fest] } = await query('SELECT 1 FROM festivos WHERE fecha = $1', [hoy]).catch(() => ({ rows: [] }));
    if (fest) return;
    await calcularDia(hoy).catch((e) => console.warn('reparto', e.message));
  }, 30 * 60 * 1000).unref?.();
}

module.exports = { centroEstructura, calcular, calcularDia, actividad, actividadLog, repartir, arrancar, MODOS, OFICINA, PESOS, hhmm };
