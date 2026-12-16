/* El Redactor (presupuestos v2): el documento para el cliente.
   · El agente lee el presupuesto ya compuesto (partidas, su descomposición SIN precios, cliente, obra, encargo,
     preguntas y observaciones abiertas) y propone: el formato (licitación, técnico-comercial o resumido), el resumen y
     «por qué recomendamos esta solución», los parámetros técnicos, la normativa, las condiciones (validez, pago, plazo,
     garantías, exclusiones, condiciones técnicas), el texto de cada partida y el correo al cliente. Queda «para revisar»:
     Pablo elige qué se queda. El Redactor no cambia cantidades ni precios.
   · El PDF sale de aquí en los tres formatos, con la marca elegida (HAM Menorca o Alufac, de Ajustes) y las cláusulas
     por defecto de la biblioteca. El envío y la aceptación con firma son los de siempre (presupuestos-aceptar.js). */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const PDFDocument = require('pdfkit');
const { query } = require('./db');
const auth = require('./auth');

const DIR = process.env.ARCHIVOS_DIR || path.join(__dirname, '..', 'datos-archivos');
const fallo = (s, m) => Object.assign(new Error(m), { status: s });
const texto = (v, n) => (v == null ? null : String(v).trim().slice(0, n) || null);
const r2 = (x) => Math.round((Number(x) || 0) * 100) / 100;
const U = () => require('./presupuestos-pdf').util;
const FORMATOS = { licitacion: 'Licitación / constructora', tecnico: 'Técnico-comercial', resumido: 'Resumido (una página)' };

/* ---------- lo que lee el Redactor ---------- */
function piezasDe(pa) {
  const mat = []; const oficios = new Set();
  const anda = (ls, mult) => { for (const l of ls || []) {
    const m = mult * (Number(l.rendimiento) || 0);
    if (l.tipo === 'mano_obra') { oficios.add(String(l.resumen || '').split('·')[0].trim()); continue; }
    if (l.tipo === 'compuesto' && l.hijos?.length) { anda(l.hijos, m); continue; }
    mat.push(`${l.pieza ? `${l.pieza}: ` : ''}${l.resumen} (${Math.round(m * 1000) / 1000} ${l.unidad} por ${pa.unidad})`);
  } };
  anda(pa.lineas, 1);
  return { piezas: mat.slice(0, 40), oficios: [...oficios].slice(0, 8) };
}
async function paraRedactar(p) {
  return {
    codigo: p.codigo, titulo: p.titulo, encargo: String(p.encargo || '').slice(0, 4000),
    cliente: { nombre: p.cliente, cif: p.cliente_cif, localidad: p.cliente_localidad, forma_pago_habitual: p.cliente_forma_pago, contacto: p.contacto, papel_contacto: p.contacto_papel },
    obra: { nombre: p.obra, direccion: p.obra_direccion, localidad: p.obra_localidad, promotor: p.obra_promotor, constructora: p.obra_constructora, direccion_facultativa: p.obra_df },
    importe_sin_iva: r2(p.venta), iva_pct: p.iva_pct, n_partidas: p.partidas,
    capitulos: p.capitulos.map((c) => ({ codigo: c.codigo, nombre: c.nombre, partidas: c.partidas.map((pa) => ({
      partida_id: pa.id, codigo: pa.codigo, resumen: pa.resumen, texto_actual: pa.texto || '', medicion: pa.medicion, unidad: pa.unidad,
      plantilla: pa.plantilla, kg_por_ud: pa.kg_ud || undefined, nota_del_agente: pa.agente_nota ? String(pa.agente_nota).replace(/^⏳[^\n]*\n?/, '').slice(0, 600) : undefined,
      ...piezasDe(pa) })) })),
    preguntas_al_cliente_sin_contestar: (p.preguntas || []).filter((x) => x.estado !== 'contestada').map((x) => x.texto),
    respuestas_del_cliente: (p.preguntas || []).filter((x) => x.respuesta).map((x) => `${x.texto} → ${x.respuesta}`),
    observaciones_abiertas: p.capitulos.flatMap((c) => c.partidas.flatMap((pa) => (pa.observaciones || []).filter((o) => o.estado === 'abierta').map((o) => `${pa.codigo}: ${o.texto}`))).slice(0, 30),
  };
}
function instrucciones(marca) {
  return [
    `Eres el REDACTOR de ${marca} (cerrajería y carpintería metálica en Menorca). Escribes el presupuesto que verá el cliente a partir de un presupuesto ya compuesto. No cambias cantidades ni precios, y NUNCA pones precios, horas ni costes en los textos.`,
    'FORMATO (elige uno y di por qué): «licitacion» si es una constructora, una obra con proyecto, promotor o dirección facultativa, o el encargo viene de unas mediciones/pliego; «resumido» si es un particular con 1-3 partidas sencillas; «tecnico» (técnico-comercial) en el resto: particular o empresa con un trabajo a medida que hay que explicar y vender.',
    'TEXTO DE CADA PARTIDA (para el cliente): una frase inicial que diga qué es, y luego lo que lleva SACADO DE SUS PIEZAS: perfiles y medidas, material y acabado con su norma (galvanizado en caliente UNE-EN ISO 1461; sistema de pintura ISO 12944 con su categoría C1-C5), anclajes y fijación, montaje y transporte incluidos. Lo que no esté respaldado por las piezas o la nota, escríbelo como «**A confirmar:** …», no lo afirmes. Pintura: el estándar de la casa es imprimación de adherencia en taller y esmalte de poliuretano 2C; NUNCA escribas «pintura al horno» ni «termolacado» salvo que la pieza lo diga. Si es de licitación y el texto actual ya es el de las mediciones del proyecto, respétalo y solo complétalo. Puedes usar **negrita** para la frase inicial. Máximo ~90 palabras por partida.',
    'RESUMEN: 2-4 frases de qué se hace, dónde y con qué. RECOMENDACION (formato técnico): por qué esta solución (material, durabilidad en ambiente marino, normativa, mantenimiento), sin exagerar. PARAMETROS (técnico): 3-6 pares cortos {clave, valor} (Material, Acabado, Altura, Uso, Ambiente…). NORMATIVA: solo la que aplique de verdad (CTE DB-SUA para barandillas y escaleras, DB-SI para puertas cortafuegos, UNE-EN 1090 para estructura…), una línea cada una.',
    'CONDICIONES: validez 30 días (60 en licitación). Forma de pago: hasta ~3.000 € sin IVA, 100 % a la aceptación; más, por hitos 40 % al encargo (acopio), 30 % a la salida a galvanizar o al inicio del montaje y 30 % a la recepción; con constructora, certificaciones mensuales (si el cliente tiene forma de pago habitual, úsala). Plazo: fabricación en semanas y montaje en jornadas, desde la confirmación o desde la recepción del material en Menorca (si no puedes estimarlo, «a confirmar al aceptar»). Garantías: 2 años en estructura, montaje y fijaciones; 5 años en el galvanizado si lo hay. Exclusiones habituales: obra civil y cimentaciones, albañilería y remates, acometidas eléctricas, licencias y tasas, medios de elevación no previstos (quita las que no apliquen y añade las propias de este trabajo). Condiciones técnicas (licitación): 3-6 líneas (planos de taller a aprobar, replanteo, soportes en condiciones, tratamiento, etc.).',
    'CORREO: asunto y cuerpo cortos para enviar el presupuesto al contacto, en tono cercano y profesional, sin importes. Si hay preguntas al cliente sin contestar, inclúyelas numeradas al final («Para cerrarlo, necesitamos confirmar: …»). Firma con el nombre de la marca.',
    'DATOS (licitación): expediente, promotor, emplazamiento y documento base (de qué documento salen las mediciones), solo si salen del encargo o de la obra; si no, vacío.',
    'Responde SOLO con JSON: {"formato":"licitacion|tecnico|resumido","motivo_formato":"","resumen":"","recomendacion":"","parametros":[{"clave":"","valor":""}],"normativa":[""],"datos":{"expediente":"","promotor":"","emplazamiento":"","documento":""},"condiciones":{"validez_dias":30,"forma_pago":"","plazo":"","garantias":[""],"exclusiones":[""],"tecnicas":[""]},"textos":[{"partida_id":0,"texto":""}],"correo":{"asunto":"","cuerpo":""},"avisos":[""]}. En «avisos», lo que Pablo debería mirar antes de enviar (contradicciones, partidas sin precio, preguntas pendientes).',
  ].join('\n');
}

