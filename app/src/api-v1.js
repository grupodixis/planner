// API de integración v1 (/api/v1): para que otros programas (Contasol/Factusol, Excel, Power BI, webs…) lean y
// escriban datos de Planéalo. Manual de uso: «Manual de integración con Planéalo (API v1)».
//  · Entrada con clave de integración (Authorization: Bearer s360int_…), creada en ⚙ Ajustes › 🔌 Integraciones.
//    Se guarda solo su sha256. Cada clave tiene áreas (leer / escribir), «ver costes», IPs permitidas y caducidad.
//  · Límite: 60 peticiones/minuto por clave (429 + Retry-After). Registro de cada llamada (90 días).
//  · Lectura paginada por id (desde_id) y sincronización incremental (cambiado_desde, columna api_cambiado con disparador).
//  · Formato JSON o CSV (?formato=csv: «;», coma decimal, UTF-8 con BOM, para Excel en español).
//  · Escritura idempotente: cabecera Idempotency-Key (24 h) y altas que actualizan si ya existe (CIF / código externo).
const crypto = require('crypto');
const express = require('express');
const { query, tx } = require('./db');
const auth = require('./auth');

const fallo = (status, msg, codigo) => Object.assign(new Error(msg), { status, datos: codigo ? { codigo } : undefined });
const LIMITE_MIN = 60;
const PAG_DEF = 100, PAG_MAX = 1000;

/* ---------- áreas y recursos ---------- */
const AREAS = {
  proyectos: 'Proyectos, partidas, OTs y tareas',
  horas: 'Horas trabajadas (partes)',
  recursos: 'Personas, máquinas y equipos',
  terceros: 'Clientes, proveedores y obras',
  articulos: 'Artículos del catálogo y precios',
  compras: 'Pedidos de compra y compras locales',
  contabilidad: 'Facturas y albaranes de proveedor, cuentas y centros de coste',
  ventas: 'Presupuestos y certificaciones',
  inventario: 'Lotes y movimientos de almacén',
};

