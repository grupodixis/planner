/* Rellenar sola la ficha de un proveedor o un cliente a partir de su CIF o de su nombre.
   · VIES (Comisión Europea, gratis y sin clave): valida el NIF intracomunitario y CONFIRMA un nombre, un código postal
     y una localidad que se le pasen. España no devuelve el nombre ni la dirección, así que VIES no rellena: comprueba.
   · La IA con búsqueda en internet (el proveedor que esté activo en ⚙ Ajustes › IA): busca la empresa y lee su aviso
     legal o su página de contacto, donde por ley están la razón social, el CIF y el domicilio.
   Nada se guarda solo: se devuelve una propuesta y una persona marca qué campos quiere aplicar. */
const { query } = require('./db');
const auth = require('./auth');

const asyncH = (fn) => (req, res, next) => fn(req, res, next).catch(next);
const fallo = (c, m) => Object.assign(new Error(m), { status: c });
const texto = (v, n = 200) => (v == null ? null : String(v).trim().replace(/\s+/g, ' ').slice(0, n) || null);

// ---------- NIF ----------
const limpiarNif = (v) => String(v || '').toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/^ES/, '');
const LETRAS = 'TRWAGMYFPDXBNJZSQVHLCKE';
const CONTROL = 'JABCDEFGHI';
/* Comprueba la letra: DNI/NIE (persona), CIF de sociedad y NIF de persona física. */
function nifValido(nif) {
  const n = limpiarNif(nif);
  if (/^[0-9]{8}[A-Z]$/.test(n)) return n[8] === LETRAS[Number(n.slice(0, 8)) % 23];
  if (/^[XYZ][0-9]{7}[A-Z]$/.test(n)) return n[8] === LETRAS[Number(String('XYZ'.indexOf(n[0])) + n.slice(1, 8)) % 23];
  if (/^[ABCDEFGHJNPQRSUVW][0-9]{7}[0-9A-J]$/.test(n)) {
    const d = n.slice(1, 8).split('').map(Number);
    const par = d[1] + d[3] + d[5];
    const impar = [d[0], d[2], d[4], d[6]].reduce((a, x) => { const y = x * 2; return a + (y > 9 ? y - 9 : y); }, 0);
    const c = (10 - ((par + impar) % 10)) % 10;
    return n[8] === String(c) || n[8] === CONTROL[c];
  }
  return false;
}
const esSociedad = (nif) => /^[ABCDEFGHJNPQRSUVW]/.test(limpiarNif(nif));
const esPersona = (nif) => /^([0-9]{8}[A-Z]|[XYZ][0-9]{7}[A-Z])$/.test(limpiarNif(nif));

// ---------- VIES ----------
const MATCH = { 1: 'coincide', 2: 'no coincide', 3: 'no comprobado' };
async function vies(nif, comprobar = {}) {
  const n = limpiarNif(nif);
  if (!n) return { estado: 'sin nif' };
  const p = new URLSearchParams();
  if (comprobar.nombre) p.set('traderName', String(comprobar.nombre).slice(0, 120));
  if (comprobar.cp) p.set('traderPostalCode', String(comprobar.cp).slice(0, 12));
  if (comprobar.localidad) p.set('traderCity', String(comprobar.localidad).slice(0, 60));
  const url = `https://ec.europa.eu/taxation_customs/vies/rest-api/ms/ES/vat/${encodeURIComponent(n)}${p.toString() ? `?${p}` : ''}`;
  try {
    const r = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(12000) });
    if (!r.ok) return { estado: 'no se ha podido comprobar', http: r.status };
    const j = await r.json();
    const a = j.viesApproximate || {};
    return {
      estado: j.isValid ? 'alta en el registro intracomunitario (ROI)' : 'no consta en el ROI',
      roi: !!j.isValid,
      confirma: {
        ...(comprobar.nombre ? { nombre: MATCH[a.matchName] || 'no comprobado' } : {}),
        ...(comprobar.cp ? { cp: MATCH[a.matchPostalCode] || 'no comprobado' } : {}),
        ...(comprobar.localidad ? { localidad: MATCH[a.matchCity] || 'no comprobado' } : {}),
      },
    };
  } catch (e) { return { estado: 'no se ha podido comprobar', error: e.message.slice(0, 80) }; }
}