async function redactar(jobId, usuario, presId, indicaciones) {
  const t0 = Date.now(); let error = null; let resultado = null; let uso = 0;
  try {
    const A = require('./agentes-p2');
    const cfg = await A.modeloDe('redactor');
    await query('UPDATE p2_agentes SET proveedor = $2, modelo = $3, pasos = $4 WHERE id = $1', [jobId, cfg.proveedor, cfg.modelo, JSON.stringify([{ herramienta: 'Lee el presupuesto y redacta', ok: null }])]);
    const p = await require('./presupuestos2').cargar(presId);
    const aj = await require('./compras').ajustes();
    const E = U().empresa(aj, p.marca);
    const contenido = JSON.stringify({ ...(await paraRedactar(p)), ...(indicaciones ? { indicaciones_de_pablo: indicaciones } : {}) });
    const r = await require('./correo-ia').llamarIA({ ...cfg }, instrucciones(E.marca), contenido, [], { maxTokens: 16000, ms: 240000 });
    resultado = r.datos || {};
    // solo textos de partidas que existen
    const ids = new Set(p.capitulos.flatMap((c) => c.partidas.map((pa) => pa.id)));
    resultado.textos = (resultado.textos || []).filter((x) => ids.has(Number(x.partida_id)) && String(x.texto || '').trim());
    if (!FORMATOS[resultado.formato]) resultado.formato = 'tecnico';
    uso = r.uso || 0;
  } catch (e) { error = e.message; console.error('Redactor:', e.message); }
  await query(`UPDATE p2_agentes SET estado = $2, resultado = $3, resumen = $4, error = $5, ms = $6, tokens_entrada = $7, pasos = $8 WHERE id = $1`,
    [jobId, error ? 'error' : 'para_revisar', resultado ? JSON.stringify(resultado) : null,
      error ? null : `Propone el formato ${FORMATOS[resultado.formato]}${resultado.motivo_formato ? ` (${resultado.motivo_formato})` : ''}, ${resultado.textos.length} texto(s) de partida, condiciones y el correo.`,
      error, Date.now() - t0, uso, JSON.stringify([{ herramienta: 'Lee el presupuesto y redacta', ok: !error, error }])]);
}

