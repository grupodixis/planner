// Piezas fabricadas y trazabilidad (EN 1090): lote/colada → pieza → entrega a obra → montada.
// Diseño: docs/diseno-inventario.md (fase 2).
//  · Una pieza es una marca del plano (ESC-02) × unidades, con su etiqueta PZ-<proyecto>-<marca>-<n>.
//  · Estados: pendiente → cortada → soldada → tratada (galvanizado / pintura) → en obra → montada (se pueden saltar).
//  · Al cortarla se dice de qué lote(s) sale; al soldarla, quién y con qué WPS.
//  · Albarán de entrega a obra (ALB-AAAA-NNNN) con la lista de piezas; al entregarlo, las piezas pasan a «en obra».
//  · Dossier de trazabilidad en PDF por proyecto, con los certificados 3.1 al final.
const PDFDocument = require('pdfkit');
const { query, tx } = require('./db');
const auth = require('./auth');
const archivos = require('./archivos');

const fallo = (status, msg) => Object.assign(new Error(msg), { status });
const ESTADOS = ['pendiente', 'cortada', 'soldada', 'tratada', 'en_obra', 'montada'];
const NOMBRE_ESTADO = { pendiente: 'Por empezar', cortada: 'Cortada', soldada: 'Soldada', tratada: 'Tratada', en_obra: 'En obra', montada: 'Montada' };
const TRATAMIENTOS = { ninguno: 'Sin tratamiento', galvanizado: 'Galvanizado', pintura: 'Pintura', galv_pintura: 'Galvanizado + pintura' };
const EXC = ['EXC1', 'EXC2', 'EXC3', 'EXC4'];

const MIGRACIONES = [
  `ALTER TABLE proyectos ADD COLUMN IF NOT EXISTS exc TEXT`,
  `CREATE TABLE IF NOT EXISTS piezas (
     id SERIAL PRIMARY KEY, codigo TEXT NOT NULL UNIQUE,
     proyecto_id INT NOT NULL REFERENCES proyectos(id) ON DELETE CASCADE,
     orden_id INT REFERENCES ordenes(id) ON DELETE SET NULL,
     plano_id INT REFERENCES planos(id) ON DELETE SET NULL,
     marca TEXT NOT NULL, nombre TEXT NOT NULL, n INT NOT NULL DEFAULT 1, de INT NOT NULL DEFAULT 1,
     tratamiento TEXT NOT NULL DEFAULT 'ninguno', peso_kg NUMERIC(10,2),
     estado TEXT NOT NULL DEFAULT 'pendiente', soldador TEXT, wps TEXT,
     entrega_id INT, etiqueta_en TIMESTAMPTZ, activa BOOLEAN NOT NULL DEFAULT TRUE, notas TEXT,
     creado_por INT REFERENCES usuarios(id) ON DELETE SET NULL, creado TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE INDEX IF NOT EXISTS piezas_proyecto ON piezas (proyecto_id) WHERE activa`,
  `CREATE TABLE IF NOT EXISTS pieza_lotes (pieza_id INT NOT NULL REFERENCES piezas(id) ON DELETE CASCADE,
     lote_id INT NOT NULL REFERENCES lotes(id) ON DELETE CASCADE, creado TIMESTAMPTZ NOT NULL DEFAULT now(), PRIMARY KEY (pieza_id, lote_id))`,
  `CREATE TABLE IF NOT EXISTS pieza_eventos (
     id SERIAL PRIMARY KEY, pieza_id INT NOT NULL REFERENCES piezas(id) ON DELETE CASCADE,
     estado TEXT, que TEXT NOT NULL, nota TEXT, soldador TEXT, wps TEXT,
     usuario_id INT REFERENCES usuarios(id) ON DELETE SET NULL, creado TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE INDEX IF NOT EXISTS pieza_eventos_p ON pieza_eventos (pieza_id)`,
  `CREATE TABLE IF NOT EXISTS entregas_obra (
     id SERIAL PRIMARY KEY, codigo TEXT NOT NULL UNIQUE,
     proyecto_id INT NOT NULL REFERENCES proyectos(id) ON DELETE CASCADE,
     fecha DATE, transporte TEXT, notas TEXT, estado TEXT NOT NULL DEFAULT 'preparando',
     receptor TEXT, receptor_dni TEXT, entregado_en TIMESTAMPTZ, entregado_por INT REFERENCES usuarios(id) ON DELETE SET NULL,
     creado_por INT REFERENCES usuarios(id) ON DELETE SET NULL, creado TIMESTAMPTZ NOT NULL DEFAULT now())`,
  /* 12-2026 · Piezas de una partida (tramos, ventanas, paños…): la pieza cuelga también de la partida, lleva su medida
     (18 ml) y dónde va, y la certificación por medición propone las montadas (cert_id: en qué certificación entró).
     Diseño: claude/diseno-piezas-partida.md */
  `ALTER TABLE piezas ADD COLUMN IF NOT EXISTS partida_id INT REFERENCES partidas(id) ON DELETE SET NULL,
     ADD COLUMN IF NOT EXISTS medida NUMERIC(12,3), ADD COLUMN IF NOT EXISTS unidad TEXT, ADD COLUMN IF NOT EXISTS ubicacion TEXT,
     ADD COLUMN IF NOT EXISTS montada_en DATE, ADD COLUMN IF NOT EXISTS cert_id INT REFERENCES certificaciones(id) ON DELETE SET NULL`,
  `UPDATE piezas pz SET partida_id = o.partida_id FROM ordenes o WHERE o.id = pz.orden_id AND pz.partida_id IS NULL AND o.partida_id IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS piezas_partida ON piezas (partida_id) WHERE activa`,
  /* qué tareas trabajan sobre qué piezas («Montar T1–T2»): la pieza toma la fecha planificada de la tarea y, al terminar
     la tarea, avanza sola al paso que dice el enlace (soldada en taller, tratada en pintura, montada en obra) */
  `CREATE TABLE IF NOT EXISTS tarea_piezas (tarea_id INT NOT NULL REFERENCES tareas(id) ON DELETE CASCADE,
     pieza_id INT NOT NULL REFERENCES piezas(id) ON DELETE CASCADE, paso TEXT NOT NULL DEFAULT 'montada', PRIMARY KEY (tarea_id, pieza_id))`,
  `CREATE INDEX IF NOT EXISTS tarea_piezas_p ON tarea_piezas (pieza_id)`,
  // cada tramo se marca hecho en su tarea (desde el móvil); antes: el estado que tenía la pieza, para poder desmarcar
  `ALTER TABLE tarea_piezas ADD COLUMN IF NOT EXISTS hecho_en TIMESTAMPTZ, ADD COLUMN IF NOT EXISTS hecho_por INT REFERENCES usuarios(id) ON DELETE SET NULL,
     ADD COLUMN IF NOT EXISTS antes TEXT`,
  `UPDATE tarea_piezas tp SET paso = 'planos' FROM tareas t WHERE t.id = tp.tarea_id AND tp.paso = 'soldada'
     AND lower(t.nombre) ~ '(plano|dibuj|diseñ|toma de (cotas|medidas)|oficina t[eé]cnica|despiece|modelad)'`,
  `CREATE OR REPLACE FUNCTION piezas_al_terminar_tarea() RETURNS trigger AS $$
   DECLARE r RECORD; orden TEXT[] := ARRAY['pendiente','cortada','soldada','tratada','en_obra','montada'];
   BEGIN
     IF NEW.estado = 'hecha' AND COALESCE(OLD.estado, '') <> 'hecha' THEN
       UPDATE tarea_piezas SET hecho_en = now(), hecho_por = NEW.hecha_por WHERE tarea_id = NEW.id AND hecho_en IS NULL;
       FOR r IN SELECT tp.paso, pz.id, pz.estado, pr.exc FROM tarea_piezas tp JOIN piezas pz ON pz.id = tp.pieza_id JOIN proyectos pr ON pr.id = pz.proyecto_id
                 WHERE tp.tarea_id = NEW.id AND pz.activa AND pz.cert_id IS NULL LOOP
         CONTINUE WHEN array_position(orden, r.paso) IS NULL OR array_position(orden, r.estado) >= array_position(orden, r.paso);
         CONTINUE WHEN r.paso = 'montada' AND r.exc IS NOT NULL AND r.estado <> 'en_obra';
         UPDATE piezas SET estado = r.paso, montada_en = CASE WHEN r.paso = 'montada' THEN current_date ELSE montada_en END WHERE id = r.id;
         INSERT INTO pieza_eventos (pieza_id, estado, que, nota, usuario_id) VALUES (r.id, r.paso, initcap(replace(r.paso, '_', ' ')), 'Al terminar la tarea ' || COALESCE(NEW.codigo, NEW.nombre), NEW.hecha_por);
       END LOOP;
     END IF;
     RETURN NEW;
   END $$ LANGUAGE plpgsql`,
  `DROP TRIGGER IF EXISTS piezas_tarea_hecha ON tareas`,
  `CREATE TRIGGER piezas_tarea_hecha AFTER UPDATE OF estado ON tareas FOR EACH ROW EXECUTE FUNCTION piezas_al_terminar_tarea()`,
];
async function migrar() { for (const sql of MIGRACIONES) await query(sql); }

