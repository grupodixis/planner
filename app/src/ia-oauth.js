/* OAuth 2.1 para el MCP de Planéalo: lo que necesita un conector de claude.ai (o cualquier cliente MCP que no use
   una clave fija) para entrar en nombre de una persona.
   · Descubrimiento: /.well-known/oauth-protected-resource (RFC 9728) y /.well-known/oauth-authorization-server (RFC 8414).
   · Registro dinámico de clientes (RFC 7591), solo con direcciones de vuelta de Claude o del propio equipo (localhost).
   · Código de autorización con PKCE S256 obligatorio. La persona entra con su usuario de Planéalo y ve una pantalla
     de permiso; si acepta, se crea una «clave de IA» a su nombre (la misma lista de Recursos › IA, donde se revoca).
   · Tokens: de acceso 1 h y de renovación 30 días, guardados solo con hash. El acceso es el de la persona (sus
     permisos) y solo a las herramientas de la pasarela, igual que con una clave. */
const crypto = require('crypto');
const { query } = require('./db');
const auth = require('./auth');

const ACCESO_S = 3600;
const RENOVAR_S = 30 * 86400;
const hash = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const aleatorio = (n = 32) => crypto.randomBytes(n).toString('base64url');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const base = (req) => {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/+$/, '');
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol).split(',')[0].trim();
  return `${proto}://${req.get('host')}`;
};
// a dónde puede volver un cliente: Claude (web y escritorio) o el propio equipo (Claude Code, pruebas)
function vueltaPermitida(u) {
  try {
    const x = new URL(u);
    if (x.protocol === 'https:' && /(^|\.)claude\.(ai|com)$/.test(x.hostname)) return true;
    if (x.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(x.hostname)) return true;
    return false;
  } catch { return false; }
}
const firma = (texto) => crypto.createHmac('sha256', auth.SECRETO_IA).update(texto).digest('base64url');

async function tablas() {
  await query(`CREATE TABLE IF NOT EXISTS ia_oauth_clientes (
    client_id TEXT PRIMARY KEY, nombre TEXT, redirect_uris JSONB NOT NULL, creado TIMESTAMPTZ NOT NULL DEFAULT now())`);
  await query(`CREATE TABLE IF NOT EXISTS ia_oauth_codigos (
    hash TEXT PRIMARY KEY, client_id TEXT NOT NULL, usuario_id INT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    clave_id INT NOT NULL REFERENCES ia_claves(id) ON DELETE CASCADE, redirect_uri TEXT NOT NULL, challenge TEXT NOT NULL,
    expira TIMESTAMPTZ NOT NULL, usado BOOLEAN NOT NULL DEFAULT false)`);
  await query(`CREATE TABLE IF NOT EXISTS ia_oauth_tokens (
    hash TEXT PRIMARY KEY, tipo TEXT NOT NULL, client_id TEXT NOT NULL,
    clave_id INT NOT NULL REFERENCES ia_claves(id) ON DELETE CASCADE, expira TIMESTAMPTZ NOT NULL, creado TIMESTAMPTZ NOT NULL DEFAULT now())`);
}
let listo = null;
const preparar = () => (listo ||= tablas().catch((e) => { listo = null; throw e; }));

// la persona con sesión abierta en el navegador (la cookie de Planéalo)
async function personaDeSesion(req) {
  const token = auth.tokenActual(req);
  if (!token) return null;
  const { rows: [u] } = await query(
    `SELECT u.id, u.nombre, u.email, u.rol, ${auth.SQL_PERMISOS} AS permisos
       FROM sesiones s JOIN usuarios u ON u.id = s.usuario_id LEFT JOIN roles r ON r.clave = u.rol
      WHERE s.token = $1 AND s.expira > now() AND u.activo`, [token]);
  return u || null;
}

// token de acceso → usuario (lo usa el MCP, igual que una clave)
async function usuarioDeToken(token) {
  if (!/^s360oa_[A-Za-z0-9_-]{20,}$/.test(token || '')) return null;
  await preparar();
  const { rows } = await query(
    `SELECT k.id AS clave_id, u.id, u.email, u.nombre, u.rol, u.recurso_id, ${auth.SQL_PERMISOS} AS permisos
       FROM ia_oauth_tokens t JOIN ia_claves k ON k.id = t.clave_id JOIN usuarios u ON u.id = k.usuario_id
      WHERE t.hash = $1 AND t.tipo = 'acceso' AND t.expira > now() AND k.revocada IS NULL AND u.activo`, [hash(token)]);
  if (!rows.length) return null;
  await query('UPDATE ia_claves SET ultimo_uso = now() WHERE id = $1', [rows[0].clave_id]);
  return rows[0];
}

