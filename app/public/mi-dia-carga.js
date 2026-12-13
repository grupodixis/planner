/* App del móvil · 🚚 Preparar la carga (Logística): lo que sale mañana a cada obra — recursos, herramientas y material —
   con casilla «cargado» (se guarda y la ven los demás), «Copiar lista» para WhatsApp y «Falta algo» (incidencia). */
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (['hidden', 'disabled', 'checked'].includes(k)) n[k] = !!v;
      else if (k === 'style' && typeof v === 'object') Object.assign(n.style, v);
      else if (v != null && v !== false) n.setAttribute(k, v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };
  const poner = (caja, ...xs) => caja.replaceChildren(...xs.flat(Infinity).filter((x) => x != null && x !== false));
  async function api(metodo, url, cuerpo) {
    const r = await fetch(url, { method: metodo, credentials: 'same-origin', headers: cuerpo ? { 'Content-Type': 'application/json' } : {}, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
    if (r.status === 401) { location.replace('/pin.html'); throw new Error('Sesión caducada'); }
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `Error ${r.status}`);
    return d;
  }
  const toast = (m, e) => { const t = $('#toast'); t.textContent = m; t.className = `toast ver${e ? ' error' : ''}`; setTimeout(() => { t.className = 'toast'; }, 3000); };
  const hhmm = (h) => `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`;
  const largo = (f) => { const s = new Date(`${f}T12:00:00`).toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'short' }).replace('.', ''); return s.charAt(0).toUpperCase() + s.slice(1); };
  const sumarDias = (f, n) => { const d = new Date(`${f}T12:00:00`); d.setDate(d.getDate() + n); return d.toLocaleDateString('sv-SE'); };
  const TIPO = { recurso: 'Recurso', herramienta: 'Herram.', material: 'Material' };

  const est = { d: null, fecha: null, res: null, ctx: {} };
  async function resumen() {
    if (!est.ctx.logistica) return null;
    try { est.res = await api('GET', '/api/movil/carga/resumen'); } catch { /* sin red */ }
    return est.res;
  }
  async function cargar() {
    const caja = $('#v-carga');
    if (!est.d) poner(caja, el('p', { class: 'md-vacio' }, 'Cargando…'));
    est.d = await api('GET', `/api/movil/carga${est.fecha ? `?fecha=${est.fecha}` : ''}`);
    est.fecha = est.d.fecha;
    pintar();
  }
  function mover(n) { let f = sumarDias(est.fecha, n); while ([0, 6].includes(new Date(`${f}T12:00:00`).getDay())) f = sumarDias(f, n); est.fecha = f; cargar().catch((e) => toast(e.message, true)); }
  function texto() {
    const d = est.d;
    return [`*Carga · ${largo(d.fecha)}*`, ...d.grupos.map((g) => [`\n*${g.destino}*${g.personas.length ? ` (${g.personas.join(', ')})` : ''} · sale ${hhmm(g.salida)}`,
      ...g.items.map((i) => `${i.cargado ? '✅' : '⬜'} ${i.texto}`)].join('\n'))].join('\n');
  }
  function pintar() {
    const d = est.d; const caja = $('#v-carga');
    const pct = d.total ? Math.round((d.cargados / d.total) * 100) : 100;
    poner(caja,
      el('div', { class: 'eq-nav' }, el('button', { type: 'button', 'aria-label': 'Antes', onclick: () => mover(-1) }, '‹'), el('b', {}, largo(d.fecha), d.fecha === d.hoy ? el('small', {}, ' · hoy') : null), el('button', { type: 'button', 'aria-label': 'Después', onclick: () => mover(1) }, '›')),
      el('div', { class: 'cg-prog' }, el('small', {}, d.total ? `${d.cargados} de ${d.total} cargado` : 'Nada que cargar'), el('div', { class: 'cg-barra' }, el('i', { style: { width: `${pct}%` } }))),
      d.grupos.length ? d.grupos.map((g) => el('section', { class: 'sv-card cg-grupo' },
        el('div', { class: 'sv-cab' }, el('b', {}, `→ ${g.destino}`), el('small', {}, `sale ${hhmm(g.salida)}`)),
        el('small', {}, [g.personas.join(', '), g.direccion].filter(Boolean).join(' · ')),
        el('small', { class: 'cg-trab' }, g.trabajos.join(' · ')),
        g.items.length ? g.items.map((i) => el('button', { type: 'button', class: `cg-item${i.cargado ? ' on' : ''}`, 'aria-pressed': String(i.cargado), onclick: () => marcar(i) },
          el('span', { class: 'cg-check', 'aria-hidden': 'true' }, i.cargado ? '✓' : ''),
          el('span', { class: 'cg-txt' }, el('span', {}, i.texto), el('small', {}, i.cargado && i.por ? `${i.detalle} · cargado por ${i.por}` : i.detalle)),
          el('span', { class: 'eq-chip gris' }, TIPO[i.tipo])))
          : el('small', { class: 'ayuda' }, 'Estas tareas no tienen recursos, herramientas ni material apuntados.'),
        el('button', { type: 'button', class: 'ghost cg-falta', onclick: () => falta(g) }, '⚠ Falta algo'))) : el('p', { class: 'md-vacio' }, 'Ese día no sale nadie a obra.'),
      d.grupos.length ? el('button', { type: 'button', class: 'eq-wa', onclick: copiar }, '💬 Copiar lista') : null);
  }
  async function marcar(i) {
    i.cargado = !i.cargado;
    est.d.cargados += i.cargado ? 1 : -1;
    pintar();
    try { await api('POST', '/api/movil/carga', { fecha: est.fecha, clave: i.clave, cargado: i.cargado }); resumen().then(() => window.midiaNav?.pintarHoy()); }
    catch (e) { toast(e.message, true); i.cargado = !i.cargado; est.d.cargados += i.cargado ? 1 : -1; pintar(); }
  }
  async function copiar(ev) {
    const t = texto();
    try { await navigator.clipboard.writeText(t); } catch { const ta = el('textarea'); ta.value = t; document.body.append(ta); ta.select(); document.execCommand('copy'); ta.remove(); }
    ev.target.textContent = 'Copiado ✓'; setTimeout(() => { ev.target.textContent = '💬 Copiar lista'; }, 2500);
  }
  function falta(g) {
    window.midiaMas.mostrar('capturar');
    window.midiaMas.categoria('material');
    if (g.clave.startsWith('p')) window.midiaMas.ot?.(Number(g.clave.slice(1)), '');
    window.midiaMas.texto(`Carga ${largo(est.fecha).toLowerCase()} · ${g.destino}: falta `);
  }
  function iniciar(ctx) { est.ctx = ctx || {}; return resumen(); }
  window.midiaCarga = { iniciar, resumen, ultimo: () => est.res, cargar };
})();
