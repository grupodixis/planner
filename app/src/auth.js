const crypto = require('crypto');
const { query } = require('./db');

const COOKIE = 's360_sesion';
const DURACION_MS = 1000 * 60 * 60 * 12; // 12 h

// Permisos que puede tener un rol. Ver lo tiene cualquiera con cuenta.
const PERMISOS = {
  planificar: 'Planificar en el cuadrante y rellenar el parte del día (horas reales, faltas)',
  proyectos: 'Proyectos, partidas, OTs, tareas e importación',
  recursos: 'Recursos, áreas de trabajo, tipos y semillero',
  usuarios: 'Usuarios y roles',
  informes: 'Ver informes de horas y resultados',
  costes: 'Control de costes: importes, coste/hora, márgenes (también los € de Informes)',
  vacaciones_ops: 'Vacaciones: primer visto bueno (Operaciones)',
  vacaciones_rrhh: 'Vacaciones: aprobación final (RRHH)',
  escandallo: 'Definir el escandallo (materiales) de las partidas',
  logistica: 'Logística: revisar stock y recibir material',
  compras: 'Compras: pedir a proveedores lo que falta',
  aprobar_compras: 'Aprobar pedidos de compra por encima del límite',
  pedir_compras_locales: 'Pedir compras locales (ferretería…) desde el móvil',
  mostrador: 'Mostrador: ventas rápidas en la herrería (un corte, una barra…), cobro, caja del día y paso a Factusol',
  autorizar_compras_locales: 'Autorizar compras locales (ferretería…) que piden los operarios',
  autorizar_horas_extra: 'Autorizar horas extra (fuera del turno de cada persona)',
  mi_dia: 'Apuntar su propio día (Mi día). Solo, sin otros permisos: no ve nada más',
  asignar_equipo: 'Encargado: en el móvil, repartir y cambiar el trabajo de su área (persona, día, duración, orden); Operaciones recibe aviso',
  ver_obras: 'Ver en el móvil las obras, sus OT, material y planos (sin cambiar la planificación)',
  ia: 'Usar la IA: asistente y conectar Claude Code / Antigravity (solo con sus propios permisos)',
  componer: 'Compositor: convertir presupuestos en borradores de proyecto (partidas, OTs, tareas) y crearlos',
  certificar: 'Certificaciones: condiciones, criterios de avance, preparar, aprobar y apuntar la factura y el cobro',
  aprobar_descuentos: 'Presupuestos: aprobar descuentos por encima del límite y cambiar ese límite',
  clausulas: 'Presupuestos: editar la biblioteca de cláusulas (las de cada presupuesto las cambia quien lo prepara)',
  contabilidad: 'Contabilidad: plan de cuentas, categorías y centros de coste (obras internas, estructura) y sus códigos de Contasol',
  presupuestos: 'Presupuestos: prepararlos, pedir precio para presupuestar y recibir los avisos de las peticiones que llegan a presupuestos@',
  documentos: 'Documentación: documentos de la empresa, operarios, máquinas y subcontratas, con sus vencimientos (y sus avisos)',
  correo_buzones: 'Correo: abrir las cuentas de correo de la empresa (todas sus carpetas), leer, responder, reenviar y mover, y el monitor de lo que entra',
  documentos_sensibles: 'Documentación: ver y subir los documentos sensibles (reconocimientos médicos)',
  rrhh: 'Personas (RRHH): expediente de cada empleado con lo laboral (contrato, fechas, categoría; sin salario), su ciclo de vida y sus vencimientos',
  mejoras: 'Mejoras y errores: ver todos los reportes (con sus capturas) y los fallos que la app apunta sola, y gestionarlos',
};
// Permisos de un usuario «u»: la suma de sus roles (el principal y los añadidos), más los que se le dan a mano,
// menos los que se le quitan a mano. Los roles son plantillas; el ajuste fino es por persona.
const SQL_PERMISOS = `ARRAY(SELECT p FROM (SELECT unnest(rr.permisos) AS p FROM roles rr WHERE rr.clave = u.rol OR rr.clave = ANY(u.roles_extra)
                            UNION SELECT unnest(u.permisos_mas)) x
                     WHERE NOT (x.p = ANY(u.permisos_menos)) ORDER BY 1)`;
