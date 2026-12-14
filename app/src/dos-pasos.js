// 🔐 Verificación en dos pasos (2FA) con una app de códigos (Google Authenticator, Microsoft Authenticator, 1Password…).
// Configurable en Usuarios › Seguridad: desactivada, opcional (cada uno la activa en Mi cuenta) u obligatoria para
// unos roles. Códigos TOTP de 6 cifras cada 30 s (RFC 6238) y 10 códigos de recuperación de un solo uso.
// No afecta a la entrada con PIN (dispositivos autorizados) ni a las claves de la IA.
const crypto = require('crypto');
const { query } = require('./db');

const fallo = (status, msg) => Object.assign(new Error(msg), { status });
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

function base32(buf) {
  let bits = 0; let val = 0; let out = '';
  for (const b of buf) { val = (val << 8) | b; bits += 8; while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += B32[(val << (5 - bits)) & 31];
  return out;
}
function desBase32(s) {
  const t = String(s).toUpperCase().replace(/[^A-Z2-7]/g, ''); let bits = 0; let val = 0; const out = [];
  for (const c of t) { val = (val << 5) | B32.indexOf(c); bits += 5; if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(out);
}
function totp(secreto, paso) {
  const m = Buffer.alloc(8); m.writeBigUInt64BE(BigInt(paso));
  const h = crypto.createHmac('sha1', desBase32(secreto)).update(m).digest();
  const o = h[h.length - 1] & 15;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1e6)).padStart(6, '0');
}
// devuelve el paso de tiempo que coincide (±1 = ±30 s de margen) o null
function comprobar(secreto, codigo, ultimoPaso) {
  const c = String(codigo || '').replace(/\D/g, '');
  if (c.length !== 6) return null;
  const ahora = Math.floor(Date.now() / 30000);
  for (const d of [0, -1, 1]) {
    const p = ahora + d;
    if (ultimoPaso != null && p <= ultimoPaso) continue;   // un código no vale dos veces
    if (crypto.timingSafeEqual(Buffer.from(totp(secreto, p)), Buffer.from(c))) return p;
  }
  return null;
}
const codigosRecuperacion = () => Array.from({ length: 10 }, () => crypto.randomBytes(5).toString('hex').replace(/(.{5})/, '$1-'));

let listo = null;
const preparar = () => (listo ||= (async () => {
  await query(`CREATE TABLE IF NOT EXISTS usuarios_2fa (usuario_id INT PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE, secreto TEXT NOT NULL,
    recuperacion TEXT[] NOT NULL DEFAULT '{}', activado TIMESTAMPTZ NOT NULL DEFAULT now(), ultimo_paso BIGINT, ultimo_uso TIMESTAMPTZ)`);
})().catch((e) => { listo = null; throw e; }));

async function ajustes() {
  const { rows } = await query(`SELECT valor FROM ajustes WHERE clave = 'seguridad'`);
  let v = {}; try { v = rows.length ? (typeof rows[0].valor === 'string' ? JSON.parse(rows[0].valor) : rows[0].valor) : {}; } catch { v = {}; }
  return { dos_pasos: 'desactivada', roles: [], ...v };   // desactivada | opcional | obligatoria
}
// ¿se le exige a este usuario? (obligatoria y uno de sus roles está en la lista; lista vacía = todos)
async function obligatoriaPara(usuarioId) {
  const a = await ajustes();
  if (a.dos_pasos !== 'obligatoria') return false;
  if (!a.roles?.length) return true;
  const { rows: [u] } = await query('SELECT rol, roles_extra FROM usuarios WHERE id = $1', [usuarioId]);
  return !!u && [u.rol, ...(u.roles_extra || [])].some((r) => a.roles.includes(r));
}
async function deUsuario(usuarioId) { await preparar(); return (await query('SELECT * FROM usuarios_2fa WHERE usuario_id = $1', [usuarioId])).rows[0] || null; }

/* ---------- retos de entrada (después de la contraseña, 5 minutos) ---------- */
const retos = new Map();
function nuevoReto(usuarioId, tipo, extra = {}) {
  for (const [k, r] of retos) if (r.expira < Date.now()) retos.delete(k);
  const t = crypto.randomBytes(24).toString('base64url');
  retos.set(sha(t), { usuarioId, tipo, intentos: 0, expira: Date.now() + 5 * 60e3, ...extra });
  return t;
}
async function qrDe(email, secreto) {
  const emisor = 'Planéalo';
  const url = `otpauth://totp/${encodeURIComponent(`${emisor}:${email}`)}?secret=${secreto}&issuer=${encodeURIComponent(emisor)}&algorithm=SHA1&digits=6&period=30`;
  return { otpauth: url, qr: await require('qrcode').toDataURL(url, { margin: 1, width: 220 }) };
}

