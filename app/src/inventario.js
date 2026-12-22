// Inventario: ubicaciones, lotes con colada y certificado, movimientos, stock, mínimos y etiquetas QR.
// Diseño: docs/diseno-inventario.md (fase 1).
//  · Cada material recibido de un pedido (partida_escandallo → 'recibido') entra solo como LOTE en «Recepción»,
//    reservado para su partida; Logística lo completa (colada, certificado 3.1, ubicación) e imprime su etiqueta.
//  · El stock es la suma de los movimientos (entrada, traspaso, consumo en una tarea, ajuste, retal).
//  · La ferretería y los consumibles pueden ir sin lote (solo cantidad y mínimo).
//  · Etiquetas en PDF al tamaño de la etiqueta con un QR que lleva a /e/<código>.
const PDFDocument = require('pdfkit');
const QR = require('qrcode');
const { query, tx } = require('./db');
const auth = require('./auth');
const archivos = require('./archivos');

const fallo = (status, msg) => Object.assign(new Error(msg), { status });
const num = (v) => (v == null || v === '' ? null : Number(String(v).replace(',', '.')));
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const TIPOS_UB = { almacen: 'Almacén', zona: 'Zona / estantería', furgoneta: 'Furgoneta', obra: 'Obra' };
const TIPOS_MOV = { entrada: 'Entrada', traspaso: 'Traspaso', consumo: 'Consumo', ajuste: 'Ajuste', retal: 'Retal', devolucion: 'Devolución' };
// categorías de artículo que piden colada y certificado (EN 1090)
const CON_COLADA = ['materia_prima'];

const MIGRACIONES = [
  `CREATE TABLE IF NOT EXISTS ubicaciones (
     id SERIAL PRIMARY KEY, codigo TEXT NOT NULL UNIQUE, nombre TEXT NOT NULL, tipo TEXT NOT NULL DEFAULT 'zona',
     padre_id INT REFERENCES ubicaciones(id) ON DELETE SET NULL,
     recurso_id INT UNIQUE REFERENCES recursos(id) ON DELETE SET NULL,
     obra_id INT UNIQUE REFERENCES obras(id) ON DELETE SET NULL,
     recepcion BOOLEAN NOT NULL DEFAULT FALSE, activa BOOLEAN NOT NULL DEFAULT TRUE, orden INT NOT NULL DEFAULT 0,
     creado TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS lotes (
     id SERIAL PRIMARY KEY, codigo TEXT NOT NULL UNIQUE,
     catalogo_id INT REFERENCES catalogo(id) ON DELETE SET NULL, descripcion TEXT NOT NULL, unidad TEXT,
     proveedor_id INT REFERENCES proveedores(id) ON DELETE SET NULL,
     pedido_compra_id INT, escandallo_id INT UNIQUE REFERENCES partida_escandallo(id) ON DELETE SET NULL,
     albaran TEXT, colada TEXT, certificado_no BOOLEAN NOT NULL DEFAULT FALSE,
     padre_id INT REFERENCES lotes(id) ON DELETE SET NULL, largo NUMERIC(10,3),
     precio NUMERIC(12,4), notas TEXT, etiqueta_en TIMESTAMPTZ,
     creado_por INT REFERENCES usuarios(id) ON DELETE SET NULL, creado TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE INDEX IF NOT EXISTS lotes_catalogo ON lotes (catalogo_id)`,
  `CREATE TABLE IF NOT EXISTS stock_movimientos (
     id SERIAL PRIMARY KEY, tipo TEXT NOT NULL,
     catalogo_id INT REFERENCES catalogo(id) ON DELETE SET NULL, lote_id INT REFERENCES lotes(id) ON DELETE CASCADE,
     descripcion TEXT, unidad TEXT, cantidad NUMERIC(12,3) NOT NULL CHECK (cantidad > 0),
     desde_id INT REFERENCES ubicaciones(id), hacia_id INT REFERENCES ubicaciones(id),
     tarea_id INT REFERENCES tareas(id) ON DELETE SET NULL,
     usuario_id INT REFERENCES usuarios(id) ON DELETE SET NULL, nota TEXT, creado TIMESTAMPTZ NOT NULL DEFAULT now(),
     CHECK (desde_id IS NOT NULL OR hacia_id IS NOT NULL))`,
  `CREATE INDEX IF NOT EXISTS stock_mov_lote ON stock_movimientos (lote_id)`,
  `CREATE INDEX IF NOT EXISTS stock_mov_cat ON stock_movimientos (catalogo_id)`,
  `CREATE INDEX IF NOT EXISTS stock_mov_tarea ON stock_movimientos (tarea_id)`,
  `ALTER TABLE catalogo ADD COLUMN IF NOT EXISTS stock_minimo NUMERIC(12,3)`,
  // obra terminada (o vehículo dado de baja) que aún tiene material: se ve para recogerlo, pero no se puede llevar nada allí
  `ALTER TABLE ubicaciones ADD COLUMN IF NOT EXISTS cerrada BOOLEAN NOT NULL DEFAULT FALSE`,
  // consumo automático al terminar la tarea: el movimiento lleva auto; la línea de material de la tarea, cómo quedó
  //   inv_estado: descontado (ya está) | elegir (hay varios lotes: que lo diga alguien) | no_almacen (no salió del inventario)
  `ALTER TABLE stock_movimientos ADD COLUMN IF NOT EXISTS auto BOOLEAN NOT NULL DEFAULT FALSE`,
  `ALTER TABLE tarea_material ADD COLUMN IF NOT EXISTS inv_estado TEXT`,
  // trazabilidad documental y reservas: el lote sabe de qué línea de albarán/factura salió (doc_id, doc_linea_id) y su origen;
  // se reserva (todo o una parte, partiéndolo) para una OT (orden_id); liberado = ya no está reservado para la partida de su pedido
  `ALTER TABLE lotes ADD COLUMN IF NOT EXISTS doc_id INT REFERENCES documentos_coste(id) ON DELETE SET NULL,
     ADD COLUMN IF NOT EXISTS doc_linea_id INT REFERENCES documento_coste_lineas(id) ON DELETE SET NULL,
     ADD COLUMN IF NOT EXISTS origen TEXT, ADD COLUMN IF NOT EXISTS orden_id INT REFERENCES ordenes(id) ON DELETE SET NULL,
     ADD COLUMN IF NOT EXISTS liberado BOOLEAN NOT NULL DEFAULT FALSE`,
  `CREATE INDEX IF NOT EXISTS lotes_doc_linea ON lotes (doc_linea_id)`,
  // precio: del lote (albarán, pedido, a mano o tomado de la lista de precios) y, sin lote (cajones de ferretería), el de su entrada
  `ALTER TABLE lotes ADD COLUMN IF NOT EXISTS precio_origen TEXT`,
  `ALTER TABLE stock_movimientos ADD COLUMN IF NOT EXISTS precio NUMERIC(12,4)`,
  // material de una tarea que el operario dice que usó sin escanear (op_usado → Logística elige el lote) o que no usó (op_no)
];
// para qué está reservado un lote: la partida de su pedido (si no se liberó) o la OT a la que se reservó
const SQL_RESERVA = `LEFT JOIN partida_escandallo e ON e.id = l.escandallo_id AND NOT l.liberado LEFT JOIN ordenes ro ON ro.id = l.orden_id
    LEFT JOIN partidas pa ON pa.id = COALESCE(ro.partida_id, e.partida_id) LEFT JOIN proyectos pr ON pr.id = COALESCE(ro.proyecto_id, pa.proyecto_id)`;
const LIBRE = `(l.id IS NULL OR ((l.escandallo_id IS NULL OR l.liberado) AND l.orden_id IS NULL))`;

/* ---------- stock ---------- */
// cantidad por (artículo, lote, unidad, ubicación)
const SQL_STOCK = `
  SELECT m.catalogo_id, m.lote_id, m.unidad, m.ub AS ubicacion_id, max(m.descripcion) AS descripcion, sum(m.q)::float AS cantidad
    FROM (SELECT catalogo_id, lote_id, unidad, descripcion, hacia_id AS ub, cantidad AS q FROM stock_movimientos WHERE hacia_id IS NOT NULL
          UNION ALL SELECT catalogo_id, lote_id, unidad, descripcion, desde_id, -cantidad FROM stock_movimientos WHERE desde_id IS NOT NULL) m
   GROUP BY 1, 2, 3, 4 HAVING abs(sum(m.q)) > 0.0005`;

async function stockLote(c, loteId) {
  const { rows } = await c.query(`SELECT s.ubicacion_id, s.cantidad, u.nombre, u.codigo FROM (${SQL_STOCK}) s JOIN ubicaciones u ON u.id = s.ubicacion_id
     WHERE s.lote_id = $1 ORDER BY s.cantidad DESC`, [loteId]);
  return rows;
}

/* ---------- códigos ---------- */
async function nuevoCodigoLote(c) {
  const pref = `L-${new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' }).slice(2, 7).replace('-', '')}-`;
  const { rows } = await c.query(`SELECT max(substring(codigo from '^${pref}(\\d+)$')::int) AS n FROM lotes WHERE codigo LIKE $1`, [`${pref}%`]);
  return `${pref}${String((rows[0].n || 0) + 1).padStart(3, '0')}`;
}
const codigoUb = (id) => `U-${String(id).padStart(4, '0')}`;

/* ---------- ubicaciones de serie ---------- */
async function recepcion(c = { query }) {
  const { rows } = await c.query('SELECT id FROM ubicaciones WHERE recepcion AND activa ORDER BY id LIMIT 1');
  return rows[0]?.id;
}
async function sembrar() {
  for (const sql of MIGRACIONES) await query(sql);
  const { rows: hay } = await query('SELECT count(*)::int AS n FROM ubicaciones');
  if (!hay[0].n) {
    const crear = async (nombre, tipo, padre, extra = {}) => {
      const { rows } = await query(`INSERT INTO ubicaciones (codigo, nombre, tipo, padre_id, recepcion, orden) VALUES ('tmp' || random(), $1, $2, $3, $4, $5) RETURNING id`,
        [nombre, tipo, padre, !!extra.recepcion, extra.orden || 0]);
      await query('UPDATE ubicaciones SET codigo = $2 WHERE id = $1', [rows[0].id, codigoUb(rows[0].id)]);
      return rows[0].id;
    };
    const taller = await crear('Taller', 'almacen', null, { orden: 1 });
    await crear('Recepción', 'zona', taller, { recepcion: true, orden: 0 });
    await crear('Patio', 'almacen', null, { orden: 2 });
  }
  await sincronizarUbicaciones();
}
// una ubicación por furgoneta (vehículos de Centros de coste) y por obra con proyectos activos
async function sincronizarUbicaciones() {
  await query(`INSERT INTO ubicaciones (codigo, nombre, tipo, recurso_id, orden)
     SELECT 'tmp' || c.recurso_id, c.nombre, 'furgoneta', c.recurso_id, 50 FROM centros_coste c JOIN cc_categorias k ON k.id = c.categoria_id
      WHERE k.base = 'vehiculos' AND c.recurso_id IS NOT NULL AND c.activo
        AND NOT EXISTS (SELECT 1 FROM ubicaciones u WHERE u.recurso_id = c.recurso_id)`).catch(() => {});
  await query(`INSERT INTO ubicaciones (codigo, nombre, tipo, obra_id, orden)
     SELECT 'tmpo' || o.id, o.nombre, 'obra', o.id, 80 FROM obras o
      WHERE EXISTS (SELECT 1 FROM proyectos p WHERE p.obra_id = o.id AND p.estado = 'activo')
        AND NOT EXISTS (SELECT 1 FROM ubicaciones u WHERE u.obra_id = o.id)`).catch(() => {});
  await query(`UPDATE ubicaciones SET codigo = 'U-' || lpad(id::text, 4, '0') WHERE codigo LIKE 'tmp%'`);
  // las obras sin proyectos activos (y las furgonetas dadas de baja) se quitan; si aún tienen material, quedan «cerradas» para recogerlo
  const viva = `CASE u.tipo
      WHEN 'obra' THEN EXISTS (SELECT 1 FROM obras o JOIN proyectos p ON p.obra_id = o.id AND p.estado = 'activo' WHERE o.id = u.obra_id AND o.activo)
      ELSE EXISTS (SELECT 1 FROM centros_coste c WHERE c.recurso_id = u.recurso_id AND c.activo) END`;
  const conMaterial = `EXISTS (SELECT 1 FROM (${SQL_STOCK}) s WHERE s.ubicacion_id = u.id)`;
  await query(`UPDATE ubicaciones u SET activa = TRUE, cerrada = FALSE WHERE (u.obra_id IS NOT NULL OR u.recurso_id IS NOT NULL) AND ${viva} AND (NOT u.activa OR u.cerrada)`);
  await query(`UPDATE ubicaciones u SET activa = ${conMaterial}, cerrada = ${conMaterial}
     WHERE (u.obra_id IS NOT NULL OR u.recurso_id IS NOT NULL) AND NOT ${viva} AND (u.activa OR u.cerrada)`);
}

