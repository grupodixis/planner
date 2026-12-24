// Planos y documentos de los proyectos y las OT (diseño: docs/diseno-planos.md)
//  · Los sube Oficina Técnica (permiso proyectos o escandallo), varios PDF a la vez.
//  · Cada plano tiene revisiones (Rev. 1, 2, 3… o la letra que traiga el nombre); el operario ve siempre la vigente.
//  · Del proyecto (salen en todas sus OT) o de una OT, y dentro de la OT para todas sus tareas o para algunas.
//  · Los PDF van a disco; las páginas se pasan a PNG (MuPDF) para verlas en el móvil, también sin cobertura.
//  · «Visto»: el operario no puede apuntar «Hecho» / «En parte» sin haber abierto la revisión vigente.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { query, tx } = require('./db');
const auth = require('./auth');
const notif = require('./notificaciones');

const fallo = (status, msg) => Object.assign(new Error(msg), { status });
const DIR = path.join(process.env.ARCHIVOS_DIR || path.join(__dirname, '..', 'datos-archivos'), 'planos');
const MAX = 60 * 1024 * 1024;
const TIPOS = { fabricacion: 'Fabricación', despiece: 'Despiece', montaje: 'Montaje', ficha: 'Ficha técnica', otro: 'Otro' };
const IMAGEN = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const LADO = 2600;   // píxeles del lado largo de cada página para el móvil

const esDisenoSql = (c) => `${c} ~* 'dise[ñn]|oficina t[eé]cnica|ingenier|planos|despiece'`;
const MIGRACIONES = [
  `CREATE TABLE IF NOT EXISTS planos (
     id SERIAL PRIMARY KEY,
     proyecto_id INT NOT NULL REFERENCES proyectos(id) ON DELETE CASCADE,
     orden_id INT REFERENCES ordenes(id) ON DELETE CASCADE,
     tareas INT[] NOT NULL DEFAULT '{}',
     codigo TEXT, titulo TEXT NOT NULL, tipo TEXT NOT NULL DEFAULT 'fabricacion',
     activo BOOLEAN NOT NULL DEFAULT TRUE, orden INT NOT NULL DEFAULT 0,
     creado_por INT REFERENCES usuarios(id) ON DELETE SET NULL, creado TIMESTAMPTZ NOT NULL DEFAULT now(),
     actualizado TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE INDEX IF NOT EXISTS planos_orden ON planos (orden_id) WHERE activo`,
  `CREATE INDEX IF NOT EXISTS planos_proyecto ON planos (proyecto_id) WHERE activo`,
  `CREATE TABLE IF NOT EXISTS plano_revisiones (
     id SERIAL PRIMARY KEY, plano_id INT NOT NULL REFERENCES planos(id) ON DELETE CASCADE,
     rev INT NOT NULL, rev_txt TEXT NOT NULL, nota TEXT, ruta TEXT NOT NULL, nombre TEXT, tipo_mime TEXT NOT NULL DEFAULT 'application/pdf',
     bytes INT, paginas INT, huella TEXT,
     creado_por INT REFERENCES usuarios(id) ON DELETE SET NULL, creado TIMESTAMPTZ NOT NULL DEFAULT now(),
     UNIQUE (plano_id, rev))`,
  `CREATE TABLE IF NOT EXISTS plano_vistos (
     revision_id INT NOT NULL REFERENCES plano_revisiones(id) ON DELETE CASCADE,
     usuario_id INT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
     visto_en TIMESTAMPTZ NOT NULL DEFAULT now(), PRIMARY KEY (revision_id, usuario_id))`,
  // los planos de una OT de diseño son para toda su partida: salen también en fabricación y montaje
  `ALTER TABLE planos ADD COLUMN IF NOT EXISTS partida_id INT REFERENCES partidas(id) ON DELETE SET NULL, ADD COLUMN IF NOT EXISTS paquete_clave TEXT`,
  /* ¿Lo que sale de la OT «dis» llega a la OT «ot»? A las de su partida; y si en su partida no se fabrica ni se monta nada (el diseño va
     aparte, o no tiene partida), a todo el proyecto. «exige»: solo si «dis» es de diseño (los PDF sueltos). */
  `CREATE OR REPLACE FUNCTION diseno_llega(dis INT, ot INT, exige BOOLEAN) RETURNS BOOLEAN LANGUAGE sql STABLE AS $f$
     SELECT EXISTS (SELECT 1 FROM ordenes d JOIN ordenes o ON o.id = ot WHERE d.id = dis AND d.id <> o.id AND d.proyecto_id = o.proyecto_id AND (NOT exige OR ${esDisenoSql('d.titulo')})
       AND (d.partida_id = o.partida_id OR NOT EXISTS (SELECT 1 FROM ordenes h WHERE h.partida_id = d.partida_id AND h.id <> d.id AND NOT COALESCE(h.baja_presupuesto, FALSE)
         AND h.titulo !~* 'dise[ñn]|oficina t[eé]cnica|ingenier|planos|despiece|toma de|replanteo|visita|gesti[oó]n'))) $f$`,
  `UPDATE planos p SET partida_id = o.partida_id FROM ordenes o WHERE o.id = p.orden_id AND p.partida_id IS NULL AND o.partida_id IS NOT NULL AND ${esDisenoSql('o.titulo')}`,
];
async function migrar() { for (const sql of MIGRACIONES) await query(sql); }

