/* App del móvil · 👷 Equipo (encargados y Operaciones):
   · Equipo y semana: el día por persona o por obra, la semana en tabla, lo que queda por asignar.
   · Hoja «Asignar y cambiar»: quién (primero los que saben y tienen hueco), cuándo, duración y orden.
     Lo que cambia un encargado avisa a Operaciones (y lo puede deshacer).
   · 💬 Copiar para WhatsApp: hoy, mañana o la semana; todo el equipo, una persona o una obra.
   · 🔁 Cambios de los encargados (Operaciones): visto o deshacer. */
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (['hidden', 'disabled', 'checked'].includes(k)) n[k] = !!v;
      else if (k === 'value') n.value = v ?? '';
      else if (k === 'style' && typeof v === 'object') Object.assign(n.style, v);
      else if (v != null && v !== false) n.setAttribute(k, v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };
  async function api(metodo, url, cuerpo) {
    const r = await fetch(url, { method: metodo, credentials: 'same-origin', headers: cuerpo ? { 'Content-Type': 'application/json' } : {}, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
    if (r.status === 401) { location.replace('/pin.html'); throw new Error('Sesión caducada'); }
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `Error ${r.status}`);
    return d;
  }
  let toastT;
  function toast(msg, error) {
    const t = $('#toast');
    t.textContent = msg; t.className = `toast ver${error ? ' error' : ''}`;
    clearTimeout(toastT); toastT = setTimeout(() => { t.className = 'toast'; }, 3500);
  }
  // replaceChildren con los null/false quitados (si no, pinta «null»)
  const poner = (caja, ...xs) => caja.replaceChildren(...xs.flat(Infinity).filter((x) => x != null && x !== false));
  const r2 = (x) => Math.round(x * 100) / 100;
  const htxt = (h) => `${String(r2(h)).replace('.', ',')} h`;
  const hhmm = (h) => `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`;
  const sumarDias = (f, n) => { const d = new Date(`${f}T12:00:00`); d.setDate(d.getDate() + n); return d.toLocaleDateString('sv-SE'); };
  const dsem = (f) => new Date(`${f}T12:00:00`).getDay();
  const laborable = (f) => ![0, 6].includes(dsem(f));
  const sigLab = (f, n = 1) => { let x = f; let k = 0; while (k < n) { x = sumarDias(x, 1); if (laborable(x)) k++; } return x; };
  const corto = (f) => new Date(`${f}T12:00:00`).toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric' }).replace('.', '');
  const largo = (f) => { const s = new Date(`${f}T12:00:00`).toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'short' }).replace('.', ''); return s.charAt(0).toUpperCase() + s.slice(1); };
  // nombre de pila, salvo que dos se llamen igual
  const pila = (p) => { const n = String(p?.nombre || '').split(' ')[0]; return (est.d?.personas || []).filter((x) => String(x.nombre).split(' ')[0] === n).length > 1 ? p.nombre : n; };
  const iniciales = (n) => String(n || '').split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]).join('').toUpperCase();
  const TONOS = ['#1f3550', '#1f3a28', '#3a2a20', '#2f2650', '#3a2e14', '#14363a', '#3a1d2e'];
  const tono = (id) => TONOS[id % TONOS.length];
  const tel = (t) => { const d = String(t || '').replace(/\D/g, ''); return d.length === 9 ? `34${d}` : d.length >= 11 ? d : ''; };

  const est = { d: null, fecha: null, dias: 1, agrupar: 'persona', res: null, ctx: {}, wa: { periodo: 'hoy', destino: 'equipo', opciones: new Set(['horas', 'dir', 'recursos']) }, cambios: [] };

  /* ---------- cálculos ---------- */
  const ausente = (pid, f) => (est.d?.ausencias || []).find((a) => a.recurso_id === pid && a.desde <= f && a.hasta >= f && a.hora_desde == null);
  const deFecha = (f) => (est.d?.tramos || []).filter((t) => t.fecha === f);
  const dePersona = (pid, f) => deFecha(f).filter((t) => t.personas.some((p) => p.id === pid)).sort((a, b) => a.hora_inicio - b.hora_inicio);
  const horasDe = (t, pid) => { const p = t.personas.find((x) => x.id === pid); return p && p.desde != null ? p.hasta - p.desde : t.duracion_h; };
  const ocupado = (pid, f, excluir) => dePersona(pid, f).filter((t) => t.id !== excluir).reduce((s, t) => s + horasDe(t, pid), 0);
  const jornadaH = () => est.d?.jornada?.horas || 8;
  const sabe = (persona, caps) => !caps?.length || caps.every((c) => (persona.capacidades || []).includes(c));
  const etiqueta = (t) => el('span', { class: 'eq-cod', style: { background: t.color || '#5aa9f0' } }, t.codigo || t.ot || '');

  /* ---------- resumen (Hoy y Gestionar) ---------- */
  async function resumen() {
    if (!est.ctx.equipo) return null;
    try { est.res = await api('GET', '/api/equipo/resumen'); } catch { /* sin red: lo último */ }
    return est.res;
  }
  const ultimo = () => est.res;

  /* ---------- 👷 Equipo y semana ---------- */
  async function cargarEquipo() {
    est.fecha = est.fecha || new Date().toLocaleDateString('sv-SE');
    const caja = $('#v-equipo');
    if (!est.d) poner(caja, el('p', { class: 'md-vacio' }, 'Cargando…'));
    est.d = await api('GET', `/api/equipo?fecha=${est.fecha}&dias=${est.dias}`);
    pintarEquipo();
  }
  function pintarEquipo() {
    const d = est.d; const caja = $('#v-equipo');
    if (!d) return;
    if (d.sin_area) {
      poner(caja, el('div', { class: 'sv-card am' }, el('b', {}, 'No tienes un área asignada'), el('small', {}, 'Pide que te marquen tu área de trabajo en Usuarios (o en tu ficha) para ver a tu equipo.')));
      return;
    }
    const semana = est.dias > 1;
    const titulo = semana ? `Semana del ${corto(d.desde)}` : largo(d.fecha);
    const cab = el('div', { class: 'eq-cab' },
      el('div', { class: 'eq-nav' },
        el('button', { type: 'button', 'aria-label': 'Antes', onclick: () => mover(-1) }, '‹'),
        el('b', {}, titulo, d.fecha === d.hoy && !semana ? el('small', {}, ' · hoy') : null),
        el('button', { type: 'button', 'aria-label': 'Después', onclick: () => mover(1) }, '›')),
      el('div', { class: 'eq-seg', role: 'tablist' },
        seg('Día', !semana, () => { est.dias = 1; recargar(); }), seg('Semana', semana, () => { est.dias = 5; recargar(); })),
      el('div', { class: 'eq-cab-fila' },
        d.todas ? el('small', { class: 'eq-area' }, 'Todas las áreas') : el('small', { class: 'eq-area' }, `Tu área: ${d.areas.map((a) => a.nombre).join(', ')}`),
        el('button', { type: 'button', class: 'eq-wa-ico', 'aria-label': 'Copiar para WhatsApp', title: 'Copiar para WhatsApp', onclick: () => { est.wa.periodo = semana ? 'semana' : d.fecha === d.hoy ? 'hoy' : 'manana'; window.midiaMas.mostrar('whatsapp'); } }, '💬 WhatsApp')),
      est.ctx.ops && est.res?.cambios ? el('button', { type: 'button', class: 'eq-cambios', onclick: () => window.midiaMas.mostrar('equipo-cambios') },
        el('b', {}, `🔁 ${est.res.cambios} cambio${est.res.cambios > 1 ? 's' : ''} de los encargados`), el('span', {}, 'Ver ›')) : null);
    const porAsignar = pintarPorAsignar();
    let cuerpo;
    if (semana) cuerpo = pintarSemana();
    else {
      cuerpo = el('div', {},
        el('div', { class: 'eq-seg eq-seg-ancho', role: 'tablist' },
          seg('Por persona', est.agrupar === 'persona', () => { est.agrupar = 'persona'; pintarEquipo(); }),
          seg('Por obra', est.agrupar === 'obra', () => { est.agrupar = 'obra'; pintarEquipo(); })),
        est.agrupar === 'obra' ? pintarPorObra() : pintarPorPersona());
    }
    poner(caja, cab, porAsignar, cuerpo,
      el('button', { type: 'button', class: 'eq-wa', onclick: () => { est.wa.periodo = semana ? 'semana' : d.fecha === d.hoy ? 'hoy' : 'manana'; window.midiaMas.mostrar('whatsapp'); } }, '💬 Copiar para WhatsApp'));
  }
  function seg(txt, activo, fn) { return el('button', { type: 'button', role: 'tab', 'aria-selected': String(activo), class: activo ? 'activo' : '', onclick: fn }, txt); }
  function mover(n) {
    if (est.dias > 1) est.fecha = sumarDias(est.d.desde, 7 * n);
    else { let f = sumarDias(est.fecha, n); while (!laborable(f)) f = sumarDias(f, n); est.fecha = f; }
    recargar();
  }
  const recargar = () => cargarEquipo().catch((e) => toast(e.message, true));

  function pintarPorAsignar() {
    const d = est.d;
    const sinP = d.tramos.filter((t) => d.sin_persona.includes(t.id));
    const items = [
      ...sinP.map((t) => el('button', { type: 'button', class: 'eq-pa', onclick: () => hoja({ tramo: t }) },
        el('div', {}, etiqueta(t), el('small', {}, ` ${corto(t.fecha)}`)), el('b', {}, t.tarea), el('small', {}, `${t.alias || ''} · ${htxt(t.duracion_h)} · sin nadie`))),
      ...d.pendientes.map((p) => el('button', { type: 'button', class: 'eq-pa', onclick: () => hoja({ pendiente: p }) },
        el('div', {}, p.prio && ['urgente', 'alta'].includes(p.prio.nivel) ? el('span', { title: p.prio.texto }, `${p.prio.icono} `) : null, etiqueta(p), p.entrega ? el('small', {}, ` entrega ${corto(p.entrega)}`) : null), el('b', {}, p.tarea), el('small', {}, `${p.alias || ''} · ${htxt(p.pendientes_h)} por planificar`))),
    ];
    if (!items.length) return null;
    return el('section', { class: 'eq-porasignar' },
      el('div', { class: 'eq-pa-cab' }, el('b', {}, `Por asignar · ${items.length}`), el('small', {}, 'Toca una para repartirla')),
      el('div', { class: 'eq-pa-fila' }, items));
  }

  function barra(trs, pid) {
    if (!trs.length) return null;
    return el('div', { class: 'eq-barra' }, trs.map((t) => el('button', {
      type: 'button', class: `eq-seg-t${t.mio ? '' : ' ajeno'}${t.cierre ? ' cerrado' : ''}`, style: { flex: String(horasDe(t, pid)), background: t.color || '#5aa9f0' },
      title: `${t.codigo || t.ot} ${t.tarea} · ${t.alias || ''}`, onclick: () => (t.mio && !t.cierre ? hoja({ tramo: t }) : toast(t.cierre ? 'Ya está cerrado en el parte' : `Es de ${t.area}: no es de tu área`)),
    }, `${t.tarea} · ${htxt(horasDe(t, pid))}`)));
  }
  function pintarPorPersona() {
    const d = est.d; const f = d.fecha; const J = jornadaH();
    const filas = d.personas.map((p) => {
      const trs = dePersona(p.id, f);
      const h = trs.reduce((s, t) => s + horasDe(t, p.id), 0);
      const aus = ausente(p.id, f);
      const chip = aus ? ['Ausente', 'gris'] : !trs.length ? ['Sin tareas', 'ro'] : h >= J ? [htxt(h), 've'] : [`${htxt(J - h)} libres`, 'am'];
      return el('div', { class: 'eq-persona' },
        el('div', { class: 'eq-p-cab' },
          el('span', { class: 'eq-ava', style: { background: tono(p.id) } }, iniciales(p.nombre)),
          el('div', { class: 'eq-p-nom' }, el('b', {}, p.nombre), el('small', {}, aus ? (aus.tipo === 'vacaciones' ? 'Vacaciones' : 'No viene') : p.categoria || '')),
          el('span', { class: `eq-chip ${chip[1]}` }, chip[0])),
        barra(trs, p.id));
    });
    return el('div', { class: 'eq-lista' }, filas.length ? filas : el('p', { class: 'md-vacio' }, 'No hay nadie en tu área.'));
  }
  function pintarPorObra() {
    const d = est.d; const f = d.fecha;
    const grupos = new Map();
    for (const t of deFecha(f)) {
      const k = t.proyecto_id || `ot${t.orden_id}`;
      if (!grupos.has(k)) grupos.set(k, { alias: t.alias || t.ot_titulo, proyecto: t.proyecto, entrega: t.entrega, dir: t.area_tipo === 'obra' ? t.direccion : null, trs: [] });
      grupos.get(k).trs.push(t);
    }
    const nom = Object.fromEntries(d.personas.map((p) => [p.id, p.nombre]));
    const cards = [...grupos.values()].map((g) => el('section', { class: 'sv-card' },
      el('div', { class: 'sv-cab' }, el('b', {}, g.alias || 'Sin proyecto'), g.entrega ? el('small', {}, `Entrega ${corto(g.entrega)}`) : null),
      g.dir ? el('small', {}, g.dir, ' · ', el('a', { href: `https://maps.google.com/?q=${encodeURIComponent(g.dir)}`, target: '_blank', rel: 'noopener' }, 'mapa')) : null,
      g.trs.map((t) => el('button', { type: 'button', class: 'eq-obra-t', onclick: () => (t.mio && !t.cierre ? hoja({ tramo: t }) : null) },
        el('span', { class: 'eq-raya', style: { background: t.color } }),
        el('span', { class: 'eq-obra-txt' }, el('b', {}, `${t.codigo || t.ot} ${t.tarea}`), el('small', {}, [htxt(t.duracion_h), ...t.maquinas, ...t.requisitos].join(' · '))),
        el('span', { class: 'eq-avas' }, t.personas.length ? t.personas.map((p) => el('span', { class: 'eq-ava sm', style: { background: tono(p.id) }, title: nom[p.id] || '' }, iniciales(nom[p.id]))) : el('span', { class: 'eq-chip am' }, 'Sin nadie'))))));
    return el('div', { class: 'eq-lista' }, cards.length ? cards : el('p', { class: 'md-vacio' }, 'Nada planificado este día.'));
  }
  function pintarSemana() {
    const d = est.d; const J = jornadaH();
    const dias = [0, 1, 2, 3, 4].map((i) => sumarDias(d.desde, i));
    const fest = new Set(d.festivos.map((x) => x.fecha));
    return el('div', { class: 'eq-semana' },
      el('div', { class: 'eq-sem-fila cab' }, el('span'), dias.map((f) => el('span', { class: f === d.hoy ? 'hoy' : '' }, corto(f)))),
      d.personas.map((p) => el('div', { class: 'eq-sem-fila' },
        el('b', {}, pila(p)),
        dias.map((f) => {
          const aus = ausente(p.id, f); const trs = dePersona(p.id, f); const h = trs.reduce((s, t) => s + horasDe(t, p.id), 0);
          const cls = fest.has(f) || aus ? 'aus' : !h ? 'libre' : h >= J ? 'lleno' : 'hueco';
          return el('button', { type: 'button', class: `eq-celda ${cls}`, onclick: () => { est.fecha = f; est.dias = 1; recargar(); } },
            el('small', {}, fest.has(f) ? 'Festivo' : aus ? (aus.tipo === 'vacaciones' ? 'Vacac.' : 'Ausente') : [...new Set(trs.map((t) => t.alias || t.ot))].join(' · ')),
            el('b', {}, h ? htxt(h) : '—'));
        }))),
      el('div', { class: 'eq-leyenda' }, ['lleno', 'hueco', 'libre', 'aus'].map((k) => el('span', {}, el('i', { class: `eq-celda ${k}` }), { lleno: 'Lleno', hueco: 'Con hueco', libre: 'Libre', aus: 'Ausente' }[k]))));
  }

  /* ---------- hoja: asignar y cambiar ---------- */
  function hoja({ tramo, pendiente }) {
    const d = est.d; const dlg = $('#eq-hoja');
    const t = tramo || pendiente;
    const caps = t.capacidades || [];
    const st = {
      personas: tramo ? tramo.personas.map((p) => p.id) : [],
      fecha: tramo ? tramo.fecha : (laborable(d.fecha) ? d.fecha : sigLab(d.fecha)),
      dur: tramo ? tramo.duracion_h : Math.min(pendiente.pendientes_h, jornadaH()),
    };
    const fechas = () => { const xs = [laborable(d.hoy) ? d.hoy : sigLab(d.hoy)]; while (xs.length < 5) xs.push(sigLab(xs.at(-1))); if (!xs.includes(st.fecha)) xs.push(st.fecha); return xs; };
    const cuerpo = el('div', { class: 'eq-hoja-cuerpo' });
    function pintar() {
      const gente = d.personas.map((p) => {
        const aus = ausente(p.id, st.fecha);
        const libre = jornadaH() - ocupado(p.id, st.fecha, tramo?.id);
        return { p, aus, libre, sabe: sabe(p, caps) };
      }).sort((a, b) => (!!a.aus - !!b.aus) || (b.sabe - a.sabe) || (b.libre - a.libre) || a.p.nombre.localeCompare(b.p.nombre));
      const antes = tramo ? { personas: tramo.personas.map((p) => p.id), fecha: tramo.fecha, dur: tramo.duracion_h } : null;
      const nom = Object.fromEntries(d.personas.map((p) => [p.id, p.nombre]));
      const cambios = [];
      if (antes) {
        const ps = (xs) => xs.map((i) => nom[i] || '?').join(', ') || 'nadie';
        if (ps(antes.personas) !== ps(st.personas)) cambios.push(`${ps(antes.personas)} → ${ps(st.personas)}`);
        if (antes.fecha !== st.fecha) cambios.push(`${corto(antes.fecha)} → ${corto(st.fecha)}`);
        if (antes.dur !== st.dur) cambios.push(`${htxt(antes.dur)} → ${htxt(st.dur)}`);
      }
      const tarde = t.entrega && st.fecha > t.entrega;
      poner(cuerpo, 
        el('div', { class: 'eq-h-tit' }, etiqueta(t), el('h3', {}, t.tarea), el('small', {}, [t.alias, t.ot ? `OT ${t.ot}` : null, tramo ? `${htxt(tramo.duracion_h)} · ${t.area}` : `${htxt(pendiente.pendientes_h)} por planificar · ${t.area}`].filter(Boolean).join(' · '))),
        (t.requisitos?.length || t.maquinas?.length || caps.length) ? el('div', { class: 'eq-h-chips' },
          caps.map((c) => el('span', { class: 'eq-chip gris' }, `Necesita: ${d.capacidades[c] || 'capacidad'}`)),
          [...new Set([...(t.maquinas || []), ...(t.requisitos || [])])].map((m) => el('span', { class: 'eq-chip gris' }, m)),
          t.entrega ? el('span', { class: 'eq-chip gris' }, `Entrega ${corto(t.entrega)}`) : null) : null,
        el('b', { class: 'eq-h-sub' }, 'Quién'),
        el('div', { class: 'eq-h-gente' }, gente.map(({ p, aus, libre, sabe: s }) => {
          const on = st.personas.includes(p.id);
          return el('button', { type: 'button', class: `eq-h-p${on ? ' on' : ''}${aus ? ' apagado' : ''}`, 'aria-pressed': String(on), onclick: () => { st.personas = on ? st.personas.filter((x) => x !== p.id) : [...st.personas, p.id]; pintar(); } },
            el('span', { class: 'eq-ava', style: { background: tono(p.id) } }, iniciales(p.nombre)),
            el('span', { class: 'eq-h-p-txt' }, el('b', {}, p.nombre), el('small', { class: aus ? '' : s ? 've' : 'am' },
              aus ? (aus.tipo === 'vacaciones' ? 'Vacaciones' : 'No viene') : `${caps.length ? (s ? 'Sabe hacerlo · ' : 'No lo tiene marcado · ') : ''}${libre > 0 ? `${htxt(libre)} libres` : 'Día lleno'}`)),
            el('span', { class: 'eq-check', 'aria-hidden': 'true' }, on ? '✓' : ''));
        })),
        el('b', { class: 'eq-h-sub' }, 'Cuándo'),
        el('div', { class: 'eq-h-chips' }, fechas().map((f) => el('button', { type: 'button', class: `eq-dia${f === st.fecha ? ' on' : ''}`, onclick: () => { st.fecha = f; pintar(); } }, f === d.hoy ? 'Hoy' : corto(f))),
          el('label', { class: 'eq-dia otro' }, 'Otro día ', el('input', { type: 'date', value: st.fecha, onchange: (ev) => { if (ev.target.value) { st.fecha = ev.target.value; pintar(); } } }))),
        el('div', { class: 'eq-h-dos' },
          el('div', {}, el('b', { class: 'eq-h-sub' }, 'Duración'),
            el('div', { class: 'eq-paso' }, el('button', { type: 'button', 'aria-label': 'Menos', onclick: () => { st.dur = Math.max(0.25, st.dur - 0.25); pintar(); } }, '−'), el('b', {}, htxt(st.dur)), el('button', { type: 'button', 'aria-label': 'Más', onclick: () => { st.dur = Math.min(16, st.dur + 0.25); pintar(); } }, '+'))),
          tramo && tramo.personas.length ? el('div', {}, el('b', { class: 'eq-h-sub' }, 'Orden en el día'),
            el('div', { class: 'eq-paso' }, el('button', { type: 'button', 'aria-label': 'Antes', onclick: () => ordenar('antes') }, '↑'), el('small', {}, hhmm(tramo.hora_inicio)), el('button', { type: 'button', 'aria-label': 'Después', onclick: () => ordenar('despues') }, '↓'))) : null),
        tarde ? el('p', { class: 'eq-aviso ro' }, `⚠ Queda después de la entrega de la OT (${corto(t.entrega)}).`) : null,
        !d.todas && (cambios.length || !tramo) ? el('p', { class: 'eq-aviso' }, tramo ? `Cambias lo planificado: ${cambios.join(' · ')}. Le llegará un aviso a Operaciones.` : 'Operaciones recibirá un aviso con lo que planificas.') : null,
        el('div', { class: 'eq-h-acc' },
          el('button', { type: 'button', class: 'ghost', onclick: () => dlg.close() }, 'Cancelar'),
          el('button', { type: 'button', class: 'primario', disabled: !st.personas.length || (tramo && !cambios.length), onclick: guardar },
            !st.personas.length ? 'Elige quién' : tramo ? (d.todas ? 'Guardar' : 'Guardar y avisar') : `Asignar · ${st.fecha === d.hoy ? 'hoy' : corto(st.fecha)}`)));
    }
    async function ordenar(m) {
      try { await api('PATCH', `/api/equipo/tramos/${tramo.id}`, { mover: m }); toast(m === 'antes' ? '↑ Lo hace antes' : '↓ Lo hace después'); dlg.close(); recargarTodo(); }
      catch (e) { toast(e.message, true); }
    }
    async function guardar(ev) {
      ev.target.disabled = true;
      try {
        if (tramo) await api('PATCH', `/api/equipo/tramos/${tramo.id}`, { personas: st.personas, fecha: st.fecha, duracion_h: st.dur });
        else await api('POST', '/api/equipo/planificar', { tarea_id: pendiente.tarea_id, personas: st.personas, fecha: st.fecha, duracion_h: st.dur });
        toast(d.todas ? '✔ Guardado' : '✔ Guardado · Operaciones avisada');
        // avisar a la persona por WhatsApp: lo pulsa el encargado
        const nuevos = st.personas.filter((x) => !(tramo?.personas || []).some((p) => p.id === x));
        const quien = d.personas.find((p) => p.id === (nuevos[0] ?? st.personas[0]));
        const msg = `Hola ${quien?.nombre.split(' ')[0] || ''}: ${st.fecha === d.hoy ? 'hoy' : largo(st.fecha).toLowerCase()} tienes *${t.tarea}*${t.alias ? ` (${t.alias})` : ''}, ${htxt(st.dur)}.`;
        poner(cuerpo, el('div', { class: 'eq-hecho' }, el('b', {}, '✔ Hecho'), el('small', {}, d.todas ? '' : 'Operaciones ya tiene el aviso.'),
          quien ? el('a', { class: 'eq-wa', href: `https://wa.me/${tel(quien.telefono)}?text=${encodeURIComponent(msg)}`, target: '_blank', rel: 'noopener' }, `💬 Avisar a ${pila(quien)} por WhatsApp`) : null,
          el('button', { type: 'button', class: 'ghost', onclick: () => dlg.close() }, 'Cerrar')));
        recargarTodo();
      } catch (e) { toast(e.message, true); ev.target.disabled = false; }
    }
    poner(dlg, el('div', { class: 'md-menu-asa', 'aria-hidden': 'true' }), cuerpo);
    pintar();
    if (!dlg.open) dlg.showModal();
  }
  function recargarTodo() { recargar(); resumen().then(() => window.midiaNav?.pintarHoy()).catch(() => {}); }

  /* ---------- 💬 Copiar para WhatsApp ---------- */
  async function cargarWhats() {
    est.fecha = est.fecha || new Date().toLocaleDateString('sv-SE');
    if (!est.d) est.d = await api('GET', `/api/equipo?fecha=${est.fecha}&dias=1`);
    await pintarWhats();
  }
  async function pintarWhats() {
    const caja = $('#v-whatsapp'); const d = est.d; const w = est.wa;
    const obras = new Map(); for (const t of d.tramos) if (t.proyecto_id && !obras.has(t.proyecto_id)) obras.set(t.proyecto_id, t.alias || t.proyecto);
    const destinos = [['equipo', d.todas ? 'Todo el equipo' : 'Todo el área'], ...d.personas.map((p) => [`persona:${p.id}`, pila(p)]), ...[...obras].map(([id, n]) => [`obra:${id}`, n])];
    if (!destinos.some(([k]) => k === w.destino)) w.destino = 'equipo';
    const burbuja = el('div', { class: 'eq-burbuja' }, 'Preparando…');
    const opc = (k, txt) => el('label', { class: 'eq-opc' }, el('input', { type: 'checkbox', checked: w.opciones.has(k), onchange: (ev) => { if (ev.target.checked) w.opciones.add(k); else w.opciones.delete(k); pintarWhats(); } }), ` ${txt}`);
    const persona = w.destino.startsWith('persona:') ? d.personas.find((p) => `persona:${p.id}` === w.destino) : null;
    let texto = '';
    const btnCopiar = el('button', { type: 'button', class: 'eq-btn', onclick: async () => {
      try { await navigator.clipboard.writeText(texto); } catch { const ta = el('textarea', { value: texto }); document.body.append(ta); ta.select(); document.execCommand('copy'); ta.remove(); }
      btnCopiar.textContent = 'Copiado ✓'; setTimeout(() => { btnCopiar.textContent = 'Copiar'; }, 2500);
    } }, 'Copiar');
    const abrir = el('a', { class: 'eq-btn verde', target: '_blank', rel: 'noopener', href: '#' }, persona ? `Abrir chat de ${pila(persona)}` : 'Abrir WhatsApp');
    poner(caja, 
      el('div', { class: 'eq-seg eq-seg-ancho', role: 'tablist' }, [['hoy', 'Hoy'], ['manana', 'Mañana'], ['semana', 'Semana']].map(([k, t]) => seg(t, w.periodo === k, () => { w.periodo = k; pintarWhats(); }))),
      el('div', { class: 'eq-destinos' }, destinos.map(([k, t]) => el('button', { type: 'button', class: `eq-dest${k === w.destino ? ' on' : ''}`, onclick: () => { w.destino = k; pintarWhats(); } }, t))),
      el('div', { class: 'eq-chat' }, burbuja),
      el('div', { class: 'eq-opcs' }, opc('horas', 'Horas'), opc('dir', 'Dirección y mapa'), opc('recursos', 'Recursos y herramientas')),
      el('div', { class: 'eq-h-acc' }, btnCopiar, abrir),
      el('p', { class: 'ayuda' }, 'Se copia el texto: lo pegas tú en el grupo o en el chat. Planéalo no envía nada solo.'));
    try {
      const r = await api('GET', `/api/equipo/texto?fecha=${est.fecha}&periodo=${w.periodo}&destino=${encodeURIComponent(w.destino)}&opciones=${[...w.opciones].join(',')}`);
      texto = r.texto;
      burbuja.textContent = texto;
      abrir.href = `https://wa.me/${persona ? tel(persona.telefono) : ''}?text=${encodeURIComponent(texto)}`;
    } catch (e) { burbuja.textContent = e.message; }
  }

  /* ---------- 🔁 Cambios de los encargados (Operaciones) ---------- */
  async function cargarCambios() {
    const caja = $('#v-equipo-cambios');
    const r = await api('GET', '/api/equipo/cambios');
    est.cambios = r.cambios;
    const t = (x) => new Date(x).toLocaleString('es-ES', { weekday: 'short', hour: '2-digit', minute: '2-digit' });
    poner(caja, 
      est.cambios.length ? el('button', { type: 'button', class: 'ghost eq-todo', onclick: async () => { await api('POST', '/api/equipo/cambios/visto-todo').catch((e) => toast(e.message, true)); cargarCambios(); resumen().then(() => window.midiaNav?.pintarHoy()); } }, '✔ Marcar todo como visto') : null,
      est.cambios.length ? est.cambios.map((c) => {
        const btnD = el('button', { type: 'button', class: 'ghost' }, '↶ Deshacer');
        btnD.onclick = async () => {
          if (!btnD.dataset.ok) { btnD.dataset.ok = '1'; btnD.textContent = '¿Seguro? Toca otra vez'; return; }
          try { await api('POST', `/api/equipo/cambios/${c.id}/deshacer`); toast('↶ Deshecho · el encargado recibe el aviso'); cargarCambios(); resumen().then(() => window.midiaNav?.pintarHoy()); }
          catch (e) { toast(e.message, true); }
        };
        return el('div', { class: 'sv-card am' },
          el('div', { class: 'sv-cab' }, el('b', {}, c.quien || 'Encargado'), el('small', {}, t(c.creado))),
          el('div', {}, `${c.codigo || ''} ${c.tarea || ''}`, c.alias ? el('small', {}, c.alias) : null),
          el('small', { class: 'eq-cambio-txt' }, c.accion === 'planificar' ? `Planifica: ${c.texto}` : c.texto),
          el('div', { class: 'eq-h-acc' },
            el('button', { type: 'button', class: 'ghost', onclick: async () => { await api('POST', `/api/equipo/cambios/${c.id}/visto`).catch((e) => toast(e.message, true)); cargarCambios(); resumen().then(() => window.midiaNav?.pintarHoy()); } }, '✔ Visto'),
            c.existe || c.accion !== 'planificar' ? btnD : null));
      }) : el('div', { class: 'md-todo-ok' }, el('b', {}, '✔ Nada nuevo'), el('small', {}, 'Los encargados no han cambiado nada que no hayas visto.')));
  }

  function cargar(vista) {
    if (vista === 'equipo') return cargarEquipo();
    if (vista === 'whatsapp') return cargarWhats();
    if (vista === 'equipo-cambios') return cargarCambios();
    return null;
  }
  // desde una OT: asignar una tarea que no tiene día (abre la hoja con los datos del equipo de hoy)
  async function asignarTarea(tareaId) {
    est.fecha = est.fecha || new Date().toLocaleDateString('sv-SE');
    est.d = await api('GET', `/api/equipo?fecha=${est.fecha}&dias=1`);
    const p = est.d.pendientes.find((x) => x.tarea_id === tareaId);
    if (!p) throw new Error('Esa tarea no aparece por asignar en tu área');
    return new Promise((ok) => { const dlg = $('#eq-hoja'); dlg.addEventListener('close', () => ok(), { once: true }); hoja({ pendiente: p }); });
  }
  function iniciar(ctx) { est.ctx = ctx || {}; return resumen(); }

  window.midiaEquipo = { iniciar, resumen, ultimo, cargar, asignarTarea };
})();
