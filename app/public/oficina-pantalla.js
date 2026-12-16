/* Planéalo · 🗂 Parte de oficina. El parte de quien trabaja en la oficina se hace solo con lo que hace en Planéalo
   (src/reparto-actividad.js): aquí cada uno ve el suyo, lo corrige (✎) o añade lo que pasó fuera del sistema (＋), y
   dirección ve el de todos. «Mi actividad» es lo que ha quedado apuntado de lo que ha hecho cada uno (solo lo suyo).
   «Coste de vender»: las horas de preventa de cada presupuesto o lead. */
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
  const h = (n) => { const m = Math.round((n || 0) * 60); return `${Math.floor(m / 60)} h${m % 60 ? ` ${String(m % 60).padStart(2, '0')}` : ''}`; };
  const hhmm = (x) => `${Math.floor(x)}:${String(Math.round((x % 1) * 60)).padStart(2, '0')}`;
  const aNum = (t) => { const [a, b] = String(t || '').split(':').map(Number); return a + (b || 0) / 60; };
  const hoy = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
  const eur = (n) => (n == null ? '—' : `${Number(n).toLocaleString('es-ES', { maximumFractionDigits: 0 })} €`);
  const CLASE = { proyecto: 'of-c-pro', preventa: 'of-c-pre', estructura: 'of-c-est', otro: 'of-c-fijo' };

  let yo = null; let vista = 'dia'; let fecha = hoy(); let soloAviso = false; let proyectos = null;

  function pestana(v) {
    vista = v;
    for (const [id, k] of [['#tab-dia', 'dia'], ['#tab-mia', 'mia'], ['#tab-vender', 'vender']]) $(id).setAttribute('aria-selected', String(k === v));
    $('#of-fecha').hidden = v === 'vender';
    cargar();
  }

  async function cargar() {
    const cuerpo = $('#of-cuerpo');
    cuerpo.replaceChildren(el('p', { class: 'ayuda' }, 'Cargando…'));
    try {
      if (vista === 'dia') await pintarDia(await api('GET', `/api/oficina/dia?fecha=${fecha}`));
      else if (vista === 'mia') pintarMia(await api('GET', `/api/actividad/mia?fecha=${fecha}`));
      else pintarVender(await api('GET', '/api/oficina/coste-vender'));
    } catch (e) { cuerpo.replaceChildren(el('p', { class: 'ayuda' }, e.message)); }
  }

  /* ---------- parte del día ---------- */
  async function pintarDia(d) {
    $('#of-intro').textContent = d.todo
      ? 'Cada persona de oficina con parte por actividad: su día se reparte solo entre los proyectos según lo que ha hecho en Planéalo. Lo fijo (lo planificado, reuniones, visitas) se respeta. Queda aceptado a partir de las 15:15.'
      : 'Tu parte se hace solo con lo que haces en Planéalo. Si algo no cuadra, corrígelo con ✎; lo que pasó fuera del sistema (una visita, una reunión, una llamada larga), añádelo con ＋.';
    const cuerpo = $('#of-cuerpo');
    if (!d.personas.length) {
      cuerpo.replaceChildren(el('p', { class: 'vacio-grande' }, d.todo ? 'Nadie tiene aún parte por actividad (Recursos › ficha › «Parte automático»).' : 'Tu ficha de Recursos no tiene parte por actividad. Pídeselo a quien gestiona Recursos.'));
      return;
    }
    const tot = (k) => d.personas.reduce((a, p) => a + (p[k] || 0), 0);
    const total = tot('total');
    const avisos = d.personas.filter((p) => p.estado === 'aviso').length;
    const kpis = d.todo ? el('div', { class: 'of-kpis' },
      el('div', { class: 'of-kpi' }, el('span', {}, 'Horas de oficina'), el('b', {}, h(total))),
      el('div', { class: 'of-kpi' }, el('span', {}, 'A proyectos y preventa'), el('b', { class: 'of-verde' }, total ? `${Math.round(((tot('proyectos') + tot('preventa')) / total) * 100)} %` : '—')),
      el('div', { class: 'of-kpi' }, el('span', {}, 'Preventa (coste de vender)'), el('b', { class: 'of-azul' }, h(tot('preventa')))),
      el('div', { class: 'of-kpi' }, el('span', {}, 'Estructura'), el('b', { class: 'of-morado' }, h(tot('estructura'))))) : null;
    const filtro = d.todo ? el('label', { class: 'co-chk' }, el('input', { type: 'checkbox', checked: soloAviso, onchange: (ev) => { soloAviso = ev.target.checked; pintarDia(d); } }), ` Solo lo que no cuadra (${avisos})`) : null;
    const lista = d.personas.filter((p) => !soloAviso || p.estado === 'aviso');
    cuerpo.replaceChildren(kpis, filtro, el('div', { class: 'of-personas' }, lista.map((p) => tarjeta(p, d))));
  }

  function tarjeta(p, d) {
    const ini = 7; const fin = 15;
    const barra = el('div', { class: 'of-barra', 'aria-hidden': 'true' }, p.lineas.map((g) => el('div', {
      class: `of-tramo ${g.fijo ? 'of-c-fijo' : CLASE[g.clase] || ''}`, title: `${hhmm(g.desde)}–${hhmm(g.hasta)} · ${g.donde}`,
      style: { left: `${((Math.max(g.desde, ini) - ini) / (fin - ini)) * 100}%`, width: `${((Math.min(g.hasta, fin) - Math.max(g.desde, ini)) / (fin - ini)) * 100}%` } },
    el('span', {}, `${g.fijo ? '' : '🔄 '}${g.proyecto || (g.clase === 'preventa' ? 'Preventa' : g.clase === 'estructura' ? 'Estructura' : g.donde)}`))));
    const horasEje = el('div', { class: 'of-eje' }, [7, 8, 9, 10, 11, 12, 13, 14, 15].map((x) => el('span', {}, `${x}:00`)));
    const mia = yo.recurso_id === p.recurso_id || window.s360.tiene('planificar');
    const filas = p.lineas.map((g) => el('tr', {},
      el('td', { class: 'num' }, `${hhmm(g.desde)}–${hhmm(g.hasta)}`),
      el('td', {}, el('b', {}, g.fijo ? '✍ ' : '🔄 '), g.donde, g.notas ? el('div', { class: 'ayuda' }, g.notas) : null),
      el('td', { class: 'num' }, h(g.horas)),
      el('td', { class: 'num' }, mia && !g.tramo_id ? el('button', { type: 'button', class: 'ghost', 'aria-label': `Corregir ${hhmm(g.desde)}–${hhmm(g.hasta)}`, onclick: () => editar(p, g) }, '✎ Corregir') : null)));
    const est = { ok: 'of-e-ok', aviso: 'of-e-aviso', corregido: 'of-e-cor', pendiente: 'of-e-pend' }[p.estado];
    return el('section', { class: 'of-tarjeta' },
      el('div', { class: 'of-tcab' },
        el('div', {}, el('h2', {}, p.nombre), el('span', { class: `of-area of-a-${p.area}` }, p.area_nombre)),
        el('span', { class: `of-estado ${est}` }, p.estado_texto),
        el('span', { class: 'of-tot' }, `${h(p.total)} · proyectos ${h(p.proyectos)} · preventa ${h(p.preventa)} · estructura ${h(p.estructura)}`),
        mia ? el('div', { class: 'of-acc' },
          el('button', { type: 'button', class: 'ghost', onclick: () => editar(p, null) }, '＋ Añadir horas'),
          el('button', { type: 'button', class: 'ghost', title: 'Vuelve a repartir lo que no has tocado a mano', onclick: async (ev) => {
            ev.target.disabled = true;
            try { const r = await api('POST', '/api/oficina/rehacer', { fecha: d.fecha, recurso_id: p.recurso_id, forzar: true }); aviso(r.ok ? `Repartido: ${r.movimientos} movimientos` : r.motivo); cargar(); }
            catch (e) { aviso(e.message); ev.target.disabled = false; }
          } }, '🔄 Rehacer el reparto')) : null),
      el('div', { class: 'of-linea' }, horasEje, barra),
      p.lineas.length ? el('div', { class: 'tabla-scroll' }, el('table', { class: 'tabla of-tabla' }, el('tbody', {}, filas)))
        : el('p', { class: 'ayuda' }, 'Aún sin reparto: se hace solo a partir de las 15:15, o pulsa «🔄 Rehacer el reparto».'),
      el('div', { class: 'of-leyenda' }, el('span', { class: 'of-c-pro' }, 'Proyecto'), el('span', { class: 'of-c-pre' }, 'Preventa'), el('span', { class: 'of-c-est' }, 'Estructura'), el('span', { class: 'of-c-fijo' }, 'Fijo / a mano')));
  }

  // ✎ corregir una línea o ＋ añadir horas: horas y a dónde van
  async function editar(p, g) {
    if (!proyectos) proyectos = (await api('GET', '/api/proyectos').catch(() => [])).filter((x) => x.estado === 'activo');
    const dlg = el('dialog', { class: 'dlg-of', 'aria-labelledby': 'of-dlg-tit' });
    const desde = el('input', { type: 'time', step: 900, value: g ? hhmm(g.desde).padStart(5, '0') : '09:00', 'aria-label': 'Desde' });
    const hasta = el('input', { type: 'time', step: 900, value: g ? hhmm(g.hasta).padStart(5, '0') : '10:00', 'aria-label': 'Hasta' });
    const dest = el('select', { 'aria-label': 'A dónde va', 'data-buscar': '1' },
      g ? el('option', { value: '' }, `Como está: ${g.donde}`) : null,
      el('optgroup', { label: 'Sin proyecto' },
        el('option', { value: 'm:reunion' }, 'Reunión (sin proyecto)'), el('option', { value: 'm:gestion' }, 'Estructura · gestión de oficina'),
        el('option', { value: 'm:formacion' }, 'Formación'), el('option', { value: 'm:desplazamiento' }, 'Desplazamiento')),
      el('optgroup', { label: 'Proyecto' }, proyectos.map((x) => el('option', { value: `p:${x.id}` }, `${x.codigo} · ${x.alias || x.nombre}`))));
    const notas = el('input', { maxlength: 500, placeholder: 'Qué fue (p. ej. visita a obra con el cliente)', 'aria-label': 'Notas', value: g?.notas && g.fijo ? g.notas : '' });
    const guardar = el('button', { type: 'button', class: 'primario' }, 'Guardar');
    guardar.onclick = async () => {
      const b = { desde: aNum(desde.value), hasta: aNum(hasta.value), notas: notas.value };
      const v = dest.value;
      if (v.startsWith('p:')) b.proyecto_id = Number(v.slice(2)); else if (v.startsWith('m:')) b.motivo = v.slice(2);
      try {
        if (g) await api('PUT', `/api/oficina/linea/${g.id}`, b);
        else await api('POST', '/api/oficina/linea', { ...b, fecha, recurso_id: p.recurso_id });
        dlg.close(); aviso('Guardado: el resto del día se ha vuelto a repartir'); cargar();
      } catch (e) { aviso(e.message); }
    };
    dlg.append(el('h2', { id: 'of-dlg-tit' }, g ? '✎ Corregir horas' : '＋ Añadir horas'),
      el('p', { class: 'ayuda' }, 'Lo que guardes aquí queda fijo: el reparto automático ya no lo mueve y reparte solo el resto del día.'),
      el('div', { class: 'of-dlg-fila' }, el('label', {}, 'Desde ', desde), el('label', {}, 'Hasta ', hasta)),
      el('label', { class: 'of-dlg-col' }, 'A dónde va', dest), el('label', { class: 'of-dlg-col' }, 'Notas', notas),
      el('div', { class: 'acciones' }, el('button', { type: 'button', class: 'ghost', onclick: () => dlg.close() }, 'Cancelar'), guardar));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg); dlg.showModal();
  }

  /* ---------- mi actividad ---------- */
  function pintarMia(l) {
    $('#of-intro').textContent = 'Lo que ha quedado apuntado hoy de lo que has hecho en Planéalo (solo cambios: no se guarda lo que miras ni lo que escribes). Con esto se reparte tu parte.';
    const VIA = { web: '💻', movil: '📱', sara: '🎙', agente: '🤖', externo: '🔗' };
    $('#of-cuerpo').replaceChildren(l.length ? el('div', { class: 'tabla-scroll' }, el('table', { class: 'tabla of-tabla' },
      el('thead', {}, el('tr', {}, el('th', {}, 'Hora'), el('th', {}, 'Qué'), el('th', {}, 'De qué'), el('th', {}, 'Desde'))),
      el('tbody', {}, l.map((a) => el('tr', {},
        el('td', { class: 'num' }, `${new Date(a.en).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}${a.n > 1 ? `–${new Date(a.hasta).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}` : ''}`),
        el('td', {}, a.texto), el('td', {}, [a.proyecto, a.ot, a.p2_codigo].filter(Boolean).join(' · ') || el('span', { class: 'ayuda' }, 'sin proyecto')),
        el('td', {}, VIA[a.via] || '', ' ', a.via || '')))))) : el('p', { class: 'vacio-grande' }, 'Nada apuntado este día.'));
  }

  /* ---------- coste de vender ---------- */
  function pintarVender(d) {
    $('#of-intro').textContent = `Horas de preventa de cada presupuesto o lead (del ${d.desde.split('-').reverse().join('/')} al ${d.hasta.split('-').reverse().join('/')}). Cuando se gana, esas horas también se ven en la gestión del proyecto; aquí siguen contando para saber cuánto cuesta vender.`;
    const G = { ganado: ['✓ Ganado', 'of-verde'], perdido: ['✕ Perdido', 'of-rojo'], abierto: ['● Abierto', 'of-naranja'] };
    $('#of-cuerpo').replaceChildren(
      el('div', { class: 'of-kpis' },
        el('div', { class: 'of-kpi' }, el('span', {}, 'Horas de preventa'), el('b', {}, h(d.total))),
        el('div', { class: 'of-kpi' }, el('span', {}, 'En ganados'), el('b', { class: 'of-verde' }, h(d.ganados_h))),
        el('div', { class: 'of-kpi' }, el('span', {}, 'En perdidos'), el('b', { class: 'of-rojo' }, h(d.perdidos_h))),
        el('div', { class: 'of-kpi' }, el('span', {}, 'Horas por obra ganada'), el('b', {}, d.por_ganado != null ? h(d.por_ganado) : '—'), el('small', { class: 'ayuda' }, `${h(d.total)} ÷ ${d.ganados} ganados`))),
      d.lista.length ? el('div', { class: 'tabla-scroll' }, el('table', { class: 'tabla of-tabla' },
        el('thead', {}, el('tr', {}, el('th', {}, 'Presupuesto / lead'), el('th', {}, 'Quién'), el('th', {}, 'Estado'), el('th', { class: 'num' }, 'Horas'), d.euros ? el('th', { class: 'num' }, 'Coste') : null, el('th', {}, 'Pasa al proyecto'))),
        el('tbody', {}, d.lista.map((x) => el('tr', {},
          el('td', {}, el('b', {}, x.codigo || '—'), ' ', x.titulo || ''), el('td', {}, x.personas),
          el('td', { class: G[x.grupo][1] }, G[x.grupo][0]), el('td', { class: 'num' }, h(x.horas)), d.euros ? el('td', { class: 'num' }, eur(x.coste)) : null,
          el('td', {}, x.proyecto_codigo ? `Sí · ${x.proyecto_codigo} (Gestión › Comercial)` : x.grupo === 'perdido' ? 'No: queda como coste de vender' : 'Cuando se gane'))))))
        : el('p', { class: 'vacio-grande' }, 'Aún no hay horas de preventa: salen del parte por actividad de comercial.'));
  }

  async function iniciar() {
    try { yo = await api('GET', '/api/me'); } catch { location.href = '/login.html'; return; }
    window.s360.iniciar(yo);
    const t = window.s360.tiene;
    $('#tab-vender').hidden = !(t('informes') || t('presupuestos') || t('usuarios'));
    $('#tab-dia').onclick = () => pestana('dia'); $('#tab-mia').onclick = () => pestana('mia'); $('#tab-vender').onclick = () => pestana('vender');
    const f = $('#fecha'); f.value = fecha;
    f.onchange = () => { if (f.value) { fecha = f.value; cargar(); } };
    const mover = (n) => { const d = new Date(`${fecha}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); fecha = d.toISOString().slice(0, 10); f.value = fecha; cargar(); };
    $('#dia-ant').onclick = () => mover(-1); $('#dia-sig').onclick = () => mover(1);
    const q = new URLSearchParams(location.search);
    if (q.get('fecha')) { fecha = q.get('fecha'); f.value = fecha; }
    pestana(['mia', 'vender'].includes(q.get('vista')) && !(q.get('vista') === 'vender' && $('#tab-vender').hidden) ? q.get('vista') : 'dia');
  }
  iniciar();
})();
