/* ↶ Deshacer un borrado.
   Antes de borrar algo (una partida o una línea de presupuesto, una OT, una tarea…) se guarda una «foto» de esa fila
   y de todo lo que se borra con ella en cascada (lo que cuelga por claves ajenas ON DELETE CASCADE), y de lo que solo
   pierde la referencia (ON DELETE SET NULL). Deshacer vuelve a meter las filas con sus mismos ids y repone esas
   referencias. Es genérico: sirve para cualquier tabla, mirando las claves ajenas en el catálogo de Postgres.
   Las fotos duran 24 horas; Ajustes no hace falta. La pantalla «↶ Deshacer borrados» lista las de cada uno. */
const { query, tx } = require('./db');
const auth = require('./auth');

const fallo = (status, msg) => Object.assign(new Error(msg), { status });
const MAX_FILAS = 20000;
const HORAS = 24;

let fks = null;       // [{ hija, col, madre, mcol, tipo }]  tipo: c = cascade, n = set null
let pks = null;       // tabla → columna de la clave primaria (si es de una sola columna)
let cols = null;      // tabla → columnas que se pueden insertar (sin las generadas)
async function catalogo() {
  if (fks) return;
  const { rows: f } = await query(`
    SELECT c.conrelid::regclass::text AS hija, a.attname AS col, c.confrelid::regclass::text AS madre, af.attname AS mcol, c.confdeltype AS tipo
      FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
      JOIN pg_attribute af ON af.attrelid = c.confrelid AND af.attnum = c.confkey[1]
     WHERE c.contype = 'f' AND array_length(c.conkey, 1) = 1 AND c.confdeltype IN ('c', 'n')
       AND c.connamespace = 'public'::regnamespace`);
  const { rows: p } = await query(`
    SELECT i.indrelid::regclass::text AS tabla, a.attname AS col FROM pg_index i
      JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = i.indkey[0]
     WHERE i.indisprimary AND i.indnatts = 1`);
  const { rows: k } = await query(`
    SELECT table_name AS tabla, array_agg(column_name::text ORDER BY ordinal_position) AS cols FROM information_schema.columns
     WHERE table_schema = 'public' AND is_generated = 'NEVER' GROUP BY table_name`);
  fks = f; pks = new Map(p.map((r) => [r.tabla, r.col])); cols = new Map(k.map((r) => [r.tabla, r.cols]));
}
const qi = (s) => `"${String(s).replace(/"/g, '""')}"`;

/* Foto de lo que se va a borrar: la fila «tabla.id» y todo lo que cae con ella. Devuelve el id de la foto o null
   (si es enorme o algo falla, se borra igual pero sin deshacer). Llamar JUSTO antes del DELETE. */