// campos: nombre de salida → expresión SQL. sensibles: solo con «ver costes». filtros: igualdad por ?campo=valor.
const R = {
  proyectos: { area: 'proyectos', tabla: 'proyectos', a: 'p', desc: 'Proyectos',
    from: 'FROM proyectos p LEFT JOIN clientes c ON c.id = p.cliente_id LEFT JOIN obras ob ON ob.id = p.obra_id',
    campos: { id: 'p.id', codigo: 'p.codigo', nombre: 'p.nombre', estado: 'p.estado', cliente_id: 'p.cliente_id', cliente: 'COALESCE(c.nombre, p.cliente)',
      cliente_cif: 'c.cif', obra_id: 'p.obra_id', obra: 'COALESCE(ob.nombre, p.obra)', interno: 'p.interno', centro_id: 'p.centro_id', ref_externa: 'p.ref_externa', creado: 'p.creado' },
    filtros: ['estado', 'cliente_id', 'obra_id', 'codigo', 'ref_externa'] },
  partidas: { area: 'proyectos', tabla: 'partidas', a: 'x', desc: 'Partidas de cada proyecto (lo que se vende)',
    from: 'FROM partidas x',
    campos: { id: 'x.id', proyecto_id: 'x.proyecto_id', codigo: 'x.codigo', nombre: 'x.nombre', orden: 'x.orden', pvp: 'x.pvp::float', ref_externa: 'x.ref_externa', creado: 'x.creado' },
    filtros: ['proyecto_id', 'codigo'] },
  ordenes: { area: 'proyectos', tabla: 'ordenes', a: 'o', desc: 'Órdenes de trabajo (OT)',
    from: 'FROM ordenes o JOIN proyectos p ON p.id = o.proyecto_id',
    campos: { id: 'o.id', codigo: 'o.codigo', titulo: 'o.titulo', proyecto_id: 'o.proyecto_id', proyecto_codigo: 'p.codigo', partida_id: 'o.partida_id', estado: 'o.estado',
      prioridad: 'o.prioridad', fecha_entrega: 'o.fecha_entrega', ref_externa: 'o.ref_externa', creado: 'o.creado' },
    filtros: ['proyecto_id', 'estado', 'codigo', 'ref_externa'] },
  tareas: { area: 'proyectos', tabla: 'tareas', a: 't', desc: 'Tareas de cada OT',
    from: 'FROM tareas t JOIN ordenes o ON o.id = t.orden_id',
    campos: { id: 't.id', codigo: 't.codigo', nombre: 't.nombre', orden_id: 't.orden_id', orden_codigo: 'o.codigo', proyecto_id: 'o.proyecto_id', estado: 't.estado',
      duracion_h: 't.duracion_h::float', operarios: 't.operarios_req', proveedor_id: 't.proveedor_id', hecha_en: 't.hecha_en', ref_externa: 't.ref_externa' },
    filtros: ['orden_id', 'proyecto_id', 'estado', 'codigo', 'ref_externa'] },
  horas: { area: 'horas', tabla: 'registros', a: 'g', desc: 'Horas apuntadas en los partes (una fila por persona/máquina, día y tarea)', fecha: 'g.fecha',
    from: 'FROM registros g JOIN recursos r ON r.id = g.recurso_id LEFT JOIN tareas t ON t.id = g.tarea_id LEFT JOIN ordenes o ON o.id = t.orden_id',
    campos: { id: 'g.id', fecha: 'g.fecha', recurso_id: 'g.recurso_id', recurso: 'r.nombre', recurso_tipo: 'r.tipo', tarea_id: 'g.tarea_id', tarea_codigo: 't.codigo',
      orden_id: 'o.id', orden_codigo: 'o.codigo', proyecto_id: 'o.proyecto_id', desde: 'g.desde::float', hasta: 'g.hasta::float', horas: 'g.horas::float', tipo: 'g.tipo', motivo: 'g.motivo',
      coste_hora: 'COALESCE(g.coste_hora, r.coste_hora)::float', coste: '(g.horas * COALESCE(g.coste_hora, r.coste_hora))::float' },
    sensibles: ['coste_hora', 'coste'], filtros: ['recurso_id', 'tarea_id', 'orden_id', 'proyecto_id', 'tipo'] },
  recursos: { area: 'recursos', tabla: 'recursos', a: 'r', desc: 'Recursos: personas, máquinas, equipos y talleres',
    from: 'FROM recursos r',
    campos: { id: 'r.id', codigo: 'r.codigo', nombre: 'r.nombre', tipo: 'r.tipo', categoria: 'r.categoria', empresa: 'r.empresa', departamento_id: 'r.departamento_id',
      vinculo: 'r.vinculo', activo: 'r.activo', coste_hora: 'r.coste_hora::float', creado: 'r.creado' },
    sensibles: ['coste_hora'], filtros: ['tipo', 'activo', 'departamento_id', 'codigo'] },
  clientes: { area: 'terceros', tabla: 'clientes', a: 'c', desc: 'Clientes',
    from: 'FROM clientes c',
    campos: { id: 'c.id', codigo_ext: 'c.codigo_ext', nombre: 'c.nombre', nombre_comercial: 'c.nombre_comercial', cif: 'c.cif', tipo: 'c.tipo', direccion_fiscal: 'c.direccion_fiscal',
      telefono: 'c.telefono', email: 'c.email', email_facturas: 'c.email_facturas', forma_pago: 'c.forma_pago', cuenta_contable: 'c.cuenta_contable', activo: 'c.activo', creado: 'c.creado' },
    filtros: ['cif', 'codigo_ext', 'activo', 'cuenta_contable'] },
  proveedores: { area: 'terceros', tabla: 'proveedores', a: 'v', desc: 'Proveedores',
    from: 'FROM proveedores v',
    campos: { id: 'v.id', nombre: 'v.nombre', cif: 'v.cif', email: 'v.email', email_admin: 'v.email_admin', telefono: 'v.telefono', contacto: 'v.contacto', localidad: 'v.localidad',
      forma_pago: 'v.forma_pago', plazo_dias: 'v.plazo_dias', cuenta_contable: 'v.cuenta_contable', activo: 'v.activo', creado: 'v.creado' },
    filtros: ['cif', 'activo', 'cuenta_contable'] },
  obras: { area: 'terceros', tabla: 'obras', a: 'b', desc: 'Obras (dónde se monta)',
    from: 'FROM obras b',
    campos: { id: 'b.id', nombre: 'b.nombre', direccion: 'b.direccion', localidad: 'b.localidad', promotor: 'b.promotor', constructora: 'b.constructora', activo: 'b.activo', creado: 'b.creado' },
    filtros: ['activo', 'localidad'] },
  articulos: { area: 'articulos', tabla: 'catalogo', a: 'k', desc: 'Artículos del catálogo',
    from: 'FROM catalogo k',
    campos: { id: 'k.id', tipo: 'k.tipo', familia: 'k.familia', nombre: 'k.nombre', unidad: 'k.unidad', categoria_id: 'k.categoria_id', stock_minimo: 'k.stock_minimo::float',
      activo: 'k.activo', fusionado_en: 'k.fusionado_en', creado: 'k.creado' },
    filtros: ['tipo', 'familia', 'categoria_id', 'activo'] },
  precios: { area: 'articulos', tabla: 'precios', a: 'pr', desc: 'Precios de compra (lista de precios)', fecha: 'pr.fecha',
    from: 'FROM precios pr',
    campos: { id: 'pr.id', articulo_id: 'pr.catalogo_id', descripcion: 'pr.descripcion', proveedor_id: 'pr.proveedor_id', precio: 'pr.precio::float', unidad: 'pr.unidad',
      cantidad: 'pr.cantidad::float', fecha: 'pr.fecha', validez: 'pr.validez', origen: 'pr.origen' },
    filtros: ['articulo_id:pr.catalogo_id', 'proveedor_id', 'origen'] },
  pedidos: { area: 'compras', tabla: 'pedidos_compra', a: 'pc', desc: 'Pedidos de compra', fecha: 'pc.creado::date',
    from: 'FROM pedidos_compra pc',
    campos: { id: 'pc.id', codigo: 'pc.codigo', proveedor_id: 'pc.proveedor_id', estado: 'pc.estado', tipo: 'pc.tipo', orden_id: 'pc.orden_id', referencia: 'pc.referencia',
      fecha_entrega: 'pc.fecha_entrega', total: 'pc.total::float', aprobado_en: 'pc.aprobado_en', enviado_en: 'pc.enviado_en', creado: 'pc.creado' },
    filtros: ['proveedor_id', 'estado', 'orden_id', 'codigo'] },
  pedido_lineas: { area: 'compras', tabla: 'pedido_compra_lineas', a: 'pl', desc: 'Líneas de los pedidos de compra',
    from: 'FROM pedido_compra_lineas pl',
    campos: { id: 'pl.id', pedido_id: 'pl.pedido_id', descripcion: 'pl.descripcion', cantidad: 'pl.cantidad::float', unidad: 'pl.unidad', precio: 'pl.precio::float', tarea_id: 'pl.tarea_id' },
    filtros: ['pedido_id'] },
  compras_locales: { area: 'compras', tabla: 'compras_locales', a: 'cl', desc: 'Compras locales (ferretería, tienda…)', fecha: 'cl.creado::date',
    from: 'FROM compras_locales cl',
    campos: { id: 'cl.id', codigo: 'cl.codigo', proveedor_id: 'cl.proveedor_id', tienda: 'cl.tienda', que: 'cl.que', estado: 'cl.estado', importe_aprox: 'cl.importe_aprox::float',
      importe_real: 'cl.importe_real::float', num_albaran: 'cl.num_albaran', tarea_id: 'cl.tarea_id', orden_id: 'cl.orden_id', centro_id: 'cl.centro_id', comprado_en: 'cl.comprado_en', creado: 'cl.creado' },
    filtros: ['proveedor_id', 'estado', 'orden_id', 'centro_id'] },
  documentos: { area: 'contabilidad', tabla: 'documentos_coste', a: 'd', desc: 'Facturas, abonos y albaranes de proveedor (leídos y revisados)', fecha: 'd.fecha',
    from: 'FROM documentos_coste d LEFT JOIN proveedores v ON v.id = d.proveedor_id',
    campos: { id: 'd.id', codigo: 'd.codigo', tipo: 'd.tipo', estado: 'd.estado', proveedor_id: 'd.proveedor_id', proveedor: 'COALESCE(v.nombre, d.proveedor_nombre)',
      proveedor_cif: 'COALESCE(v.cif, d.cif)', proveedor_cuenta: 'v.cuenta_contable', numero: 'd.numero', fecha: 'd.fecha', vencimiento: 'd.vencimiento', forma_pago: 'd.forma_pago',
      base: 'd.base::float', iva: 'd.iva::float', retencion: 'd.retencion::float', total: 'd.total::float', impuestos: 'd.impuestos', rectifica: 'd.rectifica',
      albaranes: 'd.albaranes', aprobado_en: 'd.aprobado_en', exportado_lote: 'd.exportado_lote', exportado_en: 'd.exportado_en', creado: 'd.creado' },
    filtros: ['tipo', 'estado', 'proveedor_id', 'numero', 'exportado_lote'] },
  documento_lineas: { area: 'contabilidad', tabla: 'documento_coste_lineas', a: 'dl', desc: 'Líneas de las facturas y albaranes, con su cuenta contable',
    from: 'FROM documento_coste_lineas dl LEFT JOIN cuentas_contables cc ON cc.id = dl.cuenta_id',
    campos: { id: 'dl.id', documento_id: 'dl.documento_id', orden: 'dl.orden', concepto: 'dl.concepto', cantidad: 'dl.cantidad::float', unidad: 'dl.unidad', precio: 'dl.precio::float',
      importe: 'dl.importe::float', albaran: 'dl.albaran', es_portes: 'dl.es_portes', articulo_id: 'dl.catalogo_id', cuenta_id: 'dl.cuenta_id', cuenta: 'cc.codigo' },
    filtros: ['documento_id', 'cuenta_id'] },
  imputaciones: { area: 'contabilidad', tabla: 'documento_coste_imputaciones', a: 'di', desc: 'Reparto de cada línea a proyecto, OT, tarea o centro de coste',
    from: 'FROM documento_coste_imputaciones di',
    campos: { id: 'di.id', documento_id: 'di.documento_id', linea_id: 'di.linea_id', tipo_coste: 'di.tipo_coste', proyecto_id: 'di.proyecto_id', partida_id: 'di.partida_id',
      orden_id: 'di.orden_id', tarea_id: 'di.tarea_id', centro_id: 'di.centro_id', importe: 'di.importe::float', propuesta: 'di.propuesta' },
    filtros: ['documento_id', 'proyecto_id', 'orden_id', 'centro_id', 'tipo_coste'] },
  cuentas: { area: 'contabilidad', tabla: 'cuentas_contables', a: 'cu', desc: 'Plan de cuentas (las que usa Planéalo)',
    from: 'FROM cuentas_contables cu',
    campos: { id: 'cu.id', codigo: 'cu.codigo', nombre: 'cu.nombre', tipo: 'cu.tipo', activa: 'cu.activa' }, filtros: ['tipo', 'activa', 'codigo'] },
  centros_coste: { area: 'contabilidad', tabla: 'centros_coste', a: 'ce', desc: 'Centros de coste (furgonetas, máquinas, taller, oficina, proyectos…)',
    from: 'FROM centros_coste ce',
    campos: { id: 'ce.id', codigo: 'ce.codigo', nombre: 'ce.nombre', categoria_id: 'ce.categoria_id', proyecto_id: 'ce.proyecto_id', recurso_id: 'ce.recurso_id',
      matricula: 'ce.matricula', codigo_contable: 'ce.codigo_contable', activo: 'ce.activo' },
    filtros: ['categoria_id', 'activo', 'codigo'] },
  presupuestos: { area: 'ventas', tabla: 'presupuestos', a: 'pp', desc: 'Presupuestos a clientes (cabecera)', fecha: 'pp.creado::date',
    from: 'FROM presupuestos pp',
    campos: { id: 'pp.id', codigo: 'pp.codigo', titulo: 'pp.titulo', cliente_id: 'pp.cliente_id', obra_id: 'pp.obra_id', proyecto_id: 'pp.proyecto_id', estado: 'pp.estado',
      enviado_en: 'pp.enviado_en', decidido_en: 'pp.decidido_en', creado: 'pp.creado' },
    filtros: ['cliente_id', 'obra_id', 'proyecto_id', 'estado', 'codigo'] },
  certificaciones: { area: 'ventas', tabla: 'certificaciones', a: 'ct', desc: 'Certificaciones de obra (lo que se factura al cliente)', fecha: 'ct.periodo_hasta',
    from: 'FROM certificaciones ct JOIN proyectos p ON p.id = ct.proyecto_id LEFT JOIN clientes c ON c.id = p.cliente_id',
    campos: { id: 'ct.id', codigo: 'ct.codigo', proyecto_id: 'ct.proyecto_id', proyecto_codigo: 'p.codigo', cliente_id: 'p.cliente_id', cliente_cif: 'c.cif',
      cliente_cuenta: 'c.cuenta_contable', numero: 'ct.numero', periodo_desde: 'ct.periodo_desde', periodo_hasta: 'ct.periodo_hasta', estado: 'ct.estado',
      contratado: 'ct.contratado::float', origen: 'ct.origen::float', anterior: 'ct.anterior::float', esta: 'ct.esta::float', retencion: 'ct.retencion::float',
      anticipo: 'ct.anticipo::float', base: 'ct.base::float', iva_pct: 'ct.iva_pct::float', iva: 'ct.iva::float', total: 'ct.total::float', aprobada_en: 'ct.aprobada_en',
      factura_num: 'ct.factura_num', factura_fecha: 'ct.factura_fecha', vence: 'ct.vence', cobrada_en: 'ct.cobrada_en', creado: 'ct.creado' },
    filtros: ['proyecto_id', 'estado', 'cliente_id:p.cliente_id', 'factura_num'] },
  lotes: { area: 'inventario', tabla: 'lotes', a: 'l', desc: 'Lotes de material en almacén (con trazabilidad)',
    from: 'FROM lotes l',
    campos: { id: 'l.id', codigo: 'l.codigo', articulo_id: 'l.catalogo_id', descripcion: 'l.descripcion', unidad: 'l.unidad', proveedor_id: 'l.proveedor_id',
      pedido_id: 'l.pedido_compra_id', documento_id: 'l.doc_id', albaran: 'l.albaran', colada: 'l.colada', precio: 'l.precio::float', orden_id: 'l.orden_id',
      liberado: 'l.liberado', creado: 'l.creado' },
    filtros: ['articulo_id:l.catalogo_id', 'proveedor_id', 'orden_id', 'codigo'] },
  movimientos: { area: 'inventario', tabla: 'stock_movimientos', a: 'm', desc: 'Movimientos de almacén (entradas, salidas, traspasos, consumos)', fecha: 'm.creado::date',
    from: 'FROM stock_movimientos m',
    campos: { id: 'm.id', tipo: 'm.tipo', articulo_id: 'm.catalogo_id', lote_id: 'm.lote_id', descripcion: 'm.descripcion', unidad: 'm.unidad', cantidad: 'm.cantidad::float',
      desde_ubicacion_id: 'm.desde_id', hacia_ubicacion_id: 'm.hacia_id', tarea_id: 'm.tarea_id', precio: 'm.precio::float', creado: 'm.creado' },
    filtros: ['tipo', 'articulo_id:m.catalogo_id', 'lote_id', 'tarea_id'] },
};

