// 📦 Paquete de taller: lo que entrega una OT de diseño (planos, DXF, STEP, despiece…), en un ZIP con su revisión.
// Diseño: docs/diseno-entregables-ot.md. Formato y MD para la IA: src/datos/instrucciones-ia.md.
//  · Se sube a trozos (el proxy corta en 64 MB), se ordena por uso (plano, corte, plantilla, modelo, referencia, datos) y se compara con la revisión anterior.
//  · Queda en BORRADOR hasta que Operaciones (planificar) lo da por «Válido para fabricar»; si el proyecto lo pide, antes Dirección.
//  · Al validarlo, sus PDF pasan a «Planos» de esa OT y salen en las demás OT de la partida (fabricación, montaje).
//  · Los DXF de corte se liberan uno a uno: los que frena algo pendiente se quedan sin liberar, o se liberan con una nota de quién lo autoriza.
//  · Los archivos se guardan una sola vez por contenido (ARCHIVOS_DIR/paquetes/obj), y los de texto, comprimidos.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { promisify } = require('util');
const express = require('express');
const { query, tx } = require('./db');
const auth = require('./auth');
const notif = require('./notificaciones');
const planos = require('./planos');

const fallo = (status, msg) => Object.assign(new Error(msg), { status });
const DIR = path.join(process.env.ARCHIVOS_DIR || path.join(__dirname, '..', 'datos-archivos'), 'paquetes');
const TMP = path.join(DIR, '.tmp');
const TROZO = 8 * 1024 * 1024;
const MAX_ZIP = 400 * 1024 * 1024; const MAX_TOTAL = 1500 * 1024 * 1024; const MAX_UNO = 300 * 1024 * 1024; const MAX_N = 3000;
const USOS = { plano: 'Planos', corte: 'Corte', plantilla: 'Plantillas', modelo: 'Modelo 3D', referencia: 'Referencia', datos: 'Datos', leeme: 'Léeme' };
const EXT = new Set(['pdf', 'dxf', 'dwg', 'step', 'stp', 'iges', 'igs', 'stl', 'glb', '3mf', 'nc', 'png', 'jpg', 'jpeg', 'webp', 'svg', 'html', 'htm', 'csv', 'txt', 'md', 'json', 'xlsx']);
const COMPRIME = new Set(['dxf', 'step', 'stp', 'iges', 'igs', 'nc', 'svg', 'html', 'htm', 'csv', 'txt', 'md', 'json']);
const DISENO_OT = `~* 'dise[ñn]|oficina t[eé]cnica|ingenier|planos|despiece'`;

const MIGRACIONES = [
  `CREATE TABLE IF NOT EXISTS paquetes (
     id SERIAL PRIMARY KEY, proyecto_id INT NOT NULL REFERENCES proyectos(id) ON DELETE CASCADE,
     orden_id INT NOT NULL REFERENCES ordenes(id) ON DELETE CASCADE, partida_id INT REFERENCES partidas(id) ON DELETE SET NULL,
     n INT NOT NULL, rev_txt TEXT NOT NULL, titulo TEXT, nota TEXT, estado TEXT NOT NULL DEFAULT 'borrador' CHECK (estado IN ('borrador', 'valido', 'sustituido')),
     leeme TEXT, indice BOOLEAN NOT NULL DEFAULT FALSE, usos_ok BOOLEAN NOT NULL DEFAULT FALSE, tecnico JSONB, ignorados TEXT[] NOT NULL DEFAULT '{}', nombre TEXT, bytes BIGINT,
     creado_por INT REFERENCES usuarios(id) ON DELETE SET NULL, creado TIMESTAMPTZ NOT NULL DEFAULT now(),
     direccion_por INT REFERENCES usuarios(id) ON DELETE SET NULL, direccion_en TIMESTAMPTZ, direccion_nota TEXT,
     validado_por INT REFERENCES usuarios(id) ON DELETE SET NULL, validado_en TIMESTAMPTZ, validado_nota TEXT, UNIQUE (orden_id, n))`,
  `CREATE TABLE IF NOT EXISTS paquete_archivos (
     id SERIAL PRIMARY KEY, paquete_id INT NOT NULL REFERENCES paquetes(id) ON DELETE CASCADE, ruta TEXT NOT NULL, clave TEXT NOT NULL, uso TEXT NOT NULL,
     bytes BIGINT NOT NULL, huella TEXT NOT NULL, contenido TEXT NOT NULL, cambio TEXT, detalle JSONB NOT NULL DEFAULT '{}',
     liberado_por INT REFERENCES usuarios(id) ON DELETE SET NULL, liberado_en TIMESTAMPTZ, liberado_nota TEXT)`,
  'CREATE INDEX IF NOT EXISTS paquete_archivos_p ON paquete_archivos (paquete_id)',
  `CREATE TABLE IF NOT EXISTS paquete_pendientes (
     id SERIAL PRIMARY KEY, paquete_id INT NOT NULL REFERENCES paquetes(id) ON DELETE CASCADE, texto TEXT NOT NULL,
     frena TEXT NOT NULL DEFAULT 'todo' CHECK (frena IN ('todo', 'corte', 'aviso')), claves TEXT[] NOT NULL DEFAULT '{}',
     resuelto TEXT CHECK (resuelto IN ('hecho', 'aceptado')), nota TEXT, resuelto_por INT REFERENCES usuarios(id) ON DELETE SET NULL, resuelto_en TIMESTAMPTZ)`,
  'ALTER TABLE proyectos ADD COLUMN IF NOT EXISTS paquete_direccion BOOLEAN NOT NULL DEFAULT FALSE',
  ...require('./paquete-datos').MIGRACIONES,
];
async function migrar() { for (const s of MIGRACIONES) await query(s); fs.rmSync(TMP, { recursive: true, force: true }); }

