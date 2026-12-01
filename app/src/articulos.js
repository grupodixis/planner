/* Artículo único: cada material comprado, pedido o presupuestado es UN artículo de la lista de materiales (catalogo).
   · clave(nombre): el nombre sin acentos, con las medidas unificadas (40×40×2 = 40x40x2 = 40 x 40 x 2), las abreviaturas
     y sinónimos de siempre (galv = galvanizado, platina = pletina, ángulo = angular…), sin palabras que no distinguen
     (perfil, acero, barra…) y con las palabras ordenadas. Dos artículos con la misma clave son el mismo.
   · existente(tipo, nombre): antes de crear uno, el que ya hay (o al que se fusionó). Lo usan crearMaterial y «＋ Añadir».
   · resolver(): a qué artículo corresponde una línea de un albarán, factura o ticket: el del pedido (su escandallo), cómo
     lo llama ese proveedor (proveedor_alias, se aprende al aprobar), o el que encaja por nombre y medidas.
   · grupos() / fusionar(): los artículos que ya están repetidos los detecta el sistema; Compras o Logística confirman
     «Fusionar» (todo pasa al que se queda: escandallos, precios, presupuestos, peticiones, alias, documentos) o
     «No son el mismo» (catalogo_distintos, no se vuelve a proponer). */
const { query, tx } = require('./db');

const ABREV = [[/\bgalv\b\.?/g, 'galvanizado'], [/\bgalvaniz\w*/g, 'galvanizado'], [/\balum\b\.?/g, 'aluminio'], [/\binox\w*/g, 'inox'],
  [/\bplatina\b/g, 'pletina'], [/\bangulo\b/g, 'angular'], [/\bl\.?\s?(?=\d)/g, 'angular '], [/\bvarilla (redonda|lisa)\b/g, 'redondo macizo liso'],
  [/\btubo (cuad|cuadr)\w*/g, 'tubo cuadrado'], [/\brect\w*\b/g, 'rectangular'], [/\bred\w*\b(?= ?\d)/g, 'redondo'], [/\bud?s?\b\.?/g, ''],
  [/\bmts?\b\.?/g, 'm'], [/\bmetros?\b/g, 'm'], [/\bmilimetros?\b/g, 'mm']];
const VACIAS = new Set(['de', 'del', 'en', 'con', 'el', 'la', 'los', 'las', 'para', 'y', 'perfil', 'perfiles', 'acero', 'laminado', 'laminada', 'estructural',
  'metalico', 'metalica', 'barra', 'barras', 'pieza', 'piezas', 'material', 'hierro', 'calidad', 'medida', 'tipo', 'ref', 'mod', 'modelo']);

function clave(nombre) {
  let s = String(nombre || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/\bdimension\s+[a-z]\b\s*:?/g, ' ')   // «Dimensión T: 10 mm» de las tarifas = «10 mm»
    .replace(/(\d)[\s]*[x×*✕][\s]*(?=\d)/g, '$1x').replace(/(\d),(\d)/g, '$1.$2').replace(/(\d)\s+(mm|m)\b/g, '$1$2');
  for (const [re, por] of ABREV) s = s.replace(re, por);
  // un tubo de lados iguales es cuadrado; de lados distintos, rectangular (aunque no lo diga)
  if (/\btubo\b/.test(s) && !/\b(cuadrado|rectangular|redondo)\b/.test(s)) {
    const m = s.match(/\b(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)x\d/); if (m) s += m[1] === m[2] ? ' cuadrado' : ' rectangular';
  }
  const t = s.replace(/[^a-z0-9.ñ]+/g, ' ').replace(/\.(?!\d)/g, ' ').split(/\s+/).filter((x) => x && !VACIAS.has(x));
  return [...new Set(t)].sort().join(' ');
}


/* Firma técnica de la ferretería (tornillería, tuercas, arandelas, varillas, tacos…): tipo + norma + métrica + largo +
   calidad / material + acabado. Dos nombres muy distintos («Tornillo DIN 933 M8×20 8.8 cincado» y «Tornillo din-933 de
   cabeza hexagonal… · M-8 · 20 mm · cincado») dan la misma firma. Estricta: si a uno le falta un dato que el otro tiene
   (el acabado, la calidad), no es la misma. Solo vale con norma o tipo + métrica. */