// Lo llama el login (y el restablecer contraseña) cuando la contraseña es buena:
// sin 2FA → null (se crea la sesión); con 2FA → lo que tiene que mandar el navegador
async function paraEntrar(usuarioId) {
  await preparar();
  const a = await ajustes();
  if (a.dos_pasos === 'desactivada') return null;
  const t = await deUsuario(usuarioId);
  if (t) return { dos_pasos: 'codigo', reto: nuevoReto(usuarioId, 'codigo') };
  if (!(await obligatoriaPara(usuarioId))) return null;
  // obligatoria y aún no la tiene: la configura ahora para poder entrar
  const secreto = base32(crypto.randomBytes(20));
  const { rows: [u] } = await query('SELECT email FROM usuarios WHERE id = $1', [usuarioId]);
  return { dos_pasos: 'alta', reto: nuevoReto(usuarioId, 'alta', { secreto }), secreto, ...(await qrDe(u.email, secreto)) };
}

async function activar(usuarioId, secreto, paso) {
  const codigos = codigosRecuperacion();
  await query(`INSERT INTO usuarios_2fa (usuario_id, secreto, recuperacion, ultimo_paso, activado) VALUES ($1,$2,$3,$4,now())
    ON CONFLICT (usuario_id) DO UPDATE SET secreto = $2, recuperacion = $3, ultimo_paso = $4, activado = now()`, [usuarioId, require('./correo').cifrar(secreto), codigos.map(sha), paso]);
  return codigos;
}
// comprueba un código de la app o uno de recuperación de un usuario con 2FA
async function verificar(usuarioId, codigo) {
  const t = await deUsuario(usuarioId);
  if (!t) return false;
  const paso = comprobar(require('./correo').descifrar(t.secreto), codigo, t.ultimo_paso == null ? null : Number(t.ultimo_paso));
  if (paso != null) { await query('UPDATE usuarios_2fa SET ultimo_paso = $2, ultimo_uso = now() WHERE usuario_id = $1', [usuarioId, paso]); return true; }
  const h = sha(String(codigo || '').trim().toLowerCase());
  const { rowCount } = await query(`UPDATE usuarios_2fa SET recuperacion = array_remove(recuperacion, $2), ultimo_uso = now() WHERE usuario_id = $1 AND $2 = ANY(recuperacion)`, [usuarioId, h]);
  return rowCount > 0;
}

function montarPublico(app, asyncH) {
  const auth = require('./auth');
  // segundo paso de la entrada
  app.post('/api/login/2fa', asyncH(async (req, res) => {
    const k = sha(String(req.body?.reto || ''));
    const r = retos.get(k);
    if (!r || r.expira < Date.now()) { retos.delete(k); throw fallo(401, 'Ha caducado: vuelve a escribir tu contraseña'); }
    const claves = [`2fa:${r.usuarioId}`, `ip:${req.ip}`];
    const min = auth.bloqueado(...claves);
    if (min) throw fallo(429, `Demasiados intentos. Prueba dentro de ${min} min.`);
    let codigos = null;
    if (r.tipo === 'alta') {
      const paso = comprobar(r.secreto, req.body?.codigo, null);
      if (paso == null) { auth.anotarFallo(...claves); if (++r.intentos >= 5) retos.delete(k); throw fallo(400, 'El código no es correcto. Mira la app y escribe el que sale ahora.'); }
      codigos = await activar(r.usuarioId, r.secreto, paso);
    } else if (!(await verificar(r.usuarioId, req.body?.codigo))) {
      auth.anotarFallo(...claves); if (++r.intentos >= 5) retos.delete(k);
      throw fallo(400, 'El código no es correcto');
    }
    retos.delete(k);
    auth.anotarAcierto(`2fa:${r.usuarioId}`);
    await auth.crearSesion(res, r.usuarioId);
    res.json({ ok: true, codigos_recuperacion: codigos });
  }));
}