/* ---------- esquema ---------- */
let esquema = null;
function preparar() {
  return (esquema ||= (async () => {
    await query(`CREATE TABLE IF NOT EXISTS integracion_claves (
      id SERIAL PRIMARY KEY, nombre TEXT NOT NULL, hash TEXT NOT NULL UNIQUE, prefijo TEXT NOT NULL,
      leer TEXT[] NOT NULL DEFAULT '{}', escribir TEXT[] NOT NULL DEFAULT '{}', costes BOOLEAN NOT NULL DEFAULT FALSE,
      ips TEXT[] NOT NULL DEFAULT '{}', caduca DATE, notas TEXT, creado TIMESTAMPTZ NOT NULL DEFAULT now(), creado_por INT,
      ultimo_uso TIMESTAMPTZ, ultima_ip TEXT, usos BIGINT NOT NULL DEFAULT 0, revocada TIMESTAMPTZ)`);
    await query(`CREATE TABLE IF NOT EXISTS integracion_registro (
      id BIGSERIAL PRIMARY KEY, clave_id INT, en TIMESTAMPTZ NOT NULL DEFAULT now(), metodo TEXT, ruta TEXT, estado INT, ms INT, ip TEXT, filas INT, error TEXT)`);
    await query('CREATE INDEX IF NOT EXISTS integracion_registro_en ON integracion_registro (en)');
    await query(`CREATE TABLE IF NOT EXISTS integracion_idem (
      clave_id INT NOT NULL, idem TEXT NOT NULL, metodo TEXT, ruta TEXT, estado INT, respuesta JSONB, en TIMESTAMPTZ NOT NULL DEFAULT now(), PRIMARY KEY (clave_id, idem))`);
    // fecha del último cambio de cada fila, para sincronizar solo lo nuevo (?cambiado_desde=)
    await query(`CREATE OR REPLACE FUNCTION api_marcar_cambio() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN NEW.api_cambiado := now(); RETURN NEW; END $$`);
    for (const t of [...new Set(Object.values(R).map((r) => r.tabla))]) {
      await query(`ALTER TABLE ${t} ADD COLUMN IF NOT EXISTS api_cambiado TIMESTAMPTZ NOT NULL DEFAULT now()`);
      await query(`CREATE INDEX IF NOT EXISTS ${t}_api_cambiado ON ${t} (api_cambiado)`);
      await query(`DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = '${t}_api_cambio') THEN
          CREATE TRIGGER ${t}_api_cambio BEFORE UPDATE ON ${t} FOR EACH ROW EXECUTE FUNCTION api_marcar_cambio();
        END IF; END $$`);
    }
  })().catch((e) => { esquema = null; throw e; }));
}

