/* 📂 Documentación: documentos con fecha colgados de alguien (empresa, operarios, máquinas, subcontratas; obras y
   proyectos después) y la pregunta de siempre: ¿qué falta y qué vence?
   · Tipos de documento: a qué se cuelgan, si caducan y cuánto duran, si son obligatorios, si son sensibles (salud) y si
     el cuadrante los mira al asignar a alguien. Vienen sembrados con lo habitual en el metal y la construcción y se editan.
   · Cada documento: su archivo, sus fechas, su número y quién lo subió. El nuevo del mismo tipo sustituye al anterior,
     que se guarda (salvo los tipos «varios a la vez»: cursos, entregas de EPIs…).
   · La IA lee lo que se sube (tipo, titular, fechas, número) y lo deja «por revisar».
   · Avisos: uno al día con lo que caduca o ha caducado; en el cuadrante, un aviso si se asigna a alguien con un
     documento obligatorio caducado ese día. Los archivos solo los ve quien tiene el permiso, y los sensibles, quien
     tiene el de datos sensibles. */
const { query, tx } = require('./db');
const auth = require('./auth');

const fallo = (status, msg) => Object.assign(new Error(msg), { status });
const AMBITOS = { empresa: 'Empresa', operario: 'Operarios', maquina: 'Máquinas y vehículos', subcontrata: 'Subcontratas', obra: 'Obras' };
const texto = (v, n = 500) => (v == null ? null : String(v).trim().slice(0, n) || null);
const fechaOk = (v) => (v && /^\d{4}-\d{2}-\d{2}$/.test(String(v).slice(0, 10)) ? String(v).slice(0, 10) : null);
const hoyMadrid = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
const sumarMeses = (f, m) => { const d = new Date(`${f}T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + m); return d.toISOString().slice(0, 10); };
const sumarDias = (f, n) => { const d = new Date(`${f}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

/* Tipos de partida. meses: validez desde la emisión (null = la fecha de vencimiento sale del propio documento o no
   caduca). Son valores habituales para empezar: cada empresa los ajusta en «Tipos». */
const SEMILLA = [
  // clave, ámbito, nombre, caduca, meses, aviso, obligatorio, sensible, varios, cuadrante, ayuda
  ['emp_escrituras', 'empresa', 'Escrituras y poderes', false, null, 30, true, false, false, false, 'Constitución, modificaciones y poderes del representante'],
  ['emp_cif', 'empresa', 'Tarjeta de identificación fiscal (CIF)', false, null, 30, true, false, false, false, null],
  ['emp_rea', 'empresa', 'Inscripción en el REA', true, 36, 60, true, false, false, false, 'Registro de Empresas Acreditadas (construcción). Se renueva cada 3 años en la sede de la autoridad laboral con certificado digital'],
  ['emp_rc', 'empresa', 'Seguro de responsabilidad civil (póliza)', true, 12, 30, true, false, false, false, 'Póliza con su suma asegurada'],
  ['emp_rc_recibo', 'empresa', 'Recibo del seguro de responsabilidad civil', true, 12, 30, true, false, false, false, 'Justificante de pago del periodo en curso'],
  ['emp_aeat', 'empresa', 'Certificado AEAT de contratistas y subcontratistas', true, 12, 30, true, false, false, false, 'Sede de la Agencia Tributaria, con certificado digital (modelo 01C)'],
  ['emp_tgss', 'empresa', 'Certificado de estar al corriente con la Seguridad Social', true, 1, 7, true, false, false, false, 'Las plataformas CAE suelen pedirlo del último mes'],
  ['emp_prevencion', 'empresa', 'Modalidad preventiva (contrato con el servicio de prevención)', true, 12, 30, true, false, false, false, null],
  ['emp_plan_prl', 'empresa', 'Plan de prevención y evaluación de riesgos', false, null, 30, true, false, false, false, null],
  ['emp_en1090', 'empresa', 'Certificado EN 1090 (control de producción en fábrica)', true, 12, 60, false, false, false, false, 'Con su clase de ejecución; tiene seguimiento anual'],
  ['emp_iso', 'empresa', 'Certificado ISO', true, 36, 60, false, false, true, false, 'ISO 9001, 14001…'],
  ['emp_clasificacion', 'empresa', 'Clasificación empresarial', false, null, 60, false, false, false, false, 'Grupos, subgrupos y categorías'],
  ['op_dni', 'operario', 'DNI / NIE', true, null, 60, true, false, false, false, 'La caducidad sale del propio documento'],
  ['op_alta_ss', 'operario', 'Alta en la Seguridad Social', false, null, 30, true, false, false, false, null],
  ['op_medico', 'operario', 'Reconocimiento médico (aptitud)', true, 12, 30, true, true, false, true, 'Solo el certificado de aptitud («apto»), nunca el informe médico'],
  ['op_prl', 'operario', 'Formación en prevención (PRL)', false, null, 30, true, false, true, true, 'Cursos del convenio del metal o de la construcción, con sus horas'],
  ['op_tpc', 'operario', 'Tarjeta profesional (TPC / metal)', true, 60, 60, false, false, false, false, null],
  ['op_riesgos', 'operario', 'Información de riesgos del puesto (firmada)', false, null, 30, true, false, false, false, null],
  ['op_epis', 'operario', 'Entrega de EPIs (firmada)', false, null, 30, true, false, true, false, null],
  ['op_carretilla', 'operario', 'Carnet de carretilla elevadora', true, 60, 60, false, false, false, false, null],
  ['op_pemp', 'operario', 'Carnet de plataforma elevadora (PEMP)', true, 60, 60, false, false, false, false, null],
  ['op_puente_grua', 'operario', 'Formación de puente grúa', true, 60, 60, false, false, false, false, null],
  ['op_soldador', 'operario', 'Homologación de soldador', true, 24, 60, false, false, true, false, 'EN ISO 9606 (con sus confirmaciones cada 6 meses)'],
  ['op_conducir', 'operario', 'Carnet de conducir', true, null, 60, false, false, false, false, 'La caducidad sale del propio carnet'],
  ['op_recurso_prev', 'operario', 'Recurso preventivo (curso 60 h)', false, null, 30, false, false, false, false, null],
  ['maq_itv', 'maquina', 'ITV', true, null, 30, false, false, false, false, 'La fecha de la próxima inspección sale de la tarjeta'],
  ['maq_seguro', 'maquina', 'Seguro', true, 12, 30, false, false, false, false, null],
  ['maq_ce', 'maquina', 'Marcado CE / declaración de conformidad', false, null, 30, false, false, false, false, null],
  ['maq_revision', 'maquina', 'Revisión periódica', true, 12, 30, false, false, true, false, null],
  ['sub_rea', 'subcontrata', 'Inscripción en el REA', true, 36, 60, true, false, false, false, null],
  ['sub_rc', 'subcontrata', 'Seguro de responsabilidad civil y recibo', true, 12, 30, true, false, false, false, null],
  ['sub_aeat', 'subcontrata', 'Certificado AEAT de contratistas y subcontratistas', true, 12, 30, true, false, false, false, null],
  ['sub_tgss', 'subcontrata', 'Certificado de estar al corriente con la Seguridad Social', true, 1, 7, true, false, false, false, null],
  ['sub_rnt', 'subcontrata', 'Relación nominal de trabajadores (RNT)', true, 1, 7, false, false, false, false, null],
  ['sub_prevencion', 'subcontrata', 'Modalidad preventiva', true, 12, 30, true, false, false, false, null],
  ['sub_contrato', 'subcontrata', 'Contrato de subcontratación', false, null, 30, false, false, true, false, null],
  ['obra_apertura', 'obra', 'Comunicación de apertura del centro de trabajo', false, null, 30, true, false, false, false, 'Antes de empezar en obra (la presenta el contratista en la sede de la autoridad laboral). Se expone en la obra'],
  ['obra_pss', 'obra', 'Plan de seguridad y salud (o evaluación de riesgos de los trabajos)', false, null, 30, true, false, false, false, 'En obras con proyecto, el plan con su acta de aprobación; sin proyecto, la evaluación de riesgos'],
  ['obra_pss_acta', 'obra', 'Acta de aprobación del plan de seguridad', false, null, 30, false, false, false, false, null],
  ['obra_recurso_prev', 'obra', 'Nombramiento del recurso preventivo', false, null, 30, true, false, true, false, null],
  ['obra_encargado', 'obra', 'Nombramiento del encargado / jefe de obra', false, null, 30, false, false, false, false, null],
  ['obra_libro_sub', 'obra', 'Libro de subcontratación', false, null, 30, false, false, false, false, 'Habilitado por la autoridad laboral; lo lleva el contratista'],
  ['obra_acta_replanteo', 'obra', 'Acta de replanteo', false, null, 30, false, false, false, false, null],
  ['obra_acta_recepcion', 'obra', 'Acta de recepción', false, null, 30, false, false, false, false, null],
  ['obra_aval', 'obra', 'Aval o garantía', true, null, 60, false, false, true, false, 'Vence = fecha en que se puede pedir su devolución'],
  ['obra_seguro', 'obra', 'Seguro de la obra', true, null, 30, false, false, false, false, null],
  ['obra_licencia', 'obra', 'Licencia o permiso municipal', true, null, 30, false, false, true, false, null],
  ['obra_buena_ejecucion', 'obra', 'Certificado de buena ejecución', false, null, 30, false, false, false, false, 'Se pide al terminar: sirve para licitar (solvencia técnica)'],
];

let listo = null;
function preparar() {
  if (!listo) listo = (async () => {
    await query(`CREATE TABLE IF NOT EXISTS doc_tipos (id SERIAL PRIMARY KEY, clave TEXT UNIQUE, ambito TEXT NOT NULL, nombre TEXT NOT NULL,
      caduca BOOLEAN NOT NULL DEFAULT TRUE, meses INT, aviso_dias INT NOT NULL DEFAULT 30, obligatorio BOOLEAN NOT NULL DEFAULT FALSE,
      sensible BOOLEAN NOT NULL DEFAULT FALSE, varios BOOLEAN NOT NULL DEFAULT FALSE, cuadrante BOOLEAN NOT NULL DEFAULT FALSE,
      ayuda TEXT, activo BOOLEAN NOT NULL DEFAULT TRUE, orden INT NOT NULL DEFAULT 0, creado TIMESTAMPTZ NOT NULL DEFAULT now())`);
    await query(`CREATE TABLE IF NOT EXISTS documentos (id SERIAL PRIMARY KEY, tipo_id INT REFERENCES doc_tipos(id) ON DELETE SET NULL,
      ambito TEXT NOT NULL, ref_id INT NOT NULL DEFAULT 0, titulo TEXT, numero TEXT, emitido DATE, vence DATE,
      archivo_id INT REFERENCES archivos(id) ON DELETE SET NULL, estado TEXT NOT NULL DEFAULT 'vigente' CHECK (estado IN ('vigente', 'sustituido', 'anulado')),
      revisado BOOLEAN NOT NULL DEFAULT TRUE, ia_estado TEXT, ia_datos JSONB, ia_error TEXT, notas TEXT,
      creado_por INT REFERENCES usuarios(id) ON DELETE SET NULL, creado TIMESTAMPTZ NOT NULL DEFAULT now(), actualizado TIMESTAMPTZ NOT NULL DEFAULT now())`);
    await query('CREATE INDEX IF NOT EXISTS ix_documentos_dueno ON documentos (ambito, ref_id, estado)');
    // lo que pide cada obra (tipos de empresa, operario, máquina y subcontrata) y quién más va, además de los del cuadrante
    await query(`CREATE TABLE IF NOT EXISTS obra_doc_config (obra_id INT PRIMARY KEY REFERENCES obras(id) ON DELETE CASCADE, tipo_ids INT[], recurso_ids INT[] NOT NULL DEFAULT '{}',
      quitados INT[] NOT NULL DEFAULT '{}', notas TEXT, actualizado TIMESTAMPTZ NOT NULL DEFAULT now())`);
    await query('CREATE INDEX IF NOT EXISTS ix_documentos_vence ON documentos (vence) WHERE estado = \'vigente\'');
    for (const [i, [clave, ambito, nombre, caduca, meses, aviso, obl, sens, varios, cuad, ayuda]] of SEMILLA.entries()) {
      await query(`INSERT INTO doc_tipos (clave, ambito, nombre, caduca, meses, aviso_dias, obligatorio, sensible, varios, cuadrante, ayuda, orden)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT (clave) DO NOTHING`, [clave, ambito, nombre, caduca, meses, aviso, obl, sens, varios, cuad, ayuda, i]);
    }
    // permisos nuevos: «documentos» (Dirección, RRHH y administrador) y «documentos_sensibles» (RRHH y administrador)
    const { rows: [m] } = await query(`SELECT 1 FROM ajustes WHERE clave = 'migr_permiso_documentos'`);
    if (!m) {
      await query(`UPDATE roles SET permisos = array_append(permisos, 'documentos') WHERE clave IN ('admin', 'direccion', 'rrhh') AND NOT ('documentos' = ANY(permisos))`);
      await query(`UPDATE roles SET permisos = array_append(permisos, 'documentos_sensibles') WHERE clave IN ('admin', 'rrhh') AND NOT ('documentos_sensibles' = ANY(permisos))`);
      await query(`INSERT INTO ajustes (clave, valor) VALUES ('migr_permiso_documentos', 'true') ON CONFLICT (clave) DO NOTHING`);
    }
  })().catch((e) => { listo = null; throw e; });
  return listo;
}

// estado de un documento vigente a una fecha: caducado / por_vencer / vigente / sin_fecha (caduca y no sabemos cuándo)
function estadoDe(d, t, hoy = hoyMadrid()) {
  if (!t?.caduca) return 'vigente';
  if (!d.vence) return 'sin_fecha';
  const v = String(d.vence).slice(0, 10);
  if (v < hoy) return 'caducado';
  if (v <= sumarDias(hoy, t.aviso_dias ?? 30)) return 'por_vencer';
  return 'vigente';
}
const fmtFecha = (d) => (d ? (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10)) : null);

// dueños de un ámbito: la empresa (uno) o los recursos activos de ese tipo
async function duenos(ambito, id = null) {
  if (ambito === 'empresa') {
    const emp = (await require('./compras').ajustes().catch(() => ({}))).empresa || {};
    return [{ id: 0, nombre: emp.nombre || 'La empresa' }];
  }
  if (ambito === 'obra') {
    // obras con proyecto activo o con documentación; «primer_dia» = el próximo día con trabajo en la obra
    const { rows } = await query(`SELECT o.id, o.nombre, o.localidad AS categoria, o.constructora AS empresa,
        (SELECT min(t.fecha)::text FROM tramos t JOIN lineas l ON l.id = t.linea_id WHERE l.obra_id = o.id AND l.tipo = 'obra' AND t.fecha >= current_date) AS primer_dia,
        EXISTS (SELECT 1 FROM tramos t JOIN lineas l ON l.id = t.linea_id WHERE l.obra_id = o.id AND l.tipo = 'obra' AND t.fecha BETWEEN current_date - 60 AND current_date + 45) AS trabajo
      FROM obras o WHERE ${id != null ? 'o.id = $1' : `o.activo AND (EXISTS (SELECT 1 FROM proyectos p WHERE p.obra_id = o.id AND p.estado = 'activo')
        OR EXISTS (SELECT 1 FROM documentos d WHERE d.ambito = 'obra' AND d.ref_id = o.id AND d.estado = 'vigente'))`} ORDER BY o.nombre`, id != null ? [id] : []);
    return rows;
  }
  if (!['operario', 'maquina', 'subcontrata'].includes(ambito)) throw fallo(400, 'Ámbito no válido');
  const { rows } = await query(`SELECT id, nombre, categoria, empresa, vinculo FROM recursos WHERE tipo = $1 AND activo ${id != null ? 'AND id = $2' : ''} ORDER BY nombre`,
    id != null ? [ambito, id] : [ambito]);
  return rows;
}

async function tipos(ambito = null, { todos = false } = {}) {
  await preparar();
  const { rows } = await query(`SELECT * FROM doc_tipos WHERE ($1::text IS NULL OR ambito = $1) ${todos ? '' : 'AND activo'} ORDER BY ambito, orden, nombre`, [ambito]);
  return rows;
}

/* Situación de los dueños de un ámbito: por cada uno, sus documentos vigentes y lo que falta o vence.
   Si se pasa «id», solo ese. Lo sensible sale sin archivo para quien no tiene el permiso. */
async function situacion(ambito, { id = null, usuario = null } = {}) {
  await preparar();
  const ts = await tipos(ambito);
  const ds = await duenos(ambito, id);
  const verSens = !usuario || auth.tiene(usuario, 'documentos_sensibles');
  const { rows: docs } = await query(`SELECT d.*, a.nombre AS archivo_nombre, a.tipo AS archivo_tipo, u.nombre AS subido_por
      FROM documentos d LEFT JOIN archivos a ON a.id = d.archivo_id LEFT JOIN usuarios u ON u.id = d.creado_por
     WHERE d.ambito = $1 AND d.estado <> 'anulado' AND ($2::int IS NULL OR d.ref_id = $2) ORDER BY d.emitido DESC NULLS LAST, d.id DESC`, [ambito, id]);
  const hoy = hoyMadrid();
  const tipoDe = new Map(ts.map((t) => [t.id, t]));
  return ds.map((dueno) => {
    const mios = docs.filter((d) => d.ref_id === dueno.id);
    const usado = mios.length > 0;
    const lineas = ts.map((t) => {
      const vig = mios.filter((d) => d.tipo_id === t.id && d.estado === 'vigente').map((d) => ({ ...limpiar(d, t, verSens), situacion: estadoDe(d, t, hoy) }));
      const hist = mios.filter((d) => d.tipo_id === t.id && d.estado === 'sustituido').map((d) => limpiar(d, t, verSens));
      const peor = vig.length ? (['caducado', 'sin_fecha', 'por_vencer', 'vigente'].find((s) => vig.some((v) => v.situacion === s)) || 'vigente') : (t.obligatorio ? 'falta' : 'no_hay');
      return { tipo: t, documentos: vig, historial: hist, situacion: peor };
    });
    const sinTipo = mios.filter((d) => !tipoDe.has(d.tipo_id) && d.estado === 'vigente').map((d) => limpiar(d, null, verSens));
    const cuenta = (s) => lineas.filter((l) => l.situacion === s).length;
    return { ...dueno, usado, lineas, sin_tipo: sinTipo,
      resumen: { caducado: cuenta('caducado'), por_vencer: cuenta('por_vencer'), falta: cuenta('falta'), sin_fecha: cuenta('sin_fecha'),
        revisar: mios.filter((d) => d.estado === 'vigente' && !d.revisado).length, vigente: cuenta('vigente') } };
  });
}
function limpiar(d, t, verSens) {
  const oculto = t?.sensible && !verSens;
  return { id: d.id, tipo_id: d.tipo_id, titulo: d.titulo, numero: oculto ? null : d.numero, emitido: fmtFecha(d.emitido), vence: fmtFecha(d.vence),
    archivo_id: oculto ? null : d.archivo_id, archivo_nombre: oculto ? null : d.archivo_nombre, archivo_tipo: d.archivo_tipo, oculto,
    revisado: d.revisado, ia_estado: d.ia_estado, ia_error: d.ia_error, ia_propuesta: d.revisado ? null : d.ia_datos, notas: oculto ? null : d.notas,
    subido_por: d.subido_por, creado: d.creado, estado: d.estado };
}

/* Panel «qué falta / qué vence» de todos los ámbitos. Lo que falta solo cuenta en los dueños que ya tienen algún
   documento (la documentación de esa persona está en uso), salvo la empresa, que siempre cuenta. */
async function panel(usuario) {
  const out = []; const totales = { caducado: 0, por_vencer: 0, falta: 0, sin_fecha: 0, revisar: 0 };
  for (const amb of Object.keys(AMBITOS)) {
    for (const d of await situacion(amb, { usuario })) {
      const cuenta = amb === 'empresa' || d.usado || (amb === 'obra' && d.trabajo);
      for (const l of d.lineas) {
        if (['caducado', 'por_vencer', 'sin_fecha'].includes(l.situacion) || (l.situacion === 'falta' && cuenta)) {
          const doc = l.documentos.find((x) => x.situacion === l.situacion) || null;
          out.push({ ambito: amb, ref_id: d.id, dueno: d.nombre, tipo_id: l.tipo.id, tipo: l.tipo.nombre, situacion: l.situacion, vence: doc?.vence || (l.situacion === 'falta' && amb === 'obra' && l.tipo.clave === 'obra_apertura' ? d.primer_dia : null) || null,
            antes_de: l.situacion === 'falta' && amb === 'obra' && l.tipo.clave === 'obra_apertura' ? d.primer_dia || null : undefined, documento_id: doc?.id || null, ayuda: l.tipo.ayuda });
          totales[l.situacion]++;
        }
      }
      totales.revisar += d.resumen.revisar;
    }
  }
  const orden = { caducado: 0, falta: 1, sin_fecha: 2, por_vencer: 3 };
  out.sort((a, b) => orden[a.situacion] - orden[b.situacion] || String(a.vence || '9999').localeCompare(String(b.vence || '9999')) || a.dueno.localeCompare(b.dueno));
  return { totales, items: out };
}

/* Cuadrante: problemas de documentación de unos operarios en unas fechas. Solo los tipos marcados «cuadrante»:
   caducado ese día → aviso; falta (y la persona ya tiene documentación en uso) → aviso leve. */
async function problemasCuadrante(recursoIds, extraTipos = []) {
  if (!recursoIds.length) return new Map();
  await preparar();
  const { rows: base } = await query(`SELECT * FROM doc_tipos WHERE activo AND cuadrante AND ambito = 'operario'`);
  const ts = [...base, ...extraTipos.filter((t) => !base.some((b) => b.id === t.id))];
  if (!ts.length) return new Map();
  const { rows: docs } = await query(`SELECT ref_id, tipo_id, vence, estado FROM documentos WHERE ambito = 'operario' AND ref_id = ANY($1) AND estado <> 'anulado'`, [recursoIds]);
  const m = new Map();
  for (const id of recursoIds) {
    const mios = docs.filter((d) => d.ref_id === id);
    if (!mios.length) continue;
    m.set(id, ts.map((t) => {
      const vig = mios.filter((d) => d.tipo_id === t.id && d.estado === 'vigente');
      if (!vig.length) return { tipo: t.nombre, tipo_id: t.id, falta: true };
      if (!t.caduca) return null;
      const vences = vig.map((d) => fmtFecha(d.vence)).filter(Boolean);
      return vences.length ? { tipo: t.nombre, tipo_id: t.id, vence: vences.sort().pop() } : null;
    }).filter(Boolean));
  }
  return m;
}

/* Lo que pide una obra y en qué estado está cada uno de los que van:
   · requeridos: los tipos elegidos para esta obra o, si no se ha tocado, los obligatorios.
   · personas: operarios, máquinas y subcontratas asignados en el cuadrante a la obra (de 60 días atrás a 45 adelante)
     más los añadidos a mano, menos los quitados. */
async function requisitosObra(obraId, usuario = null) {
  await preparar();
  const [o] = await duenos('obra', obraId); if (!o) throw fallo(404, 'No encontrada');
  const { rows: [cfg] } = await query('SELECT * FROM obra_doc_config WHERE obra_id = $1', [obraId]);
  const todos = await tipos();
  const pedibles = todos.filter((t) => ['empresa', 'operario', 'maquina', 'subcontrata'].includes(t.ambito));
  const requeridos = cfg?.tipo_ids ? pedibles.filter((t) => cfg.tipo_ids.includes(t.id)) : pedibles.filter((t) => t.obligatorio);
  const ids = new Set(requeridos.map((t) => t.id));
  const { rows: delCuadrante } = await query(`SELECT r.id, r.nombre, r.tipo, r.categoria, count(DISTINCT t.fecha)::int AS dias, min(t.fecha)::text AS desde, max(t.fecha)::text AS hasta
      FROM tramos t JOIN lineas l ON l.id = t.linea_id JOIN tramo_asignaciones x ON x.tramo_id = t.id JOIN recursos r ON r.id = x.recurso_id
     WHERE l.obra_id = $1 AND l.tipo = 'obra' AND t.fecha BETWEEN current_date - 60 AND current_date + 45 AND r.tipo IN ('operario', 'maquina', 'subcontrata')
     GROUP BY r.id ORDER BY r.tipo, r.nombre`, [obraId]);
  const extra = (cfg?.recurso_ids || []).filter((id) => !delCuadrante.some((r) => r.id === id));
  const { rows: aMano } = extra.length ? await query(`SELECT id, nombre, tipo, categoria FROM recursos WHERE id = ANY($1) AND tipo IN ('operario', 'maquina', 'subcontrata')`, [extra]) : { rows: [] };
  const quitados = new Set(cfg?.quitados || []);
  const lista = [...delCuadrante.map((r) => ({ ...r, origen: 'cuadrante' })), ...aMano.map((r) => ({ ...r, origen: 'a mano' }))].filter((r) => !quitados.has(r.id) || r.origen === 'a mano');
  const personas = [];
  for (const p of lista) {
    const [s] = await situacion(p.tipo, { id: p.id, usuario });
    const lineas = (s?.lineas || []).filter((l) => ids.has(l.tipo.id));
    const mal = lineas.filter((l) => ['caducado', 'falta', 'sin_fecha'].includes(l.situacion));
    const pronto = lineas.filter((l) => l.situacion === 'por_vencer');
    personas.push({ ...p, lineas, estado: mal.length ? 'mal' : pronto.length ? 'pronto' : 'ok',
      resumen: [mal.length ? `${mal.map((l) => `${l.tipo.nombre.toLowerCase()} (${l.situacion === 'falta' ? 'falta' : l.situacion === 'caducado' ? 'caducado' : 'sin fecha'})`).join(', ')}` : '',
        pronto.length ? `vence pronto: ${pronto.map((l) => l.tipo.nombre.toLowerCase()).join(', ')}` : ''].filter(Boolean).join(' · ') });
  }
  const [emp] = await situacion('empresa', { usuario });
  const empresa = { ...emp, lineas: emp.lineas.filter((l) => ids.has(l.tipo.id)) };
  const [ob] = await situacion('obra', { id: obraId, usuario });
  return { obra: { ...o, ...ob }, por_defecto: !cfg?.tipo_ids, requeridos: requeridos.map((t) => t.id), pedibles, empresa, personas, quitados: [...quitados], notas: cfg?.notas || null };
}
// 📦 el paquete de documentación de una obra: lo vigente que pide, por carpetas, y las relaciones de personal y maquinaria
async function paqueteObra(obraId, usuario) {
  const r = await requisitosObra(obraId, usuario);
  const JSZip = require('jszip'); const zip = new JSZip();
  const leer = require('./archivos').leer;
  const limpio = (t) => String(t || '').replace(/[\\/:*?"<>|]/g, '-').replace(/\s+/g, ' ').trim().slice(0, 90);
  const ext = (tipo) => (tipo === 'application/pdf' ? 'pdf' : tipo === 'image/png' ? 'png' : tipo === 'image/webp' ? 'webp' : 'jpg');
  const meter = async (carpeta, l) => {
    for (const [i, d] of l.documentos.entries()) {
      if (!d.archivo_id || d.oculto) continue;
      const a = await leer(d.archivo_id); if (!a) continue;
      zip.file(`${carpeta}/${limpio(l.tipo.nombre)}${l.documentos.length > 1 ? ` ${i + 1}` : ''}.${ext(a.tipo)}`, a.datos);
    }
  };
  for (const l of r.empresa.lineas) await meter('1 Empresa', l);
  for (const l of r.obra.lineas) await meter('2 Obra', l);
  const carpetas = { operario: '3 Trabajadores', maquina: '4 Maquinaria', subcontrata: '5 Subcontratas' };
  for (const p of r.personas) for (const l of p.lineas) await meter(`${carpetas[p.tipo]}/${limpio(p.nombre)}`, l);
  const rr = require('./rrhh-formularios'); await rr.preparar();
  const ops = r.personas.filter((p) => p.tipo === 'operario');
  const { rows: datos } = ops.length ? await query('SELECT * FROM operario_datos WHERE recurso_id = ANY($1)', [ops.map((p) => p.id)]) : { rows: [] };
  const csv = (filas) => `\ufeff${filas.map((f) => f.map((x) => `"${String(x ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n')}`;
  zip.file('Relación de trabajadores.csv', csv([['Nombre', 'Apellidos', 'DNI/NIE', 'NSS', 'Puesto', 'Documentación'],
    ...ops.map((p) => { const d = datos.find((x) => x.recurso_id === p.id) || {}; return [d.nombre || p.nombre, d.apellidos || '', d.dni || '', d.nss || '', d.puesto || p.categoria || '', p.estado === 'ok' ? 'completa' : p.resumen]; })]));
  const maqs = r.personas.filter((p) => p.tipo === 'maquina');
  if (maqs.length) zip.file('Relación de maquinaria.csv', csv([['Máquina / vehículo', 'Documentación'], ...maqs.map((p) => [p.nombre, p.estado === 'ok' ? 'completa' : p.resumen])]));
  const datosZip = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  return { nombre: `Documentación ${limpio(r.obra.nombre)}.zip`, tipo: 'application/zip', datos: datosZip };
}
// para el cuadrante: los tipos de operario que pide cada obra (las que no se han tocado: los obligatorios)
async function requisitosOperarioPorObra(obraIds) {
  if (!obraIds.length) return new Map();
  await preparar();
  const { rows: cfgs } = await query('SELECT obra_id, tipo_ids FROM obra_doc_config WHERE obra_id = ANY($1)', [obraIds]);
  const ts = await tipos('operario');
  const m = new Map();
  for (const id of obraIds) {
    const c = cfgs.find((x) => x.obra_id === id);
    m.set(id, ts.filter((t) => (c?.tipo_ids ? c.tipo_ids.includes(t.id) : t.obligatorio)));
  }
  return m;
}

/* ---------- La IA lee lo subido ---------- */
const SIS_LEER = (ts, dueno) => `Eres el lector de DOCUMENTACIÓN de una empresa de herrería y estructuras metálicas (HAM Menorca).
Te paso un documento (PDF o foto) que se ha subido ${dueno ? `a la ficha de «${dueno}»` : 'a la documentación de la empresa'}.
Devuelve SOLO un JSON:
{ "tipo_clave": "clave de la lista de tipos que mejor encaja, o null si no es ninguno",
  "titulo": "descripción corta (p. ej. «Curso PRL oficios metal 20 h», «Póliza RC Mapfre 2026»)",
  "titular": "a nombre de quién está (persona o empresa)",
  "numero": "número de documento, póliza, certificado o carnet, si lo hay",
  "emitido": "AAAA-MM-DD fecha de emisión o realización, o null",
  "vence": "AAAA-MM-DD fecha de caducidad o validez hasta, SOLO si la pone el documento; si no, null",
  "dudas": "lo que no está claro (otro titular, ilegible, falta una página…) o null",
  "persona": SOLO si es un DNI, NIE, pasaporte o carnet de conducir de una persona: { "dni": "", "nombre": "", "apellidos": "", "nacimiento": "AAAA-MM-DD", "sexo": "", "nacionalidad": "", "lugar_nacimiento": "", "domicilio": "", "cp": "", "localidad": "", "provincia": "", "carnet_conducir": "clases" } con lo que se lea (lo que no, fuera); si no, null }
Reglas: no inventes fechas. Si el titular no coincide con la ficha, dilo en dudas. De un reconocimiento médico solo
interesa si es APTO y sus fechas: no copies diagnósticos ni datos de salud.
Tipos posibles: ${JSON.stringify(ts.map((t) => ({ clave: t.clave, nombre: t.nombre, ayuda: t.ayuda || undefined })))}`;

async function leerConIA(docId) {
  const { rows: [d] } = await query('SELECT * FROM documentos WHERE id = $1', [docId]);
  if (!d?.archivo_id) return;
  const cfg = await require('./ia-proveedores').activo().catch(() => null);
  const aj = await require('./ia').ajustesIA().catch(() => ({}));
  if (!aj.activo || !cfg?.modelo) {
    await query(`UPDATE documentos SET ia_estado = 'error', ia_error = $2 WHERE id = $1`, [docId, !aj.activo ? 'La IA está apagada: rellena las fechas a mano' : 'Falta configurar el proveedor de IA']);
    return;
  }
  const a = await require('./archivos').leer(d.archivo_id);
  if (!a || !/^image\/(jpeg|png|webp)$|^application\/pdf$/.test(a.tipo)) {
    await query(`UPDATE documentos SET ia_estado = 'error', ia_error = 'La IA solo lee PDF y fotos' WHERE id = $1`, [docId]);
    return;
  }
  const ts = await tipos(d.ambito);
  const dueno = d.ambito === 'empresa' ? null : (await duenos(d.ambito, d.ref_id))[0]?.nombre;
  const t0 = Date.now(); let datos = null; let error = null;
  try {
    const r = await require('./correo-ia').llamarIA({ ...cfg }, SIS_LEER(ts, dueno), `Lee este documento. Hoy es ${hoyMadrid()}.`, [{ tipo: a.tipo, nombre: a.nombre || 'documento', datos: a.datos }], { maxTokens: 2000, ms: 90000 });
    datos = r.datos || {};
  } catch (e) { error = e.message; }
  query(`INSERT INTO ia_registro (usuario_id, canal, herramienta, riesgo, args, ok, error, ms, resumen) VALUES ($1, 'app', 'leer_documento', 'borrador', $2, $3, $4, $5, $6)`,
    [d.creado_por, JSON.stringify({ documento: d.id }), !error, error, Date.now() - t0, datos ? `${datos.tipo_clave || '?'} · ${datos.titulo || ''}`.slice(0, 200) : null]).catch(() => {});
  if (error) { await query(`UPDATE documentos SET ia_estado = 'error', ia_error = $2 WHERE id = $1`, [docId, error.slice(0, 300)]); return; }
  // rellena lo que quien lo subió dejó vacío; el resto queda como propuesta
  const tipo = ts.find((t) => t.clave === datos.tipo_clave) || null;
  const emitido = fechaOk(datos.emitido); let vence = fechaOk(datos.vence);
  const tFinal = d.tipo_id ? ts.find((t) => t.id === d.tipo_id) : tipo;
  if (!vence && tFinal?.caduca && tFinal.meses && (d.emitido || emitido)) vence = sumarMeses(fmtFecha(d.emitido) || emitido, tFinal.meses);
  await tx(async (c) => {
    await c.query(`UPDATE documentos SET ia_estado = 'leido', ia_error = NULL, ia_datos = $2, revisado = FALSE,
        tipo_id = COALESCE(tipo_id, $3), titulo = COALESCE(titulo, $4), numero = COALESCE(numero, $5),
        emitido = COALESCE(emitido, $6), vence = COALESCE(vence, $7), actualizado = now() WHERE id = $1`,
    [docId, JSON.stringify(datos), tipo?.id || null, texto(datos.titulo, 200), texto(datos.numero, 80), emitido, vence]);
    const { rows: [n] } = await c.query('SELECT * FROM documentos WHERE id = $1', [docId]);
    await sustituir(c, n);
  });
  // del DNI o el carnet, los datos personales que falten en la ficha (los usa el agente RRHH en los formularios)
  if (d.ambito === 'operario' && datos.persona && typeof datos.persona === 'object') {
    try {
      const rr = require('./rrhh-formularios'); await rr.preparar();
      const ks = Object.keys(datos.persona).filter((k) => rr.DATOS[k] && datos.persona[k]);
      const vals = ks.map((k) => (rr.FECHAS.includes(k) ? fechaOk(datos.persona[k]) : texto(datos.persona[k], 200)));
      if (ks.length) {
        await query(`INSERT INTO operario_datos (recurso_id) VALUES ($1) ON CONFLICT DO NOTHING`, [d.ref_id]);
        await query(`UPDATE operario_datos SET ${ks.map((k, i) => `${k} = COALESCE(${k}, $${i + 2})`).join(', ')}, actualizado = now() WHERE recurso_id = $1`, [d.ref_id, ...vals]);
      }
    } catch (e) { console.warn('documentos: datos personales', e.message); }
  }
}

// el documento nuevo de un tipo «uno a la vez» deja el anterior como sustituido
async function sustituir(c, d) {
  if (!d?.tipo_id || d.estado !== 'vigente') return;
  const { rows: [t] } = await c.query('SELECT varios FROM doc_tipos WHERE id = $1', [d.tipo_id]);
  if (!t || t.varios) return;
  await c.query(`UPDATE documentos SET estado = 'sustituido', actualizado = now() WHERE ambito = $1 AND ref_id = $2 AND tipo_id = $3 AND id <> $4 AND estado = 'vigente'
      AND COALESCE(emitido, creado::date) <= COALESCE($5::date, now()::date)`, [d.ambito, d.ref_id, d.tipo_id, d.id, d.emitido]);
}

/* ---------- Avisos: uno al día con lo que caduca o ha caducado ---------- */
async function avisoDiario() {
  const hoy = hoyMadrid(); const h = Number(new Date().toLocaleString('en-GB', { timeZone: 'Europe/Madrid', hour: '2-digit', hour12: false }));
  if (h < 8 || h >= 20) return;
  const clave = `doc_aviso:${hoy}`;
  const { rows: [ya] } = await query('SELECT 1 FROM ajustes WHERE clave = $1', [clave]);
  if (ya) return;
  await query(`INSERT INTO ajustes (clave, valor) VALUES ($1, 'true') ON CONFLICT (clave) DO NOTHING`, [clave]);
  const { totales, items } = await panel(null);
  // avisa de lo que cambia hoy: caduca hoy, entra hoy en «por vencer» o ya caducado (los lunes, el recordatorio)
  const nuevos = items.filter((x) => (x.situacion === 'caducado' && (x.vence === sumarDias(hoy, -1) || new Date().getDay() === 1))
    || (x.situacion === 'por_vencer' && x.vence && [7, 30, 60].some((n) => x.vence === sumarDias(hoy, n))));
  if (!nuevos.length) return;
  const n = require('./notificaciones');
  const ids = await n.conPermiso('documentos');
  const primero = nuevos[0];
  await n.avisar(ids, 'documentos', {
    titulo: totales.caducado ? `📂 ${totales.caducado} documento${totales.caducado > 1 ? 's' : ''} caducado${totales.caducado > 1 ? 's' : ''}` : `📂 ${nuevos.length} documento${nuevos.length > 1 ? 's' : ''} por vencer`,
    cuerpo: `${primero.tipo} · ${primero.dueno}${primero.vence ? ` (${primero.vence.slice(8, 10)}/${primero.vence.slice(5, 7)})` : ''}${nuevos.length > 1 ? ` y ${nuevos.length - 1} más` : ''}`,
    url: '/documentacion.html', tag: 'documentos',
  });
}

/* ---------- API ---------- */
function montar(app, asyncH) {
  const ver = auth.permiso('documentos');
  const nuevoDoc = async (c, b, usuario) => {
    const ambito = String(b.ambito || '');
    if (!AMBITOS[ambito]) throw fallo(400, 'Ámbito no válido');
    const refId = ambito === 'empresa' ? 0 : Number(b.ref_id);
    if (ambito !== 'empresa' && !(await duenos(ambito, refId)).length) throw fallo(404, 'No encontrado');
    let t = null;
    if (b.tipo_id) {
      ({ rows: [t] } = await c.query('SELECT * FROM doc_tipos WHERE id = $1', [b.tipo_id]));
      if (!t || t.ambito !== ambito) throw fallo(400, 'Ese tipo no es de aquí');
      if (t.sensible && !auth.tiene(usuario, 'documentos_sensibles')) throw fallo(403, 'Este tipo de documento es sensible (salud): lo sube quien tiene ese permiso');
    }
    const emitido = fechaOk(b.emitido); let vence = fechaOk(b.vence);
    if (!vence && t?.caduca && t.meses && emitido) vence = sumarMeses(emitido, t.meses);
    const { rows: [d] } = await c.query(`INSERT INTO documentos (tipo_id, ambito, ref_id, titulo, numero, emitido, vence, archivo_id, notas, creado_por, ia_estado)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
    [t?.id || null, ambito, refId, texto(b.titulo, 200), texto(b.numero, 80), emitido, vence, b.archivo_id || null, texto(b.notas, 1000), usuario.id,
      b.archivo_id && b.leer !== false ? 'leyendo' : null]);
    if (b.archivo_id) {
      const { rowCount } = await c.query(`UPDATE archivos SET ref_tipo = 'documento', ref_id = $2 WHERE id = $1 AND (ref_tipo IS NULL AND creado_por = $3)`, [b.archivo_id, d.id, usuario.id]);
      if (!rowCount) throw fallo(400, 'El archivo no es tuyo o ya está en otro sitio');
    }
    await sustituir(c, d);
    return d;
  };

  app.get('/api/documentos/tipos', ver, asyncH(async (req, res) => {
    res.json({ ambitos: AMBITOS, tipos: await tipos(req.query.ambito || null, { todos: req.query.todos === '1' }) });
  }));
  app.post('/api/documentos/tipos', ver, asyncH(async (req, res) => {
    await preparar();
    const b = req.body || {};
    if (!AMBITOS[b.ambito]) throw fallo(400, 'Ámbito no válido');
    const nombre = texto(b.nombre, 150); if (!nombre) throw fallo(400, 'Ponle un nombre');
    const { rows: [t] } = await query(`INSERT INTO doc_tipos (ambito, nombre, caduca, meses, aviso_dias, obligatorio, sensible, varios, cuadrante, ayuda, orden)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, 1000) RETURNING *`,
    [b.ambito, nombre, b.caduca !== false, Number(b.meses) || null, Number(b.aviso_dias) || 30, !!b.obligatorio, !!b.sensible, !!b.varios, !!b.cuadrante, texto(b.ayuda, 500)]);
    res.status(201).json(t);
  }));
  app.put('/api/documentos/tipos/:id', ver, asyncH(async (req, res) => {
    await preparar();
    const b = req.body || {}; const sets = []; const vals = [Number(req.params.id)];
    const poner = (k, v) => { vals.push(v); sets.push(`${k} = $${vals.length}`); };
    if ('nombre' in b) { const n = texto(b.nombre, 150); if (!n) throw fallo(400, 'Ponle un nombre'); poner('nombre', n); }
    for (const k of ['caduca', 'obligatorio', 'sensible', 'varios', 'cuadrante', 'activo']) if (k in b) poner(k, !!b[k]);
    if ('meses' in b) poner('meses', Number(b.meses) > 0 ? Math.round(Number(b.meses)) : null);
    if ('aviso_dias' in b) poner('aviso_dias', Math.max(0, Math.min(365, Math.round(Number(b.aviso_dias) || 30))));
    if ('ayuda' in b) poner('ayuda', texto(b.ayuda, 500));
    if (!sets.length) throw fallo(400, 'Nada que cambiar');
    const { rows: [t] } = await query(`UPDATE doc_tipos SET ${sets.join(', ')} WHERE id = $1 RETURNING *`, vals);
    if (!t) throw fallo(404, 'No encontrado');
    res.json(t);
  }));

  app.get('/api/documentos/panel', ver, asyncH(async (req, res) => { res.json(await panel(req.usuario)); }));
  // lista de dueños de un ámbito con su resumen (sin el detalle)
  app.get('/api/documentos/duenos', ver, asyncH(async (req, res) => {
    const s = await situacion(String(req.query.ambito || 'operario'), { usuario: req.usuario });
    res.json(s.map((d) => ({ id: d.id, nombre: d.nombre, categoria: d.categoria, empresa: d.empresa, vinculo: d.vinculo, usado: d.usado, resumen: d.resumen })));
  }));
  // la ficha documental de un dueño
  app.get('/api/documentos', ver, asyncH(async (req, res) => {
    const ambito = String(req.query.ambito || '');
    const [d] = await situacion(ambito, { id: ambito === 'empresa' ? 0 : Number(req.query.ref_id), usuario: req.usuario });
    if (!d) throw fallo(404, 'No encontrado');
    res.json({ ambito, ambito_nombre: AMBITOS[ambito], ...d });
  }));
  app.post('/api/documentos', ver, asyncH(async (req, res) => {
    await preparar();
    const d = await tx((c) => nuevoDoc(c, req.body || {}, req.usuario));
    if (d.ia_estado === 'leyendo') leerConIA(d.id).catch((e) => console.error('documentos: leer', e.message));
    res.status(201).json(d);
  }));
  app.put('/api/documentos/:id', ver, asyncH(async (req, res) => {
    await preparar();
    const b = req.body || {};
    const { rows: [d] } = await query('SELECT d.*, t.sensible FROM documentos d LEFT JOIN doc_tipos t ON t.id = d.tipo_id WHERE d.id = $1', [req.params.id]);
    if (!d) throw fallo(404, 'No encontrado');
    if (d.sensible && !auth.tiene(req.usuario, 'documentos_sensibles')) throw fallo(403, 'Documento sensible (salud)');
    const sets = []; const vals = [d.id];
    const poner = (k, v) => { vals.push(v); sets.push(`${k} = $${vals.length}`); };
    if ('tipo_id' in b) {
      const { rows: [t] } = await query('SELECT * FROM doc_tipos WHERE id = $1', [b.tipo_id]);
      if (!t || t.ambito !== d.ambito) throw fallo(400, 'Ese tipo no es de aquí');
      if (t.sensible && !auth.tiene(req.usuario, 'documentos_sensibles')) throw fallo(403, 'Ese tipo es sensible (salud)');
      poner('tipo_id', t.id);
    }
    for (const k of ['titulo', 'numero', 'notas']) if (k in b) poner(k, texto(b[k], k === 'notas' ? 1000 : 200));
    for (const k of ['emitido', 'vence']) if (k in b) poner(k, fechaOk(b[k]));
    if (b.revisado) poner('revisado', true);
    if (!sets.length) throw fallo(400, 'Nada que cambiar');
    sets.push('actualizado = now()');
    await tx(async (c) => {
      const { rows: [n] } = await c.query(`UPDATE documentos SET ${sets.join(', ')} WHERE id = $1 RETURNING *`, vals);
      await sustituir(c, n);
    });
    res.json({ ok: true });
  }));
  app.post('/api/documentos/:id/leer', ver, asyncH(async (req, res) => {
    await query(`UPDATE documentos SET ia_estado = 'leyendo', ia_error = NULL WHERE id = $1 AND archivo_id IS NOT NULL`, [req.params.id]);
    leerConIA(Number(req.params.id)).catch((e) => console.error('documentos: leer', e.message));
    res.json({ ok: true });
  }));
  // quitar: se anula (si era el vigente, vuelve el anterior)
  app.delete('/api/documentos/:id', ver, asyncH(async (req, res) => {
    const { rows: [d] } = await query('SELECT d.*, t.sensible FROM documentos d LEFT JOIN doc_tipos t ON t.id = d.tipo_id WHERE d.id = $1', [req.params.id]);
    if (!d) throw fallo(404, 'No encontrado');
    if (d.sensible && !auth.tiene(req.usuario, 'documentos_sensibles')) throw fallo(403, 'Documento sensible (salud)');
    await tx(async (c) => {
      await c.query(`UPDATE documentos SET estado = 'anulado', actualizado = now() WHERE id = $1`, [d.id]);
      if (d.estado === 'vigente' && d.tipo_id) {
        await c.query(`UPDATE documentos SET estado = 'vigente', actualizado = now() WHERE id = (SELECT id FROM documentos WHERE ambito = $1 AND ref_id = $2 AND tipo_id = $3
          AND estado = 'sustituido' ORDER BY emitido DESC NULLS LAST, id DESC LIMIT 1) AND NOT EXISTS (SELECT 1 FROM documentos WHERE ambito = $1 AND ref_id = $2 AND tipo_id = $3 AND estado = 'vigente')`,
        [d.ambito, d.ref_id, d.tipo_id]);
      }
    });
    res.json({ ok: true });
  }));

  /* ---------- Lo que pide cada obra y quién va ---------- */
  app.get('/api/documentos/obras/:id/requisitos', ver, asyncH(async (req, res) => { res.json(await requisitosObra(Number(req.params.id), req.usuario)); }));
  app.put('/api/documentos/obras/:id/requisitos', ver, asyncH(async (req, res) => {
    await preparar();
    const id = Number(req.params.id); const b = req.body || {};
    const { rows: [o] } = await query('SELECT id FROM obras WHERE id = $1', [id]); if (!o) throw fallo(404, 'No encontrada');
    await query(`INSERT INTO obra_doc_config (obra_id) VALUES ($1) ON CONFLICT DO NOTHING`, [id]);
    if (Array.isArray(b.tipo_ids)) await query('UPDATE obra_doc_config SET tipo_ids = $2, actualizado = now() WHERE obra_id = $1', [id, b.tipo_ids.map(Number).filter(Boolean)]);
    if (b.por_defecto) await query('UPDATE obra_doc_config SET tipo_ids = NULL, actualizado = now() WHERE obra_id = $1', [id]);
    if (b.anadir) await query('UPDATE obra_doc_config SET recurso_ids = array_append(array_remove(recurso_ids, $2), $2), quitados = array_remove(quitados, $2), actualizado = now() WHERE obra_id = $1', [id, Number(b.anadir)]);
    if (b.quitar) await query('UPDATE obra_doc_config SET recurso_ids = array_remove(recurso_ids, $2), quitados = array_append(array_remove(quitados, $2), $2), actualizado = now() WHERE obra_id = $1', [id, Number(b.quitar)]);
    if ('notas' in b) await query('UPDATE obra_doc_config SET notas = $2 WHERE obra_id = $1', [id, texto(b.notas, 2000)]);
    res.json(await requisitosObra(id, req.usuario));
  }));
  // 📦 el paquete de documentación de una obra: lo vigente que pide, por carpetas, y las relaciones de personal y maquinaria
  app.get('/api/documentos/obras/:id/paquete', ver, asyncH(async (req, res) => {
    const z = await paqueteObra(Number(req.params.id), req.usuario);
    res.set({ 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(z.nombre)}` });
    res.send(z.datos);
  }));

  setTimeout(() => { preparar().catch((e) => console.error('documentos', e.message)); setInterval(() => avisoDiario().catch((e) => console.warn('documentos: aviso', e.message)), 10 * 60 * 1000); }, 20 * 1000);
}

// ¿puede este usuario ver el archivo de un documento? (lo usa /api/archivos/:id)
async function puedeVerArchivo(usuario, documentoId) {
  if (!auth.tiene(usuario, 'documentos')) return false;
  const { rows: [t] } = await query('SELECT t.sensible FROM documentos d LEFT JOIN doc_tipos t ON t.id = d.tipo_id WHERE d.id = $1', [documentoId]);
  return !t?.sensible || auth.tiene(usuario, 'documentos_sensibles');
}

module.exports = { leerTrasSubir: (id) => leerConIA(id).catch((e) => console.error('documentos: leer', e.message)), montar, preparar, problemasCuadrante, requisitosObra, paqueteObra, requisitosOperarioPorObra, puedeVerArchivo, situacion, panel, AMBITOS };