/* ---------- lo recibido de los pedidos entra solo como lote ---------- */
let desdeCache = null;
async function sincronizarEntradas() {
  if (!desdeCache) {
    const { rows } = await query(`SELECT valor FROM ajustes WHERE clave = 'inventario_desde'`);
    if (rows.length) desdeCache = rows[0].valor;
    else {
      desdeCache = new Date().toISOString();
      await query(`INSERT INTO ajustes (clave, valor) VALUES ('inventario_desde', $1) ON CONFLICT DO NOTHING`, [JSON.stringify(desdeCache)]);
    }
  }
  const { rows: nuevas } = await query(
    `SELECT e.id, e.catalogo_id, e.descripcion, e.cantidad::float, e.unidad, COALESCE(e.proveedor_id, pc.proveedor_id) AS proveedor_id, e.pedido_compra_id,
            e.num_albaran, e.precio_pedido::float, e.recibido_por
       FROM partida_escandallo e LEFT JOIN pedidos_compra pc ON pc.id = e.pedido_compra_id
      WHERE e.compra = 'recibido' AND e.recibido_en >= $1 AND e.cantidad > 0
        AND NOT EXISTS (SELECT 1 FROM lotes l WHERE l.escandallo_id = e.id) ORDER BY e.recibido_en`, [desdeCache]);
  if (nuevas.length) {
    await tx(async (c) => {
      const ub = await recepcion(c);
      for (const e of nuevas) {
        const codigo = await nuevoCodigoLote(c);
        const { rows: [l] } = await c.query(
          `INSERT INTO lotes (origen, codigo, catalogo_id, descripcion, unidad, proveedor_id, pedido_compra_id, escandallo_id, albaran, precio, creado_por)
           VALUES ('pedido',$1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
          [codigo, e.catalogo_id, e.descripcion, e.unidad, e.proveedor_id, e.pedido_compra_id, e.id, e.num_albaran, e.precio_pedido, e.recibido_por]);
        await c.query(`INSERT INTO stock_movimientos (tipo, catalogo_id, lote_id, descripcion, unidad, cantidad, hacia_id, usuario_id, nota)
           VALUES ('entrada',$1,$2,$3,$4,$5,$6,$7,'Recibido del pedido')`, [e.catalogo_id, l.id, e.descripcion, e.unidad, e.cantidad, ub, e.recibido_por]);
      }
    });
  }
  // recepción deshecha: si el lote no se ha tocado, se quita
  await query(`DELETE FROM lotes l USING partida_escandallo e WHERE e.id = l.escandallo_id AND e.compra <> 'recibido'
     AND NOT EXISTS (SELECT 1 FROM stock_movimientos m WHERE m.lote_id = l.id AND m.tipo <> 'entrada')
     AND NOT EXISTS (SELECT 1 FROM lotes h WHERE h.padre_id = l.id)`);
  // el albarán puede apuntarse después
  await query(`UPDATE lotes l SET albaran = e.num_albaran FROM partida_escandallo e WHERE e.id = l.escandallo_id AND l.albaran IS NULL AND e.num_albaran IS NOT NULL`);
}

/* ---------- comprobar lo que se usa (al escanear) ----------
   · reservado para otra OT: no (que Logística lo libere o lo cambie);
   · previsto para otra partida (lo recibido de su pedido) o un artículo que la tarea no lleva: hay que confirmarlo. */
async function comprobarUso(c, { lote, catalogoId, tareaId, confirmado }) {
  const { rows: [t] } = await c.query(`SELECT t.id, t.orden_id, o.partida_id, o.codigo FROM tareas t LEFT JOIN ordenes o ON o.id = t.orden_id WHERE t.id = $1`, [tareaId]);
  if (lote?.orden_id && lote.orden_id !== t?.orden_id) {
    const { rows: [o] } = await c.query('SELECT codigo FROM ordenes WHERE id = $1', [lote.orden_id]);
    throw fallo(409, `Este material está reservado para la OT ${o?.codigo || ''}: no es para este trabajo. Si hay que usarlo, que Logística lo libere.`);
  }
  if (confirmado) return;
  const dudas = [];
  if (lote?.escandallo_id && !lote.liberado && !lote.orden_id) {
    const { rows: [e] } = await c.query(`SELECT e.partida_id, pa.codigo, pa.nombre, pr.codigo AS proyecto FROM partida_escandallo e JOIN partidas pa ON pa.id = e.partida_id JOIN proyectos pr ON pr.id = pa.proyecto_id WHERE e.id = $1`, [lote.escandallo_id]);
    if (e && e.partida_id !== t?.partida_id) dudas.push(`Estaba previsto para ${e.proyecto} · ${e.codigo || ''} ${e.nombre}.`);
  }
  if (catalogoId) {
    const { rows: lleva } = await c.query(`SELECT 1 FROM tarea_material tm JOIN partida_escandallo e ON e.id = tm.escandallo_id WHERE tm.tarea_id = $1 AND e.catalogo_id = $2`, [tareaId, catalogoId]);
    const { rows: alguno } = await c.query('SELECT 1 FROM tarea_material WHERE tarea_id = $1 LIMIT 1', [tareaId]);
    if (!lleva.length && alguno.length) dudas.push('Tu trabajo no lleva este material.');
  }
  if (dudas.length) throw Object.assign(fallo(409, `${dudas.join(' ')} ¿Seguro que lo usas aquí?`), { datos: { confirmar: true } });
}

// para Mi día: cuánto se ha escaneado de cada material de cada tarea  →  Map('tarea:catalogo' → cantidad)
async function usadosDeTareas(ids) {
  const out = new Map();
  if (!ids.length) return out;
  const { rows } = await query(`SELECT tarea_id, catalogo_id, sum(cantidad)::float AS n FROM stock_movimientos WHERE tipo = 'consumo' AND tarea_id = ANY($1) GROUP BY 1, 2`, [ids]);
  for (const r of rows) out.set(`${r.tarea_id}:${r.catalogo_id}`, r.n);
  return out;
}

/* ---------- ajustes (⚙ Ajustes › Inventario) ----------
   al_terminar: qué pasa en Mi día al marcar «Hecho» con material sin escanear: aviso (en rojo, con escanear o marcar) | bloquear | nada */
const CFG_DEF = { al_terminar: 'aviso' };
async function cfg() {
  const { rows } = await query(`SELECT valor FROM ajustes WHERE clave = 'inventario_cfg'`);
  return { ...CFG_DEF, ...(rows[0]?.valor || {}) };
}

/* ---------- consumo al terminar la tarea ----------
   Lo asignado a una tarea (tarea_material) sale del inventario cuando la tarea queda hecha:
   1º lo reservado para esa línea de escandallo (lo recibido de su pedido), 2º lo libre del mismo artículo y unidad si no hay
   dónde equivocarse (un solo lote, o sin lote). Si hay varios lotes libres, queda «por elegir» (lo dice Logística en Inventario).
   Lo que ya se descontó a mano en esa tarea (escaneando) cuenta. Si la tarea vuelve a no estar hecha, lo automático se deshace. */
async function candidatosConsumo(c, tm) {
  const { rows } = await c.query(
    `SELECT s.lote_id, s.ubicacion_id, s.cantidad, l.codigo, l.colada, u.nombre AS ubicacion, u.recepcion, l.creado,
            ((l.escandallo_id = $3 AND NOT l.liberado) OR l.orden_id = $4) AS reservado
       FROM (${SQL_STOCK}) s JOIN ubicaciones u ON u.id = s.ubicacion_id LEFT JOIN lotes l ON l.id = s.lote_id
      WHERE s.catalogo_id = $1 AND s.unidad = $2 AND s.cantidad > 0
        AND (${LIBRE} OR (l.escandallo_id = $3 AND NOT l.liberado) OR l.orden_id = $4)
      ORDER BY 9 DESC NULLS LAST, l.creado NULLS LAST, u.recepcion, s.cantidad DESC`, [tm.catalogo_id, tm.unidad, tm.escandallo_id, tm.orden_id || 0]);
  return rows.map((r) => ({ ...r, reservado: !!r.reservado }));
}
async function consumir(c, tm, filas, falta, auto, usuarioId, nota) {
  for (const s of filas) {
    if (falta <= 0.0005) break;
    const q = Math.min(falta, s.cantidad);
    await c.query(`INSERT INTO stock_movimientos (tipo, catalogo_id, lote_id, descripcion, unidad, cantidad, desde_id, tarea_id, usuario_id, nota, auto)
       VALUES ('consumo',$1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [tm.catalogo_id, s.lote_id, tm.descripcion, tm.unidad, q, s.ubicacion_id, tm.tarea_id, usuarioId || null, nota, auto]);
    falta -= q;
  }
  return falta;
}
const SQL_TM = `SELECT tm.id, tm.tarea_id, tm.escandallo_id, tm.cantidad::float AS cantidad, e.catalogo_id, e.unidad, e.descripcion, t.hecha_por, t.orden_id,
       COALESCE((SELECT sum(m.cantidad) FROM stock_movimientos m WHERE m.tipo = 'consumo' AND m.tarea_id = tm.tarea_id AND m.catalogo_id = e.catalogo_id AND m.unidad = e.unidad), 0)::float AS usado
  FROM tarea_material tm JOIN partida_escandallo e ON e.id = tm.escandallo_id JOIN tareas t ON t.id = tm.tarea_id`;
async function sincronizarConsumos() {
  if (!desdeCache) await sincronizarEntradas();
  // lo que se descontó solo con la versión anterior, si la tarea ya no está hecha, se devuelve
  await query(`DELETE FROM stock_movimientos m USING tareas t WHERE m.auto AND m.tipo = 'consumo' AND t.id = m.tarea_id AND t.estado <> 'hecha'`);
  await query(`UPDATE tarea_material tm SET inv_estado = NULL FROM tareas t WHERE t.id = tm.tarea_id AND t.estado <> 'hecha' AND tm.inv_estado IN ('descontado', 'elegir', 'confirmar', 'no_almacen')`);
  // tarea terminada: lo usado se apunta escaneando. Lo que falta por escanear queda «por confirmar» para Logística (nada sale solo)
  const { rows } = await query(`${SQL_TM} WHERE t.estado = 'hecha' AND t.hecha_en >= $1 AND (tm.inv_estado IS NULL OR tm.inv_estado = 'op_usado') AND e.catalogo_id IS NOT NULL ORDER BY t.hecha_en, tm.id`, [desdeCache]);
  for (const tm of rows) {
    let estado = 'descontado';
    if (tm.cantidad - tm.usado > 0.0005) {
      const cand = await candidatosConsumo({ query }, tm);
      estado = cand.length || tm.inv_estado === 'op_usado' ? 'confirmar' : tm.usado > 0 ? 'descontado' : 'no_almacen';
    }
    await query('UPDATE tarea_material SET inv_estado = $2 WHERE id = $1', [tm.id, estado]);
  }
}

/* ---------- lo que sobra al terminar la OT se libera solo ----------
   Reservado para una OT cerrada o con todas sus tareas hechas, o «previsto» para una partida cuyas OTs están todas terminadas:
   lo que queda vuelve a estar libre en el almacén y se avisa a Logística. */
async function liberarSobrantes() {
  const { rows } = await query(`
    WITH st AS (SELECT lote_id, sum(cantidad)::float AS hay FROM (${SQL_STOCK}) s WHERE lote_id IS NOT NULL GROUP BY 1 HAVING sum(cantidad) > 0),
         ot_fin AS (SELECT o.id FROM ordenes o WHERE o.estado = 'cerrada'
                    OR (EXISTS (SELECT 1 FROM tareas t WHERE t.orden_id = o.id) AND NOT EXISTS (SELECT 1 FROM tareas t WHERE t.orden_id = o.id AND t.estado <> 'hecha' AND NOT t.baja_presupuesto)))
    SELECT l.id, l.codigo, l.descripcion, l.unidad, st.hay, COALESCE(o.codigo, pa.codigo) AS de, (l.orden_id IS NOT NULL) AS por_ot
      FROM lotes l JOIN st ON st.lote_id = l.id
      LEFT JOIN ordenes o ON o.id = l.orden_id
      LEFT JOIN partida_escandallo e ON e.id = l.escandallo_id LEFT JOIN partidas pa ON pa.id = e.partida_id
     WHERE (l.orden_id IN (SELECT id FROM ot_fin))
        OR (l.orden_id IS NULL AND l.escandallo_id IS NOT NULL AND NOT l.liberado AND EXISTS (SELECT 1 FROM ordenes o2 WHERE o2.partida_id = e.partida_id)
            AND NOT EXISTS (SELECT 1 FROM ordenes o2 WHERE o2.partida_id = e.partida_id AND o2.id NOT IN (SELECT id FROM ot_fin)))`);
  if (!rows.length) return;
  await query('UPDATE lotes SET orden_id = NULL, liberado = (escandallo_id IS NOT NULL) WHERE id = ANY($1)', [rows.map((r) => r.id)]);
  const N = require('./notificaciones');
  N.avisarLuego(N.conPermiso('logistica'), 'inv_sobrante', {
    titulo: `📦 Sobrante liberado (${rows.length})`,
    cuerpo: rows.slice(0, 4).map((r) => `${r.codigo}: ${+r.hay.toFixed(2)} ${r.unidad || ''} (${r.por_ot ? 'OT' : 'partida'} ${r.de || ''})`).join(' · '),
    url: '/inventario.html?vista=lotes', tag: 'inv-sobrante',
  });
}

/* ---------- precio de todo ----------
   Lote sin precio: toma el último de la lista de precios de su artículo, pasado a su unidad (precio_origen = 'lista').
   Los que siguen sin precio salen en Inventario › 💶 Sin precio (ponerlo o pedirlo a los proveedores). */
async function precioDeLista(catalogoId, unidad) {
  const h = await require('./precios').habitual({ catalogo_id: catalogoId });
  if (!h || h.precio == null) return null;
  const p = await require('./unidades').precioEn(catalogoId, h.precio, h.unidad, unidad);
  return p == null ? null : { precio: +p.toFixed(4), fecha: h.fecha, proveedor: h.proveedor, origen: h.origen };
}
async function sincronizarPrecios() {
  const { rows } = await query(`SELECT id, catalogo_id, unidad FROM lotes WHERE precio IS NULL AND catalogo_id IS NOT NULL AND (precio_origen IS NULL OR precio_origen = 'lista') LIMIT 300`);
  for (const l of rows) {
    const p = await precioDeLista(l.catalogo_id, l.unidad).catch(() => null);
    if (p && p.origen !== 'estimado') await query(`UPDATE lotes SET precio = $2, precio_origen = 'lista' WHERE id = $1 AND precio IS NULL`, [l.id, p.precio]);
  }
}
async function sinPrecio() {
  const { rows } = await query(`
    SELECT s.catalogo_id, s.unidad, max(s.descripcion) AS descripcion, sum(s.cantidad)::float AS cantidad,
           array_agg(DISTINCT l.codigo) FILTER (WHERE l.codigo IS NOT NULL) AS lotes, count(*) FILTER (WHERE s.lote_id IS NULL)::int AS sin_lote
      FROM (${SQL_STOCK}) s LEFT JOIN lotes l ON l.id = s.lote_id
     WHERE s.cantidad > 0 AND s.catalogo_id IS NOT NULL AND COALESCE(l.precio, (SELECT pl.precio FROM lotes pl WHERE pl.id = l.padre_id)) IS NULL
       AND (s.lote_id IS NOT NULL OR NOT EXISTS (SELECT 1 FROM stock_movimientos m WHERE m.tipo = 'entrada' AND m.lote_id IS NULL AND m.catalogo_id = s.catalogo_id AND m.unidad = s.unidad AND m.precio IS NOT NULL))
     GROUP BY 1, 2 ORDER BY 3`);
  const out = [];
  for (const r of rows) {
    const p = await precioDeLista(r.catalogo_id, r.unidad).catch(() => null);
    if (p && p.origen !== 'estimado' && !r.sin_lote) continue;      // los lotes lo tomarán solos
    out.push({ ...r, estimado: p && p.origen === 'estimado' ? p.precio : null, lista: p && p.origen !== 'estimado' ? p : null });
  }
  return out;
}

/* ---------- Qué vale lo que hay en el almacén ----------
   El precio de cada cosa sale, por este orden: el de SU LOTE (lo que costó de verdad) → el de su lote padre →
   el precio medio ponderado de las entradas de ese artículo (PMP, 24 meses) → la lista de precios → nada.
   El PMP es lo que faltaba: antes, un lote sin precio se valoraba al precio de HOY de la lista, que no es lo que
   costó. Se enseña siempre de dónde sale el precio, para saber de qué fiarse. */
const MESES_PMP = 24;

// Precio medio ponderado de las entradas de cada artículo+unidad (lotes y entradas sin lote)
async function preciosMedios() {
  const { rows } = await query(
    `SELECT catalogo_id, unidad, sum(importe)::float AS importe, sum(cantidad)::float AS cantidad, count(*)::int AS entradas
       FROM (
         SELECT l.catalogo_id, m.unidad, m.cantidad * l.precio AS importe, m.cantidad
           FROM stock_movimientos m JOIN lotes l ON l.id = m.lote_id
          WHERE m.tipo = 'entrada' AND l.precio IS NOT NULL AND l.catalogo_id IS NOT NULL
            AND m.creado > now() - ($1 || ' months')::interval
         UNION ALL
         SELECT m.catalogo_id, m.unidad, m.cantidad * m.precio AS importe, m.cantidad
           FROM stock_movimientos m
          WHERE m.tipo = 'entrada' AND m.lote_id IS NULL AND m.precio IS NOT NULL AND m.catalogo_id IS NOT NULL
            AND m.creado > now() - ($1 || ' months')::interval
       ) e
      GROUP BY 1, 2 HAVING sum(cantidad) > 0`, [String(MESES_PMP)]);
  const m = new Map();
  for (const r of rows) m.set(`${r.catalogo_id}|${String(r.unidad || '').toLowerCase()}`, { precio: r.importe / r.cantidad, entradas: r.entradas, cantidad: r.cantidad });
  return m;
}
const pmpDe = (m, catalogoId, unidad) => m.get(`${catalogoId}|${String(unidad || '').toLowerCase()}`) || null;

// Lo que hay en el almacén, artículo a artículo, con su precio, de dónde sale y cuánto vale
async function valoracion({ q = '', ubicacion_id = null } = {}) {
  const { rows } = await query(
    `SELECT s.catalogo_id, s.unidad, max(COALESCE(cat.nombre, s.descripcion)) AS descripcion, sum(s.cantidad)::float AS cantidad,
            max(ac.nombre) AS categoria, max(ac.icono) AS categoria_icono, min(ac.orden) AS categoria_orden,
            sum(s.cantidad * COALESCE(l.precio, pl.precio))::float AS importe_lote,
            sum(s.cantidad) FILTER (WHERE COALESCE(l.precio, pl.precio) IS NOT NULL)::float AS cant_lote,
            count(DISTINCT s.lote_id)::int AS lotes
       FROM (${SQL_STOCK}) s
       LEFT JOIN lotes l ON l.id = s.lote_id LEFT JOIN lotes pl ON pl.id = l.padre_id
       LEFT JOIN catalogo cat ON cat.id = s.catalogo_id LEFT JOIN articulo_categorias ac ON ac.id = cat.categoria_id
       LEFT JOIN ubicaciones u ON u.id = s.ubicacion_id
      WHERE s.cantidad > 0
        AND ($1::int IS NULL OR s.ubicacion_id = $1 OR u.padre_id = $1)
        AND ($2 = '' OR translate(lower(COALESCE(cat.nombre, s.descripcion)), 'áéíóúñ', 'aeioun') LIKE '%' || translate(lower($2), 'áéíóúñ', 'aeioun') || '%')
      GROUP BY 1, 2
      ORDER BY min(ac.orden) NULLS LAST, 3`, [ubicacion_id, q]);
  const pmp = await preciosMedios();
  const filas = [];
  for (const r of rows) {
    const conLote = r.cant_lote || 0;
    const resto = Math.max(0, r.cantidad - conLote);
    let precioResto = null; let deDonde = null;
    if (resto > 0.0005 && r.catalogo_id) {
      const p = pmpDe(pmp, r.catalogo_id, r.unidad);
      if (p) { precioResto = p.precio; deDonde = `media de ${p.entradas} entrada${p.entradas > 1 ? 's' : ''}`; }
      else {
        const li = await precioDeLista(r.catalogo_id, r.unidad).catch(() => null);
        if (li?.precio) { precioResto = li.precio; deDonde = li.origen === 'estimado' ? 'estimado (no hay compras)' : 'lista de precios'; }
      }
    }
    const importe = (r.importe_lote || 0) + (precioResto != null ? resto * precioResto : 0);
    const sinPrecioCant = precioResto == null ? resto : 0;
    filas.push({
      catalogo_id: r.catalogo_id, descripcion: r.descripcion, unidad: r.unidad, categoria: r.categoria, categoria_icono: r.categoria_icono,
      cantidad: r2(r.cantidad), lotes: r.lotes,
      cantidad_con_lote: r2(conLote), importe_lote: r2(r.importe_lote || 0),
      cantidad_sin_lote: r2(resto), precio_resto: precioResto == null ? null : Math.round(precioResto * 10000) / 10000, de_donde: deDonde,
      sin_precio: r2(sinPrecioCant),
      valor: r2(importe), precio_medio: r.cantidad > 0 ? Math.round((importe / r.cantidad) * 10000) / 10000 : null,
    });
  }
  const sum = (f) => r2(filas.reduce((a0, x) => a0 + f(x), 0));
  return {
    meses_pmp: MESES_PMP,
    total: sum((x) => x.valor),
    total_con_lote: sum((x) => x.importe_lote),
    articulos: filas.length,
    sin_precio: filas.filter((x) => x.sin_precio > 0).length,
    filas,
  };
}

async function consumosPorElegir() {
  const { rows } = await query(`${SQL_TM.replace('t.hecha_por,', `t.hecha_por, t.nombre AS tarea, t.numero, t.hecha_en, o.codigo AS ot, pr.codigo AS proyecto,`)
    .replace('JOIN tareas t ON t.id = tm.tarea_id', 'JOIN tareas t ON t.id = tm.tarea_id LEFT JOIN ordenes o ON o.id = t.orden_id LEFT JOIN proyectos pr ON pr.id = o.proyecto_id')}
     WHERE tm.inv_estado IN ('elegir', 'confirmar') ORDER BY t.hecha_en`);
  for (const tm of rows) tm.lotes = await candidatosConsumo({ query }, tm);
  return rows;
}

/* ---------- albaranes y facturas → inventario ----------
   Al aprobar un documento en Facturas y gastos, cada línea de material queda unida a su lote (trazabilidad: lote ↔ albarán con su PDF):
   · de un pedido de una partida: el lote que se creó al recibir lo enlaza (y toma el precio si no lo tenía);
   · imputada a «Almacén y logística» (compra para stock, sin OT): crea un lote libre en Recepción con su precio. El coste pasa a la OT al consumirlo;
   · de una compra local, si es materia prima (lleva colada): crea su lote ya consumido en la tarea de la compra (para no cortar la trazabilidad).
   Una factura de albaranes ya cargados no crea nada (lo hizo el albarán). */
async function entradasDeDocumento(c, docId, usuarioId) {
  const { rows: [doc] } = await c.query('SELECT * FROM documentos_coste WHERE id = $1', [docId]);
  if (!doc || !['albaran', 'factura', 'ticket'].includes(doc.tipo)) return 0;
  const cl = doc.compra_local_id ? (await c.query('SELECT cl.tarea_id FROM compras_locales cl WHERE cl.id = $1', [doc.compra_local_id])).rows[0] : null;
  const { rows: ls } = await c.query(
    `SELECT dl.*, dl.cantidad::float AS cant, dl.precio::float AS pre, cat.nombre AS articulo, cat.unidad AS cat_unidad, COALESCE(ac.clave, (SELECT pc.clave FROM articulo_categorias pc WHERE pc.id = ac.padre_id)) AS categoria, pl.escandallo_id,
            (SELECT bool_and(cc.codigo = 'EST-ALMACEN') FROM documento_coste_imputaciones i JOIN centros_coste cc ON cc.id = i.centro_id WHERE i.linea_id = dl.id) AS almacen
       FROM documento_coste_lineas dl LEFT JOIN catalogo cat ON cat.id = dl.catalogo_id LEFT JOIN articulo_categorias ac ON ac.id = cat.categoria_id
       LEFT JOIN pedido_compra_lineas pl ON pl.id = dl.pedido_linea_id
      WHERE dl.documento_id = $1 AND dl.catalogo_id IS NOT NULL AND NOT dl.es_portes AND NOT COALESCE(dl.no_articulo, FALSE)
        AND dl.albaran_linea_id IS NULL AND dl.albaran_doc_id IS NULL AND COALESCE(dl.cantidad, 0) > 0`, [docId]);
  let n = 0;
  for (const l of ls) {
    if ((await c.query('SELECT 1 FROM lotes WHERE doc_linea_id = $1', [l.id])).rows.length) continue;
    if (l.escandallo_id) {
      const r = await c.query(`UPDATE lotes SET doc_id = $2, doc_linea_id = $3, precio = COALESCE(precio, $4), albaran = COALESCE(albaran, $5)
          WHERE escandallo_id = $1 AND doc_linea_id IS NULL`, [l.escandallo_id, docId, l.id, l.pre, doc.numero]);
      n += r.rowCount; continue;
    }
    const materiaPrima = !l.categoria || CON_COLADA.includes(l.categoria);
    const local = cl?.tarea_id && materiaPrima;
    if (!l.almacen && !local) continue;
    const unidad = (await require('./unidades-medida').normalizar(l.unidad)) || l.cat_unidad || 'ud';
    const ub = await recepcion(c);
    const { rows: [lt] } = await c.query(
      `INSERT INTO lotes (origen, codigo, catalogo_id, descripcion, unidad, proveedor_id, albaran, precio, doc_id, doc_linea_id, creado_por)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
      [local ? 'compra_local' : 'albaran', await nuevoCodigoLote(c), l.catalogo_id, l.articulo || l.concepto, unidad, doc.proveedor_id, doc.numero, l.pre, docId, l.id, usuarioId]);
    await c.query(`INSERT INTO stock_movimientos (tipo, catalogo_id, lote_id, descripcion, unidad, cantidad, hacia_id, usuario_id, nota)
       VALUES ('entrada',$1,$2,$3,$4,$5,$6,$7,$8)`, [l.catalogo_id, lt.id, l.articulo || l.concepto, unidad, l.cant, ub, usuarioId, `${doc.tipo === 'factura' ? 'Factura' : 'Albarán'} ${doc.numero || doc.codigo}`]);
    if (local) {
      await c.query(`INSERT INTO stock_movimientos (tipo, catalogo_id, lote_id, descripcion, unidad, cantidad, desde_id, tarea_id, usuario_id, nota)
         VALUES ('consumo',$1,$2,$3,$4,$5,$6,$7,$8,'Compra local para esta tarea')`, [l.catalogo_id, lt.id, l.articulo || l.concepto, unidad, l.cant, ub, cl.tarea_id, usuarioId]);
    }
    n++;
  }
  return n;
}
// documento reabierto: se quitan los lotes que creó si nadie los ha tocado; los de un pedido solo pierden el enlace
async function deshacerDocumento(c, docId) {
  await c.query(`DELETE FROM lotes l WHERE l.doc_id = $1 AND l.origen IN ('albaran', 'compra_local')
      AND NOT EXISTS (SELECT 1 FROM stock_movimientos m WHERE m.lote_id = l.id AND NOT (m.tipo = 'entrada' OR (l.origen = 'compra_local' AND m.tipo = 'consumo')))
      AND NOT EXISTS (SELECT 1 FROM lotes h WHERE h.padre_id = l.id)`, [docId]);
  await c.query(`UPDATE lotes SET doc_id = NULL, doc_linea_id = NULL WHERE doc_id = $1 AND origen = 'pedido'`, [docId]);
}

/* ---------- coste del material de almacén consumido (Control de costes) ----------
   Lo que sale del inventario hacia una tarea, al precio de su lote, salvo lo que ya cuenta por otro camino:
   lotes del pedido de su partida (cuenta el pedido/factura) y compras locales (cuenta su documento). */
async function costeConsumos(tareaIds) {
  const out = new Map();
  if (!tareaIds.length) return out;
  const { rows } = await query(
    `SELECT m.tarea_id, m.catalogo_id, m.unidad, m.cantidad::float AS cantidad, m.lote_id,
            COALESCE(l.precio, pl.precio, CASE WHEN m.lote_id IS NULL THEN (SELECT e.precio FROM stock_movimientos e WHERE e.tipo = 'entrada' AND e.lote_id IS NULL AND e.catalogo_id = m.catalogo_id AND e.unidad = m.unidad AND e.precio IS NOT NULL ORDER BY e.creado DESC LIMIT 1) END)::float AS precio
       FROM stock_movimientos m LEFT JOIN lotes l ON l.id = m.lote_id LEFT JOIN lotes pl ON pl.id = l.padre_id
      WHERE m.tipo = 'consumo' AND m.tarea_id = ANY($1)
        AND NOT (l.escandallo_id IS NOT NULL AND NOT l.liberado AND l.escandallo_id IN (SELECT e.id FROM partida_escandallo e JOIN ordenes o ON o.partida_id = e.partida_id JOIN tareas t ON t.orden_id = o.id WHERE t.id = m.tarea_id))
        AND COALESCE(l.origen, '') NOT IN ('compra_local', 'retal')`, [tareaIds]);
  // Sin precio en el lote: antes se valoraba al precio de HOY de la lista, que no es lo que costó. Ahora va primero el
  // precio medio ponderado de las entradas de ese artículo (lo que de verdad hemos pagado por él).
  const pmp = rows.some((r) => r.precio == null) ? await preciosMedios() : new Map();
  for (const r of rows) {
    const p = r.precio
      ?? (r.catalogo_id ? pmpDe(pmp, r.catalogo_id, r.unidad)?.precio : null)
      ?? (r.catalogo_id ? (await precioDeLista(r.catalogo_id, r.unidad).catch(() => null))?.precio : null)
      ?? 0;
    out.set(r.tarea_id, (out.get(r.tarea_id) || 0) + r.cantidad * p);
  }
  return out;
}

/* ---------- reservar para una OT (todo el lote o una parte: se parte en otro lote con su etiqueta) ---------- */
async function reservar(c, id, { orden_id, cantidad, desde_id }, usuarioId) {
  const { rows: [l] } = await c.query('SELECT * FROM lotes WHERE id = $1 FOR UPDATE', [id]);
  if (!l) throw fallo(404, 'Ese lote no existe');
  const { rows: [o] } = await c.query(`SELECT o.id, o.codigo FROM ordenes o WHERE o.id = $1 AND o.estado <> 'cerrada'`, [Number(orden_id) || 0]);
  if (!o) throw fallo(400, 'Elige una OT abierta');
  const st = await stockLote(c, id);
  const total = st.reduce((a, x) => a + x.cantidad, 0);
  if (!total) throw fallo(409, 'Ese lote ya no tiene existencias');
  const cant = cantidad == null || cantidad === '' ? total : num(cantidad);
  if (!(cant > 0) || cant > total + 0.0005) throw fallo(400, `Hay ${total} ${l.unidad || ''}`);
  if (cant >= total - 0.0005) {
    await c.query('UPDATE lotes SET orden_id = $2, liberado = (escandallo_id IS NOT NULL) WHERE id = $1', [id, o.id]);
    return { lote_id: id, partido: false, ot: o.codigo };
  }
  const desde = desde_id ? st.find((s) => s.ubicacion_id === Number(desde_id)) : st.find((s) => s.cantidad >= cant) || st[0];
  if (!desde || desde.cantidad < cant - 0.0005) throw fallo(400, `En ${desde?.nombre || 'esa ubicación'} hay ${desde?.cantidad || 0}`);
  const n = (await c.query(`SELECT count(*)::int + 1 AS n FROM lotes WHERE padre_id = $1 AND origen = 'division'`, [id])).rows[0].n;
  const { rows: [h] } = await c.query(
    `INSERT INTO lotes (origen, codigo, catalogo_id, descripcion, unidad, proveedor_id, pedido_compra_id, albaran, colada, certificado_no, padre_id, precio, doc_id, doc_linea_id, orden_id, creado_por)
     SELECT 'division', $2, catalogo_id, descripcion, unidad, proveedor_id, pedido_compra_id, albaran, colada, certificado_no, id, precio, doc_id, NULL, $3, $4 FROM lotes WHERE id = $1 RETURNING id, codigo`,
    [id, `${l.codigo}-P${n}`, o.id, usuarioId]);
  const nota = `${cant} ${l.unidad || ''} de ${l.codigo} para la OT ${o.codigo}`;
  await c.query(`INSERT INTO stock_movimientos (tipo, catalogo_id, lote_id, descripcion, unidad, cantidad, desde_id, usuario_id, nota) VALUES ('reparto',$1,$2,$3,$4,$5,$6,$7,$8)`,
    [l.catalogo_id, id, l.descripcion, l.unidad, cant, desde.ubicacion_id, usuarioId, `Separado: ${nota}`]);
  await c.query(`INSERT INTO stock_movimientos (tipo, catalogo_id, lote_id, descripcion, unidad, cantidad, hacia_id, usuario_id, nota) VALUES ('reparto',$1,$2,$3,$4,$5,$6,$7,$8)`,
    [l.catalogo_id, h.id, l.descripcion, l.unidad, cant, desde.ubicacion_id, usuarioId, `Separado: ${nota}`]);
  return { lote_id: h.id, codigo: h.codigo, partido: true, ot: o.codigo };
}

/* ---------- ficha de un lote ---------- */
const SQL_LOTE = `
  SELECT l.*, l.largo::float AS largo, l.precio::float AS precio, cat.nombre AS articulo, cat.unidad AS cat_unidad, COALESCE(ac.clave, (SELECT pc.clave FROM articulo_categorias pc WHERE pc.id = ac.padre_id)) AS categoria, ac.nombre AS categoria_nombre, ac.icono AS categoria_icono,
         pv.nombre AS proveedor, pc.codigo AS pedido, pa.nombre AS partida, pa.codigo AS partida_codigo, pr.id AS proyecto_id, pr.codigo AS proyecto, pr.nombre AS proyecto_nombre,
         ro.codigo AS reservado_ot, ro.titulo AS reservado_ot_titulo, dc.codigo AS doc_codigo, dc.numero AS doc_numero, dc.tipo AS doc_tipo,
         pl.codigo AS padre_codigo, pl.colada AS padre_colada,
         (SELECT count(*)::int FROM archivos a WHERE a.ref_tipo = 'lote_cert' AND (a.ref_id = l.id OR a.ref_id = l.padre_id)) AS n_cert
    FROM lotes l LEFT JOIN catalogo cat ON cat.id = l.catalogo_id LEFT JOIN articulo_categorias ac ON ac.id = cat.categoria_id
    LEFT JOIN proveedores pv ON pv.id = l.proveedor_id LEFT JOIN pedidos_compra pc ON pc.id = l.pedido_compra_id
    ${SQL_RESERVA} LEFT JOIN documentos_coste dc ON dc.id = l.doc_id
    LEFT JOIN lotes pl ON pl.id = l.padre_id`;
const pideColada = (l) => !l.categoria || CON_COLADA.includes(l.categoria);
function pendientesDe(l, stock) {
  // un retal tiene la colada y el certificado de su lote
  if (!l.colada && l.padre_colada) l.colada = l.padre_colada;
  const p = [];
  if (pideColada(l) && !l.colada) p.push('colada');
  if (pideColada(l) && !l.n_cert && !l.certificado_no) p.push('certificado');
  if (!l.etiqueta_en) p.push('etiqueta');
  if (stock.some((s) => s.recepcion)) p.push('ubicar');
  if (stock.some((s) => s.cerrada)) p.push('recoger');
  return p;
}
async function ficha(id) {
  const { rows } = await query(`${SQL_LOTE} WHERE l.id = $1`, [id]);
  if (!rows.length) throw fallo(404, 'Ese lote no existe');
  const l = rows[0];
  const [stock, { rows: movs }, cert, { rows: hijos }] = await Promise.all([
    query(`SELECT s.ubicacion_id, s.cantidad, u.nombre, u.codigo, u.recepcion, u.cerrada, u.tipo FROM (${SQL_STOCK}) s JOIN ubicaciones u ON u.id = s.ubicacion_id
            WHERE s.lote_id = $1 ORDER BY s.cantidad DESC`, [id]).then((r) => r.rows),
    query(`SELECT m.id, m.tipo, m.cantidad::float, m.unidad, m.creado, m.nota, ud.nombre AS desde, uh.nombre AS hacia, us.nombre AS usuario,
                  t.codigo AS tarea_codigo, t.nombre AS tarea, o.codigo AS ot
             FROM stock_movimientos m LEFT JOIN ubicaciones ud ON ud.id = m.desde_id LEFT JOIN ubicaciones uh ON uh.id = m.hacia_id
             LEFT JOIN usuarios us ON us.id = m.usuario_id LEFT JOIN tareas t ON t.id = m.tarea_id LEFT JOIN ordenes o ON o.id = t.orden_id
            WHERE m.lote_id = $1 ORDER BY m.creado, m.id`, [id]),
    archivos.de('lote_cert', [id, l.padre_id].filter(Boolean)),
    query('SELECT id, codigo, largo::float, origen FROM lotes WHERE padre_id = $1 ORDER BY id', [id]),
  ]);
  l.stock = stock;
  l.total = stock.reduce((s, x) => s + x.cantidad, 0);
  l.movimientos = movs;
  l.certificados = [...(cert.get(id) || []), ...(l.padre_id ? cert.get(l.padre_id) || [] : [])];
  l.retales = hijos;
  l.pide_colada = pideColada(l);
  l.pendiente = pendientesDe(l, stock);
  return l;
}

/* ---------- etiquetas (PDF con QR vectorial) ---------- */
const FORMATOS = {
  '62x40': { w: 62, h: 40, nombre: 'Rollo 62 mm (Brother QL) · 62×40 mm' },
  '100x50': { w: 100, h: 50, nombre: 'Zebra / térmica · 100×50 mm' },
  a4: { w: 70, h: 37, cols: 3, filas: 8, nombre: 'Hoja A4 adhesiva · 3×8 (70×37 mm)' },
};
const mm = (v) => (v * 72) / 25.4;
function base() {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/+$/, '');
  return 'https://administrador.hamenorca.com';
}
function dibujarQR(doc, texto, x, y, lado) {
  const q = QR.create(texto, { errorCorrectionLevel: 'M' });
  const n = q.modules.size;
  const t = lado / n;
  doc.save().fillColor('#000');
  for (let r = 0; r < n; r++) for (let cI = 0; cI < n; cI++) if (q.modules.get(r, cI)) doc.rect(x + cI * t, y + r * t, t + 0.01, t + 0.01);
  doc.fill().restore();
}
function etiqueta(doc, e, x, y, w, h) {
  const pad = mm(2.2);
  const lado = Math.min(h - 2 * pad, w * 0.42);
  dibujarQR(doc, `${base()}/e/${e.codigo}`, x + pad, y + pad, lado);
  const tx = x + pad * 2 + lado, tw = w - lado - pad * 3;
  const grande = h > mm(45) ? 11 : 8.5;
  let yy = y + pad;
  // el nombre del artículo, hasta 3 líneas
  doc.fillColor('#000').font('Helvetica-Bold').fontSize(grande);
  const alto = Math.min(doc.heightOfString(e.titulo, { width: tw }), grande * 1.17 * 3);
  doc.text(e.titulo, tx, yy, { width: tw, height: alto + grande * 0.4, ellipsis: true });
  yy += alto + 2;
  doc.font('Helvetica').fontSize(grande * 0.68);
  for (const l of e.lineas.filter(Boolean)) { if (yy > y + h - pad - grande * 1.9) break; doc.text(l, tx, yy, { width: tw, lineBreak: false, ellipsis: true }); yy += grande * 0.82; }
  doc.font('Courier-Bold').fontSize(grande * 1.05).text(e.codigo, tx, y + h - pad - grande * 1.15, { width: tw, lineBreak: false });
}
async function datosEtiquetas({ lotes = [], ubicaciones = [] }) {
  const out = [];
  if (lotes.length) {
    const { rows } = await query(`${SQL_LOTE} WHERE l.id = ANY($1) ORDER BY l.id`, [lotes]);
    const { rows: st } = await query(`SELECT lote_id, sum(cantidad)::float AS q FROM (${SQL_STOCK}) s WHERE lote_id = ANY($1) GROUP BY 1`, [lotes]);
    const q = new Map(st.map((r) => [r.lote_id, r.q]));
    const fmt = (v) => String(Math.round((v || 0) * 1000) / 1000).replace('.', ',');
    for (const l of rows) {
      out.push({ codigo: l.codigo, titulo: l.articulo || l.descripcion, lineas: [
        l.colada || l.padre_colada ? `Colada ${l.colada || l.padre_colada}${l.n_cert ? ' · cert. 3.1' : ''}` : null,
        l.largo ? `Retal ${fmt(l.largo)} m de ${l.padre_codigo || ''}` : `${fmt(q.get(l.id) ?? 0)} ${l.unidad || ''}${l.proveedor ? ` · ${l.proveedor}` : ''}`,
        l.albaran ? `Albarán ${l.albaran} · ${new Date(l.creado).toLocaleDateString('es-ES')}` : new Date(l.creado).toLocaleDateString('es-ES'),
        l.proyecto ? `Para ${l.proyecto}` : null,
      ] });
    }
    await query('UPDATE lotes SET etiqueta_en = now() WHERE id = ANY($1) AND etiqueta_en IS NULL', [lotes]);
  }
  if (ubicaciones.length) {
    const { rows } = await query(`SELECT u.*, p.nombre AS padre FROM ubicaciones u LEFT JOIN ubicaciones p ON p.id = u.padre_id WHERE u.id = ANY($1) ORDER BY u.orden, u.id`, [ubicaciones]);
    for (const u of rows) out.push({ codigo: u.codigo, titulo: `📍 ${u.padre ? `${u.padre} · ` : ''}${u.nombre}`.replace('📍 ', ''), lineas: [TIPOS_UB[u.tipo] || '', 'Escanea para ver lo que hay o traer material aquí'] });
  }
  return out;
}
function pdfEtiquetas(items, formato, copias = 1) {
  const f = FORMATOS[formato] || FORMATOS['62x40'];
  const lista = items.flatMap((e) => Array.from({ length: copias }, () => e));
  const doc = f.cols
    ? new PDFDocument({ size: 'A4', margin: 0, autoFirstPage: false })
    : new PDFDocument({ size: [mm(f.w), mm(f.h)], margin: 0, autoFirstPage: false });
  if (f.cols) {
    const mx = (210 - f.cols * f.w) / 2, my = (297 - f.filas * f.h) / 2;
    lista.forEach((e, i) => {
      const k = i % (f.cols * f.filas);
      if (!k) doc.addPage();
      etiqueta(doc, e, mm(mx + (k % f.cols) * f.w), mm(my + Math.floor(k / f.cols) * f.h), mm(f.w), mm(f.h));
    });
  } else lista.forEach((e) => { doc.addPage(); etiqueta(doc, e, 0, 0, mm(f.w), mm(f.h)); });
  if (!lista.length) doc.addPage();
  return doc;
}

/* ---------- rutas ---------- */
function montar(app, asyncH) {
  const ver = auth.permiso('logistica', 'compras', 'escandallo', 'planificar', 'proyectos', 'mi_dia', 'costes');
  const gestionar = auth.permiso('logistica', 'compras');
  const tieneG = (u) => auth.tiene(u, 'logistica') || auth.tiene(u, 'compras');
  // se sincroniza al consultar (y cada minuto)
  let ultima = 0;
  const sync = async () => {
    if (Date.now() - ultima > 5000) { ultima = Date.now(); await sincronizarEntradas().catch((e) => console.warn('inventario', e.message)); await sincronizarUbicaciones().catch(() => {}); await sincronizarConsumos().catch((e) => console.warn('consumos', e.message)); await liberarSobrantes().catch((e) => console.warn('sobrantes', e.message)); await sincronizarPrecios().catch(() => {}); }
  };
  setInterval(() => { sincronizarEntradas().catch(() => {}); sincronizarUbicaciones().catch(() => {}); sincronizarConsumos().catch(() => {}); liberarSobrantes().catch(() => {}); sincronizarPrecios().catch(() => {}); }, 60 * 1000).unref();

  // tareas terminadas con material de varios lotes posibles: alguien dice de cuál salió (o que no salió del almacén)
  app.get('/api/inventario/consumos', ver, asyncH(async (req, res) => { await sync(); res.json(await consumosPorElegir()); }));
  app.post('/api/inventario/consumos/:id', gestionar, asyncH(async (req, res) => {
    const b = req.body || {};
    await tx(async (c) => {
      const { rows: [tm] } = await c.query(`${SQL_TM} WHERE tm.id = $1 AND tm.inv_estado IN ('elegir', 'confirmar') FOR UPDATE OF tm`, [Number(req.params.id)]);
      if (!tm) throw fallo(409, 'Ya está resuelto');
      if (b.no_almacen) return c.query(`UPDATE tarea_material SET inv_estado = 'no_almacen' WHERE id = $1`, [tm.id]);
      const cand = (await candidatosConsumo(c, tm)).filter((x) => (x.lote_id || 0) === (Number(b.lote_id) || 0));
      if (!cand.length) throw fallo(409, 'Ese lote ya no tiene existencias');
      const cant = b.cantidad == null || b.cantidad === '' ? tm.cantidad - tm.usado : num(b.cantidad);
      if (!(cant > 0)) throw fallo(400, 'Pon la cantidad');
      const total = cand.reduce((a, x) => a + x.cantidad, 0);
      if (cant > total + 0.0005) throw fallo(409, `En ${cand[0].codigo || 'ese stock'} solo hay ${total}: descuenta eso y luego el resto de otro lote`);
      await consumir(c, tm, cand, cant, false, req.usuario.id, 'Tarea terminada (lote elegido)');
      // si aún falta (salió de dos lotes), sigue por elegir
      if (tm.usado + cant >= tm.cantidad - 0.0005) await c.query(`UPDATE tarea_material SET inv_estado = 'descontado' WHERE id = $1`, [tm.id]);
    });
    res.json({ ok: true });
  }));

  // resumen: lo pendiente (para Gestionar y el menú)
  app.get('/api/inventario/resumen', ver, asyncH(async (req, res) => {
    await sync();
    const { rows: [r] } = await query(
      `SELECT (SELECT count(*)::int FROM lotes l JOIN (${SQL_STOCK}) s ON s.lote_id = l.id JOIN ubicaciones u ON u.id = s.ubicacion_id AND u.recepcion) AS por_ubicar,
              (SELECT count(*)::int FROM lotes l WHERE l.etiqueta_en IS NULL AND EXISTS (SELECT 1 FROM (${SQL_STOCK}) s WHERE s.lote_id = l.id)) AS sin_etiqueta,
              (SELECT count(DISTINCT s.lote_id)::int FROM (${SQL_STOCK}) s JOIN ubicaciones u ON u.id = s.ubicacion_id AND u.cerrada) AS en_cerradas,
              (SELECT count(*)::int FROM catalogo c WHERE c.stock_minimo IS NOT NULL
                  AND COALESCE((SELECT sum(cantidad) FROM (${SQL_STOCK}) s WHERE s.catalogo_id = c.id), 0) < c.stock_minimo) AS bajo_minimo`);
    res.json(r);
  }));

  // stock agrupado por artículo
  app.get('/api/inventario/stock', ver, asyncH(async (req, res) => {
    await sync();
    const q = String(req.query.q || '').trim();
    const ub = Number(req.query.ubicacion_id) || null;
    const { rows } = await query(
      `SELECT s.*, u.nombre AS ubicacion, u.codigo AS ubicacion_codigo, u.recepcion, u.cerrada, pu.nombre AS ubicacion_padre,
              l.codigo AS lote, COALESCE(l.colada, (SELECT p2.colada FROM lotes p2 WHERE p2.id = l.padre_id)) AS colada, l.largo::float AS largo, cat.nombre AS articulo, cat.stock_minimo::float AS minimo, cat.unidad AS cat_unidad,
              ac.nombre AS categoria, ac.icono AS categoria_icono, ac.orden AS categoria_orden,
              pr.codigo AS reservado_proyecto, pr.estado AS reservado_estado, ro.codigo AS reservado_ot
         FROM (${SQL_STOCK}) s JOIN ubicaciones u ON u.id = s.ubicacion_id LEFT JOIN ubicaciones pu ON pu.id = u.padre_id
         LEFT JOIN lotes l ON l.id = s.lote_id LEFT JOIN catalogo cat ON cat.id = s.catalogo_id LEFT JOIN articulo_categorias ac ON ac.id = cat.categoria_id
         ${SQL_RESERVA}
        WHERE ($1::int IS NULL OR s.ubicacion_id = $1 OR u.padre_id = $1)
          AND ($2 = '' OR translate(lower(COALESCE(cat.nombre, s.descripcion) || ' ' || COALESCE(l.codigo, '') || ' ' || COALESCE(l.colada, '') || ' ' || u.nombre || ' ' || COALESCE(pr.codigo, '')),
                 'áéíóúñ', 'aeioun') LIKE '%' || translate(lower($2), 'áéíóúñ', 'aeioun') || '%')
        ORDER BY ac.orden NULLS LAST, lower(COALESCE(cat.nombre, s.descripcion)), l.codigo NULLS LAST`, [ub, q]);
    // artículos con mínimo y sin nada (para verlos en «bajo mínimo»)
    const { rows: vacios } = await query(
      `SELECT c.id AS catalogo_id, c.nombre AS articulo, c.unidad AS cat_unidad, c.stock_minimo::float AS minimo, ac.nombre AS categoria, ac.icono AS categoria_icono
         FROM catalogo c LEFT JOIN articulo_categorias ac ON ac.id = c.categoria_id
        WHERE c.stock_minimo IS NOT NULL AND NOT EXISTS (SELECT 1 FROM (${SQL_STOCK}) s WHERE s.catalogo_id = c.id)`);
    const { rows: ubs } = await query(`SELECT u.id, u.codigo, u.nombre, u.tipo, u.padre_id, u.recepcion, u.cerrada, p.nombre AS padre FROM ubicaciones u LEFT JOIN ubicaciones p ON p.id = u.padre_id
       WHERE u.activa ORDER BY COALESCE(p.orden, u.orden), COALESCE(u.padre_id, u.id), u.padre_id NULLS FIRST, u.orden, u.nombre`);
    res.json({ filas: rows, vacios, ubicaciones: ubs, tipos_ub: TIPOS_UB });
  }));

  app.get('/api/inventario/lotes', ver, asyncH(async (req, res) => {
    await sync();
    const vista = req.query.vista || 'por_completar';
    const q = String(req.query.q || '').trim();
    const { rows } = await query(
      `${SQL_LOTE}
        WHERE ($1 = '' OR translate(lower(l.codigo || ' ' || COALESCE(cat.nombre, l.descripcion) || ' ' || COALESCE(l.colada, '') || ' ' || COALESCE(pv.nombre, '') || ' ' || COALESCE(pr.codigo, '') || ' ' || COALESCE(l.albaran, '')),
                 'áéíóúñ', 'aeioun') LIKE '%' || translate(lower($1), 'áéíóúñ', 'aeioun') || '%')
        ORDER BY l.creado DESC, l.id DESC LIMIT 400`, [q]);
    const ids = rows.map((l) => l.id);
    const { rows: st } = await query(`SELECT s.lote_id, s.cantidad, u.id AS ubicacion_id, u.nombre, u.recepcion, u.cerrada FROM (${SQL_STOCK}) s JOIN ubicaciones u ON u.id = s.ubicacion_id WHERE s.lote_id = ANY($1)`, [ids]);
    for (const l of rows) {
      l.stock = st.filter((s) => s.lote_id === l.id);
      l.total = l.stock.reduce((s, x) => s + x.cantidad, 0);
      l.pide_colada = pideColada(l);
      l.pendiente = pendientesDe(l, l.stock);
    }
    const filtra = { por_completar: (l) => l.total > 0 && l.pendiente.length, con_stock: (l) => l.total > 0, todos: () => true }[vista] || (() => true);
    res.json({ lotes: rows.filter(filtra) });
  }));

  app.get('/api/inventario/lotes/:id', ver, asyncH(async (req, res) => { await sync(); res.json(await ficha(Number(req.params.id))); }));

  // escanear: un código (o el enlace de la etiqueta) → lote o ubicación
  app.get('/api/inventario/codigo/:codigo', ver, asyncH(async (req, res) => {
    let c = decodeURIComponent(String(req.params.codigo)).trim();
    const m = c.match(/\/e\/([^/?#\s]+)/); if (m) c = m[1];
    c = c.toUpperCase();
    await sync();
    const { rows: l } = await query('SELECT id FROM lotes WHERE upper(codigo) = $1', [c]);
    if (l.length) return res.json({ tipo: 'lote', lote: await ficha(l[0].id) });
    const { rows: u } = await query('SELECT id FROM ubicaciones WHERE upper(codigo) = $1', [c]);
    if (u.length) return res.json({ tipo: 'ubicacion', ubicacion: await fichaUbicacion(u[0].id) });
    const { rows: pz } = await query('SELECT id FROM piezas WHERE upper(codigo) = $1', [c]).catch(() => ({ rows: [] }));
    if (pz.length) return res.json({ tipo: 'pieza', pieza: await require('./piezas').ficha(pz[0].id) });
    const { rows: al } = await query('SELECT id FROM entregas_obra WHERE upper(codigo) = $1', [c]).catch(() => ({ rows: [] }));
    if (al.length) return res.json({ tipo: 'entrega', entrega: await require('./piezas').fichaEntrega(al[0].id) });
    throw fallo(404, `No hay nada con el código ${c}`);
  }));
  async function fichaUbicacion(id) {
    const { rows: [u] } = await query('SELECT u.*, p.nombre AS padre FROM ubicaciones u LEFT JOIN ubicaciones p ON p.id = u.padre_id WHERE u.id = $1', [id]);
    if (!u) throw fallo(404, 'Esa ubicación no existe');
    const { rows } = await query(
      `SELECT s.*, l.codigo AS lote, l.colada, cat.nombre AS articulo FROM (${SQL_STOCK}) s LEFT JOIN lotes l ON l.id = s.lote_id LEFT JOIN catalogo cat ON cat.id = s.catalogo_id
        WHERE s.ubicacion_id = $1 ORDER BY lower(COALESCE(cat.nombre, s.descripcion))`, [id]);
    u.contenido = rows;
    return u;
  }
  app.get('/api/inventario/ubicaciones/:id', ver, asyncH(async (req, res) => res.json(await fichaUbicacion(Number(req.params.id)))));

  // colada, albarán, notas, certificado (archivos subidos antes con /api/archivos)
  app.put('/api/inventario/lotes/:id', gestionar, asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const b = req.body || {};
    await tx(async (c) => {
      const sets = []; const vals = [];
      const poner = (k, v) => { vals.push(v); sets.push(`${k} = $${vals.length}`); };
      if (b.colada !== undefined) poner('colada', String(b.colada || '').trim().slice(0, 60) || null);
      if (b.albaran !== undefined) poner('albaran', String(b.albaran || '').trim().slice(0, 60) || null);
      if (b.notas !== undefined) poner('notas', String(b.notas || '').trim().slice(0, 500) || null);
      if (b.certificado_no !== undefined) poner('certificado_no', !!b.certificado_no);
      if (sets.length) { vals.push(id); await c.query(`UPDATE lotes SET ${sets.join(', ')} WHERE id = $${vals.length}`, vals); }
      if (Array.isArray(b.certificado) && b.certificado.length) await archivos.enlazar(c, b.certificado, 'lote_cert', id, req.usuario.id);
    });
    res.json(await ficha(id));
  }));

  // mover un lote (todo lo que hay en una ubicación, o una cantidad) a otra ubicación
  app.post('/api/inventario/lotes/:id/mover', ver, asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const b = req.body || {};
    const hacia = Number(b.hacia_id);
    await tx(async (c) => {
      const st = await stockLote(c, id);
      if (!st.length) throw fallo(409, 'Ese lote ya no tiene existencias');
      const desde = b.desde_id ? st.find((s) => s.ubicacion_id === Number(b.desde_id)) : st.length === 1 ? st[0] : null;
      if (!desde) throw fallo(400, 'Está en varias ubicaciones: di de cuál sale');
      if (desde.ubicacion_id === hacia) return;
      const { rows: h } = await c.query('SELECT id, cerrada FROM ubicaciones WHERE id = $1 AND activa', [hacia]);
      if (!h.length) throw fallo(400, 'Elige a dónde va');
      if (h[0].cerrada) throw fallo(409, 'Esa obra está terminada: no se puede llevar material allí');
      const cant = b.cantidad == null || b.cantidad === '' ? desde.cantidad : num(b.cantidad);
      if (!(cant > 0) || cant > desde.cantidad + 0.0005) throw fallo(400, `Hay ${desde.cantidad} en ${desde.nombre}`);
      const { rows: [l] } = await c.query('SELECT catalogo_id, descripcion, unidad FROM lotes WHERE id = $1', [id]);
      await c.query(`INSERT INTO stock_movimientos (tipo, catalogo_id, lote_id, descripcion, unidad, cantidad, desde_id, hacia_id, usuario_id, nota)
         VALUES ('traspaso',$1,$2,$3,$4,$5,$6,$7,$8,$9)`, [l.catalogo_id, id, l.descripcion, l.unidad, cant, desde.ubicacion_id, hacia, req.usuario.id, b.nota || null]);
    });
    res.json(await ficha(id));
  }));

  // usar en una tarea (consumo); opcional: lo que sobra queda como retal con su propio código y etiqueta
  app.post('/api/inventario/lotes/:id/usar', ver, asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const b = req.body || {};
    const tareaId = Number(b.tarea_id);
    let retal = null;
    await tx(async (c) => {
      const { rows: t } = await c.query('SELECT t.id FROM tareas t WHERE t.id = $1', [tareaId]);
      if (!t.length) throw fallo(400, 'Elige el trabajo en el que lo usas');
      if (!tieneG(req.usuario) && !auth.tiene(req.usuario, 'planificar')) {
        const { rows: mio } = await c.query(`SELECT 1 FROM tramos x JOIN tramo_asignaciones a ON a.tramo_id = x.id WHERE x.tarea_id = $1 AND a.recurso_id = $2
           UNION SELECT 1 FROM declaraciones d WHERE d.tarea_id = $1 AND d.recurso_id = $2 LIMIT 1`, [tareaId, req.usuario.recurso_id || 0]);
        if (!mio.length) throw fallo(403, 'Ese trabajo no es tuyo');
      }
      const st = await stockLote(c, id);
      const desde = b.desde_id ? st.find((s) => s.ubicacion_id === Number(b.desde_id)) : st[0];
      if (!desde) throw fallo(409, 'Ese lote ya no tiene existencias');
      const cant = b.cantidad == null || b.cantidad === '' ? desde.cantidad : num(b.cantidad);
      if (!(cant > 0) || cant > desde.cantidad + 0.0005) throw fallo(400, `Hay ${desde.cantidad} en ${desde.nombre}`);
      const { rows: [l] } = await c.query('SELECT * FROM lotes WHERE id = $1', [id]);
      await comprobarUso(c, { lote: l, catalogoId: l.catalogo_id, tareaId, confirmado: b.confirmado });
      await c.query(`INSERT INTO stock_movimientos (tipo, catalogo_id, lote_id, descripcion, unidad, cantidad, desde_id, tarea_id, usuario_id, nota)
         VALUES ('consumo',$1,$2,$3,$4,$5,$6,$7,$8,$9)`, [l.catalogo_id, id, l.descripcion, l.unidad, cant, desde.ubicacion_id, tareaId, req.usuario.id, b.nota || null]);
      const largo = num(b.retal_m);
      if (largo > 0) {
        const codigo = `${l.codigo}-R${(await c.query('SELECT count(*)::int + 1 AS n FROM lotes WHERE padre_id = $1', [id])).rows[0].n}`;
        const ub = Number(b.retal_ubicacion_id) || desde.ubicacion_id;
        const { rows: [r] } = await c.query(
          `INSERT INTO lotes (origen, codigo, catalogo_id, descripcion, unidad, proveedor_id, pedido_compra_id, albaran, colada, certificado_no, padre_id, largo, precio, creado_por)
           VALUES ('retal',$1,$2,$3,'ud',$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id, codigo`,
          [codigo, l.catalogo_id, `${l.descripcion} · retal ${String(largo).replace('.', ',')} m`, l.proveedor_id, l.pedido_compra_id, l.albaran, l.colada, l.certificado_no, id, largo, null, req.usuario.id]);
        // el certificado del padre vale para el retal
        await c.query(`INSERT INTO stock_movimientos (tipo, catalogo_id, lote_id, descripcion, unidad, cantidad, hacia_id, tarea_id, usuario_id, nota)
           VALUES ('retal',$1,$2,$3,'ud',1,$4,$5,$6,$7)`, [l.catalogo_id, r.id, `${l.descripcion} · retal`, ub, tareaId, req.usuario.id, `Sobrante de ${l.codigo}`]);
        retal = r;
      }
    });
    res.json({ lote: await ficha(id), retal });
  }));

  // coger de un cajón o estante sin lote (tornillos…): se escanea la ubicación y se dice cuánto (en su unidad o en otra equivalente)
  app.post('/api/inventario/usar', ver, asyncH(async (req, res) => {
    const b = req.body || {};
    const tareaId = Number(b.tarea_id);
    await tx(async (c) => {
      const { rows: t } = await c.query('SELECT 1 FROM tareas WHERE id = $1', [tareaId]);
      if (!t.length) throw fallo(400, 'Elige el trabajo en el que lo usas');
      if (!tieneG(req.usuario) && !auth.tiene(req.usuario, 'planificar')) {
        const { rows: mio } = await c.query(`SELECT 1 FROM tramos x JOIN tramo_asignaciones a ON a.tramo_id = x.id WHERE x.tarea_id = $1 AND a.recurso_id = $2
           UNION SELECT 1 FROM declaraciones d WHERE d.tarea_id = $1 AND d.recurso_id = $2 LIMIT 1`, [tareaId, req.usuario.recurso_id || 0]);
        if (!mio.length) throw fallo(403, 'Ese trabajo no es tuyo');
      }
      const catId = Number(b.catalogo_id) || null; const ub = Number(b.ubicacion_id);
      const { rows: [st] } = await c.query(`SELECT s.unidad, s.cantidad, s.descripcion FROM (${SQL_STOCK}) s WHERE s.lote_id IS NULL AND s.ubicacion_id = $1
          AND s.catalogo_id IS NOT DISTINCT FROM $2 AND s.unidad = $3 AND s.cantidad > 0`, [ub, catId, b.unidad]);
      if (!st) throw fallo(409, 'Ahí ya no queda de eso');
      let cant = num(b.cantidad);
      if (b.en_unidad && b.en_unidad !== st.unidad) {
        const U = require('./unidades');
        const v = U.convertirCantidad(cant, b.en_unidad, st.unidad, (await U.deCatalogo(catId))?.factores);
        if (v == null) throw fallo(400, `No sé pasar ${b.en_unidad} a ${st.unidad} en este artículo`);
        cant = +v.toFixed(4);
      }
      if (!(cant > 0) || cant > st.cantidad + 0.0005) throw fallo(400, `Hay ${+st.cantidad.toFixed(3)} ${st.unidad}`);
      await comprobarUso(c, { catalogoId: catId, tareaId, confirmado: b.confirmado });
      await c.query(`INSERT INTO stock_movimientos (tipo, catalogo_id, descripcion, unidad, cantidad, desde_id, tarea_id, usuario_id, nota)
         VALUES ('consumo',$1,$2,$3,$4,$5,$6,$7,$8)`, [catId, st.descripcion, st.unidad, cant, ub, tareaId, req.usuario.id, b.nota || null]);
    });
    res.json({ ok: true });
  }));
  // unidades a las que se puede pasar un artículo (para coger tornillos por kg, por caja…)
  app.get('/api/inventario/unidades/:catalogo', ver, asyncH(async (req, res) => {
    const U = require('./unidades');
    const m = await U.deCatalogo(Number(req.params.catalogo));
    const de = String(req.query.de || m?.base || 'ud');
    const out = [de];
    for (const u of ['ud', 'kg', 'ml', 'm2', 'barra', 'caja', 'paquete', 'l']) if (u !== de && U.convertirCantidad(1, u, de, m?.factores) != null) out.push(u);
    res.json(out);
  }));

  // material de una tarea en Mi día: el operario dice que lo usó sin escanear (Logística elige el lote) o que no lo usó
  app.put('/api/inventario/tarea-material/:id', ver, asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const v = { usado: 'op_usado', no: 'op_no' }[req.body?.uso] ?? null;
    if (req.body?.uso !== null && !v) throw fallo(400, 'Di si lo has usado o no');
    if (!tieneG(req.usuario) && !auth.tiene(req.usuario, 'planificar')) {
      const { rows: mio } = await query(`SELECT 1 FROM tarea_material tm JOIN tramos x ON x.tarea_id = tm.tarea_id JOIN tramo_asignaciones a ON a.tramo_id = x.id WHERE tm.id = $1 AND a.recurso_id = $2 LIMIT 1`, [id, req.usuario.recurso_id || 0]);
      if (!mio.length) throw fallo(403, 'Ese trabajo no es tuyo');
    }
    await query(`UPDATE tarea_material SET inv_estado = $2 WHERE id = $1 AND (inv_estado IS NULL OR inv_estado IN ('op_usado', 'op_no'))`, [id, v]);
    res.json({ ok: true });
  }));

  // ⚙ Ajustes › Inventario
  app.get('/api/inventario/ajustes', ver, asyncH(async (req, res) => res.json(await cfg())));
  app.put('/api/inventario/ajustes', auth.permiso('logistica', 'compras', 'usuarios'), asyncH(async (req, res) => {
    const v = await cfg();
    if (['aviso', 'bloquear', 'nada'].includes(req.body?.al_terminar)) v.al_terminar = req.body.al_terminar;
    await query(`INSERT INTO ajustes (clave, valor) VALUES ('inventario_cfg', $1) ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor`, [JSON.stringify(v)]);
    res.json(v);
  }));

  // 💶 sin precio: ponerlo (a todo lo de ese artículo y unidad sin precio; también queda en la lista de precios) o pedirlo a proveedores
  app.get('/api/inventario/sin-precio', ver, asyncH(async (req, res) => res.json(await sinPrecio())));
  // Qué vale lo que hay en el almacén, artículo a artículo
  app.get('/api/inventario/valoracion', ver, asyncH(async (req, res) => {
    await sync();
    res.json(await valoracion({ q: String(req.query.q || '').trim(), ubicacion_id: Number(req.query.ubicacion_id) || null }));
  }));
  app.put('/api/inventario/precio', gestionar, asyncH(async (req, res) => {
    const b = req.body || {};
    const cat = Number(b.catalogo_id); const p = num(b.precio);
    if (!cat || !(p >= 0) || !b.unidad) throw fallo(400, 'Pon el precio');
    await tx(async (c) => {
      await c.query(`UPDATE lotes SET precio = $3, precio_origen = 'mano' WHERE catalogo_id = $1 AND unidad = $2 AND precio IS NULL`, [cat, b.unidad, p]);
      await c.query(`UPDATE stock_movimientos SET precio = $3 WHERE tipo = 'entrada' AND lote_id IS NULL AND catalogo_id = $1 AND unidad = $2 AND precio IS NULL`, [cat, b.unidad, p]);
      const { rows: [a] } = await c.query('SELECT nombre FROM catalogo WHERE id = $1', [cat]);
      await c.query(`INSERT INTO precios (catalogo_id, descripcion, desc_norm, precio, unidad, fecha, origen, via, usuario_id, nota) VALUES ($1,$2,$3,$4,$5,CURRENT_DATE,'manual','inventario',$6,'Precio puesto en el inventario')`,
        [cat, a?.nombre, require('./precios').norm(a?.nombre || ''), p, b.unidad, req.usuario.id]).catch((e) => console.warn('precio inventario', e.message));
    });
    res.json(await sinPrecio());
  }));
  app.post('/api/inventario/pedir-precio', gestionar, asyncH(async (req, res) => {
    const b = req.body || {};
    const provs = [...new Set((b.proveedor_ids || []).map(Number).filter(Number.isInteger))].slice(0, 20);
    if (!provs.length) throw fallo(400, 'Elige al menos un proveedor');
    const quiero = new Set((b.claves || []).map(String));
    const items = (await sinPrecio()).filter((x) => quiero.has(`${x.catalogo_id}|${x.unidad}`));
    if (!items.length) throw fallo(400, 'Marca algún artículo');
    const sid = await tx(async (c) => {
      const codigo = await require('./solicitudes').siguienteCodigo(c);
      const { rows: [s] } = await c.query(`INSERT INTO solicitudes_precio (codigo, notas, creado_por, motivo) VALUES ($1,$2,$3,'inventario') RETURNING id`,
        [codigo, String(b.notas || '').slice(0, 2000) || 'Precio actual del material que tenemos en el almacén (para valorarlo).', req.usuario.id]);
      for (const [i, x] of items.entries()) await c.query(`INSERT INTO solicitud_lineas (solicitud_id, catalogo_id, descripcion, cantidad, unidad, orden) VALUES ($1,$2,$3,$4,$5,$6)`,
        [s.id, x.catalogo_id, x.descripcion, +x.cantidad.toFixed(3), x.unidad, i]);
      for (const pv of provs) await c.query('INSERT INTO solicitud_proveedores (solicitud_id, proveedor_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [s.id, pv]);
      return s.id;
    });
    const envio = { enviados: [], sin_correo: [], errores: [] };
    if (b.enviar) {
      const Sol = require('./solicitudes'); const s = await Sol.solicitud(sid);
      for (const pv of s.proveedores) {
        if (!pv.email) { envio.sin_correo.push(pv.proveedor); continue; }
        try { envio.enviados.push(await Sol.enviarAProveedor(sid, pv.id, {}, req)); } catch (e) { envio.errores.push(`${pv.proveedor}: ${e.message}`); }
      }
    }
    res.status(201).json({ solicitud_id: sid, envio });
  }));

  // reservar (todo o una parte) para una OT; liberar. Logística/Compras y quien planifica (encargado), también desde el móvil
  const reservarP = auth.permiso('logistica', 'compras', 'planificar');
  app.post('/api/inventario/lotes/:id/reservar', reservarP, asyncH(async (req, res) => {
    const r = await tx((c) => reservar(c, Number(req.params.id), req.body || {}, req.usuario.id));
    res.json({ ...r, lote: await ficha(r.lote_id) });
  }));
  app.post('/api/inventario/lotes/:id/liberar', reservarP, asyncH(async (req, res) => {
    const id = Number(req.params.id);
    await query('UPDATE lotes SET orden_id = NULL, liberado = (escandallo_id IS NOT NULL) WHERE id = $1', [id]);
    res.json(await ficha(id));
  }));
  app.get('/api/inventario/ots', reservarP, asyncH(async (req, res) => {
    const q = String(req.query.q || '').trim();
    const { rows } = await query(`SELECT o.id, o.codigo, o.titulo, pr.codigo AS proyecto, pr.nombre AS proyecto_nombre FROM ordenes o LEFT JOIN proyectos pr ON pr.id = o.proyecto_id
       WHERE o.estado <> 'cerrada' AND ($1 = '' OR translate(lower(o.codigo || ' ' || o.titulo || ' ' || COALESCE(pr.codigo, '') || ' ' || COALESCE(pr.nombre, '')), 'áéíóúñ', 'aeioun') LIKE '%' || translate(lower($1), 'áéíóúñ', 'aeioun') || '%')
       ORDER BY o.codigo DESC LIMIT 20`, [q]);
    res.json(rows);
  }));

  // entrada a mano (inventario inicial, ferretería…). Con lote si es materia prima o se pide.
  app.post('/api/inventario/entrada', gestionar, asyncH(async (req, res) => {
    const b = req.body || {};
    const cant = num(b.cantidad);
    if (!(cant > 0)) throw fallo(400, 'Pon la cantidad');
    const ub = Number(b.ubicacion_id);
    let cat = null;
    if (b.catalogo_id) cat = (await query(`SELECT c.*, COALESCE(ac.clave, (SELECT pc.clave FROM articulo_categorias pc WHERE pc.id = ac.padre_id)) AS categoria FROM catalogo c LEFT JOIN articulo_categorias ac ON ac.id = c.categoria_id WHERE c.id = $1`, [Number(b.catalogo_id)])).rows[0];
    const descripcion = cat?.nombre || String(b.descripcion || '').trim();
    if (!descripcion) throw fallo(400, 'Elige el artículo');
    const unidad = await require('./unidades-medida').exigir(b.unidad || cat?.unidad);
    const conLote = b.con_lote ?? (!cat?.categoria || CON_COLADA.includes(cat.categoria));
    const r = await tx(async (c) => {
      const { rows: u } = await c.query('SELECT id FROM ubicaciones WHERE id = $1 AND activa AND NOT cerrada', [ub]);
      if (!u.length) throw fallo(400, 'Elige dónde se deja');
      let loteId = null;
      const precio = b.precio === '' || b.precio == null ? null : num(b.precio);
      if (conLote) {
        const codigo = await nuevoCodigoLote(c);
        loteId = (await c.query(`INSERT INTO lotes (origen, codigo, catalogo_id, descripcion, unidad, proveedor_id, albaran, colada, notas, creado_por, precio, precio_origen)
           VALUES ('mano',$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
          [codigo, cat?.id || null, descripcion, unidad, Number(b.proveedor_id) || null, b.albaran || null, b.colada || null, b.nota || null, req.usuario.id, precio, precio == null ? null : 'mano'])).rows[0].id;
      }
      await c.query(`INSERT INTO stock_movimientos (tipo, catalogo_id, lote_id, descripcion, unidad, cantidad, hacia_id, usuario_id, nota, precio)
         VALUES ('entrada',$1,$2,$3,$4,$5,$6,$7,$8,$9)`, [cat?.id || null, loteId, descripcion, unidad, cant, ub, req.usuario.id, b.nota || 'Entrada a mano', conLote ? null : precio]);
      return loteId;
    });
    res.status(201).json({ lote_id: r, lote: r ? await ficha(r) : null });
  }));
  // precio que propone la lista para un artículo en una unidad (Cargar stock)
  app.get('/api/inventario/precio-lista', ver, asyncH(async (req, res) => res.json(await precioDeLista(Number(req.query.catalogo_id), String(req.query.unidad || 'ud')).catch(() => null))));

  // ajuste: lo que hay de verdad en una ubicación (conteo)
  app.post('/api/inventario/ajuste', gestionar, asyncH(async (req, res) => {
    const b = req.body || {};
    const ub = Number(b.ubicacion_id);
    const real = num(b.cantidad_real);
    if (!(real >= 0)) throw fallo(400, 'Pon cuánto hay');
    const loteId = Number(b.lote_id) || null;
    const catId = Number(b.catalogo_id) || null;
    await tx(async (c) => {
      const { rows } = await c.query(`SELECT cantidad, unidad, descripcion, catalogo_id FROM (${SQL_STOCK}) s
         WHERE s.ubicacion_id = $1 AND ${loteId ? 's.lote_id = $2' : 's.lote_id IS NULL AND s.catalogo_id = $2'}`, [ub, loteId || catId]);
      const ahora = rows[0]?.cantidad || 0;
      const dif = Math.round((real - ahora) * 1000) / 1000;
      if (!dif) return;
      const ref = rows[0] || (loteId ? (await c.query('SELECT unidad, descripcion, catalogo_id FROM lotes WHERE id = $1', [loteId])).rows[0] : null);
      if (!ref) throw fallo(400, 'No hay nada de eso ahí');
      await c.query(`INSERT INTO stock_movimientos (tipo, catalogo_id, lote_id, descripcion, unidad, cantidad, desde_id, hacia_id, usuario_id, nota)
         VALUES ('ajuste',$1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [ref.catalogo_id, loteId, ref.descripcion, ref.unidad, Math.abs(dif), dif < 0 ? ub : null, dif > 0 ? ub : null, req.usuario.id, b.nota || `Conteo: ${ahora} → ${real}`]);
    });
    res.json({ ok: true });
  }));

  app.put('/api/inventario/minimo', gestionar, asyncH(async (req, res) => {
    const b = req.body || {};
    await query('UPDATE catalogo SET stock_minimo = $2 WHERE id = $1', [Number(b.catalogo_id), num(b.minimo) > 0 ? num(b.minimo) : null]);
    res.json({ ok: true });
  }));

  app.get('/api/inventario/movimientos', ver, asyncH(async (req, res) => {
    const { rows } = await query(
      `SELECT m.id, m.tipo, m.cantidad::float, m.unidad, m.creado, m.nota, COALESCE(cat.nombre, m.descripcion) AS articulo, l.codigo AS lote, l.id AS lote_id,
              ud.nombre AS desde, uh.nombre AS hacia, us.nombre AS usuario, t.codigo AS tarea_codigo, t.nombre AS tarea
         FROM stock_movimientos m LEFT JOIN catalogo cat ON cat.id = m.catalogo_id LEFT JOIN lotes l ON l.id = m.lote_id
         LEFT JOIN ubicaciones ud ON ud.id = m.desde_id LEFT JOIN ubicaciones uh ON uh.id = m.hacia_id
         LEFT JOIN usuarios us ON us.id = m.usuario_id LEFT JOIN tareas t ON t.id = m.tarea_id
        ORDER BY m.creado DESC, m.id DESC LIMIT 300`);
    res.json({ movimientos: rows, tipos: TIPOS_MOV });
  }));

  /* --- ubicaciones --- */
  app.get('/api/inventario/ubicaciones', ver, asyncH(async (req, res) => {
    await sincronizarUbicaciones();
    const { rows } = await query(
      `SELECT u.*, p.nombre AS padre, (SELECT count(*)::int FROM (${SQL_STOCK}) s WHERE s.ubicacion_id = u.id) AS n
         FROM ubicaciones u LEFT JOIN ubicaciones p ON p.id = u.padre_id
        ORDER BY u.activa DESC, COALESCE(p.orden, u.orden), COALESCE(u.padre_id, u.id), u.padre_id NULLS FIRST, u.orden, u.nombre`);
    res.json({ ubicaciones: rows, tipos: TIPOS_UB });
  }));
  app.post('/api/inventario/ubicaciones', gestionar, asyncH(async (req, res) => {
    const b = req.body || {};
    const nombre = String(b.nombre || '').trim();
    if (!nombre) throw fallo(400, 'Pon un nombre (p. ej. «A-03 Perfiles»)');
    const tipo = TIPOS_UB[b.tipo] ? b.tipo : 'zona';
    const { rows: [u] } = await query(`INSERT INTO ubicaciones (codigo, nombre, tipo, padre_id, orden) VALUES ('tmp' || random(), $1, $2, $3,
       (SELECT COALESCE(max(orden), 0) + 1 FROM ubicaciones)) RETURNING id`, [nombre.slice(0, 80), tipo, Number(b.padre_id) || null]);
    await query('UPDATE ubicaciones SET codigo = $2 WHERE id = $1', [u.id, codigoUb(u.id)]);
    res.status(201).json({ id: u.id });
  }));
  app.put('/api/inventario/ubicaciones/:id', gestionar, asyncH(async (req, res) => {
    const b = req.body || {};
    const id = Number(req.params.id);
    if (b.nombre !== undefined && !String(b.nombre).trim()) throw fallo(400, 'Pon un nombre');
    if (b.activa === false) {
      const { rows } = await query(`SELECT count(*)::int AS n FROM (${SQL_STOCK}) s WHERE s.ubicacion_id = $1`, [id]);
      if (rows[0].n) throw fallo(409, 'Tiene material: muévelo antes de quitarla');
    }
    await query(`UPDATE ubicaciones SET nombre = COALESCE($2, nombre), tipo = COALESCE($3, tipo), padre_id = CASE WHEN $5 THEN $4 ELSE padre_id END, activa = COALESCE($6, activa) WHERE id = $1`,
      [id, b.nombre ? String(b.nombre).trim().slice(0, 80) : null, TIPOS_UB[b.tipo] ? b.tipo : null, Number(b.padre_id) || null, b.padre_id !== undefined, b.activa ?? null]);
    res.json({ ok: true });
  }));

  // tareas para «usar en…» (las abiertas; el operario ve primero las suyas en el móvil)
  app.get('/api/inventario/tareas', ver, asyncH(async (req, res) => {
    const q = String(req.query.q || '').trim().slice(0, 60);
    if (q.length < 2) return res.json({ tareas: [] });
    const { rows } = await query(
      `SELECT t.id, t.codigo, t.nombre, o.codigo AS ot_codigo, o.titulo AS ot_titulo
         FROM tareas t JOIN ordenes o ON o.id = t.orden_id AND o.estado <> 'cerrada' LEFT JOIN proyectos pr ON pr.id = o.proyecto_id
        WHERE NOT t.baja_presupuesto AND (pr.id IS NULL OR pr.estado = 'activo')
          AND (t.codigo ILIKE $1 || '%' OR o.codigo ILIKE $1 || '%' OR translate(lower(t.nombre || ' ' || o.titulo || ' ' || COALESCE(pr.nombre, '')), 'áéíóúñ', 'aeioun')
               LIKE '%' || translate(lower($1), 'áéíóúñ', 'aeioun') || '%')
        ORDER BY t.codigo LIMIT 30`, [q]);
    res.json({ tareas: rows });
  }));

  // etiquetas: ?lotes=1,2&ubicaciones=3&formato=62x40|100x50|a4&copias=1
  app.get('/api/inventario/etiquetas.pdf', ver, asyncH(async (req, res) => {
    const ids = (k) => String(req.query[k] || '').split(',').map(Number).filter(Boolean).slice(0, 500);
    const items = [...await require('./piezas').datosEtiquetas(ids('piezas')), ...await datosEtiquetas({ lotes: ids('lotes'), ubicaciones: ids('ubicaciones') })];
    const copias = Math.min(Math.max(Number(req.query.copias) || 1, 1), 20);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="etiquetas.pdf"');
    const doc = pdfEtiquetas(items, req.query.formato, copias);
    doc.pipe(res); doc.end();
  }));
  app.get('/api/inventario/formatos', ver, (req, res) => res.json(Object.fromEntries(Object.entries(FORMATOS).map(([k, f]) => [k, f.nombre]))));

  // «Revisar stock» del escandallo: lo que hay en el almacén de ese artículo (libre o ya de esa línea)
  app.get('/api/inventario/de-articulos', ver, asyncH(async (req, res) => {
    const ids = String(req.query.ids || '').split(',').map(Number).filter(Boolean).slice(0, 500);
    res.json(await libres(ids));
  }));
}

// lo que hay de cada artículo sin reservar para otra partida: { catalogo_id: { cantidad, unidad, donde: [..] } }
async function libres(catIds) {
  if (!catIds.length) return {};
  const { rows } = await query(
    `SELECT s.catalogo_id, s.unidad, sum(s.cantidad)::float AS cantidad, array_agg(DISTINCT u.nombre) AS donde
       FROM (${SQL_STOCK}) s JOIN ubicaciones u ON u.id = s.ubicacion_id LEFT JOIN lotes l ON l.id = s.lote_id
      WHERE s.catalogo_id = ANY($1) AND s.cantidad > 0 AND ${LIBRE}
      GROUP BY 1, 2`, [catIds]);
  const out = {};
  for (const r of rows) (out[r.catalogo_id] ||= []).push({ cantidad: r.cantidad, unidad: r.unidad, donde: r.donde });
  return out;
}

// lotes que esperan en Recepción (para el número del menú)
async function porUbicar() {
  const { rows } = await query(`SELECT count(DISTINCT s.lote_id)::int AS n FROM (${SQL_STOCK}) s JOIN ubicaciones u ON u.id = s.ubicacion_id AND u.recepcion WHERE s.lote_id IS NOT NULL`);
  const { rows: e } = await query(`SELECT count(*)::int AS n FROM tarea_material WHERE inv_estado IN ('elegir', 'confirmar')`);
  return rows[0].n + e[0].n;
}

module.exports = { SQL_STOCK, cfg, usadosDeTareas, entradasDeDocumento, deshacerDocumento, costeConsumos, sincronizarConsumos, montar, sembrar, sincronizarEntradas, libres, porUbicar, FORMATOS, valoracion, preciosMedios };
