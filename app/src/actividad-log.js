/* 📜 Log de actividad · qué hace cada persona en Planéalo, para hacer su parte y para los Movimientos de cada proyecto.
   · Una línea por GESTO: cada cambio que sale bien (POST, PUT, PATCH, DELETE) deja quién, cuándo, en qué módulo y, si se
     sabe, de qué proyecto, OT o presupuesto. Las ediciones seguidas del mismo objeto (10 min) se juntan en una sola línea
     (`n` veces, de `en` a `hasta`).
   · NO se guarda: lo que se mira (lecturas), el tiempo de pantalla, ni el contenido de lo que se escribe.
   · Proyecto/OT: de lo que devuelve la ruta o lo que se envía (proyecto_id, orden_id, tarea_id…) y, si no, del objeto de
     la ruta (/api/tareas/12 → su OT → su proyecto).
   · Área: la de la persona (Recursos › Parte automático) o, si no tiene, la del módulo.
   · Conservación: 13 meses (el resumen queda en los partes). */
const { query } = require('./db');

const NO = /^\/api\/(parte\/reparto|oficina\/|login|logout|recuperar|restablecer|activar|eventos|pin\/|push|plan-vista|me\b|mejoras|ia\/|dos-pasos|archivos\/temp|actividad)/;

// módulo (primer tramo de la ruta) → área y nombre para leerlo
const MODULOS = {
  recursos: ['rrhh', 'recurso'], expedientes: ['comercial', 'expediente'], citas: ['comercial', 'cita'],
  p2: ['comercial', 'presupuesto'], presupuestos: ['comercial', 'presupuesto'], 'presupuesto-lineas': ['comercial', 'presupuesto'], 'presupuesto-partidas': ['comercial', 'presupuesto'],
  'presupuesto-capitulos': ['comercial', 'presupuesto'], 'presupuesto-opciones': ['comercial', 'presupuesto'], 'presupuesto-clausulas': ['comercial', 'presupuesto'],
  'presupuestos-adjuntos': ['comercial', 'presupuesto'], oferta: ['comercial', 'oferta'], clientes: ['comercial', 'cliente'], obras: ['comercial', 'obra'],
  certificaciones: ['administracion', 'certificación'], 'costes-docs': ['administracion', 'factura o gasto'], documentos: ['administracion', 'documentación'],
  'centros-coste': ['administracion', 'centro de coste'], recepciones: ['administracion', 'recepción de obra'], 'compras-locales': ['administracion', 'compra local'],
  compras: ['compras', 'pedido o petición de precio'], proveedores: ['compras', 'proveedor'], tarifas: ['compras', 'tarifa'], tarifa: ['compras', 'tarifa'], precios: ['compras', 'precio'],
  planos: ['tecnico', 'plano'], escandallo: ['tecnico', 'escandallo'], piezas: ['tecnico', 'despiece'], partidas: ['tecnico', 'partida'], composiciones: ['tecnico', 'composición'],
  onshape: ['tecnico', 'Onshape'], ordenes: ['tecnico', 'OT'], tareas: ['tecnico', 'tarea'], 'tarea-material': ['tecnico', 'material de tarea'], proyectos: ['operaciones', 'proyecto'],
  inventario: ['logistica', 'stock'], envios: ['logistica', 'envío'], envio: ['logistica', 'envío'], 'entregas-obra': ['logistica', 'entrega en obra'], logistica: ['logistica', 'logística'],
  tramos: ['operaciones', 'planificación'], equipo: ['operaciones', 'equipo'], parte: ['operaciones', 'parte'], registros: ['operaciones', 'parte'], incidencias: ['operaciones', 'incidencia'],
  ausencias: ['rrhh', 'ausencia'], rrhh: ['rrhh', 'RRHH'], personal: ['rrhh', 'persona'], empleo: ['rrhh', 'selección'], usuarios: ['rrhh', 'usuario'], turnos: ['rrhh', 'turno'],
  correo: ['comercial', 'correo'], webmail: ['comercial', 'correo'], buzones: ['administracion', 'correo'],
};
const AREAS = { comercial: 'Comercial', administracion: 'Administración', rrhh: 'RRHH', operaciones: 'Operaciones', oficina: 'Oficina técnica y compras', tecnico: 'Oficina técnica', compras: 'Compras', logistica: 'Logística' };