/* ---------- el PDF en tres formatos ---------- */
async function clausulas(p, aj, R) {
  const Cl = require('./presupuestos-clausulas');
  const { rows } = await query('SELECT titulo, texto FROM clausulas WHERE activa AND por_defecto ORDER BY orden, id').catch(() => ({ rows: [] }));
  const ctx = Cl.contexto({ cliente: p.cliente, obra: p.obra, codigo: p.codigo, plazo: R.condiciones?.plazo, forma_pago: R.condiciones?.forma_pago, validez_dias: R.condiciones?.validez_dias, venta: p.venta }, aj);
  ctx.total = U().eur(p.total);
  const E = U().empresa(aj, p.marca); if (E.email) ctx.email_empresa = E.email;   // el correo de la marca con la que sale
  return rows.map((c, i) => ({ n: i + 1, titulo: Cl.rellenar(c.titulo, ctx), texto: Cl.rellenar(c.texto, ctx) }));
}

async function pdf(p, { formato = null } = {}) {
  const u = U(); const L = u.latin; const C = u.C;
  const aj = await require('./compras').ajustes();
  const E = u.empresa(aj, p.marca);
  const logo = await u.logoDe(E);
  const R = p.redaccion || {};
  const F = FORMATOS[formato] ? formato : FORMATOS[p.formato] ? p.formato : 'tecnico';
  const cond = R.condiciones || {};
  const validez = Number(cond.validez_dias) || (F === 'licitacion' ? 60 : 30);
  const doc = new PDFDocument({ size: 'A4', margins: { top: 28, bottom: 34, left: 40, right: 40 }, bufferPages: true, info: { Title: `Presupuesto ${p.codigo}`, Author: E.marca } });
  const x0 = 40; const W = doc.page.width - 80; const fin = () => doc.page.height - 46;
  let y = u.cabecera(doc, E, x0, W, { logo });
  const sitio = (h) => { if (y + h > fin()) { doc.addPage(); y = 34; } };
  const titulo = (t, size = 10.5) => { sitio(28); doc.font('Helvetica-Bold').fontSize(size).fillColor(C.osc).text(L(t), x0, y, { width: W }); y = doc.y + 5; };
  const parrafo = (t, size = 8.5) => { if (!t) return; const h = u.alto(doc, t, W, size); sitio(h); y += u.rico(doc, t, x0, y, W, { size }) + 6; };
  const lista = (items, w = W, xx = x0, size = 8) => { let yy = y; for (const it of (items || []).filter(Boolean)) { const h = u.alto(doc, `• ${it}`, w, size); doc.font('Helvetica').fontSize(size).fillColor(C.texto).text(L(`• ${it}`), xx, yy, { width: w }); yy += h + 2; } return yy; };
  const fecha = u.fechaLarga();

  // ficha: pares etiqueta/valor a dos columnas
  const ficha = (pares) => {
    const ps = pares.filter(([, v]) => v);
    const col = W / 2 - 4;
    for (let i = 0; i < ps.length; i += 2) {
      const fila = ps.slice(i, i + 2);
      const h = Math.max(...fila.map(([, v]) => u.alto(doc, v, col - 92, 8))) + 8;
      sitio(h);
      fila.forEach(([k, v], j) => {
        const xx = x0 + j * (col + 8);
        doc.rect(xx, y, col, h).fill(j % 2 ? '#ffffff' : C.lbl);
        doc.font('Helvetica-Bold').fontSize(7).fillColor(C.gris).text(L(k.toUpperCase()), xx + 6, y + 4, { width: 84 });
        doc.font('Helvetica').fontSize(8).fillColor(C.texto).text(L(v), xx + 92, y + 4, { width: col - 98 });
      });
      y += h + 2;
    }
    y += 6;
  };
  // tabla de partidas por capítulos
  const tabla = ({ completo = true } = {}) => {
    const cw = { cod: 44, ud: 26, cant: 46, pre: 58, imp: 64 }; const dw = W - cw.cod - cw.ud - cw.cant - cw.pre - cw.imp;
    const cab = () => {
      doc.rect(x0, y, W, 16).fill(C.osc);
      doc.font('Helvetica-Bold').fontSize(7).fillColor('#ffffff');
      let xx = x0 + 4;
      doc.text('CÓDIGO', xx, y + 5, { width: cw.cod }); xx += cw.cod;
      doc.text('DESCRIPCIÓN', xx, y + 5, { width: dw - 6 }); xx += dw;
      doc.text('UD', xx, y + 5, { width: cw.ud }); xx += cw.ud;
      doc.text('CANTIDAD', xx, y + 5, { width: cw.cant - 4, align: 'right' }); xx += cw.cant;
      doc.text('PRECIO', xx, y + 5, { width: cw.pre - 4, align: 'right' }); xx += cw.pre;
      doc.text('IMPORTE', xx, y + 5, { width: cw.imp - 6, align: 'right' });
      y += 18;
    };
    sitio(60); cab();
    for (const c of p.capitulos) {
      if (!c.partidas.length) continue;
      sitio(36);
      doc.rect(x0, y, W, 15).fill(C.lbl);
      doc.font('Helvetica-Bold').fontSize(8).fillColor(C.osc).text(L(`${c.codigo || ''} ${c.nombre}`), x0 + 4, y + 4, { width: W - 90 })
        .text(u.eur(c.venta), x0 + W - 90, y + 4, { width: 84, align: 'right' });
      y += 18;
      for (const pa of c.partidas) {
        const t = completo ? pa.texto : '';
        const h = u.alto(doc, pa.resumen, dw - 6, 8, 'Helvetica-Bold') + (t ? u.alto(doc, t, dw - 6, 7.3) + 2 : 0) + 6;
        if (y + h > fin()) { doc.addPage(); y = 34; cab(); }
        let xx = x0 + 4;
        doc.font('Helvetica').fontSize(7.5).fillColor(C.gris).text(L(pa.codigo || ''), xx, y, { width: cw.cod - 4 }); xx += cw.cod;
        doc.font('Helvetica-Bold').fontSize(8).fillColor(C.osc).text(L(pa.resumen), xx, y, { width: dw - 6 });
        const yt = doc.y + 1;
        if (t) u.rico(doc, t, xx, yt, dw - 6, { size: 7.3, color: C.texto });
        xx += dw;
        doc.font('Helvetica').fontSize(7.8).fillColor(C.texto).text(L(u.ud(pa.unidad)), xx, y, { width: cw.ud }); xx += cw.ud;
        doc.text(u.cant(pa.medicion), xx, y, { width: cw.cant - 4, align: 'right' }); xx += cw.cant;
        doc.text(u.eur(pa.venta_ud), xx, y, { width: cw.pre - 4, align: 'right' }); xx += cw.pre;
        doc.font('Helvetica-Bold').text(u.eur(pa.venta), xx, y, { width: cw.imp - 6, align: 'right' });
        y += h;
        doc.moveTo(x0, y - 3).lineTo(x0 + W, y - 3).strokeColor(C.linea).stroke();
      }
    }
    y += 4;
  };
  const totales = () => {
    sitio(66);
    const w = 230; const xx = x0 + W - w;
    const fila = (k, v, fuerte = false) => {
      if (fuerte) doc.rect(xx, y - 2, w, 18).fill(C.total);
      doc.font(fuerte ? 'Helvetica-Bold' : 'Helvetica').fontSize(fuerte ? 10 : 8.5).fillColor(C.osc).text(L(k), xx + 6, y + 2, { width: w - 110 })
        .text(u.eur(v), xx + w - 106, y + 2, { width: 100, align: 'right' });
      y += fuerte ? 20 : 14;
    };
    fila('Base imponible', p.venta);
    fila(`IVA (${String(p.iva_pct).replace('.', ',')} %)`, p.iva);
    fila('TOTAL', p.total, true);
    y += 6;
  };
  const condiciones = ({ tecnicas = false } = {}) => {
    const col = W / 2 - 8;
    const izq = [['Validez de la oferta', `${validez} días naturales desde su fecha (${fecha}).`], ['Forma de pago', cond.forma_pago], ['Plazo', cond.plazo]].filter(([, v]) => v);
    titulo(tecnicas ? 'CONDICIONES' : 'CONDICIONES COMERCIALES Y GARANTÍAS');
    const y0 = y;
    let yi = y0;
    for (const [k, v] of izq) {
      const h = u.alto(doc, v, col, 8) + 12;
      doc.font('Helvetica-Bold').fontSize(8).fillColor(C.osc).text(L(k), x0, yi, { width: col });
      doc.font('Helvetica').fontSize(8).fillColor(C.texto).text(L(v), x0, yi + 10, { width: col }); yi += h + 2;
    }
    let yd = y0;
    const bloque = (k, items) => {
      if (!(items || []).filter(Boolean).length) return;
      doc.font('Helvetica-Bold').fontSize(8).fillColor(C.osc).text(L(k), x0 + col + 16, yd, { width: col }); y = yd + 10;
      yd = lista(items, col, x0 + col + 16) + 4;
    };
    bloque('Garantías', cond.garantias);
    bloque('No incluye', cond.exclusiones);
    y = Math.max(yi, yd) + 4;
    if (tecnicas && (cond.tecnicas || []).length) { titulo('CONDICIONES TÉCNICAS', 9); y = lista(cond.tecnicas) + 6; }
  };
  const firmas = () => {
    sitio(96);
    y += 8;
    const w = W / 2 - 10;
    [[`Por ${E.marca}`, ''], ['Conforme y aceptado', 'Nombre, DNI y fecha']].forEach(([t, s2], i) => {
      const xx = x0 + i * (w + 20);
      doc.roundedRect(xx, y, w, 80, 4).strokeColor(C.borde).stroke();
      doc.font('Helvetica-Bold').fontSize(8).fillColor(C.osc).text(L(t), xx + 8, y + 6, { width: w - 16 });
      if (s2) doc.font('Helvetica').fontSize(7).fillColor(C.gris2).text(L(s2), xx + 8, y + 66, { width: w - 16 });
    });
    y += 90;
  };
  const cls = async () => {
    const cs = await clausulas(p, aj, R);
    if (!cs.length) return;
    doc.addPage(); y = 34;
    titulo('CLÁUSULAS');
    for (const c of cs) {
      const h = u.alto(doc, c.texto, W - 12, 7.8) + 14; sitio(h);
      doc.font('Helvetica-Bold').fontSize(8.3).fillColor(C.osc).text(L(`${c.n}. ${c.titulo}`), x0, y, { width: W }); y = doc.y + 1;
      y += u.rico(doc, c.texto, x0 + 8, y, W - 12, { size: 7.8 }) + 5;
    }
  };
  const cabTitulo = (izq, der) => {
    // el título puede ocupar varias líneas: lo que manda es lo más bajo de las dos columnas
    doc.font('Helvetica-Bold').fontSize(14).fillColor(C.osc).text(L(izq), x0, y, { width: W * 0.68 });
    const yIzq = doc.y;
    doc.font('Helvetica').fontSize(8.5).fillColor(C.gris).text(L(der), x0 + W * 0.7, y + 2, { width: W * 0.3, align: 'right' });
    y = Math.max(yIzq, doc.y, y + 18) + 6;
  };
  const cliente = [p.cliente, p.cliente_cif && `CIF ${p.cliente_cif}`].filter(Boolean).join(' · ');
  const obra = [p.obra, p.obra_direccion, p.obra_localidad].filter(Boolean).join(', ');

  if (F === 'licitacion') {
    const D = R.datos || {};
    cabTitulo('PRESUPUESTO OFICIAL', `${p.codigo}\n${fecha}`);
    doc.font('Helvetica').fontSize(9).fillColor(C.texto).text(L(p.titulo), x0, y, { width: W }); y = doc.y + 8;
    ficha([['Cliente', cliente], ['Atención', p.contacto], ['Obra / emplazamiento', D.emplazamiento || obra], ['Promotor', D.promotor || p.obra_promotor],
      ['Expediente', D.expediente], ['Documento base', D.documento], ['Dirección facultativa', p.obra_df], ['Validez', `${validez} días`]]);
    if (R.resumen) parrafo(R.resumen);
    tabla({ completo: true });
    totales();
    condiciones({ tecnicas: true });
    firmas();
    await cls();
  } else if (F === 'resumido') {
    cabTitulo('PRESUPUESTO', `${p.codigo} · ${fecha}`);
    ficha([['Cliente', cliente], ['Atención', p.contacto], ['Obra', obra], ['Validez', `${validez} días`]]);
    titulo(p.titulo, 11);
    if (R.resumen) parrafo(R.resumen, 9);
    sitio(40);
    for (const c of p.capitulos.filter((x) => x.partidas.length)) {
      const t = c.partidas.map((pa) => pa.resumen).join(' · ');
      const h = Math.max(16, u.alto(doc, t, W - 140, 7.3) + 14);
      sitio(h);
      doc.rect(x0, y, W, h).fill(C.conds);
      doc.font('Helvetica-Bold').fontSize(9).fillColor(C.osc).text(L(c.nombre), x0 + 8, y + 4, { width: W - 140 });
      doc.font('Helvetica').fontSize(7.3).fillColor(C.gris).text(L(t), x0 + 8, doc.y + 1, { width: W - 140 });
      doc.font('Helvetica-Bold').fontSize(9.5).fillColor(C.osc).text(u.eur(c.venta), x0 + W - 126, y + 4, { width: 118, align: 'right' });
      y += h + 3;
    }
    y += 6;
    totales();
    const lin = [['Forma de pago', cond.forma_pago], ['Plazo', cond.plazo], ['No incluye', (cond.exclusiones || []).join('; ')]].filter(([, v]) => v);
    for (const [k, v] of lin) { const h = u.alto(doc, `${k}: ${v}`, W, 8); sitio(h); u.rico(doc, `**${k}:** ${v}`, x0, y, W, { size: 8 }); y += h + 3; }
    y += 4;
    parrafo(`Al aceptar este presupuesto se aceptan las condiciones generales de ${E.marca}, que se le facilitan con él.`, 7.5);
    firmas();
  } else {
    // técnico-comercial: portada que vende, y luego el detalle
    cabTitulo(p.titulo, `${p.codigo}\n${fecha}`);
    ficha([['Cliente', cliente], ['Atención', p.contacto], ['Obra', obra], ['Validez', `${validez} días`]]);
    if (R.resumen) parrafo(R.resumen, 9.5);
    sitio(64);
    doc.roundedRect(x0, y, W, 56, 6).fill(C.osc);
    doc.font('Helvetica-Bold').fontSize(8).fillColor('#fcd34d').text('PRECIO LLAVE EN MANO', x0 + 16, y + 10, { width: W / 2 });
    doc.font('Helvetica-Bold').fontSize(22).fillColor('#ffffff').text(u.eur(p.venta), x0 + 16, y + 22, { width: W / 2 });
    doc.font('Helvetica').fontSize(8.5).fillColor('#e2e8f0').text(L(`+ IVA (${String(p.iva_pct).replace('.', ',')} %) · Total ${u.eur(p.total)}\nFabricación, tratamiento, transporte y montaje incluidos`), x0 + W / 2, y + 16, { width: W / 2 - 16, align: 'right' });
    y += 66;
    const pars = (R.parametros || []).filter((x) => x?.clave && x?.valor).slice(0, 6);
    if (pars.length) {
      titulo('PARÁMETROS TÉCNICOS', 9);
      const cw = (W - 16) / 3;
      for (let i = 0; i < pars.length; i += 3) {
        const fila = pars.slice(i, i + 3); const h = Math.max(...fila.map((x) => u.alto(doc, x.valor, cw - 16, 9, 'Helvetica-Bold'))) + 20;
        sitio(h);
        fila.forEach((x, j) => {
          const xx = x0 + j * (cw + 8);
          doc.roundedRect(xx, y, cw, h, 4).fill(C.azulBg);
          doc.font('Helvetica').fontSize(6.8).fillColor(C.gris).text(L(String(x.clave).toUpperCase()), xx + 8, y + 5, { width: cw - 16 });
          doc.font('Helvetica-Bold').fontSize(9).fillColor(C.osc).text(L(x.valor), xx + 8, y + 15, { width: cw - 16 });
        });
        y += h + 6;
      }
    }
    if (R.recomendacion) {
      const h = u.alto(doc, R.recomendacion, W - 24, 8.5) + 26; sitio(h);
      doc.roundedRect(x0, y, W, h, 4).fill(C.verdeBg);
      doc.font('Helvetica-Bold').fontSize(9).fillColor(C.verdeTxt).text('Por qué recomendamos esta solución', x0 + 12, y + 7, { width: W - 24 });
      u.rico(doc, R.recomendacion, x0 + 12, y + 20, W - 24, { size: 8.5 }); y += h + 8;
    }
    const imgs = await u.imagenesDe(p.id, 'p2_presupuesto_id');
    if (imgs.length) {
      titulo('IMÁGENES DE REFERENCIA', 9);
      const iw = (W - 10) / 2;
      for (let i = 0; i < Math.min(imgs.length, 4); i += 2) {
        sitio(170);
        imgs.slice(i, i + 2).forEach((im, j) => {
          try { doc.image(im.datos, x0 + j * (iw + 10), y, { fit: [iw, 150], align: 'center' }); } catch { /* imagen que no se puede pintar */ }
          if (im.pie) doc.font('Helvetica').fontSize(7).fillColor(C.gris).text(L(im.pie), x0 + j * (iw + 10), y + 152, { width: iw, align: 'center' });
        });
        y += 168;
      }
    }
    if ((R.normativa || []).length) { titulo('JUSTIFICACIÓN NORMATIVA', 9); y = lista(R.normativa) + 6; }
    if (y > doc.page.height * 0.6) { doc.addPage(); y = 34; }
    titulo('DETALLE DE LOS TRABAJOS');
    tabla({ completo: true });
    totales();
    condiciones();
    firmas();
    await cls();
  }
  u.pies(doc, E, x0, W, p.codigo, false);
  doc.end();
  const t = []; for await (const x of doc) t.push(x);
  return Buffer.concat(t);
}

