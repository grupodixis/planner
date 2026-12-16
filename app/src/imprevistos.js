/* ⚡ Imprevistos: las micro-tareas que no estaban en el plan («reunión espontánea de 30 minutos», «revisión urgente en
   el taller por un fallo»). Se apuntan como horas fuera del plan (tabla declaraciones), igual que en Mi día:
   · con una TAREA (de una OT abierta) son horas productivas de esa obra; sin tarea, no productivas con su motivo
     (reunión, urgencia, reparación por fallo, espera…).
   · Cada uno se apunta lo suyo; el encargado (planificar o asignar equipo) también a su gente, de golpe («para todos
     los operarios»), y entonces queda ya aceptado en el parte (lo apunta quien lo aceptaría).
   · Si no se dan horas, termina ahora y dura los minutos indicados. Solo hoy o ayer, con el parte abierto.
   Lo usan Mi día y el asistente (✨ / 🎙 por voz), siempre con una tarjeta que la persona confirma. */
const { query } = require('./db');
const auth = require('./auth');
const { NO_PRODUCTIVO } = require('./partes');

const fallo = (status, msg) => Object.assign(new Error(msg), { status });
const hoyMadrid = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
const horaMadrid = () => { const [h, m] = new Date().toLocaleTimeString('es-ES', { timeZone: 'Europe/Madrid', hour: '2-digit', minute: '2-digit', hour12: false }).split(':').map(Number); return h + m / 60; };
const hora = (v) => {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return v;
  const m = String(v).match(/^(\d{1,2})(?::(\d{2}))?$/);
  if (!m || Number(m[1]) > 23 || Number(m[2] || 0) > 59) throw fallo(400, `Hora no válida: ${v} (usa HH:MM)`);
  return Number(m[1]) + Number(m[2] || 0) / 60;
};
const r4 = (x) => Math.round(x * 4) / 4;   // a cuartos de hora
const hh = (h) => `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`;