async function capturar(tabla, id, { titulo, url, permiso, usuario } = {}) {
  try {
    await catalogo();
    const filas = []; const nulos = []; const visto = new Set();
    const coger = async (t, col, vals) => {
      if (!vals.length || filas.length > MAX_FILAS) return;
      const { rows } = await query(`SELECT to_jsonb(x) AS f FROM ${qi(t)} x WHERE ${qi(col)} = ANY($1)`, [vals]);
      const pk = pks.get(t);
      const nuevas = rows.map((r) => r.f).filter((f) => { const k = `${t}:${pk ? f[pk] : JSON.stringify(f)}`; if (visto.has(k)) return false; visto.add(k); return true; });
      if (!nuevas.length) return;
      nuevas.forEach((f) => filas.push({ t, f }));
      for (const fk of fks.filter((x) => x.madre === t)) {
        const refs = [...new Set(nuevas.map((f) => f[fk.mcol]).filter((v) => v != null))];
        if (!refs.length) continue;
        if (fk.tipo === 'c') await coger(fk.hija, fk.col, refs);
        else {
          const hpk = pks.get(fk.hija); if (!hpk) continue;
          const { rows: h } = await query(`SELECT ${qi(hpk)} AS id, ${qi(fk.col)} AS v FROM ${qi(fk.hija)} WHERE ${qi(fk.col)} = ANY($1)`, [refs]);
          h.forEach((r) => nulos.push({ t: fk.hija, pk: hpk, id: r.id, col: fk.col, v: r.v }));
        }
      }
    };
    await coger(tabla, pks.get(tabla) || 'id', [id]);
    if (!filas.length || filas.length > MAX_FILAS) return null;
    await query(`DELETE FROM papelera WHERE creado < now() - interval '${HORAS} hours'`).catch(() => {});
    const { rows: [r] } = await query(`INSERT INTO papelera (usuario_id, tabla, registro_id, titulo, url, permiso, filas, datos)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [usuario?.id || null, tabla, Number(id) || null, String(titulo || `${tabla} ${id}`).slice(0, 300), url || null, permiso || null, filas.length, JSON.stringify({ filas, nulos })]);
    return r.id;
  } catch (e) { console.warn('papelera capturar', tabla, id, e.message); return null; }
}
// lo que devuelve el endpoint que borra: la app enseña el botón «↶ Deshacer»
const aviso = (pid, titulo) => (pid ? { id: pid, texto: titulo } : null);

async function restaurar(pid, usuario) {
  const { rows: [p] } = await query('SELECT * FROM papelera WHERE id = $1', [pid]);
  if (!p) throw fallo(404, 'Ya no está: los borrados se guardan 24 horas');
  if (p.restaurado_en) throw fallo(409, 'Ya se deshizo');
  if (p.permiso && !auth.tiene(usuario, p.permiso) && p.usuario_id !== usuario.id) throw fallo(403, 'No tienes permiso para deshacer esto');
  await catalogo();
  const { filas, nulos } = p.datos;
  await tx(async (c) => {
    // primero las madres: se reintenta lo que choca con una clave ajena hasta que entra todo
    let pend = filas.slice(); let vuelta = 0;
    while (pend.length && vuelta < 12) {
      const quedan = [];
      for (const { t, f } of pend) {
        const cs = (cols.get(t) || Object.keys(f)).filter((k) => k in f);
        await c.query('SAVEPOINT p');
        try {
          await c.query(`INSERT INTO ${qi(t)} (${cs.map(qi).join(',')}) OVERRIDING SYSTEM VALUE
            SELECT ${cs.map(qi).join(',')} FROM jsonb_populate_record(NULL::${qi(t)}, $1) ON CONFLICT DO NOTHING`, [JSON.stringify(f)]);
          await c.query('RELEASE SAVEPOINT p');
        } catch (e) {
          await c.query('ROLLBACK TO SAVEPOINT p');
          if (e.code === '23503') quedan.push({ t, f }); else throw fallo(409, `No se puede deshacer: ${e.message}`);
        }
      }
      if (quedan.length === pend.length) throw fallo(409, 'No se puede deshacer: falta algo de lo que colgaba (¿se borró también lo de arriba?)');
      pend = quedan; vuelta++;
    }
    for (const n of nulos || []) await c.query(`UPDATE ${qi(n.t)} SET ${qi(n.col)} = $2 WHERE ${qi(n.pk)} = $1 AND ${qi(n.col)} IS NULL`, [n.id, n.v]);
    await c.query('UPDATE papelera SET restaurado_en = now(), restaurado_por = $2 WHERE id = $1', [pid, usuario.id]);
  });
  return { ok: true, url: p.url, titulo: p.titulo };
}

function montar(app, asyncH) {
  app.get('/api/papelera', asyncH(async (req, res) => {
    const { rows } = await query(`SELECT p.id, p.creado, p.titulo, p.url, p.permiso, p.filas, p.restaurado_en, p.usuario_id, u.nombre AS usuario, r.nombre AS restaurado_por_nombre
        FROM papelera p LEFT JOIN usuarios u ON u.id = p.usuario_id LEFT JOIN usuarios r ON r.id = p.restaurado_por
       WHERE p.creado > now() - interval '${HORAS} hours' ORDER BY p.creado DESC LIMIT 200`);
    res.json(rows.filter((r) => r.usuario_id === req.usuario.id || !r.permiso || auth.tiene(req.usuario, r.permiso)));
  }));
  app.post('/api/papelera/:id/restaurar', asyncH(async (req, res) => res.json(await restaurar(Number(req.params.id), req.usuario))));
}

module.exports = { capturar, aviso, restaurar, montar };
