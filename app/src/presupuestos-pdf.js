/* PDF de los presupuestos con el formato de HAM (el de los presupuestos hechos con Antigravity):
   · cliente(p, aj, {detallado}): A4 vertical. Cabecera de la empresa, título, «Alcance del suministro», ficha (cliente,
     referencia, fecha, atención/obra, validez, calidad), partidas con su descripción técnica, totales con IVA,
     condiciones comerciales y exclusiones a dos columnas, pie. El detallado añade la descomposición a precio de venta.
   · interno(p, aj): A4 apaisado, «Documento interno de costes y producción»: costes directos línea a línea con su
     origen, rentabilidad y márgenes, reparto por tipo de coste y lo pendiente. No se envía al cliente. */
const PDFDocument = require('pdfkit');

const C = { osc: '#0f172a', ambar: '#b45309', gris: '#475569', gris2: '#64748b', borde: '#cbd5e1', lbl: '#f1f5f9', verdeBg: '#f0fdf4', verde: '#16a34a',
  verdeTxt: '#166534', total: '#fef3c7', conds: '#f8fafc', linea: '#e2e8f0', texto: '#1e293b', azulBg: '#eff6ff' };
const r2 = (x) => Math.round((x + Number.EPSILON) * 100) / 100;
// 1.234,56 (con punto de miles también en 4 cifras, como en los presupuestos de HAM)
const pct = (v) => String(+Number(v || 0).toFixed(2)).replace('.', ',');
const num = (n, d = 2) => { const [e, f] = Math.abs(Number(n || 0)).toFixed(d).split('.'); return `${Number(n) < 0 ? '-' : ''}${e.replace(/\B(?=(\d{3})+(?!\d))/g, '.')}${f ? `,${f}` : ''}`; };
const eur = (n) => `${num(n, 2)} €`;
const cant = (n) => Number(n || 0).toLocaleString('es-ES', { maximumFractionDigits: 3 });
const UD = { m2: 'm²', m3: 'm³', ml: 'ml', ud: 'ud', h: 'h', kg: 'kg', pa: 'p.a.' };
const ud = (u) => UD[u] || u || 'ud';
const latin = (t) => String(t ?? '').replace(/[→⇒]/g, '-').replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF€–—•…]/g, '');
const lineas = (t) => String(t || '').split('\n').map((l) => l.replace(/^\s*(?:[-•·]|\*(?!\*))\s*/, '').trim()).filter(Boolean);
const TIPO_TXT = { material: 'Materiales', mano_obra: 'Mano de obra', maquinaria: 'Maquinaria y medios', auxiliar: 'Medios auxiliares', subcontrata: 'Subcontratas' };
const ESTADO_TXT = { real: 'precio real', tarifa: 'tarifa', estimado: 'estimado', solicitado: 'pedido precio' };
const fechaLarga = (d = new Date()) => d.toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Madrid' });

/* La empresa es siempre la misma (razón social, CIF, dirección, teléfono). Lo que cambia según la
   MARCA con la que salga el presupuesto es el nombre, el lema, el correo, la web y el logo. */
function marcaDe(aj, clave) {
  const ms = Array.isArray(aj.marcas) ? aj.marcas : [];
  if (!ms.length) return null;
  return ms.find((m) => m.clave === clave) || ms.find((m) => m.clave === aj.marca_defecto) || ms[0];
}
function empresa(aj, clave) {
  const e = aj.empresa || {};
  const m = marcaDe(aj, clave) || {};
  return {
    marca: m.nombre || e.nombre_comercial || e.nombre || 'Empresa', razon: e.razon_social || '', cif: e.cif || '',
    direccion: e.direccion || '', telefono: e.telefono || '', movil: e.movil || '',
    email: m.email || e.email_comercial || e.email || '', web: m.web || e.web || '',
    lema: m.lema || e.lema || '', logo_id: m.logo_id || (m.nombre ? null : e.logo_id) || null, logo_url: m.logo_url || '',
  };
}

const DIR_ADJ = process.env.ARCHIVOS_DIR || require('path').join(__dirname, '..', 'datos-archivos');
/* Fotos y planos del cliente marcados para salir en el presupuesto («📎 Fotos y planos en el PDF»).
   PDFKit solo dibuja JPEG y PNG; de un PDF (un plano) se rasteriza la página elegida con MuPDF,
   igual que en pdf-leer.js, así que un plano en PDF también se puede enseñar. */
const MAX_IMG = 6;
async function imagenesDe(presupuestoId, col = 'presupuesto_id') {
  if (!presupuestoId) return [];
  const fs = require('fs'); const path = require('path');
  let rows = [];
  try {
    ({ rows } = await require('./db').query(
      `SELECT id, nombre, tipo, ruta, pie, pagina FROM presupuesto_adjuntos
        WHERE ${col === 'p2_presupuesto_id' ? 'p2_presupuesto_id' : 'presupuesto_id'} = $1 AND en_pdf ORDER BY orden, id`, [presupuestoId]));
  } catch { return []; }
  const out = [];
  for (const a2 of rows.slice(0, MAX_IMG)) {
    try {
      const buf = await fs.promises.readFile(path.join(DIR_ADJ, a2.ruta));
      if (/^image\/(jpeg|png)$/.test(a2.tipo)) out.push({ datos: buf, pie: a2.pie, nombre: a2.nombre });
      else if (a2.tipo === 'application/pdf') {
        const m = await import('mupdf');
        const d = m.Document.openDocument(buf, 'application/pdf');
        const i = Math.min(Math.max(1, Number(a2.pagina) || 1), d.countPages()) - 1;
        const pix = d.loadPage(i).toPixmap(m.Matrix.scale(2, 2), m.ColorSpace.DeviceRGB, false, true);
        out.push({ datos: Buffer.from(pix.asPNG()), pie: a2.pie, nombre: a2.nombre });
      }
    } catch (e) { console.warn('Adjunto en el PDF:', a2.nombre, e.message); }
  }
  return out;
}

/* El logo de la marca. Puede venir de dos sitios: un PNG o JPG que trae la propia aplicación
   (public/marcas/ham.png) o uno subido en Ajustes. El PDF no sabe dibujar un SVG. */
