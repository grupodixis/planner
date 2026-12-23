/* 🔎 Desplegables con buscador: al abrir un <select> marcado con data-buscar (o pasado a s360.selBuscar) sale una lista
   con un campo para escribir y filtrar (sin tildes ni mayúsculas, por cualquier palabra), respetando sus grupos.
   Flechas + Intro para elegir, Esc para cerrar. El <select> sigue siendo el de verdad: se cambia su valor y se lanza
   «change», así que el resto del código no se entera. */
(() => {
  'use strict';
  const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  let abierto = null;

  function cerrar() { if (abierto) { abierto.capa.remove(); document.removeEventListener('pointerdown', abierto.fuera, true); abierto.sel.focus({ preventScroll: true }); abierto = null; } }

  function abrir(sel) {
    if (sel.disabled) return;
    cerrar();
    const r = sel.getBoundingClientRect();
    const capa = document.createElement('div'); capa.className = 'sb-capa'; capa.setAttribute('role', 'dialog');
    const caja = document.createElement('input'); caja.type = 'search'; caja.className = 'sb-caja'; caja.placeholder = 'Escribe para buscar…'; caja.autocomplete = 'off';
    caja.setAttribute('aria-label', `Buscar en ${sel.getAttribute('aria-label') || 'la lista'}`);
    const lista = document.createElement('div'); lista.className = 'sb-lista'; lista.setAttribute('role', 'listbox');
    capa.append(caja, lista);
    // dentro de un diálogo hay que abrirla en él: el navegador lo pinta por encima de todo lo demás y no deja tocar lo de fuera
    (sel.closest('dialog[open]') || document.body).append(capa);
    for (const t of ['input', 'change', 'keydown']) capa.addEventListener(t, (ev) => ev.stopPropagation());   // lo que se escribe aquí no es del formulario
    // posición: debajo del desplegable (o encima si no cabe), al menos tan ancho como él
    const ancho = Math.min(Math.max(r.width, 360), window.innerWidth - 12); const alto = Math.min(360, window.innerHeight * 0.6);
    const abajo = window.innerHeight - r.bottom > alto + 10 || r.top < alto;
    Object.assign(capa.style, { left: `${Math.max(6, Math.min(r.left, window.innerWidth - ancho - 6))}px`, width: `${ancho}px`, maxHeight: `${alto}px`,
      top: abajo ? `${r.bottom + 2}px` : '', bottom: abajo ? '' : `${window.innerHeight - r.top + 2}px` });

    // opciones del select, con su grupo
    const ops = [];
    for (const n of sel.children) {
      if (n.tagName === 'OPTGROUP') for (const o of n.children) ops.push({ o, grupo: n.label });
      else if (n.tagName === 'OPTION') ops.push({ o: n, grupo: null });
    }
    let activa = 0; let visibles = [];
    const pintar = () => {
      const q = norm(caja.value).split(/\s+/).filter(Boolean);
      visibles = ops.filter(({ o, grupo }) => !o.disabled && !o.hidden && q.every((p) => norm(`${o.textContent} ${grupo || ''}`).includes(p)));
      lista.replaceChildren();
      let g = undefined;
      visibles.forEach(({ o, grupo }, i) => {
        if (grupo !== g) { g = grupo; if (grupo) { const h = document.createElement('div'); h.className = 'sb-grupo'; h.textContent = grupo; lista.append(h); } }
        const b = document.createElement('button'); b.type = 'button'; b.className = `sb-op${o.selected ? ' sel' : ''}${i === activa ? ' act' : ''}`; b.setAttribute('role', 'option');
        b.textContent = o.textContent || '—';
        b.addEventListener('pointerdown', (ev) => ev.preventDefault());
        b.addEventListener('click', () => elegir(o));
        lista.append(b);
      });
      if (!visibles.length) { const p = document.createElement('div'); p.className = 'sb-nada'; p.textContent = 'Nada con ese texto'; lista.append(p); }
      lista.querySelector('.act')?.scrollIntoView({ block: 'nearest' });
    };
    const elegir = (o) => {
      if (sel.value !== o.value) { sel.value = o.value; sel.dispatchEvent(new Event('change', { bubbles: true })); sel.dispatchEvent(new Event('input', { bubbles: true })); }
      cerrar();
    };
    caja.addEventListener('input', () => { activa = 0; pintar(); });
    caja.addEventListener('keydown', (ev) => {
      if (ev.key === 'ArrowDown') { ev.preventDefault(); activa = Math.min(visibles.length - 1, activa + 1); pintar(); }
      else if (ev.key === 'ArrowUp') { ev.preventDefault(); activa = Math.max(0, activa - 1); pintar(); }
      else if (ev.key === 'Enter') { ev.preventDefault(); if (visibles[activa]) elegir(visibles[activa].o); }
      else if (ev.key === 'Escape' || ev.key === 'Tab') { ev.preventDefault(); cerrar(); }
    });
    activa = Math.max(0, ops.filter(({ o }) => !o.disabled && !o.hidden).findIndex(({ o }) => o.selected));
    pintar();
    const fuera = (ev) => { if (!capa.contains(ev.target) && ev.target !== sel) cerrar(); };
    document.addEventListener('pointerdown', fuera, true);
    abierto = { capa, sel, fuera };
    caja.focus();
  }

  // engancha un select: en lugar de la lista del navegador, la nuestra con buscador
  function selBuscar(sel) {
    if (!sel || sel.dataset.sbListo) return sel;
    sel.dataset.sbListo = '1';
    sel.addEventListener('mousedown', (ev) => { if (ev.button !== 0) return; ev.preventDefault(); abierto?.sel === sel ? cerrar() : abrir(sel); });
    sel.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ' || ev.key === 'ArrowDown' || ev.key === 'F4' || (ev.altKey && ev.key === 'ArrowDown')) { ev.preventDefault(); abrir(sel); }
      else if (ev.key.length === 1 && !ev.ctrlKey && !ev.metaKey) { ev.preventDefault(); abrir(sel); if (abierto) { abierto.capa.querySelector('.sb-caja').value = ev.key; abierto.capa.querySelector('.sb-caja').dispatchEvent(new Event('input')); } }
    });
    return sel;
  }
  // los que llevan data-buscar, aunque aparezcan después
  const enganchar = (raiz) => raiz.querySelectorAll?.('select[data-buscar]:not([data-sb-listo])').forEach(selBuscar);
  new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1) { if (n.matches?.('select[data-buscar]')) selBuscar(n); enganchar(n); } })
    .observe(document.documentElement, { childList: true, subtree: true });
  window.addEventListener('scroll', (ev) => { if (abierto && !abierto.capa.contains(ev.target)) cerrar(); }, true);
  window.addEventListener('resize', cerrar);

  const css = `.sb-capa{position:fixed;z-index:3000;display:flex;flex-direction:column;background:var(--panel,#1f1f1f);border:1px solid var(--borde,#3a3a3a);border-radius:10px;box-shadow:0 10px 30px rgba(0,0,0,.45);overflow:hidden}
.sb-caja{margin:6px;padding:7px 9px;border-radius:7px;font:inherit;font-size:13.5px}
.sb-lista{overflow:auto;padding:0 4px 6px;display:flex;flex-direction:column}
.sb-grupo{flex:none;font-size:11px;color:var(--suave,#999);text-transform:uppercase;letter-spacing:.04em;padding:8px 8px 3px}
.sb-op{flex:none;height:auto;min-height:0;line-height:1.3;text-align:left;border:0;background:transparent;color:inherit;font:inherit;font-size:13.5px;padding:6px 9px;border-radius:6px;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sb-op.act,.sb-op:hover{background:color-mix(in srgb,var(--azul,#3d8be8) 22%,transparent)}
.sb-op.sel{font-weight:700}.sb-nada{padding:10px;color:var(--suave,#999);font-size:13px}`;
  const st = document.createElement('style'); st.textContent = css; document.head.append(st);
  enganchar(document);
  window.s360 = window.s360 || {}; window.s360.selBuscar = selBuscar;
})();
