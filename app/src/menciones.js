/* 💬 Menciones con @nombre, en cualquier texto de Planéalo.
   · En pantalla (public/menciones.js): al escribir «@so…» en cualquier caja de texto sale la lista de personas; al
     elegir queda «@Sofía García».
   · Aquí: cada cambio que sale bien (POST/PUT/PATCH) se mira por si su texto menciona a alguien; a esa persona le llega un
     aviso («💬 Pablo te menciona: …») que abre la pantalla desde la que se escribió. Una vez por texto: si se vuelve a
     guardar lo mismo, no se repite.
   · Se reconoce el nombre completo, o solo el nombre (o el usuario del correo) si es de una única persona. Un correo
     electrónico (nombre@empresa.es) no es una mención: la @ tiene que ir al principio de una palabra. */
const crypto = require('crypto');
const { query } = require('./db');

const NO = /^\/api\/(login|logout|recuperar|restablecer|activar|eventos|pin\/|push|me\b|dos-pasos|archivos|webmail|correo|buzones|ia\/voz|menciones)/;
const CAMPOS_NO = /clave|password|pass|token|secret|email|correo|direccion|remitente|firma|png|base64|imagen|foto|datos_b64|html/i;
const ARROBA = /(^|[\s(¡¿"'«\[{,;:])@(?=\p{L})/u;
const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

let cache = { t: 0, lista: [] };
async function usuarios() {
  if (Date.now() - cache.t < 5 * 60e3) return cache.lista;
  const { rows } = await query(`SELECT id, nombre, email FROM usuarios WHERE activo AND nombre IS NOT NULL ORDER BY nombre`);
  cache = { t: Date.now(), lista: rows.map((u) => ({ ...u, n: norm(u.nombre).trim(), pila: norm(u.nombre).trim().split(/\s+/)[0], local: norm(String(u.email || '').split('@')[0]) })) };
  return cache.lista;
}

// textos del cuerpo (sin claves, correos ni imágenes)
function textos(v, clave = '', prof = 0, out = []) {
  if (out.length > 60 || prof > 5 || CAMPOS_NO.test(clave)) return out;
  if (typeof v === 'string') { if (v.length < 20000 && v.includes('@')) out.push(v); }
  else if (Array.isArray(v)) v.slice(0, 200).forEach((x) => textos(x, clave, prof + 1, out));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) textos(x, k, prof + 1, out);
  return out;
}

// quién está mencionado en un texto: [{ u, trozo }]
function buscar(texto, lista) {
  const out = []; const re = new RegExp(ARROBA.source, 'gu'); let m;
  while ((m = re.exec(texto))) {
    const ini = m.index + m[0].length;
    const sigue = norm(texto.slice(ini, ini + 60));
    // el nombre completo más largo que encaje, palabra entera
    let u = lista.filter((x) => x.n && sigue.startsWith(x.n) && !/[\p{L}\d]/u.test(sigue[x.n.length] || ' ')).sort((a, b) => b.n.length - a.n.length)[0];
    if (!u) {
      const pal = (sigue.match(/^[\p{L}\d._-]+/u) || [''])[0].replace(/[._-]+$/, '');
      const porPila = lista.filter((x) => x.pila === pal);
      const porCorreo = lista.filter((x) => x.local && x.local === pal);
      u = porPila.length === 1 ? porPila[0] : porCorreo.length === 1 ? porCorreo[0] : null;
    }
    if (u) out.push({ u, trozo: texto.slice(Math.max(0, m.index - 60), ini + 120).replace(/\s+/g, ' ').trim() });
  }
  return out;
}

let listo = null;
const preparar = () => listo || (listo = query(`CREATE TABLE IF NOT EXISTS menciones (id SERIAL PRIMARY KEY, usuario_id INT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  autor_id INT REFERENCES usuarios(id) ON DELETE SET NULL, ruta TEXT, url TEXT, texto TEXT, huella TEXT NOT NULL, creado TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE (usuario_id, huella))`)
  .catch((e) => { listo = null; throw e; }));

// de qué pantalla venía (para que el aviso la abra)
function urlDe(req) {
  try { const r = new URL(req.headers.referer || ''); if (r.host === req.headers.host) return `${r.pathname}${r.search}${r.hash}`.slice(0, 500); } catch { /* sin referer */ }
  return '/';
}

async function revisar(req) {
  const ts = textos(req.body);
  if (!ts.length) return;
  const lista = await usuarios();
  const vistos = new Set();
  for (const t of ts) {
    for (const { u, trozo } of buscar(t, lista)) {
      if (u.id === req.usuario.id || vistos.has(u.id)) continue;
      vistos.add(u.id);
      await preparar();
      const huella = crypto.createHash('sha1').update(`${req.usuario.id}|${norm(t).replace(/\s+/g, ' ').trim()}`).digest('hex');
      const url = urlDe(req);
      const { rows } = await query(`INSERT INTO menciones (usuario_id, autor_id, ruta, url, texto, huella) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (usuario_id, huella) DO NOTHING RETURNING id`,
        [u.id, req.usuario.id, req.path.slice(0, 200), url, t.slice(0, 2000), huella]);
      if (!rows.length) continue;   // ese mismo texto ya avisó
      require('./notificaciones').avisarLuego([u.id], 'menciones', {
        titulo: `💬 ${req.usuario.nombre || 'Alguien'} te menciona`, cuerpo: trozo.slice(0, 180), url, tag: `mencion-${rows[0].id}`,
      });
    }
  }
}

function middleware(req, res, next) {
  if (!['POST', 'PUT', 'PATCH'].includes(req.method) || !req.path.startsWith('/api/') || NO.test(req.path)) return next();
  res.on('finish', () => {
    if (res.statusCode >= 400 || !req.usuario?.id || !req.body || typeof req.body !== 'object' || Buffer.isBuffer(req.body)) return; // un archivo no lleva menciones (y recorrerlo gasta gigas)
    revisar(req).catch((e) => console.warn('menciones', e.message));
  });
  next();
}

function montar(app, asyncH) {
  const auth = require('./auth');
  // la lista para el @ (cualquiera con sesión: solo nombre)
  app.get('/api/menciones/personas', auth.requiereSesion, asyncH(async (req, res) => {
    res.json((await usuarios()).map((u) => ({ id: u.id, nombre: u.nombre })));
  }));
  // mis menciones (las últimas)
  app.get('/api/menciones', auth.requiereSesion, asyncH(async (req, res) => {
    await preparar();
    const { rows } = await query(`SELECT m.id, m.url, m.texto, m.creado, u.nombre AS autor FROM menciones m LEFT JOIN usuarios u ON u.id = m.autor_id WHERE m.usuario_id = $1 ORDER BY m.id DESC LIMIT 50`, [req.usuario.id]);
    res.json(rows);
  }));
}

module.exports = { middleware, montar, buscar, usuarios };
