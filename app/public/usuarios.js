/* s360_planificacion · pantalla Usuarios: altas, roles, enlaces de acceso */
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

  const estado = { datos: null };
  const fechaHora = (iso) => (iso ? new Date(iso).toLocaleString('es-ES', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');
  const hace = (iso) => {
    if (!iso) return 'nunca';
    const min = Math.round((Date.now() - new Date(iso)) / 60000);
    if (min < 2) return 'ahora';
    if (min < 60) return `hace ${min} min`;
    if (min < 60 * 24) return `hace ${Math.round(min / 60)} h`;
    return fechaHora(iso);
  };

  async function guardar(metodo, url, cuerpo, ok) {
    try {
      const r = await api(metodo, url, cuerpo);
      if (ok) toast(ok);
      return r;
    } catch (e) {
      toast(e.message, true);
      await cargar();
      return null;
    }
  }

  /* ---------- enlace de activación / recuperación ---------- */
  function mostrarEnlace(u, enl) {
    const activar = u.sin_activar || enl.tipo === 'activar';
    const dlg = $('#dlg-enlace');
    $('#dlg-enlace-tit').textContent = activar ? 'Enlace de activación' : 'Enlace para cambiar la contraseña';
    $('#enl-texto').textContent = enl.enviado
      ? `Se ha enviado por correo a ${u.email}. También puedes pasárselo tú:`
      : `Pásale este enlace a ${u.nombre} (${u.email}) por correo o mensaje. Con él elige su contraseña y entra.`;
    $('#enl-url').value = enl.url;
    const dias = enl.caduca_h >= 48 ? `${enl.caduca_h / 24} días` : `${enl.caduca_h} horas`;
    $('#enl-ayuda').textContent = `Sirve una sola vez y caduca en ${dias}. Si generas otro, este deja de valer.`;
    const asunto = activar ? 'Tu cuenta en el planificador s360' : 'Cambiar tu contraseña del planificador s360';
    const cuerpo = `Hola ${u.nombre}:\n\n${activar ? 'Te he dado de alta en el planificador s360.' : 'Aquí tienes el enlace para elegir una contraseña nueva.'} Ábrelo para elegir tu contraseña:\n\n${enl.url}\n\nSirve una sola vez y caduca en ${dias}.\n`;
    $('#enl-mail').href = `mailto:${encodeURIComponent(u.email)}?subject=${encodeURIComponent(asunto)}&body=${encodeURIComponent(cuerpo)}`;
    $('#enl-mail').textContent = 'Abrir en mi correo';
    $('#enl-mail').removeAttribute('target');
    if (!dlg.open) dlg.showModal();
    $('#enl-url').select();
  }

  async function generarEnlace(u) {
    const enl = await guardar('POST', `/api/usuarios/${u.id}/enlace`);
    if (!enl) return;
    mostrarEnlace(u, enl);
    await cargar();
  }

  /* ---------- usuarios ---------- */
  function opcionesRol(sel) {
    return estado.datos.roles.map((r) => el('option', { value: r.clave, selected: r.clave === sel }, r.nombre));
  }
  function opcionesPersona(sel) {
    return [el('option', { value: '' }, '— ninguno —'),
      ...estado.datos.personas.map((p) => el('option', { value: p.id, selected: p.id === sel }, p.nombre))];
  }

  function textoEstado(u) {
    if (!u.activo) return el('span', { class: 'est est-off' }, 'Desactivado');
    if (u.sin_activar) {
      const e = u.enlace;
      return el('span', { class: 'est est-pend' }, e && !e.caducado ? 'Sin activar · enlace vigente' : 'Sin activar · enlace caducado');
    }
    return el('span', { class: 'est est-ok', title: u.ultimo_acceso ? `Última entrada: ${fechaHora(u.ultimo_acceso)}` : '' },
      `Activo · ${hace(u.ultimo_acceso)}`);
  }

  /* ---------- varios roles + permisos a mano ---------- */
  const nombreRol = (k) => estado.datos.roles.find((r) => r.clave === k)?.nombre || k;
  const permisosDeRoles = (ks) => new Set(estado.datos.roles.filter((r) => ks.includes(r.clave)).flatMap((r) => r.permisos || []));
  // desplegable con casillas; el primero marcado es el principal (lo que ve al entrar); se guarda al cerrarlo
  function rolesUsuario(u) {
    const actuales = [u.rol, ...(u.roles_extra || [])].filter(Boolean);
    const resumen = el('summary', { 'aria-label': `Roles de ${u.nombre}` }, actuales.map(nombreRol).join(' + ') || '—');
    const casillas = estado.datos.roles.map((r) => el('label', { class: 'pin-rol-op' },
      el('input', { type: 'checkbox', value: r.clave, checked: actuales.includes(r.clave) }), ` ${r.nombre}`));
    const elegidos = () => casillas.map((l) => l.firstChild).filter((c) => c.checked).map((c) => c.value);
    const ordenar = (ks) => [...actuales.filter((k) => ks.includes(k)), ...ks.filter((k) => !actuales.includes(k))];
    const det = el('details', { class: 'pin-rol' }, resumen, el('div', { class: 'pin-rol-menu' },
      el('small', { class: 'ayuda' }, 'Puede tener varios: suma lo de todos. El primero es el principal.'), ...casillas));
    det.addEventListener('change', () => { resumen.textContent = ordenar(elegidos()).map(nombreRol).join(' + ') || 'elige al menos uno'; });
    det.addEventListener('toggle', async () => {
      if (det.open) return;
      const ks = ordenar(elegidos());
      if (!ks.length) { toast('Elige al menos un rol', true); det.open = true; return; }
      if (ks.length === actuales.length && ks.every((k, i) => k === actuales[i])) return;
      if (await guardar('PUT', `/api/usuarios/${u.id}/roles`, { roles: ks }, `Roles de ${u.nombre}: ${ks.map(nombreRol).join(' + ')}`)) cargar();
    });
    return det;
  }
  function botonPermisos(u) {
    const n = (u.permisos_mas || []).length + (u.permisos_menos || []).length;
    return el('button', { type: 'button', class: `ghost mini us-perm${n ? ' tiene' : ''}`, title: 'Dar o quitar permisos sueltos a esta persona, encima de sus roles', onclick: () => abrirPermisos(u) },
      n ? `✎ ${n} a mano` : '＋ Permisos');
  }
  function abrirPermisos(u) {
    const roles = [u.rol, ...(u.roles_extra || [])].filter(Boolean);
    const deRol = permisosDeRoles(roles);
    const mas = new Set(u.permisos_mas || []); const menos = new Set(u.permisos_menos || []);
    const filas = Object.entries(estado.datos.permisos).map(([k, txt]) => {
      const cb = el('input', { type: 'checkbox', value: k, checked: (deRol.has(k) && !menos.has(k)) || mas.has(k) });
      const marca = el('small', { class: 'us-perm-marca' });
      const pintar = () => {
        const cambiado = cb.checked !== deRol.has(k);
        marca.textContent = cambiado ? (cb.checked ? 'a mano: dado' : 'a mano: quitado') : deRol.has(k) ? 'por su rol' : '';
        marca.className = `us-perm-marca${cambiado ? ' mano' : ''}`;
      };
      cb.addEventListener('change', pintar); pintar();
      return el('label', { class: 'us-perm-fila' }, cb, el('span', {}, txt), marca);
    });
    const dlg = el('dialog', { class: 'us-perm-dlg' },
      el('h3', {}, `Permisos de ${u.nombre}`),
      el('p', { class: 'ayuda' }, `Sus roles (${roles.map(nombreRol).join(' + ')}) le dan lo marcado «por su rol». Marca o desmarca para ajustar solo a esta persona; lo que cambies queda como «a mano».`),
      el('div', { class: 'us-perm-lista' }, filas),
      el('div', { class: 'us-perm-pie' },
        el('button', { type: 'button', class: 'ghost', onclick: () => { filas.forEach((f) => { const c = f.firstChild; c.checked = deRol.has(c.value); c.dispatchEvent(new Event('change')); }); } }, 'Volver a lo de sus roles'),
        el('span', { style: 'flex:1' }),
        el('button', { type: 'button', class: 'ghost', onclick: () => dlg.close() }, 'Cancelar'),
        el('button', { type: 'button', class: 'primario', onclick: async () => {
          const cbs = filas.map((f) => f.firstChild);
          const m = cbs.filter((c) => c.checked && !deRol.has(c.value)).map((c) => c.value);
          const q = cbs.filter((c) => !c.checked && deRol.has(c.value)).map((c) => c.value);
          if (await guardar('PUT', `/api/usuarios/${u.id}/permisos`, { mas: m, menos: q }, `Permisos de ${u.nombre} guardados: los tiene al recargar la página`)) { dlg.close(); cargar(); }
        } }, 'Guardar')));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();
  }

  function filaUsuario(u) {
    const yo = u.id === estado.datos.yo;
    const campo = (k, attrs) => el('input', {
      ...attrs, value: u[k],
      onchange: async (ev) => { if (await guardar('PATCH', `/api/usuarios/${u.id}`, { [k]: ev.target.value }, 'Guardado')) cargar(); },
    });
    const sesiones = u.sesiones && !yo
      ? el('button', {
        type: 'button', class: 'ghost', title: 'Cierra la sesión en todos sus navegadores',
        onclick: async () => { if (await guardar('POST', `/api/usuarios/${u.id}/cerrar-sesiones`, null, 'Sesiones cerradas')) cargar(); },
      }, `Cerrar sesiones (${u.sesiones})`) : null;
    return el('tr', { class: u.activo ? '' : 'inactiva' },
      el('td', {}, campo('nombre', { maxlength: 80, 'aria-label': 'Nombre' }), yo ? el('span', { class: 'tu' }, 'tú') : null),
      el('td', {}, campo('email', { type: 'email', maxlength: 120, 'aria-label': 'Email' })),
      el('td', {}, el('div', { class: 'us-roles' }, rolesUsuario(u), botonPermisos(u))),
      el('td', {}, el('select', {
        'aria-label': 'Es el operario',
        onchange: (ev) => guardar('PATCH', `/api/usuarios/${u.id}`, { recurso_id: ev.target.value || null }, 'Guardado'),
      }, opcionesPersona(u.recurso_id))),
      el('td', {}, textoEstado(u)),
      el('td', { class: 'acc' },
        u.activo ? el('button', {
          type: 'button', class: 'ghost',
          title: u.sin_activar ? 'Genera un enlace nuevo para que active su cuenta' : 'Genera un enlace para que elija una contraseña nueva. Hasta que lo abra y la elija, vale la de antes.',
          onclick: () => generarEnlace(u),
        }, u.sin_activar ? 'Enlace de activación' : 'Enlace para cambiar contraseña…') : null,
        u.bloqueado_min ? el('button', { type: 'button', class: 'primario', title: 'Ha fallado demasiadas veces al entrar. Quita el bloqueo para que pueda volver a probar ya.', onclick: async () => { if (await guardar('POST', `/api/usuarios/${u.id}/desbloquear`, {}, `${u.nombre} ya puede volver a probar`)) cargar(); } }, `🔓 Desbloquear (${u.bloqueado_min} min)`) : null,
        sesiones,
        yo ? null : el('button', {
          type: 'button', class: 'ghost',
          onclick: async () => { if (await guardar('PATCH', `/api/usuarios/${u.id}`, { activo: !u.activo }, u.activo ? 'Desactivado' : 'Reactivado')) cargar(); },
        }, u.activo ? 'Desactivar' : 'Reactivar'),
        yo ? null : el('button', {
          type: 'button', class: 'ghost borrar', 'aria-label': `Borrar a ${u.nombre}`,
          title: 'Si ya ha trabajado en el sistema no se borra: se desactiva y se conserva su historial',
          onclick: async () => {
            if (!confirm(`¿Borrar a ${u.nombre}? Si ya ha trabajado en el sistema solo se desactivará.`)) return;
            const r = await guardar('DELETE', `/api/usuarios/${u.id}`);
            if (r) { toast(r.borrado ? 'Usuario borrado' : 'Tenía historial: se ha desactivado'); cargar(); }
          },
        }, '✕')));
  }

  function pintarPeticiones() {
    const pend = estado.datos.usuarios.filter((u) => u.activo && u.enlace?.pedido && !u.enlace.enviado && !u.enlace.caducado);
    $('#peticiones').replaceChildren(...pend.map((u) => el('div', { class: 'peticion', role: 'status' },
      el('span', {}, el('strong', {}, u.nombre), ` pidió cambiar su contraseña (${hace(u.enlace.creado)}). Genera el enlace y pásaselo.`),
      el('button', { type: 'button', class: 'primario', onclick: () => generarEnlace(u) }, 'Generar enlace'))));
  }

  function pintarUsuarios() {
    const verInactivos = $('#ver-inactivos').checked;
    const lista = estado.datos.usuarios.filter((u) => u.activo || verInactivos);
    $('#lista-usuarios').replaceChildren(...lista.map(filaUsuario));
    pintarPeticiones();
  }

  /* ---------- roles ---------- */
  // Nombre corto y grupo de cada permiso (la descripción larga viene del servidor)
  const PERM = {
    planificar: ['Planificar', 'Planificación y obra'], autorizar_horas_extra: ['Autorizar horas extra', 'Planificación y obra'], mi_dia: ['Mi día (solo su día)', 'Planificación y obra'],
    proyectos: ['Proyectos', 'Proyectos'], escandallo: ['Escandallo', 'Proyectos'],
    recursos: ['Recursos', 'Personas'], vacaciones_ops: ['Vacaciones: 1.er visto bueno', 'Personas'], vacaciones_rrhh: ['Vacaciones: aprobación final', 'Personas'],
    logistica: ['Logística', 'Compras y almacén'], compras: ['Compras', 'Compras y almacén'], aprobar_compras: ['Aprobar compras', 'Compras y almacén'],
    pedir_compras_locales: ['Pedir compras locales', 'Compras y almacén'], autorizar_compras_locales: ['Autorizar compras locales', 'Compras y almacén'],
    informes: ['Ver informes', 'Informes y costes'], costes: ['Costes y márgenes', 'Informes y costes'],
    usuarios: ['Usuarios y roles', 'Administración'],
  };
  const GRUPOS = ['Planificación y obra', 'Proyectos', 'Personas', 'Compras y almacén', 'Informes y costes', 'Administración', 'Otros'];
  const corto = (k) => PERM[k]?.[0] || k.replace(/_/g, ' ');
  const grupoDe = (k) => PERM[k]?.[1] || 'Otros';
  let rolSel = null; let vistaRoles = 'ficha';

  function pintarRoles() {
    const { roles, permisos } = estado.datos;
    const claves = Object.keys(permisos);
    if (!roles.some((r) => r.clave === rolSel)) rolSel = (roles.find((r) => !r.sistema) || roles[0])?.clave;
    const caja = $('#roles-ui');
    const cambiar = (v) => { vistaRoles = v; pintarRoles(); };
    const conmutador = el('div', { class: 'roles-vista', role: 'group', 'aria-label': 'Vista' },
      el('button', { type: 'button', class: vistaRoles === 'ficha' ? 'on' : '', onclick: () => cambiar('ficha') }, 'Por rol'),
      el('button', { type: 'button', class: vistaRoles === 'tabla' ? 'on' : '', onclick: () => cambiar('tabla') }, 'Comparar todos'));
    const patch = async (r, cuerpo, ok) => { if (await guardar('PATCH', `/api/roles/${r.clave}`, cuerpo, ok)) cargar(); };
    const alternar = (r, k, si) => patch(r, { permisos: si ? [...r.permisos, k] : r.permisos.filter((p) => p !== k) }, `${r.nombre}: ${si ? '＋' : '−'} ${corto(k)}`);

    if (vistaRoles === 'tabla') {
      const grupos = GRUPOS.map((g) => [g, claves.filter((k) => grupoDe(k) === g)]).filter(([, ks]) => ks.length);
      caja.replaceChildren(conmutador, el('div', { class: 'tabla-scroll roles-tabla-caja' },
        el('table', { class: 'roles-tabla' },
          el('thead', {},
            el('tr', {}, el('th', { class: 'rt-rol', rowspan: 2 }, 'Rol'), grupos.map(([g, ks]) => el('th', { class: 'rt-grupo', colspan: ks.length }, g))),
            el('tr', {}, grupos.flatMap(([, ks]) => ks.map((k) => el('th', { class: 'rt-perm', title: permisos[k] }, el('span', {}, corto(k))))))),
          el('tbody', {}, roles.map((r) => el('tr', { class: r.clave === rolSel ? 'sel' : '' },
            el('th', { class: 'rt-rol', scope: 'row' }, el('button', { type: 'button', class: 'rt-nom', onclick: () => { rolSel = r.clave; cambiar('ficha'); }, title: 'Abrir este rol' }, r.nombre),
              el('small', {}, `${r.usuarios} usuario${r.usuarios === 1 ? '' : 's'}`)),
            grupos.flatMap(([, ks]) => ks.map((k) => el('td', { class: 'rt-c' }, el('input', {
              type: 'checkbox', checked: r.sistema || r.permisos.includes(k), disabled: r.sistema, title: `${r.nombre} · ${corto(k)}: ${permisos[k]}`,
              'aria-label': `${r.nombre}: ${corto(k)}`, onchange: (ev) => alternar(r, k, ev.target.checked) }))))))))));
      return;
    }

    const r = roles.find((x) => x.clave === rolSel);
    const lista = el('ul', { class: 'roles-lista', role: 'listbox', 'aria-label': 'Roles' }, roles.map((x) => {
      const n = x.sistema ? claves.length : x.permisos.filter((k) => claves.includes(k)).length;
      return el('li', {}, el('button', { type: 'button', role: 'option', 'aria-selected': String(x.clave === rolSel), class: `rol-item${x.clave === rolSel ? ' sel' : ''}`, onclick: () => { rolSel = x.clave; pintarRoles(); } },
        el('b', {}, x.nombre), el('small', {}, x.descripcion || (x.sistema ? 'Lo puede todo' : 'Sin descripción')),
        el('span', { class: 'rol-meta' }, `${x.usuarios} usuario${x.usuarios === 1 ? '' : 's'} · ${x.sistema ? 'todo' : `${n} permiso${n === 1 ? '' : 's'}`}`)));
    }));
    if (!r) { caja.replaceChildren(conmutador, lista); return; }
    const fijo = r.sistema;
    const grupos = GRUPOS.map((g) => [g, claves.filter((k) => grupoDe(k) === g)]).filter(([, ks]) => ks.length);
    const ficha = el('div', { class: 'rol-ficha' },
      el('div', { class: 'rol-cab' },
        el('label', { class: 'rol-campo' }, el('span', {}, 'Nombre'), el('input', { value: r.nombre, maxlength: 40, disabled: fijo, onchange: (ev) => patch(r, { nombre: ev.target.value }, 'Guardado') })),
        el('label', { class: 'rol-campo rol-desc' }, el('span', {}, 'Descripción (para qué es este rol)'),
          el('textarea', { rows: 2, maxlength: 200, disabled: fijo, onchange: (ev) => patch(r, { descripcion: ev.target.value }, 'Guardado') }, r.descripcion || '')),
        el('div', { class: 'rol-acc' },
          el('span', { class: 'suave' }, `${r.usuarios} usuario${r.usuarios === 1 ? '' : 's'} con este rol`),
          fijo || r.usuarios ? null : el('button', { type: 'button', class: 'ghost borrar', onclick: async () => {
            if (confirm(`¿Borrar el rol «${r.nombre}»?`) && await guardar('DELETE', `/api/roles/${r.clave}`, null, 'Rol borrado')) { rolSel = null; cargar(); }
          } }, 'Borrar rol'))),
      fijo ? el('p', { class: 'ayuda' }, 'El Administrador lo puede todo y no se modifica.') : null,
      el('div', { class: 'rol-grupos' }, grupos.map(([g, ks]) => el('fieldset', { class: 'rol-grupo' }, el('legend', {}, g),
        ks.map((k) => el('label', { class: `rol-perm${fijo || r.permisos.includes(k) ? ' on' : ''}` },
          el('input', { type: 'checkbox', checked: fijo || r.permisos.includes(k), disabled: fijo, onchange: (ev) => alternar(r, k, ev.target.checked) }),
          el('span', {}, el('b', {}, corto(k)), el('small', {}, permisos[k]))))))));
    caja.replaceChildren(conmutador, el('div', { class: 'roles-dos' }, lista, ficha));
  }

  /* ---------- carga y arranque ---------- */
  /* ---------- operarios con PIN y dispositivos ---------- */
  const FACILES = new Set(['0000', '1111', '2222', '3333', '4444', '5555', '6666', '7777', '8888', '9999', '1234', '4321', '0123', '9876']);
  function pinAlAzar() {
    for (;;) {
      const n = crypto.getRandomValues(new Uint16Array(1))[0] % 10000;
      const p = String(n).padStart(4, '0');
      if (!FACILES.has(p)) return p;
    }
  }

  let rolesPin = [];
  let lineasPin = [];
  // 👷 encargado: las áreas cuyo trabajo reparte en el móvil (sin marcar: la de su ficha)
  function selectorAreas(o) {
    // solo las áreas que se ofrecen (sin obras: van con el responsable del proyecto)
    const act = ((o.areas || []).length ? o.areas : o.linea_id ? [o.linea_id] : []).filter((id) => lineasPin.some((l) => l.id === id));
    const nombre = (id) => lineasPin.find((l) => l.id === id)?.nombre || '?';
    // con todas marcadas, el resumen dice «Todas las áreas» en vez de la lista entera
    const texto = (ids) => (ids.length && ids.length === lineasPin.length ? 'Todas las áreas' : ids.map(nombre).join(', ') || 'elige su área');
    const resumen = el('summary', { 'aria-label': `Áreas de ${o.nombre}`, title: act.map(nombre).join(', ') }, `👷 ${texto(act)}`);
    const casillas = lineasPin.map((l) => el('label', { class: 'pin-rol-op' }, el('input', { type: 'checkbox', value: l.id, checked: act.includes(l.id) }), ` ${l.nombre}`));
    const elegidas = () => casillas.map((x) => x.firstChild).filter((c) => c.checked).map((c) => Number(c.value));
    // ✓ Todas las áreas: marca o desmarca todas de una vez
    const todas = el('input', { type: 'checkbox', checked: lineasPin.length > 0 && act.length === lineasPin.length });
    const ponerTodas = () => { const n = elegidas().length; todas.checked = n === lineasPin.length; todas.indeterminate = n > 0 && n < lineasPin.length; };
    todas.addEventListener('change', () => { for (const x of casillas) x.firstChild.checked = todas.checked; todas.indeterminate = false; });
    const det = el('details', { class: 'pin-rol' }, resumen, el('div', { class: 'pin-rol-menu' }, el('small', { class: 'ayuda' }, 'Áreas de taller que reparte en el móvil. Las obras no se marcan aquí: tiene las de los proyectos de los que es responsable.'),
      el('label', { class: 'pin-rol-op pin-rol-todas' }, todas, el('b', {}, ' Todas las áreas')), ...casillas));
    ponerTodas();
    det.addEventListener('change', () => { ponerTodas(); resumen.textContent = `👷 ${texto(elegidas())}`; });
    det.addEventListener('toggle', async () => {
      if (det.open) return;
      const ks = elegidas();
      if (ks.length === act.length && ks.every((k) => act.includes(k))) return;
      if (await guardar('PUT', `/api/usuarios/${o.usuario_id}/areas`, { areas: ks }, `Áreas de ${o.nombre} guardadas`)) cargarPin();
    });
    return det;
  }
  // varios roles a la vez: desplegable con casillas; se guarda al cerrarlo si ha cambiado
  function selectorRoles(o) {
    const actuales = [o.rol, ...(o.roles_extra || [])].filter(Boolean);
    const nombre = (k) => rolesPin.find((r) => r.clave === k)?.nombre || k;
    const resumen = el('summary', { 'aria-label': `Roles de ${o.nombre}`, title: actuales.map(nombre).join(' + ') }, actuales.map(nombre).join(' + ') || '—');
    const casillas = rolesPin.map((r) => el('label', { class: 'pin-rol-op' },
      el('input', { type: 'checkbox', value: r.clave, checked: actuales.includes(r.clave) }), ` ${r.nombre}`));
    const elegidos = () => casillas.map((l) => l.firstChild).filter((c) => c.checked).map((c) => c.value);
    const det = el('details', { class: 'pin-rol' }, resumen, el('div', { class: 'pin-rol-menu' }, ...casillas));
    // el primero marcado de los que ya tenía sigue siendo el principal
    const ordenar = (ks) => [...actuales.filter((k) => ks.includes(k)), ...ks.filter((k) => !actuales.includes(k))];
    det.addEventListener('change', () => { resumen.textContent = elegidos().map(nombre).join(' + ') || 'elige al menos uno'; });
    det.addEventListener('toggle', async () => {
      if (det.open) return;
      const ks = ordenar(elegidos());
      if (!ks.length) { toast('Elige al menos un rol', true); det.open = true; return; }
      if (ks.length === actuales.length && ks.every((k) => actuales.includes(k))) return;
      if (await guardar('PUT', `/api/pin/${o.recurso_id}/rol`, { roles: ks }, `Roles de ${o.nombre} cambiados: entra con su PIN y ya los tiene`)) cargarPin();
    });
    return det;
  }
  // el menú se pinta flotando sobre la página (fixed) para que no lo corte el marco de la tabla; si no cabe abajo, se abre hacia arriba
  function colocarMenu(d) {
    const m = d.querySelector('.pin-rol-menu');
    if (!m) return;
    if (!d.open) { m.classList.remove('flotante'); m.style.cssText = ''; return; }
    const r = d.querySelector('summary').getBoundingClientRect();
    m.classList.add('flotante');
    m.style.left = `${Math.max(8, Math.min(r.left, innerWidth - m.offsetWidth - 8))}px`;
    const abajo = innerHeight - r.bottom - 8;
    const alto = m.offsetHeight;
    if (alto > abajo && r.top > abajo) { m.style.top = ''; m.style.bottom = `${innerHeight - r.top + 4}px`; m.style.maxHeight = `${r.top - 12}px`; }
    else { m.style.bottom = ''; m.style.top = `${r.bottom + 4}px`; m.style.maxHeight = `${abajo - 4}px`; }
  }
  document.addEventListener('toggle', (ev) => { if (ev.target.matches?.('details.pin-rol')) colocarMenu(ev.target); }, true);
  const recolocar = () => document.querySelectorAll('details.pin-rol[open]').forEach(colocarMenu);
  addEventListener('scroll', recolocar, true);
  addEventListener('resize', recolocar);
  // cerrar el desplegable de roles al pulsar fuera (y así se guarda)
  document.addEventListener('click', (ev) => {
    document.querySelectorAll('details.pin-rol[open]').forEach((d) => { if (!d.contains(ev.target)) d.open = false; });
  });
  function filaPin(o) {
    const conPin = o.tiene_pin && o.activo !== false;
    const input = el('input', { inputmode: 'numeric', maxlength: 4, placeholder: '4 cifras', autocomplete: 'off', 'aria-label': `PIN de ${o.nombre}`, class: 'pin-input' });
    const editor = el('span', { class: 'pin-editor', hidden: true },
      input,
      el('button', { type: 'button', class: 'ghost mini', title: 'Otro al azar', 'aria-label': 'Otro PIN al azar', onclick: () => { input.value = pinAlAzar(); } }, '🎲'),
      el('button', { type: 'button', class: 'primario mini', onclick: async () => {
        if (await guardar('PUT', `/api/pin/${o.recurso_id}`, { pin: input.value.trim() }, `PIN de ${o.nombre} guardado: díselo ahora (no se vuelve a mostrar)`)) cargarPin();
      } }, 'Guardar'));
    const abrirEditor = () => { editor.hidden = false; input.value = pinAlAzar(); input.focus(); input.select(); };
    const movil = !conPin ? '—'
      : o.tiene_movil ? `autorizado${o.movil_uso ? ` · usado ${hace(o.movil_uso)}` : ''}`
        : o.alta_pendiente ? 'enlace enviado, sin abrir' : 'no';
    const rolSel = conPin ? el('div', { class: 'pin-roles' }, selectorRoles(o), o.encargado ? selectorAreas(o) : null) : el('span', { class: 'suave' }, '—');
    return el('tr', {},
      el('td', {}, o.nombre),
      el('td', {}, rolSel),
      el('td', {}, conPin ? el('span', { class: 'est-ok' }, '✓ tiene PIN') : el('span', { class: 'suave' }, 'sin acceso'), ' ', editor),
      el('td', { class: 'suave' }, movil),
      el('td', { class: 'acciones' },
        el('button', { type: 'button', class: 'ghost mini', onclick: abrirEditor }, conPin ? 'Cambiar PIN' : 'Poner PIN'),
        conPin ? el('button', { type: 'button', class: 'ghost mini', onclick: () => enlaceMovil(o) }, 'Enlace para su móvil') : null,
        conPin ? el('button', { type: 'button', class: 'ghost mini borrar', onclick: async () => {
          if (!confirm(`¿Quitar el acceso con PIN a ${o.nombre}? Su móvil deja de valer. Lo ya apuntado se conserva.`)) return;
          if (await guardar('DELETE', `/api/pin/${o.recurso_id}`, null, 'Acceso quitado')) cargarPin();
        } }, 'Quitar') : null));
  }

  async function enlaceMovil(o) {
    const r = await guardar('POST', `/api/pin/${o.recurso_id}/enlace-movil`);
    if (!r) return;
    const dlg = $('#dlg-enlace');
    $('#dlg-enlace-tit').textContent = `Enlace para el móvil de ${o.nombre}`;
    $('#enl-texto').textContent = 'Que lo abra en SU móvil: queda autorizado para entrar con su PIN. En Android le saldrá «Instalar la app»; en iPhone, el propio enlace le explica cómo añadirla a la pantalla de inicio.';
    $('#enl-url').value = r.url;
    $('#enl-ayuda').textContent = `Sirve una sola vez y caduca en ${r.caduca_h / 24} días. Si generas otro, este deja de valer.`;
    const texto = `Hola ${o.nombre.split(' ')[0]}: abre este enlace en tu móvil para apuntar tu día en el planificador (luego entras con tu PIN):\n${r.url}`;
    $('#enl-mail').href = `https://wa.me/?text=${encodeURIComponent(texto)}`;
    $('#enl-mail').textContent = 'Enviar por WhatsApp';
    $('#enl-mail').target = '_blank';
    $('#enl-mail').rel = 'noopener';
    if (!dlg.open) dlg.showModal();
    $('#enl-url').select();
    cargarPin();
  }

  /* ---------- 👥 cuentas repetidas de una misma persona ---------- */
  async function pintarDuplicados() {
    const tabla = $('#lista-usuarios').closest('table') || $('#lista-usuarios');
    let caja = $('#usr-dupl');
    if (!caja) { caja = el('section', { id: 'usr-dupl', class: 'usr-dupl' }); tabla.before(caja); }
    const grupos = await api('GET', '/api/usuarios/duplicados');
    caja.hidden = !grupos.length;
    if (!grupos.length) return caja.replaceChildren();
    const desc = (c) => [c.email ? `email (${c.cuenta})` : 'sin email', c.pin ? 'PIN' : null, c.recurso ? `operario ${c.recurso}` : null, c.rol].filter(Boolean).join(' · ');
    caja.replaceChildren(
      el('h3', {}, `👥 Cuentas repetidas · ${grupos.length}`),
      el('p', { class: 'ayuda' }, 'La misma persona con dos cuentas (normalmente una con email y otra que se creó al ponerle el PIN). Fusiónalas: todo pasa a la que se queda y la otra se desactiva.'),
      ...grupos.map((g) => {
        const queda = g.cuentas.find((c) => c.id === g.queda);
        return el('div', { class: 'usr-dupl-g' },
          el('div', {}, el('b', {}, queda.nombre), ...g.cuentas.map((c) => el('div', { class: 'ayuda' }, `${c.id === g.queda ? '✓ se queda' : '→ se une'}: ${c.nombre} · ${desc(c)}`))),
          ...g.cuentas.filter((c) => c.id !== g.queda).map((c) => el('button', { type: 'button', class: 'ghost', onclick: () => previaFusion(c.id, g.queda) }, `Fusionar ${c.nombre}…`)));
      }));
  }
  async function previaFusion(desde, en) {
    let p; try { p = await api('GET', `/api/usuarios/${desde}/fusionar?en=${en}`); } catch (e) { window.s360.aviso(e.message, true); return; }
    const dlg = el('dialog', { class: 'dlg-fusion', 'aria-labelledby': 'fu-tit' });
    const ok = el('input', { type: 'checkbox' });
    const btn = el('button', { type: 'button', class: 'primario peligro', disabled: true }, 'Fusionar');
    ok.onchange = () => { btn.disabled = !ok.checked; };
    btn.onclick = async () => {
      btn.disabled = true;
      try { await api('POST', `/api/usuarios/${desde}/fusionar`, { en, confirmar: true }); dlg.close(); window.s360.aviso('Cuentas fusionadas'); cargar(); } catch (e) { btn.disabled = false; window.s360.aviso(e.message, true); }
    };
    const linea = (c) => `${c.nombre} · ${c.email ? `email ${c.cuenta}` : 'sin email'}${c.pin ? ' · PIN' : ''}${c.recurso ? ` · operario ${c.recurso}` : ''} · rol ${[c.rol, ...c.roles_extra].join(', ')}`;
    dlg.append(...[
      el('h2', { id: 'fu-tit' }, '👥 Fusionar cuentas'),
      el('p', {}, el('b', {}, 'Se queda: '), linea(p.en)),
      el('p', {}, el('b', {}, 'Se une y se desactiva: '), linea(p.desde)),
      el('p', {}, p.total ? `Pasan a la que se queda ${p.total} registros:` : 'La cuenta que se une no tiene nada guardado.'),
      p.movimientos.length ? el('ul', { class: 'ayuda' }, p.movimientos.slice(0, 12).map((m) => el('li', {}, `${m.tabla} (${m.columna}): ${m.n}`)), p.movimientos.length > 12 ? el('li', {}, `… y ${p.movimientos.length - 12} tablas más`) : null) : null,
      p.desde.pin ? el('p', {}, 'El PIN también pasa: en el móvil se seguirá entrando con el mismo PIN.') : null,
      p.avisos.map((a) => el('p', { class: 'aviso-txt' }, `⚠ ${a}`)),
      el('label', { class: 'check' }, ok, ' Entiendo que no se puede deshacer'),
      el('div', { class: 'acciones' }, el('button', { type: 'button', class: 'ghost', onclick: () => dlg.close() }, 'Cancelar'), btn)].flat().filter(Boolean));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg); dlg.showModal();
  }

  async function cargarPin() {
    const d = await api('GET', '/api/pin');
    rolesPin = d.roles || [];
    lineasPin = d.lineas || [];
    $('#lista-pin').replaceChildren(...(d.operarios.length ? d.operarios.map(filaPin)
      : [el('tr', {}, el('td', { colspan: 5, class: 'ayuda' }, 'No hay operarios activos en Recursos.'))]));
    $('#lista-disp').replaceChildren(...(d.dispositivos.length ? d.dispositivos.map((x) => el('li', {},
      el('span', {}, el('b', {}, x.nombre), x.id === d.este_dispositivo ? el('span', { class: 'chip-este' }, 'este') : null),
      el('span', { class: 'suave' }, x.tipo === 'comun' ? 'tablet común' : `móvil de ${x.persona}`, ` · usado ${hace(x.ultimo_uso)}`),
      el('button', { type: 'button', class: 'ghost mini borrar', onclick: async () => {
        if (!confirm(`¿Desautorizar «${x.nombre}»? Ya no se podrá entrar con PIN desde ahí.`)) return;
        if (await guardar('DELETE', `/api/pin/dispositivos/${x.id}`, null, 'Dispositivo desautorizado')) cargarPin();
      } }, 'Quitar'))) : [el('li', { class: 'ayuda' }, 'Ninguno todavía.')]));
    $('#form-disp').hidden = !!d.este_dispositivo;
  }

  async function cargar() {
    estado.datos = await api('GET', '/api/usuarios');
    const f = $('#form-usuario');
    const rolSel = f.rol.value || 'consulta';
    f.rol.replaceChildren(...opcionesRol(rolSel));
    f.recurso_id.replaceChildren(...opcionesPersona(Number(f.recurso_id.value) || null));
    $('#ayuda-alta').textContent = estado.datos.correo
      ? 'Al dar de alta se le envía un correo con un enlace para que elija su contraseña.'
      : 'Al dar de alta te damos un enlace para que se lo pases (por correo o mensaje): con él elige su contraseña. Para enviarlo automáticamente, configura el correo (SMTP) en el servidor.';
    pintarUsuarios();
    pintarRoles();
    pintarDuplicados().catch(() => {});
    await cargarPin();
  }

  async function init() {
    window.dosPasos?.admin(document.getElementById('seguridad-ui'));
    let yo;
    try { yo = await api('GET', '/api/me'); } catch { return; }
    window.s360.iniciar(yo);
    window.s360.alCambiar(() => cargar());
    if (!window.s360.tiene('usuarios')) {
      $('main').replaceChildren(el('section', { class: 'panel' }, el('p', {}, 'Tu usuario no tiene permiso para gestionar usuarios.')));
      return;
    }
    $('#ver-inactivos').onchange = pintarUsuarios;
    document.querySelectorAll('[data-cerrar]').forEach((b) => (b.onclick = () => $('#dlg-enlace').close()));
    $('#enl-copiar').onclick = async () => {
      try { await navigator.clipboard.writeText($('#enl-url').value); toast('Enlace copiado'); }
      catch { $('#enl-url').select(); document.execCommand('copy'); toast('Enlace copiado'); }
    };
    $('#form-usuario').onsubmit = async (ev) => {
      ev.preventDefault();
      const f = ev.target;
      const cuerpo = { nombre: f.nombre.value, email: f.email.value, rol: f.rol.value, recurso_id: f.recurso_id.value || null };
      const r = await guardar('POST', '/api/usuarios', cuerpo);
      if (!r) return;
      f.nombre.value = ''; f.email.value = ''; f.recurso_id.value = '';
      await cargar();
      mostrarEnlace({ ...cuerpo, sin_activar: true }, { ...r.enlace, tipo: 'activar' });
    };
    // al elegir el operario, propone su nombre
    $('#form-usuario').recurso_id.onchange = (ev) => {
      const f = ev.target.form;
      const p = estado.datos.personas.find((x) => String(x.id) === ev.target.value);
      if (p && !f.nombre.value) f.nombre.value = p.nombre;
    };
    $('#form-disp').onsubmit = async (ev) => {
      ev.preventDefault();
      const nombre = ev.target.nombre.value.trim() || 'Tablet del taller';
      if (await guardar('POST', '/api/pin/dispositivos', { nombre }, `«${nombre}» autorizado: ya se puede entrar con PIN desde este navegador`)) {
        ev.target.nombre.value = '';
        cargarPin();
      }
    };
    $('#form-rol').onsubmit = async (ev) => {
      ev.preventDefault();
      const nombre = ev.target.nombre.value;
      if (await guardar('POST', '/api/roles', { nombre, permisos: [] }, `Rol «${nombre}» creado: marca sus permisos`)) {
        ev.target.nombre.value = '';
        cargar();
      }
    };
    await cargar();
  }

  init().catch((e) => toast(e.message, true));
})();
