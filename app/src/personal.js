// 👥 Personas (RRHH) · fase 1: el expediente de cada empleado y sus vencimientos.
// La persona es la MISMA ficha de recurso (operario) que usa el cuadrante; aquí se le añade lo laboral (sin salario ni
// banco: eso lo lleva la gestoría), su ciclo de vida y una línea de tiempo que junta lo que ya registra Planéalo
// (documentos, ausencias, vacaciones, horas extra, capacidades) con los hechos que apunta RRHH.
//  · personal: recurso_id, estado (incorporacion | activo | salida | baja), contrato, alta, fin_contrato, fin_prueba,
//    categoria, convenio, jornada, centro, puesto, encargado_id, notas, baja_fecha, baja_motivo
//  · personal_eventos: la línea de tiempo apuntada a mano o por cambios (alta, cambio de contrato, salida…)
//  · Vencimientos: fin de contrato (30, 15 y 7 días), fin del periodo de prueba (7 y 1), aniversarios; aviso «rrhh».
const { query } = require('./db');
const auth = require('./auth');

const fallo = (status, msg) => Object.assign(new Error(msg), { status });
const hoyMadrid = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
const masDias = (f, n) => { const d = new Date(`${f}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const dia = (v) => (v ? (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10) : null);
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const txt = (v, n = 200) => (v == null || String(v).trim() === '' ? null : String(v).trim().slice(0, n));
const ESTADOS = { incorporacion: 'Incorporación', activo: 'Activo', salida: 'En salida', baja: 'Baja' };
const CONTRATOS = ['Indefinido', 'Fijo discontinuo', 'Temporal', 'Obra o servicio', 'Prácticas', 'Formación', 'ETT', 'Autónomo'];
const CAMPOS = ['estado', 'contrato', 'alta', 'fin_contrato', 'fin_prueba', 'categoria', 'convenio', 'jornada', 'centro', 'puesto', 'encargado_id', 'notas', 'baja_fecha', 'baja_motivo'];
const verLaboral = (u) => auth.tiene(u, 'rrhh') || auth.tiene(u, 'usuarios');
const verAlgo = (u) => ['rrhh', 'documentos', 'vacaciones_rrhh', 'vacaciones_ops', 'usuarios'].some((k) => auth.tiene(u, k));

let listo = null;
const preparar = () => (listo ||= (async () => {
  await query(`CREATE TABLE IF NOT EXISTS personal (
    recurso_id INT PRIMARY KEY REFERENCES recursos(id) ON DELETE CASCADE,
    estado TEXT NOT NULL DEFAULT 'activo', contrato TEXT, alta DATE, fin_contrato DATE, fin_prueba DATE,
    categoria TEXT, convenio TEXT, jornada TEXT, centro TEXT, puesto TEXT, encargado_id INT REFERENCES usuarios(id) ON DELETE SET NULL,
    notas TEXT, baja_fecha DATE, baja_motivo TEXT, actualizado TIMESTAMPTZ NOT NULL DEFAULT now(), actualizado_por INT)`);
  await query(`CREATE TABLE IF NOT EXISTS personal_eventos (
    id SERIAL PRIMARY KEY, recurso_id INT NOT NULL REFERENCES recursos(id) ON DELETE CASCADE, fecha DATE NOT NULL DEFAULT CURRENT_DATE,
    tipo TEXT NOT NULL, texto TEXT NOT NULL, por INT REFERENCES usuarios(id) ON DELETE SET NULL, creado TIMESTAMPTZ NOT NULL DEFAULT now())`);
  await query('CREATE INDEX IF NOT EXISTS personal_eventos_rec ON personal_eventos (recurso_id, fecha DESC)');
})().catch((e) => { listo = null; throw e; }));

async function evento(recursoId, tipo, texto, por = null, fecha = null) {
  await query('INSERT INTO personal_eventos (recurso_id, tipo, texto, por, fecha) VALUES ($1,$2,$3,$4,COALESCE($5::date, CURRENT_DATE))', [recursoId, tipo, texto, por, fecha]);
}

// Vencimientos de personal en los próximos «dias» (y lo que ya ha vencido sin resolver)
async function vencimientos(dias = 30) {
  await preparar();
  const hoy = hoyMadrid(); const hasta = masDias(hoy, dias);
  const { rows } = await query(`SELECT r.id, r.nombre, p.fin_contrato, p.fin_prueba, COALESCE(p.alta, d.alta) AS alta, p.estado
    FROM recursos r LEFT JOIN personal p ON p.recurso_id = r.id LEFT JOIN operario_datos d ON d.recurso_id = r.id
    WHERE r.tipo = 'operario' AND r.activo AND COALESCE(p.estado, 'activo') <> 'baja'`).catch(async (e) => {
    if (e.code !== '42P01') throw e;   // sin operario_datos todavía
    return query(`SELECT r.id, r.nombre, p.fin_contrato, p.fin_prueba, p.alta, p.estado FROM recursos r LEFT JOIN personal p ON p.recurso_id = r.id
      WHERE r.tipo = 'operario' AND r.activo AND COALESCE(p.estado, 'activo') <> 'baja'`);
  });
  const out = [];
  for (const r of rows) {
    const fc = dia(r.fin_contrato); const fp = dia(r.fin_prueba); const al = dia(r.alta);
    if (fc && fc <= hasta) out.push({ recurso_id: r.id, nombre: r.nombre, tipo: 'fin_contrato', ic: '📄', texto: fc < hoy ? 'Contrato vencido' : 'Fin de contrato', fecha: fc, vencido: fc < hoy });
    if (fp && fp >= hoy && fp <= hasta) out.push({ recurso_id: r.id, nombre: r.nombre, tipo: 'fin_prueba', ic: '🧪', texto: 'Fin del periodo de prueba', fecha: fp });
    if (al) {
      const anios = Number(hoy.slice(0, 4)) - Number(al.slice(0, 4));
      for (const a of [anios, anios + 1]) {
        const f = `${Number(al.slice(0, 4)) + a}${al.slice(4)}`;
        if (a > 0 && f >= hoy && f <= hasta) out.push({ recurso_id: r.id, nombre: r.nombre, tipo: 'aniversario', ic: '🎉', texto: `${a} ${a === 1 ? 'año' : 'años'} en la empresa`, fecha: f });
      }
    }
  }
  // documentos de los operarios que caducan o faltan (la documentación ya los vigila; aquí se juntan por persona)
  try {
    const { items } = await require('./documentos').panel(null);
    for (const x of items.filter((i) => i.ambito === 'operario' && ['caducado', 'por_vencer'].includes(i.situacion))) {
      out.push({ recurso_id: x.ref_id, nombre: x.dueno, tipo: 'documento', ic: x.situacion === 'caducado' ? '⛔' : '⏳', texto: `${x.tipo} ${x.situacion === 'caducado' ? 'caducado' : 'vence'}`, fecha: dia(x.vence), vencido: x.situacion === 'caducado' });
    }
  } catch { /* sin documentación */ }
  return out.sort((a, b) => String(a.fecha || '').localeCompare(String(b.fecha || '')));
}

// Aviso diario a quien lleva RRHH (una vez al día, entre 8 y 20 h)
async function avisoDiario() {
  const hoy = hoyMadrid(); const h = Number(new Date().toLocaleString('en-GB', { timeZone: 'Europe/Madrid', hour: '2-digit', hour12: false }));
  if (h < 8 || h >= 20) return;
  const clave = `rrhh_aviso:${hoy}`;
  const { rows: [ya] } = await query('SELECT 1 FROM ajustes WHERE clave = $1', [clave]);
  if (ya) return;
  await query(`INSERT INTO ajustes (clave, valor) VALUES ($1, 'true') ON CONFLICT (clave) DO NOTHING`, [clave]);
  const v = (await vencimientos(30)).filter((x) => x.tipo !== 'documento' && (
    (x.tipo === 'fin_contrato' && [30, 15, 7, 0].some((n) => x.fecha === masDias(hoy, n))) || (x.tipo === 'fin_prueba' && [7, 1].some((n) => x.fecha === masDias(hoy, n))) || (x.tipo === 'aniversario' && x.fecha === hoy)));
  if (!v.length) return;
  const n = require('./notificaciones');
  const ids = await n.conPermiso('rrhh');
  const p = v[0];
  await n.avisar(ids, 'rrhh', { titulo: `👥 ${p.nombre}: ${p.texto.toLowerCase()}`, cuerpo: `${new Date(`${p.fecha}T12:00:00Z`).toLocaleDateString('es-ES')}${v.length > 1 ? ` · y ${v.length - 1} más` : ''}`,
    url: `/personas.html?id=${p.recurso_id}`, tag: 'rrhh' });
}

async function lista(u) {
  await preparar();
  const { rows } = await query(`SELECT r.id, r.nombre, r.categoria, r.vinculo, r.empresa, r.activo, l.nombre AS area, p.estado, p.puesto, p.contrato, p.fin_contrato, p.fin_prueba
    FROM recursos r LEFT JOIN personal p ON p.recurso_id = r.id LEFT JOIN lineas l ON l.id = r.linea_id
    WHERE r.tipo = 'operario' ORDER BY (COALESCE(p.estado, 'activo') = 'baja' OR NOT r.activo), r.nombre`);
  const venc = await vencimientos(30).catch(() => []);
  const porId = new Map(); for (const v of venc) { if (!porId.has(v.recurso_id)) porId.set(v.recurso_id, []); porId.get(v.recurso_id).push(v); }
  const lab = verLaboral(u);
  return rows.map((r) => ({ id: r.id, nombre: r.nombre, puesto: r.puesto || r.categoria, area: r.area, vinculo: r.vinculo, empresa: r.empresa,
    estado: !r.activo ? 'baja' : (r.estado || 'activo'), avisos: (porId.get(r.id) || []).map((v) => `${v.ic} ${v.texto}`),
    ...(lab ? { contrato: r.contrato, fin_contrato: dia(r.fin_contrato) } : {}) }));
}

async function expediente(u, id) {
  await preparar();
  const { rows: [r] } = await query(`SELECT r.*, l.nombre AS area, t.nombre AS turno FROM recursos r LEFT JOIN lineas l ON l.id = r.linea_id LEFT JOIN turnos t ON t.id = r.turno_id
    WHERE r.id = $1 AND r.tipo = 'operario'`, [id]).catch(() => query(`SELECT r.*, l.nombre AS area FROM recursos r LEFT JOIN lineas l ON l.id = r.linea_id WHERE r.id = $1 AND r.tipo = 'operario'`, [id]));
  if (!r) throw fallo(404, 'Esa persona no existe');
  const hoy = hoyMadrid(); const anio = hoy.slice(0, 4);
  const { rows: [p] } = await query(`SELECT p.*, u.nombre AS encargado FROM personal p LEFT JOIN usuarios u ON u.id = p.encargado_id WHERE p.recurso_id = $1`, [id]);
  let datos = null; let faltanDatos = [];
  if (auth.tiene(u, 'documentos') || verLaboral(u)) {
    const { rows: [d] } = await query('SELECT * FROM operario_datos WHERE recurso_id = $1', [id]).catch(() => ({ rows: [] }));
    datos = d || {};
    faltanDatos = [['dni', 'DNI'], ['nss', 'nº de la Seguridad Social'], ['telefono', 'teléfono'], ['domicilio', 'domicilio']].filter(([k]) => !datos[k]).map(([, t]) => t);
  }
  // documentación (si puede verla)
  let docs = null;
  if (auth.tiene(u, 'documentos')) {
    try { const [s] = await require('./documentos').situacion('operario', { id, usuario: u }); docs = s ? { resumen: s.resumen, lineas: s.lineas.map((x) => ({ tipo: x.tipo?.nombre, situacion: x.situacion, vence: dia(x.documentos?.[0]?.vence), obligatorio: x.tipo?.obligatorio })) } : null; } catch { docs = null; }
  }
  const { rows: caps } = await query(`SELECT c.nombre, c.familia, rc.estado, rc.validada_en FROM recurso_capacidades rc JOIN capacidades c ON c.id = rc.capacidad_id WHERE rc.recurso_id = $1 ORDER BY c.familia, c.nombre`, [id]);
  const totalVac = Number(r.dias_vacaciones) || 22;
  const { rows: [vac] } = await query(`SELECT COALESCE(sum(dias) FILTER (WHERE estado = 'aprobada'), 0)::float AS usados, COALESCE(sum(dias) FILTER (WHERE estado IN ('pendiente_ops','pendiente_rrhh')), 0)::float AS pend
    FROM solicitudes_vacaciones WHERE recurso_id = $1 AND desde >= $2::date`, [id, `${anio}-01-01`]);
  const { rows: aus } = await query(`SELECT tipo, desde::text AS desde, hasta::text AS hasta, notas, justificante FROM ausencias WHERE recurso_id = $1 AND hasta >= $2::date ORDER BY desde DESC LIMIT 30`, [id, `${anio}-01-01`]);
  const { rows: [hx] } = await query(`SELECT COALESCE(sum(horas) FILTER (WHERE estado = 'autorizada'), 0)::float AS aut, COALESCE(sum(horas) FILTER (WHERE estado = 'pendiente'), 0)::float AS pend FROM horas_extra WHERE recurso_id = $1 AND fecha >= $2::date`, [id, `${anio}-01-01`]);
  const { rows: [hm] } = await query(`SELECT COALESCE(sum(horas), 0)::float AS h, COALESCE(sum(horas) FILTER (WHERE tipo = 'productivo'), 0)::float AS p FROM registros WHERE recurso_id = $1 AND fecha >= $2::date`, [id, masDias(hoy, -30)]);
  // línea de tiempo: lo apuntado + lo que ya registra Planéalo
  const linea = [];
  const { rows: ev } = await query(`SELECT e.fecha::text AS fecha, e.tipo, e.texto, u.nombre AS por FROM personal_eventos e LEFT JOIN usuarios u ON u.id = e.por WHERE e.recurso_id = $1 ORDER BY e.fecha DESC, e.id DESC LIMIT 60`, [id]);
  const ICO = { alta: '🤝', estado: '🔁', contrato: '📄', nota: '📝', salida: '👋', baja: '⛔', firma: '✍', entrevista: '🗣', formacion: '🎓', gestoria: '📨' };
  for (const e of ev) linea.push({ fecha: e.fecha, ic: ICO[e.tipo] || '•', texto: e.texto + (e.por ? ` · ${e.por}` : '') });
  if (auth.tiene(u, 'documentos')) {
    const { rows: dd } = await query(`SELECT d.creado::date::text AS fecha, t.nombre FROM documentos d JOIN doc_tipos t ON t.id = d.tipo_id WHERE d.ambito = 'operario' AND d.ref_id = $1 ORDER BY d.creado DESC LIMIT 20`, [id]).catch(() => ({ rows: [] }));
    for (const d of dd) linea.push({ fecha: d.fecha, ic: '📂', texto: `Documento: ${d.nombre}` });
  }
  const { rows: sv } = await query(`SELECT desde::text AS fecha, hasta::text AS hasta, dias, estado FROM solicitudes_vacaciones WHERE recurso_id = $1 AND estado IN ('aprobada', 'pendiente_ops', 'pendiente_rrhh') ORDER BY desde DESC LIMIT 10`, [id]);
  for (const s of sv) linea.push({ fecha: s.fecha, ic: '🌴', texto: `Vacaciones ${s.dias ? `${s.dias} días ` : ''}hasta el ${new Date(`${s.hasta}T12:00:00Z`).toLocaleDateString('es-ES')}${s.estado !== 'aprobada' ? ' (pendiente)' : ''}` });
  for (const a of aus.filter((x) => x.tipo !== 'vacaciones').slice(0, 10)) linea.push({ fecha: a.desde, ic: a.tipo === 'baja' ? '🤒' : '🙋', texto: `${a.tipo[0].toUpperCase()}${a.tipo.slice(1)}${a.hasta !== a.desde ? ` hasta el ${new Date(`${a.hasta}T12:00:00Z`).toLocaleDateString('es-ES')}` : ''}${a.justificante === 'pendiente' ? ' · falta justificante' : ''}` });
  for (const c of caps.filter((x) => x.validada_en)) linea.push({ fecha: dia(c.validada_en), ic: '🧠', texto: `Capacidad validada: ${c.nombre}` });
  linea.sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
  // lo que tiene pendiente
  const pend = [];
  const alta = dia(p?.alta) || dia(datos?.alta);
  if (verLaboral(u)) {
    if (!p?.contrato || !alta) pend.push({ ic: '📄', texto: 'Completar los datos laborales', sub: [!p?.contrato && 'tipo de contrato', !alta && 'fecha de alta'].filter(Boolean).join(' y '), tab: 'laboral' });
    const fc = dia(p?.fin_contrato);
    if (fc && fc <= masDias(hoy, 30)) pend.push({ ic: '📄', texto: fc < hoy ? 'Contrato vencido' : 'Fin de contrato', sub: `${new Date(`${fc}T12:00:00Z`).toLocaleDateString('es-ES')} · ¿renovar?`, tab: 'laboral' });
    const fp = dia(p?.fin_prueba);
    if (fp && fp >= hoy && fp <= masDias(hoy, 15)) pend.push({ ic: '🧪', texto: 'Fin del periodo de prueba', sub: new Date(`${fp}T12:00:00Z`).toLocaleDateString('es-ES'), tab: 'laboral' });
  }
  if (faltanDatos.length) pend.push({ ic: '🪪', texto: 'Faltan datos personales', sub: faltanDatos.join(', '), tab: 'datos' });
  if (docs) {
    const s = docs.resumen || {};
    if (s.caducado) pend.push({ ic: '⛔', texto: `${s.caducado} documento${s.caducado > 1 ? 's' : ''} caducado${s.caducado > 1 ? 's' : ''}`, sub: docs.lineas.filter((x) => x.situacion === 'caducado').map((x) => x.tipo).join(', '), tab: 'documentos' });
    if (s.por_vencer) pend.push({ ic: '⏳', texto: `${s.por_vencer} documento${s.por_vencer > 1 ? 's' : ''} por vencer`, sub: docs.lineas.filter((x) => x.situacion === 'por_vencer').map((x) => `${x.tipo} (${x.vence ? new Date(`${x.vence}T12:00:00Z`).toLocaleDateString('es-ES') : ''})`).join(', '), tab: 'documentos' });
    if (s.falta) pend.push({ ic: '📂', texto: `Faltan ${s.falta} documento${s.falta > 1 ? 's' : ''}`, sub: docs.lineas.filter((x) => x.situacion === 'falta').map((x) => x.tipo).slice(0, 5).join(', '), tab: 'documentos' });
  }
  if (vac.pend) pend.push({ ic: '🌴', texto: `Vacaciones por aprobar (${vac.pend} días)`, sub: 'En Vacaciones y festivos', tab: 'tiempo' });
  if (aus.some((a) => a.justificante === 'pendiente')) pend.push({ ic: '🙋', texto: 'Falta un justificante', sub: 'De una ausencia', tab: 'tiempo' });
  const lab = verLaboral(u);
  return {
    id: r.id, nombre: r.nombre, categoria: r.categoria, area: r.area, turno: r.turno || null, vinculo: r.vinculo, empresa: r.empresa, telefono: r.telefono, email: r.email, activo: r.activo,
    estado: !r.activo ? 'baja' : (p?.estado || 'activo'), puesto: p?.puesto || r.categoria, encargado: p?.encargado || null, alta,
    puede: { laboral: lab, editar: lab, datos: auth.tiene(u, 'documentos'), documentos: auth.tiene(u, 'documentos') },
    laboral: lab ? { contrato: p?.contrato || null, alta, fin_contrato: dia(p?.fin_contrato), fin_prueba: dia(p?.fin_prueba), categoria: p?.categoria || null, convenio: p?.convenio || null,
      jornada: p?.jornada || null, centro: p?.centro || null, puesto: p?.puesto || null, encargado_id: p?.encargado_id || null, notas: p?.notas || null, baja_fecha: dia(p?.baja_fecha), baja_motivo: p?.baja_motivo || null } : null,
    datos, docs, capacidades: caps.map((c) => ({ nombre: c.nombre, familia: c.familia, estado: c.estado })),
    tiempo: { vacaciones: { total: totalVac, usados: vac.usados, pendientes: vac.pend, quedan: totalVac - vac.usados }, ausencias: aus, extra: hx, horas_30: hm },
    pendientes: pend, linea: linea.slice(0, 60),
  };
}

function montar(app, asyncH) {
  setTimeout(() => { preparar().catch((e) => console.error('personal', e.message)); setInterval(() => avisoDiario().catch((e) => console.warn('personal: aviso', e.message)), 10 * 60 * 1000); }, 25 * 1000);
  const ver = (req, res, next) => (verAlgo(req.usuario) ? next() : res.status(403).json({ error: 'Solo RRHH, documentación o vacaciones' }));
  const editar = auth.permiso('rrhh', 'usuarios');

  app.get('/api/personal', ver, asyncH(async (req, res) => res.json({ personas: await lista(req.usuario), estados: ESTADOS, contratos: CONTRATOS, puede_editar: verLaboral(req.usuario) })));
  app.get('/api/personal/vencimientos', ver, asyncH(async (req, res) => {
    const d = Math.min(120, Math.max(1, Number(req.query.dias) || 30));
    let v = await vencimientos(d);
    if (!verLaboral(req.usuario)) v = v.filter((x) => x.tipo === 'documento' || x.tipo === 'aniversario');
    if (!auth.tiene(req.usuario, 'documentos')) v = v.filter((x) => x.tipo !== 'documento');
    res.json({ vencimientos: v });
  }));
  // quienes pueden ser encargados de alguien
  app.get('/api/personal/encargados', ver, asyncH(async (req, res) => {
    const { rows } = await query(`SELECT u.id, u.nombre FROM usuarios u WHERE u.activo AND ${auth.SQL_PERMISOS} && ARRAY['asignar_equipo','planificar']::text[] ORDER BY u.nombre`);
    res.json(rows);
  }));
  app.get('/api/personal/:id(\\d+)', ver, asyncH(async (req, res) => res.json(await expediente(req.usuario, Number(req.params.id)))));

  app.put('/api/personal/:id(\\d+)', editar, asyncH(async (req, res) => {
    await preparar();
    const id = Number(req.params.id); const b = req.body || {};
    const { rows: [r] } = await query(`SELECT id, nombre FROM recursos WHERE id = $1 AND tipo = 'operario'`, [id]);
    if (!r) throw fallo(404, 'Esa persona no existe');
    const { rows: [antes] } = await query('SELECT * FROM personal WHERE recurso_id = $1', [id]);
    const v = {};
    for (const k of CAMPOS) {
      if (!(k in b)) continue;
      if (['alta', 'fin_contrato', 'fin_prueba', 'baja_fecha'].includes(k)) { if (b[k] && !FECHA.test(b[k])) throw fallo(400, `Fecha no válida: ${k}`); v[k] = b[k] || null; }
      else if (k === 'estado') { if (!ESTADOS[b.estado]) throw fallo(400, 'Estado no válido'); v.estado = b.estado; }
      else if (k === 'encargado_id') v.encargado_id = Number(b.encargado_id) || null;
      else v[k] = txt(b[k], k === 'notas' ? 2000 : 120);
    }
    if (!Object.keys(v).length) throw fallo(400, 'Nada que cambiar');
    const ks = Object.keys(v);
    await query(`INSERT INTO personal (recurso_id, ${ks.join(', ')}, actualizado, actualizado_por) VALUES ($1, ${ks.map((_, i) => `$${i + 2}`).join(', ')}, now(), $${ks.length + 2})
      ON CONFLICT (recurso_id) DO UPDATE SET ${ks.map((k) => `${k} = EXCLUDED.${k}`).join(', ')}, actualizado = now(), actualizado_por = EXCLUDED.actualizado_por`, [id, ...ks.map((k) => v[k]), req.usuario.id]);
    // línea de tiempo: cambios que importan
    // incorporación o salida: arranca su lista (firmas, EPIs, entrevistas…)
    if (v.estado && ['incorporacion', 'salida'].includes(v.estado) && v.estado !== antes?.estado) await require('./rrhh').abrirProceso(id, v.estado, req.usuario.id).catch((e) => console.warn('rrhh: proceso', e.message));
    if (v.estado && v.estado !== (antes?.estado || 'activo')) await evento(id, v.estado === 'baja' ? 'baja' : v.estado === 'salida' ? 'salida' : 'estado', `Pasa a «${ESTADOS[v.estado]}»${v.baja_motivo ? `: ${v.baja_motivo}` : ''}`, req.usuario.id);
    if ('contrato' in v && v.contrato && v.contrato !== antes?.contrato) await evento(id, 'contrato', `Contrato: ${v.contrato}`, req.usuario.id);
    if ('fin_contrato' in v && v.fin_contrato !== dia(antes?.fin_contrato)) await evento(id, 'contrato', v.fin_contrato ? `Fin de contrato el ${new Date(`${v.fin_contrato}T12:00:00Z`).toLocaleDateString('es-ES')}` : 'Sin fecha de fin de contrato', req.usuario.id);
    if ('alta' in v && v.alta && !antes?.alta) await evento(id, 'alta', 'Alta en la empresa', req.usuario.id, v.alta);
    res.json(await expediente(req.usuario, id));
  }));

  app.post('/api/personal/:id(\\d+)/nota', editar, asyncH(async (req, res) => {
    await preparar();
    const t = txt(req.body?.texto, 1000); if (!t) throw fallo(400, 'Escribe la nota');
    const f = FECHA.test(req.body?.fecha || '') ? req.body.fecha : null;
    await evento(Number(req.params.id), 'nota', t, req.usuario.id, f);
    res.json(await expediente(req.usuario, Number(req.params.id)));
  }));
}

module.exports = { montar, vencimientos, preparar };
