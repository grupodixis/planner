/* Planéalo · ⚙ Ajustes › Unidades de medida.
   La lista de unidades que se eligen en escandallos, pedidos e inventario. El código (ml, m2, barra…) es lo que se guarda
   y no se cambia; el nombre, la magnitud y los sinónimos sí («m, metros» → ml al importar o al leer albaranes).
   Quitar: si nadie la usa se borra; si está en uso se desactiva (deja de ofrecerse, lo guardado se queda). */
(() => {
  'use strict';
  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (['checked', 'disabled', 'hidden', 'selected'].includes(k)) n[k] = !!v;
      else if (k === 'value') n.value = v ?? '';
      else if (v != null && v !== false) n.setAttribute(k, v === true ? '' : v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };
  const api = (...a) => window.s360.api(...a);
  const aviso = (m) => window.s360.aviso(m);
  const E = { lista: [], mag: {}, usos: {}, inactivas: false, puede: false };

  const selMag = (v) => el('select', { 'aria-label': 'Magnitud' }, Object.entries(E.mag).map(([k, t]) => el('option', { value: k, selected: k === v }, t)));

  async function cargar() {
    const d = await api('GET', '/api/unidades');
    E.lista = d.unidades; E.mag = d.magnitudes;
    if (E.puede) E.usos = await api('GET', '/api/unidades/usos').catch(() => ({}));
    window.s360.unidades(true);
    pintar();
  }

  async function guardar(codigo, cambio, fila) {
    try { await api('PUT', `/api/unidades/${encodeURIComponent(codigo)}`, cambio); fila?.classList.add('ud-ok'); setTimeout(() => fila?.classList.remove('ud-ok'), 900); Object.assign(E.lista.find((u) => u.codigo === codigo), cambio); }
    catch (e) { aviso(e.message); cargar(); }
  }

  async function quitar(u) {
    const n = E.usos[u.codigo] || 0;
    const ok = await window.s360.preguntar(n ? `Desactivar «${u.codigo}»` : `Quitar «${u.codigo}»`, n
      ? `Se usa en ${n} línea(s), así que no se borra: deja de ofrecerse y lo guardado se queda como está.`
      : `${u.nombre}: nadie la usa, se borra de la lista.`, [{ valor: 'no', texto: 'Cancelar' }, { valor: 'si', texto: n ? 'Desactivar' : 'Quitar', clase: 'peligro' }]);
    if (ok !== 'si') return;
    try { const r = await api('DELETE', `/api/unidades/${encodeURIComponent(u.codigo)}`); aviso(r.desactivada ? `«${u.codigo}» desactivada` : `«${u.codigo}» quitada`); cargar(); }
    catch (e) { aviso(e.message); }
  }

  function fila(u) {
    const tr = el('tr', { class: u.activa ? '' : 'ud-inactiva' });
    const ed = E.puede;
    const nombre = el('input', { value: u.nombre, maxlength: 60, 'aria-label': `Nombre de ${u.codigo}`, readonly: !ed });
    nombre.addEventListener('change', () => guardar(u.codigo, { nombre: nombre.value.trim() }, tr));
    const mag = selMag(u.magnitud); mag.disabled = !ed;
    mag.addEventListener('change', () => guardar(u.codigo, { magnitud: mag.value }, tr));
    const sin = el('input', { value: u.sinonimos || '', maxlength: 300, placeholder: 'm, metros, mts…', 'aria-label': `Sinónimos de ${u.codigo}`, readonly: !ed });
    sin.addEventListener('change', () => guardar(u.codigo, { sinonimos: sin.value }, tr));
    const n = E.usos[u.codigo];
    tr.append(
      el('td', { class: 'ud-cod' }, el('b', {}, u.codigo)),
      el('td', {}, nombre), el('td', {}, mag), el('td', {}, sin),
      el('td', { class: 'num' }, n == null ? '' : n ? String(n) : '—'),
      el('td', { class: 'ud-acc' }, ed ? (u.activa
        ? el('button', { class: 'ghost', title: n ? 'Está en uso: se desactiva' : 'Nadie la usa: se borra', onclick: () => quitar(u) }, n ? 'Desactivar' : 'Quitar')
        : el('button', { class: 'ghost', onclick: async () => { await guardar(u.codigo, { activa: true }); cargar(); } }, 'Reactivar')) : null));
    return tr;
  }

  function formAlta() {
    const cod = el('input', { placeholder: 'Código: ml, caja…', maxlength: 20, 'aria-label': 'Código', required: true });
    const nom = el('input', { placeholder: 'Nombre: Metro lineal', maxlength: 60, 'aria-label': 'Nombre', required: true });
    const mag = selMag('cantidad');
    const sin = el('input', { placeholder: 'Sinónimos (opcional): m, metros', maxlength: 300, 'aria-label': 'Sinónimos' });
    return el('form', { class: 'ud-alta', onsubmit: async (ev) => {
      ev.preventDefault();
      try { const r = await api('POST', '/api/unidades', { codigo: cod.value, nombre: nom.value, magnitud: mag.value, sinonimos: sin.value }); aviso(`Unidad «${r.codigo}» dada de alta`); cargar(); }
      catch (e) { aviso(e.message); }
    } }, el('b', {}, '＋ Nueva unidad'), cod, nom, mag, sin, el('button', { type: 'submit' }, 'Dar de alta'));
  }

  function pintar() {
    const vis = E.lista.filter((u) => u.activa || E.inactivas);
    const nIn = E.lista.filter((u) => !u.activa).length;
    const grupos = new Map();
    for (const u of vis) { if (!grupos.has(u.magnitud)) grupos.set(u.magnitud, []); grupos.get(u.magnitud).push(u); }
    document.querySelector('#panel-ud').replaceChildren(...[
      el('div', { class: 'aj-cab' }, el('h2', {}, el('a', { href: '/ajustes.html', class: 'ud-volver' }, '⚙ Ajustes'), ' › Unidades de medida'),
        el('p', { class: 'ayuda' }, 'Las unidades que se eligen en los escandallos, los pedidos y el inventario. El ', el('b', {}, 'código'), ' es lo que se guarda y no se cambia; los ', el('b', {}, 'sinónimos'), ' sirven para reconocer lo que viene escrito de otra forma (presupuestos importados, albaranes): «m, metros» → ml.')),
      E.puede ? formAlta() : null,
      nIn ? el('label', { class: 'ud-filtro' }, el('input', { type: 'checkbox', checked: E.inactivas, onchange: (ev) => { E.inactivas = ev.target.checked; pintar(); } }), ` Ver también las desactivadas (${nIn})`) : null,
      el('div', { class: 'tabla-scroll' }, el('table', { class: 'tabla ud-tabla' },
        el('thead', {}, el('tr', {}, el('th', {}, 'Código'), el('th', {}, 'Nombre'), el('th', {}, 'Magnitud'), el('th', {}, 'Sinónimos'), el('th', { class: 'num', title: 'Líneas de escandallo, pedidos, artículos, lotes y presupuestos que la usan' }, 'En uso'), el('th', {}, ''))),
        [...grupos].map(([m, us]) => el('tbody', {}, el('tr', { class: 'ud-grupo' }, el('th', { colspan: 6 }, E.mag[m] || m)), us.map(fila)))))].filter(Boolean));
  }

  (async () => {
    let yo; try { yo = await api('GET', '/api/me'); } catch { return; }
    window.s360.iniciar(yo);
    E.puede = ['compras', 'logistica', 'escandallo', 'usuarios'].some((k) => window.s360.tiene(k));
    cargar().catch((e) => aviso(e.message));
  })();
})();
