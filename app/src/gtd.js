/* 📥 Centro GTD (17/12/2026): Inbox · Mis pendientes · Departamentos · Esperando, en una pantalla (pendientes.html).
   · GET  /api/inbox                lo capturado sin decidir: lo mío (lo que capturé yo) y, para quien planifica, lo del
                                     taller (lo que capturan los demás). Cada cosa se decide una vez.
   · POST /api/inbox                capturar: va al inbox de quien lo apunta.
   · POST /api/inbox/:id/decidir    { decision: hecho|pendiente|pasar|guardar|descartar, expediente_id?, proyecto_id?,
                                       responsable_id?, fecha?, prioridad?, nota? }
       hecho → resuelta · pendiente → asunto mío (sale en Mis pendientes) · pasar → asunto de otro (a mí me queda en
       Esperando, src/lista-pendientes.js) · guardar → información del proyecto o expediente · descartar.
       La cita (📅) la pone la pantalla con /api/citas y luego decide «hecho». La tarea de OT sigue en
       /api/capturas/:id/clasificar (quien planifica).
     Lo decide quien planifica o quien lo capturó.
   · GET  /api/expedientes/resumen?expediente_id|proyecto_id|p2_id   lo que cuelga de un expediente, para el panel del centro. */
const { query, tx } = require('./db');
const auth = require('./auth');

const fallo = (s, m) => Object.assign(new Error(m), { status: s });
const texto = (v, n) => { const t = String(v ?? '').trim(); return t ? t.slice(0, n) : null; };
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

async function migrar() {
  await query('ALTER TABLE capturas ADD COLUMN IF NOT EXISTS expediente_id INT REFERENCES expedientes(id) ON DELETE SET NULL');
}

const SQL_INBOX = `SELECT c.id, c.creado, c.texto, c.categoria, c.usuario_id, u.nombre AS autor, c.proyecto_id, c.expediente_id,
    COALESCE(p.codigo, e.codigo) AS exp_codigo, COALESCE(p.alias, e.alias, p.nombre) AS exp_alias, o.codigo AS orden_codigo, c.orden_id,
    COALESCE((SELECT json_agg(json_build_object('id', a.id, 'tipo', a.tipo, 'nombre', a.nombre) ORDER BY a.id) FROM archivos a WHERE a.ref_tipo = 'captura' AND a.ref_id = c.id), '[]') AS archivos
  FROM capturas c LEFT JOIN usuarios u ON u.id = c.usuario_id LEFT JOIN proyectos p ON p.id = c.proyecto_id
  LEFT JOIN expedientes e ON e.id = COALESCE(c.expediente_id, p.expediente_id) LEFT JOIN ordenes o ON o.id = c.orden_id`;

async function puedeDecidir(u, id) {
  const { rows: [c] } = await query('SELECT id, usuario_id, estado, texto, proyecto_id FROM capturas WHERE id = $1', [id]);
  if (!c) throw fallo(404, 'No encontrado');
  if (c.usuario_id !== u.id && !auth.tiene(u, 'planificar')) throw fallo(403, 'Lo decide quien lo capturó o quien planifica');
  if (c.estado !== 'bandeja') throw fallo(409, 'Ya está decidido');
  return c;
}

// el expediente y su proyecto, desde cualquiera de los dos
async function situar(b) {
  let expId = Number(b.expediente_id) || null; let proyId = Number(b.proyecto_id) || null;
  if (expId && !proyId) { const { rows: [p] } = await query('SELECT id FROM proyectos WHERE expediente_id = $1', [expId]); proyId = p?.id || null; }
  if (proyId && !expId) { const { rows: [p] } = await query('SELECT expediente_id FROM proyectos WHERE id = $1', [proyId]); expId = p?.expediente_id || null; }
  return { expId, proyId };
}

