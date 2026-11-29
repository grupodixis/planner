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

  async function pintar(caja) {
    const d = await api('GET', `/api/costes-docs?vista=${est.vista}${est.q ? `&q=${encodeURIComponent(est.q)}` : ''}`);
    const n = d.contadores; const ed = d.puede_editar; est.puedeAut = d.puede_autorizar;
    if (!est.doc && d.documentos.length) est.doc = d.documentos[0].id;
    const subir = el('input', { type: 'file', accept: 'application/pdf,image/*', multiple: true, hidden: true, onchange: async (ev) => {
      const fs = [...ev.target.files]; if (!fs.length) return;
      for (const f of fs) {
        try { const r = await fetch('/api/costes-docs/subir', { method: 'POST', headers: { 'Content-Type': f.type || 'application/octet-stream', 'X-Nombre': encodeURIComponent(f.name) }, body: f, credentials: 'same-origin' });
          const j = await r.json(); if (!r.ok) throw new Error(j.error || 'No se pudo subir'); est.doc = j.id; } catch (e) { toast(`${f.name}: ${e.message}`, true); }
      }
      toast(`${fs.length} documento(s) subidos: la IA los está leyendo`); est.vista = 'pendientes'; url(); pintar(caja);
    } });
    const lista = el('section', { class: 'panel cmp-lista dc-lista' },
      el('div', { class: 'cab-panel' }, el('h2', {}, '🧾 Facturas y gastos'),
        ed ? el('button', { type: 'button', class: 'mini', onclick: () => subir.click(), title: 'PDF o foto de una factura, albarán, abono o ticket' }, '⬆ Subir') : null, subir),
      el('div', { class: 'dc-kpis' },
        kpi(n.revisar, 'por revisar', 'aviso', 'pendientes'), kpi(n.diferencias, 'con diferencias', 'mal', 'diferencias'), kpi(n.sin_imputar, 'sin imputar', '', 'sin_imputar'),
        kpi(n.albaranes_sin_factura, 'albaranes sin factura > 30 d', '', 'aprobados'), kpi(n.para_contasol, 'aprobadas (para Contasol)', 'ok', 'aprobados')),
      el('div', { class: 'dc-vistas' }, VISTAS.map(([k, t]) => el('button', { type: 'button', class: `ghost mini${est.vista === k ? ' activo' : ''}`, onclick: () => { est.vista = k; est.doc = null; url(); pintar(caja); } }, t))),
      el('input', { type: 'search', class: 'dc-buscar', placeholder: 'Proveedor, nº, DC-, PC-…', value: est.q, onchange: (ev) => { est.q = ev.target.value.trim(); est.doc = null; pintar(caja); } }),
      ed && n.revisar ? el('button', { type: 'button', class: 'ghost mini', title: 'Aprueba las que tienen proveedor, todo imputado y cuadran con el pedido (sin propuestas por confirmar)',
        onclick: async () => { try { const r = await api('POST', '/api/costes-docs/aprobar-cuadran', {}); toast(r.aprobados ? `${r.aprobados} aprobada(s)` : 'Ninguna cuadra del todo: revísalas una a una'); pintar(caja); } catch (e) { toast(e.message, true); } } }, '✔ Aprobar las que cuadran') : null,
      d.documentos.length ? el('ul', { class: 'dc-items' }, d.documentos.map((x) => {
        const [et, ec] = ESTADO[x.estado] || [x.estado, ''];
        return el('li', {}, el('button', { type: 'button', class: `cmp-item${x.id === est.doc ? ' actual' : ''}`, onclick: () => { est.doc = x.id; url(); pintar(caja); } },
          el('span', { class: 'cmp-item-1' }, el('b', {}, `${ORIGEN[x.origen] || ''} ${TIPOS_TXT[x.tipo] || x.tipo}${x.numero ? ` ${x.numero}` : ''}`), el('span', {}, eur(x.total))),
          el('span', { class: 'cmp-item-2' }, x.proveedor || (x.estado === 'leyendo' ? 'La IA lo está leyendo…' : 'Proveedor sin identificar')),
          el('small', { class: 'ayuda' }, el('span', { class: `dc-est ${ec}` }, et), ' ', [fch(x.fecha), x.pedidos, x.envios, x.proyectos, x.sin_imputar && ['por_revisar', 'diferencias'].includes(x.estado) ? `${x.sin_imputar} sin imputar` : null,
            x.dif_total && Math.abs(x.dif_total) >= 0.01 ? `dif. ${x.dif_total > 0 ? '+' : ''}${eur(x.dif_total)}` : null].filter(Boolean).join(' · '))));
      })) : el('p', { class: 'vacio-grande' }, est.vista === 'pendientes' ? '✓ Nada por revisar.' : 'Nada en esta vista.'),
      el('p', { class: 'ayuda' }, 'Llegan solas de la cuenta de correo de facturas (Correo entrante › Cuentas › «Para qué es: facturas y gastos») y las facturas o albaranes que lleguen a compras@. Tolerancia: ',
        `${d.ajustes.tol_pct} % o ${eur(d.ajustes.tol_eur)}`, ed ? el('button', { type: 'button', class: 'ghost mini', onclick: () => tolerancia(d.ajustes, caja) }, 'cambiar') : null));
    const det = el('section', { class: 'panel cmp-detalle dc-det' });
    caja.replaceChildren(el('div', { class: 'cmp-dos dc-dos' }, lista, det));
    if (est.doc) await pintarDoc(det, ed, caja); else det.append(el('p', { class: 'ayuda' }, 'Elige un documento.'));
  }
  function kpi(nn, txt, cls, vista) {
    return el('button', { type: 'button', class: `dc-kpi ${nn ? cls : ''}`, onclick: () => { est.vista = vista; est.doc = null; url(); window.s360CostesDocs.repintar(); } }, el('b', {}, String(nn || 0)), el('span', {}, txt));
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
      d.correo_id ? el('p', { class: 'ayuda' }, `✉ ${d.correo_de || ''} · «${d.correo_asunto || ''}»${d.buzon ? ` · a ${d.buzon}` : ''} `, el('a', { href: `/correo.html?id=${d.correo_id}` }, 'ver correo')) : null);

    // líneas y cuadre
    const filas = d.lineas.map((l) => {
      const [ct, cc] = CUADRE[l.cuadre] || ['', ''];
      const imput = l.envio_id ? el('span', { class: 'sub' }, `🚚 reparto del envío ${l.env_codigo}`)
        : l.general ? el('span', { class: 'sub' }, 'General (no es de un proyecto)')
          : l.imputaciones.length ? el('span', {}, l.imputaciones.map((i, k) => el('span', { class: `dc-imp${i.propuesta ? ' prop' : ''}`, title: i.propuesta ? 'Propuesta: confírmala o cámbiala' : '' },
            k ? ' + ' : '', [i.proyecto, i.tarea ? `${i.tarea_num || ''} ${i.tarea}` : i.ot ? `OT ${i.ot}` : [i.partida_codigo, i.partida].filter(Boolean).join(' ')].filter(Boolean).join(' · '),
            l.imputaciones.length > 1 ? ` (${eur(i.importe)})` : '', i.propuesta ? ' ?' : '')))
            : el('span', { class: 'neg' }, ['factura', 'abono', 'ticket'].includes(d.tipo) && Number(l.importe) ? '⚠ sin imputar' : '—');
      const tipoC = l.imputaciones[0]?.tipo_coste;
      return el('tr', { class: ['mas', 'sin_pedido'].includes(l.cuadre) ? 'dc-dif' : '' },
        el('td', {}, l.concepto, l.albaran ? el('div', { class: 'sub' }, `alb. ${l.albaran}`) : null, l.es_portes ? el('div', { class: 'sub' }, 'portes') : null,
          l.no_articulo || l.es_portes || l.envio_id || l.albaran_doc_id ? null
            : l.catalogo_id ? el('div', { class: 'dc-art', title: { pedido: 'el del pedido', alias: 'como lo llama este proveedor', nombre: 'mismo nombre', parecido: 'por nombre y medidas: compruébalo', mano: 'elegido a mano', nuevo: 'añadido a la lista' }[l.catalogo_por] || '' },
              `📦 ${l.articulo}`, l.catalogo_por === 'parecido' ? el('span', { class: 'w' }, ' ?') : null, ed ? el('button', { type: 'button', class: 'ghost mini', onclick: () => elegirArticulo(l, otra, recargar) }, '✎') : null)
              : el('div', { class: 'dc-art falta' }, '⚠ ¿Qué artículo es?', ed ? el('button', { type: 'button', class: 'ghost mini', onclick: () => elegirArticulo(l, otra, recargar) }, 'Elegir…') : null)),
        el('td', { class: 'num' }, l.cantidad != null ? `${Number(l.cantidad).toLocaleString('es-ES')} ${l.unidad || ''}` : '', l.precio != null ? el('div', { class: 'sub' }, `${eur(l.precio)}/${l.unidad || 'ud'}`) : null),
        el('td', {}, l.p_codigo ? el('span', {}, el('a', { href: `/compras.html?pedido=${l.p_pedido}`, title: l.p_desc }, l.p_codigo), el('div', { class: 'sub' }, `${eur(l.importe_pedido)}${l.p_precio != null ? ` · ${eur(l.p_precio)}/${l.p_ud || 'ud'}` : ''}`))
          : l.envio_id ? el('span', {}, l.env_codigo, el('div', { class: 'sub' }, `acordado ${eur(l.importe_pedido)}`))
            : l.albaran_doc_id || d.compra_local_id ? null : ed && d.proveedor_id ? botonPedido(d, l, otra, recargar) : el('span', { class: 'sub' }, '—'),
          ed && (l.p_codigo) ? el('button', { type: 'button', class: 'ghost mini', title: 'No es de este pedido', onclick: async () => { if (await otra('PUT', `/api/costes-docs/lineas/${l.id}`, { pedido_linea_id: null, imputacion: null })) recargar(); } }, '✕') : null,
          l.albaran_doc_id ? el('a', { href: `/compras.html?vista=costes&doc=${l.albaran_doc_id}`, onclick: (ev) => { ev.preventDefault(); est.doc = l.albaran_doc_id; url(); recargar(); } }, l.alb_codigo || 'albarán') : null,
          l.recibido || (l.alb_numero && !l.albaran_doc_id) ? el('div', { class: `sub${String(l.recibido || '').startsWith('⚠') ? ' mal' : ''}` }, l.recibido || `alb. ${l.alb_numero}`) : null),
        el('td', { class: 'num' }, ed ? el('input', { type: 'number', step: '0.01', value: l.importe ?? '', class: 'dc-num', onchange: async (ev) => { if (await otra('PUT', `/api/costes-docs/lineas/${l.id}`, { importe: ev.target.value })) recargar(); } }) : eur(l.importe)),
        el('td', { class: `num ${cc}` }, l.diferencia != null && Math.abs(l.diferencia) >= 0.01 ? `${l.diferencia > 0 ? '+' : ''}${eur(l.diferencia)}` : '', ct ? el('div', { class: `sub ${cc}` }, ct) : null),
        el('td', { class: 'dc-imput' }, imput, ed && !l.envio_id ? el('button', { type: 'button', class: 'ghost mini', onclick: () => elegirDestino(d, l, otra, recargar) }, l.imputaciones.length || l.general ? '✎' : 'Imputar…') : null,
          ed && l.imputaciones.some((i) => i.propuesta) ? el('button', { type: 'button', class: 'ghost mini', title: 'Confirmar la propuesta', onclick: async () => { const i = l.imputaciones[0]; if (await otra('PUT', `/api/costes-docs/lineas/${l.id}`, { imputacion: { tipo_coste: i.tipo_coste, proyecto_id: i.proyecto_id, partida_id: i.partida_id, orden_id: i.orden_id, tarea_id: i.tarea_id } })) recargar(); } }, '✔') : null,
          l.imputaciones.length ? el('div', {}, el('select', { disabled: !ed, class: 'dc-tc', onchange: async (ev) => { if (await otra('PUT', `/api/costes-docs/lineas/${l.id}`, { tipo_coste: ev.target.value })) recargar(); } },
            Object.entries(d.tipos_coste).map(([k, t]) => el('option', { value: k, selected: k === tipoC }, t)))) : null));
    });
    const suma = d.lineas.reduce((s, l) => s + (Number(l.importe) || 0), 0);
    const cuadreTxt = d.compra_local_id ? (d.dif_necesita ? `${eur(d.dif_total)} en cosas que no se autorizaron: apruébalo (Operaciones o Compras) o reclámalo` : '✔ Todo lo comprado estaba autorizado.') : d.dif_total == null ? 'Sin pedido: se imputa línea a línea.' : Math.abs(d.dif_total) < 0.01 ? '✔ Cuadra con el pedido.' : `${d.dif_total > 0 ? '+' : ''}${eur(d.dif_total)} respecto al pedido${d.dif_necesita ? ' · pasa de la tolerancia: lo decide Compras' : ' · dentro de la tolerancia'}`;
    const tabla = el('table', { class: 'tabla-inf dc-tabla' },
      el('thead', {}, el('tr', {}, el('th', {}, 'Línea del documento'), el('th', { class: 'num' }, 'Cantidad'), el('th', {}, 'Pedido · recibido'), el('th', { class: 'num' }, 'Importe'), el('th', { class: 'num' }, 'Diferencia'), el('th', {}, 'Imputado a · tipo de coste'))),
      el('tbody', {}, filas.length ? filas : el('tr', {}, el('td', { colspan: 6, class: 'ayuda' }, 'Sin líneas.'))),
      el('tfoot', {}, el('tr', { class: 'fila-total' }, el('td', { colspan: 3 }, 'Suma de las líneas', d.base != null && Math.abs(suma - d.base) > 0.05 ? el('span', { class: 'neg' }, ` · no da la base (${eur(d.base)})`) : null),
        el('td', { class: 'num' }, eur(suma)), el('td', { class: `num ${d.dif_necesita ? 'neg' : ''}` }, d.dif_total != null && Math.abs(d.dif_total) >= 0.01 ? `${d.dif_total > 0 ? '+' : ''}${eur(d.dif_total)}` : ''), el('td', {},
          ed && d.lineas.some((l) => !l.envio_id && !l.general && !l.imputaciones.some((i) => !i.propuesta)) ? el('button', { type: 'button', class: 'ghost mini', onclick: () => elegirDestino(d, null, otra, recargar) }, 'Imputar todo lo que falta a…') : null))));

    // decisión
    const nota = el('textarea', { rows: 2, placeholder: d.dif_necesita ? 'Por qué se acepta la diferencia (obligatorio)…' : 'Nota (opcional)…' });
    const acciones = ed0 || (est.puedeAut && d.compra_local_id) ? el('div', { class: 'dc-decision' },
      abierto ? [
        el('h3', {}, d.dif_necesita ? 'Decisión de Compras' : 'Revisar y aprobar'),
        el('p', { class: d.dif_necesita ? 'aviso-coste' : 'ayuda' }, cuadreTxt),
        d.sin_imputar ? el('p', { class: 'neg' }, `${d.sin_imputar} línea(s) sin imputar.`) : null,
        nota,
        el('div', { class: 'acciones-fila' },
          el('button', { type: 'button', class: 'pri', onclick: async () => { if (await otra('POST', `/api/costes-docs/${d.id}/aprobar`, { nota: nota.value }, d.dif_necesita ? 'Aceptada con la diferencia' : 'Aprobado: ya cuenta en el control de costes')) recargar(); } },
            d.dif_necesita ? '✔ Aceptar con la diferencia' : '✔ Aprobar'),
          d.dif_necesita && !d.incidencia_id ? el('button', { type: 'button', class: 'aviso', onclick: async () => { const r = await otra('POST', `/api/costes-docs/${d.id}/reclamar`, { nota: nota.value }); if (r) { toast(`Incidencia ${r.incidencia.codigo} abierta: reclama desde ahí el abono`); recargar(); } } }, '✉ Reclamar la diferencia') : null,
          d.incidencia_id ? el('a', { class: 'boton ghost', href: `/incidencias.html?id=${d.incidencia_id}` }, 'Ver la reclamación') : null,
          el('button', { type: 'button', class: 'ghost', onclick: async () => { const m = prompt('¿Por qué se descarta? (no es un coste, repetido…)'); if (m == null) return; if (await otra('POST', `/api/costes-docs/${d.id}/descartar`, { motivo: m }, 'Descartado')) { est.doc = null; url(); recargar(); } } }, 'Descartar'),
          el('button', { type: 'button', class: 'ghost', onclick: async () => { if (await otra('POST', `/api/costes-docs/${d.id}/releer`, {}, 'La IA lo vuelve a leer')) recargar(); } }, '⟳ Volver a leer')),
        el('p', { class: 'ayuda' }, 'Al aprobar: cuenta en el control de costes como facturado y sustituye a lo pedido y recibido de esas líneas (no se suma dos veces); el precio pasa a la lista de precios y, si es un envío, el envío pasa a costar lo facturado.')]
        : [el('p', { class: 'ayuda' }, `${et}${d.aprobado_por_nombre ? ` por ${d.aprobado_por_nombre}` : ''}${d.aprobado_en ? ` el ${fch(d.aprobado_en)}` : ''}${d.decision === 'aceptada' ? ' · aceptado con diferencia' : ''}${d.decision_nota ? ` · «${d.decision_nota}»` : ''}`),
          d.estado !== 'exportado' ? el('button', { type: 'button', class: 'ghost', onclick: async () => { if (await otra('POST', `/api/costes-docs/${d.id}/reabrir`, {}, 'Reabierto')) recargar(); } }, 'Reabrir') : null]) : null;

    caja.replaceChildren(
      el('div', { class: 'cab-panel' }, el('h2', {}, `${d.codigo} · ${d.tipos[d.tipo]}${d.numero ? ` ${d.numero}` : ''}`), el('span', { class: `dc-est ${ec}` }, et),
        d.archivo_ruta ? el('a', { class: 'boton ghost mini', href: `${urlA}?descargar=1` }, 'Descargar') : null),
      el('div', { class: `dc-cuerpo${leer('dc-ancho') === '1' ? ' ancho' : ''}` }, el('div', { class: 'dc-visor' }, visor), el('div', { class: 'dc-datos' }, ia, el('h3', {}, 'Cuadre pedido ↔ recibido ↔ documento'), el('div', { class: 'tabla-scroll' }, tabla), acciones)));
  }

  const leer = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
  const guardar = (k, v) => { try { localStorage.setItem(k, v); } catch { /* sin almacenamiento */ } };

  // Visor del original con zoom: botones − / + / ajustar, Ctrl + rueda, doble clic (amplía ahí), arrastrar para moverse,
  // girar, páginas del PDF (el servidor las dibuja a buena resolución), visor más ancho y pantalla completa.
  function visorDoc(d, urlA) {
    const esImg = String(d.archivo_tipo).startsWith('image/');
    let pag = 1; let total = 1; let zoom = Number(leer('dc-zoom')) || 1; let giro = 0;
    const img = el('img', { class: 'dc-vimg', alt: d.archivo_nombre || 'Documento', draggable: 'false' });
    const area = el('div', { class: 'dc-varea', tabindex: '0', title: 'Doble clic: ampliar ahí · arrastra para moverte · Ctrl + rueda: zoom' }, img);
    const pct = el('span', { class: 'dc-vpct' });
    const npag = el('span', { class: 'dc-vpag' });
    const caja = el('div', { class: 'dc-vis' });
    const aplicar = (cx, cy) => {
      // mantiene el punto (cx, cy) del área en su sitio al cambiar el zoom
      const ant = img.offsetWidth || 1;
      const fx = (area.scrollLeft + (cx ?? area.clientWidth / 2)) / ant; const fy = (area.scrollTop + (cy ?? area.clientHeight / 2)) / (img.offsetHeight || 1);
      img.style.width = `${zoom * 100}%`; img.style.transform = giro ? `rotate(${giro}deg)` : '';
      pct.textContent = `${Math.round(zoom * 100)} %`;
      area.scrollLeft = fx * img.offsetWidth - (cx ?? area.clientWidth / 2); area.scrollTop = fy * img.offsetHeight - (cy ?? area.clientHeight / 2);
      guardar('dc-zoom', String(zoom));
    };
    const zoomA = (z, cx, cy) => { zoom = Math.min(6, Math.max(0.5, Math.round(z * 100) / 100)); aplicar(cx, cy); };
    const cargarPag = () => { img.src = esImg ? urlA : `/api/costes-docs/${d.id}/pagina/${pag}`; npag.textContent = `${pag} / ${total}`; };
    const b = (txt, title, fn) => el('button', { type: 'button', class: 'ghost mini', title, onclick: fn }, txt);
    const barra = el('div', { class: 'dc-vbarra' },
      b('−', 'Alejar', () => zoomA(zoom / 1.25)), pct, b('+', 'Acercar', () => zoomA(zoom * 1.25)), b('Ajustar', 'Que se vea entero de ancho', () => zoomA(1)),
      b('⟲', 'Girar', () => { giro = (giro + 270) % 360; aplicar(); }),
      esImg ? null : [b('◀', 'Página anterior', () => { if (pag > 1) { pag--; cargarPag(); } }), npag, b('▶', 'Página siguiente', () => { if (pag < total) { pag++; cargarPag(); } })],
      el('span', { class: 'dc-vesp' }),
      b('↔', 'Visor más ancho / más estrecho', () => { const c = caja.closest('.dc-cuerpo'); c?.classList.toggle('ancho'); guardar('dc-ancho', c?.classList.contains('ancho') ? '1' : '0'); }),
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
  function elegirDestino(d, l, otra, recargar) {
    const tipo = el('select', {}, Object.entries(d.tipos_coste).map(([k, t]) => el('option', { value: k, selected: k === (l?.imputaciones[0]?.tipo_coste || (/alquil|plataforma|gr[uú]a/i.test(l?.concepto || '') ? 'maquinaria' : 'material')) }, t)));
    const lista = el('ul', { class: 'dc-dest', role: 'listbox' });
    const buscar = el('input', { type: 'text', role: 'combobox', 'aria-expanded': 'true', autocomplete: 'off', placeholder: 'Escribe: P-2026-0061, nombre del proyecto, partida, OT 61.02, tarea…' });
    const actual = l?.imputaciones[0];
    const dlg = el('dialog', { class: 'dlg dc-dlg' },
      el('h3', {}, l ? `¿A dónde va «${l.concepto}»?` : '¿A dónde van las líneas que faltan?'),
      el('label', {}, 'Tipo de coste ', tipo),
      el('div', { class: 'dc-combo' }, buscar, lista),
      actual ? el('p', { class: 'ayuda' }, `Ahora: ${[actual.proyecto, actual.partida, actual.ot ? `OT ${actual.ot}` : null, actual.tarea].filter(Boolean).join(' · ')}`) : null,
      el('div', { class: 'acciones' },
        el('button', { type: 'button', class: 'ghost', onclick: async () => { const r = l ? await otra('PUT', `/api/costes-docs/lineas/${l.id}`, { general: true }) : await otra('POST', `/api/costes-docs/${d.id}/imputar-todo`, { general: true }); if (r) { dlg.close(); recargar(); } } }, 'General (no es de un proyecto)'),
        el('button', { type: 'button', class: 'ghost', onclick: () => dlg.close() }, 'Cancelar')));
    const ir = async (x) => {
      const imputacion = { tipo_coste: tipo.value, proyecto_id: x.proyecto_id, partida_id: x.partida_id, orden_id: x.orden_id, tarea_id: x.tarea_id };
      const r = l ? await otra('PUT', `/api/costes-docs/lineas/${l.id}`, { imputacion }) : await otra('POST', `/api/costes-docs/${d.id}/imputar-todo`, { imputacion });
      if (r) { dlg.close(); recargar(); }
    };
    let xs = []; let sel = 0; let t;
    const NIVEL = { proyecto: 'Proyecto', partida: 'Partida', ot: 'OT', tarea: 'Tarea' };
    const marcar = () => [...lista.children].forEach((li, i) => { li.classList.toggle('sel', i === sel); li.setAttribute('aria-selected', i === sel); if (i === sel) li.scrollIntoView({ block: 'nearest' }); });
    const cargar = async () => {
      try { xs = await api('GET', `/api/costes-docs/destinos?q=${encodeURIComponent(buscar.value)}`); } catch (e) { toast(e.message, true); xs = []; }
      sel = 0;
      lista.replaceChildren(...(xs.length ? xs.map((x, i) => el('li', { role: 'option', class: `dc-n-${x.nivel}`, onmousedown: (ev) => { ev.preventDefault(); ir(x); }, onmousemove: () => { if (sel !== i) { sel = i; marcar(); } } },
        el('small', {}, NIVEL[x.nivel]), el('span', {}, x.texto))) : [el('li', { class: 'ayuda' }, buscar.value ? 'Nada con eso (solo proyectos activos).' : 'No hay proyectos activos.')]));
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

  // a qué artículo de la lista de materiales corresponde la línea: uno que ya existe (nunca se duplica), crearlo o «no es un artículo»
  function elegirArticulo(l, otra, recargar) {
    const lista = el('ul', { class: 'dc-dest', role: 'listbox' });
    const buscar = el('input', { type: 'text', role: 'combobox', autocomplete: 'off', value: l.concepto.replace(/\b(ud|uds|und)\b\.?/gi, '').slice(0, 60) });
    const dlg = el('dialog', { class: 'dlg dc-dlg' },
      el('h3', {}, `¿Qué artículo es «${l.concepto}»?`),
      el('p', { class: 'ayuda' }, 'Elige el de la lista de materiales de Planéalo. Se recuerda cómo lo llama este proveedor para la próxima vez.'),
      el('div', { class: 'dc-combo' }, buscar, lista),
      el('div', { class: 'acciones' },
        el('button', { type: 'button', class: 'ghost', onclick: async () => {
          const n = prompt('Nombre del artículo nuevo (como debe salir en la lista de materiales):', buscar.value); if (!n) return;
          const r = await otra('PUT', `/api/costes-docs/lineas/${l.id}`, { crear_articulo: n, unidad: l.unidad });
          if (r) { const ya = r.lineas.find((x) => x.id === l.id); toast(ya?.catalogo_por === 'mano' ? `Ya existía: se usa «${ya.articulo}»` : 'Añadido a la lista de materiales'); dlg.close(); recargar(); }
        } }, '＋ Crear artículo nuevo'),
        el('button', { type: 'button', class: 'ghost', onclick: async () => { if (await otra('PUT', `/api/costes-docs/lineas/${l.id}`, { no_articulo: true })) { dlg.close(); recargar(); } } }, 'No es un artículo (servicio, gastos…)'),
        el('button', { type: 'button', class: 'ghost', onclick: () => dlg.close() }, 'Cancelar')));
    let xs = []; let sel = 0; let t;
    const marcar = () => [...lista.children].forEach((li, i) => { li.classList.toggle('sel', i === sel); if (i === sel) li.scrollIntoView({ block: 'nearest' }); });
    const ir = async (x) => { if (await otra('PUT', `/api/costes-docs/lineas/${l.id}`, { catalogo_id: x.id })) { dlg.close(); recargar(); } };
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