// Quien solo tiene «mi_dia» únicamente ve su pantalla Mi día (ni cuadrante, ni costes, ni lo de otros)
const soloMiDia = (u) => !!u && (u.permisos || []).includes('mi_dia') && (u.permisos || []).every((k) => k === 'mi_dia');

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${hash}`;
}

function verificarPassword(password, almacenado) {
  const [alg, salt, hash] = String(almacenado).split(':');
  if (alg !== 'scrypt' || !salt || !hash) return false;
  const calc = crypto.scryptSync(password, salt, 64);
  const esperado = Buffer.from(hash, 'hex');
  return esperado.length === calc.length && crypto.timingSafeEqual(calc, esperado);
}

// Contraseña aceptable: 8+ caracteres y no solo letras o solo números
function validarPassword(p) {
  const s = String(p || '');
  if (s.length < 8) return 'La contraseña debe tener al menos 8 caracteres';
  if (s.length > 200) return 'La contraseña es demasiado larga';
  if (/^[a-záéíóúñü]+$/i.test(s) || /^\d+$/.test(s)) return 'Mezcla letras con números o símbolos';
  return null;
}

function leerCookie(req, nombre) {
  const raw = req.headers.cookie || '';
  for (const parte of raw.split(';')) {
    const [k, ...v] = parte.trim().split('=');
    if (k === nombre) return decodeURIComponent(v.join('='));
  }
  return null;
}

async function crearSesion(res, usuarioId, { duracionMs = DURACION_MS, via = null } = {}) {
  const token = crypto.randomBytes(32).toString('hex');
  const expira = new Date(Date.now() + duracionMs);
  await query('INSERT INTO sesiones (token, usuario_id, expira, via) VALUES ($1,$2,$3,$4)', [token, usuarioId, expira, via]);
  await query('UPDATE usuarios SET ultimo_acceso = now() WHERE id = $1', [usuarioId]);
  await query('DELETE FROM sesiones WHERE expira < now()');
  // Secure siempre que se entra por HTTPS (detrás del proxy) o si se fuerza por variable
  const segura = process.env.COOKIE_SECURE === 'true' || res.req?.secure || res.req?.headers?.['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  res.setHeader('Set-Cookie',
    `${COOKIE}=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${Math.round(duracionMs / 1000)}${segura}`);
  return token;
}

async function cerrarSesion(req, res) {
  const token = leerCookie(req, COOKIE);
  if (token) await query('DELETE FROM sesiones WHERE token = $1', [token]);
  res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`);
}

const tokenActual = (req) => leerCookie(req, COOKIE);

