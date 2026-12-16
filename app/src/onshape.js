// Onshape: conexión con la API (claves en ⚙ Ajustes › Planos y Onshape). Fase 2 de planos (docs/diseno-planos.md).
//  · Clave de acceso + clave secreta: la secreta se guarda cifrada (como las de correo e IA) y nunca vuelve al navegador.
//  · Autenticación Basic con las claves de API (cad.onshape.com/api). «Probar» pide sessioninfo y, si hay modelo, su nombre.
//  · Documento modelo (se copia para cada proyecto) y carpeta raíz (de la que cuelgan cliente / obra / proyecto).
const { query } = require('./db');
const auth = require('./auth');
const { cifrar, descifrar } = require('./correo');

const fallo = (status, msg) => Object.assign(new Error(msg), { status });
const BASE = process.env.ONSHAPE_URL || 'https://cad.onshape.com';   // (ONSHAPE_URL solo para pruebas)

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
    carpeta_url: v.carpeta_url || '', actividad: v.actividad !== false, por: v.por || null, en: v.en || null, prueba: v.prueba || null,
    rotulo: v.rotulo || [], campos: CAMPOS };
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
  montarProyecto(app, asyncH);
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
    if ('actividad' in b) v.actividad = !!b.actividad;   // 🔄 leer una vez al día qué documentos se han tocado (parte automático)
    if (Array.isArray(b.rotulo)) {
      v.rotulo = b.rotulo.map((r) => ({ prop: String(r.prop || '').trim().slice(0, 80), campo: CAMPOS.some((c) => c.k === r.campo) ? r.campo : 'fijo',
        fijo: String(r.fijo || '').slice(0, 200) })).filter((r) => r.prop).slice(0, 30);
    }
    Object.assign(v, { por: req.usuario.nombre, en: new Date().toISOString() });
    // con las dos claves se prueba sola
    if (v.access && v.secret) {
      try { v.prueba = await probar(v); if (v.prueba.modelo) v.modelo = v.prueba.modelo; }
      catch (e) { v.prueba = { ok: false, error: e.message, en: new Date().toISOString() }; }
    }
    await guardar(v);
    res.json(publico(v));
  }));
  // 🏷 las propiedades que tiene el modelo (planos y piezas), para elegir cuáles rellena Planéalo en los rótulos
  //   (?url=<documento> para leer otro documento, p. ej. uno de proyecto ya hecho con su rótulo)
  app.get('/api/onshape/propiedades', admin, asyncH(async (req, res) => {
    const v = await cargar();
    const d = docDeUrl(req.query.url || v.modelo_url);
    if (!d || d.tipo !== 'w') throw fallo(400, 'Pon antes el enlace del documento modelo (…/documents/…/w/…)');
    res.json(await propiedades(v, d.did, d.wid));
  }));
  // buscar documentos por nombre (para encontrar el modelo o uno de proyecto)
  app.get('/api/onshape/buscar', admin, asyncH(async (req, res) => {
    const v = await cargar();
    const r = await llamar(v, 'GET', `/documents?q=${encodeURIComponent(String(req.query.q || '').slice(0, 100))}&filter=0&limit=20`);
    res.json((r?.items || []).map((x) => ({ nombre: x.name, url: x.defaultWorkspace?.id ? `${BASE}/documents/${x.id}/w/${x.defaultWorkspace.id}` : null, modificado: x.modifiedAt })));
  }));
  app.post('/api/onshape/probar', admin, asyncH(async (req, res) => {
    const v = await cargar();
    try { v.prueba = await probar(v); if (v.prueba.modelo) v.modelo = v.prueba.modelo; }
    catch (e) { v.prueba = { ok: false, error: e.message, en: new Date().toISOString() }; }
    await guardar(v);
    res.json(publico(v));
  }));
}

/* ---------- 🏷 rótulos de los planos ----------
   El rótulo de un plano de Onshape enseña PROPIEDADES (del plano o de lo que dibuja): Proyecto, Nº de pieza, Dibujó…
   En ⚙ Ajustes se dice qué propiedad lleva qué dato de Planéalo; al crear el documento del proyecto (y con «Actualizar
   rótulos») se escriben en todos sus planos, ensamblajes y estudios de piezas con la API de metadatos. Las piezas
   sueltas no se tocan (su descripción y número son de cada pieza). */
