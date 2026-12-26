// 🔒 Pruebas de seguridad: nadie de fuera entra, cada rol ve solo lo suyo y las protecciones del navegador están puestas.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./ayuda');

let adm; let operario; let comercial; let todas;
before(async () => {
  await h.arrancar();
  adm = await h.entrar(h.ADMIN.email, h.ADMIN.password);
  const { query } = require('../src/db');
  const { rows: [r] } = await query(`INSERT INTO recursos (tipo, nombre, activo) VALUES ('operario', 'Operario de pruebas', TRUE) ON CONFLICT (tipo, nombre) DO UPDATE SET activo = TRUE RETURNING id`);
  operario = await h.crearUsuario('operario@pruebas.local', 'operario', undefined, r.id);
  comercial = await h.crearUsuario('comercial@pruebas.local', 'comercial');
  todas = h.rutas();
});
after(async () => { h.parar(); await require('../src/db').pool.end().catch(() => {}); });

// Lo único que responde sin sesión (enlaces públicos con código, entrar, salud, OAuth de la IA)
const PUBLICAS = [
  /^\/health$/, /^\/\.well-known\//, /^\/oauth\//, /^\/mcp$/, /^\/e\/1$/, /^\/compartir$/,
  /^\/api\/(login|login\/2fa|logout|recuperar|restablecer(\/1)?)$/, /^\/api\/pin\//,
  /^\/api\/(aceptar|oferta|seguimiento-ext|transporte|incidencia|pedido-transporte|doc-sub|recepcion|empleo)\b/,
];

test('sin sesión no responde ninguna ruta interna', async () => {
  const abiertas = [];
  for (const r of todas) {
    if (PUBLICAS.some((p) => p.test(r.ruta))) continue;
    const x = await h.pedir(r.metodo, r.ruta);
    if (![401, 404].includes(x.status)) abiertas.push(`${r.metodo} ${r.ruta} → ${x.status} (${r.archivo})`);
  }
  assert.deepEqual(abiertas, [], `Rutas que responden sin sesión:\n${abiertas.join('\n')}`);
});

test('los enlaces públicos no aceptan un código inventado', async () => {
  for (const ruta of ['/api/aceptar/1', '/api/empleo/o/inventado', '/api/empleo/c/inventado', '/api/oferta/1']) {
    const x = await h.pedir('GET', ruta);
    assert.ok([400, 401, 403, 404].includes(x.status), `${ruta} → ${x.status}`);
  }
});

