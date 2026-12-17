/* 💬 @nombre en cualquier caja de texto de Planéalo: al escribir «@» y unas letras sale la lista de personas; con ↑ ↓ y
   Intro (o un clic) queda «@Nombre Apellido». Al guardar, el servidor avisa a esa persona (src/menciones.js). */
(() => {
  'use strict';
  if (window.__menciones) return; window.__menciones = true;
  const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const TIPOS_NO = ['password', 'email', 'url', 'number', 'date', 'time', 'datetime-local', 'month', 'week', 'color', 'range', 'file', 'checkbox', 'radio', 'hidden', 'tel'];
  let personas = null; let pidiendo = null;
  const cargar = () => pidiendo || (pidiendo = fetch('/api/menciones/personas', { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : [])).then((l) => { personas = l.map((p) => ({ ...p, n: norm(p.nombre) })); return personas; }).catch(() => { pidiendo = null; return []; }));

  let caja = null; let campo = null; let opciones = []; let i = 0; let desde = 0;
  const cerrar = () => { caja?.remove(); caja = null; campo = null; opciones = []; };
  const valido = (t) => t && (t.tagName === 'TEXTAREA' || (t.tagName === 'INPUT' && !TIPOS_NO.includes((t.type || 'text').toLowerCase()))) && !t.readOnly && !t.disabled && t.dataset.menciones !== 'no';

  function pintar() {
    if (!caja) {
      caja = document.createElement('div');
      caja.className = 'menciones-lista'; caja.setAttribute('role', 'listbox');
      Object.assign(caja.style, { position: 'fixed', zIndex: 100000, minWidth: '220px', maxWidth: '320px', background: '#202024', border: '1px solid #3a3a44', borderRadius: '8px', boxShadow: '0 8px 24px #0008', padding: '4px', font: '13px Inter, system-ui, sans-serif', color: '#e6e6e6' });
      document.body.append(caja);
    }
    const r = campo.getBoundingClientRect();
    const abajo = window.innerHeight - r.bottom > 220;
    Object.assign(caja.style, { left: `${Math.min(r.left, window.innerWidth - 330)}px`, top: abajo ? `${r.bottom + 4}px` : '', bottom: abajo ? '' : `${window.innerHeight - r.top + 4}px` });
    caja.replaceChildren(...opciones.map((p, k) => {
      const b = document.createElement('div');
      b.setAttribute('role', 'option'); b.setAttribute('aria-selected', String(k === i));
      Object.assign(b.style, { padding: '6px 10px', borderRadius: '6px', cursor: 'pointer', background: k === i ? '#1f3550' : 'transparent' });
      b.textContent = `@${p.nombre}`;
      b.addEventListener('mousedown', (ev) => { ev.preventDefault(); i = k; elegir(); });
      return b;
    }));
  }

  function elegir() {
    const p = opciones[i]; if (!p || !campo) return;
    const pos = campo.selectionStart;
    const antes = campo.value.slice(0, desde); const despues = campo.value.slice(pos);
    const ins = `@${p.nombre} `;
    campo.value = antes + ins + despues.replace(/^\s+/, '');
    const c = (antes + ins).length;
    campo.setSelectionRange(c, c);
    campo.dispatchEvent(new Event('input', { bubbles: true }));
    cerrar();
  }

  async function mirar(t) {
    if (!valido(t) || t.selectionStart == null) return cerrar();
    const antes = t.value.slice(0, t.selectionStart);
    const m = antes.match(/(^|[\s(¡¿"'«[{,;:])@([\p{L}\d._-]{0,20})$/u);
    if (!m) return cerrar();
    const lista = personas || await cargar();
    const q = norm(m[2]);
    const yo = window.s360?.usuario?.()?.id;
    opciones = lista.filter((p) => p.id !== yo && (!q || p.n.split(/\s+/).some((w) => w.startsWith(q)) || p.n.startsWith(q))).slice(0, 7);
    if (!opciones.length) return cerrar();
    campo = t; desde = antes.length - m[2].length - 1; i = Math.min(i, opciones.length - 1);
    pintar();
  }

  document.addEventListener('input', (ev) => { if (ev.isTrusted) { i = 0; mirar(ev.target); } }, true);
  document.addEventListener('keydown', (ev) => {
    if (!caja || ev.target !== campo) return;
    if (ev.key === 'ArrowDown') { i = (i + 1) % opciones.length; pintar(); }
    else if (ev.key === 'ArrowUp') { i = (i - 1 + opciones.length) % opciones.length; pintar(); }
    else if (ev.key === 'Enter' || ev.key === 'Tab') elegir();
    else if (ev.key === 'Escape') cerrar();
    else return;
    ev.preventDefault(); ev.stopImmediatePropagation();
  }, true);
  document.addEventListener('focusout', (ev) => { if (ev.target === campo) setTimeout(cerrar, 150); }, true);
  window.addEventListener('scroll', () => { if (caja && campo) pintar(); }, true);
})();