// ---------- la IA busca en internet ----------
const CAMPOS = ['razon_social', 'nombre_comercial', 'cif', 'forma_juridica', 'direccion_fiscal', 'cp', 'localidad',
  'provincia', 'telefono', 'email', 'email_facturas', 'web', 'cnae', 'actividad', 'fecha_constitucion', 'situacion'];

const INSTRUCCIONES = `Eres el documentalista de una empresa de Menorca. Te dan el CIF o el nombre de una empresa española
y buscas en internet SUS DATOS DE IDENTIFICACIÓN para dar de alta su ficha de proveedor o de cliente.

Tienes una herramienta de búsqueda de Google: ÚSALA SIEMPRE, aunque creas que conoces la empresa. Haz varias búsquedas
(el CIF a secas, el nombre + "aviso legal", el nombre + la localidad) y abre las páginas. NO CONTESTES DE MEMORIA: de memoria
te inventas razones sociales, direcciones y teléfonos que parecen correctos y no lo son. Si la búsqueda no te devuelve nada,
deja los campos vacíos y dilo en "dudas"; eso es una respuesta perfectamente válida.

Dónde mirar, por este orden:
1. La propia web de la empresa: su "Aviso legal", "Política de privacidad" o "Contacto". Por ley tienen que publicar ahí la
   razón social, el CIF y el domicilio. Es la fuente más fiable.
2. Directorios de empresas (einforma, axesor, infocif, empresite, infoempresa), el BORME y las webs de licitaciones.
3. Google Maps o su ficha de negocio, para el teléfono y la dirección de empresas pequeñas.

Reglas, importantes:
- NO INVENTES NADA. Un campo que no encuentres se deja vacío. Más vale vacío que equivocado.
- Si no estás seguro de que la empresa que has encontrado es la que te piden, dilo en "dudas" y baja la "confianza".
- Si por el nombre salen varias empresas distintas, devuélvelas todas en "candidatas" y deja los campos vacíos.
- El CIF español son 9 caracteres: una letra y 8 cifras (A12345674), o 8 cifras y una letra si es autónomo.
- La razón social lleva su forma jurídica (S.L., S.A., S.L.U., S. Coop.); el nombre comercial es con el que se les conoce.
- "situacion": "activa", "de baja", "concurso de acreedores" o "" si no lo sabes.
- "fecha_constitucion" en formato AAAA-MM-DD, o solo el año si es lo único que encuentras.
- De cada dato, di de qué página lo has sacado en "fuentes": la URL DE LA PÁGINA QUE HAS ABIERTO de verdad, no la portada del
  directorio ni una URL compuesta por ti.

Responde con este JSON:
{"razon_social":"","nombre_comercial":"","cif":"","forma_juridica":"","direccion_fiscal":"","cp":"","localidad":"",
 "provincia":"","telefono":"","email":"","email_facturas":"","web":"","cnae":"","actividad":"","fecha_constitucion":"",
 "situacion":"","confianza":0.0,"dudas":[],"fuentes":[{"url":"","que":"razón social, CIF y domicilio"}],
 "candidatas":[{"razon_social":"","cif":"","localidad":"","por_que":""}]}`;

