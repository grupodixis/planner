/* 🩺 Seguimiento de bajas (incapacidad temporal) · Personas › expediente › 🩺 Bajas (permiso rrhh)
   Lo administrativo de una baja, SIN datos de salud (ni diagnóstico ni nada médico: solo fechas y trámites):
   · Abrir: inicio, tipo (enfermedad común, accidente no laboral, accidente de trabajo, enfermedad profesional), duración
     estimada del parte (muy corta, corta, media, larga), mutua y fecha de la próxima revisión.
   · Cada revisión: confirmación (sigue de baja, con la próxima revisión) o alta. Se puede adjuntar el parte (solo RRHH).
   · La ausencia «Baja» del cuadrante se lleva sola: llega hasta la próxima revisión y se alarga mientras siga abierta;
     con el alta termina ese día (vuelve al día siguiente).
   · Avisos a RRHH: revisión sin apuntar (el día que tocaba), al acercarse a los 365 días (el control pasa al INSS) y,
     con el alta, al encargado (vuelve el día X) y una entrevista de vuelta en su móvil.
   Desde 2023 los partes ya no los entrega el trabajador: el INSS los manda a la empresa (Sistema RED, normalmente vía
   gestoría). Frecuencia de las confirmaciones (RD 1060/2022): corta, cada 14 días; media, cada 28; larga, cada 35. */
const { query, tx } = require('./db');
const auth = require('./auth');

