// Unidades de medida: lista fija y editable (⚙ Ajustes › Unidades de medida). En las pantallas la unidad se elige de esta lista.
//  · Cada unidad: código (lo que se guarda: ml, m2, barra…; no cambia), nombre, magnitud y sinónimos («m, metros, mts»).
//  · normalizar(texto) → código de la lista (por código, nombre o sinónimo), o null si no está dada de alta.
//  · Se puede quitar si nadie la usa; si está en uso, se desactiva (deja de ofrecerse, lo guardado se conserva).
const { query } = require('./db');
const auth = require('./auth');

const fallo = (status, msg) => Object.assign(new Error(msg), { status });
const MAGNITUDES = { cantidad: 'Cantidad', longitud: 'Longitud', superficie: 'Superficie', volumen: 'Volumen', masa: 'Peso', tiempo: 'Tiempo', otra: 'Otra' };
// [código, nombre, magnitud, sinónimos]
const SERIE = [
  ['ud', 'Unidad', 'cantidad', 'u, uds, un, und, unidad, unidades, pza, pzas, pieza, piezas'],
  ['ml', 'Metro lineal', 'longitud', 'm, m.l., mts, mt, metro, metros, metro lineal, metros lineales'],
  ['m2', 'Metro cuadrado', 'superficie', 'm², mt2, metro cuadrado, metros cuadrados'],
  ['m3', 'Metro cúbico', 'volumen', 'm³, metro cúbico, metros cúbicos'],
  ['kg', 'Kilogramo', 'masa', 'kgs, kilo, kilos, kilogramos'],
  ['t', 'Tonelada', 'masa', 'tn, tm, ton, toneladas'],
  ['l', 'Litro', 'volumen', 'lt, lts, litro, litros'],
  ['barra', 'Barra', 'cantidad', 'barras, br'],
  ['chapa', 'Chapa', 'cantidad', 'chapas, plancha, planchas, hoja, hojas'],
  ['tablero', 'Tablero', 'cantidad', 'tableros'],
  ['panel', 'Panel', 'cantidad', 'paneles'],
  ['caja', 'Caja', 'cantidad', 'cajas'],
  ['paquete', 'Paquete', 'cantidad', 'paq, paquetes, pack'],
  ['bobina', 'Bobina', 'cantidad', 'bobinas'],
  ['rollo', 'Rollo', 'cantidad', 'rollos'],
  ['saco', 'Saco', 'cantidad', 'sacos'],
  ['botella', 'Botella', 'cantidad', 'botellas, bombona, bombonas'],
  ['juego', 'Juego', 'cantidad', 'juegos, kit, kits'],
  ['par', 'Par', 'cantidad', 'pares'],
  ['h', 'Hora', 'tiempo', 'hr, hrs, hora, horas'],
  ['jornada', 'Jornada', 'tiempo', 'jornadas, día, días'],
  ['km', 'Kilómetro', 'longitud', 'kilómetro, kilómetros'],
];
// tablas donde la unidad la escribe la gente (se normalizan una vez al instalar)
const TABLAS = ['partida_escandallo', 'lotes', 'stock_movimientos', 'pedido_compra_lineas'];
// dónde se mira si una unidad está en uso
const USOS = ['partida_escandallo', 'pedido_compra_lineas', 'catalogo', 'lotes', 'stock_movimientos', 'presupuesto_lineas', 'presupuesto_partidas', 'solicitud_lineas', 'tarifa'];

const sinAcentos = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim().replace(/\.$/, '');
let cache = null;   // { lista, mapa: texto → código }
async function cargar() {
  const { rows } = await query('SELECT * FROM unidades_medida ORDER BY orden, codigo');
  const mapa = new Map();
  for (const u of rows) {
    for (const t of [u.codigo, u.nombre, ...String(u.sinonimos || '').split(',')]) {
      const k = sinAcentos(t);
      if (k && !mapa.has(k)) mapa.set(k, u.codigo);
    }
  }
  cache = { lista: rows, mapa };
  return cache;
}
async function normalizar(texto) {
  const k = sinAcentos(texto);
  if (!k) return null;
  const c = cache || await cargar();
  return c.mapa.get(k) || c.mapa.get(k.replace(/s$/, '')) || null;
}
// para guardar: la unidad tiene que estar en la lista
async function exigir(texto, porDefecto = 'ud') {
  if (texto == null || String(texto).trim() === '') return porDefecto;
  const u = await normalizar(texto);
  if (!u) throw fallo(400, `La unidad «${texto}» no está dada de alta (⚙ Ajustes › Unidades de medida)`);
  return u;
}