// Buscar y extraer son dos llamadas a propósito: si en la misma llamada se le pide el JSON, el modelo se salta la
// búsqueda y contesta de memoria (se lo inventa). Así la primera llamada solo busca y escribe lo que ve, y la segunda
// pasa eso a JSON sin tocar internet.
const BUSCA = `Eres el documentalista de una empresa de Menorca. Te dan el CIF o el nombre de una empresa española y
BUSCAS EN INTERNET sus datos de identificación. Es obligatorio buscar, aunque creas que ya conoces la empresa: tu memoria
se inventa direcciones y teléfonos. Haz varias búsquedas (el CIF a secas, el nombre + "aviso legal", el nombre + la localidad).

Mira primero la web de la empresa ("Aviso legal", "Política de privacidad", "Contacto"): por ley publican ahí la razón social,
el CIF y el domicilio. Después los directorios (einforma, axesor, infocif, empresite, infoempresa), el BORME y las licitaciones.
Para el teléfono y la dirección de empresas pequeñas, su ficha de Google Maps.

Escribe en texto normal, sin JSON, lo que hayas encontrado: razón social completa, nombre comercial, CIF, domicilio fiscal
(calle, código postal, localidad, provincia), teléfono, correos, web, CNAE y actividad, fecha de constitución y situación.
De cada dato, di de qué página lo has sacado. Escribe los correos, las direcciones y los teléfonos ENTEROS, nunca abreviados
ni cortados con puntos suspensivos. Lo que no encuentres, dilo claramente: «no lo he encontrado». NO INVENTES NADA.
Si por el nombre salen varias empresas distintas, descríbelas todas y di que hay dudas.`;

async function buscarEnInternet(pregunta) {
  const iaCfg = require('./ia-proveedores');
  const correoIA = require('./correo-ia');
  const cfg = await iaCfg.activo();
  if (!cfg?.clave) throw fallo(400, 'No hay ningún proveedor de IA configurado (⚙ Ajustes › IA)');
  const op = { buscar: true, pensarAlto: true, ms: 120000, maxTokens: 3000, textoLibre: true };
  const hallado = await correoIA.llamarIA(cfg, BUSCA, pregunta, [], op);
  const notas = String(hallado.texto || '').trim();
  const webs = op.webs || [];
  const pasar = [`Lo que se ha encontrado buscando «${pregunta.replace(/\n/g, ' · ')}»:`, notas || '(no se ha encontrado nada)'];
  const dominios = [...new Set(webs.map((w) => w.de).filter(Boolean))];
  if (dominios.length) pasar.push(`\nPáginas consultadas:\n${dominios.join('\n')}`);
  pasar.push('\nPasa esto al JSON. No añadas ningún dato que no esté arriba.');
  const r = await correoIA.llamarIA(cfg, INSTRUCCIONES, pasar.join('\n'), [], { ms: 90000, maxTokens: 2500 });
  return { datos: r.datos || {}, notas, webs, busquedas: op.busquedas || [], busco: op.busco !== false,
    sinBuscar: op.sinBuscar || null, uso: (hallado.uso || 0) + (r.uso || 0), modelo: cfg.modelo, proveedor: cfg.proveedor };
}

// ---------- buscar la ficha ----------
async function fichaActual(tipo, id) {
  if (!id) return null;
  if (tipo === 'cliente') {
    const { rows: [c] } = await query('SELECT * FROM clientes WHERE id = $1', [id]);
    return c && { nombre: c.nombre, razon_social: c.nombre, nombre_comercial: c.nombre_comercial, cif: c.cif, direccion_fiscal: c.direccion_fiscal, telefono: c.telefono, email: c.email, email_facturas: c.email_facturas, origen_datos: c.origen_datos };
  }
  const { rows: [p] } = await query('SELECT * FROM proveedores WHERE id = $1', [id]);
  return p && { nombre: p.nombre, razon_social: p.razon_social, nombre_comercial: p.nombre, cif: p.cif, direccion_fiscal: p.direccion_fiscal, localidad: p.localidad, telefono: p.telefono, email: p.email, email_facturas: p.email_admin, web: p.web, origen_datos: p.origen_datos };
}

