// ⭐ Prioridad de los proyectos (calculada + ajuste manual). Diseño: docs «diseno-prioridad-proyectos».
//  · 0–100 puntos: margen hasta la entrega (50), bloquea a otros (20), cliente u obra clave (15), importe pendiente (15).
//  · Niveles: urgente ≥ 75 · alta 50–74 · normal 25–49 · baja < 25. Siempre con sus motivos.
//  · Operaciones y Dirección ajustan: fijar un nivel o subir/bajar uno, con motivo y, si quieren, hasta cuándo.
//  · Las OT heredan la del proyecto; su prioridad propia (1 urgente … 4 baja) suma +10 / +5 / 0 / −10.
const { query } = require('./db');
const auth = require('./auth');
const { festivosEnRango } = require('./ausencias');

const fallo = (status, msg) => Object.assign(new Error(msg), { status });
const hoyMadrid = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
const sumarDias = (f, n) => { const d = new Date(`${f}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const NIVELES = ['urgente', 'alta', 'normal', 'baja'];
const NOMBRE = { urgente: 'Urgente', alta: 'Alta', normal: 'Normal', baja: 'Baja' };
const ICONO = { urgente: '🔴', alta: '🟠', normal: '🔵', baja: '⚪' };
const AJ_OT = { 1: 10, 2: 5, 3: 0, 4: -10 };
const HORAS_DIA = 16;   // dos operarios por defecto
const nivelDe = (p) => (p >= 75 ? 'urgente' : p >= 50 ? 'alta' : p >= 25 ? 'normal' : 'baja');
const puedeAjustar = (u) => auth.tiene(u, 'planificar') || auth.tiene(u, 'costes');
const keur = (v) => `${Math.round(v / 1000)} k€`;

let listo = null;
function preparar() {
  if (!listo) {
    listo = (async () => {
      await query(`ALTER TABLE proyectos ADD COLUMN IF NOT EXISTS prio_ajuste TEXT, ADD COLUMN IF NOT EXISTS prio_motivo TEXT,
        ADD COLUMN IF NOT EXISTS prio_por INT REFERENCES usuarios(id) ON DELETE SET NULL, ADD COLUMN IF NOT EXISTS prio_en TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS prio_hasta DATE, ADD COLUMN IF NOT EXISTS bloquea BOOLEAN NOT NULL DEFAULT false,
        ADD COLUMN IF NOT EXISTS bloquea_nota TEXT, ADD COLUMN IF NOT EXISTS penalizacion BOOLEAN NOT NULL DEFAULT false`);
      await query('ALTER TABLE clientes ADD COLUMN IF NOT EXISTS prioritario BOOLEAN NOT NULL DEFAULT false');
    })().catch((e) => { listo = null; throw e; });
  }
  return listo;
}

// días laborables desde mañana hasta «hasta» (incluido); negativo si ya pasó
function laborables(desde, hasta, festivos) {
  if (hasta <= desde) {
    let n = 0; let f = hasta;
    while (f < desde) { const d = new Date(`${f}T12:00:00Z`).getUTCDay(); if (d !== 0 && d !== 6 && !festivos.has(f)) n--; f = sumarDias(f, 1); }
    return n;
  }
  let n = 0; let f = sumarDias(desde, 1);
  while (f <= hasta) { const d = new Date(`${f}T12:00:00Z`).getUTCDay(); if (d !== 0 && d !== 6 && !festivos.has(f)) n++; f = sumarDias(f, 1); }
  return n;
}

// proyectoIds: array o null (todos los activos) → Map(id → prioridad)
async function calcular(proyectoIds = null, { conImporte = true } = {}) {
  await preparar();
  const hoy = hoyMadrid();
  const ids = proyectoIds ? [...new Set(proyectoIds.map(Number).filter(Boolean))] : null;
  if (ids && !ids.length) return new Map();
  const { rows } = await query(
    `SELECT p.id, p.prio_ajuste, p.prio_motivo, p.prio_hasta::text AS prio_hasta, p.prio_en, u.nombre AS prio_por, p.bloquea, p.bloquea_nota, p.penalizacion,
            COALESCE(c.prioritario, false) AS cliente_prioritario, c.nombre AS cliente,
            (SELECT min(o.fecha_entrega)::text FROM ordenes o WHERE o.proyecto_id = p.id AND o.estado <> 'cerrada' AND NOT o.baja_presupuesto AND o.fecha_entrega IS NOT NULL
               AND EXISTS (SELECT 1 FROM tareas t WHERE t.orden_id = o.id AND t.estado <> 'hecha' AND NOT t.baja_presupuesto)) AS entrega,
            (SELECT COALESCE(sum(t.duracion_h), 0)::float FROM tareas t JOIN ordenes o ON o.id = t.orden_id
              WHERE o.proyecto_id = p.id AND o.estado <> 'cerrada' AND NOT o.baja_presupuesto AND t.estado <> 'hecha' AND NOT t.baja_presupuesto AND t.proveedor_id IS NULL) AS horas,
            (SELECT COALESCE(sum(pa.pvp), 0)::float FROM partidas pa WHERE pa.proyecto_id = p.id AND NOT pa.baja_presupuesto) AS contratado,
            (SELECT COALESCE(max(ce.origen), 0)::float FROM certificaciones ce WHERE ce.proyecto_id = p.id AND ce.estado IN ('aprobada', 'facturada', 'cobrada')) AS certificado,
            (SELECT string_agg(DISTINCT r.nombre, ', ') FROM tramos x JOIN tareas t ON t.id = x.tarea_id JOIN ordenes o ON o.id = t.orden_id
               JOIN tramo_asignaciones a ON a.tramo_id = x.id JOIN recursos r ON r.id = a.recurso_id AND r.tipo = 'subcontrata'
              WHERE o.proyecto_id = p.id AND x.fecha BETWEEN $2::date AND $2::date + 7) AS reservado
       FROM proyectos p LEFT JOIN clientes c ON c.id = p.cliente_id LEFT JOIN usuarios u ON u.id = p.prio_por
      WHERE p.estado = 'activo' AND ($1::int[] IS NULL OR p.id = ANY($1))`, [ids, hoy]);
  const fest = new Set((await festivosEnRango({ query }, sumarDias(hoy, -120), sumarDias(hoy, 400))).map((f) => String(f.fecha).slice(0, 10)));
  const out = new Map();
  for (const p of rows) {
    const motivos = []; const desglose = {};
    // 1 · margen hasta la entrega
    let m = 5;
    if (p.entrega && p.horas > 0) {
      const dias = laborables(hoy, p.entrega, fest);
      const necesita = Math.ceil(p.horas / HORAS_DIA);
      const margen = dias - necesita;
      m = margen <= 0 ? 50 : margen <= 2 ? 40 : margen <= 5 ? 30 : margen <= 10 ? 20 : margen <= 20 ? 10 : 0;
      if (margen <= 0) motivos.push([m, dias < 0 ? `entrega pasada (${-dias} días)` : `la entrega no llega (${margen} días)`]);
      else if (margen <= 5) motivos.push([m, `entrega justa (${margen} días de margen)`]);
      desglose.margen = { puntos: m, dias, necesita, margen, entrega: p.entrega, horas: p.horas };
    } else {
      if (!p.horas) m = 0;
      desglose.margen = { puntos: m, entrega: p.entrega, horas: p.horas };
    }
    // 2 · bloquea a otros
    const b = Math.min(20, (p.bloquea ? 15 : 0) + (p.reservado ? 5 : 0));
    if (p.bloquea) motivos.push([15, p.bloquea_nota ? `bloquea: ${p.bloquea_nota}` : 'obra esperándonos']);
    if (p.reservado) motivos.push([5, `${p.reservado} reservado`]);
    desglose.bloquea = { puntos: b, marca: p.bloquea, nota: p.bloquea_nota, reservado: p.reservado };
    // 3 · cliente u obra clave
    const c = p.penalizacion ? 15 : p.cliente_prioritario ? 10 : 0;
    if (p.penalizacion) motivos.push([15, 'penalización por retraso']);
    else if (p.cliente_prioritario) motivos.push([10, `cliente prioritario${p.cliente ? ` (${p.cliente})` : ''}`]);
    desglose.cliente = { puntos: c, penalizacion: p.penalizacion, prioritario: p.cliente_prioritario };
    // 4 · importe pendiente de ejecutar
    const pend = Math.max(0, p.contratado - p.certificado);
    const i = pend >= 200000 ? 15 : pend >= 50000 ? 10 : pend >= 10000 ? 5 : 0;
    if (i >= 10) motivos.push([i - 1, conImporte ? `${keur(pend)} por ejecutar` : 'importe alto']);
    desglose.importe = { puntos: i, ...(conImporte ? { pendiente: Math.round(pend) } : {}) };
    const puntos = m + b + c + i;
    const calculado = nivelDe(puntos);
    // ajuste manual (caduca)
    let nivel = calculado; let ajuste = null;
    if (p.prio_ajuste && (!p.prio_hasta || p.prio_hasta >= hoy)) {
      const k = NIVELES.indexOf(calculado);
      nivel = NIVELES.includes(p.prio_ajuste) ? p.prio_ajuste : p.prio_ajuste === '+1' ? NIVELES[Math.max(0, k - 1)] : p.prio_ajuste === '-1' ? NIVELES[Math.min(3, k + 1)] : calculado;
      ajuste = { tipo: p.prio_ajuste, motivo: p.prio_motivo, por: p.prio_por, en: p.prio_en, hasta: p.prio_hasta };
    }
    const razones = motivos.sort((a, x) => x[0] - a[0]).slice(0, 3).map((x) => x[1]);
    if (ajuste) razones.unshift(`${ajuste.tipo === '+1' ? 'subida' : ajuste.tipo === '-1' ? 'bajada' : 'fijada'} a mano${ajuste.por ? ` por ${ajuste.por}` : ''}${ajuste.motivo ? `: ${ajuste.motivo}` : ''}`);
    out.set(p.id, {
      puntos, calculado, nivel, nombre: NOMBRE[nivel], icono: ICONO[nivel],
      // para ordenar: primero el nivel, luego los puntos
      orden: (3 - NIVELES.indexOf(nivel)) * 100 + puntos,
      motivos: razones, texto: `${ICONO[nivel]} ${NOMBRE[nivel]}${razones.length ? ` · ${razones.join(' · ')}` : ''}`,
      ajuste, desglose, marcas: { bloquea: p.bloquea, bloquea_nota: p.bloquea_nota, penalizacion: p.penalizacion, cliente_prioritario: p.cliente_prioritario },
    });
  }
  return out;
}
// orden de una OT: el de su proyecto más el ajuste de su prioridad propia
const ordenOT = (prioProyecto, prioOT) => (prioProyecto?.orden ?? 100) + (AJ_OT[prioOT] ?? 0);
// para ordenar con .sort: los mayores primero
const comparar = (a, b) => b - a;

function montar(app, asyncH) {
  app.get('/api/proyectos/:id/prioridad', asyncH(async (req, res) => {
    const m = await calcular([Number(req.params.id)], { conImporte: auth.tiene(req.usuario, 'costes') });
    res.json({ prioridad: m.get(Number(req.params.id)) || null, puede_ajustar: puedeAjustar(req.usuario) });
  }));
  // { ajuste: 'urgente'|'alta'|'normal'|'baja'|'+1'|'-1'|null, motivo, hasta, bloquea, bloquea_nota, penalizacion }
  app.put('/api/proyectos/:id/prioridad', asyncH(async (req, res) => {
    if (!puedeAjustar(req.usuario)) throw fallo(403, 'La prioridad la ajustan Operaciones y Dirección');
    await preparar();
    const id = Number(req.params.id); const b = req.body || {};
    const sets = []; const vals = [id];
    const set = (col, v) => { vals.push(v); sets.push(`${col} = $${vals.length}`); };
    if ('ajuste' in b) {
      if (b.ajuste && ![...NIVELES, '+1', '-1'].includes(b.ajuste)) throw fallo(400, 'Ajuste no válido');
      const motivo = String(b.motivo || '').trim().slice(0, 300);
      if (b.ajuste && !motivo) throw fallo(400, 'Escribe el motivo del ajuste');
      if (b.hasta && !/^\d{4}-\d{2}-\d{2}$/.test(b.hasta)) throw fallo(400, 'Fecha no válida');
      set('prio_ajuste', b.ajuste || null); set('prio_motivo', b.ajuste ? motivo : null); set('prio_hasta', b.ajuste ? b.hasta || null : null);
      set('prio_por', req.usuario.id); sets.push('prio_en = now()');
    }
    if ('bloquea' in b) { set('bloquea', !!b.bloquea); set('bloquea_nota', b.bloquea ? String(b.bloquea_nota || '').trim().slice(0, 200) || null : null); }
    if ('penalizacion' in b) set('penalizacion', !!b.penalizacion);
    if (!sets.length) throw fallo(400, 'Nada que cambiar');
    const { rowCount } = await query(`UPDATE proyectos SET ${sets.join(', ')} WHERE id = $1`, vals);
    if (!rowCount) throw fallo(404, 'Proyecto no encontrado');
    await query(`INSERT INTO historial (usuario_id, tarea_id, accion, detalle) VALUES ($1, NULL, 'prioridad', $2)`, [req.usuario.id, { proyecto_id: id, ...b }]).catch(() => {});
    const m = await calcular([id], { conImporte: auth.tiene(req.usuario, 'costes') });
    res.json({ prioridad: m.get(id) });
  }));
  app.put('/api/clientes/:id/prioritario', asyncH(async (req, res) => {
    if (!puedeAjustar(req.usuario)) throw fallo(403, 'Lo marcan Operaciones y Dirección');
    await preparar();
    await query('UPDATE clientes SET prioritario = $2 WHERE id = $1', [Number(req.params.id), !!req.body?.prioritario]);
    res.json({ ok: true });
  }));
}
module.exports = { montar, calcular, ordenOT, comparar, preparar, puedeAjustar, NIVELES, ICONO, NOMBRE };