const NORMAS = { iso4017: 'din933', iso4014: 'din931', iso4032: 'din934', iso7089: 'din125', iso7090: 'din125b', iso4762: 'din912', iso7045: 'din7985',
  iso7046: 'din965', iso10642: 'din7991', iso4026: 'din913', iso4027: 'din914', iso4029: 'din916', iso8752: 'din1481', iso7040: 'din982', iso10511: 'din985' };
const TIPOS_F = ['tornillo', 'tuerca', 'arandela', 'varilla', 'esparrago', 'taco', 'anclaje', 'perno', 'remache', 'pasador', 'grapa', 'tirafondo', 'broca', 'macho', 'terraja'];
function firma(nombre) {
  let s = String(nombre || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/dimension [a-z]:/g, ' ').replace(/,(?=\d)/g, '.');
  const tipo = TIPOS_F.find((t) => new RegExp(`\\b${t}`).test(s)) || null;
  let norma = (s.match(/\b(din|iso|une|en)\s*-?\s*(\d{2,5})\b/) || []).slice(1).join('') || null;
  if (norma && NORMAS[norma]) norma = NORMAS[norma];
  const mm = s.match(/\bm\s*-?\s*(\d+(?:\.\d+)?)(?:\s*[x×*]\s*(\d+(?:\.\d+)?))?/);
  const metrica = mm ? `m${Number(mm[1])}` : null;
  let largo = mm?.[2] ? Number(mm[2]) : null;
  if (metrica && largo == null) {
    const resto = s.slice(s.indexOf(mm[0]) + mm[0].length);
    const l2 = resto.match(/\b(\d+(?:\.\d+)?)\s*mm\b/); if (l2) largo = Number(l2[1]);
  }
  const calidad = (s.match(/\b(4\.6|4\.8|5\.6|5\.8|6\.8|8\.8|10\.9|12\.9)\b/) || [])[1] || (s.match(/\b(a2|a4)\b/) || [])[1] || (/\binox/.test(s) ? 'inox' : null);
  const acabado = /\bgalvaniz\w*\s+(en\s+)?caliente|\bgalv\w*\s+cal/.test(s) ? 'galv_caliente' : /\bcinc|\bzinc|\bzincad|\bcincad|\bbicrom/.test(s) ? 'cincado'
    : /\bgalv/.test(s) ? 'galvanizado' : /\bdacromet|\bgeomet/.test(s) ? 'geomet' : /\blaton/.test(s) ? 'laton' : null;
  if (!metrica || !(norma || tipo)) return null;
  return [tipo || '', norma || '', metrica, largo ?? '', calidad || '', acabado || ''].join('|');
}

// El artículo que ya existe con ese nombre (exacto, o con la misma clave); si se fusionó, al que se fusionó
async function existente(tipo, nombre) {
  const { rows: exacto } = await query(`SELECT id, fusionado_en FROM catalogo WHERE tipo = $1 AND lower(nombre) = lower($2) LIMIT 1`, [tipo, String(nombre || '').trim()]);
  if (exacto[0]) return exacto[0].fusionado_en || exacto[0].id;
  const k = clave(nombre); if (!k || k.length < 4) return null;
  const { rows } = await query(`SELECT id, nombre FROM catalogo WHERE tipo = $1 AND activo AND fusionado_en IS NULL`, [tipo]);
  const m = rows.filter((r) => clave(r.nombre) === k);
  return m.length === 1 ? m[0].id : null;
}

