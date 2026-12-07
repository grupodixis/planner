/* Monitor de agentes de presupuestos: la 🤖 de la cabecera.
   Enseña quién está trabajando (Aparejador, Despiece, Interventor, Proyectista), lo que espera TU respuesta (lista del
   Aparejador, observaciones, plantillas por aprobar, artículos propuestos, partidas listas para componer) y lo último que
   ha terminado. Cada línea lleva a la pantalla donde se atiende. Lo carga comun.js. */
(() => {
  if (document.getElementById('btn-agentes')) return;
  const { api } = window.s360;
  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (v !== false && v != null) n.setAttribute(k, v === true ? '' : v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };
  const salir = document.getElementById('salir');
  if (!salir) return;
  let datos = null; let abierto = false; let temporizador = null;
  const cuenta = el('span', { class: 'agm-n', hidden: true });
  const boton = el('button', { type: 'button', class: 'ghost agm-btn', id: 'btn-agentes', title: 'Agentes de presupuestos', 'aria-label': 'Agentes de presupuestos', 'aria-haspopup': 'true', 'aria-expanded': 'false' }, '🤖', cuenta);
  const panel = el('div', { class: 'agm-panel', role: 'dialog', 'aria-label': 'Agentes de presupuestos', hidden: true });
  salir.before(boton, ' ');
  document.body.append(panel);

  const hace = (t) => { const m = Math.max(0, Math.round((Date.now() - new Date(t)) / 60000)); return m < 1 ? 'ahora' : m < 60 ? `hace ${m} min` : `hace ${Math.round(m / 60)} h`; };
  const fila = (icono, texto, sub, url, clase = '') => el('a', { class: `agm-fila ${clase}`, href: url }, el('span', { class: 'agm-ico' }, icono),
    el('span', {}, el('span', { class: 'agm-txt' }, texto), sub ? el('small', { class: 'agm-sub' }, sub) : null));

  function pintarBoton() {
    const t = datos?.trabajando.length || 0; const p = datos?.tuyo.length || 0;
    boton.classList.toggle('agm-trabaja', t > 0);
    cuenta.hidden = !p; cuenta.textContent = p;
    boton.title = [t ? `${t} agente(s) trabajando` : 'Ningún agente trabajando', p ? `${p} cosa(s) esperan tu respuesta` : ''].filter(Boolean).join(' · ');
  }
  function pintarPanel() {
    if (!datos) return;
    const sec = (titulo, cosas) => [el('h4', {}, titulo), ...(cosas.length ? cosas : [el('p', { class: 'agm-vacio' }, '—')])];
    panel.replaceChildren(...[
      ...sec(`⚙ Trabajando (${datos.trabajando.length})`, datos.trabajando.map((a) => fila('⏳', `${a.agente} · ${a.que}`, `${a.detalle} · ${hace(a.desde)} · ${a.pasos} paso(s)`, a.url, 'agm-vivo'))),
      ...sec(`✋ Esperan tu respuesta (${datos.tuyo.length})`, datos.tuyo.map((x) => fila(x.icono, x.texto, null, x.url, 'agm-tuyo'))),
      ...(datos.recientes.length ? sec('✔ Terminado hace poco', datos.recientes.map((a) => fila(a.ok ? '✔' : '⚠', `${a.agente} · ${a.que}`, `${a.texto}${a.fin ? ` · ${hace(a.fin)}` : ''}`, a.url, a.ok ? '' : 'agm-error'))) : []),
      el('a', { class: 'agm-pie', href: '/presupuestos2.html?agentes=1' }, '⚙ Ajustes de los agentes'),
    ]);
  }
  async function refrescar() {
    clearTimeout(temporizador);
    try { datos = await api('GET', '/api/p2/agentes-monitor'); pintarBoton(); if (abierto) pintarPanel(); } catch { /* sin permiso o sin red: se reintenta */ }
    // más a menudo mientras alguien trabaja; nada si la pestaña está oculta
    temporizador = setTimeout(() => { if (document.hidden) return; refrescar(); }, datos?.trabajando.length ? 10000 : 60000);
  }
  function colocar() {
    const r = boton.getBoundingClientRect();
    panel.style.top = `${Math.round(r.bottom + 6 + window.scrollY)}px`;
    panel.style.right = `${Math.max(8, Math.round(document.documentElement.clientWidth - r.right))}px`;
  }
  function abrir(si) {
    abierto = si; panel.hidden = !si; boton.setAttribute('aria-expanded', String(si));
    if (si) { colocar(); pintarPanel(); refrescar(); }
  }
  boton.addEventListener('click', (ev) => { ev.stopPropagation(); abrir(!abierto); });
  document.addEventListener('click', (ev) => { if (abierto && !panel.contains(ev.target)) abrir(false); });
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && abierto) { abrir(false); boton.focus(); } });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refrescar(); });
  window.addEventListener('resize', () => { if (abierto) colocar(); });
  refrescar();
})();