const fallo = (status, msg) => Object.assign(new Error(msg), { status });
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const hoyMadrid = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
const masDias = (f, n) => new Date(Date.parse(`${f}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const entre = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 864e5);
const ddmm = (f) => (f ? `${f.slice(8, 10)}/${f.slice(5, 7)}/${f.slice(0, 4)}` : '');

const CONTINGENCIA = { comun: 'Enfermedad común', accidente_no_laboral: 'Accidente no laboral', accidente_trabajo: 'Accidente de trabajo', enfermedad_profesional: 'Enfermedad profesional' };
const DURACION = { muy_corta: 'Muy corta (menos de 5 días)', corta: 'Corta (5 a 30 días)', media: 'Media (31 a 60 días)', larga: 'Larga (61 días o más)' };
const CADA = { muy_corta: null, corta: 14, media: 28, larga: 35 };   // días máximos entre confirmaciones (las siguientes a la primera)

let listo = null;
const preparar = () => (listo ||= (async () => {
  for (const s of [
    `CREATE TABLE IF NOT EXISTS rrhh_bajas (id SERIAL PRIMARY KEY, recurso_id INT NOT NULL REFERENCES recursos(id) ON DELETE CASCADE,
      ausencia_id INT REFERENCES ausencias(id) ON DELETE SET NULL, inicio DATE NOT NULL, contingencia TEXT NOT NULL DEFAULT 'comun', duracion TEXT,
      mutua TEXT, proxima_revision DATE, alta DATE, notas TEXT, aviso_revision DATE, aviso_365 BOOLEAN NOT NULL DEFAULT FALSE,
      creado TIMESTAMPTZ NOT NULL DEFAULT now(), creado_por INT REFERENCES usuarios(id) ON DELETE SET NULL, cerrado_por INT REFERENCES usuarios(id) ON DELETE SET NULL)`,
    `CREATE INDEX IF NOT EXISTS rrhh_bajas_abiertas ON rrhh_bajas (recurso_id) WHERE alta IS NULL`,
    `CREATE TABLE IF NOT EXISTS rrhh_bajas_revisiones (id SERIAL PRIMARY KEY, baja_id INT NOT NULL REFERENCES rrhh_bajas(id) ON DELETE CASCADE,
      fecha DATE NOT NULL, resultado TEXT NOT NULL, proxima DATE, notas TEXT, creado TIMESTAMPTZ NOT NULL DEFAULT now(), por INT REFERENCES usuarios(id) ON DELETE SET NULL)`,
  ]) await query(s);
})().catch((e) => { listo = null; throw e; }));

/* ---------- la ausencia del cuadrante va con la baja ---------- */
// abierta: hasta la próxima revisión (o, si ya pasó sin apuntar, hasta mañana); con alta: hasta el día del alta
async function sincronizar(c, b) {
  const hoy = hoyMadrid();
  const hasta = b.alta ? b.alta : [b.proxima_revision, masDias(hoy, 1), b.inicio].filter(Boolean).sort().pop();
  const nota = b.alta ? `🩺 Baja · alta el ${ddmm(b.alta)}` : `🩺 Baja · ${b.proxima_revision ? `revisión el ${ddmm(b.proxima_revision)}` : 'sin fecha de revisión'}`;
  if (b.ausencia_id) {
    const { rowCount } = await c.query(`UPDATE ausencias SET desde = $2, hasta = $3, notas = $4, tipo = 'baja' WHERE id = $1`, [b.ausencia_id, b.inicio, hasta, nota]);
    if (rowCount) return;
  }
  const { rows: [a] } = await c.query(`INSERT INTO ausencias (recurso_id, tipo, desde, hasta, notas, creado_por) VALUES ($1, 'baja', $2, $3, $4, $5) RETURNING id`,
    [b.recurso_id, b.inicio, hasta, nota, b.creado_por]);
  await c.query('UPDATE rrhh_bajas SET ausencia_id = $2 WHERE id = $1', [b.id, a.id]);
}

async function deUna(id) {
  const { rows: [b] } = await query(`SELECT b.*, b.inicio::text AS inicio, b.alta::text AS alta, b.proxima_revision::text AS proxima_revision, r.nombre
    FROM rrhh_bajas b JOIN recursos r ON r.id = b.recurso_id WHERE b.id = $1`, [id]);
  return b;
}
function resumen(b, revs = []) {
  const hoy = hoyMadrid();
  const dias = entre(b.inicio, b.alta || hoy) + 1;
  return { ...b, contingencia_txt: CONTINGENCIA[b.contingencia] || b.contingencia, duracion_txt: DURACION[b.duracion] || null,
    dias, dia_365: masDias(b.inicio, 364), revision_pasada: !b.alta && b.proxima_revision && b.proxima_revision < hoy,
    confirmaciones: revs.filter((r) => r.resultado === 'confirmacion').length, revisiones: revs };
}

async function personaDe(id) {
  const { rows: [r] } = await query(`SELECT id, nombre FROM recursos WHERE id = $1 AND tipo = 'operario'`, [Number(id)]);
  if (!r) throw fallo(404, 'Persona no encontrada');
  return r;
}
const fecha = (v, campo, oblig = false) => {
  if (!v) { if (oblig) throw fallo(400, `Falta ${campo}`); return null; }
  if (!FECHA.test(String(v))) throw fallo(400, `${campo}: fecha no válida (AAAA-MM-DD)`);
  return String(v);
};
const txt = (v, n = 500) => String(v || '').trim().slice(0, n) || null;

async function abrir(usuario, recursoId, b) {
  await preparar();
  const p = await personaDe(recursoId);
  const inicio = fecha(b.inicio, 'la fecha de inicio', true);
  const proxima = fecha(b.proxima_revision, 'la próxima revisión');
  if (proxima && proxima < inicio) throw fallo(400, 'La revisión no puede ser antes del inicio');
  if (!CONTINGENCIA[b.contingencia || 'comun']) throw fallo(400, 'Tipo de baja no válido');
  if (b.duracion && !DURACION[b.duracion]) throw fallo(400, 'Duración no válida');
  const { rows: [ya] } = await query('SELECT id FROM rrhh_bajas WHERE recurso_id = $1 AND alta IS NULL', [p.id]);
  if (ya) throw fallo(409, `${p.nombre} ya tiene una baja abierta: apunta la revisión o el alta en ella`);
  return tx(async (c) => {
    const { rows: [n] } = await c.query(`INSERT INTO rrhh_bajas (recurso_id, inicio, contingencia, duracion, mutua, proxima_revision, notas, creado_por)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *, inicio::text AS inicio, proxima_revision::text AS proxima_revision`,
      [p.id, inicio, b.contingencia || 'comun', b.duracion || null, txt(b.mutua, 120), proxima, txt(b.notas), usuario.id]);
    await c.query(`INSERT INTO rrhh_bajas_revisiones (baja_id, fecha, resultado, proxima, notas, por) VALUES ($1, $2, 'baja', $3, 'Parte de baja', $4)`, [n.id, inicio, proxima, usuario.id]);
    // si ya había una ausencia «Baja» que empieza ese día, se reutiliza
    const { rows: [a] } = await c.query(`SELECT id FROM ausencias WHERE recurso_id = $1 AND tipo = 'baja' AND desde <= $2 AND hasta >= $2 - 1 ORDER BY desde DESC LIMIT 1`, [p.id, inicio]);
    if (a) { n.ausencia_id = a.id; await c.query('UPDATE rrhh_bajas SET ausencia_id = $2 WHERE id = $1', [n.id, a.id]); }
    await sincronizar(c, n);
    return { id: n.id, ok: true };
  });
}

// { fecha, resultado: confirmacion|alta, proxima (si confirmación), notas, archivo_id }
async function revision(usuario, bajaId, b) {
  await preparar();
  const ba = await deUna(Number(bajaId));
  if (!ba) throw fallo(404, 'Baja no encontrada');
  if (ba.alta) throw fallo(409, 'Esta baja ya tiene el alta');
  const f = fecha(b.fecha, 'la fecha', true);
  if (f < ba.inicio) throw fallo(400, 'La revisión no puede ser antes del inicio de la baja');
  const res = b.resultado === 'alta' ? 'alta' : 'confirmacion';
  const proxima = res === 'confirmacion' ? fecha(b.proxima, 'la próxima revisión') : null;
  if (proxima && proxima <= f) throw fallo(400, 'La próxima revisión tiene que ser después de esta');
  const out = await tx(async (c) => {
    const { rows: [r] } = await c.query(`INSERT INTO rrhh_bajas_revisiones (baja_id, fecha, resultado, proxima, notas, por) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [ba.id, f, res, proxima, txt(b.notas), usuario.id]);
    if (b.archivo_id) await c.query(`UPDATE archivos SET ref_tipo = 'rrhh_baja', ref_id = $2 WHERE id = $1 AND (ref_tipo IS NULL OR ref_tipo = 'temporal')`, [Number(b.archivo_id), r.id]).catch(() => {});
    const { rows: [n] } = await c.query(`UPDATE rrhh_bajas SET proxima_revision = $2, alta = $3, cerrado_por = $4, aviso_revision = NULL WHERE id = $1
      RETURNING *, inicio::text AS inicio, alta::text AS alta, proxima_revision::text AS proxima_revision`,
      [ba.id, res === 'alta' ? null : proxima, res === 'alta' ? f : null, res === 'alta' ? usuario.id : null]);
    await sincronizar(c, n);
    return { ok: true, id: r.id, alta: res === 'alta' ? f : null };
  });
  if (out.alta) await alAlta(ba, out.alta).catch((e) => console.warn('bajas: alta', e.message));
  return out;
}

