/* Planéalo · Rendimientos reales. Lo que cuesta cada concepto del desglose, medido en los partes de las
   tareas ya terminadas. Es lo que el compositor y el presupuestador usan para estimar las horas, por
   delante de los rendimientos escritos a mano en las Skills. Aquí solo se mira y se recalcula. */
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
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
  const aviso = (t) => window.s360.aviso(t);
  const num = (n, d = 3) => (n == null ? '—' : Number(n).toLocaleString('es-ES', { maximumFractionDigits: d }));
  const horas = (n) => (n == null ? '—' : `${Number(n).toLocaleString('es-ES', { maximumFractionDigits: 1 })} h`);
  const dia = (f) => (f ? new Date(f).toLocaleDateString('es-ES') : '—');
  const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

  let d = null; let soloFiables = true; let busca = '';

  // Cuánto se separan las muestras entre sí: por encima del 40 % el número orienta, pero no manda
  const claseDesvio = (p) => (p == null ? '' : Math.abs(p) >= 25 ? 'mal' : Math.abs(p) >= 10 ? 'ojo' : 'bien');

  function filas() {
    return (d?.rendimientos || []).filter((r) => (!soloFiables || r.fiable)
      && (!busca || norm(`${r.etiqueta} ${r.unidad} ${r.fase || ''}`).includes(busca)));
  }

  function pintar() {
    $('#rd-intro').replaceChildren(
      'De cada tarea terminada que lleva desglose se compara lo previsto (concepto × cantidad × rendimiento) con las horas reales de los partes. ',
      'El desvío de la tarea se reparte entre sus conceptos en proporción a sus horas, porque no se puede saber cuál se alargó; ',
      el('b', {}, 'las muestras «sin repartir»'), ' son tareas de un solo concepto, que lo miden sin repartir nada y son las que sostienen el número. ',
      `Se miran los últimos ${d?.meses || 18} meses y hacen falta ${d?.minimas || 3} tareas para darlo por bueno. `,
      el('b', {}, 'El compositor y el presupuestador ya lo usan'), ' por delante de los rendimientos de las Skills. ',
      d?.calculado_en ? `Calculado el ${new Date(d.calculado_en).toLocaleString('es-ES')}.` : 'Sin calcular todavía.');

    const lista = filas();
    const cab = el('thead', {}, el('tr', {},
      el('th', {}, 'Concepto'), el('th', {}, 'Unidad'), el('th', {}, 'Fase'),
      el('th', { class: 'num' }, 'Se estimó'), el('th', { class: 'num' }, 'Real'), el('th', { class: 'num' }, 'Desvío'),
      el('th', { class: 'num' }, 'Dispersión'), el('th', { class: 'num' }, 'Tareas'), el('th', { class: 'num' }, 'Horas reales'), el('th', {}, '')));

    if (!lista.length) {
      $('#rd-tabla').replaceChildren(cab, el('tbody', {}, el('tr', {}, el('td', { colspan: 10 },
        d?.rendimientos?.length ? 'Nada con ese filtro.'
          : 'Todavía no hay nada medido: hacen falta tareas terminadas que vengan del compositor (con desglose) y con horas apuntadas en el parte.'))));
      return;
    }

    $('#rd-tabla').replaceChildren(cab, el('tbody', {}, lista.map((r) => el('tr', { class: r.fiable ? '' : 'rd-flojo' },
      el('td', {}, el('b', {}, r.etiqueta), r.fiable ? null : el('span', { class: 'rd-pocas', title: `Solo ${r.muestras} tarea(s): pocas para fiarse` }, ' pocas muestras')),
      el('td', {}, r.unidad),
      el('td', {}, r.fase || '—'),
      el('td', { class: 'num' }, num(r.rendimiento_usado)),
      el('td', { class: 'num' }, el('b', {}, num(r.rendimiento_real))),
      el('td', { class: `num ${claseDesvio(r.desvio_pct)}` }, r.desvio_pct == null ? '—' : `${r.desvio_pct > 0 ? '+' : ''}${r.desvio_pct} %`),
      el('td', { class: 'num' }, r.dispersion_pct == null ? '—' : `${r.dispersion_pct} %`),
      el('td', { class: 'num', title: r.exactas ? `${r.exactas} sin repartir` : 'todas repartidas entre varios conceptos' },
        `${r.muestras}${r.exactas ? ` · ${r.exactas}✓` : ''}`),
      el('td', { class: 'num' }, horas(r.horas_real)),
      el('td', {}, el('button', { type: 'button', class: 'ghost mini', onclick: () => verMuestras(r) }, 'De dónde sale'))))));
  }

  async function verMuestras(r) {
    const dlg = el('dialog', { class: 'dlg rd-dlg' }, el('h3', {}, `⏱ ${r.etiqueta} · ${num(r.rendimiento_real)} h/${r.unidad}`));
    const cuerpo = el('div', {}, el('p', { class: 'ayuda' }, 'Buscando las tareas…'));
    dlg.append(cuerpo, el('div', { class: 'ctb-barra' }, el('button', { type: 'button', class: 'ghost', onclick: () => dlg.close() }, 'Cerrar')));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg); dlg.showModal();
    let m;
    try { m = await api('GET', `/api/rendimientos/detalle?concepto=${encodeURIComponent(r.concepto)}&unidad=${encodeURIComponent(r.unidad)}`); }
    catch (e) { cuerpo.replaceChildren(el('p', { class: 'mal' }, e.message)); return; }
    cuerpo.replaceChildren(
      el('p', { class: 'ayuda' }, `${m.muestras.length} línea${m.muestras.length > 1 ? 's' : ''} de desglose en tareas terminadas. `,
        '«Sin repartir» quiere decir que la tarea solo tenía este concepto, así que su rendimiento es exacto.'),
      el('div', { class: 'tabla-scroll' }, el('table', { class: 'tabla rd-tabla' },
        el('thead', {}, el('tr', {}, el('th', {}, 'Tarea'), el('th', {}, 'Proyecto'), el('th', {}, 'Terminada'),
          el('th', { class: 'num' }, 'Cantidad'), el('th', { class: 'num' }, 'Previsto'), el('th', { class: 'num' }, 'Real'),
          el('th', { class: 'num' }, 'Rendimiento'), el('th', {}, ''))),
        el('tbody', {}, m.muestras.map((x) => el('tr', {},
          el('td', {}, x.tarea),
          el('td', {}, x.proyecto_id ? el('a', { href: `/proyectos.html?p=${x.proyecto_id}` }, x.proyecto) : x.proyecto),
          el('td', {}, dia(x.hecha_en)),
          el('td', { class: 'num' }, `${num(x.cantidad, 2)} ${r.unidad}`),
          el('td', { class: 'num' }, horas(x.horas_prev)),
          el('td', { class: 'num' }, horas(x.horas_real)),
          el('td', { class: 'num' }, el('b', {}, num(x.rendimiento_real)), el('span', { class: 'rd-est' }, ` · se estimó ${num(x.rendimiento_usado)}`)),
          el('td', {}, x.exacta ? el('span', { class: 'rd-exacta', title: 'La tarea solo tenía este concepto: su rendimiento es exacto' }, '✓ exacta') : el('span', { class: 'rd-est' }, 'repartida'))))))));
  }

  async function cargar() { d = await api('GET', '/api/rendimientos'); pintar(); }

  async function iniciar() {
    let yo;
    try { yo = await api('GET', '/api/me'); } catch { location.href = '/login.html'; return; }
    window.s360.iniciar(yo);
    $('#rd-solo-fiables').onchange = (ev) => { soloFiables = ev.target.checked; pintar(); };
    $('#rd-buscar').oninput = (ev) => { busca = norm(ev.target.value.trim()); pintar(); };
    $('#rd-recalcular').onclick = async (ev) => {
      ev.target.disabled = true;
      try { d = await api('POST', '/api/rendimientos/recalcular'); aviso(`${d.conceptos} conceptos medidos en ${d.tareas} tareas terminadas`); pintar(); }
      catch (e) { aviso(e.message); } finally { ev.target.disabled = false; }
    };
    try { await cargar(); } catch (e) { $('#rd-tabla').replaceChildren(el('tbody', {}, el('tr', {}, el('td', {}, e.message)))); }
  }
  iniciar();
})();
