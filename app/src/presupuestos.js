// Presupuestos (fase 1): capítulos › partidas › descomposición, con el estado de cada precio.
//
//  · Partida: código, nombre interno, DESCRIPCIÓN COMERCIAL (la que ve el cliente), unidad y medición.
//  · Línea: cantidad POR UNIDAD de partida (rendimiento) × medición = cantidad total; precio = COSTE €/unidad de la línea.
//      material      → lista de precios (convertido a la unidad de la línea con las equivalencias del material)
//      mano de obra  → tarifa (coste efectivo por rendimiento real)       maquinaria → tarifa
//      auxiliar, subcontrata → a mano (estimado) o de una oferta real
//    Estados: real (confirmado, ≤ 3 meses) · tarifa · estimado (a mano, viejo o sin precio) · solicitado (petición en marcha).
//    calculo 'kg_perfiles' / 'm2_perfiles': la cantidad es la suma de los kg (o m² de pintura) de los perfiles de la partida.
//    calculo 'l_pintura': litros de un componente de pintura = Σ m² de pintura × consumo (l/m², guardado en por_ud).
//    calculo 'x_m2': Σ m² de pintura × factor (por_ud) en la unidad de la línea: horas de pintor o de equipo por m² (h/m²).
//  · Venta: coste × (1 + GG % + beneficio %). El precio unitario de venta se redondea al céntimo y el importe sale de él.
//  · Pedir precio: crea una petición de precio normal en Compras con motivo «presupuesto» (no crea pedidos); cuando se
//    confirma una oferta, la línea muestra «precio nuevo» para aplicarlo.
const PDFDocument = require('pdfkit');
const { query, tx } = require('./db');
const auth = require('./auth');
const U = require('./unidades');
const precios = require('./precios');
const tarifa = require('./tarifa');

const fallo = (s, m) => Object.assign(new Error(m), { status: s });
const num = (v) => (v === '' || v == null ? null : Number(String(v).replace(',', '.')));
const texto = (v, n) => { const t = v == null ? '' : String(v).trim(); return t ? t.slice(0, n) : null; };
const r2 = (x) => Math.round((x + Number.EPSILON) * 100) / 100;
const TIPOS = ['material', 'mano_obra', 'maquinaria', 'auxiliar', 'subcontrata'];
const DIAS_VIEJO = precios.DIAS_VIEJO || 90;

async function siguienteCodigo(c) {
  const y = new Date().getFullYear();
  const { rows } = await c.query(`SELECT max(substring(codigo from '\\d+$')::int) AS n FROM presupuestos WHERE codigo LIKE $1`, [`PRE-${y}-%`]);
  return `PRE-${y}-${String((rows[0].n || 0) + 1).padStart(4, '0')}`;
}

/* ---------- precios ---------- */
// Material: último precio de la lista, en la unidad de la línea
async function precioMaterial(catalogoId, unidad, descripcion) {
  const h = await precios.habitual({ catalogo_id: catalogoId || null, descripcion });
  /* Paso 4 del procedimiento: si la lista no tiene precio, se ESTIMA; lo que no se puede es dejar la línea en
     blanco, porque una línea sin precio suma 0 € y el presupuesto sale barato sin que nadie se entere. */
  if (!h) {
    const e = catalogoId ? await precios.estimarPorFamilia(catalogoId, unidad).catch(() => null) : null;
    if (e) {
      return { precio: e.precio, estado_precio: 'estimado', fuente: 'parecidos',
        precio_info: { estimado: true, parecidos: e, aviso: `Estimado con ${e.n} materiales de su familia (${String(e.eur_kg).replace('.', ',')} €/kg de media, entre ${String(e.rango[0]).replace('.', ',')} y ${String(e.rango[1]).replace('.', ',')}): pide precio para confirmarlo` } };
    }
    return { precio: null, estado_precio: 'estimado', fuente: null, precio_info: { aviso: 'Sin precio en el sistema y sin materiales parecidos con los que estimarlo: ponlo a mano o pide precio' } };
  }
  const p = U.unidad(h.unidad) === U.unidad(unidad) ? h.precio : await U.precioEn(catalogoId, h.precio, h.unidad, unidad);
  const info = { proveedor: h.proveedor, fecha: h.fecha, dias: h.dias, origen: h.origen, base: { precio: h.precio, unidad: h.unidad },
    cotizo: h.precio_orig != null && h.unidad_orig && h.unidad_orig !== h.unidad ? { precio: h.precio_orig, unidad: h.unidad_orig } : null };
  if (p == null) return { precio: null, estado_precio: 'estimado', fuente: null, precio_info: { ...info, aviso: `Hay precio en €/${h.unidad} pero falta la equivalencia a ${unidad}` } };
  if (h.via === 'presupuesto') return { precio: +Number(p).toFixed(4), estado_precio: 'real', fuente: 'lista', precio_info: { ...info, presupuesto: true, aviso: `Tu precio (${h.nota || 'de un presupuesto'})` } };
  if (h.origen === 'estimado') return { precio: +Number(p).toFixed(4), estado_precio: 'estimado', fuente: 'lista', precio_info: { ...info, estimado: true, aviso: `Precio estimado (${h.nota || 'sin precio real todavía'}): conviene pedir precio` } };
  return { precio: +Number(p).toFixed(4), estado_precio: h.dias > DIAS_VIEJO ? 'estimado' : 'real', fuente: 'lista', precio_info: { ...info, viejo: h.dias > DIAS_VIEJO } };
}
// Mano de obra y maquinaria: coste de la tarifa
async function precioTarifa(tarifaId, td) {
  const d = td || await tarifa.datos();
  const t = [...d.mano_obra, ...d.maquinaria].find((x) => x.id === Number(tarifaId));
  if (!t) return null;
  /* Un oficio que está en la tarifa pero sin €/h deja la línea sin precio, y esas horas suman 0 €. Pasaba con
     «Oficial 1ª soldador»: estaba dado de alta, activo y vacío. Se dice dónde se arregla, que no es aquí. */
  return { t, precio: t.coste_efectivo, estado_precio: t.coste_efectivo == null ? 'estimado' : 'tarifa', fuente: 'tarifa',
    precio_info: { coste_ficha: t.coste_ficha ?? t.coste_efectivo, rendimiento_pct: t.rendimiento_pct ?? null, venta: t.precio_venta, unidad: t.unidad,
      ...(t.coste_efectivo == null ? { aviso: `«${t.nombre}» está en la tarifa sin coste por ${t.unidad || 'h'}: ponlo en Recursos › Tarifa y estas horas dejarán de contar 0 €` } : {}) } };
}

/* ---------- ajustes de presupuestos (límite de descuento sin aprobación) ---------- */
const AJ_P = { dto_limite: 10, correos_casa: '' };   // correos_casa: correos o dominios de la casa (sus reenvíos se leen por el correo original)
async function ajustesP() {
  const { rows } = await query(`SELECT valor FROM ajustes WHERE clave = 'presupuestos'`);
  let v = {}; try { v = rows.length ? (typeof rows[0].valor === 'string' ? JSON.parse(rows[0].valor) : rows[0].valor) : {}; } catch { v = {}; }
  return { ...AJ_P, ...v };
}

/* El peso de cada pieza del despiece. NO se teclea nunca: sale del perfil, igual que en el estado de mediciones
   del proyecto. Tres formas de llegar al kilo, por este orden:
     · perfil con kg/ml  →  uds × longitud × kg/ml        (IPE 180 · 4 × 2,30 m × 18,8 = 172,96 kg)
     · chapa con kg/m²   →  uds × longitud × ancho × kg/m² (chapa 10 mm · 8 × 0,35 × 0,40 × 78,5 = 87,9 kg)
     · material en kg    →  uds × kg por unidad
   Y las líneas de «recortes y despuntes», que son un porcentaje de lo anterior: el arquitecto las mide, no las
   esconde en el precio (en el CAP_05 de Bardají son el 15 %), así que aquí también son una línea con su peso.
   La superficie a pintar sale del mismo sitio: m²/ml del perfil, o las dos caras de la chapa. */
function despieceDe(pa, todas, eqs) {
  const mias = todas.filter((d) => d.partida_id === pa.id);
  const out = mias.map((d) => {
    const eq = eqs.get(d.id) || null;
    const uds = Number(d.uds) || 0;
    const lon = d.longitud == null ? null : Number(d.longitud);
    const anc = d.ancho == null ? null : Number(d.ancho);
    let kg = null; let ml = null; let m2 = null; let como = null;
    // el peso escrito a mano manda: es la forma de transcribir un estado de mediciones que solo da kg
    if (d.tipo === 'pieza' && d.kg_pieza != null) {
      kg = uds * Number(d.kg_pieza); como = `${num3(d.kg_pieza)} kg/ud a mano`;
      if (d.m2_pieza != null) m2 = uds * Number(d.m2_pieza);
      if (lon) ml = uds * lon;
    } else if (d.tipo === 'pieza' && eq) {
      if (eq.kg_ml && lon) { ml = uds * lon; kg = ml * eq.kg_ml; como = `${eq.kg_ml} kg/ml`; }
      else if (eq.kg_m2 && lon && anc) { const s = uds * lon * anc; kg = s * eq.kg_m2; m2 = 2 * s; como = `${eq.kg_m2} kg/m²`; }
      else if (eq.base === 'kg' || U.unidad(eq.unidad) === 'kg') { kg = uds; como = 'en kg'; }
      if (ml != null && eq.pint_m2_ml) m2 = ml * eq.pint_m2_ml;
    }
    return { ...d, uds, longitud: lon, ancho: anc, kg: kg == null ? null : +kg.toFixed(3), ml: ml == null ? null : +ml.toFixed(4),
      m2: m2 == null ? null : +m2.toFixed(3), como, kg_ml: eq?.kg_ml || null, kg_m2: eq?.kg_m2 || null };
  });
  // la merma va sobre lo que pesan las piezas, así que se calcula después
  const kgPiezas = out.filter((d) => d.tipo === 'pieza').reduce((t, d) => t + (d.kg || 0), 0);
  const m2Piezas = out.filter((d) => d.tipo === 'pieza').reduce((t, d) => t + (d.m2 || 0), 0);
  for (const d of out.filter((x) => x.tipo === 'merma')) {
    const pct = Number(d.merma_pct) || 0;
    d.kg = +(kgPiezas * pct / 100).toFixed(3);
    d.m2 = +(m2Piezas * pct / 100).toFixed(3);
    d.como = `${String(pct).replace('.', ',')} % de ${num3(kgPiezas)} kg`;
  }
  return out;
}
const num3 = (n) => Number(n).toLocaleString('es-ES', { maximumFractionDigits: 2 });

