// Copias de seguridad y recuperación (⚙ Ajustes › Copias de seguridad). Diseño y procedimiento: docs/recuperacion.md.
//  · Qué: la base de datos (pg_dump en SQL, comprimido) y los archivos del disco (ARCHIVOS_DIR: audios, vídeos, planos,
//    correos, adjuntos): completos el día 1 de cada mes (o si no hay ninguno en 35 días) e incrementales (lo nuevo desde la
//    última copia) el resto de días.
//  · Cifradas con la contraseña de las copias (AES-256-GCM, copias-cifrado.js). La contraseña la guarda el servidor cifrada
//    (para la copia de cada noche), pero hay que tenerla también fuera: sin ella no se puede restaurar.
//  · Dónde: Google Drive de la empresa (OAuth con el permiso drive.file: solo ve lo que crea, en «Planéalo · copias de
//    seguridad») y las 2 últimas también en el propio servidor (ARCHIVOS_DIR/.copias), para restaurar rápido.
//  · Cuándo: cada noche (hora en ajustes, 02:30 de serie) y al arrancar una versión nueva. Retención en Drive: los
//    últimos 15 días, día a día, y una por mes durante 12 meses (ver retener()).
//  · Avisos: si falla, o si pasan más de 26 h sin una copia buena, aviso «copia_error» a quien tiene el permiso usuarios.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const zlib = require('zlib');
const { query } = require('./db');
const auth = require('./auth');
const { cifrar, descifrar } = require('./correo');
const { cifrarA } = require('./copias-cifrado');

const fallo = (status, msg) => Object.assign(new Error(msg), { status });
const DIR = path.resolve(process.env.ARCHIVOS_DIR || path.join(__dirname, '..', 'datos-archivos'));
const LOCAL = path.join(DIR, '.copias');
const TMP = path.join(DIR, '.copias-tmp');
const CARPETA = 'Planéalo · copias de seguridad';
const VERSION = (() => { try { return fs.readFileSync(path.join(__dirname, '..', 'public', 'version.txt'), 'utf8').trim(); } catch { return 'dev'; } })();
// Dirección pública: APP_URL o la de la petición (detrás de Plesk llega x-forwarded-proto)
const urlBase = (req) => {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/+$/, '');
  if (!req) return '';
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol).split(',')[0].trim();
  return `${proto}://${req.get('host')}`;
};
const VUELTA = '/api/copias/google/vuelta';

let esquema = null;
function preparar() {
  return (esquema ||= query(`CREATE TABLE IF NOT EXISTS copias_seguridad (
      id SERIAL PRIMARY KEY, tipo TEXT NOT NULL, clase TEXT NOT NULL, completa BOOLEAN NOT NULL DEFAULT TRUE,
      inicio TIMESTAMPTZ NOT NULL DEFAULT now(), fin TIMESTAMPTZ, estado TEXT NOT NULL DEFAULT 'haciendo',
      nombre TEXT, bytes BIGINT, md5 TEXT, drive_id TEXT, archivos INT, error TEXT, version TEXT, por TEXT)`).catch((e) => { esquema = null; throw e; }));
}
async function cfg() {
  const { rows } = await query(`SELECT valor FROM ajustes WHERE clave = 'copias'`);
  return rows[0]?.valor || {};
}
async function guardarCfg(v) {
  await query(`INSERT INTO ajustes (clave, valor) VALUES ('copias', $1) ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor`, [JSON.stringify(v)]);
}

