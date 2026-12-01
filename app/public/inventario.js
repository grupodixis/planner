/* Planéalo · 📦 Inventario (Compras › Inventario).
   · Stock: por artículo, lote y ubicación; lo reservado para un proyecto; mínimos (ferretería y consumibles); contar.
   · Lotes: lo recibido entra solo en «Recepción»; aquí se completa (colada, certificado 3.1), se ubica y se etiqueta.
   · Movimientos: entradas, traspasos, consumos en tareas, retales y ajustes.
   · Ubicaciones: taller, patio, zonas y estanterías, furgonetas y obras, con su etiqueta. */
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (['checked', 'disabled', 'hidden', 'selected', 'multiple'].includes(k)) n[k] = !!v;
      else if (k === 'value') n.value = v ?? '';
      else if (v != null && v !== false) n.setAttribute(k, v === true ? '' : v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };
  const api = (...a) => window.s360.api(...a);
  const meter = (n, ...hijos) => n.append(...hijos.flat(Infinity).filter((h) => h != null && h !== false));
  const aviso = (m) => window.s360.aviso(m);
  const hacer = async (fn, ok) => { try { const r = await fn(); if (ok) aviso(ok); return r ?? true; } catch (e) { aviso(e.message); return null; } };
  const num = (v) => String(Math.round((Number(v) || 0) * 1000) / 1000).replace('.', ',');
  const fecha = (f) => new Date(f).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: '2-digit' });
  const fechaHora = (f) => new Date(f).toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const q0 = new URLSearchParams(location.search);
  const E = { vista: q0.get('vista') || 'stock', q: '', ub: '', vistaLotes: 'por_completar', sel: new Set(), selUb: new Set(), selPz: new Set(), soloMin: false, proy: q0.get('proyecto') || '' };
  const PEND = { colada: 'falta colada', certificado: 'falta certificado 3.1', etiqueta: 'sin etiqueta', ubicar: 'en Recepción', recoger: 'en una obra terminada: recógelo' };
  const TIPO_MOV = { entrada: '⬇ Entrada', traspaso: '↔ Traspaso', consumo: '✂ Consumo', ajuste: '± Ajuste', retal: '♻ Retal', devolucion: '↩ Devolución', reparto: '✂ Separado' };
  let puede = false; let puedeRes = false;
  let ubicaciones = [];
  let formatos = {};
  const panel = () => $('#panel-inv');

  /* ---------- etiquetas ---------- */
  function barraEtiquetas(tipo) {
    const sel = tipo === 'lotes' ? E.sel : tipo === 'piezas' ? E.selPz : E.selUb;
    const fmt = el('select', { 'aria-label': 'Formato de la etiqueta' }, Object.entries(formatos).map(([k, t]) => {
      let guardado = '62x40'; try { guardado = localStorage.getItem('inv-formato') || guardado; } catch { /* */ }
      return el('option', { value: k, selected: k === guardado }, t);
    }));
    const copias = el('input', { type: 'number', min: 1, max: 20, value: 1, class: 'inv-copias', 'aria-label': 'Copias de cada una' });
    return el('div', { class: 'ctb-barra inv-etq' },
      el('span', { class: 'ayuda' }, sel.size ? `${sel.size} marcada${sel.size > 1 ? 's' : ''}` : 'Marca las que quieras imprimir'),
      fmt, el('label', { class: 'ayuda' }, 'copias ', copias),
      el('button', { type: 'button', class: 'primario', disabled: !sel.size, onclick: () => {
        try { localStorage.setItem('inv-formato', fmt.value); } catch { /* */ }
        window.open(`/api/inventario/etiquetas.pdf?${tipo}=${[...sel].join(',')}&formato=${fmt.value}&copias=${copias.value}`, '_blank');
        if (tipo === 'lotes') setTimeout(pintar, 1500);
      } }, '🖨 Imprimir etiquetas'));
  }

  // reservar para una OT (todo o una parte, que se separa con su código) y liberar
  function cajaReservar(l, recargar) {
    const total = l.stock.reduce((a, x) => a + x.cantidad, 0);
    const lista = el('datalist', { id: `ots-${l.id}` });
    let ots = [];
    const ot = el('input', { list: `ots-${l.id}`, placeholder: 'OT (código, proyecto…)', class: 'inv-ot', oninput: async () => {
      try { ots = await api('GET', `/api/inventario/ots?q=${encodeURIComponent(ot.value.replace(/ · .*$/, ''))}`); lista.replaceChildren(...ots.map((o) => el('option', { value: `${o.codigo} · ${o.titulo}${o.proyecto ? ` · ${o.proyecto}` : ''}` }))); } catch { /* */ }
    } });
    const cant = el('input', { type: 'number', step: 'any', min: 0, value: total, class: 'inv-copias', 'aria-label': 'Cantidad' });
    return el('div', { class: 'ctb-barra inv-reservar' }, el('b', {}, '📌 Reservar para '), ot, lista, cant, el('span', { class: 'ayuda' }, l.unidad || ''),
      el('button', { type: 'button', onclick: async () => {
        const o = ots.find((x) => ot.value.startsWith(`${x.codigo} ·`)) || ots.find((x) => x.codigo === ot.value.trim());
        if (!o) return aviso('Elige la OT de la lista');
        const r = await hacer(() => api('POST', `/api/inventario/lotes/${l.id}/reservar`, { orden_id: o.id, cantidad: cant.value }));
        if (!r) return;
        aviso(r.partido ? `Separado ${r.codigo} para la OT ${r.ot}: imprímele la etiqueta` : `Reservado para la OT ${r.ot}`);
        if (r.partido) window.open(`/api/inventario/etiquetas.pdf?lotes=${r.lote_id}&formato=${localStorage.getItem('inv-formato') || '62x40'}`, '_blank');
        recargar();
      } }, 'Reservar'),
      l.proyecto ? el('button', { type: 'button', class: 'ghost', title: 'Deja de estar reservado: queda libre en el almacén', onclick: async () => { if (await hacer(() => api('POST', `/api/inventario/lotes/${l.id}/liberar`), 'Liberado')) recargar(); } }, '↩ Liberar') : null);
  }

  /* ---------- ficha de un lote ---------- */
  async function fichaLote(id) {
    const l = await hacer(() => api('GET', `/api/inventario/lotes/${id}`));
    if (!l) return;
    const d = el('dialog', { class: 'dlg-pregunta inv-ficha' });
    const cerrar = () => { d.close(); d.remove(); pintar(); };
    const recargar = async () => { d.close(); d.remove(); await fichaLote(id); };
    const colada = el('input', { value: l.colada || '', placeholder: 'Nº de colada', disabled: !puede, onchange: () => hacer(() => api('PUT', `/api/inventario/lotes/${id}`, { colada: colada.value }), 'Colada guardada') });
    const albaran = el('input', { value: l.albaran || '', placeholder: 'Nº de albarán', disabled: !puede, onchange: () => hacer(() => api('PUT', `/api/inventario/lotes/${id}`, { albaran: albaran.value }), 'Albarán guardado') });
    const subirCert = el('input', { type: 'file', accept: 'application/pdf,image/*', hidden: true, onchange: async () => {
      const ids = [];
      for (const f of subirCert.files) { const x = await hacer(() => window.s360.subirArchivo(f)); if (x) ids.push(x); }
      if (ids.length && await hacer(() => api('PUT', `/api/inventario/lotes/${id}`, { certificado: ids }), 'Certificado guardado')) recargar();
    } });
    const destino = el('select', { 'aria-label': 'Mover a' }, el('option', { value: '' }, 'Mover a…'),
      ubicaciones.filter((u) => !u.cerrada).map((u) => el('option', { value: u.id }, `${u.padre ? `${u.padre} · ` : ''}${u.nombre}`)));
    meter(d, 
      el('div', { class: 'inv-ficha-cab' }, el('h2', {}, `${l.codigo} · ${l.articulo || l.descripcion}`), el('button', { type: 'button', class: 'ghost', onclick: cerrar }, '✕')),
      el('p', { class: 'ayuda' }, [l.categoria_icono, l.categoria_nombre].filter(Boolean).join(' '),
        l.proveedor ? ` · ${l.proveedor}` : '', l.pedido ? ` · pedido ${l.pedido}` : '', ` · entró el ${fecha(l.creado)}`,
        l.proyecto ? ` · ${l.reservado_ot ? `📌 reservado para la OT ${l.reservado_ot} · ` : 'previsto para '}${l.proyecto} ${l.proyecto_nombre || ''}${l.partida && !l.reservado_ot ? ` (${l.partida})` : ''}` : '',
        l.doc_codigo ? [' · ', el('a', { href: `/compras.html?vista=costes&doc=${l.doc_id}`, target: '_blank' }, `🧾 ${l.doc_tipo === 'factura' ? 'factura' : 'albarán'} ${l.doc_numero || l.doc_codigo}`)] : '',
        l.padre_codigo ? ` · retal de ${l.padre_codigo}` : ''),
      l.pendiente.length ? el('p', { class: 'inv-pend' }, '⚠ ', l.pendiente.map((p) => PEND[p]).join(' · ')) : el('p', { class: 'inv-ok' }, '✔ Completo'),
      el('div', { class: 'inv-campos' },
        el('label', {}, l.pide_colada ? 'Colada (EN 1090)' : 'Colada / lote del fabricante', colada),
        el('label', {}, 'Albarán', albaran),
        el('div', { class: 'inv-cert' }, el('span', {}, 'Certificado 3.1'),
          l.certificados.length ? window.s360.adjuntos(l.certificados) : el('span', { class: l.pide_colada && !l.certificado_no ? 'inv-falta' : 'ayuda' }, l.certificado_no ? 'no tiene' : 'falta'),
          puede ? el('button', { type: 'button', class: 'ghost mini', onclick: () => subirCert.click() }, '⬆ Subir') : null,
          puede && !l.certificados.length ? el('label', { class: 'ayuda' }, el('input', { type: 'checkbox', checked: l.certificado_no,
            onchange: (ev) => hacer(() => api('PUT', `/api/inventario/lotes/${id}`, { certificado_no: ev.target.checked })).then(recargar) }), ' no lleva') : null, subirCert)),
      el('h3', {}, `Dónde está · ${num(l.total)} ${l.unidad || ''}`),
      l.stock.length ? el('ul', { class: 'inv-donde' }, l.stock.map((s) => el('li', {}, el('b', {}, `${num(s.cantidad)} ${l.unidad || ''}`), ` en ${s.nombre}`,
        s.recepcion ? el('span', { class: 'inv-pend' }, ' (sin ubicar)') : null, s.cerrada ? el('span', { class: 'inv-pend' }, ' (obra terminada: recógelo)') : null))) : el('p', { class: 'ayuda' }, 'Ya no queda nada (consumido).'),
      puede && l.stock.length ? el('div', { class: 'ctb-barra' }, destino,
        el('button', { type: 'button', onclick: async () => {
          if (!destino.value) return aviso('Elige a dónde');
          const desde = l.stock.length > 1 ? l.stock[0].ubicacion_id : undefined;
          if (await hacer(() => api('POST', `/api/inventario/lotes/${id}/mover`, { hacia_id: Number(destino.value), desde_id: desde }), 'Movido')) recargar();
        } }, '↔ Mover'),
        el('button', { type: 'button', class: 'ghost', onclick: () => window.open(`/api/inventario/etiquetas.pdf?lotes=${id}&formato=${localStorage.getItem('inv-formato') || '62x40'}`, '_blank') }, '🖨 Etiqueta')) : null,
      puedeRes && l.stock.length ? cajaReservar(l, recargar) : null,
      l.retales.some((r) => r.origen !== 'division') ? el('p', { class: 'ayuda' }, 'Retales: ', l.retales.filter((r) => r.origen !== 'division').map((r) => `${r.codigo} (${num(r.largo)} m)`).join(', ')) : null,
      l.retales.some((r) => r.origen === 'division') ? el('p', { class: 'ayuda' }, 'Partes separadas: ', l.retales.filter((r) => r.origen === 'division').map((r) => r.codigo).join(', ')) : null,
      el('h3', {}, 'Historial'),
      el('table', { class: 'inv-tabla' }, l.movimientos.map((m) => el('tr', {},
        el('td', {}, fechaHora(m.creado)), el('td', {}, TIPO_MOV[m.tipo] || m.tipo), el('td', {}, `${num(m.cantidad)} ${m.unidad || ''}`),
        el('td', {}, m.tipo === 'consumo' ? `→ ${m.tarea_codigo || m.ot || ''} ${m.tarea || ''}` : [m.desde, m.hacia].filter(Boolean).join(' → ')),
        el('td', { class: 'ayuda' }, [m.usuario, m.nota].filter(Boolean).join(' · '))))));
    d.addEventListener('cancel', (ev) => { ev.preventDefault(); cerrar(); });
    document.body.append(d); d.showModal();
  }

  /* ---------- entrada a mano ---------- */
  function dlgEntrada() {
    const d = el('dialog', { class: 'dlg-pregunta inv-entrada' });
    const cerrar = () => { d.close(); d.remove(); };
    let art = null;
    const buscar = el('input', { placeholder: '🔎 Artículo de la lista (o escríbelo)', autocomplete: 'off' });
    const sug = el('ul', { class: 'inv-sug' });
    const cant = el('input', { type: 'number', step: 'any', min: 0, placeholder: 'Cantidad' });
    const unidad = window.s360.selUnidad('ud');
    const ub = el('select', {}, ubicaciones.filter((u) => !u.cerrada).map((u) => el('option', { value: u.id, selected: u.recepcion }, `${u.padre ? `${u.padre} · ` : ''}${u.nombre}`)));
    const conLote = el('input', { type: 'checkbox', checked: true });
    const colada = el('input', { placeholder: 'Colada (si la tiene)' });
    const precio = el('input', { type: 'number', step: 'any', min: 0, placeholder: 'si no, el de la lista' });
    const albaran = el('input', { placeholder: 'Albarán (opcional)' });
    let t;
    buscar.addEventListener('input', () => {
      art = null; clearTimeout(t);
      t = setTimeout(async () => {
        if (buscar.value.trim().length < 2) return sug.replaceChildren();
        const r = await hacer(() => api('GET', `/api/catalogo-llevar?q=${encodeURIComponent(buscar.value)}&limite=12`)) || [];
        sug.replaceChildren(...r.map((a) => el('li', {}, el('button', { type: 'button', onclick: () => {
          art = a; buscar.value = a.nombre; unidad.poner(a.unidad || 'ud'); sug.replaceChildren();
        } }, a.nombre, el('small', {}, ` ${a.familia || ''} · ${a.unidad || ''}`)))));
      }, 250);
    });
    meter(d, el('h2', {}, '＋ Entrada al inventario'),
      el('p', { class: 'ayuda' }, 'Para el inventario inicial y lo que llega sin pedido. Lo de los pedidos entra solo al recibirlo.'),
      buscar, sug,
      el('div', { class: 'inv-campos' }, el('label', {}, 'Cantidad', cant), el('label', {}, 'Unidad', unidad), el('label', {}, 'Dónde', ub)),
      el('label', { class: 'inv-chk' }, conLote, ' Con lote y etiqueta (materia prima; la ferretería puede ir sin lote, solo cantidad)'),
      el('div', { class: 'inv-campos' }, el('label', {}, 'Colada', colada), el('label', {}, 'Albarán', albaran), el('label', {}, '€ por unidad', precio)),
      el('div', { class: 'acciones' },
        el('button', { type: 'button', class: 'ghost', onclick: cerrar }, 'Cancelar'),
        el('button', { type: 'button', class: 'primario', onclick: async () => {
          const r = await hacer(() => api('POST', '/api/inventario/entrada', {
            catalogo_id: art?.id, descripcion: buscar.value, cantidad: cant.value, unidad: unidad.value, ubicacion_id: Number(ub.value),
            con_lote: conLote.checked, colada: colada.value, albaran: albaran.value, precio: precio.value,
          }), 'Entrada guardada');
          if (!r) return;
          cerrar(); await pintar();
          if (r.lote_id) fichaLote(r.lote_id);
        } }, 'Guardar')));
    d.addEventListener('cancel', (ev) => { ev.preventDefault(); cerrar(); });
    document.body.append(d); d.showModal(); buscar.focus();
  }

  /* ---------- contar (ajuste) y mínimo ---------- */
  async function contar(f) {
    const real = window.prompt(`¿Cuánto hay de verdad de «${f.articulo || f.descripcion}»${f.lote ? ` (${f.lote})` : ''} en ${f.ubicacion}? (ahora pone ${num(f.cantidad)} ${f.unidad || ''})`, num(f.cantidad));
    if (real == null) return;
    if (await hacer(() => api('POST', '/api/inventario/ajuste', { ubicacion_id: f.ubicacion_id, lote_id: f.lote_id, catalogo_id: f.catalogo_id, cantidad_real: real.replace(',', '.') }), 'Ajustado')) pintar();
  }
  async function minimo(f) {
    const v = window.prompt(`Mínimo de «${f.articulo}» (${f.cat_unidad || f.unidad || ''}). Vacío = sin mínimo.`, f.minimo ?? '');
    if (v == null) return;
    if (await hacer(() => api('PUT', '/api/inventario/minimo', { catalogo_id: f.catalogo_id, minimo: v.replace(',', '.') }), 'Mínimo guardado')) pintar();
  }

  /* ---------- pestañas ---------- */
  /* 💶 Valoración: qué vale lo que hay. El precio de cada cosa sale de su lote (lo que costó), del precio medio de
     las entradas de ese artículo o, en último caso, de la lista; siempre se dice de dónde, para saber de qué fiarse. */
  async function vistaValoracion(cuerpo) {
    const d = await api('GET', `/api/inventario/valoracion?q=${encodeURIComponent(E.q)}${E.ub ? `&ubicacion_id=${E.ub}` : ''}`);
    const eur = (n) => `${Number(n || 0).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
    const n3 = (n) => Number(n || 0).toLocaleString('es-ES', { maximumFractionDigits: 3 });
    const dePrecio = (f) => (f.sin_precio ? el('span', { class: 'inv-sinp' }, `sin precio: ${n3(f.sin_precio)} ${f.unidad || ''}`)
      : !f.de_donde ? el('span', { class: 'ayuda' }, 'de su lote')
        : f.cantidad_con_lote ? el('span', { class: 'ayuda' }, `de lote y ${f.de_donde}`) : el('span', { class: 'ayuda' }, f.de_donde));
    cuerpo.replaceChildren(
      el('div', { class: 'inv-val-cab' },
        el('div', {}, el('b', {}, eur(d.total)), el('div', { class: 'ayuda' }, 'valor del almacén')),
        el('div', {}, el('b', {}, eur(d.total_con_lote)), el('div', { class: 'ayuda' }, 'de lotes con su precio de compra')),
        el('div', {}, el('b', {}, String(d.articulos)), el('div', { class: 'ayuda' }, 'artículos con existencias')),
        d.sin_precio ? el('div', {}, el('b', { class: 'inv-sinp' }, String(d.sin_precio)), el('div', { class: 'ayuda' }, 'sin precio: no suman')) : null),
      el('p', { class: 'ayuda' }, 'El precio sale, por este orden: el de su ',
        el('b', {}, 'lote'), ' (lo que costó de verdad), el ', el('b', {}, 'precio medio ponderado'),
        ` de las entradas de ese artículo (${d.meses_pmp} meses) y, si no hay compras, la lista de precios. `,
        'Lo que no tiene precio no suma: sale marcado para que se le ponga. Es el mismo precio con el que el material de almacén entra en el coste de los proyectos.'),
      el('div', { class: 'tabla-scroll' }, el('table', { class: 'tabla inv-val' },
        el('thead', {}, el('tr', {}, el('th', {}, 'Artículo'), el('th', { class: 'num' }, 'Existencias'), el('th', { class: 'num' }, 'Precio medio'),
          el('th', { class: 'num' }, 'Valor'), el('th', {}, 'De dónde sale el precio'), el('th', { class: 'num' }, 'Lotes'))),
        el('tbody', {}, d.filas.length ? d.filas.map((f) => el('tr', { class: f.sin_precio ? 'inv-fila-sinp' : '' },
          el('td', {}, f.categoria_icono ? `${f.categoria_icono} ` : '', el('b', {}, f.descripcion)),
          el('td', { class: 'num' }, `${n3(f.cantidad)} ${f.unidad || ''}`),
          el('td', { class: 'num' }, f.precio_medio ? eur(f.precio_medio) : '—'),
          el('td', { class: 'num' }, el('b', {}, eur(f.valor))),
          el('td', {}, dePrecio(f)),
          el('td', { class: 'num' }, f.lotes || '—')))
          : el('tr', {}, el('td', { colspan: 6 }, 'No hay existencias con este filtro.'))))));
  }

  async function vistaStock(cuerpo) {
    const d = await api('GET', `/api/inventario/stock?q=${encodeURIComponent(E.q)}${E.ub ? `&ubicacion_id=${E.ub}` : ''}`);
    ubicaciones = d.ubicaciones;
    // por artículo
    const arts = new Map();
    for (const f of d.filas) {
      const k = f.catalogo_id ? `c${f.catalogo_id}|${f.unidad}` : `d${f.descripcion}|${f.unidad}`;
      if (!arts.has(k)) arts.set(k, { ...f, filas: [], total: 0, reservado: 0 });
      const a = arts.get(k); a.filas.push(f); a.total += f.cantidad; if (f.reservado_proyecto) a.reservado += f.cantidad;
    }
    for (const v of d.vacios) arts.set(`c${v.catalogo_id}|v`, { ...v, filas: [], total: 0, reservado: 0 });
    let lista = [...arts.values()];
    for (const a of lista) a.bajo = a.minimo != null && a.total - a.reservado < a.minimo;
    if (E.soloMin) lista = lista.filter((a) => a.bajo);
    const nBajo = [...arts.values()].filter((a) => a.bajo).length;
    const filtroUb = el('select', { 'aria-label': 'Ubicación', onchange: (ev) => { E.ub = ev.target.value; pintar(); } }, el('option', { value: '' }, 'Todas las ubicaciones'),
      ubicaciones.map((u) => el('option', { value: u.id, selected: String(u.id) === String(E.ub) }, `${u.padre ? `${u.padre} · ` : ''}${u.nombre}`)));
    let cat = null;
    const filas = [];
    for (const a of lista) {
      if (a.categoria !== cat) { cat = a.categoria; filas.push(el('tr', { class: 'inv-grupo' }, el('td', { colspan: 6 }, `${a.categoria_icono || '📦'} ${a.categoria || 'Sin categoría'}`))); }
      const det = a.filas.map((f) => el('div', { class: 'inv-sub' },
        f.lote ? el('button', { type: 'button', class: 'inv-lote', onclick: () => fichaLote(f.lote_id) }, f.lote) : el('span', { class: 'ayuda' }, 'sin lote'),
        f.largo ? el('small', {}, ` retal ${num(f.largo)} m`) : null,
        f.colada ? el('small', {}, ` col. ${f.colada}`) : null,
        ` · ${num(f.cantidad)} ${f.unidad || ''} en `, el('b', {}, f.ubicacion_padre ? `${f.ubicacion_padre} · ${f.ubicacion}` : f.ubicacion),
        f.recepcion ? el('span', { class: 'inv-pend' }, ' (sin ubicar)') : null,
        f.cerrada ? el('span', { class: 'inv-pend' }, ' (obra terminada: recógelo)') : null,
        f.reservado_proyecto ? el('span', { class: 'inv-res' }, ` · ${f.reservado_ot ? `para OT ${f.reservado_ot} · ` : 'previsto para '}${f.reservado_proyecto}`) : null,
        puede ? el('button', { type: 'button', class: 'ghost mini', title: 'Contar: poner lo que hay de verdad', onclick: () => contar(f) }, '✎ contar') : null));
      filas.push(el('tr', {},
        el('td', {}, el('b', {}, a.articulo || a.descripcion)),
        el('td', { class: 'num' }, a.filas.length ? `${num(a.total)} ${a.unidad || a.cat_unidad || ''}` : '0'),
        el('td', { class: 'num' }, a.reservado ? num(a.reservado) : '—'),
        el('td', { class: `num${a.bajo ? ' inv-bajo' : ''}` }, a.minimo != null ? `${a.bajo ? '⚠ ' : ''}${num(a.minimo)}` : '', puede && a.catalogo_id ? el('button', { type: 'button', class: 'ghost mini', onclick: () => minimo(a) }, a.minimo != null ? '✎' : 'poner') : null),
        el('td', {}, det)));
    }
    cuerpo.replaceChildren(
      el('div', { class: 'ctb-barra' },
        el('input', { type: 'search', placeholder: '🔎 Artículo, lote, colada, ubicación, proyecto…', value: E.q, onchange: (ev) => { E.q = ev.target.value; pintar(); } }),
        filtroUb,
        el('label', { class: 'ayuda' }, el('input', { type: 'checkbox', checked: E.soloMin, onchange: (ev) => { E.soloMin = ev.target.checked; pintar(); } }), ` Solo bajo mínimo${nBajo ? ` (${nBajo})` : ''}`),
        el('span', { class: 'esp' }),
        puede ? el('button', { type: 'button', class: 'primario', onclick: dlgEntrada }, '＋ Entrada') : null),
      lista.length ? el('div', { class: 'ctb-tabla-caja' }, el('table', { class: 'inv-tabla' },
        el('thead', {}, el('tr', {}, ['Artículo', 'Hay', 'Reservado', 'Mínimo', 'Lotes y ubicaciones'].map((t) => el('th', {}, t)))), el('tbody', {}, filas)))
        : el('p', { class: 'vacio-grande' }, E.q || E.ub || E.soloMin ? 'Nada con ese filtro.' : 'Todavía no hay nada en el inventario. Lo que se reciba de los pedidos entra solo; lo que ya tenéis, con «＋ Entrada».'),
      el('p', { class: 'ayuda' }, 'Reservado: material recibido para un proyecto. El mínimo se compara con lo libre.'));
  }

  async function vistaLotes(cuerpo) {
    const d = await api('GET', `/api/inventario/lotes?vista=${E.vistaLotes}&q=${encodeURIComponent(E.q)}`);
    const todos = d.lotes;
    const chk = (l) => el('input', { type: 'checkbox', checked: E.sel.has(l.id), 'aria-label': `Marcar ${l.codigo}`, onchange: (ev) => { if (ev.target.checked) E.sel.add(l.id); else E.sel.delete(l.id); pintar(); } });
    cuerpo.replaceChildren(
      el('div', { class: 'ctb-barra' },
        ['por_completar', 'con_stock', 'todos'].map((k) => el('button', { type: 'button', class: E.vistaLotes === k ? 'primario' : 'ghost', onclick: () => { E.vistaLotes = k; pintar(); } },
          { por_completar: '⚠ Por completar', con_stock: 'Con existencias', todos: 'Todos' }[k])),
        el('input', { type: 'search', placeholder: '🔎 Lote, artículo, colada, proveedor, proyecto, albarán…', value: E.q, onchange: (ev) => { E.q = ev.target.value; pintar(); } }),
        el('span', { class: 'esp' }),
        todos.length ? el('button', { type: 'button', class: 'ghost', onclick: () => { todos.forEach((l) => E.sel.add(l.id)); pintar(); } }, 'Marcar todos') : null),
      barraEtiquetas('lotes'),
      todos.length ? el('div', { class: 'ctb-tabla-caja' }, el('table', { class: 'inv-tabla' },
        el('thead', {}, el('tr', {}, ['', 'Lote', 'Artículo', 'Colada · cert.', 'Proveedor · albarán', 'Dónde', 'Para', 'Falta'].map((t) => el('th', {}, t)))),
        el('tbody', {}, todos.map((l) => el('tr', {},
          el('td', {}, chk(l)),
          el('td', {}, el('button', { type: 'button', class: 'inv-lote', onclick: () => fichaLote(l.id) }, l.codigo), el('br'), el('small', { class: 'ayuda' }, fecha(l.creado))),
          el('td', {}, l.articulo || l.descripcion),
          el('td', {}, l.colada || (l.pide_colada ? el('span', { class: 'inv-falta' }, 'falta') : '—'), ' · ', l.n_cert ? el('span', { class: 'inv-ok' }, '✔ 3.1') : l.certificado_no ? 'no lleva' : l.pide_colada ? el('span', { class: 'inv-falta' }, 'sin cert.') : '—'),
          el('td', {}, [l.proveedor, l.albaran && `alb. ${l.albaran}`].filter(Boolean).join(' · ') || '—'),
          el('td', {}, l.stock.length ? l.stock.map((s) => el('div', {}, `${num(s.cantidad)} ${l.unidad || ''} · ${s.nombre}`, s.recepcion ? el('span', { class: 'inv-pend' }, ' ⚠') : null)) : el('span', { class: 'ayuda' }, 'consumido')),
          el('td', {}, l.proyecto || '—'),
          el('td', {}, l.pendiente.map((p) => el('span', { class: 'chip inv-chip' }, PEND[p]))))))))
        : el('p', { class: 'vacio-grande' }, E.vistaLotes === 'por_completar' ? '✔ Nada por completar.' : 'No hay lotes.'));
  }


  /* ---------- 🔩 Piezas fabricadas y entregas a obra (EN 1090) ---------- */
  const EST_PZ = { pendiente: 'Por empezar', cortada: 'Cortada', soldada: 'Soldada', tratada: 'Tratada', en_obra: 'En obra', montada: 'Montada' };
  const puedePz = () => ['proyectos', 'escandallo', 'planificar'].some((k) => window.s360.tiene(k));
  const puedeEnt = () => ['logistica', 'planificar', 'proyectos'].some((k) => window.s360.tiene(k));
  let proyectosActivos = null;

  async function dlgPiezas(proyecto) {
    const ots = (await hacer(() => api('GET', `/api/ordenes?proyecto_id=${proyecto.id}`)) || []).filter((o) => o.estado !== 'cerrada');
    const d = el('dialog', { class: 'dlg-pregunta inv-entrada' });
    const cerrar = () => { d.close(); d.remove(); };
    const ot = el('select', {}, ots.map((o) => el('option', { value: o.id }, `${o.codigo} · ${o.titulo}`)));
    const plano = el('select', {}, el('option', { value: '' }, '(sin plano)'));
    const marca = el('input', { placeholder: 'Marca del plano (ESC-02)' });
    const nombre = el('input', { placeholder: 'Qué es (Zanca izquierda)' });
    const cant = el('input', { type: 'number', min: 1, max: 200, value: 1 });
    const peso = el('input', { placeholder: 'kg (opcional)' });
    const trat = el('select', {}, [['ninguno', 'Sin tratamiento'], ['galvanizado', 'Galvanizado'], ['pintura', 'Pintura'], ['galv_pintura', 'Galvanizado + pintura']].map(([k, t]) => el('option', { value: k }, t)));
    let planos = [];
    const cargarPlanos = async () => {
      planos = ot.value ? ((await hacer(() => api('GET', `/api/planos?orden_id=${ot.value}`)))?.planos || []).filter((x) => !x.de_proyecto) : [];
      plano.replaceChildren(el('option', { value: '' }, '(sin plano)'), ...planos.map((x) => el('option', { value: x.id }, [x.codigo, x.titulo].filter(Boolean).join(' · '))));
    };
    ot.onchange = cargarPlanos;
    plano.onchange = () => { const x = planos.find((y) => String(y.id) === plano.value); if (x) { marca.value ||= x.codigo || ''; nombre.value ||= x.titulo || ''; } };
    await cargarPlanos();
    meter(d, el('h2', {}, `＋ Piezas de ${proyecto.codigo}`),
      el('p', { class: 'ayuda' }, 'Una etiqueta por unidad: «ESC-02 × 2» crea PZ-…-ESC02-1 y -2.'),
      el('div', { class: 'inv-campos' }, el('label', {}, 'OT', ot), el('label', {}, 'Plano', plano)),
      el('div', { class: 'inv-campos' }, el('label', {}, 'Marca', marca), el('label', {}, 'Nombre', nombre)),
      el('div', { class: 'inv-campos' }, el('label', {}, 'Unidades', cant), el('label', {}, 'Tratamiento', trat), el('label', {}, 'Peso por unidad', peso)),
      el('div', { class: 'acciones' }, el('button', { type: 'button', class: 'ghost', onclick: cerrar }, 'Cancelar'),
        el('button', { type: 'button', class: 'primario', onclick: async () => {
          const r = await hacer(() => api('POST', '/api/piezas', { orden_id: Number(ot.value), plano_id: plano.value || null, marca: marca.value, nombre: nombre.value,
            cantidad: cant.value, tratamiento: trat.value, peso_kg: peso.value }), 'Piezas creadas');
          if (r) { cerrar(); r.ids.forEach((id) => E.selPz.add(id)); pintar(); }
        } }, 'Crear')));
    document.body.append(d); d.showModal(); marca.focus();
  }

  async function fichaPieza(id) {
    const p = await hacer(() => api('GET', `/api/piezas/${id}`));
    if (!p) return;
    const d = el('dialog', { class: 'dlg-pregunta inv-ficha' });
    const cerrar = () => { d.close(); d.remove(); pintar(); };
    meter(d, 
      el('div', { class: 'inv-ficha-cab' }, el('h2', {}, `${p.codigo} · ${p.marca} ${p.nombre}${p.de > 1 ? ` (${p.n}/${p.de})` : ''}`), el('button', { type: 'button', class: 'ghost', onclick: cerrar }, '✕')),
      el('p', { class: 'ayuda' }, `${p.proyecto} · OT ${p.ot || '—'}${p.plano_codigo ? ` · plano ${p.plano_codigo} Rev. ${p.plano_rev || ''}` : ''} · ${EST_PZ[p.estado]}${p.entrega ? ` · ${p.entrega}` : ''}`),
      el('h3', {}, 'Material'),
      p.lotes.length ? el('ul', { class: 'inv-donde' }, p.lotes.map((l) => el('li', {}, `${l.codigo} · ${l.articulo}${l.colada ? ` · colada ${l.colada}` : ' · sin colada'}${l.n_cert ? ' · cert. 3.1 ✔' : ''}`)))
        : el('p', { class: 'inv-pend' }, 'Sin material: se pone al marcarla «Cortada».'),
      p.soldador ? el('p', {}, `Soldó: ${p.soldador}${p.wps ? ` · ${p.wps}` : ''}`) : null,
      p.fotos.length ? window.s360.adjuntos(p.fotos) : null,
      el('h3', {}, 'Historial'),
      el('table', { class: 'inv-tabla' }, p.eventos.map((e) => el('tr', {}, el('td', {}, fechaHora(e.creado)), el('td', {}, e.que), el('td', { class: 'ayuda' }, [e.usuario, e.soldador, e.wps, e.nota].filter(Boolean).join(' · '))))));
    d.addEventListener('cancel', (ev) => { ev.preventDefault(); cerrar(); });
    document.body.append(d); d.showModal();
  }

  async function fichaEntrega(id, proyecto) {
    const e = await hacer(() => api('GET', `/api/entregas-obra/${id}`));
    if (!e) return;
    const d = el('dialog', { class: 'dlg-pregunta inv-ficha' });
    const cerrar = () => { d.close(); d.remove(); pintar(); };
    const recargar = () => { d.close(); d.remove(); fichaEntrega(id, proyecto); };
    const abierto = e.estado === 'preparando' && puedeEnt();
    const todas = abierto ? ((await hacer(() => api('GET', `/api/piezas?proyecto_id=${e.proyecto_id}`)))?.piezas || []).filter((p) => !p.entrega_id && !['en_obra', 'montada'].includes(p.estado)) : [];
    const marcadas = new Set();
    const receptor = el('input', { placeholder: 'Quién lo recibe en obra' });
    const dni = el('input', { placeholder: 'DNI (opcional)' });
    const transporte = el('input', { value: e.transporte || '', placeholder: 'Transporte (furgoneta, camión…)', disabled: !abierto, onchange: (ev) => hacer(() => api('PUT', `/api/entregas-obra/${id}`, { transporte: ev.target.value })) });
    meter(d, 
      el('div', { class: 'inv-ficha-cab' }, el('h2', {}, `🚚 ${e.codigo} · ${e.proyecto}`), el('button', { type: 'button', class: 'ghost', onclick: cerrar }, '✕')),
      el('p', { class: 'ayuda' }, `${[e.obra, e.obra_dir].filter(Boolean).join(' · ')} · ${e.estado === 'entregado' ? `entregado el ${fechaHora(e.entregado_en)} a ${e.receptor}${e.receptor_dni ? ` (${e.receptor_dni})` : ''}` : 'preparando'}`),
      el('div', { class: 'inv-campos' }, el('label', {}, 'Transporte', transporte)),
      el('h3', {}, `Lleva ${e.piezas.length} pieza(s)${e.peso ? ` · ${num(e.peso)} kg` : ''}`),
      e.piezas.length ? el('table', { class: 'inv-tabla' }, e.piezas.map((p) => el('tr', {}, el('td', {}, p.codigo), el('td', {}, `${p.marca} ${p.nombre}`), el('td', {}, EST_PZ[p.estado]),
        el('td', {}, abierto ? el('button', { type: 'button', class: 'ghost mini', onclick: async () => { if (await hacer(() => api('POST', `/api/entregas-obra/${id}/piezas`, { ids: [p.id], quitar: true }))) recargar(); } }, 'Quitar') : null))))
        : el('p', { class: 'ayuda' }, 'Aún no lleva piezas. Añádelas aquí o escaneando sus etiquetas con el móvil.'),
      abierto && todas.length ? [el('h3', {}, 'Añadir piezas'), el('div', { class: 'inv-pz-add' }, todas.map((p) => el('label', {}, el('input', { type: 'checkbox', onchange: (ev) => (ev.target.checked ? marcadas.add(p.id) : marcadas.delete(p.id)) }),
        ` ${p.codigo} · ${p.marca} ${p.nombre} `, el('small', { class: 'ayuda' }, EST_PZ[p.estado])))),
      el('button', { type: 'button', onclick: async () => { if (marcadas.size && await hacer(() => api('POST', `/api/entregas-obra/${id}/piezas`, { ids: [...marcadas] }))) recargar(); } }, '＋ Añadir las marcadas')] : null,
      abierto && e.piezas.length ? [el('h3', {}, 'Entregar'), el('div', { class: 'inv-campos' }, el('label', {}, 'Recibe', receptor), el('label', {}, 'DNI', dni)),
        el('button', { type: 'button', class: 'primario', onclick: async () => { if (await hacer(() => api('POST', `/api/entregas-obra/${id}/entregar`, { receptor: receptor.value, receptor_dni: dni.value }), 'Entregado: las piezas están en obra')) recargar(); } }, '✔ Entregado en obra')] : null,
      el('div', { class: 'acciones' }, el('a', { class: 'boton ghost', href: `/api/entregas-obra/${id}/pdf`, target: '_blank', rel: 'noopener' }, '📄 Albarán en PDF')));
    d.addEventListener('cancel', (ev) => { ev.preventDefault(); cerrar(); });
    document.body.append(d); d.showModal();
  }

  async function vistaPiezas(cuerpo) {
    if (!proyectosActivos) proyectosActivos = ((await api('GET', '/api/proyectos')) || []).filter((p) => p.estado === 'activo' || p.id === Number(E.proy));
    const conPiezas = (await api('GET', '/api/piezas')).proyectos;
    const n = new Map(conPiezas.map((p) => [p.id, p]));
    const sel = el('select', { 'aria-label': 'Proyecto', onchange: (ev) => { E.proy = ev.target.value; E.selPz.clear(); pintar(); } },
      el('option', { value: '' }, 'Elige el proyecto…'),
      proyectosActivos.sort((a, b) => (n.has(b.id) - n.has(a.id)) || String(b.codigo).localeCompare(a.codigo))
        .map((p) => el('option', { value: p.id, selected: String(p.id) === String(E.proy) }, `${p.codigo} · ${p.nombre}${n.has(p.id) ? ` (${n.get(p.id).n} piezas)` : ''}`)));
    if (!E.proy) { cuerpo.replaceChildren(el('div', { class: 'ctb-barra' }, sel), el('p', { class: 'vacio-grande' }, 'Elige un proyecto para ver sus piezas, crearlas, imprimir sus etiquetas, preparar los albaranes de entrega y sacar el dossier EN 1090.')); return; }
    const d = await api('GET', `/api/piezas?proyecto_id=${E.proy}`);
    const pr = d.proyecto || proyectosActivos.find((p) => String(p.id) === String(E.proy));
    const excSel = el('select', { 'aria-label': 'Clase de ejecución', disabled: !puedePz(), onchange: (ev) => hacer(() => api('PUT', `/api/piezas/proyecto/${E.proy}/exc`, { exc: ev.target.value }), 'Clase de ejecución guardada') },
      el('option', { value: '' }, 'Clase de ejecución…'), d.exc.map((x) => el('option', { value: x, selected: pr?.exc === x }, x)));
    const chk = (p) => el('input', { type: 'checkbox', checked: E.selPz.has(p.id), onchange: (ev) => { if (ev.target.checked) E.selPz.add(p.id); else E.selPz.delete(p.id); pintar(); } });
    let ot = null;
    const filas = [];
    for (const p of d.piezas) {
      if (p.ot !== ot) { ot = p.ot; filas.push(el('tr', { class: 'inv-grupo' }, el('td', { colspan: 8 }, `OT ${p.ot || '—'} ${p.ot_titulo || ''}`))); }
      filas.push(el('tr', {},
        el('td', {}, chk(p)),
        el('td', {}, el('button', { type: 'button', class: 'inv-lote', onclick: () => fichaPieza(p.id) }, p.codigo)),
        el('td', {}, `${p.marca} · ${p.nombre}${p.de > 1 ? ` (${p.n}/${p.de})` : ''}`, p.plano_codigo ? el('small', { class: 'ayuda' }, ` · plano ${p.plano_codigo} Rev. ${p.plano_rev || ''}`) : null),
        el('td', {}, p.lotes.length ? p.lotes.map((l) => el('div', {}, `${l.codigo}${l.colada ? ` · col. ${l.colada}` : ''}`)) : el('span', { class: 'ayuda' }, '—')),
        el('td', {}, el('span', { class: `chip pz-${p.estado}` }, EST_PZ[p.estado])),
        el('td', {}, p.soldador ? `${p.soldador}${p.wps ? ` · ${p.wps}` : ''}` : ''),
        el('td', {}, d.tratamientos[p.tratamiento] || ''),
        el('td', {}, p.entrega || '')));
    }
    cuerpo.replaceChildren(
      el('div', { class: 'ctb-barra' }, sel, excSel, el('span', { class: 'esp' }),
        puedePz() ? el('button', { type: 'button', class: 'primario', onclick: () => dlgPiezas(pr) }, '＋ Piezas') : null,
        d.piezas.length ? el('a', { class: 'boton', href: `/api/piezas/dossier/${E.proy}`, target: '_blank', rel: 'noopener' }, '📄 Dossier EN 1090') : null),
      d.piezas.length ? barraEtiquetas('piezas') : null,
      d.piezas.length ? el('div', { class: 'ctb-tabla-caja' }, el('table', { class: 'inv-tabla' },
        el('thead', {}, el('tr', {}, [el('input', { type: 'checkbox', 'aria-label': 'Marcar todas', onchange: (ev) => { d.piezas.forEach((p) => (ev.target.checked ? E.selPz.add(p.id) : E.selPz.delete(p.id))); pintar(); } }),
          'Pieza', 'Marca · nombre', 'Material (lote · colada)', 'Estado', 'Soldó · WPS', 'Tratamiento', 'Albarán'].map((t) => el('th', {}, t)))), el('tbody', {}, filas)))
        : el('p', { class: 'vacio-grande' }, 'Este proyecto aún no tiene piezas. Crea una por cada marca de los planos con «＋ Piezas».'),
      el('h3', { class: 'inv-h3' }, '🚚 Albaranes de entrega a obra'),
      el('div', { class: 'ctb-barra' }, puedeEnt() && d.piezas.length ? el('button', { type: 'button', onclick: async () => {
        const e = await hacer(() => api('POST', '/api/entregas-obra', { proyecto_id: Number(E.proy) }));
        if (e) fichaEntrega(e.id, pr);
      } }, '＋ Nuevo albarán de entrega') : null),
      d.entregas.length ? el('table', { class: 'inv-tabla' }, d.entregas.map((e) => el('tr', {},
        el('td', {}, el('button', { type: 'button', class: 'inv-lote', onclick: () => fichaEntrega(e.id, pr) }, e.codigo)),
        el('td', {}, `${e.n} pieza(s)`), el('td', {}, e.estado === 'entregado' ? `✔ entregado ${fechaHora(e.entregado_en)} · ${e.receptor}` : 'preparando'))))
        : el('p', { class: 'ayuda' }, 'Sin albaranes todavía.'));
  }

  async function vistaMovimientos(cuerpo) {
    const d = await api('GET', '/api/inventario/movimientos');
    cuerpo.replaceChildren(d.movimientos.length ? el('div', { class: 'ctb-tabla-caja' }, el('table', { class: 'inv-tabla' },
      el('thead', {}, el('tr', {}, ['Cuándo', 'Qué', 'Artículo', 'Lote', 'Cantidad', 'De → a', 'Quién'].map((t) => el('th', {}, t)))),
      el('tbody', {}, d.movimientos.map((m) => el('tr', {},
        el('td', {}, fechaHora(m.creado)), el('td', {}, TIPO_MOV[m.tipo] || m.tipo), el('td', {}, m.articulo),
        el('td', {}, m.lote ? el('button', { type: 'button', class: 'inv-lote', onclick: () => fichaLote(m.lote_id) }, m.lote) : '—'),
        el('td', { class: 'num' }, `${num(m.cantidad)} ${m.unidad || ''}`),
        el('td', {}, m.tipo === 'consumo' ? `${m.desde || ''} → ${m.tarea_codigo || ''} ${m.tarea || ''}` : [m.desde, m.hacia].filter(Boolean).join(' → ')),
        el('td', { class: 'ayuda' }, [m.usuario, m.nota].filter(Boolean).join(' · ')))))))
      : el('p', { class: 'vacio-grande' }, 'Sin movimientos todavía.'));
  }

  async function vistaUbicaciones(cuerpo) {
    const d = await api('GET', '/api/inventario/ubicaciones');
    const activas = d.ubicaciones.filter((u) => u.activa);
    const chk = (u) => el('input', { type: 'checkbox', checked: E.selUb.has(u.id), onchange: (ev) => { if (ev.target.checked) E.selUb.add(u.id); else E.selUb.delete(u.id); pintar(); } });
    const nombre = el('input', { placeholder: 'Nueva: p. ej. «A-03 Perfiles»' });
    const tipo = el('select', {}, Object.entries(d.tipos).map(([k, t]) => el('option', { value: k, selected: k === 'zona' }, t)));
    const padre = el('select', {}, el('option', { value: '' }, 'Dentro de… (ninguno)'), activas.filter((u) => !u.padre_id).map((u) => el('option', { value: u.id }, u.nombre)));
    cuerpo.replaceChildren(
      puede ? el('div', { class: 'ctb-barra' }, nombre, tipo, padre, el('button', { type: 'button', class: 'primario', onclick: async () => {
        if (await hacer(() => api('POST', '/api/inventario/ubicaciones', { nombre: nombre.value, tipo: tipo.value, padre_id: padre.value || null }), 'Ubicación creada')) pintar();
      } }, '＋ Añadir')) : null,
      barraEtiquetas('ubicaciones'),
      el('p', { class: 'ayuda' }, 'Las furgonetas salen de los vehículos de Centros de coste y las obras, de las obras con proyectos activos: cuando la obra termina (o el vehículo se da de baja) se quitan solas; si aún tienen material, quedan marcadas para recogerlo y no se puede llevar nada más allí. «Recepción» es donde entra lo que llega de los pedidos.'),
      el('table', { class: 'inv-tabla' },
        el('thead', {}, el('tr', {}, ['', 'Código', 'Ubicación', 'Tipo', 'Lo que hay', ''].map((t) => el('th', {}, t)))),
        el('tbody', {}, activas.map((u) => el('tr', {},
          el('td', {}, chk(u)), el('td', {}, el('code', {}, u.codigo)),
          el('td', { class: u.padre_id ? 'inv-hijo' : '' }, puede ? el('input', { value: u.nombre, onchange: (ev) => hacer(() => api('PUT', `/api/inventario/ubicaciones/${u.id}`, { nombre: ev.target.value }), 'Guardado') }) : u.nombre,
            u.recepcion ? el('small', { class: 'ayuda' }, ' (entrada de los pedidos)') : null,
            u.cerrada ? el('small', { class: 'inv-pend' }, ' (terminada: se quita sola al recoger el material)') : null),
          el('td', {}, d.tipos[u.tipo] || u.tipo), el('td', { class: 'num' }, u.n ? `${u.n} artículo(s)` : '—'),
          el('td', {}, puede && !u.recepcion ? el('button', { type: 'button', class: 'ghost mini', onclick: async () => {
            if (window.confirm(`¿Quitar «${u.nombre}»?`) && await hacer(() => api('PUT', `/api/inventario/ubicaciones/${u.id}`, { activa: false }), 'Quitada')) pintar();
          } }, '🗑') : null))))));
  }

  // tareas terminadas cuyo material puede haber salido de varios lotes: se elige de cuál (para la trazabilidad)
  function cajaConsumos(lista) {
    return el('div', { class: 'inv-consumos' },
      el('h3', {}, `✂ ${lista.length} material${lista.length > 1 ? 'es' : ''} de tareas terminadas sin escanear: ¿de qué lote salió?`),
      el('p', { class: 'ayuda' }, 'Lo usado se apunta escaneando la etiqueta en el móvil. Aquí queda lo que no se escaneó (o el operario marcó «usado sin escanear»): elige de dónde salió, o «No salió del almacén».'),
      el('table', { class: 'inv-tabla' }, lista.map((t) => {
        const falta = Math.max(t.cantidad - t.usado, 0);
        const sel = el('select', { 'aria-label': 'Lote' }, t.lotes.map((x) => el('option', { value: x.lote_id || '' },
          `${x.codigo || 'sin lote'}${x.colada ? ` · col. ${x.colada}` : ''} · ${num(x.cantidad)} ${t.unidad} en ${x.ubicacion}`)));
        const cant = el('input', { type: 'number', step: 'any', min: 0, value: falta, class: 'inv-copias', 'aria-label': 'Cantidad' });
        return el('tr', {},
          el('td', {}, el('b', {}, t.descripcion), el('div', { class: 'ayuda' }, `${t.proyecto || ''} · ${t.numero ? `${t.numero} ` : ''}${t.tarea} · terminada el ${fecha(t.hecha_en)}`)),
          el('td', { class: 'num' }, `${num(falta)} ${t.unidad}`),
          el('td', {}, puede ? sel : null),
          el('td', {}, puede ? el('span', { class: 'inv-acc' }, cant,
            el('button', { type: 'button', class: 'primario mini', onclick: async () => { if (await hacer(() => api('POST', `/api/inventario/consumos/${t.id}`, { lote_id: sel.value || null, cantidad: cant.value }), 'Descontado')) pintar(); } }, 'Descontar'),
            el('button', { type: 'button', class: 'ghost mini', title: 'Se compró o se cogió sin pasar por el inventario', onclick: async () => { if (await hacer(() => api('POST', `/api/inventario/consumos/${t.id}`, { no_almacen: true }))) pintar(); } }, 'No salió del almacén')) : null));
      })));
  }

  // 💶 material sin precio: ponerlo (va también a la lista de precios) o pedírselo a proveedores
  function cajaSinPrecio(lista) {
    const marcas = new Set();
    const det = el('details', { class: 'inv-consumos inv-sinprecio' },
      el('summary', {}, el('b', {}, `💶 ${lista.length} artículo${lista.length > 1 ? 's' : ''} del almacén sin precio`)),
      el('p', { class: 'ayuda' }, 'Sin precio, lo que una OT gaste de ellos cuesta 0 €. Pon el precio o pídeselo a proveedores (la respuesta entra en la lista de precios y los lotes lo toman solos).'),
      el('table', { class: 'inv-tabla' }, lista.map((x) => {
        const k = `${x.catalogo_id}|${x.unidad}`;
        const pr = el('input', { type: 'number', step: 'any', min: 0, class: 'inv-copias', placeholder: x.estimado ? `≈ ${num(x.estimado)}` : '€', 'aria-label': 'Precio' });
        return el('tr', {},
          el('td', {}, el('input', { type: 'checkbox', 'aria-label': 'Pedir precio', onchange: (ev) => { if (ev.target.checked) marcas.add(k); else marcas.delete(k); } })),
          el('td', {}, el('b', {}, x.descripcion), el('div', { class: 'ayuda' }, [x.lotes?.length ? x.lotes.join(', ') : null, x.sin_lote ? 'en cajón' : null, x.estimado ? `estimado ${num(x.estimado)} €/${x.unidad}` : null].filter(Boolean).join(' · '))),
          el('td', { class: 'num' }, `${num(x.cantidad)} ${x.unidad}`),
          el('td', {}, el('span', { class: 'inv-acc' }, pr, el('span', { class: 'ayuda' }, `€/${x.unidad}`),
            el('button', { type: 'button', class: 'mini', onclick: async () => { if (!(Number(pr.value) >= 0) || pr.value === '') return aviso('Pon el precio');
              if (await hacer(() => api('PUT', '/api/inventario/precio', { catalogo_id: x.catalogo_id, unidad: x.unidad, precio: pr.value }), 'Precio puesto')) pintar(); } }, 'Poner'))));
      })),
      el('div', { class: 'ctb-barra' }, el('button', { type: 'button', onclick: () => {
        if (!marcas.size) return aviso('Marca los artículos');
        pedirPrecio([...marcas]);
      } }, '✉ Pedir precio de lo marcado…')));
    return det;
  }
  async function pedirPrecio(claves) {
    let provs = [];
    try { provs = await api('GET', '/api/proveedores'); } catch { /* */ }
    const elegidos = new Set();
    const d = el('dialog', { class: 'dlg-pregunta' });
    const cerrar = () => { d.close(); d.remove(); };
    const filtro = el('input', { type: 'search', placeholder: '🔎 Proveedor' });
    const lista = el('div', { class: 'inv-provs' });
    const pintarP = () => lista.replaceChildren(...provs.filter((p) => p.activo !== false && (!filtro.value || p.nombre.toLowerCase().includes(filtro.value.toLowerCase()))).slice(0, 40)
      .map((p) => el('label', { class: 'inv-chk' }, el('input', { type: 'checkbox', checked: elegidos.has(p.id), onchange: (ev) => { if (ev.target.checked) elegidos.add(p.id); else elegidos.delete(p.id); } }), ` ${p.nombre}${p.email ? '' : ' (sin correo)'}`)));
    filtro.oninput = pintarP; pintarP();
    const enviar = el('input', { type: 'checkbox', checked: true });
    d.append(el('h2', {}, `✉ Pedir precio (${claves.length} artículo${claves.length > 1 ? 's' : ''})`),
      el('p', { class: 'ayuda' }, 'Se crea una petición de precio en Compras («para valorar el inventario») con estos artículos y las cantidades que hay.'),
      filtro, lista, el('label', { class: 'inv-chk' }, enviar, ' Enviar ya por correo (con el enlace para responder)'),
      el('div', { class: 'acciones' }, el('button', { type: 'button', class: 'ghost', onclick: cerrar }, 'Cancelar'),
        el('button', { type: 'button', class: 'primario', onclick: async () => {
          const r = await hacer(() => api('POST', '/api/inventario/pedir-precio', { claves, proveedor_ids: [...elegidos], enviar: enviar.checked }));
          if (!r) return;
          cerrar();
          aviso(`Petición creada${r.envio.enviados.length ? ` · enviada a ${r.envio.enviados.length}` : ''}${r.envio.sin_correo.length ? ` · sin correo: ${r.envio.sin_correo.join(', ')}` : ''}`);
        } }, 'Pedir precio')));
    d.addEventListener('cancel', (ev) => { ev.preventDefault(); cerrar(); });
    document.body.append(d); d.showModal();
  }
  // ⚙ Ajustes › Inventario
  async function dlgAjustes() {
    const c = await api('GET', '/api/inventario/ajustes');
    const d = el('dialog', { class: 'dlg-pregunta' });
    const cerrar = () => { d.close(); d.remove(); };
    const op = (v, t, ayuda) => el('label', { class: 'inv-op' }, el('input', { type: 'radio', name: 'al-terminar', value: v, checked: c.al_terminar === v }), el('span', {}, el('b', {}, t), el('br'), el('small', { class: 'ayuda' }, ayuda)));
    d.append(el('h2', {}, '⚙ Inventario'),
      el('h3', {}, 'Al marcar «Hecho» en Mi día con material sin escanear'),
      op('aviso', 'Aviso en rojo', 'Puede escanear, marcar «usado sin escanear» o «no lo he usado», o seguir igualmente.'),
      op('bloquear', 'No deja marcarlo', 'Hasta que escanee o diga qué pasó con cada material.'),
      op('nada', 'Sin aviso', 'Lo que no se escanee queda «por confirmar» para Logística.'),
      el('div', { class: 'acciones' }, el('button', { type: 'button', class: 'ghost', onclick: cerrar }, 'Cancelar'),
        el('button', { type: 'button', class: 'primario', onclick: async () => {
          const v = d.querySelector('input[name="al-terminar"]:checked')?.value;
          if (await hacer(() => api('PUT', '/api/inventario/ajustes', { al_terminar: v }), 'Guardado')) cerrar();
        } }, 'Guardar')));
    d.addEventListener('cancel', (ev) => { ev.preventDefault(); cerrar(); });
    document.body.append(d); d.showModal();
  }

  async function pintar() {
    const p = new URLSearchParams({ vista: E.vista }); if (E.vista === 'piezas' && E.proy) p.set('proyecto', E.proy); history.replaceState(null, '', `?${p}`);
    let r = {};
    try { r = await api('GET', '/api/inventario/resumen'); } catch { /* */ }
    const pest = (k, t, n) => el('button', { type: 'button', class: `ctb-pest${E.vista === k ? ' activa' : ''}`, onclick: () => { E.vista = k; pintar(); } }, t, n ? el('span', { class: 'chip inv-chip' }, String(n)) : null);
    const cuerpo = el('div', { class: 'ctb-cuerpo' }, el('p', { class: 'ayuda' }, 'Cargando…'));
    const porElegir = await api('GET', '/api/inventario/consumos').catch(() => []);
    const sinPrecio = puede ? await api('GET', '/api/inventario/sin-precio').catch(() => []) : [];
    panel().replaceChildren(...[
      el('div', { class: 'ctb-pestanas' }, pest('stock', '📦 Stock', r.bajo_minimo), pest('lotes', '🏷 Lotes', (r.por_ubicar || 0) + (r.sin_etiqueta || 0) + (r.en_cerradas || 0)), pest('piezas', '🔩 Piezas y entregas'), pest('movimientos', '↔ Movimientos'), pest('ubicaciones', '📍 Ubicaciones'), puede ? pest('valoracion', '💶 Valoración') : null),
      porElegir.length ? cajaConsumos(porElegir) : null,
      sinPrecio.length ? cajaSinPrecio(sinPrecio) : null,
      cuerpo].filter(Boolean));
    try {
      if (!ubicaciones.length) ubicaciones = (await api('GET', '/api/inventario/stock?q=__nada__')).ubicaciones;
      await ({ stock: vistaStock, lotes: vistaLotes, piezas: vistaPiezas, movimientos: vistaMovimientos, ubicaciones: vistaUbicaciones, valoracion: vistaValoracion }[E.vista] || vistaStock)(cuerpo);
    } catch (e) { cuerpo.replaceChildren(el('p', { class: 'error' }, e.message)); }
  }

  async function init() {
    let yo; try { yo = await api('GET', '/api/me'); } catch { return; }
    window.s360.iniciar(yo);
    puede = ['logistica', 'compras'].some((k) => window.s360.tiene(k));
    puedeRes = ['logistica', 'compras', 'planificar'].some((k) => window.s360.tiene(k));
    formatos = await api('GET', '/api/inventario/formatos').catch(() => ({}));
    await pintar();
    if (q0.get('ajustes')) dlgAjustes().catch((e) => aviso(e.message));
    // desde una etiqueta escaneada en el ordenador
    const cod = q0.get('codigo');
    if (cod) {
      const r = await hacer(() => api('GET', `/api/inventario/codigo/${encodeURIComponent(cod)}`));
      if (r?.tipo === 'lote') fichaLote(r.lote.id);
      if (r?.tipo === 'ubicacion') { E.vista = 'stock'; E.ub = r.ubicacion.id; pintar(); }
    }
  }
  init();
})();