/* ---------- nombre del archivo → nº de plano, revisión y título ---------- */
function deNombre(nombre) {
  let base = String(nombre || 'documento').replace(/\.[a-z0-9]{2,5}$/i, '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  let rev = null;
  const mr = base.match(/(?:^|[\s\-.(])(?:rev(?:isi[oó]n)?|r)\s*[.\-]?\s*([a-z]|\d{1,2})(?=$|[\s\-.)])/i);
  if (mr) { rev = mr[1].toUpperCase(); base = (base.slice(0, mr.index) + base.slice(mr.index + mr[0].length)).replace(/\s+/g, ' ').trim(); }
  let codigo = null;
  const mc = base.match(/^([a-z]{1,6}[\s\-.]?\d{1,4}(?:[\-.]\d{1,3})?)(?=$|[\s\-])/i);
  if (mc) { codigo = mc[1].toUpperCase().replace(/\s/, '-'); base = base.slice(mc[0].length).replace(/^[\s\-.]+/, '').trim(); }
  return { codigo, rev, titulo: base || codigo || 'Documento' };
}

/* ---------- disco y páginas ---------- */
let mupdf = null;
const cargarMupdf = async () => (mupdf ||= await import('mupdf'));
const dirRev = (planoId, rev) => path.join(DIR, String(planoId), `r${rev}`);

async function contarPaginas(buf) {
  const m = await cargarMupdf();
  const d = m.Document.openDocument(buf, 'application/pdf'); try { return d.countPages(); } finally { d.destroy?.(); }
}
// PNG de la página n (desde 1), guardado en disco la primera vez
async function pagina(r, n) {
  const dir = path.dirname(r.ruta);
  if (IMAGEN[r.tipo_mime]) return { ruta: r.ruta, tipo: r.tipo_mime };
  const destino = path.join(dir, `p${n}.png`);
  if (!fs.existsSync(destino)) {
    const m = await cargarMupdf();
    const doc = m.Document.openDocument(fs.readFileSync(r.ruta), 'application/pdf');
    const total = doc.countPages();
    if (n < 1 || n > total) throw fallo(404, 'No hay esa página');
    const pg = doc.loadPage(n - 1);
    const [x0, y0, x1, y1] = pg.getBounds();
    const escala = Math.min(4, LADO / Math.max(x1 - x0, y1 - y0, 1));
    const pix = pg.toPixmap(m.Matrix.scale(escala, escala), m.ColorSpace.DeviceRGB, false, true);
    const tmp = `${destino}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, Buffer.from(pix.asPNG()));
    fs.renameSync(tmp, destino);
  }
  return { ruta: destino, tipo: 'image/png' };
}
// prepara todas las páginas por detrás (así el móvil las tiene al momento)
const cola = [];
let trabajando = false;
function prepararPaginas(r) {
  cola.push(r);
  if (trabajando) return;
  trabajando = true;
  setImmediate(async () => {
    while (cola.length) {
      const x = cola.shift();
      for (let n = 1; n <= (x.paginas || 1); n++) { await new Promise((ok) => setTimeout(ok, 120)); /* deja paso a los demás entre lámina y lámina */ try { await pagina(x, n); } catch (e) { console.warn('plano página', x.id, n, e.message); break; } }
    }
    trabajando = false;
  });
}

/* ---------- a quién afecta ---------- */
// tareas a las que llega un plano
const SQL_TAREAS_DE = `SELECT t.id FROM tareas t JOIN ordenes o ON o.id = t.orden_id
   WHERE (p.orden_id IS NULL AND o.proyecto_id = p.proyecto_id)
      OR (p.orden_id = o.id AND (cardinality(p.tareas) = 0 OR t.id = ANY(p.tareas)))
      OR (p.orden_id <> o.id AND diseno_llega(p.orden_id, o.id, p.paquete_clave IS NULL))`;
// operarios con ese plano en trabajos de hoy en adelante
async function operariosDe(planoId) {
  const { rows } = await query(
    `SELECT DISTINCT r.id AS recurso_id, r.nombre, u.id AS usuario_id
       FROM planos p, tramos x JOIN tramo_asignaciones a ON a.tramo_id = x.id JOIN recursos r ON r.id = a.recurso_id
       LEFT JOIN usuarios u ON u.recurso_id = r.id AND u.activo
      WHERE p.id = $1 AND r.tipo = 'operario' AND x.fecha >= (now() AT TIME ZONE 'Europe/Madrid')::date AND x.tarea_id IN (${SQL_TAREAS_DE})
      ORDER BY r.nombre`, [planoId]);
  return rows;
}

// Planos vigentes de unas tareas, para Mi día: Map tarea_id → [{…, visto}]
async function deTareas(tareaIds, usuarioId) {
  const mapa = new Map();
  if (!tareaIds.length) return mapa;
  const { rows } = await query(
    `SELECT t.id AS tarea_id, p.id, p.codigo, p.titulo, p.tipo, p.orden_id IS NULL AS de_proyecto,
            v.id AS rev_id, v.rev, v.rev_txt, v.nota, v.paginas, v.tipo_mime, v.creado AS rev_creado,
            EXISTS (SELECT 1 FROM plano_vistos w WHERE w.revision_id = v.id AND w.usuario_id = $2) AS visto,
            (SELECT max(w.revision_id) FROM plano_vistos w JOIN plano_revisiones v2 ON v2.id = w.revision_id
              WHERE v2.plano_id = p.id AND w.usuario_id = $2) IS NOT NULL AS visto_antes
       FROM tareas t JOIN ordenes o ON o.id = t.orden_id
       JOIN planos p ON p.activo AND ((p.orden_id IS NULL AND p.proyecto_id = o.proyecto_id)
                                    OR (p.orden_id = o.id AND (cardinality(p.tareas) = 0 OR t.id = ANY(p.tareas)))
                                    OR (p.orden_id <> o.id AND diseno_llega(p.orden_id, o.id, p.paquete_clave IS NULL)))
       JOIN LATERAL (SELECT * FROM plano_revisiones v WHERE v.plano_id = p.id ORDER BY v.rev DESC LIMIT 1) v ON TRUE
      WHERE t.id = ANY($1)
      ORDER BY (p.orden_id IS NULL), p.orden, p.codigo NULLS LAST, p.titulo`, [tareaIds, usuarioId]);
  for (const r of rows) {
    if (!mapa.has(r.tarea_id)) mapa.set(r.tarea_id, []);
    const { tarea_id: _t, ...resto } = r;
    // «nuevo»: ya había visto una revisión anterior y esta no
    resto.cambio = !r.visto && r.visto_antes;
    mapa.get(r.tarea_id).push(resto);
  }
  return mapa;
}
// planos vigentes de una tarea sin ver por el usuario
async function sinVer(c, tareaId, usuarioId) {
  const m = await deTareas([tareaId], usuarioId);
  return (m.get(tareaId) || []).filter((p) => !p.visto);
}

/* ---------- lista de la oficina ---------- */
async function lista({ proyecto_id, orden_id }) {
  const { rows } = await query(
    `SELECT p.*, (SELECT json_agg(json_build_object('id', v.id, 'rev', v.rev, 'rev_txt', v.rev_txt, 'nota', v.nota, 'nombre', v.nombre,
                     'paginas', v.paginas, 'bytes', v.bytes, 'creado', v.creado, 'por', u.nombre) ORDER BY v.rev DESC)
                  FROM plano_revisiones v LEFT JOIN usuarios u ON u.id = v.creado_por WHERE v.plano_id = p.id) AS revisiones
       FROM planos p
      WHERE p.activo AND p.proyecto_id = $1 AND (p.orden_id IS NULL OR p.orden_id = $2 OR ($2 > 0 AND p.orden_id <> $2 AND diseno_llega(p.orden_id, $2, p.paquete_clave IS NULL)))
      ORDER BY (p.orden_id IS NULL), p.orden, p.codigo NULLS LAST, p.titulo`, [proyecto_id, orden_id || 0]);
  for (const p of rows) {
    p.revisiones ||= [];
    const vig = p.revisiones[0];
    p.de_proyecto = p.orden_id == null;
    p.de_diseno = !!orden_id && p.orden_id != null && p.orden_id !== orden_id;
    if (!vig) continue;
    const [{ rows: vistos }, ops] = await Promise.all([
      query(`SELECT u.nombre, u.recurso_id, w.visto_en FROM plano_vistos w JOIN usuarios u ON u.id = w.usuario_id
              WHERE w.revision_id = $1 ORDER BY w.visto_en`, [vig.id]),
      orden_id || p.orden_id ? operariosDe(p.id) : Promise.resolve([]),
    ]);
    const vistoRec = new Set(vistos.map((v) => v.recurso_id).filter(Boolean));
    p.vistos = vistos.map((v) => ({ nombre: v.nombre, visto_en: v.visto_en }));
    p.sin_ver = ops.filter((o) => !vistoRec.has(o.recurso_id)).map((o) => o.nombre);
  }
  return rows;
}

/* ---------- subir ---------- */
async function guardarRevision(c, planoId, { buf, nombre, tipo, rev_txt, nota, usuarioId }) {
  const { rows: [{ n }] } = await c.query('SELECT COALESCE(max(rev), 0) + 1 AS n FROM plano_revisiones WHERE plano_id = $1', [planoId]);
  const huella = crypto.createHash('sha256').update(buf).digest('hex');
  const { rows: ya } = await c.query(
    `SELECT rev_txt FROM plano_revisiones WHERE plano_id = $1 ORDER BY rev DESC LIMIT 1`, [planoId]);
  const { rows: igual } = await c.query(`SELECT 1 FROM plano_revisiones WHERE plano_id = $1 AND huella = $2 AND rev = $3 - 1`, [planoId, huella, n]);
  if (igual.length) throw fallo(409, `Es el mismo archivo que la revisión vigente (${ya[0].rev_txt})`);
  const dir = dirRev(planoId, n);
  fs.mkdirSync(dir, { recursive: true });
  const ruta = path.join(dir, `original.${IMAGEN[tipo] || 'pdf'}`);
  fs.writeFileSync(ruta, buf);
  let paginas = 1;
  if (!IMAGEN[tipo]) {
    try { paginas = await contarPaginas(buf); } catch { fs.rmSync(dir, { recursive: true, force: true }); throw fallo(400, `${nombre}: no es un PDF válido`); }
  }
  const { rows: [r] } = await c.query(
    `INSERT INTO plano_revisiones (plano_id, rev, rev_txt, nota, ruta, nombre, tipo_mime, bytes, paginas, huella, creado_por)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
    [planoId, n, String(rev_txt || n).slice(0, 10), nota ? String(nota).slice(0, 500) : null, ruta, nombre, tipo, buf.length, paginas, huella, usuarioId]);
  await c.query('UPDATE planos SET actualizado = now() WHERE id = $1', [planoId]);
  return r;
}

function avisarCambio(planoId, rev) {
  setImmediate(async () => {
    try {
      const { rows: [p] } = await query(`SELECT p.codigo, p.titulo, o.codigo AS ot FROM planos p LEFT JOIN ordenes o ON o.id = p.orden_id WHERE p.id = $1`, [planoId]);
      const ops = await operariosDe(planoId);
      const nombre = [p.codigo, p.titulo].filter(Boolean).join(' ');
      await notif.avisar(ops.map((o) => o.usuario_id), 'plano', {
        titulo: rev.rev > 1 ? `📐 ${nombre} cambia a Rev. ${rev.rev_txt}` : `📐 Plano nuevo: ${nombre}`,
        cuerpo: `${p.ot ? `OT ${p.ot}` : 'Del proyecto'}${rev.nota ? ` · ${rev.nota}` : ''}. Míralo antes de seguir.`,
        url: '/mi-dia.html', tag: `plano-${planoId}`,
      });
    } catch (e) { console.warn('aviso plano', e.message); }
  });
}

/* ---------- rutas ---------- */
function montar(app, asyncH) {
  const editar = auth.permiso('proyectos', 'escandallo');
  const crudo = express.raw({ type: () => true, limit: MAX });
  const leerArchivo = (req) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw fallo(400, 'Archivo vacío');
    const nombre = req.headers['x-nombre'] ? decodeURIComponent(String(req.headers['x-nombre'])).slice(0, 200) : 'documento.pdf';
    let tipo = String(req.headers['content-type'] || '').split(';')[0].trim();
    if (!IMAGEN[tipo] && tipo !== 'application/pdf') tipo = /\.pdf$/i.test(nombre) ? 'application/pdf' : /\.jpe?g$/i.test(nombre) ? 'image/jpeg' : /\.png$/i.test(nombre) ? 'image/png' : '';
    if (!tipo) throw fallo(400, `${nombre}: sube un PDF (o una foto JPG/PNG)`);
    return { buf: req.body, nombre, tipo };
  };

  app.get('/api/planos', asyncH(async (req, res) => {
    let proyecto_id = Number(req.query.proyecto_id) || null;
    const orden_id = Number(req.query.orden_id) || null;
    if (orden_id && !proyecto_id) proyecto_id = (await query('SELECT proyecto_id FROM ordenes WHERE id = $1', [orden_id])).rows[0]?.proyecto_id;
    if (!proyecto_id) return res.json({ planos: [], tipos: TIPOS });
    res.json({ planos: await lista({ proyecto_id, orden_id }), tipos: TIPOS });
  }));

  // Subir un archivo: si su nº de plano ya existe en esa OT (o en el proyecto), es una revisión nueva de ese plano
  app.post('/api/planos', editar, crudo, asyncH(async (req, res) => {
    const f = leerArchivo(req);
    const orden_id = Number(req.query.orden_id) || null;
    let proyecto_id = Number(req.query.proyecto_id) || null;
    if (orden_id) proyecto_id = (await query('SELECT proyecto_id FROM ordenes WHERE id = $1', [orden_id])).rows[0]?.proyecto_id;
    if (!proyecto_id) throw fallo(400, 'La OT no tiene proyecto');
    const d = deNombre(f.nombre);
    const tipo = TIPOS[req.query.tipo] ? req.query.tipo : 'fabricacion';
    const r = await tx(async (c) => {
      let plano = null;
      if (d.codigo) {
        plano = (await c.query(`SELECT * FROM planos WHERE activo AND proyecto_id = $1 AND orden_id IS NOT DISTINCT FROM $2 AND upper(codigo) = $3`,
          [proyecto_id, orden_id, d.codigo])).rows[0] || null;
      }
      const nuevo = !plano;
      if (nuevo) {
        plano = (await c.query(`INSERT INTO planos (proyecto_id, orden_id, codigo, titulo, tipo, creado_por, orden, partida_id)
           VALUES ($1,$2,$3,$4,$5,$6, (SELECT COALESCE(max(orden),0)+1 FROM planos WHERE proyecto_id = $1), (SELECT o.partida_id FROM ordenes o WHERE o.id = $2 AND ${esDisenoSql('o.titulo')})) RETURNING *`,
          [proyecto_id, orden_id, d.codigo, d.titulo.slice(0, 160), tipo, req.usuario.id])).rows[0];
      }
      const rev = await guardarRevision(c, plano.id, { ...f, rev_txt: d.rev, nota: req.headers['x-nota'] ? decodeURIComponent(String(req.headers['x-nota'])) : null, usuarioId: req.usuario.id });
      return { plano, rev, nuevo };
    });
    prepararPaginas(r.rev);
    avisarCambio(r.plano.id, r.rev);
    res.status(201).json({ id: r.plano.id, nuevo: r.nuevo, rev: r.rev.rev_txt, codigo: r.plano.codigo, titulo: r.plano.titulo });
  }));

  // Revisión nueva de un plano (X-Nota: qué cambia)
  app.post('/api/planos/:id/revision', editar, crudo, asyncH(async (req, res) => {
    const f = leerArchivo(req);
    const id = Number(req.params.id);
    const d = deNombre(f.nombre);
    const rev = await tx(async (c) => {
      const { rows } = await c.query('SELECT 1 FROM planos WHERE id = $1 AND activo', [id]);
      if (!rows.length) throw fallo(404, 'Ese plano no existe');
      return guardarRevision(c, id, { ...f, rev_txt: d.rev, nota: req.headers['x-nota'] ? decodeURIComponent(String(req.headers['x-nota'])) : null, usuarioId: req.usuario.id });
    });
    prepararPaginas(rev);
    avisarCambio(id, rev);
    res.status(201).json({ id, rev: rev.rev_txt });
  }));

  app.put('/api/planos/:id', editar, asyncH(async (req, res) => {
    const b = req.body || {};
    const id = Number(req.params.id);
    const sets = []; const vals = [];
    const poner = (k, v) => { vals.push(v); sets.push(`${k} = $${vals.length}`); };
    if (b.titulo !== undefined) { if (!String(b.titulo).trim()) throw fallo(400, 'Pon un título'); poner('titulo', String(b.titulo).trim().slice(0, 160)); }
    if (b.codigo !== undefined) poner('codigo', String(b.codigo || '').trim().toUpperCase().slice(0, 40) || null);
    if (b.tipo !== undefined) { if (!TIPOS[b.tipo]) throw fallo(400, 'Tipo no válido'); poner('tipo', b.tipo); }
    if (b.tareas !== undefined) poner('tareas', (Array.isArray(b.tareas) ? b.tareas : []).map(Number).filter(Boolean));
    if (b.nota_vigente !== undefined) {
      await query(`UPDATE plano_revisiones SET nota = $2 WHERE id = (SELECT id FROM plano_revisiones WHERE plano_id = $1 ORDER BY rev DESC LIMIT 1)`,
        [id, String(b.nota_vigente || '').slice(0, 500) || null]);
    }
    if (sets.length) { vals.push(id); await query(`UPDATE planos SET ${sets.join(', ')}, actualizado = now() WHERE id = $${vals.length}`, vals); }
    res.json({ ok: true });
  }));
  app.delete('/api/planos/:id', editar, asyncH(async (req, res) => {
    await query('UPDATE planos SET activo = FALSE, actualizado = now() WHERE id = $1', [Number(req.params.id)]);
    res.json({ ok: true });
  }));

  /* --- ver: oficina y móvil (el móvil va por /api/mi-dia/… para el operario de solo Mi día) --- */
  async function revisionPara(req) {
    const rid = Number(req.params.rid);
    const { rows } = await query(`SELECT v.*, p.proyecto_id, p.codigo, p.titulo FROM plano_revisiones v JOIN planos p ON p.id = v.plano_id WHERE v.id = $1`, [rid]);
    if (!rows.length) throw fallo(404, 'Ese plano no existe');
    const r = rows[0];
    if (req.usuario.solo_mi_dia) {
      const { rows: ok } = await query(
        `SELECT 1 FROM planos p, tramos x JOIN tramo_asignaciones a ON a.tramo_id = x.id
          WHERE p.id = $1 AND a.recurso_id = $2 AND x.tarea_id IN (${SQL_TAREAS_DE}) LIMIT 1`, [r.plano_id, req.usuario.recurso_id || 0]);
      if (!ok.length) throw fallo(403, 'Ese plano no es de tus trabajos');
    }
    return r;
  }
  const enviarArchivo = (res, ruta, tipo, nombre, inmutable) => {
    if (!fs.existsSync(ruta)) throw fallo(404, 'Falta el archivo en el servidor');
    res.setHeader('Content-Type', tipo);
    res.setHeader('Cache-Control', inmutable ? 'private, max-age=31536000, immutable' : 'private, max-age=300');
    if (nombre) res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(nombre)}`);
    fs.createReadStream(ruta).pipe(res);
  };
  for (const base of ['/api/planos', '/api/mi-dia/planos']) {
    app.get(`${base}/rev/:rid/archivo`, asyncH(async (req, res) => {
      const r = await revisionPara(req);
      enviarArchivo(res, r.ruta, r.tipo_mime, `${[r.codigo, r.titulo].filter(Boolean).join(' ')} Rev ${r.rev_txt}.${IMAGEN[r.tipo_mime] || 'pdf'}`, true);
    }));
    app.get(`${base}/rev/:rid/pag/:n`, asyncH(async (req, res) => {
      const r = await revisionPara(req);
      const p = await pagina(r, Number(req.params.n) || 1);
      enviarArchivo(res, p.ruta, p.tipo, null, true);
    }));
  }
  // el operario lo ha abierto
  app.post('/api/mi-dia/planos/rev/:rid/visto', asyncH(async (req, res) => {
    await revisionPara(req);
    await query('INSERT INTO plano_vistos (revision_id, usuario_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [Number(req.params.rid), req.usuario.id]);
    res.json({ ok: true });
  }));
}

module.exports = { migrar, montar, deTareas, sinVer, deNombre, TIPOS, contarPaginas, guardarRevision, prepararPaginas, avisarCambio };
