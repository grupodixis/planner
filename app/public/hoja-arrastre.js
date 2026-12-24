/* Móvil: las hojas que salen de abajo (dialog.md-menu) se cierran bajándolas con el dedo.
   Desde la rayita, siempre; desde el contenido, solo si ya está arriba del todo (si no, el dedo desplaza la lista). */
(() => {
  'use strict';
  let g = null; // gesto en curso
  const empezar = (ev, x, y, asa, dlg) => { g = { dlg, asa, x, y, y0: y, t: ev.timeStamp, dy: 0, activo: false, vel: 0 }; };
  const arriba = (n, dlg) => { for (let e = n; e; e = e.parentElement) { if (e.scrollTop > 0) return false; if (e === dlg) return true; } return true; };

  function mover(ev, x, y) {
    if (!g) return;
    const dy = y - g.y; const dx = Math.abs(x - g.x);
    if (!g.activo) {
      if (Math.abs(dy) < 6 && dx < 6) return;
      if (dy <= 0 || dx > dy) { g = null; return; } // hacia arriba o de lado: no es cerrar
      g.activo = true; g.dlg.style.transition = 'none';
    }
    if (ev.cancelable) ev.preventDefault();
    const dt = ev.timeStamp - g.t; if (dt > 0) g.vel = (y - g.y0) / dt;
    g.y0 = y; g.t = ev.timeStamp; g.dy = Math.max(0, dy);
    g.dlg.style.transform = `translateY(${g.dy}px)`;
  }
  function soltar(ev, cancelado) {
    if (!g) return;
    const { dlg, asa, dy, vel, activo, t } = g; g = null;
    if (!activo) return;
    const alto = dlg.offsetHeight; const parado = ev.timeStamp - t > 120;
    // desde el contenido hace falta bajar más: ahí es más fácil hacerlo sin querer
    const cerrar = !cancelado && (dy > Math.min(asa ? 90 : 150, alto * 0.4) || (asa && !parado && vel > 0.5 && dy > 24));
    dlg.style.transition = 'transform .18s ease-out';
    dlg.style.transform = cerrar ? `translateY(${alto}px)` : 'translateY(0)';
    setTimeout(() => { if (cerrar && dlg.open) dlg.close(); dlg.style.transition = ''; dlg.style.transform = ''; }, 190);
  }

  const hojaDe = (n) => n.closest?.('dialog.md-menu[open]');
  document.addEventListener('touchstart', (ev) => {
    if (ev.touches.length !== 1) { soltar(ev, true); return; }
    const dlg = hojaDe(ev.target); if (!dlg || ev.target === dlg) return;
    const asa = !!ev.target.closest('.md-menu-asa');
    if (!asa && (ev.target.closest('input:not([type=checkbox]), textarea, select, canvas') || !arriba(ev.target, dlg))) return;
    empezar(ev, ev.touches[0].clientX, ev.touches[0].clientY, asa, dlg);
  }, { passive: true });
  document.addEventListener('touchmove', (ev) => mover(ev, ev.touches[0].clientX, ev.touches[0].clientY), { passive: false });
  document.addEventListener('touchend', (ev) => soltar(ev, false));
  document.addEventListener('touchcancel', (ev) => soltar(ev, true));
  // con ratón, solo desde la rayita
  document.addEventListener('mousedown', (ev) => { const asa = ev.target.closest?.('.md-menu-asa'); const dlg = asa && hojaDe(asa); if (dlg && ev.button === 0) { ev.preventDefault(); empezar(ev, ev.clientX, ev.clientY, true, dlg); } });
  document.addEventListener('mousemove', (ev) => mover(ev, ev.clientX, ev.clientY));
  document.addEventListener('mouseup', (ev) => soltar(ev, false));
})();