// ¿Qué artículo es esta línea? { id, por } o null
async function resolver({ proveedorId = null, concepto, escandalloId = null }) {
  if (escandalloId) {
    const { rows: [e] } = await query('SELECT catalogo_id FROM partida_escandallo WHERE id = $1', [escandalloId]);
    if (e?.catalogo_id) return { id: await vivo(e.catalogo_id), por: 'pedido' };
  }
  if (proveedorId && concepto) {
    const { rows: [a] } = await query('SELECT catalogo_id FROM proveedor_alias WHERE proveedor_id = $1 AND su_norm = $2 AND catalogo_id IS NOT NULL', [proveedorId, require('./precios').norm(concepto)]);
    if (a) return { id: await vivo(a.catalogo_id), por: 'alias' };
    // referencia de la tarifa de ese proveedor (p. ej. «FP54574 Tornillo DIN 933…»)
    const refs = String(concepto).toUpperCase().match(/\b[A-Z]{1,5}[-.]?\d{3,}[A-Z0-9-]*\b/g);
    if (refs) {
      const { rows: [t] } = await query(`SELECT ta.catalogo_id FROM tarifa_articulos ta JOIN tarifas tf ON tf.id = ta.tarifa_id
          WHERE tf.proveedor_id = $1 AND ta.ref = ANY($2) AND ta.catalogo_id IS NOT NULL LIMIT 1`, [proveedorId, refs]).catch(() => ({ rows: [] }));
      if (t) return { id: await vivo(t.catalogo_id), por: 'tarifa' };
    }
  }
  if (!concepto) return null;
  const e = await existente('material', concepto);
  if (e) return { id: e, por: 'nombre' };
  const m = await require('./presupuestos-ia').emparejar(concepto).catch(() => null);
  return m ? { id: await vivo(m.id), por: 'parecido' } : null;
}
// si el artículo se fusionó, el que se quedó
async function vivo(id) {
  const { rows: [c] } = await query('SELECT fusionado_en FROM catalogo WHERE id = $1', [id]);
  return c?.fusionado_en || id;
}
async function aprenderAlias(proveedorId, suTexto, catalogoId) {
  if (!proveedorId || !suTexto || !catalogoId) return;
  const { rows: [c] } = await query('SELECT nombre FROM catalogo WHERE id = $1', [catalogoId]);
  await query(`INSERT INTO proveedor_alias (proveedor_id, su_texto, su_norm, catalogo_id, descripcion) VALUES ($1,$2,$3,$4,$5)
    ON CONFLICT (proveedor_id, su_norm) DO UPDATE SET catalogo_id = EXCLUDED.catalogo_id, descripcion = EXCLUDED.descripcion, veces = proveedor_alias.veces + 1, ultimo = now()`,
  [proveedorId, String(suTexto).slice(0, 300), require('./precios').norm(suTexto), catalogoId, c?.nombre || null]);
}

/* ---------- repetidos ---------- */
// Grupos de artículos activos con la misma clave (sin las parejas marcadas como distintas)
async function grupos() {
  const { rows } = await query(
    `SELECT c.id, c.tipo, c.familia, c.nombre, c.unidad, c.origen, c.equiv,
            (SELECT count(*)::int FROM partida_escandallo e WHERE e.catalogo_id = c.id) AS n_esc,
            (SELECT count(*)::int FROM precios p WHERE p.catalogo_id = c.id AND p.origen <> 'estimado') AS n_precios,
            (SELECT count(*)::int FROM presupuesto_lineas l WHERE l.catalogo_id = c.id) AS n_pres
       FROM catalogo c WHERE c.activo AND c.fusionado_en IS NULL`);
  const { rows: dist } = await query('SELECT a, b FROM catalogo_distintos');
  const no = new Set(dist.map((d) => `${Math.min(d.a, d.b)}-${Math.max(d.a, d.b)}`));
  const por = new Map();
  for (const r of rows) { const k = `${r.tipo}|${clave(r.nombre)}`; if (k.split('|')[1].length < 4) continue; if (!por.has(k)) por.set(k, []); por.get(k).push(r); }
  // además, por firma técnica (tornillería…): los que la clave no junta
  const enClave = new Set([...por.values()].filter((xs) => xs.length > 1).flat().map((x) => x.id));
  for (const r of rows) {
    if (enClave.has(r.id)) continue;
    const f = firma(r.nombre); if (!f) continue;
    const k = `${r.tipo}|firma:${f}`; if (!por.has(k)) por.set(k, []); por.get(k).push(r);
  }
  const out = [];
  for (const [k, xs] of por) {
    if (xs.length < 2) continue;
    // fuera las parejas que alguien dijo que no son el mismo
    const quedan = xs.filter((x) => xs.some((y) => y.id !== x.id && !no.has(`${Math.min(x.id, y.id)}-${Math.max(x.id, y.id)}`)));
    if (quedan.length < 2) continue;
    const uso = (x) => x.n_esc * 3 + x.n_pres * 2 + x.n_precios + (x.origen === 'base' ? 0.5 : 0);
    quedan.sort((a, b) => uso(b) - uso(a) || a.id - b.id);
    out.push({ clave: k.includes('|firma:') ? `misma ficha técnica: ${k.split('|firma:')[1].split('|').filter(Boolean).join(' · ')}` : k.split('|')[1], tipo: quedan[0].tipo, articulos: quedan, propuesto: quedan[0].id });
  }
  return out.sort((a, b) => b.articulos.length - a.articulos.length || a.clave.localeCompare(b.clave));
}

