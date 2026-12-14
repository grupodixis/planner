/* 💡 Mejoras y errores: lo que reporta la gente (con captura) y los fallos que la app apunta sola.
   Quien gestiona cambia estado, prioridad y nota; al quedar hecho o descartado, a quien lo reportó le llega un aviso. */
(async () => {
  'use strict';
  let yo; try { yo = await window.s360.api('GET', '/api/me'); } catch { return; }
  window.s360.iniciar(yo);
  const { api, aviso } = window.s360;
  const caja = document.getElementById('panel-mj');
  const el = (t, a = {}, ...h) => { const n = document.createElement(t); for (const [k, v] of Object.entries(a)) { if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else if (k === 'value') n.value = v; else if (v != null && v !== false) n.setAttribute(k, v === true ? '' : v); } n.append(...h.flat(Infinity).filter((x) => x != null && x !== false)); return n; };
  const ESTADOS = [['nuevo', '🆕 Nuevo'], ['revisando', '🔎 Revisando'], ['planificado', '🗓 Planificado'], ['hecho', '✔ Hecho'], ['descartado', '✗ Descartado']];
  const ESTADO = Object.fromEntries(ESTADOS);
  const ORIGEN = { usuario: '', navegador: '⚙ apuntado solo (navegador)', servidor: '⚙ apuntado solo (servidor)' };
  const fecha = (f) => new Date(f).toLocaleString('es-ES', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const q = new URLSearchParams(location.search);
  const est = { estado: 'abiertos', tipo: '', sel: Number(q.get('id')) || null, lista: [] };

  const selEstado = el('select', { 'aria-label': 'Estado', onchange: () => { est.estado = selEstado.value; cargar(); } },
    el('option', { value: 'abiertos' }, 'Abiertos'), ...ESTADOS.map(([k, t]) => el('option', { value: k }, t)), el('option', { value: '' }, 'Todos'));
  const selTipo = el('select', { 'aria-label': 'Tipo', onchange: () => { est.tipo = selTipo.value; cargar(); } },
    el('option', { value: '' }, 'Todo'), el('option', { value: 'mejora' }, '💡 Mejoras'), el('option', { value: 'error' }, '🐞 Errores reportados'), el('option', { value: 'auto' }, '⚙ Fallos apuntados solos'));
  const lista = el('div', { class: 'mj-lista' });
  const det = el('section', { class: 'mj-det' }, el('p', { class: 'ayuda' }, 'Elige un reporte.'));
  caja.replaceChildren(el('h2', {}, '💡 Mejoras y errores'),
    el('p', { class: 'ayuda' }, 'Lo que cuenta la gente desde el botón 💡 (ordenador) o «Yo › Mejora o error» (móvil), con la captura de su pantalla, y los fallos que Planéalo apunta solo. Trátalos con Claude: «mira las mejoras abiertas».'),
    el('div', { class: 'mj-filtros' }, selEstado, selTipo), el('div', { class: 'mj' }, lista, det));

  async function cargar() {
    const d = await api('GET', `/api/mejoras?estado=${encodeURIComponent(est.estado)}&tipo=${encodeURIComponent(est.tipo)}`);
    if (!d.gestiona) { caja.replaceChildren(el('p', {}, 'Esta pantalla es para quien gestiona las mejoras. Tus reportes los ves en el botón 💡 › Mis reportes.')); return; }
    est.lista = d.mejoras;
    lista.replaceChildren(...(d.mejoras.length ? d.mejoras.map((m) => el('button', { type: 'button', class: `mj-fila ${['hecho', 'descartado'].includes(m.estado) ? 'cerrado' : ''}`, 'aria-current': String(m.id === est.sel), onclick: () => ver(m.id) },
      el('div', {}, el('b', {}, `${m.tipo === 'error' ? '🐞' : '💡'} ${m.codigo} `), m.titulo),
      el('p', { class: 'ayuda' }, [ESTADO[m.estado], m.prioridad === 'alta' ? '⚠ alta' : null, m.origen === 'usuario' ? m.nombre_usuario : ORIGEN[m.origen], m.veces > 1 ? `${m.veces} veces` : null, m.capturas ? `📷 ${m.capturas}` : null, fecha(m.ultima)].filter(Boolean).join(' · '))))
      : [el('p', { class: 'ayuda' }, 'Nada por aquí.')]));
    if (est.sel) ver(est.sel, true);
  }

  async function ver(id, sinMarcar) {
    est.sel = id;
    if (!sinMarcar) history.replaceState(null, '', `?id=${id}`);
    lista.querySelectorAll('.mj-fila').forEach((b, i) => b.setAttribute('aria-current', String(est.lista[i]?.id === id)));
    let m; try { m = await api('GET', `/api/mejoras/${id}`); } catch (e) { det.replaceChildren(el('p', { class: 'ayuda' }, e.message)); return; }
    const sEst = el('select', {}, ESTADOS.map(([k, t]) => el('option', { value: k, ...(k === m.estado ? { selected: true } : {}) }, t)));
    const sPri = el('select', {}, ['baja', 'normal', 'alta'].map((k) => el('option', { value: k, ...(k === m.prioridad ? { selected: true } : {}) }, k)));
    const sTipo = el('select', {}, [['mejora', '💡 Mejora'], ['error', '🐞 Error']].map(([k, t]) => el('option', { value: k, ...(k === m.tipo ? { selected: true } : {}) }, t)));
    const nota = el('textarea', { placeholder: 'Qué se ha hecho, o por qué no (lo verá quien lo reportó)', value: m.nota || '' });
    const guardar = el('button', { type: 'button', class: 'primario', onclick: async () => {
      guardar.disabled = true;
      try { await api('PATCH', `/api/mejoras/${id}`, { estado: sEst.value, prioridad: sPri.value, tipo: sTipo.value, nota: nota.value }); aviso('Guardado'); await cargar(); }
      catch (e) { aviso(e.message); } guardar.disabled = false;
    } }, 'Guardar');
    const c = m.contexto || {};
    det.replaceChildren(
      el('h3', {}, `${m.tipo === 'error' ? '🐞' : '💡'} ${m.codigo} · ${m.titulo}`),
      el('p', { class: 'ayuda' }, [m.origen === 'usuario' ? `De ${m.nombre_usuario || '—'}` : ORIGEN[m.origen], `el ${fecha(m.creado)}`, m.veces > 1 ? `${m.veces} veces (última ${fecha(m.ultima)})` : null, m.pagina ? el('a', { href: m.pagina }, m.pagina) : null].filter(Boolean).flatMap((x, i) => (i ? [' · ', x] : [x]))),
      m.texto ? el('p', { style: 'white-space:pre-wrap' }, m.texto) : null,
      ...(m.capturas || []).map((a) => (a.tipo.startsWith('image/') ? el('a', { href: `/api/archivos/${a.id}`, target: '_blank' }, el('img', { src: `/api/archivos/${a.id}`, alt: a.nombre || 'captura' })) : el('p', {}, el('a', { href: `/api/archivos/${a.id}`, target: '_blank' }, `📎 ${a.nombre || 'archivo'}`)))),
      el('div', { class: 'mj-campos' }, el('label', {}, 'Estado ', sEst), el('label', {}, 'Prioridad ', sPri), el('label', {}, 'Tipo ', sTipo)),
      el('div', { class: 'mj-campos' }, nota), el('div', { class: 'mj-campos' }, guardar,
        el('button', { type: 'button', class: 'ghost', style: 'margin-left:auto', onclick: async () => {
          if (!confirm(`¿Borrar ${m.codigo} y sus capturas? No se puede deshacer.`)) return;
          try { await api('DELETE', `/api/mejoras/${id}`); aviso(`${m.codigo} borrado`); est.sel = null; history.replaceState(null, '', location.pathname); det.replaceChildren(el('p', { class: 'ayuda' }, 'Elige un reporte.')); await cargar(); }
          catch (e) { aviso(e.message); }
        } }, '🗑 Borrar')),
      el('details', {}, el('summary', {}, 'Datos técnicos'), el('pre', {}, JSON.stringify(c, null, 1))));
  }

  cargar().catch((e) => aviso(e.message));
})();
