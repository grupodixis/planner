// ⚙ Ajustes › 🧹 Reiniciar datos: vaciar lo de las pruebas conservando los maestros (áreas, recursos, catálogo, proveedores…).
//  · Por bloques; cada bloque vacía sus tablas. Lo que en otras tablas apunta a lo borrado se arregla solo, con las claves
//    ajenas de la propia base de datos: si la columna admite vacío se deja vacía; si no, se quita esa fila (y se repite).
//  · Vista previa: todo se hace dentro de una transacción que se deshace y se cuenta lo que pasaría.
//  · Copia: antes de borrar, las tablas que cambian se copian a un esquema «respaldo_AAAAMMDD_HHMM» de la misma base de datos.
//    Se puede restaurar (mientras sea la última copia) o borrar la copia (y entonces se borran del disco los archivos de lo borrado).
//  · Solo con el permiso «usuarios», escribiendo REINICIAR. Necesita que el usuario de la base de datos sea superusuario
//    (session_replication_role, para borrar sin seguir el orden de las claves ajenas); el de Docker lo es.
const fs = require('fs');
const path = require('path');
const { query, pool } = require('./db');
const auth = require('./auth');

const fallo = (status, msg) => Object.assign(new Error(msg), { status });
const DIR = path.resolve(process.env.ARCHIVOS_DIR || path.join(__dirname, '..', 'datos-archivos'));

const BLOQUES = {
  proyectos: { nombre: 'Proyectos y planificación', def: true,
    ayuda: 'Proyectos, partidas, OTs, tareas, cuadrante, partes y horas, horas extra, escandallos, planos, piezas y entregas a obra, seguimiento de talleres, composiciones y certificaciones',
    tablas: ['proyectos', 'partidas', 'ordenes', 'tareas', 'tramos', 'tramo_asignaciones', 'tramo_cierres', 'registros', 'declaraciones', 'dias_cerrados', 'parte_revisiones', 'dias_enviados',
      'planificaciones', 'proyecto_condiciones', 'tarea_capacidades', 'tarea_dependencias', 'tarea_excedentes', 'tarea_herramienta', 'tarea_material', 'tarea_requisitos',
      'tarea_requisitos_tipo', 'llevar_check', 'equipo_check', 'horas_extra', 'importaciones', 'partida_escandallo', 'escandallo_incidencias', 'planos', 'plano_revisiones', 'paquetes', 'paquete_archivos', 'paquete_pendientes',
      'plano_vistos', 'piezas', 'pieza_eventos', 'pieza_lotes', 'entregas_obra', 'ext_novedades', 'ext_partes', 'ext_seguimientos', 'partida_presupuesto', 'composiciones',
      'certificaciones', 'certificacion_lineas'] },
  compras: { nombre: 'Compras', def: true,
    ayuda: 'Pedidos de compra, peticiones de precio y ofertas, transportes, compras locales e incidencias con proveedores',
    tablas: ['pedidos_compra', 'pedido_compra_lineas', 'pedido_eventos', 'solicitudes_precio', 'solicitud_lineas', 'solicitud_precios', 'solicitud_proveedores',
      'envios', 'envio_lineas', 'compras_locales', 'gestion_incidencias', 'gestion_incidencia_eventos'] },
  costes: { nombre: 'Facturas y gastos', def: true, ayuda: 'Albaranes, facturas, tickets y su imputación',
    tablas: ['documentos_coste', 'documento_coste_lineas', 'documento_coste_imputaciones'] },
  presupuestos: { nombre: 'Presupuestos y leads', def: true, ayuda: 'Presupuestos, sus partidas y líneas, adjuntos, correos con el cliente, aceptaciones y aprendizajes',
    tablas: ['presupuestos', 'presupuesto_capitulos', 'presupuesto_partidas', 'presupuesto_lineas', 'presupuesto_adjuntos', 'presupuesto_eventos',
      'presupuesto_aceptaciones', 'presupuesto_clausulas', 'presupuesto_aprendizajes'] },
  inventario: { nombre: 'Inventario (existencias)', def: true, ayuda: 'Lotes, movimientos y stock. Las ubicaciones se conservan',
    tablas: ['lotes', 'stock_movimientos'] },
  actividad: { nombre: 'Capturas, avisos e historial', def: true, ayuda: 'Bandeja de capturas, incidencias antiguas, historial de cambios y conversaciones y registro de la IA',
    tablas: ['capturas', 'incidencias', 'historial', 'ia_conversaciones', 'ia_mensajes', 'ia_propuestas', 'ia_registro'] },
  correo: { nombre: 'Correo entrante', def: false, ayuda: 'Correos leídos y enviados. Si se conservan, las peticiones de presupuesto se pueden volver a leer',
    tablas: ['correos', 'correo_adjuntos', 'correo_enviados'] },
  ausencias: { nombre: 'Ausencias y vacaciones', def: false, ayuda: 'Vacaciones, bajas, faltas y peticiones de vacaciones',
    tablas: ['ausencias', 'solicitudes_vacaciones'] },
};
// lo que siempre se conserva (aunque algo de lo borrado apunte a ello)
const SIEMPRE = ['Empresa y ajustes', 'Usuarios, roles, PIN y dispositivos', 'Recursos, capacidades, tipos, turnos y festivos', 'Áreas de trabajo y departamentos',
  'Catálogo, categorías y unidades', 'Lista de precios', 'Proveedores, clientes y obras', 'Tarifa, plan de cuentas y centros de coste', 'Cláusulas, Skills y plantillas', 'Ubicaciones del almacén'];
