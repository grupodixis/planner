/* Reglas de pedido por familia de artículos.
   El material no se compra como se mide. Una barandilla se mide en ml y el acero se vende en barras de 6 ml;
   una chapa se mide en m² y se vende en formatos de 2500×1250. Pedir precio de «818 ml de tubo 20×20» obliga al
   proveedor a traducirlo él (y a decidir él los sobrantes), así que aquí se traduce antes: 137 barras de 6 ml.

   Dónde vive la regla: en la familia (articulo_categorias.reglas_pedido), heredada de la categoría padre igual
   que la clase y la cuenta, y en el artículo (catalogo.reglas_pedido) cuando ese artículo es la excepción.
   Por qué en la familia y no en el artículo: el largo es de la familia. Todos los perfiles de acero van en
   barras de 6 ml y todos los de aluminio en 6,5; ponerlo artículo a artículo son 1.377 decisiones iguales.

   { formato: 'barra'|'chapa'|'kg'|'m2'|'ud'|'a_medida', largos_ml: [6.5, 6], formatos_chapa: [[2500,1250]],
     minimo: 1, multiplo: 1, merma_pct: 0, sobrante: 'cobrar'|'retal'|'merma' } */
const { query } = require('./db');
const U = require('./unidades');

const FORMATOS = ['barra', 'chapa', 'kg', 'm2', 'ud', 'a_medida'];
const SOBRANTES = ['cobrar', 'retal', 'merma'];
const n2 = (x) => +Number(x).toFixed(2);
const txt = (x) => String(n2(x)).replace('.', ',');

function normalizar(r) {
  if (!r || typeof r !== 'object') return null;
  const formato = FORMATOS.includes(r.formato) ? r.formato : null;
  if (!formato) return null;
  const largos = (Array.isArray(r.largos_ml) ? r.largos_ml : []).map(Number).filter((x) => x > 0 && x <= 20).slice(0, 4);
  const chapas = (Array.isArray(r.formatos_chapa) ? r.formatos_chapa : [])
    .filter((x) => Array.isArray(x) && Number(x[0]) > 0 && Number(x[1]) > 0).map((x) => [Math.round(x[0]), Math.round(x[1])]).slice(0, 6);
  return {
    formato,
    largos_ml: largos,
    formatos_chapa: chapas,
    minimo: Math.max(0, Math.min(10000, Number(r.minimo) || 0)),
    multiplo: Math.max(0, Math.min(10000, Number(r.multiplo) || 0)),
    merma_pct: Math.max(0, Math.min(50, Number(r.merma_pct) || 0)),
    sobrante: SOBRANTES.includes(r.sobrante) ? r.sobrante : null,
  };
}

/* La regla que le toca a un artículo: la suya manda sobre la de su familia, y la familia sobre su categoría madre.
   Y si no hay ninguna puesta, lo que el propio artículo ya dice de cómo se compra: `catalogo.unidad` = barra o
   chapa es justo eso, y lo tienen 1.378 de los 3.089 materiales. Así esto funciona desde el primer día sin que
   nadie rellene nada; lo que sí hay que poner a mano es donde el sistema se equivoca, que es el largo del
   aluminio (calculó 6 ml para todo y vuestro estándar es 6,5). */
async function de(catalogoId) {
  if (!catalogoId) return null;
  const { rows: [r] } = await query(
    `SELECT c.unidad, COALESCE(c.reglas_pedido, ac.reglas_pedido, p.reglas_pedido) AS reglas,
            CASE WHEN c.reglas_pedido IS NOT NULL THEN 'el propio artículo' WHEN ac.reglas_pedido IS NOT NULL THEN ac.nombre WHEN p.reglas_pedido IS NOT NULL THEN p.nombre END AS viene_de
       FROM catalogo c LEFT JOIN articulo_categorias ac ON ac.id = c.categoria_id
       LEFT JOIN articulo_categorias p ON p.id = ac.padre_id WHERE c.id = $1`, [catalogoId]);
  if (!r) return null;
  if (r.reglas) {
    const x = normalizar(r.reglas);
    if (x) return { ...x, viene_de: r.viene_de };
  }
  const u = U.unidad(r.unidad);
  if (u === 'barra') return { ...normalizar({ formato: 'barra' }), viene_de: 'su unidad de compra (barra)' };
  if (u === 'chapa') return { ...normalizar({ formato: 'chapa' }), viene_de: 'su unidad de compra (chapa)' };
  return null;
}

const aplicarMinimos = (n, r) => {
  let x = Math.max(n, r.minimo || 1);
  if (r.multiplo > 1) x = Math.ceil(x / r.multiplo - 1e-9) * r.multiplo;
  return x;
};

/* De lo que se necesita a lo que se pide. Devuelve null cuando no hay nada que traducir (ya va en unidades
   enteras, o no se sabe pasar de su unidad a la del formato: entonces se pide tal cual, que es lo de hoy). */
