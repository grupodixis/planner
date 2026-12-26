/* s360_planificacion · cuadrante operativo diario (vanilla JS, sin build)
 *
 * Cada bloque del calendario es un TRAMO de una tarea. Una tarea larga se planifica
 * en varios tramos (días); al soltarla se crea un tramo hasta el fin de jornada y el resto
 * queda pendiente en el panel derecho.
 */
(() => {
  'use strict';

  const PASO = 0.25;                      // rejilla de encaje: 15 min, la misma en toda la aplicación
  const TIPO_TXT = {
    taller: 'Taller', obra: 'Obra', oficina: 'Oficina', pintura: 'Pintura',
    transporte: 'Transporte', otro: 'Otro',
  };
  const ESTADO_TXT = { pendiente: 'Pendiente', en_curso: 'En curso', hecha: 'Hecha' };
  const MIME_TAREA = 'application/x-s360-tarea';
  const MIME_TRAMO = 'application/x-s360-tramo';
  const MIME_REC = 'application/x-s360-recurso';
  const BLOQUE_H = 66, GAP = 4;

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

  const PERIODOS = ['dia', 'semana', 'mes'];
  const params = new URLSearchParams(location.search);
  const fechaURL = params.get('fecha');
  const periodoURL = params.get('periodo');
  const estado = {
    destacarOT: Number(params.get('ot')) || null,
    destacarDesde: Date.now(),
    fecha: /^\d{4}-\d{2}-\d{2}$/.test(fechaURL || '') ? fechaURL : hoyISO(),
    periodo: PERIODOS.includes(periodoURL) ? periodoURL : (PERIODOS.includes(leerPref('periodo', '')) ? leerPref('periodo', '') : 'dia'),
    datos: null,
    usuario: null,
    sel: null,          // { tipo: 'tramo' | 'tarea', id }
    solucion: null,     // aviso con las propuestas de «Solucionar» desplegadas
    arrastre: null,     // { tipo: 'tarea' | 'tramo' | 'recurso', id, agarre }
    filtro: '',
    vista: leerPref('vista', 'areas'),   // 'areas' | 'operarios'
  };
  if (estado.vista === 'pizarra' && estado.periodo === 'dia') estado.periodo = 'semana';   // la pizarra es de la semana
  // ?tarea=ID (con ?fecha): abre esa tarea seleccionada. Con ?solo=detalle (dentro de otra pantalla, p. ej. el Gantt)
  // solo se ve su ventana de detalle; al cerrarla o cambiar algo se avisa a la pantalla que la contiene.
  const tareaURL = Number(params.get('tarea')) || null;
  const SOLO = params.get('solo') === 'detalle' && window.parent !== window;
  let soloListo = false, soloCambio = false;
  const avisarPadre = (tipo) => { if (SOLO) window.parent.postMessage({ s360: tipo, cambio: soloCambio }, location.origin); };
  if (SOLO) { document.body.classList.add('solo-detalle'); estado.periodo = 'dia'; }

  /* ---------- utilidades ---------- */
  // Preferencias por navegador (opcionales: si el almacenamiento falla, se usan los valores por defecto)
  function leerPref(k, def) { try { return localStorage.getItem(`s360.${k}`) || def; } catch { return def; } }
  function guardarPref(k, v) { try { localStorage.setItem(`s360.${k}`, v); } catch { /* sin almacenamiento */ } }
  function hoyISO() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  function sumarDias(iso, n) {
    const [y, m, d] = iso.split('-').map(Number);
    const f = new Date(y, m - 1, d + n);
    return `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, '0')}-${String(f.getDate()).padStart(2, '0')}`;
  }
  const fechaLarga = (iso) => {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('es-ES', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });
  };
  const ddmm = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
  const fechaCorta = (iso) => {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('es-ES', { weekday: 'short', day: '2-digit', month: '2-digit' });
  };
  const aFecha = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
  const diaSemana = (iso) => (aFecha(iso).getDay() + 6) % 7;          // 0 = lunes … 6 = domingo
  const lunesDe = (iso) => sumarDias(iso, -diaSemana(iso));
  const esFinde = (iso) => diaSemana(iso) >= 5;
  // Número de semana ISO-8601 (la semana 1 es la que contiene el primer jueves del año)
  function semanaISO(iso) {
    const [y, m, d] = iso.split('-').map(Number);
    const f = new Date(Date.UTC(y, m - 1, d));
    f.setUTCDate(f.getUTCDate() + 3 - ((f.getUTCDay() + 6) % 7));     // jueves de esa semana
    const anio = f.getUTCFullYear();
    return { anio, semana: 1 + Math.floor((f - Date.UTC(anio, 0, 1)) / 864e5 / 7) };
  }
  function sumarMeses(iso, n) {
    const [y, m, d] = iso.split('-').map(Number);
    const ultimo = new Date(y, m - 1 + n + 1, 0).getDate();
    const f = new Date(y, m - 1 + n, Math.min(d, ultimo));
    return `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, '0')}-${String(f.getDate()).padStart(2, '0')}`;
  }
  const primeroDeMes = (iso) => `${iso.slice(0, 8)}01`;
  const ultimoDeMes = (iso) => sumarDias(sumarMeses(primeroDeMes(iso), 1), -1);
  const diasEntre = (a, b) => { const out = []; for (let f = a; f <= b; f = sumarDias(f, 1)) out.push(f); return out; };

  // Fechas que se cargan (el mes se carga en semanas completas) y fechas que cuentan del periodo
  function rangoCarga() {
    if (estado.periodo === 'semana') { const l = lunesDe(estado.fecha); return [l, sumarDias(l, 6)]; }
    if (estado.periodo === 'mes') return [lunesDe(primeroDeMes(estado.fecha)), sumarDias(lunesDe(ultimoDeMes(estado.fecha)), 6)];
    return [estado.fecha, estado.fecha];
  }
  function rangoPeriodo() {
    if (estado.periodo === 'mes') return [primeroDeMes(estado.fecha), ultimoDeMes(estado.fecha)];
    return rangoCarga();
  }
  const enPeriodo = (iso) => { const [a, b] = rangoPeriodo(); return iso >= a && iso <= b; };
  const MES_CORTO = (iso) => aFecha(iso).toLocaleDateString('es-ES', { month: 'short' }).replace('.', '');
  // la fecha, como título del calendario: qué se está viendo y, debajo, su semana y lo lejos que queda de hoy
  function pintarFecha() {
    const { semana } = semanaISO(estado.fecha); const hoy = hoyISO(); const may = (t) => t.charAt(0).toUpperCase() + t.slice(1);
    const lejos = (n, uno, varios, hoyTxt, ant, sig) => (n === 0 ? hoyTxt : n === -1 ? ant : n === 1 ? sig : n < 0 ? `hace ${-n} ${varios}` : `dentro de ${n} ${varios}`);
    const dias = (a, b) => Math.round((aFecha(b) - aFecha(a)) / 86400000); const lunes = (iso) => sumarDias(iso, -((aFecha(iso).getDay() + 6) % 7));
    let txt; let sub; let n;
    const corto = matchMedia('(max-width: 600px)').matches; const anio = (x) => (corto && x === hoy.slice(0, 4) ? null : x); const une = (l) => l.filter(Boolean).join(' · ');
    if (estado.periodo === 'dia') {
      n = dias(hoy, estado.fecha); txt = may(aFecha(estado.fecha).toLocaleDateString('es-ES', corto ? { weekday: 'short', day: 'numeric', month: 'short' } : { weekday: 'long', day: 'numeric', month: 'long' }));
      sub = une([`Semana ${semana}`, anio(estado.fecha.slice(0, 4)), lejos(n, 'día', 'días', 'hoy', 'ayer', 'mañana')]);
    } else if (estado.periodo === 'mes') {
      n = (+estado.fecha.slice(0, 4) - +hoy.slice(0, 4)) * 12 + (+estado.fecha.slice(5, 7) - +hoy.slice(5, 7));
      txt = may(aFecha(estado.fecha).toLocaleDateString('es-ES', { month: 'long', year: 'numeric' })); sub = lejos(n, 'mes', 'meses', 'Este mes', 'El mes pasado', 'El mes que viene');
    } else {
      const [a, b] = rangoCarga(); n = Math.round(dias(lunes(hoy), lunes(estado.fecha)) / 7); const mismoMes = a.slice(5, 7) === b.slice(5, 7);
      const d = (iso, conMes) => aFecha(iso).toLocaleDateString('es-ES', conMes ? { day: 'numeric', month: mismoMes ? 'long' : 'short' } : { day: 'numeric' });
      txt = `${d(a, !mismoMes)} – ${d(b, true)}`; sub = une([`${corto ? 'S' : 'Semana '}${semana}`, anio(b.slice(0, 4)), lejos(n, 'semana', 'semanas', 'esta semana', 'la semana pasada', 'la semana que viene')]);
    }
    $('#fecha-txt').textContent = txt; $('#fecha-sub').textContent = may(sub);
    // «Hoy» se enciende cuando lo que se ve no es lo de hoy
    $('#hoy').classList.toggle('fuera', n !== 0); $('#hoy').title = n === 0 ? 'Ya estás en hoy' : 'Volver a hoy';
  }

  const hhmm = (h) => `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`;
  const durTxt = (h) => `${String(h).replace('.', ',')}h`;
  // Permisos del rol: «planificar» para el cuadrante, «recursos» para las áreas de trabajo
  const puedeEditar = () => window.s360.tiene('planificar');
  const puedeAreas = () => window.s360.tiene('recursos');
  const puedeAusencias = () => window.s360.tiene('planificar') || window.s360.tiene('recursos');

  // Rango visible del día (viene del servidor: jornada + horas extra)
  const J = () => estado.datos.jornada;
  const H_INI = () => J().vistaIni ?? J().inicio;
  const H_FIN = () => J().vistaFin;
  const SPAN = () => H_FIN() - H_INI();
  const pct = (h) => `${((h - H_INI()) / SPAN()) * 100}%`;
  const finDelDia = (h) => (h < J().fin ? J().fin : J().vistaFin);

  function toast(msg, error = false) {
    const t = toast._n = $('#toast') || toast._n;   // si se fue con un diálogo cerrado, se recupera
    const dlg = document.querySelector('dialog[open]');   // con un modal abierto, el aviso va dentro
    (dlg || document.body).append(t);
    t.textContent = msg;
    t.className = `toast ver${error ? ' error' : ''}`;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => (t.className = 'toast'), 2800);
  }

  // Diálogo: «es festivo; ¿pedir autorización a Dirección?» → motivo (texto) o null si no
  function pedirFestivo(f, texto) {
    return new Promise((resolve) => {
      const ta = el('textarea', { rows: 3, placeholder: 'Por qué hay que trabajar ese día (p. ej. entrega urgente pactada con el cliente)' });
      let res = null;
      const d = el('dialog', { class: 'dlg-cadena' },
        el('h3', {}, `🎉 ${fechaCorta(f.fecha)} es festivo (${f.nombre})`),
        el('p', {}, texto || 'Para programar ese día hace falta autorización de Dirección.'),
        el('p', { class: 'ayuda' }, 'Si lo pides, el trabajo queda en el cuadrante «pendiente de autorizar» y se avisa a Dirección. Si no lo autoriza, se quita y sus horas vuelven a «Por planificar».'),
        ta,
        el('div', { class: 'dlg-capsula-pie' },
          el('button', { type: 'button', class: 'ghost', onclick: () => d.close() }, 'No programar'),
          el('button', { type: 'button', class: 'primario', onclick: () => { res = ta.value.trim(); d.close(); } }, 'Pedir autorización a Dirección')));
      document.body.append(d); d.showModal(); ta.focus();
      d.addEventListener('close', () => { d.remove(); resolve(res); });
    });
  }

  async function api(metodo, url, cuerpo) {
    const r = await fetch(url, {
      method: metodo,
      headers: cuerpo ? { 'Content-Type': 'application/json' } : {},
      body: cuerpo ? JSON.stringify(cuerpo) : undefined,
      credentials: 'same-origin',
    });
    if (r.status === 401) { location.href = '/login.html'; throw new Error('No autenticado'); }
    const data = await r.json().catch(() => ({}));
    // 🎉 festivo: no se programa sin autorización de Dirección; se pide aquí mismo con un motivo y se reintenta
    if (r.status === 409 && data.festivo && cuerpo && !('festivo_motivo' in cuerpo)) {
      const motivo = await pedirFestivo(data.festivo, data.error);
      if (motivo == null) throw new Error(`No programado: el ${fechaCorta(data.festivo.fecha)} es festivo`);
      return api(metodo, url, { ...cuerpo, festivo_motivo: motivo });
    }
    if (!r.ok) throw new Error(data.error || `Error ${r.status}`);
    // tras un cambio del cuadrante: horas extra por pedir (diálogo)
    if (metodo !== 'GET') {
      const tid = Number((/\/api\/tramos\/(\d+)/.exec(url) || [])[1]) || data.tramo?.id;
      if (Array.isArray(data.extras) && data.extras.some((x) => x.estado === 'pendiente' && !x.avisado)) estado.extrasPorPedir = { tramo_id: tid, extras: data.extras };
    }
    return data;
  }

  /* ---------- estimado frente a real ---------- */
  // previstas = estimado original (si se reestimó en el parte) × operarios; real = horas del parte
  function balance(t) {
    const prev = (t.estimado_original || t.duracion_h) * Math.max(1, t.operarios_req || 1);
    return { prev, real: +(t.real_h || 0).toFixed(2), dif: +((t.real_h || 0) - prev).toFixed(2) };
  }
  function realTxt(t) {
    const b = balance(t);
    if (t.estado === 'hecha') {
      if (!b.real) return el('span', {}, '✔ terminada (sin horas en el parte)');
      return el('span', {}, `✔ terminada con ${durTxt(b.real)} de ${durTxt(b.prev)} previstas · `,
        b.dif < -0.05 ? el('b', { class: 'ok-txt' }, `${durTxt(-b.dif)} menos (−${Math.round((-b.dif / b.prev) * 100)}%)`)
          : b.dif > 0.05 ? el('b', { class: 'exc' }, `+${durTxt(b.dif)} más (+${Math.round((b.dif / b.prev) * 100)}%)`) : el('b', {}, 'justo lo previsto'));
    }
    return el('span', {}, `llevas ${durTxt(b.real)} de ${durTxt(b.prev)} previstas`,
      b.dif > 0.05 ? el('b', { class: 'exc' }, ` · +${durTxt(b.dif)} sobre lo previsto`) : ` · ${Math.round((b.real / b.prev) * 100)}%`);
  }

  /* ---------- horas extra ---------- */
  function dialogoExtras(p) {
    const pend = p.extras.filter((x) => x.estado === 'pendiente');
    const tr = tramo(p.tramo_id); const t = tr && tarea(tr.tarea_id);
    const dlg = $('#dlg-extras');
    const total = +pend.reduce((s, x) => s + x.horas, 0).toFixed(2);
    $('#extras-tit').textContent = `Horas extra${t ? ` · ${t.codigo || ''} ${t.nombre}` : ''}`;
    $('#extras-lista').replaceChildren(...pend.map((x) => el('li', {}, `${x.nombre}: ${hhmm(x.desde)}–${hhmm(x.hasta)} · ${durTxt(x.horas)}`)),
      el('li', { class: 'total' }, `Total ${durTxt(total)} fuera de su turno`));
    const motivo = $('#extras-motivo'); motivo.value = '';
    $('#extras-pedir').onclick = async () => {
      dlg.close();
      await accion(async () => { await api('POST', `/api/tramos/${p.tramo_id}/horas-extra/pedir`, { motivo: motivo.value }); return 'Horas extra pedidas a Dirección'; });
    };
    $('#extras-recortar').onclick = async () => {
      dlg.close();
      await accion(async () => { await api('POST', `/api/tramos/${p.tramo_id}/horas-extra/recortar`, {}); return 'Recortado al fin del turno: lo que sobra queda en «Por planificar»'; });
    };
    $('#extras-luego').onclick = () => dlg.close();
    dlg.showModal(); motivo.focus();
  }

  function revisarExtras() {
    if (!estado.extrasPorPedir) return;
    // espera a que se cierre otro diálogo modal (p. ej. «¿Empujar lo siguiente?»); el detalle flotante no cuenta
    const abierto = [...document.querySelectorAll('dialog[open]')].find((d) => d.matches(':modal'));
    if (abierto) { abierto.addEventListener('close', () => setTimeout(revisarExtras, 50), { once: true }); return; }
    const p = estado.extrasPorPedir; estado.extrasPorPedir = null;
    dialogoExtras(p);
  }

  /* ---------- datos ---------- */
  async function cargar() {
    try {
      const [desde, hasta] = rangoCarga();
      const datos = await api('GET', `/api/tablero?desde=${desde}&hasta=${hasta}`);
      if (datos.desde !== rangoCarga()[0]) return;   // llegó tarde: el usuario ya cambió de periodo
      estado.datos = datos;
      pintar();
      setTimeout(revisarExtras, 0);
    } catch (e) { if (e.message !== 'No autenticado') toast(e.message, true); }
  }

  const tarea = (id) => estado.datos.tareas.find((t) => t.id === id);
  const tramo = (id) => estado.datos.tramos.find((t) => t.id === id);
  const pendientes = (t) => Math.max(0, +(t.duracion_h - t.horas_planificadas).toFixed(2));
  const conflictosDe = (tramoId) => estado.datos.conflictos.filter((c) => c.ids.includes(tramoId));
  // Ausencias (vacaciones, bajas, averías…) y festivos del rango cargado
  const AUS_TXT = { vacaciones: 'vacaciones', baja: 'baja', permiso: 'permiso', formacion: 'formación', falta: 'falta', averia: 'avería', mantenimiento: 'mantenimiento', itv: 'ITV', otro: 'no disponible' };
  const ausenciasDe = (recursoId, fecha) => (estado.datos.ausencias || []).filter((a) => a.recurso_id === recursoId && a.desde <= fecha && a.hasta >= fecha);
  // ✅ lo hecho fuera del plan (venta de mostrador, imprevisto…): sale del parte, no es un tramo
  const fueraPlanDe = (recursoId, fecha) => (estado.datos.fuera_plan || []).filter((g) => g.recurso_id === recursoId && g.fecha === fecha);
  // 👥 reuniones y citas con hora: su barra en la fila de cada uno; al pulsar, su ficha
  const reunionesDe = (recursoId, fecha) => (estado.datos.reuniones || []).filter((g) => g.recurso_id === recursoId && g.fecha === fecha);
  const abrirReunion = (g) => (g.oculta ? toast('Es una cita que no puedes ver') : window.s360Reunion.abrir({ id: g.cita_id, alCambiar: cargar }));
  const txtReunion = (g) => `${g.icono} ${g.codigo ? `${g.codigo} · ` : ''}${g.titulo}`;
  const titReunion = (g) => [`${txtReunion(g)}\n${hhmm(g.desde)}–${hhmm(g.hasta)}`, g.cita_desde != null && (g.cita_desde > g.desde || g.cita_hasta < g.hasta) ? ` (la cita, ${hhmm(g.cita_desde)}–${hhmm(g.cita_hasta)}; el resto, viaje)` : '',
    g.lugar ? `\n📍 ${g.lugar}` : '', g.corte === 'pendiente' ? '\n⏳ Corta trabajo: espera autorización' : ''].join('');
  function barraReunion(g) {
    const b = el('div', { class: `bloque op reunion${g.corte === 'pendiente' ? ' pendiente' : ''}`, tabindex: '0', role: 'button', 'data-buscar': `${g.titulo} ${g.codigo || ''}`.toLowerCase(), title: titReunion(g),
      onclick: () => abrirReunion(g), onkeydown: (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); abrirReunion(g); } } },
      el('div', { class: 'tit' }, `${g.corte === 'pendiente' ? '⏳ ' : ''}${txtReunion(g)}`),
      el('div', { class: 'sub' }, `${hhmm(g.desde)}–${hhmm(g.hasta)}${g.lugar ? ` · ${g.lugar}` : ''}`));
    b.style.left = pct(Math.max(g.desde, H_INI()));
    b.style.width = `calc(${(Math.max(0, Math.min(g.hasta, H_FIN()) - Math.max(g.desde, H_INI())) / SPAN()) * 100}% - 3px)`;
    b.style.height = `${altoOp(null)}px`;
    return b;
  }
  /* En las vistas por áreas no hay fila de cada persona. Lo que no es de un área (reuniones y mostrador) va en una fila arriba,
     una barra por reunión con quién va, y también en la fila de su sala o puesto. */
  const nombreRec = (id) => estado.datos.recursos.find((r) => r.id === id)?.nombre || '';
  function eventosAreas(fecha) {
    const m = new Map();
    for (const g of (estado.datos.reuniones || []).filter((x) => x.fecha === fecha)) {
      const k = `r${g.cita_id}`; const y = m.get(k);
      if (y) { y.ids.push(g.recurso_id); y.desde = Math.min(y.desde, g.desde); y.hasta = Math.max(y.hasta, g.hasta); } else m.set(k, { ...g, ids: [g.recurso_id], reunion: true });
    }
    for (const g of (estado.datos.fuera_plan || []).filter((x) => x.fecha === fecha && x.motivo === 'mostrador')) m.set(`f${g.id}`, { ...g, ids: [g.recurso_id] });
    return [...m.values()].sort((a, b) => a.desde - b.desde);
  }
  // en la fila de un área solo sale la reunión que se hace allí (su sala o puesto); el área de la tarea que cortó queda libre
  const eventosDeLinea = (lineaId, fecha) => eventosAreas(fecha).filter((e) => e.sala_id === lineaId).map((e) => ({ e, ids: e.ids }));
  const nombresDe = (ids) => ids.map(nombreRec).filter(Boolean).join(', ');
  function barraEvento(e, ids) {
    const b = e.reunion ? barraReunion(e) : barraFuera(e);
    b.append(el('div', { class: 'sub quien' }, nombresDe(ids)));
    b.title += `\n👤 ${nombresDe(e.ids)}`;
    b.style.height = `${altoEvento()}px`;
    return b;
  }
  const altoEvento = () => 12 + 17 * 3;
  const itemEvento = (e, ids) => ({ ini: e.desde, fin: e.hasta, alto: altoEvento(), nodo: barraEvento(e, ids) });
  const enHoras = (e) => e.hasta > H_INI() && e.desde < H_FIN();
  const chipEvento = (e, ids) => el('button', { type: 'button', class: `chip-real${e.reunion ? ' chip-reunion' : ''}${e.corte === 'pendiente' ? ' pendiente' : ''}`, onclick: () => (e.reunion ? abrirReunion(e) : dialogoFuera(e)),
    title: `${e.reunion ? titReunion(e) : txtFuera(e)}\n👤 ${nombresDe(e.ids)}` }, `${e.corte === 'pendiente' ? '⏳ ' : ''}${e.reunion ? e.icono : icoFuera(e)} ${hhmm(e.desde)}–${hhmm(e.hasta)} ${e.titulo || e.notas || e.que} · ${nombresDe(ids)}`);
  const tituloEventos = (es) => (es.every((e) => e.reunion) ? '👥 Reuniones' : es.some((e) => e.reunion) ? '👥 Reuniones y 🧾 mostrador' : '🧾 Mostrador');
  const icoFuera = (g) => (g.motivo === 'mostrador' ? '🧾' : '⚡');
  const txtFuera = (g) => `${icoFuera(g)} ${g.que}${g.notas ? ` · ${g.notas}` : ''}`;
  const ausenteTodoElDia = (recursoId, fecha) => ausenciasDe(recursoId, fecha).find((a) => a.hora_desde == null);
  const festivoDe = (fecha) => (estado.datos?.festivos || []).find((f) => f.fecha === fecha);
  const laborable = (f) => !esFinde(f) && !festivoDe(f);
  // Supervisión de partes: tramos cerrados y días cerrados no se replanifican
  const diaCerrado = (f) => (estado.datos?.dias_cerrados || []).includes(f);
  const bloqueado = (tr) => !!tr.cierre || diaCerrado(tr.fecha);
  const CIERRE_TXT = { hecho: '✓', corregido: '≠' };
  const marcaCierre = (tr) => (tr.cierre ? el('span', {
    class: `marca-cierre c-${tr.cierre}`,
    title: `${tr.cierre === 'hecho' ? 'Hecho como estaba' : 'Hecho con cambios'} (supervisión de partes) · ${durTxt(+tr.real_h.toFixed(2))} reales`,
  }, CIERRE_TXT[tr.cierre]) : null);
  // por qué no se puede mover un tramo (null si se puede)
  const motivoBloqueo = (tr) => (tr.cierre
    ? `Esta tarea ya está cerrada en la supervisión de partes del ${ddmm(tr.fecha)}: por eso no se mueve. Si al final no se hizo, ábrela y pulsa «↩ No se hizo: pasarlo a otro día».`
    : diaCerrado(tr.fecha) ? `El parte del ${ddmm(tr.fecha)} está cerrado: ese día ya no se replanifica. Reabre el parte en la supervisión para cambiarlo.` : null);
  // al intentar arrastrar algo cerrado: se explica en vez de no hacer nada
  const avisarBloqueo = (ev, tr) => { const m = motivoBloqueo(tr); if (!m) return false; ev.preventDefault(); toast(m, true); return true; };
  const ausTexto = (a) => (a.hora_desde != null ? `${AUS_TXT[a.tipo]} ${hhmm(a.hora_desde)}–${hhmm(a.hora_hasta)}` : AUS_TXT[a.tipo]);

  function pintar() {
    pintarFecha();
    $('#fecha-input').value = estado.fecha;
    const paso = { dia: 'Día', semana: 'Semana', mes: 'Mes' }[estado.periodo];
    $('#dia-ant').title = `${paso} anterior`; $('#dia-ant').setAttribute('aria-label', `${paso} anterior`);
    $('#dia-sig').title = `${paso === 'Semana' ? 'Semana siguiente' : `${paso} siguiente`}`;
    $('#dia-sig').setAttribute('aria-label', $('#dia-sig').title);
    const url = new URL(location.href);
    url.searchParams.set('fecha', estado.fecha);
    url.searchParams.set('periodo', estado.periodo);
    url.searchParams.delete('ot');
    if (!SOLO) url.searchParams.delete('tarea');
    history.replaceState(null, '', url);
    // si lo seleccionado ya no existe (otro usuario lo quitó), se deselecciona
    if (estado.sel?.tipo === 'tramo' && !tramo(estado.sel.id)) estado.sel = null;
    if (estado.sel?.tipo === 'tarea' && !tarea(estado.sel.id)) estado.sel = null;
    pintarRecursos();
    pintarCalendario();
    pintarOrdenes();
    pintarConflictos();
    pintarDetalle();
    aplicarFiltro();
    destacarOT();
  }

  /* ---------- OT señalada al venir de «Ver en cuadrante» (Proyectos): recuadro que se apaga en 5 s ---------- */
  const DESTACAR_MS = 5000;
  const destacando = () => estado.destacarOT && Date.now() - estado.destacarDesde < DESTACAR_MS;
  function destacarOT() {
    if (!estado.destacarOT) return;
    const pasado = Date.now() - estado.destacarDesde;
    if (pasado >= DESTACAR_MS) { estado.destacarOT = null; return; }
    const nodos = [...document.querySelectorAll(`[data-ot="${estado.destacarOT}"]`)];
    for (const n of nodos) {
      n.classList.add('destello');
      n.style.animationDelay = `-${pasado}ms`; // si se repinta, sigue donde iba
    }
    if (!estado.destacarVisto && nodos.length) {
      estado.destacarVisto = true;
      // primero lo planificado en el calendario; si no hay, la OT en «Por planificar»
      const enCal = nodos.find((n) => !n.classList.contains('ot-b'));
      const ot = nodos.find((n) => n.classList.contains('ot-b'));
      ot?.scrollIntoView({ block: 'center' });
      enCal?.scrollIntoView({ block: 'center', inline: 'center' });
    }
  }

  /* ---------- recursos (izquierda) ---------- */
  // Grupos plegados de los paneles laterales (se recuerda por navegador)
  const plegados = new Set((() => { try { return JSON.parse(leerPref('plegados', '[]')); } catch { return []; } })());

  function pintarRecursos() {
    const uso = new Map();   // horas asignadas en el periodo por recurso
    for (const tr of estado.datos.tramos) {
      if (!enPeriodo(tr.fecha)) continue;
      for (const r of tr.asignados) uso.set(r.id, (uso.get(r.id) || 0) + (r.hasta - r.desde));
    }
    // capacidad: jornada × días laborables del periodo (en la vista día, la jornada)
    const diasLab = estado.periodo === 'dia' ? [estado.fecha] : diasEntre(...rangoPeriodo()).filter(laborable);
    const cap = J().horas * Math.max(1, diasLab.length);
    // ausencias: en la vista día, si falta todo el día; en semana/mes, los días que falta
    const ausHoy = (r) => (estado.periodo === 'dia' ? ausenteTodoElDia(r.id, estado.fecha) : null);
    const diasFuera = (r) => diasLab.filter((f) => ausenteTodoElDia(r.id, f)).length;
    const capDe = (r) => (estado.periodo === 'dia' ? cap : Math.max(0, cap - diasFuera(r) * J().horas));
    const libre = (r) => !uso.get(r.id) && !ausHoy(r);
    const cuando = { dia: 'hoy', semana: 'esta semana', mes: 'este mes' }[estado.periodo];
    // Con una tarea o un tramo seleccionado, se marcan los recursos que cumplen sus requisitos
    const tSel = estado.sel ? (estado.sel.tipo === 'tarea' ? tarea(estado.sel.id) : tarea(tramo(estado.sel.id)?.tarea_id)) : null;
    const cumple = (r) => !!tSel && (tSel.requisitos.some((q) => q.id === r.id)
      || (tSel.requisitos_tipo || []).some((q) => (r.tipos || []).includes(q.id))
      || (tSel.capacidades || []).some((q) => (r.capacidades || []).includes(q.id)));

    // Acordeones: clase (Operarios / Maquinaria / Subcontratas) › categoría (oficio, tipo de máquina…)
    const soloLibres = leerPref('rec_libres', '0') === '1';
    $('#rec-libres').checked = soloLibres;
    const CLASES = [['operario', 'Operarios', 'Sin categoría'], ['maquina', 'Maquinaria propia', 'Sin tipo'], ['subcontrata', 'Subcontratas / alquiler', 'Sin tipo']];
    const fila = (r) => {
      const h = +(uso.get(r.id) || 0).toFixed(2);
      const fuera = ausHoy(r);
      const parcial = estado.periodo === 'dia' && !fuera ? ausenciasDe(r.id, estado.fecha)[0] : null;
      const nFuera = estado.periodo === 'dia' ? 0 : diasFuera(r);
      const capR = capDe(r);
      const aus = fuera || parcial;
      const ausTit = aus ? `\n⛔ Está ${aus.texto}${aus.notas ? ` · ${aus.notas}` : ''}`
        : nFuera ? `\n⛔ Fuera ${nFuera} día${nFuera > 1 ? 's' : ''} ${cuando}` : '';
      return el('li', {
        class: `rec ${r.tipo}${h ? ' ocupado' : ''}${h > capR ? ' sobrecarga' : ''}${cumple(r) ? ' cumple' : ''}${fuera ? ' ausente' : ''}${parcial || nFuera ? ' ausente-parcial' : ''}`,
        style: `--uso:${capR ? Math.min(100, (h / capR) * 100) : 0}%`,
        draggable: puedeEditar() && !fuera ? 'true' : 'false',
        'data-buscar': `${r.nombre} ${r.tipos_txt || ''} ${r.empresa || ''}`.toLowerCase(),
        title: `${r.nombre}${cumple(r) ? '\n✓ Cumple lo que pide la tarea seleccionada' : ''}${r.vinculo === 'subcontratado' ? `\nSubcontratado${r.empresa ? ' (' + r.empresa + ')' : ''}` : ''}${r.tipos_txt ? '\n' + r.tipos_txt : ''}${r.capacidades_txt ? '\nSabe: ' + r.capacidades_txt : ''}\n${h ? `${durTxt(h)} asignadas ${cuando} de ${durTxt(capR)}` : fuera ? 'No disponible' : `Libre ${cuando}`}${ausTit}${puedeAusencias() ? `\nClic: apuntar ${r.tipo === 'operario' ? 'falta o ausencia' : 'avería o no disponible'}` : ''}`,
        ondragstart: (ev) => {
          estado.arrastre = { tipo: 'recurso', id: r.id };
          ev.dataTransfer.setData(MIME_REC, String(r.id));
          ev.dataTransfer.effectAllowed = 'copy';
        },
        ondragend: finArrastre,
        tabindex: puedeAusencias() ? '0' : null,
        onclick: () => puedeAusencias() && abrirAusencia(r),
        onkeydown: (ev) => { if (ev.key === 'Enter' && puedeAusencias()) { ev.preventDefault(); abrirAusencia(r); } },
      },
      el('span', { class: 'rec-nom' }, r.nombre),
      r.vinculo === 'subcontratado' ? el('span', { class: 'sub-tag', 'aria-label': 'subcontratado' }, 'sub') : null,
      el('span', { class: 'uso' }, fuera ? AUS_TXT[fuera.tipo] : h ? `${durTxt(h)}/${durTxt(capR)}` : parcial ? ausTexto(parcial) : nFuera ? `${nFuera}d fuera` : 'libre'));
    };

    $('#rec-plegar').textContent = CLASES.every(([c]) => plegados.has(`rc:${c}`)) ? 'Desplegar todo' : 'Plegar todo';
    $('#rec-grupos').replaceChildren(...CLASES.map(([clase, titulo, sinCat]) => {
      const todos = estado.datos.recursos.filter((r) => r.tipo === clase && r.activo !== false);
      const lista = soloLibres ? todos.filter((r) => libre(r) || (cumple(r) && !ausHoy(r))) : todos;
      const libres = todos.filter(libre).length;
      const nCumple = todos.filter(cumple).length;
      const claveC = `rc:${clase}`;
      const abierta = !plegados.has(claveC) || nCumple > 0;
      // categoría = su primer oficio / tipo (en subcontratas, si no tiene tipo, Subcontrata o Alquiler)
      const cats = new Map();
      for (const r of lista) {
        const cat = (r.tipos_txt || '').split(', ')[0] || (clase === 'subcontrata' && r.categoria) || sinCat;
        if (!cats.has(cat)) cats.set(cat, []);
        cats.get(cat).push(r);
      }
      const orden = [...cats].sort(([a], [b]) => (a === sinCat) - (b === sinCat) || a.localeCompare(b, 'es'));
      const variasCats = orden.length > 1;
      return el('section', { class: `rec-clase ${clase}${abierta ? '' : ' plegada'}` },
        el('button', { type: 'button', class: 'rec-clase-cab', 'aria-expanded': abierta ? 'true' : 'false', onclick: () => plegarRec(claveC) },
          el('span', { class: 'flecha', 'aria-hidden': 'true' }, abierta ? '▾' : '▸'),
          el('span', { class: `t-${clase}` }, titulo),
          nCumple ? el('span', { class: 'rc-cumple', title: 'Cumplen lo que pide la tarea seleccionada' }, `✓ ${nCumple}`) : null,
          el('span', { class: 'rc-cuenta', title: `${libres} libres ${cuando} de ${todos.length}` }, `${libres}/${todos.length} libres`)),
        abierta ? el('div', { class: 'rec-clase-cuerpo' },
          !lista.length ? el('p', { class: 'ayuda' }, soloLibres ? 'Nadie libre.' : 'Ninguno dado de alta.') : null,
          orden.map(([cat, rs]) => {
            const claveK = `rk:${clase}:${cat}`;
            const algunoCumple = rs.some(cumple);
            const catAbierta = !variasCats || !plegados.has(claveK) || algunoCumple;
            rs.sort((a, b) => (!!ausHoy(a) - !!ausHoy(b)) || (cumple(b) - cumple(a)) || ((uso.get(a.id) || 0) - (uso.get(b.id) || 0)) || a.nombre.localeCompare(b.nombre, 'es'));
            return el('div', { class: `rec-cat${catAbierta ? '' : ' plegada'}` },
              variasCats ? el('button', { type: 'button', class: 'rec-cat-cab', 'aria-expanded': catAbierta ? 'true' : 'false', onclick: () => plegarRec(claveK) },
                el('span', { class: 'flecha', 'aria-hidden': 'true' }, catAbierta ? '▾' : '▸'),
                el('span', { class: 'rk-nom' }, cat),
                el('span', { class: 'rk-cuenta' }, `${rs.filter(libre).length}/${rs.length}`)) : null,
              catAbierta ? el('ul', { class: 'lista-rec' }, rs.map(fila)) : null);
          })) : null);
    }));
  }

  function plegarRec(clave) {
    if (plegados.has(clave)) plegados.delete(clave); else plegados.add(clave);
    guardarPref('plegados', JSON.stringify([...plegados].slice(-300)));
    pintarRecursos();
    aplicarFiltro();
  }

  // Las obras van al final del calendario, con el código de su proyecto; la primera lleva el rótulo «Obras»
  const claseObra = (l) => {
    if (l.es_externo) return ' fila-externa';
    if (!l.es_obra) return '';
    const primera = estado.datos.lineas.find((x) => x.es_obra) === l;
    return ` fila-obra${primera ? ' primera-obra' : ''}`;
  };
  const etiquetaArea = (l) => el('span', { class: `tipo-area tipo-${l.tipo}` },
    l.es_externo ? 'Taller externo · no ocupa a nadie de aquí' : l.es_obra ? (l.proyecto_codigo ? `Obra · ${l.proyecto_codigo}` : 'Obra sin proyecto') : l.tipo_nombre || TIPO_TXT[l.tipo] || l.tipo,
    l.obra_cerrada && l.proyecto_codigo ? ' · proyecto cerrado' : !l.activo ? ' · inactiva' : '');

  /* 🔎 Filtro de filas (vista Áreas, día y semana): por texto y «solo obras con trabajo» */
  const sinTildes = (x) => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const soloObras = () => leerPref('solo_obras', '0') === '1';
  let filtroFilas = '';
  const proyectoEnMano = () => {
    const a = estado.arrastre; const s = estado.sel;
    const t = a?.tipo === 'tarea' ? tarea(a.id) : a?.tipo === 'tramo' ? tarea(tramo(a.id)?.tarea_id) : s?.tipo === 'tarea' ? tarea(s.id) : s?.tipo === 'tramo' ? tarea(tramo(s.id)?.tarea_id) : null;
    return t?.proyecto_id || null;
  };
  function filtroDeFilas() {
    const q = sinTildes(filtroFilas).split(/\s+/).filter(Boolean); const solo = soloObras();
    const con = new Set(estado.datos.tramos.map((tr) => tr.linea_id)); const mano = solo ? proyectoEnMano() : null;
    return (l) => {
      if (q.length) { const x = sinTildes(`${l.nombre} ${l.proyecto_codigo || ''} ${l.proyectos_txt || l.proyecto_nombre || ''} ${l.ubicacion || ''} ${l.departamento || ''}`); return q.every((w) => x.includes(w)); }
      return !solo || !l.es_obra || con.has(l.id) || l.id === estado.verObra || (mano && (l.proyecto_ids || []).includes(mano));
    };
  }
  function pintarFiltro() {
    const ver = estado.vista === 'areas' && estado.periodo !== 'mes';
    $('#cal-filtro').hidden = !ver; if (!ver) return;
    const pasa = filtroDeFilas(); const n = estado.datos.lineas.filter(pasa).length; const tot = estado.datos.lineas.length;
    $('#filtro-obras').checked = soloObras(); $('#filtro-obras').disabled = !!filtroFilas.trim();
    if (document.activeElement !== $('#filtro-areas')) $('#filtro-areas').value = filtroFilas;
    $('#filtro-info').textContent = n === tot ? '' : `${n} de ${tot} filas`;
  }
  // 📍 De un proyecto de «Por planificar» a la fila de su obra
  function irAObra(proyectoId) {
    const l = estado.datos.lineas.find((x) => x.es_obra && (x.proyecto_ids || []).includes(proyectoId));
    if (!l) { toast('Este proyecto no tiene obra asignada: pónsela en su ficha (Proyectos) y saldrá su fila', true); return; }
    filtroFilas = ''; $('#filtro-areas').value = ''; estado.verObra = l.id; plegados.delete('ga:obras');
    if (estado.vista !== 'areas') { estado.vista = 'areas'; guardarPref('vista', 'areas'); }
    const mostrar = () => {
      const f = document.querySelector(`#cal-body [data-fila-linea="${l.id}"]`); if (!f) return;
      f.scrollIntoView({ block: 'center', behavior: 'smooth' }); f.classList.add('fila-aqui'); setTimeout(() => f.classList.remove('fila-aqui'), 3500);
    };
    if (estado.periodo === 'mes') { estado.periodo = 'semana'; guardarPref('periodo', 'semana'); cargar().then(mostrar); } else { pintar(); mostrar(); }
  }

  // Filas del calendario agrupadas por departamento (y las obras al final), en bloques plegables
  function conGrupos(pintarFila0) {
    const pintarFila = (l) => { const n = pintarFila0(l); n.dataset.filaLinea = l.id; return n; };
    const pasa = filtroDeFilas(); const buscando = !!filtroFilas.trim();
    const grupos = [];
    for (const l of estado.datos.lineas) {
      const key = l.es_externo ? 'externos' : l.es_obra ? 'obras' : l.departamento_id ? `d${l.departamento_id}` : 'otras';
      if (!grupos.length || grupos[grupos.length - 1].key !== key) {
        grupos.push({ key, nombre: l.es_externo ? 'Talleres externos' : l.es_obra ? 'Obras' : l.departamento || 'Otras áreas', lineas: [] });
      }
      grupos[grupos.length - 1].lineas.push(l);
    }
    if (buscando && !estado.datos.lineas.some(pasa)) return [el('p', { class: 'cal-vacio' }, `Ninguna fila coincide con «${filtroFilas.trim()}». Si es un proyecto, mira que tenga obra asignada.`)];
    if (grupos.length < 2) return estado.datos.lineas.filter(pasa).map(pintarFila);
    const out = [];
    // los departamentos se reordenan arrastrando su cabecera (Obras y «Otras» quedan al final)
    const movibles = grupos.filter((g) => g.key.startsWith('d'));
    const puedeMover = puedeAreas() && movibles.length > 1;
    const guardarOrden = (keys) => accion(async () => {
      await api('PUT', '/api/departamentos/orden', { ids: keys.map((k) => Number(k.slice(1))) });
      return 'Orden de departamentos guardado';
    });
    const mover = (key, paso) => {
      const keys = movibles.map((g) => g.key);
      const i = keys.indexOf(key), j = i + paso;
      if (i < 0 || j < 0 || j >= keys.length) return;
      [keys[i], keys[j]] = [keys[j], keys[i]];
      grupoFoco = key;
      guardarOrden(keys);
    };
    for (const g of grupos) {
      const clave = `ga:${g.key}`;
      const ver = g.lineas.filter(pasa);
      if (buscando && !ver.length) continue;
      const abierto = buscando || !plegados.has(clave);
      const ids = new Set(g.lineas.map((l) => l.id));
      const trs = estado.datos.tramos.filter((tr) => ids.has(tr.linea_id));
      const h = trs.reduce((s, tr) => s + tr.duracion_h, 0);
      const trIds = new Set(trs.map((tr) => tr.id));
      const avisos = estado.datos.conflictos.filter((c) => c.ids.some((id) => trIds.has(id)));
      const movible = puedeMover && g.key.startsWith('d');
      // div con role=button (un <button> no se puede arrastrar en todos los navegadores)
      const plegar = () => {
        if (plegados.has(clave)) plegados.delete(clave); else plegados.add(clave);
        guardarPref('plegados', JSON.stringify([...plegados].slice(-300)));
        grupoFoco = g.key;
        pintarCalendario();
      };
      const cab = el('div', {
        role: 'button', tabindex: '0', class: `grupo-areas${abierto ? '' : ' plegado'}${g.key === 'obras' ? ' obras' : ''}${movible ? ' movible' : ''}`,
        'aria-expanded': abierto ? 'true' : 'false',
        'data-grupo': g.key,
        draggable: movible ? 'true' : null,
        title: movible ? 'Clic: plegar / desplegar · Arrastra para cambiar el orden (o Alt + ↑ / ↓)' : null,
        onclick: plegar,
        onkeydown: (ev) => {
          if ((ev.key === 'Enter' || ev.key === ' ') && !ev.altKey) { ev.preventDefault(); plegar(); return; }
          if (!movible || !ev.altKey || (ev.key !== 'ArrowUp' && ev.key !== 'ArrowDown')) return;
          ev.preventDefault();
          mover(g.key, ev.key === 'ArrowUp' ? -1 : 1);
        },
        ondragstart: movible ? (ev) => {
          grupoArrastrado = g.key;
          ev.dataTransfer.effectAllowed = 'move';
          ev.dataTransfer.setData('application/x-s360-grupo', g.key);
          requestAnimationFrame(() => cab.classList.add('arrastrando'));
        } : null,
        ondragend: movible ? () => {
          grupoArrastrado = null;
          document.querySelectorAll('.grupo-areas.soltar-antes, .grupo-areas.soltar-despues, .grupo-areas.arrastrando')
            .forEach((x) => x.classList.remove('soltar-antes', 'soltar-despues', 'arrastrando'));
        } : null,
        ondragover: movible ? (ev) => {
          if (!grupoArrastrado || grupoArrastrado === g.key) return;
          ev.preventDefault();
          ev.dataTransfer.dropEffect = 'move';
          const r = cab.getBoundingClientRect();
          const antes = ev.clientY < r.top + r.height / 2;
          cab.classList.toggle('soltar-antes', antes);
          cab.classList.toggle('soltar-despues', !antes);
        } : null,
        ondragleave: movible ? () => cab.classList.remove('soltar-antes', 'soltar-despues') : null,
        ondrop: movible ? (ev) => {
          if (!grupoArrastrado || grupoArrastrado === g.key) return;
          ev.preventDefault();
          const antes = cab.classList.contains('soltar-antes');
          const keys = movibles.map((x) => x.key).filter((k) => k !== grupoArrastrado);
          keys.splice(keys.indexOf(g.key) + (antes ? 0 : 1), 0, grupoArrastrado);
          grupoArrastrado = null;
          guardarOrden(keys);
        } : null,
      },
        movible ? el('span', { class: 'asa-grupo', 'aria-hidden': 'true' }, '⠿') : null,
        el('span', { class: 'flecha', 'aria-hidden': 'true' }, abierto ? '▾' : '▸'),
        el('span', { class: 'ga-nom' }, g.nombre),
        el('span', { class: 'ga-info' }, `${ver.length < g.lineas.length ? `${ver.length} de ` : ''}${g.lineas.length} ${g.key === 'obras' ? 'obra' : 'área'}${g.lineas.length > 1 ? 's' : ''}${trs.length ? ` · ${durTxt(+h.toFixed(2))} planificadas` : ''}`),
        avisos.length ? el('span', { class: `ga-conf${avisos.every((c) => c.leve) ? ' leve' : ''}`, title: `${avisos.length} aviso(s) en este grupo` }, `⚠ ${avisos.length}`) : null,
        g.key === 'obras' ? el('span', { class: 'ga-nota' }, 'salen solas al cerrar el proyecto') : null);
      out.push(cab);
      if (abierto) out.push(...ver.map(pintarFila));
    }
    // tras mover con el teclado, el foco sigue en la misma cabecera
    if (grupoFoco) {
      const k = grupoFoco;
      grupoFoco = null;
      requestAnimationFrame(() => document.querySelector(`.grupo-areas[data-grupo="${k}"]`)?.focus());
    }
    return out;
  }
  let grupoArrastrado = null, grupoFoco = null;
  const tituloArea = (l) => [l.descripcion, l.exclusiva ? 'Un trabajo a la vez (avisa si coinciden dos)' : null,
    l.proyecto_nombre, l.ubicacion].filter(Boolean).join(' · ');

  /* ---------- calendario (centro) ---------- */
  // Dos vistas del mismo día: «Áreas» (filas = áreas, bloques = tramos con una barra por
  // operario) y «Operarios» (filas = operarios, barras = su franja en cada tramo).
  const FILA_TIT = 20, FILA_TXT = 16, FILA_OP = 15, PAD_B = 6;

  function cabeceraHoras() {
    const horas = el('div', { class: 'horas' });
    // con muchos turnos el día es largo: si no caben, una hora sí y otra no
    const paso = (H_FIN() - H_INI()) > 12 ? 2 : 1;
    for (let h = H_INI(); h <= H_FIN(); h++) {
      if ((h - H_INI()) % paso && h !== H_FIN()) continue;
      if (paso > 1 && h === H_FIN() - 1) continue;
      const s = el('span', { class: h > J().fin ? 'extra' : '' }, hhmm(h));
      s.style.left = pct(h);
      if (h === H_INI()) s.style.transform = 'none';
      if (h === H_FIN()) s.style.transform = 'translateX(-100%)';
      horas.append(s);
    }
    $('#cal-head').replaceChildren(el('div'), horas);
  }

  function pistaVacia(attrs) {
    const pista = el('div', { class: 'pista', ...attrs });
    if (J().fin < H_FIN()) {
      const z = el('div', { class: 'fuera-jornada', title: 'Fuera de jornada' });
      z.style.left = pct(J().fin);
      z.style.right = '0';
      pista.append(z);
    }
    for (let h = H_INI(); h <= H_FIN(); h++) {
      const r = el('div', { class: `reja${h === J().fin ? ' fin' : ''}` });
      r.style.left = pct(h);
      pista.append(r);
    }
    return pista;
  }

  // Coloca elementos [{ini, fin, alto, nodo}] en carriles para que no se tapen; devuelve el alto total
  function apilar(items, pista, altoMin) {
    items.sort((a, b) => a.ini - b.ini);
    const carriles = [];   // { fin, alto }
    for (const it of items) {
      let c = carriles.findIndex((x) => x.fin <= it.ini);
      if (c === -1) { c = carriles.length; carriles.push({ fin: 0, alto: 0 }); }
      carriles[c].fin = it.fin;
      carriles[c].alto = Math.max(carriles[c].alto, it.alto);
      it.carril = c;
    }
    const tops = [];
    let y = GAP;
    for (const c of carriles) { tops.push(y); y += c.alto + GAP; }
    for (const it of items) { it.nodo.style.top = `${tops[it.carril]}px`; pista.append(it.nodo); }
    return Math.max(y, altoMin);
  }

  // Una fila con trabajo deja siempre una franja libre debajo: si no, con algo de jornada completa no queda dónde dibujar otro
  const FRANJA_H = 30;
  function franjaLibre(pista, items) {
    if (!items.length || !puedeEditar() || diaCerrado(estado.fecha)) return 0;
    pista.append(el('div', { class: 'franja-libre', title: 'Pincha a la hora que quieras, o arrastra de una hora a otra' }, '＋ Otra tarea aquí'));
    return FRANJA_H;
  }

  // Calendario central y, en la vista día, el aviso de festivo encima
  function pintarCalendario() {
    pintarFiltro();
    pintarCalendarioSolo();
    const fest = estado.periodo === 'dia' && festivoDe(estado.fecha);
    if (fest) $('#cal-body').prepend(el('p', { class: 'festivo-aviso' }, `Festivo: ${fest.nombre}. Lo que se planifique hoy sale como aviso.`));
    if (estado.periodo === 'dia' && estado.fecha < hoyISO() && estado.datos.tramos.length) {
      const cerrado = diaCerrado(estado.fecha);
      $('#cal-body').prepend(el('p', { class: `parte-aviso${cerrado ? ' cerrado' : ''}` },
        cerrado ? 'Parte cerrado: este día ya no se replanifica. ' : 'El parte de este día está sin cerrar. ',
        el('a', { href: `/parte.html?fecha=${estado.fecha}` }, cerrado ? 'Ver la supervisión' : 'Supervisar los partes →')));
    }
  }

  function pintarCalendarioSolo() {
    const marcar = (sel, attr, valor) => document.querySelectorAll(`${sel} button`).forEach((b) => {
      const activo = b.dataset[attr] === valor;
      b.classList.toggle('activo', activo);
      b.setAttribute('aria-pressed', activo ? 'true' : 'false');
    });
    marcar('#vista-sel', 'vista', estado.vista);
    marcar('#periodo-sel', 'periodo', estado.periodo);
    $('#vista-sel').hidden = estado.periodo === 'mes';
    $('#agrupar-sel').hidden = estado.periodo !== 'mes';
    $('#plegar-sel').hidden = !(estado.periodo === 'semana' && estado.vista === 'operarios');
    marcar('#agrupar-sel', 'agrupar', agruparMes());
    $('#cal-titulo').textContent = `Calendario central · vista ${{ dia: 'día', semana: 'semana', mes: 'mes' }[estado.periodo]}`;
    $('#cal').className = `cal cal-${estado.periodo}`;
    if (estado.periodo === 'semana') return pintarSemana();
    if (estado.periodo === 'mes') return pintarMes();

    cabeceraHoras();
    if (estado.vista === 'operarios') return pintarVistaOperarios();

    const filas = conGrupos((linea) => {
      const pista = pistaVacia({ 'data-linea': linea.id });
      const items = estado.datos.tramos.filter((tr) => tr.linea_id === linea.id).map((tr) => {
        const nodo = bloque(tr);
        return { ini: tr.hora_inicio, fin: tr.hora_inicio + tr.duracion_h, alto: altoBloque(tr), nodo };
      });
      for (const x of eventosDeLinea(linea.id, estado.fecha)) if (enHoras(x.e)) items.push(itemEvento(x.e, x.ids));
      const alto = apilar(items, pista, BLOQUE_H + 2 * GAP) + (linea.activo && !linea.obra_cerrada ? franjaLibre(pista, items) : 0);
      const fila = el('div', { class: `fila${linea.activo && !linea.obra_cerrada ? '' : ' inactiva'}${claseObra(linea)}` },
        el('div', { class: 'fila-nombre', title: tituloArea(linea) },
          linea.nombre,
          etiquetaArea(linea),
          linea.ubicacion ? el('span', { class: 'ubic' }, linea.ubicacion) : null),
        pista);
      fila.style.minHeight = `${alto}px`;
      prepararDropPista(pista, { lineaId: linea.id });
      prepararDibujo(pista, { linea });
      return fila;
    });

    if (!estado.datos.lineas.length) {
      $('#cal-body').replaceChildren(el('p', { class: 'cal-vacio' },
        'No hay áreas de trabajo activas. Crea una con el botón «Áreas de trabajo».'));
      return;
    }
    const sinArea = estado.datos.tramos.filter((tr) => !estado.datos.lineas.some((l) => l.id === tr.linea_id));
    const aviso = sinArea.length ? [el('p', { class: 'ayuda' },
      `${sinArea.length} tramo(s) de hoy no tienen área: míralos en la vista «Operarios» o muévelos a un área.`)] : [];
    const evs = filtroFilas.trim() ? [] : eventosAreas(estado.fecha).filter(enHoras);
    let arriba = null;
    if (evs.length) {
      const pista = pistaVacia({}); const alto = apilar(evs.map((e) => itemEvento(e, e.ids)), pista, altoEvento() + 2 * GAP);
      arriba = el('div', { class: 'fila fila-eventos' }, el('div', { class: 'fila-nombre' }, tituloEventos(evs), el('span', { class: 'ubic' }, 'de cualquier área')), pista);
      arriba.style.minHeight = `${alto}px`;
    }
    $('#cal-body').replaceChildren(...(arriba ? [arriba] : []), ...filas, ...aviso);
  }

  const operariosDe = (tr) => tr.asignados.filter((r) => r.tipo === 'operario');
  const otrosRecursos = (tr) => tr.asignados.filter((r) => r.tipo !== 'operario');
  const altoBloque = (tr) => Math.max(BLOQUE_H,
    PAD_B * 2 + FILA_TIT + FILA_TXT * (1 + nLineas(tarea(tr.tarea_id))) + 4 + Math.max(1, operariosDe(tr).length) * FILA_OP + (otrosRecursos(tr).length ? FILA_OP : 0));

  /* ---------- material y herramientas de la tarea ---------- */
  const MAT_TXT = { disponible: 'en almacén', pedido: 'pedido', por_pedir: 'falta (sin pedir)', sin_revisar: 'sin revisar por logística' };
  const cantM = (n, u) => `${String(Math.round(n * 1000) / 1000).replace('.', ',')}${u ? ` ${u}` : ''}`;
  const matLinea = (m) => `${cantM(m.cantidad, m.unidad)} ${m.descripcion} — ${m.estado === 'pedido' && m.fecha_prevista ? `pedido${m.proveedor ? ` a ${m.proveedor}` : ''}, llega el ${ddmm(m.fecha_prevista)}` : MAT_TXT[m.estado]}${m.recibido_por?.length ? ` · ✔ recibido (${m.recibido_por.join(', ')})` : ''}${(m.incidencias || []).map((i) => ` · ⚠ INCIDENCIA: ${i.texto}`).join('')}`;
  function textoLlevar(L) {
    return [L.materiales.length ? `Material:\n· ${L.materiales.map(matLinea).join('\n· ')}` : null,
      L.herramientas.length ? `Herramientas:\n· ${L.herramientas.map((h) => `${h.cantidad > 1 ? `${cantM(h.cantidad)}× ` : ''}${h.descripcion}${h.preparado_por?.length ? ` · ✔ (${h.preparado_por.join(', ')})` : ''}`).join('\n· ')}` : null].filter(Boolean).join('\n');
  }
  // desglose de tiempos que vino del compositor (concepto · medición · horas-persona)
  function desgloseTabla(t) {
    const hp = t.desglose.reduce((s, d) => s + d.horas_persona, 0);
    const n = (v) => String(Math.round(v * 100) / 100).replace('.', ',');
    return el('table', { class: 'tabla-desglose' },
      el('tbody', {}, t.desglose.map((d) => el('tr', {},
        el('td', {}, d.concepto),
        el('td', { class: 'ayuda' }, d.cantidad ? `${n(d.cantidad)} ${d.unidad || ''}${d.rendimiento ? ` × ${n(d.rendimiento)} h` : ''}` : ''),
        el('td', { class: 'num' }, `${n(d.horas_persona)} h`)))),
      el('tfoot', {}, el('tr', {}, el('td', {}, 'Total'), el('td', { class: 'ayuda' }, `${n(t.duracion_h)} h × ${Math.max(t.operarios_req, 1)} op`), el('td', { class: 'num' }, `${n(hp)} h`))));
  }

  // icono 🧰 con el estado del material; «fecha» = día del tramo (si llega después, en rojo)
  // abreviar sin perder claridad: cliente sin la forma jurídica; obra = la localidad (o la primera parte)
  const capital = (x) => (x === x.toUpperCase() ? x.toLowerCase().replace(/(^|[\s'(-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()) : x);
  function clienteCorto(c) {
    if (!c) return '';
    const s = c.replace(/[,.\s]+(s\.?\s?l\.?\s?u?\.?|s\.?\s?a\.?\s?u?\.?|s\.?\s?c\.?\s?p\.?|c\.?\s?b\.?|sociedad limitada.*|slu|sl|sa)\s*$/i, '').trim();
    return capital(s);
  }
  function obraCorta(o) {
    if (!o) return '';
    const partes = o.split(/,|\(/).map((x) => x.trim()).filter(Boolean);
    const cp = partes.find((x) => /^\d{5}\s+\S/.test(x));
    if (cp) return cp.replace(/^\d{5}\s+/, '');
    return partes[0].length > 30 ? `${partes[0].slice(0, 28)}…` : partes[0];
  }
  const recorta = (x, max) => (!x || x.length <= max ? x || '' : `${x.slice(0, max).replace(/\s+\S*$/, '')}…`);
  // código de la tarea (61.03.2) como etiqueta del color de su OT
  const codTarea = (t) => (t.codigo ? el('span', { class: 'cod-chip' }, t.codigo) : el('span', { class: 'cod-chip' }, t.orden_codigo));
  /* 👁 Qué se ve en cada cápsula del calendario: lo elige cada usuario (se guarda en este navegador). El nombre de la
     tarea se ve siempre; el resto, en este orden, si está marcado. */
  const CAMPOS_CAPSULA = [
    ['codigo', 'Código de la tarea', 'La etiqueta de color: 61.03.2'],
    ['proyecto', 'Proyecto', 'Código y nombre del proyecto'],
    ['partida', 'Partida', 'Código y nombre de la partida'],
    ['ot', 'OT', 'Código y título de la orden de trabajo'],
    ['obra', 'Obra', 'La localidad de la obra'],
    ['cliente', 'Cliente', 'Sin la forma jurídica'],
  ];
  // alto de la tarea en la vista por operarios: título, una línea por elemento del contexto y el horario, con su margen
  const altoOp = (t) => 12 + 17 * (2 + nLineas(t));
  const CAPSULA_DEF = ['codigo', 'proyecto', 'partida', 'ot', 'obra', 'cliente'];
  function capsula() {
    try { const v = JSON.parse(leerPref('capsula', 'null')); if (Array.isArray(v)) return new Set(v); } catch { /* por defecto */ }
    return new Set(CAPSULA_DEF);
  }
  // alias del proyecto (nombre corto) en lugar del nombre completo: en el calendario y en «Por planificar»
  const verAlias = () => leerPref('capsula_alias', '1') !== '0';
  const nombreProy = (t) => (verAlias() && t.proyecto_alias) || t.proyecto_nombre || '';
  const proyectoTxt = (t) => (t.proyecto ? `${t.proyecto}${t.proyecto_nombre ? ` ${recorta(t.proyecto_nombre, 40)}` : ''}` : null);
  // contexto según lo elegido, de lo grande a lo pequeño (proyecto › partida › OT, obra y cliente): UNA LÍNEA POR
  // ELEMENTO, para que se lea entero; la altura de cada tarea crece con las líneas que se vean
  function lineasContexto(t, { corto = false } = {}) {
    const v = capsula();
    return [
      v.has('proyecto') && t.proyecto ? [el('b', {}, t.proyecto), nombreProy(t) ? ` ${nombreProy(t)}` : ''] : null,
      v.has('partida') && t.partida ? [el('b', {}, t.partida_codigo || 'Partida'), ` ${t.partida}`] : null,
      v.has('ot') ? [el('b', {}, `OT ${t.orden_codigo}`), ` ${t.orden_titulo}`] : null,
      v.has('obra') && t.obra ? [`📍 ${obraCorta(t.obra)}`] : null,
      v.has('cliente') && !corto && t.cliente ? [`👤 ${clienteCorto(t.cliente)}`] : null,
    ].filter(Boolean);
  }
  const nLineas = (t, o) => (t ? lineasContexto(t, o).length : 0);
  const contextoTarea = (t, o) => lineasContexto(t, o).map((l) => el('div', { class: 'sub ctx' }, ...l));
  const conCodigo = (t) => (capsula().has('codigo') ? codTarea(t) : null);
  function ajustesCapsula() {
    const v = capsula();
    const d = el('dialog', { class: 'dlg-capsula' },
      el('h3', {}, '👁 Qué ver en cada tarea del calendario'),
      el('p', { class: 'ayuda' }, 'El nombre de la tarea se ve siempre. Lo que marques sale debajo, en este orden. Se guarda en este navegador.'),
      ...CAMPOS_CAPSULA.flatMap(([k, t, ti]) => [el('label', { class: 'chk', title: ti },
        el('input', { type: 'checkbox', checked: v.has(k), onchange: (ev) => { if (ev.target.checked) v.add(k); else v.delete(k); guardarPref('capsula', JSON.stringify([...v])); pintar(); } }), ` ${t}`),
        k === 'proyecto' ? el('label', { class: 'chk chk-sub', title: 'El nombre corto del proyecto en lugar del nombre completo (si no tiene alias, el nombre). También en la lista «Por planificar».' },
          el('input', { type: 'checkbox', checked: verAlias(), onchange: (ev) => { guardarPref('capsula_alias', ev.target.checked ? '1' : '0'); pintar(); } }), ' Con su alias (también en «Por planificar»)') : null].filter(Boolean)),
      el('div', { class: 'dlg-capsula-pie' },
        el('button', { type: 'button', class: 'ghost', onclick: () => { guardarPref('capsula', JSON.stringify(CAPSULA_DEF)); guardarPref('capsula_alias', '1'); d.close(); pintar(); ajustesCapsula(); } }, 'Por defecto'),
        el('button', { type: 'button', onclick: () => d.close() }, 'Hecho')));
    document.body.append(d); d.addEventListener('close', () => d.remove()); d.showModal();
  }
  const contextoTxt = (t) => [`${t.proyecto || ''} ${t.proyecto_nombre || ''}`.trim(), t.partida ? `Partida ${t.partida_codigo ? `${t.partida_codigo} ` : ''}${t.partida}` : null,
    `OT ${t.orden_codigo} ${t.orden_titulo}`, [t.obra, t.cliente].filter(Boolean).join(' · ')].filter(Boolean).join('\n');
  // duración de una tarea externa en días de jornada (64 h → «8 días»)
  const diasTxt = (h) => { const d = +(h / J().horas).toFixed(1); return `${String(d).replace('.', ',')} día${d === 1 ? '' : 's'}`; };
  // tarea de un taller externo: 🏭 con su avance (y la nota al pasar el ratón)
  const SUBC = { pendiente: ['pend', '⏳'], propuesta: ['pend', '📅'], rechazada: ['mal', '✕'], confirmada: ['ok', '✔'], sin_plan: ['pend', '⏳'] };
  const SUBC_TXT = { pendiente: 'aún no ha confirmado los días', propuesta: 'propone otros días', rechazada: 'no puede esos días', confirmada: 'ha confirmado los días', sin_plan: 'sin días' };
  function iconoExt(t) {
    if (!t.proveedor_id) return null;
    // subcontrata en obra: 🏗 y si ha confirmado los días
    if (t.ext_en_obra) {
      const [c, i] = SUBC[t.subc_conf] || SUBC.pendiente;
      return el('span', { class: 'ext-ico', title: `La hace aquí ${t.proveedor} (subcontrata) · ${SUBC_TXT[t.subc_conf] || ''}${t.ext_nota ? `\n«${t.ext_nota}»` : ''}` },
        '🏗', el('span', { class: `blk-subc ${c}` }, i));
    }
    return el('span', { class: 'ext-ico', title: `La hace ${t.proveedor}${t.ext_avance != null ? ` · ${t.ext_avance} %` : ''}${t.ext_nota ? `\n«${t.ext_nota}»` : ''}` },
      `🏭${t.ext_avance != null && t.estado !== 'hecha' ? ` ${t.ext_avance}%` : ''}`);
  }

  function iconoMat(t, fecha = null) {
    const L = t.llevar;
    if (!L || (!L.materiales.length && !L.herramientas.length)) return null;
    if (!L.materiales.length) return el('span', { class: 'mat-ico herr', title: textoLlevar(L) }, '🔧');
    const tarde = fecha && L.llega && L.llega > fecha;
    if (L.incidencias) return el('span', { class: 'mat-ico incid', title: `⚠ Incidencia con el material\n${textoLlevar(L)}` }, '🧰 ⚠');
    const txt = tarde ? `🧰 llega ${ddmm(L.llega)}`
      : { disponible: '🧰 ✔', pedido: `🧰 ${L.llega ? ddmm(L.llega) : 'pedido'}`, por_pedir: '🧰 falta', sin_revisar: '🧰 ?' }[L.estado];
    return el('span', { class: `mat-ico ${tarde ? 'tarde' : L.estado}`, title: (tarde ? `⚠ El material llega el ${ddmm(L.llega)}, después de este día\n` : '') + textoLlevar(L) }, txt);
  }

  function bloque(tr) {
    const t = tarea(tr.tarea_id);
    const ini = Math.max(tr.hora_inicio, H_INI());
    const fin = Math.min(tr.hora_inicio + tr.duracion_h, H_FIN());
    const confs = conflictosDe(tr.id).filter((c) => !c.leve);
    const varios = t.tramos.length > 1 || pendientes(t) > 0;
    const parte = varios ? ` · tramo ${tr.indice}${pendientes(t) ? '' : `/${t.tramos.length}`} de ${durTxt(t.duracion_h)}` : '';
    const sel = estado.sel?.tipo === 'tramo' && estado.sel.id === tr.id;
    const hermano = !sel && estado.sel && (estado.sel.tipo === 'tarea' ? estado.sel.id : tramo(estado.sel.id)?.tarea_id) === t.id;
    const editar = puedeEditar() && !bloqueado(tr);

    const b = el('div', {
      class: `bloque${confs.length ? ' conflicto' : ''}${sel ? ' sel' : ''}${hermano ? ' hermano' : ''}${t.estado === 'hecha' ? ' hecha' : ''}`,
      draggable: puedeEditar() ? 'true' : 'false', tabindex: '0', role: 'button',
      'data-tramo': tr.id, 'data-ot': t.orden_id,
      'data-buscar': `${t.codigo || ''} ${t.orden_codigo} ${t.orden_codigo_antiguo || ''} ${t.orden_titulo} ${t.nombre} ${tr.asignados.map((r) => r.nombre).join(' ')} ${t.proyecto || ''} ${t.cliente || ''}`.toLowerCase(),
      'aria-label': `${t.codigo || t.orden_codigo} ${t.nombre}${parte}, ${hhmm(tr.hora_inicio)} a ${hhmm(tr.hora_inicio + tr.duracion_h)}`,
      title: `${t.codigo || ''} ${t.nombre}\n${contextoTxt(t)}\n${hhmm(tr.hora_inicio)}–${hhmm(tr.hora_inicio + tr.duracion_h)} · ${durTxt(tr.duracion_h)}`
        + (tr.exceso ? ` · ${durTxt(tr.exceso)} sobre lo estimado` : '') + (confs.length ? ' · tiene avisos' : '')
        + (editar ? '\nBordes del bloque: horas del tramo · Bordes de cada operario: su franja · Mayús + ← →' : ''),
      onclick: () => seleccionar({ tipo: 'tramo', id: tr.id }),
      onkeydown: (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); seleccionar({ tipo: 'tramo', id: tr.id }); }
        if (ev.shiftKey && (ev.key === 'ArrowRight' || ev.key === 'ArrowLeft') && editar) {
          ev.preventDefault();
          const f0 = tr.hora_inicio + tr.duracion_h;
          const f = Math.min(Math.max(f0 + (ev.key === 'ArrowRight' ? PASO : -PASO), tr.hora_inicio + PASO), H_FIN());
          if (f !== f0) guardarResizeTramo(tr, tr.hora_inicio, f);
        }
      },
      ondragstart: (ev) => {
        if (avisarBloqueo(ev, tr)) return;
        const rect = b.getBoundingClientRect();
        const ancho = b.parentElement.getBoundingClientRect().width;
        const agarre = ((ev.clientX - rect.left) / ancho) * SPAN();
        estado.arrastre = { tipo: 'tramo', id: tr.id, agarre: Math.floor(agarre / PASO) * PASO };
        ev.dataTransfer.setData(MIME_TRAMO, String(tr.id));
        ev.dataTransfer.effectAllowed = 'move';
      },
      ondragend: finArrastre,
    },
      el('div', { class: 'tit' }, marcaCierre(tr), iconoExt(t), t.fijada ? el('span', { title: 'Fijada: no se corre en cadena' }, '📌') : null, conCodigo(t), ` ${t.nombre}`),
      ...contextoTarea(t),
      el('div', { class: 'hor' }, el('span', { class: 'hor-txt' }, t.proveedor_id
        ? `día ${tr.indice} de ${t.tramos.length}${t.ext_nota ? ` · «${t.ext_nota}»` : ''}`
        : `${durTxt(tr.duracion_h)}${parte}`), iconoMat(t, tr.fecha)),
    );
    b.style.setProperty('--c', t.orden_color);
    b.style.left = pct(ini);
    b.style.width = `calc(${((fin - ini) / SPAN()) * 100}% - 3px)`;
    b.style.height = `${altoBloque(tr)}px`;

    // exceso sobre lo estimado: cola rayada al final del bloque
    // excedente sin estimar: lo que pasa del estimado original, rayado hasta el final real del tramo
    const exc = tr.excedente ?? tr.exceso;
    if (exc > 0) {
      const ex = el('div', { class: 'exceso', title: `${durTxt(exc)} de excedente: por encima de lo estimado (${durTxt(tarea(tr.tarea_id)?.estimado_original || tarea(tr.tarea_id)?.duracion_h || 0)})` });
      ex.style.width = `${(exc / tr.duracion_h) * 100}%`;
      b.append(ex, el('span', { class: 'exc-tag' }, `+${durTxt(exc)} excedente`));
    }
    // tarea terminada: en su último tramo, cuánto menos (verde) o más (rojo) de lo previsto costó
    const tt = tarea(tr.tarea_id);
    if (tt && tt.estado === 'hecha' && !tt.proveedor_id && tt.tramos?.length && tt.tramos[tt.tramos.length - 1].id === tr.id) {
      const bl = balance(tt);
      if (bl.real && Math.abs(bl.dif) > 0.05) {
        b.append(el('span', { class: `fin-tag ${bl.dif < 0 ? 'menos' : 'mas'}`,
          title: `Terminada con ${durTxt(bl.real)} de ${durTxt(bl.prev)} previstas (horas-persona del parte)` },
        `✔ ${bl.dif < 0 ? '−' : '+'}${durTxt(Math.abs(bl.dif))} ${bl.dif < 0 ? 'menos' : 'más'}`));
      }
    }

    // horas extra (fuera del turno de cada persona): franja rayada en rojo sin autorizar, en verde autorizadas
    const hx = (tr.extras || []).filter((x) => x.estado !== 'rechazada');
    if (hx.length) {
      const pend = hx.some((x) => x.estado === 'pendiente');
      const d0 = Math.max(ini, Math.min(...hx.map((x) => x.desde))); const d1 = Math.min(fin, Math.max(...hx.map((x) => x.hasta)));
      const tot = +hx.reduce((s2, x) => s2 + x.horas, 0).toFixed(2);
      const z = el('div', { class: `hx-zona ${pend ? 'pend' : 'ok'}`,
        title: `${pend ? 'Horas extra sin autorizar' : 'Horas extra autorizadas'}: ${hx.map((x) => `${x.nombre} ${hhmm(x.desde)}–${hhmm(x.hasta)}${x.estado === 'pendiente' ? ' (sin autorizar)' : ''}`).join(', ')}` });
      z.style.left = `${((d0 - ini) / (fin - ini)) * 100}%`;
      z.style.width = `${((d1 - d0) / (fin - ini)) * 100}%`;
      b.append(z, el('span', { class: `hx-tag ${pend ? 'pend' : 'ok'}` }, `⏱ ${durTxt(tot)} extra ${pend ? '⏳' : '✔'}`));
      b.classList.toggle('hx-pend', pend);
    }

    // una barra por operario con su franja (redimensionable) + resto de recursos en una línea
    const ops = operariosDe(tr);
    const barras = el('div', { class: 'franjas' });
    if (!ops.length) barras.append(el('div', { class: 'sin-ops' }, t.proveedor_id ? `lo hace ${t.proveedor}` : t.operarios_req ? 'sin operarios · arrastra uno aquí' : 'sin operarios'));
    for (const r of ops) barras.append(barraFranja(tr, r, b));
    b.append(barras);
    if (otrosRecursos(tr).length) b.append(el('div', { class: 'rec-asig' }, otrosRecursos(tr).map((r) => `◇ ${r.hasta - r.desde < tr.duracion_h ? `${ratoTxt(r.hasta - r.desde)} · ` : ''}${r.nombre}`).join('  ')));

    // asas del bloque: horas del tramo
    if (editar) {
      for (const lado of ['izq', 'der']) {
        const asa = el('span', {
          class: `asa asa-${lado}`, 'aria-hidden': 'true',
          title: lado === 'der' ? 'Arrastra para cambiar la hora de fin del tramo' : 'Arrastra para cambiar la hora de inicio del tramo',
          ondragstart: (ev) => ev.preventDefault(),
          onpointerdown: (ev) => resizeTramo(ev, lado, tr, b, asa),
          onclick: (ev) => ev.stopPropagation(),
        });
        b.append(asa);
      }
    }

    // soltar un recurso encima = asignarlo a este tramo
    b.addEventListener('dragover', (ev) => {
      if (grupoArrastrado) return;   // se está reordenando un departamento
      if (estado.arrastre?.tipo !== 'recurso') return;
      ev.preventDefault(); ev.stopPropagation();
      ev.dataTransfer.dropEffect = 'copy';
      b.classList.add('recibe');
    });
    b.addEventListener('dragleave', () => b.classList.remove('recibe'));
    b.addEventListener('drop', async (ev) => {
      if (estado.arrastre?.tipo !== 'recurso') return;
      ev.preventDefault(); ev.stopPropagation();
      b.classList.remove('recibe');
      // el id sale del arrastre en curso (algunos navegadores no devuelven el dato del drag)
      const recId = Number(estado.arrastre.id) || Number(ev.dataTransfer.getData(MIME_REC));
      if (!recId) return toast('No se pudo saber qué recurso arrastrabas; prueba otra vez', true);
      if (tr.asignados.some((r) => r.id === recId)) return toast('Ese recurso ya está en este tramo');
      await accion(() => api('POST', `/api/tramos/${tr.id}/asignaciones`, { recurso_id: recId }), 'Recurso asignado');
      await revisarChoque(tr.id, recId);
    });
    return b;
  }

  const ratoTxt = (h) => (h < 1 ? `${Math.round(h * 60)} min` : durTxt(h));

  // Barra de la franja de un operario dentro del bloque del tramo
  function barraFranja(tr, r, b) {
    const dur = tr.duracion_h;
    const parcial = r.desde > tr.hora_inicio || r.hasta < tr.hora_inicio + dur;
    const fila = el('div', { class: 'franja-fila' });
    const barra = el('div', {
      class: `franja${parcial ? ' parcial' : ''}`,
      title: `${r.nombre}: ${hhmm(r.desde)}–${hhmm(r.hasta)} · ${durTxt(r.hasta - r.desde)}`,
    }, el('span', { class: 'f-nom' }, `${r.nombre}${parcial ? ` · ${hhmm(r.desde)}–${hhmm(r.hasta)}` : ''}`));
    barra.style.left = `${((r.desde - tr.hora_inicio) / dur) * 100}%`;
    barra.style.width = `${((r.hasta - r.desde) / dur) * 100}%`;
    if (puedeEditar()) {
      for (const lado of ['izq', 'der']) {
        barra.append(el('span', {
          class: `asa-f asa-f-${lado}`, 'aria-hidden': 'true',
          title: `Arrastra para cambiar la franja de ${r.nombre}`,
          ondragstart: (ev) => ev.preventDefault(),
          onpointerdown: (ev) => resizeFranja(ev, lado, tr, r, b, barra),
          onclick: (ev) => ev.stopPropagation(),
        }));
      }
    }
    fila.append(barra);
    return fila;
  }

  /* ---------- redimensionar (tramos y franjas) ---------- */
  // Arrastre de un borde con el ratón o el dedo, encajando cada 15 minutos.
  function arrastrarBorde(ev, { asa, pista, nodo, lado, ini0, fin0, min, max, previa, fin }) {
    if (ev.button !== 0) return;
    ev.preventDefault();
    ev.stopPropagation();
    const r = pista.getBoundingClientRect();
    let ini = ini0, f = fin0, tope = false;
    estado.arrastre = { tipo: 'resize' };   // pausa el refresco automático
    if (nodo) nodo.draggable = false;
    asa.setPointerCapture(ev.pointerId);

    const mover = (e) => {
      const x = Math.min(Math.max(e.clientX - r.left, 0), r.width);
      const h = Math.round((H_INI() + (x / r.width) * SPAN()) / PASO) * PASO;
      if (lado === 'der') { f = Math.min(Math.max(h, ini + PASO), max); tope = h > max; }
      else { ini = Math.max(Math.min(h, f - PASO), min); tope = h < min; }
      previa(ini, f, tope);
    };
    const terminar = (cancelado) => {
      asa.removeEventListener('pointermove', mover);
      asa.removeEventListener('pointerup', alSoltar);
      asa.removeEventListener('pointercancel', alCancelar);
      estado.arrastre = null;
      if (cancelado || (ini === ini0 && f === fin0)) { pintarCalendario(); return; }
      fin(ini, f, tope);
    };
    const alSoltar = () => terminar(false);
    const alCancelar = () => terminar(true);
    asa.addEventListener('pointermove', mover);
    asa.addEventListener('pointerup', alSoltar);
    asa.addEventListener('pointercancel', alCancelar);
    previa(ini, f, false);
  }

  function etiquetaPrevia(nodo) {
    let info = nodo.querySelector(':scope > .resize-info');
    if (!info) { info = el('span', { class: 'resize-info' }); nodo.append(info); }
    nodo.classList.add('redimensionando');
    return info;
  }

  function resizeTramo(ev, lado, tr, b, asa) {
    const t = tarea(tr.tarea_id);
    const info = etiquetaPrevia(b);
    arrastrarBorde(ev, {
      asa, pista: b.parentElement, nodo: b, lado,
      ini0: tr.hora_inicio, fin0: tr.hora_inicio + tr.duracion_h, min: H_INI(), max: H_FIN(),
      previa: (ini, fin) => {
        b.style.left = pct(ini);
        b.style.width = `calc(${((fin - ini) / SPAN()) * 100}% - 3px)`;
        const total = t.horas_planificadas - tr.duracion_h + (fin - ini);
        const exceso = +(total - t.duracion_h).toFixed(2);
        info.textContent = `${hhmm(ini)}–${hhmm(fin)} · ${durTxt(fin - ini)}${exceso > 0 ? ` · +${durTxt(exceso)} sobre lo estimado` : ''}`;
        b.classList.toggle('tope', exceso > 0);
      },
      fin: (ini, fin) => guardarResizeTramo(tr, ini, fin),
    });
  }

  async function guardarResizeTramo(tr, ini, fin) {
    estado.sel = { tipo: 'tramo', id: tr.id };
    const cambios = { duracion_h: +(fin - ini).toFixed(2) };
    if (ini !== tr.hora_inicio) cambios.hora_inicio = ini;
    let ok = false;
    await accion(async () => {
      const r = await api('PATCH', `/api/tramos/${tr.id}`, cambios);
      ok = true;
      return `Tramo ${hhmm(ini)}–${hhmm(fin)} · ${durTxt(fin - ini)}${r.exceso ? ` · la tarea va ${durTxt(r.exceso)} por encima de lo estimado` : ''}`;
    });
    if (ok && fin > tr.hora_inicio + tr.duracion_h) await proponerEmpuje(tr.id);
  }

  function resizeFranja(ev, lado, tr, r, b, barra) {
    const info = etiquetaPrevia(b);
    const dur = tr.duracion_h;
    arrastrarBorde(ev, {
      asa: ev.currentTarget, pista: b.parentElement, nodo: b, lado,
      ini0: r.desde, fin0: r.hasta, min: tr.hora_inicio, max: tr.hora_inicio + dur,
      previa: (ini, fin, tope) => {
        barra.style.left = `${((ini - tr.hora_inicio) / dur) * 100}%`;
        barra.style.width = `${((fin - ini) / dur) * 100}%`;
        info.textContent = `${r.nombre}: ${hhmm(ini)}–${hhmm(fin)} · ${durTxt(fin - ini)}${tope ? ' · para más, estira el tramo' : ''}`;
      },
      fin: (ini, fin) => guardarFranja(tr, r, ini, fin),
    });
  }

  async function guardarFranja(tr, r, ini, fin) {
    estado.sel = { tipo: 'tramo', id: tr.id };
    let ok = false;
    await accion(async () => {
      await api('PATCH', `/api/tramos/${tr.id}/asignaciones/${r.id}`, { desde: ini, hasta: fin });
      ok = true;
      return `${r.nombre}: ${hhmm(ini)}–${hhmm(fin)} · ${durTxt(fin - ini)}`;
    });
    if (ok && fin > r.hasta && r.tipo === 'operario') await proponerEmpuje(tr.id);
  }

  /* ---------- empujar lo siguiente ---------- */
  async function proponerEmpuje(tramoId, { siempre = false } = {}) {
    let r;
    try { r = await api('POST', `/api/tramos/${tramoId}/empujar`, {}); } catch (e) { toast(e.message, true); return; }
    if (!r.cambios.length) { if (siempre) toast('No hay nada que empujar: lo siguiente no se solapa'); return; }
    const dlg = $('#dlg-empujar');
    $('#empujar-lista').replaceChildren(...r.cambios.map((c) => el('li', { class: c.quitar ? 'quitar' : c.recorte ? 'recorte' : '' }, c.texto)));
    $('#empujar-si').onclick = async () => {
      dlg.close();
      await accion(async () => {
        const x = await api('POST', `/api/tramos/${tramoId}/empujar`, { aplicar: true });
        return `Empujados ${x.cambios.length} tramo(s)`;
      });
    };
    $('#empujar-no').onclick = () => dlg.close();
    dlg.showModal();
    $('#empujar-si').focus();
  }

  /* ---------- vista por operario ---------- */
  function pintarVistaOperarios() {
    const operarios = estado.datos.recursos.filter((r) => r.tipo === 'operario');
    const usos = new Map(operarios.map((o) => [o.id, []]));
    const sinOperario = [];
    for (const tr of estado.datos.tramos) {
      const ops = operariosDe(tr);
      if (!ops.length) sinOperario.push({ tr, r: null });
      for (const r of ops) usos.get(r.id)?.push({ tr, r });
    }
    const solapados = new Set(estado.datos.conflictos.filter((c) => c.tipo === 'solape').flatMap((c) => c.ids.map((id) => `${c.recurso_id}:${id}`)));

    const fila = (titulo, sub, clase, attrs, lista, recurso) => {
      const pista = pistaVacia(attrs);
      const items = lista.map((u) => ({
        ini: u.r ? u.r.desde : u.tr.hora_inicio,
        fin: u.r ? u.r.hasta : u.tr.hora_inicio + u.tr.duracion_h,
        alto: altoOp(tarea(u.tr.tarea_id)),
        nodo: barraOperario(u.tr, u.r, solapados.has(`${u.r?.id}:${u.tr.id}`)),
      }));
      // lo hecho fuera del plan ese día (mostrador, imprevistos): una barra más, con su hora real
      for (const g of recurso ? fueraPlanDe(recurso.id, estado.fecha) : []) items.push({ ini: g.desde, fin: g.hasta, alto: altoOp(null), nodo: barraFuera(g) });
      for (const g of recurso ? reunionesDe(recurso.id, estado.fecha) : []) if (g.hasta > H_INI() && g.desde < H_FIN()) items.push({ ini: g.desde, fin: g.hasta, alto: altoOp(null), nodo: barraReunion(g) });
      const alto = apilar(items, pista, altoOp(null) + 2 * GAP) + (recurso ? franjaLibre(pista, items) : 0);
      // ausencias de ese día: todo el día rayado, o solo sus horas
      for (const a of recurso ? ausenciasDe(recurso.id, estado.fecha) : []) {
        const ini = a.hora_desde ?? H_INI(), fin = a.hora_hasta ?? H_FIN();
        const z = el('div', { class: 'franja-ausente', title: `${recurso.nombre} está ${a.texto}${a.notas ? ` · ${a.notas}` : ''}` },
          el('span', {}, ausTexto(a)));
        z.style.left = pct(ini);
        z.style.width = `${((fin - ini) / SPAN()) * 100}%`;
        pista.prepend(z);
      }
      const f = el('div', { class: `fila ${clase}` }, el('div', { class: 'fila-nombre' }, recurso ? nombreOperario(recurso) : titulo, sub ? el('span', { class: 'ubic' }, sub) : null), pista);
      f.style.minHeight = `${alto}px`;
      prepararDropPista(pista, { recurso });
      if (recurso) prepararDibujo(pista, { recurso });
      return f;
    };

    const filas = operarios.map((o) => {
      const h = usos.get(o.id).reduce((s, u) => s + (u.r.hasta - u.r.desde), 0);
      const fuera = ausenteTodoElDia(o.id, estado.fecha);
      const hr = reunionesDe(o.id, estado.fecha).reduce((x, g) => x + (g.hasta - g.desde), 0);
      const hf = fueraPlanDe(o.id, estado.fecha).reduce((x, g) => x + (g.hasta - g.desde), 0);
      return fila(o.nombre, fuera ? fuera.texto : `${h ? `${durTxt(h)} de ${J().horas}h` : hr ? '' : 'libre'}${hr ? `${h ? ' · ' : ''}${durTxt(+hr.toFixed(2))} en reuniones` : ''}${hf ? ` · ${durTxt(+hf.toFixed(2))} fuera del plan` : ''}`, `${h > J().horas ? 'sobrecarga' : ''}${fuera ? ' ausente' : ''}`,
        { 'data-recurso': o.id }, usos.get(o.id), o);
    });
    if (sinOperario.length) {
      filas.push(fila('Sin operario', 'arrastra a una persona', 'sin-operario', {}, sinOperario, null));
    }
    $('#cal-body').replaceChildren(...(filas.length ? filas : [el('p', { class: 'cal-vacio' }, 'No hay operarios dados de alta.')]));
  }

  /* 🧾⚡ Lo hecho fuera del plan: se mueve y se estira como una tarea; al pulsar, sus horas exactas.
     Un MOS vuelve a partir la tarea que interrumpe con la hora nueva. */
  const minFuera = (g) => (g.motivo === 'mostrador' ? 0.5 : PASO);
  const guardarFuera = (g, desde, hasta) => accion(async () => {
    let r; try { r = await api('PUT', `/api/registros/${g.id}`, { desde, hasta }); } catch (e) { if (!e.datos?.solape || !confirm(`${e.message}.\n\n¿Dejarlo así? Contarán dos veces en el coste.`)) throw e; r = await api('PUT', `/api/registros/${g.id}`, { desde, hasta, solape_ok: true }); }
    return r.aviso || `${icoFuera(g)} ${hhmm(desde)}–${hhmm(hasta)}`;
  });
  function dialogoFuera(g) {
    const editar = puedeEditar() && !diaCerrado(g.fecha);
    const de = el('input', { type: 'time', step: 900, value: hhmm(g.desde), disabled: !editar, 'aria-label': 'Desde' });
    const a = el('input', { type: 'time', step: 900, value: hhmm(g.hasta), disabled: !editar, 'aria-label': 'Hasta' });
    const h = (i) => { const [x, y] = i.value.split(':').map(Number); return Math.round((x + (y || 0) / 60) * 4) / 4; };
    const avisoCampo = el('p', { class: 'df-error', role: 'alert' });
    const d = el('dialog', { class: 'dlg-fuera' });
    d.append(el('form', { method: 'dialog', onsubmit: (ev) => {
      ev.preventDefault();
      if (!(h(a) - h(de) >= minFuera(g))) { avisoCampo.textContent = `Tiene que durar al menos ${minFuera(g) * 60} minutos`; return; }
      d.close(); guardarFuera(g, h(de), h(a));
    } },
      el('h3', {}, `${icoFuera(g)} ${g.notas || g.que}`),
      el('p', { class: 'ayuda' }, g.motivo === 'mostrador'
        ? 'Trabajo de mostrador. Al cambiar la hora, la tarea que interrumpe se vuelve a partir y conserva su hora de fin. Lo cobrado no cambia.'
        : `${g.que}. Hecho fuera del plan.`),
      el('div', { class: 'df-horas' }, el('label', {}, 'Desde', de), el('label', {}, 'Hasta', a)),
      avisoCampo,
      editar ? null : el('p', { class: 'ayuda' }, diaCerrado(g.fecha) ? 'El parte de este día está cerrado.' : 'No tienes permiso para cambiarlo.'),
      el('div', { class: 'df-pie' },
        el('a', { class: 'ghost', href: `/parte.html?fecha=${g.fecha}` }, 'Ver en el parte'),
        el('button', { type: 'button', class: 'ghost', onclick: () => d.close() }, editar ? 'Cancelar' : 'Cerrar'),
        editar ? el('button', { type: 'submit', class: 'primario' }, 'Guardar') : null)));
    d.addEventListener('close', () => d.remove());
    document.body.append(d);
    d.showModal();
  }
  function barraFuera(g) {
    const editar = puedeEditar() && !diaCerrado(g.fecha);
    const b = el('div', { class: `bloque op fuera-plan${editar ? ' movible' : ''}`, tabindex: '0', role: 'button', 'data-registro': g.id,
      'data-buscar': `${g.que} ${g.notas || ''}`.toLowerCase(),
      title: `Hecho fuera del plan · ${hhmm(g.desde)}–${hhmm(g.hasta)}\n${txtFuera(g)}${editar ? '\nArrástralo para moverlo · bordes para cambiar la duración · clic: horas exactas' : ''}`,
      onkeydown: (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); dialogoFuera(g); } },
    },
      el('div', { class: 'tit' }, `${icoFuera(g)} ${g.notas || g.que}`),
      el('div', { class: 'sub' }, `${hhmm(g.desde)}–${hhmm(g.hasta)} · ${durTxt(+(g.hasta - g.desde).toFixed(2))}`));
    const poner = (i, f) => {
      b.style.left = pct(Math.max(i, H_INI()));
      b.style.width = `calc(${((Math.min(f, H_FIN()) - Math.max(i, H_INI())) / SPAN()) * 100}% - 3px)`;
    };
    poner(g.desde, g.hasta);
    b.style.height = `${altoOp(null)}px`;
    if (!editar) { b.addEventListener('click', () => dialogoFuera(g)); return b; }
    b.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0 || estado.arrastre) return;
      ev.preventDefault(); ev.stopPropagation(); b.focus({ preventScroll: true });
      const lado = ev.target.closest('.asa-izq') ? 'izq' : ev.target.closest('.asa-der') ? 'der' : null;
      const r = b.parentElement.getBoundingClientRect(); const dur = g.hasta - g.desde; const min = minFuera(g);
      let i = g.desde, f = g.hasta, movido = false;
      estado.arrastre = { tipo: 'resize' };
      b.setPointerCapture(ev.pointerId);
      const info = etiquetaPrevia(b); info.hidden = true;
      const mover = (e) => {
        if (!movido && Math.abs(e.clientX - ev.clientX) < 5) return;
        movido = true; info.hidden = false;
        const dh = Math.round((((e.clientX - ev.clientX) / r.width) * SPAN()) / PASO) * PASO;
        if (lado === 'izq') i = Math.max(H_INI(), Math.min(g.desde + dh, g.hasta - min));
        else if (lado === 'der') f = Math.min(H_FIN(), Math.max(g.hasta + dh, g.desde + min));
        else { i = Math.min(Math.max(g.desde + dh, H_INI()), H_FIN() - dur); f = i + dur; }
        poner(i, f); info.textContent = `${hhmm(i)}–${hhmm(f)} · ${durTxt(+(f - i).toFixed(2))}`;
      };
      const fin = (e) => {
        b.removeEventListener('pointermove', mover); b.removeEventListener('pointerup', fin); b.removeEventListener('pointercancel', fin);
        estado.arrastre = null; info.remove(); b.classList.remove('redimensionando');
        if (e.type === 'pointercancel') { poner(g.desde, g.hasta); return; }
        if (!movido) { dialogoFuera(g); return; }
        if (i === g.desde && f === g.hasta) { poner(i, f); return; }
        guardarFuera(g, i, f);
      };
      b.addEventListener('pointermove', mover); b.addEventListener('pointerup', fin); b.addEventListener('pointercancel', fin);
    });
    for (const lado of ['izq', 'der']) b.append(el('span', { class: `asa asa-${lado}`, 'aria-hidden': 'true' }));
    return b;
  }

  function barraOperario(tr, r, solapada) {
    const t = tarea(tr.tarea_id);
    const ini = r ? r.desde : tr.hora_inicio;
    const fin = r ? r.hasta : tr.hora_inicio + tr.duracion_h;
    const area = estado.datos.lineas.find((l) => l.id === tr.linea_id)?.nombre || 'sin área';
    const sel = estado.sel?.tipo === 'tramo' && estado.sel.id === tr.id;
    const editar = puedeEditar() && !bloqueado(tr);
    const b = el('div', {
      class: `bloque op${solapada ? ' conflicto' : ''}${sel ? ' sel' : ''}${r ? '' : ' sin-op'}`,
      draggable: puedeEditar() ? 'true' : 'false', tabindex: '0', role: 'button',
      'data-tramo': tr.id, 'data-ot': t.orden_id,
      'data-buscar': `${t.orden_codigo} ${t.orden_titulo} ${t.nombre} ${r?.nombre || ''} ${area}`.toLowerCase(),
      title: `${t.orden_codigo} · ${t.nombre}\n${hhmm(ini)}–${hhmm(fin)} · ${durTxt(fin - ini)} · ${area}`
        + (editar ? (r ? '\nBordes: franja de este operario · Arrástrala a otra hora para moverla o a otra persona para pasársela' : '\nArrástralo a una persona para asignarla') : ''),
      onclick: () => seleccionar({ tipo: 'tramo', id: tr.id }),
      onkeydown: (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); seleccionar({ tipo: 'tramo', id: tr.id }); } },
      ondragstart: (ev) => {
        if (avisarBloqueo(ev, tr)) return;
        // dónde se ha cogido la barra: al soltar, ese punto queda bajo el ratón (para moverla en el tiempo)
        const rect = b.getBoundingClientRect();
        const ancho = b.parentElement.getBoundingClientRect().width;
        const agarre = Math.floor((((ev.clientX - rect.left) / ancho) * SPAN()) / PASO) * PASO;
        estado.arrastre = { tipo: 'franja', id: tr.id, recurso: r?.id ?? null, agarre };
        ev.dataTransfer.setData(MIME_TRAMO, String(tr.id));
        ev.dataTransfer.effectAllowed = 'move';
      },
      ondragend: finArrastre,
    },
      el('div', { class: 'tit' }, conCodigo(t), ` ${t.nombre}`),
      ...contextoTarea(t),
      el('div', { class: 'sub' }, `${hhmm(ini)}–${hhmm(fin)} · ${durTxt(fin - ini)} · ${area}`),
    );
    b.style.setProperty('--c', t.orden_color);
    b.style.left = pct(Math.max(ini, H_INI()));
    b.style.width = `calc(${((Math.min(fin, H_FIN()) - Math.max(ini, H_INI())) / SPAN()) * 100}% - 3px)`;
    b.style.height = `${altoOp(t)}px`;
    if (editar && r) {
      for (const lado of ['izq', 'der']) {
        b.append(el('span', {
          class: `asa asa-${lado}`, 'aria-hidden': 'true',
          title: 'Arrastra para cambiar la franja de este operario',
          ondragstart: (ev) => ev.preventDefault(),
          onpointerdown: (ev) => {
            const info = etiquetaPrevia(b);
            arrastrarBorde(ev, {
              asa: ev.currentTarget, pista: b.parentElement, nodo: b, lado,
              ini0: r.desde, fin0: r.hasta, min: tr.hora_inicio, max: tr.hora_inicio + tr.duracion_h,
              previa: (i, f, tope) => {
                b.style.left = pct(i);
                b.style.width = `calc(${((f - i) / SPAN()) * 100}% - 3px)`;
                info.textContent = `${hhmm(i)}–${hhmm(f)} · ${durTxt(f - i)}${tope ? ' · límite del tramo' : ''}`;
              },
              fin: (i, f) => guardarFranja(tr, r, i, f),
            });
          },
          onclick: (ev) => ev.stopPropagation(),
        }));
      }
    }
    return b;
  }

  /* ---------- soltar en una fila (área u operario) ---------- */
  function horaDesdeEvento(ev, pista, agarre = 0) {
    const r = pista.getBoundingClientRect();
    const x = Math.min(Math.max(ev.clientX - r.left, 0), r.width);
    let h = H_INI() + (x / r.width) * SPAN() - agarre;
    h = Math.round(h / PASO) * PASO;
    return Math.min(Math.max(h, H_INI()), H_FIN() - PASO);
  }

  // Qué ocuparía lo que se arrastra si se suelta a la hora h: [inicio, horas]
  function previsto(h) {
    const a = estado.arrastre;
    if (a.tipo === 'tramo') return [h, tramo(a.id)?.duracion_h || 1];
    if (a.tipo === 'franja') {
      const tr = tramo(a.id);
      const r = tr && operariosDe(tr).find((x) => x.id === a.recurso);
      // la franja se mueve a la hora donde se suelta, con su duración
      return r ? [h, r.hasta - r.desde] : [h, tr.duracion_h];
    }
    const t = tarea(a.id);
    return [h, Math.max(PASO, Math.min(pendientes(t), finDelDia(h) - h))];
  }

  function prepararDropPista(pista, { lineaId = null, recurso = undefined }) {
    const enOperarios = recurso !== undefined;
    let marca = null;
    const quitarMarca = () => { marca?.remove(); marca = null; pista.classList.remove('drop'); };
    const valido = () => {
      const a = estado.arrastre;
      if (!a) return false;
      if (enOperarios) return recurso && (a.tipo === 'tarea' || a.tipo === 'franja');
      return a.tipo === 'tarea' || a.tipo === 'tramo';
    };

    pista.addEventListener('dragover', (ev) => {
      if (grupoArrastrado) return;   // se está reordenando un departamento
      if (!valido()) return;
      ev.preventDefault();
      ev.dataTransfer.dropEffect = 'move';
      const [h, d] = previsto(horaDesdeEvento(ev, pista, estado.arrastre.agarre || 0));
      pista.classList.add('drop');
      if (!marca) { marca = el('div', { class: 'marca-drop' }, el('span')); pista.append(marca); }
      marca.style.left = pct(h);
      marca.style.width = `${(Math.min(d, H_FIN() - h) / SPAN()) * 100}%`;
      let txt = `${hhmm(h)}–${hhmm(h + d)} · ${durTxt(d)}`;
      if (estado.arrastre.tipo === 'tarea') {
        const resto = pendientes(tarea(estado.arrastre.id)) - d;
        if (resto > 0) txt += ` · quedan ${durTxt(resto)}`;
      }
      if (estado.arrastre.tipo === 'franja') txt = `${recurso.nombre} · ${txt}`;
      marca.firstChild.textContent = txt;
    });
    pista.addEventListener('dragleave', (ev) => { if (!pista.contains(ev.relatedTarget)) quitarMarca(); });
    pista.addEventListener('drop', async (ev) => {
      if (!valido()) return;
      ev.preventDefault();
      const a = estado.arrastre;
      const h = horaDesdeEvento(ev, pista, a.agarre || 0);
      quitarMarca();
      if (a.tipo === 'tarea') {
        await accion(async () => {
          const r = await api('POST', `/api/tareas/${a.id}/tramos`,
            { fecha: estado.fecha, hora_inicio: h, ...(enOperarios ? { recurso_id: recurso.id } : { linea_id: lineaId }) });
          estado.sel = { tipo: 'tramo', id: r.tramo.id };
          return r.pendientes > 0 ? `Planificadas ${durTxt(r.tramo.duracion_h)} · quedan ${durTxt(r.pendientes)} por planificar`
            : `Planificada a las ${hhmm(h)}`;
        });
      } else if (a.tipo === 'franja') {
        estado.sel = { tipo: 'tramo', id: a.id };
        /* Se mueve en el tiempo (el trabajo entero, con quien lleve: su franja queda donde se suelta) y, si se suelta
           en otra persona, además se le pasa. */
        const tr = tramo(a.id);
        const r0 = tr && operariosDe(tr).find((x) => x.id === a.recurso);
        const desfase = r0 ? r0.desde - tr.hora_inicio : 0;
        const nuevoIni = Math.max(0, Math.round((h - desfase) / PASO) * PASO);
        const mover = tr && (nuevoIni !== tr.hora_inicio || tr.fecha !== estado.fecha);
        const otra = a.recurso !== recurso.id;
        if (!mover && !otra) return;
        await accion(async () => {
          if (mover) await api('PATCH', `/api/tramos/${a.id}`, { fecha: estado.fecha, hora_inicio: nuevoIni });
          if (otra) {
            if (a.recurso) await api('PATCH', `/api/tramos/${a.id}/asignaciones/${a.recurso}`, { recurso_id: recurso.id });
            else await api('POST', `/api/tramos/${a.id}/asignaciones`, { recurso_id: recurso.id });
          }
          const conOtros = tr && operariosDe(tr).length > 1 && mover ? ' (con quien trabaja en él)' : '';
          return [mover ? `Movido a las ${hhmm(h)}${conOtros}` : null, otra ? `pasado a ${recurso.nombre}` : null].filter(Boolean).join(' · ');
        });
        if (otra) await revisarChoque(a.id, recurso.id);
        if (mover && tr?.tarea_id) await revisarCadena(tr.tarea_id);
      } else {
        estado.sel = { tipo: 'tramo', id: a.id };
        await accion(() => api('PATCH', `/api/tramos/${a.id}`, { fecha: estado.fecha, hora_inicio: h, linea_id: lineaId }),
          `Movido a las ${hhmm(h)}`);
        const tid = estado.datos.tramos.find((x) => x.id === a.id)?.tarea_id;
        if (tid) await revisarCadena(tid);
      }
    });
  }

  /* ---------- dibujar un hueco (vista día) ---------- */
  // Pinchar en una zona vacía de una fila y arrastrar: al soltar sale la ficha para alargar una tarea,
  // crear una tarea en una OT o una OT nueva, con hora de inicio y fin editables.
  function prepararDibujo(pista, { linea = null, recurso = null }) {
    if (!puedeEditar()) return;
    pista.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0 || estado.arrastre) return;
      const enFranja = ev.target.classList.contains('franja-libre');
      if (ev.target !== pista && !enFranja && !ev.target.classList.contains('reja') && !ev.target.classList.contains('fuera-jornada')) return;
      const r = pista.getBoundingClientRect();
      const hora = (x) => {
        const h = H_INI() + (Math.min(Math.max(x - r.left, 0), r.width) / r.width) * SPAN();
        return Math.min(Math.max(Math.round(h / PASO) * PASO, H_INI()), H_FIN());
      };
      let h0 = hora(ev.clientX);
      let h1 = h0;
      const marca = el('div', { class: `marca-drop marca-hueco${enFranja ? ' en-franja' : ''}` }, el('span'));
      const pintarMarca = () => {
        const a = Math.min(h0, h1), b = Math.max(h0, h1);
        marca.style.left = pct(a);
        marca.style.width = `${((b - a) / SPAN()) * 100}%`;
        marca.firstChild.textContent = b > a ? `${hhmm(a)}–${hhmm(b)} · ${durTxt(b - a)}` : '';
      };
      pintarMarca();
      pista.append(marca);
      pista.setPointerCapture(ev.pointerId);
      let xFin = ev.clientX;
      const mover = (e) => { xFin = e.clientX; h1 = hora(e.clientX); pintarMarca(); };
      const soltar = (e) => {
        pista.removeEventListener('pointermove', mover);
        pista.removeEventListener('pointerup', soltar);
        pista.removeEventListener('pointercancel', soltar);
        if (e.type === 'pointercancel') { marca.remove(); return; }
        // un toque en la franja, sin arrastrar: una hora desde ahí (se cambia en la ficha)
        if (enFranja && Math.abs(xFin - ev.clientX) < 10) { h0 = Math.min(Math.floor(h0 * 2) / 2, H_FIN() - 1); h1 = h0 + 1; pintarMarca(); xFin = Infinity; }
        const a = Math.min(h0, h1), b = Math.max(h0, h1);
        if (b - a < PASO || Math.abs(xFin - ev.clientX) < 10) { marca.remove(); return; }
        abrirHueco({ ini: a, fin: b, linea, recurso, marca });
      };
      pista.addEventListener('pointermove', mover);
      pista.addEventListener('pointerup', soltar);
      pista.addEventListener('pointercancel', soltar);
      ev.preventDefault();
    });
  }

  /* dibujar en la vista semana: se arrastra por los días vacíos de una fila; cada día, un tramo en la jornada */
  function prepararDibujoSemana(c, { fecha, linea = null, recurso = null }) {
    if (!puedeEditar()) return;
    c.dataset.dibFecha = fecha;
    c.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0 || estado.arrastre) return;
      if (ev.target !== c && !ev.target.classList.contains('celda-pie')) return;
      const fila = c.parentElement;
      const celdas = [...fila.querySelectorAll('.celda[data-dib-fecha]')];
      const i0 = celdas.indexOf(c);
      let i1 = i0;
      const marcar = () => celdas.forEach((x, i) => x.classList.toggle('dib-sel', i >= Math.min(i0, i1) && i <= Math.max(i0, i1)));
      const limpiar = () => celdas.forEach((x) => x.classList.remove('dib-sel'));
      marcar();
      const mover = (e) => {
        const x = document.elementFromPoint(e.clientX, e.clientY)?.closest('.celda[data-dib-fecha]');
        const i = celdas.indexOf(x);
        if (i >= 0 && i !== i1) { i1 = i; marcar(); }
      };
      const soltar = () => {
        document.removeEventListener('pointermove', mover);
        document.removeEventListener('pointerup', soltar);
        const sel = celdas.slice(Math.min(i0, i1), Math.max(i0, i1) + 1).map((x) => x.dataset.dibFecha);
        // de varios días, solo los laborables (un día suelto se respeta aunque sea fin de semana o festivo)
        const fechas = sel.length > 1 ? sel.filter((f) => !esFinde(f) && !festivoDe(f)) : sel;
        if (!fechas.length) { limpiar(); return; }
        abrirHueco({ ini: J().inicio, fin: J().fin, linea, recurso, fechas, alCerrar: limpiar });
      };
      document.addEventListener('pointermove', mover);
      document.addEventListener('pointerup', soltar);
      ev.preventDefault();
    });
  }

  const nTxt = (h) => String(Math.round(h * 100) / 100).replace('.', ',');
  const aHora = (v) => { const [a, b] = String(v || '').split(':').map(Number); return Number.isFinite(a) ? a + (b || 0) / 60 : NaN; };

  async function abrirHueco({ ini, fin, linea, recurso, marca = null, fechas = [estado.fecha], alCerrar = null }) {
    let op;
    try {
      const q = new URLSearchParams({ fecha: fechas[0], ...(linea ? { linea_id: linea.id } : {}), ...(recurso ? { recurso_id: recurso.id } : {}) });
      op = await api('GET', `/api/cuadrante/hueco/opciones?${q}`);
    } catch (e) { marca?.remove(); alCerrar?.(); return toast(e.message, true); }
    const ordenTareas = (t) => (t.estado === 'hecha' ? 8 : 0) + (t.suya ? 0 : 4) + (t.de_esta_fila ? 0 : 2) + (t.estado === 'en_curso' ? 0 : 1);
    op.tareas.sort((a, b) => ordenTareas(a) - ordenTareas(b));
    const s = {
      ini, fin, modo: 'alargar', proyecto: op.proyectos.length === 1 ? String(op.proyectos[0].id) : '', partida: '', orden: '', tareaId: op.tareas[0]?.id || null,
      buscar: '', nombre: '', otTitulo: '', estimada: '', lineaId: linea?.id || null, motivo: '', nota: '',
      quien: null, acomp: new Set(), noPartir: new Set(),
    };
    const dlg = el('dialog', { class: 'dlg-hueco', 'aria-label': 'Hueco nuevo' });
    document.body.append(dlg);
    const cerrar = () => { dlg.close(); };
    dlg.addEventListener('close', () => { dlg.remove(); marca?.remove(); alCerrar?.(); });
    const tSel = () => op.tareas.find((t) => t.id === s.tareaId) || null;
    const durDia = () => Math.max(0, s.fin - s.ini);
    const dur = () => durDia() * fechas.length;
    const bolsaDe = (t) => Math.max(0, +(t.duracion_h - t.planificadas).toFixed(2));
    // personas y máquinas que van: las del último tramo de la tarea (vista áreas) o la persona de la fila (+ acompañantes marcados)
    const ultimos = () => (s.modo === 'alargar' ? tSel()?.ultimos || [] : []);
    function quienInicial() {
      if (recurso) { s.quien = [recurso.id]; return; }
      const fijas = (linea?.maquinas || []).map((m) => m.id);
      s.quien = [...new Set([...ultimos().map((r) => r.id), ...fijas])];
    }
    quienInicial();
    const nombreRec = (id) => estado.datos.recursos.find((r) => r.id === id)?.nombre || ultimos().find((r) => r.id === id)?.nombre || `#${id}`;

    // quien va y a esa hora ya está en otra tarea: se le parte (marcado de entrada: un hueco encima de alguien ocupado es una interrupción)
    const van = () => (recurso ? [recurso.id, ...s.acomp] : s.quien);
    const choques = () => van().filter((id) => estado.datos.recursos.find((r) => r.id === id)?.tipo === 'operario').map((id) => ({ id,
      usos: fechas.flatMap((f) => ocupaciones(id, f, 0)).filter((o) => o.desde < s.fin && s.ini < o.hasta && !bloqueado(o.x) && !(s.modo === 'alargar' && o.x.tarea_id === s.tareaId)) })).filter((x) => x.usos.length);

    function calculo() {
      const d = dur();
      if (s.modo === 'alargar') {
        const t = tSel(); if (!t) return null;
        const b = Math.min(bolsaDe(t), d);
        return { bolsa: b, extra: +(d - b).toFixed(2), total: +(t.planificadas + d).toFixed(2), est: t.duracion_h };
      }
      const est = s.estimada === '' ? d : Number(String(s.estimada).replace(',', '.')) || 0;
      const b = Math.min(est, d);
      return { bolsa: b, extra: +(d - b).toFixed(2), total: d, est };
    }

    function pintar() {
      let c;
      const proyectos = op.proyectos;
      // partida: '' = todas (o sin elegir) · '0' = las OTs sueltas, sin partida
      const partidas = s.proyecto ? (op.partidas || []).filter((x) => String(x.proyecto_id) === s.proyecto) : [];
      const deProy = op.ordenes.filter((o) => !s.proyecto || String(o.proyecto_id) === s.proyecto);
      const enPartida = (x) => !partidas.length || s.partida === '' || String(x.partida_id || 0) === s.partida;
      const ordenes = deProy.filter(enPartida);
      const nomPart = (x) => `${x.codigo ? `${x.codigo} · ` : ''}${x.nombre}`;
      const partDe = (id) => (op.partidas || []).find((x) => x.id === id);
      const qq = s.buscar.toLowerCase();
      const tareas = op.tareas.filter((t) => (!s.proyecto || String(t.proyecto_id) === s.proyecto) && enPartida(t)
        && (!qq || `${t.codigo} ${t.nombre} ${partDe(t.partida_id)?.nombre || ''}`.toLowerCase().includes(qq)));
      // la tarea elegida tiene que estar entre las que se ven (al cambiar de proyecto o al buscar)
      if (s.modo === 'alargar' && !tareas.some((t) => t.id === s.tareaId)) { s.tareaId = tareas[0]?.id || null; quienInicial(); }
      const selProy = el('select', { 'aria-label': 'Proyecto', onchange: (e) => { s.proyecto = e.target.value; s.partida = ''; s.orden = ''; pintar(); } },
        op.de_obra ? null : el('option', { value: '' }, s.modo === 'alargar' ? 'Todos los proyectos' : 'Elige el proyecto…'),
        proyectos.map((p) => el('option', { value: p.id, selected: String(p.id) === s.proyecto }, `${p.codigo} · ${p.alias || p.nombre}`)));
      const sueltas = deProy.some((o) => !o.partida_id);
      const selPart = partidas.length ? el('select', { 'aria-label': 'Partida', onchange: (e) => {
        s.partida = e.target.value; const quedan = deProy.filter(enPartida);
        if (!quedan.some((o) => String(o.id) === s.orden)) s.orden = s.partida !== '' && quedan.length === 1 ? String(quedan[0].id) : '';   // si solo hay una OT, esa
        pintar();
      } },
        el('option', { value: '' }, s.modo === 'ot' ? 'Elige la partida…' : 'Todas las partidas'),
        partidas.map((x) => el('option', { value: x.id, selected: String(x.id) === s.partida }, nomPart(x))),
        s.modo === 'ot' || sueltas ? el('option', { value: '0', selected: s.partida === '0' }, 'Sin partida') : null) : null;
      // con todas las partidas a la vista, las OTs van agrupadas por la suya
      const opOT = (o) => el('option', { value: o.id, selected: String(o.id) === s.orden }, `${o.codigo} ${o.titulo || ''}`);
      const opsOT = partidas.length && s.partida === '' ? [...partidas, { id: null, nombre: 'Sin partida' }].map((x) => {
        const suyas = ordenes.filter((o) => (o.partida_id || null) === x.id); return suyas.length ? el('optgroup', { label: nomPart(x) }, suyas.map(opOT)) : null;
      }) : ordenes.map(opOT);
      const seg = (k, txt) => el('button', { type: 'button', class: s.modo === k ? 'activo' : '', 'aria-pressed': s.modo === k ? 'true' : 'false',
        onclick: () => { s.modo = k; quienInicial(); pintar(); } }, txt);
      const campo = (txt, ...hijos) => el('label', { class: 'hc-campo' }, el('span', {}, txt), ...hijos);
      const hora = (k, txt) => campo(txt, el('input', { type: 'time', step: 900, value: hhmm(s[k]),
        onchange: (e) => { const h = aHora(e.target.value); if (Number.isFinite(h)) { s[k] = Math.round(h / PASO) * PASO; moverMarca(); pintar(); } } }));

      c = calculo();
      let cuerpo;
      if (s.modo === 'alargar') {
        cuerpo = [
          selPart ? el('div', { class: 'hc-dos' }, campo(op.de_obra ? 'Proyecto (los de esta obra)' : 'Proyecto', selProy), campo('Partida', selPart))
            : campo(op.de_obra ? 'Proyecto (solo los de esta obra)' : 'Proyecto', selProy),
          el('div', { class: 'hc-campo' }, el('span', {}, recurso ? `Primero, lo que ${recurso.nombre.split(' ')[0]} tiene esta semana` : 'Tarea · primero las que están en curso'),
            el('input', { type: 'search', placeholder: 'Buscar tarea…', value: s.buscar, 'aria-label': 'Buscar tarea',
              oninput: (e) => { s.buscar = e.target.value; pintar(); const i = dlg.querySelector('.hc-buscar'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, class: 'hc-buscar' }),
            el('div', { class: 'hc-tareas', role: 'radiogroup' }, tareas.length ? tareas.slice(0, 40).map((t) => {
              const b = bolsaDe(t);
              return el('label', { class: `hc-tarea${t.id === s.tareaId ? ' sel' : ''}` },
                el('input', { type: 'radio', name: 'hc-t', checked: t.id === s.tareaId, onchange: () => { s.tareaId = t.id; quienInicial(); pintar(); } }),
                el('span', {}, el('b', { class: 'hc-cod' }, t.codigo || ''), ` ${t.nombre}`,
                  el('small', {}, `${{ en_curso: 'En curso', hecha: 'Terminada · se reabre al alargarla' }[t.estado] || 'Pendiente'} · ${nTxt(t.planificadas)} h planificadas de ${nTxt(t.duracion_h)} h${t.suya ? ' · suya' : ''}${t.partida_id && s.partida === '' && partDe(t.partida_id) ? ` · ${nomPart(partDe(t.partida_id))}` : ''}`)),
                el('span', { class: b > 0 ? 'hc-bolsa ok' : 'hc-bolsa nada' }, `bolsa ${nTxt(b)} h`));
            }) : el('p', { class: 'ayuda' }, 'No hay tareas abiertas aquí: crea una con «Tarea nueva».'))),
        ];
      } else {
        cuerpo = [
          selPart ? el('div', { class: 'hc-dos' }, campo('Proyecto', selProy), campo('Partida', selPart)) : null,
          el('div', { class: selPart ? '' : 'hc-dos' }, selPart ? null : campo('Proyecto', selProy),
            s.modo === 'nueva'
              ? campo('OT', el('select', { 'aria-label': 'OT', onchange: (e) => { s.orden = e.target.value; } },
                el('option', { value: '' }, 'Elige la OT…'), opsOT))
              : campo('Título de la OT nueva', el('input', { type: 'text', value: s.otTitulo, placeholder: 'p. ej. Retoques y ajustes', oninput: (e) => { s.otTitulo = e.target.value; } }))),
          el('div', { class: 'hc-dos' },
            campo('Nombre de la tarea', el('input', { type: 'text', value: s.nombre, placeholder: 'p. ej. Corte de pletinas', oninput: (e) => { s.nombre = e.target.value; } })),
            campo('Horas estimadas', el('input', { type: 'number', min: 0.25, step: 0.25, value: s.estimada, placeholder: nTxt(dur()),
              onchange: (e) => { s.estimada = e.target.value; pintar(); } }))),
        ];
      }

      const donde = recurso ? campo('Dónde', el('select', { 'aria-label': 'Área', onchange: (e) => { s.lineaId = Number(e.target.value) || null; } },
        el('option', { value: '' }, s.modo === 'alargar' ? 'El área de la tarea' : 'Elige el área…'),
        estado.datos.lineas.map((l) => el('option', { value: l.id, selected: l.id === s.lineaId }, l.nombre)))) : null;

      const caja = c ? (c.extra > 0
        ? el('div', { class: 'hc-cuenta' }, el('div', { class: 'hc-verde' }, el('small', {}, 'De la bolsa'), el('b', {}, `${nTxt(c.bolsa)} h`)),
          el('div', { class: 'hc-naranja' }, el('small', {}, 'Extra sobre lo estimado'), el('b', {}, `+${nTxt(c.extra)} h`),
            s.modo === 'alargar' ? el('small', {}, `quedará en ${nTxt(c.total)} h de ${nTxt(c.est)} h estimadas`) : null))
        : el('div', { class: 'hc-cuenta' }, el('div', { class: 'hc-verde' }, el('b', {}, `${nTxt(c.bolsa)} h de la bolsa`), el('small', {}, 'ya estaba estimado: no es extra')))) : null;

      const motivos = c && c.extra > 0 ? el('div', { class: 'hc-campo' }, el('span', {}, '¿Por qué hace falta más? (sale en el rendimiento)'),
        el('div', { class: 'hc-chips' }, Object.entries(op.motivos).map(([k, txt]) => el('button', { type: 'button', class: s.motivo === k ? 'activo' : '',
          'aria-pressed': s.motivo === k ? 'true' : 'false', onclick: () => { s.motivo = k; pintar(); } }, txt))),
        el('input', { type: 'text', value: s.nota, placeholder: 'Nota (opcional)', 'aria-label': 'Nota', oninput: (e) => { s.nota = e.target.value; } })) : null;

      const libres = estado.datos.recursos.filter((r) => r.activo && !s.quien.includes(r.id));
      const quien = recurso
        ? el('div', { class: 'hc-campo' }, el('span', {}, 'Quién'),
          el('div', { class: 'hc-chips' }, el('span', { class: 'hc-persona fija' }, recurso.nombre)),
          ultimos().filter((r) => r.id !== recurso.id).length ? el('div', { class: 'hc-acomp' }, el('small', {}, 'Le acompañaron en el último tramo:'),
            ultimos().filter((r) => r.id !== recurso.id).map((r) => el('label', {}, el('input', { type: 'checkbox', checked: s.acomp.has(r.id),
              onchange: (e) => { if (e.target.checked) s.acomp.add(r.id); else s.acomp.delete(r.id); pintar(); } }), ` ${r.nombre} `, el('small', {}, '· incluir también')))) : null)
        : el('div', { class: 'hc-campo' }, el('span', {}, s.modo === 'alargar' ? 'Quién · los del último tramo' : 'Quién'),
          el('div', { class: 'hc-chips' }, s.quien.map((id) => el('span', { class: 'hc-persona' }, nombreRec(id),
            el('button', { type: 'button', 'aria-label': `Quitar ${nombreRec(id)}`, onclick: () => { s.quien = s.quien.filter((x) => x !== id); pintar(); } }, '✕'))),
          el('select', { 'aria-label': 'Añadir persona o máquina', onchange: (e) => { const v = Number(e.target.value); if (v) { s.quien.push(v); pintar(); } } },
            el('option', { value: '' }, '+ Añadir'), ['operario', 'maquina'].map((tipo) => el('optgroup', { label: tipo === 'operario' ? 'Personas' : 'Máquinas y vehículos' },
              libres.filter((r) => r.tipo === tipo).map((r) => el('option', { value: r.id }, r.nombre)))))));

      const ch = durDia() >= PASO ? choques() : [];
      const partir = ch.length ? el('div', { class: 'hc-partir' }, ch.map(({ id, usos }) => el('label', {},
        el('input', { type: 'checkbox', checked: !s.noPartir.has(id), onchange: (e) => { if (e.target.checked) s.noPartir.delete(id); else s.noPartir.add(id); pintar(); } }),
        el('span', {}, el('b', {}, s.noPartir.has(id) ? `⚠ ${nombreRec(id)} quedará en dos sitios a la vez` : `✂️ Partir lo que está haciendo ${nombreRec(id)}`),
          usos.slice(0, 4).map((o) => { const t = tarea(o.x.tarea_id); const c0 = textoCorte(o.x, { asignados: [], hora_inicio: s.ini, duracion_h: durDia() }, id);
            return el('small', {}, `${t?.codigo || ''} ${recorta(t?.nombre || '', 34)} (${fechas.length > 1 ? `${ddmm(o.x.fecha)} ` : ''}${hhmm(o.desde)}–${hhmm(o.hasta)})${s.noPartir.has(id) ? '' : `: ${c0.txt}`}`); }))))) : null;

      dlg.replaceChildren(el('form', { method: 'dialog', class: 'hc', onsubmit: (e) => { e.preventDefault(); crear(); } },
        el('div', { class: 'hc-cab' }, el('b', {}, `Hueco nuevo${recurso ? ` · ${recurso.nombre}` : ''}`),
          el('button', { type: 'button', class: 'ghost mini', 'aria-label': 'Cerrar', onclick: cerrar }, '✕'),
          el('small', {}, `${fechas.length > 1 ? `${fechaCorta(fechas[0])} – ${fechaCorta(fechas[fechas.length - 1])} · ${fechas.length} días` : fechaCorta(fechas[0])} · ${linea ? linea.nombre : 'vista por operarios'}`)),
        el('div', { class: 'hc-cuerpo' },
          el('div', { class: 'hc-horas' }, hora('ini', 'Empieza'), hora('fin', 'Acaba'), el('span', { class: 'ayuda' }, fechas.length > 1
            ? `= ${durTxt(durDia())} cada día × ${fechas.length} días = ${durTxt(dur())}` : `= ${durTxt(dur())} · si lo cambias, el hueco se mueve`)),
          el('div', { class: 'hc-seg' }, seg('alargar', 'Alargar una tarea'), seg('nueva', 'Tarea nueva en una OT'), seg('ot', 'OT nueva')),
          ...cuerpo, donde, caja, motivos, quien, partir),
        el('div', { class: 'hc-pie' }, el('button', { type: 'button', onclick: cerrar }, 'Cancelar'),
          el('button', { type: 'submit', class: 'primario', disabled: durDia() < PASO }, fechas.length > 1 ? `Crear ${fechas.length} tramos (${durTxt(dur())})` : `Crear tramo de ${durTxt(dur())}`))));
    }
    function moverMarca() {
      if (!marca) return;
      marca.style.left = pct(Math.min(s.ini, s.fin));
      marca.style.width = `${(Math.abs(s.fin - s.ini) / SPAN()) * 100}%`;
      marca.firstChild.textContent = `${hhmm(s.ini)}–${hhmm(s.fin)} · ${durTxt(durDia())}`;
    }
    async function crear() {
      const c = calculo();
      if (s.modo === 'alargar' && !s.tareaId) return toast('Elige la tarea', true);
      if (s.modo !== 'alargar' && !s.nombre.trim()) return toast('Escribe el nombre de la tarea', true);
      if (s.modo === 'nueva' && !s.orden) return toast('Elige la OT', true);
      if (s.modo === 'ot' && (!s.proyecto || !s.otTitulo.trim())) return toast('Elige el proyecto y escribe el título de la OT', true);
      if (s.modo === 'ot' && s.partida === '' && (op.partidas || []).some((x) => String(x.proyecto_id) === s.proyecto)) return toast('Elige la partida (o «Sin partida»)', true);
      if (c && c.extra > 0 && !s.motivo) return toast('Elige por qué hace falta más tiempo', true);
      const recursos = recurso ? [recurso.id, ...s.acomp] : s.quien;
      const cuerpo = {
        fecha: fechas[0], fechas, hora_inicio: s.ini, hora_fin: s.fin, linea_id: s.lineaId, recursos, partir: choques().map((x) => x.id).filter((id) => !s.noPartir.has(id)), motivo: s.motivo || null, nota: s.nota || null,
        ...(s.modo === 'alargar' ? { tarea_id: s.tareaId } : { tarea_nombre: s.nombre.trim(), estimada_h: s.estimada === '' ? null : s.estimada,
          ...(s.modo === 'nueva' ? { orden_id: Number(s.orden) } : { proyecto_id: Number(s.proyecto), partida_id: Number(s.partida) || null, ot_titulo: s.otTitulo.trim() }) }),
      };
      cerrar();
      await accion(async () => {
        const r = await api('POST', '/api/cuadrante/hueco', cuerpo);
        estado.sel = { tipo: 'tramo', id: r.tramo.id };
        return [fechas.length > 1 ? `${fechas.length} tramos creados (${durTxt(dur())})` : `Tramo de ${durTxt(dur())} creado`, r.extra > 0 ? `+${nTxt(r.extra)} h sobre lo estimado` : null,
          r.ot_creada ? 'con OT nueva' : r.tarea_creada ? 'con tarea nueva' : null, r.reabierta ? 'tarea reabierta' : null, ...(r.partidos || [])].filter(Boolean).join(' · ');
      });
    }
    pintar();
    dlg.showModal();
  }

  /* ---------- vistas semana y mes ---------- */
  // Semana: columnas lunes–domingo, filas = áreas u operarios (igual que la vista día).
  // Mes: cuadrícula por semanas con su número (ISO). En las dos, cada tramo es una ficha que se
  // arrastra a otro día (conserva la hora) y una tarea del panel derecho se suelta en un día:
  // se planifica en el primer hueco libre de la jornada.
  const hoyEs = (iso) => iso === hoyISO();

  function irAPeriodo(periodo, fecha) {
    estado.periodo = periodo;
    estado.fecha = fecha;
    guardarPref('periodo', periodo);
    cargar();
  }

  function cabeceraDia(f, attrs = {}) {
    return el('button', {
      type: 'button', class: `dia-cab${hoyEs(f) ? ' hoy' : ''}${esFinde(f) ? ' finde' : ''}${festivoDe(f) ? ' festivo' : ''}`,
      title: `${festivoDe(f) ? `Festivo: ${festivoDe(f).nombre}\n` : ''}Abrir este día en la vista día`, onclick: () => irAPeriodo('dia', f), ...attrs,
    }, diaCerrado(f) ? el('span', { class: 'dia-cerrado', title: 'Parte cerrado' }, '🔒 ') : null, fechaCorta(f), festivoDe(f) ? el('span', { class: 'fest-nom' }, festivoDe(f).nombre) : null);
  }

  function chipTramo(tr, r = null, { compacto = false } = {}) {
    const t = tarea(tr.tarea_id);
    const ini = r ? r.desde : tr.hora_inicio;
    const fin = r ? r.hasta : tr.hora_inicio + tr.duracion_h;
    const confs = conflictosDe(tr.id).filter((c) => !c.leve);
    const sel = estado.sel?.tipo === 'tramo' && estado.sel.id === tr.id;
    const hermano = !sel && estado.sel && (estado.sel.tipo === 'tarea' ? estado.sel.id : tramo(estado.sel.id)?.tarea_id) === t.id;
    const area = estado.datos.lineas.find((l) => l.id === tr.linea_id)?.nombre || 'sin área';
    const gente = operariosDe(tr).map((x) => x.nombre).join(', ');
    const editar = puedeEditar() && !bloqueado(tr);
    const c = el('div', {
      class: `chip-tr${confs.length ? ' conflicto' : ''}${sel ? ' sel' : ''}${hermano ? ' hermano' : ''}${t.estado === 'hecha' ? ' hecha' : ''}${r === undefined ? ' sin-op' : ''}${window.s360Plan?.sale(tr.id, r?.id) ? ' plan-sale' : ''}`,
      draggable: puedeEditar() ? 'true' : 'false', tabindex: '0', role: 'button', 'data-tramo': tr.id, 'data-ot': t.orden_id,
      'data-buscar': `${t.codigo || ''} ${t.orden_codigo} ${t.orden_codigo_antiguo || ''} ${t.orden_titulo} ${t.nombre} ${tr.asignados.map((x) => x.nombre).join(' ')} ${t.proyecto || ''} ${t.cliente || ''} ${area}`.toLowerCase(),
      title: `${t.codigo || ''} ${t.nombre} · ${hhmm(ini)}–${hhmm(fin)} · ${durTxt(fin - ini)}\n${contextoTxt(t)}\n${area}${gente ? ` · ${gente}` : t.proveedor_id ? ` · lo hace ${t.proveedor}` : ' · sin operarios'}`
        + (confs.length ? `\n⚠ ${confs.map((x) => x.mensaje).join('\n⚠ ')}` : '')
        + (editar ? '\nArrástralo a otro día (conserva la hora)' : bloqueado(tr) ? `\n🔒 ${tr.cierre ? 'Cerrado en el parte' : 'Parte del día cerrado'}: no se mueve` : ''),
      onclick: () => seleccionar({ tipo: 'tramo', id: tr.id }),
      onkeydown: (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); seleccionar({ tipo: 'tramo', id: tr.id }); } },
      ondragstart: (ev) => {
        if (avisarBloqueo(ev, tr)) return;
        estado.arrastre = { tipo: 'tramo', id: tr.id, recurso: r ? r.id : null };
        ev.dataTransfer.setData(MIME_TRAMO, String(tr.id));
        ev.dataTransfer.effectAllowed = 'move';
      },
      ondragend: finArrastre,
    },
      compacto
        ? el('span', { class: 'ct-tit' }, marcaCierre(tr), iconoExt(t), el('span', { class: 'ct-hora' }, hhmm(ini)), ' ', conCodigo(t), ` ${t.nombre}`, iconoMat(t, tr.fecha))
        : el('span', { class: 'ct-tit dos' }, marcaCierre(tr), iconoExt(t), conCodigo(t), ` ${t.nombre}`),
      compacto ? null : el('span', { class: 'ct-sub' }, `${hhmm(ini)} · ${durTxt(fin - ini)} · `,
        estado.vista === 'operarios' && r !== null ? area : gente || (t.proveedor_id ? `lo hace ${t.proveedor}` : 'sin operarios')),
      ...(compacto ? [] : lineasContexto(t).map((l) => el('span', { class: 'ct-sub ct-ctx' }, ...l))),
      compacto ? null : (() => { const m = iconoMat(t, tr.fecha); return m ? el('span', { class: 'ct-mat' }, m) : null; })(),
    );
    c.style.setProperty('--c', t.orden_color);
    return c;
  }

  // Primera hora libre de un día en un área o para un operario (null si la jornada está llena)
  function hueco(fecha, { lineaId = null, recursoId = null }) {
    let fin = J().inicio;
    for (const tr of estado.datos.tramos) {
      if (tr.fecha !== fecha) continue;
      if (lineaId && tr.linea_id === lineaId) fin = Math.max(fin, tr.hora_inicio + tr.duracion_h);
      if (recursoId) for (const r of tr.asignados) if (r.id === recursoId) fin = Math.max(fin, r.hasta);
    }
    fin = Math.ceil(fin / PASO - 1e-9) * PASO;
    return fin < J().fin ? fin : null;
  }

  // Soltar en una celda (día): modo 'area' | 'operario' | 'mes'
  function prepararDropCelda(celda, { fecha, modo, lineaId = null, recurso = null }) {
    const valido = () => {
      const a = estado.arrastre;
      if (!a || (a.tipo !== 'tarea' && a.tipo !== 'tramo' && a.tipo !== 'grupo')) return false;
      if (modo === 'operario' && !recurso) return false;
      return true;
    };
    celda.addEventListener('dragover', (ev) => {
      if (grupoArrastrado) return;   // se está reordenando un departamento
      if (!valido()) return;
      ev.preventDefault();
      ev.dataTransfer.dropEffect = 'move';
      celda.classList.add('drop');
    });
    celda.addEventListener('dragleave', (ev) => { if (!celda.contains(ev.relatedTarget)) celda.classList.remove('drop'); });
    celda.addEventListener('drop', async (ev) => {
      if (!valido()) return;
      ev.preventDefault();
      celda.classList.remove('drop');
      const a = estado.arrastre;

      if (a.tipo === 'tarea') {
        const t = tarea(a.id);
        const linea = modo === 'area' ? lineaId : modo === 'mes' ? t.linea_id : null;
        if (modo === 'mes' && !linea) return toast('La tarea no tiene área por defecto: suéltala en la vista semana (Áreas) o asígnale un área en Proyectos y OTs', true);
        const h = hueco(fecha, modo === 'operario' ? { recursoId: recurso.id } : { lineaId: linea });
        if (h == null) return toast(`El ${fechaCorta(fecha)} ya está lleno hasta el fin de jornada: ábrelo en la vista día para usar horas extra`, true);
        await accion(async () => {
          const r = await api('POST', `/api/tareas/${a.id}/tramos`,
            { fecha, hora_inicio: h, ...(modo === 'operario' ? { recurso_id: recurso.id } : { linea_id: linea }) });
          estado.sel = { tipo: 'tramo', id: r.tramo.id };
          return `Planificada el ${fechaCorta(fecha)} a las ${hhmm(h)} · ${durTxt(r.tramo.duracion_h)}`
            + (r.pendientes > 0 ? ` · quedan ${durTxt(r.pendientes)} por planificar` : '');
        });
        return;
      }

      // mover una línea entera (un proyecto ese día): todos sus tramos al día soltado (y a la otra persona, si se cambia)
      if (a.tipo === 'grupo') {
        const trs = a.ids.map(tramo).filter(Boolean);
        const otra = modo === 'operario' && a.recurso && a.recurso !== recurso.id;
        if (!trs.length || (!otra && trs.every((tr) => tr.fecha === fecha))) return;
        await accion(async () => {
          for (const tr of trs) {
            if (otra && !tr.asignados.some((x) => x.id === recurso.id)) await api('PATCH', `/api/tramos/${tr.id}/asignaciones/${a.recurso}`, { recurso_id: recurso.id });
            if (tr.fecha !== fecha) await api('PATCH', `/api/tramos/${tr.id}`, { fecha });
          }
          return [`${trs.length} tarea${trs.length > 1 ? 's' : ''} movida${trs.length > 1 ? 's' : ''} al ${fechaCorta(fecha)}`,
            otra ? `pasadas a ${recurso.nombre}` : null,
            a.bloqueados ? `${a.bloqueados} cerrada${a.bloqueados > 1 ? 's' : ''} en el parte se queda${a.bloqueados > 1 ? 'n' : ''} donde estaba${a.bloqueados > 1 ? 'n' : ''}` : null].filter(Boolean).join(' · ');
        });
        for (const id of new Set(trs.map((tr) => tr.tarea_id))) await revisarCadena(id);
        return;
      }

      // mover un tramo: a otro día (y otra área / otro operario en la vista semana)
      const tr = tramo(a.id);
      if (!tr) return;
      estado.sel = { tipo: 'tramo', id: tr.id };
      const cambios = {};
      if (fecha !== tr.fecha) cambios.fecha = fecha;
      if (modo === 'area' && lineaId !== tr.linea_id) cambios.linea_id = lineaId;
      const otraPersona = modo === 'operario' && a.recurso !== recurso.id;
      if (!Object.keys(cambios).length && !otraPersona) return;
      if (otraPersona && tr.asignados.some((x) => x.id === recurso.id)) {
        if (!Object.keys(cambios).length) return toast(`${recurso.nombre} ya está en ese tramo`);
      }
      await accion(async () => {
        if (otraPersona && !tr.asignados.some((x) => x.id === recurso.id)) {
          if (a.recurso) await api('PATCH', `/api/tramos/${tr.id}/asignaciones/${a.recurso}`, { recurso_id: recurso.id });
          else await api('POST', `/api/tramos/${tr.id}/asignaciones`, { recurso_id: recurso.id });
        }
        if (Object.keys(cambios).length) await api('PATCH', `/api/tramos/${tr.id}`, cambios);
        return [cambios.fecha ? `Movido al ${fechaCorta(fecha)} (${hhmm(tr.hora_inicio)})` : null,
          otraPersona ? `pasado a ${recurso.nombre}` : null,
          cambios.linea_id ? `área ${estado.datos.lineas.find((l) => l.id === lineaId)?.nombre}` : null].filter(Boolean).join(' · ');
      });
      if (otraPersona) await revisarChoque(tr.id, recurso.id);
      if (cambios.fecha) await revisarCadena(tr.tarea_id);
    });
  }

  /* ---------- Agrupar por proyecto (semana plegada y mes) ---------- */
  // Un operario plegado muestra en cada día una línea por proyecto (cuántas tareas, horas, franja y cómo fue cada una);
  // en el mes, cada día va por proyecto (con las iniciales de quién va) o por operario. La línea se arrastra entera.
  const claveProy = (t) => (t.proyecto_id ? `p${t.proyecto_id}` : `o${t.orden_id}`);
  const tituloProy = (t) => (t.proyecto ? `${t.proyecto}${nombreProy(t) ? ` ${nombreProy(t)}` : ''}` : `OT ${t.orden_codigo} ${t.orden_titulo}`);
  function gruposProyecto(items) {   // items: [{ tr, r? }]
    const m = new Map();
    for (const it of items) {
      const t = tarea(it.tr.tarea_id); if (!t) continue;
      const k = claveProy(t);
      const g = m.get(k) || { clave: k, t, items: [] };
      g.items.push(it); m.set(k, g);
    }
    return [...m.values()];
  }
  // cómo fue un tramo: hecho, no se hizo (cerrado sin horas) o planificado
  const estadoTramo = (tr) => (tr.cierre ? (tr.real_h > 0 ? 'hecho' : 'no') : tarea(tr.tarea_id)?.estado === 'hecha' ? 'hecho' : 'plan');
  function resumenEstados(trs) {
    const n = { hecho: 0, no: 0, plan: 0 };
    trs.forEach((tr) => { n[estadoTramo(tr)] += 1; });
    const partes = [n.hecho ? `${n.hecho} hecha${n.hecho > 1 ? 's' : ''}` : null, n.no ? `${n.no} no se ${n.no > 1 ? 'hicieron' : 'hizo'}` : null,
      n.plan ? `${n.plan} planificada${n.plan > 1 ? 's' : ''}` : null].filter(Boolean);
    return { n, txt: partes.join(' · '), clase: n.no ? 'mal' : n.plan ? '' : 'bien' };
  }
  const iniciales = (nombre) => String(nombre || '?').trim().split(/\s+/).slice(0, 2).map((x) => x[0]).join('').toUpperCase();
  const tonoDe = (id) => (Number(id) * 137) % 360;
  const chipPersona = (r) => el('span', { class: 'ini-op', title: r.nombre, style: `--h:${tonoDe(r.id)}` }, iniciales(r.nombre));
  // arrastrar una línea = mover todos sus tramos (los cerrados en el parte se quedan donde están)
  function arrastreGrupo(ev, trs, recursoId) {
    const movibles = trs.filter((tr) => !bloqueado(tr));
    if (!movibles.length) { avisarBloqueo(ev, trs[0]); return; }
    estado.arrastre = { tipo: 'grupo', ids: movibles.map((tr) => tr.id), recurso: recursoId ?? null, bloqueados: trs.length - movibles.length };
    ev.dataTransfer.setData(MIME_TRAMO, String(movibles[0].id));
    ev.dataTransfer.effectAllowed = 'move';
  }
  const abiertos = new Set();   // líneas desplegadas dentro de un operario plegado (operario|día|proyecto)
  function lineaProyecto(g, { recurso = null, fecha, abierto = false, alAbrir }) {
    const trs = g.items.map((x) => x.tr);
    const ini = Math.min(...g.items.map((x) => (x.r ? x.r.desde : x.tr.hora_inicio)));
    const fin = Math.max(...g.items.map((x) => (x.r ? x.r.hasta : x.tr.hora_inicio + x.tr.duracion_h)));
    const h = g.items.reduce((s, x) => s + (x.r ? x.r.hasta - x.r.desde : x.tr.duracion_h), 0);
    const nombres = [...new Set(trs.map((tr) => recorta(tarea(tr.tarea_id)?.nombre || '', 28)))];
    const est = resumenEstados(trs);
    const confs = trs.some((tr) => conflictosDe(tr.id).some((c) => !c.leve));
    const sel = estado.sel?.tipo === 'tramo' && trs.some((tr) => tr.id === estado.sel.id);
    const n = el('div', {
      class: `res-proy${abierto ? ' abierto' : ''}${confs ? ' conflicto' : ''}${sel ? ' sel' : ''}`, tabindex: '0', role: 'button',
      draggable: puedeEditar() ? 'true' : 'false', 'aria-expanded': abierto ? 'true' : 'false',
      'data-buscar': trs.map((tr) => { const t = tarea(tr.tarea_id); return `${t.codigo || ''} ${t.orden_codigo} ${t.nombre} ${t.proyecto || ''} ${t.proyecto_alias || ''} ${t.proyecto_nombre || ''} ${t.cliente || ''}`; }).join(' ').toLowerCase(),
      title: `${tituloProy(g.t)} · ${fechaCorta(fecha)}\n${trs.map((tr) => { const t = tarea(tr.tarea_id); return `${{ hecho: '✓', no: '✕', plan: '·' }[estadoTramo(tr)]} ${hhmm(tr.hora_inicio)} ${t.codigo || ''} ${t.nombre}`; }).join('\n')}`
        + `\nClic: ${abierto ? 'plegar' : 'ver sus tareas'}${puedeEditar() ? ' · Arrástrala: mueve todas sus tareas de este día' : ''}`,
      onclick: alAbrir,
      onkeydown: (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); alAbrir(); } },
      ondragstart: (ev) => arrastreGrupo(ev, trs, recurso?.id),
      ondragend: finArrastre,
    },
      el('div', { class: 'rp-cab' }, el('b', {}, tituloProy(g.t)), el('span', { class: 'rp-h' }, durTxt(+h.toFixed(2)))),
      el('div', { class: 'rp-sub' }, `${trs.length} tarea${trs.length > 1 ? 's' : ''} · ${hhmm(ini)}–${hhmm(fin)}`),
      el('div', { class: 'rp-nom' }, nombres.join(', ')),
      el('div', { class: 'rp-barra', 'aria-hidden': 'true' }, trs.map((tr) => el('span', { class: `s-${estadoTramo(tr)}` }))),
      el('div', { class: `rp-est ${est.clase}` }, est.txt));
    n.style.setProperty('--c', g.t.orden_color);
    return n;
  }

  // Operarios plegados en la semana: lo elegido a mano manda; si no, «auto» pliega a quien tenga un día con más de 3 tareas
  const AUTO_PLEGAR = 3;
  const opPlegados = () => { try { return JSON.parse(leerPref('op_plegado', '{}')) || {}; } catch { return {}; } };
  const autoPlegar = () => leerPref('op_auto', '1') === '1';
  function plegarOperario(id, plegar) {
    const m = opPlegados();
    if (plegar === null) delete m[id]; else m[id] = plegar ? 'p' : 'd';
    guardarPref('op_plegado', JSON.stringify(m));
    pintar();
  }
  function barraPlegar(operarios) {
    const todos = (v) => { const m = {}; operarios.forEach((o) => { m[o.id] = v; }); guardarPref('op_plegado', JSON.stringify(m)); pintar(); };
    const auto = el('input', { type: 'checkbox', checked: autoPlegar(), onchange: (ev) => { guardarPref('op_auto', ev.target.checked ? '1' : '0'); guardarPref('op_plegado', '{}'); pintar(); } });
    return [
      el('button', { type: 'button', class: 'ghost', title: 'Plegar a todos los operarios: una línea por proyecto y día', onclick: () => todos('p') }, '▸ Plegar'),
      el('button', { type: 'button', class: 'ghost', title: 'Desplegar a todos: cada tarea por separado', onclick: () => todos('d') }, '▾ Desplegar'),
      el('label', { class: 'plg-auto', title: `Pliega solo a quien tenga algún día con más de ${AUTO_PLEGAR} tareas. Al marcarlo se olvida lo plegado a mano.` }, auto, ' Auto')];
  }

  function pintarSemana() {
    const dias = diasEntre(...rangoCarga());
    const { semana } = semanaISO(dias[0]);
    $('#cal-head').replaceChildren(
      el('div', { class: 'sem-num', title: `Semana ${semana} del año (ISO)` }, `S${semana}`),
      ...dias.map((f) => cabeceraDia(f)));

    const tramosDe = (f, filtro) => estado.datos.tramos.filter((tr) => tr.fecha === f && filtro(tr))
      .sort((a, b) => a.hora_inicio - b.hora_inicio || a.id - b.id);
    const filaSemana = (nombre, sub, clase, celdas) =>
      el('div', { class: `fila-sem ${clase}` }, el('div', { class: 'fila-nombre' }, ...nombre, sub ? el('span', { class: 'ubic' }, sub) : null), ...celdas);
    const celda = (f, hijos, pie, opts) => {
      const c = el('div', { class: `celda${hoyEs(f) ? ' hoy' : ''}${esFinde(f) ? ' finde' : ''}${festivoDe(f) ? ' festivo' : ''}${opts.ausencia ? ' ausente' : ''}` },
        opts.ausencia ? el('div', { class: 'aus-chip', title: `${opts.recurso.nombre} está ${opts.ausencia.texto}${opts.ausencia.notas ? ` · ${opts.ausencia.notas}` : ''}` }, ausTexto(opts.ausencia)) : null,
        ...hijos,
        pie ? el('div', { class: `celda-pie${pie.clase ? ` ${pie.clase}` : ''}` }, pie.txt) : null);
      prepararDropCelda(c, { fecha: f, ...opts });
      if (opts.modo === 'area' && opts.lineaId) prepararDibujoSemana(c, { fecha: f, linea: estado.datos.lineas.find((l) => l.id === opts.lineaId) });
      else if (opts.modo === 'operario' && opts.recurso) prepararDibujoSemana(c, { fecha: f, recurso: opts.recurso });
      return c;
    };

    let filas;
    if (estado.vista === 'pizarra') {
      $('#cal-body').replaceChildren(...pizarra(dias, celda, filaSemana));
      return;
    }
    if (estado.vista === 'operarios') {
      const operarios = estado.datos.recursos.filter((r) => r.tipo === 'operario');
      const elegidos = opPlegados();
      filas = operarios.map((o) => {
        let total = 0;
        const porDia = dias.map((f) => tramosDe(f, (tr) => tr.asignados.some((r) => r.id === o.id))
          .map((tr) => ({ tr, r: tr.asignados.find((x) => x.id === o.id) }))
          .sort((a, b) => a.r.desde - b.r.desde));
        const auto = autoPlegar() && porDia.some((u) => u.length > AUTO_PLEGAR);
        const plegado = elegidos[o.id] ? elegidos[o.id] === 'p' : auto;
        const nTareas = porDia.reduce((s, u) => s + u.length, 0);
        const celdas = dias.map((f, i) => {
          const usos = porDia[i];
          const h = usos.reduce((s, u) => s + (u.r.hasta - u.r.desde), 0);
          total += h;
          const fantasmas = window.s360Plan?.fantasmas(o.id, f) || [];   // ✨ lo que propone el Planificador
          const hechos = fueraPlanDe(o.id, f).map((g) => el('button', { type: 'button', class: 'chip-real', onclick: () => dialogoFuera(g),
            title: `Hecho fuera del plan · ${hhmm(g.desde)}–${hhmm(g.hasta)}\n${txtFuera(g)}` }, `${icoFuera(g)} ${hhmm(g.desde)}–${hhmm(g.hasta)} ${g.notas || g.que}`));
          hechos.unshift(...reunionesDe(o.id, f).map((g) => el('button', { type: 'button', class: `chip-real chip-reunion${g.corte === 'pendiente' ? ' pendiente' : ''}`, onclick: () => abrirReunion(g), title: titReunion(g) }, `${g.corte === 'pendiente' ? '⏳ ' : ''}${g.icono} ${hhmm(g.desde)}–${hhmm(g.hasta)} ${g.titulo}`)));
          const hijos = !plegado ? [...usos.map((u) => chipTramo(u.tr, u.r)), ...hechos, ...fantasmas] : [...hechos, ...fantasmas, ...gruposProyecto(usos).flatMap((g) => {
            const k = `${o.id}|${f}|${g.clave}`;
            const abierto = abiertos.has(k);
            const cab = lineaProyecto(g, { recurso: o, fecha: f, abierto, alAbrir: () => { if (abiertos.has(k)) abiertos.delete(k); else abiertos.add(k); pintar(); } });
            return abierto ? [cab, ...g.items.map((u) => chipTramo(u.tr, u.r))] : [cab];
          })];
          return celda(f, hijos,
            h ? { txt: `${durTxt(+h.toFixed(2))}/${J().horas}h`, clase: h > J().horas ? 'sobrecarga' : '' } : null,
            { modo: 'operario', recurso: o, ausencia: ausenciasDe(o.id, f)[0] });
        });
        const flecha = el('button', {
          type: 'button', class: 'ghost plg-op', 'aria-expanded': plegado ? 'false' : 'true',
          'aria-label': `${plegado ? 'Desplegar' : 'Plegar'} a ${o.nombre}`, title: plegado ? 'Desplegar: ver cada tarea' : 'Plegar: una línea por proyecto y día',
          onclick: () => plegarOperario(o.id, !plegado),
        }, plegado ? '▸' : '▾');
        const sub = `${total ? `${durTxt(+total.toFixed(2))} en la semana` : 'libre'}${plegado && nTareas ? ` · plegado · ${nTareas} tarea${nTareas > 1 ? 's' : ''}${!elegidos[o.id] ? ' (auto)' : ''}` : ''}`;
        return filaSemana([flecha, nombreOperario(o)], sub, plegado ? 'plegada' : '', celdas);
      });
      if (operarios.length) $('#plegar-sel').replaceChildren(...barraPlegar(operarios));
      const sinOp = estado.datos.tramos.filter((tr) => !operariosDe(tr).length);
      if (sinOp.length) {
        filas.push(filaSemana(['Sin operario'], 'arrastra a una persona', 'sin-operario',
          dias.map((f) => celda(f, tramosDe(f, (tr) => !operariosDe(tr).length).map((tr) => chipTramo(tr, undefined)), null, { modo: 'operario' }))));
      }
      if (!operarios.length) filas = [el('p', { class: 'cal-vacio' }, 'No hay operarios dados de alta.')];
    } else {
      filas = conGrupos((linea) => {
        let total = 0;
        const celdas = dias.map((f) => {
          const lista = tramosDe(f, (tr) => tr.linea_id === linea.id);
          const h = lista.reduce((s, tr) => s + tr.duracion_h, 0);
          total += h;
          return celda(f, [...eventosDeLinea(linea.id, f).map((x) => chipEvento(x.e, x.ids)), ...lista.map((tr) => chipTramo(tr))],
            h ? { txt: durTxt(+h.toFixed(2)), clase: h > J().horas ? 'sobrecarga' : '' } : null,
            { modo: 'area', lineaId: linea.id });
        });
        return filaSemana([linea.nombre, etiquetaArea(linea)],
          total ? `${durTxt(+total.toFixed(2))} en la semana` : '', `${linea.activo && !linea.obra_cerrada ? '' : 'inactiva'}${claseObra(linea)}`, celdas);
      });
      if (!estado.datos.lineas.length) filas = [el('p', { class: 'cal-vacio' }, 'No hay áreas de trabajo activas. Crea una con el botón «Áreas de trabajo».')];
      const evs = filtroFilas.trim() ? [] : dias.map(eventosAreas);
      if (evs.flat().length) filas.unshift(filaSemana([tituloEventos(evs.flat())], 'de cualquier área', 'fila-eventos', dias.map((f, i) => el('div', { class: `celda${hoyEs(f) ? ' hoy' : ''}${esFinde(f) ? ' finde' : ''}` }, evs[i].map((e) => chipEvento(e, e.ids))))));
    }
    $('#cal-body').replaceChildren(...filas);
  }

  /* 🧾 Pizarra de la semana: como la pizarra de rotulador de un departamento. Una fila por persona, en cada día solo
     el ALIAS de la obra (si sigue de ayer, con raya), ⚡ si la tarea es de la ruta crítica (no puede retrasarse sin
     retrasar la entrega) y ⛔ en rojo si algo la bloquea. Abajo, lo sin asignar y la lista de bloqueos y ruta crítica. */
  function pizarra(dias, celda, filaSemana) {
    const deps = new Map();
    for (const l of estado.datos.lineas) if (l.departamento_id) deps.set(l.departamento_id, l.departamento);
    const dep = estado.pzDep ?? (Number(leerPref('pizarra_dep', '')) || null);
    const depDeTramo = (tr) => estado.datos.lineas.find((l) => l.id === tr.linea_id)?.departamento_id || null;
    const operarios = estado.datos.recursos.filter((r) => r.tipo === 'operario' && r.activo !== false && (!dep || r.departamento_id === dep));
    const aliasDe = (t) => t.proyecto_alias || t.proyecto || t.orden_titulo || '—';
    const bloqueosDe = (tr) => conflictosDe(tr.id).filter((c) => !c.leve).map((c) => c.mensaje);
    // los tramos de una celda, agrupados por obra (alias)
    const grupos = (lista) => {
      const m = new Map();
      for (const tr of lista) {
        const t = tarea(tr.tarea_id); if (!t) continue;
        const a = aliasDe(t);
        const g = m.get(a) || { alias: a, tramos: [], critica: false, tarde: false, bloqueos: [] };
        g.tramos.push(tr); g.critica ||= !!t.critica; g.tarde ||= t.holgura < 0; g.bloqueos.push(...bloqueosDe(tr));
        m.set(a, g);
      }
      return [...m.values()];
    };
    const item = (g, sigue) => el('button', {
      type: 'button', class: `pzr-item${g.bloqueos.length ? ' bloq' : ''}${g.critica ? ' crit' : ''}${sigue ? ' sigue' : ''}`,
      title: [...g.tramos.map((tr) => { const t = tarea(tr.tarea_id); return `${t.codigo || ''} ${t.nombre} · ${hhmm(tr.hora_inicio)} · ${durTxt(tr.duracion_h)}${t.holgura != null ? ` · holgura ${t.holgura} día(s)` : ''}`; }),
        ...(g.critica ? [g.tarde ? '⚡ Ruta crítica: ya va tarde para la entrega' : '⚡ Ruta crítica: si se retrasa, se retrasa la entrega'] : []),
        ...[...new Set(g.bloqueos)].map((x) => `⛔ ${x}`)].join('\n'),
      onclick: () => seleccionar({ tipo: 'tramo', id: g.tramos[0].id }),
    }, g.bloqueos.length ? '⛔ ' : '', g.critica ? '⚡' : '', sigue ? '— ' : '', g.alias);
    const tramosDia = (f, filtro) => estado.datos.tramos.filter((tr) => tr.fecha === f && filtro(tr)).sort((a, b) => a.hora_inicio - b.hora_inicio);
    const fila = (nombre, sub, clase, filtro, opts) => {
      let previo = new Set();
      const celdas = dias.map((f) => {
        const gs = grupos(tramosDia(f, filtro));
        const reu = opts.recurso ? reunionesDe(opts.recurso.id, f).map((g) => el('button', { type: 'button', class: `chip-real chip-reunion${g.corte === 'pendiente' ? ' pendiente' : ''}`, onclick: () => abrirReunion(g), title: titReunion(g) }, `${g.icono} ${hhmm(g.desde)} ${g.titulo}`)) : [];
        const out = celda(f, [...reu, ...gs.map((g) => item(g, previo.has(g.alias)))], null, opts);
        previo = new Set(gs.map((g) => g.alias));
        return out;
      });
      return filaSemana(nombre, sub, `pzr-fila ${clase}`, celdas);
    };
    const filas = operarios.map((o) => fila([nombreOperario(o)], '', '', (tr) => tr.asignados.some((r) => r.id === o.id), { modo: 'operario', recurso: o, ausencia: undefined }));
    const sinAsignar = (tr) => !operariosDe(tr).length && !tarea(tr.tarea_id)?.proveedor_id && (!dep || depDeTramo(tr) === dep);
    if (estado.datos.tramos.some(sinAsignar)) filas.push(fila(['Sin asignar'], 'arrastra a una persona', 'sin-operario', sinAsignar, { modo: 'operario' }));
    // ⛔ y ⚡ de la semana (de lo de este departamento)
    const enDep = (tr) => !dep || depDeTramo(tr) === dep || tr.asignados.some((r) => operarios.some((o) => o.id === r.id));
    const porTarea = new Map();
    for (const tr of estado.datos.tramos.filter((x) => dias.includes(x.fecha) && enDep(x))) {
      const t = tarea(tr.tarea_id); if (!t || t.estado === 'hecha') continue;
      const b = bloqueosDe(tr);
      if (!b.length && !t.critica) continue;
      const x = porTarea.get(t.id) || { t, tr, bloqueos: new Set() };
      b.forEach((m) => x.bloqueos.add(m)); porTarea.set(t.id, x);
    }
    const lista = [...porTarea.values()].sort((a, b) => (b.bloqueos.size > 0 && b.t.critica) - (a.bloqueos.size > 0 && a.t.critica) || (b.t.critica - a.t.critica) || (b.bloqueos.size - a.bloqueos.size) || (a.tr.fecha < b.tr.fecha ? -1 : 1));
    const selDep = el('select', { class: 'pzr-dep', 'aria-label': 'Departamento', onchange: (ev) => { estado.pzDep = Number(ev.target.value) || null; guardarPref('pizarra_dep', ev.target.value); pintar(); } },
      el('option', { value: '' }, 'Todos los departamentos'), [...deps].map(([id, n]) => el('option', { value: id, selected: id === dep }, String(n).replace(/^Departamento (de |)/, ''))));
    const resumen = el('div', { class: 'pzr-resumen' },
      el('div', { class: 'pzr-cab' }, selDep, el('span', { class: 'ayuda' }, ' · ⚡ ruta crítica (si se retrasa, se retrasa la entrega) · ⛔ bloqueado · — sigue de ayer')),
      lista.length ? el('ul', { class: 'pzr-lista' }, lista.slice(0, 30).map((x) => el('li', { class: `${x.bloqueos.size ? 'bloq' : ''}${x.t.critica ? ' crit' : ''}`, onclick: () => seleccionar({ tipo: 'tramo', id: x.tr.id }) },
        el('b', {}, `${x.bloqueos.size ? '⛔ ' : ''}${x.t.critica ? '⚡ ' : ''}${aliasDe(x.t)}`), ` · ${x.t.codigo || ''} ${x.t.nombre}`,
        x.t.critica ? el('span', { class: 'ayuda' }, x.t.holgura < 0 ? ` · va ${-x.t.holgura} día(s) tarde` : ' · sin holgura') : null,
        x.bloqueos.size ? el('div', { class: 'pzr-motivos' }, [...x.bloqueos].slice(0, 3).join(' · ')) : null)))
        : el('p', { class: 'ayuda' }, 'Esta semana no hay bloqueos ni tareas de ruta crítica.'));
    return [resumen, ...filas];
  }

  const agruparMes = () => { const v = leerPref('mes_agrupar', 'proyecto'); return ['proyecto', 'operario', 'tarea'].includes(v) ? v : 'proyecto'; };
  function pintarMes() {
    const [desde, hasta] = rangoCarga();
    const mes = estado.fecha.slice(0, 7);
    const nombres = ['lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom'];
    $('#cal-head').replaceChildren(el('div', { class: 'sem-num' }, 'Sem'),
      ...nombres.map((n, i) => el('div', { class: `dia-cab${i >= 5 ? ' finde' : ''}` }, n)));

    const nOps = estado.datos.recursos.filter((r) => r.tipo === 'operario' && r.activo !== false).length;
    const MAX_FICHAS = 4;
    const agrupar = agruparMes();
    const mas = (n, f) => el('button', { type: 'button', class: 'ghost mas', onclick: () => irAPeriodo('dia', f) }, `+${n} más`);
    const recortar = (nodos, f) => (nodos.length > MAX_FICHAS ? [...nodos.slice(0, MAX_FICHAS - 1), mas(nodos.length - MAX_FICHAS + 1, f)] : nodos);
    const fichasTarea = (lista, f) => recortar(lista.map((tr) => chipTramo(tr, null, { compacto: true })), f);
    // una línea por proyecto (con quién va) o por operario (con sus proyectos)
    function lineasMes(lista, f, modo) {
      if (modo === 'proyecto') {
        return recortar(gruposProyecto(lista.map((tr) => ({ tr }))).map((g) => {
          const trs = g.items.map((x) => x.tr);
          const gente = [...new Map(trs.flatMap((tr) => operariosDe(tr)).map((r) => [r.id, r])).values()];
          const est = resumenEstados(trs);
          const marca = est.n.no ? `✕ ${est.n.no}` : !est.n.plan ? '✓' : '';
          const n = el('div', {
            class: `mes-proy${trs.some((tr) => conflictosDe(tr.id).some((c) => !c.leve)) ? ' conflicto' : ''}`, tabindex: '0', role: 'button',
            draggable: puedeEditar() ? 'true' : 'false',
            'data-buscar': `${g.t.proyecto || ''} ${g.t.proyecto_alias || ''} ${g.t.proyecto_nombre || ''} ${gente.map((r) => r.nombre).join(' ')} ${trs.map((tr) => tarea(tr.tarea_id)?.nombre).join(' ')}`.toLowerCase(),
            title: `${tituloProy(g.t)} · ${fechaCorta(f)}
${trs.map((tr) => { const t = tarea(tr.tarea_id); return `${{ hecho: '✓', no: '✕', plan: '·' }[estadoTramo(tr)]} ${hhmm(tr.hora_inicio)} ${t.nombre} · ${operariosDe(tr).map((r) => r.nombre).join(', ') || 'sin operarios'}`; }).join('\n')}`
              + `\nClic: abrir el día${puedeEditar() ? ' · Arrástrala: mueve todas sus tareas de este día' : ''}`,
            onclick: () => irAPeriodo('dia', f),
            onkeydown: (ev) => { if (ev.key === 'Enter') irAPeriodo('dia', f); },
            ondragstart: (ev) => arrastreGrupo(ev, trs, null),
            ondragend: finArrastre,
          },
            el('span', { class: 'mp-tit' }, el('b', {}, tituloProy(g.t)), marca ? el('span', { class: `mp-est ${est.clase}` }, marca) : null),
            gente.length ? el('span', { class: 'mp-gente' }, gente.map(chipPersona)) : el('span', { class: 'mp-gente ayuda' }, g.t.proveedor_id ? `lo hace ${g.t.proveedor}` : 'sin operarios'));
          n.style.setProperty('--c', g.t.orden_color);
          return n;
        }), f);
      }
      // por operario
      const m = new Map();
      for (const tr of lista) {
        const ops = operariosDe(tr);
        for (const r of ops.length ? ops : [{ id: 0, nombre: 'Sin operario' }]) {
          const x = m.get(r.id) || { r, trs: [] };
          x.trs.push(tr); m.set(r.id, x);
        }
      }
      return recortar([...m.values()].sort((a, b) => (a.r.id === 0) - (b.r.id === 0) || a.r.nombre.localeCompare(b.r.nombre)).map(({ r, trs }) => {
        const proys = gruposProyecto(trs.map((tr) => ({ tr })));
        const est = resumenEstados(trs);
        const marca = est.n.no ? `✕ ${est.n.no}` : !est.n.plan ? '✓' : '';
        const n = el('button', {
          type: 'button', class: `mes-proy por-op${r.id ? '' : ' sin-op'}`, style: `--c:hsl(${tonoDe(r.id)} 55% 60%)`,
          'data-buscar': `${r.nombre} ${proys.map((g) => `${g.t.proyecto || ''} ${g.t.proyecto_alias || ''}`).join(' ')}`.toLowerCase(),
          title: `${r.nombre} · ${fechaCorta(f)}\n${proys.map((g) => `${tituloProy(g.t)} · ${g.items.length} tarea(s)`).join('\n')}\nClic: abrir el día`,
          onclick: () => irAPeriodo('dia', f),
        },
          el('span', { class: 'mp-tit' }, el('b', {}, r.nombre), marca ? el('span', { class: `mp-est ${est.clase}` }, marca) : null),
          el('span', { class: 'mp-gente' }, proys.map((g) => el('span', { class: 'cod-proy', style: `--c:${g.t.orden_color}`, title: tituloProy(g.t) }, g.t.proyecto_alias || g.t.proyecto || `OT ${g.t.orden_codigo}`))));
        return n;
      }), f);
    }
    const semanas = [];
    for (let l = desde; l <= hasta; l = sumarDias(l, 7)) {
      const { semana } = semanaISO(l);
      const celdas = diasEntre(l, sumarDias(l, 6)).map((f) => {
        const lista = estado.datos.tramos.filter((tr) => tr.fecha === f)
          .sort((a, b) => a.hora_inicio - b.hora_inicio || a.id - b.id);
        const horasOp = lista.reduce((s, tr) => s + operariosDe(tr).reduce((x, r) => x + (r.hasta - r.desde), 0), 0);
        const fuera = estado.datos.recursos.filter((r) => r.tipo === 'operario' && r.activo !== false && ausenteTodoElDia(r.id, f));
        const nDisp = nOps - fuera.length;
        const carga = nDisp > 0 ? horasOp / (nDisp * J().horas) : (horasOp ? 2 : 0);
        const fest = festivoDe(f);
        const conf = estado.datos.conflictos.some((c) => c.fecha === f && !c.leve);
        const c = el('div', { class: `celda mes-dia${f.slice(0, 7) !== mes ? ' fuera' : ''}${hoyEs(f) ? ' hoy' : ''}${esFinde(f) ? ' finde' : ''}${fest ? ' festivo' : ''}` },
          el('div', { class: 'mes-cab' },
            el('button', { type: 'button', class: 'ghost num-dia', title: 'Abrir este día en la vista día', onclick: () => irAPeriodo('dia', f) },
              f.slice(8) === '01' ? `${+f.slice(8)} ${MES_CORTO(f)}` : String(+f.slice(8))),
            conf ? el('span', { class: 'aviso', title: 'Hay conflictos este día' }, '!') : null,
            fuera.length && !esFinde(f) && !fest ? el('span', { class: 'mes-aus', title: `Fuera: ${fuera.map((r) => `${r.nombre} (${AUS_TXT[ausenteTodoElDia(r.id, f).tipo]})`).join(', ')}` }, `${fuera.length} fuera`) : null,
            lista.length ? el('span', { class: 'mes-horas', title: `${lista.length} tramo(s) · ${durTxt(+horasOp.toFixed(2))} de operarios` },
              durTxt(+lista.reduce((s, tr) => s + tr.duracion_h, 0).toFixed(2))) : null),
          fest ? el('span', { class: 'fest-nom' }, fest.nombre) : null,
          lista.length && nOps ? el('span', {
            class: `carga${carga > 1 ? ' sobre' : carga > 0.85 ? ' alta' : ''}`, 'aria-hidden': 'true',
            title: `Ocupación de operarios: ${Math.round(carga * 100)}%${fuera.length ? ` (${nDisp} disponibles de ${nOps})` : ''}`,
          }, el('span', { style: `width:${Math.min(100, carga * 100)}%` })) : null,
          ...(agrupar === 'tarea' ? fichasTarea(lista, f) : lineasMes(lista, f, agrupar)));
        prepararDropCelda(c, { fecha: f, modo: 'mes' });
        return c;
      });
      semanas.push(el('div', { class: 'fila-mes' },
        el('button', { type: 'button', class: 'ghost sem-num', title: `Abrir la semana ${semana}`, onclick: () => irAPeriodo('semana', l) }, `S${semana}`),
        ...celdas));
    }
    $('#cal-body').replaceChildren(...semanas);
  }

  /* ---------- OTs y tareas (derecha) ---------- */
  // Panel derecho: Proyecto › Partida › OT › tareas. Proyectos y OTs se pliegan (se recuerda por navegador).
  function plegar(clave) {
    if (plegados.has(clave)) plegados.delete(clave); else plegados.add(clave);
    guardarPref('plegados', JSON.stringify([...plegados].slice(-300)));
    pintarOrdenes();
    aplicarFiltro();
  }
  const soloPendiente = () => leerPref('solo_pend', '1') === '1';

  function pintarOrdenes() {
    const solo = soloPendiente();
    $('#solo-pend').checked = solo;
    const proyectos = new Map();
    for (const t of estado.datos.tareas) {
      if (t.estado === 'hecha' || t.proyecto_cerrado) continue; // de un proyecto cerrado solo se ve lo que ya estuvo en el calendario
      const pk = t.proyecto_id || 0;
      if (!proyectos.has(pk)) proyectos.set(pk, { t0: t, partidas: new Map(), pend: 0, cond: t.condiciones_pendientes || [] });
      const P = proyectos.get(pk);
      const ak = t.partida_id || 0;
      if (!P.partidas.has(ak)) P.partidas.set(ak, { t0: t, ots: new Map() });
      const A = P.partidas.get(ak);
      if (!A.ots.has(t.orden_id)) A.ots.set(t.orden_id, { t0: t, tareas: [] });
      A.ots.get(t.orden_id).tareas.push(t);
      if (pendientes(t) > 0) P.pend++;
    }
    const lista = $('#ordenes-lista');
    if (!proyectos.size) { lista.replaceChildren(el('p', { class: 'ayuda' }, 'No hay órdenes abiertas.')); return; }
    const tSel = estado.sel ? (estado.sel.tipo === 'tarea' ? tarea(estado.sel.id) : tarea(tramo(estado.sel.id)?.tarea_id)) : null;

    lista.replaceChildren(...[...proyectos].map(([pk, P]) => {
      const t0 = P.t0;
      const claveP = `p:${pk}`;
      const abierto = !plegados.has(claveP) || tSel?.proyecto_id === (pk || null) || (destacando() && [...P.partidas.values()].some((A) => A.ots.has(estado.destacarOT)));
      const partidas = [...P.partidas.values()].sort((a, b) => (a.t0.partida_orden ?? 1e9) - (b.t0.partida_orden ?? 1e9));
      const conPartidas = partidas.some((a) => a.t0.partida_id);
      return el('section', { class: `proy${abierto ? '' : ' plegado'}` },
        el('div', { class: 'proy-linea' }, el('button', {
          type: 'button', class: 'proy-cab', 'aria-expanded': abierto ? 'true' : 'false',
          onclick: () => plegar(claveP),
          title: [t0.proyecto_alias && t0.proyecto_alias !== t0.proyecto_nombre ? `${t0.proyecto_alias} — ${t0.proyecto_nombre}` : t0.proyecto_nombre, t0.cliente, t0.obra].filter(Boolean).join(' · '),
        },
          el('span', { class: 'flecha', 'aria-hidden': 'true' }, abierto ? '▾' : '▸'),
          el('span', { class: 'proy-txt' },
            el('span', { class: 'proy-nom' }, pk && t0.prio ? el('span', { class: 'prio-ic', title: t0.prio.texto }, t0.prio.icono) : null, pk ? el('b', {}, t0.proyecto) : null, pk ? ` ${nombreProy(t0)}` : 'Sin proyecto'),
            t0.cliente ? el('span', { class: 'proy-sub' }, t0.cliente) : null),
          pk ? window.s360.chipAvance(estado.datos.avance?.proyectos?.[pk], { compacto: true }) : null,
          P.cond.length ? el('span', { class: 'cond-chip', title: `Condiciones previas sin confirmar:\n· ${P.cond.join('\n· ')}` }, `⚠ ${P.cond.length}`) : null,
          el('span', { class: 'proy-pend', title: 'Tareas con horas por planificar' }, P.pend ? `${P.pend} pend.` : '✓')),
          pk ? el('button', { type: 'button', class: 'ghost mini proy-ir', title: 'Ver la fila de su obra en el cuadrante', 'aria-label': `Ver la obra de ${t0.proyecto} en el cuadrante`, onclick: () => irAObra(pk) }, '📍') : null),
        abierto ? el('div', { class: 'proy-cuerpo' }, partidas.map((A) => [
          conPartidas ? el('div', { class: 'part-cab', title: A.t0.partida || '' },
            A.t0.partida_id ? `${A.t0.partida_codigo ? A.t0.partida_codigo + ' · ' : ''}${A.t0.partida}` : 'Sin partida') : null,
          [...A.ots.values()].map(({ t0: o, tareas }) => bloqueOT(o, tareas, solo, tSel)),
        ])) : null);
    }));
  }

  function bloqueOT(o, tareas, solo, tSel) {
    const claveO = `o:${o.orden_id}`;
    const abierta = !plegados.has(claveO) || tSel?.orden_id === o.orden_id || (destacando() && o.orden_id === estado.destacarOT);
    const horas = tareas.reduce((s, t) => s + t.duracion_h, 0);
    const plan = tareas.reduce((s, t) => s + Math.min(t.duracion_h, t.horas_planificadas), 0);
    const pend = tareas.filter((t) => pendientes(t) > 0);
    const visibles = solo ? pend : tareas;
    const entrega = o.fecha_entrega ? ddmm(o.fecha_entrega) : null;
    const tarde = o.fecha_entrega && o.fecha_entrega < hoyISO();
    return el('div', { class: `ot-b${abierta ? '' : ' plegada'}`, style: `--c:${o.orden_color}`, 'data-ot': o.orden_id, 'data-buscar': `${o.orden_codigo} ${o.orden_titulo} ${o.proyecto || ''} ${o.partida || ''}`.toLowerCase() },
      el('button', { type: 'button', class: 'ot-cab', 'aria-expanded': abierta ? 'true' : 'false', onclick: () => plegar(claveO), title: o.orden_titulo },
        el('span', { class: 'ot-l1' },
          el('span', { class: 'punto', 'aria-hidden': 'true' }),
          el('b', {}, o.orden_codigo), el('span', { class: 'ot-tit' }, o.orden_titulo),
          el('span', { class: 'flecha', 'aria-hidden': 'true' }, abierta ? '▾' : '▸')),
        el('span', { class: 'ot-l2' },
          o.prioridad <= 2 ? el('span', { class: `prio p${o.prioridad}` }, o.prioridad === 1 ? 'urgente' : 'alta') : null,
          entrega ? el('span', { class: tarde ? 'tarde' : '' }, `entrega ${entrega}`) : null,
          el('span', { title: `${pend.length} de ${tareas.length} tareas con horas por planificar` }, pend.length ? `${pend.length}/${tareas.length} pend.` : '✓ planificada'),
          el('span', { class: 'mini-barra', 'aria-hidden': 'true' }, el('span', { style: `width:${horas ? (plan / horas) * 100 : 0}%` })),
          el('span', { class: 'ot-h', title: 'Horas planificadas / horas de la OT' }, `${durTxt(+plan.toFixed(2))}/${durTxt(+horas.toFixed(2))}`),
          window.s360.chipAvance(estado.datos.avance?.ordenes?.[o.orden_id], { compacto: true }))),
      abierta && visibles.length ? el('div', { class: 'ot-tareas' }, visibles.map(tarjetaTarea)) : null);
  }

  function tarjetaTarea(t) {
    const pend = pendientes(t);
    const completa = pend === 0;
    const req = [...(t.requisitos_tipo || []).map((q) => `${q.cantidad > 1 ? q.cantidad + '× ' : ''}${q.nombre}`),
      ...(t.capacidades || []).map((q) => `${q.cantidad > 1 ? q.cantidad + '× ' : ''}sabe ${q.nombre}`),
      ...t.requisitos.map((r) => r.nombre)].join(', ');
    const sel = estado.sel?.tipo === 'tarea' && estado.sel.id === t.id;
    const arrastrable = puedeEditar() && !completa;
    const estadoTxt = completa ? (t.tramos.length === 1 ? ddmm(t.tramos[0].fecha) : `${t.tramos.length} tramos`)
      : t.horas_planificadas ? `quedan ${t.proveedor_id ? diasTxt(pend) : durTxt(pend)}` : t.proveedor_id ? diasTxt(t.duracion_h) : durTxt(t.duracion_h);
    const reqTxt = t.proveedor_id ? `lo hace ${t.proveedor}` : req;

    return el('div', {
      class: `tarea-card${completa ? ' planificada' : ''}${t.horas_planificadas && !completa ? ' parcial' : ''}${sel ? ' sel' : ''}${t.baja_presupuesto ? ' baja' : ''}`,
      draggable: arrastrable ? 'true' : 'false', tabindex: '0', role: 'button',
      'data-tarea': t.id,
      'data-buscar': `${t.codigo || ''} ${t.orden_codigo} ${t.orden_codigo_antiguo || ''} ${t.orden_titulo} ${t.nombre} ${req} ${t.partida_codigo || ''} ${t.partida || ''} ${t.proyecto || ''} ${t.proyecto_nombre || ''}`.toLowerCase(),
      title: `${t.nombre}\n${t.proveedor_id ? diasTxt(t.duracion_h) : durTxt(t.duracion_h)}${t.operarios_req && !t.proveedor_id ? ` · ${t.operarios_req} op` : ''}${reqTxt ? ` · ${reqTxt}` : ''}\n`
        + (completa ? 'Planificada entera. Pulsa para ver el detalle.'
          : t.horas_planificadas ? `${durTxt(t.horas_planificadas)} planificadas de ${durTxt(t.duracion_h)}. Arrastra para planificar el resto.`
            : 'Arrastra al calendario para planificarla'),
      onclick: () => seleccionar({ tipo: 'tarea', id: t.id }),
      onkeydown: (ev) => { if (ev.key === 'Enter') seleccionar({ tipo: 'tarea', id: t.id }); },
      ondragstart: (ev) => {
        estado.arrastre = { tipo: 'tarea', id: t.id, agarre: 0 };
        if (soloObras()) setTimeout(() => { if (estado.arrastre) pintarCalendario(); }, 0);   // que se vea la fila de su obra para soltarla
        ev.dataTransfer.setData(MIME_TAREA, String(t.id));
        ev.dataTransfer.effectAllowed = 'move';
      },
      ondragend: finArrastre,
    },
      el('span', { class: 'tc-nom' }, codTarea(t), ` ${t.nombre}`),
      el('span', { class: 'tc-der' },
        iconoExt(t),
        iconoMat(t, t.tramos.length ? t.tramos.reduce((a, x) => (x.fecha < a ? x.fecha : a), t.tramos[0].fecha) : null),
        t.operarios_req > 1 && !t.proveedor_id ? el('span', { class: 'tc-ops', title: `${t.operarios_req} operarios a la vez` }, `×${t.operarios_req}`) : null,
        (t.dependencias || []).length ? el('span', { class: 'tc-dep', title: `Va después de: ${t.dependencias.map((d) => d.nombre).join(', ')}` }, '⤷') : null,
        el('span', { class: 'hora' }, estadoTxt)),
      t.horas_planificadas && !completa
        ? el('span', { class: 'tc-barra', 'aria-hidden': 'true' }, el('span', { style: `width:${Math.min(100, (t.horas_planificadas / t.duracion_h) * 100)}%` }))
        : null);
  }

  // soltar un tramo del calendario en el panel derecho = quitarlo del cuadrante
  function prepararDropOrdenes() {
    const panel = $('.ordenes');
    panel.addEventListener('dragover', (ev) => {
      if (grupoArrastrado) return;   // se está reordenando un departamento
      if (estado.arrastre?.tipo !== 'tramo') return;
      ev.preventDefault();
      panel.classList.add('drop');
    });
    panel.addEventListener('dragleave', (ev) => { if (!panel.contains(ev.relatedTarget)) panel.classList.remove('drop'); });
    panel.addEventListener('drop', async (ev) => {
      if (estado.arrastre?.tipo !== 'tramo') return;
      ev.preventDefault();
      panel.classList.remove('drop');
      const id = estado.arrastre.id;
      const tareaId = tramo(id)?.tarea_id;
      estado.sel = tareaId ? { tipo: 'tarea', id: tareaId } : null;
      await accion(() => api('DELETE', `/api/tramos/${id}`), 'Tramo quitado del cuadrante: sus horas vuelven a pendientes');
    });
  }

  function pintarConflictos() {
    const ul = $('#conflictos-lista');
    const cs = estado.datos.conflictos.filter((c) => enPeriodo(c.fecha));
    if (!cs.length) {
      ul.replaceChildren(el('li', { class: 'ok' }, `✓ Sin conflictos ${{ dia: 'en este día', semana: 'esta semana', mes: 'este mes' }[estado.periodo]}`));
      return;
    }
    const conFecha = estado.periodo !== 'dia';
    ul.replaceChildren(...cs.map((c) => el('li', {
      class: c.leve ? 'leve' : '', tabindex: '0', onclick: () => seleccionar({ tipo: 'tramo', id: tramoDeAviso(c) }),
      onkeydown: (ev) => { if (ev.key === 'Enter') seleccionar({ tipo: 'tramo', id: tramoDeAviso(c) }); },
    }, conFecha ? el('b', { class: 'conf-fecha' }, `${fechaCorta(c.fecha)} · `) : null, c.mensaje,
    puedeEditar() && tieneSolucion(c) ? el('button', {
      type: 'button', class: 'ghost mini btn-sol',
      onclick: (ev) => { ev.stopPropagation(); estado.solucion = claveAviso(c); seleccionar({ tipo: 'tramo', id: tramoDeAviso(c) }); },
    }, 'Solucionar') : null)));
  }

  /* ---------- detalle (derecha abajo) ---------- */
  /* ✎ Cambiar la tarea desde su ficha (M-0013): lo mismo que en Proyectos, sin salir del cuadrante */
  let catalogoTareas = null;
  async function editarRequisitos(t) {
    try { catalogoTareas = catalogoTareas || await api('GET', '/api/catalogo'); } catch (e) { return toast(e.message, true); }
    window.s360Requisitos.abrir({ t: { ...t, requisitos: t.requisitos.map((x) => x.id) }, catalogo: catalogoTareas, editar: true,
      patch: (_, cambios) => accion(async () => { await api('PATCH', `/api/tareas/${t.id}`, cambios); return 'Requisitos guardados'; }) });
  }
  function editarTarea(t) {
    const fuera = t.proveedor_id && !t.ext_en_obra;   // en un taller externo la duración va en días y el área es la suya
    const nombre = el('input', { type: 'text', value: t.nombre, maxlength: 120, required: true });
    const horas = el('input', { type: 'number', min: fuera ? 0.5 : 0.25, step: fuera ? 0.5 : 0.25, required: true, value: fuera ? +(t.duracion_h / J().horas).toFixed(1) : t.duracion_h });
    const ops = el('input', { type: 'number', min: 0, max: 50, step: 1, value: t.operarios_req });
    const lineas = estado.datos.lineas.filter((l) => !l.es_externo);
    const area = el('select', {}, el('option', { value: '' }, 'Sin área'), lineas.map((l) => el('option', { value: l.id, selected: l.id === t.linea_id }, l.nombre)),
      t.linea_id && !lineas.some((l) => l.id === t.linea_id) ? el('option', { value: t.linea_id, selected: true }, 'La que tiene ahora') : null);
    const notas = el('textarea', { rows: 4, maxlength: 4000 }); notas.value = t.notas || '';
    const campo = (txt, n) => el('label', { class: 'hc-campo' }, el('span', {}, txt), n);
    const d = el('dialog', { class: 'dlg-hueco', 'aria-label': 'Editar la tarea' });
    d.append(el('form', { method: 'dialog', class: 'hc', onsubmit: (ev) => {
      ev.preventDefault();
      const c = {}; const h = fuera ? Math.max(0.25, Math.round(Number(horas.value) * J().horas * 4) / 4) : Number(horas.value);
      if (nombre.value.trim() !== t.nombre) c.nombre = nombre.value.trim();
      if (fuera ? Number(horas.value) !== +(t.duracion_h / J().horas).toFixed(1) : h !== t.duracion_h) c.duracion_h = h;
      if (!fuera && Number(ops.value) !== t.operarios_req) c.operarios_req = Number(ops.value);
      if (!t.proveedor_id && (Number(area.value) || null) !== (t.linea_id || null)) c.linea_id = Number(area.value) || null;
      if (notas.value.trim() !== (t.notas || '')) c.notas = notas.value;
      d.close();
      if (Object.keys(c).length) accion(async () => { await api('PATCH', `/api/tareas/${t.id}`, c); return 'Tarea guardada'; });
    } },
      el('div', { class: 'hc-cab' }, el('b', {}, 'Editar la tarea'), el('button', { type: 'button', class: 'ghost mini', 'aria-label': 'Cerrar', onclick: () => d.close() }, '✕'),
        el('small', {}, `${t.codigo || t.orden_codigo} · ${t.orden_titulo}`)),
      el('div', { class: 'hc-cuerpo' }, campo('Nombre', nombre),
        el('div', { class: 'hc-dos' }, campo(fuera ? 'Días en el taller' : 'Horas de cada operario', horas), fuera ? null : campo('Operarios a la vez', ops)),
        t.proveedor_id ? null : campo('Área prevista', area), campo('Notas', notas),
        el('p', { class: 'ayuda' }, `Cambia la estimación, no los tramos: ${t.horas_planificadas ? `las ${durTxt(t.horas_planificadas)} ya planificadas se quedan donde están` : 'aún no hay nada planificado'}.`)),
      el('div', { class: 'hc-pie' }, el('button', { type: 'button', onclick: () => d.close() }, 'Cancelar'), el('button', { type: 'submit', class: 'primario' }, 'Guardar'))));
    d.addEventListener('close', () => d.remove());
    document.body.append(d); d.showModal(); nombre.select();
  }

  function pintarDetalle() {
    const caja = $('#detalle-cuerpo');
    const s = estado.sel;
    const tr = s?.tipo === 'tramo' ? tramo(s.id) : null;
    const t = tr ? tarea(tr.tarea_id) : s?.tipo === 'tarea' ? tarea(s.id) : null;
    const dlg = $('#dlg-detalle');
    if (!t) { if (dlg.open) dlg.close(); if (SOLO && soloListo) avisarPadre('cerrar'); return; }
    const scroll = dlg.open ? caja.scrollTop : 0;
    const editar = puedeEditar();
    const pend = pendientes(t);

    // Cabecera: de qué proyecto y partida es, y la OT
    dlg.style.setProperty('--c', t.orden_color);
    // cabecera breve: proyecto › partida (lo completo, al pasar el ratón)
    $('#det-migas').replaceChildren(
      t.proyecto ? el('span', { title: `${t.proyecto} ${t.proyecto_nombre || ''}\n${[t.cliente, t.obra].filter(Boolean).join('\n')}` },
        el('b', {}, t.proyecto), ` ${recorta(t.proyecto_nombre || '', 34)}`) : el('span', {}, 'Sin proyecto'),
      t.partida ? el('span', { class: 'sep' }, ' › ') : '',
      t.partida ? el('span', { title: t.partida }, `${t.partida_codigo ? t.partida_codigo + ' ' : ''}${recorta(t.partida, 30)}`) : '');
    $('#det-tit').replaceChildren(el('span', { class: 'punto', 'aria-hidden': 'true' }), `${t.orden_codigo} · ${t.orden_titulo}`);
    $('#det-meta').textContent = [
      { 1: 'Urgente', 2: 'Prioridad alta', 3: null, 4: 'Prioridad baja' }[t.prioridad],
      t.fecha_entrega && `entrega ${fechaCorta(t.fecha_entrega)}`,
      clienteCorto(t.cliente) || null, obraCorta(t.obra) || null,
    ].filter(Boolean).join(' · ');
    $('#det-meta').title = [t.cliente, t.obra].filter(Boolean).join('\n');

    const sit = estado.datos.situaciones?.[t.orden_id];
    const guardarExt = (cuerpo) => accion(async () => { await api('PATCH', `/api/tareas/${t.id}`, cuerpo); return 'Guardado'; });
    const filas = [
      el('dt', {}, 'Tarea'), el('dd', {}, el('b', {}, t.nombre), ` · ${t.proveedor_id && !t.ext_en_obra ? diasTxt(t.duracion_h) : durTxt(t.duracion_h)}`,
        editar ? el('button', { type: 'button', class: 'ghost mini det-editar', title: 'Cambiar el nombre, las horas, los operarios, el área o las notas', onclick: () => editarTarea(t) }, '✎ Editar') : null),
      t.proveedor_id ? el('dt', {}, t.ext_en_obra ? '🏗 La hace' : '🏭 La hace') : null,
      t.proveedor_id ? el('dd', { class: 'det-ext' }, el('b', {}, t.proveedor),
        t.ext_en_obra ? el('span', { class: `blk-subc ${(SUBC[t.subc_conf] || SUBC.pendiente)[0]}` }, ` · subcontrata en obra · ${SUBC_TXT[t.subc_conf] || ''}`) : el('span', { class: 'ayuda' }, ' · taller externo'),
        el('div', { class: 'det-ext-campos' },
          el('label', {}, 'Avance ', el('input', { type: 'number', min: 0, max: 100, step: 5, value: t.ext_avance ?? '', placeholder: '%', disabled: !editar,
            'aria-label': 'Avance en el taller (%)', onchange: (ev) => guardarExt({ ext_avance: ev.target.value === '' ? null : Number(ev.target.value) }) }), ' %'),
          el('input', { class: 'det-ext-nota', value: t.ext_nota || '', maxlength: 300, placeholder: 'cómo va (p. ej. «esperando chapa»)', disabled: !editar,
            'aria-label': 'Nota del taller', onchange: (ev) => guardarExt({ ext_nota: ev.target.value }) })),
        t.ext_actualizado ? el('div', { class: 'ayuda' }, `actualizado ${new Date(t.ext_actualizado).toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`) : null) : null,
      sit ? el('dt', {}, '📍 Situación') : null,
      sit ? el('dd', { class: `det-sit sit-${sit.nivel}` }, sit.texto,
        el('ol', { class: 'sit-pasos' }, sit.pasos.map((x) => el('li', { class: x.estado },
          `${x.estado === 'hecha' ? '✔' : x.estado === 'en_curso' ? '●' : '○'} ${x.nombre} · ${x.proveedor}`,
          x.hasta ? el('small', {}, ` ${x.desde === x.hasta ? ddmm(x.desde) : `${ddmm(x.desde)}→${ddmm(x.hasta)}`}`) : null)))) : null,
      t.proveedor_id ? null : el('dt', {}, 'Requiere'), t.proveedor_id ? null : el('dd', {},
        [t.operarios_req ? `${t.operarios_req} op` : null,
          ...(t.requisitos_tipo || []).map((q) => `${q.cantidad > 1 ? q.cantidad + ' × ' : ''}${q.nombre}`),
          ...t.requisitos.map((r) => r.nombre)].filter(Boolean).join(' + ') || '—',
        editar ? el('button', { type: 'button', class: 'ghost mini det-editar', title: 'Cambiar qué hay que saber hacer y qué máquinas o subcontratas pide', onclick: () => editarRequisitos(t) }, '✎ Requisitos') : null),
      t.capacidades?.length ? el('dt', {}, 'Saber hacer') : null,
      t.capacidades?.length ? el('dd', {}, t.capacidades.map((q) => `${q.cantidad > 1 ? `${q.cantidad} × ` : ''}${q.nombre}`).join(' · ')) : null,
      el('dt', {}, 'Planificado'), el('dd', {},
        el('div', {}, `${durTxt(t.horas_planificadas)} de ${durTxt(t.duracion_h)}`,
          pend ? el('b', { class: 'pend' }, ` · quedan ${durTxt(pend)}`)
            : t.horas_planificadas > t.duracion_h
              ? el('b', { class: 'exc' }, ` · +${durTxt(+(t.horas_planificadas - t.duracion_h).toFixed(2))} (${Math.round(((t.horas_planificadas - t.duracion_h) / t.duracion_h) * 100)}%) de excedente sin estimar`)
              : ' · completa'),
        el('span', { class: 'tc-barra', 'aria-hidden': 'true', style: `--c:${t.orden_color}` },
          el('span', { style: `width:${Math.min(100, (t.horas_planificadas / t.duracion_h) * 100)}%` }))),
      t.dependencias?.length ? el('dt', {}, 'Después de') : null,
      t.dependencias?.length ? el('dd', {}, el('ul', { class: 'deps' }, t.dependencias.map((d) => {
        const terminada = d.fin && d.planificadas >= d.duracion_h;
        const libre = d.fin ? `${fechaCorta(d.fin.fecha)} ${hhmm(d.fin.hora)}` : null;
        return el('li', { title: d.nombre }, d.codigo ? el('span', { class: 'cod-chip' }, d.codigo) : `${d.orden_codigo} `, ` ${recorta(d.nombre, 34)}`,
          d.espera_h ? el('span', { class: 'ayuda' }, ` · +${durTxt(d.espera_h)} de espera`) : null,
          el('span', { class: d.estado === 'hecha' || terminada ? 'dep-ok' : 'dep-pend' },
            d.estado === 'hecha' ? ' · hecha' : !d.fin ? ' · sin planificar' : terminada ? ` · acaba ${libre}` : ` · planificada en parte (hasta ${libre})`));
      }))) : null,
      t.llevar?.materiales.length ? el('dt', {}, 'Material') : null,
      t.llevar?.materiales.length ? el('dd', { class: 'det-llevar' }, el('ul', {}, t.llevar.materiales.map((m) => {
        const tarde = tr && m.fecha_prevista && m.fecha_prevista > tr.fecha;
        return el('li', {}, el('span', {}, el('b', {}, cantM(m.cantidad, m.unidad)), ` ${m.descripcion}`),
          m.recibido_por?.length ? el('span', { class: 'md-ll-est ok' }, `✔ recibido: ${m.recibido_por.join(', ')}`) : null,
          el('span', { class: `md-ll-est ${tarde ? 'falta' : { disponible: 'ok', pedido: 'pedido', por_pedir: 'falta', sin_revisar: 'revisar' }[m.estado]}${m.incidencias?.length ? ' incid' : ''}` },
            m.estado === 'pedido' ? `${tarde ? '⚠ ' : '🚚 '}${m.fecha_prevista ? `llega ${ddmm(m.fecha_prevista)}` : 'pedido, sin fecha'}${m.proveedor ? ` · ${m.proveedor}` : ''}` : MAT_TXT[m.estado]),
          (m.incidencias || []).map((i) => el('div', { class: 'det-incid' }, `⚠ ${i.texto}`, el('small', {}, ` · ${i.autor || ''} ${fechaCorta(String(i.creado).slice(0, 10))}`))));
      }))) : null,
      t.llevar?.herramientas.length ? el('dt', {}, 'Herramientas') : null,
      t.llevar?.herramientas.length ? el('dd', { class: 'det-llevar' }, el('ul', {}, t.llevar.herramientas.map((h) => el('li', {},
        el('span', {}, `${h.cantidad > 1 ? `${cantM(h.cantidad)}× ` : ''}${h.descripcion}`),
        h.preparado_por?.length ? el('span', { class: 'md-ll-est ok' }, `✔ preparada: ${h.preparado_por.join(', ')}`) : null)))) : null,
      ...(() => {
        // equipamiento fijo del área donde está el tramo: va con la tarea sin asignarlo
        const ar = tr && estado.datos.lineas.find((l) => l.id === tr.linea_id);
        const fijo = ar ? [...(ar.maquinas || []).map((m) => m.nombre), ...(ar.equipamiento || [])] : [];
        return fijo.length ? [el('dt', {}, 'En el área'), el('dd', { class: 'det-llevar' }, fijo.join(' · '))] : [];
      })(),
      ...(() => {
        // ✅ ¿se puede empezar?: planos, material y lo que va antes (llega aparte para no cargar el cuadrante)
        if (t.estado === 'hecha' || !window.s360paquetes) return [];
        const dt = el('dt', { hidden: true }, '¿Se puede empezar?'); const dd = el('dd', { hidden: true });
        api('GET', `/api/tareas/${t.id}/listo`).then((l) => { if (l) { dd.replaceChildren(window.s360paquetes.listo(l)); dt.hidden = dd.hidden = false; } }).catch(() => {});
        return [dt, dd];
      })(),
      t.desglose?.length ? el('dt', {}, 'Desglose') : null,
      t.desglose?.length ? el('dd', { class: 'det-desglose' }, desgloseTabla(t)) : null,
      t.notas ? el('dt', {}, 'Notas') : null,
      t.notas ? el('dd', { class: 'notas' }, t.notas) : null,
      t.condiciones_pendientes?.length ? el('dt', {}, 'Condiciones') : null,
      t.condiciones_pendientes?.length ? el('dd', {}, el('span', { class: 'dep-pend' }, 'Pendientes de confirmar en el proyecto:'),
        el('ul', { class: 'conds' }, t.condiciones_pendientes.map((c) => el('li', {}, c)))) : null,
      el('dt', {}, 'Fecha'),
      el('dd', {}, puedeEditar()
        ? el('label', { class: 'chk', title: 'Una tarea fijada no se corre en cadena cuando mueves lo que va antes (fecha pactada con el cliente, taller confirmado…)' },
          el('input', { type: 'checkbox', checked: !!t.fijada, onchange: (ev) => accion(() => api('PATCH', `/api/tareas/${t.id}`, { fijada: ev.target.checked }), ev.target.checked ? '📌 Fijada: no se correrá en cadena' : 'Ya no está fijada') }),
          ' 📌 Fijada (no se corre en cadena)')
        : (t.fijada ? '📌 Fijada' : 'Se puede correr en cadena')),
      t.baja_presupuesto ? el('dt', {}, 'Presupuesto') : null,
      t.baja_presupuesto ? el('dd', { class: 'baja-txt' }, 'Ya no está en el presupuesto (se conserva por tener planificación)') : null,
      t.operarios_req && !t.proveedor_id ? el('dt', {}, 'Horas-persona') : null,
      t.operarios_req && !t.proveedor_id ? el('dd', {}, `${durTxt(+t.horas_persona.toFixed(2))} planificadas de ${durTxt(t.duracion_h * t.operarios_req)} previstas`,
        el('span', { class: 'ayuda' }, ` (${durTxt(t.duracion_h)} × ${t.operarios_req} op)`),
        t.estimado_original && Math.abs(t.estimado_original - t.duracion_h) > 0.05
          ? el('div', { class: 'ayuda' }, `Estimado original: ${durTxt(t.estimado_original)} × ${t.operarios_req} op = ${durTxt(t.estimado_original * t.operarios_req)} (reestimada en el parte)`) : null) : null,
      !t.proveedor_id && (t.real_h || t.estado === 'hecha') ? el('dt', {}, 'Real') : null,
      !t.proveedor_id && (t.real_h || t.estado === 'hecha') ? el('dd', {}, realTxt(t)) : null,
    ];

    const partes = [el('dl', {}, filas)];

    if (tr) {
      if (bloqueado(tr)) {
        partes.push(el('p', { class: 'aviso-cierre' }, tr.cierre
          ? `Cerrado en la supervisión de partes (${tr.cierre === 'hecho' ? 'como estaba' : 'con cambios'}) · ${durTxt(+tr.real_h.toFixed(2))} reales. `
          : 'El parte de este día está cerrado. ',
        el('a', { href: `/parte.html?fecha=${tr.fecha}` }, 'Ver la supervisión')));
        if (tr.cierre && puedeEditar() && !diaCerrado(tr.fecha)) {
          partes.push(el('button', { type: 'button', class: 'ghost no-se-hizo', title: 'El operario no estuvo en esta tarea: se deshace el cierre y el tramo pasa a otro día', onclick: () => noSeHizo(tr) }, '↩ No se hizo: pasarlo a otro día'));
        }
      }
      partes.push(seccionTramo(t, tr, pend, editar && !bloqueado(tr)));
    }
    else if (pend && editar) partes.push(el('p', { class: 'ayuda' }, 'Arrastra la tarea al calendario: ocupará hasta el fin de jornada y lo que no quepa seguirá pendiente.'));

    // lista de todos los tramos de la tarea
    if (t.tramos.length) {
      partes.push(el('div', { class: 'tramos-lista' },
        el('h4', {}, `Tramos (${t.tramos.length})`),
        el('ol', {}, t.tramos.map((x, i) => el('li', {},
          el('button', {
            type: 'button', class: `ghost${tr && x.id === tr.id ? ' actual' : ''}`,
            onclick: () => irATramo(x),
          }, `${i + 1}. ${fechaCorta(x.fecha)} · ${hhmm(x.hora_inicio)}–${hhmm(x.hora_inicio + x.duracion_h)} · ${durTxt(x.duracion_h)}`))))));
    }

    if (editar) {
      partes.push(el('div', { class: 'acciones' },
        el('label', { class: 'etq' }, 'Estado de la tarea ',
          el('select', {
            'aria-label': 'Estado de la tarea',
            onchange: async (ev) => {
              const estadoNuevo = ev.target.value;
              let quitar = false;
              if (estadoNuevo === 'hecha') {
                const futuros = await api('GET', `/api/tareas/${t.id}/tramos-futuros`).catch(() => []);
                quitar = await window.s360.preguntarTramosSobrantes(t.nombre, futuros);
                if (quitar === null) { ev.target.value = t.estado; return; }
              }
              accion(async () => {
                const r = await api('PATCH', `/api/tareas/${t.id}`, { estado: estadoNuevo, quitar_futuros: quitar });
                return r?.tramos_quitados ? `Tarea hecha · ${r.tramos_quitados} tramo(s) quitados` : 'Estado actualizado';
              });
            },
          }, Object.entries(ESTADO_TXT).map(([v, n]) => el('option', { value: v, selected: v === t.estado }, n)))),
        el('a', { class: 'boton ghost', href: `/proyectos.html?ot=${t.orden_id}` }, 'Editar OT')));
    }
    caja.replaceChildren(...partes);
    if (SOLO) $('#det-cuadrante').href = `/?tarea=${t.id}&fecha=${tr ? tr.fecha : estado.fecha}&periodo=dia`;
    else { const g = $('#det-gantt'); if (g) { g.href = `/gantt.html?ot=${t.orden_id}&tarea=${t.id}`; g.hidden = false; } }
    if (!dlg.open) dlg.show();
    caja.scrollTop = scroll;
  }

  // La ventana de detalle se arrastra por su cabecera; se recuerda dónde se dejó
  function moverDetalle() {
    const dlg = $('#dlg-detalle');
    const colocar = (x, y) => {
      const w = dlg.offsetWidth || 440;
      const nx = Math.max(8, Math.min(window.innerWidth - w - 8, x));
      const ny = Math.max(8, Math.min(window.innerHeight - 80, y));
      dlg.style.left = `${nx}px`; dlg.style.top = `${ny}px`; dlg.style.right = 'auto';
      return [nx, ny];
    };
    try { const p = JSON.parse(leerPref('detalle_pos', 'null')); if (p) requestAnimationFrame(() => colocar(...p)); } catch { /* posición por defecto */ }
    const cab = dlg.querySelector('.det-cab');
    cab.addEventListener('pointerdown', (ev) => {
      if (ev.target.closest('button, a')) return;
      ev.preventDefault();
      const r = dlg.getBoundingClientRect();
      const dx = ev.clientX - r.left, dy = ev.clientY - r.top;
      cab.setPointerCapture(ev.pointerId);
      const mover = (e) => colocar(e.clientX - dx, e.clientY - dy);
      const soltar = (e) => {
        cab.removeEventListener('pointermove', mover);
        cab.removeEventListener('pointerup', soltar);
        guardarPref('detalle_pos', JSON.stringify(colocar(e.clientX - dx, e.clientY - dy)));
      };
      cab.addEventListener('pointermove', mover);
      cab.addEventListener('pointerup', soltar);
    });
    cab.addEventListener('dblclick', (ev) => {
      if (ev.target.closest('button, a')) return;
      dlg.style.left = ''; dlg.style.top = ''; dlg.style.right = '';
      guardarPref('detalle_pos', 'null');
    });
  }

  /* ---------- avisos con «Solucionar» ---------- */
  const claveAviso = (c) => `${c.tipo}|${c.ids.join(',')}|${c.mensaje}`;
  // El tramo sobre el que se actúa: en un solape, el que empieza más tarde
  function tramoDeAviso(c) {
    if (c.tipo === 'puesto') return c.ids[1];
    if (c.tipo !== 'solape') return c.ids[0];
    const [a, b] = c.ids.map(tramo);
    return a && b && b.hora_inicio < a.hora_inicio ? a.id : c.ids[1];
  }
  const tieneSolucion = (c) => (c.tipo === 'festivo' && !c.leve) || ['documentos', 'incidencia', 'horas_extra', 'operarios', 'capacidad', 'requisito', 'requisito_tipo', 'solape', 'jornada', 'exceso', 'dependencia', 'puesto', 'ausencia'].includes(c.tipo);
  const recurso = (id) => estado.datos.recursos.find((r) => r.id === id);
  const activos = (tipo) => estado.datos.recursos.filter((r) => r.activo !== false && (!tipo || r.tipo === tipo));
  // Dónde está ocupado un recurso ese día (sin contar el tramo indicado)
  const ocupaciones = (recursoId, fecha, excluir) => estado.datos.tramos
    .filter((x) => x.fecha === fecha && x.id !== excluir)
    .flatMap((x) => x.asignados.filter((a) => a.id === recursoId).map((a) => ({ x, desde: a.desde, hasta: a.hasta })));

  // Lista de recursos propuestos para un tramo: primero los libres a esa hora
  function candidatos(lista, tr, { asignar, boton = 'Asignar', prefiere = () => false, motivo = '', extra = null, vacio = null }) {
    const ini = tr.hora_inicio, fin = tr.hora_inicio + tr.duracion_h;
    const filas = lista.map((r) => {
      const choca = ocupaciones(r.id, tr.fecha, tr.id).filter((o) => o.desde < fin && ini < o.hasta);
      const aus = ausenciasDe(r.id, tr.fecha).find((a) => a.hora_desde == null || (a.hora_desde < fin && a.hora_hasta > ini));
      return { r, choca, aus, pref: prefiere(r) };
    }).sort((a, b) => (!!a.aus - !!b.aus) || (a.choca.length - b.choca.length) || (b.pref - a.pref) || a.r.nombre.localeCompare(b.r.nombre, 'es'));
    const libres = filas.filter((f) => !f.choca.length && !f.aus);
    const ocupados = filas.filter((f) => f.choca.length && !f.aus);
    if (!filas.length) return el('p', { class: 'ayuda' }, vacio || 'No hay ningún recurso que encaje dado de alta.');
    return el('div', {},
      libres.length ? null : el('p', { class: 'ayuda' }, `Nadie libre de ${hhmm(ini)} a ${hhmm(fin)}.`),
      el('ul', { class: 'cands' },
        libres.slice(0, 8).map(({ r, pref }) => el('li', {},
          el('span', { class: 'cand-nom' }, r.nombre, r.vinculo === 'subcontratado' ? el('span', { class: 'sub-tag' }, 'sub') : null),
          el('span', { class: 'cand-info' }, pref && motivo ? `✓ ${typeof motivo === 'function' ? motivo(r) : motivo}` : (r.tipos_txt || 'libre')),
          extra ? extra(r) : null,
          el('button', { type: 'button', class: 'primario mini', onclick: () => asignar(r) }, boton))),
        ocupados.slice(0, 4).map(({ r, choca }) => el('li', { class: 'ocupado' },
          el('span', { class: 'cand-nom' }, r.nombre),
          el('span', { class: 'cand-info' }, `ocupado ${choca.map((o) => `${hhmm(o.desde)}–${hhmm(o.hasta)} ${tarea(o.x.tarea_id)?.orden_codigo || ''}`).join(', ')}`)))),
      filas.some((f) => f.aus) ? el('p', { class: 'ayuda' }, `Fuera ese día: ${filas.filter((f) => f.aus).map((f) => `${f.r.nombre} (${ausTexto(f.aus)})`).join(', ')}`) : null,
      libres.length > 8 ? el('p', { class: 'ayuda' }, `y ${libres.length - 8} más libres`) : null);
  }

  // Primer hueco laborable a partir de un instante (fecha + hora)
  function siguienteHueco(fecha, hora) {
    let f = fecha, h = Math.ceil(hora / PASO) * PASO;
    if (h >= J().fin) { f = sumarDias(f, 1); h = J().inicio; }
    if (h < J().inicio) h = J().inicio;
    while (!laborable(f)) f = sumarDias(f, 1);
    return { fecha: f, hora: h };
  }

  function propuestas(c, tr, t) {
    const ini = tr.hora_inicio, fin = tr.hora_inicio + tr.duracion_h;
    const yaEn = new Set(tr.asignados.map((r) => r.id));
    const asignar = (r) => accion(() => api('POST', `/api/tramos/${tr.id}/asignaciones`, { recurso_id: r.id }), `${r.nombre} asignado`);
    const caja = (...hijos) => el('div', { class: 'sol' }, ...hijos);
    switch (c.tipo) {
      case 'operarios': {
        const oficios = (t.requisitos_tipo || []).filter((q) => q.clase === 'operario');
        const suPuesto = (r) => r.linea_id && r.linea_id === tr.linea_id;
        const caps = t.capacidades || [];
        const tieneOficio = (r) => oficios.some((q) => (r.tipos || []).includes(q.id)) || caps.some((q) => (r.capacidades || []).includes(q.id));
        const ocupante = activos('operario').some((r) => suPuesto(r) && !yaEn.has(r.id));
        return caja(el('p', { class: 'ayuda' }, `Faltan ${c.falta} operario(s)${ocupante ? ' · primero quien tiene aquí su puesto' : ''}${oficios.length || caps.length ? ` · luego quien sabe ${[...oficios, ...caps].map((q) => q.nombre).join(', ')}` : ''}:`),
          candidatos(activos('operario').filter((r) => !yaEn.has(r.id)), tr, {
            asignar,
            motivo: (r) => [suPuesto(r) ? 'su puesto' : null, tieneOficio(r) ? 'sabe hacerlo' : null].filter(Boolean).join(' · '),
            prefiere: (r) => (suPuesto(r) ? 2 : 0) + (tieneOficio(r) ? 1 : 0),
          }));
      }
      case 'capacidad': {
        // dos listas: quien la tiene marcada y el resto de operarios (para asignar igualmente si no hay nadie que la sepa)
        const nombre = (t.capacidades || []).find((q) => q.id === c.capacidad_id)?.nombre || 'esa capacidad';
        const sabe = (r) => (r.capacidades || []).includes(c.capacidad_id);
        const conCap = activos('operario').filter((r) => sabe(r) && !yaEn.has(r.id));
        const sinCap = activos('operario').filter((r) => !sabe(r) && !yaEn.has(r.id));
        return caja(
          el('p', { class: 'ayuda' }, `Saben «${nombre}»${c.falta > 1 ? ` · faltan ${c.falta}` : ''}:`),
          c.sin_gente ? el('p', { class: 'ayuda' }, 'Nadie la tiene marcada en Capacidades.') : candidatos(conCap, tr, { asignar, vacio: 'Nadie más la tiene marcada.' }),
          el('div', { class: 'sol-sub' },
            el('p', { class: 'ayuda' }, `No la tienen marcada (asignar igualmente):`),
            candidatos(sinCap, tr, { asignar, vacio: 'No hay más operarios.' })));
      }
      case 'requisito_tipo': {
        const nombre = (t.requisitos_tipo || []).find((q) => q.id === c.tipo_recurso_id)?.nombre || 'ese tipo';
        if (c.sin_alta) {
          return caja(el('p', { class: 'ayuda' }, `No hay ningún «${nombre}» dado de alta. Si es una máquina o subcontrata que no está en el sistema, puedes ignorar el aviso (es leve) o darla de alta.`),
            el('a', { class: 'boton ghost', href: `/recursos.html?tipo=${c.clase || 'maquina'}` }, 'Dar de alta en Recursos'));
        }
        return caja(el('p', { class: 'ayuda' }, `${nombre}${c.falta > 1 ? ` · faltan ${c.falta}` : ''}:`),
          candidatos(activos().filter((r) => (r.tipos || []).includes(c.tipo_recurso_id) && !yaEn.has(r.id)), tr, { asignar }));
      }
      case 'requisito': {
        const r = recurso(c.recurso_id);
        return caja(r ? candidatos([r], tr, { asignar, boton: r.tipo === 'subcontrata' ? 'Confirmar' : 'Asignar' }) : el('p', { class: 'ayuda' }, 'Ese recurso ya no existe.'));
      }
      case 'ausencia': {
        // está de vacaciones / baja / averiado: pasar su parte a otro del mismo oficio o tipo, o quitarlo
        const r = recurso(c.recurso_id) || tr.asignados.find((x) => x.id === c.recurso_id);
        if (!r) return caja();
        const mismos = activos(r.tipo).filter((x) => x.id !== r.id && !yaEn.has(x.id)
          && (!(r.tipos || []).length || (x.tipos || []).some((id) => r.tipos.includes(id))));
        return caja(
          el('p', { class: 'ayuda' }, `Pasar lo de ${r.nombre} a otro${(r.tipos || []).length ? ' de la misma categoría / tipo' : ''}:`),
          candidatos(mismos, tr, {
            boton: 'Cambiar',
            asignar: (x) => accion(() => api('PATCH', `/api/tramos/${tr.id}/asignaciones/${r.id}`, { recurso_id: x.id }), `${r.nombre} → ${x.nombre}`),
          }),
          el('div', { class: 'sol-acc' }, el('button', {
            type: 'button', class: 'ghost mini',
            onclick: () => accion(() => api('DELETE', `/api/tramos/${tr.id}/asignaciones/${r.id}`), `${r.nombre} quitado del tramo`),
          }, `Quitar a ${r.nombre} del tramo`)));
      }
      case 'solape': {
        const r = recurso(c.recurso_id);
        const otro = tramo(c.ids.find((id) => id !== tr.id));
        if (!r) return caja();
        const mismos = activos(r.tipo).filter((x) => x.id !== r.id && !yaEn.has(x.id)
          && (!(r.tipos || []).length || (x.tipos || []).some((id) => r.tipos.includes(id))));
        const primero = otro && otro.hora_inicio < tr.hora_inicio ? otro : tr;
        // ✂️ lo primero: partir la que ya estaba en marcha (la que empezó antes); la otra, solo si no la quita entera
        const partes = otro && r.tipo === 'operario' && !bloqueado(tr) && !bloqueado(otro) ? [[primero, primero === tr ? otro : tr], [primero === tr ? otro : tr, primero]]
          .map(([corta, entra]) => ({ corta, entra, txt: textoCorte(corta, entra, r.id) })).sort((x, y) => x.txt.fuera - y.txt.fuera) : [];
        return caja(
          partes.length ? el('div', { class: 'sol-partir' }, partes.map((x, i) => (i && x.txt.fuera ? null
            : el('button', { type: 'button', class: i ? 'ghost mini' : 'primario mini', onclick: () => partirPor(x.entra, r.id, [x.corta.id]) }, `✂️ Partir ${tarea(x.corta.tarea_id)?.codigo || ''} ${recorta(tarea(x.corta.tarea_id)?.nombre || '', 26)}: ${x.txt.txt}`)))) : null,
          el('p', { class: 'ayuda' }, `${partes.length ? 'O cambia' : 'Cambiar'} a ${r.nombre} en este tramo (${hhmm(ini)}–${hhmm(fin)}) por otro${(r.tipos || []).length ? ' del mismo tipo' : ''}:`),
          candidatos(mismos, tr, {
            boton: 'Cambiar',
            asignar: (x) => accion(() => api('PATCH', `/api/tramos/${tr.id}/asignaciones/${r.id}`, { recurso_id: x.id }), `${r.nombre} → ${x.nombre}`),
          }),
          el('div', { class: 'sol-acc' }, el('span', { class: 'ayuda' }, 'O retrasa lo que viene detrás:'),
            el('button', { type: 'button', class: 'ghost mini', onclick: () => proponerEmpuje(primero.id, { siempre: true }) }, 'Empujar lo siguiente…')));
      }
      case 'jornada': {
        if (c.lado === 'inicio') {
          return caja(el('button', {
            type: 'button', class: 'primario mini',
            onclick: () => accion(() => api('PATCH', `/api/tramos/${tr.id}`, { hora_inicio: J().inicio }), `Empieza a las ${hhmm(J().inicio)}`),
          }, `Empezar a las ${hhmm(J().inicio)}`));
        }
        const fuera = +(fin - Math.max(ini, J().fin)).toFixed(2);
        return caja(
          ini < J().fin ? el('button', {
            type: 'button', class: 'primario mini', title: 'Lo que no cabe queda pendiente en el panel derecho',
            onclick: () => guardarResizeTramo(tr, ini, J().fin),
          }, `Recortar hasta las ${hhmm(J().fin)} (${durTxt(fuera)} quedan pendientes)`) : null,
          el('span', { class: 'ayuda' }, ' Si son horas extra previstas, puedes dejarlo así.'));
      }
      case 'subcontrata_conf':
        return caja(
          el('button', { type: 'button', class: 'primario mini', title: 'Si te lo ha confirmado por teléfono o WhatsApp',
            onclick: () => accion(async () => { await api('POST', `/api/tareas/${t.id}/subcontrata/confirmar`); return 'Días confirmados'; }) }, '✔ Me lo ha confirmado por teléfono'),
          el('a', { class: 'boton ghost mini', href: `/proyectos.html?ot=${t.orden_id}` }, 'Ver en la OT (su enlace y partes)'),
          el('p', { class: 'ayuda' }, 'Se le pide por correo que confirme en su enlace; si cambias sus días, se le vuelve a pedir.'));
      case 'documentos':
        return caja(el('a', { class: 'boton primario mini', href: `/documentacion.html?ambito=operario&id=${c.recurso_id}` }, 'Ver su documentación'),
          el('p', { class: 'ayuda' }, 'Sube el documento renovado o asigna a otra persona.'));
      case 'incidencia':
        return caja(...(c.incidencias || []).map((id) => el('a', { class: 'boton primario mini', href: `/incidencias.html?id=${id}` }, 'Abrir la incidencia')));
      case 'horas_extra': {
        const pend = (tr.extras || []).filter((x) => x.estado === 'pendiente');
        const sinPedir = pend.some((x) => !x.avisado);
        const puedo = window.s360.tiene('autorizar_horas_extra');
        return caja(
          puedo ? el('button', { type: 'button', class: 'primario mini',
            onclick: () => accion(async () => { await api('POST', '/api/horas-extra/decidir', { ids: pend.map((x) => x.id), decision: 'si' }); return 'Horas extra autorizadas'; }),
          }, 'Autorizarlas') : sinPedir ? el('button', { type: 'button', class: 'primario mini',
            onclick: () => dialogoExtras({ tramo_id: tr.id, extras: tr.extras }) }, 'Pedir autorización a Dirección')
            : el('span', { class: 'ayuda' }, 'Pedidas a Dirección; esperando respuesta. '),
          el('button', { type: 'button', class: 'ghost mini',
            onclick: () => accion(async () => { await api('POST', `/api/tramos/${tr.id}/horas-extra/recortar`, {}); return 'Recortado al fin del turno: lo que sobra queda en «Por planificar»'; }),
          }, 'Recortar al fin de su turno'));
      }
      case 'exceso': {
        const nueva = Math.ceil(t.horas_planificadas / PASO) * PASO;
        return caja(
          el('button', {
            type: 'button', class: 'primario mini', title: 'Si el trabajo de verdad lleva más horas',
            onclick: () => accion(() => api('PATCH', `/api/tareas/${t.id}`, { duracion_h: nueva }), `Estimación: ${durTxt(nueva)}`),
          }, `Subir la estimación a ${durTxt(nueva)}`),
          tr.duracion_h - tr.exceso >= PASO ? el('button', {
            type: 'button', class: 'ghost mini',
            onclick: () => guardarResizeTramo(tr, ini, fin - tr.exceso),
          }, `Recortar este tramo ${durTxt(tr.exceso)}`) : null);
      }
      case 'festivo': {
        const puede = window.s360.tiene('autorizar_horas_extra');
        const mover = () => { const f = siguienteHueco(sumarDias(tr.fecha, 1), tr.hora_inicio).fecha; return el('button', { type: 'button', class: 'ghost mini', onclick: () => accion(async () => { await api('PATCH', `/api/tramos/${tr.id}`, { fecha: f }); if (estado.periodo === 'dia') estado.fecha = f; return `Movido al ${fechaCorta(f)}`; }) }, `Mover al ${fechaCorta(f)} (laborable)`); };
        if (puede) {
          return caja(tr.festivo_aut?.motivo ? el('p', { class: 'ayuda' }, `Motivo: «${tr.festivo_aut.motivo}»`) : null,
            el('button', { type: 'button', class: 'primario mini', onclick: () => accion(() => api('POST', `/api/tramos/${tr.id}/festivo`, { decision: 'autorizar' }), '✔ Autorizado trabajar en festivo') }, '✔ Autorizar'),
            el('button', { type: 'button', class: 'ghost mini peligro', onclick: () => accion(() => api('POST', `/api/tramos/${tr.id}/festivo`, { decision: 'rechazar' }), 'No autorizado: quitado del cuadrante, sus horas vuelven a «Por planificar»') }, '✕ No autorizar (quitarlo)'),
            mover());
        }
        if (c.festivo_estado === 'pendiente') return caja(el('p', { class: 'ayuda' }, '⏳ Esperando a que Dirección lo autorice.'), mover());
        return caja(el('button', { type: 'button', class: 'primario mini', onclick: async () => {
          const m = await pedirFestivo({ fecha: tr.fecha, nombre: festivoDe(tr.fecha)?.nombre || 'festivo' }, 'Este trabajo está en un festivo sin autorización de Dirección.');
          if (m != null) accion(() => api('POST', `/api/tramos/${tr.id}/festivo/pedir`, { motivo: m }), 'Autorización pedida a Dirección');
        } }, 'Pedir autorización a Dirección'), mover());
      }
      case 'dependencia': {
        const previa = (t.dependencias || []).find((d) => d.id === c.previa_id);
        if (!c.libre) {
          return caja(el('p', { class: 'ayuda' }, `Planifica antes «${previa?.nombre || 'la tarea previa'}».`),
            previa && tarea(previa.id) ? el('button', { type: 'button', class: 'ghost mini', onclick: () => seleccionar({ tipo: 'tarea', id: previa.id }) }, 'Ver esa tarea') : null);
        }
        const dest = siguienteHueco(c.libre.fecha, c.libre.hora);
        return caja(el('button', {
          type: 'button', class: 'primario mini',
          onclick: () => accion(async () => {
            await api('PATCH', `/api/tramos/${tr.id}`, { fecha: dest.fecha, hora_inicio: dest.hora });
            if (estado.periodo === 'dia') estado.fecha = dest.fecha;
            return `Tramo movido al ${fechaCorta(dest.fecha)} a las ${hhmm(dest.hora)}`;
          }),
        }, `Mover a ${fechaCorta(dest.fecha)} · ${hhmm(dest.hora)}`),
        el('span', { class: 'ayuda' }, ` cuando ya ha terminado «${previa?.nombre || 'la previa'}»`),
        el('div', {}, el('button', { type: 'button', class: 'ghost mini', title: 'Correr esta y todo lo que va detrás, en cadena, con vista previa', onclick: () => revisarCadena(c.previa_id, { avisar: true }) }, '⇉ Correr la cadena'),
          el('span', { class: 'ayuda' }, ' esta y lo que va detrás de ella')));
      }
      case 'puesto': {
        // dos trabajos a la vez en un puesto: retrasar este hasta que quede libre, o pasarlo a otro puesto libre
        const otro = tramo(c.ids.find((id) => id !== tr.id));
        const area = estado.datos.lineas.find((l) => l.id === tr.linea_id);
        const libreA = otro ? otro.hora_inicio + otro.duracion_h : c.libre;
        const dest = siguienteHueco(tr.fecha, libreA);
        const libres = estado.datos.lineas.filter((l) => l.exclusiva && l.id !== tr.linea_id && l.activo
          && (l.departamento_id === area?.departamento_id)
          && !estado.datos.tramos.some((x) => x.linea_id === l.id && x.fecha === tr.fecha && x.hora_inicio < fin && ini < x.hora_inicio + x.duracion_h));
        const mover = (cambios, txt) => accion(async () => {
          await api('PATCH', `/api/tramos/${tr.id}`, cambios);
          if (cambios.fecha && estado.periodo === 'dia') estado.fecha = cambios.fecha;
          return txt;
        });
        return caja(
          el('button', { type: 'button', class: 'primario mini', onclick: () => mover({ fecha: dest.fecha, hora_inicio: dest.hora }, `Movido a las ${hhmm(dest.hora)}`) },
            `Empezar ${dest.fecha === tr.fecha ? '' : fechaCorta(dest.fecha) + ' '}a las ${hhmm(dest.hora)} (cuando queda libre)`),
          libres.length ? el('div', { class: 'sol-acc' }, el('span', { class: 'ayuda' }, 'O pasarlo a un puesto libre a esa hora:'),
            ...libres.slice(0, 6).map((l) => el('button', { type: 'button', class: 'ghost mini', onclick: () => mover({ linea_id: l.id }, `Pasado a ${l.nombre}`) }, l.nombre))) : null);
      }
      case 'retraso_taller': {
        // el taller dice que termina más tarde: solo se avisa; lo que va después avisará si empieza antes
        return caja(el('p', { class: 'ayuda' }, 'Lo ha puesto el taller en su enlace de seguimiento. El plan no se mueve solo: alarga este trabajo (arrastra el tramo o «Repartir») y revisa lo que va después, que avisará si empieza antes de su fecha.'),
          el('a', { class: 'ghost mini', href: `/proyectos.html?ot=${t?.orden_id || ''}` }, 'Ver la OT y lo que dice el taller ↗'));
      }
      default: return caja();
    }
  }

  // Avisos de un tramo, cada uno con su «Solucionar»
  // dentro del detalle de una tarea, sus avisos no repiten su código y nombre: «1/2 operarios asignados»
  const cortoN = (n, max = 26) => {
    const x = String(n || '').trim();
    if (x.length <= max) return x.toLowerCase();
    const c = x.slice(0, max); return `${c.slice(0, c.lastIndexOf(' ') > 10 ? c.lastIndexOf(' ') : max).toLowerCase()}…`;
  };
  function avisoSinTarea(m, t) {
    const pre = `${t.codigo || t.orden_codigo} ${cortoN(t.nombre)}`;
    if (!m.startsWith(pre)) return m;
    let r = m.slice(pre.length).replace(/^ \(tramo \d+\)/, '');
    r = r.replace(/^:\s*/, '').replace(/^\s+/, '');
    return r ? r[0].toUpperCase() + r.slice(1) : m;
  }

  function listaAvisos(tr, t) {
    const lista = conflictosDe(tr.id);
    if (!lista.length) return el('span', { class: 'dep-ok' }, 'ninguno');
    return el('ul', { class: 'avisos-det' }, lista.map((c) => {
      const k = claveAviso(c);
      const abierto = estado.solucion === k;
      return el('li', { class: c.leve ? 'leve' : '' },
        el('div', { class: 'aviso-l' },
          el('span', {}, avisoSinTarea(c.mensaje, t)),
          puedeEditar() && tieneSolucion(c) ? el('button', {
            type: 'button', class: `ghost mini${abierto ? ' activo' : ''}`, 'aria-expanded': abierto ? 'true' : 'false',
            onclick: () => { estado.solucion = abierto ? null : k; pintarDetalle(); },
          }, abierto ? 'Ocultar' : 'Solucionar') : null),
        abierto ? propuestas(c, tr, t) : null);
    }));
  }

  // Cuánto del tramo ocupa cada uno (persona o máquina): se pulsa la hora y se elige. El toro, 30 minutos de una tarea de 1 h.
  let franjaAbierta = null;
  function franjaDe(tr, r, editar) {
    const txt = `${hhmm(r.desde)}–${hhmm(r.hasta)} · ${ratoTxt(r.hasta - r.desde)}`;
    if (!editar || tr.duracion_h <= PASO) return [el('span', { class: `franja-txt${r.propia ? ' propia' : ''}` }, txt)];
    const clave = `${tr.id}-${r.id}`; const abierta = franjaAbierta === clave;
    const boton = el('button', { type: 'button', class: `franja-txt franja-btn${r.propia ? ' propia' : ''}`, 'aria-expanded': abierta ? 'true' : 'false',
      title: `Cambiar cuánto rato está ${r.nombre} en este tramo`, onclick: () => { franjaAbierta = abierta ? null : clave; pintarDetalle(); } }, `${txt} ✎`);
    if (!abierta) return [boton];
    const ini = tr.hora_inicio, fin = +(ini + tr.duracion_h).toFixed(4), dur = +(r.hasta - r.desde).toFixed(4);
    const poner = (a, b) => (a === r.desde && b === r.hasta ? null : guardarFranja(tr, r, a, b));
    const horas = []; for (let h = ini; h <= fin + 1e-6; h += PASO) horas.push(+h.toFixed(4));
    const sel = (etq, lista, v, alCambiar) => el('select', { 'aria-label': `${etq}: ${r.nombre}`, onchange: (ev) => alCambiar(Number(ev.target.value)) },
      [...new Set([...lista, v])].sort((a, b) => a - b).map((h) => el('option', { value: h, selected: h === v }, hhmm(h))));
    const ratos = [0.25, 0.5, 1, 2, 4].filter((h) => h < tr.duracion_h);
    return [boton, el('div', { class: 'franja-ed' },
      el('div', { class: 'grupo-botones', role: 'group', 'aria-label': `Rato de ${r.nombre}` },
        ratos.map((h) => el('button', { type: 'button', class: h === dur ? 'activo' : 'ghost', onclick: () => { const a = Math.min(r.desde, fin - h); poner(a, a + h); } }, ratoTxt(h))),
        el('button', { type: 'button', class: dur === tr.duracion_h ? 'activo' : 'ghost', onclick: () => poner(ini, fin) }, 'Todo el tramo')),
      el('span', { class: 'franja-hs' }, 'de ', sel('Desde', horas.filter((h) => h < fin), r.desde, (a) => poner(a, Math.min(fin, a + dur))),
        ' a ', sel('Hasta', horas.filter((h) => h > r.desde), r.hasta, (b) => poner(r.desde, b))))];
  }

  function seccionTramo(t, tr, pend, editar) {
    const ops = tr.asignados.filter((r) => r.tipo === 'operario').length;
    const maxH = Math.max(PASO, H_FIN() - tr.hora_inicio);
    const hastaFin = Math.max(PASO, finDelDia(tr.hora_inicio) - tr.hora_inicio);
    const opciones = [...new Set([2, 4, 8, hastaFin, tr.duracion_h])].filter((h) => h <= maxH).sort((a, b) => a - b);

    const sec = el('div', { class: 'tramo-det' },
      el('h4', {}, `Tramo ${tr.indice} de ${t.tramos.length}${pend ? '+' : ''}`),
      el('dl', {},
        el('dt', {}, 'Cuándo'), el('dd', {}, `${fechaLarga(tr.fecha)} · ${hhmm(tr.hora_inicio)}–${hhmm(tr.hora_inicio + tr.duracion_h)}`),
        (tr.extras || []).length ? el('dt', {}, 'Horas extra') : null,
        (tr.extras || []).length ? el('dd', {}, (tr.extras || []).map((x) => el('div', { class: `hx-det ${x.estado}` },
          `${x.nombre}: ${hhmm(x.desde)}–${hhmm(x.hasta)} · ${durTxt(x.horas)} · `,
          x.estado === 'autorizada' ? '✔ autorizadas' : x.estado === 'rechazada' ? `✗ no autorizadas${x.nota ? ` («${x.nota}»)` : ''}` : x.avisado ? '⏳ pedidas a Dirección' : '⏳ sin pedir',
          x.motivo ? ` · «${x.motivo}»` : ''))) : null,
        tr.exceso ? el('dt', {}, 'Exceso') : null,
        tr.exceso ? el('dd', { class: 'exc' }, `${durTxt(tr.exceso)} de este tramo van por encima de lo estimado`) : null,
        el('dt', {}, 'Asignado'), el('dd', {},
          tr.asignados.length ? el('ul', { class: 'lista-asig' }, tr.asignados.map((r) => el('li', {},
            el('span', { class: 'chip' }, r.nombre,
              editar ? el('button', {
                title: `Quitar ${r.nombre}`, 'aria-label': `Quitar ${r.nombre}`,
                onclick: () => accion(() => api('DELETE', `/api/tramos/${tr.id}/asignaciones/${r.id}`), `${r.nombre} quitado`),
              }, '×') : null),
            ...franjaDe(tr, r, editar)))) : '—',
          ops < t.operarios_req ? el('div', { class: 'ayuda' }, `Faltan ${t.operarios_req - ops} operario(s): arrástralos al bloque`) : null),
        el('dt', {}, 'Avisos'), el('dd', {}, listaAvisos(tr, t)),
      ),
    );
    if (!editar) return sec;

    sec.append(
      el('div', { class: 'horas-tramo' },
        el('span', { class: 'etq' }, 'Horas de este tramo'),
        el('div', { class: 'grupo-botones', role: 'group', 'aria-label': 'Horas de este tramo' },
          opciones.map((h) => el('button', {
            type: 'button', class: h === tr.duracion_h ? 'activo' : 'ghost', 'aria-pressed': h === tr.duracion_h ? 'true' : 'false',
            title: h === hastaFin ? 'Hasta el fin de jornada' : '',
            onclick: () => h !== tr.duracion_h && guardarResizeTramo(tr, tr.hora_inicio, tr.hora_inicio + h),
          }, h === hastaFin && ![2, 4, 8].includes(h) ? `${durTxt(h)} (fin)` : durTxt(h))))),
      el('div', { class: 'acciones' },
        el('button', {
          type: 'button', class: 'ghost',
          title: 'Retrasa los tramos posteriores de hoy que comparten área u operario y ahora se solapan con este',
          onclick: () => proponerEmpuje(tr.id, { siempre: true }),
        }, 'Empujar lo siguiente…'),
        pend ? el('button', {
          type: 'button', class: 'primario',
          title: `Crea tramos de ${J().horas}h a las ${hhmm(J().inicio)} en los días laborables siguientes (sin festivos), con la misma área y los mismos recursos (salvo quien esté ausente ese día)`,
          onclick: () => accion(async () => {
            const r = await api('POST', `/api/tramos/${tr.id}/repartir`, {});
            const extra = [r.festivos_saltados?.length ? `${r.festivos_saltados.length} festivo(s) saltado(s)` : null,
              r.dias_con_ausencias ? `${r.dias_con_ausencias} día(s) sin alguien que estaba ausente` : null].filter(Boolean).join(' · ');
            return `Repartidas ${durTxt(pend)} en ${r.creados} día(s), hasta el ${fechaCorta(r.hasta)}${extra ? ` (${extra})` : ''}`;
          }),
        }, `Repartir ${durTxt(pend)} en días siguientes`) : null,
        el('label', { class: 'etq mover-dia' }, 'Mover a ',
          el('input', {
            type: 'date', value: tr.fecha, 'aria-label': 'Mover el tramo a otro día',
            onchange: (ev) => ev.target.value && ev.target.value !== tr.fecha && accion(async () => {
              await api('PATCH', `/api/tramos/${tr.id}`, { fecha: ev.target.value });
              estado.fecha = ev.target.value;
              return `Tramo movido al ${fechaCorta(ev.target.value)}`;
            }).then(() => revisarCadena(t.id)),
          })),
        el('button', {
          type: 'button', class: 'ghost borrar',
          onclick: () => accion(async () => {
            await api('DELETE', `/api/tramos/${tr.id}`);
            estado.sel = { tipo: 'tarea', id: t.id };
            return 'Tramo quitado: sus horas vuelven a pendientes';
          }),
        }, 'Quitar del cuadrante'),
      ),
    );
    return sec;
  }

  function irATramo(x) {
    estado.sel = { tipo: 'tramo', id: x.id };
    const [a, b] = rangoCarga();
    if (x.fecha < a || x.fecha > b || (estado.periodo === 'dia' && x.fecha !== estado.fecha)) { estado.fecha = x.fecha; cargar(); return; }
    pintar();
    document.querySelector(`[data-tramo="${x.id}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function seleccionar(sel) {
    estado.sel = sel;
    pintarRecursos();
    pintarCalendario();
    pintarOrdenes();
    pintarDetalle();
    aplicarFiltro();
    destacarOT();
  }


  function aplicarFiltro() {
    const q = estado.filtro.trim().toLowerCase();
    document.querySelectorAll('[data-buscar]').forEach((n) => {
      n.classList.toggle('atenuado', !!q && !n.dataset.buscar.includes(q));
    });
  }

  // Ejecuta una acción, muestra el mensaje (fijo o devuelto por la acción) y recarga
  // Anchos de los paneles laterales: se arrastran los divisores (o flechas con el foco; doble clic = por defecto)
  function prepararDivisores() {
    const tab = $('main.tablero');
    if (!tab) return;
    const PANELES = {
      rec: { def: 250, titulo: 'Ancho de Recursos disponibles', signo: 1 },
      ord: { def: 310, titulo: 'Ancho de Por planificar', signo: -1 },
    };
    const MIN = 180, CAL_MIN = 420;
    const ancho = (k) => Number(leerPref(`ancho-${k}`, PANELES[k].def)) || PANELES[k].def;
    const maximo = (k) => {
      const otro = k === 'rec' ? 'ord' : 'rec';
      return Math.max(MIN, tab.clientWidth - 40 - 32 - ancho(otro) - CAL_MIN);
    };
    const poner = (k, v, guardar) => {
      v = Math.round(Math.min(Math.max(v, MIN), maximo(k)));
      tab.style.setProperty(`--ancho-${k}`, `${v}px`);
      divs[k].setAttribute('aria-valuenow', String(v));
      divs[k].setAttribute('aria-valuemax', String(Math.round(maximo(k))));
      if (guardar) guardarPref(`ancho-${k}`, String(v));
      return v;
    };
    const divs = {};
    for (const [k, p] of Object.entries(PANELES)) {
      const d = el('div', {
        class: `divisor divisor-${k}`, role: 'separator', tabindex: '0', 'aria-orientation': 'vertical',
        'aria-label': p.titulo, 'aria-valuemin': String(MIN),
        title: `${p.titulo}: arrastra para ajustar · doble clic para volver al ancho normal`,
      });
      d.addEventListener('pointerdown', (ev) => {
        if (ev.button !== 0) return;
        ev.preventDefault();
        const x0 = ev.clientX, w0 = ancho(k);
        d.setPointerCapture(ev.pointerId);
        d.classList.add('activo'); document.body.classList.add('redimensionando');
        const mover = (e) => poner(k, w0 + p.signo * (e.clientX - x0), false);
        const soltar = (e) => {
          poner(k, w0 + p.signo * (e.clientX - x0), true);
          d.classList.remove('activo'); document.body.classList.remove('redimensionando');
          d.removeEventListener('pointermove', mover); d.removeEventListener('pointerup', soltar); d.removeEventListener('pointercancel', soltar);
        };
        d.addEventListener('pointermove', mover); d.addEventListener('pointerup', soltar); d.addEventListener('pointercancel', soltar);
      });
      d.addEventListener('dblclick', () => poner(k, p.def, true));
      d.addEventListener('keydown', (ev) => {
        const paso = ev.shiftKey ? 64 : 16;
        let dx = 0;
        if (ev.key === 'ArrowRight') dx = paso; else if (ev.key === 'ArrowLeft') dx = -paso;
        else if (ev.key === 'Home') { ev.preventDefault(); poner(k, p.def, true); return; }
        if (!dx) return;
        ev.preventDefault();
        poner(k, ancho(k) + p.signo * dx, true);
      });
      divs[k] = d;
      tab.append(d);
    }
    const aplicar = () => { for (const k of Object.keys(PANELES)) poner(k, ancho(k), false); };
    aplicar();
    window.addEventListener('resize', aplicar);
  }

  /* ⇉ Lo que va detrás: tras mover a mano una tarea, si alguna que depende de ella quedaría antes de que acabe, se
     enseña qué se correría (días, personas que se quitan por no estar libres, entregas que no llegan, 📌 fijadas que
     no caben) y se elige: correr la cadena o dejarlo así (queda el aviso de dependencia). Se puede deshacer. */
  async function revisarCadena(tareaId, { avisar = false } = {}) {
    if (!puedeEditar() || revisandoCadena) return;
    revisandoCadena = true;
    let v;
    try { v = await api('POST', '/api/plan-vista/reorganizar', { tarea_id: tareaId, tras: true }); } catch { revisandoCadena = false; return; }
    if (!v.tareas.length && !v.bloqueadas?.length) revisandoCadena = false;
    if (!v.tareas.length && !v.bloqueadas?.length) { if (avisar) toast('No hay nada que se pueda correr (lo que pisa ya tiene horas reales o está cerrado)', true); return; }
    const avisos = [...new Set(v.tareas.flatMap((t) => (t.avisos || []).map((a) => a.texto)))];
    const entregas = v.tareas.filter((t) => t.entrega && !t.entrega.ok).map((t) => `OT ${t.ot}: ${t.entrega.texto}`);
    const d = el('dialog', { class: 'dlg-cadena' },
      el('h3', {}, '⇉ Lo que va detrás de esta tarea'),
      v.tareas.length ? el('p', {}, `Al moverla, ${v.tareas.length} tarea${v.tareas.length > 1 ? 's que dependen' : ' que depende'} de ella empezaría${v.tareas.length > 1 ? 'n' : ''} antes de que acabe. Se pueden correr lo justo, en cadena (${v.n} tramos). Las personas se mantienen si ese día están libres.`) : null,
      v.tareas.length ? el('table', { class: 'fc-tabla' }, el('tbody', {}, v.tareas.map((t) => el('tr', {},
        el('td', {}, el('b', {}, t.codigo), ` ${t.nombre}`),
        el('td', {}, `+${t.dias} día${t.dias > 1 ? 's' : ''}`),
        el('td', {}, `${fechaCorta(t.desde)} → `, el('b', {}, fechaCorta(t.a))),
        el('td', { class: 'ayuda' }, t.tras ? `tras ${t.tras.codigo}${t.tras.espera_h ? ` +${t.tras.espera_h} h` : ''}` : ''))))) : null,
      v.bloqueadas?.length ? el('div', { class: 'cad-aviso r' }, el('b', {}, '📌 Fijadas que no caben (no se mueven):'),
        el('ul', {}, v.bloqueadas.map((b) => el('li', {}, `${b.codigo} ${b.nombre}: está el ${fechaCorta(b.desde)} y necesitaría el ${fechaCorta(b.necesita)}`)))) : null,
      entregas.length ? el('div', { class: 'cad-aviso r' }, el('b', {}, '⚠ Entregas:'), el('ul', {}, entregas.map((x) => el('li', {}, x)))) : null,
      avisos.length ? el('div', { class: 'cad-aviso' }, el('b', {}, 'Avisos:'), el('ul', {}, avisos.map((x) => el('li', {}, x)))) : null,
      el('div', { class: 'dlg-capsula-pie' },
        el('button', { type: 'button', class: 'ghost', onclick: () => { d.close(); toast('Dejado así: la dependencia queda marcada en conflictos'); } }, 'Dejarlo así'),
        v.tareas.length ? el('button', { type: 'button', class: 'primario', onclick: async (ev) => {
          ev.target.disabled = true;
          try {
            const x = await api('POST', '/api/reorganizar', { tarea_id: tareaId, tras: true });
            d.close(); toast(`⇉ ${x.resumen}. Se puede deshacer desde el historial de la OT.`);
          } catch (e) { toast(e.message, true); ev.target.disabled = false; return; }
          await cargar(); avisarPadre('cambio');
        } }, '⇉ Correr la cadena') : null));
    document.body.append(d); d.addEventListener('close', () => { d.remove(); revisandoCadena = false; }); d.showModal();
  }
  let revisandoCadena = false;

  /* ⚠ Choque al asignar: si la persona (o máquina) ya está a esa hora en otra tarea, se pregunta en el momento dónde se
     queda, y para la otra se proponen sustitutos del mismo tipo libres a esa hora (primero los que saben hacerla).
     También se puede quitar de la otra sin sustituto o dejarlo así (queda el aviso de solape). */
  /* ✂️ Una tarea interrumpe a otra de la misma persona: la que estaba en marcha se parte y conserva su hora de fin */
  function textoCorte(corta, entra, recursoId) {
    const de = (x) => { const r = x.asignados.find((a) => a.id === recursoId); return { a: r?.desde ?? x.hora_inicio, b: r?.hasta ?? x.hora_inicio + x.duracion_h }; };
    const c = de(corta); const e = de(entra); const antes = e.a > c.a; const despues = e.b < c.b;
    return { fuera: !antes && !despues, txt: antes && despues ? `hasta las ${hhmm(e.a)} y sigue de ${hhmm(e.b)} a ${hhmm(c.b)}` : antes ? `acaba a las ${hhmm(e.a)}` : despues ? `empieza a las ${hhmm(e.b)}` : 'sale de ese rato y vuelve a «Por planificar»' };
  }
  const partirPor = (entra, recursoId, ids) => accion(async () => (await api('POST', `/api/tramos/${entra.id}/interrumpir`, { recursos: [recursoId], tramos: ids })).hecho);

  async function revisarChoque(tramoId, recursoId) {
    const tr = tramo(tramoId); const r = recurso(recursoId);
    if (!tr || !r || !puedeEditar()) return;
    const yo = tr.asignados.find((a) => a.id === recursoId); if (!yo) return;
    const ini = yo.desde ?? tr.hora_inicio; const fin = yo.hasta ?? tr.hora_inicio + tr.duracion_h;
    const otros = ocupaciones(recursoId, tr.fecha, tr.id).filter((o) => o.desde < fin && ini < o.hasta && !bloqueado(o.x));
    if (!otros.length) return;
    const o = otros[0]; const tA = tarea(tr.tarea_id); const tB = tarea(o.x.tarea_id);
    const nomT = (t, x, d, h) => [el('b', {}, t?.codigo || t?.orden_codigo || ''), ` ${t?.nombre || ''}`, el('div', { class: 'ayuda' }, `${t?.proyecto || ''} · ${hhmm(d)}–${hhmm(h)}${x.linea_id ? ` · ${estado.datos.lineas.find((l) => l.id === x.linea_id)?.nombre || ''}` : ''}`)];
    const abajo = el('div', { class: 'choq-abajo' });
    const d = el('dialog', { class: 'dlg-cadena dlg-choque' },
      el('h3', {}, `⚠ ${r.nombre} ya está a esa hora en otra tarea`),
      el('p', { class: 'ayuda' }, `${fechaCorta(tr.fecha)}: ${hhmm(Math.max(ini, o.desde))}–${hhmm(Math.min(fin, o.hasta))} coinciden.${otros.length > 1 ? ` (Y en ${otros.length - 1} más.)` : ''}`),
      r.tipo === 'operario' ? el('div', { class: 'sol-partir' }, el('button', { type: 'button', class: 'primario', onclick: () => { d.close(); partirPor(tr, r.id, otros.map((x) => x.x.id)); } }, `✂️ Es una interrupción: partir ${tB?.codigo || ''} (${textoCorte(o.x, tr, r.id).txt})`),
        el('p', { class: 'ayuda' }, `${r.nombre} hace las dos. ${tB?.nombre || 'La otra'} conserva su hora de fin.`)) : null,
      el('p', {}, el('b', {}, r.tipo === 'operario' ? `O elige dónde quieres a ${r.nombre}:` : `¿Dónde quieres a ${r.nombre}?`)),
      el('div', { class: 'choq-op' },
        el('button', { type: 'button', class: 'choq-t', onclick: (ev) => elegir(ev, tr, o.x, tB) }, ...nomT(tA, tr, ini, fin), el('small', {}, 'la que acabas de asignar')),
        el('button', { type: 'button', class: 'choq-t', onclick: (ev) => elegir(ev, o.x, tr, tA) }, ...nomT(tB, o.x, o.desde, o.hasta), el('small', {}, 'donde ya estaba'))),
      abajo,
      el('div', { class: 'dlg-capsula-pie' },
        el('button', { type: 'button', class: 'ghost', onclick: () => d.close() }, 'Dejarlo así (queda el aviso)')));
    function elegir(ev, queda, sale, tSale) {
      d.querySelectorAll('.choq-t').forEach((b) => b.classList.toggle('on', b === ev.currentTarget));
      const capT = (tSale?.capacidades || []).map((k) => k.id);
      const mismos = activos(r.tipo).filter((x) => x.id !== r.id && !sale.asignados.some((a) => a.id === x.id)
        && (!(r.tipos || []).length || (x.tipos || []).some((id) => r.tipos.includes(id))));
      const sabe = (x) => capT.length > 0 && capT.every((id) => (x.capacidades || []).includes(id));
      const cerrar = async (fn, msg) => { d.close(); await accion(fn, msg); };
      abajo.replaceChildren(
        el('p', {}, `Se queda en `, el('b', {}, `${tarea(queda.tarea_id)?.codigo || ''}`), `. En `, el('b', {}, `${tSale?.codigo || ''} ${tSale?.nombre || ''}`), ` pon a otro${(r.tipos || []).length ? ' del mismo tipo' : ''}:`),
        candidatos(mismos, sale, { boton: 'Poner', prefiere: sabe, motivo: 'sabe hacerla',
          asignar: (x) => cerrar(() => api('PATCH', `/api/tramos/${sale.id}/asignaciones/${r.id}`, { recurso_id: x.id }), `${r.nombre} se queda en ${tarea(queda.tarea_id)?.codigo || ''}; ${x.nombre} va a ${tSale?.codigo || ''}`),
          vacio: 'No hay nadie más de su tipo dado de alta.' }),
        el('div', { class: 'sol-acc' },
          el('button', { type: 'button', class: 'ghost mini', onclick: () => cerrar(() => api('DELETE', `/api/tramos/${sale.id}/asignaciones/${r.id}`), `${r.nombre} quitado de ${tSale?.codigo || ''}: queda sin asignar`) }, `Quitarle de ${tSale?.codigo || 'ahí'} sin sustituto`)));
    }
    document.body.append(d); d.addEventListener('close', () => d.remove()); d.showModal();
  }

  // ↩ Un tramo cerrado en el parte que al final no se hizo: se deshace el cierre y pasa a otro día (misma hora)
  function noSeHizo(tr) {
    const t = tarea(tr.tarea_id);
    let f = hoyISO() > tr.fecha ? hoyISO() : sumarDias(tr.fecha, 1);
    while (!laborable(f)) f = sumarDias(f, 1);
    const inp = el('input', { type: 'date', value: f, min: hoyISO() < tr.fecha ? hoyISO() : tr.fecha });
    const d = el('dialog', { class: 'dlg-cadena' },
      el('h3', {}, '↩ No se hizo: pasarlo a otro día'),
      el('p', {}, el('b', {}, `${t.codigo || ''} ${t.nombre}`), ` · ${fechaCorta(tr.fecha)} ${hhmm(tr.hora_inicio)}–${hhmm(tr.hora_inicio + tr.duracion_h)}`),
      el('p', { class: 'ayuda' }, `Se deshace el cierre del parte${tr.real_h ? ` y se borran las ${durTxt(+tr.real_h.toFixed(2))} apuntadas a este tramo` : ''}. El tramo pasa al día que elijas, a la misma hora y con las mismas personas.`),
      el('p', { class: 'ayuda' }, 'Si el operario estuvo en otra obra, apunta esas horas en el parte de ese día.'),
      el('label', {}, 'Pasarlo al ', inp),
      el('div', { class: 'dlg-capsula-pie' },
        el('button', { type: 'button', class: 'ghost', onclick: () => d.close() }, 'Cancelar'),
        el('button', { type: 'button', class: 'primario', onclick: async () => {
          const nf = inp.value; if (!nf) return;
          d.close();
          estado.sel = { tipo: 'tramo', id: tr.id };
          await accion(async () => {
            await api('POST', `/api/tramos/${tr.id}/no-se-hizo`, { fecha: nf });
            return `Pasado al ${fechaCorta(nf)} (${hhmm(tr.hora_inicio)})`;
          });
          await revisarCadena(tr.tarea_id);
        } }, 'Pasarlo')));
    document.body.append(d); d.showModal(); inp.focus();
    d.addEventListener('close', () => d.remove());
  }

  async function accion(fn, okMsg) {
    try { const r = await fn(); toast(typeof r === 'string' ? r : okMsg); soloCambio = true; } catch (e) { toast(e.message, true); }
    await cargar();
    avisarPadre('cambio');
  }

  function finArrastre() {
    estado.arrastre = null;
    document.querySelectorAll('.drop, .recibe').forEach((n) => n.classList.remove('drop', 'recibe'));
    document.querySelectorAll('.marca-drop').forEach((n) => n.remove());
  }

  /* ---------- falta / ausencia rápida desde el cuadrante ---------- */
  // Nombre de operario que abre el apunte de ausencia (vistas por operarios)
  function nombreOperario(r) {
    if (!puedeAusencias()) return r.nombre;
    return el('button', { type: 'button', class: 'nom-op', title: 'Apuntar falta o ausencia', onclick: () => abrirAusencia(r) }, r.nombre);
  }
  // Día al que se refiere el apunte: el de la vista día; en semana / mes, hoy si cae dentro
  function fechaRef() {
    if (estado.periodo === 'dia') return estado.fecha;
    const [a, b] = rangoPeriodo();
    const hoy = hoyISO();
    return hoy >= a && hoy <= b ? hoy : a;
  }
  const TIPOS_AUS = {
    operario: [['falta', 'Falta'], ['baja', 'Baja'], ['permiso', 'Permiso'], ['vacaciones', 'Vacaciones'], ['formacion', 'Formación'], ['otro', 'Otro']],
    maquina: [['averia', 'Avería'], ['mantenimiento', 'Mantenimiento'], ['itv', 'ITV / revisión'], ['otro', 'Otro']],
  };
  TIPOS_AUS.subcontrata = TIPOS_AUS.maquina;

  function abrirAusencia(r, fecha = fechaRef()) {
    let d = $('#dlg-ausencia');
    if (!d) {
      d = el('dialog', { id: 'dlg-ausencia', class: 'dlg-ausencia', 'aria-labelledby': 'aus-tit' });
      document.body.append(d);
    }
    const hHora = (v) => { const [h, m] = v.split(':').map(Number); return h + (m || 0) / 60; };
    const cuando = el('select', { 'aria-label': 'Cuánto' },
      el('option', { value: 'dia' }, 'Todo el día'),
      el('option', { value: 'desde' }, 'Se fue a las…'),
      el('option', { value: 'hasta' }, 'Llegó a las…'));
    const hora = el('input', { type: 'time', step: 900, value: '10:00', hidden: true, 'aria-label': 'Hora' });
    cuando.onchange = () => { hora.hidden = cuando.value === 'dia'; };
    const dia = el('input', { type: 'date', value: fecha, 'aria-label': 'Día' });
    const notas = el('input', { placeholder: 'Notas (opcional)', maxlength: 500, 'aria-label': 'Notas' });
    const ya = el('div', { class: 'aus-ya' });

    const pintarYa = () => {
      const lista = ausenciasDe(r.id, dia.value);
      const justificar = (a, v, txt) => el('button', {
        type: 'button', class: `ghost mini${a.justificante === v ? ' activo' : ''}`, 'aria-pressed': a.justificante === v ? 'true' : 'false',
        onclick: () => accion(async () => { await api('PATCH', `/api/ausencias/${a.id}`, { justificante: v }); d.close(); return `Falta ${txt}`; }),
      }, txt);
      ya.replaceChildren(...lista.map((a) => el('div', { class: 'aus-ya-fila' },
        el('span', {}, `Ya apuntado: ${a.texto}${a.notas ? ` · ${a.notas}` : ''}`),
        a.tipo === 'falta' ? el('span', { class: 'aus-justif' }, 'Justificante:',
          justificar(a, 'si', 'justificada'), justificar(a, 'no', 'sin justificar'), justificar(a, 'pendiente', 'pendiente')) : null,
        el('button', {
          type: 'button', class: 'ghost mini borrar',
          onclick: () => accion(async () => { await api('DELETE', `/api/ausencias/${a.id}`); d.close(); return 'Ausencia quitada'; }),
        }, 'Quitar'))));
    };
    dia.onchange = pintarYa;

    const guardar = (tipo, nombre) => accion(async () => {
      const cuerpo = { recurso_id: r.id, tipo, desde: dia.value, hasta: dia.value, notas: notas.value };
      if (cuando.value === 'desde') { cuerpo.hora_desde = hHora(hora.value); cuerpo.hora_hasta = Math.max(J().fin, cuerpo.hora_desde + 0.25); }
      if (cuando.value === 'hasta') { cuerpo.hora_desde = J().inicio; cuerpo.hora_hasta = hHora(hora.value); }
      const x = await api('POST', '/api/ausencias', cuerpo);
      d.close();
      return `${r.nombre}: ${nombre.toLowerCase()} el ${fechaCorta(dia.value)}${tipo === 'falta' ? ' (pendiente de justificante)' : ''}`
        + (x.afectados.length ? ` · tenía ${x.afectados.length} tramo(s): reasígnalo desde «Solucionar» en los avisos` : '');
    });

    d.replaceChildren(
      el('div', { class: 'dlg-cab' },
        el('h2', { id: 'aus-tit' }, r.nombre),
        el('button', { type: 'button', class: 'ghost', 'aria-label': 'Cerrar', onclick: () => d.close() }, '✕')),
      el('div', { class: 'aus-fila' }, dia, cuando, hora),
      ya,
      el('div', { class: 'aus-botones' }, (TIPOS_AUS[r.tipo] || TIPOS_AUS.maquina).map(([k, nombre], i) =>
        el('button', { type: 'button', class: i === 0 ? 'primario' : '', onclick: () => guardar(k, nombre) }, nombre))),
      notas,
      el('p', { class: 'ayuda' }, r.tipo === 'operario'
        ? 'Una falta queda pendiente de justificante: cuando lo traiga (o no), vuelve aquí o a Recursos › Vacaciones y festivos. Si tenía trabajo asignado, sale un aviso con «Solucionar» para pasárselo a otro.'
        : 'Si estaba asignada, sale un aviso con «Solucionar» para cambiarla por otra del mismo tipo.'));
    pintarYa();
    d.showModal();
    d.querySelector('.aus-botones button')?.focus();
  }

  /* ---------- áreas de trabajo (la gestión está en areas-ui.js; también en Recursos › Áreas de trabajo) ---------- */
  let areasUI = null;
  async function abrirAreas() {
    const dlg = $('#dlg-areas');
    if (!areasUI) areasUI = window.s360areas.montar($('#areas-raiz'), { alCambiar: () => cargar() });
    else await areasUI.recargar();
    if (!dlg.open) dlg.showModal();
  }
  function prepararAreas() {
    $('#btn-areas').onclick = abrirAreas;
    $('#btn-capsula').onclick = ajustesCapsula;
    $('#dlg-areas-cerrar').onclick = () => $('#dlg-areas').close();
  }

  // Tarea pedida por la dirección (desde el Gantt): su tramo de ese día, o el más cercano
  async function abrirTareaURL() {
    if (!estado.datos) return;
    let x = estado.datos.tramos.find((tr) => tr.tarea_id === tareaURL && tr.fecha === estado.fecha);
    const t = tarea(tareaURL);
    if (!x && t?.tramos?.length) {
      const otro = t.tramos.find((tr) => tr.fecha >= estado.fecha) || t.tramos[t.tramos.length - 1];
      if (otro.fecha !== estado.fecha) { estado.fecha = otro.fecha; await cargar(); }
      x = tramo(otro.id);
    }
    seleccionar(x ? { tipo: 'tramo', id: x.id } : t ? { tipo: 'tarea', id: t.id } : null);
    soloListo = true;
    if (SOLO) avisarPadre(estado.sel ? 'listo' : 'sin-tarea');
    else if (x) document.querySelector(`[data-tramo="${x.id}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  // Dentro de otra pantalla los enlaces se abren en la pantalla entera
  if (SOLO) document.addEventListener('click', (ev) => { const a = ev.target.closest('a[href]'); if (a) a.target = '_top'; }, true);

  /* ---------- arranque ---------- */
  function irA(fecha) { estado.fecha = fecha; cargar(); }

  async function init() {
    // La fila de horas queda pegada justo debajo de la cabecera del panel (que también se queda arriba)
    { const cab = document.querySelector('.panel.calendario > .cab-panel'); const cal = $('#cal');
      if (cab && cal) { const pon = () => cal.style.setProperty('--cab-h', `${cab.offsetHeight - 14}px`); pon(); new ResizeObserver(pon).observe(cab); } }
    try { estado.usuario = await api('GET', '/api/me'); } catch { return; }
    window.s360.iniciar(estado.usuario);

    const paso = (n) => (estado.periodo === 'mes' ? sumarMeses(estado.fecha, n)
      : sumarDias(estado.fecha, estado.periodo === 'semana' ? 7 * n : n));
    $('#dia-ant').onclick = () => irA(paso(-1));
    $('#dia-sig').onclick = () => irA(paso(1));
    document.querySelectorAll('#periodo-sel button').forEach((b) => {
      b.onclick = () => b.dataset.periodo !== estado.periodo && irAPeriodo(b.dataset.periodo, estado.fecha);
    });
    $('#hoy').onclick = () => irA(hoyISO());
    $('#fecha-input').onchange = (ev) => ev.target.value && irA(ev.target.value);
    // pulsar la fecha abre el calendario del navegador
    $('#fecha-input').addEventListener('click', (ev) => { try { ev.currentTarget.showPicker(); } catch { /* navegador sin showPicker: abre con su icono */ } });
    $('#filtro-areas').oninput = (ev) => { filtroFilas = ev.target.value; estado.verObra = null; pintarCalendario(); aplicarFiltro(); };
    $('#filtro-obras').onchange = (ev) => { guardarPref('solo_obras', ev.target.checked ? '1' : '0'); estado.verObra = null; pintarCalendario(); aplicarFiltro(); };
    $('#buscar').oninput = (ev) => { estado.filtro = ev.target.value; aplicarFiltro(); };
    $('#rec-libres').onchange = (ev) => { guardarPref('rec_libres', ev.target.checked ? '1' : '0'); pintarRecursos(); aplicarFiltro(); };
    $('#rec-plegar').onclick = () => {
      const claves = [...document.querySelectorAll('.rec-clase-cab, .rec-cat-cab')].length ? ['operario', 'maquina', 'subcontrata'].map((c) => `rc:${c}`) : [];
      const todoPlegado = claves.every((k) => plegados.has(k));
      for (const k of claves) { if (todoPlegado) plegados.delete(k); else plegados.add(k); }
      if (todoPlegado) for (const k of [...plegados]) if (k.startsWith('rk:')) plegados.delete(k);
      guardarPref('plegados', JSON.stringify([...plegados].slice(-300)));
      pintarRecursos(); aplicarFiltro();
    };
    $('#solo-pend').onchange = (ev) => { guardarPref('solo_pend', ev.target.checked ? '1' : '0'); pintarOrdenes(); aplicarFiltro(); };
    $('#det-cerrar').onclick = () => { estado.solucion = null; seleccionar(null); };
    if (!SOLO) { moverDetalle(); $('#det-cerrar').before(el('a', { id: 'det-gantt', class: 'boton ghost', href: '/gantt.html', hidden: true, title: 'Ver en el Gantt', 'aria-label': 'Ver en el Gantt' }, '📊')); }
    else $('#det-cerrar').before(el('a', { id: 'det-cuadrante', class: 'boton ghost', href: '/', title: 'Ver en el cuadrante', 'aria-label': 'Ver en el cuadrante' }, '📋'));
    $('#dlg-detalle').addEventListener('cancel', (ev) => { ev.preventDefault(); estado.solucion = null; seleccionar(null); });
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape' && $('#dlg-detalle').open && !document.querySelector('dialog[open]:modal')) { estado.solucion = null; seleccionar(null); }
    });
    $('#salir').onclick = async () => { await api('POST', '/api/logout'); location.href = '/login.html'; };
    prepararDropOrdenes();
    prepararAreas();
    prepararDivisores();
    document.querySelectorAll('#agrupar-sel button').forEach((b) => {
      b.onclick = () => { guardarPref('mes_agrupar', b.dataset.agrupar); pintar(); };
    });
    document.querySelectorAll('#vista-sel button').forEach((b) => {
      b.onclick = () => {
        estado.vista = b.dataset.vista; guardarPref('vista', estado.vista);
        // la pizarra es de la semana
        if (estado.vista === 'pizarra' && estado.periodo !== 'semana') return irAPeriodo('semana', estado.fecha);
        pintar();
      };
    });

    $('#btn-reunion').onclick = () => window.s360Reunion.abrir({ dia: estado.fecha, alCambiar: cargar });
    if (SOLO) $('#btn-reunion').hidden = true;

    // ✨ el Planificador (planificador-ui.js) pinta sus propuestas encima y aplica con las mismas llamadas
    window.s360Cal = { estado, cargar, pintar, api, toast, puedeEditar, tarea, tramo, hhmm, durTxt, ddmm, irAPeriodo };
    await cargar();
    if (tareaURL) await abrirTareaURL();
    // Multiusuario: lo que guardan otros llega al momento (no durante un arrastre)…
    window.s360.alCambiar(() => cargar(), { esperar: () => !!estado.arrastre });
    // …y por si se pierde algún aviso, un repaso cada minuto
    setInterval(() => { if (!estado.arrastre && !document.hidden) cargar(); }, 60000);
  }

  init();
})();
