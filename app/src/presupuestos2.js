/* Presupuestos v2 — de cero (diseño: claude/diseno-presupuestos-v2.md).
   Va AL LADO del módulo actual, que sigue intacto; se migrará cuando convenza.

   Modelo de Presto / Arquímedes / BC3, cuatro piezas y nada más:
     · BANCO     compuestos reutilizables (p2_compuestos). Los materiales son `catalogo` y la mano de obra y la
                 maquinaria son `tarifa`: ya existen y no se duplican.
     · ÁRBOL     capítulos → partidas.
     · MEDICIÓN  uds × largo × ancho × alto (o kg). La medición es la suma: nunca se teclea.
     · DESCOMP.  concepto · rendimiento · precio. La suma es el precio unitario: tampoco se teclea.

   Un compuesto entra en una partida CERRADO (una línea ligada al banco, que se actualiza si el banco cambia) o
   ABIERTO (sus líneas se copian dentro y se editan; a partir de ahí el presupuesto es dueño de su copia).
   Sin IA: todo se compone a mano. La IA vendrá después, y su trabajo será elegir compuesto, parámetros y medida. */
const { query, tx } = require('./db');
const auth = require('./auth');
const precios = require('./precios');
const tarifa = require('./tarifa');
const U = require('./unidades');

const fallo = (s, m) => Object.assign(new Error(m), { status: s });
const num = (v) => (v === '' || v == null || !Number.isFinite(Number(v)) ? null : Number(v));
const texto = (v, n) => (v == null ? null : String(v).trim().slice(0, n) || null);
const r2 = (x) => Math.round((x + Number.EPSILON) * 100) / 100;
const r4 = (x) => Math.round((x + Number.EPSILON) * 10000) / 10000;
const TIPOS = ['material', 'mano_obra', 'maquinaria', 'auxiliar', 'subcontrata', 'otro', 'compuesto'];

/* ---------- precios ---------- */

/* Grupos de margen (decisión 7-12-2026, sobre coste):
     mat · material grande: perfiles, tubos, chapas, vidrio, paneles, aluminio, maderas, automatismos…
     peq · tornillería y pequeño material: tornillería, anclajes, herrajes, pinturas, soldadura, consumibles…
     mo  · mano de obra y maquinaria propia
     sub · subcontratas y auxiliares (galvanizado, lacado, grúa, transporte…)
   El material va por la familia de la lista. Lo que no esté en ninguna de las de pequeño material es grande. */
const GRUPOS = ['mat', 'peq', 'mo', 'sub'];
const FAMILIAS_PEQ = /^(torniller|anclaje|herraje|pintur|soldadur|abrasivo|consumible|gases|sellado|tapones|brocas|aire comprimido|el[eé]ctrico|elevaci[oó]n y amarre)/i;
const grupoDe = (tipo, familia) => (tipo === 'material' ? (FAMILIAS_PEQ.test(familia || '') ? 'peq' : 'mat')
  : tipo === 'mano_obra' || tipo === 'maquinaria' ? 'mo' : 'sub');
const g0 = () => ({ mat: 0, peq: 0, mo: 0, sub: 0 });
const gSuma = (a, b, f = 1) => { for (const k of GRUPOS) a[k] += (b?.[k] || 0) * f; return a; };

async function contexto() {
  const t = await tarifa.datos();
  const tar = new Map();
  for (const x of [...t.mano_obra, ...t.maquinaria]) tar.set(x.id, x);
  // capacidades: quién de la plantilla las tiene validadas (si nadie, ese trabajo no se puede hacer en casa)
  const { rows: caps } = await query(`SELECT k.id, k.nombre, k.familia,
           (SELECT count(*)::int FROM recurso_capacidades rc JOIN recursos r ON r.id = rc.recurso_id AND r.activo
             WHERE rc.capacidad_id = k.id AND rc.estado = 'validada') AS personas
      FROM capacidades k`).catch(() => ({ rows: [] }));
  const cap = new Map(caps.map((k) => [k.id, k]));
  const { rows: fams } = await query(`SELECT id, familia FROM catalogo WHERE tipo = 'material'`);
  const fam = new Map(fams.map((f) => [f.id, f.familia]));
  return { tar, cap, fam, mat: new Map(), cmp: new Map(), kg: new Map() };
}

/* Los kilos que lleva una línea de perfil. En cerrajería el peso no es un dato más: es lo que se galvaniza, lo
   que se transporta y con lo que se contrasta el precio (el acero se compra por kilo aunque se mida en metros).
   Sale de la geometría del propio material —kg/ml de un tubo, kg/m² de una chapa—, nunca se teclea. */
async function kgPorUnidad(catalogoId, unidad, ctx) {
  const k = `${catalogoId}|${unidad}`;
  if (ctx.kg.has(k)) return ctx.kg.get(k);
  let out = null;
  const eq = await U.deCatalogo(catalogoId).catch(() => null);
  const u = U.unidad(unidad);
  if (eq) {
    if (u === 'kg') out = 1;
    else if (u === 'ml' && eq.kg_ml) out = Number(eq.kg_ml);
    else if (u === 'm2' && eq.kg_m2) out = Number(eq.kg_m2);
    else if (eq.factores?.kg) { const c = U.convertirCantidad(1, unidad, 'kg', eq.factores); if (c > 0) out = c; }
  }
  ctx.kg.set(k, out); return out;
}

// Precio de un material de la lista, en la unidad en que se usa la línea
async function precioMaterial(catalogoId, unidad, ctx) {
  const k = `${catalogoId}|${unidad}`;
  if (ctx.mat.has(k)) return ctx.mat.get(k);
  let out = null;
  const h = await precios.habitual({ catalogo_id: catalogoId }).catch(() => null);
  if (h?.precio != null) {
    const p = U.unidad(h.unidad) === U.unidad(unidad) ? h.precio : await U.precioEn(catalogoId, h.precio, h.unidad, unidad).catch(() => null);
    if (p != null) out = { precio: r4(p), fuente: h.origen === 'estimado' ? 'lista (estimado)' : 'lista' };
  }
  ctx.mat.set(k, out); return out;
}

/* ---------- Parámetros y fórmulas ----------
   Una plantilla del banco puede tener parámetros (altura, separación de montantes…) con su valor de serie, y sus
   líneas, en vez de un número, una fórmula con ellos («altura / sep_montantes»). En la partida se cambian los
   valores y las cantidades se recalculan. Fórmulas a propósito simples: números, + − × ÷, paréntesis y
   arriba() / abajo() / redondear(); sin condiciones. Un número escrito a mano en la línea manda sobre la fórmula. */
const js = (v) => (v == null ? null : JSON.stringify(v));
const claveParam = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 30);
function evaluar(expr, vars = {}) {
  const src = String(expr || '').replace(/^\s*=/, '').replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-');
  const toks = [];
  const re = /\s*(?:(\d+(?:[.,]\d+)?)|([A-Za-zÁÉÍÓÚÜÑáéíóúüñ_][\wÁÉÍÓÚÜÑáéíóúüñ]*)|([-+*/()]))/y;
  let i = 0;
  while (i < src.length) {
    if (/^\s*$/.test(src.slice(i))) break;
    re.lastIndex = i; const m = re.exec(src);
    if (!m) throw new Error(`no entiendo «${src.slice(i).trim().slice(0, 12)}»`);
    toks.push(m[1] ? { n: Number(m[1].replace(',', '.')) } : m[2] ? { id: claveParam(m[2]) } : { op: m[3] });
    i = re.lastIndex;
  }
  let k = 0;
  // con un margen por los decimales de coma flotante: 1,10/0,10 da 11,000000000000002 y arriba() no debe dar 12
  const FN = { arriba: (x) => Math.ceil(x - 1e-9), abajo: (x) => Math.floor(x + 1e-9), redondear: Math.round, raiz: (x) => Math.sqrt(Math.max(0, x)) };
  const prim = () => {
    const t = toks[k++];
    if (!t) throw new Error('falta un número al final');
    if (t.n != null) return t.n;
    if (t.op === '-') return -prim();
    if (t.op === '(') { const v = suma(); if (toks[k++]?.op !== ')') throw new Error('falta un paréntesis'); return v; }
    if (t.id) {
      if (FN[t.id]) { if (toks[k++]?.op !== '(') throw new Error(`${t.id} va con paréntesis: ${t.id}(…)`); const v = suma(); if (toks[k++]?.op !== ')') throw new Error('falta un paréntesis'); return FN[t.id](v); }
      if (!(t.id in vars)) throw new Error(`«${t.id}» no es un parámetro`);
      return Number(vars[t.id]);
    }
    throw new Error(`sobra «${t.op}»`);
  };
  const prod = () => { let v = prim(); while (toks[k]?.op === '*' || toks[k]?.op === '/') { const o = toks[k++].op; const w = prim(); v = o === '*' ? v * w : v / w; } return v; };
  const suma = () => { let v = prod(); while (toks[k]?.op === '+' || toks[k]?.op === '-') { const o = toks[k++].op; const w = prod(); v = o === '+' ? v + w : v - w; } return v; };
  const v = suma();
  if (k < toks.length) throw new Error('sobra algo al final');
  if (!Number.isFinite(v)) throw new Error('el resultado no es un número (¿división por cero?)');
  return v;
}
// definiciones limpias: [{ clave, nombre, valor, unidad }]
function limpiarParams(arr) {
  if (!Array.isArray(arr)) return [];
  const out = []; const vistas = new Set();
  for (const p of arr.slice(0, 14)) {
    const clave = claveParam(p?.clave || p?.nombre); const valor = Number(String(p?.valor ?? '').replace(',', '.'));
    // una medida puede ser CALCULADA de las anteriores (nº de peldaños = arriba(altura / tabica_max)): lleva fórmula
    const formula = p?.formula ? String(p.formula).trim().replace(/^=\s*/, '').slice(0, 200) : null;
    if (!clave || vistas.has(clave) || (!Number.isFinite(valor) && !formula)) continue;
    vistas.add(clave);
    out.push({ clave, nombre: String(p?.nombre || clave).slice(0, 40), valor: Number.isFinite(valor) ? valor : 0, unidad: String(p?.unidad || '').slice(0, 8), ...(formula ? { formula } : {}) });
  }
  return out;
}
// valores efectivos: los de serie de las definiciones, con los puestos en la partida encima
function valoresParams(defs, puestos) {
  const v = {};
  for (const d of defs || []) {
    if (puestos && puestos[d.clave] != null && Number.isFinite(Number(puestos[d.clave]))) v[d.clave] = Number(puestos[d.clave]);
    else if (d.formula) { try { v[d.clave] = Math.round(evaluar(d.formula, v) * 10000) / 10000; } catch { v[d.clave] = Number(d.valor) || 0; } }   // calculada, en orden
    else v[d.clave] = Number(d.valor);
  }
  return v;
}
async function defsCompuesto(id, ctx) {
  ctx.defs = ctx.defs || new Map();
  if (!ctx.defs.has(id)) { const { rows: [c] } = await query('SELECT parametros FROM p2_compuestos WHERE id = $1', [id]); ctx.defs.set(id, limpiarParams(c?.parametros)); }
  return ctx.defs.get(id);
}

/* Precio de un compuesto del banco: la suma de su propia descomposición, recursiva.
   `pila` corta los bucles (un compuesto que acabe llevándose a sí mismo dentro). */
async function precioCompuesto(id, ctx, pila = [], puestos = null) {
  if (pila.includes(id)) return { precio: null, bucle: true };
  // con parámetros, cada juego de valores es un precio distinto
  const vars = valoresParams(await defsCompuesto(id, ctx), puestos);
  const clave = Object.keys(vars).length ? `${id}|${JSON.stringify(vars)}` : id;
  if (ctx.cmp.has(clave)) return ctx.cmp.get(clave);
  const { rows } = await query('SELECT * FROM p2_lineas WHERE compuesto_id = $1 ORDER BY orden, id', [id]);
  const ls = await resolver(rows, ctx, [...pila, id], vars);
  const precio = ls.length ? r4(ls.reduce((s, l) => s + l.importe, 0)) : null;
  const kg = r2(ls.reduce((s, l) => s + (l.kg || 0), 0));
  const grupos = ls.reduce((a, l) => gSuma(a, l.grupos), g0());
  const out = { precio, kg: kg || null, grupos, lineas: ls, sin_precio: ls.filter((l) => l.sin_precio).length, vars };
  ctx.cmp.set(clave, out); return out;
}

/* Superficie a pintar y peso a galvanizar que aporta una línea de material, NETOS de su merma: se pinta y se
   galvaniza la pieza, no los recortes. Solo cuentan perfiles y chapas (lo que tiene kg/ml o kg/m²); lo que el
   catálogo no sabe medir (una malla, un panel) lo puede declarar la propia línea por unidad (sup_m2, peso_kg). */
async function aporteNeto(l, rend = null) {
  const q = Number(rend ?? l.rendimiento) / (1 + (Number(l.merma) || 0));
  const out = { m2: 0, kg: 0 };
  const eq = await U.deCatalogo(l.catalogo_id).catch(() => null);
  if (eq && (eq.kg_ml || eq.kg_m2)) {
    const u = U.unidad(l.unidad);
    if (u === 'kg') { out.kg = q; out.m2 = eq.kg_ml && eq.pint_m2_ml ? (q / eq.kg_ml) * eq.pint_m2_ml : eq.kg_m2 ? (q / eq.kg_m2) * 2 : 0; }
    else if (u === 'ml' || u === 'm') { out.kg = q * (eq.kg_ml || 0); out.m2 = q * (eq.pint_m2_ml || 0); }
    else if (u === 'm2') { out.kg = q * (eq.kg_m2 || 0); out.m2 = q * 2; }   // una chapa se pinta por las dos caras
  }
  if (l.sup_m2 != null) out.m2 = q * Number(l.sup_m2);
  if (l.peso_kg != null) out.kg = q * Number(l.peso_kg);
  return out;
}

/* Resuelve una lista de líneas (de una partida o de un compuesto) en árbol, con su precio e importe.
   El precio escrito a mano manda siempre; si no, sale de la lista, de la tarifa o del banco. */
async function resolver(lineas, ctx, pila = [], vars0 = {}) {
  const porPadre = new Map();
  for (const l of lineas) { const k = l.padre_id || 0; if (!porPadre.has(k)) porPadre.set(k, []); porPadre.get(k).push(l); }
  /* La cantidad de una línea con fórmula, con los parámetros de su lista. La fórmula da la medida NETA (la
     geometría: altura / separación) y se le suma la merma de la línea; si falla, el número guardado. */
  const conFormula = (l, vars) => {
    if (!l.formula) return { rend: Number(l.rendimiento), error: null };
    try { return { rend: r4(evaluar(l.formula, vars) * (1 + (Number(l.merma) || 0))), error: null }; } catch (e) { return { rend: Number(l.rendimiento), error: e.message }; }
  };
  const arma = async (lista, vars = {}) => {
    const out = [];
    /* Las líneas de acabado con cantidad automática (rend_auto: superficie | peso) la sacan de las piezas de su
       misma lista. Se calcula una vez por lista y solo si hace falta. */
    let neto = null;
    const netoDe = async () => {
      if (neto) return neto;
      neto = { superficie: 0, peso: 0 };
      for (const m of lista) if (m.tipo === 'material' && m.catalogo_id) { const a = await aporteNeto(m, conFormula(m, vars).rend); neto.superficie += a.m2; neto.peso += a.kg; }
      neto.superficie = r4(neto.superficie); neto.peso = r4(neto.peso);
      return neto;
    };
    for (const l of lista) {
      // parámetros: los de un compuesto abierto viven en la propia línea; los de uno cerrado, en el banco
      const defs = l.tipo !== 'compuesto' ? [] : l.abierto ? limpiarParams(l.parametros) : l.compuesto_ref_id ? await defsCompuesto(l.compuesto_ref_id, ctx) : [];
      const puestos = { ...Object.fromEntries(Object.entries(vars).filter(([k]) => defs.some((d) => d.clave === k))), ...(l.param_valores || {}) };
      const varsL = { ...vars, ...valoresParams(defs, puestos) };
      const hijos = l.abierto ? await arma(porPadre.get(l.id) || [], varsL) : [];
      let precio = l.precio != null ? Number(l.precio) : null;
      let fuente = l.precio != null ? 'a mano' : null;
      if (precio == null) {
        if (l.tipo === 'compuesto' && l.abierto) { precio = hijos.length ? r4(hijos.reduce((s, h) => s + h.importe, 0)) : null; fuente = 'sus líneas'; }
        else if (l.tipo === 'compuesto' && l.compuesto_ref_id) { const c = await precioCompuesto(l.compuesto_ref_id, ctx, pila, puestos); precio = c.precio; fuente = c.bucle ? 'bucle' : 'banco'; }
        else if (l.tipo === 'material' && l.catalogo_id) { const p = await precioMaterial(l.catalogo_id, l.unidad, ctx); precio = p?.precio ?? null; fuente = p?.fuente || null; }
        else if (l.tarifa_id) { const t = ctx.tar.get(l.tarifa_id); precio = t?.coste_efectivo ?? null; fuente = precio == null ? null : 'tarifa'; }
      }
      const f = conFormula(l, vars);
      const rend = l.rend_auto ? (await netoDe())[l.rend_auto] || 0 : f.rend;
      // el peso: de la geometría del material, o la suma de los hijos cuando es un compuesto abierto
      let kgUd = null;
      if (l.tipo === 'material' && l.catalogo_id) kgUd = await kgPorUnidad(l.catalogo_id, l.unidad, ctx);
      else if (l.tipo === 'compuesto' && l.abierto) { const sk = hijos.reduce((t, h) => t + (h.kg || 0), 0); if (sk > 0) kgUd = sk; }
      else if (l.tipo === 'compuesto' && l.compuesto_ref_id) { const c = await precioCompuesto(l.compuesto_ref_id, ctx, pila, puestos); kgUd = c.kg || null; }
      /* Mano de obra: el precio es el de la tarifa de su categoría, en vivo. Si la tarifa cambia, cambia
         aquí y en todos los presupuestos que no tengan el precio puesto a mano; por eso se dice de dónde
         sale y cuándo se tocó por última vez. */
      let tarifaInfo = null;
      if (l.tarifa_id) {
        const t = ctx.tar.get(l.tarifa_id);
        if (t) tarifaInfo = { nombre: t.nombre, coste: t.coste_efectivo ?? null, fijo: !!t.fijo, venta: t.precio_venta ?? null,
          cambiado_en: t.cambiado_en || null, cambiado_por: t.cambiado_por_nombre || null,
          // precio puesto a mano en la línea que ya no coincide con la tarifa de hoy
          desfase: l.precio != null && t.coste_efectivo != null && Math.abs(Number(l.precio) - t.coste_efectivo) > 0.005 };
      }
      const k = l.capacidad_id ? ctx.cap?.get(l.capacidad_id) : null;
      const capacidad = k ? { id: k.id, nombre: k.nombre, familia: k.familia, personas: k.personas } : null;
      /* El importe de la línea repartido por grupos de margen. Un compuesto reparte según sus tripas; si se le
         ha puesto el precio a mano, ese precio se reparte en la misma proporción. */
      const importe = precio == null ? 0 : r2(rend * precio);
      let grupos = g0();
      if (l.tipo === 'compuesto') {
        const base = l.abierto ? hijos.reduce((a, h) => gSuma(a, h.grupos), g0())
          : l.compuesto_ref_id ? (await precioCompuesto(l.compuesto_ref_id, ctx, pila, puestos)).grupos || g0() : g0();
        const tot = GRUPOS.reduce((t, g) => t + base[g], 0);
        if (tot > 0) gSuma(grupos, base, importe / tot); else grupos.sub = importe;
      } else grupos[grupoDe(l.tipo, ctx.fam?.get(l.catalogo_id))] = importe;
      out.push({
        ...l, rendimiento: rend, precio: l.precio == null ? null : Number(l.precio),
        precio_ef: precio == null ? null : r4(precio), fuente, tarifa: tarifaInfo, capacidad,
        importe, grupos, grupo: l.tipo === 'compuesto' ? null : grupoDe(l.tipo, ctx.fam?.get(l.catalogo_id)), sin_precio: precio == null, hijos,
        kg_unidad: kgUd == null ? null : r4(kgUd), kg: kgUd == null ? null : r2(rend * kgUd),
        // en qué unidades se puede escribir el precio (€/kg, €/barra…) y por cuánto se multiplica para pasarlo a la de la línea
        precio_en: l.catalogo_id && ['material', 'auxiliar', 'subcontrata'].includes(l.tipo)
          ? (await U.opcionesLinea(l.catalogo_id, l.unidad).catch(() => null))?.opciones.filter((o) => o.a_linea > 0 && o.u !== 't') || null : null,
        precio_cot: l.precio_cot == null ? null : Number(l.precio_cot),
        formula_error: f.error,
        params: defs.length ? defs.map((d) => ({ ...d, serie: d.formula ? valoresParams(defs)[d.clave] : d.valor, valor: varsL[d.clave], propio: l.param_valores?.[d.clave] != null })) : null,
      });
    }
    return out;
  };
  return arma(porPadre.get(0) || [], vars0);
}

/* ---------- el presupuesto entero ---------- */

// uds × largo × ancho × alto, saltándose lo que esté vacío. Con kg puesto, manda el kg (partidas de estructura).
const parcial = (m) => {
  const uds = m.uds == null ? 1 : Number(m.uds);
  if (m.kg != null) return r4(uds * Number(m.kg));
  const dims = [m.largo, m.ancho, m.alto].filter((x) => x != null).map(Number);
  return r4(dims.reduce((a, b) => a * b, uds));
};

