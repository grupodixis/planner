/* Planéalo · 📅 Agenda. El día, la semana o el mes de una persona: sus citas, sus tareas de OT asignadas, sus
   ausencias, sus pendientes con fecha y los festivos. Se elige de quién se mira (solo las agendas que el rol permite
   ver; cada una por separado). Deslizar a izquierda o derecha pasa al día, semana o mes siguiente o anterior.
   ＋ Cita, o tocar un hueco: qué, cuándo, con quién y de qué es (un expediente por su código o alias, o un centro de
   coste). En el móvil la ficha de la cita ocupa la pantalla, con Guardar siempre a mano. Backend: src/citas.js. */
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
  const sumarMes = (f, n) => { const d = new Date(`${f.slice(0, 7)}-01T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 10); };
  const lunes = (f) => { const d = new Date(`${f}T12:00:00Z`); return sumar(f, -((d.getUTCDay() + 6) % 7)); };
  const finMes = (f) => sumar(sumarMes(f, 1), -1);
  const hhmm = (x) => `${Math.floor(x)}:${String(Math.round((x % 1) * 60)).padStart(2, '0')}`;
  const aNum = (t) => { const [a, b] = String(t || '').split(':').map(Number); return a + (b || 0) / 60; };
  const DIAS = ['lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom'];
  const fmt = (f, o) => new Date(`${f}T12:00:00Z`).toLocaleDateString('es-ES', { timeZone: 'UTC', ...o });
  const nomDia = (f, largo) => fmt(f, largo ? { weekday: 'long', day: 'numeric', month: 'long' } : { day: 'numeric', month: 'short' });
  const H0 = 7; const H1 = 21; const ALTO = 44;   // horas visibles y píxeles por hora
  const movil = () => window.matchMedia('(max-width: 760px)').matches;
  // dentro de la app del móvil (pestaña Agenda) los enlaces los abre la app, no este marco
  const embebida = new URLSearchParams(location.search).get('embed') === '1' && window.parent !== window;
  const ir = (url) => { if (embebida) window.parent.postMessage({ agd: 'ir', url }, location.origin); else location.href = url; };
  const guardarModo = (m) => { try { localStorage.setItem(movil() ? 'agenda_modo_movil' : 'agenda_modo', m); } catch { /* nada */ } };
  const modoGuardado = () => { try { return localStorage.getItem(movil() ? 'agenda_modo_movil' : 'agenda_modo'); } catch { return null; } };

  let yo = null; let pers = []; let de = null; let fecha = hoy(); let modo = 'semana'; let datos = null; let configurar = false;

  const rango = () => (modo === 'dia' ? [fecha, fecha]
    : modo === 'mes' ? [lunes(`${fecha.slice(0, 7)}-01`), sumar(lunes(finMes(fecha)), 6)]
      : [lunes(fecha), sumar(lunes(fecha), 6)]);
  const enDia = (i, f) => i.fecha <= f && (i.fecha_hasta || i.fecha) >= f;
  const conHora = (i) => i.hora_desde != null && (!i.fecha_hasta || i.fecha_hasta === i.fecha);
  const orden = (a, b) => (a.hora_desde ?? -1) - (b.hora_desde ?? -1);
  const durTxt = (h) => { const m = Math.round((h || 0) * 60); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')} h`; };
  // lo apuntado ese día (horas trabajadas), lo que antes estaba en «Mi mes»
  const horasDe = (f) => datos.horas?.find((x) => x.fecha === f);
  const planDe = (f) => datos.items.filter((i) => i.tipo === 'tarea' && i.fecha === f).reduce((t, i) => t + (i.hora_hasta - i.hora_desde), 0);
  function resumenHoras(dias) {
    if (!datos.apunta) return null;
    const plan = dias.reduce((t, f) => t + planDe(f), 0);
    const real = dias.reduce((t, f) => t + (horasDe(f)?.real_h || 0), 0);
    const np = dias.reduce((t, f) => t + (horasDe(f)?.no_prod_h || 0), 0);
    if (!plan && !real && !np) return null;
    return el('p', { class: 'agd-horas-res' }, `Planificado ${durTxt(plan)} · Trabajado ${durTxt(real)}${np ? ` · No productivo ${durTxt(np)}` : ''}`);
  }

  async function cargar() {
    const [d1, d2] = rango();
    const q = new URLSearchParams({ de, desde: d1, hasta: d2 });
    try { datos = await api('GET', `/api/agenda?${q}`); } catch (e) { aviso(e.message); return; }
    pintar();
    const p = new URLSearchParams(location.search); p.set('d', fecha); if (de !== yo.id) p.set('de', de); else p.delete('de'); p.delete('cita'); p.delete('exp'); p.delete('txt');
    history.replaceState(null, '', `?${p}`);
  }
  function mover(n) {
    fecha = modo === 'dia' ? sumar(fecha, n) : modo === 'mes' ? sumarMes(fecha, n) : sumar(fecha, 7 * n);
    const c = $('#agd-cuerpo');
    c.classList.remove('agd-va-izq', 'agd-va-der'); void c.offsetWidth; c.classList.add(n > 0 ? 'agd-va-izq' : 'agd-va-der');
    cargar();
  }
  function ponerModo(m, f) {
    modo = m; if (f) fecha = f; guardarModo(m); marcarModo(); cargar();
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

  function titulo() {
    const [d1, d2] = rango();
    if (modo === 'dia') return nomDia(fecha, true);
    if (modo === 'mes') return fmt(fecha, { month: 'long', year: 'numeric' });
    return `${fmt(d1, { day: 'numeric' })}–${nomDia(d2)}`;
  }

  // el día (o la semana) en lista, en el móvil
  function lista(dias) {
    return el('div', { class: 'agd-lista' }, dias.map((f) => {
      const del = datos.items.filter((i) => enDia(i, f)).sort(orden);
      const hs = horasDe(f);
      return el('section', { class: `agd-ldia${f === hoy() ? ' hoy' : ''}` },
        dias.length > 1 ? el('h3', {}, el('button', { type: 'button', class: 'agd-ldia-tit', onclick: () => ponerModo('dia', f) }, nomDia(f, true)),
          hs?.real_h ? el('small', { class: 'agd-real' }, ` ✔ ${durTxt(hs.real_h)}`) : null) : null,
        dias.length === 1 && hs && (hs.real_h || hs.no_prod_h) ? el('p', { class: 'agd-real' }, `✔ Apuntado ${durTxt(hs.real_h)}${hs.no_prod_h ? ` · no productivo ${durTxt(hs.no_prod_h)}` : ''}`) : null,
        del.length ? del.map((i) => el('button', { type: 'button', class: clase(i), onclick: () => abrirItem(i) },
          el('span', { class: 'agd-lhora' }, conHora(i) ? hhmm(i.hora_desde) : 'Todo el día'), etiqueta(i)))
          : el('p', { class: 'agd-nada' }, dias.length > 1 ? 'Libre' : 'Nada este día.'),
        dias.length === 1 ? el('button', { type: 'button', class: 'agd-mas-cita', onclick: () => editarCita(null, f) }, '＋ Cita este día') : null);
    }));
  }

  // el mes: una cuadrícula; tocar un día lo abre
  function mes() {
    const [d1, d2] = rango();
    const dias = []; for (let f = d1; f <= d2; f = sumar(f, 1)) dias.push(f);
    const m = fecha.slice(0, 7);
    return el('div', { class: 'agd-mes' },
      DIAS.map((d) => el('div', { class: 'agd-mes-cab' }, d)),
      dias.map((f) => {
        const del = datos.items.filter((i) => enDia(i, f)).sort(orden);
        return el('button', { type: 'button', class: `agd-mes-dia${f.slice(0, 7) !== m ? ' fuera' : ''}${f === hoy() ? ' hoy' : ''}`, onclick: () => ponerModo('dia', f), 'aria-label': `${nomDia(f, true)}: ${del.length}` },
          el('span', { class: 'agd-mes-n' }, String(Number(f.slice(8))), horasDe(f)?.real_h ? el('small', { class: 'agd-real' }, movil() ? ` ${Math.round(horasDe(f).real_h * 10) / 10}h` : ` ✔ ${durTxt(horasDe(f).real_h)}`) : null),
          movil()
            ? el('span', { class: 'agd-puntos' }, del.slice(0, 4).map((i) => el('i', { class: `agd-punto agd-${i.tipo}` })))
            : [del.slice(0, 3).map((i) => el('span', { class: `${clase(i)} agd-mini` }, conHora(i) ? `${hhmm(i.hora_desde)} ` : '', i.titulo)),
              del.length > 3 ? el('small', { class: 'agd-mas-n' }, `+${del.length - 3} más`) : null]);
      }));
  }

  // la semana (o el día) en columnas por horas, en el ordenador
  function rejilla(dias) {
    const items = datos.items;
    const cab = el('div', { class: 'agd-fila agd-cab' }, el('div', {}), dias.map((f, k) => el('div', { class: `agd-dcab${f === hoy() ? ' hoy' : ''}` },
      el('button', { type: 'button', class: 'ghost', title: 'Ver solo este día', onclick: () => ponerModo('dia', f) },
        dias.length === 1 ? nomDia(f, true) : `${DIAS[k]} ${nomDia(f)}`))));
    const todoDia = el('div', { class: 'agd-fila agd-todo' }, el('div', { class: 'agd-hcol ayuda' }, 'todo el día'), dias.map((f) => el('div', { class: 'agd-tcol' },
      items.filter((i) => enDia(i, f) && !conHora(i)).map((i) => el('button', { type: 'button', class: clase(i), onclick: () => abrirItem(i) }, etiqueta(i))))));
    let h0 = H0; let h1 = H1;
    for (const i of items) if (conHora(i)) { h0 = Math.min(h0, Math.floor(i.hora_desde)); h1 = Math.max(h1, Math.ceil(i.hora_hasta)); }
    const horas = el('div', { class: 'agd-hcol' }, Array.from({ length: h1 - h0 }, (_, k) => el('div', { class: 'agd-h', style: { height: `${ALTO}px` } }, `${h0 + k}:00`)));
    const cols = dias.map((f) => {
      const col = el('div', { class: `agd-col${f === hoy() ? ' hoy' : ''}`, style: { height: `${(h1 - h0) * ALTO}px` }, title: 'Toca un hueco para poner una cita' });
      col.addEventListener('click', (ev) => { if (ev.target === col) editarCita(null, f, Math.floor((h0 + ev.offsetY / ALTO) * 2) / 2); });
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
    return el('div', { class: `agd-sem agd-n${dias.length}` }, cab, todoDia, el('div', { class: 'agd-fila agd-rejilla', style: { backgroundSize: `100% ${ALTO}px` } }, horas, cols));
  }

  function pintar() {
    const [d1] = rango();
    $('#agd-titulo').textContent = titulo();
    let cuerpo;
    if (modo === 'mes') { const [a, b] = rango(); const ds = []; for (let f = a; f <= b; f = sumar(f, 1)) if (f.slice(0, 7) === fecha.slice(0, 7)) ds.push(f); cuerpo = [resumenHoras(ds), mes()]; }
    else if (modo === 'dia') cuerpo = movil() ? lista([fecha]) : [resumenHoras([fecha]), rejilla([fecha])];
    else { const dias = Array.from({ length: 7 }, (_, k) => sumar(d1, k)); cuerpo = [resumenHoras(dias), movil() ? lista(dias) : rejilla(dias)]; }
    $('#agd-cuerpo').replaceChildren(...[cuerpo].flat().filter(Boolean),
      el('div', { class: 'agd-leyenda ayuda' }, el('span', { class: 'agd-it agd-cita' }, 'Cita'), el('span', { class: 'agd-it agd-tarea' }, 'Tarea de OT'),
        el('span', { class: 'agd-it agd-ausencia' }, 'Ausencia'), el('span', { class: 'agd-it agd-pendiente' }, 'Pendiente'), el('span', { class: 'agd-it agd-festivo' }, 'Festivo')));
  }

  /* ---------- ＋ / ✎ cita ---------- */
  async function editarCita(c, dia, h, preset = null) {
    if (c && c.id && !c.personas) c = await api('GET', `/api/citas/${c.id}`).catch(() => c);
    const nueva = !c;
    const ed = nueva || c.editable;
    const dlg = el('dialog', { class: 'dlg-agd', 'aria-labelledby': 'agd-dlg-tit' });
    const f = (c?.fecha || dia || fecha);
    const titulo = el('input', { maxlength: 200, value: c?.titulo || '', placeholder: 'Visita a obra, reunión, llamar a…', 'aria-label': 'Qué', disabled: !ed });
    const fd = el('input', { type: 'date', value: String(f).slice(0, 10), 'aria-label': 'Día', disabled: !ed });
    const fh = el('input', { type: 'date', value: c?.fecha_hasta ? String(c.fecha_hasta).slice(0, 10) : '', 'aria-label': 'Hasta el día', disabled: !ed });
    const todo = el('input', { type: 'checkbox', checked: c ? c.hora_desde == null : false, disabled: !ed });
    const ini = h ?? (c?.hora_desde != null ? Number(c.hora_desde) : 9);
    const hd = el('input', { type: 'time', step: 900, value: hhmm(ini).padStart(5, '0'), 'aria-label': 'Desde', disabled: !ed });
    const hh = el('input', { type: 'time', step: 900, value: hhmm(c?.hora_hasta != null ? Number(c.hora_hasta) : Math.min(23.75, ini + 1)).padStart(5, '0'), 'aria-label': 'Hasta', disabled: !ed });
    // al mover el inicio, el final se mueve con él (misma duración)
    let dur = aNum(hh.value) - aNum(hd.value);
    hd.addEventListener('change', () => { hh.value = hhmm(Math.min(23.75, aNum(hd.value) + Math.max(0.25, dur))).padStart(5, '0'); });
    hh.addEventListener('change', () => { dur = aNum(hh.value) - aNum(hd.value); });
    const filaHoras = el('div', { class: 'agd-dlg-fila agd-horas' }, el('label', {}, el('span', {}, 'De'), hd), el('label', {}, el('span', {}, 'a'), hh));
    const filaHasta = el('label', { class: 'agd-campo' }, el('span', {}, 'Hasta el día (si dura varios)'), fh);
    const ver = () => { filaHoras.hidden = todo.checked; filaHasta.hidden = !todo.checked; };
    todo.onchange = ver; ver();

    // con quién: los elegidos como chips (✕ para quitar) y un buscador para añadir
    const nombre = (p) => `${p.nombre}${p.id === yo.id ? ' (yo)' : ''}`;
    const detalle = (p) => [p.rol, p.cuenta].filter(Boolean).join(' · ');
    const van = new Map((c?.personas || []).map((p) => [p.id, pers.find((x) => x.id === p.id) || p]));
    if (nueva) { const p = pers.find((x) => x.id === de); if (p) van.set(p.id, p); }
    const chipsQuien = el('div', { class: 'agd-quien' });
    const buscaQuien = el('input', { type: 'search', placeholder: '＋ Añadir persona', 'aria-label': 'Añadir persona', disabled: !ed });
    const resQuien = el('div', { class: 'agd-res' });
    const pintarQuien = () => {
      chipsQuien.replaceChildren(...[...van.values()].map((p) => el('span', { class: 'agd-chip sel' }, nombre(p),
        ed && pers.some((x) => x.id === p.id) && van.size > 1 ? el('button', { type: 'button', class: 'agd-x', 'aria-label': `Quitar a ${p.nombre}`, onclick: () => { van.delete(p.id); pintarQuien(); } }, '✕') : null)));
    };
    const buscarQuien = () => {
      const q = buscaQuien.value.trim().toLowerCase();
      const l = pers.filter((p) => !van.has(p.id) && (!q || `${p.nombre} ${detalle(p)}`.toLowerCase().includes(q))).slice(0, 8);
      resQuien.replaceChildren(...(document.activeElement === buscaQuien || q ? l.map((p) => el('button', { type: 'button', class: 'agd-resit', onmousedown: (ev) => ev.preventDefault(),
        onclick: () => { van.set(p.id, p); buscaQuien.value = ''; pintarQuien(); buscarQuien(); } }, el('b', {}, nombre(p)), detalle(p) ? el('small', { class: 'ayuda' }, ` · ${detalle(p)}`) : null)) : []));
    };
    buscaQuien.addEventListener('input', buscarQuien);
    buscaQuien.addEventListener('focus', buscarQuien);
    buscaQuien.addEventListener('blur', () => setTimeout(() => { if (!buscaQuien.value) resQuien.replaceChildren(); }, 150));
    pintarQuien();

    // de qué es
    let elegido = preset || (c?.expediente_id ? { tipo: 'expediente', id: c.expediente_id, txt: c.de_que } : c?.centro_id ? { tipo: 'centro', id: c.centro_id, txt: c.de_que } : null);
    const busca = el('input', { type: 'search', placeholder: 'Código, alias, cliente u obra', 'aria-label': '¿De qué es?', disabled: !ed });
    const res = el('div', { class: 'agd-res' });
    const chip = el('div', { class: 'agd-dequeel' });
    const FASE = { lead: '🌱 Lead', presupuesto: '📄 Presupuesto', proyecto: '🏗 Proyecto' };
    const pintarChip = () => {
      chip.replaceChildren(...(elegido ? [el('span', { class: 'agd-chip sel agd-chip-exp' }, el('span', { class: 'agd-chip-txt' }, elegido.txt),
        ed ? el('button', { type: 'button', class: 'agd-x', 'aria-label': 'Quitar', onclick: () => { elegido = null; pintarChip(); } }, '✕') : null)] : []));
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
        }) : [el('p', { class: 'ayuda' }, 'Nada con eso. Si es un trabajo nuevo, crea antes el lead (con su alias).')]));
      }, 250);
    };
    pintarChip();
    const lugar = el('input', { maxlength: 300, value: c?.lugar || '', placeholder: 'Obra, oficina, dirección…', 'aria-label': 'Lugar', disabled: !ed });
    const notas = el('textarea', { rows: 3, maxlength: 4000, placeholder: 'Lo que haya que saber', 'aria-label': 'Notas', disabled: !ed }); notas.value = c?.notas || '';
    const privada = el('input', { type: 'checkbox', checked: !!c?.privada, disabled: !ed });

    const cuerpo = () => ({
      titulo: titulo.value, fecha: fd.value, fecha_hasta: todo.checked ? fh.value || null : null, todo_dia: todo.checked,
      hora_desde: todo.checked ? null : aNum(hd.value), hora_hasta: todo.checked ? null : aNum(hh.value),
      personas: [...van.keys()],
      expediente_id: elegido?.tipo === 'expediente' ? elegido.id : null, centro_id: elegido?.tipo === 'centro' ? elegido.id : null,
      lugar: lugar.value, notas: notas.value, privada: privada.checked,
    });
    const hecho = (msg) => { dlg.close(); aviso(msg); cargar(); };
    const guardar = async () => {
      if (!titulo.value.trim()) { titulo.focus(); aviso('Escribe de qué va la cita'); return; }
      try {
        if (nueva) await api('POST', '/api/citas', cuerpo()); else await api('PUT', `/api/citas/${c.id}`, cuerpo());
        hecho(nueva ? '📅 Cita puesta' : 'Cita guardada');
      } catch (e) { aviso(e.message); }
    };
    const estado = async (e, msg) => { try { await api('PUT', `/api/citas/${c.id}`, { estado: e }); hecho(msg); } catch (x) { aviso(x.message); } };
    const ESTADO = { prevista: 'Prevista', hecha: '✓ Hecha', no_hecha: '✕ No se hizo', cancelada: 'Anulada' };
    const campo = (txt, ...h) => el('label', { class: 'agd-campo' }, el('span', {}, txt), ...h);

    dlg.append(
      el('header', { class: 'agd-dlg-cab' },
        el('button', { type: 'button', class: 'agd-cerrar', 'aria-label': 'Cerrar', onclick: () => dlg.close() }, '✕'),
        el('h2', { id: 'agd-dlg-tit' }, nueva ? 'Nueva cita' : ed ? 'Cita' : 'Cita (solo ver)'),
        ed ? el('button', { type: 'button', class: 'primario agd-guardar-arriba', onclick: guardar }, 'Guardar') : el('span')),
      el('div', { class: 'agd-dlg-cuerpo' },
        // cómo fue una cita que ya existe: un toque
        !nueva && ed ? el('div', { class: 'agd-estado', role: 'group', 'aria-label': 'Cómo fue' },
          ['prevista', 'hecha', 'no_hecha'].map((k) => el('button', { type: 'button', 'aria-pressed': String((c.estado || 'prevista') === k), onclick: () => { if (k !== (c.estado || 'prevista')) estado(k, ESTADO[k]); } }, ESTADO[k]))) : null,
        !nueva && !ed && c.estado !== 'prevista' ? el('p', { class: 'ayuda' }, ESTADO[c.estado]) : null,
        campo('Qué', titulo),
        el('div', { class: 'agd-tarjeta' },
          el('div', { class: 'agd-dlg-fila' }, campo('Día', fd), el('label', { class: 'agd-check' }, todo, ' Todo el día')),
          filaHoras, filaHasta),
        el('div', { class: 'agd-campo' }, el('span', {}, 'Con quién'), chipsQuien, ed ? buscaQuien : null, resQuien),
        el('div', { class: 'agd-campo' }, el('span', {}, '¿De qué es?'), chip, busca, res,
          c?.url ? el('a', { class: 'agd-abrir', href: c.url, onclick: (ev) => { ev.preventDefault(); dlg.close(); ir(c.url); } }, 'Abrir el expediente ›') : null),
        campo('Lugar', lugar),
        campo('Notas', notas),
        el('label', { class: 'agd-check agd-priv' }, privada, el('span', {}, 'Privada', el('small', { class: 'ayuda' }, ' · los demás solo ven «Ocupado»'))),
        c?.creado_por_nombre ? el('p', { class: 'ayuda agd-quien-puso' }, `Puesta por ${c.creado_por_nombre}`) : null,
        !nueva && ed ? el('button', { type: 'button', class: 'agd-borrar', onclick: async () => { if (!confirm('¿Borrar la cita? Se avisa a quien iba.')) return; try { await api('DELETE', `/api/citas/${c.id}`); hecho('Cita borrada'); } catch (e) { aviso(e.message); } } }, '🗑 Borrar la cita') : null),
      el('footer', { class: 'agd-dlg-pie' },
        el('button', { type: 'button', class: 'ghost', onclick: () => dlg.close() }, ed ? 'Cancelar' : 'Cerrar'),
        ed ? el('button', { type: 'button', class: 'primario', onclick: guardar }, nueva ? 'Poner la cita' : 'Guardar') : null));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg); dlg.showModal();
    if (nueva && !movil()) titulo.focus();
  }

  /* ---------- ⚙ quién ve qué agenda (por rol) ---------- */
  async function reglas() {
    let d; try { d = await api('GET', '/api/agenda/reglas'); } catch (e) { aviso(e.message); return; }
    const dlg = el('dialog', { class: 'dlg-agd dlg-agd-reglas', 'aria-labelledby': 'agd-reg-tit' });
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
    dlg.append(
      el('header', { class: 'agd-dlg-cab' }, el('button', { type: 'button', class: 'agd-cerrar', 'aria-label': 'Cerrar', onclick: () => dlg.close() }, '✕'),
        el('h2', { id: 'agd-reg-tit' }, '⚙ Quién ve qué agenda'), el('button', { type: 'button', class: 'primario agd-guardar-arriba', onclick: guardar }, 'Guardar')),
      el('div', { class: 'agd-dlg-cuerpo' },
        el('p', { class: 'ayuda' }, 'Por rol. Quien ve la agenda de otro también le puede poner citas. Cada uno ve siempre la suya y quien administra usuarios ve todas. Las citas privadas se ven como «Ocupado» y las ausencias, sin el motivo (salvo RRHH).'),
        filas.map((f) => f.nodo)),
      el('footer', { class: 'agd-dlg-pie' }, el('button', { type: 'button', class: 'ghost', onclick: () => dlg.close() }, 'Cancelar'), el('button', { type: 'button', class: 'primario', onclick: guardar }, 'Guardar')));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg); dlg.showModal();
  }

  async function iniciarPersonas() {
    const d = await api('GET', '/api/agenda/personas');
    pers = d.personas; configurar = d.configurar;
    $('#agd-config').hidden = !configurar;
    const s = $('#agd-de');
    s.replaceChildren(...pers.map((p) => el('option', { value: p.id, selected: p.id === de },
      p.id === yo.id ? 'Mi agenda' : `${p.nombre}${p.cuenta ? ` (${p.cuenta})` : ''}`)));
    s.parentElement.hidden = pers.length < 2;
    if (!pers.some((p) => p.id === de)) { de = yo.id; s.value = String(de); }
  }
  function marcarModo() {
    for (const m of ['dia', 'semana', 'mes']) $(`#agd-${m}`)?.setAttribute('aria-pressed', String(modo === m));
  }

  // deslizar a izquierda o derecha: siguiente o anterior (día, semana o mes)
  function deslizar(zona) {
    let x0 = null; let y0 = 0; let t0 = 0;
    zona.addEventListener('touchstart', (e) => { if (e.touches.length !== 1 || document.querySelector('dialog[open]')) { x0 = null; return; } x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; t0 = Date.now(); }, { passive: true });
    zona.addEventListener('touchend', (e) => {
      if (x0 == null) return;
      const dx = e.changedTouches[0].clientX - x0; const dy = e.changedTouches[0].clientY - y0;
      x0 = null;
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5 && Date.now() - t0 < 800) mover(dx < 0 ? 1 : -1);
    }, { passive: true });
  }

  async function iniciar() {
    try { yo = await api('GET', '/api/me'); } catch { (window.top || window).location.href = '/login.html'; return; }
    document.body.classList.toggle('agd-embed', embebida);
    if (!embebida) window.s360.iniciar(yo);
    const q = new URLSearchParams(location.search);
    de = Number(q.get('de')) || yo.id;
    if (/^\d{4}-\d{2}-\d{2}$/.test(q.get('d') || '')) fecha = q.get('d');
    const m = q.get('modo') || modoGuardado();
    modo = ['dia', 'semana', 'mes'].includes(m) ? m : (movil() ? 'dia' : 'semana');
    await iniciarPersonas();
    $('#agd-de').onchange = (e) => { de = Number(e.target.value); cargar(); };
    $('#agd-ant').onclick = () => mover(-1); $('#agd-sig').onclick = () => mover(1);
    $('#agd-hoy').onclick = () => { fecha = hoy(); cargar(); };
    for (const k of ['dia', 'semana', 'mes']) $(`#agd-${k}`).onclick = () => ponerModo(k);
    $('#agd-nueva').onclick = () => editarCita(null, modo === 'dia' || fecha !== hoy() ? fecha : hoy());
    $('#agd-config').onclick = reglas;
    marcarModo();
    deslizar(document.querySelector('.agd-main'));
    let ancho = movil();
    window.addEventListener('resize', () => { if (movil() !== ancho) { ancho = movil(); if (datos) pintar(); } });
    await cargar();
    if (q.get('cita')) editarCita({ id: Number(q.get('cita')) });
    // desde un lead, presupuesto o proyecto: «📅 Cita» ya con su expediente
    else if (q.get('nueva')) editarCita(null, fecha);
    else if (q.get('exp')) editarCita(null, fecha, null, { tipo: 'expediente', id: Number(q.get('exp')), txt: `📁 ${q.get('txt') || 'Expediente'}` });
  }
  iniciar();
})();