/* ---------- envío y aceptación ---------- */
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
async function congelar(p, buf, req, { nuevo = false } = {}) {
  const aj = await require('./compras').ajustes();
  const R = p.redaccion || {}; const cond = R.condiciones || {};
  const carpeta = path.join('presupuestos', 'aceptacion', new Date().toISOString().slice(0, 7));
  fs.mkdirSync(path.join(DIR, carpeta), { recursive: true });
  const rel = path.join(carpeta, `${p.codigo}-${Date.now()}.pdf`);
  fs.writeFileSync(path.join(DIR, rel), buf);
  const validez = Number(cond.validez_dias) || 30;
  const hoy = new Date(); const E = U().empresa(aj, p.marca); const e = aj.empresa || {};
  const datos = {
    codigo: p.codigo, titulo: p.titulo, cliente: p.cliente, cliente_cif: p.cliente_cif, obra: [p.obra, p.obra_direccion].filter(Boolean).join(', '), alcance: R.resumen ? String(R.resumen).replace(/\*\*/g, '') : null,
    base: r2(p.venta), iva: r2(p.iva), total: r2(p.total), fecha: hoy.toISOString().slice(0, 10), validez_dias: validez,
    vence: new Date(hoy.getTime() + validez * 86400000).toISOString().slice(0, 10), plazo: cond.plazo || null, forma_pago: cond.forma_pago || null,
    partidas: p.capitulos.flatMap((c) => c.partidas.map((pa) => ({ codigo: pa.codigo, nombre: pa.resumen, medicion: pa.medicion, unidad: pa.unidad, importe: r2(pa.venta), opcion: null }))),
    opciones: [], combinaciones: [], iva_pct: p.iva_pct, iva_txt: `IVA ${String(p.iva_pct).replace('.', ',')} %`, dto: null,
    clausulas: await clausulas(p, aj, R),
    empresa: { nombre: E.marca, razon: e.razon_social, cif: e.cif, telefono: e.telefono || e.movil, email: E.email, web: E.web },
  };
  const n = crypto.randomBytes(18).toString('base64url');
  const { rows: [r] } = await query(
    `UPDATE p2_presupuestos SET acept_nonce = ${nuevo ? '$2' : 'COALESCE(acept_nonce, $2)'}, acept_pdf = $3, acept_sha = $4, acept_datos = $5, acept_en = now()
      WHERE id = $1 RETURNING acept_nonce`, [p.id, n, rel, sha(buf), JSON.stringify(datos)]);
  return require('./presupuestos-aceptar').urlDe2(p.id, r.acept_nonce, req);
}