/* ---------- claves ---------- */
const hashClave = (k) => crypto.createHash('sha256').update(k).digest('hex');
function ipEn(ip, regla) {
  ip = String(ip || '').replace(/^::ffff:/, '');
  if (!regla.includes('/')) return ip === regla;
  const [red, bits] = regla.split('/'); const n = Number(bits);
  const num = (x) => x.split('.').reduce((a, b) => (a << 8) + Number(b), 0) >>> 0;
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(ip) || !/^\d+\.\d+\.\d+\.\d+$/.test(red) || !(n >= 0 && n <= 32)) return false;
  const m = n === 0 ? 0 : (~0 << (32 - n)) >>> 0;
  return (num(ip) & m) === (num(red) & m);
}

const VENTANAS = new Map();   // clave_id → { inicio, n }
function limitar(id, res) {
  const ahora = Date.now(); let v = VENTANAS.get(id);
  if (!v || ahora - v.inicio >= 60000) { v = { inicio: ahora, n: 0 }; VENTANAS.set(id, v); }
  v.n += 1;
  res.set('X-RateLimit-Limit', String(LIMITE_MIN));
  res.set('X-RateLimit-Remaining', String(Math.max(0, LIMITE_MIN - v.n)));
  if (v.n > LIMITE_MIN) {
    const s = Math.ceil((v.inicio + 60000 - ahora) / 1000);
    res.set('Retry-After', String(s));
    throw fallo(429, `Demasiadas peticiones: máximo ${LIMITE_MIN} por minuto. Vuelve a intentarlo en ${s} s.`, 'limite');
  }
}

// intentos con clave mala, por IP: más de 20 en 10 min → se corta sin mirar la base de datos
const MALOS = new Map();
function malo(ip) { const v = MALOS.get(ip) || { n: 0, desde: Date.now() }; v.n += 1; MALOS.set(ip, v); }
async function entrar(req, res, next) {
  try {
    const mv = MALOS.get(req.ip);
    if (mv && Date.now() - mv.desde > 600000) MALOS.delete(req.ip);
    else if (mv && mv.n >= 20) { res.set('Retry-After', '600'); throw fallo(429, 'Demasiados intentos con una clave no válida desde esta dirección. Espera 10 minutos.', 'bloqueado'); }
    await preparar();
    const m = /^Bearer\s+(s360int_[A-Za-z0-9_-]{20,})$/i.exec(req.headers.authorization || '');
    if (!m) { res.set('WWW-Authenticate', 'Bearer'); throw fallo(401, 'Falta la clave de integración (Authorization: Bearer s360int_…)', 'sin_clave'); }
    const { rows: [k] } = await query('SELECT * FROM integracion_claves WHERE hash = $1', [hashClave(m[1])]);
    if (!k || k.revocada) malo(req.ip);
    if (!k || k.revocada) throw fallo(401, 'Clave no válida o revocada', 'clave_no_valida');
    if (k.caduca && new Date(`${k.caduca}T23:59:59`) < new Date()) throw fallo(401, 'La clave ha caducado', 'clave_caducada');
    res.locals.claveId = k.id;
    if (k.ips.length && !k.ips.some((r) => ipEn(req.ip, r))) throw fallo(403, `Esta clave no se puede usar desde ${req.ip}`, 'ip_no_permitida');
    req.clave = k;
    limitar(k.id, res);
    query('UPDATE integracion_claves SET ultimo_uso = now(), ultima_ip = $2, usos = usos + 1 WHERE id = $1', [k.id, req.ip]).catch(() => {});
    next();
  } catch (e) { next(e); }
}
const puedeLeer = (k, area) => k.leer.includes(area) || k.escribir.includes(area);
function exigir(req, area, modo) {
  const k = req.clave;
  if (modo === 'escribir' ? !k.escribir.includes(area) : !puedeLeer(k, area)) {
    throw fallo(403, `La clave no tiene permiso para ${modo} «${area}»`, 'sin_permiso');
  }
}

