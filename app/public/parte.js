/* Planéalo · Supervisión de partes (23/12/2026): primero las personas (¿están explicadas sus horas?), después las tareas
   (¿cómo queda cada una?), y se cierra el día. Las cuentas las hace el servidor (src/parte-dia.js). */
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
  // si las horas pisan otras de la misma persona, se pregunta antes de apuntarlas dos veces
  const api = async (m, u, c) => {
    try { return await window.s360.api(m, u, c); }
    catch (e) { if (!e.datos?.solape || !confirm(`${e.message}.\n\n¿Apuntarlas también? Contarán dos veces en el coste.`)) throw e; return window.s360.api(m, u, { ...c, solape_ok: true }); }
  };
  function toast(msg, error = false) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = `toast ver${error ? ' error' : ''}`;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => (t.className = 'toast'), error ? 5000 : 3200);
  }

  const hoyISO = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
  const sumarDias = (iso, n) => { const [y, m, d] = iso.split('-').map(Number); const x = new Date(y, m - 1, d + n); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
  const fechaLarga = (iso) => { const t = new Date(`${iso}T12:00:00`).toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'short' }); return t[0].toUpperCase() + t.slice(1); };
  const diaTxt = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric' }).replace(',', '');
  const hhmm = (h) => `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`;
  const aHora = (v) => { const [h, m] = String(v).split(':').map(Number); return h + (m || 0) / 60; };
  const num = (h) => String(Math.round(h * 100) / 100).replace('.', ',');
  const hTxt = (h) => `${num(h)} h`;
  const dur = (h) => { const m = Math.round(h * 60); return [Math.floor(m / 60) ? `${Math.floor(m / 60)} h` : '', m % 60 ? `${m % 60} min` : ''].filter(Boolean).join(' ') || '0 h'; };
  const pl = (n, a, b) => `${n} ${n === 1 ? a : b}`;
  const y = (l) => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} y ${l[l.length - 1]}`);

  const q0 = new URLSearchParams(location.search);
  const estado = { fecha: q0.get('fecha') || sumarDias(hoyISO(), -1), paso: q0.get('paso') === 'tareas' ? 'tareas' : 'personas', datos: null, sel: null, duda: null, abiertas: new Set(), faltan: null, movil: false, pend: [], avisos: [], inc: null };
  let llegada = q0.get('tarea') || q0.get('recurso') ? { tarea: Number(q0.get('tarea')), recurso: Number(q0.get('recurso')) } : null;
  const persona = (id = estado.sel) => estado.datos.personas.find((p) => p.recurso_id === id);
  const enGrupo = (g) => estado.datos.personas.filter((p) => p.grupo === g);
  const editar = () => window.s360.tiene('planificar') && !estado.datos.cerrado;
  const editarSueltos = () => editar() || (window.s360.tiene('asignar_equipo') && !estado.datos.cerrado);

  let enCurso = false;
  async function accion(fn, ok) {
    if (enCurso) return false;   // un doble clic no lo apunta dos veces
    enCurso = true; $('#supv').classList.add('supv-ocupado');
    let bien = true;
    try { const r = await fn(); if (r === undefined && !ok) return true; toast(typeof r === 'string' ? r : ok); }
    catch (e) { toast(e.message, true); bien = false; }
    finally { enCurso = false; $('#supv').classList.remove('supv-ocupado'); await cargar().catch((e) => toast(e.message, true)); }
    return bien;
  }

  /* ---------- carga ---------- */
  async function cargar() {
    const f = estado.fecha; const enc = window.s360.tiene('planificar');
    const [datos, pend, avisos, inc] = await Promise.all([
      api('GET', `/api/parte?fecha=${f}`), api('GET', '/api/parte/pendientes'),
      enc ? api('GET', `/api/avisos-ausencia?desde=${f}&hasta=${f}`) : [],
      enc ? api('GET', '/api/capturas?vista=bandeja') : { capturas: [], categorias: {} },
    ]);
    if (f !== estado.fecha) return;
    Object.assign(estado, { datos, pend, avisos, inc });
    // se viene de una tarea del proyecto: si ese día está en la lista de tareas, abierta; si no (horas de oficina, sin tramo), quien la hizo
    if (llegada) {
      const { tarea, recurso } = llegada; llegada = null;
      if (datos.tareas.some((t) => t.tarea_id === tarea)) { estado.paso = 'tareas'; estado.abiertas.add(tarea); setTimeout(() => { const f = document.querySelector(`.supv-tarea[data-t="${tarea}"]`); f?.scrollIntoView({ block: 'center' }); f?.classList.add('supv-senal'); setTimeout(() => f?.classList.remove('supv-senal'), 4000); }, 60); }
      else if (datos.personas.some((p) => p.recurso_id === recurso)) { estado.paso = 'personas'; estado.sel = recurso; estado.movil = true; }
    }
    if (!persona()) { estado.sel = (enGrupo('revisar')[0] || enGrupo('cuadra')[0])?.recurso_id ?? null; estado.duda = null; }
    pintar();
  }
  function irA(f) { estado.fecha = f; estado.sel = null; estado.duda = null; estado.movil = false; estado.abiertas.clear(); estado.faltan = null; cargar().catch((e) => toast(e.message, true)); }
  function irPaso(p) { estado.paso = p; estado.movil = false; pintar(); window.scrollTo(0, 0); $('#supv-lista').scrollTop = 0; $('#lateral').scrollTop = 0; }

  // las que hay que decidir: sin nada decidido y sin que lo dijera el operario, o con algo distinto de lo planificado
  const porDecidir = (t) => t.como == null && (!t.sugerido || t.avisos.length > 0);

  function pintar() {
    const d = estado.datos;
    history.replaceState(null, '', `?fecha=${d.fecha}${estado.paso === 'tareas' ? '&paso=tareas' : ''}`);
    $('#fecha-txt').textContent = fechaLarga(d.fecha); $('#fecha-input').value = d.fecha;
    $('#estado-dia').className = d.cerrado ? 'cerrado' : '';
    $('#estado-dia').textContent = d.cerrado ? `Parte cerrado${d.cerrado.cerrado_por ? ` por ${d.cerrado.cerrado_por}` : ''}` : d.fecha > hoyISO() ? 'Día futuro' : 'Parte abierto';
    const otros = (estado.pend || []).filter((p) => p.fecha !== d.fecha);
    $('#pendientes').hidden = !otros.length;
    if (otros.length === 1) $('#pendientes').replaceChildren(el('button', { type: 'button', onclick: () => irA(otros[0].fecha) }, `Falta cerrar el ${diaTxt(otros[0].fecha)}`));
    else if (otros.length) $('#pendientes').replaceChildren(el('details', {}, el('summary', {}, `Faltan ${otros.length} días por cerrar`), el('div', { class: 'supv-pend-l' }, otros.map((p) => el('button', { type: 'button', onclick: () => irA(p.fecha) }, fechaLarga(p.fecha))))));

    const nr = enGrupo('revisar').length; const cuantas = nr + enGrupo('cuadra').length; const nt = d.tareas.filter(porDecidir).length;
    const paso = (k, tit, sub, bien) => el('button', { type: 'button', class: `supv-paso${estado.paso === k ? ' act' : ''}`, 'aria-current': estado.paso === k ? 'step' : null, onclick: () => irPaso(k) }, el('b', {}, tit), el('span', { class: bien ? 'bien' : '' }, sub));
    $('#pasos').replaceChildren(
      paso('personas', '1 · Personas', nr ? `${nr} por revisar de ${cuantas}` : cuantas ? `${pl(cuantas, 'revisada', 'revisadas')}` : 'nadie con horas', !nr && cuantas),
      paso('tareas', '2 · Tareas', nt ? `${nt} por decidir de ${d.tareas.length}` : d.tareas.length ? pl(d.tareas.length, 'decidida', 'decididas') : 'nada planificado', !nt && d.tareas.length));

    $('#supv').classList.toggle('supv-abierto', estado.movil);
    if (estado.paso === 'personas') { pintarPersonas(d); pintarPersona(); } else { pintarTareas(d); pintarResumen(d); }
    pintarPie(d, nr, nt);
  }

  /* ---------- 1 · personas ---------- */
  // las horas que se ven: el turno de la gente y lo que se haya trabajado fuera
  function eje(d) {
    let a = 24, b = 0;
    for (const p of d.personas) { if (p.grupo === 'nada') continue; a = Math.min(a, p.turno.ini); b = Math.max(b, p.turno.fin); for (const t of p.trozos) if (t.desde != null) { a = Math.min(a, t.desde); b = Math.max(b, t.hasta); } }
    if (b <= a) { a = 7; b = 15; }
    return [Math.floor(a), Math.ceil(b)];
  }
  const clase = (t) => (t.reunion || t.motivo === 'reunion' ? ' reu' : t.color ? '' : ' sin');
  const detalle = (t) => [t.cod, t.texto].filter(Boolean).join(' ');
  function barras(p, [a, b]) {
    const an = b - a;
    const caja = (x, y2, c, txt, tit, col) => el('span', { class: `supv-b ${c}`, style: `left:calc(${((x - a) / an) * 100}% + 1px);width:calc(${((y2 - x) / an) * 100}% - 2px)${col ? `;--c:${col}` : ''}`, title: tit }, el('span', {}, txt));
    const ancho = (h) => h / an;   // parte de la barra: lo que cabe escrito
    const conHora = p.trozos.filter((t) => t.desde != null);
    // dos cosas a la vez: cada una en su carril
    const carril = []; const pos = conHora.map((t) => { let i = carril.findIndex((f) => f <= t.desde + 1e-6); if (i < 0) i = carril.push(0) - 1; carril[i] = t.hasta; return i; });
    const n = Math.max(1, carril.length);
    return el('span', { class: `supv-barra${n > 1 ? ' doble' : ''}` },
      p.laborable && p.grupo !== 'ausente' ? el('i', { class: 'supv-turno', style: `left:${((p.turno.ini - a) / an) * 100}%;width:${((p.turno.fin - p.turno.ini) / an) * 100}%` }) : null,
      conHora.map((t, i) => { const h = t.hasta - t.desde;
        const x = caja(t.desde, t.hasta, `${t.tipo}${clase(t)}`, ancho(h) >= 0.19 ? detalle(t) : ancho(h) >= 0.075 ? (t.cod || t.texto) : '', `${hhmm(t.desde)}–${hhmm(t.hasta)} · ${detalle(t)}${t.tipo === 'plan' ? ' · sin confirmar' : ''}`, t.color);
        if (n > 1) { x.style.top = `calc(${(pos[i] / n) * 100}% + 2px)`; x.style.bottom = `calc(${100 - ((pos[i] + 1) / n) * 100}% + 2px)`; x.style.lineHeight = '1.2'; }
        return x; }),
      p.ausencias.filter((x) => x.desde != null).map((x) => caja(x.desde, x.hasta, 'aus', x.nombre, `${x.nombre} ${hhmm(x.desde)}–${hhmm(x.hasta)}`)),
      p.huecos.map(([x, z]) => caja(x, z, 'hueco', ancho(z - x) >= 0.09 ? `¿${dur(z - x)}?` : '?', `${hhmm(x)}–${hhmm(z)} · sin apuntar`)),
      p.reparto.map(([x, z]) => caja(x, z, 'auto', ancho(z - x) >= 0.25 ? 'Se reparte sola con su actividad' : '', 'Se reparte sola con lo que ha hecho en Planéalo')),
      p.de_mas ? p.fuera.map(([x, z]) => caja(x, z, 'extra', ancho(z - x) >= 0.07 ? `+${dur(z - x)}` : '', 'Fuera de su turno, sin autorizar')) : null);
  }
  const cuentas = (p) => p.real + p.previstas;
  const nombreMot = (p) => { const t = p.motivos.map((m) => m.t).join(' · '); return t && t[0].toUpperCase() + t.slice(1); };
  function elegir(id, movil = true) { estado.sel = id; estado.duda = null; estado.movil = movil; pintar(); $('#lateral').scrollTop = 0; }

  function pintarPersonas(d) {
    const ej = eje(d); const horas = Array.from({ length: ej[1] - ej[0] + 1 }, (_, i) => ej[0] + i);
    const rev = enGrupo('revisar'), bien = enGrupo('cuadra'), aus = enGrupo('ausente'), nada = enGrupo('nada');
    const regla = () => el('div', { class: 'supv-regla', 'aria-hidden': 'true' }, el('span'), el('div', {}, horas.map((h, i) => el('span', { style: `left:${(i / (horas.length - 1)) * 100}%` }, h))), el('span'));
    const fila = (p, grande) => el('button', { type: 'button', class: `supv-fila${grande ? ' grande' : ''}${p.recurso_id === estado.sel ? ' sel' : ''}`, 'aria-pressed': p.recurso_id === estado.sel ? 'true' : 'false', 'data-r': p.recurso_id, onclick: () => elegir(p.recurso_id) },
      el('span', { class: 'supv-quien' }, el('b', {}, p.nombre), grande ? el('span', { class: 'supv-mot' }, nombreMot(p)) : p.revisado?.horas ? el('span', { class: 'supv-visto' }, `${dur(p.revisado.horas)} sin explicar, dado por bueno`) : null),
      barras(p, ej),
      el('span', { class: 'supv-tot' }, el('b', {}, hTxt(cuentas(p))), grande && p.laborable ? el('small', {}, `de ${num(p.turno.fin - p.turno.ini)} h`) : null));
    const texto = (t, l, f) => (l.length ? el('p', { class: 'supv-linea' }, t, l.map((p, i) => [i ? (i === l.length - 1 ? ' y ' : ', ') : '', el('button', { type: 'button', class: 'supv-n', onclick: () => elegir(p.recurso_id) }, p.nombre), f ? ` (${f(p)})` : '']), '.') : null);
    const lineas = [];
    const av = estado.avisos || [];
    if (av.length) lineas.push(el('div', { class: 'supv-avisos' }, el('b', {}, 'Avisaron de que faltaban'), av.map((a) => el('div', {}, el('b', {}, a.recurso), ` · ${a.motivo_txt || 'ausencia'}${a.hora_desde != null ? ` ${hhmm(a.hora_desde)}–${hhmm(a.hora_hasta)}` : ''}${a.notas ? ` «${a.notas}»` : ''} `, window.s360.adjuntos(a.archivos), a.archivos.length ? '' : el('span', { class: 'ayuda' }, 'sin justificante')))));
    $('#supv-lista').replaceChildren(...[
      ...lineas,
      el('section', { id: 'revisar' }, el('div', { class: 'supv-tit' }, el('h3', {}, rev.length ? `Por revisar (${rev.length})` : 'Nada por revisar'), el('span', {}, rev.length ? 'Pulsa una persona para resolver lo rayado.' : cuantasTxt(d))),
        rev.length ? el('div', { class: 'supv-tabla' }, regla(), rev.map((p) => fila(p, true))) : null),
      bien.length ? el('section', { id: 'cuadran' }, el('div', { class: 'supv-tit' }, el('h3', {}, `Cuadran (${bien.length})`), el('span', {}, 'Con todas las horas explicadas. No tienes que hacer nada.')),
        el('div', { class: 'supv-tabla' }, rev.length ? null : regla(), bien.map((p) => fila(p, false)))) : null,
      texto('No vinieron: ', aus, (p) => { const a = p.ausencias.find((x) => x.desde == null); return `${a.nombre.toLowerCase()}${a.tipo === 'falta' && a.justificante ? `, ${{ si: 'justificada', no: 'sin justificar' }[a.justificante] || 'justificante pendiente'}` : ''}`; }),
      d.fecha <= hoyISO() && nada.length ? texto('Sin nada planificado ni apuntado: ', nada) : null,
    ].filter(Boolean));
  }
  const cuantasTxt = (d) => (d.fecha > hoyISO() ? 'Este día aún no ha llegado.' : 'Todas las jornadas están explicadas.');

  /* ---------- la persona elegida ---------- */
  function pintarPersona() {
    const lat = $('#lateral'); const p = estado.sel ? persona() : null; const d = estado.datos;
    if (!p) { lat.replaceChildren(el('p', { class: 'ayuda' }, 'Elige una persona para ver su día.')); return; }
    const ed = editar(); const NP = d.no_productivo;
    const li = [];
    for (const t of p.trozos) li.push({ d: t.desde ?? 99, h: t.hasta, k: t.tipo, t });
    for (const g of p.huecos) li.push({ d: g[0], h: g[1], k: 'hueco' });
    for (const g of p.reparto) li.push({ d: g[0], h: g[1], k: 'auto' });
    for (const a of p.ausencias) if (a.desde != null) li.push({ d: a.desde, h: a.hasta, k: 'aus', a });
    if (p.de_mas) for (const g of p.fuera) li.push({ d: g[0], h: g[1], k: 'extra' });
    li.sort((x, z) => x.d - z.d || (x.k === 'extra') - (z.k === 'extra'));
    const dudas = li.filter((x) => ['hueco', 'extra', 'declarado'].includes(x.k));
    const clave = (x) => `${x.k}-${x.d}`;
    const act = dudas.find((x) => clave(x) === estado.duda) || dudas[0];
    const trozo = (x) => {
      const rayado = dudas.includes(x); const abierto = ed && x === act;
      const que = x.k === 'hueco' ? 'Sin apuntar' : x.k === 'extra' ? 'Fuera de su turno, sin autorizar' : x.k === 'auto' ? 'Se reparte sola con lo que ha hecho en Planéalo' : x.k === 'aus' ? x.a.nombre : [x.t.cod ? el('span', { class: 'supv-cod', style: x.t.color ? `--c:${x.t.color}` : null }, x.t.cod) : null, x.t.cod ? ' ' : '', x.t.texto];
      const nota = [x.k === 'plan' ? (x.t.reunion ? 'Reunión: entra sola al cerrar el día' : x.t.dicho ? 'Lo apuntó en Mi día. Se confirma en Tareas' : 'Lo planificado. Se confirma en Tareas') : null, x.k === 'declarado' ? 'Lo apuntó fuera del plan' : null, x.t?.alias || null, x.t?.notas || null].filter(Boolean).join(' · ');
      const puede = x.t && (x.t.tramo_id ? ed : x.t.registro_id && editarSueltos());
      return el('li', { class: `supv-t ${x.k}${x.t ? clase(x.t) : ''}${abierto ? ' abierto' : ''}`, style: x.t?.color ? `--c:${x.t.color}` : null },
        el('div', { class: 'supv-t1' }, el('b', {}, x.t && x.t.desde == null ? 'Sin hora' : `${hhmm(x.d)} a ${hhmm(x.h)}`), el('span', {}, dur(x.t && x.t.desde == null ? x.t.horas : x.h - x.d))),
        el('div', { class: 'supv-t2' }, el('span', { class: 'supv-que' }, que),
          ed && rayado && !abierto ? el('button', { type: 'button', onclick: () => { estado.duda = clave(x); pintar(); } }, x.k === 'hueco' ? 'Explicar' : 'Resolver') : puede ? el('button', { type: 'button', class: 'supv-cambia', onclick: () => cambiar(p, x.t) }, 'Cambiar') : null),
        nota ? el('small', {}, nota) : null,
        abierto ? resolver(p, x, li, NP) : null);
    };
    const total = cuentas(p); const pend = enGrupo('revisar').filter((x) => x.recurso_id !== p.recurso_id);
    const solape = p.motivos.find((m) => m.k === 'solape'); const ausente = p.motivos.find((m) => m.k === 'ausente');
    const decl = p.motivos.some((m) => m.k === 'declarado');
    lat.replaceChildren(...[
      el('button', { type: 'button', class: 'supv-volver', onclick: () => { estado.movil = false; pintar(); } }, '‹ Todas las personas'),
      el('div', { class: 'supv-l1' }, el('div', {}, el('h3', {}, p.nombre), el('p', {}, p.grupo === 'revisar' ? nombreMot(p) : p.revisado ? `Dado por bueno${p.revisado.por ? ` por ${p.revisado.por}` : ''}${p.sin ? `, con ${dur(p.sin)} sin apuntar` : ''}` : p.grupo === 'ausente' ? p.ausencias.map((a) => a.nombre).join(', ') : p.grupo === 'nada' ? 'Sin nada planificado ni apuntado.' : 'Todas sus horas están explicadas.')),
        el('span', { class: 'supv-tot' }, el('b', {}, hTxt(total)), p.laborable && p.grupo !== 'ausente' ? el('small', {}, `de ${num(p.turno.fin - p.turno.ini)} h`) : null)),
      p.mi_dia ? el('p', { class: 'supv-md' }, { enviado: '✔ Envió su día desde el móvil', 'a medias': '◐ Apuntó parte de su día y no lo ha enviado', no: 'No ha apuntado nada en Mi día' }[p.mi_dia]) : null,
      solape ? el('p', { class: 'supv-ojo' }, `Tiene ${dur(solape.h)} en dos sitios a la vez: cambia las horas de uno de los dos.`) : null,
      ausente ? el('p', { class: 'supv-ojo' }, 'Consta como ausente todo el día y tiene horas apuntadas.') : null,
      p.extra_pendiente ? el('p', { class: 'supv-md' }, '⏱ Tiene horas extra pendientes de autorizar.') : null,
      li.length ? el('ol', { class: 'supv-trozos' }, li.map(trozo)) : null,
      el('div', { class: 'supv-acc' },
        p.revisado && ed && p.motivos.length ? el('button', { type: 'button', onclick: () => accion(() => api('DELETE', `/api/parte/revision?fecha=${d.fecha}&recurso_id=${p.recurso_id}`), 'Vuelve a estar por revisar') }, 'Volver a revisarlo') : null,
        ed && p.grupo === 'revisar' ? el('button', { type: 'button', class: 'supv-si', disabled: decl, title: decl ? 'Antes acepta o descarta lo que apuntó fuera del plan' : null, onclick: () => darPorBueno(p, pend) }, pend.length ? 'Dar por bueno y pasar al siguiente' : 'Dar por bueno') : null,
        el('div', { class: 'supv-acc2' },
          editarSueltos() ? el('button', { type: 'button', onclick: () => anadir(p) }, 'Añadir horas') : null,
          el('a', { class: 'boton', href: `/?fecha=${d.fecha}&periodo=dia` }, 'Ver en el cuadrante'))),
    ].filter(Boolean));
  }
  function siguiente(id) { const o = enGrupo('revisar').find((x) => x.recurso_id !== id); if (o) { estado.sel = o.recurso_id; estado.duda = null; } else estado.movil = false; }
  function darPorBueno(p, pend) {
    if (pend.length) { estado.sel = pend[0].recurso_id; estado.duda = null; } else estado.movil = false;
    accion(() => api('POST', '/api/parte/revision', { fecha: estado.fecha, recurso_id: p.recurso_id }), `${p.nombre}: dado por bueno`).then((ok) => { if (!ok) { estado.sel = p.recurso_id; pintar(); } });
  }
  // después de explicar algo: si ya no le falta nada, se pasa al siguiente que lo necesite
  async function explicar(p, fn, ok) {
    const bien = await accion(fn, ok); estado.duda = null;
    if (bien && persona(p.recurso_id)?.grupo !== 'revisar' && estado.sel === p.recurso_id && enGrupo('revisar').length) { toast(`${p.nombre}: todo explicado`); siguiente(p.recurso_id); }
    pintar();
  }

  function resolver(p, x, li, NP) {
    const f = estado.fecha; const d = estado.datos;
    const boton = (t, fn, c = '') => el('button', { type: 'button', class: c, onclick: fn }, t);
    if (x.k === 'declarado') return el('div', { class: 'supv-ops' },
      boton('Aceptar', () => explicar(p, () => api('POST', `/api/declaraciones/${x.t.declaracion_id}/aceptar`), 'Aceptado'), 'supv-si'),
      x.t.tarea_id ? null : boton('Pasarlo a una OT…', () => dlgHoras({ titulo: 'Pasarlo a una OT', p, soloTarea: true, guardar: (v) => api('POST', '/api/parte/imputar', { declaracion_id: x.t.declaracion_id, ...v.que }) })),
      boton('Descartar', () => explicar(p, () => api('POST', `/api/declaraciones/${x.t.declaracion_id}/descartar`), 'Descartado')));
    if (x.k === 'extra') {
      const pasados = p.trozos.filter((t) => t.desde != null && (t.hasta > p.turno.fin + 1e-6 || t.desde < p.turno.ini - 1e-6));
      const despues = x.h > p.turno.fin;
      return el('div', { class: 'supv-ops' },
        d.autoriza_extra ? boton('Es hora extra', () => explicar(p, async () => {
          // lo que aún es lo planificado se confirma antes: solo se autoriza lo trabajado
          for (const id of new Set(pasados.filter((t) => t.tipo === 'plan' && t.tramo_id).map((t) => t.tramo_id))) await ponerHoras(id, {});
          await api('POST', '/api/horas-extra/parte', { recurso_id: p.recurso_id, fecha: f, decision: 'si' });
        }, 'Hora extra autorizada')) : el('small', { class: 'supv-ayuda' }, 'Las horas extra las autoriza Operaciones o Dirección: si las trabajó, dalo por bueno y les saldrá para decidir.'),
        pasados.length ? boton(despues ? `Acabó a las ${hhmm(p.turno.fin)}` : `Empezó a las ${hhmm(p.turno.ini)}`, () => explicar(p, async () => {
          for (const t of pasados) {
            const de = Math.max(t.desde, p.turno.ini), a = Math.min(t.hasta, p.turno.fin);
            if (t.tramo_id) await ponerHoras(t.tramo_id, { [p.recurso_id]: a > de ? [[de, a, t.desde]] : [] }, t);
            else if (t.registro_id) { if (a > de) await api('PUT', `/api/registros/${t.registro_id}`, { desde: de, hasta: a }); else await api('DELETE', `/api/registros/${t.registro_id}`); }
          }
        }, 'Horas corregidas')) : null);
    }
    // un hueco: ¿qué hizo? Lo más probable, a un clic
    const reales = li.filter((z) => z.t?.tarea_id); const antes = [...reales].reverse().find((z) => z.h <= x.d + 1e-6); const luego = reales.find((z) => z.d >= x.h - 1e-6);
    const cerca = [...new Map([antes, luego].filter(Boolean).map((z) => [z.t.tarea_id, z.t])).values()];
    const poner = (cuerpo, ok) => explicar(p, () => api('POST', '/api/registros', { fecha: f, recurso_id: p.recurso_id, desde: x.d, hasta: x.h, ...cuerpo }), ok);
    return el('div', { class: 'supv-ops' },
      cerca.map((t) => el('button', { type: 'button', title: detalle(t), onclick: () => poner({ tipo: 'productivo', tarea_id: t.tarea_id }, `Apuntado en ${t.cod || t.texto}`) }, `Siguió con ${t.cod || t.texto}`)),
      ['desplazamiento', 'limpieza', 'almacen'].filter((k) => NP[k]).map((k) => boton(NP[k].replace(/ \(.*| \/.*/, ''), () => poner({ tipo: 'no_productivo', motivo: k }, `Apuntado: ${NP[k]}`))),
      boton('Otra cosa…', () => anadir(p, x.d, x.h)),
      boton('No trabajó…', () => dlgAusencia(p, x.d, x.h)));
  }

  /* ---------- horas ---------- */
  const tramoDe = (id) => estado.datos.tramos.find((t) => t.id === id);
  // lo que consta hoy en un tramo: lo real si está cerrado, lo que dijeron, o lo planificado
  function constan(tr) {
    if (tr.cierre) return tr.registros.filter((g) => g.desde != null).map((g) => ({ recurso_id: g.recurso_id, desde: g.desde, hasta: g.hasta }));
    if (tr.propuesta?.accion === 'no_hecho') return [];
    const fuera = new Set(estado.datos.ausencias.filter((a) => a.hora_desde == null).map((a) => a.recurso_id));
    return tr.propuesta?.registros?.map((g) => ({ ...g })) || tr.asignados.filter((a) => !fuera.has(a.id)).map((a) => ({ recurso_id: a.id, desde: a.desde, hasta: a.hasta }));
  }
  // cambia las horas de una persona en un tramo y deja las de los demás como están
  async function ponerHoras(tramoId, cambios, t) {
    const tr = tramoDe(tramoId); if (!tr) throw new Error('Ese trabajo no es de tu área');
    let regs = constan(tr);
    for (const [id, l] of Object.entries(cambios)) {
      const i = regs.findIndex((g) => g.recurso_id === Number(id) && (!t || Math.abs(g.desde - t.desde) < 1e-6));
      if (i >= 0) regs.splice(i, 1, ...l.map(([de, a]) => ({ recurso_id: Number(id), desde: de, hasta: a })));
    }
    // a este tramo se le había puesto horas en esta misma acción: lo que consta es lo nuevo
    regs = regs.map(({ recurso_id, desde, hasta }) => ({ recurso_id, desde, hasta }));
    await api('PUT', `/api/tramos/${tramoId}/cierre/horas`, { registros: regs });
    tr.cierre = 'corregido'; tr.registros = regs;
  }
  function cambiar(p, t) {
    if (t.tramo_id) return dlgTramo(tramoDe(t.tramo_id));
    dlgHoras({ titulo: `Cambiar horas de ${p.nombre}`, p, desde: t.desde ?? p.turno.ini, hasta: t.hasta ?? p.turno.ini + t.horas, tarea_id: t.tarea_id, motivo: t.motivo, notas: t.notas,
      guardar: (v) => api('PUT', `/api/registros/${t.registro_id}`, { desde: v.desde, hasta: v.hasta, notas: v.notas, ...v.que }).then((r) => r?.aviso || undefined),
      quitar: () => api('DELETE', `/api/registros/${t.registro_id}`) });
  }
  function anadir(p, desde, hasta) {
    const g = p?.huecos[0];
    dlgHoras({ titulo: p ? `¿Qué hizo ${p.nombre}?` : 'Horas de una máquina o subcontrata', p, recurso: !p, desde: desde ?? g?.[0] ?? p?.turno.ini ?? 7, hasta: hasta ?? g?.[1] ?? (p?.turno.ini ?? 7) + 1,
      guardar: async (v) => {
        let tarea = v.que.tarea_id;
        const { id } = await api('POST', '/api/registros', { fecha: estado.fecha, recurso_id: v.recurso_id, desde: v.desde, hasta: v.hasta, notas: v.notas, tipo: tarea ? 'productivo' : 'no_productivo', tarea_id: tarea || null, motivo: v.que.motivo || (v.que.orden_id ? 'otro' : null) });
        if (v.que.orden_id) await api('PUT', `/api/registros/${id}`, { orden_id: v.que.orden_id });
      } });
  }

  function dialogo(titulo, cuerpo, pie) {
    const dl = el('dialog', { class: 'supv-dlg', 'aria-label': titulo });
    const cerrar = () => { dl.close(); dl.remove(); };
    dl.append(el('h2', {}, titulo), ...[cuerpo].flat(), el('div', { class: 'supv-dlg-pie' }, el('button', { type: 'button', class: 'ghost', onclick: cerrar }, 'Cancelar'), pie(cerrar)));
    dl.addEventListener('cancel', (ev) => { ev.preventDefault(); cerrar(); });
    document.body.append(dl); dl.showModal(); return dl;
  }
  const hora = (v, t) => el('input', { type: 'time', step: 900, value: hhmm(v), 'aria-label': t, required: true });
  async function dlgHoras(o) {
    let ots;
    try { ots = await api('GET', '/api/parte/ots'); } catch (e) { return toast(e.message, true); }
    const NP = estado.datos.no_productivo; const de = hora(o.desde ?? 7, 'Desde'), a = hora(o.hasta ?? 8, 'Hasta');
    const rec = o.recurso ? el('select', { 'aria-label': 'Quién', 'data-buscar': '' }, el('option', { value: '' }, '¿Cuál?'), [['maquina', 'Máquinas y vehículos'], ['subcontrata', 'Subcontratas y alquiler'], ['operario', 'Personas']].map(([k, t]) => el('optgroup', { label: t }, estado.datos.recursos.filter((r) => r.tipo === k).map((r) => el('option', { value: r.id }, r.nombre))))) : null;
    // primero, las obras en las que estuvo ese día
    const suyas = new Set((o.p?.trozos || []).map((t) => t.tarea_id).filter(Boolean)); const n = String(o.notas || '').toLowerCase();
    const peso = (x) => (x.tareas.some((t) => suyas.has(t.id)) ? 2 : 0) + (x.alias?.length > 3 && n.includes(x.alias.toLowerCase()) ? 1 : 0);
    const lista = [...ots].sort((q, w) => peso(w) - peso(q));
    const que = el('select', { 'aria-label': 'Qué hizo', 'data-buscar': '' }, el('option', { value: '' }, o.soloTarea ? '¿A qué tarea?' : '¿Qué hizo?'),
      o.soloTarea ? null : el('optgroup', { label: 'Sin obra' }, Object.entries(NP).map(([k, t]) => el('option', { value: `m${k}`, selected: !o.tarea_id && o.motivo === k }, t))),
      lista.map((x) => el('optgroup', { label: `${x.codigo} · ${x.titulo} — ${x.alias || x.proyecto}` },
        x.tareas.map((t) => el('option', { value: `t${t.id}`, selected: t.id === o.tarea_id }, `${t.codigo || x.codigo} · ${t.nombre}`)),
        x.tareas.some((t) => t.generica === 'imprevistos') ? null : el('option', { value: `g${x.id}` }, `${x.codigo} · Contradictorios e imprevistos`))));
    if (o.tarea_id && !que.value) que.append(el('option', { value: `t${o.tarea_id}`, selected: true }, 'La misma tarea'));
    const notas = el('input', { value: o.notas || '', maxlength: 500, placeholder: 'Nota (opcional)', 'aria-label': 'Nota' });
    dialogo(o.titulo, [rec, que, o.soloTarea ? null : el('div', { class: 'supv-dlg-h' }, el('label', {}, 'De ', de), el('label', {}, ' a ', a)), o.soloTarea ? null : notas].filter(Boolean), (cerrar) => [
      o.quitar ? el('button', { type: 'button', class: 'peligro', onclick: () => { cerrar(); fin(o.quitar, 'Quitado'); } }, 'Quitar') : null,
      el('button', { type: 'button', class: 'primario', onclick: () => {
        const v = que.value;
        if (rec && !rec.value) return toast('Elige cuál', true);
        if (!v) return toast('Elige qué hizo', true);
        const w = { recurso_id: rec ? Number(rec.value) : o.p?.recurso_id, desde: aHora(de.value), hasta: aHora(a.value), notas: notas.value, que: v[0] === 'm' ? { motivo: v.slice(1) } : v[0] === 'g' ? { orden_id: Number(v.slice(1)) } : { tarea_id: Number(v.slice(1)) } };
        if (!(w.hasta > w.desde)) return toast('La hora de fin tiene que ser posterior a la de inicio', true);
        cerrar(); fin(() => o.guardar(w), 'Guardado');
      } }, 'Guardar')].filter(Boolean));
    const fin = (fn, ok) => (o.p ? explicar(o.p, fn, ok) : accion(fn, ok));
  }
  function dlgAusencia(p, desde, hasta) {
    const de = hora(desde, 'Desde'), a = hora(hasta, 'Hasta');
    const tipo = el('select', { 'aria-label': 'Por qué' }, [['falta', 'Faltó'], ['permiso', 'Permiso (médico, personal…)'], ['formacion', 'Formación'], ['otro', 'Otro motivo']].map(([k, t]) => el('option', { value: k }, t)));
    const notas = el('input', { maxlength: 300, placeholder: 'Nota (opcional)', 'aria-label': 'Nota' });
    dialogo(`${p.nombre} no trabajó`, [tipo, el('div', { class: 'supv-dlg-h' }, el('label', {}, 'De ', de), el('label', {}, ' a ', a)), notas, el('p', { class: 'ayuda' }, 'Queda como ausencia en su ficha. Si faltó, con el justificante pendiente.')], (cerrar) =>
      el('button', { type: 'button', class: 'primario', onclick: () => { cerrar(); explicar(p, () => api('POST', '/api/ausencias', { recurso_id: p.recurso_id, tipo: tipo.value, desde: estado.fecha, hasta: estado.fecha, hora_desde: aHora(de.value), hora_hasta: aHora(a.value), notas: notas.value || null }), 'Ausencia apuntada'); } }, 'Guardar'));
  }
  // quién trabajó de verdad en un tramo y de qué hora a qué hora (personas y máquinas)
  function dlgTramo(tr) {
    if (!tr) return toast('Ese trabajo no es de tu área', true);
    const d = estado.datos; const filas = el('div', { class: 'supv-dlg-f' });
    const fila = (g = {}) => {
      const f = el('div', { class: 'supv-dlg-h' },
        el('select', { 'aria-label': 'Quién' }, el('option', { value: '' }, 'Elige quién'), [['operario', 'Personas'], ['maquina', 'Máquinas y vehículos'], ['subcontrata', 'Subcontratas y alquiler']].map(([k, t]) => el('optgroup', { label: t }, d.recursos.filter((r) => r.tipo === k).map((r) => el('option', { value: r.id, selected: r.id === g.recurso_id }, r.nombre))))),
        hora(g.desde ?? tr.hora_inicio, 'Desde'), 'a', hora(g.hasta ?? tr.hora_inicio + tr.duracion_h, 'Hasta'),
        el('button', { type: 'button', class: 'ghost', 'aria-label': 'Quitar', onclick: () => f.remove() }, '✕'));
      filas.append(f);
    };
    constan(tr).forEach(fila); if (!filas.children.length) fila();
    const motivo = el('select', { 'aria-label': 'Por qué cambió' }, el('option', { value: '' }, '¿Por qué cambió? (opcional)'), Object.entries(d.motivos).map(([k, t]) => el('option', { value: k, selected: tr.cierre_info?.motivo === k }, t)));
    const notas = el('input', { value: tr.cierre_info?.notas || '', maxlength: 1000, placeholder: 'Nota (opcional)', 'aria-label': 'Nota' });
    dialogo(`${tr.orden_codigo} ${tr.tarea}`, [el('p', { class: 'ayuda' }, `Planificado de ${hhmm(tr.hora_inicio)} a ${hhmm(tr.hora_inicio + tr.duracion_h)}. Pon quién trabajó y de qué hora a qué hora.`), filas,
      el('button', { type: 'button', class: 'supv-mas', onclick: () => fila() }, 'Añadir persona o máquina'), motivo, notas], (cerrar) =>
      el('button', { type: 'button', class: 'primario', onclick: () => {
        const regs = [...filas.children].map((f) => { const [q, a, b] = f.querySelectorAll('select, input'); return { recurso_id: Number(q.value), desde: aHora(a.value), hasta: aHora(b.value) }; }).filter((g) => g.recurso_id);
        if (regs.some((g) => !(g.hasta > g.desde))) return toast('La hora de fin tiene que ser posterior a la de inicio', true);
        cerrar(); accion(() => api('PUT', `/api/tramos/${tr.id}/cierre/horas`, { registros: regs, motivo: motivo.value || null, notas: notas.value }), 'Horas guardadas');
      } }, 'Guardar'));
  }

  /* ---------- 2 · tareas ---------- */
  const OPS = [['fin', 'Terminada'], ['sigue', 'Sigue igual'], ['faltan', 'Faltan horas'], ['no', 'No se hizo']];
  async function decidir(t, como, mas = {}) {
    if (como === 'fin') { const q = await window.s360.preguntarTramosSobrantes(t.tarea, t.despues); if (q === null) return; mas.quitar_futuros = q; }
    return accion(async () => {
      const r = await api('POST', '/api/parte/tarea', { fecha: estado.fecha, tarea_id: t.tarea_id, como, ...mas });
      estado.faltan = null;
      return `${t.ot} ${t.tarea}: ${como === 'deshacer' ? 'por decidir otra vez' : { fin: 'terminada', sigue: 'sigue igual', faltan: `faltan ${hTxt(mas.faltan_h)}`, no: 'no se hizo, vuelve a Por planificar' }[como]}${r.tramos_quitados ? ` · ${pl(r.tramos_quitados, 'tramo quitado', 'tramos quitados')}` : ''}`;
    });
  }
  function dlgNo(t) {
    const d = estado.datos;
    const motivo = el('select', { 'aria-label': 'Por qué no se hizo' }, el('option', { value: '' }, '¿Por qué no se hizo?'), Object.entries(d.motivos).map(([k, x]) => el('option', { value: k, selected: t.motivo === k }, x)));
    const notas = el('input', { value: t.notas || '', maxlength: 1000, placeholder: 'Nota (opcional)', 'aria-label': 'Nota' });
    dialogo(`No se hizo: ${t.tarea}`, [motivo, notas, el('p', { class: 'ayuda' }, 'Sale del cuadrante de ese día y sus horas vuelven a Por planificar.')], (cerrar) =>
      el('button', { type: 'button', class: 'primario', onclick: () => { if (!motivo.value) return toast('Elige el motivo', true); cerrar(); decidir(t, 'no', { motivo: motivo.value, notas: notas.value }); } }, 'Guardar'));
  }
  function pintarTareas(d) {
    const ed = editar(); const dichas = d.tareas.filter((t) => t.como == null && t.sugerido && !t.avisos.length);
    const fila = (t) => {
      const abierta = estado.abiertas.has(t.tarea_id); const marcada = estado.faltan?.id === t.tarea_id ? 'faltan' : t.como || t.sugerido;
      const f = estado.faltan?.id === t.tarea_id ? estado.faltan : null;
      const nueva = f && t.hecho_hasta != null ? t.hecho_hasta + f.h : null;
      return el('div', { class: `supv-tarea${porDecidir(t) && ed ? ' falta' : ''}`, 'data-t': t.tarea_id },
        el('div', { class: 'supv-tarea-1' },
          el('div', { class: 'supv-tarea-q' }, el('b', {}, el('span', { class: 'supv-cod', style: `--c:${t.color || '#999'}` }, t.ot), ' ', t.tarea),
            el('span', {}, y(t.quien) || 'sin nadie asignado', t.alias ? el('span', { class: 'supv-alias' }, ` · ${t.alias}`) : null),
            t.como === 'no' && t.motivo ? el('span', {}, `${d.motivos[t.motivo] || t.motivo}${t.notas ? ` · ${t.notas}` : ''}`) : null,
            t.avisos.length ? el('ul', { class: 'supv-av' }, t.avisos.map((a) => el('li', {}, a))) : t.como == null && t.sugerido ? el('span', { class: 'supv-dicho' }, 'Lo dijeron en Mi día') : null),
          el('span', { class: 'supv-tot' }, el('b', {}, hTxt(t.real_h)), el('small', {}, `de ${num(t.plan_h)} h`)),
          el('div', { class: 'supv-que-ops', role: 'group', 'aria-label': `Cómo queda ${t.tarea}` }, OPS.map(([k, txt]) => el('button', { type: 'button', class: `op-${k}${marcada === k ? (t.como || f ? ' on' : ' dicho') : ''}`, 'aria-pressed': marcada === k ? 'true' : 'false', disabled: !ed,
            onclick: () => { if (t.como === k && k !== 'faltan' && k !== 'no') return; if (k === 'no') dlgNo(t); else if (k === 'faltan') { estado.faltan = f ? null : { id: t.tarea_id, h: 2 }; pintar(); } else decidir(t, k); } }, txt))),
          el('button', { type: 'button', class: 'supv-det', 'aria-expanded': abierta ? 'true' : 'false', 'aria-label': `Detalle de ${t.tarea}`, title: 'Horas de cada uno, piezas y notas', onclick: () => { if (abierta) estado.abiertas.delete(t.tarea_id); else estado.abiertas.add(t.tarea_id); pintar(); } }, abierta ? '▴' : '▾')),
        f ? el('div', { class: 'supv-faltan' }, el('span', {}, 'Faltan'),
          el('button', { type: 'button', 'aria-label': 'Media hora menos', onclick: () => { f.h = Math.max(0.5, f.h - 0.5); pintar(); } }, '−'), el('b', {}, hTxt(f.h)), el('button', { type: 'button', 'aria-label': 'Media hora más', onclick: () => { f.h += 0.5; pintar(); } }, '+'),
          el('span', { class: 'supv-exp' }, nueva != null ? `de trabajo. La tarea pasa de ${hTxt(t.tarea_h)} a ${hTxt(nueva)}.` : 'de trabajo.'),
          el('button', { type: 'button', class: 'supv-si', onclick: () => decidir(t, 'faltan', { faltan_h: f.h }) }, 'Guardar'), el('button', { type: 'button', onclick: () => { estado.faltan = null; pintar(); } }, 'Cancelar')) : null,
        abierta ? detalleTarea(t, d, ed) : null);
    };
    const sueltas = d.sueltos.filter((g) => g.clase !== 'operario');
    $('#supv-lista').replaceChildren(...[
      el('div', { class: 'supv-tit' }, el('h3', {}, '¿Cómo queda cada tarea?'), el('span', {}, 'Lo que el operario dijo en Mi día viene marcado.'),
        ed && dichas.length ? el('button', { type: 'button', class: 'supv-conf', onclick: () => confirmarDichas(dichas) }, `Confirmar lo que dijeron (${dichas.length})`) : null),
      d.tareas.length ? el('div', { class: 'supv-tabla supv-tareas' }, d.tareas.map(fila)) : el('p', { class: 'ayuda' }, 'No había nada planificado este día. Si se trabajó, apúntalo en Personas.'),
      sueltas.length || editarSueltos() ? el('section', {}, el('div', { class: 'supv-tit' }, el('h3', {}, 'Máquinas y subcontratas fuera del plan'), editarSueltos() ? el('button', { type: 'button', class: 'supv-conf', onclick: () => anadir(null) }, 'Añadir horas') : null),
        sueltas.length ? el('ul', { class: 'supv-sueltas' }, sueltas.map((g) => el('li', {}, el('b', {}, g.recurso), ` ${g.desde != null ? `${hhmm(g.desde)}–${hhmm(g.hasta)}` : hTxt(g.horas)} · ${g.tipo === 'productivo' ? `${g.orden_codigo} ${g.tarea}` : d.no_productivo[g.motivo] || g.motivo}${g.notas ? ` · ${g.notas}` : ''} `,
          editarSueltos() ? el('button', { type: 'button', class: 'ghost mini', onclick: () => confirm(`¿Quitar estas horas de ${g.recurso}?`) && accion(() => api('DELETE', `/api/registros/${g.id}`), 'Quitado') }, 'Quitar') : null))) : null) : null,
    ].filter(Boolean));
  }
  async function confirmarDichas(l) {
    const quitar = new Map();
    for (const t of l) if (t.sugerido === 'fin') { const q = await window.s360.preguntarTramosSobrantes(t.tarea, t.despues); if (q === null) return false; quitar.set(t.tarea_id, q); }
    return accion(async () => {
      for (const t of l) await api('POST', '/api/parte/tarea', { fecha: estado.fecha, tarea_id: t.tarea_id, como: t.sugerido, quitar_futuros: quitar.get(t.tarea_id), motivo: t.sugerido === 'no' ? t.motivo || 'otro' : undefined, notas: undefined });
      return `${pl(l.length, 'tarea confirmada', 'tareas confirmadas')}`;
    });
  }
  const EST_TXT = { hecho: 'hecho', parcial: 'en parte', no: 'no lo hizo' };
  const PASO_PT = { montada: 'colocadas', soldada: 'fabricadas', tratada: 'pintadas', planos: 'con planos' };
  function detalleTarea(t, d, ed) {
    const trs = d.tramos.filter((x) => t.ids.includes(x.id)); const ps = trs[0]?.piezas || [];
    const nombre = new Map(d.recursos.map((r) => [r.id, r.nombre])); for (const x of trs) for (const a of x.asignados) nombre.set(a.id, a.nombre);
    const corto = (z) => `${String(z.marca).replace(/^[0-9A-Z]+-(?=[A-Z]+\d+$)/, '')}${z.medida ? ` (${num(z.medida)} ${z.unidad || ''})` : ''}${z.por ? `, ${z.por}` : ''}${z.fotos_hoy ? ` 📷${z.fotos_hoy}` : ''}`;
    const hoy = ps.filter((z) => z.hoy); const faltan = ps.filter((z) => !z.hecha); const antes = ps.filter((z) => z.hecha && !z.hoy);
    return el('div', { class: 'supv-detalle' },
      trs.map((tr) => { const ant = tr.anteriores_abiertos || [];
        return el('div', { class: 'supv-dt' },
          el('div', { class: 'supv-t1' }, el('b', {}, `${hhmm(tr.hora_inicio)} a ${hhmm(tr.hora_inicio + tr.duracion_h)}`), el('span', {}, tr.area || 'sin área')),
          el('ul', {}, constan(tr).map((g) => el('li', {}, nombre.get(g.recurso_id) || g.recurso_id, el('span', {}, ` ${hhmm(g.desde)}–${hhmm(g.hasta)}`)))),
          (tr.declaraciones || []).map((x) => el('p', { class: 'supv-decl' }, el('b', {}, x.recurso), `: ${EST_TXT[x.estado] || x.estado}${x.estado === 'parcial' ? ` ${hhmm(x.desde)}–${hhmm(x.hasta)}` : ''}${x.estado !== 'no' && x.terminada != null ? (x.terminada ? ', terminada' : ', sigue') : ''}${x.motivo ? `, ${d.motivos[x.motivo] || x.motivo}` : ''}${x.notas ? ` «${x.notas}»` : ''}`)),
          tr.cierre_info?.motivo || tr.cierre_info?.notas ? el('p', { class: 'supv-decl' }, [d.motivos[tr.cierre_info.motivo], tr.cierre_info.notas].filter(Boolean).join(' · ')) : null,
          ant.filter((a) => a.fecha !== d.fecha).length && !tr.cierre ? el('p', { class: 'supv-ojo' }, 'Esta tarea tiene días anteriores sin cerrar: ', [...new Set(ant.filter((a) => a.fecha !== d.fecha).map((a) => a.fecha))].slice(0, 4).map((f, i) => [i ? ', ' : '', el('button', { type: 'button', class: 'supv-n', onclick: () => irA(f) }, diaTxt(f))]), '. «Faltan horas» y «Terminada» los dan por hechos como estaban.') : null,
          ed ? el('button', { type: 'button', onclick: () => dlgTramo(tr) }, 'Cambiar horas') : null); }),
      ps.length ? el('div', { class: 'supv-dt' }, el('b', {}, `Piezas ${PASO_PT[ps[0].paso] || 'hechas'}: ${ps.length - faltan.length} de ${ps.length}`),
        el('p', {}, hoy.length ? `Hoy: ${hoy.map(corto).join(' · ')}` : 'Hoy no han marcado ninguna.'), antes.length ? el('p', {}, `Antes: ${antes.map(corto).join(' · ')}`) : null, faltan.length ? el('p', {}, `Faltan: ${faltan.map(corto).join(' · ')}`) : null) : null,
      el('div', { class: 'supv-acc2' },
        ed && (t.como || t.ids.some((id) => d.tramos.find((x) => x.id === id)?.cierre)) ? el('button', { type: 'button', title: 'Quita lo decidido y las horas corregidas, y deja la tarea como estaba', onclick: () => decidir(t, 'deshacer') }, 'Deshacer') : null,
        el('a', { class: 'boton', href: `/index.html?fecha=${d.fecha}&periodo=dia&tarea=${t.tarea_id}` }, 'Ver en el cuadrante')));
  }
  function pintarResumen(d) {
    const n = (k) => d.tareas.filter((t) => t.como === k || (!t.como && t.sugerido === k)).length;
    const inc = estado.inc?.capturas || []; const auto = d.registros.some((g) => g.auto === 'actividad');
    const sin = d.cerrado ? d.cerrado.sin_explicar || [] : enGrupo('revisar').map((p) => ({ nombre: p.nombre, que: nombreMot(p) }));
    $('#lateral').replaceChildren(...[
      el('h3', {}, d.cerrado ? 'Así quedó el día' : 'Al cerrar el día'),
      el('dl', { class: 'supv-res' }, [['Tareas terminadas', n('fin')], ['Siguen como están planificadas', n('sigue')], ['Con horas que añadir', n('faltan')], ['Vuelven a Por planificar', n('no')]].map(([t, x]) => el('div', {}, el('dt', {}, t), el('dd', {}, x)))),
      sin.length ? el('div', { class: 'supv-suelto' }, el('b', {}, d.cerrado ? 'Se cerró con horas sin explicar' : 'Horas sin explicar'), sin.slice(0, 6).map((p) => el('span', {}, `${p.nombre}: ${p.que}`)), sin.length > 6 ? el('span', {}, `y ${sin.length - 6} más`) : null, d.cerrado ? null : el('button', { type: 'button', onclick: () => irPaso('personas') }, 'Revisarlas')) : null,
      inc.length ? el('div', { class: 'supv-suelto' }, el('b', {}, 'Queda suelto'), el('span', {}, `${pl(inc.length, 'captura', 'capturas')} en la bandeja sin clasificar. No impide cerrar.`), el('a', { class: 'boton', href: '/bandeja.html' }, 'Clasificar ahora')) : null,
      auto && editar() ? el('div', { class: 'supv-suelto' }, el('b', {}, 'Reparto de oficina'), el('span', {}, 'Se rehace solo al cerrar el día.'), el('button', { type: 'button', onclick: () => accion(() => api('POST', '/api/parte/reparto', { fecha: d.fecha }), 'Reparto rehecho') }, 'Rehacerlo ahora')) : null,
    ].filter(Boolean));
  }

  /* ---------- cerrar ---------- */
  function pintarPie(d, nr, nt) {
    const puede = window.s360.tiene('planificar'); const futuro = d.fecha > hoyISO(); const enP = estado.paso === 'personas';
    let tit, txt, bot = null;
    if (d.cerrado) {
      tit = 'Día cerrado'; txt = d.cerrado.sin_explicar?.length ? `Se cerró con horas sin explicar de ${y(d.cerrado.sin_explicar.map((p) => p.nombre).slice(0, 4))}.` : 'Las horas ya cuentan en los costes.';
      if (puede) bot = el('button', { type: 'button', onclick: () => confirm('¿Reabrir el parte? Se podrá cambiar lo de este día.') && accion(() => api('DELETE', `/api/parte/cerrar?fecha=${d.fecha}`), 'Parte reabierto') }, 'Reabrir el día');
    } else if (futuro) { tit = 'Este día aún no ha llegado'; txt = 'El parte se supervisa cuando termina el día.';
    } else if (enP) {
      tit = nr ? `${nr === 1 ? 'Queda 1 persona' : `Quedan ${nr} personas`} por revisar` : 'Personas listas'; txt = nr ? 'Puedes seguir con las tareas y volver después.' : nt ? 'Falta decir cómo queda cada tarea para cerrar el día.' : 'Las tareas también están decididas.';
      bot = el('button', { type: 'button', class: 'supv-si', onclick: () => irPaso('tareas') }, 'Seguir con las tareas');
    } else {
      tit = nt ? `${nt === 1 ? 'Falta 1 tarea' : `Faltan ${nt} tareas`} por decidir` : nr ? `Quedan ${pl(nr, 'persona', 'personas')} con horas sin explicar` : 'Todo listo para cerrar';
      txt = nt ? 'Las que no decidas quedan como «Sigue igual».' : nr ? 'Se puede cerrar igualmente: queda anotado.' : 'Las horas pasarán a los costes de cada proyecto.';
      if (puede) bot = el('button', { type: 'button', class: nt || nr ? 'supv-casi' : 'supv-cerrar', onclick: () => cerrarDia(d) }, `Cerrar el ${diaTxt(d.fecha)}`);
    }
    $('#cerrar-dia').replaceChildren(el('div', {}, el('b', {}, tit), el('p', {}, txt)), bot || '');
  }
  async function cerrarDia(d) {
    const distintas = d.tareas.filter((t) => t.como == null && t.avisos.length);
    if (distintas.length) { toast(`Decide antes ${distintas.length === 1 ? `«${distintas[0].tarea}»` : `${distintas.length} tareas`}: los operarios dijeron algo distinto de lo planificado`, true); document.querySelector(`[data-t="${distintas[0].tarea_id}"]`)?.scrollIntoView({ block: 'center' }); return; }
    if (d.declarado_extra.length) { toast('Hay horas fuera del plan por aceptar o descartar: están en Personas', true); irPaso('personas'); elegir(d.declarado_extra[0].recurso_id); return; }
    const sin = enGrupo('revisar'); const solas = d.tareas.filter((t) => t.como == null && !t.sugerido);
    if (sin.length || solas.length) {
      const ok = await window.s360.preguntar(`Cerrar el ${diaTxt(d.fecha)}`, el('div', { class: 'supv-aviso-cierre' },
        sin.length ? [el('p', {}, el('b', {}, `${pl(sin.length, 'persona tiene', 'personas tienen')} horas sin explicar:`)), el('ul', {}, sin.map((p) => el('li', {}, `${p.nombre}: ${nombreMot(p)}`))), el('p', { class: 'ayuda' }, 'Quedará anotado que lo has cerrado así.')] : null,
        solas.length ? el('p', {}, `${pl(solas.length, 'tarea sin decidir queda', 'tareas sin decidir quedan')} como «Sigue igual»: ${solas.map((t) => `${t.ot} ${t.tarea}`).slice(0, 6).join(', ')}${solas.length > 6 ? '…' : ''}.`) : null),
      [{ valor: null, texto: 'Volver', clase: 'ghost' }, { valor: true, texto: sin.length ? 'Cerrar así' : 'Cerrar el día', clase: 'primario' }]);
      if (!ok) return;
    }
    const dichas = d.tareas.filter((t) => t.como == null && t.sugerido);
    if (dichas.length && !await confirmarDichas(dichas)) return;
    accion(async () => { await api('POST', '/api/parte/cerrar', { fecha: d.fecha, validar_resto: true, aceptar_sin_explicar: sin.length > 0 }); return `${fechaLarga(d.fecha)}: día cerrado`; });
  }

  async function init() {
    let yo;
    try { yo = await api('GET', '/api/me'); } catch { return; }
    window.s360.iniciar(yo);
    window.s360.alCambiar(() => { if (!enCurso && !document.querySelector('dialog[open]')) cargar().catch(() => {}); });
    $('#dia-ant').onclick = () => irA(sumarDias(estado.fecha, -1));
    $('#dia-sig').onclick = () => irA(sumarDias(estado.fecha, 1));
    $('#fecha-input').onchange = (ev) => ev.target.value && irA(ev.target.value);
    await cargar();
  }
  init().catch((e) => toast(e.message, true));
})();