const CAMPOS = [
  { k: 'cliente', t: 'Cliente' }, { k: 'codigo', t: 'Código del proyecto (P-2026-0067)' }, { k: 'nombre', t: 'Nombre del proyecto' },
  { k: 'codigo_nombre', t: 'Código · nombre del proyecto' }, { k: 'obra', t: 'Obra' }, { k: 'cliente_obra', t: 'Cliente · obra' },
  { k: 'usuario', t: 'Quien crea el documento' }, { k: 'responsable', t: 'Responsable del proyecto' }, { k: 'comercial', t: 'Comercial del proyecto' },
  { k: 'fecha', t: 'Fecha de hoy (dd/mm/aaaa)' }, { k: 'fijo', t: 'Texto fijo…' },
];
const normP = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
async function elementosConPropiedades(v, did, wid) {
  const els = await llamar(v, 'GET', `/documents/d/${did}/w/${wid}/elements`);
  return (els || []).filter((e) => /PARTSTUDIO|ASSEMBLY/i.test(e.elementType) || /drawing/i.test(e.dataType || ''))
    .map((e) => ({ id: e.id, nombre: e.name, tipo: /drawing/i.test(e.dataType || '') ? 'plano' : /ASSEMBLY/i.test(e.elementType) ? 'ensamblaje' : 'estudio' }));
}
async function propiedades(v, did, wid) {
  const els = await elementosConPropiedades(v, did, wid);
  const porNombre = new Map();
  for (const e of els) {
    let m; try { m = await llamar(v, 'GET', `/metadata/d/${did}/w/${wid}/e/${e.id}`); } catch { continue; }
    for (const p of m?.properties || []) {
      const k = p.name; if (!k) continue;
      const x = porNombre.get(k) || { nombre: k, editable: !!p.editable, tipo: p.valueType, en: [], ejemplo: null };
      x.en.push(`${e.tipo} «${e.nombre}»`); if (p.value != null && p.value !== '' && x.ejemplo == null) x.ejemplo = typeof p.value === 'object' ? JSON.stringify(p.value).slice(0, 60) : String(p.value).slice(0, 80);
      x.editable = x.editable || !!p.editable; porNombre.set(k, x);
    }
  }
  return { elementos: els, propiedades: [...porNombre.values()].sort((a, b) => (b.editable - a.editable) || a.nombre.localeCompare(b.nombre, 'es')) };
}
function valoresRotulo(v, p, usuario) {
  const hoy = new Date(); const f = `${String(hoy.getDate()).padStart(2, '0')}/${String(hoy.getMonth() + 1).padStart(2, '0')}/${hoy.getFullYear()}`;
  const dato = { cliente: p.cliente, codigo: p.codigo, nombre: p.nombre, codigo_nombre: [p.codigo, p.nombre].filter(Boolean).join(' · '), obra: p.obra,
    cliente_obra: [p.cliente, p.obra].filter(Boolean).join(' · '), usuario: usuario?.nombre, responsable: p.responsable, comercial: p.comercial, fecha: f };
  const out = new Map();
  for (const r of v.rotulo || []) {
    const val = r.campo === 'fijo' ? r.fijo : dato[r.campo];
    if (val != null && String(val).trim() !== '') out.set(normP(r.prop), String(val).trim());
  }
  return out;
}
async function rellenarRotulos(v, did, wid, p, usuario) {
  const vals = valoresRotulo(v, p, usuario);
  if (!vals.size) return { cambiadas: 0, elementos: 0, aviso: 'No hay propiedades del rótulo configuradas (⚙ Ajustes › Planos y Onshape)' };
  const els = await elementosConPropiedades(v, did, wid);
  let cambiadas = 0; let tocados = 0; const fallos = [];
  for (const e of els) {
    try {
      const m = await llamar(v, 'GET', `/metadata/d/${did}/w/${wid}/e/${e.id}`);
      const props = (m?.properties || []).filter((x) => x.editable !== false && vals.has(normP(x.name)))
        .map((x) => ({ propertyId: x.propertyId, value: vals.get(normP(x.name)) }));
      if (!props.length) continue;
      await llamar(v, 'POST', `/metadata/d/${did}/w/${wid}/e/${e.id}`, { jsonType: 'metadata-element', properties: props });
      cambiadas += props.length; tocados++;
    } catch (x) { fallos.push(`${e.nombre}: ${x.message.slice(0, 100)}`); }
  }
  return { cambiadas, elementos: tocados, aviso: fallos.length ? `No se pudo rellenar en ${fallos.join(' · ')}` : (!cambiadas ? 'El modelo no tiene ninguna de las propiedades configuradas (¿el rótulo usa propiedades o texto fijo?)' : null) };
}

