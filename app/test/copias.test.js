/* Copias de seguridad: si Google Drive falla una noche, lo de ese día acaba subiendo; y si la copia se perdió, sus archivos vuelven a entrar */
const test = require('node:test'); const assert = require('node:assert'); const fs = require('node:fs'); const path = require('node:path'); const os = require('node:os');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'copias-')); process.env.ARCHIVOS_DIR = DIR; const C = require('../src/copias');
test('de dónde parte la copia de archivos', () => {
  const f = (inicio, estado, completa = false) => ({ inicio, estado, completa, nombre: `n${inicio}` }); const p = (xs, drive, hay = () => false) => { const r = C.partida(xs, drive, hay); return [r.completa, r.desde]; };
  assert.deepEqual(p([f(1, 'ok', true), f(2, 'ok'), f(3, 'nada')], true), [1, 3]); assert.deepEqual(p([f(1, 'ok', true), f(2, 'local'), f(3, 'ok')], true), [1, 1], 'falta un eslabón: desde antes de él');
  assert.deepEqual(p([f(1, 'ok', true), f(2, 'local'), f(3, 'ok')], true, () => true), [1, 3], 'está en el servidor esperando'); assert.deepEqual(p([f(1, 'local', true), f(2, 'ok')], true), [null, null], 'sin completa a salvo, se hace otra');
  assert.deepEqual(p([f(1, 'local', true), f(2, 'local')], false), [1, 2], 'sin Drive, lo del servidor vale'); assert.deepEqual(p([], true), [null, null]);
});
const sinDump = require('node:child_process').spawnSync('pg_dump', ['--version']).error ? 'sin pg_dump' : false;
test('Drive caído una noche', { skip: sinDump }, async (t) => {
  const { query, pool } = require('../src/db'); const { cifrar } = require('../src/correo'); const real = global.fetch; let caido = false; let nom = null; const drive = []; const { rows: [cfg0] } = await query(`SELECT valor FROM ajustes WHERE clave = 'copias'`);
  global.fetch = async (u, o = {}) => { u = String(u); const J = (j, h) => ({ ok: true, status: 200, json: async () => j, headers: new Map(h || []) }); if (u.includes('/token')) return J({ access_token: 'x', expires_in: 3600 }); if (caido) return { ok: false, status: 503, json: async () => ({}), headers: new Map() };
    if (u.includes('uploadType')) { nom = JSON.parse(o.body).name; return J({}, [['location', 'http://sube']]); } if (u === 'http://sube') { drive.push(nom); return J({ id: `i${drive.length}` }); } return J({ files: [], id: 'c' }); };
  t.after(async () => { global.fetch = real; await query('DELETE FROM copias_seguridad'); await query(`DELETE FROM ajustes WHERE clave = 'copias'`); if (cfg0) await query(`INSERT INTO ajustes (clave, valor) VALUES ('copias', $1)`, [JSON.stringify(cfg0.valor)]); await pool.end(); fs.rmSync(DIR, { recursive: true, force: true }); });
  await C.preparar(); await query('DELETE FROM copias_seguridad'); await query(`INSERT INTO ajustes (clave, valor) VALUES ('copias', $1) ON CONFLICT (clave) DO UPDATE SET valor = excluded.valor`, [JSON.stringify({ clave: cifrar('clave-de-prueba-local'), google: { client_id: 'a', secret: cifrar('b'), refresh: cifrar('c'), carpeta_id: 'c' } })]);
  // «pasa un día»: se atrasan las copias, sus archivos y lo que hay en el disco (y cada copia estrena nombre)
  const ayer = async () => { await query(`UPDATE copias_seguridad SET inicio = inicio - interval '1 day'`); for (const { id, nombre } of (await query('SELECT id, nombre FROM copias_seguridad ORDER BY id')).rows) { const n = nombre.replace(/^planealo-(?!d)/, `planealo-d${id}-`); if (n !== nombre) { if (fs.existsSync(path.join(C.LOCAL, nombre))) fs.renameSync(path.join(C.LOCAL, nombre), path.join(C.LOCAL, n)); await query('UPDATE copias_seguridad SET nombre = $2 WHERE id = $1', [id, n]); } }
    for (const f of fs.readdirSync(DIR)) if (fs.statSync(path.join(DIR, f)).isFile()) { const x = new Date(fs.statSync(path.join(DIR, f)).mtimeMs - 86400000 - 600000); fs.utimesSync(path.join(DIR, f), x, x); } };
  const ar = async () => (await query(`SELECT estado, archivos, completa FROM copias_seguridad WHERE tipo = 'archivos' ORDER BY id`)).rows.map((x) => [x.estado, x.archivos, x.completa]);
  fs.writeFileSync(path.join(DIR, 'uno.pdf'), '1'); await C.hacer('manual'); await ayer();
  fs.writeFileSync(path.join(DIR, 'dos.pdf'), '2'); caido = true; await C.hacer('manual'); assert.deepEqual((await ar())[1], ['local', 1, false]); await ayer(); caido = false;
  fs.writeFileSync(path.join(DIR, 'tres.pdf'), '3'); const n = drive.length; await C.hacer('manual'); assert.deepEqual(await ar(), [['ok', 2, true], ['ok', 1, false], ['ok', 1, false]]); assert.equal(drive.length - n, 4, 'la base de datos y los archivos pendientes, y los de hoy'); await ayer();
  // otra vez, pero la copia pendiente ya no está en el servidor: la siguiente recoge también lo de aquel día
  fs.writeFileSync(path.join(DIR, 'cuatro.pdf'), '4'); caido = true; await C.hacer('manual'); await ayer(); caido = false; for (const f of fs.readdirSync(C.LOCAL)) fs.rmSync(path.join(C.LOCAL, f)); fs.writeFileSync(path.join(DIR, 'cinco.pdf'), '5'); await C.hacer('manual'); assert.deepEqual((await ar()).slice(3), [['local', 1, false], ['ok', 2, false]]);
});
