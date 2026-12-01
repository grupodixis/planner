/* Categorías de los artículos (lista de materiales y herramientas): para qué se usa cada artículo.
   · Materia prima de los proyectos, ferretería y accesorios, consumibles de taller, EPI, repuestos de nuestras máquinas,
     herramientas, oficina y varios. Se pueden añadir más y cambiar nombre, icono y a dónde va su coste.
   · Cada categoría dice a dónde va su coste por defecto (imputar): a un proyecto, general (taller, oficina) o maquinaria.
     En Facturas y gastos, una línea sin pedido ni proyecto de un artículo «general» o «maquinaria» se propone como general.
   · Los artículos se clasifican solos por su familia y su nombre (categoria_manual = FALSE); lo que alguien cambia a mano
     queda fijo. Los repuestos pueden decir de qué máquinas son (catalogo.maquinas, recursos de tipo máquina). */
const { query } = require('./db');
const auth = require('./auth');

const fallo = (s, m) => Object.assign(new Error(m), { status: s });
const texto = (v, n) => (v == null ? null : String(v).trim().slice(0, n) || null);
const plano = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

const SEMILLA = [
  ['materia_prima', '🧱', 'Materia prima', 'Perfiles, tubos, chapas, aluminio, inox, vidrio, paneles, pintura…: lo que se transforma o queda en el proyecto', 'proyecto'],
  ['ferreteria', '🔩', 'Ferretería y accesorios', 'Tornillería, anclajes, herrajes, tapones, sellado, eléctrico, automatismos, elevación y amarre', 'proyecto'],
  ['consumible', '🧪', 'Consumibles de taller', 'Hilo y electrodos, gases, discos y abrasivos, brocas, aceites, embalaje…: se gastan trabajando', 'general'],
  ['epi', '🦺', 'EPI y seguridad', 'Guantes, gafas, mascarillas, tapones, ropa y señalización', 'general'],
  ['repuesto', '⚙', 'Repuestos de maquinaria', 'Piezas para nuestras máquinas y vehículos (se puede decir de cuáles)', 'maquinaria'],
  ['herramienta', '🔧', 'Herramientas', 'Herramienta de mano y pequeña maquinaria', 'general'],
  ['oficina', '🗂', 'Oficina y varios', 'Material de oficina, limpieza y lo que no es de ninguna de las otras', 'general'],
];
const FAMILIA = {
  materia_prima: ['Tubos acero', 'Tubos inox', 'Pletinas y macizos', 'Perfiles laminados', 'Perfiles inox', 'Chapas', 'Correas', 'Aluminio', 'Paneles y cubiertas', 'Vidrio',
    'Maderas y tableros', 'Rejillas y mallas', 'Pinturas', 'Pinturas y tratamientos', 'Obra'],
  ferreteria: ['Tornillería', 'Anclajes', 'Herrajes', 'Tapones y embellecedores', 'Sellado y adhesivos', 'Eléctrico', 'Automatismos', 'Elevación y amarre'],
  consumible: ['Soldadura', 'Gases', 'Abrasivos y corte', 'Brocas y fresas', 'Consumibles de taller y EPI'],
};
const RE_EPI = /\b(guantes?|casco|gafas?|mascarillas?|filtros? de mascarilla|arnes|botas?|calzado de seguridad|tapones auditivos|protector(es)? auditiv|chaleco|buzo|careta|pantalla de soldar|epi|se[nñ]al|balizamiento)\b/;
const RE_CONSUMIBLE = /\b(rodillos?|brochas?|cinta de carrocero|disolvente|lijas?|trapos?|cepillo de alambre)\b/;
const RE_REPUESTO = /\b(repuesto|recambio|rodamientos?|escobillas?|correa de transmision|filtro de (aceite|aire|gasoil|combustible)|neumaticos?|bateria de (la|carretilla|plataforma)|kit de reparacion)\b/;

let cats = null;
async function categorias() {
  if (!cats) cats = (await query('SELECT * FROM articulo_categorias ORDER BY orden, id')).rows;
  return cats;
}
const olvidar = () => { cats = null; };

// la categoría que le toca a un artículo por su tipo, nombre y familia (o null si no se sabe)
function adivinar(a, cs) {
  const por = (k) => cs.find((c) => c.clave === k && c.activo)?.id || null;
  if (a.tipo === 'herramienta') return por('herramienta');
  const n = ` ${plano(a.nombre)} `;
  const conocida = Object.values(FAMILIA).some((fs) => fs.includes(a.familia));
  if (!conocida && RE_REPUESTO.test(n)) return por('repuesto');      // «recambio» de un rodillo no es un repuesto de máquina
  if (RE_EPI.test(n)) return por('epi');
  if (RE_CONSUMIBLE.test(n)) return por('consumible');
  for (const [k, fams] of Object.entries(FAMILIA)) if (fams.includes(a.familia)) return por(k);
  return null;
}