// de un objeto de la ruta a su OT / proyecto / presupuesto
const POR_TABLA = {
  ordenes: `SELECT id AS orden_id, proyecto_id FROM ordenes WHERE id = $1`,
  tareas: `SELECT t.orden_id, o.proyecto_id FROM tareas t JOIN ordenes o ON o.id = t.orden_id WHERE t.id = $1`,
  tramos: `SELECT t.orden_id, o.proyecto_id FROM tramos x JOIN tareas t ON t.id = x.tarea_id JOIN ordenes o ON o.id = t.orden_id WHERE x.id = $1`,
  registros: `SELECT t.orden_id, o.proyecto_id FROM registros g JOIN tareas t ON t.id = g.tarea_id JOIN ordenes o ON o.id = t.orden_id WHERE g.id = $1`,
  proyectos: `SELECT id AS proyecto_id FROM proyectos WHERE id = $1`,
  partidas: `SELECT proyecto_id FROM partidas WHERE id = $1`,
  certificaciones: `SELECT proyecto_id FROM certificaciones WHERE id = $1`,
  piezas: `SELECT orden_id, proyecto_id FROM piezas WHERE id = $1`,
  planos: `SELECT orden_id, proyecto_id FROM planos WHERE id = $1`,
  'entregas-obra': `SELECT proyecto_id FROM entregas_obra WHERE id = $1`,
  incidencias: `SELECT orden_id, proyecto_id FROM gestion_incidencias WHERE id = $1`,
  escandallo: `SELECT (SELECT o.id FROM ordenes o WHERE o.partida_id = e.partida_id ORDER BY o.estado <> 'abierta', o.codigo LIMIT 1) AS orden_id, pa.proyecto_id
                 FROM partida_escandallo e JOIN partidas pa ON pa.id = e.partida_id WHERE e.id = $1`,
  'compras-locales': `SELECT orden_id FROM compras_locales WHERE id = $1`,
  presupuestos: `SELECT id AS presupuesto_id, proyecto_id FROM presupuestos WHERE id = $1`,
};
const RUTAS = [   // rutas con varios niveles: [regex, tabla o función]
  [/^\/api\/p2\/(?:presupuestos|leads|borradores-cliente)\/(\d+)/, 'SELECT id AS p2_id, proyecto_id FROM p2_presupuestos WHERE id = $1'],
  [/^\/api\/p2\/capitulos\/(\d+)/, 'SELECT p.id AS p2_id, p.proyecto_id FROM p2_capitulos c JOIN p2_presupuestos p ON p.id = c.presupuesto_id WHERE c.id = $1'],
  [/^\/api\/p2\/partidas\/(\d+)/, 'SELECT p.id AS p2_id, p.proyecto_id FROM p2_partidas x JOIN p2_capitulos c ON c.id = x.capitulo_id JOIN p2_presupuestos p ON p.id = c.presupuesto_id WHERE x.id = $1'],
  [/^\/api\/p2\/(?:lineas|mediciones)\/(\d+)/, null],   // la tabla según el tramo
  [/^\/api\/compras\/pedidos\/(\d+)/, 'SELECT orden_id FROM pedidos_compra WHERE id = $1'],
  [/^\/api\/compras\/solicitudes\/(\d+)/, 'SELECT orden_id, p2_presupuesto_id AS p2_id, presupuesto_id FROM solicitudes_precio WHERE id = $1'],
  [/^\/api\/certificaciones\/proyecto\/(\d+)/, 'SELECT id AS proyecto_id FROM proyectos WHERE id = $1'],
];

const num = (v) => (Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : null);
async function una(sql, id) {
  try { const { rows: [r] } = await query(sql, [id]); return r || {}; } catch { return {}; }
}

