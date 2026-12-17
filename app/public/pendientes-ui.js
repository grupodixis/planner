/* 📋 Lista de pendientes (la pinta igual el ordenador, pendientes.html, y el móvil, Mi día › Mis pendientes).
   window.Pendientes.montar(caja, { movil, toast }) → { recargar }
   En el centro GTD (gtd.js) va «incrustado»: sin su cabecera (las listas las elige la botonera de arriba), con
   filtros pequeños, filas que se seleccionan (alElegir) y se arrastran al calendario, y ver = mios | espera. */
(() => {
  'use strict';
  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k === 'value') n.value = v ?? '';
      else if (v != null && v !== false) n.setAttribute(k, v === true ? '' : v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };
  const api = (...a) => window.s360.api(...a);
  const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
  const GRUPOS = {
    prioridad: ['★', 'Prioritario', 'Lo ha marcado el responsable: va siempre arriba'],
    frena: ['✋', 'Primero: hay quien espera por esto', 'Vencido, ruta crítica ⚡, aprobaciones o la tarea de detrás empieza ya'],
    hoy: ['☀', 'Hoy', null],
    semana: ['📅', 'Esta semana', null],
    luego: ['🗓', 'Más adelante', null],
    espera: ['⏳', 'Esperando a otros', 'No depende de ti'],
    libre: ['🙋', 'Del departamento, sin dueño', 'Lo reparte el responsable; puedes pedirlo'],
  };

  function cuando(f, hoy) {
    if (!f) return '';
    if (f === hoy) return 'hoy';
    const d = (new Date(`${f}T12:00:00Z`) - new Date(`${hoy}T12:00:00Z`)) / 864e5;
    if (d === -1) return 'ayer';
    if (d === 1) return 'mañana';
    if (d < 0) return `hace ${-d} días`;
    const w = new Date(`${f}T12:00:00Z`);
    return d < 7 ? `${DIAS[w.getUTCDay()]} ${w.getUTCDate()}` : `${f.slice(8, 10)}/${f.slice(5, 7)}`;
  }

  function montar(caja, { movil = false, toast = (m) => window.s360.aviso(m), incrustado = false, alElegir = null, alDatos = null } = {}) {
    const est = { modo: 'persona', usuario: null, departamento: null, d: null, yo: window.s360.usuario?.(), ver: 'mios', filtro: '', sel: null };
    const pref = (k, v) => { try { if (v === undefined) return localStorage.getItem(`s360.pend.${k}`); localStorage.setItem(`s360.pend.${k}`, v); } catch { return null; } return null; };
    if (!movil && !incrustado) { const dep = Number(pref('dep')); if (dep) { est.modo = 'departamento'; est.departamento = dep; } }

    async function recargar() {
      const q = est.modo === 'departamento' ? `?departamento=${est.departamento}` : est.usuario ? `?usuario=${est.usuario}` : '';
      try { est.d = await api('GET', `/api/lista-pendientes${q}`); }
      catch (e) {
        if (est.modo !== 'persona') { est.modo = 'persona'; est.departamento = null; pref('dep', ''); return recargar(); }
        caja.replaceChildren(el('p', { class: 'aviso' }, e.message)); return;
      }
      alDatos?.(est.d);
      pintar();
    }
    const hacer = (fn, ok) => async (ev) => {
      const b = ev?.currentTarget; if (b) b.disabled = true;
      try { await fn(); if (ok) toast(ok); await recargar(); window.s360.refrescarPendientes?.(); }
      catch (e) { toast(e.message, true); if (b) b.disabled = false; }
    };
    const propia = () => est.modo === 'persona' && (!est.usuario || est.usuario === est.yo?.id);

    /* ---------- cabecera: de quién es la lista ---------- */
    function cabecera() {
      const d = est.d;
      const mios = d.departamentos.filter((x) => x.soy_responsable || (!movil && (x.id === (d.persona?.departamento_id ?? null) || x.id === est.departamento)));
      const chip = (txt, activo, fn) => el('button', { type: 'button', class: `pd-chip${activo ? ' on' : ''}`, 'aria-pressed': String(activo), onclick: fn }, txt);
      const chips = [chip('Mis pendientes', propia(), () => { est.modo = 'persona'; est.usuario = null; est.departamento = null; pref('dep', ''); recargar(); })];
      if (!movil || mios.length) for (const x of mios) chips.push(chip(x.nombre.replace(/^Departamento (de |)/i, 'Dpto. '), est.modo === 'departamento' && est.departamento === x.id, () => { est.modo = 'departamento'; est.departamento = x.id; est.usuario = null; if (!movil) pref('dep', x.id); recargar(); }));
      if (est.modo === 'persona' && !propia() && d.persona) chips.push(chip(d.persona.nombre, true, () => {}));
      const n = (g) => d.items.filter((x) => x.grupo === g).length;
      const kpi = (txt, v, cls) => el('div', { class: `pd-kpi ${cls || ''}` }, el('small', {}, txt), el('b', {}, String(v)));
      return [
        el('div', { class: 'pd-barra' },
          el('div', { class: 'pd-chips', role: 'group', 'aria-label': 'Lista de' }, chips),
          movil ? null : el('div', { class: 'pd-acc' },
            d.modo === 'departamento' && d.personas?.length ? el('select', { 'aria-label': 'Ver la lista de', onchange: (ev) => { if (!ev.target.value) return; est.modo = 'persona'; est.usuario = Number(ev.target.value); recargar(); } },
              el('option', { value: '' }, 'Ver la lista de…'), d.personas.map((p) => el('option', { value: p.id }, p.nombre))) : null,
            el('button', { type: 'button', onclick: () => editar(null) }, '＋ Nuevo pendiente'),
            (est.yo?.permisos || []).some((k) => k === 'recursos' || k === 'usuarios') ? el('button', { type: 'button', class: 'ghost', title: 'Responsable de cada departamento y en qué departamento está cada persona', onclick: equipo }, '⚙ Equipo') : null)),
        el('div', { class: 'pd-kpis' },
          kpi('Prioritario y frena a otros', n('prioridad') + n('frena'), n('prioridad') + n('frena') ? 'rojo' : ''),
          kpi('Para hoy', n('hoy')),
          kpi('Esta semana', n('semana')),
          d.peticiones.length ? kpi('Peticiones por decidir', d.peticiones.length, 'azul') : n('libre') ? kpi('Sin dueño', n('libre'), 'azul') : kpi('Esperando a otros', n('espera'))),
      ];
    }

    // incrustado: título, filtros pequeños (en vez de las tarjetas grandes de números) y ＋ Pendiente
    function cabeceraCorta() {
      const d = est.d;
      const n = (gs) => d.items.filter((x) => x.url !== '/bandeja.html' && gs.includes(x.grupo)).length;
      const todos = d.items.filter((x) => x.url !== '/bandeja.html' && x.grupo !== 'espera').length;
      const f = (k, txt, num, rojo) => el('button', { type: 'button', class: `pd-f${est.filtro === k ? ' on' : ''}${rojo && num ? ' rojo' : ''}`, 'aria-pressed': String(est.filtro === k),
        onclick: () => { est.filtro = k; pintar(); } }, txt, num != null ? el('span', {}, ` ${num}`) : null);
      const tit = est.ver === 'espera' ? '⏳ Esperando a otros' : est.modo === 'departamento' ? `🏢 ${(d.departamentos.find((x) => x.id === est.departamento)?.nombre || 'Departamento').replace(/^Departamento (de |)/i, 'Dpto. ')}` : '📋 Mis pendientes';
      return el('div', { class: 'pd-inc-cab' },
        el('h2', {}, tit),
        est.ver === 'espera' ? null : [f('', 'Todo', todos), f('prioridad', '★ Prioritario', n(['prioridad', 'frena']), true), f('hoy', 'Hoy', n(['hoy'])), f('semana', 'Semana', n(['semana']))],
        el('span', { style: 'flex:1' }),
        d.modo === 'departamento' && d.personas?.length ? el('select', { 'aria-label': 'Ver la lista de', onchange: (ev) => { if (!ev.target.value) return; est.modo = 'persona'; est.usuario = Number(ev.target.value); recargar(); } },
          el('option', { value: '' }, 'De…'), d.personas.map((p) => el('option', { value: p.id }, p.nombre))) : null,
        el('button', { type: 'button', class: 'ghost', onclick: () => editar(null) }, '＋ Pendiente'),
        (est.yo?.permisos || []).some((k) => k === 'recursos' || k === 'usuarios') ? el('button', { type: 'button', class: 'ghost', title: 'Responsable de cada departamento y en qué departamento está cada persona', 'aria-label': 'Equipo', onclick: equipo }, '⚙') : null);
    }

    /* ---------- peticiones «la quiero yo» que decide el responsable ---------- */
    function peticiones() {
      const p = est.d.peticiones;
      if (!p.length) return null;
      return el('section', { class: 'pd-grupo pd-pet' },
        el('h3', {}, '🙋 Piden quedarse con…'),
        el('ul', { class: 'pd-lista' }, p.map((x) => el('li', { class: 'pd-fila' },
          el('span', { class: 'pd-ico', 'aria-hidden': 'true' }, '🙋'),
          el('div', { class: 'pd-txt' }, el('b', {}, x.titulo), el('small', {}, `Lo pide ${x.quien}`)),
          el('div', { class: 'pd-bts' },
            el('button', { type: 'button', class: 'primario', onclick: hacer(() => api('POST', `/api/lista-pendientes/peticiones/${x.id}`, { decision: 'aceptar' }), `Asignado a ${x.quien}`) }, 'Autorizar'),
            el('button', { type: 'button', class: 'ghost', onclick: hacer(() => api('POST', `/api/lista-pendientes/peticiones/${x.id}`, { decision: 'rechazar' }), 'Rechazada') }, 'Rechazar'))))));
    }

    /* ---------- una fila ---------- */
    function fila(x, grupo, lista, i, grande) {
      const d = est.d;
      const ir = x.url ? el('a', { class: `boton${grande || i === 0 && ['prioridad', 'frena'].includes(grupo) ? ' primario' : ''}`, href: x.url }, x.accion || 'Abrir') : null;
      const bts = [];
      if (x.sin_dueno) {
        if (d.puede_repartir && d.modo === 'departamento' && d.personas?.length) {
          bts.push(el('select', { class: 'pd-asignar', 'aria-label': `Asignar «${x.titulo}» a`, onchange: (ev) => { const v = Number(ev.target.value); if (v) hacer(() => api('POST', '/api/lista-pendientes/asignar', { clave: x.clave, usuario_id: v }), 'Asignado')(); } },
            el('option', { value: '' }, x.peticiones.length ? `Asignar (lo piden: ${x.peticiones.map((p) => p.nombre).join(', ')})` : 'Asignar a…'), d.personas.map((p) => el('option', { value: p.id }, p.nombre))));
        } else if (x.pedida_por_mi) {
          bts.push(el('button', { type: 'button', class: 'ghost', title: 'Anular la petición', onclick: hacer(() => api('POST', '/api/lista-pendientes/pedir/anular', { clave: x.clave }), 'Petición anulada') }, '✓ Pedida'));
        } else if (x.puede_pedir) {
          bts.push(el('button', { type: 'button', onclick: hacer(async () => { const r = await api('POST', '/api/lista-pendientes/pedir', { clave: x.clave }); toast(r.asignada ? 'Ahora es tuyo' : 'Pedido: te avisamos cuando lo decida el responsable'); }) }, '🙋 La quiero yo'));
        }
      }
      if (ir) bts.push(ir);
      if (x.puede_cerrar && !x.sin_dueno) bts.push(el('button', { type: 'button', class: 'pd-hecho', title: 'Marcar como hecho (queda hecho también en su sitio)', onclick: hacer(() => api('POST', '/api/lista-pendientes/cerrar', { clave: x.clave }), '✔ Hecho') }, '✔ Hecho'));
      const menos = [];
      if (x.puede_priorizar && !x.sin_dueno) menos.push(el('button', { type: 'button', class: `ghost pd-estrella${x.prioridad ? ' on' : ''}`, title: x.prioridad ? 'Quitar la prioridad' : 'Marcar como prioritario: irá siempre arriba', 'aria-pressed': String(!!x.prioridad), onclick: hacer(() => api('POST', '/api/lista-pendientes/prioridad', { clave: x.clave, prioridad: !x.prioridad })) }, '★'));
      if (propia() && lista.length > 1 && !['libre'].includes(grupo)) {
        const mover = (dir) => hacer(() => { const cl = lista.map((y) => y.clave); const j = i + dir; [cl[i], cl[j]] = [cl[j], cl[i]]; return api('POST', '/api/lista-pendientes/orden', { claves: cl }); });
        menos.push(el('button', { type: 'button', class: 'ghost pd-mover', title: 'Subir', 'aria-label': 'Subir', disabled: i === 0, onclick: mover(-1) }, '▲'),
          el('button', { type: 'button', class: 'ghost pd-mover', title: 'Bajar', 'aria-label': 'Bajar', disabled: i === lista.length - 1, onclick: mover(1) }, '▼'));
      }
      if (x.editable && (d.puede_repartir || propia())) menos.push(el('button', { type: 'button', class: 'ghost', title: 'Cambiar', 'aria-label': 'Cambiar', onclick: () => editar(x) }, '✎'));
      const quien = d.modo === 'departamento' && x.quien.length ? x.quien.join(', ') : null;
      const fecha = cuando(x.fecha, d.hoy);
      const li = el('li', { class: `pd-fila g-${grupo}${x.vencida ? ' vencida' : ''}${grande ? ' grande' : ''}${est.sel === x.clave ? ' sel' : ''}` },
        el('span', { class: 'pd-ico', 'aria-hidden': 'true' }, x.icono),
        el('div', { class: 'pd-txt' },
          el('b', {}, x.prioridad ? el('span', { class: 'pd-star', title: `Prioritario (lo marcó ${x.prioridad})` }, '★ ') : null, x.titulo,
            x.alias ? el('span', { class: 'pd-alias' }, x.alias) : null, quien ? el('span', { class: 'pd-quien' }, `👤 ${quien}`) : null),
          x.porque ? el('small', {}, x.porque) : null),
        el('span', { class: `pd-fecha${x.vencida ? ' tarde' : ''}`, title: x.fecha || '' }, fecha),
        el('div', { class: 'pd-bts' }, bts, menos.length ? el('span', { class: 'pd-menos' }, menos) : null));
      if (incrustado) {
        li.tabIndex = 0;
        li.draggable = true;
        const elegir = () => { est.sel = x.clave; caja.querySelectorAll('.pd-fila.sel').forEach((n) => n.classList.remove('sel')); li.classList.add('sel'); alElegir?.(x); };
        li.addEventListener('click', (ev) => { if (!ev.target.closest('button, a, select')) elegir(); });
        li.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && ev.target === li) elegir(); });
        li.addEventListener('dragstart', (ev) => ev.dataTransfer.setData('application/x-gtd', JSON.stringify({ tipo: 'pendiente', titulo: x.titulo, proyecto_id: x.proyecto_id || null, expediente_id: x.expediente_id || null, clave: x.clave })));
      }
      return li;
    }

    function pintar() {
      const d = est.d;
      const porGrupo = new Map();
      const FILTRO = { prioridad: ['prioridad', 'frena'], hoy: ['hoy'], semana: ['semana'] };
      const vale = (x) => !incrustado || (x.url !== '/bandeja.html'
        && (est.ver === 'espera' ? x.grupo === 'espera' : x.grupo !== 'espera')
        && (!est.filtro || FILTRO[est.filtro].includes(x.grupo)));
      for (const x of d.items.filter(vale)) { if (!porGrupo.has(x.grupo)) porGrupo.set(x.grupo, []); porGrupo.get(x.grupo).push(x); }
      const secciones = [];
      let primera = true;
      for (const [g, [ico, tit, ayuda]] of Object.entries(GRUPOS)) {
        const lista = porGrupo.get(g) || [];
        if (!lista.length) continue;
        // en el móvil, lo primero que hay que hacer va en grande; lo que espera a otros, plegado
        const plegado = movil && ['espera', 'luego'].includes(g);
        const filas = lista.map((x, i) => fila(x, g, lista, i, movil && primera && i === 0 && !['espera', 'libre'].includes(g)));
        if (!['espera', 'libre'].includes(g)) primera = false;
        const cab = [el('span', { 'aria-hidden': 'true' }, ico), ` ${tit} `, el('span', { class: 'pd-n' }, String(lista.length)), ayuda && !movil ? el('small', {}, ` · ${ayuda}`) : null];
        secciones.push(plegado
          ? el('details', { class: `pd-grupo g-${g}` }, el('summary', {}, cab), el('ul', { class: 'pd-lista' }, filas))
          : el('section', { class: `pd-grupo g-${g}` }, el('h3', {}, cab), el('ul', { class: 'pd-lista' }, filas)));
      }
      if (!secciones.length) secciones.push(el('p', { class: 'pd-vacio' }, est.modo === 'departamento' ? '✔ Nada pendiente en este departamento.' : '✔ No tienes nada pendiente. ¡Buen trabajo!'));
      caja.replaceChildren(el('div', { class: `pd${movil ? ' pd-movil' : ''}${incrustado ? ' pd-inc' : ''}` }, incrustado ? cabeceraCorta() : cabecera(), peticiones(), secciones,
        movil ? el('button', { type: 'button', class: 'pd-nuevo-m', onclick: () => editar(null) }, '＋ Apuntar un pendiente') : null));
    }

    /* ---------- nuevo / cambiar un pendiente a mano ---------- */
    async function editar(x) {
      const d = est.d;
      const resp = d.puede_repartir;
      let personas = d.personas;
      if (resp && !personas) { try { personas = (await api('GET', '/api/lista-pendientes/equipo')).usuarios; } catch { personas = []; } }
      let proyectos = [];
      try { proyectos = (await api('GET', '/api/proyectos')).filter((p) => p.estado === 'activo'); } catch { /* sin proyectos */ }
      const titulo = el('input', { type: 'text', maxlength: 200, required: true, value: x?.titulo || '', placeholder: 'Terminar plano de la barandilla' });
      const nota = el('textarea', { rows: 2, maxlength: 1000, placeholder: 'Por qué o qué hace falta (opcional)' }, x?.nota || '');
      const fecha = el('input', { type: 'date', value: x?.fecha || '' });
      const proy = el('select', {}, el('option', { value: '' }, '— sin proyecto —'), proyectos.map((p) => el('option', { value: p.id, selected: p.id === x?.proyecto_id }, `${p.alias || p.nombre || p.codigo}`)));
      const depDef = x?.departamento_id ?? (d.modo === 'departamento' ? d.departamento_id : null);
      const dep = el('select', {}, el('option', { value: '' }, '— ninguno —'), d.departamentos.filter((y) => y.soy_responsable).map((y) => el('option', { value: y.id, selected: y.id === depDef }, y.nombre)));
      const quienDef = x ? x.usuario_id : (d.modo === 'persona' ? d.persona?.id : null);
      const quien = el('select', {}, el('option', { value: '' }, '— sin dueño (lo puede pedir alguien) —'), (personas || []).map((p) => el('option', { value: p.id, selected: p.id === quienDef }, p.nombre)));
      const prio = el('input', { type: 'checkbox' });
      const campo = (txt, n) => el('label', { class: 'pd-campo' }, el('span', {}, txt), n);
      const dlg = el('dialog', { class: 'pd-dlg', 'aria-labelledby': 'pd-dlg-t' });
      const guardar = async (ev) => {
        ev.preventDefault();
        if (!titulo.value.trim()) { titulo.focus(); return toast('Escribe qué hay que hacer', true); }
        const body = { titulo: titulo.value, nota: nota.value || null, fecha: fecha.value || null, proyecto_id: Number(proy.value) || null };
        if (resp) Object.assign(body, { departamento_id: Number(dep.value) || null, usuario_id: Number(quien.value) || null, prioridad: prio.checked });
        else Object.assign(body, { usuario_id: est.yo?.id });
        try {
          if (x) await api('PATCH', `/api/lista-pendientes/manual/${x.id}`, body); else await api('POST', '/api/lista-pendientes/manual', body);
          dlg.close(); dlg.remove(); toast(x ? 'Cambiado' : 'Apuntado'); recargar();
        } catch (e) { toast(e.message, true); }
      };
      dlg.append(el('form', { method: 'dialog', onsubmit: guardar },
        el('h2', { id: 'pd-dlg-t' }, x ? 'Cambiar pendiente' : resp ? 'Nuevo pendiente (repartir)' : 'Apuntar un pendiente mío'),
        campo('Qué hay que hacer', titulo), campo('Nota', nota),
        el('div', { class: 'pd-dos' }, campo('Para cuándo', fecha), campo('Proyecto', proy)),
        resp ? el('div', { class: 'pd-dos' }, campo('Departamento', dep), campo('Para quién', quien)) : null,
        resp && !x ? el('label', { class: 'chk' }, prio, ' ★ Prioritario (irá siempre arriba)') : null,
        el('div', { class: 'pd-dlg-bts' },
          x ? el('button', { type: 'button', class: 'ghost peligro', onclick: async () => { try { await api('DELETE', `/api/lista-pendientes/manual/${x.id}`); dlg.close(); dlg.remove(); toast('Quitado'); recargar(); } catch (e) { toast(e.message, true); } } }, 'Quitar') : null,
          el('span', { style: 'flex:1' }),
          el('button', { type: 'button', class: 'ghost', onclick: () => { dlg.close(); dlg.remove(); } }, 'Cancelar'),
          el('button', { type: 'submit', class: 'primario' }, 'Guardar'))));
      document.body.append(dlg); dlg.showModal(); titulo.focus();
    }

    /* ---------- ⚙ Equipo: responsable de cada departamento y departamento de cada persona ---------- */
    async function equipo() {
      let e; try { e = await api('GET', '/api/lista-pendientes/equipo'); } catch (err) { return toast(err.message, true); }
      const dlg = el('dialog', { class: 'pd-dlg pd-eq', 'aria-labelledby': 'pd-eq-t' });
      const selUsuario = (val, fn) => el('select', { onchange: fn }, el('option', { value: '' }, '— nadie (planificación) —'), e.usuarios.map((u) => el('option', { value: u.id, selected: u.id === val }, u.nombre)));
      const selDep = (u) => el('select', { onchange: async (ev) => { try { await api('PUT', `/api/lista-pendientes/usuarios/${u.id}`, { departamento_id: Number(ev.target.value) || null }); toast('Guardado'); } catch (err) { toast(err.message, true); } } },
        el('option', { value: '' }, u.de_ficha ? `(el de su ficha)` : '— ninguno —'), e.departamentos.map((d) => el('option', { value: d.id, selected: d.id === u.propio }, d.nombre)));
      dlg.append(
        el('h2', { id: 'pd-eq-t' }, '⚙ Equipo'),
        el('h3', {}, 'Responsable de cada departamento'),
        el('p', { class: 'ayuda' }, 'Reparte lo del departamento, marca prioridades y autoriza las peticiones. Sin responsable, lo hace quien planifica.'),
        el('div', { class: 'pd-eq-tabla' }, e.departamentos.map((d) => [el('span', {}, d.nombre), selUsuario(d.responsable_id, async (ev) => {
          try { await api('PUT', `/api/lista-pendientes/departamentos/${d.id}`, { responsable_id: Number(ev.target.value) || null }); toast('Guardado'); } catch (err) { toast(err.message, true); }
        })])),
        el('h3', {}, 'Departamento de cada persona'),
        el('p', { class: 'ayuda' }, 'Los operarios ya están en el de su ficha; aquí se pone el de la gente de oficina (o se cambia).'),
        el('div', { class: 'pd-eq-tabla' }, e.usuarios.map((u) => [el('span', {}, u.nombre), selDep(u)])),
        el('div', { class: 'pd-dlg-bts' }, el('span', { style: 'flex:1' }), el('button', { type: 'button', class: 'primario', onclick: () => { dlg.close(); dlg.remove(); recargar(); } }, 'Hecho')));
      document.body.append(dlg); dlg.showModal();
    }

    // la botonera del centro GTD elige qué lista se ve
    function poner({ modo = 'persona', departamento = null, ver = 'mios' } = {}) {
      const cambia = modo !== est.modo || departamento !== est.departamento || est.usuario;
      est.modo = modo; est.departamento = departamento; est.usuario = null; est.ver = ver; est.filtro = ''; est.sel = null;
      if (cambia || !est.d) recargar(); else pintar();
    }
    recargar();
    return { recargar, poner, datos: () => est.d };
  }

  window.Pendientes = { montar };
})();