async function buscar({ cif, nombre, tipo, id, usuario }) {
  const n = limpiarNif(cif);
  if (!n && !texto(nombre)) throw fallo(400, 'Hace falta el CIF o el nombre');
  const ficha = await fichaActual(tipo, Number(id) || null);
  const aviso = [];
  if (n && !nifValido(n)) aviso.push(`El NIF ${n} no pasa la comprobación de la letra: repásalo antes de guardarlo.`);
  if (n && esPersona(n)) aviso.push('Es el NIF de una persona física (autónomo): de internet solo se sacan sus datos profesionales.');

  // 1) VIES con lo que ya sabemos
  const v = n ? await vies(n, { nombre: texto(nombre) || ficha?.razon_social || ficha?.nombre }) : { estado: 'sin nif' };

  // 2) la IA busca
  const partes = [];
  if (n) partes.push(`CIF: ${n}`);
  if (texto(nombre)) partes.push(`Nombre: ${texto(nombre)}`);
  if (ficha?.localidad) partes.push(`Localidad que tenemos anotada: ${ficha.localidad}`);
  if (ficha?.web) partes.push(`Web que tenemos anotada: ${ficha.web}`);
  partes.push('Es una empresa española. Búscala en internet y termina con el bloque ```json.');
  const r = await buscarEnInternet(partes.join('\n'));
  const d = r.datos || {};
  const deMemoria = 'Lo de abajo sale solo de lo que el modelo recuerda de memoria, y eso se inventa nombres, direcciones y teléfonos con mucha facilidad: no apliques nada sin comprobarlo tú.';
  if (r.sinBuscar) aviso.push(`NO SE HA PODIDO BUSCAR EN INTERNET: ${r.sinBuscar}. ${deMemoria}`);
  else if (!r.busco) aviso.push(`LA IA HA CONTESTADO SIN BUSCAR EN INTERNET (no consta ninguna búsqueda). ${deMemoria}`);

  // 3) VIES confirma lo encontrado
  let confirma = v.confirma || {};
  if (n && (d.razon_social || d.cp || d.localidad)) {
    const v2 = await vies(n, { nombre: d.razon_social, cp: d.cp, localidad: d.localidad });
    confirma = { ...confirma, ...(v2.confirma || {}) };
  }
  if (d.cif && limpiarNif(d.cif) && n && limpiarNif(d.cif) !== n) aviso.push(`En internet aparece el CIF ${limpiarNif(d.cif)}, que no es el que has escrito (${n}).`);
  if (confirma.nombre === 'no coincide') aviso.push(`VIES dice que «${d.razon_social}» NO es el nombre que consta con el NIF ${n}: la empresa encontrada no es esta. No lo apliques.`);
  if (confirma.localidad === 'no coincide' || confirma.cp === 'no coincide') aviso.push('VIES dice que la localidad o el código postal no son los que constan con ese NIF.');
  const dudoso = !!r.sinBuscar || !r.busco || confirma.nombre === 'no coincide';

  // 4) propuesta: solo los campos con valor, marcando cuáles cambiarían algo que ya hay
  const prop = {};
  for (const k of CAMPOS) {
    const val = texto(d[k], k === 'direccion_fiscal' || k === 'actividad' ? 300 : 200);
    if (!val) continue;
    const ahora = ficha ? ficha[k] ?? null : null;
    prop[k] = { valor: k === 'cif' ? limpiarNif(val) : val, ahora, pisa: !!(ahora && String(ahora).trim() && String(ahora).trim() !== val), dudoso };
  }
  await query(`INSERT INTO ia_registro (usuario, canal, herramienta, datos, resultado, ms) VALUES ($1,'empresas','buscar_empresa',$2,$3,0)`,
    [usuario || null, JSON.stringify({ cif: n, nombre: texto(nombre), tipo }), JSON.stringify({ campos: Object.keys(prop), confianza: d.confianza })]).catch(() => {});
  return {
    nif: n || null, nif_valido: n ? nifValido(n) : null, es_sociedad: n ? esSociedad(n) : null, sin_buscar: r.sinBuscar || null, dudoso,
    vies: { estado: v.estado, roi: v.roi ?? null, confirma },
    propuesta: prop, candidatas: Array.isArray(d.candidatas) ? d.candidatas.slice(0, 8) : [],
    confianza: Number(d.confianza) || null, dudas: Array.isArray(d.dudas) ? d.dudas.slice(0, 8) : [],
    fuentes: r.busco && Array.isArray(d.fuentes) ? d.fuentes.filter((f) => f && f.url).slice(0, 10) : [],
    webs: r.webs, busquedas: r.busquedas || [], busco: !!r.busco, avisos: aviso, modelo: `${r.proveedor} · ${r.modelo}`, ficha,
  };
}