/* ---------- ordenar ---------- */
const ext = (r) => path.posix.extname(r).slice(1).toLowerCase();
const sinTildes = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
// la misma pieza en dos revisiones: su ruta sin la revisión
const clave = (r) => sinTildes(r).replace(/[_\-. ](?:r(?:ev)?[_\-. ]?\d{1,3}|rev[_\-. ]?[a-z])(?=[_\-. /]|$)/g, '').replace(/\s+/g, ' ');
const USO_CARPETA = [[/^(planos?|laminas?)\b/, 'plano'], [/^(corte|laser)\b/, 'corte'], [/^plantillas?\b/, 'plantilla'], [/^(modelos?|step|3d|piezas|subconjuntos)\b/, 'modelo'], [/^(referencias?|imagenes)\b/, 'referencia']];
function usoDe(ruta) {
  const e = ext(ruta); const b = sinTildes(path.posix.basename(ruta)); const c = sinTildes(path.posix.dirname(ruta)).replace(/^\.$/, '');
  if (/^(paquete|proyecto)\.json$/.test(b) || ['csv', 'xlsx'].includes(e)) return ['datos'];
  if (['txt', 'md'].includes(e)) return [/^(leeme|readme)/.test(b) ? 'leeme' : 'referencia'];
  if (['png', 'jpg', 'jpeg', 'webp', 'svg', 'html', 'htm', 'json'].includes(e)) return ['referencia'];
  if (['step', 'stp', 'iges', 'igs', 'stl', 'glb', '3mf'].includes(e)) return ['modelo'];
  const carpeta = c.split('/').map((x) => USO_CARPETA.find(([re]) => re.test(x.replace(/[_-]/g, ' ')))?.[1]).filter(Boolean).pop();
  if (e === 'pdf') return [carpeta === 'referencia' ? 'referencia' : 'plano'];
  // dxf, dwg, nc: solo la carpeta CORTE (o el índice) dice seguro que se corta
  if (carpeta === 'corte') return ['corte'];
  if (carpeta === 'referencia') return ['referencia'];
  if (carpeta === 'plantilla' || /plantilla|verificacion/.test(b)) return ['plantilla'];
  return ['corte', true];
}
// lo que cambia de verdad: en STEP y DXF, sin la cabecera (lleva la fecha y hace que siempre parezca distinto)
function contenidoDe(e, buf, huella) {
  if (!['step', 'stp', 'dxf'].includes(e)) return huella;
  const i = buf.indexOf(e === 'dxf' ? 'ENTITIES' : 'DATA;');
  return i < 0 ? huella : crypto.createHash('sha256').update(buf.subarray(i)).digest('hex');
}

/* ---------- guardar por contenido ---------- */
const rutaObj = (h, e) => path.join(DIR, 'obj', h.slice(0, 2), COMPRIME.has(e) ? `${h}.gz` : h);
async function guardarObj(buf, h, e) {
  const f = rutaObj(h, e); if (fs.existsSync(f)) return;
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const t = `${f}.${process.pid}.tmp`; fs.writeFileSync(t, COMPRIME.has(e) ? await comprimir(buf, { level: 5 }) : buf); fs.renameSync(t, f);
}
function leerObj(a) {
  const e = ext(a.ruta); const f = rutaObj(a.huella, e);
  if (!fs.existsSync(f)) throw fallo(404, 'Falta el archivo en el servidor');
  const b = fs.readFileSync(f); return COMPRIME.has(e) ? zlib.gunzipSync(b) : b;
}

