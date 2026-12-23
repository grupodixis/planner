/* 👥 Reuniones y citas de trabajo (23/12/2026, decisiones de Pablo): una cita con hora que no es privada OCUPA a quien va.
   · Bloquea [inicio − viaje de ida, fin + viaje de vuelta] en el cuadrante, en la rejilla de 15 minutos.
   · Si alguien tenía una tarea a esa hora, la tarea se parte: antes, durante (solo si queda otro operario trabajando en
     ella) y después, con la hora de fin original. Lo que no cabe vuelve a «Por planificar» (la suma de tramos baja sola).
     Las máquinas se quedan solo si alguien sigue.
   · Cortar trabajo lo autoriza Operaciones, Dirección o quien planifica. Si convoca otro (o no se confirmó el corte),
     queda «pendiente» y no se toca nada hasta que lo autoricen.
   · Al moverla, anularla o borrarla, las tareas vuelven a como estaban si nadie las ha movido después.
   · Al terminar, sus horas van solas al parte de cada uno: al proyecto (la OT elegida o su OT de gestión), como
     preventa al expediente sin proyecto, al centro elegido, a Formación o a Organización interna. */
const { query, tx } = require('./db');
const auth = require('./auth');

const fallo = (s, m) => Object.assign(new Error(m), { status: s });
const hhmm = (h) => `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`;
const ddmm = (f) => { const [, m, d] = String(f).split('-'); return `${Number(d)}/${Number(m)}`; };
const fin4 = (x) => Math.round(x * 4) / 4;
const TIPOS = { reunion: ['👥', 'Reunión interna'], cliente: ['🤝', 'Con un cliente'], obra: ['🏗', 'Visita a obra'], medicion: ['📐', 'Toma de medidas'], formacion: ['🎓', 'Formación'], otra: ['📅', 'Otra cita'] };

async function migrar() {
  await query(`
    ALTER TABLE citas ADD COLUMN IF NOT EXISTS codigo TEXT;
    ALTER TABLE citas ADD COLUMN IF NOT EXISTS tipo TEXT NOT NULL DEFAULT 'otra';
    ALTER TABLE citas ADD COLUMN IF NOT EXISTS viaje_ida INT NOT NULL DEFAULT 0;
    ALTER TABLE citas ADD COLUMN IF NOT EXISTS viaje_vuelta INT NOT NULL DEFAULT 0;
    ALTER TABLE citas ADD COLUMN IF NOT EXISTS orden_id INT REFERENCES ordenes(id) ON DELETE SET NULL;
    ALTER TABLE citas ADD COLUMN IF NOT EXISTS cliente_id INT REFERENCES clientes(id) ON DELETE SET NULL;
    ALTER TABLE citas ADD COLUMN IF NOT EXISTS cliente_nombre TEXT;
    ALTER TABLE citas ADD COLUMN IF NOT EXISTS externos TEXT;
    ALTER TABLE citas ADD COLUMN IF NOT EXISTS enlace TEXT;
    ALTER TABLE citas ADD COLUMN IF NOT EXISTS sala_id INT REFERENCES lineas(id) ON DELETE SET NULL;
    ALTER TABLE citas ADD COLUMN IF NOT EXISTS ocupa BOOLEAN NOT NULL DEFAULT false;
    ALTER TABLE citas ADD COLUMN IF NOT EXISTS corte TEXT;
    ALTER TABLE citas ADD COLUMN IF NOT EXISTS corte_por INT REFERENCES usuarios(id) ON DELETE SET NULL;
    ALTER TABLE citas ADD COLUMN IF NOT EXISTS corte_avisado TIMESTAMPTZ;
    ALTER TABLE citas ADD COLUMN IF NOT EXISTS recordada_en TIMESTAMPTZ;
    ALTER TABLE citas ADD COLUMN IF NOT EXISTS imputada_en TIMESTAMPTZ;
    ALTER TABLE registros ADD COLUMN IF NOT EXISTS cita_id INT REFERENCES citas(id) ON DELETE SET NULL;
    CREATE INDEX IF NOT EXISTS registros_cita ON registros (cita_id) WHERE cita_id IS NOT NULL;
    CREATE SEQUENCE IF NOT EXISTS citas_codigo_seq;
    CREATE TABLE IF NOT EXISTS cita_recursos (cita_id INT NOT NULL REFERENCES citas(id) ON DELETE CASCADE,
      recurso_id INT NOT NULL REFERENCES recursos(id) ON DELETE CASCADE, PRIMARY KEY (cita_id, recurso_id));
    CREATE TABLE IF NOT EXISTS cita_partidos (id SERIAL PRIMARY KEY, cita_id INT NOT NULL REFERENCES citas(id) ON DELETE CASCADE,
      tarea_id INT NOT NULL REFERENCES tareas(id) ON DELETE CASCADE, fecha DATE NOT NULL, antes JSONB NOT NULL, piezas JSONB NOT NULL);
    CREATE INDEX IF NOT EXISTS cita_partidos_cita ON cita_partidos (cita_id);`);
}