/* ---------- Google Drive (OAuth: cliente de la empresa en Google Cloud, permiso drive.file) ---------- */
let token = null;
async function acceso(v) {
  if (token && token.v === v.google?.refresh && token.hasta > Date.now() + 60000) return token.t;
  const g = v.google || {};
  if (!g.client_id || !g.secret || !g.refresh) throw fallo(400, 'Google Drive no está conectado (⚙ Ajustes › Copias de seguridad)');
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: g.client_id, client_secret: descifrar(g.secret), refresh_token: descifrar(g.refresh), grant_type: 'refresh_token' }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw fallo(502, `Google no deja entrar (${d.error || r.status}${d.error === 'invalid_grant' ? ': vuelve a conectar Google Drive' : ''})`);
  token = { v: g.refresh, t: d.access_token, hasta: Date.now() + (d.expires_in || 3000) * 1000 };
  return token.t;
}
async function drive(v, metodo, ruta, cuerpo, base = 'https://www.googleapis.com/drive/v3') {
  const t = await acceso(v);
  const r = await fetch(`${base}${ruta}`, { method: metodo, headers: { Authorization: `Bearer ${t}`, ...(cuerpo ? { 'Content-Type': 'application/json' } : {}) }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
  if (metodo === 'DELETE' && r.status === 204) return null;
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw fallo(502, `Google Drive: ${d.error?.message || r.status}`);
  return d;
}
async function carpeta(v) {
  if (v.google?.carpeta_id) return v.google.carpeta_id;
  const d = await drive(v, 'POST', '/files?fields=id', { name: CARPETA, mimeType: 'application/vnd.google-apps.folder' });
  v.google.carpeta_id = d.id; await guardarCfg(v);
  return d.id;
}
// subida reanudable por trozos de 16 MB; comprueba el md5 que calcula Google
async function subir(v, archivo, nombre, md5) {
  const t = await acceso(v);
  const tam = fs.statSync(archivo).size;
  const ini = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,md5Checksum,size', {
    method: 'POST', headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': 'application/octet-stream', 'X-Upload-Content-Length': String(tam) },
    body: JSON.stringify({ name: nombre, parents: [await carpeta(v)], description: `Copia de Planéalo ${VERSION}` }) });
  if (!ini.ok) throw fallo(502, `Google Drive no acepta la subida (${ini.status})`);
  const url = ini.headers.get('location');
  const TROZO = 16 * 1024 * 1024; const fd = fs.openSync(archivo, 'r');
  try {
    let pos = 0; let fin = null;
    while (pos < tam || tam === 0) {
      const n = Math.min(TROZO, tam - pos); const buf = Buffer.alloc(n); fs.readSync(fd, buf, 0, n, pos);
      let r; let intento = 0;
      for (;;) {
        r = await fetch(url, { method: 'PUT', headers: { Authorization: `Bearer ${await acceso(v)}`, 'Content-Range': tam ? `bytes ${pos}-${pos + n - 1}/${tam}` : 'bytes */0' }, body: buf }).catch((e) => ({ ok: false, status: 0, e }));
        if (r.status === 308 || r.ok) break;
        if (++intento > 4) throw fallo(502, `La subida a Google Drive se cortó (${r.status || r.e?.message})`);
        await new Promise((ok) => setTimeout(ok, 2000 * intento));
      }
      pos += n;
      if (r.ok) { fin = await r.json(); break; }
      if (tam === 0) break;
    }
    if (!fin?.id) throw fallo(502, 'Google Drive no confirmó la subida');
    if (fin.md5Checksum && fin.md5Checksum !== md5) throw fallo(502, 'La copia subida a Google Drive no coincide con la local (md5)');
    return fin.id;
  } finally { fs.closeSync(fd); }
}

/* ---------- hacer la copia ---------- */
const madrid = (d = new Date()) => new Date(d.toLocaleString('en-US', { timeZone: 'Europe/Madrid' }));
const sello = (d) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
function proceso(cmd, args, opts = {}) {
  const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], ...opts });
  let err = ''; p.stderr.on('data', (b) => { err += b; });
  p.fin = new Promise((ok, mal) => { p.on('error', mal); p.on('close', (c) => (c === 0 ? ok() : mal(new Error(`${cmd}: ${err.trim().slice(-300) || `salió con ${c}`}`)))); });
  return p;
}
// lista de archivos del disco (relativos), los cambiados desde «desde» si se da; sin las carpetas de las propias copias
function listar(desde) {
  const out = [];
  const ir = (d, rel) => {
    let ents = []; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (!rel && (e.name === '.copias' || e.name === '.copias-tmp' || e.name === '.recuperar')) continue;
      const r = rel ? `${rel}/${e.name}` : e.name; const p = path.join(d, e.name);
      if (e.isDirectory()) ir(p, r);
      else if (e.isFile()) { if (!desde || fs.statSync(p).mtimeMs > desde) out.push(r); }
    }
  };
  ir(DIR, '');
  return out;
}