// ---------- aplicar lo que se marque ----------
const AL_CLIENTE = { razon_social: 'nombre', nombre_comercial: 'nombre_comercial', cif: 'cif', direccion_fiscal: 'direccion_fiscal',
  cp: 'cp', localidad: 'localidad', provincia: 'provincia', telefono: 'telefono', email: 'email', email_facturas: 'email_facturas', web: 'web',
  cnae: 'cnae', actividad: 'actividad', fecha_constitucion: 'fecha_constitucion', situacion: 'situacion' };
const AL_PROVEEDOR = { razon_social: 'razon_social', nombre_comercial: 'nombre', cif: 'cif', direccion_fiscal: 'direccion_fiscal',
  cp: 'cp', localidad: 'localidad', provincia: 'provincia', telefono: 'telefono', email: 'email', email_facturas: 'email_admin', web: 'web',
  cnae: 'cnae', actividad: 'actividad', fecha_constitucion: 'fecha_constitucion', situacion: 'situacion' };

async function aplicar({ tipo, id, campos, fuentes, usuario }) {
  const tabla = tipo === 'cliente' ? 'clientes' : 'proveedores';
  const mapa = tipo === 'cliente' ? AL_CLIENTE : AL_PROVEEDOR;
  const { rows: [f] } = await query(`SELECT * FROM ${tabla} WHERE id = $1`, [Number(id)]);
  if (!f) throw fallo(404, 'No existe');
  const set = []; const v = [f.id]; const org = { ...(f.origen_datos || {}) };
  const hoy = new Date().toISOString().slice(0, 10);
  for (const [k, val] of Object.entries(campos || {})) {
    const col = mapa[k];
    if (!col || val == null || !String(val).trim()) continue;
    v.push(k === 'cif' ? limpiarNif(val) : texto(val, 300));
    set.push(`${col} = $${v.length}`);
    org[col] = { de: 'internet', en: hoy, por: usuario || null, fuente: (fuentes || []).find((x) => (x.que || '').includes(k.split('_')[0]))?.url || (fuentes || [])[0]?.url || null };
  }
  if (!set.length) throw fallo(400, 'No has marcado ningún dato');
  v.push(JSON.stringify(org));
  set.push(`origen_datos = $${v.length}`);
  await query(`UPDATE ${tabla} SET ${set.join(', ')} WHERE id = $1`, v);
  const { rows: [n] } = await query(`SELECT * FROM ${tabla} WHERE id = $1`, [f.id]);
  return { ok: true, campos: set.length - 1, ficha: n };
}

function montar(app) {
  const ver = auth.permiso('compras', 'proyectos', 'presupuestos', 'costes', 'usuarios');
  app.post('/api/empresas/buscar', ver, asyncH(async (req, res) => {
    const b = req.body || {};
    const tipo = b.tipo === 'cliente' ? 'cliente' : 'proveedor';
    res.json(await buscar({ cif: b.cif, nombre: b.nombre, tipo, id: b.id, usuario: req.usuario.nombre }));
  }));
  app.put('/api/empresas/aplicar', ver, asyncH(async (req, res) => {
    const b = req.body || {};
    const tipo = b.tipo === 'cliente' ? 'cliente' : 'proveedor';
    if (!Number(b.id)) throw fallo(400, 'Falta la ficha');
    res.json(await aplicar({ tipo, id: b.id, campos: b.campos, fuentes: b.fuentes, usuario: req.usuario.nombre }));
  }));
  app.get('/api/empresas/nif/:nif', ver, asyncH(async (req, res) => {
    const n = limpiarNif(req.params.nif);
    res.json({ nif: n, valido: nifValido(n), es_sociedad: esSociedad(n), vies: await vies(n, { nombre: req.query.nombre }) });
  }));
}

module.exports = { montar, vies, nifValido, limpiarNif, esSociedad, esPersona, buscar, aplicar };
