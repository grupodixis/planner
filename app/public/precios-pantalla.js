/* Planéalo · Lista de precios: el último precio confirmado de cada material (sin IVA), el mejor de 6 meses, el medio
   de 12 y el historial con su origen (oferta del portal, correo, PDF, a mano o pedido). */
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (['checked', 'disabled', 'hidden'].includes(k)) n[k] = !!v;
      else if (k === 'value') n.value = v ?? '';
      else if (v != null && v !== false) n.setAttribute(k, v === true ? '' : v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };
  const api = (...a) => window.s360.api(...a);
  const eur = (n) => (n == null ? '—' : `${Number(n).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 4 })} €`);
  const fecha = (f) => (f ? new Date(f).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: '2-digit' }) : '');
  const ORIGEN = { oferta: 'Oferta', pedido: 'Pedido', albaran: 'Albarán', factura: 'Factura', manual: 'A mano', estimado: '≈ estimado' };
  const VIA = { portal: '🌐 formulario', correo: '📧 correo (IA)', pdf_portal: '🌐 PDF (IA)', manual: '✎ apuntada', pedido: '🛒 pedido' };
  const est = { q: '', prov: '', viejos: false, tipo: '', cat: '', datos: null, sel: null, clase: 'material' };
  // las cinco pestañas son los cinco tipos de línea de un presupuesto
  const DE_TARIFA = ['mano_obra', 'maquinaria'];
  const claseDe = (catId) => { const c = catId && (est.datos?.categorias || []).find((x) => x.id === catId); return c ? (c.clase || 'material') : 'material'; };
  // «cotizó 1,15 €/kg» cuando el proveedor dio el precio en otra unidad que la base del material
  const cotizo = (pr, u, ub) => (pr != null && u && u !== ub ? el('small', { class: 'pr-cot' }, `cotizó ${eur(pr)}/${u}`) : null);
  const num = (v) => (v == null ? '' : String(v).replace('.', ','));

  async function cargar() {
    const q = new URLSearchParams({ ...(est.q ? { q: est.q } : {}), ...(est.prov ? { proveedor: est.prov } : {}) });
    est.datos = await api('GET', `/api/precios?${q}`);
    pintarCategorias();
    if ($('#pr-prov').options.length <= 1) $('#pr-prov').replaceChildren(el('option', { value: '' }, 'Todos los proveedores'), ...est.datos.proveedores.map((p) => el('option', { value: p.id, selected: String(p.id) === est.prov }, p.nombre)));
    pintar();
  }
  // El selector solo enseña las categorías de la pestaña abierta: en «Subcontratas» no pintan las de ferretería
  function pintarCategorias() {
    const cs = (est.datos?.categorias || []).filter((c) => c.activo && (c.clase || 'material') === est.clase);
    $('#pr-cat').replaceChildren(el('option', { value: '' }, 'Todas las categorías'),
      ...cs.map((c) => el('option', { value: c.id, selected: String(c.id) === est.cat }, c.padre_id ? `\u00a0\u00a0\u00a0↳ ${c.nombre}` : `${c.icono || ''} ${c.nombre}`)),
      est.clase === 'material' ? el('option', { value: 'sin', selected: est.cat === 'sin' }, 'Sin categoría') : null);
  }

  // Cambiar de pestaña: materiales, auxiliares y subcontratas salen de la lista; mano de obra y maquinaria, de la tarifa
  function irA(clase) {
    est.clase = clase; est.cat = ''; est.sel = null;
    for (const b of document.querySelectorAll('.pr-clases .llv-tab')) b.setAttribute('aria-selected', String(b.dataset.clase === clase));
    const enTarifa = DE_TARIFA.includes(clase);
    $('#pr-tarifa').hidden = !enTarifa;
    $('#pr-lista-vista').hidden = enTarifa;
    if (enTarifa) {
      $('#pr-ta-mo-card').hidden = clase !== 'mano_obra';
      $('#pr-ta-maq-card').hidden = clase !== 'maquinaria';
      window.s360.tarifa?.iniciar();
    } else if (est.datos) { pintarCategorias(); pintar(); }
    const u = new URL(location.href); u.searchParams.set('clase', clase); history.replaceState(null, '', u);
  }

  const esEst = (p) => p.ultimo_origen === 'estimado';
  const catTxt = (id) => { const c = id && (est.datos.categorias || []).find((x) => x.id === id); return c ? `${c.icono || ''} ${c.nombre}`.trim() : null; };
  function lista() {
    return est.datos.precios.filter((p) => claseDe(p.categoria_id) === est.clase && (!est.cat || (est.cat === 'sin' ? !p.categoria_id : String(p.categoria_id) === est.cat || String((est.datos.categorias || []).find((c) => c.id === p.categoria_id)?.padre_id) === est.cat)) && (!est.viejos || (p.dias > est.datos.dias_viejo && !esEst(p))) && (!est.tipo || (est.tipo === 'estimados') === esEst(p)));
  }
  function pintar() {
    const ps = lista();
    $('#pr-n').textContent = `${ps.length} material(es)`;
    $('#pr-tabla').replaceChildren(
      el('thead', {}, el('tr', {}, el('th', {}, 'Material'), el('th', { class: 'n' }, 'Último (sistema)'), el('th', {}, 'Proveedor · fecha'), el('th', { class: 'n' }, 'Mejor 6 meses'), el('th', { class: 'n' }, 'Medio 12 meses'), el('th', { class: 'n' }, 'Precios'))),
      el('tbody', {}, ps.length ? ps.map((p) => el('tr', { class: `pr-fila${est.sel === p.clave ? ' sel' : ''}`, tabindex: 0, onclick: () => historial(p), onkeydown: (ev) => { if (ev.key === 'Enter') historial(p); } },
        el('td', {}, el('b', {}, p.material), el('small', {}, [catTxt(p.categoria_id), p.familia, p.catalogo_id ? null : 'sin material del catálogo'].filter(Boolean).join(' · '))),
        esEst(p) ? el('td', { class: 'n pr-ult pr-est', title: p.estimado_nota || 'Estimado' }, `≈ ${eur(p.ultimo)}`, el('small', {}, `/${p.unidad || 'ud'}`))
          : el('td', { class: `n pr-ult${p.dias > est.datos.dias_viejo ? ' viejo' : ''}`, title: p.dias > est.datos.dias_viejo ? `Tiene ${p.dias} días: conviene pedir precio` : '' }, `${eur(p.ultimo)}`, el('small', {}, `/${p.unidad || 'ud'}`), cotizo(p.ultimo_orig, p.ultimo_unidad_orig, p.unidad)),
        esEst(p) ? el('td', { class: 'pr-est' }, 'Estimado', el('small', {}, p.estimado_nota || ''))
          : el('td', {}, p.ultimo_proveedor || '—', el('small', {}, `${fecha(p.ultimo_fecha)} · ${ORIGEN[p.ultimo_origen] || p.ultimo_origen}${p.estimado != null ? ` · estimado era ${eur(p.estimado)}` : ''}`)),
        el('td', { class: 'n' }, eur(p.mejor_6m), p.mejor_proveedor && p.mejor_6m !== p.ultimo ? el('small', {}, p.mejor_proveedor) : null),
        el('td', { class: 'n' }, eur(p.medio_12m)),
        el('td', { class: 'n' }, `${p.n}`, p.n_prov > 1 ? el('small', {}, `${p.n_prov} prov.`) : null)))
        : el('tr', {}, el('td', { colspan: 6, class: 'ayuda' }, est.q || est.prov ? 'Nada con esos filtros.' : 'Todavía no hay precios. Se irán guardando con cada oferta confirmada y cada pedido enviado.'))));
  }

  async function historial(p) {
    est.sel = p.clave; pintar();
    const h = await api('GET', `/api/precios/historial?clave=${encodeURIComponent(p.clave)}`);
    // gráfico: precio en el tiempo (un punto por precio, color por proveedor)
    const pts = h.slice().reverse();
    const W = 520; const H = 150; const pad = 28; const izq = 62;
    const xs = pts.map((x) => new Date(x.fecha).getTime()); const ys = pts.map((x) => x.precio);
    const x0 = Math.min(...xs); const x1 = Math.max(...xs) || x0 + 1; const y0 = Math.min(...ys) * 0.9; const y1 = Math.max(...ys) * 1.1 || 1;
    const X = (t) => izq + ((t - x0) / Math.max(1, x1 - x0)) * (W - izq - pad); const Y = (v) => H - pad + 6 - ((v - y0) / Math.max(1e-9, y1 - y0)) * (H - pad * 2);
    const provs = [...new Set(pts.map((x) => x.proveedor))];
    const COL = ['#4ea1ff', '#f0b060', '#6fcf7f', '#ff8a8a', '#c79bff', '#5fd3d3'];
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg'); svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('class', 'pr-graf'); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', 'Evolución del precio');
    const add = (tag, a, txt) => { const n = document.createElementNS(svgNS, tag); for (const [k, v] of Object.entries(a)) n.setAttribute(k, v); if (txt) n.textContent = txt; svg.append(n); return n; };
    add('line', { x1: izq, y1: H - pad + 6, x2: W - pad, y2: H - pad + 6, stroke: '#444' });
    add('text', { x: 2, y: Y(y1 / 1.1) + 4, fill: '#999', 'font-size': 10 }, eur(y1 / 1.1));
    add('text', { x: 2, y: Y(y0 / 0.9) + 4, fill: '#999', 'font-size': 10 }, eur(y0 / 0.9));
    provs.forEach((pr, i) => {
      const ps = pts.filter((x) => x.proveedor === pr);
      if (ps.length > 1) add('polyline', { points: ps.map((x) => `${X(new Date(x.fecha).getTime())},${Y(x.precio)}`).join(' '), fill: 'none', stroke: COL[i % COL.length], 'stroke-width': 1.5, opacity: 0.6 });
      ps.forEach((x) => { const c = add('circle', { cx: X(new Date(x.fecha).getTime()), cy: Y(x.precio), r: x.origen === 'pedido' ? 5 : 3.5, fill: COL[i % COL.length] }); const t = document.createElementNS(svgNS, 'title'); t.textContent = `${pr} · ${eur(x.precio)} · ${fecha(x.fecha)} · ${ORIGEN[x.origen]}`; c.append(t); });
    });
    $('#pr-det').replaceChildren(
      el('div', { class: 'pr-det-cab' }, el('h2', {}, p.material), el('button', { type: 'button', class: 'ghost', 'aria-label': 'Cerrar', onclick: () => { est.sel = null; $('#pr-det').replaceChildren(); pintar(); } }, '✕')),
      el('div', { class: 'pr-res' },
        el('div', { class: `pr-kpi${p.dias > est.datos.dias_viejo ? ' viejo' : ''}` }, el('small', {}, 'Precio del sistema (último)'), el('b', {}, eur(p.ultimo)), el('small', {}, `${p.ultimo_proveedor || '—'} · ${fecha(p.ultimo_fecha)}${p.dias > est.datos.dias_viejo ? ` · ⚠ ${p.dias} días` : ''}`)),
        el('div', { class: 'pr-kpi' }, el('small', {}, 'Mejor 6 meses'), el('b', {}, eur(p.mejor_6m)), el('small', {}, p.mejor_proveedor || '')),
        el('div', { class: 'pr-kpi' }, el('small', {}, 'Medio 12 meses'), el('b', {}, eur(p.medio_12m)), el('small', {}, `${p.n} precio(s)`))),
      pts.length > 1 ? svg : null,
      provs.length > 1 ? el('div', { class: 'pr-ley' }, provs.map((pr, i) => el('span', {}, el('i', { style: `background:${COL[i % COL.length]}` }), pr))) : null,
      el('table', { class: 'pr-tabla pr-hist' },
        el('thead', {}, el('tr', {}, el('th', {}, 'Fecha'), el('th', {}, 'Proveedor'), el('th', { class: 'n' }, 'Precio'), el('th', { class: 'n' }, 'Cant.'), el('th', {}, 'De dónde'))),
        el('tbody', {}, h.map((x) => el('tr', {},
          el('td', {}, fecha(x.fecha)), el('td', {}, x.proveedor || '—'),
          el('td', { class: 'n' }, eur(x.precio), el('small', {}, `/${x.unidad || 'ud'}`), cotizo(x.precio_orig, x.unidad_orig, x.unidad)),
          el('td', { class: 'n' }, x.cantidad != null ? `${num(x.cantidad)} ${x.unidad_linea || ''}` : ''),
          el('td', {}, x.sol_id ? el('a', { href: `/compras.html?vista=precios&sol=${x.sol_id}` }, `${ORIGEN[x.origen]} ${x.sol_codigo}`) : x.pedido_id ? el('a', { href: `/compras.html?pedido=${x.pedido_id}` }, `${ORIGEN[x.origen]} ${x.pedido_codigo}`) : ORIGEN[x.origen],
            el('small', {}, ` ${VIA[x.via] || ''}`), x.correo_id ? el('a', { href: `/correo.html?vista=todos&id=${x.correo_id}`, class: 'ayuda' }, ' · correo') : null))))),
      p.catalogo_id ? unidades(p) : el('p', { class: 'ayuda' }, 'Este precio no está enlazado a un material del catálogo: no tiene equivalencias de unidades.'));
  }

  // 📏 Unidades y equivalencias del material: calculadas de su nombre y detalle (dimensiones, material, barra de 6 m); se pueden corregir
  function unidades(p) {
    const caja = el('section', { class: 'pr-uds' }, el('h3', {}, '📏 Unidades y equivalencias'), el('p', { class: 'ayuda' }, 'Cargando…'));
    (async () => {
      let m;
      try { m = await api('GET', `/api/catalogo/${p.catalogo_id}/unidades`); } catch (e) { caja.lastChild.textContent = e.message; return; }
      const CAMPOS = m.base === 'm2' ? [['m2_ud', 'm² por chapa'], ['kg_m2', 'kg por m²']] : m.base === 'ml' ? [['kg_ml', 'kg por ml'], ['ml_barra', 'ml por barra'], ['pint_m2_ml', 'm² de pintura por ml']] : [];
      const ins = {};
      const fac = Object.entries(m.factores || {}).filter(([u]) => u !== m.base && !['m', 'mm', 'cm'].includes(u));
      const ejemplo = p.ultimo != null && p.unidad === m.base ? fac.map(([u, f]) => `${eur(p.ultimo * f)}/${u}`).join(' · ') : '';
      const ORIG = { calculado: '🧮 calculado del nombre del material', manual: '✎ corregido a mano' };
      caja.replaceChildren(el('h3', {}, '📏 Unidades y equivalencias'),
        el('p', { class: 'ayuda' }, `Se compara y guarda en €/${m.base}. `, m.calculo ? `${m.calculo}. ` : '', ORIG[m.origen] || (CAMPOS.length ? 'Sin calcular: pon los datos para poder convertir.' : `Este material se mide en ${m.base}; solo valen las conversiones generales (t ↔ kg).`)),
        fac.length ? el('div', { class: 'pr-eq' }, fac.map(([u, f]) => el('span', {}, `1 ${u} = ${num(+f.toFixed(4))} ${m.base}`))) : null,
        ejemplo ? el('p', { class: 'ayuda' }, `Su último precio equivale a: ${ejemplo}`) : null,
        CAMPOS.length ? el('div', { class: 'pr-eq-campos' }, CAMPOS.map(([k, t]) => { ins[k] = el('input', { type: 'text', inputmode: 'decimal', value: num(m[k]), placeholder: '—', 'aria-label': t }); return el('label', {}, el('span', {}, t), ins[k]); })) : null,
        CAMPOS.length ? el('div', { class: 'acciones' },
          m.origen === 'manual' ? el('button', { type: 'button', class: 'ghost', onclick: async () => {
            try { await api('PUT', `/api/catalogo/${p.catalogo_id}/unidades`, { recalcular: true }); window.s360.aviso('Vuelve a lo calculado'); await cargar(); historial(est.datos.precios.find((x) => x.clave === p.clave) || p); } catch (e) { window.s360.aviso(e.message); }
          } }, 'Volver a lo calculado') : null,
          el('button', { type: 'button', class: 'primario', onclick: async () => {
            const b = Object.fromEntries(Object.entries(ins).map(([k, i]) => [k, i.value.trim()]));
            try { await api('PUT', `/api/catalogo/${p.catalogo_id}/unidades`, b); window.s360.aviso('Equivalencias guardadas: precios recalculados'); await cargar(); historial(est.datos.precios.find((x) => x.clave === p.clave) || p); } catch (e) { window.s360.aviso(e.message); }
          } }, 'Guardar equivalencias')) : null);
    })();
    return caja;
  }

  function csv() {
    const filas = [['Material', 'Familia', 'Último precio (sin IVA)', 'Unidad', 'Proveedor', 'Fecha', 'Origen', 'Mejor 6 meses', 'Medio 12 meses', 'Nº precios']]
      .concat(lista().map((p) => [p.material, p.familia || '', p.ultimo, p.unidad || '', p.ultimo_proveedor || '', p.ultimo_fecha?.slice(0, 10) || '', ORIGEN[p.ultimo_origen] || '', p.mejor_6m ?? '', p.medio_12m ?? '', p.n]));
    const txt = filas.map((f) => f.map((v) => { const s = typeof v === 'number' ? String(v).replace('.', ',') : String(v ?? ''); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(';')).join('\r\n');
    const a = el('a', { href: URL.createObjectURL(new Blob([`﻿${txt}`], { type: 'text/csv;charset=utf-8' })), download: `lista-de-precios-${new Date().toISOString().slice(0, 10)}.csv` });
    document.body.append(a); a.click(); a.remove();
  }

  /* ＋ Precio a mano: para lo que no llega con factura (galvanizado, lacado, portes). Hasta ahora estos precios
     acababan escritos dentro de una Skill, donde nadie los ve caducar. Aquí quedan con fecha y con su categoría. */
  async function precioAMano() {
    const cs = (est.datos?.categorias || []).filter((c) => c.activo && (c.clase || 'material') === est.clase);
    const nombre = el('input', { maxlength: 200, placeholder: 'Galvanizado en caliente', required: true });
    const precio = el('input', { type: 'number', step: '0.0001', min: '0', required: true });
    const unidad = el('input', { maxlength: 20, value: est.clase === 'subcontrata' ? 'kg' : 'ud', placeholder: 'kg, ml, m², ud, h…' });
    const cat = el('select', {}, el('option', { value: '' }, '— sin categoría —'),
      ...cs.map((c) => el('option', { value: c.id, selected: String(c.id) === est.cat }, c.padre_id ? `   ↳ ${c.nombre}` : `${c.icono || ''} ${c.nombre}`)));
    const prov = el('select', {}, el('option', { value: '' }, '— sin proveedor —'),
      ...(est.datos?.proveedores || []).map((x) => el('option', { value: x.id }, x.nombre)));
    const nota = el('textarea', { rows: 2, maxlength: 500, placeholder: 'De dónde sale y qué conviene saber (p. ej. baja por cantidad)' });
    const dlg = el('dialog', { class: 'dlg pr-dlg-manual' }, el('h3', {}, '＋ Precio a mano'),
      el('p', { class: 'ayuda' }, 'Para lo que no se compra con factura: tratamientos, portes, servicios. Queda con la fecha de hoy y lo sustituirá cualquier precio real que llegue después.'),
      el('label', {}, el('span', {}, 'Qué es'), nombre),
      el('div', { class: 'pr-dos' }, el('label', {}, el('span', {}, 'Precio (sin IVA)'), precio), el('label', {}, el('span', {}, 'Por unidad de'), unidad)),
      el('label', {}, el('span', {}, 'Categoría'), cat),
      el('label', {}, el('span', {}, 'Proveedor (si se sabe)'), prov),
      el('label', {}, el('span', {}, 'Nota'), nota),
      el('div', { class: 'ctb-barra' },
        el('button', { type: 'button', class: 'primario', onclick: async (ev) => {
          if (!nombre.value.trim() || !precio.value) { window.s360.aviso('Pon al menos qué es y cuánto cuesta'); return; }
          ev.target.disabled = true;
          try {
            const r = await api('POST', '/api/precios/manual', { nombre: nombre.value, precio: precio.value, unidad: unidad.value, categoria_id: cat.value || null, proveedor_id: prov.value || null, nota: nota.value });
            window.s360.aviso(`«${r.nombre}» a ${eur(r.precio)}/${r.unidad}`); dlg.close(); await cargar();
          } catch (e) { window.s360.aviso(e.message); ev.target.disabled = false; }
        } }, '✔ Guardar'),
        el('button', { type: 'button', class: 'ghost', onclick: () => dlg.close() }, 'Cancelar')));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg); dlg.showModal(); nombre.focus();
  }

  async function iniciar() {
    let yo;
    try { yo = await api('GET', '/api/me'); } catch { location.href = '/login.html'; return; }
    window.s360.iniciar(yo);
    if (window.s360Repetidos && (window.s360.tiene('compras') || window.s360.tiene('logistica'))) $('#pr-repetidos').replaceChildren(window.s360Repetidos.boton());
    const q = new URLSearchParams(location.search);
    const tn = window.s360.tiene;
    if (!tn('compras') && !tn('aprobar_compras') && !tn('costes') && !tn('usuarios')) $('#pr-pest-precios').hidden = true;
    if (!tn('compras') && !tn('logistica') && !tn('usuarios') && !tn('escandallo') && !tn('costes') && !tn('aprobar_compras')) $('#pr-pest-articulos').hidden = true;
    // 📦 Artículos y categorías
    if (q.get('vista') === 'articulos') {
      $('#pr-pest-articulos').classList.add('activa'); $('#pr-vista').hidden = true; $('#ar-vista').hidden = false;
      document.querySelector('h1.marca span').textContent = '· Artículos y categorías';
      window.s360Articulos.abrir($('#ar-vista'));
      return;
    }
    $('#pr-pest-precios').classList.add('activa');
    for (const b of document.querySelectorAll('.pr-clases .llv-tab')) b.onclick = () => irA(b.dataset.clase);
    $('#pr-manual').onclick = () => precioAMano();
    $('#pr-cat').onchange = (ev) => { est.cat = ev.target.value; pintar(); };
    est.prov = q.get('proveedor') || '';
    let t; $('#pr-q').oninput = (ev) => { clearTimeout(t); t = setTimeout(() => { est.q = ev.target.value.trim(); cargar(); }, 250); };
    $('#pr-prov').onchange = (ev) => { est.prov = ev.target.value; cargar(); };
    $('#pr-viejos').onchange = (ev) => { est.viejos = ev.target.checked; pintar(); };
    $('#pr-csv').onclick = csv;
    $('#pr-tipo').onchange = (ev) => { est.tipo = ev.target.value; pintar(); };
    $('#pr-estimar').onclick = async (ev) => {
      if (!confirm('¿Recalcular todos los precios estimados? Los precios reales no se tocan.')) return;
      ev.target.disabled = true;
      try { const r = await api('POST', '/api/precios/estimar'); window.s360.aviso(`${r.estimados} precios estimados · ${r.sin_estimar.length} sin estimar (a medida o sin regla)`); await cargar(); }
      catch (e) { window.s360.aviso(e.message); }
      ev.target.disabled = false;
    };
    irA(['material', 'mano_obra', 'maquinaria', 'auxiliar', 'subcontrata'].includes(q.get('clase')) ? q.get('clase') : 'material');
    try { await cargar(); } catch (e) { $('#pr-tabla').replaceChildren(el('tbody', {}, el('tr', {}, el('td', {}, e.message)))); }
    window.s360.alCambiar?.(() => cargar());
  }
  iniciar();
})();