async function sembrar() {
  const { rows: [n] } = await query('SELECT count(*)::int AS n FROM articulo_categorias');
  if (!n.n) {
    for (const [i, [clave, icono, nombre, descripcion, imputar]] of SEMILLA.entries()) {
      await query('INSERT INTO articulo_categorias (clave, icono, nombre, descripcion, imputar, orden) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING', [clave, icono, nombre, descripcion, imputar, i * 10]);
    }
    olvidar();
  }
  return clasificar();
}
// pone la categoría a los artículos sin categoría (o a los ids dados, si no se cambió a mano)
async function clasificar(ids = null) {
  const cs = await categorias();
  const { rows } = await query(
    `SELECT id, tipo, familia, nombre FROM catalogo WHERE NOT categoria_manual AND ${ids ? 'id = ANY($1)' : 'categoria_id IS NULL AND activo'}`, ids ? [ids] : []);
  let n = 0;
  const por = new Map();
  for (const a of rows) { const c = adivinar(a, cs); if (c) { if (!por.has(c)) por.set(c, []); por.get(c).push(a.id); n++; } }
  for (const [c, xs] of por) await query('UPDATE catalogo SET categoria_id = $1 WHERE id = ANY($2)', [c, xs]);
  if (n) require('./catalogo').olvidarCache?.();
  return n;
}
// la categoría de un artículo, con su «a dónde va el coste»
async function deArticulo(id) {
  if (!id) return null;
  const { rows: [c] } = await query('SELECT ac.* FROM catalogo c JOIN articulo_categorias ac ON ac.id = c.categoria_id WHERE c.id = $1', [id]);
  return c || null;
}

