/* Planéalo · ⚙ Ajustes › 🧹 Reiniciar datos.
   Bloques a vaciar (con cuántos registros tienen), lo que se conserva siempre, vista previa (se hace y se deshace),
   copia automática antes de borrar, restaurar la última copia y borrar copias (con sus archivos en disco). */
(() => {
  'use strict';
  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (['checked', 'disabled'].includes(k)) n[k] = !!v;
      else if (k === 'value') n.value = v ?? '';
      else if (v != null && v !== false) n.setAttribute(k, v === true ? '' : v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };
  const api = (...a) => window.s360.api(...a);
  const aviso = (m) => window.s360.aviso(m);
  const num = (n) => Number(n || 0).toLocaleString('es-ES');
  const cuando = (f) => (f ? new Date(f).toLocaleString('es-ES', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
  const NOMBRE = { proyectos: 'Proyectos', compras: 'Compras', costes: 'Facturas y gastos', presupuestos: 'Presupuestos', inventario: 'Inventario', actividad: 'Capturas e historial', correo: 'Correo', ausencias: 'Ausencias' };
  const panel = () => document.querySelector('#panel-rs');

  async function pintar() {
    const d = await api('GET', '/api/reinicio');
    const marcas = new Map(d.bloques.map((b) => [b.clave, b.def]));
    const releer = el('input', { type: 'checkbox', checked: true });
    const resultado = el('div', { class: 'rs-resultado' });
    const elegidos = () => [...marcas].filter(([, v]) => v).map(([k]) => k);
    const confirmar = el('input', { placeholder: 'Escribe REINICIAR', autocomplete: 'off', class: 'rs-confirmar' });
    const btBorrar = el('button', { type: 'button', class: 'peligro', disabled: true }, '🧹 Vaciar lo marcado');
    let simulado = null;
    const invalidar = () => { simulado = null; btBorrar.disabled = true; resultado.replaceChildren(el('p', { class: 'ayuda' }, 'Pulsa «Ver qué se borraría» para ver la vista previa.')); };
    confirmar.oninput = () => { btBorrar.disabled = !simulado || confirmar.value.trim() !== 'REINICIAR'; };

    const tablaRes = (r) => {
      const filas = Object.entries(r.borradas).sort((a, b) => b[1] - a[1]);
      const total = filas.reduce((a, [, n]) => a + n, 0);
      return [el('p', {}, el('b', {}, `Se borran ${num(total)} registros`), ` de ${filas.length} tablas.`),
        el('details', {}, el('summary', {}, 'Tabla a tabla'), el('table', { class: 'tabla rs-tabla' }, filas.map(([t, n]) => el('tr', {}, el('td', {}, t), el('td', { class: 'num' }, num(n)))))),
        Object.keys(r.arreglos).length ? el('p', { class: 'ayuda' }, 'Además, en lo que se conserva: ',
          Object.entries(r.arreglos).map(([t, x]) => `${t} (${[x.quitadas ? `${num(x.quitadas)} quitadas` : '', x.vaciadas ? `${num(x.vaciadas)} sin enlace` : ''].filter(Boolean).join(', ')})`).join(' · '),
          '. «Sin enlace» = se conserva la fila, sin el dato que apuntaba a lo borrado (p. ej. un precio que venía de un pedido).') : null];
    };

    panel().replaceChildren(...[
      el('div', { class: 'aj-cab' }, el('h2', {}, el('a', { href: '/ajustes.html', class: 'ud-volver' }, '⚙ Ajustes'), ' › 🧹 Reiniciar datos'),
        el('p', { class: 'ayuda' }, 'Para empezar a trabajar de verdad después de las pruebas: se vacía lo marcado y se conserva lo demás. Antes de borrar se guarda una copia de todo lo que cambia, que se puede restaurar.')),
      !d.superusuario ? el('p', { class: 'error' }, 'La base de datos no deja hacerlo desde aquí (el usuario no es superusuario).') : null,
      el('div', { class: 'rs-cols' },
        el('section', {}, el('h3', {}, 'Vaciar'), d.bloques.map((b) => el('label', { class: 'rs-bloque' },
          el('input', { type: 'checkbox', checked: b.def, onchange: (ev) => { marcas.set(b.clave, ev.target.checked); invalidar(); } }),
          el('span', {}, el('b', {}, b.nombre), el('small', { class: 'rs-n' }, ` · ${num(b.filas)} registros`), el('br'), el('small', { class: 'ayuda' }, b.ayuda)))),
        el('label', { class: 'rs-bloque' }, releer, el('span', {}, el('b', {}, 'Volver a leer las peticiones de presupuesto del correo'), el('br'),
          el('small', { class: 'ayuda' }, 'Si se vacían los presupuestos y se conserva el correo: la IA vuelve a crear los presupuestos de las peticiones recibidas. No se vuelve a contestar a los clientes.')))),
        el('section', {}, el('h3', {}, 'Se conserva siempre'), el('ul', { class: 'rs-siempre' }, d.siempre.map((x) => el('li', {}, `✔ ${x}`))))),
      el('div', { class: 'ctb-barra' }, el('button', { type: 'button', class: 'primario', onclick: async (ev) => {
        ev.currentTarget.disabled = true;
        resultado.replaceChildren(el('p', { class: 'ayuda' }, 'Calculando…'));
        try { simulado = await api('POST', '/api/reinicio/simular', { bloques: elegidos() }); resultado.replaceChildren(el('h3', {}, 'Vista previa'), ...tablaRes(simulado)); confirmar.oninput(); }
        catch (e) { resultado.replaceChildren(el('p', { class: 'error' }, e.message)); }
        ev.target.disabled = false;
      } }, '👁 Ver qué se borraría')),
      resultado,
      el('div', { class: 'ctb-barra rs-final' }, confirmar, btBorrar),
      el('h3', {}, 'Copias'),
      d.copias.length ? el('table', { class: 'tabla rs-tabla' }, d.copias.map((c, i) => el('tr', {},
        el('td', {}, el('b', {}, cuando(c.en) || c.nombre), el('br'), el('small', { class: 'ayuda' }, `${(c.bloques || []).map((k) => NOMBRE[k] || k).join(', ')} · ${c.tablas} tablas`)),
        el('td', {}, i === 0 ? el('button', { type: 'button', onclick: async () => {
          const t = window.prompt('Se sustituye lo que hay ahora en esas tablas por lo de la copia (lo que se haya hecho después en ellas se pierde). Escribe RESTAURAR para seguir:');
          if (t !== 'RESTAURAR') return;
          try { const r = await api('POST', `/api/reinicio/copias/${c.nombre}/restaurar`, { confirmar: 'RESTAURAR' }); aviso(`Restaurado: ${num(Object.values(r.restaurado).reduce((a, n) => a + n, 0))} registros`); pintar(); } catch (e) { aviso(e.message); }
        } }, '↩ Restaurar') : null),
        el('td', {}, el('button', { type: 'button', class: 'ghost', onclick: async () => {
          if (!window.confirm('¿Borrar esta copia? Ya no se podrá restaurar y se borran del disco los archivos (fotos, planos, PDF) de lo que se vació.')) return;
          try { const r = await api('DELETE', `/api/reinicio/copias/${c.nombre}`); aviso(`Copia borrada${r.archivos ? ` · ${r.archivos} archivos` : ''}`); pintar(); } catch (e) { aviso(e.message); }
        } }, '🗑 Borrar copia'))))) : el('p', { class: 'ayuda' }, 'Ninguna.'),
      d.historial.length ? el('p', { class: 'ayuda' }, 'Reinicios: ', d.historial.slice(-5).reverse().map((h) => `${cuando(h.en)} · ${h.por} · ${num(h.filas)} registros`).join(' · ')) : null].filter(Boolean));

    btBorrar.onclick = async () => {
      if (confirmar.value.trim() !== 'REINICIAR') return;
      btBorrar.disabled = true; btBorrar.textContent = 'Vaciando…';
      try {
        const r = await api('POST', '/api/reinicio', { bloques: elegidos(), confirmar: 'REINICIAR', releer: releer.checked });
        aviso(`Hecho. Copia guardada${r.releidos ? ` · ${r.releidos} correos volviendo a leerse` : ''}`);
        await pintar();
        resultado.replaceChildren(el('h3', {}, '✔ Hecho'), ...tablaRes(r));
      } catch (e) { aviso(e.message); btBorrar.disabled = false; btBorrar.textContent = '🧹 Vaciar lo marcado'; }
    };
    invalidar();
  }

  (async () => {
    let yo; try { yo = await api('GET', '/api/me'); } catch { return; }
    window.s360.iniciar(yo);
    pintar().catch((e) => aviso(e.message));
  })();
})();