async function cargar(id) {
  const { rows: [p] } = await query(`SELECT pp.*, pp.gg_pct::float AS gg_pct, pp.bi_pct::float AS bi_pct, pp.iva_pct::float AS iva_pct,
                                            c.nombre AS cliente, c.cif AS cliente_cif, c.email AS cliente_email,
                                            (SELECT codigo FROM proyectos x WHERE x.id = pp.proyecto_id) AS proyecto_codigo,
                                            (SELECT alias FROM expedientes x WHERE x.id = pp.expediente_id) AS alias, (SELECT codigo FROM expedientes x WHERE x.id = pp.expediente_id) AS expediente_codigo,
                                            (SELECT max(id) FROM composiciones x WHERE x.p2_presupuesto_id = pp.id AND x.estado <> 'descartada') AS composicion_id,
                                            c.telefono AS cliente_telefono, c.direccion_fiscal AS cliente_direccion,
                                            c.localidad AS cliente_localidad, c.forma_pago AS cliente_forma_pago,
                                            o.nombre AS obra_nombre, o.direccion AS obra_direccion, o.localidad AS obra_localidad,
                                            o.contacto AS obra_contacto, o.telefono AS obra_telefono, o.promotor AS obra_promotor,
                                            o.constructora AS obra_constructora, o.direccion_facultativa AS obra_df,
                                            k.nombre AS contacto, k.papel AS contacto_papel, k.email AS contacto_email, k.telefono AS contacto_telefono
                                       FROM p2_presupuestos pp
                                       LEFT JOIN clientes c ON c.id = pp.cliente_id
                                       LEFT JOIN obras o ON o.id = pp.obra_id
                                       LEFT JOIN cliente_contactos k ON k.id = pp.contacto_id
                                      WHERE pp.id = $1`, [id]);
  if (!p) return null;
  // la ficha de obra manda sobre el texto suelto de siempre
  if (p.obra_nombre) p.obra = p.obra_nombre;
  if (p.cliente_id) {
    const { rows } = await query('SELECT id, nombre, papel, email, telefono FROM cliente_contactos WHERE cliente_id = $1 AND activo ORDER BY id', [p.cliente_id]);
    p.contactos = rows;
  } else p.contactos = [];
  // expediente: los archivos que mandó el cliente (planos, mediciones, fotos)
  p.adjuntos = (await query('SELECT id, nombre, tipo, bytes, creado, en_pdf, pie, pagina FROM presupuesto_adjuntos WHERE p2_presupuesto_id = $1 ORDER BY nombre, id', [id]).catch(() => ({ rows: [] }))).rows;
  p.transcritos = await require('./agentes-p2').transcritos(id).catch(() => []);
  // cuántos cambios ha hecho una persona en cada partida (para ver qué tocó Pablo encima de lo que hizo un agente)
  const { rows: tocadas } = await query(`SELECT partida_id, count(*)::int AS n FROM p2_historial
                                          WHERE presupuesto_id = $1 AND agente IS NULL AND partida_id IS NOT NULL
                                            AND accion NOT IN ('marcada revisada', 'quitada la revisión', 'partida creada')
                                          GROUP BY partida_id`, [id]).catch(() => ({ rows: [] }));
  const tocadasPor = new Map(tocadas.map((t) => [t.partida_id, t.n]));
  const [{ rows: caps }, { rows: parts }, { rows: meds }, { rows: lins }] = await Promise.all([
    query('SELECT * FROM p2_capitulos WHERE presupuesto_id = $1 ORDER BY orden, id', [id]),
    query(`SELECT pa.*, pa.dto_pct::float AS dto_pct, pa.margen_pct::float AS margen_pct FROM p2_partidas pa
             JOIN p2_capitulos c ON c.id = pa.capitulo_id WHERE c.presupuesto_id = $1 ORDER BY pa.orden, pa.id`, [id]),
    query(`SELECT m.*, m.uds::float AS uds, m.largo::float AS largo, m.ancho::float AS ancho, m.alto::float AS alto, m.kg::float AS kg
             FROM p2_mediciones m JOIN p2_partidas pa ON pa.id = m.partida_id JOIN p2_capitulos c ON c.id = pa.capitulo_id
            WHERE c.presupuesto_id = $1 ORDER BY m.orden, m.id`, [id]),
    query(`SELECT l.* FROM p2_lineas l JOIN p2_partidas pa ON pa.id = l.partida_id JOIN p2_capitulos c ON c.id = pa.capitulo_id
            WHERE c.presupuesto_id = $1 ORDER BY l.orden, l.id`, [id]),
  ]);
  const ctx = await contexto();
  { const { rows } = await query('SELECT id, codigo, familia FROM p2_compuestos'); ctx.plantillas = new Map(rows.map((r) => [r.id, r])); }
  // lo habitual de cada plantilla: mediana de la venta por unidad en los OTROS presupuestos
  const { rows: refsR } = await query(`SELECT pa.compuesto_origen_id AS id, percentile_cont(0.5) WITHIN GROUP (ORDER BY pa.venta_ud_ref)::float AS mediana, count(*)::int AS n
                                         FROM p2_partidas pa JOIN p2_capitulos c ON c.id = pa.capitulo_id
                                        WHERE c.presupuesto_id <> $1 AND pa.compuesto_origen_id IS NOT NULL AND pa.venta_ud_ref > 0
                                        GROUP BY pa.compuesto_origen_id`, [id]).catch(() => ({ rows: [] }));
  const refs = new Map(refsR.map((r) => [r.id, r]));
  const k = 1 + (Number(p.gg_pct) + Number(p.bi_pct)) / 100;
  /* Margen por tipo de concepto, sobre coste. Un presupuesto anterior a la regla (sin márgenes por tipo)
     sigue con su GG + BI hasta que se pase a la regla nueva. */
  p.por_tipo = p.margen_mat != null;
  p.margenes = { mat: Number(p.margen_mat ?? 30), peq: Number(p.margen_peq ?? 50), mo: Number(p.margen_mo ?? 50), sub: Number(p.margen_sub ?? 40) };
  p.grupos = Object.fromEntries(GRUPOS.map((g) => [g, { coste: 0, venta: 0 }]));
  p.capitulos = caps.map((c) => ({ ...c, partidas: [], coste: 0, venta: 0 }));
  const porCap = new Map(p.capitulos.map((c) => [c.id, c]));
  p.coste = 0; p.venta = 0; p.sin_precio = 0; p.partidas = 0;

  for (const pa of parts) {
    pa.mediciones = meds.filter((m) => m.partida_id === pa.id).map((m) => ({ ...m, parcial: parcial(m) }));
    pa.medicion = r4(pa.mediciones.reduce((s, m) => s + m.parcial, 0));
    pa.lineas = await resolver(lins.filter((l) => l.partida_id === pa.id), ctx);
    pa.texto_material = desajusteMaterial(pa);
    pa.cambios_persona = tocadasPor.get(pa.id) || 0;
    pa.precio_ud = r2(pa.lineas.reduce((s, l) => s + l.importe, 0));
    pa.kg_ud = r2(pa.lineas.reduce((s, l) => s + (l.kg || 0), 0)) || null;   // kilos de metal por unidad de partida
    pa.kg = pa.kg_ud == null ? null : r2(pa.kg_ud * pa.medicion);
    pa.sin_precio = pa.lineas.filter((l) => l.sin_precio).length + pa.lineas.reduce((s, l) => s + l.hijos.filter((h) => h.sin_precio).length, 0);
    pa.coste = r2(pa.precio_ud * pa.medicion);
    const dto = 1 - (Number(pa.dto_pct) || 0) / 100;
    if (p.por_tipo) {
      // el de la partida si lo tiene; si no, el del presupuesto
      pa.margenes = Object.fromEntries(GRUPOS.map((g) => [g, pa[`margen_${g}`] != null ? Number(pa[`margen_${g}`]) : p.margenes[g]]));
      pa.margen_propio = GRUPOS.filter((g) => pa[`margen_${g}`] != null);
      const gud = pa.lineas.reduce((a, l) => gSuma(a, l.grupos), g0());
      pa.grupos = Object.fromEntries(GRUPOS.map((g) => [g, { coste: r2(gud[g] * pa.medicion), venta_ud: r4(gud[g] * (1 + pa.margenes[g] / 100) * dto) }]));
      pa.venta_ud = r2(GRUPOS.reduce((t, g) => t + pa.grupos[g].venta_ud, 0));
      for (const g of GRUPOS) {
        pa.grupos[g].venta = r2(pa.grupos[g].venta_ud * pa.medicion);
        p.grupos[g].coste = r2(p.grupos[g].coste + pa.grupos[g].coste); p.grupos[g].venta = r2(p.grupos[g].venta + pa.grupos[g].venta);
      }
    } else {
      const kPa = pa.margen_pct != null ? 1 + Number(pa.margen_pct) / 100 : k;
      pa.venta_ud = r2(pa.precio_ud * kPa * dto);
    }
    pa.venta = r2(pa.venta_ud * pa.medicion);
    pa.margen_pct_coste = pa.coste ? r2((pa.venta / pa.coste - 1) * 100) : null;
    pa.plantilla = pa.compuesto_origen_id ? ctx.plantillas.get(pa.compuesto_origen_id)?.codigo || null : null;
    pa.control = await controlPartida(pa, ctx, refs).catch((e) => { console.warn('control partida', e.message); return []; });
    // se guarda la venta por unidad para que sirva de referencia a los demás presupuestos
    if (pa.venta_ud > 0 && Math.abs(Number(pa.venta_ud_ref || 0) - pa.venta_ud) > 0.005) query('UPDATE p2_partidas SET venta_ud_ref = $2 WHERE id = $1', [pa.id, pa.venta_ud]).catch(() => {});
    const c = porCap.get(pa.capitulo_id); if (!c) continue;
    c.partidas.push(pa); c.coste = r2(c.coste + pa.coste); c.venta = r2(c.venta + pa.venta);
    p.coste = r2(p.coste + pa.coste); p.venta = r2(p.venta + pa.venta); p.sin_precio += pa.sin_precio; p.partidas++;
  }
  if (Number(p.venta_cache ?? -1) !== p.venta) query('UPDATE p2_presupuestos SET venta_cache = $2 WHERE id = $1', [id, p.venta]).catch(() => {});
  // observaciones del Interventor (abiertas y las últimas resueltas)
  const { rows: obs } = await query(`SELECT o.*, u.nombre AS usuario FROM p2_observaciones o LEFT JOIN usuarios u ON u.id = o.usuario_id
                                      WHERE o.presupuesto_id = $1 ORDER BY (o.estado = 'abierta') DESC, o.creado DESC LIMIT 300`, [id]).catch(() => ({ rows: [] }));
  for (const o of obs) { const g = accionGuardada(o.accion); o.acciones = g ? [g] : accionesDe(`${o.texto}. ${o.propuesta || ''}`); }
  for (const c of p.capitulos) for (const pa of c.partidas) {
    pa.observaciones = obs.filter((o) => o.partida_id === pa.id);
    // lo siguiente que dejó el agente en la partida (o lo que se deduce de su nota)
    const g = accionGuardada(pa.siguiente); pa.acciones = g ? [g] : pa.agente_nota && !/^⏳/.test(pa.agente_nota) ? accionesDe(pa.agente_nota) : [];
  }
  // peticiones de precio hechas desde este presupuesto: estado y la mejor oferta, por partida y por línea
  const { rows: pedidos } = await query(`SELECT sl.id, sl.p2_partida_id, sl.p2_linea_id, sl.p2_aplicado::float AS aplicado, sl.descripcion, sl.cantidad::float AS cantidad, sl.unidad, s.id AS solicitud_id, s.codigo, s.estado,
      (SELECT count(*)::int FROM solicitud_proveedores sp WHERE sp.solicitud_id = s.id) AS proveedores,
      (SELECT json_agg(x ORDER BY x.precio) FROM (SELECT sp2.precio::float AS precio, sp.id AS sp_id, pr.nombre AS proveedor FROM solicitud_precios sp2
         JOIN solicitud_proveedores sp ON sp.id = sp2.sp_id JOIN proveedores pr ON pr.id = sp.proveedor_id WHERE sp2.linea_id = sl.id AND sp2.precio IS NOT NULL) x) AS ofertas
    FROM solicitud_lineas sl JOIN solicitudes_precio s ON s.id = sl.solicitud_id WHERE s.p2_presupuesto_id = $1 ORDER BY sl.id DESC`, [id]).catch(() => ({ rows: [] }));
  for (const c of p.capitulos) for (const pa of c.partidas) {
    pa.pedidos = pedidos.filter((x) => x.p2_partida_id === pa.id);
    /* Con el precio ya pedido, «Pedir precio» deja de ser lo siguiente: pasa a ser aplicar la oferta que ha llegado
       (la mejor), o esperar la respuesta (ver la petición). Ya aplicada, no queda nada que hacer con ella. */
    if (!pa.pedidos.length) continue;
    const conOferta = pa.pedidos.find((x) => x.aplicado == null && (x.ofertas || []).length);
    const esperando = pa.pedidos.find((x) => x.aplicado == null && !(x.ofertas || []).length && x.estado === 'abierta');
    const sig = conOferta ? { ...accion('aplicar_oferta', String(conOferta.id)), etiqueta: `✔ Aplicar la oferta: ${String(conOferta.ofertas[0].precio).replace('.', ',')} €/${conOferta.unidad || 'ud'} de ${conOferta.ofertas[0].proveedor}` }
      : esperando ? { ...accion('ver_peticion', String(esperando.solicitud_id)), etiqueta: `📨 Esperando oferta (${esperando.codigo})` } : null;
    const cambia = (as) => { const out = (as || []).filter((a) => a.tipo !== 'pedir_precio'); return (as || []).some((a) => a.tipo === 'pedir_precio') && sig ? [sig, ...out] : out; };
    pa.acciones = cambia(pa.acciones);
    for (const o of pa.observaciones) o.acciones = cambia(o.acciones);
    for (const k of pa.control || []) k.acciones = cambia(k.acciones);
  }
  p.preguntas = Array.isArray(p.preguntas) ? p.preguntas : [];
  p.observaciones_generales = obs.filter((o) => !o.partida_id);
  p.avisos_control = p.capitulos.reduce((t, c) => t + c.partidas.reduce((u, pa) => u + pa.control.filter((x) => x.gravedad !== 'info').length + pa.observaciones.filter((o) => o.estado === 'abierta').length, 0), 0);
  p.margen_pct_coste = p.coste ? r2((p.venta / p.coste - 1) * 100) : null;   // lo que se gana sobre lo que cuesta
  p.margen_pct_venta = p.venta ? r2((1 - p.coste / p.venta) * 100) : null;   // y sobre lo que se cobra
  p.iva = r2(p.venta * Number(p.iva_pct) / 100);
  p.total = r2(p.venta + p.iva);
  return p;
}

async function cargarCompuesto(id, ctx) {
  const { rows: [c] } = await query('SELECT * FROM p2_compuestos WHERE id = $1', [id]);
  if (!c) return null;
  const x = await precioCompuesto(id, ctx || await contexto());
  return { ...c, lineas: x.lineas, precio: x.precio, kg: x.kg, sin_precio: x.sin_precio };
}

/* Un precio escrito a mano sube a la lista de precios, igual que en el módulo de siempre: si alguien se toma
   la molestia de corregir lo que vale un material, esa corrección vale para todos los presupuestos, no solo
   para la línea donde se escribió. Si luego se borra el precio de la línea, se retira también de la lista. */
async function precioALista(lineaId) {
  const { rows: [l] } = await query(`SELECT l.*, c.codigo AS cmp_codigo, c.resumen AS cmp_resumen, p.codigo AS pre_codigo
                                       FROM p2_lineas l
                                       LEFT JOIN p2_compuestos c ON c.id = l.compuesto_id
                                       LEFT JOIN p2_partidas pa ON pa.id = l.partida_id
                                       LEFT JOIN p2_capitulos ca ON ca.id = pa.capitulo_id
                                       LEFT JOIN p2_presupuestos p ON p.id = ca.presupuesto_id
                                      WHERE l.id = $1`, [lineaId]);
  if (!l) return;
  await query('DELETE FROM precios WHERE p2_linea_id = $1', [l.id]);
  if (l.precio == null || !l.catalogo_id || !['material', 'auxiliar', 'subcontrata'].includes(l.tipo)) return;
  const norm = precios.norm;
  const donde = l.compuesto_id ? `el banco (${l.cmp_codigo || l.cmp_resumen})` : `el presupuesto ${l.pre_codigo || ''}`.trim();
  /* Se guarda en la unidad base del material (ml de un tubo, m² de una chapa): desde ella salen todas sus
     equivalencias, así que el mismo precio vale en cualquier presupuesto que lo use por kg, por barra o por ml.
     Y se recuerda cómo se escribió (4,20 €/kg) para enseñarlo igual. */
  const ul = U.unidad(l.unidad) || 'ud';
  const b = await precios.enBase(l.catalogo_id, l.precio, ul).catch(() => ({ base: ul, precio_base: Number(l.precio) }));
  const orig = l.precio_cot != null && l.unidad_cot ? [Number(l.precio_cot), l.unidad_cot] : [Number(l.precio), ul];
  await query(`INSERT INTO precios (catalogo_id, descripcion, desc_norm, precio, unidad, fecha, origen, via, unidad_base, precio_base, p2_linea_id, nota, precio_orig, unidad_orig)
               VALUES ($1,$2,$3,$4,$5,CURRENT_DATE,'manual','presupuesto',$6,$7,$8,$9,$10,$11)`,
  [l.catalogo_id, l.resumen, norm(l.resumen), l.precio, ul, b.base, b.precio_base, l.id, `Puesto a mano en ${donde}`, orig[0], orig[1]]);
}

const RE_MAT = /acero\s+inoxidable(?:\s+(?:AISI\s*)?3(?:04|16)L?)?|\binox(?:idable)?(?:\s*(?:AISI\s*)?3(?:04|16)L?)?\b|\bAISI\s*3(?:04|16)L?\b|acero\s+galvanizado(?:\s+en\s+caliente)?|\bgalvanizad[oa]s?(?:\s+en\s+caliente)?(?!\s+en\s+fr[ií]o)|acero\s+(?:negro|al\s+carbono|S2[37]5\w*|S355\w*)/gi;
const ETIQUETA = { s235: 'acero S235', galv: 'acero galvanizado', i304: 'acero inoxidable AISI 304', i316: 'acero inoxidable AISI 316L' };
const claseFrase = (f) => { const x = f.toLowerCase(); return /316/.test(x) ? 'i316' : /inox|aisi|304/.test(x) ? 'i304' : /galvaniz/.test(x) ? 'galv' : 's235'; };
const clasesTexto = (t) => [...new Set((String(t || '').match(RE_MAT) || []).map(claseFrase))];
function cambiarMaterialTexto(t, clase, pulido = clase === 'i316') {
  if (!t || !ETIQUETA[clase]) return t;
  let out = String(t).replace(RE_MAT, (f, off, all) => {
    if (claseFrase(f) === clase) return f;
    // «galvanizada» suelto es un adjetivo: «Barandilla galvanizada» → «Barandilla de acero inoxidable…»
    const adjetivo = /^galvanizad/i.test(f);
    const antes = all.slice(Math.max(0, off - 3), off).toLowerCase();
    return adjetivo && !/de $/.test(antes) ? `de ${ETIQUETA[clase]}` : ETIQUETA[clase];
  });
  /* El acabado va con el material: el 316 se pule y se pasiva (no se pinta, ni se retoca con galvanizado en frío);
     al salir del 316, vuelve la imprimación y la pintura. Solo las frases de la casa; el resto no se toca. */
  // el inox no se retoca con galvanizado en frío (ni 304 ni 316); el acero sí
  if (clase.startsWith('i')) out = out.replace(/retoque de (?:las )?soldaduras con galvanizado en fr[ií]o,\s*/gi, '');
  if (pulido) {
    out = out.replace(/(?:retoque de (?:las )?soldaduras con galvanizado en fr[ií]o,\s*)?imprimaci[oó]n de adherencia y pintura seg[uú]n ambiente/gi, 'cordones pulidos, decapados y pasivados')
      .replace(/imprimad([oa])(s?) y pintad[oa]s?/gi, 'pulid$1$2 y pasivad$1$2');
  } else {
    out = out.replace(/cordones pulidos(?:, decapados)? y pasivados/gi, 'imprimación de adherencia y pintura según ambiente')
      .replace(/pulid([oa])(s?) y pasivad[oa]s?/gi, 'imprimad$1$2 y pintad$1$2');
  }
  return out;
}
// la clase de material de una pieza por su nombre (igual que «Pasar a…»)
function claseMat(n) {
  const x = String(n || '').toLowerCase();
  if (/(inox|aisi)\s*316/.test(x)) return 'i316';
  if (/(inox|aisi)\s*304|\binox\b/.test(x)) return 'i304';
  if (/galvaniz/.test(x)) return 'galv';
  if (/\bs2[37]5|\bs355/.test(x)) return 's235';
  return null;
}
// ¿el nombre o el texto dicen un material distinto del de sus piezas? (piezas ya resueltas, con sus kg)
function desajusteMaterial(pa) {
  const peso = {};
  const mirar = (ls) => { for (const l of ls || []) { if (l.tipo === 'material' && l.catalogo_id) { const c = claseMat(l.resumen); if (c) peso[c] = (peso[c] || 0) + (l.kg || 0.001); } mirar(l.hijos); } };
  mirar(pa.lineas);
  const es = Object.entries(peso).sort((a, b) => b[1] - a[1])[0]?.[0];
  if (!es) return null;
  const nombres = [pa.resumen, ...(pa.lineas || []).filter((l) => l.tipo === 'compuesto' && l.abierto).map((l) => l.resumen)];
  const dice = [...new Set([...nombres.flatMap(clasesTexto), ...clasesTexto(pa.texto)])].filter((c) => c !== es);
  return dice.length ? { dice: dice.map((c) => ETIQUETA[c]), es: ETIQUETA[es] } : null;
}

/* ---------- Interventor: controles del sistema ----------
   Lo que Planéalo comprueba solo, en cada partida, cada vez que se carga el presupuesto (también cuando Pablo la toca
   a mano). Son avisos, no bloqueos: el importe o el esfuerzo pueden justificar un margen bajo. El criterio (¿es lo que
   pedía el expediente?, ¿ambiente y acabado cuadran?) lo pone el Interventor (modelo) como observaciones. */
const CONTROL = {
  margen_min: 10,        // % sobre coste por debajo del cual avisa (Pablo, 7-12-2026)
  desviacion: 10,        // % de diferencia con lo habitual de la misma plantilla
  horas_barandilla: 5,   // h por ml: 3 de taller + 2 de montaje (regla de Pablo)
};
async function horasDe(lineas, ctx, pila = 0) {
  let h = 0;
  for (const l of lineas || []) {
    if (l.tipo === 'mano_obra') h += Number(l.rendimiento) || 0;
    else if (l.tipo === 'compuesto' && pila < 4) {
      const dentro = l.abierto ? l.hijos : l.compuesto_ref_id ? (await precioCompuesto(l.compuesto_ref_id, ctx, [], l.param_valores || null)).lineas : [];
      h += (Number(l.rendimiento) || 0) * await horasDe(dentro, ctx, pila + 1);
    }
  }
  return h;
}
/* ---------- La acción siguiente ----------
   Lo que encuentra un agente (o Planéalo) viene con lo que hay que hacer y un botón que lo hace o lleva a hacerlo.
   El agente la propone (accion + dato); si no la propone, se deduce del texto («pedir oferta al fabricante»…). */
const ACCIONES = {
  pedir_precio: '📨 Pedir precio al proveedor',
  poner_precio: '✏️ Poner el precio',
  despiece: '🤖 Que lo corrija Despiece',
  pasar_a: '🔁 Pasar a otro material',
  corregir_texto: '✍️ Corregir el texto',
  aprobar_plantilla: '📐 Revisar la plantilla',
  proyectista: '📐 Encargar al Proyectista',
  preguntar_cliente: '❓ Anotar pregunta al cliente',
  aplicar_oferta: '✔ Aplicar la oferta',
  ver_peticion: '📨 Ver la petición',
};
function accion(tipo, dato = null) {
  if (!ACCIONES[tipo]) return null;
  return { tipo, etiqueta: ACCIONES[tipo], ...(dato ? { dato: String(dato).slice(0, 600) } : {}) };
}
// guardada por el agente ({ tipo, dato }) → con su etiqueta
const accionGuardada = (a) => (a && typeof a === 'object' && ACCIONES[a.tipo] ? accion(a.tipo, a.dato) : null);
const frases = (t) => String(t || '').split(/(?<=[.;:])\s+|\n+|\s(?=\d\)\s)/).map((x) => x.trim()).filter(Boolean);
function accionesDe(t) {
  const out = []; const vistos = new Set();
  for (const f of frases(t)) {
    const n = f.toLowerCase();
    // no hay plantilla para esto: que el Proyectista la diseñe (va primero: sin plantilla no hay desglose ni precio)
    if (!vistos.has('proyectista') && /sin plantilla|no hay (ninguna )?plantilla|falta (la |una )?plantilla|ninguna plantilla|sin desglose|no est[aá] en el banco/.test(n)) {
      vistos.add('proyectista'); out.push(accion('proyectista'));
      continue;
    }
    if (!vistos.has('pedir_precio') && /(pedir|solicitar|confirmar|falta|pendiente|cotizar)[^.]{0,60}(oferta|precio|cotizaci)|oferta (firme )?(de|del|al) (fabricante|proveedor|instalador)|precio (real |de suministro )?(de|del|con) (el )?fabricante|subcontrata en rojo/.test(n)) {
      vistos.add('pedir_precio'); out.push(accion('pedir_precio', f));
    } else if (!vistos.has('preguntar_cliente') && /(preguntar|confirmar|aclarar|consultar|validar)[^.]{0,80}(cliente|direcci[oó]n facultativa|\bdf\b|propiedad|arquitect|planos?|medida|acabado|ral\b|si )|contradicci[oó]n/.test(n)) {
      vistos.add('preguntar_cliente'); out.push(accion('preguntar_cliente', f));
    }
  }
  return out;
}

async function controlPartida(pa, ctx, refs) {
  const out = [];
  const add = (clave, gravedad, texto, propuesta = null, acciones = []) => out.push({ clave, gravedad, texto, propuesta, acciones: acciones.filter(Boolean) });
  const desp = (orden) => accion('despiece', orden);
  const pl = pa.compuesto_origen_id ? ctx.plantillas?.get(pa.compuesto_origen_id) : null;
  if (!(pa.medicion > 0)) add('medicion', 'error', 'Sin medición: la partida no suma nada', 'Añade la medición');
  if (!(pa.lineas || []).length) add('vacia', 'error', 'Sin descomposición: la partida está a 0 €', 'Componerla con una plantilla del banco o, si no hay, encargar la plantilla al Proyectista',
    [accion('proyectista'), accion('despiece', 'Compón esta partida con la plantilla del banco que encaje; si no hay, con los artículos de la lista, y deja en la nota lo que falte.')]);
  if (pa.sin_precio) add('sin_precio', 'error', `${pa.sin_precio} línea(s) sin precio: el total no las incluye`, 'Pon el precio o pide oferta',
    [accion('pedir_precio'), accion('poner_precio')]);
  const errF = []; const mira = (ls) => { for (const l of ls || []) { if (l.formula_error) errF.push(l.resumen); mira(l.hijos); } }; mira(pa.lineas);
  if (errF.length) add('formula', 'error', `Fórmula con error en: ${errF.slice(0, 3).join(', ')}`, 'Revisa la fórmula o escribe la cantidad');
  if (pa.margen_pct_coste != null && pa.coste > 0 && pa.margen_pct_coste < CONTROL.margen_min) {
    add('margen', 'aviso', `Margen del ${String(pa.margen_pct_coste).replace('.', ',')} % sobre coste, por debajo del ${CONTROL.margen_min} %`, 'Justificarlo (importe, cliente, carga de taller) o subir el precio');
  }
  if (pa.texto_material) add('texto', 'aviso', `El texto dice ${pa.texto_material.dice.join(', ')} y las piezas son de ${pa.texto_material.es}`, 'Corregir el texto', [accion('corregir_texto')]);
  // lo habitual: la venta por unidad de otras partidas de la misma plantilla (en otros presupuestos)
  const ref = pa.compuesto_origen_id ? refs.get(pa.compuesto_origen_id) : null;
  if (ref && ref.n >= 2 && pa.venta_ud > 0) {
    const d = (pa.venta_ud / ref.mediana - 1) * 100;
    if (Math.abs(d) > CONTROL.desviacion) add('desviacion', 'aviso', `${d > 0 ? 'Un' : 'Un'} ${Math.abs(Math.round(d))} % ${d > 0 ? 'más caro' : 'más barato'} que lo habitual de ${pl?.codigo || 'esta plantilla'} (${String(r2(ref.mediana)).replace('.', ',')} €/${pa.unidad}, ${ref.n} partidas)`,
      d > 0 ? 'Comprobar medidas, material y horas' : 'Comprobar que no falte nada',
      [desp(d > 0 ? `Sale un ${Math.abs(Math.round(d))} % más caro que lo habitual de esta plantilla: revisa medidas, material y horas y corrige lo que sobre.` : `Sale un ${Math.abs(Math.round(d))} % más barato que lo habitual: comprueba que no falte nada (acabado, anclajes, horas) y añádelo.`)]);
  }
  // horas: la regla de las barandillas (3 + 2 h por ml)
  if (pl && /^BAR-/.test(pl.codigo) && !/^BAR-(PROVISIONAL|SUP-ESC)$/.test(pl.codigo) && ['ml', 'm'].includes(String(pa.unidad).toLowerCase())) {
    const h = await horasDe(pa.lineas, ctx);
    if (h < CONTROL.horas_barandilla * 0.9) add('horas', 'aviso', `${String(r2(h)).replace('.', ',')} h por ml, menos que tu regla de ${CONTROL.horas_barandilla} h (3 de taller + 2 de montaje)`, 'Revisar las horas',
      [desp('Ajusta las horas a la regla de la casa: 3 h de taller + 2 h de montaje por ml.')]);
  }
  // lo que suele faltar
  const todas = []; const junta = (ls) => { for (const l of ls || []) { todas.push(l); junta(l.hijos); } }; junta(pa.lineas);
  const cerrados = todas.filter((l) => l.tipo === 'compuesto' && !l.abierto);
  const tieneAcabado = todas.some((l) => l.pieza === 'Acabado' || /^(Imprimaci|Sistema de pintura|Galvanizado en caliente|Pulido)/.test(l.resumen || ''))
    || cerrados.some((l) => /^(BAR|PUE)-/.test(ctx.plantillas?.get(l.compuesto_ref_id)?.codigo || ''));
  const metal = todas.some((l) => l.tipo === 'material' && /(S235|S275|galvaniz|INOX)/i.test(l.resumen || ''));
  if (metal && !tieneAcabado) add('acabado', 'aviso', 'Lleva acero pero ningún acabado (pintura, galvanizado o pulido)', 'Añadir el acabado que corresponda',
    [desp('Añade el acabado que corresponda según el ambiente (ACB-GALV por peso y/o ACB-IMP-* + ACB-PINT-C* por superficie).')]);
  const fija = todas.some((l) => l.pieza === 'Anclaje' || l.pieza === 'Fijación' || /anclaje|taco qu[ií]mico|fijaci[oó]n/i.test(l.resumen || ''))
    || cerrados.some((l) => /^(BAR|PUE)-/.test(ctx.plantillas?.get(l.compuesto_ref_id)?.codigo || ''));
  if (pl && /^(BAR|PUE)-/.test(pl.codigo) && !fija) add('anclaje', 'aviso', 'No lleva anclajes ni fijación a obra', 'Añadir anclajes', [desp('Añade los anclajes y la fijación a obra.')]);
  // se entrega por partes (tramos, ventanas, paños) pero la medición es una sola línea: el proyecto no podrá seguirlas ni certificarlas por separado
  const meds = pa.mediciones || [];
  const porPartes = /\btramos?\b|plantas|zonas|ventanas|paños/i.test(`${pa.resumen} ${pa.texto || ''} ${pa.agente_nota || ''} ${pa.fuente || ''}`);
  if (meds.length === 1 && ((pa.unidad === 'ml' && Number(pa.medicion) >= 30) || porPartes) && /ml|m2|ud/.test(pa.unidad || ''))
    add('tramos', 'info', 'La medición va en una sola línea: si se entrega por partes (tramos, ventanas, paños), desglósala en una línea por tramo con dónde va', 'Una línea de medición por tramo («Escalera A: 18»): cada una será una pieza que se monta y se certifica por separado', []);
  // montaje en obra sin transporte: el Compositor lo encontraba sin horas vendidas (P2-2026-0005)
  const montaEnObra = todas.some((l) => l.tipo === 'mano_obra' && /montaje|obra|colocaci/i.test(l.resumen || ''));
  const llevaTransporte = todas.some((l) => /transporte|carga y descarga/i.test(l.resumen || ''))
    || cerrados.some((l) => /^AUX-TRANSPORTE/.test(ctx.plantillas?.get(l.compuesto_ref_id)?.codigo || ''));
  if (montaEnObra && !llevaTransporte) add('transporte', 'aviso', 'Se monta en obra pero no lleva transporte (carga, viaje y descarga): esas horas no están vendidas', 'Añadir AUX-TRANSPORTE-OBRA (por viaje; en ml o m², viajes / medición)',
    [desp('Añade AUX-TRANSPORTE-OBRA: un viaje por entrega (en partidas por ml o m², rendimiento = viajes / medición); 3 personas si la pieza pasa de ~300 kg sin grúa.')]);
  if (pl && /^BAR-(HORIZONTALES|CABLE)$/.test(pl.codigo) && !/no apta|escalable/i.test(pa.texto || '')) add('cte', 'info', 'Horizontales escalables: el texto no avisa de que no es apta para vivienda ni uso público (CTE DB-SUA 1)', 'Añadirlo al texto o cambiar de tipología');
  return out;
}