/* 📨 enviar al cliente: el correo del Redactor (o el que escribas), el PDF y el enlace para aceptarlo y firmarlo.
   También lo usa «Comunicación con el cliente» en automático (usuario null, sin req: el enlace sale de APP_URL). */
async function enviar(p, b, usuario, req = null) {
  if (!p.partidas) throw fallo(400, 'El presupuesto no tiene partidas');
  if (p.sin_precio) throw fallo(400, `Hay ${p.sin_precio} línea(s) sin precio: ponlas antes de enviarlo`);
  // (Pablo, 16-12-2026) no sale nada sin componer ni sin revisar por una persona
  const pas = (p.capitulos || []).flatMap((c) => c.partidas || []);
  const aCero = pas.filter((x) => !Number(x.venta)).length; const sinRev = pas.filter((x) => !x.revisada).length;
  if (aCero) throw fallo(400, `Hay ${aCero} partida(s) sin componer (a 0 €): complétalas antes de enviarlo`);
  if (sinRev) throw fallo(400, `Hay ${sinRev} partida(s) sin revisar: márcalas en «Revisar» antes de enviarlo`);
  const para = texto(b.para, 300); if (!para || !/@/.test(para)) throw fallo(400, 'Falta el correo del cliente');
  const buf = await pdf(p, { formato: b.formato });
  let url = b.enlace === false ? null : await congelar(p, buf, req);
  if (url && !/^https?:/.test(url)) url = null;   // sin dirección pública conocida no se manda un enlace roto
  let cuerpo = texto(b.cuerpo, 8000) || p.redaccion?.correo?.cuerpo || `Buenos días:\n\nLe adjuntamos el presupuesto ${p.codigo}.\n\nUn saludo.`;
  if (url && !cuerpo.includes(url)) cuerpo += `\n\nPuede ver el presupuesto, aceptarlo y firmarlo en línea aquí:\n${url}`;
  const buzon = await require('./presupuestos-enviar').cuenta().catch(() => null);
  await require('./correo').enviarDesde({ buzon, para, cc: texto(b.cc, 300), asunto: texto(b.asunto, 200) || p.redaccion?.correo?.asunto || `Presupuesto ${p.codigo} · ${p.titulo}`,
    texto: cuerpo, adjuntos: [{ nombre: `${p.codigo}.pdf`, datos: buf, tipo: 'application/pdf' }], ref: { tipo: 'presupuesto2', id: p.id }, usuarioId: usuario?.id || null });
  await query(`UPDATE p2_presupuestos SET enviado_en = now(), cliente_estado = 'esperando', cliente_estado_en = now(), estado = CASE WHEN estado = 'preparacion' THEN 'enviado' ELSE estado END WHERE id = $1`, [p.id]);
  await query('INSERT INTO p2_historial (presupuesto_id, usuario_id, accion, detalle) VALUES ($1,$2,$3,$4)', [p.id, usuario?.id || null, 'enviado al cliente', `a ${para}${url ? ' con enlace de aceptación' : ''}${usuario ? '' : ' (automático)'}`]).catch(() => {});
  return { ok: true, para, enlace: url };
}

