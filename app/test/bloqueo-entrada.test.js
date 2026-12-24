/* 🔒 Bloqueo por intentos fallidos: se quita desde Usuarios, y los fallos viejos no se suman */
const test = require('node:test'); const assert = require('node:assert'); const h = require('./ayuda');
test('bloquea, dice cuánto falta y un administrador lo desbloquea', async (t) => {
  await h.arrancar(); const { query, pool } = require('../src/db'); t.after(() => { h.parar(); return pool.end(); });
  const adm = await h.crearUsuario('adm-bl@pruebas.local', 'admin'); await h.crearUsuario('op-bl@pruebas.local', 'operaciones');
  const id = (await query(`SELECT id FROM usuarios WHERE email = 'op-bl@pruebas.local'`)).rows[0].id;
  const entrar = (password) => h.pedir('POST', '/api/login', { cuerpo: { email: 'op-bl@pruebas.local', password } });
  for (let i = 0; i < 5; i++) assert.equal((await entrar('mala')).status, 401);
  assert.equal((await entrar('mala')).status, 429);
  const mins = async () => (await h.pedir('GET', '/api/usuarios', { cookie: adm })).json.usuarios.find((u) => u.id === id).bloqueado_min; assert.ok(await mins() > 10);
  const op = await h.crearUsuario('op2-bl@pruebas.local', 'operaciones'); assert.equal((await h.pedir('POST', `/api/usuarios/${id}/desbloquear`, { cookie: op })).status, 403);
  assert.equal((await h.pedir('POST', `/api/usuarios/${id}/desbloquear`, { cookie: adm })).status, 200); assert.equal(await mins(), 0); assert.equal((await entrar('mala')).status, 401);
});
test('los fallos de hace más de un cuarto de hora no cuentan', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1e12 }); const a = require('../src/auth');
  for (let i = 0; i < 4; i++) a.anotarFallo('email:x'); t.mock.timers.tick(16 * 60e3); a.anotarFallo('email:x'); assert.equal(a.bloqueado('email:x'), 0);
  for (let i = 0; i < 4; i++) a.anotarFallo('email:x'); assert.equal(a.bloqueado('email:x'), 15);
});
