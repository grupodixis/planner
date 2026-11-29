/* App del móvil · 📐 Planos de cada trabajo: lista, visor a pantalla completa (zoom con dos dedos) y «visto».
   Las páginas vienen ya en imagen del servidor y se guardan en el móvil (service worker) para verlas sin cobertura.
   Hay que haber abierto la revisión vigente antes de marcar el trabajo «Hecho» o «En parte». */
(() => {
  'use strict';
  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k === 'hidden' || k === 'disabled') n[k] = !!v;
      else if (v != null && v !== false) n.setAttribute(k, v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };
  const TIPOS = { fabricacion: 'Fabricación', despiece: 'Despiece', montaje: 'Montaje', ficha: 'Ficha técnica', otro: 'Otro' };
  const CACHE = 'planealo-planos-v1';
  const base = (p) => `/api/mi-dia/planos/rev/${p.rev_id}`;
  const nombre = (p) => [p.codigo, p.titulo].filter(Boolean).join(' · ');
  let ctx = { repintar: () => {}, toast: () => {} };
  let dlg = null;

  /* ---------- en la tarjeta del trabajo ---------- */
  function boton(t) {
    const ps = t.planos || [];
    if (!ps.length) return null;
    const sinVer = ps.filter((p) => !p.visto).length;
    const cambia = ps.some((p) => p.cambio);
    return el('button', { type: 'button', class: `md-planos${sinVer ? ' sin-ver' : ''}`, onclick: () => abrir(t) },
      el('span', { 'aria-hidden': 'true' }, '📐'), el('b', {}, 'Planos'),
      sinVer ? el('span', { class: 'md-planos-n' }, cambia ? `${sinVer} cambia${sinVer > 1 ? 'n' : ''}` : `${sinVer} sin ver`) : el('span', { class: 'md-planos-ok' }, '✔ vistos'),
      el('span', { class: 'md-planos-c' }, `${ps.length} ›`));
  }
  // antes de «Hecho» / «En parte»: los que faltan por ver
  function pendientes(t) { return (t.planos || []).filter((p) => !p.visto); }
  function exigir(t) {
    const pend = pendientes(t);
    if (!pend.length) return true;
    ctx.toast(`Antes mira ${pend.length > 1 ? 'los planos' : 'el plano'}: ${pend.map(nombre).join(', ')}`, true);
    if (pend.length === 1) abrir(t, pend[0]); else abrir(t);
    return false;
  }

  /* ---------- pantalla completa ---------- */
  function dialogo() {
    if (dlg) return dlg;
    dlg = el('dialog', { class: 'pl-dlg', 'aria-label': 'Planos' });
    dlg.addEventListener('cancel', (ev) => { ev.preventDefault(); cerrar(); });
    document.body.append(dlg);
    return dlg;
  }
  function cerrar() { if (dlg?.open) dlg.close(); ctx.repintar(); }

  function abrir(t, p) {
    const d = dialogo();
    if (!d.open) d.showModal();
    if (p) return visor(t, p);
    lista(t);
  }

  function lista(t) {
    const ps = t.planos || [];
    const fila = (p) => el('button', { type: 'button', class: `pl-fila${p.visto ? '' : ' sin-ver'}`, onclick: () => visor(t, p) },
      el('span', { class: 'pl-mini' }, el('img', { src: `${base(p)}/pag/1`, alt: '', loading: 'lazy' })),
      el('span', { class: 'pl-fila-txt' },
        el('b', {}, nombre(p)),
        el('small', {}, `${TIPOS[p.tipo] || ''} · Rev. ${p.rev_txt}${p.paginas > 1 ? ` · ${p.paginas} págs` : ''} `,
          p.cambio ? el('span', { class: 'pl-nuevo' }, 'cambia') : !p.visto ? el('span', { class: 'pl-nuevo' }, 'sin ver') : el('span', { class: 'pl-visto' }, '✔ visto')),
        p.nota && !p.visto ? el('small', { class: 'pl-nota' }, `Qué cambia: ${p.nota}`) : null),
      el('span', { class: 'pl-ir', 'aria-hidden': 'true' }, '›'));
    const deOT = ps.filter((p) => !p.de_proyecto);
    const deProy = ps.filter((p) => p.de_proyecto);
    dlg.replaceChildren(
      el('header', { class: 'pl-cab' }, el('b', {}, `📐 ${t.orden_codigo} ${t.tarea}`), el('button', { type: 'button', class: 'pl-x', 'aria-label': 'Cerrar', onclick: cerrar }, '✕')),
      el('div', { class: 'pl-lista' },
        deOT.length ? el('h3', {}, 'Para este trabajo') : null, deOT.map(fila),
        deProy.length ? el('h3', {}, 'Del proyecto') : null, deProy.map(fila),
        el('p', { class: 'ayuda pl-of' }, '✔ Se guardan en el móvil: se abren sin cobertura.')));
  }

  function visor(t, p) {
    let n = 1;
    const total = p.paginas || 1;
    const img = el('img', { class: 'pl-img', alt: nombre(p), draggable: 'false' });
    const lienzo = el('div', { class: 'pl-lienzo' }, img);
    const pg = el('span', {});
    const ant = el('button', { type: 'button', class: 'pl-pg', 'aria-label': 'Página anterior', onclick: () => ir(n - 1) }, '‹');
    const sig = el('button', { type: 'button', class: 'pl-pg', 'aria-label': 'Página siguiente', onclick: () => ir(n + 1) }, '›');
    const visto = el('span', { class: 'pl-estado' });
    const zoom = gestos(lienzo, img);
    function ir(k) {
      n = Math.min(Math.max(1, k), total);
      zoom.reset();
      img.src = `${base(p)}/pag/${n}`;
      pg.textContent = `Página ${n} de ${total}`;
      ant.disabled = n <= 1; sig.disabled = n >= total;
    }
    const marcarVisto = async () => {
      if (p.visto) return;
      p.visto = true; p.cambio = false;
      pintarVisto();
      try { await fetch(`${base(p)}/visto`, { method: 'POST', credentials: 'same-origin' }); } catch { /* va a la bandeja de salida */ }
    };
    const pintarVisto = () => visto.replaceChildren(p.visto ? '✔ Visto' : 'Abriendo…');
    img.addEventListener('load', marcarVisto, { once: true });
    img.addEventListener('error', () => { visto.textContent = '⚠ No se ha podido cargar (sin cobertura y sin guardar)'; });
    dlg.replaceChildren(...[
      el('header', { class: 'pl-cab' },
        (t.planos || []).length > 1 ? el('button', { type: 'button', class: 'pl-x', 'aria-label': 'Volver a la lista', onclick: () => lista(t) }, '‹') : null,
        el('b', {}, `${nombre(p)} · Rev. ${p.rev_txt}`),
        el('button', { type: 'button', class: 'pl-x', 'aria-label': 'Cerrar', onclick: cerrar }, '✕')),
      p.nota ? el('div', { class: 'pl-cambio' }, `Rev. ${p.rev_txt}: ${p.nota}`) : null,
      lienzo,
      el('footer', { class: 'pl-pie' },
        total > 1 ? el('div', { class: 'pl-paginas' }, ant, pg, sig) : null,
        el('div', { class: 'pl-acc' },
          visto,
          el('a', { class: 'boton ghost', href: `${base(p)}/archivo`, target: '_blank', rel: 'noopener' }, '📄 PDF'),
          el('button', { type: 'button', class: 'pl-mal', onclick: () => {
            cerrar();
            window.midiaMas.incidencia(t.id, `Plano ${nombre(p)} (Rev. ${p.rev_txt}): `);
          } }, '⚠ Esto no cuadra')))].filter(Boolean));
    pintarVisto();
    ir(1);
  }

  /* ---------- zoom con dos dedos, arrastrar y doble toque ---------- */
  function gestos(caja, img) {
    let s = 1, x = 0, y = 0;
    const dedos = new Map();
    let inicio = null, ultimoToque = 0;
    const aplicar = () => { img.style.transform = `translate(${x}px, ${y}px) scale(${s})`; };
    const limitar = () => {
      s = Math.min(Math.max(s, 1), 8);
      const w = caja.clientWidth, h = caja.clientHeight;
      const mx = (w * (s - 1)) / 2, my = (h * (s - 1)) / 2;
      x = Math.min(Math.max(x, -mx), mx); y = Math.min(Math.max(y, -my), my);
    };
    const reset = () => { s = 1; x = 0; y = 0; aplicar(); };
    // zoom alrededor de un punto de la caja (px desde su centro)
    const zoomEn = (nuevo, cx, cy) => {
      const f = Math.min(Math.max(nuevo, 1), 8) / s;
      x = cx - (cx - x) * f; y = cy - (cy - y) * f; s *= f;
      limitar(); aplicar();
    };
    const centro = (ev) => { const r = caja.getBoundingClientRect(); return [ev.clientX - r.left - r.width / 2, ev.clientY - r.top - r.height / 2]; };
    caja.addEventListener('pointerdown', (ev) => {
      caja.setPointerCapture(ev.pointerId);
      dedos.set(ev.pointerId, ev);
      if (dedos.size === 1) {
        const ahora = Date.now();
        if (ahora - ultimoToque < 300) { const [cx, cy] = centro(ev); if (s > 1.2) reset(); else zoomEn(3, cx, cy); ultimoToque = 0; return; }
        ultimoToque = ahora;
      }
      inicio = null;
    });
    caja.addEventListener('pointermove', (ev) => {
      if (!dedos.has(ev.pointerId)) return;
      const antes = dedos.get(ev.pointerId);
      dedos.set(ev.pointerId, ev);
      if (dedos.size === 2) {
        const [a, b] = [...dedos.values()];
        const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
        const r = caja.getBoundingClientRect();
        const cx = (a.clientX + b.clientX) / 2 - r.left - r.width / 2, cy = (a.clientY + b.clientY) / 2 - r.top - r.height / 2;
        if (inicio) { zoomEn(s * (dist / inicio.dist), cx, cy); x += cx - inicio.cx; y += cy - inicio.cy; limitar(); aplicar(); }
        inicio = { dist, cx, cy };
      } else if (dedos.size === 1 && s > 1) {
        x += ev.clientX - antes.clientX; y += ev.clientY - antes.clientY; limitar(); aplicar();
      }
    });
    const soltar = (ev) => { dedos.delete(ev.pointerId); inicio = null; };
    caja.addEventListener('pointerup', soltar);
    caja.addEventListener('pointercancel', soltar);
    // ordenador: rueda
    caja.addEventListener('wheel', (ev) => { ev.preventDefault(); const [cx, cy] = centro(ev); zoomEn(s * (ev.deltaY < 0 ? 1.2 : 1 / 1.2), cx, cy); }, { passive: false });
    return { reset };
  }

  /* ---------- guardar en el móvil los planos del día ---------- */
  let precargando = false;
  async function precargar(tramos, esHoy) {
    const ps = new Map();
    for (const t of tramos || []) for (const p of t.planos || []) ps.set(p.rev_id, p);
    if (!('caches' in window)) return;
    // al mirar hoy, se quitan las revisiones que ya no hacen falta
    if (esHoy) {
      try {
        const c = await caches.open(CACHE);
        for (const r of await c.keys()) {
          const m = /\/rev\/(\d+)\//.exec(new URL(r.url).pathname);
          if (m && !ps.has(Number(m[1]))) await c.delete(r);
        }
      } catch { /* */ }
    }
    if (precargando || !navigator.onLine || !navigator.serviceWorker?.controller) return;
    precargando = true;
    try {
      for (const p of ps.values()) {
        for (let n = 1; n <= (p.paginas || 1); n++) await fetch(`${base(p)}/pag/${n}`, { credentials: 'same-origin' }).catch(() => {});
      }
    } finally { precargando = false; }
  }

  function iniciar(c) { ctx = { ...ctx, ...c }; }
  window.midiaPlanos = { iniciar, boton, exigir, abrir, precargar };
})();