async function resolver(ruta, modulo, params, cuerpo, salida) {
  const r = { proyecto_id: null, orden_id: null, tarea_id: null, p2_id: null, presupuesto_id: null, objeto_id: null };
  const tomar = (o) => {
    if (!o || typeof o !== 'object' || Array.isArray(o)) return;
    for (const k of ['proyecto_id', 'orden_id', 'tarea_id', 'presupuesto_id']) if (!r[k] && num(o[k])) r[k] = num(o[k]);
    if (!r.p2_id && num(o.p2_presupuesto_id)) r.p2_id = num(o.p2_presupuesto_id);
  };
  tomar(salida); tomar(cuerpo);
  if (modulo === 'p2' && r.presupuesto_id) { r.p2_id = r.presupuesto_id; r.presupuesto_id = null; }   // en v2 «presupuesto_id» es el v2
  const id = num(params?.id);
  r.objeto_id = id || num(salida?.id);
  for (const [re, sql] of RUTAS) {
    const m = ruta.match(re); if (!m) continue;
    let q = sql;
    if (!q) q = /lineas/.test(ruta)
      ? 'SELECT p.id AS p2_id, p.proyecto_id FROM p2_lineas l JOIN p2_partidas x ON x.id = l.partida_id JOIN p2_capitulos c ON c.id = x.capitulo_id JOIN p2_presupuestos p ON p.id = c.presupuesto_id WHERE l.id = $1'
      : 'SELECT p.id AS p2_id, p.proyecto_id FROM p2_mediciones l JOIN p2_partidas x ON x.id = l.partida_id JOIN p2_capitulos c ON c.id = x.capitulo_id JOIN p2_presupuestos p ON p.id = c.presupuesto_id WHERE l.id = $1';
    const v = await una(q, Number(m[1]));
    for (const k of Object.keys(v)) if (!r[k] && v[k]) r[k] = v[k];
    break;
  }
  if (id && POR_TABLA[modulo] && !(modulo === 'p2')) {
    const v = await una(POR_TABLA[modulo], id);
    for (const k of Object.keys(v)) if (!r[k] && v[k]) r[k] = v[k];
  }
  // y de lo concreto a lo general
  if (r.tarea_id && !r.orden_id) Object.assign(r, { orden_id: (await una('SELECT orden_id FROM tareas WHERE id = $1', r.tarea_id)).orden_id || null });
  if (r.orden_id && !r.proyecto_id) r.proyecto_id = (await una('SELECT proyecto_id FROM ordenes WHERE id = $1', r.orden_id)).proyecto_id || null;
  if (r.p2_id && !r.proyecto_id) r.proyecto_id = (await una('SELECT proyecto_id FROM p2_presupuestos WHERE id = $1', r.p2_id)).proyecto_id || null;
  if (r.presupuesto_id && !r.proyecto_id) r.proyecto_id = (await una('SELECT proyecto_id FROM presupuestos WHERE id = $1', r.presupuesto_id)).proyecto_id || null;
  return r;
}

// el área de cada persona (su recurso: Parte automático), 5 minutos en memoria
const areas = new Map();
async function areaDe(usuarioId) {
  const c = areas.get(usuarioId);
  if (c && Date.now() - c.t < 300000) return c.a;
  const { rows: [r] } = await query('SELECT r.parte_auto FROM usuarios u LEFT JOIN recursos r ON r.id = u.recurso_id WHERE u.id = $1', [usuarioId]).catch(() => ({ rows: [] }));
  areas.set(usuarioId, { t: Date.now(), a: r?.parte_auto || null });
  return r?.parte_auto || null;
}