async function logoDe(E) {
  if (E.logo_url && /^\/[\w./-]+\.(png|jpe?g)$/i.test(E.logo_url) && !E.logo_url.includes('..')) {
    try { return await require('fs').promises.readFile(require('path').join(__dirname, '..', 'public', E.logo_url.replace(/^\//, ''))); } catch { /* sigue con el subido */ }
  }
  if (!E.logo_id) return null;
  try {
    const a = await require('./archivos').leer(Number(E.logo_id));
    return a && a.datos && /^image\/(png|jpeg)$/.test(a.tipo) ? a.datos : null;
  } catch { return null; }
}

// Texto con **negritas** (lo escribe la IA): se pinta por trozos
function rico(doc, texto, x, y, w, { size = 8, color = C.texto, base = 'Helvetica', negrita = 'Helvetica-Bold', lineGap = 1 } = {}) {
  const t = latin(texto);
  const plano = t.replace(/\*\*/g, '');
  doc.font(base).fontSize(size);
  const h = doc.heightOfString(plano, { width: w, lineGap }) + 1;
  const trozos = t.split(/(\*\*[^*]+\*\*)/).filter(Boolean);
  doc.fillColor(color).text('', x, y, { width: w, lineGap, continued: true });
  trozos.forEach((tr, i) => {
    const b = /^\*\*.*\*\*$/.test(tr);
    doc.font(b ? negrita : base).text(b ? tr.slice(2, -2) : tr, { width: w, lineGap, continued: i < trozos.length - 1 });
  });
  doc.font(base);
  return h;
}
const alto = (doc, t, w, size, font = 'Helvetica', lineGap = 1) => { doc.font(font).fontSize(size); return doc.heightOfString(latin(String(t ?? '')).replace(/\*\*/g, ''), { width: w, lineGap }) + 1; };

/* ---------- cabecera y pie (comunes) ---------- */
function cabecera(doc, E, x0, W, { derecha = null, size = 13.5, logo = null } = {}) {
  let y = 26;
  // logo de la empresa (Ajustes › Empresa): a la izquierda, y el nombre se corre a su derecha
  let xt = x0; let anchoLogo = 0;
  if (logo) {
    try { doc.image(logo, x0, 24, { fit: [78, 38] }); anchoLogo = 78 + 10; xt = x0 + anchoLogo; } catch { anchoLogo = 0; xt = x0; }
  }
  const wIzq = (derecha ? W * 0.74 : W * 0.64) - anchoLogo;
  const sub = [E.razon, E.cif && `CIF ${E.cif}`].filter(Boolean).join(' · ');
  if (sub) { doc.font('Helvetica-Bold').fontSize(7).fillColor(C.ambar).text(latin(sub.toUpperCase()), xt, y, { width: wIzq, characterSpacing: 0.3 }); y += 10; }
  doc.font('Helvetica-Bold').fontSize(size).fillColor(C.osc).text(latin(E.marca.toUpperCase()), xt, y, { width: wIzq });
  let yMarca = y + alto(doc, E.marca.toUpperCase(), wIzq, size, 'Helvetica-Bold');
  if (E.lema) { doc.font('Helvetica').fontSize(7.5).fillColor(C.gris2).text(latin(E.lema), xt, yMarca + 1, { width: wIzq }); yMarca += alto(doc, E.lema, wIzq, 7.5) + 1; }
  if (derecha) derecha(26);
  else {
    const info = [E.direccion, [E.telefono && `Tel: ${E.telefono}`, E.movil && `WhatsApp: ${E.movil}`].filter(Boolean).join(' · '), [E.email, E.web].filter(Boolean).join(' · ')].filter(Boolean).join('\n');
    doc.font('Helvetica').fontSize(7).fillColor(C.gris).text(latin(info), x0 + W * 0.55, 27, { width: W * 0.45, align: 'right', lineGap: 1 });
  }
  y = Math.max(yMarca, 62) + 4;
  doc.moveTo(x0, y).lineTo(x0 + W, y).lineWidth(2.5).strokeColor(C.osc).stroke().lineWidth(1);
  return y + 10;
}
function pies(doc, E, x0, W, codigo, interno) {
  const r = doc.bufferedPageRange();
  const txt = latin([E.marca, E.razon, E.cif && `CIF: ${E.cif}`, E.direccion].filter(Boolean).join(' · '));
  for (let i = r.start; i < r.start + r.count; i++) {
    doc.switchToPage(i);
    const yb = doc.page.height - 22;
    doc.moveTo(x0, yb - 4).lineTo(x0 + W, yb - 4).strokeColor(C.linea).stroke();
    doc.font('Helvetica').fontSize(6.5).fillColor(C.gris2)
      .text(`${interno ? 'USO INTERNO · ' : ''}${txt}`, x0, yb, { width: W - 120, align: 'left', lineBreak: false, height: 9 })
      .text(`${codigo} · pág. ${i - r.start + 1}/${r.count}`, x0 + W - 110, yb, { width: 110, align: 'right', lineBreak: false, height: 9 });
  }
}

/* ---------- presupuesto para el cliente ---------- */
async function cliente(p, aj, { detallado = false } = {}) {
  const E = empresa(aj, p.marca);
  const doc = new PDFDocument({ size: 'A4', margins: { top: 28, bottom: 34, left: 34, right: 34 }, bufferPages: true, info: { Title: `Presupuesto ${p.codigo}`, Author: E.marca } });
  const x0 = 34; const W = doc.page.width - 68; const fin = () => doc.page.height - 40;
  const logo = await logoDe(E);
  let y = cabecera(doc, E, x0, W, { logo });
  const nueva = () => { doc.addPage(); y = cabecera(doc, E, x0, W, { logo }); };
  const sitio = (h) => { if (y + h > fin()) { nueva(); return true; } return false; };

  // título
  const tit = `PRESUPUESTO ${p.codigo} — ${String(p.titulo || '').toUpperCase()}`;
  doc.font('Helvetica-Bold').fontSize(11).fillColor(C.osc).text(latin(tit), x0, y, { width: W }); y += alto(doc, tit, W, 11, 'Helvetica-Bold') + 4;
  if (p.dto_necesita) { doc.font('Helvetica-Bold').fontSize(9).fillColor('#c0392b').text('BORRADOR · descuento pendiente de aprobación: no enviar al cliente', x0, y, { width: W }); y += 14; }

  // alcance
  const alc = p.alcance || null;
  if (alc) {
    const txt = `**ALCANCE DEL SUMINISTRO:** ${alc}`;
    const h = alto(doc, txt, W - 18, 8) + 10;
    doc.rect(x0, y, W, h).fill(C.verdeBg); doc.rect(x0, y, 3, h).fill(C.verde);
    rico(doc, txt, x0 + 10, y + 5, W - 18, { size: 8, color: C.verdeTxt }); y += h + 8;
  }

  // ficha: dos columnas de pares etiqueta/valor; lo que está vacío no sale
  const atencion = [p.atencion, [p.obra, p.obra_direccion].filter(Boolean).join(', ')].filter(Boolean).join(' · ');
  const contacto = [p.cliente_telefono && `Tel: ${p.cliente_telefono}`, p.cliente_email].filter(Boolean).join(' · ');
  const izq = [
    ['Cliente', `**${p.cliente || '—'}**${p.cliente_cif ? ` (CIF: ${p.cliente_cif})` : ''}`],
    p.cliente_direccion ? ['Domicilio', p.cliente_direccion] : null,
    atencion ? ['Atención / Obra', atencion] : null,
    contacto ? ['Contacto', contacto] : null,
    p.calidad ? ['Calidad / Normativa', p.calidad] : null,
  ].filter(Boolean);
  const pago = p.forma_pago || aj.presupuestos?.forma_pago || '100% a la aceptación del presupuesto';
  const der = [
    ['Presupuesto Nº', `**${p.codigo}**`],
    ['Fecha / Validez', `${fechaLarga(p.enviado_en ? new Date(p.enviado_en) : new Date())} · ${p.validez_dias || 30} días`],
    p.plazo ? ['Plazo estimado', p.plazo] : null,
    ['Forma de pago', pago],
    ['Impuestos', p.iva_corto || 'IVA 21 %'],
  ].filter(Boolean);
  const filas = [];
  for (let i = 0; i < Math.max(izq.length, der.length); i++) {
    const a = izq[i]; const b2 = der[i];
    filas.push(a && b2 ? [a[0], a[1], b2[0], b2[1]] : a ? [a[0], a[1]] : ['', '', b2[0], b2[1]]);
  }
  const wl = W * 0.17; const wv = W * 0.36; const wl2 = W * 0.15; const wv2 = W - wl - wv - wl2;
  for (const f of filas) {
    const ancho = f.length === 2 ? W - wl : wv;
    const h = Math.max(alto(doc, f[1], ancho - 8, 8), f[3] ? alto(doc, f[3], wv2 - 8, 8) : 0, alto(doc, f[0], wl - 8, 8, 'Helvetica-Bold')) + 8;
    sitio(h);
    const celda = (x, w, t, lbl) => {
      if (lbl) doc.rect(x, y, w, h).fill(C.lbl);
      doc.rect(x, y, w, h).strokeColor(C.borde).stroke();
      if (lbl) doc.font('Helvetica-Bold').fontSize(8).fillColor('#334155').text(latin(t), x + 4, y + 4, { width: w - 8 });
      else rico(doc, t, x + 4, y + 4, w - 8, { size: 8 });
    };
    if (f[0]) { celda(x0, wl, f[0], true); celda(x0 + wl, ancho, f[1]); } else celda(x0, wl + wv, '', false);
    if (f.length === 4) { celda(x0 + wl + wv, wl2, f[2], true); celda(x0 + wl + wv + wl2, wv2, f[3]); }
    y += h;
  }
  y += 10;

  // fotos y planos del cliente: una a lo ancho, o dos por fila
  const fotos = await imagenesDe(p.id);
  if (fotos.length) {
    const porFila = fotos.length === 1 ? 1 : 2;
    const hueco = 10;
    const cw2 = (W - hueco * (porFila - 1)) / porFila;
    const maxH = fotos.length === 1 ? 205 : 160;
    sitio(28);
    doc.font('Helvetica-Bold').fontSize(8).fillColor(C.osc).text('IMÁGENES DE REFERENCIA', x0, y, { width: W, characterSpacing: 0.3 });
    y += 13;
    for (let i = 0; i < fotos.length; i += porFila) {
      const cajas = fotos.slice(i, i + porFila).map((f) => {
        let im = null; try { im = doc.openImage(f.datos); } catch { return null; }
        const esc = Math.min(cw2 / im.width, maxH / im.height);
        return { f, w: im.width * esc, h: im.height * esc };
      }).filter(Boolean);
      if (!cajas.length) continue;
      const hImg = Math.max(...cajas.map((c2) => c2.h));
      const conPie = cajas.some((c2) => c2.f.pie);
      const hFila = hImg + 8 + (conPie ? 12 : 0);
      sitio(Math.min(hFila + 4, fin() - 120));
      cajas.forEach((c2, j) => {
        const cx = x0 + j * (cw2 + hueco);
        doc.rect(cx, y, cw2, hImg + 8).fillAndStroke('#f8fafc', C.borde);
        try { doc.image(c2.f.datos, cx + (cw2 - c2.w) / 2, y + 4 + (hImg - c2.h) / 2, { width: c2.w, height: c2.h }); } catch { /* no se puede dibujar */ }
        if (c2.f.pie) doc.font('Helvetica').fontSize(6.5).fillColor(C.gris2).text(latin(c2.f.pie), cx, y + hImg + 12, { width: cw2, align: 'center', lineBreak: false, height: 9 });
      });
      y += hFila + 4;
    }
    y += 6;
  }

  // partidas
  const cols = [['Nº', 0.095, 'center'], ['Concepto y Descripción Técnica', 0.505, 'left'], ['Ud.', 0.06, 'center'], ['Cant.', 0.09, 'right'], ['Precio Ud.', 0.12, 'right'], ['Subtotal', 0.13, 'right']];
  const xs = []; let acc = x0; for (const c of cols) { xs.push(acc); acc += c[1] * W; }
  const cabItems = () => {
    doc.rect(x0, y, W, 17).fill(C.osc);
    cols.forEach(([t, w, a], i) => doc.font('Helvetica-Bold').fontSize(8).fillColor('#fff').text(t, xs[i] + 4, y + 5, { width: w * W - 8, align: a }));
    y += 17;
  };
  cabItems();
  const sitioItems = (h) => { if (y + h > fin()) { nueva(); cabItems(); } };
  // Las opciones (alternativas y suplementos) no van en los capítulos: tienen su propio bloque más abajo
  const caps = p.capitulos.map((c) => ({ ...c, partidas: c.partidas.filter((pa) => !pa.opcion_id) })).filter((c) => c.partidas.length);
  const variosCaps = caps.length > 1;
  const pintarPartida = (pa, cod) => {
      const wDesc = cols[1][1] * W - 8;
      const nom = pa.nombre || ''; const des = pa.descripcion && pa.descripcion !== pa.nombre ? pa.descripcion : '';
      let h = alto(doc, nom, wDesc, 8.5, 'Helvetica-Bold') + (des ? alto(doc, des, wDesc, 7.5) + 3 : 0) + 10;
      const desglose = detallado ? pa.lineas.filter((l) => l.precio != null) : [];
      if (desglose.length) h += 12 + desglose.length * 9.5;
      const piezas = pa.desglose_kg ? (pa.piezas || []) : [];
      if (piezas.length) h += 4 + (piezas.length + 1) * 9.5;
      sitioItems(Math.min(h, fin() - 140));
      // números primero (en la primera línea de la partida), luego nombre y descripción (que puede seguir en otra página)
      const fCod = cod.length > 9 ? 6.5 : cod.length > 7 ? 7.5 : 8.5;
      doc.font('Helvetica-Bold').fontSize(fCod).fillColor(C.osc).text(latin(cod), xs[0] + 2, y + 5, { width: cols[0][1] * W - 4, align: 'center' });
      doc.font('Helvetica').fontSize(8.5).fillColor(C.texto).text(ud(pa.unidad), xs[2], y + 5, { width: cols[2][1] * W, align: 'center' });
      doc.font('Helvetica-Bold').text(cant(pa.medicion), xs[3], y + 5, { width: cols[3][1] * W - 4, align: 'right' });
      doc.font('Helvetica').text(eur(pa.venta_ud), xs[4], y + 5, { width: cols[4][1] * W - 4, align: 'right' });
      doc.font('Helvetica-Bold').text(eur(pa.venta), xs[5], y + 5, { width: cols[5][1] * W - 4, align: 'right' });
      if (pa.dto) doc.font('Helvetica').fontSize(7).fillColor(C.gris).text(`Dto. ${pct(pa.dto_pct)} %`, xs[4], y + 16, { width: cols[4][1] * W - 4, align: 'right' })
        .text(`(${eur(pa.venta_bruta)})`, xs[5], y + 16, { width: cols[5][1] * W - 4, align: 'right' }).fontSize(8.5).fillColor(C.texto);
      let yy = y + 5;
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor(C.osc).text(latin(nom), xs[1] + 4, yy, { width: wDesc }); yy += alto(doc, nom, wDesc, 8.5, 'Helvetica-Bold') + 2;
      if (des) {
        for (const parrafo of String(des).split('\n')) {
          const hp = alto(doc, parrafo || ' ', wDesc, 7.5);
          if (yy + hp > fin()) { nueva(); cabItems(); yy = y + 4; }
          rico(doc, parrafo || ' ', xs[1] + 4, yy, wDesc, { size: 7.5, color: C.gris }); yy += hp;
        }
      }
      if (piezas.length) {
        // hierro de obra: cada pieza con su medida y peso, y los kg de la partida
        yy += 3;
        for (const x of piezas) {
          if (yy + 10 > fin()) { nueva(); cabItems(); yy = y + 4; }
          const med = x.ml != null ? ` · L = ${num(x.ml * 1000, 0)} mm` : '';
          doc.font('Helvetica').fontSize(7.5).fillColor(C.texto).text(latin(`${x.concepto}${med} · ${num(x.kg, 2)} kg${piezas.length > 1 ? '' : `/${ud(pa.unidad)}`}`), xs[1] + 10, yy, { width: wDesc - 6 }); yy += 9.5;
        }
        doc.font('Helvetica-Bold').fontSize(7.5).fillColor(C.osc).text(latin(`Peso: ${num(pa.kg_ud, 2)} kg/${ud(pa.unidad)} × ${cant(pa.medicion)} = ${num(pa.kg, 2)} kg`), xs[1] + 10, yy, { width: wDesc - 6 }); yy += 9.5;
      }
      y = Math.max(yy, y + (pa.dto ? 26 : 17)) + 3;
      if (desglose.length) {
        // descomposición a precio de VENTA por unidad de partida (sin costes ni márgenes)
        doc.font('Helvetica-Oblique').fontSize(7).fillColor(C.gris2).text(`Descomposición por ${ud(pa.unidad)}:`, xs[1] + 10, y, { width: wDesc }); y += 10;
        for (const l of desglose) {
          if (y + 10 > fin()) { nueva(); cabItems(); }
          const pv = r2(l.precio * p.k);
          doc.font('Helvetica').fontSize(7).fillColor(C.gris)
            .text(latin(l.concepto), xs[1] + 16, y, { width: wDesc - 120, lineBreak: false, height: 9 })
            .text(`${cant(l.cantidad_ud)} ${ud(l.unidad)} × ${eur(pv)}`, xs[1] + wDesc - 104, y, { width: 104, align: 'right', lineBreak: false })
            .text(eur(r2(l.cantidad_ud * pv)), xs[4], y, { width: cols[4][1] * W - 4, align: 'right', lineBreak: false });
          y += 9.5;
        }
        y += 3;
      }
      doc.moveTo(x0, y).lineTo(x0 + W, y).strokeColor(C.borde).stroke(); y += 1;
  };

  caps.forEach((c, ci) => {
    if (variosCaps) {
      sitioItems(52);   // cabecera + al menos una partida: que no se quede sola al pie de la página
      doc.rect(x0, y, W, 16).fill(C.lbl);
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor(C.osc).text(latin(`${c.codigo || ci + 1}. ${String(c.nombre || '').toUpperCase()}`), x0 + 4, y + 4, { width: W * 0.8 });
      doc.text(eur(c.venta_base ?? c.venta), x0, y + 4, { width: W - 4, align: 'right' });
      y += 16;
    }
    c.partidas.forEach((pa, pi) => pintarPartida(pa, pa.codigo || `${c.codigo || ci + 1}.${String(pi + 1).padStart(2, '0')}`));
  });

  /* Bloques de opciones: cada alternativa y cada suplemento, con sus partidas.
     No se suman a la base de arriba: la tabla comparativa de más abajo hace las cuentas. */
  const opciones = (p.opciones || []).filter((o) => o.partidas && o.partidas.length);
  for (const o of opciones) {
    const tit = `${o.suplemento ? 'SUPLEMENTO OPCIONAL' : 'OPCIÓN'} — ${String(o.nombre || '').toUpperCase()}${o.recomendada ? ' · RECOMENDADA' : ''}`;
    const sub = o.descripcion || (o.suplemento ? 'Se suma a la opción que se elija.' : 'Alternativa: se elige una.');
    const hSub = alto(doc, sub, W - 16, 7) + 4;
    sitioItems(20 + hSub + 24);
    doc.rect(x0, y, W, 17).fill(o.suplemento ? '#b45309' : C.osc);
    doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#fff').text(latin(tit), x0 + 5, y + 5, { width: W * 0.72 });
    doc.text(eur(o.venta), x0, y + 5, { width: W - 5, align: 'right' });
    y += 17;
    doc.rect(x0, y, W, hSub).fill(o.suplemento ? '#fffbeb' : C.azulBg);
    doc.font('Helvetica').fontSize(7).fillColor(C.gris).text(latin(sub), x0 + 8, y + 2, { width: W - 16 });
    y += hSub;
    // en las alternativas el código lleva su letra, para que A y B no salgan con el mismo número
    // (en los suplementos no hace falta: ya lo dice la cabecera del bloque)
    const letra = o.suplemento ? '' : `-${String.fromCharCode(65 + opciones.filter((x) => !x.suplemento).indexOf(o))}`;
    o.partidas.forEach((pa, pi) => pintarPartida(pa, `${pa.codigo || String(pi + 1).padStart(2, '0')}${letra}`));
  }
  y += 10;

  /* Resumen comparativo de opciones: el cliente ve lo que cuesta cada combinación */
  const combis = p.combinaciones || [];
  if (combis.length > 1) {
    const ccols = [['Configuración', 0.44, 'left'], ['Base Imponible', 0.19, 'right'], [p.iva_regimen === 'isp' ? 'IVA' : `IVA ${pct(p.iva_pct)} %`, 0.17, 'right'], ['TOTAL', 0.2, 'right']];
    const cxs = []; let ca = x0; for (const c2 of ccols) { cxs.push(ca); ca += c2[1] * W; }
    sitio(30 + combis.length * 17);
    doc.font('Helvetica-Bold').fontSize(9).fillColor(C.osc).text('RESUMEN COMPARATIVO DE OPCIONES', x0, y, { width: W, characterSpacing: 0.3 }); y += 14;
    doc.rect(x0, y, W, 16).fill(C.osc);
    ccols.forEach(([t, w, a2], i) => doc.font('Helvetica-Bold').fontSize(7.5).fillColor('#fff').text(t, cxs[i] + 4, y + 5, { width: w * W - 8, align: a2 }));
    y += 16;
    for (const cb of combis) {
      const nom = [cb.opcion, ...cb.suplementos.map((x2) => `+ ${x2.nombre}`)].filter(Boolean).join(' ') || 'Presupuesto base';
      const etq = cb.recomendada && !cb.suplementos.length ? ' (recomendada)' : cb.recomendada ? ' (recomendada)' : '';
      const h2 = Math.max(alto(doc, nom + etq, ccols[0][1] * W - 8, 8, 'Helvetica-Bold'), 9) + 8;
      if (y + h2 > fin()) { nueva(); }
      if (cb.recomendada) doc.rect(x0, y, W, h2).fill(C.verdeBg);
      doc.rect(x0, y, W, h2).strokeColor(C.borde).stroke();
      doc.font('Helvetica-Bold').fontSize(8).fillColor(C.osc).text(latin(nom), cxs[0] + 4, y + 4, { width: ccols[0][1] * W - 8, continued: !!etq });
      if (etq) doc.font('Helvetica-Oblique').fillColor(C.verdeTxt).text(latin(etq), { width: ccols[0][1] * W - 8 });
      doc.font('Helvetica').fontSize(8).fillColor(C.texto).text(eur(cb.base), cxs[1], y + 4, { width: ccols[1][1] * W - 6, align: 'right' })
        .text(eur(cb.iva), cxs[2], y + 4, { width: ccols[2][1] * W - 6, align: 'right' })
        .font('Helvetica-Bold').text(eur(cb.total), cxs[3], y + 4, { width: ccols[3][1] * W - 6, align: 'right' });
      y += h2;
    }
    if (p.dto_general) {
      // los bloques de arriba van antes del descuento: hay que decirlo o no cuadran las sumas
      y += 3;
      doc.font('Helvetica-Oblique').fontSize(7).fillColor(C.gris2)
        .text(latin(`Los importes de esta tabla ya llevan el descuento comercial del ${pct(p.dto_general_pct)} %; los de cada bloque de arriba son antes del descuento.`), x0 + 4, y, { width: W - 8 });
      y += 11;
    }
    if ((p.suplementos_sueltos || []).length) {
      y += 4;
      for (const sp of p.suplementos_sueltos) {
        doc.font('Helvetica').fontSize(7.5).fillColor(C.gris).text(latin(`Suplemento opcional «${sp.nombre}»: ${eur(sp.venta)} (sin IVA), se suma a la opción que se elija.`), x0 + 4, y, { width: W - 8 });
        y += 11;
      }
    }
    y += 12;
  }

  // totales
  const idsSel = new Set([p.seleccion?.opcion_id, ...(p.seleccion?.suplementos || []).map((x2) => x2.id)].filter(Boolean));
  const partidasSel = [...caps.flatMap((c) => c.partidas), ...opciones.filter((o) => idsSel.has(o.id)).flatMap((o) => o.partidas)];
  const conKg = partidasSel.filter((pa) => pa.desglose_kg && pa.kg);
  if (conKg.length) { sitio(16); doc.font('Helvetica-Bold').fontSize(8).fillColor(C.osc).text(`Peso total del suministro: ${num(conKg.reduce((s, pa) => s + pa.kg, 0), 2)} kg`, x0, y + 2, { width: W, align: 'right' }); y += 14; }
  const ivaPct = p.iva_pct == null ? 21 : Number(p.iva_pct);
  const iva = p.iva != null ? Number(p.iva) : r2(p.venta * ivaPct / 100);
  const ivaTxt = p.iva_txt || 'IVA Régimen General (21 %)';
  const tw = W * 0.44; const tx = x0 + W - tw;
  sitio((p.dto_general ? 94 : 62) + (p.seleccion?.opcion ? 14 : 0));
  // con opciones, los totales de abajo son los de UNA combinación: hay que decir cuál
  if (p.seleccion?.opcion) {
    const q2 = [p.seleccion.opcion, ...(p.seleccion.suplementos || []).map((x2) => `+ ${x2.nombre}`)].join(' ');
    doc.font('Helvetica-Bold').fontSize(8).fillColor(C.gris).text(latin(`Importes de: ${q2}`), tx, y, { width: tw, align: 'right' });
    y += 12;
  }
  [...(p.dto_general ? [['Suma de partidas', eur(p.suma), ''], [`Descuento comercial (${pct(p.dto_general_pct)} %)`, `-${eur(p.dto_general)}`, '']] : []),
    ['Base Imponible', eur(p.venta), 'b'], [p.iva_regimen === 'isp' ? 'IVA' : `IVA (${pct(ivaPct)} %)`, eur(iva), ''], ['TOTAL PRESUPUESTO', eur(r2(p.venta + iva)), 'g']].forEach(([t, v, k]) => {
    const h = k === 'g' ? 19 : 16;
    if (k === 'g') doc.rect(tx, y, tw, h).fill(C.total);
    doc.rect(tx, y, tw, h).strokeColor(C.borde).stroke();
    doc.font(k ? 'Helvetica-Bold' : 'Helvetica').fontSize(k === 'g' ? 10 : 8.5).fillColor(C.osc)
      .text(t, tx + 6, y + (k === 'g' ? 5 : 4), { width: tw * 0.6 }).text(v, tx, y + (k === 'g' ? 5 : 4), { width: tw - 6, align: 'right' });
    y += h;
  });
  if (p.iva_regimen && p.iva_regimen !== 'general') {
    const h = alto(doc, ivaTxt, tw - 8, 7) + 4;
    doc.font('Helvetica').fontSize(7).fillColor(C.gris2).text(latin(ivaTxt), tx + 4, y + 3, { width: tw - 8 });
    y += h;
  }
  y += 12;

  // por qué recomendamos esta solución (lo escribe la IA; va antes de las condiciones)
  const rec = lineas(p.recomendacion);
  if (rec.length) {
    const rw = W - 20;
    const hr = rec.reduce((s2, l) => s2 + alto(doc, l, rw - 10, 7.5) + 2, 0) + 26;
    sitio(Math.min(hr, fin() - 100));
    doc.roundedRect(x0, y, W, hr, 3).fillAndStroke(C.azulBg, C.borde);
    let yy = y + 8;
    doc.font('Helvetica-Bold').fontSize(8).fillColor(C.osc).text('POR QUÉ RECOMENDAMOS ESTA SOLUCIÓN', x0 + 10, yy, { width: rw, characterSpacing: 0.3 }); yy += 13;
    for (const l of rec) { doc.font('Helvetica').fontSize(7.5).fillColor(C.texto).text('•', x0 + 10, yy); yy += rico(doc, l, x0 + 19, yy, rw - 10, { size: 7.5 }) + 2; }
    y += hr + 6;
  }

  // condiciones y exclusiones (la forma de pago, el plazo y la validez ya van en la ficha de arriba)
  const conds = lineas(p.condiciones);
  const excl = lineas(p.exclusiones);
  if (conds.length || excl.length) {
    const dos = conds.length > 0 && excl.length > 0;
    const cw = dos ? (W - 30) / 2 : W - 20;
    const hLista = (ls) => ls.reduce((s2, l) => s2 + alto(doc, l, cw - 10, 7.5) + 2, 0);
    const hc = Math.max(hLista(conds), hLista(excl)) + 26;
    sitio(Math.min(hc, fin() - 100));
    doc.roundedRect(x0, y, W, hc, 3).fillAndStroke(C.conds, C.borde);
    const lista = (titulo, ls, x) => {
      if (!ls.length) return;
      let yy = y + 8;
      doc.font('Helvetica-Bold').fontSize(8).fillColor(C.osc).text(titulo.toUpperCase(), x, yy, { width: cw, characterSpacing: 0.3 }); yy += 13;
      for (const l of ls) { doc.font('Helvetica').fontSize(7.5).fillColor(C.texto).text('•', x, yy); yy += rico(doc, l, x + 9, yy, cw - 10, { size: 7.5 }) + 2; }
    };
    lista('Condiciones comerciales y logística', conds, x0 + 10);
    lista('Exclusiones y aclaraciones técnicas', excl, dos ? x0 + 20 + cw : x0 + 10);
    y += hc + 6;
  }

  // cláusulas (las del presupuesto, con sus variables rellenas)
  const cls = Array.isArray(p.clausulas) ? p.clausulas : [];
  if (cls.length) {
    nueva();   // las cláusulas empiezan en su propia página: la primera es la comercial
    y += 4;
    doc.font('Helvetica-Bold').fontSize(9).fillColor(C.osc).text('CLÁUSULAS', x0, y, { width: W, characterSpacing: 0.3 }); y += 14;
    for (const c of cls) {
      const t = `**${c.n}. ${c.titulo}.** ${c.texto}`;
      sitio(alto(doc, t, W, 7.5) + 4);
      y += rico(doc, t, x0, y, W, { size: 7.5 }) + 4;
    }
  }
  // aceptación: firmada en línea por el cliente, o el hueco para firmar a mano
  const ac = p.aceptacion;
  sitio(110);
  y += 6;
  doc.roundedRect(x0, y, W, 96, 3).strokeColor(C.borde).stroke();
  doc.font('Helvetica-Bold').fontSize(8.5).fillColor(C.osc).text('ACEPTACIÓN DEL CLIENTE', x0 + 10, y + 8, { width: W - 20 });
  doc.font('Helvetica').fontSize(7.5).fillColor(C.texto).text(latin(`El cliente acepta este presupuesto${cls.length ? ' y sus cláusulas' : ''} y encarga los trabajos descritos.`), x0 + 10, y + 21, { width: W - 20 });
  if (ac) {
    const fh = new Date(ac.decidido_en).toLocaleString('es-ES', { timeZone: 'Europe/Madrid' });
    doc.font('Helvetica').fontSize(8).fillColor(C.texto).text(latin(`Nombre: ${ac.nombre}\nDNI/NIF: ${ac.dni}${ac.cargo ? `\nCargo: ${ac.cargo}` : ''}\nFecha: ${fh}`), x0 + 10, y + 38, { width: W * 0.45, lineGap: 2 });
    try { if (ac.firma_ruta) doc.image(require('path').join(process.env.ARCHIVOS_DIR || require('path').join(__dirname, '..', 'datos-archivos'), ac.firma_ruta), x0 + W * 0.52, y + 32, { fit: [W * 0.44, 58] }); } catch { /* sin imagen */ }
    doc.font('Helvetica').fontSize(6.5).fillColor(C.gris2).text('Firmado electrónicamente (firma electrónica simple con correo verificado).', x0 + W * 0.52, y + 84, { width: W * 0.46 });
  } else {
    doc.font('Helvetica').fontSize(8).fillColor(C.gris).text('Nombre y DNI/NIF:', x0 + 10, y + 42).text('Fecha:', x0 + 10, y + 66).text('Firma:', x0 + W * 0.52, y + 42);
    doc.moveTo(x0 + 90, y + 52).lineTo(x0 + W * 0.48, y + 52).moveTo(x0 + 45, y + 76).lineTo(x0 + W * 0.48, y + 76).strokeColor(C.borde).stroke();
  }
  y += 104;

  pies(doc, E, x0, W, p.codigo, false);
  doc.end();
  return doc;
}

/* ---------- documento interno de costes ---------- */
async function interno(p, aj) {
  const E = empresa(aj, p.marca);
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margins: { top: 28, bottom: 34, left: 34, right: 34 }, bufferPages: true, info: { Title: `Costes ${p.codigo} (interno)`, Author: E.marca } });
  const x0 = 34; const W = doc.page.width - 68; const fin = () => doc.page.height - 40;
  const logo = await logoDe(E);
  const chips = (yy) => {
    const t1 = 'USO INTERNO EXCLUSIVO'; const t2 = p.codigo;
    doc.font('Helvetica-Bold').fontSize(7.5);
    const w2 = doc.widthOfString(t2) + 14; const w1 = doc.widthOfString(t1) + 14;
    doc.roundedRect(x0 + W - w2, yy, w2, 15, 2).fill(C.osc); doc.fillColor('#fff').text(t2, x0 + W - w2, yy + 4, { width: w2, align: 'center' });
    doc.roundedRect(x0 + W - w2 - w1 - 6, yy, w1, 15, 2).fill(C.osc); doc.fillColor('#fff').text(t1, x0 + W - w2 - w1 - 6, yy + 4, { width: w1, align: 'center' });
  };
  const E2 = { ...E, marca: `${E.marca} · Documento interno de costes y producción` };
  let y = cabecera(doc, E2, x0, W, { derecha: chips, size: 11.5, logo });
  const nueva = () => { doc.addPage(); y = cabecera(doc, E2, x0, W, { derecha: chips, size: 11.5, logo }); };

  const tit = `ESTUDIO ECONÓMICO Y TÉCNICO: ${String(p.titulo || '').toUpperCase()}`;
  doc.font('Helvetica-Bold').fontSize(11).fillColor(C.osc).text(latin(tit), x0, y, { width: W }); y += alto(doc, tit, W, 11, 'Helvetica-Bold') + 4;
  const ban = `**CLIENTE: ${p.cliente || '—'}** | ${p.alcance || p.ia_resumen || p.titulo || ''} Venta: **${eur(p.venta)} + IVA**.`;
  const hb = alto(doc, ban, W - 18, 8) + 10;
  doc.rect(x0, y, W, hb).fill(C.verdeBg); doc.rect(x0, y, 3, hb).fill(C.verde);
  rico(doc, ban, x0 + 10, y + 5, W - 18, { size: 8, color: C.verdeTxt }); y += hb + 10;

  // 1. costes directos
  const sec = (t) => { if (y + 40 > fin()) nueva(); doc.font('Helvetica-Bold').fontSize(9.5).fillColor(C.osc).text(t, x0, y); y += 14; };
  sec('1. DESGLOSE DETALLADO DE COSTES DIRECTOS');
  const cols = [['Tipo', 0.115, 'left'], ['Concepto', 0.305, 'left'], ['Ud.', 0.05, 'center'], ['Cant. / ud', 0.08, 'right'], ['Cant. total', 0.08, 'right'],
    ['Coste unit.', 0.09, 'right'], ['Coste total', 0.1, 'right'], ['Origen del precio', 0.18, 'left']];
  const xs = []; let acc = x0; for (const c of cols) { xs.push(acc); acc += c[1] * W; }
  const cab = () => { doc.rect(x0, y, W, 16).fill(C.osc); cols.forEach(([t, w, a], i) => doc.font('Helvetica-Bold').fontSize(7.5).fillColor('#fff').text(t, xs[i] + 3, y + 5, { width: w * W - 6, align: a })); y += 16; };
  const sitio = (h) => { if (y + h > fin()) { nueva(); cab(); } };
  cab();
  const porTipo = {}; let horas = 0;
  // con opciones, el reparto de costes es el de la combinación que cuenta; las otras salen marcadas
  const dentro = new Set(p.ids_elegidas || []);
  const conOpciones = (p.opciones || []).length > 0;
  for (const c of p.capitulos) {
    for (const pa of c.partidas) {
      const cuenta = !conOpciones || dentro.has(pa.id);
      sitio(30);
      doc.rect(x0, y, W, 15).fill(cuenta ? C.lbl : '#fff7ed');
      doc.font('Helvetica-Bold').fontSize(8).fillColor(cuenta ? C.osc : C.ambar)
        .text(latin(`${pa.codigo || ''} ${pa.nombre}${pa.opcion ? ` · ${pa.opcion.suplemento ? 'suplemento' : 'opción'}: ${pa.opcion.nombre}${cuenta ? '' : ' (fuera del precio)'}` : ''}`), x0 + 4, y + 4, { width: W * 0.55, lineBreak: false, height: 10 })
        .text(`${cant(pa.medicion)} ${ud(pa.unidad)} · coste ${eur(pa.coste_ud)}/${ud(pa.unidad)} · venta ${eur(pa.venta_ud)}/${ud(pa.unidad)}`, x0 + W * 0.55, y + 4, { width: W * 0.45 - 4, align: 'right', lineBreak: false });
      y += 15;
      for (const l of pa.lineas) {
        const info = l.precio_info || {};
        const origen = [ESTADO_TXT[l.estado_precio] || l.estado_precio, info.proveedor, info.fecha && String(info.fecha).slice(0, 10), l.calculo ? `calc. ${l.calculo.replace('_perfiles', '')}` : null].filter(Boolean).join(' · ');
        const h = Math.max(alto(doc, l.concepto, cols[1][1] * W - 6, 7.5), alto(doc, origen, cols[7][1] * W - 6, 7)) + 5;
        sitio(h);
        const v = [TIPO_TXT[l.tipo] || l.tipo, l.concepto, ud(l.unidad), cant(l.cantidad_ud), cant(l.cantidad_total), l.precio == null ? '—' : eur(l.precio), l.precio == null ? 'sin precio' : eur(l.importe), origen];
        v.forEach((t, i) => doc.font(i === 6 ? 'Helvetica-Bold' : 'Helvetica').fontSize(i === 7 ? 7 : 7.5)
          .fillColor(i === 7 && ['estimado', 'solicitado'].includes(l.estado_precio) ? C.ambar : l.precio == null && i >= 5 ? '#b91c1c' : C.texto)
          .text(latin(t), xs[i] + 3, y + 2.5, { width: cols[i][1] * W - 6, align: cols[i][2] }));
        y += h;
        doc.moveTo(x0, y).lineTo(x0 + W, y).strokeColor(C.linea).stroke();
        if (cuenta) {
          porTipo[l.tipo] = r2((porTipo[l.tipo] || 0) + (l.importe || 0));
          if (['mano_obra'].includes(l.tipo) && ud(l.unidad) === 'h') horas += l.cantidad_total || 0;
        }
      }
    }
  }
  sitio(18);
  doc.rect(x0, y, W, 17).fill(C.total);
  doc.font('Helvetica-Bold').fontSize(8.5).fillColor(C.osc).text('COSTE DIRECTO TOTAL', x0 + 4, y + 5, { width: W * 0.5 })
    .text(eur(p.coste), xs[6] + 3, y + 5, { width: cols[6][1] * W - 6, align: 'right' });
  y += 26;

  // 2. rentabilidad + reparto (dos tablas lado a lado)
  if (y + 150 > fin()) nueva();
  doc.font('Helvetica-Bold').fontSize(9.5).fillColor(C.osc).text('2. RENTABILIDAD COMERCIAL Y MÁRGENES', x0, y).text('3. REPARTO DEL COSTE', x0 + W * 0.53, y);
  y += 14;
  const ben = r2(p.venta - p.coste); const iva = p.iva != null ? Number(p.iva) : r2(p.venta * (p.iva_pct == null ? 21 : Number(p.iva_pct)) / 100);
  const rent = [
    ['Coste directo', eur(p.coste), p.venta ? `${num((p.coste / p.venta) * 100, 1)} %` : '—'],
    ...(p.dto_total ? [['Venta antes de descuentos', eur(p.venta_bruta), ''], [`Descuentos (${num(p.dto_total_pct, 1)} %${p.dto_motivo ? `: ${p.dto_motivo}` : ''})`, `-${eur(p.dto_total)}`, '']] : []),
    ['Precio de venta (base)', eur(p.venta), '100 %', 'b'],
    ['Beneficio bruto', `+${eur(ben)}`, p.venta ? `${num((ben / p.venta) * 100, 1)} %` : '—', 'v'],
    ['Margen sobre coste', `+${num(p.coste ? (ben / p.coste) * 100 : 0, 1)} %`, `GG ${num(p.gg_pct, 0)} % + benef. ${num(p.bi_pct, 0)} %`],
    [p.iva_regimen === 'isp' ? 'IVA repercutido (inversión del sujeto pasivo)' : `IVA repercutido (${pct(p.iva_pct == null ? 21 : p.iva_pct)} %)`, eur(iva), ''],
    ['TOTAL PRESUPUESTO CLIENTE', eur(r2(p.venta + iva)), '', 'g'],
  ];
  const tabla = (filas, x, w, anchos, cabs) => {
    let yy = y;
    doc.rect(x, yy, w, 15).fill(C.osc);
    let xx = x; cabs.forEach((t, i) => { doc.font('Helvetica-Bold').fontSize(7.5).fillColor('#fff').text(t, xx + 4, yy + 4, { width: anchos[i] * w - 8, align: i ? 'right' : 'left' }); xx += anchos[i] * w; });
    yy += 15;
    for (const f of filas) {
      const k = f[3];
      if (k === 'g') doc.rect(x, yy, w, 15).fill(C.total);
      xx = x;
      f.slice(0, 3).forEach((t, i) => {
        doc.font(k ? 'Helvetica-Bold' : 'Helvetica').fontSize(8).fillColor(k === 'v' ? C.verde : C.texto).text(latin(t), xx + 4, yy + 4, { width: anchos[i] * w - 8, align: i ? 'right' : 'left' });
        xx += anchos[i] * w;
      });
      yy += 15; doc.moveTo(x, yy).lineTo(x + w, yy).strokeColor(C.linea).stroke();
    }
    return yy;
  };
  const y1 = tabla(rent, x0, W * 0.5, [0.48, 0.27, 0.25], ['Concepto', 'Importe', '% s/ venta']);
  const rep = Object.entries(porTipo).filter(([, v]) => v).map(([t, v]) => [TIPO_TXT[t] || t, eur(v), p.coste ? `${num((v / p.coste) * 100, 1)} %` : '—']);
  if (horas) rep.push(['Horas de mano de obra', `${num(horas, 1)} h`, '']);
  const y2 = tabla(rep, x0 + W * 0.53, W * 0.47, [0.5, 0.28, 0.22], ['Tipo de coste', 'Importe', '% s/ coste']);
  y = Math.max(y1, y2) + 12;

  // 4. pendiente y observaciones
  const pend = []; let nEst = 0; let nSol = 0;
  for (const c of p.capitulos) for (const pa of c.partidas) for (const l of pa.lineas) { if (l.estado_precio === 'estimado') nEst++; if (l.estado_precio === 'solicitado') nSol++; }
  if (nEst) pend.push(`${nEst} precio(s) estimado(s): conviene confirmarlos antes de enviar.`);
  if (nSol) pend.push(`${nSol} precio(s) pedidos a proveedores, sin respuesta todavía.`);
  for (const d of (p.ia_dudas || [])) pend.push(`${d.partida ? `${d.partida}: ` : ''}${d.texto || d}`);
  if (p.notas) pend.push(...lineas(p.notas));
  if (pend.length) {
    if (y + 40 > fin()) nueva();
    doc.font('Helvetica-Bold').fontSize(9.5).fillColor(C.osc).text('4. PENDIENTE Y OBSERVACIONES PARA EL TALLER', x0, y); y += 14;
    for (const t of pend.slice(0, 40)) {
      const h = alto(doc, t, W - 12, 7.5) + 2;
      if (y + h > fin()) nueva();
      doc.font('Helvetica').fontSize(7.5).fillColor(C.texto).text('•', x0, y); rico(doc, t, x0 + 9, y, W - 12, { size: 7.5 }); y += h;
    }
  }
  pies(doc, E, x0, W, p.codigo, true);
  doc.end();
  return doc;
}

module.exports = { cliente, interno, util: { C, num, eur, cant, ud, latin, empresa, cabecera, pies, alto, fechaLarga, rico, logoDe, imagenesDe, lineas } };