async function sembrar() {
  await query(`CREATE TABLE IF NOT EXISTS unidades_medida (
     codigo TEXT PRIMARY KEY, nombre TEXT NOT NULL, magnitud TEXT NOT NULL DEFAULT 'cantidad', sinonimos TEXT,
     activa BOOLEAN NOT NULL DEFAULT TRUE, orden INT NOT NULL DEFAULT 0, de_serie BOOLEAN NOT NULL DEFAULT FALSE, creado TIMESTAMPTZ NOT NULL DEFAULT now())`);
  const { rows } = await query(`SELECT 1 FROM ajustes WHERE clave = 'unidades_sembradas'`);
  if (rows.length) { await cargar(); return; }
  let i = 0;
  for (const [codigo, nombre, magnitud, sin] of SERIE) {
    await query(`INSERT INTO unidades_medida (codigo, nombre, magnitud, sinonimos, orden, de_serie) VALUES ($1,$2,$3,$4,$5,TRUE) ON CONFLICT (codigo) DO NOTHING`,
      [codigo, nombre, magnitud, sin, (i += 10)]);
  }
  await cargar();
  // lo escrito a mano hasta ahora: se pasa a la unidad de la lista; lo que no se reconoce se da de alta tal cual
  for (const t of TABLAS) {
    const { rows: us } = await query(`SELECT DISTINCT unidad FROM ${t} WHERE unidad IS NOT NULL AND trim(unidad) <> ''`).catch(() => ({ rows: [] }));
    for (const { unidad } of us) {
      let c = await normalizar(unidad);
      if (!c) {
        c = sinAcentos(unidad).slice(0, 20);
        await query(`INSERT INTO unidades_medida (codigo, nombre, magnitud, orden) VALUES ($1,$2,'otra',900) ON CONFLICT DO NOTHING`, [c, unidad.trim()]);
        await cargar();
      }
      if (c !== unidad) await query(`UPDATE ${t} SET unidad = $2 WHERE unidad = $1`, [unidad, c]);
    }
  }
  await query(`INSERT INTO ajustes (clave, valor) VALUES ('unidades_sembradas', 'true') ON CONFLICT DO NOTHING`);
}

async function usos(codigo) {
  let n = 0;
  for (const t of USOS) {
    const { rows } = await query(`SELECT count(*)::int AS n FROM ${t} WHERE unidad = $1`, [codigo]).catch(() => ({ rows: [{ n: 0 }] }));
    n += rows[0].n;
  }
  return n;
}

function montar(app, asyncH) {
  const editar = auth.permiso('compras', 'logistica', 'escandallo', 'usuarios');
  app.get('/api/unidades', asyncH(async (req, res) => {
    const c = await cargar();
    res.json({ unidades: c.lista, magnitudes: MAGNITUDES });
  }));
  app.get('/api/unidades/usos', editar, asyncH(async (req, res) => {
    const c = cache || await cargar();
    const out = {};
    for (const u of c.lista) out[u.codigo] = await usos(u.codigo);
    res.json(out);
  }));
  app.post('/api/unidades', editar, asyncH(async (req, res) => {
    const b = req.body || {};
    const codigo = sinAcentos(b.codigo).replace(/\s+/g, '').slice(0, 20);
    const nombre = String(b.nombre || '').trim().slice(0, 60);
    if (!codigo || !nombre) throw fallo(400, 'Pon el código (lo que se ve: «ml», «caja») y el nombre');
    const ya = await normalizar(codigo);
    if (ya) throw fallo(409, `Ya existe: «${codigo}» es la unidad ${ya}`);
    await query(`INSERT INTO unidades_medida (codigo, nombre, magnitud, sinonimos, orden) VALUES ($1,$2,$3,$4, (SELECT COALESCE(max(orden), 0) + 10 FROM unidades_medida WHERE orden < 900))`,
      [codigo, nombre, MAGNITUDES[b.magnitud] ? b.magnitud : 'cantidad', String(b.sinonimos || '').slice(0, 300) || null]);
    await cargar();
    res.status(201).json({ codigo });
  }));
  app.put('/api/unidades/:codigo', editar, asyncH(async (req, res) => {
    const b = req.body || {};
    const codigo = req.params.codigo;
    if (b.nombre !== undefined && !String(b.nombre).trim()) throw fallo(400, 'Pon un nombre');
    // un sinónimo no puede ser otra unidad
    if (b.sinonimos) {
      const c = cache || await cargar();
      for (const s of String(b.sinonimos).split(',')) {
        const otro = c.mapa.get(sinAcentos(s));
        if (otro && otro !== codigo) throw fallo(409, `«${s.trim()}» ya es de la unidad ${otro}`);
      }
    }
    const { rowCount } = await query(`UPDATE unidades_medida SET nombre = COALESCE($2, nombre), magnitud = COALESCE($3, magnitud), sinonimos = COALESCE($4, sinonimos), activa = COALESCE($5, activa) WHERE codigo = $1`,
      [codigo, b.nombre ? String(b.nombre).trim().slice(0, 60) : null, MAGNITUDES[b.magnitud] ? b.magnitud : null, b.sinonimos !== undefined ? String(b.sinonimos).slice(0, 300) : null, b.activa ?? null]);
    if (!rowCount) throw fallo(404, 'Esa unidad no existe');
    await cargar();
    res.json({ ok: true });
  }));
  app.delete('/api/unidades/:codigo', editar, asyncH(async (req, res) => {
    const codigo = req.params.codigo;
    const n = await usos(codigo);
    if (n) {
      await query('UPDATE unidades_medida SET activa = FALSE WHERE codigo = $1', [codigo]);
      await cargar();
      return res.json({ desactivada: true, usos: n });
    }
    await query('DELETE FROM unidades_medida WHERE codigo = $1', [codigo]);
    await cargar();
    res.json({ borrada: true });
  }));
}

module.exports = { sembrar, montar, normalizar, exigir, cargar };
