/* 🎉 Festivos: no se programa en un festivo sin autorización de Dirección.
   · Al crear o mover un tramo a un festivo: quien tiene «autorizar_horas_extra» (Dirección) lo deja autorizado al momento;
     el resto tiene que pedirlo con un motivo (queda «pendiente» y se avisa a Dirección). Sin pedirlo, no se puede (409).
   · Dirección autoriza (se queda) o rechaza (el tramo se quita y sus horas vuelven a «Por planificar»; se avisa a quien lo pidió).
   · Al mover el tramo fuera del festivo, la autorización se borra. */
const { query, tx } = require('./db');
const auth = require('./auth');
const notif = require('./notificaciones');
const { festivosEnRango } = require('./ausencias');

const fallo = (status, msg, datos) => Object.assign(new Error(msg), { status, datos });
const ddmm = (f) => `${String(f).slice(8, 10)}/${String(f).slice(5, 7)}`;

// Dentro de la transacción del cambio, con el tramo ya creado o movido
async function comprobar(c, tramoId, fecha, usuario, body = {}) {
  const f = String(fecha).slice(0, 10);
  const [fest] = await festivosEnRango(c, f, f);
  if (!fest) { await c.query('DELETE FROM festivo_autorizaciones WHERE tramo_id = $1', [tramoId]); return null; }
  const { rows: [ya] } = await c.query('SELECT * FROM festivo_autorizaciones WHERE tramo_id = $1', [tramoId]);
  if (ya && String(ya.fecha).slice(0, 10) === f && ya.estado !== 'rechazada') return ya.estado;
  const motivo = body.festivo_motivo != null ? String(body.festivo_motivo).trim().slice(0, 500) : null;
  if (auth.tiene(usuario, 'autorizar_horas_extra')) {
    await c.query(`INSERT INTO festivo_autorizaciones (tramo_id, fecha, estado, motivo, pedido_por, decidido_por, decidido_en)
      VALUES ($1,$2,'autorizada',$3,$4,$4,now()) ON CONFLICT (tramo_id) DO UPDATE SET fecha = $2, estado = 'autorizada', motivo = COALESCE($3, festivo_autorizaciones.motivo), decidido_por = $4, decidido_en = now()`,
    [tramoId, f, motivo, usuario.id]);
    return 'autorizada';
  }
  if (motivo == null) {
    throw fallo(409, `El ${ddmm(f)} es festivo (${fest.nombre}): para programar ese día hace falta autorización de Dirección`,
      { festivo: { fecha: f, nombre: fest.nombre } });
  }
  await c.query(`INSERT INTO festivo_autorizaciones (tramo_id, fecha, estado, motivo, pedido_por)
    VALUES ($1,$2,'pendiente',$3,$4) ON CONFLICT (tramo_id) DO UPDATE SET fecha = $2, estado = 'pendiente', motivo = $3, pedido_por = $4, decidido_por = NULL, decidido_en = NULL`,
  [tramoId, f, motivo || null, usuario.id]);
  avisarDireccion(tramoId, usuario, fest.nombre, motivo).catch(() => {});
  return 'pendiente';
}

async function avisarDireccion(tramoId, usuario, nombreFest, motivo) {
  const { rows: [x] } = await query(`SELECT tr.fecha::text AS fecha, tr.tarea_id, t.codigo, t.nombre FROM tramos tr JOIN tareas t ON t.id = tr.tarea_id WHERE tr.id = $1`, [tramoId]);
  if (!x) return;
  const ids = (await notif.conPermiso('autorizar_horas_extra')).filter((id) => id !== usuario.id);
  notif.avisarLuego(ids, 'horas_extra', { titulo: `🎉 Programar en festivo (${ddmm(x.fecha)}, ${nombreFest})`,
    cuerpo: `${x.codigo || ''} ${x.nombre}${motivo ? ` · «${motivo}»` : ''} · pidió ${usuario.nombre}`, tag: `fest-${tramoId}`,
    url: `/?tarea=${x.tarea_id}&fecha=${x.fecha}&periodo=dia` });
}

async function contarPendientes() {
  const { rows: [r] } = await query(`SELECT count(*)::int AS n FROM festivo_autorizaciones WHERE estado = 'pendiente'`);
  return r.n;
}

function montar(app, asyncH) {
  // pedir la autorización de un tramo que ya está en festivo (los de antes de esta regla)
  app.post('/api/tramos/:id/festivo/pedir', auth.permiso('planificar'), asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const estado = await tx(async (c) => {
      const { rows: [tr] } = await c.query('SELECT fecha::text AS fecha FROM tramos WHERE id = $1', [id]);
      if (!tr) throw fallo(404, 'Tramo no encontrado');
      return comprobar(c, id, tr.fecha, req.usuario, { festivo_motivo: req.body?.motivo ?? '' });
    });
    res.json({ ok: true, estado });
  }));
  // Dirección decide: { decision: 'autorizar' | 'rechazar' }
  app.post('/api/tramos/:id/festivo', auth.permiso('autorizar_horas_extra'), asyncH(async (req, res) => {
    const id = Number(req.params.id); const d = req.body?.decision;
    if (!['autorizar', 'rechazar'].includes(d)) throw fallo(400, 'Decisión: autorizar o rechazar');
    const out = await tx(async (c) => {
      const { rows: [tr] } = await c.query('SELECT tr.id, tr.fecha::text AS fecha, tr.tarea_id, tr.cierre, t.codigo, t.nombre FROM tramos tr JOIN tareas t ON t.id = tr.tarea_id WHERE tr.id = $1 FOR UPDATE', [id]);
      if (!tr) throw fallo(404, 'Tramo no encontrado');
      const { rows: [a] } = await c.query('SELECT * FROM festivo_autorizaciones WHERE tramo_id = $1', [id]);
      if (d === 'autorizar') {
        await c.query(`INSERT INTO festivo_autorizaciones (tramo_id, fecha, estado, pedido_por, decidido_por, decidido_en) VALUES ($1,$2,'autorizada',$3,$3,now())
          ON CONFLICT (tramo_id) DO UPDATE SET estado = 'autorizada', decidido_por = $3, decidido_en = now()`, [id, tr.fecha, req.usuario.id]);
      } else {
        if (tr.cierre) throw fallo(409, 'Ese tramo ya está cerrado en la supervisión de partes');
        await c.query('DELETE FROM tramos WHERE id = $1', [id]);
      }
      return { tr, pedido_por: a?.pedido_por };
    });
    if (out.pedido_por && out.pedido_por !== req.usuario.id) {
      notif.avisarLuego([out.pedido_por], 'horas_extra', { titulo: d === 'autorizar' ? `✔ Festivo autorizado (${ddmm(out.tr.fecha)})` : `✕ Festivo no autorizado (${ddmm(out.tr.fecha)})`,
        cuerpo: `${out.tr.codigo || ''} ${out.tr.nombre}${d === 'rechazar' ? ' · se ha quitado del cuadrante: sus horas vuelven a «Por planificar»' : ''} · ${req.usuario.nombre}`,
        tag: `fest-${id}`, url: `/?tarea=${out.tr.tarea_id}&fecha=${out.tr.fecha}&periodo=dia` });
    }
    res.json({ ok: true, decision: d });
  }));
}

module.exports = { comprobar, contarPendientes, montar };
