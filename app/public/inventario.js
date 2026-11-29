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
  const aviso = (m) => window.s360.aviso(m);
  const hacer = async (fn, ok) => { try { const r = await fn(); if (ok) aviso(ok); return r ?? true; } catch (e) { aviso(e.message); return null; } };
  const num = (v) => String(Math.round((Number(v) || 0) * 1000) / 1000).replace('.', ',');
  const fecha = (f) => new Date(f).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: '2-digit' });
  const fechaHora = (f) => new Date(f).toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const q0 = new URLSearchParams(location.search);
  const E = { vista: q0.get('vista') || 'stock', q: '', ub: '', vistaLotes: 'por_completar', sel: new Set(), selUb: new Set(), soloMin: false };
  const PEND = { colada: 'falta colada', certificado: 'falta certificado 3.1', etiqueta: 'sin etiqueta', ubicar: 'en Recepción' };
  const TIPO_MOV = { entrada: '⬇ Entrada', traspaso: '↔ Traspaso', consumo: '✂ Consumo', ajuste: '± Ajuste', retal: '♻ Retal', devolucion: '↩ Devolución' };
  let puede = false;
  let ubicaciones = [];
  let formatos = {};
  const panel = () => $('#panel-inv');

  /* ---------- etiquetas ---------- */
  function barraEtiquetas(tipo) {
    const sel = tipo === 'lotes' ? E.sel : E.selUb;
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
      ubicaciones.map((u) => el('option', { value: u.id }, `${u.padre ? `${u.padre} · ` : ''}${u.nombre}`)));
    d.append(
      el('div', { class: 'inv-ficha-cab' }, el('h2', {}, `${l.codigo} · ${l.articulo || l.descripcion}`), el('button', { type: 'button', class: 'ghost', onclick: cerrar }, '✕')),
      el('p', { class: 'ayuda' }, [l.categoria_icono, l.categoria_nombre].filter(Boolean).join(' '),
        l.proveedor ? ` · ${l.proveedor}` : '', l.pedido ? ` · pedido ${l.pedido}` : '', ` · entró el ${fecha(l.creado)}`,
        l.proyecto ? ` · reservado para ${l.proyecto} ${l.proyecto_nombre || ''}${l.partida ? ` (${l.partida})` : ''}` : '',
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
        s.recepcion ? el('span', { class: 'inv-pend' }, ' (sin ubicar)') : null))) : el('p', { class: 'ayuda' }, 'Ya no queda nada (consumido).'),
      puede && l.stock.length ? el('div', { class: 'ctb-barra' }, destino,
        el('button', { type: 'button', onclick: async () => {
          if (!destino.value) return aviso('Elige a dónde');
          const desde = l.stock.length > 1 ? l.stock[0].ubicacion_id : undefined;
          if (await hacer(() => api('POST', `/api/inventario/lotes/${id}/mover`, { hacia_id: Number(destino.value), desde_id: desde }), 'Movido')) recargar();
        } }, '↔ Mover'),
        el('button', { type: 'button', class: 'ghost', onclick: () => window.open(`/api/inventario/etiquetas.pdf?lotes=${id}&formato=${localStorage.getItem('inv-formato') || '62x40'}`, '_blank') }, '🖨 Etiqueta')) : null,
      l.retales.length ? el('p', { class: 'ayuda' }, 'Retales: ', l.retales.map((r) => `${r.codigo} (${num(r.largo)} m)`).join(', ')) : null,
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
    const unidad = el('input', { placeholder: 'Unidad', value: 'ud' });
    const ub = el('select', {}, ubicaciones.map((u) => el('option', { value: u.id, selected: u.recepcion }, `${u.padre ? `${u.padre} · ` : ''}${u.nombre}`)));
    const conLote = el('input', { type: 'checkbox', checked: true });
    const colada = el('input', { placeholder: 'Colada (si la tiene)' });
    const albaran = el('input', { placeholder: 'Albarán (opcional)' });
    let t;
    buscar.addEventListener('input', () => {
      art = null; clearTimeout(t);
      t = setTimeout(async () => {
        if (buscar.value.trim().length < 2) return sug.replaceChildren();
        const r = await hacer(() => api('GET', `/api/catalogo-llevar?q=${encodeURIComponent(buscar.value)}&limite=12`)) || [];
        sug.replaceChildren(...r.map((a) => el('li', {}, el('button', { type: 'button', onclick: () => {
          art = a; buscar.value = a.nombre; unidad.value = a.unidad || 'ud'; sug.replaceChildren();
        } }, a.nombre, el('small', {}, ` ${a.familia || ''} · ${a.unidad || ''}`)))));
      }, 250);
    });
    d.append(el('h2', {}, '＋ Entrada al inventario'),
      el('p', { class: 'ayuda' }, 'Para el inventario inicial y lo que llega sin pedido. Lo de los pedidos entra solo al recibirlo.'),
      buscar, sug,
      el('div', { class: 'inv-campos' }, el('label', {}, 'Cantidad', cant), el('label', {}, 'Unidad', unidad), el('label', {}, 'Dónde', ub)),
      el('label', { class: 'inv-chk' }, conLote, ' Con lote y etiqueta (materia prima; la ferretería puede ir sin lote, solo cantidad)'),
      el('div', { class: 'inv-campos' }, el('label', {}, 'Colada', colada), el('label', {}, 'Albarán', albaran)),
      el('div', { class: 'acciones' },
        el('button', { type: 'button', class: 'ghost', onclick: cerrar }, 'Cancelar'),
        el('button', { type: 'button', class: 'primario', onclick: async () => {
          const r = await hacer(() => api('POST', '/api/inventario/entrada', {
            catalogo_id: art?.id, descripcion: buscar.value, cantidad: cant.value, unidad: unidad.value, ubicacion_id: Number(ub.value),
            con_lote: conLote.checked, colada: colada.value, albaran: albaran.value,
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
        f.reservado_proyecto ? el('span', { class: 'inv-res' }, ` · para ${f.reservado_proyecto}`) : null,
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
      el('p', { class: 'ayuda' }, 'Las furgonetas salen de los vehículos de Centros de coste y las obras, de las obras con proyectos activos. «Recepción» es donde entra lo que llega de los pedidos.'),
      el('table', { class: 'inv-tabla' },
        el('thead', {}, el('tr', {}, ['', 'Código', 'Ubicación', 'Tipo', 'Lo que hay', ''].map((t) => el('th', {}, t)))),
        el('tbody', {}, activas.map((u) => el('tr', {},
          el('td', {}, chk(u)), el('td', {}, el('code', {}, u.codigo)),
          el('td', { class: u.padre_id ? 'inv-hijo' : '' }, puede ? el('input', { value: u.nombre, onchange: (ev) => hacer(() => api('PUT', `/api/inventario/ubicaciones/${u.id}`, { nombre: ev.target.value }), 'Guardado') }) : u.nombre,
            u.recepcion ? el('small', { class: 'ayuda' }, ' (entrada de los pedidos)') : null),
          el('td', {}, d.tipos[u.tipo] || u.tipo), el('td', { class: 'num' }, u.n ? `${u.n} artículo(s)` : '—'),
          el('td', {}, puede && !u.recepcion ? el('button', { type: 'button', class: 'ghost mini', onclick: async () => {
            if (window.confirm(`¿Quitar «${u.nombre}»?`) && await hacer(() => api('PUT', `/api/inventario/ubicaciones/${u.id}`, { activa: false }), 'Quitada')) pintar();
          } }, '🗑') : null))))));
  }

  async function pintar() {
    const p = new URLSearchParams({ vista: E.vista }); history.replaceState(null, '', `?${p}`);
    let r = {};
    try { r = await api('GET', '/api/inventario/resumen'); } catch { /* */ }
    const pest = (k, t, n) => el('button', { type: 'button', class: `ctb-pest${E.vista === k ? ' activa' : ''}`, onclick: () => { E.vista = k; pintar(); } }, t, n ? el('span', { class: 'chip inv-chip' }, String(n)) : null);
    const cuerpo = el('div', { class: 'ctb-cuerpo' }, el('p', { class: 'ayuda' }, 'Cargando…'));
    panel().replaceChildren(
      el('div', { class: 'ctb-pestanas' }, pest('stock', '📦 Stock', r.bajo_minimo), pest('lotes', '🏷 Lotes', (r.por_ubicar || 0) + (r.sin_etiqueta || 0)), pest('movimientos', '↔ Movimientos'), pest('ubicaciones', '📍 Ubicaciones')),
      cuerpo);
    try {
      if (!ubicaciones.length) ubicaciones = (await api('GET', '/api/inventario/stock?q=__nada__')).ubicaciones;
      await ({ stock: vistaStock, lotes: vistaLotes, movimientos: vistaMovimientos, ubicaciones: vistaUbicaciones }[E.vista] || vistaStock)(cuerpo);
    } catch (e) { cuerpo.replaceChildren(el('p', { class: 'error' }, e.message)); }
  }

  async function init() {
    let yo; try { yo = await api('GET', '/api/me'); } catch { return; }
    window.s360.iniciar(yo);
    puede = ['logistica', 'compras'].some((k) => window.s360.tiene(k));
    formatos = await api('GET', '/api/inventario/formatos').catch(() => ({}));
    await pintar();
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
