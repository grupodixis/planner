/* 👁 Mostrar u ocultar la contraseña mientras se escribe (entrar y elegir contraseña). Al enviar se vuelve a ocultar. */
(() => {
  'use strict';
  const P = 'http://www.w3.org/2000/svg';
  const OJO = ['M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z', 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z'];
  for (const i of document.querySelectorAll('input[type=password]')) {
    const nombre = i.closest('label')?.textContent.trim() || 'Contraseña'; i.setAttribute('aria-label', nombre);
    const caja = document.createElement('span'); caja.className = 'ojo-caja'; i.before(caja);
    const b = document.createElement('button'); b.type = 'button'; b.className = 'ojo';
    const pintar = () => {
      const ve = i.type === 'text'; b.setAttribute('aria-pressed', String(ve)); b.setAttribute('aria-label', 'Mostrar la contraseña'); b.title = ve ? 'Ocultar la contraseña' : 'Mostrar la contraseña';
      const s = document.createElementNS(P, 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
      for (const d of [...OJO, ...(ve ? ['M4 4l16 16'] : [])]) { const p = document.createElementNS(P, 'path'); p.setAttribute('d', d); s.append(p); }
      b.replaceChildren(s);
    };
    b.addEventListener('click', () => { const x = i.selectionStart; i.type = i.type === 'password' ? 'text' : 'password'; pintar(); i.focus(); try { i.setSelectionRange(x, x); } catch { /* sin selección */ } });
    i.form?.addEventListener('submit', () => { i.type = 'password'; pintar(); }, true);
    caja.append(i, b); pintar();
  }
})();