function montar(app, asyncH) {
  const ver = auth.permiso('presupuestos', 'costes');
  const P2 = () => require('./presupuestos2');
  const cargar = async (id) => { const p = await P2().cargar(id); if (!p) throw fallo(404, 'Presupuesto no encontrado'); return p; };
  const anotar = (pid, usuario, accion, detalle) => query('INSERT INTO p2_historial (presupuesto_id, usuario_id, accion, detalle) VALUES ($1,$2,$3,$4)',
    [pid, usuario?.id || null, accion, detalle ? String(detalle).slice(0, 500) : null]).catch(() => {});

  // lo que hay del documento: marca, formato, lo redactado, el último Redactor y la aceptación
  app.get('/api/p2/presupuestos/:id/documento', ver, asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const { rows: [p] } = await query('SELECT id, marca, formato, redaccion, acept_nonce, acept_en, acept_visto_en, enviado_en, estado, decision_nota FROM p2_presupuestos WHERE id = $1', [id]);
    if (!p) throw fallo(404, 'Presupuesto no encontrado');
    const aj = await require('./compras').ajustes();
    const { rows: [red] } = await query(`SELECT id, estado, creado, resumen, error FROM p2_agentes WHERE presupuesto_id = $1 AND agente = 'redactor' ORDER BY id DESC LIMIT 1`, [id]);
    const A = require('./presupuestos-aceptar');
    const dec = await A.decidida(id, p.acept_en, 'p2_presupuesto_id');
    res.json({ marca: p.marca || aj.marca_defecto, formato: p.formato, redaccion: p.redaccion || {}, formatos: FORMATOS,
      marcas: (aj.marcas || []).map((m) => ({ clave: m.clave, nombre: m.nombre })), redactor: red || null,
      aceptacion: { enlace: p.acept_nonce && p.acept_en ? A.urlDe2(id, p.acept_nonce, req) : null, enviado_en: p.enviado_en, congelado_en: p.acept_en, visto_en: p.acept_visto_en,
        decision: dec ? { estado: dec.estado, nombre: dec.nombre, fecha: dec.decidido_en, motivo: dec.motivo, id: dec.id } : null } });
  }));
  app.put('/api/p2/presupuestos/:id/documento', ver, asyncH(async (req, res) => {
    const id = Number(req.params.id); const b = req.body || {};
    const sets = []; const vals = [id];
    if ('marca' in b) { vals.push(texto(b.marca, 30)); sets.push(`marca = $${vals.length}`); }
    if ('formato' in b) { vals.push(FORMATOS[b.formato] ? b.formato : null); sets.push(`formato = $${vals.length}`); }
    if ('redaccion' in b && b.redaccion && typeof b.redaccion === 'object') {
      if (JSON.stringify(b.redaccion).length > 60000) throw fallo(400, 'Demasiado texto');
      vals.push(JSON.stringify(b.redaccion)); sets.push(`redaccion = $${vals.length}`);
    }
    if (sets.length) await query(`UPDATE p2_presupuestos SET ${sets.join(', ')}, actualizado = now() WHERE id = $1`, vals);
    res.json({ ok: true });
  }));

  // ✍️ Redactor: trabaja en segundo plano y deja su propuesta para revisar
  app.post('/api/p2/presupuestos/:id/redactor', ver, asyncH(async (req, res) => {
    if (!auth.tiene(req.usuario, 'ia') && !auth.tiene(req.usuario, 'usuarios')) throw fallo(403, 'Tu usuario no tiene permiso de IA');
    const p = await cargar(Number(req.params.id));
    if (!p.partidas) throw fallo(400, 'El presupuesto no tiene partidas');
    const { rows: [ya] } = await query(`SELECT id FROM p2_agentes WHERE presupuesto_id = $1 AND agente = 'redactor' AND estado = 'trabajando' AND creado > now() - interval '6 minutes'`, [p.id]);
    if (ya) return res.status(202).json({ id: ya.id });
    const ind = texto(req.body?.indicaciones, 2000);
    const { rows: [j] } = await query(`INSERT INTO p2_agentes (agente, presupuesto_id, usuario_id, encargo) VALUES ('redactor',$1,$2,$3) RETURNING id`,
      [p.id, req.usuario.id, ind || 'Redactar el documento para el cliente']);
    redactar(j.id, req.usuario, p.id, ind).catch((e) => console.error('Redactor:', e));
    res.status(202).json({ id: j.id });
  }));
  // quedarse con lo que propone el Redactor: { partes: ['formato','resumen','condiciones','correo','datos'], textos: [partida_id…] }
  app.post('/api/p2/agentes/:id/redaccion', ver, asyncH(async (req, res) => {
    const { rows: [j] } = await query(`SELECT * FROM p2_agentes WHERE id = $1 AND agente = 'redactor'`, [req.params.id]);
    if (!j || !j.resultado) throw fallo(404, 'No hay propuesta del Redactor');
    const r = j.resultado; const b = req.body || {};
    const partes = new Set(Array.isArray(b.partes) ? b.partes : []);
    const { rows: [p] } = await query('SELECT redaccion, estado FROM p2_presupuestos WHERE id = $1', [j.presupuesto_id]);
    const red = { ...(p.redaccion || {}) };
    if (partes.has('resumen')) { red.resumen = r.resumen || ''; red.recomendacion = r.recomendacion || ''; red.parametros = r.parametros || []; red.normativa = r.normativa || []; }
    if (partes.has('condiciones')) red.condiciones = r.condiciones || {};
    if (partes.has('correo')) red.correo = r.correo || {};
    if (partes.has('datos')) red.datos = r.datos || {};
    await query(`UPDATE p2_presupuestos SET redaccion = $2, formato = CASE WHEN $3 THEN $4 ELSE formato END, actualizado = now() WHERE id = $1`,
      [j.presupuesto_id, JSON.stringify(red), partes.has('formato'), FORMATOS[r.formato] ? r.formato : null]);
    const ids = new Set((Array.isArray(b.textos) ? b.textos : []).map(Number));
    let n = 0;
    for (const t of r.textos || []) {
      if (!ids.has(Number(t.partida_id))) continue;
      if (p.estado !== 'preparacion') break;
      await query('UPDATE p2_partidas SET texto = $2 WHERE id = $1', [t.partida_id, String(t.texto).slice(0, 8000)]); n++;
    }
    await query(`UPDATE p2_agentes SET estado = 'aprobado' WHERE id = $1`, [j.id]);
    await anotar(j.presupuesto_id, req.usuario, 'redacción aplicada', `${[...partes].join(', ')}${n ? ` · ${n} texto(s) de partida` : ''}`);
    res.json({ ok: true, textos: n });
  }));

  // 📄 el PDF (para verlo o descargarlo)
  app.get('/api/p2/presupuestos/:id/pdf', ver, asyncH(async (req, res) => {
    const p = await cargar(Number(req.params.id));
    const buf = await pdf(p, { formato: req.query.formato });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${req.query.descargar ? 'attachment' : 'inline'}; filename="${p.codigo}.pdf"`);
    res.end(buf);
  }));
  // 🔗 enlace de aceptación (congela el PDF que verá el cliente)
  app.post('/api/p2/presupuestos/:id/enlace-aceptacion', ver, asyncH(async (req, res) => {
    const p = await cargar(Number(req.params.id));
    if (!p.partidas) throw fallo(400, 'El presupuesto no tiene partidas');
    const url = await congelar(p, await pdf(p, { formato: req.body?.formato }), req, { nuevo: !!req.body?.nuevo });
    await anotar(p.id, req.usuario, 'enlace de aceptación', req.body?.nuevo ? 'nuevo' : 'actualizado');
    res.json({ enlace: url });
  }));
  // 📨 enviar al cliente: el correo del Redactor (o el que escribas), el PDF y el enlace para aceptarlo y firmarlo
  app.post('/api/p2/presupuestos/:id/enviar', ver, asyncH(async (req, res) => {
    const p = await cargar(Number(req.params.id));
    res.json(await enviar(p, req.body || {}, req.usuario, req));
  }));
  // el certificado de una aceptación
  app.get('/api/p2/presupuestos/:id/aceptacion/:aid/pdf', ver, asyncH(async (req, res) => {
    const { rows: [a] } = await query('SELECT id FROM presupuesto_aceptaciones WHERE id = $1 AND p2_presupuesto_id = $2', [Number(req.params.aid), Number(req.params.id)]);
    if (!a) throw fallo(404, 'No hay aceptación');
    const { buf, nombre } = await require('./presupuestos-aceptar').certificado(a.id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${nombre}"`);
    res.end(buf);
  }));
}

module.exports = { montar, pdf, redactar, enviar, FORMATOS };
