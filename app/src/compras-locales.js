// Compras locales (ferretería, almacén de la isla…) a cuenta de la empresa (cuenta de crédito de la tienda).
//  1. Cualquier operario la pide desde el móvil (Mi día › 🛒 Compra local): qué, en qué tienda, importe aproximado,
//     para qué trabajo (por defecto el suyo de hoy), para ahora o mañana, foto o audio.
//  2. Operaciones (permiso «autorizar_compras_locales») la autoriza o no, con nota o motivo; aviso al móvil a los dos.
//  3. El operario compra diciendo el código (CL-0042), sube la foto del ticket o albarán, el importe real y el nº.
//     Si se pasa más de un 15 % de lo autorizado, aviso a Operaciones (no bloquea). Sin ticket a los 2 días: recordatorio.
//  4. Compras las cuadra con la factura mensual de cada tienda. El importe real cuenta como material de la tarea.
const crypto = require('crypto');
const { query, tx } = require('./db');
const auth = require('./auth');
const notif = require('./notificaciones');

const fallo = (status, msg) => Object.assign(new Error(msg), { status });
const texto = (v, max = 300) => (v == null ? null : String(v).trim().slice(0, max) || null);
const num = (v) => (v === '' || v == null ? null : Number(String(v).replace(',', '.')));
const hoyMadrid = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
const eur = (v) => (v == null ? '—' : `${Number(v).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`);
const DESVIO = 0.15;
const puedeAutorizar = (u) => auth.tiene(u, 'autorizar_compras_locales');
const puedeCompras = (u) => auth.tiene(u, 'compras');
const puedePedir = (u) => auth.tiene(u, 'pedir_compras_locales') || puedeAutorizar(u);
const exigePedir = (u) => { if (!puedePedir(u)) throw fallo(403, 'Tu rol no puede pedir compras locales'); };

const SQL = `
  SELECT c.*, c.importe_aprox::float AS importe_aprox, c.importe_real::float AS importe_real,
         COALESCE(p.nombre, c.tienda) AS tienda_nombre, u.nombre AS usuario_nombre, d.nombre AS decidido_por_nombre,
         t.codigo AS tarea_codigo, t.nombre AS tarea_nombre, o.id AS orden_id, o.codigo AS ot_codigo, o.titulo AS ot_titulo,
         pr.obra, cc.codigo AS centro_codigo, cc.nombre AS centro_nombre,
         COALESCE(t.codigo || ' ' || t.nombre, 'OT ' || o.codigo || ' ' || o.titulo, '🏢 ' || cc.nombre) AS destino,
         (SELECT COALESCE(json_agg(json_build_object('id', a.id, 'tipo', a.tipo, 'nombre', a.nombre, 'ticket', a.ref_tipo = 'compra_local_ticket') ORDER BY a.id), '[]')
            FROM archivos a WHERE a.ref_tipo IN ('compra_local', 'compra_local_ticket') AND a.ref_id = c.id) AS archivos
    FROM compras_locales c
    LEFT JOIN proveedores p ON p.id = c.proveedor_id LEFT JOIN usuarios u ON u.id = c.usuario_id
    LEFT JOIN usuarios d ON d.id = c.decidido_por
    LEFT JOIN tareas t ON t.id = c.tarea_id LEFT JOIN ordenes o ON o.id = COALESCE(t.orden_id, c.orden_id) LEFT JOIN proyectos pr ON pr.id = o.proyecto_id
    LEFT JOIN centros_coste cc ON cc.id = c.centro_id`;

