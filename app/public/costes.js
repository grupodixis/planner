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
  const pctTxt = (x) => (x == null ? '—' : `${nf1.format(x)} %`);
  const q0 = new URLSearchParams(location.search);
  const estado = { proyecto: Number(q0.get('proyecto') || q0.get('id')) || null, abiertos: new Set(), datos: null, vista: 'todo', tipo: null, revisar: null };

  function exportar(nombre, cabeceras, filas) {
    const esc = (v) => {
      const s = v == null ? '' : typeof v === 'number' ? String(v).replace('.', ',') : String(v);
      return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const csv = '﻿' + [cabeceras, ...filas].map((f) => f.map(esc).join(';')).join('\r\n');
    const a = el('a', { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })), download: `${nombre}.csv` });
    document.body.append(a); a.click(); a.remove();
  }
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
  function editarPartida(pa, tipos, foco) {
    const nada = !Object.values(pa.presupuesto || {}).some((v) => Number(v) > 0);   // todo a 0 es no haberlo puesto: vacío, la mano de obra sale de las horas
    const campo = (k, txt, v, hueco = '—') => el('label', { class: 'cos-campo' }, el('span', {}, txt),
      el('input', { type: 'number', min: '0', step: '0.01', name: k, value: v ?? '', placeholder: hueco }), ' €');
    const f = el('form', { class: 'cos-form', method: 'dialog' },
      campo('pvp', 'PVP (venta, sin IVA)', pa.pvp_fijado),
      el('h3', {}, 'Coste estimado'),
      ...Object.entries(tipos).map(([k, t]) => campo(k, t, nada ? '' : pa.presupuesto?.[k], k === 'mano_obra' && (nada || pa.presupuesto?.mano_obra == null) && (pa.cifras.tipos.mano_obra.presup || pa.cifras.tipos.mano_obra.prevision) > 0.5 ? `${Math.round(pa.cifras.tipos.mano_obra.presup || pa.cifras.tipos.mano_obra.prevision)} por horas` : '—')));
    const dlg = el('dialog', { class: 'dlg-cos' },
      el('h2', {}, `${pa.codigo ? `${pa.codigo} · ` : ''}${pa.nombre}`),
      el('p', { class: 'ayuda' }, 'Lo que calculas que va a costar, para comparar. Lo real entra solo: las horas, de los partes, y lo demás, de los pedidos y facturas. Deja vacío lo que no lleve; la mano de obra vacía se calcula con las horas de sus tareas.'),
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
    document.body.append(dlg); dlg.showModal(); if (foco) { const i = f.querySelector(`[name="${foco}"]`); i?.focus(); i?.select(); }
  }

  /* ---------- Lista de proyectos: primero los que necesitan atención ---------- */
  const abrir = (id) => { estado.revisar = null; estado.proyecto = id; estado.abiertos.clear(); estado.tipo = null; estado.vista = 'todo'; history.pushState(null, '', id ? `?proyecto=${id}` : location.pathname); window.scrollTo(0, 0); pintar(); };
  async function pintarLista() {
    const d = await api('GET', '/api/costes/proyectos');
    if (estado.proyecto) return;
    estado.lista = d; estado.datos = d;   // (los ajustes, para los colores)
    const con = d.proyectos.filter((p) => p.cifras.tareas || p.cifras.prevision > 0.5 || p.cifras.pvp);
    const vivos = con.filter((p) => p.estado === 'activo'); const otros = con.filter((p) => p.estado !== 'activo'); const mal = vivos.filter((p) => p.grupo === 'mal').length;
    const venden = vivos.filter((p) => p.ventas.partidas && !p.ventas.faltan && !p.ventas.sin_coste && p.cifras.pvp); const gana = venden.reduce((s, p) => s + p.cifras.margen_prev, 0); const venta = venden.reduce((s, p) => s + p.cifras.pvp, 0);
    const pct = d.ajustes.aviso_pct ?? 5;
    const zona = el('div', { class: 'cp-grupos' });
    const buscar = el('input', { type: 'search', class: 'cp-buscar', placeholder: 'Buscar un proyecto o un cliente', 'aria-label': 'Buscar un proyecto o un cliente', value: estado.busca || '', oninput: () => { estado.busca = buscar.value; pintarG(); } });
    const norm = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    // la raya de lo presupuestado, en el mismo sitio en todas las filas
    const escala = Math.min(2, Math.max(1.3, ...con.filter((p) => p.cifras.presup > 0.5).map((p) => (p.cifras.prevision / p.cifras.presup) * 1.04)));
    const fila = (p) => { const c = p.cifras; const sabe = p.estado !== 'activo' ? c.margen_prev != null : p.ventas.partidas && !p.ventas.faltan && !p.ventas.sin_coste && c.margen_prev != null; const x = c.prevision - c.presup;
      return el('a', { class: 'cp-proy', href: `?proyecto=${p.id}`, onclick: (ev) => { if (ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.button) return; ev.preventDefault(); abrir(p.id); } },
        el('span', { class: 'cp-pn' }, el('b', {}, p.nombre), el('small', {}, [p.codigo, p.cliente, p.estado !== 'activo' ? p.estado : null].filter(Boolean).join(' · '))),
        el('span', { class: 'cp-pb' }, barra(partes(c), c.presup, c.presup > 0.5 ? c.presup * escala : Math.max(1, c.prevision) * 1.02, 'corta'), p.estado === 'activo' && p.porque ? el('small', { class: p.grupo === 'bien' ? '' : 'ojo' }, p.porque) : null),
        el('span', { class: 'num' }, el('b', {}, nE(c.prevision)), el('small', { class: x < -0.5 ? 'bien' : c.presup > 0.5 && x > c.presup * pct / 100 ? 'mal' : '' }, c.presup < 0.5 ? 'sin presupuestar' : Math.abs(x) < 0.5 ? 'como estaba previsto' : `${nE(Math.abs(x))} ${x < 0 ? 'menos' : 'más'} (${Math.abs(Math.round((x / c.presup) * 100))} %)`)),
        el('span', { class: 'num' }, el('b', { class: !sabe ? 'nose' : c.margen_prev < 0 ? 'mal' : '' }, sabe ? gana1(c, p.estado === 'cerrado') : 'No se sabe'), el('small', {}, sabe ? `${pctTxt(c.margen_prev_pct)} de ${nE(c.pvp)}` : p.ventas?.faltan || !c.pvp ? 'sin precio de venta' : `se vende por ${nE(c.pvp)}`))); };
    const gana1 = (c, ya) => `${c.margen_prev >= 0 ? (ya ? 'Ganó' : 'Gana') : ya ? 'Perdió' : 'Pierde'} ${nE(Math.abs(c.margen_prev))}`;
    const GR = [['mal', 'Necesitan atención', `Se pasan más de un ${nf1.format(pct)} % de lo presupuestado, pierden dinero o gastan más deprisa de lo que avanzan.`], ['falta', 'Les faltan datos', 'No se puede saber si ganan o pierden.'], ['bien', 'Van bien', 'Dentro de lo presupuestado.']];
    function pintarG() {
      const q = norm(estado.busca).split(/\s+/).filter(Boolean); const vale = (p) => q.every((w) => norm(`${p.codigo} ${p.nombre} ${p.cliente}`).includes(w));
      const sec = (t, nota, l) => (l.length ? el('section', {}, el('div', { class: 'cp-tit' }, el('h3', {}, `${t} (${l.length})`), el('span', {}, nota)), el('div', { class: 'cp-tabla' }, l.map(fila))) : null);
      const orden = (k) => (x, z) => (k === 'mal' ? (z.cifras.prevision - z.cifras.presup) - (x.cifras.prevision - x.cifras.presup) : 0);
      const cer = otros.filter(vale); const ver = estado.verCerrados || q.length > 0;
      const l = [...GR.map(([k, t, n]) => sec(t, n, vivos.filter((p) => p.grupo === k && vale(p)).sort(orden(k)))), ver ? sec('Cerrados y parados', '', cer) : null].filter(Boolean);
      zona.replaceChildren(...(l.length ? l : [el('p', { class: 'cp-nota' }, q.length ? 'Ningún proyecto con ese nombre.' : 'Aún no hay proyectos con tareas o costes.')]),
        otros.length && !q.length ? el('div', {}, el('button', { type: 'button', class: 'cp-enlace', onclick: () => { estado.verCerrados = !estado.verCerrados; pintarG(); } }, estado.verCerrados ? 'Ocultar los cerrados y parados' : `Ver los cerrados y parados (${otros.length})`)) : '');
    }
    const foco = document.activeElement?.classList.contains('cp-buscar');
    $('#panel-costes').replaceChildren(el('div', { class: 'cp' },
      el('header', { class: 'cp-cab' },
        el('div', { class: 'cp-lt' }, el('h2', {}, !vivos.length ? 'Control de costes' : mal ? `${mal} de ${vivos.length} proyectos ${mal === 1 ? 'necesita' : 'necesitan'} atención` : vivos.length === 1 ? 'El proyecto va dentro de lo presupuestado' : 'Ningún proyecto se pasa de lo presupuestado'),
          el('p', {}, venden.length ? `Entre ${venden.length === 1 ? 'el que tiene' : `los ${venden.length} que tienen`} todos los precios y costes ${gana >= 0 ? 'se ganarán' : 'se perderán'} ${nE(Math.abs(gana))}, el ${pctTxt(venta ? (Math.abs(gana) / venta) * 100 : 0)} de ${nE(venta)}.` : vivos.length ? 'A todos les falta algún precio o algún coste: no se sabe cuánto se gana.' : 'Aquí salen los proyectos con tareas o costes.')),
        el('div', { class: 'cp-acc' }, el('button', { type: 'button', class: 'cos-ajustes', onclick: () => editarAjustes(d) }, `Avisar desde el ${nf1.format(pct)} %`),
          el('button', { type: 'button', onclick: () => exportar('control-costes', ['Código', 'Proyecto', 'Cliente', 'Estado', 'Cómo va', 'PVP', 'Coste presupuestado', 'Real', 'Previsión', 'Desviación', 'Margen previsto', 'Margen %', 'Avance %', 'Gastado %'],
            con.map((p) => { const c = p.cifras; return [p.codigo, p.nombre, p.cliente, p.estado, p.estado === 'activo' ? p.porque : '', c.pvp, c.presup, c.real, c.prevision, c.desvio, c.margen_prev, c.margen_prev_pct, c.avance_pct, c.gastado_pct]; })) }, 'Excel'))),
      el('div', { class: 'cp-filtro' }, buscar, el('div', { class: 'cp-ley' }, el('span', {}, el('i', { class: 'cp-s g' }), 'Gastado'), el('span', {}, el('i', { class: 'cp-s r' }), 'Recibido'), el('span', {}, el('i', { class: 'cp-s p' }), 'Pedido'), el('span', {}, el('i', { class: 'cp-s f' }), 'Falta por gastar'), el('span', {}, el('i', { class: 'cp-ryl' }), 'Presupuestado'))),
      zona));
    pintarG(); if (foco) buscar.focus();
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
  function dif(v, base, fmt = nE, min = 0.5, poner = null) {
    const x = v - base; const lim = (estado.datos.ajustes.aviso_pct ?? 5) / 100;
    if (base < 0.004) return v > min ? (poner ? el('button', { type: 'button', class: 'cp-dif mal cp-sinp', title: poner.titulo, onclick: (ev) => { ev.stopPropagation(); poner.ir(); } }, 'sin presupuestar') : el('span', { class: 'cp-dif mal' }, 'sin presupuestar')) : el('span', { class: 'cp-dif' }, '');
    if (Math.abs(x) < min) return el('span', { class: 'cp-dif' }, 'como estaba previsto');
    return el('span', { class: `cp-dif${x < 0 ? ' bien' : x > base * lim ? ' mal' : ''}` }, `${fmt(Math.abs(x))} ${x < 0 ? 'menos' : 'más'}`);
  }
  const gana = (c) => (c.pvp == null || c.margen_prev == null ? null : c.margen_prev >= 0 ? `Gana ${nE(c.margen_prev)}` : `Pierde ${nE(-c.margen_prev)}`);

  async function pintarProyecto() {
    const d = await api('GET', `/api/costes/proyecto/${estado.proyecto}`);
    if (d.proyecto.id !== estado.proyecto) return;
    estado.datos = d; pintarP();
    clearTimeout(estado.espera);   // la IA está estimando: se vuelve a mirar (por si se pierde el aviso)
    if (d.partidas.some((p) => p.est?.estado === 'estimando')) estado.espera = setTimeout(() => { if (estado.proyecto === d.proyecto.id && !estado.revisar && !document.querySelector('dialog[open]')) pintar(); }, 4000);
  }
  // pedir la estimación (sin claves: todas las que no tienen coste) y abrir la revisión
  async function estimar(claves) {
    try { const r = await api('POST', '/api/costes/estimar', { proyecto: estado.proyecto, claves }); toast(r.estimando ? `La IA está estimando ${r.estimando === 1 ? 'una partida' : `${r.estimando} partidas`}. Puedes seguir con otra cosa.` : 'No hay ninguna por estimar'); pintar(); } catch (e) { toast(e.message, true); }
  }
  const revisar = (clave) => { history.pushState(null, '', `?proyecto=${estado.proyecto}&revisar=${clave || 1}`); estado.revisar = { proyecto: estado.proyecto, clave }; window.scrollTo(0, 0); pintar(); };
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

    // lo que se puede estimar con IA: cuántas faltan, cuántas está mirando y cuántas esperan a que alguien las acepte
    const E = (f) => (d.cerrado ? [] : d.partidas.filter((x) => x.est && f(x.est))); const eMira = E((e) => e.estado === 'estimando').length; const eRev = E((e) => e.estado === 'propuesta'); const eFalta = E((e) => e.falta && !e.aceptada && (!e.estado || e.estado === 'error')).length;
    const bEstimar = () => (eMira ? el('p', { class: 'cp-ia', role: 'status' }, `La IA está estimando ${eMira === 1 ? 'una partida' : `${eMira} partidas`}. Puedes seguir con otra cosa.`)
      : eRev.length || eFalta ? el('div', { class: 'cp-ias' }, eRev.length ? boton(eRev.length === 1 ? 'Revisar la estimación' : `Revisar las ${eRev.length} estimaciones`, () => revisar(eRev[0].est.claves[0]), 'cp-si') : null,
        eFalta ? boton(eFalta === 1 ? `Estimar ${eRev.length ? 'la que falta' : 'con IA'}` : `Estimar ${eFalta === V.partidas ? 'las' : 'otras'} ${eFalta} con IA`, () => estimar(), eRev.length ? '' : 'cp-si') : null) : null);

    /* la respuesta */
    const falta = V.faltan > 0 || V.sin_coste > 0 || !V.partidas;
    const margen = d.cerrado || !falta
      ? (T.margen_prev == null ? { t: 'No se sabe si se gana o se pierde', x: 'Falta el precio de venta.' }
        : { t: `${hecho ? (T.margen_prev >= 0 ? 'Se han ganado' : 'Se han perdido') : T.margen_prev >= 0 ? 'Se ganarán' : 'Se perderán'} ${nE(Math.abs(T.margen_prev))}`, mal: T.margen_prev < 0,
          x: `${T.margen_prev >= 0 ? `El ${pctTxt(T.margen_prev_pct)} de los ${nE(T.pvp)} que paga el cliente.` : `El cliente paga ${nE(T.pvp)}.`}${T.presup > 0.5 ? ` Al presupuestar eran ${nE(T.margen_presup)}.` : ''}` })
      : { t: 'No se sabe si se gana o se pierde', x: !V.partidas ? 'El proyecto no tiene partidas.' : V.sin_coste ? `${V.sin_coste === V.partidas ? 'De sus partidas solo' : `De ${V.sin_coste} de ${V.partidas} partidas solo`} se conoce el precio de venta, no lo que cuestan.${V.faltan ? ` Y a ${V.faltan} les falta el precio.` : ''}` : V.con ? `Falta el precio de venta de ${V.faltan} de ${V.partidas} partidas. Las que lo tienen ${V.margen >= 0 ? `ganan ${nE(V.margen)}` : `pierden ${nE(-V.margen)}`}.` : `Falta el precio de venta de ${V.partidas === 1 ? 'la partida' : `las ${V.partidas} partidas`}.` };
    const conVenta = T.pvp != null && !V.faltan; const tope = Math.max(T.prevision, T.presup, conVenta ? T.pvp : 0, 1) * 1.02;
    const marca = (txt, v) => el('span', { class: `cp-marca${v / tope > 0.5 ? ' der' : ''}`, style: v / tope > 0.5 ? `right:${(1 - v / tope) * 100}%` : `left:${(v / tope) * 100}%` }, `${txt} ${nE(v)}`);
    const juntas = conVenta && T.presup > 0.5 && Math.abs(T.pvp - T.presup) / tope < 0.2;   // las dos rayas muy cerca: los rótulos, en dos líneas
    const resumen = el('section', { class: 'cp-resumen', id: 'cp-resumen' },
      el('div', { class: 'cp-r1' },
        el('div', {}, el('h3', {}, `${hecho ? 'Ha costado' : 'Va a costar'}${V.sin_coste && !d.cerrado ? ' al menos' : ''} ${nE(T.prevision)}`),
          V.sin_coste && !d.cerrado ? el('p', { class: 'cp-contra' }, `Sin contar el material y lo demás de ${V.sin_coste === 1 ? 'una partida' : `${V.sin_coste} partidas`}, que no se sabe`) : el('p', { class: `cp-contra${dt < -0.5 ? ' bien' : dt > Math.max(lim, 0.5) ? ' mal' : ''}` }, T.presup < 0.5 ? 'No hay nada presupuestado con lo que comparar' : Math.abs(dt) < 0.5 ? 'Lo mismo que se presupuestó' : `${nE(Math.abs(dt))} ${dt < 0 ? 'menos' : 'más'} de los ${nE(T.presup)} presupuestados`)),
        el('div', { class: 'cp-margen' }, el('b', { class: margen.mal ? 'mal' : '' }, margen.t), el('p', {}, margen.x), V.faltan && !d.cerrado ? boton('Poner el precio de venta', () => editarPrecios(d), 'cp-si') : null, bEstimar())),
      el('div', {},
        el('div', { class: `cp-marcas${juntas ? ' dos' : ''}` }, T.presup > 0.5 ? marca('Presupuestado', T.presup) : null, conVenta ? marca('Precio de venta', T.pvp) : null),
        el('div', { class: 'cp-grande' }, barra(P, T.presup, tope), conVenta ? el('i', { class: 'cp-raya venta', style: `left:${(T.pvp / tope) * 100}%` }) : null),
        el('div', { class: 'cp-ley' }, SEG.filter(([k]) => k === 'g' || P[k] > 0.5).map(([k, t]) => el('span', {}, el('i', { class: `cp-s ${k}` }), `${t} `, el('b', {}, nE(P[k])))),
          T.avance_pct != null ? el('span', {}, `Trabajo hecho: ${Math.round(T.avance_pct)} %`) : null)));

    /* qué mirar */
    const HACER = { facturas: ['Ver facturas', () => { location.href = '/compras.html?vista=costes'; }], personas: ['Ver de quién', () => irA('cp-personas')], recursos: ['Ir a Recursos', () => { location.href = '/recursos.html'; }], estimada: ['Poner la real', () => verEn('todo')], coste: eRev.length ? ['Revisarlo', () => revisar(eRev[0].est.claves[0])] : eFalta && !eMira ? ['Estimar con IA', () => estimar()] : ['Ver dónde', () => verEn('todo')] };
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
    const fila = (nivel, nombre, c, clave, { sub, margen: mg, x, clase = '', poner } = {}) => { const k = x || cif(c); const ab = estado.abiertos.has(clave); const conmutar = () => { ab ? estado.abiertos.delete(clave) : estado.abiertos.add(clave); pintarP(); };
      const d2 = k.b != null ? dif(k.v, k.b, F, minimo, poner) : null; const conBoton = d2?.tagName === 'BUTTON';   // con un botón dentro, la fila no puede ser otro botón: abre el nombre
      filas.push(el('div', { class: `cp-fila n${nivel} ${clase}` },
        el(clave && !conBoton ? 'button' : 'div', { class: 'cp-fila-b', type: clave && !conBoton ? 'button' : null, 'aria-expanded': clave && !conBoton ? (ab ? 'true' : 'false') : null, onclick: clave ? conmutar : () => {} },
          el(clave && conBoton ? 'button' : 'span', { class: 'cp-nom', type: clave && conBoton ? 'button' : null, 'aria-expanded': clave && conBoton ? (ab ? 'true' : 'false') : null }, el('span', { class: 'cp-ab' }, clave ? (ab ? '▾' : '▸') : ''), el('span', {}, nombre, sub ? el('small', {}, sub) : null)),
          k.p ? barra(k.p, k.b, mp, 'fina') : el('span'), el('span', { class: 'num' }, el('b', {}, F(k.v)), k.b != null ? el('small', {}, ` de ${F(k.b)}`) : null), d2 || el('span', { class: 'cp-dif extra' }, k.t || '')),
        vista === 'todo' ? el('div', { class: 'cp-gana' }, mg || '') : null)); return ab; };
    for (const pa of d.partidas) {
      const c = pa.cifras; const e = pa.est; const mano = (t) => boton(t, () => editarPartida(pa, d.tipos), `cp-enlace cos-edit${gana(c) || e ? ' leve' : ''}`);
      const precio = !pa.id || d.cerrado ? null : !e ? mano(c.pvp == null ? 'Poner precio' : pa.solo_precio ? 'Estimar coste' : 'Cambiar')
        : el('span', { class: 'cp-iab' }, e.estado === 'estimando' ? el('span', { class: 'cp-nota' }, 'Estimando…') : e.estado === 'propuesta' ? boton('Revisar', () => revisar(e.claves[0]), 'cp-enlace') : e.aceptada ? boton('Ver desglose', () => revisar(e.claves[0]), 'cp-enlace leve') : e.falta ? boton('Estimar con IA', () => estimar(e.claves), 'cp-enlace') : null,
          e.aceptada || e.estado === 'estimando' ? (c.pvp == null ? mano('Poner precio') : null) : mano(c.pvp == null ? 'Poner precio' : 'A mano'));
      // «sin presupuestar» lleva a donde se pone el precio: la línea de su presupuesto o, si no sale de ninguno, su ficha aquí
      const o = pa.origen; const poner = !pa.id || d.cerrado ? null
        : o ? { titulo: `Ponerle el precio en el presupuesto ${o.codigo}`, ir: () => { location.href = o.v2 ? `/presupuestos2.html?p=${o.presupuesto}&pa=${o.linea}&costes=${p.id}` : `/presupuestos.html?id=${o.presupuesto}`; } }
          : { titulo: 'No sale de ningún presupuesto: ponle aquí el precio de venta y el coste', ir: () => editarPartida(pa, d.tipos, 'pvp') };
      const ab = fila(0, [pa.codigo ? `${pa.codigo} ` : '', pa.nombre], c, `p${pa.id}`, { poner, margen: [el('span', {}, pa.id ? [el('b', { class: c.margen_prev < 0 ? 'mal' : gana(c) ? '' : 'nada' }, gana(c) || (c.pvp == null ? 'Sin precio de venta' : e?.estado === 'propuesta' && e.coste != null ? `Ganaría ${nE(c.pvp - e.coste)}` : 'Falta el coste estimado')), c.pvp != null ? el('small', {}, e?.estado === 'error' ? 'la IA no ha podido' : e?.estado === 'propuesta' && !gana(c) ? 'por aceptar' : gana(c) ? `${pctTxt(c.margen_prev_pct)} de ${nE(c.pvp)}` : `se vende por ${nE(c.pvp)}`) : null] : el('small', {}, 'no se vende aparte')), precio] });
      if (!ab) continue;
      if (vista === 'todo') { for (const [k, n] of Object.entries(d.tipos)) { const t = c.tipos[k]; if (t.presup > 0.5 || t.prevision > 0.5) fila(1, n, null, null, { poner, x: { v: t.prevision, b: t.presup, p: partes(t) } }); } continue; }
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
        el('div', {}, el('button', { type: 'button', class: 'cp-enlace', onclick: () => abrir(null) }, '‹ Todos los proyectos'), el('h2', {}, p.nombre), el('p', {}, [p.codigo, p.cliente, p.obra && p.obra !== p.nombre ? p.obra : null, p.estado].filter(Boolean).join(' · '))),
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
    if (estado.revisar) return window.costesEstimar.pintar($('#panel-costes'), estado.revisar, { el, api, toast, nE, pctTxt });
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
    const ruta = () => { const q = new URLSearchParams(location.search); const pr = Number(q.get('presupuesto')); estado.revisar = pr ? { presupuesto: pr } : q.get('revisar') && q.get('proyecto') ? { proyecto: Number(q.get('proyecto')), clave: q.get('revisar') } : null; };
    ruta();
    window.addEventListener('popstate', () => { ruta(); estado.proyecto = Number(new URLSearchParams(location.search).get('proyecto')) || null; pintar(); });
    window.s360.alCambiar(() => { if (!document.querySelector('dialog[open]') && !(estado.revisar && window.costesEstimar.ocupado())) pintar(); });
    pintar();
  }

  init().catch((e) => toast(e.message, true));
})();
