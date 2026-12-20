/* 💬 Chat del presupuesto con los agentes (Aparejador, Despiece, Proyectista).
   Panel a la derecha. Se escribe qué cambiar (con la partida marcada como contexto) y contesta el agente que toca
   (@nombre o el que elige Planéalo). Sus cambios llegan como PROPUESTA: antes → después, y no se tocan en el
   presupuesto hasta pulsar «Aplicar». Servidor: src/chat-p2.js */
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k === 'value') n.value = v ?? '';
      else if (k === 'disabled') n.disabled = !!v;
      else if (v !== false && v != null) n.setAttribute(k, v === true ? '' : v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };
  const api = (...a) => window.s360.api(...a);
  const aviso = (m, e) => window.s360.aviso(m, e);
  const eur = (n) => (n == null ? '—' : `${Number(n).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`);
  const AG = {
    aparejador: ['Aparejador', 'A', 'ag-apa'], despiece: ['Despiece', 'D', 'ag-des'], proyectista: ['Proyectista', 'P', 'ag-pro'],
    pablo: ['Tú', '·', 'ag-yo'], 'planéalo': ['Planéalo', '⚙', 'ag-sis'],
  };
  const PASO = { presupuesto_v2_leer: 'lee el presupuesto', banco_buscar: 'busca en el banco', banco_ver: 'mira una plantilla', conceptos_buscar: 'busca en la lista de materiales',
    partida_v2_componer: 'compone la partida', linea_v2_cambiar: 'cambia una línea', linea_v2_anadir: 'añade una línea', linea_v2_quitar: 'quita una línea', partida_v2_marcar: 'deja su nota',
    presupuesto_v2_controlar: 'comprueba los avisos', medicion_v2_poner: 'pone la medición', despiece_ordenar: 'manda recomponer a Despiece', plantilla_copia_trabajo: 'copia la plantilla',
    plantilla_linea_cambiar: 'cambia la plantilla', plantilla_linea_anadir: 'añade a la plantilla', plantilla_linea_quitar: 'quita de la plantilla', plantilla_v2_probar: 'prueba el precio',
    web_investigar: 'investiga', plantilla_v2_crear: 'crea una plantilla', capitulo_v2_crear: 'crea un capítulo', tarifa_oficios: 'mira la tarifa', partida_v2_pasar_a: 'cambia el material' };

  const est = { p: null, abierto: false, d: null, ctx: [], t: null, firma: '' };
  const cuentas = { pres: null, n: 0, por: {} };

  function caja() {
    let a = $('#p2c-panel');
    if (!a) { a = el('aside', { id: 'p2c-panel', class: 'p2c-panel', 'aria-label': 'Chat con los agentes', hidden: true }); document.body.append(a); }
    return a;
  }
  function abrir(p, { partida = null } = {}) {
    if (est.p?.id !== p.id) { est.d = null; est.ctx = []; }
    est.p = p; est.abierto = true;
    if (partida && !est.ctx.some((x) => x.id === partida.id)) est.ctx = [...est.ctx.filter((x) => x.id), { id: partida.id, txt: `${partida.codigo || ''} ${partida.resumen}`.trim() }].slice(-6);
    document.body.classList.add('p2c-abierto');
    caja().hidden = false;
    pintar(); cargar();
    setTimeout(() => $('#p2c-texto')?.focus(), 50);
  }
  function cerrar() { est.abierto = false; caja().hidden = true; document.body.classList.remove('p2c-abierto'); clearTimeout(est.t); }

  async function cargar() {
    clearTimeout(est.t);
    if (!est.p) return;
    try {
      const d = await api('GET', `/api/p2/presupuestos/${est.p.id}/chat`);
      const antes = est.d; est.d = d;
      const f = JSON.stringify([d.pendientes, d.por_partida, d.mensajes.map((m) => [m.id, m.estado, m.pasos])]);
      const cambioCuentas = cuentas.n !== d.pendientes || JSON.stringify(cuentas.por) !== JSON.stringify(d.por_partida);
      Object.assign(cuentas, { pres: est.p.id, n: d.pendientes, por: d.por_partida });
      if (f !== est.firma) { est.firma = f; if (est.abierto) pintar(); }
      // un agente ha terminado: el presupuesto puede tener otra cara (chips de propuestas)
      const acaba = antes && antes.trabajando && !d.trabajando;
      if (cambioCuentas || acaba) window.p2app?.pintar();
      if (d.trabajando) est.t = setTimeout(cargar, 2500);
    } catch (e) { if (est.abierto) aviso(e.message, true); }
  }
  // cuentas para la tabla (antes de abrir el panel, para los chips de la fila)
  async function precargar(presId) {
    if (cuentas.pres === presId) return;
    cuentas.pres = presId; cuentas.n = 0; cuentas.por = {};
    try {
      const d = await api('GET', `/api/p2/presupuestos/${presId}/chat`);
      Object.assign(cuentas, { n: d.pendientes, por: d.por_partida });
      if (d.pendientes) window.p2app?.pintar();
      if (d.trabajando && !est.abierto) { est.p = window.p2app?.est?.p || est.p; est.d = d; est.t = setTimeout(cargar, 2500); }
    } catch { /* sin permiso o sin chat */ }
  }

  /* ---------- pintar ---------- */
  const av = (a) => { const [n, l, c] = AG[a] || [a, '?', 'ag-sis']; return el('span', { class: `p2c-av ${c}`, title: n, 'aria-hidden': 'true' }, l); };
  function tablaFilas(filas) {
    return el('table', { class: 'p2c-dif' }, el('tbody', {}, filas.map(([k, a, b]) => el('tr', {},
      el('td', {}, k), el('td', { class: 'antes' }, a), el('td', { class: 'flecha', 'aria-hidden': 'true' }, '→'), el('td', { class: 'despues' }, b)))));
  }
  function botones(m, lista) {
    return el('div', { class: 'p2c-bots' }, lista.map(([t, fn, cls]) => el('button', { type: 'button', class: cls || 'ghost mini', onclick: fn }, t)));
  }
  async function accion(url, cuerpo, ok) {
    try {
      const r = await api('POST', url, cuerpo || {});
      if (ok) aviso(ok);
      if (r?.presupuesto) await window.p2app?.recargar(r.presupuesto); else await window.p2app?.recargar();
      if (r?.siguiente?.error) aviso(r.siguiente.error, true);
      await cargar();
    } catch (e) { aviso(e.message, true); await cargar(); }
  }
  const ESTADO = { aplicada: ['✓ Aplicada', 'ok'], descartada: ['Descartada', 'gris'], sustituida: ['Sustituida por una propuesta posterior', 'gris'], solo_aqui: ['Solo en este presupuesto: Despiece lo aplica', 'ok'], deshecha: ['↶ Deshecha', 'gris'] };
  function tarjeta(m) {
    const pr = m.propuesta; if (!pr) return null;
    const pend = m.estado === 'pendiente';
    const est2 = ESTADO[m.estado];
    if (pr.tipo === 'borradores') {
      return el('div', { class: 'p2c-prop info' }, el('small', { class: 'p2c-et' }, 'PLANTILLAS NUEVAS EN BORRADOR'),
        el('p', {}, pr.codigos.join(', '), '. Están en el banco para revisarlas y aprobarlas; hasta entonces nadie las usa.'));
    }
    if (pr.tipo === 'plantilla') {
      return el('div', { class: `p2c-prop ambar${pend ? '' : ' hecha'}` },
        el('small', { class: 'p2c-et' }, pr.estado === 'aprobada' ? 'PROPUESTA · PLANTILLA APROBADA' : 'PROPUESTA · PLANTILLA'),
        el('b', {}, `${pr.codigo} · ${pr.nombre || ''}`),
        tablaFilas(pr.filas || []),
        el('p', { class: 'p2c-pie' }, `La usan ${pr.presupuestos} presupuesto(s); los demás no cambian. `,
          pr.aqui?.length ? `Aquí la usan ${pr.aqui.map((x) => x.codigo).join(', ')}: Despiece las recompone y te lo propone.` : 'En este presupuesto no la usa ninguna partida.',
          ' Antes de cambiarla se guarda una copia para deshacer.'),
        pend ? botones(m, [
          [pr.aqui?.length ? '✓ Aplicar a la plantilla y recomponer aquí' : '✓ Aplicar a la plantilla', () => accion(`/api/p2/chat/mensajes/${m.id}/aplicar`, { opcion: 'plantilla' }, 'Plantilla cambiada'), 'primario mini'],
          pr.aqui?.length ? ['Solo en este presupuesto', () => accion(`/api/p2/chat/mensajes/${m.id}/aplicar`, { opcion: 'aqui' }, 'Despiece lo aplica solo aquí')] : null,
          ['Descartar', () => accion(`/api/p2/chat/mensajes/${m.id}/descartar`, null, 'Descartada')],
        ].filter(Boolean))
          : el('div', { class: `p2c-estado ${est2?.[1] || ''}` }, est2?.[0] || m.estado,
            m.estado === 'aplicada' && pr.respaldo ? el('button', { type: 'button', class: 'ghost mini', onclick: () => { if (confirm(`¿Volver la plantilla ${pr.codigo} a como estaba?`)) accion(`/api/p2/chat/mensajes/${m.id}/deshacer`, null, 'Plantilla como estaba'); } }, '↶ Deshacer') : null));
    }
    const partes = (pr.partidas || []).map((x) => {
      const cod = x.despues?.codigo || x.antes?.codigo || '';
      const nom = x.despues?.resumen || x.antes?.resumen || '';
      const tipo = x.tipo === 'nueva' ? 'nueva' : x.tipo === 'quitada' ? 'se quita' : null;
      const venta = x.tipo === 'cambiada' && x.antes && x.despues
        ? el('p', { class: 'p2c-pie' }, `Partida: ${eur(x.antes.venta)} → `, el('b', {}, eur(x.despues.venta)), ` (${x.despues.venta - x.antes.venta >= 0 ? '+' : ''}${eur(x.despues.venta - x.antes.venta)})`,
          x.antes.venta_ud !== x.despues.venta_ud ? ` · ${eur(x.antes.venta_ud)} → ${eur(x.despues.venta_ud)}/${x.despues.unidad}` : '',
          x.despues.sin_precio ? el('span', { class: 'p2-rojo' }, ` · ⚠ ${x.despues.sin_precio} sin precio`) : null)
        : x.tipo === 'nueva' && x.despues ? el('p', { class: 'p2c-pie' }, `${x.despues.medicion} ${x.despues.unidad} · ${eur(x.despues.venta)}`) : null;
      return el('div', { class: 'p2c-pa' },
        el('div', { class: 'p2c-pa-tit' }, el('b', {}, `${cod} · ${nom}`), tipo ? el('span', { class: 'p2c-tag' }, tipo) : null,
          x.orig && window.p2app ? el('button', { type: 'button', class: 'linklike', onclick: () => window.p2app.verPartida(x.orig) }, 'ver') : null),
        x.filas?.length ? tablaFilas(x.filas) : null, venta);
    });
    return el('div', { class: `p2c-prop${pend ? '' : ' hecha'}` },
      el('small', { class: 'p2c-et' }, 'PROPUESTA'), ...partes,
      (pr.partidas || []).length > 1 ? el('p', { class: 'p2c-pie' }, `En total: ${pr.delta >= 0 ? '+' : ''}${eur(pr.delta)} de venta. Lo aplicado queda «sin revisar».`) : el('p', { class: 'p2c-pie' }, 'Lo aplicado queda «sin revisar».'),
      pend ? botones(m, [
        ['✓ Aplicar', () => accion(`/api/p2/chat/mensajes/${m.id}/aplicar`, null, 'Aplicado al presupuesto'), 'primario mini'],
        ['✎ Ajustar', () => ajustar(m)],
        ['Descartar', () => accion(`/api/p2/chat/mensajes/${m.id}/descartar`, null, 'Descartada')],
      ]) : el('div', { class: `p2c-estado ${est2?.[1] || ''}` }, est2?.[0] || m.estado));
  }
  function ajustar(m) {
    for (const x of m.propuesta?.partidas || []) if (x.orig && !est.ctx.some((c) => c.id === x.orig)) est.ctx.push({ id: x.orig, txt: `${x.antes?.codigo || ''} ${x.antes?.resumen || ''}`.trim() });
    pintar();
    const t = $('#p2c-texto'); if (t) { t.value = `@${m.autor} Ajusta tu propuesta: `; t.focus(); }
  }
  function mensaje(m) {
    const yo = m.autor === 'pablo' || m.autor === 'planéalo';
    const [nombre] = AG[m.autor] || [m.autor];
    const ctx = (m.contexto?.etiquetas || []).length ? el('div', { class: 'p2c-ctx' }, m.contexto.etiquetas.map((t) => el('span', { class: 'p2c-chipctx' }, `📌 ${t}`))) : null;
    const cuerpo = m.estado === 'trabajando'
      ? el('p', { class: 'p2c-trab' }, el('span', { class: 'p2c-pulso', 'aria-hidden': 'true' }), `${nombre} trabajando`, m.paso ? ` · ${PASO[m.paso] || m.paso}` : '', m.pasos ? ` (${m.pasos})` : '')
      : el('p', { class: m.estado === 'error' ? 'p2-rojo' : '' }, m.texto || '');
    return el('div', { class: `p2c-msg${yo ? ' yo' : ''}` }, av(m.autor),
      el('div', { class: 'p2c-cuerpo' },
        el('div', { class: 'p2c-quien' }, nombre, m.via && !yo ? el('small', {}, ` · ${m.via}`) : null),
        ctx, cuerpo, yo ? null : tarjeta(m)));
  }
  function pintar() {
    const a = caja(); if (!est.abierto) return;
    const d = est.d;
    const pend = d?.pendientes || 0;
    const lista = el('div', { class: 'p2c-lista', id: 'p2c-lista' },
      !d ? el('p', { class: 'ayuda' }, 'Cargando…')
        : d.mensajes.length ? d.mensajes.map(mensaje)
          : el('div', { class: 'p2c-vacio' }, el('b', {}, 'Pide un cambio y te lo proponen'),
            el('p', {}, 'Marca una partida con 💬 (o escribe su código) y di qué quieres: «cambia el cierrapuertas por uno con retenedor», «la medición son 45», «todas las de 800 llevan barra antipánico». Contesta el agente que toca; con @Despiece, @Aparejador o @Proyectista eliges tú.'),
            el('p', { class: 'ayuda' }, 'Nada cambia en el presupuesto ni en el banco hasta que pulses «Aplicar».')));
    const texto = el('textarea', { id: 'p2c-texto', rows: 3, placeholder: est.ctx.length ? 'Qué quieres cambiar en lo marcado…' : 'Qué quieres cambiar… (marca una partida con 💬 para darle contexto)', disabled: !!d?.trabajando,
      onkeydown: (ev) => { if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); enviar(); } } });
    const ctx = el('div', { class: 'p2c-ctx' }, est.ctx.map((c) => el('span', { class: 'p2c-chipctx', title: c.txt }, el('span', { class: 'p2c-chiptxt' }, `📌 ${c.txt}`),
      el('button', { type: 'button', 'aria-label': `Quitar ${c.txt}`, onclick: () => { est.ctx = est.ctx.filter((x) => x !== c); pintar(); } }, '✕'))),
    est.ctx.length ? null : el('small', { class: 'ayuda' }, 'Sin partida marcada: vale para todo el presupuesto.'));
    a.replaceChildren(
      el('div', { class: 'p2c-cab' },
        el('div', { class: 'p2c-tit' }, el('b', {}, '💬 Equipo del presupuesto'), el('span', { style: 'flex:1' }),
          d?.mensajes?.length ? el('button', { type: 'button', class: 'ghost mini', title: 'Borra la conversación y la copia de trabajo (lo aplicado se queda)', onclick: async () => {
            if (!confirm('¿Empezar de cero? Se borra la conversación y las propuestas sin aplicar.')) return;
            try { await api('DELETE', `/api/p2/presupuestos/${est.p.id}/chat`); est.d = null; est.firma = ''; await cargar(); window.p2app?.pintar(); } catch (e) { aviso(e.message, true); }
          } }, 'Empezar de cero') : null,
          el('button', { type: 'button', class: 'ghost mini', 'aria-label': 'Cerrar', onclick: cerrar }, '✕')),
        el('div', { class: 'p2c-ags' }, ['aparejador', 'despiece', 'proyectista'].map((k) => el('span', {}, av(k), AG[k][0]))),
        pend ? el('div', { class: 'p2c-banda' }, el('b', {}, `${pend} propuesta${pend > 1 ? 's' : ''} sin decidir`), el('span', { style: 'flex:1' }),
          d.mensajes.filter((m) => m.estado === 'pendiente' && m.propuesta?.tipo === 'presupuesto').length > 1
            ? el('button', { type: 'button', class: 'primario mini', onclick: () => { if (confirm('¿Aplicar todas las propuestas del presupuesto?')) accion(`/api/p2/presupuestos/${est.p.id}/chat/aplicar-todas`, null, 'Aplicadas'); } }, 'Aplicar todas') : null) : null),
      lista,
      el('div', { class: 'p2c-pie-caja' }, ctx, texto,
        el('div', { class: 'p2c-envio' }, el('small', { class: 'ayuda' }, 'Sin @ elige Planéalo · Ctrl+Enter envía'), el('span', { style: 'flex:1' }),
          el('button', { type: 'button', class: 'primario', disabled: !!d?.trabajando, onclick: enviar }, d?.trabajando ? 'Contestando…' : 'Enviar'))));
    const l = $('#p2c-lista'); if (l) l.scrollTop = l.scrollHeight;
  }
  async function enviar() {
    const t = $('#p2c-texto'); const v = t?.value.trim(); if (!v) return;
    try {
      await api('POST', `/api/p2/presupuestos/${est.p.id}/chat`, { texto: v, partidas: est.ctx.map((c) => c.id), etiquetas: est.ctx.map((c) => c.txt) });
      t.value = ''; await cargar();
    } catch (e) { aviso(e.message, true); }
  }

  window.p2chat = {
    abrir, cerrar,
    pendientes: (presId) => { if (cuentas.pres !== presId) { precargar(presId); return 0; } return cuentas.n; },
    deP: (paId) => cuentas.por[paId] || 0,
  };
  // si el presupuesto ya está pintado, que salgan los botones
  setTimeout(() => window.p2app?.pintar(), 0);
})();