/* ---------- API ---------- */

function montar(app, asyncH) {
  const ver = auth.permiso('presupuestos', 'costes');

  // la copia de trabajo del chat con los agentes (src/chat-p2.js) está oculta pero se edita
  const editable = (p) => { if (p.oculto_en && p.oculto_motivo !== 'chat-agentes') throw fallo(409, 'Este presupuesto está oculto: recupéralo para cambiarlo'); if (p.estado !== 'preparacion') throw fallo(409, 'Este presupuesto ya no está en preparación'); };
  const tocar = (id) => query('UPDATE p2_presupuestos SET actualizado = now() WHERE id = $1', [id]);
  /* Historial: quién ha hecho qué en el presupuesto, persona o agente. Un agente entra por la pasarela de IA con su
     nombre (x-ia-agente: despiece, aparejador…); una persona, con su sesión. */
  const agenteDe = (req) => (req.ia ? String(req.headers['x-ia-agente'] || 'ia').toLowerCase().replace(/[^a-záéíóúñ]/g, '').slice(0, 20) || 'ia' : null);
  async function anotar(req, presupuestoId, partidaId, accion, detalle = null) {
    if (!presupuestoId) return;
    await query('INSERT INTO p2_historial (presupuesto_id, partida_id, usuario_id, agente, accion, detalle) VALUES ($1,$2,$3,$4,$5,$6)',
      [presupuestoId, partidaId || null, req.usuario?.id || null, agenteDe(req), accion, detalle ? String(detalle).slice(0, 500) : null]).catch((e) => console.warn('p2_historial:', e.message));
  }
  // presupuesto y partida de una línea (si es de una partida); comprueba que se pueda editar
  /* Un agente en el banco: sus borradores sí; una plantilla aprobada, solo el Proyectista en una sesión que Pablo ha
     abierto desde esa misma plantilla (x-ia-trabajo) y mientras dura. */
  async function iaEnBanco(req, compuestoId) {
    if (!req.ia || !compuestoId) return;
    const t = Number(req.headers['x-ia-trabajo']);
    if (t) {
      const { rows: [j] } = await query(`SELECT 1 FROM p2_agentes WHERE id = $1 AND estado = 'trabajando' AND usuario_id = $2 AND (resultado->>'plantilla_id')::int = $3`, [t, req.usuario.id, compuestoId]);
      if (j) return;
    }
    const { rows: [c] } = await query('SELECT estado FROM p2_compuestos WHERE id = $1', [compuestoId]);
    if (c?.estado === 'borrador' && !t) return;
    throw fallo(403, 'Las plantillas del banco solo las cambia el Proyectista cuando se lo pides desde la propia plantilla');
  }
  async function deLinea(l) {
    if (!l?.partida_id) return null;
    return dePartida(l.partida_id);
  }
  async function dePartida(partidaId) {
    const { rows: [r] } = await query(`SELECT pa.*, c.presupuesto_id, p.estado FROM p2_partidas pa
                                         JOIN p2_capitulos c ON c.id = pa.capitulo_id JOIN p2_presupuestos p ON p.id = c.presupuesto_id
                                        WHERE pa.id = $1`, [partidaId]);
    if (!r) throw fallo(404, 'Partida no encontrada'); editable(r); return r;
  }
  const siguiente = async (tabla, campo, valor) => {
    const { rows: [{ n }] } = await query(`SELECT COALESCE(max(orden), -1) + 1 AS n FROM ${tabla} WHERE ${campo} = $1`, [valor]);
    return n;
  };

  /* --- clientes y obras: los del sistema, no una copia ---
     Buscar es ligero (solo lo que se ve en el selector) y crear es el mínimo imprescindible para no parar
     a mitad de un presupuesto: la ficha completa se termina en su pantalla. */
  const ficha = auth.permiso('presupuestos', 'proyectos');
  const norm = (x) => String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

  app.get('/api/p2/clientes', ver, asyncH(async (req, res) => {
    const q = norm(req.query.q);
    const { rows } = await query(`SELECT id, nombre, nombre_comercial, cif, localidad, email, telefono, activo
                                    FROM clientes ORDER BY activo DESC, lower(nombre)`);
    const lista = q ? rows.filter((c) => norm([c.nombre, c.nombre_comercial, c.cif, c.localidad].join(' ')).includes(q)) : rows;
    res.json(lista.slice(0, 40));
  }));
  app.post('/api/p2/clientes', ficha, asyncH(async (req, res) => {
    const b = req.body || {};
    const nombre = texto(b.nombre, 200); if (!nombre) throw fallo(400, 'El nombre es obligatorio');
    const { rows: todos } = await query('SELECT id, nombre FROM clientes');
    const igual = todos.find((c) => norm(c.nombre) === norm(nombre));
    if (igual) throw fallo(409, `Ya existe el cliente «${igual.nombre}»`);
    const { rows: [c] } = await query(`INSERT INTO clientes (nombre, cif, telefono, email, localidad)
                                       VALUES ($1,$2,$3,$4,$5) RETURNING id, nombre, cif, localidad`,
      [nombre, texto(b.cif, 20), texto(b.telefono, 40), texto(b.email, 120), texto(b.localidad, 80)]);
    res.status(201).json(c);
  }));

  app.get('/api/p2/obras', ver, asyncH(async (req, res) => {
    const q = norm(req.query.q);
    const { rows } = await query(`SELECT o.id, o.nombre, o.direccion, o.localidad, o.contacto, o.telefono, o.promotor, o.constructora
                                    FROM obras o WHERE o.activo ORDER BY lower(o.nombre)`);
    const lista = q ? rows.filter((o) => norm([o.nombre, o.direccion, o.localidad, o.promotor, o.constructora].join(' ')).includes(q)) : rows;
    res.json(lista.slice(0, 40));
  }));
  app.post('/api/p2/obras', ficha, asyncH(async (req, res) => {
    const b = req.body || {};
    const direccion = texto(b.direccion, 200); if (!direccion) throw fallo(400, 'La dirección es obligatoria');
    const nombre = texto(b.nombre, 120) || direccion.split(',')[0].trim().slice(0, 120);
    const { rows: todas } = await query('SELECT id, nombre, direccion FROM obras');
    const igual = todas.find((o) => norm(o.direccion) === norm(direccion));
    if (igual) throw fallo(409, `Ya hay una obra en esa dirección: «${igual.nombre}»`);
    const { rows: [o] } = await query(`INSERT INTO obras (nombre, direccion, localidad, contacto, telefono)
                                       VALUES ($1,$2,$3,$4,$5) RETURNING id, nombre, direccion, localidad`,
      [nombre, direccion, texto(b.localidad, 80), texto(b.contacto, 120), texto(b.telefono, 40)]);
    res.status(201).json(o);
  }));

  /* --- presupuestos --- */
  app.get('/api/p2/presupuestos', ver, asyncH(async (req, res) => {
    const { rows } = await query(`SELECT p.id, p.codigo, p.titulo, COALESCE(o.nombre, p.obra) AS obra, p.obra_id, p.cliente_id,
                                         p.estado, p.actualizado, p.creado, p.enviado_en, p.venta_cache::float AS venta, c.nombre AS cliente, o.localidad AS obra_localidad,
                                         COALESCE(NULLIF(substring(p.codigo from '^P2-([0-9]{4})-'), '')::int, extract(year FROM p.creado)::int) AS anio,
                                         (SELECT count(*) FROM p2_capitulos x WHERE x.presupuesto_id = p.id)::int AS capitulos
                                    FROM p2_presupuestos p
                                    LEFT JOIN clientes c ON c.id = p.cliente_id
                                    LEFT JOIN obras o ON o.id = p.obra_id
                                   WHERE (p.estado NOT IN ('lead', 'descartado') OR $1) AND (p.oculto_en IS NOT NULL) = $2 AND COALESCE(p.oculto_motivo, '') <> 'chat-agentes'
                                   ORDER BY p.actualizado DESC LIMIT 2000`, [req.query.todos === '1', req.query.ocultos === '1']);
    // los que nunca se han abierto desde que existe el importe guardado: se calculan ahora, unos pocos por llamada
    for (const r of rows.filter((x) => x.venta == null && x.capitulos).slice(0, 15)) { try { r.venta = (await cargar(r.id)).venta; } catch { /* se queda sin importe */ } }
    res.json(rows);
  }));
  app.post('/api/p2/presupuestos', ver, asyncH(async (req, res) => {
    const b = req.body || {};
    const titulo = texto(b.titulo, 200); if (!titulo) throw fallo(400, 'Ponle un título');
    const codigo = await require('./expedientes').nuevoCodigo();
    const { rows: [p] } = await query(`INSERT INTO p2_presupuestos (codigo, titulo, obra, cliente_id, obra_id, contacto_id)
                                      VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [codigo, titulo, texto(b.obra, 200), num(b.cliente_id), num(b.obra_id), num(b.contacto_id)]);
    res.status(201).json(await cargar(p.id));
  }));
  /* ⧉ Clonar un presupuesto: la misma obra la piden varias constructoras. Se copia entero (capítulos, partidas,
     mediciones, descomposición, márgenes, preguntas, redacción y los archivos del expediente, que se comparten) en un
     presupuesto nuevo con su propio código, en preparación y para el cliente que se elija. No se copia lo que es de
     ese cliente: contacto, envío, aceptación, seguimiento ni las observaciones del Interventor. */
  const NO_CLONAR = {
    p2_presupuestos: ['id', 'codigo', 'cliente_id', 'contacto_id', 'titulo', 'estado', 'creado', 'actualizado', 'acept_nonce', 'acept_pdf', 'acept_sha', 'acept_datos', 'acept_en', 'acept_visto_en',
      'enviado_en', 'decidido_en', 'decision_nota', 'cliente_estado', 'cliente_estado_en', 'datos_pedidos', 'proximo_paso', 'proximo_en', 'captura_id', 'correo_id', 'creado_por',
      'lead_en', 'v1_id', 'proyecto_id', 'recordatorios', 'oculto_en', 'oculto_por', 'oculto_motivo', 'expediente_id', 'lead_origen', 'lead_datos', 'lead_estim', 'lead_prioridad', 'lead_grupo'],
    p2_capitulos: ['id', 'presupuesto_id'], p2_partidas: ['id', 'capitulo_id'], p2_mediciones: ['id', 'partida_id'], p2_lineas: ['id', 'partida_id', 'padre_id', 'compuesto_id'],
    presupuesto_adjuntos: ['id', 'p2_presupuesto_id', 'presupuesto_id', 'creado', 'creado_por'],
  };
  const columnas = async (c, t) => (await c.query(`SELECT column_name FROM information_schema.columns WHERE table_name = $1 AND table_schema = current_schema() ORDER BY ordinal_position`, [t]))
    .rows.map((r) => r.column_name).filter((k) => !NO_CLONAR[t].includes(k));
  // copia las filas (sin id) poniendo los campos de «fijo»; devuelve el mapa id viejo → id nuevo
  async function copiarFilas(c, t, filas, fijo) {
    const cols = await columnas(c, t); const mapa = new Map();
    for (const f of filas) {
      const extra = fijo(f); const ks = [...cols, ...Object.keys(extra)];
      const { rows: [n] } = await c.query(`INSERT INTO ${t} (${ks.map((k) => `"${k}"`).join(', ')}) VALUES (${ks.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
        [...cols.map((k) => f[k]), ...Object.values(extra)]);
      mapa.set(f.id, n.id);
    }
    return mapa;
  }
  app.post('/api/p2/presupuestos/:id/clonar', ver, asyncH(async (req, res) => {
    const id = Number(req.params.id); const b = req.body || {};
    const { rows: [o] } = await query('SELECT * FROM p2_presupuestos WHERE id = $1', [id]);
    if (!o) throw fallo(404, 'No encontrado');
    const clienteId = num(b.cliente_id);
    const { rows: [cli] } = clienteId ? await query('SELECT nombre FROM clientes WHERE id = $1', [clienteId]) : { rows: [] };
    const titulo = texto(b.titulo, 200) || `${o.titulo}${cli ? ` · ${cli.nombre}` : ' (copia)'}`.slice(0, 200);
    const codigo = await require('./expedientes').nuevoCodigo();
    const { pool } = require('./db');
    const c = await pool.connect();
    let nuevo;
    try {
      await c.query('BEGIN');
      [nuevo] = (await c.query(`INSERT INTO p2_presupuestos (codigo, titulo, cliente_id, creado_por) VALUES ($1,$2,$3,$4) RETURNING id`, [codigo, titulo, clienteId, req.usuario.id])).rows.map((r) => r.id);
      const cols = await columnas(c, 'p2_presupuestos');
      await c.query(`UPDATE p2_presupuestos n SET ${cols.map((k) => `"${k}" = o."${k}"`).join(', ')} FROM p2_presupuestos o WHERE n.id = $1 AND o.id = $2`, [nuevo, id]);
      const caps = (await c.query('SELECT * FROM p2_capitulos WHERE presupuesto_id = $1 ORDER BY orden, id', [id])).rows;
      const mCap = await copiarFilas(c, 'p2_capitulos', caps, () => ({ presupuesto_id: nuevo }));
      const pars = (await c.query('SELECT p.* FROM p2_partidas p JOIN p2_capitulos k ON k.id = p.capitulo_id WHERE k.presupuesto_id = $1 ORDER BY p.orden, p.id', [id])).rows;
      const mPar = await copiarFilas(c, 'p2_partidas', pars, (f) => ({ capitulo_id: mCap.get(f.capitulo_id) }));
      const ids = [...mPar.keys()];
      const meds = (await c.query('SELECT * FROM p2_mediciones WHERE partida_id = ANY($1) ORDER BY orden, id', [ids])).rows;
      await copiarFilas(c, 'p2_mediciones', meds, (f) => ({ partida_id: mPar.get(f.partida_id) }));
      // descomposición: las de primer nivel y luego los hijos de los compuestos abiertos (el padre ya tiene id nuevo)
      const lins = (await c.query('SELECT * FROM p2_lineas WHERE partida_id = ANY($1) ORDER BY id', [ids])).rows;
      const mLin = new Map(); let quedan = lins;
      for (let vuelta = 0; quedan.length && vuelta < 20; vuelta += 1) {
        const listas = quedan.filter((l) => !l.padre_id || mLin.has(l.padre_id));
        const m = await copiarFilas(c, 'p2_lineas', listas, (f) => ({ partida_id: mPar.get(f.partida_id), padre_id: f.padre_id ? mLin.get(f.padre_id) : null }));
        m.forEach((v, k) => mLin.set(k, v));
        quedan = quedan.filter((l) => !mLin.has(l.id));
      }
      // los archivos del expediente (planos, mediciones del cliente…): se comparten, no se duplican en disco
      const adj = (await c.query('SELECT * FROM presupuesto_adjuntos WHERE p2_presupuesto_id = $1 ORDER BY id', [id])).rows;
      await copiarFilas(c, 'presupuesto_adjuntos', adj, () => ({ p2_presupuesto_id: nuevo, creado_por: req.usuario.id }));
      await c.query('COMMIT');
    } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
    await anotar(req, nuevo, null, 'clonado', `Copia de ${o.codigo} «${o.titulo}»${cli ? ` para ${cli.nombre}` : ''}`);
    await anotar(req, id, null, 'clonado', `Se ha copiado en ${codigo}${cli ? ` para ${cli.nombre}` : ''}`);
    res.status(201).json(await cargar(nuevo));
  }));

  /* 🧾 Importar un presupuesto ya emitido en PDF: se crea uno nuevo con el PDF en el expediente y el Aparejador lo pasa
     tal cual (capítulos, partidas, mediciones y precios del PDF). El cuerpo es el PDF. */
  app.post('/api/p2/presupuestos/importar-pdf', ver, require('express').raw({ type: () => true, limit: 30 * 1024 * 1024 }), asyncH(async (req, res) => {
    if (!Buffer.isBuffer(req.body) || req.body.slice(0, 5).toString('latin1') !== '%PDF-') throw fallo(415, 'Sube el presupuesto en PDF');
    const nombre = req.headers['x-nombre'] ? decodeURIComponent(String(req.headers['x-nombre'])).slice(0, 200) : 'presupuesto.pdf';
    const codigo = await require('./expedientes').nuevoCodigo();
    const { rows: [p] } = await query(`INSERT INTO p2_presupuestos (codigo, titulo, creado_por) VALUES ($1,$2,$3) RETURNING id`, [codigo, `Presupuesto importado · ${nombre.replace(/\.pdf$/i, '')}`.slice(0, 200), req.usuario.id]);
    const adj = await require('./presupuestos-ia').guardarAdjunto({ datos: req.body, nombre, tipo: 'application/pdf', origen: 'importado', usuarioId: req.usuario.id, p2PresupuestoId: p.id });
    await query('UPDATE presupuesto_adjuntos SET p2_presupuesto_id = $2 WHERE id = $1', [adj, p.id]).catch(() => {});
    await anotar(req, p.id, null, 'importado', `PDF emitido «${nombre}»: el Aparejador lo pasa tal cual`);
    // ?pasar=0: se suben antes los demás PDF del mismo presupuesto y luego se pasan todos juntos
    if (req.query.pasar === '0') return res.status(201).json({ id: p.id, codigo, adjunto_id: adj });
    const job = await require('./agentes-p2').lanzarTranscripcion(p.id, [adj], req.usuario);
    res.status(201).json({ id: p.id, codigo, agente: job });
  }));
  // uno o varios PDF del expediente que son presupuestos ya emitidos: el Aparejador los pasa tal cual, uno detrás de
  // otro, añadiendo sus capítulos al presupuesto (los que ya se pasaron no se repiten)
  app.post('/api/p2/presupuestos/:id/transcribir', ver, asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const { rows: [p] } = await query('SELECT oculto_en, estado FROM p2_presupuestos WHERE id = $1', [id]);
    if (!p) throw fallo(404, 'No encontrado'); editable(p);
    const pedidos = [].concat(req.body?.adjunto_ids || req.body?.adjunto_id || []).map(Number).filter(Boolean);
    const { rows: as } = await query('SELECT id FROM presupuesto_adjuntos WHERE id = ANY($1) AND p2_presupuesto_id = $2', [pedidos, id]);
    if (!as.length) throw fallo(404, 'Esos archivos no están en el expediente');
    res.json({ agente: await require('./agentes-p2').lanzarTranscripcion(id, as.map((a) => a.id), req.usuario) });
  }));
  app.get('/api/p2/presupuestos/:id', ver, asyncH(async (req, res) => {
    const p = await cargar(Number(req.params.id));
    if (!p) throw fallo(404, 'No encontrado');
    res.json(p);
  }));
  app.get('/api/p2/presupuestos/:id/historial', ver, asyncH(async (req, res) => {
    const pid = Number(req.query.partida) || null;
    const { rows } = await query(`SELECT h.id, h.partida_id, h.agente, h.accion, h.detalle, h.creado, u.nombre AS usuario
                                    FROM p2_historial h LEFT JOIN usuarios u ON u.id = h.usuario_id
                                   WHERE h.presupuesto_id = $1 AND ($2::int IS NULL OR h.partida_id = $2)
                                   ORDER BY h.creado DESC, h.id DESC LIMIT 200`, [Number(req.params.id), pid]);
    res.json(rows);
  }));
  /* --- observaciones (Interventor) --- */
  app.post('/api/p2/presupuestos/:id/observaciones', ver, asyncH(async (req, res) => {
    const pid = Number(req.params.id); const b = req.body || {};
    const { rows: [p] } = await query('SELECT id FROM p2_presupuestos WHERE id = $1', [pid]); if (!p) throw fallo(404, 'No encontrado');
    if (num(b.partida_id)) { const pa = await dePartida(num(b.partida_id)); if (pa.presupuesto_id !== pid) throw fallo(400, 'La partida no es de este presupuesto'); }
    const t = texto(b.texto, 2000); if (!t) throw fallo(400, 'Falta el texto de la observación');
    const { rows: [v] } = await query(`SELECT COALESCE(max(vuelta), 0)::int AS n FROM p2_observaciones WHERE presupuesto_id = $1 AND partida_id IS NOT DISTINCT FROM $2`, [pid, num(b.partida_id)]);
    const acc = b.accion && ACCIONES[b.accion] ? JSON.stringify({ tipo: b.accion, dato: texto(b.accion_dato, 600) || null }) : null;
    await query(`INSERT INTO p2_observaciones (presupuesto_id, partida_id, agente, usuario_id, gravedad, texto, propuesta, para, vuelta, accion)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [pid, num(b.partida_id), agenteDe(req), req.usuario.id, ['error', 'aviso', 'info'].includes(b.gravedad) ? b.gravedad : 'aviso', t, texto(b.propuesta, 1000),
        ['aparejador', 'despiece', 'pablo'].includes(b.para) ? b.para : 'aparejador', Math.max(1, Number(b.vuelta) || v.n || 1), acc]);
    await anotar(req, pid, num(b.partida_id), 'observación', t);
    res.status(201).json(await cargar(pid));
  }));
  /* --- 📨 Pedir precio a proveedores desde una partida (la acción siguiente más habitual) ---
     Se pide la partida entera (lo comprado: puertas homologadas, ventanas, mamparas… con su descripción) o líneas
     sueltas (materiales, auxiliares, subcontratas). La petición sale en Compras ligada a este presupuesto; cuando el
     proveedor contesta, la oferta se ve en la partida y «Aplicar» pone el precio donde faltaba. */
  const PEDIBLE = new Set(['material', 'auxiliar', 'subcontrata', 'otro']);
  const pedibles = (pa) => {
    const out = [];
    const anda = (ls, mult, ruta) => { for (const l of ls || []) {
      const m = mult * (Number(l.rendimiento) || 0);
      if (PEDIBLE.has(l.tipo)) out.push({ tipo: 'linea', id: l.id, descripcion: l.resumen, cantidad: Math.round(m * pa.medicion * 1000) / 1000, unidad: l.unidad, sin_precio: !!l.sin_precio, ruta,
        clase: l.tipo, catalogo_id: l.catalogo_id || null, precio: l.precio_ef ?? null, fuente: l.fuente || null });
      if (l.hijos?.length) anda(l.hijos, m, [...ruta, l.resumen]);
    } };
    anda(pa.lineas, 1, []);
    return out;
  };
  app.get('/api/p2/partidas/:id/para-pedir', ver, asyncH(async (req, res) => {
    const r = await dePartida(Number(req.params.id));
    const p = await cargar(r.presupuesto_id);
    const pa = p.capitulos.flatMap((c) => c.partidas).find((x) => x.id === r.id);
    const ls = pedibles(pa);
    // ¿hay algo comprado sin precio dentro de un compuesto cerrado? entonces se pide la partida entera
    let compradoDentro = false;
    const ctx = await contexto();
    for (const l of pa.lineas) if (l.tipo === 'compuesto' && !l.abierto && l.compuesto_ref_id) {
      const x = await precioCompuesto(l.compuesto_ref_id, ctx, [], l.param_valores || null);
      if (x.lineas.some((h) => ['subcontrata', 'otro'].includes(h.tipo) && h.precio == null)) compradoDentro = true;
    }
    const subSin = ls.some((l) => ['subcontrata', 'otro'].includes(l.tipo) && l.sin_precio);
    res.json({ partida: { id: pa.id, codigo: pa.codigo, descripcion: [pa.resumen, pa.texto].filter(Boolean).join('. ').slice(0, 1500), cantidad: pa.medicion, unidad: pa.unidad,
      marcada: compradoDentro || subSin || !ls.some((l) => l.sin_precio) }, lineas: ls });
  }));
  /* 📨 Pedir precios de varias partidas a la vez: lo que se puede pedir de cada una (la partida entera o sus líneas) y,
     para lo que tiene tarifa de un proveedor en el sistema (Tarifas de proveedor: su web), el precio que tenemos y de
     cuándo, para ponerlo al día leyendo su web en vez de pedírselo. */
  app.get('/api/p2/presupuestos/:id/para-pedir', ver, asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const p = await cargar(id); if (!p) throw fallo(404, 'No encontrado');
    const quiero = new Set(String(req.query.partidas || '').split(',').map(Number).filter(Boolean));
    const ctx = await contexto();
    const out = [];
    for (const c of p.capitulos) for (const pa of c.partidas) {
      if (quiero.size && !quiero.has(pa.id)) continue;
      const ls = pedibles(pa);
      let compradoDentro = false;
      for (const l of pa.lineas) if (l.tipo === 'compuesto' && !l.abierto && l.compuesto_ref_id) {
        const x = await precioCompuesto(l.compuesto_ref_id, ctx, [], l.param_valores || null);
        if (x.lineas.some((h) => ['subcontrata', 'otro'].includes(h.tipo) && h.precio == null)) compradoDentro = true;
      }
      const subSin = ls.some((l) => ['subcontrata', 'otro'].includes(l.tipo) && l.sin_precio);
      out.push({ id: pa.id, codigo: pa.codigo, resumen: pa.resumen, descripcion: [pa.resumen, pa.texto].filter(Boolean).join('. ').slice(0, 1500), cantidad: pa.medicion, unidad: pa.unidad,
        venta: pa.venta, marcada: compradoDentro || subSin || !ls.some((l) => l.sin_precio), lineas: ls });
    }
    const cats = [...new Set(out.flatMap((x) => x.lineas.map((l) => l.catalogo_id)).filter(Boolean))];
    const tar = new Map();
    if (cats.length) {
      const { rows } = await query(`SELECT DISTINCT ON (ta.catalogo_id) ta.catalogo_id, ta.precio, ta.formato, ta.unidad, ta.visto_en, ta.url, p.id AS proveedor_id, p.nombre AS proveedor, t.tipo
          FROM tarifa_articulos ta JOIN tarifas t ON t.id = ta.tarifa_id JOIN proveedores p ON p.id = t.proveedor_id
         WHERE ta.catalogo_id = ANY($1) AND ta.activo ORDER BY ta.catalogo_id, ta.visto_en DESC NULLS LAST`, [cats]).catch(() => ({ rows: [] }));
      for (const r of rows) tar.set(r.catalogo_id, { proveedor_id: r.proveedor_id, proveedor: r.proveedor, precio: r.precio == null ? null : Number(r.precio), formato: r.formato, visto_en: r.visto_en, web: !!r.url });
    }
    for (const x of out) for (const l of x.lineas) if (l.catalogo_id && tar.has(l.catalogo_id)) l.tarifa = tar.get(l.catalogo_id);
    // proveedores que ya nos han dado precio de esos materiales (lista de precios) o que tienen su tarifa: primero
    const { rows: sug } = cats.length ? await query(`SELECT proveedor_id, count(*)::int AS n FROM precios WHERE catalogo_id = ANY($1) AND proveedor_id IS NOT NULL GROUP BY 1 ORDER BY 2 DESC LIMIT 15`, [cats]).catch(() => ({ rows: [] })) : { rows: [] };
    res.json({ partidas: out, sugeridos: [...new Set([...sug.map((r) => r.proveedor_id), ...[...tar.values()].map((t) => t.proveedor_id)])] });
  }));
  // poner al día leyendo la web del proveedor los materiales con tarifa (bajo demanda; la fila de tarifas.js espacia las peticiones)
  /* 📨 Pedir precios desde una PLANTILLA del banco: sus líneas para una cantidad de referencia (100 m², 10 ud…).
     Lo de la lista de materiales entra solo en la lista de precios al confirmar la oferta (y de ahí a todas las
     plantillas y presupuestos que lo usan); lo escrito a mano (auxiliares, subcontratas) se aplica en la plantilla. */
  const pediblesBanco = (c, ref) => {
    const out = [];
    const anda = (ls, mult, ruta) => { for (const l of ls || []) {
      const m = mult * (Number(l.rendimiento) || 0) * (1 + (Number(l.merma) || 0));
      if (PEDIBLE.has(l.tipo)) out.push({ id: l.id, descripcion: l.resumen, por_ud: Math.round(m * 10000) / 10000, cantidad: Math.round(m * ref * 1000) / 1000, unidad: l.unidad,
        clase: l.tipo, catalogo_id: l.catalogo_id || null, precio: l.precio_ef ?? null, fuente: l.fuente || null, sin_precio: !!l.sin_precio, ruta });
      if (l.hijos?.length) anda(l.hijos, m, [...ruta, l.resumen]);
    } };
    anda(c.lineas, 1, []);
    return out;
  };
  app.get('/api/p2/banco/:id/para-pedir', ver, asyncH(async (req, res) => {
    const c = await cargarCompuesto(Number(req.params.id)); if (!c) throw fallo(404, 'No encontrado');
    const ls = pediblesBanco(c, 1);
    const cats = [...new Set(ls.map((l) => l.catalogo_id).filter(Boolean))];
    if (cats.length) {
      const { rows } = await query(`SELECT DISTINCT ON (ta.catalogo_id) ta.catalogo_id, ta.precio, ta.formato, ta.visto_en, p.id AS proveedor_id, p.nombre AS proveedor
          FROM tarifa_articulos ta JOIN tarifas t ON t.id = ta.tarifa_id JOIN proveedores p ON p.id = t.proveedor_id
         WHERE ta.catalogo_id = ANY($1) AND ta.activo ORDER BY ta.catalogo_id, ta.visto_en DESC NULLS LAST`, [cats]).catch(() => ({ rows: [] }));
      const tar = new Map(rows.map((r) => [r.catalogo_id, { proveedor_id: r.proveedor_id, proveedor: r.proveedor, precio: r.precio == null ? null : Number(r.precio), formato: r.formato, visto_en: r.visto_en }]));
      for (const l of ls) if (tar.has(l.catalogo_id)) l.tarifa = tar.get(l.catalogo_id);
    }
    const { rows: sug } = cats.length ? await query(`SELECT proveedor_id FROM precios WHERE catalogo_id = ANY($1) AND proveedor_id IS NOT NULL GROUP BY 1 ORDER BY count(*) DESC LIMIT 15`, [cats]).catch(() => ({ rows: [] })) : { rows: [] };
    res.json({ codigo: c.codigo, unidad: c.unidad, lineas: ls, sugeridos: [...new Set([...sug.map((r) => r.proveedor_id), ...ls.filter((l) => l.tarifa).map((l) => l.tarifa.proveedor_id)])] });
  }));
  app.post('/api/p2/banco/:id/pedir-precio', ver, asyncH(async (req, res) => {
    if (req.ia) throw fallo(403, 'Esto lo pide una persona');
    const id = Number(req.params.id); const b = req.body || {};
    const c = await cargarCompuesto(id); if (!c) throw fallo(404, 'No encontrado');
    const ref = Number(String(b.cantidad_ref ?? '').replace(',', '.'));
    if (!(ref > 0 && ref < 1e7)) throw fallo(400, `Pon para cuánto quieres el precio (por ejemplo 100 ${c.unidad})`);
    const provs = [...new Set((b.proveedor_ids || []).map(Number).filter(Number.isInteger))].slice(0, 20);
    if (!provs.length) throw fallo(400, 'Elige al menos un proveedor');
    const quiero = new Set((b.lineas || []).map(Number));
    const items = pediblesBanco(c, ref).filter((l) => quiero.has(l.id)).slice(0, 50);
    if (!items.length) throw fallo(400, 'Marca qué líneas pedir');
    const cero = items.filter((x) => !(x.cantidad > 0));
    if (cero.length) throw fallo(400, `Sin cantidad: ${cero.map((x) => `«${String(x.descripcion).slice(0, 50)}»`).join(', ')}`);
    const Sol = require('./solicitudes');
    const sid = await tx(async (q) => {
      const codigo = await Sol.siguienteCodigo(q);
      const fecha = /^\d{4}-\d{2}-\d{2}$/.test(b.responder_antes || '') ? b.responder_antes : null;
      const { rows: [sol] } = await q.query(`INSERT INTO solicitudes_precio (codigo, responder_antes, notas, creado_por, motivo, p2_compuesto_id) VALUES ($1,$2,$3,$4,'presupuesto',$5) RETURNING id`,
        [codigo, fecha, texto(b.notas, 2000) || `Precio de referencia para ${ref} ${c.unidad} de «${c.resumen}»`, req.usuario.id, id]);
      let i = 0;
      for (const x of items) {
        const ped = await require('./reglas-pedido').paraPedir({ catalogoId: x.catalogo_id, concepto: x.descripcion, cantidad: x.cantidad, unidad: x.unidad }).catch(() => null);
        await q.query(`INSERT INTO solicitud_lineas (solicitud_id, descripcion, cantidad, unidad, orden, p2_linea_id, catalogo_id, pedido_cantidad, pedido_unidad, pedido_nota, pedido_texto)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`, [sol.id, x.descripcion, x.cantidad, x.unidad, i++, x.id, x.catalogo_id, ped?.cantidad ?? null, ped?.unidad ?? null, ped?.nota ?? null, ped?.texto ?? null]);
      }
      for (const pv of provs) await q.query('INSERT INTO solicitud_proveedores (solicitud_id, proveedor_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [sol.id, pv]);
      return sol.id;
    });
    const envio = { enviados: [], sin_correo: [], errores: [] };
    if (b.enviar) {
      const s = await Sol.solicitud(sid);
      for (const pv of s.proveedores) {
        if (!pv.email) { envio.sin_correo.push(pv.proveedor); continue; }
        try { envio.enviados.push(await Sol.enviarAProveedor(sid, pv.id, {}, req)); } catch (e) { envio.errores.push(`${pv.proveedor}: ${e.message}`); }
      }
    }
    const { rows: [sol] } = await query('SELECT codigo FROM solicitudes_precio WHERE id = $1', [sid]);
    res.status(201).json({ solicitud_id: sid, codigo: sol.codigo, envio });
  }));
  // lo pedido desde esta plantilla: líneas, ofertas (la más barata) y si ya está aplicado
  app.get('/api/p2/banco/:id/pedidos', ver, asyncH(async (req, res) => {
    const { rows } = await query(`SELECT sl.id, sl.descripcion, sl.cantidad::float AS cantidad, sl.unidad, sl.catalogo_id, sl.p2_linea_id, sl.p2_aplicado::float AS aplicado, sl.pedido_texto,
        s.id AS sol_id, s.codigo, s.estado, s.creado,
        (SELECT count(*)::int FROM solicitud_proveedores sp WHERE sp.solicitud_id = s.id) AS proveedores,
        (SELECT count(*)::int FROM solicitud_proveedores sp WHERE sp.solicitud_id = s.id AND sp.respondido_en IS NOT NULL) AS contestados,
        (SELECT json_build_object('precio', x.precio::float, 'proveedor', pr.nombre, 'sp_id', sp.id) FROM solicitud_precios x JOIN solicitud_proveedores sp ON sp.id = x.sp_id
           JOIN proveedores pr ON pr.id = sp.proveedor_id WHERE x.linea_id = sl.id AND x.precio IS NOT NULL ORDER BY x.precio LIMIT 1) AS mejor
      FROM solicitud_lineas sl JOIN solicitudes_precio s ON s.id = sl.solicitud_id
      WHERE s.p2_compuesto_id = $1 AND s.creado > now() - interval '180 days' ORDER BY s.id DESC, sl.orden LIMIT 60`, [Number(req.params.id)]);
    res.json(rows);
  }));
  /* Aplicar la oferta en la plantilla: lo de la lista de materiales ya está en la lista de precios (la línea vuelve a
     tomar su precio de ahí, sin precio a mano); lo escrito a mano queda con el precio de la oferta. */
  app.post('/api/p2/banco-sol-lineas/:id/aplicar', ver, asyncH(async (req, res) => {
    if (req.ia) throw fallo(403, 'Esto lo decide una persona');
    const { rows: [sl] } = await query(`SELECT sl.*, s.p2_compuesto_id, s.codigo FROM solicitud_lineas sl JOIN solicitudes_precio s ON s.id = sl.solicitud_id WHERE sl.id = $1`, [req.params.id]);
    if (!sl?.p2_compuesto_id || !sl.p2_linea_id) throw fallo(404, 'No es una petición de una plantilla');
    const spId = num(req.body?.sp_id);
    const { rows: [of] } = await query(`SELECT x.precio::float AS precio, pr.nombre AS proveedor FROM solicitud_precios x JOIN solicitud_proveedores sp ON sp.id = x.sp_id
      JOIN proveedores pr ON pr.id = sp.proveedor_id WHERE x.linea_id = $1 AND x.precio IS NOT NULL ${spId ? 'AND sp.id = $2' : ''} ORDER BY x.precio LIMIT 1`, spId ? [sl.id, spId] : [sl.id]);
    if (!of) throw fallo(400, 'Todavía no hay ninguna oferta con precio');
    const { rows: [l] } = await query('SELECT id, catalogo_id FROM p2_lineas WHERE id = $1', [sl.p2_linea_id]);
    if (!l) throw fallo(409, 'Esa línea ya no está en la plantilla');
    // un precio a mano en una línea de la lista manda sobre la lista: se quita para que use la oferta
    if (l.catalogo_id) await query('UPDATE p2_lineas SET precio = NULL, precio_cot = NULL, unidad_cot = NULL WHERE id = $1', [l.id]);
    else await query('UPDATE p2_lineas SET precio = $2, precio_cot = NULL, unidad_cot = NULL WHERE id = $1', [l.id, of.precio]);
    await query('UPDATE solicitud_lineas SET p2_aplicado = $2 WHERE id = $1', [sl.id, of.precio]);
    await query('UPDATE p2_compuestos SET actualizado = now() WHERE id = $1', [sl.p2_compuesto_id]);
    res.json({ ok: true, aplicado: { proveedor: of.proveedor, precio: of.precio, lista: !!l.catalogo_id } });
  }));
  app.post('/api/p2/tarifas-al-dia', ver, asyncH(async (req, res) => {
    const ids = [...new Set((req.body?.catalogo_ids || []).map(Number).filter(Number.isInteger))].slice(0, 30);
    if (!ids.length) throw fallo(400, 'Nada que poner al día');
    const T = require('./tarifas');
    const r = await Promise.race([Promise.all(ids.map((c) => T.alDia(c, { esperar: 60000 }).catch((e) => ({ error: e.message })))), new Promise((ok) => setTimeout(() => ok(null), 55000))]);
    const cuenta = { leidos: 0, frescos: 0, sin_web: 0, esperando: 0, errores: 0 };
    if (!r) cuenta.esperando = ids.length;
    else for (const x of r) { if (!x) cuenta.sin_web++; else if (x.fresco) cuenta.frescos++; else if (x.leido != null) cuenta.leidos++; else if (x.tarde || x.en_fila) cuenta.esperando++; else cuenta.errores++; }
    res.json(cuenta);
  }));
  app.post('/api/p2/presupuestos/:id/tarifas-al-dia', ver, asyncH(async (req, res) => {
    const ids = [...new Set((req.body?.catalogo_ids || []).map(Number).filter(Number.isInteger))].slice(0, 30);
    if (!ids.length) throw fallo(400, 'Nada que poner al día');
    const T = require('./tarifas');
    const r = await Promise.race([
      Promise.all(ids.map((c) => T.alDia(c, { esperar: 60000 }).then((x) => ({ c, x })).catch((e) => ({ c, x: { error: e.message } })))),
      new Promise((ok) => setTimeout(() => ok(null), 55000)),
    ]);
    const cuenta = { leidos: 0, frescos: 0, sin_web: 0, esperando: 0, errores: 0 };
    if (!r) cuenta.esperando = ids.length;
    else for (const { x } of r) {
      if (!x) cuenta.sin_web++; else if (x.fresco) cuenta.frescos++; else if (x.leido != null) cuenta.leidos++; else if (x.tarde || x.en_fila) cuenta.esperando++; else cuenta.errores++;
    }
    await tocar(Number(req.params.id));
    res.json({ ...cuenta, presupuesto: await cargar(Number(req.params.id)) });
  }));
  app.post('/api/p2/presupuestos/:id/pedir-precio', ver, asyncH(async (req, res) => {
    const id = Number(req.params.id); const b = req.body || {};
    const p = await cargar(id); if (!p) throw fallo(404, 'No encontrado'); editable(p);
    const provs = [...new Set((b.proveedor_ids || []).map(Number).filter(Number.isInteger))].slice(0, 20);
    if (!provs.length) throw fallo(400, 'Elige al menos un proveedor');
    const todas = p.capitulos.flatMap((c) => c.partidas);
    const items = [];
    for (const it of (Array.isArray(b.items) ? b.items : []).slice(0, 50)) {
      if (it.tipo === 'partida') {
        const pa = todas.find((x) => x.id === Number(it.id)); if (!pa) continue;
        items.push({ partida: pa.id, linea: null, descripcion: texto(it.descripcion, 1500) || pa.resumen, cantidad: pa.medicion, unidad: pa.unidad });
      } else if (it.tipo === 'linea') {
        for (const pa of todas) { const l = pedibles(pa).find((x) => x.id === Number(it.id)); if (l) { items.push({ partida: pa.id, linea: l.id, descripcion: l.descripcion, cantidad: l.cantidad, unidad: l.unidad, catalogo: l.catalogo_id || null }); break; } }
      }
    }
    if (!items.length) throw fallo(400, 'Marca qué hay que pedir');
    const cero = items.filter((x) => !(x.cantidad > 0));
    if (cero.length) throw fallo(400, `No se puede pedir precio con cantidad 0: ${cero.map((x) => `«${String(x.descripcion).slice(0, 50)}»`).join(', ')}. Pon la medición de la partida.`);
    const Sol = require('./solicitudes');
    const sid = await tx(async (c) => {
      const codigo = await Sol.siguienteCodigo(c);
      const fecha = /^\d{4}-\d{2}-\d{2}$/.test(b.responder_antes || '') ? b.responder_antes : null;
      const { rows: [sol] } = await c.query(`INSERT INTO solicitudes_precio (codigo, responder_antes, notas, creado_por, motivo, p2_presupuesto_id) VALUES ($1,$2,$3,$4,'presupuesto',$5) RETURNING id`,
        [codigo, fecha, texto(b.notas, 2000) || `Precio para el presupuesto ${p.codigo}${p.obra ? ` · ${p.obra}` : ''}`, req.usuario.id, id]);
      let i = 0;
      // con el material del catálogo: el proveedor puede cotizar en su unidad (€/kg, €/Tn, €/barra…) y se convierte
      // perfiles y chapas no se compran por metros: se piden redondeados a barras y chapas estándar (reglas-pedido.js)
      for (const x of items) {
        const ped = x.linea ? await require('./reglas-pedido').paraPedir({ catalogoId: x.catalogo || null, concepto: x.descripcion, cantidad: x.cantidad, unidad: x.unidad }).catch(() => null) : null;
        await c.query(`INSERT INTO solicitud_lineas (solicitud_id, descripcion, cantidad, unidad, orden, p2_partida_id, p2_linea_id, catalogo_id, pedido_cantidad, pedido_unidad, pedido_nota, pedido_texto)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [sol.id, x.descripcion, x.cantidad, x.unidad, i++, x.partida, x.linea, x.catalogo || null, ped?.cantidad ?? null, ped?.unidad ?? null, ped?.nota ?? null, ped?.texto ?? null]);
      }
      for (const pv of provs) await c.query('INSERT INTO solicitud_proveedores (solicitud_id, proveedor_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [sol.id, pv]);
      return sol.id;
    });
    for (const x of items) await anotar(req, id, x.partida, 'precio pedido', String(x.descripcion).slice(0, 120));
    const envio = { enviados: [], sin_correo: [], errores: [] };
    if (b.enviar) {
      const s = await Sol.solicitud(sid);
      for (const pv of s.proveedores) {
        if (!pv.email) { envio.sin_correo.push(pv.proveedor); continue; }
        try { envio.enviados.push(await Sol.enviarAProveedor(sid, pv.id, {}, req)); } catch (e) { envio.errores.push(`${pv.proveedor}: ${e.message}`); }
      }
    }
    await tocar(id);
    const { rows: [sol] } = await query('SELECT codigo FROM solicitudes_precio WHERE id = $1', [sid]);
    res.status(201).json({ presupuesto: await cargar(id), solicitud_id: sid, codigo: sol.codigo, envio });
  }));
  /* Aplicar la oferta: en la línea pedida, o —si se pidió la partida entera— en lo comprado que no tenía precio (si está
     dentro de un compuesto cerrado del banco, se abre: su precio pasa a ser el de sus líneas). */
  app.post('/api/p2/sol-lineas/:id/aplicar', ver, asyncH(async (req, res) => {
    const { rows: [sl] } = await query(`SELECT sl.*, s.p2_presupuesto_id FROM solicitud_lineas sl JOIN solicitudes_precio s ON s.id = sl.solicitud_id WHERE sl.id = $1`, [req.params.id]);
    if (!sl?.p2_partida_id) throw fallo(404, 'No es una petición de un presupuesto v2');
    const spId = num(req.body?.sp_id);
    const { rows: [of] } = await query(`SELECT sp2.precio::float AS precio, pr.nombre AS proveedor, s.codigo FROM solicitud_precios sp2 JOIN solicitud_proveedores sp ON sp.id = sp2.sp_id
      JOIN proveedores pr ON pr.id = sp.proveedor_id JOIN solicitudes_precio s ON s.id = sp.solicitud_id
      WHERE sp2.linea_id = $1 AND sp2.precio IS NOT NULL ${spId ? 'AND sp.id = $2' : ''} ORDER BY sp2.precio LIMIT 1`, spId ? [sl.id, spId] : [sl.id]);
    if (!of) throw fallo(400, 'Todavía no hay ninguna oferta con precio');
    const pa0 = await dePartida(sl.p2_partida_id);
    const presId = pa0.presupuesto_id;
    const nota = `Oferta ${of.codigo} de ${of.proveedor}`;
    if (sl.p2_linea_id) {
      await query('UPDATE p2_lineas SET precio = $2, precio_cot = NULL, unidad_cot = NULL WHERE id = $1', [sl.p2_linea_id, of.precio]);
      await anotar(req, presId, pa0.id, 'precio de oferta', `${nota}: ${of.precio} €/${sl.unidad}`);
    } else {
      const busca = (ls, mult) => { for (const l of ls || []) {
        const m = mult * (Number(l.rendimiento) || 0);
        if (['subcontrata', 'otro'].includes(l.tipo) && l.sin_precio) return { l, m };
        const r = busca(l.hijos, m); if (r) return r;
      } return null; };
      const partida = async () => (await cargar(presId)).capitulos.flatMap((c) => c.partidas).find((x) => x.id === pa0.id);
      let pa = await partida(); let hit = busca(pa.lineas, 1);
      if (!hit) {
        // lo comprado está dentro de un compuesto cerrado: se abre
        const ctx = await contexto();
        for (const l of pa.lineas) if (l.tipo === 'compuesto' && !l.abierto && l.compuesto_ref_id) {
          const x = await precioCompuesto(l.compuesto_ref_id, ctx, [], l.param_valores || null);
          if (!x.lineas.some((h) => ['subcontrata', 'otro'].includes(h.tipo) && h.precio == null)) continue;
          await copiarLineas(l.compuesto_ref_id, { partidaId: pa.id, padreId: l.id });
          const { rows: [cr] } = await query('SELECT parametros FROM p2_compuestos WHERE id = $1', [l.compuesto_ref_id]);
          await query('UPDATE p2_lineas SET abierto = true, compuesto_ref_id = NULL, precio = NULL, parametros = COALESCE($2, parametros) WHERE id = $1',
            [l.id, cr?.parametros ? JSON.stringify(limpiarParams(cr.parametros)) : null]);
          break;
        }
        pa = await partida(); hit = busca(pa.lineas, 1);
      }
      if (!hit || !(hit.m > 0)) throw fallo(400, 'No encuentro en la partida lo comprado sin precio: pon el precio a mano en la línea que corresponda');
      await query('UPDATE p2_lineas SET precio = $2, precio_cot = NULL, unidad_cot = NULL WHERE id = $1', [hit.l.id, Math.round((of.precio / hit.m) * 10000) / 10000]);
      await anotar(req, presId, pa0.id, 'precio de oferta', `${nota}: ${of.precio} €/${sl.unidad} → «${String(hit.l.resumen).slice(0, 60)}»`);
    }
    await query('UPDATE solicitud_lineas SET p2_aplicado = $2 WHERE id = $1', [sl.id, of.precio]);
    await tocar(presId);
    res.json({ presupuesto: await cargar(presId), aplicado: of });
  }));
  /* --- ❓ Preguntas al cliente: las dejan los agentes (o tú) y se contestan aquí; el Redactor las usará --- */
  app.post('/api/p2/presupuestos/:id/preguntas', ver, asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const t = texto(req.body?.texto, 1000); if (!t) throw fallo(400, 'Escribe la pregunta');
    const { rows: [p] } = await query('SELECT preguntas FROM p2_presupuestos WHERE id = $1', [id]); if (!p) throw fallo(404, 'No encontrado');
    const ps = Array.isArray(p.preguntas) ? p.preguntas : [];
    if (!ps.some((x) => x.texto === t)) ps.push({ texto: t, partida_id: num(req.body?.partida_id), de: req.ia ? agenteDe(req) : req.usuario.nombre, estado: 'abierta', creado: new Date() });
    await query('UPDATE p2_presupuestos SET preguntas = $2 WHERE id = $1', [id, JSON.stringify(ps.slice(-100))]);
    await anotar(req, id, num(req.body?.partida_id), 'pregunta al cliente', t);
    res.status(201).json(await cargar(id));
  }));
  app.put('/api/p2/presupuestos/:id/preguntas/:i', ver, asyncH(async (req, res) => {
    const id = Number(req.params.id); const i = Number(req.params.i);
    const { rows: [p] } = await query('SELECT preguntas FROM p2_presupuestos WHERE id = $1', [id]); if (!p) throw fallo(404, 'No encontrado');
    const ps = Array.isArray(p.preguntas) ? p.preguntas : []; if (!ps[i]) throw fallo(404, 'No encontrada');
    if (req.body?.borrar) ps.splice(i, 1);
    else { if ('respuesta' in req.body) ps[i].respuesta = texto(req.body.respuesta, 2000); if (['abierta', 'contestada'].includes(req.body?.estado)) ps[i].estado = req.body.estado; }
    await query('UPDATE p2_presupuestos SET preguntas = $2 WHERE id = $1', [id, JSON.stringify(ps)]);
    res.json(await cargar(id));
  }));
  app.put('/api/p2/observaciones/:id', ver, asyncH(async (req, res) => {
    const { rows: [o] } = await query('SELECT * FROM p2_observaciones WHERE id = $1', [req.params.id]);
    if (!o) throw fallo(404, 'No encontrada');
    const b = req.body || {};
    const estado = ['abierta', 'resuelta', 'descartada'].includes(b.estado) ? b.estado : o.estado;
    const quien = req.ia ? `agente ${agenteDe(req)}` : req.usuario.nombre;
    await query(`UPDATE p2_observaciones SET estado = $2, respuesta = COALESCE($3, respuesta), resuelta_por = $4, resuelta_en = CASE WHEN $2 = 'abierta' THEN NULL ELSE now() END,
                   para = COALESCE($5, para) WHERE id = $1`,
      [o.id, estado, texto(b.respuesta, 2000), estado === 'abierta' ? null : quien, ['aparejador', 'despiece', 'pablo'].includes(b.para) ? b.para : null]);
    await anotar(req, o.presupuesto_id, o.partida_id, `observación ${estado}`, texto(b.respuesta, 300) || o.texto.slice(0, 120));
    res.json(await cargar(o.presupuesto_id));
  }));
  app.put('/api/p2/presupuestos/:id', ver, asyncH(async (req, res) => {
    const { rows: [oc] } = await query('SELECT oculto_en FROM p2_presupuestos WHERE id = $1', [Number(req.params.id)]);
    if (oc?.oculto_en) throw fallo(409, 'Este presupuesto está oculto: recupéralo para cambiarlo');
    const b = req.body || {}; const sets = []; const vals = [Number(req.params.id)];
    const poner = (c, v) => { vals.push(v); sets.push(`${c} = $${vals.length}`); };
    if ('titulo' in b) poner('titulo', texto(b.titulo, 200) || 'Sin título');
    if ('alias' in b) { const { rows: [x] } = await query('SELECT expediente_id FROM p2_presupuestos WHERE id = $1', [Number(req.params.id)]); if (x?.expediente_id) await require('./expedientes').ponerAlias(x.expediente_id, b.alias); }
    if ('obra' in b) poner('obra', texto(b.obra, 200));
    if ('cliente_id' in b) { poner('cliente_id', num(b.cliente_id)); if (!('contacto_id' in b)) poner('contacto_id', null); }
    if ('obra_id' in b) poner('obra_id', num(b.obra_id));
    if ('contacto_id' in b) poner('contacto_id', num(b.contacto_id));
    if ('notas' in b) poner('notas', texto(b.notas, 4000));
    if ('encargo' in b) poner('encargo', texto(b.encargo, 20000));
    for (const c of ['gg_pct', 'bi_pct', 'iva_pct']) if (c in b) poner(c, Math.max(0, Math.min(100, num(b[c]) ?? 0)));
    // márgenes por tipo, sobre coste (0-500 %). `por_tipo: true` pasa un presupuesto antiguo a la regla nueva.
    if (b.por_tipo === true) { poner('margen_mat', 30); poner('margen_peq', 50); poner('margen_mo', 50); poner('margen_sub', 40); }
    for (const g of GRUPOS) if (`margen_${g}` in b) poner(`margen_${g}`, Math.max(0, Math.min(500, num(b[`margen_${g}`]) ?? 0)));
    if ('estado' in b && ['lead', 'preparacion', 'enviado', 'aceptado', 'perdido', 'descartado'].includes(b.estado)) poner('estado', b.estado);
    if (sets.length) await query(`UPDATE p2_presupuestos SET ${sets.join(', ')}, actualizado = now() WHERE id = $1`, vals);
    res.json(await cargar(Number(req.params.id)));
  }));
  /* Borrar un presupuesto. Si tiene algo asociado fuera de él (un proyecto o su composición, correos con el cliente o
     con proveedores, se le envió al cliente o lo aceptó, vino de una captura del móvil, peticiones de precio), NO se
     borra: se OCULTA, para que no salga en listas, buscadores, avisos ni automatismos, y lo asociado siga apuntando a
     algo que existe. Se recupera cuando se quiera. Si no tiene nada asociado se borra de verdad (↶ Deshacer 24 h). */
  async function asociaciones(id) {
    const n = async (sql) => Number((await query(sql, [id]).catch(() => ({ rows: [{ n: 0 }] }))).rows[0]?.n) || 0;
    const { rows: [p] } = await query('SELECT * FROM p2_presupuestos WHERE id = $1', [id]);
    if (!p) throw fallo(404, 'No encontrado');
    const out = [];
    if (p.proyecto_id || await n('SELECT count(*) AS n FROM partida_presupuesto2 WHERE p2_presupuesto_id = $1')) out.push('tiene un proyecto');
    if (await n(`SELECT count(*) AS n FROM composiciones WHERE p2_presupuesto_id = $1`)) out.push('tiene una composición');
    if (p.enviado_en || ['enviado', 'aceptado', 'rechazado'].includes(p.estado)) out.push('se envió al cliente');
    if (await n('SELECT count(*) AS n FROM presupuesto_aceptaciones WHERE p2_presupuesto_id = $1')) out.push('tiene una aceptación del cliente');
    const co = await n('SELECT count(*) AS n FROM correos WHERE p2_presupuesto_id = $1');
    const ce = await n(`SELECT count(*) AS n FROM correo_enviados WHERE ref_id = $1 AND tipo LIKE 'p2%'`);
    if (co || ce) out.push(`tiene ${co + ce} correo(s)`);
    if (await n('SELECT count(*) AS n FROM capturas WHERE p2_presupuesto_id = $1')) out.push('viene de una captura del móvil');
    if (await n(`SELECT count(*) AS n FROM solicitudes_precio WHERE p2_presupuesto_id = $1`)) out.push('tiene peticiones de precio a proveedores');
    return { p, motivos: out };
  }
  app.get('/api/p2/presupuestos/:id/asociaciones', ver, asyncH(async (req, res) => { const { p, motivos } = await asociaciones(Number(req.params.id)); res.json({ codigo: p.codigo, oculto: !!p.oculto_en, motivos }); }));
  app.delete('/api/p2/presupuestos/:id', ver, asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const { p, motivos } = await asociaciones(id);
    if (motivos.length) {
      await query(`UPDATE p2_presupuestos SET oculto_en = now(), oculto_por = $2, oculto_motivo = $3, actualizado = now() WHERE id = $1`, [id, req.usuario.id, motivos.join(', ')]);
      await anotar(req, id, null, 'oculto', `Borrado por ${req.usuario.nombre}: se oculta porque ${motivos.join(', ')}`);
      return res.json({ oculto: true, motivos });
    }
    const t = `Presupuesto ${p.codigo} «${p.titulo || ''}» borrado`;
    const d = await require('./papelera').capturar('p2_presupuestos', id, { titulo: t, url: `/presupuestos2.html?p=${id}`, permiso: 'presupuestos', usuario: req.usuario });
    await query('DELETE FROM p2_presupuestos WHERE id = $1', [id]);
    res.json({ borrado: true, _deshacer: require('./papelera').aviso(d, t) });
  }));
  app.post('/api/p2/presupuestos/:id/recuperar', ver, asyncH(async (req, res) => {
    const id = Number(req.params.id);
    await query('UPDATE p2_presupuestos SET oculto_en = NULL, oculto_por = NULL, oculto_motivo = NULL, actualizado = now() WHERE id = $1', [id]);
    await anotar(req, id, null, 'recuperado', `Vuelve a estar visible (${req.usuario.nombre})`);
    res.json(await cargar(id));
  }));

  /* --- capítulos --- */
  app.post('/api/p2/presupuestos/:id/capitulos', ver, asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const { rows: [p] } = await query('SELECT * FROM p2_presupuestos WHERE id = $1', [id]);
    if (!p) throw fallo(404, 'No encontrado'); editable(p);
    const n = await siguiente('p2_capitulos', 'presupuesto_id', id);
    await query('INSERT INTO p2_capitulos (presupuesto_id, codigo, nombre, orden) VALUES ($1,$2,$3,$4)',
      [id, texto(req.body?.codigo, 20) || String(n + 1).padStart(2, '0'), texto(req.body?.nombre, 200) || 'Capítulo', n]);
    await tocar(id); res.status(201).json(await cargar(id));
  }));
  app.put('/api/p2/capitulos/:id', ver, asyncH(async (req, res) => {
    const { rows: [c] } = await query(`SELECT c.*, p.estado FROM p2_capitulos c JOIN p2_presupuestos p ON p.id = c.presupuesto_id WHERE c.id = $1`, [req.params.id]);
    if (!c) throw fallo(404, 'No encontrado'); editable(c);
    const b = req.body || {}; const sets = []; const vals = [c.id];
    const poner = (k, v) => { vals.push(v); sets.push(`${k} = $${vals.length}`); };
    if ('nombre' in b) poner('nombre', texto(b.nombre, 200) || 'Capítulo');
    if ('codigo' in b) poner('codigo', texto(b.codigo, 20));
    if ('orden' in b) poner('orden', Math.max(0, Math.round(num(b.orden) ?? 0)));
    if (sets.length) await query(`UPDATE p2_capitulos SET ${sets.join(', ')} WHERE id = $1`, vals);
    await tocar(c.presupuesto_id); res.json(await cargar(c.presupuesto_id));
  }));
  app.delete('/api/p2/capitulos/:id', ver, asyncH(async (req, res) => {
    const { rows: [c] } = await query(`SELECT c.*, p.estado FROM p2_capitulos c JOIN p2_presupuestos p ON p.id = c.presupuesto_id WHERE c.id = $1`, [req.params.id]);
    if (!c) throw fallo(404, 'No encontrado'); editable(c);
    const t = `Capítulo «${[c.codigo, c.nombre || c.titulo].filter(Boolean).join(' ')}» borrado`;
    const d = await require('./papelera').capturar('p2_capitulos', c.id, { titulo: t, url: `/presupuestos2.html?p=${c.presupuesto_id}`, permiso: 'presupuestos', usuario: req.usuario });
    await query('DELETE FROM p2_capitulos WHERE id = $1', [c.id]);
    await tocar(c.presupuesto_id); res.json({ ...(await cargar(c.presupuesto_id)), _deshacer: require('./papelera').aviso(d, t) });
  }));

  /* --- partidas --- */
  app.post('/api/p2/capitulos/:id/partidas', ver, asyncH(async (req, res) => {
    const { rows: [c] } = await query(`SELECT c.*, p.estado FROM p2_capitulos c JOIN p2_presupuestos p ON p.id = c.presupuesto_id WHERE c.id = $1`, [req.params.id]);
    if (!c) throw fallo(404, 'Capítulo no encontrado'); editable(c);
    const b = req.body || {};
    const n = await siguiente('p2_partidas', 'capitulo_id', c.id);
    const { rows: [pa] } = await query(`INSERT INTO p2_partidas (capitulo_id, codigo, resumen, texto, unidad, orden) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [c.id, texto(b.codigo, 30) || `${c.codigo || ''}.${String(n + 1).padStart(2, '0')}`, texto(b.resumen, 300) || 'Partida nueva', texto(b.texto, 8000), texto(b.unidad, 12) || 'ud', n]);
    // nace de un compuesto del banco: se copian sus líneas y su texto
    if (num(b.compuesto_id)) await copiarLineas(num(b.compuesto_id), { partidaId: pa.id });
    if (req.ia) await query('UPDATE p2_partidas SET origen = $2 WHERE id = $1', [pa.id, agenteDe(req)]);
    if (num(b.compuesto_id) || num(b.plantilla_id)) await query('UPDATE p2_partidas SET compuesto_origen_id = $2 WHERE id = $1', [pa.id, num(b.compuesto_id) || num(b.plantilla_id)]);
    await anotar(req, c.presupuesto_id, pa.id, 'partida creada', texto(b.resumen, 300));
    await tocar(c.presupuesto_id);
    res.status(201).json({ ...(await cargar(c.presupuesto_id)), partida_nueva: pa.id });
  }));
  app.put('/api/p2/partidas/:id', ver, asyncH(async (req, res) => {
    const pa = await dePartida(Number(req.params.id));
    const b = req.body || {}; const sets = []; const vals = [pa.id];
    const poner = (k, v) => { vals.push(v); sets.push(`${k} = $${vals.length}`); };
    if ('resumen' in b) poner('resumen', texto(b.resumen, 300) || 'Partida');
    if ('texto' in b) poner('texto', texto(b.texto, 8000));
    if ('codigo' in b) poner('codigo', texto(b.codigo, 30));
    if ('unidad' in b) poner('unidad', texto(b.unidad, 12) || 'ud');
    if ('dto_pct' in b) poner('dto_pct', num(b.dto_pct));
    if ('margen_pct' in b) poner('margen_pct', num(b.margen_pct));
    // margen propio de la partida por grupo; vacío = el del presupuesto
    for (const g of GRUPOS) if (`margen_${g}` in b) { const v = num(b[`margen_${g}`]); poner(`margen_${g}`, v == null ? null : Math.max(0, Math.min(500, v))); }
    if ('capitulo_id' in b && num(b.capitulo_id)) poner('capitulo_id', num(b.capitulo_id));
    if ('orden' in b) poner('orden', Math.max(0, Math.round(num(b.orden) ?? 0)));
    // lo que deja un agente: su nombre, cuánto se fía, por qué y de qué documento sale
    if ('confianza' in b) poner('confianza', ['alta', 'media', 'baja'].includes(b.confianza) ? b.confianza : null);
    if ('agente_nota' in b) poner('agente_nota', texto(b.agente_nota, 2000));
    if ('fuente' in b) poner('fuente', texto(b.fuente, 300));
    if ('siguiente' in b) poner('siguiente', b.siguiente && ACCIONES[b.siguiente] ? JSON.stringify({ tipo: b.siguiente, dato: texto(b.siguiente_dato, 600) || null }) : null);
    if (req.ia && b.origen && !pa.origen) poner('origen', agenteDe(req));   // el que la hizo; el Interventor que la anota no la «firma»
    // «revisada» la marca una persona (un agente no puede darse por revisado)
    if ('revisada' in b && !req.ia) { poner('revisada', !!b.revisada); poner('revisada_por', b.revisada ? req.usuario.id : null); poner('revisada_en', b.revisada ? new Date() : null); }
    if (sets.length) await query(`UPDATE p2_partidas SET ${sets.join(', ')} WHERE id = $1`, vals);
    const que = Object.keys(b).filter((k) => !['orden'].includes(k));
    if (que.length) await anotar(req, pa.presupuesto_id, pa.id, 'revisada' in b && que.length === 1 ? (b.revisada ? 'marcada revisada' : 'quitada la revisión') : 'partida cambiada', que.join(', '));
    await tocar(pa.presupuesto_id); res.json(await cargar(pa.presupuesto_id));
  }));
  app.delete('/api/p2/partidas/:id', ver, asyncH(async (req, res) => {
    const pa = await dePartida(Number(req.params.id));
    await anotar(req, pa.presupuesto_id, null, 'partida borrada', `${pa.codigo || ''} ${pa.resumen}`.trim());
    const t = `Partida «${`${pa.codigo || ''} ${pa.resumen}`.trim()}» borrada`;
    const d = await require('./papelera').capturar('p2_partidas', pa.id, { titulo: t, url: `/presupuestos2.html?p=${pa.presupuesto_id}`, permiso: 'presupuestos', usuario: req.usuario });
    await query('DELETE FROM p2_partidas WHERE id = $1', [pa.id]);
    await tocar(pa.presupuesto_id); res.json({ ...(await cargar(pa.presupuesto_id)), _deshacer: require('./papelera').aviso(d, t) });
  }));

  /* --- mediciones --- */
  const campoMed = (b) => {
    const out = {};
    if ('comentario' in b) out.comentario = texto(b.comentario, 300);
    for (const c of ['uds', 'largo', 'ancho', 'alto', 'kg']) if (c in b) out[c] = num(b[c]);
    if ('orden' in b) out.orden = Math.max(0, Math.round(num(b.orden) ?? 0));
    return out;
  };
  app.post('/api/p2/partidas/:id/mediciones', ver, asyncH(async (req, res) => {
    const pa = await dePartida(Number(req.params.id));
    const c = campoMed(req.body || {});
    const n = await siguiente('p2_mediciones', 'partida_id', pa.id);
    await query('INSERT INTO p2_mediciones (partida_id, comentario, uds, largo, ancho, alto, kg, orden) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
      [pa.id, c.comentario ?? null, c.uds ?? 1, c.largo ?? null, c.ancho ?? null, c.alto ?? null, c.kg ?? null, n]);
    await anotar(req, pa.presupuesto_id, pa.id, 'medición añadida', [c.comentario, c.uds, c.largo, c.ancho, c.alto, c.kg].filter((x) => x != null).join(' · '));
    await tocar(pa.presupuesto_id); res.status(201).json(await cargar(pa.presupuesto_id));
  }));
  // partir la medición en tramos iguales (luego se corrige cada uno): cada línea será una pieza del proyecto
  app.post('/api/p2/partidas/:id/tramos', ver, asyncH(async (req, res) => {
    const pa = await dePartida(Number(req.params.id));
    const n = Math.round(Number(req.body?.n));
    if (!(n >= 2 && n <= 30)) throw fallo(400, 'Entre 2 y 30 tramos');
    const { rows: ms } = await query('SELECT * FROM p2_mediciones WHERE partida_id = $1 ORDER BY orden, id', [pa.id]);
    if (ms.length > 1) throw fallo(400, 'La medición ya tiene varias líneas: edítalas una a una');
    const m = ms[0];
    const total = m ? [m.uds, m.largo, m.ancho, m.alto].filter((x) => x != null).reduce((s, x) => s * Number(x), 1) : 0;
    if (!(total > 0) || m?.kg != null) throw fallo(400, 'Pon primero la medición total (sin kg)');
    const base = String(m.comentario || '').replace(/^según .*/i, '').trim();
    const parte = Math.floor((total / n) * 100) / 100;
    await tx(async (c) => {
      await c.query('DELETE FROM p2_mediciones WHERE partida_id = $1', [pa.id]);
      for (let i = 0; i < n; i++) {
        const v = i === n - 1 ? Math.round((total - parte * (n - 1)) * 100) / 100 : parte;
        await c.query('INSERT INTO p2_mediciones (partida_id, comentario, uds, largo, orden) VALUES ($1,$2,1,$3,$4)', [pa.id, `${base ? `${base} · ` : ''}Tramo ${i + 1}`, v, i]);
      }
    });
    await anotar(req, pa.presupuesto_id, pa.id, 'medición en tramos', `${total} en ${n} tramos`);
    await tocar(pa.presupuesto_id); res.json(await cargar(pa.presupuesto_id));
  }));
  app.put('/api/p2/mediciones/:id', ver, asyncH(async (req, res) => {
    const { rows: [m] } = await query(`SELECT m.*, c.presupuesto_id, p.estado FROM p2_mediciones m JOIN p2_partidas pa ON pa.id = m.partida_id
                                         JOIN p2_capitulos c ON c.id = pa.capitulo_id JOIN p2_presupuestos p ON p.id = c.presupuesto_id WHERE m.id = $1`, [req.params.id]);
    if (!m) throw fallo(404, 'No encontrado'); editable(m);
    const c = campoMed(req.body || {}); const ks = Object.keys(c);
    if (ks.length) await query(`UPDATE p2_mediciones SET ${ks.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1`, [m.id, ...ks.map((k) => c[k])]);
    await tocar(m.presupuesto_id); res.json(await cargar(m.presupuesto_id));
  }));
  app.delete('/api/p2/mediciones/:id', ver, asyncH(async (req, res) => {
    const { rows: [m] } = await query(`SELECT m.*, c.presupuesto_id, p.estado FROM p2_mediciones m JOIN p2_partidas pa ON pa.id = m.partida_id
                                         JOIN p2_capitulos c ON c.id = pa.capitulo_id JOIN p2_presupuestos p ON p.id = c.presupuesto_id WHERE m.id = $1`, [req.params.id]);
    if (!m) throw fallo(404, 'No encontrado'); editable(m);
    const t = `Medición${m.comentario ? ` «${m.comentario}»` : ''} borrada`;
    const d = await require('./papelera').capturar('p2_mediciones', m.id, { titulo: t, url: `/presupuestos2.html?p=${m.presupuesto_id}`, permiso: 'presupuestos', usuario: req.usuario });
    await query('DELETE FROM p2_mediciones WHERE id = $1', [m.id]);
    await tocar(m.presupuesto_id); res.json({ ...(await cargar(m.presupuesto_id)), _deshacer: require('./papelera').aviso(d, t) });
  }));

  /* --- líneas de descomposición (de una partida o de un compuesto del banco) --- */
  // Copia las líneas de un compuesto dentro de una partida (o colgando de una línea abierta)
  async function copiarLineas(compuestoId, { partidaId = null, padreId = null }) {
    const { rows } = await query('SELECT * FROM p2_lineas WHERE compuesto_id = $1 ORDER BY orden, id', [compuestoId]);
    for (const l of rows) {
      const { rows: [nueva] } = await query(`INSERT INTO p2_lineas (partida_id, padre_id, tipo, catalogo_id, tarifa_id, compuesto_ref_id, resumen, unidad, rendimiento, precio, abierto, orden, capacidad_id, pieza, merma, rend_auto, sup_m2, peso_kg, formula, formula_prev, parametros, param_valores)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22) RETURNING id`,
      [partidaId, padreId, l.tipo, l.catalogo_id, l.tarifa_id, l.compuesto_ref_id, l.resumen, l.unidad, l.rendimiento, l.precio, false, l.orden, l.capacidad_id, l.pieza, l.merma, l.rend_auto, l.sup_m2, l.peso_kg, l.formula, l.formula_prev, js(l.parametros), js(l.param_valores)]);
      if (l.abierto) await copiarHijos(l.id, nueva.id, partidaId);
    }
  }
  async function copiarHijos(origenId, destinoId, partidaId) {
    const { rows } = await query('SELECT * FROM p2_lineas WHERE padre_id = $1 ORDER BY orden, id', [origenId]);
    for (const h of rows) {
      await query(`INSERT INTO p2_lineas (partida_id, padre_id, tipo, catalogo_id, tarifa_id, compuesto_ref_id, resumen, unidad, rendimiento, precio, abierto, orden, capacidad_id, pieza, merma, rend_auto, sup_m2, peso_kg, formula, formula_prev, parametros, param_valores)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)`,
      [partidaId, destinoId, h.tipo, h.catalogo_id, h.tarifa_id, h.compuesto_ref_id, h.resumen, h.unidad, h.rendimiento, h.precio, h.abierto, h.orden, h.capacidad_id, h.pieza, h.merma, h.rend_auto, h.sup_m2, h.peso_kg, h.formula, h.formula_prev, js(h.parametros), js(h.param_valores)]);
    }
  }

  // { tipo, catalogo_id | tarifa_id | compuesto_ref_id | resumen, unidad, rendimiento, precio, abierto, padre_id }
  async function nuevaLinea(b, { partidaId = null, compuestoId = null }) {
    const tipo = TIPOS.includes(b.tipo) ? b.tipo : 'otro';
    let resumen = texto(b.resumen, 300); let unidad = texto(b.unidad, 12);
    /* El precio a mano solo vale para lo que no tiene precio propio (auxiliares, subcontratas, «otro») o si se
       pide expresamente. Un material, una hora de tarifa o un compuesto del banco llevan el suyo, en vivo: si
       se guardase aquí el que tenían al buscarlo, la línea quedaría congelada y, en un material, ese número
       subiría a la lista de precios como si alguien lo hubiera corregido. */
    const conPrecioPropio = num(b.catalogo_id) || num(b.tarifa_id) || num(b.compuesto_ref_id);
    let precio = conPrecioPropio && b.precio_a_mano !== true ? null : num(b.precio);
    let catalogoId = null; let tarifaId = null; let refId = null;
    if (tipo === 'material' && num(b.catalogo_id)) {
      const { rows: [c] } = await query('SELECT id, nombre, unidad_base, unidad FROM catalogo WHERE id = $1', [num(b.catalogo_id)]);
      if (!c) throw fallo(400, 'Ese material no está en la lista');
      catalogoId = c.id; resumen = resumen || c.nombre; unidad = unidad || U.unidad(c.unidad_base || c.unidad) || 'ud';
      // la unidad pedida tiene que existir en el material (una chapa va por m², kg o chapa; nunca por ml)
      { const m = await U.deCatalogo(c.id).catch(() => null); const ul = U.unidad(unidad); if (m?.base && ul && !m.factores?.[ul]) unidad = m.base; }
    } else if ((tipo === 'mano_obra' || tipo === 'maquinaria') && num(b.tarifa_id)) {
      const { rows: [t] } = await query('SELECT id, nombre, unidad FROM tarifa WHERE id = $1', [num(b.tarifa_id)]);
      if (!t) throw fallo(400, 'Ese oficio no está en la tarifa');
      tarifaId = t.id; resumen = resumen || t.nombre; unidad = unidad || t.unidad || 'h';
    } else if (tipo === 'compuesto' && num(b.compuesto_ref_id)) {
      const { rows: [c] } = await query('SELECT id, resumen, unidad FROM p2_compuestos WHERE id = $1', [num(b.compuesto_ref_id)]);
      if (!c) throw fallo(400, 'Ese compuesto no está en el banco');
      refId = c.id; resumen = resumen || c.resumen; unidad = unidad || c.unidad;
    }
    if (!resumen) throw fallo(400, 'Falta el concepto');
    const n = partidaId ? await siguiente('p2_lineas', 'partida_id', partidaId) : await siguiente('p2_lineas', 'compuesto_id', compuestoId);
    const abierto = tipo === 'compuesto' && b.abierto === true;
    const { rows: [l] } = await query(`INSERT INTO p2_lineas (partida_id, compuesto_id, padre_id, tipo, catalogo_id, tarifa_id, compuesto_ref_id, resumen, unidad, rendimiento, precio, abierto, orden, capacidad_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
    [partidaId, compuestoId, num(b.padre_id), tipo, catalogoId, tarifaId, abierto ? null : refId, resumen, unidad || 'ud',
      Math.max(0, num(b.rendimiento) ?? 1), precio, abierto, n, (tipo === 'mano_obra' && num(b.capacidad_id)) || null]);
    // abierto: se copian las líneas del compuesto dentro, y deja de estar ligado al banco
    if (abierto && refId) await copiarLineas(refId, { partidaId, padreId: l.id });
    if (precio != null && catalogoId) await precioALista(l.id).catch((e) => console.warn('precio a la lista:', e.message));
    return l.id;
  }

  app.post('/api/p2/partidas/:id/lineas', ver, asyncH(async (req, res) => {
    const pa = await dePartida(Number(req.params.id));
    const id = await nuevaLinea(req.body || {}, { partidaId: pa.id });
    { const { rows: [x] } = await query('SELECT resumen FROM p2_lineas WHERE id = $1', [id]); await anotar(req, pa.presupuesto_id, pa.id, 'línea añadida', x?.resumen); }
    if (!pa.compuesto_origen_id && num(req.body?.compuesto_ref_id) && !num(req.body?.padre_id)) {
      await query(`UPDATE p2_partidas SET compuesto_origen_id = c.id FROM p2_compuestos c
                    WHERE p2_partidas.id = $1 AND c.id = $2 AND c.codigo ~ '^(BAR|PUE|PAS)-' AND c.codigo NOT IN ('BAR-SUP-ESC')`, [pa.id, num(req.body.compuesto_ref_id)]);
    }
    await tocar(pa.presupuesto_id); res.status(201).json({ ...(await cargar(pa.presupuesto_id)), linea_nueva: id });
  }));
  app.put('/api/p2/lineas/:id', ver, asyncH(async (req, res) => {
    const { rows: [l] } = await query('SELECT * FROM p2_lineas WHERE id = $1', [req.params.id]);
    if (!l) throw fallo(404, 'No encontrada');
    const paL = await deLinea(l);   // una línea de un presupuesto ya enviado no se toca
    if (!paL) await iaEnBanco(req, l.compuesto_id);
    const b = req.body || {}; const sets = []; const vals = [l.id];
    const poner = (k, v) => { vals.push(v); sets.push(`${k} = $${vals.length}`); };
    if ('resumen' in b) poner('resumen', texto(b.resumen, 300) || l.resumen);
    if ('unidad' in b) {
      const cat = num(b.catalogo_id) || l.catalogo_id; const ul = U.unidad(b.unidad);
      const m = cat && l.tipo === 'material' ? await U.deCatalogo(cat).catch(() => null) : null;
      if (m?.base && ul && !m.factores?.[ul]) throw fallo(400, `Este material no se mide en ${ul}: va por ${Object.keys(m.factores).filter((k) => !['m', 'mm', 'cm'].includes(k)).join(', ')}`);
      poner('unidad', texto(b.unidad, 12) || 'ud');
    }
    if ('rendimiento' in b && /^\s*=/.test(String(b.rendimiento ?? ''))) b.formula = String(b.rendimiento).trim();   // «=altura/sep» escrito en la cantidad
    else if ('rendimiento' in b) {
      poner('rendimiento', Math.max(0, num(b.rendimiento) ?? 1)); if (!('rend_auto' in b)) poner('rend_auto', null);
      // un número a mano manda sobre la fórmula; se guarda para poder volver a ella
      if (l.formula && !('formula' in b)) { poner('formula', null); poner('formula_prev', l.formula); }
    }
    if ('formula' in b) {
      const f = String(b.formula ?? '').trim().replace(/^=\s*/, '');
      if (f) { try { evaluar(f, new Proxy({}, { has: () => true, get: () => 1 })); } catch (e) { throw fallo(400, `Fórmula: ${e.message}`); } }
      poner('formula', f ? f.slice(0, 200) : null); if (f) { poner('formula_prev', null); poner('rend_auto', null); }
    }
    if ('param_valores' in b && b.param_valores && typeof b.param_valores === 'object') {
      const pv = { ...(l.param_valores || {}) };
      for (const [k, v] of Object.entries(b.param_valores)) { const c = claveParam(k); const n = num(v); if (!c) continue; if (n == null) delete pv[c]; else pv[c] = n; }
      poner('param_valores', Object.keys(pv).length ? JSON.stringify(pv) : null);
    }
    if ('parametros' in b && l.tipo === 'compuesto' && l.abierto) poner('parametros', JSON.stringify(limpiarParams(b.parametros)));
    if ('rend_auto' in b) poner('rend_auto', ['superficie', 'peso'].includes(b.rend_auto) ? b.rend_auto : null);
    if ('pieza' in b) poner('pieza', texto(b.pieza, 40));
    if ('merma' in b) { const m = num(b.merma); poner('merma', m == null ? null : Math.max(0, Math.min(1, m))); }
    if ('precio' in b) {
      // escrito en otra unidad (€/kg en un tubo que va por ml): se pasa a la de la línea con las equivalencias del material
      const up = U.unidad(b.unidad_precio); const ul = U.unidad(b.unidad || l.unidad);
      const cat = num(b.catalogo_id) || l.catalogo_id;
      if (num(b.precio) != null && up && up !== ul && cat) {
        const x = await U.aLinea(cat, ul, num(b.precio), up);
        poner('precio', x.precio); poner('precio_cot', x.precio_cotizado); poner('unidad_cot', x.unidad_cotizada);
      } else { poner('precio', num(b.precio)); poner('precio_cot', null); poner('unidad_cot', null); }
    }
    if ('orden' in b) poner('orden', Math.max(0, Math.round(num(b.orden) ?? 0)));
    if ('compuesto_ref_id' in b && l.tipo === 'compuesto' && !l.abierto && num(b.compuesto_ref_id)) {
      const { rows: [x] } = await query('SELECT id, resumen, unidad FROM p2_compuestos WHERE id = $1', [num(b.compuesto_ref_id)]);
      if (!x) throw fallo(400, 'Ese compuesto no está en el banco');
      if (l.compuesto_id && x.id === l.compuesto_id) throw fallo(400, 'Un compuesto no puede llevarse dentro a sí mismo');
      poner('compuesto_ref_id', x.id);
      // lo que se calculó al importar («· 0,78 m² por ml…») se conserva; el nombre pasa a ser el del nuevo
      const cola = String(l.resumen || '').includes(' · ') ? String(l.resumen).slice(String(l.resumen).indexOf(' · ')) : '';
      if (!('resumen' in b)) poner('resumen', `${x.resumen}${cola}`);
    }
    if ('capacidad_id' in b) {
      const k = num(b.capacidad_id);
      if (k) { const { rows: [x] } = await query('SELECT id FROM capacidades WHERE id = $1', [k]); if (!x) throw fallo(400, 'Esa capacidad no existe'); }
      poner('capacidad_id', k || null);
    }
    if ('tarifa_id' in b && num(b.tarifa_id) && (l.tipo === 'mano_obra' || l.tipo === 'maquinaria')) {
      const { rows: [t] } = await query('SELECT id, nombre, unidad FROM tarifa WHERE id = $1', [num(b.tarifa_id)]);
      if (!t) throw fallo(400, 'Esa categoría no está en la tarifa');
      poner('tarifa_id', t.id); if (!('resumen' in b)) poner('resumen', t.nombre);
    }
    if ('catalogo_id' in b && num(b.catalogo_id)) {
      const { rows: [c] } = await query('SELECT id, nombre FROM catalogo WHERE id = $1', [num(b.catalogo_id)]);
      if (!c) throw fallo(400, 'Ese material no está en la lista');
      poner('catalogo_id', c.id);
      // «Tubo 40×40×2 S235 · montantes» → «Tubo 50×50×2 S235 · montantes»: la nota de la pieza se queda
      const cola = String(l.resumen || '').includes(' · ') ? String(l.resumen).slice(String(l.resumen).indexOf(' · ')) : '';
      if (!('resumen' in b)) poner('resumen', `${c.nombre}${cola}`);
      /* La unidad va con el material: al cambiar un tubo (ml) por una chapa (m²), la línea no puede seguir en ml,
         porque la chapa no tiene equivalencia a ml y se queda sin precio. Si la unidad de la línea no existe en el
         material nuevo, pasa a la base del material (la cantidad la ha puesto quien cambia, en esa unidad). */
      if (!('unidad' in b)) {
        const m = await U.deCatalogo(c.id).catch(() => null);
        const ul = U.unidad(l.unidad);
        if (m?.base && ul && !m.factores?.[ul]) poner('unidad', m.base);
      }
      // el precio a mano era del material anterior
      if (c.id !== l.catalogo_id && !('precio' in b) && l.precio != null) { poner('precio', null); poner('precio_cot', null); poner('unidad_cot', null); b.precio = null; }
    }
    // abrir un compuesto cerrado: se copian sus líneas dentro y deja de estar ligado al banco
    if (b.abierto === true && !l.abierto && l.compuesto_ref_id) {
      await copiarLineas(l.compuesto_ref_id, { partidaId: l.partida_id, padreId: l.id });
      const { rows: [cr] } = await query('SELECT parametros FROM p2_compuestos WHERE id = $1', [l.compuesto_ref_id]);
      if (cr?.parametros) poner('parametros', JSON.stringify(limpiarParams(cr.parametros)));
      poner('abierto', true); poner('compuesto_ref_id', null);
      if (!('precio' in b)) poner('precio', null);   // abierto, su precio es el de sus líneas
    }
    if (sets.length) await query(`UPDATE p2_lineas SET ${sets.join(', ')} WHERE id = $1`, vals);
    if ('precio' in b) await precioALista(l.id).catch((e) => console.warn('precio a la lista:', e.message));
    if (paL) {
      const det = Object.entries(b).filter(([k]) => k !== 'orden').map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(' · ');
      if (det) await anotar(req, paL.presupuesto_id, paL.id, 'línea cambiada', `${String(l.resumen).slice(0, 80)} → ${det}`);
    }
    res.json(await dondeVive(l));
  }));
  /* --- «Pasar a…»: la misma partida (o compuesto) en otro material ---
     Cada pieza se cambia por la de la misma forma y medida en el material de destino («Tubo cuadrado 40×40×2
     S235» → «… INOX 304 satinado»), conservando su cantidad. Cambian con ella el consumible de soldadura (hilo
     MAG ↔ varilla TIG), la capacidad de la mano de obra (MIG/MAG ↔ TIG) y el acabado (el 304 se imprima y se
     pinta, el 316 se pule, el inox no se galvaniza). Lo que no tiene equivalente se queda como estaba y se dice.
     Primero se pide con `previo: true` y se enseña; luego se aplica. */
  const DESTINOS = {
    s235: { nombre: 'acero S235 (negro)', clase: 's235' },
    galvanizado: { nombre: 'acero galvanizado', clase: 'galv' },
    inox304: { nombre: 'inox 304', clase: 'i304' },
    inox316: { nombre: 'inox 316', clase: 'i316', pulido: true },
    // el 316 también se pinta (lacado marino): mismo material, acabado de imprimación + pintura en vez de pulido
    inox316p: { nombre: 'inox 316 pintado', clase: 'i316' },
  };
  const claseDe = (n) => {
    const x = String(n || '').toLowerCase();
    if (/(inox|aisi)\s*316/.test(x)) return 'i316';
    if (/(inox|aisi)\s*304|\binox\b/.test(x)) return 'i304';
    if (/galvaniz/.test(x)) return 'galv';
    if (/corten/.test(x)) return 'corten';
    if (/\bs2[37]5|\bs355/.test(x)) return 's235';
    return null;
  };
  /* El nombre y el texto para el cliente dicen el material («Barandilla de acero galvanizado…»). Al cambiar las
     piezas de material, se cambia también ahí la expresión del material, y solo esa: el resto del texto es de
     quien lo escribió. */
  // el material de verdad de una partida: el de la mayoría de sus piezas (por peso si se sabe)
  async function claseDePiezas(lineas) {
    const peso = {};
    for (const l of lineas) {
      if (l.tipo !== 'material' || !l.catalogo_id) continue;
      const cl = claseDe(l.resumen); if (!cl || cl === 'corten') continue;
      const kg = Number(l.rendimiento) * ((await kgPorUnidad(l.catalogo_id, l.unidad, { kg: new Map() }).catch(() => null)) || 0);
      peso[cl] = (peso[cl] || 0) + (kg || 0.001);
    }
    const orden = Object.entries(peso).sort((a, b) => b[1] - a[1]);
    return orden[0]?.[0] || null;
  }
  async function corregirTextosPartida(id, clase, pulido = clase === 'i316') {
    if (!clase) return [];
    const cambios = [];
    const { rows: [pa] } = await query('SELECT resumen, texto FROM p2_partidas WHERE id = $1', [id]);
    const r2_ = cambiarMaterialTexto(pa.resumen, clase, pulido); const t2 = cambiarMaterialTexto(pa.texto, clase, pulido);
    if (r2_ !== pa.resumen || t2 !== pa.texto) {
      await query('UPDATE p2_partidas SET resumen = $2, texto = $3 WHERE id = $1', [id, r2_, t2]);
      if (r2_ !== pa.resumen) cambios.push({ campo: 'nombre', antes: pa.resumen, despues: r2_ });
      if (t2 !== pa.texto) cambios.push({ campo: 'texto para el cliente', antes: pa.texto, despues: t2 });
    }
    // los compuestos abiertos de la partida llevan nombre propio («Barandilla de acero galvanizado en…»)
    const { rows: cs } = await query(`SELECT id, resumen FROM p2_lineas WHERE partida_id = $1 AND tipo = 'compuesto' AND abierto`, [id]);
    for (const c of cs) {
      const n = cambiarMaterialTexto(c.resumen, clase, pulido);
      if (n !== c.resumen) { await query('UPDATE p2_lineas SET resumen = $2 WHERE id = $1', [c.id, n]); cambios.push({ campo: 'compuesto', antes: c.resumen, despues: n }); }
    }
    return cambios;
  }
  async function corregirTextosCompuesto(id, clase, pulido = clase === 'i316') {
    if (!clase) return [];
    const { rows: [c] } = await query('SELECT resumen, texto FROM p2_compuestos WHERE id = $1', [id]);
    if (!c) return [];
    const r2_ = cambiarMaterialTexto(c.resumen, clase, pulido); const t2 = cambiarMaterialTexto(c.texto, clase, pulido);
    if (r2_ === c.resumen && t2 === c.texto) return [];
    await query('UPDATE p2_compuestos SET resumen = $2, texto = $3 WHERE id = $1', [id, r2_, t2]);
    return [{ campo: 'nombre', antes: c.resumen, despues: r2_ }];
  }
  // «Corregir el texto»: cuando el nombre dice un material y las piezas son de otro (cambiadas a mano con ⇄)
  app.post('/api/p2/partidas/:id/texto-material', ver, asyncH(async (req, res) => {
    const pa = await dePartida(Number(req.params.id));
    const ls = (await query('SELECT * FROM p2_lineas WHERE partida_id = $1', [pa.id])).rows;
    const cambios = await corregirTextosPartida(pa.id, await claseDePiezas(ls));
    await tocar(pa.presupuesto_id);
    res.json({ cambios, presupuesto: await cargar(pa.presupuesto_id) });
  }));
  const formaDe = (n) => String(n || '').toLowerCase()
    .replace(/\b(inox|aisi)\s*3\d\dl?\b/g, ' ').replace(/\binox\b/g, ' ').replace(/\bs(235|275|355)\w*/g, ' ')
    .replace(/galvanizad[oa]s?/g, ' ').replace(/\b(satinado|pulido brillo|pulido|2b|decapado|acero|corten)\b/g, ' ')
    .replace(/\s+/g, ' ').trim();
  async function planPasarA(lineas, destino) {
    const D = DESTINOS[destino]; if (!D) throw fallo(400, 'Destino desconocido');
    const { rows: cat } = await query(`SELECT id, nombre, familia FROM catalogo WHERE tipo = 'material' AND activo`);
    const porForma = new Map();
    for (const c of cat) { const k = formaDe(c.nombre); if (!porForma.has(k)) porForma.set(k, []); porForma.get(k).push(c); }
    const equivalente = (nombre) => {
      const pref = (c) => (/satinado/i.test(c.nombre) ? 0 : /pulido/i.test(c.nombre) ? 2 : 1) + (/s275/i.test(c.nombre) ? 0.5 : 0);
      const de = (cl) => (porForma.get(formaDe(nombre)) || []).filter((c) => claseDe(c.nombre) === cl).sort((a, b) => pref(a) - pref(b))[0] || null;
      const e = de(D.clase); if (e) return { art: e };
      // un inox que no existe en esa calidad (la pletina 100×8 no se vende en 316L): el otro inox, avisando
      const otro = { i316: 'i304', i304: 'i316' }[D.clase];
      const o = otro ? de(otro) : null;
      return o ? { art: o, aviso: `no hay en ${D.nombre}: puesto en ${otro === 'i304' ? 'inox 304' : 'inox 316'}` } : null;
    };
    const inox = D.clase.startsWith('i');
    const pintaInox = inox && !D.pulido;   // inox 304 o 316 pintado: imprimación de inox + pintura
    const buscar = async (re) => cat.find((c) => re.test(c.nombre)) || null;
    const hiloMag = await buscar(/^Hilo de soldadura SG2 \(ER70S-6\) Ø0,8 bobina 15 kg/);
    const tig316 = await buscar(/^Varilla TIG INOX 316L Ø2,4$/);
    const { rows: caps } = await query('SELECT id, nombre FROM capacidades');
    const capTig = caps.find((c) => /soldadura tig/i.test(c.nombre)); const capMig = caps.find((c) => /soldadura mig/i.test(c.nombre));
    const { rows: acb } = await query(`SELECT id, codigo, resumen FROM p2_compuestos WHERE codigo LIKE 'ACB-%'`);
    const A = (cod) => acb.find((x) => x.codigo === cod) || null;
    const plan = { cambios: [], quitar: [], anadir: [], sin_equivalente: [], abrir: [] };
    let tienePulido = false; let algunAcabadoSup = null;
    for (const l of lineas) {
      if (l.tipo === 'compuesto' && !l.abierto && l.compuesto_ref_id) {
        const ref = acb.find((x) => x.id === l.compuesto_ref_id);
        if (!ref) { plan.abrir.push({ id: l.id, resumen: l.resumen }); continue; }
        if (l.rend_auto === 'superficie') algunAcabadoSup = l;
        const c = ref.codigo;
        if (c === 'ACB-PULIDO-316') tienePulido = true;
        if (destino === 'inox316' && (/^ACB-(IMP|PINT)-/.test(c) || c === 'ACB-GALV')) plan.quitar.push({ id: l.id, resumen: l.resumen, motivo: 'el 316 va pulido, sin pintar ni galvanizar' });
        else if (inox && c === 'ACB-GALV') plan.quitar.push({ id: l.id, resumen: l.resumen, motivo: 'el inox no se galvaniza' });
        else if (pintaInox && c === 'ACB-IMP-GALV' && A('ACB-IMP-INOX')) plan.cambios.push({ id: l.id, de: l.resumen, compuesto_ref_id: A('ACB-IMP-INOX').id, a: A('ACB-IMP-INOX').resumen });
        else if (!inox && c === 'ACB-IMP-INOX' && A('ACB-IMP-GALV')) plan.cambios.push({ id: l.id, de: l.resumen, compuesto_ref_id: A('ACB-IMP-GALV').id, a: A('ACB-IMP-GALV').resumen });
        else if (!inox && c === 'ACB-PULIDO-316') plan.quitar.push({ id: l.id, resumen: l.resumen, motivo: 'el acero no se pule: ponle su acabado' });
        else if (pintaInox && c === 'ACB-PULIDO-316' && A('ACB-IMP-INOX')) plan.cambios.push({ id: l.id, de: l.resumen, compuesto_ref_id: A('ACB-IMP-INOX').id, a: A('ACB-IMP-INOX').resumen });
        continue;
      }
      const capGf = caps.find((c) => /galvanizado en fr/i.test(c.nombre));
      if (l.tipo === 'mano_obra' && inox && capGf && l.capacidad_id === capGf.id) { plan.quitar.push({ id: l.id, resumen: l.resumen, motivo: 'en inox no hay retoque de galvanizado' }); continue; }
      if (l.tipo === 'mano_obra' && l.capacidad_id && capTig && capMig) {
        if (inox && l.capacidad_id === capMig.id) plan.cambios.push({ id: l.id, de: 'Soldadura MIG/MAG', capacidad_id: capTig.id, a: capTig.nombre });
        if (!inox && l.capacidad_id === capTig.id) plan.cambios.push({ id: l.id, de: 'Soldadura TIG', capacidad_id: capMig.id, a: capMig.nombre });
        continue;
      }
      if (l.tipo !== 'material' || !l.catalogo_id) continue;
      const art = cat.find((c) => c.id === l.catalogo_id); if (!art) continue;
      if (/^Hilo de soldadura SG2/.test(art.nombre) && inox && tig316) { plan.cambios.push({ id: l.id, de: art.nombre, catalogo_id: tig316.id, a: tig316.nombre }); continue; }
      if (/^Varilla TIG INOX/.test(art.nombre) && !inox && hiloMag) { plan.cambios.push({ id: l.id, de: art.nombre, catalogo_id: hiloMag.id, a: hiloMag.nombre }); continue; }
      // el retoque de galvanizado en frío es del acero galvanizado: en inox sobra, en el resto se queda
      if (/galvanizado en fr[ií]o/i.test(art.nombre)) { if (inox) plan.quitar.push({ id: l.id, resumen: art.nombre, motivo: 'el inox no se retoca con galvanizado en frío' }); continue; }
      const cl = claseDe(art.nombre);
      if (!cl || cl === D.clase) continue;          // no es de un material que se cambie, o ya está en el destino
      const eq = equivalente(art.nombre);
      if (eq) plan.cambios.push({ id: l.id, de: art.nombre, catalogo_id: eq.art.id, a: eq.art.nombre, aviso: eq.aviso || null });
      else plan.sin_equivalente.push({ id: l.id, resumen: art.nombre });
    }
    // el 316 pulido: si no lo lleva, se añade (por superficie, de sus piezas)
    if (destino === 'inox316' && !tienePulido && A('ACB-PULIDO-316')) plan.anadir.push({ compuesto_ref_id: A('ACB-PULIDO-316').id, resumen: A('ACB-PULIDO-316').resumen, rend_auto: 'superficie' });
    if (pintaInox && !algunAcabadoSup && A('ACB-IMP-INOX')) plan.anadir.push({ compuesto_ref_id: A('ACB-IMP-INOX').id, resumen: A('ACB-IMP-INOX').resumen, rend_auto: 'superficie' });
    return { destino: D.nombre, ...plan };
  }
  async function aplicarPlan(plan, donde) {
    for (const c of plan.cambios) {
      const { rows: [l] } = await query('SELECT resumen FROM p2_lineas WHERE id = $1', [c.id]);
      // se conserva lo que la línea decía detrás del nombre («· pasamanos», «· barrotes c/10 cm»)
      const cola = l && String(l.resumen).includes(' · ') ? String(l.resumen).slice(String(l.resumen).indexOf(' · ')) : '';
      if (c.catalogo_id) await query('UPDATE p2_lineas SET catalogo_id = $2, resumen = $3, precio = NULL, precio_cot = NULL, unidad_cot = NULL WHERE id = $1', [c.id, c.catalogo_id, `${c.a}${cola}`]);
      if (c.compuesto_ref_id) await query('UPDATE p2_lineas SET compuesto_ref_id = $2, resumen = $3 WHERE id = $1', [c.id, c.compuesto_ref_id, `${c.a}${cola}`]);
      if (c.capacidad_id) await query('UPDATE p2_lineas SET capacidad_id = $2 WHERE id = $1', [c.id, c.capacidad_id]);
      if (c.catalogo_id) await query('DELETE FROM precios WHERE p2_linea_id = $1', [c.id]).catch(() => {});
    }
    for (const q of plan.quitar) { await query('DELETE FROM precios WHERE p2_linea_id = $1', [q.id]).catch(() => {}); await query('DELETE FROM p2_lineas WHERE id = $1', [q.id]); }
    for (const a of plan.anadir) {
      const { rows: [{ n }] } = await query(`SELECT COALESCE(max(orden), 0) + 1 AS n FROM p2_lineas WHERE ${donde.col} = $1 AND padre_id IS NOT DISTINCT FROM $2`, [donde.id, donde.padre || null]);
      await query(`INSERT INTO p2_lineas (${donde.col}, padre_id, tipo, compuesto_ref_id, resumen, unidad, rendimiento, orden, rend_auto, pieza)
                   VALUES ($1,$2,'compuesto',$3,$4,'m2',1,$5,$6,'Acabado')`, [donde.id, donde.padre || null, a.compuesto_ref_id, a.resumen, n, a.rend_auto]);
    }
  }
  /* En una partida se cambian sus líneas y las de dentro de sus compuestos abiertos. Los compuestos cerrados
     (ligados al banco) que no son un acabado se abren antes: si no, su material no se podría tocar. */
  app.post('/api/p2/partidas/:id/pasar-a', ver, asyncH(async (req, res) => {
    const id = Number(req.params.id); const destino = String(req.body?.destino || '');
    const leer = async () => (await query('SELECT * FROM p2_lineas WHERE partida_id = $1 ORDER BY orden, id', [id])).rows;
    let ls = await leer();
    const previo = await planPasarA(ls, destino);
    if (req.body?.previo) {
      // lo que cambiaría dentro de los compuestos cerrados, que se abrirán al aplicarlo
      for (const a of previo.abrir) {
        const { rows: [l] } = await query('SELECT compuesto_ref_id FROM p2_lineas WHERE id = $1', [a.id]);
        const dentro = (await query('SELECT * FROM p2_lineas WHERE compuesto_id = $1 ORDER BY orden, id', [l.compuesto_ref_id])).rows;
        const p2 = await planPasarA(dentro, destino);
        for (const k of ['cambios', 'quitar', 'anadir', 'sin_equivalente']) previo[k].push(...p2[k]);
      }
      // el acabado nuevo se añade donde están las piezas: si todo está dentro de un compuesto, ahí, una vez
      const vistos = new Set(); previo.anadir = previo.anadir.filter((a) => !vistos.has(a.compuesto_ref_id) && vistos.add(a.compuesto_ref_id));
      return res.json(previo);
    }
    for (const a of previo.abrir) {
      const { rows: [l] } = await query('SELECT * FROM p2_lineas WHERE id = $1', [a.id]);
      if (l?.compuesto_ref_id) {
        await copiarLineas(l.compuesto_ref_id, { partidaId: id, padreId: l.id });
        await query(`UPDATE p2_lineas SET abierto = TRUE, compuesto_ref_id = NULL,
                       parametros = (SELECT parametros FROM p2_compuestos WHERE id = $2) WHERE id = $1`, [l.id, l.compuesto_ref_id]);
      }
    }
    ls = await leer();
    // por grupos: lo de arriba de todo, y lo de dentro de cada compuesto abierto, cada uno con su acabado
    const grupos = new Map();
    for (const l of ls) { const k = l.padre_id || 0; if (!grupos.has(k)) grupos.set(k, []); grupos.get(k).push(l); }
    const hecho = { cambios: [], quitar: [], anadir: [], sin_equivalente: [], abiertos: previo.abrir.length };
    for (const [padre, lista] of grupos) {
      const plan = await planPasarA(lista, destino);
      // solo se añade acabado en los grupos que tienen piezas de verdad
      if (!lista.some((l) => l.tipo === 'material' && l.catalogo_id)) plan.anadir = [];
      await aplicarPlan(plan, { col: 'partida_id', id, padre: padre || null });
      for (const k of ['cambios', 'quitar', 'anadir', 'sin_equivalente']) hecho[k].push(...plan[k]);
    }
    const { rows: [r] } = await query('SELECT c.presupuesto_id FROM p2_partidas pa JOIN p2_capitulos c ON c.id = pa.capitulo_id WHERE pa.id = $1', [id]);
    await tocar(r.presupuesto_id);
    // en el nombre y el texto para el cliente cambia solo la expresión del material; se dice qué ha cambiado
    const textos = await corregirTextosPartida(id, DESTINOS[destino]?.clase, !!DESTINOS[destino]?.pulido);
    await anotar(req, r.presupuesto_id, id, `pasada a ${DESTINOS[destino]?.nombre || destino}`, `${hecho.cambios.length} piezas cambiadas`);
    res.json({ hecho, textos, presupuesto: await cargar(r.presupuesto_id) });
  }));
  // En un compuesto del banco: para sacar una variante, duplícalo primero y pásalo después
  app.post('/api/p2/banco/:id/pasar-a', ver, asyncH(async (req, res) => {
    const id = Number(req.params.id); const destino = String(req.body?.destino || '');
    const ls = (await query('SELECT * FROM p2_lineas WHERE compuesto_id = $1 ORDER BY orden, id', [id])).rows;
    const plan = await planPasarA(ls, destino);
    if (req.body?.previo) return res.json(plan);
    plan.abrir = [];
    await aplicarPlan(plan, { col: 'compuesto_id', id, padre: null });
    const textos = await corregirTextosCompuesto(id, DESTINOS[destino]?.clase, !!DESTINOS[destino]?.pulido);
    res.json({ hecho: plan, textos, compuesto: await cargarCompuesto(id) });
  }));

  app.delete('/api/p2/lineas/:id', ver, asyncH(async (req, res) => {
    const { rows: [l] } = await query('SELECT * FROM p2_lineas WHERE id = $1', [req.params.id]);
    if (!l) throw fallo(404, 'No encontrada');
    const paL = await deLinea(l);
    if (!paL) await iaEnBanco(req, l.compuesto_id);
    if (paL) await anotar(req, paL.presupuesto_id, paL.id, 'línea quitada', l.resumen);
    const t = `Línea «${l.resumen || ''}» quitada`;
    const d = await require('./papelera').capturar('p2_lineas', l.id, { titulo: t, url: paL ? `/presupuestos2.html?p=${paL.presupuesto_id}` : null, permiso: 'presupuestos', usuario: req.usuario });
    await query('DELETE FROM precios WHERE p2_linea_id = $1', [l.id]).catch(() => {});
    await query('DELETE FROM p2_lineas WHERE id = $1', [l.id]);
    res.json({ ...(await dondeVive(l)), _deshacer: require('./papelera').aviso(d, t) });
  }));
  // devuelve el presupuesto o el compuesto al que pertenece la línea, ya recalculado
  async function dondeVive(l) {
    if (l.partida_id) {
      const { rows: [r] } = await query('SELECT c.presupuesto_id FROM p2_partidas pa JOIN p2_capitulos c ON c.id = pa.capitulo_id WHERE pa.id = $1', [l.partida_id]);
      if (r) { await tocar(r.presupuesto_id); return cargar(r.presupuesto_id); }
    }
    if (l.compuesto_id) return cargarCompuesto(l.compuesto_id);
    return { ok: true };
  }

  /* --- banco de compuestos --- */
  app.get('/api/p2/banco', ver, asyncH(async (req, res) => {
    const { rows } = await query('SELECT * FROM p2_compuestos ORDER BY familia NULLS LAST, codigo NULLS LAST, resumen');
    const ctx = await contexto();
    const out = [];
    for (const c of rows) { const x = await precioCompuesto(c.id, ctx); out.push({ ...c, precio: x.precio, kg: x.kg, lineas: x.lineas.length, sin_precio: x.sin_precio }); }
    res.json(out);
  }));
  app.get('/api/p2/banco/:id', ver, asyncH(async (req, res) => {
    const c = await cargarCompuesto(Number(req.params.id));
    if (!c) throw fallo(404, 'No encontrado'); res.json(c);
  }));
  app.post('/api/p2/banco', ver, asyncH(async (req, res) => {
    const b = req.body || {};
    const resumen = texto(b.resumen, 300); if (!resumen) throw fallo(400, 'Ponle un nombre');
    const { rows: [c] } = await query('INSERT INTO p2_compuestos (codigo, resumen, texto, unidad, notas, familia) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id',
      [texto(b.codigo, 30), resumen, texto(b.texto, 8000), texto(b.unidad, 12) || 'ud', texto(b.notas, 2000), texto(b.familia, 60)]);
    // nace de una partida ya compuesta: se copia su descomposición
    if (num(b.desde_partida_id)) {
      const { rows } = await query('SELECT * FROM p2_lineas WHERE partida_id = $1 AND padre_id IS NULL ORDER BY orden, id', [num(b.desde_partida_id)]);
      for (const l of rows) {
        const { rows: [n] } = await query(`INSERT INTO p2_lineas (compuesto_id, tipo, catalogo_id, tarifa_id, compuesto_ref_id, resumen, unidad, rendimiento, precio, abierto, orden, capacidad_id, pieza, merma, rend_auto, sup_m2, peso_kg, formula, formula_prev, parametros, param_valores)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21) RETURNING id`,
        [c.id, l.tipo, l.catalogo_id, l.tarifa_id, l.compuesto_ref_id, l.resumen, l.unidad, l.rendimiento, l.precio, l.abierto, l.orden, l.capacidad_id, l.pieza, l.merma, l.rend_auto, l.sup_m2, l.peso_kg, l.formula, l.formula_prev, js(l.parametros), js(l.param_valores)]);
        if (l.abierto) await copiarHijos(l.id, n.id, null);
      }
    }
    res.status(201).json(await cargarCompuesto(c.id));
  }));
  app.put('/api/p2/banco/:id', ver, asyncH(async (req, res) => {
    await iaEnBanco(req, Number(req.params.id));
    const b = { ...(req.body || {}) }; const sets = []; const vals = [Number(req.params.id)];
    if (req.ia) { delete b.codigo; delete b.activo; }   // el código y si está activa, solo una persona
    const poner = (k, v) => { vals.push(v); sets.push(`${k} = $${vals.length}`); };
    if ('codigo' in b) poner('codigo', texto(b.codigo, 30));
    if ('resumen' in b) poner('resumen', texto(b.resumen, 300) || 'Compuesto');
    if ('texto' in b) poner('texto', texto(b.texto, 8000));
    if ('unidad' in b) poner('unidad', texto(b.unidad, 12) || 'ud');
    if ('notas' in b) poner('notas', texto(b.notas, 2000));
    if ('familia' in b) poner('familia', texto(b.familia, 60));
    if ('activo' in b) poner('activo', !!b.activo);
    if ('parametros' in b) poner('parametros', JSON.stringify(limpiarParams(b.parametros)));
    if (sets.length) await query(`UPDATE p2_compuestos SET ${sets.join(', ')}, actualizado = now() WHERE id = $1`, vals);
    res.json(await cargarCompuesto(Number(req.params.id)));
  }));
  app.post('/api/p2/banco/:id/lineas', ver, asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const { rows: [c] } = await query('SELECT id FROM p2_compuestos WHERE id = $1', [id]);
    if (!c) throw fallo(404, 'No encontrado');
    await iaEnBanco(req, id);
    await nuevaLinea(req.body || {}, { compuestoId: id });
    res.status(201).json(await cargarCompuesto(id));
  }));
  app.post('/api/p2/banco/:id/duplicar', ver, asyncH(async (req, res) => {
    const { rows: [c] } = await query('SELECT * FROM p2_compuestos WHERE id = $1', [req.params.id]);
    if (!c) throw fallo(404, 'No encontrado');
    const cod = c.codigo ? `${c.codigo}-2`.slice(0, 30) : null;
    const { rows: [n] } = await query('INSERT INTO p2_compuestos (codigo, resumen, texto, unidad, notas, familia, parametros) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id',
      [cod, `${c.resumen} (copia)`.slice(0, 300), c.texto, c.unidad, c.notas, c.familia, js(c.parametros)]);
    const { rows: ls } = await query('SELECT * FROM p2_lineas WHERE compuesto_id = $1 ORDER BY orden, id', [c.id]);
    for (const l of ls) {
      const { rows: [nl] } = await query(`INSERT INTO p2_lineas (compuesto_id, tipo, catalogo_id, tarifa_id, compuesto_ref_id, resumen, unidad, rendimiento, precio, abierto, orden, capacidad_id, pieza, merma, rend_auto, sup_m2, peso_kg, formula, formula_prev, parametros, param_valores)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21) RETURNING id`,
      [n.id, l.tipo, l.catalogo_id, l.tarifa_id, l.compuesto_ref_id, l.resumen, l.unidad, l.rendimiento, l.precio, l.abierto, l.orden, l.capacidad_id, l.pieza, l.merma, l.rend_auto, l.sup_m2, l.peso_kg, l.formula, l.formula_prev, js(l.parametros), js(l.param_valores)]);
      if (l.abierto) await copiarHijos(l.id, nl.id, null);
    }
    res.status(201).json(await cargarCompuesto(n.id));
  }));
  app.delete('/api/p2/banco/:id', ver, asyncH(async (req, res) => {
    const { rows: [u] } = await query('SELECT count(*)::int AS n FROM p2_lineas WHERE compuesto_ref_id = $1', [req.params.id]);
    if (u.n) throw fallo(409, `Este compuesto se está usando en ${u.n} línea(s): quítalo de ahí primero`);
    const { rows: [del] } = await query('DELETE FROM p2_compuestos WHERE id = $1 RETURNING codigo, estado', [req.params.id]);
    // un borrador del Proyectista descartado: si era el último que faltaba, Despiece compone lo que esperaba
    if (del?.estado === 'borrador') await require('./agentes-p2').alAprobarPlantilla(req.usuario, del.codigo).catch((e) => console.error('Esperas:', e.message));
    res.json({ ok: true });
  }));

  /* --- plantillas: borradores de producto que se importan de un archivo --- */
  /* El contenido de las plantillas NO vive en el código: es la forma de componer de la casa y sus costes, y este
     repositorio es público. Se importa un .json que se guarda aparte, igual que se hace con las Skills.
     Aquí solo está el importador: resuelve cada material contra la lista y cada oficio contra la tarifa (por
     nombre, no por id, porque los ids no son los mismos en cada instalación) y deja marcado lo que no encuentra. */
  /* --- importar plantillas: primero se mira qué hay, luego se decide, luego se trae ---
     Un archivo de plantillas viene escrito con los nombres de quien lo hizo («Oficial 1ª soldador»,
     «AISI 316») y aquí las cosas se llaman de otra manera. En vez de tragárselo y dejar media
     descomposición en rojo, se enseña antes concepto por concepto a qué se va a enganchar cada uno, y se
     deja cambiarlo por el de la casa o dar de alta el que falte. */
  const clavePl = (tipo, buscar) => `${tipo}|${String(buscar).trim()}`;

  function buscarOficio(oficios, q) {
    const n = String(q || '').toLowerCase().trim();
    if (!n) return null;
    return oficios.find((x) => x.nombre.toLowerCase() === n)
      || oficios.find((x) => x.nombre.toLowerCase().includes(n))
      || oficios.find((x) => n.includes(x.nombre.toLowerCase())) || null;
  }

  /* Qué capacidad pide una línea de mano de obra de una plantilla. Sale de cómo la llama el archivo, de lo
     que dice su nota y del producto, con reglas que se pueden leer y discutir:
       · soldar  → TIG si el producto es de inox o aluminio o la nota lo dice; si no, MIG/MAG
       · montar  → según la familia del compuesto (barandillas y escaleras / estructura / cerramientos)
       · pintar  → pistola aerográfica; preparación de superficie si solo habla de lijar o desengrasar
     Es una propuesta: en la pantalla de importar se ve qué sale y se puede cambiar. */
  function capacidadAuto(caps, buscar, nota, pl) {
    const k = (re) => caps.find((c) => re.test(c.nombre))?.id || null;
    const quien = String(buscar || '').toLowerCase();
    const dice = `${quien} ${String(nota || '').toLowerCase()}`;
    const producto = `${pl?.resumen || ''} ${pl?.codigo || ''}`.toLowerCase();
    const soldar = () => (/\btig\b|inox|aisi|alumin/.test(`${dice} ${producto}`) ? k(/soldadura tig/i) : k(/soldadura mig/i));
    // en taller, quien suelda es soldador aunque también corte y arme
    if (/taller/.test(dice) && /sold/.test(dice)) return soldar();
    if (/pint|imprim|esmalte|lacad|pistola/.test(dice)) return k(/pistola aerogr/i) || k(/pintura/i);
    if (/lij|matiz|desengras|chorre|prepara/.test(dice)) return k(/preparaci[oó]n de superficie/i);
    // en obra manda el montaje, aunque se remate soldando
    if (/mont|obra|replant|anclaj|coloca|nivela|atornill|elevaci/.test(dice)) {
      const f = String(pl?.familia || '').toLowerCase();
      if (/cubierta|fachada|panel|chapa grecada/.test(producto)) return k(/montaje de cerramientos/i);
      if (/barandill|escaler/.test(f)) return k(/montaje de barandillas/i);
      if (/estructura|p[eé]rgola|cubierta/.test(f)) return k(/montaje de estructura/i);
      if (/puerta|port[oó]n|reja|cerramiento/.test(f)) return k(/montaje de cerramientos/i);
      return k(/montaje de estructura/i);
    }
    if (/sold/.test(dice)) return soldar();
    return null;
  }

  // la capacidad de una línea del archivo: la que nombre el propio archivo, y si no, la deducida
  function capacidadDe(caps, l, pl) {
    if (l?.capacidad) {
      const n = String(l.capacidad).toLowerCase().trim();
      const k = caps.find((c) => c.nombre.toLowerCase() === n) || caps.find((c) => c.nombre.toLowerCase().includes(n));
      if (k) return k.id;
    }
    return capacidadAuto(caps, l?.buscar, l?.nota, pl);
  }

  /* Superficie a pintar y peso a galvanizar que aporta una línea de material, NETOS: si el archivo dice la
     merma de la línea («merma»: 0.07) se descuenta, porque se pinta y se galvaniza la pieza, no los recortes.
     Solo cuentan los perfiles y las chapas (lo que tiene kg/ml o kg/m²): el hilo de soldadura también se
     compra por kilos, pero no se galvaniza. */
  async function superficiePeso(catalogoId, unidad, cantidad) {
    const eq = await U.deCatalogo(catalogoId).catch(() => null);
    if (!eq || !(eq.kg_ml || eq.kg_m2)) return { m2: 0, kg: 0 };
    const u = U.unidad(unidad); const q = Number(cantidad) || 0;
    if (u === 'kg') return { kg: q, m2: eq.kg_ml && eq.pint_m2_ml ? (q / eq.kg_ml) * eq.pint_m2_ml : eq.kg_m2 ? (q / eq.kg_m2) * 2 : 0 };
    if (u === 'ml' || u === 'm') return { kg: q * (eq.kg_ml || 0), m2: q * (eq.pint_m2_ml || 0) };
    if (u === 'm2') return { kg: q * (eq.kg_m2 || 0), m2: q * 2 };     // una chapa se pinta por las dos caras
    return { m2: 0, kg: 0 };
  }

  // Lee el archivo y devuelve, por cada concepto distinto, a qué se engancharía y qué alternativas hay.
  app.post('/api/p2/banco/plantillas/previo', ver, asyncH(async (req, res) => {
    const PLANTILLAS = Array.isArray(req.body?.plantillas) ? req.body.plantillas : null;
    if (!PLANTILLAS) throw fallo(400, 'Falta el archivo de plantillas (.json con { "plantillas": [...] })');
    if (PLANTILLAS.length > 100) throw fallo(400, 'Demasiadas plantillas en un archivo');
    const catalogo = require('./catalogo');
    const t = await tarifa.datos();
    const oficios = [...t.mano_obra, ...t.maquinaria].filter((x) => x.activo !== false);
    const { rows: caps } = await query('SELECT id, nombre, familia FROM capacidades ORDER BY familia, orden, lower(nombre)');
    const nomCap = new Map(caps.map((c) => [c.id, c.nombre]));
    const mapa = new Map();
    for (const pl of PLANTILLAS) {
      if (!Array.isArray(pl?.lineas)) continue;
      for (const l of pl.lineas) {
        if (!l?.buscar || !['material', 'mano_obra', 'maquinaria'].includes(l.tipo)) continue;
        const k = clavePl(l.tipo, l.buscar);
        if (!mapa.has(k)) mapa.set(k, { clave: k, tipo: l.tipo, buscar: String(l.buscar).trim(), unidad: texto(l.unidad, 12), usos: 0, donde: [], auto: {} });
        const c = mapa.get(k); c.usos++;
        if (c.donde.length < 4 && !c.donde.includes(pl.codigo)) c.donde.push(pl.codigo);
        if (l.tipo === 'mano_obra') {
          const id = capacidadDe(caps, l, pl);
          const n = id ? nomCap.get(id) : 'sin capacidad';
          c.auto[n] = (c.auto[n] || 0) + 1;
        }
      }
    }
    const conceptos = [];
    for (const c of mapa.values()) {
      if (c.tipo === 'material') {
        const r = await catalogo.buscarCatalogo(c.buscar, 'material', 5).catch(() => []);
        c.match = r[0] ? { id: r[0].id, nombre: r[0].nombre, unidad: r[0].unidad } : null;
        c.opciones = r.slice(0, 5).map((x) => ({ id: x.id, nombre: x.nombre, unidad: x.unidad }));
      } else {
        const o = buscarOficio(oficios, c.buscar);
        c.match = o ? { id: o.id, nombre: o.nombre, unidad: o.unidad || 'h' } : null;
        c.opciones = oficios.filter((x) => x.clase === c.tipo).map((x) => ({ id: x.id, nombre: x.nombre, unidad: x.unidad || 'h', coste: x.coste_efectivo ?? null }));
      }
      /* exacto = es el mismo concepto escrito igual salvo manías de teclado (la × y la x, los acentos,
         la Ø). Eso no hace falta mirarlo; lo demás sí. */
      const igual = (x) => String(x).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/[×x]/g, 'x').replace(/[ø]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
      c.exacto = !!c.match && igual(c.match.nombre) === igual(c.buscar);
      conceptos.push(c);
    }
    const codigos = PLANTILLAS.map((p) => texto(p?.codigo, 30)).filter(Boolean);
    const { rows: ya } = await query('SELECT codigo, resumen FROM p2_compuestos WHERE codigo = ANY($1)', [codigos]);
    for (const c of conceptos) {
      if (c.tipo !== 'mano_obra') { delete c.auto; continue; }
      // la mano de obra siempre se enseña: aunque la categoría coincida, falta decir qué tiene que saber hacer
      c.exacto = false;
      c.auto = Object.entries(c.auto).sort((a, b) => b[1] - a[1]).map(([nombre, n]) => ({ nombre, n }));
    }
    conceptos.sort((a, b) => (a.exacto === b.exacto ? (a.tipo === 'mano_obra') === (b.tipo === 'mano_obra') ? b.usos - a.usos : (a.tipo === 'mano_obra' ? -1 : 1) : (a.exacto ? 1 : -1)) || a.buscar.localeCompare(b.buscar, 'es'));
    // plantillas que se nombran dentro de otras y no están ni en el archivo ni en el banco
    const enArchivo = new Set(codigos);
    const refs = [...new Set(PLANTILLAS.flatMap((p) => (p?.lineas || []).filter((l) => l?.tipo === 'compuesto').map((l) => texto(l.buscar, 30))))].filter(Boolean);
    const { rows: enBanco } = refs.length ? await query('SELECT codigo FROM p2_compuestos WHERE codigo = ANY($1)', [refs]) : { rows: [] };
    const faltan = refs.filter((r) => !enArchivo.has(r) && !enBanco.some((b) => b.codigo === r));
    res.json({ conceptos, ya, total: PLANTILLAS.length, capacidades: caps, faltan_dentro: faltan });
  }));

  app.post('/api/p2/banco/plantillas', ver, asyncH(async (req, res) => {
    const PLANTILLAS = Array.isArray(req.body?.plantillas) ? req.body.plantillas : null;
    if (!PLANTILLAS) throw fallo(400, 'Falta el archivo de plantillas (.json con { "plantillas": [...] })');
    if (PLANTILLAS.length > 100) throw fallo(400, 'Demasiadas plantillas en un archivo');
    const catalogo = require('./catalogo');
    const t = await tarifa.datos();
    const oficios = [...t.mano_obra, ...t.maquinaria].filter((x) => x.activo !== false);
    /* `reemplazar`: un código que ya está en el banco se actualiza en vez de saltarse. Se conserva su id,
       así que los presupuestos que ya lo usan siguen apuntando al mismo compuesto y recogen la versión nueva. */
    /* Del Proyectista (o cualquier agente): todo entra en BORRADOR, como mucho 5 plantillas, sin dar de alta nada en la
       lista ni en la tarifa, y solo puede rehacer sus propios borradores, nunca una plantilla aprobada. */
    const deIA = !!req.ia;
    if (deIA && PLANTILLAS.length > 5) throw fallo(400, 'Como mucho 5 plantillas de una vez');
    const agenteIA = deIA ? agenteDe(req) : null;
    const reemplazar = deIA || !!req.body?.reemplazar;
    /* `mapa`: lo que decidió la persona en la pantalla de antes, por concepto del archivo.
       { "mano_obra|Oficial 1ª soldador": { tarifa_id } | { catalogo_id } | { crear: true } | { texto: true } } */
    const MAPA = (!deIA && req.body?.mapa && typeof req.body.mapa === 'object') ? req.body.mapa : {};
    const nuevos = [];   // lo que se ha dado de alta por el camino
    const { rows: caps } = await query('SELECT id, nombre FROM capacidades');
    const capIds = new Set(caps.map((c) => c.id));
    const creados = []; const actualizados = []; const saltados = []; const huecos = [];
    const llevaOtras = (pl) => (pl?.lineas || []).some((l) => l?.tipo === 'compuesto');
    const orden2 = [...PLANTILLAS.filter((p) => !llevaOtras(p)), ...PLANTILLAS.filter(llevaOtras)];
    for (const pl of orden2) {
      if (!pl?.codigo || !pl?.resumen || !Array.isArray(pl.lineas)) { huecos.push('Una plantilla del archivo no tiene código, resumen o líneas: saltada'); continue; }
      const { rows: [ya] } = await query('SELECT id, estado FROM p2_compuestos WHERE codigo = $1', [texto(pl.codigo, 30)]);
      if (ya && !reemplazar) { saltados.push(texto(pl.codigo, 30)); continue; }
      if (ya && deIA && ya.estado !== 'borrador') { saltados.push(texto(pl.codigo, 30)); huecos.push(`${pl.codigo}: ya está en el banco APROBADA y no se toca; usa otro código (${texto(pl.codigo, 26)}-B…)`); continue; }
      const defsPl = limpiarParams(pl.parametros);
      const varsPl = valoresParams(defsPl);
      const fuentes = Array.isArray(pl.fuentes) ? pl.fuentes.map((f) => texto(typeof f === 'string' ? f : f?.url || f?.titulo, 300)).filter(Boolean).slice(0, 20) : null;
      const campos = [texto(pl.resumen, 300), texto(pl.texto, 8000), texto(pl.unidad, 12) || 'ud', texto(pl.notas, 2000), texto(pl.familia, 60), defsPl.length ? JSON.stringify(defsPl) : null,
        deIA ? 'borrador' : 'aprobada', agenteIA, deIA ? texto(pl.nota_agente || req.body?.nota, 3000) : null, fuentes?.length ? JSON.stringify(fuentes) : null];
      // «rendimiento»: un número, «superficie»/«peso» (de las piezas) o «=fórmula» con los parámetros de la plantilla
      const formulaDe = (l) => { const f = l.formula || (/^\s*=/.test(String(l.rendimiento ?? '')) ? String(l.rendimiento) : null); return f ? String(f).trim().replace(/^=\s*/, '') : null; };
      const rendDe = (l) => { const f = formulaDe(l); if (!f) return num(l.rendimiento); try { return r4(evaluar(f, varsPl) * (1 + (num(l.merma) || 0))); } catch (e) { huecos.push(`${pl.codigo}: fórmula «${f}»: ${e.message}`); return null; } };
      let c;
      if (ya) {
        await query(`UPDATE p2_compuestos SET resumen = $2, texto = $3, unidad = $4, notas = $5, familia = $6, parametros = $7, estado = $8, agente = $9, agente_nota = $10, fuentes = $11,
                     aprobada_por = ${deIA ? 'NULL' : 'aprobada_por'}, aprobada_en = ${deIA ? 'NULL' : 'aprobada_en'} WHERE id = $1`, [ya.id, ...campos]);
        await query('DELETE FROM p2_lineas WHERE compuesto_id = $1', [ya.id]);
        c = ya; actualizados.push(texto(pl.codigo, 30));
      } else {
        ({ rows: [c] } = await query('INSERT INTO p2_compuestos (codigo, resumen, texto, unidad, notas, familia, parametros, estado, agente, agente_nota, fuentes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id',
          [texto(pl.codigo, 30), ...campos]));
      }
      let orden = 0;
      const neto = { m2: 0, kg: 0 };     // lo que se pinta y lo que se galvaniza, de sus propios perfiles
      for (const l of pl.lineas.slice(0, 60)) {
        if (!TIPOS.includes(l.tipo)) { huecos.push(`${pl.codigo}: línea con tipo desconocido «${l.tipo}»`); continue; }
        /* Una plantilla dentro de otra (el acabado dentro de la barandilla). Si su rendimiento es
           «superficie» o «peso», se calcula de los perfiles de ESTA plantilla que van antes en el archivo. */
        if (l.tipo === 'compuesto') {
          const cod = texto(l.buscar, 30);
          const { rows: [ref] } = await query('SELECT id, resumen, unidad FROM p2_compuestos WHERE codigo = $1', [cod]);
          if (!ref) { huecos.push(`${pl.codigo}: lleva dentro «${cod}», que no está en el banco ni en el archivo`); continue; }
          // «superficie» o «peso»: la cantidad se calcula EN VIVO de las piezas de la plantilla (rend_auto)
          const auto = ['superficie', 'peso'].includes(l.rendimiento) ? l.rendimiento : null;
          let rend = auto ? 1 : rendDe(l);
          if (!auto && !(rend > 0)) { huecos.push(`${pl.codigo}: «${cod}» sin cantidad`); rend = 1; }
          if (auto && !(auto === 'superficie' ? neto.m2 : neto.kg)) huecos.push(`${pl.codigo}: «${cod}» va por ${auto} pero no lleva perfiles de los que sacarla`);
          await query(`INSERT INTO p2_lineas (compuesto_id, tipo, compuesto_ref_id, resumen, unidad, rendimiento, orden, rend_auto, pieza, formula, param_valores)
                       VALUES ($1,'compuesto',$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [c.id, ref.id, `${ref.resumen}${l.nota ? ` · ${texto(l.nota, 200)}` : ''}`, ref.unidad, rend, orden++, auto, texto(l.pieza, 40) || (auto ? 'Acabado' : null),
            auto ? null : formulaDe(l), l.parametros && typeof l.parametros === 'object' && !Array.isArray(l.parametros) ? JSON.stringify(l.parametros) : null]);
          continue;
        }
        let catalogoId = null; let tarifaId = null; let capacidadId = null; let resumen = texto(l.resumen, 300) || texto(l.buscar, 300); let unidad = texto(l.unidad, 12) || 'ud';
        const d = l.buscar ? MAPA[clavePl(l.tipo, l.buscar)] : null;
        if (d?.texto) {
          // decidido a propósito: entra con su nombre y sin precio, en rojo, para resolverlo a mano
        } else if (l.tipo === 'material' && l.buscar) {
          let art = null;
          if (d?.catalogo_id) {
            const { rows: [a] } = await query('SELECT id, nombre FROM catalogo WHERE id = $1 AND tipo = $2', [num(d.catalogo_id), 'material']);
            art = a || null;
          } else if (d?.crear) {
            art = await catalogo.crearMaterial({ nombre: l.buscar, unidad: texto(d.unidad, 20) || null, usuarioId: req.usuario.id }).catch(() => null);
            if (art && !art.ya_existia) nuevos.push(`Artículo nuevo: ${art.nombre}`);
          } else {
            const r = await catalogo.buscarCatalogo(l.buscar, 'material', 1).catch(() => []);
            art = r[0] || null;
          }
          if (art) {
            catalogoId = art.id; resumen = art.nombre;
            const q = (rendDe(l) ?? 0) / (1 + (num(l.merma) || 0));
            const sp = await superficiePeso(art.id, unidad, q);
            // lo que el catálogo no sabe medir (una malla, un panel) lo puede declarar el archivo por unidad
            neto.m2 += num(l.superficie_m2) != null ? q * num(l.superficie_m2) : sp.m2;
            neto.kg += num(l.peso_kg) != null ? q * num(l.peso_kg) : sp.kg;
          } else huecos.push(`${pl.codigo}: «${l.buscar}» no está en la lista de materiales`);
        } else if ((l.tipo === 'mano_obra' || l.tipo === 'maquinaria') && l.buscar) {
          let o = null;
          if (d?.tarifa_id) o = oficios.find((x) => x.id === num(d.tarifa_id)) || null;
          else if (d?.crear && l.tipo === 'mano_obra') {
            const n = texto(l.buscar, 60).replace(/·/g, ' ').trim();
            await query(`INSERT INTO tarifa (clase, clave, nombre) VALUES ('mano_obra', $1, $1) ON CONFLICT (clase, clave) DO UPDATE SET activo = TRUE`, [n]);
            const { rows: [nt] } = await query(`SELECT id, nombre, unidad FROM tarifa WHERE clase = 'mano_obra' AND clave = $1`, [n]);
            if (nt) { o = nt; oficios.push({ ...nt, clase: 'mano_obra' }); nuevos.push(`Categoría nueva en la tarifa: ${nt.nombre} (sin €/h todavía)`); }
          } else o = buscarOficio(oficios, l.buscar);
          if (o) { tarifaId = o.id; resumen = o.nombre; unidad = o.unidad || unidad; } else huecos.push(`${pl.codigo}: «${l.buscar}» no está en la tarifa`);
          // capacidad: la elegida para todo el concepto, ninguna, o la que sale de cada línea («auto», por defecto)
          if (l.tipo === 'mano_obra') {
            const elegida = d?.capacidad;
            if (elegida === null || elegida === 'ninguna') capacidadId = null;
            else if (num(elegida) && capIds.has(num(elegida))) capacidadId = num(elegida);
            else capacidadId = capacidadDe(caps, l, pl);
          }
        }
        /* Si la persona ha sustituido el concepto a mano, se deja escrito en la línea qué decía el archivo:
           «Oficial» a secas no explica por qué ahí van 1,9 h, y «pedía Oficial 1ª soldador» sí. */
        if ((d?.tarifa_id || d?.catalogo_id) && resumen && String(l.buscar).trim().toLowerCase() !== resumen.toLowerCase()) {
          resumen = `${resumen} (pedía ${texto(l.buscar, 60)})`;
        }
        await query(`INSERT INTO p2_lineas (compuesto_id, tipo, catalogo_id, tarifa_id, resumen, unidad, rendimiento, precio, orden, capacidad_id, pieza, merma, sup_m2, peso_kg, formula)
                     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
        [c.id, l.tipo, catalogoId, tarifaId, (l.nota ? `${resumen} · ${texto(l.nota, 200)}` : resumen) || '(sin concepto)', unidad, Math.max(0, rendDe(l) ?? 1), num(l.precio), orden++, capacidadId,
          texto(l.pieza, 40), num(l.merma), num(l.superficie_m2), num(l.peso_kg), formulaDe(l)]);
      }
      if (!ya) creados.push(texto(pl.codigo, 30));
    }
    res.json({ creados, actualizados, saltados, huecos, nuevos: [...new Set(nuevos)] });
  }));

  /* --- Proyectista: aprobar sus borradores, probarlos con varias medidas y los artículos que propone --- */
  app.post('/api/p2/banco/:id/aprobar', ver, asyncH(async (req, res) => {
    if (req.ia) throw fallo(403, 'Una plantilla la aprueba una persona');
    const { rows: [c] } = await query(`UPDATE p2_compuestos SET estado = 'aprobada', aprobada_por = $2, aprobada_en = now() WHERE id = $1 RETURNING id, codigo, estado`, [req.params.id, req.usuario.id]);
    if (!c) throw fallo(404, 'No encontrado');
    // si había partidas esperando esta plantilla (encargada por el Aparejador), Despiece se pone con ellas
    const esperando = await require('./agentes-p2').alAprobarPlantilla(req.usuario, c.codigo).catch((e) => { console.error('Esperas:', e.message); return 0; });
    res.json({ ...c, partidas_a_componer: esperando });
  }));
  // { casos: [{ medidas: { desnivel: 1.5 } }, …] } → precio, peso, reparto y medidas calculadas de cada caso
  app.post('/api/p2/banco/:id/probar', ver, asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const { rows: [c] } = await query('SELECT id, codigo, unidad FROM p2_compuestos WHERE id = $1', [id]);
    if (!c) throw fallo(404, 'No encontrado');
    const casos = (Array.isArray(req.body?.casos) ? req.body.casos : [{}]).slice(0, 8);
    const ctx = await contexto();
    const out = [];
    for (const k of casos) {
      const puestos = {};
      for (const [a, v] of Object.entries(k?.medidas || {})) { const x = Number(String(v).replace(',', '.')); if (Number.isFinite(x)) puestos[claveParam(a)] = x; }
      const x = await precioCompuesto(id, ctx, [], Object.keys(puestos).length ? puestos : null);
      const horas = x.lineas.filter((l) => l.tipo === 'mano_obra').reduce((t, l) => t + (Number(l.rend_ef ?? l.rendimiento) || 0), 0);
      out.push({ medidas: x.vars, precio: x.precio == null ? null : r2(x.precio), kg: x.kg, horas: r2(horas) || null,
        reparto: Object.fromEntries(Object.entries(x.grupos || {}).map(([g, v]) => [g, r2(v)])), sin_precio: x.sin_precio || 0,
        lineas: x.lineas.map((l) => ({ concepto: String(l.resumen || '').slice(0, 70), cantidad: Math.round((Number(l.rend_ef ?? l.rendimiento) || 0) * 1000) / 1000, unidad: l.unidad,
          importe: r2(l.importe), ...(l.sin_precio ? { sin_precio: true } : {}), ...(l.formula_error ? { error_formula: l.formula_error } : {}) })) });
    }
    res.json({ codigo: c.codigo, unidad: c.unidad, casos: out });
  }));
  // los más parecidos de la lista (el buscador pide todas las palabras: se prueba con el nombre entero y luego con menos)
  async function parecidosDe(nombre) {
    let out = [];
    const palabras = String(nombre).replace(/(\d)\s*(mm|cm|m)\b/gi, '$1 $2').split(/\s+/).filter(Boolean);
    for (let n = Math.min(palabras.length, 6); n >= 2 && !out.length; n--) {
      out = (await require('./catalogo').buscarCatalogo(palabras.slice(0, n).join(' '), 'material', 4).catch(() => [])).map((c) => ({ id: c.id, nombre: c.nombre, unidad: c.unidad }));
    }
    return out;
  }
  app.get('/api/p2/articulos-propuestos', ver, asyncH(async (req, res) => {
    const { rows } = await query(`SELECT a.*, u.nombre AS usuario FROM p2_articulos_propuestos a LEFT JOIN usuarios u ON u.id = a.usuario_id
      WHERE ($1::boolean OR a.estado = 'propuesto') ORDER BY a.estado = 'propuesto' DESC, a.id DESC LIMIT 200`, [req.query.todos === '1']);
    // las propuestas de antes no tenían parecidos: se buscan una vez
    for (const a of rows) if (a.estado === 'propuesto' && a.parecidos == null) {
      a.parecidos = await parecidosDe(a.nombre);
      await query('UPDATE p2_articulos_propuestos SET parecidos = $2, nombre_norm = $3 WHERE id = $1', [a.id, JSON.stringify(a.parecidos), normA(a.nombre)]);
    }
    res.json(rows);
  }));
  /* Proponer un artículo que falta. Antes de apuntarlo se mira que no exista ya, para no dar de alta dos veces lo mismo:
     1) un «equivale a» con ese nombre, 2) un artículo de la lista con el mismo nombre (o la misma clave), 3) una propuesta
     anterior igual (pendiente, dada de alta, sustituida por otro o descartada). Si existe, se devuelve el que hay que usar. */
  const normA = (s) => require('./precios').norm(String(s || ''));
  app.post('/api/p2/articulos-propuestos', ver, asyncH(async (req, res) => {
    const b = req.body || {};
    const nombre = texto(b.nombre, 200); if (!nombre) throw fallo(400, 'Falta el nombre del artículo');
    const nn = normA(nombre);
    const usar = async (id, por) => {
      const { rows: [c] } = await query('SELECT id, nombre, unidad FROM catalogo WHERE id = $1', [id]);
      return res.json({ ya_existe: true, por, catalogo_id: c?.id, nombre: c?.nombre, unidad: c?.unidad,
        aviso: `Ya existe en la lista: usa «${c?.nombre}» (catalogo_id ${c?.id}). No hace falta proponerlo.` });
    };
    const { rows: [eq] } = await query('SELECT catalogo_id FROM p2_equivalencias WHERE alias_norm = $1', [nn]);
    if (eq) return usar(await require('./articulos').vivo(eq.catalogo_id), 'equivalencia');
    const ex = await require('./articulos').existente('material', nombre);
    if (ex) return usar(ex, 'lista');
    const { rows: [prev] } = await query(`SELECT id, estado, catalogo_id FROM p2_articulos_propuestos WHERE (nombre_norm = $1 OR lower(nombre) = lower($2)) ORDER BY id DESC LIMIT 1`, [nn, nombre]);
    if (prev?.catalogo_id && ['creado', 'sustituido'].includes(prev.estado)) return usar(prev.catalogo_id, prev.estado);
    if (prev?.estado === 'propuesto') return res.json({ id: prev.id, ya_estaba: true, aviso: 'Ya está propuesto: espera a que Pablo lo revise.' });
    if (prev?.estado === 'descartado') return res.json({ id: prev.id, descartado: true, aviso: 'Pablo ya lo descartó: no lo vuelvas a proponer; usa una línea auxiliar con su fuente en la nota.' });
    // los más parecidos de la lista, para que Pablo pueda sustituirlo con un clic
    const parecidos = await parecidosDe(nombre);
    const { rows: [a] } = await query(`INSERT INTO p2_articulos_propuestos (nombre, unidad, precio_ref, kg_unidad, fuente, motivo, plantilla, agente, usuario_id, parecidos, nombre_norm)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`, [nombre, texto(b.unidad, 12), num(b.precio_ref), num(b.kg_unidad), texto(b.fuente, 500), texto(b.motivo, 1000),
      texto(b.plantilla, 30), req.ia ? agenteDe(req) : null, req.usuario.id, JSON.stringify(parecidos), nn]);
    res.status(201).json({ ...a, parecidos });
  }));
  /* Enlazar en la plantilla que lo pedía las líneas auxiliares con ese nombre al artículo de la lista (su precio pasa a
     ser el de la lista). Devuelve cuántas. */
  async function enlazarEnPlantilla(a, catalogoId) {
    if (!a.plantilla) return 0;
    const { rows } = await query(`UPDATE p2_lineas l SET tipo = 'material', catalogo_id = $1, precio = NULL
       FROM p2_compuestos c WHERE l.compuesto_id = c.id AND c.codigo = $2 AND l.catalogo_id IS NULL AND l.tipo IN ('material', 'otro')
         AND lower(trim(l.resumen)) = lower(trim($3)) RETURNING l.id`, [catalogoId, a.plantilla, a.nombre]);
    return rows.length;
  }
  async function guardarEquivalencia(alias, catalogoId, origen, usuarioId) {
    const nn = normA(alias); if (!nn) return;
    await query(`INSERT INTO p2_equivalencias (alias, alias_norm, catalogo_id, origen, usuario_id) VALUES ($1,$2,$3,$4,$5)
      ON CONFLICT (alias_norm) DO UPDATE SET catalogo_id = EXCLUDED.catalogo_id, alias = EXCLUDED.alias`, [texto(alias, 200), nn, catalogoId, origen, usuarioId]);
  }
  // «Equivale a»: lista, añadir y quitar
  app.get('/api/p2/equivalencias', ver, asyncH(async (req, res) => {
    const { rows } = await query(`SELECT e.id, e.alias, e.catalogo_id, c.nombre, c.unidad, e.origen, e.creado, u.nombre AS usuario
      FROM p2_equivalencias e JOIN catalogo c ON c.id = e.catalogo_id LEFT JOIN usuarios u ON u.id = e.usuario_id ORDER BY lower(c.nombre), lower(e.alias)`);
    res.json(rows);
  }));
  app.post('/api/p2/equivalencias', ver, asyncH(async (req, res) => {
    if (req.ia) throw fallo(403, 'Esto lo decide una persona');
    const alias = texto(req.body?.alias, 200); const cid = Number(req.body?.catalogo_id);
    if (!alias || !cid) throw fallo(400, 'Falta el nombre equivalente o el artículo');
    await guardarEquivalencia(alias, cid, 'manual', req.usuario.id);
    res.json({ ok: true });
  }));
  app.delete('/api/p2/equivalencias/:id', ver, asyncH(async (req, res) => {
    if (req.ia) throw fallo(403, 'Esto lo decide una persona');
    await query('DELETE FROM p2_equivalencias WHERE id = $1', [Number(req.params.id)]);
    res.json({ ok: true });
  }));
  // Pablo: darlo de alta en la lista (sin precio, o con el de referencia) o descartarlo
  app.put('/api/p2/articulos-propuestos/:id', ver, asyncH(async (req, res) => {
    if (req.ia) throw fallo(403, 'Esto lo decide una persona');
    const { rows: [a] } = await query('SELECT * FROM p2_articulos_propuestos WHERE id = $1', [req.params.id]);
    if (!a) throw fallo(404, 'No encontrado');
    const estado = req.body?.estado;
    if (estado === 'descartado') { await query(`UPDATE p2_articulos_propuestos SET estado = 'descartado' WHERE id = $1`, [a.id]); return res.json({ ok: true }); }
    // ⇄ sustituir por uno que ya está en la lista: queda como «equivale a» y se enlaza en la plantilla que lo pedía
    if (estado === 'sustituido') {
      const cid = await require('./articulos').vivo(Number(req.body?.catalogo_id));
      const { rows: [c] } = cid ? await query(`SELECT id, nombre FROM catalogo WHERE id = $1 AND tipo = 'material'`, [cid]) : { rows: [] };
      if (!c) throw fallo(400, 'Elige un artículo de la lista');
      await query(`UPDATE p2_articulos_propuestos SET estado = 'sustituido', catalogo_id = $2 WHERE id = $1`, [a.id, c.id]);
      if (req.body?.equivalencia !== false) await guardarEquivalencia(a.nombre, c.id, 'sustitucion', req.usuario.id);
      const lineas = await enlazarEnPlantilla(a, c.id);
      return res.json({ ok: true, catalogo_id: c.id, nombre: c.nombre, lineas });
    }
    if (estado !== 'creado') throw fallo(400, 'Estado: creado, sustituido o descartado');
    const art = await require('./catalogo').crearMaterial({ nombre: a.nombre, unidad: a.unidad || null, usuarioId: req.usuario.id });
    await query(`UPDATE p2_articulos_propuestos SET estado = 'creado', catalogo_id = $2 WHERE id = $1`, [a.id, art?.id || null]);
    res.json({ ok: true, catalogo_id: art?.id || null, nombre: art?.nombre, ya_existia: !!art?.ya_existia });
  }));

  /* --- mano de obra: categorías de la tarifa (lo que cuesta) y capacidades (lo que hay que saber hacer) ---
     Ligero y con el permiso de presupuestos: quien compone tiene que poder elegirlas aunque no vea la
     pantalla de tarifas. */
  app.get('/api/p2/mano-obra', ver, asyncH(async (req, res) => {
    const ctx = await contexto();
    const categorias = [...ctx.tar.values()].filter((t) => t.clase === 'mano_obra' && t.activo !== false)
      .map((t) => ({ id: t.id, nombre: t.nombre, unidad: t.unidad || 'h', coste: t.coste_efectivo ?? null, cambiado_en: t.cambiado_en || null, cambiado_por: t.cambiado_por_nombre || null }));
    const { rows: caps } = await query(`SELECT k.id, k.nombre, k.familia,
             (SELECT count(*)::int FROM recurso_capacidades rc JOIN recursos r ON r.id = rc.recurso_id AND r.activo
               WHERE rc.capacidad_id = k.id AND rc.estado = 'validada') AS personas
        FROM capacidades k ORDER BY k.familia, k.orden, lower(k.nombre)`);
    res.json({ categorias, capacidades: caps });
  }));

  /* --- buscar conceptos (lo que alimenta el «＋ Concepto» de la descomposición) --- */
  app.get('/api/p2/conceptos', ver, asyncH(async (req, res) => {
    const q = String(req.query.q || '').trim();
    if (q.length < 2) return res.json([]);
    const like = `%${q.replace(/[%_]/g, '')}%`;
    /* Los materiales se buscan con el buscador del catálogo, no con un LIKE: en la lista están como «Tubo
       rectangular 80×40×2 S235» y la gente escribe «tubo 80x40», con la x del teclado y sin la palabra de en
       medio. Un LIKE no encuentra eso; el del catálogo sí, porque normaliza y busca por palabras sueltas. */
    // «3mm» y «3 mm» son lo mismo para quien escribe, así que se separan el número y la unidad antes de buscar
    const q2 = q.replace(/(\d)\s*(mm|cm|m)\b/gi, '$1 $2');
    const [mats, { rows: tars }, { rows: cmps }] = await Promise.all([
      require('./catalogo').buscarCatalogo(q2, 'material', 12),
      query(`SELECT id, nombre, clase, unidad FROM tarifa WHERE activo AND nombre ILIKE $1 ORDER BY length(nombre) LIMIT 8`, [like]),
      query(`SELECT id, codigo, resumen, unidad FROM p2_compuestos WHERE activo AND (resumen ILIKE $1 OR codigo ILIKE $1) ORDER BY length(resumen) LIMIT 8`, [like]),
    ]);
    // «equivale a»: si lo buscado coincide con un nombre equivalente, su artículo va el primero
    const qn = normA(q);
    const { rows: eqs } = qn.length >= 3 ? await query(`SELECT e.alias, c.id, c.nombre, c.unidad, c.detalle FROM p2_equivalencias e JOIN catalogo c ON c.id = e.catalogo_id
      WHERE e.alias_norm LIKE '%' || $1 || '%' OR $1 LIKE '%' || e.alias_norm || '%' ORDER BY length(e.alias_norm) LIMIT 5`, [qn]) : { rows: [] };
    const equivDe = new Map();
    for (const e of eqs.reverse()) {
      equivDe.set(e.id, e.alias);
      const i = mats.findIndex((m) => m.id === e.id); if (i >= 0) mats.splice(i, 1);
      mats.unshift({ id: e.id, nombre: e.nombre, unidad: e.unidad, detalle: e.detalle });
    }
    const ctx = await contexto();
    const out = [];
    for (const c of cmps) { const x = await precioCompuesto(c.id, ctx); out.push({ tipo: 'compuesto', compuesto_ref_id: c.id, codigo: c.codigo, resumen: c.resumen, unidad: c.unidad, precio: x.precio, kg_unidad: x.kg }); }
    for (const t of tars) out.push({ tipo: t.clase === 'maquinaria' ? 'maquinaria' : 'mano_obra', tarifa_id: t.id, resumen: t.nombre, unidad: t.unidad || 'h', precio: ctx.tar.get(t.id)?.coste_efectivo ?? null });
    /* La unidad de una línea de descomposición es la de MEDIDA (ml, m², kg), no la de compra: se pone «2,30 ml
       de tubo por ml de barandilla», no «2,30 barras». El buscador del catálogo devuelve la de compra, así que
       la de medida se trae aparte. */
    const bases = new Map();
    if (mats.length) {
      const { rows } = await query('SELECT id, unidad, unidad_base FROM catalogo WHERE id = ANY($1)', [mats.map((m) => m.id)]);
      for (const r of rows) bases.set(r.id, U.unidad(r.unidad_base || r.unidad) || 'ud');
    }
    for (const m of mats) {
      const un = bases.get(m.id) || U.unidad(m.unidad) || 'ud';
      const p = await precioMaterial(m.id, un, ctx);
      out.push({ tipo: 'material', catalogo_id: m.id, resumen: m.nombre, unidad: un, precio: p?.precio ?? null,
        kg_unidad: await kgPorUnidad(m.id, un, ctx), detalle: m.detalle || null, ...(equivDe.has(m.id) ? { equivale_a: equivDe.get(m.id) } : {}) });
    }
    res.json(out);
  }));
}

