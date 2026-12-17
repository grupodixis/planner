/* 📬 Correo: las cuentas de la empresa como en cualquier programa de correo, y el monitor de lo que entra.
   · Acceso a TODA la casilla de cada cuenta (todas las carpetas), en vivo por IMAP: leer, buscar, marcar leído o
     destacado, mover, eliminar (a la papelera; desde la papelera, para siempre), y redactar, responder, responder a
     todos y reenviar con adjuntos. Lo enviado se guarda también en la carpeta «Enviados» de la cuenta.
   · Monitor: el estado de cada cuenta (conectada o no, último correo, último error) y lo que ha entrado, con lo que hizo
     Planéalo con cada correo (procesado como oferta, factura…, pendiente, con error o sin procesar). Un correo que
     no se procesó se puede mandar a procesar desde aquí.
   · Conexión aparte de la que escucha la bandeja (IDLE): una por cuenta, que se cierra sola tras 3 minutos sin uso.
   · El HTML de los correos se muestra limpio (sin scripts) y en un marco aislado; las imágenes de fuera, solo si se
     pide (así el remitente no sabe cuándo se abre). */
const { ImapFlow } = require('imapflow');
const { simpleParser } = require('mailparser');
const { query } = require('./db');
const auth = require('./auth');
const correo = require('./correo');

const fallo = (status, msg) => Object.assign(new Error(msg), { status });
const texto = (v, n = 500) => (v == null ? null : String(v).trim().slice(0, n) || null);
const POR_PAGINA = 50;

/* ---------- conexiones de navegación (una por cuenta) ---------- */
const navs = new Map();
class Nav {
  constructor(b) { this.b = b; this.cola = Promise.resolve(); }
  async conectar() {
    if (this.c?.usable) return this.c;
    let pass; try { pass = correo.descifrar(this.b.clave); } catch { throw fallo(409, 'No se puede leer la contraseña guardada de esta cuenta: vuelve a escribirla en Correo entrante › Cuentas'); }
    this.c = new ImapFlow({ host: this.b.host, port: this.b.puerto, secure: this.b.tls, auth: { user: this.b.usuario, pass },
      logger: false, emitLogs: false, connectionTimeout: 20000, greetingTimeout: 15000, socketTimeout: 5 * 60 * 1000, tls: { rejectUnauthorized: !process.env.IMAP_INSEGURO } });
    this.c.on('error', (e) => console.warn(`Correo (navegar) ${this.b.direccion}:`, e.message));
    try { await this.c.connect(); } catch (e) { this.c = null; throw fallo(502, e.authenticationFailed ? 'Usuario o contraseña del correo incorrectos' : `No conecta con el correo: ${e.responseText || e.message}`); }
    return this.c;
  }
  usar(fn) {
    const p = this.cola.then(async () => {
      clearTimeout(this.reloj);
      const c = await this.conectar();
      try { return await fn(c); } finally {
        this.reloj = setTimeout(() => { try { this.c?.logout().catch(() => {}); } catch { /* nada */ } this.c = null; }, 3 * 60 * 1000);
      }
    });
    this.cola = p.catch(() => {});
    return p;
  }
}
async function nav(buzonId) {
  const { rows: [b] } = await query(`SELECT * FROM buzones WHERE id = $1 AND tipo = 'empresa'`, [buzonId]);
  if (!b) throw fallo(404, 'Cuenta no encontrada');
  if (!b.clave) throw fallo(409, 'La cuenta no tiene contraseña guardada');
  let n = navs.get(b.id);
  if (!n || n.b.clave !== b.clave || n.b.host !== b.host || n.b.usuario !== b.usuario) { n = new Nav(b); navs.set(b.id, n); } else n.b = b;
  return n;
}
const especial = async (c, uso) => (await c.list()).find((m) => m.specialUse === uso)?.path || null;
async function carpetaEnviados(c) {
  const l = await c.list();
  return l.find((m) => m.specialUse === '\\Sent')?.path || l.find((m) => /^(sent|enviados?|elementos enviados|sent items|sent messages)$/i.test(m.name))?.path || null;
}
async function carpetaPapelera(c) {
  const l = await c.list();
  return l.find((m) => m.specialUse === '\\Trash')?.path || l.find((m) => /^(trash|papelera|deleted|deleted items|elementos eliminados)$/i.test(m.name))?.path || null;
}

