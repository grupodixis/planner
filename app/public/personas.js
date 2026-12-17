/* 👥 Personas: el expediente de cada empleado (resumen, laboral, datos, documentos, capacidades, tiempo) y los
   vencimientos de personal. Lo laboral solo lo ve y cambia quien tiene el permiso «rrhh». */
(async () => {
  'use strict';
  let yo; try { yo = await window.s360.api('GET', '/api/me'); } catch { return; }
  window.s360.iniciar(yo);
  const { api, aviso } = window.s360;
  const caja = document.getElementById('pe');
  const el = (t, a = {}, ...h) => { const n = document.createElement(t); for (const [k, v] of Object.entries(a)) { if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else if (k === 'value') n.value = v ?? ''; else if (k === 'selected' || k === 'checked') n[k] = !!v; else if (v != null && v !== false) n.setAttribute(k, v === true ? '' : v); } n.append(...h.flat(Infinity).filter((x) => x != null && x !== false)); return n; };
  const fecha = (f) => (f ? new Date(`${String(f).slice(0, 10)}T12:00:00`).toLocaleDateString('es-ES') : '—');
  const corta = (f) => (f ? new Date(`${String(f).slice(0, 10)}T12:00:00`).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: '2-digit' }) : '');
  const iniciales = (n) => String(n || '').split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0].toUpperCase()).join('');
  const q = new URLSearchParams(location.search);
  const est = { lista: [], estados: {}, contratos: [], filtro: 'activos', buscar: '', sel: Number(q.get('id')) || null, tab: q.get('tab') || 'resumen', d: null, encargados: null };

  const lista = el('aside', { class: 'pe-lista', 'aria-label': 'Personas' });
  const det = el('section', { class: 'pe-det' });
  caja.replaceChildren(lista, det);

  async function cargarLista() {
    const r = await api('GET', '/api/personal');
    est.lista = r.personas; est.estados = r.estados; est.contratos = r.contratos; est.puedeEditar = r.puede_editar;
    pintarLista();
  }
  function pintarLista() {
    const cuenta = (f) => est.lista.filter(f).length;
    const FILTROS = [['activos', 'Activos', (p) => p.estado === 'activo'], ['incorporacion', 'Incorporación', (p) => p.estado === 'incorporacion'], ['salida', 'Salida', (p) => p.estado === 'salida'],
      ['avisos', 'Con avisos', (p) => p.avisos.length && p.estado !== 'baja'], ['baja', 'Bajas', (p) => p.estado === 'baja'], ['todos', 'Todos', () => true]];
    const f = FILTROS.find((x) => x[0] === est.filtro) || FILTROS[0];
    const b = est.buscar.toLowerCase();
    const xs = est.lista.filter(f[2]).filter((p) => !b || `${p.nombre} ${p.puesto || ''} ${p.area || ''}`.toLowerCase().includes(b));
    const buscar = el('input', { type: 'search', placeholder: '🔍 Persona, puesto, área…', value: est.buscar, oninput: (ev) => { est.buscar = ev.target.value; pintarLista(); const i = lista.querySelector('input'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); } });
    lista.replaceChildren(
      el('div', { class: 'pe-filtros' }, FILTROS.map(([k, t, fn]) => el('button', { type: 'button', class: 'pe-chip', 'aria-pressed': String(est.filtro === k), onclick: () => { est.filtro = k; pintarLista(); } }, `${t} ${cuenta(fn)}`))),
      buscar,
      el('div', { class: 'pe-accesos' }, el('a', { class: 'pe-chip', href: '/comunicados.html' }, '📣 Comunicados'), el('a', { class: 'pe-chip', href: '/seleccion.html' }, '🧑‍💼 Selección'), el('a', { class: 'pe-chip', href: '/comunicados.html#plantillas' }, '✍ Plantillas'), el('a', { class: 'pe-chip', href: '/comunicados.html#ajustes' }, '⚙ Ajustes')),
      window.peCorreo && (yo.permisos || []).includes('rrhh') ? el('button', { type: 'button', class: 'pe-it', 'aria-current': String(est.sel === 'correo'), onclick: () => verCorreo() }, `📥 Correo de RRHH${est.nCorreo ? ` · ${est.nCorreo} por revisar` : ''}`, el('span', { class: 'sub' }, 'Candidaturas, justificantes, bajas y papeles que llegan a rrhh@')) : null,
      el('button', { type: 'button', class: 'pe-it', 'aria-current': String(est.sel === 'venc'), onclick: () => { est.sel = 'venc'; history.replaceState(null, '', '?vencimientos=1'); pintarLista(); pintarVencimientos(); } }, '⏰ Vencimientos de personal', el('span', { class: 'sub' }, 'Contratos, periodos de prueba, documentos y aniversarios')),
      ...(xs.length ? xs.map((p) => el('button', { type: 'button', class: `pe-it${p.estado === 'baja' ? ' baja' : ''}`, 'aria-current': String(est.sel === p.id), onclick: () => abrir(p.id) },
        el('b', {}, p.nombre), el('span', { class: 'sub' }, [p.puesto, p.area, p.vinculo === 'subcontratado' ? `SUB · ${p.empresa || ''}` : null, p.estado !== 'activo' ? est.estados[p.estado] : null].filter(Boolean).join(' · ')),
        p.avisos.length ? el('span', { class: 'av' }, p.avisos.slice(0, 2).join(' · ')) : null)) : [el('p', { class: 'pe-vacio' }, 'Nadie con este filtro.')]));
  }

  async function abrir(id, tab) {
    est.sel = id; if (tab) est.tab = tab;
    history.replaceState(null, '', `?id=${id}${est.tab !== 'resumen' ? `&tab=${est.tab}` : ''}`);
    pintarLista();
    det.replaceChildren(el('p', { class: 'pe-vacio' }, 'Cargando…'));
    try { est.d = await api('GET', `/api/personal/${id}`); } catch (e) { det.replaceChildren(el('p', { class: 'pe-vacio' }, e.message)); return; }
    pintar();
  }

  const panel = (t, ...cuerpo) => el('div', { class: 'pe-panel' }, el('b', {}, t), ...cuerpo);
  const item = (ic, texto, sub, accion) => el('div', { class: 'pe-item' }, el('span', {}, ic), el('span', {}, texto, sub ? el('br') : null, sub ? el('span', { class: 'sub' }, sub) : null), accion || el('span'));

  function pintar() {
    const d = est.d;
    const TABS = [['resumen', 'Resumen'], d.puede.laboral && ['laboral', 'Laboral'], d.puede.datos && ['datos', 'Datos personales'],
      d.puede.documentos && ['documentos', `Documentos${d.docs?.resumen ? ` ${(d.docs.lineas || []).length}` : ''}`], ['capacidades', `Capacidades ${d.capacidades.length}`], ['tiempo', 'Tiempo'], ...(d.puede.laboral && window.peRrhh ? window.peRrhh.TABS : [])].filter(Boolean);
    if (!TABS.some(([k]) => k === est.tab)) est.tab = 'resumen';
    const cuerpo = el('div');
    det.replaceChildren(
      el('div', { class: 'pe-cab' }, el('span', { class: 'pe-avatar' }, iniciales(d.nombre)),
        el('div', {}, el('h2', {}, d.nombre), el('div', { class: 'ayuda', style: 'margin:2px 0 0' }, [d.puesto, d.area, d.encargado ? `encargado ${d.encargado}` : null, d.alta ? `desde ${fecha(d.alta)}` : null, d.vinculo === 'subcontratado' ? `subcontratado · ${d.empresa || ''}` : null].filter(Boolean).join(' · '))),
        el('span', { class: `pe-estado ${d.estado}` }, est.estados[d.estado] || d.estado),
        el('span', { style: 'margin-left:auto;display:flex;gap:8px;flex-wrap:wrap' },
          d.puede.editar ? el('button', { type: 'button', class: 'ghost', onclick: nota }, '📝 Apuntar') : null,
          el('a', { class: 'boton ghost', href: `/recursos.html?id=${d.id}` }, 'Ficha del recurso ↗'))),
      el('div', { class: 'pe-tabs', role: 'tablist' }, TABS.map(([k, t]) => el('button', { type: 'button', role: 'tab', class: 'pe-tab', 'aria-selected': String(est.tab === k), onclick: () => { est.tab = k; history.replaceState(null, '', `?id=${d.id}${k !== 'resumen' ? `&tab=${k}` : ''}`); pintar(); } }, t))),
      cuerpo);
    const F = { resumen, laboral, datos, documentos, capacidades, tiempo };
    if (F[est.tab]) F[est.tab](cuerpo, d);
    else window.peRrhh.pintar(est.tab, cuerpo, d, { api, aviso, irTab: (k) => { est.tab = k; pintar(); }, recargarTodo: async (k) => { if (k) est.tab = k; await cargarLista(); abrir(d.id); } });
  }

  function resumen(c, d) {
    const pend = d.pendientes.length ? d.pendientes.map((p) => item(p.ic, p.texto, p.sub, el('button', { type: 'button', class: 'ghost mini', onclick: () => abrir(d.id, p.tab) }, 'Ver'))) : [el('p', { class: 'pe-vacio' }, '✓ Nada pendiente.')];
    const tl = d.linea.length ? d.linea.map((x) => el('div', { class: 'pe-tl' }, el('span', { class: 'f' }, corta(x.fecha)), el('span', {}, x.ic), el('span', {}, x.texto))) : [el('p', { class: 'pe-vacio' }, 'Aún no hay nada apuntado.')];
    const L = d.laboral;
    c.replaceChildren(el('div', { class: 'pe-grid' },
      panel('Lo que tiene pendiente', ...pend),
      panel('Línea de tiempo', ...tl),
      L ? panel('Laboral', el('div', { class: 'pe-kv' }, [['Contrato', L.contrato], ['Alta', fecha(L.alta)], ['Fin de contrato', L.fin_contrato ? fecha(L.fin_contrato) : (L.contrato ? 'sin fecha' : '—')], ['Periodo de prueba', L.fin_prueba ? `hasta ${fecha(L.fin_prueba)}` : '—'],
        ['Categoría', [L.categoria, L.convenio].filter(Boolean).join(' · ') || '—'], ['Jornada', [L.jornada, d.turno].filter(Boolean).join(' · ') || '—']].map(([k, v]) => el('span', {}, el('small', {}, k), v || '—'))),
        el('span', { class: 'pe-vacio' }, 'Salario y banco los lleva la gestoría.')) : null,
      panel('Capacidades', d.capacidades.length ? el('div', { class: 'pe-caps' }, d.capacidades.map((x) => el('span', { class: `pe-cap ${x.estado === 'validada' ? 'validada' : ''}`, title: x.familia || '' }, `${x.nombre}${x.estado === 'validada' ? ' ✔' : x.estado === 'propuesta' ? ' (dice él)' : ''}`))) : el('p', { class: 'pe-vacio' }, 'Sin capacidades apuntadas.')),
      panel('Tiempo este año', el('div', { class: 'pe-kv' }, [['Vacaciones', `quedan ${d.tiempo.vacaciones.quedan} de ${d.tiempo.vacaciones.total}${d.tiempo.vacaciones.pendientes ? ` · ${d.tiempo.vacaciones.pendientes} por aprobar` : ''}`],
        ['Horas extra', `${d.tiempo.extra.aut} h autorizadas${d.tiempo.extra.pend ? ` · ${d.tiempo.extra.pend} h pendientes` : ''}`], ['Últimos 30 días', `${Math.round(d.tiempo.horas_30.h * 10) / 10} h apuntadas · ${d.tiempo.horas_30.h ? Math.round((d.tiempo.horas_30.p / d.tiempo.horas_30.h) * 100) : 0} % útiles`],
        ['Ausencias', `${d.tiempo.ausencias.length} este año`]].map(([k, v]) => el('span', {}, el('small', {}, k), v))))));
  }

  async function laboral(c, d) {
    const L = d.laboral || {};
    if (!est.encargados) est.encargados = await api('GET', '/api/personal/encargados').catch(() => []);
    const f = {};
    const campo = (k, t, nodo, ancho) => { f[k] = nodo; return el('label', { class: ancho ? 'ancho' : '' }, t, nodo); };
    const fecha_ = (k) => el('input', { type: 'date', value: L[k] || '' });
    const texto = (k, ph) => el('input', { type: 'text', value: L[k] || '', placeholder: ph || '' });
    const guardar = el('button', { type: 'button', class: 'primario', onclick: async () => {
      const b = {}; for (const [k, n] of Object.entries(f)) b[k] = n.value;
      guardar.disabled = true;
      try { est.d = await api('PUT', `/api/personal/${d.id}`, b); aviso('Guardado'); await cargarLista(); pintar(); } catch (e) { aviso(e.message); guardar.disabled = false; }
    } }, 'Guardar');
    const estado = el('select', {}, Object.entries(est.estados).map(([k, t]) => el('option', { value: k, selected: k === d.estado }, t)));
    const contrato = el('select', {}, el('option', { value: '' }, '—'), est.contratos.map((x) => el('option', { value: x, selected: x === L.contrato }, x)));
    const enc = el('select', {}, el('option', { value: '' }, '—'), est.encargados.map((x) => el('option', { value: x.id, selected: x.id === L.encargado_id }, x.nombre)));
    c.replaceChildren(el('div', { class: 'pe-panel' },
      el('b', {}, 'Datos laborales'),
      el('p', { class: 'pe-vacio', style: 'margin:0' }, 'Solo lo laboral: el salario, la cuenta bancaria y la nómina los lleva la gestoría. Los cambios quedan en la línea de tiempo y el fin de contrato y del periodo de prueba avisan solos.'),
      el('div', { class: 'pe-form' },
        campo('estado', 'Situación', estado), campo('contrato', 'Tipo de contrato', contrato), campo('alta', 'Alta en la empresa', fecha_('alta')),
        campo('fin_contrato', 'Fin de contrato (si es temporal)', fecha_('fin_contrato')), campo('fin_prueba', 'Fin del periodo de prueba', fecha_('fin_prueba')),
        campo('puesto', 'Puesto', texto('puesto', d.categoria || 'Oficial cerrajero…')), campo('categoria', 'Categoría', texto('categoria', 'Oficial 1ª…')), campo('convenio', 'Convenio', texto('convenio', 'Metal Baleares…')),
        campo('jornada', 'Jornada', texto('jornada', 'Completa, parcial 30 h…')), campo('centro', 'Centro de trabajo', texto('centro', 'Taller Sant Lluís…')), campo('encargado_id', 'Encargado', enc),
        campo('baja_fecha', 'Fecha de baja', fecha_('baja_fecha')), campo('baja_motivo', 'Motivo de la baja', texto('baja_motivo', 'Fin de contrato, voluntaria…')),
        campo('notas', 'Notas', el('textarea', { rows: 3, value: L.notas || '' }), true)),
      el('div', {}, guardar)));
  }

  async function datos(c, d) {
    let r; try { r = await api('GET', `/api/rrhh/operarios/${d.id}/datos`); } catch (e) { c.replaceChildren(el('p', { class: 'pe-vacio' }, e.message)); return; }
    const f = {};
    const FECHAS = ['nacimiento', 'alta'];
    const guardar = el('button', { type: 'button', class: 'primario', onclick: async () => {
      const b = {}; for (const [k, n] of Object.entries(f)) b[k] = n.value || null;
      try { await api('PUT', `/api/rrhh/operarios/${d.id}/datos`, b); aviso('Guardado'); abrir(d.id, 'datos'); } catch (e) { aviso(e.message); }
    } }, 'Guardar');
    c.replaceChildren(el('div', { class: 'pe-panel' }, el('b', {}, 'Datos personales'),
      el('p', { class: 'pe-vacio', style: 'margin:0' }, 'Los que piden los formularios y la gestoría. Si subes su DNI en Documentación, la IA los rellena sola.'),
      el('div', { class: 'pe-form' }, Object.entries(r.campos).map(([k, t]) => { f[k] = el('input', { type: FECHAS.includes(k) ? 'date' : 'text', value: r.datos[k] || '' }); return el('label', {}, t, f[k]); })),
      el('div', {}, guardar)));
  }

  function documentos(c, d) {
    const SIT = { vigente: 'Vigente', caducado: 'Caducado', por_vencer: 'Vence pronto', falta: 'Falta', sin_fecha: 'Sin fecha', revisar: 'Por revisar' };
    const ls = d.docs?.lineas || [];
    c.replaceChildren(el('div', { class: 'pe-panel' }, el('b', {}, 'Documentación'),
      ls.length ? el('table', { class: 'pe-tabla' }, el('thead', {}, el('tr', {}, el('th', {}, 'Documento'), el('th', {}, 'Situación'), el('th', {}, 'Vence'))),
        el('tbody', {}, ls.map((x) => el('tr', {}, el('td', {}, x.tipo, x.obligatorio ? '' : el('span', { class: 'pe-vacio' }, ' (opcional)')), el('td', { class: `pe-sit-${x.situacion}` }, SIT[x.situacion] || x.situacion), el('td', {}, x.vence ? fecha(x.vence) : ''))))) : el('p', { class: 'pe-vacio' }, 'Sin tipos de documento para operarios.'),
      el('div', {}, el('a', { class: 'boton', href: `/documentacion.html?ambito=operario&id=${d.id}` }, '📂 Subir o ver en Documentación ↗'))));
  }

  function capacidades(c, d) {
    const fam = new Map(); for (const x of d.capacidades) { const k = x.familia || 'Otras'; if (!fam.has(k)) fam.set(k, []); fam.get(k).push(x); }
    c.replaceChildren(el('div', { class: 'pe-panel' }, el('b', {}, 'Capacidades'),
      el('p', { class: 'pe-vacio', style: 'margin:0' }, '✔ validada · (dice él) propuesta desde su móvil, sin validar. Las autorizaciones de máquina saldrán de aquí.'),
      ...(fam.size ? [...fam].map(([k, l]) => [el('small', { class: 'pe-vacio' }, k), el('div', { class: 'pe-caps' }, l.map((x) => el('span', { class: `pe-cap ${x.estado === 'validada' ? 'validada' : ''}` }, `${x.nombre}${x.estado === 'validada' ? ' ✔' : ' (dice él)'}`)))]) : [el('p', { class: 'pe-vacio' }, 'Sin capacidades.')]),
      el('div', {}, el('a', { class: 'boton', href: '/capacidades.html' }, 'Gestionar en Capacidades ↗'))));
  }

  function tiempo(c, d) {
    const T = d.tiempo; const AUS = { vacaciones: '🌴 Vacaciones', baja: '🤒 Baja', permiso: '📋 Permiso', formacion: '🎓 Formación', falta: '🙋 Falta', otro: '• Otro' };
    c.replaceChildren(el('div', { class: 'pe-grid' },
      panel('Vacaciones este año', el('div', { class: 'pe-kv' }, [['Días del año', T.vacaciones.total], ['Aprobados', T.vacaciones.usados], ['Por aprobar', T.vacaciones.pendientes], ['Quedan', T.vacaciones.quedan]].map(([k, v]) => el('span', {}, el('small', {}, k), String(v)))),
        el('a', { href: '/recursos.html?tipo=calendario' }, 'Vacaciones y festivos ↗')),
      panel('Horas', el('div', { class: 'pe-kv' }, [['Extra autorizadas (año)', `${T.extra.aut} h`], ['Extra pendientes', `${T.extra.pend} h`], ['Apuntadas (30 días)', `${Math.round(T.horas_30.h * 10) / 10} h`], ['Productivas (30 días)', `${Math.round(T.horas_30.p * 10) / 10} h`]].map(([k, v]) => el('span', {}, el('small', {}, k), v))),
        el('a', { href: `/gestor-informes.html?informe=parte_personas` }, 'Informe «Parte por persona» ↗')),
      panel('Ausencias este año', ...(T.ausencias.length ? T.ausencias.map((a) => item((AUS[a.tipo] || a.tipo).split(' ')[0], `${(AUS[a.tipo] || a.tipo).replace(/^\S+\s/, '')} · ${fecha(a.desde)}${a.hasta !== a.desde ? ` – ${fecha(a.hasta)}` : ''}`, [a.notas, a.justificante === 'pendiente' ? 'falta justificante' : null].filter(Boolean).join(' · '))) : [el('p', { class: 'pe-vacio' }, 'Ninguna.')]))));
  }

  async function nota() {
    const t = prompt('¿Qué apuntas en su línea de tiempo? (una conversación, un aviso, un cambio…)'); if (!t) return;
    try { est.d = await api('POST', `/api/personal/${est.d.id}/nota`, { texto: t }); aviso('Apuntado'); est.tab = 'resumen'; pintar(); } catch (e) { aviso(e.message); }
  }

  function verCorreo() {
    est.sel = 'correo'; if (!location.search.includes('correo')) history.replaceState(null, '', '?correo=1'); pintarLista();
    window.peCorreo.pintar(det, { personas: () => est.lista, abrir: (id, tab) => abrir(id, tab), alCambiar: (n) => { if (n !== est.nCorreo) { est.nCorreo = n; pintarLista(); } } });
  }

  async function pintarVencimientos() {
    det.replaceChildren(el('p', { class: 'pe-vacio' }, 'Cargando…'));
    let v; let incid = []; try { v = (await api('GET', '/api/personal/vencimientos?dias=60')).vencimientos; incid = await api('GET', '/api/rrhh/incidencias').catch(() => []); } catch (e) { det.replaceChildren(el('p', { class: 'pe-vacio' }, e.message)); return; }
    const grupos = [['Contratos', (x) => x.tipo === 'fin_contrato'], ['Periodos de prueba', (x) => x.tipo === 'fin_prueba'], ['Documentos', (x) => x.tipo === 'documento'], ['Aniversarios', (x) => x.tipo === 'aniversario']];
    det.replaceChildren(el('h2', { style: 'margin:0' }, '⏰ Vencimientos de personal'), el('p', { class: 'ayuda', style: 'margin:0' }, 'Lo que vence en los próximos 60 días y lo ya vencido. El fin de contrato (30, 15 y 7 días antes) y del periodo de prueba avisan al móvil de RRHH.'),
      el('div', { class: 'pe-grid' }, incid.length ? panel(`⚠ Incidencias de personal (${incid.length})`, ...incid.map((x) => item(x.ic, `${x.nombre} · ${x.texto}`, x.sub, el('button', { type: 'button', class: 'ghost mini', onclick: () => abrir(x.recurso_id, 'tiempo') }, 'Ver')))) : null, grupos.map(([t, fn]) => { const l = v.filter(fn); return panel(`${t} (${l.length})`, ...(l.length ? l.map((x) => item(x.ic, `${x.nombre} · ${x.texto}`, `${x.vencido ? 'venció el ' : ''}${fecha(x.fecha)}`, el('button', { type: 'button', class: 'ghost mini', onclick: () => abrir(x.recurso_id, x.tipo === 'documento' ? 'documentos' : x.tipo === 'aniversario' ? 'resumen' : 'laboral') }, 'Ver'))) : [el('p', { class: 'pe-vacio' }, 'Nada.')])); })));
  }

  try { await cargarLista(); } catch (e) { det.replaceChildren(el('p', { class: 'pe-vacio' }, e.message)); return; }
  if (window.peCorreo && (yo.permisos || []).includes('rrhh')) window.peCorreo.contar().then((n) => { est.nCorreo = n; pintarLista(); });
  if (q.get('correo') && window.peCorreo) verCorreo();
  else if (q.get('vencimientos')) { est.sel = 'venc'; pintarLista(); pintarVencimientos(); }
  else if (est.sel) abrir(est.sel);
  else { const p = est.lista.find((x) => x.estado === 'activo') || est.lista[0]; if (p) abrir(p.id); else det.replaceChildren(el('p', { class: 'pe-vacio' }, 'Aún no hay operarios.')); }
})();
