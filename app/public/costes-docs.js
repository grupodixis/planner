/* Compras › 🧾 Facturas y gastos: documentos de coste (facturas, albaranes, abonos, tickets) leídos por la IA,
   emparejados con pedidos y envíos, cuadre pedido ↔ recibido ↔ factura, imputación y aprobación de Compras. */
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k === 'value') n.value = v ?? '';
      else if (k === 'checked' || k === 'disabled' || k === 'selected') n[k] = !!v;
      else if (v !== false && v != null) n.setAttribute(k, v === true ? '' : v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };
  const api = (...a) => window.s360.api(...a);
  const toast = (m, e) => { const t = $('#toast'); t.textContent = m; t.className = `toast ver${e ? ' error' : ''}`; clearTimeout(toast._t); toast._t = setTimeout(() => (t.className = 'toast'), 3500); };
  const nfE = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' });
  const eur = (x) => (x == null || x === '' ? '—' : nfE.format(Number(x)));
  const fch = (f) => (f ? new Date(`${String(f).slice(0, 10)}T12:00:00`).toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: '2-digit' }) : '—');
  const ESTADO = { leyendo: ['⏳ Leyendo…', ''], por_revisar: ['Por revisar', 'aviso'], diferencias: ['⚠ Diferencias', 'mal'], aprobado: ['✔ Aprobado', 'ok'], exportado: ['✔ En Contasol', 'ok'], descartado: ['Descartado', ''], duplicado: ['Repetido', 'mal'], error: ['Error al leer', 'mal'] };
  const TIPOS_TXT = { factura: 'Factura', albaran: 'Albarán', abono: 'Abono', ticket: 'Ticket', pedido: 'Pedido del proveedor', otro: 'Otro' };
  const ORIGEN = { correo: '✉', subido: '⬆', recepcion: '📦', movil: '📱', compra_local: '🛒' };
  const VISTAS = [['pendientes', 'Pendientes'], ['diferencias', '⚠ Diferencias'], ['sin_imputar', 'Sin imputar'], ['duplicados', 'Repetidos'], ['aprobados', 'Aprobados'], ['descartados', 'Descartados'], ['todos', 'Todos']];
  const CUADRE = { ok: ['✔', 'ok'], mejor: ['mejor precio', 'ok'], mas: ['más caro', 'mal'], sin_pedido: ['no estaba en el pedido', 'mal'], no_autorizado: ['no estaba autorizado', 'mal'] };

  const est = { vista: 'pendientes', q: '', doc: Number(new URLSearchParams(location.search).get('doc')) || null, proveedores: null };
  const url = () => { const u = new URLSearchParams(location.search); u.set('vista', 'costes'); if (est.doc) u.set('doc', est.doc); else u.delete('doc'); history.replaceState(null, '', `${location.pathname}?${u}`); };

  // Pantalla: bandeja estrecha (filtros con su número, plegable) | documento: original y datos arriba (divisor
  // arrastrable), las líneas a todo el ancho y la barra de acciones fija abajo. J / K: anterior / siguiente; A: aprobar.
  const FILTROS = [['pendientes', 'Por revisar', 'pendientes', 'aviso'], ['diferencias', 'Diferencias', 'diferencias', 'mal'], ['sin_imputar', 'Sin imputar', 'sin_imputar', ''],
    ['alb_sin_factura', 'Alb. sin factura', 'albaranes_sin_factura', ''], ['duplicados', 'Repetidos', 'duplicados', 'mal'], ['aprobados', 'Aprobados', null, ''], ['descartados', 'Descartados', null, ''], ['todos', 'Todos', null, '']];
  async function pintar(caja) {
    const d = await api('GET', `/api/costes-docs?vista=${est.vista}${est.q ? `&q=${encodeURIComponent(est.q)}` : ''}`);
    const n = d.contadores; const ed = d.puede_editar; est.puedeAut = d.puede_autorizar;
    n.pendientes = (n.revisar || 0) + (n.diferencias || 0) + (n.duplicados || 0);
    est.ids = d.documentos.map((x) => x.id);
    if (!est.doc && d.documentos.length) est.doc = d.documentos[0].id;
    const plegada = leer('dc-plegada') === '1';
    // subir PDF o fotos (con ⬆ Subir o arrastrándolos a la pantalla)
    const subirArchivos = async (lista) => {
      const fs = [...lista].filter((f) => /^(application\/pdf|image\/)/.test(f.type) || /\.(pdf|jpe?g|png|webp|heic)$/i.test(f.name));
      if (lista.length && !fs.length) { toast('Solo PDF o fotos de facturas, albaranes, abonos o tickets', true); return; }
      if (!fs.length) return;
      for (const f of fs) {
        try { const r = await fetch('/api/costes-docs/subir', { method: 'POST', headers: { 'Content-Type': f.type || 'application/octet-stream', 'X-Nombre': encodeURIComponent(f.name) }, body: f, credentials: 'same-origin' });
          const j = await r.json(); if (!r.ok) throw new Error(j.error || 'No se pudo subir'); est.doc = j.id; } catch (e) { toast(`${f.name}: ${e.message}`, true); }
      }
      toast(`${fs.length} documento(s) subidos: la IA los está leyendo`); est.vista = 'pendientes'; url(); pintar(caja);
    };
    const subir = el('input', { type: 'file', accept: 'application/pdf,image/*', multiple: true, hidden: true, onchange: (ev) => subirArchivos(ev.target.files) });
    const ir = (v) => { est.vista = v; est.doc = null; url(); pintar(caja); };
    const band = el('aside', { class: `dc-band${plegada ? ' plegada' : ''}` },
      plegada ? el('button', { type: 'button', class: 'dc-desplegar', title: 'Ver la bandeja', onclick: () => { guardar('dc-plegada', '0'); pintar(caja); } }, '»', el('b', {}, String(n.pendientes || 0)), el('span', {}, 'por revisar'))
        : [
          el('div', { class: 'dc-filtros' }, FILTROS.map(([k, t, c, cls]) => el('button', { type: 'button', class: `dc-f ${cls}${est.vista === k ? ' on' : ''}`, onclick: () => ir(k) }, t, c ? el('b', {}, String(n[c] || 0)) : null))),
          el('input', { type: 'search', class: 'dc-buscar', placeholder: '🔍 Proveedor, nº, DC-, PC-…', value: est.q, onchange: (ev) => { est.q = ev.target.value.trim(); est.doc = null; pintar(caja); } }),
          d.documentos.length ? el('ul', { class: 'dc-items' }, d.documentos.map((x) => {
            const [et, ec] = ESTADO[x.estado] || [x.estado, ''];
            const extra = [fch(x.fecha), x.pedidos || x.envios, x.sin_imputar && ['por_revisar', 'diferencias'].includes(x.estado) ? `${x.sin_imputar} sin imputar` : null,
              x.dif_total && Math.abs(x.dif_total) >= 0.01 ? `dif. ${x.dif_total > 0 ? '+' : ''}${eur(x.dif_total)}` : null, !x.proveedor_id && x.estado !== 'leyendo' ? '⚠ proveedor' : null].filter(Boolean).join(' · ');
            return el('li', {}, el('button', { type: 'button', class: `dc-it${x.id === est.doc ? ' on' : ''}`, onclick: () => { est.doc = x.id; url(); pintar(caja); } },
              el('span', { class: 'l1' }, el('b', {}, `${{ albaran: '📦', factura: '🧾', abono: '↩', ticket: '🧾', pedido: '📋' }[x.tipo] || '📄'} ${x.numero || TIPOS_TXT[x.tipo] || x.tipo}`), el('span', {}, eur(x.total))),
              el('span', { class: 'l2' }, x.proveedor || (x.estado === 'leyendo' ? 'La IA lo está leyendo…' : 'Proveedor sin identificar'), est.vista !== 'pendientes' || ec === 'mal' ? el('span', { class: `dc-est ${ec}` }, et) : null),
              extra ? el('span', { class: 'l3' }, extra) : null));
          })) : el('p', { class: 'vacio-grande' }, est.vista === 'pendientes' ? '✓ Nada por revisar.' : 'Nada en esta vista.'),
          el('div', { class: 'dc-band-pie' },
            ed ? el('button', { type: 'button', class: 'ghost mini', onclick: () => subir.click(), title: 'PDF o foto de una factura, albarán, abono o ticket' }, '⬆ Subir') : null, subir,
            ed && n.revisar ? el('button', { type: 'button', class: 'ghost mini', title: 'Aprueba las que tienen proveedor, todo imputado y cuadran con el pedido (sin propuestas por confirmar)',
              onclick: async () => { try { const r = await api('POST', '/api/costes-docs/aprobar-cuadran', {}); toast(r.aprobados ? `${r.aprobados} aprobada(s)` : 'Ninguna cuadra del todo: revísalas una a una'); pintar(caja); } catch (e) { toast(e.message, true); } } }, '✔ Las que cuadran') : null,
            ed ? el('button', { type: 'button', class: 'ghost mini', title: `Tolerancia: ${d.ajustes.tol_pct} % o ${eur(d.ajustes.tol_eur)}`, onclick: () => tolerancia(d.ajustes, caja) }, '⚙') : null,
            el('button', { type: 'button', class: 'ghost mini', title: 'Plegar la bandeja', onclick: () => { guardar('dc-plegada', '1'); pintar(caja); } }, '«'))]);
    const det = el('section', { class: 'dc-doc' });
    const app = el('div', { class: 'dc-app' }, band, det);
    if (ed) {
      // arrastrar archivos desde el ordenador (o desde el correo) a cualquier parte de la pantalla
      const capa = el('div', { class: 'dc-soltar', hidden: true }, el('div', {}, '⬇ Suelta aquí las facturas, albaranes o tickets', el('small', {}, 'PDF o fotos · la IA los lee')));
      app.append(capa);
      let dentro = 0;
      const conArchivos = (ev) => [...(ev.dataTransfer?.types || [])].includes('Files');
      app.addEventListener('dragenter', (ev) => { if (!conArchivos(ev)) return; ev.preventDefault(); dentro++; capa.hidden = false; });
      app.addEventListener('dragover', (ev) => { if (!conArchivos(ev)) return; ev.preventDefault(); ev.dataTransfer.dropEffect = 'copy'; });
      app.addEventListener('dragleave', () => { dentro = Math.max(0, dentro - 1); if (!dentro) capa.hidden = true; });
      app.addEventListener('drop', (ev) => { if (!conArchivos(ev)) return; ev.preventDefault(); dentro = 0; capa.hidden = true; subirArchivos(ev.dataTransfer.files); });
    }
    caja.replaceChildren(app);
    alto(app);
    if (est.doc) await pintarDoc(det, ed, caja); else det.append(el('p', { class: 'ayuda dc-vacio' }, d.documentos.length ? 'Elige un documento.' : 'Llegan solas de la cuenta de correo de facturas (Correo entrante › Cuentas › «Para qué es: facturas y gastos»), de las facturas o albaranes de compras@ y de lo que se escanea en Capturar. También puedes arrastrar aquí los PDF o las fotos.'));
  }
  // la pantalla ocupa justo el alto de la ventana (así solo se desplazan la bandeja y las líneas)
  function alto(app) {
    const poner = () => { if (!document.body.contains(app)) { removeEventListener('resize', poner); return; } app.style.height = `${Math.max(560, innerHeight - app.getBoundingClientRect().top - 10)}px`; };
    poner(); addEventListener('resize', poner);
  }
  // J / K y A (fuera de los campos de texto)
  if (!window.__dcTeclas) {
    window.__dcTeclas = true;
    addEventListener('keydown', (ev) => {
      if (!document.querySelector('.dc-app') || ev.ctrlKey || ev.metaKey || ev.altKey || document.querySelector('dialog[open]')) return;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName)) return;
      const k = ev.key.toLowerCase();
      if (k === 'j' || k === 'k') { ev.preventDefault(); mover(k === 'j' ? 1 : -1); }
      else if (k === 'a') { const b = document.querySelector('.dc-aprobar'); if (b && !b.disabled) { ev.preventDefault(); b.click(); } }
    });
  }
  function mover(paso) {
    const ids = est.ids || []; const i = ids.indexOf(est.doc);
    const nx = ids[i + paso]; if (!nx) { toast(paso > 0 ? 'No hay más' : 'Es el primero'); return; }
    est.doc = nx; url(); window.s360CostesDocs.repintar();
  }
  function tolerancia(aj, caja) {
    const p = el('input', { type: 'number', min: 0, max: 20, step: 0.5, value: aj.tol_pct }); const e = el('input', { type: 'number', min: 0, max: 1000, step: 5, value: aj.tol_eur });
    const dlg = el('dialog', { class: 'dlg' }, el('form', { method: 'dialog' }, el('h3', {}, 'Tolerancia de diferencias'),
      el('p', { class: 'ayuda' }, 'Si una factura pasa del pedido en menos de esto, se acepta sola; si pasa más, la decide Compras.'),
      el('label', {}, '% de la base ', p), el('label', {}, ' o € ', e), el('p', { class: 'ayuda' }, 'Se usa el mayor de los dos.'),
      el('div', { class: 'acciones' }, el('button', { value: 'no', class: 'ghost' }, 'Cancelar'), el('button', { value: 'si' }, 'Guardar'))));
    dlg.addEventListener('close', async () => { if (dlg.returnValue === 'si') { try { await api('PUT', '/api/costes-docs-ajustes', { tol_pct: p.value, tol_eur: e.value }); toast('Guardado'); pintar(caja); } catch (x) { toast(x.message, true); } } dlg.remove(); });
    document.body.append(dlg); dlg.showModal();
  }

  async function pintarDoc(caja, ed0, cajaTodo) {
    let d;
    try { d = await api('GET', `/api/costes-docs/${est.doc}`); } catch (e) { caja.replaceChildren(el('p', { class: 'ayuda' }, e.message)); return; }
    if (!est.proveedores) { try { est.proveedores = await api('GET', '/api/proveedores'); } catch { est.proveedores = []; } }
    const abierto = ['por_revisar', 'diferencias', 'error', 'duplicado'].includes(d.estado);
    const ed = ed0 && abierto;
    const [et, ec] = ESTADO[d.estado] || [d.estado, ''];
    const otra = async (metodo, ruta, cuerpo, ok) => { try { const r = await api(metodo, ruta, cuerpo); if (ok) toast(ok); return r; } catch (e) { toast(e.message, true); return null; } };
    const recargar = () => pintar(cajaTodo);
    const guardarCab = async (campo, valor) => { const r = await otra('PUT', `/api/costes-docs/${d.id}`, { [campo]: valor }); if (r) recargar(); };
    if (d.estado === 'leyendo') {
      caja.replaceChildren(el('h2', {}, `${d.codigo} · la IA lo está leyendo…`), el('p', { class: 'ayuda' }, 'Tarda unos segundos. Se actualiza sola.'));
      setTimeout(() => { if (est.doc === d.id && document.body.contains(caja)) recargar(); }, 4000);
      return;
    }
    // visor
    const urlA = `/api/costes-docs/${d.id}/archivo`;
    const visor = d.archivo_ruta ? visorDoc(d, urlA)
      : el('div', { class: 'dc-sinarch' }, el('p', {}, '✉ Venía en el texto del correo.'), d.correo_id ? el('a', { href: `/correo.html?id=${d.correo_id}` }, 'Abrir el correo →') : null);
    // cabecera editable
    const inp = (campo, tipo, valor, extra = {}) => el('input', { type: tipo, value: valor ?? '', disabled: !ed, onchange: (ev) => guardarCab(campo, ev.target.value), ...extra });
    const selProv = el('select', { disabled: !ed, onchange: (ev) => guardarCab('proveedor_id', ev.target.value || null) },
      el('option', { value: '' }, '— sin identificar —'), (est.proveedores || []).filter((p) => p.activo || p.id === d.proveedor_id).map((p) => el('option', { value: p.id, selected: p.id === d.proveedor_id }, p.nombre)));
    const avisos = [...(d.ia_avisos || [])]; if (d.ia_error) avisos.unshift(d.ia_error);
    const ia = el('div', { class: 'dc-ia' },
      el('b', {}, '🤖 Leído por la IA'), el('span', { class: 'ayuda' }, ` ${d.ia_modelo ? `· ${d.ia_modelo}` : ''}${d.confianza != null ? ` · confianza ${Math.round(d.confianza * 100)} %` : ''}${d.proveedor_por ? ` · proveedor por ${{ cif: 'CIF', correo: 'el remitente', nombre: 'el nombre', mano: 'elección a mano' }[d.proveedor_por] || d.proveedor_por}` : ''}`),
      d.ia_resumen ? el('p', {}, d.ia_resumen) : null,
      avisos.length ? el('ul', { class: 'dc-avisos' }, avisos.map((a) => el('li', {}, '⚠ ', a))) : null,
      d.compra_local_id ? el('p', { class: 'dc-cl' }, `🛒 Compra local ${d.cl_codigo}${d.cl_aut ? ` (código ${d.cl_aut})` : ''}: autorizado «${d.cl_que}»${d.cl_aprox != null ? ` ≈ ${eur(d.cl_aprox)}` : ''}${d.cl_tarea ? ` · para ${d.cl_tarea}` : ''}${d.creado_por_nombre ? ` · lo escaneó ${d.creado_por_nombre}` : ''}`) : null,
      !d.compra_local_id && d.origen === 'movil' && d.creado_por_nombre ? el('p', { class: 'ayuda' }, `📱 Escaneado por ${d.creado_por_nombre}${d.paginas ? ` · ${d.paginas} pág.` : ''}${d.nota ? ` · «${d.nota}»` : ''}`) : null,
      d.estado === 'duplicado' ? el('p', { class: 'aviso-coste' }, `Parece repetido de ${d.duplicado_codigo || 'otro documento'} (mismo proveedor y nº). Descártalo, o cambia el nº si no lo es.`) : null,
      el('div', { class: 'dc-campos' },
        el('label', {}, 'Tipo', el('select', { disabled: !ed, onchange: (ev) => guardarCab('tipo', ev.target.value) }, Object.entries(d.tipos).map(([k, t]) => el('option', { value: k, selected: k === d.tipo }, t)))),
        el('label', { class: 'ancho2' }, 'Proveedor', selProv,
          !d.proveedor_id && ed && (d.proveedor_nombre || d.cif) ? el('button', { type: 'button', class: 'ghost mini', onclick: async () => { const r = await otra('POST', `/api/costes-docs/${d.id}/crear-proveedor`, {}, 'Proveedor creado'); if (r) { est.proveedores = null; recargar(); } } }, `＋ Crear «${d.proveedor_nombre || d.cif}»${d.cif ? ` (${d.cif})` : ''}`) : null,
          d.proveedor_id && d.cif && d.proveedor_cif && d.cif.replace(/\W/g, '').toUpperCase().replace(/^ES/, '') !== d.proveedor_cif.replace(/\W/g, '').toUpperCase().replace(/^ES/, '') ? el('small', { class: 'neg' }, ` el documento dice CIF ${d.cif}; la ficha, ${d.proveedor_cif}`) : null),
        el('label', {}, 'Nº', inp('numero', 'text', d.numero)), el('label', {}, 'Fecha', inp('fecha', 'date', d.fecha?.slice(0, 10))), el('label', {}, 'Vence', inp('vencimiento', 'date', d.vencimiento?.slice(0, 10))),
        el('label', {}, 'Base', inp('base', 'number', d.base, { step: '0.01' })), el('label', {}, 'IVA', inp('iva', 'number', d.iva, { step: '0.01' })), el('label', {}, 'Total', inp('total', 'number', d.total, { step: '0.01' }))),
      (d.impuestos || []).length > 1 ? el('p', { class: 'ayuda' }, d.impuestos.map((x) => `${eur(x.base)} al ${x.pct} % = ${eur(x.cuota)}`).join(' · ')) : null,
      d.dto_global ? el('p', { class: 'ayuda' }, `🏷 Descuento al pie: −${eur(d.dto_global)} (${d.dto_global_pct} %), repartido entre las líneas: el coste de cada una ya lo lleva.`) : null,
      d.proveedor_id && ['albaran', 'factura'].includes(d.tipo) ? dtoProveedor(d, ed, otra, recargar) : null,
      // Abono: a qué factura corresponde y, si esa factura se reclamó, la incidencia que se cierra al aprobarlo
      d.tipo === 'abono' && d.proveedor_id ? el('div', { class: 'dc-abono' },
        el('span', { class: 'ayuda' }, 'Rectifica la factura'),
        el('select', { disabled: !ed, onchange: async (ev) => { if (await otra('PUT', `/api/costes-docs/${d.id}`, { rectifica_id: ev.target.value || null })) recargar(); } },
          el('option', { value: '', selected: !d.rectifica_id }, d.rectifica ? `— (la IA leyó «${d.rectifica}»)` : '— sin determinar'),
          (d.facturas || []).map((f) => el('option', { value: f.id, selected: f.id === d.rectifica_id },
            `${f.decision === 'reclamada' ? '⚠ reclamada · ' : ''}${f.numero || f.codigo}${f.fecha ? ` · ${new Date(f.fecha).toLocaleDateString('es-ES')}` : ''} · ${eur(f.total)}`))),
        d.rectifica_por ? el('span', { class: 'ayuda' }, `(${d.rectifica_por})`) : null,
        d.incidencia_codigo ? el('span', { class: 'dc-rec' }, `🔧 ${d.incidencia_codigo}`,
          d.incidencia_estado === 'abierta' || d.incidencia_estado === 'en_curso' || d.incidencia_estado === 'esperando'
            ? ' · se resuelve al aprobar este abono' : ` · ${d.incidencia_estado}`) : null) : null,
      (() => {
        // un solo destino para todo el documento (lo habitual en albaranes y tickets): el que tienen, o elegirlo
        const imps = d.lineas.flatMap((l) => l.imputaciones);
        const claves = new Set(imps.map((i) => [i.proyecto_id, i.partida_id, i.orden_id, i.tarea_id, i.proyecto_id ? '' : i.centro_id].join(':')));
        const i0 = imps[0]; const txt = !i0 ? null : i0.proyecto ? [i0.proyecto, i0.tarea ? `${i0.tarea_num || ''} ${i0.tarea}` : i0.ot ? `OT ${i0.ot}` : i0.partida].filter(Boolean).join(' · ')
          : `${i0.centro_icono || ''} ${i0.centro_codigo || ''} ${i0.centro_nombre || ''}`.trim();
        const falta = d.lineas.some((l) => !l.envio_id && !l.general && !l.imputaciones.some((i) => !i.propuesta));
        if (!['factura', 'abono', 'ticket', 'albaran'].includes(d.tipo)) return null;
        return el('div', { class: 'dc-todo' }, el('span', { class: 'ayuda' }, `¿A dónde va?${d.matricula ? ` · 🚐 matrícula ${d.matricula}` : ''}`),
          el('button', { type: 'button', class: `dc-todo-btn${imps.some((i) => i.propuesta) ? ' prop' : ''}`, disabled: !ed, title: falta ? 'Imputar todas las líneas que faltan a un mismo sitio' : 'Cambiar línea a línea abajo',
            onclick: () => elegirDestino(d, null, otra, recargar) },
          claves.size === 1 && txt ? `${txt}${imps.some((i) => i.propuesta) ? ' ?' : ''}` : claves.size > 1 ? `${claves.size} destinos (ver líneas)` : 'Elegir proyecto, partida, OT, tarea o centro de coste…',
          imps.some((i) => i.propuesta && ['plan', 'referencia'].includes(i.por)) ? el('small', {}, i0?.por === 'plan' ? ' · de su plan del día' : ' · por la referencia del documento') : null));
      })(),
      d.correo_id ? el('p', { class: 'ayuda' }, `✉ ${d.correo_de || ''} · «${d.correo_asunto || ''}»${d.buzon ? ` · a ${d.buzon}` : ''} `, el('a', { href: `/correo.html?id=${d.correo_id}` }, 'ver correo')) : null);

    // líneas y cuadre
    const filas = d.lineas.map((l) => {
      const [ct, cc] = CUADRE[l.cuadre] || ['', ''];
      const imput = l.envio_id ? el('span', { class: 'sub' }, `🚚 reparto del envío ${l.env_codigo}`)
        : l.general ? el('span', { class: 'sub' }, 'General (no es de un proyecto)')
          : l.imputaciones.length ? el('span', {}, l.imputaciones.map((i, k) => el('span', { class: `dc-imp${i.propuesta ? ' prop' : ''}`, title: i.propuesta ? 'Propuesta: confírmala o cámbiala' : '' },
            k ? ' + ' : '', i.proyecto ? [i.proyecto, i.tarea ? `${i.tarea_num || ''} ${i.tarea}` : i.ot ? `OT ${i.ot}` : [i.partida_codigo, i.partida].filter(Boolean).join(' ')].filter(Boolean).join(' · ')
              : `${i.centro_icono || ''} ${i.centro_codigo || ''} ${i.centro_nombre || ''}`.trim(),
            !i.proyecto && i.por && POR_CENTRO[i.por] ? el('small', { class: 'sub' }, ` · ${POR_CENTRO[i.por]}`) : null,
            l.imputaciones.length > 1 ? ` (${eur(i.importe)})` : '', i.propuesta ? ' ?' : '')))
            : el('span', { class: 'neg' }, ['factura', 'abono', 'ticket'].includes(d.tipo) && Number(l.importe) ? '⚠ sin imputar' : '—');
      const tipoC = l.imputaciones[0]?.tipo_coste;
      return el('tr', { class: ['mas', 'sin_pedido'].includes(l.cuadre) ? 'dc-dif' : '' },
        el('td', {}, el('b', {}, l.concepto), l.albaran ? el('div', { class: 'sub' }, `alb. ${l.albaran}`) : null, l.es_portes ? el('div', { class: 'sub' }, 'portes') : null),
        el('td', {}, l.no_articulo || l.es_portes || l.envio_id || l.albaran_doc_id ? el('span', { class: 'sub' }, '—')
            : l.catalogo_id ? el('div', { class: 'dc-art', title: { pedido: 'el del pedido', alias: 'como lo llama este proveedor', nombre: 'mismo nombre', parecido: 'por nombre y medidas: compruébalo', mano: 'elegido a mano', nuevo: 'añadido a la lista', medida: 'pieza a medida: la IA eligió el artículo genérico que mejor le va (compruébalo)' }[l.catalogo_por] || '' },
              `📦 ${l.articulo}`, ['parecido', 'medida'].includes(l.catalogo_por) ? el('span', { class: 'w' }, ' ?') : null, ed ? el('button', { type: 'button', class: 'ghost mini', onclick: () => elegirArticulo(l, otra, recargar, d) }, '✎') : null,
              l.articulo_cat ? el('div', { class: 'sub' }, l.articulo_cat) : null)
              : el('div', { class: 'dc-art falta' }, '⚠ ¿Qué artículo es?', ed ? el('button', { type: 'button', class: 'ghost mini', onclick: () => elegirArticulo(l, otra, recargar, d) }, 'Elegir…') : null)),
        el('td', { class: 'num' }, l.cantidad != null ? `${Number(l.cantidad).toLocaleString('es-ES')} ${l.unidad || ''}` : ''),
        el('td', { class: 'num' }, l.precio != null ? eur(l.precio) : ''),
        el('td', { class: 'num' }, ed ? el('input', { type: 'number', step: '0.01', value: l.importe ?? '', class: 'dc-num', onchange: async (ev) => { if (await otra('PUT', `/api/costes-docs/lineas/${l.id}`, { importe: ev.target.value })) recargar(); } }) : eur(l.importe),
          l.importe_bruto != null && Math.abs(Number(l.importe_bruto) - Number(l.importe)) >= 0.01 ? el('div', { class: `sub${l.dto_origen === 'habitual' ? ' dc-dto-est' : ''}`, title: DTO_TXT[l.dto_origen] || '' },
            `${l.dto_origen === 'global' || l.dto_origen === 'linea_global' ? 'antes' : 'PVP'} ${eur(l.importe_bruto)} · −${Math.round((1 - Number(l.importe) / Number(l.importe_bruto)) * 1000) / 10} %${l.dto_origen === 'habitual' ? ' (habitual)' : ''}`) : null),
        el('td', {}, l.p_codigo ? el('span', {}, el('a', { href: `/compras.html?pedido=${l.p_pedido}`, title: l.p_desc }, l.p_codigo), el('div', { class: 'sub' }, `${eur(l.importe_pedido)}${l.p_precio != null ? ` · ${eur(l.p_precio)}/${l.p_ud || 'ud'}` : ''}`))
          : l.envio_id ? el('span', {}, l.env_codigo, el('div', { class: 'sub' }, `acordado ${eur(l.importe_pedido)}`))
            : l.albaran_doc_id || d.compra_local_id ? null : ed && d.proveedor_id ? botonPedido(d, l, otra, recargar) : el('span', { class: 'sub' }, '—'),
          ed && (l.p_codigo) ? el('button', { type: 'button', class: 'ghost mini', title: 'No es de este pedido', onclick: async () => { if (await otra('PUT', `/api/costes-docs/lineas/${l.id}`, { pedido_linea_id: null, imputacion: null })) recargar(); } }, '✕') : null,
          l.albaran_doc_id ? el('a', { href: `/compras.html?vista=costes&doc=${l.albaran_doc_id}`, onclick: (ev) => { ev.preventDefault(); est.doc = l.albaran_doc_id; url(); recargar(); } }, l.alb_codigo || 'albarán') : null,
          l.recibido || (l.alb_numero && !l.albaran_doc_id) ? el('div', { class: `sub${String(l.recibido || '').startsWith('⚠') ? ' mal' : ''}` }, l.recibido || `alb. ${l.alb_numero}`) : null),
        el('td', { class: `num ${cc}` }, l.diferencia != null && Math.abs(l.diferencia) >= 0.01 ? `${l.diferencia > 0 ? '+' : ''}${eur(l.diferencia)}` : '', ct ? el('div', { class: `sub ${cc}` }, ct) : null),
        el('td', { class: 'dc-imput' }, imput, ed && !l.envio_id ? el('button', { type: 'button', class: 'ghost mini', onclick: () => elegirDestino(d, l, otra, recargar) }, l.imputaciones.length || l.general ? '✎' : 'Imputar…') : null,
          ed && l.imputaciones.some((i) => i.propuesta) ? el('button', { type: 'button', class: 'ghost mini', title: 'Confirmar la propuesta', onclick: async () => { const i = l.imputaciones[0]; if (await otra('PUT', `/api/costes-docs/lineas/${l.id}`, { imputacion: { tipo_coste: i.tipo_coste, proyecto_id: i.proyecto_id, partida_id: i.partida_id, orden_id: i.orden_id, tarea_id: i.tarea_id, centro_id: i.proyecto_id ? null : i.centro_id } })) recargar(); } }, '✔') : null),
        // tipo de coste y cuenta, uno encima del otro (la tabla cabe sin cortarse)
        el('td', { class: 'dc-tc-cta' }, l.imputaciones.length ? el('select', { disabled: !ed, class: 'dc-tc', 'aria-label': 'Tipo de coste', onchange: async (ev) => { if (await otra('PUT', `/api/costes-docs/lineas/${l.id}`, { tipo_coste: ev.target.value })) recargar(); } },
            Object.entries(d.tipos_coste).map(([k, t]) => el('option', { value: k, selected: k === tipoC }, t))) : null,
          ['pedido'].includes(d.tipo) ? null : el('select', { disabled: !ed, class: 'dc-cta', 'aria-label': 'Cuenta', title: CUENTA_POR[l.cuenta_por] || '', onchange: async (ev) => { if (await otra('PUT', `/api/costes-docs/lineas/${l.id}`, { cuenta_id: ev.target.value || null })) recargar(); } },
            el('option', { value: '' }, '— cuenta'), (d.cuentas || []).map((c) => el('option', { value: c.id, selected: c.id === l.cuenta_id }, `${c.codigo} ${c.nombre}`))),
          l.cuenta_por && l.cuenta_por !== 'mano' ? el('div', { class: 'sub' }, CUENTA_POR[l.cuenta_por]) : null));
    });
    const suma = d.lineas.reduce((s, l) => s + (Number(l.importe) || 0), 0);
    // lo que dice el documento: antes del descuento habitual del albarán (en una factura, la base ya es con su descuento)
    const sumaDoc = d.lineas.reduce((s, l) => s + (Number(d.tipo === 'albaran' ? l.importe_bruto ?? l.importe : l.importe) || 0), 0);
    const cuadreTxt = d.compra_local_id ? (d.dif_necesita ? `${eur(d.dif_total)} en cosas que no se autorizaron: apruébalo (Operaciones o Compras) o reclámalo` : '✔ Todo lo comprado estaba autorizado.') : d.dif_total == null ? 'Sin pedido: se imputa línea a línea.' : Math.abs(d.dif_total) < 0.01 ? '✔ Cuadra con el pedido.' : `${d.dif_total > 0 ? '+' : ''}${eur(d.dif_total)} respecto a lo pedido o a sus albaranes${d.dif_necesita ? ' · pasa de la tolerancia: lo decide Compras' : ' · dentro de la tolerancia'}`;
    const tabla = el('table', { class: 'tabla-inf dc-tabla' },
      el('thead', {}, el('tr', {}, el('th', {}, 'Línea del documento'), el('th', {}, 'Artículo de Planéalo'), el('th', { class: 'num' }, 'Cantidad'), el('th', { class: 'num' }, 'Precio'), el('th', { class: 'num' }, 'Importe'),
        el('th', {}, 'Pedido · recibido'), el('th', { class: 'num' }, 'Dif.'), el('th', {}, 'Imputado a'), el('th', {}, 'Tipo de coste · cuenta'))),
      el('tbody', {}, filas.length ? filas : el('tr', {}, el('td', { colspan: 9, class: 'ayuda' }, 'Sin líneas.'))),
      el('tfoot', {}, el('tr', { class: 'fila-total' }, el('td', { colspan: 4 }, 'Suma de las líneas', d.base != null && Math.abs(suma - d.base) > 0.05 && Math.abs(sumaDoc - d.base) > 0.05 ? el('span', { class: 'neg' }, ` · no da la base (${eur(d.base)})`) : null,
          Math.abs(sumaDoc - suma) >= 0.01 ? el('span', { class: 'sub' }, ` · ${eur(sumaDoc)} en el documento, ${eur(Math.round((sumaDoc - suma) * 100) / 100)} de descuento`) : null),
        el('td', { class: 'num' }, el('b', {}, eur(suma))), el('td', {}), el('td', { class: `num ${d.dif_necesita ? 'neg' : ''}` }, d.dif_total != null && Math.abs(d.dif_total) >= 0.01 ? `${d.dif_total > 0 ? '+' : ''}${eur(d.dif_total)}` : ''), el('td', { colspan: 2 },
          ed && sinArticulo(d).length ? el('button', { type: 'button', class: 'ghost mini', title: 'El mismo artículo para todas las líneas que aún no tienen', onclick: () => elegirArticulo(null, otra, recargar, d) }, `📦 Artículo para las ${sinArticulo(d).length} que faltan…`) : null, ' ',
          ed && d.lineas.some((l) => !l.envio_id && !l.general && !l.imputaciones.some((i) => !i.propuesta)) ? el('button', { type: 'button', class: 'ghost mini', onclick: () => elegirDestino(d, null, otra, recargar) }, 'Imputar todo lo que falta a…') : null))));

    // barra de acciones fija abajo
    const nota = el('input', { type: 'text', class: 'dc-nota', placeholder: d.dif_necesita ? (d.compra_local_id ? 'Por qué se acepta lo no autorizado (obligatorio)…' : 'Por qué se acepta la diferencia (obligatorio)…') : 'Nota (opcional)…' });
    const siguiente = () => { const ids = est.ids || []; const i = ids.indexOf(d.id); return ids[i + 1] || ids[i - 1] || null; };
    const puede = ed0 || (est.puedeAut && d.compra_local_id);
    const barra = el('div', { class: 'dc-accion' },
      el('span', { class: `dc-cuadre ${d.dif_necesita ? 'mal' : d.sin_imputar ? 'aviso' : 'ok'}` }, d.sin_imputar && abierto ? `⚠ ${d.sin_imputar} línea(s) sin imputar · ` : '', cuadreTxt),
      puede && abierto ? [nota,
        d.dif_necesita && !d.incidencia_id && ed0 ? el('button', { type: 'button', class: 'aviso', onclick: async () => { const r = await otra('POST', `/api/costes-docs/${d.id}/reclamar`, { nota: nota.value }); if (r) { toast(`Incidencia ${r.incidencia.codigo} abierta: reclama desde ahí el abono`); recargar(); } } }, '✉ Reclamar') : null,
        d.incidencia_id ? el('a', { class: 'boton ghost', href: `/incidencias.html?id=${d.incidencia_id}` }, 'Ver la reclamación') : null,
        el('button', { type: 'button', class: 'ghost', onclick: async () => { const m = prompt('¿Por qué se descarta? (no es un coste, repetido…)'); if (m == null) return; if (await otra('POST', `/api/costes-docs/${d.id}/descartar`, { motivo: m }, 'Descartado')) { est.doc = siguiente(); url(); recargar(); } } }, 'Descartar'),
        ed0 ? el('button', { type: 'button', class: 'ghost', onclick: async () => { if (await otra('POST', `/api/costes-docs/${d.id}/releer`, {}, 'La IA lo vuelve a leer')) recargar(); } }, '⟳ Volver a leer') : null,
        el('button', { type: 'button', class: 'pri dc-aprobar', title: 'Aprueba y pasa al siguiente (tecla A)', onclick: async () => {
          const sig = siguiente();
          if (await otra('POST', `/api/costes-docs/${d.id}/aprobar`, { nota: nota.value }, d.dif_necesita ? 'Aceptado con la diferencia' : 'Aprobado: ya cuenta en el control de costes')) { est.doc = est.vista === 'pendientes' || est.vista === 'diferencias' ? sig : d.id; url(); recargar(); }
        } }, d.dif_necesita ? '✔ Aceptar y siguiente' : '✔ Aprobar y siguiente')]
        : [el('span', { class: 'ayuda dc-hecho' }, `${et}${d.aprobado_por_nombre ? ` por ${d.aprobado_por_nombre}` : ''}${d.aprobado_en ? ` el ${fch(d.aprobado_en)}` : ''}${d.decision === 'aceptada' ? ' · aceptado con diferencia' : ''}${d.decision_nota ? ` · «${d.decision_nota}»` : ''}`),
          puede && ['aprobado', 'descartado', 'duplicado'].includes(d.estado) && ed0 ? el('button', { type: 'button', class: 'ghost', onclick: async () => { if (await otra('POST', `/api/costes-docs/${d.id}/reabrir`, {}, 'Reabierto')) recargar(); } }, 'Reabrir') : null]);

    const ids = est.ids || []; const pos = ids.indexOf(d.id);
    const cab = el('div', { class: 'dc-cab' },
      el('h2', {}, `${d.codigo} · ${d.tipos[d.tipo]}${d.numero ? ` ${d.numero}` : ''}${d.proveedor || d.proveedor_nombre ? ` · ${d.proveedor || d.proveedor_nombre}` : ''}`), el('span', { class: `dc-est ${ec}` }, et),
      el('span', { class: 'dc-nav' },
        el('button', { type: 'button', class: 'ghost mini', title: 'Anterior (K)', disabled: pos <= 0, onclick: () => mover(-1) }, '◀'),
        pos >= 0 ? `${pos + 1} de ${ids.length}` : '',
        el('button', { type: 'button', class: 'ghost mini', title: 'Siguiente (J)', disabled: pos < 0 || pos >= ids.length - 1, onclick: () => mover(1) }, '▶'),
        el('span', { class: 'dc-teclas', title: 'J / K: siguiente / anterior · A: aprobar' }, 'J K A'),
        d.archivo_ruta ? el('a', { class: 'boton ghost mini', href: `${urlA}?descargar=1` }, 'Descargar') : null));
    // original | divisor arrastrable | datos
    const div = el('div', { class: 'dc-split', title: 'Arrastra para dar más sitio al original o a los datos', role: 'separator', 'aria-orientation': 'vertical' });
    const arriba = el('div', { class: 'dc-arriba' }, el('div', { class: 'dc-visor' }, visor), div, el('div', { class: 'dc-datos' }, ia));
    const izq = Number(leer('dc-izq')) || 60;
    arriba.style.setProperty('--izq', `${izq}%`);
    div.addEventListener('pointerdown', (ev) => {
      div.setPointerCapture(ev.pointerId); const r = arriba.getBoundingClientRect();
      const mv = (e) => { const p = Math.min(78, Math.max(30, ((e.clientX - r.left) / r.width) * 100)); arriba.style.setProperty('--izq', `${p}%`); };
      const up = () => { div.removeEventListener('pointermove', mv); div.removeEventListener('pointerup', up); guardar('dc-izq', String(parseFloat(arriba.style.getPropertyValue('--izq')))); arriba.querySelector('.dc-vimg')?.dispatchEvent(new Event('load')); };
      div.addEventListener('pointermove', mv); div.addEventListener('pointerup', up);
    });
    caja.replaceChildren(cab, arriba,
      el('div', { class: 'dc-lineas' }, el('h3', {}, 'Líneas · cuadre e imputación', el('span', { class: 'ayuda' }, d.dif_total == null && !d.compra_local_id ? ' sin pedido: se imputa línea a línea' : '')), tabla),
      barra);
  }

  const leer = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
  const guardar = (k, v) => { try { localStorage.setItem(k, v); } catch { /* sin almacenamiento */ } };

  // Visor del original con zoom: botones − / + / ajustar, Ctrl + rueda, doble clic (amplía ahí), arrastrar para moverse,
  // girar, páginas del PDF (el servidor las dibuja a buena resolución), visor más ancho y pantalla completa.
  function visorDoc(d, urlA) {
    const esImg = String(d.archivo_tipo).startsWith('image/');
    let pag = 1; let total = 1; let zoom = 1; let giro = 0;
    const img = el('img', { class: 'dc-vimg', alt: d.archivo_nombre || 'Documento', draggable: 'false' });
    const area = el('div', { class: 'dc-varea', tabindex: '0', title: 'Doble clic: ampliar ahí · arrastra para moverte · Ctrl + rueda: zoom' }, img);
    const pct = el('span', { class: 'dc-vpct' });
    const npag = el('span', { class: 'dc-vpag' });
    const caja = el('div', { class: 'dc-vis' });
    const aplicar = (cx, cy) => {
      // mantiene el punto (cx, cy) del área en su sitio al cambiar el zoom
      const ant = img.offsetWidth || 1;
      const fx = (area.scrollLeft + (cx ?? area.clientWidth / 2)) / ant; const fy = (area.scrollTop + (cy ?? area.clientHeight / 2)) / (img.offsetHeight || 1);
      const nw = img.naturalWidth || 1; const nh = img.naturalHeight || 1; const gira = giro % 180 !== 0;
      const encaja = Math.min((area.clientWidth - 12) / (gira ? nh : nw), (area.clientHeight - 12) / (gira ? nw : nh));
      img.style.width = `${Math.max(50, nw * encaja * zoom)}px`; img.style.transform = giro ? `rotate(${giro}deg)` : '';
      pct.textContent = `${Math.round(zoom * 100)} %`;
      area.scrollLeft = fx * img.offsetWidth - (cx ?? area.clientWidth / 2); area.scrollTop = fy * img.offsetHeight - (cy ?? area.clientHeight / 2);
    };
    const zoomA = (z, cx, cy) => { zoom = Math.min(6, Math.max(0.5, Math.round(z * 100) / 100)); aplicar(cx, cy); };
    const cargarPag = () => { img.src = esImg ? urlA : `/api/costes-docs/${d.id}/pagina/${pag}`; npag.textContent = `${pag} / ${total}`; };
    const b = (txt, title, fn) => el('button', { type: 'button', class: 'ghost mini', title, onclick: fn }, txt);
    const barra = el('div', { class: 'dc-vbarra' },
      b('−', 'Alejar', () => zoomA(zoom / 1.25)), pct, b('+', 'Acercar', () => zoomA(zoom * 1.25)), b('Ajustar', 'Que se vea la página entera', () => zoomA(1)),
      b('⟲', 'Girar', () => { giro = (giro + 270) % 360; aplicar(); }),
      esImg ? null : [b('◀', 'Página anterior', () => { if (pag > 1) { pag--; cargarPag(); } }), npag, b('▶', 'Página siguiente', () => { if (pag < total) { pag++; cargarPag(); } })],
      el('span', { class: 'dc-vesp' }),
      b('⛶', 'Pantalla completa', () => { if (document.fullscreenElement) document.exitFullscreen(); else caja.requestFullscreen?.(); }),
      el('a', { class: 'boton ghost mini', href: urlA, target: '_blank', rel: 'noopener', title: 'Abrir el original en otra pestaña' }, '↗'));
    // rueda con Ctrl (o el gesto de pellizcar del panel táctil) = zoom
    area.addEventListener('wheel', (ev) => { if (!ev.ctrlKey) return; ev.preventDefault(); const r = area.getBoundingClientRect(); zoomA(zoom * (ev.deltaY < 0 ? 1.15 : 1 / 1.15), ev.clientX - r.left, ev.clientY - r.top); }, { passive: false });
    area.addEventListener('dblclick', (ev) => { const r = area.getBoundingClientRect(); zoomA(zoom < 1.9 ? 2.5 : 1, ev.clientX - r.left, ev.clientY - r.top); });
    // arrastrar para moverse
    let arr = null;
    area.addEventListener('pointerdown', (ev) => { if (ev.button !== 0) return; arr = { x: ev.clientX, y: ev.clientY, l: area.scrollLeft, t: area.scrollTop }; area.setPointerCapture(ev.pointerId); area.classList.add('arrastra'); });
    area.addEventListener('pointermove', (ev) => { if (!arr) return; area.scrollLeft = arr.l - (ev.clientX - arr.x); area.scrollTop = arr.t - (ev.clientY - arr.y); });
    const soltar = () => { arr = null; area.classList.remove('arrastra'); };
    area.addEventListener('pointerup', soltar); area.addEventListener('pointercancel', soltar);
    area.addEventListener('keydown', (ev) => { if (ev.key === '+' || ev.key === '=') zoomA(zoom * 1.25); else if (ev.key === '-') zoomA(zoom / 1.25); else if (ev.key === '0') zoomA(1); });
    img.addEventListener('load', () => aplicar());
    new ResizeObserver(() => { if (img.naturalWidth) aplicar(); }).observe(area);
    caja.append(barra, area);
    if (esImg) cargarPag();
    else api('GET', `/api/costes-docs/${d.id}/paginas`).then((r) => { total = r.total || 1; cargarPag(); }).catch(() => { total = 1; cargarPag(); });
    return caja;
  }

  // elegir con qué línea de pedido se corresponde
  function botonPedido(d, l, otra, recargar) {
    const sel = el('select', { class: 'dc-ped' }, el('option', { value: '' }, 'sin pedido · ¿es de uno?'));
    let cargado = false;
    sel.addEventListener('focus', async () => {
      if (cargado) return; cargado = true;
      try { const ls = await api('GET', `/api/costes-docs/pedido-lineas?proveedor_id=${d.proveedor_id}&documento_id=${d.id}`);
        if (!ls.length) sel.append(el('option', { value: '', disabled: true }, 'no hay pedidos pendientes de este proveedor'));
        ls.forEach((x) => sel.append(el('option', { value: x.id }, `${x.pedido} · ${x.descripcion} · ${x.cantidad} ${x.unidad || ''}${x.precio != null ? ` × ${x.precio}` : ''}`))); } catch (e) { toast(e.message, true); }
    });
    sel.addEventListener('change', async () => { if (sel.value && await otra('PUT', `/api/costes-docs/lineas/${l.id}`, { pedido_linea_id: sel.value })) recargar(); });
    return sel;
  }

  // a dónde va el coste: proyecto, partida, OT o tarea (o «general»); l = null → todas las que faltan.
  // Desplegable en el que se escribe: filtra al escribir, ↑ ↓ para moverse, Intro para elegir.
  const POR_CENTRO = { matricula: 'por la matrícula', maquina: 'máquina del repuesto', categoria: 'por la categoría del artículo', general: 'antes «general»' };
  const CUENTA_POR = { articulo: 'por la categoría del artículo', clave: 'por el concepto', proveedor: 'la habitual del proveedor', tipo: 'por el tipo de coste', portes: 'la de lo que acompaña', mano: 'elegida a mano' };
  const DTO_TXT = { linea: 'Descuento de la propia línea', global: 'Parte del descuento al pie de la factura', linea_global: 'Descuento de la línea y parte del del pie', habitual: 'Albarán a PVP: valorado con el descuento habitual del proveedor hasta que llegue la factura' };
  // descuento de albarán a factura del proveedor: lo aprendido de sus facturas, o puesto a mano
  function dtoProveedor(d, ed, otra, recargar) {
    const m = Array.isArray(d.alb_dto_muestras) ? d.alb_dto_muestras : [];
    const txt = d.alb_dto_pct > 0
      ? `Sus albaranes se valoran con −${d.alb_dto_pct} % hasta que llega la factura (${d.alb_dto_manual ? 'puesto a mano' : `aprendido de ${m.length} factura${m.length === 1 ? '' : 's'}`}).`
      : m.length ? 'Sus facturas no rebajan lo que dicen sus albaranes.' : 'Aún no se sabe si sus albaranes van a PVP: se aprende al aprobar su primera factura de albaranes.';
    return el('p', { class: 'ayuda dc-dto' }, '🏷 ', txt, ed ? el('button', { type: 'button', class: 'ghost mini', title: 'Cambiar el descuento con el que se valoran sus albaranes sin factura', onclick: async () => {
      const v = prompt(`Descuento (%) de albarán a factura de este proveedor.\nVacío = el que se aprende de sus facturas${m.length ? ` (últimas: ${m.map((y) => `${y.pct} %`).join(', ')})` : ''}.`, d.alb_dto_manual ? d.alb_dto_pct : '');
      if (v === null) return;
      const r = await otra('PUT', `/api/proveedores/${d.proveedor_id}/dto-albaran`, v.trim() === '' ? { auto: true } : { pct: v.replace(',', '.') });
      if (r) { toast(r.revalorados ? `Guardado · ${r.revalorados} albarán(es) sin factura revalorados` : 'Guardado'); recargar(); }
    } }, '✎') : null);
  }
  function elegirDestino(d, l, otra, recargar) {
    const tipo = el('select', {}, Object.entries(d.tipos_coste).map(([k, t]) => el('option', { value: k, selected: k === (l?.imputaciones[0]?.tipo_coste || (/alquil|plataforma|gr[uú]a/i.test(l?.concepto || '') ? 'maquinaria' : 'material')) }, t)));
    const lista = el('ul', { class: 'dc-dest', role: 'listbox' });
    const buscar = el('input', { type: 'text', role: 'combobox', 'aria-expanded': 'true', autocomplete: 'off', placeholder: 'Escribe: P-2026-0061, partida, OT 61.02, tarea… o un centro: furgoneta, matrícula, sierra, taller…' });
    const actual = l?.imputaciones[0];
    // a qué: todo, proyectos o una categoría de centro de coste (vehículos, maquinaria, obras internas, estructura…)
    let cat = '';
    const chips = el('div', { class: 'dc-cats', role: 'tablist' });
    const pintarChips = (cats) => chips.replaceChildren(...[['', 'Todo'], ['proyectos', '🏗 Proyectos'], ...cats.map((k) => [String(k.id), `${k.icono || ''} ${k.nombre}`])]
      .map(([v, t]) => el('button', { type: 'button', role: 'tab', class: `dc-cat${cat === v ? ' activa' : ''}`, 'aria-selected': cat === v, onclick: () => { cat = v; pintarChips(cats); cargar(); buscar.focus(); } }, t)));
    (est.ccCats ? Promise.resolve(est.ccCats) : api('GET', '/api/contabilidad').then((r) => (est.ccCats = r.categorias.filter((k) => k.activa && k.base !== 'proyecto'))).catch(() => [])).then(pintarChips);
    // Repartir una línea entre varios destinos: al entrar en este modo, cada destino que se elige se añade
    // a la lista en vez de guardarse, con su importe. Tienen que sumar lo de la línea.
    const total = Number(l?.importe) || 0;
    let reparto = null;
    const repLista = el('div', { class: 'dc-rep' });
    const repPie = el('p', { class: 'ayuda' });
    const repGuardar = el('button', { type: 'button', class: 'primario', onclick: async () => {
      const faltan = reparto.filter((x) => !(Number(x.importe) > 0 || Number(x.importe) < 0));
      if (reparto.length < 2) { toast('Añade al menos dos destinos', true); return; }
      if (faltan.length && faltan.length !== reparto.length) { toast('Pon el importe de todos o de ninguno', true); return; }
      const imputaciones = reparto.map((x) => ({ tipo_coste: tipo.value, proyecto_id: x.proyecto_id, partida_id: x.partida_id, orden_id: x.orden_id, tarea_id: x.tarea_id, centro_id: x.centro_id, ...(faltan.length ? {} : { importe: Number(x.importe) }) }));
      if (await otra('PUT', `/api/costes-docs/lineas/${l.id}`, { imputaciones })) { dlg.close(); recargar(); }
    } }, '✔ Guardar el reparto');
    const pintarReparto = () => {
      if (!reparto) { repLista.replaceChildren(); repPie.textContent = ''; return; }
      repLista.replaceChildren(...reparto.map((x, i) => el('div', { class: 'dc-rep-fila' },
        el('span', {}, x.texto),
        el('input', { type: 'number', step: '0.01', value: x.importe ?? '', placeholder: 'importe', oninput: (ev) => { x.importe = ev.target.value; pintarPie(); } }),
        el('button', { type: 'button', class: 'ghost mini', title: 'Quitar', onclick: () => { reparto.splice(i, 1); pintarReparto(); } }, '✕'))));
      pintarPie();
    };
    const pintarPie = () => {
      const suma = reparto.reduce((a0, x) => a0 + (Number(x.importe) || 0), 0);
      const puestos = reparto.filter((x) => x.importe !== '' && x.importe != null).length;
      repPie.textContent = !reparto.length ? 'Elige abajo los destinos entre los que se reparte.'
        : !puestos ? `${reparto.length} destinos, sin importes: se reparte a partes iguales (${(total / reparto.length).toFixed(2)} € cada uno).`
          : `Suma ${suma.toFixed(2)} € de ${total.toFixed(2)} €${Math.abs(suma - total) > 0.02 ? ` · faltan ${(total - suma).toFixed(2)} €` : ' ✔'}`;
      repGuardar.disabled = reparto.length < 2;
    };
    const dlg = el('dialog', { class: 'dlg dc-dlg' },
      el('h3', {}, l ? `¿A dónde va «${l.concepto}»?` : '¿A dónde van las líneas que faltan?'),
      el('label', {}, 'Tipo de coste ', tipo),
      l && total ? el('div', { class: 'ctb-barra' },
        el('button', { type: 'button', class: 'ghost', onclick: (ev) => {
          reparto = reparto ? null : (l.imputaciones.length > 1 ? l.imputaciones.map((i) => ({ texto: i.proyecto ? [i.proyecto, i.partida, i.ot ? `OT ${i.ot}` : null, i.tarea].filter(Boolean).join(' · ') : `${i.centro_codigo || ''} ${i.centro_nombre || ''}`.trim(), proyecto_id: i.proyecto_id, partida_id: i.partida_id, orden_id: i.orden_id, tarea_id: i.tarea_id, centro_id: i.proyecto_id ? null : i.centro_id, importe: i.importe })) : []);
          ev.target.textContent = reparto ? '↩ Un solo destino' : '➗ Repartir entre varias';
          dlg.classList.toggle('repartiendo', !!reparto);
          pintarReparto();
        } }, l.imputaciones.length > 1 ? '➗ Cambiar el reparto' : '➗ Repartir entre varias'),
        repGuardar) : null,
      repPie, repLista,
      chips,
      el('div', { class: 'dc-combo' }, buscar, lista),
      actual ? el('p', { class: 'ayuda' }, `Ahora: ${actual.proyecto ? [actual.proyecto, actual.partida, actual.ot ? `OT ${actual.ot}` : null, actual.tarea].filter(Boolean).join(' · ') : `${actual.centro_codigo || ''} ${actual.centro_nombre || ''}`}`) : null,
      el('div', { class: 'acciones' },
        el('button', { type: 'button', class: 'ghost', onclick: async () => { const r = l ? await otra('PUT', `/api/costes-docs/lineas/${l.id}`, { general: true }) : await otra('POST', `/api/costes-docs/${d.id}/imputar-todo`, { general: true }); if (r) { dlg.close(); recargar(); } } }, 'Sin centro de coste'),
        el('button', { type: 'button', class: 'ghost', onclick: () => dlg.close() }, 'Cancelar')));
    const ir = async (x) => {
      if (reparto) { reparto.push({ texto: x.texto, proyecto_id: x.proyecto_id, partida_id: x.partida_id, orden_id: x.orden_id, tarea_id: x.tarea_id, centro_id: x.centro_id, importe: '' }); buscar.value = ''; pintarReparto(); cargar(); buscar.focus(); return; }
      const imputacion = { tipo_coste: tipo.value, proyecto_id: x.proyecto_id, partida_id: x.partida_id, orden_id: x.orden_id, tarea_id: x.tarea_id, centro_id: x.centro_id };
      const r = l ? await otra('PUT', `/api/costes-docs/lineas/${l.id}`, { imputacion }) : await otra('POST', `/api/costes-docs/${d.id}/imputar-todo`, { imputacion });
      if (r) { dlg.close(); recargar(); }
    };
    let xs = []; let sel = 0; let t;
    const NIVEL = { proyecto: 'Proyecto', partida: 'Partida', ot: 'OT', tarea: 'Tarea', centro: 'Centro de coste' };
    const marcar = () => [...lista.children].forEach((li, i) => { li.classList.toggle('sel', i === sel); li.setAttribute('aria-selected', i === sel); if (i === sel) li.scrollIntoView({ block: 'nearest' }); });
    const cargar = async () => {
      try { xs = await api('GET', `/api/costes-docs/destinos?q=${encodeURIComponent(buscar.value)}${cat ? `&cat=${cat}` : ''}`); } catch (e) { toast(e.message, true); xs = []; }
      sel = 0;
      lista.replaceChildren(...(xs.length ? xs.map((x, i) => el('li', { role: 'option', class: `dc-n-${x.nivel}`, onmousedown: (ev) => { ev.preventDefault(); ir(x); }, onmousemove: () => { if (sel !== i) { sel = i; marcar(); } } },
        el('small', {}, NIVEL[x.nivel]), el('span', {}, x.texto))) : [el('li', { class: 'ayuda' }, buscar.value ? 'Nada con eso (proyectos activos y centros de coste activos).' : 'Nada en esta categoría.')]));
      marcar();
    };
    buscar.addEventListener('input', () => { clearTimeout(t); t = setTimeout(cargar, 200); });
    buscar.addEventListener('keydown', (ev) => {
      if (ev.key === 'ArrowDown') { ev.preventDefault(); sel = Math.min(sel + 1, xs.length - 1); marcar(); }
      else if (ev.key === 'ArrowUp') { ev.preventDefault(); sel = Math.max(sel - 1, 0); marcar(); }
      else if (ev.key === 'Enter') { ev.preventDefault(); if (xs[sel]) ir(xs[sel]); }
    });
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg); dlg.showModal(); buscar.focus(); cargar();
  }

  // líneas que aún no tienen artículo (ni son portes, envíos, albaranes agrupados o «no es un artículo»)
  function sinArticulo(d) { return (d.lineas || []).filter((x) => !x.catalogo_id && !x.no_articulo && !x.es_portes && !x.envio_id && !x.albaran_doc_id); }

  // a qué artículo de la lista de materiales corresponde la línea: uno que ya existe (nunca se duplica), crearlo o «no es un artículo»
  // l = null → para todas las que faltan del documento d
  function elegirArticulo(l, otra, recargar, d) {
    const faltan = d ? sinArticulo(d).filter((x) => !l || x.id !== l.id) : [];
    const todas = el('input', { type: 'checkbox' });
    const lista = el('ul', { class: 'dc-dest', role: 'listbox' });
    const buscar = el('input', { type: 'text', role: 'combobox', autocomplete: 'off', value: l ? l.concepto.replace(/\b(ud|uds|und)\b\.?/gi, '').slice(0, 60) : '' });
    // aplica a esta línea y, si se marca, a las demás que faltan (o a todas, si no hay línea)
    const aplicar = async (cuerpo) => {
      if (l && !(await otra('PUT', `/api/costes-docs/lineas/${l.id}`, cuerpo))) return false;
      if ((!l || todas.checked) && faltan.length && !(await otra('PUT', `/api/costes-docs/${d.id}/articulo-faltan`, cuerpo))) return false;
      return true;
    };
    const dlg = el('dialog', { class: 'dlg dc-dlg' },
      el('h3', {}, l ? `¿Qué artículo es «${l.concepto}»?` : `¿Qué artículo son las ${faltan.length} líneas sin artículo?`),
      el('p', { class: 'ayuda' }, l ? 'Elige el de la lista de materiales de Planéalo. Se recuerda cómo lo llama este proveedor para la próxima vez.'
        : 'Se pone el mismo a todas (por ejemplo, «Piezas de corte láser (según plano)» para un albarán de piezas a medida). Cada línea conserva su texto.'),
      el('div', { class: 'dc-combo' }, buscar, lista),
      l && faltan.length ? el('label', { class: 'ayuda', style: 'display:flex;gap:6px;align-items:center;margin:8px 0' }, todas, `Poner el mismo a las otras ${faltan.length} líneas sin artículo de este documento`) : null,
      el('div', { class: 'acciones' },
        l ? el('button', { type: 'button', class: 'ghost', onclick: async () => {
          const n = prompt('Nombre del artículo nuevo (como debe salir en la lista de materiales):', buscar.value); if (!n) return;
          const r = await otra('PUT', `/api/costes-docs/lineas/${l.id}`, { crear_articulo: n, unidad: l.unidad });
          if (r) { const ya = r.lineas.find((x) => x.id === l.id); toast(ya?.catalogo_por === 'mano' ? `Ya existía: se usa «${ya.articulo}»` : 'Añadido a la lista de materiales'); dlg.close(); recargar(); }
        } }, '＋ Crear artículo nuevo') : null,
        el('button', { type: 'button', class: 'ghost', onclick: async () => { if (await aplicar({ no_articulo: true })) { dlg.close(); recargar(); } } }, l ? 'No es un artículo (servicio, gastos…)' : 'No son artículos (servicio, gastos…)'),
        el('button', { type: 'button', class: 'ghost', onclick: () => dlg.close() }, 'Cancelar')));
    let xs = []; let sel = 0; let t;
    const marcar = () => [...lista.children].forEach((li, i) => { li.classList.toggle('sel', i === sel); if (i === sel) li.scrollIntoView({ block: 'nearest' }); });
    const ir = async (x) => { if (await aplicar({ catalogo_id: x.id })) { dlg.close(); recargar(); } };
    const cargar = async () => {
      try { xs = await api('GET', `/api/costes-docs/articulos?q=${encodeURIComponent(buscar.value)}`); } catch (e) { toast(e.message, true); xs = []; }
      sel = 0;
      lista.replaceChildren(...(xs.length ? xs.map((x, i) => el('li', { role: 'option', onmousedown: (ev) => { ev.preventDefault(); ir(x); }, onmousemove: () => { if (sel !== i) { sel = i; marcar(); } } },
        el('small', {}, x.familia || ''), el('span', {}, x.nombre, x.unidad ? el('span', { class: 'sub' }, ` · ${x.unidad}`) : null))) : [el('li', { class: 'ayuda' }, 'No está en la lista: créalo (si ya hay uno igual escrito de otra forma, se usa ese).')]));
      marcar();
    };
    buscar.addEventListener('input', () => { clearTimeout(t); t = setTimeout(cargar, 200); });
    buscar.addEventListener('keydown', (ev) => {
      if (ev.key === 'ArrowDown') { ev.preventDefault(); sel = Math.min(sel + 1, xs.length - 1); marcar(); }
      else if (ev.key === 'ArrowUp') { ev.preventDefault(); sel = Math.max(sel - 1, 0); marcar(); }
      else if (ev.key === 'Enter') { ev.preventDefault(); if (xs[sel]) ir(xs[sel]); }
    });
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg); dlg.showModal(); buscar.focus(); buscar.select(); cargar();
  }

  let cajaActual = null;
  window.s360CostesDocs = {
    pintar: (caja) => { cajaActual = caja; return pintar(caja); },
    repintar: () => cajaActual && pintar(cajaActual),
  };
})();