async function una(id) {
  const { rows } = await query(`${SQL} WHERE c.id = $1`, [id]);
  return rows[0] || null;
}
async function siguienteCodigo(c) {
  const { rows } = await c.query(`SELECT max(substring(codigo from '\\d+$')::int) AS n FROM compras_locales`);
  return `CL-${String((rows[0].n || 0) + 1).padStart(4, '0')}`;
}
// Código de autorización: 6 caracteres al azar sin los que se confunden (0/O, 1/I/L), «7KP-3XM»; único
const ALFA = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
function codigoAut() {
  const b = crypto.randomBytes(6);
  const s = [...b].map((x) => ALFA[x % ALFA.length]).join('');
  return `${s.slice(0, 3)}-${s.slice(3)}`;
}
// archivos subidos por esa persona (POST /api/archivos) que pasan a ser de la compra
async function adjuntar(c, ids, compraId, ref, usuarioId) {
  const lista = (Array.isArray(ids) ? ids : []).map(Number).filter(Number.isInteger).slice(0, 8);
  if (!lista.length) return;
  await c.query(`UPDATE archivos SET ref_tipo = $1, ref_id = $2 WHERE id = ANY($3) AND creado_por = $4 AND ref_tipo IS NULL`, [ref, compraId, lista, usuarioId]);
}
// Aviso a quien autoriza: si usa la app del móvil (tiene ficha de operario), se abre Mi día › Compra local
// (con «Por autorizar» arriba); si no, Compras › Compras locales.
async function avisarAutorizadores(msg) {
  const ids = await notif.conPermiso('autorizar_compras_locales');
  if (!ids.length) return;
  const { rows } = await query('SELECT id, recurso_id IS NOT NULL AS movil FROM usuarios WHERE id = ANY($1)', [ids]);
  const movil = rows.filter((r) => r.movil).map((r) => r.id);
  const resto = rows.filter((r) => !r.movil).map((r) => r.id);
  if (movil.length) notif.avisarLuego(movil, 'compra_local', { ...msg, url: '/mi-dia.html?vista=compras' });
  if (resto.length) notif.avisarLuego(resto, 'compra_local', { ...msg, url: '/compras.html?vista=locales' });
}
const linea = (c) => `${c.que.slice(0, 80)}${c.tienda_nombre ? ` · ${c.tienda_nombre}` : ''}${c.importe_aprox != null ? ` · ≈ ${eur(c.importe_aprox)}` : ''}`;

// Recordatorio: autorizada hace más de 2 días y sin ticket → aviso al móvil de quien la pidió (uno al día)
async function recordatorios() {
  const hoy = hoyMadrid();
  const h = Number(new Date().toLocaleString('en-GB', { timeZone: 'Europe/Madrid', hour: '2-digit', hour12: false }));
  if (h < 8 || h >= 19) return;
  const { rows } = await query(
    `UPDATE compras_locales SET recordatorio_en = $1
      WHERE estado = 'autorizada' AND decidido_en < now() - interval '2 days' AND (recordatorio_en IS NULL OR recordatorio_en < $1)
      RETURNING id, codigo, usuario_id, que`, [hoy]);
  for (const r of rows) {
    notif.avisarLuego([r.usuario_id], 'compra_local', {
      titulo: `🧾 Falta el ticket de ${r.codigo}`, cuerpo: `${r.que.slice(0, 100)} · haz la foto del ticket o albarán`,
      url: '/mi-dia.html?vista=compras', tag: `cl-${r.id}`,
    });
  }
}