async function resumen(q) {
  let expId = Number(q.expediente_id) || null;
  if (!expId && q.proyecto_id) expId = (await query('SELECT expediente_id FROM proyectos WHERE id = $1', [Number(q.proyecto_id)])).rows[0]?.expediente_id || null;
  if (!expId && q.p2_id) expId = (await query('SELECT expediente_id FROM p2_presupuestos WHERE id = $1', [Number(q.p2_id)])).rows[0]?.expediente_id || null;
  if (!expId) return null;
  const { rows: [e] } = await query('SELECT id, codigo, alias FROM expedientes WHERE id = $1', [expId]);
  if (!e) return null;
  const { rows: [pr] } = await query(`SELECT p.id, p.codigo, p.nombre, p.estado, p.cliente, p.obra,
      (SELECT count(*)::int FROM ordenes o WHERE o.proyecto_id = p.id AND o.estado = 'abierta') AS ots_abiertas
    FROM proyectos p WHERE p.expediente_id = $1`, [expId]);
  const { rows: pres } = await query(`SELECT p.id, p.codigo, p.titulo, p.estado, p.obra, p.lead_datos->'cliente'->>'nombre' AS lead_cliente, c.nombre AS cliente,
      p.lead_datos->'cliente'->>'telefono' AS telefono
    FROM p2_presupuestos p LEFT JOIN clientes c ON c.id = p.cliente_id WHERE p.expediente_id = $1 AND p.oculto_en IS NULL ORDER BY p.id DESC LIMIT 6`, [expId]);
  const { rows: citas } = await query(`SELECT c.id, c.titulo, c.fecha::text AS fecha, c.hora_desde::float AS hora_desde, c.estado
    FROM citas c WHERE c.expediente_id = $1 AND c.estado <> 'cancelada' ORDER BY (c.fecha >= CURRENT_DATE) DESC, abs(c.fecha - CURRENT_DATE) LIMIT 5`, [expId]);
  const { rows: notas } = await query(`SELECT c.id, c.texto, c.estado, c.creado, u.nombre AS autor FROM capturas c LEFT JOIN usuarios u ON u.id = c.usuario_id
    WHERE (c.expediente_id = $1 OR c.proyecto_id = $2) AND c.estado IN ('info', 'asunto', 'resuelta') ORDER BY c.creado DESC LIMIT 5`, [expId, pr?.id || 0]);
  const hist = pres.length ? (await query(`SELECT h.creado, h.accion, h.detalle FROM p2_historial h WHERE h.presupuesto_id = ANY($1) ORDER BY h.creado DESC LIMIT 6`, [pres.map((p) => p.id)]).catch(() => ({ rows: [] }))).rows : [];
  const fase = pr ? 'proyecto' : pres.some((p) => p.estado !== 'lead') ? 'presupuesto' : 'lead';
  const p0 = pres[0];
  return {
    expediente: e, fase, titulo: pr?.nombre || p0?.titulo || e.alias || e.codigo,
    cliente: pr?.cliente || p0?.cliente || p0?.lead_cliente || null, obra: pr?.obra || p0?.obra || null, telefono: p0?.telefono || null,
    url: pr ? `/proyectos.html?p=${pr.id}` : p0 ? `/presupuestos2.html?p=${p0.id}` : null,
    proyecto: pr || null, presupuestos: pres.map((p) => ({ id: p.id, codigo: p.codigo, titulo: p.titulo, estado: p.estado })),
    citas, notas, historial: hist.map((h) => ({ creado: h.creado, texto: h.detalle || h.accion })),
  };
}