// Middleware: carga req.usuario (con sus permisos) o responde 401
// Llamadas internas de la pasarela de IA (src/ia.js): solo desde esta máquina, con el secreto del proceso y SOLO GET.
// Cargan el usuario en cuyo nombre actúa la IA, con sus permisos (nunca más).
const SECRETO_IA = crypto.randomBytes(32).toString('hex');
const LOCAL = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
async function sesionIA(req, res, next) {
  const dado = Buffer.from(String(req.headers['x-ia-clave'] || ''));
  const bueno = Buffer.from(SECRETO_IA);
  if (!LOCAL.has(req.socket.remoteAddress) || dado.length !== bueno.length || !crypto.timingSafeEqual(dado, bueno)) {
    return res.status(401).json({ error: 'No autenticado' });
  }
  /* Borradores de presupuesto v2: los agentes (Aparejador, Despiece…) escriben directamente, sin tarjeta de
     confirmación, pero SOLO en presupuestos v2 y en las rutas de componer (nunca el banco, ni borrar un presupuesto, ni
     el estado o los márgenes). La API comprueba además que el presupuesto siga en preparación, y todo queda en el
     historial con el nombre del agente. Lo revisa una persona antes de enviarlo. */
  const BORRADOR = [
    ['POST', /^\/api\/p2\/presupuestos$/], ['POST', /^\/api\/p2\/presupuestos\/\d+\/capitulos$/],
    ['POST', /^\/api\/p2\/capitulos\/\d+\/partidas$/], ['PUT', /^\/api\/p2\/partidas\/\d+$/],
    ['POST', /^\/api\/p2\/partidas\/\d+\/(lineas|mediciones|pasar-a|texto-material)$/],
    ['PUT', /^\/api\/p2\/(lineas|mediciones)\/\d+$/], ['DELETE', /^\/api\/p2\/(lineas|mediciones)\/\d+$/],
    ['POST', /^\/api\/p2\/presupuestos\/\d+\/observaciones$/], ['PUT', /^\/api\/p2\/observaciones\/\d+$/],
    // Proyectista: plantillas del banco SOLO en borrador (la API lo fuerza), probarlas y proponer artículos
    // Proyectista con Pablo dentro de una plantilla: la API solo lo deja con una sesión abierta desde esa plantilla (x-ia-trabajo)
    ['POST', /^\/api\/p2\/banco\/\d+\/lineas$/], ['POST', /^\/api\/p2\/banco\/\d+\/copia-chat$/], ['PUT', /^\/api\/p2\/banco\/\d+$/], ['POST', /^\/api\/p2\/aprendizajes$/],
    ['POST', /^\/api\/p2\/banco\/plantillas$/], ['POST', /^\/api\/p2\/banco\/\d+\/probar$/], ['POST', /^\/api\/p2\/articulos-propuestos$/], ['POST', /^\/api\/p2\/presupuestos\/\d+\/preguntas$/],
    // Mejoras y errores: tratarlas con Claude por el conector (estado, prioridad y nota); la API exige el permiso «mejoras»
    ['PATCH', /^\/api\/mejoras\/\d+$/],
  ];
  const ruta = String(req.originalUrl || '').split('?')[0];
  const esBorrador = req.headers['x-ia-borrador'] === '1' && BORRADOR.some(([m, re]) => m === req.method && re.test(ruta));
  if (req.method !== 'GET' && !esBorrador) {
    // Solo para ejecutar un cambio que la persona ha confirmado en la tarjeta del asistente: mismo usuario, método y ruta
    const pid = Number(req.headers['x-ia-propuesta']);
    const { rows: [pr] } = pid ? await query(`SELECT usuario_id, metodo, ruta FROM ia_propuestas WHERE id = $1 AND estado = 'ejecutando'`, [pid]) : { rows: [] };
    if (!pr || pr.usuario_id !== Number(req.headers['x-ia-usuario']) || pr.metodo !== req.method || pr.ruta !== req.originalUrl) {
      return res.status(403).json({ error: 'La IA solo puede cambiar algo que hayas confirmado' });
    }
  }
  const { rows } = await query(
    `SELECT u.id, u.email, u.nombre, u.rol, u.recurso_id, r.nombre AS rol_nombre, u.roles_extra, ${SQL_PERMISOS} AS permisos, 'ia' AS via
       FROM usuarios u LEFT JOIN roles r ON r.clave = u.rol WHERE u.id = $1 AND u.activo`, [Number(req.headers['x-ia-usuario'])]);
  if (!rows.length) return res.status(401).json({ error: 'Usuario no válido' });
  req.usuario = rows[0];
  req.usuario.solo_mi_dia = soloMiDia(req.usuario);
  req.ia = true;
  return next();
}

async function requiereSesion(req, res, next) {
  try {
    if (req.headers['x-ia-clave']) return await sesionIA(req, res, next);
    const token = leerCookie(req, COOKIE);
    if (!token) return res.status(401).json({ error: 'No autenticado' });
    const { rows } = await query(
      `SELECT u.id, u.email, u.nombre, u.rol, u.recurso_id, r.nombre AS rol_nombre, u.roles_extra, ${SQL_PERMISOS} AS permisos, s.via
         FROM sesiones s JOIN usuarios u ON u.id = s.usuario_id LEFT JOIN roles r ON r.clave = u.rol
        WHERE s.token = $1 AND s.expira > now() AND u.activo`, [token]);
    if (!rows.length) return res.status(401).json({ error: 'Sesión caducada' });
    req.usuario = rows[0];
    // quien entra con PIN siempre puede apuntar su día (Mi día), tenga el rol que tenga
    if (String(rows[0].via || '').startsWith('pin') && !req.usuario.permisos.includes('mi_dia')) req.usuario.permisos = [...req.usuario.permisos, 'mi_dia'];
    req.usuario.solo_mi_dia = soloMiDia(req.usuario);
    next();
  } catch (e) { next(e); }
}