/* Lo que se quedó en el servidor porque Google Drive falló se vuelve a subir: antes de cada copia y, si queda algo, cada hora.
   Los archivos, todos (cada «nuevos» es un eslabón: si falta uno, sus archivos no están en ninguna otra copia de Drive);
   de la base de datos, solo la última, que ya lo lleva todo. */
const enLocal = (nombre) => !!nombre && fs.existsSync(path.join(LOCAL, nombre));
async function pendientes() {
  const { rows } = await query(`SELECT id, tipo, nombre, md5 FROM copias_seguridad WHERE estado = 'local' AND nombre IS NOT NULL
      AND (tipo = 'archivos' OR id = (SELECT max(id) FROM copias_seguridad WHERE tipo = 'bd' AND estado IN ('ok', 'local'))) ORDER BY id`);
  return rows.filter((r) => enLocal(r.nombre));
}
async function reintentar(v) {
  let n = 0;
  for (const p of await pendientes()) {
    const driveId = await subir(v, path.join(LOCAL, p.nombre), p.nombre, p.md5);
    await query(`UPDATE copias_seguridad SET estado = 'ok', drive_id = $2, error = NULL WHERE id = $1`, [p.id, driveId]); n++;
  }
  if (n) console.log(`[copias] ${n} copias que estaban pendientes, subidas a Google Drive`);
  return n;
}
/* Desde cuándo hay que copiar archivos. Solo cuenta lo que está a salvo: en Drive o, si no subió, en el servidor esperando a
   subir. Si falta un eslabón (no subió y ya no está aquí), se parte de antes de él, para que lo suyo vuelva a entrar. */
function partida(filas, conDrive, hay = enLocal) {
  const bien = (f) => f.estado === 'ok' || f.estado === 'nada' || (f.estado === 'local' && (!conDrive || hay(f.nombre)));
  let i = -1; filas.forEach((f, k) => { if (f.completa && f.estado !== 'nada' && bien(f)) i = k; });
  if (i < 0) return { completa: null, desde: null };
  let desde = filas[i].inicio; for (const f of filas.slice(i + 1)) { if (!bien(f)) break; desde = f.inicio; }
  return { completa: filas[i].inicio, desde };
}