function montar(app, asyncH) {
  migrar().catch((e) => console.error('gtd: migración', e.message));

  app.get('/api/inbox', asyncH(async (req, res) => {
    const taller = auth.tiene(req.usuario, 'planificar');
    const { rows } = await query(`${SQL_INBOX} WHERE c.estado = 'bandeja' AND (c.usuario_id = $1 OR $2) ORDER BY c.creado DESC LIMIT 200`, [req.usuario.id, taller]);
    for (const r of rows) r.mio = r.usuario_id === req.usuario.id;
    res.json({ items: rows, cuenta: { mio: rows.filter((r) => r.mio).length, taller: rows.filter((r) => !r.mio).length }, taller, puede_tarea: taller });
  }));

  app.post('/api/inbox', asyncH(async (req, res) => {
    const t = texto(req.body?.texto, 2000);
    if (!t) throw fallo(400, 'Escribe algo');
    const s = await situar(req.body || {});
    const { rows: [r] } = await query(`INSERT INTO capturas (usuario_id, recurso_id, texto, proyecto_id, expediente_id) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [req.usuario.id, req.usuario.recurso_id || null, t, s.proyId, s.expId]);
    res.status(201).json({ id: r.id });
  }));

  app.post('/api/inbox/:id/decidir', asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const b = req.body || {};
    const cap = await puedeDecidir(req.usuario, id);
    const s = await situar({ expediente_id: b.expediente_id, proyecto_id: b.proyecto_id ?? cap.proyecto_id });
    const nota = texto(b.nota, 1000);
    const fecha = FECHA.test(String(b.fecha || '')) ? b.fecha : null;
    const prioridad = ['alta', 'normal', 'baja'].includes(b.prioridad) ? b.prioridad : 'normal';
    const comun = `proyecto_id = $2, expediente_id = $3, nota = COALESCE($4, nota), clasificada_por = $5, clasificada_en = now()`;
    const v = [id, s.proyId, s.expId, nota, req.usuario.id];
    let destinatario = null;
    switch (b.decision) {
      case 'hecho':
        // «✓ Hecho · apuntar horas»: el tiempo ya trabajado va a mi parte (OT elegida, o la de gestión del proyecto)
        if (b.horas && typeof b.horas === 'object') {
          const h = b.horas;
          await require('./oficina').apuntar(req, {
            fecha: h.fecha, desde: h.desde, hasta: h.hasta, orden_id: h.orden_id || null,
            proyecto_id: h.orden_id ? null : (h.proyecto_id || s.proyId || null), motivo: h.orden_id || h.proyecto_id || s.proyId ? null : 'gestion',
            notas: `Inbox: ${String(cap.texto || '').slice(0, 300)}`,
          });
        }
        await query(`UPDATE capturas SET ${comun}, estado = 'resuelta', resuelta_por = $5, resuelta_en = now(), resolucion = $4 WHERE id = $1`, v); break;
      case 'pendiente':
        await query(`UPDATE capturas SET ${comun}, estado = 'asunto', responsable_id = $5, fecha_limite = $6, prioridad = $7 WHERE id = $1`, [...v, fecha, prioridad]); break;
      case 'pasar': {
        destinatario = Number(b.responsable_id) || null;
        if (!destinatario) throw fallo(400, 'Di a quién se lo pasas');
        const { rows: [d] } = await query('SELECT id FROM usuarios WHERE id = $1 AND activo', [destinatario]);
        if (!d) throw fallo(400, 'Esa persona no existe');
        await query(`UPDATE capturas SET ${comun}, estado = 'asunto', responsable_id = $6, fecha_limite = $7, prioridad = $8 WHERE id = $1`, [...v, destinatario, fecha, prioridad]);
        break;
      }
      case 'guardar':
        if (!s.proyId && !s.expId) throw fallo(400, 'Di de qué es (el expediente) para guardarlo allí');
        await query(`UPDATE capturas SET ${comun}, estado = 'info' WHERE id = $1`, v); break;
      case 'descartar':
        await query(`UPDATE capturas SET ${comun}, estado = 'descartada' WHERE id = $1`, v); break;
      default: throw fallo(400, 'Elige qué hacer con esto');
    }
    if (destinatario && destinatario !== req.usuario.id) {
      require('./notificaciones').avisarLuego([destinatario], 'asuntos', {
        titulo: `👉 ${req.usuario.nombre} te pasa algo`, cuerpo: `${String(cap.texto || '').slice(0, 120)}${fecha ? ` · para el ${fecha.split('-').reverse().join('/')}` : ''}`,
        url: '/pendientes.html', tag: `captura-${id}`,
      });
    }
    res.json({ ok: true });
  }));

  app.get('/api/expedientes/resumen', asyncH(async (req, res) => res.json(await resumen(req.query))));

  // a quién se le puede pasar algo
  app.get('/api/inbox/personas', asyncH(async (req, res) => {
    const { rows } = await query(`SELECT u.id, u.nombre, r.nombre AS rol FROM usuarios u LEFT JOIN roles r ON r.clave = u.rol WHERE u.activo AND u.id <> $1 ORDER BY u.nombre`, [req.usuario.id]);
    res.json(rows);
  }));
}

module.exports = { montar, resumen };