const limpiarMarca = (m) => String(m || '').toUpperCase().replace(/[^A-Z0-9.\-]+/g, '').slice(0, 20);
const numProyecto = (codigo, id) => (String(codigo || '').match(/(\d+)\s*$/)?.[1] || String(id)).replace(/^0+/, '') || String(id);

/* ---------- ficha ---------- */
const SQL_PIEZA = `
  SELECT pz.*, pz.peso_kg::float AS peso_kg, pr.codigo AS proyecto, pr.nombre AS proyecto_nombre, pr.exc, o.codigo AS ot, o.titulo AS ot_titulo,
         pl.codigo AS plano_codigo, pl.titulo AS plano_titulo,
         (SELECT v.id FROM plano_revisiones v WHERE v.plano_id = pz.plano_id ORDER BY v.rev DESC LIMIT 1) AS plano_rev_id,
         (SELECT v.rev_txt FROM plano_revisiones v WHERE v.plano_id = pz.plano_id ORDER BY v.rev DESC LIMIT 1) AS plano_rev,
         e.codigo AS entrega, e.estado AS entrega_estado
    FROM piezas pz JOIN proyectos pr ON pr.id = pz.proyecto_id LEFT JOIN ordenes o ON o.id = pz.orden_id
    LEFT JOIN planos pl ON pl.id = pz.plano_id LEFT JOIN entregas_obra e ON e.id = pz.entrega_id`;
async function ficha(id) {
  const { rows } = await query(`${SQL_PIEZA} WHERE pz.id = $1`, [id]);
  if (!rows.length) throw fallo(404, 'Esa pieza no existe');
  const p = rows[0];
  const [{ rows: lotes }, { rows: ev }, { rows: cand }] = await Promise.all([
    query(`SELECT l.id, l.codigo, COALESCE(l.colada, pl.colada) AS colada, COALESCE(c.nombre, l.descripcion) AS articulo,
                  (SELECT count(*)::int FROM archivos a WHERE a.ref_tipo = 'lote_cert' AND (a.ref_id = l.id OR a.ref_id = l.padre_id)) AS n_cert
             FROM pieza_lotes x JOIN lotes l ON l.id = x.lote_id LEFT JOIN lotes pl ON pl.id = l.padre_id LEFT JOIN catalogo c ON c.id = l.catalogo_id
            WHERE x.pieza_id = $1 ORDER BY x.creado`, [id]),
    query(`SELECT e.*, u.nombre AS usuario FROM pieza_eventos e LEFT JOIN usuarios u ON u.id = e.usuario_id WHERE e.pieza_id = $1 ORDER BY e.creado, e.id`, [id]),
    // lotes usados en los trabajos de su OT (para elegir de qué material sale)
    query(`SELECT DISTINCT l.id, l.codigo, COALESCE(l.colada, pl.colada) AS colada, COALESCE(c.nombre, l.descripcion) AS articulo
             FROM stock_movimientos m JOIN lotes l ON l.id = m.lote_id LEFT JOIN lotes pl ON pl.id = l.padre_id LEFT JOIN catalogo c ON c.id = l.catalogo_id
             JOIN tareas t ON t.id = m.tarea_id
            WHERE m.tipo = 'consumo' AND t.orden_id = $1 ORDER BY l.codigo`, [p.orden_id || 0]),
  ]);
  const fotos = await archivos.de('pieza', [id]);
  p.lotes = lotes;
  p.eventos = ev;
  p.lotes_ot = cand.filter((c) => !lotes.some((l) => l.id === c.id));
  p.fotos = fotos.get(id) || [];
  p.siguiente = siguiente(p);
  return p;
}
// el siguiente paso que tiene sentido (sin tratamiento se salta «tratada»; «en obra» va por el albarán)
function siguiente(p) {
  const i = ESTADOS.indexOf(p.estado);
  let s = ESTADOS[i + 1] || null;
  if (s === 'tratada' && p.tratamiento === 'ninguno') s = 'en_obra';
  // sin trazabilidad EN 1090 (el proyecto no tiene clase de ejecución) el albarán no es obligatorio: se puede marcar montada
  if (s === 'en_obra' && !p.entrega_id) return p.exc ? { estado: null, nota: 'Lista: va a obra con un albarán de entrega' } : { estado: 'montada', nombre: NOMBRE_ESTADO.montada };
  return s ? { estado: s, nombre: NOMBRE_ESTADO[s] } : null;
}