// Todo lo que apunta a los repetidos pasa al que se queda; los repetidos quedan inactivos, «fusionados en»
async function fusionar(quedaId, quitarIds, usuarioId) {
  const quitar = [...new Set(quitarIds.map(Number).filter((x) => x && x !== Number(quedaId)))];
  if (!quitar.length) return 0;
  await tx(async (c) => {
    const { rows: [q] } = await c.query('SELECT id, tipo FROM catalogo WHERE id = $1 AND activo AND fusionado_en IS NULL', [quedaId]);
    if (!q) throw Object.assign(new Error('El artículo que se queda no existe o ya está fusionado'), { status: 400 });
    for (const t of ['partida_escandallo', 'tarea_herramienta', 'precios', 'presupuesto_lineas', 'solicitud_lineas', 'documento_coste_lineas', 'tarifa_articulos']) {
      await c.query(`UPDATE ${t} SET catalogo_id = $1 WHERE catalogo_id = ANY($2)`, [quedaId, quitar]);
    }
    // alias del proveedor: si ya hay uno igual apuntando al que se queda, el repetido sobra
    await c.query(`DELETE FROM proveedor_alias a WHERE a.catalogo_id = ANY($2) AND EXISTS (SELECT 1 FROM proveedor_alias b WHERE b.proveedor_id = a.proveedor_id AND b.su_norm = a.su_norm AND b.catalogo_id = $1)`, [quedaId, quitar]);
    await c.query('UPDATE proveedor_alias SET catalogo_id = $1 WHERE catalogo_id = ANY($2)', [quedaId, quitar]);
    // y sus nombres quedan como alias «de la casa» (para que el sistema los reconozca)
    await c.query(`UPDATE catalogo SET activo = FALSE, fusionado_en = $1, fusionado_por = $3, fusionado_fecha = now() WHERE id = ANY($2)`, [quedaId, quitar, usuarioId || null]);
    await c.query(`UPDATE catalogo SET fusionado_en = $1 WHERE fusionado_en = ANY($2)`, [quedaId, quitar]);   // los que ya apuntaban a uno de ellos
  });
  require('./catalogo').olvidarCache?.();
  return quitar.length;
}

function montar(app, asyncH) {
  const auth = require('./auth');
  const puede = auth.permiso('compras', 'logistica');
  app.get('/api/catalogo-repetidos', puede, asyncH(async (req, res) => res.json(await grupos())));
  app.post('/api/catalogo-repetidos/fusionar', puede, asyncH(async (req, res) => {
    const b = req.body || {};
    res.json({ fusionados: await fusionar(Number(b.queda), Array.isArray(b.quitar) ? b.quitar : [], req.usuario.id) });
  }));
  app.post('/api/catalogo-repetidos/distintos', puede, asyncH(async (req, res) => {
    const ids = (Array.isArray(req.body?.ids) ? req.body.ids : []).map(Number).filter(Boolean);
    for (const a of ids) for (const b of ids) if (a < b) await query('INSERT INTO catalogo_distintos (a, b, por) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [a, b, req.usuario.id]);
    res.json({ ok: true });
  }));
}

module.exports = { firma, montar, clave, existente, resolver, aprenderAlias, grupos, fusionar, vivo };
