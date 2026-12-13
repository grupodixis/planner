// 🚚 Preparar la carga (Logística, en el móvil): lo que sale mañana a cada obra — recursos (máquinas, vehículos),
// herramientas y material de las tareas planificadas — con una casilla «cargado» que se guarda (carga_marcas).
const { query } = require('./db');
const auth = require('./auth');

const fallo = (status, msg) => Object.assign(new Error(msg), { status });
const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;
const hoyMadrid = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
const sumarDias = (f, n) => { const d = new Date(`${f}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const sigLab = (f) => { let x = sumarDias(f, 1); while ([0, 6].includes(new Date(`${x}T12:00:00Z`).getUTCDay())) x = sumarDias(x, 1); return x; };
const num = (v) => String(Math.round(Number(v) * 100) / 100).replace('.', ',');
const puede = (u) => auth.tiene(u, 'logistica') || auth.tiene(u, 'planificar');

let listo = null;
const preparar = () => (listo = listo || query(`CREATE TABLE IF NOT EXISTS carga_marcas (
    fecha DATE NOT NULL, clave TEXT NOT NULL, usuario_id INT REFERENCES usuarios(id) ON DELETE SET NULL, en TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (fecha, clave))`).catch((e) => { listo = null; throw e; }));

async function carga(fecha) {
  await preparar();
  const { rows: trs } = await query(
    `SELECT tr.id, tr.tarea_id, tr.hora_inicio::float AS hora_inicio, t.nombre AS tarea, t.codigo, o.codigo AS ot, o.color,
            p.id AS proyecto_id, COALESCE(NULLIF(p.alias, ''), p.nombre, l.nombre) AS destino,
            COALESCE(ob.direccion || COALESCE(', ' || ob.localidad, ''), l.ubicacion) AS direccion,
            COALESCE((SELECT json_agg(r.nombre ORDER BY r.nombre) FROM tramo_asignaciones a JOIN recursos r ON r.id = a.recurso_id AND r.tipo = 'operario' WHERE a.tramo_id = tr.id), '[]') AS personas,
            COALESCE((SELECT json_agg(r.nombre ORDER BY r.nombre) FROM tramo_asignaciones a JOIN recursos r ON r.id = a.recurso_id AND r.tipo = 'maquina' WHERE a.tramo_id = tr.id), '[]') AS maquinas,
            COALESCE((SELECT json_agg(r.nombre ORDER BY r.nombre) FROM tarea_requisitos q JOIN recursos r ON r.id = q.recurso_id WHERE q.tarea_id = t.id), '[]') AS requisitos,
            COALESCE((SELECT json_agg(json_build_object('d', h.descripcion, 'c', h.cantidad::float) ORDER BY h.id) FROM tarea_herramienta h WHERE h.tarea_id = t.id), '[]') AS herramientas,
            COALESCE((SELECT json_agg(json_build_object('d', e.descripcion, 'c', m.cantidad::float, 'u', e.unidad,
                        'est', CASE WHEN e.recibido_en IS NOT NULL THEN 'recibido' WHEN e.stock IS NOT NULL AND e.stock >= m.cantidad THEN 'en stock'
                                    WHEN e.compra = 'pedido' THEN 'pedido' WHEN e.stock IS NOT NULL THEN 'falta' ELSE 'sin revisar' END) ORDER BY e.orden, e.id)
                        FROM tarea_material m JOIN partida_escandallo e ON e.id = m.escandallo_id WHERE m.tarea_id = t.id), '[]') AS material
       FROM tramos tr JOIN tareas t ON t.id = tr.tarea_id JOIN ordenes o ON o.id = t.orden_id
       JOIN lineas l ON l.id = tr.linea_id AND l.tipo = 'obra'
       LEFT JOIN proyectos p ON p.id = o.proyecto_id LEFT JOIN obras ob ON ob.id = p.obra_id
      WHERE tr.fecha = $1 AND tr.cierre IS NULL
      ORDER BY tr.hora_inicio, tr.id`, [fecha]);
  const { rows: marcas } = await query(`SELECT m.clave, u.nombre AS por, m.en FROM carga_marcas m LEFT JOIN usuarios u ON u.id = m.usuario_id WHERE m.fecha = $1`, [fecha]);
  const hecho = new Map(marcas.map((m) => [m.clave, m]));
  const grupos = new Map();
  for (const t of trs) {
    const k = t.proyecto_id ? `p${t.proyecto_id}` : `t${t.id}`;
    if (!grupos.has(k)) grupos.set(k, { clave: k, destino: t.destino, direccion: t.direccion, salida: t.hora_inicio, personas: new Set(), trabajos: [], items: new Map() });
    const g = grupos.get(k);
    g.salida = Math.min(g.salida, t.hora_inicio);
    t.personas.forEach((p) => g.personas.add(p));
    g.trabajos.push(`${t.codigo || t.ot} ${t.tarea}`);
    const add = (tipo, texto, detalle) => {
      const ck = `${k}:${tipo}:${texto.toLowerCase()}`;
      if (!g.items.has(ck)) g.items.set(ck, { clave: ck, tipo, texto, detalle, cargado: hecho.has(ck), por: hecho.get(ck)?.por || null });
    };
    for (const m of [...t.maquinas, ...t.requisitos]) add('recurso', m, 'Recurso');
    for (const h of t.herramientas) add('herramienta', `${h.d}${h.c && h.c !== 1 ? ` ×${num(h.c)}` : ''}`, `Herramienta · ${t.codigo || t.ot}`);
    for (const m of t.material) add('material', `${m.d} · ${num(m.c)} ${m.u || ''}`.trim(), `Material · ${m.est}`);
  }
  const lista = [...grupos.values()].map((g) => ({ ...g, personas: [...g.personas], items: [...g.items.values()] }));
  const total = lista.reduce((s, g) => s + g.items.length, 0);
  const cargados = lista.reduce((s, g) => s + g.items.filter((i) => i.cargado).length, 0);
  return { fecha, hoy: hoyMadrid(), grupos: lista, total, cargados };
}

function montar(app, asyncH) {
  const exige = (req, res, next) => (puede(req.usuario) ? next() : res.status(403).json({ error: 'No tienes acceso' }));
  app.get('/api/movil/carga', exige, asyncH(async (req, res) => {
    const f = FECHA_RE.test(req.query.fecha || '') ? req.query.fecha : sigLab(hoyMadrid());
    res.json(await carga(f));
  }));
  app.get('/api/movil/carga/resumen', exige, asyncH(async (req, res) => {
    const d = await carga(sigLab(hoyMadrid()));
    res.json({ fecha: d.fecha, total: d.total, cargados: d.cargados, obras: d.grupos.length });
  }));
  app.post('/api/movil/carga', exige, asyncH(async (req, res) => {
    await preparar();
    const b = req.body || {};
    if (!FECHA_RE.test(b.fecha || '')) throw fallo(400, 'Fecha no válida');
    const clave = String(b.clave || '').slice(0, 300);
    if (!clave) throw fallo(400, 'Falta qué se carga');
    if (b.cargado) await query(`INSERT INTO carga_marcas (fecha, clave, usuario_id) VALUES ($1,$2,$3) ON CONFLICT (fecha, clave) DO UPDATE SET usuario_id = EXCLUDED.usuario_id, en = now()`, [b.fecha, clave, req.usuario.id]);
    else await query('DELETE FROM carga_marcas WHERE fecha = $1 AND clave = $2', [b.fecha, clave]);
    res.json({ ok: true });
  }));
}
module.exports = { montar };