const tiene = (usuario, clave) => !!usuario && (usuario.permisos || []).includes(clave);

// Middleware: exige alguno de los permisos indicados
function permiso(...claves) {
  return (req, res, next) => {
    if (claves.some((k) => tiene(req.usuario, k))) return next();
    res.status(403).json({ error: 'Tu usuario no tiene permiso para esto' });
  };
}

// Compatibilidad: «puede editar algo»
function puedeEditar(req, res, next) {
  if (req.usuario && (req.usuario.permisos || []).length) return next();
  res.status(403).json({ error: 'Tu usuario es de solo consulta' });
}

/* ---------- Bloqueo tras intentos fallidos (en memoria) ---------- */
const INTENTOS = new Map();          // clave → { fallos, hasta }
const MAX_FALLOS = 5;
const BLOQUEO_MS = 15 * 60 * 1000;
function bloqueado(...claves) {
  const ahora = Date.now();
  for (const k of claves) {
    const x = INTENTOS.get(k);
    if (x?.hasta && x.hasta > ahora) return Math.ceil((x.hasta - ahora) / 60000);
  }
  return 0;
}
function anotarFallo(...claves) {
  for (const k of claves) {
    let x = INTENTOS.get(k);
    // los fallos de hace rato no cuentan: en la oficina todos salen por la misma conexión y se iban sumando los de todos
    if (!x || (Date.now() - x.ultimo > BLOQUEO_MS && x.hasta < Date.now())) x = { fallos: 0, hasta: 0 };
    x.fallos++; x.ultimo = Date.now();
    x.con = claves;   // con qué iba junto (el correo y su conexión), para poder desbloquear los dos
    if (x.fallos >= (k.startsWith('ip:') ? MAX_FALLOS * 4 : MAX_FALLOS)) { x.hasta = Date.now() + BLOQUEO_MS; x.fallos = 0; }
    INTENTOS.set(k, x);
  }
  if (INTENTOS.size > 5000) INTENTOS.clear();
}
const anotarAcierto = (...claves) => claves.forEach((k) => INTENTOS.delete(k));
// Un administrador lo desbloquea desde Usuarios: su correo y la conexión desde la que falló
function desbloquear(clave) { const x = INTENTOS.get(clave); for (const k of [clave, ...(x?.con || [])]) INTENTOS.delete(k); }
const minutosBloqueado = (clave) => { const x = INTENTOS.get(clave); return x ? bloqueado(clave, ...(x.con || [])) : 0; };

// Crea el administrador inicial si no hay usuarios
async function asegurarAdmin() {
  const { rows } = await query('SELECT count(*)::int AS n FROM usuarios');
  if (rows[0].n > 0) return;
  const email = process.env.ADMIN_EMAIL || 'admin@s360.local';
  const pass = process.env.ADMIN_PASSWORD || 'cambiame';
  await query(
    `INSERT INTO usuarios (email, nombre, password_hash, rol) VALUES ($1, 'Administrador', $2, 'admin')`,
    [email.toLowerCase(), hashPassword(pass)]);
  console.log(`Usuario administrador creado: ${email}`);
}

module.exports = {
  PERMISOS, SQL_PERMISOS, soloMiDia, leerCookie, hashPassword, verificarPassword, validarPassword, crearSesion, cerrarSesion, tokenActual,
  SECRETO_IA, requiereSesion, permiso, tiene, puedeEditar, asegurarAdmin, bloqueado, anotarFallo, anotarAcierto, desbloquear, minutosBloqueado,
};
