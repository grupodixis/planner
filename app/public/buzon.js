/* 📬 Correo: las cuentas de la empresa como un programa de correo (carpetas, lista, lectura, redactar, responder,
   responder a todos, reenviar, mover, eliminar, buscar) y el 📊 monitor de lo que entra y qué ha hecho Planéalo. */
(() => {
  'use strict';
  const { el, toast, api } = window.fichas;
  const $ = (s) => document.querySelector(s);
  const q0 = new URLSearchParams(location.search);
  const est = { cuentas: [], b: q0.get('b') ? Number(q0.get('b')) : null, carpeta: q0.get('carpeta') || 'INBOX', vista: q0.get('b') ? 'correo' : 'monitor',
    pag: 1, q: '', solo: '', sel: new Set(), abierto: null, carpetas: {}, tipos: {} };
  const ESTADO_PL = { nuevo: ['⏳ En cola', 'a'], analizando: ['⏳ Leyéndolo la IA', 'a'], revisar: ['✔ Leído · por revisar', 'v'], sin_asignar: ['✔ Leído · sin asignar', 'a'], clasificado: ['✔ Procesado', 'v'], hecho: ['✔ Hecho', 'v'], descartado: ['Descartado', ''], error: ['⚠ Error', 'r'], cuarentena: ['🛡 Cuarentena', 'r'] };
  const ICONO = { '\\Inbox': '📥', '\\Sent': '📤', '\\Drafts': '📝', '\\Trash': '🗑', '\\Junk': '🚫', '\\Archive': '🗄' };
  const NOMBRE_ESP = { '\\Inbox': 'Bandeja de entrada', '\\Sent': 'Enviados', '\\Drafts': 'Borradores', '\\Trash': 'Papelera', '\\Junk': 'Spam', '\\Archive': 'Archivo' };
  const nombreCarpeta = (f) => (f.ruta === 'INBOX' ? 'Bandeja de entrada' : f.nivel === 0 && NOMBRE_ESP[f.especial] ? NOMBRE_ESP[f.especial] : f.nombre);
  const fecha = (f) => { if (!f) return ''; const d = new Date(f); const hoy = new Date(); return d.toDateString() === hoy.toDateString() ? d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: d.getFullYear() === hoy.getFullYear() ? undefined : '2-digit' }); };
  const fechaLarga = (f) => (f ? new Date(f).toLocaleString('es-ES', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
  const persona = (p) => (p ? (p.nombre ? `${p.nombre} <${p.email}>` : p.email) : '');
  const corto = (p) => (p ? p.nombre || p.email : '');
  const kb = (n) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
  const marcarUrl = () => { const p = new URLSearchParams(); if (est.vista === 'correo' && est.b) { p.set('b', est.b); p.set('carpeta', est.carpeta); } history.replaceState(null, '', `${location.pathname}${p.toString() ? `?${p}` : ''}`); };
  const chipPl = (pl) => {
    if (!pl) return el('span', { class: 'bz-pl no', title: 'Planéalo no lo ha procesado' }, '— sin procesar');
    const [t, c] = ESTADO_PL[pl.estado] || [pl.estado, ''];
    return el('span', { class: `bz-pl ${c}`, title: pl.error || pl.resumen || '' }, `${t}${pl.tipo && est.tipos[pl.tipo] ? ` · ${est.tipos[pl.tipo]}` : ''}`);
  };

  async function unirAPeticion(m) {
    let d; try { d = await api('GET', `/api/correo/${m.planealo.id}/destinos`); } catch (e) { return toast(e.message, true); }
    if (!d.sps.length) return toast('No hay peticiones de precio abiertas', true);
    const v = await window.s360.preguntar('¿A qué petición contesta?', 'Primero las de este proveedor. La IA lo vuelve a leer con sus líneas y queda para revisar en Compras; Planéalo aprende esta dirección.',
      [...d.sps.slice(0, 10).map((s, i) => ({ valor: String(i), texto: `${s.codigo} · ${s.proveedor}${s.suyo ? ' ★' : ''}${s.que ? ` — ${String(s.que).slice(0, 60)}` : ''}` })), { valor: null, texto: 'Cancelar', clase: 'ghost' }]);
    if (v == null) return;
    try { await api('POST', `/api/correo/${m.planealo.id}/asignar`, { sp_id: d.sps[Number(v)].sp_id, tipo: 'oferta' }); toast('Unido: la IA lo lee con las líneas de la petición'); setTimeout(() => leer(m.uid, { sinMarcar: true }), 3000); }
    catch (e) { toast(e.message, true); }
  }

  /* ---------- cuentas y carpetas (columna izquierda) ---------- */
  async function pintarCuentas() {
    const caja = $('#bz-cuentas');
    caja.replaceChildren(
      el('button', { type: 'button', class: `bz-nuevo primario`, disabled: !est.b, onclick: () => redactar({}) }, '✏️ Redactar'),
      el('button', { type: 'button', class: `bz-mon ${est.vista === 'monitor' ? 'activo' : ''}`, onclick: () => { est.vista = 'monitor'; est.abierto = null; ir(); } }, '📊 Monitor'),
      ...est.cuentas.map((c) => el('div', { class: 'bz-cuenta' },
        el('button', { type: 'button', class: `bz-cuenta-cab ${est.b === c.id ? 'activo' : ''}`, title: c.direccion, onclick: async () => { est.b = c.id; est.carpeta = 'INBOX'; est.vista = 'correo'; est.pag = 1; est.abierto = null; await cargarCarpetas(c.id); ir(); } },
          el('b', {}, c.nombre || c.direccion), el('small', {}, c.direccion)),
        est.b === c.id && est.carpetas[c.id] ? el('ul', { class: 'bz-carpetas' }, est.carpetas[c.id].map((f) => el('li', {
          class: `${est.vista === 'correo' && est.carpeta === f.ruta ? 'activo' : ''}`, style: `padding-left:${8 + f.nivel * 12}px`,
          onclick: () => { est.carpeta = f.ruta; est.vista = 'correo'; est.pag = 1; est.abierto = null; est.sel.clear(); ir(); },
          ondragover: (ev) => ev.preventDefault(), ondrop: (ev) => { ev.preventDefault(); const uids = JSON.parse(ev.dataTransfer.getData('text/uids') || '[]'); if (uids.length && f.ruta !== est.carpeta) mover(uids, f.ruta); } },
        `${ICONO[f.especial] || (f.ruta === 'INBOX' ? '📥' : '📁')} ${nombreCarpeta(f)}`, f.sin_leer ? el('span', { class: 'bz-n' }, String(f.sin_leer)) : null))) : null)));
  }
  async function cargarCarpetas(b) {
    try { est.carpetas[b] = await api('GET', `/api/webmail/${b}/carpetas`); } catch (e) { toast(e.message, true); est.carpetas[b] = []; }
  }

  async function ir() {
    marcarUrl(); pintarCuentas();
    if (est.vista === 'monitor') { $('#bz-lista').hidden = true; $('#bz-leer').classList.add('ancho'); $('#bz-leer').replaceChildren(await vistaMonitor()); return; }
    $('#bz-lista').hidden = false; $('#bz-leer').classList.remove('ancho');
    await pintarLista();
    if (est.abierto) await leer(est.abierto.uid, { sinMarcar: true }); else $('#bz-leer').replaceChildren(el('p', { class: 'ayuda bz-vacio' }, 'Elige un correo para leerlo.'));
  }

  /* ---------- 📊 Monitor ---------- */
  async function vistaMonitor() {
    const d = await api('GET', `/api/webmail/monitor${est.filtroMon ? `?estado=${est.filtroMon}` : ''}`);
    est.tipos = d.tipos || {};
    const ESTB = { escuchando: ['● Conectada', 'v'], error: ['● Error', 'r'], parado: ['○ Parada', ''], sin_clave: ['○ Sin contraseña', 'a'] };
    const tarjeta = (c) => {
      const [t, k] = ESTB[c.estado] || [c.estado || '—', ''];
      const sinProc = el('div', { class: 'bz-sinproc' });
      return el('div', { class: 'bz-tarj' },
        el('div', { class: 'bz-fila' }, el('b', {}, c.nombre || c.direccion), el('span', { class: `bz-pl ${k}` }, t)),
        el('small', { class: 'ayuda' }, `${c.direccion} · ${c.uso || 'compras'}${c.salida ? ' · con salida' : ' · sin salida'}`),
        c.ultimo_error && c.estado === 'error' ? el('div', { class: 'bz-pl r' }, c.ultimo_error) : null,
        el('div', { class: 'bz-cifras' },
          el('div', {}, el('b', {}, String(c.hoy)), el('small', {}, 'entrados 24 h')),
          el('div', {}, el('b', {}, String(c.hoy_procesados)), el('small', {}, 'procesados 24 h')),
          el('div', { class: c.pendientes ? 'a' : '' }, el('b', {}, String(c.pendientes)), el('small', {}, 'en cola')),
          el('div', { class: c.errores ? 'r' : '' }, el('b', {}, String(c.errores)), el('small', {}, 'con error'))),
        el('small', { class: 'ayuda' }, `Último correo: ${c.ultimo_entrado ? fechaLarga(c.ultimo_entrado) : '—'}${c.conectado_en ? ` · conectada desde ${fechaLarga(c.conectado_en)}` : ''}`),
        el('div', { class: 'bz-fila' },
          el('button', { type: 'button', class: 'ghost mini', onclick: async () => { est.b = c.id; est.vista = 'correo'; est.carpeta = 'INBOX'; await cargarCarpetas(c.id); ir(); } }, 'Abrir la cuenta →'),
          el('button', { type: 'button', class: 'ghost mini', title: 'Compara la bandeja de los últimos 7 días con lo que tiene Planéalo', onclick: async (ev) => {
            ev.target.disabled = true; sinProc.replaceChildren(el('small', {}, 'Mirando la bandeja…'));
            try {
              const r = await api('GET', `/api/webmail/${c.id}/sin-procesar?dias=7`);
              sinProc.replaceChildren(r.sin_procesar.length ? el('div', {}, el('b', {}, `${r.sin_procesar.length} de ${r.total} correos de los últimos 7 días sin procesar:`),
                el('ul', {}, r.sin_procesar.slice(0, 15).map((m) => el('li', {}, `${fecha(m.fecha)} · ${corto(m.de)} · ${m.asunto || ''} `,
                  el('button', { type: 'button', class: 'ghost mini', onclick: async (e2) => { e2.target.disabled = true; try { await api('POST', `/api/webmail/${c.id}/procesar`, { carpeta: r.carpeta, uid: m.uid }); toast('Enviado a procesar'); e2.target.textContent = '✔'; } catch (e) { toast(e.message, true); } } }, 'Procesar'))))) : el('small', { class: 'bz-pl v' }, `✔ Los ${r.total} correos de los últimos 7 días están procesados`));
            } catch (e) { sinProc.replaceChildren(el('small', { class: 'bz-pl r' }, e.message)); }
            ev.target.disabled = false;
          } }, '🔎 ¿Hay algo sin procesar?')),
        sinProc);
    };
    const chip = (k, t) => el('button', { type: 'button', class: `fc-filtro ${(est.filtroMon || '') === k ? 'on' : ''}`, onclick: () => { est.filtroMon = k; ir(); } }, t);
    const caja = el('div', { class: 'bz-monitor' },
      el('div', { class: 'fc-cab' }, el('h2', {}, '📊 Monitor del correo'), el('span', { class: 'ayuda' }, ' · se actualiza solo cada 30 s'), el('span', { style: 'flex:1' }),
        el('a', { class: 'boton ghost mini', href: '/correo.html' }, '✉ Correo entrante (lo que lee la IA) →')),
      el('div', { class: 'bz-tarjetas' }, d.cuentas.map(tarjeta)),
      el('h3', {}, 'Lo último que ha entrado'),
      el('div', { class: 'fc-filtros' }, chip('', 'Todo'), chip('pendiente', '⏳ En cola'), chip('error', '⚠ Con error')),
      el('table', { class: 'fc-tabla bz-mon-tabla' },
        el('thead', {}, el('tr', {}, ['Entró', 'Cuenta', 'De', 'Asunto', 'Planéalo', ''].map((h) => el('th', {}, h)))),
        el('tbody', {}, d.correos.map((c) => el('tr', {},
          el('td', { title: `Recibido ${fechaLarga(c.fecha)}${c.analizado_en ? ` · procesado ${fechaLarga(c.analizado_en)}` : ''}` }, fecha(c.creado)),
          el('td', {}, (d.cuentas.find((x) => x.id === c.buzon_id) || {}).nombre || '—'),
          el('td', { title: c.de_email || '' }, c.de_nombre || c.de_email || ''),
          el('td', {}, c.asunto || ''),
          el('td', {}, chipPl({ estado: c.estado, tipo: c.tipo, resumen: c.resumen, error: c.error }), c.resumen ? el('div', { class: 'ayuda bz-res' }, c.resumen) : null, c.error ? el('div', { class: 'bz-pl r' }, c.error) : null),
          el('td', { class: 'n' }, el('a', { class: 'boton ghost mini', href: `/correo.html?id=${c.id}` }, 'Ver')))))));
    clearTimeout(est.relojMon);
    est.relojMon = setTimeout(() => { if (est.vista === 'monitor' && document.body.contains(caja)) ir(); }, 30000);
    return caja;
  }

  /* ---------- lista ---------- */
  async function pintarLista() {
    const caja = $('#bz-lista');
    const f = (est.carpetas[est.b] || []).find((x) => x.ruta === est.carpeta);
    const buscar = el('input', { type: 'search', placeholder: 'Buscar en esta carpeta (asunto, remitente, texto)…', value: est.q });
    buscar.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { est.q = buscar.value.trim(); est.pag = 1; pintarLista(); } });
    caja.replaceChildren(el('div', { class: 'bz-lista-cab' }, el('h2', {}, f ? nombreCarpeta(f) : est.carpeta), buscar), el('p', { class: 'ayuda' }, 'Cargando…'));
    let d;
    try { d = await api('GET', `/api/webmail/${est.b}/lista?carpeta=${encodeURIComponent(est.carpeta)}&pag=${est.pag}&q=${encodeURIComponent(est.q)}&solo=${est.solo}`); }
    catch (e) { caja.lastChild.replaceWith(el('p', { class: 'bz-pl r' }, e.message)); return; }
    est.lista = d.mensajes;
    const paginas = Math.max(1, Math.ceil(d.total / d.por_pagina));
    const selAcc = el('div', { class: 'bz-acc' },
      el('label', { class: 'fc-chk', title: 'Seleccionar todos' }, el('input', { type: 'checkbox', checked: est.sel.size && est.sel.size === d.mensajes.length, onchange: (ev) => { est.sel = new Set(ev.target.checked ? d.mensajes.map((m) => m.uid) : []); pintarLista(); } })),
      est.sel.size ? [
        el('button', { type: 'button', class: 'ghost mini', onclick: () => marcar([...est.sel], { leido: true }) }, 'Leído'),
        el('button', { type: 'button', class: 'ghost mini', onclick: () => marcar([...est.sel], { leido: false }) }, 'No leído'),
        el('button', { type: 'button', class: 'ghost mini', onclick: () => eliminar([...est.sel]) }, '🗑 Eliminar'),
        selectMover((dest) => mover([...est.sel], dest)),
        el('small', { class: 'ayuda' }, `${est.sel.size} seleccionado(s)`)]
        : [el('select', { onchange: (ev) => { est.solo = ev.target.value; est.pag = 1; pintarLista(); } },
          [['', 'Todos'], ['no_leidos', 'No leídos'], ['destacados', 'Destacados']].map(([k, t]) => el('option', { value: k, selected: est.solo === k }, t))),
        el('button', { type: 'button', class: 'ghost mini', title: 'Actualizar', onclick: async () => { await cargarCarpetas(est.b); pintarCuentas(); pintarLista(); } }, '↻')],
      el('span', { style: 'flex:1' }),
      el('small', { class: 'ayuda' }, d.total ? `${(est.pag - 1) * d.por_pagina + 1}–${Math.min(est.pag * d.por_pagina, d.total)} de ${d.total}` : ''),
      el('button', { type: 'button', class: 'ghost mini', disabled: est.pag <= 1, onclick: () => { est.pag--; pintarLista(); } }, '‹'),
      el('button', { type: 'button', class: 'ghost mini', disabled: est.pag >= paginas, onclick: () => { est.pag++; pintarLista(); } }, '›'));
    caja.replaceChildren(el('div', { class: 'bz-lista-cab' }, el('h2', {}, f ? nombreCarpeta(f) : est.carpeta), buscar), selAcc,
      d.mensajes.length ? el('ul', { class: 'bz-msgs' }, d.mensajes.map((m) => el('li', {
        class: `${m.leido ? '' : 'no-leido'} ${est.abierto?.uid === m.uid ? 'activo' : ''}`, draggable: 'true',
        ondragstart: (ev) => ev.dataTransfer.setData('text/uids', JSON.stringify(est.sel.has(m.uid) ? [...est.sel] : [m.uid])),
        onclick: (ev) => { if (ev.target.closest('input,button')) return; leer(m.uid); } },
      el('input', { type: 'checkbox', checked: est.sel.has(m.uid), onchange: (ev) => { if (ev.target.checked) est.sel.add(m.uid); else est.sel.delete(m.uid); pintarLista(); } }),
      el('button', { type: 'button', class: `bz-estrella ${m.destacado ? 'si' : ''}`, title: 'Destacar', onclick: () => marcar([m.uid], { destacado: !m.destacado }) }, m.destacado ? '★' : '☆'),
      el('div', { class: 'bz-msg' },
        el('div', { class: 'bz-fila' }, el('b', { class: 'bz-de' }, /\\Sent/.test(f?.especial || '') ? `Para: ${m.para.map(corto).join(', ')}` : corto(m.de[0])), el('span', { style: 'flex:1' }),
          m.adjuntos ? el('span', { title: 'Con adjuntos' }, '📎') : null, m.respondido ? el('span', { title: 'Respondido' }, '↩') : null, el('small', {}, fecha(m.fecha))),
        el('div', { class: 'bz-asunto' }, m.asunto),
        est.carpeta === 'INBOX' || m.planealo ? chipPl(m.planealo) : null))))
        : el('p', { class: 'ayuda bz-vacio' }, est.q ? 'Nada con esa búsqueda.' : 'Carpeta vacía.'));
  }
  function selectMover(fn) {
    return el('select', { class: 'mini', onchange: (ev) => { if (ev.target.value) fn(ev.target.value); } }, el('option', { value: '' }, 'Mover a…'),
      (est.carpetas[est.b] || []).filter((f) => f.ruta !== est.carpeta).map((f) => el('option', { value: f.ruta }, f.nivel === 0 ? nombreCarpeta(f) : f.ruta)));
  }
  async function marcar(uids, b) { try { await api('POST', `/api/webmail/${est.b}/marcar`, { carpeta: est.carpeta, uids, ...b }); est.sel.clear(); await cargarCarpetas(est.b); pintarCuentas(); pintarLista(); } catch (e) { toast(e.message, true); } }
  async function mover(uids, destino) {
    try { await api('POST', `/api/webmail/${est.b}/mover`, { carpeta: est.carpeta, uids, destino }); toast(`Movido a ${destino}`); est.sel.clear(); if (uids.includes(est.abierto?.uid)) { est.abierto = null; $('#bz-leer').replaceChildren(); } await cargarCarpetas(est.b); pintarCuentas(); pintarLista(); } catch (e) { toast(e.message, true); }
  }
  async function eliminar(uids) {
    try {
      let r;
      try { r = await api('POST', `/api/webmail/${est.b}/eliminar`, { carpeta: est.carpeta, uids }); }
      catch (e) {
        if (!/para siempre/.test(e.message)) throw e;
        if (!confirm(`${uids.length > 1 ? `Estos ${uids.length} correos están` : 'Este correo está'} en la papelera: se borrará${uids.length > 1 ? 'n' : ''} para siempre. ¿Seguro?`)) return;
        r = await api('POST', `/api/webmail/${est.b}/eliminar`, { carpeta: est.carpeta, uids, definitivo: true });
      }
      toast(r.papelera ? 'A la papelera' : 'Eliminado para siempre'); est.sel.clear();
      if (uids.includes(est.abierto?.uid)) { est.abierto = null; $('#bz-leer').replaceChildren(); }
      await cargarCarpetas(est.b); pintarCuentas(); pintarLista();
    } catch (e) { toast(e.message, true); }
  }

  /* ---------- leer ---------- */
  async function leer(uid, { sinMarcar = false, imagenes = false } = {}) {
    const caja = $('#bz-leer');
    caja.replaceChildren(el('p', { class: 'ayuda bz-vacio' }, 'Abriendo…'));
    let m;
    try { m = await api('GET', `/api/webmail/${est.b}/mensaje?carpeta=${encodeURIComponent(est.carpeta)}&uid=${uid}${imagenes ? '&imagenes=1' : ''}`); }
    catch (e) { caja.replaceChildren(el('p', { class: 'bz-pl r' }, e.message)); return; }
    est.abierto = m;
    const li = est.lista?.find((x) => x.uid === uid); if (li) li.leido_antes = li.leido; if (li && !li.leido && !sinMarcar) { li.leido = true; document.querySelectorAll('.bz-msgs li.activo').forEach((x) => x.classList.remove('activo')); }
    document.querySelectorAll('.bz-msgs li').forEach((x, i) => x.classList.toggle('activo', est.lista?.[i]?.uid === uid));
    document.querySelectorAll('.bz-msgs li.activo').forEach((x) => x.classList.remove('no-leido'));
    const marco = el('iframe', { class: 'bz-marco', sandbox: 'allow-same-origin allow-popups allow-popups-to-escape-sandbox', referrerpolicy: 'no-referrer', title: 'Contenido del correo' });
    if (m.html) marco.srcdoc = m.html;
    const cuerpo = m.html ? marco : el('pre', { class: 'bz-texto' }, m.texto || '(sin texto)');
    if (m.html) marco.addEventListener('load', () => { try { marco.style.height = `${Math.min(4000, marco.contentDocument?.body?.scrollHeight + 30 || 600)}px`; } catch { marco.style.height = '600px'; } });
    const conv = el('div', { class: 'bz-conv' });
    const ids = [m.mid, m.en_respuesta_a, ...m.referencias].filter(Boolean);
    if (ids.length) api('GET', `/api/webmail/${est.b}/conversacion?carpeta=${encodeURIComponent(est.carpeta)}&ids=${encodeURIComponent([...new Set(ids)].join(' '))}`).then((l) => {
      const otros = l.filter((x) => x.mid !== m.mid);
      if (otros.length) conv.replaceChildren(el('details', { open: true }, el('summary', {}, `💬 Conversación (${l.length} correos)`),
        el('ul', {}, l.map((x) => el('li', { class: x.mid === m.mid ? 'activo' : '', onclick: () => { if (x.mid === m.mid) return; est.carpeta = x.carpeta; est.pag = 1; pintarCuentas(); pintarLista(); leer(x.uid); } },
          el('small', {}, fecha(x.fecha)), ' ', el('b', {}, corto(x.de[0])), ` — ${x.asunto || ''}`, x.carpeta !== est.carpeta ? el('small', { class: 'ayuda' }, ` · ${nombreCarpeta((est.carpetas[est.b] || []).find((c) => c.ruta === x.carpeta) || { ruta: x.carpeta, nombre: x.carpeta })}`) : null)))));
    }).catch(() => {});
    const cuentaYo = (est.cuentas.find((c) => c.id === est.b) || {}).direccion || '';
    caja.replaceChildren(...[
      el('div', { class: 'bz-leer-acc' },
        el('button', { type: 'button', class: 'primario', onclick: () => redactar({ modo: 'responder', m }) }, '↩ Responder'),
        el('button', { type: 'button', class: 'ghost', onclick: () => redactar({ modo: 'todos', m, yo: cuentaYo }) }, '↩↩ A todos'),
        el('button', { type: 'button', class: 'ghost', onclick: () => redactar({ modo: 'reenviar', m }) }, '↪ Reenviar'),
        el('span', { style: 'flex:1' }),
        el('button', { type: 'button', class: 'ghost mini', onclick: () => marcar([m.uid], { leido: false }) }, 'No leído'),
        selectMover((dest) => mover([m.uid], dest)),
        el('button', { type: 'button', class: 'ghost mini', title: 'Eliminar', onclick: () => eliminar([m.uid]) }, '🗑')),
      el('h2', { class: 'bz-tit' }, m.asunto),
      el('div', { class: 'bz-cab' },
        el('div', {}, el('b', {}, persona(m.de[0]))),
        el('div', { class: 'ayuda' }, `Para: ${m.para.map(persona).join(', ')}`), m.cc.length ? el('div', { class: 'ayuda' }, `CC: ${m.cc.map(persona).join(', ')}`) : null,
        el('div', { class: 'ayuda' }, fechaLarga(m.fecha))),
      el('div', { class: 'bz-pl-caja' }, el('b', {}, 'Planéalo: '), chipPl(m.planealo), m.planealo?.resumen ? el('span', { class: 'ayuda' }, ` ${m.planealo.resumen}`) : null,
        m.planealo ? el('a', { class: 'boton ghost mini', href: `/correo.html?id=${m.planealo.id}` }, 'Ver en Correo entrante →') : null,
        // unir a mano con la petición de precio que contesta (si Planéalo no lo ha hecho: otra dirección, sin el código…)
        m.planealo && !['nuevo', 'analizando'].includes(m.planealo.estado) && ['oferta', 'otro', 'consulta', 'confirmacion_pedido'].includes(m.planealo.tipo || 'otro')
          ? el('button', { type: 'button', class: 'ghost mini', title: '¿Es la respuesta a una petición de precio? Únelo a ella', onclick: () => unirAPeticion(m) }, '📎 Es respuesta a una petición…') : null,
        !m.planealo || ['error'].includes(m.planealo.estado) ? el('button', { type: 'button', class: 'ghost mini', title: 'Que la IA de Planéalo lo lea y lo lleve a su sitio (oferta, factura, petición…)', onclick: async (ev) => {
          ev.target.disabled = true; try { const r = await api('POST', `/api/webmail/${est.b}/procesar`, { carpeta: est.carpeta, uid: m.uid }); toast(r.ya_estaba ? 'Planéalo ya lo tenía' : 'Enviado a procesar'); setTimeout(() => leer(m.uid, { sinMarcar: true }), 2500); } catch (e) { toast(e.message, true); ev.target.disabled = false; }
        } }, '⚙ Procesar con Planéalo') : null),
      m.seguridad ? el('div', { class: `co-seg ${m.seguridad.nivel}` },
        el('b', {}, m.seguridad.nivel === 'peligroso' ? '🛡 Correo peligroso: no abras sus adjuntos ni sus enlaces' : '⚠ Correo sospechoso: compruébalo con quien lo envía antes de fiarte'),
        el('ul', {}, m.seguridad.motivos.map((x) => el('li', {}, x)))) : null,
      conv,
      m.imagenes_bloqueadas ? el('div', { class: 'bz-aviso' }, `🖼 ${m.imagenes_bloqueadas} imagen(es) de fuera bloqueadas (así el remitente no sabe que lo has abierto). `,
        el('button', { type: 'button', class: 'ghost mini', onclick: () => leer(m.uid, { sinMarcar: true, imagenes: true }) }, 'Mostrar imágenes')) : null,
      m.adjuntos.length ? el('div', { class: 'bz-adj' }, m.adjuntos.map((a) => {
        const sg = a.seguridad || { nivel: 'ok', motivos: [] };
        const url = `/api/webmail/${est.b}/adjunto?carpeta=${encodeURIComponent(est.carpeta)}&uid=${m.uid}&i=${a.i}`;
        if (sg.nivel === 'ok') return el('a', { class: 'boton ghost mini', href: `${url}${/pdf|image|text\/plain/.test(a.tipo) ? '&ver=1' : ''}`, target: '_blank', rel: 'noopener' }, `📎 ${a.nombre} · ${kb(a.bytes)}`);
        return el('button', { type: 'button', class: `ghost mini bz-adj-${sg.nivel}`, title: sg.motivos.join('\n'), onclick: () => {
          if (sg.nivel === 'peligroso') {
            if (!window.s360.tiene('usuarios')) return toast(`Adjunto bloqueado por seguridad: ${sg.motivos.join(' · ')}`, true);
            if (!confirm(`🛡 Adjunto bloqueado: ${sg.motivos.join(' · ')}\n\nDescárgalo solo si lo has comprobado con quien lo envía. ¿Descargar igualmente?`)) return;
            location.href = `${url}&forzar=1`; return;
          }
          if (confirm(`⚠ Cuidado con este adjunto: ${sg.motivos.join(' · ')}\n\n¿Descargarlo?`)) location.href = url;
        } }, `${sg.nivel === 'peligroso' ? '🛡' : '⚠'} ${a.nombre} · ${kb(a.bytes)}`);
      })) : null,
      cuerpo].filter(Boolean));
    if (li && !li.leido_antes) { li.leido_antes = true; cargarCarpetas(est.b).then(pintarCuentas); }
  }

  /* ---------- redactar / responder / reenviar ---------- */
  function citar(m) {
    return `\n\n\nEl ${fechaLarga(m.fecha)}, ${persona(m.de[0])} escribió:\n${String(m.texto || '').split('\n').map((l) => `> ${l}`).join('\n')}`;
  }
  function redactar({ modo = 'nuevo', m = null, yo = '' }) {
    if (!est.b) return toast('Elige antes una cuenta', true);
    const cuenta = est.cuentas.find((c) => c.id === est.b);
    if (!cuenta?.salida) toast('Esta cuenta no tiene salida configurada: el envío fallará', true);
    const re = (s) => (/^(re|rv|fw|fwd):/i.test(s || '') ? s : `Re: ${s || ''}`);
    let para = ''; let cc = ''; let asunto = ''; let cuerpo = '';
    if (m && modo !== 'reenviar') {
      const resp = (m.responder_a.length ? m.responder_a : m.de);
      para = resp.map(persona).join(', ');
      if (modo === 'todos') cc = [...m.para, ...m.cc].filter((p) => p.email && p.email !== yo.toLowerCase() && !resp.some((r) => r.email === p.email)).map(persona).join(', ');
      asunto = re(m.asunto); cuerpo = citar(m);
    } else if (m) {
      asunto = /^(rv|fw|fwd):/i.test(m.asunto) ? m.asunto : `Rv: ${m.asunto}`;
      cuerpo = `\n\n\n---------- Mensaje reenviado ----------\nDe: ${persona(m.de[0])}\nFecha: ${fechaLarga(m.fecha)}\nAsunto: ${m.asunto}\nPara: ${m.para.map(persona).join(', ')}\n\n${m.texto || ''}`;
    }
    const iPara = el('input', { value: para, placeholder: 'correo@ejemplo.es, otro@ejemplo.es' });
    const iCc = el('input', { value: cc }); const iCco = el('input', {});
    const iAs = el('input', { value: asunto });
    const iTx = el('textarea', { rows: 16 }); iTx.value = cuerpo;
    const adj = []; const listaAdj = el('div', { class: 'bz-adj' });
    const pintarAdj = () => listaAdj.replaceChildren(...adj.map((a, i) => el('span', { class: 'boton ghost mini' }, `📎 ${a.nombre}`, el('button', { type: 'button', class: 'p2-x', onclick: () => { adj.splice(i, 1); pintarAdj(); } }, '✕'))),
      ...(modo === 'reenviar' && m?.adjuntos.length ? [el('label', { class: 'fc-chk' }, conAdj, ` Con sus ${m.adjuntos.length} adjunto(s) originales`)] : []));
    const conAdj = el('input', { type: 'checkbox', checked: true });
    const subir = el('input', { type: 'file', multiple: true, hidden: true, onchange: async () => {
      for (const f of subir.files) {
        try { const id = await subirCualquiera(f); adj.push({ id, nombre: f.name }); } catch (e) { toast(`${f.name}: ${e.message}`, true); }
      }
      subir.value = ''; pintarAdj();
    } });
    pintarAdj();
    const dlg = el('dialog', { class: 'bz-redactar' },
      el('div', { class: 'bz-fila' }, el('h3', {}, { nuevo: '✏️ Nuevo correo', responder: '↩ Responder', todos: '↩↩ Responder a todos', reenviar: '↪ Reenviar' }[modo]), el('span', { style: 'flex:1' }), el('small', { class: 'ayuda' }, `Desde ${cuenta?.direccion || ''}`)),
      el('label', {}, 'Para', iPara), el('label', {}, 'CC', iCc), el('details', {}, el('summary', {}, 'CCO'), iCco),
      el('label', {}, 'Asunto', iAs), iTx, listaAdj,
      el('div', { class: 'bz-fila' },
        el('button', { type: 'button', class: 'ghost', onclick: () => subir.click() }, '📎 Adjuntar'), subir,
        el('span', { style: 'flex:1' }),
        el('button', { type: 'button', class: 'ghost', onclick: () => { if (iTx.value.trim() && iTx.value !== cuerpo && !confirm('¿Descartar este correo?')) return; dlg.close(); } }, 'Descartar'),
        el('button', { type: 'button', class: 'primario', onclick: async (ev) => {
          ev.target.disabled = true;
          try {
            const r = await api('POST', `/api/webmail/${est.b}/enviar`, { modo, para: iPara.value, cc: iCc.value, cco: iCco.value, asunto: iAs.value, texto: iTx.value,
              archivo_ids: adj.map((a) => a.id), original: m ? { carpeta: est.carpeta, uid: m.uid } : null, con_adjuntos: conAdj.checked });
            toast(r.enviados ? `Enviado (copia en ${r.enviados})` : 'Enviado'); dlg.close(); await cargarCarpetas(est.b); pintarCuentas(); pintarLista();
          } catch (e) { toast(e.message, true); ev.target.disabled = false; }
        } }, 'Enviar')));
    document.body.append(dlg); dlg.showModal(); dlg.addEventListener('close', () => dlg.remove());
    (modo === 'nuevo' || modo === 'reenviar' ? iPara : iTx).focus();
    if (modo !== 'nuevo' && modo !== 'reenviar') iTx.setSelectionRange(0, 0);
  }
  // cualquier tipo de archivo como adjunto (hasta 10 MB)
  async function subirCualquiera(f) {
    if (f.size > 10 * 1024 * 1024) throw new Error('pasa de 10 MB');
    const r = await fetch('/api/archivos', { method: 'POST', headers: { 'Content-Type': f.type || 'application/octet-stream', 'X-Nombre': encodeURIComponent(f.name), 'X-Adjunto': '1' }, body: f });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'No se pudo subir');
    return d.id;
  }

  (async () => {
    let yo; try { yo = await api('GET', '/api/me'); } catch { location.href = '/login.html'; return; }
    window.s360.iniciar(yo);
    if (!(yo.permisos || []).includes('correo_buzones')) { $('#bz-leer').replaceChildren(el('p', { class: 'ayuda' }, 'Tu usuario no tiene el permiso de Correo (cuentas).')); return; }
    try { est.cuentas = await api('GET', '/api/webmail/cuentas'); } catch (e) { toast(e.message, true); }
    if (est.b) await cargarCarpetas(est.b);
    ir();
  })();
})();