// archivos (fotos y PDF) de lo que se conserva
const ARCHIVOS_DE_MAESTROS = ['recurso', 'perfil', 'catalogo', 'proveedor', 'cliente', 'obra', 'usuario', 'ubicacion'];
// columnas con rutas de archivos en disco
const RUTAS = [['archivos', 'ruta'], ['correo_adjuntos', 'ruta'], ['correos', 'ruta'], ['documentos_coste', 'archivo_ruta'], ['plano_revisiones', 'ruta'],
  ['presupuesto_aceptaciones', 'firma_ruta'], ['presupuesto_aceptaciones', 'pdf_ruta'], ['presupuesto_adjuntos', 'ruta'], ['presupuestos', 'acept_pdf']];

const id = (t) => `"${String(t).replace(/"/g, '')}"`;
async function existentes(c) {
  const { rows } = await c.query(`SELECT tablename FROM pg_tables WHERE schemaname = 'public'`);
  return new Set(rows.map((r) => r.tablename));
}
async function clavesAjenas(c) {
  const { rows } = await c.query(`SELECT cl.relname AS hija, a.attname AS col, pl.relname AS padre, af.attname AS pcol, NOT a.attnotnull AS nula
      FROM pg_constraint k JOIN pg_class cl ON cl.oid = k.conrelid JOIN pg_class pl ON pl.oid = k.confrelid
      JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1] JOIN pg_attribute af ON af.attrelid = k.confrelid AND af.attnum = k.confkey[1]
     WHERE k.contype = 'f' AND array_length(k.conkey, 1) = 1 AND k.connamespace = 'public'::regnamespace`);
  return rows;
}
function elegir(bloques, hay) {
  const quiero = (bloques?.length ? bloques : Object.keys(BLOQUES).filter((k) => BLOQUES[k].def)).filter((k) => BLOQUES[k]);
  const tablas = new Set(quiero.flatMap((k) => BLOQUES[k].tablas).filter((t) => hay.has(t)));
  return { quiero, tablas };
}
// tablas que pueden cambiar sin estar en los bloques: las que apuntan (directa o indirectamente) a lo que se vacía
function afectadas(fks, tablas) {
  const out = new Set();
  let cambio = true;
  while (cambio) {
    cambio = false;
    for (const f of fks) if ((tablas.has(f.padre) || out.has(f.padre)) && !tablas.has(f.hija) && !out.has(f.hija)) { out.add(f.hija); cambio = true; }
  }
  out.add('archivos');
  return out;
}

async function superusuario(c) {
  const { rows: [r] } = await c.query('SELECT rolsuper FROM pg_roles WHERE rolname = current_user');
  return !!r?.rolsuper;
}