// Lee y valida; devuelve lo que se va a apuntar (sin guardar). Lo usa también el asistente para enseñar la tarjeta.
async function preparar(usuario, b) {
  const fecha = /^\d{4}-\d{2}-\d{2}$/.test(b.fecha || '') ? b.fecha : hoyMadrid();
  const ed = await require('./midia').editable({ query }, fecha);
  if (!ed.ok) throw fallo(409, ed.motivo);
  let desde = hora(b.desde); let hasta = hora(b.hasta);
  const minutos = Number(b.minutos) || null;
  if (desde == null && hasta == null) {
    if (!minutos) throw fallo(400, 'Di cuánto duró (minutos) o de qué hora a qué hora');
    hasta = fecha === hoyMadrid() ? r4(horaMadrid()) : 15;   // ayer sin horas: se pone al final de la jornada
    desde = r4(hasta - minutos / 60);
  } else if (desde == null) desde = r4(hasta - (minutos || 30) / 60);
  else if (hasta == null) hasta = r4(desde + (minutos || 30) / 60);
  if (desde < 0) desde = 0;
  if (hasta <= desde) throw fallo(400, 'La hora de fin tiene que ser después de la de inicio');
  if (hasta - desde > 12) throw fallo(400, 'Un imprevisto de más de 12 horas no es un imprevisto: apúntalo en el parte');
  let tarea = null;
  if (b.tarea_id) {
    const { rows: [t] } = await query(`SELECT t.id, t.nombre, o.codigo FROM tareas t JOIN ordenes o ON o.id = t.orden_id WHERE t.id = $1 AND o.estado = 'abierta'`, [Number(b.tarea_id)]);
    if (!t) throw fallo(400, 'Esa tarea no existe o su OT está cerrada');
    tarea = t;
  } else if (b.orden_id) {
    // de una OT pero sin tarea concreta → su tarea «Contradictorios e imprevistos» (se crea al apuntarlo)
    const { rows: [o] } = await query(`SELECT id, codigo FROM ordenes WHERE id = $1 AND estado = 'abierta'`, [Number(b.orden_id)]);
    if (!o) throw fallo(400, 'Esa OT no existe o está cerrada');
    const clase = b.motivo === 'medicion' ? 'tecnico' : 'imprevistos';   // una toma de medidas es trabajo de oficina técnica de esa obra
    tarea = { id: null, orden_id: o.id, nombre: require('./partes').GENERICAS[clase], codigo: o.codigo, clase };
  }
  const motivo = tarea ? null : (NO_PRODUCTIVO[b.motivo] ? b.motivo : 'urgencia');
  // para quién: uno mismo, o (encargado) su gente
  const encargado = auth.tiene(usuario, 'planificar') || auth.tiene(usuario, 'asignar_equipo');
  let ids = [...new Set((Array.isArray(b.recurso_ids) ? b.recurso_ids : []).map(Number).filter(Boolean))];
  if (b.todos_operarios) {
    if (!encargado) throw fallo(403, 'Solo el encargado puede apuntarlo a todos los operarios');
    const { rows } = await query(`SELECT id FROM recursos WHERE activo AND tipo = 'operario'
      AND NOT EXISTS (SELECT 1 FROM ausencias a WHERE a.recurso_id = recursos.id AND $1 BETWEEN a.desde AND a.hasta)`, [fecha]).catch(() => query(`SELECT id FROM recursos WHERE activo AND tipo = 'operario'`));
    ids = rows.map((r) => r.id);
  }
  if (!ids.length) {
    if (!usuario.recurso_id) throw fallo(400, 'Tu usuario no está ligado a ninguna ficha de operario: di para quién es');
    ids = [usuario.recurso_id];
  }
  if (ids.some((id) => id !== usuario.recurso_id) && !encargado) throw fallo(403, 'Solo puedes apuntarte lo tuyo; lo de otros lo apunta el encargado');
  const { rows: personas } = await query(`SELECT id, nombre FROM recursos WHERE id = ANY($1) AND activo ORDER BY nombre`, [ids]);
  if (!personas.length) throw fallo(400, 'No encuentro a esas personas');
  return { fecha, desde, hasta, tarea, motivo, notas: String(b.notas || '').trim().slice(0, 500) || null, personas, encargado };
}

const resumen = (p) => `${p.tarea ? `${p.tarea.codigo} ${p.tarea.nombre}` : NO_PRODUCTIVO[p.motivo]} · ${hh(p.desde)}–${hh(p.hasta)}${p.notas ? ` · «${p.notas}»` : ''}`;

async function apuntar(usuario, b) {
  const p = await preparar(usuario, b);
  if (p.tarea && !p.tarea.id) p.tarea.id = (await require('./db').tx((c) => require('./partes').tareaGenerica(c, p.tarea.orden_id, usuario.id, p.tarea.clase))).id;
  const hechos = [];
  for (const r of p.personas) {
    const { rows: [d] } = await query(
      `INSERT INTO declaraciones (fecha, recurso_id, tipo, tarea_id, desde, hasta, motivo, notas, usuario_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [p.fecha, r.id, p.tarea ? 'productivo' : 'no_productivo', p.tarea?.id || null, p.desde, p.hasta, p.motivo, p.notas ? `⚡ ${p.notas}` : '⚡ Imprevisto', usuario.id]);
    // lo que apunta el encargado ya está revisado: pasa directo al parte
    if (p.encargado) await require('./midia').aceptarDeclaracion(d.id, usuario.id).catch((e) => console.warn('imprevisto: aceptar', e.message));
    hechos.push(d.id);
  }
  return { ok: true, id: hechos[0], declaraciones: hechos, personas: p.personas.map((x) => x.nombre), resumen: resumen(p), aceptado: p.encargado };
}

function montar(app, asyncH) {
  app.post('/api/imprevistos', auth.permiso('mi_dia', 'planificar', 'asignar_equipo'), asyncH(async (req, res) => res.status(201).json(await apuntar(req.usuario, req.body || {}))));
}

module.exports = { montar, preparar, apuntar, resumen, hh };
