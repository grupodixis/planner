/* 👥 Cuentas repetidas de una misma persona (16/12/2026).
   Pasaba al ponerle PIN a alguien que ya tenía cuenta con email: se creaba otra cuenta «operario» con su PIN. Ahora el
   PIN va a la cuenta que ya existe (src/pin.js) y las que ya estaban repetidas se fusionan aquí:
   · GET  /api/usuarios/duplicados            grupos de cuentas activas de la misma persona (mismo operario o mismo nombre)
   · GET  /api/usuarios/:id/fusionar?en=X     vista previa: qué pasa de la cuenta :id a la X (sin cambiar nada)
   · POST /api/usuarios/:id/fusionar {en: X}  todo lo de :id pasa a X (citas, partes, pendientes, sesiones, dispositivos…),
     el PIN y el operario también; X conserva su email, su contraseña y sus roles; :id queda desactivada.
   No se puede deshacer: la pantalla enseña antes la vista previa y pide confirmación. Solo con el permiso «usuarios». */
const { query, tx } = require('./db');
const auth = require('./auth');

const fallo = (s, m) => Object.assign(new Error(m), { status: s });
const normal = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const ident = (x) => `"${String(x).replace(/"/g, '""')}"`;

// todas las columnas (de una sola columna) que apuntan a usuarios(id)
async function referencias(c = { query }) {
  const { rows } = await c.query(`SELECT cl.relname AS tabla, a.attname AS columna
      FROM pg_constraint k JOIN pg_class cl ON cl.oid = k.conrelid JOIN pg_namespace n ON n.oid = cl.relnamespace
      JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
     WHERE k.contype = 'f' AND k.confrelid = 'usuarios'::regclass AND array_length(k.conkey, 1) = 1 AND n.nspname = current_schema()
     ORDER BY 1, 2`);
  return rows;
}

async function cuenta(id, c = { query }) {
  const { rows: [u] } = await c.query(`SELECT u.id, u.nombre, u.email, u.rol, u.roles_extra, u.recurso_id, u.activo, (u.pin_hash IS NOT NULL) AS tiene_pin,
      (u.password_hash IS NOT NULL AND u.password_hash <> '!') AS tiene_clave, u.ultimo_acceso, r.nombre AS recurso_nombre,
      ${auth.SQL_PERMISOS} AS permisos
    FROM usuarios u LEFT JOIN recursos r ON r.id = u.recurso_id WHERE u.id = $1`, [id]);
  if (!u) throw fallo(404, 'Cuenta no encontrada');
  return u;
}
const resumen = (u) => ({ id: u.id, nombre: u.nombre, cuenta: u.email ? u.email.split('@')[0] : null, email: !!u.email, pin: u.tiene_pin, clave: u.tiene_clave,
  rol: u.rol, roles_extra: u.roles_extra || [], recurso_id: u.recurso_id, recurso: u.recurso_nombre, ultimo_acceso: u.ultimo_acceso });

async function vistaPrevia(desdeId, enId) {
  if (desdeId === enId) throw fallo(400, 'Es la misma cuenta');
  const desde = await cuenta(desdeId); const en = await cuenta(enId);
  if (!en.activo) throw fallo(400, 'La cuenta que se queda está desactivada');
  const movimientos = [];
  for (const r of await referencias()) {
    if (r.tabla === 'usuarios') continue;
    const { rows: [{ n }] } = await query(`SELECT count(*)::int AS n FROM ${ident(r.tabla)} WHERE ${ident(r.columna)} = $1`, [desdeId]);
    if (n) movimientos.push({ tabla: r.tabla, columna: r.columna, n });
  }
  const avisos = [];
  if (desde.tiene_pin && en.tiene_pin) avisos.push('Las dos tienen PIN: se queda el de la cuenta que se queda.');
  if (desde.tiene_pin && !en.tiene_pin && en.permisos.includes('usuarios')) avisos.push('La cuenta que se queda administra usuarios: con PIN no podrá entrar (solo con email y contraseña).');
  if (desde.recurso_id && en.recurso_id && desde.recurso_id !== en.recurso_id) avisos.push('Cada una está unida a un operario distinto: se queda el de la cuenta que se queda.');
  const rolesSoloDesde = [desde.rol, ...(desde.roles_extra || [])].filter((k) => k && ![en.rol, ...(en.roles_extra || [])].includes(k));
  if (rolesSoloDesde.length) avisos.push(`La cuenta que se une tiene roles que la otra no: ${rolesSoloDesde.join(', ')}. No se añaden; se quedan los roles de la cuenta que se queda.`);
  return { desde: resumen(desde), en: resumen(en), movimientos, total: movimientos.reduce((s, m) => s + m.n, 0), avisos };
}

