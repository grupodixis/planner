/* Contabilidad: plan de cuentas (el de Contasol) y centros de coste.
   · Dos preguntas para cada gasto: QUÉ es (cuenta contable: 601 materias primas, 622 reparaciones, 628 suministros…) y
     PARA QUÉ (centro de coste: un proyecto, la furgoneta 1234-ABC, la sierra, una obra interna, el taller…).
   · Plan de cuentas (`cuentas_contables`): código como en Contasol (622, 6220001…), tipo (gasto, ingreso, proveedor,
     acreedor, cliente, impuesto, inmovilizado), palabras clave para proponerla. Se siembra lo del PGC que se usa aquí.
   · Categorías de centro (`cc_categorias`): Proyectos, Vehículos, Maquinaria, Obras internas, Estructura (y las que se
     añadan). `base` dice cómo nacen sus centros: proyecto (uno por proyecto), vehiculo / maquinaria (uno por vehículo o
     máquina de Recursos), obra y estructura (a mano). `codigo_contable` = departamento de Contasol.
   · Centros (`centros_coste`): código, nombre, `codigo_contable` (subdepartamento). Los de proyectos, vehículos y
     máquinas se crean solos. Una obra interna o el mantenimiento de una máquina se planifican como un proyecto interno
     (`proyectos.interno`, `proyectos.centro_id`): sus OTs, tareas y partes van a ese centro.
   · Propuestas en Facturas y gastos: cuenta (artículo › palabras clave › proveedor › tipo de coste) y centro (proyecto ›
     matrícula › máquina del repuesto › categoría del artículo › Estructura · Taller). */
const { query } = require('./db');
const auth = require('./auth');

const fallo = (s, m) => Object.assign(new Error(m), { status: s });
const texto = (v, n) => (v == null ? null : String(v).trim().slice(0, n) || null);
const plano = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const normMat = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

const TIPOS_CUENTA = { gasto: 'Gasto (6)', ingreso: 'Ingreso (7)', proveedor: 'Proveedor (400)', acreedor: 'Acreedor (410)', cliente: 'Cliente (430)', impuesto: 'Impuestos (47)', inmovilizado: 'Inmovilizado (2)', otra: 'Otra' };
const PGC = [
  ['601', 'Compras de materias primas', 'gasto', ''],
  ['602', 'Compras de otros aprovisionamientos', 'gasto', ''],
  ['600', 'Compras de mercaderías', 'gasto', ''],
  ['607', 'Trabajos realizados por otras empresas', 'gasto', 'lacado, galvanizado, mecanizado, plegado, corte laser, subcontrata, montaje'],
  ['621', 'Arrendamientos y cánones', 'gasto', 'alquiler, arrendamiento, renting, plataforma elevadora, grua'],
  ['622', 'Reparaciones y conservación', 'gasto', 'reparacion, reparar, mantenimiento, revision, neumatico, recambio, repuesto, taller mecanico, cambio de aceite, averia'],
  ['623', 'Servicios de profesionales independientes', 'gasto', 'asesoria, gestoria, notaria, abogado, honorarios, ingenieria, proyecto tecnico'],
  ['624', 'Transportes', 'gasto', 'transporte, flete, naviera, mensajeria, envio'],
  ['625', 'Primas de seguros', 'gasto', 'seguro, poliza, prima'],
  ['626', 'Servicios bancarios y similares', 'gasto', 'comision bancaria, comisiones'],
  ['627', 'Publicidad, propaganda y relaciones públicas', 'gasto', 'publicidad, anuncio, rotulacion'],
  ['628', 'Suministros', 'gasto', 'gasoil, gasoleo, gasolina, diesel, combustible, carburante, adblue, electricidad, agua'],
  ['629', 'Otros servicios', 'gasto', 'material de oficina, papeleria, telefono, telefonia, internet, viaje, dietas, hotel, parking, peaje, limpieza'],
  ['631', 'Otros tributos', 'gasto', 'impuesto de circulacion, ivtm, tasa'],
  ['640', 'Sueldos y salarios', 'gasto', ''],
  ['642', 'Seguridad Social a cargo de la empresa', 'gasto', ''],
  ['681', 'Amortización del inmovilizado material', 'gasto', ''],
  ['700', 'Ventas de mercaderías', 'ingreso', ''],
  ['701', 'Ventas de productos terminados', 'ingreso', ''],
  ['705', 'Prestaciones de servicios', 'ingreso', ''],
  ['400', 'Proveedores', 'proveedor', ''],
  ['410', 'Acreedores por prestaciones de servicios', 'acreedor', ''],
  ['430', 'Clientes', 'cliente', ''],
  ['472', 'Hacienda Pública, IVA soportado', 'impuesto', ''],
  ['477', 'Hacienda Pública, IVA repercutido', 'impuesto', ''],
  ['4751', 'Hacienda Pública, acreedora por retenciones practicadas', 'impuesto', ''],
  ['213', 'Maquinaria', 'inmovilizado', ''],
  ['214', 'Utillaje', 'inmovilizado', ''],
  ['217', 'Equipos para procesos de información', 'inmovilizado', ''],
  ['218', 'Elementos de transporte', 'inmovilizado', ''],
];
// cuenta de gasto por tipo de coste (si no hay otra pista) y por categoría de artículo
const POR_TIPO = { material: '601', maquinaria: '621', subcontratas: '607', otros: '629' };
const POR_CAT_ART = { materia_prima: '601', ferreteria: '602', consumible: '602', epi: '602', repuesto: '622', herramienta: '602', oficina: '629' };
const CATS = [
  ['Proyectos', '🏗', 'proyecto', 'Cada proyecto de cliente es un centro de coste (se crean solos).'],
  ['Vehículos', '🚐', 'vehiculo', 'Cada vehículo de Recursos: combustible, reparaciones, seguros, ITV… (se crean solos).'],
  ['Maquinaria', '⚙', 'maquinaria', 'Cada máquina o equipo de Recursos: reparaciones, repuestos, mantenimiento (se crean solos).'],
  ['Obras internas', '🏢', 'obra', 'Trabajos para la propia empresa: reforma de la nave, estanterías del almacén…'],
  ['Estructura', '🗂', 'estructura', 'Gastos generales: taller, oficina técnica, administración, comercial, almacén.'],
];
const ESTRUCTURA = [['EST-TALLER', 'Taller'], ['EST-OFTEC', 'Oficina técnica'], ['EST-ADMIN', 'Administración'], ['EST-COMERCIAL', 'Comercial'], ['EST-ALMACEN', 'Almacén y logística']];