// con el alta: aviso a quien planifica (vuelve el día siguiente) y entrevista de vuelta en su móvil
async function alAlta(ba, alta) {
  const vuelve = masDias(alta, 1);
  const n = require('./notificaciones');
  n.avisarLuego(n.conPermiso('planificar'), 'rrhh', { titulo: `🩺 ${ba.nombre} vuelve el ${ddmm(vuelve)}`, cuerpo: 'Le han dado el alta: ya se le puede planificar desde ese día.', url: `/?fecha=${vuelve}`, tag: `baja-alta-${ba.id}` });
  n.avisarLuego(n.conPermiso('rrhh'), 'rrhh', { titulo: `🩺 Alta de ${ba.nombre}`, cuerpo: `Vuelve el ${ddmm(vuelve)} tras ${entre(ba.inicio, alta) + 1} días. Mira si toca revisión médica de reincorporación con prevención.`, url: `/personas.html?id=${ba.recurso_id}&tab=bajas`, tag: `baja-alta-rrhh-${ba.id}` });
  await require('./rrhh').programarEntrevista?.(ba.recurso_id, 'vuelta', vuelve);
}

/* ---------- avisos diarios (los lanza el diario de RRHH) ---------- */
async function diario() {
  await preparar();
  const hoy = hoyMadrid();
  const n = require('./notificaciones');
  const { rows } = await query(`SELECT b.*, b.inicio::text AS inicio, b.proxima_revision::text AS proxima_revision, r.nombre FROM rrhh_bajas b JOIN recursos r ON r.id = b.recurso_id WHERE b.alta IS NULL`);
  for (const b of rows) {
    await tx((c) => sincronizar(c, b));   // si la revisión pasó sin apuntar, la ausencia sigue un día más
    if (b.proxima_revision && b.proxima_revision <= hoy && b.aviso_revision !== b.proxima_revision) {
      n.avisarLuego(n.conPermiso('rrhh'), 'rrhh', { titulo: `🩺 Revisión de la baja de ${b.nombre}`, cuerpo: `Tocaba el ${ddmm(b.proxima_revision)}: apunta si sigue de baja (confirmación) o el alta. El parte suele llegar por la gestoría.`, url: `/personas.html?id=${b.recurso_id}&tab=bajas`, tag: `baja-rev-${b.id}` });
      await query('UPDATE rrhh_bajas SET aviso_revision = $2 WHERE id = $1', [b.id, b.proxima_revision]);
    }
    const d365 = masDias(b.inicio, 364);
    if (!b.aviso_365 && entre(hoy, d365) <= 30) {
      n.avisarLuego(n.conPermiso('rrhh'), 'rrhh', { titulo: `🩺 ${b.nombre}: la baja llega a 365 días el ${ddmm(d365)}`, cuerpo: 'A partir de ahí el control pasa al INSS (prórroga, alta o incapacidad). Coméntalo con la gestoría.', url: `/personas.html?id=${b.recurso_id}&tab=bajas`, tag: `baja-365-${b.id}` });
      await query('UPDATE rrhh_bajas SET aviso_365 = TRUE WHERE id = $1', [b.id]);
    }
  }
}

