/* 📈 Gestor de informes: elige un informe, pon sus filtros, míralo en pantalla y descárgalo en Excel o en PDF. */
(async () => {
  'use strict';
  let yo; try { yo = await window.s360.api('GET', '/api/me'); } catch { return; }
  window.s360.iniciar(yo);
  const { api, aviso, tiene } = window.s360;
  const caja = document.getElementById('gi');
  const el = (t, a = {}, ...h) => { const n = document.createElement(t); for (const [k, v] of Object.entries(a)) { if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else if (k === 'value') n.value = v; else if (v != null && v !== false) n.setAttribute(k, v === true ? '' : v); } n.append(...h.flat(Infinity).filter((x) => x != null && x !== false)); return n; };
  const hoy = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
  const fmt = (v, tipo) => {
    if (v == null || v === '') return '';
    if (tipo === 'eur') return `${Number(v).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
    if (tipo === 'pct') return `${(Math.round(v * 10) / 10).toLocaleString('es-ES')} %`;
    if (tipo === 'h') return `${(Math.round(v * 10) / 10).toLocaleString('es-ES')} h`;
    if (tipo === 'dias') return `${(Math.round(v * 10) / 10).toLocaleString('es-ES')} d`;
    if (tipo === 'num') return typeof v === 'number' ? (Math.round(v * 100) / 100).toLocaleString('es-ES') : String(v);
    if (tipo === 'fecha') return new Date(`${String(v).slice(0, 10)}T12:00:00`).toLocaleDateString('es-ES');
    return String(v);
  };
  // periodos rápidos
  const mas = (f, n) => { const d = new Date(`${f}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const PERIODOS = {
    mes: () => [`${hoy.slice(0, 7)}-01`, hoy],
    mes_ant: () => { const d = new Date(`${hoy.slice(0, 7)}-01T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 1); const a = d.toISOString().slice(0, 10); return [a, mas(`${hoy.slice(0, 7)}-01`, -1)]; },
    trim: () => { const m = Math.floor((Number(hoy.slice(5, 7)) - 1) / 3) * 3 + 1; return [`${hoy.slice(0, 4)}-${String(m).padStart(2, '0')}-01`, hoy]; },
    anio: () => [`${hoy.slice(0, 4)}-01-01`, hoy],
    anio_ant: () => { const a = Number(hoy.slice(0, 4)) - 1; return [`${a}-01-01`, `${a}-12-31`]; },
  };
  const est = { lista: [], sel: null, listas: {} };
  const q = new URLSearchParams(location.search);

  // los 4 informes de horas de siempre (su propia pantalla)
  const HORAS = tiene('informes') ? [['Proyectos: horas y coste', '/informes.html'], ['Operarios', '/informes.html?inf=operarios'], ['Máquinas y alquileres', '/informes.html?inf=maquinas'], ['Fiabilidad de la planificación', '/informes.html?inf=planificacion']] : [];

  async function listaDe(ruta) {
    if (!est.listas[ruta]) est.listas[ruta] = api('GET', ruta).catch(() => []);
    return est.listas[ruta];
  }

  const lista = el('nav', { class: 'gi-lista', 'aria-label': 'Informes' });
  const det = el('section', { class: 'gi-det' });
  caja.replaceChildren(lista, det);

  function pintarLista() {
    const grupos = new Map();
    for (const i of est.lista) { if (!grupos.has(i.grupo)) grupos.set(i.grupo, []); grupos.get(i.grupo).push(i); }
    lista.replaceChildren(
      ...[...grupos].flatMap(([g, l]) => [el('h3', {}, g), ...l.map((i) => el('button', { type: 'button', class: 'gi-it', 'aria-current': String(est.sel?.clave === i.clave), onclick: () => elegir(i) }, i.nombre))]),
      ...(HORAS.length ? [el('h3', {}, 'Horas (pantalla propia)'), ...HORAS.map(([t, h]) => el('a', { class: 'gi-it', href: h }, `${t} ↗`))] : []));
  }

  async function elegir(i) {
    est.sel = i; history.replaceState(null, '', `?informe=${i.clave}`); pintarLista();
    const campos = {};
    const filtros = [];
    if (i.filtros.includes('periodo')) {
      const [d0, d1] = PERIODOS.mes();
      campos.desde = el('input', { type: 'date', value: d0 }); campos.hasta = el('input', { type: 'date', value: d1 });
      const pre = el('select', { onchange: () => { const f = PERIODOS[pre.value]; if (f) { const [a, b] = f(); campos.desde.value = a; campos.hasta.value = b; } } },
        [['mes', 'Este mes'], ['mes_ant', 'Mes anterior'], ['trim', 'Este trimestre'], ['anio', 'Este año'], ['anio_ant', 'Año anterior'], ['', 'A mano']].map(([v, t]) => el('option', { value: v }, t)));
      filtros.push(el('label', {}, 'Periodo', pre), el('label', {}, 'Desde', campos.desde), el('label', {}, 'Hasta', campos.hasta));
    }
    if (i.filtros.includes('anio')) { campos.anio = el('input', { type: 'number', min: 2020, max: 2100, value: hoy.slice(0, 4), style: 'width:90px' }); filtros.push(el('label', {}, 'Año', campos.anio)); }
    if (i.filtros.includes('proyecto') || i.filtros.includes('proyecto_req')) {
      const ps = await listaDe('/api/proyectos');
      campos.proyecto_id = el('select', {}, i.filtros.includes('proyecto') ? el('option', { value: '' }, 'Todos') : el('option', { value: '' }, 'Elige un proyecto…'),
        ps.filter((p) => p.estado === 'activo').concat(ps.filter((p) => p.estado !== 'activo')).map((p) => el('option', { value: p.id }, `${p.codigo} ${p.nombre}${p.estado !== 'activo' ? ` (${p.estado})` : ''}`)));
      filtros.push(el('label', {}, 'Proyecto', campos.proyecto_id));
    }
    if (i.filtros.includes('estado_proyecto')) {
      campos.estado_proyecto = el('select', {}, [['todos', 'Todos'], ['activo', 'Activos'], ['cerrado', 'Cerrados']].map(([v, t]) => el('option', { value: v }, t)));
      filtros.push(el('label', {}, 'Proyectos', campos.estado_proyecto));
    }
    if (i.filtros.includes('proveedor')) {
      const pv = await listaDe('/api/proveedores');
      campos.proveedor_id = el('select', {}, el('option', { value: '' }, 'Todos'), pv.map((p) => el('option', { value: p.id }, p.nombre)));
      filtros.push(el('label', {}, 'Proveedor', campos.proveedor_id));
    }
    if (i.filtros.includes('persona')) {
      const rs = await listaDe('/api/recursos');
      campos.recurso_id = el('select', {}, el('option', { value: '' }, 'Todas'), rs.filter((r) => r.tipo === 'operario' && r.activo).map((r) => el('option', { value: r.id }, r.nombre)));
      filtros.push(el('label', {}, 'Persona', campos.recurso_id));
    }
    if (i.filtros.includes('cliente')) { campos.cliente = el('input', { type: 'search', placeholder: 'Nombre del cliente' }); filtros.push(el('label', {}, 'Cliente', campos.cliente)); }
    const qs = () => new URLSearchParams(Object.entries(campos).map(([k, c]) => [k, c.value]).filter(([, v]) => v !== '')).toString();
    const res = el('div', { style: 'display:flex;flex-direction:column;gap:14px' });
    const ver = async () => {
      if (i.filtros.includes('proyecto_req') && !campos.proyecto_id.value) { aviso('Elige un proyecto'); return; }
      res.replaceChildren(el('p', { class: 'ayuda' }, 'Generando…'));
      try { pintar(res, await api('GET', `/api/gestor-informes/${i.clave}?${qs()}`)); } catch (e) { res.replaceChildren(el('p', { class: 'ayuda' }, e.message)); }
    };
    const bajar = (formato) => { if (i.filtros.includes('proyecto_req') && !campos.proyecto_id.value) { aviso('Elige un proyecto'); return; } window.open(`/api/gestor-informes/${i.clave}?${qs()}&formato=${formato}`, '_blank'); };
    det.replaceChildren(el('h2', {}, i.nombre), el('p', { class: 'ayuda', style: 'margin:0' }, i.desc),
      el('div', { class: 'gi-filtros' }, filtros, el('span', { class: 'acciones' },
        el('button', { type: 'button', class: 'primario', onclick: ver }, 'Ver'),
        el('button', { type: 'button', class: 'ghost', onclick: () => bajar('xlsx'), title: 'Descargar en Excel' }, '⬇ Excel'),
        el('button', { type: 'button', class: 'ghost', onclick: () => bajar('pdf'), title: 'PDF con el formato de la empresa' }, '⬇ PDF'))),
      res);
    if (!i.filtros.includes('proyecto_req')) ver();
  }

  function tabla(t) {
    const filas = [...t.filas]; let orden = null;
    const tb = el('tbody');
    const pintarFilas = () => tb.replaceChildren(...filas.map((f) => el('tr', {}, t.cols.map((c) => el('td', { class: c.tipo && c.tipo !== 'txt' && c.tipo !== 'fecha' ? 'n' : '' }, fmt(f[c.k], c.tipo))))),
      ...(t.total ? [el('tr', { class: 'tot' }, t.cols.map((c) => el('td', { class: c.tipo && c.tipo !== 'txt' && c.tipo !== 'fecha' ? 'n' : '' }, fmt(t.total[c.k], c.tipo))))] : []));
    const th = t.cols.map((c) => el('th', { class: c.tipo && c.tipo !== 'txt' && c.tipo !== 'fecha' ? 'n' : '', title: 'Ordenar', onclick: () => {
      orden = orden === `${c.k}+` ? `${c.k}-` : `${c.k}+`; const s = orden.endsWith('+') ? 1 : -1;
      filas.sort((a, b) => { const x = a[c.k]; const y = b[c.k]; if (x == null) return 1; if (y == null) return -1; return (typeof x === 'number' ? x - y : String(x).localeCompare(String(y), 'es')) * s; });
      pintarFilas();
    } }, c.t));
    pintarFilas();
    return [el('h3', { class: 'gi-sec-t' }, `${t.titulo} (${t.filas.length})`), el('div', { class: 'gi-tabla' }, el('table', {}, el('thead', {}, el('tr', {}, th)), tb))];
  }

  function pintar(res, r) {
    res.replaceChildren(
      r.subtitulo || r.filtros_txt ? el('p', { class: 'ayuda', style: 'margin:0' }, [r.subtitulo, r.filtros_txt].filter(Boolean).join(' · ')) : '',
      ...(r.kpis?.length ? [el('div', { class: 'gi-kpis' }, r.kpis.map(([t, v, tipo]) => el('div', { class: 'gi-kpi' }, el('div', { class: 't' }, t), el('div', { class: 'v' }, tipo === 'txt' ? String(v ?? '') : fmt(v, tipo) || '—'))))] : []),
      ...(r.tablas || []).flatMap((t) => (t.filas.length || t.total ? tabla(t) : [el('h3', { class: 'gi-sec-t' }, t.titulo), el('p', { class: 'ayuda' }, 'Sin datos con estos filtros.')])));
  }

  try { est.lista = (await api('GET', '/api/gestor-informes')).informes; } catch (e) { aviso(e.message); return; }
  pintarLista();
  const ini = est.lista.find((x) => x.clave === q.get('informe')) || est.lista[0];
  if (ini) elegir(ini); else det.replaceChildren(el('p', { class: 'ayuda' }, 'No tienes permiso para ningún informe.'));
})();