function montar(app, asyncH) {
  const auth = require('./auth');
  const P = async (req, res, next) => { try { await preparar(); next(); } catch (e) { next(e); } };
  const pendientes = new Map();   // alta desde Mi cuenta: secreto propuesto hasta que se confirma
  app.get('/api/me/2fa', P, asyncH(async (req, res) => {
    const a = await ajustes(); const t = await deUsuario(req.usuario.id);
    res.json({ modo: a.dos_pasos, activa: !!t, desde: t?.activado || null, recuperacion_quedan: t?.recuperacion?.length || 0, obligatoria: await obligatoriaPara(req.usuario.id) });
  }));
  app.post('/api/me/2fa/iniciar', P, asyncH(async (req, res) => {
    const a = await ajustes();
    if (a.dos_pasos === 'desactivada') throw fallo(400, 'La verificación en dos pasos no está activada en la empresa');
    const secreto = base32(crypto.randomBytes(20));
    pendientes.set(req.usuario.id, { secreto, expira: Date.now() + 10 * 60e3 });
    res.json({ secreto, ...(await qrDe(req.usuario.email, secreto)) });
  }));
  app.post('/api/me/2fa/activar', P, asyncH(async (req, res) => {
    const p = pendientes.get(req.usuario.id);
    if (!p || p.expira < Date.now()) throw fallo(400, 'Ha caducado: vuelve a empezar');
    const paso = comprobar(p.secreto, req.body?.codigo, null);
    if (paso == null) throw fallo(400, 'El código no es correcto. Mira la app y escribe el que sale ahora.');
    pendientes.delete(req.usuario.id);
    res.json({ codigos_recuperacion: await activar(req.usuario.id, p.secreto, paso) });
  }));
  app.post('/api/me/2fa/codigos', P, asyncH(async (req, res) => {
    if (!(await verificar(req.usuario.id, req.body?.codigo))) throw fallo(400, 'El código no es correcto');
    const codigos = codigosRecuperacion();
    await query('UPDATE usuarios_2fa SET recuperacion = $2 WHERE usuario_id = $1', [req.usuario.id, codigos.map(sha)]);
    res.json({ codigos_recuperacion: codigos });
  }));
  app.post('/api/me/2fa/desactivar', P, asyncH(async (req, res) => {
    if (await obligatoriaPara(req.usuario.id)) throw fallo(400, 'En tu puesto es obligatoria: no se puede quitar');
    const { rows: [u] } = await query('SELECT password_hash FROM usuarios WHERE id = $1', [req.usuario.id]);
    if (!auth.verificarPassword(String(req.body?.password || ''), u.password_hash)) throw fallo(400, 'La contraseña no es correcta');
    if (!(await verificar(req.usuario.id, req.body?.codigo))) throw fallo(400, 'El código no es correcto');
    await query('DELETE FROM usuarios_2fa WHERE usuario_id = $1', [req.usuario.id]);
    res.json({ ok: true });
  }));
  // administración
  const admin = auth.permiso('usuarios');
  app.get('/api/seguridad/ajustes', P, admin, asyncH(async (req, res) => {
    const { rows } = await query(`SELECT u.id, u.nombre, u.email, u.rol, (t.usuario_id IS NOT NULL) AS con_2fa, t.ultimo_uso FROM usuarios u LEFT JOIN usuarios_2fa t ON t.usuario_id = u.id WHERE u.activo ORDER BY u.nombre`);
    const { rows: roles } = await query('SELECT clave, nombre FROM roles ORDER BY nombre');
    res.json({ ajustes: await ajustes(), usuarios: rows, roles });
  }));
  app.put('/api/seguridad/ajustes', P, admin, asyncH(async (req, res) => {
    const b = req.body || {};
    const modo = ['desactivada', 'opcional', 'obligatoria'].includes(b.dos_pasos) ? b.dos_pasos : 'desactivada';
    const roles = (Array.isArray(b.roles) ? b.roles : []).map(String).slice(0, 40);
    // no dejar fuera a quien la está configurando: si la hace obligatoria para su rol, tiene que tenerla ya
    if (modo === 'obligatoria' && !(await deUsuario(req.usuario.id))) {
      const { rows: [u] } = await query('SELECT rol, roles_extra FROM usuarios WHERE id = $1', [req.usuario.id]);
      if (!roles.length || [u.rol, ...(u.roles_extra || [])].some((r) => roles.includes(r))) throw fallo(400, 'Actívala primero en tu cuenta (Mi cuenta › Verificación en dos pasos): si no, la próxima vez tendrás que configurarla al entrar');
    }
    await query(`INSERT INTO ajustes (clave, valor) VALUES ('seguridad', $1) ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor`, [JSON.stringify({ ...(await ajustes()), dos_pasos: modo, roles })]);
    res.json(await ajustes());
  }));
  // si alguien pierde el móvil: un administrador le quita la 2FA (la vuelve a configurar al entrar si es obligatoria)
  app.delete('/api/usuarios/:id(\\d+)/2fa', P, admin, asyncH(async (req, res) => {
    await query('DELETE FROM usuarios_2fa WHERE usuario_id = $1', [Number(req.params.id)]);
    await query('DELETE FROM sesiones WHERE usuario_id = $1', [Number(req.params.id)]);
    res.json({ ok: true });
  }));
}

module.exports = { montar, montarPublico, paraEntrar, verificar, comprobar, totp, base32, preparar };