/* ---------- el presupuesto entero, con sus cálculos ---------- */
async function cargar(id) {
  const { rows: [p] } = await query(`
    SELECT p.*, p.gg_pct::float AS gg_pct, p.bi_pct::float AS bi_pct, c.nombre AS cliente, c.cif AS cliente_cif, c.direccion_fiscal AS cliente_direccion, c.telefono AS cliente_telefono, c.email AS cliente_email,
           (SELECT cc.nombre FROM cliente_contactos cc WHERE cc.cliente_id = c.id ORDER BY cc.id LIMIT 1) AS cliente_contacto, o.nombre AS obra, o.direccion AS obra_direccion, u.nombre AS creado_por_nombre, (SELECT px.codigo FROM proyectos px WHERE px.id = p.proyecto_id) AS proyecto_codigo
      FROM presupuestos p LEFT JOIN clientes c ON c.id = p.cliente_id LEFT JOIN obras o ON o.id = p.obra_id LEFT JOIN usuarios u ON u.id = p.creado_por
     WHERE p.id = $1`, [id]);
  if (!p) return null;
  const [{ rows: caps }, { rows: parts }, { rows: lins }, { rows: eventos }] = await Promise.all([
    query('SELECT * FROM presupuesto_capitulos WHERE presupuesto_id = $1 ORDER BY orden, id', [id]),
    query('SELECT *, medicion::float AS medicion, COALESCE(dto_pct, 0)::float AS dto_pct FROM presupuesto_partidas WHERE presupuesto_id = $1 ORDER BY orden, id', [id]),
    query(`SELECT l.*, l.por_ud::float AS por_ud, l.precio::float AS precio, (SELECT foto_id FROM catalogo WHERE id = l.catalogo_id) AS foto_id, sl.solicitud_id, s.codigo AS sol_codigo, s.responder_antes::text AS sol_responder_antes, s.estado AS sol_estado
             FROM presupuesto_lineas l JOIN presupuesto_partidas pp ON pp.id = l.partida_id
             LEFT JOIN solicitud_lineas sl ON sl.id = l.sol_linea_id LEFT JOIN solicitudes_precio s ON s.id = sl.solicitud_id
            WHERE pp.presupuesto_id = $1 ORDER BY l.orden, l.id`, [id]),
    query('SELECT id, clase, texto, correo_id, creado FROM presupuesto_eventos WHERE presupuesto_id = $1 ORDER BY creado, id', [id]),
  ]);
  const { rows: opcs } = await query('SELECT * FROM presupuesto_opciones WHERE presupuesto_id = $1 ORDER BY orden, id', [id]);
  // de qué adjunto dice la IA que salió cada partida (para enseñarlo al lado; la página es SU palabra, no una prueba)
  const origIds = [...new Set(parts.map((x) => x.origen_adjunto_id).filter(Boolean))];
  const origenes = new Map();
  if (origIds.length) {
    const { rows } = await query('SELECT id, nombre, tipo FROM presupuesto_adjuntos WHERE id = ANY($1)', [origIds]);
    for (const a of rows) origenes.set(a.id, a);
  }
  p.eventos = eventos;
  if (p.captura_id) p.captura_autor = (await query('SELECT u.nombre FROM capturas c JOIN usuarios u ON u.id = c.usuario_id WHERE c.id = $1', [p.captura_id])).rows[0]?.nombre || null;
  // ofertas confirmadas de lo que se pidió: { sol_linea_id: [{precio, proveedor, sp_id}] }
  const solIds = [...new Set(lins.map((l) => l.sol_linea_id).filter(Boolean))];
  const ofertas = {};
  if (solIds.length) {
    const { rows } = await query(`
      SELECT sp2.linea_id, sp2.precio::float AS precio, sp.id AS sp_id, pr.nombre AS proveedor, sp2.precio_cotizado::float AS precio_cotizado, sp2.unidad_cotizada
        FROM solicitud_precios sp2 JOIN solicitud_proveedores sp ON sp.id = sp2.sp_id JOIN proveedores pr ON pr.id = sp.proveedor_id
       WHERE sp2.linea_id = ANY($1) AND sp2.precio IS NOT NULL ORDER BY sp2.precio`, [solIds]);
    for (const r of rows) (ofertas[r.linea_id] ||= []).push(r);
  }
  const k = 1 + (p.gg_pct + p.bi_pct) / 100;
  const mats = new Map();
  for (const l of lins) if (l.tipo === 'material' && l.catalogo_id) mats.set(l.catalogo_id, await U.deCatalogo(l.catalogo_id));
  // equivalencias de cada línea de material (catálogo o, si no está, por su nombre: «Perfil UPN 140» → 16 kg/ml)
  const eqLinea = async (l) => (l.catalogo_id ? mats.get(l.catalogo_id) : await U.equivalencias(null, l.concepto, l.unidad));
  const eqs = new Map();
  for (const l of lins) if (l.tipo === 'material' && !l.calculo) eqs.set(l.id, await eqLinea(l));
  /* El despiece: la lista de piezas de cada partida (uds × longitud → kg). Cuando una partida lo tiene, de ahí
     salen su peso y sus m² de pintura, y en las partidas medidas en kg, su propia medición. */
  const { rows: desp } = await query(`SELECT d.*, d.uds::float AS uds, d.longitud::float AS longitud, d.ancho::float AS ancho, d.merma_pct::float AS merma_pct,
                                             d.kg_pieza::float AS kg_pieza, d.m2_pieza::float AS m2_pieza
                                        FROM presupuesto_despiece d JOIN presupuesto_partidas pp ON pp.id = d.partida_id
                                       WHERE pp.presupuesto_id = $1 ORDER BY (d.tipo = 'merma'), d.orden, d.id`, [id]);
  const eqsD = new Map();
  for (const d of desp) eqsD.set(d.id, d.catalogo_id ? (mats.get(d.catalogo_id) || await U.deCatalogo(d.catalogo_id)) : await U.equivalencias(null, d.concepto, 'ml'));
  const pend = { estimado: 0, solicitado: 0, nuevos: 0, sin_precio: 0 };
  p.capitulos = caps.map((c) => ({ ...c, partidas: [], coste: 0, venta: 0, coste_base: 0, venta_base: 0 }));
  const sinCap = { id: null, codigo: '', nombre: 'Sin capítulo', partidas: [], coste: 0, venta: 0, coste_base: 0, venta_base: 0 };
  // Opciones: alternativas excluyentes (suplemento = false) y suplementos que se suman (suplemento = true).
  // Las partidas sin opcion_id son la BASE y van siempre.
  p.opciones = opcs.map((o) => ({ ...o, coste: 0, venta: 0, partidas: [] }));
  const porOp = new Map(p.opciones.map((o) => [o.id, o]));
  p.base = { coste: 0, venta: 0, partidas: [] };
  for (const pa of parts) {
    const ls = lins.filter((l) => l.partida_id === pa.id);
    // kg y m² de pintura de los perfiles de la partida (por unidad de partida)
    let kg = 0; let m2 = 0; const sinEquiv = []; const piezas = [];
    for (const l of ls.filter((x) => x.tipo === 'material' && !x.calculo)) {
      const m = eqs.get(l.id);
      const k1 = m ? U.convertirCantidad(l.por_ud, l.unidad, 'kg', m.factores) : null;
      if (k1 != null) kg += k1; else sinEquiv.push(l.concepto);
      const ml = m ? U.convertirCantidad(l.por_ud, l.unidad, 'ml', m.factores) : null;
      let s = null;
      if (ml != null && m.pint_m2_ml) s = ml * m.pint_m2_ml;
      else if (m && m.base === 'm2') { const s2 = U.convertirCantidad(l.por_ud, l.unidad, 'm2', m.factores); if (s2 != null) s = 2 * s2; }   // chapa: las dos caras
      if (s != null) m2 += s;
      if (k1 != null) piezas.push({ concepto: l.concepto, ml: ml != null ? +ml.toFixed(4) : null, kg: +k1.toFixed(3), m2: s != null ? +s.toFixed(3) : null });
    }
    /* Con despiece, el peso y la superficie de la partida son los del despiece (absolutos, de toda la partida,
       igual que el estado de mediciones del proyecto), y lo de las líneas de composición deja de usarse.
       Para que el resto del sistema no cambie nada, se traducen a «por unidad de partida», que es lo que ya
       entienden «Σ kg de los perfiles», «Σ m² de pintura» y el consumo de pintura por m². */
    pa.despiece = despieceDe(pa, desp, eqsD);
    if (pa.despiece.length) {
      pa.despiece_kg = +pa.despiece.reduce((t, d) => t + (d.kg || 0), 0).toFixed(3);
      pa.despiece_m2 = +pa.despiece.reduce((t, d) => t + (d.m2 || 0), 0).toFixed(3);
      pa.medicion_de_despiece = U.unidad(pa.unidad) === 'kg';
      if (pa.medicion_de_despiece && pa.despiece_kg > 0) pa.medicion = pa.despiece_kg;
      if (pa.medicion > 0) { kg = pa.despiece_kg / pa.medicion; m2 = pa.despiece_m2 / pa.medicion; }
      piezas.length = 0;
      for (const d of pa.despiece.filter((x) => x.kg)) piezas.push({ concepto: d.concepto, uds: d.uds, longitud: d.longitud, ml: d.ml, kg: d.kg, m2: d.m2, grupo: d.grupo });
      sinEquiv.length = 0;
      for (const d of pa.despiece.filter((x) => x.tipo === 'pieza' && !x.kg)) sinEquiv.push(d.concepto);
      // si una pieza no tiene superficie, los m² de pintura salen cortos: la pintura se calcula con ellos
      pa.despiece_sin_m2 = pa.despiece.filter((x) => x.tipo === 'pieza' && x.kg && !x.m2).map((x) => x.concepto);
    } else { pa.despiece_kg = null; pa.despiece_m2 = null; pa.medicion_de_despiece = false; }
    pa.kg_ud = +kg.toFixed(3); pa.m2_ud = +m2.toFixed(3); pa.piezas = piezas;
    pa.kg = +(kg * pa.medicion).toFixed(2); pa.m2 = +(m2 * pa.medicion).toFixed(2);
    pa.lineas = ls.map((l) => {
      const cant = l.calculo === 'kg_perfiles' ? +kg.toFixed(4) : l.calculo === 'm2_perfiles' ? +m2.toFixed(4) : ['l_pintura', 'x_m2'].includes(l.calculo) ? +(m2 * l.por_ud).toFixed(4) : l.por_ud;
      const imp = l.precio != null ? cant * pa.medicion * l.precio : 0;
      const of = l.sol_linea_id ? (ofertas[l.sol_linea_id] || []) : [];
      const nuevo = l.estado_precio === 'solicitado' && of.length ? of[0] : null;
      // petición anulada o cerrada sin ofertas: vuelve a contar como estimado
      if (l.estado_precio === 'solicitado' && l.sol_estado && l.sol_estado !== 'abierta' && !of.length) { l.estado_precio = 'estimado'; l.sol_cerrada = true; }
      if (l.estado_precio === 'estimado') pend.estimado++;
      if (l.precio == null) pend.sin_precio++;   // lo que de verdad falsea el total: suma 0 € sin decir nada
      if (l.estado_precio === 'solicitado') pend.solicitado++;
      if (nuevo) pend.nuevos++;
      // precio en otra unidad (€/kg en perfiles…): se guarda en la de la línea y se enseña en la que se eligió
      const eq = eqs.get(l.id);
      const unidades = l.tipo === 'material' && !l.calculo ? U.unidadesPrecio(eq, l.unidad) : [l.unidad];
      // perfiles estructurales (IPE, HEB, UPN…): el precio se maneja en €/kg si no se ha elegido otra cosa
      const estructural = /^(perfil\s+)?(ipe|ipn|hea|heb|hem|upn|upe|upa|correa)\b/i.test(String(l.concepto || '').trim());
      const uVer = l.unidad_ver && l.unidad_ver !== U.unidad(l.unidad) && unidades.includes(l.unidad_ver) ? l.unidad_ver : !l.unidad_ver && estructural && unidades.includes('kg') && l.unidad !== 'kg' ? 'kg' : null;
      const precioVer = uVer && l.precio != null ? U.convertirPrecio(l.precio, l.unidad, uVer, eq.factores) : null;
      /* Un material no puede pesar mucho más que la partida de la que forma parte: si la partida se mide en kg
         y la línea se sabe pasar a kg, la cantidad por kg tiene que rondar 1 (más su merma). 14,41 kg de tubo
         por cada kg de estructura es una unidad mal puesta (ml donde iban kg), y son 14 veces el dinero. */
      let avisoEscala = null;
      if (l.tipo === 'material' && U.unidad(pa.unidad) === 'kg' && eq?.factores?.kg && eq.factores[U.unidad(l.unidad)]) {
        const enKg = U.convertirCantidad(cant, l.unidad, 'kg', eq.factores);
        if (enKg != null && enKg > 1.3) avisoEscala = `${String(+enKg.toFixed(2)).replace('.', ',')} kg de material por cada kg de partida: revisa la cantidad o la unidad`;
      }
      return { ...l, unidades, unidad_ver: uVer, precio_ver: precioVer, aviso_escala: avisoEscala, equiv_txt: eq ? `${U.explicar(eq)}${eq.desde_nombre ? ' (deducido del nombre)' : ''}` : null,
        cantidad_ud: cant, cantidad_total: +(cant * pa.medicion).toFixed(3), importe: r2(imp), nuevo, ofertas: of.length,
        calculo_txt: l.calculo === 'kg_perfiles' ? `Σ kg de los perfiles de la partida${sinEquiv.length ? ` (sin peso: ${sinEquiv.join(', ')})` : ''}` : l.calculo === 'm2_perfiles' ? 'Σ m² de pintura de los perfiles de la partida' : l.calculo === 'l_pintura' ? `${+m2.toFixed(2)} m² de pintura × ${Number(l.por_ud)} l/m²` : l.calculo === 'x_m2' ? `${+m2.toFixed(2)} m² de pintura × ${Number(l.por_ud)} ${l.unidad}/m²` : null, m2_pintura: ['l_pintura', 'x_m2'].includes(l.calculo) ? +m2.toFixed(3) : undefined };
    });
    const oa = pa.origen_adjunto_id ? origenes.get(pa.origen_adjunto_id) : null;
    pa.origen = oa ? { adjunto_id: oa.id, nombre: oa.nombre, pdf: oa.tipo === 'application/pdf', imagen: /^image\//.test(oa.tipo || ''), pagina: pa.origen_pagina || null, nota: pa.origen_nota || null } : null;
    /* Una línea sin precio suma 0 €: la partida sale completa y barata. Se cuenta aquí para poder decirlo. */
    pa.sin_precio = pa.lineas.filter((l) => l.precio == null).length;
    pa.coste_ud = r2(pa.lineas.reduce((s, l) => s + (l.precio != null ? l.cantidad_ud * l.precio : 0), 0));
    pa.coste = r2(pa.lineas.reduce((s, l) => s + l.importe, 0));
    pa.venta_ud = r2(pa.coste_ud * k);
    pa.venta_bruta = r2(pa.venta_ud * pa.medicion);
    pa.dto = r2(pa.venta_bruta * pa.dto_pct / 100);   // descuento de la partida
    pa.venta = r2(pa.venta_bruta - pa.dto);
    pa.kg_ud = +kg.toFixed(3); pa.m2_ud = +m2.toFixed(3);
    pa.estados = pa.lineas.reduce((o, l) => { o[l.estado_precio] = (o[l.estado_precio] || 0) + 1; return o; }, {});
    pa.sin_precio = pa.lineas.filter((l) => l.precio == null).length;
    const grupo = pa.opcion_id ? porOp.get(pa.opcion_id) : null;
    if (grupo) {
      grupo.coste = r2(grupo.coste + pa.coste); grupo.venta = r2(grupo.venta + pa.venta); grupo.partidas.push(pa);
      pa.opcion = { id: grupo.id, nombre: grupo.nombre, suplemento: grupo.suplemento, recomendada: grupo.recomendada };
    } else {
      pa.opcion_id = null; pa.opcion = null;
      p.base.coste = r2(p.base.coste + pa.coste); p.base.venta = r2(p.base.venta + pa.venta); p.base.partidas.push(pa);
    }
    const cap = p.capitulos.find((c) => c.id === pa.capitulo_id) || sinCap;
    cap.partidas.push(pa); cap.coste = r2(cap.coste + pa.coste); cap.venta = r2(cap.venta + pa.venta);
    if (!pa.opcion_id) { cap.coste_base = r2(cap.coste_base + pa.coste); cap.venta_base = r2(cap.venta_base + pa.venta); }
  }
  if (sinCap.partidas.length) p.capitulos.push(sinCap);

  /* Selección: la alternativa que eligió el cliente al aceptar; si no, la recomendada; si no, la primera.
     Los importes del presupuesto (venta, coste, margen, IVA) son los de ESA combinación. */
  const alts = p.opciones.filter((o) => !o.suplemento);
  const sups = p.opciones.filter((o) => o.suplemento);
  const elegida = alts.find((o) => o.id === p.opcion_elegida_id) || alts.find((o) => o.recomendada) || alts[0] || null;
  const supsEleg = sups.filter((o) => (p.suplementos_elegidos || []).includes(o.id));
  p.seleccion = {
    opcion_id: elegida ? elegida.id : null, opcion: elegida ? elegida.nombre : null,
    suplementos: supsEleg.map((o) => ({ id: o.id, nombre: o.nombre })),
    del_cliente: !!(p.opcion_elegida_id && elegida && p.opcion_elegida_id === elegida.id),
  };
  const sel = [...p.base.partidas, ...(elegida ? elegida.partidas : []), ...supsEleg.flatMap((o) => o.partidas)];
  // las partidas que de verdad entran en el precio: la base y las de la opción elegida.
  // El compositor y el proyecto se quedan solo con estas (lo de las otras opciones no se fabrica).
  p.ids_elegidas = sel.map((pa) => pa.id);
  const suma = (f) => sel.reduce((x, pa) => x + f(pa), 0);
  const coste = suma((pa) => pa.coste);
  const venta = suma((pa) => pa.venta);
  const brutaTot = suma((pa) => pa.venta_bruta);
  const costeReal = suma((pa) => pa.lineas.filter((l) => ['real', 'tarifa'].includes(l.estado_precio)).reduce((x, l) => x + l.importe, 0));
  const costeMat = suma((pa) => pa.lineas.filter((l) => l.tipo === 'material').reduce((x, l) => x + l.importe, 0));
  p.coste = r2(coste); p.k = k;
  // Descuentos: los de las partidas ya van en su venta; el general, sobre la suma (en % o importe fijo)
  p.suma = r2(venta); p.venta_bruta = r2(brutaTot);
  p.dto_pct = p.dto_pct == null ? null : Number(p.dto_pct); p.dto_objetivo = p.dto_objetivo == null ? null : Number(p.dto_objetivo);
  /* «Dejarlo en X €» se pensó para UNA combinación: la recomendada sin suplementos. De ahí sale un
     porcentaje que se aplica igual a todas, para que el total que firma el cliente sea el de la tabla
     comparativa. Sin opciones, la referencia es el presupuesto entero y sale lo mismo que antes. */
  const recomendada = alts.find((o) => o.recomendada) || alts[0] || null;
  const sumaRef = r2(p.base.venta + (recomendada ? recomendada.venta : 0));
  const pctDto = p.dto_objetivo != null
    ? (sumaRef > 0 ? Math.max(0, Math.min(1, (sumaRef - p.dto_objetivo) / sumaRef)) : 0)
    : (p.dto_pct || 0) / 100;
  p.dto_general = r2(p.suma * pctDto);
  p.dto_general_pct = p.suma ? +((p.dto_general / p.suma) * 100).toFixed(2) : 0;
  p.dto_partidas = r2(sel.reduce((x, pa) => x + pa.dto, 0));
  p.venta = r2(p.suma - p.dto_general);   // base imponible
  p.dto_total = r2(p.venta_bruta - p.venta);
  p.dto_total_pct = p.venta_bruta ? +((p.dto_total / p.venta_bruta) * 100).toFixed(2) : 0;
  // aprobación: el mayor descuento (general o de una partida) frente al límite
  p.dto_limite = (await ajustesP()).dto_limite;
  p.dto_max_pct = Math.max(p.dto_total_pct, ...parts.map((x) => x.dto_pct || 0), 0);   // el descuento total o el de una partida, el mayor
  p.dto_aprobado_pct = p.dto_aprobado_pct == null ? null : Number(p.dto_aprobado_pct);
  p.dto_necesita = p.dto_max_pct > p.dto_limite + 1e-6 && !(p.dto_aprobado_pct != null && p.dto_max_pct <= p.dto_aprobado_pct + 1e-6);
  // margen que queda después del descuento
  p.beneficio = r2(p.venta - p.coste);
  p.margen_real_pct = p.coste ? +((p.venta / p.coste - 1) * 100).toFixed(1) : null;
  p.no_cubre_gg = p.coste > 0 && p.venta < p.coste * (1 + p.gg_pct / 100) - 0.005;
  p.perdidas = p.coste > 0 && p.venta < p.coste - 0.005;
  p.margen_pct = p.gg_pct + p.bi_pct;
  p.real_pct = coste ? Math.round((costeReal / coste) * 100) : null;
  p.pendientes = pend;
  p.n_partidas = parts.length;
  p.enlaces_descarga = enlacesDescarga(p.prompt);
  // marcas de la casa (HAM, ALUFAC...), para el selector de la ficha y para saber cuál sale por defecto
  try {
    const ajc = await require('./compras').ajustes();
    p.marcas = (ajc.marcas || []).map((m) => ({ clave: m.clave, nombre: m.nombre }));
    p.marca_defecto = ajc.marca_defecto || null;
  } catch { p.marcas = []; p.marca_defecto = null; }
  // IVA: régimen, importe y el aviso del 40 % de material cuando se ha elegido el tipo reducido
  const iv = ivaDe(p);
  p.iva_pct = iv.pct; p.iva_txt = iv.txt; p.iva_corto = iv.corto;
  p.iva = r2(p.venta * iv.pct / 100);
  p.total = r2(p.venta + p.iva);
  p.coste_material = r2(costeMat);
  p.material_pct = p.venta ? +((costeMat / p.venta) * 100).toFixed(1) : null;
  p.iva_aviso = p.iva_regimen === 'reducido' && p.material_pct != null && p.material_pct > 40
    ? `El material que aportamos es el ${String(p.material_pct).replace('.', ',')} % de la base imponible: pasa del 40 % que exige el art. 91.Uno.2.10.º LIVA, así que el tipo reducido del 10 % no se sostiene.`
    : null;

  /* Resumen comparativo: una fila por combinación (alternativa × suplementos). El descuento general se
     reparte con el MISMO porcentaje en todas, para que el cliente compare peras con peras. Si salen más
     de 8 filas, se enseña una por alternativa y los suplementos van listados aparte con su precio. */
  const fila = (alt, subset) => {
    const sm = r2(p.base.venta + (alt ? alt.venta : 0) + subset.reduce((x, o) => x + o.venta, 0));
    const bs = r2(sm - sm * pctDto);
    const iv2 = r2(bs * p.iva_pct / 100);
    return { opcion_id: alt ? alt.id : null, opcion: alt ? alt.nombre : null, recomendada: !!(alt && alt.recomendada),
      suplementos: subset.map((o) => ({ id: o.id, nombre: o.nombre })), suma: sm, base: bs, iva: iv2, total: r2(bs + iv2),
      es_la_elegida: (alt ? alt.id : null) === (elegida ? elegida.id : null)
        && subset.length === supsEleg.length && subset.every((o) => supsEleg.some((x) => x.id === o.id)) };
  };
  p.combinaciones = [];
  p.suplementos_sueltos = [];
  if (p.opciones.length) {
    const cuantas = Math.max(alts.length, 1) * (2 ** sups.length);
    if (cuantas <= 8) {
      const subconjuntos = sups.reduce((acc, o) => [...acc, ...acc.map((x) => [...x, o])], [[]]);
      for (const a2 of (alts.length ? alts : [null])) for (const sub of subconjuntos) p.combinaciones.push(fila(a2, sub));
    } else {
      for (const a2 of (alts.length ? alts : [null])) p.combinaciones.push(fila(a2, []));
      p.suplementos_sueltos = sups.map((o) => ({ id: o.id, nombre: o.nombre, venta: o.venta }));
    }
  }
  return p;
}

/* IVA del presupuesto. El 10 % solo se sostiene si el material que aportamos no pasa del 40 % de la base
   (art. 91.Uno.2.10.º LIVA); el sistema lo calcula de las líneas de tipo «material» y avisa si se pasa. */
const IVA = {
  general: { pct: 21, txt: 'IVA Régimen General (21 %)', corto: 'IVA 21 %' },
  reducido: { pct: 10, txt: 'IVA Tipo Reducido (10 %) · obras de renovación y reparación en vivienda (art. 91.Uno.2.10.º LIVA)', corto: 'IVA 10 % (vivienda)' },
  isp: { pct: 0, txt: 'IVA · Inversión del sujeto pasivo (art. 84.Uno.2.º f LIVA): lo declara el destinatario', corto: 'Inversión del sujeto pasivo' },
};
const ivaDe = (p) => IVA[p?.iva_regimen] || IVA.general;

/* Enlaces de descarga que manda el cliente cuando los planos no caben en el correo. No se bajan solos
   (SwissTransfer y WeTransfer rechazan a quien no es un navegador), pero sí se sacan del cuerpo del
   correo para que no se pierdan en veinte líneas de texto legal, y se abren de un clic. */
const SERVICIOS = [
  [/https?:\/\/(?:www\.)?swisstransfer\.com\/[^\s<>"')]+/gi, 'SwissTransfer'],
  [/https?:\/\/(?:www\.)?wetransfer\.com\/[^\s<>"')]+/gi, 'WeTransfer'],
  [/https?:\/\/we\.tl\/[^\s<>"')]+/gi, 'WeTransfer'],
  [/https?:\/\/mega\.(?:nz|co\.nz)\/[^\s<>"')]+/gi, 'MEGA'],
  [/https?:\/\/(?:www\.)?dropbox\.com\/[^\s<>"')]+/gi, 'Dropbox'],
  [/https?:\/\/drive\.google\.com\/[^\s<>"')]+/gi, 'Google Drive'],
  [/https?:\/\/[\w.-]*\b(?:sharepoint|1drv)\.(?:com|ms)\/[^\s<>"')]+/gi, 'OneDrive'],
  [/https?:\/\/[\w.-]*\bsend\.(?:vis|tresorit)[^\s<>"')]+/gi, 'Envío de archivos'],
];
function enlacesDescarga(txt) {
  const vistos = new Map();
  for (const [re, servicio] of SERVICIOS) {
    for (const m of String(txt || '').matchAll(re)) {
      const url = m[0].replace(/[.,;:)\]]+$/, '');
      if (!vistos.has(url)) vistos.set(url, { url, servicio });
    }
  }
  return [...vistos.values()].slice(0, 8);
}

const eurTxt = (v) => `${Number(v || 0).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
const fmtPct = (v) => String(+Number(v || 0).toFixed(2)).replace('.', ',');
const editable = (p) => { if (!p) throw fallo(404, 'Presupuesto no encontrado'); if (!['preparacion', 'enviado'].includes(p.estado)) throw fallo(400, 'Este presupuesto ya está cerrado: no se puede cambiar'); };
async function dePartida(partidaId) {
  const { rows: [r] } = await query('SELECT pp.*, p.estado FROM presupuesto_partidas pp JOIN presupuestos p ON p.id = pp.presupuesto_id WHERE pp.id = $1', [partidaId]);
  if (!r) throw fallo(404, 'Partida no encontrada'); editable(r); return r;
}
async function deLinea(lineaId) {
  const { rows: [r] } = await query(`SELECT l.*, pp.presupuesto_id, pp.medicion::float AS medicion, pp.nombre AS partida_nombre, pp.unidad AS partida_unidad, p.estado
                                       FROM presupuesto_lineas l JOIN presupuesto_partidas pp ON pp.id = l.partida_id
                                       JOIN presupuestos p ON p.id = pp.presupuesto_id WHERE l.id = $1`, [lineaId]);
  if (!r) throw fallo(404, 'Línea no encontrada'); editable(r); return r;
}
/* Lo que una persona corrige a mano en la descomposición se anota en el presupuesto tal cual (qué línea, qué
   campo, antes y después). No cambia nada por sí solo: es lo que lee «🧠 Aprender de este presupuesto» para
   proponer reglas para las Skills, en vez de tener que adivinar la diferencia entre su borrador y el final. */
async function anotar(presupuestoId, c) {
  await query(`UPDATE presupuestos SET correcciones = (
                 SELECT COALESCE(jsonb_agg(x), '[]'::jsonb) FROM (
                   SELECT x FROM jsonb_array_elements(correcciones || $2::jsonb) AS x LIMIT 80 OFFSET GREATEST(jsonb_array_length(correcciones || $2::jsonb) - 80, 0)
                 ) t)
               WHERE id = $1`,
  [presupuestoId, JSON.stringify([{ cuando: new Date().toISOString().slice(0, 16), ...c }])]).catch((e) => console.warn('anotar corrección:', e.message));
}
const tocar = (id) => query('UPDATE presupuestos SET cambiado = now() WHERE id = $1', [id]);

// Datos de una línea nueva según su tipo
// Lo que se escribe a mano en un presupuesto pasa a la lista de precios (origen «presupuesto»): manda sobre los estimados,
// nunca sobre un precio real de proveedor. Uno por línea (si se corrige, se sustituye; si se borra el precio, se quita).
async function precioALista(lineaId) {
  const { rows: [l] } = await query(`SELECT l.*, pp.presupuesto_id, p.codigo FROM presupuesto_lineas l JOIN presupuesto_partidas pp ON pp.id = l.partida_id
                                       JOIN presupuestos p ON p.id = pp.presupuesto_id WHERE l.id = $1`, [lineaId]);
  if (!l) return;
  await query('DELETE FROM precios WHERE presupuesto_linea_id = $1', [l.id]);
  if (l.precio == null || l.fuente !== 'manual' || !['material', 'auxiliar', 'subcontrata'].includes(l.tipo)) return;
  const cot = l.precio_info?.cotizado;
  const norm = require('./precios').norm;
  await query(`INSERT INTO precios (catalogo_id, descripcion, desc_norm, precio, unidad, fecha, origen, via, unidad_base, precio_base, precio_orig, unidad_orig, presupuesto_id, presupuesto_linea_id, nota)
               VALUES ($1,$2,$3,$4,$5,CURRENT_DATE,'manual','presupuesto',$5,$4,$6,$7,$8,$9,$10)`,
  [l.catalogo_id, l.concepto, norm(l.concepto), l.precio, U.unidad(l.unidad) || 'ud', cot?.precio ?? null, cot?.unidad ?? null, l.presupuesto_id, l.id, `Puesto en el presupuesto ${l.codigo}`]);
}
async function lineaNueva(b, td) {
  const tipo = TIPOS.includes(b.tipo) ? b.tipo : null;
  if (!tipo) throw fallo(400, 'Tipo de línea no válido');
  const out = { tipo, concepto: texto(b.concepto, 300), catalogo_id: null, tarifa_id: null, unidad: texto(b.unidad, 12) || 'ud', por_ud: num(b.por_ud) ?? 1, calculo: null,
    precio: num(b.precio), estado_precio: 'estimado', fuente: num(b.precio) != null ? 'manual' : null, precio_info: null };
  if (['kg_perfiles', 'm2_perfiles'].includes(b.calculo)) { out.calculo = b.calculo; out.unidad = b.calculo === 'kg_perfiles' ? 'kg' : 'm2'; }
  if (b.calculo === 'l_pintura' && tipo !== 'material') { out.calculo = 'l_pintura'; out.unidad = 'l'; if (!(out.por_ud > 0 && out.por_ud < 3)) out.por_ud = 0.2; }   // por_ud = consumo l/m²
  if (b.calculo === 'x_m2' && tipo !== 'material') { out.calculo = 'x_m2'; if (!(out.por_ud > 0 && out.por_ud < 5)) out.por_ud = 0.1; }   // por_ud = h (u otra unidad) por m² de pintura
  if (tipo === 'material' && !b.catalogo_id && (b.nuevo_material || out.concepto)) {
    // siempre de la lista de materiales: el que corresponda o, si no existe, se añade
    const m = b.nuevo_material ? null : await require('./presupuestos-ia').emparejar(out.concepto);
    b.catalogo_id = (m || await require('./catalogo').crearMaterial({ nombre: b.nuevo_material || out.concepto, usuarioId: b.usuarioId })).id;
    out.concepto = null;
  }
  if (tipo === 'material' && b.catalogo_id) {
    const { rows: [c] } = await query('SELECT id, nombre, unidad FROM catalogo WHERE id = $1', [Number(b.catalogo_id)]);
    if (!c) throw fallo(400, 'Material no encontrado en el catálogo');
    const m = await U.deCatalogo(c.id);
    out.catalogo_id = c.id; out.concepto = out.concepto || c.nombre;
    out.unidad = m?.base || U.unidad(c.unidad) || 'ud';   // la unidad la pone el material (ml, m², ud…)
    // si es de la tarifa de un proveedor: su precio al día (a mano se espera unos segundos; en bloque, por detrás)
    if (out.precio == null) await require('./tarifas').alDia(c.id, { esperar: b.esperar_web || 0 }).catch(() => null);
    if (out.precio == null) Object.assign(out, await precioMaterial(c.id, out.unidad, c.nombre));
  } else if (['mano_obra', 'maquinaria'].includes(tipo) && b.tarifa_id) {
    const pt = await precioTarifa(b.tarifa_id, td);
    if (!pt) throw fallo(400, 'No está en la tarifa');
    out.tarifa_id = pt.t.id; out.concepto = out.concepto || pt.t.nombre; out.unidad = pt.t.unidad || 'h';
    if (out.precio == null) { const { t, ...rest } = pt; Object.assign(out, rest); }
  }
  if (!out.concepto) throw fallo(400, 'Falta el concepto');
  return out;
}
async function insertarLinea(c, partidaId, l, orden) {
  const { rows: [r] } = await c.query(`INSERT INTO presupuesto_lineas (partida_id, tipo, concepto, catalogo_id, tarifa_id, unidad, por_ud, calculo, precio, estado_precio, fuente, precio_info, nota, orden)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
  [partidaId, l.tipo, l.concepto, l.catalogo_id, l.tarifa_id, l.unidad, l.por_ud, l.calculo, l.precio, l.estado_precio, l.fuente, l.precio_info ? JSON.stringify(l.precio_info) : null, l.nota || null, orden]);
  return r.id;
}

/* ---------- PDF para el cliente ---------- */
const eur = (n) => `${Number(n || 0).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
const cantTxt = (n) => Number(n).toLocaleString('es-ES', { maximumFractionDigits: 3 });
const UD = { m2: 'm²', m3: 'm³' };
const ud = (u) => UD[u] || u || 'ud';
const latin = (t) => String(t ?? '').replace(/[→⇒]/g, '-').replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF€–—•…]/g, '');
const TIPO_TXT = { material: 'Materiales', mano_obra: 'Mano de obra', maquinaria: 'Maquinaria y medios', auxiliar: 'Medios auxiliares', subcontrata: 'Trabajos subcontratados' };

async function pdf(p, detallado, interno = false) {
  const aj = await require('./compras').ajustes();
  const P = require('./presupuestos-pdf');
  const q = { ...p, atencion: p.atencion || p.cliente_contacto || null };
  if (!interno) {
    q.clausulas = await require('./presupuestos-clausulas').paraCliente(p, aj);
    // la firma del cliente, solo mientras está aceptado (si se reabre, vuelve el hueco para firmar)
    const { rows: [a] } = p.estado === 'aceptado' ? await query(`SELECT nombre, dni, cargo, decidido_en, firma_ruta FROM presupuesto_aceptaciones WHERE presupuesto_id = $1 AND estado = 'aceptado' ORDER BY id DESC LIMIT 1`, [p.id]) : { rows: [] };
    q.aceptacion = a || null;
  }
  return interno ? P.interno(q, aj) : P.cliente(q, aj, { detallado });
}

/* ---------- rutas ---------- */
function montar(app, asyncH) {
  const ver = auth.permiso('presupuestos', 'costes');

  app.get('/api/presupuestos', ver, asyncH(async (req, res) => {
    const { rows } = await query(`SELECT p.id FROM presupuestos p LEFT JOIN clientes c ON c.id = p.cliente_id LEFT JOIN obras o ON o.id = p.obra_id
      WHERE p.estado <> 'anulado' AND ($1 = '' OR (p.codigo || ' ' || p.titulo || ' ' || COALESCE(c.nombre, '') || ' ' || COALESCE(o.nombre, '')) ILIKE '%' || $1 || '%')
      ORDER BY (p.estado = 'lead') DESC, (p.estado = 'preparacion') DESC, p.cambiado DESC LIMIT 300`, [String(req.query.q || '').trim().slice(0, 80)]);
    const out = [];
    for (const r of rows) {
      const p = await cargar(r.id);
      out.push({ id: p.id, codigo: p.codigo, titulo: p.titulo, cliente: p.cliente, obra: p.obra, estado: p.estado, coste: p.coste, venta: p.venta, capitulos: p.capitulos.filter((c) => c.id).length,
        partidas: p.n_partidas, pendientes: p.pendientes, ia_estado: p.ia_estado, origen: p.origen, real_pct: p.real_pct, enviado_en: p.enviado_en, decidido_en: p.decidido_en, cambiado: p.cambiado, creado: p.creado,
        dto_total_pct: p.dto_total_pct, dto_necesita: p.dto_necesita, dto_pedido: !!(p.dto_necesita && p.dto_pedido_en),
        lead: p.estado === 'lead' ? { ...(p.lead_datos || {}), autor: p.captura_autor } : null });
    }
    res.json(out);
  }));

  app.post('/api/presupuestos', ver, asyncH(async (req, res) => {
    // desde 12-2026 los presupuestos nuevos se hacen en presupuestos v2 (este módulo queda como archivo)
    if (!req.body?.permitir_v1) throw fallo(410, 'Los presupuestos nuevos se hacen en Presupuestos (v2). Este módulo queda como archivo de los antiguos.');
    const b = req.body || {};
    const titulo = texto(b.titulo, 200);
    if (!titulo) throw fallo(400, 'Escribe de qué es el presupuesto');
    const id = await tx(async (c) => {
      const codigo = await siguienteCodigo(c);
      const { rows: [r] } = await c.query(`INSERT INTO presupuestos (codigo, titulo, cliente_id, obra_id, creado_por) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
        [codigo, titulo, num(b.cliente_id), num(b.obra_id), req.usuario.id]);
      await c.query(`INSERT INTO presupuesto_capitulos (presupuesto_id, codigo, nombre, orden) VALUES ($1, '1', 'Capítulo 1', 0)`, [r.id]);
      return r.id;
    });
    res.status(201).json(await cargar(id));
  }));

  app.get('/api/presupuestos/:id', ver, asyncH(async (req, res) => {
    const p = await cargar(Number(req.params.id));
    if (!p) throw fallo(404, 'Presupuesto no encontrado');
    res.json(p);
  }));

  app.put('/api/presupuestos/:id', ver, asyncH(async (req, res) => {
    const id = Number(req.params.id); const b = req.body || {};
    const { rows: [p] } = await query('SELECT * FROM presupuestos WHERE id = $1', [id]);
    if (!p) throw fallo(404, 'Presupuesto no encontrado');
    const sets = []; const vals = [id]; const poner = (k, v) => { vals.push(v); sets.push(`${k} = $${vals.length}`); };
    if ('estado' in b) {
      if (!['preparacion', 'enviado', 'aceptado', 'rechazado', 'anulado'].includes(b.estado)) throw fallo(400, 'Estado no válido');
      poner('estado', b.estado);
      if (b.estado === 'enviado') sets.push('enviado_en = COALESCE(enviado_en, now())');
      if (['aceptado', 'rechazado'].includes(b.estado)) { sets.push('decidido_en = now()'); poner('decision_nota', texto(b.nota, 500)); }
    } else editable(p);
    if ('titulo' in b) { const t = texto(b.titulo, 200); if (!t) throw fallo(400, 'Falta el título'); poner('titulo', t); }
    for (const k of ['cliente_id', 'obra_id']) if (k in b) poner(k, num(b[k]));
    for (const k of ['gg_pct', 'bi_pct']) if (k in b) { const v = num(b[k]); if (v == null || v < -50 || v > 300) throw fallo(400, 'Porcentaje no válido'); poner(k, v); }
    if ('validez_dias' in b) poner('validez_dias', Math.max(1, Math.min(365, Number(b.validez_dias) || 30)));
    for (const k of ['condiciones', 'notas', 'exclusiones', 'alcance', 'recomendacion']) if (k in b) poner(k, texto(b[k], 4000));
    if ('iva_regimen' in b) { if (!IVA[b.iva_regimen]) throw fallo(400, 'Régimen de IVA no válido'); poner('iva_regimen', b.iva_regimen); }
    if ('marca' in b) poner('marca', texto(b.marca, 20) || null);
    for (const k of ['plazo', 'forma_pago', 'atencion', 'calidad']) if (k in b) poner(k, texto(b[k], 400));
    // descuento general: { dto_pct } o { dto_objetivo } = «dejarlo en X €» sin IVA (el otro se borra) · { dto_motivo }
    if ('dto_pct' in b) { const v = num(b.dto_pct); if (v != null && (v < 0 || v > 100)) throw fallo(400, 'El descuento va de 0 a 100 %'); poner('dto_pct', v || null); poner('dto_objetivo', null); }
    else if ('dto_objetivo' in b) { const v = num(b.dto_objetivo); if (v != null && v <= 0) throw fallo(400, 'Importe no válido'); poner('dto_objetivo', v || null); poner('dto_pct', null); }
    if ('dto_motivo' in b) poner('dto_motivo', texto(b.dto_motivo, 300));
    if (b.estado === 'enviado' && p.estado !== 'enviado') {
      const x = await cargar(id);
      if (x.dto_necesita) {
        if (!auth.tiene(req.usuario, 'aprobar_descuentos')) throw fallo(400, `El descuento (${fmtPct(x.dto_max_pct)} %) pasa del límite del ${fmtPct(x.dto_limite)} %: pide aprobación antes de enviarlo`);
        sets.push('dto_aprobado_en = now()'); poner('dto_aprobado_pct', x.dto_max_pct); poner('dto_aprobado_por', req.usuario.id);   // quien puede aprobar, se lo aprueba al enviarlo
      }
    }
    if (!sets.length) throw fallo(400, 'Nada que cambiar');
    sets.push('cambiado = now()');
    await query(`UPDATE presupuestos SET ${sets.join(', ')} WHERE id = $1`, vals);
    // Al enviarlo por primera vez, aprende de lo que se corrigió (en segundo plano)
    if (b.estado === 'enviado' && p.estado !== 'enviado' && !p.aprendido_en) require('./presupuestos-aprender').aprender(id, req.usuario.id).catch((e) => console.error('Aprender', id, e.message));
    res.json(await cargar(id));
  }));

  app.delete('/api/presupuestos/:id', ver, asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const { rows: [s] } = await query('SELECT count(*)::int AS n FROM solicitudes_precio WHERE presupuesto_id = $1', [id]);
    if (s.n) { await query(`UPDATE presupuestos SET estado = 'anulado', cambiado = now() WHERE id = $1`, [id]); return res.json({ anulado: true }); }
    await query(`DELETE FROM presupuestos WHERE id = $1 AND estado = 'preparacion'`, [id]);
    res.json({ borrado: true });
  }));

  // Capítulos
  app.post('/api/presupuestos/:id/capitulos', ver, asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const { rows: [p] } = await query('SELECT * FROM presupuestos WHERE id = $1', [id]); editable(p);
    const { rows: [n] } = await query('SELECT count(*)::int AS n, COALESCE(max(orden), -1) AS o FROM presupuesto_capitulos WHERE presupuesto_id = $1', [id]);
    await query('INSERT INTO presupuesto_capitulos (presupuesto_id, codigo, nombre, orden) VALUES ($1,$2,$3,$4)', [id, String(n.n + 1), texto(req.body?.nombre, 200) || `Capítulo ${n.n + 1}`, n.o + 1]);
    await tocar(id); res.status(201).json(await cargar(id));
  }));
  app.put('/api/presupuesto-capitulos/:id', ver, asyncH(async (req, res) => {
    const { rows: [c] } = await query('SELECT c.*, p.estado FROM presupuesto_capitulos c JOIN presupuestos p ON p.id = c.presupuesto_id WHERE c.id = $1', [req.params.id]); editable(c);
    const b = req.body || {};
    if ('nombre' in b) await query('UPDATE presupuesto_capitulos SET nombre = $2 WHERE id = $1', [c.id, texto(b.nombre, 200) || c.nombre]);
    if ('codigo' in b) await query('UPDATE presupuesto_capitulos SET codigo = $2 WHERE id = $1', [c.id, texto(b.codigo, 20)]);
    await tocar(c.presupuesto_id); res.json(await cargar(c.presupuesto_id));
  }));
  app.delete('/api/presupuesto-capitulos/:id', ver, asyncH(async (req, res) => {
    const { rows: [c] } = await query('SELECT c.*, p.estado FROM presupuesto_capitulos c JOIN presupuestos p ON p.id = c.presupuesto_id WHERE c.id = $1', [req.params.id]); editable(c);
    await query('DELETE FROM presupuesto_capitulos WHERE id = $1', [c.id]);
    await tocar(c.presupuesto_id); res.json(await cargar(c.presupuesto_id));
  }));

  /* Opciones: alternativas excluyentes y suplementos opcionales.
     { nombre, descripcion, suplemento, recomendada, orden } */
  app.post('/api/presupuestos/:id/opciones', ver, asyncH(async (req, res) => {
    const id = Number(req.params.id); const b = req.body || {};
    const { rows: [p] } = await query('SELECT * FROM presupuestos WHERE id = $1', [id]); editable(p);
    const sup = !!b.suplemento;
    const { rows: [n] } = await query('SELECT count(*)::int AS n, COALESCE(max(orden), -1) AS o FROM presupuesto_opciones WHERE presupuesto_id = $1', [id]);
    if (n.n >= 8) throw fallo(400, 'Como mucho ocho opciones en un presupuesto');
    await tx(async (c) => {
      const { rows: [o] } = await c.query(`INSERT INTO presupuesto_opciones (presupuesto_id, nombre, descripcion, suplemento, recomendada, orden)
          VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [id, texto(b.nombre, 200) || (sup ? `Suplemento ${n.n + 1}` : `Opción ${String.fromCharCode(65 + n.n)}`), texto(b.descripcion, 1000), sup, !sup && !!b.recomendada, n.o + 1]);
      if (o.recomendada) await c.query('UPDATE presupuesto_opciones SET recomendada = FALSE WHERE presupuesto_id = $1 AND id <> $2', [id, o.id]);
    });
    await tocar(id); res.status(201).json(await cargar(id));
  }));
  app.put('/api/presupuesto-opciones/:id', ver, asyncH(async (req, res) => {
    const { rows: [o] } = await query('SELECT o.*, p.estado FROM presupuesto_opciones o JOIN presupuestos p ON p.id = o.presupuesto_id WHERE o.id = $1', [req.params.id]);
    if (!o) throw fallo(404, 'Opción no encontrada'); editable(o);
    const b = req.body || {};
    const sets = []; const vals = [o.id]; const poner = (k, v) => { vals.push(v); sets.push(`${k} = $${vals.length}`); };
    if ('nombre' in b) { const t = texto(b.nombre, 200); if (!t) throw fallo(400, 'La opción necesita un nombre'); poner('nombre', t); }
    if ('descripcion' in b) poner('descripcion', texto(b.descripcion, 1000));
    if ('orden' in b) poner('orden', Math.max(0, Math.min(99, Number(b.orden) || 0)));
    if ('suplemento' in b) {
      poner('suplemento', !!b.suplemento);
      if (b.suplemento) poner('recomendada', false);   // un suplemento no se «recomienda»: se suma o no
    }
    if ('recomendada' in b && !b.suplemento) poner('recomendada', !!b.recomendada);
    if (!sets.length) throw fallo(400, 'Nada que cambiar');
    await tx(async (c) => {
      await c.query(`UPDATE presupuesto_opciones SET ${sets.join(', ')} WHERE id = $1`, vals);
      if (b.recomendada && !b.suplemento) await c.query('UPDATE presupuesto_opciones SET recomendada = FALSE WHERE presupuesto_id = $1 AND id <> $2', [o.presupuesto_id, o.id]);
    });
    await tocar(o.presupuesto_id); res.json(await cargar(o.presupuesto_id));
  }));
  app.delete('/api/presupuesto-opciones/:id', ver, asyncH(async (req, res) => {
    const { rows: [o] } = await query('SELECT o.*, p.estado FROM presupuesto_opciones o JOIN presupuestos p ON p.id = o.presupuesto_id WHERE o.id = $1', [req.params.id]);
    if (!o) throw fallo(404, 'Opción no encontrada'); editable(o);
    const { rows: [n] } = await query('SELECT count(*)::int AS n FROM presupuesto_partidas WHERE opcion_id = $1', [o.id]);
    // si se borrara con partidas dentro, esas partidas se irían calladas a la base y subirían el precio
    if (n.n) throw fallo(400, `Esa opción tiene ${n.n} partida(s). Pásalas antes a la base o a otra opción.`);
    await query('DELETE FROM presupuesto_opciones WHERE id = $1', [o.id]);
    await tocar(o.presupuesto_id); res.json(await cargar(o.presupuesto_id));
  }));

  // Partidas: { capitulo_id, nombre, unidad, medicion, descripcion, copiar_de }
  app.post('/api/presupuestos/:id/partidas', ver, asyncH(async (req, res) => {
    const id = Number(req.params.id); const b = req.body || {};
    const { rows: [p] } = await query('SELECT * FROM presupuestos WHERE id = $1', [id]); editable(p);
    const capId = num(b.capitulo_id);
    const { rows: [cap] } = capId ? await query('SELECT * FROM presupuesto_capitulos WHERE id = $1 AND presupuesto_id = $2', [capId, id]) : { rows: [null] };
    let origen = null;
    if (b.copiar_de) {
      const { rows: [o] } = await query('SELECT * FROM presupuesto_partidas WHERE id = $1', [Number(b.copiar_de)]);
      if (!o) throw fallo(400, 'No se encuentra la partida a copiar'); origen = o;
    }
    // la partida puede nacer dentro de una opción (alternativa o suplemento); si no, va a la base
    let opcId = null;
    if (b.opcion_id) {
      const { rows: [o] } = await query('SELECT id FROM presupuesto_opciones WHERE id = $1 AND presupuesto_id = $2', [Number(b.opcion_id), id]);
      if (!o) throw fallo(400, 'Esa opción no es de este presupuesto');
      opcId = o.id;
    }
    const nueva = await tx(async (c) => {
      const { rows: [n] } = await c.query('SELECT count(*)::int AS n, COALESCE(max(orden), -1) AS o FROM presupuesto_partidas WHERE presupuesto_id = $1 AND capitulo_id IS NOT DISTINCT FROM $2', [id, cap?.id || null]);
      const codigo = cap?.codigo ? `${cap.codigo}.${String(n.n + 1).padStart(2, '0')}` : String(n.n + 1);
      const { rows: [r] } = await c.query(`INSERT INTO presupuesto_partidas (presupuesto_id, capitulo_id, codigo, nombre, descripcion, unidad, medicion, orden, opcion_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
        [id, cap?.id || null, codigo, texto(b.nombre, 200) || origen?.nombre || 'Partida nueva', texto(b.descripcion, 4000) ?? origen?.descripcion ?? null,
          texto(b.unidad, 12) || origen?.unidad || 'ud', num(b.medicion) ?? (origen ? Number(origen.medicion) : 1), n.o + 1, opcId]);
      if (origen) {
        await c.query(`INSERT INTO presupuesto_lineas (partida_id, tipo, concepto, catalogo_id, tarifa_id, unidad, por_ud, calculo, precio, estado_precio, fuente, precio_info, nota, orden)
          SELECT $2, tipo, concepto, catalogo_id, tarifa_id, unidad, por_ud, calculo, precio, CASE WHEN estado_precio = 'solicitado' THEN 'estimado' ELSE estado_precio END, fuente, precio_info, nota, orden
            FROM presupuesto_lineas WHERE partida_id = $1`, [origen.id, r.id]);
      }
      return r.id;
    });
    await tocar(id); res.status(201).json({ ...(await cargar(id)), partida_nueva: nueva });
  }));
  app.put('/api/presupuesto-partidas/:id', ver, asyncH(async (req, res) => {
    const pa = await dePartida(Number(req.params.id)); const b = req.body || {};
    const sets = []; const vals = [pa.id]; const poner = (k, v) => { vals.push(v); sets.push(`${k} = $${vals.length}`); };
    if ('nombre' in b) { const t = texto(b.nombre, 200); if (!t) throw fallo(400, 'Falta el nombre'); poner('nombre', t); }
    if ('codigo' in b) poner('codigo', texto(b.codigo, 20));
    if ('descripcion' in b) poner('descripcion', texto(b.descripcion, 4000));
    if ('unidad' in b) poner('unidad', texto(b.unidad, 12) || 'ud');
    if ('medicion' in b) {
      const v = num(b.medicion); if (v == null || v < 0) throw fallo(400, 'Medición no válida');
      // con despiece y medida en kg, la medición ES la suma del despiece: se cambia el despiece, no el número
      const { rows: [{ n }] } = await query('SELECT count(*)::int AS n FROM presupuesto_despiece WHERE partida_id = $1', [pa.id]);
      if (n && U.unidad(texto(b.unidad, 12) || pa.unidad) === 'kg' && Math.abs(v - Number(pa.medicion)) > 1e-6) {
        throw fallo(400, 'Esta partida se mide por su despiece: cambia las piezas y la medición se recalcula sola');
      }
      poner('medicion', v);
    }
    if ('capitulo_id' in b) poner('capitulo_id', num(b.capitulo_id));
    // a qué opción pertenece la partida (null = base: va siempre)
    if ('opcion_id' in b) {
      const oid = num(b.opcion_id);
      if (oid) {
        const { rows: [o] } = await query('SELECT id FROM presupuesto_opciones WHERE id = $1 AND presupuesto_id = $2', [oid, pa.presupuesto_id]);
        if (!o) throw fallo(400, 'Esa opción no es de este presupuesto');
      }
      poner('opcion_id', oid || null);
    }
    if ('dto_pct' in b) { const v = num(b.dto_pct); if (v != null && (v < 0 || v > 100)) throw fallo(400, 'El descuento va de 0 a 100 %'); poner('dto_pct', v || null); }
    if ('desglose_kg' in b) poner('desglose_kg', !!b.desglose_kg);   // piezas, medidas y kg en el PDF del cliente
    // de qué adjunto salió la partida: lo propone la IA y se corrige o se quita a mano
    if ('origen_adjunto_id' in b) {
      const aid = num(b.origen_adjunto_id);
      if (aid) {
        const { rows: [a] } = await query('SELECT id FROM presupuesto_adjuntos WHERE id = $1 AND presupuesto_id = $2', [aid, pa.presupuesto_id]);
        if (!a) throw fallo(400, 'Ese adjunto no es de este presupuesto');
      }
      poner('origen_adjunto_id', aid || null);
      if (!aid) { poner('origen_pagina', null); poner('origen_nota', null); }
    }
    if ('origen_pagina' in b) { const v = num(b.origen_pagina); poner('origen_pagina', v != null && v >= 1 && v <= 400 ? Math.round(v) : null); }
    if ('origen_nota' in b) poner('origen_nota', texto(b.origen_nota, 300));
    if (sets.length) await query(`UPDATE presupuesto_partidas SET ${sets.join(', ')} WHERE id = $1`, vals);
    // cómo se mide la partida es de lo que más se corrige (la IA la midió en ud y va en kg): queda anotado
    if ('unidad' in b && (texto(b.unidad, 12) || 'ud') !== pa.unidad) await anotar(pa.presupuesto_id, { partida: pa.nombre, campo: 'unidad de la partida', antes: pa.unidad, despues: texto(b.unidad, 12) || 'ud' });
    if ('medicion' in b && num(b.medicion) != null && Math.abs(num(b.medicion) - Number(pa.medicion)) > 1e-6) await anotar(pa.presupuesto_id, { partida: pa.nombre, campo: 'medición', antes: `${Number(pa.medicion)} ${pa.unidad}`, despues: `${num(b.medicion)} ${texto(b.unidad, 12) || pa.unidad}` });
    await tocar(pa.presupuesto_id); res.json(await cargar(pa.presupuesto_id));
  }));
  app.delete('/api/presupuesto-partidas/:id', ver, asyncH(async (req, res) => {
    const pa = await dePartida(Number(req.params.id));
    await query('DELETE FROM presupuesto_partidas WHERE id = $1', [pa.id]);
    await tocar(pa.presupuesto_id); res.json(await cargar(pa.presupuesto_id));
  }));

  // Líneas: { tipo, catalogo_id | tarifa_id | concepto, unidad, por_ud, precio, calculo }
  /* ---------- despiece de la partida (las piezas que hay que fabricar) ---------- */
  /* La medición de una partida medida en kg pasa a ser la suma de su despiece, y se guarda en la propia partida
     para que el resto del sistema (PDF, proyecto, certificaciones, pedidos) la vea sin tener que cambiar nada. */
  async function medicionDesdeDespiece(partidaId) {
    const { rows: [pa] } = await query('SELECT id, unidad, medicion::float AS medicion FROM presupuesto_partidas WHERE id = $1', [partidaId]);
    if (!pa || U.unidad(pa.unidad) !== 'kg') return;
    const { rows: ds } = await query(`SELECT d.*, d.uds::float AS uds, d.longitud::float AS longitud, d.ancho::float AS ancho, d.merma_pct::float AS merma_pct,
                                             d.kg_pieza::float AS kg_pieza, d.m2_pieza::float AS m2_pieza
                                        FROM presupuesto_despiece d WHERE d.partida_id = $1 ORDER BY (d.tipo = 'merma'), d.orden, d.id`, [partidaId]);
    if (!ds.length) return;
    const eqs = new Map();
    for (const d of ds) eqs.set(d.id, d.catalogo_id ? await U.deCatalogo(d.catalogo_id) : await U.equivalencias(null, d.concepto, 'ml'));
    const kg = despieceDe({ id: partidaId }, ds, eqs).reduce((t, d) => t + (d.kg || 0), 0);
    if (kg > 0 && Math.abs(kg - Number(pa.medicion)) > 1e-6) await query('UPDATE presupuesto_partidas SET medicion = $2 WHERE id = $1', [partidaId, +kg.toFixed(3)]);
  }
  const campoD = (b, l) => {
    const out = {};
    if ('grupo' in b) out.grupo = texto(b.grupo, 120);
    if ('concepto' in b) out.concepto = texto(b.concepto, 300) || '(sin concepto)';
    if ('uds' in b) out.uds = Math.max(0, num(b.uds) ?? 1);
    if ('longitud' in b) out.longitud = num(b.longitud) != null ? Math.max(0, num(b.longitud)) : null;
    if ('ancho' in b) out.ancho = num(b.ancho) != null ? Math.max(0, num(b.ancho)) : null;
    if ('merma_pct' in b) out.merma_pct = num(b.merma_pct) != null ? Math.max(0, Math.min(100, num(b.merma_pct))) : null;
    if ('kg_pieza' in b) out.kg_pieza = num(b.kg_pieza) != null ? Math.max(0, num(b.kg_pieza)) : null;
    if ('m2_pieza' in b) out.m2_pieza = num(b.m2_pieza) != null ? Math.max(0, num(b.m2_pieza)) : null;
    if ('nota' in b) out.nota = texto(b.nota, 300);
    if ('orden' in b) out.orden = Math.max(0, Math.round(num(b.orden) ?? 0));
    return out;
  };
  app.post('/api/presupuesto-partidas/:id/despiece', ver, asyncH(async (req, res) => {
    const pa = await dePartida(Number(req.params.id));
    const b = req.body || {};
    const tipo = b.tipo === 'merma' ? 'merma' : 'pieza';
    let catalogoId = num(b.catalogo_id) || null;
    let concepto = texto(b.concepto, 300);
    if (tipo === 'pieza' && catalogoId) {
      const { rows: [c] } = await query('SELECT id, nombre FROM catalogo WHERE id = $1', [catalogoId]);
      if (!c) throw fallo(400, 'Ese material no está en la lista');
      concepto = concepto || c.nombre;
    }
    if (!concepto) concepto = tipo === 'merma' ? 'Recortes y despuntes' : '(sin concepto)';
    const { rows: [m] } = await query('SELECT COALESCE(max(orden), -1) + 1 AS n FROM presupuesto_despiece WHERE partida_id = $1', [pa.id]);
    const d = { grupo: texto(b.grupo, 120), uds: Math.max(0, num(b.uds) ?? 1), longitud: num(b.longitud), ancho: num(b.ancho),
      merma_pct: tipo === 'merma' ? (num(b.merma_pct) ?? 15) : null, nota: texto(b.nota, 300) };
    const { rows: [r] } = await query(`INSERT INTO presupuesto_despiece (partida_id, tipo, grupo, catalogo_id, concepto, uds, longitud, ancho, merma_pct, nota, orden, kg_pieza, m2_pieza)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
    [pa.id, tipo, d.grupo, catalogoId, concepto, d.uds, d.longitud, d.ancho, d.merma_pct, d.nota, m.n, num(b.kg_pieza), num(b.m2_pieza)]);
    await medicionDesdeDespiece(pa.id); await tocar(pa.presupuesto_id);
    res.json({ ...(await cargar(pa.presupuesto_id)), despiece_nuevo: r.id });
  }));
  app.put('/api/presupuesto-despiece/:id', ver, asyncH(async (req, res) => {
    const { rows: [d] } = await query(`SELECT d.*, pp.presupuesto_id, p.estado FROM presupuesto_despiece d
                                         JOIN presupuesto_partidas pp ON pp.id = d.partida_id JOIN presupuestos p ON p.id = pp.presupuesto_id WHERE d.id = $1`, [req.params.id]);
    if (!d) throw fallo(404, 'No encontrado'); editable(d);
    const b = req.body || {};
    const campos = campoD(b, d);
    if ('catalogo_id' in b) {
      const cid = num(b.catalogo_id) || null;
      if (cid) { const { rows: [c] } = await query('SELECT id, nombre FROM catalogo WHERE id = $1', [cid]); if (!c) throw fallo(400, 'Ese material no está en la lista'); campos.catalogo_id = cid; if (!('concepto' in b)) campos.concepto = c.nombre; }
      else campos.catalogo_id = null;
    }
    const claves = Object.keys(campos);
    if (claves.length) {
      await query(`UPDATE presupuesto_despiece SET ${claves.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1`, [d.id, ...claves.map((k) => campos[k])]);
    }
    await medicionDesdeDespiece(d.partida_id); await tocar(d.presupuesto_id);
    res.json(await cargar(d.presupuesto_id));
  }));
  app.delete('/api/presupuesto-despiece/:id', ver, asyncH(async (req, res) => {
    const { rows: [d] } = await query(`SELECT d.*, pp.presupuesto_id, p.estado FROM presupuesto_despiece d
                                         JOIN presupuesto_partidas pp ON pp.id = d.partida_id JOIN presupuestos p ON p.id = pp.presupuesto_id WHERE d.id = $1`, [req.params.id]);
    if (!d) throw fallo(404, 'No encontrado'); editable(d);
    await query('DELETE FROM presupuesto_despiece WHERE id = $1', [d.id]);
    await medicionDesdeDespiece(d.partida_id); await tocar(d.presupuesto_id);
    res.json(await cargar(d.presupuesto_id));
  }));

  app.post('/api/presupuesto-partidas/:id/lineas', ver, asyncH(async (req, res) => {
    const pa = await dePartida(Number(req.params.id));
    const l = await lineaNueva({ ...(req.body || {}), usuarioId: req.usuario.id, esperar_web: 6000 });
    const { rows: [n] } = await query('SELECT COALESCE(max(orden), -1) AS o FROM presupuesto_lineas WHERE partida_id = $1', [pa.id]);
    await insertarLinea({ query }, pa.id, l, n.o + 1);
    await tocar(pa.presupuesto_id); res.status(201).json(await cargar(pa.presupuesto_id));
  }));
  app.put('/api/presupuesto-lineas/:id', ver, asyncH(async (req, res) => {
    const l = await deLinea(Number(req.params.id)); const b = req.body || {};
    const sets = []; const vals = [l.id]; const poner = (k, v) => { vals.push(v); sets.push(`${k} = $${vals.length}`); };
    if ('concepto' in b) { const t = texto(b.concepto, 300); if (!t) throw fallo(400, 'Falta el concepto'); poner('concepto', t); }
    if ('por_ud' in b) { const v = num(b.por_ud); if (v == null || v < 0) throw fallo(400, 'Cantidad no válida'); poner('por_ud', v); }
    if ('nota' in b) poner('nota', texto(b.nota, 500));
    if ('calculo' in b) {   // Σ kg / Σ m² de los perfiles (galvanizado, pintura) o cantidad a mano
      const c = ['kg_perfiles', 'm2_perfiles', 'l_pintura', 'x_m2'].includes(b.calculo) && l.tipo !== 'material' && (['auxiliar', 'subcontrata'].includes(l.tipo) || b.calculo === 'x_m2') ? b.calculo : null;
      poner('calculo', c);
      if (c === 'x_m2') { if (!('por_ud' in b)) poner('por_ud', 0.1); }   // por_ud = h/m² (la unidad no cambia)
      else if (c === 'l_pintura') { poner('unidad', 'l'); if (!('por_ud' in b)) poner('por_ud', 0.2); }   // por_ud = consumo l/m²
      else if (c) { poner('unidad', c === 'kg_perfiles' ? 'kg' : 'm2'); poner('por_ud', 1); }
      l.calculo = c;
    }
    if ('unidad' in b && !l.calculo) {
      // al cambiar de unidad, la cantidad y el precio se pasan a la nueva (si es un material con equivalencias)
      const u = texto(b.unidad, 12) || 'ud';
      const deLista = l.tipo === 'material' && l.catalogo_id;
      const eq = l.tipo === 'material' ? await U.equivalencias(l.catalogo_id, l.concepto, l.unidad) : null;
      if (deLista && U.unidad(u) !== U.unidad(l.unidad)) {
        // un material de la lista solo se mide en SUS unidades (kg, ml, barra, m2...), nunca en cualquier cosa
        const f = eq?.factores || {};
        /* Si el material no tiene ni peso ni medida, no hay equivalencia que respetar: se deja cambiar la unidad
           tal cual (el precio se queda como está). Es el caso de un «acero laminado» genérico en una partida
           medida en kg, donde la línea tiene que ir en kg y el artículo no sabe nada de geometría. */
        const otras = Object.keys(f).filter((k) => k !== U.unidad(l.unidad));
        if (!otras.length) { poner('unidad_ver', null); }   // no hay equivalencia que respetar: se cambia y ya
        else if (!f[U.unidad(u)] || !f[U.unidad(l.unidad)]) throw fallo(400, `No sé pasar «${l.concepto}» de ${l.unidad} a ${u}: falta su peso o su medida en la ficha del material`);
        else {
        const c2 = U.convertirCantidad(Number(l.por_ud), l.unidad, u, f);
        if (c2 != null && !('por_ud' in b) && !('cantidad_total' in b)) poner('por_ud', +c2.toFixed(4));
        if (l.precio != null && !('precio' in b)) { const p2 = U.convertirPrecio(Number(l.precio), l.unidad, u, f); if (p2 != null) poner('precio', +p2.toFixed(4)); }
        poner('unidad_ver', null);
        }
      } else if (!deLista && l.precio != null && l.tipo === 'material' && !('precio' in b)) {
        const p = eq ? U.convertirPrecio(Number(l.precio), l.unidad, u, eq.factores) : null; if (p != null) poner('precio', +p.toFixed(4));
      }
      poner('unidad', deLista ? (U.unidad(u) || u) : u);
    }
    // la cantidad se puede escribir en total (lo que se mide en obra) en vez de por unidad de partida
    if ('cantidad_total' in b && !l.calculo) {
      const v = num(b.cantidad_total); if (v == null || v < 0) throw fallo(400, 'Cantidad no válida');
      if (!(Number(l.medicion) > 0)) throw fallo(400, 'La partida no tiene medición: ponla primero');
      poner('por_ud', +(v / Number(l.medicion)).toFixed(4));
    }
    // unidad en la que se escribe / se ve el precio (kg, t, barra…): se convierte con las equivalencias
    const uLinea = 'unidad' in b && !l.calculo ? (texto(b.unidad, 12) || 'ud') : l.unidad;
    let uPre = 'precio_unidad' in b ? (U.unidad(b.precio_unidad) || null) : null;
    if (uPre === U.unidad(uLinea)) uPre = null;
    if ('precio_unidad' in b) poner('unidad_ver', U.unidad(b.precio_unidad) || null);   // también la de la línea: así no se aplica el €/kg de serie
    if ('precio' in b) {   // escrito a mano: estimado
      let v = num(b.precio); if (v != null && (v < 0 || v > 1e7)) throw fallo(400, 'Precio no válido');
      let info = { aviso: 'Escrito a mano' };
      if (v != null && uPre) {
        const eq = await U.equivalencias(l.catalogo_id, l.concepto, uLinea);
        const p2 = eq ? U.convertirPrecio(v, uPre, uLinea, eq.factores) : null;
        if (p2 == null) throw fallo(400, `No sé pasar de €/${uPre} a €/${uLinea} en este material: falta su peso o medida`);
        info = { aviso: `Escrito a mano: ${String(v).replace('.', ',')} €/${uPre}`, cotizado: { precio: v, unidad: uPre } }; v = +p2.toFixed(4);
      }
      poner('precio', v); poner('estado_precio', 'estimado'); poner('fuente', v == null ? null : 'manual'); poner('precio_info', JSON.stringify(info));
    }
    // el importe también se puede escribir: de ahí sale el precio unitario (queda estimado)
    if ('importe' in b && !l.calculo && !('precio' in b)) {
      const v = num(b.importe); if (v == null || v < 0) throw fallo(400, 'Importe no válido');
      const cu = 'cantidad_total' in b ? num(b.cantidad_total) : ('por_ud' in b ? num(b.por_ud) : Number(l.por_ud)) * Number(l.medicion);
      if (!(cu > 0)) throw fallo(400, 'Pon antes la cantidad');
      poner('precio', +(v / cu).toFixed(4)); poner('estado_precio', 'estimado'); poner('fuente', 'manual');
      poner('precio_info', JSON.stringify({ aviso: `Escrito a mano: ${String(v).replace('.', ',')} € de importe` }));
    }
    // otro material de la lista (o uno nuevo que se añade): cantidad pasada a su unidad y su precio de la lista
    if (l.tipo === 'material' && (b.catalogo_id || b.nuevo_material || ('concepto' in b && !l.catalogo_id))) {
      let cid = Number(b.catalogo_id) || null;
      if (!cid && b.nuevo_material) cid = (await require('./catalogo').crearMaterial({ nombre: b.nuevo_material, usuarioId: req.usuario.id })).id;
      if (!cid) cid = (await require('./presupuestos-ia').emparejar(texto(b.concepto, 300)))?.id || (await require('./catalogo').crearMaterial({ nombre: b.concepto, usuarioId: req.usuario.id })).id;
      const { rows: [c] } = await query('SELECT id, nombre, unidad FROM catalogo WHERE id = $1', [cid]);
      if (!c) throw fallo(400, 'Material no encontrado en la lista');
      const eqN = await U.deCatalogo(c.id); const eqV = await U.equivalencias(l.catalogo_id, l.concepto, l.unidad);
      const uN = eqN?.base || U.unidad(c.unidad) || 'ud';
      // la cantidad: de la unidad que tenía a la del material (por kg si hace falta)
      let cant = Number(l.por_ud);
      if (U.unidad(l.unidad) !== uN) {
        const kg = eqV ? U.convertirCantidad(cant, l.unidad, 'kg', eqV.factores) : null;
        const c2 = eqN ? (U.convertirCantidad(cant, l.unidad, uN, eqN.factores) ?? (kg != null ? U.convertirCantidad(kg, 'kg', uN, eqN.factores) : null)) : null;
        if (c2 != null) cant = +c2.toFixed(4);
      }
      const ix = sets.findIndex((x) => x.startsWith('concepto ='));
      if (ix >= 0) vals[ix + 1] = c.nombre; else poner('concepto', c.nombre);
      poner('catalogo_id', c.id); poner('unidad', uN); if (!('por_ud' in b)) poner('por_ud', cant); poner('unidad_ver', null);
      if (!('precio' in b)) {
        await require('./tarifas').alDia(c.id, { esperar: 6000 }).catch(() => null);
        const pm = await precioMaterial(c.id, uN, c.nombre);
        poner('precio', pm.precio); poner('estado_precio', pm.estado_precio); poner('fuente', pm.fuente); poner('precio_info', JSON.stringify(pm.precio_info || null));
      }
    }
    if ('tarifa_id' in b && ['mano_obra', 'maquinaria'].includes(l.tipo)) {
      const pt = await precioTarifa(b.tarifa_id); if (!pt) throw fallo(400, 'No está en la tarifa');
      poner('tarifa_id', pt.t.id); poner('concepto', pt.t.nombre); poner('unidad', pt.t.unidad || 'h'); poner('precio', pt.precio); poner('estado_precio', pt.estado_precio); poner('fuente', 'tarifa'); poner('precio_info', JSON.stringify(pt.precio_info));
    }
    if (sets.length) await query(`UPDATE presupuesto_lineas SET ${sets.join(', ')} WHERE id = $1`, vals);
    if ('precio' in b || b.catalogo_id || b.nuevo_material) await precioALista(l.id).catch((e) => console.warn('precio a la lista', e.message));
    // lo corregido a mano queda anotado en el presupuesto (de ahí aprende: unidad mal puesta, cantidad, material cambiado)
    if (sets.length) {
      const base = { partida: l.partida_nombre, partida_unidad: l.partida_unidad, linea: l.concepto };
      const nu = sets.findIndex((x) => x.startsWith('unidad =')); const npu = sets.findIndex((x) => x.startsWith('por_ud ='));
      if (nu >= 0 && U.unidad(vals[nu + 1]) !== U.unidad(l.unidad)) await anotar(l.presupuesto_id, { ...base, campo: 'unidad de la línea', antes: l.unidad, despues: vals[nu + 1] });
      if (npu >= 0 && Math.abs(Number(vals[npu + 1]) - Number(l.por_ud)) > 1e-6 && nu < 0) {
        await anotar(l.presupuesto_id, { ...base, campo: `cantidad por ${l.partida_unidad}`, antes: `${Number(l.por_ud)} ${l.unidad}`, despues: `${Number(vals[npu + 1])} ${l.unidad}` });
      }
      if ((b.catalogo_id || b.nuevo_material) && l.concepto) {
        const nc = sets.findIndex((x) => x.startsWith('concepto ='));
        if (nc >= 0 && vals[nc + 1] !== l.concepto) await anotar(l.presupuesto_id, { ...base, campo: 'material', antes: l.concepto, despues: vals[nc + 1] });
      }
    }
    // mano de obra / maquinaria corregida a mano: proponer fijarla en la tarifa
    let sugerencia = null;
    if ('precio' in b && l.tarifa_id && num(b.precio) != null) {
      const t = (await require('./tarifa').datos()); const x = [...t.mano_obra, ...t.maquinaria].find((y) => y.id === l.tarifa_id);
      if (x && Math.abs((x.coste_efectivo ?? 0) - num(b.precio)) > 0.005) sugerencia = { tarifa_id: x.id, nombre: x.nombre, clase: x.clase, unidad: x.unidad, actual: x.coste_efectivo, nuevo: num(b.precio) };
    }
    await tocar(l.presupuesto_id); res.json({ ...(await cargar(l.presupuesto_id)), sugerencia_tarifa: sugerencia });
  }));
  // Fijar en la tarifa el coste corregido en un presupuesto: { tarifa_id, coste }
  app.post('/api/presupuestos/tarifa-desde-linea', ver, asyncH(async (req, res) => {
    const id = Number(req.body?.tarifa_id); const c = num(req.body?.coste);
    if (!id || c == null || c < 0) throw fallo(400, 'Datos no válidos');
    const { rows: [t] } = await query('SELECT clase FROM tarifa WHERE id = $1', [id]);
    if (!t) throw fallo(404, 'No está en la tarifa');
    await query(`UPDATE tarifa SET ${t.clase === 'mano_obra' ? 'coste_presupuesto' : 'coste_manual'} = $2, cambiado_por = $3, cambiado_en = now() WHERE id = $1`, [id, c, req.usuario.id]);
    res.json({ ok: true });
  }));
  app.delete('/api/presupuesto-lineas/:id', ver, asyncH(async (req, res) => {
    const l = await deLinea(Number(req.params.id));
    await query('DELETE FROM presupuesto_lineas WHERE id = $1', [l.id]);
    await tocar(l.presupuesto_id); res.json(await cargar(l.presupuesto_id));
  }));

  // Aplicar la oferta recibida a una línea pedida: { sp_id } (si no, la más barata)
  const aplicar = async (l, spId) => {
    const { rows } = await query(`SELECT sp2.precio::float AS precio, sp.id AS sp_id, pr.nombre AS proveedor, s.codigo, sp2.precio_cotizado::float AS precio_cotizado, sp2.unidad_cotizada
                                    FROM solicitud_precios sp2 JOIN solicitud_proveedores sp ON sp.id = sp2.sp_id JOIN proveedores pr ON pr.id = sp.proveedor_id
                                    JOIN solicitudes_precio s ON s.id = sp.solicitud_id
                                   WHERE sp2.linea_id = $1 AND sp2.precio IS NOT NULL ${spId ? 'AND sp.id = $2' : ''} ORDER BY sp2.precio LIMIT 1`, spId ? [l.sol_linea_id, spId] : [l.sol_linea_id]);
    const o = rows[0]; if (!o) return false;
    await query(`UPDATE presupuesto_lineas SET precio = $2, estado_precio = 'real', fuente = 'oferta', precio_info = $3 WHERE id = $1`,
      [l.id, o.precio, JSON.stringify({ proveedor: o.proveedor, fecha: new Date().toISOString().slice(0, 10), dias: 0, sp_id: o.sp_id, sol_codigo: o.codigo,
        cotizo: o.unidad_cotizada ? { precio: o.precio_cotizado, unidad: o.unidad_cotizada } : null })]);
    return true;
  };
  app.post('/api/presupuesto-lineas/:id/aplicar', ver, asyncH(async (req, res) => {
    const l = await deLinea(Number(req.params.id));
    if (!l.sol_linea_id || !(await aplicar(l, num(req.body?.sp_id)))) throw fallo(400, 'Todavía no hay ninguna oferta confirmada para esta línea');
    await tocar(l.presupuesto_id); res.json(await cargar(l.presupuesto_id));
  }));
  app.post('/api/presupuestos/:id/aplicar-todos', ver, asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const { rows: [p] } = await query('SELECT * FROM presupuestos WHERE id = $1', [id]); editable(p);
    const { rows } = await query(`SELECT l.* FROM presupuesto_lineas l JOIN presupuesto_partidas pp ON pp.id = l.partida_id WHERE pp.presupuesto_id = $1 AND l.estado_precio = 'solicitado' AND l.sol_linea_id IS NOT NULL`, [id]);
    let n = 0; for (const l of rows) if (await aplicar(l)) n++;
    await tocar(id); res.json({ ...(await cargar(id)), aplicados: n });
  }));

  // Volver a coger los precios de la lista y de la tarifa (no toca lo escrito a mano ni lo pedido)
  app.post('/api/presupuestos/:id/actualizar-precios', ver, asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const { rows: [p] } = await query('SELECT * FROM presupuestos WHERE id = $1', [id]); editable(p);
    /* «solo_huecos» rellena únicamente las líneas que no tienen precio: no pisa nada, solo tapa agujeros, así
       que se puede lanzar solo al abrir el presupuesto. Sin él, repasa también lo que vino de la lista y de la
       tarifa (que es lo que hace el botón, a mano y a propósito). */
    const soloHuecos = req.body?.solo_huecos === true;
    const { rows } = await query(`SELECT l.* FROM presupuesto_lineas l JOIN presupuesto_partidas pp ON pp.id = l.partida_id
                                   WHERE pp.presupuesto_id = $1 AND ${soloHuecos ? 'l.precio IS NULL' : "(l.fuente IN ('lista', 'tarifa') OR (l.fuente IS NULL AND l.precio IS NULL))"}`, [id]);
    const td = await tarifa.datos(); let n = 0;
    for (const l of rows) {
      let r = null;
      if (l.tipo === 'material') r = await precioMaterial(l.catalogo_id, l.unidad, l.concepto);
      else if (l.tarifa_id) { const pt = await precioTarifa(l.tarifa_id, td); if (pt) { const { t, ...rest } = pt; r = rest; } }
      if (!r || (r.precio == null && l.precio != null)) continue;
      if (r.precio !== (l.precio == null ? null : Number(l.precio)) || r.estado_precio !== l.estado_precio) n++;
      await query('UPDATE presupuesto_lineas SET precio = $2, estado_precio = $3, fuente = $4, precio_info = $5 WHERE id = $1', [l.id, r.precio, r.estado_precio, r.fuente, JSON.stringify(r.precio_info)]);
    }
    await tocar(id); res.json({ ...(await cargar(id)), cambiados: n });
  }));

  // Pedir precio de líneas de material a proveedores: petición de precio «para presupuestar» en Compras
  // { linea_ids, proveedor_ids, responder_antes, notas }
  // las del mismo material y unidad van juntas en una sola línea de la petición
  const agrupar = (lineas) => {
    const grupos = new Map();
    for (const l of lineas) { const k = `${l.catalogo_id || l.concepto}|${U.unidad(l.unidad)}`; if (!grupos.has(k)) grupos.set(k, []); grupos.get(k).push(l); }
    return grupos;
  };
  /* Antes de mandarla: qué se le va a pedir de verdad a cada proveedor. Es donde se ve que «818 ml de tubo» van
     a salir como «137 barras de 6 ml», y también dónde falta el dato para poder convertirlo. */
  app.post('/api/presupuestos/:id/pedir-precio/previo', ver, asyncH(async (req, res) => {
    const p = await cargar(Number(req.params.id));
    if (!p) throw fallo(404, 'Presupuesto no encontrado');
    const ids = new Set((req.body?.linea_ids || []).map(Number));
    const lineas = p.capitulos.flatMap((c) => c.partidas.flatMap((pa) => pa.lineas.filter((l) => ids.has(l.id))));
    const R = require('./reglas-pedido');
    const out = {};
    for (const ls of agrupar(lineas).values()) {
      const cant = +ls.reduce((s, l) => s + l.cantidad_total, 0).toFixed(3);
      const regla = ls[0].catalogo_id ? await R.de(ls[0].catalogo_id).catch(() => null) : null;
      const ped = regla ? await R.paraPedir({ catalogoId: ls[0].catalogo_id, concepto: ls[0].concepto, cantidad: cant, unidad: ls[0].unidad }).catch(() => null) : null;
      // hay regla pero no se ha podido convertir: casi siempre porque nadie ha dicho el largo de la barra
      const falta = regla && !ped && regla.formato === 'barra' ? 'no sé el largo de las barras de este material: ponlo en su familia (⚙ Categorías › Cómo se pide)'
        : regla && !ped && regla.formato === 'chapa' ? 'no sé el formato de esta chapa: ponlo en su familia (⚙ Categorías › Cómo se pide)' : null;
      for (const l of ls) out[l.id] = { junto: ls.length > 1 ? cant : null, texto: ped?.texto || null, nota: ped?.nota || null, falta, viene_de: regla?.viene_de || null };
    }
    res.json(out);
  }));
  app.post('/api/presupuestos/:id/pedir-precio', ver, asyncH(async (req, res) => {
    const id = Number(req.params.id); const b = req.body || {};
    const p = await cargar(id); editable(p);
    const ids = new Set((b.linea_ids || []).map(Number));
    const provs = [...new Set((b.proveedor_ids || []).map(Number).filter(Number.isInteger))].slice(0, 20);
    if (!provs.length) throw fallo(400, 'Elige al menos un proveedor');
    const lineas = p.capitulos.flatMap((c) => c.partidas.flatMap((pa) => pa.lineas.filter((l) => ids.has(l.id)).map((l) => ({ ...l, partida: pa }))));
    if (!lineas.length) throw fallo(400, 'Marca alguna línea');
    /* Pedir precio de «0 kg de galvanizado» es gastarle el tiempo al proveedor y volver sin precio. Pasa con las
       partidas medidas en ud, que no tienen kg calculados, y nadie se da cuenta hasta que el galvanizador contesta
       preguntando qué quieres. Aquí se para: la cantidad se arregla en la partida, no en la petición. */
    const cero = lineas.filter((l) => !(Number(l.cantidad_total) > 0));
    if (cero.length) {
      throw fallo(400, `No se puede pedir precio con cantidad 0: ${cero.slice(0, 4).map((l) => `«${l.concepto}» en ${l.partida.codigo || l.partida.nombre}`).join(', ')}${cero.length > 4 ? ` y ${cero.length - 4} más` : ''}. `
        + 'Pon la cantidad en la partida (si sale de Σ kg de los perfiles, la partida no tiene perfiles con peso) o desmárcala de la petición.');
    }
    const grupos = agrupar(lineas);
    const sid = await tx(async (c) => {
      const codigo = await require('./solicitudes').siguienteCodigo(c);
      const fecha = /^\d{4}-\d{2}-\d{2}$/.test(b.responder_antes || '') ? b.responder_antes : null;
      const { rows: [s] } = await c.query(`INSERT INTO solicitudes_precio (codigo, responder_antes, notas, creado_por, motivo, presupuesto_id) VALUES ($1,$2,$3,$4,'presupuesto',$5) RETURNING id`,
        [codigo, fecha, texto(b.notas, 2000) || `Precio para presupuesto ${p.codigo}`, req.usuario.id, id]);
      let i = 0;
      for (const ls of grupos.values()) {
        const cant = ls.reduce((s, l) => s + l.cantidad_total, 0);
        /* El proveedor vende barras y chapas, no metros lineales: se le pide en unidades enteras según la regla
           de su familia, y se le enseña también lo que se necesita, que es lo que explica la cantidad. */
        const ped = await require('./reglas-pedido').paraPedir({ catalogoId: ls[0].catalogo_id, concepto: ls[0].concepto, cantidad: +cant.toFixed(3), unidad: ls[0].unidad }).catch(() => null);
        const { rows: [sl] } = await c.query(`INSERT INTO solicitud_lineas (solicitud_id, catalogo_id, descripcion, cantidad, unidad, orden, pedido_cantidad, pedido_unidad, pedido_nota, pedido_texto) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
          [s.id, ls[0].catalogo_id, ls[0].concepto, +cant.toFixed(3), ls[0].unidad, i++, ped?.cantidad ?? null, ped?.unidad ?? null, ped?.nota ?? null, ped?.texto ?? null]);
        for (const l of ls) await c.query(`UPDATE presupuesto_lineas SET sol_linea_id = $2, estado_precio = 'solicitado' WHERE id = $1`, [l.id, sl.id]);
      }
      for (const pv of provs) await c.query('INSERT INTO solicitud_proveedores (solicitud_id, proveedor_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [s.id, pv]);
      return s.id;
    });
    await tocar(id);
    // { enviar: true }: se manda ya el correo a cada proveedor (PDF + enlace para responder en la plataforma)
    const envio = { enviados: [], sin_correo: [], errores: [] };
    if (b.enviar) {
      const Sol = require('./solicitudes'); const s = await Sol.solicitud(sid);
      for (const pv of s.proveedores) {
        if (!pv.email) { envio.sin_correo.push(pv.proveedor); continue; }
        try { envio.enviados.push(await Sol.enviarAProveedor(sid, pv.id, {}, req)); } catch (e) { envio.errores.push(`${pv.proveedor}: ${e.message}`); }
      }
    }
    res.status(201).json({ ...(await cargar(id)), solicitud_id: sid, envio });
  }));

  // Descuento por encima del límite: pedir aprobación · aprobar / no aprobar (permiso aprobar_descuentos)
  const N = () => require('./notificaciones');
  app.post('/api/presupuestos/:id/descuento/pedir', ver, asyncH(async (req, res) => {
    const id = Number(req.params.id); const p = await cargar(id); editable(p);
    if (!p.dto_necesita) throw fallo(400, 'Este descuento no necesita aprobación');
    await query('UPDATE presupuestos SET dto_pedido_en = now(), dto_pedido_por = $2, dto_respuesta = NULL WHERE id = $1', [id, req.usuario.id]);
    await query(`INSERT INTO presupuesto_eventos (presupuesto_id, clase, texto) VALUES ($1, 'aviso', $2)`, [id, `Se pide aprobar un descuento del ${fmtPct(p.dto_max_pct)} % (${req.usuario.nombre})${p.dto_motivo ? `: ${p.dto_motivo}` : ''}`]).catch(() => {});
    N().avisarLuego(N().conPermiso('aprobar_descuentos'), 'presupuesto_dto', { titulo: `Descuento del ${fmtPct(p.dto_max_pct)} % por aprobar`, cuerpo: `${p.codigo} · ${p.cliente || p.titulo} · ${eurTxt(p.venta)} sin IVA, margen ${p.margen_real_pct ?? '—'} %${p.dto_motivo ? ` · ${p.dto_motivo}` : ''}`, url: `/presupuestos.html?id=${id}`, tag: `pz-dto-${id}` });
    res.json(await cargar(id));
  }));
  app.post('/api/presupuestos/:id/descuento/decidir', auth.permiso('aprobar_descuentos'), asyncH(async (req, res) => {
    const id = Number(req.params.id); const p = await cargar(id); editable(p); const b = req.body || {};
    const nota = texto(b.nota, 300);
    if (b.ok) await query('UPDATE presupuestos SET dto_aprobado_pct = $2, dto_aprobado_por = $3, dto_aprobado_en = now(), dto_pedido_en = NULL, dto_respuesta = $4 WHERE id = $1', [id, p.dto_max_pct, req.usuario.id, nota]);
    else { if (!nota) throw fallo(400, 'Di el motivo'); await query('UPDATE presupuestos SET dto_pedido_en = NULL, dto_respuesta = $2 WHERE id = $1', [id, `No aprobado: ${nota}`]); }
    await query(`INSERT INTO presupuesto_eventos (presupuesto_id, clase, texto) VALUES ($1, 'aviso', $2)`, [id, `${b.ok ? '✔ Descuento aprobado' : '✕ Descuento no aprobado'} (${fmtPct(p.dto_max_pct)} %) por ${req.usuario.nombre}${nota ? `: ${nota}` : ''}`]).catch(() => {});
    if (p.dto_pedido_por) N().avisarLuego([p.dto_pedido_por], 'presupuesto_dto', { titulo: `${b.ok ? '✔ Aprobado' : '✕ No aprobado'}: descuento de ${p.codigo}`, cuerpo: `${fmtPct(p.dto_max_pct)} % · ${req.usuario.nombre}${nota ? ` · ${nota}` : ''}`, url: `/presupuestos.html?id=${id}`, tag: `pz-dto-${id}` });
    res.json(await cargar(id));
  }));
  app.get('/api/presupuestos-ajustes', ver, asyncH(async (req, res) => res.json(await ajustesP())));
  app.put('/api/presupuestos-ajustes', auth.permiso('aprobar_descuentos', 'usuarios'), asyncH(async (req, res) => {
    const b = req.body || {}; const nuevo = await ajustesP();
    if ('dto_limite' in b) { const v = num(b.dto_limite); if (v == null || v < 0 || v > 100) throw fallo(400, 'El límite va de 0 a 100 %'); nuevo.dto_limite = v; }
    if ('correos_casa' in b) {
      const l = String(b.correos_casa || '').toLowerCase().split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);
      for (const x of l) if (!/^@?[a-z0-9._%+-]*@?[a-z0-9.-]+\.[a-z]{2,}$/.test(x)) throw fallo(400, `«${x}» no es un correo ni un dominio`);
      nuevo.correos_casa = l.join(', ').slice(0, 2000);
    }
    await query(`INSERT INTO ajustes (clave, valor) VALUES ('presupuestos', $1) ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor`, [JSON.stringify(nuevo)]);
    res.json(nuevo);
  }));

  // Peticiones de este presupuesto abiertas y sin enviar a algún proveedor · enviarlas todas por correo
  const sinEnviar = (id) => query(`SELECT s.id AS solicitud_id, s.codigo, sp.id AS sp_id, pr.nombre AS proveedor, pr.email
      FROM solicitudes_precio s JOIN solicitud_proveedores sp ON sp.solicitud_id = s.id JOIN proveedores pr ON pr.id = sp.proveedor_id
     WHERE s.presupuesto_id = $1 AND s.estado = 'abierta' AND sp.enviado_en IS NULL ORDER BY s.id, pr.nombre`, [id]).then((r) => r.rows);
  app.get('/api/presupuestos/:id/peticiones-sin-enviar', ver, asyncH(async (req, res) => res.json(await sinEnviar(Number(req.params.id)))));
  app.post('/api/presupuestos/:id/enviar-peticiones', ver, asyncH(async (req, res) => {
    const envio = { enviados: [], sin_correo: [], errores: [] }; const Sol = require('./solicitudes');
    for (const x of await sinEnviar(Number(req.params.id))) {
      if (!x.email) { envio.sin_correo.push(x.proveedor); continue; }
      try { envio.enviados.push(await Sol.enviarAProveedor(x.solicitud_id, x.sp_id, {}, req)); } catch (e) { envio.errores.push(`${x.proveedor}: ${e.message}`); }
    }
    res.json({ envio });
  }));

  // Proveedores sugeridos para unas líneas: los que ya han dado precio de esos materiales, luego el resto
  app.get('/api/presupuestos/:id/proveedores-sugeridos', ver, asyncH(async (req, res) => {
    const ids = String(req.query.catalogo || '').split(',').map(Number).filter(Number.isInteger);
    const { rows } = await query(`SELECT pr.id, pr.nombre, pr.email, count(p.id)::int AS precios
                                    FROM proveedores pr LEFT JOIN precios p ON p.proveedor_id = pr.id AND p.catalogo_id = ANY($1)
                                   WHERE pr.activo AND NOT COALESCE(pr.transportista, false) GROUP BY pr.id ORDER BY count(p.id) DESC, pr.nombre`, [ids]);
    res.json(rows);
  }));

  // Buscar material del catálogo con su precio (para añadir líneas)
  app.get('/api/presupuestos-sugerir', ver, asyncH(async (req, res) => {
    const lista = await require('./catalogo').buscarCatalogo(req.query.q, 'material', 10);
    const out = [];
    for (const c of lista) {
      const m = await U.deCatalogo(c.id);
      const u = m?.base || U.unidad(c.unidad) || 'ud';
      const pr = await precioMaterial(c.id, u, c.nombre);
      out.push({ ...c, unidad_base: u, equiv: m ? U.explicar(m) : '', ...pr });
    }
    res.json(out);
  }));

  // Partidas de otros presupuestos para copiar
  app.get('/api/presupuestos-partidas-buscar', ver, asyncH(async (req, res) => {
    const q = String(req.query.q || '').trim().slice(0, 80);
    const { rows } = await query(`SELECT pp.id, pp.codigo, pp.nombre, pp.unidad, p.codigo AS presupuesto, p.titulo,
                                         (SELECT count(*)::int FROM presupuesto_lineas l WHERE l.partida_id = pp.id) AS lineas
                                    FROM presupuesto_partidas pp JOIN presupuestos p ON p.id = pp.presupuesto_id
                                   WHERE p.estado <> 'anulado' AND ($1 = '' OR (pp.nombre || ' ' || COALESCE(pp.descripcion, '')) ILIKE '%' || $1 || '%')
                                   ORDER BY p.cambiado DESC, pp.orden LIMIT 30`, [q]);
    res.json(rows);
  }));

  app.get('/api/presupuestos/:id/pdf', ver, asyncH(async (req, res) => {
    const p = await cargar(Number(req.params.id));
    if (!p) throw fallo(404, 'Presupuesto no encontrado');
    const det = req.query.detallado === '1'; const int = req.query.interno === '1';
    if (int && !auth.tiene(req.usuario, 'costes') && !auth.tiene(req.usuario, 'presupuestos')) throw fallo(403, 'Sin permiso');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${req.query.descargar ? 'attachment' : 'inline'}; filename="${p.codigo}${int ? '-interno-costes' : det ? '-detallado' : ''}.pdf"`);
    (await pdf(p, det, int)).pipe(res);
  }));
}

// Una vez: los materiales de la lista que estaban en otra unidad (p. ej. perfiles en kg) pasan a la del material,
// convirtiendo cantidad y precio; el precio se sigue viendo en la unidad que tenía (€/kg).
async function normalizarUnidades() {
  const { rows: [h] } = await query(`SELECT 1 FROM ajustes WHERE clave = 'migr_pres_unidades'`);
  if (h) return preciosAntiguosALista();
  const { rows } = await query(`SELECT id, catalogo_id, unidad, por_ud::float AS por_ud, precio::float AS precio FROM presupuesto_lineas WHERE tipo = 'material' AND catalogo_id IS NOT NULL AND calculo IS NULL`);
  let n = 0;
  for (const l of rows) {
    const m = await U.deCatalogo(l.catalogo_id); if (!m || U.unidad(l.unidad) === m.base) continue;
    const c = U.convertirCantidad(l.por_ud, l.unidad, m.base, m.factores); if (c == null) continue;
    const p = l.precio == null ? null : U.convertirPrecio(l.precio, l.unidad, m.base, m.factores);
    await query('UPDATE presupuesto_lineas SET unidad = $2, por_ud = $3, precio = COALESCE($4, precio), unidad_ver = $5 WHERE id = $1', [l.id, m.base, +c.toFixed(4), p == null ? null : +p.toFixed(4), U.unidad(l.unidad)]);
    n++;
  }
  await query(`INSERT INTO ajustes (clave, valor) VALUES ('migr_pres_unidades', $1) ON CONFLICT (clave) DO NOTHING`, [JSON.stringify({ lineas: n })]);
  if (n) console.log(`Presupuestos: ${n} línea(s) de material pasadas a la unidad de su material`);
  await preciosAntiguosALista();
}

// Una vez: los precios ya corregidos a mano en presupuestos pasan a la Lista de precios (origen «presupuesto»)
async function preciosAntiguosALista() {
  const { rows: [h] } = await query(`SELECT 1 FROM ajustes WHERE clave = 'migr_pres_precios_lista'`);
  if (h) return;
  const { rows } = await query(`SELECT id FROM presupuesto_lineas WHERE fuente = 'manual' AND precio IS NOT NULL AND tipo IN ('material', 'auxiliar', 'subcontrata')`);
  for (const l of rows) await precioALista(l.id).catch((e) => console.warn('precio a lista', l.id, e.message));
  await query(`INSERT INTO ajustes (clave, valor) VALUES ('migr_pres_precios_lista', $1) ON CONFLICT (clave) DO NOTHING`, [JSON.stringify({ lineas: rows.length })]);
  if (rows.length) console.log(`Presupuestos: ${rows.length} precio(s) corregido(s) a mano pasados a la Lista de precios`);
}

module.exports = { IVA, ivaDe, enlacesDescarga, lineaNueva, insertarLinea, siguienteCodigo, normalizarUnidades, montar, cargar, precioMaterial, precioTarifa, pdfDe: (p, det) => pdf(p, det, false) };
