/* s360_planificacion · Control de costes y tiempos por proyecto (presupuesto · real · previsión · margen) */
(() => {
  'use strict';

  const $ = (s) => document.querySelector(s);
  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k === 'value') n.value = v ?? '';
      else if (v !== false && v != null) n.setAttribute(k, v === true ? '' : v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };
  const api = (...a) => window.s360.api(...a);
  function toast(msg, error = false) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = `toast ver${error ? ' error' : ''}`;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => (t.className = 'toast'), 2600);
  }

  const nf1 = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 1 });
  const nfE = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
  const h = (x) => (x ? `${nf1.format(x)} h` : '—');
  const eur = (x) => (x == null ? '—' : nfE.format(x));
  const eur0 = (x) => (x ? nfE.format(x) : '—');
  const pctTxt = (x) => (x == null ? '—' : `${nf1.format(x)} %`);
  const desv = (x, p) => el('span', { class: x > 0.5 ? 'neg' : x < -0.5 ? 'pos' : '' },
    Math.abs(x) < 0.5 ? '—' : `${x > 0 ? '+' : ''}${nfE.format(x)}`, p != null && Math.abs(x) >= 0.5 ? el('small', {}, ` (${p > 0 ? '+' : ''}${nf1.format(p)} %)`) : null);
  // avance frente a gastado: barra doble (verde = trabajo hecho, gris = dinero gastado)
  const barraAG = (c) => (c.avance_pct == null ? '—' : el('span', { class: 'ag', title: `Avance ${pctTxt(c.avance_pct)} · gastado ${pctTxt(c.gastado_pct)} de la mano de obra presupuestada` },
    el('span', { class: 'ag-barra' }, el('span', { class: 'ag-av', style: `width:${Math.min(100, c.avance_pct)}%` }),
      el('span', { class: `ag-ga${c.gastado_pct > c.avance_pct + 15 ? ' mal' : ''}`, style: `width:${Math.min(100, c.gastado_pct)}%` })),
    el('small', {}, `${Math.round(c.avance_pct)} / ${Math.round(c.gastado_pct)} %`)));

  const q0 = new URLSearchParams(location.search);
  const estado = { proyecto: Number(q0.get('proyecto') || q0.get('id')) || null, abiertos: new Set(), datos: null, vista: 'todo', tipo: null };
  const guardarURL = () => history.replaceState(null, '', estado.proyecto ? `?proyecto=${estado.proyecto}` : location.pathname);

  function exportar(nombre, cabeceras, filas) {
    const esc = (v) => {
      const s = v == null ? '' : typeof v === 'number' ? String(v).replace('.', ',') : String(v);
      return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const csv = '﻿' + [cabeceras, ...filas].map((f) => f.map(esc).join(';')).join('\r\n');
    const a = el('a', { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })), download: `${nombre}.csv` });
    document.body.append(a); a.click(); a.remove();
  }
  const botonExportar = (fn) => el('button', { type: 'button', class: 'ghost mini', onclick: fn, title: 'Descargar para Excel (CSV)' }, '⬇ Excel');
  const tarjeta = (titulo, valor, sub, clase = '') => el('div', { class: `kpi ${clase}` }, el('span', { class: 'kpi-tit' }, titulo), el('span', { class: 'kpi-val' }, valor), sub ? el('span', { class: 'kpi-sub' }, sub) : null);

  /* ---------- ajustes: recargo de la hora extra ---------- */
  /* 🔒 Cerrar el proyecto: antes de congelar las cifras se enseña qué queda colgando. Lo que impide cerrar
     (tareas sin terminar, pedidos sin recibir, documentos sin aprobar) se puede forzar, pero diciendo por qué. */
  async function cierre(d) {
    const p = d.proyecto;
    const dlg = el('dialog', { class: 'dlg cos-cierre' }, el('h3', {}, `🔒 ${p.estado === 'cerrado' ? 'Cierre de' : 'Cerrar'} ${p.codigo}`));
    const cuerpo = el('div', {}, el('p', { class: 'ayuda' }, 'Mirando qué queda colgando…'));
    const pie = el('div', { class: 'ctb-barra' }, el('button', { type: 'button', class: 'ghost', onclick: () => dlg.close() }, 'Cerrar'));
    dlg.append(cuerpo, pie);
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg); dlg.showModal();
    let c;
    try { c = await api('GET', `/api/costes/proyecto/${p.id}/cierre`); }
    catch (e) { cuerpo.replaceChildren(el('p', { class: 'mal' }, e.message)); return; }
    const nota = el('textarea', { rows: 2, maxlength: 1000, placeholder: 'Por qué se cierra así (obligatorio si queda algo sin terminar)' });
    const t = c.ahora.total;
    cuerpo.replaceChildren(
      p.estado === 'cerrado'
        ? el('p', {}, `Cerrado el ${new Date(c.cerrado_en).toLocaleString('es-ES')}.`, c.cierre_nota ? el('div', { class: 'ayuda' }, c.cierre_nota) : null)
        : el('p', { class: 'ayuda' }, 'Al cerrarlo se guardan el PVP, el coste real y el margen tal como están hoy, y Control de costes pasa a enseñar eso en vez de un cálculo que sigue moviéndose. Se puede reabrir.'),
      el('div', { class: 'kpis' },
        tarjeta('PVP', eur(t.pvp)),
        tarjeta('Coste real', eur(t.real), `previsión ${eur(t.prevision)}`),
        tarjeta('Margen', t.margen_prev == null ? '—' : eur(t.margen_prev), t.margen_prev == null ? '' : pctTxt(t.margen_prev_pct))),
      c.avisos.length
        ? el('div', {}, el('h4', {}, 'Qué queda colgando'), el('ul', { class: 'cos-lista-avisos' },
          c.avisos.map((a) => el('li', { class: a.nivel }, a.nivel === 'mal' ? '⚠ ' : '• ', a.texto))))
        : el('p', { class: 'bien' }, '✓ No queda nada colgando: se puede cerrar con confianza.'),
      p.estado === 'cerrado' ? null : c.impide ? el('label', { class: 'cos-motivo' }, el('span', {}, 'Motivo del cierre'), nota) : null);
    pie.replaceChildren(
      p.estado === 'cerrado'
        ? el('button', { type: 'button', class: 'ghost', onclick: async () => {
          if (!confirm('¿Reabrir el proyecto? Las cifras vuelven a calcularse solas.')) return;
          try { await api('POST', `/api/costes/proyecto/${p.id}/reabrir`); toast('Reabierto'); dlg.close(); pintar(); } catch (e) { toast(e.message, true); }
        } }, '↩ Reabrir')
        : el('button', { type: 'button', class: 'primario', onclick: async (ev) => {
          ev.target.disabled = true;
          try { await api('POST', `/api/costes/proyecto/${p.id}/cerrar`, { forzar: c.impide, nota: nota.value }); toast('Proyecto cerrado'); dlg.close(); pintar(); }
          catch (e) { toast(e.message, true); ev.target.disabled = false; }
        } }, c.impide ? '🔒 Cerrar igualmente' : '🔒 Cerrar el proyecto'),
      el('button', { type: 'button', class: 'ghost', onclick: () => dlg.close() }, 'Cancelar'));
  }

  function ajustesTxt(d) {
    return el('p', { class: 'ayuda cos-ajustes' },
      `Hora extra: +${Math.round(d.ajustes.recargo_extra * 100)} % · coste/hora medio de los operarios: ${eur(d.coste_medio)} `,
      el('button', { type: 'button', class: 'ghost mini', onclick: () => editarAjustes(d) }, '✎ Cambiar'));
  }
  function editarAjustes(d) {
    const campo = (v, max, t) => el('input', { type: 'number', min: '0', max, step: '1', value: v, 'aria-label': t });
    const rec = campo(Math.round(d.ajustes.recargo_extra * 100), '300', 'Recargo de la hora extra en %'); const av = campo(d.ajustes.aviso_pct ?? 5, '100', 'Avisar desde qué desviación en %');
    const dlg = el('dialog', { class: 'dlg-cos' },
      el('h2', {}, 'Ajustes de costes'),
      el('label', { class: 'cos-campo' }, 'Avisar si se pasa más de un', av, ' %'),
      el('p', { class: 'ayuda' }, 'Sobre lo presupuestado, en todos los proyectos: cada tipo de coste, cada partida y las horas de cada tarea.'),
      el('label', { class: 'cos-campo' }, 'Recargo de la hora extra', rec, ' %'),
      el('p', { class: 'ayuda' }, `Lo que encarece la hora fuera del turno. Se aplica también a lo pasado. El coste medio de los operarios es ${eur(d.coste_medio)} por hora.`),
      el('div', { class: 'acciones' },
        el('button', { type: 'button', class: 'ghost', onclick: () => dlg.close() }, 'Cancelar'),
        el('button', { type: 'button', class: 'primario', onclick: async () => {
          try { await api('PUT', '/api/costes/ajustes', { recargo_extra: Number(rec.value) / 100, aviso_pct: Number(av.value) }); dlg.close(); toast('Guardado'); pintar(); }
          catch (e) { toast(e.message, true); }
        } }, 'Guardar')));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg); dlg.showModal();
  }

  // el precio de venta de todas las partidas del proyecto, y su suma
  function editarPrecios(d) {
    const ps = d.partidas.filter((p) => p.id); const total = el('b', {});
    const filas = ps.map((p) => el('label', { class: 'cos-campo' }, el('span', {}, `${p.codigo ? `${p.codigo} ` : ''}${p.nombre}`),
      el('input', { type: 'number', min: '0', step: '0.01', 'data-p': p.id, value: p.pvp_fijado ?? '', placeholder: 'falta', oninput: () => sumar() }), ' €'));
    const lista = el('div', { class: 'cp-precios' }, filas);
    const sumar = () => { const v = [...lista.querySelectorAll('input')]; const f = v.filter((x) => x.value === '').length; total.textContent = `${eur(v.reduce((s, x) => s + Number(x.value || 0), 0))}${f ? ` (${f === 1 ? 'falta 1 partida' : `faltan ${f} partidas`})` : ''}`; };
    sumar();
    const dlg = el('dialog', { class: 'dlg-cos' }, el('h2', {}, 'Precio de venta'), el('p', { class: 'ayuda' }, 'Sin IVA, por partida. El del proyecto es la suma.'), lista,
      el('p', { class: 'cp-suma' }, el('span', {}, 'Proyecto'), total),
      el('div', { class: 'acciones' },
        el('button', { type: 'button', class: 'ghost', onclick: () => dlg.close() }, 'Cancelar'),
        el('button', { type: 'button', class: 'primario', onclick: async () => {
          const pvps = Object.fromEntries([...lista.querySelectorAll('input')].map((x) => [x.dataset.p, x.value]));
          try { await api('PUT', `/api/costes/proyecto/${d.proyecto.id}/pvp`, { pvps }); dlg.close(); toast('Precios guardados'); pintar(); } catch (e) { toast(e.message, true); }
        } }, 'Guardar')));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg); dlg.showModal(); lista.querySelector('input')?.focus();
  }

  /* ---------- PVP y presupuesto de una partida ---------- */
  function editarPartida(pa, tipos) {
    const campo = (k, txt, v) => el('label', { class: 'cos-campo' }, el('span', {}, txt),
      el('input', { type: 'number', min: '0', step: '0.01', name: k, value: v ?? '', placeholder: '—' }), ' €');
    const f = el('form', { class: 'cos-form', method: 'dialog' },
      campo('pvp', 'PVP (venta, sin IVA)', pa.pvp_fijado),
      el('h3', {}, 'Coste presupuestado'),
      ...Object.entries(tipos).map(([k, t]) => campo(k, t, pa.presupuesto?.[k])));
    const dlg = el('dialog', { class: 'dlg-cos' },
      el('h2', {}, `${pa.codigo ? `${pa.codigo} · ` : ''}${pa.nombre}`),
      el('p', { class: 'ayuda' }, 'Normalmente lo trae el compositor al importar. Lo que dejes vacío no se compara. Si no hay mano de obra, se estima con las horas presupuestadas × el coste/hora medio.'),
      f,
      el('div', { class: 'acciones' },
        el('button', { type: 'button', class: 'ghost', onclick: () => dlg.close() }, 'Cancelar'),
        el('button', { type: 'button', class: 'primario', onclick: async () => {
          const v = Object.fromEntries(new FormData(f));
          const presupuesto = {};
          for (const k of Object.keys(tipos)) if (v[k] !== '') presupuesto[k] = v[k];
          try { await api('PUT', `/api/costes/partida/${pa.id}`, { pvp: v.pvp, presupuesto }); dlg.close(); toast('Presupuesto guardado'); pintar(); }
          catch (e) { toast(e.message, true); }
        } }, 'Guardar')));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg); dlg.showModal();
  }

  /* ---------- Lista de proyectos ---------- */
  async function pintarLista() {
    const d = await api('GET', '/api/costes/proyectos');
    const COLS = [
      ['PVP', 'Precio de venta (suma de las partidas)', (c) => eur(c.pvp)],
      ['Coste presup.', 'Coste presupuestado (todos los tipos)', (c) => eur0(c.presup)],
      ['Real', 'Gastado hasta hoy', (c) => eur0(c.real)],
      ['Previsión', 'Coste previsto al terminar', (c) => eur0(c.prevision)],
      ['Desviación', 'Previsión − presupuesto', (c) => desv(c.desvio, c.desvio_pct)],
      ['Margen previsto', 'PVP − previsión', (c) => (c.margen_prev == null ? '—' : el('span', { class: c.margen_prev < 0 ? 'neg' : '' }, eur(c.margen_prev), el('small', {}, ` (${pctTxt(c.margen_prev_pct)})`)))],
      ['Avance / gastado', 'Mano de obra: valor de lo hecho frente a lo gastado, sobre lo presupuestado', barraAG],
    ];
    const lista = d.proyectos.filter((p) => p.cifras.tareas);
    $('#panel-costes').replaceChildren(el('section', { class: 'panel' },
      el('div', { class: 'cab-panel' }, el('h2', {}, 'Control de costes'),
        botonExportar(() => exportar('control-costes', ['Código', 'Proyecto', 'Cliente', 'Estado', 'PVP', 'Coste presupuestado', 'Real', 'Previsión', 'Desviación', 'Margen previsto', 'Margen %', 'Avance %', 'Gastado %'],
          lista.map((p) => { const c = p.cifras; return [p.codigo, p.nombre, p.cliente, p.estado, c.pvp, c.presup, c.real, c.prevision, c.desvio, c.margen_prev, c.margen_prev_pct, c.avance_pct, c.gastado_pct]; })))),
      el('p', { class: 'ayuda' }, 'Pulsa un proyecto para verlo por partidas, OTs, tareas y personas. Pasa el ratón por las cabeceras para ver qué es cada columna.'),
      ajustesTxt(d),
      el('div', { class: 'tabla-scroll' }, el('table', { class: 'tabla-inf' },
        el('thead', {}, el('tr', {}, el('th', {}, 'Proyecto'), ...COLS.map(([t, a]) => el('th', { class: 'num', title: a }, t)), el('th', {}, ''))),
        el('tbody', {}, lista.map((p) => el('tr', { class: `clic${p.estado !== 'activo' ? ' apagado' : ''}`, onclick: () => { estado.proyecto = p.id; estado.abiertos.clear(); guardarURL(); pintar(); } },
          el('td', {}, el('b', {}, p.codigo), ` ${p.nombre}`, el('div', { class: 'sub' }, [p.cliente, p.estado !== 'activo' ? p.estado : null].filter(Boolean).join(' · '))),
          ...COLS.map(([, , f]) => el('td', { class: 'num' }, f(p.cifras))),
          el('td', {}, p.avisos ? el('span', { class: 'cos-avisos', title: 'Avisos de costes' }, `⚠ ${p.avisos}`) : null))))))));
  }

  /* ---------- Un proyecto (23/12/2026): la respuesta en una frase, qué mirar, en qué se va y qué deja cada partida ---------- */
  const SEG = [['g', 'Gastado hasta hoy'], ['r', 'Recibido sin factura'], ['p', 'Pedido sin recibir'], ['f', 'Falta por gastar']];
  const partes = (c) => ({ g: c.facturado, r: c.recibido, p: c.pedido, f: Math.max(0, c.prevision - c.real - c.pedido) });
  const nE = (x) => nfE0.format(Math.round(x)); const nfE0 = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0, useGrouping: 'always' });
  const hs = (x) => `${nf1.format(x)} h`;
  // una barra: los trozos y la raya de lo presupuestado, a la escala «tope»
  const barra = (p, base, tope, clase = '') => el('span', { class: `cp-barra ${clase}`, 'aria-hidden': 'true' },
    SEG.filter(([k]) => p[k] > 0.004).reduce((o, [k]) => { o.l.push(el('i', { class: `cp-s ${k}`, style: `left:${(o.x / tope) * 100}%;width:${(p[k] / tope) * 100}%` })); o.x += p[k]; return o; }, { l: [], x: 0 }).l,
    base > 0.004 ? el('i', { class: 'cp-raya', style: `left:${(base / tope) * 100}%` }) : null);
  // «530 € menos»: en rojo solo si se pasa más de lo que se ha puesto en Ajustes
  function dif(v, base, fmt = nE, min = 0.5) {
    const x = v - base; const lim = (estado.datos.ajustes.aviso_pct ?? 5) / 100;
    if (base < 0.004) return v > min ? el('span', { class: 'cp-dif mal' }, 'sin presupuestar') : el('span', { class: 'cp-dif' }, '');
    if (Math.abs(x) < min) return el('span', { class: 'cp-dif' }, 'como estaba previsto');
    return el('span', { class: `cp-dif${x < 0 ? ' bien' : x > base * lim ? ' mal' : ''}` }, `${fmt(Math.abs(x))} ${x < 0 ? 'menos' : 'más'}`);
  }
  const gana = (c) => (c.pvp == null ? null : c.margen_prev >= 0 ? `Gana ${nE(c.margen_prev)}` : `Pierde ${nE(-c.margen_prev)}`);

  async function pintarProyecto() {
    const d = await api('GET', `/api/costes/proyecto/${estado.proyecto}`);
    if (d.proyecto.id !== estado.proyecto) return;
    estado.datos = d; pintarP();
  }
  function pintarP() {
    const d = estado.datos; const p = d.proyecto, T = d.total, V = d.ventas;
    const csv = [];
    for (const pa of d.partidas) { const c = pa.cifras; csv.push(['Partida', pa.codigo, pa.nombre, '', c.horas_presup, c.horas_real, c.horas_extra, c.horas_falta, c.tipos.mano_obra.presup, c.tipos.mano_obra.real, c.tipos.mano_obra.prevision, c.tipos.mano_obra.desvio, c.pvp, c.presup, c.prevision, c.margen_prev]); }
    for (const pa of d.partidas) for (const o of pa.ots) {
      csv.push(['OT', o.codigo, o.titulo, '', o.cifras.horas_presup, o.cifras.horas_real, o.cifras.horas_extra, o.cifras.horas_falta, o.cifras.tipos.mano_obra.presup, o.cifras.tipos.mano_obra.real, o.cifras.tipos.mano_obra.prevision, o.cifras.tipos.mano_obra.desvio]);
      for (const t of o.tareas) {
        csv.push(['Tarea', o.codigo, t.nombre, '', t.cifras.horas_presup, t.cifras.horas_real, t.cifras.horas_extra, t.cifras.horas_falta, t.cifras.tipos.mano_obra.presup, t.cifras.tipos.mano_obra.real, t.cifras.tipos.mano_obra.prevision, t.cifras.tipos.mano_obra.desvio]);
        for (const r of t.personas) csv.push(['Persona', o.codigo, t.nombre, r.nombre, '', r.h, r.h_extra, '', '', r.coste]);
      }
    }

    const P = partes(T); const hecho = !!d.cerrado || (T.tareas > 0 && T.hechas === T.tareas && P.p < 0.5 && P.f < 0.5);
    const dt = T.prevision - T.presup; const lim = T.presup * (d.ajustes.aviso_pct ?? 5) / 100;
    const boton = (t, fn, c = '') => el('button', { type: 'button', class: c, onclick: fn }, t);
    const irA = (id) => document.getElementById(id)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    const verEn = (vista, partida) => { estado.vista = vista; if (partida !== undefined) estado.abiertos.add(`p${partida}`); pintarP(); irA('cp-partidas'); };

    /* la respuesta */
    const falta = V.faltan > 0 || !V.partidas;
    const margen = d.cerrado || !falta
      ? (T.margen_prev == null ? { t: 'No se sabe si se gana o se pierde', x: 'Falta el precio de venta.' }
        : { t: `${hecho ? (T.margen_prev >= 0 ? 'Se han ganado' : 'Se han perdido') : T.margen_prev >= 0 ? 'Se ganarán' : 'Se perderán'} ${nE(Math.abs(T.margen_prev))}`, mal: T.margen_prev < 0,
          x: `${T.margen_prev >= 0 ? `El ${pctTxt(T.margen_prev_pct)} de los ${nE(T.pvp)} que paga el cliente.` : `El cliente paga ${nE(T.pvp)}.`}${T.presup > 0.5 ? ` Al presupuestar eran ${nE(T.margen_presup)}.` : ''}` })
      : { t: 'No se sabe si se gana o se pierde', x: !V.partidas ? 'El proyecto no tiene partidas.' : V.con ? `Falta el precio de venta de ${V.faltan} de ${V.partidas} partidas. Las que lo tienen ${V.margen >= 0 ? `ganan ${nE(V.margen)}` : `pierden ${nE(-V.margen)}`}.` : `Falta el precio de venta de ${V.partidas === 1 ? 'la partida' : `las ${V.partidas} partidas`}.` };
    const conVenta = T.pvp != null && !falta; const tope = Math.max(T.prevision, T.presup, conVenta ? T.pvp : 0, 1) * 1.02;
    const marca = (txt, v) => el('span', { class: `cp-marca${v / tope > 0.5 ? ' der' : ''}`, style: v / tope > 0.5 ? `right:${(1 - v / tope) * 100}%` : `left:${(v / tope) * 100}%` }, `${txt} ${nE(v)}`);
    const juntas = conVenta && T.presup > 0.5 && Math.abs(T.pvp - T.presup) / tope < 0.2;   // las dos rayas muy cerca: los rótulos, en dos líneas
    const resumen = el('section', { class: 'cp-resumen', id: 'cp-resumen' },
      el('div', { class: 'cp-r1' },
        el('div', {}, el('h3', {}, `${hecho ? 'Ha costado' : 'Va a costar'} ${nE(T.prevision)}`),
          el('p', { class: `cp-contra${dt < -0.5 ? ' bien' : dt > Math.max(lim, 0.5) ? ' mal' : ''}` }, T.presup < 0.5 ? 'No hay nada presupuestado con lo que comparar' : Math.abs(dt) < 0.5 ? 'Lo mismo que se presupuestó' : `${nE(Math.abs(dt))} ${dt < 0 ? 'menos' : 'más'} de los ${nE(T.presup)} presupuestados`)),
        el('div', { class: 'cp-margen' }, el('b', { class: margen.mal ? 'mal' : '' }, margen.t), el('p', {}, margen.x), falta && V.partidas && !d.cerrado ? boton('Poner el precio de venta', () => editarPrecios(d), 'cp-si') : null)),
      el('div', {},
        el('div', { class: `cp-marcas${juntas ? ' dos' : ''}` }, T.presup > 0.5 ? marca('Presupuestado', T.presup) : null, conVenta ? marca('Precio de venta', T.pvp) : null),
        el('div', { class: 'cp-grande' }, barra(P, T.presup, tope), conVenta ? el('i', { class: 'cp-raya venta', style: `left:${(T.pvp / tope) * 100}%` }) : null),
        el('div', { class: 'cp-ley' }, SEG.filter(([k]) => k === 'g' || P[k] > 0.5).map(([k, t]) => el('span', {}, el('i', { class: `cp-s ${k}` }), `${t} `, el('b', {}, nE(P[k])))),
          T.avance_pct != null ? el('span', {}, `Trabajo hecho: ${Math.round(T.avance_pct)} %`) : null)));

    /* qué mirar */
    const HACER = { facturas: ['Ver facturas', () => { location.href = '/compras.html?vista=costes'; }], personas: ['Ver de quién', () => irA('cp-personas')], recursos: ['Ir a Recursos', () => { location.href = '/recursos.html'; }], estimada: ['Poner la real', () => verEn('todo')] };
    const mirar = d.cerrado ? [] : d.avisos.filter((a) => a.k !== 'pvp');
    const aviso = (a) => { const [t, fn] = HACER[a.k] || ['Ver dónde', () => verEn(a.k === 'mo' ? 'mo' : a.k === 'horas' ? 'horas' : 'todo', a.partida)];
      return el('li', { class: a.nivel }, el('span', {}, el('b', {}, a.que), a.porque ? ` ${a.porque}` : ''), boton(t, fn, 'cp-enlace')); };

    /* en qué se va */
    const tt = Object.entries(d.tipos).map(([k, n]) => ({ k, n, c: T.tipos[k] })); const con = tt.filter((t) => t.c.presup > 0.5 || t.c.prevision > 0.5 || t.c.real > 0.5).sort((x, z) => z.c.prevision - x.c.prevision); const sin = tt.filter((t) => !con.includes(t));
    const mt = Math.max(1, ...con.flatMap((t) => [t.c.prevision, t.c.presup])) * 1.02;
    const filaTipo = ({ k, n, c }) => { const ab = estado.tipo === k; const q = partes(c);
      const det = k === 'mano_obra' ? [['Horas del parte', hs(T.horas_real)], T.horas_extra ? ['De ellas extra', hs(T.horas_extra)] : null, ['Presupuestadas', hs(T.horas_presup)], T.horas_falta ? ['Faltan', hs(T.horas_falta)] : null] : [['Presupuestado', nE(c.presup)], ['Facturado', nE(c.facturado)], ['Recibido sin factura', nE(c.recibido)], ['Pedido sin recibir', nE(c.pedido)], q.f > 0.5 ? ['Falta por gastar', nE(q.f)] : null];
      return el('div', { class: 'cp-tipo' },
        el('button', { type: 'button', 'aria-expanded': ab ? 'true' : 'false', onclick: () => { estado.tipo = ab ? null : k; pintarP(); } }, el('b', {}, n), barra(q, c.presup, mt), el('b', { class: 'num' }, nE(c.prevision)), dif(c.prevision, c.presup), el('span', { class: 'cp-ab' }, ab ? '▴' : '▾')),
        ab ? el('div', { class: 'cp-det' }, det.filter(Boolean).map(([t, v]) => el('span', {}, `${t} `, el('b', {}, v))), k === 'mano_obra' ? el('a', { href: `/informes.html?inf=proyectos&proyecto=${p.id}` }, 'Informe de horas') : el('a', { href: '/compras.html?vista=costes' }, 'Facturas y gastos')) : null); };

    /* partidas */
    const vista = estado.vista; const F = vista === 'horas' ? hs : nE; const minimo = vista === 'horas' ? 0.05 : 0.5;
    const cif = (c) => (vista === 'todo' ? { v: c.prevision, b: c.presup, p: partes(c) } : vista === 'mo' ? { v: c.tipos.mano_obra.prevision, b: c.tipos.mano_obra.presup, p: { g: c.tipos.mano_obra.real, f: Math.max(0, c.tipos.mano_obra.prevision - c.tipos.mano_obra.real) } } : { v: c.horas_real + c.horas_falta, b: c.horas_presup, p: { g: c.horas_real, f: c.horas_falta } });
    const mp = Math.max(0.1, ...d.partidas.flatMap((x) => { const c = cif(x.cifras); return [c.v, c.b]; })) * 1.02;
    const filas = [];
    const fila = (nivel, nombre, c, clave, { sub, margen: mg, x, clase = '' } = {}) => { const k = x || cif(c); const ab = estado.abiertos.has(clave);
      filas.push(el('div', { class: `cp-fila n${nivel} ${clase}` },
        el(clave ? 'button' : 'div', { class: 'cp-fila-b', type: clave ? 'button' : null, 'aria-expanded': clave ? (ab ? 'true' : 'false') : null, onclick: clave ? () => { ab ? estado.abiertos.delete(clave) : estado.abiertos.add(clave); pintarP(); } : () => {} },
          el('span', { class: 'cp-nom' }, el('span', { class: 'cp-ab' }, clave ? (ab ? '▾' : '▸') : ''), el('span', {}, nombre, sub ? el('small', {}, sub) : null)),
          k.p ? barra(k.p, k.b, mp, 'fina') : el('span'), el('span', { class: 'num' }, el('b', {}, F(k.v)), k.b != null ? el('small', {}, ` de ${F(k.b)}`) : null), k.b != null ? dif(k.v, k.b, F, minimo) : el('span', { class: 'cp-dif extra' }, k.t || '')),
        vista === 'todo' ? el('div', { class: 'cp-gana' }, mg || '') : null)); return ab; };
    for (const pa of d.partidas) {
      const c = pa.cifras; const precio = pa.id && !d.cerrado ? boton(c.pvp == null ? 'Poner precio' : 'Cambiar', () => editarPartida(pa, d.tipos), `cp-enlace cos-edit${c.pvp == null ? '' : ' leve'}`) : null;
      const ab = fila(0, [pa.codigo ? `${pa.codigo} ` : '', pa.nombre], c, `p${pa.id}`, { margen: [el('span', {}, pa.id ? [el('b', { class: c.margen_prev < 0 ? 'mal' : c.pvp == null ? 'nada' : '' }, gana(c) || 'Sin precio de venta'), c.pvp != null ? el('small', {}, `${pctTxt(c.margen_prev_pct)} de ${nE(c.pvp)}`) : null] : el('small', {}, 'no se vende aparte')), precio] });
      if (!ab) continue;
      if (vista === 'todo') { for (const [k, n] of Object.entries(d.tipos)) { const t = c.tipos[k]; if (t.presup > 0.5 || t.prevision > 0.5) fila(1, n, null, null, { x: { v: t.prevision, b: t.presup, p: partes(t) } }); } continue; }
      for (const o of pa.ots) {
        if (!fila(1, `${o.codigo} ${o.titulo}`, o.cifras, `o${o.id}`)) continue;
        for (const t of o.tareas) {
          const est = [t.estado === 'hecha' ? 'hecha' : t.estado === 'en_curso' ? 'en curso' : 'sin empezar', t.ops > 1 ? `${t.ops} operarios` : null, t.baja ? 'fuera de presupuesto' : null].filter(Boolean).join(' · ');
          if (!fila(2, t.nombre, t.cifras, t.personas.length ? `t${t.id}` : null, { sub: est })) continue;
          for (const r of t.personas) fila(3, r.nombre, null, null, { x: { v: vista === 'horas' ? r.h : r.coste, t: [vista === 'horas' ? null : hs(r.h), r.h_extra ? `${hs(r.h_extra)} extra` : null, r.sin_coste ? 'sin coste por hora' : null].filter(Boolean).join(' · ') } });
        }
      }
    }
    const todas = () => d.partidas.flatMap((x) => [`p${x.id}`, ...(vista === 'todo' ? [] : x.ots.map((o) => `o${o.id}`))]); const abiertas = todas().every((k) => estado.abiertos.has(k));

    $('#panel-costes').replaceChildren(el('div', { class: 'cp' },
      el('header', { class: 'cp-cab' },
        el('div', {}, el('button', { type: 'button', class: 'cp-enlace', onclick: () => { estado.proyecto = null; guardarURL(); pintar(); } }, '‹ Todos los proyectos'), el('h2', {}, p.nombre), el('p', {}, [p.codigo, p.cliente, p.obra && p.obra !== p.nombre ? p.obra : null, p.estado].filter(Boolean).join(' · '))),
        el('div', { class: 'cp-acc' }, el('a', { class: 'boton', href: `/informes.html?inf=proyectos&proyecto=${p.id}` }, 'Informe de horas'),
          boton('Excel', () => exportar(`costes-${p.codigo}`, CABECERAS, csv)), boton('Ajustes', () => editarAjustes(d), 'cos-ajustes'), boton(p.estado === 'cerrado' ? 'Ver el cierre' : 'Cerrar el proyecto', () => cierre(d)))),
      d.cerrado ? el('p', { class: `cp-cerrado${d.cerrado.movido.length ? ' mal' : ''}` }, el('b', {}, 'Proyecto cerrado'), ` el ${new Date(p.cerrado_en).toLocaleDateString('es-ES')}${p.cerrado_por_nombre ? ` por ${p.cerrado_por_nombre}` : ''}. El resumen y los tipos de coste son los que quedaron ese día.`, p.cierre_nota ? ` Nota: ${p.cierre_nota}.` : '',
        d.cerrado.movido.length ? ` Desde entonces ha cambiado: ${d.cerrado.movido.map((k) => ({ real: 'el gasto', prevision: 'la previsión', pvp: 'el precio de venta' })[k] || k).join(', ')}. Reábrelo si quieres volver a calcularlo.` : '') : null,
      resumen,
      mirar.length ? el('section', { id: 'cp-mirar' }, el('div', { class: 'cp-tit' }, el('h3', {}, 'Qué conviene mirar')), el('ul', { class: 'cp-mirar' }, mirar.map(aviso))) : null,
      el('section', { id: 'cp-tipos' }, el('div', { class: 'cp-tit' }, el('h3', {}, 'En qué se va el dinero'), el('span', {}, 'La raya es lo presupuestado.')),
        con.length ? el('div', { class: 'cp-tabla' }, con.map(filaTipo)) : el('p', { class: 'cp-nota' }, 'Todavía no hay nada presupuestado ni gastado.'),
        con.length && sin.length ? el('p', { class: 'cp-nota' }, `Sin presupuesto ni gasto: ${sin.map((t) => t.n.toLowerCase()).join('; ')}.`) : null),
      d.partidas.length ? el('section', { id: 'cp-partidas' }, el('div', { class: 'cp-tit' }, el('h3', {}, 'Por partidas'), el('span', {}, vista === 'todo' ? 'Todo el coste y lo que deja cada una.' : `${vista === 'mo' ? 'Solo la mano de obra' : 'Horas de trabajo'}. Pulsa para ver OTs, tareas y quién trabajó.`),
        el('div', { class: 'cp-tit-d' }, boton(abiertas ? 'Cerrar todo' : 'Abrir todo', () => { const l = todas(); l.forEach((k) => (abiertas ? estado.abiertos.delete(k) : estado.abiertos.add(k))); pintarP(); }, 'cp-enlace'),
          el('div', { class: 'cp-vistas', role: 'group', 'aria-label': 'Qué se ve' }, [['todo', 'Todo el coste'], ['mo', 'Mano de obra'], ['horas', 'Horas']].map(([k, t]) => el('button', { type: 'button', 'aria-pressed': vista === k ? 'true' : 'false', onclick: () => { estado.vista = k; pintarP(); } }, t))))),
        el('div', { class: `cp-tabla cp-arbol v-${vista}` }, filas)) : null,
      d.personas.length ? el('section', { id: 'cp-personas' }, el('div', { class: 'cp-tit' }, el('h3', {}, 'Quién ha trabajado')),
        el('div', { class: 'cp-tabla cp-gente' }, d.personas.map((r) => el('div', {}, el('span', {}, el('b', {}, r.nombre), r.vinculo === 'subcontratado' ? ' subcontratado' : '', r.sin_coste ? el('span', { class: 'cp-dif mal' }, ' sin coste por hora') : null), el('span', { class: 'cp-donde' }, r.partidas.map((x) => `${x.codigo || x.nombre} ${hs(x.h)}`).join(' · ')), el('span', { class: 'cp-dif extra' }, r.h_extra ? `${hs(r.h_extra)} extra` : ''), el('span', { class: 'num' }, el('b', {}, hs(r.h))), el('span', { class: 'num' }, el('b', {}, nE(r.coste))))))) : null));
  }
  const CABECERAS = ['Nivel', 'Código', 'Nombre', 'Persona', 'H. presup.', 'H. reales', 'H. extra', 'Faltan', 'M.O. presup.', 'M.O. real', 'M.O. previsión', 'Desviación M.O.', 'PVP', 'Coste presup. total', 'Previsión total', 'Margen previsto'];

  function pintar() {
    return (estado.proyecto ? pintarProyecto() : pintarLista()).catch((e) => toast(e.message, true));
  }

  async function init() {
    let yo;
    try { yo = await api('GET', '/api/me'); } catch { return; }
    window.s360.iniciar(yo);
    if (!window.s360.tiene('costes')) {
      $('#panel-costes').replaceChildren(el('section', { class: 'panel' }, el('p', {}, 'El control de costes solo lo ven Administración, Operaciones y Dirección.')));
      return;
    }
    window.s360.alCambiar(() => { if (!document.querySelector('dialog[open]')) pintar(); });
    pintar();
  }

  init().catch((e) => toast(e.message, true));
})();