async function abiertas() {
  await preparar();
  const { rows } = await query(`SELECT b.*, b.inicio::text AS inicio, b.proxima_revision::text AS proxima_revision, r.nombre,
      (SELECT count(*)::int FROM rrhh_bajas_revisiones v WHERE v.baja_id = b.id AND v.resultado = 'confirmacion') AS confirmaciones
    FROM rrhh_bajas b JOIN recursos r ON r.id = b.recurso_id WHERE b.alta IS NULL ORDER BY b.inicio`);
  return rows.map((b) => ({ ...resumen(b), confirmaciones: b.confirmaciones }));
}

function montar(app, asyncH) {
  const rrhh = auth.permiso('rrhh');
  setTimeout(() => preparar().catch((e) => console.error('bajas', e.message)), 5000);
  app.get('/api/rrhh/bajas', rrhh, asyncH(async (req, res) => res.json({ abiertas: await abiertas(), contingencias: CONTINGENCIA, duraciones: DURACION, cada: CADA })));
  app.get('/api/rrhh/personas/:id/bajas', rrhh, asyncH(async (req, res) => {
    await preparar();
    const { rows } = await query(`SELECT b.*, b.inicio::text AS inicio, b.alta::text AS alta, b.proxima_revision::text AS proxima_revision, r.nombre
      FROM rrhh_bajas b JOIN recursos r ON r.id = b.recurso_id WHERE b.recurso_id = $1 ORDER BY b.inicio DESC`, [Number(req.params.id)]);
    const { rows: revs } = rows.length ? await query(`SELECT v.*, v.fecha::text AS fecha, v.proxima::text AS proxima, u.nombre AS por_nombre,
        (SELECT json_agg(json_build_object('id', a.id, 'nombre', a.nombre)) FROM archivos a WHERE a.ref_tipo = 'rrhh_baja' AND a.ref_id = v.id) AS archivos
      FROM rrhh_bajas_revisiones v LEFT JOIN usuarios u ON u.id = v.por WHERE v.baja_id = ANY($1) ORDER BY v.fecha, v.id`, [rows.map((b) => b.id)]) : { rows: [] };
    res.json({ bajas: rows.map((b) => resumen(b, revs.filter((v) => v.baja_id === b.id))), contingencias: CONTINGENCIA, duraciones: DURACION, cada: CADA });
  }));
  app.post('/api/rrhh/personas/:id/bajas', rrhh, asyncH(async (req, res) => res.status(201).json(await abrir(req.usuario, req.params.id, req.body || {}))));
  app.post('/api/rrhh/bajas/:id/revision', rrhh, asyncH(async (req, res) => res.status(201).json(await revision(req.usuario, req.params.id, req.body || {}))));
  // corregir los datos de la baja (no las revisiones: esas se quitan y se vuelven a apuntar)
  app.put('/api/rrhh/bajas/:id', rrhh, asyncH(async (req, res) => {
    await preparar();
    const b = req.body || {};
    const ba = await deUna(Number(req.params.id));
    if (!ba) throw fallo(404, 'Baja no encontrada');
    const n = { inicio: b.inicio ? fecha(b.inicio, 'inicio') : ba.inicio, contingencia: CONTINGENCIA[b.contingencia] ? b.contingencia : ba.contingencia,
      duracion: b.duracion === '' ? null : DURACION[b.duracion] ? b.duracion : ba.duracion, mutua: 'mutua' in b ? txt(b.mutua, 120) : ba.mutua,
      proxima_revision: 'proxima_revision' in b ? fecha(b.proxima_revision, 'la próxima revisión') : ba.proxima_revision, notas: 'notas' in b ? txt(b.notas) : ba.notas };
    await tx(async (c) => {
      const { rows: [x] } = await c.query(`UPDATE rrhh_bajas SET inicio = $2, contingencia = $3, duracion = $4, mutua = $5, proxima_revision = $6, notas = $7 WHERE id = $1
        RETURNING *, inicio::text AS inicio, alta::text AS alta, proxima_revision::text AS proxima_revision`, [ba.id, n.inicio, n.contingencia, n.duracion, n.mutua, ba.alta ? null : n.proxima_revision, n.notas]);
      await sincronizar(c, x);
    });
    res.json({ ok: true });
  }));
  // quitar la última revisión (p. ej. un alta apuntada por error: la baja vuelve a quedar abierta)
  app.delete('/api/rrhh/bajas/revisiones/:id', rrhh, asyncH(async (req, res) => {
    await preparar();
    const { rows: [v] } = await query('SELECT * FROM rrhh_bajas_revisiones WHERE id = $1', [Number(req.params.id)]);
    if (!v) throw fallo(404, 'Revisión no encontrada');
    if (v.resultado === 'baja') throw fallo(400, 'El parte de baja no se quita: borra la baja entera');
    const { rows: [ult] } = await query('SELECT id FROM rrhh_bajas_revisiones WHERE baja_id = $1 ORDER BY fecha DESC, id DESC LIMIT 1', [v.baja_id]);
    if (ult.id !== v.id) throw fallo(400, 'Solo se puede quitar la última revisión');
    await tx(async (c) => {
      await c.query('DELETE FROM rrhh_bajas_revisiones WHERE id = $1', [v.id]);
      const { rows: [ant] } = await c.query('SELECT proxima::text AS proxima FROM rrhh_bajas_revisiones WHERE baja_id = $1 ORDER BY fecha DESC, id DESC LIMIT 1', [v.baja_id]);
      const { rows: [x] } = await c.query(`UPDATE rrhh_bajas SET alta = NULL, cerrado_por = NULL, proxima_revision = $2, aviso_revision = NULL WHERE id = $1
        RETURNING *, inicio::text AS inicio, alta::text AS alta, proxima_revision::text AS proxima_revision`, [v.baja_id, ant?.proxima || null]);
      await sincronizar(c, x);
      // si era el alta, la entrevista de vuelta que se programó ya no toca
      if (v.resultado === 'alta') await c.query(`UPDATE rrhh_entrevistas SET estado = 'anulada' WHERE recurso_id = $1 AND tipo = 'vuelta' AND estado = 'pendiente' AND programada = $2::date + 1`, [x.recurso_id, v.fecha]).catch(() => {});
    });
    res.json({ ok: true });
  }));
  app.delete('/api/rrhh/bajas/:id', rrhh, asyncH(async (req, res) => {
    await preparar();
    const ba = await deUna(Number(req.params.id));
    if (!ba) throw fallo(404, 'Baja no encontrada');
    await tx(async (c) => {
      if (ba.ausencia_id) await c.query('DELETE FROM ausencias WHERE id = $1', [ba.ausencia_id]);
      await c.query('DELETE FROM rrhh_bajas WHERE id = $1', [ba.id]);
    });
    res.json({ ok: true });
  }));
}

module.exports = { montar, preparar, abrir, revision, abiertas, diario, CONTINGENCIA, DURACION, resumen };
