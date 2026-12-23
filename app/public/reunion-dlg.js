/* Planéalo · 📅 La ficha de una cita o reunión: convocar, cambiar, autorizar. La usan la Agenda y el cuadrante.
   s360Reunion.abrir({ id | dia, hora, preset: { tipo, id, txt }, personas: ['u5', 'r12'], alCambiar, ir })
   Una cita con hora que no es privada ocupa a quien va: antes de convocar enseña cuántas horas son y qué trabajo corta.
   Backend: src/citas.js y src/reuniones.js. */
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
  const aviso = (t) => window.s360.aviso(t);
  const hoy = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
  const hhmm = (x) => `${String(Math.floor(x + 1e-6)).padStart(2, '0')}:${String(Math.round(((x + 1e-6) % 1) * 60)).padStart(2, '0')}`;
  const aNum = (t) => { const [a, b] = String(t || '').split(':').map(Number); return a + (b || 0) / 60; };
  const horasTxt = (h) => `${String(+h.toFixed(2)).replace('.', ',')} h`;
  const pl = (n, a, b) => `${n} ${n === 1 ? a : b}`;
  const movil = () => window.matchMedia('(max-width: 760px)').matches;
  const FASE = { lead: '🌱 Lead', presupuesto: '📄 Presupuesto', proyecto: '🏗 Proyecto' };
  const ESTADO = { prevista: 'Prevista', hecha: '✓ Hecha', no_hecha: '✕ No se hizo', cancelada: 'Anulada' };

  async function abrir({ id = null, dia = null, hora = null, preset = null, personas = null, alCambiar = () => {}, ir = (u) => { location.href = u; } } = {}) {
    let c = null; let op;
    try { [op, c] = await Promise.all([api('GET', '/api/reuniones/opciones'), id ? api('GET', `/api/citas/${id}`) : null]); } catch (e) { aviso(e.message); return; }
    const nueva = !c; const ed = nueva || c.editable;
    const porK = new Map(op.personas.map((p) => [p.k, p]));
    const dlg = el('dialog', { class: 'dlg-agd', 'aria-labelledby': 'agd-dlg-tit' });
    const campo = (txt, ...h) => el('label', { class: 'agd-campo' }, el('span', {}, txt), ...h);

    /* ---------- qué y cuándo ---------- */
    let tipo = c?.tipo || (preset?.tipo === 'expediente' ? 'cliente' : 'reunion');
    const cajaTipo = el('div', { class: 'reu-tipos', role: 'group', 'aria-label': 'Tipo' });
    const pintarTipo = () => cajaTipo.replaceChildren(...Object.entries(op.tipos).map(([k, [ico, txt]]) => el('button', { type: 'button', class: 'agd-chip', disabled: !ed, 'aria-pressed': String(k === tipo),
      onclick: () => { tipo = k; pintarTipo(); cambio(); } }, `${ico} ${txt}`)));
    const titulo = el('input', { maxlength: 200, value: c?.titulo || '', placeholder: 'De qué va: arranque de obra, revisar el presupuesto…', 'aria-label': 'Asunto', disabled: !ed });
    const fd = el('input', { type: 'date', value: String(c?.fecha || dia || hoy()).slice(0, 10), 'aria-label': 'Día', disabled: !ed });
    const fh = el('input', { type: 'date', value: c?.fecha_hasta ? String(c.fecha_hasta).slice(0, 10) : '', 'aria-label': 'Hasta el día', disabled: !ed });
    const todo = el('input', { type: 'checkbox', checked: c ? c.hora_desde == null : false, disabled: !ed });
    const ini = hora ?? (c?.hora_desde != null ? Number(c.hora_desde) : 9);
    const hd = el('input', { type: 'time', step: 900, value: hhmm(ini), 'aria-label': 'Desde', disabled: !ed });
    const hh = el('input', { type: 'time', step: 900, value: hhmm(c?.hora_hasta != null ? Math.min(23.75, Number(c.hora_hasta)) : Math.min(23.75, ini + 1)), 'aria-label': 'Hasta', disabled: !ed });
    // al mover el inicio, el final se mueve con él (misma duración)
    let dur = aNum(hh.value) - aNum(hd.value);
    hd.addEventListener('change', () => { hh.value = hhmm(Math.min(23.75, aNum(hd.value) + Math.max(0.25, dur))); });
    hh.addEventListener('change', () => { dur = aNum(hh.value) - aNum(hd.value); });
    const filaHoras = el('div', { class: 'agd-dlg-fila agd-horas' }, el('label', {}, el('span', {}, 'De'), hd), el('label', {}, el('span', {}, 'a'), hh));
    const filaHasta = el('label', { class: 'agd-campo' }, el('span', {}, 'Hasta el día (si dura varios)'), fh);

    /* ---------- quién ---------- */
    const van = new Map();
    const pon = (k, nombre) => van.set(k, porK.get(k) || { k, nombre, ...(k[0] === 'u' ? { id: Number(k.slice(1)) } : { recurso_id: Number(k.slice(1)) }) });
    if (c) { for (const p of c.personas || []) pon(`u${p.id}`, p.nombre); for (const p of c.recursos || []) pon(`r${p.id}`, p.nombre); } else for (const k of personas || [`u${op.yo}`]) if (porK.has(k)) pon(k);
    const chipsQuien = el('div', { class: 'agd-quien' });
    const buscaQuien = el('input', { type: 'search', placeholder: '＋ Añadir persona', 'aria-label': 'Añadir persona', disabled: !ed });
    const resQuien = el('div', { class: 'agd-res' });
    const nombre = (p) => `${p.nombre}${p.id === op.yo ? ' (yo)' : ''}`;
    const sinCuenta = el('p', { class: 'ayuda', hidden: true });
    const pintarQuien = () => {
      chipsQuien.replaceChildren(...[...van.values()].map((p) => el('span', { class: 'agd-chip sel' }, nombre(p),
        ed && van.size > 1 ? el('button', { type: 'button', class: 'agd-x', 'aria-label': `Quitar a ${p.nombre}`, onclick: () => { van.delete(p.k); pintarQuien(); cambio(); } }, '✕') : null)));
      const s = [...van.values()].filter((p) => p.recurso_id); sinCuenta.hidden = !s.length;
      sinCuenta.textContent = `${s.map((p) => p.nombre).join(', ')}: sin cuenta en Planéalo, no ${s.length > 1 ? 'les' : 'le'} llega el aviso. Díselo tú.`;
    };
    const buscarQuien = () => {
      const q = buscaQuien.value.trim().toLowerCase();
      const l = op.personas.filter((p) => !van.has(p.k) && (!q || `${p.nombre} ${p.detalle || ''}`.toLowerCase().includes(q))).slice(0, 8);
      resQuien.replaceChildren(...(document.activeElement === buscaQuien || q ? l.map((p) => el('button', { type: 'button', class: 'agd-resit', onmousedown: (ev) => ev.preventDefault(),
        onclick: () => { pon(p.k); buscaQuien.value = ''; pintarQuien(); buscarQuien(); cambio(); } }, el('b', {}, nombre(p)), p.detalle ? el('small', { class: 'ayuda' }, ` · ${p.detalle}`) : null)) : []));
    };
    buscaQuien.addEventListener('input', buscarQuien);
    buscaQuien.addEventListener('focus', buscarQuien);
    buscaQuien.addEventListener('blur', () => setTimeout(() => { if (!buscaQuien.value) resQuien.replaceChildren(); }, 150));
    const externos = el('input', { maxlength: 1000, value: c?.externos || '', placeholder: 'Cliente, arquitecto, proveedor… (no les llega nada)', 'aria-label': 'De fuera', disabled: !ed });

    /* ---------- de qué es ---------- */
    let elegido = preset || (c?.expediente_id ? { tipo: 'expediente', id: c.expediente_id, txt: `📁 ${c.exp_codigo}${c.exp_alias ? ` · ${c.exp_alias}` : ''}` }
      : c?.centro_id ? { tipo: 'centro', id: c.centro_id, txt: c.de_que } : c?.cliente_id ? { tipo: 'cliente', id: c.cliente_id, txt: `🤝 ${c.cliente}`, nombre: c.cliente } : c?.cliente_nombre ? { tipo: 'nuevo', txt: `🤝 ${c.cliente_nombre} (nuevo)`, nombre: c.cliente_nombre } : null);
    const busca = el('input', { type: 'search', placeholder: 'Código, alias, cliente u obra', 'aria-label': '¿De qué es?', disabled: !ed });
    const res = el('div', { class: 'agd-res' });
    const chip = el('div', { class: 'agd-dequeel' });
    const ot = el('select', { 'aria-label': 'OT', disabled: !ed });
    const filaOt = el('div', { hidden: true }, ot);
    const destino = el('p', { class: 'ayuda reu-destino' });
    const cargarOts = async () => {
      filaOt.hidden = true; ot.replaceChildren();
      if (elegido?.tipo !== 'expediente') return;
      const l = await api('GET', `/api/reuniones/ots?expediente=${elegido.id}`).catch(() => []);
      if (!l.length) return;
      ot.replaceChildren(el('option', { value: '' }, 'Todo el proyecto (sin una OT concreta)'), ...l.map((o) => el('option', { value: o.id, selected: o.id === c?.orden_id }, `OT ${o.codigo} · ${o.titulo}`)));
      filaOt.hidden = false;
    };
    const pintarChip = () => {
      chip.replaceChildren(...(elegido ? [el('span', { class: 'agd-chip sel agd-chip-exp' }, el('span', { class: 'agd-chip-txt' }, elegido.txt),
        ed ? el('button', { type: 'button', class: 'agd-x', 'aria-label': 'Quitar', onclick: () => { elegido = null; pintarChip(); } }, '✕') : null)] : []));
      busca.hidden = !!elegido || !ed; cargarOts(); pintarDestino();
    };
    const pintarDestino = () => {
      destino.hidden = todo.checked || privada.checked;
      destino.textContent = `Sus horas irán a: ${elegido?.tipo === 'expediente' ? (elegido.fase === 'proyecto' ? 'el proyecto' : elegido.fase ? 'preventa de ese expediente' : 'el proyecto o, si aún no lo hay, preventa')
        : elegido?.tipo === 'centro' ? 'ese centro de coste' : elegido || tipo === 'cliente' ? 'preventa' : tipo === 'formacion' ? 'Formación' : 'Organización interna'}.`;
    };
    const elegir = (x) => { elegido = x; busca.value = ''; res.replaceChildren(); pintarChip(); };
    let tmr = null;
    busca.oninput = () => {
      clearTimeout(tmr);
      tmr = setTimeout(async () => {
        const q = busca.value.trim();
        if (q.length < 2) { res.replaceChildren(); return; }
        const l = await api('GET', `/api/agenda/de-que?clientes=1&q=${encodeURIComponent(q)}`).catch(() => []);
        if (busca.value.trim() !== q) return;
        res.replaceChildren(...l.map((x) => {
          const txt = x.tipo === 'centro' ? `🧮 ${x.codigo} · ${x.titulo}` : x.tipo === 'cliente' ? `🤝 ${x.titulo}` : `📁 ${x.codigo}${x.alias ? ` · ${x.alias}` : ''}`;
          return el('button', { type: 'button', class: 'agd-resit', onclick: () => elegir({ tipo: x.tipo, id: x.id, txt, fase: x.fase, nombre: x.titulo }) },
            el('b', {}, txt), el('small', { class: 'ayuda' }, ` ${x.tipo === 'centro' ? 'Centro de coste' : x.tipo === 'cliente' ? 'Cliente, sin expediente todavía' : FASE[x.fase] || ''}${x.titulo && x.tipo === 'expediente' ? ` · ${x.titulo}` : ''}${x.cliente ? ` · ${x.cliente}` : ''}`));
        }), el('button', { type: 'button', class: 'agd-resit', onclick: () => { if (tipo === 'reunion' || tipo === 'otra') { tipo = 'cliente'; pintarTipo(); } elegir({ tipo: 'nuevo', txt: `🤝 ${q} (nuevo)`, nombre: q }); } },
          el('b', {}, `＋ «${q}» es un cliente nuevo`), el('small', { class: 'ayuda' }, ' · el lead se puede crear después')));
      }, 250);
    };

    /* ---------- dónde ---------- */
    const sala = el('select', { 'aria-label': 'Sala', disabled: !ed }, el('option', { value: '' }, 'Ninguno: es fuera o da igual'), op.salas.map((s) => el('option', { value: s.id, selected: s.id === c?.sala_id }, s.nombre)));
    const lugar = el('input', { maxlength: 300, value: c?.lugar || '', placeholder: 'Obra, oficina, dirección…', 'aria-label': 'Lugar', disabled: !ed });
    const enlace = el('input', { type: 'url', maxlength: 500, value: c?.enlace || '', placeholder: 'https:// (Meet, Teams…)', 'aria-label': 'Videollamada', disabled: !ed });
    const viaje = (v, etq) => { const l = [0, 15, 30, 45, 60, 90, 120, 180, 240]; if (!l.includes(v)) l.push(v); return el('select', { 'aria-label': etq, disabled: !ed }, l.sort((a, b) => a - b).map((m) => el('option', { value: m, selected: m === v }, m ? (m < 60 ? `${m} min` : horasTxt(m / 60)) : 'Sin viaje'))); };
    const ida = viaje(c?.viaje_ida || 0, 'Viaje de ida'); const vuelta = viaje(c?.viaje_vuelta || 0, 'Viaje de vuelta');
    ida.addEventListener('change', () => { if (vuelta.value === '0') vuelta.value = ida.value; });
    const filaViaje = el('div', { class: 'agd-dlg-fila agd-horas' }, el('label', {}, el('span', {}, 'Viaje de ida'), ida), el('label', {}, el('span', {}, 'Viaje de vuelta'), vuelta));
    const notas = el('textarea', { rows: 3, maxlength: 4000, placeholder: 'Orden del día o lo que haya que saber', 'aria-label': 'Orden del día y notas', disabled: !ed }); notas.value = c?.notas || '';
    const privada = el('input', { type: 'checkbox', checked: !!c?.privada, disabled: !ed });

    /* ---------- lo que cuesta y a quién corta ---------- */
    const caja = el('div', { class: 'reu-impacto', role: 'status', hidden: true });
    const botonOk = el('button', { type: 'button', class: 'primario', onclick: () => guardar() });
    const botonOk2 = el('button', { type: 'button', class: 'primario agd-guardar-arriba', onclick: () => guardar() }, 'Guardar');
    let imp = null; let vez = 0;
    const cuando = () => JSON.stringify([fd.value, hd.value, hh.value, todo.checked, privada.checked, ida.value, vuelta.value, [...van.keys()].sort()]);
    const original = () => (nueva ? null : cuandoDe);
    let cuandoDe = null;
    const ver = () => { filaHoras.hidden = todo.checked; filaHasta.hidden = !todo.checked; filaViaje.hidden = todo.checked || privada.checked; };
    const textoBoton = () => {
      const corta = imp?.corta.length && !privada.checked && !todo.checked && original() !== cuando();
      botonOk.textContent = corta ? (imp.autoriza ? 'Convocar y cortar' : 'Pedir autorización') : nueva ? 'Convocar' : 'Guardar';
    };
    async function impacto() {
      const n = ++vez;
      if (!ed || todo.checked || privada.checked || !(aNum(hh.value) > aNum(hd.value)) || !fd.value) { imp = null; caja.hidden = true; textoBoton(); return; }
      let r; try { r = await api('POST', '/api/reuniones/impacto', { ...quien(), fecha: fd.value, hora_desde: aNum(hd.value), hora_hasta: aNum(hh.value), viaje_ida: Number(ida.value), viaje_vuelta: Number(vuelta.value), cita_id: c?.id }); } catch { r = null; }
      if (n !== vez) return;
      imp = r; if (!r) { caja.hidden = true; textoBoton(); return; }
      const tareas = new Map(); for (const x of r.corta) { const k = `${x.ot} ${x.tarea}`; if (!tareas.has(k)) tareas.set(k, []); tareas.get(k).push(`${x.persona} ${hhmm(x.desde)}–${hhmm(x.hasta)}`); }
      caja.className = `reu-impacto${r.corta.length ? ' corta' : ''}`;
      caja.replaceChildren(el('b', {}, `${pl(r.personas, 'persona', 'personas')} · ${horasTxt(r.horas)} de trabajo${r.corta.length ? ` · corta ${pl(tareas.size, 'tarea', 'tareas')}` : ' · no corta ninguna tarea'}`),
        tareas.size ? el('ul', {}, [...tareas].map(([t, l]) => el('li', {}, el('span', {}, `OT ${t}`), el('small', {}, ` ${l.join(', ')}`)))) : null,
        tareas.size ? el('small', {}, r.autoriza ? 'La tarea se parte y conserva su hora de fin; lo que no cabe vuelve a «Por planificar». Si anulas la cita, vuelve a como estaba.' : 'Tiene que autorizarlo Operaciones. Hasta entonces el cuadrante no cambia.') : null,
        r.ausentes.length ? el('p', { class: 'reu-ojo' }, `⚠ No están ese día o a esa hora: ${r.ausentes.join(', ')}`) : null,
        r.ocupados.length ? el('p', { class: 'reu-ojo' }, `⚠ Ya tienen otra cita: ${r.ocupados.join(', ')}`) : null,
        r.cerrado ? el('p', { class: 'reu-ojo' }, '⚠ El parte de ese día está cerrado: queda en la agenda, pero no corta trabajo ni apunta horas.') : null);
      caja.hidden = false; textoBoton();
    }
    let ti = null;
    function cambio() { ver(); pintarDestino(); clearTimeout(ti); ti = setTimeout(impacto, 200); }
    for (const x of [fd, hd, hh, todo, privada, ida, vuelta]) x.addEventListener('change', cambio);

    const quien = () => ({ personas: [...van.values()].filter((p) => p.id).map((p) => p.id), recursos: [...van.values()].filter((p) => p.recurso_id).map((p) => p.recurso_id) });
    const cuerpo = () => ({
      titulo: titulo.value, tipo, fecha: fd.value, fecha_hasta: todo.checked ? fh.value || null : null, todo_dia: todo.checked,
      hora_desde: todo.checked ? null : aNum(hd.value), hora_hasta: todo.checked ? null : aNum(hh.value), ...quien(), externos: externos.value,
      expediente_id: elegido?.tipo === 'expediente' ? elegido.id : null, orden_id: elegido?.tipo === 'expediente' && ot.value ? Number(ot.value) : null, centro_id: elegido?.tipo === 'centro' ? elegido.id : null,
      cliente_id: elegido?.tipo === 'cliente' ? elegido.id : null, cliente_nombre: elegido?.tipo === 'nuevo' ? elegido.nombre : null,
      sala_id: Number(sala.value) || null, lugar: lugar.value, enlace: enlace.value, viaje_ida: todo.checked ? 0 : Number(ida.value), viaje_vuelta: todo.checked ? 0 : Number(vuelta.value), notas: notas.value, privada: privada.checked,
      corte: !!(imp?.corta.length && imp.autoriza),
    });
    const hecho = (msg, r) => { dlg.close(); aviso([msg, r?.aviso].filter(Boolean).join(' · ')); alCambiar(); };
    async function guardar() {
      if (!titulo.value.trim()) { titulo.focus(); aviso('Escribe de qué va'); return; }
      if (!todo.checked && !(aNum(hh.value) > aNum(hd.value))) { hh.focus(); aviso('La hora de fin tiene que ser posterior a la de inicio'); return; }
      clearTimeout(ti); await impacto();   // lo que se guarda es lo que se ha visto
      botonOk.disabled = botonOk2.disabled = true;
      try {
        const r = nueva ? await api('POST', '/api/citas', cuerpo()) : await api('PUT', `/api/citas/${c.id}`, cuerpo());
        hecho(r.corte === 'pendiente' ? '⏳ Guardada: espera la autorización de Operaciones' : nueva ? `📅 ${r.codigo || 'Cita'} convocada` : 'Guardado', r);
      } catch (e) { aviso(e.message); } finally { botonOk.disabled = botonOk2.disabled = false; }
    }
    const mandar = async (fn, msg) => { try { hecho(msg, await fn()); } catch (e) { aviso(e.message); } };
    const estado = (e) => mandar(() => api('PUT', `/api/citas/${c.id}`, { estado: e, corte: e === 'prevista' && !!op.autoriza }), ESTADO[e]);
    const crearLead = () => mandar(async () => {
      const l = await api('POST', '/api/p2/leads', { nombre: elegido.nombre, titulo: titulo.value.trim() || null, origen: 'visita', texto: notas.value.trim() || null, obra: lugar.value.trim() || null });
      return api('PUT', `/api/citas/${c.id}`, { p2_id: l.id });
    }, '🌱 Lead creado: la cita y sus horas ya son de ese expediente');
    const pideOk = !nueva && c.corte === 'pendiente' && c.autoriza;

    dlg.append(
      el('header', { class: 'agd-dlg-cab' },
        el('button', { type: 'button', class: 'agd-cerrar', 'aria-label': 'Cerrar', onclick: () => dlg.close() }, '✕'),
        el('h2', { id: 'agd-dlg-tit' }, nueva ? 'Convocar una reunión o cita' : `${c.codigo ? `${c.codigo} · ` : ''}${ed ? 'Cita' : 'Cita (solo ver)'}`),
        ed ? botonOk2 : el('span')),
      el('div', { class: 'agd-dlg-cuerpo' },
        !nueva && c.corte === 'pendiente' ? el('div', { class: 'reu-pend' }, el('b', {}, '⏳ Espera autorización'), el('p', {}, pideOk ? 'Corta trabajo planificado (abajo ves cuál). Mientras no lo autorices, el cuadrante no cambia.' : 'Corta trabajo planificado: lo autoriza Operaciones. Mientras tanto el cuadrante no cambia.'),
          pideOk ? el('div', { class: 'reu-pend-bot' }, el('button', { type: 'button', class: 'primario', onclick: () => mandar(() => api('POST', `/api/citas/${c.id}/autorizar`, { ok: true }), '✔ Autorizada: el cuadrante ya está partido') }, '✔ Autorizar'),
            el('button', { type: 'button', class: 'ghost', onclick: () => mandar(() => api('POST', `/api/citas/${c.id}/autorizar`, { ok: false }), 'No autorizada: se avisa a quien la convocó') }, 'No autorizar')) : null) : null,
        !nueva && c.corte === 'rechazado' ? el('div', { class: 'reu-pend' }, el('b', {}, `✕ No autorizada${c.corte_por_nombre ? ` por ${c.corte_por_nombre}` : ''}`), el('p', {}, 'No ocupa a nadie. Cambia la hora o la gente para volver a pedirla.')) : null,
        !nueva && ed ? el('div', { class: 'agd-estado', role: 'group', 'aria-label': 'Cómo fue' },
          ['prevista', 'hecha', 'no_hecha'].map((k) => el('button', { type: 'button', 'aria-pressed': String((c.estado || 'prevista') === k), onclick: () => { if (k !== (c.estado || 'prevista')) estado(k); } }, ESTADO[k]))) : null,
        !nueva && !ed && c.estado !== 'prevista' ? el('p', { class: 'ayuda' }, ESTADO[c.estado]) : null,
        cajaTipo, campo('Asunto', titulo),
        el('div', { class: 'agd-tarjeta' },
          el('div', { class: 'agd-dlg-fila' }, campo('Día', fd), el('label', { class: 'agd-check' }, todo, ' Todo el día')), filaHoras, filaHasta, filaViaje),
        el('div', { class: 'agd-campo' }, el('span', {}, 'Quién va'), chipsQuien, ed ? buscaQuien : null, resQuien, sinCuenta), caja,
        ed || c?.externos ? campo('De fuera', externos) : null,
        el('div', { class: 'agd-campo' }, el('span', {}, '¿De qué es?'), chip, busca, res, filaOt, destino,
          !nueva && ed && op.lead && ['cliente', 'nuevo'].includes(elegido?.tipo) ? el('button', { type: 'button', class: 'ghost', onclick: crearLead }, '🌱 Crear el lead') : null,
          c?.url ? el('a', { class: 'agd-abrir', href: c.url, onclick: (ev) => { ev.preventDefault(); dlg.close(); ir(c.url); } }, 'Abrir el expediente ›') : null),
        op.salas.length ? campo('Sala o puesto (queda reservado)', sala) : null, campo('Lugar', lugar),
        campo('Videollamada', enlace), c?.enlace && /^https?:/i.test(c.enlace) ? el('a', { class: 'agd-abrir reu-entrar', href: c.enlace, target: '_blank', rel: 'noopener' }, '🎥 Entrar en la videollamada ›') : null,
        campo('Orden del día y notas', notas),
        el('label', { class: 'agd-check agd-priv' }, privada, el('span', {}, 'Privada', el('small', { class: 'ayuda' }, ' · los demás solo ven «Ocupado» y no corta trabajo ni apunta horas'))),
        c?.creado_por_nombre ? el('p', { class: 'ayuda agd-quien-puso' }, `La convocó ${c.creado_por_nombre}${c.corte === 'aplicado' && c.corte_por_nombre ? ` · corte autorizado por ${c.corte_por_nombre}` : ''}${c.imputada_en ? ' · sus horas ya están en el parte' : ''}`) : null,
        !nueva && ed ? el('button', { type: 'button', class: 'agd-borrar', onclick: () => { if (confirm('¿Borrar la cita? Se avisa a quien iba y las tareas que cortó vuelven a como estaban.')) mandar(() => api('DELETE', `/api/citas/${c.id}`), 'Cita borrada'); } }, '🗑 Borrar la cita') : null),
      el('footer', { class: 'agd-dlg-pie' },
        el('button', { type: 'button', class: 'ghost', onclick: () => dlg.close() }, ed ? 'Cancelar' : 'Cerrar'), ed ? botonOk : null));
    dlg.addEventListener('close', () => { clearTimeout(ti); dlg.remove(); });
    pintarTipo(); pintarQuien(); pintarChip(); ver(); textoBoton(); cuandoDe = cuando();
    document.body.append(dlg); dlg.showModal();
    impacto();
    if (nueva && !movil()) titulo.focus();
  }
  window.s360Reunion = { abrir };
})();