const ROLES = (u) => [u.rol, ...(u.roles_extra || [])];
const autoriza = (u) => auth.tiene(u, 'planificar') || auth.tiene(u, 'usuarios') || ROLES(u).some((r) => ['operaciones', 'direccion'].includes(r));
async function autorizadores() {
  const { rows } = await query(`SELECT u.id FROM usuarios u WHERE u.activo IS NOT FALSE AND (${auth.SQL_PERMISOS} && ARRAY['planificar']::text[] OR u.rol = 'direccion' OR 'direccion' = ANY(u.roles_extra))`);
  return rows.map((r) => r.id);
}

// quién va, como recursos del cuadrante: los que tienen usuario y los operarios sin cuenta
const SQL_VAN = `SELECT u.recurso_id FROM cita_personas cp JOIN usuarios u ON u.id = cp.usuario_id WHERE cp.cita_id = c.id AND u.recurso_id IS NOT NULL
  UNION SELECT cr.recurso_id FROM cita_recursos cr WHERE cr.cita_id = c.id`;
const SQL_TRAMO = `(c.hora_desde - c.viaje_ida / 60.0)::float AS a, (c.hora_hasta + c.viaje_vuelta / 60.0)::float AS b`;
async function leer(c, id) {
  const { rows: [x] } = await c.query(`SELECT c.*, c.fecha::text AS dia, ${SQL_TRAMO}, ARRAY(${SQL_VAN}) AS van FROM citas c WHERE c.id = $1`, [id]);
  if (!x) throw fallo(404, 'Cita no encontrada');
  if (x.a != null) { x.a = Math.max(0, fin4(x.a)); x.b = Math.min(24, fin4(x.b)); }
  return x;
}
const viva = (x) => x.ocupa && ['prevista', 'hecha'].includes(x.estado) && x.corte !== 'rechazado';
async function cerrado(c, f) { return (await c.query('SELECT 1 FROM dias_cerrados WHERE fecha = $1', [f])).rows.length > 0; }

/* ---------- a quién se le corta trabajo ---------- */
async function afectados(c, van, fecha, a, b) {
  if (!van.length) return [];
  const { rows } = await c.query(`SELECT tr.id, r.nombre AS persona, o.codigo AS ot, t.nombre AS tarea,
      GREATEST(COALESCE(s.desde, tr.hora_inicio), $3)::float AS desde, LEAST(COALESCE(s.hasta, tr.hora_inicio + tr.duracion_h), $4)::float AS hasta
    FROM tramos tr JOIN tramo_asignaciones s ON s.tramo_id = tr.id JOIN recursos r ON r.id = s.recurso_id AND r.tipo = 'operario'
    JOIN tareas t ON t.id = tr.tarea_id JOIN ordenes o ON o.id = t.orden_id
   WHERE tr.fecha = $1 AND tr.cierre IS NULL AND s.recurso_id = ANY($2::int[])
     AND COALESCE(s.desde, tr.hora_inicio) < $4 AND COALESCE(s.hasta, tr.hora_inicio + tr.duracion_h) > $3 ORDER BY r.nombre, 5`, [fecha, van, a, b]);
  return rows;
}

// En qué trozos queda un tramo [ini, fin] si «se van» salen de a a b. asig: [{ recurso_id, tipo, desde, hasta }]
function trozos(T, seVan, a, b) {
  const fin = T.ini + T.dur;
  const recorte = (gente, x, y) => gente.map((g) => ({ ...g, d: Math.max(g.desde ?? T.ini, x), h: Math.min(g.hasta ?? fin, y) })).filter((g) => g.h > g.d)
    .map((g) => ({ recurso_id: g.recurso_id, asignado_por: g.asignado_por ?? null, desde: g.d <= x && g.h >= y ? null : g.d, hasta: g.d <= x && g.h >= y ? null : g.h }));
  const A = Math.max(T.ini, a); const B = Math.min(fin, b);
  const quedan = T.asig.filter((g) => !seVan.has(g.recurso_id));
  const sigue = quedan.some((g) => g.tipo === 'operario' && (g.desde ?? T.ini) < B && (g.hasta ?? fin) > A);
  const out = [];
  if (A > T.ini) out.push({ ini: T.ini, dur: A - T.ini, asig: recorte(T.asig, T.ini, A) });
  if (sigue) out.push({ ini: A, dur: B - A, asig: recorte(quedan, A, B) });
  if (B < fin) out.push({ ini: B, dur: fin - B, asig: recorte(T.asig, B, fin) });
  return out;
}
async function ponerAsig(c, id, asig, usuarioId) {
  await c.query('DELETE FROM tramo_asignaciones WHERE tramo_id = $1', [id]);
  for (const g of asig) await c.query('INSERT INTO tramo_asignaciones (tramo_id, recurso_id, asignado_por, desde, hasta) VALUES ($1,$2,$3,$4,$5)', [id, g.recurso_id, g.asignado_por ?? usuarioId, g.desde, g.hasta]);
}