async function apuntar({ usuario, metodo, ruta, patron, params, cuerpo, salida, via }) {
  const modulo = (ruta.split('/')[2] || '').slice(0, 40);
  const res = await resolver(ruta, modulo, params, cuerpo, salida);
  const area = (await areaDe(usuario.id)) || MODULOS[modulo]?.[0] || null;
  const pat = String(patron || ruta.replace(/\/\d+/g, '/:id')).slice(0, 160);
  // el mismo gesto seguido (mismo usuario, ruta y objeto en 10 minutos): se junta
  const { rowCount } = await query(`UPDATE actividad SET hasta = now(), n = n + 1
     WHERE id = (SELECT id FROM actividad WHERE usuario_id = $1 AND ruta = $2 AND objeto_id IS NOT DISTINCT FROM $3 AND hasta > now() - interval '10 minutes' ORDER BY id DESC LIMIT 1)`,
  [usuario.id, pat, res.objeto_id]);
  if (rowCount) return;
  await query(`INSERT INTO actividad (usuario_id, metodo, ruta, modulo, area, objeto_id, proyecto_id, orden_id, p2_id, presupuesto_id, via)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
  [usuario.id, metodo, pat, modulo, area, res.objeto_id, res.proyecto_id, res.orden_id, res.p2_id, res.presupuesto_id, via]);
}

// Va antes de las rutas (como el notificador): guarda lo que devuelve la ruta y, al terminar bien, apunta el gesto
function middleware(req, res, next) {
  if (req.method === 'GET' || req.method === 'HEAD' || !req.path.startsWith('/api/') || NO.test(req.path)) return next();
  const json = res.json.bind(res);
  res.json = (cuerpo) => {
    res.locals.actSalida = cuerpo;
    res.locals.actParams = { ...req.params };
    res.locals.actPatron = req.route?.path ? `${req.baseUrl || ''}${req.route.path}` : null;
    return json(cuerpo);
  };
  res.on('finish', () => {
    if (res.statusCode >= 400 || !req.usuario?.id) return;
    const via = req.headers['x-ia-borrador'] === '1' ? 'agente' : req.ia ? 'sara' : String(req.usuario.via || '').startsWith('pin') || /Mobi|Android|iPhone/i.test(req.headers['user-agent'] || '') ? 'movil' : 'web';
    apuntar({ usuario: req.usuario, metodo: req.method, ruta: req.path, patron: res.locals.actPatron || (req.route?.path ? `${req.baseUrl || ''}${req.route.path}` : null),
      params: res.locals.actParams || req.params, cuerpo: req.body, salida: res.locals.actSalida, via })
      .catch((e) => console.warn('actividad:', e.message.slice(0, 120)));
  });
  next();
}

// lo que entra de fuera (Onshape, correo enviado…): se apunta igual
async function apuntarExterno(usuarioId, { modulo, ruta, proyecto_id = null, orden_id = null, p2_id = null, en = null, via = 'externo' }) {
  const area = (await areaDe(usuarioId)) || MODULOS[modulo]?.[0] || null;
  await query(`INSERT INTO actividad (usuario_id, en, hasta, metodo, ruta, modulo, area, proyecto_id, orden_id, p2_id, via)
     VALUES ($1, COALESCE($2::timestamptz, now()), COALESCE($2::timestamptz, now()), 'EXT', $3, $4, $5, $6, $7, $8, $9)`,
  [usuarioId, en, ruta, modulo, area, proyecto_id, orden_id, p2_id, via]);
}

// texto de una línea («Cambió un presupuesto», «Creó un pedido o petición de precio»)
function texto(a) {
  const nombre = MODULOS[a.modulo]?.[1] || a.modulo || 'algo';
  const verbo = { POST: /\/(enviar|aceptar|aprobar|cerrar|marcar|recibir|confirmar|imputar|liberar|subir)/.test(a.ruta || '') ? 'Acción en' : 'Creó o añadió en', PUT: 'Cambió', PATCH: 'Cambió', DELETE: 'Quitó algo de', EXT: 'Trabajó en' }[a.metodo] || 'Trabajó en';
  // la acción es el último tramo de la ruta, si no termina en un objeto (/pedidos/:id/enviar → «enviar»; /presupuestos/:id → nada)
  const partes = (a.ruta || '').split('/').filter((x) => x && x !== 'api');
  const ultima = partes[partes.length - 1] || '';
  const accion = partes.length > 1 && !ultima.startsWith(':') ? ultima.replace(/\(.*\)$/, '') : null;
  return `${verbo} ${nombre}${accion && !/^(p2|id)$/.test(accion) && accion !== a.modulo ? ` · ${accion.replace(/-/g, ' ')}` : ''}${a.n > 1 ? ` (${a.n} veces)` : ''}`;
}

// conservación: 13 meses
function arrancar() {
  const limpiar = () => query(`DELETE FROM actividad WHERE en < now() - interval '13 months'`).catch(() => {});
  setTimeout(limpiar, 60000).unref?.();
  setInterval(limpiar, 24 * 3600 * 1000).unref?.();
}

module.exports = { middleware, apuntar, apuntarExterno, resolver, texto, arrancar, MODULOS, AREAS };
