/* s360_planificacion · pantalla Proyectos y OTs */
(() => {
  'use strict';

  const $ = (s) => document.querySelector(s);
  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k === 'value') n.value = v ?? '';
      else if (v !== false && v != null) n.setAttribute(k, v === true ? '' : v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };

  function toast(msg, error = false) {
    const t = toast._n = $('#toast') || toast._n;   // si se fue con un diálogo cerrado, se recupera
    (document.querySelector('dialog[open]') || document.body).append(t);
    t.textContent = msg;
    t.className = `toast ver${error ? ' error' : ''}`;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => (t.className = 'toast'), 2600);
  }

  async function api(metodo, url, cuerpo) {
    const r = await fetch(url, {
      method: metodo,
      headers: cuerpo ? { 'Content-Type': 'application/json' } : {},
      body: cuerpo ? JSON.stringify(cuerpo) : undefined,
      credentials: 'same-origin',
    });
    if (r.status === 401) { location.href = '/login.html'; throw new Error('No autenticado'); }
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || `Error ${r.status}`);
    if (data && data._deshacer) setTimeout(() => window.s360?.deshacer?.servidor(data._deshacer), 0);
    return data;
  }

  const PRIORIDADES = { 1: 'Urgente', 2: 'Alta', 3: 'Normal', 4: 'Baja' };
  const ESTADO_TAREA = { en_curso: 'En curso', hecha: 'Hecha' };
  const durTxt = (h) => `${String(h).replace('.', ',')}h`;
  const fechaCorta = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
  const hhmm = (h) => `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`;

  const estado = {
    usuario: null,
    catalogo: { areas: [], recursos: [], tipos: [], colores: [] },
    partidas: [],
    proyectos: [],
    proyectoId: null,
    ots: [],
    otId: null,
    ot: null,
  };
  const puedeEditar = () => window.s360.tiene('proyectos');

  // Recuerda la selección en la URL para que recargar no la pierda
  function guardarURL() {
    const q = new URLSearchParams();
    if (estado.proyectoId) q.set('p', estado.proyectoId);
    if (estado.otId) q.set('ot', estado.otId);
    history.replaceState(null, '', `${location.pathname}${q.toString() ? '?' + q : ''}`);
  }

  /* ---------- campo editable que guarda al salir ---------- */
  function campo({ etiqueta, valor, tipo = 'text', opciones, max, ancho, guardar, obligatorio, filas, placeholder, ayuda }) {
    const id = `c-${Math.random().toString(36).slice(2, 8)}`;
    let input;
    if (opciones) {
      input = el('select', { id }, Object.entries(opciones).map(([v, t]) =>
        el('option', { value: v, selected: String(v) === String(valor ?? '') }, t)));
    } else if (filas) {
      input = el('textarea', { id, rows: filas, maxlength: max });
      input.value = valor ?? '';
    } else {
      input = el('input', { id, type: tipo, maxlength: max, value: valor ?? '', placeholder: placeholder || null });
    }
    if (ayuda) input.title = ayuda;
    input.disabled = !puedeEditar();
    let previo = input.value;
    input.addEventListener('change', async () => {
      const v = input.value.trim();
      if (obligatorio && !v) { input.value = previo; return toast(`${etiqueta} es obligatorio`, true); }
      try { await guardar(v === '' ? null : v); previo = input.value; toast('Guardado'); }
      catch (e) { toast(e.message, true); input.value = previo; }
    });
    return el('div', { class: `campo${ancho ? ' ' + ancho : ''}` }, el('label', { for: id }, etiqueta), input);
  }

  /* ---------- proyectos ---------- */
  async function cargarProyectos() {
    estado.proyectos = await api('GET', '/api/proyectos');
    pintarProyectos();
  }

  const plano = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');   // sin tildes
  const coincide = (p, q) => { const t = plano(`${p.codigo} ${p.nombre} ${p.cliente} ${p.obra}`); return q.split(/\s+/).every((w) => t.includes(w)); };

  function pintarProyectos() {
    const escrito = $('#buscar-proyecto').value.trim(); const q = plano(escrito);
    const cerrados = $('#ver-cerrados').checked;
    const lista = estado.proyectos.filter((p) =>
      (cerrados || p.estado === 'activo' || p.id === estado.proyectoId) &&
      (!q || coincide(p, q)));
    // lo buscado que está cerrado y no se ve
    const ocultos = q && !cerrados ? estado.proyectos.filter((p) => !lista.includes(p) && coincide(p, q)).length : 0;
    const pie = [ocultos ? el('li', {}, el('button', { type: 'button', class: 'ghost mini', onclick: () => { $('#ver-cerrados').checked = true; pintarProyectos(); } }, `Ver también ${ocultos} cerrado${ocultos === 1 ? '' : 's'}`)) : null,
      q && !lista.length && puedeEditar() ? el('li', {}, el('button', { type: 'button', class: 'ghost mini', onclick: () => nuevoProyecto(escrito) }, `＋ Crear el proyecto «${escrito.slice(0, 40)}»`)) : null].filter(Boolean);

    $('#lista-proyectos').replaceChildren(...(lista.length ? lista.map((p) => el('li', {},
      el('button', {
        class: `item${p.id === estado.proyectoId ? ' sel' : ''}${p.estado === 'cerrado' ? ' cerrado' : ''}`,
        'aria-current': p.id === estado.proyectoId ? 'true' : false,
        onclick: () => elegirProyecto(p.id),
      },
        el('span', { class: 'item-tit' }, el('b', {}, p.codigo), ` ${p.nombre || ''}`, p.interno ? el('small', { class: 'item-interno', title: 'Proyecto interno: sus costes y horas van a su centro de coste' }, ' 🏢 interno') : null),
        el('span', { class: 'item-sub' },
          [p.interno ? null : p.cliente, `${p.ots_abiertas} OT abiertas${p.ots > p.ots_abiertas ? ` · ${p.ots - p.ots_abiertas} cerradas` : ''}`,
           p.estado === 'cerrado' ? 'cerrado' : null].filter(Boolean).join(' · ')),
        condPendientes(p) ? el('span', { class: 'item-sub aviso-cond' }, `⚠ ${condPendientes(p)} condición(es) previa(s) pendiente(s)`) : null,
        p.avance?.tareas ? el('span', { class: 'item-sub' }, window.s360.chipAvance(p.avance)) : null,
      ))) : [el('li', { class: 'ayuda' }, q ? 'Ningún proyecto coincide.' : 'Todavía no hay proyectos.')]), ...pie);
  }

  // Crear va en su propia ventana (24/12/2026: el cuadro del nombre se confundía con el de buscar). Avisa si ya hay uno parecido.
  function nuevoProyecto(nombre = '') {
    const parecidos = el('div', { class: 'pr-parecidos', 'aria-live': 'polite' });
    const caja = el('input', { type: 'text', name: 'nombre', required: true, maxlength: 120, value: nombre, autocomplete: 'off', placeholder: 'Por ejemplo: Barandillas edificio B' });
    const mirar = () => {
      const ws = plano(caja.value).split(/[^a-z0-9]+/).filter((w) => w.length >= 4);
      const r = ws.length ? estado.proyectos.map((p) => { const t = plano(`${p.nombre} ${p.cliente} ${p.obra}`); return { p, n: ws.filter((w) => t.includes(w)).length }; }).filter((x) => x.n >= Math.max(1, Math.ceil(ws.length / 2))).sort((a, b) => b.n - a.n).slice(0, 4) : [];
      parecidos.replaceChildren(...(r.length ? [el('p', { class: 'ayuda' }, '¿Es alguno de estos? Ya están creados:'), ...r.map(({ p }) => el('button', { type: 'button', class: 'ghost', onclick: () => { dlg.close(); elegirProyecto(p.id); } }, `${p.codigo} ${p.nombre || ''}${p.estado === 'cerrado' ? ' (cerrado)' : ''}`))] : []));
    };
    caja.addEventListener('input', mirar);
    const f = el('form', { onsubmit: async (ev) => {
      ev.preventDefault(); const b = f.querySelector('[type=submit]'); b.disabled = true;
      try {
        const p = await api('POST', '/api/proyectos', { nombre: caja.value });
        dlg.close(); $('#buscar-proyecto').value = ''; toast(`Proyecto ${p.codigo} creado`);
        await cargarProyectos(); await elegirProyecto(p.id);
      } catch (e) { toast(e.message, true); b.disabled = false; }
    } }, el('h2', {}, 'Nuevo proyecto'), el('label', {}, 'Nombre', caja), parecidos,
    el('p', { class: 'ayuda' }, 'El código se pone solo. El cliente, la obra y las partidas se rellenan después, en su ficha.'),
    el('div', { class: 'pr-pie' }, el('button', { type: 'button', class: 'ghost', onclick: () => dlg.close() }, 'Cancelar'), el('button', { type: 'submit', class: 'primario' }, 'Crear proyecto')));
    const dlg = el('dialog', { class: 'dlg-nuevo-proy', 'aria-label': 'Nuevo proyecto' }, f);
    dlg.addEventListener('close', () => dlg.remove()); document.body.append(dlg); dlg.showModal(); caja.focus(); mirar();
  }

  async function elegirProyecto(id) {
    estado.proyectoId = id;
    if (estado.ot && estado.ot.proyecto_id !== id) { estado.otId = null; estado.ot = null; pintarOT(); }
    guardarURL();
    pintarProyectos();
    pintarFichaProyecto();
    await cargarOTs();
  }

  // ⭐ prioridad del proyecto: calculada (con su desglose) y el ajuste a mano de Operaciones y Dirección
  async function pintarPrioridad(p) {
    let caja = document.getElementById('proyecto-prio');
    if (!caja) { caja = el('section', { id: 'proyecto-prio', class: 'pr-prio' }); $('#proyecto-campos').after(caja); }
    caja.replaceChildren();
    let r; try { r = await api('GET', `/api/proyectos/${p.id}/prioridad`); } catch { return; }
    if (!r.prioridad || estado.proyectoId !== p.id) return;
    caja.replaceChildren();   // si se ha pintado dos veces a la vez, no sale repetida
    const x = r.prioridad; const d = x.desglose;
    const st = { ajuste: x.ajuste?.tipo || '', motivo: x.ajuste?.motivo || '', hasta: x.ajuste?.hasta || '', bloquea: !!x.marcas.bloquea, nota: x.marcas.bloquea_nota || '', pen: !!x.marcas.penalizacion };
    const des = [['Margen hasta la entrega', d.margen.puntos, d.margen.entrega ? `${d.margen.margen ?? '—'} días de margen (${d.margen.horas} h pendientes)` : 'sin entrega'],
      ['Bloquea a otros', d.bloquea.puntos, [d.bloquea.marca ? 'marcado' : null, d.bloquea.reservado ? `${d.bloquea.reservado} reservado` : null].filter(Boolean).join(' · ')],
      ['Cliente u obra clave', d.cliente.puntos, d.cliente.penalizacion ? 'penalización' : d.cliente.prioritario ? 'cliente prioritario' : ''],
      ['Importe por ejecutar', d.importe.puntos, d.importe.pendiente != null ? `${Math.round(d.importe.pendiente / 1000)} k€` : '']];
    const guardarP = async (cuerpo) => {
      try { await api('PUT', `/api/proyectos/${p.id}/prioridad`, cuerpo); toast('Prioridad guardada'); pintarPrioridad(p); } catch (e) { toast(e.message, true); }
    };
    const selAj = el('select', { 'aria-label': 'Ajuste a mano' }, [['', 'Calculada'], ['+1', '▲ Subir un nivel'], ['-1', '▼ Bajar un nivel'], ['urgente', '🔴 Fijar urgente'], ['alta', '🟠 Fijar alta'], ['normal', '🔵 Fijar normal'], ['baja', '⚪ Fijar baja']]
      .map(([k, t]) => el('option', { value: k, selected: st.ajuste === k }, t)));
    const motivo = el('input', { type: 'text', placeholder: 'Motivo del ajuste', value: st.motivo, maxlength: 300 });
    const hasta = el('input', { type: 'date', value: st.hasta, title: 'Hasta cuándo (opcional)' });
    caja.append(
      el('div', { class: 'pr-prio-cab' }, el('b', {}, `⭐ Prioridad: ${x.icono} ${x.nombre}`), el('span', { class: 'ayuda' }, ` ${x.puntos} puntos${x.ajuste ? ` · calculada ${x.calculado}` : ''}`)),
      x.motivos.length ? el('p', { class: 'ayuda' }, x.motivos.join(' · ')) : null,
      el('table', { class: 'pr-prio-des' }, el('tbody', {}, des.map(([t, pts, det]) => el('tr', {}, el('td', {}, t), el('td', { class: 'ayuda' }, det), el('td', {}, String(pts)))))),
      r.puede_ajustar ? el('div', { class: 'pr-prio-aj' },
        selAj, motivo, hasta,
        el('button', { type: 'button', class: 'primario mini', onclick: () => guardarP({ ajuste: selAj.value || null, motivo: motivo.value, hasta: hasta.value || null }) }, 'Guardar ajuste')) : null,
      r.puede_ajustar ? el('div', { class: 'pr-prio-aj' },
        el('label', {}, el('input', { type: 'checkbox', checked: st.bloquea, onchange: (ev) => guardarP({ bloquea: ev.target.checked, bloquea_nota: st.nota }) }), ' Obra esperándonos / otros gremios detrás'),
        st.bloquea ? el('input', { type: 'text', placeholder: '¿A quién o qué bloquea?', value: st.nota, maxlength: 200, onchange: (ev) => guardarP({ bloquea: true, bloquea_nota: ev.target.value }) }) : null,
        el('label', {}, el('input', { type: 'checkbox', checked: st.pen, onchange: (ev) => guardarP({ penalizacion: ev.target.checked }) }), ' Penalización por retraso')) : null);
  }

  function pintarFichaProyecto() {
    const p = estado.proyectos.find((x) => x.id === estado.proyectoId);
    $('#proyecto-vacio').hidden = !!p;
    $('#proyecto-ficha').hidden = !p;
    if (!p) return;
    $('#proyecto-titulo').textContent = `${p.codigo} · ${p.nombre || ''}`;
    $('#proyecto-avance').replaceChildren(window.s360.chipAvance(p.avance) || '');
    let reu = $('#btn-reunion-proy'); if (!reu) { reu = el('a', { id: 'btn-reunion-proy', class: 'boton ghost', title: 'Convocar una reunión o visita de este proyecto: sus horas van al proyecto' }, '👥 Reunión'); $('#btn-partidas').before(reu); }
    reu.hidden = !p.expediente_id; reu.href = `/agenda.html?${new URLSearchParams({ exp: p.expediente_id || '', fase: 'proyecto', txt: `${p.codigo}${p.alias ? ` · ${p.alias}` : ''}` })}`;
    $('#proyecto-borrar').hidden = !puedeEditar();
    $('#form-ot').hidden = !puedeEditar() || p.estado === 'cerrado';

    const guardar = (k) => async (v) => {
      const r = await api('PATCH', `/api/proyectos/${p.id}`, { [k]: v });
      Object.assign(p, r);
      $('#proyecto-titulo').textContent = `${p.codigo} · ${p.nombre || ''}`;
      if (k === 'estado' || k === 'alias') pintarFichaProyecto();
      pintarProyectos();
    };
    $('#proyecto-campos').replaceChildren(
      campo({ etiqueta: 'Código', valor: p.codigo, max: 30, ancho: 'c1', obligatorio: true, guardar: guardar('codigo') }),
      campo({ etiqueta: 'Nombre', valor: p.nombre, max: 120, ancho: 'c3', obligatorio: true, guardar: guardar('nombre') }),
      campo({ etiqueta: `Alias${p.alias && p.alias_auto !== false ? ' (automático)' : ''}`, valor: p.alias, max: 40, ancho: 'c1', placeholder: 'de la obra y el cliente',
        ayuda: 'Cómo se le llama en el taller: sale en el cuadrante, la pizarra y el Gantt. Se calcula solo de la obra y el cliente; si lo escribes, queda fijo. Vacío = automático.', guardar: guardar('alias') }),
      elegirFicha(p, 'cliente'),
      elegirFicha(p, 'obra'),
      campo({ etiqueta: 'Notas', valor: p.notas, max: 2000, ancho: 'c3', filas: 2, guardar: guardar('notas') }),
      campo({ etiqueta: 'Estado', valor: p.estado, opciones: { activo: 'Activo', cerrado: 'Cerrado' }, ancho: 'c1', guardar: guardar('estado') }),
      // claves «u5» para que «nadie» quede el primero (las claves numéricas se ordenan antes)
      campo({ etiqueta: 'A cargo (responsable)', valor: p.responsable_id == null ? '' : `u${p.responsable_id}`, ancho: 'c3',
        opciones: { '': '— nadie —', ...Object.fromEntries([...(estado.responsables || []),
          ...(p.responsable_id && !(estado.responsables || []).some((u) => u.id === p.responsable_id) ? [{ id: p.responsable_id, nombre: p.responsable || 'otra persona' }] : [])].map((u) => [`u${u.id}`, u.nombre])) },
        ayuda: 'Quien lleva el proyecto. Si es encargado, ve sus obras y sus OT en el móvil y reparte su trabajo, sin marcar nada en Usuarios.',
        guardar: (v) => guardar('responsable_id')(v ? Number(String(v).slice(1)) : null) }),
    );
    if (!estado.responsables) api('GET', '/api/proyectos-responsables').then((r) => { estado.responsables = r; if (estado.proyectoId === p.id) pintarFichaProyecto(); }).catch(() => { estado.responsables = []; });
    pintarPrioridad(p);
    pintarObras(p);
    pintarCondiciones(p);
    let dp = $('#proyecto-planos');
    if (!dp) { dp = el('div', { id: 'proyecto-planos' }); $('#proyecto-condiciones').after(dp); }
    window.s360planos?.montar(dp, { proyecto_id: p.id, editar: puedePlanos(), toast });
    let dpp = $('#proyecto-presupuesto');
    if (!dpp) { dpp = el('div', { id: 'proyecto-presupuesto' }); dp.after(dpp); }
    window.s360presProyecto?.montar(dpp, { proyecto_id: p.id, toast });
    const im = p.ultima_importacion;
    $('#proyecto-importado').textContent = im
      ? im.origen?.sistema === 'paquete' ? `Tareas y horas pasadas del paquete de taller${im.origen.version ? ` rev. ${im.origen.version}` : ''} el ${fechaHoraTxt(im.creado)}${im.usuario ? ` por ${im.usuario}` : ''}.`
      : `Importado del ${im.origen?.sistema || 'compositor'} el ${fechaHoraTxt(im.creado)}${im.usuario ? ` por ${im.usuario}` : ''}${p.ref_externa ? ` · ref. ${p.ref_externa}` : ''}. Reimportar el archivo actualiza este proyecto.`
      : '';
  }

  const condPendientes = (p) => (p.condiciones || []).filter((c) => !c.cumplida).length;
  const fechaHoraTxt = (iso) => new Date(iso).toLocaleString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

  // Cliente y obra del proyecto: fichas propias (Proyectos › Clientes / Obras). Buscador para elegir, crear o quitar.
  async function recargarProyecto() {
    [estado.catalogo] = await Promise.all([api('GET', '/api/catalogo'), cargarProyectos()]);
    pintarFichaProyecto();
  }
  function elegirFicha(p, cual) {
    const esObra = cual === 'obra';
    const ficha = esObra ? p.obra_ficha : p.cliente_ficha;
    const editar = puedeEditar();
    const id = `c-${cual}-${p.id}`;
    const pop = el('div', { class: 'ficha-pop', hidden: true });
    const boton = el('button', {
      type: 'button', id, class: `ficha-sel${ficha ? '' : ' vacio'}`, disabled: !editar, 'aria-haspopup': 'listbox',
      onclick: () => (pop.hidden ? abrir() : cerrar()),
    }, el('span', { class: 'ficha-txt' }, ficha ? `${esObra ? '📍' : '👤'} ${ficha.nombre}${esObra && ficha.localidad ? ` · ${ficha.localidad}` : ''}` : (esObra ? '— Sin obra' : '— Sin cliente')),
    editar ? el('span', { class: 'ficha-caret', 'aria-hidden': 'true' }, '▾') : null);
    const enlace = ficha ? el('a', { class: 'ficha-ir', href: `/${esObra ? 'obras' : 'clientes'}.html?id=${ficha.id}`, title: 'Abrir su ficha' }, 'ficha ↗') : null;
    const cerrar = () => { pop.hidden = true; document.removeEventListener('pointerdown', fuera, true); };
    const fuera = (ev) => { if (!caja.contains(ev.target)) cerrar(); };
    const elegir = async (nuevoId) => {
      try { await api('PUT', `/api/proyectos/${p.id}/${cual}`, { [`${cual}_id`]: nuevoId }); toast(esObra ? (nuevoId ? 'Obra puesta' : 'Sin obra') : 'Cliente puesto'); cerrar(); await recargarProyecto(); }
      catch (e) { toast(e.message, true); }
    };
    async function abrir() {
      const q = el('input', { type: 'search', placeholder: esObra ? 'Buscar obra o dirección…' : 'Buscar cliente…', 'aria-label': 'Buscar' });
      const lista = el('div', { class: 'ficha-lista', role: 'listbox' });
      const alta = el('form', { class: 'ficha-alta', hidden: true });
      let t = null;
      const buscar = async () => {
        const txt = q.value.trim();
        const r = esObra ? (await api('GET', `/api/obras?vista=todas&q=${encodeURIComponent(txt)}`)).obras : await api('GET', `/api/clientes?q=${encodeURIComponent(txt)}`);
        lista.replaceChildren(...r.slice(0, 8).map((x) => el('button', { type: 'button', role: 'option', class: `ficha-op${ficha?.id === x.id ? ' sel' : ''}`, onclick: () => elegir(x.id) },
          el('b', {}, x.nombre), el('small', {}, esObra ? ` · ${x.direccion}${x.proyectos ? ` · ${x.proyectos} proyecto${x.proyectos > 1 ? 's' : ''}` : ''}` : `${x.cif ? ` · ${x.cif}` : ''}${x.activos ? ` · ${x.activos} activo${x.activos > 1 ? 's' : ''}` : ''}`))),
        el('button', { type: 'button', class: 'ficha-op nueva', onclick: () => {
          alta.hidden = false; lista.hidden = true;
          alta.replaceChildren(...[
            el('input', { name: 'nombre', placeholder: esObra ? 'Nombre (p. ej. Villa Binibeca)' : 'Nombre o razón social', maxlength: esObra ? 120 : 200, value: esObra ? '' : txt, required: !esObra }),
            esObra ? el('input', { name: 'direccion', placeholder: 'Dirección (obligatoria)', maxlength: 300, required: true, value: txt }) : null,
            el('div', { class: 'ficha-alta-bot' }, el('button', { type: 'submit', class: 'primario mini' }, esObra ? 'Crear obra' : 'Crear cliente'),
              el('button', { type: 'button', class: 'ghost mini', onclick: () => { alta.hidden = true; lista.hidden = false; } }, 'Volver')),
            el('small', { class: 'ayuda' }, 'El resto de datos, en su ficha.')].filter(Boolean));
          alta.querySelector('input').focus();
        } }, el('b', {}, esObra ? '＋ Crear obra nueva' : `＋ Crear cliente${txt ? ` «${txt}»` : ''}`)),
        el('button', { type: 'button', class: 'ficha-op quitar', onclick: () => elegir(null) },
          el('b', {}, esObra ? '— Sin obra' : '— Sin cliente'), el('small', {}, esObra ? ' · trabajo solo de taller o venta (no sale fila de obra en el cuadrante)' : '')));
      };
      alta.onsubmit = async (ev) => {
        ev.preventDefault();
        const f = new FormData(alta);
        try {
          await api('POST', esObra ? '/api/obras' : '/api/clientes', { ...Object.fromEntries(f), proyecto_id: p.id });
          toast(esObra ? 'Obra creada' : 'Cliente creado'); cerrar(); await recargarProyecto();
        } catch (e) { toast(e.message, true); }
      };
      q.oninput = () => { clearTimeout(t); t = setTimeout(buscar, 200); };
      pop.replaceChildren(q, lista, alta);
      pop.hidden = false;
      document.addEventListener('pointerdown', fuera, true);
      await buscar(); q.focus();
    }
    const caja = el('div', { class: 'campo c4 ficha-campo' }, el('label', { for: id }, esObra ? 'Obra' : 'Cliente'), el('div', { class: 'ficha-fila' }, boton, enlace), pop);
    return caja;
  }
  // Debajo: dónde es la obra, su contacto y si tiene más proyectos
  function pintarObras(p) {
    const o = p.obra_ficha;
    $('#proyecto-obras').replaceChildren(...(o ? [
      el('div', { class: 'obra-resumen' },
        el('span', {}, `📍 ${o.direccion}`),
        o.contacto || o.telefono ? el('span', {}, ` · contacto en obra ${[o.contacto, o.telefono].filter(Boolean).join(' ')}`) : null,
        o.acceso ? el('span', {}, ` · ${o.acceso}`) : null,
        o.otros ? el('a', { class: 'obra-otros', href: `/obras.html?id=${o.id}` }, ` · otros ${o.otros} proyecto${o.otros > 1 ? 's' : ''} en esta obra`) : null),
    ] : [el('p', { class: 'ayuda' }, 'Sin obra: no tiene fila de obra en el cuadrante. Si hay trabajo en el sitio del cliente, elige o crea su obra arriba.')]),
    window.s360.tiene('certificar') || window.s360.tiene('costes')
      ? el('a', { class: 'boton ghost mini', href: `/certificaciones.html?proyecto=${p.id}`, title: 'Certificaciones de este proyecto: preparar, aprobar, factura y cobro' }, '📑 Certificaciones') : null);
  }

  // Condiciones previas: lo que hay que confirmar antes de ejecutar (pago, RAL, pilares…)
  function pintarCondiciones(p) {
    const caja = $('#proyecto-condiciones');
    const editar = puedeEditar();
    const lista = p.condiciones || [];
    caja.hidden = !lista.length && !editar;
    const recargar = async () => { await cargarProyectos(); pintarFichaProyecto(); };
    const pend = condPendientes(p);
    caja.replaceChildren(
      el('div', { class: 'cond-cab' }, el('h3', {}, 'Condiciones previas'),
        el('span', { class: pend ? 'cond-pend' : 'ayuda' }, lista.length ? (pend ? `${pend} pendiente${pend > 1 ? 's' : ''}` : '✓ todas cumplidas') : 'ninguna')),
      lista.length ? el('ul', {}, lista.map((c) => el('li', { class: c.cumplida ? 'cumplida' : '' },
        el('label', {},
          el('input', {
            type: 'checkbox', checked: c.cumplida, disabled: !editar,
            onchange: async (ev) => {
              try { await api('PATCH', `/api/condiciones/${c.id}`, { cumplida: ev.target.checked }); await recargar(); }
              catch (e) { toast(e.message, true); }
            },
          }),
          ` ${c.texto}`),
        c.cumplida && c.cumplida_en ? el('span', { class: 'ayuda' }, ` · ${fechaHoraTxt(c.cumplida_en).slice(0, 10)}${c.cumplida_por ? ' · ' + c.cumplida_por : ''}`) : null,
        editar ? el('button', {
          type: 'button', class: 'ghost borrar mini', 'aria-label': `Quitar «${c.texto}»`, title: 'Quitar',
          onclick: async () => { try { await api('DELETE', `/api/condiciones/${c.id}`); await recargar(); } catch (e) { toast(e.message, true); } },
        }, '✕') : null))) : '',
      editar ? el('form', {
        class: 'alta cond-alta',
        onsubmit: async (ev) => {
          ev.preventDefault();
          const i = ev.target.texto;
          try { await api('POST', `/api/proyectos/${p.id}/condiciones`, { texto: i.value }); await recargar(); $('#proyecto-condiciones input[name=texto]')?.focus(); }
          catch (e) { toast(e.message, true); }
        },
      }, el('input', { name: 'texto', placeholder: 'Nueva condición (p. ej. RAL confirmado por el cliente)', maxlength: 200, required: true, 'aria-label': 'Nueva condición previa' }),
      el('button', { type: 'submit' }, 'Añadir')) : '',
    );
  }

  /* ---------- OTs del proyecto ---------- */
  async function cargarOTs() {
    if (!estado.proyectoId) return;
    [estado.ots, estado.partidas] = await Promise.all([
      api('GET', `/api/ordenes?proyecto_id=${estado.proyectoId}`),
      api('GET', `/api/partidas?proyecto_id=${estado.proyectoId}`),
    ]);
    pintarSelectorPartida();
    pintarOTs();
  }

  const nombrePartida = (pa) => (pa ? `${pa.codigo ? pa.codigo + ' · ' : ''}${pa.nombre}` : 'Sin partida');

  // Selector de partida del formulario «Crear OT»
  function pintarSelectorPartida() {
    const sel = $('#form-ot select[name=partida_id]');
    const previo = sel.value;
    sel.replaceChildren(
      ...estado.partidas.map((pa) => el('option', { value: pa.id }, nombrePartida(pa))),
      el('option', { value: '' }, 'Sin partida'));
    if ([...sel.options].some((o) => o.value === previo)) sel.value = previo;
  }

  // ▸/▾ partidas plegables: se recuerda por proyecto (la OT abierta despliega siempre su partida)
  const clavePleg = () => `s360.proy-plegadas-${estado.proyectoId}`;
  const plegadas = () => { try { return new Set(JSON.parse(localStorage.getItem(clavePleg()) || '[]')); } catch { return new Set(); } };
  function plegar(k, si) {
    const p = plegadas(); if (si) p.add(k); else p.delete(k);
    try { localStorage.setItem(clavePleg(), JSON.stringify([...p])); } catch { /* sin almacenamiento */ }
    pintarOTs();
  }

  function pintarOTs() {
    const ul = $('#lista-ots');
    if (!estado.ots.length && !estado.partidas.length) {
      ul.replaceChildren(el('li', { class: 'ayuda' }, 'Este proyecto todavía no tiene partidas ni OTs.'));
      return;
    }
    // una cabecera por partida (aunque esté vacía) y, al final, las OTs sin partida
    const grupos = estado.partidas.map((pa) => ({ pa, ots: estado.ots.filter((o) => o.partida_id === pa.id) }));
    const sueltas = estado.ots.filter((o) => !o.partida_id);
    if (sueltas.length) grupos.push({ pa: null, ots: sueltas });
    const pleg = plegadas();
    const todas = grupos.map(({ pa }) => (pa ? String(pa.id) : 'sueltas'));
    const barra = grupos.length > 1 ? el('li', { class: 'gp-barra' },
      el('button', { type: 'button', class: 'ghost mini', onclick: () => { try { localStorage.setItem(clavePleg(), JSON.stringify(todas)); } catch { /* */ } pintarOTs(); } }, '▸ Plegar todas'),
      el('button', { type: 'button', class: 'ghost mini', onclick: () => { try { localStorage.removeItem(clavePleg()); } catch { /* */ } pintarOTs(); } }, '▾ Desplegar todas')) : null;
    ul.replaceChildren(...[barra].filter(Boolean), ...grupos.flatMap(({ pa, ots }) => {
      const k = pa ? String(pa.id) : 'sueltas';
      const plegada = pleg.has(k) && !ots.some((o) => o.id === estado.otId);
      const flecha = el('button', { type: 'button', class: 'ghost gp-flecha', 'aria-expanded': String(!plegada),
        'aria-label': `${plegada ? 'Desplegar' : 'Plegar'} ${nombrePartida(pa)}`, onclick: () => plegar(k, !plegada) }, plegada ? '▸' : '▾');
      return [
      el('li', { class: `grupo-partida${plegada ? ' plegada' : ''}` },
        el('span', { class: 'gp-nom' }, flecha, el('span', { class: 'gp-titulo', onclick: () => plegar(k, !plegada) }, nombrePartida(pa)), pa?.baja_presupuesto ? el('span', { class: 'baja-txt' }, ' · ya no está en el presupuesto') : null),
        pa ? el('span', { class: 'gp-mat' },
          el('button', { type: 'button', class: 'ghost mini', title: 'Escandallo: materiales de la partida (técnico)',
            onclick: () => window.s360mat.escandallo({ partida: pa, alCerrar: cargarOTs }) }, '📋 Escandallo', pa.n_escandallo ? el('span', { class: 'llv-n' }, String(pa.n_escandallo)) : null),
          el('button', { type: 'button', class: 'ghost mini', title: 'Piezas de la partida (tramos, ventanas, paños): qué está fabricado, montado y certificado',
            onclick: () => piezasPartida(pa) }, '🧱 Piezas', pa.n_piezas ? el('span', { class: 'llv-n' }, `${pa.n_piezas_montadas}/${pa.n_piezas}`) : null),
          el('a', { class: 'boton ghost mini', href: `/asignar.html?partida=${pa.id}`,
            title: pa.sin_asignar ? `${pa.sin_asignar} material(es) del escandallo sin asignar a tareas` : 'Asignar materiales y herramientas a las tareas' },
          '🧩 Asignar', pa.sin_asignar ? el('span', { class: 'llv-n aviso' }, `⚠ ${pa.sin_asignar}`) : null),
          window.s360.tiene?.('planificar') && ots.some((o) => o.estado !== 'cerrada')
            ? el('a', { class: 'boton ghost mini', href: `/gantt.html?partida=${pa.id}&planificar=1`, title: 'Planificar de una vez todas las OTs de esta partida (propuesta en el Gantt)' }, '🗓 Planificar') : null) : null,
        el('span', { class: 'gp-sub' }, [
          `${ots.length} OT`,
          pa?.horas ? `${durTxt(pa.horas_planificadas)}/${durTxt(pa.horas)}` : null,
        ].filter(Boolean).join(' · '), pa ? window.s360.chipAvance(pa.avance, { compacto: true }) : null)),
      ...(plegada ? [] : ots.length ? ots.map(itemOT) : [el('li', { class: 'ayuda vacia' }, 'Sin OTs todavía')]),
    ]; }));
  }

  /* ---------- 🧱 Piezas de una partida: tramos, ventanas, paños… lo que se monta por trozos y se certifica según lo puesto ---------- */
  async function piezasPartida(pa) {
    const q = (n) => String(Math.round((Number(n) || 0) * 100) / 100).replace('.', ',');
    const d = el('dialog', { class: 'dlg-piezas' });
    const cerrar = () => { d.close(); d.remove(); cargarOTs(); };
    const hacer = async (f, ok) => { try { const r = await f(); if (ok) toast(ok); return r; } catch (e) { toast(e.message, true); return null; } };
    const pintar = async (datos) => {
      const D = datos || await hacer(() => api('GET', `/api/partidas/${pa.id}/piezas`));
      if (!D) return;
      const R = D.resumen; const ud = D.unidad; const tope = Math.max(D.contratado || 0, R.total) || 1;
      const pct = (v) => `${Math.min(100, (v / tope) * 100)}%`;
      const corto = (m) => String(m).replace(/^[0-9A-Z]+-(?=[A-Z]+\d+$)/, '');
      const estSel = (z) => el('select', { 'aria-label': `Estado de ${corto(z.marca)}`, disabled: !!z.cert_id, onchange: async (ev) => {
        const r = await hacer(() => api('POST', `/api/piezas/${z.id}/estado`, { estado: ev.target.value }));
        pintar(r ? null : undefined);
      } }, Object.entries(D.estados).map(([k, t]) => el('option', { value: k, selected: k === z.estado, disabled: k === 'en_obra' && !z.entrega_id }, t)));
      const campo = (z, k, tipo, ph) => el('input', { type: tipo, value: z[k] ?? '', placeholder: ph, disabled: !!z.cert_id && k === 'medida', class: `pz-${k}`,
        onchange: async (ev) => { const r = await hacer(() => api('PUT', `/api/piezas/${z.id}`, { [k]: ev.target.value })); if (r) pintar(); } });
      d.replaceChildren(
        el('div', { class: 'dlg-cab' }, el('h3', {}, `🧱 Piezas · ${D.partida.codigo ? `${D.partida.codigo} ` : ''}${D.partida.nombre}`),
          el('button', { type: 'button', class: 'ghost', onclick: cerrar }, 'Cerrar')),
        ...(R.n ? [
          el('div', { class: 'pz-res' },
            el('b', {}, `${q(R.montada)} de ${q(D.contratado ?? R.total)} ${ud} montados`),
            ` · ${R.n_montadas} de ${R.n} piezas`, R.certificada ? ` · ${q(R.certificada)} ${ud} certificados` : '',
            D.contratado && Math.abs(R.total - D.contratado) > 0.001 ? el('span', { class: R.total > D.contratado ? 'pz-mal' : 'pz-ojo' }, ` · las piezas suman ${q(R.total)} ${ud}${R.total > D.contratado ? ': más que lo contratado (modificado)' : ''}`) : null),
          el('div', { class: 'pz-barra', title: 'Certificado · montado · fabricado o en obra' },
            el('i', { class: 'c', style: `width:${pct(R.certificada)}` }), el('i', { class: 'm', style: `width:${pct(R.montada - R.certificada)}` }),
            el('i', { class: 'f', style: `width:${pct(Math.max(0, R.fabricada - R.montada))}` })),
          el('table', { class: 'pz-tabla' },
            el('thead', {}, el('tr', {}, el('th', {}, 'Pieza'), el('th', {}, 'Dónde va'), el('th', {}, `Medida (${ud})`), el('th', {}, 'Estado'), el('th', {}, 'Tareas · previsto'), el('th', {}, 'Montada'), el('th', {}, ''))),
            el('tbody', {}, D.piezas.map((z) => el('tr', { class: z.estado === 'montada' ? 'ok' : '' },
              el('td', {}, el('b', {}, corto(z.marca))),
              el('td', {}, campo(z, 'ubicacion', 'text', 'Escalera A, planta 1…')),
              el('td', {}, campo(z, 'medida', 'number', '0')),
              el('td', {}, estSel(z)),
              el('td', { class: 'pz-tareas' },
                (z.tareas || []).map((t) => el('span', { class: `pz-t ${t.estado}`, title: `${t.codigo} ${t.nombre}${t.hecho_en ? `\n✔ Hecho el ${fechaCorta(String(t.hecho_en).slice(0, 10))}${t.hecho_por ? ` por ${t.hecho_por}` : ''}` : ''}\nAl terminarla: ${t.paso === 'planos' ? 'planos hechos (no cambia el estado)' : D.estados[t.paso] || t.paso}${t.desde ? `\nPlanificada: ${fechaCorta(t.desde)}${t.hasta && t.hasta !== t.desde ? ` → ${fechaCorta(t.hasta)}` : ''}` : '\nSin planificar'}` },
                  `${t.hecho_en ? '✔ ' : ''}${t.paso === 'montada' ? '🔧' : t.paso === 'tratada' ? '🎨' : t.paso === 'planos' ? '📐' : '🏭'} ${t.codigo}${t.desde ? ` · ${fechaCorta(t.desde).slice(0, 5)}` : ''}`,
                  z.cert_id ? null : el('button', { type: 'button', class: 'x', title: 'Quitar esta pieza de la tarea', onclick: async () => {
                    const r = await hacer(() => api('PUT', `/api/tareas/${t.id}/piezas`, { ids: (D.tareas.find((x) => x.id === t.id)?.pieza_ids || []).filter((x) => x !== z.id) })); if (r) pintar(r);
                  } }, '×'))),
                z.cert_id || !D.tareas.length ? null : el('select', { class: 'pz-add-t', 'aria-label': `Añadir ${corto(z.marca)} a una tarea`, onchange: async (ev) => {
                  const t = D.tareas.find((x) => x.id === Number(ev.target.value)); if (!t) return;
                  const r = await hacer(() => api('PUT', `/api/tareas/${t.id}/piezas`, { ids: [...new Set([...(t.pieza_ids || []), z.id])] })); if (r) pintar(r);
                } }, el('option', { value: '' }, '＋ tarea…'), D.tareas.filter((t) => !(z.tareas || []).some((x) => x.id === t.id))
                  .map((t) => el('option', { value: t.id }, `${t.codigo} ${t.nombre.slice(0, 40)}`)))),
              el('td', {}, z.montada_en ? fechaCorta(String(z.montada_en).slice(0, 10)) : ''),
              el('td', {}, z.cert_id ? el('span', { class: 'pz-cert', title: 'Ya certificada' }, `✔ ${z.cert_codigo || 'certificada'}`)
                : el('button', { type: 'button', class: 'ghost mini', title: 'Quitar la pieza', onclick: async () => {
                  if (!confirm(`¿Quitar ${corto(z.marca)}?`)) return;
                  if (await hacer(() => api('DELETE', `/api/piezas/${z.id}`))) pintar();
                } }, '✕')))))),
          (() => {
            // planificar por piezas: partir una tarea sin empezar ni planificar en una por pieza (horas según la medida)
            // solo las piezas que aún no tienen una tarea de ese mismo paso (taller, pintura o montaje)
            const sinPaso = (paso) => D.piezas.filter((z) => z.medida > 0 && z.estado !== 'montada' && !(z.tareas || []).some((x) => x.paso === paso));
            const libres = D.tareas.filter((t) => t.estado === 'pendiente' && !t.desde && !(t.pieza_ids || []).length && sinPaso(t.paso).length >= 2);
            if (!libres.length) return null;
            const pend = sinPaso(libres.find((t) => t.paso === 'montada')?.paso || libres[0].paso);
            const sel = el('select', { 'aria-label': 'Tarea a partir' }, libres.map((t) => el('option', { value: t.id, selected: t.paso === 'montada' }, `${t.codigo} ${t.nombre.slice(0, 50)} · ${String(t.horas).replace('.', ',')} h`)));
            return el('div', { class: 'pz-plan' }, el('b', {}, '🗓 Planificar por piezas: '), sel,
              el('button', { type: 'button', class: 'primario mini', title: 'La tarea se parte en una por pieza, con las horas repartidas según la medida; cada una se planifica por su lado', onclick: async () => {
                const t = libres.find((x) => x.id === Number(sel.value)); const pend = sinPaso(t.paso);
                if (!confirm(`¿Partir «${t.nombre}» (${String(t.horas).replace('.', ',')} h) en ${pend.length} tareas, una por pieza (${pend.map((z) => corto(z.marca)).join(', ')}), con las horas según la medida?`)) return;
                const r = await hacer(() => api('POST', `/api/tareas/${t.id}/por-piezas`, { piezas: pend.map((z) => z.id) }), `${pend.length} tareas: ya puedes planificarlas por separado`);
                if (r) { pintar(r); cargarOTs(); }
              } }, '➗ Una tarea por pieza'));
          })(),
          el('div', { class: 'pz-acc' },
            el('button', { type: 'button', class: 'ghost', onclick: async () => { const r = await hacer(() => api('POST', `/api/partidas/${pa.id}/piezas`, { piezas: [{ medida: 0 }] })); if (r) pintar(r); } }, '＋ Pieza'),
            window.s360.tiene?.('planificar') ? el('a', { class: 'boton ghost', href: `/gantt.html?partida=${pa.id}&planificar=1`, title: 'Planificar las tareas de esta partida' }, '🗓 Planificar') : null,
            el('a', { class: 'boton ghost', href: `/certificaciones.html?proyecto=${D.partida.proyecto_id}`, title: 'La certificación por medición propone lo montado y no certificado' }, '📑 Certificar'),
            el('a', { class: 'boton ghost', href: `/inventario.html?vista=piezas&proyecto=${D.partida.proyecto_id}`, title: 'Etiquetas, albaranes de entrega, fotos y dossier' }, '🏷 Etiquetas y albaranes')),
          el('p', { class: 'ayuda' }, D.partida.traza
            ? 'Proyecto con trazabilidad EN 1090: para marcar montada, la pieza tiene que llegar a obra con un albarán de entrega (Inventario › Piezas y entregas).'
            : 'Marca cada pieza al fabricarla y al montarla (también desde el móvil, en su ficha), o enlázala a sus tareas: al terminar la tarea en el parte, la pieza avanza sola (🏭 taller → soldada, 🎨 pintura → tratada, 🔧 montaje → montada). La certificación de esta partida propone la medida de las piezas montadas y aún sin certificar.'),
        ] : [
          el('p', {}, 'Divide la partida en las piezas que se fabrican y se montan por separado (tramos de barandilla, ventanas, paños…). Así ves qué está puesto y certificas por lo montado.'),
          el('div', { class: 'pz-acc' },
            el('button', { type: 'button', class: 'primario', title: 'Una pieza por cada línea de medición del presupuesto («Escalera A: 18 ml»)', onclick: async () => { const r = await hacer(() => api('POST', `/api/partidas/${pa.id}/piezas`, { desde: 'presupuesto' }), 'Piezas creadas desde el presupuesto'); if (r) pintar(r); } }, '📐 Sacarlas de la medición del presupuesto'),
            el('button', { type: 'button', class: 'ghost', onclick: async () => {
              const n = prompt('¿En cuántas piezas iguales?', '4'); if (!n) return;
              const r = await hacer(() => api('POST', `/api/partidas/${pa.id}/piezas`, { partir: Number(n) })); if (r) pintar(r);
            } }, '➗ Partir en partes iguales'),
            el('button', { type: 'button', class: 'ghost', onclick: async () => { const r = await hacer(() => api('POST', `/api/partidas/${pa.id}/piezas`, { piezas: [{ medida: 0 }] })); if (r) pintar(r); } }, '＋ Una a una')),
          el('p', { class: 'ayuda' }, 'Opcional: una partida sin piezas se sigue certificando como hasta ahora.'),
        ]).filter(Boolean));
    };
    d.addEventListener('cancel', (ev) => { ev.preventDefault(); cerrar(); });
    document.body.append(d); d.showModal();
    await pintar();
  }

  function itemOT(o) {
    return el('li', {},
      el('button', {
        class: `item ot${o.id === estado.otId ? ' sel' : ''}${o.estado === 'cerrada' ? ' cerrado' : ''}`,
        style: `--c:${o.color}`, 'aria-current': o.id === estado.otId ? 'true' : false,
        onclick: () => elegirOT(o.id),
      },
        el('span', { class: 'item-tit' }, el('span', { class: 'punto', 'aria-hidden': 'true' }), el('b', {}, o.codigo), ` ${o.titulo}`),
        el('span', { class: 'item-sub' }, [
          PRIORIDADES[o.prioridad],
          o.fecha_entrega && `entrega ${fechaCorta(o.fecha_entrega)}`,
          `${o.tareas} tareas`,
          o.horas ? `${durTxt(o.horas_planificadas)}/${durTxt(o.horas)} planificadas` : null,
          o.horas_planificadas > o.horas ? `+${durTxt(+(o.horas_planificadas - o.horas).toFixed(2))} sobre lo estimado` : null,
          o.estado === 'cerrada' ? 'cerrada' : null,
        ].filter(Boolean).join(' · ')),
        o.avance?.tareas ? el('span', { class: 'item-sub' }, window.s360.chipAvance(o.avance)) : null,
        o.estado !== 'cerrada' ? situacionOT(o.situacion, true) : null,
        o.baja_presupuesto ? el('span', { class: 'item-sub baja-txt' }, 'Ya no está en el presupuesto (se conserva por tener planificación)') : null,
        o.tareas ? el('span', { class: 'barra', title: `${o.horas_planificadas}h planificadas de ${o.horas}h · ${o.hechas} de ${o.tareas} tareas hechas` },
          el('span', { class: 'b-plan', style: `width:${o.horas ? (o.horas_planificadas / o.horas) * 100 : 0}%` }),
          el('span', { class: 'b-hecha', style: `width:${(o.hechas / o.tareas) * 100}%` })) : null,
      ));
  }

  async function elegirOT(id) {
    estado.otId = id;
    guardarURL();
    pintarOTs();
    await cargarOT();
  }

  /* ---------- OT seleccionada ---------- */
  async function cargarOT() {
    if (!estado.otId) { estado.ot = null; return pintarOT(); }
    try { estado.ot = await api('GET', `/api/ordenes/${estado.otId}`); }
    catch (e) { estado.ot = null; estado.otId = null; guardarURL(); toast(e.message, true); }
    pintarOT();
  }

  async function refrescarOT() {
    await Promise.all([cargarOT(), cargarOTs(), cargarProyectos()]);
  }

  function pintarOT() {
    const o = estado.ot;
    $('#ot-vacio').hidden = !!o;
    $('#ot-ficha').hidden = !o;
    if (!o) return;
    const editar = puedeEditar();
    $('#ot-titulo').textContent = `${o.codigo} · ${o.titulo}`;
    $('#ot-titulo').style.color = o.color;
    $('#ot-borrar').hidden = !editar;
    $('#form-tarea').hidden = !editar || o.estado === 'cerrada';
    const primeraFecha = o.lista_tareas.map((t) => t.primera_fecha).filter(Boolean).sort()[0];
    $('#ot-tablero').href = primeraFecha ? `/?fecha=${primeraFecha}&ot=${o.id}` : `/?ot=${o.id}`;


    const guardar = (k) => async (v) => {
      await api('PATCH', `/api/ordenes/${o.id}`, { [k]: v });
      await refrescarOT();
    };
    const proyectos = Object.fromEntries(estado.proyectos.map((p) => [p.id, `${p.codigo} · ${p.nombre || ''}`]));

    const colores = el('div', { class: 'campo c3' }, el('span', { class: 'etq' }, 'Color en el cuadrante'),
      el('div', { class: 'colores', role: 'radiogroup', 'aria-label': 'Color' }, estado.catalogo.colores.map((c) =>
        el('button', {
          type: 'button', class: `color${c === o.color ? ' sel' : ''}`, style: `--c:${c}`, role: 'radio',
          'aria-checked': c === o.color ? 'true' : 'false', 'aria-label': c, disabled: !editar,
          onclick: () => guardar('color')(c).then(() => toast('Guardado')).catch((e) => toast(e.message, true)),
        }))));

    $('#ot-campos').replaceChildren(
      // con proyecto, el código es automático (nº de proyecto . OT): no se edita; el anterior queda como referencia
      o.proyecto_id
        ? el('div', { class: 'campo c1' }, el('label', {}, 'Código'),
          el('div', { class: 'cod-auto', title: `Automático: proyecto ${o.proyecto_codigo || ''}, OT nº ${String(o.codigo).split('.').pop()}${o.codigo_antiguo ? `\nCódigo anterior: ${o.codigo_antiguo}` : ''}` },
            el('span', { class: 'cod-chip' }, o.codigo), o.codigo_antiguo ? el('small', {}, ` antes ${o.codigo_antiguo}`) : null))
        : campo({ etiqueta: 'Código', valor: o.codigo, max: 30, ancho: 'c1', obligatorio: true, guardar: guardar('codigo') }),
      campo({ etiqueta: 'Título', valor: o.titulo, max: 120, ancho: 'c3', obligatorio: true, guardar: guardar('titulo') }),
      campo({ etiqueta: 'Proyecto', valor: o.proyecto_id, opciones: proyectos, ancho: 'c2', guardar: guardar('proyecto_id') }),
      campo({
        etiqueta: 'Partida', valor: o.partida_id ?? '', ancho: 'c2',
        opciones: Object.fromEntries([...(o.proyecto_id === estado.proyectoId ? estado.partidas : [])
          .map((pa) => [pa.id, nombrePartida(pa)]), ['', 'Sin partida']]),
        guardar: (v) => guardar('partida_id')(v ? Number(v) : null),
      }),
      campo({ etiqueta: 'Prioridad', valor: o.prioridad, opciones: PRIORIDADES, ancho: 'c1', guardar: (v) => guardar('prioridad')(Number(v)) }),
      campo({ etiqueta: 'Entrega', valor: o.fecha_entrega, tipo: 'date', ancho: 'c1', guardar: guardar('fecha_entrega') }),
      campo({ etiqueta: 'Estado', valor: o.estado, opciones: { abierta: 'Abierta', cerrada: 'Cerrada' }, ancho: 'c1', guardar: guardar('estado') }),
      colores,
      campo({ etiqueta: 'Descripción', valor: o.descripcion, max: 4000, ancho: 'c4', filas: 2, guardar: guardar('descripcion') }),
    );

    const horas = o.lista_tareas.reduce((s, t) => s + t.duracion_h, 0);
    $('#ot-resumen').replaceChildren(o.lista_tareas.length
      ? `${o.lista_tareas.length} tareas · ${durTxt(o.horas_planificadas)} de ${durTxt(horas)} planificadas`
        + (o.horas_planificadas > horas ? ` (+${Math.round(((o.horas_planificadas - horas) / horas) * 100)}%)` : '')
        + (o.hp_estimadas ? ` · ${durTxt(+o.hp_planificadas.toFixed(2))} de ${durTxt(o.hp_estimadas)} horas-persona` : '')
        + ` · ${o.hechas} hechas · ` : '', window.s360.chipAvance(o.avance) || '');
    let caja = $('#ot-situacion');
    if (!caja) { caja = el('div', { id: 'ot-situacion' }); $('#ot-resumen').parentElement.after(caja); }
    caja.replaceChildren(situacionOT(o.situacion) || '');
    // planificar la OT de una vez y deshacer planificaciones: se hace en el Gantt
    if (window.s360.tiene?.('planificar') && o.estado !== 'cerrada') {
      caja.append(el('div', { class: 'sub-barra' },
        el('a', { class: 'boton ghost mini', href: `/gantt.html?ot=${o.id}&planificar=1`, title: 'Colocar de una vez las tareas pendientes (propuesta en el Gantt)' }, '🗓 Planificar OT'),
        el('a', { class: 'boton ghost mini', href: `/gantt.html?ot=${o.id}&historial=1`, title: 'Planificaciones y movimientos de esta OT, para deshacerlos' }, '🕘 Planificaciones')));
    }
    // subcontratar: pedir presupuesto o hacer el pedido a un taller externo con tareas de esta OT
    if (o.lista_tareas.some((t) => t.proveedor_id) && puedeSeguir() && o.estado !== 'cerrada') {
      caja.append(el('div', { class: 'sub-barra' },
        el('button', { type: 'button', class: 'ghost mini', onclick: () => dialogoSubcontratar(o) }, '🏭 Subcontratar… (presupuesto o pedido)')));
    }
    // planos y documentos de la OT (los sube Oficina Técnica; los operarios los ven en Mi día)
    let pl = $('#ot-planos');
    if (!pl) { pl = el('div', { id: 'ot-planos' }); caja.after(pl); }
    window.s360planos?.montar(pl, { orden_id: o.id, proyecto_id: o.proyecto_id, editar: puedePlanos(), toast,
      tareas: o.lista_tareas.map((t) => ({ id: t.id, nombre: t.nombre, numero: t.codigo })) });
    if (!$('#ot-piezas')) pl.after(el('p', { id: 'ot-piezas', class: 'ayuda' }));
    $('#ot-piezas').replaceChildren(el('a', { href: `/inventario.html?vista=piezas&proyecto=${o.proyecto_id}` }, '🔩 Piezas de este proyecto: etiquetas, trazabilidad, entregas a obra y dossier EN 1090 ›'));
    pintarTareas();
  }
  const puedePlanos = () => !!(window.s360.tiene?.('proyectos') || window.s360.tiene?.('escandallo'));

  // Requisitos de una tarea: capacidades (saber hacer), tipos de recurso (con cantidad) y recursos concretos.
  // En la tabla, un botón con el resumen; al pulsarlo, un cuadro grande para marcar y guardar de una vez.
  function resumenRequisitos(t, recursosReq) {
    const tipos = estado.catalogo.tipos;
    const caps = estado.catalogo.capacidades || [];
    return [
      ...(t.capacidades || []).map((q) => { const k = caps.find((x) => x.id === q.id); return k ? `${q.cantidad > 1 ? q.cantidad + '× ' : ''}sabe ${k.nombre}` : null; }),
      ...(t.requisitos_tipo || []).map((q) => { const ti = tipos.find((x) => x.id === q.id); return ti ? `${q.cantidad > 1 ? q.cantidad + '× ' : ''}${ti.nombre}` : null; }),
      ...t.requisitos.map((id) => recursosReq.find((r) => r.id === id)?.nombre),
    ].filter(Boolean);
  }
  function selectorRequisitos(t, recursosReq, editar, patch) {
    const res = resumenRequisitos(t, recursosReq);
    return el('button', {
      type: 'button', class: `req-btn${res.length ? '' : ' vacio'}`, title: res.length ? res.join('\n') : 'Sin requisitos',
      onclick: () => window.s360Requisitos.abrir({ t, catalogo: estado.catalogo, editar, patch }),
    }, res.length ? res.join(', ') : (editar ? '＋ requisitos' : '—'));
  }

  // Debajo del nombre: «ya no está en el presupuesto», dependencias y notas
  function extrasTarea(t, editar, patch) {
    const deps = t.dependencias || [];
    const espera = (d) => (d.espera_h ? ` (+${durTxt(d.espera_h)} espera)` : '');
    const depTxt = deps.map((d) => `${d.orden_codigo === estado.ot.codigo ? '' : d.orden_codigo + ' '}${d.nombre}${espera(d)}`);
    const nLlevar = (t.n_material || 0) + (t.n_herramienta || 0);
    const llevar = nLlevar ? el('button', {
      type: 'button', class: `t-llevar${nLlevar ? '' : ' vacia'}`,
      title: `Llevar: ${t.n_material} material(es) · ${t.n_herramienta} herramienta(s)`,
      'aria-label': nLlevar ? `Materiales y herramientas de ${t.nombre}: ${nLlevar}` : `Añadir materiales y herramientas a ${t.nombre}`,
      onclick: () => window.s360mat.verTarea({ tarea: t }),
    }, '🧰', nLlevar ? el('span', { class: 't-llevar-n' }, String(nLlevar)) : null) : null;
    const depsEl = deps.length ? el(editar ? 'button' : 'span', {
        type: editar ? 'button' : null, class: `t-deps${editar ? ' editable' : ''}`,
        title: `Va después de:\n${depTxt.join('\n')}${editar ? '\n\nPulsa para cambiarlo' : ''}`,
        onclick: editar ? () => editarDependencias(t) : null,
      }, `⤷ después de ${depTxt.length === 1 ? depTxt[0] : `${depTxt[0]} y ${depTxt.length - 1} más`}`)
        : editar ? el('button', { type: 'button', class: 't-deps editable vacia', onclick: () => editarDependencias(t) }, '+ después de…') : null;
    const pzs = t.piezas || [];
    const corto = (m) => String(m).replace(/^[0-9A-Z]+-(?=[A-Z]+\d+$)/, '');
    const piezasEl = pzs.length ? el('button', {
      type: 'button', class: 't-deps editable t-piezas', title: `Piezas que cubre esta tarea:\n${pzs.map((z) => `${corto(z.marca)} · ${z.medida ?? ''} ${z.unidad || ''} · ${z.estado}`).join('\n')}\n\nAl terminarla pasan a «${pzs[0].paso}».`,
      onclick: () => (estado.partidas.find((pa) => pa.id === t.partida_id) ? piezasPartida(estado.partidas.find((pa) => pa.id === t.partida_id)) : null),
    }, `🧱 ${pzs.map((z) => corto(z.marca)).join(', ')}`) : null;
    return el('div', { class: 't-extra' },
      llevar || depsEl || piezasEl ? el('div', { class: 't-fila1' }, llevar, piezasEl, depsEl) : null,
      t.baja_presupuesto ? el('span', { class: 'baja-txt' }, 'Ya no está en el presupuesto',
        editar ? el('button', {
          type: 'button', class: 'ghost mini', title: 'Quitar la marca y conservar la tarea',
          onclick: () => patch(t, { baja_presupuesto: false }),
        }, 'Mantener') : null) : null,
      t.notas || editar ? el('details', { class: `t-notas${t.notas ? '' : ' vacia'}` },
        el('summary', {}, t.notas ? `Notas: ${t.notas.length > 70 ? t.notas.slice(0, 70) + '…' : t.notas}` : '+ notas'),
        el('textarea', {
          rows: 3, maxlength: 4000, 'aria-label': `Notas de ${t.nombre}`, disabled: !editar,
          onchange: (ev) => patch(t, { notas: ev.target.value }),
        }, t.notas || '')) : null);
  }

  // Editor de «después de»: tareas previas (del mismo proyecto) con su espera
  async function editarDependencias(t) {
    let d;
    try { d = await api('GET', `/api/tareas/${t.id}/dependencias`); } catch (e) { return toast(e.message, true); }
    const porId = new Map(d.posibles.map((p) => [p.id, p]));
    const elegidas = new Map(d.actuales.map((x) => [x.id, x.espera_h]));
    const dlg = el('dialog', { class: 'dlg-deps', 'aria-labelledby': 'deps-tit' });
    const lista = el('ul', { class: 'deps-lista' });
    const sel = el('select', { 'aria-label': 'Añadir tarea previa' });
    const pintar = () => {
      lista.replaceChildren(...(elegidas.size ? [...elegidas].map(([id, espera]) => {
        const p = porId.get(id);
        return el('li', {},
          el('span', { class: 'deps-nom' }, el('b', {}, p?.orden_codigo || ''), ` ${p?.nombre || 'tarea'}`),
          el('label', { class: 'deps-espera', title: 'Horas de calendario que hay que esperar al terminar la previa (secado, curado, transporte…)' },
            'espera ', el('input', {
              type: 'number', min: 0, max: 720, step: 0.25, value: espera, 'aria-label': `Espera tras ${p?.nombre || 'la previa'}`,
              oninput: (ev) => elegidas.set(id, Number(ev.target.value) || 0),
            }), ' h'),
          el('button', { type: 'button', class: 'ghost mini borrar', 'aria-label': `Quitar ${p?.nombre || ''}`, onclick: () => { elegidas.delete(id); pintar(); } }, '✕'));
      }) : [el('li', { class: 'ayuda' }, 'Sin tareas previas: se puede planificar en cualquier momento.')]));
      const ots = new Map();
      for (const p of d.posibles) {
        if (!ots.has(p.orden_id)) ots.set(p.orden_id, { txt: `${p.orden_codigo} · ${p.orden_titulo}`, ps: [] });
        ots.get(p.orden_id).ps.push(p);
      }
      sel.replaceChildren(el('option', { value: '' }, '+ Añadir tarea previa…'),
        ...[...ots.values()].map((o) => el('optgroup', { label: o.txt }, o.ps.map((p) => el('option', {
          value: p.id, disabled: elegidas.has(p.id) || p.ciclo,
        }, `${p.nombre}${p.ciclo ? ' (ya va después de esta)' : elegidas.has(p.id) ? ' ✓' : ''}`)))));
    };
    sel.onchange = () => { if (sel.value) { elegidas.set(Number(sel.value), 0); pintar(); } };
    const cerrar = () => { dlg.close(); dlg.remove(); };
    dlg.append(
      el('h2', { id: 'deps-tit' }, 'Va después de…'),
      el('p', { class: 'ayuda' }, `«${t.nombre}» no debería empezar hasta que terminen estas tareas (y pase la espera, si la hay). El cuadrante avisa si se planifica antes.`),
      lista, sel,
      d.importada ? el('p', { class: 'ayuda aviso-imp' }, 'Esta tarea viene del compositor: si se vuelve a importar, sus dependencias vuelven a ser las del compositor.') : null,
      el('div', { class: 'acciones' },
        el('button', { type: 'button', class: 'ghost', onclick: cerrar }, 'Cancelar'),
        el('button', { type: 'button', class: 'primario', onclick: async () => {
          try {
            await api('PUT', `/api/tareas/${t.id}/dependencias`, { dependencias: [...elegidas].map(([id, espera_h]) => ({ id, espera_h })) });
            cerrar(); toast('Dependencias guardadas'); await refrescarOT();
          } catch (e) { toast(e.message, true); }
        } }, 'Guardar')));
    dlg.addEventListener('cancel', (ev) => { ev.preventDefault(); cerrar(); });
    document.body.append(dlg);
    pintar();
    dlg.showModal();
    sel.focus();
  }

  function pintarTareas() {
    const o = estado.ot;
    const editar = puedeEditar();
    const tbody = $('#tareas-tbody');
    if (!o.lista_tareas.length) {
      tbody.replaceChildren(el('tr', {}, el('td', { colspan: 8, class: 'ayuda' }, 'Sin tareas. Añade la primera abajo.')));
      return;
    }
    const pid = o.proyecto_id;
    const usadas = new Set(o.lista_tareas.map((t) => t.linea_id));
    const areas = Object.fromEntries([['', '—'], ...estado.catalogo.areas
      .filter((a) => a.tipo !== 'obra' || (pid && a.proyecto_id === pid) || usadas.has(a.id))
      .map((a) => [a.id, a.tipo === 'obra' ? `${a.nombre} (obra)` : a.nombre])]);
    const recursosReq = estado.catalogo.recursos.filter((r) => r.tipo !== 'operario');

    const patch = (t, cuerpo) => api('PATCH', `/api/tareas/${t.id}`, cuerpo)
      .then(() => { toast('Guardado'); return refrescarOT(); })
      .catch((e) => { toast(e.message, true); pintarTareas(); });

    if (editar) {
      ordenArrastrable(tbody, async (nuevos) => {
        await api('PUT', `/api/ordenes/${o.id}/tareas/orden`, { ids: nuevos }).then(() => toast('Orden guardado')).catch((e) => toast(e.message, true));
        await cargarOT();
      });
    }

    tbody.replaceChildren(...o.lista_tareas.map((t, i) => {
      const bloqueada = ['en_curso', 'hecha'].includes(t.estado);
      const req = selectorRequisitos(t, recursosReq, editar, patch);

      const hp = t.horas_planificadas;
      const etiquetaPlan = ESTADO_TAREA[t.estado]
        || (!hp ? 'Sin planificar' : hp !== t.duracion_h ? `${durTxt(hp)}/${durTxt(t.duracion_h)}` : 'Planificada');
      const clasePlan = ESTADO_TAREA[t.estado] ? t.estado : !hp ? 'pendiente' : hp < t.duracion_h ? 'parcial' : hp > t.duracion_h ? 'exceso' : 'planificada';
      const plan = t.primera_fecha
        ? el('span', { class: 'plan' },
          t.primera_fecha === t.ultima_fecha ? fechaCorta(t.primera_fecha).slice(0, 5)
            : `${fechaCorta(t.primera_fecha).slice(0, 5)}→${fechaCorta(t.ultima_fecha).slice(0, 5)}`)
        : null;

      const fila = el('tr', { class: `${t.estado}${t.baja_presupuesto ? ' baja' : ''}`, 'data-id': t.id },
        el('td', { class: 'ord' }, editar ? asaOrden(t.nombre) : ''),
        el('td', {}, el('div', { class: 'td-tarea' }, t.codigo ? el('span', { class: 'cod-chip', style: `--c:${o.color}` }, t.codigo) : null, el('input', {
          value: t.nombre, maxlength: 120, 'aria-label': 'Nombre de la tarea', disabled: !editar,
          onchange: (ev) => (ev.target.value.trim() ? patch(t, { nombre: ev.target.value }) : (ev.target.value = t.nombre)),
        })), extrasTarea(t, editar, patch)),
        // tarea de un taller externo: la duración en días (1 día = una jornada) y sin operarios propios
        t.proveedor_id && !t.ext_en_obra ? el('td', { class: 'num' }, el('input', {
          type: 'number', min: 0.5, step: 0.5, value: +(t.duracion_h / JH()).toFixed(1), 'aria-label': 'Días', disabled: !editar,
          title: `Días de trabajo en el taller (1 día = ${JH()} h de jornada)`,
          onchange: (ev) => patch(t, { duracion_h: Math.max(0.25, Math.round(Number(ev.target.value) * JH() * 4) / 4) }),
        }), el('span', { class: 'ud-dias' }, 'días'))
          : el('td', { class: 'num' }, el('input', {
            type: 'number', min: 0.25, step: 0.25, value: t.duracion_h, 'aria-label': 'Horas de cada operario', disabled: !editar,
            title: ayudaHoras(t.duracion_h, t.operarios_req),
            onchange: (ev) => patch(t, { duracion_h: Number(ev.target.value) }),
          })),
        t.proveedor_id && t.ext_en_obra ? el('td', { class: 'num' }, el('input', {
          type: 'number', min: 0, step: 1, value: t.operarios_req, 'aria-label': 'Personas de la subcontrata', disabled: !editar,
          title: 'Personas que pone la subcontrata (se le dice al confirmar los días; no ocupa operarios de aquí)',
          onchange: (ev) => patch(t, { operarios_req: Number(ev.target.value) }),
        }))
        : t.proveedor_id ? el('td', { class: 'num ayuda', title: 'La hace el taller: no ocupa operarios de aquí' }, '—')
          : el('td', { class: 'num' }, el('input', {
            type: 'number', min: 0, step: 1, value: t.operarios_req, 'aria-label': 'Operarios', disabled: !editar,
            title: ayudaHoras(t.duracion_h, t.operarios_req),
            onchange: (ev) => patch(t, { operarios_req: Number(ev.target.value) }),
          })),
        el('td', {}, el('select', {
          'aria-label': 'Dónde se hace: área, taller externo o subcontrata en obra', disabled: !editar, 'data-buscar': true, class: t.proveedor_id ? 'sel-externo' : null,
          title: t.proveedor_id ? (t.ext_en_obra ? `La hace aquí una subcontrata: ${t.proveedor}` : `La hace un taller externo: ${t.proveedor}`) : 'Área donde se hace (o un taller externo, o una subcontrata en obra)',
          onchange: (ev) => {
            const v = ev.target.value;
            patch(t, v.startsWith('p') ? { proveedor_id: Number(v.slice(1)) } : v.startsWith('o') ? { proveedor_id: Number(v.slice(1)), en_obra: true } : { linea_id: v ? Number(v) : null });
          },
        },
        Object.entries(areas).map(([v, n]) => el('option', { value: v, selected: !t.proveedor_id && String(t.linea_id ?? '') === v }, n)),
        // talleres externos: solo los proveedores marcados como tal (y el que ya tenga la tarea, aunque no lo esté)
        ...(() => {
          const tl = [...(estado.catalogo.talleres || [])];
          if (t.proveedor_id && !t.ext_en_obra && !tl.some((p) => p.id === t.proveedor_id)) tl.push({ id: t.proveedor_id, nombre: t.proveedor || 'proveedor' });
          const sc = estado.catalogo.subcontratas || estado.catalogo.talleres || [];
          return [tl.length ? el('optgroup', { label: 'Taller externo (lo hace un proveedor en su taller)' },
            tl.map((pv) => el('option', { value: `p${pv.id}`, selected: t.proveedor_id === pv.id && !t.ext_en_obra }, `🏭 ${pv.nombre}`))) : null,
          sc.length ? el('optgroup', { label: 'Subcontrata en obra (la hace aquí un proveedor)' },
            sc.map((pv) => el('option', { value: `o${pv.id}`, selected: t.proveedor_id === pv.id && !!t.ext_en_obra }, `🏗 ${pv.nombre}`))) : null];
        })()),
        t.proveedor_id ? el('span', { class: `ext-est ext-${t.ext?.estado || 'sin_empezar'}` }, EXT_EST[t.ext?.estado || 'sin_empezar']) : null),
        el('td', {}, t.proveedor_id
          ? el('span', { class: 'req-externo', title: 'Lo que pide la tarea (operarios, capacidades, máquinas) es de vuestra gente: no aplica mientras la haga un proveedor. Se conserva por si vuelve a hacerse con gente propia.' }, t.ext_en_obra ? 'no aplica (subcontrata)' : 'no aplica (fuera)')
          : req),
        el('td', { class: 'est' }, irADias(t, [el('span', { class: `est-${clasePlan}` }, etiquetaPlan), t.primera_fecha ? el('br') : null, plan, realTarea(t)])),
        el('td', {}, editar ? el('button', {
          type: 'button', class: 'ghost borrar', disabled: bloqueada,
          title: bloqueada ? 'No se puede borrar una tarea en curso o hecha' : 'Borrar tarea',
          'aria-label': `Borrar ${t.nombre}`,
          onclick: async () => {
            if (t.n_tramos && !confirm(`«${t.nombre}» tiene ${t.n_tramos} tramo(s) en el cuadrante. ¿Borrarla igualmente?`)) return;
            try { await api('DELETE', `/api/tareas/${t.id}`); toast('Tarea borrada'); await refrescarOT(); }
            catch (e) { toast(e.message, true); }
          },
        }, '✕') : ''),
      );
      // tarea de un taller externo: debajo, a lo ancho, lo que dice el taller y su seguimiento
      return t.proveedor_id ? [fila, el('tr', { class: 'fila-ext' }, el('td', {}), el('td', { colspan: 7 }, extTarea(t, editar, patch)))] : fila;
    }).flat());
  }

  const JH = () => estado.catalogo.jornada_h || 8;
  // Tarea de un taller externo: cómo va fuera. Lo dice el taller en su enlace de seguimiento (o la oficina, a mano):
  // estado, avance, cuándo terminará, comentario, fotos y a quién lo entregó. Y el seguimiento con ese taller.
  const EXT_EST = { sin_empezar: 'Sin empezar', en_curso: 'En curso', terminado: 'Terminado', entregado: 'Entregado' };
  const dm = (f) => (f ? `${String(f).slice(8, 10)}/${String(f).slice(5, 7)}` : '');
  const haceTxt = (ts) => {
    if (!ts) return '';
    const d = Math.floor((Date.now() - new Date(ts).getTime()) / 864e5);
    return d <= 0 ? 'hoy' : d === 1 ? 'ayer' : `hace ${d} días`;
  };
  function extTarea(t, editar, patch) {
    const x = t.ext || {};
    const o = estado.ot;
    const tarde = x.fin_prevista && x.plan_hasta && x.fin_prevista > x.plan_hasta;
    const est = x.estado || 'sin_empezar';
    const fotos = (x.archivos || []);
    const dice = el('div', { class: 'ext-dice' },
      el('span', { class: `ext-est ext-${est}` }, EXT_EST[est]),
      est === 'en_curso' && t.ext_avance != null ? el('span', { class: 'ext-bar', title: `${t.ext_avance} %` }, el('i', { style: `width:${t.ext_avance}%` })) : null,
      est === 'en_curso' && t.ext_avance != null ? ` ${t.ext_avance} %` : null,
      x.fin_prevista && !['terminado', 'entregado'].includes(est) ? el('span', { class: tarde ? 'ext-tarde' : null, title: tarde ? `Planificado hasta el ${dm(x.plan_hasta)}` : null }, ` · termina ${dm(x.fin_prevista)}${tarde ? ` (plan ${dm(x.plan_hasta)})` : ''}`) : null,
      x.recibido && est === 'sin_empezar' ? ` · material recibido ${dm(x.recibido)}` : null,
      x.entrega ? ` · entregado a ${x.entrega.a === 'nosotros' ? 'nosotros' : x.entrega.a}${x.entrega.fecha ? ` el ${dm(x.entrega.fecha)}` : ''}${x.entrega.nota ? ` · ${x.entrega.nota}` : ''}` : null,
      x.actualizado ? el('small', {}, ` · ${haceTxt(x.actualizado)}`) : null,
      x.pedido ? el('a', { class: 'ext-doc', href: `/compras.html?pedido=${x.pedido.id}`, title: 'Abrir el pedido en Compras' },
        `🧾 ${x.pedido.codigo} · ${({ borrador: 'borrador', por_aprobar: 'por aprobar', aprobado: 'aprobado, sin enviar', enviado: 'enviado' })[x.pedido.estado] || x.pedido.estado}${x.pedido.proveedor && x.pedido.proveedor !== t.proveedor ? ` · ${x.pedido.proveedor}` : ''}`) : null,
      x.solicitud ? el('a', { class: 'ext-doc', href: `/compras.html?vista=precios&sol=${x.solicitud.id}`, title: 'Abrir la petición en Compras' }, `✉ pidiendo presupuesto ${x.solicitud.codigo}`) : null,
      fotos.length ? el('span', { class: 'ext-fotos' }, fotos.slice(0, 6).map((f) => el('a', { href: `/api/ext-archivos/${f.id}`, target: '_blank', rel: 'noopener', title: f.albaran ? 'Albarán' : (f.nombre || 'Foto') },
        f.tipo.startsWith('image/') ? el('img', { src: `/api/ext-archivos/${f.id}`, alt: f.albaran ? 'Albarán' : 'Foto del taller', loading: 'lazy' }) : el('span', {}, '📄')))) : null);
    const nov = (x.novedades || []).length ? el('details', { class: 'ext-nov' }, el('summary', {}, `Novedades (${x.novedades.length})`),
      el('ul', {}, x.novedades.map((n) => el('li', {}, el('small', {}, `${new Date(n.creado).toLocaleString('es-ES', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} `), n.texto)))) : null;
    // el control del seguimiento va en la primera tarea de ese taller en la OT
    const primera = o.lista_tareas.find((y) => y.proveedor_id === t.proveedor_id) === t;
    if (t.ext_en_obra) return el('div', { class: 'ext-tarea' }, dice, obraTarea(t, x.obra || {}, editar), nov, primera ? controlSeguimiento(t, o) : null);
    return el('div', { class: 'ext-tarea' },
      dice,
      el('div', { class: 'ext-editar' },
        el('label', {}, el('span', {}, 'Avance'),
          el('input', { type: 'number', min: 0, max: 100, step: 5, value: t.ext_avance ?? '', placeholder: '%', disabled: !editar, 'aria-label': 'Avance en el taller externo (%)',
            onchange: (ev) => patch(t, { ext_avance: ev.target.value === '' ? null : Number(ev.target.value) }) }), '%'),
        el('input', { class: 'ext-nota', value: t.ext_nota || '', maxlength: 300, placeholder: 'cómo va (p. ej. «esperando chapa»)', disabled: !editar, 'aria-label': 'Nota del taller externo',
          onchange: (ev) => patch(t, { ext_nota: ev.target.value }) })),
      nov,
      primera ? controlSeguimiento(t, o) : null);
  }

  // Subcontrata en obra: sus días (y si los ha confirmado) y sus partes por validar
  const CONF = { sin_plan: ['', 'Sin días planificados: planifícalos en el cuadrante'], pendiente: ['pend', '⏳ Días sin confirmar'],
    confirmada: ['ok', '✔ Días confirmados'], propuesta: ['pend', '📅 Propone otros días'], rechazada: ['mal', '✕ No puede esos días'] };
  const hh = (h) => `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`;
  function obraTarea(t, ob, editar) {
    const [cls, txt] = CONF[ob.conf] || CONF.sin_plan;
    const validar = async (pa, ok) => {
      let nota = null; let gravedad = null;
      if (!ok) {
        nota = prompt(`¿Qué está mal en el parte del ${dm(pa.fecha)}? Se abrirá una incidencia de calidad contra ${t.proveedor}.`);
        if (!nota) return;
        gravedad = confirm('¿Es importante? (Aceptar = importante · Cancelar = leve)') ? 'importante' : 'leve';
      }
      try {
        const r = await api('POST', `/api/ext-partes/${pa.id}/validar`, { ok, nota, gravedad });
        toast(ok ? (pa.terminado ? 'Parte validado: tarea terminada' : 'Parte validado') : `Incidencia ${r.incidencia?.codigo || ''} abierta`); await refrescarOT();
      } catch (e) { toast(e.message, true); }
    };
    return el('div', { class: 'obra-sub' },
      el('div', { class: 'obra-conf' },
        el('span', { class: `obra-chip ${cls}` }, txt), ob.cambiado ? el('small', { class: 'ayuda' }, ' (cambiaron los días; se le ha pedido confirmar otra vez)') : null,
        ob.conf_por && ob.conf !== 'pendiente' ? el('small', { class: 'ayuda' }, ` · ${ob.conf_por}${ob.conf_en ? ` · ${haceTxt(ob.conf_en)}` : ''}`) : null,
        ob.conf === 'propuesta' && ob.propuesta ? el('div', { class: 'obra-prop' }, `Propone ${ob.propuesta.desde ? `empezar el ${dm(ob.propuesta.desde)}` : 'otros días'}${ob.propuesta.nota ? ` · «${ob.propuesta.nota}»` : ''}. Muévelo en el cuadrante: se le pedirá confirmar los días nuevos.`) : null,
        ob.conf === 'rechazada' ? el('div', { class: 'obra-prop' }, `«${ob.motivo || ''}». Cambia los días en el cuadrante o elige otra subcontrata.`) : null,
        editar && ['pendiente', 'propuesta', 'rechazada'].includes(ob.conf) ? el('button', { type: 'button', class: 'ghost mini', onclick: async () => {
          if (!confirm(`¿${t.proveedor} te ha confirmado estos días por teléfono o WhatsApp?`)) return;
          try { await api('POST', `/api/tareas/${t.id}/subcontrata/confirmar`); toast('Días confirmados'); await refrescarOT(); } catch (e) { toast(e.message, true); }
        } }, '✔ Confirmada por teléfono') : null),
      (ob.dias || []).length ? el('div', { class: 'obra-dias' }, ob.dias.map((d) => el('span', { class: 'obra-dia' }, `${dm(d.fecha)} ${hh(d.desde)}–${hh(d.hasta)}`))) : null,
      (ob.partes || []).length ? el('table', { class: 'obra-partes' },
        el('tbody', {}, ob.partes.map((pa) => el('tr', { class: pa.estado },
          el('td', {}, el('b', {}, dm(pa.fecha))),
          el('td', {}, [pa.personas != null ? `${pa.personas} pers.` : null, pa.desde && pa.hasta ? `${pa.desde}–${pa.hasta}` : null].filter(Boolean).join(' · ')),
          el('td', {}, pa.terminado ? el('b', {}, '✔ terminado') : pa.avance != null ? `${pa.avance} %` : ''),
          el('td', { class: 'obra-nota' }, pa.nota || ''),
          el('td', {}, pa.estado === 'validado' ? el('span', { class: 'obra-chip ok', title: `${pa.validado_por || ''}` }, '✔ validado')
            : pa.estado === 'rechazado' ? el('a', { class: 'obra-chip mal', href: pa.incidencia_id ? `/incidencias.html?id=${pa.incidencia_id}` : '#' }, `✕ ${pa.incidencia || 'no validado'}`)
              : editar ? [el('button', { type: 'button', class: 'primario mini', onclick: () => validar(pa, true) }, '✔ Validar'), ' ',
                el('button', { type: 'button', class: 'ghost mini', onclick: () => validar(pa, false) }, '✕ Hay un problema')] : 'por validar'))))) : null);
  }

  // «Comenzar seguimiento» con un taller de la OT, o cómo va el que ya hay (enviado, visto, recordatorios)
  const puedeSeguir = () => window.s360.tiene('planificar') || window.s360.tiene('proyectos');
  function controlSeguimiento(t, o) {
    const s = (o.seguimientos || []).find((x) => x.proveedor_id === t.proveedor_id);
    if (!puedeSeguir()) return s?.activo ? el('div', { class: 'ext-seg ayuda' }, 'Seguimiento activo') : null;
    if (!s || !s.activo) {
      return el('div', { class: 'ext-seg' }, el('button', { type: 'button', class: 'primario mini', onclick: () => dialogoSeguimiento(t, o, s) }, '▶ Comenzar seguimiento'),
        s && !s.activo ? el('small', { class: 'ayuda' }, ' (parado)') : null);
    }
    const partes = [s.enviado_en ? `enviado ${dm(s.enviado_en)}` : 'enlace creado', s.visto_en ? `visto ${haceTxt(s.visto_en)}` : 'aún no lo ha abierto',
      s.actualizado_en ? `actualizó ${haceTxt(s.actualizado_en)}` : null, s.n_recordatorios ? `✉ ${s.n_recordatorios} recordatorio${s.n_recordatorios > 1 ? 's' : ''}${s.recordatorio_en ? ` (último ${dm(s.recordatorio_en)})` : ''}` : null].filter(Boolean);
    const copiar = async (nuevo) => {
      try {
        if (nuevo && !confirm('El enlace anterior dejará de funcionar. ¿Crear uno nuevo?')) return;
        const r = await api('POST', `/api/seguimientos/${s.id}/enlace`, { nuevo: !!nuevo });
        await navigator.clipboard.writeText(r.url).then(() => toast('Enlace copiado: pégalo en WhatsApp o en un correo'), () => prompt('Copia el enlace:', r.url));
      } catch (e) { toast(e.message, true); }
    };
    return el('div', { class: 'ext-seg' },
      el('span', { class: 'ext-seg-txt' }, `📨 Seguimiento: ${partes.join(' · ')}`),
      el('button', { type: 'button', class: 'ghost mini', onclick: () => copiar(false), title: 'Copiar su enlace' }, '🔗 Enlace'),
      el('button', { type: 'button', class: 'ghost mini', onclick: () => dialogoSeguimiento(t, o, s), title: 'Volver a enviarlo por correo' }, '✉ Reenviar'),
      el('button', { type: 'button', class: 'ghost mini', onclick: () => copiar(true), title: 'Anular el enlace y crear otro' }, 'Nuevo'),
      el('button', { type: 'button', class: 'ghost mini', title: 'Parar: el enlace deja de funcionar y no hay más recordatorios',
        onclick: async () => {
          if (!confirm(`¿Parar el seguimiento con ${t.proveedor}? Su enlace dejará de funcionar.`)) return;
          try { await api('PATCH', `/api/seguimientos/${s.id}`, { activo: false }); toast('Seguimiento parado'); await refrescarOT(); } catch (e) { toast(e.message, true); }
        } }, '⏹ Parar'));
  }

  // Subcontratar: tareas externas de la OT (+ líneas sueltas: transporte…) → petición de presupuesto o pedido
  function dialogoSubcontratar(o) {
    const ext = o.lista_tareas.filter((t) => t.proveedor_id);
    const libre = (t) => !t.ext?.pedido && !t.ext?.solicitud;
    const marcadas = new Set(ext.filter(libre).map((t) => t.id));
    // primero los talleres que ya tienen tareas en esta OT
    const enOT = new Set(ext.map((t) => t.proveedor_id));
    const talleres = [...(estado.catalogo.talleres || [])].sort((a, b) => (enOT.has(b.id) - enOT.has(a.id)) || a.nombre.localeCompare(b.nombre));
    let accion = 'presupuesto';
    const dlg = el('dialog', { class: 'dlg-seg dlg-sub', 'aria-labelledby': 'sub-tit' });
    const cuerpo = el('div');
    const extras = el('textarea', { rows: 2, maxlength: 900, placeholder: 'Una por línea, p. ej. «Transporte Barcelona → Menorca (Ydica)»', 'aria-label': 'Otras líneas del pedido' });
    const notas = el('textarea', { rows: 2, maxlength: 2000, placeholder: 'Opcional: lo que deben saber (planos, acabado, galvanizado, entrega…)', 'aria-label': 'Notas para el taller' });
    const responder = el('input', { type: 'date', 'aria-label': 'Responder antes del' });
    const selTalleres = new Set(ext.filter((t) => marcadas.has(t.id)).map((t) => t.proveedor_id));
    const pintar = () => {
      const opcT = talleres.map((pv) => el('label', { class: 'sub-taller' },
        el('input', { type: accion === 'pedido' ? 'radio' : 'checkbox', name: 'sub-taller', value: pv.id, checked: selTalleres.has(pv.id),
          onchange: (ev) => { if (accion === 'pedido') selTalleres.clear(); if (ev.target.checked) selTalleres.add(pv.id); else selTalleres.delete(pv.id); } }),
        ` ${pv.nombre}`));
      cuerpo.replaceChildren(
        el('h3', {}, 'Tareas'),
        el('ul', { class: 'sub-tareas' }, ext.map((t) => el('li', {}, el('label', {},
          el('input', { type: 'checkbox', checked: marcadas.has(t.id), disabled: !libre(t), onchange: (ev) => { if (ev.target.checked) marcadas.add(t.id); else marcadas.delete(t.id); } }),
          ' ', el('b', {}, t.codigo), ` ${t.nombre}`, el('small', { class: 'ayuda' }, ` · ${t.proveedor}${t.primera_fecha ? ` · ${fechaCorta(t.primera_fecha).slice(0, 5)}→${fechaCorta(t.ultima_fecha).slice(0, 5)}` : ''}${t.ext?.pedido ? ` · ya en ${t.ext.pedido.codigo}` : t.ext?.solicitud ? ` · ya pidiendo ${t.ext.solicitud.codigo}` : ''}`))))),
        el('label', { class: 'campo-sub' }, el('span', {}, 'Otras líneas (transporte, portes…)'), extras),
        el('div', { class: 'seg-ops' },
          ...[['presupuesto', '✉ Pedir presupuesto', 'a uno o varios talleres; responden en su enlace y se comparan'], ['pedido', '🧾 Hacer el pedido', 'a un taller, con su precio; al enviarlo va su enlace de seguimiento']]
            .map(([k, tit, sub]) => el('label', { class: `seg-op${accion === k ? ' on' : ''}` },
              el('input', { type: 'radio', name: 'sub-accion', checked: accion === k, onchange: () => { accion = k; if (k === 'pedido' && selTalleres.size > 1) { const f = [...selTalleres][0]; selTalleres.clear(); selTalleres.add(f); } pintar(); } }),
              el('b', {}, tit), el('br'), el('small', {}, sub)))),
        el('h3', {}, accion === 'pedido' ? 'Taller' : 'Talleres a los que pedir'),
        el('div', { class: 'sub-talleres' }, opcT),
        accion === 'presupuesto' ? el('label', { class: 'campo-sub' }, el('span', {}, 'Responder antes del'), responder) : null,
        el('label', { class: 'campo-sub' }, el('span', {}, 'Notas para el taller'), notas));
    };
    const cerrar = () => { dlg.close(); dlg.remove(); };
    dlg.append(
      el('h2', { id: 'sub-tit' }, `Subcontratar · OT ${o.codigo} ${o.titulo}`),
      el('p', { class: 'ayuda' }, 'Se crea en Compras (petición de presupuesto o pedido en borrador) con estas tareas como líneas. Allí se envía, se comparan las ofertas, se ponen los precios y, si pasa del límite, lo aprueba Dirección.'),
      cuerpo,
      el('div', { class: 'acciones' },
        el('button', { type: 'button', class: 'ghost', onclick: cerrar }, 'Cancelar'),
        el('button', { type: 'button', class: 'primario', onclick: async (ev) => {
          ev.target.disabled = true;
          try {
            const r = await api('POST', `/api/ordenes/${o.id}/subcontratacion`, {
              tarea_ids: [...marcadas], extras: extras.value.split('\n').map((x) => x.trim()).filter(Boolean), accion,
              proveedor_ids: [...selTalleres], proveedor_id: [...selTalleres][0] || null, notas: notas.value.trim() || null, responder_antes: responder.value || null,
            });
            cerrar();
            location.href = r.pedido_id ? `/compras.html?pedido=${r.pedido_id}` : `/compras.html?vista=precios&sol=${r.solicitud_id}`;
          } catch (e) { toast(e.message, true); ev.target.disabled = false; }
        } }, 'Crear y abrir en Compras')));
    dlg.addEventListener('cancel', (ev) => { ev.preventDefault(); cerrar(); });
    document.body.append(dlg);
    pintar();
    dlg.showModal();
  }

  function dialogoSeguimiento(t, o, s) {
    const pv = (estado.catalogo.talleres || []).find((x) => x.id === t.proveedor_id) || {};
    const suyas = o.lista_tareas.filter((y) => y.proveedor_id === t.proveedor_id);
    const dlg = el('dialog', { class: 'dlg-seg', 'aria-labelledby': 'seg-tit' });
    let modo = 'correo';
    const email = el('input', { type: 'email', value: s?.email || pv.email || '', placeholder: 'correo del taller', 'aria-label': 'Correo del taller', maxlength: 200 });
    const opc = (m, tit, sub) => el('label', { class: `seg-op${m === modo ? ' on' : ''}` },
      el('input', { type: 'radio', name: 'seg-modo', value: m, checked: m === modo, onchange: () => { modo = m; dlg.querySelectorAll('.seg-op').forEach((n) => n.classList.toggle('on', n.querySelector('input').value === m)); email.disabled = m !== 'correo'; } }),
      el('b', {}, tit), el('br'), el('small', {}, sub));
    const cerrar = () => { dlg.close(); dlg.remove(); };
    dlg.append(
      el('h2', { id: 'seg-tit' }, `Seguimiento con ${t.proveedor}`),
      el('p', { class: 'ayuda' }, `OT ${o.codigo} ${o.titulo} · ${suyas.map((y) => `${y.codigo} ${y.nombre}`).join(', ')}`),
      el('div', { class: 'seg-ops' }, opc('correo', '✉ Enviar por correo', 'con el enlace y sus tareas'), opc('enlace', '💬 Copiar el enlace', 'para WhatsApp')),
      el('label', { class: 'seg-email' }, el('span', {}, 'Correo'), email),
      el('p', { class: 'ayuda' }, 'Verá sus tareas de esta OT con nuestras fechas y las de los otros talleres, y podrá poner cómo van, cuándo terminará, fotos, comentarios y a quién lo entrega. No hace falta usuario. Si pasa su fecha sin terminar y sin noticias, le llegará un correo de recordatorio cada día laborable.'),
      el('div', { class: 'acciones' },
        el('button', { type: 'button', class: 'ghost', onclick: cerrar }, 'Cancelar'),
        el('button', { type: 'button', class: 'primario', onclick: async (ev) => {
          ev.target.disabled = true;
          try {
            const r = await api('POST', `/api/ordenes/${o.id}/seguimientos`, { proveedor_id: t.proveedor_id, email: email.value.trim() || null, enviar: modo === 'correo' });
            if (modo === 'enlace') await navigator.clipboard.writeText(r.url).then(() => toast('Enlace copiado: pégalo en WhatsApp'), () => prompt('Copia el enlace:', r.url));
            else toast(`Enviado a ${email.value.trim()}`);
            cerrar(); await refrescarOT();
          } catch (e) { toast(e.message, true); ev.target.disabled = false; }
        } }, s ? 'Enviar' : 'Comenzar y enviar')));
    dlg.addEventListener('cancel', (ev) => { ev.preventDefault(); cerrar(); });
    document.body.append(dlg);
    dlg.showModal();
  }

  // Situación del producto: dónde está la OT cuando está fuera
  function situacionOT(sit, compacta) {
    if (!sit) return null;
    const ico = { fuera: '🏭', listo: '🏭', pendiente: '⏳', vuelto: '✔' }[sit.nivel] || '🏭';
    if (compacta) return el('span', { class: `item-sub sit-ot sit-${sit.nivel}` }, `${ico} ${sit.texto}`);
    return el('div', { class: `sit-ot-caja sit-${sit.nivel}` },
      el('div', {}, el('b', {}, '📍 Situación del producto: '), sit.texto),
      el('ol', { class: 'sit-pasos' }, sit.pasos.map((x) => el('li', { class: x.estado },
        el('span', { class: 'sit-p-ico', 'aria-hidden': 'true' }, x.estado === 'hecha' ? '✔' : x.estado === 'en_curso' ? '●' : '○'),
        `${x.nombre} · ${x.proveedor}`,
        x.estado === 'en_curso' && x.avance != null ? ` · ${x.avance} %` : '',
        x.estado !== 'hecha' && x.fin_prevista ? el('span', { class: x.hasta && x.fin_prevista > x.hasta ? 'ext-tarde' : null }, ` · termina ${dm(x.fin_prevista)}`) : '',
        x.entregado_a ? ` · entregado a ${x.entregado_a}${x.entrega_fecha ? ` ${dm(x.entrega_fecha)}` : ''}` : '',
        x.desde ? el('small', {}, ` ${x.desde === x.hasta ? fechaCorta(x.desde).slice(0, 5) : `${fechaCorta(x.desde).slice(0, 5)}→${fechaCorta(x.hasta).slice(0, 5)}`}`) : el('small', {}, ' sin planificar')))));
  }

  /* El estado lleva a donde pasó: un día con horas apuntadas, a su parte; uno solo planificado, al cuadrante; si son varios,
     a la lista de sus días (24/12/2026). El parte es de quien lo supervisa: los demás van al cuadrante. */
  const urlParte = (t, d) => `/parte.html?fecha=${d.fecha}&tarea=${t.id}${d.recurso_id ? `&recurso=${d.recurso_id}` : ''}`;
  const urlPlan = (t, d) => `/index.html?fecha=${d.fecha}&periodo=dia${d.plan ? `&tarea=${t.id}` : ''}`;
  function irADias(t, dentro) {
    const ds = t.dias || []; if (!ds.length) return dentro;
    const parte = window.s360.tiene('planificar');
    if (ds.length === 1) { const d = ds[0]; const p = parte && d.real_h > 0; return el('a', { class: 'est-ir', href: p ? urlParte(t, d) : urlPlan(t, d), title: `${p ? 'Ver el parte' : 'Ver la planificación'} del ${fechaCorta(d.fecha)}` }, ...dentro); }
    return el('button', { type: 'button', class: 'est-ir', title: `Ver sus ${ds.length} días`, onclick: () => {
      const dlg = el('dialog', { class: 'dlg-dias', 'aria-label': `Días de ${t.nombre}` }, el('h2', {}, `${t.codigo ? `${t.codigo} · ` : ''}${t.nombre}`), el('p', { class: 'ayuda' }, `${ds.length} días${t.avance?.real_h ? ` · ${durTxt(t.avance.real_h)} apuntadas en total` : ''}`),
        el('div', { class: 'dias-l' }, ds.map((d) => el('div', { class: 'dias-f' }, el('span', {}, el('b', {}, new Date(`${d.fecha}T12:00`).toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })), el('small', {}, [d.real_h > 0 ? `${durTxt(+d.real_h.toFixed(2))} apuntadas` : 'planificada, sin horas apuntadas', d.quien.join(', ')].filter(Boolean).join(' · '))),
          el('span', {}, parte && d.real_h > 0 ? el('a', { class: 'boton', href: urlParte(t, d) }, 'Parte') : null, d.plan || !parte ? el('a', { class: 'boton ghost', href: urlPlan(t, d) }, 'Planificación') : null)))),
        el('div', { class: 'pr-pie' }, el('button', { type: 'button', class: 'ghost', onclick: () => dlg.close() }, 'Cerrar')));
      dlg.addEventListener('close', () => dlg.remove()); document.body.append(dlg); dlg.showModal();
    } }, ...dentro);
  }

  // Horas reales de la tarea y su rendimiento (hecha) o lo que lleva (en curso)
  function realTarea(t) {
    const a = t.avance;
    if (!a || !a.real_h) return null;
    const txt = (x) => durTxt(+x.toFixed(2));
    if (a.hecha) {
      return el('span', { class: 'real-tarea', title: `Prevista en ${txt(a.prev_h)} (horas-persona) · costó ${txt(a.real_h)}` },
        el('br'), `real ${txt(a.real_h)} `,
        a.rendimiento_pct != null ? el('span', { class: `av-rend${window.s360.claseRend(a.rendimiento_pct)}` }, `${a.rendimiento_pct} %`) : null);
    }
    return el('span', { class: `real-tarea${a.real_h > a.prev_h ? ' pasada' : ''}`, title: 'Horas-persona apuntadas en el parte, de las previstas' },
      el('br'), `llevas ${txt(a.real_h)} de ${txt(a.prev_h)}${a.real_h > a.prev_h ? ' ⚠' : ''}`);
  }

  /* ---------- importar proyecto del compositor (diálogo) ---------- */
  const imp = { archivo: null, nombre: '', resoluciones: {}, informe: null, ocupado: false };
  const CLASE_TXT = { area: 'Área', area_tipo: 'Área de obra', tipo: { operario: 'Categoría', maquina: 'Tipo de máquina', subcontrata: 'Subcontrata / alquiler' }, recurso: 'Recurso concreto', capacidad: 'Capacidad (saber hacer)', proveedor: 'Taller externo / subcontrata' };
  const ESTADO_RES = { recordado: ['recordado', 'Asociación recordada de una importación anterior'], parecido: ['parecido', 'Se parece a uno que ya existe: compruébalo'], falta: ['nuevo', 'No existe en el planificador'], varias: ['varias', 'Hay varias áreas de ese tipo: elige una'], elegido: ['elegido', 'Lo has elegido en esta vista previa'] };
  // tooltip de Horas / Oper.: las horas son de cada operario (lo que dura con todos a la vez)
  function ayudaHoras(h, ops) {
    const n = Math.max(Number(ops) || 1, 1); const hh = Number(h) || 0; const f = (x) => String(+x.toFixed(2)).replace('.', ',');
    return n > 1
      ? `${f(hh)} h de cada operario × ${n} operarios = ${f(hh * n)} h-persona. Dura ${f(hh)} h en el cuadrante con los ${n} a la vez. Si son ${f(hh)} h entre todos, pon ${f(hh / n)} h.`
      : `${f(hh)} h de trabajo. Con más operarios, las horas son de cada uno: total = horas × operarios.`;
  }
  const CAMPO_TXT = { nombre: 'nombre', titulo: 'título', duracion_h: 'horas', operarios_req: 'operarios', linea_id: 'área', notas: 'notas', descripcion: 'descripción', prioridad: 'prioridad', fecha_entrega: 'entrega', codigo: 'código', tipos: 'requisitos', recursos: 'recursos concretos', dependencias: 'dependencias', ot: 'OT', orden: 'posición', extra: 'datos extra', cliente: 'cliente', obra: 'obra', partida_id: 'partida', color: 'color',
    cantidad: 'cantidad', unidad: 'unidad', nota: 'nota', enlaces: 'enlaces', desglose: 'desglose de tiempos' };

  function abrirImportar() {
    Object.assign(imp, { archivo: null, nombre: '', resoluciones: {}, informe: null, composicion: null, paquete: null });
    $('#imp-ia').hidden = false; $('#dlg-importar-tit').textContent = 'Importar proyecto'; $('#imp-confirmar').textContent = 'Importar';
    $('#imp-informe').replaceChildren();
    $('#imp-estado').textContent = '';
    $('#imp-soltar').hidden = false;
    $('#imp-intro').hidden = false;
    $('#imp-confirmar').disabled = true;
    $('#imp-archivo').value = '';
    $('#dlg-importar').showModal();
  }

  async function leerArchivoImp(f) {
    if (!f) return;
    if (f.size > 2 * 1024 * 1024) return toast('El archivo pasa de 2 MB', true);
    let datos;
    try { datos = JSON.parse(await f.text()); }
    catch (e) { return pintarInforme({ ok: false, errores: [{ ruta: f.name, mensaje: `No es un JSON válido: ${e.message}` }] }); }
    Object.assign(imp, { archivo: datos, nombre: f.name, resoluciones: {} });
    await simularImp();
  }

  const enviarImp = (simular) => (imp.paquete ? api('POST', `/api/paquetes/${imp.paquete}/datos${simular ? '?simular=1' : ''}`, { destinos: imp.destinos, material: imp.material, resoluciones: imp.resoluciones })
    : api('POST', `/api/importar${simular ? '?simular=1' : ''}`, { archivo: imp.archivo, resoluciones: imp.resoluciones }));
  // 📦 las tareas, horas y material del paquete, a este mismo proyecto
  window.s360pasarDatos = async (paqueteId) => {
    abrirImportar(); Object.assign(imp, { paquete: paqueteId, archivo: {}, destinos: {}, material: true });
    $('#dlg-importar-tit').textContent = 'Pasar los datos del paquete a este proyecto'; $('#imp-confirmar').textContent = 'Pasar los datos'; $('#imp-soltar').hidden = true; $('#imp-intro').hidden = true; $('#imp-ia').hidden = true; await simularImp();
  };
  function seccionPaso(q) {
    const f = (n) => String(Math.round(n * 10) / 10).replace('.', ','); const dif = q.horas_despues - q.horas_antes; const cambia = (ref, v) => { imp.destinos = { ...q.destinos, [ref]: v }; simularImp(); };
    const lista = (xs) => el('ul', {}, xs.map((t) => el('li', {}, typeof t === 'string' ? t : `${t.codigo || ''} ${t.nombre} · ${t.externo ? 'externo' : `${f(t.horas)} h`}`)));
    const det = (tit, xs) => (xs.length ? el('details', {}, el('summary', {}, tit), lista(xs)) : null);
    return el('div', { class: 'pas' },
      el('div', { class: 'pas-h' }, el('b', {}, `${q.proyecto.codigo} · ${q.proyecto.nombre}`), el('span', {}, 'Trabajo propio: ', el('b', {}, `${f(q.horas_antes)} h`), ' ahora, ', el('b', { class: dif > 0 ? 'mas' : '' }, `${f(q.horas_despues)} h`), ' después', dif ? ` (${dif > 0 ? '+' : '−'}${f(Math.abs(dif))} h)` : '')),
      el('p', { class: 'ayuda' }, 'No cambian el cliente, los precios de las partidas, las condiciones ni nada que esté empezado, planificado o pedido.'),
      el('h4', {}, 'Dónde va cada fase'),
      el('div', { class: 'pas-f' }, q.fases.map((n) => { const d = q.destinos[n.ref]; const usadas = new Set(Object.entries(q.destinos).filter(([r]) => r !== n.ref).map(([, x]) => x.orden_id));
        return el('div', {}, el('span', {}, el('b', {}, n.titulo), el('small', {}, `${n.tareas} tarea${n.tareas === 1 ? '' : 's'}, ${f(n.horas)} h`)),
          el('select', { 'aria-label': `Partida de ${n.titulo}`, onchange: (ev) => cambia(n.ref, { partida_id: Number(ev.target.value), orden_id: null }) }, q.partidas.map((p) => el('option', { value: p.id, selected: p.id === d.partida_id }, `${p.codigo ? `${p.codigo} ` : ''}${p.nombre}`))),
          el('select', { 'aria-label': `OT de ${n.titulo}`, onchange: (ev) => cambia(n.ref, { partida_id: d.partida_id, orden_id: Number(ev.target.value) || null }) }, el('option', { value: '', selected: !d.orden_id }, 'En una OT nueva'),
            q.ots.filter((o) => o.partida_id === d.partida_id && !usadas.has(o.id)).map((o) => el('option', { value: o.id, selected: o.id === d.orden_id }, `En la ${o.codigo} ${o.titulo}`)))); })),
      el('label', { class: 'pas-m' }, el('input', { type: 'checkbox', checked: q.material, onchange: (ev) => { imp.material = ev.target.checked; simularImp(); } }), ' Pasar también el material, en lugar del que no se ha revisado ni pedido'),
      q.sin_ot.length ? el('p', { class: 'pas-av' }, `Se quedan sin trabajo, pero con su precio: ${q.sin_ot.join(', ')}. En el control de costes, sus horas contarán en la partida donde las pongas.`) : null,
      q.material && q.material_queda.length ? el('p', { class: 'pas-av' }, `Hay material ya revisado o pedido que se conserva (${q.material_queda.slice(0, 4).join(', ')}${q.material_queda.length > 4 ? '…' : ''}). Mira que no quede repetido.`) : null,
      det(`Tareas que se quitan: ${q.quitar.length}`, q.quitar), det(`Tareas que se quedan como están: ${q.quedan.length}`, q.quedan), det(`OT que desaparecen por quedar vacías: ${q.ots_quitar.length}`, q.ots_quitar),
      det(`OT que quedan vacías, porque tienen planos u otras cosas: ${q.ots_vacias.length}`, q.ots_vacias), det(`Material que se quita: ${q.material_quitar.length}`, q.material_quitar));
  }

  async function simularImp() {
    imp.ocupado = true;
    $('#imp-confirmar').disabled = true;
    $('#imp-estado').textContent = 'Comprobando…';
    try {
      let r = await enviarImp(true);
      // del paquete: un equipo que no existe no se da de alta sin que nadie lo pida (se puede cambiar abajo)
      const sin = imp.paquete && r.ok ? r.resolver.filter((e) => e.clase === 'tipo' && e.estado === 'falta' && e.accion === 'crear' && !imp.resoluciones[e.clave]) : [];
      if (sin.length) { for (const e of sin) imp.resoluciones[e.clave] = { accion: 'ignorar' }; r = await enviarImp(true); }
      pintarInforme(r);
    } catch (e) {
      $('#imp-estado').textContent = '';
      toast(e.message, true);
    } finally { imp.ocupado = false; }
  }

  function pintarInforme(r) {
    imp.informe = r;
    const caja = $('#imp-informe');
    $('#imp-soltar').hidden = !!imp.archivo && r.ok;
    $('#imp-intro').hidden = !!imp.archivo;
    $('#imp-confirmar').disabled = !r.ok || !puedeEditar();
    if (!r.ok) {
      $('#imp-estado').textContent = '';
      caja.replaceChildren(
        el('div', { class: 'imp-error' },
          el('h3', {}, `${imp.nombre ? imp.nombre + ': ' : ''}${r.errores.length} error${r.errores.length === 1 ? '' : 'es'} · no se puede importar`),
          el('p', { class: 'ayuda' }, 'Corrige el archivo en el compositor y vuelve a exportarlo. No se ha cambiado nada.'),
          el('ul', {}, r.errores.map((e) => el('li', {}, el('code', {}, e.ruta), ` ${e.mensaje}`)))));
      return;
    }
    const R = r.resumen;
    const n = (o) => [o.crear && `${o.crear} nueva${o.crear > 1 ? 's' : ''}`, o.actualizar && `${o.actualizar} cambian`,
      o.igual && `${o.igual} igual`, o.borrar && `${o.borrar} se borran`, o.baja && `${o.baja} fuera de presupuesto`].filter(Boolean).join(' · ') || '—';
    const accionTxt = { crear: 'Proyecto nuevo', actualizar: 'Se actualiza el proyecto', igual: 'Proyecto sin cambios' }[r.proyecto.accion];
    const hayCambios = r.cambios.length || r.proyecto.accion === 'crear';
    $('#imp-estado').textContent = hayCambios ? 'Vista previa: aún no se ha cambiado nada' : 'El archivo no trae cambios';

    caja.replaceChildren(...[
      r.paso ? seccionPaso(r.paso) : null,
      r.paso ? null : el('div', { class: `imp-proy ${r.proyecto.accion}` },
        el('span', { class: 'imp-accion' }, accionTxt),
        el('h3', {}, `${r.proyecto.codigo} · ${r.proyecto.nombre}`),
        el('dl', { class: 'imp-resumen' },
          el('dt', {}, 'Partidas'), el('dd', {}, n(R.partidas)),
          el('dt', {}, 'OTs'), el('dd', {}, n(R.ots)),
          el('dt', {}, 'Tareas'), el('dd', {}, n(R.tareas)),
          R.materiales && Object.values(R.materiales).some(Boolean) ? el('dt', {}, 'Material') : null,
          R.materiales && Object.values(R.materiales).some(Boolean) ? el('dd', {}, `${n(R.materiales)}${R.asignaciones_material ? ` · ${R.asignaciones_material} asignaciones a tareas` : ''}${R.a_logistica ? ` · ${R.a_logistica} partida(s) se envían a logística` : ''}`) : null,
          R.capacidades || R.equipos || R.herramientas ? el('dt', {}, 'Lo que piden') : null,
          R.capacidades || R.equipos || R.herramientas ? el('dd', {}, [R.capacidades && `${R.capacidades} capacidades`, R.equipos && `${R.equipos} equipos / subcontratas`, R.herramientas && `${R.herramientas} herramientas de mano`].filter(Boolean).join(' · ')) : null,
          R.desgloses ? el('dt', {}, 'Desglose') : null,
          R.desgloses ? el('dd', {}, `${R.desgloses} tarea(s) con desglose de tiempos`) : null,
          el('dt', {}, 'Horas'), el('dd', {}, `${durTxt(R.horas)} de duración · ${durTxt(R.horas_persona)} horas-persona`),
          R.dependencias ? el('dt', {}, 'Dependencias') : null, R.dependencias ? el('dd', {}, `${R.dependencias} «después de»`) : null,
          R.condiciones.crear || R.condiciones.quitar ? el('dt', {}, 'Condiciones') : null,
          R.condiciones.crear || R.condiciones.quitar ? el('dd', {}, [R.condiciones.crear && `${R.condiciones.crear} nuevas`, R.condiciones.quitar && `${R.condiciones.quitar} se quitan`].filter(Boolean).join(' · ')) : null)),
      seccionResolver(r),
      r.avisos.length ? el('details', { class: 'imp-avisos', open: r.avisos.length <= 6 },
        el('summary', {}, `${r.avisos.length} aviso${r.avisos.length > 1 ? 's' : ''}`),
        el('ul', {}, r.avisos.map((a) => el('li', {}, a.mensaje)))) : null,
      r.cambios.length ? el('details', { class: 'imp-cambios', open: r.proyecto.accion !== 'crear' && r.cambios.length <= 15 },
        el('summary', {}, `Detalle de cambios (${r.cambios.length})`),
        el('ul', {}, r.cambios.map(lineaCambio))) : null,
    ].filter(Boolean));
  }

  function lineaCambio(c) {
    const signo = { crear: '+', actualizar: '~', borrar: '−', baja: '!' }[c.accion];
    const nivel = { proyecto: 'Proyecto', partida: 'Partida', ot: 'OT', tarea: 'Tarea', material: 'Material' }[c.nivel];
    const corto = (v) => { const x = v == null || v === '' ? '—' : String(v); return x.length > 40 ? x.slice(0, 40) + '…' : x; };
    const campos = c.campos ? Object.entries(c.campos).map(([k, [a, b]]) =>
      k === 'extra' ? 'datos extra' : `${CAMPO_TXT[k] || k}: ${corto(k === 'prioridad' ? PRIORIDADES[a] : a)} → ${corto(k === 'prioridad' ? PRIORIDADES[b] : b)}`) : [];
    return el('li', { class: `c-${c.accion}` },
      el('b', { class: 'c-signo' }, signo), ` ${nivel} `, el('span', {}, `${c.codigo ? c.codigo + ' · ' : ''}${c.nombre}`),
      c.horas ? el('span', { class: 'ayuda' }, ` · ${durTxt(c.horas)}`) : null,
      c.accion === 'baja' ? el('span', { class: 'ayuda' }, ' · ya no está en el presupuesto, se conserva porque tiene planificación') : null,
      campos.length ? el('span', { class: 'ayuda' }, ` · ${campos.join(' · ')}`) : null);
  }

  // Nombres del archivo que no coinciden con lo que hay en el planificador
  function seccionResolver(r) {
    const usados = r.usados.length
      ? el('p', { class: 'ayuda' }, `${r.usados.length} nombre${r.usados.length > 1 ? 's' : ''} del archivo coincide${r.usados.length > 1 ? 'n' : ''} con áreas, tipos o recursos que ya existen.`)
      : null;
    if (!r.resolver.length) return el('div', { class: 'imp-resolver' }, usados);
    const orden = { area_tipo: 0, area: 1, capacidad: 2, tipo: 3, recurso: 4 };
    const lista = [...r.resolver].sort((a, b) => orden[a.clase] - orden[b.clase] || (a.subclase || '').localeCompare(b.subclase || ''));
    return el('div', { class: 'imp-resolver' },
      el('h4', {}, 'Nombres que no coinciden'),
      el('p', { class: 'ayuda' }, 'Elige qué hacer con cada uno. Lo que asocies a algo existente se recuerda para la próxima importación.'),
      el('table', {},
        el('thead', {}, el('tr', {}, el('th', {}, 'En el archivo'), el('th', {}, 'Qué es'), el('th', { class: 'num' }, 'Tareas'), el('th', {}, 'Qué hacer'))),
        el('tbody', {}, lista.map((e) => {
          const [badge, ayudaBadge] = ESTADO_RES[e.elegido ? 'elegido' : e.estado] || [e.estado, ''];
          const clase = e.clase === 'tipo' ? CLASE_TXT.tipo[e.subclase] : CLASE_TXT[e.clase];
          const valor = e.accion === 'asociar' ? `asociar:${e.id}` : e.accion;
          const sel = el('select', {
            'aria-label': `Qué hacer con «${e.nombre}»`, disabled: !puedeEditar(),
            onchange: (ev) => {
              const [accion, id] = ev.target.value.split(':');
              imp.resoluciones[e.clave] = accion === 'asociar' ? { accion, id: Number(id) } : { accion };
              simularImp();
            },
          },
          e.puede.includes('crear') ? el('option', { value: 'crear', selected: valor === 'crear' },
            e.clase === 'tipo' ? `Crear «${e.nombre}»` : e.clase === 'capacidad' ? `Crear capacidad «${e.nombre}»${e.familia ? ` (${e.familia})` : ''}` : `Crear área «${e.nombre}»`) : null,
          e.puede.includes('asociar') && e.opciones.length ? el('optgroup', { label: 'Usar uno que ya existe' },
            e.opciones.map((o) => el('option', { value: `asociar:${o.id}`, selected: valor === `asociar:${o.id}` }, o.nombre))) : null,
          el('option', { value: 'ignorar', selected: valor === 'ignorar' },
            e.clase === 'area' || e.clase === 'area_tipo' ? 'Sin área (se elige al planificar)' : 'No pedirlo'));
          return el('tr', { class: e.accion === 'ignorar' ? 'ignorado' : '' },
            el('td', {}, el('span', { class: 'imp-nombre' }, e.nombre),
              e.desde?.length ? el('span', { class: 'ayuda' }, ` ← «${e.desde.join('», «')}»`) : null,
              el('span', { class: `imp-badge ${e.estado}`, title: ayudaBadge }, badge)),
            el('td', { class: 'ayuda' }, clase),
            el('td', { class: 'num' }, String(e.usos)),
            el('td', {}, sel));
        }))),
      usados);
  }

  async function confirmarImp() {
    if (!imp.archivo || imp.ocupado) return;
    $('#imp-confirmar').disabled = true;
    $('#imp-estado').textContent = 'Importando…';
    try {
      const r = await enviarImp(false);
      if (!r.ok) return pintarInforme(r);
      $('#dlg-importar').close();
      if (imp.composicion) await api('POST', `/api/composiciones/${imp.composicion}/creada`, { proyecto_id: r.proyecto.id }).catch(() => {});
      const R = r.resumen.tareas;
      toast(imp.paquete ? `Datos pasados a ${r.paso.proyecto.codigo}: ${R.crear} tareas nuevas, ${r.paso.quitar.length} quitadas${R.actualizar ? `, ${R.actualizar} actualizadas` : ''}` : `${r.proyecto.codigo} importado: ${R.crear} tareas nuevas, ${R.actualizar} actualizadas${R.borrar ? `, ${R.borrar} borradas` : ''}`);
      // la importación puede haber creado tipos de recurso y áreas
      [estado.catalogo] = await Promise.all([api('GET', '/api/catalogo'), cargarProyectos()]);
      estado.otId = null; estado.ot = null; pintarOT();
      await elegirProyecto(r.paso?.proyecto.id || r.proyecto.id);
    } catch (e) {
      toast(e.message, true);
      $('#imp-estado').textContent = '';
      $('#imp-confirmar').disabled = false;
    }
  }

  function prepararImportar() {
    $('#btn-importar').hidden = !puedeEditar();
    $('#btn-importar').onclick = abrirImportar;
    $('#dlg-importar-cerrar').onclick = () => $('#dlg-importar').close();
    $('#imp-cancelar').onclick = () => $('#dlg-importar').close();
    $('#imp-confirmar').onclick = confirmarImp;
    const zona = $('#imp-soltar');
    $('#imp-archivo').onchange = (ev) => leerArchivoImp(ev.target.files[0]);
    zona.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); $('#imp-archivo').click(); } });
    zona.addEventListener('dragover', (ev) => { ev.preventDefault(); zona.classList.add('encima'); });
    zona.addEventListener('dragleave', () => zona.classList.remove('encima'));
    zona.addEventListener('drop', (ev) => { ev.preventDefault(); zona.classList.remove('encima'); leerArchivoImp(ev.dataTransfer.files[0]); });
  }


  /* ---------- 📜 Movimientos del proyecto: gestión por departamento (parte de oficina) y lo que se ha hecho ---------- */
  async function abrirMovimientos() {
    const p = estado.proyectos.find((x) => x.id === estado.proyectoId);
    if (!p) return;
    const dlg = el('dialog', { class: 'dlg-of', style: 'max-width:900px', 'aria-labelledby': 'mv-tit' });
    const cuerpo = el('div', {}, el('p', { class: 'ayuda' }, 'Cargando…'));
    dlg.append(el('div', { class: 'cab-panel' }, el('h2', { id: 'mv-tit' }, `📜 Movimientos · ${p.codigo} ${p.alias || p.nombre}`),
      el('button', { type: 'button', class: 'ghost', 'aria-label': 'Cerrar', onclick: () => dlg.close() }, '✕')), cuerpo);
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg); dlg.showModal();
    const hh = (n) => { const m = Math.round((n || 0) * 60); return `${Math.floor(m / 60)} h${m % 60 ? ` ${String(m % 60).padStart(2, '0')}` : ''}`; };
    const eur = (n) => (n == null ? '' : `${Number(n).toLocaleString('es-ES', { maximumFractionDigits: 0 })} €`);
    let area = '';
    const pintar = async () => {
      let d;
      try { d = await api('GET', `/api/proyectos/${p.id}/movimientos${area ? `?area=${area}` : ''}`); } catch (e) { cuerpo.replaceChildren(el('p', { class: 'ayuda' }, e.message)); return; }
      const max = Math.max(1, ...d.departamentos.map((x) => x.horas));
      const resumen = el('section', {},
        el('h3', {}, 'Gestión del proyecto por departamento'),
        el('p', { class: 'ayuda' }, 'Horas de oficina de este proyecto (OT «Gestión del proyecto» y las tareas de logística, oficina técnica y compras de cada OT). La preventa son las horas de sus presupuestos antes de ganarlo: cuentan aquí y también en el coste de vender.'),
        d.departamentos.length ? el('table', { class: 'tabla mv-deps' }, el('tbody', {}, d.departamentos.map((x) => el('tr', {},
          el('td', {}, el('b', {}, x.departamento), x.preventa ? el('div', { class: 'ayuda' }, `incluye ${hh(x.preventa)} de preventa`) : null),
          el('td', { class: 'ayuda' }, x.ots.join(', ')), el('td', { class: 'num' }, hh(x.horas)),
          el('td', {}, el('div', { class: 'mv-barra' }, el('div', { style: `width:${Math.round((x.horas / max) * 100)}%` }))),
          d.euros ? el('td', { class: 'num' }, eur(x.coste)) : null)),
        el('tr', {}, el('td', {}, el('b', {}, 'Total')), el('td'), el('td', { class: 'num' }, el('b', {}, hh(d.total))), el('td'), d.euros ? el('td', { class: 'num' }, el('b', {}, eur(d.coste))) : null)))
          : el('p', { class: 'ayuda' }, 'Aún no hay horas de oficina en este proyecto.'),
        d.gg_presupuestado != null ? el('p', {}, `Gastos generales presupuestados: ${eur(d.gg_presupuestado)} · gestión real ${eur(d.coste)} · `, el('b', { class: d.consumido_pct > 100 ? 'of-rojo' : d.consumido_pct > 75 ? 'of-naranja' : 'of-verde' }, `${d.consumido_pct} % consumido`)) : null);
      const feed = d.ver_log ? el('section', {},
        el('h3', {}, 'Lo que se ha hecho'),
        el('div', { class: 'mv-chips' }, [['', 'Todas'], ...Object.entries(d.areas)].map(([k, n]) => el('button', { type: 'button', class: area === k ? '' : 'ghost', onclick: () => { area = k; pintar(); } }, n))),
        d.movimientos.length ? el('div', { class: 'mv-feed' }, el('ul', {}, d.movimientos.map((m) => el('li', {},
          el('span', { class: 'ayuda', style: 'min-width:7.5rem' }, new Date(m.en).toLocaleString('es-ES', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })),
          el('span', { style: 'flex:1' }, m.texto, m.ot ? ` · ${m.ot}` : '', m.p2_codigo ? ` · ${m.p2_codigo}` : ''),
          el('span', { class: 'ayuda' }, `${m.usuario || ''}${m.area_nombre ? ` · ${m.area_nombre}` : ''}`)))))
          : el('p', { class: 'ayuda' }, 'Nada apuntado todavía (se apunta desde el 16/12/2026).'))
        : null;
      cuerpo.replaceChildren(resumen, feed);
    };
    pintar();
  }

  /* ---------- partidas del proyecto (diálogo) ---------- */
  function abrirPartidas() {
    const p = estado.proyectos.find((x) => x.id === estado.proyectoId);
    $('#dlg-partidas-tit').textContent = `Partidas · ${p?.codigo || ''} ${p?.nombre || ''}`;
    $('#form-partida').hidden = !puedeEditar();
    pintarPartidasDlg();
    $('#dlg-partidas').showModal();
  }

  function pintarPartidasDlg() {
    const editar = puedeEditar();
    const guardar = (pa, k) => async (ev) => {
      const v = ev.target.value.trim();
      if (v === (pa[k] || '')) return;
      if (k === 'nombre' && !v) { ev.target.value = pa.nombre; return toast('El nombre es obligatorio', true); }
      try { await api('PATCH', `/api/partidas/${pa.id}`, { [k]: v }); toast('Guardado'); await cargarOTs(); await cargarOT(); }
      catch (e) { toast(e.message, true); ev.target.value = pa[k] || ''; }
    };
    if (editar) {
      ordenArrastrable($('#partidas-tbody'), async (nuevos) => {
        try { await api('PUT', `/api/proyectos/${estado.proyectoId}/partidas/orden`, { ids: nuevos }); toast('Orden guardado'); await cargarOTs(); }
        catch (e) { toast(e.message, true); }
        pintarPartidasDlg();
      });
    }
    $('#partidas-tbody').replaceChildren(...(estado.partidas.length ? estado.partidas.map((pa) => el('tr', { 'data-id': pa.id },
      el('td', { class: 'ord' }, editar ? asaOrden(pa.nombre) : ''),
      el('td', {}, el('input', { value: pa.codigo || '', maxlength: 30, 'aria-label': 'Código', placeholder: '—', disabled: !editar, onchange: guardar(pa, 'codigo') })),
      el('td', {}, el('input', { value: pa.nombre, maxlength: 120, 'aria-label': 'Nombre', disabled: !editar, onchange: guardar(pa, 'nombre') })),
      el('td', { class: 'num-txt' }, `${pa.ots} OT · ${durTxt(pa.horas)}`),
      el('td', {}, editar ? el('button', {
        type: 'button', class: 'ghost borrar', disabled: pa.ots > 0,
        title: pa.ots ? 'Tiene OTs: muévelas a otra partida para poder borrarla' : 'Borrar partida',
        'aria-label': `Borrar ${pa.nombre}`,
        onclick: async () => {
          try { await api('DELETE', `/api/partidas/${pa.id}`); toast('Partida borrada'); await cargarOTs(); pintarPartidasDlg(); }
          catch (e) { toast(e.message, true); }
        },
      }, '✕') : ''),
    )) : [el('tr', {}, el('td', { colspan: 5, class: 'ayuda' }, 'Este proyecto no tiene partidas. Crea la primera arriba.'))]));
  }

  /* ---------- altas y borrados ---------- */
  function prepararFormularios() {
    $('#btn-nuevo-proyecto').onclick = () => nuevoProyecto();

    $('#form-ot').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      try {
        const pid = ev.target.partida_id.value;
        const o = await api('POST', '/api/ordenes', {
          titulo: ev.target.titulo.value, proyecto_id: estado.proyectoId, partida_id: pid ? Number(pid) : null,
        });
        ev.target.titulo.value = '';
        toast(`${o.codigo} creada`);
        await Promise.all([cargarOTs(), cargarProyectos()]);
        await elegirOT(o.id);
        $('#form-tarea input[name=nombre]').focus();
      } catch (e) { toast(e.message, true); }
    });

    $('#form-tarea').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const f = ev.target;
      try {
        await api('POST', `/api/ordenes/${estado.otId}/tareas`, {
          nombre: f.nombre.value, duracion_h: Number(f.duracion_h.value), operarios_req: Number(f.operarios_req.value),
        });
        f.nombre.value = '';
        f.nombre.focus();
        toast('Tarea añadida');
        await refrescarOT();
      } catch (e) { toast(e.message, true); }
    });

    prepararImportar();
    $('#btn-partidas').onclick = abrirPartidas;
    $('#btn-movimientos').onclick = abrirMovimientos;
    $('#dlg-partidas-cerrar').onclick = () => $('#dlg-partidas').close();
    $('#form-partida').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      try {
        await api('POST', '/api/partidas', { proyecto_id: estado.proyectoId, codigo: ev.target.codigo.value, nombre: ev.target.nombre.value });
        ev.target.reset();
        ev.target.codigo.focus();
        toast('Partida creada');
        await cargarOTs();
        pintarPartidasDlg();
      } catch (e) { toast(e.message, true); }
    });

    $('#proyecto-borrar').onclick = async () => {
      const p = estado.proyectos.find((x) => x.id === estado.proyectoId);
      if (!p || !confirm(`¿Borrar el proyecto ${p.codigo}?`)) return;
      try {
        await api('DELETE', `/api/proyectos/${p.id}`);
        toast('Proyecto borrado');
        estado.proyectoId = null; estado.otId = null; estado.ot = null;
        guardarURL(); pintarFichaProyecto(); pintarOT();
        await cargarProyectos();
      } catch (e) { toast(e.message, true); }
    };

    $('#ot-borrar').onclick = async () => {
      const o = estado.ot;
      if (!o || !confirm(`¿Borrar ${o.codigo} y sus tareas?`)) return;
      try {
        await api('DELETE', `/api/ordenes/${o.id}`);
        toast('OT borrada');
        estado.otId = null; estado.ot = null;
        guardarURL(); pintarOT();
        await Promise.all([cargarOTs(), cargarProyectos()]);
      } catch (e) { toast(e.message, true); }
    };

    $('#buscar-proyecto').oninput = pintarProyectos;
    $('#ver-cerrados').onchange = pintarProyectos;
    $('#salir').onclick = async () => { await api('POST', '/api/logout'); location.href = '/login.html'; };
  }

  /* ---------- arranque ---------- */
  async function init() {
    try { estado.usuario = await api('GET', '/api/me'); } catch { return; }
    window.s360.iniciar(estado.usuario);
    window.s360Divisores?.preparar(document.querySelector('main.gestion'), {
      clave: 'proyectos', desde: 1201, restoMin: 420,
      columnas: [{ min: 200, titulo: 'Ancho de la lista de proyectos' }, { min: 320, titulo: 'Ancho del proyecto' }],
    });
    window.s360Divisores?.columnas(document.querySelector('.tabla-tareas'), 'tareas');
    window.s360.alCambiar(async () => {
      await Promise.all([cargarProyectos(), estado.proyectoId ? cargarOTs() : null, estado.otId ? cargarOT() : null]);
      if (estado.proyectoId) pintarFichaProyecto();
    });
    $('#btn-nuevo-proyecto').hidden = !puedeEditar();
    prepararFormularios();

    [estado.catalogo] = await Promise.all([api('GET', '/api/catalogo'), cargarProyectos()]);

    const q = new URLSearchParams(location.search);
    let p = Number(q.get('p')) || null;
    const ot = Number(q.get('ot')) || null;
    // Viniendo del cuadrante solo llega la OT: se busca su proyecto
    if (ot && !p) p = (await api('GET', `/api/ordenes/${ot}`).catch(() => null))?.proyecto_id || null;
    if (p && estado.proyectos.some((x) => x.id === p)) {
      await elegirProyecto(p);
      if (ot) await elegirOT(ot);
      // viniendo de logística (material de una tarea): se señala la tarea
      const tarea = Number(q.get('tarea')) || null;
      const fila = tarea && document.querySelector(`#tareas-tbody tr[data-id="${tarea}"]`);
      if (fila) {
        fila.scrollIntoView({ block: 'center' });
        fila.classList.add('destacada');
        setTimeout(() => fila.classList.remove('destacada'), 4000);
      }
    } else if (estado.proyectos.length) {
      await elegirProyecto(estado.proyectos[0].id);
    }
    // Desde el compositor: el borrador ya cargado en la vista previa de la importación
    const comp = Number(q.get('componer')) || null;
    if (comp) {
      try {
        const archivo = await api('GET', `/api/composiciones/${comp}/archivo`);
        abrirImportar();
        Object.assign(imp, { archivo, nombre: `Compositor · ${archivo.proyecto?.nombre || ''}`, resoluciones: {}, composicion: comp });
        $('#imp-soltar').hidden = true; $('#imp-intro').hidden = true;
        await simularImp();
      } catch (e) { toast(e.message, true); }
      history.replaceState(null, '', '/proyectos.html');
    }
  }

  init();
})();