/* ---------- dossier EN 1090 ---------- */
async function dossier(proyectoId) {
  const { rows: [pr] } = await query(`SELECT p.*, c.nombre AS cliente_rs, o.nombre AS obra_nombre, o.direccion AS obra_dir
     FROM proyectos p LEFT JOIN clientes c ON c.id = p.cliente_id LEFT JOIN obras o ON o.id = p.obra_id WHERE p.id = $1`, [proyectoId]);
  if (!pr) throw fallo(404, 'Ese proyecto no existe');
  const emp = (await require('./compras').ajustes()).empresa;
  const { rows: piezas } = await query(`${SQL_PIEZA} WHERE pz.proyecto_id = $1 AND pz.activa ORDER BY pz.marca, pz.n`, [proyectoId]);
  const ids = piezas.map((p) => p.id);
  const { rows: pl } = await query(`SELECT x.pieza_id, l.codigo, COALESCE(l.colada, pa.colada) AS colada FROM pieza_lotes x JOIN lotes l ON l.id = x.lote_id
     LEFT JOIN lotes pa ON pa.id = l.padre_id WHERE x.pieza_id = ANY($1)`, [ids]);
  const { rows: ev } = await query(`SELECT e.pieza_id, e.estado, e.creado, e.soldador, e.wps, u.nombre AS usuario FROM pieza_eventos e LEFT JOIN usuarios u ON u.id = e.usuario_id
     WHERE e.pieza_id = ANY($1) AND e.estado IS NOT NULL ORDER BY e.creado`, [ids]);
  // materiales: los lotes de las piezas y los usados en las tareas del proyecto
  const { rows: lotes } = await query(
    `SELECT DISTINCT ON (l.id) l.id, l.padre_id, l.codigo, COALESCE(c.nombre, l.descripcion) AS articulo, COALESCE(l.colada, pa.colada) AS colada,
            pv.nombre AS proveedor, COALESCE(l.albaran, pa.albaran) AS albaran, l.certificado_no, l.creado
       FROM lotes l LEFT JOIN lotes pa ON pa.id = l.padre_id LEFT JOIN catalogo c ON c.id = l.catalogo_id LEFT JOIN proveedores pv ON pv.id = COALESCE(l.proveedor_id, pa.proveedor_id)
      WHERE l.id IN (SELECT lote_id FROM pieza_lotes WHERE pieza_id = ANY($1))
         OR l.id IN (SELECT m.lote_id FROM stock_movimientos m JOIN tareas t ON t.id = m.tarea_id JOIN ordenes o ON o.id = t.orden_id
                      WHERE m.tipo = 'consumo' AND o.proyecto_id = $2)
      ORDER BY l.id`, [ids, proyectoId]);
  const certIds = [...new Set(lotes.flatMap((l) => [l.id, l.padre_id].filter(Boolean)))];
  const certs = await archivos.de('lote_cert', certIds);
  for (const l of lotes) l.certs = [...(certs.get(l.id) || []), ...(l.padre_id ? certs.get(l.padre_id) || [] : [])];
  const { rows: entregas } = await query(`SELECT e.*, (SELECT count(*)::int FROM piezas p WHERE p.entrega_id = e.id) AS n FROM entregas_obra e WHERE e.proyecto_id = $1 ORDER BY e.id`, [proyectoId]);

  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 36, bufferPages: true });
  const trozos = []; doc.on('data', (b) => trozos.push(b));
  const fin = new Promise((ok) => doc.on('end', ok));
  const W = doc.page.width - 72;
  const f = (d) => (d ? new Date(d).toLocaleDateString('es-ES') : '');
  const h1 = (t) => { doc.font('Helvetica-Bold').fontSize(15).fillColor('#10776c').text(t); doc.moveDown(0.3); doc.fillColor('#000'); };
  // tabla sencilla
  function tabla(cols, filas) {
    const total = cols.reduce((s, c) => s + c[1], 0);
    const anchos = cols.map((c) => (c[1] / total) * W);
    const cab = () => {
      let x = 36; const y = doc.y;
      doc.font('Helvetica-Bold').fontSize(8).fillColor('#555');
      cols.forEach((c, i) => { doc.text(c[0], x + 2, y, { width: anchos[i] - 4 }); x += anchos[i]; });
      doc.moveTo(36, y + 11).lineTo(36 + W, y + 11).strokeColor('#999').stroke(); doc.y = y + 14; doc.fillColor('#000');
    };
    cab();
    for (const fi of filas) {
      doc.font('Helvetica').fontSize(8.5);
      const alto = Math.max(12, ...fi.map((v, i) => doc.heightOfString(String(v ?? ''), { width: anchos[i] - 4 }))) + 4;
      if (doc.y + alto > doc.page.height - 50) { doc.addPage(); cab(); }
      let x = 36; const y = doc.y;
      fi.forEach((v, i) => { doc.text(String(v ?? ''), x + 2, y + 2, { width: anchos[i] - 4 }); x += anchos[i]; });
      doc.moveTo(36, y + alto).lineTo(36 + W, y + alto).strokeColor('#ddd').stroke();
      doc.y = y + alto;
    }
    doc.x = 36; doc.moveDown(0.8);
  }
  // portada
  doc.font('Helvetica-Bold').fontSize(9).fillColor('#555').text(`${emp.nombre}${emp.cif ? ` · CIF ${emp.cif}` : ''}`, { align: 'right' });
  doc.moveDown(2);
  doc.font('Helvetica-Bold').fontSize(24).fillColor('#10776c').text('DOSSIER DE TRAZABILIDAD');
  doc.font('Helvetica').fontSize(12).fillColor('#333').text('Estructuras de acero · UNE-EN 1090-2');
  doc.moveDown(1.5).fillColor('#000').fontSize(12);
  for (const [k, v] of [['Proyecto', `${pr.codigo} · ${pr.nombre}`], ['Cliente', pr.cliente_rs || pr.cliente || ''], ['Obra', [pr.obra_nombre, pr.obra_dir || pr.obra].filter(Boolean).join(' · ')],
    ['Clase de ejecución', pr.exc || 'sin indicar'], ['Piezas', `${piezas.length}`], ['Lotes de material', `${lotes.length}`], ['Fecha', f(new Date())]]) {
    doc.font('Helvetica-Bold').text(`${k}: `, { continued: true }).font('Helvetica').text(v);
  }
  doc.moveDown(1).fontSize(9).fillColor('#555').text('Cada pieza lleva su etiqueta con código QR. Este documento relaciona cada pieza con los lotes de material (colada y certificado de inspección 3.1 según EN 10204), quién la soldó y con qué procedimiento, su tratamiento y su entrega en obra. Los certificados se adjuntan al final.');
  // piezas
  doc.addPage(); h1('1. Piezas');
  const evDe = (id, est) => ev.filter((e) => e.pieza_id === id && e.estado === est).pop();
  tabla([['Pieza', 9], ['Marca · nombre', 16], ['OT', 5], ['Plano', 7], ['Material (lote · colada)', 17], ['Cortada', 7], ['Soldada · soldador · WPS', 16], ['Tratamiento', 10], ['Entrega', 8], ['Estado', 6]],
    piezas.map((p) => {
      const so = evDe(p.id, 'soldada');
      const tr = evDe(p.id, 'tratada');
      return [p.codigo, `${p.marca} ${p.nombre}${p.de > 1 ? ` (${p.n}/${p.de})` : ''}`, p.ot || '', p.plano_codigo ? `${p.plano_codigo} Rev. ${p.plano_rev || ''}` : '',
        pl.filter((x) => x.pieza_id === p.id).map((x) => `${x.codigo}${x.colada ? ` · col. ${x.colada}` : ''}`).join('\n') || '—',
        f(evDe(p.id, 'cortada')?.creado), so ? `${f(so.creado)} · ${p.soldador || so.soldador || so.usuario || ''}${p.wps ? ` · ${p.wps}` : ''}` : '',
        `${TRATAMIENTOS[p.tratamiento] || ''}${tr ? ` · ${f(tr.creado)}` : ''}`, p.entrega ? `${p.entrega}` : '', NOMBRE_ESTADO[p.estado] || p.estado];
    }));
  h1('2. Materiales');
  tabla([['Lote', 10], ['Material', 30], ['Colada', 12], ['Proveedor', 18], ['Albarán', 10], ['Certificado 3.1', 12], ['Entrada', 8]],
    lotes.map((l) => [l.codigo, l.articulo, l.colada || '—', l.proveedor || '', l.albaran || '', l.certs.length ? `sí (${l.certs.length})` : l.certificado_no ? 'no lleva' : 'FALTA', f(l.creado)]));
  if (entregas.length) {
    h1('3. Entregas en obra');
    tabla([['Albarán', 12], ['Fecha', 10], ['Piezas', 8], ['Recibió', 30], ['Transporte', 25], ['Estado', 15]],
      entregas.map((e) => [e.codigo, f(e.entregado_en || e.fecha), e.n, [e.receptor, e.receptor_dni].filter(Boolean).join(' · '), e.transporte || '', e.estado === 'entregado' ? 'entregado' : 'preparando']));
  }
  // certificados en imagen: una página cada uno
  const pdfs = [];
  for (const l of lotes) for (const a of l.certs) {
    const ar = await archivos.leer(a.id).catch(() => null);
    if (!ar) continue;
    if (/pdf/.test(ar.tipo)) { pdfs.push({ l, buf: ar.datos }); continue; }
    if (!/jpe?g|png/.test(ar.tipo)) continue;
    doc.addPage(); h1(`Certificado 3.1 · ${l.codigo} · ${l.articulo}${l.colada ? ` · colada ${l.colada}` : ''}`);
    try { doc.image(ar.datos, 36, doc.y, { fit: [W, doc.page.height - doc.y - 50], align: 'center' }); } catch { doc.text('(no se ha podido incluir la imagen)'); }
  }
  // pie con página
  const rango = doc.bufferedPageRange();
  for (let i = 0; i < rango.count; i++) {
    doc.switchToPage(i);
    doc.page.margins.bottom = 0;   // si no, escribir el pie abre una página nueva
    doc.font('Helvetica').fontSize(7.5).fillColor('#777').text(`${pr.codigo} · Dossier de trazabilidad · pág. ${i + 1}`, 36, doc.page.height - 28, { width: W, align: 'right', lineBreak: false });
  }
  doc.end();
  await fin;
  let buf = Buffer.concat(trozos);
  // certificados en PDF: se añaden sus páginas al final
  if (pdfs.length) {
    const m = await import('mupdf');
    const dst = new m.PDFDocument(buf);
    for (const { buf: b } of pdfs) {
      try { const src = new m.PDFDocument(b); for (let i = 0; i < src.countPages(); i++) dst.graftPage(-1, src, i); } catch (e) { console.warn('dossier cert', e.message); }
    }
    buf = Buffer.from(dst.saveToBuffer('compress').asUint8Array());
  }
  return { buf, nombre: `Dossier ${pr.codigo}.pdf` };
}

/* ---------- albarán de entrega a obra ---------- */
async function fichaEntrega(id) {
  const { rows: [e] } = await query(`SELECT e.*, pr.codigo AS proyecto, pr.nombre AS proyecto_nombre, o.nombre AS obra, o.direccion AS obra_dir
     FROM entregas_obra e JOIN proyectos pr ON pr.id = e.proyecto_id LEFT JOIN obras o ON o.id = pr.obra_id WHERE e.id = $1`, [id]);
  if (!e) throw fallo(404, 'Ese albarán no existe');
  const { rows } = await query(`${SQL_PIEZA} WHERE pz.entrega_id = $1 ORDER BY pz.marca, pz.n`, [id]);
  e.piezas = rows;
  e.peso = rows.reduce((s, p) => s + (p.peso_kg || 0), 0);
  return e;
}
async function pdfEntrega(id) {
  const e = await fichaEntrega(id);
  const emp = (await require('./compras').ajustes()).empresa;
  const doc = new PDFDocument({ size: 'A4', margin: 40 });
  const W = doc.page.width - 80;
  doc.font('Helvetica-Bold').fontSize(12).text(emp.nombre).font('Helvetica').fontSize(8.5).fillColor('#444')
    .text([emp.cif && `CIF ${emp.cif}`, emp.direccion, emp.telefono].filter(Boolean).join(' · '));
  doc.moveDown(1).fillColor('#000').font('Helvetica-Bold').fontSize(16).text(`ALBARÁN DE ENTREGA ${e.codigo}`);
  doc.font('Helvetica').fontSize(10).text(`Proyecto: ${e.proyecto} · ${e.proyecto_nombre}`).text(`Obra: ${[e.obra, e.obra_dir].filter(Boolean).join(' · ')}`)
    .text(`Fecha: ${new Date(e.entregado_en || e.fecha || e.creado).toLocaleDateString('es-ES')}${e.transporte ? ` · Transporte: ${e.transporte}` : ''}`);
  doc.moveDown(0.8);
  const cols = [['Pieza', 0.2], ['Marca', 0.12], ['Descripción', 0.42], ['OT', 0.12], ['Peso kg', 0.14]];
  let y = doc.y;
  const fila = (vals, neg) => {
    let x = 40;
    doc.font(neg ? 'Helvetica-Bold' : 'Helvetica').fontSize(9);
    const alto = Math.max(...vals.map((v, i) => doc.heightOfString(String(v), { width: cols[i][1] * W - 4 }))) + 5;
    if (y + alto > doc.page.height - 120) { doc.addPage(); y = 40; }
    vals.forEach((v, i) => { doc.text(String(v), x + 2, y + 2, { width: cols[i][1] * W - 4 }); x += cols[i][1] * W; });
    y += alto; doc.moveTo(40, y).lineTo(40 + W, y).strokeColor(neg ? '#888' : '#ddd').stroke();
  };
  fila(cols.map((c) => c[0]), true);
  for (const p of e.piezas) fila([p.codigo, p.marca, `${p.nombre}${p.de > 1 ? ` (${p.n}/${p.de})` : ''}`, p.ot || '', p.peso_kg ? String(p.peso_kg).replace('.', ',') : '']);
  fila(['', '', `${e.piezas.length} piezas`, '', e.peso ? e.peso.toFixed(1).replace('.', ',') : ''], true);
  doc.y = y + 20; doc.x = 40;
  if (e.notas) doc.font('Helvetica').fontSize(9).text(`Notas: ${e.notas}`, { width: W }).moveDown(0.6);
  doc.font('Helvetica-Bold').fontSize(10).text('Recibido en obra:');
  doc.font('Helvetica').fontSize(10).text(e.receptor ? `${e.receptor}${e.receptor_dni ? ` · ${e.receptor_dni}` : ''} · ${new Date(e.entregado_en).toLocaleString('es-ES')}` : 'Nombre, DNI y firma: ______________________________________');
  return doc;
}

