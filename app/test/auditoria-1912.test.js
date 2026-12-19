// 🔒 Auditoría de seguridad del 19/12/2026: que no vuelvan los fallos que se arreglaron.
// Solo datos inventados: el repositorio es público.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./ayuda');

let adm; let comercial; let operario; let recursoOp; let query;
before(async () => {
  await h.arrancar();
  ({ query } = require('../src/db'));
  adm = await h.entrar(h.ADMIN.email, h.ADMIN.password);
  const { rows: [r] } = await query(`INSERT INTO recursos (tipo, nombre, activo) VALUES ('operario', 'Operario auditoría', TRUE)
    ON CONFLICT (tipo, nombre) DO UPDATE SET activo = TRUE RETURNING id`);
  recursoOp = r.id;
  operario = await h.crearUsuario('operario-auditoria@pruebas.local', 'operario', undefined, recursoOp);
  comercial = await h.crearUsuario('comercial-auditoria@pruebas.local', 'comercial');
});
after(async () => { h.parar(); await require('../src/db').pool.end().catch(() => {}); });

const archivo = async (refTipo, refId = 1, creadoPor = null) => (await query(
  `INSERT INTO archivos (tipo, bytes, nombre, datos, ref_tipo, ref_id, creado_por) VALUES ('application/pdf', 4, 'x.pdf', '\\x25504446', $1, $2, $3) RETURNING id`,
  [refTipo, refId, creadoPor])).rows[0].id;

// H-01
test('un comercial no descarga archivos de RRHH ni justificantes de otros', async () => {
  const abiertos = [];
  for (const t of ['rrhh_formacion', 'rrhh_gestoria', 'rrhh_otro', 'rrhh_firma', 'ausencia', 'rrhh_cv', 'rrhh_baja', 'documento']) {
    const x = await h.pedir('GET', `/api/archivos/${await archivo(t)}`, { cookie: comercial });
    if (x.status === 200) abiertos.push(t);
  }
  assert.deepEqual(abiertos, [], `Un comercial descarga: ${abiertos.join(', ')}`);
});

test('el administrador sí los descarga, y un comunicado lo ve la oficina', async () => {
  assert.equal((await h.pedir('GET', `/api/archivos/${await archivo('rrhh_formacion')}`, { cookie: adm })).status, 200);
  assert.equal((await h.pedir('GET', `/api/archivos/${await archivo('rrhh_comunicado')}`, { cookie: comercial })).status, 200);
});

// H-06
test('las ausencias de otros llegan sin motivo, notas ni justificante a quien no gestiona personas', async () => {
  await query(`INSERT INTO ausencias (recurso_id, tipo, desde, hasta, notas) VALUES ($1, 'baja', '2026-03-02', '2026-03-06', 'Nota privada de prueba')`, [recursoOp]);
  const c = await h.pedir('GET', '/api/ausencias?anio=2026', { cookie: comercial });
  assert.equal(c.status, 200);
  const suya = c.json.find((a) => a.recurso_id === recursoOp && a.desde.startsWith('2026-03-02'));
  assert.ok(suya, 'el comercial debería ver que no está');
  assert.equal(suya.tipo, 'ausencia');
  assert.equal(suya.notas, null);
  assert.deepEqual(suya.archivos, []);
  const a = await h.pedir('GET', '/api/ausencias?anio=2026', { cookie: adm });
  assert.equal(a.json.find((x) => x.recurso_id === recursoOp && x.desde.startsWith('2026-03-02')).tipo, 'baja');
});

// H-10
test('las subidas se rechazan si el contenido no es lo que dice el tipo', async () => {
  const subir = async (tipo, cuerpo) => (await fetch(`${h.BASE}/api/archivos`, {
    method: 'POST', headers: { 'Content-Type': tipo, cookie: comercial }, body: cuerpo })).status;
  assert.equal(await subir('application/pdf', Buffer.from('MZ\x90\x00 programa')), 415);
  assert.equal(await subir('image/png', Buffer.from('no es una imagen')), 415);
  assert.equal(await subir('text/html', '<script>alert(1)</script>'), 415);
  assert.equal(await subir('application/pdf', Buffer.from('%PDF-1.7\n%prueba')), 201);
  assert.equal(await subir('text/plain', 'una nota de texto'), 201);
});

// H-12
test('una fecha imposible es un error del que pide (400), no del servidor (500)', async () => {
  const quinientos = [];
  for (const r of ['/api/ausencias?desde=2026-13-45', '/api/gantt?desde=2026-13-45', '/api/tablero?desde=2026-13-45', '/api/avisos-ausencia?desde=2026-13-45']) {
    const x = await h.pedir('GET', r, { cookie: adm });
    if (x.status === 500) quinientos.push(r);
  }
  assert.deepEqual(quinientos, []);
});

// H-15
test('las rutas de planos entran en el barrido', () => {
  const r = h.rutas().map((x) => x.ruta);
  assert.ok(r.includes('/api/planos/rev/1/archivo') && r.includes('/api/mi-dia/planos/rev/1/archivo'));
});

// H-02
test('ninguna clave de cifrado queda en el repositorio', () => {
  const { execSync } = require('child_process');
  const enGit = execSync('git ls-files', { cwd: require('path').join(__dirname, '..', '..') }).toString().split('\n');
  assert.deepEqual(enGit.filter((f) => /(^|\/)(\.clave-correo|\.env)$/.test(f)), []);
});
