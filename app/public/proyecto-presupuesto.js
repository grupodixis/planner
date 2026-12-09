/* Planéalo · 💶 Presupuesto del proyecto (ficha del proyecto).
   window.s360presProyecto.montar(caja, { proyecto_id, toast })
   · Vincular un presupuesto hecho después: cada partida del presupuesto → una partida del proyecto (o nueva, o «no se ejecuta»).
   · «Presupuestar este proyecto»: crea el presupuesto desde el proyecto, ya vinculado.
   · Avisos de horas y material que se alejan (presupuesto frente a tareas y escandallo). */
(() => {
  'use strict';
  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (['selected', 'disabled'].includes(k)) n[k] = !!v;
      else if (k === 'value') n.value = v ?? '';
      else if (v != null && v !== false) n.setAttribute(k, v === true ? '' : v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };
  const api = (...a) => window.s360.api(...a);
  const eur = (n) => `${Number(n || 0).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
  const puede = () => ['proyectos', 'escandallo', 'presupuestos', 'costes'].some((k) => window.s360.tiene(k));
  const ABIERTOS = new Set();

  function montar(caja, o) {
    const toast = o.toast || ((m) => window.s360.aviso(m));
    const cargar = async () => {
      try { pintar(await api('GET', `/api/proyectos/${o.proyecto_id}/presupuesto`)); } catch (e) { caja.replaceChildren(el('p', { class: 'error' }, e.message)); }
    };
    function pintar(d) {
      const n = d.partidas.length; const v = d.partidas.filter((x) => x.vinculada).length;
      const resumen = d.presupuestos.length
        ? [d.presupuestos.map((p) => el('a', { href: p.v2 ? `/presupuestos2.html?p=${p.id}` : `/presupuestos.html?id=${p.id}`, target: '_blank' }, p.codigo)).flatMap((a, i) => (i ? [', ', a] : [a])),
          ` · ${v} de ${n} partidas · venta ${eur(d.venta)}`]
        : el('span', { class: 'pp-sin' }, '⚠ sin presupuesto');
      const cuerpo = el('div', { class: 'pp-cuerpo' },
        d.presupuestos.length ? el('table', { class: 'pp-tabla' }, d.partidas.map((pa) => el('tr', {},
          el('td', {}, el('b', {}, pa.codigo || ''), ` ${pa.nombre}`), el('td', { class: 'num' }, pa.vinculada ? eur(pa.pvp) : el('span', { class: 'ayuda' }, 'sin vincular'))))) : null,
        d.avisos.length ? el('details', { class: 'pp-avisos' }, el('summary', {}, el('b', {}, `⚠ Lo que se aleja del presupuesto (${d.avisos.length})`)),
          d.partidas.filter((pa) => d.avisos.some((a) => a.partida_id === pa.id)).map((pa) => [el('div', { class: 'pp-av-part' }, `${pa.codigo || ''} ${pa.nombre}`),
            el('ul', {}, d.avisos.filter((a) => a.partida_id === pa.id).map((a) => el('li', {}, a.texto)))])) : null,
        puede() ? el('div', { class: 'pp-bts' },
          el('button', { type: 'button', onclick: () => vincular() }, d.presupuestos.length ? '🔗 Cambiar los vínculos' : '🔗 Vincular un presupuesto'),
          !d.presupuestos.length ? el('button', { type: 'button', onclick: presupuestar }, '📐 Presupuestar este proyecto') : null,
          d.presupuestos.length ? el('button', { type: 'button', class: 'ghost', title: 'Vuelve a leer importes y costes del presupuesto (si ha cambiado)', onclick: async () => {
            try { pintar(await api('POST', `/api/proyectos/${o.proyecto_id}/presupuesto/actualizar`)); toast('Actualizado desde el presupuesto'); } catch (e) { toast(e.message, true); }
          } }, '⟳ Actualizar') : null) : null);
      const det = el('details', { class: 'pl-bloque pl-plegable pl-compacto pp-bloque' }, el('summary', {}, el('span', {}, '💶 Presupuesto · ', resumen)), cuerpo);
      det.open = ABIERTOS.has(o.proyecto_id) || (!d.presupuestos.length && false);
      det.addEventListener('toggle', () => { if (det.open) ABIERTOS.add(o.proyecto_id); else ABIERTOS.delete(o.proyecto_id); });
      caja.replaceChildren(det);
    }

    async function presupuestar(ev) {
      const b = ev.currentTarget;
      if (!window.confirm('Se crea un presupuesto con las partidas del proyecto: su escandallo como material, las horas de las tareas como mano de obra y los trabajos de fuera como subcontratas, con los precios de la lista y la tarifa. Queda vinculado. ¿Seguir?')) return;
      b.disabled = true; b.textContent = 'Preparando…';
      try {
        const r = await api('POST', `/api/proyectos/${o.proyecto_id}/presupuestar`, {});
        toast('Presupuesto creado y vinculado: revisa precios y descripción'); window.open(`/presupuestos2.html?p=${r.presupuesto_id}`, '_blank'); cargar();
      } catch (e) { toast(e.message, true); b.disabled = false; b.textContent = '📐 Presupuestar este proyecto'; }
    }

    async function vincular() {
      const d = el('dialog', { class: 'dlg-pregunta pp-dlg' });
      const cerrar = () => { d.close(); d.remove(); };
      const buscar = el('input', { type: 'search', placeholder: '🔎 Presupuesto (código, título, cliente…)', class: 'pp-buscar' });
      const lista = el('div', { class: 'pp-lista' });
      const zona = el('div', {});
      const elegir = async (pr) => {
        let r; try { r = await api('GET', `/api/proyectos/${o.proyecto_id}/presupuesto/propuesta?presupuesto_id=${pr.id}${pr.v2 ? '&v2=1' : ''}`); } catch (e) { return toast(e.message, true); }
        const sels = r.presupuesto.partidas.map((pa) => {
          const s = el('select', { 'aria-label': `Destino de ${pa.nombre}` },
            el('option', { value: '' }, '— sin vincular —'),
            r.partidas.map((x) => el('option', { value: x.id, selected: pa.propuesta === x.id }, `${x.codigo || ''} ${x.nombre}`)),
            el('option', { value: 'nueva', selected: pa.propuesta === 'nueva' }, '＋ Partida nueva en el proyecto'),
            el('option', { value: 'no', selected: pa.propuesta === 'no' }, '✕ No se ejecuta'));
          return { pa, s };
        });
        zona.replaceChildren(
          el('h3', {}, `${r.presupuesto.codigo} · ${r.presupuesto.titulo}`, el('span', { class: 'ayuda' }, ` · ${r.presupuesto.estado} · ${eur(r.presupuesto.venta)}`)),
          el('p', { class: 'ayuda' }, 'A qué partida del proyecto va cada una. Propuesto por parecido de nombres: revísalo. Varias a la misma partida se suman.'),
          el('table', { class: 'pp-tabla pp-map' },
            el('thead', {}, el('tr', {}, el('th', {}, 'Partida del presupuesto'), el('th', { class: 'num' }, 'Venta'), el('th', { class: 'num' }, 'Horas'), el('th', {}, '→ Partida del proyecto'))),
            el('tbody', {}, sels.map(({ pa, s }) => el('tr', {}, el('td', {}, el('b', {}, pa.codigo || ''), ` ${pa.nombre}`), el('td', { class: 'num' }, eur(pa.venta)), el('td', { class: 'num' }, pa.horas ? `${pa.horas} h` : '—'), el('td', {}, s))))),
          el('div', { class: 'acciones' }, el('button', { type: 'button', onclick: cerrar }, 'Cancelar'),
            el('button', { type: 'button', class: 'primario', onclick: async (ev) => {
              ev.currentTarget.disabled = true;
              try {
                const est = await api('PUT', `/api/proyectos/${o.proyecto_id}/presupuesto`, { presupuesto_id: r.presupuesto.id, v2: !!r.presupuesto.v2, vinculos: sels.map(({ pa, s }) => ({ pres_partida_id: pa.id, partida_id: s.value === '' ? null : /^\d+$/.test(s.value) ? Number(s.value) : s.value })) });
                cerrar(); ABIERTOS.add(o.proyecto_id); pintar(est);
                toast(est.avisos.length ? `Vinculado · ${est.avisos.length} aviso(s) de horas o material` : 'Vinculado');
                o.alCambiar?.();
              } catch (e) { toast(e.message, true); ev.target.disabled = false; }
            } }, '🔗 Vincular')));
      };
      let tb;
      const pintarLista = async () => {
        try {
          const rs = await api('GET', `/api/proyectos/${o.proyecto_id}/presupuesto/candidatos?q=${encodeURIComponent(buscar.value.trim())}`);
          lista.replaceChildren(...rs.map((p) => el('button', { type: 'button', class: `pp-cand${p.mismo ? ' mismo' : ''}`, onclick: () => elegir(p) },
            el('b', {}, p.codigo), ` ${p.titulo}`, el('small', {}, ` · ${[p.cliente, p.obra, p.estado, p.v2 ? null : 'antiguo'].filter(Boolean).join(' · ')}${p.mismo ? ' · mismo cliente/obra' : ''}`))));
          if (!rs.length) lista.replaceChildren(el('p', { class: 'ayuda' }, 'No hay presupuestos con eso.'));
        } catch (e) { toast(e.message, true); }
      };
      buscar.addEventListener('input', () => { clearTimeout(tb); tb = setTimeout(pintarLista, 300); });
      d.append(el('h2', {}, '🔗 Vincular un presupuesto'), buscar, lista, zona);
      d.addEventListener('cancel', (ev) => { ev.preventDefault(); cerrar(); });
      document.body.append(d); d.showModal(); buscar.focus();
      pintarLista();
    }
    cargar();
    return { cargar };
  }
  window.s360presProyecto = { montar };
})();