// hace el reinicio en la conexión c (dentro de una transacción). Devuelve lo que ha pasado, tabla a tabla
async function ejecutar(c, { bloques, copia }) {
  const hay = await existentes(c);
  const { quiero, tablas } = elegir(bloques, hay);
  if (!tablas.size) throw fallo(400, 'Elige qué vaciar');
  if (!(await superusuario(c))) throw fallo(500, 'El usuario de la base de datos no es superusuario: no se puede vaciar desde aquí (hay que hacerlo en el servidor)');
  const fks = await clavesAjenas(c);
  const otras = afectadas(fks, tablas);
  if (copia) {
    await c.query(`CREATE SCHEMA ${id(copia)}`);
    for (const t of [...tablas, ...otras]) if (hay.has(t)) await c.query(`CREATE TABLE ${id(copia)}.${id(t)} AS SELECT * FROM public.${id(t)}`);
    const info = JSON.stringify({ bloques: quiero, en: new Date().toISOString() }).replace(/'/g, "''");
    await c.query(`COMMENT ON SCHEMA ${id(copia)} IS '${info}'`);
  }
  await c.query('SET LOCAL session_replication_role = replica');
  const borradas = {};
  for (const t of tablas) { const r = await c.query(`DELETE FROM public.${id(t)}`); if (r.rowCount) borradas[t] = r.rowCount; }
  const arreglos = {};
  const sumar = (t, k, n) => { if (!n) return; arreglos[t] ||= {}; arreglos[t][k] = (arreglos[t][k] || 0) + n; };
  // centros de coste de los proyectos borrados: fuera (si no, quedarían sueltos)
  if (tablas.has('proyectos') && hay.has('centros_coste')) sumar('centros_coste', 'quitadas', (await c.query('DELETE FROM centros_coste WHERE proyecto_id IS NOT NULL')).rowCount);
  // archivos (fotos y PDF) de lo borrado
  if (hay.has('archivos')) {
    const keep = [...ARCHIVOS_DE_MAESTROS, ...(tablas.has('ausencias') ? [] : ['ausencia'])];
    sumar('archivos', 'quitadas', (await c.query('DELETE FROM archivos WHERE ref_tipo IS NULL OR NOT (ref_tipo = ANY($1))', [keep])).rowCount);
  }
  // lo que apunta a filas que ya no existen: vacío si se puede, si no, fuera (hasta que no quede nada)
  for (let vuelta = 0; vuelta < 12; vuelta++) {
    let n = 0;
    for (const f of fks) {
      if (tablas.has(f.hija)) continue;
      const cond = `x.${id(f.col)} IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.${id(f.padre)} p WHERE p.${id(f.pcol)} = x.${id(f.col)})`;
      const r = f.nula
        ? await c.query(`UPDATE public.${id(f.hija)} x SET ${id(f.col)} = NULL WHERE ${cond}`)
        : await c.query(`DELETE FROM public.${id(f.hija)} x WHERE ${cond}`);
      sumar(f.hija, f.nula ? 'vaciadas' : 'quitadas', r.rowCount); n += r.rowCount;
    }
    if (!n) break;
  }
  await c.query('SET LOCAL session_replication_role = DEFAULT');
  return { bloques: quiero, borradas, arreglos };
}

async function conTx(fn, deshacer) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const r = await fn(c);
    await c.query(deshacer ? 'ROLLBACK' : 'COMMIT');
    return r;
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}

async function copias() {
  const { rows } = await query(`SELECT n.nspname AS nombre, obj_description(n.oid, 'pg_namespace') AS info,
      (SELECT count(*)::int FROM pg_tables t WHERE t.schemaname = n.nspname) AS tablas
     FROM pg_namespace n WHERE n.nspname LIKE 'respaldo\\_%' ORDER BY n.nspname DESC`);
  return rows.map((r) => { let i = {}; try { i = JSON.parse(r.info || '{}'); } catch { /* */ } return { nombre: r.nombre, tablas: r.tablas, ...i }; });
}

// volver a leer las peticiones de presupuesto del correo (sin volver a mandar acuse: ver presupuestos-correo)
async function releerPeticiones() {
  const { rows } = await query(`SELECT id FROM correos WHERE tipo = 'peticion_presupuesto' OR (origen IS DISTINCT FROM 'portal' AND buzon_id IN (SELECT id FROM buzones WHERE uso = 'presupuestos')) ORDER BY fecha`);
  for (const r of rows) {
    await query(`UPDATE correos SET estado = 'nuevo', error = NULL, presupuesto_id = NULL WHERE id = $1`, [r.id]);
    await require('./correo-ia').encolar(r.id);
  }
  return rows.length;
}

function borrarArchivo(ruta, carpeta) {
  if (!ruta) return 0;
  const p = path.resolve(path.isAbsolute(ruta) ? ruta : path.join(DIR, ruta));
  const objetivo = carpeta ? path.dirname(p) : p;
  if (!objetivo.startsWith(DIR + path.sep) || objetivo === DIR) return 0;
  try { fs.rmSync(objetivo, { recursive: true, force: true }); return 1; } catch { return 0; }
}