let enMarcha = null;
async function hacer(clase, por = null) {
  if (enMarcha) throw fallo(409, 'Ya se está haciendo una copia');
  enMarcha = (async () => {
    await preparar();
    const v = await cfg();
    if (!v.clave) throw fallo(400, 'Falta la contraseña de las copias (⚙ Ajustes › Copias de seguridad)');
    const pass = descifrar(v.clave);
    const conDrive = !!v.google?.refresh;
    fs.mkdirSync(TMP, { recursive: true }); fs.mkdirSync(LOCAL, { recursive: true });
    const ahora = madrid(); const s = sello(ahora);
    const hechas = []; let driveFallo = null;
    if (conDrive) await reintentar(v).catch((e) => console.warn('[copias] pendientes de subir:', e.message));
    const una = async (tipo, completa, nombre, generar) => {
      const { rows: [r] } = await query(`INSERT INTO copias_seguridad (tipo, clase, completa, nombre, version, por) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [tipo, clase, completa, nombre, VERSION, por]);
      const archivo = path.join(TMP, nombre);
      try {
        const extra = await generar(archivo);
        if (extra?.vacia) { await query(`UPDATE copias_seguridad SET estado = 'nada', fin = now() WHERE id = $1`, [r.id]); fs.rmSync(archivo, { force: true }); return; }
        const { bytes, md5 } = extra;
        // si Google Drive falla, la copia NO se pierde: se queda en el servidor y se avisa (una vez por copia)
        let driveId = null; let errDrive = null;
        if (conDrive && !driveFallo) {
          try { driveId = await subir(v, archivo, nombre, md5); } catch (e) { errDrive = e.message; driveFallo = e.message; }
        } else if (conDrive) errDrive = driveFallo;
        // las 2 últimas de cada tipo también aquí
        fs.renameSync(archivo, path.join(LOCAL, nombre));
        const guardar = new Set(conDrive ? (await pendientes()).map((x) => x.nombre) : []);   // lo que aún no ha subido no se borra
        const locales = fs.readdirSync(LOCAL).filter((f) => f.includes(`-${tipo}-`)).sort().reverse();
        for (const f of locales.slice(tipo === 'archivos' ? 8 : 2)) if (!guardar.has(f)) fs.rmSync(path.join(LOCAL, f), { force: true });
        await query(`UPDATE copias_seguridad SET estado = $2, fin = now(), bytes = $3, md5 = $4, drive_id = $5, archivos = $6, error = $7 WHERE id = $1`,
          [r.id, driveId ? 'ok' : 'local', bytes, md5, driveId, extra.archivos || null, driveId ? null : errDrive ? `Hecha y guardada en el servidor, pero no se pudo subir a Google Drive: ${errDrive}`.slice(0, 500) : 'Sin Google Drive: solo está en el servidor']);
        hechas.push({ tipo, nombre, bytes });
      } catch (e) {
        fs.rmSync(archivo, { force: true });
        await query(`UPDATE copias_seguridad SET estado = 'error', fin = now(), error = $2 WHERE id = $1`, [r.id, e.message.slice(0, 500)]);
        throw e;
      }
    };
    // 1) base de datos
    await una('bd', true, `planealo-${s}-bd-${clase}.sql.gz.s360`, async (archivo) => {
      const p = proceso('pg_dump', ['--no-owner', '--no-privileges', '--dbname', process.env.DATABASE_URL]);
      const r = await cifrarA(p.stdout.pipe(zlib.createGzip({ level: 6 })), archivo, pass);
      await p.fin;
      return r;
    });
    /* 2) archivos del disco: completa una vez al mes (la primera copia diaria del mes, o si no hay ninguna completa en
       35 días); el resto de días, solo lo nuevo desde la última copia. Así un mes ocupa una completa + lo que entra. */
    const { rows: antes } = await query(`SELECT nombre, estado, completa, inicio FROM copias_seguridad WHERE tipo = 'archivos' AND estado IN ('ok', 'local', 'nada') ORDER BY inicio, id`);
    const ult = partida(antes, conDrive);
    const mesDe = (d) => new Date(d).toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' }).slice(0, 7);
    const completa = !ult.completa || Date.now() - new Date(ult.completa) > 35 * 86400000
      || (clase === 'diaria' && mesDe(ult.completa) !== mesDe(Date.now()));
    const desde = completa ? null : new Date(ult.desde).getTime() - 5 * 60000;
    await una('archivos', completa, `planealo-${s}-archivos-${completa ? 'completa' : 'nuevos'}.tar.gz.s360`, async (archivo) => {
      const lista = listar(desde);
      if (!lista.length) return { vacia: true };
      const ficheroLista = path.join(TMP, `lista-${s}.txt`);
      fs.writeFileSync(ficheroLista, lista.join('\n'));
      try {
        const p = proceso('tar', ['-czf', '-', '-C', DIR, '-T', ficheroLista]);
        const r = await cifrarA(p.stdout, archivo, pass);
        await p.fin;
        return { ...r, archivos: lista.length };
      } finally { fs.rmSync(ficheroLista, { force: true }); }
    });
    if (conDrive) await retener(v).catch((e) => console.warn('[copias] retención:', e.message));
    v.ultima = { en: new Date().toISOString(), clase, version: VERSION, hechas };
    if (clase === 'actualizacion' || clase === 'diaria') v.version_copiada = VERSION;
    await guardarCfg(v);
    console.log(`[copias] ${clase}: ${hechas.map((h) => `${h.nombre} (${Math.round(h.bytes / 1024)} KB)`).join(', ') || 'nada nuevo'}`);
    if (driveFallo && clase !== 'actualizacion') avisar(`Copia (${clase}) hecha y guardada en el servidor, pero no se pudo subir a Google Drive: ${driveFallo}`);
    return hechas;
  })();
  try { return await enMarcha; } catch (e) {
    console.warn('[copias] error:', e.message);
    avisar(`La copia de seguridad (${clase}) ha fallado: ${e.message}`);
    throw e;
  } finally { enMarcha = null; }
}

/* Retención en Drive
   · Base de datos (completa cada noche; comprimida ocupa poco): las diarias de los últimos 15 días y, de los 12 meses
     anteriores, la primera de cada mes. Las manuales y las de actualización (una por versión instalada), las 5
     últimas de los últimos 15 días.
   · Archivos (incrementales): para poder recuperar cualquiera de los últimos 15 días hace falta la completa de la que
     parten y todas las «nuevos» desde ella; se guardan esas. De los 12 meses anteriores, la completa de cada mes
     (es una foto de todos los archivos ese día). Las «nuevos» de meses viejos sobran y se borran. */
const RET_DIAS = 15; const RET_MESES = 12;
function planRetencion(nombres, ahora = Date.now()) {
  const fs_ = [];
  for (const n of nombres) {
    const m = n.match(/^planealo-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})-(bd|archivos)-([a-z]+)\./);
    if (!m) continue;
    const fecha = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
    fs_.push({ nombre: n, fecha, dias: (ahora - fecha) / 86400000, mes: `${m[1]}-${m[2]}`, tipo: m[6], clase: m[7] });
  }
  fs_.sort((a, b) => a.fecha - b.fecha);
  const quedan = new Set();
  const limiteMeses = new Date(ahora); limiteMeses.setMonth(limiteMeses.getMonth() - RET_MESES);
  // base de datos
  const bd = fs_.filter((f) => f.tipo === 'bd');
  for (const f of bd) if (f.clase === 'diaria' && f.dias <= RET_DIAS) quedan.add(f.nombre);
  bd.filter((f) => f.clase !== 'diaria' && f.dias <= RET_DIAS).slice(-5).forEach((f) => quedan.add(f.nombre));
  const primeraDelMes = new Map();
  for (const f of bd) if (f.fecha >= limiteMeses && !primeraDelMes.has(f.mes) && f.clase === 'diaria') primeraDelMes.set(f.mes, f);
  for (const f of bd) if (f.fecha >= limiteMeses && !primeraDelMes.has(f.mes)) primeraDelMes.set(f.mes, f);   // un mes sin diaria: la que haya
  for (const f of primeraDelMes.values()) quedan.add(f.nombre);
  // archivos: la cadena de los últimos 15 días
  const ar = fs_.filter((f) => f.tipo === 'archivos');
  const recientes = ar.filter((f) => f.dias <= RET_DIAS);
  if (recientes.length) {
    const desde = recientes[0].fecha;
    const base = [...ar].reverse().find((f) => f.clase === 'completa' && f.fecha <= desde) || ar.find((f) => f.clase === 'completa');
    const ini = base ? base.fecha : desde;
    for (const f of ar) if (f.fecha >= ini) quedan.add(f.nombre);
  }
  // archivos: una completa por mes
  const completaDelMes = new Map();
  for (const f of ar) if (f.clase === 'completa' && f.fecha >= limiteMeses && !completaDelMes.has(f.mes)) completaDelMes.set(f.mes, f);
  for (const f of completaDelMes.values()) quedan.add(f.nombre);
  return { quedan: fs_.filter((f) => quedan.has(f.nombre)).map((f) => f.nombre), borrar: fs_.filter((f) => !quedan.has(f.nombre)).map((f) => f.nombre) };
}
async function retener(v) {
  const fid = await carpeta(v);
  let fs_ = []; let pagina = null;
  do {
    const d = await drive(v, 'GET', `/files?q=${encodeURIComponent(`'${fid}' in parents and trashed = false`)}&fields=nextPageToken,files(id,name)&pageSize=1000${pagina ? `&pageToken=${pagina}` : ''}`);
    fs_ = fs_.concat(d.files || []); pagina = d.nextPageToken;
  } while (pagina);
  const { borrar } = planRetencion(fs_.map((f) => f.name));
  const ids = new Map(fs_.map((f) => [f.name, f.id]));
  for (const n of borrar) await drive(v, 'DELETE', `/files/${ids.get(n)}`).catch(() => {});
  if (borrar.length) console.log(`[copias] retención: ${borrar.length} copias antiguas borradas de Drive`);
}

function avisar(texto) {
  try {
    const N = require('./notificaciones');
    N.avisarLuego(N.conPermiso('usuarios'), 'copia_error', { titulo: '⚠ Copia de seguridad', cuerpo: texto, url: '/copias.html', tag: 'copia-error' });
  } catch (e) { console.warn('[copias] aviso:', e.message); }
}

/* ---------- programación ---------- */
let avisadoSinCopia = null; let ultimoReintento = 0;
async function revisar() {
  await preparar();
  const v = await cfg();
  if (!v.clave) return;
  const ahora = madrid();
  const [hh, mm] = String(v.hora || '02:30').split(':').map(Number);
  const hoy = ahora.toISOString().slice(0, 10);
  const { rows: [d] } = await query(`SELECT count(*)::int AS n FROM copias_seguridad WHERE clase = 'diaria' AND tipo = 'bd' AND inicio > now() - interval '20 hours' AND estado IN ('ok', 'local', 'haciendo')`);
  if (!d.n && (ahora.getHours() > hh || (ahora.getHours() === hh && ahora.getMinutes() >= mm))) { await hacer('diaria').catch(() => {}); return; }
  if (v.version_copiada !== VERSION && VERSION !== 'dev') { await hacer('actualizacion').catch(() => {}); return; }
  if (v.google?.refresh && !enMarcha && Date.now() - ultimoReintento > 3600000 && (await pendientes()).length) {
    ultimoReintento = Date.now(); enMarcha = reintentar(v); try { await enMarcha; } catch (e) { console.warn('[copias] pendientes de subir:', e.message); } finally { enMarcha = null; }
  }
  // más de 26 h sin una copia buena: aviso (una vez al día)
  const { rows: [u] } = await query(`SELECT max(fin) AS fin FROM copias_seguridad WHERE tipo = 'bd' AND estado = 'ok'`);
  if ((!u.fin || Date.now() - new Date(u.fin) > 26 * 3600000) && v.google?.refresh && avisadoSinCopia !== hoy) {
    avisadoSinCopia = hoy;
    avisar(u.fin ? `No hay copia buena en Google Drive desde ${new Date(u.fin).toLocaleString('es-ES', { timeZone: 'Europe/Madrid' })}` : 'Todavía no hay ninguna copia en Google Drive');
  }
}
function programar() {
  setTimeout(() => revisar().catch((e) => console.warn('[copias]', e.message)), 3 * 60000).unref();
  setInterval(() => revisar().catch((e) => console.warn('[copias]', e.message)), 10 * 60000).unref();
}

/* ---------- pantalla y rutas ---------- */
function publico(v, req) {
  const g = v.google || {};
  return { clave: !!v.clave, hora: v.hora || '02:30', google: { client_id: g.client_id || '', secreto: !!g.secret, conectado: !!g.refresh, email: g.email || null, carpeta_id: g.carpeta_id || null },
    redireccion: `${urlBase(req)}${VUELTA}`, ultima: v.ultima || null, version: VERSION };
}
const firmaEstado = (id) => crypto.createHmac('sha256', String(process.env.SESSION_SECRET || process.env.DATABASE_URL || 's360')).update(`copias:${id}`).digest('hex').slice(0, 32);

function montar(app, asyncH) {
  const admin = auth.permiso('usuarios');
  app.get('/api/copias', admin, asyncH(async (req, res) => {
    await preparar();
    const { rows } = await query('SELECT * FROM copias_seguridad ORDER BY id DESC LIMIT 60');
    const local = fs.existsSync(LOCAL) ? fs.readdirSync(LOCAL).sort().reverse().map((f) => ({ nombre: f, bytes: fs.statSync(path.join(LOCAL, f)).size })) : [];
    res.json({ ...publico(await cfg(), req), copias: rows, local, en_marcha: !!enMarcha });
  }));
  app.put('/api/copias', admin, asyncH(async (req, res) => {
    const b = req.body || {};
    const v = await cfg(); v.google ||= {};
    if (b.clave !== undefined) {
      const k = String(b.clave || '');
      if (k.length < 12) throw fallo(400, 'La contraseña de las copias tiene que tener al menos 12 caracteres');
      v.clave = cifrar(k); v.clave_en = new Date().toISOString(); v.clave_por = req.usuario.nombre;
    }
    if (b.hora !== undefined) { if (!/^\d{2}:\d{2}$/.test(b.hora)) throw fallo(400, 'Hora no válida'); v.hora = b.hora; }
    if (b.client_id !== undefined) { v.google.client_id = String(b.client_id).trim() || null; delete v.google.refresh; }
    if (b.secret) { v.google.secret = cifrar(String(b.secret).trim()); delete v.google.refresh; }
    if (b.desconectar) { delete v.google.refresh; delete v.google.email; token = null; }
    await guardarCfg(v);
    res.json(publico(v, req));
  }));
  app.get('/api/copias/google/conectar', admin, asyncH(async (req, res) => {
    const v = await cfg();
    if (!v.google?.client_id || !v.google?.secret) throw fallo(400, 'Primero pon el ID de cliente y el secreto de Google');
    const q = new URLSearchParams({ client_id: v.google.client_id, redirect_uri: `${urlBase(req)}${VUELTA}`, response_type: 'code', access_type: 'offline', prompt: 'consent',
      scope: 'https://www.googleapis.com/auth/drive.file', state: `${req.usuario.id}.${firmaEstado(req.usuario.id)}` });
    res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${q}`);
  }));
  app.get(VUELTA, admin, asyncH(async (req, res) => {
    const [uid, f] = String(req.query.state || '').split('.');
    if (Number(uid) !== req.usuario.id || f !== firmaEstado(uid)) throw fallo(400, 'Enlace de vuelta no válido');
    if (req.query.error) return res.redirect(`/copias.html?google=${encodeURIComponent(req.query.error)}`);
    const v = await cfg();
    const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code: String(req.query.code || ''), client_id: v.google.client_id, client_secret: descifrar(v.google.secret), redirect_uri: `${urlBase(req)}${VUELTA}`, grant_type: 'authorization_code' }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.refresh_token) return res.redirect(`/copias.html?google=${encodeURIComponent(d.error_description || d.error || 'sin_refresh')}`);
    v.google.refresh = cifrar(d.refresh_token); token = null;
    await guardarCfg(v);
    try { const a = await drive(v, 'GET', '/about?fields=user'); v.google.email = a.user?.emailAddress || null; await carpeta(v); await guardarCfg(v); } catch (e) { console.warn('[copias] google:', e.message); }
    res.redirect('/copias.html?google=ok');
  }));
  app.post('/api/copias/hacer', admin, asyncH(async (req, res) => {
    if (enMarcha) throw fallo(409, 'Ya se está haciendo una copia');
    hacer('manual', req.usuario.nombre).catch(() => {});
    res.status(202).json({ ok: true });
  }));
  // descargar una de las copias que hay en el servidor (cifrada)
  app.get('/api/copias/local/:nombre', admin, asyncH(async (req, res) => {
    const n = path.basename(req.params.nombre);
    const p = path.join(LOCAL, n);
    if (!fs.existsSync(p)) throw fallo(404, 'No está');
    res.download(p, n);
  }));
}

// para ⚙ Ajustes › Recuperar desde una copia: contraseña guardada y descarga de una copia de Drive
async function claveGuardada() { const v = await cfg(); return v.clave ? descifrar(v.clave) : null; }
async function bajarDeDrive(driveId, destino) {
  const v = await cfg(); const t = await acceso(v);
  const r = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveId)}?alt=media`, { headers: { Authorization: `Bearer ${t}` } });
  if (!r.ok) throw fallo(502, `Google Drive no da la copia (${r.status})`);
  const { Readable } = require('stream'); const { pipeline } = require('stream/promises');
  await pipeline(Readable.fromWeb(r.body), fs.createWriteStream(destino));
}
const enCurso = () => !!enMarcha;

module.exports = { montar, programar, hacer, planRetencion, partida, claveGuardada, bajarDeDrive, enCurso, LOCAL, preparar };