/* ---------- lectura ---------- */
const fechaOk = (s) => (/^\d{4}-\d{2}-\d{2}([T ][\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/.test(String(s || '')) && !Number.isNaN(Date.parse(s)) ? String(s) : null);
function camposDe(def, k, pedidos) {
  let nombres = Object.keys(def.campos).filter((n) => k.costes || !(def.sensibles || []).includes(n));
  if (pedidos) {
    const q = String(pedidos).split(',').map((s) => s.trim()).filter(Boolean);
    const malos = q.filter((n) => !nombres.includes(n));
    if (malos.length) throw fallo(400, `Campos desconocidos: ${malos.join(', ')}`, 'campo_desconocido');
    nombres = q.includes('id') ? q : ['id', ...q];
  }
  return nombres;
}
function filtrosDe(def) {
  const out = {};
  for (const f of def.filtros || []) { const [n, expr] = f.split(':'); out[n] = expr || def.campos[n]; }
  return out;
}

async function leer(def, k, qs, unoId) {
  const nombres = camposDe(def, k, qs.campos);
  const sel = nombres.map((n) => `${def.campos[n]} AS "${n}"`).join(', ');
  const w = []; const v = [];
  const p = (x) => { v.push(x); return `$${v.length}`; };
  const id = def.campos.id;
  if (unoId != null) w.push(`${id} = ${p(unoId)}`);
  else {
    const desde = Number(qs.desde_id || 0);
    if (!Number.isInteger(desde) || desde < 0) throw fallo(400, 'desde_id debe ser un número', 'parametro');
    if (desde) w.push(`${id} > ${p(desde)}`);
    if (qs.cambiado_desde != null) {
      const f = fechaOk(qs.cambiado_desde); if (!f) throw fallo(400, 'cambiado_desde: fecha AAAA-MM-DD o ISO 8601', 'parametro');
      w.push(`${def.a}.api_cambiado >= ${p(f)}::timestamptz`);
    }
    for (const [nom, cmp] of [['fecha_desde', '>='], ['fecha_hasta', '<=']]) {
      if (qs[nom] == null) continue;
      if (!def.fecha) throw fallo(400, `«${nom}» no se puede usar en este recurso`, 'parametro');
      const f = fechaOk(qs[nom]); if (!f) throw fallo(400, `${nom}: fecha AAAA-MM-DD`, 'parametro');
      w.push(`${def.fecha} ${cmp} ${p(f.slice(0, 10))}::date`);
    }
    const fl = filtrosDe(def);
    for (const [nom, expr] of Object.entries(fl)) {
      if (qs[nom] == null || qs[nom] === '') continue;
      const val = String(qs[nom]);
      if (val === 'null') w.push(`${expr} IS NULL`);
      else if (/^(true|false)$/.test(val) && /activ|interno|liberado|es_portes|propuesta/.test(nom)) w.push(`${expr} = ${p(val === 'true')}`);
      else w.push(`${expr}::text = ${p(val)}`);
    }
    const desconocidos = Object.keys(qs).filter((x) => !['campos', 'desde_id', 'cambiado_desde', 'fecha_desde', 'fecha_hasta', 'limite', 'formato', ...Object.keys(fl)].includes(x));
    if (desconocidos.length) throw fallo(400, `Parámetros desconocidos: ${desconocidos.join(', ')} (filtros de este recurso: ${Object.keys(fl).join(', ') || 'ninguno'})`, 'parametro');
  }
  const lim = unoId != null ? 1 : Math.min(Math.max(Number(qs.limite) || PAG_DEF, 1), PAG_MAX);
  const { rows } = await query(`SELECT ${sel}, ${def.a}.api_cambiado AS "cambiado" ${def.from} ${w.length ? `WHERE ${w.join(' AND ')}` : ''} ORDER BY ${id} LIMIT ${lim + 1}`, v);
  const hay = rows.length > lim;
  return { datos: hay ? rows.slice(0, lim) : rows, siguiente: hay ? rows[lim - 1].id : null, limite: lim };
}

// CSV para Excel en español: «;», coma decimal, fechas AAAA-MM-DD, UTF-8 con BOM
function csv(filas) {
  if (!filas.length) return '﻿';
  const cols = Object.keys(filas[0]);
  const celda = (x) => {
    if (x == null) return '';
    if (x instanceof Date) x = x.toISOString();
    else if (typeof x === 'number') return String(x).replace('.', ',');
    else if (typeof x === 'boolean') return x ? 'sí' : 'no';
    else if (typeof x === 'object') x = JSON.stringify(x);
    x = String(x);
    return /[;"\n\r]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x;
  };
  return `﻿${cols.join(';')}\r\n${filas.map((f) => cols.map((c) => celda(f[c])).join(';')).join('\r\n')}\r\n`;
}

/* ---------- escritura ---------- */
const txt = (x, n = 200) => { const s = String(x ?? '').trim(); return s ? s.slice(0, n) : null; };
const cifNorm = (c) => (c ? String(c).replace(/[\s.-]/g, '').toUpperCase() : null);
const num = (x, nombre) => { if (x == null || x === '') return null; const n = Number(String(x).replace(',', '.')); if (!Number.isFinite(n)) throw fallo(422, `${nombre}: no es un número`, 'validacion'); return n; };
const fecha = (x, nombre) => { if (x == null || x === '') return null; const f = fechaOk(x); if (!f) throw fallo(422, `${nombre}: fecha AAAA-MM-DD`, 'validacion'); return f.slice(0, 10); };
function soloCampos(b, permitidos) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw fallo(422, 'El cuerpo debe ser un objeto JSON', 'validacion');
  const otros = Object.keys(b).filter((x) => !permitidos.includes(x));
  if (otros.length) throw fallo(422, `Campos no admitidos: ${otros.join(', ')} (admitidos: ${permitidos.join(', ')})`, 'validacion');
}

// alta o actualización por CIF o código externo (nunca duplica)
async function upsertTercero(tabla, b, campos) {
  soloCampos(b, campos);
  const cif = cifNorm(b.cif);
  const o = {};
  for (const c of campos) if (b[c] !== undefined) o[c] = c === 'cif' ? cif : c === 'plazo_dias' ? num(b[c], c) : c === 'activo' ? b[c] !== false : txt(b[c], c === 'notas' ? 1000 : 200);
  return tx(async (c) => {
    let fila = null;
    if (tabla === 'clientes' && o.codigo_ext) fila = (await c.query('SELECT id FROM clientes WHERE codigo_ext = $1', [o.codigo_ext])).rows[0];
    if (!fila && cif) fila = (await c.query(`SELECT id FROM ${tabla} WHERE upper(regexp_replace(cif, '[\\s.-]', '', 'g')) = $1 ORDER BY id LIMIT 1`, [cif])).rows[0];
    if (fila) {
      const ks = Object.keys(o).filter((x) => o[x] !== undefined);
      if (ks.length) await c.query(`UPDATE ${tabla} SET ${ks.map((x, i) => `${x} = $${i + 2}`).join(', ')} WHERE id = $1`, [fila.id, ...ks.map((x) => o[x])]);
      return { id: fila.id, creado: false };
    }
    if (!o.nombre) throw fallo(422, 'Falta «nombre» (y no hay ningún registro con ese CIF / código para actualizar)', 'validacion');
    const ks = Object.keys(o);
    const { rows: [n] } = await c.query(`INSERT INTO ${tabla} (${ks.join(', ')}) VALUES (${ks.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`, ks.map((x) => o[x]));
    return { id: n.id, creado: true };
  });
}

const ESCRITURAS = {
  'POST /clientes': { area: 'terceros', desc: 'Alta o actualización de un cliente (busca por codigo_ext y luego por CIF)',
    fn: async (b) => { const r = await upsertTercero('clientes', b, ['nombre', 'nombre_comercial', 'cif', 'codigo_ext', 'tipo', 'direccion_fiscal', 'telefono', 'email', 'email_facturas', 'forma_pago', 'cuenta_contable', 'activo']);
      return [r.creado ? 201 : 200, { ...r, recurso: 'clientes' }]; } },
  'POST /proveedores': { area: 'terceros', desc: 'Alta o actualización de un proveedor (busca por CIF)',
    fn: async (b) => { const r = await upsertTercero('proveedores', b, ['nombre', 'cif', 'email', 'email_admin', 'telefono', 'contacto', 'localidad', 'forma_pago', 'plazo_dias', 'cuenta_contable', 'activo']);
      return [r.creado ? 201 : 200, { ...r, recurso: 'proveedores' }]; } },
  'POST /precios': { area: 'articulos', desc: 'Nuevo precio de compra (tarifa de un proveedor). Se añade; el histórico no se borra.',
    fn: async (b) => {
      soloCampos(b, ['articulo_id', 'descripcion', 'proveedor_id', 'proveedor_cif', 'precio', 'unidad', 'cantidad', 'fecha', 'validez', 'nota']);
      const precio = num(b.precio, 'precio'); if (precio == null || precio < 0) throw fallo(422, 'Falta «precio» (≥ 0)', 'validacion');
      let prov = b.proveedor_id ? Number(b.proveedor_id) : null;
      if (!prov && b.proveedor_cif) prov = (await query(`SELECT id FROM proveedores WHERE upper(regexp_replace(cif, '[\\s.-]', '', 'g')) = $1 ORDER BY id LIMIT 1`, [cifNorm(b.proveedor_cif)])).rows[0]?.id;
      if (!prov) throw fallo(422, 'Falta el proveedor (proveedor_id o proveedor_cif de uno que exista)', 'validacion');
      let art = b.articulo_id ? Number(b.articulo_id) : null;
      if (art && !(await query('SELECT 1 FROM catalogo WHERE id = $1', [art])).rows.length) throw fallo(422, 'articulo_id no existe', 'validacion');
      const desc = txt(b.descripcion, 300) || (art ? (await query('SELECT nombre FROM catalogo WHERE id = $1', [art])).rows[0].nombre : null);
      if (!desc) throw fallo(422, 'Falta «descripcion» o «articulo_id»', 'validacion');
      const unidad = txt(b.unidad, 20);
      const { norm } = require('./precios');
      const { rows: [n] } = await query(
        `INSERT INTO precios (catalogo_id, descripcion, desc_norm, proveedor_id, precio, unidad, cantidad, fecha, validez, origen, via, nota, unidad_base, precio_base)
         VALUES ($1,$2,$3,$4,$5,$6,$7,COALESCE($8::date, CURRENT_DATE),$9,'manual','api',$10,$6,$5) RETURNING id`,
        [art, desc, norm(desc), prov, precio, unidad, num(b.cantidad, 'cantidad'), fecha(b.fecha, 'fecha'), fecha(b.validez, 'validez'), txt(b.nota, 300) || 'Cargado por la API']);
      return [201, { id: n.id, recurso: 'precios' }];
    } },
  'PATCH /certificaciones/:id': { area: 'ventas', desc: 'Apuntar la factura (factura_num, factura_fecha, vence) o el cobro (cobrada_en) de una certificación aprobada',
    fn: async (b, id) => {
      soloCampos(b, ['factura_num', 'factura_fecha', 'vence', 'cobrada_en']);
      const { rows: [c] } = await query('SELECT id, estado FROM certificaciones WHERE id = $1', [id]);
      if (!c) throw fallo(404, 'No existe esa certificación', 'no_existe');
      if (b.factura_num !== undefined) {
        if (!['aprobada', 'facturada'].includes(c.estado)) throw fallo(409, `La certificación está «${c.estado}»: solo se factura una aprobada`, 'estado');
        const n = txt(b.factura_num, 40); if (!n) throw fallo(422, 'factura_num vacío', 'validacion');
        await query(`UPDATE certificaciones SET estado = 'facturada', factura_num = $2, factura_fecha = COALESCE($3::date, factura_fecha, CURRENT_DATE), vence = COALESCE($4::date, vence) WHERE id = $1`,
          [id, n, fecha(b.factura_fecha, 'factura_fecha'), fecha(b.vence, 'vence')]);
        c.estado = 'facturada';
      } else if (b.factura_fecha !== undefined || b.vence !== undefined) {
        if (!['facturada', 'cobrada'].includes(c.estado)) throw fallo(409, 'Primero se apunta factura_num', 'estado');
        await query('UPDATE certificaciones SET factura_fecha = COALESCE($2::date, factura_fecha), vence = COALESCE($3::date, vence) WHERE id = $1', [id, fecha(b.factura_fecha, 'factura_fecha'), fecha(b.vence, 'vence')]);
      }
      if (b.cobrada_en !== undefined) {
        if (!['facturada', 'cobrada'].includes(c.estado)) throw fallo(409, 'Primero se apunta la factura', 'estado');
        await query(`UPDATE certificaciones SET estado = 'cobrada', cobrada_en = COALESCE($2::date, CURRENT_DATE) WHERE id = $1`, [id, fecha(b.cobrada_en, 'cobrada_en')]);
      }
      return [200, { id, recurso: 'certificaciones' }];
    } },
  'POST /documentos/exportados': { area: 'contabilidad', desc: 'Marcar facturas/albaranes aprobados como ya pasados a contabilidad (lote = el asiento o la remesa)',
    fn: async (b) => {
      soloCampos(b, ['ids', 'lote']);
      const ids = Array.isArray(b.ids) ? b.ids.map(Number).filter((x) => Number.isInteger(x) && x > 0) : [];
      if (!ids.length || ids.length > 1000) throw fallo(422, '«ids»: lista de 1 a 1000 documentos', 'validacion');
      const lote = txt(b.lote, 60); if (!lote) throw fallo(422, 'Falta «lote» (p. ej. el nº de asiento o la fecha del pase)', 'validacion');
      const { rows } = await query(`UPDATE documentos_coste SET estado = 'exportado', exportado_lote = $2, exportado_en = now()
                                    WHERE id = ANY($1) AND estado IN ('aprobado', 'exportado') RETURNING id`, [ids, lote]);
      const hechos = rows.map((r) => r.id);
      return [200, { marcados: hechos, no_marcados: ids.filter((x) => !hechos.includes(x)), aviso: hechos.length < ids.length ? 'Solo se marcan los documentos aprobados' : undefined }];
    } },
};

/* ---------- registro ---------- */
function registrar(req, res, inicio) {
  res.on('finish', () => {
    if (!req.clave && ![401, 403, 429].includes(res.statusCode)) return;
    query('INSERT INTO integracion_registro (clave_id, metodo, ruta, estado, ms, ip, filas, error) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
      [req.clave?.id || res.locals.claveId || null, req.method, req.originalUrl.slice(0, 300), res.statusCode, Date.now() - inicio, req.ip, res.locals.filas ?? null, res.locals.error || null]).catch(() => {});
  });
}

/* ---------- rutas ---------- */
function montar(app) {
  const r = express.Router();
  r.use((req, res, next) => { registrar(req, res, Date.now()); res.set('Cache-Control', 'no-store'); next(); });
  r.use(entrar);
  const h = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);

  r.get('/', h(async (req, res) => {
    const k = req.clave;
    res.json({ api: 'Planéalo', version: 1, clave: { nombre: k.nombre, prefijo: k.prefijo, leer: k.leer, escribir: k.escribir, ver_costes: k.costes, caduca: k.caduca },
      limite_por_minuto: LIMITE_MIN,
      recursos: Object.entries(R).filter(([, d]) => puedeLeer(k, d.area)).map(([n, d]) => ({ recurso: n, area: d.area, descripcion: d.desc, url: `/api/v1/${n}`,
        campos: camposDe(d, k), filtros: Object.keys(filtrosDe(d)), fecha: !!d.fecha })),
      escrituras: Object.entries(ESCRITURAS).filter(([, e]) => k.escribir.includes(e.area)).map(([ruta, e]) => ({ ruta: ruta.replace(' ', ' /api/v1'), area: e.area, descripcion: e.desc })) });
  }));

  // escrituras (idempotentes con Idempotency-Key)
  for (const [ruta, e] of Object.entries(ESCRITURAS)) {
    const [metodo, camino] = ruta.split(' ');
    r[metodo.toLowerCase()](camino, h(async (req, res) => {
      exigir(req, e.area, 'escribir');
      const idem = txt(req.headers['idempotency-key'], 100);
      if (idem) {
        const { rows: [p] } = await query('SELECT metodo, ruta, estado, respuesta FROM integracion_idem WHERE clave_id = $1 AND idem = $2 AND en > now() - interval \'24 hours\'', [req.clave.id, idem]);
        if (p) {
          if (p.metodo !== req.method || p.ruta !== req.originalUrl) throw fallo(422, 'Esa Idempotency-Key ya se usó para otra petición', 'idempotencia');
          res.set('Idempotent-Replayed', 'true'); return res.status(p.estado).json(p.respuesta);
        }
      }
      const id = req.params.id != null ? Number(req.params.id) : undefined;
      if (id !== undefined && !(Number.isInteger(id) && id > 0)) throw fallo(404, 'No existe', 'no_existe');
      const [estado, cuerpo] = await e.fn(req.body, id);
      if (idem) await query('INSERT INTO integracion_idem (clave_id, idem, metodo, ruta, estado, respuesta) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING',
        [req.clave.id, idem, req.method, req.originalUrl, estado, JSON.stringify(cuerpo)]);
      res.locals.filas = 1;
      res.status(estado).json(cuerpo);
    }));
  }

  r.get('/:recurso', h(async (req, res) => {
    const def = R[req.params.recurso];
    if (!def) throw fallo(404, `No existe el recurso «${req.params.recurso}». Lista en GET /api/v1`, 'no_existe');
    exigir(req, def.area, 'leer');
    const out = await leer(def, req.clave, req.query);
    res.locals.filas = out.datos.length;
    if (out.siguiente) res.set('Link', `<${req.path.replace(/^\//, '/api/v1/')}?${new URLSearchParams({ ...req.query, desde_id: out.siguiente })}>; rel="next"`);
    if (req.query.formato === 'csv') {
      res.set('Content-Type', 'text/csv; charset=utf-8');
      res.set('Content-Disposition', `attachment; filename="planealo-${req.params.recurso}.csv"`);
      if (out.siguiente) res.set('X-Siguiente', String(out.siguiente));
      return res.send(csv(out.datos));
    }
    if (req.query.formato && req.query.formato !== 'json') throw fallo(400, 'formato: json o csv', 'parametro');
    res.json(out);
  }));
  r.get('/:recurso/:id', h(async (req, res) => {
    const def = R[req.params.recurso];
    if (!def) throw fallo(404, `No existe el recurso «${req.params.recurso}»`, 'no_existe');
    exigir(req, def.area, 'leer');
    const id = Number(req.params.id); if (!(Number.isInteger(id) && id > 0)) throw fallo(404, 'No existe', 'no_existe');
    const out = await leer(def, req.clave, { campos: req.query.campos }, id);
    if (!out.datos.length) throw fallo(404, 'No existe', 'no_existe');
    res.locals.filas = 1;
    res.json(out.datos[0]);
  }));
  r.use((req, res, next) => next(fallo(404, 'Ruta no encontrada en la API v1. Lista en GET /api/v1', 'no_existe')));
  r.use((err, req, res, next) => {   // eslint-disable-line no-unused-vars
    let estado = err.status || (err.type === 'entity.parse.failed' ? 400 : 500);
    let msg = err.status ? err.message : err.type === 'entity.parse.failed' ? 'JSON mal formado' : 'Error interno';
    if (!err.status && err.code === '23505') { estado = 409; msg = 'Ya existe un registro igual'; }
    if (!err.status && (err.code === '23503' || err.code === '22P02')) { estado = 422; msg = 'Referencia o valor no válido'; }
    if (estado === 500) console.error('[api v1]', err);
    res.locals.error = msg.slice(0, 200);
    res.status(estado).json({ error: msg, codigo: err.datos?.codigo || (estado === 500 ? 'interno' : 'error') });
  });
  app.use('/api/v1', r);
}

/* ---------- gestión de claves (⚙ Ajustes › Integraciones, con sesión) ---------- */
function gestion(app, asyncH) {
  const admin = auth.permiso('usuarios');
  const listaAreas = (x) => (Array.isArray(x) ? [...new Set(x.filter((a) => AREAS[a]))] : []);
  app.get('/api/integraciones', admin, asyncH(async (req, res) => {
    await preparar();
    const { rows: claves } = await query(`SELECT k.id, k.nombre, k.prefijo, k.leer, k.escribir, k.costes, k.ips, k.caduca, k.notas, k.creado, k.ultimo_uso, k.ultima_ip, k.usos, k.revocada,
        u.nombre AS creado_por FROM integracion_claves k LEFT JOIN usuarios u ON u.id = k.creado_por ORDER BY k.revocada IS NOT NULL, k.id DESC`);
    const { rows: registro } = await query(`SELECT g.en, g.metodo, g.ruta, g.estado, g.ms, g.ip, g.filas, g.error, k.nombre AS clave
        FROM integracion_registro g LEFT JOIN integracion_claves k ON k.id = g.clave_id ORDER BY g.id DESC LIMIT 200`);
    res.json({ areas: AREAS, claves, registro, limite_por_minuto: LIMITE_MIN,
      escrituras: Object.entries(ESCRITURAS).map(([ruta, e]) => ({ ruta, area: e.area, descripcion: e.desc })) });
  }));
  const leerClave = (b) => {
    const o = { nombre: txt(b.nombre, 80), leer: listaAreas(b.leer), escribir: listaAreas(b.escribir), costes: !!b.costes, notas: txt(b.notas, 500) };
    if (!o.nombre) throw fallo(400, 'Ponle un nombre (para qué programa es)');
    if (!o.leer.length && !o.escribir.length) throw fallo(400, 'Marca al menos un área');
    o.ips = (Array.isArray(b.ips) ? b.ips : String(b.ips || '').split(/[\s,;]+/)).map((s) => s.trim()).filter(Boolean);
    for (const ip of o.ips) if (!/^(\d{1,3}\.){3}\d{1,3}(\/\d{1,2})?$|^[0-9a-f:]+$/i.test(ip)) throw fallo(400, `IP no válida: ${ip}`);
    o.caduca = b.caduca ? fecha(b.caduca, 'caducidad') : null;
    return o;
  };
  app.post('/api/integraciones', admin, asyncH(async (req, res) => {
    await preparar();
    const o = leerClave(req.body || {});
    const clave = `s360int_${crypto.randomBytes(24).toString('base64url')}`;
    const { rows: [k] } = await query(`INSERT INTO integracion_claves (nombre, hash, prefijo, leer, escribir, costes, ips, caduca, notas, creado_por)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`, [o.nombre, hashClave(clave), clave.slice(0, 14), o.leer, o.escribir, o.costes, o.ips, o.caduca, o.notas, req.usuario.id]);
    res.status(201).json({ id: k.id, clave, aviso: 'Cópiala ahora: no se vuelve a mostrar.' });
  }));
  app.put('/api/integraciones/:id', admin, asyncH(async (req, res) => {
    const o = leerClave(req.body || {});
    const { rowCount } = await query('UPDATE integracion_claves SET nombre=$2, leer=$3, escribir=$4, costes=$5, ips=$6, caduca=$7, notas=$8 WHERE id = $1 AND revocada IS NULL',
      [Number(req.params.id), o.nombre, o.leer, o.escribir, o.costes, o.ips, o.caduca, o.notas]);
    if (!rowCount) throw fallo(404, 'No existe o está revocada');
    res.json({ ok: true });
  }));
  app.delete('/api/integraciones/:id', admin, asyncH(async (req, res) => {
    await query('UPDATE integracion_claves SET revocada = now() WHERE id = $1 AND revocada IS NULL', [Number(req.params.id)]);
    res.json({ ok: true });
  }));
}

// limpieza diaria: registro 90 días, idempotencia 2 días
function programar() {
  const limpiar = () => preparar().then(() => Promise.all([
    query(`DELETE FROM integracion_registro WHERE en < now() - interval '90 days'`),
    query(`DELETE FROM integracion_idem WHERE en < now() - interval '2 days'`),
  ])).catch((e) => console.warn('[api v1]', e.message));
  setTimeout(limpiar, 60000).unref();
  setInterval(limpiar, 24 * 3600000).unref();
  setInterval(() => { const t = Date.now() - 120000; for (const [k, v] of VENTANAS) if (v.inicio < t) VENTANAS.delete(k); for (const [k, v] of MALOS) if (v.desde < t - 600000) MALOS.delete(k); }, 300000).unref();
}

module.exports = { montar, gestion, programar, preparar, R, AREAS, csv };