function montar(app, asyncH) {
  const admin = auth.permiso('usuarios');
  app.get('/api/reinicio', admin, asyncH(async (req, res) => {
    const hay = await existentes({ query });
    const bloques = [];
    for (const [k, b] of Object.entries(BLOQUES)) {
      let filas = 0;
      for (const t of b.tablas.filter((x) => hay.has(x))) filas += (await query(`SELECT count(*)::int AS n FROM public.${id(t)}`)).rows[0].n;
      bloques.push({ clave: k, nombre: b.nombre, ayuda: b.ayuda, def: b.def, filas });
    }
    const { rows: [h] } = await query(`SELECT valor FROM ajustes WHERE clave = 'reinicios'`);
    res.json({ bloques, siempre: SIEMPRE, copias: await copias(), superusuario: await superusuario({ query }), historial: h?.valor || [] });
  }));
  app.post('/api/reinicio/simular', admin, asyncH(async (req, res) => {
    res.json(await conTx((c) => ejecutar(c, { bloques: req.body?.bloques }), true));
  }));
  app.post('/api/reinicio', admin, asyncH(async (req, res) => {
    const b = req.body || {};
    if (b.confirmar !== 'REINICIAR') throw fallo(400, 'Escribe REINICIAR para confirmar');
    const f = new Date(); const dos = (n) => String(n).padStart(2, '0');
    const copia = `respaldo_${f.getFullYear()}${dos(f.getMonth() + 1)}${dos(f.getDate())}_${dos(f.getHours())}${dos(f.getMinutes())}${dos(f.getSeconds())}`;
    const r = await conTx((c) => ejecutar(c, { bloques: b.bloques, copia }), false);
    const reg = { en: f.toISOString(), por: req.usuario.nombre, bloques: r.bloques, copia, filas: Object.values(r.borradas).reduce((a, n) => a + n, 0) };
    await query(`INSERT INTO ajustes (clave, valor) VALUES ('reinicios', $1) ON CONFLICT (clave) DO UPDATE SET valor = (ajustes.valor || EXCLUDED.valor)`, [JSON.stringify([reg])]);
    let releidos = 0;
    if (b.releer && r.bloques.includes('presupuestos') && !r.bloques.includes('correo')) releidos = await releerPeticiones().catch((e) => { console.warn('releer', e.message); return 0; });
    console.log(`[reinicio] ${req.usuario.nombre}: ${r.bloques.join(', ')} · copia ${copia}`);
    res.json({ ...r, copia, releidos });
  }));
  // restaurar una copia: lo que hay ahora en esas tablas se sustituye por lo de la copia
  app.post('/api/reinicio/copias/:nombre/restaurar', admin, asyncH(async (req, res) => {
    if (req.body?.confirmar !== 'RESTAURAR') throw fallo(400, 'Escribe RESTAURAR para confirmar');
    const nombre = req.params.nombre;
    const cs = await copias();
    if (!cs.some((x) => x.nombre === nombre)) throw fallo(404, 'Esa copia no existe');
    if (cs[0].nombre !== nombre) throw fallo(409, 'Solo se puede restaurar la última copia');
    const r = await conTx(async (c) => {
      if (!(await superusuario(c))) throw fallo(500, 'El usuario de la base de datos no es superusuario');
      await c.query('SET LOCAL session_replication_role = replica');
      const { rows: ts } = await c.query('SELECT tablename FROM pg_tables WHERE schemaname = $1', [nombre]);
      const hecho = {};
      for (const { tablename: t } of ts) {
        const { rows: cols } = await c.query(`SELECT a.column_name FROM information_schema.columns a JOIN information_schema.columns b ON b.column_name = a.column_name AND b.table_schema = 'public' AND b.table_name = a.table_name
           WHERE a.table_schema = $1 AND a.table_name = $2`, [nombre, t]);
        if (!cols.length) continue;
        const lista = cols.map((x) => id(x.column_name)).join(', ');
        await c.query(`DELETE FROM public.${id(t)}`);
        hecho[t] = (await c.query(`INSERT INTO public.${id(t)} (${lista}) SELECT ${lista} FROM ${id(nombre)}.${id(t)}`)).rowCount;
      }
      await c.query('SET LOCAL session_replication_role = DEFAULT');
      return hecho;
    }, false);
    console.log(`[reinicio] ${req.usuario.nombre} restauró ${nombre}`);
    res.json({ restaurado: r });
  }));
  // borrar una copia: también los archivos en disco de lo que se borró (ya no se podrá restaurar)
  app.delete('/api/reinicio/copias/:nombre', admin, asyncH(async (req, res) => {
    const nombre = req.params.nombre;
    if (!(await copias()).some((x) => x.nombre === nombre)) throw fallo(404, 'Esa copia no existe');
    let archivos = 0;
    const { rows: ts } = await query('SELECT tablename FROM pg_tables WHERE schemaname = $1', [nombre]);
    const enCopia = new Set(ts.map((x) => x.tablename));
    for (const [t, col] of RUTAS) {
      if (!enCopia.has(t)) continue;
      const { rows } = await query(`SELECT DISTINCT r.${id(col)} AS ruta FROM ${id(nombre)}.${id(t)} r WHERE r.${id(col)} IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM public.${id(t)} p WHERE p.${id(col)} = r.${id(col)})`).catch(() => ({ rows: [] }));
      for (const r of rows) archivos += borrarArchivo(r.ruta, t === 'plano_revisiones');
    }
    await query(`DROP SCHEMA ${id(nombre)} CASCADE`);
    res.json({ ok: true, archivos });
  }));
}

module.exports = { montar, BLOQUES };