/* ---------- documento del proyecto ----------
   Carpeta de los clientes › <cliente> › <obra> › documento «<código> · <nombre>».
   Documento nuevo en blanco (POST /documents con parentId) o copia del modelo (POST /documents/:did/workspaces/:wid/copy).
   Las subcarpetas se buscan/crean con la API de carpetas de Onshape (no documentada: si falla, el documento se queda en la
   carpeta de los clientes con el cliente y la obra en el nombre, y se avisa). */
let esquema = null;
function preparar() {
  return (esquema ||= query(`ALTER TABLE proyectos ADD COLUMN IF NOT EXISTS onshape_did TEXT, ADD COLUMN IF NOT EXISTS onshape_wid TEXT,
      ADD COLUMN IF NOT EXISTS onshape_en TIMESTAMPTZ, ADD COLUMN IF NOT EXISTS onshape_por TEXT, ADD COLUMN IF NOT EXISTS onshape_aviso TEXT`).catch((e) => { esquema = null; throw e; }));
}
const urlDoc = (did, wid) => `${BASE}/documents/${did}/w/${wid}`;
const limpiar = (t) => String(t || '').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);

async function hijos(v, fid) {
  const out = [];
  let ruta = `/globaltreenodes/folder/${fid}?limit=100`;
  for (let i = 0; ruta && i < 20; i++) {
    const r = await llamar(v, 'GET', ruta);
    out.push(...(r?.items || []));
    ruta = r?.next ? r.next.replace(/^https?:\/\/[^/]+\/api(\/v\d+)?/, '') : null;
  }
  return out;
}
const esCarpeta = (x) => /folder/i.test(x.jsonType || x.resourceType || '');
async function carpeta(v, padre, nombre) {
  const k = nombre.toLowerCase();
  const ya = (await hijos(v, padre)).find((x) => esCarpeta(x) && String(x.name).trim().toLowerCase() === k);
  if (ya) return ya.id;
  const nueva = await llamar(v, 'POST', '/folders', { name: nombre, parentId: padre });
  if (!nueva?.id) throw new Error('Onshape no devolvió la carpeta');
  return nueva.id;
}

async function datosProyecto(id) {
  await preparar();
  const { rows: [p] } = await query(`SELECT p.id, p.codigo, p.nombre, p.onshape_did, p.onshape_wid, p.onshape_en, p.onshape_por, p.onshape_aviso,
       COALESCE(cl.nombre_comercial, cl.nombre, p.cliente) AS cliente, COALESCE(ob.nombre, p.obra) AS obra,
       (SELECT nombre FROM usuarios WHERE id = p.responsable_id) AS responsable, (SELECT nombre FROM usuarios WHERE id = p.comercial_id) AS comercial
     FROM proyectos p LEFT JOIN clientes cl ON cl.id = p.cliente_id LEFT JOIN obras ob ON ob.id = p.obra_id WHERE p.id = $1`, [id]);
  return p;
}
async function estado(proyectoId) {
  const v = await cargar();
  const conectado = !!(v.access && v.secret && v.prueba?.ok);
  if (!proyectoId) return { conectado };
  const p = await datosProyecto(proyectoId).catch(() => null);
  return { conectado, url: p?.onshape_did ? urlDoc(p.onshape_did, p.onshape_wid) : null, en: p?.onshape_en || null, por: p?.onshape_por || null, aviso: p?.onshape_aviso || null };
}

