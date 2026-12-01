// ⚙ Ajustes › 🛟 Copias › ♻ Recuperar desde una copia.
//  · Se elige una copia (de Google Drive, de las que hay en el servidor o subiendo el archivo por trozos) y sus copias de
//    archivos. Se descifra y se carga en una base de datos APARTE («s360_rec_<id>»): lo de verdad no se toca hasta aplicar.
//  · Se compara tabla a tabla con lo de ahora (por clave primaria y huella de cada fila): lo que falta, lo cambiado y lo nuevo.
//  · Qué recuperar: áreas enteras y/o registros concretos (un proyecto, un cliente, una factura…) con lo que cuelga de ellos
//    (claves ajenas en cascada o que impiden borrar). Lo enlazado «suelto» (se quedó vacío al borrar) se vuelve a enlazar.
//  · Dependencias: lo que se recupera apunta a otras cosas (claves ajenas); si no están ahora, se traen también de la copia
//    (obligatorias si la columna no admite vacío; opcionales si sí: sin ellas se queda vacío). Si no están ni en la copia,
//    la fila no se puede recuperar (o se queda vacía la columna).
//  · Diferencias (fila que está ahora y en la copia, distinta): decide la persona (ahora / copia), una a una o por tabla.
//    Choques de valores únicos (un código ya usado por otra fila): esa fila se omite.
//  · Aplicar: copia de seguridad antes (si están configuradas), una transacción con session_replication_role = replica, se
//    guarda cómo deshacerlo (filas añadidas, valores anteriores) y se recuperan los archivos que falten en el disco.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { spawn } = require('child_process');
const { pipeline } = require('stream/promises');
const { Pool } = require('pg');
const express = require('express');
const { query, pool } = require('./db');
const auth = require('./auth');
const { descifrarDe } = require('./copias-cifrado');
const copias = require('./copias');
const { BLOQUES } = require('./reinicio');

const fallo = (status, msg, datos) => Object.assign(new Error(msg), { status, datos });
const DIR = path.resolve(process.env.ARCHIVOS_DIR || path.join(__dirname, '..', 'datos-archivos'));
const TRABAJO = path.join(DIR, '.recuperar');
const id = (n) => `"${String(n).replace(/"/g, '""')}"`;