/* ---------- etiquetas (las imprime inventario) ---------- */
async function datosEtiquetas(ids) {
  if (!ids.length) return [];
  const { rows } = await query(`${SQL_PIEZA} WHERE pz.id = ANY($1) ORDER BY pz.marca, pz.n`, [ids]);
  const { rows: cols } = await query(`SELECT x.pieza_id, string_agg(DISTINCT COALESCE(l.colada, pa.colada), ', ') AS coladas FROM pieza_lotes x JOIN lotes l ON l.id = x.lote_id
     LEFT JOIN lotes pa ON pa.id = l.padre_id WHERE x.pieza_id = ANY($1) GROUP BY 1`, [ids]);
  const col = new Map(cols.map((c) => [c.pieza_id, c.coladas]));
  await query('UPDATE piezas SET etiqueta_en = now() WHERE id = ANY($1) AND etiqueta_en IS NULL', [ids]);
  return rows.map((p) => ({ codigo: p.codigo, titulo: `${p.marca} · ${p.nombre}${p.de > 1 ? ` (${p.n}/${p.de})` : ''}`, lineas: [
    `${p.proyecto}${p.ot ? ` · OT ${p.ot}` : ''}`, col.get(p.id) ? `Colada ${col.get(p.id)}` : null,
    [p.exc, p.tratamiento !== 'ninguno' ? TRATAMIENTOS[p.tratamiento] : null].filter(Boolean).join(' · ') || null] }));
}

/* ---------- rutas ---------- */
/* ---------- piezas de una partida (tramos, ventanas, paños) y su certificación ---------- */
const r3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;
const numero = (v) => { const n = Number(String(v ?? '').replace(',', '.')); return v === null || v === undefined || v === '' || !Number.isFinite(n) ? null : n; };
async function dePartida(partidaId) {
  const { rows: [pa] } = await query('SELECT pa.*, pr.codigo AS proyecto_codigo, pr.exc FROM partidas pa JOIN proyectos pr ON pr.id = pa.proyecto_id WHERE pa.id = $1', [partidaId]);
  if (!pa) throw fallo(404, 'Partida no encontrada');
  const { rows } = await query(`${SQL_PIEZA} WHERE pz.activa AND pz.partida_id = $1 ORDER BY pz.marca ~ '^[A-Z]+[0-9]+$' DESC, length(pz.marca), pz.marca, pz.n`, [partidaId]);
  const { rows: certs } = await query(`SELECT id, codigo FROM certificaciones WHERE id = ANY($1)`, [[...new Set(rows.map((p) => p.cert_id).filter(Boolean))]]);
  for (const p of rows) { p.medida = p.medida == null ? null : Number(p.medida); p.cert_codigo = certs.find((c) => c.id === p.cert_id)?.codigo || null; }
  // las tareas de la partida (para enlazarlas y planificar por piezas) y, por pieza, las suyas con su fecha planificada
  const { rows: tps } = await query(`SELECT t.id, t.codigo, t.nombre, t.estado, t.duracion_h::float AS horas, o.codigo AS ot, o.titulo AS ot_titulo,
      (SELECT min(x.fecha)::text FROM tramos x WHERE x.tarea_id = t.id) AS desde, (SELECT max(x.fecha)::text FROM tramos x WHERE x.tarea_id = t.id) AS hasta
      FROM tareas t JOIN ordenes o ON o.id = t.orden_id WHERE o.partida_id = $1 AND NOT t.baja_presupuesto ORDER BY o.codigo, t.orden_en_of, t.id`, [partidaId]);
  const { rows: enl } = await query(`SELECT tp.tarea_id, tp.pieza_id, tp.paso, tp.hecho_en, u.nombre AS hecho_por FROM tarea_piezas tp LEFT JOIN usuarios u ON u.id = tp.hecho_por
      WHERE tp.pieza_id = ANY($1)`, [rows.map((p) => p.id)]);
  for (const p of rows) {
    p.tareas = enl.filter((e) => e.pieza_id === p.id).map((e) => ({ ...tps.find((t) => t.id === e.tarea_id), paso: e.paso, hecho_en: e.hecho_en, hecho_por: e.hecho_por })).filter((t) => t.id);
    const mont = p.tareas.filter((t) => t.paso === 'montada' && t.desde);
    p.prevista = mont.length ? mont.map((t) => t.desde).sort()[0] : null;
  }
  const suma = (f) => r3(rows.filter(f).reduce((s, p) => s + (p.medida || 0), 0));
  return {
    partida: { id: pa.id, codigo: pa.codigo, nombre: pa.nombre, proyecto_id: pa.proyecto_id, proyecto_codigo: pa.proyecto_codigo, cert_criterio: pa.cert_criterio, traza: !!pa.exc },
    unidad: pa.cert_unidad || pa.extra?.unidad || 'ud', contratado: numero(pa.cert_medicion) ?? numero(pa.extra?.cantidad),
    piezas: rows, estados: NOMBRE_ESTADO, tareas: tps.map((t) => ({ ...t, paso: pasoDe(t), pieza_ids: enl.filter((e) => e.tarea_id === t.id).map((e) => e.pieza_id) })),
    resumen: { n: rows.length, total: suma(() => true), fabricada: suma((p) => !['pendiente', 'cortada'].includes(p.estado)), en_obra: suma((p) => ['en_obra', 'montada'].includes(p.estado)),
      montada: suma((p) => p.estado === 'montada'), certificada: suma((p) => p.cert_id), n_montadas: rows.filter((p) => p.estado === 'montada').length },
  };
}
// de dónde salen: las líneas de medición del presupuesto v2 (la partida con el mismo código del presupuesto del proyecto, o la vinculada)
async function medicionPresupuesto(pa) {
  const { rows: cands } = await query(`SELECT v.p2_partida_id AS id FROM partida_presupuesto2 v WHERE v.partida_id = $1
      UNION SELECT pp.id FROM p2_presupuestos p JOIN p2_capitulos c ON c.presupuesto_id = p.id JOIN p2_partidas pp ON pp.capitulo_id = c.id
       WHERE p.proyecto_id = $2 AND pp.codigo = $3`, [pa.id, pa.proyecto_id, pa.codigo || '']).catch(() => ({ rows: [] }));
  if (!cands.length) throw fallo(404, 'No encuentro esta partida en un presupuesto v2 del proyecto: crea las piezas a mano');
  const { rows: med } = await query(`SELECT comentario, uds::float, largo::float, ancho::float, alto::float FROM p2_mediciones WHERE partida_id = ANY($1) ORDER BY partida_id, orden, id`, [cands.map((c) => c.id)]);
  const out = med.map((m) => ({ ubicacion: String(m.comentario || '').trim().slice(0, 200) || null, medida: r3([m.uds, m.largo, m.ancho, m.alto].filter((v) => v != null && v !== 0).reduce((a, b) => a * b, 1)) }))
    .filter((m) => m.medida > 0);
  if (out.length < 2) throw fallo(409, out.length ? 'En el presupuesto la medición es una sola línea: parte la partida en piezas a mano o en partes iguales' : 'La partida del presupuesto no tiene medición');
  return out;
}
async function crearEnPartida(partidaId, lista, usuario) {
  const { rows: [pa] } = await query('SELECT pa.*, pr.codigo AS proyecto_codigo FROM partidas pa JOIN proyectos pr ON pr.id = pa.proyecto_id WHERE pa.id = $1', [partidaId]);
  if (!pa) throw fallo(404, 'Partida no encontrada');
  const pref = /ventana|puerta|carpinter|practicable|corredera/i.test(pa.nombre) ? 'V' : /fachada|revest|panel|paño/i.test(pa.nombre) ? 'P' : 'T';
  const ud = pa.cert_unidad || pa.extra?.unidad || null;
  await tx(async (c) => {
    // T1, T2…: sigue la numeración de la partida (marca única en el proyecto: con el código de la partida delante)
    const base = `${String(pa.codigo || pa.id).replace(/[^0-9A-Z]/gi, '')}-${pref}`;
    const { rows: [{ n }] } = await c.query(`SELECT COALESCE(max(substring(marca from '([0-9]+)$')::int), 0) AS n FROM piezas WHERE partida_id = $1 AND marca LIKE $2`, [partidaId, `${limpiarMarca(base)}%`]);
    for (const [i, x] of lista.entries()) {
      const marca = limpiarMarca(x.marca) || limpiarMarca(`${base}${n + i + 1}`);
      const codigo = `PZ-${numProyecto(pa.proyecto_codigo, pa.proyecto_id)}-${marca.replace(/[.\-]/g, '')}-1`;
      const { rows: [p] } = await c.query(`INSERT INTO piezas (codigo, proyecto_id, partida_id, marca, nombre, n, de, medida, unidad, ubicacion, creado_por)
        VALUES ($1,$2,$3,$4,$5,1,1,$6,$7,$8,$9) ON CONFLICT (codigo) DO NOTHING RETURNING id`,
        [codigo, pa.proyecto_id, partidaId, marca, String(x.ubicacion || pa.nombre).slice(0, 120), numero(x.medida) ?? 0, ud, String(x.ubicacion || '').slice(0, 200) || null, usuario.id]);
      if (p) await c.query(`INSERT INTO pieza_eventos (pieza_id, que, usuario_id) VALUES ($1, 'Creada', $2)`, [p.id, usuario.id]);
    }
    // con piezas, la partida se certifica por medición (si no se había elegido otra cosa)
    await c.query(`UPDATE partidas SET cert_criterio = 'medicion' WHERE id = $1 AND cert_criterio IS NULL`, [partidaId]);
  });
  return dePartida(partidaId);
}
// la certificación aprobada se queda con las piezas montadas que caben en lo certificado a origen, por orden de montaje
async function alAprobarCert(certId) {
  const { rows: ls } = await query(`SELECT partida_id, origen::float FROM certificacion_lineas WHERE certificacion_id = $1 AND criterio = 'medicion'`, [certId]);
  for (const l of ls) {
    const { rows: ps } = await query(`SELECT id, COALESCE(medida, 0)::float AS medida, cert_id FROM piezas WHERE partida_id = $1 AND activa AND estado = 'montada' ORDER BY montada_en NULLS LAST, id`, [l.partida_id]);
    let ya = ps.filter((p) => p.cert_id).reduce((s, p) => s + p.medida, 0);
    for (const p of ps.filter((x) => !x.cert_id)) {
      if (ya + p.medida > l.origen + 0.001) break;
      await query('UPDATE piezas SET cert_id = $2 WHERE id = $1', [p.id, certId]); ya += p.medida;
    }
  }
}
// a qué paso lleva una tarea a sus piezas: montaje en obra → montada; pintura o galvanizado → tratada; lo demás (taller) → soldada
function pasoDe(t) {
  const n = `${t.nombre} ${t.ot_titulo || ''}`.toLowerCase();
  // oficina técnica (medir, planos, diseño): no cambia el estado de la pieza, solo deja constancia
  if (/plano|dibuj|diseñ|cad\b|medi(r|ción) en obra|toma de (cotas|medidas)|oficina t[eé]cnica|despiece|modelad/.test(t.nombre.toLowerCase())
    || /ingenier|oficina t[eé]cnica|dise[ñn]o/.test((t.ot_titulo || '').toLowerCase())) return 'planos';
  if (/mont|coloc|instal|en obra/.test(t.nombre.toLowerCase()) || /montaje|obra/.test((t.ot_titulo || '').toLowerCase())) return 'montada';
  if (/pint|galvan|lacad|imprim|tratam|acabado/.test(n)) return 'tratada';
  return 'soldada';
}
/* Una tarea por pieza: la tarea (sin empezar ni planificar) se parte en tantas como piezas, con las horas repartidas
   según la medida. Cada copia lleva sus capacidades, recursos, herramientas, el material en proporción y las mismas
   dependencias (antes y después). Así cada tramo se planifica por su lado. */
