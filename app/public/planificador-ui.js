/* ✨ Planificador en el cuadrante: botón, panel con la propuesta y sus porqués, fantasmas en la vista semana por
   operarios y «Aplicar lo marcado» (con las mismas llamadas que arrastrar a mano). Servidor: src/planificador.js. */
(() => {
  'use strict';
  const el = (t, a = {}, ...h) => {
    const n = document.createElement(t);
    for (const [k, v] of Object.entries(a)) {
      if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
      else if (k === 'checked' || k === 'value') n[k] = v;
      else if (v != null && v !== false) n.setAttribute(k, v === true ? '' : v);
    }
    n.append(...h.flat(Infinity).filter((x) => x != null && x !== false));
    return n;
  };
  const st = { p: null, aj: null, marcados: new Set(), abierto: false, sondeo: null, aplicando: false };
  let C = null;   // window.s360Cal

  // ---- lo que pinta app.js encima del cuadrante ----
  const activos = () => (st.p?.estado === 'abierta' && st.mostrar !== false ? st.p.cambios.filter((c) => st.marcados.has(c.id)) : []);
  function fantasma(c, quienes) {
    const ini = c.hora_inicio ?? c.de?.hora_inicio;
    const n = el('div', {
      class: `chip-tr plan-fantasma${c.avisos?.length ? ' plan-aviso' : ''}`, tabindex: '0', role: 'button',
      title: `✨ Propuesta: ${c.titulo}\n${c.porque || ''}${c.avisos?.length ? `\n⚠ ${c.avisos.join(' · ')}` : ''}\nClic: verla en el panel del Planificador`,
      onclick: () => abrir(c.id),
    }, el('span', { class: 'plan-ic' }, '✨'), el('b', {}, `${C.hhmm(ini)} ${c.titulo}`), el('span', { class: 'sub' }, ` · ${C.durTxt(c.duracion_h)}${quienes ? ` · ${quienes}` : ''}`));
    if (c.color) n.style.setProperty('--c', c.color);
    return n;
  }
  window.s360Plan = {
    fantasmas(recursoId, fecha) {
      if (!C) return [];
      return activos().filter((c) => {
        if (c.tipo === 'colocar') return c.fecha === fecha && c.personas.includes(recursoId);
        const f = c.fecha || c.de.fecha;
        const quedan = [...c.de.personas.filter((id) => !c.quitar.includes(id)), ...c.poner];
        return f === fecha && quedan.includes(recursoId);
      }).map((c) => fantasma(c, c.tipo === 'mover' ? 'se mueve aquí' : ''));
    },
    // el tramo (o la franja de esa persona) que la propuesta saca de donde está
    sale(tramoId, recursoId) {
      return activos().some((c) => c.tipo === 'mover' && c.tramo_id === tramoId
        && ((c.fecha && c.fecha !== c.de.fecha) || (c.hora_inicio != null && c.hora_inicio !== c.de.hora_inicio) || (recursoId != null && c.quitar.includes(recursoId))));
    },
  };

  // ---- datos ----
  async function cargar() {
    try {
      const r = await C.api('GET', '/api/planificador');
      const antes = st.p?.id;
      st.p = r.propuesta; st.aj = r.ajustes;
      if (st.p?.estado === 'abierta' && st.p.id !== antes) st.marcados = new Set(st.p.cambios.map((c) => c.id));
      boton();
      if (st.p?.estado === 'preparando') sondear(); else parar();
      if (st.abierto) pintarPanel();
      if (C.estado.datos) C.pintar();
    } catch { /* sin permiso o sin conexión */ }
  }
  const sondear = () => { if (!st.sondeo) st.sondeo = setInterval(cargar, 4000); };
  const parar = () => { clearInterval(st.sondeo); st.sondeo = null; };

  function boton() {
    const b = document.getElementById('btn-plan'); if (!b) return;
    b.hidden = !C.puedeEditar();
    const n = st.p?.estado === 'abierta' ? st.p.cambios.length : 0;
    b.textContent = st.p?.estado === 'preparando' ? '✨ Pensando…' : n ? `✨ Propuesta · ${n}` : '✨ Planificar';
    b.classList.toggle('plan-hay', !!n || st.p?.estado === 'preparando');
  }

  // ---- panel ----
  let panel = null;
  function abrir(cambioId) {
    st.abierto = true;
    if (!panel) {
      panel = el('aside', { class: 'plan-panel', 'aria-label': 'Planificador' });
      document.body.append(panel);
    }
    panel.hidden = false;
    pintarPanel();
    if (cambioId) panel.querySelector(`[data-cambio="${cambioId}"]`)?.scrollIntoView({ block: 'center' });
  }
  const cerrar = () => { st.abierto = false; if (panel) panel.hidden = true; };
  const nombre = (id) => C.estado.datos?.recursos.find((r) => r.id === id)?.nombre || `#${id}`;
  const dia = (f) => new Date(`${f}T12:00:00`).toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'numeric' });

  async function planificar() {
    try { const r = await C.api('POST', '/api/planificador', {}); st.p = r.propuesta; boton(); pintarPanel(); sondear(); } catch (e) { C.toast(e.message, true); }
  }

  function textoCambio(c) {
    if (c.tipo === 'colocar') return `${dia(c.fecha)} ${C.hhmm(c.hora_inicio)} · ${C.durTxt(c.duracion_h)} → ${c.personas.map(nombre).join(', ')}${c.medios?.length ? ` + ${c.medios.map(nombre).join(', ')}` : ''}`;
    const partes = [];
    if (c.fecha && c.fecha !== c.de.fecha) partes.push(`del ${dia(c.de.fecha)} al ${dia(c.fecha)}`);
    if (c.hora_inicio != null && c.hora_inicio !== c.de.hora_inicio) partes.push(`a las ${C.hhmm(c.hora_inicio)}`);
    if (c.poner.length) partes.push(`entra ${c.poner.map(nombre).join(', ')}`);
    if (c.quitar.length) partes.push(`sale ${c.quitar.map(nombre).join(', ')}`);
    return partes.join(' · ');
  }

  function pintarPanel() {
    if (!panel || !st.abierto) return;
    const p = st.p;
    const cab = el('div', { class: 'plan-cab' }, el('b', {}, '✨ Planificador'), el('span', { class: 'sub' }, p?.desde ? `${dia(p.desde)} → ${dia(p.hasta)}` : ''),
      el('button', { type: 'button', class: 'ghost mini', 'aria-label': 'Cerrar', onclick: cerrar }, '✕'));
    const cuerpo = [];
    if (!p || p.estado === 'error') {
      if (p?.estado === 'error') cuerpo.push(el('p', { class: 'plan-error' }, `No se pudo preparar: ${p.error}`));
      cuerpo.push(el('p', { class: 'ayuda' }, `Propone el cuadrante de los próximos ${st.aj?.dias || 5} días laborables: coloca lo «Por planificar» y recoloca lo afectado (ausencias, solapes, lo que no se hizo). Cada cambio con su porqué. No cambia nada hasta que tú lo apliques.`),
        el('button', { type: 'button', class: 'primario', onclick: planificar }, '✨ Planificar ahora'));
    } else if (p.estado === 'preparando') {
      cuerpo.push(el('p', { class: 'plan-pensando' }, '✨ Mirando el cuadrante, las personas, las ausencias y lo por planificar… (suele tardar un minuto)'));
    } else {
      cuerpo.push(el('p', { class: 'plan-resumen' }, p.resumen || ''),
        el('p', { class: 'sub' }, `${p.origen === 'auto' ? 'Propuesta automática' : `Pedida por ${p.por || '—'}`} · ${new Date(p.creado).toLocaleString('es-ES', { weekday: 'short', hour: '2-digit', minute: '2-digit' })}`));
      if (!p.cambios.length) cuerpo.push(el('p', { class: 'ayuda' }, 'No propone cambios: todo cuadra.'));
      cuerpo.push(el('div', { class: 'plan-lista' }, p.cambios.map((c) => {
        const chk = el('input', { type: 'checkbox', checked: st.marcados.has(c.id), onchange: (ev) => { if (ev.target.checked) st.marcados.add(c.id); else st.marcados.delete(c.id); aplicarTxt(); if (C.estado.datos) C.pintar(); } });
        return el('label', { class: `plan-item${c.avisos?.length ? ' plan-aviso' : ''}`, 'data-cambio': c.id }, chk,
          el('span', { class: 'plan-txt' },
            el('b', {}, `${c.tipo === 'colocar' ? '＋' : '↷'} ${c.titulo}`),
            el('span', {}, textoCambio(c)),
            c.porque ? el('span', { class: 'sub' }, c.porque) : null,
            c.avisos?.length ? el('span', { class: 'plan-av' }, `⚠ ${c.avisos.join(' · ')}`) : null));
      })));
      if (p.preguntas?.length) {
        cuerpo.push(el('div', { class: 'plan-preg' }, el('b', {}, 'Sin resolver'), p.preguntas.map((q) => el('div', {}, el('span', {}, `❓ ${q.texto}`),
          q.opciones?.length ? el('span', { class: 'sub' }, ` Opciones: ${q.opciones.join(' · ')}`) : null))));
      }
      if (p.quitados?.length) {
        cuerpo.push(el('details', { class: 'plan-quit' }, el('summary', {}, `${p.quitados.length} propuesta${p.quitados.length > 1 ? 's' : ''} que no valía${p.quitados.length > 1 ? 'n' : ''}`),
          p.quitados.map((q) => el('div', { class: 'sub' }, `${q.titulo || (q.tipo === 'colocar' ? `tarea #${q.tarea_id}` : `tramo #${q.tramo_id}`)}: ${q.motivo}`))));
      }
      const ver = el('label', { class: 'sub plan-ver' }, el('input', { type: 'checkbox', checked: st.mostrar !== false, onchange: (ev) => { st.mostrar = ev.target.checked; C.pintar(); } }), ' Verla en el cuadrante (semana › Operarios)');
      cuerpo.push(ver, el('div', { class: 'plan-botones' },
        el('button', { type: 'button', class: 'primario', id: 'plan-aplicar', onclick: aplicar }, ''),
        el('button', { type: 'button', class: 'ghost', onclick: descartar }, 'Descartar'),
        el('button', { type: 'button', class: 'ghost', title: 'Pedir otra propuesta con el cuadrante de ahora', onclick: planificar }, '⟳ Rehacer')));
    }
    cuerpo.push(ajustes());
    panel.replaceChildren(cab, el('div', { class: 'plan-cuerpo' }, cuerpo));
    aplicarTxt();
  }
  const aplicarTxt = () => { const b = panel?.querySelector('#plan-aplicar'); if (b) { b.textContent = st.aplicando ? 'Aplicando…' : `Aplicar lo marcado (${st.marcados.size})`; b.disabled = st.aplicando; } };

  function ajustes() {
    const a = st.aj || {};
    const hora = el('input', { type: 'time', value: a.hora || '14:00', 'aria-label': 'Hora de la propuesta diaria' });
    const dias = el('input', { type: 'number', min: 1, max: 10, value: a.dias || 5, 'aria-label': 'Días que planifica', style: 'width:64px' });
    const act = el('input', { type: 'checkbox', checked: a.activo !== false });
    const ins = el('textarea', { rows: 4, placeholder: 'Reglas de la casa para el Planificador: «José no sale de Menorca», «las mamparas de más de 2 m, en pareja», «la grúa se alquila por días: aprovecharla»…' });
    ins.value = a.instrucciones || '';
    return el('details', { class: 'plan-ajustes' }, el('summary', {}, '⚙ Ajustes e instrucciones'),
      el('label', {}, act, ' Propuesta automática cada día laborable a las ', hora),
      el('label', {}, 'Planifica ', dias, ' días laborables'),
      el('label', { class: 'col' }, 'Instrucciones (las cumple siempre)', ins),
      el('button', { type: 'button', class: 'ghost', onclick: async () => {
        try { st.aj = await C.api('PUT', '/api/planificador/ajustes', { activo: act.checked, hora: hora.value, dias: Number(dias.value), instrucciones: ins.value }); C.toast('Ajustes del Planificador guardados'); } catch (e) { C.toast(e.message, true); }
      } }, 'Guardar'));
  }

  async function descartar() {
    try { await C.api('POST', `/api/planificador/${st.p.id}/descartar`, {}); st.p = null; boton(); pintarPanel(); C.pintar(); } catch (e) { C.toast(e.message, true); }
  }

  // aplicar: cada cambio con las llamadas de siempre; lo que falle se dice y el resto sigue
  async function aplicar() {
    const lista = st.p.cambios.filter((c) => st.marcados.has(c.id));
    if (!lista.length) return C.toast('Marca algún cambio', true);
    st.aplicando = true; aplicarTxt();
    const ok = []; const malos = [];
    for (const c of lista) {
      try {
        if (c.tipo === 'colocar') {
          const r = await C.api('POST', `/api/tareas/${c.tarea_id}/tramos`, { fecha: c.fecha, hora_inicio: c.hora_inicio, duracion_h: c.duracion_h, recurso_id: c.personas[0], ...(c.linea_id ? { linea_id: c.linea_id } : {}) });
          for (const id of [...c.personas.slice(1), ...(c.medios || [])]) await C.api('POST', `/api/tramos/${r.tramo.id}/asignaciones`, { recurso_id: id });
        } else {
          const cuerpo = {};
          if (c.fecha && c.fecha !== c.de.fecha) cuerpo.fecha = c.fecha;
          if (c.hora_inicio != null && c.hora_inicio !== c.de.hora_inicio) cuerpo.hora_inicio = c.hora_inicio;
          for (const id of c.poner) await C.api('POST', `/api/tramos/${c.tramo_id}/asignaciones`, { recurso_id: id });
          for (const id of c.quitar) await C.api('DELETE', `/api/tramos/${c.tramo_id}/asignaciones/${id}`);
          if (Object.keys(cuerpo).length) await C.api('PATCH', `/api/tramos/${c.tramo_id}`, cuerpo);
        }
        ok.push(c.id);
      } catch (e) { malos.push(`${c.titulo}: ${e.message}`); }
    }
    try { await C.api('POST', `/api/planificador/${st.p.id}/aplicado`, { ids: ok }); } catch { /* ya no estaba abierta */ }
    st.aplicando = false;
    C.toast(`✨ Aplicado: ${ok.length} de ${lista.length}${malos.length ? ` · no se pudo: ${malos.join(' · ')}` : ''}`, !!malos.length);
    await C.cargar();
    await cargar();
  }

  // ---- arranque: cuando app.js ha montado el cuadrante ----
  const t0 = Date.now();
  const esperar = setInterval(() => {
    if (window.s360Cal) {
      clearInterval(esperar); C = window.s360Cal;
      document.getElementById('btn-plan')?.addEventListener('click', () => (st.abierto ? cerrar() : abrir()));
      cargar().then(() => { if (new URLSearchParams(location.search).get('plan')) abrir(); });
    } else if (Date.now() - t0 > 20000) clearInterval(esperar);
  }, 200);
})();
