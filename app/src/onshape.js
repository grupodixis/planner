// Onshape: conexión con la API (claves en ⚙ Ajustes › Planos y Onshape). Fase 2 de planos (docs/diseno-planos.md).
//  · Clave de acceso + clave secreta: la secreta se guarda cifrada (como las de correo e IA) y nunca vuelve al navegador.
//  · Autenticación Basic con las claves de API (cad.onshape.com/api). «Probar» pide sessioninfo y, si hay modelo, su nombre.
//  · Documento modelo (se copia para cada proyecto) y carpeta raíz (de la que cuelgan cliente / obra / proyecto).
const { query } = require('./db');
const auth = require('./auth');
const { cifrar, descifrar } = require('./correo');

const fallo = (status, msg) => Object.assign(new Error(msg), { status });
const BASE = 'https://cad.onshape.com';

async function cargar() {
  const { rows } = await query(`SELECT valor FROM ajustes WHERE clave = 'onshape'`);
  return rows[0]?.valor || {};
}
async function guardar(v) {
  await query(`INSERT INTO ajustes (clave, valor) VALUES ('onshape', $1) ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor`, [JSON.stringify(v)]);
}
// lo que se enseña (sin la secreta)
function publico(v) {
  return { access: v.access || '', secreta: v.secret ? v.secret_final : null, modelo_url: v.modelo_url || '', modelo: v.modelo || null,
    carpeta_url: v.carpeta_url || '', por: v.por || null, en: v.en || null, prueba: v.prueba || null };
}
// /documents/<did>/w/<wid>  ·  ?nodeId=<fid>&resourceType=folder  ·  /documents?...folder...
function docDeUrl(u) {
  const m = String(u || '').match(/documents\/([0-9a-f]{24})\/(w|v)\/([0-9a-f]{24})/i);
  return m ? { did: m[1], tipo: m[2], wid: m[3] } : null;
}
function carpetaDeUrl(u) {
  const m = String(u || '').match(/nodeId=([0-9a-f]{24})/i) || String(u || '').match(/folder\/([0-9a-f]{24})/i);
  return m ? m[1] : null;
}

async function llamar(v, metodo, ruta, cuerpo) {
  const secret = v.secret ? descifrar(v.secret) : null;
  if (!v.access || !secret) throw fallo(400, 'Faltan las claves de Onshape (⚙ Ajustes › Planos y Onshape)');
  const r = await fetch(`${BASE}/api${ruta}`, {
    method: metodo,
    headers: { Authorization: `Basic ${Buffer.from(`${v.access}:${secret}`).toString('base64')}`, Accept: 'application/json;charset=UTF-8; qs=0.09', ...(cuerpo ? { 'Content-Type': 'application/json' } : {}) },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined, signal: AbortSignal.timeout(20000),
  }).catch((e) => { throw fallo(502, `No se pudo conectar con Onshape (${e.cause?.code || e.message})`); });
  const txt = await r.text();
  if (!r.ok) throw fallo(r.status === 401 || r.status === 403 ? 400 : 502, `Onshape respondió ${r.status}${r.status === 401 ? ': las claves no valen' : r.status === 403 ? ': la clave no tiene permiso para esto' : ''}${txt ? ` · ${txt.slice(0, 200)}` : ''}`);
  return txt ? JSON.parse(txt) : null;
}

async function probar(v) {
  const yo = await llamar(v, 'GET', '/users/sessioninfo');
  const out = { ok: true, usuario: yo?.name || yo?.email || '¿?', en: new Date().toISOString() };
  const d = docDeUrl(v.modelo_url);
  if (v.modelo_url && !d) out.aviso = 'El enlace del modelo no parece de un documento de Onshape (…/documents/…/w/…)';
  if (d) {
    try { const doc = await llamar(v, 'GET', `/documents/${d.did}`); out.modelo = doc?.name; }
    catch (e) { out.aviso = `El modelo no se puede abrir con estas claves: ${e.message}`; }
  }
  if (v.carpeta_url && !carpetaDeUrl(v.carpeta_url)) out.aviso = [out.aviso, 'El enlace de la carpeta no lleva su identificador (ábrela en Onshape y copia la dirección)'].filter(Boolean).join(' · ');
  return out;
}

function montar(app, asyncH) {
  const admin = auth.permiso('usuarios');
  app.get('/api/onshape', admin, asyncH(async (req, res) => res.json(publico(await cargar()))));
  app.put('/api/onshape', admin, asyncH(async (req, res) => {
    const b = req.body || {};
    const v = await cargar();
    if (b.access !== undefined) v.access = String(b.access).trim().slice(0, 100) || null;
    if (b.secret) { const k = String(b.secret).trim(); v.secret = cifrar(k); v.secret_final = `…${k.slice(-4)}`; }
    if (b.borrar_secreta) { delete v.secret; delete v.secret_final; }
    if (b.modelo_url !== undefined) v.modelo_url = String(b.modelo_url).trim().slice(0, 400) || null;
    if (b.carpeta_url !== undefined) v.carpeta_url = String(b.carpeta_url).trim().slice(0, 400) || null;
    Object.assign(v, { por: req.usuario.nombre, en: new Date().toISOString() });
    // con las dos claves se prueba sola
    if (v.access && v.secret) {
      try { v.prueba = await probar(v); if (v.prueba.modelo) v.modelo = v.prueba.modelo; }
      catch (e) { v.prueba = { ok: false, error: e.message, en: new Date().toISOString() }; }
    }
    await guardar(v);
    res.json(publico(v));
  }));
  app.post('/api/onshape/probar', admin, asyncH(async (req, res) => {
    const v = await cargar();
    try { v.prueba = await probar(v); if (v.prueba.modelo) v.modelo = v.prueba.modelo; }
    catch (e) { v.prueba = { ok: false, error: e.message, en: new Date().toISOString() }; }
    await guardar(v);
    res.json(publico(v));
  }));
}

module.exports = { montar, llamar, cargar, docDeUrl, carpetaDeUrl };
