/* App del móvil · 🛒 Compras (quien compra a proveedores): Pedir | Por llegar | Autorizar.
   Pedir: material sin pedir de cada proyecto, primero lo que frena obras y por prioridad. Por llegar: pedido sin llegar,
   primero lo que llega tarde. Autorizar: pedidos y compras locales que esperan tu sí. Los pedidos se hacen en el ordenador. */
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (v != null && v !== false) n.setAttribute(k, v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };
  const poner = (caja, ...xs) => caja.replaceChildren(...xs.flat(Infinity).filter((x) => x != null && x !== false));
  async function api(url) {
    const r = await fetch(url, { credentials: 'same-origin' });
    if (r.status === 401) { location.replace('/pin.html'); throw new Error('Sesión caducada'); }
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `Error ${r.status}`);
    return d;
  }
  const ddmm = (f) => (f ? `${f.slice(8, 10)}/${f.slice(5, 7)}` : '');
  const cant = (x) => (x == null ? '' : `${Math.round(x * 100) / 100} · `);

  const est = { ctx: {}, d: null, res: null, seg: 'pedir', abiertos: new Set() };
  async function iniciar(ctx) { est.ctx = ctx || {}; }
  async function resumen() {
    if (!est.ctx.activo) return null;
    try { est.res = await api('/api/movil/compras/resumen'); } catch { /* sin red */ }
    return est.res;
  }
  const ultimo = () => est.res;

  function tarjeta(p, tipo) {
    const abierto = est.abiertos.has(`${tipo}${p.id}`);
    const sub = tipo === 'pedir'
      ? [`${p.n} sin pedir`, p.urgentes ? `⏰ ${p.urgentes} se necesita${p.urgentes > 1 ? 'n' : ''} ya` : null, p.necesita ? `primero el ${ddmm(p.necesita)}` : null]
      : [`${p.n} por llegar`, p.tarde ? `⚠ ${p.tarde} llega${p.tarde > 1 ? 'n' : ''} tarde` : null];
    const items = abierto ? el('ul', { class: 'cm-items' }, p.items.map((l) => el('li', { class: l.tarde ? 'tarde' : '' },
      el('b', {}, l.d || '—'),
      el('small', {}, tipo === 'pedir'
        ? `${cant(l.cantidad)}${l.necesita ? `se necesita el ${ddmm(l.necesita)}` : 'sin fecha'}${l.revisar ? ' · stock sin revisar' : ''}`
        : `${cant(l.cantidad)}${l.prevista ? `llega el ${ddmm(l.prevista)}` : 'sin fecha prevista'}${l.necesita ? ` · se necesita el ${ddmm(l.necesita)}` : ''}`))),
    p.n > p.items.length ? el('li', { class: 'cm-mas' }, `y ${p.n - p.items.length} más, en el ordenador`) : null) : null;
    return el('article', { class: `ob-card cm-card${(tipo === 'pedir' ? p.urgentes : p.tarde) ? ' riesgo' : ''}` },
      el('button', { type: 'button', class: 'cm-cab', 'aria-expanded': String(abierto), onclick: () => { const k = `${tipo}${p.id}`; if (est.abiertos.has(k)) est.abiertos.delete(k); else est.abiertos.add(k); pintar(); } },
        el('span', { class: 'cm-tit' }, p.prio?.icono ? el('span', { class: 'ob-prio', title: p.prio.texto || '' }, p.prio.icono) : null, el('b', {}, p.alias || p.codigo), el('small', {}, ` ${p.codigo}${p.cliente ? ` · ${p.cliente}` : ''}`)),
        el('small', { class: 'cm-sub' }, sub.filter(Boolean).join(' · ')),
        el('span', { class: 'md-pend-ir', 'aria-hidden': 'true' }, abierto ? '⌄' : '›')),
      items);
  }

  function pintar() {
    const caja = $('#v-comprar');
    if (!caja) return;
    const d = est.d;
    const aut = est.ctx.autorizar?.() || [];
    const autN = aut.reduce((s, x) => s + (x[3] || 0), 0);
    const b = (k, t, n) => el('button', { type: 'button', role: 'tab', 'aria-selected': String(est.seg === k), class: est.seg === k ? 'activo' : '', onclick: () => { est.seg = k; pintar(); } }, t, n ? el('span', { class: 'stk-n' }, String(n)) : null);
    const seg = el('nav', { class: 'stk-tabs md-seg md-seg-dentro', role: 'tablist', 'aria-label': 'Compras' },
      b('pedir', '🛒 Pedir', d?.resumen.urgentes || 0), b('llegar', '🚚 Por llegar', d?.resumen.tarde || 0), b('autorizar', '✔ Autorizar', autN));
    let cuerpo;
    if (est.seg === 'autorizar') {
      cuerpo = aut.length ? el('ul', { class: 'md-filas' }, aut.map((f) => est.ctx.fila(f))) : el('p', { class: 'md-vacio' }, 'Nada espera tu sí.');
    } else if (!d) cuerpo = el('p', { class: 'md-vacio' }, 'Cargando…');
    else {
      const lista = est.seg === 'pedir' ? d.pedir : d.llegar;
      cuerpo = lista.length ? lista.map((p) => tarjeta(p, est.seg))
        : el('div', { class: 'md-todo-ok' }, el('b', {}, est.seg === 'pedir' ? '✔ Nada por pedir' : '✔ Nada pendiente de llegar'), el('small', {}, 'Según el material de las partidas.'));
    }
    poner(caja, seg, cuerpo,
      est.seg !== 'autorizar' ? el('p', { class: 'ayuda md-pie-nota' }, 'Toca un proyecto para ver el material. Los pedidos se preparan y se envían en el ordenador.') : null);
  }

  async function cargar() {
    pintar();
    try { est.d = await api('/api/movil/compras'); est.res = est.d.resumen; } catch (e) { const t = $('#toast'); if (t) { t.textContent = e.message; t.className = 'toast ver error'; } }
    pintar();
  }

  const ver = (seg) => { est.seg = seg; };
  window.midiaComprar = { iniciar, resumen, ultimo, cargar, pintar, ver };
})();
