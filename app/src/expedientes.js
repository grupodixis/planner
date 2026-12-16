/* 📁 Expediente: el mismo código del lead al presupuesto y al proyecto (16/12/2026).
   · El código lo pone Planéalo (AA-NNN: 26-049) y no se edita. Un lead entra ya con él; su presupuesto lo conserva y su
     proyecto también; las OT son 26-049.01… Otro presupuesto del mismo expediente (versión, opción, ampliación) es
     26-049-2. Los de antes conservan sus códigos.
   · El expediente guarda el alias (el nombre corto que se ve en todas partes) y une los presupuestos y el proyecto: lo
     que se apunta en una fase se ve en todas. Los enlaces los mantienen triggers de la base de datos (migraciones.js).
   · POST /api/p2/presupuestos/:id/proyecto  «🏗 Crear el proyecto ya» desde un lead (o un presupuesto) sin esperar a
     que haya presupuesto aceptado: urgencias, trabajo por administración, garantías. */
const { query, tx } = require('./db');
const auth = require('./auth');

const fallo = (s, m) => Object.assign(new Error(m), { status: s });
const texto = (v, n) => { const t = String(v ?? '').trim(); return t ? t.slice(0, n) : null; };
const NUEVO = /^\d\d-\d+$/;

/* El código para un presupuesto o lead nuevo. Sin proyecto: reserva un expediente nuevo (26-050). Dentro de un proyecto
   (presupuesto de ampliación): el del expediente del proyecto con sufijo (26-049-2). `c` puede ir en una transacción. */
async function nuevoCodigo(c = { query }, { proyectoId = null, alias = null } = {}) {
  if (proyectoId) {
    const { rows: [e] } = await c.query(`SELECT e.id, e.codigo FROM proyectos p JOIN expedientes e ON e.id = p.expediente_id WHERE p.id = $1`, [proyectoId]);
    if (e) {
      for (let n = 1; n < 500; n++) {
        const cod = n === 1 ? e.codigo : `${e.codigo}-${n}`;
        const { rows: [ya] } = await c.query('SELECT 1 FROM p2_presupuestos WHERE codigo = $1', [cod]);
        if (!ya) return cod;
      }
    }
  }
  const yy = String(new Date().getFullYear()).slice(2);
  for (let intento = 0; intento < 20; intento++) {
    const { rows: [{ n }] } = await c.query(
      `SELECT COALESCE(max(substring(codigo FROM '^${yy}-(\\d+)$')::int), 0) + 1 + $1 AS n FROM expedientes WHERE codigo ~ '^${yy}-\\d+$'`, [intento]);
    const cod = `${yy}-${String(n).padStart(3, '0')}`;
    // se reserva al momento: dos altas a la vez no pueden coger el mismo
    const { rows: [r] } = await c.query('INSERT INTO expedientes (codigo, alias) VALUES ($1, $2) ON CONFLICT (codigo) DO NOTHING RETURNING id', [cod, alias]);
    if (r) {
      const { rows: [usado] } = await c.query('SELECT 1 FROM p2_presupuestos WHERE codigo = $1 UNION ALL SELECT 1 FROM proyectos WHERE codigo = $1', [cod]);
      if (!usado) return cod;
    }
  }
  throw fallo(500, 'No se ha podido dar un código de expediente');
}

// el código para un proyecto nuevo sin presupuesto (Proyectos › ＋ Nuevo): también es un expediente nuevo
async function codigoProyecto(c = { query }) { return nuevoCodigo(c); }

// cambia el alias del expediente (y el del proyecto, si lo hay)
async function ponerAlias(expedienteId, alias) {
  const a = texto(alias, 60);
  await query('UPDATE expedientes SET alias = $2 WHERE id = $1', [expedienteId, a]);
  await query('UPDATE proyectos SET alias = $2, alias_auto = false WHERE expediente_id = $1 AND alias IS DISTINCT FROM $2', [expedienteId, a]).catch(() =>
    query('UPDATE proyectos SET alias = $2 WHERE expediente_id = $1 AND alias IS DISTINCT FROM $2', [expedienteId, a]));
  return a;
}

function montar(app, asyncH) {
  // 🏗 Crear el proyecto ya: desde un lead o un presupuesto sin proyecto
  app.post('/api/p2/presupuestos/:id/proyecto', asyncH(async (req, res) => {
    if (!auth.tiene(req.usuario, 'proyectos') && !auth.tiene(req.usuario, 'componer')) throw fallo(403, 'Hace falta el permiso de proyectos');
    const b = req.body || {};
    const id = Number(req.params.id);
    const out = await tx(async (c) => {
      const { rows: [p] } = await c.query(`SELECT p.*, c.nombre AS cliente_nombre, o.nombre AS obra_nombre, e.codigo AS exp_codigo, e.alias AS exp_alias
          FROM p2_presupuestos p LEFT JOIN clientes c ON c.id = p.cliente_id LEFT JOIN obras o ON o.id = p.obra_id
          LEFT JOIN expedientes e ON e.id = p.expediente_id WHERE p.id = $1 FOR UPDATE OF p`, [id]);
      if (!p) throw fallo(404, 'Presupuesto no encontrado');
      if (p.proyecto_id) throw fallo(409, 'Ya tiene proyecto');
      if (p.expediente_id) {
        const { rows: [ya] } = await c.query('SELECT codigo FROM proyectos WHERE expediente_id = $1', [p.expediente_id]);
        if (ya) throw fallo(409, `Este expediente ya tiene el proyecto ${ya.codigo}`);
      }
      const ld = p.lead_datos || {};
      const alias = texto(b.alias, 60) || p.exp_alias || null;
      const nombre = texto(b.nombre, 200) || alias || p.titulo;
      const cliente = p.cliente_nombre || texto(ld.cliente?.nombre, 200) || null;
      const obra = p.obra_nombre || p.obra || texto([ld.obra?.nombre, ld.obra?.direccion, ld.obra?.localidad].filter(Boolean).join(', '), 200) || null;
      // el código del expediente si está libre (los de antes, con código de presupuesto, toman uno nuevo)
      let codigo = p.exp_codigo && NUEVO.test(p.exp_codigo) ? p.exp_codigo : null;
      if (codigo) { const { rows: [u] } = await c.query('SELECT 1 FROM proyectos WHERE codigo = $1', [codigo]); if (u) codigo = null; }
      const expId = codigo ? p.expediente_id : null;   // sin código propio: el proyecto crea el suyo y luego se unen
      if (!codigo) codigo = await nuevoCodigo(c);
      const { rows: [pr] } = await c.query(
        `INSERT INTO proyectos (codigo, nombre, cliente, obra, cliente_id, obra_id, alias, responsable_id, comercial_id, expediente_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8,$9) RETURNING id, codigo`,
        [codigo, nombre, cliente, obra, p.cliente_id, p.obra_id, alias, p.responsable_id || req.usuario.id, expId]);
      await c.query('UPDATE p2_presupuestos SET proyecto_id = $2, actualizado = now() WHERE id = $1', [id, pr.id]);
      await c.query('INSERT INTO p2_historial (presupuesto_id, usuario_id, accion, detalle) VALUES ($1,$2,$3,$4)',
        [id, req.usuario.id, 'proyecto creado', `🏗 Proyecto ${pr.codigo} creado ya, sin presupuesto aceptado`]).catch(() => {});
      return pr;
    });
    res.status(201).json(out);
  }));
}

module.exports = { montar, nuevoCodigo, codigoProyecto, ponerAlias, NUEVO };