// Lo que un operario (solo «Mi día») puede leer
const OPERARIO = [/^\/api\/(biblioteca|agenda(\/personas)?|citas\/\d+|reuniones\/opciones|me|eventos|mi-dia(\/.*)?|capturas\/(mias|opciones)|compras-locales\/(mias|opciones|tareas)|push\/(clave|preferencias)|inventario\/.*|lista-pendientes(\/resumen)?|rrhh\/mio(\/.*)?|me\/2fa|archivos\/1|piezas\/1)$/, /^\/health$/, /^\/\.well-known\//, /^\/e\/1$/];

test('un operario solo lee lo suyo', async () => {
  const de_mas = [];
  for (const r of todas.filter((x) => x.metodo === 'GET')) {
    const x = await h.pedir('GET', r.ruta, { cookie: operario });
    if (x.status === 200 && !OPERARIO.some((p) => p.test(r.ruta))) de_mas.push(`${r.ruta} (${r.archivo})`);
  }
  assert.deepEqual(de_mas, [], `Un operario lee de más:\n${de_mas.join('\n')}`);
});

test('un comercial no entra en administración, costes, RRHH ni ajustes', async () => {
  const sensibles = ['/api/usuarios', '/api/ajustes/correo', '/api/buzones', '/api/contabilidad', '/api/copias', '/api/costes/proyectos', '/api/costes-docs',
    '/api/ia/proveedores', '/api/ia/claves', '/api/integraciones', '/api/personal', '/api/rrhh/candidatos', '/api/rrhh/ajustes', '/api/seguridad/ajustes'];
  const abiertas = [];
  for (const ruta of sensibles) {
    const x = await h.pedir('GET', ruta, { cookie: comercial });
    if (x.status === 200) abiertas.push(ruta);
  }
  assert.deepEqual(abiertas, []);
});

test('el coste por hora solo lo ve quien lleva costes o recursos', async () => {
  const c = await h.pedir('GET', '/api/recursos', { cookie: comercial });
  assert.equal(c.status, 200);
  assert.ok(c.json.every((r) => !('coste_hora' in r)), 'el comercial ve coste_hora');
  const a = await h.pedir('GET', '/api/recursos', { cookie: adm });
  assert.ok(a.json.some((r) => 'coste_hora' in r), 'el administrador no ve coste_hora');
});

test('cabeceras de seguridad del navegador', async () => {
  const x = await h.pedir('GET', '/login.html');
  assert.equal(x.headers.get('x-frame-options'), 'SAMEORIGIN');
  assert.match(x.headers.get('content-security-policy') || '', /frame-ancestors 'self'/);
  assert.equal(x.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(x.headers.get('referrer-policy'));
  assert.match(x.headers.get('permissions-policy') || '', /microphone=\(self\)/);
  assert.equal(x.headers.get('x-powered-by'), null);
});

test('la cookie de sesión es HttpOnly y SameSite, y Secure cuando se entra por HTTPS', async () => {
  const r = await fetch(`${h.BASE}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-Proto': 'https' }, body: JSON.stringify(h.ADMIN) });
  const c = r.headers.get('set-cookie') || '';
  assert.match(c, /HttpOnly/); assert.match(c, /SameSite=Lax/); assert.match(c, /Secure/);
});

test('se bloquea tras varios intentos de contraseña fallidos', async () => {
  let ultimo;
  for (let i = 0; i < 12; i++) ultimo = await h.pedir('POST', '/api/login', { cuerpo: { email: 'nadie@pruebas.local', password: `mal${i}` } });
  assert.equal(ultimo.status, 429);
});

test('verificación en dos pasos: sin el código no hay sesión', async () => {
  const dp = require('../src/dos-pasos');
  const usuario = await h.crearUsuario('dospasos@pruebas.local', 'comercial');
  assert.equal((await h.pedir('PUT', '/api/seguridad/ajustes', { cookie: adm, cuerpo: { dos_pasos: 'opcional' } })).status, 200);
  const ini = await h.pedir('POST', '/api/me/2fa/iniciar', { cookie: usuario });
  const act = await h.pedir('POST', '/api/me/2fa/activar', { cookie: usuario, cuerpo: { codigo: dp.totp(ini.json.secreto, Math.floor(Date.now() / 30000)) } });
  assert.equal(act.json.codigos_recuperacion.length, 10);
  const l = await fetch(`${h.BASE}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'dospasos@pruebas.local', password: 'Pruebas-Usuario-123' }) });
  const j = await l.json();
  assert.equal(j.dos_pasos, 'codigo'); assert.equal(l.headers.get('set-cookie'), null);
  assert.equal((await h.pedir('POST', '/api/login/2fa', { cuerpo: { reto: j.reto, codigo: '000000' } })).status, 400);
  const ok = await fetch(`${h.BASE}/api/login/2fa`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reto: j.reto, codigo: act.json.codigos_recuperacion[0] }) });
  assert.equal(ok.status, 200); assert.ok(ok.headers.get('set-cookie'));
  await h.pedir('PUT', '/api/seguridad/ajustes', { cookie: adm, cuerpo: { dos_pasos: 'desactivada' } });
});

test('archivos subidos: solo tipos seguros', async () => {
  for (const tipo of ['text/html', 'image/svg+xml', 'application/javascript']) {
    const r = await fetch(`${h.BASE}/api/archivos`, { method: 'POST', headers: { 'Content-Type': tipo, cookie: adm }, body: '<script>alert(1)</script>' });
    assert.ok([400, 415].includes(r.status), `${tipo} → ${r.status}`);
  }
});
