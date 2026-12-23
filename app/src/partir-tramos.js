/* ✂️ Partir una tarea porque alguien sale de ella un rato (una reunión, una salida imprevista…).
   Tramo de antes, tramo de durante (solo si otro operario sigue) y tramo de después con la hora de fin original.
   · cortar() lo hace y restaurar() lo deja como estaba, si nadie lo ha tocado después. Lo usan las reuniones (cita_partidos)
     y las interrupciones entre tareas (tramo_partidos): un tramo que se mete en medio de otro de la misma persona.
   · Si el tramo que interrumpe se mueve, se quita o cambia de gente, revisar() rehace el corte. */
const { query, tx } = require('./db');
const auth = require('./auth');

const fallo = (s, m) => Object.assign(new Error(m), { status: s });
const hhmm = (h) => `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`;

async function migrar() {
  await query(`CREATE TABLE IF NOT EXISTS tramo_partidos (id SERIAL PRIMARY KEY, por_tramo_id INT NOT NULL REFERENCES tramos(id) ON DELETE CASCADE, recurso_id INT NOT NULL REFERENCES recursos(id) ON DELETE CASCADE,
      tarea_id INT NOT NULL REFERENCES tareas(id) ON DELETE CASCADE, fecha DATE NOT NULL, antes JSONB NOT NULL, piezas JSONB NOT NULL);
    CREATE INDEX IF NOT EXISTS tramo_partidos_por ON tramo_partidos (por_tramo_id);`);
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

/* corta los tramos ids mientras seVan (recursos) están fuera: x = { dia, a, b }. guardar(T, piezas) lo apunta para deshacerlo */
async function cortar(c, ids, seVan, x, usuario, guardar) {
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
    if (!ps.length) await c.query('DELETE FROM tramos WHERE id = $1', [T.id]);   // le quita todo el tramo: sus horas vuelven a «Por planificar»
    await guardar(T, piezas);
    for (const p of piezas) await require('./horas-extra').sincronizar(c, p.id, usuario);
  }
  return ids.length;
}