function montar(app, asyncH) {
  const ver = auth.permiso('compras', 'aprobar_compras', 'logistica', 'escandallo', 'costes', 'usuarios');
  const editar = auth.permiso('compras', 'logistica', 'usuarios');

  app.get('/api/articulos', ver, asyncH(async (req, res) => {
    await clasificar().catch(() => {});
    const q = plano(String(req.query.q || '').slice(0, 100)).trim();
    const cat = String(req.query.categoria || '');
    const tipo = ['material', 'herramienta'].includes(req.query.tipo) ? req.query.tipo : null;
    const palabras = q ? q.split(/\s+/).slice(0, 6) : [];
    const cond = ['c.activo', 'c.fusionado_en IS NULL']; const v = [];
    for (const w of palabras) { v.push(`%${w}%`); cond.push(`translate(lower(c.nombre || ' ' || COALESCE(c.familia, '')), 'áéíóúüñàèòç', 'aeiouunaeoc') LIKE $${v.length}`); }
    if (tipo) { v.push(tipo); cond.push(`c.tipo = $${v.length}`); }
    const base = cond.join(' AND ');
    const vBase = [...v];
    if (cat === 'sin') cond.push('c.categoria_id IS NULL');
    else if (Number(cat)) { v.push(Number(cat)); cond.push(`c.categoria_id = $${v.length}`); }
    const { rows } = await query(
      `SELECT c.id, c.tipo, c.familia, c.nombre, c.unidad, c.categoria_id, c.categoria_manual, c.maquinas, c.origen, c.foto_id,
              (SELECT count(*)::int FROM partida_escandallo e WHERE e.catalogo_id = c.id) AS n_esc,
              (SELECT count(*)::int FROM documento_coste_lineas d WHERE d.catalogo_id = c.id) AS n_docs,
              (SELECT count(DISTINCT p.proveedor_id)::int FROM precios p WHERE p.catalogo_id = c.id AND p.origen <> 'estimado' AND p.proveedor_id IS NOT NULL) AS n_prov
         FROM catalogo c WHERE ${cond.join(' AND ')} ORDER BY c.tipo, c.familia NULLS LAST, c.nombre LIMIT 600`, v);
    const { rows: cuentas } = await query(`SELECT COALESCE(c.categoria_id::text, 'sin') AS k, count(*)::int AS n FROM catalogo c WHERE ${base} GROUP BY 1`, vBase);
    const { rows: maquinas } = await query(`SELECT id, nombre, codigo FROM recursos WHERE tipo = 'maquina' AND activo ORDER BY nombre`);
    res.json({ articulos: rows, cuentas: Object.fromEntries(cuentas.map((x) => [x.k, x.n])), categorias: await categorias(), maquinas, puede: auth.tiene(req.usuario, 'compras') || auth.tiene(req.usuario, 'logistica') || auth.tiene(req.usuario, 'usuarios') });
  }));
  // cambiar la categoría de varios a la vez (queda fija: ya no se clasifica solo)
  app.put('/api/articulos/categoria', editar, asyncH(async (req, res) => {
    const ids = (Array.isArray(req.body?.ids) ? req.body.ids : []).map(Number).filter(Boolean).slice(0, 2000);
    if (!ids.length) throw fallo(400, 'Marca algún artículo');
    const auto = req.body?.categoria_id === 'auto';
    if (auto) {
      await query('UPDATE catalogo SET categoria_manual = FALSE, categoria_id = NULL WHERE id = ANY($1)', [ids]);
      await clasificar(ids);
    } else {
      const c = Number(req.body?.categoria_id) || null;
      if (c && !(await categorias()).some((x) => x.id === c)) throw fallo(400, 'Categoría no válida');
      await query('UPDATE catalogo SET categoria_id = $2, categoria_manual = TRUE WHERE id = ANY($1)', [ids, c]);
    }
    require('./catalogo').olvidarCache?.();
    res.json({ ok: true, n: ids.length });
  }));
  app.put('/api/articulos/:id', editar, asyncH(async (req, res) => {
    const id = Number(req.params.id); const b = req.body || {};
    if (b.categoria_id !== undefined) {
      const c = Number(b.categoria_id) || null;
      if (c && !(await categorias()).some((x) => x.id === c)) throw fallo(400, 'Categoría no válida');
      await query('UPDATE catalogo SET categoria_id = $2, categoria_manual = TRUE WHERE id = $1', [id, c]);
    }
    if (b.maquinas !== undefined) {
      const ms = (Array.isArray(b.maquinas) ? b.maquinas : []).map(Number).filter(Boolean).slice(0, 50);
      await query('UPDATE catalogo SET maquinas = $2 WHERE id = $1', [id, ms]);
    }
    require('./catalogo').olvidarCache?.();
    const { rows: [a] } = await query('SELECT id, categoria_id, categoria_manual, maquinas FROM catalogo WHERE id = $1', [id]);
    if (!a) throw fallo(404, 'Artículo no encontrado');
    res.json(a);
  }));
  // categorías
  app.get('/api/articulo-categorias', ver, asyncH(async (req, res) => res.json(await categorias())));
  app.post('/api/articulo-categorias', editar, asyncH(async (req, res) => {
    const nombre = texto(req.body?.nombre, 60); if (!nombre) throw fallo(400, 'Falta el nombre');
    const imputar = ['proyecto', 'general', 'maquinaria'].includes(req.body?.imputar) ? req.body.imputar : 'proyecto';
    const { rows: [c] } = await query(
      `INSERT INTO articulo_categorias (nombre, icono, descripcion, imputar, orden) VALUES ($1,$2,$3,$4,(SELECT COALESCE(max(orden), 0) + 10 FROM articulo_categorias)) RETURNING *`,
      [nombre, texto(req.body?.icono, 8), texto(req.body?.descripcion, 300), imputar]).catch((e) => { throw e.code === '23505' ? fallo(409, 'Ya hay una categoría con ese nombre') : e; });
    olvidar();
    res.status(201).json(c);
  }));
  app.put('/api/articulo-categorias/:id', editar, asyncH(async (req, res) => {
    const b = req.body || {}; const id = Number(req.params.id); const set = []; const v = [id];
    const poner = (col, val) => { v.push(val); set.push(`${col} = $${v.length}`); };
    if (b.nombre !== undefined) { const n = texto(b.nombre, 60); if (!n) throw fallo(400, 'Falta el nombre'); poner('nombre', n); }
    if (b.icono !== undefined) poner('icono', texto(b.icono, 8));
    if (b.descripcion !== undefined) poner('descripcion', texto(b.descripcion, 300));
    if (b.imputar !== undefined) { if (!['proyecto', 'general', 'maquinaria'].includes(b.imputar)) throw fallo(400, 'No válido'); poner('imputar', b.imputar); }
    if (b.activo !== undefined) poner('activo', !!b.activo);
    if (b.orden !== undefined) poner('orden', Number(b.orden) || 0);
    if (b.cuenta_id !== undefined) poner('cuenta_id', Number(b.cuenta_id) || null);
    if (b.centro_id !== undefined) poner('centro_id', Number(b.centro_id) || null);
    if (set.length) await query(`UPDATE articulo_categorias SET ${set.join(', ')} WHERE id = $1`, v).catch((e) => { throw e.code === '23505' ? fallo(409, 'Ya hay una categoría con ese nombre') : e; });
    olvidar();
    res.json(await categorias());
  }));
}

module.exports = { montar, sembrar, clasificar, categorias, deArticulo, adivinar };
