/* Categorías de los artículos (lista de materiales y herramientas): para qué se usa cada artículo.
   · Materia prima de los proyectos, ferretería y accesorios, consumibles de taller, EPI, repuestos de nuestras máquinas,
     herramientas, oficina y varios. Se pueden añadir más y cambiar nombre, icono y a dónde va su coste.
   · Cada categoría dice a dónde va su coste por defecto (imputar): a un proyecto, general (taller, oficina) o maquinaria.
     En Facturas y gastos, una línea sin pedido ni proyecto de un artículo «general» o «maquinaria» se propone como general.
   · Los artículos se clasifican solos por su familia y su nombre (categoria_manual = FALSE); lo que alguien cambia a mano
     queda fijo. Los repuestos pueden decir de qué máquinas son (catalogo.maquinas, recursos de tipo máquina).
   · Subcategorías (padre_id, un solo nivel): p. ej. Ferretería › Aire comprimido y engrase. Las crea a mano Compras o solas
     las tarifas de proveedor (su grupo). Heredan de su categoría la clave (materia prima, repuesto…), la cuenta y el centro;
     filtrar por una categoría incluye sus subcategorías. */
const { query } = require('./db');
const auth = require('./auth');

// En qué pestaña de 💶 Precios cae cada categoría: son los cinco tipos de línea de un presupuesto
const CLASES = ['material', 'mano_obra', 'maquinaria', 'auxiliar', 'subcontrata'];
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
  // las principales por su orden y, detrás de cada una, sus subcategorías por nombre
  if (!cats) {
    cats = (await query(`SELECT c.*, p.clave AS padre_clave, p.nombre AS padre_nombre, p.reglas_pedido AS padre_reglas_pedido FROM articulo_categorias c LEFT JOIN articulo_categorias p ON p.id = c.padre_id
      ORDER BY COALESCE(p.orden, c.orden), COALESCE(c.padre_id, c.id), c.padre_id NULLS FIRST, lower(c.nombre)`)).rows;
  }
  return cats;
}
// la subcategoría «nombre» dentro de la categoría padreId (la crea si no existe; hereda icono y a dónde va el coste)
async function subcategoria(nombre, padreId) {
  const n = texto(nombre, 60); if (!n || !padreId) return padreId || null;
  const { rows: [p] } = await query('SELECT * FROM articulo_categorias WHERE id = $1', [padreId]);
  if (!p) return null;
  if (p.padre_id) return subcategoria(n, p.padre_id);
  const { rows: [ya] } = await query('SELECT id FROM articulo_categorias WHERE padre_id = $1 AND lower(nombre) = lower($2)', [padreId, n]);
  if (ya) return ya.id;
  // el nombre es único en toda la lista: si ya lo usa otra, se le añade su categoría
  for (const nom of [n, `${n} (${p.nombre})`.slice(0, 60)]) {
    const { rows: [c] } = await query(`INSERT INTO articulo_categorias (nombre, icono, imputar, orden, padre_id) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING id`,
      [nom, p.icono, p.imputar, p.orden, padreId]);
    if (c) { olvidar(); return c.id; }
    const { rows: [otra] } = await query('SELECT id FROM articulo_categorias WHERE padre_id = $1 AND lower(nombre) = lower($2)', [padreId, nom]);
    if (otra) return otra.id;
  }
  return padreId;
}
// ids de una categoría y sus subcategorías
async function conSubs(id) { return [id, ...(await categorias()).filter((c) => c.padre_id === id).map((c) => c.id)]; }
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
  const { rows: [c] } = await query(`SELECT ac.*, COALESCE(ac.clave, p.clave) AS clave, COALESCE(ac.cuenta_id, p.cuenta_id) AS cuenta_id, COALESCE(ac.centro_id, p.centro_id) AS centro_id
      FROM catalogo c JOIN articulo_categorias ac ON ac.id = c.categoria_id LEFT JOIN articulo_categorias p ON p.id = ac.padre_id WHERE c.id = $1`, [id]);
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
    else if (Number(cat)) { v.push(await conSubs(Number(cat))); cond.push(`c.categoria_id = ANY($${v.length})`); }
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
    const padre = Number(req.body?.padre_id) ? (await categorias()).find((x) => x.id === Number(req.body.padre_id) && !x.padre_id) : null;
    if (req.body?.padre_id && !padre) throw fallo(400, 'Categoría principal no válida');
    const imputar = ['proyecto', 'general', 'maquinaria'].includes(req.body?.imputar) ? req.body.imputar : padre?.imputar || 'proyecto';
    // la clase decide en qué pestaña de 💶 Precios cae; una subcategoría tiene la de su padre
    const clase = padre ? padre.clase : (CLASES.includes(req.body?.clase) ? req.body.clase : 'material');
    const { rows: [c] } = await query(
      `INSERT INTO articulo_categorias (nombre, icono, descripcion, imputar, orden, padre_id, clase) VALUES ($1,$2,$3,$4,COALESCE($6, (SELECT COALESCE(max(orden), 0) + 10 FROM articulo_categorias)),$5,$7) RETURNING *`,
      [nombre, texto(req.body?.icono, 8) || padre?.icono || null, texto(req.body?.descripcion, 300), imputar, padre?.id || null, padre?.orden ?? null, clase]).catch((e) => { throw e.code === '23505' ? fallo(409, 'Ya hay una categoría con ese nombre') : e; });
    olvidar();
    res.status(201).json((await categorias()).find((x) => x.id === c.id) || c);
  }));
  app.put('/api/articulo-categorias/:id', editar, asyncH(async (req, res) => {
    const b = req.body || {}; const id = Number(req.params.id); const set = []; const v = [id];
    const poner = (col, val) => { v.push(val); set.push(`${col} = $${v.length}`); };
    if (b.nombre !== undefined) { const n = texto(b.nombre, 60); if (!n) throw fallo(400, 'Falta el nombre'); poner('nombre', n); }
    if (b.icono !== undefined) poner('icono', texto(b.icono, 8));
    if (b.descripcion !== undefined) poner('descripcion', texto(b.descripcion, 300));
    if (b.imputar !== undefined) { if (!['proyecto', 'general', 'maquinaria'].includes(b.imputar)) throw fallo(400, 'No válido'); poner('imputar', b.imputar); }
    if (b.activo !== undefined) poner('activo', !!b.activo);
    if (b.clase !== undefined) { if (!CLASES.includes(b.clase)) throw fallo(400, 'Clase no válida'); poner('clase', b.clase); }
    if (b.orden !== undefined) poner('orden', Number(b.orden) || 0);
    if (b.cuenta_id !== undefined) poner('cuenta_id', Number(b.cuenta_id) || null);
    if (b.centro_id !== undefined) poner('centro_id', Number(b.centro_id) || null);
    // cómo se compra lo de esta familia: barras de 6 ml, chapas de 2500×1250, a medida… (null = la de su categoría madre)
    if (b.reglas_pedido !== undefined) {
      const r = b.reglas_pedido ? require('./reglas-pedido').normalizar(b.reglas_pedido) : null;
      if (b.reglas_pedido && !r) throw fallo(400, 'Reglas de pedido no válidas: falta el formato');
      poner('reglas_pedido', r ? JSON.stringify(r) : null);
    }
    if (b.padre_id !== undefined) {
      const pid = Number(b.padre_id) || null; const cs = await categorias();
      if (pid && (pid === id || !cs.some((x) => x.id === pid && !x.padre_id))) throw fallo(400, 'Categoría principal no válida');
      if (pid && cs.some((x) => x.padre_id === id)) throw fallo(400, 'Esta categoría tiene subcategorías: no puede ir dentro de otra');
      // al meterla dentro de otra hereda su clase: una subcategoría no puede caer en otra pestaña que su padre
      if (pid) poner('clase', cs.find((x) => x.id === pid)?.clase || 'material');
      poner('padre_id', pid);
      if (pid) { v.push(pid); set.push(`orden = (SELECT orden FROM articulo_categorias WHERE id = $${v.length})`); }
    }
    if (set.length) await query(`UPDATE articulo_categorias SET ${set.join(', ')} WHERE id = $1`, v).catch((e) => { throw e.code === '23505' ? fallo(409, 'Ya hay una categoría con ese nombre') : e; });
    olvidar();
    res.json(await categorias());
  }));
}

module.exports = { montar, sembrar, clasificar, categorias, deArticulo, adivinar, subcategoria, olvidar };