function montar(app, asyncH) {
  /* ---------- quien pide (todos, también operarios con PIN) ---------- */
  app.get('/api/compras-locales/opciones', asyncH(async (req, res) => {
    exigePedir(req.usuario);
    const [{ rows: tiendas }, { rows: hoy }] = await Promise.all([
      query(`SELECT id, nombre, localidad, cuenta_credito FROM proveedores WHERE activo AND NOT transportista AND (cuenta_credito OR zona = 'menorca')
              ORDER BY cuenta_credito DESC, lower(nombre)`),
      req.usuario.recurso_id ? query(
        `SELECT DISTINCT t.id, t.codigo, t.nombre, o.codigo AS ot_codigo, o.titulo AS ot_titulo
           FROM tramos x JOIN tramo_asignaciones a ON a.tramo_id = x.id AND a.recurso_id = $1
           JOIN tareas t ON t.id = x.tarea_id JOIN ordenes o ON o.id = t.orden_id
          WHERE x.fecha BETWEEN $2::date AND $2::date + 1 ORDER BY t.codigo`, [req.usuario.recurso_id, hoyMadrid()]) : { rows: [] },
    ]);
    // si ninguna tienda está marcada con cuenta de crédito, salen las de Menorca
    const conCuenta = tiendas.filter((t) => t.cuenta_credito);
    res.json({ tiendas: (conCuenta.length ? conCuenta : tiendas).slice(0, 60), trabajos: hoy, puede_autorizar: puedeAutorizar(req.usuario), puede_pedir: true });
  }));

  // Buscar tarea de OT abierta (para «Otra tarea…»): por código o nombre de tarea, OT, proyecto u obra
  // ¿para qué es? Tareas y OTs abiertas y centros de coste (vehículos, máquinas, taller, oficina…). Sin texto: todo, por grupos
  app.get('/api/compras-locales/tareas', asyncH(async (req, res) => {
    exigePedir(req.usuario);
    const q = String(req.query.q || '').trim().slice(0, 60);
    const sin = (x) => `translate(lower(${x}), 'áéíóúàèìòùüïñç', 'aeiouaeiouuinc')`;
    const filtro = (campos) => (q ? `AND (${campos.map((c) => `${sin(`COALESCE(${c}, '')`)} LIKE '%' || ${sin('$1')} || '%'`).join(' OR ')})` : '');
    const args = q ? [q] : [];
    const { rows: ts } = await query(
      `SELECT t.id, t.codigo, t.nombre, o.id AS orden_id, o.codigo AS ot_codigo, o.titulo AS ot_titulo, pr.obra
         FROM tareas t JOIN ordenes o ON o.id = t.orden_id AND o.estado <> 'cerrada' LEFT JOIN proyectos pr ON pr.id = o.proyecto_id
        WHERE NOT t.baja_presupuesto AND t.estado <> 'hecha' AND (pr.id IS NULL OR pr.estado = 'activo')
          ${filtro(['t.codigo', 't.nombre', 'o.codigo', 'o.titulo', 'pr.nombre', 'pr.obra', 'pr.codigo'])}
        ORDER BY (SELECT min(x.fecha) FROM tramos x JOIN tareas t2 ON t2.id = x.tarea_id WHERE t2.orden_id = o.id AND x.fecha >= CURRENT_DATE) NULLS LAST, o.codigo, t.numero, t.codigo LIMIT 80`, args);
    const { rows: cs } = await query(
      `SELECT cc.id, cc.codigo, cc.nombre, k.nombre AS categoria, cc.matricula FROM centros_coste cc LEFT JOIN cc_categorias k ON k.id = cc.categoria_id
        WHERE cc.activo AND cc.proyecto_id IS NULL ${filtro(['cc.codigo', 'cc.nombre', 'cc.matricula', 'k.nombre'])}
        ORDER BY k.orden NULLS LAST, k.nombre, cc.nombre LIMIT 40`, args).catch(() => ({ rows: [] }));
    res.json({ tareas: ts, centros: cs });
  }));

  app.get('/api/compras-locales/mias', asyncH(async (req, res) => {
    const { rows } = await query(
      `${SQL} WHERE c.usuario_id = $1 AND (c.estado IN ('pendiente','autorizada') OR c.creado > now() - interval '45 days')
       ORDER BY c.creado DESC LIMIT 60`, [req.usuario.id]);
    res.json({ compras: rows });
  }));

  // { que, proveedor_id | tienda, importe_aprox, para, tarea_id, archivos: [ids] }
  app.post('/api/compras-locales/nueva', asyncH(async (req, res) => {
    exigePedir(req.usuario);
    const b = req.body || {};
    // «Ya lo he comprado»: se pide con el albarán escaneado. Quien autoriza la da por autorizada; si no, queda comprada
    // sin autorización previa y lo que trae el albarán lo aprueba después Operaciones o Compras (Facturas y gastos).
    const yaComprada = !!b.ya_comprada;
    const ticket = (Array.isArray(b.archivos_ticket) ? b.archivos_ticket : []).map(Number).filter((x) => x !== 0);
    if (yaComprada && !ticket.length) throw fallo(400, 'Escanea el albarán o ticket');
    const que = texto(b.que, 1000) || (yaComprada ? 'Lo del albarán' : null);
    if (!que) throw fallo(400, 'Escribe qué necesitas');
    const pid = Number(b.proveedor_id) || null;
    const tienda = pid ? null : texto(b.tienda, 120);
    if (!pid && !tienda) throw fallo(400, 'Elige la tienda');
    const imp = num(b.importe_aprox);
    if (imp != null && !(imp >= 0 && imp < 100000)) throw fallo(400, 'Importe no válido');
    // para una tarea, una OT o un centro de coste (así el gasto va a su coste)
    const tid = Number(b.tarea_id) || null; const oid = tid ? null : Number(b.orden_id) || null; const cid = tid || oid ? null : Number(b.centro_id) || null;
    if (!tid && !oid && !cid) throw fallo(400, 'Elige para qué es (tarea, OT o centro de coste)');
    if (tid) {
      const { rows: tt } = await query(`SELECT 1 FROM tareas t JOIN ordenes o ON o.id = t.orden_id WHERE t.id = $1 AND o.estado <> 'cerrada' AND NOT t.baja_presupuesto`, [tid]);
      if (!tt.length) throw fallo(400, 'Esa tarea no está abierta');
    } else if (oid) {
      const { rows: oo } = await query(`SELECT 1 FROM ordenes WHERE id = $1 AND estado <> 'cerrada'`, [oid]);
      if (!oo.length) throw fallo(400, 'Esa OT no está abierta');
    } else {
      const { rows: cc } = await query('SELECT 1 FROM centros_coste WHERE id = $1 AND activo', [cid]);
      if (!cc.length) throw fallo(400, 'Ese centro de coste no existe');
    }
    const id = await tx(async (c) => {
      const { rows } = await c.query(
        `INSERT INTO compras_locales (codigo, usuario_id, proveedor_id, tienda, que, importe_aprox, para, tarea_id, orden_id, centro_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
        [await siguienteCodigo(c), req.usuario.id, pid, tienda, que, imp, b.para === 'manana' ? 'manana' : 'ahora', tid, oid, cid]);
      await adjuntar(c, b.archivos, rows[0].id, 'compra_local', req.usuario.id);
      if (yaComprada) {
        const aut = puedeAutorizar(req.usuario);
        await c.query(`UPDATE compras_locales SET estado = 'comprada', comprado_en = now(), sin_autorizar = $2, importe_real = $3, num_albaran = $4,
             decidido_por = CASE WHEN $2 THEN NULL ELSE $5::int END, decidido_en = CASE WHEN $2 THEN NULL ELSE now() END, codigo_aut = CASE WHEN $2 THEN NULL ELSE $6 END
           WHERE id = $1`, [rows[0].id, !aut, num(b.importe_real), texto(b.num_albaran, 60), req.usuario.id, codigoAut()]);
        await adjuntar(c, ticket, rows[0].id, 'compra_local_ticket', req.usuario.id);
      }
      return rows[0].id;
    });
    if (yaComprada) {
      // el albarán va a Facturas y gastos ya con su tarea (proyecto, OT); la IA marca lo que no estaba autorizado
      try { await require('./costes-docs').desdeArchivos({ ids: ticket, usuario: req.usuario, tipo_doc: 'albaran', compra_local_id: id, origen: 'compra_local', nota: texto(b.nota, 300) }); }
      catch (e) { if (e.documento) throw fallo(409, e.message); console.warn('compra local', e.message); }
      const cl = await una(id);
      if (cl.sin_autorizar) avisarAutorizadores({
        titulo: `🛒 ${cl.usuario_nombre} ha comprado sin autorización previa`,
        cuerpo: `${cl.tienda_nombre}${cl.tarea_codigo ? ` · ${cl.tarea_codigo} ${cl.tarea_nombre}` : ''} · el albarán está en Facturas y gastos para aprobarlo`, tag: `cl-${id}`,
      });
      require('./eventos').emitir({ ruta: 'compras-locales', quien: req.usuario.nombre });
      return res.status(201).json(cl);
    }
    const cl = await una(id);
    avisarAutorizadores({
      titulo: `🛒 ${cl.usuario_nombre} pide comprar${cl.importe_aprox != null ? ` · ≈ ${eur(cl.importe_aprox)}` : ''}`,
      cuerpo: `${cl.tienda_nombre} · ${cl.que.slice(0, 90)}${cl.tarea_codigo ? ` · ${cl.tarea_codigo} ${cl.tarea_nombre}` : ''}${cl.para === 'manana' ? ' · para mañana' : ''}`,
      tag: `cl-${id}`, urgente: cl.para === 'ahora',
    });
    require('./eventos').emitir({ ruta: 'compras-locales', quien: req.usuario.nombre });
    res.status(201).json(cl);
  }));

  // Ya comprada: { importe_real, num_albaran, archivos: [ids] } (quien la pidió, o compras)
  app.post('/api/compras-locales/:id/ticket', asyncH(async (req, res) => {
    const id = Number(req.params.id); const b = req.body || {};
    const cl0 = await una(id);
    if (!cl0) throw fallo(404, 'Compra no encontrada');
    if (cl0.usuario_id !== req.usuario.id && !puedeCompras(req.usuario)) throw fallo(403, 'No es tuya');
    if (!['autorizada', 'comprada'].includes(cl0.estado)) throw fallo(400, cl0.estado === 'pendiente' ? 'Aún no está autorizada' : 'Esta compra ya no se puede cambiar');
    const imp = num(b.importe_real);
    if (imp != null && !(imp >= 0 && imp < 100000)) throw fallo(400, 'El importe no es válido');
    // el albarán o ticket escaneado va a Facturas y gastos, enlazado con esta compra (proyecto y tarea ya se saben).
    // Si ya está cargado (la misma foto, o el mismo nº de esa tienda), no se duplica.
    const ids = (Array.isArray(b.archivos) ? b.archivos : []).map(Number).filter((x) => x > 0);
    if (ids.length) {
      try { await require('./costes-docs').desdeArchivos({ ids, usuario: req.usuario, tipo_doc: 'albaran', compra_local_id: id, origen: 'compra_local', nota: texto(b.nota, 300) }); }
      catch (e) { if (e.documento) throw fallo(409, e.message); throw e; }
    }
    await tx(async (c) => {
      await adjuntar(c, b.archivos, id, 'compra_local_ticket', req.usuario.id);
      const { rows: f } = await c.query(`SELECT 1 FROM archivos WHERE ref_tipo = 'compra_local_ticket' AND ref_id = $1 LIMIT 1`, [id]);
      if (!f.length) throw fallo(400, 'Falta la foto del ticket o albarán');
      await c.query(`UPDATE compras_locales SET estado = 'comprada', importe_real = COALESCE($2, importe_real), num_albaran = COALESCE($3, num_albaran), comprado_en = COALESCE(comprado_en, now()) WHERE id = $1`,
        [id, imp, texto(b.num_albaran, 60)]);
    });
    const cl = await una(id);
    if (cl.importe_aprox && imp > cl.importe_aprox * (1 + DESVIO)) {
      avisarAutorizadores({
        titulo: `⚠ ${cl.codigo}: ${eur(imp)} (autorizado ≈ ${eur(cl.importe_aprox)})`,
        cuerpo: `${cl.usuario_nombre} · ${cl.tienda_nombre} · +${Math.round((imp / cl.importe_aprox - 1) * 100)} % sobre lo autorizado`,
        tag: `cl-${id}`,
      });
    }
    res.json(cl);
  }));

  // Anular mientras está pendiente (quien la pidió) o si ya no se compra (también autorizada)
  app.post('/api/compras-locales/:id/anular', asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const cl = await una(id);
    if (!cl) throw fallo(404, 'Compra no encontrada');
    if (cl.usuario_id !== req.usuario.id && !puedeAutorizar(req.usuario)) throw fallo(403, 'No es tuya');
    if (!['pendiente', 'autorizada'].includes(cl.estado)) throw fallo(400, 'Ya está comprada');
    await query(`UPDATE compras_locales SET estado = 'anulada' WHERE id = $1`, [id]);
    res.json(await una(id));
  }));

  /* ---------- Operaciones y compras ---------- */
  // vista: autorizar | sin_ticket | cuadrar | todas  ·  mes=AAAA-MM (cuadrar / todas)
  app.get('/api/compras-locales', asyncH(async (req, res) => {
    const u = req.usuario;
    if (!puedeAutorizar(u) && !puedeCompras(u) && !auth.tiene(u, 'costes')) throw fallo(403, 'Sin permiso');
    const v = ['autorizar', 'sin_ticket', 'cuadrar', 'todas'].includes(req.query.vista) ? req.query.vista : 'autorizar';
    const mes = /^\d{4}-\d{2}$/.test(req.query.mes || '') ? req.query.mes : null;
    const cond = { autorizar: `c.estado = 'pendiente'`, sin_ticket: `c.estado = 'autorizada'`, cuadrar: `c.estado IN ('comprada','cuadrada')`, todas: 'true' }[v];
    const vals = [];
    let filtroMes = '';
    if (mes && ['cuadrar', 'todas'].includes(v)) { vals.push(`${mes}-01`); filtroMes = ` AND COALESCE(c.comprado_en, c.creado) >= $1::date AND COALESCE(c.comprado_en, c.creado) < ($1::date + interval '1 month')`; }
    const { rows } = await query(`${SQL} WHERE ${cond}${filtroMes} ORDER BY ${v === 'cuadrar' ? 'tienda_nombre, c.comprado_en' : 'c.creado DESC'} LIMIT 500`, vals);
    const { rows: n } = await query(`SELECT count(*) FILTER (WHERE estado = 'pendiente')::int AS autorizar, count(*) FILTER (WHERE estado = 'autorizada')::int AS sin_ticket,
                                            count(*) FILTER (WHERE estado = 'comprada')::int AS cuadrar FROM compras_locales`);
    res.json({ compras: rows, cuentas: n[0], puede_autorizar: puedeAutorizar(u), puede_cuadrar: puedeCompras(u), desvio: DESVIO });
  }));

  // { decision: 'si' | 'no', nota }
  app.post('/api/compras-locales/:id/decidir', auth.permiso('autorizar_compras_locales'), asyncH(async (req, res) => {
    const id = Number(req.params.id); const b = req.body || {};
    if (!['si', 'no'].includes(b.decision)) throw fallo(400, 'Autoriza o no');
    const nota = texto(b.nota, 300);
    if (b.decision === 'no' && !nota) throw fallo(400, 'Di el motivo (lo verá quien la pidió)');
    let rows = [];
    for (let i = 0; i < 5 && !rows.length; i++) {
      try {
        ({ rows } = await query(
          `UPDATE compras_locales SET estado = $2, decidido_por = $3, decidido_en = now(), nota_decision = $4, codigo_aut = $5
            WHERE id = $1 AND estado = 'pendiente' RETURNING id`,
          [id, b.decision === 'si' ? 'autorizada' : 'rechazada', req.usuario.id, nota, b.decision === 'si' ? codigoAut() : null]));
        if (!rows.length) throw fallo(409, 'Ya no está pendiente (la ha decidido otra persona o se anuló)');
      } catch (e) { if (e.code !== '23505') throw e; }   // código repetido (rarísimo): otro
    }
    const cl = await una(id);
    notif.avisarLuego([cl.usuario_id], 'compra_local', {
      titulo: b.decision === 'si' ? `✔ Autorizada · código ${cl.codigo_aut}: dalo en la tienda` : `✗ No autorizada: ${cl.que.slice(0, 60)}`,
      cuerpo: `${linea(cl)}${nota ? ` · ${req.usuario.nombre}: «${nota}»` : ''}`,
      url: '/mi-dia.html?vista=compras', tag: `cl-${id}`, urgente: true,
    });
    require('./eventos').emitir({ ruta: 'compras-locales', quien: req.usuario.nombre });
    res.json(cl);
  }));

  // Cuadrar con la factura de la tienda: { ids: [], factura } (o deshacer: { ids, factura: null })
  app.post('/api/compras-locales/cuadrar', auth.permiso('compras'), asyncH(async (req, res) => {
    const b = req.body || {};
    const ids = (Array.isArray(b.ids) ? b.ids : []).map(Number).filter(Number.isInteger);
    if (!ids.length) throw fallo(400, 'Marca alguna compra');
    const f = texto(b.factura, 60);
    if (f) await query(`UPDATE compras_locales SET estado = 'cuadrada', factura = $2, cuadrado_por = $3, cuadrado_en = now() WHERE id = ANY($1) AND estado IN ('comprada','cuadrada')`, [ids, f, req.usuario.id]);
    else await query(`UPDATE compras_locales SET estado = 'comprada', factura = NULL, cuadrado_por = NULL, cuadrado_en = NULL WHERE id = ANY($1) AND estado = 'cuadrada'`, [ids]);
    res.json({ ok: true });
  }));

  setTimeout(() => { recordatorios().catch(() => {}); setInterval(() => recordatorios().catch((e) => console.warn('recordatorios compras locales', e.message)), 30 * 60 * 1000); }, 50 * 1000);
}

// Para el control de costes: lo comprado (importe real) por tarea
async function costePorTarea(tareaIds) {
  if (!tareaIds.length) return new Map();
  const { rows } = await query(
    `SELECT tarea_id, sum(importe_real)::float AS importe FROM compras_locales
      WHERE tarea_id = ANY($1) AND estado IN ('comprada','cuadrada') AND importe_real IS NOT NULL
        -- si su albarán ya está aprobado en Facturas y gastos, el coste va por ahí (sin IVA y por líneas)
        AND NOT EXISTS (SELECT 1 FROM documentos_coste d WHERE d.compra_local_id = compras_locales.id AND d.estado IN ('aprobado', 'exportado'))
      GROUP BY tarea_id`, [tareaIds]);
  return new Map(rows.map((r) => [r.tarea_id, r.importe]));
}

module.exports = { montar, costePorTarea };