async function partir(c, x, usuario) {
  const ids = [...new Set((await afectados(c, x.van, x.dia, x.a, x.b)).map((r) => r.id))];
  const extra = require('./horas-extra'); const seVan = new Set(x.van);
  for (const id of ids) {
    const { rows: [T] } = await c.query(`SELECT id, tarea_id, linea_id, hora_inicio::float AS ini, duracion_h::float AS dur FROM tramos WHERE id = $1 FOR UPDATE`, [id]);
    T.asig = (await c.query(`SELECT s.recurso_id, s.asignado_por, s.desde::float AS desde, s.hasta::float AS hasta, r.tipo FROM tramo_asignaciones s JOIN recursos r ON r.id = s.recurso_id WHERE s.tramo_id = $1`, [id])).rows;
    const ps = trozos(T, seVan, x.a, x.b); const piezas = [];
    for (const [i, p] of ps.entries()) {
      let pid = T.id;
      if (i === 0) await c.query('UPDATE tramos SET hora_inicio = $2, duracion_h = $3, actualizado_por = $4 WHERE id = $1', [T.id, p.ini, p.dur, usuario.id]);
      else pid = (await c.query('INSERT INTO tramos (tarea_id, fecha, hora_inicio, duracion_h, linea_id, actualizado_por) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [T.tarea_id, x.dia, p.ini, p.dur, T.linea_id, usuario.id])).rows[0].id;
      await ponerAsig(c, pid, p.asig, usuario.id);
      piezas.push({ id: pid, ini: p.ini, dur: p.dur });
    }
    if (!ps.length) await c.query('DELETE FROM tramos WHERE id = $1', [T.id]);   // la reunión ocupa todo el tramo: sus horas vuelven a «Por planificar»
    await c.query('INSERT INTO cita_partidos (cita_id, tarea_id, fecha, antes, piezas) VALUES ($1,$2,$3,$4,$5)', [x.id, T.tarea_id, x.dia, JSON.stringify(T), JSON.stringify(piezas)]);
    for (const p of piezas) await extra.sincronizar(c, p.id, usuario);
    await c.query('INSERT INTO historial (usuario_id, tarea_id, accion, detalle) VALUES ($1,$2,$3,$4)', [usuario.id, T.tarea_id, 'partir_reunion', { reunion: x.codigo, fecha: x.dia, corte: [x.a, x.b], tramo: T.id }]);
  }
  return ids.length;
}

// Devuelve las tareas a como estaban. Si alguien las ha movido o cerrado después, se dejan y se avisa.
async function deshacer(c, citaId, usuario) {
  const { rows } = await c.query('SELECT id, tarea_id, fecha::text AS dia, antes, piezas FROM cita_partidos WHERE cita_id = $1 ORDER BY id DESC', [citaId]);
  const avisos = [];
  for (const p of rows) {
    const { rows: hoy } = await c.query('SELECT id, fecha::text AS dia, hora_inicio::float AS ini, duracion_h::float AS dur, cierre FROM tramos WHERE id = ANY($1::int[]) FOR UPDATE', [p.piezas.map((z) => z.id)]);
    const igual = p.piezas.every((z) => hoy.some((h) => h.id === z.id && h.dia === p.dia && h.ini === z.ini && h.dur === z.dur && !h.cierre));
    if (!igual || await cerrado(c, p.dia)) {
      const { rows: [t] } = await c.query('SELECT COALESCE(t.codigo, o.codigo) AS codigo, t.nombre FROM tareas t JOIN ordenes o ON o.id = t.orden_id WHERE t.id = $1', [p.tarea_id]);
      avisos.push(`${t?.codigo || ''} ${t?.nombre || ''}`.trim());
    } else {
      const A = p.antes;
      const sobran = p.piezas.map((z) => z.id).filter((i) => i !== A.id);
      if (sobran.length) await c.query('DELETE FROM tramos WHERE id = ANY($1::int[])', [sobran]);
      if (p.piezas.length) await c.query('UPDATE tramos SET hora_inicio = $2, duracion_h = $3, actualizado_por = $4 WHERE id = $1', [A.id, A.ini, A.dur, usuario.id]);
      else await c.query('INSERT INTO tramos (id, tarea_id, fecha, hora_inicio, duracion_h, linea_id, actualizado_por) VALUES ($1,$2,$3,$4,$5,(SELECT id FROM lineas WHERE id = $6),$7)', [A.id, p.tarea_id, p.dia, A.ini, A.dur, A.linea_id, usuario.id]);
      await ponerAsig(c, A.id, A.asig, usuario.id);
      await require('./horas-extra').sincronizar(c, A.id, usuario);
    }
    await c.query('DELETE FROM cita_partidos WHERE id = $1', [p.id]);
  }
  return avisos.length ? `Se han movido o cerrado después y se quedan como están: ${avisos.join(', ')}` : null;
}

/* ---------- las horas ---------- */
async function destino(c, x, usuarioId) {
  const { tareaGenerica, ot00 } = require('./partes');
  const { centroEstructura } = require('./reparto-actividad');
  const motivo = x.tipo === 'formacion' ? 'formacion' : x.tipo === 'medicion' ? 'medicion' : 'reunion';
  const suelto = async (m, centro, p2 = null) => ({ tarea_id: null, tipo: 'no_productivo', motivo: m, centro_id: await centroEstructura(c, centro), p2_id: p2 });
  const COMERCIAL = ['EST-COMERCIAL', 'Comercial'];
  const abierta = async (id) => (await c.query(`SELECT 1 FROM ordenes WHERE id = $1 AND estado = 'abierta'`, [id])).rows.length > 0;
  if (x.expediente_id || x.orden_id) {
    const { rows: [e] } = await c.query(`SELECT (SELECT id FROM proyectos WHERE expediente_id = $1 LIMIT 1) AS proyecto_id,
      (SELECT id FROM p2_presupuestos WHERE expediente_id = $1 AND oculto_en IS NULL ORDER BY id DESC LIMIT 1) AS p2_id`, [x.expediente_id]);
    if (x.orden_id && await abierta(x.orden_id)) return { tarea_id: (await tareaGenerica(c, x.orden_id, usuarioId, 'reuniones')).id, tipo: 'productivo', motivo: null, centro_id: null, p2_id: null };
    if (e?.proyecto_id) {
      const o = await ot00(c, e.proyecto_id);
      if (o) return { tarea_id: (await tareaGenerica(c, o.id, usuarioId, 'reuniones')).id, tipo: 'productivo', motivo: null, centro_id: null, p2_id: null };
    } else if (e?.p2_id) return suelto('preventa', COMERCIAL, e.p2_id);
  }
  if (x.centro_id) return { tarea_id: null, tipo: 'no_productivo', motivo, centro_id: x.centro_id, p2_id: null };
  if (x.tipo === 'formacion') return suelto(motivo, ['EST-FORMACION', 'Formación']);
  if (x.cliente_id || x.cliente_nombre || x.tipo === 'cliente') return suelto('preventa', COMERCIAL);
  return suelto(motivo, ['EST-ORG', 'Organización interna']);
}
const notaDe = (x) => [`${x.codigo ? `${x.codigo} · ` : ''}${x.titulo}`, x.viaje_ida + x.viaje_vuelta ? `incluye ${x.viaje_ida + x.viaje_vuelta} min de desplazamiento` : null].filter(Boolean).join(' · ').slice(0, 500);

async function imputar(c, id) {
  const x = await leer(c, id);
  if (!viva(x) || x.imputada_en || x.corte === 'pendiente' || await cerrado(c, x.dia)) return 0;
  await c.query('UPDATE citas SET imputada_en = now() WHERE id = $1', [id]);
  if (!x.van.length) return 0;
  const { rows: gente } = await c.query(`SELECT r.id, r.coste_hora FROM recursos r WHERE r.id = ANY($1::int[]) AND r.tipo = 'operario'
     AND NOT EXISTS (SELECT 1 FROM ausencias a WHERE a.recurso_id = r.id AND $2::date BETWEEN a.desde AND a.hasta AND (a.hora_desde IS NULL OR (a.hora_desde < $4 AND a.hora_hasta > $3)))`, [x.van, x.dia, x.a, x.b]);
  if (!gente.length) return 0;
  const d = await destino(c, x, x.creado_por);
  for (const g of gente) {
    await c.query(`INSERT INTO registros (fecha, recurso_id, tarea_id, desde, hasta, horas, tipo, motivo, notas, coste_hora, creado_por, centro_id, p2_id, cita_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`, [x.dia, g.id, d.tarea_id, x.a, x.b, Math.round((x.b - x.a) * 100) / 100, d.tipo, d.motivo, notaDe(x), g.coste_hora, x.creado_por, d.centro_id, d.p2_id, id]);
  }
  return gente.length;
}
const ahora = () => { const [f, h] = new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Madrid' }).split(' '); const [a, b] = h.split(':').map(Number); return { f, h: a + b / 60 }; };
const terminada = (x) => { const n = ahora(); return x.dia < n.f || (x.dia === n.f && x.b <= n.h); };

/* Al crear o cambiar una cita: rehace los cortes y las horas. antes = leer() de antes del cambio (null si es nueva).
   confirmado: la pantalla enseñó a quién se corta y se aceptó. Devuelve { corte, aviso, pide } */
async function aplicar(c, id, usuario, antes, confirmado) {
  await c.query('SELECT 1 FROM citas WHERE id = $1 FOR UPDATE', [id]);
  let x = await leer(c, id);
  const clave = (y) => (y ? JSON.stringify([y.dia, y.a, y.b, y.ocupa, ['prevista', 'hecha'].includes(y.estado), [...y.van].sort()]) : '');
  const cambia = !antes || clave(antes) !== clave(x);
  let aviso = null;
  if (cambia) {
    if (antes?.imputada_en && antes.van.length && await cerrado(c, antes.dia)) throw fallo(409, `El parte del ${ddmm(antes.dia)} está cerrado y ya tiene estas horas: reábrelo para cambiarla`);
    aviso = await deshacer(c, id, usuario);
    await c.query('DELETE FROM registros WHERE cita_id = $1', [id]);
    await c.query('UPDATE citas SET corte = NULL, corte_por = NULL, corte_avisado = NULL, imputada_en = NULL, recordada_en = NULL WHERE id = $1', [id]);
    x = await leer(c, id);
    if (!viva(x)) return { corte: null, aviso };
    if (await cerrado(c, x.dia)) return { corte: null, aviso: [aviso, `El parte del ${ddmm(x.dia)} está cerrado: ni se corta trabajo ni se apuntan horas`].filter(Boolean).join(' · ') };
    if (x.sala_id) {
      const { rows: [s] } = await c.query(`SELECT c.codigo, c.hora_desde::float AS a, c.hora_hasta::float AS b, l.nombre FROM citas c JOIN lineas l ON l.id = c.sala_id WHERE c.sala_id = $1 AND c.id <> $2 AND c.fecha = $3
        AND c.ocupa AND c.estado IN ('prevista', 'hecha') AND COALESCE(c.corte, '') <> 'rechazado' AND c.hora_desde < $5 AND c.hora_hasta > $4 LIMIT 1`, [x.sala_id, id, x.dia, x.hora_desde, x.hora_hasta]);
      if (s) throw fallo(409, `${s.nombre} ya está reservada de ${hhmm(s.a)} a ${hhmm(s.b)}`);
    }
    const n = (await afectados(c, x.van, x.dia, x.a, x.b)).length;
    if (n) {
      if (confirmado && autoriza(usuario)) { await partir(c, x, usuario); await c.query(`UPDATE citas SET corte = 'aplicado', corte_por = $2 WHERE id = $1`, [id, usuario.id]); } else await c.query(`UPDATE citas SET corte = 'pendiente', corte_avisado = now() WHERE id = $1`, [id]);
    }
    x = await leer(c, id);
    if (terminada(x)) await imputar(c, id);
  } else if (viva(x) && x.imputada_en && ['expediente_id', 'orden_id', 'centro_id', 'cliente_id', 'cliente_nombre', 'tipo', 'titulo'].some((k) => (antes[k] ?? null) !== (x[k] ?? null))) {
    // cambió de qué es (por ejemplo, ya hay lead): las horas apuntadas se van con ella
    const d = await destino(c, x, usuario.id);
    if (await cerrado(c, x.dia) && d.motivo !== 'preventa') aviso = `El parte del ${ddmm(x.dia)} está cerrado: sus horas se quedan donde estaban`;
    else await c.query('UPDATE registros SET tarea_id = $2, tipo = $3, motivo = $4, centro_id = $5, p2_id = $6, notas = $7 WHERE cita_id = $1', [id, d.tarea_id, d.tipo, d.motivo, d.centro_id, d.p2_id, notaDe(x)]);
  }
  return { corte: x.corte, aviso };
}
async function quitar(c, id, usuario) {
  const x = await leer(c, id);
  if (x.imputada_en && x.van.length && await cerrado(c, x.dia)) throw fallo(409, `El parte del ${ddmm(x.dia)} está cerrado y ya tiene estas horas: reábrelo para borrarla`);
  const aviso = await deshacer(c, id, usuario);
  await c.query('DELETE FROM registros WHERE cita_id = $1', [id]);
  return aviso;
}
async function siguienteCodigo(c) {
  const { rows: [r] } = await c.query(`SELECT nextval('citas_codigo_seq')::int AS n`);
  return `REU-${String(r.n).padStart(3, '0')}`;
}

/* ---------- para el cuadrante ---------- */
async function enTablero(yo, desde, hasta) {
  const { rows } = await query(`SELECT c.id AS cita_id, c.codigo, c.titulo, c.tipo, c.lugar, l.nombre AS sala, c.sala_id, c.privada, c.corte, c.creado_por, c.fecha::text AS fecha, v.recurso_id, u.id AS usuario_id, u.rol, u.roles_extra,
      c.imputada_en IS NOT NULL AS imputada, c.ocupa, COALESCE(g.desde, c.hora_desde - c.viaje_ida / 60.0)::float AS desde, COALESCE(g.hasta, c.hora_hasta + c.viaje_vuelta / 60.0)::float AS hasta, c.hora_desde::float AS cita_desde, c.hora_hasta::float AS cita_hasta,
      EXISTS (SELECT 1 FROM cita_personas z WHERE z.cita_id = c.id AND z.usuario_id = $3) AS voy
    FROM citas c CROSS JOIN LATERAL (${SQL_VAN}) v LEFT JOIN lineas l ON l.id = c.sala_id LEFT JOIN registros g ON g.cita_id = c.id AND g.recurso_id = v.recurso_id
    LEFT JOIN LATERAL (SELECT * FROM usuarios WHERE recurso_id = v.recurso_id AND activo IS NOT FALSE ORDER BY id LIMIT 1) u ON true
   WHERE c.fecha BETWEEN $1 AND $2 AND c.hora_desde IS NOT NULL AND (c.fecha_hasta IS NULL OR c.fecha_hasta = c.fecha) AND c.estado IN ('prevista', 'hecha') AND COALESCE(c.corte, '') <> 'rechazado'
     AND (c.imputada_en IS NULL OR g.id IS NOT NULL) ORDER BY c.fecha, c.hora_desde`, [desde, hasta, yo.id]);
  if (!rows.length) return [];
  const { reglas, puedeVerCon } = require('./citas');
  const R = await reglas();
  return rows.map((r) => {
    const ve = r.voy || r.creado_por === yo.id || (!r.privada && (!r.usuario_id || puedeVerCon(yo, { id: r.usuario_id, rol: r.rol, roles_extra: r.roles_extra }, R)));
    const base = { cita_id: r.cita_id, recurso_id: r.recurso_id, fecha: r.fecha, desde: Math.max(0, r.desde), hasta: Math.min(24, r.hasta), corte: r.corte, ocupa: r.ocupa, privada: r.privada, sala_id: r.sala_id };
    return ve ? { ...base, codigo: r.codigo, titulo: r.titulo, icono: (TIPOS[r.tipo] || TIPOS.otra)[0], lugar: r.sala || r.lugar, cita_desde: r.cita_desde, cita_hasta: r.cita_hasta } : { ...base, oculta: true, titulo: 'Ocupado', icono: '🔒' };
  });
}
// 📱 Mi día: las de una persona ese día (las privadas, no: Mi día también se abre en el móvil común del taller)
async function deRecurso(recursoId, fecha) {
  const { rows } = await query(`SELECT c.id, c.codigo, c.titulo, c.tipo, c.notas, c.enlace, c.corte, c.viaje_ida, c.hora_desde::float AS desde, c.hora_hasta::float AS hasta, COALESCE(l.nombre, '') AS sala, c.lugar, c.externos,
      ARRAY(SELECT u.nombre FROM cita_personas cp JOIN usuarios u ON u.id = cp.usuario_id WHERE cp.cita_id = c.id AND u.recurso_id IS DISTINCT FROM $1 UNION SELECT r.nombre FROM cita_recursos cr JOIN recursos r ON r.id = cr.recurso_id WHERE cr.cita_id = c.id AND r.id <> $1 ORDER BY 1) AS con
    FROM citas c LEFT JOIN lineas l ON l.id = c.sala_id WHERE c.fecha = $2 AND c.ocupa AND c.estado IN ('prevista', 'hecha') AND COALESCE(c.corte, '') <> 'rechazado' AND $1 IN (${SQL_VAN}) ORDER BY c.hora_desde`, [recursoId, fecha]);
  return rows.map((r) => ({ ...r, icono: (TIPOS[r.tipo] || TIPOS.otra)[0] }));
}
// Para el aviso «está en una reunión y tiene asignado…»: como una ausencia de unas horas
const comoAusencia = (r) => ({ id: null, recurso_id: r.recurso_id, tipo: 'reunion', desde: r.fecha, hasta: r.fecha, hora_desde: r.desde, hora_hasta: r.hasta,
  texto: `${r.oculta ? 'ocupado' : `en ${r.codigo || 'una cita'}`} ${hhmm(r.desde)}–${hhmm(r.hasta)}${r.corte === 'pendiente' ? ' (corte sin autorizar)' : ''}` });

/* ---------- el reloj: recordatorios, horas al terminar y cortes que siguen sin autorizar ---------- */
const personasDe = async (id) => (await query('SELECT usuario_id FROM cita_personas WHERE cita_id = $1', [id])).rows.map((r) => r.usuario_id);
async function reloj() {
  const { avisarLuego } = require('./notificaciones');
  const n = ahora();
  const { rows: rec } = await query(`UPDATE citas c SET recordada_en = now() WHERE c.ocupa AND c.estado = 'prevista' AND c.recordada_en IS NULL AND COALESCE(c.corte, '') NOT IN ('rechazado') AND c.fecha = $1
      AND c.hora_desde - c.viaje_ida / 60.0 BETWEEN $2 AND $2 + 0.25 RETURNING c.id, c.titulo, c.lugar, c.fecha::text AS dia, c.hora_desde::float AS h, c.viaje_ida, (SELECT nombre FROM lineas WHERE id = c.sala_id) AS sala`, [n.f, n.h]);
  for (const x of rec) avisarLuego(personasDe(x.id), 'citas', { titulo: `⏰ ${x.titulo} a las ${hhmm(x.h)}`, cuerpo: [x.viaje_ida ? `Sal a las ${hhmm(x.h - x.viaje_ida / 60)}` : null, x.sala || x.lugar].filter(Boolean).join(' · ') || 'Empieza en 15 minutos', url: `/agenda.html?d=${x.dia}&cita=${x.id}`, tag: `cita-${x.id}` });
  const { rows: fin } = await query(`SELECT c.id FROM citas c WHERE c.ocupa AND c.imputada_en IS NULL AND c.estado IN ('prevista', 'hecha') AND COALESCE(c.corte, 'aplicado') = 'aplicado' AND c.fecha >= $1::date - 7
      AND (c.fecha < $1 OR (c.fecha = $1 AND c.hora_hasta + c.viaje_vuelta / 60.0 <= $2)) AND NOT EXISTS (SELECT 1 FROM dias_cerrados d WHERE d.fecha = c.fecha)`, [n.f, n.h]);
  for (const x of fin) await tx((c) => imputar(c, x.id)).catch((e) => console.warn('reuniones: horas', x.id, e.message));
  // sin autorizar y empieza en menos de 2 horas (o ya es la víspera por la tarde): se vuelve a avisar una vez
  const { rows: pen } = await query(`UPDATE citas c SET corte_avisado = 'infinity' WHERE c.corte = 'pendiente' AND c.estado = 'prevista' AND c.corte_avisado < now() - interval '30 minutes' AND c.fecha = $1
      AND c.hora_desde - c.viaje_ida / 60.0 BETWEEN $2 AND $2 + 2 RETURNING c.id, c.titulo, c.fecha::text AS dia, c.hora_desde::float AS h`, [n.f, n.h]);
  for (const x of pen) avisarLuego(autorizadores(), 'citas', { titulo: `⏳ Sigue sin autorizar: ${x.titulo}`, cuerpo: `Empieza hoy a las ${hhmm(x.h)} y corta trabajo`, url: `/agenda.html?d=${x.dia}&cita=${x.id}`, tag: `cita-aut-${x.id}` });
}
// al cerrar el parte: las de ese día entran aunque no hayan terminado
async function imputarDia(fecha) {
  const { rows } = await query(`SELECT id FROM citas WHERE fecha = $1 AND ocupa AND imputada_en IS NULL AND estado IN ('prevista', 'hecha') AND COALESCE(corte, 'aplicado') = 'aplicado'`, [fecha]);
  for (const x of rows) await tx((c) => imputar(c, x.id));
}

function montar(app, asyncH) {
  // a quién se puede convocar (toda la empresa), salas y si puedo cortar trabajo
  app.get('/api/reuniones/opciones', asyncH(async (req, res) => {
    if (req.usuario.solo_mi_dia) return res.json({ yo: req.usuario.id, autoriza: false, salas: [], tipos: TIPOS, lead: false, personas: [] });   // el operario solo la mira
    const { rows: us } = await query(`SELECT u.id, u.nombre, u.recurso_id, r.nombre AS rol, split_part(u.email, '@', 1) AS cuenta FROM usuarios u LEFT JOIN roles r ON r.clave = u.rol WHERE u.activo IS NOT FALSE ORDER BY u.nombre`);
    const { rows: rs } = await query(`SELECT r.id, r.nombre FROM recursos r WHERE r.tipo = 'operario' AND r.activo AND NOT EXISTS (SELECT 1 FROM usuarios u WHERE u.recurso_id = r.id AND u.activo IS NOT FALSE) ORDER BY r.nombre`);
    const { rows: salas } = await query(`SELECT id, nombre FROM lineas WHERE activo AND proyecto_id IS NULL AND tipo NOT IN ('obra', 'externo') AND (nombre ILIKE '%reuni%' OR nombre ILIKE 'sala %' OR tipo = 'oficina') ORDER BY (nombre ILIKE '%reuni%' OR nombre ILIKE 'sala %') DESC, nombre`);
    res.json({ yo: req.usuario.id, autoriza: autoriza(req.usuario), salas, tipos: TIPOS, lead: auth.tiene(req.usuario, 'presupuestos') || auth.tiene(req.usuario, 'costes'),
      personas: [...us.map((u) => ({ k: `u${u.id}`, id: u.id, nombre: u.nombre, detalle: us.filter((z) => z.nombre.trim().toLowerCase() === u.nombre.trim().toLowerCase()).length > 1 ? `${u.rol || ''} · ${u.cuenta}` : u.rol })),
        ...rs.map((r) => ({ k: `r${r.id}`, recurso_id: r.id, nombre: r.nombre, detalle: 'sin cuenta en Planéalo' }))] });
  }));

  // antes de convocar: cuánta gente, cuántas horas, a quién se le corta trabajo y quién no puede
  app.post('/api/reuniones/impacto', asyncH(async (req, res) => {
    const b = req.body || {}; const ns = (l) => (Array.isArray(l) ? l : []).map(Number).filter(Number.isInteger).slice(0, 200);
    const dia = String(b.fecha || ''); const h1 = Number(b.hora_desde), h2 = Number(b.hora_hasta);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dia) || !(h2 > h1)) throw fallo(400, 'Falta el día o la hora');
    const a = Math.max(0, fin4(h1 - (Number(b.viaje_ida) || 0) / 60)); const z = Math.min(24, fin4(h2 + (Number(b.viaje_vuelta) || 0) / 60));
    const us = ns(b.personas); const id = Number(b.cita_id) || 0;
    const { rows: gente } = await query(`SELECT r.id, r.nombre FROM recursos r WHERE r.tipo = 'operario' AND (r.id = ANY($2::int[]) OR r.id IN (SELECT recurso_id FROM usuarios WHERE id = ANY($1::int[])))`, [us, ns(b.recursos)]);
    const van = gente.map((g) => g.id);
    const corta = await afectados({ query }, van, dia, a, z);
    const { rows: aus } = await query(`SELECT DISTINCT r.nombre FROM ausencias x JOIN recursos r ON r.id = x.recurso_id WHERE x.recurso_id = ANY($1::int[]) AND $2::date BETWEEN x.desde AND x.hasta AND (x.hora_desde IS NULL OR (x.hora_desde < $4 AND x.hora_hasta > $3))`, [van, dia, a, z]);
    const { rows: otras } = await query(`SELECT DISTINCT p.nombre, (c.hora_desde - c.viaje_ida / 60.0)::float AS a, (c.hora_hasta + c.viaje_vuelta / 60.0)::float AS b FROM citas c CROSS JOIN LATERAL (
          SELECT u.nombre FROM cita_personas cp JOIN usuarios u ON u.id = cp.usuario_id WHERE cp.cita_id = c.id AND cp.usuario_id = ANY($1::int[]) UNION SELECT r.nombre FROM cita_recursos cr JOIN recursos r ON r.id = cr.recurso_id WHERE cr.cita_id = c.id AND cr.recurso_id = ANY($2::int[])) p
        WHERE c.fecha = $3 AND c.id <> $6 AND c.hora_desde IS NOT NULL AND c.estado = 'prevista' AND COALESCE(c.corte, '') <> 'rechazado' AND c.hora_desde - c.viaje_ida / 60.0 < $5 AND c.hora_hasta + c.viaje_vuelta / 60.0 > $4`, [us, van, dia, a, z, id]);
    const n = us.length + ns(b.recursos).length;
    res.json({ personas: n, horas: Math.round(n * (z - a) * 100) / 100, desde: a, hasta: z, corta, ausentes: aus.map((x) => x.nombre), ocupados: otras.map((o) => `${o.nombre} (${hhmm(Math.max(0, o.a))}–${hhmm(o.b)})`),
      autoriza: autoriza(req.usuario), cerrado: await cerrado({ query }, dia) });
  }));

  app.get('/api/reuniones/pendientes', asyncH(async (req, res) => {
    if (!autoriza(req.usuario)) return res.json([]);
    const { rows } = await query(`SELECT c.id, c.codigo, c.titulo, c.fecha::text AS fecha, c.hora_desde::float AS desde, c.hora_hasta::float AS hasta, u.nombre AS por FROM citas c LEFT JOIN usuarios u ON u.id = c.creado_por
      WHERE c.corte = 'pendiente' AND c.estado IN ('prevista', 'hecha') AND NOT EXISTS (SELECT 1 FROM dias_cerrados d WHERE d.fecha = c.fecha) ORDER BY c.fecha, c.hora_desde`);
    res.json(rows);
  }));

  app.post('/api/citas/:id/autorizar', asyncH(async (req, res) => {
    if (!autoriza(req.usuario)) throw fallo(403, 'Lo autoriza Operaciones, Dirección o quien planifica');
    const id = Number(req.params.id); const si = req.body?.ok !== false;
    const x = await tx(async (c) => {
      await c.query('SELECT 1 FROM citas WHERE id = $1 FOR UPDATE', [id]);
      const y = await leer(c, id);
      if (y.corte !== 'pendiente') throw fallo(409, 'Ya no espera autorización');
      if (si) { await require('./partes').exigirAbierto(c, y.dia); await partir(c, y, req.usuario); }
      await c.query('UPDATE citas SET corte = $2, corte_por = $3 WHERE id = $1', [id, si ? 'aplicado' : 'rechazado', req.usuario.id]);
      if (si && terminada(y)) await imputar(c, id);
      return y;
    });
    const quien = si ? [x.creado_por, ...await personasDe(id)] : [x.creado_por];
    require('./notificaciones').avisarLuego(quien.filter((u) => u && u !== req.usuario.id), 'citas', { titulo: si ? `✔ Autorizada: ${x.titulo}` : `✕ No autorizada: ${x.titulo}`, cuerpo: `${ddmm(x.dia)} a las ${hhmm(Number(x.hora_desde))}${si ? '' : '. Busca otra hora con Operaciones'}`, url: `/agenda.html?d=${x.dia}&cita=${id}`, tag: `cita-${id}` });
    res.json({ ok: true });
  }));

  // las OTs abiertas del proyecto de un expediente, para cargarle las horas a una
  app.get('/api/reuniones/ots', asyncH(async (req, res) => {
    const { rows } = await query(`SELECT o.id, o.codigo, o.titulo FROM ordenes o JOIN proyectos p ON p.id = o.proyecto_id WHERE p.expediente_id = $1 AND o.estado = 'abierta' AND o.extra->>'gestion' IS DISTINCT FROM 'si' ORDER BY o.codigo`, [Number(req.query.expediente) || 0]);
    res.json(rows);
  }));
  setInterval(() => reloj().catch((e) => console.warn('reuniones', e.message)), 60 * 1000).unref?.();
}

module.exports = { montar, migrar, TIPOS, autoriza, autorizadores, leer, aplicar, quitar, siguienteCodigo, enTablero, deRecurso, comoAusencia, imputarDia, reloj, trozos, fin4 };