/* ---------- lectura ---------- */
const dir = (a) => (a?.value || a || []).map?.((x) => ({ nombre: x.name || null, email: (x.address || '').toLowerCase() })) || [];
const sobre = (e) => (e ? (e.from || []).map((x) => ({ nombre: x.name || null, email: (x.address || '').toLowerCase() })) : []);
function tieneAdjuntos(bs) {
  if (!bs) return false;
  if (bs.disposition === 'attachment') return true;
  return (bs.childNodes || []).some(tieneAdjuntos);
}
// el estado en Planéalo de cada correo (por Message-ID)
async function estadoPlanealo(buzonId, mids) {
  if (!mids.length) return new Map();
  const { rows } = await query(`SELECT id, message_id, estado, tipo, resumen, error, riesgo FROM correos WHERE buzon_id = $1 AND message_id = ANY($2)`, [buzonId, mids]);
  return new Map(rows.map((r) => [r.message_id, r]));
}

function limpiarHtml(html, { imagenes = false, cids = new Map() } = {}) {
  let h = String(html || '');
  h = h.replace(/<(script|iframe|object|embed|applet|noscript|template)\b[\s\S]*?<\/\1\s*>/gi, '');
  h = h.replace(/<\/?(script|iframe|object|embed|applet|form|meta|link|base|noscript|template)\b[^>]*>/gi, '');
  h = h.replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  h = h.replace(/(href|src)\s*=\s*(["'])\s*javascript:[^"']*\2/gi, '$1="#"');
  h = h.replace(/src\s*=\s*(["'])cid:([^"']+)\1/gi, (m, q, id) => (cids.has(id) ? `src="${cids.get(id)}"` : 'src=""'));
  let bloqueadas = 0;
  if (!imagenes) {
    h = h.replace(/(<img\b[^>]*?)\ssrc\s*=\s*(["'])(https?:[^"']*)\2/gi, (m, a) => { bloqueadas++; return `${a} src="" data-bloqueada="1"`; });
    h = h.replace(/url\(\s*(["']?)https?:[^)]*\1\s*\)/gi, () => { bloqueadas++; return 'none'; });
  }
  return { html: `<!doctype html><html><head><meta charset="utf-8"><base target="_blank"><style>body{font:14px/1.5 system-ui,sans-serif;margin:12px;color:#1d1f1c;background:#fff;word-wrap:break-word}img{max-width:100%;height:auto}blockquote{border-left:3px solid #ccc;margin:0 0 0 4px;padding-left:10px;color:#555}</style></head><body>${h}</body></html>`, bloqueadas };
}

async function leerMensaje(b, carpeta, uid, { marcarLeido = true } = {}) {
  const n = await nav(b);
  return n.usar(async (c) => {
    const lock = await c.getMailboxLock(carpeta);
    try {
      const m = await c.fetchOne(String(uid), { uid: true, source: true, flags: true, envelope: true }, { uid: true });
      if (!m) throw fallo(404, 'Ese correo ya no está en la carpeta');
      if (marcarLeido && !m.flags?.has('\\Seen')) await c.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true }).catch(() => {});
      return { source: m.source, flags: [...(m.flags || [])] };
    } finally { lock.release(); }
  });
}

/* ---------- enviar (y guardar en Enviados) ---------- */
async function enviar(b, { para, cc, cco, asunto, cuerpo, html, adjuntos, enRespuestaA, referencias }, usuario) {
  const MailComposer = require('nodemailer/lib/mail-composer');
  const desde = b.remitente || (b.nombre ? `"${b.nombre}" <${b.direccion}>` : b.direccion);
  const opciones = { from: desde, to: para, cc: cc || undefined, bcc: cco || undefined, subject: asunto, text: cuerpo, html: html || undefined,
    attachments: (adjuntos || []).map((a) => ({ filename: a.nombre, content: a.datos, contentType: a.tipo })),
    inReplyTo: enRespuestaA || undefined, references: referencias?.length ? referencias : undefined };
  const mc = new MailComposer(opciones).compile();
  mc.keepBcc = false;
  const raw = await new Promise((res, rej) => mc.build((e, m) => (e ? rej(e) : res(m))));
  const destinatarios = [para, cc, cco].filter(Boolean).join(',').split(/[,;]/).map((x) => (x.match(/<([^>]+)>/)?.[1] || x).trim()).filter(Boolean);
  if (!destinatarios.length) throw fallo(400, 'Falta a quién');
  const envelope = { from: b.direccion, to: destinatarios };
  let info;
  if (b.smtp_host) {
    let pass = ''; try { pass = correo.descifrar(b.clave_smtp || b.clave); } catch { /* sin contraseña */ }
    const t = correo.transportePara({ host: b.smtp_host, port: Number(b.smtp_puerto) || 587, secure: b.smtp_seguridad === 'ssl', ignoreTLS: b.smtp_seguridad === 'ninguna', user: b.smtp_usuario || b.usuario, pass });
    try { info = await t.sendMail({ envelope, raw }); } catch (e) { throw fallo(502, `No se pudo enviar: ${e.message}`); }
  } else throw fallo(409, 'Esta cuenta no tiene configurada la salida (SMTP): configúrala en Correo entrante › Cuentas');
  const messageId = mc.messageId();
  // copia en Enviados (muchos servidores no la guardan solos al enviar por SMTP)
  let guardadoEn = null;
  try {
    guardadoEn = await (await nav(b.id)).usar(async (c) => { const s = await carpetaEnviados(c); if (!s) return null; await c.append(s, raw, ['\\Seen']); return s; });
  } catch (e) { console.warn('webmail: copia en Enviados', e.message); }
  await query(`INSERT INTO correo_enviados (message_id, tipo, ref_id, para, asunto, texto, adjuntos, buzon_id, en_respuesta_a, referencias, usuario_id)
    VALUES ($1,'webmail',0,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING`,
  [messageId, destinatarios.join(', ').slice(0, 500), String(asunto || '').slice(0, 500), String(cuerpo || '').slice(0, 20000),
    JSON.stringify((adjuntos || []).map((a) => a.nombre)), b.id, enRespuestaA || null, referencias?.length ? referencias : null, usuario?.id || null]).catch((e) => console.warn('correo_enviados', e.message));
  return { messageId, enviados: guardadoEn, aceptado: info?.accepted };
}

/* ---------- API ---------- */
function montar(app, asyncH) {
  const ver = auth.permiso('correo_buzones');
  const bz = (req) => Number(req.params.b);
  const carpetaDe = (req) => String(req.query.carpeta || req.body?.carpeta || 'INBOX').slice(0, 300);
  const uidsDe = (req) => (req.body?.uids || []).map(Number).filter((x) => Number.isInteger(x) && x > 0).slice(0, 500);
  // 👥 el buzón de RRHH (uso «rrhh») solo lo abre quien tiene el permiso «rrhh»
  const rrhhC = require('./rrhh-correo');
  app.use('/api/webmail/:b(\\d+)', ver, asyncH(async (req, res, next) => {
    const { rows: [b] } = await query('SELECT uso FROM buzones WHERE id = $1', [bz(req)]);
    if (b?.uso === 'rrhh' && !rrhhC.puedeVer(req.usuario)) { res.status(403).json({ error: 'Este buzón es de RRHH: solo lo abre quien tiene ese permiso' }); return; }
    next();
  }));
  const ocultoRrhh = (req) => (rrhhC.puedeVer(req.usuario) ? 'TRUE' : rrhhC.SQL_OCULTO);

  // ✉ el sobre de la cabecera: correos nuevos desde la última vez que este usuario abrió el Correo, y los que dieron error
  app.get('/api/webmail/resumen', ver, asyncH(async (req, res) => {
    const { rows: [r] } = await query(`SELECT
        count(*) FILTER (WHERE c.creado > COALESCE((SELECT visto FROM webmail_visto WHERE usuario_id = $1), now() - interval '24 hours'))::int AS nuevos,
        count(*) FILTER (WHERE c.estado = 'error')::int AS errores, count(*) FILTER (WHERE c.estado IN ('nuevo', 'analizando'))::int AS en_cola,
        max(c.creado) AS ultimo
      FROM correos c JOIN buzones b ON b.id = c.buzon_id AND b.tipo = 'empresa' WHERE ${ocultoRrhh(req)}`, [req.usuario.id]);
    const { rows: [cx] } = await query(`SELECT count(*) FILTER (WHERE activo AND entrada AND estado = 'error')::int AS cuentas_error FROM buzones WHERE tipo = 'empresa'`);
    res.json({ ...r, cuentas_error: cx.cuentas_error });
  }));
  app.post('/api/webmail/visto', ver, asyncH(async (req, res) => {
    await query(`INSERT INTO webmail_visto (usuario_id, visto) VALUES ($1, now()) ON CONFLICT (usuario_id) DO UPDATE SET visto = now()`, [req.usuario.id]);
    res.json({ ok: true });
  }));
  // 📊 monitor: cuentas y lo que ha entrado
  app.get('/api/webmail/monitor', ver, asyncH(async (req, res) => {
    const conex = require('./buzones').conexiones;
    const { rows: cuentas } = await query(`SELECT b.id, b.nombre, b.direccion, b.uso, b.activo, b.entrada, b.estado, b.ultimo_error, b.conectado_en, b.ultimo_correo, (b.smtp_host IS NOT NULL) AS salida,
        count(c.*) FILTER (WHERE c.creado > now() - interval '24 hours')::int AS hoy,
        count(c.*) FILTER (WHERE c.creado > now() - interval '24 hours' AND c.estado IN ('clasificado', 'hecho', 'descartado', 'revisar', 'sin_asignar'))::int AS hoy_procesados,
        count(c.*) FILTER (WHERE c.estado = 'nuevo')::int AS pendientes, count(c.*) FILTER (WHERE c.estado = 'error')::int AS errores,
        max(c.creado) AS ultimo_entrado
      FROM buzones b LEFT JOIN correos c ON c.buzon_id = b.id WHERE b.tipo = 'empresa' AND (b.uso <> 'rrhh' OR $1) GROUP BY b.id ORDER BY b.id`, [rrhhC.puedeVer(req.usuario)]);
    for (const c of cuentas) c.estado = conex.get(c.id)?.b.estado || c.estado;
    const w = [ocultoRrhh(req)]; const vals = [];
    if (req.query.buzon) { vals.push(Number(req.query.buzon)); w.push(`c.buzon_id = $${vals.length}`); }
    if (req.query.estado === 'error') w.push(`c.estado = 'error'`); else if (req.query.estado === 'pendiente') w.push(`c.estado = 'nuevo'`);
    const { rows: correos } = await query(`SELECT c.id, c.buzon_id, c.fecha, c.creado, c.analizado_en, c.de_email, c.de_nombre, c.asunto, c.estado, c.tipo, c.resumen, c.error, c.carpeta, c.uid
      FROM correos c ${w.length ? `WHERE ${w.join(' AND ')}` : ''} ORDER BY c.creado DESC LIMIT 150`, vals);
    res.json({ cuentas, correos, tipos: require('./correo-ia').NOMBRE_TIPO || {} });
  }));
  // lo que hay en la bandeja de los últimos días y Planéalo no tiene
  app.get('/api/webmail/:b(\\d+)/sin-procesar', ver, asyncH(async (req, res) => {
    const dias = Math.max(1, Math.min(60, Number(req.query.dias) || 7));
    const { rows: [b] } = await query('SELECT carpeta_entrada FROM buzones WHERE id = $1', [bz(req)]);
    const n = await nav(bz(req));
    const msgs = await n.usar(async (c) => {
      const lock = await c.getMailboxLock(b?.carpeta_entrada || 'INBOX');
      try {
        const uids = await c.search({ since: new Date(Date.now() - dias * 864e5) }, { uid: true });
        const out = [];
        if (uids?.length) for await (const m of c.fetch(uids.slice(-300).join(','), { uid: true, envelope: true }, { uid: true })) out.push({ uid: m.uid, mid: m.envelope?.messageId, asunto: m.envelope?.subject, de: sobre(m.envelope)[0], fecha: m.envelope?.date });
        return out;
      } finally { lock.release(); }
    });
    const est = await estadoPlanealo(bz(req), msgs.map((m) => m.mid).filter(Boolean));
    res.json({ carpeta: b?.carpeta_entrada || 'INBOX', total: msgs.length, sin_procesar: msgs.filter((m) => !est.has(m.mid)).reverse() });
  }));

  app.get('/api/webmail/cuentas', ver, asyncH(async (req, res) => {
    const { rows } = await query(`SELECT id, nombre, direccion, uso, (smtp_host IS NOT NULL) AS salida, (clave IS NOT NULL) AS con_clave FROM buzones WHERE tipo = 'empresa' AND (uso <> 'rrhh' OR $1) ORDER BY id`, [rrhhC.puedeVer(req.usuario)]);
    res.json(rows);
  }));
  app.get('/api/webmail/:b(\\d+)/carpetas', ver, asyncH(async (req, res) => {
    const n = await nav(bz(req));
    const out = await n.usar(async (c) => {
      const l = await c.list({ statusQuery: { messages: true, unseen: true } });
      return l.filter((m) => !m.flags?.has('\\Noselect')).map((m) => ({ ruta: m.path, nombre: m.name, nivel: (m.path.match(new RegExp(`\\${m.delimiter || '/'}`, 'g')) || []).length, especial: m.specialUse || null,
        total: m.status?.messages ?? null, sin_leer: m.status?.unseen ?? null }));
    });
    const orden = { '\\Inbox': 0, '\\Sent': 2, '\\Drafts': 3, '\\Junk': 5, '\\Trash': 6 };
    out.sort((a, b) => (a.ruta === 'INBOX' ? -1 : b.ruta === 'INBOX' ? 1 : 0) || (orden[a.especial] ?? 4) - (orden[b.especial] ?? 4) || a.ruta.localeCompare(b.ruta, 'es'));
    res.json(out);
  }));
  app.get('/api/webmail/:b(\\d+)/lista', ver, asyncH(async (req, res) => {
    const carpeta = carpetaDe(req); const pag = Math.max(1, Number(req.query.pag) || 1); const q = texto(req.query.q, 200);
    const n = await nav(bz(req));
    const r = await n.usar(async (c) => {
      const lock = await c.getMailboxLock(carpeta);
      try {
        let uids;
        const filtro = {};
        if (q) filtro.or = [{ subject: q }, { from: q }, { to: q }, { body: q }];
        if (req.query.solo === 'no_leidos') filtro.seen = false;
        if (req.query.solo === 'destacados') filtro.flagged = true;
        uids = Object.keys(filtro).length ? await c.search(filtro, { uid: true }) : await c.search({ all: true }, { uid: true });
        uids = (uids || []).sort((a, b) => b - a);
        const total = uids.length;
        const pagina = uids.slice((pag - 1) * POR_PAGINA, pag * POR_PAGINA);
        const out = [];
        if (pagina.length) for await (const m of c.fetch(pagina.join(','), { uid: true, envelope: true, flags: true, size: true, bodyStructure: true, internalDate: true }, { uid: true })) {
          out.push({ uid: m.uid, mid: m.envelope?.messageId || null, asunto: m.envelope?.subject || '(sin asunto)', de: sobre(m.envelope), para: dir(m.envelope?.to),
            fecha: m.envelope?.date || m.internalDate, leido: m.flags?.has('\\Seen'), destacado: m.flags?.has('\\Flagged'), respondido: m.flags?.has('\\Answered'),
            bytes: m.size, adjuntos: tieneAdjuntos(m.bodyStructure) });
        }
        out.sort((a, b) => b.uid - a.uid);
        return { total, mensajes: out };
      } finally { lock.release(); }
    });
    const est = await estadoPlanealo(bz(req), r.mensajes.map((m) => m.mid).filter(Boolean));
    for (const m of r.mensajes) { const e = est.get(m.mid); m.planealo = e ? { id: e.id, estado: e.estado, tipo: e.tipo, resumen: e.resumen, error: e.error } : null; }
    res.json({ carpeta, pagina: pag, por_pagina: POR_PAGINA, ...r });
  }));
  app.get('/api/webmail/:b(\\d+)/mensaje', ver, asyncH(async (req, res) => {
    const carpeta = carpetaDe(req); const uid = Number(req.query.uid);
    const { source, flags } = await leerMensaje(bz(req), carpeta, uid, { marcarLeido: req.query.no_leer !== '1' });
    const m = await simpleParser(source);
    const cids = new Map();
    (m.attachments || []).forEach((a) => { if (a.contentId && a.contentType?.startsWith('image/') && a.size < 2e6) cids.set(a.contentId.replace(/[<>]/g, ''), `data:${a.contentType};base64,${a.content.toString('base64')}`); });
    const limpio = m.html ? limpiarHtml(m.html, { imagenes: req.query.imagenes === '1', cids }) : null;
    const segu = require('./correo-seguridad');
    const adj = (m.attachments || []).map((a, i) => ({ i, nombre: a.filename || `adjunto-${i + 1}`, tipo: a.contentType, bytes: a.size, en_linea: !!(a.contentId && cids.has(a.contentId.replace(/[<>]/g, '')) && a.contentDisposition === 'inline'),
      seguridad: segu.revisarAdjunto(a.filename || '', a.contentType, a.content) }));
    // 🛡 lo mismo que se mira al entrar (sin antivirus aquí, para que abra rápido: el antivirus pasa al guardarlo Planéalo)
    let seguridad = null;
    try { const { rows } = await query('SELECT direccion FROM buzones'); seguridad = await segu.revisarCorreo(m, source, [...new Set(rows.map((r) => String(r.direccion || '').split('@')[1]).filter(Boolean))], { antivirus: false }); } catch { /* sin aviso */ }
    const mid = m.messageId || null;
    const est = mid ? (await estadoPlanealo(bz(req), [mid])).get(mid) : null;
    res.json({ carpeta, uid, flags, mid, de: dir(m.from), para: dir(m.to), cc: dir(m.cc), responder_a: dir(m.replyTo), asunto: m.subject || '(sin asunto)', fecha: m.date,
      texto: (m.text || '').slice(0, 200000), html: limpio?.html || null, imagenes_bloqueadas: limpio?.bloqueadas || 0, adjuntos: adj.filter((a) => !a.en_linea),
      en_respuesta_a: m.inReplyTo || null, referencias: [].concat(m.references || []),
      seguridad: seguridad && seguridad.nivel !== 'ok' ? { nivel: est?.riesgo === 'peligroso' || seguridad.nivel === 'peligroso' ? 'peligroso' : seguridad.nivel, motivos: seguridad.motivos } : null,
      planealo: est ? { id: est.id, estado: est.estado, tipo: est.tipo, resumen: est.resumen, error: est.error } : null });
  }));
  // la conversación: lo de la misma carpeta y de Enviados que responde o es respondido por este correo
  app.get('/api/webmail/:b(\\d+)/conversacion', ver, asyncH(async (req, res) => {
    const carpeta = carpetaDe(req);
    const ids = String(req.query.ids || '').split(' ').filter((x) => /^<[^<>\s]+>$/.test(x)).slice(0, 25);
    if (!ids.length) return res.json([]);
    const n = await nav(bz(req));
    const out = await n.usar(async (c) => {
      const carpetas = [...new Set([carpeta, 'INBOX', await carpetaEnviados(c)].filter(Boolean))];
      const vistos = new Set(); const lista = [];
      for (const f of carpetas) {
        const lock = await c.getMailboxLock(f).catch(() => null); if (!lock) continue;
        try {
          const uids = new Set();
          for (const id of ids) {
            for (const k of ['message-id', 'in-reply-to', 'references']) {
              const r = await c.search({ header: { [k]: id } }, { uid: true }).catch(() => []);
              (r || []).forEach((u) => uids.add(u));
            }
          }
          if (uids.size) for await (const m of c.fetch([...uids].slice(0, 40).join(','), { uid: true, envelope: true, flags: true }, { uid: true })) {
            const mid = m.envelope?.messageId; if (!mid || vistos.has(mid)) continue; vistos.add(mid);
            lista.push({ carpeta: f, uid: m.uid, mid, asunto: m.envelope?.subject, de: sobre(m.envelope), para: dir(m.envelope?.to), fecha: m.envelope?.date, leido: m.flags?.has('\\Seen') });
          }
        } finally { lock.release(); }
      }
      return lista.sort((a, b) => new Date(a.fecha) - new Date(b.fecha));
    });
    res.json(out);
  }));
  app.get('/api/webmail/:b(\\d+)/adjunto', ver, asyncH(async (req, res) => {
    const { source } = await leerMensaje(bz(req), carpetaDe(req), Number(req.query.uid), { marcarLeido: false });
    const m = await simpleParser(source);
    const a = (m.attachments || [])[Number(req.query.i)];
    if (!a) throw fallo(404, 'Adjunto no encontrado');
    const nombre = a.filename || `adjunto-${Number(req.query.i) + 1}`;
    // 🛡 un adjunto peligroso (programa, macros, comprimido con contraseña…) solo lo descarga quien administra, pidiéndolo expresamente
    const sg = require('./correo-seguridad').revisarAdjunto(nombre, a.contentType, a.content);
    if (sg.nivel === 'peligroso' && !(req.query.forzar === '1' && auth.tiene(req.usuario, 'usuarios'))) throw fallo(403, `Adjunto bloqueado por seguridad: ${sg.motivos.join(' · ')}`);
    const av = await require('./correo-seguridad').escanear(a.content);
    if (av?.virus) throw fallo(403, `Bloqueado: el antivirus ha encontrado «${av.virus}». No se puede descargar.`);
    const ver1 = req.query.ver === '1' && sg.nivel === 'ok' && /^(application\/pdf|image\/(png|jpeg|gif|webp)|text\/plain)$/.test(a.contentType);
    res.set({ 'Content-Type': a.contentType || 'application/octet-stream', 'Content-Disposition': `${ver1 ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(nombre)}`,
      'X-Content-Type-Options': 'nosniff', ...(a.contentType === 'application/pdf' ? {} : { 'Content-Security-Policy': "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox" }) });
    res.send(a.content);
  }));
  app.post('/api/webmail/:b(\\d+)/marcar', ver, asyncH(async (req, res) => {
    const uids = uidsDe(req); if (!uids.length) throw fallo(400, 'Nada que marcar');
    const n = await nav(bz(req)); const b = req.body || {};
    await n.usar(async (c) => {
      const lock = await c.getMailboxLock(carpetaDe(req));
      try {
        const set = uids.join(',');
        if ('leido' in b) await (b.leido ? c.messageFlagsAdd(set, ['\\Seen'], { uid: true }) : c.messageFlagsRemove(set, ['\\Seen'], { uid: true }));
        if ('destacado' in b) await (b.destacado ? c.messageFlagsAdd(set, ['\\Flagged'], { uid: true }) : c.messageFlagsRemove(set, ['\\Flagged'], { uid: true }));
      } finally { lock.release(); }
    });
    res.json({ ok: true });
  }));
  app.post('/api/webmail/:b(\\d+)/mover', ver, asyncH(async (req, res) => {
    const uids = uidsDe(req); const destino = texto(req.body?.destino, 300);
    if (!uids.length || !destino) throw fallo(400, 'Falta qué mover o adónde');
    const n = await nav(bz(req));
    await n.usar(async (c) => { const lock = await c.getMailboxLock(carpetaDe(req)); try { await c.messageMove(uids.join(','), destino, { uid: true }); } finally { lock.release(); } });
    res.json({ ok: true });
  }));
  // a la papelera; si ya está en la papelera (o no hay), para siempre (lo confirma la pantalla)
  app.post('/api/webmail/:b(\\d+)/eliminar', ver, asyncH(async (req, res) => {
    const uids = uidsDe(req); if (!uids.length) throw fallo(400, 'Nada que eliminar');
    const carpeta = carpetaDe(req);
    const n = await nav(bz(req));
    const r = await n.usar(async (c) => {
      const pap = await carpetaPapelera(c);
      const lock = await c.getMailboxLock(carpeta);
      try {
        if (pap && pap !== carpeta) { await c.messageMove(uids.join(','), pap, { uid: true }); return { papelera: pap }; }
        if (!req.body?.definitivo) throw fallo(409, 'Está en la papelera: eliminarlo es para siempre');
        await c.messageDelete(uids.join(','), { uid: true }); return { borrado: true };
      } finally { lock.release(); }
    });
    res.json({ ok: true, ...r });
  }));
  // que Planéalo lo procese (lo guarda y lo manda a la IA, como si acabara de entrar)
  app.post('/api/webmail/:b(\\d+)/procesar', ver, asyncH(async (req, res) => {
    const carpeta = carpetaDe(req); const uid = Number(req.body?.uid);
    const { rows: [b] } = await query('SELECT * FROM buzones WHERE id = $1', [bz(req)]);
    const { source } = await leerMensaje(bz(req), carpeta, uid, { marcarLeido: false });
    const mid = (await simpleParser(source)).messageId;
    const { rows: [c] } = mid ? await query('SELECT id, estado FROM correos WHERE buzon_id = $1 AND message_id = $2', [b.id, mid]) : { rows: [] };
    if (c) {
      if (['error', 'nuevo'].includes(c.estado)) { await query(`UPDATE correos SET estado = 'nuevo', error = NULL WHERE id = $1`, [c.id]); require('./correo-ia').encolar(c.id); return res.json({ ok: true, id: c.id, otra_vez: true }); }
      return res.json({ ok: true, id: c.id, ya_estaba: true });
    }
    const id = await require('./buzones').guardar(b, carpeta === b.carpeta_entrada ? uid : null, source);
    if (!id) return res.json({ ok: true, ya_estaba: true });
    require('./correo-ia').encolar(id);
    res.json({ ok: true, id });
  }));
  // ✉ redactar, responder, responder a todos y reenviar
  app.post('/api/webmail/:b(\\d+)/enviar', ver, asyncH(async (req, res) => {
    const { rows: [b] } = await query('SELECT * FROM buzones WHERE id = $1', [bz(req)]);
    if (!b) throw fallo(404, 'Cuenta no encontrada');
    const x = req.body || {};
    const para = texto(x.para, 2000); if (!para) throw fallo(400, 'Falta a quién');
    const asunto = texto(x.asunto, 500) || '(sin asunto)';
    const adjuntos = [];
    for (const id of (x.archivo_ids || []).map(Number).filter(Boolean).slice(0, 20)) {
      const { rows: [a] } = await query('SELECT id, nombre, tipo, creado_por FROM archivos WHERE id = $1', [id]);
      if (!a || a.creado_por !== req.usuario.id) throw fallo(403, 'Adjunto no válido');
      const d = await require('./archivos').leer(id); if (d) adjuntos.push({ nombre: a.nombre || 'adjunto', tipo: a.tipo, datos: d.datos });
    }
    let enRespuestaA = null; let referencias = [];
    if (x.original?.uid) {
      const { source } = await leerMensaje(b.id, String(x.original.carpeta || 'INBOX'), Number(x.original.uid), { marcarLeido: false });
      const o = await simpleParser(source);
      if (x.modo === 'reenviar') {
        if (x.con_adjuntos !== false) for (const a of o.attachments || []) adjuntos.push({ nombre: a.filename || 'adjunto', tipo: a.contentType, datos: a.content });
      } else {
        enRespuestaA = o.messageId || null; referencias = [...[].concat(o.references || []), o.messageId].filter(Boolean).slice(-30);
      }
    }
    const total = adjuntos.reduce((s, a) => s + (a.datos?.length || 0), 0);
    if (total > 20 * 1024 * 1024) throw fallo(413, 'Los adjuntos pasan de 20 MB');
    const r = await enviar(b, { para, cc: texto(x.cc, 2000), cco: texto(x.cco, 2000), asunto, cuerpo: String(x.texto || ''), adjuntos, enRespuestaA, referencias }, req.usuario);
    if (x.original?.uid && x.modo !== 'reenviar') {
      (await nav(b.id)).usar(async (c) => { const lock = await c.getMailboxLock(String(x.original.carpeta || 'INBOX')); try { await c.messageFlagsAdd(String(x.original.uid), ['\\Answered'], { uid: true }); } finally { lock.release(); } }).catch(() => {});
    }
    res.json({ ok: true, ...r, adjuntos: adjuntos.map((a) => a.nombre) });
  }));

  // permiso nuevo: «correo_buzones» (administrador y dirección)
  setTimeout(async () => {
    try {
      const { rows: [m] } = await query(`SELECT 1 FROM ajustes WHERE clave = 'migr_permiso_correo_buzones'`);
      if (m) return;
      await query(`UPDATE roles SET permisos = array_append(permisos, 'correo_buzones') WHERE clave IN ('admin', 'direccion') AND NOT ('correo_buzones' = ANY(permisos))`);
      await query(`INSERT INTO ajustes (clave, valor) VALUES ('migr_permiso_correo_buzones', 'true') ON CONFLICT (clave) DO NOTHING`);
    } catch (e) { console.warn('webmail: permiso', e.message); }
  }, 15000);
  void especial;
}

module.exports = { montar };
