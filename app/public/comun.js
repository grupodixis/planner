/* s360_planificacion · común a todas las pantallas: permisos, menú Usuarios y «Mi cuenta» */
(() => {
  'use strict';

  /* El navegador escribe «null» en la página si se le pasa un hueco vacío (cond ? algo : null). Aquí se descartan para todas
     las pantallas: era el «nullnullnull» que salía al pie de la ficha de la tarea. */
  for (const P of [Element.prototype, DocumentFragment.prototype]) {
    for (const m of ['append', 'prepend', 'replaceChildren', 'after', 'before', 'replaceWith']) {
      const nativo = P[m];
      if (nativo) P[m] = function (...h) { return nativo.apply(this, h.filter((x) => x != null && x !== false)); };
    }
  }

  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (v !== false && v != null) n.setAttribute(k, v === true ? '' : v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };

  /* 🐞 Lo que falla, para «Mejoras y errores»: los últimos errores de esta pantalla y las llamadas a la API que han
     fallado van con cada reporte; un error de JavaScript que nadie reporta se apunta solo (agrupado en el servidor). */
  const errs = window.s360errores ||= { errores: [], llamadas: [], enviados: new Set() };
  const RUIDO = /ResizeObserver loop|^Script error\.?$|chrome-extension:|moz-extension:|safari-extension:|AbortError|The user aborted|Load failed|Failed to fetch|NetworkError/i;
  function apuntarError(msg, donde, pila) {
    const linea = `${new Date().toLocaleTimeString('es-ES')} ${msg}${donde ? ` (${donde})` : ''}`;
    errs.errores.push(linea); if (errs.errores.length > 20) errs.errores.shift();
    if (RUIDO.test(`${msg} ${donde || ''}`) || errs.enviados.has(msg) || errs.enviados.size >= 5) return;
    errs.enviados.add(msg);
    // sin api(): si no hay sesión no se redirige a ningún sitio
    setTimeout(() => fetch('/api/mejoras/auto', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ titulo: `${location.pathname} → ${String(msg).slice(0, 150)}`, texto: [msg, donde, pila].filter(Boolean).join('\n').slice(0, 3000),
        contexto: { url: location.pathname + location.search, navegador: navigator.userAgent, pantalla: `${innerWidth}×${innerHeight}`, errores: errs.errores.slice(-5), llamadas: errs.llamadas.slice(-5) } }) }).catch(() => {}), 1500);
  }
  if (!errs.escuchando) {
    errs.escuchando = true;
    window.addEventListener('error', (ev) => { if (ev.message) apuntarError(ev.message, ev.filename ? `${ev.filename.replace(location.origin, '').replace(/\?v=\d+/, '')}:${ev.lineno}:${ev.colno}` : '', ev.error?.stack); });
    window.addEventListener('unhandledrejection', (ev) => { const r = ev.reason; const m = r?.message || String(r); if (!/^(Error \d+|No autenticado|Sesión caducada)/.test(m)) apuntarError(`Promesa sin atender: ${m}`, '', r?.stack); });
    // llamadas que fallan (sin parámetros de búsqueda): solo para el contexto del reporte
    const f0 = window.fetch;
    window.fetch = async function (...a) {
      const url = String(a[0]?.url || a[0] || '').replace(location.origin, '').split('?')[0];
      const met = (a[1]?.method || a[0]?.method || 'GET').toUpperCase();
      try {
        const r = await f0.apply(this, a);
        if (!r.ok && url.startsWith('/api/') && !url.startsWith('/api/mejoras')) { errs.llamadas.push(`${new Date().toLocaleTimeString('es-ES')} ${met} ${url} → ${r.status}`); if (errs.llamadas.length > 20) errs.llamadas.shift(); }
        return r;
      } catch (e) { if (url.startsWith('/api/')) errs.llamadas.push(`${new Date().toLocaleTimeString('es-ES')} ${met} ${url} → sin respuesta`); throw e; }
    };
  }
  // 💡 Reportar una mejora o un error (se carga al usarlo)
  let reportarP = null;
  function cargarReportar() {
    return (reportarP ||= new Promise((ok, mal) => {
      if (window.s360reportar) return ok(window.s360reportar);
      const v = (document.querySelector('script[src*="comun.js"]')?.src.match(/\?v=\d+/) || [''])[0];
      const s = el('script', { src: `/reportar.js${v}` });
      s.onload = () => ok(window.s360reportar); s.onerror = () => { reportarP = null; mal(new Error('No se pudo abrir el reporte')); };
      document.head.append(s);
    }));
  }
  const reportar = {
    abrir: () => cargarReportar().then((r) => r.abrir()).catch((e) => alert(e.message)),
    modoMovil: () => cargarReportar().then((r) => r.modoMovil()).catch((e) => alert(e.message)),
    mios: () => cargarReportar().then((r) => r.mios()).catch((e) => alert(e.message)),
  };

  async function api(metodo, url, cuerpo) {
    const r = await fetch(url, {
      method: metodo, credentials: 'same-origin',
      headers: cuerpo ? { 'Content-Type': 'application/json' } : {},
      body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    });
    if (r.status === 401) { location.href = '/login.html'; throw new Error('No autenticado'); }
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(data.error || `Error ${r.status}`), { status: r.status, datos: data });
    if (metodo === 'GET' && url === '/api/me') window.s360Tema?.deCuenta(data);
    if (data && data._deshacer) setTimeout(() => deshacer.servidor(data._deshacer), 0);
    return data;
  }

  /* ↶ Deshacer: botón azul en el centro de la pantalla durante 20 s tras borrar algo (o Ctrl+Z mientras se ve).
     deshacer.mostrar({ texto, accion }) para lo que se deshace en la propia pantalla (el compositor);
     deshacer.servidor({ id, texto }) para un borrado guardado en el servidor (la papelera, 24 h).
     Tras deshacer en el servidor, la pantalla se recarga (o llama a s360.alDeshacer si la pantalla lo define). */
  const deshacer = (() => {
    let nodo = null; let t = null; let accion = null;
    const cerrar = () => { clearTimeout(t); nodo?.remove(); nodo = null; accion = null; };
    const hacer = async () => {
      const a = accion; cerrar(); if (!a) return;
      try { await a(); } catch (e) { aviso(e.message); }
    };
    document.addEventListener('keydown', (ev) => {
      if (!nodo || !(ev.ctrlKey || ev.metaKey) || ev.key.toLowerCase() !== 'z' || ev.shiftKey) return;
      const a = document.activeElement;
      if (a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))) return;   // en un campo, Ctrl+Z deshace el texto
      ev.preventDefault(); hacer();
    });
    function mostrar({ texto, accion: fn, segundos = 20 }) {
      cerrar(); accion = fn;
      nodo = el('div', { class: 'deshacer', role: 'status' },
        el('span', { class: 'deshacer-txt' }, texto || 'Hecho'),
        el('button', { type: 'button', class: 'deshacer-bot', onclick: hacer }, '↶ Deshacer'),
        el('button', { type: 'button', class: 'deshacer-x', 'aria-label': 'Cerrar', onclick: cerrar }, '✕'),
        el('i', { class: 'deshacer-barra', style: `animation-duration:${segundos}s` }));
      document.body.append(nodo);
      colocar();
      t = setTimeout(cerrar, segundos * 1000);
    }
    // en el hueco libre de la barra de arriba (entre el menú y lo de la derecha); si no cabe, justo debajo de la barra
    function colocar() {
      const cab = document.querySelector('header.top'); if (!cab || !nodo || innerWidth <= 760) return;
      const rc = cab.getBoundingClientRect(); if (rc.bottom <= 0) return;
      const w = nodo.offsetWidth; const h = nodo.offsetHeight;
      const hijos = [...cab.querySelectorAll(':scope > *, :scope > nav > *, :scope > .usuario > *')].map((x) => x.getBoundingClientRect()).filter((r) => r.width && r.height);
      const fila1 = Math.min(...hijos.map((r) => r.top));
      const enFila = hijos.filter((r) => r.top < fila1 + 20).sort((a, b) => a.left - b.left);
      let mejor = null;
      for (let i = 0; i < enFila.length - 1; i++) {
        const ini = enFila[i].right + 12; const fin = enFila[i + 1].left - 12;
        if (fin - ini >= w && (!mejor || fin - ini > mejor.fin - mejor.ini)) mejor = { ini, fin };
      }
      const der = enFila.length ? enFila[enFila.length - 1].right : 0;
      if (!mejor && innerWidth - 12 - (der + 12) >= w) mejor = { ini: der + 12, fin: innerWidth - 12 };
      nodo.style.transform = 'none';
      if (mejor) { nodo.style.left = `${(mejor.ini + mejor.fin) / 2 - w / 2}px`; nodo.style.top = `${Math.max(4, fila1 + (enFila[0]?.height || h) / 2 - h / 2)}px`; }
      else { nodo.style.left = `${Math.max(12, innerWidth / 2 - w / 2)}px`; nodo.style.top = `${rc.bottom + 6}px`; }
    }
    function servidor(d) {
      if (!d?.id) return;
      mostrar({ texto: d.texto, accion: async () => {
        const r = await api('POST', `/api/papelera/${d.id}/restaurar`);
        aviso(`↶ Deshecho: ${r.titulo || ''}`);
        if (typeof window.s360?.alDeshacer === 'function') await window.s360.alDeshacer(r); else setTimeout(() => location.reload(), 400);
      } });
    }
    return { mostrar, servidor, cerrar };
  })();

  let usuario = null;
  const tiene = (permiso) => !!usuario && (usuario.permisos || []).includes(permiso);

  /* ☀️ Tema de la pantalla: se ve al momento y se guarda en la cuenta */
  function selectorTema(alCambiar) {
    const caja = el('div', { class: 'tema-sel', role: 'radiogroup', 'aria-label': 'Colores de la pantalla' });
    const pintar = () => caja.replaceChildren(...window.s360Tema.OPCIONES.map(([k, t]) => el('button', { type: 'button', role: 'radio', class: window.s360Tema.actual() === k ? 'activo' : '', 'aria-checked': String(window.s360Tema.actual() === k),
      onclick: async () => { const antes = window.s360Tema.actual(); if (antes === k) return; window.s360Tema.poner(k); pintar(); alCambiar?.(); try { await api('PATCH', '/api/me', { tema: k }); } catch (e) { window.s360Tema.poner(antes); pintar(); aviso(e.message); } } }, t)));
    pintar();
    return el('div', { class: 'tema-caja' }, el('span', {}, 'Colores de la pantalla'), caja);
  }
  function dialogoTema() {
    const d = el('dialog', { class: 'dlg-cuenta', 'aria-label': 'Colores de la pantalla' });
    d.append(el('div', { class: 'form-cuenta' }, el('div', { class: 'dlg-cab' }, el('h2', {}, 'Colores de la pantalla'), el('button', { type: 'button', class: 'ghost', 'aria-label': 'Cerrar', onclick: () => d.close() }, '✕')),
      selectorTema(), el('p', { class: 'ayuda' }, 'Es solo para ti y vale en todos tus aparatos.')));
    d.addEventListener('close', () => d.remove()); document.body.append(d); d.showModal();
  }

  function dialogoCuenta() {
    let d = document.getElementById('dlg-cuenta');
    if (d) return d;
    const msg = el('p', { class: 'error', role: 'alert' });
    const nombre = el('input', { name: 'nombre', required: true, maxlength: 80, autocomplete: 'name' });
    const actual = el('input', { name: 'actual', type: 'password', autocomplete: 'current-password' });
    const nueva = el('input', { name: 'nueva', type: 'password', autocomplete: 'new-password', minlength: 8 });
    const repetir = el('input', { name: 'repetir', type: 'password', autocomplete: 'new-password' });
    const info = el('p', { class: 'ayuda', id: 'cuenta-info' });
    const dosPasosCaja = el('div');
    d = el('dialog', { id: 'dlg-cuenta', class: 'dlg-cuenta', 'aria-labelledby': 'dlg-cuenta-tit' },
      el('form', { method: 'dialog', class: 'form-cuenta', onsubmit: guardar },
        el('div', { class: 'dlg-cab' },
          el('h2', { id: 'dlg-cuenta-tit' }, 'Mi cuenta'),
          el('button', { type: 'button', class: 'ghost', 'aria-label': 'Cerrar', onclick: () => d.close() }, '✕')),
        info,
        el('label', {}, 'Nombre', nombre),
        window.s360Tema ? selectorTema() : null,
        el('fieldset', {},
          el('legend', {}, 'Cambiar contraseña (opcional)'),
          el('label', {}, 'Contraseña actual', actual),
          el('label', {}, 'Contraseña nueva', nueva),
          el('label', {}, 'Repite la nueva', repetir),
          el('p', { class: 'ayuda' }, 'Mínimo 8 caracteres, mezclando letras con números o símbolos. Al cambiarla se cierra la sesión en los demás navegadores.')),
        dosPasosCaja,
        msg,
        el('div', { class: 'acciones' },
          el('button', { type: 'button', class: 'ghost', onclick: () => d.close() }, 'Cancelar'),
          el('button', { type: 'submit', class: 'primario' }, 'Guardar'))));
    document.body.append(d);

    async function guardar(ev) {
      ev.preventDefault();
      msg.textContent = '';
      try {
        if (nueva.value || actual.value) {
          if (nueva.value !== repetir.value) throw new Error('Las dos contraseñas nuevas no coinciden');
          await api('POST', '/api/me/password', { actual: actual.value, nueva: nueva.value });
        }
        if (nombre.value.trim() !== usuario.nombre) {
          await api('PATCH', '/api/me', { nombre: nombre.value });
          usuario.nombre = nombre.value.trim();
          pintarNombre();
        }
        d.close();
        aviso(nueva.value ? 'Contraseña cambiada' : 'Guardado');
      } catch (e) { msg.textContent = e.message; }
    }
    d.abrir = () => {
      nombre.value = usuario.nombre;
      actual.value = nueva.value = repetir.value = '';
      msg.textContent = '';
      info.textContent = `${usuario.email} · rol ${usuario.rol_nombre || usuario.rol}`;
      // 🔐 verificación en dos pasos (si la empresa la tiene activada)
      const cargarDp = () => window.dosPasos ? window.dosPasos.cuenta(dosPasosCaja) : null;
      if (window.dosPasos) cargarDp(); else { const s = document.createElement('script'); s.src = '/dos-pasos.js'; s.onload = cargarDp; document.head.append(s); }
      d.showModal();
      nombre.focus();
    };
    return d;
  }

  // El aviso se mete en el diálogo abierto para que se vea; al cerrarse, vuelve a la página (si no, se borraba con él y
  // los siguientes fallaban: M-0008, M-0011). En captura: antes de que nadie quite el diálogo.
  document.addEventListener('close', (ev) => { const t = ev.target?.querySelector?.('#toast'); if (t) document.body.append(t); }, true);
  function aviso(texto) {
    const t = document.getElementById('toast');
    if (!t) return;
    t.textContent = texto;
    t.className = 'toast ver';
    clearTimeout(aviso._t);
    aviso._t = setTimeout(() => (t.className = 'toast'), 2600);
  }

  function pintarNombre() {
    const span = document.getElementById('usuario-nombre');
    if (!span) return;
    const sinPermisos = !(usuario.permisos || []).length;
    const b = el('button', { type: 'button', class: 'ghost enlace-cuenta', title: 'Mi cuenta: nombre y contraseña' },
      usuario.nombre, sinPermisos ? el('span', { class: 'rol-txt' }, ' (consulta)') : null);
    b.onclick = () => dialogoCuenta().abrir();
    span.replaceChildren(b);
  }

  /* ---------- Menú principal agrupado ---------- */
  // [href, texto, permiso(s) o null = todos, descripción]
  const GRUPOS = [
    // En el orden de la vida de un proyecto: se vende, se compone, se planifica, se consigue el material, se compra,
    // se administra; Recursos da soporte. Cada grupo es UN oficio y no pasa de cinco entradas: lo que hace la misma
    // persona va junto. Una pantalla sale una sola vez; sus vistas se ven en su propia barra de pestañas.
    ['Comercial', [['/presupuestos2.html?vista=leads', '🎯 Leads', ['presupuestos', 'costes'], 'Posibles clientes: peticiones por correo, capturas del móvil, llamadas y visitas. Responsable, próximo paso y conversación'],
      ['/presupuestos2.html', 'Presupuestos', ['presupuestos', 'costes'], 'Capítulos y partidas con su descomposición del banco, agentes (Aparejador, Despiece, Interventor, Proyectista, Redactor), conversación con el cliente, PDF y aceptación'],
      ['/clientes.html', 'Clientes', null, 'Datos del cliente y sus personas de contacto'],
      ['/mostrador.html', '🧾 Mostrador', 'mostrador', 'Ventas rápidas en la herrería (un corte, una barra…): cobro, justificante, caja del día y paso a Factusol'],
      ['/buzon.html', '📬 Correo (cuentas y monitor)', 'correo_buzones', 'Las cuentas de correo de la empresa como en un programa de correo, y el monitor: qué ha entrado y qué ha hecho Planéalo con cada correo'],
      ['/correo.html', '✉ Correo entrante', ['compras', 'usuarios'], 'Lo que llega por correo, leído por la IA: ofertas, confirmaciones de pedido, facturas y peticiones de cliente'],

      ['/rendimientos.html', '⏱ Rendimientos reales', ['componer', 'presupuestos', 'costes', 'proyectos'], 'Lo que cuesta de verdad cada concepto, medido en los partes: lo usan el compositor y el presupuestador']]],
    ['Proyectos', [['/estado.html', '🚦 Estado de los proyectos', null, 'De un vistazo: en qué fase está cada proyecto, si va a tiempo y qué lo frena ahora'],
      ['/proyectos.html', 'Proyectos y OTs', null, 'Partidas, OTs, tareas, escandallo e importación'],
      ['/compositor.html', '🏗 Compositor', 'componer', 'Presupuesto → borrador de proyecto (partidas, OTs, tareas con tiempos y recursos) que revisas y creas'],
      ['/obras.html', 'Obras', null, 'Direcciones con sus proyectos, contacto en obra y lo próximo'],
      ['/certificaciones.html', '📑 Certificaciones', ['certificar', 'costes'], 'Preparar y aprobar las certificaciones de cada proyecto, con su factura y su cobro'],
      ['/recepciones.html', '📜 Recepción y buena ejecución', ['proyectos', 'certificar', 'costes'], 'Al terminar cada obra: acta de recepción y certificados de buena ejecución firmados, revisados por la IA. Cuentan para la clasificación de la empresa']]],
    ['Planificación', [['/', 'Cuadrante', null, 'Planificar tareas en áreas y operarios'],
      ['/gantt.html', 'Gantt', ['planificar', 'proyectos'], 'Plan por semanas: entregas, riesgo y carga'],
      ['/parte.html', 'Supervisión de partes', 'planificar', 'Revisar y cerrar el día'],
      ['/pendientes.html#inbox', '📥 Inbox', null, 'Lo capturado sin decidir: lo tuyo y, si planificas, lo del taller'],
      ['/incidencias.html', 'Incidencias', ['planificar', 'compras', 'logistica', 'proyectos', 'escandallo', 'aprobar_compras'], 'Material, transporte, calidad, averías: quién se encarga y cuándo se cierra']]],
    // Qué material usamos y qué cuesta (lo lleva Logística y Oficina técnica)
    ['Materiales', [['/logistica.html', 'Material de las partidas', ['logistica', 'compras', 'escandallo'], 'Stock, por pedir, pedido y recepción'],
      ['/inventario.html', '📦 Inventario', ['logistica', 'compras', 'escandallo', 'planificar'], 'Stock por lote y ubicación, colada y certificado, etiquetas QR y qué vale el almacén'],
      ['/precios.html?vista=articulos', '🗂 Artículos y categorías', ['compras', 'logistica', 'usuarios'], 'Todos los artículos de la lista de materiales con su categoría'],
      ['/precios.html', '💶 Precios', ['compras', 'aprobar_compras', 'costes'], 'Todo lo que se presupuesta y lo que cuesta: materiales, mano de obra, maquinaria, auxiliares y subcontratas'],
      ['/tarifas.html', '📒 Tarifas de proveedor', ['compras', 'logistica', 'escandallo', 'presupuestos', 'costes'], 'Todos los artículos y precios de un proveedor (leídos de su web): buscar, vincular con los nuestros y pasar el precio a la lista']]],
    // A quién le compramos y qué le pedimos (lo lleva Compras)
    ['Compras', [['/compras.html', 'Pedidos de compra', ['compras', 'aprobar_compras', 'logistica'], 'Preparar, aprobar y enviar pedidos a proveedores'],
      ['/compras.html?vista=locales', 'Compras locales', ['compras', 'autorizar_compras_locales'], 'Autorizar y cuadrar lo que piden los operarios (ferretería…)'],
      ['/compras.html?vista=proveedores', 'Proveedores', ['compras', 'logistica', 'escandallo', 'aprobar_compras'], 'Fichas, contactos y lo que sirve cada uno'],
      ['/compras.html?vista=transportes', '🚚 Transportes', ['compras', 'logistica'], 'Envíos península → Menorca y lo que traen los proveedores']]],
    ['Administración', [['/compras.html?vista=costes', '🧾 Facturas y gastos', ['compras', 'costes', 'aprobar_compras', 'autorizar_compras_locales'], 'Facturas, albaranes y tickets leídos por la IA: cuadre, cuenta, centro de coste y aprobación'],
      ['/costes.html', '📊 Control de costes', 'costes', 'Presupuesto, real, previsión y margen por proyecto, y el cierre del proyecto'],
      ['/contabilidad.html', '🧮 Centros de coste', ['contabilidad', 'costes', 'compras', 'usuarios'], 'Lo gastado y lo certificado por centro: proyectos, vehículos, máquinas, obras internas y estructura'],
      ['/gestor-informes.html', '📈 Informes', ['informes', 'costes', 'presupuestos', 'certificar', 'compras', 'logistica', 'planificar', 'documentos', 'vacaciones_rrhh', 'contabilidad'], 'Resultados, cobros, presupuestos, clientes, partes, plazos, compras, inventario, vacaciones y documentación: en pantalla, Excel y PDF'],
      ['/papelera.html', '↶ Deshacer borrados', ['presupuestos', 'proyectos', 'costes'], 'Lo borrado en las últimas 24 horas (partidas, líneas, OTs, tareas…): vuelve a ponerlo como estaba']]],
    ['Recursos', [['/recursos.html', 'Operarios, máquinas y subcontratas', null, 'Fichas, uso y ausencias'],
      ['/recursos.html?tipo=areas', 'Áreas de trabajo', null, 'Zonas del taller, puestos, cabina y su equipo fijo'],
      ['/capacidades.html', 'Capacidades', ['recursos', 'planificar'], 'Lo que sabe hacer cada uno'],
      ['/biblioteca.html', '📚 Biblioteca', null, 'Vídeos, páginas y documentos que ayudan, con un índice que abre el segundo o la página'],
      ['/oficina.html', '🗂 Parte de oficina', null, 'El parte de oficina se hace solo con lo que hace cada uno en Planéalo: el tuyo (corregir y añadir), el de todos para dirección y el coste de vender']]],
    // Las personas: su expediente, su tiempo y sus papeles (lo lleva RRHH)
    ['Personas', [['/personas.html', '👥 Expedientes', ['rrhh', 'documentos', 'vacaciones_rrhh', 'vacaciones_ops'], 'Cada empleado: lo laboral, su documentación, capacidades, vacaciones y ausencias, lo pendiente y su historia; y los vencimientos de personal'],
      ['/comunicados.html', '📣 Comunicados', ['rrhh', 'usuarios'], 'Avisos a los operarios con acuse de lectura o firma, plantillas de documentos para firmar y ajustes de RRHH'],
      ['/seleccion.html', '🧑‍💼 Selección', ['rrhh', 'usuarios'], 'Puestos con enlace para candidatos, entrevista guiada con resumen de la IA y contratar'],
      ['/recursos.html?tipo=calendario', 'Vacaciones y festivos', null, 'Calendario, peticiones de vacaciones y faltas por justificar'],
      ['/documentacion.html', '📂 Documentación', 'documentos', 'Documentos de la empresa, operarios, máquinas y subcontratas: qué falta y qué vence']]],
  ];

  // Todas las apps que puede abrir esta persona (para el Launchpad del Inicio): las del menú y unas pocas más
  function apps() {
    const extra = [['/mejoras.html', '💡 Mejoras y errores', ['mejoras', 'usuarios'], 'Lo que reporta la gente con su captura y los fallos que la app apunta sola'],
      ['/ajustes.html', '⚙ Ajustes', PERMISOS_AJUSTES, 'Configuración de Planéalo'], ['/capturar.html', '＋ Capturar', null, 'Apuntar algo rápido: incidencia, idea, encargo…'],
      ['/pendientes.html', '📋 Mi bandeja y pendientes', null, 'Lo que te toca, por orden de prioridad, y lo capturado por clasificar'],
      ['/agenda.html', '📅 Agenda', null, 'Tus citas, tus tareas de OT, ausencias y pendientes con fecha, por semana o por día; y la de quien tu rol te deja ver']];
    const ok = (perm) => !perm || (Array.isArray(perm) ? perm.some((k) => tiene(k)) : tiene(perm));
    return [...GRUPOS.flatMap(([g, l]) => l.map((x) => [...x, g])), ...extra.map((x) => [...x, 'Otras'])]
      .filter(([, , perm]) => ok(perm)).map(([href, texto, , desc, grupo]) => ({ href, texto, desc, grupo }));
  }

  // quien tiene alguno de estos permisos ve el ⚙ de Ajustes (la página enseña solo sus secciones)
  const PERMISOS_AJUSTES = ['usuarios', 'aprobar_compras', 'ia', 'recursos', 'compras', 'logistica', 'presupuestos', 'costes', 'certificar', 'contabilidad', 'clausulas', 'componer'];
  // pantalla actual (un enlace con «?tipo=…» solo cuenta en esa pestaña)
  const aqui = (href) => {
    const [p, qs] = href.split('?');
    if (!(p === '/' ? ['/', '/index.html'].includes(location.pathname) : location.pathname === p)) return false;
    const aqu = new URLSearchParams(location.search); const q = new URLSearchParams(qs || '');
    const tipo = aqu.get('tipo');
    if (q.get('vista') || aqu.get('vista')) return (q.get('vista') || '') === (aqu.get('vista') || '') || (!q.get('vista') && !['locales', 'proveedores', 'leads', 'costes', 'articulos', 'transportes'].includes(aqu.get('vista')));
    return qs ? q.get('tipo') === tipo : !['areas', 'calendario'].includes(tipo);
  };
  // Quien tiene varios roles puede filtrar el menú por uno («Ver: Compras»). Solo ordena la vista: no quita ningún permiso
  function vistaRol() {
    const rs = usuario?.mis_roles || [];
    if (rs.length < 2) return null;
    let k = null; try { k = localStorage.getItem('vista_rol'); } catch { /* sin almacenamiento */ }
    return rs.find((r) => r.clave === k) || null;
  }
  function tieneEnVista(k) {
    if (!tiene(k)) return false;
    const r = vistaRol();
    return !r || (r.permisos || []).includes(k) || (usuario.permisos_mas || []).includes(k);
  }
  function selectorVista(menu) {
    const rs = usuario?.mis_roles || [];
    const usuarioDiv = document.querySelector('header .usuario');
    if (rs.length < 2 || !usuarioDiv) return;
    let sel = usuarioDiv.querySelector('.vista-rol');
    if (!sel) {
      sel = el('select', { class: 'vista-rol', 'aria-label': 'Ver el menú de', title: 'Tienes varios roles: elige qué ver en el menú. No te quita nada; «Todo» lo enseña todo.' });
      sel.onchange = () => { try { localStorage.setItem('vista_rol', sel.value); } catch { /* sin almacenamiento */ } pintarMenu(menu); };
      const nom = usuarioDiv.querySelector('.enlace-cuenta')?.parentElement;
      if (nom && nom.parentElement === usuarioDiv) nom.before(sel); else usuarioDiv.prepend(sel);
    }
    const act = vistaRol()?.clave || '';
    sel.replaceChildren(el('option', { value: '' }, 'Ver: todo'), ...rs.map((r) => el('option', { value: r.clave }, `Ver: ${r.nombre}`)));
    sel.value = act;
  }
  function pintarMenu(menu) {
    const puede = (p) => !p || [].concat(p).some((k) => tieneEnVista(k));
    selectorVista(menu);
    const cerrarTodo = (salvo) => menu.querySelectorAll('.menu-grupo.abierto').forEach((g) => { if (g !== salvo) g.classList.remove('abierto'); });
    const nodos = [];
    for (const [titulo, items] of GRUPOS) {
      const vis = items.filter(([, , p]) => puede(p));
      if (!vis.length) continue;
      if (vis.length === 1) {
        const [href, txt] = vis[0];
        const a = el('a', { href, 'data-menu': href }, txt);
        if (aqui(href)) a.setAttribute('aria-current', 'page');
        nodos.push(a);
        continue;
      }
      const actual = vis.some(([href]) => aqui(href));
      const g = el('div', { class: 'menu-grupo' });
      const b = el('button', { type: 'button', class: 'menu-g-btn', 'aria-haspopup': 'true', 'aria-expanded': 'false', ...(actual ? { 'aria-current': 'page' } : {}) },
        el('span', { class: 'menu-g-txt' }, titulo), el('span', { class: 'menu-g-num' }), el('span', { class: 'menu-caret', 'aria-hidden': 'true' }, '▾'));
      b.onclick = (ev) => { ev.stopPropagation(); const abrir = !g.classList.contains('abierto'); cerrarTodo(g); g.classList.toggle('abierto', abrir); b.setAttribute('aria-expanded', String(abrir)); };
      const panel = el('div', { class: 'menu-panel', role: 'menu' }, vis.map(([href, txt, , desc]) => el('a', {
        href, role: 'menuitem', 'data-menu': href, ...(aqui(href) ? { 'aria-current': 'page' } : {}),
      }, el('b', {}, txt), desc ? el('small', {}, desc) : null)));
      g.append(b, panel);
      nodos.push(g);
    }
    menu.replaceChildren(...nodos);
    // «＋ Capturar»: siempre a mano, como botón, junto al usuario
    const usuarioDiv = document.querySelector('header .usuario');
    // ⚙ Ajustes de toda la aplicación (solo a quien tiene algo que configurar)
    if (usuarioDiv && !usuarioDiv.querySelector('.btn-ajustes') && PERMISOS_AJUSTES.some((k) => tiene(k))) {
      const aj = el('a', { href: '/ajustes.html', class: 'boton ghost btn-ajustes', title: 'Ajustes de la aplicación', 'aria-label': 'Ajustes', 'data-menu': '/ajustes.html' }, '⚙');
      if (aqui('/ajustes.html')) aj.setAttribute('aria-current', 'page');
      const nom = usuarioDiv.querySelector('.enlace-cuenta')?.parentElement;
      if (nom && nom.parentElement === usuarioDiv) nom.after(aj); else usuarioDiv.prepend(aj);
    }
    if (usuarioDiv && !usuarioDiv.querySelector('.btn-mi-dia') && tiene('mi_dia')) {
      const md = el('a', { href: '/mi-dia.html', class: 'boton ghost btn-mi-dia', 'data-menu': '/mi-dia.html', title: 'Apuntar mi propio día' }, '👷 Mi día');
      if (aqui('/mi-dia.html')) md.setAttribute('aria-current', 'page');
      usuarioDiv.prepend(md);
    }
    if (usuarioDiv && !usuarioDiv.querySelector('.btn-capturar')) {
      const cap = el('a', { href: '/capturar.html', class: 'boton btn-capturar', 'data-menu': '/capturar.html', title: 'Apuntar algo rápido: incidencia, idea, encargo…' }, '＋ Capturar');
      if (aqui('/capturar.html')) cap.setAttribute('aria-current', 'page');
      usuarioDiv.prepend(cap);
    }
    // En el móvil la cabecera se queda en una línea: logo, ＋ Capturar y ☰ (abre el menú y el usuario como lista)
    const cab = menu.closest('header.top');
    if (cab && !cab.querySelector('.menu-movil-btn')) {
      const bm = el('button', { type: 'button', class: 'menu-movil-btn', 'aria-expanded': 'false', 'aria-label': 'Menú' },
        el('span', { 'aria-hidden': 'true' }, '☰'), el('span', { class: 'menu-movil-num' }));
      bm.onclick = (ev) => { ev.stopPropagation(); const a2 = !cab.classList.contains('menu-abierto'); cab.classList.toggle('menu-abierto', a2); bm.setAttribute('aria-expanded', String(a2)); };
      const capM = el('a', { href: '/capturar.html', class: 'boton btn-capturar capturar-movil', title: 'Apuntar algo rápido' }, '＋');
      cab.querySelector('h1')?.after(capM, bm);
    }
    if (!pintarMenu.listo) {
      pintarMenu.listo = true;
      document.addEventListener('click', (ev) => { if (!ev.target.closest('.menu-grupo')) cerrarTodo(); });
      document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') cerrarTodo(); });
    }
  }

  // ¿Es un teléfono? (pantalla estrecha y táctil; una tablet apaisada o el ordenador ven la versión completa)
  function esTelefono() { return matchMedia('(max-width: 760px) and (pointer: coarse)').matches; }
  // A dónde va en la app móvil un enlace de oficina (los de los avisos)
  function versionMovil() {
    const q = new URLSearchParams(location.search); const pth = location.pathname;
    const vista = pth === '/capturar.html' ? 'capturar' : pth === '/parte.html' ? 'parte'
      : pth === '/compras.html' && q.get('vista') === 'locales' ? 'compras'
        : pth === '/compras.html' && q.get('vista') === 'transportes' ? 'recibir'
          : pth === '/compras.html' && q.get('pedido') ? 'aprobar' : pth === '/recursos.html' && /calendario|extras/.test(q.get('tipo') || '') ? 'aprobar'
            : pth === '/inventario.html' ? 'inventario' : pth === '/pendientes.html' ? 'pendientes' : pth === '/estado.html' ? 'estado' : null;
    if (pth === '/inventario.html' && q.get('codigo')) return `/mi-dia.html?codigo=${encodeURIComponent(q.get('codigo'))}`;
    return `/mi-dia.html${vista ? `?vista=${vista}` : ''}`;
  }

  // Lo llama cada pantalla al cargar el usuario (/api/me)
  function iniciar(u) {
    usuario = u;
    // ventana de detalle dentro de otra pantalla (Gantt): sin menú, ayuda ni redirecciones
    if (document.body.classList.contains('solo-detalle')) return;
    // los operarios (solo «Mi día») no tienen nada que hacer en el resto de pantallas
    if (u.solo_mi_dia && location.pathname !== '/mi-dia.html') { location.replace(versionMovil()); return; }
    // En el teléfono solo va la app móvil (Mi día con su menú: supervisar, autorizar, recibir, capturar…); el resto, en el ordenador
    if (esTelefono() && !['/mi-dia.html', '/mostrador.html'].includes(location.pathname)) { location.replace(versionMovil()); return; }
    pintarNombre();
    // el logo lleva al Inicio (Launchpad y dashboard)
    const logo = document.querySelector('header.top h1.marca');
    if (logo && !logo.dataset.inicio) { logo.dataset.inicio = '1'; logo.style.cursor = 'pointer'; logo.title = 'Inicio'; logo.addEventListener('click', () => { location.href = '/panel.html'; }); }
    const menu = document.querySelector('nav.menu');
    if (menu) pintarMenu(menu);
    refrescarPendientes();
    sobreCorreo();
    iconoPendientes();
    const salir = document.getElementById('salir');
    if (salir && window.s360pwa && !document.getElementById('btn-avisos')) {
      const b = el('button', { type: 'button', class: 'ghost', id: 'btn-avisos', title: 'Avisos al móvil', 'aria-label': 'Avisos', onclick: () => window.s360pwa.ajustes() }, '🔔');
      salir.before(b, ' ');
      window.s360pwa.renovar();
    }
    if (salir && !salir.onclick) salir.onclick = async () => { await api('POST', '/api/logout'); location.href = '/login.html'; };
    // 💡 Mejora o error: captura esta pantalla y abre el formulario (quien gestiona ve cuántos hay nuevos)
    if (salir && !document.getElementById('btn-reportar')) {
      const num = el('span', { class: 'sobre-num', hidden: true });
      const b = el('button', { type: 'button', class: 'ghost', id: 'btn-reportar', style: 'position:relative', title: 'Reportar una mejora o un error de esta pantalla (con captura)', 'aria-label': 'Reportar mejora o error', onclick: () => reportar.abrir() }, '💡', num);
      salir.before(b, ' ');
      if (tiene('mejoras') || tiene('usuarios')) api('GET', '/api/mejoras/resumen').then((r) => { if (r.nuevos) { num.textContent = r.nuevos; num.hidden = false; b.title += ` · ${r.nuevos} nuevo(s) por mirar`; } }).catch(() => {});
    }
    // Asistente ✨ (permiso «ia»): se carga aparte, solo en las pantallas de oficina con cabecera
    if (salir && (tiene('ia') || tiene('usuarios')) && !document.querySelector('script[data-ia-chat]')) {
      const v = (document.querySelector('script[src*="comun.js"]')?.src.match(/\?v=\d+/) || [''])[0];
      document.body.append(el('script', { src: `/ia-chat.js${v}`, 'data-ia-chat': '' }));
    }
    // monitor de agentes de presupuestos (🤖): quién trabaja y qué espera tu respuesta
    if (salir && (tiene('presupuestos') || tiene('costes')) && !document.querySelector('script[data-agentes-monitor]')) {
      const v = (document.querySelector('script[src*="comun.js"]')?.src.match(/\?v=\d+/) || [''])[0];
      document.body.append(el('script', { src: `/agentes-monitor.js${v}`, 'data-agentes-monitor': '' }));
    }
    // ayuda («?», recorridos y novedades): en las pantallas que cargan ayuda.js
    window.s360ayuda?.iniciar().catch(() => {});
  }

  // preguntar('Título', 'Texto o nodo', [{ valor, texto, clase }]) → valor elegido (null si se cierra)
  function preguntar(titulo, texto, botones) {
    return new Promise((resolver) => {
      const d = el('dialog', { class: 'dlg-pregunta', 'aria-labelledby': 'preg-tit' });
      const fin = (v) => { d.close(); d.remove(); resolver(v); };
      d.append(
        el('h2', { id: 'preg-tit' }, titulo),
        typeof texto === 'string' ? el('p', {}, texto) : texto,
        el('div', { class: 'acciones' }, botones.map((b) => el('button', { type: 'button', class: b.clase || '', onclick: () => fin(b.valor) }, b.texto))));
      d.addEventListener('cancel', (ev) => { ev.preventDefault(); fin(null); });
      document.body.append(d);
      d.showModal();
      d.querySelector('.acciones button')?.focus();
    });
  }

  // Al dar una tarea por terminada con tramos por delante: ¿se quitan? → true / false / null (no seguir)
  async function preguntarTramosSobrantes(nombreTarea, tramos) {
    if (!tramos.length) return false;
    const dur = (h) => `${String(h).replace('.', ',')} h`;
    const dia = (f) => new Date(`${f}T12:00:00`).toLocaleDateString('es-ES', { weekday: 'short', day: '2-digit', month: '2-digit' });
    const total = tramos.reduce((s, x) => s + x.duracion_h, 0);
    return preguntar('La tarea queda terminada',
      el('div', {},
        el('p', {}, `«${nombreTarea}» aún tiene ${tramos.length} tramo${tramos.length > 1 ? 's' : ''} planificado${tramos.length > 1 ? 's' : ''} después (${dur(total)}):`),
        el('ul', { class: 'lista-sobrantes' }, tramos.map((x) => el('li', {}, `${dia(x.fecha)} · ${dur(x.duracion_h)}`))),
        el('p', { class: 'ayuda' }, '¿Los quito del cuadrante? Así quedan libres esas personas, máquinas y puestos. Si después deshaces este cierre, vuelven a ponerse.')),
      [{ valor: true, texto: 'Quitarlos', clase: 'primario' }, { valor: false, texto: 'Dejarlos' }, { valor: null, texto: 'Volver', clase: 'ghost' }]);
  }

  /* ---------- Fotos: se reducen en el navegador antes de subirlas ---------- */
  async function reducir(file, max = 1600, calidad = 0.8) {
    if (!/^image\/(jpeg|png|webp|heic|heif)$/i.test(file.type) || file.size < 350 * 1024) return file;
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
      const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
      const cv = document.createElement('canvas');
      cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
      cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
      const blob = await new Promise((ok) => cv.toBlob(ok, 'image/jpeg', calidad));
      return blob ? new File([blob], (file.name || 'foto').replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : file;
    } catch { return file; }
  }
  // sube un archivo (foto o PDF) → id
  async function subirArchivo(file) {
    const f = await reducir(file);
    const tipo = /^image\/(jpeg|png|webp)$|^application\/pdf$/.test(f.type) ? f.type : null;
    if (!tipo) throw new Error('Solo fotos (JPG, PNG) o PDF');
    if (f.size > 6 * 1024 * 1024) throw new Error('El archivo pasa de 6 MB');
    const r = await fetch('/api/archivos', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': tipo, 'X-Nombre': encodeURIComponent(f.name || 'foto') }, body: f });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `Error ${r.status}`);
    return d.id;
  }
  // miniaturas / enlaces a los archivos de algo
  function adjuntos(lista) {
    if (!lista || !lista.length) return null;
    return el('span', { class: 'adjuntos' }, lista.map((a) => {
      const src = `/api/archivos/${a.id}`;
      if (a.tipo.startsWith('audio/')) return el('audio', { src, controls: '', preload: 'none', title: a.nombre || 'audio' });
      if (a.tipo.startsWith('video/')) return el('video', { src, controls: '', preload: 'metadata', playsinline: '', title: a.nombre || 'vídeo' });
      return el('a', { href: src, target: '_blank', rel: 'noopener', title: a.nombre || 'Ver' },
        /^image\/(jpeg|png|webp)$/.test(a.tipo) ? el('img', { src, alt: a.nombre || 'foto', loading: 'lazy' }) : a.tipo === 'application/pdf' ? '📄 PDF' : `📄 ${a.nombre || 'documento'}`);
    }));
  }

  /* ---------- ✉ Sobre del correo junto al logo: correos nuevos desde la última vez que lo abriste ----------
     Rojo si alguno dio error al procesarse o una cuenta no conecta. Pulsarlo abre el Correo (y cuenta como visto). */
  function sobreCorreo() {
    if (!usuario || !(usuario.permisos || []).includes('correo_buzones')) return;
    const marca = document.querySelector('header.top h1.marca');
    if (!marca || document.getElementById('sobre-correo')) return;
    const n = el('span', { class: 'sobre-num', hidden: true });
    const a = el('a', { id: 'sobre-correo', href: '/buzon.html', class: 'sobre-correo', title: 'Correo', 'aria-label': 'Correo' }, '✉', n);
    marca.after(a);
    const enCorreo = location.pathname === '/buzon.html';
    const pintar = async () => {
      if (document.hidden) return;
      let r; try { r = await api('GET', '/api/webmail/resumen'); } catch { return; }
      const cuantos = enCorreo ? 0 : r.nuevos;
      const mal = r.errores > 0 || r.cuentas_error > 0;
      n.hidden = !cuantos && !mal;
      n.textContent = cuantos ? (cuantos > 99 ? '99+' : String(cuantos)) : '!';
      a.classList.toggle('mal', mal);
      a.title = [cuantos ? `${cuantos} correo(s) nuevo(s) desde la última vez que lo miraste` : 'Correo: nada nuevo',
        r.en_cola ? `${r.en_cola} esperando a que la IA los lea` : null,
        r.errores ? `⚠ ${r.errores} con error al procesarse` : null,
        r.cuentas_error ? `⚠ ${r.cuentas_error} cuenta(s) sin conectar` : null].filter(Boolean).join('\n');
    };
    if (enCorreo) api('POST', '/api/webmail/visto').catch(() => {});
    pintar(); setInterval(pintar, 60000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) pintar(); });
  }

  /* ---------- 📋 Mis pendientes, junto al logo: lo prioritario y lo que frena a otros (rojo) y lo de hoy ---------- */
  function iconoPendientes() {
    if (!usuario || usuario.solo_mi_dia) return;
    const ancla = document.getElementById('sobre-correo') || document.querySelector('header.top h1.marca');
    if (!ancla || document.getElementById('icono-pend')) return;
    const n = el('span', { class: 'sobre-num', hidden: true });
    const a = el('a', { id: 'icono-pend', href: '/pendientes.html', class: 'sobre-correo', title: 'Mi bandeja y pendientes', 'aria-label': 'Mi bandeja y pendientes' }, '📋', n);
    if (location.pathname === '/pendientes.html') a.setAttribute('aria-current', 'page');
    ancla.after(a);
    // 📅 Agenda, al lado: con las citas que quedan hoy
    const nAg = el('span', { class: 'sobre-num agenda', hidden: true });
    const ag = el('a', { id: 'icono-agenda', href: '/agenda.html', class: 'sobre-correo', title: 'Agenda', 'aria-label': 'Agenda' }, '📅', nAg);
    if (location.pathname === '/agenda.html') ag.setAttribute('aria-current', 'page');
    a.after(ag);
    const pintarAg = async () => {
      if (document.hidden) return;
      const f = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
      let d; try { d = await api('GET', `/api/agenda?desde=${f}&hasta=${f}`); } catch { return; }
      const ahora = new Date().getHours() + new Date().getMinutes() / 60;
      const quedan = d.items.filter((i) => i.tipo === 'cita' && i.estado === 'prevista' && (i.hora_hasta == null || i.hora_hasta > ahora));
      nAg.hidden = !quedan.length; nAg.textContent = String(quedan.length);
      ag.title = quedan.length ? `Agenda · hoy: ${quedan.map((i) => `${i.hora_desde != null ? `${Math.floor(i.hora_desde)}:${String(Math.round((i.hora_desde % 1) * 60)).padStart(2, '0')} ` : ''}${i.titulo}`).join(' · ')}` : 'Agenda';
    };
    pintarAg(); setInterval(pintarAg, 300000);
    const pintar = async () => {
      if (document.hidden) return;
      let r; try { r = await api('GET', '/api/lista-pendientes/resumen'); } catch { return; }
      const urgente = r.prioridad + r.frena + r.peticiones; const total = urgente + r.hoy;
      n.hidden = !total;
      n.textContent = total > 99 ? '99+' : String(total);
      a.classList.toggle('mal', urgente > 0);
      a.title = ['Mis pendientes', r.prioridad ? `★ ${r.prioridad} prioritario(s)` : null, r.frena ? `✋ ${r.frena} que frenan a otros` : null,
        r.peticiones ? `🙋 ${r.peticiones} petición(es) por decidir` : null, r.hoy ? `☀ ${r.hoy} para hoy` : null].filter(Boolean).join('\n');
    };
    pintar(); setInterval(pintar, 120000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) pintar(); });
  }

  /* ---------- Contadores de lo que espera a este usuario (en el menú) ---------- */
  async function refrescarPendientes() {
    if (!usuario || usuario.solo_mi_dia) return;
    let p;
    try { p = await api('GET', '/api/pendientes'); } catch { return; }
    const marcar = (nodo, n, titulo) => {
      if (!nodo) return;
      nodo.querySelector('.menu-num')?.remove();
      if (n) nodo.append(el('span', { class: 'menu-num', title: titulo }, String(n)));
    };
    const numMenu = {};
    const poner = (href, n, titulo) => {
      numMenu[href] = { n: n || 0, titulo };
      const a = document.querySelector(`a[data-menu="${href}"]`);
      if (!a) return;
      a.dataset.n = n || 0;
      // con algo pendiente, el enlace lleva directamente a donde está
      a.href = n && href === '/recursos.html' ? '/recursos.html?tipo=extras' : href;
      marcar(a, n, titulo);
    };
    const nRec = (p.vacaciones || 0) + (p.justificantes || 0);
    const tRec = [p.vacaciones && `${p.vacaciones} petición(es) de vacaciones por aprobar`, p.justificantes && `${p.justificantes} justificante(s) por revisar`].filter(Boolean).join('\n');
    const tExt = p.horas_extra ? `${p.horas_extra} petición(es) de horas extra por autorizar` : '';
    poner('/recursos.html?tipo=calendario', nRec, tRec);
    poner('/recursos.html', p.horas_extra || 0, tExt && `${tExt}\n(en Turnos y horas extra)`);
    // y dentro de Recursos, en la pestaña donde está
    marcar(document.getElementById('tab-calendario'), nRec, tRec);
    marcar(document.getElementById('tab-extras'), p.horas_extra || 0, tExt);
    poner('/bandeja.html', p.bandeja || 0, `${p.bandeja} captura(s) por clasificar`);
    poner('/incidencias.html', p.incidencias || 0, `${p.incidencias} incidencia(s) tuyas por gestionar o cerrar`);
    poner('/compras.html?vista=locales', p.cl_autorizar || 0, `${p.cl_autorizar} compra(s) local(es) por autorizar`);
    poner('/correo.html', p.correo || 0, `${p.correo} correo(s) por revisar`);
    poner('/compras.html?vista=costes', p.costes_docs || 0, `${p.costes_docs} factura(s) o albarán(es) por revisar`);
    marcar(document.getElementById('tab-costes'), p.costes_docs || 0, `${p.costes_docs} por revisar`);
    poner('/presupuestos2.html?vista=leads', p.leads || 0, `${p.leads} lead(s) sin asignar o con el próximo paso para hoy`);
    // los asuntos que me han asignado (aunque no planifique): en «＋ Capturar» › Mis asuntos
    poner('/capturar.html', p.mis_asuntos || 0, `${p.mis_asuntos} asunto(s) a tu cargo`);
    poner('/documentacion.html', p.documentos || 0, `${p.documentos} documento(s) caducados, que faltan o por revisar`);
    poner('/capacidades.html', p.cap_validar || 0, `${p.cap_validar} capacidad(es) que dicen saber los operarios, por validar`);
    const nLog = (p.mat_revisar || 0) + (p.mat_recibir || 0) + (p.mat_comprar || 0);
    poner('/logistica.html', nLog, [p.mat_revisar && `${p.mat_revisar} material(es) por revisar en stock`,
      p.mat_comprar && `${p.mat_comprar} por pedir`, p.mat_recibir && `${p.mat_recibir} pedido(s) por recibir`].filter(Boolean).join('\n'));
    poner('/inventario.html', p.inv_ubicar || 0, `${p.inv_ubicar} lote(s) recibido(s) por ubicar y etiquetar`);
    // el Inicio (Launchpad) pone los mismos números en sus apps
    poner('/compras.html', p.pedidos_aprobar || 0, `${p.pedidos_aprobar || 0} pedido(s) de compra por aprobar`);
    window.s360numMenu = numMenu; document.dispatchEvent(new CustomEvent('s360:pendientes', { detail: numMenu }));
    // en el ☰ del móvil, el total
    const tot = [...document.querySelectorAll('header a[data-menu]')].reduce((t, a) => t + Number(a.dataset.n || 0), 0);
    document.querySelector('.menu-movil-num')?.replaceChildren(...(tot ? [el('span', { class: 'menu-num' }, String(tot))] : []));
    // en cada grupo del menú, la suma de lo pendiente de sus pantallas
    document.querySelectorAll('nav.menu .menu-grupo').forEach((g) => {
      const n = [...g.querySelectorAll('a[data-menu]')].reduce((t, a) => t + Number(a.dataset.n || 0), 0);
      const sp = g.querySelector('.menu-g-num');
      sp.replaceChildren(...(n ? [el('span', { class: 'menu-num' }, String(n))] : []));
    });
  }

  /* ---------- Avance y rendimiento (mismo aspecto en todas las pantallas) ---------- */
  const n1 = (x) => (Math.round((x || 0) * 10) / 10).toLocaleString('es-ES');
  function tituloAvance(a) {
    if (!a) return '';
    const l = [`Avance: ${n1(a.hecho_h)} h de ${n1(a.prev_h)} h previstas ya terminadas (${a.hechas} de ${a.tareas} tareas)`];
    if (a.rendimiento_pct != null) {
      l.push(`Rendimiento: lo terminado se previó en ${n1(a.rend_prev_h)} h y costó ${n1(a.rend_real_h)} h`
        + (a.rendimiento_pct >= 100 ? ' (mejor de lo previsto)' : ' (peor de lo previsto)'));
    } else if (a.hechas) l.push('Rendimiento: aún sin horas reales apuntadas en el parte');
    if (a.curso_h) l.push(`En curso: ${n1(a.curso_h)} h previstas sin terminar, ${n1(a.curso_real_h)} h gastadas ya`
      + (a.curso_real_h > a.curso_h ? ' ⚠ ya se ha pasado' : ''));
    return l.join('\n');
  }
  const claseRend = (p) => (p == null ? '' : p >= 100 ? ' bien' : p < 90 ? ' mal' : '');
  // avance → <span class="av"> 31 % · ⚡107 % </span>   (compacto: sin texto «avance»)
  function chipAvance(a, { compacto = false } = {}) {
    if (!a || !a.tareas) return null;
    if (compacto && !a.hecho_h && !a.curso_real_h) return null;
    const pct = a.avance_pct ?? 0;
    return el('span', { class: `av${compacto ? ' compacto' : ''}`, title: tituloAvance(a) },
      el('span', { class: 'av-barra', 'aria-hidden': 'true' }, el('span', { style: `width:${pct}%` })),
      el('span', { class: 'av-pct' }, `${compacto ? '' : 'avance '}${n1(pct)} %`),
      a.rendimiento_pct != null ? el('span', { class: `av-rend${claseRend(a.rendimiento_pct)}` }, `${compacto ? '' : 'rend. '}${a.rendimiento_pct} %`) : null,
      a.curso_real_h > a.curso_h && a.curso_h ? el('span', { class: 'av-aviso', 'aria-label': 'tarea en curso pasada de horas' }, '⚠') : null);
  }

  /* ---------- Cambios en vivo de otros usuarios ---------- */
  // Cada pestaña se identifica en sus cambios, para no recargarse por lo que ella misma guarda
  const PESTANA = Math.random().toString(36).slice(2, 12);
  const fetchOriginal = window.fetch.bind(window);
  window.fetch = (url, opc = {}) => {
    const metodo = (opc.method || 'GET').toUpperCase();
    if (metodo !== 'GET' && metodo !== 'HEAD') opc = { ...opc, headers: { ...(opc.headers || {}), 'X-S360-Pestana': PESTANA } };
    return fetchOriginal(url, opc);
  };

  // ¿El usuario está escribiendo o con un diálogo abierto? Entonces se espera para no pisarle nada
  const ocupado = () => {
    const a = document.activeElement;
    if (document.querySelector('dialog[open]')) return true;
    if (!a) return false;
    if (a.tagName === 'TEXTAREA' || a.isContentEditable) return true;
    if (a.tagName === 'SELECT') return true;
    return a.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'submit'].includes(a.type);
  };

  // alCambiar(fn, { esperar }) → fn() cada vez que otro usuario guarda algo.
  // esperar(): devuelve true mientras no conviene recargar (p. ej. arrastrando)
  function alCambiar(fn, { esperar } = {}) {
    if (!window.EventSource) return;
    let pendiente = null, timer = null, enMarcha = false, quien = null;
    const intentar = async () => {
      timer = null;
      if (!pendiente) return;
      if (document.hidden || enMarcha || ocupado() || (esperar && esperar())) { timer = setTimeout(intentar, 1500); return; }
      const datos = pendiente; pendiente = null; enMarcha = true;
      try { await fn(datos); refrescarPendientes(); } catch (e) { console.warn('recarga en vivo', e); } finally { enMarcha = false; }
      if (pendiente && !timer) timer = setTimeout(intentar, 300);
    };
    const programar = (d) => { pendiente = d; if (!timer) timer = setTimeout(intentar, 300); };
    document.addEventListener('visibilitychange', () => { if (!document.hidden && pendiente && !timer) intentar(); });

    let visto = null;
    const es = new EventSource('/api/eventos');
    es.addEventListener('hola', (ev) => {
      // al reconectar (se cayó la conexión, el servidor se reinició…) se recarga por si nos perdimos algo
      const { v } = JSON.parse(ev.data);
      if (visto !== null && v !== visto) programar({ reconexion: true });
      visto = v;
    });
    es.addEventListener('cambio', (ev) => {
      const d = JSON.parse(ev.data);
      visto = d.v;
      if (d.pestana === PESTANA) return;
      quien = d.quien;
      programar(d);
    });
    window.addEventListener('pagehide', () => es.close());
    return { get ultimo() { return quien; } };
  }


  /* ---------- unidades de medida: siempre de la lista (⚙ Ajustes › Unidades de medida) ---------- */
  let unidadesP = null;
  const MAG = { cantidad: 'Cantidad', longitud: 'Longitud', superficie: 'Superficie', volumen: 'Volumen', masa: 'Peso', tiempo: 'Tiempo', otra: 'Otras' };
  function unidades(recargar) {
    if (recargar) unidadesP = null;
    return (unidadesP ||= api('GET', '/api/unidades').then((d) => d.unidades).catch(() => { unidadesP = null; return []; }));
  }
  const sinAc = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim().replace(/\.$/, '');
  function codigoUnidad(lista, t) {
    const k = sinAc(t);
    if (!k) return null;
    for (const u of lista) if ([u.codigo, u.nombre, ...String(u.sinonimos || '').split(',')].some((x) => sinAc(x) === k || sinAc(x) === k.replace(/s$/, ''))) return u.codigo;
    return null;
  }
  // <select> de unidades; .poner(texto) elige la que corresponde (p. ej. la del artículo del catálogo)
  function selUnidad(valor, attrs = {}) {
    const s = document.createElement('select');
    s.className = `sel-ud ${attrs.class || ''}`.trim();
    s.setAttribute('aria-label', attrs.label || 'Unidad');
    const opt = (v, txt, title) => { const o = document.createElement('option'); o.value = v; o.textContent = txt || v; if (title) o.title = title; return o; };
    s.append(opt(valor || 'ud')); s.value = valor || 'ud'; s.dataset.prev = s.value;
    s.addEventListener('change', (ev) => {
      if (s.value !== '__gestionar') { s.dataset.prev = s.value; return; }
      ev.stopImmediatePropagation(); s.value = s.dataset.prev; window.open('/unidades.html', '_blank');
    });
    const pintar = (lista) => {
      const actual = codigoUnidad(lista, s.value) || s.value || 'ud';
      const grupos = new Map();
      for (const u of lista.filter((x) => x.activa || x.codigo === actual)) {
        if (!grupos.has(u.magnitud)) grupos.set(u.magnitud, []);
        grupos.get(u.magnitud).push(u);
      }
      const hijos = [];
      for (const [m, us] of grupos) {
        const g = document.createElement('optgroup'); g.label = MAG[m] || m;
        for (const u of us) g.append(opt(u.codigo, u.codigo, u.nombre));
        hijos.push(g);
      }
      if (!lista.some((u) => u.codigo === actual)) hijos.unshift(opt(actual, `${actual} (no está en la lista)`));
      if (['compras', 'logistica', 'escandallo', 'usuarios'].some(tiene)) hijos.push(opt('__gestionar', '⚙ Unidades…'));
      s.replaceChildren(...hijos);
      s.value = actual; s.dataset.prev = actual;
    };
    unidades().then(pintar);
    s.poner = (t) => unidades().then((lista) => { const c = codigoUnidad(lista, t); if (c) { if (![...s.options].some((o) => o.value === c)) pintar(lista); s.value = c; s.dataset.prev = c; } });
    return s;
  }

  // paneles redimensionables en todas las pantallas (divisores.js, con la misma versión que este archivo)
  if (!window.s360Divisores) {
    const v = (document.currentScript?.src.match(/\?v=\d+/) || [''])[0];
    const sc = document.createElement('script'); sc.src = `/divisores.js${v}`; sc.defer = true;
    document.head.append(sc);
  }
  // 💬 @nombre en cualquier caja de texto (menciones.js, misma versión)
  if (!window.__menciones && !/\/(login|pin|restablecer|empleo|aceptar|oferta)\.html/.test(location.pathname)) {
    const v = (document.currentScript?.src.match(/\?v=\d+/) || [''])[0];
    const sm = document.createElement('script'); sm.src = `/menciones.js${v}`; sm.defer = true;
    document.head.append(sm);
  }

  // foto de un artículo del catálogo: miniatura que se amplía al pulsarla (null si no tiene)
  function fotoArt(catalogoId, fotoId, { clase = '' } = {}) {
    if (!catalogoId || !fotoId) return null;
    const src = `/api/catalogo/${catalogoId}/foto?f=${fotoId}`;
    const img = document.createElement('img');
    img.className = `foto-art ${clase}`.trim(); img.src = src; img.loading = 'lazy'; img.alt = ''; img.title = 'Ver la foto';
    img.addEventListener('error', () => img.remove());
    img.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const d = document.createElement('dialog'); d.className = 'dlg foto-grande';
      const g = document.createElement('img'); g.src = src; g.alt = '';
      d.append(g); d.addEventListener('click', () => d.close()); d.addEventListener('close', () => d.remove());
      document.body.append(d); d.showModal();
    });
    return img;
  }

  // quién vende un artículo: cada proveedor con su referencia, cómo lo llama y su último precio (el más barato, marcado)
  async function proveedoresDe(catalogoId) {
    const e = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const eur = (n) => (n == null ? '—' : `${Number(n).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 4 })} €`);
    let r; try { r = await api('GET', `/api/catalogo/${catalogoId}/proveedores`); } catch (x) { aviso(x.message); return; }
    const d = document.createElement('dialog'); d.className = 'dlg prov-art';
    const filas = r.proveedores.map((p) => `<tr class="${p.mejor ? 'prov-mejor' : ''}">
        <td><b>${e(p.proveedor)}</b>${p.mejor ? ' <span class="chip ok">más barato</span>' : ''}${p.alias.length ? `<div class="ayuda">Lo llama: ${p.alias.slice(0, 3).map(e).join(' · ')}</div>` : ''}</td>
        <td>${p.refs.map((x) => `<div><code>${e(x.ref)}</code> ${e(x.formato || '')}${x.activo ? '' : ' <span class="ayuda">(ya no está en su web)</span>'}${x.url ? ` <a href="${e(x.url)}" target="_blank" rel="noopener">↗</a>` : ''}</div>`).join('') || '<span class="ayuda">—</span>'}</td>
        <td class="num">${p.precio != null ? `${eur(p.precio)}${p.unidad ? `<div class="ayuda">/${e(p.unidad)}</div>` : ''}` : '—'}</td>
        <td>${p.fecha ? new Date(p.fecha).toLocaleDateString('es-ES') : ''}<div class="ayuda">${e(p.origen || '')}</div></td></tr>`).join('');
    d.innerHTML = `<h3>🏷 ${e(r.articulo.nombre)}</h3>
      ${r.proveedores.length ? `<div class="tabla-scroll"><table class="tabla"><thead><tr><th>Proveedor</th><th>Su referencia</th><th>Último precio</th><th>De</th></tr></thead><tbody>${filas}</tbody></table></div>
      <p class="ayuda">Último precio real de cada proveedor (ofertas, pedidos, facturas, albaranes y su tarifa, con nuestro descuento). Si ves el mismo artículo dos veces con nombres distintos, únelos en «Artículos repetidos».</p>`
        : '<p class="ayuda">Todavía no tenemos ningún precio ni referencia de proveedor para este artículo.</p>'}
      <div class="ctb-barra"><button type="button" class="ghost">Cerrar</button></div>`;
    d.querySelector('.ctb-barra button').addEventListener('click', () => d.close());
    d.addEventListener('close', () => d.remove());
    document.body.append(d); d.showModal();
  }

  /* ⏳ Trabajos de los agentes en segundo plano: una pastilla abajo a la derecha por cada uno, en cualquier pantalla.
     Se guardan en la sesión del navegador, así que siguen al cambiar de página. Al terminar avisa y lleva al resultado. */
  const FONDO = 's360.fondo';
  const fondoLeer = () => { try { return JSON.parse(sessionStorage.getItem(FONDO) || '[]'); } catch { return []; } };
  const fondoGuardar = (l) => { try { sessionStorage.setItem(FONDO, JSON.stringify(l)); } catch { /* sin almacenamiento */ } };
  let fondoReloj = null; let fondoAbrir = null;
  function fondoCaja() {
    let c = document.getElementById('s360-fondo');
    if (!c) { c = document.createElement('div'); c.id = 's360-fondo'; document.body.append(c); }
    return c;
  }
  async function fondoPintar() {
    clearTimeout(fondoReloj);
    const lista = fondoLeer(); const caja = fondoCaja(); let vivos = 0;
    for (const t of lista) {
      if (t.estado === 'trabajando' || !t.estado) {
        try {
          const j = await api('GET', `/api/p2/agentes/${t.id}`);
          const antes = t.estado; t.estado = j.estado; t.pasos = (j.pasos || []).length; t.error = j.error || null;
          if (antes !== j.estado && j.estado !== 'trabajando') aviso(j.estado === 'error' ? `${t.titulo}: no ha podido terminar` : `${t.titulo}: hecho`);
        } catch { /* se reintenta */ }
      }
      if (t.estado === 'trabajando' || !t.estado) vivos++;
    }
    fondoGuardar(lista);
    caja.replaceChildren(...lista.map((t) => {
      const b = document.createElement('div'); b.className = `s360-fondo-chip ${t.estado || 'trabajando'}`;
      const seg = Math.round((Date.now() - t.t0) / 1000);
      const txt = document.createElement('button'); txt.type = 'button'; txt.className = 's360-fondo-txt';
      txt.textContent = t.estado === 'hecho' ? `✔ ${t.titulo} · ver` : t.estado === 'error' ? `⚠ ${t.titulo}` : `⏳ ${t.titulo} · ${t.pasos || 0} pasos · ${seg > 90 ? `${Math.round(seg / 60)} min` : `${seg} s`}`;
      txt.title = t.estado === 'trabajando' || !t.estado ? 'Sigue trabajando: puedes usar el sistema. Pulsa para verlo.' : (t.error || 'Pulsa para ver el resultado');
      txt.onclick = () => {
        if (fondoAbrir && fondoAbrir(t)) return;
        fondoQuitar(t.id);
        location.href = t.url || '/presupuestos2.html';
      };
      const x = document.createElement('button'); x.type = 'button'; x.className = 's360-fondo-x'; x.textContent = '✕'; x.title = 'Quitar de aquí (el trabajo sigue)';
      x.onclick = () => fondoQuitar(t.id);
      b.append(txt, x); return b;
    }));
    if (vivos) fondoReloj = setTimeout(fondoPintar, 4000);
  }
  function fondoAnadir(t) { const l = fondoLeer().filter((x) => x.id !== t.id); l.push({ t0: Date.now(), estado: 'trabajando', ...t }); fondoGuardar(l.slice(-6)); fondoPintar(); }
  function fondoQuitar(id) { fondoGuardar(fondoLeer().filter((x) => x.id !== id)); fondoPintar(); }
  const fondo = { anadir: fondoAnadir, quitar: fondoQuitar, alAbrir: (f) => { fondoAbrir = f; } };
  if (fondoLeer().length) (document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', fondoPintar) : setTimeout(fondoPintar, 800));

  // 🔎 desplegables con buscador (select con data-buscar)
  if (!document.querySelector('script[src^="/sel-buscar.js"]')) { const sb = document.createElement('script'); sb.src = `/sel-buscar.js${(document.querySelector('script[src*="comun.js?"]')?.src.match(/\?v=\d+/) || [''])[0]}`; document.head.append(sb); }
  window.s360 = { dialogoTema, fondo, fotoArt, proveedoresDe, iniciar, tiene, api, aviso, preguntar, preguntarTramosSobrantes, alCambiar, chipAvance, tituloAvance, claseRend,
    subirArchivo, adjuntos, refrescarPendientes, usuario: () => usuario, unidades, selUnidad, codigoUnidad, deshacer, reportar, apps };
})();