async function partirPorPiezas(tareaId, piezaIds, usuario) {
  return tx(async (c) => {
    const { rows: [t] } = await c.query('SELECT t.*, o.partida_id, o.titulo AS ot_titulo FROM tareas t JOIN ordenes o ON o.id = t.orden_id WHERE t.id = $1 FOR UPDATE', [tareaId]);
    if (!t) throw fallo(404, 'Tarea no encontrada');
    if (t.estado !== 'pendiente') throw fallo(409, 'La tarea ya ha empezado: no se parte');
    const { rows: [pl] } = await c.query('SELECT count(*)::int AS n FROM tramos WHERE tarea_id = $1', [tareaId]);
    if (pl.n) throw fallo(409, 'La tarea está planificada: quítala del cuadrante antes de partirla');
    const { rows: ps } = await c.query(`SELECT id, marca, ubicacion, COALESCE(medida, 0)::float AS medida FROM piezas WHERE activa AND partida_id = $1 AND ($2::int[] IS NULL AND COALESCE(medida, 0) > 0 AND estado <> 'montada'
        AND NOT EXISTS (SELECT 1 FROM tarea_piezas tp WHERE tp.pieza_id = piezas.id AND tp.paso = $3) OR id = ANY($2)) ORDER BY marca, n`,
      [t.partida_id, piezaIds?.length ? piezaIds : null, pasoDe(t)]);
    if (ps.length < 2) throw fallo(400, 'Hacen falta al menos dos piezas en la partida para partir la tarea');
    const total = ps.reduce((s, p) => s + p.medida, 0);
    const parte = (p) => (total > 0 ? p.medida / total : 1 / ps.length);
    const h = Number(t.duracion_h) || 0; const h0 = Number(t.duracion_inicial_h) || h;
    const redondear = (x) => Math.max(0.5, Math.round(x * 2) / 2);
    const horas = ps.map((p) => redondear(h * parte(p)));
    // la última se queda con lo que falte, para que la suma sea la de la tarea original
    horas[horas.length - 1] = Math.max(0.5, Math.round((h - horas.slice(0, -1).reduce((x, y) => x + y, 0)) * 2) / 2);
    const corto = (m) => String(m).replace(/^[0-9A-Z]+-(?=[A-Z]+\d+$)/, '');
    const nombreDe = (p) => `${t.nombre} · ${corto(p.marca)}${p.ubicacion ? ` (${p.ubicacion})` : ''}`.slice(0, 120);
    const escalar = (d, f) => (Array.isArray(d) ? d.map((x) => (x && typeof x === 'object' && Number.isFinite(Number(x.cantidad)) ? { ...x, cantidad: Math.round(Number(x.cantidad) * f * 1000) / 1000 } : x)) : d);
    const paso = pasoDe(t);
    // hueco en el orden de la OT para las copias
    await c.query('UPDATE tareas SET orden_en_of = orden_en_of + $3 WHERE orden_id = $1 AND orden_en_of > $2', [t.orden_id, t.orden_en_of, ps.length - 1]);
    const copiar = async (tabla, deId, aId) => {
      const { rows: cols } = await c.query(`SELECT column_name FROM information_schema.columns WHERE table_name = $1 AND column_name NOT IN ('tarea_id') AND (column_default IS NULL OR column_default NOT LIKE 'nextval%')`, [tabla]);
      const lista = cols.map((x) => x.column_name).join(', ');
      await c.query(`INSERT INTO ${tabla} (tarea_id${lista ? `, ${lista}` : ''}) SELECT $2${lista ? `, ${lista}` : ''} FROM ${tabla} WHERE tarea_id = $1`, [deId, aId]);
    };
    const ids = [];
    for (const [i, p] of ps.entries()) {
      const f = parte(p);
      let id = t.id;
      if (i === 0) {
        await c.query('UPDATE tareas SET nombre = $2, duracion_h = $3, duracion_inicial_h = $4, desglose = $5, actualizado = now(), actualizado_por = $6 WHERE id = $1',
          [t.id, nombreDe(p), horas[i], redondear(h0 * f), JSON.stringify(escalar(t.desglose, f)), usuario.id]);
      } else {
        const { rows: [n] } = await c.query(`INSERT INTO tareas (orden_id, nombre, duracion_h, duracion_inicial_h, operarios_req, linea_id, orden_en_of, notas, extra, actualizado_por, desglose, proveedor_id, ext_en_obra)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
          [t.orden_id, nombreDe(p), horas[i], redondear(h0 * f), t.operarios_req, t.linea_id, t.orden_en_of + i, t.notas, t.extra, usuario.id, JSON.stringify(escalar(t.desglose, f)), t.proveedor_id, t.ext_en_obra]);
        id = n.id;
        for (const tb of ['tarea_capacidades', 'tarea_requisitos', 'tarea_requisitos_tipo', 'tarea_herramienta']) await copiar(tb, t.id, id);
        await c.query('INSERT INTO tarea_dependencias (tarea_id, depende_de_id, espera_h, nota) SELECT $2, depende_de_id, espera_h, nota FROM tarea_dependencias WHERE tarea_id = $1', [t.id, id]);
        await c.query('INSERT INTO tarea_dependencias (tarea_id, depende_de_id, espera_h, nota) SELECT tarea_id, $2, espera_h, nota FROM tarea_dependencias WHERE depende_de_id = $1 ON CONFLICT DO NOTHING', [t.id, id]);
        // el material de la tarea, en proporción
        await c.query(`INSERT INTO tarea_material (escandallo_id, tarea_id, cantidad, creado_por, importada) SELECT escandallo_id, $2, round((cantidad * $3)::numeric, 3), $4, importada FROM tarea_material WHERE tarea_id = $1`, [t.id, id, f, usuario.id]);
      }
      await c.query('INSERT INTO tarea_piezas (tarea_id, pieza_id, paso) VALUES ($1,$2,$3) ON CONFLICT (tarea_id, pieza_id) DO UPDATE SET paso = EXCLUDED.paso', [id, p.id, paso]);
      ids.push(id);
    }
    // el material que se queda la primera: su parte (después de copiarlo a las demás)
    await c.query('UPDATE tarea_material SET cantidad = round((cantidad * $2)::numeric, 3) WHERE tarea_id = $1', [t.id, parte(ps[0])]);
    await c.query('INSERT INTO historial (usuario_id, tarea_id, accion, detalle) VALUES ($1,$2,$3,$4)', [usuario.id, t.id, 'partida por piezas', JSON.stringify({ tareas: ids, piezas: ps.map((p) => p.marca) })]);
    return { tareas: ids, partida_id: t.partida_id };
  });
}

// enlaza piezas a una tarea (el paso sale de la tarea: planos, taller, pintura o montaje)
async function enlazar(tareaId, piezaIds) {
  const { rows: [t] } = await query('SELECT t.nombre, o.titulo AS ot_titulo FROM tareas t JOIN ordenes o ON o.id = t.orden_id WHERE t.id = $1', [tareaId]);
  if (!t) return;
  await query(`INSERT INTO tarea_piezas (tarea_id, pieza_id, paso) SELECT $1, unnest($2::int[]), $3 ON CONFLICT DO NOTHING`, [tareaId, piezaIds, pasoDe(t)]);
}
async function alReabrirCert(certId) { await query('UPDATE piezas SET cert_id = NULL WHERE cert_id = $1', [certId]); }

function montar(app, asyncH) {
  const ver = auth.permiso('logistica', 'compras', 'escandallo', 'planificar', 'proyectos', 'mi_dia', 'costes', 'certificar');
  const definir = auth.permiso('proyectos', 'escandallo', 'planificar');
  const entregar = auth.permiso('logistica', 'planificar', 'proyectos');
  const evento = (c, piezaId, que, extra = {}, usuarioId) => c.query(
    `INSERT INTO pieza_eventos (pieza_id, estado, que, nota, soldador, wps, usuario_id) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [piezaId, extra.estado || null, que, extra.nota || null, extra.soldador || null, extra.wps || null, usuarioId]);

  // piezas de un proyecto o de una OT
  app.get('/api/partidas/:id(\\d+)/piezas', ver, asyncH(async (req, res) => res.json(await dePartida(Number(req.params.id)))));
  // { piezas: [{ubicacion, medida}] } · { desde: 'presupuesto' } · { partir: n } (n piezas iguales de lo contratado)
  app.post('/api/partidas/:id(\\d+)/piezas', definir, asyncH(async (req, res) => {
    const id = Number(req.params.id); const b = req.body || {};
    let lista = Array.isArray(b.piezas) ? b.piezas : null;
    if (b.desde === 'presupuesto') {
      const { rows: [pa] } = await query('SELECT * FROM partidas WHERE id = $1', [id]);
      if (!pa) throw fallo(404, 'Partida no encontrada');
      lista = await medicionPresupuesto(pa);
    }
    if (numero(b.partir) > 0) {
      const { rows: [pa] } = await query('SELECT * FROM partidas WHERE id = $1', [id]);
      const tot = numero(pa?.cert_medicion) ?? numero(pa?.extra?.cantidad);
      if (!tot) throw fallo(400, 'La partida no tiene medición contratada para partirla');
      const n = Math.min(200, Math.round(numero(b.partir)));
      lista = Array.from({ length: n }, (_, i) => ({ medida: i < n - 1 ? r3(tot / n) : r3(tot - r3(tot / n) * (n - 1)) }));
    }
    if (!lista?.length) lista = [{ medida: 0 }];
    res.status(201).json(await crearEnPartida(id, lista, req.usuario));
  }));
  // qué piezas cubre una tarea: { ids: [...] } (sustituye) ; el paso (soldada/tratada/montada) se deduce de la tarea si no se dice
  app.put('/api/tareas/:id(\\d+)/piezas', definir, asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const { rows: [t] } = await query('SELECT t.nombre, o.partida_id, o.titulo AS ot_titulo FROM tareas t JOIN ordenes o ON o.id = t.orden_id WHERE t.id = $1', [id]);
    if (!t) throw fallo(404, 'Tarea no encontrada');
    const paso = ['planos', 'soldada', 'tratada', 'montada'].includes(req.body?.paso) ? req.body.paso : pasoDe(t);
    const ids = (req.body?.ids || []).map(Number).filter(Boolean);
    await tx(async (c) => {
      await c.query('DELETE FROM tarea_piezas WHERE tarea_id = $1', [id]);
      if (ids.length) await c.query(`INSERT INTO tarea_piezas (tarea_id, pieza_id, paso) SELECT $1, id, $3 FROM piezas WHERE id = ANY($2) AND activa AND partida_id = $4`, [id, ids, paso, t.partida_id]);
    });
    res.json(t.partida_id ? await dePartida(t.partida_id) : { ok: true });
  }));
  /* El operario marca un tramo hecho en su tarea (Mi día): queda quién y cuándo y la pieza avanza al paso de la tarea
     (montaje → montada, taller → soldada, pintura → tratada; planos solo se apunta). Desmarcar lo deja como estaba. */
  app.post('/api/tareas/:id(\\d+)/piezas/:pid(\\d+)/hecho', auth.permiso('mi_dia', 'proyectos', 'planificar', 'supervisar'), asyncH(async (req, res) => {
    const tid = Number(req.params.id); const pid = Number(req.params.pid); const hecho = req.body?.hecho !== false;
    const u = req.usuario;
    const ok = ['proyectos', 'planificar', 'supervisar'].some((k) => auth.tiene(u, k))
      || (u.recurso_id && (await query(`SELECT 1 FROM tramos x JOIN tramo_asignaciones a ON a.tramo_id = x.id WHERE x.tarea_id = $1 AND a.recurso_id = $2 LIMIT 1`, [tid, u.recurso_id])).rows.length);
    if (!ok) throw fallo(403, 'Solo quien hace la tarea (o su encargado) marca sus piezas');
    const out = await tx(async (c) => {
      const { rows: [l] } = await c.query(`SELECT tp.*, pz.estado AS pieza_estado, pz.cert_id, pz.marca, pr.exc, t.codigo AS tarea_codigo
          FROM tarea_piezas tp JOIN piezas pz ON pz.id = tp.pieza_id JOIN proyectos pr ON pr.id = pz.proyecto_id JOIN tareas t ON t.id = tp.tarea_id
         WHERE tp.tarea_id = $1 AND tp.pieza_id = $2 FOR UPDATE OF tp`, [tid, pid]);
      if (!l) throw fallo(404, 'Esa pieza no está en esta tarea');
      if (l.cert_id) throw fallo(409, 'Ya está certificada');
      const orden = ESTADOS; const avanza = orden.includes(l.paso) && orden.indexOf(l.pieza_estado) < orden.indexOf(l.paso);
      if (hecho) {
        if (l.paso === 'montada' && l.exc && l.pieza_estado !== 'en_obra' && avanza) throw fallo(409, 'Proyecto con EN 1090: la pieza tiene que llegar a obra con su albarán antes de marcarla montada');
        await c.query('UPDATE tarea_piezas SET hecho_en = now(), hecho_por = $3, antes = $4 WHERE tarea_id = $1 AND pieza_id = $2', [tid, pid, u.id, avanza ? l.pieza_estado : null]);
        if (avanza) {
          await c.query(`UPDATE piezas SET estado = $2, montada_en = CASE WHEN $2 = 'montada' THEN current_date ELSE montada_en END WHERE id = $1`, [pid, l.paso]);
          await c.query('INSERT INTO pieza_eventos (pieza_id, estado, que, nota, usuario_id) VALUES ($1,$2,$3,$4,$5)', [pid, l.paso, NOMBRE_ESTADO[l.paso], `Marcada en el móvil (tarea ${l.tarea_codigo})`, u.id]);
        } else if (l.paso === 'planos') {
          await c.query('INSERT INTO pieza_eventos (pieza_id, estado, que, nota, usuario_id) VALUES ($1,$2,$3,$4,$5)', [pid, l.pieza_estado, 'Planos hechos', `Tarea ${l.tarea_codigo}`, u.id]);
        }
      } else {
        await c.query('UPDATE tarea_piezas SET hecho_en = NULL, hecho_por = NULL, antes = NULL WHERE tarea_id = $1 AND pieza_id = $2', [tid, pid]);
        if (l.antes && l.pieza_estado === l.paso) {
          await c.query(`UPDATE piezas SET estado = $2, montada_en = CASE WHEN $2 = 'montada' THEN montada_en ELSE NULL END WHERE id = $1`, [pid, l.antes]);
          await c.query('INSERT INTO pieza_eventos (pieza_id, estado, que, nota, usuario_id) VALUES ($1,$2,$3,$4,$5)', [pid, l.antes, 'Desmarcada', `Tarea ${l.tarea_codigo}`, u.id]);
        }
      }
      return { ok: true };
    });
    res.json(out);
  }));
  app.post('/api/tareas/:id(\\d+)/por-piezas', definir, asyncH(async (req, res) => {
    const r = await partirPorPiezas(Number(req.params.id), (req.body?.piezas || []).map(Number).filter(Boolean), req.usuario);
    res.json({ ...r, ...(await dePartida(r.partida_id)) });
  }));
  app.get('/api/piezas', ver, asyncH(async (req, res) => {
    const orden = Number(req.query.orden_id) || null;
    const proy = Number(req.query.proyecto_id) || null;
    if (!orden && !proy) {
      // proyectos con piezas (para elegir)
      const { rows } = await query(`SELECT pr.id, pr.codigo, pr.nombre, pr.exc, count(pz.id)::int AS n,
          count(*) FILTER (WHERE pz.estado IN ('en_obra', 'montada'))::int AS en_obra
         FROM proyectos pr JOIN piezas pz ON pz.proyecto_id = pr.id AND pz.activa GROUP BY pr.id ORDER BY pr.codigo DESC`);
      return res.json({ proyectos: rows, estados: NOMBRE_ESTADO, tratamientos: TRATAMIENTOS, exc: EXC });
    }
    const { rows } = await query(`${SQL_PIEZA} WHERE pz.activa AND ${orden ? 'pz.orden_id = $1' : 'pz.proyecto_id = $1'} ORDER BY o.codigo NULLS FIRST, pz.marca, pz.n`, [orden || proy]);
    const ids = rows.map((p) => p.id);
    const { rows: pl } = await query(`SELECT x.pieza_id, l.codigo, COALESCE(l.colada, pa.colada) AS colada FROM pieza_lotes x JOIN lotes l ON l.id = x.lote_id
       LEFT JOIN lotes pa ON pa.id = l.padre_id WHERE x.pieza_id = ANY($1)`, [ids]);
    for (const p of rows) p.lotes = pl.filter((x) => x.pieza_id === p.id);
    let proyecto = null;
    const pid = proy || rows[0]?.proyecto_id || (orden ? (await query('SELECT proyecto_id FROM ordenes WHERE id = $1', [orden])).rows[0]?.proyecto_id : null);
    if (pid) proyecto = (await query('SELECT id, codigo, nombre, exc FROM proyectos WHERE id = $1', [pid])).rows[0];
    const { rows: entregas } = pid ? await query(`SELECT e.id, e.codigo, e.estado, e.fecha, e.entregado_en, e.receptor, (SELECT count(*)::int FROM piezas p WHERE p.entrega_id = e.id) AS n
       FROM entregas_obra e WHERE e.proyecto_id = $1 ORDER BY e.id DESC`, [pid]) : { rows: [] };
    res.json({ piezas: rows, proyecto, entregas, estados: NOMBRE_ESTADO, tratamientos: TRATAMIENTOS, exc: EXC });
  }));
  app.get('/api/piezas/:id', ver, asyncH(async (req, res) => res.json(await ficha(Number(req.params.id)))));

  // crear: marca × cantidad (una pieza con etiqueta por unidad)
  app.post('/api/piezas', definir, asyncH(async (req, res) => {
    const b = req.body || {};
    const orden = Number(b.orden_id) || null;
    let proyecto = Number(b.proyecto_id) || null;
    if (orden) proyecto = (await query('SELECT proyecto_id FROM ordenes WHERE id = $1', [orden])).rows[0]?.proyecto_id;
    if (!proyecto) throw fallo(400, 'Falta el proyecto');
    const marca = limpiarMarca(b.marca);
    if (!marca) throw fallo(400, 'Pon la marca de la pieza (la del plano, p. ej. ESC-02)');
    const nombre = String(b.nombre || '').trim().slice(0, 120) || marca;
    const cant = Math.min(Math.max(Number(b.cantidad) || 1, 1), 200);
    const trat = TRATAMIENTOS[b.tratamiento] ? b.tratamiento : 'ninguno';
    const peso = Number(String(b.peso_kg ?? '').replace(',', '.')) || null;
    const creadas = await tx(async (c) => {
      const { rows: [pr] } = await c.query('SELECT codigo FROM proyectos WHERE id = $1', [proyecto]);
      const { rows: [{ ya }] } = await c.query('SELECT COALESCE(max(n), 0)::int AS ya FROM piezas WHERE proyecto_id = $1 AND marca = $2', [proyecto, marca]);
      const ids = [];
      for (let i = 1; i <= cant; i++) {
        const n = ya + i;
        const codigo = `PZ-${numProyecto(pr.codigo, proyecto)}-${marca.replace(/[.\-]/g, '')}-${n}`;
        const { rows: [p] } = await c.query(
          `INSERT INTO piezas (codigo, proyecto_id, orden_id, plano_id, marca, nombre, n, de, tratamiento, peso_kg, creado_por) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
          [codigo, proyecto, orden, Number(b.plano_id) || null, marca, nombre, n, ya + cant, trat, peso, req.usuario.id]);
        await evento(c, p.id, 'Creada', {}, req.usuario.id);
        ids.push(p.id);
      }
      await c.query('UPDATE piezas SET de = $3 WHERE proyecto_id = $1 AND marca = $2', [proyecto, marca, ya + cant]);
      return ids;
    });
    res.status(201).json({ ids: creadas });
  }));
  // una pieza por cada plano de fabricación de la OT que aún no tiene
  app.post('/api/piezas/desde-planos', definir, asyncH(async (req, res) => {
    const orden = Number(req.body?.orden_id);
    const { rows } = await query(`SELECT p.id, p.codigo, p.titulo FROM planos p JOIN ordenes o ON o.id = $1
       WHERE p.activo AND p.orden_id = $1 AND p.tipo IN ('fabricacion', 'despiece') AND p.codigo IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM piezas z WHERE z.plano_id = p.id AND z.activa)`, [orden]);
    res.json({ planos: rows });
  }));
  app.put('/api/piezas/:id', definir, asyncH(async (req, res) => {
    const b = req.body || {};
    const id = Number(req.params.id);
    if ('medida' in b || 'ubicacion' in b) {
      const { rows: [x] } = await query('SELECT cert_id FROM piezas WHERE id = $1', [id]);
      if (x?.cert_id && 'medida' in b) throw fallo(409, 'Ya está certificada: su medida no se cambia (reabre la certificación)');
      if ('medida' in b) await query('UPDATE piezas SET medida = $2 WHERE id = $1', [id, Number(String(b.medida ?? '').replace(',', '.')) || 0]);
      if ('ubicacion' in b) await query('UPDATE piezas SET ubicacion = $2 WHERE id = $1', [id, String(b.ubicacion || '').trim().slice(0, 200) || null]);
    }
    await query(`UPDATE piezas SET nombre = COALESCE($2, nombre), tratamiento = COALESCE($3, tratamiento), peso_kg = CASE WHEN $5 THEN $4 ELSE peso_kg END,
       plano_id = CASE WHEN $7 THEN $6 ELSE plano_id END, notas = COALESCE($8, notas) WHERE id = $1`,
      [id, b.nombre ? String(b.nombre).slice(0, 120) : null, TRATAMIENTOS[b.tratamiento] ? b.tratamiento : null,
        Number(String(b.peso_kg ?? '').replace(',', '.')) || null, b.peso_kg !== undefined, Number(b.plano_id) || null, b.plano_id !== undefined, b.notas ?? null]);
    res.json(await ficha(id));
  }));
  app.delete('/api/piezas/:id', definir, asyncH(async (req, res) => {
    const { rows } = await query(`UPDATE piezas SET activa = FALSE WHERE id = $1 AND estado = 'pendiente' AND entrega_id IS NULL AND cert_id IS NULL RETURNING id`, [Number(req.params.id)]);
    if (!rows.length) throw fallo(409, 'Solo se quita una pieza que no ha empezado');
    res.json({ ok: true });
  }));

  // avanzar: {estado, soldador, wps, nota, lotes: [ids]}
  app.post('/api/piezas/:id/estado', ver, asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const b = req.body || {};
    const est = String(b.estado || '');
    if (!ESTADOS.includes(est) || est === 'en_obra') throw fallo(400, 'Paso no válido');
    await tx(async (c) => {
      const { rows: [p] } = await c.query('SELECT * FROM piezas WHERE id = $1 AND activa FOR UPDATE', [id]);
      if (!p) throw fallo(404, 'Esa pieza no existe');
      if (p.cert_id) throw fallo(409, 'Ya está certificada: reabre la certificación para corregirla');
      // con trazabilidad EN 1090 (el proyecto tiene clase de ejecución) se exige el albarán y el lote; sin ella, se marca y ya
      const { rows: [pr] } = await c.query('SELECT exc FROM proyectos WHERE id = $1', [p.proyecto_id]);
      const traza = !!pr?.exc;
      if (est === 'montada' && p.estado !== 'en_obra' && traza) throw fallo(409, 'Antes tiene que llegar a obra con un albarán');
      if (est !== 'montada') await c.query('UPDATE piezas SET montada_en = NULL WHERE id = $1', [id]);
      if (est === 'montada') await c.query('UPDATE piezas SET montada_en = COALESCE($2::date, current_date) WHERE id = $1', [id, /^\d{4}-\d{2}-\d{2}$/.test(String(b.fecha || '')) ? b.fecha : null]);
      for (const l of (b.lotes || []).map(Number).filter(Boolean)) await c.query('INSERT INTO pieza_lotes (pieza_id, lote_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [id, l]);
      if (est === 'cortada' && traza) {
        const { rows: n } = await c.query('SELECT count(*)::int AS n FROM pieza_lotes WHERE pieza_id = $1', [id]);
        if (!n[0].n) throw fallo(400, 'Di de qué material (lote) sale la pieza');
      }
      let soldador = null;
      if (est === 'soldada') {
        soldador = String(b.soldador || '').trim() || (req.usuario.recurso_id ? (await c.query('SELECT nombre FROM recursos WHERE id = $1', [req.usuario.recurso_id])).rows[0]?.nombre : req.usuario.nombre);
        await c.query('UPDATE piezas SET soldador = $2, wps = $3 WHERE id = $1', [id, soldador, String(b.wps || '').trim().slice(0, 40) || null]);
      }
      await c.query('UPDATE piezas SET estado = $2 WHERE id = $1', [id, est]);
      await evento(c, id, NOMBRE_ESTADO[est], { estado: est, nota: b.nota, soldador, wps: b.wps }, req.usuario.id);
    });
    res.json(await ficha(id));
  }));
  // añadir material (lote) o una foto / nota
  app.post('/api/piezas/:id/lotes', ver, asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const l = Number(req.body?.lote_id);
    await tx(async (c) => {
      await c.query('INSERT INTO pieza_lotes (pieza_id, lote_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [id, l]);
      const { rows: [x] } = await c.query('SELECT codigo FROM lotes WHERE id = $1', [l]);
      await evento(c, id, `Material ${x?.codigo || ''}`, {}, req.usuario.id);
    });
    res.json(await ficha(id));
  }));
  app.post('/api/piezas/:id/nota', ver, asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const b = req.body || {};
    await tx(async (c) => {
      if (Array.isArray(b.archivos) && b.archivos.length) await archivos.enlazar(c, b.archivos, 'pieza', id, req.usuario.id);
      await evento(c, id, b.archivos?.length ? '📷 Foto' : 'Nota', { nota: b.nota }, req.usuario.id);
    });
    res.json(await ficha(id));
  }));

  app.put('/api/piezas/proyecto/:id/exc', definir, asyncH(async (req, res) => {
    const exc = EXC.includes(req.body?.exc) ? req.body.exc : null;
    await query('UPDATE proyectos SET exc = $2 WHERE id = $1', [Number(req.params.id), exc]);
    res.json({ ok: true });
  }));

  app.get('/api/piezas/dossier/:proyecto', auth.permiso('proyectos', 'escandallo', 'planificar', 'logistica', 'compras', 'costes', 'certificar'), asyncH(async (req, res) => {
    const d = await dossier(Number(req.params.proyecto));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(d.nombre)}`);
    res.end(d.buf);
  }));

  /* --- albaranes de entrega a obra --- */
  app.post('/api/entregas-obra', entregar, asyncH(async (req, res) => {
    const pid = Number(req.body?.proyecto_id);
    const e = await tx(async (c) => {
      const anio = new Date().getFullYear();
      const { rows: [{ n }] } = await c.query(`SELECT COALESCE(max(substring(codigo from '\\d+$')::int), 0) + 1 AS n FROM entregas_obra WHERE codigo LIKE $1`, [`ALB-${anio}-%`]);
      return (await c.query(`INSERT INTO entregas_obra (codigo, proyecto_id, fecha, transporte, notas, creado_por) VALUES ($1,$2,(now() AT TIME ZONE 'Europe/Madrid')::date,$3,$4,$5) RETURNING id`,
        [`ALB-${anio}-${String(n).padStart(4, '0')}`, pid, req.body?.transporte || null, req.body?.notas || null, req.usuario.id])).rows[0];
    });
    res.status(201).json(await fichaEntrega(e.id));
  }));
  app.get('/api/entregas-obra/:id', ver, asyncH(async (req, res) => res.json(await fichaEntrega(Number(req.params.id)))));
  app.put('/api/entregas-obra/:id', entregar, asyncH(async (req, res) => {
    const b = req.body || {};
    await query('UPDATE entregas_obra SET transporte = COALESCE($2, transporte), notas = COALESCE($3, notas), fecha = COALESCE($4, fecha) WHERE id = $1 AND estado = \'preparando\'',
      [Number(req.params.id), b.transporte ?? null, b.notas ?? null, b.fecha || null]);
    res.json(await fichaEntrega(Number(req.params.id)));
  }));
  // añadir o quitar piezas (por id o por código escaneado)
  app.post('/api/entregas-obra/:id/piezas', entregar, asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const b = req.body || {};
    await tx(async (c) => {
      const { rows: [e] } = await c.query('SELECT * FROM entregas_obra WHERE id = $1 FOR UPDATE', [id]);
      if (!e || e.estado !== 'preparando') throw fallo(409, 'Ese albarán ya está entregado');
      const { rows: pz } = b.codigo
        ? await c.query('SELECT * FROM piezas WHERE upper(codigo) = upper($1) AND activa', [String(b.codigo).trim()])
        : await c.query('SELECT * FROM piezas WHERE id = ANY($1) AND activa', [(b.ids || []).map(Number)]);
      if (!pz.length) throw fallo(404, 'No es una pieza');
      for (const p of pz) {
        if (b.quitar) { await c.query('UPDATE piezas SET entrega_id = NULL WHERE id = $1 AND entrega_id = $2', [p.id, id]); continue; }
        if (p.proyecto_id !== e.proyecto_id) throw fallo(409, `${p.codigo} es de otro proyecto`);
        if (['en_obra', 'montada'].includes(p.estado)) throw fallo(409, `${p.codigo} ya está en obra`);
        if (p.entrega_id && p.entrega_id !== id) throw fallo(409, `${p.codigo} ya va en otro albarán`);
        // a obra solo lo terminado: soldada y, si lleva tratamiento, tratada
        const listo = p.tratamiento === 'ninguno' ? ['soldada', 'tratada'] : ['tratada'];
        if (!listo.includes(p.estado) && !b.forzar) throw fallo(409, `${p.codigo} aún no está terminada (${NOMBRE_ESTADO[p.estado].toLowerCase()})`);
        await c.query('UPDATE piezas SET entrega_id = $2 WHERE id = $1', [p.id, id]);
      }
    });
    res.json(await fichaEntrega(id));
  }));
  app.post('/api/entregas-obra/:id/entregar', entregar, asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const b = req.body || {};
    if (!String(b.receptor || '').trim()) throw fallo(400, 'Pon quién lo recibe en obra');
    await tx(async (c) => {
      const { rows: [e] } = await c.query('SELECT * FROM entregas_obra WHERE id = $1 FOR UPDATE', [id]);
      if (!e || e.estado !== 'preparando') throw fallo(409, 'Ese albarán ya está entregado');
      const { rows: pz } = await c.query('SELECT id FROM piezas WHERE entrega_id = $1', [id]);
      if (!pz.length) throw fallo(400, 'El albarán no lleva piezas');
      await c.query(`UPDATE entregas_obra SET estado = 'entregado', receptor = $2, receptor_dni = $3, entregado_en = now(), entregado_por = $4 WHERE id = $1`,
        [id, String(b.receptor).trim().slice(0, 120), String(b.receptor_dni || '').trim().slice(0, 20) || null, req.usuario.id]);
      for (const p of pz) {
        await c.query(`UPDATE piezas SET estado = 'en_obra' WHERE id = $1`, [p.id]);
        await evento(c, p.id, `En obra · ${e.codigo}`, { estado: 'en_obra', nota: `Recibió ${b.receptor}` }, req.usuario.id);
      }
    });
    res.json(await fichaEntrega(id));
  }));
  app.get('/api/entregas-obra/:id/pdf', ver, asyncH(async (req, res) => {
    const doc = await pdfEntrega(Number(req.params.id));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="albaran-entrega.pdf"');
    doc.pipe(res); doc.end();
  }));
}

module.exports = { migrar, montar, ficha, fichaEntrega, datosEtiquetas, dePartida, crearEnPartida, enlazar, alAprobarCert, alReabrirCert, ESTADOS, NOMBRE_ESTADO, TRATAMIENTOS };