// deja las tareas como estaban antes de los cortes apuntados en tabla (col = id). Si alguien las ha movido o cerrado, se quedan y se avisa.
async function restaurar(c, tabla, col, id, usuario) {
  const { rows } = await c.query(`SELECT id, tarea_id, fecha::text AS dia, antes, piezas FROM ${tabla} WHERE ${col} = $1 ORDER BY id DESC`, [id]);
  const avisos = [];
  for (const p of rows) {
    const { rows: hoy } = await c.query('SELECT id, fecha::text AS dia, hora_inicio::float AS ini, duracion_h::float AS dur, cierre FROM tramos WHERE id = ANY($1::int[]) FOR UPDATE', [p.piezas.map((z) => z.id)]);
    const igual = p.piezas.every((z) => hoy.some((h) => h.id === z.id && h.dia === p.dia && h.ini === z.ini && h.dur === z.dur && !h.cierre));
    const cerrado = (await c.query('SELECT 1 FROM dias_cerrados WHERE fecha = $1', [p.dia])).rows.length > 0;
    if (!igual || cerrado) {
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
    await c.query(`DELETE FROM ${tabla} WHERE id = $1`, [p.id]);
  }
  return avisos.length ? `Se han movido o cerrado después y se quedan como están: ${[...new Set(avisos)].join(', ')}` : null;
}

/* ---------- una tarea que interrumpe a otra ---------- */
// Parte lo que «recursos» tenían a la hora del tramo que interrumpe. solo: { tramos } o { tareas } a las que limitarse. Devuelve lo hecho, en texto.
async function interrumpir(c, tramoId, recursos, usuario, solo = {}) {
  const { rows: [X] } = await c.query('SELECT id, tarea_id, fecha::text AS dia, hora_inicio::float AS ini, duracion_h::float AS dur, cierre FROM tramos WHERE id = $1 FOR UPDATE', [tramoId]);
  if (!X) throw fallo(404, 'Tramo no encontrado');
  await require('./partes').exigirAbierto(c, X.dia);
  const hechos = [];
  for (const r of recursos) {
    const { rows: [yo] } = await c.query(`SELECT COALESCE(a.desde, $3)::float AS a, COALESCE(a.hasta, $4)::float AS b FROM tramo_asignaciones a JOIN recursos r ON r.id = a.recurso_id AND r.tipo = 'operario' WHERE a.tramo_id = $1 AND a.recurso_id = $2`, [X.id, r, X.ini, X.ini + X.dur]);
    if (!yo) continue;
    const { rows: otros } = await c.query(`SELECT tr.id, tr.tarea_id, COALESCE(t.codigo, o.codigo) AS codigo, t.nombre FROM tramos tr JOIN tramo_asignaciones s ON s.tramo_id = tr.id AND s.recurso_id = $1 JOIN tareas t ON t.id = tr.tarea_id JOIN ordenes o ON o.id = t.orden_id
       WHERE tr.fecha = $2 AND tr.id <> $3 AND tr.cierre IS NULL AND COALESCE(s.desde, tr.hora_inicio) < $5 AND COALESCE(s.hasta, tr.hora_inicio + tr.duracion_h) > $4
         AND ($6::int[] IS NULL OR tr.id = ANY($6)) AND ($7::int[] IS NULL OR tr.tarea_id = ANY($7)) ORDER BY tr.hora_inicio`, [r, X.dia, X.id, yo.a, yo.b, solo.tramos || null, solo.tareas || null]);
    for (const o of otros) {
      await cortar(c, [o.id], new Set([r]), { dia: X.dia, a: yo.a, b: yo.b }, usuario, async (T, piezas) => {
        await c.query('INSERT INTO tramo_partidos (por_tramo_id, recurso_id, tarea_id, fecha, antes, piezas) VALUES ($1,$2,$3,$4,$5,$6)', [X.id, r, T.tarea_id, X.dia, JSON.stringify(T), JSON.stringify(piezas)]);
        await c.query('INSERT INTO historial (usuario_id, tarea_id, accion, detalle) VALUES ($1,$2,$3,$4)', [usuario.id, T.tarea_id, 'partir_interrupcion', { por_tramo: X.id, por_tarea: X.tarea_id, recurso_id: r, fecha: X.dia, corte: [yo.a, yo.b], tramo: T.id }]);
        const sigue = piezas.find((z) => z.ini >= yo.b - 1e-9);
        hechos.push(`${o.codigo} ${o.nombre}: ${sigue ? `sigue de ${hhmm(sigue.ini)} a ${hhmm(sigue.ini + sigue.dur)}` : piezas.length ? `acaba a las ${hhmm(yo.a)}` : 'sale de ese rato y vuelve a «Por planificar»'}`);
      });
    }
  }
  return hechos.length ? `✂️ ${[...new Set(hechos)].join(' · ')}` : null;
}
/* El tramo que interrumpe ha cambiado. antes = lo que había apuntado (lo da soltar). Mismo día: se vuelve a partir lo mismo con la hora nueva. */
async function soltar(c, tramoId, usuario) {
  const { rows } = await c.query('SELECT recurso_id, tarea_id, fecha::text AS dia FROM tramo_partidos WHERE por_tramo_id = $1', [tramoId]);
  if (!rows.length) return null;
  return { dia: rows[0].dia, recursos: [...new Set(rows.map((r) => r.recurso_id))], tareas: [...new Set(rows.map((r) => r.tarea_id))], aviso: await restaurar(c, 'tramo_partidos', 'por_tramo_id', tramoId, usuario) };
}
async function revisar(c, tramoId, usuario) {
  const era = await soltar(c, tramoId, usuario);
  if (!era || era.aviso) return era?.aviso || null;
  const { rows: [x] } = await c.query('SELECT fecha::text AS dia FROM tramos WHERE id = $1', [tramoId]);
  return x?.dia === era.dia ? interrumpir(c, tramoId, era.recursos, usuario, { tareas: era.tareas }) : null;
}

function montar(app, asyncH) {
  const preparar = (n) => migrar().catch((e) => { if (n > 0) setTimeout(() => preparar(n - 1), 1000); else console.error('partir tramos: migración', e.message); });
  preparar(30);
  // { recursos: [ids], tramos?: [ids a partir] }
  app.post('/api/tramos/:id/interrumpir', auth.permiso('planificar'), asyncH(async (req, res) => {
    const ns = (l) => (Array.isArray(l) ? [...new Set(l.map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 100) : null);
    const recursos = ns(req.body?.recursos) || [];
    const hecho = await tx((c) => interrumpir(c, Number(req.params.id), recursos, req.usuario, { tramos: ns(req.body?.tramos) }));
    if (!hecho) throw fallo(409, 'Ya no coinciden: recarga el cuadrante');
    res.json({ ok: true, hecho });
  }));
}

module.exports = { montar, trozos, cortar, restaurar, interrumpir, soltar, revisar };
