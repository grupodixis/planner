/* Planéalo · 📅 Agenda. La semana (o el día, en el móvil) de una persona: sus citas, sus tareas de OT asignadas,
   sus ausencias, sus pendientes con fecha y los festivos. Se elige de quién se mira (solo las agendas que el rol
   permite ver; cada una por separado). ＋ Cita, o tocar un hueco: qué, cuándo, con quién y de qué es (un expediente
   por su código o alias, o un centro de coste). Backend: src/citas.js. */
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') n.className = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(n.style, v);
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (['checked', 'disabled', 'hidden', 'selected'].includes(k)) n[k] = !!v;
      else if (k === 'value') n.value = v ?? '';
      else if (v != null && v !== false) n.setAttribute(k, v === true ? '' : v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };
  const api = (...a) => window.s360.api(...a);
  const aviso = (t) => window.s360.aviso(t);
  const hoy = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
  const sumar = (f, n) => { const d = new Date(`${f}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const lunes = (f) => { const d = new Date(`${f}T12:00:00Z`); return sumar(f, -((d.getUTCDay() + 6) % 7)); };
  const hhmm = (x) => `${Math.floor(x)}:${String(Math.round((x % 1) * 60)).padStart(2, '0')}`;
  const aNum = (t) => { const [a, b] = String(t || '').split(':').map(Number); return a + (b || 0) / 60; };
  const DIAS = ['lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom'];
  const nomDia = (f, largo) => new Date(`${f}T12:00:00Z`).toLocaleDateString('es-ES', largo ? { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' } : { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const H0 = 7; const H1 = 21; const ALTO = 44;   // horas visibles y píxeles por hora
  const movil = () => window.matchMedia('(max-width: 760px)').matches;

  // dentro de la app del móvil (pestaña Agenda) los enlaces los abre la app, no este marco
  const embebida = new URLSearchParams(location.search).get('embed') === '1' && window.parent !== window;
  const ir = (url) => { if (embebida) window.parent.postMessage({ agd: 'ir', url }, location.origin); else location.href = url; };
  let yo = null; let pers = []; let de = null; let fecha = hoy(); let modo = 'semana'; let datos = null; let configurar = false;

  const rango = () => (modo === 'dia' ? [fecha, fecha] : [lunes(fecha), sumar(lunes(fecha), 6)]);
  const enDia = (i, f) => i.fecha <= f && (i.fecha_hasta || i.fecha) >= f;
  const conHora = (i) => i.hora_desde != null && (!i.fecha_hasta || i.fecha_hasta === i.fecha);

  async function cargar() {
    const [d1, d2] = rango();
    const q = new URLSearchParams({ de, desde: d1, hasta: d2 });
    try { datos = await api('GET', `/api/agenda?${q}`); } catch (e) { aviso(e.message); return; }
    pintar();
    const p = new URLSearchParams(location.search); p.set('d', fecha); if (de !== yo.id) p.set('de', de); else p.delete('de'); p.delete('cita');
    history.replaceState(null, '', `?${p}`);
  }

  function etiqueta(i) {
    return el('div', { class: 'agd-it-txt' },
      el('b', {}, i.titulo),
      conHora(i) ? el('small', {}, ` ${hhmm(i.hora_desde)}–${hhmm(i.hora_hasta)}`) : null,
      i.de_que ? el('div', { class: 'agd-it-de' }, i.de_que) : null,
      i.lugar ? el('div', { class: 'agd-it-de' }, `📍 ${i.lugar}`) : null);
  }
  function abrirItem(i) {
    if (i.tipo === 'cita' && !i.oculta) return editarCita(i);
    if (i.url) ir(i.url);
  }
  const clase = (i) => `agd-it agd-${i.tipo}${i.oculta ? ' agd-oculta' : ''}${i.estado === 'hecha' ? ' agd-hecha' : ''}${i.estado === 'no_hecha' ? ' agd-nohecha' : ''}`;

  function pintar() {
    const [d1] = rango();
    const dias = modo === 'dia' ? [fecha] : Array.from({ length: 7 }, (_, k) => sumar(d1, k));
    $('#agd-titulo').textContent = modo === 'dia' ? nomDia(fecha, true) : `Semana del ${nomDia(dias[0])} al ${nomDia(dias[6])}`;
    const items = datos.items;
    // en el móvil (o vista día estrecha), una lista por horas: más fácil de leer y tocar
    if (movil()) {
      const lista = dias.map((f) => {
        const del = items.filter((i) => enDia(i, f)).sort((a, b) => (a.hora_desde ?? -1) - (b.hora_desde ?? -1));
        return el('section', { class: `agd-ldia${f === hoy() ? ' hoy' : ''}` },
          modo === 'semana' ? el('h3', {}, nomDia(f, true)) : null,
          del.length ? del.map((i) => el('button', { type: 'button', class: clase(i), onclick: () => abrirItem(i) },
            el('span', { class: 'agd-lhora' }, conHora(i) ? hhmm(i.hora_desde) : 'Todo el día'), etiqueta(i)))
            : el('p', { class: 'ayuda' }, 'Nada.'),
          el('button', { type: 'button', class: 'ghost mini', onclick: () => editarCita(null, f) }, '＋ Cita este día'));
      });
      $('#agd-cuerpo').replaceChildren(el('div', { class: 'agd-lista' }, lista));
      return;
    }
    // la semana: columna de horas + un día por columna; arriba lo de todo el día
    const cab = el('div', { class: 'agd-fila agd-cab' }, el('div', {}), dias.map((f, k) => el('div', { class: `agd-dcab${f === hoy() ? ' hoy' : ''}` },
      el('button', { type: 'button', class: 'ghost', title: 'Ver solo este día', onclick: () => { fecha = f; modo = 'dia'; marcarModo(); cargar(); } },
        modo === 'dia' ? nomDia(f, true) : `${DIAS[k]} ${nomDia(f)}`))));
    const todoDia = el('div', { class: 'agd-fila agd-todo' }, el('div', { class: 'agd-hcol ayuda' }, 'todo el día'), dias.map((f) => el('div', { class: 'agd-tcol' },
      items.filter((i) => enDia(i, f) && !conHora(i)).map((i) => el('button', { type: 'button', class: clase(i), onclick: () => abrirItem(i) }, etiqueta(i))))));
    let h0 = H0; let h1 = H1;
    for (const i of items) if (conHora(i)) { h0 = Math.min(h0, Math.floor(i.hora_desde)); h1 = Math.max(h1, Math.ceil(i.hora_hasta)); }
    const horas = el('div', { class: 'agd-hcol' }, Array.from({ length: h1 - h0 }, (_, k) => el('div', { class: 'agd-h', style: { height: `${ALTO}px` } }, `${h0 + k}:00`)));
    const cols = dias.map((f) => {
      const col = el('div', { class: `agd-col${f === hoy() ? ' hoy' : ''}`, style: { height: `${(h1 - h0) * ALTO}px` }, title: 'Toca un hueco para poner una cita' });
      col.addEventListener('click', (ev) => {
        if (ev.target !== col) return;
        const y = ev.offsetY; const hh = Math.floor((h0 + y / ALTO) * 2) / 2;
        editarCita(null, f, hh);
      });
      // los que se pisan van en carriles
      const del = items.filter((i) => enDia(i, f) && conHora(i)).sort((a, b) => a.hora_desde - b.hora_desde);
      const carriles = [];
      for (const i of del) { let c = carriles.findIndex((fin) => fin <= i.hora_desde); if (c < 0) { c = carriles.length; carriles.push(0); } carriles[c] = i.hora_hasta; i._c = c; }
      const n = Math.max(1, carriles.length);
      for (const i of del) {
        col.append(el('button', { type: 'button', class: clase(i), onclick: () => abrirItem(i),
          style: { top: `${(i.hora_desde - h0) * ALTO}px`, height: `${Math.max(20, (i.hora_hasta - i.hora_desde) * ALTO - 2)}px`, left: `${(i._c / n) * 100}%`, width: `calc(${100 / n}% - 3px)` } }, etiqueta(i)));
      }
      if (f === hoy()) {
        const ahora = new Date(); const x = ahora.getHours() + ahora.getMinutes() / 60;
        if (x >= h0 && x <= h1) col.append(el('div', { class: 'agd-ahora', style: { top: `${(x - h0) * ALTO}px` } }));
      }
      return col;
    });
    const rejilla = el('div', { class: 'agd-fila agd-rejilla', style: { backgroundSize: `100% ${ALTO}px` } }, horas, cols);
    const sem = el('div', { class: `agd-sem agd-n${dias.length}` }, cab, todoDia, rejilla);
    $('#agd-cuerpo').replaceChildren(sem,
      el('div', { class: 'agd-leyenda ayuda' }, el('span', { class: 'agd-it agd-cita' }, 'Cita'), el('span', { class: 'agd-it agd-tarea' }, 'Tarea de OT'),
        el('span', { class: 'agd-it agd-ausencia' }, 'Ausencia'), el('span', { class: 'agd-it agd-pendiente' }, 'Pendiente con fecha'), el('span', { class: 'agd-it agd-festivo' }, 'Festivo')));
  }

  /* ---------- ＋ / ✎ cita ---------- */
  async function editarCita(c, dia, h, preset = null) {
    if (c && c.id && !c.personas) c = await api('GET', `/api/citas/${c.id}`).catch(() => c);
    const nueva = !c;
    const ed = nueva || c.editable;
    const dlg = el('dialog', { class: 'dlg-agd', 'aria-labelledby': 'agd-dlg-tit' });
    const f = (c?.fecha || dia || fecha);
    const titulo = el('input', { maxlength: 200, value: c?.titulo || '', placeholder: 'Qué: visita a obra, reunión con el cliente, llamar a…', 'aria-label': 'Qué', disabled: !ed });
    const fd = el('input', { type: 'date', value: String(f).slice(0, 10), 'aria-label': 'Día', disabled: !ed });
    const fh = el('input', { type: 'date', value: c?.fecha_hasta ? String(c.fecha_hasta).slice(0, 10) : '', 'aria-label': 'Hasta el día', disabled: !ed });
    const todo = el('input', { type: 'checkbox', checked: c ? c.hora_desde == null : false, disabled: !ed });
    const ini = h ?? (c?.hora_desde != null ? Number(c.hora_desde) : 9);
    const hd = el('input', { type: 'time', step: 900, value: hhmm(ini).padStart(5, '0'), 'aria-label': 'Desde', disabled: !ed });
    const hh = el('input', { type: 'time', step: 900, value: hhmm(c?.hora_hasta != null ? Number(c.hora_hasta) : Math.min(23.75, ini + 1)).padStart(5, '0'), 'aria-label': 'Hasta', disabled: !ed });
    const filaHoras = el('div', { class: 'agd-dlg-fila' }, el('label', {}, 'De ', hd), el('label', {}, 'a ', hh));
    const filaHasta = el('label', { class: 'agd-dlg-col' }, 'Hasta el día (si dura varios)', fh);
    const ver = () => { filaHoras.hidden = todo.checked; filaHasta.hidden = !todo.checked; };
    todo.onchange = ver; ver();
    // con quién
    const van = new Set((c?.personas || []).map((p) => p.id));
    if (nueva) van.add(de);
    const quien = el('div', { class: 'agd-quien' }, pers.map((p) => el('label', { class: 'agd-chip' },
      el('input', { type: 'checkbox', value: p.id, checked: van.has(p.id), disabled: !ed }), p.id === yo.id ? `${p.nombre} (yo)` : p.nombre)));
    const deFuera = (c?.personas || []).filter((p) => !pers.some((x) => x.id === p.id));
    if (deFuera.length) quien.append(...deFuera.map((p) => el('span', { class: 'agd-chip fijo' }, p.nombre)));
    // de qué es
    let elegido = preset || (c?.expediente_id ? { tipo: 'expediente', id: c.expediente_id, txt: c.de_que } : c?.centro_id ? { tipo: 'centro', id: c.centro_id, txt: c.de_que } : null);
    const busca = el('input', { type: 'search', placeholder: 'Código, alias, cliente u obra… o un centro de coste', 'aria-label': '¿De qué es?', disabled: !ed });
    const res = el('div', { class: 'agd-res' });
    const chip = el('div', { class: 'agd-dequeel' });
    const FASE = { lead: '🌱 Lead', presupuesto: '📄 Presupuesto', proyecto: '🏗 Proyecto' };
    const pintarChip = () => {
      chip.replaceChildren(elegido ? el('span', { class: 'agd-chip sel' }, elegido.txt, ed ? el('button', { type: 'button', class: 'p2-x', 'aria-label': 'Quitar', onclick: () => { elegido = null; pintarChip(); } }, '✕') : null)
        : el('span', { class: 'ayuda' }, 'De nada en concreto'));
      busca.hidden = !!elegido || !ed;
    };
    let tmr = null;
    busca.oninput = () => {
      clearTimeout(tmr);
      tmr = setTimeout(async () => {
        const q = busca.value.trim();
        if (q.length < 2) { res.replaceChildren(); return; }
        const l = await api('GET', `/api/agenda/de-que?q=${encodeURIComponent(q)}`).catch(() => []);
        res.replaceChildren(...(l.length ? l.map((x) => {
          const txt = x.tipo === 'centro' ? `🧮 ${x.codigo} · ${x.titulo}` : `📁 ${x.codigo}${x.alias ? ` · ${x.alias}` : ''}`;
          return el('button', { type: 'button', class: 'agd-resit', onclick: () => { elegido = { tipo: x.tipo, id: x.id, txt }; busca.value = ''; res.replaceChildren(); pintarChip(); } },
            el('b', {}, txt), el('small', { class: 'ayuda' }, ` ${x.tipo === 'centro' ? 'Centro de coste' : FASE[x.fase] || ''}${x.titulo && x.tipo !== 'centro' ? ` · ${x.titulo}` : ''}${x.cliente ? ` · ${x.cliente}` : ''}`));
        }) : [el('p', { class: 'ayuda' }, 'Nada con eso. Si es un posible trabajo nuevo, crea antes el lead (con su alias) en Leads.')]));
      }, 250);
    };
    pintarChip();
    const lugar = el('input', { maxlength: 300, value: c?.lugar || '', placeholder: 'Dónde (obra, oficina, dirección…)', 'aria-label': 'Lugar', disabled: !ed });
    const notas = el('textarea', { rows: 3, maxlength: 4000, placeholder: 'Notas', 'aria-label': 'Notas', disabled: !ed }); notas.value = c?.notas || '';
    const privada = el('input', { type: 'checkbox', checked: !!c?.privada, disabled: !ed });

    const cuerpo = () => ({
      titulo: titulo.value, fecha: fd.value, fecha_hasta: todo.checked ? fh.value || null : null, todo_dia: todo.checked,
      hora_desde: todo.checked ? null : aNum(hd.value), hora_hasta: todo.checked ? null : aNum(hh.value),
      personas: [...quien.querySelectorAll('input:checked')].map((x) => Number(x.value)).concat(deFuera.map((p) => p.id)),
      expediente_id: elegido?.tipo === 'expediente' ? elegido.id : null, centro_id: elegido?.tipo === 'centro' ? elegido.id : null,
      lugar: lugar.value, notas: notas.value, privada: privada.checked,
    });
    const hecho = (msg) => { dlg.close(); aviso(msg); cargar(); };
    const guardar = async () => {
      try {
        if (nueva) await api('POST', '/api/citas', cuerpo()); else await api('PUT', `/api/citas/${c.id}`, cuerpo());
        hecho(nueva ? '📅 Cita puesta' : 'Cita guardada');
      } catch (e) { aviso(e.message); }
    };
    const estado = async (e, msg) => { try { await api('PUT', `/api/citas/${c.id}`, { estado: e }); hecho(msg); } catch (x) { aviso(x.message); } };
    dlg.append(...[
      el('div', { class: 'dlg-cab' }, el('h2', { id: 'agd-dlg-tit' }, nueva ? '＋ Cita' : ed ? '✎ Cita' : '📅 Cita'),
        c?.creado_por_nombre ? el('small', { class: 'ayuda' }, `Puesta por ${c.creado_por_nombre}`) : null),
      c?.estado && c.estado !== 'prevista' ? el('p', { class: 'ayuda' }, { hecha: '✓ Hecha', no_hecha: '✕ No se hizo', cancelada: 'Anulada' }[c.estado]) : null,
      el('label', { class: 'agd-dlg-col' }, 'Qué', titulo),
      el('div', { class: 'agd-dlg-fila' }, el('label', {}, 'Día ', fd), el('label', { class: 'agd-check' }, todo, ' Todo el día')),
      filaHoras, filaHasta,
      el('div', { class: 'agd-dlg-col' }, el('span', {}, 'Con quién'), quien),
      el('div', { class: 'agd-dlg-col' }, el('span', {}, '¿De qué es?'), chip, busca, res),
      el('label', { class: 'agd-dlg-col' }, 'Lugar', lugar),
      el('label', { class: 'agd-dlg-col' }, 'Notas', notas),
      el('label', { class: 'agd-check' }, privada, ' Privada: los demás solo ven «Ocupado»'),
      c?.url ? el('p', {}, el('a', { href: c.url, onclick: (ev) => { ev.preventDefault(); dlg.close(); ir(c.url); } }, `Abrir ${c.de_que || 'el expediente'} →`)) : null,
      el('div', { class: 'acciones' },
        !nueva && ed ? el('button', { type: 'button', class: 'ghost peligro', onclick: async () => { if (!confirm('¿Borrar la cita? Se avisa a quien iba.')) return; try { await api('DELETE', `/api/citas/${c.id}`); hecho('Cita borrada'); } catch (e) { aviso(e.message); } } }, '🗑 Borrar') : null,
        !nueva && ed && c.estado !== 'hecha' ? el('button', { type: 'button', class: 'ghost', onclick: () => estado('hecha', '✓ Hecha') }, '✓ Hecha') : null,
        !nueva && ed && c.estado === 'prevista' ? el('button', { type: 'button', class: 'ghost', onclick: () => estado('no_hecha', 'Apuntado: no se hizo') }, '✕ No se hizo') : null,
        el('button', { type: 'button', class: 'ghost', onclick: () => dlg.close() }, ed ? 'Cancelar' : 'Cerrar'),
        ed ? el('button', { type: 'button', class: 'primario', onclick: guardar }, nueva ? 'Poner la cita' : 'Guardar') : null)].filter(Boolean));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg); dlg.showModal();
    if (nueva) titulo.focus();
  }

  /* ---------- ⚙ quién ve qué agenda (por rol) ---------- */
  async function reglas() {
    let d; try { d = await api('GET', '/api/agenda/reglas'); } catch (e) { aviso(e.message); return; }
    const dlg = el('dialog', { class: 'dlg-agd', 'aria-labelledby': 'agd-reg-tit' });
    const filas = d.roles.map((r) => {
      const R = d.reglas[r.clave] || { ve: 'suya', menos: [], roles: [] };
      const sel = el('select', { 'aria-label': `Qué agendas ve ${r.nombre}` },
        el('option', { value: 'suya', selected: R.ve === 'suya' }, 'Solo la suya'),
        el('option', { value: 'todos', selected: R.ve === 'todos' }, 'Las de todos, menos…'),
        el('option', { value: 'roles', selected: R.ve === 'roles' }, 'Solo las de…'));
      const marcas = el('div', { class: 'agd-quien' }, d.roles.map((o) => el('label', { class: 'agd-chip' },
        el('input', { type: 'checkbox', value: o.clave, checked: (R.ve === 'roles' ? R.roles : R.menos || []).includes(o.clave) }), o.nombre)));
      const ver = () => { marcas.hidden = sel.value === 'suya'; }; sel.onchange = ver; ver();
      return { r, sel, marcas, nodo: el('div', { class: 'agd-regla' }, el('b', {}, r.nombre), sel, marcas) };
    });
    const guardar = async () => {
      const out = {};
      for (const f of filas) {
        const m = [...f.marcas.querySelectorAll('input:checked')].map((x) => x.value);
        out[f.r.clave] = { ve: f.sel.value, menos: f.sel.value === 'todos' ? m : [], roles: f.sel.value === 'roles' ? m : [] };
      }
      try { await api('PUT', '/api/agenda/reglas', { reglas: out }); dlg.close(); aviso('Guardado'); iniciarPersonas(); } catch (e) { aviso(e.message); }
    };
    dlg.append(el('h2', { id: 'agd-reg-tit' }, '⚙ Quién ve qué agenda'),
      el('p', { class: 'ayuda' }, 'Por rol. Quien ve la agenda de otro también le puede poner citas. Cada uno ve siempre la suya y quien administra usuarios ve todas. Las citas privadas se ven como «Ocupado» y las ausencias, sin el motivo (salvo RRHH).'),
      filas.map((f) => f.nodo),
      el('div', { class: 'acciones' }, el('button', { type: 'button', class: 'ghost', onclick: () => dlg.close() }, 'Cancelar'), el('button', { type: 'button', class: 'primario', onclick: guardar }, 'Guardar')));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg); dlg.showModal();
  }

  async function iniciarPersonas() {
    const d = await api('GET', '/api/agenda/personas');
    pers = d.personas; configurar = d.configurar;
    $('#agd-config').hidden = !configurar;
    const s = $('#agd-de');
    s.replaceChildren(...pers.map((p) => el('option', { value: p.id, selected: p.id === de }, p.id === yo.id ? `Mi agenda (${p.nombre})` : p.nombre)));
    s.parentElement.hidden = pers.length < 2;
    if (!pers.some((p) => p.id === de)) { de = yo.id; s.value = String(de); }
  }
  function marcarModo() {
    $('#agd-semana').setAttribute('aria-pressed', String(modo === 'semana'));
    $('#agd-dia').setAttribute('aria-pressed', String(modo === 'dia'));
  }

  async function iniciar() {
    try { yo = await api('GET', '/api/me'); } catch { (window.top || window).location.href = '/login.html'; return; }
    document.body.classList.toggle('agd-embed', embebida);
    if (!embebida) window.s360.iniciar(yo);
    const q = new URLSearchParams(location.search);
    de = Number(q.get('de')) || yo.id;
    if (/^\d{4}-\d{2}-\d{2}$/.test(q.get('d') || '')) fecha = q.get('d');
    modo = movil() ? 'dia' : (q.get('modo') === 'dia' ? 'dia' : 'semana');
    await iniciarPersonas();
    $('#agd-de').onchange = (e) => { de = Number(e.target.value); cargar(); };
    const mover = (n) => { fecha = sumar(fecha, modo === 'dia' ? n : 7 * n); cargar(); };
    $('#agd-ant').onclick = () => mover(-1); $('#agd-sig').onclick = () => mover(1);
    $('#agd-hoy').onclick = () => { fecha = hoy(); cargar(); };
    $('#agd-semana').onclick = () => { modo = 'semana'; marcarModo(); cargar(); };
    $('#agd-dia').onclick = () => { modo = 'dia'; marcarModo(); cargar(); };
    $('#agd-nueva').onclick = () => editarCita(null, modo === 'dia' || fecha !== hoy() ? fecha : hoy());
    $('#agd-config').onclick = reglas;
    marcarModo();
    let ancho = movil();
    window.addEventListener('resize', () => { if (movil() !== ancho) { ancho = movil(); if (datos) pintar(); } });
    await cargar();
    if (q.get('cita')) editarCita({ id: Number(q.get('cita')) });
    // desde un lead, presupuesto o proyecto: «📅 Cita» ya con su expediente
    else if (q.get('exp')) editarCita(null, fecha, null, { tipo: 'expediente', id: Number(q.get('exp')), txt: `📁 ${q.get('txt') || 'Expediente'}` });
  }
  iniciar();
})();
