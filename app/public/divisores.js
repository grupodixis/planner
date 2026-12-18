/* Divisores para cambiar el ancho de los paneles de una pantalla en columnas (Proyectos, Recursos…).
   Se arrastra la raya entre dos paneles (o flechas con el foco; doble clic = ancho normal).
   El ancho elegido se recuerda en este navegador. La columna i se controla con la variable CSS --col-i
   en el contenedor; la última columna se queda con lo que sobra.
   Uso: s360Divisores.preparar(main, { clave: 'proyectos', columnas: [{ def: 260, min: 200 }, { min: 300 }], restoMin: 420, desde: 1201 }) */
(() => {
  'use strict';
  if (window.s360Divisores) return;   // ya cargado (la página lo incluye y comun.js también lo pide)
  const leer = (k) => { try { return Number(localStorage.getItem(k)) || null; } catch { return null; } };
  const guardar = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, String(v)); } catch { /* sin almacenamiento */ } };

  function preparar(main, op) {
    if (!main || main.dataset.divisores) return;
    main.dataset.divisores = '1';
    const paneles = () => [...main.children].filter((n) => !n.classList.contains('divisor') && !n.hidden && getComputedStyle(n).display !== 'none');
    const activo = () => matchMedia(`(min-width: ${op.desde || 0}px)`).matches;
    const clave = (i) => `s360-ancho-${op.clave}-${i}`;
    const ancho = (i) => paneles()[i]?.getBoundingClientRect().width || 0;
    const gap = () => parseFloat(getComputedStyle(main).columnGap) || 16;

    const poner = (i, v, guardarlo) => {
      const ps = paneles();
      // lo que queda para el resto de columnas no baja de su mínimo
      const otros = ps.slice(0, op.columnas.length).reduce((s, p, j) => s + (j === i ? 0 : p.getBoundingClientRect().width), 0);
      const max = main.clientWidth - otros - (op.restoMin || 320) - gap() * ps.length - 40;
      v = Math.round(Math.max(op.columnas[i].min || 180, Math.min(v, max)));
      main.style.setProperty(`--col-${i}`, `${v}px`);
      if (guardarlo) guardar(clave(i), v);
      colocar();
      return v;
    };
    const normal = (i) => { main.style.removeProperty(`--col-${i}`); guardar(clave(i), null); colocar(); };

    const divs = op.columnas.map((c, i) => {
      const d = document.createElement('div');
      d.className = 'divisor divisor-gen';
      d.setAttribute('role', 'separator'); d.setAttribute('tabindex', '0'); d.setAttribute('aria-orientation', 'vertical');
      d.setAttribute('aria-label', c.titulo || 'Ancho del panel');
      d.title = `${c.titulo || 'Ancho del panel'}: arrastra para ajustar · doble clic para volver al ancho normal`;
      d.addEventListener('pointerdown', (ev) => {
        if (ev.button !== 0) return;
        ev.preventDefault();
        const x0 = ev.clientX, w0 = ancho(i);
        d.setPointerCapture(ev.pointerId);
        d.classList.add('activo'); document.body.classList.add('redimensionando');
        const mover = (e) => poner(i, w0 + e.clientX - x0, false);
        const soltar = (e) => {
          poner(i, w0 + e.clientX - x0, true);
          d.classList.remove('activo'); document.body.classList.remove('redimensionando');
          d.removeEventListener('pointermove', mover); d.removeEventListener('pointerup', soltar); d.removeEventListener('pointercancel', soltar);
        };
        d.addEventListener('pointermove', mover); d.addEventListener('pointerup', soltar); d.addEventListener('pointercancel', soltar);
      });
      d.addEventListener('dblclick', () => normal(i));
      d.addEventListener('keydown', (ev) => {
        const paso = ev.shiftKey ? 64 : 16;
        if (ev.key === 'Home') { ev.preventDefault(); normal(i); return; }
        const dx = ev.key === 'ArrowRight' ? paso : ev.key === 'ArrowLeft' ? -paso : 0;
        if (!dx) return;
        ev.preventDefault();
        poner(i, ancho(i) + dx, true);
      });
      main.append(d);
      return d;
    });

    // la raya va en el hueco entre el panel i y el siguiente
    function colocar() {
      const on = activo();
      const ps = paneles();
      const mr = main.getBoundingClientRect();
      divs.forEach((d, i) => {
        const p = ps[i];
        d.hidden = !on || !p || !ps[i + 1];
        if (d.hidden) return;
        const r = p.getBoundingClientRect();
        d.style.left = `${r.right - mr.left + gap() / 2 - 7 + main.scrollLeft}px`;
        d.style.top = `${r.top - mr.top}px`;
        d.style.height = `${r.height}px`;
      });
    }

    op.columnas.forEach((c, i) => { const v = leer(clave(i)); if (v) main.style.setProperty(`--col-${i}`, `${v}px`); });
    new ResizeObserver(colocar).observe(main);
    addEventListener('resize', colocar);
    // los paneles cambian de alto al cargar contenido
    for (const p of paneles()) new ResizeObserver(colocar).observe(p);
    colocar();
  }

  /* Columnas de una tabla (table-layout: fixed con <colgroup>): asa en el borde derecho de cada
     cabecera con data-ancho; la columna sin ancho (la del nombre) se queda con lo que sobra. */
  function columnas(tabla, clave) {
    if (!tabla || tabla.dataset.columnas) return;
    tabla.dataset.columnas = '1';
    const cols = [...tabla.querySelectorAll('colgroup col')];
    const ths = [...tabla.querySelectorAll('thead th')];
    ths.forEach((th, i) => {
      const col = cols[i];
      if (!col || !th.hasAttribute('data-ancho')) return;
      const k = `s360-col-${clave}-${i}`;
      const v = leer(k);
      if (v) col.style.width = `${v}px`;
      const asa = document.createElement('span');
      asa.className = 'col-asa';
      asa.setAttribute('role', 'separator'); asa.setAttribute('tabindex', '0'); asa.setAttribute('aria-orientation', 'vertical');
      asa.setAttribute('aria-label', `Ancho de la columna ${th.textContent.trim()}`);
      asa.title = 'Arrastra para cambiar el ancho · doble clic: ancho normal';
      const min = Number(th.dataset.ancho) || 40;
      const poner = (w, g) => { w = Math.round(Math.max(min, Math.min(w, 700))); col.style.width = `${w}px`; if (g) guardar(k, w); };
      asa.addEventListener('pointerdown', (ev) => {
        if (ev.button !== 0) return;
        ev.preventDefault();
        const x0 = ev.clientX, w0 = th.getBoundingClientRect().width;
        asa.setPointerCapture(ev.pointerId);
        asa.classList.add('activo'); document.body.classList.add('redimensionando');
        const mover = (e) => poner(w0 + e.clientX - x0, false);
        const soltar = (e) => {
          poner(w0 + e.clientX - x0, true);
          asa.classList.remove('activo'); document.body.classList.remove('redimensionando');
          asa.removeEventListener('pointermove', mover); asa.removeEventListener('pointerup', soltar); asa.removeEventListener('pointercancel', soltar);
        };
        asa.addEventListener('pointermove', mover); asa.addEventListener('pointerup', soltar); asa.addEventListener('pointercancel', soltar);
      });
      asa.addEventListener('dblclick', () => { col.style.width = ''; guardar(k, null); });
      asa.addEventListener('keydown', (ev) => {
        const dx = ev.key === 'ArrowRight' ? 8 : ev.key === 'ArrowLeft' ? -8 : 0;
        if (!dx) return;
        ev.preventDefault();
        poner(th.getBoundingClientRect().width + dx * (ev.shiftKey ? 4 : 1), true);
      });
      th.classList.add('con-asa');
      th.append(asa);
    });
  }


  /* Automático en todas las pantallas: busca contenedores en rejilla con 2 a 4 paneles uno al lado del otro (lista | detalle,
     bandeja | documento…) y pone una raya arrastrable entre cada dos. El panel más ancho se queda con lo que sobra; los demás
     guardan su ancho (por pantalla y contenedor) en este navegador. Doble clic en la raya: ancho normal. Solo en pantallas
     anchas (≥ 900 px); en el móvil no. Los contenedores con divisores propios (preparar) o con data-sin-divisor se saltan. */
  const ANCHO_MIN = 900;
  const vivos = new Set();
  const firma = (c) => {
    const cls = [...c.classList].filter((x) => !/^(activo|abierto|plegad|oculto|cargando)/.test(x)).sort().join('.');
    return `${location.pathname.replace(/\W+/g, '_')}-${c.id || cls || c.tagName.toLowerCase()}`;
  };
  // paneles de un contenedor: hijos visibles, en flujo y no estrechos (asas, rayas)
  const panelesDe = (c) => [...c.children].filter((n) => !n.classList.contains('divisor') && getComputedStyle(n).display !== 'none'
    && !['absolute', 'fixed'].includes(getComputedStyle(n).position) && n.getBoundingClientRect().width >= 40);
  const esFlex = (c) => { const st = getComputedStyle(c); return st.display.includes('flex') && !st.flexDirection.startsWith('column'); };
  const pistas = (c) => (esFlex(c) ? panelesDe(c).map((n) => n.getBoundingClientRect().width)
    : getComputedStyle(c).gridTemplateColumns.split(' ').map(parseFloat).filter((x) => !Number.isNaN(x)));
  function candidato(c) {
    if (c.dataset.divisores || c.dataset.sinDivisor || c.closest('[data-sin-divisor], table, .tablero, .gt-g')) return false;
    const st = getComputedStyle(c);
    const flex = esFlex(c);
    if (!flex && st.display !== 'grid' && st.display !== 'inline-grid') return false;
    const r = c.getBoundingClientRect();
    if (r.width < 640 || r.height < 160) return false;
    const hijos = panelesDe(c);
    const t = flex ? hijos.map((h) => h.getBoundingClientRect().width) : pistas(c).filter((w) => w >= 40);
    if (t.length < 2 || t.length > (flex ? 2 : 4) || t.some((w) => w < 140)) return false;
    if (hijos.length !== t.length) return false;   // una sola fila de paneles
    // ya tiene su propia raya (p. ej. el original | datos de Facturas y gastos)
    if ([...c.children].some((n) => /resize/.test(getComputedStyle(n).cursor))) return false;
    // tarjetas en rejilla (3 o más del mismo ancho): no son paneles
    if (t.length >= 3 && Math.max(...t) - Math.min(...t) < 0.06 * Math.max(...t)) return false;
    const tops = hijos.map((h) => Math.round(h.getBoundingClientRect().top));
    if (!tops.every((x) => Math.abs(x - tops[0]) < 40)) return false;
    // al menos uno es un panel de verdad (alto), y en flex uno es claramente más estrecho (lateral)
    if (!hijos.some((h) => h.getBoundingClientRect().height >= 160)) return false;
    if (flex && Math.min(...t) > 0.45 * r.width) return false;
    return true;
  }
  function montarAuto(c) {
    c.dataset.divisores = 'auto';
    const flex = esFlex(c);
    const k = `s360-paneles-${firma(c)}`;
    let guardado = null;
    try { guardado = JSON.parse(localStorage.getItem(k) || 'null'); } catch { /* */ }
    const base = pistas(c).filter((w) => w >= 40);
    const fluida = base.indexOf(Math.max(...base));
    if (getComputedStyle(c).position === 'static') c.style.position = 'relative';
    let ultimo = null;
    // lo guardado son px de cuando la ventana era otra: si ya no cabe, los paneles fijos encogen en proporción para que
    // el que se queda con lo que sobra no desaparezca (y nada se salga por la derecha)
    const caben = (anchos) => {
      if (!anchos) return anchos;
      const st = getComputedStyle(c);
      const gap = parseFloat(st.columnGap) || 0;
      const disp = c.clientWidth - (parseFloat(st.paddingLeft) || 0) - (parseFloat(st.paddingRight) || 0) - gap * (anchos.length - 1);
      const fijas = anchos.reduce((x, w, j) => x + (j === fluida ? 0 : w), 0);
      const MIN_FLUIDA = Math.min(360, Math.max(200, disp * 0.3));
      if (!fijas || disp - fijas >= MIN_FLUIDA) return anchos;
      const f = Math.max(0, disp - MIN_FLUIDA) / fijas;
      return anchos.map((w, j) => (j === fluida ? w : Math.max(140, w * f)));
    };
    const poner = (anchos0) => {
      const anchos = caben(anchos0);
      const on = innerWidth >= ANCHO_MIN && anchos;
      if (flex) {
        panelesDe(c).forEach((n, j) => {
          if (j === fluida) return;
          n.style.flex = on ? `0 0 ${Math.round(anchos[j])}px` : ''; n.style.width = on ? `${Math.round(anchos[j])}px` : ''; n.style.maxWidth = on ? 'none' : '';
        });
      } else c.style.gridTemplateColumns = on ? anchos.map((w, j) => (j === fluida ? 'minmax(0, 1fr)' : `${Math.round(w)}px`)).join(' ') : '';
    };
    const aplicar = (anchos) => { ultimo = anchos; poner(anchos); };
    const actuales = () => pistas(c).filter((w) => w >= 40);
    const ajustar = (i, dx, guardar) => {
      const a = actuales();
      const total = a.reduce((x, y) => x + y, 0);
      // la raya i separa los paneles i e i+1: crece uno y encoge el otro; el más ancho absorbe
      const j = fluida > i ? i : i + 1;
      const signo = fluida > i ? 1 : -1;
      const fijas = a.reduce((x, w, n) => x + (n === fluida || n === j ? 0 : w), 0);
      const max = total - fijas - 260;
      a[j] = Math.max(140, Math.min(a[j] + signo * dx, max));
      aplicar(a);
      if (guardar) try { localStorage.setItem(k, JSON.stringify(a)); } catch { /* */ }
    };
    const divs = base.slice(0, -1).map((_, i) => {
      const d = document.createElement('div');
      d.className = 'divisor divisor-gen divisor-auto';
      d.setAttribute('role', 'separator'); d.setAttribute('tabindex', '0'); d.setAttribute('aria-orientation', 'vertical');
      d.setAttribute('aria-label', 'Ancho de los paneles');
      d.title = 'Arrastra para cambiar el ancho de los paneles · doble clic: ancho normal';
      d.addEventListener('pointerdown', (ev) => {
        if (ev.button !== 0) return;
        ev.preventDefault();
        const x0 = ev.clientX; const a0 = actuales();
        d.setPointerCapture(ev.pointerId);
        d.classList.add('activo'); document.body.classList.add('redimensionando');
        const mover = (e) => { aplicar(a0); ajustar(i, e.clientX - x0, false); colocar(); };
        const soltar = (e) => {
          aplicar(a0); ajustar(i, e.clientX - x0, true); colocar();
          d.classList.remove('activo'); document.body.classList.remove('redimensionando');
          d.removeEventListener('pointermove', mover); d.removeEventListener('pointerup', soltar); d.removeEventListener('pointercancel', soltar);
        };
        d.addEventListener('pointermove', mover); d.addEventListener('pointerup', soltar); d.addEventListener('pointercancel', soltar);
      });
      d.addEventListener('dblclick', () => { aplicar(null); try { localStorage.removeItem(k); } catch { /* */ } colocar(); });
      d.addEventListener('keydown', (ev) => {
        const dx = ev.key === 'ArrowRight' ? 16 : ev.key === 'ArrowLeft' ? -16 : 0;
        if (!dx) return;
        ev.preventDefault(); ajustar(i, dx * (ev.shiftKey ? 4 : 1), true); colocar();
      });
      c.append(d);
      return d;
    });
    function colocar() {
      if (!c.isConnected) return;
      const on = innerWidth >= ANCHO_MIN;
      const hijos = panelesDe(c);
      const cr = c.getBoundingClientRect();
      divs.forEach((d, i) => {
        const p = hijos[i]; const q = hijos[i + 1];
        d.hidden = !on || !p || !q || d.dataset.parado === '1' || hijos.length !== base.length;
        if (d.hidden) return;
        const r = p.getBoundingClientRect(); const r2 = q.getBoundingClientRect();
        d.style.left = `${(r.right + r2.left) / 2 - cr.left - 7 + c.scrollLeft}px`;
        d.style.top = `${Math.min(r.top, r2.top) - cr.top + c.scrollTop}px`;
        d.style.height = `${Math.max(r.bottom, r2.bottom) - Math.min(r.top, r2.top)}px`;
      });
    }
    // si la pantalla cambia sola el reparto (p. ej. pliega la bandeja), manda la pantalla mientras dure
    const natural = () => {
      const antes = flex ? null : c.style.gridTemplateColumns;
      if (!flex) c.style.gridTemplateColumns = '';
      const t = pistas(c).filter((w) => w >= 40);
      if (!flex) c.style.gridTemplateColumns = antes;
      return t;
    };
    const vista = { c, colocar, ventana: () => {
      if (!ultimo) return;
      const n = natural();
      const valido = n.length === base.length && n.every((w) => w >= 100);
      poner(valido ? ultimo : null);
      divs.forEach((d) => { d.dataset.parado = valido ? '' : '1'; });
      colocar();
    } };
    if (guardado && guardado.length === base.length) aplicar(guardado);
    let ancho = c.clientWidth;
    new ResizeObserver(() => { if (ultimo && c.clientWidth !== ancho && !document.body.classList.contains('redimensionando')) { ancho = c.clientWidth; poner(ultimo); } colocar(); }).observe(c);
    vivos.add(vista);
    colocar();
  }
  let pendiente = null;
  function revisar() {
    pendiente = null;
    if (document.body.classList.contains('redimensionando')) return;   // arrastrando: no tocar nada
    if (innerWidth < ANCHO_MIN) { for (const v of vivos) v.colocar(); return; }
    for (const v of [...vivos]) { if (!v.c.isConnected) vivos.delete(v); else v.ventana(); v.colocar(); }
    const zonas = [...document.querySelectorAll('main, dialog[open]')];
    for (const z of zonas) {
      const lista = [z, ...z.querySelectorAll(':scope > *, :scope > * > *, :scope > * > * > *, :scope > * > * > * > *')];
      for (const c of lista) if (!c.dataset.divisores && !c.classList.contains('divisor') && candidato(c)) montarAuto(c);
    }
  }
  const programar = () => { if (!pendiente) pendiente = setTimeout(revisar, 250); };
  function auto() {
    if (auto.hecho) return; auto.hecho = true;
    programar();
    new MutationObserver(programar).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden', 'open'] });
    addEventListener('resize', () => { for (const v of vivos) { v.ventana(); v.colocar(); } programar(); });
  }

  window.s360Divisores = { preparar, columnas, auto };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', auto); else auto();
})();
