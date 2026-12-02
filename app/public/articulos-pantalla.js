/* Planéalo · Artículos y categorías (Compras › Lista de precios › 📦 Artículos y categorías).
   Todos los artículos de la lista de materiales y herramientas con su categoría: materia prima, ferretería, consumibles,
   EPI, repuestos de maquinaria (y de qué máquinas), herramientas, oficina… Se clasifican solos por su familia y nombre;
   lo que se cambia a mano queda fijo. Se pueden cambiar varios a la vez y editar las categorías.
   window.s360Articulos.abrir(contenedor) */
(() => {
  'use strict';
  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (['checked', 'disabled', 'hidden', 'selected'].includes(k)) n[k] = !!v;
      else if (k === 'value') n.value = v ?? '';
      else if (v != null && v !== false) n.setAttribute(k, v === true ? '' : v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };
  const api = (...a) => window.s360.api(...a);
  const aviso = (m) => window.s360.aviso(m);
  const IMPUTAR = { proyecto: 'Al proyecto', general: 'General (taller, oficina)', maquinaria: 'Maquinaria' };
  const est = { q: '', cat: '', tipo: '', datos: null, sel: new Set(), caja: null };
  const catDe = (id) => est.datos.categorias.find((c) => c.id === id);
  const catTxt = (c) => (c ? `${c.icono || ''} ${c.nombre}`.trim() : '');
  // opciones de un desplegable: las principales y, sangradas debajo, sus subcategorías
  const opcionesCat = (cs, sel = null) => cs.map((x) => el('option', { value: x.id, selected: x.id === sel }, x.padre_id ? `\u00a0\u00a0\u00a0↳ ${x.nombre}` : catTxt(x)));
  const subsDe = (id) => est.datos.categorias.filter((c) => c.padre_id === id);

  async function cargar() {
    const q = new URLSearchParams({ ...(est.q ? { q: est.q } : {}), ...(est.cat ? { categoria: est.cat } : {}), ...(est.tipo ? { tipo: est.tipo } : {}) });
    try { est.datos = await api('GET', `/api/articulos?${q}`); } catch (e) { est.caja.replaceChildren(el('p', { class: 'ayuda' }, e.message)); return; }
    const ids = new Set(est.datos.articulos.map((a) => a.id));
    for (const id of [...est.sel]) if (!ids.has(id)) est.sel.delete(id);
    pintar();
  }

  function pintar() {
    const d = est.datos; const puede = d.puede;
    const total = Object.values(d.cuentas).reduce((s, n) => s + n, 0);
    const chip = (val, txt, n, title) => el('button', { type: 'button', class: `ar-chip${est.cat === val ? ' activa' : ''}`, title: title || '', onclick: () => { est.cat = val; est.sel.clear(); cargar(); } }, txt, el('small', {}, ` ${n || 0}`));
    const todos = el('input', { type: 'checkbox', 'aria-label': 'Marcar todos', checked: d.articulos.length && d.articulos.every((a) => est.sel.has(a.id)), onchange: (ev) => { d.articulos.forEach((a) => (ev.target.checked ? est.sel.add(a.id) : est.sel.delete(a.id))); pintar(); } });
    const filas = d.articulos.map((a) => {
      const c = catDe(a.categoria_id);
      const sel = el('select', { disabled: !puede, 'aria-label': `Categoría de ${a.nombre}` },
        el('option', { value: '' }, '— sin categoría'), opcionesCat(d.categorias.filter((x) => x.activo || x.id === a.categoria_id), a.categoria_id));
      sel.addEventListener('change', async () => {
        try { await api('PUT', `/api/articulos/${a.id}`, { categoria_id: sel.value || null }); a.categoria_id = Number(sel.value) || null; a.categoria_manual = true; aviso('Categoría guardada'); cargarCuentas(); pintar(); } catch (e) { aviso(e.message); }
      });
      const maqs = (a.maquinas || []).map((id) => d.maquinas.find((m) => m.id === id)?.nombre).filter(Boolean);
      return el('tr', { class: est.sel.has(a.id) ? 'sel' : '' },
        el('td', {}, el('input', { type: 'checkbox', 'aria-label': `Marcar ${a.nombre}`, checked: est.sel.has(a.id), onchange: (ev) => { if (ev.target.checked) est.sel.add(a.id); else est.sel.delete(a.id); pintarBarra(); ev.target.closest('tr').classList.toggle('sel', ev.target.checked); } })),
        el('td', {}, el('div', { class: 'art-con-foto' }, window.s360.fotoArt(a.id, a.foto_id),
          el('div', {}, el('b', {}, a.nombre), el('small', {}, [a.tipo === 'herramienta' ? '🔧 herramienta' : null, a.familia, a.unidad].filter(Boolean).join(' · ')),
            puede ? el('span', { class: 'art-foto-acc' },
              el('label', { class: 'ghost mini boton', title: 'Poner una foto (del móvil o del ordenador)' }, a.foto_id ? '📷 cambiar' : '📷 foto',
                el('input', { type: 'file', accept: 'image/*', hidden: true, onchange: async (ev) => {
                  const f = ev.target.files[0]; if (!f) return;
                  try { const aid = await window.s360.subirArchivo(f); await api('PUT', `/api/catalogo/${a.id}/foto`, { archivo_id: aid }); window.s360.aviso('Foto puesta'); a.foto_id = aid; pintar(); } catch (e) { window.s360.aviso(e.message); }
                } })),
              a.foto_id ? el('button', { type: 'button', class: 'ghost mini', title: 'Quitar la foto', onclick: async () => { await api('PUT', `/api/catalogo/${a.id}/foto`, { archivo_id: null }); a.foto_id = null; pintar(); } }, '✕') : null) : null))),
        el('td', {}, sel, a.categoria_id && !a.categoria_manual ? el('small', { class: 'ar-auto', title: 'Puesta por el sistema según su familia y su nombre. Al cambiarla queda fija.' }, 'automática') : null),
        el('td', {}, c?.clave === 'repuesto' || maqs.length
          ? el('button', { type: 'button', class: 'ghost mini', disabled: !puede, onclick: () => elegirMaquinas(a) }, maqs.length ? `⚙ ${maqs.join(', ')}` : '＋ ¿De qué máquina?') : null),
        el('td', { class: 'n' }, a.n_prov ? el('button', { type: 'button', class: 'ghost mini', title: 'Quién lo vende y a qué precio', onclick: () => window.s360.proveedoresDe(a.id) }, `🏷 ${a.n_prov} proveedor${a.n_prov > 1 ? 'es' : ''}`) : null, [a.n_esc ? `${a.n_esc} escandallo${a.n_esc > 1 ? 's' : ''}` : null, a.n_docs ? `${a.n_docs} doc.` : null].filter(Boolean).join(' · ') || '—'));
    });
    est.caja.replaceChildren(
      el('div', { class: 'pr-barra' },
        buscador(),
        el('select', { 'aria-label': 'Tipo', onchange: (ev) => { est.tipo = ev.target.value; est.sel.clear(); cargar(); } },
          [['', 'Materiales y herramientas'], ['material', 'Solo materiales'], ['herramienta', 'Solo herramientas']].map(([v, t]) => el('option', { value: v, selected: est.tipo === v }, t))),
        el('span', { class: 'ayuda' }, d.articulos.length >= 600 ? 'Se ven los 600 primeros: busca para afinar' : `${d.articulos.length} artículo(s)`),
        puede ? el('button', { type: 'button', class: 'ghost', onclick: dlgCategorias }, '⚙ Categorías') : null),
      el('p', { class: 'ayuda' }, 'Para qué se usa cada artículo. El sistema los clasifica solo por su familia y su nombre (marcados «automática»); lo que cambies a mano queda fijo. Un consumible, EPI o repuesto que llega en una factura sin pedido ni proyecto se propone como gasto general. A los repuestos se les puede decir de qué máquina son.'),
      el('div', { class: 'ar-chips' }, chip('', 'Todas', total), d.categorias.filter((c) => c.activo && !c.padre_id).map((c) => chip(String(c.id), catTxt(c), subsDe(c.id).reduce((n, x) => n + (d.cuentas[x.id] || 0), d.cuentas[c.id] || 0), c.descripcion)), chip('sin', '❔ Sin categoría', d.cuentas.sin, 'Los que el sistema no ha sabido clasificar')),
      (() => {   // subcategorías de la categoría elegida (o de la de la subcategoría elegida)
        const actual = catDe(Number(est.cat)); const padre = actual?.padre_id || actual?.id;
        const subs = padre ? subsDe(padre).filter((x) => x.activo) : [];
        return subs.length ? el('div', { class: 'ar-chips ar-subchips' }, el('span', { class: 'ayuda' }, `${catDe(padre).nombre} ›`),
          chip(String(padre), 'Todas', subs.reduce((n, x) => n + (d.cuentas[x.id] || 0), d.cuentas[padre] || 0)),
          subs.map((x) => chip(String(x.id), x.nombre, d.cuentas[x.id], x.descripcion))) : null;
      })(),
      el('div', { id: 'ar-barra-sel' }),
      el('div', { class: 'tabla-scroll ar-lista' }, el('table', { class: 'pr-tabla ar-tabla' },
        el('thead', {}, el('tr', {}, el('th', {}, puede ? todos : ''), el('th', {}, 'Artículo'), el('th', {}, 'Categoría'), el('th', {}, 'Máquinas'), el('th', { class: 'n' }, 'Uso'))),
        el('tbody', {}, filas.length ? filas : el('tr', {}, el('td', { colspan: 5, class: 'ayuda' }, 'Nada con esos filtros.'))))));
    pintarBarra();
    const b = est.caja.querySelector('#ar-q'); if (est.foco) { b.focus(); b.setSelectionRange(b.value.length, b.value.length); est.foco = false; }
  }
  function buscador() {
    const i = el('input', { type: 'search', id: 'ar-q', placeholder: 'Buscar artículo o familia…', value: est.q, 'aria-label': 'Buscar artículo' });
    let t; i.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { est.q = i.value.trim(); est.foco = true; cargar(); }, 250); });
    return i;
  }
  async function cargarCuentas() {
    // las cuentas de las pestañas cambian al reclasificar: se recargan sin perder la lista
    const q = new URLSearchParams({ ...(est.q ? { q: est.q } : {}), ...(est.tipo ? { tipo: est.tipo } : {}), categoria: '-1' });
    try { const r = await api('GET', `/api/articulos?${q}`); est.datos.cuentas = r.cuentas; pintar(); } catch { /* sin más */ }
  }
  function pintarBarra() {
    const caja = est.caja.querySelector('#ar-barra-sel'); if (!caja) return;
    if (!est.sel.size || !est.datos.puede) { caja.replaceChildren(); caja.className = ''; return; }
    caja.className = 'ar-barra-sel';
    const sel = el('select', { 'aria-label': 'Nueva categoría' }, el('option', { value: '' }, 'Elige la categoría…'),
      opcionesCat(est.datos.categorias.filter((c) => c.activo)), el('option', { value: 'auto' }, '🔄 La que diga el sistema'), el('option', { value: 'ninguna' }, '— Sin categoría'));
    caja.replaceChildren(el('b', {}, `${est.sel.size} marcado(s)`), ' → ', sel,
      el('button', { type: 'button', class: 'primario', onclick: async () => {
        if (!sel.value) { sel.focus(); return; }
        try {
          await api('PUT', '/api/articulos/categoria', { ids: [...est.sel], categoria_id: sel.value === 'ninguna' ? null : sel.value });
          aviso(`${est.sel.size} artículo(s) cambiados`); est.sel.clear(); await cargar();
        } catch (e) { aviso(e.message); }
      } }, 'Aplicar'),
      el('button', { type: 'button', class: 'ghost', onclick: () => { est.sel.clear(); pintar(); } }, 'Quitar marcas'));
  }

  function elegirMaquinas(a) {
    const marcadas = new Set(a.maquinas || []);
    const q = el('input', { type: 'search', placeholder: 'Buscar máquina…' });
    const lista = el('div', { class: 'ar-maqs' });
    const pintarL = () => lista.replaceChildren(...est.datos.maquinas.filter((m) => !q.value || `${m.nombre} ${m.codigo || ''}`.toLowerCase().includes(q.value.toLowerCase())).map((m) =>
      el('label', {}, el('input', { type: 'checkbox', checked: marcadas.has(m.id), onchange: (ev) => (ev.target.checked ? marcadas.add(m.id) : marcadas.delete(m.id)) }), ` ${m.nombre}`, m.codigo ? el('small', { class: 'sub' }, ` ${m.codigo}`) : null)));
    q.addEventListener('input', pintarL); pintarL();
    const d = el('dialog', { class: 'dlg ce-dlg' }, el('h3', {}, `⚙ ¿De qué máquinas es «${a.nombre}»?`),
      el('p', { class: 'ayuda' }, 'Las máquinas y vehículos de Recursos. Sirve para saber qué repuestos tiene cada una.'), q, lista,
      el('div', { class: 'acciones' }, el('button', { type: 'button', class: 'ghost', onclick: () => d.close() }, 'Cancelar'),
        el('button', { type: 'button', class: 'primario', onclick: async () => {
          try { await api('PUT', `/api/articulos/${a.id}`, { maquinas: [...marcadas] }); a.maquinas = [...marcadas]; d.close(); pintar(); aviso('Guardado'); } catch (e) { aviso(e.message); }
        } }, 'Guardar')));
    d.addEventListener('close', () => d.remove());
    document.body.append(d); d.showModal(); q.focus();
  }

  /* Cómo se compra lo de una familia. El material no se compra como se mide: el acero va en barras de 6 ml y la
     chapa en formatos, así que pedir «818 ml» obliga al proveedor a traducirlo él. Va en la familia porque el
     largo es de la familia, no del artículo: son 1.377 artículos con la misma respuesta. */
  const FORMATOS_PED = { barra: 'En barras', chapa: 'En chapas', kg: 'Por kg', m2: 'Por m²', ud: 'Por unidades', a_medida: 'A medida (con despiece)' };
  const SOBRANTES_PED = { cobrar: 'se cobra entero (no se reutiliza)', retal: 'el trozo va al almacén como retal', merma: 'solo lo necesario más la merma' };
  function reglasTxt(c) {
    const r = c.reglas_pedido;
    if (!r) return c.padre_id && c.padre_reglas_pedido ? '↳ la de su categoría' : '— sin regla';
    if (r.formato === 'barra') return `Barras de ${String(r.largos_ml?.[0] ?? '?').replace('.', ',')} ml`;
    if (r.formato === 'chapa') return `Chapas ${r.formatos_chapa?.[0] ? r.formatos_chapa[0].join('×') : ''}`;
    return FORMATOS_PED[r.formato] || r.formato;
  }
  function dlgReglasPedido(c, onGuardar) {
    const r = c.reglas_pedido || {};
    const fmt2 = el('select', { 'aria-label': 'Formato' }, el('option', { value: '' }, '— sin regla (se pide como se mide)'),
      Object.entries(FORMATOS_PED).map(([k, t]) => el('option', { value: k, selected: k === r.formato }, t)));
    const largo = el('input', { type: 'number', step: '0.1', min: '0.5', max: '20', value: r.largos_ml?.[0] ?? '', placeholder: '6,5', 'aria-label': 'Largo de la barra en ml' });
    const chapa = el('input', { type: 'text', value: (r.formatos_chapa || []).map((x) => x.join('×')).join(' · ') || '', placeholder: '2500×1250 · 2000×1000', 'aria-label': 'Formatos de chapa en mm' });
    const minimo = el('input', { type: 'number', min: '0', step: '1', value: r.minimo || '', placeholder: '0', 'aria-label': 'Mínimo' });
    const multiplo = el('input', { type: 'number', min: '0', step: '1', value: r.multiplo || '', placeholder: '0', 'aria-label': 'Múltiplo' });
    const merma = el('input', { type: 'number', min: '0', max: '50', step: '0.5', value: r.merma_pct || '', placeholder: '0', 'aria-label': 'Merma %' });
    const sob = el('select', { 'aria-label': 'Qué pasa con el sobrante' }, el('option', { value: '' }, '— sin decidir'),
      Object.entries(SOBRANTES_PED).map(([k, t]) => el('option', { value: k, selected: k === r.sobrante }, t)));
    const filas = el('div', { class: 'ce-campos' });
    const pintarCampos = () => {
      const f = fmt2.value;
      filas.replaceChildren(
        f === 'barra' ? el('label', {}, el('span', {}, 'Largo de la barra (ml)'), largo) : null,
        f === 'chapa' ? el('label', { class: 'ancho' }, el('span', {}, 'Formatos (mm, el primero es el de serie)'), chapa) : null,
        f && f !== 'a_medida' ? el('label', {}, el('span', {}, 'Mínimo'), minimo) : null,
        f && f !== 'a_medida' ? el('label', {}, el('span', {}, 'Múltiplo'), multiplo) : null,
        f && f !== 'a_medida' ? el('label', {}, el('span', {}, 'Merma %'), merma) : null,
        f && f !== 'a_medida' ? el('label', { class: 'ancho' }, el('span', {}, 'El sobrante'), sob) : null);
    };
    fmt2.addEventListener('change', pintarCampos);
    const d = el('dialog', { class: 'dlg ce-dlg' }, el('h3', {}, `📦 Cómo se pide · ${c.nombre}`),
      el('p', { class: 'ayuda' }, 'Al pedir precio y al pedir, la cantidad se convierte a lo que el proveedor vende y se le enseñan las dos cosas: «137 barras de 6 ml (818 ml necesarios)». Sin regla, se pide tal cual se mide, que es lo de siempre.'),
      el('div', { class: 'ce-campos' }, el('label', { class: 'ancho' }, el('span', {}, 'Se compra'), fmt2)), filas,
      el('div', { class: 'acciones' }, el('button', { type: 'button', class: 'ghost', onclick: () => d.close() }, 'Cancelar'),
        el('button', { type: 'button', class: 'primario', onclick: async () => {
          const f = fmt2.value;
          if (!f) { await onGuardar(null); d.close(); return; }
          const body = { formato: f, minimo: Number(minimo.value) || 0, multiplo: Number(multiplo.value) || 0, merma_pct: Number(merma.value) || 0, sobrante: sob.value || null };
          if (f === 'barra') { const x = Number(String(largo.value).replace(',', '.')); if (!(x > 0)) { aviso('Pon el largo de la barra en ml'); return; } body.largos_ml = [x]; }
          if (f === 'chapa') {
            body.formatos_chapa = String(chapa.value).split(/[·,;]/).map((t) => t.trim().split(/[x×*]/i).map((n) => Number(String(n).trim())))
              .filter((x) => x.length === 2 && x[0] > 0 && x[1] > 0);
            if (!body.formatos_chapa.length) { aviso('Pon al menos un formato, como 2500×1250'); return; }
          }
          await onGuardar(body); d.close();
        } }, 'Guardar')));
    d.addEventListener('close', () => d.remove()); document.body.append(d); d.showModal(); pintarCampos();
  }

  async function dlgCategorias() {
    const conta = await api('GET', '/api/contabilidad').catch(() => null);
    const cuerpo = el('tbody');
    const fila = (c) => {
      const ico = el('input', { type: 'text', value: c.icono || '', maxlength: 8, class: 'ar-ico', 'aria-label': 'Icono' });
      const nom = el('input', { type: 'text', value: c.nombre, maxlength: 60, 'aria-label': 'Nombre' });
      const des = el('input', { type: 'text', value: c.descripcion || '', maxlength: 300, 'aria-label': 'Qué entra' });
      const imp = el('select', { 'aria-label': 'Su coste va' }, Object.entries(IMPUTAR).map(([k, t]) => el('option', { value: k, selected: k === c.imputar }, t)));
      const act = el('input', { type: 'checkbox', checked: c.activo, 'aria-label': 'Activa' });
      const pad = el('select', { 'aria-label': 'Dentro de', disabled: subsDe(c.id).length > 0, title: subsDe(c.id).length ? 'Tiene subcategorías: es una categoría principal' : '' },
        el('option', { value: '' }, '— principal'), est.datos.categorias.filter((x) => !x.padre_id && x.id !== c.id).map((x) => el('option', { value: x.id, selected: x.id === c.padre_id }, catTxt(x))));
      pad.addEventListener('change', async () => { await guardar({ padre_id: pad.value || null }); pintarCats(); });
      const cta = el('select', { 'aria-label': 'Cuenta de gasto' }, el('option', { value: '' }, c.padre_id ? '— la de su categoría' : '—'), (conta?.cuentas || []).filter((x) => x.activa && ['gasto', 'inmovilizado'].includes(x.tipo)).map((x) => el('option', { value: x.id, selected: x.id === c.cuenta_id }, `${x.codigo} ${x.nombre}`)));
      const cen = el('select', { 'aria-label': 'Centro de coste por defecto' }, el('option', { value: '' }, c.padre_id ? '— el de su categoría' : '— el del proyecto'), (conta?.centros || []).filter((x) => x.activo && x.base !== 'proyecto' && x.base !== 'vehiculo' && x.base !== 'maquinaria').map((x) => el('option', { value: x.id, selected: x.id === c.centro_id }, `${x.icono || ''} ${x.nombre}`)));
      cta.addEventListener('change', () => guardar({ cuenta_id: cta.value || null }));
      cen.addEventListener('change', () => guardar({ centro_id: cen.value || null }));
      const guardar = async (b) => { try { est.datos.categorias = await api('PUT', `/api/articulo-categorias/${c.id}`, b); aviso('Guardado'); } catch (e) { aviso(e.message); } };
      ico.addEventListener('change', () => guardar({ icono: ico.value }));
      nom.addEventListener('change', () => guardar({ nombre: nom.value }));
      des.addEventListener('change', () => guardar({ descripcion: des.value }));
      imp.addEventListener('change', () => guardar({ imputar: imp.value }));
      act.addEventListener('change', () => guardar({ activo: act.checked }));
      const ped = el('button', { type: 'button', class: 'ghost mini', title: 'Cómo se compra lo de esta familia: barras, chapas, a medida…',
        onclick: () => dlgReglasPedido(c, async (r) => { await guardar({ reglas_pedido: r }); pintarCats(); }) }, reglasTxt(c));
      return el('tr', { class: c.padre_id ? 'ar-sub' : '' }, el('td', {}, ico), el('td', {}, c.padre_id ? '↳ ' : '', nom), el('td', {}, pad), el('td', {}, des), el('td', {}, imp), el('td', {}, cta), el('td', {}, cen), el('td', {}, ped), el('td', {}, act));
    };
    const pintarCats = () => cuerpo.replaceChildren(...est.datos.categorias.map(fila));
    pintarCats();
    const nuevo = el('input', { type: 'text', placeholder: 'Nueva categoría (p. ej. Embalaje)', maxlength: 60 });
    const nuevoPadre = el('select', { 'aria-label': 'Dentro de' }, el('option', { value: '' }, 'Principal'), est.datos.categorias.filter((x) => !x.padre_id).map((x) => el('option', { value: x.id }, `dentro de ${catTxt(x)}`)));
    const d = el('dialog', { class: 'dlg ce-dlg ce-dlg-ancho' }, el('h3', {}, '⚙ Categorías de los artículos'),
      el('p', { class: 'ayuda' }, 'Una subcategoría va «dentro de» una principal y hereda su cuenta y su centro si no se le pone otro; las tarifas de proveedor crean solas la de su grupo (Ferretería › Aire comprimido y engrase). «Su coste va» es lo que se propone en Facturas y gastos para una línea sin pedido ni proyecto: al proyecto, a gasto general o a maquinaria. Una categoría desactivada deja de ofrecerse; sus artículos la conservan.'),
      el('table', { class: 'pr-tabla ar-cats' }, el('thead', {}, el('tr', {}, el('th', {}, 'Icono'), el('th', {}, 'Nombre'), el('th', {}, 'Dentro de'), el('th', {}, 'Qué entra'), el('th', {}, 'Su coste va'), el('th', {}, 'Cuenta contable'), el('th', {}, 'Centro por defecto'), el('th', {}, 'Cómo se pide'), el('th', {}, 'Activa'))), cuerpo),
      el('div', { class: 'acciones-fila ar-nueva' }, nuevo, nuevoPadre, el('button', { type: 'button', class: 'ghost', onclick: async () => {
        if (!nuevo.value.trim()) { nuevo.focus(); return; }
        try { await api('POST', '/api/articulo-categorias', { nombre: nuevo.value, padre_id: nuevoPadre.value || null }); est.datos.categorias = await api('GET', '/api/articulo-categorias'); pintarCats(); nuevo.value = ''; } catch (e) { aviso(e.message); }
      } }, '＋ Añadir')),
      el('div', { class: 'acciones' }, el('button', { type: 'button', class: 'primario', onclick: () => d.close() }, 'Cerrar')));
    d.addEventListener('close', () => { d.remove(); cargar(); });
    document.body.append(d); d.showModal();
  }

  window.s360Articulos = { abrir: (caja) => { est.caja = caja; caja.replaceChildren(el('p', { class: 'ayuda' }, 'Cargando…')); cargar().then(() => { if (new URLSearchParams(location.search).get('categorias')) dlgCategorias(); }); } };
})();