function convertir({ regla, eq, cantidad, unidad }) {
  const r = normalizar(regla); if (!r) return null;
  const cant = Number(cantidad); if (!(cant > 0)) return null;
  const u = U.unidad(unidad) || 'ud';
  const f = eq?.factores || {};
  const conMerma = (x) => (r.merma_pct ? x * (1 + r.merma_pct / 100) : x);

  if (r.formato === 'a_medida') {
    return { a_medida: true, cantidad: null, unidad: null, texto: null,
      nota: 'Se corta a medida: no lo pedimos en unidades enteras, va con su despiece.' };
  }
  if (r.formato === 'barra') {
    if (u === 'barra') return null;                                  // ya va en barras
    // el largo lo manda la familia: el ml_barra del artículo lo calculó el sistema y pone 6 para todo
    const largo = r.largos_ml[0] || Number(eq?.ml_barra) || null;
    if (!largo) return null;
    const ml = u === 'ml' ? cant : U.convertirCantidad(cant, u, 'ml', f);
    if (!(ml > 0)) return null;
    const nec = conMerma(ml);
    const n = aplicarMinimos(Math.ceil(nec / largo - 1e-9), r);
    return { cantidad: n, unidad: 'barra', necesario: n2(ml), necesario_unidad: 'ml', largo,
      sobra: n2(n * largo - ml),
      texto: `${n} barra${n === 1 ? '' : 's'} de ${txt(largo)} ml`,
      detalle: `${txt(ml)} ml necesarios${r.merma_pct ? ` + ${r.merma_pct} % de merma` : ''} · ${txt(n * largo)} ml en barras · sobran ${txt(n * largo - ml)} ml` };
  }
  if (r.formato === 'chapa') {
    if (u === 'chapa' || u === 'ud') return null;
    /* Los m² de la chapa salen del propio artículo cuando su nombre lleva el formato («1250×2500» → 3,125 m²):
       eso es un dato de ESA chapa. Solo si no lo lleva se usa el formato de serie de la familia. */
    const fc = r.formatos_chapa[0];
    const m2ch = Number(eq?.m2_ud) || (fc ? (fc[0] / 1000) * (fc[1] / 1000) : null);
    if (!(m2ch > 0)) return null;
    const m2 = u === 'm2' ? cant : U.convertirCantidad(cant, u, 'm2', f);
    if (!(m2 > 0)) return null;
    const nec = conMerma(m2);
    const n = aplicarMinimos(Math.ceil(nec / m2ch - 1e-9), r);
    const medida = Number(eq?.m2_ud) && fc && Math.abs((fc[0] / 1000) * (fc[1] / 1000) - Number(eq.m2_ud)) > 0.01 ? '' : fc ? ` de ${fc[0]}×${fc[1]}` : '';
    return { cantidad: n, unidad: 'chapa', necesario: n2(m2), necesario_unidad: 'm2', largo: null,
      sobra: n2(n * m2ch - m2),
      texto: `${n} chapa${n === 1 ? '' : 's'}${medida} (${txt(m2ch)} m² cada una)`,
      detalle: `${txt(m2)} m² necesarios${r.merma_pct ? ` + ${r.merma_pct} % de merma` : ''} · ${txt(n * m2ch)} m² en chapas · sobran ${txt(n * m2ch - m2)} m²` };
  }
  // kg, m2 y ud se piden como se miden (el vidrio en m², el galvanizado en kg): no hay nada que redondear
  return null;
}

/* Lo que se le pide a un proveedor para una línea: { cantidad, unidad, nota } ya listo para guardar.
   Si no hay regla o no se sabe convertir, se queda como está y la petición sale como siempre. */
async function paraPedir({ catalogoId, concepto, cantidad, unidad }) {
  let regla = await de(catalogoId).catch(() => null);
  const eq = await U.equivalencias(catalogoId, concepto, unidad).catch(() => null);
  /* Sin regla (material escrito a mano, fuera de la lista): lo que dice su nombre. Un perfil (tubo, angular,
     pletina, IPE…) medido en ml va en barras de 6 ml (6,5 el aluminio); una chapa medida en m², en chapas
     (las de su nombre o 2500×1250). */
  if (!regla && eq?.forma) {
    const u = U.unidad(unidad);
    const alu = /aluminio/i.test(String(concepto || ''));
    if (u === 'ml' && eq.forma !== 'chapa' && eq.forma !== 'envase' && eq.forma !== 'barra') regla = { ...normalizar({ formato: 'barra', largos_ml: [alu ? 6.5 : 6] }), viene_de: `perfil estándar (barras de ${alu ? '6,5' : '6'} ml)` };
    else if (u === 'm2' && eq.forma === 'chapa') regla = { ...normalizar({ formato: 'chapa', formatos_chapa: eq.m2_ud ? [] : [[2500, 1250]] }), viene_de: 'chapa estándar' };
  }
  if (!regla) return null;
  const c = convertir({ regla, eq, cantidad, unidad });
  if (!c) return null;
  return { cantidad: c.cantidad, unidad: c.unidad, nota: c.detalle || c.nota || null, texto: c.texto, a_medida: !!c.a_medida, sobrante: regla.sobrante, viene_de: regla.viene_de };
}

module.exports = { FORMATOS, SOBRANTES, normalizar, de, convertir, paraPedir };