async function fusionar(desdeId, enId) {
  const previa = await vistaPrevia(desdeId, enId);
  await tx(async (c) => {
    const desde = await cuenta(desdeId, c);
    // el PIN y el operario primero (un solo usuario con PIN por operario)
    if (desde.tiene_pin) {
      const { rows: [en] } = await c.query('SELECT pin_hash, recurso_id FROM usuarios WHERE id = $1', [enId]);
      const { rows: [d] } = await c.query('SELECT pin_hash FROM usuarios WHERE id = $1', [desdeId]);
      await c.query('UPDATE usuarios SET pin_hash = NULL WHERE id = $1', [desdeId]);
      if (!en.pin_hash) await c.query('UPDATE usuarios SET pin_hash = $2 WHERE id = $1', [enId, d.pin_hash]);
    }
    await c.query('UPDATE usuarios SET recurso_id = COALESCE(recurso_id, $2) WHERE id = $1', [enId, desde.recurso_id]);
    // todo lo que apunta a la cuenta que se une pasa a la que se queda; si choca con algo que ya tiene (una fila
    // repetida, p. ej. la misma persona dos veces en una cita), la repetida sobra y se quita
    for (const r of await referencias(c)) {
      const t = ident(r.tabla); const col = ident(r.columna);
      await c.query('SAVEPOINT fu');
      try {
        await c.query(`UPDATE ${t} SET ${col} = $2 WHERE ${col} = $1`, [desdeId, enId]);
        await c.query('RELEASE SAVEPOINT fu');
      } catch (e) {
        await c.query('ROLLBACK TO SAVEPOINT fu');
        if (e.code !== '23505') throw e;
        const { rows } = await c.query(`SELECT ctid::text AS f FROM ${t} WHERE ${col} = $1`, [desdeId]);
        for (const { f } of rows) {
          await c.query('SAVEPOINT fu1');
          try { await c.query(`UPDATE ${t} SET ${col} = $2 WHERE ctid = $1::tid`, [f, enId]); await c.query('RELEASE SAVEPOINT fu1'); } catch (e2) {
            await c.query('ROLLBACK TO SAVEPOINT fu1');
            if (e2.code !== '23505') throw e2;
            await c.query(`DELETE FROM ${t} WHERE ctid = $1::tid`, [f]);
          }
        }
      }
    }
    await c.query(`UPDATE usuarios SET activo = FALSE, recurso_id = NULL, nombre = left(nombre || ' (fusionada)', 120) WHERE id = $1`, [desdeId]);
  });
  return previa;
}

async function duplicados() {
  const { rows } = await query(`SELECT u.id, u.nombre, u.email, u.rol, u.roles_extra, u.recurso_id, r.nombre AS recurso_nombre, (u.pin_hash IS NOT NULL) AS tiene_pin,
      (u.password_hash IS NOT NULL AND u.password_hash <> '!') AS tiene_clave, u.ultimo_acceso
    FROM usuarios u LEFT JOIN recursos r ON r.id = u.recurso_id WHERE u.activo ORDER BY u.id`);
  // une por operario y por nombre (el de la cuenta o el del operario)
  const padre = new Map(rows.map((u) => [u.id, u.id]));
  const raiz = (x) => { while (padre.get(x) !== x) x = padre.get(x); return x; };
  const unir = (a, b) => { const ra = raiz(a); const rb = raiz(b); if (ra !== rb) padre.set(rb, ra); };
  const por = new Map();
  const clave = (k, id) => { if (!k) return; if (por.has(k)) unir(por.get(k), id); else por.set(k, id); };
  for (const u of rows) {
    if (u.recurso_id) clave(`r:${u.recurso_id}`, u.id);
    for (const n of [u.nombre, u.recurso_nombre]) if (normal(n).length > 3) clave(`n:${normal(n)}`, u.id);
  }
  const grupos = new Map();
  for (const u of rows) { const r = raiz(u.id); if (!grupos.has(r)) grupos.set(r, []); grupos.get(r).push(u); }
  return [...grupos.values()].filter((g) => g.length > 1).map((g) => {
    const cuentas = g.map((u) => resumen(u));
    // se propone quedarse con la de email y contraseña; si hay varias, la más usada
    const orden = [...cuentas].sort((a, b) => (b.email - a.email) || (b.clave - a.clave) || String(b.ultimo_acceso || '').localeCompare(String(a.ultimo_acceso || '')));
    return { cuentas, queda: orden[0].id };
  });
}

function montar(app, asyncH) {
  const admin = auth.permiso('usuarios');
  app.get('/api/usuarios/duplicados', admin, asyncH(async (req, res) => res.json(await duplicados())));
  app.get('/api/usuarios/:id/fusionar', admin, asyncH(async (req, res) => res.json(await vistaPrevia(Number(req.params.id), Number(req.query.en)))));
  app.post('/api/usuarios/:id/fusionar', admin, asyncH(async (req, res) => {
    const desde = Number(req.params.id); const en = Number(req.body?.en);
    if (req.body?.confirmar !== true) throw fallo(400, 'Falta confirmar la fusión');
    if (desde === req.usuario.id) throw fallo(400, 'No puedes fusionar la cuenta con la que estás entrando: entra con la otra');
    res.json({ ok: true, ...(await fusionar(desde, en)) });
  }));
}

module.exports = { montar, duplicados, vistaPrevia, fusionar };