async function crearDocumento(proyectoId, usuario) {
  const v = await cargar();
  const p = await datosProyecto(proyectoId);
  if (!p) throw fallo(404, 'No existe el proyecto');
  if (p.onshape_did) throw fallo(409, 'Este proyecto ya tiene su documento en Onshape');
  const raiz = carpetaDeUrl(v.carpeta_url);
  const cliente = limpiar(p.cliente) || 'Sin cliente';
  const obra = limpiar(p.obra) || 'Sin obra';
  const titulo = limpiar([p.codigo, p.nombre].filter(Boolean).join(' · '));
  let destino = raiz; let aviso = null; let nombre = titulo;
  if (raiz) {
    try { destino = await carpeta(v, await carpeta(v, raiz, cliente), obra); }
    catch (e) { aviso = `No se pudieron crear las carpetas del cliente y la obra (${e.message.slice(0, 120)}): el documento está en la carpeta de los clientes; muévelo a mano si hace falta.`; nombre = `${cliente} · ${obra} · ${titulo}`; destino = raiz; }
  } else { nombre = `${cliente} · ${obra} · ${titulo}`; }
  let did; let wid;
  const modelo = docDeUrl(v.modelo_url);
  if (modelo) {
    const r = await llamar(v, 'POST', `/documents/${modelo.did}/workspaces/${modelo.wid}/copy`, { newName: nombre, isPublic: false });
    did = r.newDocumentId; wid = r.newWorkspaceId;
    if (destino) {
      try { await llamar(v, 'POST', `/globaltreenodes/folder/${destino}`, { itemsToMove: [{ id: did, resourceType: 'document' }] }); }
      catch (e) { aviso = `Copiado el modelo, pero no se pudo meter en su carpeta (${e.message.slice(0, 120)}): está en «Mis documentos».`; }
    }
  } else {
    const r = await llamar(v, 'POST', '/documents', { name: nombre, isPublic: false, ...(destino ? { parentId: destino } : {}) });
    did = r.id; wid = r.defaultWorkspace?.id;
  }
  if (!did || !wid) throw fallo(502, 'Onshape no devolvió el documento creado');
  // 🏷 rótulos de los planos con los datos del proyecto (si el modelo tiene esas propiedades)
  let rotulos = null;
  if ((v.rotulo || []).length) {
    try { rotulos = await rellenarRotulos(v, did, wid, p, usuario); } catch (e) { rotulos = { cambiadas: 0, aviso: e.message.slice(0, 200) }; }
    if (rotulos?.aviso && modelo) aviso = [aviso, `Rótulos: ${rotulos.aviso}`].filter(Boolean).join(' · ');
  }
  await query(`UPDATE proyectos SET onshape_did = $2, onshape_wid = $3, onshape_en = now(), onshape_por = $4, onshape_aviso = $5 WHERE id = $1`, [p.id, did, wid, usuario.nombre, aviso]);
  return { url: urlDoc(did, wid), aviso, nombre, rotulos };
}

function montarProyecto(app, asyncH) {
  const crear = auth.permiso('proyectos', 'escandallo');
  app.get('/api/proyectos/:id/onshape', asyncH(async (req, res) => res.json(await estado(Number(req.params.id)))));
  app.post('/api/proyectos/:id/onshape', crear, asyncH(async (req, res) => res.json(await crearDocumento(Number(req.params.id), req.usuario))));
  // 🏷 volver a escribir los rótulos (cambió el cliente, el responsable…, o el documento es de antes)
  app.post('/api/proyectos/:id/onshape/rotulos', crear, asyncH(async (req, res) => {
    const v = await cargar(); const p = await datosProyecto(Number(req.params.id));
    if (!p?.onshape_did) throw fallo(409, 'Este proyecto no tiene documento de Onshape');
    res.json(await rellenarRotulos(v, p.onshape_did, p.onshape_wid, p, req.usuario));
  }));
  // por si se borró en Onshape o se quiere enlazar otro: se quita el enlace (el documento de Onshape no se toca)
  app.delete('/api/proyectos/:id/onshape', crear, asyncH(async (req, res) => {
    await preparar();
    await query(`UPDATE proyectos SET onshape_did = NULL, onshape_wid = NULL, onshape_en = NULL, onshape_por = NULL, onshape_aviso = NULL WHERE id = $1`, [Number(req.params.id)]);
    res.json({ ok: true });
  }));
}

module.exports = { montar, montarProyecto, llamar, cargar, docDeUrl, carpetaDeUrl, estado, propiedades, rellenarRotulos };