async function emitir(clientId, claveId) {
  const acceso = `s360oa_${aleatorio()}`; const renovar = `s360or_${aleatorio()}`;
  await query(`INSERT INTO ia_oauth_tokens (hash, tipo, client_id, clave_id, expira) VALUES ($1,'acceso',$2,$3, now() + make_interval(secs => $4)),
               ($5,'renovar',$2,$3, now() + make_interval(secs => $6))`, [hash(acceso), clientId, claveId, ACCESO_S, hash(renovar), RENOVAR_S]);
  await query(`DELETE FROM ia_oauth_tokens WHERE expira < now() - interval '1 day'`).catch(() => {});
  return { access_token: acceso, token_type: 'Bearer', expires_in: ACCESO_S, refresh_token: renovar, scope: 'planealo' };
}

function pagina(titulo, cuerpo) {
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(titulo)} · Planéalo</title><link rel="icon" href="/favicon.svg"><style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#161616;color:#eee;font:15px/1.45 system-ui,-apple-system,Segoe UI,sans-serif}
.c{max-width:430px;margin:20px;background:#1f1f1f;border:1px solid #333;border-radius:12px;padding:26px 26px 20px}
h1{font-size:1.2rem;margin:0 0 12px} p{margin:8px 0;color:#ccc} ul{color:#ccc;padding-left:20px;margin:8px 0}
.b{display:flex;gap:10px;margin-top:18px} button{flex:1;padding:10px;border-radius:8px;border:1px solid #444;background:#2a2a2a;color:#eee;font-size:15px;cursor:pointer}
button.si{background:#2f6fd6;border-color:#2f6fd6;color:#fff} small{color:#888}
</style></head><body><div class="c">${cuerpo}</div></body></html>`;
}

function montarPublico(app, express) {
  const formulario = express.urlencoded({ extended: false, limit: '20kb' });
  const json = express.json({ limit: '20kb' });

  const recurso = (req, res) => res.json({ resource: `${base(req)}/mcp`, authorization_servers: [base(req)], bearer_methods_supported: ['header'], scopes_supported: ['planealo'] });
  app.get('/.well-known/oauth-protected-resource', recurso);
  app.get('/.well-known/oauth-protected-resource/mcp', recurso);
  app.get('/.well-known/oauth-authorization-server', (req, res) => {
    const b = base(req);
    res.json({ issuer: b, authorization_endpoint: `${b}/oauth/authorize`, token_endpoint: `${b}/oauth/token`, registration_endpoint: `${b}/oauth/register`,
      response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'], scopes_supported: ['planealo'] });
  });

  // registro dinámico de clientes
  app.post('/oauth/register', json, async (req, res) => {
    try {
      await preparar();
      const uris = Array.isArray(req.body?.redirect_uris) ? req.body.redirect_uris.map(String).slice(0, 10) : [];
      if (!uris.length || !uris.every(vueltaPermitida)) return res.status(400).json({ error: 'invalid_redirect_uri', error_description: 'Solo se admiten direcciones de vuelta de Claude (claude.ai / claude.com) o de este equipo (localhost)' });
      const clientId = `planealo_${aleatorio(16)}`;
      const nombre = String(req.body?.client_name || 'Cliente MCP').slice(0, 80);
      await query('INSERT INTO ia_oauth_clientes (client_id, nombre, redirect_uris) VALUES ($1,$2,$3)', [clientId, nombre, JSON.stringify(uris)]);
      res.status(201).json({ client_id: clientId, client_id_issued_at: Math.floor(Date.now() / 1000), client_name: nombre, redirect_uris: uris,
        token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] });
    } catch (e) { console.error('oauth register:', e.message); res.status(500).json({ error: 'server_error' }); }
  });

  // comprobar la petición de autorización (GET y POST)
  async function validar(p) {
    await preparar();
    if (p.response_type !== 'code') return 'response_type debe ser code';
    const { rows: [c] } = await query('SELECT * FROM ia_oauth_clientes WHERE client_id = $1', [String(p.client_id || '')]);
    if (!c) return 'Cliente desconocido: vuelve a añadir el conector';
    if (!c.redirect_uris.includes(String(p.redirect_uri || ''))) return 'Dirección de vuelta no registrada';
    if (!p.code_challenge || p.code_challenge_method !== 'S256') return 'Falta PKCE (S256)';
    return { cliente: c };
  }
  const PARAMS = ['response_type', 'client_id', 'redirect_uri', 'code_challenge', 'code_challenge_method', 'state', 'scope', 'resource'];

  app.get('/oauth/authorize', async (req, res) => {
    try {
      const v = await validar(req.query);
      if (typeof v === 'string') return res.status(400).send(pagina('No se puede conectar', `<h1>No se puede conectar</h1><p>${esc(v)}</p>`));
      const u = await personaDeSesion(req);
      if (!u) return res.redirect(`/login.html?volver=${encodeURIComponent(req.originalUrl)}`);
      if (!auth.tiene(u, 'ia') && !auth.tiene(u, 'usuarios')) return res.status(403).send(pagina('Sin permiso', `<h1>Sin permiso de IA</h1><p>Tu usuario (${esc(u.nombre)}) no tiene el permiso «IA». Pídeselo a un administrador.</p>`));
      const ocultos = PARAMS.map((k) => (req.query[k] != null ? `<input type="hidden" name="${k}" value="${esc(req.query[k])}">` : '')).join('');
      const csrf = firma(`${auth.tokenActual(req)}|${req.query.client_id}|${req.query.code_challenge}`);
      res.send(pagina('Conectar', `<h1>¿Conectar ${esc(v.cliente.nombre)} con Planéalo?</h1>
<p>Entrará como <b>${esc(u.nombre)}</b>, con tus permisos, y solo con las herramientas de la pasarela de IA:</p>
<ul><li>consultar planificación, proyectos, compras y presupuestos</li><li>preparar borradores de presupuestos v2 (nunca enviarlos)</li></ul>
<p><small>Todo queda en el registro de Recursos › IA, donde puedes desconectarlo cuando quieras.</small></p>
<form method="post" action="/oauth/authorize">${ocultos}<input type="hidden" name="csrf" value="${esc(csrf)}">
<div class="b"><button name="decision" value="no">Cancelar</button><button class="si" name="decision" value="si">Permitir</button></div></form>`));
    } catch (e) { console.error('oauth authorize:', e.message); res.status(500).send(pagina('Error', '<h1>Error</h1><p>No se ha podido preparar la conexión.</p>')); }
  });

  app.post('/oauth/authorize', formulario, async (req, res) => {
    try {
      const p = req.body || {};
      const v = await validar(p);
      if (typeof v === 'string') return res.status(400).send(pagina('No se puede conectar', `<h1>No se puede conectar</h1><p>${esc(v)}</p>`));
      const u = await personaDeSesion(req);
      if (!u || p.csrf !== firma(`${auth.tokenActual(req)}|${p.client_id}|${p.code_challenge}`)) return res.status(403).send(pagina('Caducado', '<h1>La página ha caducado</h1><p>Vuelve a conectar desde Claude.</p>'));
      const vuelta = new URL(p.redirect_uri);
      if (p.state) vuelta.searchParams.set('state', p.state);
      if (p.decision !== 'si') { vuelta.searchParams.set('error', 'access_denied'); return res.redirect(vuelta.toString()); }
      // una «clave» a su nombre: aparece en Recursos › IA y se revoca desde ahí
      const { rows: [k] } = await query('INSERT INTO ia_claves (usuario_id, nombre, hash, prefijo) VALUES ($1,$2,$3,$4) RETURNING id',
        [u.id, `${v.cliente.nombre} (conector)`.slice(0, 60), hash(aleatorio()), 'oauth']);
      const codigo = aleatorio();
      await query(`INSERT INTO ia_oauth_codigos (hash, client_id, usuario_id, clave_id, redirect_uri, challenge, expira)
                   VALUES ($1,$2,$3,$4,$5,$6, now() + interval '10 minutes')`, [hash(codigo), p.client_id, u.id, k.id, p.redirect_uri, p.code_challenge]);
      vuelta.searchParams.set('code', codigo);
      res.redirect(vuelta.toString());
    } catch (e) { console.error('oauth authorize post:', e.message); res.status(500).send(pagina('Error', '<h1>Error</h1><p>No se ha podido completar la conexión.</p>')); }
  });

  app.post('/oauth/token', formulario, json, async (req, res) => {
    const malo = (error, d) => res.status(400).json({ error, error_description: d });
    try {
      await preparar();
      const b = req.body || {};
      res.set('Cache-Control', 'no-store');
      if (b.grant_type === 'authorization_code') {
        const { rows: [c] } = await query(`UPDATE ia_oauth_codigos SET usado = true WHERE hash = $1 AND NOT usado AND expira > now() RETURNING *`, [hash(b.code)]);
        if (!c) return malo('invalid_grant', 'Código caducado o ya usado');
        if (c.client_id !== b.client_id || c.redirect_uri !== b.redirect_uri) return malo('invalid_grant', 'El código no es de este cliente');
        const reto = crypto.createHash('sha256').update(String(b.code_verifier || '')).digest('base64url');
        if (reto !== c.challenge) return malo('invalid_grant', 'PKCE no coincide');
        return res.json(await emitir(c.client_id, c.clave_id));
      }
      if (b.grant_type === 'refresh_token') {
        const { rows: [t] } = await query(`DELETE FROM ia_oauth_tokens t USING ia_claves k
                                            WHERE t.hash = $1 AND t.tipo = 'renovar' AND t.expira > now() AND k.id = t.clave_id AND k.revocada IS NULL
                                            RETURNING t.client_id, t.clave_id`, [hash(b.refresh_token)]);
        if (!t || (b.client_id && b.client_id !== t.client_id)) return malo('invalid_grant', 'Token de renovación no válido o desconectado');
        return res.json(await emitir(t.client_id, t.clave_id));
      }
      return malo('unsupported_grant_type', 'Solo authorization_code y refresh_token');
    } catch (e) { console.error('oauth token:', e.message); res.status(500).json({ error: 'server_error' }); }
  });
}

module.exports = { montarPublico, usuarioDeToken, base };