let cache = null;
const olvidar = () => { cache = null; };
async function datos() {
  if (cache) return cache;
  const [cs, cats] = await Promise.all([query('SELECT * FROM cuentas_contables ORDER BY codigo'), query('SELECT * FROM cc_categorias ORDER BY orden, id')]);
  cache = { cuentas: cs.rows, categorias: cats.rows, porCodigo: new Map(cs.rows.map((c) => [c.codigo, c])) };
  return cache;
}

async function sembrar() {
  const { rows: [n] } = await query('SELECT (SELECT count(*) FROM cuentas_contables)::int AS c, (SELECT count(*) FROM cc_categorias)::int AS k');
  if (!n.c) for (const [codigo, nombre, tipo, claves] of PGC) await query('INSERT INTO cuentas_contables (codigo, nombre, tipo, claves) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [codigo, nombre, tipo, claves || null]);
  if (!n.k) {
    for (const [i, [nombre, icono, base, descripcion]] of CATS.entries()) await query('INSERT INTO cc_categorias (nombre, icono, base, descripcion, orden) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING', [nombre, icono, base, descripcion, (i + 1) * 10]);
    const { rows: [e] } = await query(`SELECT id FROM cc_categorias WHERE base = 'estructura' LIMIT 1`);
    for (const [codigo, nombre] of ESTRUCTURA) await query('INSERT INTO centros_coste (categoria_id, codigo, nombre) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [e.id, codigo, nombre]);
    // categorías de artículos: su cuenta de gasto y, las que no son de proyecto, su centro por defecto
    const { rows: arts } = await query('SELECT id, clave, imputar FROM articulo_categorias');
    const { rows: est } = await query(`SELECT id, codigo FROM centros_coste WHERE codigo IN ('EST-TALLER', 'EST-ADMIN')`);
    for (const a of arts) {
      const cu = POR_CAT_ART[a.clave] ? (await query('SELECT id FROM cuentas_contables WHERE codigo = $1', [POR_CAT_ART[a.clave]])).rows[0]?.id : null;
      const ce = a.imputar === 'proyecto' ? null : est.find((x) => x.codigo === (a.clave === 'oficina' ? 'EST-ADMIN' : 'EST-TALLER'))?.id || null;
      await query('UPDATE articulo_categorias SET cuenta_id = COALESCE(cuenta_id, $2), centro_id = COALESCE(centro_id, $3) WHERE id = $1', [a.id, cu, ce]);
    }
    // lo que estaba como «general» pasa a Estructura · Taller
    const taller = est.find((x) => x.codigo === 'EST-TALLER')?.id;
    if (taller) {
      await query(`INSERT INTO documento_coste_imputaciones (documento_id, linea_id, tipo_coste, centro_id, importe, propuesta, por)
                   SELECT l.documento_id, l.id, 'otros', $1, COALESCE(l.importe, 0), FALSE, 'general'
                     FROM documento_coste_lineas l WHERE l.general AND NOT EXISTS (SELECT 1 FROM documento_coste_imputaciones i WHERE i.linea_id = l.id)`, [taller]);
    }
  }
  olvidar();
  await sincronizar();
  await obrasInternasSinFila().catch((e) => console.error('Obras internas:', e.message));
  await cuentasPendientes().catch((e) => console.error('Cuentas de las líneas:', e.message));
}
// Las líneas de documentos que aún no tienen cuenta contable (las de antes): la que se propondría hoy
async function cuentasPendientes() {
  const { rows } = await query(
    `SELECT l.id, l.concepto, l.es_portes, l.catalogo_id, d.proveedor_id, (SELECT i.tipo_coste FROM documento_coste_imputaciones i WHERE i.linea_id = l.id LIMIT 1) AS tc
       FROM documento_coste_lineas l JOIN documentos_coste d ON d.id = l.documento_id
      WHERE l.cuenta_id IS NULL AND d.tipo <> 'pedido' AND d.estado NOT IN ('descartado', 'duplicado') LIMIT 5000`);
  for (const l of rows) {
    const cat = l.catalogo_id ? await require('./articulo-categorias').deArticulo(l.catalogo_id).catch(() => null) : null;
    const r = await cuentaPara({ concepto: l.concepto, categoriaArt: cat, proveedorId: l.proveedor_id, tipoCoste: l.tc || 'material' });
    if (r) await query('UPDATE documento_coste_lineas SET cuenta_id = $2, cuenta_por = $3 WHERE id = $1 AND cuenta_id IS NULL', [l.id, r.id, l.es_portes ? 'portes' : r.por]);
  }
}

// Centros que nacen solos: uno por proyecto de cliente y uno por vehículo o máquina de Recursos
async function sincronizar() {
  const { categorias } = await datos();
  const cat = (b) => categorias.find((c) => c.base === b)?.id;
  if (cat('proyecto')) {
    await query(`INSERT INTO centros_coste (categoria_id, codigo, nombre, proyecto_id)
                 SELECT $1, p.codigo, p.nombre, p.id FROM proyectos p
                  WHERE NOT p.interno AND NOT EXISTS (SELECT 1 FROM centros_coste c WHERE c.proyecto_id = p.id)
                    AND NOT EXISTS (SELECT 1 FROM centros_coste c WHERE c.codigo = p.codigo)`, [cat('proyecto')]);
    await query(`UPDATE proyectos p SET centro_id = c.id FROM centros_coste c WHERE c.proyecto_id = p.id AND p.centro_id IS DISTINCT FROM c.id AND NOT p.interno`);
    await query(`UPDATE centros_coste c SET nombre = p.nombre, activo = (p.estado = 'activo') FROM proyectos p WHERE c.proyecto_id = p.id AND NOT p.interno AND (c.nombre IS DISTINCT FROM p.nombre OR c.activo IS DISTINCT FROM (p.estado = 'activo'))`);
  }
  // lo imputado a un proyecto lleva el centro de ese proyecto
  await query(`UPDATE documento_coste_imputaciones i SET centro_id = p.centro_id FROM proyectos p WHERE p.id = i.proyecto_id AND p.centro_id IS NOT NULL AND i.centro_id IS DISTINCT FROM p.centro_id`);
  const veh = cat('vehiculo'); const maq = cat('maquinaria');
  if (veh || maq) {
    const { rows } = await query(
      `SELECT r.id, r.nombre, r.codigo,
              EXISTS (SELECT 1 FROM recurso_tipos rt JOIN tipos_recurso t ON t.id = rt.tipo_recurso_id WHERE rt.recurso_id = r.id AND t.familia ILIKE 'veh%') AS es_veh
         FROM recursos r WHERE r.tipo = 'maquina' AND r.activo AND NOT EXISTS (SELECT 1 FROM centros_coste c WHERE c.recurso_id = r.id)`);
    for (const r of rows) {
      const esVeh = r.es_veh || /\b(furgon|furgoneta|camion|cami[oó]n|turismo|coche|vehiculo|veh[ií]culo|pick.?up|todoterreno)/i.test(plano(r.nombre));
      const c = esVeh ? veh : maq; if (!c) continue;
      const pref = esVeh ? 'VEH' : 'MAQ';
      await query(`INSERT INTO centros_coste (categoria_id, codigo, nombre, recurso_id, matricula) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
        [c, `${pref}-${String(r.id).padStart(3, '0')}`, r.nombre, r.id, esVeh && r.codigo ? normMat(r.codigo) : null]);
    }
    await query(`UPDATE centros_coste c SET nombre = r.nombre, activo = r.activo FROM recursos r WHERE c.recurso_id = r.id AND (c.nombre IS DISTINCT FROM r.nombre OR c.activo IS DISTINCT FROM r.activo)`);
  }
}

/* ---------- propuestas ---------- */
// cuenta de gasto de una línea: { id, por }
async function cuentaPara({ concepto, categoriaArt = null, proveedorId = null, tipoCoste = 'material' }) {
  const { cuentas } = await datos();
  const activas = cuentas.filter((c) => c.activa);
  if (categoriaArt?.cuenta_id) return { id: categoriaArt.cuenta_id, por: 'articulo' };
  const n = ` ${plano(concepto)} `;
  let mejor = null; let pos = Infinity;
  for (const c of activas.filter((x) => x.tipo === 'gasto' && x.claves)) {
    for (const k of c.claves.split(',').map((x) => plano(x).trim()).filter(Boolean)) {
      const i = n.indexOf(` ${k}`); if (i >= 0 && i < pos) { pos = i; mejor = c; }
    }
  }
  if (mejor) return { id: mejor.id, por: 'clave' };
  if (proveedorId) {
    const { rows: [p] } = await query('SELECT cuenta_gasto_id FROM proveedores WHERE id = $1', [proveedorId]);
    if (p?.cuenta_gasto_id) return { id: p.cuenta_gasto_id, por: 'proveedor' };
  }
  const c = activas.find((x) => x.codigo === POR_TIPO[tipoCoste]) || activas.find((x) => x.codigo === '601');
  return c ? { id: c.id, por: 'tipo' } : null;
}
// centro de coste de una línea sin proyecto: { id, por }
async function centroPara({ matricula = null, concepto = '', catalogoId = null, categoriaArt = null }) {
  const m = normMat(matricula) || (String(concepto).toUpperCase().match(/\b(\d{4}\s?-?[B-DF-HJ-NP-TV-Z]{3})\b/) || [])[1];
  if (m) {
    const { rows: [c] } = await query(`SELECT id FROM centros_coste WHERE activo AND matricula = $1`, [normMat(m)]);
    if (c) return { id: c.id, por: 'matricula' };
  }
  if (catalogoId) {
    const { rows: [a] } = await query(`SELECT c.id FROM catalogo k JOIN centros_coste c ON c.recurso_id = ANY(k.maquinas) WHERE k.id = $1 AND array_length(k.maquinas, 1) = 1`, [catalogoId]);
    if (a) return { id: a.id, por: 'maquina' };
  }
  if (categoriaArt?.centro_id) return { id: categoriaArt.centro_id, por: 'categoria' };
  return null;
}
const centroDeProyecto = async (pid) => (pid ? (await query('SELECT centro_id FROM proyectos WHERE id = $1', [pid])).rows[0]?.centro_id || null : null);

/* ---------- informe por centro ---------- */
async function informe({ desde, hasta, categoria = null }) {
  await sincronizar();
  const v = [desde, hasta];
  // documentos aprobados (a su fecha); lo de un proyecto va a su centro. Sin los albaranes ya facturados.
  const { rows: docs } = await query(
    `SELECT COALESCE(i.centro_id, p.centro_id) AS centro_id, i.tipo_coste, l.cuenta_id, sum(i.importe)::float AS importe,
            to_char(COALESCE(d.fecha, d.creado::date), 'YYYY-MM') AS mes
       FROM documento_coste_imputaciones i JOIN documentos_coste d ON d.id = i.documento_id JOIN documento_coste_lineas l ON l.id = i.linea_id
       LEFT JOIN proyectos p ON p.id = i.proyecto_id
      WHERE d.estado IN ('aprobado', 'exportado') AND COALESCE(d.fecha, d.creado::date) BETWEEN $1 AND $2
        AND NOT (d.tipo = 'albaran' AND EXISTS (SELECT 1 FROM documento_coste_lineas f JOIN documentos_coste fd ON fd.id = f.documento_id
                  WHERE (f.albaran_linea_id = l.id OR f.albaran_doc_id = d.id) AND fd.estado IN ('aprobado', 'exportado')))
      GROUP BY 1, 2, 3, 5`, v);
  // mano de obra de los partes (horas × coste/hora de ese día)
  const { rows: mo } = await query(
    `SELECT p.centro_id, to_char(g.fecha, 'YYYY-MM') AS mes, sum(g.horas)::float AS horas, sum(g.horas * COALESCE(g.coste_hora, r.coste_hora, 0))::float AS importe
       FROM registros g JOIN recursos r ON r.id = g.recurso_id JOIN tareas t ON t.id = g.tarea_id JOIN ordenes o ON o.id = t.orden_id JOIN proyectos p ON p.id = o.proyecto_id
      WHERE g.tipo = 'productivo' AND g.fecha BETWEEN $1 AND $2 AND p.centro_id IS NOT NULL GROUP BY 1, 2
     UNION ALL
     -- horas de oficina sin obra (parte por actividad): a su centro de Estructura; la preventa, a Estructura · Comercial
     SELECT g.centro_id, to_char(g.fecha, 'YYYY-MM'), sum(g.horas)::float, sum(g.horas * COALESCE(g.coste_hora, r.coste_hora, 0))::float
       FROM registros g JOIN recursos r ON r.id = g.recurso_id
      WHERE g.tarea_id IS NULL AND g.centro_id IS NOT NULL AND g.fecha BETWEEN $1 AND $2 GROUP BY 1, 2`, v);
  /* Ingresos: lo certificado y aprobado de cada proyecto va a su centro. Se cuenta por la fecha de la factura si ya
     está facturada y, si no, por la de aprobación: es cuando el ingreso se ha ganado. Sin ingresos no hay margen. */
  const { rows: ing } = await query(
    `SELECT p.centro_id, to_char(COALESCE(ce.factura_fecha, ce.aprobada_en::date), 'YYYY-MM') AS mes,
            sum(ce.base)::float AS base, count(*)::int AS n,
            sum(ce.base) FILTER (WHERE ce.cobrada_en IS NOT NULL)::float AS cobrado
       FROM certificaciones ce JOIN proyectos p ON p.id = ce.proyecto_id
      WHERE ce.estado IN ('aprobada', 'facturada', 'cobrada') AND p.centro_id IS NOT NULL
        AND COALESCE(ce.factura_fecha, ce.aprobada_en::date) BETWEEN $1 AND $2
      GROUP BY 1, 2`, v);
  const { rows: centros } = await query(
    `SELECT c.*, k.nombre AS categoria, k.icono, k.base, r.nombre AS recurso, p.codigo AS proyecto_codigo, p.estado AS proyecto_estado,
            (SELECT json_agg(json_build_object('id', x.id, 'codigo', x.codigo, 'nombre', x.nombre, 'estado', x.estado) ORDER BY x.id) FROM proyectos x WHERE x.interno AND x.centro_id = c.id) AS internos
       FROM centros_coste c JOIN cc_categorias k ON k.id = c.categoria_id LEFT JOIN recursos r ON r.id = c.recurso_id LEFT JOIN proyectos p ON p.id = c.proyecto_id
      ${categoria ? 'WHERE c.categoria_id = $1' : ''} ORDER BY k.orden, c.codigo`, categoria ? [categoria] : []);
  const por = new Map(centros.map((c) => [c.id, { ...c, total: 0, mano_obra: 0, horas: 0, tipos: {}, cuentas: {}, meses: {}, ingresos: 0, cobrado: 0, certificaciones: 0, meses_ingreso: {} }]));
  for (const d of docs) {
    const c = por.get(d.centro_id); if (!c) continue;
    c.total += d.importe; c.tipos[d.tipo_coste] = (c.tipos[d.tipo_coste] || 0) + d.importe;
    c.cuentas[d.cuenta_id || 0] = (c.cuentas[d.cuenta_id || 0] || 0) + d.importe; c.meses[d.mes] = (c.meses[d.mes] || 0) + d.importe;
  }
  for (const m of mo) {
    const c = por.get(m.centro_id); if (!c) continue;
    c.total += m.importe; c.mano_obra += m.importe; c.horas += m.horas; c.meses[m.mes] = (c.meses[m.mes] || 0) + m.importe;
  }
  for (const x of ing) {
    const c = por.get(x.centro_id); if (!c) continue;
    c.ingresos += x.base || 0; c.cobrado += x.cobrado || 0; c.certificaciones += x.n;
    c.meses_ingreso[x.mes] = (c.meses_ingreso[x.mes] || 0) + (x.base || 0);
  }
  // margen por centro: lo ganado menos lo que ha costado (solo donde hay ingresos que medir)
  const r2c = (n) => Math.round(n * 100) / 100;
  for (const c of por.values()) {
    c.total = r2c(c.total); c.ingresos = r2c(c.ingresos); c.cobrado = r2c(c.cobrado); c.mano_obra = r2c(c.mano_obra);
    c.margen = c.ingresos ? r2c(c.ingresos - c.total) : null;
    c.margen_pct = c.ingresos ? Math.round(((c.ingresos - c.total) / c.ingresos) * 100) : null;
  }
  // sin centro: lo imputado a nada (para que no se pierda)
  const sinCentro = docs.filter((d) => !d.centro_id).reduce((s, d) => s + d.importe, 0);
  const tot = (f) => r2c([...por.values()].reduce((a0, c) => a0 + (f(c) || 0), 0));
  return {
    centros: [...por.values()], sin_centro: r2c(sinCentro),
    totales: { coste: tot((c) => c.total), ingresos: tot((c) => c.ingresos), cobrado: tot((c) => c.cobrado) },
  };
}

/* ---------- rutas ---------- */
function montar(app, asyncH) {
  const ver = auth.permiso('contabilidad', 'costes', 'compras', 'usuarios');
  const editar = auth.permiso('contabilidad', 'usuarios');
  const crearCentro = auth.permiso('contabilidad', 'usuarios', 'proyectos');

  app.get('/api/contabilidad', ver, asyncH(async (req, res) => {
    await sincronizar();
    olvidar();
    const d = await datos();
    const { rows: centros } = await query(
      `SELECT c.*, k.nombre AS categoria, k.icono, k.base FROM centros_coste c JOIN cc_categorias k ON k.id = c.categoria_id ORDER BY k.orden, c.activo DESC, c.codigo`);
    const { rows: [aj] } = await query(`SELECT valor FROM ajustes WHERE clave = 'contabilidad'`);
    res.json({ cuentas: d.cuentas, categorias: d.categorias, centros, tipos_cuenta: TIPOS_CUENTA, ajustes: { digitos: 8, ...(aj ? (typeof aj.valor === 'string' ? JSON.parse(aj.valor) : aj.valor) : {}) },
      puede: auth.tiene(req.usuario, 'contabilidad') || auth.tiene(req.usuario, 'usuarios'), puede_crear: ['contabilidad', 'usuarios', 'proyectos'].some((p) => auth.tiene(req.usuario, p)) });
  }));
  app.put('/api/contabilidad/ajustes', editar, asyncH(async (req, res) => {
    const d = Number(req.body?.digitos); if (!(d >= 6 && d <= 12)) throw fallo(400, 'Dígitos de subcuenta entre 6 y 12');
    await query(`INSERT INTO ajustes (clave, valor) VALUES ('contabilidad', $1) ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor`, [JSON.stringify({ digitos: d })]);
    res.json({ ok: true });
  }));
  // plan de cuentas
  const leerCuenta = (b, parcial) => {
    const o = {};
    if (!parcial || b.codigo !== undefined) { o.codigo = String(b.codigo || '').replace(/\s/g, ''); if (!/^\d{2,12}(\.\d{1,8})?$/.test(o.codigo)) throw fallo(400, 'Código: solo cifras (p. ej. 622 o 6220001)'); }
    if (!parcial || b.nombre !== undefined) { o.nombre = texto(b.nombre, 120); if (!o.nombre) throw fallo(400, 'Falta el nombre'); }
    if (b.tipo !== undefined) { if (!TIPOS_CUENTA[b.tipo]) throw fallo(400, 'Tipo no válido'); o.tipo = b.tipo; }
    if (b.claves !== undefined) o.claves = texto(b.claves, 500);
    if (b.notas !== undefined) o.notas = texto(b.notas, 300);
    if (b.activa !== undefined) o.activa = !!b.activa;
    return o;
  };
  app.post('/api/cuentas-contables', editar, asyncH(async (req, res) => {
    const o = leerCuenta(req.body || {}, false);
    const { rows: [c] } = await query('INSERT INTO cuentas_contables (codigo, nombre, tipo, claves, notas) VALUES ($1,$2,$3,$4,$5) RETURNING *', [o.codigo, o.nombre, o.tipo || 'gasto', o.claves || null, o.notas || null])
      .catch((e) => { throw e.code === '23505' ? fallo(409, 'Ya existe esa cuenta') : e; });
    olvidar(); res.status(201).json(c);
  }));
  app.put('/api/cuentas-contables/:id', editar, asyncH(async (req, res) => {
    const o = leerCuenta(req.body || {}, true); const k = Object.keys(o);
    if (k.length) await query(`UPDATE cuentas_contables SET ${k.map((x, i) => `${x} = $${i + 2}`).join(', ')} WHERE id = $1`, [Number(req.params.id), ...k.map((x) => o[x])])
      .catch((e) => { throw e.code === '23505' ? fallo(409, 'Ya existe esa cuenta') : e; });
    olvidar(); res.json({ ok: true });
  }));
  // categorías de centro
  app.post('/api/cc-categorias', editar, asyncH(async (req, res) => {
    const nombre = texto(req.body?.nombre, 60); if (!nombre) throw fallo(400, 'Falta el nombre');
    const { rows: [c] } = await query(`INSERT INTO cc_categorias (nombre, icono, descripcion, orden) VALUES ($1,$2,$3,(SELECT COALESCE(max(orden), 0) + 10 FROM cc_categorias)) RETURNING *`,
      [nombre, texto(req.body?.icono, 8), texto(req.body?.descripcion, 300)]).catch((e) => { throw e.code === '23505' ? fallo(409, 'Ya existe') : e; });
    olvidar(); res.status(201).json(c);
  }));
  app.put('/api/cc-categorias/:id', editar, asyncH(async (req, res) => {
    const b = req.body || {}; const o = {};
    if (b.nombre !== undefined) { o.nombre = texto(b.nombre, 60); if (!o.nombre) throw fallo(400, 'Falta el nombre'); }
    if (b.icono !== undefined) o.icono = texto(b.icono, 8);
    if (b.descripcion !== undefined) o.descripcion = texto(b.descripcion, 300);
    if (b.codigo_contable !== undefined) o.codigo_contable = texto(b.codigo_contable, 20);
    if (b.cuenta_id !== undefined) o.cuenta_id = Number(b.cuenta_id) || null;
    if (b.activa !== undefined) o.activa = !!b.activa;
    const k = Object.keys(o);
    if (k.length) await query(`UPDATE cc_categorias SET ${k.map((x, i) => `${x} = $${i + 2}`).join(', ')} WHERE id = $1`, [Number(req.params.id), ...k.map((x) => o[x])])
      .catch((e) => { throw e.code === '23505' ? fallo(409, 'Ya existe') : e; });
    olvidar(); res.json({ ok: true });
  }));
  // centros (los de obras internas, estructura u otras categorías se crean a mano)
  app.post('/api/centros-coste', crearCentro, asyncH(async (req, res) => {
    const b = req.body || {};
    const nombre = texto(b.nombre, 120); if (!nombre) throw fallo(400, 'Falta el nombre');
    const { rows: [k] } = await query('SELECT * FROM cc_categorias WHERE id = $1', [Number(b.categoria_id)]);
    if (!k) throw fallo(400, 'Elige la categoría');
    if (['proyecto', 'vehiculo', 'maquinaria'].includes(k.base) && !b.forzar) throw fallo(400, `Los centros de «${k.nombre}» se crean solos (${k.base === 'proyecto' ? 'con cada proyecto' : 'con cada vehículo o máquina de Recursos'})`);
    const pref = { obra: 'OI', estructura: 'EST' }[k.base] || 'CC';
    const { rows: [n] } = await query(`SELECT COALESCE(max(substring(codigo FROM '^${pref}-(\\d+)$')::int), 0) + 1 AS n FROM centros_coste`);
    const codigo = texto(b.codigo, 30) || `${pref}-${String(n.n).padStart(3, '0')}`;
    const { rows: [c] } = await query('INSERT INTO centros_coste (categoria_id, codigo, nombre, codigo_contable, notas) VALUES ($1,$2,$3,$4,$5) RETURNING *',
      [k.id, codigo, nombre, texto(b.codigo_contable, 20), texto(b.notas, 500)]).catch((e) => { throw e.code === '23505' ? fallo(409, 'Ya hay un centro con ese código') : e; });
    // una obra interna nace con su proyecto interno (para planificarla)
    if (k.base === 'obra' && b.proyecto !== false) await proyectoInterno({ ...c, base: k.base }, nombre);
    res.status(201).json(c);
  }));
  app.put('/api/centros-coste/:id', editar, asyncH(async (req, res) => {
    const b = req.body || {}; const o = {};
    if (b.nombre !== undefined) { o.nombre = texto(b.nombre, 120); if (!o.nombre) throw fallo(400, 'Falta el nombre'); }
    if (b.codigo !== undefined) { o.codigo = texto(b.codigo, 30); if (!o.codigo) throw fallo(400, 'Falta el código'); }
    if (b.codigo_contable !== undefined) o.codigo_contable = texto(b.codigo_contable, 20);
    if (b.matricula !== undefined) o.matricula = normMat(b.matricula) || null;
    if (b.notas !== undefined) o.notas = texto(b.notas, 500);
    if (b.activo !== undefined) o.activo = !!b.activo;
    const k = Object.keys(o);
    if (k.length) await query(`UPDATE centros_coste SET ${k.map((x, i) => `${x} = $${i + 2}`).join(', ')} WHERE id = $1`, [Number(req.params.id), ...k.map((x) => o[x])])
      .catch((e) => { throw e.code === '23505' ? fallo(409, 'Ya hay un centro con ese código') : e; });
    res.json({ ok: true });
  }));
  // proyecto interno de un centro (obra interna, mantenimiento o reparación de una máquina o vehículo): se planifica como cualquiera
  app.post('/api/centros-coste/:id/proyecto', crearCentro, asyncH(async (req, res) => {
    const { rows: [c] } = await query('SELECT c.*, k.base FROM centros_coste c JOIN cc_categorias k ON k.id = c.categoria_id WHERE c.id = $1', [Number(req.params.id)]);
    if (!c) throw fallo(404, 'Centro no encontrado');
    if (c.base === 'proyecto') throw fallo(400, 'Es el centro de un proyecto de cliente');
    const nombre = texto(req.body?.nombre, 120) || (c.base === 'obra' ? c.nombre : `Mantenimiento · ${c.nombre}`);
    res.status(201).json(await proyectoInterno(c, nombre));
  }));
  app.get('/api/centros-coste/informe', ver, asyncH(async (req, res) => {
    const f = (v, def) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? v : def);
    const y = new Date().getFullYear();
    res.json(await informe({ desde: f(req.query.desde, `${y}-01-01`), hasta: f(req.query.hasta, `${y}-12-31`), categoria: Number(req.query.categoria) || null }));
  }));
}
// Una obra interna es también una obra: sin su ficha no tendría fila en el cuadrante. La dirección (de momento, el
// nombre) se pone luego en Proyectos › Obras; si ya hay una obra con ese nombre como dirección, se usa esa.
const obraDeInterno = (proyectoId, nombre) => require('./db').tx(async (c) => {
  const OC = require('./obras-clientes');
  await OC.asignarObra(c, proyectoId, await OC.obraPorDireccion(c, nombre, nombre));
});
// Una vez: las obras internas que se crearon sin ella
async function obrasInternasSinFila() {
  const { rowCount } = await query(`INSERT INTO ajustes (clave, valor) VALUES ('migr_obra_interna_fila', 'true') ON CONFLICT (clave) DO NOTHING`);
  if (!rowCount) return;
  const { rows } = await query(`SELECT p.id, p.nombre FROM proyectos p JOIN centros_coste c ON c.id = p.centro_id JOIN cc_categorias k ON k.id = c.categoria_id
     WHERE p.interno AND p.estado = 'activo' AND p.obra_id IS NULL AND k.base = 'obra' ORDER BY p.id`);
  for (const p of rows) await obraDeInterno(p.id, p.nombre).catch((e) => console.error('Obra interna', p.id, e.message));
}
async function proyectoInterno(c, nombre) {
  const { rows: [n] } = await query(`SELECT COALESCE(max(substring(codigo FROM '^PR-(\\d+)$')::int), 0) + 1 AS n FROM proyectos`);
  const { rows: [p] } = await query(`INSERT INTO proyectos (codigo, nombre, interno, centro_id, notas) VALUES ($1, $2, TRUE, $3, $4) RETURNING *`,
    [`PR-${String(n.n).padStart(3, '0')}`, nombre, c.id, `Proyecto interno del centro de coste ${c.codigo} · ${c.nombre}`]);
  if (c.base === 'obra') await obraDeInterno(p.id, nombre);
  return p;
}

module.exports = { montar, sembrar, sincronizar, cuentaPara, centroPara, centroDeProyecto, informe, datos, olvidar, TIPOS_CUENTA };
