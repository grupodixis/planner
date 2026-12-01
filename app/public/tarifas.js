/* Planéalo · Compras › 📒 Tarifas de proveedor.
   Arriba, cada tarifa con su lector (estado, horario, ritmo, descuento). Debajo, buscar en la tarifa y, de cada referencia,
   vincularla con un artículo nuestro (o crearlo): su precio pasa a la lista de precios con nuestro descuento. */
(() => {
  'use strict';
  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (['checked', 'disabled', 'open'].includes(k)) n[k] = !!v;
      else if (k === 'value') n.value = v ?? '';
      else if (v != null && v !== false) n.setAttribute(k, v === true ? '' : v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };
  const api = (...a) => window.s360.api(...a);
  const aviso = (m) => window.s360.aviso(m);
  const eur = (n, d = 4) => (n == null ? '—' : `${Number(n).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: d })} €`);
  const cuando = (f) => (f ? new Date(f).toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
  const panel = () => document.querySelector('#panel-tf');
  let d = null; let actual = null; let vista = 'todos'; let q = ''; let refresco = null; let pagina = 1; let por = 50;
  try { por = Number(localStorage.getItem('tf-por')) || 50; } catch { /* sin almacenamiento */ }

  async function cargar() {
    d = await api('GET', '/api/tarifas');
    if (!actual && d.tarifas.length) actual = d.tarifas[0].id;
    pintar();
    clearTimeout(refresco); refresco = setTimeout(() => cargar().catch(() => {}), 30000);
  }

  function cabTarifa(t) {
    const p = t.paginas || {};
    const total = Object.values(p).reduce((s, n) => s + n, 0);
    const hechas = total - (p.pendiente || 0);
    const pct = total ? Math.round((hechas / total) * 100) : 0;
    const c = t.config;
    const est = !t.activa ? ['⏸', 'Parada', ''] : t.espera_hasta && new Date(t.espera_hasta) > new Date() ? ['⏳', `Esperando hasta ${cuando(t.espera_hasta)}: ${t.error || ''}`, 'mal']
      : t.estado === 'leyendo' ? ['📖', `Leyendo la web: ${hechas} de ${total} páginas (${pct} %)`, 'ok']
        : t.estado === 'fuera de horario' ? ['🌙', `Fuera de horario: lee de ${c.desde} a ${c.hasta}${total && p.pendiente ? ` · quedan ${p.pendiente} páginas` : ''}`, '']
          : t.estado === 'al día' ? ['✔', `Al día: última vuelta terminada ${cuando(t.ronda_fin)}. La siguiente, a los ${c.cada_dias} días`, 'ok']
            : ['…', t.estado || 'Empieza en cuanto entre en su horario', ''];
    const editar = d.puede;
    const campo = (k, tipo, lbl, extra = {}) => el('label', {}, lbl, el('input', { type: tipo, value: c[k], disabled: !editar, ...extra,
      onchange: async (e) => { try { await api('PUT', `/api/tarifas/${t.id}`, { [k]: tipo === 'checkbox' ? e.target.checked : e.target.value }); aviso('Guardado'); cargar(); } catch (x) { aviso(x.message); } } }));
    return el('div', { class: 'tf-tarifa' },
      el('div', { class: 'tf-cab' }, el('h3', {}, `${t.proveedor}`, el('small', { class: 'ayuda' }, ` · ${t.nombre}`)),
        el('span', { class: 'tf-num' }, el('b', {}, t.articulos.toLocaleString('es-ES')), ' referencias · ', el('b', {}, String(t.vinculados)), ' vinculadas',
          t.cambios_30 ? [' · ', el('b', {}, String(t.cambios_30)), ' cambios de precio en 30 días'] : null)),
      el('p', { class: `cs-estado ${est[2]}` }, el('b', {}, `${est[0]} `), est[1],
        total ? el('span', { class: 'tf-barra' }, el('span', { style: `width:${pct}%` })) : null),
      t.alta ? el('p', { class: `cs-estado ${t.alta.error ? 'mal' : 'ok'}` }, t.alta.en_marcha
        ? [el('b', {}, '➕ '), `Añadiendo a nuestra lista: ${t.alta.hechas} de ${t.alta.total} (${t.alta.enlazadas} ya los teníamos, ${t.alta.creadas} nuevos)`,
          el('span', { class: 'tf-barra' }, el('span', { style: `width:${t.alta.total ? Math.round((t.alta.hechas / t.alta.total) * 100) : 0}%` }))]
        : [el('b', {}, t.alta.error ? '⚠ ' : '✔ '), t.alta.error || `Añadidos ${t.alta.hechas}: ${t.alta.enlazadas} vinculados a artículos que ya teníamos y ${t.alta.creadas} creados. Las fotos llegan poco a poco.`]) : null,
      editar ? el('div', { class: 'ctb-barra' }, el('button', { type: 'button', class: 'primario', disabled: t.alta?.en_marcha, onclick: () => porGrupos(t) }, '📂 Añadir a nuestra lista por grupos…'),
        (c.seguir || []).length ? el('span', { class: 'ayuda' }, ` Siguiendo ${c.seguir.length} grupo${c.seguir.length > 1 ? 's' : ''}: lo nuevo que aparezca en ellos se añade solo.`) : null) : null,
      editar ? el('details', {}, el('summary', {}, '⚙ Cómo lee'),
        el('p', { class: 'ayuda' }, 'Lee como lo haría una persona: una página cada pocos segundos, con pausas largas de vez en cuando, solo en el horario elegido. Respeta el robots.txt de la web, se presenta como Planéalo con el contacto de la empresa y, si la web pide que paremos (429/503), espera.'),
        el('div', { class: 'tf-cfg' },
          campo('desde', 'time', 'Lee desde'), campo('hasta', 'time', 'hasta'),
          campo('pausa_min', 'number', 'Pausa entre páginas, de (s)', { min: 3, max: 120 }), campo('pausa_max', 'number', 'a (s)', { min: 4, max: 300 }),
          campo('cada_dias', 'number', 'Vuelve a pasar cada (días)', { min: 1, max: 90 }),
          campo('dto_pct', 'number', 'Nuestro descuento sobre su precio (%)', { min: 0, max: 90, step: '0.5' }),
          el('label', {}, 'Categoría de sus artículos', (() => {
            const sel = el('select', {}, el('option', { value: '' }, 'La que diga el sistema'),
              (d.categorias || []).filter((x) => x.activo && !x.padre_id).map((x) => el('option', { value: x.id, selected: x.id === Number(c.categoria_id) ? true : null }, `${x.icono || ''} ${x.nombre}`.trim())));
            sel.addEventListener('change', async () => { try { await api('PUT', `/api/tarifas/${t.id}`, { categoria_id: sel.value || null }); aviso('Guardado: se aplica a los artículos que se añadan'); cargar(); } catch (e) { aviso(e.message); } });
            return sel;
          })()),
          el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: c.siempre, onchange: async (e) => { await api('PUT', `/api/tarifas/${t.id}`, { siempre: e.target.checked }); cargar(); } }), ' Leer también de día (fuera del horario)'),
          t.tipo === 'web' ? [
            el('label', {}, 'Web', el('input', { type: 'text', value: c.base || '', disabled: true })),
            campo('sitemap', 'url', 'Mapa del sitio (sitemap)', { placeholder: 'Si se deja vacío: <web>/sitemap.xml' }),
            campo('patron', 'text', 'Solo direcciones que contengan', { placeholder: 'p. ej. /producto/ (vacío = todas)' }),
            el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: c.iva_incluido !== false, onchange: async (e) => { await api('PUT', `/api/tarifas/${t.id}`, { iva_incluido: e.target.checked }); aviso('Guardado'); cargar(); } }), ' Sus precios llevan IVA (se le quita el 21 %)')] : null),
        el('div', { class: 'ctb-barra' },
          el('button', { type: 'button', class: 'ghost', onclick: async () => { await api('PUT', `/api/tarifas/${t.id}`, { activa: !t.activa }); cargar(); } }, t.activa ? '⏸ Parar el lector' : '▶ Activar el lector'),
          el('button', { type: 'button', class: 'ghost', onclick: async () => { if (!window.confirm('¿Empezar una vuelta nueva ya (en su horario)?')) return; await api('PUT', `/api/tarifas/${t.id}`, { vuelta_ya: true }); aviso('Empieza en cuanto toque'); cargar(); } }, '⟳ Vuelta nueva'),
          t.tipo === 'archivo' ? null : el('button', { type: 'button', class: 'ghost', onclick: () => probar(t) }, '🔎 Probar una página'),
          importarArchivo(t))) : null);
  }

  // cargar la lista desde un CSV o un Excel (tarifas que no se leen de la web)
  function importarArchivo(t) {
    const quitar = el('input', { type: 'checkbox' });
    const ent = el('input', { type: 'file', accept: '.csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', hidden: true, onchange: async (ev) => {
      const f = ev.target.files[0]; ev.target.value = '';
      if (!f) return;
      aviso(`Cargando ${f.name}…`);
      try {
        const r = await fetch(`/api/tarifas/${t.id}/importar?nombre=${encodeURIComponent(f.name)}${quitar.checked ? '&quitar=1' : ''}`,
          { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/octet-stream' }, body: f });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || 'No se ha podido cargar');
        aviso(`${j.filas} filas: ${j.nuevas} nuevas, ${j.cambiadas} con precio nuevo, ${j.iguales} igual${j.iguales === 1 ? '' : 'es'}${j.sin_precio ? `, ${j.sin_precio} sin precio` : ''}${j.quitadas ? `, ${j.quitadas} ya no están` : ''}`);
        cargar();
      } catch (e) { aviso(e.message); }
    } });
    return el('span', { class: 'tf-imp' },
      el('label', { class: 'boton ghost', title: 'Un CSV o un Excel con una fila por referencia. Reconoce las columnas por su nombre: referencia, descripción, familia/sistema, grupo/serie, subgrupo, unidad, precio, por paquete, marca, imagen. Las columnas que no reconoce se guardan como medidas.' }, '⬆ Cargar lista (CSV/Excel)', ent),
      el('label', { class: 'check', title: 'Lo que no venga en el archivo se marca como «ya no está en la tarifa» (sus precios dejan de contar)' }, quitar, ' y quitar lo que no venga'));
  }

  async function probar(t) {
    const url = window.prompt('Dirección de una página de producto de la web:');
    if (!url) return;
    try {
      const r = await api('POST', `/api/tarifas/${t.id}/probar`, { url, guardar: true });
      aviso(`${r.producto}: ${r.articulos.length} referencias leídas y guardadas`); buscar();
    } catch (e) { aviso(e.message); }
  }

  async function elegirArticulo(a) {
    const dlg = el('dialog', { class: 'dlg tf-dlg' });
    const inp = el('input', { type: 'search', placeholder: 'Buscar en nuestros artículos…', value: a.producto ? a.producto.split(/[ ,(]/).slice(0, 3).join(' ') : '' });
    const lista = el('div', { class: 'tf-elegir' });
    const busca = async () => {
      const r = await api('GET', `/api/catalogo-llevar?tipo=material&limite=40&q=${encodeURIComponent(inp.value)}`);
      lista.replaceChildren(...(r.length ? r.map((c) => el('button', { type: 'button', class: 'tf-op', onclick: async () => {
        try { await api('PUT', `/api/tarifas/articulos/${a.id}`, { catalogo_id: c.id }); dlg.close(); aviso('Vinculado: su precio pasa a la lista de precios'); buscar(); } catch (e) { aviso(e.message); }
      } }, c.nombre, el('small', { class: 'ayuda' }, ` · ${c.unidad || ''}`))) : [el('p', { class: 'ayuda' }, 'Nada con eso.')]));
    };
    let t0; inp.addEventListener('input', () => { clearTimeout(t0); t0 = setTimeout(busca, 250); });
    dlg.append(el('h3', {}, 'Vincular con un artículo nuestro'), el('p', { class: 'ayuda' }, `${a.ref} · ${a.nombre}`), inp, lista,
      el('div', { class: 'ctb-barra' }, el('button', { type: 'button', class: 'ghost', onclick: () => dlg.close() }, 'Cancelar')));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg); dlg.showModal(); busca();
  }

  // árbol familia › grupo › subgrupo: marcar y añadir (y seguir)
  async function porGrupos(t) {
    const r = await api('GET', `/api/tarifas/${t.id}/grupos`);
    const k = (g) => [g.familia, g.grupo, g.subgrupo].map((x) => x || '').join('|');
    const seguidos = new Set(r.seguir.map(k));
    const arbol = new Map();
    for (const g of r.grupos) {
      const f = g.familia || '(sin familia)';
      if (!arbol.has(f)) arbol.set(f, new Map());
      const gr = g.grupo || '(sin grupo)';
      if (!arbol.get(f).has(gr)) arbol.get(f).set(gr, []);
      arbol.get(f).get(gr).push(g);
    }
    const suma = (xs) => xs.reduce((a, x) => [a[0] + x.total, a[1] + x.en_lista], [0, 0]);
    const marcas = [];
    const fila = (lbl, xs, nivel) => {
      const [tot, en] = suma(xs);
      const cb = el('input', { type: 'checkbox', disabled: en >= tot });
      cb._grupos = xs; cb._nivel = nivel;
      marcas.push(cb);
      const seg = xs.every((x) => seguidos.has(k(x))) || seguidos.has(k({ familia: xs[0].familia, grupo: nivel > 0 ? xs[0].grupo : null, subgrupo: null }));
      return el('label', { class: `tf-g tf-g${nivel}` }, cb, ` ${lbl} `, el('small', { class: 'ayuda' }, `${tot} ref.${en ? ` · ${en === tot ? 'todas' : en} en nuestra lista` : ''}`), seg ? el('small', { class: 'tf-seg' }, ' · seguido') : null);
    };
    const cuerpo = el('div', { class: 'tf-arbol' });
    for (const [f, gs] of arbol) {
      const todos = [...gs.values()].flat();
      const hijos = el('div', { class: 'tf-hijos' });
      for (const [gr, subs] of gs) {
        const nietos = subs.length > 1 || subs[0].subgrupo ? el('div', { class: 'tf-hijos' }, subs.map((x) => fila(x.subgrupo || '(sin subgrupo)', [x], 2))) : null;
        hijos.append(el('details', {}, el('summary', {}, fila(gr, subs, 1)), nietos));
      }
      cuerpo.append(el('details', {}, el('summary', {}, fila(f, todos, 0)), hijos));
    }
    // marcar un padre marca sus hijos
    cuerpo.addEventListener('change', (e) => {
      const d0 = e.target.closest('details');
      if (e.target.type === 'checkbox' && d0 && e.target.closest('summary')) d0.querySelectorAll('.tf-hijos input[type=checkbox]:not(:disabled)').forEach((x) => { x.checked = e.target.checked; });
      cuenta();
    });
    const seguir = el('input', { type: 'checkbox', checked: true });
    const resumen = el('p', { class: 'ayuda' });
    const elegidos = () => {
      // el nivel más alto marcado manda (si la familia está marcada, no hace falta mandar sus grupos)
      const out = [];
      for (const cb of marcas) {
        if (!cb.checked) continue;
        const padre = cb.closest('.tf-hijos')?.closest('details')?.querySelector(':scope > summary input');
        if (padre?.checked) continue;
        const g = cb._grupos[0];
        out.push({ familia: g.familia, grupo: cb._nivel > 0 ? g.grupo : null, subgrupo: cb._nivel > 1 ? g.subgrupo : null, _n: suma(cb._grupos) });
      }
      return out;
    };
    const cuenta = () => { const e = elegidos(); const n = e.reduce((a, x) => a + x._n[0] - x._n[1], 0); resumen.textContent = e.length ? `${n.toLocaleString('es-ES')} referencias por añadir.` : 'Marca familias, grupos o subgrupos.'; };
    const dlg = el('dialog', { class: 'dlg tf-dlg tf-dlg-grupos' },
      el('h3', {}, `Añadir a nuestra lista · ${t.proveedor}`),
      el('p', { class: 'ayuda' }, 'Lo que ya tengamos (mismo nombre o misma ficha técnica: tipo, norma, métrica, largo, calidad y acabado) se vincula, sin duplicar. Lo demás se crea como material, con su precio en la lista y su foto.'),
      cuerpo, resumen,
      el('label', { class: 'check' }, seguir, ' Seguir estos grupos: lo nuevo que aparezca en ellos en la web se añadirá solo'),
      el('div', { class: 'ctb-barra' },
        el('button', { type: 'button', class: 'primario', onclick: async () => {
          const g = elegidos().map(({ _n, ...x }) => x);
          if (!g.length) { aviso('Marca al menos un grupo'); return; }
          try { await api('POST', `/api/tarifas/${t.id}/anadir`, { grupos: g, seguir: seguir.checked }); dlg.close(); aviso('Añadiendo: se ve el avance arriba'); setTimeout(cargar, 1500); } catch (e) { aviso(e.message); }
        } }, '➕ Añadir a nuestra lista'),
        r.seguir.length ? el('button', { type: 'button', class: 'ghost', onclick: async () => { if (!window.confirm('¿Dejar de seguir todos los grupos? Lo ya añadido se queda.')) return; await api('PUT', `/api/tarifas/${t.id}/seguir`, { seguir: [] }); dlg.close(); cargar(); } }, 'Dejar de seguir') : null,
        el('button', { type: 'button', class: 'ghost', onclick: () => dlg.close() }, 'Cancelar')));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg); dlg.showModal(); cuenta();
  }

  let res = null;
  async function buscar() {
    if (!actual || !res) return;
    try {
      const r = await api('GET', `/api/tarifas/${actual}/articulos?vista=${vista}&q=${encodeURIComponent(q)}&pagina=${pagina}&por=${por}`);
      if (r.pagina > r.paginas && pagina > 1) { pagina = r.paginas; return buscar(); }
      const ir = (n) => { pagina = Math.max(1, Math.min(r.paginas, n)); buscar(); res.scrollIntoView({ block: 'start', behavior: 'smooth' }); };
      const desde = r.total ? (r.pagina - 1) * r.por + 1 : 0; const hasta = Math.min(r.total, r.pagina * r.por);
      const paginador = () => el('div', { class: 'tf-pag' },
        el('span', { class: 'ayuda' }, r.total ? `${desde.toLocaleString('es-ES')}–${hasta.toLocaleString('es-ES')} de ${r.total.toLocaleString('es-ES')}` : 'Ninguna'),
        r.paginas > 1 ? [
          el('button', { type: 'button', class: 'ghost mini', disabled: r.pagina <= 1, onclick: () => ir(1), title: 'Primera' }, '«'),
          el('button', { type: 'button', class: 'ghost mini', disabled: r.pagina <= 1, onclick: () => ir(r.pagina - 1) }, '‹ Anterior'),
          el('label', { class: 'ayuda' }, 'Página ', el('input', { type: 'number', min: 1, max: r.paginas, value: r.pagina, class: 'tf-pag-n', onchange: (e) => ir(Number(e.target.value) || 1) }), ` de ${r.paginas}`),
          el('button', { type: 'button', class: 'ghost mini', disabled: r.pagina >= r.paginas, onclick: () => ir(r.pagina + 1) }, 'Siguiente ›'),
          el('button', { type: 'button', class: 'ghost mini', disabled: r.pagina >= r.paginas, onclick: () => ir(r.paginas), title: 'Última' }, '»')] : null,
        el('label', { class: 'ayuda' }, ' · ', el('select', { onchange: (e) => { por = Number(e.target.value); try { localStorage.setItem('tf-por', por); } catch { /* */ } pagina = 1; buscar(); } },
          [25, 50, 100, 200].map((n) => el('option', { value: n, selected: n === r.por ? true : null }, `${n} por página`)))));
      res.replaceChildren(
        paginador(),
        r.articulos.length ? el('div', { class: 'tabla-scroll' }, el('table', { class: 'tabla tf-tabla' },
          el('thead', {}, el('tr', {}, ['Referencia', 'Artículo', 'Formato', 'Precio', 'Por unidad', 'Nuestro artículo', ''].map((x) => el('th', {}, x)))),
          el('tbody', {}, r.articulos.map((a) => el('tr', { class: a.activo ? '' : 'tf-inactivo' },
            el('td', {}, el('code', {}, a.ref), a.marca ? el('div', { class: 'ayuda' }, a.marca) : null),
            el('td', {}, el('div', {}, a.producto || a.nombre), el('div', { class: 'ayuda' }, (a.medidas || []).map((m) => `${m.n}: ${m.v}`).join(' · ')),
              el('div', { class: 'ayuda' }, [a.familia, a.grupo, a.subgrupo].filter(Boolean).join(' › '))),
            el('td', {}, a.formato || '', a.disponible ? el('div', { class: 'ayuda' }, a.disponible) : null),
            el('td', { class: 'num' }, eur(a.precio), a.precio_anterior != null ? el('div', { class: `ayuda ${a.precio > a.precio_anterior ? 'tf-sube' : 'tf-baja'}` }, `antes ${eur(a.precio_anterior)}`) : null),
            el('td', { class: 'num' }, eur(a.precio_ud, 5)),
            el('td', {}, a.catalogo ? [window.s360.fotoArt(a.catalogo_id, a.foto_id), el('span', {}, '🔗 ', a.catalogo), el('button', { type: 'button', class: 'ghost mini', title: 'Quién más lo vende y a qué precio', onclick: () => window.s360.proveedoresDe(a.catalogo_id) }, '🏷'), d.puede ? el('button', { type: 'button', class: 'ghost mini', title: 'Quitar el vínculo', onclick: async () => { await api('PUT', `/api/tarifas/articulos/${a.id}`, { catalogo_id: null }); buscar(); } }, '✕') : null]
              : a.propuesta ? el('span', { class: 'ayuda' }, '¿Es «', a.propuesta.nombre, '»? ', d.puede ? el('button', { type: 'button', class: 'ghost mini', onclick: async () => { await api('PUT', `/api/tarifas/articulos/${a.id}`, { catalogo_id: a.propuesta.id }); aviso('Vinculado'); buscar(); } }, '✔ Sí') : null) : ''),
            el('td', { class: 'tf-acc' }, d.puede && !a.catalogo ? [
              el('button', { type: 'button', class: 'ghost mini', onclick: () => elegirArticulo(a) }, '🔗 Vincular'),
              el('button', { type: 'button', class: 'ghost mini', title: 'Crear el artículo en nuestra lista de materiales con este nombre', onclick: async () => {
                const nombre = window.prompt('Nombre del artículo nuevo en nuestra lista:', a.nombre.slice(0, 200));
                if (!nombre) return;
                try { const x = await api('POST', `/api/tarifas/articulos/${a.id}/crear`, { nombre }); aviso(x.catalogo.ya_existia ? `Ya existía: «${x.catalogo.nombre}». Vinculado.` : 'Creado y vinculado'); buscar(); } catch (e) { aviso(e.message); }
              } }, '＋ Crear')] : null,
            a.url ? el('a', { href: a.url, target: '_blank', rel: 'noopener', class: 'ghost mini', title: 'Ver en su web' }, '↗') : null)))))) : null,
        r.articulos.length > 10 && r.paginas > 1 ? paginador() : null);
    } catch (e) { aviso(e.message); }
  }

  function pintar() {
    const cab = el('div', { class: 'aj-cab' }, el('h2', {}, '📒 Tarifas de proveedor'),
      el('p', { class: 'ayuda' }, 'Todas las referencias y precios de un proveedor, leídos de su web. Busca lo que necesitas y vincúlalo con nuestro artículo (o créalo): su precio pasa a la lista de precios con nuestro descuento, por detrás de los precios reales de ofertas, pedidos y facturas, y los albaranes de ese proveedor se reconocen por su referencia.'));
    const t = d.tarifas.find((x) => x.id === actual);
    const nueva = d.puede ? el('details', { class: 'tf-nueva' }, el('summary', {}, '＋ Nueva tarifa'), formNueva()) : null;
    if (!t) { panel().replaceChildren(...[cab, el('p', { class: 'ayuda' }, 'Todavía no hay ninguna tarifa.'), nueva].filter(Boolean)); return; }
    const sel = d.tarifas.length > 1 ? el('select', { onchange: (e) => { actual = Number(e.target.value); pagina = 1; pintar(); } }, d.tarifas.map((x) => el('option', { value: x.id, selected: x.id === actual ? true : null }, x.proveedor))) : null;
    const inp = el('input', { type: 'search', value: q, placeholder: 'Buscar: «din 933 m8», «FP54574», «broca hss 6»…' });
    let t0; inp.addEventListener('input', () => { q = inp.value; pagina = 1; clearTimeout(t0); t0 = setTimeout(buscar, 300); });
    const vistas = el('div', { class: 'ctb-barra' }, [['todos', 'Todas'], ['sin_vincular', '○ Sin vincular'], ['vinculados', '🔗 Vinculadas'], ['cambios', '↕ Cambios de precio (30 días)'], ['inactivos', 'Ya no están en la web']]
      .map(([k, n]) => el('button', { type: 'button', class: vista === k ? 'primario mini' : 'ghost mini', onclick: () => { vista = k; pagina = 1; pintar(); } }, n)));
    res = el('div', {});
    panel().replaceChildren(...[cab, sel, cabTarifa(t), el('div', { class: 'tf-buscar' }, inp), vistas, res, nueva].filter(Boolean));
    buscar();
  }

  function formNueva() {
    const prov = el('select', {}, el('option', { value: '' }, 'Cargando proveedores…'));
    api('GET', '/api/proveedores').then((ps) => prov.replaceChildren(el('option', { value: '' }, 'Elige el proveedor'), ...(ps.proveedores || ps).filter((p) => p.activo !== false).map((p) => el('option', { value: p.id, selected: /rational/i.test(p.nombre) ? true : null }, p.nombre)))).catch(() => {});
    const tipo = el('select', {}, d.tipos.map((x) => el('option', { value: x.tipo }, x.nombre)));
    const dto = el('input', { type: 'number', min: 0, max: 90, step: '0.5', value: 0 });
    const base = el('input', { type: 'url', placeholder: 'https://www.suweb.es' });
    const sitemap = el('input', { type: 'url', placeholder: 'Opcional: si no, <web>/sitemap.xml' });
    const patron = el('input', { type: 'text', placeholder: 'Opcional: p. ej. /producto/' });
    const iva = el('input', { type: 'checkbox', checked: true });
    const web = el('div', { class: 'tf-cfg tf-web', hidden: true },
      el('p', { class: 'ayuda' }, 'Sirve para tiendas que publican sus productos con datos estructurados (schema.org: lo que usan Google Shopping y la mayoría de tiendas online). Pruébalo con «🔎 Probar una página» antes de dejarlo leyendo.'),
      el('label', {}, 'Dirección de su web', base), el('label', {}, 'Mapa del sitio', sitemap), el('label', {}, 'Solo direcciones que contengan', patron),
      el('label', { class: 'check' }, iva, ' Sus precios llevan IVA'));
    tipo.addEventListener('change', () => { web.hidden = tipo.value !== 'web'; });
    return el('div', {}, el('div', { class: 'tf-cfg' }, el('label', {}, 'Proveedor', prov), el('label', {}, 'De dónde', tipo), el('label', {}, 'Nuestro descuento (%)', dto)), web,
      el('button', { type: 'button', class: 'primario', onclick: async () => {
        try {
          const r = await api('POST', '/api/tarifas', { proveedor_id: prov.value, tipo: tipo.value, dto_pct: dto.value, base: base.value, sitemap: sitemap.value, patron: patron.value, iva_incluido: iva.checked });
          actual = r.id; aviso('Creada: empieza a leer en su horario (de noche)'); cargar();
        } catch (e) { aviso(e.message); }
      } }, 'Crear'));
  }

  (async () => {
    let yo; try { yo = await api('GET', '/api/me'); } catch { return; }
    window.s360.iniciar(yo);
    cargar().catch((e) => aviso(e.message));
  })();
})();
