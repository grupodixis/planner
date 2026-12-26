/* App del móvil · navegación: 🏠 Hoy · 🧰 Gestionar (o 📅 Mi mes) · ＋ · 👤 Yo, y ✨ Asistente fijo arriba.
   Hoy enseña primero lo que espera algo de ti (por urgencia) y cada tarjeta lleva directa a hacerlo.
   En la tablet común del taller se entra con el PIN como siempre: sin Gestionar, y se sale desde arriba. */
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k === 'hidden' || k === 'disabled') n[k] = !!v;
      else if (v != null && v !== false) n.setAttribute(k, v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };
  const num = (n) => String(Math.round((n || 0) * 100) / 100).replace('.', ',');
  const pl = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
  const api = (...a) => window.s360.api(...a);
  // nunca la app dentro de la app: si acaba en un marco, sale a la ventana entera
  if (window.top !== window.self) { try { window.top.location.href = location.href; } catch { /* otro origen */ } }

  let ctx = {};      // { nombre, oficina, comun, logistica, compras, ia, leads, misPantallas, dia() }
  let g = null;      // gestiones del operario (vacaciones, justificantes)
  let gestion = false;
  let tabs = ['dia'];   // pestañas de abajo de este rol (sin ＋ ni Yo)
  let almSeg = 'entra';
  const NOMBRE_TAB = { dia: ['🏠', 'Hoy'], agenda: ['📅', 'Agenda'], mes: ['📅', 'Mi mes'], equipo: ['👷', 'Equipo'], obras: ['🏗', 'Obras'], almacen: ['📦', 'Almacén'], comprar: ['🛒', 'Compras'] };
  let tabsTodas = [];  // las que le tocan por sus roles (antes de quitar las que oculta)
  let invRes = null;
  let pendRes = null;   // 📌 recordatorios de hoy (Lista de pendientes)   // inventario: lotes por ubicar y sin etiqueta (Logística)
  const mostrar = (v) => window.midiaMas.mostrar(v);

  /* ---------- cuentas de lo pendiente ---------- */
  function cuentas() {
    const s = window.midiaSuper?.ultimo?.() || {};
    const st = ctx.logistica ? window.midiaStock?.cuentasYa() || {} : {};
    const a = s.aprobar || null;
    const aprobarN = a ? (a.pedidos || 0) + (a.vacaciones || 0) + (a.locales || 0) + (a.extras || 0) : 0;
    const parteN = s.parte ? (s.parte.por_confirmar || 0) + (s.parte.extra || 0) : 0;
    return {
      s, a, aprobarN, parteN,
      envios: s.recibir?.n || 0, enCamino: s.recibir?.en_camino || 0,
      pedidos: st.recibir || 0, revisar: st.revisar || 0,
      retrasos: s.donde?.retrasos || 0, fuera: s.donde?.n || 0,
      ticket: ctx.compras ? window.midiaCompras?.pendientes() || 0 : 0,
      porAutorizar: ctx.compras ? window.midiaCompras?.porAutorizarN() || 0 : 0,
      justif: g?.justificantes_pendientes?.length || 0,
      perfil: window.midiaMenu?.faltan?.().length || 0,
      eq: ctx.equipo ? window.midiaEquipo?.ultimo?.() || null : null,
      ob: ctx.obras ? window.midiaObras?.ultimo?.() || null : null,
      cg: ctx.logistica ? window.midiaCarga?.ultimo?.() || null : null,
      cm: ctx.comprar ? window.midiaComprar?.ultimo?.() || null : null,
    };
  }
  const hayRecibirEnvios = () => !!window.midiaSuper?.ultimo?.()?.recibir;
  const hayRecibirPedidos = () => !!ctx.logistica;

  async function refrescar() {
    await Promise.all([
      window.midiaSuper?.resumen(),
      ctx.equipo ? window.midiaEquipo?.resumen() : null,
      ctx.obras ? window.midiaObras?.resumen() : null,
      ctx.logistica ? window.midiaCarga?.resumen() : null,
      ctx.comprar ? window.midiaComprar?.resumen() : null,
      ctx.logistica ? window.midiaStock?.cuentas().catch(() => {}) : null,
      ctx.compras ? window.midiaCompras?.precargar() : null,
      ctx.logistica ? fetch('/api/inventario/resumen', { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : null)).then((x) => { invRes = x; }).catch(() => {}) : null,
      !ctx.oficina ? window.midiaMas.gestiones().then((x) => { g = x; }).catch(() => {}) : null,
      window.midiaRrhh?.resumen(),
      !ctx.comun ? fetch('/api/lista-pendientes/resumen', { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : null)).then((x) => { pendRes = x; }).catch(() => {}) : null,
    ]);
    pintarTodo();
  }

  /* ---------- 🏠 Hoy: lo que espera algo de ti ---------- */
  function pendientes() {
    const c = cuentas();
    const recibirN = c.envios + c.pedidos;
    const a = c.a;
    const d = ctx.dia?.();
    const faltanApuntar = d && d.tramos ? d.tramos.filter((t) => !t.cierre && !t.declaracion).length : 0;
    // planos de mis trabajos de hoy que aún no he abierto (uno por plano)
    const vistos = new Set();
    const planosSinVer = d && d.fecha === d.hoy && d.tramos ? d.tramos.flatMap((t) => (t.planos || []).filter((p) => !p.visto && !vistos.has(p.rev_id) && vistos.add(p.rev_id)).map((p) => ({ t, p }))) : [];
    const enviarDia = d && d.fecha === d.hoy && d.editable && !d.enviado && !faltanApuntar && (d.tramos?.length || d.extra?.length);
    // [prioridad, icono, título, detalle, acción]
    return [
      ...(window.midiaRrhh?.tarjetas() || []),
      c.aprobarN && [1, '✔', `Aprobar · ${c.aprobarN}`, [a.extras ? pl(a.extras, 'hora extra', 'horas extra') : null, a.pedidos ? pl(a.pedidos, 'pedido', 'pedidos') : null,
        a.vacaciones ? pl(a.vacaciones, 'vacaciones', 'vacaciones') : null, a.locales ? pl(a.locales, 'compra local', 'compras locales') : null].filter(Boolean).join(' · '), () => mostrar('aprobar'), ['autorizar_horas_extra', 'vacaciones_ops', 'vacaciones_rrhh', 'aprobar_compras', 'autorizar_compras_locales']],
      !a && c.porAutorizar && [1, '✔', `Autorizar compras · ${c.porAutorizar}`, 'Compras locales esperando tu sí', () => mostrar('compras'), ['autorizar_compras_locales', 'compras']],
      c.eq?.cambios && [1, '🔁', `Cambios de los encargados · ${c.eq.cambios}`, 'Lo que han cambiado desde el móvil: visto o deshacer', () => mostrar('equipo-cambios'), ['planificar']],
      c.eq && !c.eq.todas && !c.eq.sin_area && [2, '👷', `Tu equipo hoy · ${c.eq.areas.join(', ')}`, [c.eq.por_asignar ? `${c.eq.por_asignar} por asignar` : null, c.eq.sin_tareas ? pl(c.eq.sin_tareas, 'persona sin tareas', 'personas sin tareas') : null].filter(Boolean).join(' · ') || `${pl(c.eq.personas, 'persona', 'personas')} · todo repartido`, () => mostrar('equipo'), ['asignar_equipo', 'planificar']],
      (ctx.equipo || ctx.ops) && c.ob?.riesgo && [1, '⏰', `${pl(c.ob.riesgo, 'OT con la entrega justa', 'OT con la entrega justa')}`, c.ob.riesgo_txt || '', () => { window.midiaObras.filtrar('riesgo'); mostrar('obras'); }, ['asignar_equipo', 'planificar', 'proyectos']],
      ctx.tecnico && c.ob?.incidencias && [1, '⚠', `Incidencias de material · ${c.ob.incidencias}`, 'Resuélvelas desde la OT', () => { window.midiaObras.filtrar('incid'); mostrar('obras'); }, ['escandallo', 'ver_obras']],
      c.retrasos && [1, '⚠', pl(c.retrasos, 'retraso', 'retrasos'), 'Algo no llega a tiempo a obra', () => mostrar('donde'), ['logistica', 'compras', 'planificar']],
      recibirN && [2, '📥', `Recibir · ${recibirN}`, [c.pedidos ? pl(c.pedidos, 'pedido por llegar', 'pedidos por llegar') : null, c.envios ? pl(c.envios, 'envío o pieza en Maó', 'envíos o piezas en Maó') : null].filter(Boolean).join(' · '),
        () => recibir(c.envios && !c.pedidos ? 'envios' : 'pedidos'), ['logistica', 'compras']],
      c.cm?.urgentes && [1, '🛒', `Por pedir ya · ${c.cm.urgentes}`, 'Material que se necesita en las próximas dos semanas y está sin pedir', () => { window.midiaComprar?.ver?.('pedir'); mostrar('comprar'); }, ['compras']],
      c.cm?.tarde && [1, '🚚', `Llega tarde · ${c.cm.tarde}`, 'Pedido que llega después de cuando lo necesita la obra', () => { window.midiaComprar?.ver?.('llegar'); mostrar('comprar'); }, ['compras']],
      c.ticket && [2, '🧾', 'Sube el ticket', `${pl(c.ticket, 'compra autorizada', 'compras autorizadas')}: haz la foto del ticket`, () => mostrar('compras')],
      c.parteN && [3, '🧾', `Parte de hoy · ${c.parteN}`, `${pl(c.parteN, 'apunte', 'apuntes')} por confirmar${c.s.parte?.sin_apuntar ? ` · ${c.s.parte.sin_apuntar} sin apuntar` : ''}`, () => mostrar('parte'), ['planificar', 'asignar_equipo']],
      invRes?.por_ubicar && [3, '🏷', `Ubicar y etiquetar · ${invRes.por_ubicar}`, 'Material recibido que espera en Recepción', () => window.midiaInv?.porCompletar(), ['logistica']],
      c.cg && c.cg.total > c.cg.cargados && [2, '🚚', `Carga de mañana · ${c.cg.total - c.cg.cargados} por cargar`, `${pl(c.cg.obras, 'obra', 'obras')} · marca lo que ya está en la furgoneta`, () => mostrar('carga'), ['logistica']],
      c.revisar && [3, '📦', `Revisar stock · ${c.revisar}`, 'Mira en el almacén cuánto hay', () => window.midiaStock.ver('revisar', true), ['logistica']],
      planosSinVer.length && [2, '📐', `${planosSinVer.length === 1 ? 'Plano' : `${planosSinVer.length} planos`} ${planosSinVer.some((x) => x.p.cambio) ? 'cambia' : 'sin ver'}`,
        planosSinVer.map((x) => [x.p.codigo, x.p.titulo].filter(Boolean).join(' ') + ` (Rev. ${x.p.rev_txt})`).join(' · '), () => window.midiaPlanos?.abrir(planosSinVer[0].t, planosSinVer[0].p)],
      enviarDia && [3, '📤', 'Envía tu día', 'Lo tienes todo apuntado: mándalo al encargado', () => $('#enviar')?.scrollIntoView({ behavior: 'smooth', block: 'center' })],
      // 📋 Mis pendientes (antes en Yo): lo de hoy, lo prioritario y los recordatorios, en una tarjeta
      pendRes && [pendRes.prioridad || pendRes.frena ? 1 : pendRes.hoy || pendRes.recordatorios ? 2 : 6, '📋',
        `Mis pendientes${pendRes.hoy + pendRes.prioridad ? ` · ${pendRes.hoy + pendRes.prioridad}` : ''}`,
        [pendRes.prioridad ? `${pendRes.prioridad} prioritario${pendRes.prioridad > 1 ? 's' : ''}` : null, pendRes.hoy ? `${pendRes.hoy} para hoy` : null,
          pendRes.recordatorios ? `📌 ${pendRes.recordatorios_txt.join(' · ')}` : null].filter(Boolean).join(' · ') || 'Al día: abre la lista para ver lo de la semana', () => mostrar('pendientes')],
      c.justif && [4, '📎', pl(c.justif, 'justificante pendiente', 'justificantes pendientes'), 'Haz la foto y envíalo', () => mostrar('avisar')],
      c.perfil && [5, '👤', 'Completa tu perfil', `Faltan ${pl(c.perfil, 'dato', 'datos')}`, () => mostrar('perfil')],
    ].filter(Boolean).sort((x, y) => x[0] - y[0]);
  }

  function vistaRol() {
    const rs = ctx.misRoles || [];
    if (rs.length < 2) return null;
    let k = null; try { k = localStorage.getItem('vista_rol'); } catch { /* sin almacenamiento */ }
    return rs.find((r) => r.clave === k) || null;
  }
  // lo que espera tu sí (pestaña Compras · Autorizar)
  function filasAutorizar() {
    const c = cuentas(); const a = c.a;
    return [
      a && ['✔', 'Pedidos de compra', a.pedidos ? pl(a.pedidos, 'pedido por aprobar', 'pedidos por aprobar') : 'Nada por aprobar', a.pedidos || 0, () => mostrar('aprobar')],
      ctx.autoriza && ['🛒', 'Compras locales', c.porAutorizar ? `${c.porAutorizar} por autorizar` : 'Nada por autorizar', c.porAutorizar, () => mostrar('compras')],
    ].filter(Boolean);
  }
  // 📅 las citas de hoy, arriba en Hoy (se piden una vez cada 5 minutos)
  let citasHoy = null; let citasEn = 0;
  function agendaHoy() {
    if (ctx.comun) return null;
    const f = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
    if (Date.now() - citasEn > 300000) {
      citasEn = Date.now();
      api('GET', `/api/agenda?desde=${f}&hasta=${f}`).then((d) => { citasHoy = d.items.filter((i) => i.tipo === 'cita'); pintarHoy(); }).catch(() => { citasHoy = []; });
    }
    if (!citasHoy?.length) return null;
    const hh = (x) => `${Math.floor(x)}:${String(Math.round((x % 1) * 60)).padStart(2, '0')}`;
    return el('section', { class: 'md-agenda' },
      el('h2', { class: 'md-pend-tit' }, 'Hoy en tu agenda'),
      citasHoy.map((i) => el('a', { class: `md-cita${i.estado === 'hecha' ? ' hecha' : ''}`, href: `/agenda.html?d=${f}&cita=${i.id}` },
        el('b', {}, i.hora_desde != null ? hh(i.hora_desde) : 'Todo el día'), el('span', {}, i.titulo, i.de_que ? el('small', {}, ` · ${i.de_que}`) : null))),
      el('button', { type: 'button', class: 'md-cita-ver', onclick: () => mostrar('agenda') }, 'Ver la agenda ›'));
  }
  function pintarHoy() {
    const caja = $('#md-pend');
    if (!caja) return;
    const d = ctx.dia?.();
    // al mirar otro día, solo el día
    if (!ctx.oficina && d && d.fecha !== d.hoy) { caja.replaceChildren(); return; }
    // varios roles: «Todo · Técnico · Compras» filtra lo que ve (no le quita nada) y cada tarjeta dice de qué rol es
    const rs = ctx.misRoles || [];
    const todas = pendientes();
    const cuantos = (r) => todas.filter((x) => x[5] && x[5].some((k) => (r.permisos || []).includes(k))).length;
    const conAlgo = rs.map((r) => ({ ...r, n: cuantos(r) })).filter((r) => r.n > 0);
    const vr0 = vistaRol();
    const vr = vr0 && conAlgo.some((r) => r.clave === vr0.clave) ? vr0 : null;   // si ese rol ya no tiene nada: Todo
    const deRol = (perms) => (perms ? rs.filter((r) => perms.some((k) => (r.permisos || []).includes(k))) : []);
    const ps = todas.filter((x) => !vr || !x[5] || x[5].some((k) => (vr.permisos || []).includes(k) || (ctx.permisosMas || []).includes(k)));
    const tarjetas = ps.map(([p, ico, tit, det, fn, perms]) => {
      const etiq = rs.length > 1 && !vr ? deRol(perms).map((r) => r.nombre)[0] : null;
      return el('button', { type: 'button', class: `md-pend p${p}`, onclick: fn },
        el('span', { class: 'md-pend-ico', 'aria-hidden': 'true' }, ico),
        el('span', { class: 'md-pend-txt' }, el('b', {}, tit, etiq ? el('span', { class: 'md-rol-et' }, etiq) : null), det ? el('small', {}, det) : null),
        el('span', { class: 'md-pend-ir', 'aria-hidden': 'true' }, '›'));
    });
    // filtros solo de las áreas que tienen algo ahora (con su número), y solo si hay bastante que filtrar
    const chips = conAlgo.length > 1 && todas.length > 3 ? el('div', { class: 'md-rol-chips', role: 'tablist', 'aria-label': 'Ver lo de' },
      [{ clave: '', nombre: 'Todo', n: todas.length }, ...conAlgo].map((r) => el('button', { type: 'button', role: 'tab', 'aria-selected': String((vr?.clave || '') === r.clave),
        class: (vr?.clave || '') === r.clave ? 'activo' : '', onclick: () => { try { localStorage.setItem('vista_rol', r.clave); } catch { /* sin almacenamiento */ } pintarHoy(); } }, r.nombre, el('small', {}, ` ${r.n}`)))) : null;
    const agenda = agendaHoy();
    const trabajo = tabs.find((k) => !['dia', 'agenda'].includes(k));   // su pestaña de trabajo (Equipo, Obras…)
    if (ctx.oficina) {
      caja.replaceChildren(...[
        el('p', { class: 'md-resumen' }, `Hola, ${String(ctx.nombre || '').split(' ')[0]}.`),
        agenda,
        chips,
        ps.length ? el('h2', { class: 'md-pend-tit' }, 'Te espera') : null,
        ...tarjetas,
        ps.length ? null : el('div', { class: 'md-todo-ok' }, el('b', {}, '✔ Todo al día'), el('small', {}, 'Nada espera por ti ahora mismo.')),
        trabajo ? el('button', { type: 'button', class: 'md-mas', onclick: () => mostrar(trabajo) }, `Ir a ${NOMBRE_TAB[trabajo][1]}`) : null].filter(Boolean));
    } else {
      caja.replaceChildren(...[agenda, chips, ...(ps.length ? [el('h2', { class: 'md-pend-tit' }, 'Te espera'), ...tarjetas] : [])].filter(Boolean));
    }
  }

  /* ---------- 🧰 Gestionar ---------- */
  function opcionesGestionar() {
    const c = cuentas();
    const inv = invRes || {};
    const s = c.s;
    const recibirN = c.envios + c.pedidos;
    const hayRecibir = hayRecibirEnvios() || hayRecibirPedidos();
    return [
      ctx.equipo && ['👷', 'Equipo y semana', c.eq ? [c.eq.todas ? 'Todas las áreas' : c.eq.areas.join(', '), c.eq.por_asignar ? `${c.eq.por_asignar} por asignar` : null].filter(Boolean).join(' · ') : 'Repartir y cambiar el trabajo', c.eq?.por_asignar || 0, () => mostrar('equipo')],
      ctx.obras && ['🏗', 'Obras y sus OT', c.ob ? [`${pl(c.ob.obras, 'obra', 'obras')}`, c.ob.riesgo ? `⏰ ${c.ob.riesgo} justa${c.ob.riesgo > 1 ? 's' : ''}` : null, c.ob.incidencias ? `⚠ ${c.ob.incidencias} incidencia${c.ob.incidencias > 1 ? 's' : ''}` : null].filter(Boolean).join(' · ') : 'Proyectos, OT, material y planos', (c.ob?.riesgo || 0) + (ctx.tecnico ? c.ob?.incidencias || 0 : 0), () => { window.midiaObras.filtrar('todas'); mostrar('obras'); }],
      ctx.equipo && ['💬', 'Copiar para WhatsApp', 'Hoy, mañana o la semana, con recursos y herramientas', 0, () => mostrar('whatsapp')],
      ctx.ops && ['🔁', 'Cambios de los encargados', c.eq?.cambios ? `${c.eq.cambios} sin ver` : 'Nada nuevo', c.eq?.cambios || 0, () => mostrar('equipo-cambios')],
      ['📋', 'Mis pendientes', 'Lo que te toca, por orden de prioridad', 0, () => mostrar('pendientes')],
      ctx.oficina && ['🚦', 'Estado de los proyectos', 'Qué va bien, qué está en riesgo y qué lo frena', 0, () => mostrar('estado')],
      hayRecibir && ['📥', 'Recibir', recibirN ? [c.pedidos ? `${c.pedidos} pedido(s)` : null, c.envios ? `${c.envios} envío(s) o pieza(s)` : null].filter(Boolean).join(' · ')
        : c.enCamino ? `Nada en Maó · ${c.enCamino} en camino` : 'Nada por recibir', recibirN, () => recibir(hayRecibirPedidos() ? 'pedidos' : 'envios')],
      s.aprobar && ['✔', 'Aprobar', c.aprobarN ? 'Horas extra, pedidos, vacaciones, compras locales' : 'Nada por aprobar', c.aprobarN, () => mostrar('aprobar')],
      ctx.logistica && ['🏷', 'Recibido por ubicar', inv.por_ubicar || inv.sin_etiqueta ? [inv.por_ubicar ? `${inv.por_ubicar} en Recepción` : null, inv.sin_etiqueta ? `${inv.sin_etiqueta} sin etiqueta` : null].filter(Boolean).join(' · ') : 'Todo ubicado y etiquetado', inv.por_ubicar || 0, () => window.midiaInv?.porCompletar()],
      ctx.logistica && ['🚚', 'Preparar la carga', c.cg ? (c.cg.total ? `${c.cg.cargados} de ${c.cg.total} cargado · ${pl(c.cg.obras, 'obra', 'obras')}` : 'Mañana no sale nada a obra') : 'Lo que sale mañana a cada obra', c.cg ? c.cg.total - c.cg.cargados : 0, () => mostrar('carga')],
      ctx.logistica && ['📦', 'Cargar stock', 'Meter lo que hay en el almacén, en ráfaga, con su precio', 0, () => window.midiaInv?.cargarStock()],
      (ctx.logistica || s.parte || s.donde) && ['🚚', 'Entregas a obra', 'Albarán escaneando las piezas que cargas', 0, () => window.midiaInv?.entregas()],
      ctx.logistica && ['📦', 'Revisar stock', c.revisar ? 'Mira en el almacén cuánto hay' : 'Nada por revisar', c.revisar, () => window.midiaStock.ver('revisar', true)],
      s.parte && ['🧾', 'Parte de hoy', c.parteN ? `${c.parteN} por confirmar${s.parte.sin_apuntar ? ` · ${s.parte.sin_apuntar} sin apuntar` : ''}` : 'Nada por confirmar', c.parteN, () => mostrar('parte')],
      s.donde && ['📍', 'Dónde está cada cosa', c.fuera ? `${c.fuera} OT fuera${c.retrasos ? ` · ⚠ ${c.retrasos} retraso(s)` : ''}` : 'Nada fuera', c.retrasos, () => mostrar('donde')],
      ctx.compras && ['🛒', 'Compras locales', [c.porAutorizar ? `${c.porAutorizar} por autorizar` : null, c.ticket ? `${c.ticket} sin ticket` : null].filter(Boolean).join(' · ') || 'Pedir, autorizar y subir tickets', (s.aprobar ? 0 : c.porAutorizar) + c.ticket, () => mostrar('compras')],
    ].filter(Boolean);
  }
  function fila([ico, tit, det, n, fn]) {
    return el('li', {}, el('button', { type: 'button', class: 'md-fila', onclick: fn },
      el('span', { class: 'md-fila-ico', 'aria-hidden': 'true' }, ico),
      el('span', { class: 'md-fila-txt' }, el('b', {}, tit), det ? el('small', {}, det) : null),
      n ? el('span', { class: 'md-n' }, String(n)) : null,
      el('span', { class: 'md-pend-ir', 'aria-hidden': 'true' }, '›')));
  }
  function pintarGestionar() {
    const caja = $('#v-gestionar');
    if (!caja) return;
    caja.replaceChildren(
      el('ul', { class: 'md-filas' }, opcionesGestionar().map(fila)),
      ctx.misPantallas ? el('p', { class: 'ayuda md-pie-nota' }, 'Pedir a proveedores, planificar y lo demás, en el ordenador. ', el('a', { href: ctx.misPantallas }, '💻 Ir a mis pantallas ↗')) : null);
  }

  /* ---------- 📦 Almacén (Logística): Entra | Dentro | Sale ---------- */
  function cuentasAlmacen() {
    const c = cuentas(); const inv = invRes || {};
    const cg = c.cg ? Math.max(0, c.cg.total - c.cg.cargados) : 0;
    return { c, inv, cg, entra: c.envios + c.pedidos + (inv.por_ubicar || 0), dentro: c.revisar, sale: cg };
  }
  function pintarAlmacen() {
    const caja = $('#v-almacen');
    if (!caja) return;
    const { c, inv, cg, entra, dentro, sale } = cuentasAlmacen();
    const filas = {
      entra: [
        ['🚚', 'Pedidos de proveedor', c.pedidos ? `${pl(c.pedidos, 'pedido', 'pedidos')} por llegar` : 'Nada por llegar', c.pedidos, () => window.midiaStock.ver('recibir', true)],
        hayRecibirEnvios() && ['📦', 'Envíos y talleres', c.envios ? `${c.envios} en Maó` : c.enCamino ? `Nada en Maó · ${c.enCamino} en camino` : 'Nada por recibir', c.envios, () => mostrar('recibir')],
        ['🏷', 'Recibido por ubicar', inv.por_ubicar || inv.sin_etiqueta ? [inv.por_ubicar ? `${inv.por_ubicar} en Recepción` : null, inv.sin_etiqueta ? `${inv.sin_etiqueta} sin etiqueta` : null].filter(Boolean).join(' · ') : 'Todo ubicado y etiquetado', inv.por_ubicar || 0, () => window.midiaInv?.porCompletar()],
      ],
      dentro: [
        ['🔎', 'Revisar stock', c.revisar ? 'Mira en el almacén cuánto hay' : 'Nada por revisar', c.revisar, () => window.midiaStock.ver('revisar', true)],
        ['📥', 'Cargar stock', 'Meter lo que hay en el almacén, en ráfaga, con su precio', 0, () => window.midiaInv?.cargarStock()],
      ],
      sale: [
        ['🚚', 'Preparar la carga', c.cg ? (c.cg.total ? `${c.cg.cargados} de ${c.cg.total} cargado · ${pl(c.cg.obras, 'obra', 'obras')}` : 'Mañana no sale nada a obra') : 'Lo que sale mañana a cada obra', cg, () => mostrar('carga')],
        ['🧾', 'Entregas a obra', 'Albarán escaneando las piezas que cargas', 0, () => window.midiaInv?.entregas()],
        (window.midiaSuper?.ultimo?.() || {}).donde && ['📍', 'Dónde está cada cosa', c.fuera ? `${c.fuera} OT fuera${c.retrasos ? ` · ⚠ ${c.retrasos} retraso(s)` : ''}` : 'Nada fuera', c.retrasos || 0, () => mostrar('donde')],
      ].filter(Boolean),
    };
    const b = (k, t, n) => el('button', { type: 'button', role: 'tab', 'aria-selected': String(almSeg === k), class: almSeg === k ? 'activo' : '', onclick: () => { almSeg = k; pintarAlmacen(); } }, t, n ? el('span', { class: 'stk-n' }, String(n)) : null);
    caja.replaceChildren(
      el('nav', { class: 'stk-tabs md-seg md-seg-dentro', role: 'tablist', 'aria-label': 'Almacén' }, b('entra', '⬇ Entra', entra), b('dentro', '▣ Dentro', dentro), b('sale', '⬆ Sale', sale)),
      el('ul', { class: 'md-filas' }, filas[almSeg].filter(Boolean).map(fila)));
  }

  /* ---------- 📥 Recibir: pedidos de proveedor y envíos/talleres en un solo sitio ---------- */
  function recibir(seg) {
    const ambos = hayRecibirEnvios() && hayRecibirPedidos();
    if (!ambos) seg = hayRecibirPedidos() ? 'pedidos' : 'envios';
    if (seg === 'pedidos') window.midiaStock.ver('recibir', true); else mostrar('recibir');
  }
  // grupos de pantallas que son lo mismo para la persona: una entrada y pestañas arriba
  function hubs() {
    const c = cuentas();
    const docs = window.midiaRrhh?.ultimo?.();
    return [
      { titulo: '🛒 Compras', vistas: [
        tabsTodas.includes('comprar') && ['comprar', '🛒 Pedidos', c.cm?.urgentes || 0],
        ctx.compras && ['compras', '🧾 Compras locales', (c.porAutorizar || 0) + (c.ticket || 0)]].filter(Boolean) },
      { titulo: '🌴 Ausencias', vistas: [['vac', '🌴 Vacaciones', 0], ['avisar', '🙋 Faltas y retrasos', c.justif || 0]] },
      { titulo: '👤 Mis datos', vistas: [['perfil', '👤 Perfil', c.perfil || 0],
        docs && ['docs', '📄 Documentos', docs.firmas?.length || 0, () => window.midiaRrhh.misDocs()], ['caps', '🧠 Capacidades', 0]].filter(Boolean) },
    ];
  }
  function pintarHub(vista, nav) {
    const h = hubs().find((x) => x.vistas.length > 1 && x.vistas.some((v) => v[0] === vista));
    if (!h) return false;
    nav.hidden = false;
    nav.setAttribute('aria-label', h.titulo.replace(/^\S+ /, ''));
    $('#titulo-vista').textContent = h.titulo;
    nav.replaceChildren(...h.vistas.map(([k, txt, n, fn]) => el('button', { type: 'button', role: 'tab', 'aria-selected': String(vista === k), class: vista === k ? 'activo' : '',
      onclick: fn || (() => mostrar(k)) }, txt, n ? el('span', { class: 'stk-n' }, String(n)) : null)));
    return true;
  }
  function pintarSeg(vista) {
    const nav = $('#md-seg');
    if (!nav) return;
    if (pintarHub(vista, nav)) return;
    // Equipo: Planificado | Parte (si confirma partes)
    const s0 = window.midiaSuper?.ultimo?.() || {};
    if (['equipo', 'parte'].includes(vista) && tabs.includes('equipo') && s0.parte) {
      const c = cuentas();
      nav.hidden = false;
      $('#titulo-vista').textContent = vista === 'parte' ? '👷 Equipo · Parte' : '👷 Equipo';
      const b = (k, txt, n) => el('button', { type: 'button', role: 'tab', 'aria-selected': String(vista === k), class: vista === k ? 'activo' : '', onclick: () => mostrar(k) }, txt, n ? el('span', { class: 'stk-n' }, String(n)) : null);
      nav.replaceChildren(b('equipo', '👷 Planificado', c.eq?.por_asignar || 0), b('parte', '🧾 Parte de hoy', c.parteN));
      return;
    }
    const enStock = vista === 'stock' && window.midiaStock?.modo?.() === 'recibir';
    const ver = (vista === 'recibir' || enStock) && hayRecibirEnvios() && hayRecibirPedidos();
    nav.hidden = !ver;
    if (vista === 'recibir' || enStock) { $('#titulo-vista').textContent = '📥 Recibir'; }
    else if (vista === 'stock') $('#titulo-vista').textContent = '📦 Revisar stock';
    if (!ver) return;
    const c = cuentas();
    const b = (k, txt, n, activo) => el('button', { type: 'button', role: 'tab', 'aria-selected': String(activo), class: activo ? 'activo' : '', onclick: () => recibir(k) },
      txt, n ? el('span', { class: 'stk-n' }, String(n)) : null);
    nav.replaceChildren(b('pedidos', '🚚 Pedidos', c.pedidos, enStock), b('envios', '📦 Envíos y talleres', c.envios, vista === 'recibir'));
  }

  /* ---------- ＋ ---------- */
  function opcionesMas() {
    const cap = () => { cerrarMas(); mostrar('capturar'); window.midiaMas.foto?.(); };
    return [
      ['📷', 'Capturar', 'Foto, nota o audio: luego dices qué es', cap],
      !ctx.comun ? ['📅', 'Cita', 'En tu agenda (o la de otro)', () => { cerrarMas(); window.midiaAgendaNueva = true; mostrar('agenda'); }] : null,
      ['🔍', 'Leer etiqueta', 'QR de un lote o una ubicación', () => { cerrarMas(); window.midiaInv?.leer(); }],
      window.s360Escaner && !ctx.comun ? ['📄', 'Escanear documento', 'Albarán, factura o ticket', () => { cerrarMas(); window.midiaMas.escanear(); }] : null,
      ctx.compras ? ['🛒', 'Compra local', 'Pedir permiso para comprar', () => { cerrarMas(); mostrar('compras'); }] : null,
      ctx.mostrador ? ['🧾', 'Mostrador', 'Venta rápida en el taller y caja', () => { location.href = '/mostrador.html'; }] : null,
      ctx.oficina ? null : ['🙋', 'No vengo / llego tarde', 'Avisar al encargado', () => { cerrarMas(); mostrar('avisar'); }],
    ].filter(Boolean);
  }
  function abrirMas() {
    // cuatro grandes (capturar) y lo demás en «Más»
    const ops = opcionesMas();
    const GRANDES = ['Capturar', 'Cita', 'Leer etiqueta', 'Escanear documento'];
    const grandes = ops.filter((o) => GRANDES.includes(o[1]));
    while (grandes.length < 4 && ops.some((o) => !grandes.includes(o))) grandes.push(ops.find((o) => !grandes.includes(o)));
    const resto = ops.filter((o) => !grandes.includes(o));
    $('#md-menu-grid').replaceChildren(...[
      ...grandes.map(([ico, txt, sub, fn]) => el('button', { type: 'button', class: 'md-menu-op grande', onclick: fn },
        el('span', { class: 'md-menu-ico', 'aria-hidden': 'true' }, ico), el('b', {}, txt), el('small', {}, sub))),
      resto.length ? el('div', { class: 'md-menu-mas' }, el('small', {}, 'MÁS'),
        ...resto.map(([ico, txt, sub, fn]) => el('button', { type: 'button', class: 'md-menu-fila', onclick: fn },
          el('span', { 'aria-hidden': 'true' }, ico), el('span', {}, el('b', {}, txt), el('small', {}, ` · ${sub}`)), el('span', { class: 'md-pend-ir', 'aria-hidden': 'true' }, '›')))) : null].filter(Boolean));
    const d = $('#md-menu');
    if (!d.open) d.showModal();
  }
  function cerrarMas() { const d = $('#md-menu'); if (d.open) d.close(); }

  /* ---------- 👤 Yo ---------- */
  function pintarYo() {
    const caja = $('#v-yo');
    if (!caja) return;
    const c = cuentas();
    const s = c.s;
    const op = !ctx.oficina;
    // lo de taller (PIN, capacidades) solo a quien apunta su día; la oficina no lo necesita
    const taller = op && !!ctx.miDia;
    const docs = window.midiaRrhh?.ultimo();
    const firmas = docs?.firmas?.length || 0;
    const H = hubs();
    const compras = H[0].vistas;
    const grupos = [
      ['Mi trabajo', [
        compras.length && !(compras.length === 1 && tabs.includes(compras[0][0])) && ['🛒', 'Compras', compras.map((v) => v[1].replace(/^\S+ /, '')).join(' · '), compras.reduce((t, v) => t + (tabs.includes(v[0]) ? 0 : v[2]), 0), () => mostrar(compras.find((v) => !tabs.includes(v[0]))?.[0] || compras[0][0])],
        hayRecibirEnvios() && !tabs.includes('almacen') && ['📥', 'Recibir envíos', c.envios ? `${c.envios} en Maó` : 'Nada por recibir', c.envios, () => mostrar('recibir')],
        ...tabsTodas.filter((k) => !tabs.includes(k) && k !== 'comprar').map((k) => [NOMBRE_TAB[k][0], NOMBRE_TAB[k][1], 'No está en tu barra de abajo', 0, () => mostrar(k)]),
        !ctx.comun && window.Biblioteca && ['📚', 'Biblioteca', 'Vídeos y documentos que ayudan', 0, () => window.Biblioteca.abrir()],
        ctx.misPantallas && ['💻', 'Mis pantallas', 'Lo de tu puesto, en el ordenador', 0, () => { location.href = ctx.misPantallas; }],
      ]],
      ['Lo mío', [
        op && ['🌴', 'Ausencias', [g?.saldo ? `Te quedan ${num(g.saldo.quedan)} días` : 'Vacaciones', 'faltas y retrasos', c.justif ? `${c.justif} justificante(s)` : null].filter(Boolean).join(' · '), c.justif, () => mostrar('vac')],
        (op || docs) && ['👤', 'Mis datos', ['Perfil', docs ? 'documentos y firmas' : null, taller ? 'capacidades' : null].filter(Boolean).join(', '), (c.perfil || 0) + firmas,
          () => (op ? mostrar('perfil') : window.midiaRrhh.misDocs())],
      ]],
      ['', [
        !ctx.comun && ['⚙', 'Ajustes del móvil', ['Colores', 'avisos', taller ? 'PIN' : null, tabsTodas.length > 3 ? 'pestañas de abajo' : null].filter(Boolean).join(', '), 0, () => hoja('⚙ Ajustes del móvil', [
          ['☀️', 'Colores de la pantalla', 'Oscuro, claro o el de tu móvil', 0, () => window.s360?.dialogoTema()],
          ['🔔', 'Avisos al móvil', 'Qué te avisa y cuándo', 0, () => window.s360pwa?.ajustes()],
          taller && ['🔑', 'Cambiar mi PIN', 'El número con el que entras', 0, () => window.midiaMas.cambiarPin()],
          tabsTodas.length > 3 && ['📌', 'Pestañas de abajo', `Elige 3 de ${tabsTodas.length}: ${tabs.slice(1).map((k) => NOMBRE_TAB[k][1]).join(', ')}`, 0, elegirPestanas]])],
        ['❓', 'Ayuda y sugerencias', 'Cómo se usa, contar un fallo o una mejora', 0, () => hoja('❓ Ayuda y sugerencias', [
          ['📖', 'Cómo se usa', 'La ayuda de cada pantalla', 0, () => window.s360ayuda?.abrirPanel()],
          ['💡', 'Mejora o error', 'Cuéntanos qué falla o qué mejorarías, con la captura', 0, () => window.s360?.reportar.modoMovil()],
          ['📨', 'Mis reportes', 'Lo que has enviado y en qué está', 0, () => window.s360?.reportar.mios()]])],
        ['🚪', 'Salir', null, 0, () => $('#salir').click()],
      ]],
    ].map(([t, l]) => [t, l.filter(Boolean)]).filter(([, l]) => l.length);
    caja.replaceChildren(el('p', { class: 'md-yo-nombre' }, ctx.nombre || ''),
      ...grupos.map(([t, l]) => el('section', { class: 'md-yo-grupo' }, t ? el('h2', { class: 'md-pend-tit' }, t) : null, el('ul', { class: 'md-filas' }, l.map(fila)))));
  }

  function hoja(titulo, filas) {
    const d = el('dialog', { class: 'md-hoja', 'aria-label': titulo });
    const cerrar = () => d.close();
    d.append(el('div', { class: 'md-hoja-cab' }, el('b', {}, titulo), el('button', { type: 'button', class: 'ghost', 'aria-label': 'Cerrar', onclick: cerrar }, '✕')),
      el('ul', { class: 'md-filas' }, filas.filter(Boolean).map(([i, t, de, n, fn]) => fila([i, t, de, n, () => { cerrar(); fn(); }]))));
    d.addEventListener('click', (ev) => { if (ev.target === d) cerrar(); });
    d.addEventListener('close', () => d.remove());
    document.body.append(d); d.showModal();
  }
  function elegirPestanas() {
    const cbs = tabsTodas.map((k) => el('label', { class: 'md-tab-elegir' }, el('input', { type: 'checkbox', value: k, ...(tabs.includes(k) ? { checked: '' } : {}) }), ` ${NOMBRE_TAB[k][0]} ${NOMBRE_TAB[k][1]}`));
    const dlg = el('dialog', { class: 'md-hoja' },
      el('h3', {}, 'Pestañas de abajo'), el('p', { class: 'ayuda' }, 'Elige hasta 3. Las demás siguen en Yo.'), ...cbs,
      el('div', { class: 'md-hoja-pie' },
        el('button', { type: 'button', class: 'ghost', onclick: () => dlg.close() }, 'Cancelar'),
        el('button', { type: 'button', class: 'primario', onclick: () => {
          const si = cbs.map((l) => l.firstChild).filter((x) => x.checked).map((x) => x.value);
          if (!si.length || si.length > 3) { const t = $('#toast'); t.textContent = 'Elige entre 1 y 3'; t.className = 'toast ver error'; return; }
          try { localStorage.setItem('tabs_ocultas', JSON.stringify(tabsTodas.filter((k) => !si.includes(k)))); } catch { /* nada */ }
          dlg.close(); location.reload();
        } }, 'Guardar')));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg); dlg.showModal();
  }

  /* ---------- barra de abajo ---------- */
  function insignia(boton, n) {
    let i = boton?.querySelector('.md-tab-n');
    if (!boton) return;
    if (!n) { i?.remove(); return; }
    if (!i) { i = el('i', { class: 'md-tab-n' }); boton.append(i); }
    i.textContent = n > 99 ? '99+' : String(n);
  }
  function pintarTabs() {
    const c = cuentas();
    const a = tabs.includes('almacen') ? cuentasAlmacen() : null;
    insignia($('#tab-equipo'), (c.eq?.por_asignar || 0) + c.parteN + (c.eq?.cambios || 0));
    insignia($('#tab-obras'), (c.ob?.riesgo || 0) + (ctx.tecnico ? c.ob?.incidencias || 0 : 0));
    insignia($('#tab-almacen'), a ? a.entra + a.dentro + a.sale : 0);
    insignia($('#tab-comprar'), tabs.includes('comprar') ? (c.cm?.urgentes || 0) + (c.cm?.tarde || 0) + filasAutorizar().reduce((s2, x) => s2 + (x[3] || 0), 0) : 0);
    insignia($('#tab-yo'), ctx.oficina ? 0 : c.justif + c.perfil);
  }

  function pintarTodo() {
    pintarHoy();
    pintarTabs();
    const v = window.midiaMas.vista();
    if (v === 'gestionar') pintarGestionar();
    if (v === 'almacen') pintarAlmacen();
    if (v === 'yo') pintarYo();
    pintarSeg(v);
  }

  // cada vez que se cambia de vista
  let ultimaRefresco = 0;
  function alMostrar(vista) {
    if (vista === 'gestionar') pintarGestionar();
    if (vista === 'almacen') pintarAlmacen();
    if (vista === 'yo') pintarYo();
    pintarSeg(vista);
    if (['dia', 'gestionar', 'almacen'].includes(vista)) {
      // no más de una vez cada 20 s al ir y venir
      if (Date.now() - ultimaRefresco > 20000) { ultimaRefresco = Date.now(); refrescar().catch(() => {}); } else pintarTodo();
    }
  }

  function iniciar(c) {
    ctx = { ...ctx, ...c };
    const s = window.midiaSuper?.ultimo?.() || {};
    document.body.classList.toggle('md-comun', !!ctx.comun);
    // una barra por rol: pestañas con nombre de cosa (Equipo, Obras, Almacén); lo demás vive dentro, en Hoy o en Yo
    tabs = ['dia'];
    if (!ctx.comun) {
      tabs.push('agenda');
      if (ctx.equipo) tabs.push('equipo');
      if (ctx.obras) tabs.push('obras');
      if (ctx.logistica) tabs.push('almacen');
      if (ctx.comprar) tabs.push('comprar');
    }
    // como mucho 3 pestañas además de Hoy (y el ＋ y Yo): el resto, si sobran, se eligen en Yo
    tabsTodas = tabs.slice(1);
    if (tabsTodas.length > 3) {
      let ocultas = []; try { ocultas = JSON.parse(localStorage.getItem('tabs_ocultas') || '[]'); } catch { /* nada */ }
      let vis = tabsTodas.filter((k) => !ocultas.includes(k));
      if (vis.length > 3) vis = vis.slice(0, 3);
      if (!vis.length) vis = tabsTodas.slice(0, 3);
      tabs = ['dia', ...vis];
    }
    if (ctx.comun && !ctx.oficina) tabs.push('mes');
    gestion = tabs.some((k) => ['equipo', 'obras', 'almacen'].includes(k));
    document.body.classList.toggle('md-gestiona', gestion);
    const barra = document.querySelector('.md-tabs');
    const mas = $('#md-mas-btn'); const yo = $('#tab-yo');
    const items = tabs.map((k) => el('button', { type: 'button', id: `tab-${k === 'dia' ? 'hoy' : k}`, 'data-vista': k }, el('span', { 'aria-hidden': 'true' }, NOMBRE_TAB[k][0]), NOMBRE_TAB[k][1]));
    items.push(yo);
    items.splice(Math.ceil(items.length / 2), 0, mas);
    barra.replaceChildren(...items);
    barra.classList.toggle('md-tabs-n', true);
    barra.style.setProperty('--cols', items.length);
    document.querySelectorAll('.md-tabs button[data-vista]').forEach((b) => { b.onclick = () => mostrar(b.dataset.vista); });
    $('#md-mas-btn').onclick = abrirMas;
    const d = $('#md-menu');
    d.addEventListener('click', (ev) => { if (ev.target === d) cerrarMas(); });
    // ✨ fijo arriba
    const ia = $('#md-asistente');
    ia.hidden = !ctx.ia;
    if (ctx.ia) ia.onclick = () => window.s360chat.abrir(true);
    // 🎙 Sara, a un toque: se carga la voz al pulsar
    const sara = $('#md-sara');
    if (sara) {
      sara.hidden = !ctx.ia || !(navigator.mediaDevices?.getUserMedia && window.AudioWorkletNode && window.WebSocket);
      sara.onclick = async () => {
        if (!window.iaVoz) {
          const v = (document.querySelector('script[src*="ia-chat.js"]')?.getAttribute('src') || '').split('?')[1];
          await new Promise((ok, ko) => document.head.append(el('script', { src: `/ia-voz.js${v ? `?${v}` : ''}`, onload: ok, onerror: ko }))).catch(() => null);
        }
        if (!window.iaVoz) { window.s360?.aviso?.('No se pudo abrir la voz', true); return; }
        window.iaVoz.abrir({ pagina: location.pathname, alCerrar: (id) => { if (id) window.s360chat?.cargar?.(id); } });
      };
    }
    // en la tablet común se sale desde arriba; en el móvil de cada uno, desde Yo
    $('#salir').hidden = !ctx.comun;
    window.addEventListener('planealo:sincronizado', () => refrescar().catch(() => {}));
    ultimaRefresco = Date.now();
    return refrescar();
  }

  window.midiaNav = { iniciar, alMostrar, refrescar, pintarHoy, recibir, abrirMas, tabs: () => tabs, fila, filasAutorizar };
})();
