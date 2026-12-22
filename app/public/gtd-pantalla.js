/* Planéalo · 📋 Mi bandeja y pendientes: el centro GTD en el ordenador (pendientes.html).
   Arriba, una sola botonera: 📥 Inbox · 📋 Mis pendientes · los departamentos · ⏳ Esperando, y la caja para capturar.
   Debajo, a lo ancho, tres columnas: la lista elegida · lo seleccionado (su expediente y, si es del inbox, qué hacer
   con ello) · el calendario (día o semana), al que se arrastra algo para ponerle hora.
   Servidor: src/gtd.js (inbox, decidir, resumen del expediente), src/lista-pendientes.js, src/citas.js. */
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (['checked', 'disabled', 'hidden', 'selected', 'draggable'].includes(k)) n[k] = !!v;
      else if (k === 'value') n.value = v ?? '';
      else if (v != null && v !== false) n.setAttribute(k, v === true ? '' : v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };
  const api = (...a) => window.s360.api(...a);
  // replaceChildren sin colar «null» ni «false» como texto
  const poner = (n, ...h) => n.replaceChildren(...h.flat(Infinity).filter((x) => x != null && x !== false));
  const aviso = (t, e) => window.s360.aviso(t, e);
  const hoy = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
  const sumar = (f, n) => { const d = new Date(`${f}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const lunes = (f) => { const d = new Date(`${f}T12:00:00Z`); return sumar(f, -((d.getUTCDay() + 6) % 7)); };
  const hhmm = (x) => `${Math.floor(x)}:${String(Math.round((x % 1) * 60)).padStart(2, '0')}`;
  const aNum = (t) => { const [a, b] = String(t || '').split(':').map(Number); return a + (b || 0) / 60; };
  const hm = (x) => `${String(Math.floor(x)).padStart(2, '0')}:${String(Math.round((x % 1) * 60)).padStart(2, '0')}`;
  const fmtH = (x) => `${String(Math.round(x * 100) / 100).replace('.', ',')} h`;
  // «de 9 a 13», «desde las 9:30 hasta las 13», «entre 8 y 10» → { desde, hasta } (null si el texto no dice horas)
  function horasDe(t) {
    const m = String(t || '').toLowerCase().match(/\b(?:de|desde|entre)\s+(?:las\s+)?(\d{1,2})(?:[:.h](\d{2}))?\s*h?\s*(?:a|hasta|y|-|–)\s*(?:las\s+)?(\d{1,2})(?:[:.h](\d{2}))?\b/);
    if (!m) return null;
    const d = Number(m[1]) + (Number(m[2]) || 0) / 60; const h = Number(m[3]) + (Number(m[4]) || 0) / 60;
    return d >= 6 && h > d && h <= 22 ? { desde: d, hasta: h } : null;
  }
  // el día del que habla: el de la captura (o el anterior si dice «ayer»)
  function fechaDe(c) {
    const d = c.creado ? new Date(c.creado) : new Date();
    if (/\bayer\b/i.test(c.texto || '')) d.setDate(d.getDate() - 1);
    return d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
  }
  const nomDia = (f, o) => new Date(`${f}T12:00:00Z`).toLocaleDateString('es-ES', { timeZone: 'UTC', ...(o || { weekday: 'long', day: 'numeric', month: 'long' }) });
  const hace = (t) => {
    const m = Math.round((Date.now() - new Date(t)) / 60000);
    if (m < 60) return `hace ${Math.max(1, m)} min`;
    const d = new Date(t);
    return d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' }) === hoy() ? d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' });
  };
  const ICO = { material: '📦', averia: '🔧', calidad: '⚠', seguridad: '⛑', mejora: '💡', medidas: '📐', lead: '🎯', otro: '📝' };
  const icono = (c) => (c.archivos?.some((a) => a.tipo?.startsWith('image/')) ? '📷' : c.archivos?.some((a) => a.tipo?.startsWith('audio/')) ? '🎙' : ICO[c.categoria] || '📝');
  const FASE = { lead: '🌱 Lead', presupuesto: '📄 Presupuesto', proyecto: '🏗 Proyecto' };
  const ESTADO_P2 = { lead: 'lead', borrador: 'borrador', enviado: 'enviado', aceptado: 'aceptado', rechazado: 'rechazado' };

  const est = { yo: null, tab: 'inbox', inbox: null, filtroInbox: '', sel: null, pend: null, deps: [], cuenta: {}, personas: null, calModo: 'dia', calFecha: hoy() };

  /* ---------- botonera ---------- */
  function pintarBarra() {
    const n = (k) => (est.cuenta[k] ? el('span', { class: `gtd-n${k === 'mios' && est.cuenta.urgente ? ' rojo' : ''}` }, String(est.cuenta[k])) : null);
    const tab = (k, txt) => el('button', { type: 'button', role: 'tab', class: `gtd-tab${est.tab === k ? ' on' : ''}`, 'aria-selected': String(est.tab === k), onclick: () => ir(k) }, txt, n(k));
    poner($('#gtd-tabs'), 
      tab('inbox', '📥 Inbox'), tab('mios', '📋 Mis pendientes'),
      ...est.deps.map((d) => tab(`dep:${d.id}`, d.nombre.replace(/^Departamento (de |)/i, 'Dpto. '))),
      tab('espera', '⏳ Esperando'));
  }
  function ir(k) {
    est.tab = k; est.sel = null;
    history.replaceState(null, '', `#${k.replace(':', '-')}`);
    pintarBarra();
    $('#gtd-inbox').hidden = k !== 'inbox';
    $('#gtd-pend').hidden = k === 'inbox';
    centroVacio();
    if (k === 'inbox') pintarInbox();
    else if (k === 'mios') est.pend.poner({ modo: 'persona', ver: 'mios' });
    else if (k === 'espera') est.pend.poner({ modo: 'persona', ver: 'espera' });
    else est.pend.poner({ modo: 'departamento', departamento: Number(k.slice(4)), ver: 'mios' });
    est.calModo = k === 'inbox' ? 'dia' : 'semana';
    pintarCal();
  }

  /* ---------- 📥 inbox ---------- */
  async function cargarInbox() {
    try { est.inbox = await api('GET', '/api/inbox'); } catch (e) { aviso(e.message, true); return; }
    est.cuenta.inbox = est.inbox.items.length;
    pintarBarra();
    if (est.tab === 'inbox') pintarInbox();
  }
  function pintarInbox() {
    const caja = $('#gtd-inbox');
    if (!est.inbox) return;
    const d = est.inbox;
    const items = d.items.filter((c) => !est.filtroInbox || (est.filtroInbox === 'mio' ? c.mio : !c.mio));
    const f = (k, txt, num) => el('button', { type: 'button', class: `pd-f${est.filtroInbox === k ? ' on' : ''}`, 'aria-pressed': String(est.filtroInbox === k), onclick: () => { est.filtroInbox = k; pintarInbox(); } }, txt, el('span', {}, ` ${num}`));
    poner(caja, 
      el('div', { class: 'pd-inc-cab' }, el('h2', {}, '📥 Inbox'),
        d.taller ? [f('', 'Todo', d.items.length), f('mio', 'Mío', d.cuenta.mio), f('taller', 'Del taller', d.cuenta.taller)] : el('span', { class: 'ayuda' }, `${d.items.length} sin decidir`)),
      items.length ? el('ul', { class: 'gtd-lista' }, items.map((c) => {
        const li = el('li', { class: `gtd-it${est.sel?.tipo === 'inbox' && est.sel.id === c.id ? ' sel' : ''}`, tabindex: 0, draggable: true },
          el('span', { class: 'gtd-ico', 'aria-hidden': 'true' }, icono(c)),
          el('div', { class: 'gtd-txt' }, el('b', {}, (c.texto || '(sin texto: ver lo adjunto)').replace(/\s+/g, ' ').slice(0, 140)),
            el('small', {}, c.mio ? 'Lo apuntaste tú' : `${c.autor || 'Alguien'} · del taller`, c.exp_codigo ? ` · 📁 ${c.exp_codigo}${c.exp_alias ? ` ${c.exp_alias}` : ''}` : c.orden_codigo ? ` · OT ${c.orden_codigo}` : '')),
          el('span', { class: 'gtd-h' }, hace(c.creado)));
        const elegir = () => { est.sel = { tipo: 'inbox', id: c.id }; caja.querySelectorAll('.gtd-it.sel').forEach((n) => n.classList.remove('sel')); li.classList.add('sel'); decidir(c); };
        li.addEventListener('click', elegir);
        li.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') elegir(); });
        li.addEventListener('dragstart', (ev) => ev.dataTransfer.setData('application/x-gtd', JSON.stringify({ tipo: 'inbox', id: c.id, titulo: (c.texto || 'Cita').slice(0, 120), expediente_id: c.expediente_id, proyecto_id: c.proyecto_id })));
        return li;
      })) : el('div', { class: 'gtd-cero' }, el('b', {}, '✓ Inbox a cero'), el('p', { class: 'ayuda' }, 'Todo lo capturado está decidido. Apunta arriba lo que se te ocurra: cae aquí y lo decides cuando puedas.')));
    // al entrar, lo primero queda seleccionado
    if (!est.sel && items.length) caja.querySelector('.gtd-it')?.click();
  }

  /* ---------- centro: qué hacer con algo del inbox ---------- */
  function centroVacio() {
    poner($('#gtd-centro'), el('div', { class: 'gtd-cero' }, el('p', { class: 'ayuda' }, est.tab === 'inbox' ? 'Elige algo del inbox para decidir qué hacer con ello.' : 'Elige un pendiente para ver su expediente y lo que cuelga de él.')));
  }
  function deQue(actual, alCambiar) {
    const caja = el('div', { class: 'gtd-deque' });
    const pintar = (x) => {
      poner(caja, el('span', { class: 'ayuda' }, '¿De qué es?'),
        x ? el('span', { class: 'gtd-chip' }, `📁 ${x.codigo}${x.alias ? ` · ${x.alias}` : ''}`, el('button', { type: 'button', class: 'gtd-x', 'aria-label': 'Quitar', onclick: () => { alCambiar(null); pintar(null); } }, '✕')) : null,
        buscador());
    };
    const buscador = () => {
      const inp = el('input', { type: 'search', placeholder: actual ? 'Cambiar: código, alias, cliente u obra' : 'Código, alias, cliente u obra', 'aria-label': 'Buscar el expediente' });
      const res = el('div', { class: 'gtd-res' });
      let t = null;
      inp.addEventListener('input', () => {
        clearTimeout(t);
        t = setTimeout(async () => {
          const q = inp.value.trim();
          if (q.length < 2) return poner(res, );
          const l = (await api('GET', `/api/agenda/de-que?q=${encodeURIComponent(q)}`).catch(() => [])).filter((x) => x.tipo === 'expediente');
          poner(res, ...(l.length ? l.map((x) => el('button', { type: 'button', class: 'gtd-resit', onclick: () => { actual = x; alCambiar(x); pintar(x); } },
            el('b', {}, `📁 ${x.codigo}${x.alias ? ` · ${x.alias}` : ''}`), el('small', {}, ` ${FASE[x.fase] || ''}${x.titulo ? ` · ${x.titulo}` : ''}${x.cliente ? ` · ${x.cliente}` : ''}`)))
            : [el('small', { class: 'ayuda' }, 'Nada con eso. Si es un trabajo nuevo, créalo como lead.')]));
        }, 250);
      });
      return el('div', { class: 'gtd-busca' }, inp, res);
    };
    pintar(actual);
    return caja;
  }
  async function decidir(c) {
    const centro = $('#gtd-centro');
    let exp = c.expediente_id || c.proyecto_id ? { id: c.expediente_id, codigo: c.exp_codigo, alias: c.exp_alias, proyecto_id: c.proyecto_id } : null;
    const panelExp = el('div', { class: 'gtd-exp' });
    const ponerExp = async (x) => {
      exp = x ? { id: x.id, codigo: x.codigo, alias: x.alias, proyecto_id: x.proyecto_id } : null;
      poner(panelExp, );
      // la decisión abierta (p. ej. «Hecho · apuntar horas») vuelve a pintarse con las OT del expediente elegido
      setTimeout(() => document.querySelector('#gtd-centro .gtd-decb.on')?.click(), 0);
      if (!exp) return;
      const r = await api('GET', `/api/expedientes/resumen?${exp.id ? `expediente_id=${exp.id}` : `proyecto_id=${exp.proyecto_id}`}`).catch(() => null);
      if (r) { exp.id = r.expediente.id; poner(panelExp, expediente(r, true)); }
    };
    const zona = el('div', { class: 'gtd-zona' });
    const hecho = async (body, msg, antes) => {
      try {
        if (antes) await antes();
        await api('POST', `/api/inbox/${c.id}/decidir`, { expediente_id: exp?.id || null, proyecto_id: exp?.proyecto_id || null, ...body });
        aviso(msg);
        est.sel = null;
        await cargarInbox();
        pintarCal();
        est.pend?.recargar();
      } catch (e) { aviso(e.message, true); }
    };
    const fecha = (v) => el('input', { type: 'date', value: v || '', 'aria-label': 'Fecha' });
    const hh = horasDe(c.texto);
    const DEC = [
      ['hecho', hh ? `✓ Hecho · apuntar ${fmtH(hh.hasta - hh.desde)}` : '✓ Hecho', hh ? 'a tu parte' : 'menos de 2 minutos', () => {
        const n = el('input', { placeholder: 'Qué se hizo (opcional)', 'aria-label': 'Qué se hizo' });
        // ⏱ apuntar el tiempo ya trabajado a mi parte: OT del proyecto o su «Gestión del proyecto» (se crea sola)
        const chk = el('input', { type: 'checkbox', checked: !!hh });
        const f = fecha(fechaDe(c));
        const d1 = el('input', { type: 'time', step: 900, value: hh ? hm(hh.desde) : '09:00', 'aria-label': 'Desde' });
        const d2 = el('input', { type: 'time', step: 900, value: hh ? hm(hh.hasta) : '10:00', 'aria-label': 'Hasta' });
        const ot = el('select', { 'aria-label': 'A qué OT' }, exp?.proyecto_id ? el('option', { value: 'g' }, 'Gestión del proyecto (se crea si no existe)') : el('option', { value: '' }, 'Oficina, sin obra (elige arriba «¿De qué es?» para un proyecto)'));
        if (exp?.proyecto_id) api('GET', '/api/capturas/opciones').then((o) => ot.append(...o.ordenes.filter((x) => x.proyecto_id === exp.proyecto_id && !/^gesti[oó]n del proyecto$/i.test(x.titulo || '')).map((x) => el('option', { value: x.id }, `${x.codigo} · ${x.titulo || ''}`)))).catch(() => {});
        const fila = el('div', { class: 'gtd-horas' }, el('label', { class: 'chk' }, chk, ' ⏱ Apuntar horas'), f, d1, el('span', {}, 'a'), d2, ot);
        const pintarFila = () => fila.classList.toggle('off', !chk.checked);
        chk.addEventListener('change', pintarFila); pintarFila();
        return [n, fila, boton(hh ? 'Apuntar y cerrar' : 'Hecho', () => {
          const horas = chk.checked ? { fecha: f.value, desde: aNum(d1.value), hasta: aNum(d2.value), orden_id: Number(ot.value) || null, proyecto_id: ot.value === 'g' ? exp?.proyecto_id : null } : null;
          if (horas && (!horas.fecha || horas.hasta <= horas.desde)) return aviso('Revisa la fecha y las horas', true);
          hecho({ decision: 'hecho', nota: n.value, horas }, horas ? `✓ Hecho · ${fmtH(horas.hasta - horas.desde)} apuntadas a tu parte del ${horas.fecha.split('-').reverse().slice(0, 2).join('/')}` : '✓ Hecho');
        })];
      }],
      ['cita', '📅 Cita', 'en el calendario', () => {
        const f = fecha(est.calFecha); const h1 = el('input', { type: 'time', value: '09:00', step: 900, 'aria-label': 'Desde' }); const h2 = el('input', { type: 'time', value: '10:00', step: 900, 'aria-label': 'Hasta' });
        return [f, h1, h2, boton('Poner la cita', () => hecho({ decision: 'hecho', nota: `📅 Cita el ${f.value} a las ${h1.value}` }, '📅 Cita puesta',
          () => api('POST', '/api/citas', { titulo: (c.texto || 'Cita').slice(0, 200), fecha: f.value, hora_desde: aNum(h1.value), hora_hasta: aNum(h2.value), expediente_id: exp?.id || null, personas: [est.yo.id] })))];
      }],
      ['pendiente', '⚡ Pendiente', 'lo haré yo', () => { const f = fecha(); const pr = el('input', { type: 'checkbox' }); return [el('label', {}, 'Para ', f), el('label', { class: 'chk' }, pr, ' ★ Prioritario'), boton('A mis pendientes', () => hecho({ decision: 'pendiente', fecha: f.value || null, prioridad: pr.checked ? 'alta' : 'normal' }, '⚡ En tus pendientes'))]; }],
      ['pasar', '👉 Pasar a…', 'queda en Esperando', () => {
        const s = el('select', { 'aria-label': 'A quién' }, el('option', { value: '' }, 'A quién…'), (est.personas || []).map((p) => el('option', { value: p.id }, `${p.nombre}${p.rol ? ` · ${p.rol}` : ''}`)));
        const f = fecha();
        return [s, el('label', {}, 'Para ', f), boton('Pasar', () => { if (!s.value) return aviso('Elige a quién', true); hecho({ decision: 'pasar', responsable_id: Number(s.value), fecha: f.value || null }, `👉 Pasado a ${s.selectedOptions[0].textContent.split(' · ')[0]}`); })];
      }],
      est.inbox.puede_tarea && ['tarea', '🛠 Tarea de OT', 'a «Por planificar»', () => {
        const s = el('select', { 'aria-label': 'OT' }, el('option', { value: '' }, 'OT…'));
        // agrupadas por proyecto: «PR · nombre» y debajo todas sus OT abiertas (las sueltas al final)
        api('GET', '/api/capturas/opciones').then((o) => {
          const ots = o.ordenes.filter((x) => !exp?.proyecto_id || x.proyecto_id === exp.proyecto_id);
          const opcion = (x) => el('option', { value: x.id, selected: x.id === c.orden_id }, `${x.codigo} · ${x.titulo || ''}`);
          const grupos = o.proyectos.map((p) => [p, ots.filter((x) => x.proyecto_id === p.id)]).filter(([, l]) => l.length)
            .map(([p, l]) => el('optgroup', { label: `${p.codigo} · ${p.nombre || ''}` }, l.map(opcion)));
          const sueltas = ots.filter((x) => !x.proyecto_id || !o.proyectos.some((p) => p.id === x.proyecto_id));
          s.append(...grupos); if (sueltas.length) s.append(el('optgroup', { label: grupos.length ? 'Sin proyecto activo' : 'OT abiertas' }, sueltas.map(opcion)));
          if (ots.length === 1 && !c.orden_id) s.value = String(ots[0].id);
        }).catch(() => {});
        const nom = el('input', { value: (c.texto || '').slice(0, 80), 'aria-label': 'Nombre de la tarea' });
        const hs = el('input', { type: 'number', min: 0.25, step: 0.25, value: 1, 'aria-label': 'Horas', style: 'width:70px' });
        return [s, nom, el('label', {}, hs, ' h'), boton('Crear la tarea', async () => {
          try {
            await api('POST', `/api/capturas/${c.id}/clasificar`, { destino: 'tarea', proyecto_id: exp?.proyecto_id || null, orden_id: Number(s.value) || null, tarea: { nombre: nom.value, duracion_h: Number(hs.value), operarios_req: 1 } });
            aviso('🛠 Tarea creada: está en «Por planificar»'); est.sel = null; await cargarInbox();
          } catch (e) { aviso(e.message, true); }
        })];
      }],
      ['guardar', '📎 Guardar', 'información del expediente', () => [el('span', { class: 'ayuda' }, exp ? `Queda en 📁 ${exp.codigo}` : 'Elige antes de qué es'), boton('Guardar', () => hecho({ decision: 'guardar' }, '📎 Guardado en el expediente'))]],
      ['descartar', '🗑 Descartar', 'no hace falta', () => [boton('Descartar', () => hecho({ decision: 'descartar' }, 'Descartado'), 'peligro')]],
    ].filter(Boolean);
    function boton(txt, fn, cls) { return el('button', { type: 'button', class: `primario ${cls || ''}`, onclick: fn }, txt); }
    const botones = el('div', { class: 'gtd-dec' }, DEC.map(([k, t, s, form]) => el('button', { type: 'button', class: 'gtd-decb', 'data-k': k, onclick: (ev) => {
      botones.querySelectorAll('.gtd-decb').forEach((b) => b.classList.toggle('on', b === ev.currentTarget));
      poner(zona, el('div', { class: 'gtd-form' }, form()));
      zona.querySelector('input, select')?.focus();
    } }, el('b', {}, t), el('small', {}, s))));
    const fotos = (c.archivos || []).filter((a) => a.tipo?.startsWith('image/'));
    const audios = (c.archivos || []).filter((a) => a.tipo?.startsWith('audio/'));
    poner(centro, 
      el('div', { class: 'gtd-cab' },
        el('span', { class: 'gtd-ico grande', 'aria-hidden': 'true' }, icono(c)),
        el('div', { class: 'gtd-txt' }, el('h2', {}, c.texto || '(sin texto)'), el('small', {}, `${c.mio ? 'Lo apuntaste tú' : `Captura de ${c.autor || 'alguien'}`} · ${hace(c.creado)}${c.orden_codigo ? ` · OT ${c.orden_codigo}` : ''}`)),
        fotos.length ? el('div', { class: 'gtd-fotos' }, fotos.slice(0, 3).map((a) => el('a', { href: `/api/archivos/${a.id}`, target: '_blank', rel: 'noopener' }, el('img', { src: `/api/archivos/${a.id}`, alt: a.nombre || 'Foto' })))) : null),
      audios.map((a) => el('audio', { controls: true, src: `/api/archivos/${a.id}`, class: 'gtd-audio' })),
      deQue(exp, ponerExp),
      panelExp,
      el('h3', { class: 'gtd-sub' }, '¿Qué hago con esto?'),
      botones, zona);
    if (!est.personas) est.personas = await api('GET', '/api/inbox/personas').catch(() => []);
    if (exp) ponerExp({ id: exp.id, codigo: exp.codigo, alias: exp.alias, proyecto_id: exp.proyecto_id });
  }

  /* ---------- centro: el expediente de lo seleccionado ---------- */
  function expediente(r, corto) {
    const e = r.expediente;
    const cita = (x) => `${x.fecha.slice(8, 10)}/${x.fecha.slice(5, 7)}${x.hora_desde != null ? ` ${hhmm(x.hora_desde)}` : ''} · ${x.titulo}${x.estado === 'hecha' ? ' ✓' : ''}`;
    return el('div', { class: 'gtd-expc' },
      el('div', { class: 'gtd-exp-cab' }, el('b', {}, `📁 ${e.codigo}${e.alias ? ` · ${e.alias}` : ''}`), el('span', { class: 'gtd-fase' }, FASE[r.fase]), r.url ? el('a', { href: r.url, class: 'gtd-abrir' }, 'Abrir ›') : null),
      el('small', { class: 'ayuda' }, [r.titulo !== e.alias ? r.titulo : null, r.cliente, r.obra, r.telefono].filter(Boolean).join(' · ')),
      el('div', { class: 'gtd-exp-cols' },
        el('div', {},
          r.proyecto ? el('p', {}, `🏗 ${r.proyecto.codigo} · ${r.proyecto.estado}${r.proyecto.ots_abiertas ? ` · ${r.proyecto.ots_abiertas} OT abiertas` : ''}`) : null,
          r.presupuestos.slice(0, corto ? 2 : 4).map((p) => el('p', {}, `📄 ${p.codigo} · ${ESTADO_P2[p.estado] || p.estado}${p.total ? ` · ${Number(p.total).toLocaleString('es-ES', { maximumFractionDigits: 0 })} €` : ''}`)),
          r.citas.slice(0, corto ? 2 : 4).map((x) => el('p', {}, `📅 ${cita(x)}`))),
        el('div', {},
          r.notas.slice(0, corto ? 2 : 4).map((n) => el('p', {}, `📎 ${String(n.texto || '').slice(0, 80)}`)),
          corto ? null : r.historial.slice(0, 4).map((h) => el('p', { class: 'ayuda' }, `${new Date(h.creado).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })} · ${String(h.texto).slice(0, 90)}`)))));
  }
  async function verPendiente(x) {
    const centro = $('#gtd-centro');
    const q = x.expediente_id ? `expediente_id=${x.expediente_id}` : x.proyecto_id ? `proyecto_id=${x.proyecto_id}`
      : /presupuestos2\.html\?p=(\d+)/.test(x.url || '') ? `p2_id=${RegExp.$1}` : /proyectos\.html\?p=(\d+)/.test(x.url || '') ? `proyecto_id=${RegExp.$1}` : null;
    const acciones = el('div', { class: 'gtd-acc' },
      x.url ? el('a', { class: 'boton primario', href: x.url }, x.accion || 'Abrir') : null,
      el('button', { type: 'button', class: 'ghost', onclick: () => citaDe({ tipo: 'pendiente', titulo: x.titulo, proyecto_id: x.proyecto_id, expediente_id: x.expediente_id }, est.calFecha) }, '📅 Poner hora'),
      x.puede_cerrar && !x.sin_dueno ? el('button', { type: 'button', class: 'ghost', onclick: async () => { try { await api('POST', '/api/lista-pendientes/cerrar', { clave: x.clave }); aviso('✔ Hecho'); est.pend.recargar(); centroVacio(); } catch (e) { aviso(e.message, true); } } }, '✔ Hecho') : null);
    poner(centro, 
      el('div', { class: 'gtd-cab' }, el('span', { class: 'gtd-ico grande', 'aria-hidden': 'true' }, x.icono),
        el('div', { class: 'gtd-txt' }, el('h2', {}, x.titulo), el('small', {}, [x.porque, x.fecha ? `para el ${x.fecha.split('-').reverse().join('/')}` : null].filter(Boolean).join(' · ')))),
      acciones,
      q ? el('div', { class: 'gtd-exp' }, el('p', { class: 'ayuda' }, 'Cargando el expediente…')) : el('p', { class: 'ayuda' }, 'No cuelga de ningún expediente.'));
    if (!q) return;
    const r = await api('GET', `/api/expedientes/resumen?${q}`).catch(() => null);
    const zona = centro.querySelector('.gtd-exp');
    if (zona) poner(zona, r ? expediente(r, false) : el('p', { class: 'ayuda' }, 'No cuelga de ningún expediente.'));
  }

  /* ---------- 📅 calendario: día o semana; se le arrastra algo para ponerle hora ---------- */
  async function pintarCal() {
    const caja = $('#gtd-cal');
    const d1 = est.calModo === 'dia' ? est.calFecha : lunes(est.calFecha);
    const d2 = est.calModo === 'dia' ? est.calFecha : sumar(d1, 6);
    let d; try { d = await api('GET', `/api/agenda?desde=${d1}&hasta=${d2}`); } catch { d = { items: [] }; }
    const con = (f) => d.items.filter((i) => i.fecha <= f && (i.fecha_hasta || i.fecha) >= f && i.tipo !== 'pendiente').sort((a, b) => (a.hora_desde ?? -1) - (b.hora_desde ?? -1));
    const it = (i) => el('div', { class: `gtd-ci t-${i.tipo}${i.estado === 'hecha' ? ' hecha' : ''}`, title: i.de_que || '' },
      el('b', {}, i.hora_desde != null ? hhmm(i.hora_desde) : '·'), el('span', {}, i.titulo, i.de_que ? el('small', {}, ` ${i.de_que}`) : null));
    const soltar = (nodo, f, h) => {
      nodo.addEventListener('dragover', (ev) => { if (ev.dataTransfer.types.includes('application/x-gtd')) { ev.preventDefault(); nodo.classList.add('sobre'); } });
      nodo.addEventListener('dragleave', () => nodo.classList.remove('sobre'));
      nodo.addEventListener('drop', (ev) => { ev.preventDefault(); nodo.classList.remove('sobre'); try { citaDe(JSON.parse(ev.dataTransfer.getData('application/x-gtd')), f, h); } catch { /* nada */ } });
      return nodo;
    };
    let cuerpo;
    if (est.calModo === 'dia') {
      const items = con(est.calFecha);
      const todo = items.filter((i) => i.hora_desde == null);
      const filas = [];
      for (let h = 7; h <= 20; h++) {
        const aqui = items.filter((i) => i.hora_desde != null && Math.floor(i.hora_desde) === h);
        filas.push(soltar(el('div', { class: 'gtd-hora' }, el('span', { class: 'gtd-hh' }, `${h}:00`), el('div', { class: 'gtd-hslot' }, aqui.map(it))), est.calFecha, h));
      }
      cuerpo = [todo.length ? el('div', { class: 'gtd-todo' }, todo.map(it)) : null, el('div', { class: 'gtd-horas' }, filas)];
    } else {
      cuerpo = el('div', { class: 'gtd-semana' }, Array.from({ length: 7 }, (_, k) => sumar(d1, k)).map((f) => soltar(el('div', { class: `gtd-dia${f === hoy() ? ' hoy' : ''}` },
        el('button', { type: 'button', class: 'gtd-dia-tit', onclick: () => { est.calModo = 'dia'; est.calFecha = f; pintarCal(); } }, nomDia(f, { weekday: 'long', day: 'numeric' })),
        con(f).map(it), con(f).length ? null : el('small', { class: 'ayuda' }, 'libre')), f, null)));
    }
    const mover = (n) => { est.calFecha = sumar(est.calFecha, est.calModo === 'dia' ? n : 7 * n); pintarCal(); };
    poner(caja, 
      el('div', { class: 'pd-inc-cab' },
        el('h2', {}, est.calModo === 'dia' ? `📅 ${nomDia(est.calFecha, { weekday: 'long', day: 'numeric', month: 'short' })}` : '📅 Semana'),
        el('span', { style: 'flex:1' }),
        el('button', { type: 'button', class: 'ghost', 'aria-label': 'Anterior', onclick: () => mover(-1) }, '‹'),
        el('button', { type: 'button', class: 'ghost', onclick: () => { est.calFecha = hoy(); pintarCal(); } }, 'Hoy'),
        el('button', { type: 'button', class: 'ghost', 'aria-label': 'Siguiente', onclick: () => mover(1) }, '›'),
        el('button', { type: 'button', class: 'ghost', onclick: () => { est.calModo = est.calModo === 'dia' ? 'semana' : 'dia'; pintarCal(); } }, est.calModo === 'dia' ? 'Semana' : 'Día'),
        el('a', { href: `/agenda.html?d=${est.calFecha}`, class: 'gtd-abrir', title: 'La agenda completa' }, '↗')),
      el('div', { class: 'gtd-cal-cuerpo' }, cuerpo),
      el('p', { class: 'ayuda gtd-pie' }, 'Arrastra aquí algo del inbox o de tus pendientes para ponerle hora.'));
  }

  // ponerle hora a algo (soltado en el calendario o con «📅 Poner hora»)
  async function citaDe(x, f, h) {
    let expId = x.expediente_id || null;
    if (!expId && x.proyecto_id) expId = (await api('GET', `/api/expedientes/resumen?proyecto_id=${x.proyecto_id}`).catch(() => null))?.expediente?.id || null;
    const dlg = el('dialog', { class: 'gtd-dlg', 'aria-labelledby': 'gtd-dlg-t' });
    const tit = el('input', { value: x.titulo || '', maxlength: 200, 'aria-label': 'Qué' });
    const fd = el('input', { type: 'date', value: f || hoy(), 'aria-label': 'Día' });
    const h1 = el('input', { type: 'time', step: 900, value: `${String(h ?? 9).padStart(2, '0')}:00`, 'aria-label': 'Desde' });
    const h2 = el('input', { type: 'time', step: 900, value: `${String((h ?? 9) + 1).padStart(2, '0')}:00`, 'aria-label': 'Hasta' });
    const ok = async () => {
      try {
        await api('POST', '/api/citas', { titulo: tit.value, fecha: fd.value, hora_desde: aNum(h1.value), hora_hasta: aNum(h2.value), expediente_id: expId, personas: [est.yo.id] });
        if (x.tipo === 'inbox') await api('POST', `/api/inbox/${x.id}/decidir`, { decision: 'hecho', expediente_id: expId, nota: `📅 Cita el ${fd.value} a las ${h1.value}` });
        dlg.close(); aviso('📅 Cita puesta');
        est.calFecha = fd.value; pintarCal();
        if (x.tipo === 'inbox') { est.sel = null; cargarInbox(); }
      } catch (e) { aviso(e.message, true); }
    };
    dlg.append(el('h2', { id: 'gtd-dlg-t' }, '📅 Ponerle hora'),
      el('label', { class: 'gtd-campo' }, el('span', {}, 'Qué'), tit),
      el('div', { class: 'gtd-fila' }, el('label', { class: 'gtd-campo' }, el('span', {}, 'Día'), fd), el('label', { class: 'gtd-campo' }, el('span', {}, 'De'), h1), el('label', { class: 'gtd-campo' }, el('span', {}, 'a'), h2)),
      x.tipo === 'inbox' ? el('p', { class: 'ayuda' }, 'Sale del inbox: queda como cita en tu agenda.') : null,
      el('div', { class: 'gtd-acc' }, el('span', { style: 'flex:1' }), el('button', { type: 'button', class: 'ghost', onclick: () => dlg.close() }, 'Cancelar'), el('button', { type: 'button', class: 'primario', onclick: ok }, 'Poner la cita')));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg); dlg.showModal(); h1.focus();
  }

  /* ---------- capturar: cae en el inbox ---------- */
  async function capturar(ev) {
    ev.preventDefault();
    const inp = $('#gtd-cap-txt');
    const t = inp.value.trim();
    if (!t) { inp.focus(); return; }
    try { await api('POST', '/api/inbox', { texto: t }); inp.value = ''; aviso('📥 Al inbox'); await cargarInbox(); if (est.tab !== 'inbox') pintarBarra(); } catch (e) { aviso(e.message, true); }
  }
  async function sara() {
    if (!window.iaVoz) {
      const v = (document.querySelector('script[src*="gtd-pantalla.js"]')?.getAttribute('src') || '').split('?')[1];
      await new Promise((ok, ko) => document.head.append(el('script', { src: `/ia-voz.js${v ? `?${v}` : ''}`, onload: ok, onerror: ko }))).catch(() => null);
    }
    if (window.iaVoz) window.iaVoz.abrir({ pagina: location.pathname, alCerrar: () => cargarInbox() }); else aviso('No se pudo abrir la voz', true);
  }

  async function iniciar() {
    let yo; try { yo = await api('GET', '/api/me'); } catch { location.href = '/login.html'; return; }
    est.yo = yo;
    window.s360.iniciar(yo);
    $('#gtd-cap').addEventListener('submit', capturar);
    $('#gtd-sara').hidden = !(yo.permisos || []).some((k) => k === 'ia' || k === 'usuarios');
    $('#gtd-sara').onclick = sara;
    est.pend = window.Pendientes.montar($('#gtd-pend'), {
      incrustado: true,
      alElegir: verPendiente,
      alDatos: (d) => {
        // departamentos: los que reparte y el suyo
        if (d.modo === 'persona' && (!d.persona || d.persona.id === est.yo.id)) {
          est.deps = d.departamentos.filter((x) => x.soy_responsable || x.id === (d.persona?.departamento_id ?? null));
          const vale = d.items.filter((x) => x.url !== '/bandeja.html');
          est.cuenta.mios = vale.filter((x) => x.grupo !== 'espera').length;
          est.cuenta.urgente = vale.some((x) => ['prioridad', 'frena'].includes(x.grupo));
          est.cuenta.espera = vale.filter((x) => x.grupo === 'espera').length;
        }
        pintarBarra();
      },
    });
    await cargarInbox();
    const h = location.hash.replace('#', '').replace('-', ':');
    ir(['inbox', 'mios', 'espera'].includes(h) || h.startsWith('dep:') ? h : (h === 'bandeja' ? 'inbox' : est.inbox?.items.length ? 'inbox' : 'mios'));
    window.s360.alCambiar?.(() => { cargarInbox(); est.pend.recargar(); pintarCal(); }, { esperar: () => !!document.querySelector('dialog[open]') });
  }
  iniciar();
})();