// tablas que no se recuperan (sesiones, registro de las propias copias y de la API, ajustes de la instalación)
const EXCLUIR = new Set(['sesiones', 'copias_seguridad', 'recuperaciones', 'integracion_registro', 'integracion_idem', 'integracion_claves', 'enlaces_acceso', 'ajustes', 'push_suscripciones']);
const AREAS = {
  ...Object.fromEntries(Object.entries(BLOQUES).map(([k, b]) => [k, { nombre: b.nombre, ayuda: b.ayuda, tablas: b.tablas }])),
  terceros: { nombre: 'Clientes, proveedores y obras', ayuda: 'Fichas de clientes con sus contactos, proveedores y obras', tablas: ['clientes', 'cliente_contactos', 'proveedores', 'proveedor_alias', 'obras', 'transportista_almacenes'] },
  catalogo: { nombre: 'Artículos y lista de precios', ayuda: 'Catálogo de materiales y herramientas, categorías, unidades y precios', tablas: ['catalogo', 'precios', 'articulo_categorias', 'unidades_medida', 'catalogo_distintos'] },
  recursos: { nombre: 'Recursos, áreas y calendario', ayuda: 'Operarios, máquinas, subcontratas, tipos, capacidades, áreas de trabajo, turnos, festivos y ubicaciones', tablas: ['recursos', 'recurso_tipos', 'tipos_recurso', 'capacidades', 'recurso_capacidades', 'lineas', 'departamentos', 'turnos', 'festivos', 'ubicaciones'] },
  contabilidad: { nombre: 'Cuentas y centros de coste', ayuda: 'Plan de cuentas, categorías y centros de coste', tablas: ['cuentas_contables', 'cc_categorias', 'centros_coste'] },
};
// por dónde se buscan registros concretos
const RAICES = {
  proyectos: { nombre: 'Proyectos', buscar: ['codigo', 'nombre', 'cliente'] },
  presupuestos: { nombre: 'Presupuestos', buscar: ['codigo', 'titulo'] },
  clientes: { nombre: 'Clientes', buscar: ['nombre', 'nombre_comercial', 'cif'] },
  proveedores: { nombre: 'Proveedores', buscar: ['nombre', 'cif'] },
  obras: { nombre: 'Obras', buscar: ['nombre', 'direccion'] },
  pedidos_compra: { nombre: 'Pedidos de compra', buscar: ['codigo', 'referencia'] },
  documentos_coste: { nombre: 'Facturas y albaranes', buscar: ['codigo', 'numero', 'proveedor_nombre'] },
  certificaciones: { nombre: 'Certificaciones', buscar: ['codigo'] },
  catalogo: { nombre: 'Artículos', buscar: ['nombre'] },
  recursos: { nombre: 'Recursos', buscar: ['nombre', 'codigo'] },
  usuarios: { nombre: 'Usuarios', buscar: ['nombre', 'email'] },
};
// columnas con rutas de archivos en el disco (relativas a ARCHIVOS_DIR; alguna guardada con la ruta entera)
const RUTAS = {
  archivos: [['ruta', 'archivo']], correos: [['ruta', 'carpeta']], correo_adjuntos: [['ruta', 'archivo']], presupuesto_adjuntos: [['ruta', 'archivo']],
  documentos_coste: [['archivo_ruta', 'archivo']], presupuesto_aceptaciones: [['firma_ruta', 'archivo'], ['pdf_ruta', 'archivo']],
  presupuestos: [['acept_pdf', 'archivo']], plano_revisiones: [['ruta', 'carpeta_de']],
};
const relativa = (v) => {
  let s = String(v || '').replace(/\\/g, '/');
  if (s.startsWith(DIR.replace(/\\/g, '/') + '/')) s = s.slice(DIR.length + 1);
  else if (s.startsWith('/')) { const m = /\/((?:planos|correo|costes|presupuestos|\d{4}-\d{2})\/.*)$/.exec(s); s = m ? m[1] : s.slice(1); }
  return s.replace(/^\.\//, '');
};

/* ---------- esquema ---------- */
let esquema = null;
function preparar() {
  return (esquema ||= query(`CREATE TABLE IF NOT EXISTS recuperaciones (
      id SERIAL PRIMARY KEY, creado TIMESTAMPTZ NOT NULL DEFAULT now(), por TEXT, estado TEXT NOT NULL DEFAULT 'abriendo',
      fase TEXT, error TEXT, origen TEXT, copia TEXT, copia_fecha TIMESTAMPTZ, archivos JSONB NOT NULL DEFAULT '[]', bd TEXT,
      resumen JSONB, plan JSONB, deshacer JSONB, resultado JSONB, aplicada_en TIMESTAMPTZ, deshecha_en TIMESTAMPTZ, cerrada_en TIMESTAMPTZ, dir TEXT)`)
    .then(() => query('ALTER TABLE recuperaciones ADD COLUMN IF NOT EXISTS dir TEXT'))
    .catch((e) => { esquema = null; throw e; }));
}
const fase = (rid, f) => query('UPDATE recuperaciones SET fase = $2 WHERE id = $1', [rid, f]).catch(() => {});

/* ---------- base de datos aparte ---------- */
const urlDe = (nombre) => String(process.env.DATABASE_URL).replace(/^(postgres(?:ql)?:\/\/[^/]*\/)([^?]*)/, `$1${nombre}`);
const pools = new Map();
function bdCopia(nombre) {
  if (!pools.has(nombre)) pools.set(nombre, new Pool({ connectionString: urlDe(nombre), max: 3 }));
  return pools.get(nombre);
}
async function soltar(nombre) {
  const p = pools.get(nombre); pools.delete(nombre);
  if (p) await p.end().catch(() => {});
  await query(`DROP DATABASE IF EXISTS ${id(nombre)} WITH (FORCE)`).catch((e) => console.warn('[recuperar] drop:', e.message));
}
function proceso(cmd, args, opts = {}) {
  const p = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'], ...opts });
  let err = ''; p.stderr.on('data', (b) => { err += b; if (err.length > 20000) err = err.slice(-10000); });
  p.fin = new Promise((ok, mal) => { p.on('error', mal); p.on('close', (c) => (c === 0 ? ok(err) : mal(new Error(`${cmd}: ${err.trim().slice(-300) || `salió con ${c}`}`)))); });
  return p;
}

/* ---------- metadatos (tablas, claves, claves ajenas, únicos) ---------- */
async function meta(q) {
  const { rows: cols } = await q.query(`SELECT c.relname::text AS t, a.attname::text AS col, format_type(a.atttypid, a.atttypmod) AS tipo, a.attnotnull AS nn
      FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = '' ORDER BY c.relname, a.attnum`);
  const { rows: pks } = await q.query(`SELECT c.relname::text AS t, array_agg(a.attname::text ORDER BY k.ord) AS cols
      FROM pg_index i JOIN pg_class c ON c.oid = i.indrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      CROSS JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord) JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = k.attnum
     WHERE n.nspname = 'public' AND i.indisprimary GROUP BY c.relname`);
  const t = {};
  for (const c of cols) (t[c.t] ||= { cols: [], tipos: {}, nn: {} }).cols.push(c.col), t[c.t].tipos[c.col] = c.tipo, t[c.t].nn[c.col] = c.nn;
  for (const p of pks) if (t[p.t]) t[p.t].pk = p.cols;
  return t;
}
async function claves(q) {
  const { rows: fks } = await q.query(`SELECT c.conrelid::regclass::text AS t, a.attname::text AS col, c.confrelid::regclass::text AS padre, b.attname::text AS pcol,
        c.confdeltype::text AS al_borrar, a.attnotnull AS nn
      FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
      JOIN pg_attribute b ON b.attrelid = c.confrelid AND b.attnum = c.confkey[1]
     WHERE c.contype = 'f' AND array_length(c.conkey, 1) = 1 AND c.connamespace = 'public'::regnamespace`);
  const { rows: uq } = await q.query(`SELECT c.relname::text AS t, ic.relname::text AS indice, array_agg(a.attname::text ORDER BY k.ord) AS cols, pg_get_expr(i.indpred, i.indrelid) AS donde
      FROM pg_index i JOIN pg_class c ON c.oid = i.indrelid JOIN pg_class ic ON ic.oid = i.indexrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      CROSS JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord) JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = k.attnum
     WHERE n.nspname = 'public' AND i.indisunique AND NOT i.indisprimary AND i.indexprs IS NULL GROUP BY c.relname, ic.relname, i.indpred, i.indrelid`);
  return { fks: fks.map((f) => ({ ...f, t: f.t.replace(/^public\./, '').replace(/"/g, ''), padre: f.padre.replace(/^public\./, '').replace(/"/g, '') })), uq };
}

/* ---------- contexto de una recuperación abierta (en memoria; se rehace si hace falta) ---------- */
const CTX = new Map();
async function contexto(rid) {
  if (CTX.has(rid)) return CTX.get(rid);
  await preparar();
  const { rows: [r] } = await query('SELECT * FROM recuperaciones WHERE id = $1', [rid]);
  if (!r) throw fallo(404, 'No existe esa recuperación');
  if (!r.bd || !['lista', 'aplicada', 'deshecha'].includes(r.estado)) throw fallo(409, r.estado === 'abriendo' ? 'La copia aún se está abriendo' : 'Esta copia ya no está abierta');
  const cp = bdCopia(r.bd);
  const [mc, ma, k] = await Promise.all([meta(cp), meta(pool), claves(pool)]);
  const tablas = {};
  for (const [t, a] of Object.entries(ma)) {
    const c = mc[t];
    if (!c || EXCLUIR.has(t) || !a.pk || !c.pk || a.pk.join() !== c.pk.join()) continue;
    const comunes = a.cols.filter((x) => c.cols.includes(x));
    const comparar = comunes.filter((x) => x !== 'api_cambiado');
    const et = ['codigo', 'nombre', 'titulo', 'concepto', 'descripcion', 'asunto', 'que', 'email'].filter((x) => c.cols.includes(x));
    tablas[t] = { pk: a.pk, comunes, comparar, cols: a.cols, nn: a.nn, tiposCopia: c.tipos, etiqueta: et };
  }
  const ctx = { r, cp, tablas, fks: k.fks.filter((f) => tablas[f.t] && tablas[f.padre]), uq: k.uq.filter((u) => tablas[u.t]), entradas: null };
  // copias de archivos abiertas: qué archivos trae cada una
  ctx.entradas = new Map();
  for (const [i, a] of (r.archivos || []).entries()) {
    const lista = path.join(r.dir || path.join(TRABAJO, String(rid)), `lista-${i}.txt`);
    if (!fs.existsSync(lista)) continue;
    for (const e of fs.readFileSync(lista, 'utf8').split('\n')) if (e && !e.endsWith('/')) (ctx.entradas.get(e) || ctx.entradas.set(e, []).get(e)).push(i);
    a.indice = i;
  }
  CTX.set(rid, ctx);
  return ctx;
}
const kx = (T, al = '') => (T.pk.length === 1 ? `${al}${id(T.pk[0])}::text` : `jsonb_build_array(${T.pk.map((c) => `${al}${id(c)}`).join(', ')})::text`);
const hx = (T, al = '') => `md5(jsonb_build_array(${T.comparar.map((c) => `${al}${id(c)}`).join(', ')})::text)`;
const ex = (T, al = '') => (T.etiqueta.length ? `left(concat_ws(' · ', ${T.etiqueta.map((c) => `${al}${id(c)}::text`).join(', ')}), 90)` : `NULL::text`);

// huellas de unas filas (o de toda la tabla) en la copia y ahora
async function huellas(ctx, t, keys) {
  const T = ctx.tablas[t];
  const w = keys ? `WHERE ${kx(T)} = ANY($1::text[])` : '';
  const sql = `SELECT ${kx(T)} AS k, ${hx(T)} AS h FROM public.${id(t)} ${w}`;
  const [c, a] = await Promise.all([ctx.cp.query(sql, keys ? [keys] : []), query(sql, keys ? [keys] : [])]);
  return { copia: new Map(c.rows.map((x) => [x.k, x.h])), ahora: new Map(a.rows.map((x) => [x.k, x.h])) };
}

/* ---------- abrir la copia ---------- */
let abriendo = null;
async function abrir(rid, { origen, copia, archivos, clave, sid }) {
  const dir = path.join(TRABAJO, String(rid));
  fs.mkdirSync(dir, { recursive: true });
  const bd = `s360_rec_${rid}`;
  try {
    const pass = clave || await copias.claveGuardada();
    // 1) conseguir los archivos
    const traer = async (c, destino) => {
      if (origen === 'subida') {
        const p = path.join(TRABAJO, 'subidas', String(sid).replace(/[^\w-]/g, ''), path.basename(c.nombre));
        if (!fs.existsSync(p)) throw fallo(400, `No ha llegado entero «${c.nombre}»`);
        fs.renameSync(p, destino);
      } else if (c.drive_id && !fs.existsSync(path.join(copias.LOCAL, c.nombre))) {
        await fase(rid, `Bajando de Google Drive ${c.nombre}…`);
        await copias.bajarDeDrive(c.drive_id, destino);
      } else {
        const p = path.join(copias.LOCAL, path.basename(c.nombre));
        if (!fs.existsSync(p)) throw fallo(404, `La copia ${c.nombre} ya no está en el servidor ni en Drive`);
        fs.copyFileSync(p, destino);
      }
      return destino;
    };
    const desempaquetar = async (archivo, nombre, salida) => {   // .s360 → descifrado; deja .gz o texto
      if (/\.s360$/i.test(nombre)) {
        if (!pass) throw fallo(400, 'Falta la contraseña de las copias');
        await descifrarDe(archivo, fs.createWriteStream(salida), pass);
        fs.rmSync(archivo, { force: true });
        return salida;
      }
      fs.renameSync(archivo, salida); return salida;
    };
    await fase(rid, 'Preparando la copia de la base de datos…');
    const bruto = await traer(copia, path.join(dir, 'bd.bin'));
    await fase(rid, 'Descifrando la base de datos…');
    const gz = /\.gz(\.s360)?$/i.test(copia.nombre);
    const sqlArch = await desempaquetar(bruto, copia.nombre, path.join(dir, gz ? 'bd.sql.gz' : 'bd.sql'));
    // 2) cargarla en una base de datos aparte
    await fase(rid, 'Cargando la copia en una base de datos aparte…');
    await soltar(bd);
    await query(`CREATE DATABASE ${id(bd)}`);
    await query('UPDATE recuperaciones SET bd = $2, dir = $3 WHERE id = $1', [rid, bd, dir]);
    const psql = proceso('psql', ['-q', '-X', '-v', 'ON_ERROR_STOP=0', '--dbname', urlDe(bd)], { stdio: ['pipe', 'ignore', 'pipe'] });
    const entrada = fs.createReadStream(sqlArch);
    await pipeline(gz ? entrada.pipe(zlib.createGunzip()) : entrada, psql.stdin);
    const avisos = await psql.fin;
    const errores = (avisos.match(/ERROR:/g) || []).length;
    fs.rmSync(sqlArch, { force: true });
    // 3) copias de archivos: descifrarlas y ver qué traen
    const arch = [];
    for (const [i, a] of (archivos || []).entries()) {
      await fase(rid, `Abriendo la copia de archivos ${i + 1} de ${archivos.length}…`);
      const b = await traer(a, path.join(dir, `arch-${i}.bin`));
      const tgz = await desempaquetar(b, a.nombre, path.join(dir, `arch-${i}.tar.gz`));
      const t = proceso('tar', ['-tzf', tgz], { stdio: ['ignore', 'pipe', 'pipe'] });
      await pipeline(t.stdout, fs.createWriteStream(path.join(dir, `lista-${i}.txt`)));
      await t.fin;
      arch.push({ nombre: a.nombre, fecha: a.fecha || null, completa: /completa/.test(a.nombre), tgz });
    }
    await query(`UPDATE recuperaciones SET archivos = $2, estado = 'lista', fase = NULL, resultado = $3 WHERE id = $1`,
      [rid, JSON.stringify(arch), JSON.stringify({ errores_carga: errores })]);
    CTX.delete(rid);
    await fase(rid, 'Comparando con lo de ahora…');
    const resumen = await resumir(await contexto(rid));
    await query(`UPDATE recuperaciones SET resumen = $2, fase = NULL WHERE id = $1`, [rid, JSON.stringify(resumen)]);
  } catch (e) {
    console.warn('[recuperar] abrir:', e.message);
    await query(`UPDATE recuperaciones SET estado = 'error', error = $2, fase = NULL, bd = NULL, dir = NULL WHERE id = $1`, [rid, e.message.slice(0, 500)]);
    await soltar(bd);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// por área y tabla: cuántas en la copia, ahora, cuántas faltan, cambiadas y nuevas
async function resumir(ctx) {
  const areaDe = {};
  for (const [a, d] of Object.entries(AREAS)) for (const t of d.tablas) if (ctx.tablas[t]) areaDe[t] ||= a;
  const out = { tablas: {}, areas: {} };
  for (const t of Object.keys(ctx.tablas).sort()) {
    const h = await huellas(ctx, t);
    let faltan = 0, cambiadas = 0, nuevas = 0;
    for (const [k, v] of h.copia) { const a = h.ahora.get(k); if (a === undefined) faltan++; else if (a !== v) cambiadas++; }
    for (const k of h.ahora.keys()) if (!h.copia.has(k)) nuevas++;
    const area = areaDe[t] || 'otras';
    out.tablas[t] = { area, copia: h.copia.size, ahora: h.ahora.size, faltan, cambiadas, nuevas };
    const A = (out.areas[area] ||= { copia: 0, ahora: 0, faltan: 0, cambiadas: 0, nuevas: 0, tablas: [] });
    for (const x of ['copia', 'ahora', 'faltan', 'cambiadas', 'nuevas']) A[x] += out.tablas[t][x];
    A.tablas.push(t);
  }
  return out;
}

/* ---------- análisis: qué se hará ---------- */
// sel: { areas: [..], registros: [{tabla, k}], decisiones: {'t|k': 'copia'|'ahora'}, por_tabla: {t: 'copia'|'ahora'},
//        omitir: ['t|k'], borrar_nuevas: bool, archivos: bool }
async function analizar(ctx, sel = {}) {
  const T = ctx.tablas;
  const marca = (t, k) => `${t}|${k}`;
  const omitir = new Set(sel.omitir || []);
  const decis = sel.decisiones || {}; const porTabla = sel.por_tabla || {};
  const cand = new Map();   // t → Map(k → motivo)  filas de la copia que se quieren traer
  const poner = (t, k, motivo) => { const m = cand.get(t) || cand.set(t, new Map()).get(t); if (!m.has(k)) { m.set(k, motivo); return true; } return false; };
  // 1) áreas enteras
  const areas = (sel.areas || []).filter((a) => AREAS[a] || a === 'otras');
  const tablasArea = new Set();
  for (const a of areas) for (const t of Object.keys(T)) if ((a === 'otras' ? !Object.values(AREAS).some((d) => d.tablas.includes(t)) : AREAS[a].tablas.includes(t))) tablasArea.add(t);
  for (const t of tablasArea) {
    const { rows } = await ctx.cp.query(`SELECT ${kx(T[t])} AS k FROM public.${id(t)}`);
    for (const r of rows) poner(t, r.k, `área ${AREAS[ctxArea(t)]?.nombre || 'otras'}`);
  }
  // 2) registros concretos y lo que cuelga de ellos (claves ajenas en cascada o que no dejan borrar)
  const enlaces = [];   // filas sueltas (al borrar se quedaron vacías): volver a enlazarlas
  let cola = [];
  for (const r of sel.registros || []) if (T[r.tabla]) { poner(r.tabla, String(r.k), 'elegido'); cola.push([r.tabla, [String(r.k)]]); }
  const vistos = new Set();
  while (cola.length) {
    const [t, ks] = cola.shift();
    const nuevos = ks.filter((k) => !vistos.has(marca(t, k))); nuevos.forEach((k) => vistos.add(marca(t, k)));
    if (!nuevos.length) continue;
    for (const f of ctx.fks.filter((x) => x.padre === t)) {
      const P = T[t];
      // valores de la columna referida en las filas padre
      const vals = P.pk.length === 1 && P.pk[0] === f.pcol ? nuevos
        : (await ctx.cp.query(`SELECT ${id(f.pcol)}::text AS v FROM public.${id(t)} WHERE ${kx(P)} = ANY($1::text[])`, [nuevos])).rows.map((x) => x.v).filter((x) => x != null);
      if (!vals.length) continue;
      const { rows } = await ctx.cp.query(`SELECT ${kx(T[f.t])} AS k, ${id(f.col)}::text AS v FROM public.${id(f.t)} WHERE ${id(f.col)}::text = ANY($1::text[])`, [vals]);
      if (!rows.length) continue;
      if (['c', 'a', 'r'].includes(f.al_borrar)) {
        const ks2 = rows.map((x) => x.k); ks2.forEach((k) => poner(f.t, k, `de ${t}`));
        cola.push([f.t, ks2]);
      } else if (f.al_borrar === 'n') {
        // ¿está ahora la fila, con esa columna vacía? → volver a enlazar
        const { rows: ah } = await query(`SELECT ${kx(T[f.t])} AS k FROM public.${id(f.t)} WHERE ${kx(T[f.t])} = ANY($1::text[]) AND ${id(f.col)} IS NULL`, [rows.map((x) => x.k)]);
        const vacias = new Set(ah.map((x) => x.k));
        for (const x of rows) if (vacias.has(x.k)) enlaces.push({ tabla: f.t, k: x.k, col: f.col, valor: x.v, de: t, pcol: f.pcol });
      }
    }
  }
  // 3) estado de cada candidata: falta / cambiada / igual
  const insertar = new Map(); const actualizar = new Map(); const diferencias = [];
  const quitar = (m, t, k) => m.get(t)?.delete(k);
  const meter = (m, t, k, v) => (m.get(t) || m.set(t, new Map()).get(t)).set(k, v);
  for (const [t, m] of cand) {
    const ks = [...m.keys()];
    for (let i = 0; i < ks.length; i += 5000) {
      const parte = ks.slice(i, i + 5000);
      const h = await huellas(ctx, t, parte);
      for (const k of parte) {
        if (!h.copia.has(k)) continue;
        const a = h.ahora.get(k);
        if (a === undefined) meter(insertar, t, k, m.get(k));
        else if (a !== h.copia.get(k)) {
          const d = decis[marca(t, k)] || porTabla[t] || 'ahora';
          diferencias.push({ tabla: t, k, decision: d });
          if (d === 'copia') meter(actualizar, t, k, m.get(k));
        }
      }
    }
  }
  // 4) dependencias: lo que se escribe apunta a filas que ahora no están → traerlas de la copia
  const dependencias = new Map();   // 't|k' → {tabla,k,obligatoria,motivos:Set}
  const rotos = [];                 // apunta a algo que no está ni en la copia
  const vaciar = new Map();         // t → Map(k → Set(cols))  columnas que se dejarán vacías
  const fuera = new Map();          // 't|k' → motivo   (no se recupera)
  const escribir = () => [...insertar.entries(), ...actualizar.entries()];
  let pendientes = escribir().map(([t, m]) => [t, [...m.keys()]]);
  while (pendientes.length) {
    const sig = [];
    for (const [t, ks] of pendientes) {
      for (const f of ctx.fks.filter((x) => x.t === t)) {
        const { rows } = await ctx.cp.query(`SELECT ${kx(T[t])} AS k, ${id(f.col)}::text AS v FROM public.${id(t)} WHERE ${kx(T[t])} = ANY($1::text[]) AND ${id(f.col)} IS NOT NULL`, [ks]);
        if (!rows.length) continue;
        const vals = [...new Set(rows.map((x) => x.v))];
        const { rows: ya } = await query(`SELECT DISTINCT ${id(f.pcol)}::text AS v FROM public.${id(f.padre)} WHERE ${id(f.pcol)}::text = ANY($1::text[])`, [vals]);
        const hay = new Set(ya.map((x) => x.v));
        const faltan = vals.filter((v) => !hay.has(v));
        if (!faltan.length) continue;
        const P = T[f.padre];
        const { rows: enCopia } = await ctx.cp.query(`SELECT ${kx(P)} AS k, ${id(f.pcol)}::text AS v FROM public.${id(f.padre)} WHERE ${id(f.pcol)}::text = ANY($1::text[])`, [faltan]);
        const kDe = new Map(enCopia.map((x) => [x.v, x.k]));
        const nn = !!T[t].nn[f.col];
        for (const r of rows) {
          if (hay.has(r.v)) continue;
          const pk = kDe.get(r.v);
          if (pk === undefined) {   // no está ni en la copia
            rotos.push({ tabla: t, k: r.k, col: f.col, padre: f.padre, valor: r.v, obligatoria: nn });
            if (nn) fuera.set(marca(t, r.k), `apunta a ${f.padre} ${r.v}, que no está ni en la copia`);
            else (vaciar.get(t) || vaciar.set(t, new Map()).get(t)).set(r.k, (vaciar.get(t).get(r.k) || new Set()).add(f.col));
            continue;
          }
          const mk = marca(f.padre, pk);
          if (insertar.get(f.padre)?.has(pk)) continue;
          const d = dependencias.get(mk) || { tabla: f.padre, k: pk, obligatoria: false, motivos: new Set(), por: [] };
          d.obligatoria ||= nn; d.motivos.add(t); d.por.push({ tabla: t, k: r.k, col: f.col, nn });
          dependencias.set(mk, d);
          if (omitir.has(mk) && !d.obligatoria) continue;
          meter(insertar, f.padre, pk, `la necesita ${t}`);
          sig.push([f.padre, [pk]]);
        }
      }
    }
    pendientes = sig;
  }
  // dependencias opcionales que la persona quita: se dejan vacías las columnas que apuntaban a ellas
  for (const [mk, d] of dependencias) {
    if (!omitir.has(mk) || d.obligatoria) continue;
    quitar(insertar, d.tabla, d.k);
    for (const p of d.por) (vaciar.get(p.tabla) || vaciar.set(p.tabla, new Map()).get(p.tabla)).set(p.k, (vaciar.get(p.tabla).get(p.k) || new Set()).add(p.col));
  }
  // 5) choques con valores únicos (otra fila de ahora ya usa ese código)
  const choques = [];
  for (const [t, m] of insertar) {
    const P = T[t];
    for (const u of ctx.uq.filter((x) => x.t === t && x.cols.every((c) => P.comunes.includes(c)))) {
      const ks = [...m.keys()];
      const { rows } = await ctx.cp.query(`SELECT ${kx(P)} AS k, jsonb_build_array(${u.cols.map((c) => `${id(c)}::text`).join(', ')}) AS v
          FROM public.${id(t)} WHERE ${kx(P)} = ANY($1::text[]) ${u.donde ? `AND (${u.donde})` : ''} AND ${u.cols.map((c) => `${id(c)} IS NOT NULL`).join(' AND ')}`, [ks]);
      if (!rows.length) continue;
      const { rows: ya } = await query(`SELECT ${kx(P)} AS k, jsonb_build_array(${u.cols.map((c) => `${id(c)}::text`).join(', ')}) AS v, ${ex(P)} AS e
          FROM public.${id(t)} WHERE jsonb_build_array(${u.cols.map((c) => `${id(c)}::text`).join(', ')}) = ANY($1::jsonb[]) ${u.donde ? `AND (${u.donde})` : ''}`, [rows.map((x) => JSON.stringify(x.v))]);
      const usados = new Map(ya.map((x) => [JSON.stringify(x.v), x]));
      for (const r of rows) {
        const o = usados.get(JSON.stringify(r.v));
        if (o && o.k !== r.k) { choques.push({ tabla: t, k: r.k, cols: u.cols, valor: r.v, ahora_k: o.k, ahora: o.e }); fuera.set(marca(t, r.k), `${u.cols.join(', ')} = ${r.v.join(', ')} ya lo usa otra fila de ahora (${o.e || o.k})`); }
      }
    }
  }
  for (const o of omitir) if (!dependencias.has(o)) { const [t, k] = o.split('|'); if (insertar.get(t)?.has(k) || actualizar.get(t)?.has(k)) fuera.set(o, 'quitado a mano'); }
  // 6) comprobación final: toda fila que se escribe apunta a algo que existe (ahora o en lo que se recupera).
  //    Si no: fuera (columna obligatoria o fila que cuelga de esa) o se deja vacía la columna (referencia suelta).
  const vacia = (t, k, col) => (vaciar.get(t) || vaciar.set(t, new Map()).get(t)).set(k, (vaciar.get(t).get(k) || new Set()).add(col));
  let cambio = true;
  while (cambio) {
    cambio = false;
    for (const mk of fuera.keys()) { const [t, k] = mk.split('|'); if (quitar(insertar, t, k) || quitar(actualizar, t, k)) cambio = true; }
    for (const [t, m] of escribir()) {
      const ks = [...m.keys()];
      if (!ks.length) continue;
      for (const f of ctx.fks.filter((x) => x.t === t)) {
        const { rows } = await ctx.cp.query(`SELECT ${kx(T[t])} AS k, ${id(f.col)}::text AS v FROM public.${id(t)} WHERE ${kx(T[t])} = ANY($1::text[]) AND ${id(f.col)} IS NOT NULL`, [ks]);
        const pend = rows.filter((r) => !vaciar.get(t)?.get(r.k)?.has(f.col));
        if (!pend.length) continue;
        const vals = [...new Set(pend.map((x) => x.v))];
        const { rows: ya } = await query(`SELECT DISTINCT ${id(f.pcol)}::text AS v FROM public.${id(f.padre)} WHERE ${id(f.pcol)}::text = ANY($1::text[])`, [vals]);
        const hay = new Set(ya.map((x) => x.v));
        const ins = [...(insertar.get(f.padre)?.keys() || [])];
        if (ins.length) {
          const { rows: vi } = await ctx.cp.query(`SELECT DISTINCT ${id(f.pcol)}::text AS v FROM public.${id(f.padre)} WHERE ${kx(T[f.padre])} = ANY($1::text[])`, [ins]);
          vi.forEach((x) => hay.add(x.v));
        }
        for (const r of pend) {
          if (hay.has(r.v) || fuera.has(marca(t, r.k))) continue;
          if (T[t].nn[f.col] || ['c', 'a', 'r'].includes(f.al_borrar)) fuera.set(marca(t, r.k), `necesita ${f.padre} ${r.v}, que no está ni se recupera`);
          else vacia(t, r.k, f.col);
          cambio = true;
        }
      }
    }
  }
  // 7) borrar lo creado después de la copia (solo áreas, si se pide), si nada de lo que queda lo usa
  const borrar = new Map(); const noBorrar = [];
  if (sel.borrar_nuevas) {
    for (const t of tablasArea) {
      const h = await huellas(ctx, t);
      const ks = [...h.ahora.keys()].filter((k) => !h.copia.has(k));
      if (ks.length) borrar.set(t, new Set(ks));
    }
    let otra = true;
    while (otra) {
      otra = false;
      for (const [t, set] of borrar) {
        for (const f of ctx.fks.filter((x) => x.padre === t)) {
          if (!set.size) break;
          const P = T[t];
          const { rows: vs } = await query(`SELECT ${kx(P)} AS k, ${id(f.pcol)}::text AS v FROM public.${id(t)} WHERE ${kx(P)} = ANY($1::text[])`, [[...set]]);
          const kDe = new Map(vs.map((x) => [x.v, x.k]));
          const { rows } = await query(`SELECT ${kx(T[f.t])} AS k, ${id(f.col)}::text AS v FROM public.${id(f.t)} WHERE ${id(f.col)}::text = ANY($1::text[])`, [[...kDe.keys()]]);
          for (const r of rows) {
            if (borrar.get(f.t)?.has(r.k)) continue;
            const kp = kDe.get(r.v);
            if (set.delete(kp)) { noBorrar.push({ tabla: t, k: kp, motivo: `lo usa ${f.t} ${r.k}` }); otra = true; }
          }
        }
      }
    }
  }
  // 8) archivos del disco de lo que se añade
  const archivos = [];
  if (sel.archivos !== false && ctx.entradas.size) {
    const quiero = new Set(); const carpetas = [];
    for (const [t, m] of insertar) {
      for (const [col, modo] of RUTAS[t] || []) {
        if (!T[t].comunes.includes(col)) continue;
        const { rows } = await ctx.cp.query(`SELECT ${id(col)} AS v FROM public.${id(t)} WHERE ${kx(T[t])} = ANY($1::text[]) AND ${id(col)} IS NOT NULL`, [[...m.keys()]]);
        for (const r of rows) {
          const rel = relativa(r.v);
          if (modo === 'archivo') quiero.add(rel);
          else carpetas.push(`${modo === 'carpeta_de' ? path.posix.dirname(rel) : rel}/`);
        }
      }
    }
    for (const e of ctx.entradas.keys()) {
      if (!(quiero.has(e) || carpetas.some((c) => e.startsWith(c)))) continue;
      if (fs.existsSync(path.join(DIR, e))) continue;
      archivos.push(e);
    }
  }
  // etiquetas para enseñar
  const etiquetas = async (lista, q = ctx.cp) => {
    const por = new Map();
    for (const x of lista) (por.get(x.tabla) || por.set(x.tabla, []).get(x.tabla)).push(x.k);
    const m = new Map();
    for (const [t, ks] of por) {
      const { rows } = await q.query(`SELECT ${kx(T[t])} AS k, ${ex(T[t])} AS e FROM public.${id(t)} WHERE ${kx(T[t])} = ANY($1::text[])`, [ks]);
      for (const r of rows) m.set(marca(t, r.k), r.e);
    }
    return (x) => m.get(marca(x.tabla, x.k)) || `${x.tabla} ${x.k}`;
  };
  const deps = [...dependencias.values()].map((d) => ({ tabla: d.tabla, k: d.k, obligatoria: d.obligatoria, para: [...d.motivos], omitida: omitir.has(marca(d.tabla, d.k)) && !d.obligatoria }));
  const et = await etiquetas([...deps, ...diferencias.slice(0, 400), ...choques, ...[...fuera.keys()].map((mk) => { const [tabla, k] = mk.split('|'); return { tabla, k }; })]);
  const etA = await etiquetas(noBorrar, pool);
  const tablasRes = {};
  const cuenta = (m, campo) => { for (const [t, x] of m) if (x.size) (tablasRes[t] ||= { insertar: 0, actualizar: 0, borrar: 0, enlazar: 0 })[campo] = x.size; };
  cuenta(insertar, 'insertar'); cuenta(actualizar, 'actualizar'); cuenta(borrar, 'borrar');
  // solo los que apuntan a algo que estará (ahora o recuperado)
  const destino = new Map();
  for (const x of enlaces) (destino.get(`${x.de}|${x.pcol}`) || destino.set(`${x.de}|${x.pcol}`, new Set()).get(`${x.de}|${x.pcol}`)).add(x.valor);
  const estara = new Set();
  for (const [dk, vals] of destino) {
    const [t, pcol] = dk.split('|');
    const { rows: ya } = await query(`SELECT ${id(pcol)}::text AS v FROM public.${id(t)} WHERE ${id(pcol)}::text = ANY($1::text[])`, [[...vals]]);
    ya.forEach((x) => estara.add(`${dk}|${x.v}`));
    const ins = [...(insertar.get(t)?.keys() || [])];
    if (ins.length) (await ctx.cp.query(`SELECT ${id(pcol)}::text AS v FROM public.${id(t)} WHERE ${kx(T[t])} = ANY($1::text[])`, [ins])).rows.forEach((x) => estara.add(`${dk}|${x.v}`));
  }
  const enl = enlaces.filter((x) => estara.has(`${x.de}|${x.pcol}|${x.valor}`) && !fuera.has(marca(x.tabla, x.k)) && !insertar.get(x.tabla)?.has(x.k) && !borrar.get(x.tabla)?.has(x.k));
  for (const x of enl) (tablasRes[x.tabla] ||= { insertar: 0, actualizar: 0, borrar: 0, enlazar: 0 }).enlazar++;
  return {
    plan: {
      insertar: Object.fromEntries([...insertar].map(([t, m]) => [t, [...m.keys()]]).filter(([, v]) => v.length)),
      actualizar: Object.fromEntries([...actualizar].map(([t, m]) => [t, [...m.keys()]]).filter(([, v]) => v.length)),
      borrar: Object.fromEntries([...borrar].map(([t, s]) => [t, [...s]]).filter(([, v]) => v.length)),
      vaciar: Object.fromEntries([...vaciar].map(([t, m]) => [t, Object.fromEntries([...m].map(([k, s]) => [k, [...s]]))])),
      enlazar: enl, archivos,
    },
    tablas: tablasRes,
    dependencias: deps.map((d) => ({ ...d, etiqueta: et(d) })).sort((a, b) => b.obligatoria - a.obligatoria || a.tabla.localeCompare(b.tabla)),
    diferencias: { total: diferencias.length, filas: diferencias.slice(0, 400).map((d) => ({ ...d, etiqueta: et(d) })),
      por_tabla: diferencias.reduce((o, d) => { o[d.tabla] = (o[d.tabla] || 0) + 1; return o; }, {}) },
    choques: choques.map((c) => ({ ...c, etiqueta: et(c) })),
    fuera: [...fuera].map(([mk, motivo]) => { const [tabla, k] = mk.split('|'); return { tabla, k, motivo, etiqueta: et({ tabla, k }) }; }),
    rotos: rotos.slice(0, 200), no_borrar: noBorrar.map((x) => ({ ...x, etiqueta: etA(x) })),
    archivos: { n: archivos.length, ejemplo: archivos.slice(0, 20), hay_copias: ctx.entradas.size > 0 },
  };
  function ctxArea(t) { return Object.keys(AREAS).find((a) => AREAS[a].tablas.includes(t)); }
}

// qué cambia en una fila (ahora frente a la copia)
async function diferencia(ctx, t, k) {
  const T = ctx.tablas[t];
  if (!T) throw fallo(404, 'Tabla desconocida');
  const sql = `SELECT to_jsonb(x) AS f FROM public.${id(t)} x WHERE ${kx(T, 'x.')} = $1`;
  const [{ rows: [c] }, { rows: [a] }] = await Promise.all([ctx.cp.query(sql, [k]), query(sql, [k])]);
  const cambios = [];
  for (const col of T.comparar) {
    const vc = c?.f?.[col]; const va = a?.f?.[col];
    if (JSON.stringify(vc ?? null) !== JSON.stringify(va ?? null)) {
      const corto = (v) => { if (v == null) return null; const s = typeof v === 'string' ? v : JSON.stringify(v); return s.length > 300 ? `${s.slice(0, 300)}…` : s; };
      cambios.push({ col, ahora: corto(va), copia: corto(vc) });
    }
  }
  return { tabla: t, k, cambios };
}

/* ---------- aplicar y deshacer ---------- */
async function aplicar(rid, sel, por) {
  const ctx = await contexto(rid);
  const an = await analizar(ctx, sel);
  const { plan } = an;
  const T = ctx.tablas;
  const n = Object.values(plan.insertar).flat().length + Object.values(plan.actualizar).flat().length + Object.values(plan.borrar).flat().length + plan.enlazar.length;
  if (!n && !plan.archivos.length) throw fallo(400, 'No hay nada que recuperar con lo elegido');
  // copia de seguridad antes, si las copias están configuradas
  await fase(rid, 'Haciendo una copia de seguridad de lo de ahora…');
  let copiaAntes = null;
  try {
    if (await copias.claveGuardada()) { const h = await copias.hacer('manual', `${por} (antes de recuperar)`); copiaAntes = h?.find((x) => x.tipo === 'bd')?.nombre || null; }
  } catch (e) { if (!/Ya se está haciendo/.test(e.message)) throw fallo(500, `No se ha podido hacer la copia de antes: ${e.message}`); }
  await fase(rid, 'Recuperando…');
  const deshacer = { insertadas: {}, anteriores: {}, borradas: {}, enlaces: [], archivos: [] };
  const hecho = { insertadas: 0, actualizadas: 0, borradas: 0, enlazadas: 0, archivos: 0 };
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query('SET LOCAL session_replication_role = replica');
    const traer = async (t, ks) => (await ctx.cp.query(`SELECT to_jsonb(x) AS f FROM public.${id(t)} x WHERE ${kx(T[t], 'x.')} = ANY($1::text[])`, [ks])).rows.map((r) => r.f);
    const cols = (t) => T[t].comunes.filter((x) => x !== 'api_cambiado');
    const conCambio = (t) => T[t].cols.includes('api_cambiado');
    for (const [t, ks] of Object.entries(plan.insertar)) {
      for (let i = 0; i < ks.length; i += 200) {
        const filas = await traer(t, ks.slice(i, i + 200));
        const vac = plan.vaciar[t] || {};
        for (const f of filas) { const k = T[t].pk.length === 1 ? String(f[T[t].pk[0]]) : `[${T[t].pk.map((p) => JSON.stringify(f[p])).join(', ')}]`; for (const col of vac[k] || []) f[col] = null; }
        const L = cols(t).map(id).join(', ');
        const r = await c.query(`INSERT INTO public.${id(t)} (${L}) SELECT ${L} FROM jsonb_populate_recordset(NULL::public.${id(t)}, $1::jsonb)`, [JSON.stringify(filas)]);
        hecho.insertadas += r.rowCount;
      }
      deshacer.insertadas[t] = ks;
    }
    for (const [t, ks] of Object.entries(plan.actualizar)) {
      deshacer.anteriores[t] = (await c.query(`SELECT to_jsonb(x) AS f FROM public.${id(t)} x WHERE ${kx(T[t], 'x.')} = ANY($1::text[])`, [ks])).rows.map((r) => r.f);
      for (let i = 0; i < ks.length; i += 200) {
        const filas = await traer(t, ks.slice(i, i + 200));
        const set = cols(t).filter((x) => !T[t].pk.includes(x)).map((x) => `${id(x)} = r.${id(x)}`);
        if (conCambio(t)) set.push('api_cambiado = now()');
        const r = await c.query(`UPDATE public.${id(t)} x SET ${set.join(', ')} FROM jsonb_populate_recordset(NULL::public.${id(t)}, $1::jsonb) r WHERE ${kx(T[t], 'x.')} = ${kx(T[t], 'r.')}`, [JSON.stringify(filas)]);
        hecho.actualizadas += r.rowCount;
      }
    }
    for (const e of plan.enlazar) {
      const { rows: [a] } = await c.query(`UPDATE public.${id(e.tabla)} x SET ${id(e.col)} = $2${conCambio(e.tabla) ? ', api_cambiado = now()' : ''} WHERE ${kx(T[e.tabla], 'x.')} = $1 AND ${id(e.col)} IS NULL RETURNING 1 AS ok`, [e.k, e.valor]);
      if (a) { deshacer.enlaces.push(e); hecho.enlazadas++; }
    }
    for (const [t, ks] of Object.entries(plan.borrar)) {
      deshacer.borradas[t] = (await c.query(`SELECT to_jsonb(x) AS f FROM public.${id(t)} x WHERE ${kx(T[t], 'x.')} = ANY($1::text[])`, [ks])).rows.map((r) => r.f);
      hecho.borradas += (await c.query(`DELETE FROM public.${id(t)} x WHERE ${kx(T[t], 'x.')} = ANY($1::text[])`, [ks])).rowCount;
    }
    await secuencias(c, [...Object.keys(plan.insertar)]);
    await c.query('COMMIT');
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw fallo(500, `No se ha podido recuperar (no ha cambiado nada): ${e.message}`);
  } finally { c.release(); }
  // archivos: de la copia más nueva a la más antigua, sin pisar lo que ya hay
  if (plan.archivos.length) {
    await fase(rid, `Recuperando ${plan.archivos.length} archivos…`);
    const arch = (ctx.r.archivos || []).map((a, i) => ({ ...a, i })).sort((a, b) => (b.completa ? -1 : 0) - (a.completa ? -1 : 0) || String(b.nombre).localeCompare(String(a.nombre)));
    const lista = path.join(ctx.r.dir || path.join(TRABAJO, String(rid)), 'extraer.txt');
    for (const a of arch) {
      const suyos = plan.archivos.filter((e) => ctx.entradas.get(e)?.includes(a.i) && !fs.existsSync(path.join(DIR, e)));
      if (!suyos.length) continue;
      fs.writeFileSync(lista, suyos.join('\n'));
      const p = proceso('tar', ['-xzf', a.tgz, '-C', DIR, '--skip-old-files', '-T', lista], { stdio: ['ignore', 'ignore', 'pipe'] });
      await p.fin.catch((e) => console.warn('[recuperar] tar:', e.message));
      for (const e of suyos) if (fs.existsSync(path.join(DIR, e))) { deshacer.archivos.push(e); hecho.archivos++; }
    }
  }
  await query(`UPDATE recuperaciones SET estado = 'aplicada', aplicada_en = now(), fase = NULL, plan = $2, deshacer = $3, resultado = $4 WHERE id = $1`,
    [rid, JSON.stringify({ sel, tablas: an.tablas }), JSON.stringify(deshacer), JSON.stringify({ ...hecho, copia_antes: copiaAntes, por })]);
  CTX.delete(rid);
  resumir(await contexto(rid)).then((x) => query('UPDATE recuperaciones SET resumen = $2 WHERE id = $1', [rid, JSON.stringify(x)])).catch(() => {});
  return { ...hecho, copia_antes: copiaAntes };
}
async function secuencias(c, tablas) {
  for (const t of tablas) {
    const { rows } = await c.query(`SELECT a.attname AS col, pg_get_serial_sequence($1, a.attname) AS s FROM pg_attribute a
        WHERE a.attrelid = $1::regclass AND a.attnum > 0 AND NOT a.attisdropped AND pg_get_serial_sequence($1, a.attname) IS NOT NULL`, [`public.${id(t)}`]);
    for (const r of rows) await c.query(`SELECT setval($1, GREATEST((SELECT COALESCE(max(${id(r.col)}), 0) FROM public.${id(t)}), (SELECT last_value FROM ${r.s})))`, [r.s]);
  }
}
async function deshacerla(rid) {
  const { rows: [r] } = await query('SELECT * FROM recuperaciones WHERE id = $1', [rid]);
  if (!r || r.estado !== 'aplicada') throw fallo(409, 'Esta recuperación no está aplicada');
  const { rows: [despues] } = await query(`SELECT id FROM recuperaciones WHERE estado = 'aplicada' AND id > $1`, [rid]);
  if (despues) throw fallo(409, 'Hay otra recuperación aplicada después: deshaz primero esa');
  const ctx = await contexto(rid).catch(() => null);
  const pkDe = async (t) => ctx?.tablas[t]?.pk || (await meta(pool))[t].pk;
  const d = r.deshacer || {};
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query('SET LOCAL session_replication_role = replica');
    for (const [t, ks] of Object.entries(d.insertadas || {})) {
      const pk = await pkDe(t);
      await c.query(`DELETE FROM public.${id(t)} x WHERE ${kx({ pk }, 'x.')} = ANY($1::text[])`, [ks]);
    }
    for (const [t, filas] of Object.entries(d.anteriores || {})) {
      const pk = await pkDe(t); const cols = Object.keys(filas[0] || {}).filter((x) => !pk.includes(x));
      if (!filas.length) continue;
      await c.query(`UPDATE public.${id(t)} x SET ${cols.map((x) => `${id(x)} = r.${id(x)}`).join(', ')} FROM jsonb_populate_recordset(NULL::public.${id(t)}, $1::jsonb) r WHERE ${kx({ pk }, 'x.')} = ${kx({ pk }, 'r.')}`, [JSON.stringify(filas)]);
    }
    for (const e of d.enlaces || []) {
      const pk = await pkDe(e.tabla);
      await c.query(`UPDATE public.${id(e.tabla)} x SET ${id(e.col)} = NULL WHERE ${kx({ pk }, 'x.')} = $1`, [e.k]);
    }
    for (const [t, filas] of Object.entries(d.borradas || {})) {
      if (!filas.length) continue;
      const L = Object.keys(filas[0]).map(id).join(', ');
      await c.query(`INSERT INTO public.${id(t)} (${L}) SELECT ${L} FROM jsonb_populate_recordset(NULL::public.${id(t)}, $1::jsonb)`, [JSON.stringify(filas)]);
    }
    await c.query('COMMIT');
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw fallo(500, `No se ha podido deshacer: ${e.message}`);
  } finally { c.release(); }
  for (const e of d.archivos || []) {
    fs.rmSync(path.join(DIR, e), { force: true });
    for (let p = path.dirname(path.join(DIR, e)); p.startsWith(DIR + path.sep); p = path.dirname(p)) { try { fs.rmdirSync(p); } catch { break; } }
  }
  await query(`UPDATE recuperaciones SET estado = 'deshecha', deshecha_en = now() WHERE id = $1`, [rid]);
  CTX.delete(rid);
}
async function cerrar(rid) {
  const { rows: [r] } = await query('SELECT bd, dir FROM recuperaciones WHERE id = $1', [rid]);
  CTX.delete(rid);
  if (r?.bd) await soltar(r.bd);
  if (r?.dir && path.resolve(r.dir).startsWith(TRABAJO)) fs.rmSync(r.dir, { recursive: true, force: true });
  await query(`UPDATE recuperaciones SET cerrada_en = now(), bd = NULL, estado = CASE WHEN estado IN ('lista', 'abriendo', 'error') THEN 'cerrada' ELSE estado END WHERE id = $1`, [rid]);
}

/* ---------- rutas ---------- */
function montar(app, asyncH) {
  const admin = auth.permiso('usuarios');
  const ocupado = () => { if (abriendo) throw fallo(409, 'Ya se está abriendo o recuperando una copia'); };
  const enSegundo = (rid, fn) => {
    abriendo = fn().catch((e) => query(`UPDATE recuperaciones SET fase = NULL, error = $2 WHERE id = $1`, [rid, e.message.slice(0, 500)]).catch(() => {}))
      .finally(() => { abriendo = null; });
  };
  const publica = (r) => ({ id: r.id, creado: r.creado, por: r.por, estado: r.estado, fase: r.fase, error: r.error, origen: r.origen, copia: r.copia, copia_fecha: r.copia_fecha,
    archivos: (r.archivos || []).map((a) => ({ nombre: a.nombre, completa: a.completa })), resumen: r.resumen, plan: r.plan, resultado: r.resultado,
    aplicada_en: r.aplicada_en, deshecha_en: r.deshecha_en, cerrada_en: r.cerrada_en, abierta: !!r.bd });

  // estado: la recuperación abierta (o la última) y las copias para elegir
  app.get('/api/recuperacion', admin, asyncH(async (req, res) => {
    await preparar(); await copias.preparar();
    const { rows: recs } = await query('SELECT * FROM recuperaciones ORDER BY id DESC LIMIT 10');
    const { rows: cs } = await query(`SELECT id, tipo, clase, completa, inicio, nombre, bytes, drive_id, estado FROM copias_seguridad
        WHERE estado IN ('ok', 'local') AND nombre IS NOT NULL ORDER BY inicio DESC LIMIT 200`);
    const local = fs.existsSync(copias.LOCAL) ? new Set(fs.readdirSync(copias.LOCAL)) : new Set();
    const lista = cs.map((x) => ({ ...x, en_servidor: local.has(x.nombre), en_drive: !!x.drive_id })).filter((x) => x.en_servidor || x.en_drive);
    res.json({ recuperaciones: recs.map(publica), copias: lista, areas: Object.entries(AREAS).map(([k, a]) => ({ clave: k, nombre: a.nombre, ayuda: a.ayuda })).concat([{ clave: 'otras', nombre: 'Otras tablas', ayuda: 'Todo lo demás (usuarios, roles, plantillas, cláusulas, Skills…)' }]),
      raices: Object.entries(RAICES).map(([k, r]) => ({ tabla: k, nombre: r.nombre })), clave_guardada: !!(await copias.claveGuardada()), ocupado: !!abriendo });
  }));
  app.get('/api/recuperacion/:id', admin, asyncH(async (req, res) => {
    await preparar();
    const { rows: [r] } = await query('SELECT * FROM recuperaciones WHERE id = $1', [Number(req.params.id)]);
    if (!r) throw fallo(404, 'No existe');
    res.json(publica(r));
  }));
  // subir un archivo de copia por trozos (≤ 4 MB cada uno: el proxy no deja más)
  app.post('/api/recuperacion/subir', admin, express.raw({ type: '*/*', limit: '6mb' }), asyncH(async (req, res) => {
    const sid = String(req.query.sid || '').replace(/[^\w-]/g, '').slice(0, 40);
    const nombre = path.basename(String(req.query.nombre || '')).slice(0, 160);
    const parte = Number(req.query.parte);
    if (!sid || !nombre || !(parte >= 0)) throw fallo(400, 'Faltan datos del trozo');
    if (!/\.(s360|gz|sql)$/i.test(nombre)) throw fallo(400, 'No parece una copia de Planéalo (.s360, .sql.gz o .sql)');
    const dir = path.join(TRABAJO, 'subidas', sid);
    fs.mkdirSync(dir, { recursive: true });
    const p = path.join(dir, nombre);
    const tam = fs.existsSync(p) ? fs.statSync(p).size : 0;
    if (parte === 0 && tam) fs.rmSync(p);
    if (Number(req.query.desde ?? tam) !== (parte === 0 ? 0 : tam)) throw fallo(409, 'Trozo fuera de orden', { tam });
    fs.appendFileSync(p, req.body);
    res.json({ ok: true, tam: fs.statSync(p).size });
  }));
  // abrir una copia: {origen: drive|servidor|subida, copia_id | nombre, archivos: [ids | nombres], clave?, sid?}
  app.post('/api/recuperacion', admin, asyncH(async (req, res) => {
    await preparar(); ocupado();
    const b = req.body || {};
    const { rows: abiertas } = await query(`SELECT id FROM recuperaciones WHERE bd IS NOT NULL`);
    for (const a of abiertas) await cerrar(a.id);
    let copia; let archivos = [];
    if (b.origen === 'subida') {
      copia = { nombre: path.basename(String(b.nombre || '')) };
      archivos = (b.archivos || []).map((n) => ({ nombre: path.basename(String(n)) }));
      if (!/\.(sql|sql\.gz|sql\.gz\.s360)$/i.test(copia.nombre)) throw fallo(400, 'La copia de la base de datos es la que acaba en «-bd-….sql.gz.s360»');
    } else {
      const { rows: [c] } = await query(`SELECT * FROM copias_seguridad WHERE id = $1 AND tipo = 'bd'`, [Number(b.copia_id)]);
      if (!c) throw fallo(404, 'No existe esa copia');
      copia = { nombre: c.nombre, drive_id: c.drive_id, fecha: c.inicio };
      if ((b.archivos || []).length) {
        const { rows } = await query(`SELECT * FROM copias_seguridad WHERE id = ANY($1) AND tipo = 'archivos' ORDER BY inicio`, [b.archivos.map(Number)]);
        archivos = rows.map((x) => ({ nombre: x.nombre, drive_id: x.drive_id, fecha: x.inicio }));
      }
    }
    const { rows: [r] } = await query(`INSERT INTO recuperaciones (por, origen, copia, copia_fecha, fase) VALUES ($1,$2,$3,$4,'Empezando…') RETURNING id`,
      [req.usuario.nombre, b.origen || 'servidor', copia.nombre, copia.fecha || null]);
    enSegundo(r.id, () => abrir(r.id, { origen: b.origen, copia, archivos, clave: b.clave ? String(b.clave) : null, sid: b.sid }));
    res.status(202).json({ id: r.id });
  }));
  // buscar registros en la copia
  app.get('/api/recuperacion/:id/buscar', admin, asyncH(async (req, res) => {
    const ctx = await contexto(Number(req.params.id));
    const t = String(req.query.tabla || ''); const R = RAICES[t]; const T = ctx.tablas[t];
    if (!R || !T) throw fallo(400, 'Tipo de registro no válido');
    const q = String(req.query.q || '').trim();
    const cols = R.buscar.filter((c) => T.comunes.includes(c));
    const w = q ? `WHERE ${cols.map((c) => `${id(c)}::text ILIKE $1`).join(' OR ')}` : '';
    const { rows } = await ctx.cp.query(`SELECT ${kx(T)} AS k, ${ex(T)} AS e, ${hx(T)} AS h FROM public.${id(t)} ${w} ORDER BY ${T.pk.map(id).join(', ')} DESC LIMIT 60`, q ? [`%${q}%`] : []);
    const { rows: ah } = rows.length ? await query(`SELECT ${kx(T)} AS k, ${hx(T)} AS h FROM public.${id(t)} WHERE ${kx(T)} = ANY($1::text[])`, [rows.map((x) => x.k)]) : { rows: [] };
    const m = new Map(ah.map((x) => [x.k, x.h]));
    res.json(rows.map((x) => ({ tabla: t, k: x.k, etiqueta: x.e || `${t} ${x.k}`, estado: !m.has(x.k) ? 'no_esta' : m.get(x.k) === x.h ? 'igual' : 'cambiado' })));
  }));
  app.post('/api/recuperacion/:id/analizar', admin, asyncH(async (req, res) => {
    const ctx = await contexto(Number(req.params.id));
    const a = await analizar(ctx, req.body || {});
    res.json({ ...a, plan: { ...a.plan, archivos: undefined, n_archivos: a.plan.archivos.length } });
  }));
  app.get('/api/recuperacion/:id/diferencia', admin, asyncH(async (req, res) => {
    const ctx = await contexto(Number(req.params.id));
    res.json(await diferencia(ctx, String(req.query.tabla), String(req.query.k)));
  }));
  app.post('/api/recuperacion/:id/aplicar', admin, asyncH(async (req, res) => {
    ocupado();
    const b = req.body || {};
    if (b.confirmar !== 'RECUPERAR') throw fallo(400, 'Escribe RECUPERAR para confirmar');
    const rid = Number(req.params.id);
    const ctx = await contexto(rid);
    if (ctx.r.estado === 'aplicada') throw fallo(409, 'Esta ya está aplicada: usa «Recuperar otra cosa de esta copia»');
    await query(`UPDATE recuperaciones SET fase = 'Empezando…', error = NULL WHERE id = $1`, [rid]);
    enSegundo(rid, () => aplicar(rid, b.seleccion || {}, req.usuario.nombre));
    res.status(202).json({ ok: true });
  }));
  // seguir con la misma copia abierta después de aplicar: otra recuperación que hereda la base de datos aparte
  app.post('/api/recuperacion/:id/otra', admin, asyncH(async (req, res) => {
    ocupado();
    const rid = Number(req.params.id);
    const { rows: [r] } = await query('SELECT * FROM recuperaciones WHERE id = $1', [rid]);
    if (!r?.bd) throw fallo(409, 'La copia ya no está abierta');
    const { rows: [n] } = await query(`INSERT INTO recuperaciones (por, origen, copia, copia_fecha, archivos, bd, dir, resumen, estado, resultado)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'lista',$9) RETURNING id`, [req.usuario.nombre, r.origen, r.copia, r.copia_fecha, JSON.stringify(r.archivos), r.bd, r.dir, JSON.stringify(r.resumen), JSON.stringify({ errores_carga: r.resultado?.errores_carga || 0 })]);
    await query('UPDATE recuperaciones SET bd = NULL, dir = NULL WHERE id = $1', [rid]);
    CTX.delete(rid);
    res.json({ id: n.id });
  }));
  app.post('/api/recuperacion/:id/deshacer', admin, asyncH(async (req, res) => {
    if ((req.body || {}).confirmar !== 'DESHACER') throw fallo(400, 'Escribe DESHACER para confirmar');
    await deshacerla(Number(req.params.id));
    res.json({ ok: true });
  }));
  app.delete('/api/recuperacion/:id', admin, asyncH(async (req, res) => {
    ocupado();
    await cerrar(Number(req.params.id));
    res.json({ ok: true });
  }));
}

// limpieza: copias abiertas hace más de 24 h, subidas a medias y bases de datos huérfanas
function programar() {
  const limpiar = async () => {
    await preparar();
    const { rows } = await query(`SELECT id FROM recuperaciones WHERE bd IS NOT NULL AND creado < now() - interval '24 hours'`);
    for (const r of rows) if (!abriendo) await cerrar(r.id).catch(() => {});
    const sub = path.join(TRABAJO, 'subidas');
    if (fs.existsSync(sub)) for (const d of fs.readdirSync(sub)) { const p = path.join(sub, d); if (Date.now() - fs.statSync(p).mtimeMs > 6 * 3600000) fs.rmSync(p, { recursive: true, force: true }); }
    const { rows: bds } = await query(`SELECT datname FROM pg_database WHERE datname LIKE 's360\\_rec\\_%'`);
    const { rows: vivas } = await query('SELECT bd FROM recuperaciones WHERE bd IS NOT NULL');
    const v = new Set(vivas.map((x) => x.bd));
    for (const b of bds) if (!v.has(b.datname)) await soltar(b.datname);
    // abiertas por un reinicio a medias
    await query(`UPDATE recuperaciones SET estado = 'error', error = 'Se cortó (reinicio del servidor)', fase = NULL WHERE estado = 'abriendo' AND creado < now() - interval '2 hours'`);
  };
  setTimeout(() => limpiar().catch((e) => console.warn('[recuperar]', e.message)), 90000).unref();
  setInterval(() => limpiar().catch((e) => console.warn('[recuperar]', e.message)), 3600000).unref();
}

module.exports = { montar, programar, analizar, contexto, aplicar, deshacerla, cerrar, AREAS };