/* Reparación (una vez): hasta el 7-12-2026, añadir un concepto desde el buscador guardaba en la línea el
   precio que tenía en ese momento, como si se hubiera puesto a mano. La línea quedaba congelada y, en un
   material, ese precio subía a la lista como «manual». Se deshace solo donde el número es exactamente una
   copia del precio de su origen (lista, tarifa o banco); un precio que alguien cambió de verdad se respeta. */
async function repararPreciosCopiados() {
  /* Un compuesto ABIERTO vale lo que sumen sus líneas: abrirlo es para cambiarle piezas. Hasta el 7-12-2026,
     al abrirlo se quedaba con el precio que traía del buscador, así que cambiar sus piezas no movía la partida.
     Se suelta ese precio en todos (una vez); quien quiera un precio cerrado lo vuelve a escribir. */
  const { rows: [h2] } = await query(`SELECT 1 FROM ajustes WHERE clave = 'reparacion_p2_abiertos_precio'`);
  if (!h2) {
    const { rowCount } = await query(`UPDATE p2_lineas SET precio = NULL WHERE tipo = 'compuesto' AND abierto AND precio IS NOT NULL`);
    await query(`INSERT INTO ajustes (clave, valor) VALUES ('reparacion_p2_abiertos_precio', $1) ON CONFLICT (clave) DO NOTHING`, [JSON.stringify({ lineas: rowCount, fecha: new Date().toISOString() })]);
    if (rowCount) console.log(`presupuestos v2: ${rowCount} compuesto(s) abiertos vuelven a valer lo que suman sus líneas`);
  }
  const { rows: [hecho] } = await query(`SELECT 1 FROM ajustes WHERE clave = 'reparacion_p2_precios_copiados'`);
  if (hecho) return;
  const ctx = await contexto();
  const { rows } = await query(`SELECT * FROM p2_lineas WHERE precio IS NOT NULL AND tipo IN ('material','mano_obra','maquinaria','compuesto')`);
  let n = 0;
  const igual = (a, b) => a != null && b != null && Math.abs(Number(a) - Number(b)) < 0.0051;
  for (const l of rows) {
    let origen = null;
    if (l.tipo === 'material' && l.catalogo_id) {
      // la entrada que esta línea subió a la lista se quita para ver qué precio habría sin ella
      const { rows: propia } = await query('SELECT * FROM precios WHERE p2_linea_id = $1', [l.id]);
      await query('DELETE FROM precios WHERE p2_linea_id = $1', [l.id]);
      ctx.mat.clear();
      origen = (await precioMaterial(l.catalogo_id, l.unidad, ctx))?.precio ?? null;
      if (!igual(l.precio, origen)) {   // no era una copia: se deja todo como estaba
        for (const r of propia) {
          const cols = Object.keys(r).filter((k) => k !== 'id');
          await query(`INSERT INTO precios (${cols.join(',')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(',')})`, cols.map((k) => r[k]));
        }
        continue;
      }
    } else if (l.tarifa_id) origen = ctx.tar.get(l.tarifa_id)?.coste_efectivo ?? null;
    else if (l.tipo === 'compuesto' && l.compuesto_ref_id) origen = (await precioCompuesto(l.compuesto_ref_id, ctx)).precio;
    else if (l.tipo === 'compuesto' && l.abierto) {
      const { rows: hijos } = await query('SELECT * FROM p2_lineas WHERE padre_id = $1', [l.id]);
      const hs = await resolver(hijos.map((h) => ({ ...h, padre_id: null })), ctx);
      origen = hs.length ? r4(hs.reduce((t, h) => t + h.importe, 0)) : null;
    }
    if (igual(l.precio, origen)) { await query('UPDATE p2_lineas SET precio = NULL WHERE id = $1', [l.id]); n++; }
  }
  await query(`INSERT INTO ajustes (clave, valor) VALUES ('reparacion_p2_precios_copiados', $1) ON CONFLICT (clave) DO NOTHING`, [JSON.stringify({ lineas: n, fecha: new Date().toISOString() })]);
  if (n) console.log(`presupuestos v2: ${n} línea(s) con el precio copiado al añadirlas vuelven a seguir a su origen`);
}

module.exports = { montar, cargar, cargarCompuesto, repararPreciosCopiados, contexto, precioCompuesto };