/* ---------- leer el ZIP ---------- */
const inflar = promisify(zlib.inflateRaw); const comprimir = promisify(zlib.gzip);
// Lee el índice del ZIP y abre los archivos de uno en uno, para no tener todo en memoria. Cada uno con su tope real (bombas de compresión).
function indiceZip(fd, tam) {
  const malo = () => fallo(400, 'No es un ZIP válido'); const leer = (pos, n) => { const b = Buffer.alloc(n); if (pos < 0 || fs.readSync(fd, b, 0, n, pos) !== n) throw malo(); return b; };
  if (tam < 22) throw malo(); const cola = leer(tam - Math.min(tam, 65557), Math.min(tam, 65557)); const e = cola.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6])); if (e < 0 || e + 22 > cola.length) throw malo();
  const n = cola.readUInt16LE(e + 10); const largo = cola.readUInt32LE(e + 12); const ini = cola.readUInt32LE(e + 16); if (ini === 0xffffffff || ini + largo > tam) throw malo();
  const d = leer(ini, largo); const out = []; let p = 0;
  for (let k = 0; k < n; k++) {
    if (p + 46 > d.length || d.readUInt32LE(p) !== 0x02014b50) throw malo();
    const [nl, xl, cl] = [28, 30, 32].map((o) => d.readUInt16LE(p + o)); const marcas = d.readUInt16LE(p + 8); const nom = d.subarray(p + 46, p + 46 + nl);
    if (marcas & 1) throw fallo(400, 'El ZIP tiene contraseña: súbelo sin ella');
    out.push({ path: nom.toString(marcas & 0x800 || !nom.some((x) => x > 127) || Buffer.from(nom.toString('utf8')).equals(nom) ? 'utf8' : 'latin1'), metodo: d.readUInt16LE(p + 10), comp: d.readUInt32LE(p + 20), uncompressedSize: d.readUInt32LE(p + 24), pos: d.readUInt32LE(p + 42) }); p += 46 + nl + xl + cl;
  }
  const abrirUno = async (x) => {
    const c = leer(x.pos, 30); if (c.readUInt32LE(0) !== 0x04034b50 || x.comp > MAX_UNO) throw malo();
    const b = leer(x.pos + 30 + c.readUInt16LE(26) + c.readUInt16LE(28), x.comp); if (x.metodo === 0) return b; if (x.metodo !== 8) throw fallo(400, `${x.path}: el ZIP usa una compresión que no se puede leer`);
    return inflar(b, { maxOutputLength: MAX_UNO }).catch(() => { throw fallo(400, `${x.path} está dañado o es demasiado grande`); });
  };
  return { ent: out.filter((x) => !x.path.endsWith('/')), abrirUno };
}
async function abrir(fichero) {
  const fd = fs.openSync(fichero, 'r'); try { return await abrirFd(fd, fs.fstatSync(fd).size); } finally { fs.closeSync(fd); }
}
async function abrirFd(fd, tam) {
  const z = indiceZip(fd, tam);
  const ignorados = []; let ent = z.ent.map((f) => ({ f, ruta: String(f.path).replace(/\\/g, '/').replace(/^\.?\//, '') }))
    .filter((x) => !/(^|\/)(__MACOSX|\.DS_Store|Thumbs\.db)/i.test(x.ruta));
  if (!ent.length) throw fallo(400, 'El ZIP está vacío');
  if (ent.length > MAX_N) throw fallo(400, `El ZIP trae ${ent.length} archivos: el máximo son ${MAX_N}`);
  // si todo cuelga de una sola carpeta, se quita
  const raiz = ent[0].ruta.split('/')[0]; if (ent.every((x) => x.ruta.startsWith(`${raiz}/`))) ent.forEach((x) => { x.ruta = x.ruta.slice(raiz.length + 1); });
  ent = ent.filter((x) => { const ok = EXT.has(ext(x.ruta)) && !x.ruta.split('/').includes('..') && x.ruta.length < 300; if (!ok) ignorados.push(x.ruta.slice(0, 200)); return ok; });
  let total = 0; const out = [];
  for (const x of ent) {
    total += x.f.uncompressedSize || 0;
    if (x.f.uncompressedSize > MAX_UNO || total > MAX_TOTAL) throw fallo(400, 'El ZIP es demasiado grande una vez abierto');
    const buf = await z.abrirUno(x.f); const e = ext(x.ruta); total += Math.max(0, buf.length - (x.f.uncompressedSize || 0));
    if (e === 'pdf' && !buf.subarray(0, 1024).includes('%PDF')) throw fallo(400, `${x.ruta} no es un PDF válido`);
    const huella = crypto.createHash('sha256').update(buf).digest('hex'); await guardarObj(buf, huella, e);
    const a = { ruta: x.ruta, clave: clave(x.ruta), bytes: buf.length, huella, contenido: contenidoDe(e, buf, huella), detalle: {} };
    [a.uso, a.dudoso] = usoDe(x.ruta);
    if (e === 'pdf') a.paginas = await planos.contarPaginas(buf).catch(() => { throw fallo(400, `${x.ruta} no es un PDF válido`); });
    if (['json', 'txt', 'md'].includes(e) && buf.length < 4e6) a.texto = buf.toString('utf8').replace(/^﻿/, '');
    out.push(a);
  }
  return { archivos: out, ignorados };
}
const json = (a, que) => { if (!a) return null; try { return JSON.parse(a.texto); } catch (e) { throw fallo(400, `${que} no se puede leer: ${e.message}`); } };
const txt = (v, n) => (v == null || v === '' ? null : String(v).trim().slice(0, n) || null);

function ordenar(archivos, nombreZip) {
  const base = (n) => archivos.find((a) => a.ruta.toLowerCase() === n);
  const ind = json(base('paquete.json'), 'paquete.json'); const tecnico = json(base('proyecto.json'), 'proyecto.json');
  if (ind && (typeof ind !== 'object' || Array.isArray(ind))) throw fallo(400, 'paquete.json no tiene la forma esperada');
  const avisos = []; const porRuta = new Map(archivos.map((a) => [a.ruta.toLowerCase(), a]));
  const buscar = (r) => porRuta.get(String(r || '').replace(/\\/g, '/').replace(/^\.?\//, '').toLowerCase());
  if (ind) {
    const dichos = new Set();
    for (const x of Array.isArray(ind.archivos) ? ind.archivos : []) {
      const a = buscar(x.ruta); if (!a) { avisos.push(`El índice nombra «${txt(x.ruta, 120)}», que no está en el ZIP`); continue; }
      dichos.add(a); if (USOS[x.uso] && a.uso !== 'leeme') { a.uso = x.uso; a.dudoso = false; }
      a.detalle = Object.fromEntries(Object.entries({ material: txt(x.material, 80), espesor: Number(x.espesor_mm) || null, piezas: txt(Array.isArray(x.piezas) ? x.piezas.join(', ') : x.piezas, 200), unidades: Number(x.unidades) || null, nota: txt(x.nota, 600) }).filter(([, v]) => v != null));
    }
    for (const a of archivos) if (a.uso === 'corte' && !dichos.has(a)) a.dudoso = true;
  }
  // un PDF con todas las láminas y además las hojas sueltas: vale el conjunto
  const pdfs = archivos.filter((a) => a.uso === 'plano');
  const conjunto = pdfs.filter((a) => a.paginas > 1).find((a) => { const s = pdfs.filter((b) => b !== a && b.paginas === 1); return s.length > 1 && s.length === a.paginas; });
  if (conjunto) for (const b of pdfs) if (b !== conjunto && b.paginas === 1) { b.uso = 'referencia'; b.detalle.nota = 'Hoja suelta: ya está en el PDF conjunto'; }
  const m = String(nombreZip || '').match(/[_\-. ]r(?:ev)?[_\-. ]?(\d{1,3}|[a-z])(?=[_\-. ]|$)/i);
  const pend = (Array.isArray(ind?.pendientes) ? ind.pendientes : []).map((p) => (typeof p === 'string' ? { texto: p } : p)).filter((p) => txt(p?.texto, 500)).slice(0, 60)
    .map((p) => ({ texto: txt(p.texto, 500), frena: ['todo', 'corte', 'aviso'].includes(p.frena) ? p.frena : 'todo', claves: (Array.isArray(p.archivos) ? p.archivos : []).map(buscar).filter(Boolean).map((a) => a.clave) }));
  // «corte» sin decir cuáles: todos
  for (const p of pend) if (p.frena === 'corte' && !p.claves.length) p.claves = archivos.filter((a) => a.uso === 'corte').map((a) => a.clave);
  return { indice: !!ind, tecnico, avisos, rev: txt(ind?.revision, 10)?.replace(/^r(ev)?[. ]?/i, '') || m?.[1]?.toUpperCase() || null, titulo: txt(ind?.titulo, 160), nota: txt(ind?.cambios, 1500), pendientes: pend,
    ot: txt(ind?.ot, 40), leeme: archivos.find((a) => a.uso === 'leeme')?.texto?.slice(0, 40000) || null };
}

async function crear({ fichero, nombre, bytes, orden, usuario }) {
  const { archivos, ignorados } = await abrir(fichero); const o = ordenar(archivos, nombre);
  if (o.ot && o.ot !== orden.codigo) throw fallo(409, `Este paquete dice que es de la OT ${o.ot}, y lo estás subiendo a la ${orden.codigo}`);
  const { rows: [ant] } = await query(`SELECT id, rev_txt FROM paquetes WHERE orden_id = $1 ORDER BY (estado = 'valido') DESC, n DESC LIMIT 1`, [orden.id]);
  const antes = new Map(ant ? (await query('SELECT clave, contenido FROM paquete_archivos WHERE paquete_id = $1', [ant.id])).rows.map((r) => [r.clave, r.contenido]) : []);
  if (ant) for (const a of archivos) a.cambio = !antes.has(a.clave) ? 'nuevo' : antes.get(a.clave) !== a.contenido ? 'cambia' : null;
  if (ant && archivos.length === antes.size && !archivos.some((a) => a.cambio)) throw fallo(409, `Es igual que la revisión ${ant.rev_txt}`);
  const id = await tx(async (c) => {
    await c.query('SELECT 1 FROM ordenes WHERE id = $1 FOR UPDATE', [orden.id]);
    const { rows: [{ n }] } = await c.query('SELECT COALESCE(max(n), 0) + 1 AS n FROM paquetes WHERE orden_id = $1', [orden.id]);
    const rev = o.rev || String(n);
    if ((await c.query('SELECT 1 FROM paquetes WHERE orden_id = $1 AND upper(rev_txt) = upper($2)', [orden.id, rev])).rows.length) throw fallo(409, `Ya hay una revisión ${rev} en esta OT: súbelo con otro número`);
    const { rows: [p] } = await c.query(`INSERT INTO paquetes (proyecto_id, orden_id, partida_id, n, rev_txt, titulo, nota, leeme, indice, usos_ok, tecnico, ignorados, nombre, bytes, creado_por)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`, [orden.proyecto_id, orden.id, orden.partida_id, n, rev, o.titulo, o.nota, o.leeme, o.indice, !archivos.some((a) => a.dudoso),
      o.tecnico ? JSON.stringify(o.tecnico) : null, ignorados.slice(0, 50), nombre, bytes, usuario.id]);
    for (const a of archivos) await c.query('INSERT INTO paquete_archivos (paquete_id, ruta, clave, uso, bytes, huella, contenido, cambio, detalle) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [p.id, a.ruta, a.clave, a.uso, a.bytes, a.huella, a.contenido, a.cambio || null, JSON.stringify({ ...a.detalle, ...(a.paginas ? { paginas: a.paginas } : {}), ...(a.dudoso ? { confirmar: true } : {}) })]);
    for (const x of o.pendientes) await c.query('INSERT INTO paquete_pendientes (paquete_id, texto, frena, claves) VALUES ($1,$2,$3,$4)', [p.id, x.texto, x.frena, x.claves]);
    return p.id;
  });
  return { id, avisos: o.avisos };
}

/* ---------- ver ---------- */
async function uno(id, c = { query }) {
  const { rows: [p] } = await c.query(`SELECT k.*, k.bytes::float AS bytes, o.codigo AS ot, o.titulo AS ot_titulo, pr.paquete_direccion AS exige_direccion, uc.nombre AS por, ud.nombre AS direccion_nombre, uv.nombre AS validado_nombre, (SELECT nombre FROM usuarios x WHERE x.id = k.datos_por) AS datos_nombre,
      (SELECT a.rev_txt FROM paquetes a WHERE a.orden_id = k.orden_id AND a.n < k.n ORDER BY a.n DESC LIMIT 1) AS anterior
    FROM paquetes k JOIN ordenes o ON o.id = k.orden_id JOIN proyectos pr ON pr.id = k.proyecto_id LEFT JOIN usuarios uc ON uc.id = k.creado_por LEFT JOIN usuarios ud ON ud.id = k.direccion_por
      LEFT JOIN usuarios uv ON uv.id = k.validado_por WHERE k.id = $1`, [Number(id) || 0]);
  if (!p) throw fallo(404, 'Ese paquete no existe');
  p.archivos = (await c.query(`SELECT a.id, a.ruta, a.clave, a.uso, a.bytes::float AS bytes, a.huella, a.cambio, a.detalle, a.liberado_en, a.liberado_nota, u.nombre AS liberado_nombre
    FROM paquete_archivos a LEFT JOIN usuarios u ON u.id = a.liberado_por WHERE a.paquete_id = $1 ORDER BY a.ruta`, [p.id])).rows;
  p.pendientes = (await c.query('SELECT x.id, x.texto, x.frena, x.claves, x.resuelto, x.nota, x.resuelto_en, u.nombre AS resuelto_nombre FROM paquete_pendientes x LEFT JOIN usuarios u ON u.id = x.resuelto_por WHERE x.paquete_id = $1 ORDER BY x.id', [p.id])).rows;
  const abiertos = p.pendientes.filter((x) => !x.resuelto);
  for (const a of p.archivos) a.frena = a.uso === 'corte' ? abiertos.filter((x) => x.frena === 'todo' || x.claves.includes(a.clave)).map((x) => x.texto) : [];
  // qué falta para darlo por válido
  p.falta = [!p.archivos.some((a) => ['plano', 'corte'].includes(a.uso)) && 'No trae planos ni archivos de corte',
    !p.usos_ok && 'Confirma qué DXF son para cortar', ...abiertos.filter((x) => x.frena === 'todo').map((x) => x.texto),
    p.exige_direccion && !p.direccion_en && 'Falta la aprobación de Dirección'].filter(Boolean);
  const t = p.tecnico?.proyecto; const ps = t?.partidas || []; const ts = ps.flatMap((x) => (x.ots || []).flatMap((y) => y.tareas || []));
  p.tecnico = t ? { partidas: ps.length, materiales: ps.reduce((s, x) => s + (x.materiales?.length || 0), 0), tareas: ts.length, horas_persona: Math.round(ts.reduce((s, x) => s + (Number(x.horas) || 0) * (x.operarios ?? 1), 0) * 10) / 10 } : null;
  return p;
}

/* ---------- validar: los PDF pasan a planos ---------- */
async function validar(id, usuario, nota) {
  const revs = []; const p = await tx(async (c) => {
    await c.query('SELECT 1 FROM paquetes WHERE id = $1 FOR UPDATE', [id]);
    const k = await uno(id, c);
    if (k.estado !== 'borrador') throw fallo(409, k.estado === 'valido' ? 'Ya está dado por válido' : 'Hay una revisión posterior');
    if ((await c.query('SELECT 1 FROM paquetes WHERE orden_id = $1 AND n > $2', [k.orden_id, k.n])).rows.length) throw fallo(409, 'Hay una revisión más nueva de este paquete');
    if (k.falta.length) throw fallo(409, `Todavía no: ${k.falta.join(' · ')}`);
    await c.query(`UPDATE paquetes SET estado = 'sustituido' WHERE orden_id = $1 AND estado = 'valido'`, [k.orden_id]);
    await c.query(`UPDATE paquetes SET estado = 'valido', validado_por = $2, validado_en = now(), validado_nota = $3 WHERE id = $1`, [k.id, usuario.id, nota]);
    for (const a of k.archivos) if (a.uso === 'corte' && !a.frena.length) await c.query('UPDATE paquete_archivos SET liberado_en = now(), liberado_por = $2 WHERE id = $1', [a.id, usuario.id]);
    const { rows: ya } = await c.query('SELECT id, paquete_clave FROM planos WHERE activo AND orden_id = $1 AND paquete_clave IS NOT NULL', [k.orden_id]);
    const siguen = new Set();
    for (const a of k.archivos.filter((x) => x.uso === 'plano')) {
      siguen.add(a.clave); let pl = ya.find((x) => x.paquete_clave === a.clave);
      if (!pl) {
        const d = planos.deNombre(path.posix.basename(a.ruta));
        pl = (await c.query(`INSERT INTO planos (proyecto_id, orden_id, partida_id, paquete_clave, codigo, titulo, tipo, creado_por, orden)
          VALUES ($1,$2,$3,$4,$5,$6,'fabricacion',$7,(SELECT COALESCE(max(orden), 0) + 1 FROM planos WHERE proyecto_id = $1)) RETURNING id`, [k.proyecto_id, k.orden_id, k.partida_id, a.clave, d.codigo, d.titulo.slice(0, 160), usuario.id])).rows[0];
      } else {
        // mismo PDF que ya está vigente: no molesta a nadie
        const { rows: [v] } = await c.query('SELECT huella FROM plano_revisiones WHERE plano_id = $1 ORDER BY rev DESC LIMIT 1', [pl.id]); if (v?.huella === a.huella) continue;
      }
      revs.push([pl.id, await planos.guardarRevision(c, pl.id, { buf: leerObj(a), nombre: path.posix.basename(a.ruta), tipo: 'application/pdf', rev_txt: k.rev_txt, nota: k.nota, usuarioId: usuario.id })]);
    }
    for (const x of ya) if (!siguen.has(x.paquete_clave)) await c.query('UPDATE planos SET activo = FALSE, actualizado = now() WHERE id = $1', [x.id]);
    // la OT de diseño se cierra sola si ya no le queda nada por hacer
    const { rowCount } = await c.query(`UPDATE ordenes o SET estado = 'cerrada' WHERE o.id = $1 AND o.estado = 'abierta' AND o.titulo ${DISENO_OT} AND EXISTS (SELECT 1 FROM tareas t WHERE t.orden_id = o.id)
      AND NOT EXISTS (SELECT 1 FROM tareas t WHERE t.orden_id = o.id AND t.estado <> 'hecha' AND NOT t.baja_presupuesto)`, [k.orden_id]);
    return { ...k, ot_cerrada: rowCount > 0 };
  });
  for (const [pid, r] of revs) { planos.prepararPaginas(r); planos.avisarCambio(pid, r); }
  setImmediate(() => avisarTaller(p).catch((e) => console.warn('aviso paquete', e.message)));
  return p;
}
async function avisarTaller(p) {
  const { rows } = await query(`SELECT u.id FROM usuarios u WHERE u.activo AND 'asignar_equipo' = ANY(${auth.SQL_PERMISOS})`);
  const { rows: [x] } = await query(`SELECT COALESCE(NULLIF(p.alias, ''), p.nombre) AS alias, pa.nombre AS partida FROM proyectos p LEFT JOIN partidas pa ON pa.id = $2 WHERE p.id = $1`, [p.proyecto_id, p.partida_id]);
  await notif.avisar(rows.map((r) => r.id), 'plano', { titulo: `📦 Planos listos: ${[x.partida, x.alias].filter(Boolean).join(' · ')}`, cuerpo: `Rev. ${p.rev_txt}, válida para fabricar.${p.nota ? ` ${p.nota.slice(0, 140)}` : ''}`, url: '/mi-dia.html', tag: `paquete-${p.orden_id}` });
}

/* ---------- el MD para la IA, con los nombres que hay ahora en Planéalo ---------- */
async function instrucciones() {
  const base = fs.readFileSync(path.join(__dirname, 'datos', 'instrucciones-ia.md'), 'utf8');
  const noms = async (sql) => (await query(sql).catch(() => ({ rows: [] }))).rows;
  const [areas, caps, tipos] = await Promise.all([noms(`SELECT nombre, tipo FROM lineas WHERE activo AND tipo NOT IN ('obra', 'externo') ORDER BY tipo, orden, nombre`), noms('SELECT nombre FROM capacidades ORDER BY orden, lower(nombre)'),
    noms('SELECT nombre, clase FROM tipos_recurso ORDER BY clase, lower(nombre)')]);
  const lista = (xs) => (xs.length ? xs.map((x) => `- ${x}`).join('\n') : '- (sin datos: escríbelo con tus palabras)');
  return base.replace('{{AREAS}}', lista(areas.map((a) => `${a.nombre} (${a.tipo})`))).replace('{{CAPACIDADES}}', lista(caps.map((x) => x.nombre)))
    .replace('{{EQUIPOS}}', lista(tipos.filter((x) => x.clase === 'maquina').map((x) => x.nombre))).replace('{{SUBCONTRATAS}}', lista(tipos.filter((x) => x.clase === 'subcontrata').map((x) => x.nombre)))
    .replace('{{FECHA}}', new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' }));
}

const subidas = new Map();
const esDireccion = (u) => [u.rol, ...(u.roles_extra || [])].some((r) => ['direccion', 'admin'].includes(r));

function montar(app, asyncH) {
  const editar = auth.permiso('proyectos', 'escandallo', 'planificar'); const ops = auth.permiso('planificar');
  const ver = auth.permiso('proyectos', 'escandallo', 'planificar', 'asignar_equipo', 'ver_obras', 'logistica', 'compras');
  const listo = require('./listo'); require('./paquete-datos').montar(app, asyncH);

  app.get('/api/paquetes/instrucciones.md', ver, asyncH(async (req, res) => {
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8'); res.setHeader('Content-Disposition', 'attachment; filename="Instrucciones-Planealo-IA.md"'); res.send(await instrucciones());
  }));
  app.get('/api/paquetes', ver, asyncH(async (req, res) => {
    const { rows: [o] } = await query('SELECT id, partida_id, proyecto_id FROM ordenes WHERE id = $1', [Number(req.query.orden_id) || 0]); if (!o) return res.json({ paquetes: [] });
    // los suyos y los de las OT de diseño de su partida; de cada OT, el válido y lo que haya después
    const { rows } = await query(`SELECT k.id FROM paquetes k WHERE k.proyecto_id = $2 AND (k.orden_id = $1 OR diseno_llega(k.orden_id, $1, FALSE)) AND k.estado <> 'sustituido' ORDER BY k.orden_id, k.n DESC`, [o.id, o.proyecto_id]);
    const paquetes = []; for (const r of rows) paquetes.push(await uno(r.id));
    const { rows: viejas } = await query(`SELECT id, rev_txt, creado FROM paquetes WHERE orden_id = $1 AND estado = 'sustituido' ORDER BY n DESC`, [o.id]);
    res.json({ paquetes, viejas, usos: USOS, puede: { editar: ['proyectos', 'escandallo', 'planificar'].some((k) => auth.tiene(req.usuario, k)), validar: auth.tiene(req.usuario, 'planificar'), direccion: esDireccion(req.usuario) } });
  }));

  /* subir a trozos */
  app.post('/api/paquetes/subidas', editar, asyncH(async (req, res) => {
    for (const [k, s] of subidas) if (Date.now() - s.t > 6 * 36e5) { fs.rmSync(s.f, { force: true }); subidas.delete(k); }
    const bytes = Number(req.body?.bytes); const nombre = txt(req.body?.nombre, 200) || 'paquete.zip';
    if (!/\.zip$/i.test(nombre)) throw fallo(400, 'El paquete tiene que ser un ZIP');
    if (!(bytes > 0 && bytes <= MAX_ZIP)) throw fallo(400, `El ZIP pesa demasiado: el máximo son ${MAX_ZIP / 1048576} MB`);
    if ([...subidas.values()].filter((s) => s.usuario === req.usuario.id).length >= 5) throw fallo(429, 'Tienes varias subidas a medias: espera a que acaben');
    const { rows: [orden] } = await query('SELECT id, codigo, proyecto_id, partida_id FROM ordenes WHERE id = $1', [Number(req.body?.orden_id) || 0]);
    if (!orden?.proyecto_id) throw fallo(400, 'La OT no existe o no tiene proyecto');
    fs.mkdirSync(TMP, { recursive: true }); const id = crypto.randomUUID(); const f = path.join(TMP, id); fs.writeFileSync(f, '');
    subidas.set(id, { f, bytes, nombre, orden, usuario: req.usuario.id, n: 0, hay: 0, t: Date.now() }); res.status(201).json({ id, trozo: TROZO });
  }));
  const suya = (req) => { const s = subidas.get(req.params.id); if (!s || s.usuario !== req.usuario.id) throw fallo(404, 'Esa subida ya no está: empieza otra vez'); return s; };
  app.put('/api/paquetes/subidas/:id/:n', editar, express.raw({ type: () => true, limit: TROZO + 1024 }), asyncH(async (req, res) => {
    const s = suya(req); const n = Number(req.params.n); if (n < s.n) return res.json({ ok: true }); // trozo repetido por un corte de red
    if (n !== s.n || !Buffer.isBuffer(req.body) || !req.body.length || s.hay + req.body.length > s.bytes) throw fallo(400, 'La subida se ha cortado: empieza otra vez');
    fs.appendFileSync(s.f, req.body); s.n++; s.hay += req.body.length; s.t = Date.now(); res.json({ ok: true });
  }));
  app.post('/api/paquetes/subidas/:id/fin', editar, asyncH(async (req, res) => {
    const s = suya(req); if (s.hay !== s.bytes) throw fallo(400, 'La subida se ha cortado: empieza otra vez');
    subidas.delete(req.params.id);
    try { res.status(201).json(await crear({ fichero: s.f, nombre: s.nombre, bytes: s.bytes, orden: s.orden, usuario: req.usuario })); } finally { fs.rmSync(s.f, { force: true }); }
  }));

  /* revisar */
  const borrador = async (id) => { const p = await uno(id); if (p.estado !== 'borrador') throw fallo(409, 'Este paquete ya no es un borrador: sube una revisión nueva'); return p; };
  app.patch('/api/paquetes/:id/archivos/:fid', editar, asyncH(async (req, res) => {
    const p = await borrador(req.params.id); if (!USOS[req.body?.uso]) throw fallo(400, 'Uso no válido');
    await query(`UPDATE paquete_archivos SET uso = $3, detalle = detalle - 'confirmar' WHERE id = $1 AND paquete_id = $2`, [Number(req.params.fid), p.id, req.body.uso]);
    await query(`UPDATE paquetes k SET usos_ok = NOT EXISTS (SELECT 1 FROM paquete_archivos a WHERE a.paquete_id = k.id AND a.uso = 'corte' AND a.detalle ? 'confirmar'), direccion_en = NULL, direccion_por = NULL WHERE k.id = $1`, [p.id]); res.json(await uno(p.id));
  }));
  app.post('/api/paquetes/:id/usos-ok', editar, asyncH(async (req, res) => {
    const p = await borrador(req.params.id); await query(`UPDATE paquete_archivos SET detalle = detalle - 'confirmar' WHERE paquete_id = $1`, [p.id]);
    await query('UPDATE paquetes SET usos_ok = TRUE WHERE id = $1', [p.id]); res.json(await uno(p.id));
  }));
  app.post('/api/paquetes/:id/pendientes', editar, asyncH(async (req, res) => {
    const p = await borrador(req.params.id); const t = txt(req.body?.texto, 500); if (!t) throw fallo(400, 'Escribe qué falta');
    const claves = p.archivos.filter((a) => (Array.isArray(req.body.archivos) ? req.body.archivos : []).map(Number).includes(a.id)).map((a) => a.clave);
    await query('INSERT INTO paquete_pendientes (paquete_id, texto, frena, claves) VALUES ($1,$2,$3,$4)', [p.id, t, claves.length ? 'corte' : 'todo', claves]); res.status(201).json(await uno(p.id));
  }));
  // { resuelto: 'hecho' | 'aceptado' | null, nota }: aceptarlo sin resolver exige decir por qué
  app.patch('/api/paquetes/:id/pendientes/:pid', ops, asyncH(async (req, res) => {
    const p = await uno(req.params.id); if (p.estado === 'sustituido') throw fallo(409, 'Hay una revisión posterior');
    const r = ['hecho', 'aceptado'].includes(req.body?.resuelto) ? req.body.resuelto : null; const nota = txt(req.body?.nota, 500);
    if (r === 'aceptado' && !nota) throw fallo(400, 'Para seguir sin resolverlo, escribe por qué');
    if (!r && p.estado === 'valido') throw fallo(409, 'El paquete ya está dado por válido');
    await query('UPDATE paquete_pendientes SET resuelto = $3, nota = $4, resuelto_por = $5, resuelto_en = CASE WHEN $3::text IS NULL THEN NULL ELSE now() END WHERE id = $1 AND paquete_id = $2', [Number(req.params.pid), p.id, r, nota, r ? req.usuario.id : null]);
    res.json(await uno(p.id));
  }));
  app.post('/api/paquetes/:id/direccion', asyncH(async (req, res) => {
    if (!esDireccion(req.usuario)) throw fallo(403, 'Esto lo aprueba Dirección');
    const p = await borrador(req.params.id); await query('UPDATE paquetes SET direccion_por = $2, direccion_en = now(), direccion_nota = $3 WHERE id = $1', [p.id, req.usuario.id, txt(req.body?.nota, 500)]); res.json(await uno(p.id));
  }));
  app.put('/api/proyectos/:id/paquete-direccion', ops, asyncH(async (req, res) => {
    await query('UPDATE proyectos SET paquete_direccion = $2 WHERE id = $1', [Number(req.params.id), !!req.body?.exige]); res.json({ ok: true });
  }));
  app.post('/api/paquetes/:id/validar', ops, asyncH(async (req, res) => { const p = await validar(Number(req.params.id), req.usuario, txt(req.body?.nota, 500)); res.json({ ...(await uno(p.id)), ot_cerrada: p.ot_cerrada }); }));
  // liberar (o retener) un archivo de corte de un paquete ya válido; con algo pendiente, con nota
  app.post('/api/paquetes/:id/archivos/:fid/liberar', ops, asyncH(async (req, res) => {
    const p = await uno(req.params.id); const a = p.archivos.find((x) => x.id === Number(req.params.fid) && x.uso === 'corte'); if (!a) throw fallo(404, 'Ese archivo no es de corte');
    if (p.estado !== 'valido') throw fallo(409, 'Antes hay que dar el paquete por válido');
    const si = req.body?.liberado !== false; const nota = txt(req.body?.nota, 500);
    if (si && a.frena.length && !nota) throw fallo(400, `Tiene algo pendiente (${a.frena[0]}): escribe por qué se libera`);
    await query('UPDATE paquete_archivos SET liberado_en = CASE WHEN $2 THEN now() ELSE NULL END, liberado_por = $3, liberado_nota = $4 WHERE id = $1', [a.id, si, req.usuario.id, nota]); res.json(await uno(p.id));
  }));
  app.delete('/api/paquetes/:id', editar, asyncH(async (req, res) => { const p = await borrador(req.params.id); await query('DELETE FROM paquetes WHERE id = $1', [p.id]); res.json({ ok: true }); }));

  /* bajar */
  app.get('/api/paquetes/:id/corte.zip', ver, asyncH(async (req, res) => {
    const p = await uno(req.params.id); if (p.estado !== 'valido') throw fallo(409, p.estado === 'borrador' ? 'Todavía no es válido para fabricar' : 'Hay una revisión posterior');
    const xs = p.archivos.filter((a) => a.uso === 'corte' && a.liberado_en); if (!xs.length) throw fallo(404, 'No hay nada liberado para cortar');
    const z = new (require('jszip'))(); const nom = nombresCorte(xs.map((a) => a.ruta)); xs.forEach((a, i) => z.file(nom[i], leerObj(a)));
    // lo que el nombre del DXF no dice: material, espesor, unidades y avisos, para quien corta
    z.file('LEEME.txt', `\ufeff${[`Corte de la OT ${p.ot}, revisión ${p.rev_txt}. Sustituye a cualquier revisión anterior.`, 'Medidas en milímetros, escala 1:1, sin compensar la herramienta.', '', ...xs.flatMap((a, i) => [nom[i], ...[a.detalle.material && `Material: ${a.detalle.material}`,
      a.detalle.espesor && `Espesor: ${String(a.detalle.espesor).replace('.', ',')} mm`, a.detalle.piezas && `Piezas: ${a.detalle.piezas}`, a.detalle.unidades > 1 && `Unidades: ${a.detalle.unidades}`, a.detalle.nota].filter(Boolean).map((l) => `  ${l}`), ''])].join('\r\n')}`);
    res.setHeader('Content-Type', 'application/zip'); res.setHeader('Content-Disposition', `attachment; filename="Corte_${p.ot}_R${p.rev_txt.replace(/[^\w.-]/g, '')}.zip"`); res.send(await z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
  }));
  app.get('/api/paquetes/:id/archivos/:fid', ver, asyncH(async (req, res) => {
    const { rows: [a] } = await query('SELECT ruta, huella FROM paquete_archivos WHERE id = $1 AND paquete_id = $2', [Number(req.params.fid) || 0, Number(req.params.id) || 0]); if (!a) throw fallo(404, 'Ese archivo no existe');
    // solo los PDF y las fotos se abren en el navegador; lo demás (HTML, SVG…) se descarga, nunca se ejecuta aquí
    const tipo = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' }[ext(a.ruta)];
    res.setHeader('Content-Type', tipo || 'application/octet-stream'); res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('Content-Disposition', `${tipo ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(path.posix.basename(a.ruta))}`); res.send(leerObj(a));
  }));

  app.get('/api/tareas/:id/listo', ver, asyncH(async (req, res) => res.json((await listo.deTareas([Number(req.params.id) || 0])).get(Number(req.params.id)) || null)));
}

// nombre de cada archivo dentro del ZIP de corte: el suyo; si dos se llaman igual (3mm/P1.dxf y 5mm/P1.dxf), con su carpeta
// delante, para que ninguna pieza tape a otra
function nombresCorte(rutas) {
  const b = (r) => path.posix.basename(r); const n = new Map(); for (const r of rutas) n.set(b(r).toLowerCase(), (n.get(b(r).toLowerCase()) || 0) + 1);
  const usados = new Set(rutas.filter((r) => n.get(b(r).toLowerCase()) === 1).map((r) => b(r).toLowerCase()));
  return rutas.map((r) => {
    if (n.get(b(r).toLowerCase()) === 1) return b(r);
    const p = r.split('/').filter(Boolean); let x = ''; for (let k = 2; k <= p.length; k++) { x = p.slice(-k).join('_'); if (rutas.filter((q) => q.split('/').filter(Boolean).slice(-k).join('_').toLowerCase() === x.toLowerCase()).length === 1 && !usados.has(x.toLowerCase())) break; }
    x = x || b(r); const base = x; for (let i = 2; usados.has(x.toLowerCase()); i++) x = base.replace(/(\.[^.]+)?$/, ` (${i})$1`); usados.add(x.toLowerCase()); return x;
  });
}
module.exports = { migrar, montar, nombresCorte, crear, uno, validar, ordenar, usoDe, clave, instrucciones, USOS };
